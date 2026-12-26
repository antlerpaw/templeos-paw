import {
  ByteReader,
  ByteWriter,
  CorruptionError,
  DatabaseError,
  crc32,
  deepClone,
  utf8Decode,
  utf8Encode,
} from "./util.mjs";

export const WAL_MAGIC = "PAWWAL02";
export const WAL_RECORD_TYPES = Object.freeze({
  begin: 1,
  mutation: 2,
  commit: 3,
  abort: 4,
  checkpoint: 5,
  ddl: 6,
});
const TYPE_NAMES = new Map(
  Object.entries(WAL_RECORD_TYPES).map(([name, code]) => [code, name]),
);
const RECORD_HEADER_SIZE = 28;

export function encodeWalRecord(record) {
  const typeCode = WAL_RECORD_TYPES[record.type];
  if (typeCode === undefined) {
    throw new DatabaseError(`unknown WAL record type ${record.type}`, "WAL");
  }
  const payload = utf8Encode(JSON.stringify(record.payload ?? null));
  const writer = new ByteWriter(RECORD_HEADER_SIZE + payload.length);
  writer.u32(RECORD_HEADER_SIZE + payload.length);
  writer.u64(record.lsn);
  writer.u64(record.txid ?? 0);
  writer.u8(typeCode);
  writer.u8(0);
  writer.u16(0);
  writer.u32(payload.length);
  writer.bytes(payload);
  const body = writer.finish();
  const checksum = crc32(body);
  const out = new Uint8Array(body.length + 4);
  out.set(body, 0);
  new DataView(out.buffer).setUint32(body.length, checksum, true);
  return out;
}
export function decodeWalRecord(bytes, offset = 0) {
  if (bytes.length - offset < RECORD_HEADER_SIZE + 4) {
    return { status: "torn", reason: "incomplete header", consumed: 0 };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset);
  const totalLength = view.getUint32(0, true);
  if (totalLength < RECORD_HEADER_SIZE || totalLength > 64 * 1024 * 1024) {
    return { status: "corrupt", reason: "implausible record length", consumed: 0 };
  }
  if (bytes.length - offset < totalLength + 4) {
    return { status: "torn", reason: "incomplete record body", consumed: 0 };
  }
  const body = bytes.slice(offset, offset + totalLength);
  const stored = view.getUint32(totalLength, true);
  if (crc32(body) !== stored) {
    return { status: "corrupt", reason: "record checksum mismatch", consumed: 0 };
  }
  const reader = new ByteReader(body);
  reader.u32();
  const lsn = reader.u64();
  const txid = reader.u64();
  const typeCode = reader.u8();
  reader.u8();
  reader.u16();
  const payloadLength = reader.u32();
  if (payloadLength !== totalLength - RECORD_HEADER_SIZE) {
    return { status: "corrupt", reason: "payload length mismatch", consumed: 0 };
  }
  const type = TYPE_NAMES.get(typeCode);
  if (!type) {
    return { status: "corrupt", reason: `unknown type ${typeCode}`, consumed: 0 };
  }
  let payload;
  try {
    payload = JSON.parse(utf8Decode(reader.bytes(payloadLength)));
  } catch {
    return { status: "corrupt", reason: "payload is not JSON", consumed: 0 };
  }
  return {
    status: "ok",
    consumed: totalLength + 4,
    record: { lsn, txid, type, payload },
  };
}

