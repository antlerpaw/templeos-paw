import { crc32, encodeVarint, decodeVarint } from "./util.mjs";
import { Deque, SortedSet, StreamLog, HyperLogLog, parseStreamId, formatStreamId } from "./structures.mjs";
import { RespParser, encodeCommand } from "./resp.mjs";
export const RDB_MAGIC = "PAWDB001";
const TYPE_CODES = { string: 0, list: 1, set: 2, zset: 3, hash: 4, stream: 6, hll: 7 };
const CODE_TYPES = { 0: "string", 1: "list", 2: "set", 3: "zset", 4: "hash", 6: "stream", 7: "hll" };
class Writer {
  constructor() { this.chunks = []; this.length = 0; }
  bytes(buf) { this.chunks.push(buf); this.length += buf.length; }
  byte(b) { this.bytes(Buffer.from([b & 0xff])); }
  varint(n) { this.bytes(encodeVarint(n)); }
  int64(n) {
    const b = Buffer.alloc(8);
    b.writeBigInt64LE(BigInt(Math.trunc(n)));
    this.bytes(b);
  }
  double(n) {
    const b = Buffer.alloc(8);
    b.writeDoubleLE(n);
    this.bytes(b);
  }
  str(s) {
    const b = Buffer.from(String(s), "utf8");
    this.varint(b.length);
    this.bytes(b);
  }
  rawStr(s) { this.bytes(Buffer.from(String(s), "utf8")); }
  build() { return Buffer.concat(this.chunks, this.length); }
}
class Reader {
  constructor(buf) { this.buf = buf; this.pos = 0; }
  remaining() { return this.buf.length - this.pos; }
  byte() {
    if (this.pos >= this.buf.length) throw new Error("truncated snapshot");
    return this.buf[this.pos++];
  }
  bytes(n) {
    if (this.pos + n > this.buf.length) throw new Error("truncated snapshot");
    const out = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }
  varint() {
    const { value, next } = decodeVarint(this.buf, this.pos);
    this.pos = next;
    return Number(value);
  }
  int64() {
    const b = this.bytes(8);
    return Number(b.readBigInt64LE(0));
  }
  double() { return this.bytes(8).readDoubleLE(0); }
  str() {
    const len = this.varint();
    return this.bytes(len).toString("utf8");
  }
}
export function serializeSnapshot(keyspace, aux = {}) {
  const w = new Writer();
  w.rawStr(RDB_MAGIC);
  const auxEntries = Object.entries({ "redis-ver": "paw-1.0", "redis-bits": "64", ctime: String(Math.floor(Date.now() / 1000)), ...aux });
  w.byte(0xfa);
  w.varint(auxEntries.length);
  for (const [k, v] of auxEntries) { w.str(k); w.str(v); }
  for (const db of keyspace.dbs) {
    const entries = db.exportEntries();
    if (entries.length === 0) continue;
    w.byte(0xfe);
    w.varint(db.index);
    w.byte(0xfb);
    w.varint(entries.length);
    w.varint(entries.filter((e) => e.expireAt !== null).length);
    for (const entry of entries) {
      if (entry.expireAt !== null) {
        w.byte(0xfc);
        w.int64(entry.expireAt);
      }
      w.byte(TYPE_CODES[entry.type] ?? 0);
      w.str(entry.key);
      writeValue(w, entry.type, entry.value);
    }
  }
  w.byte(0xff);
  const body = w.build();
  const footer = Buffer.alloc(8);
  footer.writeUInt32LE(crc32(body), 0);
  footer.writeUInt32LE(body.length, 4);
  return Buffer.concat([body, footer]);
}
function writeValue(w, type, value) {
  if (type === "string") { w.str(value); return; }
  if (type === "hash") {
    w.varint(value.size);
    for (const [k, v] of value) { w.str(k); w.str(v); }
    return;
  }
  if (type === "list") {
    const arr = value.toArray();
    w.varint(arr.length);
    for (const item of arr) w.str(item);
    return;
  }
  if (type === "set") {
    w.varint(value.size);
    for (const item of value) w.str(item);
    return;
  }
  if (type === "zset") {
    const entries = value.entries();
    w.varint(entries.length);
    for (const [member, score] of entries) { w.str(member); w.double(score); }
    return;
  }
  if (type === "stream") {
    w.varint(value.entries.length);
    for (const entry of value.entries) {
      w.str(formatStreamId(entry.id));
      w.varint(entry.fields.length);
      for (const f of entry.fields) w.str(f);
    }
    w.str(formatStreamId(value.lastId));
    w.varint(value.entriesAdded);
    w.varint(value.groups.size);
    for (const group of value.groups.values()) {
      w.str(group.name);
      w.str(formatStreamId(group.lastDeliveredId));
      w.varint(group.consumers.size);
      for (const consumer of group.consumers.values()) {
        w.str(consumer.name);
        w.int64(consumer.seenTime);
      }
      w.varint(group.pending.size);
      for (const pel of group.pending.values()) {
        w.str(formatStreamId(pel.id));
        w.str(pel.consumer);
        w.int64(pel.deliveryTime);
        w.varint(pel.deliveryCount);
      }
    }
    return;
  }
  if (type === "hll") {
    w.varint(value.p);
    const regs = value.toBuffer();
    w.varint(regs.length);
    w.bytes(regs);
    return;
  }
  w.str(String(value));
}
export function parseSnapshot(buffer) {
  if (!Buffer.isBuffer(buffer)) buffer = Buffer.from(buffer);
  if (buffer.length < RDB_MAGIC.length + 9) throw new Error("snapshot too short");
  const footer = buffer.subarray(buffer.length - 8);
  const expectedCrc = footer.readUInt32LE(0);
  const bodyLength = footer.readUInt32LE(4);
  const body = buffer.subarray(0, buffer.length - 8);
  if (bodyLength !== body.length) throw new Error("snapshot length mismatch");
  if (crc32(body) !== expectedCrc) throw new Error("snapshot checksum mismatch");
  const r = new Reader(body);
  const magic = r.bytes(RDB_MAGIC.length).toString("utf8");
  if (magic !== RDB_MAGIC) throw new Error("bad snapshot magic");
  const aux = {};
  const databases = [];
  let current = null;
  for (;;) {
    const opcode = r.byte();
    if (opcode === 0xff) break;
    if (opcode === 0xfa) {
      const count = r.varint();
      for (let i = 0; i < count; i++) aux[r.str()] = r.str();
      continue;
    }
    if (opcode === 0xfe) {
      const index = r.varint();
      current = { index, entries: [] };
      databases.push(current);
      continue;
    }
    if (opcode === 0xfb) {
      r.varint();
      r.varint();
      continue;
    }
    let expireAt = null;
    let typeCode = opcode;
    if (opcode === 0xfc) {
      expireAt = r.int64();
      typeCode = r.byte();
    } else if (opcode === 0xfd) {
      expireAt = r.varint() * 1000;
      typeCode = r.byte();
    }
    const type = CODE_TYPES[typeCode];
    if (!type) throw new Error(`unknown snapshot type code ${typeCode}`);
    if (!current) {
      current = { index: 0, entries: [] };
      databases.push(current);
    }
    const key = r.str();
    const value = readValue(r, type);
    current.entries.push({ key, type, value, expireAt });
  }
  return { aux, databases };
}
function readValue(r, type) {
  if (type === "string") return r.str();
  if (type === "hash") {
    const n = r.varint();
    const map = new Map();
    for (let i = 0; i < n; i++) map.set(r.str(), r.str());
    return map;
  }
  if (type === "list") {
    const n = r.varint();
    const items = [];
    for (let i = 0; i < n; i++) items.push(r.str());
    return new Deque(items);
  }
  if (type === "set") {
    const n = r.varint();
    const set = new Set();
    for (let i = 0; i < n; i++) set.add(r.str());
    return set;
  }
  if (type === "zset") {
    const n = r.varint();
    const zset = new SortedSet();
    for (let i = 0; i < n; i++) {
      const member = r.str();
      const score = r.double();
      zset.add(score, member);
    }
    return zset;
  }
  if (type === "stream") {
    const stream = new StreamLog();
    const n = r.varint();
    for (let i = 0; i < n; i++) {
      const id = parseStreamId(r.str());
      const fieldCount = r.varint();
      const fields = [];
      for (let j = 0; j < fieldCount; j++) fields.push(r.str());
      stream.entries.push({ id, fields });
    }
    stream.lastId = parseStreamId(r.str());
    stream.entriesAdded = r.varint();
    stream.firstId = stream.entries.length ? stream.entries[0].id : null;
    const groupCount = r.varint();
    for (let i = 0; i < groupCount; i++) {
      const name = r.str();
      const lastId = parseStreamId(r.str());
      stream.createGroup(name, lastId);
      const group = stream.groups.get(name);
      const consumerCount = r.varint();
      for (let j = 0; j < consumerCount; j++) {
        const cname = r.str();
        const seen = r.int64();
        const consumer = group.ensureConsumer(cname);
        consumer.seenTime = seen;
      }
      const pendingCount = r.varint();
      for (let j = 0; j < pendingCount; j++) {
        const id = parseStreamId(r.str());
        const consumerName = r.str();
        const deliveryTime = r.int64();
        const deliveryCount = r.varint();
        const key = formatStreamId(id);
        group.pending.set(key, { id, consumer: consumerName, deliveryTime, deliveryCount });
        group.ensureConsumer(consumerName).pending.add(key);
      }
    }
    return stream;
  }
  if (type === "hll") {
    const p = r.varint();
    const len = r.varint();
    const regs = r.bytes(len);
    return HyperLogLog.fromBuffer(Buffer.from(regs), p);
  }
  return r.str();
}
export function applySnapshot(keyspace, snapshot, options = {}) {
  if (!options.keepExisting) keyspace.flushAll();
  let imported = 0;
  for (const dbData of snapshot.databases) {
    const db = keyspace.db(dbData.index);
    if (!db) continue;
    imported += db.importEntries(dbData.entries);
  }
  return imported;
}
export function dumpEntry(db, key, now = Date.now()) {
  const entry = db.peek(key, now);
  if (!entry) return null;
  const w = new Writer();
  w.rawStr("PAWD");
  w.byte(TYPE_CODES[entry.type] ?? 0);
  writeValue(w, entry.type, entry.value);
  const body = w.build();
  const footer = Buffer.alloc(4);
  footer.writeUInt32LE(crc32(body), 0);
  return Buffer.concat([body, footer]);
}
export function restoreEntry(buffer) {
  if (!Buffer.isBuffer(buffer)) buffer = Buffer.from(String(buffer), "binary");
  if (buffer.length < 10) throw new Error("bad DUMP payload");
  const body = buffer.subarray(0, buffer.length - 4);
  const expected = buffer.readUInt32LE(buffer.length - 4);
  if (crc32(body) !== expected) throw new Error("DUMP checksum mismatch");
  const r = new Reader(body);
  const magic = r.bytes(4).toString("utf8");
  if (magic !== "PAWD") throw new Error("bad DUMP magic");
  const type = CODE_TYPES[r.byte()];
  if (!type) throw new Error("unknown DUMP type");
  const value = readValue(r, type);
  return { type, value };
}
export class AofLog {
  constructor(options = {}) {
    this.enabled = options.enabled ?? true;
    this.fsyncPolicy = options.fsync ?? "everysec";
    this.chunks = [];
    this.bytes = 0;
    this.commands = 0;
    this.lastFsync = Date.now();
    this.rewriteCount = 0;
    this.baseSnapshot = null;
  }
  append(args, dbIndex = null, currentDb = 0) {
    if (!this.enabled) return 0;
    let written = 0;
    if (dbIndex !== null && dbIndex !== currentDb) {
      const select = encodeCommand(["SELECT", String(dbIndex)]);
      this.chunks.push(select);
      this.bytes += select.length;
      written += select.length;
    }
    const encoded = encodeCommand(args.map(String));
    this.chunks.push(encoded);
    this.bytes += encoded.length;
    this.commands++;
    written += encoded.length;
    if (this.fsyncPolicy === "always") this.lastFsync = Date.now();
    return written;
  }
  toBuffer() { return Buffer.concat(this.chunks, this.bytes); }
  truncate() {
    this.chunks = [];
    this.bytes = 0;
    this.commands = 0;
  }
  rewrite(keyspace) {
    const chunks = [];
    let bytes = 0;
    let commands = 0;
    for (const db of keyspace.dbs) {
      const entries = db.exportEntries();
      if (entries.length === 0) continue;
      const select = encodeCommand(["SELECT", String(db.index)]);
      chunks.push(select);
      bytes += select.length;
      for (const entry of entries) {
        for (const cmd of entryToCommands(entry)) {
          const encoded = encodeCommand(cmd);
          chunks.push(encoded);
          bytes += encoded.length;
          commands++;
        }
        if (entry.expireAt !== null) {
          const encoded = encodeCommand(["PEXPIREAT", entry.key, String(entry.expireAt)]);
          chunks.push(encoded);
          bytes += encoded.length;
          commands++;
        }
      }
    }
    this.chunks = chunks;
    this.bytes = bytes;
    this.commands = commands;
    this.rewriteCount++;
    this.lastFsync = Date.now();
    return { bytes, commands };
  }
  static parse(buffer) {
    const parser = new RespParser();
    const commands = parser.push(buffer);
    if (parser.bufferedBytes > 0) throw new Error("truncated AOF");
    return commands.map((cmd) => cmd.map((a) => (a === null ? "" : String(a?.value ?? a))));
  }
  replay(execute) {
    const commands = AofLog.parse(this.toBuffer());
    let applied = 0;
    for (const cmd of commands) {
      execute(cmd);
      applied++;
    }
    return applied;
  }
  info() {
    return {
      enabled: this.enabled,
      fsync: this.fsyncPolicy,
      bytes: this.bytes,
      commands: this.commands,
      rewrites: this.rewriteCount,
      lastFsync: this.lastFsync,
    };
  }
}
export function entryToCommands(entry) {
  const { key, type, value } = entry;
  if (type === "string") return [["SET", key, String(value)]];
  if (type === "hash") {
    const args = ["HSET", key];
    for (const [k, v] of value) args.push(k, v);
    return value.size ? [args] : [];
  }
  if (type === "list") {
    const arr = value.toArray();
    return arr.length ? [["RPUSH", key, ...arr]] : [];
  }
  if (type === "set") return value.size ? [["SADD", key, ...value]] : [];
  if (type === "zset") {
    const args = ["ZADD", key];
    for (const [member, score] of value.entries()) args.push(String(score), member);
    return value.size ? [args] : [];
  }
  if (type === "stream") {
    return value.entries.map((e) => ["XADD", key, formatStreamId(e.id), ...e.fields]);
  }
  if (type === "hll") return [["PFADD", key, "__snapshot__"]];
  return [];
}
export class PersistenceManager {
  constructor(keyspace, options = {}) {
    this.keyspace = keyspace;
    this.aof = new AofLog(options.aof || {});
    this.lastSave = null;
    this.lastSaveDurationMs = 0;
    this.saveCount = 0;
    this.rdbChangesSinceSave = 0;
    this.snapshotBuffer = null;
    this.savePoints = options.savePoints || [{ seconds: 900, changes: 1 }, { seconds: 300, changes: 10 }, { seconds: 60, changes: 10000 }];
    this.dirtyAtLastSave = 0;
  }
  noteWrite() { this.rdbChangesSinceSave++; }
  save(aux = {}) {
    const started = Date.now();
    this.snapshotBuffer = serializeSnapshot(this.keyspace, aux);
    this.lastSave = Date.now();
    this.lastSaveDurationMs = Date.now() - started;
    this.saveCount++;
    this.rdbChangesSinceSave = 0;
    return { bytes: this.snapshotBuffer.length, durationMs: this.lastSaveDurationMs, at: this.lastSave };
  }
  load(buffer) {
    const snapshot = parseSnapshot(buffer);
    const imported = applySnapshot(this.keyspace, snapshot);
    this.snapshotBuffer = Buffer.from(buffer);
    this.rdbChangesSinceSave = 0;
    return { imported, aux: snapshot.aux };
  }
  shouldSave(now = Date.now()) {
    if (this.lastSave === null) return this.rdbChangesSinceSave > 0;
    const elapsed = (now - this.lastSave) / 1000;
    return this.savePoints.some((p) => elapsed >= p.seconds && this.rdbChangesSinceSave >= p.changes);
  }
  maybeSave(now = Date.now()) {
    if (!this.shouldSave(now)) return null;
    return this.save();
  }
  info() {
    return {
      rdbLastSave: this.lastSave,
      rdbSaveCount: this.saveCount,
      rdbChangesSinceSave: this.rdbChangesSinceSave,
      rdbLastDurationMs: this.lastSaveDurationMs,
      rdbSize: this.snapshotBuffer ? this.snapshotBuffer.length : 0,
      aof: this.aof.info(),
    };
  }
}
