// Physical frame allocator: bitmap, reference counts, lazy page storage.
import { PAGE_SIZE, fail, clamp } from './constants.mjs';

export class PhysicalMemory {
  constructor({ totalFrames = 16384, reservedFrames = 256 } = {}) {
    if (!Number.isInteger(totalFrames) || totalFrames <= 0) fail('EINVAL', 'totalFrames');
    this.totalFrames = totalFrames;
    this.pageSize = PAGE_SIZE;
    this.bitmap = new Uint8Array(Math.ceil(totalFrames / 8));
    this.refCounts = new Uint32Array(totalFrames);
    this.data = new Array(totalFrames).fill(null);
    this.owner = new Array(totalFrames).fill(null);
    this.freeCount = totalFrames;
    this.allocations = 0;
    this.frees = 0;
    this.cowCopies = 0;
    this.zeroedPages = 0;
    this.highWaterUsed = 0;
    this.nextFitCursor = 0;
    this.reserved = new Set();
    for (let i = 0; i < Math.min(reservedFrames, totalFrames); i++) this.reserve(i, 'kernel');
  }
  get totalBytes() { return this.totalFrames * PAGE_SIZE; }
  get usedFrames() { return this.totalFrames - this.freeCount; }
  get usedBytes() { return this.usedFrames * PAGE_SIZE; }
  get freeBytes() { return this.freeCount * PAGE_SIZE; }
  _check(frame) {
    if (!Number.isInteger(frame) || frame < 0 || frame >= this.totalFrames) {
      fail('EINVAL', `bad frame ${frame}`);
    }
  }
  _isUsed(frame) { return (this.bitmap[frame >> 3] >> (frame & 7)) & 1; }
  _setUsed(frame, used) {
    if (used) this.bitmap[frame >> 3] |= (1 << (frame & 7));
    else this.bitmap[frame >> 3] &= ~(1 << (frame & 7));
  }
  isAllocated(frame) { this._check(frame); return this._isUsed(frame) === 1; }
  isReserved(frame) { return this.reserved.has(frame); }
  refCount(frame) { this._check(frame); return this.refCounts[frame]; }
  reserve(frame, owner = 'reserved') {
    this._check(frame);
    if (this._isUsed(frame)) fail('EBUSY', `frame ${frame} in use`);
    this._setUsed(frame, true);
    this.refCounts[frame] = 1;
    this.owner[frame] = owner;
    this.reserved.add(frame);
    this.freeCount--;
    return frame;
  }
  alloc({ zero = true, owner = null } = {}) {
    const frame = this._findFree(1);
    if (frame < 0) fail('ENOMEM', 'out of physical frames');
    this._claim(frame, owner);
    if (zero) this.zero(frame);
    this.allocations++;
    return frame;
  }
  allocContiguous(count, { zero = true, owner = null } = {}) {
    if (!Number.isInteger(count) || count <= 0) fail('EINVAL', 'contiguous count');
    const start = this._findFree(count);
    if (start < 0) fail('ENOMEM', `no contiguous run of ${count} frames`);
    const frames = [];
    for (let i = 0; i < count; i++) {
      this._claim(start + i, owner);
      if (zero) this.zero(start + i);
      frames.push(start + i);
    }
    this.allocations += count;
    return frames;
  }
  _findFree(count) {
    // Next-fit scan, wrapping once; keeps allocations spread and O(n) worst case.
    for (let pass = 0; pass < 2; pass++) {
      const begin = pass === 0 ? this.nextFitCursor : 0;
      const end = pass === 0 ? this.totalFrames : this.nextFitCursor;
      let runStart = -1;
      let runLength = 0;
      for (let frame = begin; frame < end; frame++) {
        if (!this._isUsed(frame)) {
          if (runStart < 0) runStart = frame;
          runLength++;
          if (runLength >= count) {
            this.nextFitCursor = (runStart + count) % this.totalFrames;
            return runStart;
          }
        } else { runStart = -1; runLength = 0; }
      }
    }
    return -1;
  }
  _claim(frame, owner) {
    this._setUsed(frame, true);
    this.refCounts[frame] = 1;
    this.owner[frame] = owner;
    this.freeCount--;
    this.highWaterUsed = Math.max(this.highWaterUsed, this.usedFrames);
  }
  ref(frame) {
    this._check(frame);
    if (!this._isUsed(frame)) fail('EINVAL', `ref of free frame ${frame}`);
    this.refCounts[frame]++;
    return this.refCounts[frame];
  }
  unref(frame) {
    this._check(frame);
    if (!this._isUsed(frame)) fail('EINVAL', `double free of frame ${frame}`);
    if (this.reserved.has(frame)) fail('EPERM', 'cannot free reserved frame');
    this.refCounts[frame]--;
    if (this.refCounts[frame] > 0) return false;
    this._setUsed(frame, false);
    this.data[frame] = null;
    this.owner[frame] = null;
    this.freeCount++;
    this.frees++;
    return true;
  }
  free(frame) { return this.unref(frame); }
  page(frame) {
    this._check(frame);
    if (!this._isUsed(frame)) fail('EFAULT', `access to free frame ${frame}`);
    if (!this.data[frame]) this.data[frame] = new Uint8Array(PAGE_SIZE);
    return this.data[frame];
  }
  peekPage(frame) {
    this._check(frame);
    return this.data[frame] ?? new Uint8Array(PAGE_SIZE);
  }
  zero(frame) {
    this.page(frame).fill(0);
    this.zeroedPages++;
  }
  copyFrame(source, { owner = null } = {}) {
    const dest = this.alloc({ zero: false, owner });
    this.page(dest).set(this.peekPage(source));
    this.cowCopies++;
    return dest;
  }
  readPhysical(address, length) {
    if (address < 0 || length < 0 || address + length > this.totalBytes) fail('EFAULT', 'physical read');
    const out = new Uint8Array(length);
    let done = 0;
    while (done < length) {
      const addr = address + done;
      const frame = Math.floor(addr / PAGE_SIZE);
      const offset = addr % PAGE_SIZE;
      const chunk = Math.min(PAGE_SIZE - offset, length - done);
      out.set(this.peekPage(frame).subarray(offset, offset + chunk), done);
      done += chunk;
    }
    return out;
  }
  writePhysical(address, bytes) {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (address < 0 || address + data.length > this.totalBytes) fail('EFAULT', 'physical write');
    let done = 0;
    while (done < data.length) {
      const addr = address + done;
      const frame = Math.floor(addr / PAGE_SIZE);
      const offset = addr % PAGE_SIZE;
      const chunk = Math.min(PAGE_SIZE - offset, data.length - done);
      this.page(frame).set(data.subarray(done, done + chunk), offset);
      done += chunk;
    }
    return data.length;
  }
  frameAddress(frame) { this._check(frame); return frame * PAGE_SIZE; }
  addressFrame(address) { return Math.floor(address / PAGE_SIZE); }
  largestFreeRun() {
    let best = 0; let run = 0;
    for (let frame = 0; frame < this.totalFrames; frame++) {
      if (!this._isUsed(frame)) { run++; best = Math.max(best, run); }
      else run = 0;
    }
    return best;
  }
  fragmentation() {
    if (this.freeCount === 0) return 0;
    return 1 - (this.largestFreeRun() / this.freeCount);
  }
  framesByOwner(owner) {
    const out = [];
    for (let frame = 0; frame < this.totalFrames; frame++) {
      if (this._isUsed(frame) && this.owner[frame] === owner) out.push(frame);
    }
    return out;
  }
  sharedFrames() {
    const out = [];
    for (let frame = 0; frame < this.totalFrames; frame++) {
      if (this.refCounts[frame] > 1) out.push({ frame, refs: this.refCounts[frame] });
    }
    return out;
  }
  leakCheck(expectedOwners = new Set()) {
    const leaks = [];
    for (let frame = 0; frame < this.totalFrames; frame++) {
      if (!this._isUsed(frame) || this.reserved.has(frame)) continue;
      if (!expectedOwners.has(this.owner[frame])) {
        leaks.push({ frame, owner: this.owner[frame], refs: this.refCounts[frame] });
      }
    }
    return leaks;
  }
  setOwner(frame, owner) { this._check(frame); this.owner[frame] = owner; }
  pressure() {
    const ratio = this.usedFrames / this.totalFrames;
    if (ratio > 0.95) return 'critical';
    if (ratio > 0.85) return 'high';
    if (ratio > 0.65) return 'medium';
    return 'low';
  }
  utilization() { return clamp(this.usedFrames / this.totalFrames, 0, 1); }
  stats() {
    return {
      totalFrames: this.totalFrames, usedFrames: this.usedFrames,
      freeFrames: this.freeCount, totalBytes: this.totalBytes,
      usedBytes: this.usedBytes, freeBytes: this.freeBytes,
      reservedFrames: this.reserved.size, allocations: this.allocations,
      frees: this.frees, cowCopies: this.cowCopies,
      zeroedPages: this.zeroedPages, highWaterUsed: this.highWaterUsed,
      largestFreeRun: this.largestFreeRun(),
      fragmentation: Number(this.fragmentation().toFixed(4)),
      pressure: this.pressure(),
      sharedFrameCount: this.sharedFrames().length,
    };
  }
  toString() {
    const s = this.stats();
    return `phys ${s.usedFrames}/${s.totalFrames} frames (${s.pressure})`;
  }
}
export function createPhysicalMemory(options) { return new PhysicalMemory(options); }
