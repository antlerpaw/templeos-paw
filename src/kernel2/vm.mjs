// Virtual memory: VMAs, mmap/munmap/mprotect/brk, demand paging, COW fork.
import {
  PAGE_SIZE, PROT_NONE, PROT_READ, PROT_WRITE, PROT_EXEC, MAP_SHARED,
  MAP_PRIVATE, MAP_FIXED, MAP_ANONYMOUS, MAP_GROWSDOWN, PTE_PRESENT,
  PTE_WRITABLE, PTE_USER, PTE_COW, PTE_SHARED, USER_SPACE_START,
  USER_SPACE_END, DEFAULT_MMAP_BASE, DEFAULT_HEAP_BASE, DEFAULT_STACK_TOP,
  DEFAULT_STACK_SIZE, alignDown, alignUp, protToString, fail,
} from './constants.mjs';
import { PageTable, MMU, PageFault } from './paging.mjs';

let nextAsid = 1;
export class VMRegion {
  constructor({ start, end, prot = PROT_READ | PROT_WRITE, flags = MAP_PRIVATE | MAP_ANONYMOUS,
    name = '', file = null, fileOffset = 0, growsDown = false } = {}) {
    if (start % PAGE_SIZE !== 0 || end % PAGE_SIZE !== 0) fail('EINVAL', 'region not page aligned');
    if (end <= start) fail('EINVAL', 'region end <= start');
    this.start = start;
    this.end = end;
    this.prot = prot;
    this.flags = flags;
    this.name = name;
    this.file = file; // Uint8Array backing for file mappings, or null
    this.fileOffset = fileOffset;
    this.growsDown = growsDown;
  }
  get size() { return this.end - this.start; }
  get pages() { return this.size / PAGE_SIZE; }
  get shared() { return Boolean(this.flags & MAP_SHARED); }
  get anonymous() { return Boolean(this.flags & MAP_ANONYMOUS); }
  contains(address) { return address >= this.start && address < this.end; }
  overlaps(start, end) { return start < this.end && end > this.start; }
  clone() {
    return new VMRegion({
      start: this.start, end: this.end, prot: this.prot, flags: this.flags,
      name: this.name, file: this.file, fileOffset: this.fileOffset,
      growsDown: this.growsDown,
    });
  }
  canMerge(other) {
    return this.end === other.start && this.prot === other.prot
      && this.flags === other.flags && this.name === other.name
      && this.file === other.file
      && (!this.file || this.fileOffset + this.size === other.fileOffset)
      && this.growsDown === other.growsDown;
  }
  describe() {
    const kind = this.shared ? 's' : 'p';
    return `${this.start.toString(16).padStart(12, '0')}-${this.end.toString(16).padStart(12, '0')} ${protToString(this.prot)}${kind} ${this.name || '[anon]'}`;
  }
  toJSON() {
    return {
      start: this.start, end: this.end, size: this.size, prot: this.prot,
      protString: protToString(this.prot), flags: this.flags, name: this.name,
      shared: this.shared, anonymous: this.anonymous,
    };
  }
}

