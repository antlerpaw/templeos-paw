export const RAM_BASE = 0x0c000000;
export const RAM_SIZE = 16 * 1024 * 1024;
export const VRAM_BASE = 0x05000000;
export const VRAM_SIZE = 8 * 1024 * 1024;
export const AUDIO_RAM_BASE = 0x00800000;
export const AUDIO_RAM_SIZE = 2 * 1024 * 1024;
export const BIOS_BASE = 0x00000000;
export const BIOS_SIZE = 2 * 1024 * 1024;
export const FLASH_BASE = 0x00200000;
export const FLASH_SIZE = 128 * 1024;
export const TA_BASE = 0x10000000;
export const HOLLY_BASE = 0x005f8000;
export const AICA_BASE = 0x00700000;
export const GDROM_BASE = 0x005f7000;
export const MAPLE_BASE = 0x005f6c00;
export const G2_BASE = 0x005f7800;
export const SH4_REG_BASE = 0xff000000;
export const STORE_QUEUE_BASE = 0xe0000000;
export function u32(v) {
  return v >>> 0;
}
export function s32(v) {
  return v | 0;
}
export function u16(v) {
  return v & 0xffff;
}
export function u8(v) {
  return v & 0xff;
}
export function signExtend(value, bits) {
  const shift = 32 - bits;
  return (value << shift) >> shift;
}
export function clamp(value, lo, hi) {
  if (value < lo) return lo;
  if (value > hi) return hi;
  return value;
}
export function alignUp(value, alignment) {
  const mask = alignment - 1;
  return (value + mask) & ~mask;
}
export function alignDown(value, alignment) {
  return value & ~(alignment - 1);
}
export function isAligned(value, alignment) {
  return (value & (alignment - 1)) === 0;
}
export function bytesToHex(bytes, offset = 0, length = bytes.length) {
  let out = "";
  const end = Math.min(bytes.length, offset + length);
  for (let i = offset; i < end; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}
export function hexToBytes(hex) {
  const clean = hex.replace(/\s+/g, "");
  if (clean.length % 2 !== 0) throw new Error("odd hex length");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}
export function checksumBytes(bytes) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}
export function translateAddress(address) {
  const a = address >>> 0;
  if (a < 0x80000000) return a;
  if (a < 0xa0000000) return a - 0x80000000;
  if (a < 0xc0000000) return a - 0xa0000000;
  if (a < 0xe0000000) return a - 0xc0000000;
  return a;
}
export function addressArea(address) {
  const a = address >>> 0;
  if (a < 0x80000000) return "P0";
  if (a < 0xa0000000) return "P1";
  if (a < 0xc0000000) return "P2";
  if (a < 0xe0000000) return "P3";
  return "P4";
}
export const MEMORY_REGIONS = [
  { name: "bios", base: BIOS_BASE, size: BIOS_SIZE, writable: false },
  { name: "flash", base: FLASH_BASE, size: FLASH_SIZE, writable: true },
  { name: "aica-ram", base: AUDIO_RAM_BASE, size: AUDIO_RAM_SIZE, writable: true },
  { name: "vram", base: VRAM_BASE, size: VRAM_SIZE, writable: true },
  { name: "ram", base: RAM_BASE, size: RAM_SIZE, writable: true },
  { name: "holly", base: HOLLY_BASE, size: 0x8000, writable: true },
  { name: "aica-regs", base: AICA_BASE, size: 0x8000, writable: true },
  { name: "gdrom", base: GDROM_BASE, size: 0x100, writable: true },
  { name: "maple", base: MAPLE_BASE, size: 0x100, writable: true },
  { name: "g2", base: G2_BASE, size: 0x100, writable: true },
  { name: "ta", base: TA_BASE, size: 0x01000000, writable: true },
  { name: "store-queue", base: STORE_QUEUE_BASE, size: 0x04000000, writable: true },
];

