import { crc32 } from "./crc32.mjs";
import { DbError } from "./types.mjs";
export const WAL_TYPES = { BEGIN: 1, INSERT: 2, UPDATE: 3, DELETE: 4, COMMIT: 5, ABORT: 6, DDL: 7, CHECKPOINT: 8, SAVEPOINT: 9, ROLLBACK_TO: 10 };
export const WAL_TYPE_NAMES = Object.fromEntries(Object.entries(WAL_TYPES).map(([k, v]) => [v, k]));
const MAGIC = 0x5057;
const VERSION = 1;
const HEADER = 20;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
export function encodeRecord({ lsn, txnId, type, payload }) {
  const typeCode = typeof type === "string" ? WAL_TYPES[type] : type;
  if (!typeCode) throw new DbError(`unknown WAL type ${type}`);
  const body = encoder.encode(JSON.stringify(payload ?? {}));
  const buf = new Uint8Array(HEADER + body.length);
  const view = new DataView(buf.buffer);
  view.setUint16(0, MAGIC);
  view.setUint8(2, VERSION);
  view.setUint8(3, typeCode);
  view.setUint32(4, lsn >>> 0);
  view.setUint32(8, (txnId || 0) >>> 0);
  view.setUint32(12, body.length);
  view.setUint32(16, 0);
  buf.set(body, HEADER);
  view.setUint32(16, crc32(buf));
  return buf;
}
export function decodeRecordAt(bytes, offset) {
  if (offset + HEADER > bytes.length) return { status: "truncated", offset, remaining: bytes.length - offset };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint16(offset);
  if (magic !== MAGIC) return { status: "corrupt", offset, reason: "bad magic" };
  const version = view.getUint8(offset + 2);
  if (version !== VERSION) return { status: "corrupt", offset, reason: `bad version ${version}` };
  const typeCode = view.getUint8(offset + 3);
  const lsn = view.getUint32(offset + 4);
  const txnId = view.getUint32(offset + 8);
  const len = view.getUint32(offset + 12);
  const storedCrc = view.getUint32(offset + 16);
  if (len > 64 * 1024 * 1024) return { status: "corrupt", offset, reason: "payload too large" };
  if (offset + HEADER + len > bytes.length) return { status: "truncated", offset, lsn, expected: HEADER + len, remaining: bytes.length - offset };
  const slice = bytes.slice(offset, offset + HEADER + len);
  const check = new DataView(slice.buffer);
  check.setUint32(16, 0);
  const actual = crc32(slice);
  if (actual !== storedCrc) return { status: "corrupt", offset, lsn, reason: "crc mismatch", storedCrc, actual };
  let payload;
  try { payload = JSON.parse(decoder.decode(bytes.slice(offset + HEADER, offset + HEADER + len))); }
  catch { return { status: "corrupt", offset, lsn, reason: "bad json payload" }; }
  return { status: "ok", offset, nextOffset: offset + HEADER + len, record: { lsn, txnId, type: WAL_TYPE_NAMES[typeCode] || String(typeCode), typeCode, payload, crc: storedCrc, bytes: HEADER + len } };
}
export function scanWal(bytes) {
  const records = [];
  let offset = 0;
  let error = null;
  while (offset < bytes.length) {
    const r = decodeRecordAt(bytes, offset);
    if (r.status !== "ok") { error = r; break; }
    records.push(r.record);
    offset = r.nextOffset;
  }
  return { records, validBytes: offset, totalBytes: bytes.length, error, clean: error === null };
}
export class WriteAheadLog {
  constructor(opts = {}) {
    this.segmentSize = opts.segmentSize || 65536;
    this.segments = [];
    this.current = [];
    this.currentBytes = 0;
    this.nextLsn = 1;
    this.lastLsn = 0;
    this.flushedLsn = 0;
    this.recordsAppended = 0;
    this.bytesAppended = 0;
    this.rotations = 0;
    this.listeners = new Set();
    this.prevCrc = 0;
  }
  onAppend(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  append(type, txnId, payload) {
    const lsn = this.nextLsn++;
    const chained = { ...payload, prevCrc: this.prevCrc };
    const buf = encodeRecord({ lsn, txnId, type, payload: chained });
    const record = { lsn, txnId: txnId || 0, type, payload: chained, crc: new DataView(buf.buffer).getUint32(16), bytes: buf.length };
    this.prevCrc = record.crc;
    if (this.currentBytes > 0 && this.currentBytes + buf.length > this.segmentSize) this._rotate();
    this.current.push(buf);
    this.currentBytes += buf.length;
    this.lastLsn = lsn;
    this.recordsAppended++;
    this.bytesAppended += buf.length;
    for (const fn of this.listeners) fn(record, buf);
    return record;
  }
  _rotate() {
    this.segments.push(concatBytes(this.current));
    this.current = [];
    this.currentBytes = 0;
    this.rotations++;
  }
  flush() { this.flushedLsn = this.lastLsn; return this.flushedLsn; }
  exportBytes() {
    const parts = [...this.segments];
    if (this.current.length) parts.push(concatBytes(this.current));
    return concatBytes(parts);
  }
  exportBase64() { return bytesToBase64(this.exportBytes()); }
  static fromBytes(bytes) {
    const wal = new WriteAheadLog();
    const scan = scanWal(bytes);
    wal.segments = scan.validBytes ? [bytes.slice(0, scan.validBytes)] : [];
    wal.lastLsn = scan.records.length ? scan.records[scan.records.length - 1].lsn : 0;
    wal.nextLsn = wal.lastLsn + 1;
    wal.prevCrc = scan.records.length ? scan.records[scan.records.length - 1].crc : 0;
    wal.recordsAppended = scan.records.length;
    wal.bytesAppended = scan.validBytes;
    return { wal, scan };
  }
  truncateBefore(lsn) {
    const scan = scanWal(this.exportBytes());
    const keep = scan.records.filter((r) => r.lsn >= lsn);
    this.segments = [];
    this.current = [];
    this.currentBytes = 0;
    for (const r of keep) {
      const buf = encodeRecord(r);
      if (this.currentBytes > 0 && this.currentBytes + buf.length > this.segmentSize) this._rotate();
      this.current.push(buf);
      this.currentBytes += buf.length;
    }
    return { kept: keep.length, dropped: scan.records.length - keep.length };
  }
  recordsSince(lsn) {
    return scanWal(this.exportBytes()).records.filter((r) => r.lsn > lsn);
  }
  stats() {
    return { lastLsn: this.lastLsn, nextLsn: this.nextLsn, flushedLsn: this.flushedLsn, recordsAppended: this.recordsAppended, bytesAppended: this.bytesAppended, segments: this.segments.length + (this.current.length ? 1 : 0), rotations: this.rotations, segmentSize: this.segmentSize, prevCrc: this.prevCrc };
  }
}
export function concatBytes(parts) {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}
export function bytesToBase64(bytes) {
  if (typeof Buffer !== "undefined") return Buffer.from(bytes).toString("base64");
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.slice(i, i + 8192));
  return btoa(s);
}
export function base64ToBytes(b64) {
  if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(b64, "base64"));
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
export function analyzeRecovery(records) {
  const txns = new Map();
  let lastCheckpointLsn = 0;
  let maxTxnId = 0;
  for (const r of records) {
    if (r.txnId > maxTxnId) maxTxnId = r.txnId;
    if (r.type === "CHECKPOINT") lastCheckpointLsn = r.lsn;
    if (!r.txnId) continue;
    if (!txns.has(r.txnId)) txns.set(r.txnId, { txnId: r.txnId, state: "active", ops: [], firstLsn: r.lsn, lastLsn: r.lsn });
    const t = txns.get(r.txnId);
    t.lastLsn = r.lsn;
    if (r.type === "COMMIT") t.state = "committed";
    else if (r.type === "ABORT") t.state = "aborted";
    else if (["INSERT", "UPDATE", "DELETE", "DDL"].includes(r.type)) t.ops.push(r);
  }
  const committed = [...txns.values()].filter((t) => t.state === "committed");
  const aborted = [...txns.values()].filter((t) => t.state === "aborted");
  const loser = [...txns.values()].filter((t) => t.state === "active");
  return { txns, committed, aborted, loser, lastCheckpointLsn, maxTxnId, redoOps: committed.flatMap((t) => t.ops).sort((a, b) => a.lsn - b.lsn), undoOps: loser.flatMap((t) => t.ops).sort((a, b) => b.lsn - a.lsn) };
}
export function verifyChain(records) {
  let prev = 0;
  for (const r of records) {
    if ((r.payload.prevCrc ?? 0) !== prev) return { ok: false, atLsn: r.lsn, expectedPrev: prev, foundPrev: r.payload.prevCrc };
    prev = r.crc;
  }
  return { ok: true, headCrc: prev, count: records.length };
}
