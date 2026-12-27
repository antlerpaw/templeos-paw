const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();
export function crc32(bytes, start = 0, length = bytes.length - start) {
  let crc = 0xffffffff;
  for (let i = 0; i < length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[start + i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export function adler32(bytes) {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}
export function fnv1a32(bytes) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}
export function sum8(bytes) {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 1) sum = (sum + bytes[i]) & 0xff;
  return sum;
}
export function xor8(bytes) {
  let value = 0;
  for (let i = 0; i < bytes.length; i += 1) value ^= bytes[i];
  return value & 0xff;
}
export class RomError extends Error {
  constructor(message) {
    super(message);
    this.name = "RomError";
  }
}
export const MAPPER = Object.freeze({
  NROM: 0,
  MMC1: 1,
  UXROM: 2,
  CNROM: 3,
  AXROM: 7,
});
export const MAPPER_NAMES = Object.freeze({
  0: "NROM",
  1: "MMC1",
  2: "UxROM",
  3: "CNROM",
  7: "AxROM",
});
export function parseINes(bytes) {
  if (bytes.length < 16) throw new RomError("ROM too short for iNES header");
  if (bytes[0] !== 0x4e || bytes[1] !== 0x45 || bytes[2] !== 0x53 || bytes[3] !== 0x1a) {
    throw new RomError("bad iNES magic");
  }
  const prgBanks = bytes[4];
  const chrBanks = bytes[5];
  const flags6 = bytes[6];
  const flags7 = bytes[7];
  const mapper = (flags6 >> 4) | (flags7 & 0xf0);
  const mirroring = flags6 & 0x08 ? "four" : flags6 & 0x01 ? "vertical" : "horizontal";
  const hasTrainer = (flags6 & 0x04) !== 0;
  const hasBattery = (flags6 & 0x02) !== 0;
  const prgSize = prgBanks * 16384;
  const chrSize = chrBanks * 8192;
  let offset = 16 + (hasTrainer ? 512 : 0);
  if (bytes.length < offset + prgSize + chrSize) {
    throw new RomError(`ROM truncated: need ${offset + prgSize + chrSize} bytes, have ${bytes.length}`);
  }
  const prg = bytes.slice(offset, offset + prgSize);
  offset += prgSize;
  const chr = chrSize > 0 ? bytes.slice(offset, offset + chrSize) : new Uint8Array(8192);
  return {
    format: "ines",
    prgBanks,
    chrBanks,
    mapper,
    mapperName: MAPPER_NAMES[mapper] ?? `mapper-${mapper}`,
    mirroring,
    hasTrainer,
    hasBattery,
    prg,
    chr,
    chrRam: chrSize === 0,
    prgCrc: crc32(prg),
    chrCrc: crc32(chr),
  };
}
export function buildINes({ prg, chr, mapper = 0, mirroring = "horizontal", battery = false }) {
  if (prg.length % 16384 !== 0) throw new RomError("PRG size must be a multiple of 16 KiB");
  if (chr.length % 8192 !== 0) throw new RomError("CHR size must be a multiple of 8 KiB");
  const header = new Uint8Array(16);
  header[0] = 0x4e;
  header[1] = 0x45;
  header[2] = 0x53;
  header[3] = 0x1a;
  header[4] = prg.length / 16384;
  header[5] = chr.length / 8192;
  let flags6 = ((mapper & 0x0f) << 4);
  if (mirroring === "vertical") flags6 |= 0x01;
  if (mirroring === "four") flags6 |= 0x08;
  if (battery) flags6 |= 0x02;
  header[6] = flags6;
  header[7] = mapper & 0xf0;
  const out = new Uint8Array(16 + prg.length + chr.length);
  out.set(header, 0);
  out.set(prg, 16);
  out.set(chr, 16 + prg.length);
  return out;
}
export const PAWROM_MAGIC = Object.freeze([0x50, 0x41, 0x57, 0x52, 0x4f, 0x4d, 0x1a, 0x00]);
export function buildPawRom({ title = "UNTITLED", prg, chr, mapper = 0, mirroring = "horizontal", entry = 0x8000 }) {
  const titleBytes = new TextEncoder().encode(String(title).slice(0, 32));
  const headerSize = 64;
  const out = new Uint8Array(headerSize + prg.length + chr.length);
  out.set(PAWROM_MAGIC, 0);
  out[8] = 1;
  out[9] = mapper & 0xff;
  out[10] = mirroring === "vertical" ? 1 : mirroring === "four" ? 2 : 0;
  out[11] = titleBytes.length;
  const view = new DataView(out.buffer);
  view.setUint32(12, prg.length, true);
  view.setUint32(16, chr.length, true);
  view.setUint16(20, entry & 0xffff, true);
  view.setUint32(24, crc32(prg), true);
  view.setUint32(28, crc32(chr), true);
  out.set(titleBytes, 32);
  out.set(prg, headerSize);
  out.set(chr, headerSize + prg.length);
  view.setUint32(60, crc32(out.subarray(0, 60)), true);
  return out;
}
export function parsePawRom(bytes) {
  if (bytes.length < 64) throw new RomError("ROM too short for PawRom header");
  for (let i = 0; i < PAWROM_MAGIC.length; i += 1) {
    if (bytes[i] !== PAWROM_MAGIC[i]) throw new RomError("bad PawRom magic");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const storedHeaderCrc = view.getUint32(60, true);
  const actualHeaderCrc = crc32(bytes.subarray(0, 60));
  if (storedHeaderCrc !== actualHeaderCrc) throw new RomError("PawRom header CRC mismatch");
  const prgSize = view.getUint32(12, true);
  const chrSize = view.getUint32(16, true);
  if (bytes.length < 64 + prgSize + chrSize) throw new RomError("PawRom truncated");
  const prg = bytes.slice(64, 64 + prgSize);
  const chr = bytes.slice(64 + prgSize, 64 + prgSize + chrSize);
  if (crc32(prg) !== view.getUint32(24, true)) throw new RomError("PawRom PRG CRC mismatch");
  if (crc32(chr) !== view.getUint32(28, true)) throw new RomError("PawRom CHR CRC mismatch");
  const titleLength = bytes[11];
  const title = new TextDecoder().decode(bytes.subarray(32, 32 + titleLength));
  const mirroring = ["horizontal", "vertical", "four"][bytes[10]] ?? "horizontal";
  return {
    format: "pawrom",
    version: bytes[8],
    title,
    mapper: bytes[9],
    mapperName: MAPPER_NAMES[bytes[9]] ?? `mapper-${bytes[9]}`,
    mirroring,
    entry: view.getUint16(20, true),
    prg,
    chr,
    chrRam: chrSize === 0,
    prgCrc: crc32(prg),
    chrCrc: crc32(chr),
  };
}
export function detectRomFormat(bytes) {
  if (bytes.length >= 4 && bytes[0] === 0x4e && bytes[1] === 0x45 && bytes[2] === 0x53) return "ines";
  if (bytes.length >= 6 && bytes[0] === 0x50 && bytes[1] === 0x41 && bytes[2] === 0x57) return "pawrom";
  return "raw";
}
export function loadRom(bytes, options = {}) {
  const format = options.format ?? detectRomFormat(bytes);
  if (format === "ines") return parseINes(bytes);
  if (format === "pawrom") return parsePawRom(bytes);
  if (format === "raw") {
    const prgSize = options.prgSize ?? Math.min(bytes.length, 32768);
    const prg = new Uint8Array(32768);
    prg.set(bytes.subarray(0, prgSize), 32768 - prgSize);
    return {
      format: "raw",
      title: options.title ?? "RAW",
      mapper: 0,
      mapperName: "NROM",
      mirroring: options.mirroring ?? "horizontal",
      entry: options.entry ?? 0x8000,
      prg,
      chr: options.chr ?? new Uint8Array(8192),
      chrRam: true,
      prgCrc: crc32(prg),
      chrCrc: 0,
    };
  }
  throw new RomError(`unknown ROM format: ${format}`);
}
export class Mapper {
  constructor(rom) {
    this.rom = rom;
    this.prg = rom.prg;
    this.chr = rom.chr && rom.chr.length > 0 ? Uint8Array.from(rom.chr) : new Uint8Array(8192);
    this.mapperId = rom.mapper ?? 0;
    this.prgBank16k = 0;
    this.chrBank8k = 0;
    this.mirroring = rom.mirroring ?? "horizontal";
    this.sram = new Uint8Array(8192);
    this.shiftRegister = 0x10;
    this.control = 0x0c;
    this.chrBank0 = 0;
    this.chrBank1 = 0;
    this.prgBankReg = 0;
    this.axromBank = 0;
    this.writeCount = 0;
  }
  get prgBankCount16k() {
    return Math.max(1, Math.floor(this.prg.length / 16384));
  }
  get chrBankCount8k() {
    return Math.max(1, Math.floor(this.chr.length / 8192));
  }
  cpuRead(address) {
    const addr = address & 0xffff;
    if (addr >= 0x6000 && addr < 0x8000) return this.sram[addr - 0x6000];
    if (addr < 0x8000) return 0;
    if (this.mapperId === MAPPER.UXROM) {
      if (addr < 0xc000) {
        const bank = this.prgBank16k % this.prgBankCount16k;
        return this.prg[bank * 16384 + (addr - 0x8000)] ?? 0;
      }
      const last = this.prgBankCount16k - 1;
      return this.prg[last * 16384 + (addr - 0xc000)] ?? 0;
    }
    if (this.mapperId === MAPPER.MMC1) {
      return this.mmc1Read(addr);
    }
    if (this.mapperId === MAPPER.AXROM) {
      const bank = this.axromBank % Math.max(1, Math.floor(this.prg.length / 32768));
      return this.prg[bank * 32768 + (addr - 0x8000)] ?? 0;
    }
    const offset = (addr - 0x8000) % this.prg.length;
    return this.prg[offset] ?? 0;
  }
  mmc1Read(addr) {
    const mode = (this.control >> 2) & 3;
    const bank = this.prgBankReg & 0x0f;
    if (mode <= 1) {
      const bank32 = (bank >> 1) % Math.max(1, Math.floor(this.prg.length / 32768));
      return this.prg[bank32 * 32768 + (addr - 0x8000)] ?? 0;
    }
    if (mode === 2) {
      if (addr < 0xc000) return this.prg[addr - 0x8000] ?? 0;
      const selected = bank % this.prgBankCount16k;
      return this.prg[selected * 16384 + (addr - 0xc000)] ?? 0;
    }
    if (addr < 0xc000) {
      const selected = bank % this.prgBankCount16k;
      return this.prg[selected * 16384 + (addr - 0x8000)] ?? 0;
    }
    const last = this.prgBankCount16k - 1;
    return this.prg[last * 16384 + (addr - 0xc000)] ?? 0;
  }
  cpuWrite(address, value) {
    const addr = address & 0xffff;
    const v = value & 0xff;
    if (addr >= 0x6000 && addr < 0x8000) {
      this.sram[addr - 0x6000] = v;
      return;
    }
    if (addr < 0x8000) return;
    this.writeCount += 1;
    switch (this.mapperId) {
      case MAPPER.UXROM:
        this.prgBank16k = v & 0x0f;
        break;
      case MAPPER.CNROM:
        this.chrBank8k = v & 0x03;
        break;
      case MAPPER.AXROM:
        this.axromBank = v & 0x07;
        this.mirroring = (v & 0x10) ? "single-high" : "single-low";
        break;
      case MAPPER.MMC1:
        this.mmc1Write(addr, v);
        break;
      default:
        break;
    }
  }
  mmc1Write(addr, value) {
    if (value & 0x80) {
      this.shiftRegister = 0x10;
      this.control |= 0x0c;
      return;
    }
    const complete = (this.shiftRegister & 1) !== 0;
    this.shiftRegister = (this.shiftRegister >> 1) | ((value & 1) << 4);
    if (!complete) return;
    const registerValue = this.shiftRegister & 0x1f;
    this.shiftRegister = 0x10;
    if (addr < 0xa000) {
      this.control = registerValue;
      const mirroringMode = registerValue & 3;
      this.mirroring = ["single-low", "single-high", "vertical", "horizontal"][mirroringMode];
    } else if (addr < 0xc000) {
      this.chrBank0 = registerValue;
    } else if (addr < 0xe000) {
      this.chrBank1 = registerValue;
    } else {
      this.prgBankReg = registerValue;
    }
  }
  ppuRead(address) {
    const addr = address & 0x1fff;
    if (this.mapperId === MAPPER.CNROM) {
      const bank = this.chrBank8k % this.chrBankCount8k;
      return this.chr[bank * 8192 + addr] ?? 0;
    }
    if (this.mapperId === MAPPER.MMC1) {
      const chrMode = (this.control >> 4) & 1;
      if (chrMode === 0) {
        const bank = (this.chrBank0 >> 1) % this.chrBankCount8k;
        return this.chr[bank * 8192 + addr] ?? 0;
      }
      const bank4k = addr < 0x1000 ? this.chrBank0 : this.chrBank1;
      const offset = (bank4k % Math.max(1, Math.floor(this.chr.length / 4096))) * 4096 + (addr & 0x0fff);
      return this.chr[offset] ?? 0;
    }
    return this.chr[addr % this.chr.length] ?? 0;
  }
  ppuWrite(address, value) {
    if (!this.rom.chrRam && this.mapperId !== MAPPER.CNROM) {
      if (this.chr.length === 0) return;
    }
    const addr = address & 0x1fff;
    if (this.mapperId === MAPPER.CNROM) {
      const bank = this.chrBank8k % this.chrBankCount8k;
      this.chr[bank * 8192 + addr] = value & 0xff;
      return;
    }
    this.chr[addr % this.chr.length] = value & 0xff;
  }
  snapshot() {
    return {
      prgBank16k: this.prgBank16k,
      chrBank8k: this.chrBank8k,
      mirroring: this.mirroring,
      sram: Uint8Array.from(this.sram),
      chr: Uint8Array.from(this.chr),
      shiftRegister: this.shiftRegister,
      control: this.control,
      chrBank0: this.chrBank0,
      chrBank1: this.chrBank1,
      prgBankReg: this.prgBankReg,
      axromBank: this.axromBank,
    };
  }
  restore(state) {
    this.prgBank16k = state.prgBank16k | 0;
    this.chrBank8k = state.chrBank8k | 0;
    this.mirroring = state.mirroring;
    this.sram.set(state.sram);
    if (state.chr) this.chr.set(state.chr.subarray(0, this.chr.length));
    this.shiftRegister = state.shiftRegister | 0;
    this.control = state.control | 0;
    this.chrBank0 = state.chrBank0 | 0;
    this.chrBank1 = state.chrBank1 | 0;
    this.prgBankReg = state.prgBankReg | 0;
    this.axromBank = state.axromBank | 0;
  }
}
export function interleaveBytes(a, b) {
  if (a.length !== b.length) throw new RomError("interleave inputs must have equal length");
  const out = new Uint8Array(a.length * 2);
  for (let i = 0; i < a.length; i += 1) {
    out[i * 2] = a[i];
    out[i * 2 + 1] = b[i];
  }
  return out;
}
export function deinterleaveBytes(bytes) {
  if (bytes.length % 2 !== 0) throw new RomError("deinterleave input must have even length");
  const a = new Uint8Array(bytes.length / 2);
  const b = new Uint8Array(bytes.length / 2);
  for (let i = 0; i < a.length; i += 1) {
    a[i] = bytes[i * 2];
    b[i] = bytes[i * 2 + 1];
  }
  return [a, b];
}
export function byteswap16(bytes) {
  if (bytes.length % 2 !== 0) throw new RomError("byteswap input must have even length");
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 2) {
    out[i] = bytes[i + 1];
    out[i + 1] = bytes[i];
  }
  return out;
}
export function verifyRomSet(manifest, files) {
  const results = [];
  let ok = true;
  for (const entry of manifest) {
    const data = files[entry.name];
    if (!data) {
      results.push({ name: entry.name, status: "missing" });
      ok = false;
      continue;
    }
    if (entry.size !== undefined && data.length !== entry.size) {
      results.push({ name: entry.name, status: "bad-size", expected: entry.size, actual: data.length });
      ok = false;
      continue;
    }
    const actualCrc = crc32(data);
    if (entry.crc !== undefined && actualCrc !== (entry.crc >>> 0)) {
      results.push({ name: entry.name, status: "bad-crc", expected: entry.crc >>> 0, actual: actualCrc });
      ok = false;
      continue;
    }
    results.push({ name: entry.name, status: "ok", crc: actualCrc, size: data.length });
  }
  const extra = Object.keys(files).filter((name) => !manifest.some((entry) => entry.name === name));
  return { ok, results, extra };
}
export function applyIpsPatch(rom, patch) {
  const magic = "PATCH";
  for (let i = 0; i < magic.length; i += 1) {
    if (patch[i] !== magic.charCodeAt(i)) throw new RomError("bad IPS magic");
  }
  let offset = 5;
  let out = Uint8Array.from(rom);
  const ensureSize = (size) => {
    if (size > out.length) {
      const grown = new Uint8Array(size);
      grown.set(out);
      out = grown;
    }
  };
  while (offset + 3 <= patch.length) {
    if (patch[offset] === 0x45 && patch[offset + 1] === 0x4f && patch[offset + 2] === 0x46) {
      offset += 3;
      if (offset + 3 <= patch.length) {
        const truncate = (patch[offset] << 16) | (patch[offset + 1] << 8) | patch[offset + 2];
        out = out.slice(0, truncate);
      }
      return out;
    }
    const address = (patch[offset] << 16) | (patch[offset + 1] << 8) | patch[offset + 2];
    offset += 3;
    if (offset + 2 > patch.length) throw new RomError("truncated IPS record");
    const size = (patch[offset] << 8) | patch[offset + 1];
    offset += 2;
    if (size === 0) {
      if (offset + 3 > patch.length) throw new RomError("truncated IPS RLE record");
      const runLength = (patch[offset] << 8) | patch[offset + 1];
      const value = patch[offset + 2];
      offset += 3;
      ensureSize(address + runLength);
      out.fill(value, address, address + runLength);
    } else {
      if (offset + size > patch.length) throw new RomError("truncated IPS data");
      ensureSize(address + size);
      out.set(patch.subarray(offset, offset + size), address);
      offset += size;
    }
  }
  throw new RomError("IPS patch missing EOF marker");
}
export function createIpsPatch(original, modified) {
  const chunks = [];
  const header = new TextEncoder().encode("PATCH");
  chunks.push(header);
  let i = 0;
  const limit = Math.max(original.length, modified.length);
  while (i < limit) {
    if (i < original.length && i < modified.length && original[i] === modified[i]) {
      i += 1;
      continue;
    }
    const start = i;
    while (i < limit && i - start < 0xffff) {
      const same = i < original.length && i < modified.length && original[i] === modified[i];
      if (same) {
        let run = 0;
        while (i + run < limit && run < 8) {
          const a = original[i + run];
          const b = modified[i + run];
          if (a !== b) break;
          run += 1;
        }
        if (run >= 8) break;
      }
      i += 1;
    }
    const data = modified.subarray(start, Math.min(i, modified.length));
    if (data.length > 0) {
      const record = new Uint8Array(5 + data.length);
      record[0] = (start >> 16) & 0xff;
      record[1] = (start >> 8) & 0xff;
      record[2] = start & 0xff;
      record[3] = (data.length >> 8) & 0xff;
      record[4] = data.length & 0xff;
      record.set(data, 5);
      chunks.push(record);
    }
  }
  chunks.push(new TextEncoder().encode("EOF"));
  if (modified.length !== original.length) {
    const trunc = new Uint8Array(3);
    trunc[0] = (modified.length >> 16) & 0xff;
    trunc[1] = (modified.length >> 8) & 0xff;
    trunc[2] = modified.length & 0xff;
    chunks.push(trunc);
  }
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
export function splitBanks(bytes, bankSize) {
  if (bankSize <= 0) throw new RangeError("bank size must be positive");
  const banks = [];
  for (let offset = 0; offset < bytes.length; offset += bankSize) {
    banks.push(bytes.slice(offset, offset + bankSize));
  }
  return banks;
}
export function describeRom(rom) {
  const lines = [];
  lines.push(`format: ${rom.format}`);
  if (rom.title) lines.push(`title: ${rom.title}`);
  lines.push(`mapper: ${rom.mapper} (${rom.mapperName ?? "unknown"})`);
  lines.push(`mirroring: ${rom.mirroring}`);
  lines.push(`prg: ${rom.prg.length} bytes crc=${(rom.prgCrc >>> 0).toString(16).padStart(8, "0")}`);
  lines.push(`chr: ${rom.chr.length} bytes crc=${(rom.chrCrc >>> 0).toString(16).padStart(8, "0")}${rom.chrRam ? " (RAM)" : ""}`);
  return lines.join("\n");
}