export class AddressSpace {
  constructor({ physical, tlb = null, asid = null, owner = null } = {}) {
    if (!physical) fail('EINVAL', 'AddressSpace needs physical memory');
    this.physical = physical;
    this.asid = asid ?? nextAsid++;
    this.owner = owner;
    this.pageTable = new PageTable({ asid: this.asid });
    this.mmu = new MMU({ physical, pageTable: this.pageTable, ...(tlb ? { tlb } : {}) });
    this.regions = [];
    this.brkBase = DEFAULT_HEAP_BASE;
    this.brkCurrent = DEFAULT_HEAP_BASE;
    this.mmapCursor = DEFAULT_MMAP_BASE;
    this.stackTop = DEFAULT_STACK_TOP;
    this.faultCount = 0;
    this.cowBreaks = 0;
    this.demandPages = 0;
    this.destroyed = false;
    this.mmu.onFault = (va, access) => this.handleFault(va, access);
  }
  _checkLive() { if (this.destroyed) fail('ESRCH', 'address space destroyed'); }
  findRegion(address) {
    return this.regions.find((r) => r.contains(address)) ?? null;
  }
  regionIndex(address) { return this.regions.findIndex((r) => r.contains(address)); }
  _insertRegion(region) {
    let i = 0;
    while (i < this.regions.length && this.regions[i].start < region.start) i++;
    this.regions.splice(i, 0, region);
    this._mergeAround(i);
  }
  _mergeAround(index) {
    // Merge with previous, then repeatedly with next.
    if (index > 0 && this.regions[index - 1].canMerge(this.regions[index])) {
      this.regions[index - 1].end = this.regions[index].end;
      this.regions.splice(index, 1);
      index--;
    }
    while (index + 1 < this.regions.length
      && this.regions[index].canMerge(this.regions[index + 1])) {
      this.regions[index].end = this.regions[index + 1].end;
      this.regions.splice(index + 1, 1);
    }
  }
  _findFreeArea(length, hint = 0) {
    const alignedHint = hint ? alignDown(hint) : 0;
    const candidates = [];
    if (alignedHint >= USER_SPACE_START && alignedHint + length <= USER_SPACE_END) {
      candidates.push(alignedHint);
    }
    candidates.push(this.mmapCursor, DEFAULT_MMAP_BASE, USER_SPACE_START);
    for (const base of candidates) {
      let start = alignUp(Math.max(base, USER_SPACE_START));
      // Walk gaps between sorted regions from `start`.
      for (let guard = 0; guard <= this.regions.length + 1; guard++) {
        const end = start + length;
        if (end > USER_SPACE_END) break;
        const clash = this.regions.find((r) => r.overlaps(start, end));
        if (!clash) return start;
        start = alignUp(clash.end);
      }
    }
    return -1;
  }
  mmap({ length, prot = PROT_READ | PROT_WRITE, flags = MAP_PRIVATE | MAP_ANONYMOUS,
    address = 0, file = null, fileOffset = 0, name = '' } = {}) {
    this._checkLive();
    if (!Number.isInteger(length) || length <= 0) fail('EINVAL', 'mmap length');
    if (!(flags & (MAP_SHARED | MAP_PRIVATE))) fail('EINVAL', 'mmap needs SHARED or PRIVATE');
    if ((flags & MAP_SHARED) && (flags & MAP_PRIVATE)) fail('EINVAL', 'SHARED and PRIVATE');
    const size = alignUp(length);
    let start;
    if (flags & MAP_FIXED) {
      if (!address || address % PAGE_SIZE !== 0) fail('EINVAL', 'MAP_FIXED address');
      if (address < USER_SPACE_START || address + size > USER_SPACE_END) fail('EINVAL', 'MAP_FIXED range');
      this.munmap(address, size); // fixed mapping replaces whatever was there
      start = address;
    } else {
      start = this._findFreeArea(size, address);
      if (start < 0) fail('ENOMEM', 'no virtual space for mmap');
    }
    const region = new VMRegion({
      start, end: start + size, prot, flags, name, file, fileOffset,
      growsDown: Boolean(flags & MAP_GROWSDOWN),
    });
    this._insertRegion(region);
    if (!(flags & MAP_FIXED)) this.mmapCursor = start + size;
    return start;
  }
  _splitRegionAt(address) {
    // Ensure a region boundary exists at `address`; return index starting there.
    const idx = this.regions.findIndex((r) => r.contains(address));
    if (idx < 0) {
      const next = this.regions.findIndex((r) => r.start >= address);
      return next < 0 ? this.regions.length : next;
    }
    const region = this.regions[idx];
    if (region.start === address) return idx;
    const tail = region.clone();
    tail.start = address;
    if (tail.file) tail.fileOffset = region.fileOffset + (address - region.start);
    region.end = address;
    this.regions.splice(idx + 1, 0, tail);
    return idx + 1;
  }
  munmap(address, length) {
    this._checkLive();
    if (address % PAGE_SIZE !== 0) fail('EINVAL', 'munmap address not page aligned');
    if (!Number.isInteger(length) || length <= 0) fail('EINVAL', 'munmap length');
    const end = address + alignUp(length);
    this._splitRegionAt(address);
    this._splitRegionAt(end);
    let removedPages = 0;
    for (let va = address; va < end; va += PAGE_SIZE) {
      const pte = this.pageTable.unmap(va);
      if (pte) { this.physical.unref(pte.frame); removedPages++; }
      this.mmu.tlb.invalidate(this.asid, va);
    }
    const before = this.regions.length;
    this.regions = this.regions.filter((r) => !(r.start >= address && r.end <= end));
    return { removedRegions: before - this.regions.length, removedPages };
  }
  mprotect(address, length, prot) {
    this._checkLive();
    if (address % PAGE_SIZE !== 0) fail('EINVAL', 'mprotect address');
    if (length <= 0) fail('EINVAL', 'mprotect length');
    const end = address + alignUp(length);
    // Every page must be covered, like Linux.
    for (let va = address; va < end; va += PAGE_SIZE) {
      if (!this.findRegion(va)) fail('ENOMEM', 'mprotect range not fully mapped');
    }
    this._splitRegionAt(address);
    this._splitRegionAt(end);
    for (const region of this.regions) {
      if (region.start >= address && region.end <= end) region.prot = prot;
    }
    for (let va = address; va < end; va += PAGE_SIZE) {
      const pte = this.pageTable.lookup(va);
      if (pte) {
        this.pageTable.protect(va, prot);
        // A COW page regaining write via mprotect stays COW until written.
        if ((pte.flags & PTE_COW) && (prot & PROT_WRITE)) {
          pte.flags &= ~PTE_WRITABLE;
        }
        this.mmu.tlb.invalidate(this.asid, va);
      }
    }
    // Re-merge neighbours that became identical again.
    for (let i = this.regions.length - 1; i > 0; i--) this._mergeAround(i);
    return 0;
  }
  brk(newBrk = null) {
    this._checkLive();
    if (newBrk === null || newBrk === undefined) return this.brkCurrent;
    if (newBrk < this.brkBase) return this.brkCurrent; // Linux leaves it unchanged
    const oldEnd = alignUp(this.brkCurrent);
    const newEnd = alignUp(newBrk);
    const heap = this.regions.find((r) => r.name === '[heap]');
    if (newEnd > oldEnd) {
      if (!heap) {
        const clash = this.regions.find((r) => r.overlaps(this.brkBase, newEnd));
        if (clash) return this.brkCurrent;
        this._insertRegion(new VMRegion({
          start: this.brkBase, end: newEnd, name: '[heap]',
          prot: PROT_READ | PROT_WRITE, flags: MAP_PRIVATE | MAP_ANONYMOUS,
        }));
      } else {
        const clash = this.regions.find((r) => r !== heap && r.overlaps(heap.end, newEnd));
        if (clash) return this.brkCurrent;
        heap.end = newEnd;
      }
    } else if (newEnd < oldEnd && heap) {
      for (let va = newEnd; va < oldEnd; va += PAGE_SIZE) {
        const pte = this.pageTable.unmap(va);
        if (pte) this.physical.unref(pte.frame);
        this.mmu.tlb.invalidate(this.asid, va);
      }
      if (newEnd <= heap.start) this.regions = this.regions.filter((r) => r !== heap);
      else heap.end = newEnd;
    }
    this.brkCurrent = newBrk;
    return this.brkCurrent;
  }
  sbrk(increment) {
    const old = this.brkCurrent;
    if (increment === 0) return old;
    const result = this.brk(old + increment);
    if (result !== old + increment && increment > 0) fail('ENOMEM', 'sbrk failed');
    return old;
  }
  setupStack({ size = DEFAULT_STACK_SIZE, argv = [], envp = [] } = {}) {
    const start = alignDown(this.stackTop - size);
    const existing = this.findRegion(this.stackTop - PAGE_SIZE);
    if (!existing) {
      this.mmap({
        length: size, address: start, flags: MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED | MAP_GROWSDOWN,
        prot: PROT_READ | PROT_WRITE, name: '[stack]',
      });
    }
    // Lay out strings at the top, then argc/argv/envp pointer block below.
    let sp = this.stackTop;
    const pushString = (text) => {
      const encoded = new TextEncoder().encode(text);
      sp -= encoded.length + 1;
      this.write(sp, encoded);
      this.writeByte(sp + encoded.length, 0);
      return sp;
    };
    const envPtrs = envp.map(pushString);
    const argPtrs = argv.map(pushString);
    sp = alignDown(sp, 16);
    const words = [argv.length, ...argPtrs, 0, ...envPtrs, 0];
    sp -= words.length * 8;
    sp = alignDown(sp, 16);
    const view = new DataView(new ArrayBuffer(8));
    words.forEach((word, i) => {
      view.setBigUint64(0, BigInt(word), true);
      this.write(sp + i * 8, new Uint8Array(view.buffer));
    });
    return { stackPointer: sp, stackStart: start, stackTop: this.stackTop };
  }
  handleFault(va, { write = false, exec = false } = {}) {
    this.faultCount++;
    const pageVa = alignDown(va);
    let region = this.findRegion(va);
    if (!region) {
      // Stack growth: fault just below a grows-down region.
      const below = this.regions.find((r) => r.growsDown && va < r.start && va >= r.start - 1024 * 1024);
      if (below) {
        below.start = pageVa;
        region = below;
      } else return false;
    }
    if (write && !(region.prot & PROT_WRITE)) return false;
    if (exec && !(region.prot & PROT_EXEC)) return false;
    if (!write && !exec && !(region.prot & PROT_READ) && !(region.prot & PROT_EXEC)) return false;
    const existing = this.pageTable.lookup(pageVa);
    if (existing) {
      if (write && (existing.flags & PTE_COW)) return this._breakCow(pageVa, region);
      return false;
    }
    return this._demandPage(pageVa, region);
  }
  _demandPage(pageVa, region) {
    const frame = this.physical.alloc({ zero: true, owner: this.owner });
    if (region.file) {
      const offset = region.fileOffset + (pageVa - region.start);
      const slice = region.file.subarray(offset, offset + PAGE_SIZE);
      if (slice.length) this.physical.page(frame).set(slice);
    }
    let flags = PTE_PRESENT | PTE_USER;
    if (region.prot & PROT_WRITE) flags |= PTE_WRITABLE;
    if (region.shared) flags |= PTE_SHARED;
    this.pageTable.map(pageVa, frame, flags, { replace: true });
    this.mmu.tlb.invalidate(this.asid, pageVa);
    this.demandPages++;
    return true;
  }
  _breakCow(pageVa, region) {
    const pte = this.pageTable.lookup(pageVa);
    if (!pte) return false;
    if (this.physical.refCount(pte.frame) === 1) {
      // Sole owner again: just make it writable, no copy needed.
      pte.flags = (pte.flags | PTE_WRITABLE) & ~PTE_COW;
      this.mmu.tlb.invalidate(this.asid, pageVa);
      return true;
    }
    const newFrame = this.physical.copyFrame(pte.frame, { owner: this.owner });
    this.physical.unref(pte.frame);
    pte.frame = newFrame;
    pte.flags = (pte.flags | PTE_WRITABLE) & ~PTE_COW;
    if (region.shared) pte.flags |= PTE_SHARED;
    this.mmu.tlb.invalidate(this.asid, pageVa);
    this.cowBreaks++;
    return true;
  }
  touch(va, write = false) {
    return this.mmu.translate(va, { write });
  }
  read(va, length) { this._checkLive(); return this.mmu.read(va, length); }
  write(va, bytes) { this._checkLive(); return this.mmu.write(va, bytes); }
  readByte(va) { return this.mmu.readByte(va); }
  writeByte(va, value) { this.mmu.writeByte(va, value); }
  readString(va, max = 4096) { return this.mmu.readString(va, max); }
  writeString(va, text) { return this.mmu.writeString(va, text); }
  copyFromUser(va, length) {
    try { return this.read(va, length); }
    catch (err) { if (err instanceof PageFault) fail('EFAULT', 'copy_from_user'); throw err; }
  }
  copyToUser(va, bytes) {
    try { return this.write(va, bytes); }
    catch (err) { if (err instanceof PageFault) fail('EFAULT', 'copy_to_user'); throw err; }
  }
  fork({ owner = null } = {}) {
    this._checkLive();
    const child = new AddressSpace({ physical: this.physical, tlb: this.mmu.tlb, owner });
    child.regions = this.regions.map((r) => r.clone());
    child.brkBase = this.brkBase;
    child.brkCurrent = this.brkCurrent;
    child.mmapCursor = this.mmapCursor;
    child.stackTop = this.stackTop;
    // Share every resident frame; private writable pages become COW in both.
    child.pageTable = this.pageTable.clone({
      cow: true,
      onShare: (frame) => this.physical.ref(frame),
    });
    child.pageTable.asid = child.asid;
    child.mmu.pageTable = child.pageTable;
    // Parent PTEs changed to COW: drop stale writable TLB entries.
    this.mmu.tlb.flushAsid(this.asid);
    return child;
  }
  shareWith(other) {
    // CLONE_VM style: point another space at the same tables/regions.
    other.regions = this.regions;
    other.pageTable = this.pageTable;
    other.mmu.pageTable = this.pageTable;
    other.brkBase = this.brkBase;
    other.brkCurrent = this.brkCurrent;
    return other;
  }
  residentPages() { return this.pageTable.mappedPages; }
  virtualSize() { return this.regions.reduce((sum, r) => sum + r.size, 0); }
  rss() { return this.residentPages() * PAGE_SIZE; }
  maps() { return this.regions.map((r) => r.describe()).join('\n'); }
  smaps() {
    return this.regions.map((region) => {
      let resident = 0; let shared = 0; let priv = 0;
      for (let va = region.start; va < region.end; va += PAGE_SIZE) {
        const pte = this.pageTable.lookup(va);
        if (!pte) continue;
        resident++;
        if (this.physical.refCount(pte.frame) > 1) shared++;
        else priv++;
      }
      return {
        ...region.toJSON(), residentPages: resident,
        sharedPages: shared, privatePages: priv,
        rssBytes: resident * PAGE_SIZE,
        pssBytes: Math.round((priv + shared / 2) * PAGE_SIZE),
      };
    });
  }
  destroy() {
    if (this.destroyed) return 0;
    let freed = 0;
    for (const { frame } of this.pageTable.mappings()) {
      if (this.physical.unref(frame)) freed++;
    }
    this.pageTable.clear();
    this.regions = [];
    this.mmu.tlb.flushAsid(this.asid);
    this.destroyed = true;
    return freed;
  }
  stats() {
    return {
      asid: this.asid, regions: this.regions.length,
      virtualBytes: this.virtualSize(), residentPages: this.residentPages(),
      rssBytes: this.rss(), brk: this.brkCurrent, mmapCursor: this.mmapCursor,
      faults: this.faultCount, demandPages: this.demandPages,
      cowBreaks: this.cowBreaks, destroyed: this.destroyed,
      pageTable: this.pageTable.stats(),
    };
  }
}
export function createAddressSpace(options) { return new AddressSpace(options); }
