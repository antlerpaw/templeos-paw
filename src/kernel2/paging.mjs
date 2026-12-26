// Four-level paging (PML4/PDPT/PD/PT), TLB with ASIDs, and an MMU.
import {
  PAGE_SIZE, PAGE_SHIFT, PTE_PRESENT, PTE_WRITABLE, PTE_USER, PTE_ACCESSED,
  PTE_DIRTY, PTE_COW, PTE_SHARED, PROT_READ, PROT_WRITE, PROT_EXEC, fail,
} from './constants.mjs';

export class PageFault extends Error {
  constructor(address, { write = false, user = true, exec = false, present = false, reason = '' } = {}) {
    super(`page fault at 0x${address.toString(16)} ${write ? 'write' : exec ? 'exec' : 'read'}${reason ? `: ${reason}` : ''}`);
    this.name = 'PageFault';
    this.address = address;
    this.write = write;
    this.user = user;
    this.exec = exec;
    this.present = present;
    this.reason = reason;
    // x86 error-code bits: P=1, W/R=2, U/S=4, I/D=16.
    this.errorCode = (present ? 1 : 0) | (write ? 2 : 0) | (user ? 4 : 0) | (exec ? 16 : 0);
  }
}
export function decomposeAddress(va) {
  if (!Number.isSafeInteger(va) || va < 0) fail('EINVAL', `bad virtual address ${va}`);
  return {
    pml4: Math.floor(va / 2 ** 39) % 512,
    pdpt: Math.floor(va / 2 ** 30) % 512,
    pd: Math.floor(va / 2 ** 21) % 512,
    pt: Math.floor(va / 2 ** 12) % 512,
    offset: va % PAGE_SIZE,
  };
}
export function composeAddress({ pml4 = 0, pdpt = 0, pd = 0, pt = 0, offset = 0 } = {}) {
  for (const [name, value] of Object.entries({ pml4, pdpt, pd, pt })) {
    if (!Number.isInteger(value) || value < 0 || value > 511) fail('EINVAL', `${name} index`);
  }
  if (offset < 0 || offset >= PAGE_SIZE) fail('EINVAL', 'page offset');
  return pml4 * 2 ** 39 + pdpt * 2 ** 30 + pd * 2 ** 21 + pt * PAGE_SIZE + offset;
}
export function encodePTE(frame, flags) {
  return { frame, flags: flags | PTE_PRESENT };
}
export function pteToProt(flags) {
  let prot = 0;
  if (flags & PTE_PRESENT) prot |= PROT_READ;
  if (flags & PTE_WRITABLE) prot |= PROT_WRITE;
  // No NX bit modelled in flags; exec is tracked via PTE_USER inverse pairs
  // in VM regions, so a present user page is readable and region-checked.
  return prot;
}
export function protToPteFlags(prot, { user = true } = {}) {
  let flags = PTE_PRESENT;
  if (prot & PROT_WRITE) flags |= PTE_WRITABLE;
  if (user) flags |= PTE_USER;
  return flags;
}

class TableNode {
  constructor(level) {
    this.level = level; // 4=PML4 .. 1=PT
    this.entries = new Map(); // index -> TableNode (level>1) or PTE (level==1)
  }
  get size() { return this.entries.size; }
  isEmpty() { return this.entries.size === 0; }
}

