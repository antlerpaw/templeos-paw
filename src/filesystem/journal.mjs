import { crc32 } from "./blockdev.mjs";
import {
  CrashError, assertFs, concatBytes, readMagic, readU32,
  writeMagic, writeU32,
} from "./util.mjs";

export const JOURNAL_MAGIC = "PAWJ";
export const JOURNAL_EMPTY = 0;
export const JOURNAL_WRITING = 1;
export const JOURNAL_COMMITTED = 2;
export const JOURNAL_RECORD_HEADER = 16;

export function journalCapacityRecords(layout) {
  const payloadBytes = (layout.journalBlocks - 1) * layout.blockSize;
  const recordBytes = layout.blockSize + JOURNAL_RECORD_HEADER;
  return Math.floor(payloadBytes / recordBytes);
}
export function encodeJournalHeader(header, blockSize) {
  const out = new Uint8Array(blockSize);
  writeMagic(out, 0, JOURNAL_MAGIC);
  writeU32(out, 4, header.state);
  writeU32(out, 8, header.sequence);
  writeU32(out, 12, header.recordCount);
  writeU32(out, 16, header.payloadBytes);
  writeU32(out, 20, header.payloadCrc);
  writeU32(out, 24, header.labelCode || 0);
  writeU32(out, 28, crc32(out.subarray(0, 28)));
  return out;
}
export function decodeJournalHeader(bytes) {
  if (readMagic(bytes, 0) !== JOURNAL_MAGIC) return null;
  const stored = readU32(bytes, 28);
  const computed = crc32(bytes.subarray(0, 28));
  return {
    state: readU32(bytes, 4),
    sequence: readU32(bytes, 8),
    recordCount: readU32(bytes, 12),
    payloadBytes: readU32(bytes, 16),
    payloadCrc: readU32(bytes, 20),
    labelCode: readU32(bytes, 24),
    checksumValid: stored === computed,
  };
}
export function encodeJournalPayload(records, blockSize) {
  const parts = [];
  for (const record of records) {
    const header = new Uint8Array(JOURNAL_RECORD_HEADER);
    writeU32(header, 0, record.block);
    writeU32(header, 4, blockSize);
    writeU32(header, 8, crc32(record.data));
    writeU32(header, 12, record.kind === "metadata" ? 1 : 0);
    parts.push(header, record.data);
  }
  return concatBytes(parts);
}
export function decodeJournalPayload(payload, recordCount, blockSize) {
  const records = [];
  let offset = 0;
  for (let i = 0; i < recordCount; i++) {
    if (offset + JOURNAL_RECORD_HEADER + blockSize > payload.length) {
      return { records, valid: false, reason: "truncated record" };
    }
    const block = readU32(payload, offset);
    const length = readU32(payload, offset + 4);
    const expectedCrc = readU32(payload, offset + 8);
    const kindCode = readU32(payload, offset + 12);
    if (length !== blockSize) {
      return { records, valid: false, reason: "bad record length" };
    }
    const dataStart = offset + JOURNAL_RECORD_HEADER;
    const data = payload.slice(dataStart, dataStart + blockSize);
    if (crc32(data) !== expectedCrc) {
      return { records, valid: false, reason: `record ${i} crc mismatch` };
    }
    records.push({ block, data, kind: kindCode === 1 ? "metadata" : "data" });
    offset = dataStart + blockSize;
  }
  return { records, valid: true, reason: null };
}
export class Journal {
  constructor(device, layout) {
    this.device = device;
    this.layout = layout;
    this.sequence = 0;
    this.commits = 0;
    this.recoveries = 0;
    this.replayedRecords = 0;
    this.discardedTransactions = 0;
    this.checkpoints = 0;
    this.lastRecovery = null;
  }
  get capacityRecords() {
    return journalCapacityRecords(this.layout);
  }
  readHeader() {
    const block = this.device.readBlock(this.layout.journalStart);
    return decodeJournalHeader(block);
  }
  writeHeader(header) {
    const encoded = encodeJournalHeader(header, this.layout.blockSize);
    this.device.writeBlock(this.layout.journalStart, encoded);
  }
  clear(sequence = this.sequence) {
    this.writeHeader({
      state: JOURNAL_EMPTY,
      sequence,
      recordCount: 0,
      payloadBytes: 0,
      payloadCrc: 0,
      labelCode: 0,
    });
    this.checkpoints++;
  }
  initialize() {
    this.sequence = 0;
    this.clear(0);
    for (let i = 1; i < this.layout.journalBlocks; i++) {
      this.device.writeBlock(
        this.layout.journalStart + i,
        new Uint8Array(this.layout.blockSize));
    }
  }
  readPayload(payloadBytes) {
    const parts = [];
    let remaining = payloadBytes;
    let blockIndex = 1;
    while (remaining > 0) {
      assertFs(blockIndex < this.layout.journalBlocks,
        "EINVAL", "journal payload exceeds journal area");
      const block = this.device.readBlock(this.layout.journalStart + blockIndex);
      const take = Math.min(this.layout.blockSize, remaining);
      parts.push(block.subarray(0, take));
      remaining -= take;
      blockIndex++;
    }
    return concatBytes(parts);
  }
  writePayload(payload, tornBytes = null) {
    const total = tornBytes === null ? payload.length : Math.min(tornBytes, payload.length);
    let offset = 0;
    let blockIndex = 1;
    while (offset < total) {
      const chunk = new Uint8Array(this.layout.blockSize);
      const take = Math.min(this.layout.blockSize, total - offset);
      chunk.set(payload.subarray(offset, offset + take));
      if (tornBytes !== null && offset + take >= total) {
        for (let i = take; i < this.layout.blockSize; i++) chunk[i] = 0xa5;
      }
      this.device.writeBlock(this.layout.journalStart + blockIndex, chunk);
      offset += take;
      blockIndex++;
    }
    if (tornBytes !== null && total === 0) {
      const chunk = new Uint8Array(this.layout.blockSize).fill(0xa5);
      this.device.writeBlock(this.layout.journalStart + 1, chunk);
    }
  }
  inspect() {
    const header = this.readHeader();
    if (!header) {
      return { status: "missing", header: null, records: [], reason: "no journal magic" };
    }
    if (!header.checksumValid) {
      return { status: "torn", header, records: [], reason: "header checksum mismatch" };
    }
    if (header.state === JOURNAL_EMPTY) {
      return { status: "empty", header, records: [], reason: null };
    }
    if (header.state === JOURNAL_WRITING) {
      return {
        status: "torn",
        header,
        records: [],
        reason: "transaction never reached commit record",
      };
    }
    if (header.state !== JOURNAL_COMMITTED) {
      return { status: "torn", header, records: [], reason: "unknown journal state" };
    }
    const maxPayload = (this.layout.journalBlocks - 1) * this.layout.blockSize;
    if (header.payloadBytes > maxPayload) {
      return { status: "torn", header, records: [], reason: "payload too large" };
    }
    const payload = this.readPayload(header.payloadBytes);
    if (crc32(payload) !== header.payloadCrc) {
      return { status: "torn", header, records: [], reason: "payload crc mismatch" };
    }
    const decoded = decodeJournalPayload(
      payload, header.recordCount, this.layout.blockSize);
    if (!decoded.valid) {
      return { status: "torn", header, records: [], reason: decoded.reason };
    }
    return { status: "committed", header, records: decoded.records, reason: null };
  }
  commit(records, options = {}) {
    assertFs(records.length <= this.capacityRecords,
      "ENOSPC", "transaction larger than journal");
    const crashAt = options.crashAt || null;
    this.sequence = (this.sequence + 1) >>> 0;
    const sequence = this.sequence;
    const payload = encodeJournalPayload(records, this.layout.blockSize);
    const payloadCrc = crc32(payload);
    this.writeHeader({
      state: JOURNAL_WRITING,
      sequence,
      recordCount: records.length,
      payloadBytes: payload.length,
      payloadCrc,
      labelCode: options.labelCode || 0,
    });
    if (crashAt === "journal-torn") {
      const tornAt = Math.max(1, Math.floor(payload.length / 3));
      this.writePayload(payload, tornAt);
      throw new CrashError("journal-torn");
    }
    this.writePayload(payload);
    if (crashAt === "before-commit") {
      throw new CrashError("before-commit");
    }
    this.writeHeader({
      state: JOURNAL_COMMITTED,
      sequence,
      recordCount: records.length,
      payloadBytes: payload.length,
      payloadCrc,
      labelCode: options.labelCode || 0,
    });
    if (crashAt === "after-journal") {
      throw new CrashError("after-journal");
    }
    const applyLimit = crashAt === "during-apply"
      ? Math.max(1, Math.floor(records.length / 2))
      : records.length;
    for (let i = 0; i < applyLimit; i++) {
      this.device.writeBlock(records[i].block, records[i].data);
    }
    if (crashAt === "during-apply") {
      throw new CrashError("during-apply");
    }
    if (crashAt === "after-apply") {
      throw new CrashError("after-apply");
    }
    this.clear(sequence);
    this.commits++;
    return { sequence, records: records.length, payloadBytes: payload.length };
  }
  recover() {
    const inspected = this.inspect();
    this.recoveries++;
    if (inspected.status === "committed") {
      for (const record of inspected.records) {
        this.device.writeBlock(record.block, record.data);
      }
      this.replayedRecords += inspected.records.length;
      this.sequence = Math.max(this.sequence, inspected.header.sequence);
      this.clear(inspected.header.sequence);
      this.lastRecovery = {
        status: "replayed",
        sequence: inspected.header.sequence,
        records: inspected.records.length,
        reason: null,
      };
      return this.lastRecovery;
    }
    if (inspected.status === "torn") {
      this.discardedTransactions++;
      const sequence = inspected.header ? inspected.header.sequence : this.sequence;
      this.sequence = Math.max(this.sequence, sequence);
      this.clear(sequence);
      this.lastRecovery = {
        status: "discarded",
        sequence,
        records: 0,
        reason: inspected.reason,
      };
      return this.lastRecovery;
    }
    if (inspected.status === "missing") {
      this.clear(this.sequence);
      this.lastRecovery = {
        status: "initialized",
        sequence: this.sequence,
        records: 0,
        reason: inspected.reason,
      };
      return this.lastRecovery;
    }
    this.sequence = Math.max(this.sequence, inspected.header.sequence);
    this.lastRecovery = {
      status: "clean",
      sequence: inspected.header.sequence,
      records: 0,
      reason: null,
    };
    return this.lastRecovery;
  }
  checkpoint() {
    const inspected = this.inspect();
    if (inspected.status === "committed") return this.recover();
    if (inspected.status === "torn") return this.recover();
    this.clear(this.sequence);
    return { status: "checkpointed", sequence: this.sequence, records: 0 };
  }
  stats() {
    const inspected = this.inspect();
    return {
      capacityRecords: this.capacityRecords,
      journalBlocks: this.layout.journalBlocks,
      sequence: this.sequence,
      commits: this.commits,
      checkpoints: this.checkpoints,
      recoveries: this.recoveries,
      replayedRecords: this.replayedRecords,
      discardedTransactions: this.discardedTransactions,
      state: inspected.status,
      lastRecovery: this.lastRecovery,
    };
  }
}
export const CRASH_POINTS = [
  "journal-torn",
  "before-commit",
  "after-journal",
  "during-apply",
  "after-apply",
];
export function isCrashPoint(value) {
  return CRASH_POINTS.includes(value);
}
