// Heap allocator over a fixed arena: first/best/worst/next-fit placement,
// splitting, coalescing, alignment, compaction (defrag) and statistics.
// Blocks are addressed by stable handle ids so compaction can move the
// underlying bytes without invalidating callers' references.
import { kerr, assertInteger, assertOneOf } from "./errors.mjs";
import { bytesToBase64, base64ToBytes, toBytes } from "./checksum.mjs";
export const STRATEGIES = Object.freeze(["first-fit", "best-fit", "worst-fit", "next-fit"]);
const MIN_BLOCK = 16; // smaller remainders stay as internal fragmentation
function alignUp(value, alignment) {
  return Math.ceil(value / alignment) * alignment;
}
export class Allocator {
  constructor(sizeBytes = 1024 * 1024, opts = {}) {
    assertInteger(sizeBytes, "heap size", { min: 256, max: 256 * 1024 * 1024 });
    this.size = sizeBytes;
    this.strategy = opts.strategy ?? "first-fit";
    assertOneOf(this.strategy, STRATEGIES, "strategy");
    this.memory = new Uint8Array(sizeBytes);
    this.blocks = [{ id: 0, address: 0, size: sizeBytes, free: true, owner: null, tag: null, requested: 0, alignment: 1 }];
    this.nextId = 1;
    this.nextFitCursor = 0;
    this.statsCounters = {
      allocations: 0, frees: 0, failedAllocations: 0, reallocations: 0,
      bytesAllocatedTotal: 0, peakUsedBytes: 0, defragmentations: 0,
      bytesMovedByDefrag: 0, coalesces: 0, splits: 0,
    };
    this.allocClock = 0;
  }
  setStrategy(strategy) {
    assertOneOf(strategy, STRATEGIES, "strategy");
    this.strategy = strategy;
    return strategy;
  }
  _usedBytes() {
    return this.blocks.filter((b) => !b.free).reduce((sum, b) => sum + b.size, 0);
  }
  _findBlock(size, alignment) {
    const candidates = [];
    this.blocks.forEach((block, index) => {
      if (!block.free) return;
      const aligned = alignUp(block.address, alignment);
      const padding = aligned - block.address;
      if (block.size - padding >= size) candidates.push({ block, index, padding });
    });
    if (candidates.length === 0) return null;
    switch (this.strategy) {
      case "first-fit":
        return candidates[0];
      case "best-fit":
        return candidates.reduce((best, c) =>
          (c.block.size - c.padding) < (best.block.size - best.padding) ? c : best);
      case "worst-fit":
        return candidates.reduce((worst, c) =>
          (c.block.size - c.padding) > (worst.block.size - worst.padding) ? c : worst);
      case "next-fit": {
        const after = candidates.find((c) => c.block.address >= this.nextFitCursor);
        return after ?? candidates[0];
      }
      default:
        return candidates[0];
    }
  }
  alloc(size, opts = {}) {
    assertInteger(size, "allocation size", { min: 1 });
    const alignment = opts.alignment ?? 8;
    assertInteger(alignment, "alignment", { min: 1, max: 4096 });
    if ((alignment & (alignment - 1)) !== 0) throw kerr("EINVAL", "alignment must be a power of two");
    const found = this._findBlock(size, alignment);
    if (!found) {
      this.statsCounters.failedAllocations++;
      throw kerr("ENOMEM", `cannot allocate ${size} bytes (largest free block ${this.largestFreeBlock()})`);
    }
    const { block, index, padding } = found;
    let insertAt = index;
    if (padding > 0) {
      // Leading padding becomes its own free block so it can be reused.
      const padBlock = { id: 0, address: block.address, size: padding, free: true, owner: null, tag: null, requested: 0, alignment: 1 };
      block.address += padding;
      block.size -= padding;
      this.blocks.splice(index, 0, padBlock);
      insertAt = index + 1;
    }
    const remainder = block.size - size;
    const allocated = {
      id: this.nextId++, address: block.address,
      size: remainder >= MIN_BLOCK ? size : block.size,
      free: false, owner: opts.owner ?? null, tag: opts.tag ?? null,
      requested: size, alignment, allocatedAt: ++this.allocClock,
    };
    if (remainder >= MIN_BLOCK) {
      const tail = { id: 0, address: block.address + size, size: remainder, free: true, owner: null, tag: null, requested: 0, alignment: 1 };
      this.blocks.splice(insertAt, 1, allocated, tail);
      this.statsCounters.splits++;
    } else {
      this.blocks.splice(insertAt, 1, allocated);
    }
    if (opts.zero) this.memory.fill(0, allocated.address, allocated.address + allocated.size);
    if (opts.fill !== undefined) this.memory.fill(opts.fill & 0xff, allocated.address, allocated.address + size);
    this.nextFitCursor = allocated.address + allocated.size;
    this.statsCounters.allocations++;
    this.statsCounters.bytesAllocatedTotal += size;
    this.statsCounters.peakUsedBytes = Math.max(this.statsCounters.peakUsedBytes, this._usedBytes());
    return this._view(allocated);
  }
  calloc(count, elementSize, opts = {}) {
    assertInteger(count, "count", { min: 1 });
    assertInteger(elementSize, "elementSize", { min: 1 });
    const total = count * elementSize;
    if (!Number.isSafeInteger(total)) throw kerr("EOVERFLOW", "calloc size overflow");
    return this.alloc(total, { ...opts, zero: true });
  }
  _blockById(id) {
    const block = this.blocks.find((b) => !b.free && b.id === id);
    if (!block) {
      const wasFreed = !this.blocks.some((b) => b.id === id);
      throw kerr("EINVAL", wasFreed ? `double free or unknown handle ${id}` : `handle ${id} is not live`);
    }
    return block;
  }
  _view(block) {
    return {
      id: block.id, address: block.address, size: block.size,
      requested: block.requested, owner: block.owner, tag: block.tag,
      alignment: block.alignment,
      internalFragmentation: block.size - block.requested,
    };
  }
  get(id) { return this._view(this._blockById(id)); }
  isLive(id) { return this.blocks.some((b) => !b.free && b.id === id); }
  free(id) {
    const block = this._blockById(id);
    const freed = this._view(block);
    block.free = true;
    block.owner = null;
    block.tag = null;
    block.requested = 0;
    block.id = 0;
    this.statsCounters.frees++;
    this._coalesce();
    return freed;
  }
  freeByOwner(owner) {
    const ids = this.blocks.filter((b) => !b.free && b.owner === owner).map((b) => b.id);
    for (const id of ids) this.free(id);
    return { owner, freed: ids.length, ids };
  }
  _coalesce() {
    let merged = 0;
    for (let i = 0; i < this.blocks.length - 1; i++) {
      const a = this.blocks[i], b = this.blocks[i + 1];
      if (a.free && b.free && a.address + a.size === b.address) {
        a.size += b.size;
        this.blocks.splice(i + 1, 1);
        merged++;
        i--;
      }
    }
    this.statsCounters.coalesces += merged;
    return merged;
  }
  realloc(id, newSize, opts = {}) {
    assertInteger(newSize, "newSize", { min: 1 });
    const block = this._blockById(id);
    if (newSize <= block.size) {
      // Shrink in place, releasing the tail when it is worth splitting.
      const remainder = block.size - newSize;
      if (remainder >= MIN_BLOCK) {
        const tail = { id: 0, address: block.address + newSize, size: remainder, free: true, owner: null, tag: null, requested: 0, alignment: 1 };
        block.size = newSize;
        const idx = this.blocks.indexOf(block);
        this.blocks.splice(idx + 1, 0, tail);
        this._coalesce();
      }
      block.requested = newSize;
      this.statsCounters.reallocations++;
      return this._view(block);
    }
    // Grow: try to extend into an adjacent free block first.
    const idx = this.blocks.indexOf(block);
    const next = this.blocks[idx + 1];
    if (next?.free && block.size + next.size >= newSize) {
      const needed = newSize - block.size;
      if (next.size - needed >= MIN_BLOCK) {
        next.address += needed;
        next.size -= needed;
        block.size = newSize;
      } else {
        block.size += next.size;
        this.blocks.splice(idx + 1, 1);
      }
      block.requested = newSize;
      this.statsCounters.reallocations++;
      return this._view(block);
    }
    // Otherwise move: allocate, copy, free. Owner/tag survive the move.
    const data = this.read(id, 0, Math.min(block.requested, newSize));
    const moved = this.alloc(newSize, { owner: block.owner, tag: block.tag, alignment: block.alignment, ...opts });
    this.write(moved.id, 0, data);
    this.free(id);
    this.statsCounters.reallocations++;
    return moved;
  }
  read(id, offset = 0, length = undefined) {
    const block = this._blockById(id);
    assertInteger(offset, "offset", { min: 0 });
    const len = length ?? (block.requested - offset);
    assertInteger(len, "length", { min: 0 });
    if (offset + len > block.size) throw kerr("EFAULT", `read past end of block ${id}`);
    return Uint8Array.from(this.memory.subarray(block.address + offset, block.address + offset + len));
  }
  write(id, offset, data) {
    const block = this._blockById(id);
    const bytes = toBytes(data);
    assertInteger(offset, "offset", { min: 0 });
    if (offset + bytes.length > block.size) throw kerr("EFAULT", `write past end of block ${id}`);
    this.memory.set(bytes, block.address + offset);
    return bytes.length;
  }
  // Compaction: slide live blocks to the bottom of the arena preserving
  // order, ids and contents; all free space becomes one contiguous block.
  defragment() {
    const before = this.stats();
    const live = this.blocks.filter((b) => !b.free);
    const snapshot = live.map((b) => ({
      block: b, data: Uint8Array.from(this.memory.subarray(b.address, b.address + b.size)),
    }));
    let cursor = 0, movedBytes = 0, movedBlocks = 0;
    const newBlocks = [];
    for (const { block, data } of snapshot) {
      const aligned = alignUp(cursor, block.alignment);
      if (aligned > cursor) {
        newBlocks.push({ id: 0, address: cursor, size: aligned - cursor, free: true, owner: null, tag: null, requested: 0, alignment: 1 });
        cursor = aligned;
      }
      if (block.address !== cursor) { movedBytes += block.size; movedBlocks++; }
      this.memory.set(data, cursor);
      block.address = cursor;
      cursor += block.size;
      newBlocks.push(block);
    }
    if (cursor < this.size) {
      newBlocks.push({ id: 0, address: cursor, size: this.size - cursor, free: true, owner: null, tag: null, requested: 0, alignment: 1 });
    }
    this.blocks = newBlocks;
    this._coalesce();
    this.nextFitCursor = cursor;
    this.statsCounters.defragmentations++;
    this.statsCounters.bytesMovedByDefrag += movedBytes;
    const after = this.stats();
    return {
      movedBlocks, movedBytes,
      freeBlocksBefore: before.freeBlocks, freeBlocksAfter: after.freeBlocks,
      largestFreeBefore: before.largestFreeBlock, largestFreeAfter: after.largestFreeBlock,
      externalFragmentationBefore: before.externalFragmentation,
      externalFragmentationAfter: after.externalFragmentation,
    };
  }
  largestFreeBlock() {
    return this.blocks.filter((b) => b.free).reduce((m, b) => Math.max(m, b.size), 0);
  }
  stats() {
    const live = this.blocks.filter((b) => !b.free);
    const free = this.blocks.filter((b) => b.free);
    const usedBytes = live.reduce((s, b) => s + b.size, 0);
    const requestedBytes = live.reduce((s, b) => s + b.requested, 0);
    const freeBytes = free.reduce((s, b) => s + b.size, 0);
    const largestFree = this.largestFreeBlock();
    return {
      heapSize: this.size, strategy: this.strategy,
      usedBytes, requestedBytes, freeBytes, largestFreeBlock: largestFree,
      liveBlocks: live.length, freeBlocks: free.length, totalBlocks: this.blocks.length,
      utilization: Math.round((usedBytes / this.size) * 1000) / 10,
      internalFragmentation: usedBytes - requestedBytes,
      externalFragmentation: freeBytes === 0 ? 0
        : Math.round((1 - largestFree / freeBytes) * 10000) / 10000,
      ...this.statsCounters,
    };
  }
  leaks(owner = undefined) {
    return this.blocks
      .filter((b) => !b.free && (owner === undefined || b.owner === owner))
      .map((b) => this._view(b));
  }
  usageByOwner() {
    const byOwner = new Map();
    for (const b of this.blocks) {
      if (b.free) continue;
      const key = b.owner ?? "(none)";
      const entry = byOwner.get(key) ?? { owner: key, blocks: 0, bytes: 0, requestedBytes: 0 };
      entry.blocks++; entry.bytes += b.size; entry.requestedBytes += b.requested;
      byOwner.set(key, entry);
    }
    return [...byOwner.values()].sort((a, b) => b.bytes - a.bytes);
  }
  blockMap() {
    return this.blocks.map((b) => ({
      id: b.free ? null : b.id, address: b.address, size: b.size,
      free: b.free, owner: b.owner, tag: b.tag, requested: b.requested,
    }));
  }
  validate() {
    const problems = [];
    let cursor = 0;
    const ids = new Set();
    for (const b of this.blocks) {
      if (b.address !== cursor) problems.push(`gap/overlap at ${b.address}, expected ${cursor}`);
      if (b.size <= 0) problems.push(`non-positive block at ${b.address}`);
      if (!b.free) {
        if (ids.has(b.id)) problems.push(`duplicate live id ${b.id}`);
        ids.add(b.id);
        if (b.requested > b.size) problems.push(`block ${b.id} requested > size`);
        if (b.address % b.alignment !== 0) problems.push(`block ${b.id} misaligned`);
      }
      cursor = b.address + b.size;
    }
    if (cursor !== this.size) problems.push(`blocks end at ${cursor}, heap is ${this.size}`);
    for (let i = 0; i < this.blocks.length - 1; i++) {
      if (this.blocks[i].free && this.blocks[i + 1].free) problems.push(`adjacent free blocks at ${this.blocks[i].address} not coalesced`);
    }
    return { ok: problems.length === 0, problems };
  }
  serialize() {
    return {
      size: this.size, strategy: this.strategy, nextId: this.nextId,
      nextFitCursor: this.nextFitCursor, allocClock: this.allocClock,
      statsCounters: { ...this.statsCounters },
      blocks: this.blocks.map((b) => ({ ...b })),
      // Sparse: only live block contents are stored, not the whole arena,
      // so snapshots of a mostly-empty 16 MiB heap stay small.
      liveData: this.blocks.filter((b) => !b.free).map((b) => ({
        id: b.id, dataB64: bytesToBase64(this.memory.subarray(b.address, b.address + b.size)),
      })),
    };
  }
  static deserialize(data) {
    if (!data || !Array.isArray(data.blocks) ||
        (typeof data.memoryB64 !== "string" && !Array.isArray(data.liveData))) {
      throw kerr("EINVAL", "corrupt allocator snapshot");
    }
    const alloc = new Allocator(data.size, { strategy: data.strategy });
    alloc.blocks = data.blocks.map((b) => ({ ...b }));
    if (typeof data.memoryB64 === "string") {
      alloc.memory = base64ToBytes(data.memoryB64);
      if (alloc.memory.length !== data.size) throw kerr("EINVAL", "allocator memory size mismatch");
    } else {
      for (const entry of data.liveData) {
        const block = alloc.blocks.find((b) => !b.free && b.id === entry.id);
        if (!block) throw kerr("EINVAL", `liveData for unknown block ${entry.id}`);
        const bytes = base64ToBytes(entry.dataB64);
        if (bytes.length !== block.size) throw kerr("EINVAL", `liveData size mismatch for block ${entry.id}`);
        alloc.memory.set(bytes, block.address);
      }
    }
    alloc.nextId = data.nextId;
    alloc.nextFitCursor = data.nextFitCursor;
    alloc.allocClock = data.allocClock;
    alloc.statsCounters = { ...data.statsCounters };
    const check = alloc.validate();
    if (!check.ok) throw kerr("EINVAL", `allocator snapshot invalid: ${check.problems.join("; ")}`);
    return alloc;
  }
}
