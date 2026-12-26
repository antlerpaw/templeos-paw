import { assertOid, bufferToOid, oidToBuffer, sha1Buffer, sha1Hex, toBuffer } from './hash.mjs';
import { normalizeMode } from './objects.mjs';
import { assertSafeRelativePath, joinPath } from './fs.mjs';

export const INDEX_VERSION = 2;
export const INDEX_SIGNATURE = 'DIRC';

export function normalizeIndexEntry(entry) {
  const path = assertSafeRelativePath(entry.path);
  const stage = entry.stage ?? 0;
  if (![0, 1, 2, 3].includes(stage)) throw new RangeError(`invalid index stage: ${stage}`);
  return {
    ctimeSec: entry.ctimeSec ?? 0,
    ctimeNsec: entry.ctimeNsec ?? 0,
    mtimeSec: entry.mtimeSec ?? 0,
    mtimeNsec: entry.mtimeNsec ?? 0,
    dev: entry.dev ?? 0,
    ino: entry.ino ?? 0,
    mode: normalizeMode(entry.mode ?? 0o100644),
    uid: entry.uid ?? 0,
    gid: entry.gid ?? 0,
    size: entry.size ?? 0,
    oid: assertOid(entry.oid),
    stage,
    assumeValid: Boolean(entry.assumeValid),
    skipWorktree: Boolean(entry.skipWorktree),
    intentToAdd: Boolean(entry.intentToAdd),
    path,
  };
}

export function entryFromStat(path, oid, stat, mode = undefined) {
  const mtimeMs = stat?.mtimeMs ?? 0;
  const ctimeMs = stat?.ctimeMs ?? mtimeMs;
  return normalizeIndexEntry({
    path,
    oid,
    mode: mode ?? stat?.mode ?? 0o100644,
    size: stat?.size ?? 0,
    dev: stat?.dev ?? 0,
    ino: stat?.ino ?? 0,
    uid: stat?.uid ?? 0,
    gid: stat?.gid ?? 0,
    mtimeSec: Math.floor(mtimeMs / 1000),
    mtimeNsec: Math.floor((mtimeMs % 1000) * 1e6),
    ctimeSec: Math.floor(ctimeMs / 1000),
    ctimeNsec: Math.floor((ctimeMs % 1000) * 1e6),
  });
}

function compareEntries(a, b) {
  if (a.path < b.path) return -1;
  if (a.path > b.path) return 1;
  return a.stage - b.stage;
}

export class GitIndex {
  constructor(entries = [], extensions = []) {
    this.entries = [];
    this.extensions = extensions.map((extension) => ({ signature: extension.signature, data: Buffer.from(extension.data) }));
    for (const entry of entries) this.add(entry);
  }

  add(entry) {
    const normalized = normalizeIndexEntry(entry);
    this.entries = this.entries.filter((candidate) => !(candidate.path === normalized.path && candidate.stage === normalized.stage));
    if (normalized.stage === 0) this.entries = this.entries.filter((candidate) => candidate.path !== normalized.path);
    this.entries.push(normalized);
    this.entries.sort(compareEntries);
    return normalized;
  }

  addConflict(path, base, ours, theirs) {
    this.remove(path);
    if (base) this.add({ ...base, path, stage: 1 });
    if (ours) this.add({ ...ours, path, stage: 2 });
    if (theirs) this.add({ ...theirs, path, stage: 3 });
  }

  get(path, stage = 0) {
    return this.entries.find((entry) => entry.path === path && entry.stage === stage) ?? null;
  }

  getAllStages(path) {
    return this.entries.filter((entry) => entry.path === path);
  }

  has(path) {
    return this.entries.some((entry) => entry.path === path);
  }

