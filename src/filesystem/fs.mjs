import {
  Bitmap, BlockDevice, DIRECT_BLOCKS, FLAG_COMPRESSED, FLAG_ENCRYPTED,
  INODE_SIZE, ROOT_INODE, TYPE_DIR, TYPE_FILE, TYPE_FREE, TYPE_SYMLINK,
  computeLayout, crc32, decodeDirBlock, decodeInode, decodeSuper,
  emptyInode, encodeDirBlock, encodeInode, encodeSuper, inodeLocation,
  layoutFromSuper, logicalBlockRange, maxFileBlocks, packDirEntries,
  readPointerBlock, typeName, writePointerBlock,
} from "./blockdev.mjs";
import {
  compressData, decompressData, parseCompressionHeader,
} from "./compression.mjs";
import {
  decryptWithPassword, encryptWithPassword, parseEncryptionHeader,
  sha256, verifyPassword,
} from "./crypto.mjs";
import { Journal, isCrashPoint } from "./journal.mjs";
import { runFsck } from "./fsck.mjs";
import {
  createSnapshot, defragmentFilesystem, deleteSnapshot, diffSnapshots,
  exportSnapshot, fragmentationReport, importSnapshot, listSnapshots,
  pruneSnapshots, restoreSnapshot,
} from "./snapshot.mjs";
import {
  CrashError, FsError, SeededRng, VirtualClock, assertFs, basename,
  bytesToHex, canAccess, concatBytes, dirname, fail, globToRegExp,
  isSubpath, joinPath, modeToString, normalizePath, requireAccess,
  splitPath, toBytes, utf8Decode, utf8Encode, validateName,
} from "./util.mjs";

export { FsError, CrashError };
let nextHandleId = 1;

