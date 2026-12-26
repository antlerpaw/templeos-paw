import { WalError } from "./errors.mjs";
import { checksum, deepClone, stableStringify } from "./util.mjs";
export class WriteAheadLog {
  constructor(options = {}) {
    this.entries = [];
    this.nextSeq = options.startSeq || 1;
    this.baseSeq = options.baseSeq || 0;
  }
  append(op, payload) {
    const entry = {
      seq: this.nextSeq++,
      op,
      payload: deepClone(payload),
      ts: Date.now(),
    };
    entry.checksum = checksum({ seq: entry.seq, op: entry.op, payload: entry.payload });
    this.entries.push(entry);
    return deepClone(entry);
  }
  get length() {
    return this.entries.length;
  }
  lastSeq() {
    if (this.entries.length === 0) {
      return this.baseSeq;
    }
    return this.entries[this.entries.length - 1].seq;
  }
  since(seq) {
    return this.entries.filter((entry) => entry.seq > seq).map((entry) => deepClone(entry));
  }
  verify(entry) {
    const expected = checksum({ seq: entry.seq, op: entry.op, payload: entry.payload });
    return expected === entry.checksum;
  }
  verifyAll() {
    const bad = [];
    let previous = this.baseSeq;
    for (const entry of this.entries) {
      if (!this.verify(entry)) {
        bad.push({ seq: entry.seq, reason: "checksum" });
      }
      if (entry.seq <= previous) {
        bad.push({ seq: entry.seq, reason: "sequence" });
      }
      previous = entry.seq;
    }
    return { ok: bad.length === 0, bad, entries: this.entries.length };
  }
  serialize() {
    const lines = [];
    lines.push(JSON.stringify({ kind: "db3-wal", version: 1, baseSeq: this.baseSeq }));
    for (const entry of this.entries) {
      lines.push(JSON.stringify(entry));
    }
    return lines.join("\n") + "\n";
  }
  static parse(text) {
    if (typeof text !== "string") {
      throw new WalError("WAL input must be a string");
    }
    const lines = text.split("\n").filter((line) => line.trim().length > 0);
    const wal = new WriteAheadLog();
    let start = 0;
    if (lines.length > 0) {
      try {
        const header = JSON.parse(lines[0]);
        if (header.kind === "db3-wal") {
          wal.baseSeq = header.baseSeq || 0;
          wal.nextSeq = wal.baseSeq + 1;
          start = 1;
        }
      } catch {
        throw new WalError("corrupt WAL header", { line: 1 });
      }
    }
    for (let i = start; i < lines.length; i++) {
      let entry;
      try {
        entry = JSON.parse(lines[i]);
      } catch {
        throw new WalError(`corrupt WAL line ${i + 1}`, { line: i + 1 });
      }
      if (typeof entry.seq !== "number" || typeof entry.op !== "string") {
        throw new WalError(`invalid WAL entry at line ${i + 1}`, { line: i + 1 });
      }
      if (!wal.verify(entry)) {
        throw new WalError(`WAL checksum mismatch at seq ${entry.seq}`, { seq: entry.seq });
      }
      wal.entries.push(entry);
      wal.nextSeq = Math.max(wal.nextSeq, entry.seq + 1);
    }
    const check = wal.verifyAll();
    if (!check.ok) {
      throw new WalError("WAL verification failed", check);
    }
    return wal;
  }
  truncateThrough(seq) {
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => entry.seq > seq);
    this.baseSeq = Math.max(this.baseSeq, seq);
    return before - this.entries.length;
  }
  clear() {
    this.baseSeq = this.lastSeq();
    this.entries = [];
  }
}
export function applyWalEntry(store, entry) {
  const payload = entry.payload || {};
  switch (entry.op) {
    case "addNode":
      if (!store.hasNode(payload.id)) {
        store.addNode(payload);
      }
      return true;
    case "updateNode":
      if (store.hasNode(payload.id)) {
        store.updateNode(payload.id, { labels: payload.labels, props: payload.props, replaceProps: true });
      }
      return true;
    case "deleteNode":
      if (store.hasNode(payload.id)) {
        store.deleteNode(payload.id, { detach: true });
      }
      return true;
    case "addEdge":
      if (!store.hasEdge(payload.id)) {
        store.addEdge(payload);
      }
      return true;
    case "updateEdge":
      if (store.hasEdge(payload.id)) {
        store.updateEdge(payload.id, { props: payload.props, replaceProps: true });
      }
      return true;
    case "deleteEdge":
      if (store.hasEdge(payload.id)) {
        store.deleteEdge(payload.id);
      }
      return true;
    case "createIndex":
      if (payload.kind === "property") {
        store.createPropIndex(payload.label, payload.prop);
      } else if (payload.kind === "composite") {
        store.createCompositeIndex(payload.label, payload.props);
      } else if (payload.kind === "fulltext") {
        store.createFulltextIndex(payload.name, payload.label, payload.props);
      }
      return true;
    case "clear":
      store.clear();
      return true;
    case "restore":
      return true;
    case "txCommit":
      return true;
    case "txRollback":
      return true;
    default:
      throw new WalError(`unknown WAL op: ${entry.op}`, { seq: entry.seq });
  }
}
export function replayWal(store, wal) {
  const entries = wal instanceof WriteAheadLog ? wal.entries : WriteAheadLog.parse(String(wal)).entries;
  const wasSuppressed = store.suppressEvents;
  store.suppressEvents = true;
  let applied = 0;
  try {
    for (const entry of entries) {
      applyWalEntry(store, entry);
      applied++;
    }
  } finally {
    store.suppressEvents = wasSuppressed;
  }
  return { applied, lastSeq: entries.length ? entries[entries.length - 1].seq : 0 };
}
export function serializeSnapshot(store) {
  const snapshot = store.snapshot();
  const envelope = {
    kind: "db3-snapshot",
    version: 1,
    createdAt: new Date().toISOString(),
    checksum: checksum(snapshot),
    snapshot,
  };
  return JSON.stringify(envelope);
}
export function parseSnapshot(text) {
  let envelope;
  try {
    envelope = typeof text === "string" ? JSON.parse(text) : text;
  } catch {
    throw new WalError("snapshot is not valid JSON");
  }
  if (envelope.kind === "db3-snapshot") {
    const expected = checksum(envelope.snapshot);
    if (expected !== envelope.checksum) {
      throw new WalError("snapshot checksum mismatch");
    }
    return envelope.snapshot;
  }
  if (envelope.nodes && envelope.edges) {
    return envelope;
  }
  throw new WalError("unrecognized snapshot format");
}
export function restoreSnapshot(store, text) {
  const snapshot = parseSnapshot(text);
  return store.restore(snapshot);
}
export function compactWal(store, wal) {
  const snapshotText = serializeSnapshot(store);
  const removed = wal.truncateThrough(wal.lastSeq());
  return {
    snapshot: snapshotText,
    removedEntries: removed,
    baseSeq: wal.baseSeq,
    fingerprint: checksum(stableStringify(store.snapshot())),
  };
}