export class PageTable {
  constructor({ asid = 0 } = {}) {
    this.asid = asid;
    this.root = new TableNode(4);
    this.mappedPages = 0;
    this.tablePages = 1;
  }
  _walk(va, create = false) {
    const idx = decomposeAddress(va);
    const indices = [idx.pml4, idx.pdpt, idx.pd, idx.pt];
    let node = this.root;
    const path = [node];
    for (let level = 4; level > 1; level--) {
      const index = indices[4 - level];
      let child = node.entries.get(index);
      if (!child) {
        if (!create) return { node: null, path, indices, leafIndex: idx.pt };
        child = new TableNode(level - 1);
        node.entries.set(index, child);
        this.tablePages++;
      }
      node = child;
      path.push(node);
    }
    return { node, path, indices, leafIndex: idx.pt };
  }
  map(va, frame, flags = PTE_PRESENT | PTE_USER, { replace = false } = {}) {
    if (va % PAGE_SIZE !== 0) fail('EINVAL', 'map address not page aligned');
    if (!Number.isInteger(frame) || frame < 0) fail('EINVAL', 'map frame');
    const { node, leafIndex } = this._walk(va, true);
    const existing = node.entries.get(leafIndex);
    if (existing && !replace) fail('EEXIST', `page 0x${va.toString(16)} already mapped`);
    if (!existing) this.mappedPages++;
    const pte = encodePTE(frame, flags);
    node.entries.set(leafIndex, pte);
    return { previous: existing ?? null, pte };
  }
  unmap(va) {
    const { node, path, indices, leafIndex } = this._walk(va, false);
    if (!node) return null;
    const pte = node.entries.get(leafIndex);
    if (!pte) return null;
    node.entries.delete(leafIndex);
    this.mappedPages--;
    this._prune(path, indices);
    return pte;
  }
  _prune(path, indices) {
    // Remove now-empty intermediate tables bottom-up.
    for (let depth = path.length - 1; depth > 0; depth--) {
      const node = path[depth];
      if (!node.isEmpty()) break;
      path[depth - 1].entries.delete(indices[depth - 1]);
      this.tablePages--;
    }
  }
  lookup(va) {
    const { node, leafIndex } = this._walk(va, false);
    if (!node) return null;
    return node.entries.get(leafIndex) ?? null;
  }
  isMapped(va) { return this.lookup(va) !== null; }
  translate(va) {
    const pte = this.lookup(va);
    if (!pte || !(pte.flags & PTE_PRESENT)) return null;
    return { frame: pte.frame, physical: pte.frame * PAGE_SIZE + (va % PAGE_SIZE), flags: pte.flags, pte };
  }
  setFlags(va, flags) {
    const pte = this.lookup(va);
    if (!pte) fail('EFAULT', 'setFlags on unmapped page');
    pte.flags = flags | PTE_PRESENT;
    return pte;
  }
  updateFlags(va, { set = 0, clear = 0 } = {}) {
    const pte = this.lookup(va);
    if (!pte) fail('EFAULT', 'updateFlags on unmapped page');
    pte.flags = ((pte.flags | set) & ~clear) | PTE_PRESENT;
    return pte;
  }
  protect(va, prot) {
    const pte = this.lookup(va);
    if (!pte) return false;
    const keep = pte.flags & (PTE_USER | PTE_COW | PTE_SHARED | PTE_ACCESSED | PTE_DIRTY);
    pte.flags = protToPteFlags(prot, { user: Boolean(keep & PTE_USER) }) | keep;
    if (!(prot & PROT_WRITE)) pte.flags &= ~PTE_WRITABLE;
    return true;
  }
  markAccessed(va, write = false) {
    const pte = this.lookup(va);
    if (!pte) return;
    pte.flags |= PTE_ACCESSED;
    if (write) pte.flags |= PTE_DIRTY;
  }
  clearAccessedDirty() {
    let accessed = 0; let dirty = 0;
    for (const { pte } of this.entries()) {
      if (pte.flags & PTE_ACCESSED) accessed++;
      if (pte.flags & PTE_DIRTY) dirty++;
      pte.flags &= ~(PTE_ACCESSED | PTE_DIRTY);
    }
    return { accessed, dirty };
  }
  *entries() {
    const walk = function* (node, prefix) {
      const sorted = [...node.entries.entries()].sort((a, b) => a[0] - b[0]);
      for (const [index, value] of sorted) {
        if (node.level === 1) {
          const va = composeAddress({ ...prefix, pt: index });
          yield { va, frame: value.frame, flags: value.flags, pte: value };
        } else {
          const key = node.level === 4 ? 'pml4' : node.level === 3 ? 'pdpt' : 'pd';
          yield* walk(value, { ...prefix, [key]: index });
        }
      }
    };
    yield* walk(this.root, {});
  }
  mappings() { return [...this.entries()]; }
  mappedAddresses() { return this.mappings().map((m) => m.va); }
  frames() { return this.mappings().map((m) => m.frame); }
  cowPages() { return this.mappings().filter((m) => m.flags & PTE_COW); }
  dirtyPages() { return this.mappings().filter((m) => m.flags & PTE_DIRTY); }
  clone({ cow = false, onShare = null } = {}) {
    const copy = new PageTable({ asid: this.asid });
    for (const { va, frame, flags } of this.entries()) {
      let nextFlags = flags;
      if (cow && !(flags & PTE_SHARED) && (flags & PTE_WRITABLE)) {
        nextFlags = (flags & ~PTE_WRITABLE) | PTE_COW;
        // Parent becomes read-only COW too.
        const parentPte = this.lookup(va);
        parentPte.flags = nextFlags;
      } else if (cow && !(flags & PTE_SHARED)) {
        nextFlags = flags | PTE_COW;
        this.lookup(va).flags = nextFlags;
      }
      copy.map(va, frame, nextFlags);
      if (onShare) onShare(frame, va);
    }
    return copy;
  }
  clear(onUnmap = null) {
    const all = this.mappings();
    for (const { va, frame, flags } of all) if (onUnmap) onUnmap(frame, va, flags);
    this.root = new TableNode(4);
    this.mappedPages = 0;
    this.tablePages = 1;
    return all.length;
  }
  stats() {
    const all = this.mappings();
    return {
      asid: this.asid, mappedPages: this.mappedPages, tablePages: this.tablePages,
      residentBytes: this.mappedPages * PAGE_SIZE,
      cowPages: all.filter((m) => m.flags & PTE_COW).length,
      writablePages: all.filter((m) => m.flags & PTE_WRITABLE).length,
      userPages: all.filter((m) => m.flags & PTE_USER).length,
      dirtyPages: all.filter((m) => m.flags & PTE_DIRTY).length,
      accessedPages: all.filter((m) => m.flags & PTE_ACCESSED).length,
      sharedPages: all.filter((m) => m.flags & PTE_SHARED).length,
    };
  }
}

