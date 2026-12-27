import { base64ToString, stringToBase64 } from "./codecs.mjs";
import { CorruptionError, ValidationError } from "./errors.mjs";
import { crc32, deepClone, stableStringify } from "./util.mjs";
export class WriteAheadLog {
  constructor() {
    this.entries = [];
    this.nextLsn = 1;
    this.baseLsn = 0;
  }
  append(type, payload) {
    const entry = { lsn: this.nextLsn, type, payload: deepClone(payload), timestamp: Date.now() };
    entry.checksum = crc32(stableStringify({ lsn: entry.lsn, type, payload }));
    this.entries.push(entry);
    this.nextLsn += 1;
    return deepClone(entry);
  }
  verifyEntry(entry) {
    const expected = crc32(stableStringify({ lsn: entry.lsn, type: entry.type, payload: entry.payload }));
    return expected === entry.checksum;
  }
  verify() {
    const corrupted = this.entries.filter((entry) => !this.verifyEntry(entry)).map((entry) => entry.lsn);
    return { valid: corrupted.length === 0, corrupted, entries: this.entries.length };
  }
  read(fromLsn = 0) {
    return this.entries.filter((entry) => entry.lsn > fromLsn).map((entry) => deepClone(entry));
  }
  truncateBefore(lsn) {
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => entry.lsn > lsn);
    this.baseLsn = Math.max(this.baseLsn, lsn);
    return { removed: before - this.entries.length, baseLsn: this.baseLsn };
  }
  serialize() {
    const body = stableStringify({ baseLsn: this.baseLsn, nextLsn: this.nextLsn, entries: this.entries });
    return stringToBase64(JSON.stringify({ checksum: crc32(body), body }));
  }
  static deserialize(text) {
    let parsed;
    try {
      parsed = JSON.parse(base64ToString(text));
    } catch (error) {
      throw new CorruptionError(`cannot decode WAL: ${error.message}`);
    }
    if (crc32(parsed.body) !== parsed.checksum) throw new CorruptionError("WAL checksum mismatch");
    const data = JSON.parse(parsed.body);
    const wal = new WriteAheadLog();
    wal.baseLsn = data.baseLsn;
    wal.nextLsn = data.nextLsn;
    wal.entries = data.entries;
    const verification = wal.verify();
    if (!verification.valid) throw new CorruptionError("WAL entries corrupted", verification);
    return wal;
  }
  get size() {
    return this.entries.length;
  }
  get lastLsn() {
    return this.nextLsn - 1;
  }
}
export function serializeSnapshot(snapshot) {
  const body = stableStringify(snapshot);
  const envelope = { version: 1, createdAt: Date.now(), checksum: crc32(body), body };
  return stringToBase64(JSON.stringify(envelope));
}
export function deserializeSnapshot(text) {
  let envelope;
  try {
    envelope = JSON.parse(base64ToString(text));
  } catch (error) {
    throw new CorruptionError(`cannot decode snapshot: ${error.message}`);
  }
  if (envelope.version !== 1) throw new ValidationError(`unsupported snapshot version ${envelope.version}`);
  if (crc32(envelope.body) !== envelope.checksum) throw new CorruptionError("snapshot checksum mismatch");
  return JSON.parse(envelope.body);
}
export function replayWal(wal, handlers) {
  const verification = wal.verify();
  if (!verification.valid) throw new CorruptionError("cannot replay corrupted WAL", verification);
  const applied = [];
  for (const entry of wal.read(0)) {
    const handler = handlers[entry.type];
    if (!handler) throw new ValidationError(`no WAL handler for ${entry.type}`);
    handler(entry.payload, entry);
    applied.push(entry.lsn);
  }
  return { applied: applied.length, lastLsn: wal.lastLsn };
}
export class SnapshotStore {
  constructor() {
    this.snapshots = new Map();
    this.nextId = 1;
  }
  save(name, snapshot) {
    const id = this.nextId;
    this.nextId += 1;
    const serialized = serializeSnapshot(snapshot);
    this.snapshots.set(name, { id, name, serialized, createdAt: Date.now(), sizeBytes: serialized.length });
    return { id, name, sizeBytes: serialized.length };
  }
  load(name) {
    const entry = this.snapshots.get(name);
    if (!entry) throw new ValidationError(`snapshot not found: ${name}`);
    return deserializeSnapshot(entry.serialized);
  }
  list() {
    return [...this.snapshots.values()].map(({ id, name, createdAt, sizeBytes }) => ({ id, name, createdAt, sizeBytes }));
  }
  delete(name) {
    return this.snapshots.delete(name);
  }
}
