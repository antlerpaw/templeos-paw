import { VectorError } from './metrics.mjs';
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
export function crc32(data) {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
export function fnvChecksum(text) {
  let hash = 2166136261 >>> 0;
  const s = String(text);
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}
export function encodeVarint(value) {
  let remaining = BigInt(value);
  const bytes = [];
  do {
    let byte = Number(remaining & 0x7fn);
    remaining >>= 7n;
    if (remaining) byte |= 0x80;
    bytes.push(byte);
  } while (remaining);
  return Uint8Array.from(bytes);
}
export function decodeVarint(bytes, offset = 0) {
  let result = 0n;
  let shift = 0n;
  let position = offset;
  for (;;) {
    if (position >= bytes.length) throw new VectorError('truncated varint', 'CORRUPT');
    const byte = bytes[position++];
    result |= BigInt(byte & 0x7f) << shift;
    if (!(byte & 0x80)) break;
    shift += 7n;
    if (shift > 63n) throw new VectorError('varint too long', 'CORRUPT');
  }
  return { value: Number(result), bytesRead: position - offset, nextOffset: position };
}
export class BinaryWriter {
  constructor(capacity = 1024) {
    this.buffer = new Uint8Array(capacity);
    this.length = 0;
    this.view = new DataView(this.buffer.buffer);
  }
  ensure(extra) {
    if (this.length + extra <= this.buffer.length) return;
    let next = this.buffer.length * 2;
    while (next < this.length + extra) next *= 2;
    const grown = new Uint8Array(next);
    grown.set(this.buffer.subarray(0, this.length));
    this.buffer = grown;
    this.view = new DataView(this.buffer.buffer);
  }
  bytes(data) {
    this.ensure(data.length);
    this.buffer.set(data, this.length);
    this.length += data.length;
    return this;
  }
  u8(value) {
    this.ensure(1);
    this.buffer[this.length++] = value & 0xff;
    return this;
  }
  u32(value) {
    this.ensure(4);
    this.view.setUint32(this.length, value >>> 0, true);
    this.length += 4;
    return this;
  }
  i32(value) {
    this.ensure(4);
    this.view.setInt32(this.length, value | 0, true);
    this.length += 4;
    return this;
  }
  f32(value) {
    this.ensure(4);
    this.view.setFloat32(this.length, value, true);
    this.length += 4;
    return this;
  }
  f64(value) {
    this.ensure(8);
    this.view.setFloat64(this.length, value, true);
    this.length += 8;
    return this;
  }
  varint(value) {
    return this.bytes(encodeVarint(value));
  }
  string(value) {
    const encoded = new TextEncoder().encode(String(value ?? ''));
    this.varint(encoded.length);
    return this.bytes(encoded);
  }
  json(value) {
    return this.string(JSON.stringify(value ?? null));
  }
  float32Array(vector) {
    this.varint(vector.length);
    for (const value of vector) this.f32(value);
    return this;
  }
  finish() {
    return this.buffer.slice(0, this.length);
  }
}
export class BinaryReader {
  constructor(bytes) {
    this.bytes = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
    this.offset = 0;
    this.view = new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.byteLength);
  }
  get remaining() { return this.bytes.length - this.offset; }
  require(count) {
    if (this.remaining < count) throw new VectorError('unexpected end of binary data', 'CORRUPT');
  }
  take(count) {
    this.require(count);
    const out = this.bytes.slice(this.offset, this.offset + count);
    this.offset += count;
    return out;
  }
  u8() {
    this.require(1);
    return this.bytes[this.offset++];
  }
  u32() {
    this.require(4);
    const value = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return value;
  }
  i32() {
    this.require(4);
    const value = this.view.getInt32(this.offset, true);
    this.offset += 4;
    return value;
  }
  f32() {
    this.require(4);
    const value = this.view.getFloat32(this.offset, true);
    this.offset += 4;
    return value;
  }
  f64() {
    this.require(8);
    const value = this.view.getFloat64(this.offset, true);
    this.offset += 8;
    return value;
  }
  varint() {
    const decoded = decodeVarint(this.bytes, this.offset);
    this.offset = decoded.nextOffset;
    return decoded.value;
  }
  string() {
    const length = this.varint();
    return new TextDecoder().decode(this.take(length));
  }
  json() {
    return JSON.parse(this.string());
  }
  float32Array() {
    const length = this.varint();
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.f32();
    return out;
  }
}
export const SNAPSHOT_MAGIC = 'TPWDB6';
export const SNAPSHOT_VERSION = 1;
export function encodeSnapshot({ dim, metric = 'cosine', records = [], sequence = 0, createdAt = Date.now() }) {
  const writer = new BinaryWriter(4096);
  writer.bytes(new TextEncoder().encode(SNAPSHOT_MAGIC));
  writer.u32(SNAPSHOT_VERSION);
  writer.u32(dim || 0);
  writer.string(metric);
  writer.f64(sequence);
  writer.f64(createdAt);
  writer.varint(records.length);
  for (const record of records) {
    writer.string(record.id);
    writer.float32Array(record.vector);
    writer.json(record.metadata || {});
    writer.string(record.text || '');
    writer.f64(record.version || 1);
    writer.f64(record.seq || 0);
    writer.u8(record.deleted ? 1 : 0);
    writer.f64(record.createdAt || createdAt);
    writer.f64(record.updatedAt || createdAt);
  }
  const body = writer.finish();
  const checksum = crc32(body);
  const out = new Uint8Array(body.length + 4);
  out.set(body, 0);
  new DataView(out.buffer).setUint32(body.length, checksum, true);
  return out;
}
export function decodeSnapshot(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  if (data.length < SNAPSHOT_MAGIC.length + 4) throw new VectorError('snapshot too small', 'CORRUPT');
  const body = data.subarray(0, data.length - 4);
  const stored = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(data.length - 4, true);
  const actual = crc32(body);
  if (stored !== actual) throw new VectorError(`snapshot checksum mismatch ${stored} != ${actual}`, 'CHECKSUM');
  const reader = new BinaryReader(body);
  const magic = new TextDecoder().decode(reader.take(SNAPSHOT_MAGIC.length));
  if (magic !== SNAPSHOT_MAGIC) throw new VectorError(`bad snapshot magic: ${magic}`, 'CORRUPT');
  const version = reader.u32();
  if (version !== SNAPSHOT_VERSION) throw new VectorError(`unsupported snapshot version ${version}`, 'VERSION');
  const dim = reader.u32();
  const metric = reader.string();
  const sequence = reader.f64();
  const createdAt = reader.f64();
  const count = reader.varint();
  const records = [];
  for (let i = 0; i < count; i++) {
    records.push({
      id: reader.string(),
      vector: reader.float32Array(),
      metadata: reader.json(),
      text: reader.string(),
      version: reader.f64(),
      seq: reader.f64(),
      deleted: reader.u8() === 1,
      createdAt: reader.f64(),
      updatedAt: reader.f64(),
    });
  }
  return { dim, metric, sequence, createdAt, records, version };
}
export class WriteAheadLog {
  constructor(options = {}) {
    this.entries = [];
    this.sequence = options.startSequence ?? 0;
    this.maxEntries = options.maxEntries ?? Infinity;
    this.checkpointSequence = 0;
    this.corruptTail = 0;
  }
  append(op) {
    const entry = { ...op, seq: ++this.sequence, timestamp: op.timestamp ?? Date.now() };
    entry.checksum = crc32(JSON.stringify({ ...entry, checksum: undefined }));
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) this.entries.splice(0, this.entries.length - this.maxEntries);
    return entry;
  }
  appendUpsert(id, vector, metadata = {}, text = '') {
    return this.append({ type: 'upsert', id, vector: Array.from(vector), metadata, text });
  }
  appendDelete(id) {
    return this.append({ type: 'delete', id });
  }
  appendBatch(ops) {
    return ops.map((op) => this.append(op));
  }
  verifyEntry(entry) {
    const expected = crc32(JSON.stringify({ ...entry, checksum: undefined }));
    return expected === entry.checksum;
  }
  replay(handler, { fromSequence = 0 } = {}) {
    let applied = 0;
    let skipped = 0;
    for (const entry of this.entries) {
      if (entry.seq <= fromSequence) continue;
      if (!this.verifyEntry(entry)) {
        skipped++;
        break;
      }
      handler(entry);
      applied++;
    }
    return { applied, skipped, lastSequence: this.sequence };
  }
  entriesSince(sequence) {
    return this.entries.filter((entry) => entry.seq > sequence);
  }
  checkpoint() {
    this.checkpointSequence = this.sequence;
    return this.checkpointSequence;
  }
  truncate(upToSequence = this.checkpointSequence) {
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => entry.seq > upToSequence);
    return { removed: before - this.entries.length, remaining: this.entries.length };
  }
  serialize() {
    return this.entries.map((entry) => JSON.stringify(entry)).join('\n');
  }
  serializeBytes() {
    return new TextEncoder().encode(this.serialize());
  }
  static parse(text) {
    const wal = new WriteAheadLog();
    const lines = String(text).split('\n').filter((line) => line.trim().length);
    for (const line of lines) {
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        wal.corruptTail++;
        break;
      }
      if (!wal.verifyEntry(entry)) {
        wal.corruptTail++;
        break;
      }
      wal.entries.push(entry);
      wal.sequence = Math.max(wal.sequence, entry.seq || 0);
    }
    return wal;
  }
  static fromBytes(bytes) {
    return WriteAheadLog.parse(new TextDecoder().decode(bytes));
  }
  recover(handler) {
    return this.replay(handler);
  }
  stats() {
    return {
      entries: this.entries.length,
      sequence: this.sequence,
      checkpointSequence: this.checkpointSequence,
      corruptTail: this.corruptTail,
      bytes: this.serializeBytes().length,
      types: this.entries.reduce((acc, entry) => {
        acc[entry.type] = (acc[entry.type] || 0) + 1;
        return acc;
      }, {}),
    };
  }
  clear() {
    this.entries = [];
    return this;
  }
}
export class SnapshotStore {
  constructor() {
    this.snapshots = new Map();
    this.counter = 0;
  }
  save(state, label = null) {
    const id = label || `snapshot-${++this.counter}`;
    const bytes = encodeSnapshot(state);
    this.snapshots.set(id, { id, bytes, createdAt: Date.now(), sequence: state.sequence || 0, records: state.records?.length || 0 });
    return { id, bytes: bytes.length, sequence: state.sequence || 0 };
  }
  load(id) {
    const snapshot = this.snapshots.get(id);
    if (!snapshot) throw new VectorError(`snapshot not found: ${id}`, 'NOT_FOUND');
    return decodeSnapshot(snapshot.bytes);
  }
  latest() {
    const all = [...this.snapshots.values()].sort((a, b) => b.createdAt - a.createdAt);
    return all.length ? this.load(all[0].id) : null;
  }
  list() {
    return [...this.snapshots.values()].map(({ id, bytes, createdAt, sequence, records }) => ({
      id,
      bytes: bytes.length,
      createdAt,
      sequence,
      records,
    }));
  }
  delete(id) {
    return this.snapshots.delete(id);
  }
  prune(keep = 3) {
    const sorted = [...this.snapshots.values()].sort((a, b) => b.createdAt - a.createdAt);
    let removed = 0;
    for (const snapshot of sorted.slice(keep)) {
      this.snapshots.delete(snapshot.id);
      removed++;
    }
    return { removed, remaining: this.snapshots.size };
  }
}
export function compactRecords(records) {
  const latest = new Map();
  for (const record of records) {
    const existing = latest.get(record.id);
    if (!existing || (record.seq || 0) >= (existing.seq || 0)) latest.set(record.id, record);
  }
  const live = [];
  let tombstonesRemoved = 0;
  let superseded = records.length - latest.size;
  for (const record of latest.values()) {
    if (record.deleted) tombstonesRemoved++;
    else live.push(record);
  }
  return { records: live, tombstonesRemoved, superseded, before: records.length, after: live.length };
}
export function mergeWalEntries(entries) {
  const bySequence = new Map();
  for (const entry of entries) {
    if (!bySequence.has(entry.seq)) bySequence.set(entry.seq, entry);
  }
  return [...bySequence.values()].sort((a, b) => a.seq - b.seq);
}
export function walDigest(entries) {
  return crc32(entries.map((entry) => `${entry.seq}:${entry.type}:${entry.id}`).join('|')).toString(16);
}
export async function writeSnapshotFile(path, state) {
  const fs = await import('node:fs/promises');
  const bytes = encodeSnapshot(state);
  await fs.writeFile(path, bytes);
  return { path, bytes: bytes.length };
}
export async function readSnapshotFile(path) {
  const fs = await import('node:fs/promises');
  const bytes = await fs.readFile(path);
  return decodeSnapshot(new Uint8Array(bytes));
}
export async function writeWalFile(path, wal) {
  const fs = await import('node:fs/promises');
  await fs.writeFile(path, wal.serialize(), 'utf8');
  return { path, entries: wal.entries.length };
}
export async function readWalFile(path) {
  const fs = await import('node:fs/promises');
  const text = await fs.readFile(path, 'utf8');
  return WriteAheadLog.parse(text);
}