export class TLB {
  constructor({ capacity = 128 } = {}) {
    if (!Number.isInteger(capacity) || capacity <= 0) fail('EINVAL', 'TLB capacity');
    this.capacity = capacity;
    this.entries = new Map(); // key `${asid}:${vpn}` -> entry, insertion = LRU order
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
    this.invalidations = 0;
    this.flushes = 0;
    this.shootdowns = 0;
  }
  _key(asid, va) { return `${asid}:${Math.floor(va / PAGE_SIZE)}`; }
  lookup(asid, va) {
    const key = this._key(asid, va);
    const entry = this.entries.get(key);
    if (!entry) { this.misses++; return null; }
    this.entries.delete(key);
    this.entries.set(key, entry); // refresh LRU position
    entry.lastUsed = ++this._clock;
    this.hits++;
    return entry;
  }
  peek(asid, va) { return this.entries.get(this._key(asid, va)) ?? null; }
  insert(asid, va, frame, flags) {
    const key = this._key(asid, va);
    if (this.entries.has(key)) this.entries.delete(key);
    else if (this.entries.size >= this.capacity) {
      const oldest = this.entries.keys().next().value;
      this.entries.delete(oldest);
      this.evictions++;
    }
    const entry = {
      asid, vpn: Math.floor(va / PAGE_SIZE), va: Math.floor(va / PAGE_SIZE) * PAGE_SIZE,
      frame, flags, insertedAt: ++this._clock, lastUsed: this._clock,
    };
    this.entries.set(key, entry);
    return entry;
  }
  _clock = 0;
  invalidate(asid, va) {
    const removed = this.entries.delete(this._key(asid, va));
    if (removed) this.invalidations++;
    return removed;
  }
  invalidateRange(asid, start, end) {
    let removed = 0;
    for (let va = Math.floor(start / PAGE_SIZE) * PAGE_SIZE; va < end; va += PAGE_SIZE) {
      if (this.invalidate(asid, va)) removed++;
    }
    return removed;
  }
  flushAsid(asid) {
    let removed = 0;
    for (const key of [...this.entries.keys()]) {
      if (key.startsWith(`${asid}:`)) { this.entries.delete(key); removed++; }
    }
    this.flushes++;
    return removed;
  }
  flushAll() {
    const removed = this.entries.size;
    this.entries.clear();
    this.flushes++;
    return removed;
  }
  shootdown(asid, va) {
    this.shootdowns++;
    return this.invalidate(asid, va);
  }
  hitRate() {
    const total = this.hits + this.misses;
    return total === 0 ? 0 : this.hits / total;
  }
  stats() {
    return {
      capacity: this.capacity, size: this.entries.size, hits: this.hits,
      misses: this.misses, hitRate: Number(this.hitRate().toFixed(4)),
      evictions: this.evictions, invalidations: this.invalidations,
      flushes: this.flushes, shootdowns: this.shootdowns,
    };
  }
  snapshot() { return [...this.entries.values()].map((e) => ({ ...e })); }
}

