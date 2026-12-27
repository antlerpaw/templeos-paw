import { serializeValue, deserializeValue, clone, isPlainObject } from './values.mjs';
import { Db9Error } from './errors.mjs';

const CRC_TABLE = buildCrcTable();
function buildCrcTable() {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
}
export function crc32(text) {
  let crc = 0xffffffff;
  const bytes = Buffer.from(text, 'utf8');
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export function checksumEntry(entry) {
  const payload = JSON.stringify({
    seq: entry.seq,
    op: entry.op,
    collection: entry.collection,
    data: entry.data,
  });
  return crc32(payload).toString(16).padStart(8, '0');
}
export class WriteAheadLog {
  constructor() {
    this.entries = [];
    this.nextSeq = 1;
    this.baseSeq = 0;
  }
  append(op, collection, data) {
    const entry = {
      seq: this.nextSeq,
      ts: new Date().toISOString(),
      op,
      collection,
      data: serializeValue(clone(data)),
    };
    entry.checksum = checksumEntry(entry);
    this.nextSeq += 1;
    this.entries.push(entry);
    return clone(entry);
  }
  verify(entry) {
    if (!isPlainObject(entry) || typeof entry.checksum !== 'string') {
      return false;
    }
    return checksumEntry(entry) === entry.checksum;
  }
  verifyAll() {
    const bad = [];
    let expected = this.baseSeq + 1;
    for (const entry of this.entries) {
      if (!this.verify(entry)) {
        bad.push({ seq: entry.seq, reason: 'checksum mismatch' });
      }
      if (entry.seq !== expected) {
        bad.push({ seq: entry.seq, reason: 'sequence gap, expected ' + expected });
      }
      expected = entry.seq + 1;
    }
    return { ok: bad.length === 0, bad, entries: this.entries.length };
  }
  since(seq) {
    return this.entries.filter((entry) => entry.seq > seq).map((entry) => clone(entry));
  }
  truncateThrough(seq) {
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => entry.seq > seq);
    this.baseSeq = Math.max(this.baseSeq, seq);
    return before - this.entries.length;
  }
  clear() {
    const removed = this.entries.length;
    this.entries = [];
    this.baseSeq = this.nextSeq - 1;
    return removed;
  }
  toJSON() {
    return {
      baseSeq: this.baseSeq,
      nextSeq: this.nextSeq,
      entries: clone(this.entries),
    };
  }
  static fromJSON(data) {
    const wal = new WriteAheadLog();
    if (!data) {
      return wal;
    }
    wal.baseSeq = data.baseSeq || 0;
    wal.nextSeq = data.nextSeq || 1;
    wal.entries = clone(data.entries || []);
    const check = wal.verifyAll();
    if (!check.ok) {
      throw new Db9Error('WAL verification failed: ' + JSON.stringify(check.bad), 'WAL_CORRUPT');
    }
    return wal;
  }
  replay(applyEntry) {
    const check = this.verifyAll();
    if (!check.ok) {
      throw new Db9Error('Cannot replay corrupt WAL', 'WAL_CORRUPT');
    }
    let applied = 0;
    for (const entry of this.entries) {
      const data = deserializeValue(clone(entry.data));
      applyEntry({ seq: entry.seq, op: entry.op, collection: entry.collection, data });
      applied += 1;
    }
    return applied;
  }
  stats() {
    let bytes = 0;
    for (const entry of this.entries) {
      bytes += JSON.stringify(entry).length;
    }
    return {
      entries: this.entries.length,
      baseSeq: this.baseSeq,
      nextSeq: this.nextSeq,
      bytes,
    };
  }
}
export function makeSnapshot(databaseName, collectionsData, wal) {
  const snapshot = {
    format: 'db9-snapshot',
    version: 1,
    database: databaseName,
    createdAt: new Date().toISOString(),
    walSeq: wal ? wal.nextSeq - 1 : 0,
    collections: collectionsData,
  };
  snapshot.checksum = crc32(JSON.stringify(snapshot.collections)).toString(16).padStart(8, '0');
  return snapshot;
}
export function verifySnapshot(snapshot) {
  if (!isPlainObject(snapshot) || snapshot.format !== 'db9-snapshot') {
    throw new Db9Error('Not a db9 snapshot', 'BAD_SNAPSHOT');
  }
  if (snapshot.version !== 1) {
    throw new Db9Error('Unsupported snapshot version: ' + snapshot.version, 'BAD_SNAPSHOT');
  }
  const expected = crc32(JSON.stringify(snapshot.collections)).toString(16).padStart(8, '0');
  if (snapshot.checksum && snapshot.checksum !== expected) {
    throw new Db9Error('Snapshot checksum mismatch', 'BAD_SNAPSHOT');
  }
  return true;
}
export function snapshotToJson(snapshot) {
  return JSON.stringify(snapshot);
}
export function snapshotFromJson(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new Db9Error('Snapshot JSON parse failed: ' + err.message, 'BAD_SNAPSHOT');
  }
  verifySnapshot(parsed);
  return parsed;
}
