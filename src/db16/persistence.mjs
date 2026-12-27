import { SnapshotCorruptError, SyntaxErrorDb } from './errors.mjs';
import { encodeCommand, RespParser, commandFromResp } from './resp.mjs';
import { ValueType, cloneValue } from './store.mjs';
import { Deque, GeoIndex, HyperLogLog, SortedSet } from './types.mjs';
import { StreamData, formatStreamId, parseStreamId } from './stream.mjs';
import { base64Decode, base64Encode, crc32, utf8Bytes } from './util.mjs';

export const RDB_MAGIC = 'DB16RDB';
export const RDB_VERSION = 2;
export function serializeValue(type, value) {
  switch (type) {
    case ValueType.String:
      return { t: 'string', v: value };
    case ValueType.Hash:
      return { t: 'hash', v: [...value.entries()] };
    case ValueType.List:
      return { t: 'list', v: value.toArray() };
    case ValueType.Set:
      return { t: 'set', v: [...value] };
    case ValueType.ZSet:
      return { t: 'zset', v: [...value.scores.entries()] };
    case ValueType.Hll:
      return { t: 'hll', v: value.serialize(), p: value.precision };
    case ValueType.Geo:
      return {
        t: 'geo',
        v: [...value.members.entries()].map(([member, entry]) => [member, entry.longitude, entry.latitude]),
      };
    case ValueType.Stream:
      return {
        t: 'stream',
        entries: value.entries.map((entry) => [formatStreamId(entry.id), [...entry.fields.entries()]]),
        lastId: formatStreamId(value.lastId),
        maxDeletedId: formatStreamId(value.maxDeletedId),
        entriesAdded: value.entriesAdded,
        groups: [...value.groups.values()].map((group) => ({
          name: group.name,
          lastDeliveredId: formatStreamId(group.lastDeliveredId),
          entriesRead: group.entriesRead,
          consumers: [...group.consumers.values()],
          pending: [...group.pending.entries()],
        })),
      };
    default:
      throw new SyntaxErrorDb(`cannot serialize type ${type}`);
  }
}
export function deserializeValue(record) {
  if (!record || typeof record !== 'object') throw new SnapshotCorruptError('value record is not an object');
  switch (record.t) {
    case 'string':
      return { type: ValueType.String, value: String(record.v) };
    case 'hash':
      return { type: ValueType.Hash, value: new Map(record.v.map(([k, v]) => [String(k), String(v)])) };
    case 'list':
      return { type: ValueType.List, value: new Deque(record.v.map(String)) };
    case 'set':
      return { type: ValueType.Set, value: new Set(record.v.map(String)) };
    case 'zset': {
      const zset = new SortedSet();
      for (const [member, score] of record.v) zset.add(String(member), Number(score));
      return { type: ValueType.ZSet, value: zset };
    }
    case 'hll':
      return { type: ValueType.Hll, value: HyperLogLog.deserialize(record.v, record.p ?? 14) };
    case 'geo': {
      const geo = new GeoIndex();
      for (const [member, longitude, latitude] of record.v) {
        geo.add(String(member), Number(longitude), Number(latitude));
      }
      return { type: ValueType.Geo, value: geo };
    }
    case 'stream': {
      const stream = new StreamData();
      for (const [idText, fields] of record.entries) {
        const id = parseStreamId(idText);
        stream.entries.push({ id, fields: new Map(fields.map(([k, v]) => [String(k), String(v)])) });
      }
      stream.lastId = parseStreamId(record.lastId || '0-0');
      stream.maxDeletedId = parseStreamId(record.maxDeletedId || '0-0');
      stream.entriesAdded = record.entriesAdded ?? stream.entries.length;
      stream.rebuildIndex();
      for (const groupRecord of record.groups || []) {
        const group = stream.createGroup(groupRecord.name, groupRecord.lastDeliveredId);
        group.entriesRead = groupRecord.entriesRead ?? 0;
        for (const consumer of groupRecord.consumers || []) {
          group.consumers.set(consumer.name, { ...consumer });
        }
        for (const [idText, pending] of groupRecord.pending || []) {
          group.pending.set(idText, { ...pending });
        }
      }
      return { type: ValueType.Stream, value: stream };
    }
    default:
      throw new SnapshotCorruptError(`unknown serialized type ${record.t}`);
  }
}
export function dumpEntry(entry) {
  const payload = JSON.stringify({
    v: RDB_VERSION,
    type: entry.type,
    expireAt: entry.expireAt,
    data: serializeValue(entry.type, entry.value),
  });
  const bytes = utf8Bytes(payload);
  const crc = crc32(bytes);
  const framed = new Uint8Array(bytes.length + 4);
  framed.set(bytes, 0);
  new DataView(framed.buffer).setUint32(bytes.length, crc, false);
  return base64Encode(framed);
}
export function restoreDump(text) {
  let framed;
  try {
    framed = base64Decode(String(text));
  } catch {
    throw new SnapshotCorruptError('DUMP payload is not valid base64');
  }
  if (framed.length < 5) throw new SnapshotCorruptError('DUMP payload too short');
  const payloadBytes = framed.subarray(0, framed.length - 4);
  const expectedCrc = new DataView(framed.buffer, framed.byteOffset, framed.byteLength)
    .getUint32(framed.length - 4, false);
  if (crc32(payloadBytes) !== expectedCrc) {
    throw new SnapshotCorruptError('DUMP payload checksum mismatch');
  }
  let parsed;
  try {
    parsed = JSON.parse(new TextDecoder().decode(payloadBytes));
  } catch {
    throw new SnapshotCorruptError('DUMP payload is not valid JSON');
  }
  const { type, value } = deserializeValue(parsed.data);
  return { type, value, expireAt: parsed.expireAt ?? null };
}
export class RdbSnapshot {
  constructor({ createdAt = Date.now(), records = [], aux = {} } = {}) {
    this.createdAt = createdAt;
    this.records = records;
    this.aux = aux;
  }
  static fromStore(store, aux = {}) {
    const records = store.snapshotEntries().map((record) => ({
      db: record.db,
      key: record.key,
      expireAt: record.expireAt,
      data: serializeValue(record.type, record.value),
    }));
    return new RdbSnapshot({
      createdAt: store.now(),
      records,
      aux: { 'db16-ver': '2.0.0', 'redis-ver': '7.2.0-db16', ...aux },
    });
  }
  encode() {
    const body = JSON.stringify({
      magic: RDB_MAGIC,
      version: RDB_VERSION,
      createdAt: this.createdAt,
      aux: this.aux,
      records: this.records,
    });
    const bodyBytes = utf8Bytes(body);
    const crc = crc32(bodyBytes);
    const header = `${RDB_MAGIC}${String(RDB_VERSION).padStart(4, '0')}\n`;
    const footer = `\nCRC32:${crc.toString(16).padStart(8, '0')}`;
    return header + body + footer;
  }
  encodeBase64() {
    return base64Encode(utf8Bytes(this.encode()));
  }
  static decode(text) {
    const raw = String(text);
    const header = `${RDB_MAGIC}${String(RDB_VERSION).padStart(4, '0')}\n`;
    if (!raw.startsWith(RDB_MAGIC)) throw new SnapshotCorruptError('bad magic header');
    const firstNewline = raw.indexOf('\n');
    if (firstNewline === -1) throw new SnapshotCorruptError('missing header terminator');
    const versionText = raw.slice(RDB_MAGIC.length, firstNewline);
    const version = Number(versionText);
    if (version !== RDB_VERSION) throw new SnapshotCorruptError(`unsupported RDB version ${versionText}`);
    void header;
    const footerStart = raw.lastIndexOf('\nCRC32:');
    if (footerStart === -1) throw new SnapshotCorruptError('missing CRC footer');
    const body = raw.slice(firstNewline + 1, footerStart);
    const crcText = raw.slice(footerStart + 7).trim();
    const expected = parseInt(crcText, 16);
    if (crc32(body) !== expected) throw new SnapshotCorruptError('CRC32 checksum mismatch');
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw new SnapshotCorruptError('body is not valid JSON');
    }
    if (parsed.magic !== RDB_MAGIC) throw new SnapshotCorruptError('magic mismatch in body');
    if (!Array.isArray(parsed.records)) throw new SnapshotCorruptError('records missing');
    return new RdbSnapshot({
      createdAt: parsed.createdAt,
      records: parsed.records,
      aux: parsed.aux || {},
    });
  }
  static decodeBase64(text) {
    return RdbSnapshot.decode(new TextDecoder().decode(base64Decode(String(text))));
  }
  applyToStore(store, { flush = true } = {}) {
    const records = this.records.map((record) => {
      const { type, value } = deserializeValue(record.data);
      return {
        db: record.db, key: record.key, type,
        value: cloneValue(type, value), expireAt: record.expireAt,
      };
    });
    return store.restoreEntries(records, { flush });
  }
  stats() {
    const byDb = {};
    const byType = {};
    let withTtl = 0;
    for (const record of this.records) {
      byDb[record.db] = (byDb[record.db] || 0) + 1;
      byType[record.data.t] = (byType[record.data.t] || 0) + 1;
      if (record.expireAt !== null) withTtl += 1;
    }
    return {
      createdAt: this.createdAt,
      totalKeys: this.records.length,
      keysWithTtl: withTtl,
      byDb, byType,
      encodedBytes: utf8Bytes(this.encode()).length,
    };
  }
  diff(other) {
    const mine = new Map(this.records.map((r) => [`${r.db}:${r.key}`, JSON.stringify(r)]));
    const theirs = new Map(other.records.map((r) => [`${r.db}:${r.key}`, JSON.stringify(r)]));
    const added = [];
    const removed = [];
    const changed = [];
    for (const [compound, serialized] of theirs) {
      if (!mine.has(compound)) added.push(compound);
      else if (mine.get(compound) !== serialized) changed.push(compound);
    }
    for (const compound of mine.keys()) {
      if (!theirs.has(compound)) removed.push(compound);
    }
    return { added, removed, changed };
  }
}
export class AofLog {
  constructor({ fsyncPolicy = 'everysec' } = {}) {
    this.fsyncPolicy = fsyncPolicy;
    this.buffer = '';
    this.commandsAppended = 0;
    this.bytesWritten = 0;
    this.lastFsyncAt = Date.now();
    this.rewriteCount = 0;
    this.currentDb = 0;
    this.enabled = true;
  }
  appendCommand(dbIndex, name, args) {
    if (!this.enabled) return 0;
    let chunk = '';
    if (dbIndex !== this.currentDb) {
      chunk += encodeCommand(['SELECT', String(dbIndex)]);
      this.currentDb = dbIndex;
    }
    chunk += encodeCommand([name, ...args.map(String)]);
    this.buffer += chunk;
    this.commandsAppended += 1;
    this.bytesWritten += utf8Bytes(chunk).length;
    if (this.fsyncPolicy === 'always') this.fsync();
    return chunk.length;
  }
  appendRaw(text) {
    this.buffer += String(text);
    this.bytesWritten += utf8Bytes(String(text)).length;
  }
  fsync(now = Date.now()) {
    this.lastFsyncAt = now;
    return this.buffer.length;
  }
  maybeFsync(now = Date.now()) {
    if (this.fsyncPolicy === 'everysec' && now - this.lastFsyncAt >= 1000) {
      return this.fsync(now);
    }
    return 0;
  }
  readAll() {
    return this.buffer;
  }
  parseCommands() {
    const parser = new RespParser();
    const values = parser.feed(this.buffer);
    if (parser.pendingBytes > 0) {
      throw new SnapshotCorruptError('AOF ends with a truncated command');
    }
    return values.map((value) => commandFromResp(value));
  }
  replay(executor) {
    const commands = this.parseCommands();
    let applied = 0;
    let currentDb = 0;
    for (const command of commands) {
      const [name, ...args] = command;
      if (name.toUpperCase() === 'SELECT') {
        currentDb = Number(args[0]) || 0;
        continue;
      }
      executor(currentDb, name, args);
      applied += 1;
    }
    return applied;
  }
  rewriteFromStore(store) {
    const records = store.snapshotEntries();
    const fresh = new AofLog({ fsyncPolicy: this.fsyncPolicy });
    for (const record of records) {
      for (const command of recordToCommands(record)) {
        fresh.appendCommand(record.db, command[0], command.slice(1));
      }
      if (record.expireAt !== null) {
        fresh.appendCommand(record.db, 'PEXPIREAT', [record.key, String(record.expireAt)]);
      }
    }
    this.buffer = fresh.buffer;
    this.currentDb = fresh.currentDb;
    this.rewriteCount += 1;
    return {
      commands: fresh.commandsAppended,
      bytes: utf8Bytes(this.buffer).length,
      keys: records.length,
    };
  }
  truncate() {
    const bytes = utf8Bytes(this.buffer).length;
    this.buffer = '';
    this.currentDb = 0;
    return bytes;
  }
  stats() {
    return {
      enabled: this.enabled,
      fsyncPolicy: this.fsyncPolicy,
      commandsAppended: this.commandsAppended,
      bytesWritten: this.bytesWritten,
      currentSizeBytes: utf8Bytes(this.buffer).length,
      rewriteCount: this.rewriteCount,
      lastFsyncAt: this.lastFsyncAt,
    };
  }
}
export function recordToCommands(record) {
  const { key, type, value } = record;
  switch (type) {
    case ValueType.String:
      return [['SET', key, value]];
    case ValueType.Hash: {
      const args = ['HSET', key];
      for (const [field, fieldValue] of value) { args.push(field); args.push(fieldValue); }
      return value.size > 0 ? [args] : [];
    }
    case ValueType.List:
      return value.length > 0 ? [['RPUSH', key, ...value.toArray()]] : [];
    case ValueType.Set:
      return value.size > 0 ? [['SADD', key, ...value]] : [];
    case ValueType.ZSet: {
      const args = ['ZADD', key];
      for (const entry of value.sortedEntries()) { args.push(String(entry.score)); args.push(entry.member); }
      return value.size > 0 ? [args] : [];
    }
    case ValueType.Hll:
      return [['RESTORE', key, '0', dumpEntry({ type, value, expireAt: null })]];
    case ValueType.Geo: {
      const args = ['GEOADD', key];
      for (const [member, entry] of value.members) {
        args.push(String(entry.longitude)); args.push(String(entry.latitude)); args.push(member);
      }
      return value.size > 0 ? [args] : [];
    }
    case ValueType.Stream: {
      const commands = [];
      for (const entry of value.entries) {
        const args = ['XADD', key, formatStreamId(entry.id)];
        for (const [field, fieldValue] of entry.fields) { args.push(field); args.push(fieldValue); }
        commands.push(args);
      }
      for (const group of value.groups.values()) {
        commands.push(['XGROUP', 'CREATE', key, group.name, formatStreamId(group.lastDeliveredId)]);
      }
      return commands;
    }
    default:
      return [];
  }
}
export class PersistenceManager {
  constructor(store, { aofEnabled = true, fsyncPolicy = 'everysec', savePoints = [[3600, 1], [300, 100], [60, 10000]] } = {}) {
    this.store = store;
    this.aof = new AofLog({ fsyncPolicy });
    this.aof.enabled = aofEnabled;
    this.savePoints = savePoints;
    this.lastSaveAt = store.now();
    this.lastSaveDirty = 0;
    this.lastBgsaveStatus = 'ok';
    this.rdbSaves = 0;
    this.lastSnapshot = null;
    this.forkInProgress = false;
  }
  shouldSave(now = this.store.now()) {
    const dirty = this.store.dirtyCounter - this.lastSaveDirty;
    if (dirty <= 0) return false;
    const elapsedSeconds = (now - this.lastSaveAt) / 1000;
    return this.savePoints.some(([seconds, changes]) => elapsedSeconds >= seconds && dirty >= changes);
  }
  save(aux = {}) {
    const snapshot = RdbSnapshot.fromStore(this.store, aux);
    this.lastSnapshot = snapshot;
    this.lastSaveAt = this.store.now();
    this.lastSaveDirty = this.store.dirtyCounter;
    this.rdbSaves += 1;
    this.lastBgsaveStatus = 'ok';
    return snapshot;
  }
  bgsave(aux = {}) {
    if (this.forkInProgress) throw new SyntaxErrorDb('Background save already in progress');
    this.forkInProgress = true;
    try {
      const snapshot = this.save(aux);
      return { snapshot, status: 'Background saving started' };
    } finally {
      this.forkInProgress = false;
    }
  }
  loadSnapshot(snapshot, options = {}) {
    const restored = snapshot.applyToStore(this.store, options);
    this.lastSaveAt = this.store.now();
    this.lastSaveDirty = this.store.dirtyCounter;
    return restored;
  }
  loadEncoded(text, { base64 = false } = {}) {
    const snapshot = base64 ? RdbSnapshot.decodeBase64(text) : RdbSnapshot.decode(text);
    return this.loadSnapshot(snapshot);
  }
  recordWrite(dbIndex, name, args) {
    return this.aof.appendCommand(dbIndex, name, args);
  }
  rewriteAof() {
    return this.aof.rewriteFromStore(this.store);
  }
  dirtySinceSave() {
    return this.store.dirtyCounter - this.lastSaveDirty;
  }
  stats() {
    return {
      rdbSaves: this.rdbSaves,
      lastSaveAt: this.lastSaveAt,
      lastBgsaveStatus: this.lastBgsaveStatus,
      dirtySinceSave: this.dirtySinceSave(),
      savePoints: this.savePoints.map(([seconds, changes]) => `${seconds} ${changes}`).join(' '),
      aof: this.aof.stats(),
      lastSnapshot: this.lastSnapshot ? this.lastSnapshot.stats() : null,
    };
  }
}
