import {
  u32,
  u64,
  readU16BE,
  readU32BE,
  readU64BE,
  writeU16BE,
  writeU32BE,
  writeU64BE,
  byteSwap32,
  checksum32,
  crc32,
} from "./util.mjs";
export const RDRAM_BASE = 0x00000000;
export const RSP_DMEM_BASE = 0x04000000;
export const RSP_IMEM_BASE = 0x04001000;
export const RSP_REGS_BASE = 0x04040000;
export const RDP_REGS_BASE = 0x04100000;
export const MI_REGS_BASE = 0x04300000;
export const VI_REGS_BASE = 0x04400000;
export const AI_REGS_BASE = 0x04500000;
export const PI_REGS_BASE = 0x04600000;
export const RI_REGS_BASE = 0x04700000;
export const SI_REGS_BASE = 0x04800000;
export const PIF_RAM_BASE = 0x1fc007c0;
export const CART_ROM_BASE = 0x10000000;
export const CART_SRAM_BASE = 0x08000000;
export const DEFAULT_RDRAM_SIZE = 8 * 1024 * 1024;
export const SP_MEM_SIZE = 0x1000;
export const PIF_RAM_SIZE = 64;
export class BusError extends Error {
  constructor(address, write) {
    super(
      "bus error at 0x" +
        u32(address).toString(16) +
        (write ? " (write)" : " (read)"),
    );
    this.name = "BusError";
    this.address = u32(address);
    this.write = Boolean(write);
  }
}
export class CartridgeHeader {
  constructor(bytes) {
    if (!bytes || bytes.length < 0x40) {
      throw new Error("cartridge image too small for header");
    }
    this.raw = bytes.slice(0, 0x40);
    this.piBsdDom1LatReg = bytes[0];
    this.piBsdDom1PgsReg = bytes[1];
    this.piBsdDom1PwdReg = bytes[2];
    this.piBsdDom1RlsReg = bytes[3];
    this.clockRate = readU32BE(bytes, 0x04);
    this.bootAddress = readU32BE(bytes, 0x08);
    this.release = readU32BE(bytes, 0x0c);
    this.crc1 = readU32BE(bytes, 0x10);
    this.crc2 = readU32BE(bytes, 0x14);
    this.reserved1 = readU32BE(bytes, 0x18);
    this.reserved2 = readU32BE(bytes, 0x1c);
    this.name = decodeCartName(bytes, 0x20, 20);
    this.reserved3 = readU32BE(bytes, 0x34);
    this.manufacturer = String.fromCharCode(bytes[0x38], bytes[0x39]);
    this.cartridgeId = String.fromCharCode(bytes[0x3a], bytes[0x3b]);
    this.countryCode = String.fromCharCode(bytes[0x3c]);
    this.version = bytes[0x3d];
    this.entryPoint = this.bootAddress;
  }
  regionName() {
    const names = {
      J: "Japan",
      E: "North America",
      P: "Europe",
      A: "Asia",
      B: "Brazil",
      C: "China",
      D: "Germany",
      F: "France",
      I: "Italy",
      S: "Spain",
      U: "Australia",
      X: "Europe",
      Y: "Europe",
    };
    return names[this.countryCode] || "Unknown";
  }
  isPal() {
    return "PXYDFS I".includes(this.countryCode);
  }
  isNtsc() {
    return "JEA".includes(this.countryCode);
  }
  toJSON() {
    return {
      name: this.name,
      bootAddress: this.bootAddress,
      clockRate: this.clockRate,
      crc1: this.crc1,
      crc2: this.crc2,
      manufacturer: this.manufacturer,
      cartridgeId: this.cartridgeId,
      countryCode: this.countryCode,
      region: this.regionName(),
      version: this.version,
    };
  }
}
function decodeCartName(bytes, offset, length) {
  let out = "";
  for (let i = 0; i < length; i += 1) {
    const code = bytes[offset + i];
    if (code === 0) {
      break;
    }
    if (code >= 0x20 && code < 0x7f) {
      out += String.fromCharCode(code);
    } else {
      out += "?";
    }
  }
  return out.trimEnd();
}
export function detectRomByteOrder(bytes) {
  if (bytes.length < 4) {
    return "unknown";
  }
  const magic = readU32BE(bytes, 0);
  if (magic === 0x80371240) {
    return "z64";
  }
  if (magic === 0x37804012) {
    return "v64";
  }
  if (magic === 0x40123780) {
    return "n64";
  }
  return "unknown";
}
export function normalizeRom(bytes) {
  const order = detectRomByteOrder(bytes);
  const out = new Uint8Array(bytes.length);
  out.set(bytes);
  if (order === "v64") {
    for (let i = 0; i + 1 < out.length; i += 2) {
      const tmp = out[i];
      out[i] = out[i + 1];
      out[i + 1] = tmp;
    }
  } else if (order === "n64") {
    for (let i = 0; i + 3 < out.length; i += 4) {
      const a = out[i];
      const b = out[i + 1];
      const c = out[i + 2];
      const d = out[i + 3];
      out[i] = d;
      out[i + 1] = c;
      out[i + 2] = b;
      out[i + 3] = a;
    }
  }
  return out;
}
export function buildCartridgeHeader(options = {}) {
  const bytes = new Uint8Array(0x40);
  bytes[0] = options.lat ?? 0x80;
  bytes[1] = options.pgs ?? 0x37;
  bytes[2] = options.pwd ?? 0x12;
  bytes[3] = options.rls ?? 0x40;
  writeU32BE(bytes, 0x04, options.clockRate ?? 0x0000000f);
  writeU32BE(bytes, 0x08, options.bootAddress ?? 0x80000400);
  writeU32BE(bytes, 0x0c, options.release ?? 0);
  writeU32BE(bytes, 0x10, options.crc1 ?? 0);
  writeU32BE(bytes, 0x14, options.crc2 ?? 0);
  const name = String(options.name ?? "TEMPLEOS-PAW");
  for (let i = 0; i < 20; i += 1) {
    if (i < name.length) {
      bytes[0x20 + i] = name.charCodeAt(i) & 0x7f;
    } else {
      bytes[0x20 + i] = 0x20;
    }
  }
  const manufacturer = String(options.manufacturer ?? "01");
  bytes[0x38] = manufacturer.charCodeAt(0) || 0x30;
  bytes[0x39] = manufacturer.charCodeAt(1) || 0x31;
  const cartId = String(options.cartridgeId ?? "TP");
  bytes[0x3a] = cartId.charCodeAt(0) || 0x54;
  bytes[0x3b] = cartId.charCodeAt(1) || 0x50;
  bytes[0x3c] = String(options.countryCode ?? "E").charCodeAt(0);
  bytes[0x3d] = options.version ?? 0;
  return bytes;
}
export function cicChecksum(rom, seed = 0x3f) {
  let t1 = seed >>> 0;
  let t2 = seed >>> 0;
  let t3 = seed >>> 0;
  let t4 = seed >>> 0;
  let t5 = seed >>> 0;
  let t6 = seed >>> 0;
  const start = 0x1000;
  const end = Math.min(rom.length, 0x101000);
  for (let i = start; i + 4 <= end; i += 4) {
    const word = readU32BE(rom, i);
    const sum = u32(t6 + word);
    if (sum < t6) {
      t4 = u32(t4 + 1);
    }
    t6 = sum;
    t3 = u32(t3 ^ word);
    const rot = word & 0x1f;
    const rotated = u32((word << rot) | (word >>> ((32 - rot) & 31)));
    t5 = u32(t5 + rotated);
    if (t2 > word) {
      t2 = u32(t2 ^ rotated);
    } else {
      t2 = u32(t2 ^ (t6 ^ word));
    }
    t1 = u32(t1 + (t5 ^ word));
  }
  const crc1 = u32(t6 ^ t4 ^ t3);
  const crc2 = u32(t5 ^ t2 ^ t1);
  return { crc1, crc2 };
}
export class RegisterBlock {
  constructor(name, size, defaults = {}) {
    this.name = name;
    this.size = size;
    this.values = new Uint32Array(size);
    this.readHooks = new Map();
    this.writeHooks = new Map();
    for (const key of Object.keys(defaults)) {
      this.values[Number(key)] = u32(defaults[key]);
    }
  }
  onRead(index, fn) {
    this.readHooks.set(index, fn);
  }
  onWrite(index, fn) {
    this.writeHooks.set(index, fn);
  }
  read(index) {
    const hook = this.readHooks.get(index);
    if (hook) {
      return u32(hook(this.values[index] || 0));
    }
    return this.values[index] || 0;
  }
  write(index, value) {
    const v = u32(value);
    const hook = this.writeHooks.get(index);
    if (hook) {
      const stored = hook(v, this.values[index] || 0);
      if (stored !== undefined) {
        this.values[index] = u32(stored);
      }
      return;
    }
    this.values[index] = v;
  }
  reset() {
    this.values.fill(0);
  }
  snapshot() {
    return Array.from(this.values);
  }
  restore(data) {
    this.values.set(data);
  }
}
export class MemoryBus {
  constructor(options = {}) {
    this.rdramSize = options.rdramSize ?? DEFAULT_RDRAM_SIZE;
    this.rdram = new Uint8Array(this.rdramSize);
    this.dmem = new Uint8Array(SP_MEM_SIZE);
    this.imem = new Uint8Array(SP_MEM_SIZE);
    this.pifRam = new Uint8Array(PIF_RAM_SIZE);
    this.sram = new Uint8Array(options.sramSize ?? 32768);
    this.rom = new Uint8Array(0);
    this.header = null;
    this.mmio = new Map();
    this.readCount = 0;
    this.writeCount = 0;
    this.watchpoints = [];
    this.onWatchpoint = null;
    this.dmaLog = [];
  }
  loadRom(bytes) {
    this.rom = normalizeRom(bytes);
    if (this.rom.length >= 0x40) {
      this.header = new CartridgeHeader(this.rom);
    } else {
      this.header = null;
    }
    return this.header;
  }
  mapMmio(base, block) {
    this.mmio.set(u32(base), block);
  }
  findMmio(address) {
    for (const [base, block] of this.mmio) {
      const span = block.size * 4;
      if (address >= base && address < base + span) {
        return { base, block, index: (address - base) >>> 2 };
      }
    }
    return null;
  }
  addWatchpoint(address, mode = "rw") {
    const entry = { address: u32(address), mode };
    this.watchpoints.push(entry);
    return entry;
  }
  clearWatchpoints() {
    this.watchpoints.length = 0;
  }
  checkWatchpoints(address, write, value) {
    for (const wp of this.watchpoints) {
      if (wp.address !== u32(address)) {
        continue;
      }
      if (write && !wp.mode.includes("w")) {
        continue;
      }
      if (!write && !wp.mode.includes("r")) {
        continue;
      }
      if (this.onWatchpoint) {
        this.onWatchpoint({ address: wp.address, write, value });
      }
    }
  }
  regionOf(address) {
    const a = u32(address);
    if (a < this.rdramSize) {
      return "rdram";
    }
    if (a >= RSP_DMEM_BASE && a < RSP_DMEM_BASE + SP_MEM_SIZE) {
      return "dmem";
    }
    if (a >= RSP_IMEM_BASE && a < RSP_IMEM_BASE + SP_MEM_SIZE) {
      return "imem";
    }
    if (a >= CART_SRAM_BASE && a < CART_SRAM_BASE + this.sram.length) {
      return "sram";
    }
    if (a >= CART_ROM_BASE && a < CART_ROM_BASE + Math.max(this.rom.length, 0x1000)) {
      return "rom";
    }
    if (a >= PIF_RAM_BASE && a < PIF_RAM_BASE + PIF_RAM_SIZE) {
      return "pif";
    }
    if (this.findMmio(a)) {
      return "mmio";
    }
    return "unmapped";
  }
  backingStore(address) {
    const a = u32(address);
    if (a < this.rdramSize) {
      return { bytes: this.rdram, offset: a, writable: true };
    }
    if (a >= RSP_DMEM_BASE && a < RSP_DMEM_BASE + SP_MEM_SIZE) {
      return { bytes: this.dmem, offset: a - RSP_DMEM_BASE, writable: true };
    }
    if (a >= RSP_IMEM_BASE && a < RSP_IMEM_BASE + SP_MEM_SIZE) {
      return { bytes: this.imem, offset: a - RSP_IMEM_BASE, writable: true };
    }
    if (a >= CART_SRAM_BASE && a < CART_SRAM_BASE + this.sram.length) {
      return { bytes: this.sram, offset: a - CART_SRAM_BASE, writable: true };
    }
    if (a >= CART_ROM_BASE && a < CART_ROM_BASE + this.rom.length) {
      return { bytes: this.rom, offset: a - CART_ROM_BASE, writable: false };
    }
    if (a >= PIF_RAM_BASE && a < PIF_RAM_BASE + PIF_RAM_SIZE) {
      return { bytes: this.pifRam, offset: a - PIF_RAM_BASE, writable: true };
    }
    return null;
  }
  read8(address) {
    this.readCount += 1;
    const store = this.backingStore(address);
    if (store) {
      const value = store.bytes[store.offset];
      this.checkWatchpoints(address, false, value);
      return value;
    }
    const mmio = this.findMmio(u32(address) & ~3);
    if (mmio) {
      const word = mmio.block.read(mmio.index);
      const shift = 24 - ((address & 3) << 3);
      return (word >>> shift) & 0xff;
    }
    throw new BusError(address, false);
  }
  read16(address) {
    this.readCount += 1;
    const store = this.backingStore(address);
    if (store) {
      const value = readU16BE(store.bytes, store.offset);
      this.checkWatchpoints(address, false, value);
      return value;
    }
    const mmio = this.findMmio(u32(address) & ~3);
    if (mmio) {
      const word = mmio.block.read(mmio.index);
      if ((address & 2) === 0) {
        return (word >>> 16) & 0xffff;
      }
      return word & 0xffff;
    }
    throw new BusError(address, false);
  }
  read32(address) {
    this.readCount += 1;
    const store = this.backingStore(address);
    if (store) {
      const value = readU32BE(store.bytes, store.offset);
      this.checkWatchpoints(address, false, value);
      return value;
    }
    const mmio = this.findMmio(u32(address));
    if (mmio) {
      return mmio.block.read(mmio.index);
    }
    throw new BusError(address, false);
  }
  read64(address) {
    this.readCount += 1;
    const store = this.backingStore(address);
    if (store) {
      const value = readU64BE(store.bytes, store.offset);
      this.checkWatchpoints(address, false, value);
      return value;
    }
    const hi = BigInt(this.read32(address));
    const lo = BigInt(this.read32(u32(address + 4)));
    return u64((hi << 32n) | lo);
  }
  write8(address, value) {
    this.writeCount += 1;
    const store = this.backingStore(address);
    if (store) {
      if (store.writable) {
        store.bytes[store.offset] = value & 0xff;
      }
      this.checkWatchpoints(address, true, value & 0xff);
      return;
    }
    const aligned = u32(address) & ~3;
    const mmio = this.findMmio(aligned);
    if (mmio) {
      const shift = 24 - ((address & 3) << 3);
      const old = mmio.block.read(mmio.index);
      const mask = 0xff << shift;
      const next = u32((old & ~mask) | ((value & 0xff) << shift));
      mmio.block.write(mmio.index, next);
      return;
    }
    throw new BusError(address, true);
  }
  write16(address, value) {
    this.writeCount += 1;
    const store = this.backingStore(address);
    if (store) {
      if (store.writable) {
        writeU16BE(store.bytes, store.offset, value);
      }
      this.checkWatchpoints(address, true, value & 0xffff);
      return;
    }
    const mmio = this.findMmio(u32(address) & ~3);
    if (mmio) {
      const old = mmio.block.read(mmio.index);
      let next;
      if ((address & 2) === 0) {
        next = u32((old & 0x0000ffff) | ((value & 0xffff) << 16));
      } else {
        next = u32((old & 0xffff0000) | (value & 0xffff));
      }
      mmio.block.write(mmio.index, next);
      return;
    }
    throw new BusError(address, true);
  }
  write32(address, value) {
    this.writeCount += 1;
    const store = this.backingStore(address);
    if (store) {
      if (store.writable) {
        writeU32BE(store.bytes, store.offset, value);
      }
      this.checkWatchpoints(address, true, u32(value));
      return;
    }
    const mmio = this.findMmio(u32(address));
    if (mmio) {
      mmio.block.write(mmio.index, value);
      this.checkWatchpoints(address, true, u32(value));
      return;
    }
    throw new BusError(address, true);
  }
  write64(address, value) {
    this.writeCount += 1;
    const store = this.backingStore(address);
    if (store) {
      if (store.writable) {
        writeU64BE(store.bytes, store.offset, value);
      }
      this.checkWatchpoints(address, true, u64(value));
      return;
    }
    const v = u64(value);
    this.write32(address, Number(v >> 32n));
    this.write32(u32(address + 4), Number(v & 0xffffffffn));
  }
  readBytes(address, length) {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i += 1) {
      out[i] = this.read8(u32(address + i));
    }
    return out;
  }
  writeBytes(address, bytes) {
    for (let i = 0; i < bytes.length; i += 1) {
      this.write8(u32(address + i), bytes[i]);
    }
  }
  copyWithin(dstAddress, srcAddress, length) {
    const data = this.readBytes(srcAddress, length);
    this.writeBytes(dstAddress, data);
    return length;
  }
  fill(address, value, length) {
    for (let i = 0; i < length; i += 1) {
      this.write8(u32(address + i), value);
    }
    return length;
  }
  dmaCopy(dstAddress, srcAddress, length, channel) {
    const alignedLength = (length + 7) & ~7;
    const data = new Uint8Array(alignedLength);
    for (let i = 0; i < alignedLength; i += 1) {
      try {
        data[i] = this.read8(u32(srcAddress + i));
      } catch (err) {
        data[i] = 0;
      }
    }
    for (let i = 0; i < alignedLength; i += 1) {
      this.write8(u32(dstAddress + i), data[i]);
    }
    const entry = {
      channel,
      dst: u32(dstAddress),
      src: u32(srcAddress),
      length: alignedLength,
    };
    this.dmaLog.push(entry);
    if (this.dmaLog.length > 256) {
      this.dmaLog.shift();
    }
    return entry;
  }
  piDmaToRdram(dramAddress, cartAddress, length) {
    return this.dmaCopy(dramAddress, cartAddress, length, "PI_RD");
  }
  piDmaToCart(cartAddress, dramAddress, length) {
    return this.dmaCopy(cartAddress, dramAddress, length, "PI_WR");
  }
  siDmaToPif(dramAddress) {
    return this.dmaCopy(PIF_RAM_BASE, dramAddress, PIF_RAM_SIZE, "SI_WR");
  }
  siDmaFromPif(dramAddress) {
    return this.dmaCopy(dramAddress, PIF_RAM_BASE, PIF_RAM_SIZE, "SI_RD");
  }
  spDmaToRsp(rspAddress, dramAddress, length) {
    const base = rspAddress & 0x1000 ? RSP_IMEM_BASE : RSP_DMEM_BASE;
    const dst = base + (rspAddress & 0xfff);
    return this.dmaCopy(dst, dramAddress, length, "SP_RD");
  }
  spDmaFromRsp(dramAddress, rspAddress, length) {
    const base = rspAddress & 0x1000 ? RSP_IMEM_BASE : RSP_DMEM_BASE;
    const src = base + (rspAddress & 0xfff);
    return this.dmaCopy(dramAddress, src, length, "SP_WR");
  }
  rdramChecksum() {
    return checksum32(this.rdram);
  }
  rdramCrc() {
    return crc32(this.rdram);
  }
  reset() {
    this.rdram.fill(0);
    this.dmem.fill(0);
    this.imem.fill(0);
    this.pifRam.fill(0);
    this.readCount = 0;
    this.writeCount = 0;
    this.dmaLog.length = 0;
  }
}
export function physicalFromKseg0(address) {
  return u32(address & 0x1fffffff);
}
export function physicalFromKseg1(address) {
  return u32(address & 0x1fffffff);
}
export function isKseg0(address) {
  return address >= 0x80000000 && address < 0xa0000000;
}
export function isKseg1(address) {
  return address >= 0xa0000000 && address < 0xc0000000;
}
export function isKuseg(address) {
  return address < 0x80000000;
}
export function isKseg2(address) {
  return address >= 0xc0000000 && address < 0xe0000000;
}
export function isKseg3(address) {
  return address >= 0xe0000000;
}
export { byteSwap32 };
