import { SnapshotError, WalError } from "./errors.mjs";
import { PropertyGraph } from "./property-graph.mjs";
import { canonicalStringify, cloneValue } from "./values.mjs";
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c;
  }
  return table;
})();
export function crc32(text) {
  const bytes = new TextEncoder().encode(String(text));
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export function checksumHex(text) {
  return crc32(text).toString(16).padStart(8, "0");
}
export const WAL_OPS = Object.freeze([
  "node-created",
  "node-upsert",
  "node-deleted",
  "edge-created",
  "edge-upsert",
  "edge-deleted",
  "tx-begin",
  "tx-commit",
  "tx-rollback",
  "checkpoint",
  "clear",
]);
export class WriteAheadLog {
  constructor(options = {}) {
    this.entries = [];
    this.nextLsn = options.nextLsn ?? 1;
    this.baseLsn = options.baseLsn ?? 0;
  }
  append(op, payload = {}, txId = null) {
    if (!WAL_OPS.includes(op)) {
      throw new WalError(`unknown WAL operation: ${op}`, { op });
    }
    const entry = {
      lsn: this.nextLsn,
      txId,
      op,
      payload: cloneValue(payload),
      at: Date.now(),
    };
    entry.checksum = checksumHex(
      canonicalStringify({
        lsn: entry.lsn,
        txId: entry.txId,
        op: entry.op,
        payload: entry.payload,
      }),
    );
    this.nextLsn += 1;
    this.entries.push(entry);
    return cloneValue(entry);
  }
  verifyEntry(entry) {
    const expected = checksumHex(
      canonicalStringify({
        lsn: entry.lsn,
        txId: entry.txId ?? null,
        op: entry.op,
        payload: entry.payload,
      }),
    );
    return expected === entry.checksum;
  }
  verify() {
    const problems = [];
    let previous = this.baseLsn;
    for (const entry of this.entries) {
      if (!this.verifyEntry(entry)) {
        problems.push(`checksum mismatch at lsn ${entry.lsn}`);
      }
      if (entry.lsn <= previous) {
        problems.push(`lsn not increasing at ${entry.lsn}`);
      }
      previous = entry.lsn;
    }
    return { ok: problems.length === 0, problems };
  }
  entriesAfter(lsn) {
    return this.entries.filter((entry) => entry.lsn > lsn).map(cloneValue);
  }
  entriesForTx(txId) {
    return this.entries.filter((entry) => entry.txId === txId).map(cloneValue);
  }
  committedTxIds() {
    const committed = new Set();
    for (const entry of this.entries) {
      if (entry.op === "tx-commit" && entry.txId !== null) {
        committed.add(entry.txId);
      }
    }
    return committed;
  }
  rolledBackTxIds() {
    const rolled = new Set();
    for (const entry of this.entries) {
      if (entry.op === "tx-rollback" && entry.txId !== null) {
        rolled.add(entry.txId);
      }
    }
    return rolled;
  }
  truncateThrough(lsn) {
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => entry.lsn > lsn);
    this.baseLsn = Math.max(this.baseLsn, lsn);
    return before - this.entries.length;
  }
  clear() {
    const count = this.entries.length;
    this.entries = [];
    return count;
  }
  lastLsn() {
    return this.entries.length > 0
      ? this.entries[this.entries.length - 1].lsn
      : this.baseLsn;
  }
  size() {
    return this.entries.length;
  }
  encode() {
    return this.entries.map((entry) => JSON.stringify(entry)).join("\n");
  }
  encodeWithHeader() {
    const header = JSON.stringify({
      format: "db14-wal",
      version: 2,
      baseLsn: this.baseLsn,
      nextLsn: this.nextLsn,
    });
    const body = this.encode();
    return body ? header + "\n" + body : header;
  }
  static decode(text) {
    const wal = new WriteAheadLog();
    if (!text || text.trim().length === 0) {
      return wal;
    }
    const lines = text.split("\n").filter((line) => line.trim().length > 0);
    let startIndex = 0;
    try {
      const first = JSON.parse(lines[0]);
      if (first.format === "db14-wal") {
        wal.baseLsn = first.baseLsn ?? 0;
        wal.nextLsn = first.nextLsn ?? 1;
        startIndex = 1;
      }
    } catch {
      throw new WalError("corrupt WAL header line");
    }
    for (let i = startIndex; i < lines.length; i += 1) {
      let entry;
      try {
        entry = JSON.parse(lines[i]);
      } catch {
        throw new WalError(`corrupt WAL entry at line ${i + 1}`, { line: i + 1 });
      }
      if (!wal.verifyEntry(entry)) {
        throw new WalError(`WAL checksum mismatch at lsn ${entry.lsn}`, {
          lsn: entry.lsn,
        });
      }
      wal.entries.push(entry);
      wal.nextLsn = Math.max(wal.nextLsn, entry.lsn + 1);
    }
    return wal;
  }
  stats() {
    const byOp = {};
    for (const entry of this.entries) {
      byOp[entry.op] = (byOp[entry.op] ?? 0) + 1;
    }
    return {
      entries: this.entries.length,
      baseLsn: this.baseLsn,
      lastLsn: this.lastLsn(),
      nextLsn: this.nextLsn,
      byOp,
      bytes: this.encode().length,
    };
  }
}
export function applyWalEntry(graph, entry) {
  const payload = entry.payload ?? {};
  switch (entry.op) {
    case "node-created":
    case "node-upsert": {
      const node = payload.node;
      if (!node) {
        return false;
      }
      if (graph.hasNode(node.id)) {
        const existing = graph.getNode(node.id);
        const removeLabels = existing.labels.filter(
          (label) => !node.labels.includes(label),
        );
        if (removeLabels.length > 0) {
          graph.removeLabels(node.id, removeLabels);
        }
        graph.addLabels(node.id, node.labels);
        graph.setNodeProperties(node.id, node.props ?? {}, "replace");
      } else {
        graph.createNode(node.labels ?? [], node.props ?? {}, node.id);
      }
      return true;
    }
    case "node-deleted": {
      const id = payload.node?.id ?? payload.id;
      if (id && graph.hasNode(id)) {
        graph.deleteNode(id, { detach: true });
        return true;
      }
      return false;
    }
    case "edge-created":
    case "edge-upsert": {
      const edge = payload.edge;
      if (!edge) {
        return false;
      }
      if (graph.hasEdge(edge.id)) {
        graph.setEdgeProperties(edge.id, edge.props ?? {}, "replace");
      } else {
        graph.createEdge(edge.from, edge.to, edge.type, edge.props ?? {}, edge.id);
      }
      return true;
    }
    case "edge-deleted": {
      const id = payload.edge?.id ?? payload.id;
      if (id && graph.hasEdge(id)) {
        graph.deleteEdge(id);
        return true;
      }
      return false;
    }
    case "clear":
      graph.clear();
      return true;
    case "tx-begin":
    case "tx-commit":
    case "tx-rollback":
    case "checkpoint":
      return true;
    default:
      throw new WalError(`cannot replay unknown WAL op: ${entry.op}`);
  }
}
export function replayWal(graph, wal, options = {}) {
  const afterLsn = options.afterLsn ?? 0;
  const onlyCommitted = options.onlyCommitted ?? false;
  const committed = wal.committedTxIds();
  const rolledBack = wal.rolledBackTxIds();
  let applied = 0;
  let skipped = 0;
  for (const entry of wal.entries) {
    if (entry.lsn <= afterLsn) {
      skipped += 1;
      continue;
    }
    if (entry.txId !== null && rolledBack.has(entry.txId)) {
      skipped += 1;
      continue;
    }
    if (onlyCommitted && entry.txId !== null && !committed.has(entry.txId)) {
      skipped += 1;
      continue;
    }
    if (applyWalEntry(graph, entry)) {
      applied += 1;
    } else {
      skipped += 1;
    }
  }
  return { applied, skipped, lastLsn: wal.lastLsn() };
}
export function createSnapshot(graph, options = {}) {
  const payload = {
    format: "db14-snapshot",
    version: 2,
    createdAt: Date.now(),
    lsn: options.lsn ?? 0,
    graph: graph.toJSON(),
    indexes: options.indexes ?? null,
    meta: options.meta ?? {},
  };
  payload.checksum = checksumHex(
    canonicalStringify({ ...payload, checksum: undefined }),
  );
  return payload;
}
export function verifySnapshot(snapshot) {
  if (!snapshot || snapshot.format !== "db14-snapshot") {
    return { ok: false, problems: ["not a db14 snapshot"] };
  }
  const expected = checksumHex(
    canonicalStringify({ ...snapshot, checksum: undefined }),
  );
  if (expected !== snapshot.checksum) {
    return { ok: false, problems: ["snapshot checksum mismatch"] };
  }
  return { ok: true, problems: [] };
}
export function restoreSnapshot(snapshot) {
  const check = verifySnapshot(snapshot);
  if (!check.ok) {
    throw new SnapshotError(check.problems.join("; "));
  }
  const graph = PropertyGraph.fromJSON(snapshot.graph);
  return { graph, lsn: snapshot.lsn ?? 0, indexes: snapshot.indexes ?? null, meta: snapshot.meta ?? {} };
}
export function encodeSnapshot(snapshot) {
  return JSON.stringify(snapshot);
}
export function decodeSnapshot(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SnapshotError("snapshot is not valid JSON");
  }
  const check = verifySnapshot(parsed);
  if (!check.ok) {
    throw new SnapshotError(check.problems.join("; "));
  }
  return parsed;
}
export function recover(snapshot, walText) {
  let graph;
  let baseLsn = 0;
  let indexes = null;
  if (snapshot) {
    const restored = restoreSnapshot(
      typeof snapshot === "string" ? decodeSnapshot(snapshot) : snapshot,
    );
    graph = restored.graph;
    baseLsn = restored.lsn;
    indexes = restored.indexes;
  } else {
    graph = new PropertyGraph();
  }
  const wal = walText
    ? typeof walText === "string"
      ? WriteAheadLog.decode(walText)
      : walText
    : new WriteAheadLog();
  const replay = replayWal(graph, wal, { afterLsn: baseLsn });
  return { graph, wal, indexes, replay, baseLsn };
}
export function compactWal(graph, wal, options = {}) {
  const snapshot = createSnapshot(graph, {
    lsn: wal.lastLsn(),
    indexes: options.indexes ?? null,
    meta: options.meta ?? {},
  });
  const removed = wal.truncateThrough(snapshot.lsn);
  wal.append("checkpoint", { lsn: snapshot.lsn, removed });
  return { snapshot, removed };
}
export function diffGraphs(before, after) {
  const beforeNodes = new Map(before.allNodes().map((node) => [node.id, node]));
  const afterNodes = new Map(after.allNodes().map((node) => [node.id, node]));
  const beforeEdges = new Map(before.allEdges().map((edge) => [edge.id, edge]));
  const afterEdges = new Map(after.allEdges().map((edge) => [edge.id, edge]));
  const addedNodes = [];
  const removedNodes = [];
  const changedNodes = [];
  for (const [id, node] of afterNodes) {
    if (!beforeNodes.has(id)) {
      addedNodes.push(node);
    } else if (canonicalStringify(beforeNodes.get(id)) !== canonicalStringify(node)) {
      changedNodes.push(node);
    }
  }
  for (const [id, node] of beforeNodes) {
    if (!afterNodes.has(id)) {
      removedNodes.push(node);
    }
  }
  const addedEdges = [];
  const removedEdges = [];
  const changedEdges = [];
  for (const [id, edge] of afterEdges) {
    if (!beforeEdges.has(id)) {
      addedEdges.push(edge);
    } else if (canonicalStringify(beforeEdges.get(id)) !== canonicalStringify(edge)) {
      changedEdges.push(edge);
    }
  }
  for (const [id, edge] of beforeEdges) {
    if (!afterEdges.has(id)) {
      removedEdges.push(edge);
    }
  }
  return {
    addedNodes,
    removedNodes,
    changedNodes,
    addedEdges,
    removedEdges,
    changedEdges,
    empty:
      addedNodes.length + removedNodes.length + changedNodes.length +
        addedEdges.length + removedEdges.length + changedEdges.length === 0,
  };
}
export function diffToWalEntries(diff) {
  const entries = [];
  for (const node of diff.addedNodes) {
    entries.push({ op: "node-created", payload: { node } });
  }
  for (const node of diff.changedNodes) {
    entries.push({ op: "node-upsert", payload: { node } });
  }
  for (const edge of diff.removedEdges) {
    entries.push({ op: "edge-deleted", payload: { edge } });
  }
  for (const node of diff.removedNodes) {
    entries.push({ op: "node-deleted", payload: { node } });
  }
  for (const edge of diff.addedEdges) {
    entries.push({ op: "edge-created", payload: { edge } });
  }
  for (const edge of diff.changedEdges) {
    entries.push({ op: "edge-upsert", payload: { edge } });
  }
  return entries;
}
