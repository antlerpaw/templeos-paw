import { crc32, deepClone, hashHex, stableStringify } from "./rng.mjs";
export function encodeRecord(kind, payload) {
  const body = stableStringify({ kind, payload });
  return JSON.stringify({ kind, payload, crc: crc32(body), hash: hashHex(body) });
}
export function decodeRecord(text) {
  const record = JSON.parse(text);
  const body = stableStringify({ kind: record.kind, payload: record.payload });
  if (crc32(body) !== record.crc) throw new Error(`record crc mismatch for ${record.kind}`);
  if (hashHex(body) !== record.hash) throw new Error(`record hash mismatch for ${record.kind}`);
  return record;
}
export class MemoryWal {
  constructor() {
    this.segments = [];
    this.current = [];
    this.segmentSize = 64;
    this.sequence = 0;
  }
  append(kind, payload) {
    const record = { sequence: this.sequence++, kind, payload: deepClone(payload), at: this.sequence };
    record.encoded = encodeRecord(kind, { sequence: record.sequence, payload });
    this.current.push(record);
    if (this.current.length >= this.segmentSize) this.rotate();
    return record.sequence;
  }
  rotate() {
    if (!this.current.length) return null;
    const segment = { id: this.segments.length, records: this.current, sealed: true };
    segment.checksum = crc32(segment.records.map((record) => record.encoded).join(""));
    this.segments.push(segment);
    this.current = [];
    return segment.id;
  }
  allRecords() {
    const records = [];
    for (const segment of this.segments) records.push(...segment.records);
    records.push(...this.current);
    return records;
  }
  verify() {
    for (const segment of this.segments) {
      const checksum = crc32(segment.records.map((record) => record.encoded).join(""));
      if (checksum !== segment.checksum) return { ok: false, segment: segment.id, reason: "segment-checksum" };
    }
    for (const record of this.allRecords()) {
      try {
        decodeRecord(record.encoded);
      } catch (error) {
        return { ok: false, sequence: record.sequence, reason: error.message };
      }
    }
    return { ok: true, records: this.allRecords().length, segments: this.segments.length };
  }
  truncateBefore(sequence) {
    let removed = 0;
    this.segments = this.segments.filter((segment) => {
      const keep = segment.records.some((record) => record.sequence >= sequence);
      if (!keep) removed += segment.records.length;
      return keep;
    });
    for (const segment of this.segments) {
      const before = segment.records.length;
      segment.records = segment.records.filter((record) => record.sequence >= sequence);
      removed += before - segment.records.length;
      segment.checksum = crc32(segment.records.map((record) => record.encoded).join(""));
    }
    const beforeCurrent = this.current.length;
    this.current = this.current.filter((record) => record.sequence >= sequence);
    removed += beforeCurrent - this.current.length;
    return removed;
  }
  replay(handler, fromSequence = 0) {
    let replayed = 0;
    for (const record of this.allRecords()) {
      if (record.sequence < fromSequence) continue;
      handler(record.kind, deepClone(record.payload), record.sequence);
      replayed++;
    }
    return replayed;
  }
  sizeBytes() {
    return this.allRecords().reduce((sum, record) => sum + record.encoded.length, 0);
  }
}
export class PersistentNodeState {
  constructor(nodeId) {
    this.nodeId = nodeId;
    this.wal = new MemoryWal();
    this.hardState = { currentTerm: 0, votedFor: null };
    this.snapshotMeta = null;
  }
  saveHardState(currentTerm, votedFor) {
    if (currentTerm < this.hardState.currentTerm) throw new Error("hard state term regression");
    this.hardState = { currentTerm, votedFor };
    return this.wal.append("hard-state", { nodeId: this.nodeId, currentTerm, votedFor });
  }
  saveEntries(entries) {
    let last = null;
    for (const entry of entries) last = this.wal.append("entry", { nodeId: this.nodeId, entry: deepClone(entry) });
    return last;
  }
  saveCommit(commitIndex, lastApplied) {
    return this.wal.append("commit", { nodeId: this.nodeId, commitIndex, lastApplied });
  }
  saveSnapshot(snapshot) {
    this.snapshotMeta = snapshot.summary();
    return this.wal.append("snapshot", { nodeId: this.nodeId, snapshot: snapshot.serialize() });
  }
  recover() {
    const check = this.wal.verify();
    if (!check.ok) throw new Error(`wal corrupt: ${check.reason}`);
    const state = {
      nodeId: this.nodeId,
      currentTerm: 0,
      votedFor: null,
      entries: new Map(),
      commitIndex: 0,
      lastApplied: 0,
      snapshot: null,
    };
    this.wal.replay((kind, payload) => {
      if (kind === "hard-state") {
        state.currentTerm = payload.currentTerm;
        state.votedFor = payload.votedFor;
      } else if (kind === "entry") {
        state.entries.set(payload.entry.index, payload.entry);
      } else if (kind === "commit") {
        state.commitIndex = Math.max(state.commitIndex, payload.commitIndex);
        state.lastApplied = Math.max(state.lastApplied, payload.lastApplied);
      } else if (kind === "snapshot") {
        state.snapshot = payload.snapshot;
      }
    });
    const entries = [...state.entries.values()].sort((a, b) => a.index - b.index);
    return { ...state, entries, records: check.records };
  }
  compactWal(throughIndex) {
    const records = this.wal.allRecords();
    let cutSequence = 0;
    for (const record of records) {
      if (record.kind === "entry" && record.payload.entry.index <= throughIndex) {
        cutSequence = Math.max(cutSequence, record.sequence + 1);
      }
    }
    return this.wal.truncateBefore(cutSequence);
  }
}
export class ClientSessionTable {
  constructor(maxSessions = 1024) {
    this.maxSessions = maxSessions;
    this.sessions = new Map();
  }
  check(clientId, sequence) {
    const session = this.sessions.get(clientId);
    if (!session) return { status: "new" };
    if (sequence < session.lastSequence) return { status: "stale", lastSequence: session.lastSequence };
    if (sequence === session.lastSequence) return { status: "duplicate", result: deepClone(session.lastResult) };
    if (sequence > session.lastSequence + 1) return { status: "gap", expected: session.lastSequence + 1 };
    return { status: "new" };
  }
  record(clientId, sequence, result) {
    const existing = this.sessions.get(clientId);
    if (existing && sequence <= existing.lastSequence) return false;
    this.sessions.delete(clientId);
    this.sessions.set(clientId, { lastSequence: sequence, lastResult: deepClone(result) });
    while (this.sessions.size > this.maxSessions) {
      const oldest = this.sessions.keys().next().value;
      this.sessions.delete(oldest);
    }
    return true;
  }
  serialize() {
    return JSON.stringify([...this.sessions.entries()]);
  }
  static deserialize(text, maxSessions = 1024) {
    const table = new ClientSessionTable(maxSessions);
    for (const [clientId, session] of JSON.parse(text)) table.sessions.set(clientId, session);
    return table;
  }
}
