import { Table } from './table.mjs';
import { crc32, textToBytes, bytesToText, frameCompress, frameDecompress, bytesToBase64, base64ToBytes } from './compression.mjs';
export class Wal {
  constructor() {
    this.entries = [];
    this.nextLsn = 1;
  }
  append(op, table, payload) {
    const entry = { lsn: this.nextLsn++, op, table, payload, timestamp: Date.now() };
    entry.crc = crc32(textToBytes(JSON.stringify({ ...entry, crc: undefined })));
    this.entries.push(entry);
    return entry;
  }
  verify(entry) {
    const expected = crc32(textToBytes(JSON.stringify({ ...entry, crc: undefined })));
    return expected === entry.crc;
  }
  since(lsn) {
    return this.entries.filter((e) => e.lsn > lsn);
  }
  truncateBefore(lsn) {
    const before = this.entries.length;
    this.entries = this.entries.filter((e) => e.lsn >= lsn);
    return before - this.entries.length;
  }
  clear() {
    this.entries = [];
  }
  serialize() {
    const lines = this.entries.map((e) => JSON.stringify(e));
    return frameCompress(textToBytes(lines.join('\n')));
  }
  static deserialize(bytes) {
    const wal = new Wal();
    const text = bytesToText(frameDecompress(bytes));
    if (!text) return wal;
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      const entry = JSON.parse(line);
      if (!wal.verify(entry)) throw new Error(`WAL entry ${entry.lsn} CRC mismatch`);
      wal.entries.push(entry);
      wal.nextLsn = Math.max(wal.nextLsn, entry.lsn + 1);
    }
    return wal;
  }
  toBase64() {
    return bytesToBase64(this.serialize());
  }
  static fromBase64(b64) {
    return Wal.deserialize(base64ToBytes(b64));
  }
}
export function snapshotDatabase(db) {
  const data = {
    format: 'db5-snapshot-v1',
    createdAt: Date.now(),
    tables: [...db.tables.values()].map((t) => t.toJSON()),
    walLsn: db.wal.nextLsn - 1,
  };
  const json = JSON.stringify(data);
  const bytes = frameCompress(textToBytes(json));
  return { bytes, base64: bytesToBase64(bytes), tables: data.tables.length, walLsn: data.walLsn, jsonBytes: json.length, compressedBytes: bytes.length };
}
export function restoreSnapshot(db, bytesOrBase64) {
  const bytes = typeof bytesOrBase64 === 'string' ? base64ToBytes(bytesOrBase64) : bytesOrBase64;
  const data = JSON.parse(bytesToText(frameDecompress(bytes)));
  if (data.format !== 'db5-snapshot-v1') throw new Error(`unknown snapshot format ${data.format}`);
  db.tables.clear();
  for (const tableJson of data.tables) {
    const table = Table.fromJSON(tableJson);
    db.tables.set(table.name, table);
  }
  return { tables: data.tables.length, walLsn: data.walLsn };
}
export function replayWal(db, wal, fromLsn = 0) {
  let applied = 0;
  for (const entry of wal.since(fromLsn)) {
    if (!wal.verify(entry)) throw new Error(`WAL CRC mismatch at ${entry.lsn}`);
    switch (entry.op) {
      case 'createTable':
        if (!db.tables.has(entry.table)) db.createTable(entry.table, entry.payload.schema, entry.payload.options ?? {}, { log: false });
        break;
      case 'dropTable':
        db.tables.delete(entry.table);
        break;
      case 'insert':
        db.getTable(entry.table).insertBatch(entry.payload.rows);
        db.getTable(entry.table).flush();
        break;
      case 'deleteWhere':
        db.getTable(entry.table).deleteWhere((row) => entry.payload.ids?.includes(row.id));
        break;
      case 'truncate':
        db.getTable(entry.table).truncate();
        break;
      default:
        throw new Error(`unknown WAL op ${entry.op}`);
    }
    applied++;
  }
  return applied;
}
export function checkpoint(db) {
  const snapshot = snapshotDatabase(db);
  const truncated = db.wal.truncateBefore(db.wal.nextLsn);
  return { ...snapshot, walEntriesTruncated: truncated };
}