  remove(path, stage = undefined) {
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => !(entry.path === path && (stage === undefined || entry.stage === stage)));
    return before - this.entries.length;
  }

  rename(oldPath, newPath) {
    const entries = this.getAllStages(oldPath);
    if (entries.length === 0) throw new Error(`path not in index: ${oldPath}`);
    this.remove(oldPath);
    for (const entry of entries) this.add({ ...entry, path: newPath });
  }

  clear() {
    this.entries = [];
  }

  list(options = {}) {
    const entries = options.stage === undefined ? this.entries : this.entries.filter((entry) => entry.stage === options.stage);
    return entries.map((entry) => ({ ...entry }));
  }

  paths() {
    return [...new Set(this.entries.map((entry) => entry.path))].sort();
  }

  conflictedPaths() {
    const paths = new Set();
    for (const entry of this.entries) if (entry.stage !== 0) paths.add(entry.path);
    return [...paths].sort();
  }

  hasConflicts() {
    return this.entries.some((entry) => entry.stage !== 0);
  }

  toMap() {
    const map = new Map();
    for (const entry of this.entries) if (entry.stage === 0) map.set(entry.path, { ...entry });
    return map;
  }

  setExtension(signature, data) {
    if (typeof signature !== 'string' || signature.length !== 4) throw new TypeError('index extension signature must be 4 characters');
    this.extensions = this.extensions.filter((extension) => extension.signature !== signature);
    this.extensions.push({ signature, data: toBuffer(data) });
  }

  getExtension(signature) {
    const extension = this.extensions.find((candidate) => candidate.signature === signature);
    return extension ? Buffer.from(extension.data) : null;
  }

  serialize() {
    const entries = [...this.entries].sort(compareEntries);
    const chunks = [];
    const header = Buffer.alloc(12);
    header.write(INDEX_SIGNATURE, 0, 'ascii');
    header.writeUInt32BE(INDEX_VERSION, 4);
    header.writeUInt32BE(entries.length, 8);
    chunks.push(header);
    for (const entry of entries) {
      const pathBytes = Buffer.from(entry.path, 'utf8');
      const fixedLength = 62;
      const entryLength = Math.ceil((fixedLength + pathBytes.length + 1) / 8) * 8;
      const buffer = Buffer.alloc(entryLength);
      buffer.writeUInt32BE(entry.ctimeSec >>> 0, 0);
      buffer.writeUInt32BE(entry.ctimeNsec >>> 0, 4);
      buffer.writeUInt32BE(entry.mtimeSec >>> 0, 8);
      buffer.writeUInt32BE(entry.mtimeNsec >>> 0, 12);
      buffer.writeUInt32BE(entry.dev >>> 0, 16);
      buffer.writeUInt32BE(entry.ino >>> 0, 20);
      buffer.writeUInt32BE(entry.mode >>> 0, 24);
      buffer.writeUInt32BE(entry.uid >>> 0, 28);
      buffer.writeUInt32BE(entry.gid >>> 0, 32);
      buffer.writeUInt32BE(entry.size >>> 0, 36);
      oidToBuffer(entry.oid).copy(buffer, 40);
      let flags = (entry.stage & 0x3) << 12;
      flags |= Math.min(pathBytes.length, 0x0fff);
      if (entry.assumeValid) flags |= 0x8000;
      buffer.writeUInt16BE(flags, 60);
      pathBytes.copy(buffer, 62);
      chunks.push(buffer);
    }
    for (const extension of this.extensions) {
      const extensionHeader = Buffer.alloc(8);
      extensionHeader.write(extension.signature, 0, 'ascii');
      extensionHeader.writeUInt32BE(extension.data.length, 4);
      chunks.push(extensionHeader);
      chunks.push(extension.data);
    }
    const withoutChecksum = Buffer.concat(chunks);
    return Buffer.concat([withoutChecksum, sha1Buffer(withoutChecksum)]);
  }

  static parse(buffer) {
    const bytes = toBuffer(buffer);
    if (bytes.length < 12 + 20) throw new Error('index file too small');
    const checksum = bytes.subarray(bytes.length - 20).toString('hex');
    const computed = sha1Hex(bytes.subarray(0, bytes.length - 20));
    if (computed !== checksum) throw new Error(`index checksum mismatch: ${computed} != ${checksum}`);
    if (bytes.subarray(0, 4).toString('ascii') !== INDEX_SIGNATURE) throw new Error('invalid index signature');
    const version = bytes.readUInt32BE(4);
    if (version !== 2) throw new Error(`unsupported index version: ${version}`);
    const count = bytes.readUInt32BE(8);
    const index = new GitIndex();
    let offset = 12;
    for (let i = 0; i < count; i += 1) {
      if (offset + 62 > bytes.length - 20) throw new Error('truncated index entry');
      const flags = bytes.readUInt16BE(offset + 60);
      const nameLength = flags & 0x0fff;
      const stage = (flags >> 12) & 0x3;
      const assumeValid = (flags & 0x8000) !== 0;
      let path;
      let entryLength;
      if (nameLength < 0x0fff) {
        path = bytes.subarray(offset + 62, offset + 62 + nameLength).toString('utf8');
        entryLength = Math.ceil((62 + nameLength + 1) / 8) * 8;
      } else {
        const nul = bytes.indexOf(0, offset + 62);
        if (nul < 0) throw new Error('truncated long index path');
        path = bytes.subarray(offset + 62, nul).toString('utf8');
        entryLength = Math.ceil((62 + (nul - (offset + 62)) + 1) / 8) * 8;
      }
      index.entries.push(normalizeIndexEntry({
        ctimeSec: bytes.readUInt32BE(offset),
        ctimeNsec: bytes.readUInt32BE(offset + 4),
        mtimeSec: bytes.readUInt32BE(offset + 8),
        mtimeNsec: bytes.readUInt32BE(offset + 12),
        dev: bytes.readUInt32BE(offset + 16),
        ino: bytes.readUInt32BE(offset + 20),
        mode: bytes.readUInt32BE(offset + 24),
        uid: bytes.readUInt32BE(offset + 28),
        gid: bytes.readUInt32BE(offset + 32),
        size: bytes.readUInt32BE(offset + 36),
        oid: bufferToOid(bytes.subarray(offset + 40, offset + 60)),
        stage,
        assumeValid,
        path,
      }));
      offset += entryLength;
    }
    const extensionsEnd = bytes.length - 20;
    while (offset < extensionsEnd) {
      if (offset + 8 > extensionsEnd) throw new Error('truncated index extension');
      const signature = bytes.subarray(offset, offset + 4).toString('ascii');
      const size = bytes.readUInt32BE(offset + 4);
      if (offset + 8 + size > extensionsEnd) throw new Error('truncated index extension data');
      index.extensions.push({ signature, data: Buffer.from(bytes.subarray(offset + 8, offset + 8 + size)) });
      offset += 8 + size;
    }
    index.entries.sort(compareEntries);
    return index;
  }

  writeTo(fs, gitDir) {
    const path = joinPath(gitDir, 'index');
    const temporary = `${path}.lock`;
    fs.writeFile(temporary, this.serialize());
    fs.rename(temporary, path);
    return path;
  }

  static readFrom(fs, gitDir) {
    const path = joinPath(gitDir, 'index');
    if (!fs.exists(path)) return new GitIndex();
    return GitIndex.parse(fs.readFile(path));
  }
}

export function parseIndex(buffer) {
  return GitIndex.parse(buffer);
}

export function serializeIndex(index) {
  return index.serialize();
}