export class MMU {
  constructor({ physical, tlb = new TLB(), pageTable = new PageTable() } = {}) {
    if (!physical) fail('EINVAL', 'MMU needs physical memory');
    this.physical = physical;
    this.tlb = tlb;
    this.pageTable = pageTable;
    this.faults = 0;
    this.cowFaults = 0;
    this.protectionFaults = 0;
    this.onFault = null; // (va, access) => true if handled (demand paging / COW)
  }
  get asid() { return this.pageTable.asid; }
  translate(va, { write = false, user = true, exec = false, retry = true } = {}) {
    const cached = this.tlb.lookup(this.asid, va);
    let frame; let flags;
    if (cached) { frame = cached.frame; flags = cached.flags; }
    else {
      const pte = this.pageTable.lookup(va);
      if (!pte || !(pte.flags & PTE_PRESENT)) {
        return this._fault(va, { write, user, exec, present: false, retry });
      }
      frame = pte.frame; flags = pte.flags;
      this.tlb.insert(this.asid, va, frame, flags);
    }
    if (user && !(flags & PTE_USER)) {
      return this._fault(va, { write, user, exec, present: true, retry, reason: 'supervisor page' });
    }
    if (write && !(flags & PTE_WRITABLE)) {
      if (flags & PTE_COW) this.cowFaults++;
      return this._fault(va, { write, user, exec, present: true, retry, reason: 'write to read-only page' });
    }
    this.pageTable.markAccessed(va, write);
    return { frame, physical: frame * PAGE_SIZE + (va % PAGE_SIZE), flags };
  }
  _fault(va, access) {
    this.faults++;
    if (access.present) this.protectionFaults++;
    if (access.retry && this.onFault && this.onFault(va, access)) {
      this.tlb.invalidate(this.asid, va);
      return this.translate(va, { ...access, retry: false });
    }
    throw new PageFault(va, access);
  }
  readByte(va) {
    const { frame } = this.translate(va, { write: false });
    return this.physical.page(frame)[va % PAGE_SIZE];
  }
  writeByte(va, value) {
    const { frame } = this.translate(va, { write: true });
    this.physical.page(frame)[va % PAGE_SIZE] = value & 0xff;
  }
  read(va, length) {
    const out = new Uint8Array(length);
    let done = 0;
    while (done < length) {
      const addr = va + done;
      const { frame } = this.translate(addr, { write: false });
      const offset = addr % PAGE_SIZE;
      const chunk = Math.min(PAGE_SIZE - offset, length - done);
      out.set(this.physical.page(frame).subarray(offset, offset + chunk), done);
      done += chunk;
    }
    return out;
  }
  write(va, bytes) {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let done = 0;
    while (done < data.length) {
      const addr = va + done;
      const { frame } = this.translate(addr, { write: true });
      const offset = addr % PAGE_SIZE;
      const chunk = Math.min(PAGE_SIZE - offset, data.length - done);
      this.physical.page(frame).set(data.subarray(done, done + chunk), offset);
      done += chunk;
    }
    return data.length;
  }
  readString(va, maxLength = 4096) {
    const bytes = [];
    for (let i = 0; i < maxLength; i++) {
      const byte = this.readByte(va + i);
      if (byte === 0) break;
      bytes.push(byte);
    }
    return new TextDecoder().decode(new Uint8Array(bytes));
  }
  writeString(va, text) {
    const encoded = new TextEncoder().encode(text);
    const withNul = new Uint8Array(encoded.length + 1);
    withNul.set(encoded);
    return this.write(va, withNul);
  }
  mapPage(va, frame, flags) {
    const result = this.pageTable.map(va, frame, flags, { replace: true });
    this.tlb.invalidate(this.asid, va);
    return result;
  }
  unmapPage(va) {
    const pte = this.pageTable.unmap(va);
    this.tlb.shootdown(this.asid, va);
    return pte;
  }
  stats() {
    return {
      faults: this.faults, cowFaults: this.cowFaults,
      protectionFaults: this.protectionFaults,
      pageTable: this.pageTable.stats(), tlb: this.tlb.stats(),
    };
  }
}
export { PAGE_SHIFT };