export class WriteAheadLog {
  constructor(options = {}) {
    this.segmentSize = options.segmentSize ?? 1024 * 1024;
    this.nextLsn = options.nextLsn ?? 1;
    this.checkpointLsn = 0;
    this.records = [];
    this.bytes = new Uint8Array(0);
    this.stats = {
      appended: 0,
      bytesAppended: 0,
      checkpoints: 0,
      recoveries: 0,
      tornTails: 0,
      corruptTails: 0,
      truncatedBytes: 0,
    };
    if (options.bytes) {
      this.importBytes(options.bytes);
    }
  }
  get lastLsn() {
    return this.nextLsn - 1;
  }
  get byteLength() {
    return this.bytes.length;
  }
  append(type, payload, txid = 0) {
    const record = {
      lsn: this.nextLsn++,
      txid,
      type,
      payload: deepClone(payload ?? null),
    };
    const encoded = encodeWalRecord(record);
    const grown = new Uint8Array(this.bytes.length + encoded.length);
    grown.set(this.bytes, 0);
    grown.set(encoded, this.bytes.length);
    this.bytes = grown;
    this.records.push(record);
    this.stats.appended++;
    this.stats.bytesAppended += encoded.length;
    return record;
  }
  appendBegin(txid) {
    return this.append("begin", { txid }, txid);
  }
  appendMutation(txid, mutation) {
    return this.append("mutation", mutation, txid);
  }
  appendCommit(txid) {
    return this.append("commit", { txid }, txid);
  }
  appendAbort(txid) {
    return this.append("abort", { txid }, txid);
  }
  appendDdl(statement) {
    return this.append("ddl", statement, 0);
  }
  recordsSince(lsn) {
    return this.records
      .filter((record) => record.lsn > lsn)
      .map((record) => deepClone(record));
  }
  recordsForTx(txid) {
    return this.records.filter((record) => record.txid === txid);
  }
  committedTxids() {
    const committed = new Set();
    const aborted = new Set();
    for (const record of this.records) {
      if (record.type === "commit") {
        committed.add(record.txid);
      }
      if (record.type === "abort") {
        aborted.add(record.txid);
      }
    }
    for (const txid of aborted) {
      committed.delete(txid);
    }
    return committed;
  }
  checkpoint(upToLsn = this.lastLsn) {
    const kept = this.records.filter((record) => record.lsn > upToLsn);
    const removed = this.records.length - kept.length;
    this.records = kept;
    this.checkpointLsn = Math.max(this.checkpointLsn, upToLsn);
    this.rebuildBytes();
    this.stats.checkpoints++;
    return { removed, checkpointLsn: this.checkpointLsn, remaining: kept.length };
  }
  rebuildBytes() {
    const parts = this.records.map((record) => encodeWalRecord(record));
    let total = 0;
    for (const part of parts) {
      total += part.length;
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
      out.set(part, offset);
      offset += part.length;
    }
    this.bytes = out;
  }
  exportBytes() {
    const writer = new ByteWriter(this.bytes.length + 64);
    writer.bytes(utf8Encode(WAL_MAGIC));
    writer.u64(this.nextLsn);
    writer.u64(this.checkpointLsn);
    writer.u32(this.bytes.length);
    writer.bytes(this.bytes);
    const body = writer.finish();
    const out = new Uint8Array(body.length + 4);
    out.set(body, 0);
    new DataView(out.buffer).setUint32(body.length, crc32(body), true);
    return out;
  }
  importBytes(image) {
    const parsed = parseWalImage(image);
    this.nextLsn = parsed.nextLsn;
    this.checkpointLsn = parsed.checkpointLsn;
    this.records = parsed.records;
    this.bytes = parsed.rawRecords;
    if (parsed.tailStatus === "torn") {
      this.stats.tornTails++;
    }
    if (parsed.tailStatus === "corrupt") {
      this.stats.corruptTails++;
    }
    this.stats.truncatedBytes += parsed.truncatedBytes;
    return parsed;
  }
  simulateTornWrite(extraBytes = 7) {
    const record = {
      lsn: this.nextLsn,
      txid: 999999,
      type: "mutation",
      payload: { torn: true, filler: "x".repeat(64) },
    };
    const encoded = encodeWalRecord(record);
    const partial = encoded.slice(0, Math.min(extraBytes, encoded.length - 1));
    const grown = new Uint8Array(this.bytes.length + partial.length);
    grown.set(this.bytes, 0);
    grown.set(partial, this.bytes.length);
    return grown;
  }
  truncateToLsn(lsn) {
    const before = this.records.length;
    this.records = this.records.filter((record) => record.lsn <= lsn);
    this.rebuildBytes();
    this.nextLsn = lsn + 1;
    return before - this.records.length;
  }
  snapshotStats() {
    return {
      ...this.stats,
      records: this.records.length,
      byteLength: this.byteLength,
      lastLsn: this.lastLsn,
      nextLsn: this.nextLsn,
      checkpointLsn: this.checkpointLsn,
      committedTransactions: this.committedTxids().size,
    };
  }
}

