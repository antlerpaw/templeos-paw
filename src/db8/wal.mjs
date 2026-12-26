import fs from "node:fs";
import { ByteReader, ByteWriter } from "./encoding.mjs";
import { crc32 } from "./crc32.mjs";
export const WAL_RECORD_HEADER = 8;
export const WAL_VERSION = 1;
const MAX_RECORD_BYTES = 64 * 1024 * 1024;
export function encodeBatchPayload(baseSeq, ops) {
  const writer = new ByteWriter();
  writer.byte(WAL_VERSION);
  writer.varint(baseSeq);
  writer.varint(ops.length);
  for (const op of ops) {
    writer.byte(op.type);
    writer.string(op.key);
    writer.string(op.value ?? "");
    writer.varint(op.expireAt ?? 0);
  }
  return writer.finish();
}
export function decodeBatchPayload(payload) {
  const reader = new ByteReader(payload);
  const version = reader.byte();
  if (version !== WAL_VERSION) {
    throw new RangeError(`unsupported WAL payload version ${version}`);
  }
  const baseSeq = reader.varint();
  const count = reader.varint();
  const ops = [];
  for (let i = 0; i < count; i++) {
    const type = reader.byte();
    const key = reader.string();
    const value = reader.string();
    const expireAt = reader.varint();
    ops.push({ type, key, value, expireAt, seq: baseSeq + i });
  }
  if (!reader.exhausted) throw new RangeError("trailing bytes in WAL payload");
  return { baseSeq, ops };
}
export function frameWalRecord(payload) {
  const header = Buffer.alloc(WAL_RECORD_HEADER);
  header.writeUInt32LE(payload.length, 0);
  header.writeUInt32LE(crc32(payload), 4);
  return Buffer.concat([header, payload]);
}
export class WalWriter {
  #fd;
  #path;
  #sync;
  #bytesWritten = 0;
  #recordsWritten = 0;
  #closed = false;
  constructor(path, options = {}) {
    this.#path = path;
    this.#sync = options.sync ?? false;
    this.#fd = fs.openSync(path, options.append ? "a" : "w");
    if (options.append) {
      this.#bytesWritten = fs.fstatSync(this.#fd).size;
    }
  }
  get path() {
    return this.#path;
  }
  get bytesWritten() {
    return this.#bytesWritten;
  }
  get recordsWritten() {
    return this.#recordsWritten;
  }
  appendBatch(baseSeq, ops) {
    if (this.#closed) throw new Error("WAL writer is closed");
    const payload = encodeBatchPayload(baseSeq, ops);
    const record = frameWalRecord(payload);
    let written = 0;
    while (written < record.length) {
      written += fs.writeSync(this.#fd, record, written, record.length - written);
    }
    if (this.#sync) fs.fsyncSync(this.#fd);
    this.#bytesWritten += record.length;
    this.#recordsWritten++;
    return record.length;
  }
  sync() {
    if (!this.#closed) fs.fsyncSync(this.#fd);
  }
  truncate() {
    if (this.#closed) throw new Error("WAL writer is closed");
    fs.ftruncateSync(this.#fd, 0);
    this.#bytesWritten = 0;
    this.#recordsWritten = 0;
  }
  close() {
    if (this.#closed) return;
    if (this.#sync) fs.fsyncSync(this.#fd);
    fs.closeSync(this.#fd);
    this.#closed = true;
  }
}
export function recoverWal(path) {
  const result = {
    batches: [],
    entries: [],
    recordsRead: 0,
    bytesRead: 0,
    bytesTruncated: 0,
    corrupt: false,
    maxSeq: 0,
    stopReason: "eof",
  };
  if (!fs.existsSync(path)) return result;
  const data = fs.readFileSync(path);
  let offset = 0;
  while (offset < data.length) {
    if (data.length - offset < WAL_RECORD_HEADER) {
      result.corrupt = true;
      result.stopReason = "torn-header";
      break;
    }
    const length = data.readUInt32LE(offset);
    const expectedCrc = data.readUInt32LE(offset + 4);
    if (length > MAX_RECORD_BYTES) {
      result.corrupt = true;
      result.stopReason = "implausible-length";
      break;
    }
    if (data.length - offset - WAL_RECORD_HEADER < length) {
      result.corrupt = true;
      result.stopReason = "torn-payload";
      break;
    }
    const payload = data.subarray(
      offset + WAL_RECORD_HEADER,
      offset + WAL_RECORD_HEADER + length,
    );
    if (crc32(payload) !== expectedCrc) {
      result.corrupt = true;
      result.stopReason = "crc-mismatch";
      break;
    }
    let decoded;
    try {
      decoded = decodeBatchPayload(payload);
    } catch {
      result.corrupt = true;
      result.stopReason = "undecodable-payload";
      break;
    }
    result.batches.push(decoded);
    for (const op of decoded.ops) {
      result.entries.push(op);
      result.maxSeq = Math.max(result.maxSeq, op.seq);
    }
    result.recordsRead++;
    offset += WAL_RECORD_HEADER + length;
  }
  result.bytesRead = offset;
  result.bytesTruncated = data.length - offset;
  return result;
}
export function truncateWalToValid(path, validBytes) {
  if (!fs.existsSync(path)) return false;
  const size = fs.statSync(path).size;
  if (size <= validBytes) return false;
  fs.truncateSync(path, validBytes);
  return true;
}
export function inspectWal(path) {
  const recovered = recoverWal(path);
  return {
    path,
    exists: fs.existsSync(path),
    size: fs.existsSync(path) ? fs.statSync(path).size : 0,
    records: recovered.recordsRead,
    entries: recovered.entries.length,
    maxSeq: recovered.maxSeq,
    corrupt: recovered.corrupt,
    stopReason: recovered.stopReason,
    bytesTruncated: recovered.bytesTruncated,
  };
}