export function bytesToBase64(bytes) {
  let binary = "";
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
export function base64ToBytes(text) {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}
export function encodeSparseBytes(bytes) {
  const chunks = [];
  const chunkSize = 4096;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const end = Math.min(bytes.length, offset + chunkSize);
    let nonzero = false;
    for (let i = offset; i < end; i++) {
      if (bytes[i] !== 0) { nonzero = true; break; }
    }
    if (nonzero) chunks.push([offset, bytesToBase64(bytes.subarray(offset, end))]);
  }
  return { sparse: true, length: bytes.length, chunks };
}
export function decodeSparseBytes(encoded, target) {
  const out = target || new Uint8Array(encoded && encoded.length ? encoded.length : 0);
  out.fill(0);
  if (!encoded) return out;
  if (Array.isArray(encoded)) {
    out.set(Uint8Array.from(encoded).subarray(0, out.length));
    return out;
  }
  for (const pair of encoded.chunks || []) {
    const offset = pair[0];
    const data = base64ToBytes(pair[1]);
    out.set(data.subarray(0, Math.max(0, out.length - offset)), offset);
  }
  return out;
}
export class MemoryRegion {
  constructor(name, base, size, writable = true) {
    this.name = name;
    this.base = base >>> 0;
    this.size = size >>> 0;
    this.writable = writable;
    this.data = new Uint8Array(size);
    this.readCount = 0;
    this.writeCount = 0;
  }
  contains(address) {
    const a = address >>> 0;
    return a >= this.base && a < this.base + this.size;
  }
  offset(address) {
    return (address >>> 0) - this.base;
  }
  read8(address) {
    this.readCount++;
    return this.data[this.offset(address)];
  }
  write8(address, value) {
    this.writeCount++;
    if (!this.writable) return false;
    this.data[this.offset(address)] = value & 0xff;
    return true;
  }
  clear(value = 0) {
    this.data.fill(value & 0xff);
  }
  load(offset, bytes) {
    const start = clamp(offset, 0, this.size);
    const count = Math.min(bytes.length, this.size - start);
    this.data.set(bytes.subarray ? bytes.subarray(0, count) : bytes.slice(0, count), start);
    return count;
  }
  dump(offset = 0, length = this.size) {
    const start = clamp(offset, 0, this.size);
    const end = clamp(start + length, start, this.size);
    return this.data.slice(start, end);
  }
  checksum() {
    return checksumBytes(this.data);
  }
}
export class PageTable {
  constructor(pageSize = 4096) {
    this.pageSize = pageSize;
    this.entries = new Map();
    this.tlbHits = 0;
    this.tlbMisses = 0;
    this.cache = new Map();
  }
  map(virtualPage, physicalPage, flags = {}) {
    const key = Math.floor(virtualPage / this.pageSize);
    const entry = {
      virtualPage: key * this.pageSize,
      physicalPage: Math.floor(physicalPage / this.pageSize) * this.pageSize,
      readable: flags.readable !== false,
      writable: flags.writable !== false,
      executable: flags.executable !== false,
      user: flags.user === true,
      dirty: false,
      accessed: false,
    };
    this.entries.set(key, entry);
    this.cache.delete(key);
    return entry;
  }
  unmap(virtualPage) {
    const key = Math.floor(virtualPage / this.pageSize);
    this.cache.delete(key);
    return this.entries.delete(key);
  }
  lookup(address) {
    const key = Math.floor((address >>> 0) / this.pageSize);
    if (this.cache.has(key)) {
      this.tlbHits++;
      return this.cache.get(key);
    }
    this.tlbMisses++;
    const entry = this.entries.get(key) || null;
    if (entry) this.cache.set(key, entry);
    return entry;
  }
  translate(address, access = "read") {
    const entry = this.lookup(address);
    if (!entry) return translateAddress(address);
    entry.accessed = true;
    if (access === "write") {
      if (!entry.writable) throw new Error("TLB write protect " + (address >>> 0).toString(16));
      entry.dirty = true;
    }
    if (access === "execute" && !entry.executable) {
      throw new Error("TLB execute protect " + (address >>> 0).toString(16));
    }
    if (access === "read" && !entry.readable) {
      throw new Error("TLB read protect " + (address >>> 0).toString(16));
    }
    return (entry.physicalPage + ((address >>> 0) % this.pageSize)) >>> 0;
  }
  flush() {
    this.cache.clear();
  }
  clear() {
    this.entries.clear();
    this.cache.clear();
    this.tlbHits = 0;
    this.tlbMisses = 0;
  }
  snapshot() {
    return Array.from(this.entries.values()).map((e) => ({ ...e }));
  }
  restore(list) {
    this.clear();
    for (const e of list || []) {
      this.map(e.virtualPage, e.physicalPage, e);
    }
  }
}
export class MemoryBus {
  constructor(options = {}) {
    this.ramSize = options.ramSize || RAM_SIZE;
    this.vramSize = options.vramSize || VRAM_SIZE;
    this.audioRamSize = options.audioRamSize || AUDIO_RAM_SIZE;
    this.regions = [];
    this.bios = this.addRegion("bios", BIOS_BASE, BIOS_SIZE, false);
    this.flash = this.addRegion("flash", FLASH_BASE, FLASH_SIZE, true);
    this.audioRam = this.addRegion("aica-ram", AUDIO_RAM_BASE, this.audioRamSize, true);
    this.vram = this.addRegion("vram", VRAM_BASE, this.vramSize, true);
    this.ram = this.addRegion("ram", RAM_BASE, this.ramSize, true);
    this.storeQueue = new Uint8Array(64);
    this.handlers = [];
    this.watchpoints = [];
    this.pageTable = new PageTable(options.pageSize || 4096);
    this.usePageTable = options.usePageTable === true;
    this.unmappedReads = 0;
    this.unmappedWrites = 0;
    this.lastUnmapped = 0;
    this.openBusValue = 0xffffffff;
    this.readHook = null;
    this.writeHook = null;
  }
  addRegion(name, base, size, writable = true) {
    const region = new MemoryRegion(name, base, size, writable);
    this.regions.push(region);
    return region;
  }
  registerHandler(base, size, read, write, name = "mmio") {
    const handler = { base: base >>> 0, size, read, write, name };
    this.handlers.push(handler);
    return handler;
  }
  physical(address, access = "read") {
    const a = address >>> 0;
    if (this.usePageTable && a < 0x80000000) {
      return this.pageTable.translate(a, access);
    }
    return translateAddress(a);
  }
  findRegion(address) {
    const p = this.physical(address);
    for (const region of this.regions) {
      if (region.contains(p)) return region;
      if (region.name === "ram" && p >= RAM_BASE && p < RAM_BASE + RAM_SIZE) return region;
      if (region.name === "vram" && p >= VRAM_BASE && p < VRAM_BASE + VRAM_SIZE) return region;
    }
    return null;
  }
  findHandler(address) {
    const p = this.physical(address);
    for (const handler of this.handlers) {
      if (p >= handler.base && p < handler.base + handler.size) return handler;
    }
    return null;
  }
  addWatchpoint(address, kind = "write", callback = null) {
    const wp = { address: address >>> 0, kind, callback, hits: 0, enabled: true };
    this.watchpoints.push(wp);
    return wp;
  }
  removeWatchpoint(address) {
    const before = this.watchpoints.length;
    this.watchpoints = this.watchpoints.filter((w) => w.address !== (address >>> 0));
    return before - this.watchpoints.length;
  }
  checkWatchpoints(address, kind, value) {
    for (const wp of this.watchpoints) {
      if (!wp.enabled) continue;
      if (wp.address !== (address >>> 0)) continue;
      if (wp.kind !== "rw" && wp.kind !== kind) continue;
      wp.hits++;
      if (wp.callback) wp.callback({ address: wp.address, kind, value });
    }
  }
  read8(address) {
    const a = address >>> 0;
    const p = this.physical(a, "read");
    this.checkWatchpoints(a, "read", 0);
    if (this.readHook) this.readHook(a, 1);
    if (p >= STORE_QUEUE_BASE && p < STORE_QUEUE_BASE + 0x04000000) {
      return this.storeQueue[p & 0x3f];
    }
    const handler = this.findHandler(a);
    if (handler && handler.read) return handler.read(p - handler.base, 1) & 0xff;
    const region = this.findRegion(a);
    if (!region) {
      this.unmappedReads++;
      this.lastUnmapped = a;
      return this.openBusValue & 0xff;
    }
    const off = (p - region.base) % region.size;
    region.readCount++;
    return region.data[off];
  }
  read16(address) {
    const lo = this.read8(address);
    const hi = this.read8((address + 1) >>> 0);
    return (lo | (hi << 8)) & 0xffff;
  }
  read32(address) {
    const b0 = this.read8(address);
    const b1 = this.read8((address + 1) >>> 0);
    const b2 = this.read8((address + 2) >>> 0);
    const b3 = this.read8((address + 3) >>> 0);
    return (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0;
  }
  readSigned8(address) {
    return signExtend(this.read8(address), 8);
  }
  readSigned16(address) {
    return signExtend(this.read16(address), 16);
  }
  readSigned32(address) {
    return this.read32(address) | 0;
  }
  readFloat32(address) {
    const buf = new ArrayBuffer(4);
    const view = new DataView(buf);
    view.setUint32(0, this.read32(address), true);
    return view.getFloat32(0, true);
  }
  write8(address, value) {
    const a = address >>> 0;
    const v = value & 0xff;
    const p = this.physical(a, "write");
    this.checkWatchpoints(a, "write", v);
    if (this.writeHook) this.writeHook(a, 1, v);
    if (p >= STORE_QUEUE_BASE && p < STORE_QUEUE_BASE + 0x04000000) {
      this.storeQueue[p & 0x3f] = v;
      return true;
    }
    const handler = this.findHandler(a);
    if (handler && handler.write) {
      handler.write(p - handler.base, 1, v);
      return true;
    }
    const region = this.findRegion(a);
    if (!region) {
      this.unmappedWrites++;
      this.lastUnmapped = a;
      return false;
    }
    if (!region.writable) return false;
    const off = (p - region.base) % region.size;
    region.writeCount++;
    region.data[off] = v;
    return true;
  }
  write16(address, value) {
    this.write8(address, value & 0xff);
    this.write8((address + 1) >>> 0, (value >> 8) & 0xff);
    return true;
  }
  write32(address, value) {
    const v = value >>> 0;
    this.write8(address, v & 0xff);
    this.write8((address + 1) >>> 0, (v >> 8) & 0xff);
    this.write8((address + 2) >>> 0, (v >> 16) & 0xff);
    this.write8((address + 3) >>> 0, (v >> 24) & 0xff);
    return true;
  }
  writeFloat32(address, value) {
    const buf = new ArrayBuffer(4);
    const view = new DataView(buf);
    view.setFloat32(0, value, true);
    return this.write32(address, view.getUint32(0, true));
  }
  readBytes(address, length) {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i++) out[i] = this.read8((address + i) >>> 0);
    return out;
  }
  writeBytes(address, bytes) {
    for (let i = 0; i < bytes.length; i++) {
      this.write8((address + i) >>> 0, bytes[i]);
    }
    return bytes.length;
  }
  load(address, bytes) {
    return this.writeBytes(address, bytes);
  }
  loadWords(address, words) {
    for (let i = 0; i < words.length; i++) {
      this.write16((address + i * 2) >>> 0, words[i] & 0xffff);
    }
    return words.length * 2;
  }
  copy(destination, source, length) {
    const tmp = this.readBytes(source, length);
    return this.writeBytes(destination, tmp);
  }
  fill(address, value, length) {
    for (let i = 0; i < length; i++) this.write8((address + i) >>> 0, value);
    return length;
  }
  fill32(address, value, count) {
    for (let i = 0; i < count; i++) this.write32((address + i * 4) >>> 0, value);
    return count * 4;
  }
  compare(address, bytes) {
    for (let i = 0; i < bytes.length; i++) {
      if (this.read8((address + i) >>> 0) !== bytes[i]) return i;
    }
    return -1;
  }
  search(start, length, pattern) {
    if (!pattern.length) return -1;
    for (let i = 0; i + pattern.length <= length; i++) {
      let ok = true;
      for (let j = 0; j < pattern.length; j++) {
        if (this.read8((start + i + j) >>> 0) !== pattern[j]) ok = false;
      }
      if (ok) return (start + i) >>> 0;
    }
    return -1;
  }
  readString(address, maxLength = 256) {
    let out = "";
    for (let i = 0; i < maxLength; i++) {
      const c = this.read8((address + i) >>> 0);
      if (c === 0) break;
      out += String.fromCharCode(c);
    }
    return out;
  }
  writeString(address, text, terminate = true) {
    for (let i = 0; i < text.length; i++) {
      this.write8((address + i) >>> 0, text.charCodeAt(i) & 0xff);
    }
    if (terminate) this.write8((address + text.length) >>> 0, 0);
    return text.length + (terminate ? 1 : 0);
  }
  flushStoreQueue(destination) {
    const base = destination & ~0x1f;
    for (let i = 0; i < 32; i++) {
      const src = (destination & 0x20) ? 32 + i : i;
      this.write8((base + i) >>> 0, this.storeQueue[src]);
    }
    return 32;
  }
  prefetch(address) {
    return this.read8(address);
  }
  reset() {
    for (const region of this.regions) {
      if (region.writable) region.clear(0);
    }
    this.storeQueue.fill(0);
    this.unmappedReads = 0;
    this.unmappedWrites = 0;
    this.pageTable.clear();
  }
  snapshot() {
    const regions = {};
    for (const region of this.regions) {
      regions[region.name] = encodeSparseBytes(region.data);
    }
    return {
      regions,
      storeQueue: Array.from(this.storeQueue),
      unmappedReads: this.unmappedReads,
      unmappedWrites: this.unmappedWrites,
      pageTable: this.pageTable.snapshot(),
      usePageTable: this.usePageTable,
    };
  }
  restore(state) {
    if (!state) return;
    for (const region of this.regions) {
      const data = state.regions ? state.regions[region.name] : null;
      if (data) decodeSparseBytes(data, region.data);
    }
    if (state.storeQueue) this.storeQueue.set(state.storeQueue);
    this.unmappedReads = state.unmappedReads || 0;
    this.unmappedWrites = state.unmappedWrites || 0;
    this.usePageTable = state.usePageTable === true;
    this.pageTable.restore(state.pageTable || []);
  }
  describe(address) {
    const p = this.physical(address);
    const region = this.findRegion(address);
    const handler = this.findHandler(address);
    return {
      address: address >>> 0,
      physical: p,
      area: addressArea(address),
      region: region ? region.name : null,
      handler: handler ? handler.name : null,
      offset: region ? (p - region.base) % region.size : null,
    };
  }
  stats() {
    const out = {};
    for (const region of this.regions) {
      out[region.name] = {
        reads: region.readCount,
        writes: region.writeCount,
        checksum: region.checksum(),
        size: region.size,
        base: region.base,
      };
    }
    out.unmappedReads = this.unmappedReads;
    out.unmappedWrites = this.unmappedWrites;
    return out;
  }
}
export function createMemory(options) {
  return new MemoryBus(options);
}