export function parseWalImage(image) {
  if (!(image instanceof Uint8Array) || image.length < 32) {
    throw new CorruptionError("WAL image too small");
  }
  const body = image.slice(0, image.length - 4);
  const stored = new DataView(
    image.buffer,
    image.byteOffset + image.length - 4,
    4,
  ).getUint32(0, true);
  if (crc32(body) !== stored) {
    throw new CorruptionError("WAL image checksum mismatch");
  }
  const reader = new ByteReader(body);
  reader.expectMagic(WAL_MAGIC);
  const nextLsn = reader.u64();
  const checkpointLsn = reader.u64();
  const rawLength = reader.u32();
  const raw = reader.bytes(rawLength);
  const scanned = scanWalBytes(raw);
  return {
    nextLsn: Math.max(nextLsn, scanned.lastLsn + 1),
    checkpointLsn,
    records: scanned.records,
    rawRecords: raw.slice(0, scanned.validBytes),
    tailStatus: scanned.tailStatus,
    tailReason: scanned.tailReason,
    truncatedBytes: raw.length - scanned.validBytes,
    lastLsn: scanned.lastLsn,
  };
}
export function scanWalBytes(raw) {
  const records = [];
  let offset = 0;
  let tailStatus = "clean";
  let tailReason = "";
  let lastLsn = 0;
  while (offset < raw.length) {
    const decoded = decodeWalRecord(raw, offset);
    if (decoded.status !== "ok") {
      tailStatus = decoded.status;
      tailReason = decoded.reason;
      break;
    }
    if (decoded.record.lsn <= lastLsn && records.length > 0) {
      tailStatus = "corrupt";
      tailReason = "LSN not increasing";
      break;
    }
    records.push(decoded.record);
    lastLsn = decoded.record.lsn;
    offset += decoded.consumed;
  }
  return { records, validBytes: offset, tailStatus, tailReason, lastLsn };
}
export function recoverFromWal(rawOrImage, apply, options = {}) {
  let records;
  let tailStatus = "clean";
  let truncatedBytes = 0;
  if (options.isImage) {
    const parsed = parseWalImage(rawOrImage);
    records = parsed.records;
    tailStatus = parsed.tailStatus;
    truncatedBytes = parsed.truncatedBytes;
  } else {
    const scanned = scanWalBytes(rawOrImage);
    records = scanned.records;
    tailStatus = scanned.tailStatus;
    truncatedBytes = rawOrImage.length - scanned.validBytes;
  }
  const committed = new Set();
  const aborted = new Set();
  for (const record of records) {
    if (record.type === "commit") {
      committed.add(record.txid);
    }
    if (record.type === "abort") {
      aborted.add(record.txid);
    }
  }
  let applied = 0;
  let skippedUncommitted = 0;
  let skippedAborted = 0;
  let ddlApplied = 0;
  const afterLsn = options.afterLsn ?? 0;
  for (const record of records) {
    if (record.lsn <= afterLsn) {
      continue;
    }
    if (record.type === "ddl") {
      apply(record);
      ddlApplied++;
      applied++;
      continue;
    }
    if (record.type !== "mutation") {
      continue;
    }
    if (record.txid === 0 || committed.has(record.txid)) {
      apply(record);
      applied++;
    } else if (aborted.has(record.txid)) {
      skippedAborted++;
    } else {
      skippedUncommitted++;
    }
  }
  return {
    applied,
    ddlApplied,
    skippedUncommitted,
    skippedAborted,
    tailStatus,
    truncatedBytes,
    recordsScanned: records.length,
    lastLsn: records.length ? records[records.length - 1].lsn : 0,
    committedTransactions: committed.size,
  };
}
export function walNeedsCheckpoint(wal, thresholdBytes) {
  return wal.byteLength >= thresholdBytes;
}
