import {
  alignUp, assertFs, fail, fnv1a, isPowerOfTwo, readMagic, readU16,
  readU32, toBytes, utf8Decode, utf8Encode, writeMagic, writeU16, writeU32,
} from "./util.mjs";

export const FS_MAGIC = "PAWF";
export const FS_VERSION = 2;
export const INODE_SIZE = 128;
export const DIRECT_BLOCKS = 12;
export const ROOT_INODE = 1;
export const TYPE_FREE = 0;
export const TYPE_FILE = 1;
export const TYPE_DIR = 2;
export const TYPE_SYMLINK = 3;
export const FLAG_COMPRESSED = 1;
export const FLAG_ENCRYPTED = 2;
export const FLAG_DELETED = 4;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let crc = i;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
    table[i] = crc >>> 0;
  }
  return table;
})();
export function crc32(data, seed = 0) {
  const bytes = toBytes(data);
  let crc = (seed ^ 0xffffffff) >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export class BlockDevice {
  constructor(source, blockSize = 1024) {
    assertFs(isPowerOfTwo(blockSize), "EINVAL", "block size must be a power of two");
    assertFs(blockSize >= 512 && blockSize <= 8192, "EINVAL", "block size out of range");
    this.blockSize = blockSize;
    if (typeof source === "number") {
      assertFs(source > 0 && source % blockSize === 0,
        "EINVAL", "device size must be a multiple of block size");
      this.data = new Uint8Array(source);
    } else if (source instanceof Uint8Array) {
      assertFs(source.length % blockSize === 0,
        "EINVAL", "device image must be a multiple of block size");
      this.data = source;
    } else {
      fail("EINVAL", "BlockDevice needs a byte size or Uint8Array image");
    }
    this.readCount = 0;
    this.writeCount = 0;
    this.bytesRead = 0;
    this.bytesWritten = 0;
  }
  get sizeBytes() {
    return this.data.length;
  }
  get blockCount() {
    return this.data.length / this.blockSize;
  }
  checkBlock(blockNumber) {
    assertFs(Number.isInteger(blockNumber), "EINVAL", "block number not integer");
    assertFs(blockNumber >= 0 && blockNumber < this.blockCount,
      "EINVAL", `block ${blockNumber} out of range`);
  }
  readBlock(blockNumber) {
    this.checkBlock(blockNumber);
    this.readCount++;
    this.bytesRead += this.blockSize;
    const start = blockNumber * this.blockSize;
    return this.data.slice(start, start + this.blockSize);
  }
  writeBlock(blockNumber, bytes) {
    this.checkBlock(blockNumber);
    assertFs(bytes.length === this.blockSize, "EINVAL", "short block write");
    this.writeCount++;
    this.bytesWritten += this.blockSize;
    this.data.set(bytes, blockNumber * this.blockSize);
  }
  writePartialBlock(blockNumber, bytes, byteCount) {
    this.checkBlock(blockNumber);
    const count = Math.min(byteCount, this.blockSize);
    this.writeCount++;
    this.bytesWritten += count;
    this.data.set(bytes.subarray(0, count), blockNumber * this.blockSize);
  }
  readBytes(offset, length) {
    assertFs(offset >= 0 && offset + length <= this.data.length,
      "EINVAL", "device read out of range");
    return this.data.slice(offset, offset + length);
  }
  writeBytes(offset, bytes) {
    assertFs(offset >= 0 && offset + bytes.length <= this.data.length,
      "EINVAL", "device write out of range");
    this.data.set(bytes, offset);
    this.bytesWritten += bytes.length;
  }
  zero() {
    this.data.fill(0);
  }
  cloneImage() {
    return this.data.slice();
  }
  restoreImage(image) {
    assertFs(image.length === this.data.length, "EINVAL", "image size mismatch");
    this.data.set(image);
  }
  isBlockZero(blockNumber) {
    this.checkBlock(blockNumber);
    const start = blockNumber * this.blockSize;
    for (let i = 0; i < this.blockSize; i++) {
      if (this.data[start + i] !== 0) return false;
    }
    return true;
  }
  blockHash(blockNumber) {
    const block = this.readBlock(blockNumber);
    return fnv1a(block) ^ crc32(block);
  }
  stats() {
    return {
      blockSize: this.blockSize,
      blockCount: this.blockCount,
      sizeBytes: this.sizeBytes,
      readCount: this.readCount,
      writeCount: this.writeCount,
      bytesRead: this.bytesRead,
      bytesWritten: this.bytesWritten,
    };
  }
  resetStats() {
    this.readCount = 0;
    this.writeCount = 0;
    this.bytesRead = 0;
    this.bytesWritten = 0;
  }
}
export class Bitmap {
  constructor(byteLength, count) {
    this.bytes = new Uint8Array(byteLength);
    this.count = count;
  }
  static fromBytes(bytes, count) {
    const bitmap = new Bitmap(bytes.length, count);
    bitmap.bytes.set(bytes);
    return bitmap;
  }
  check(index) {
    assertFs(index >= 0 && index < this.count, "EINVAL", `bitmap index ${index} out of range`);
  }
  get(index) {
    this.check(index);
    return (this.bytes[index >> 3] >>> (index & 7)) & 1;
  }
  set(index) {
    this.check(index);
    const before = this.get(index);
    this.bytes[index >> 3] |= 1 << (index & 7);
    return before;
  }
  clear(index) {
    this.check(index);
    const before = this.get(index);
    this.bytes[index >> 3] &= ~(1 << (index & 7));
    return before;
  }
  isSet(index) {
    return this.get(index) === 1;
  }
  countUsed() {
    let used = 0;
    for (let i = 0; i < this.count; i++) used += this.get(i);
    return used;
  }
  countFree() {
    return this.count - this.countUsed();
  }
  findFirstFree(from = 0) {
    for (let i = from; i < this.count; i++) {
      if (this.get(i) === 0) return i;
    }
    return -1;
  }
  findContiguousFree(length, from = 0) {
    let runStart = -1;
    let runLength = 0;
    for (let i = from; i < this.count; i++) {
      if (this.get(i) === 0) {
        if (runLength === 0) runStart = i;
        runLength++;
        if (runLength >= length) return runStart;
      } else {
        runStart = -1;
        runLength = 0;
      }
    }
    return -1;
  }
  freeRuns(from = 0) {
    const runs = [];
    let start = -1;
    for (let i = from; i <= this.count; i++) {
      const free = i < this.count && this.get(i) === 0;
      if (free && start < 0) start = i;
      if (!free && start >= 0) {
        runs.push({ start, length: i - start });
        start = -1;
      }
    }
    return runs;
  }
  usedIndices(from = 0) {
    const out = [];
    for (let i = from; i < this.count; i++) {
      if (this.get(i) === 1) out.push(i);
    }
    return out;
  }
  clone() {
    return Bitmap.fromBytes(this.bytes, this.count);
  }
  equals(other) {
    if (this.count !== other.count) return false;
    for (let i = 0; i < this.count; i++) {
      if (this.get(i) !== other.get(i)) return false;
    }
    return true;
  }
  diff(other) {
    const onlyHere = [];
    const onlyThere = [];
    const limit = Math.min(this.count, other.count);
    for (let i = 0; i < limit; i++) {
      if (this.get(i) === 1 && other.get(i) === 0) onlyHere.push(i);
      if (this.get(i) === 0 && other.get(i) === 1) onlyThere.push(i);
    }
    return { onlyHere, onlyThere };
  }
  toBytes(blockSize) {
    const out = new Uint8Array(blockSize);
    out.set(this.bytes.subarray(0, Math.min(blockSize, this.bytes.length)));
    return out;
  }
}
export function computeLayout(options = {}) {
  const blockSize = options.blockSize || 1024;
  const totalBlocks = options.totalBlocks || 2048;
  const inodeCount = options.inodeCount || 256;
  const journalBlocks = options.journalBlocks || 64;
  assertFs(isPowerOfTwo(blockSize) && blockSize >= 512 && blockSize <= 8192,
    "EINVAL", "bad block size");
  assertFs(totalBlocks >= 128, "EINVAL", "filesystem too small");
  assertFs(inodeCount >= 16, "EINVAL", "too few inodes");
  assertFs(journalBlocks >= 8, "EINVAL", "journal too small");
  assertFs(totalBlocks <= blockSize * 8, "EINVAL", "block bitmap too small for totalBlocks");
  assertFs(inodeCount <= blockSize * 8, "EINVAL", "inode bitmap too small for inodeCount");
  const inodeTableStart = 3;
  const inodeTableBlocks = Math.ceil((inodeCount * INODE_SIZE) / blockSize);
  const journalStart = inodeTableStart + inodeTableBlocks;
  const dataStart = journalStart + journalBlocks;
  assertFs(dataStart < totalBlocks - 8, "EINVAL", "no room for data blocks");
  return {
    blockSize,
    totalBlocks,
    inodeCount,
    journalBlocks,
    superBlock: 0,
    blockBitmapBlock: 1,
    inodeBitmapBlock: 2,
    inodeTableStart,
    inodeTableBlocks,
    journalStart,
    dataStart,
    dataBlocks: totalBlocks - dataStart,
    inodesPerBlock: Math.floor(blockSize / INODE_SIZE),
    pointersPerBlock: Math.floor(blockSize / 4),
  };
}
export function layoutFromSuper(sb) {
  return computeLayout({
    blockSize: sb.blockSize,
    totalBlocks: sb.totalBlocks,
    inodeCount: sb.inodeCount,
    journalBlocks: sb.journalBlocks,
  });
}
export function encodeSuper(sb, blockSize) {
  const out = new Uint8Array(blockSize);
  writeMagic(out, 0, FS_MAGIC);
  writeU32(out, 4, FS_VERSION);
  writeU32(out, 8, sb.blockSize);
  writeU32(out, 12, sb.totalBlocks);
  writeU32(out, 16, sb.inodeCount);
  writeU32(out, 20, sb.journalBlocks);
  writeU32(out, 24, sb.inodeTableStart);
  writeU32(out, 28, sb.inodeTableBlocks);
  writeU32(out, 32, sb.journalStart);
  writeU32(out, 36, sb.dataStart);
  writeU32(out, 40, sb.rootInode);
  writeU32(out, 44, sb.freeBlocks);
  writeU32(out, 48, sb.freeInodes);
  writeU32(out, 52, sb.mountCount);
  writeU32(out, 56, sb.createdAt);
  writeU32(out, 60, sb.lastMountAt);
  writeU32(out, 64, sb.lastCheckpointAt);
  writeU32(out, 68, sb.journalSequence);
  writeU32(out, 72, sb.features || 0);
  writeU32(out, 76, sb.state || 0);
  const label = utf8Encode(sb.label || "templeos-paw");
  out.set(label.subarray(0, 31), 80);
  writeU32(out, 112, crc32(out.subarray(0, 112)));
  return out;
}
export function decodeSuper(bytes) {
  if (bytes.length < 128) return null;
  if (readMagic(bytes, 0) !== FS_MAGIC) return null;
  const labelBytes = bytes.subarray(80, 112);
  const labelEnd = labelBytes.indexOf(0);
  const label = utf8Decode(
    labelEnd < 0 ? labelBytes : labelBytes.subarray(0, labelEnd));
  const storedChecksum = readU32(bytes, 112);
  const computedChecksum = crc32(bytes.subarray(0, 112));
  return {
    magic: FS_MAGIC,
    version: readU32(bytes, 4),
    blockSize: readU32(bytes, 8),
    totalBlocks: readU32(bytes, 12),
    inodeCount: readU32(bytes, 16),
    journalBlocks: readU32(bytes, 20),
    inodeTableStart: readU32(bytes, 24),
    inodeTableBlocks: readU32(bytes, 28),
    journalStart: readU32(bytes, 32),
    dataStart: readU32(bytes, 36),
    rootInode: readU32(bytes, 40),
    freeBlocks: readU32(bytes, 44),
    freeInodes: readU32(bytes, 48),
    mountCount: readU32(bytes, 52),
    createdAt: readU32(bytes, 56),
    lastMountAt: readU32(bytes, 60),
    lastCheckpointAt: readU32(bytes, 64),
    journalSequence: readU32(bytes, 68),
    features: readU32(bytes, 72),
    state: readU32(bytes, 76),
    label,
    checksum: storedChecksum,
    checksumValid: storedChecksum === computedChecksum,
  };
}
export function emptyInode() {
  return {
    type: TYPE_FREE,
    flags: 0,
    mode: 0,
    uid: 0,
    gid: 0,
    links: 0,
    size: 0,
    storedSize: 0,
    atime: 0,
    mtime: 0,
    ctime: 0,
    generation: 0,
    direct: new Array(DIRECT_BLOCKS).fill(0),
    indirect: 0,
    doubleIndirect: 0,
    blockCount: 0,
    checksumValid: true,
  };
}
export function encodeInode(inode) {
  const out = new Uint8Array(INODE_SIZE);
  out[0] = inode.type;
  out[1] = inode.flags;
  writeU16(out, 2, inode.mode);
  writeU32(out, 4, inode.uid);
  writeU32(out, 8, inode.gid);
  writeU32(out, 12, inode.links);
  writeU32(out, 16, inode.size);
  writeU32(out, 20, inode.storedSize);
  writeU32(out, 24, inode.atime);
  writeU32(out, 28, inode.mtime);
  writeU32(out, 32, inode.ctime);
  writeU32(out, 36, inode.generation);
  for (let i = 0; i < DIRECT_BLOCKS; i++) {
    writeU32(out, 40 + i * 4, inode.direct[i] || 0);
  }
  writeU32(out, 88, inode.indirect || 0);
  writeU32(out, 92, inode.doubleIndirect || 0);
  writeU32(out, 96, inode.blockCount || 0);
  writeU32(out, 100, inode.compressionMethod || 0);
  writeU32(out, 104, inode.originalSize || 0);
  writeU32(out, 124, crc32(out.subarray(0, 124)));
  return out;
}
export function decodeInode(bytes, offset = 0) {
  const slice = bytes.subarray(offset, offset + INODE_SIZE);
  const inode = emptyInode();
  inode.type = slice[0];
  inode.flags = slice[1];
  inode.mode = readU16(slice, 2);
  inode.uid = readU32(slice, 4);
  inode.gid = readU32(slice, 8);
  inode.links = readU32(slice, 12);
  inode.size = readU32(slice, 16);
  inode.storedSize = readU32(slice, 20);
  inode.atime = readU32(slice, 24);
  inode.mtime = readU32(slice, 28);
  inode.ctime = readU32(slice, 32);
  inode.generation = readU32(slice, 36);
  for (let i = 0; i < DIRECT_BLOCKS; i++) {
    inode.direct[i] = readU32(slice, 40 + i * 4);
  }
  inode.indirect = readU32(slice, 88);
  inode.doubleIndirect = readU32(slice, 92);
  inode.blockCount = readU32(slice, 96);
  inode.compressionMethod = readU32(slice, 100);
  inode.originalSize = readU32(slice, 104);
  inode.checksumValid = readU32(slice, 124) === crc32(slice.subarray(0, 124));
  return inode;
}
export function inodeLocation(layout, inodeNumber) {
  const perBlock = layout.inodesPerBlock;
  const block = layout.inodeTableStart + Math.floor(inodeNumber / perBlock);
  const offset = (inodeNumber % perBlock) * INODE_SIZE;
  return { block, offset, byteOffset: block * layout.blockSize + offset };
}
export function typeName(type) {
  if (type === TYPE_FILE) return "file";
  if (type === TYPE_DIR) return "directory";
  if (type === TYPE_SYMLINK) return "symlink";
  return "free";
}
export function dirEntrySize(name) {
  const nameBytes = utf8Encode(name).length;
  return alignUp(8 + nameBytes, 4);
}
export function encodeDirBlock(entries, blockSize) {
  const out = new Uint8Array(blockSize);
  let offset = 0;
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    const nameBytes = utf8Encode(entry.name);
    const isLast = index === entries.length - 1;
    const recLen = isLast ? blockSize - offset : dirEntrySize(entry.name);
    assertFs(offset + dirEntrySize(entry.name) <= blockSize,
      "ENOSPC", "directory block overflow");
    writeU32(out, offset, entry.inode);
    writeU16(out, offset + 4, recLen);
    out[offset + 6] = nameBytes.length;
    out[offset + 7] = entry.type;
    out.set(nameBytes, offset + 8);
    offset += recLen;
  }
  if (entries.length === 0) {
    writeU32(out, 0, 0);
    writeU16(out, 4, blockSize);
    out[6] = 0;
    out[7] = 0;
  }
  return out;
}
export function decodeDirBlock(bytes) {
  const entries = [];
  let offset = 0;
  while (offset + 8 <= bytes.length) {
    const inode = readU32(bytes, offset);
    const recLen = readU16(bytes, offset + 4);
    const nameLength = bytes[offset + 6];
    const type = bytes[offset + 7];
    if (recLen < 8 || offset + recLen > bytes.length) {
      entries.push({ inode, name: "", type, offset, recLen, corrupt: true });
      break;
    }
    if (inode !== 0 && nameLength > 0) {
      const name = utf8Decode(bytes.subarray(offset + 8, offset + 8 + nameLength));
      entries.push({ inode, name, type, offset, recLen, corrupt: false });
    } else if (inode !== 0) {
      entries.push({ inode, name: "", type, offset, recLen, corrupt: true });
    }
    offset += recLen;
  }
  return entries;
}
export function packDirEntries(entries, blockSize) {
  const blocks = [];
  let current = [];
  let used = 0;
  for (const entry of entries) {
    const needed = dirEntrySize(entry.name);
    if (used + needed > blockSize && current.length > 0) {
      blocks.push(encodeDirBlock(current, blockSize));
      current = [];
      used = 0;
    }
    current.push(entry);
    used += needed;
  }
  if (current.length > 0 || blocks.length === 0) {
    blocks.push(encodeDirBlock(current, blockSize));
  }
  return blocks;
}
export function readPointerBlock(bytes) {
  const pointers = [];
  for (let offset = 0; offset + 4 <= bytes.length; offset += 4) {
    pointers.push(readU32(bytes, offset));
  }
  return pointers;
}
export function writePointerBlock(pointers, blockSize) {
  const out = new Uint8Array(blockSize);
  for (let i = 0; i < pointers.length && i * 4 < blockSize; i++) {
    writeU32(out, i * 4, pointers[i] || 0);
  }
  return out;
}
export function maxFileBlocks(layout) {
  const per = layout.pointersPerBlock;
  return DIRECT_BLOCKS + per + per * per;
}
export function logicalBlockRange(layout, logicalIndex) {
  const per = layout.pointersPerBlock;
  if (logicalIndex < DIRECT_BLOCKS) {
    return { level: "direct", index: logicalIndex };
  }
  const afterDirect = logicalIndex - DIRECT_BLOCKS;
  if (afterDirect < per) return { level: "indirect", index: afterDirect };
  const afterIndirect = afterDirect - per;
  return {
    level: "double",
    outer: Math.floor(afterIndirect / per),
    inner: afterIndirect % per,
  };
}