export class FileHandle {
  constructor(fs, inodeNumber, path, flags) {
    this.fs = fs;
    this.id = nextHandleId++;
    this.inodeNumber = inodeNumber;
    this.path = path;
    this.flags = flags;
    this.position = flags.append ? fs.readInode(inodeNumber).size : 0;
    this.closed = false;
  }
  ensureOpen() {
    assertFs(!this.closed, "EBADF", "file handle is closed");
    this.fs.ensureMounted();
  }
  read(length) {
    this.ensureOpen();
    assertFs(this.flags.read, "EBADF", "handle not open for reading");
    const inode = this.fs.readInode(this.inodeNumber);
    const wanted = length === undefined
      ? Math.max(0, inode.size - this.position)
      : length;
    const data = this.fs._readLogicalRange(inode, this.position, wanted, this.inodeNumber);
    this.position += data.length;
    return data;
  }
  write(data) {
    this.ensureOpen();
    assertFs(this.flags.write, "EBADF", "handle not open for writing");
    const bytes = toBytes(data);
    const written = this.fs._writeAtInode(this.inodeNumber, this.position, bytes);
    this.position += written;
    return written;
  }
  seek(offset, whence = "set") {
    this.ensureOpen();
    const inode = this.fs.readInode(this.inodeNumber);
    let base = 0;
    if (whence === "cur" || whence === 1) base = this.position;
    else if (whence === "end" || whence === 2) base = inode.size;
    else if (whence !== "set" && whence !== 0) fail("EINVAL", `bad whence ${whence}`);
    const next = base + offset;
    assertFs(next >= 0, "EINVAL", "negative file position");
    this.position = next;
    return this.position;
  }
  tell() {
    this.ensureOpen();
    return this.position;
  }
  truncate(size) {
    this.ensureOpen();
    assertFs(this.flags.write, "EBADF", "handle not open for writing");
    this.fs._truncateInode(this.inodeNumber, size);
    if (this.position > size) this.position = size;
    return size;
  }
  stat() {
    this.ensureOpen();
    return this.fs._statInode(this.inodeNumber, this.path);
  }
  seekData(from = this.position) {
    this.ensureOpen();
    return this.fs._seekData(this.inodeNumber, from);
  }
  seekHole(from = this.position) {
    this.ensureOpen();
    return this.fs._seekHole(this.inodeNumber, from);
  }
  sync() {
    this.ensureOpen();
    this.fs.sync();
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.fs._closeHandle(this);
  }
}
function parseOpenFlags(flags) {
  if (typeof flags === "object" && flags !== null) {
    return {
      read: Boolean(flags.read),
      write: Boolean(flags.write),
      append: Boolean(flags.append),
      create: Boolean(flags.create),
      truncate: Boolean(flags.truncate),
      exclusive: Boolean(flags.exclusive),
    };
  }
  const text = String(flags || "r");
  const parsed = {
    read: false, write: false, append: false,
    create: false, truncate: false, exclusive: false,
  };
  if (text.startsWith("r+")) {
    parsed.read = true;
    parsed.write = true;
  } else if (text.startsWith("r")) {
    parsed.read = true;
  } else if (text.startsWith("w+")) {
    parsed.read = true;
    parsed.write = true;
    parsed.create = true;
    parsed.truncate = true;
  } else if (text.startsWith("w")) {
    parsed.write = true;
    parsed.create = true;
    parsed.truncate = true;
  } else if (text.startsWith("a+")) {
    parsed.read = true;
    parsed.write = true;
    parsed.create = true;
    parsed.append = true;
  } else if (text.startsWith("a")) {
    parsed.write = true;
    parsed.create = true;
    parsed.append = true;
  } else {
    fail("EINVAL", `unknown open flags ${text}`);
  }
  if (text.includes("x")) parsed.exclusive = true;
  return parsed;
}
export class PawFS {
  constructor(device, options = {}) {
    assertFs(device instanceof BlockDevice, "EINVAL", "PawFS needs a BlockDevice");
    this.device = device;
    this.options = options;
    this.clock = options.clock || new VirtualClock(options.clockStart);
    this.user = options.user || { uid: 0, gid: 0, groups: [0] };
    this.rng = options.rng || (options.rngSeed !== undefined
      ? new SeededRng(options.rngSeed)
      : null);
    this.mounted = false;
    this.crashed = false;
    this.layout = null;
    this.superblock = null;
    this.blockBitmap = null;
    this.inodeBitmap = null;
    this.journal = null;
    this.cwd = "/";
    this.handles = new Map();
    this.openCounts = new Map();
    this.unlockedPasswords = new Map();
    this._snapshots = [];
    this._snapshotSequence = 0;
    this._txDepth = 0;
    this._dirty = null;
    this._dirtyKinds = null;
    this._crashAt = null;
    this._generationCounter = 1;
    this.lastRecovery = null;
  }
  static mkfs(device, options = {}) {
    const fs = new PawFS(device, options);
    fs.mkfs(options);
    return fs;
  }
  static mount(device, options = {}) {
    const fs = new PawFS(device, options);
    fs.mount();
    return fs;
  }
  mkfs(options = {}) {
    assertFs(!this.mounted, "EBUSY", "cannot mkfs while mounted");
    const layout = computeLayout({
      blockSize: options.blockSize || this.device.blockSize,
      totalBlocks: options.totalBlocks || this.device.blockCount,
      inodeCount: options.inodeCount,
      journalBlocks: options.journalBlocks,
    });
    assertFs(layout.blockSize === this.device.blockSize,
      "EINVAL", "layout block size differs from device block size");
    assertFs(layout.totalBlocks <= this.device.blockCount,
      "EINVAL", "filesystem larger than device");
    this.device.zero();
    this.layout = layout;
    const now = this.clock.now();
    const blockBitmap = new Bitmap(layout.blockSize, layout.totalBlocks);
    for (let block = 0; block < layout.dataStart; block++) blockBitmap.set(block);
    const rootBlock = layout.dataStart;
    blockBitmap.set(rootBlock);
    const inodeBitmap = new Bitmap(layout.blockSize, layout.inodeCount);
    inodeBitmap.set(0);
    inodeBitmap.set(ROOT_INODE);
    const root = emptyInode();
    root.type = TYPE_DIR;
    root.mode = options.rootMode || 0o755;
    root.uid = options.rootUid || 0;
    root.gid = options.rootGid || 0;
    root.links = 2;
    root.size = layout.blockSize;
    root.storedSize = layout.blockSize;
    root.atime = now;
    root.mtime = now;
    root.ctime = now;
    root.generation = 1;
    root.direct[0] = rootBlock;
    root.blockCount = 1;
    this.superblock = {
      version: 2,
      blockSize: layout.blockSize,
      totalBlocks: layout.totalBlocks,
      inodeCount: layout.inodeCount,
      journalBlocks: layout.journalBlocks,
      inodeTableStart: layout.inodeTableStart,
      inodeTableBlocks: layout.inodeTableBlocks,
      journalStart: layout.journalStart,
      dataStart: layout.dataStart,
      rootInode: ROOT_INODE,
      freeBlocks: blockBitmap.countFree(),
      freeInodes: inodeBitmap.countFree(),
      mountCount: 0,
      createdAt: now,
      lastMountAt: 0,
      lastCheckpointAt: now,
      journalSequence: 0,
      features: 0b1111,
      state: 0,
      label: options.label || "templeos-paw",
    };
    this.blockBitmap = blockBitmap;
    this.inodeBitmap = inodeBitmap;
    this.device.writeBlock(0, encodeSuper(this.superblock, layout.blockSize));
    this.device.writeBlock(1, blockBitmap.toBytes(layout.blockSize));
    this.device.writeBlock(2, inodeBitmap.toBytes(layout.blockSize));
    for (let i = 0; i < layout.inodeTableBlocks; i++) {
      this.device.writeBlock(layout.inodeTableStart + i,
        new Uint8Array(layout.blockSize));
    }
    this.journal = new Journal(this.device, layout);
    this.journal.initialize();
    const rootEntries = [
      { inode: ROOT_INODE, name: ".", type: TYPE_DIR },
      { inode: ROOT_INODE, name: "..", type: TYPE_DIR },
    ];
    this.device.writeBlock(rootBlock, encodeDirBlock(rootEntries, layout.blockSize));
    this._writeInodeDirect(ROOT_INODE, root);
    this.mount();
    return this;
  }
  _writeInodeDirect(inodeNumber, inode) {
    const location = inodeLocation(this.layout, inodeNumber);
    const block = this.device.readBlock(location.block);
    block.set(encodeInode(inode), location.offset);
    this.device.writeBlock(location.block, block);
  }
  mount() {
    assertFs(!this.mounted, "EBUSY", "already mounted");
    const superBytes = this.device.readBlock(0);
    const sb = decodeSuper(superBytes);
    assertFs(sb, "EINVAL", "no PawFS superblock on device");
    assertFs(sb.version === 2, "EINVAL", `unsupported filesystem version ${sb.version}`);
    assertFs(sb.blockSize === this.device.blockSize,
      "EINVAL", "superblock block size differs from device");
    this.layout = layoutFromSuper(sb);
    this.journal = new Journal(this.device, this.layout);
    this.journal.sequence = sb.journalSequence || 0;
    this.lastRecovery = this.journal.recover();
    const recoveredSuper = decodeSuper(this.device.readBlock(0));
    assertFs(recoveredSuper, "EINVAL", "superblock lost during recovery");
    this.superblock = recoveredSuper;
    this.blockBitmap = Bitmap.fromBytes(
      this.device.readBlock(1), this.layout.totalBlocks);
    this.inodeBitmap = Bitmap.fromBytes(
      this.device.readBlock(2), this.layout.inodeCount);
    const root = this.readInode(ROOT_INODE);
    assertFs(root.type === TYPE_DIR, "EINVAL", "root inode is not a directory");
    this.mounted = true;
    this.crashed = false;
    this.cwd = "/";
    this.handles.clear();
    this.openCounts.clear();
    this.unlockedPasswords.clear();
    this._transact(() => {
      this.superblock.mountCount++;
      this.superblock.lastMountAt = this.clock.now();
      this.superblock.state = 1;
    }, "mount");
    return this;
  }
  unmount() {
    this.ensureMounted();
    for (const handle of [...this.handles.values()]) handle.close();
    this._transact(() => {
      this.superblock.state = 0;
      this.superblock.lastCheckpointAt = this.clock.now();
    }, "unmount");
    this.journal.checkpoint();
    this.mounted = false;
    this.unlockedPasswords.clear();
    return true;
  }
  ensureMounted() {
    if (this.crashed) fail("ECRASH", "filesystem crashed; remount to recover");
    assertFs(this.mounted, "EINVAL", "filesystem is not mounted");
  }
  setUser(user) {
    assertFs(user && Number.isInteger(user.uid), "EINVAL", "user needs uid");
    this.user = {
      uid: user.uid,
      gid: user.gid === undefined ? user.uid : user.gid,
      groups: user.groups || [user.gid === undefined ? user.uid : user.gid],
    };
    return this.user;
  }
  getUser() {
    return { ...this.user, groups: [...(this.user.groups || [])] };
  }
  setTime(seconds) {
    return this.clock.set(seconds);
  }
  advanceTime(seconds = 1) {
    return this.clock.advance(seconds);
  }
  now() {
    return this.clock.now();
  }
  simulateCrash(point) {
    assertFs(isCrashPoint(point), "EINVAL", `unknown crash point ${point}`);
    this._crashAt = point;
    return point;
  }
  layoutInfo() {
    assertFs(this.layout, "EINVAL", "filesystem has no layout yet");
    return { ...this.layout };
  }
  superblockInfo() {
    assertFs(this.superblock, "EINVAL", "filesystem has no superblock yet");
    return { ...this.superblock };
  }
  sync() {
    this.ensureMounted();
    this._transact(() => {
      this.superblock.lastCheckpointAt = this.clock.now();
    }, "sync");
    return this.journal.checkpoint();
  }
  checkpoint() {
    return this.sync();
  }
  _transact(fn, label = "tx") {
    if (this._txDepth > 0) return fn();
    this._dirty = new Map();
    this._dirtyKinds = new Map();
    this._txDepth = 1;
    let result;
    try {
      result = fn();
    } catch (error) {
      this._dirty = null;
      this._dirtyKinds = null;
      this._txDepth = 0;
      this._reloadMetadata();
      throw error;
    }
    this._txDepth = 0;
    const dirty = this._dirty;
    const kinds = this._dirtyKinds;
    this._dirty = null;
    this._dirtyKinds = null;
    this._flushMetadataInto(dirty, kinds);
    if (dirty.size === 0) return result;
    try {
      this._commitDirty(dirty, kinds, label);
    } catch (error) {
      if (error instanceof CrashError) {
        this.crashed = true;
        this.mounted = false;
        this.handles.clear();
        this.openCounts.clear();
        this.unlockedPasswords.clear();
      }
      throw error;
    }
    return result;
  }
  _reloadMetadata() {
    if (!this.layout || !this.mounted) return;
    const sb = decodeSuper(this.device.readBlock(0));
    if (sb) this.superblock = sb;
    this.blockBitmap = Bitmap.fromBytes(
      this.device.readBlock(1), this.layout.totalBlocks);
    this.inodeBitmap = Bitmap.fromBytes(
      this.device.readBlock(2), this.layout.inodeCount);
  }
  _flushMetadataInto(dirty, kinds) {
    this.superblock.freeBlocks = this.blockBitmap.countFree();
    this.superblock.freeInodes = this.inodeBitmap.countFree();
    this.superblock.journalSequence = this.journal.sequence + 1;
    dirty.set(0, encodeSuper(this.superblock, this.layout.blockSize));
    kinds.set(0, "metadata");
    dirty.set(1, this.blockBitmap.toBytes(this.layout.blockSize));
    kinds.set(1, "metadata");
    dirty.set(2, this.inodeBitmap.toBytes(this.layout.blockSize));
    kinds.set(2, "metadata");
  }
  _commitDirty(dirty, kinds, label) {
    const records = [...dirty.entries()].map(([block, data]) => ({
      block,
      data,
      kind: kinds.get(block) || "metadata",
    }));
    const capacity = this.journal.capacityRecords;
    const labelCode = crc32(utf8Encode(label)) & 0xffff;
    if (records.length <= capacity) {
      const crashAt = this._crashAt;
      this._crashAt = null;
      this.journal.commit(records, { crashAt, labelCode });
      this.superblock.journalSequence = this.journal.sequence;
      return;
    }
    const dataRecords = records.filter((record) => record.kind === "data");
    const metadataRecords = records.filter((record) => record.kind !== "data");
    const chunks = [];
    for (let i = 0; i < dataRecords.length; i += capacity) {
      chunks.push(dataRecords.slice(i, i + capacity));
    }
    for (let i = 0; i < metadataRecords.length; i += capacity) {
      chunks.push(metadataRecords.slice(i, i + capacity));
    }
    for (let index = 0; index < chunks.length; index++) {
      const isLast = index === chunks.length - 1;
      const crashAt = isLast ? this._crashAt : null;
      if (isLast) this._crashAt = null;
      this.journal.commit(chunks[index], { crashAt, labelCode });
    }
    this.superblock.journalSequence = this.journal.sequence;
  }
  _readBlock(blockNumber) {
    if (this._dirty && this._dirty.has(blockNumber)) {
      return this._dirty.get(blockNumber).slice();
    }
    return this.device.readBlock(blockNumber);
  }
  _writeBlock(blockNumber, bytes, kind = "metadata") {
    assertFs(bytes.length === this.layout.blockSize, "EINVAL", "short block");
    if (this._txDepth > 0) {
      this._dirty.set(blockNumber, bytes.slice());
      const previousKind = this._dirtyKinds.get(blockNumber);
      if (previousKind !== "metadata" || kind === "metadata") {
        this._dirtyKinds.set(blockNumber, kind);
      }
      return;
    }
    this._transact(() => this._writeBlock(blockNumber, bytes, kind));
  }
  readInode(inodeNumber) {
    assertFs(inodeNumber >= 0 && inodeNumber < this.layout.inodeCount,
      "EINVAL", `inode ${inodeNumber} out of range`);
    const location = inodeLocation(this.layout, inodeNumber);
    const block = this._readBlock(location.block);
    return decodeInode(block, location.offset);
  }
  writeInode(inodeNumber, inode) {
    const location = inodeLocation(this.layout, inodeNumber);
    const block = this._readBlock(location.block);
    block.set(encodeInode(inode), location.offset);
    this._writeBlock(location.block, block, "metadata");
  }
  _touch(inode, fields = ["mtime", "ctime"]) {
    const now = this.clock.tick(1);
    for (const field of fields) inode[field] = now;
    return now;
  }
  _allocBlock() {
    const block = this.blockBitmap.findFirstFree(this.layout.dataStart);
    if (block < 0) fail("ENOSPC", "no free blocks");
    this.blockBitmap.set(block);
    this._writeBlock(block, new Uint8Array(this.layout.blockSize), "data");
    return block;
  }
  _freeBlock(blockNumber) {
    if (blockNumber === 0) return;
    assertFs(blockNumber >= this.layout.dataStart &&
      blockNumber < this.layout.totalBlocks,
    "EINVAL", `freeing invalid block ${blockNumber}`);
    this.blockBitmap.clear(blockNumber);
  }
  _allocInode() {
    const inodeNumber = this.inodeBitmap.findFirstFree(1);
    if (inodeNumber < 0) fail("ENOSPC", "no free inodes");
    this.inodeBitmap.set(inodeNumber);
    return inodeNumber;
  }
  _newInode(type, mode) {
    const inodeNumber = this._allocInode();
    const inode = emptyInode();
    const now = this.clock.tick(1);
    inode.type = type;
    inode.mode = mode & 0o7777;
    inode.uid = this.user.uid;
    inode.gid = this.user.gid;
    inode.links = type === TYPE_DIR ? 2 : 1;
    inode.atime = now;
    inode.mtime = now;
    inode.ctime = now;
    inode.generation = ++this._generationCounter;
    this.writeInode(inodeNumber, inode);
    return { inodeNumber, inode };
  }
  _pointerBlockPointers(blockNumber) {
    if (blockNumber === 0) {
      return new Array(this.layout.pointersPerBlock).fill(0);
    }
    return readPointerBlock(this._readBlock(blockNumber));
  }
  _getBlockPointer(inode, logicalIndex) {
    const range = logicalBlockRange(this.layout, logicalIndex);
    if (range.level === "direct") return inode.direct[range.index] || 0;
    if (range.level === "indirect") {
      if (!inode.indirect) return 0;
      return this._pointerBlockPointers(inode.indirect)[range.index] || 0;
    }
    if (!inode.doubleIndirect) return 0;
    const outer = this._pointerBlockPointers(inode.doubleIndirect);
    const innerBlock = outer[range.outer] || 0;
    if (!innerBlock) return 0;
    return this._pointerBlockPointers(innerBlock)[range.inner] || 0;
  }
  _setBlockPointer(inode, logicalIndex, physical) {
    const range = logicalBlockRange(this.layout, logicalIndex);
    if (range.level === "direct") {
      inode.direct[range.index] = physical;
      return;
    }
    if (range.level === "indirect") {
      if (!inode.indirect) {
        assertFs(physical !== 0, "EINVAL", "clearing missing indirect block");
        inode.indirect = this._allocBlock();
        this._writeBlock(inode.indirect,
          writePointerBlock([], this.layout.blockSize), "metadata");
      }
      const pointers = this._pointerBlockPointers(inode.indirect);
      pointers[range.index] = physical;
      this._writeBlock(inode.indirect,
        writePointerBlock(pointers, this.layout.blockSize), "metadata");
      return;
    }
    if (!inode.doubleIndirect) {
      assertFs(physical !== 0, "EINVAL", "clearing missing double indirect block");
      inode.doubleIndirect = this._allocBlock();
      this._writeBlock(inode.doubleIndirect,
        writePointerBlock([], this.layout.blockSize), "metadata");
    }
    const outer = this._pointerBlockPointers(inode.doubleIndirect);
    let innerBlock = outer[range.outer] || 0;
    if (!innerBlock) {
      assertFs(physical !== 0, "EINVAL", "clearing missing inner indirect block");
      innerBlock = this._allocBlock();
      outer[range.outer] = innerBlock;
      this._writeBlock(inode.doubleIndirect,
        writePointerBlock(outer, this.layout.blockSize), "metadata");
      this._writeBlock(innerBlock,
        writePointerBlock([], this.layout.blockSize), "metadata");
    }
    const inner = this._pointerBlockPointers(innerBlock);
    inner[range.inner] = physical;
    this._writeBlock(innerBlock,
      writePointerBlock(inner, this.layout.blockSize), "metadata");
  }
  _listDataBlocks(inode) {
    const blocks = [];
    const logicalCount = Math.ceil(
      Math.max(inode.storedSize, inode.type === TYPE_DIR ? inode.size : 0) /
        this.layout.blockSize);
    const scanLimit = Math.max(logicalCount, DIRECT_BLOCKS);
    for (let logical = 0; logical < scanLimit; logical++) {
      const physical = this._getBlockPointer(inode, logical);
      if (physical) blocks.push({ logical, physical });
    }
    if (inode.indirect) {
      const pointers = this._pointerBlockPointers(inode.indirect);
      pointers.forEach((physical, index) => {
        const logical = DIRECT_BLOCKS + index;
        if (physical && logical >= scanLimit) blocks.push({ logical, physical });
      });
    }
    if (inode.doubleIndirect) {
      const per = this.layout.pointersPerBlock;
      const outer = this._pointerBlockPointers(inode.doubleIndirect);
      outer.forEach((innerBlock, outerIndex) => {
        if (!innerBlock) return;
        const inner = this._pointerBlockPointers(innerBlock);
        inner.forEach((physical, innerIndex) => {
          const logical = DIRECT_BLOCKS + per + outerIndex * per + innerIndex;
          if (physical && logical >= scanLimit) blocks.push({ logical, physical });
        });
      });
    }
    blocks.sort((a, b) => a.logical - b.logical);
    return blocks;
  }
  _listIndirectBlocks(inode) {
    const blocks = [];
    if (inode.indirect) blocks.push(inode.indirect);
    if (inode.doubleIndirect) {
      blocks.push(inode.doubleIndirect);
      const outer = this._pointerBlockPointers(inode.doubleIndirect);
      for (const innerBlock of outer) {
        if (innerBlock) blocks.push(innerBlock);
      }
    }
    return blocks;
  }
  _refreshBlockCount(inode) {
    inode.blockCount = this._listDataBlocks(inode).length +
      this._listIndirectBlocks(inode).length;
    return inode.blockCount;
  }
  _freeAllBlocks(inode) {
    for (const { physical } of this._listDataBlocks(inode)) {
      this._freeBlock(physical);
    }
    for (const physical of this._listIndirectBlocks(inode)) {
      this._freeBlock(physical);
    }
    inode.direct = new Array(DIRECT_BLOCKS).fill(0);
    inode.indirect = 0;
    inode.doubleIndirect = 0;
    inode.blockCount = 0;
  }
  _readStored(inode) {
    const out = new Uint8Array(inode.storedSize);
    const blockSize = this.layout.blockSize;
    const logicalCount = Math.ceil(inode.storedSize / blockSize);
    for (let logical = 0; logical < logicalCount; logical++) {
      const physical = this._getBlockPointer(inode, logical);
      if (!physical) continue;
      const block = this._readBlock(physical);
      const offset = logical * blockSize;
      const take = Math.min(blockSize, inode.storedSize - offset);
      out.set(block.subarray(0, take), offset);
    }
    return out;
  }
  _writeStored(inode, bytes) {
    const blockSize = this.layout.blockSize;
    const neededBlocks = Math.ceil(bytes.length / blockSize);
    assertFs(neededBlocks <= maxFileBlocks(this.layout), "EFBIG", "file too large");
    const existing = new Map(
      this._listDataBlocks(inode).map((entry) => [entry.logical, entry.physical]));
    for (let logical = 0; logical < neededBlocks; logical++) {
      let physical = existing.get(logical);
      if (!physical) {
        physical = this._allocBlock();
        this._setBlockPointer(inode, logical, physical);
      }
      const block = new Uint8Array(blockSize);
      const offset = logical * blockSize;
      block.set(bytes.subarray(offset, offset + blockSize));
      this._writeBlock(physical, block, "data");
      existing.delete(logical);
    }
    for (const [logical, physical] of existing) {
      this._setBlockPointer(inode, logical, 0);
      this._freeBlock(physical);
    }
    this._pruneIndirectBlocks(inode);
    inode.storedSize = bytes.length;
    this._refreshBlockCount(inode);
  }
  _pruneIndirectBlocks(inode) {
    if (inode.indirect) {
      const pointers = this._pointerBlockPointers(inode.indirect);
      if (pointers.every((pointer) => pointer === 0)) {
        this._freeBlock(inode.indirect);
        inode.indirect = 0;
      }
    }
    if (inode.doubleIndirect) {
      const outer = this._pointerBlockPointers(inode.doubleIndirect);
      let changed = false;
      for (let i = 0; i < outer.length; i++) {
        if (!outer[i]) continue;
        const inner = this._pointerBlockPointers(outer[i]);
        if (inner.every((pointer) => pointer === 0)) {
          this._freeBlock(outer[i]);
          outer[i] = 0;
          changed = true;
        }
      }
      if (changed) {
        this._writeBlock(inode.doubleIndirect,
          writePointerBlock(outer, this.layout.blockSize), "metadata");
      }
      if (outer.every((pointer) => pointer === 0)) {
        this._freeBlock(inode.doubleIndirect);
        inode.doubleIndirect = 0;
      }
    }
  }
  _decodeLogical(inode, inodeNumber) {
    let stored = this._readStored(inode);
    if (inode.flags & FLAG_ENCRYPTED) {
      const password = this.unlockedPasswords.get(inodeNumber);
      if (password === undefined) {
        fail("EACCES", "file is encrypted and locked; unlock it first");
      }
      stored = decryptWithPassword(stored, password);
    }
    if (inode.flags & FLAG_COMPRESSED) {
      stored = decompressData(stored);
    }
    if (stored.length !== inode.size) {
      const adjusted = new Uint8Array(inode.size);
      adjusted.set(stored.subarray(0, Math.min(stored.length, inode.size)));
      return adjusted;
    }
    return stored;
  }
  _encodeLogical(inode, inodeNumber, logicalBytes) {
    let stored = logicalBytes;
    inode.compressionMethod = 0;
    if (inode.flags & FLAG_COMPRESSED) {
      const compressed = compressData(logicalBytes);
      stored = compressed.data;
      inode.compressionMethod = compressed.method;
    }
    if (inode.flags & FLAG_ENCRYPTED) {
      const password = this.unlockedPasswords.get(inodeNumber);
      if (password === undefined) {
        fail("EACCES", "file is encrypted and locked; unlock it first");
      }
      stored = encryptWithPassword(stored, password, { rng: this.rng });
    }
    inode.originalSize = logicalBytes.length;
    return stored;
  }
  _readLogical(inode, inodeNumber) {
    if (inode.type === TYPE_DIR) fail("EISDIR", "cannot read directory as file");
    if (!(inode.flags & (FLAG_COMPRESSED | FLAG_ENCRYPTED))) {
      return this._readStored(inode);
    }
    return this._decodeLogical(inode, inodeNumber);
  }
  _readLogicalRange(inode, offset, length, inodeNumber) {
    assertFs(offset >= 0 && length >= 0, "EINVAL", "bad read range");
    if (offset >= inode.size || length === 0) return new Uint8Array(0);
    const take = Math.min(length, inode.size - offset);
    if (inode.flags & (FLAG_COMPRESSED | FLAG_ENCRYPTED)) {
      const logical = this._readLogical(inode, inodeNumber);
      return logical.slice(offset, offset + take);
    }
    const out = new Uint8Array(take);
    const blockSize = this.layout.blockSize;
    let done = 0;
    while (done < take) {
      const position = offset + done;
      const logicalIndex = Math.floor(position / blockSize);
      const within = position % blockSize;
      const chunk = Math.min(blockSize - within, take - done);
      const physical = this._getBlockPointer(inode, logicalIndex);
      if (physical) {
        const block = this._readBlock(physical);
        out.set(block.subarray(within, within + chunk), done);
      }
      done += chunk;
    }
    return out;
  }
  _writeLogicalWhole(inode, inodeNumber, logicalBytes) {
    const stored = this._encodeLogical(inode, inodeNumber, logicalBytes);
    this._writeStored(inode, stored);
    inode.size = logicalBytes.length;
    this._touch(inode);
    this.writeInode(inodeNumber, inode);
  }
  _writeAtInode(inodeNumber, offset, data) {
    this.ensureMounted();
    const bytes = toBytes(data);
    return this._transact(() => {
      const inode = this.readInode(inodeNumber);
      assertFs(inode.type === TYPE_FILE, "EINVAL", "can only write regular files");
      if (inode.flags & (FLAG_COMPRESSED | FLAG_ENCRYPTED)) {
        const logical = this._readLogical(inode, inodeNumber);
        const newSize = Math.max(logical.length, offset + bytes.length);
        const next = new Uint8Array(newSize);
        next.set(logical);
        next.set(bytes, offset);
        this._writeLogicalWhole(inode, inodeNumber, next);
        return bytes.length;
      }
      const blockSize = this.layout.blockSize;
      const end = offset + bytes.length;
      assertFs(Math.ceil(end / blockSize) <= maxFileBlocks(this.layout),
        "EFBIG", "file too large");
      let done = 0;
      while (done < bytes.length) {
        const position = offset + done;
        const logicalIndex = Math.floor(position / blockSize);
        const within = position % blockSize;
        const chunk = Math.min(blockSize - within, bytes.length - done);
        let physical = this._getBlockPointer(inode, logicalIndex);
        let block;
        if (!physical) {
          physical = this._allocBlock();
          this._setBlockPointer(inode, logicalIndex, physical);
          block = new Uint8Array(blockSize);
        } else {
          block = this._readBlock(physical);
        }
        block.set(bytes.subarray(done, done + chunk), within);
        this._writeBlock(physical, block, "data");
        done += chunk;
      }
      if (end > inode.size) inode.size = end;
      inode.storedSize = inode.size;
      this._refreshBlockCount(inode);
      this._touch(inode);
      this.writeInode(inodeNumber, inode);
      return bytes.length;
    }, "write");
  }
  _truncateInode(inodeNumber, size) {
    this.ensureMounted();
    assertFs(Number.isInteger(size) && size >= 0, "EINVAL", "bad truncate size");
    return this._transact(() => {
      const inode = this.readInode(inodeNumber);
      assertFs(inode.type === TYPE_FILE, "EINVAL", "can only truncate regular files");
      if (inode.flags & (FLAG_COMPRESSED | FLAG_ENCRYPTED)) {
        const logical = this._readLogical(inode, inodeNumber);
        const next = new Uint8Array(size);
        next.set(logical.subarray(0, Math.min(size, logical.length)));
        this._writeLogicalWhole(inode, inodeNumber, next);
        return size;
      }
      const blockSize = this.layout.blockSize;
      if (size < inode.size) {
        const keepBlocks = Math.ceil(size / blockSize);
        for (const entry of this._listDataBlocks(inode)) {
          if (entry.logical >= keepBlocks) {
            this._setBlockPointer(inode, entry.logical, 0);
            this._freeBlock(entry.physical);
          }
        }
        this._pruneIndirectBlocks(inode);
        if (size % blockSize !== 0 && keepBlocks > 0) {
          const physical = this._getBlockPointer(inode, keepBlocks - 1);
          if (physical) {
            const block = this._readBlock(physical);
            block.fill(0, size % blockSize);
            this._writeBlock(physical, block, "data");
          }
        }
      }
      inode.size = size;
      inode.storedSize = size;
      this._refreshBlockCount(inode);
      this._touch(inode);
      this.writeInode(inodeNumber, inode);
      return size;
    }, "truncate");
  }
  _readDirEntries(inode) {
    assertFs(inode.type === TYPE_DIR, "ENOTDIR", "not a directory");
    const entries = [];
    for (const { physical } of this._listDataBlocks(inode)) {
      const blockEntries = decodeDirBlock(this._readBlock(physical));
      for (const entry of blockEntries) entries.push(entry);
    }
    return entries;
  }
  _writeDirEntries(inodeNumber, inode, entries) {
    const packed = packDirEntries(entries, this.layout.blockSize);
    const existing = this._listDataBlocks(inode);
    const existingByLogical = new Map(
      existing.map((entry) => [entry.logical, entry.physical]));
    for (let logical = 0; logical < packed.length; logical++) {
      let physical = existingByLogical.get(logical);
      if (!physical) {
        physical = this._allocBlock();
        this._setBlockPointer(inode, logical, physical);
      }
      this._writeBlock(physical, packed[logical], "metadata");
      existingByLogical.delete(logical);
    }
    for (const [logical, physical] of existingByLogical) {
      this._setBlockPointer(inode, logical, 0);
      this._freeBlock(physical);
    }
    this._pruneIndirectBlocks(inode);
    inode.size = packed.length * this.layout.blockSize;
    inode.storedSize = inode.size;
    this._refreshBlockCount(inode);
    this._touch(inode);
    this.writeInode(inodeNumber, inode);
  }
  _dirLookup(parentInode, name) {
    const entries = this._readDirEntries(parentInode);
    return entries.find((entry) => entry.name === name) || null;
  }
  _dirAdd(parentNumber, name, childNumber, childType) {
    const parent = this.readInode(parentNumber);
    const entries = this._readDirEntries(parent)
      .map((entry) => ({ inode: entry.inode, name: entry.name, type: entry.type }));
    assertFs(!entries.some((entry) => entry.name === name),
      "EEXIST", `entry ${name} already exists`);
    entries.push({ inode: childNumber, name, type: childType });
    this._writeDirEntries(parentNumber, parent, entries);
  }
  _dirRemove(parentNumber, name) {
    const parent = this.readInode(parentNumber);
    const entries = this._readDirEntries(parent)
      .map((entry) => ({ inode: entry.inode, name: entry.name, type: entry.type }));
    const next = entries.filter((entry) => entry.name !== name);
    assertFs(next.length !== entries.length, "ENOENT", `no entry ${name}`);
    this._writeDirEntries(parentNumber, parent, next);
  }
  _dirReplace(parentNumber, name, childNumber, childType) {
    const parent = this.readInode(parentNumber);
    const entries = this._readDirEntries(parent)
      .map((entry) => ({ inode: entry.inode, name: entry.name, type: entry.type }));
    const found = entries.find((entry) => entry.name === name);
    assertFs(found, "ENOENT", `no entry ${name}`);
    found.inode = childNumber;
    found.type = childType;
    this._writeDirEntries(parentNumber, parent, entries);
  }
  _resolve(path, options = {}) {
    this.ensureMounted();
    const followFinal = options.followFinal !== false;
    const absolute = normalizePath(path, this.cwd);
    let components = splitPath(absolute);
    let currentNumber = ROOT_INODE;
    let current = this.readInode(currentNumber);
    let parentNumber = ROOT_INODE;
    let canonicalParts = [];
    let symlinkExpansions = 0;
    let index = 0;
    while (index < components.length) {
      const name = components[index];
      const isFinal = index === components.length - 1;
      assertFs(current.type === TYPE_DIR, "ENOTDIR", `${name} parent is not a directory`);
      if (!options.skipPermissions) requireAccess(current, this.user, 1, "directory");
      const entry = this._dirLookup(current, name);
      if (!entry) fail("ENOENT", `no such path: ${absolute}`);
      const child = this.readInode(entry.inode);
      assertFs(child.type !== TYPE_FREE, "ENOENT", `dangling entry ${name}`);
      if (child.type === TYPE_SYMLINK && (!isFinal || followFinal)) {
        symlinkExpansions++;
        assertFs(symlinkExpansions <= 40, "ELOOP", "too many symlink levels");
        const target = utf8Decode(this._readStored(child));
        const remaining = components.slice(index + 1);
        if (target.startsWith("/")) {
          components = [...splitPath(normalizePath(target)), ...remaining];
          currentNumber = ROOT_INODE;
          current = this.readInode(currentNumber);
          parentNumber = ROOT_INODE;
          canonicalParts = [];
        } else {
          const baseParts = canonicalParts;
          const merged = normalizePath(
            `/${[...baseParts, target].join("/")}`);
          components = [...splitPath(merged), ...remaining];
          currentNumber = ROOT_INODE;
          current = this.readInode(currentNumber);
          parentNumber = ROOT_INODE;
          canonicalParts = [];
        }
        index = 0;
        continue;
      }
      parentNumber = currentNumber;
      currentNumber = entry.inode;
      current = child;
      canonicalParts.push(name);
      index++;
    }
    return {
      inodeNumber: currentNumber,
      inode: current,
      parentNumber: components.length ? parentNumber : ROOT_INODE,
      name: components.length ? components[components.length - 1] : "/",
      path: `/${canonicalParts.join("/")}`,
      requestedPath: absolute,
    };
  }
  _resolveParent(path) {
    this.ensureMounted();
    const absolute = normalizePath(path, this.cwd);
    assertFs(absolute !== "/", "EINVAL", "root has no parent entry");
    const parentPath = dirname(absolute);
    const name = basename(absolute);
    validateName(name);
    const parent = this._resolve(parentPath);
    assertFs(parent.inode.type === TYPE_DIR, "ENOTDIR", "parent is not a directory");
    return {
      parentNumber: parent.inodeNumber,
      parentInode: parent.inode,
      parentPath: parent.path,
      name,
      path: joinPath(parent.path, name),
      requestedPath: absolute,
    };
  }
  _statInode(inodeNumber, path = null) {
    const inode = this.readInode(inodeNumber);
    const dataBlocks = this._listDataBlocks(inode);
    const indirectBlocks = this._listIndirectBlocks(inode);
    const extents = [];
    for (const entry of dataBlocks) {
      const last = extents[extents.length - 1];
      if (last && entry.logical === last.logicalStart + last.length &&
        entry.physical === last.physicalStart + last.length) {
        last.length++;
      } else {
        extents.push({
          logicalStart: entry.logical,
          physicalStart: entry.physical,
          length: 1,
        });
      }
    }
    const logicalBlocks = Math.ceil(inode.size / this.layout.blockSize);
    return {
      ino: inodeNumber,
      inode: inodeNumber,
      path,
      type: typeName(inode.type),
      typeCode: inode.type,
      isFile: inode.type === TYPE_FILE,
      isDirectory: inode.type === TYPE_DIR,
      isSymlink: inode.type === TYPE_SYMLINK,
      mode: inode.mode,
      modeString: modeToString(inode.type, inode.mode),
      uid: inode.uid,
      gid: inode.gid,
      links: inode.links,
      nlink: inode.links,
      size: inode.size,
      storedSize: inode.storedSize,
      blocks: dataBlocks.map((entry) => entry.physical),
      dataBlocks,
      indirectBlocks,
      blockCount: dataBlocks.length + indirectBlocks.length,
      allocatedBytes: (dataBlocks.length + indirectBlocks.length) *
        this.layout.blockSize,
      extents,
      sparse: inode.type === TYPE_FILE &&
        !(inode.flags & (FLAG_COMPRESSED | FLAG_ENCRYPTED)) &&
        dataBlocks.length < logicalBlocks,
      holeBlocks: Math.max(0, logicalBlocks - dataBlocks.length),
      compressed: Boolean(inode.flags & FLAG_COMPRESSED),
      encrypted: Boolean(inode.flags & FLAG_ENCRYPTED),
      locked: Boolean(inode.flags & FLAG_ENCRYPTED) &&
        !this.unlockedPasswords.has(inodeNumber),
      compressionMethod: inode.compressionMethod || 0,
      flags: inode.flags,
      atime: inode.atime,
      mtime: inode.mtime,
      ctime: inode.ctime,
      generation: inode.generation,
      checksumValid: inode.checksumValid,
    };
  }
  stat(path) {
    const resolved = this._resolve(path, { followFinal: true });
    return this._statInode(resolved.inodeNumber, resolved.path);
  }
  lstat(path) {
    const resolved = this._resolve(path, { followFinal: false });
    return this._statInode(resolved.inodeNumber, resolved.path);
  }
  exists(path) {
    try {
      this._resolve(path, { followFinal: false });
      return true;
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return false;
      throw error;
    }
  }
  access(path, need = 0) {
    const resolved = this._resolve(path);
    if (need === 0) return true;
    return canAccess(resolved.inode, this.user, need);
  }
  statfs() {
    this.ensureMounted();
    const freeBlocks = this.blockBitmap.countFree();
    const freeInodes = this.inodeBitmap.countFree();
    return {
      label: this.superblock.label,
      version: this.superblock.version,
      blockSize: this.layout.blockSize,
      totalBlocks: this.layout.totalBlocks,
      dataBlocks: this.layout.dataBlocks,
      freeBlocks,
      usedBlocks: this.layout.totalBlocks - freeBlocks,
      totalBytes: this.layout.totalBlocks * this.layout.blockSize,
      freeBytes: freeBlocks * this.layout.blockSize,
      inodeCount: this.layout.inodeCount,
      freeInodes,
      usedInodes: this.layout.inodeCount - freeInodes,
      journalBlocks: this.layout.journalBlocks,
      dataStart: this.layout.dataStart,
      mountCount: this.superblock.mountCount,
      createdAt: this.superblock.createdAt,
      lastMountAt: this.superblock.lastMountAt,
      lastCheckpointAt: this.superblock.lastCheckpointAt,
      journal: this.journal.stats(),
      device: this.device.stats(),
    };
  }
  mkdir(path, mode = 0o755) {
    this.ensureMounted();
    return this._transact(() => {
      const parentInfo = this._resolveParent(path);
      requireAccess(parentInfo.parentInode, this.user, 3, "parent directory");
      assertFs(!this._dirLookup(parentInfo.parentInode, parentInfo.name),
        "EEXIST", `path exists: ${path}`);
      const { inodeNumber, inode } = this._newInode(TYPE_DIR, mode);
      const block = this._allocBlock();
      inode.direct[0] = block;
      inode.size = this.layout.blockSize;
      inode.storedSize = inode.size;
      inode.blockCount = 1;
      this.writeInode(inodeNumber, inode);
      const entries = [
        { inode: inodeNumber, name: ".", type: TYPE_DIR },
        { inode: parentInfo.parentNumber, name: "..", type: TYPE_DIR },
      ];
      this._writeBlock(block,
        encodeDirBlock(entries, this.layout.blockSize), "metadata");
      this._dirAdd(parentInfo.parentNumber, parentInfo.name, inodeNumber, TYPE_DIR);
      const parent = this.readInode(parentInfo.parentNumber);
      parent.links++;
      this._touch(parent);
      this.writeInode(parentInfo.parentNumber, parent);
      return this._statInode(inodeNumber, parentInfo.path);
    }, "mkdir");
  }
  mkdirp(path, mode = 0o755) {
    this.ensureMounted();
    const absolute = normalizePath(path, this.cwd);
    const parts = splitPath(absolute);
    let current = "";
    for (const part of parts) {
      current += `/${part}`;
      if (!this.exists(current)) this.mkdir(current, mode);
      else assertFs(this.stat(current).isDirectory, "ENOTDIR", `${current} not directory`);
    }
    return this.stat(absolute);
  }
  createFile(path, data = new Uint8Array(0), options = {}) {
    this.ensureMounted();
    return this._transact(() => {
      const parentInfo = this._resolveParent(path);
      requireAccess(parentInfo.parentInode, this.user, 3, "parent directory");
      assertFs(!this._dirLookup(parentInfo.parentInode, parentInfo.name),
        "EEXIST", `path exists: ${path}`);
      const { inodeNumber, inode } = this._newInode(
        TYPE_FILE, options.mode || 0o644);
      if (options.compressed) inode.flags |= FLAG_COMPRESSED;
      this.writeInode(inodeNumber, inode);
      this._dirAdd(parentInfo.parentNumber, parentInfo.name, inodeNumber, TYPE_FILE);
      const bytes = toBytes(data);
      if (bytes.length > 0 || options.compressed) {
        const fresh = this.readInode(inodeNumber);
        this._writeLogicalWhole(fresh, inodeNumber, bytes);
      }
      if (options.password) {
        this._setEncryptionInode(inodeNumber, options.password);
      }
      return this._statInode(inodeNumber, parentInfo.path);
    }, "create");
  }
  writeFile(path, data, options = {}) {
    this.ensureMounted();
    const bytes = toBytes(data);
    if (!this.exists(path)) {
      if (options.offset) {
        this.createFile(path, new Uint8Array(0), options);
      } else {
        return this.createFile(path, bytes, options);
      }
    }
    const resolved = this._resolve(path);
    assertFs(resolved.inode.type === TYPE_FILE, "EISDIR", "cannot write directory");
    requireAccess(resolved.inode, this.user, 2, path);
    if (options.append) {
      this._writeAtInode(resolved.inodeNumber, resolved.inode.size, bytes);
    } else if (options.offset !== undefined) {
      this._writeAtInode(resolved.inodeNumber, options.offset, bytes);
    } else {
      this._transact(() => {
        const inode = this.readInode(resolved.inodeNumber);
        this._writeLogicalWhole(inode, resolved.inodeNumber, bytes);
      }, "writeFile");
    }
    return this._statInode(resolved.inodeNumber, resolved.path);
  }
  appendFile(path, data) {
    return this.writeFile(path, data, { append: true });
  }
  readFile(path, options = {}) {
    this.ensureMounted();
    const resolved = this._resolve(path);
    assertFs(resolved.inode.type === TYPE_FILE, "EISDIR", "cannot read directory");
    requireAccess(resolved.inode, this.user, 4, path);
    const offset = options.offset || 0;
    const length = options.length === undefined
      ? Math.max(0, resolved.inode.size - offset)
      : options.length;
    const data = this._readLogicalRange(
      resolved.inode, offset, length, resolved.inodeNumber);
    if (options.encoding === "utf8" || options.encoding === "utf-8") {
      return utf8Decode(data);
    }
    return data;
  }
  readText(path) {
    return this.readFile(path, { encoding: "utf8" });
  }
  writeText(path, text, options = {}) {
    return this.writeFile(path, utf8Encode(text), options);
  }
  truncate(path, size) {
    const resolved = this._resolve(path);
    requireAccess(resolved.inode, this.user, 2, path);
    this._truncateInode(resolved.inodeNumber, size);
    return this._statInode(resolved.inodeNumber, resolved.path);
  }
  readdir(path = ".", options = {}) {
    this.ensureMounted();
    const resolved = this._resolve(path === "." ? this.cwd : path);
    assertFs(resolved.inode.type === TYPE_DIR, "ENOTDIR", "not a directory");
    requireAccess(resolved.inode, this.user, 4, path);
    const entries = this._readDirEntries(resolved.inode)
      .filter((entry) => options.includeDot || (entry.name !== "." && entry.name !== ".."));
    entries.sort((a, b) => a.name.localeCompare(b.name));
    if (!options.withFileTypes) return entries.map((entry) => entry.name);
    return entries.map((entry) => ({
      name: entry.name,
      inode: entry.inode,
      type: typeName(entry.type),
      typeCode: entry.type,
      path: joinPath(resolved.path, entry.name),
      isFile: entry.type === TYPE_FILE,
      isDirectory: entry.type === TYPE_DIR,
      isSymlink: entry.type === TYPE_SYMLINK,
    }));
  }
  chdir(path) {
    const resolved = this._resolve(path);
    assertFs(resolved.inode.type === TYPE_DIR, "ENOTDIR", "not a directory");
    requireAccess(resolved.inode, this.user, 1, path);
    this.cwd = resolved.path;
    return this.cwd;
  }
  getcwd() {
    return this.cwd;
  }
  _releaseInode(inodeNumber, inode) {
    if ((this.openCounts.get(inodeNumber) || 0) > 0) return false;
    this._freeAllBlocks(inode);
    inode.type = TYPE_FREE;
    inode.flags = 0;
    inode.links = 0;
    inode.size = 0;
    inode.storedSize = 0;
    this._touch(inode, ["ctime"]);
    this.writeInode(inodeNumber, inode);
    this.inodeBitmap.clear(inodeNumber);
    this.unlockedPasswords.delete(inodeNumber);
    return true;
  }
  _decrementLinks(inodeNumber) {
    const inode = this.readInode(inodeNumber);
    inode.links = Math.max(0, inode.links - 1);
    this._touch(inode, ["ctime"]);
    if (inode.links === 0) {
      this.writeInode(inodeNumber, inode);
      this._releaseInode(inodeNumber, this.readInode(inodeNumber));
    } else {
      this.writeInode(inodeNumber, inode);
    }
  }
  unlink(path) {
    this.ensureMounted();
    return this._transact(() => {
      const parentInfo = this._resolveParent(path);
      requireAccess(parentInfo.parentInode, this.user, 3, "parent directory");
      const entry = this._dirLookup(parentInfo.parentInode, parentInfo.name);
      assertFs(entry, "ENOENT", `no such file: ${path}`);
      const inode = this.readInode(entry.inode);
      assertFs(inode.type !== TYPE_DIR, "EISDIR", "use rmdir for directories");
      this._dirRemove(parentInfo.parentNumber, parentInfo.name);
      this._decrementLinks(entry.inode);
      return true;
    }, "unlink");
  }
  rmdir(path) {
    this.ensureMounted();
    return this._transact(() => {
      const absolute = normalizePath(path, this.cwd);
      assertFs(absolute !== "/", "EINVAL", "cannot remove root directory");
      const parentInfo = this._resolveParent(path);
      requireAccess(parentInfo.parentInode, this.user, 3, "parent directory");
      const entry = this._dirLookup(parentInfo.parentInode, parentInfo.name);
      assertFs(entry, "ENOENT", `no such directory: ${path}`);
      const inode = this.readInode(entry.inode);
      assertFs(inode.type === TYPE_DIR, "ENOTDIR", "not a directory");
      const entries = this._readDirEntries(inode)
        .filter((item) => item.name !== "." && item.name !== "..");
      assertFs(entries.length === 0, "ENOTEMPTY", "directory not empty");
      this._dirRemove(parentInfo.parentNumber, parentInfo.name);
      const parent = this.readInode(parentInfo.parentNumber);
      parent.links = Math.max(2, parent.links - 1);
      this._touch(parent);
      this.writeInode(parentInfo.parentNumber, parent);
      inode.links = 0;
      this.writeInode(entry.inode, inode);
      this._releaseInode(entry.inode, this.readInode(entry.inode));
      if (this.cwd === absolute) this.cwd = parentInfo.parentPath;
      return true;
    }, "rmdir");
  }
  remove(path, options = {}) {
    const info = this.lstat(path);
    if (info.isDirectory) {
      if (!options.recursive) return this.rmdir(path);
      for (const entry of this.readdir(path, { withFileTypes: true })) {
        this.remove(entry.path, options);
      }
      return this.rmdir(path);
    }
    return this.unlink(path);
  }
  link(existingPath, newPath) {
    this.ensureMounted();
    return this._transact(() => {
      const source = this._resolve(existingPath, { followFinal: false });
      assertFs(source.inode.type !== TYPE_DIR, "EPERM", "cannot hardlink a directory");
      const parentInfo = this._resolveParent(newPath);
      requireAccess(parentInfo.parentInode, this.user, 3, "parent directory");
      assertFs(!this._dirLookup(parentInfo.parentInode, parentInfo.name),
        "EEXIST", `path exists: ${newPath}`);
      this._dirAdd(parentInfo.parentNumber, parentInfo.name,
        source.inodeNumber, source.inode.type);
      const inode = this.readInode(source.inodeNumber);
      inode.links++;
      this._touch(inode, ["ctime"]);
      this.writeInode(source.inodeNumber, inode);
      return this._statInode(source.inodeNumber, parentInfo.path);
    }, "link");
  }
  symlink(target, path, options = {}) {
    this.ensureMounted();
    assertFs(typeof target === "string" && target.length > 0,
      "EINVAL", "symlink target must be non-empty");
    return this._transact(() => {
      const parentInfo = this._resolveParent(path);
      requireAccess(parentInfo.parentInode, this.user, 3, "parent directory");
      assertFs(!this._dirLookup(parentInfo.parentInode, parentInfo.name),
        "EEXIST", `path exists: ${path}`);
      const { inodeNumber, inode } = this._newInode(
        TYPE_SYMLINK, options.mode || 0o777);
      this.writeInode(inodeNumber, inode);
      this._dirAdd(parentInfo.parentNumber, parentInfo.name,
        inodeNumber, TYPE_SYMLINK);
      const fresh = this.readInode(inodeNumber);
      const targetBytes = utf8Encode(target);
      this._writeStored(fresh, targetBytes);
      fresh.size = targetBytes.length;
      this._touch(fresh);
      this.writeInode(inodeNumber, fresh);
      return this._statInode(inodeNumber, parentInfo.path);
    }, "symlink");
  }
  readlink(path) {
    const resolved = this._resolve(path, { followFinal: false });
    assertFs(resolved.inode.type === TYPE_SYMLINK, "EINVAL", "not a symlink");
    return utf8Decode(this._readStored(resolved.inode));
  }
  realpath(path) {
    return this._resolve(path).path;
  }
  rename(oldPath, newPath) {
    this.ensureMounted();
    return this._transact(() => {
      const sourceParent = this._resolveParent(oldPath);
      const sourceEntry = this._dirLookup(sourceParent.parentInode, sourceParent.name);
      assertFs(sourceEntry, "ENOENT", `no such path: ${oldPath}`);
      const sourceInode = this.readInode(sourceEntry.inode);
      const destParent = this._resolveParent(newPath);
      requireAccess(sourceParent.parentInode, this.user, 3, "source parent");
      requireAccess(destParent.parentInode, this.user, 3, "destination parent");
      if (sourceParent.path === destParent.path) return true;
      if (sourceInode.type === TYPE_DIR) {
        assertFs(!isSubpath(sourceParent.path, destParent.path),
          "EINVAL", "cannot move directory into its own subtree");
      }
      const destEntry = this._dirLookup(destParent.parentInode, destParent.name);
      if (destEntry) {
        const destInode = this.readInode(destEntry.inode);
        if (sourceInode.type === TYPE_DIR) {
          assertFs(destInode.type === TYPE_DIR, "ENOTDIR", "destination is not a directory");
          const destEntries = this._readDirEntries(destInode)
            .filter((entry) => entry.name !== "." && entry.name !== "..");
          assertFs(destEntries.length === 0, "ENOTEMPTY", "destination directory not empty");
          this._dirRemove(destParent.parentNumber, destParent.name);
          const destParentInode = this.readInode(destParent.parentNumber);
          destParentInode.links = Math.max(2, destParentInode.links - 1);
          this.writeInode(destParent.parentNumber, destParentInode);
          const doomed = this.readInode(destEntry.inode);
          doomed.links = 0;
          this.writeInode(destEntry.inode, doomed);
          this._releaseInode(destEntry.inode, this.readInode(destEntry.inode));
        } else {
          assertFs(destInode.type !== TYPE_DIR, "EISDIR", "destination is a directory");
          this._dirRemove(destParent.parentNumber, destParent.name);
          this._decrementLinks(destEntry.inode);
        }
      }
      this._dirRemove(sourceParent.parentNumber, sourceParent.name);
      this._dirAdd(destParent.parentNumber, destParent.name,
        sourceEntry.inode, sourceInode.type);
      if (sourceInode.type === TYPE_DIR &&
        sourceParent.parentNumber !== destParent.parentNumber) {
        const oldParent = this.readInode(sourceParent.parentNumber);
        oldParent.links = Math.max(2, oldParent.links - 1);
        this._touch(oldParent);
        this.writeInode(sourceParent.parentNumber, oldParent);
        const newParent = this.readInode(destParent.parentNumber);
        newParent.links++;
        this._touch(newParent);
        this.writeInode(destParent.parentNumber, newParent);
        const moved = this.readInode(sourceEntry.inode);
        const entries = this._readDirEntries(moved)
          .map((entry) => ({
            inode: entry.name === ".." ? destParent.parentNumber : entry.inode,
            name: entry.name,
            type: entry.type,
          }));
        this._writeDirEntries(sourceEntry.inode, moved, entries);
      }
      const movedInode = this.readInode(sourceEntry.inode);
      this._touch(movedInode, ["ctime"]);
      this.writeInode(sourceEntry.inode, movedInode);
      return true;
    }, "rename");
  }
  chmod(path, mode) {
    this.ensureMounted();
    return this._transact(() => {
      const resolved = this._resolve(path, { followFinal: false });
      assertFs(this.user.uid === 0 || resolved.inode.uid === this.user.uid,
        "EPERM", "only owner or root can chmod");
      const inode = this.readInode(resolved.inodeNumber);
      inode.mode = mode & 0o7777;
      this._touch(inode, ["ctime"]);
      this.writeInode(resolved.inodeNumber, inode);
      return this._statInode(resolved.inodeNumber, resolved.path);
    }, "chmod");
  }
  chown(path, uid, gid) {
    this.ensureMounted();
    return this._transact(() => {
      const resolved = this._resolve(path, { followFinal: false });
      assertFs(this.user.uid === 0 || resolved.inode.uid === this.user.uid,
        "EPERM", "only owner or root can chown");
      const inode = this.readInode(resolved.inodeNumber);
      if (uid !== undefined && uid !== null) {
        assertFs(this.user.uid === 0 || uid === inode.uid,
          "EPERM", "only root can change owner");
        inode.uid = uid;
      }
      if (gid !== undefined && gid !== null) inode.gid = gid;
      this._touch(inode, ["ctime"]);
      this.writeInode(resolved.inodeNumber, inode);
      return this._statInode(resolved.inodeNumber, resolved.path);
    }, "chown");
  }
  utimes(path, atime, mtime) {
    this.ensureMounted();
    return this._transact(() => {
      const resolved = this._resolve(path, { followFinal: false });
      const inode = this.readInode(resolved.inodeNumber);
      if (atime !== undefined && atime !== null) inode.atime = Math.floor(atime);
      if (mtime !== undefined && mtime !== null) inode.mtime = Math.floor(mtime);
      inode.ctime = this.clock.tick(1);
      this.writeInode(resolved.inodeNumber, inode);
      return this._statInode(resolved.inodeNumber, resolved.path);
    }, "utimes");
  }
  open(path, flags = "r", mode = 0o644) {
    this.ensureMounted();
    const parsed = parseOpenFlags(flags);
    let resolved;
    if (!this.exists(path)) {
      assertFs(parsed.create, "ENOENT", `no such file: ${path}`);
      this.createFile(path, new Uint8Array(0), { mode });
      resolved = this._resolve(path);
    } else {
      resolved = this._resolve(path);
      assertFs(!parsed.exclusive, "EEXIST", `path exists: ${path}`);
    }
    assertFs(resolved.inode.type === TYPE_FILE, "EISDIR", "cannot open directory as file");
    if (parsed.read) requireAccess(resolved.inode, this.user, 4, path);
    if (parsed.write) requireAccess(resolved.inode, this.user, 2, path);
    if (parsed.truncate && resolved.inode.size > 0) {
      this._truncateInode(resolved.inodeNumber, 0);
    }
    const handle = new FileHandle(this, resolved.inodeNumber, resolved.path, parsed);
    this.handles.set(handle.id, handle);
    this.openCounts.set(resolved.inodeNumber,
      (this.openCounts.get(resolved.inodeNumber) || 0) + 1);
    return handle;
  }
  _closeHandle(handle) {
    this.handles.delete(handle.id);
    const count = (this.openCounts.get(handle.inodeNumber) || 1) - 1;
    if (count <= 0) this.openCounts.delete(handle.inodeNumber);
    else this.openCounts.set(handle.inodeNumber, count);
    if (this.mounted && count <= 0) {
      const inode = this.readInode(handle.inodeNumber);
      if (inode.type !== TYPE_FREE && inode.links === 0) {
        this._transact(() => {
          this._releaseInode(handle.inodeNumber, this.readInode(handle.inodeNumber));
        }, "close-release");
      }
    }
  }
  _seekData(inodeNumber, from) {
    const inode = this.readInode(inodeNumber);
    assertFs(from >= 0, "EINVAL", "negative seek position");
    if (from >= inode.size) fail("ENXIO", "no data after position");
    if (inode.flags & (FLAG_COMPRESSED | FLAG_ENCRYPTED)) return from;
    const blockSize = this.layout.blockSize;
    const firstLogical = Math.floor(from / blockSize);
    const lastLogical = Math.floor((inode.size - 1) / blockSize);
    for (let logical = firstLogical; logical <= lastLogical; logical++) {
      if (this._getBlockPointer(inode, logical)) {
        return Math.max(from, logical * blockSize);
      }
    }
    fail("ENXIO", "no data after position");
  }
  _seekHole(inodeNumber, from) {
    const inode = this.readInode(inodeNumber);
    assertFs(from >= 0, "EINVAL", "negative seek position");
    if (from >= inode.size) return inode.size;
    if (inode.flags & (FLAG_COMPRESSED | FLAG_ENCRYPTED)) return inode.size;
    const blockSize = this.layout.blockSize;
    const firstLogical = Math.floor(from / blockSize);
    const lastLogical = Math.floor((inode.size - 1) / blockSize);
    for (let logical = firstLogical; logical <= lastLogical; logical++) {
      if (!this._getBlockPointer(inode, logical)) {
        return Math.max(from, logical * blockSize);
      }
    }
    return inode.size;
  }
  setCompression(path, enabled) {
    this.ensureMounted();
    return this._transact(() => {
      const resolved = this._resolve(path);
      assertFs(resolved.inode.type === TYPE_FILE, "EINVAL", "only files can be compressed");
      const inode = this.readInode(resolved.inodeNumber);
      const already = Boolean(inode.flags & FLAG_COMPRESSED);
      if (already === Boolean(enabled)) {
        return this._statInode(resolved.inodeNumber, resolved.path);
      }
      const logical = this._readLogical(inode, resolved.inodeNumber);
      if (enabled) inode.flags |= FLAG_COMPRESSED;
      else inode.flags &= ~FLAG_COMPRESSED;
      this._writeLogicalWhole(inode, resolved.inodeNumber, logical);
      return this._statInode(resolved.inodeNumber, resolved.path);
    }, "setCompression");
  }
  compressionStats(path) {
    const resolved = this._resolve(path);
    const inode = resolved.inode;
    let methodName = "none";
    let payload = null;
    if (inode.flags & FLAG_COMPRESSED) {
      let stored = this._readStored(inode);
      if (inode.flags & FLAG_ENCRYPTED) {
        const password = this.unlockedPasswords.get(resolved.inodeNumber);
        if (password !== undefined) stored = decryptWithPassword(stored, password);
        else stored = null;
      }
      if (stored) {
        const header = parseCompressionHeader(stored);
        if (header) {
          methodName = header.methodName;
          payload = header;
        }
      }
    }
    return {
      path: resolved.path,
      compressed: Boolean(inode.flags & FLAG_COMPRESSED),
      encrypted: Boolean(inode.flags & FLAG_ENCRYPTED),
      method: inode.compressionMethod || 0,
      methodName,
      logicalSize: inode.size,
      storedSize: inode.storedSize,
      ratio: inode.size === 0 ? 1 : inode.storedSize / inode.size,
      savedBytes: inode.size - inode.storedSize,
      allocatedBytes: this._statInode(resolved.inodeNumber).allocatedBytes,
      header: payload,
    };
  }
  _setEncryptionInode(inodeNumber, password) {
    const inode = this.readInode(inodeNumber);
    assertFs(inode.type === TYPE_FILE, "EINVAL", "only files can be encrypted");
    assertFs(!(inode.flags & FLAG_ENCRYPTED), "EINVAL", "file already encrypted");
    const logical = this._readLogical(inode, inodeNumber);
    this.unlockedPasswords.set(inodeNumber, password);
    inode.flags |= FLAG_ENCRYPTED;
    try {
      this._writeLogicalWhole(inode, inodeNumber, logical);
    } catch (error) {
      this.unlockedPasswords.delete(inodeNumber);
      throw error;
    }
  }
  setEncryption(path, password) {
    this.ensureMounted();
    return this._transact(() => {
      const resolved = this._resolve(path);
      this._setEncryptionInode(resolved.inodeNumber, password);
      return this._statInode(resolved.inodeNumber, resolved.path);
    }, "setEncryption");
  }
  unlockFile(path, password) {
    this.ensureMounted();
    const resolved = this._resolve(path);
    assertFs(resolved.inode.flags & FLAG_ENCRYPTED, "EINVAL", "file is not encrypted");
    const stored = this._readStored(resolved.inode);
    if (!verifyPassword(stored, password)) {
      fail("EACCES", "wrong password");
    }
    this.unlockedPasswords.set(resolved.inodeNumber, password);
    return true;
  }
  lockFile(path) {
    const resolved = this._resolve(path);
    this.unlockedPasswords.delete(resolved.inodeNumber);
    return true;
  }
  removeEncryption(path, password) {
    this.ensureMounted();
    return this._transact(() => {
      const resolved = this._resolve(path);
      const inode = this.readInode(resolved.inodeNumber);
      assertFs(inode.flags & FLAG_ENCRYPTED, "EINVAL", "file is not encrypted");
      const stored = this._readStored(inode);
      if (!verifyPassword(stored, password)) fail("EACCES", "wrong password");
      this.unlockedPasswords.set(resolved.inodeNumber, password);
      const logical = this._readLogical(inode, resolved.inodeNumber);
      inode.flags &= ~FLAG_ENCRYPTED;
      this._writeLogicalWhole(inode, resolved.inodeNumber, logical);
      this.unlockedPasswords.delete(resolved.inodeNumber);
      return this._statInode(resolved.inodeNumber, resolved.path);
    }, "removeEncryption");
  }
  encryptionInfo(path) {
    const resolved = this._resolve(path);
    const inode = resolved.inode;
    const header = inode.flags & FLAG_ENCRYPTED
      ? parseEncryptionHeader(this._readStored(inode))
      : null;
    return {
      path: resolved.path,
      encrypted: Boolean(inode.flags & FLAG_ENCRYPTED),
      locked: Boolean(inode.flags & FLAG_ENCRYPTED) &&
        !this.unlockedPasswords.has(resolved.inodeNumber),
      iterations: header ? header.iterations : null,
      plainLength: header ? header.plainLength : null,
      cipherLength: header ? header.cipherLength : null,
      saltHex: header ? bytesToHex(header.salt) : null,
      nonceHex: header ? bytesToHex(header.nonce) : null,
    };
  }
  walk(rootPath = "/", options = {}) {
    this.ensureMounted();
    const results = [];
    const visit = (path, depth) => {
      const info = this.lstat(path);
      results.push({ ...info, depth });
      if (!info.isDirectory) return;
      if (options.maxDepth !== undefined && depth >= options.maxDepth) return;
      for (const entry of this.readdir(path, { withFileTypes: true })) {
        visit(entry.path, depth + 1);
      }
    };
    visit(normalizePath(rootPath, this.cwd), 0);
    return results;
  }
  find(pattern, rootPath = "/") {
    const regex = globToRegExp(pattern);
    return this.walk(rootPath)
      .filter((entry) => regex.test(basename(entry.path)) || regex.test(entry.path))
      .map((entry) => entry.path);
  }
  du(rootPath = "/") {
    const entries = this.walk(rootPath);
    const seenInodes = new Set();
    let logicalBytes = 0;
    let storedBytes = 0;
    let allocatedBytes = 0;
    let files = 0;
    let directories = 0;
    let symlinks = 0;
    for (const entry of entries) {
      if (entry.isFile) files++;
      if (entry.isDirectory) directories++;
      if (entry.isSymlink) symlinks++;
      if (seenInodes.has(entry.ino)) continue;
      seenInodes.add(entry.ino);
      if (!entry.isDirectory) {
        logicalBytes += entry.size;
        storedBytes += entry.storedSize;
      }
      allocatedBytes += entry.allocatedBytes;
    }
    return {
      root: normalizePath(rootPath, this.cwd),
      entries: entries.length,
      files,
      directories,
      symlinks,
      logicalBytes,
      storedBytes,
      allocatedBytes,
    };
  }
  tree(rootPath = "/") {
    const lines = [];
    const visit = (path, prefix) => {
      const entries = this.readdir(path, { withFileTypes: true });
      entries.forEach((entry, index) => {
        const last = index === entries.length - 1;
        const branch = last ? "└── " : "├── ";
        const suffix = entry.isDirectory ? "/" : entry.isSymlink ? "@" : "";
        lines.push(`${prefix}${branch}${entry.name}${suffix}`);
        if (entry.isDirectory) {
          visit(entry.path, prefix + (last ? "    " : "│   "));
        }
      });
    };
    lines.push(normalizePath(rootPath, this.cwd));
    visit(normalizePath(rootPath, this.cwd), "");
    return lines.join("\n");
  }
  copyFile(sourcePath, destPath, options = {}) {
    const data = this.readFile(sourcePath);
    if (this.exists(destPath) && !options.overwrite) {
      fail("EEXIST", `destination exists: ${destPath}`);
    }
    const sourceInfo = this.stat(sourcePath);
    const result = this.writeFile(destPath, data, { mode: sourceInfo.mode });
    if (options.preserveMode) this.chmod(destPath, sourceInfo.mode);
    return result;
  }
  checksumFile(path) {
    const data = this.readFile(path);
    return bytesToHex(sha256(data));
  }
  fsck(options = {}) {
    const wasMounted = this.mounted;
    if (wasMounted) {
      for (const handle of [...this.handles.values()]) handle.close();
      this.journal.checkpoint();
    }
    const report = runFsck(this.device, options);
    if (wasMounted) {
      this.mounted = false;
      this.mount();
    }
    return report;
  }
  snapshot(name) {
    return createSnapshot(this, name);
  }
  listSnapshots() {
    return listSnapshots(this);
  }
  diffSnapshots(firstId, secondId) {
    return diffSnapshots(this, firstId, secondId);
  }
  restoreSnapshot(id) {
    return restoreSnapshot(this, id);
  }
  deleteSnapshot(id) {
    return deleteSnapshot(this, id);
  }
  pruneSnapshots(keep) {
    return pruneSnapshots(this, keep);
  }
  exportSnapshot(id) {
    return exportSnapshot(this, id);
  }
  importSnapshot(bytes) {
    return importSnapshot(this, bytes);
  }
  fragmentationReport() {
    return fragmentationReport(this);
  }
  defragment() {
    return defragmentFilesystem(this);
  }
}
export function mkfs(device, options = {}) {
  return PawFS.mkfs(device, options);
}
export function mount(device, options = {}) {
  return PawFS.mount(device, options);
}
export function createFilesystem(options = {}) {
  const blockSize = options.blockSize || 1024;
  const totalBlocks = options.totalBlocks || 2048;
  const device = new BlockDevice(totalBlocks * blockSize, blockSize);
  const fs = PawFS.mkfs(device, options);
  return { fs, device };
}
export { concatBytes, INODE_SIZE };
