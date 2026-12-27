import {
  CART_HEADER_SIZE, CART_MAGIC, DISK_MAGIC, DISK_SECTOR_SIZE,
  DISK_SECTORS, IO, ROM_BANK_SIZE,
} from "./constants.mjs";
import {
  ByteReader, ByteWriter, alignUp, bytesEqual, checksum8, crc32,
} from "./util.mjs";

export const CART_TYPE = { ROM_ONLY: 0, MBC_PAW: 1, MBC_PAW_RAM: 2, MBC_PAW_BATTERY: 3 };
export function romBanksForSize(size) {
  return Math.max(2, Math.ceil(size / ROM_BANK_SIZE));
}
export function buildCartridge(program, options = {}) {
  const title = (options.title ?? "PAWMICRO").toUpperCase().slice(0, 16);
  const entry = options.entry ?? 0;
  const romBanks = options.romBanks ?? romBanksForSize(
    CART_HEADER_SIZE + program.length);
  const romSize = romBanks * ROM_BANK_SIZE;
  const image = new Uint8Array(romSize);
  const writer = new ByteWriter(CART_HEADER_SIZE);
  writer.bytes(CART_MAGIC);
  writer.u8(1);
  writer.u8(options.type ?? CART_TYPE.MBC_PAW_RAM);
  writer.u8(romBanks);
  writer.u8(options.ramBanks ?? 4);
  writer.u16le(entry);
  writer.u16le(options.loadAddress ?? 0);
  writer.ascii(title, 16);
  writer.ascii(options.author ?? "OSAKA", 12);
  writer.u32le(program.length);
  writer.u32le(crc32(program));
  writer.fill(0, 8);
  const header = writer.toBytes();
  image.set(header.subarray(0, CART_HEADER_SIZE - 2));
  const headerChecksum = checksum8(image.subarray(0, CART_HEADER_SIZE - 2));
  image[CART_HEADER_SIZE - 2] = headerChecksum;
  image[CART_HEADER_SIZE - 1] = headerChecksum ^ 0xff;
  const programOffset = options.programOffset ?? CART_HEADER_SIZE;
  if (programOffset + program.length > image.length) {
    throw new Error("program does not fit cartridge");
  }
  image.set(program, programOffset);
  return image;
}
export function parseCartridge(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  if (data.length < CART_HEADER_SIZE) throw new Error("cartridge too small");
  if (!bytesEqual(data.subarray(0, 4), Uint8Array.from(CART_MAGIC))) {
    throw new Error("bad cartridge magic");
  }
  const reader = new ByteReader(data);
  reader.skip(4);
  const version = reader.u8();
  const type = reader.u8();
  const romBanks = reader.u8();
  const ramBanks = reader.u8();
  const entry = reader.u16le();
  const loadAddress = reader.u16le();
  const title = reader.ascii(16);
  const author = reader.ascii(12);
  const programLength = reader.u32le();
  const programCrc = reader.u32le();
  const storedChecksum = data[CART_HEADER_SIZE - 2];
  const computedChecksum = checksum8(data.subarray(0, CART_HEADER_SIZE - 2));
  const programOffset = CART_HEADER_SIZE;
  const program = data.slice(programOffset, programOffset + programLength);
  return {
    version, type, romBanks, ramBanks, entry, loadAddress,
    title, author, programLength, programCrc, programOffset,
    program,
    headerValid: storedChecksum === computedChecksum &&
      data[CART_HEADER_SIZE - 1] === (storedChecksum ^ 0xff),
    programValid: crc32(program) === programCrc,
    totalSize: data.length,
  };
}
export function verifyCartridge(bytes) {
  try {
    const cart = parseCartridge(bytes);
    const errors = [];
    if (!cart.headerValid) errors.push("header checksum");
    if (!cart.programValid) errors.push("program crc");
    if (cart.version !== 1) errors.push(`version ${cart.version}`);
    if (cart.programLength > bytes.length) errors.push("truncated");
    return { ok: errors.length === 0, errors, cart };
  } catch (error) {
    return { ok: false, errors: [error.message], cart: null };
  }
}
export class Disk {
  constructor(options = {}) {
    this.sectors = options.sectors ?? DISK_SECTORS;
    this.sectorSize = options.sectorSize ?? DISK_SECTOR_SIZE;
    this.data = new Uint8Array(this.sectors * this.sectorSize);
    this.label = options.label ?? "PAWDISK";
    this.writeProtected = false;
    this.currentSector = 0;
    this.status = 0;
    this.buffer = new Uint8Array(this.sectorSize);
    this.format(this.label);
  }
  format(label = this.label) {
    this.data.fill(0);
    this.label = label.toUpperCase().slice(0, 11);
    const writer = new ByteWriter(this.sectorSize);
    writer.bytes(DISK_MAGIC);
    writer.u16le(this.sectors);
    writer.u16le(this.sectorSize);
    writer.ascii(this.label, 11);
    writer.u32le(Date.UTC(2026, 11, 27) / 1000);
    writer.u8(0xf8);
    this.data.set(writer.toBytes().subarray(0, this.sectorSize));
    return this;
  }
  checkSector(sector) {
    if (sector < 0 || sector >= this.sectors) {
      throw new Error(`sector out of range ${sector}`);
    }
  }
  readSector(sector, target = null) {
    this.checkSector(sector);
    const start = sector * this.sectorSize;
    const data = this.data.slice(start, start + this.sectorSize);
    if (target) target.set(data.subarray(0, target.length));
    this.currentSector = sector;
    this.status = 0;
    return data;
  }
  writeSector(sector, data) {
    this.checkSector(sector);
    if (this.writeProtected) throw new Error("disk write protected");
    const start = sector * this.sectorSize;
    const chunk = data instanceof Uint8Array ? data : Uint8Array.from(data);
    this.data.set(chunk.subarray(0, this.sectorSize), start);
    if (chunk.length < this.sectorSize) {
      this.data.fill(0, start + chunk.length, start + this.sectorSize);
    }
    this.currentSector = sector;
    this.status = 0;
    return this.sectorSize;
  }
  readBytes(offset, length) {
    if (offset + length > this.data.length) throw new Error("disk read overflow");
    return this.data.slice(offset, offset + length);
  }
  writeBytes(offset, bytes) {
    if (this.writeProtected) throw new Error("disk write protected");
    if (offset + bytes.length > this.data.length) {
      throw new Error("disk write overflow");
    }
    this.data.set(bytes, offset);
  }
  freeSectors() {
    let free = 0;
    for (let sector = 1; sector < this.sectors; sector++) {
      let empty = true;
      const start = sector * this.sectorSize;
      for (let i = 0; i < this.sectorSize; i++) {
        if (this.data[start + i] !== 0) { empty = false; break; }
      }
      if (empty) free++;
    }
    return free;
  }
  findFreeSector(from = 1) {
    for (let sector = from; sector < this.sectors; sector++) {
      const start = sector * this.sectorSize;
      let empty = true;
      for (let i = 0; i < this.sectorSize; i++) {
        if (this.data[start + i] !== 0) { empty = false; break; }
      }
      if (empty) return sector;
    }
    return -1;
  }
  storeFile(name, bytes) {
    const data = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
    const needed = Math.ceil((data.length + 32) / this.sectorSize);
    const first = this.findFreeSector();
    if (first < 0 || first + needed > this.sectors) {
      throw new Error("disk full");
    }
    for (let i = 0; i < needed; i++) {
      const chunk = new Uint8Array(this.sectorSize);
      if (i === 0) {
        const writer = new ByteWriter(32);
        writer.ascii(name.toUpperCase().slice(0, 16), 16);
        writer.u32le(data.length);
        writer.u32le(crc32(data));
        writer.u16le(needed);
        chunk.set(writer.toBytes());
        chunk.set(data.subarray(0, this.sectorSize - 32), 32);
      } else {
        const start = (this.sectorSize - 32) + (i - 1) * this.sectorSize;
        chunk.set(data.subarray(start, start + this.sectorSize));
      }
      this.writeSector(first + i, chunk);
    }
    return { name: name.toUpperCase(), firstSector: first, sectors: needed,
      length: data.length, crc: crc32(data) };
  }
  loadFile(firstSector) {
    const head = this.readSector(firstSector);
    const reader = new ByteReader(head);
    const name = reader.ascii(16);
    const length = reader.u32le();
    const crc = reader.u32le();
    const sectors = reader.u16le();
    const out = new Uint8Array(length);
    const firstChunk = Math.min(length, this.sectorSize - 32);
    out.set(head.subarray(32, 32 + firstChunk));
    let offset = firstChunk;
    for (let i = 1; i < sectors && offset < length; i++) {
      const sectorData = this.readSector(firstSector + i);
      const take = Math.min(this.sectorSize, length - offset);
      out.set(sectorData.subarray(0, take), offset);
      offset += take;
    }
    if (crc32(out) !== crc) throw new Error("file crc mismatch");
    return { name, bytes: out, length, crc, sectors };
  }
  listFiles() {
    const files = [];
    let sector = 1;
    while (sector < this.sectors) {
      const start = sector * this.sectorSize;
      const looksEmpty = this.data.subarray(start, start + 16)
        .every((byte) => byte === 0);
      if (looksEmpty) { sector++; continue; }
      try {
        const reader = new ByteReader(this.readSector(sector));
        const name = reader.ascii(16);
        const length = reader.u32le();
        const crc = reader.u32le();
        const sectors = reader.u16le();
        if (name === "" || sectors === 0 || sectors > this.sectors) {
          sector++;
          continue;
        }
        files.push({ name, firstSector: sector, length, crc, sectors });
        sector += sectors;
      } catch {
        sector++;
      }
    }
    return files;
  }
  readIo(offset) {
    switch (offset) {
      case IO.DISK_SECTOR_LO: return this.currentSector & 0xff;
      case IO.DISK_SECTOR_HI: return (this.currentSector >> 8) & 0xff;
      case IO.DISK_STATUS: return this.status;
      case IO.CART_CTRL: return this.writeProtected ? 1 : 0;
      default: return null;
    }
  }
  writeIo(offset, value, memory = null) {
    switch (offset) {
      case IO.DISK_SECTOR_LO:
        this.currentSector = (this.currentSector & 0xff00) | value;
        return true;
      case IO.DISK_SECTOR_HI:
        this.currentSector = (this.currentSector & 0x00ff) | (value << 8);
        return true;
      case IO.CART_CTRL:
        this.writeProtected = (value & 1) !== 0;
        return true;
      case IO.DISK_CTRL: {
        if (!memory) return true;
        try {
          if (value === 1) {
            const data = this.readSector(this.currentSector);
            memory.writeBlock(0x8000, data);
          } else if (value === 2) {
            this.writeSector(this.currentSector,
              memory.readBlock(0x8000, this.sectorSize));
          }
          this.status = 0;
        } catch {
          this.status = 0xff;
        }
        return true;
      }
      default: return false;
    }
  }
  toImage() {
    return this.data.slice();
  }
  static fromImage(bytes) {
    const disk = new Disk({
      sectors: Math.floor(bytes.length / DISK_SECTOR_SIZE),
    });
    disk.data.set(bytes.subarray(0, disk.data.length));
    if (!bytesEqual(disk.data.subarray(0, 4), Uint8Array.from(DISK_MAGIC))) {
      throw new Error("bad disk magic");
    }
    return disk;
  }
  checksum() {
    return crc32(this.data);
  }
}
export function cartridgeRomSize(bytes) {
  return alignUp(bytes.length, ROM_BANK_SIZE);
}
