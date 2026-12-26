import { compareStrings, deepCloneJson, stableStringify } from "./bytes.mjs";
import { VectorClock, assertNodeId } from "./vector-clock.mjs";
import { sha256Hex, utf8Encode } from "./sha256.mjs";
export const PROTOCOL_VERSION = 1;
export const MessageType = Object.freeze({
  Hello: "hello",
  HelloAck: "hello-ack",
  Want: "want",
  Delta: "delta",
  Chunks: "chunks",
  Ack: "ack",
  SnapshotOffer: "snapshot-offer",
  SnapshotRequest: "snapshot-request",
  Ping: "ping",
  Pong: "pong",
  Error: "error",
});
let messageCounter = 0;
export function nextMessageId(nodeId) {
  messageCounter += 1;
  return `${nodeId}-msg-${messageCounter}-${sha256Hex(utf8Encode(`${nodeId}:${messageCounter}:${Date.now()}`)).slice(0, 8)}`;
}
export function createMessage(type, from, to, payload = {}, options = {}) {
  assertNodeId(from);
  if (!Object.values(MessageType).includes(type)) {
    throw new RangeError(`unknown message type ${type}`);
  }
  return {
    protocol: PROTOCOL_VERSION,
    id: options.id || nextMessageId(from),
    type,
    from,
    to: to || null,
    sentAt: options.sentAt ?? Date.now(),
    clock: options.clock || {},
    payload: deepCloneJson(payload),
    inReplyTo: options.inReplyTo || null,
  };
}
export function validateMessage(message) {
  const errors = [];
  if (!message || typeof message !== "object") {
    return { ok: false, errors: ["message must be object"] };
  }
  if (message.protocol !== PROTOCOL_VERSION) {
    errors.push(`unsupported protocol ${message.protocol}`);
  }
  if (!Object.values(MessageType).includes(message.type)) {
    errors.push(`unknown type ${message.type}`);
  }
  if (typeof message.from !== "string" || message.from.length === 0) {
    errors.push("missing from");
  }
  if (typeof message.id !== "string" || message.id.length === 0) {
    errors.push("missing id");
  }
  if (!message.payload || typeof message.payload !== "object") {
    errors.push("payload must be object");
  }
  return { ok: errors.length === 0, errors };
}
export function messageHash(message) {
  return sha256Hex(utf8Encode(stableStringify(message)));
}
export class InMemoryTransport {
  constructor(nodeId) {
    this.nodeId = assertNodeId(nodeId);
    this.peers = new Map();
    this.handlers = [];
    this.inbox = [];
    this.sentLog = [];
    this.receivedLog = [];
    this.dropPredicate = null;
    this.duplicatePredicate = null;
    this.closed = false;
  }
  connect(peer) {
    if (!(peer instanceof InMemoryTransport)) {
      throw new TypeError("peer must be InMemoryTransport");
    }
    this.peers.set(peer.nodeId, peer);
    peer.peers.set(this.nodeId, this);
    return this;
  }
  disconnect(nodeId) {
    const peer = this.peers.get(nodeId);
    if (peer) {
      peer.peers.delete(this.nodeId);
    }
    return this.peers.delete(nodeId);
  }
  peerIds() {
    return [...this.peers.keys()].sort(compareStrings);
  }
  onMessage(handler) {
    if (typeof handler !== "function") {
      throw new TypeError("handler must be function");
    }
    this.handlers.push(handler);
    return () => {
      this.handlers = this.handlers.filter((item) => item !== handler);
    };
  }
  setDropPredicate(predicate) {
    this.dropPredicate = predicate;
    return this;
  }
  setDuplicatePredicate(predicate) {
    this.duplicatePredicate = predicate;
    return this;
  }
  send(message) {
    if (this.closed) {
      throw new Error("transport closed");
    }
    const validation = validateMessage(message);
    if (!validation.ok) {
      throw new Error(`invalid message: ${validation.errors.join(", ")}`);
    }
    if (message.from !== this.nodeId) {
      throw new Error("message from does not match transport node");
    }
    const targetId = message.to;
    if (!targetId) {
      throw new Error("message missing destination");
    }
    const peer = this.peers.get(targetId);
    if (!peer) {
      throw new Error(`no route to peer ${targetId}`);
    }
    if (this.dropPredicate && this.dropPredicate(message)) {
      this.sentLog.push({ message: deepCloneJson(message), delivered: false, reason: "dropped" });
      return { delivered: false, reason: "dropped" };
    }
    this.sentLog.push({ message: deepCloneJson(message), delivered: true });
    const replies = peer.receive(deepCloneJson(message));
    let allReplies = [...replies];
    if (this.duplicatePredicate && this.duplicatePredicate(message)) {
      const duplicateReplies = peer.receive(deepCloneJson(message));
      allReplies = allReplies.concat(duplicateReplies);
    }
    return { delivered: true, replies: allReplies };
  }
  broadcast(type, payload, options = {}) {
    const results = [];
    for (const peerId of this.peerIds()) {
      const message = createMessage(type, this.nodeId, peerId, payload, options);
      results.push({ peerId, result: this.send(message) });
    }
    return results;
  }
  receive(message) {
    const validation = validateMessage(message);
    if (!validation.ok) {
      throw new Error(`invalid incoming message: ${validation.errors.join(", ")}`);
    }
    this.inbox.push(deepCloneJson(message));
    this.receivedLog.push(deepCloneJson(message));
    const replies = [];
    for (const handler of this.handlers) {
      const reply = handler(deepCloneJson(message), this);
      if (Array.isArray(reply)) {
        replies.push(...reply);
      } else if (reply) {
        replies.push(reply);
      }
    }
    const deliveredReplies = [];
    for (const reply of replies) {
      if (reply.to === this.nodeId) {
        deliveredReplies.push(reply);
        continue;
      }
      const result = this.send(reply);
      deliveredReplies.push(reply);
      if (result.replies) {
        deliveredReplies.push(...result.replies);
      }
    }
    return deliveredReplies;
  }
  drainInbox() {
    const out = this.inbox;
    this.inbox = [];
    return out;
  }
  stats() {
    return {
      nodeId: this.nodeId,
      peers: this.peerIds(),
      sent: this.sentLog.length,
      received: this.receivedLog.length,
      inbox: this.inbox.length,
      delivered: this.sentLog.filter((item) => item.delivered).length,
      dropped: this.sentLog.filter((item) => !item.delivered).length,
    };
  }
  close() {
    this.closed = true;
    for (const peerId of this.peerIds()) {
      this.disconnect(peerId);
    }
    return true;
  }
}
export function createTransportPair(nodeA, nodeB) {
  const a = new InMemoryTransport(nodeA);
  const b = new InMemoryTransport(nodeB);
  a.connect(b);
  return [a, b];
}
export class SyncSession {
  constructor(localNodeId, remoteNodeId) {
    this.localNodeId = assertNodeId(localNodeId);
    this.remoteNodeId = assertNodeId(remoteNodeId);
    this.state = "idle";
    this.startedAt = null;
    this.finishedAt = null;
    this.rounds = 0;
    this.bytesSent = 0;
    this.bytesReceived = 0;
    this.chunksSent = 0;
    this.chunksReceived = 0;
    this.conflicts = [];
    this.errors = [];
  }
  start(now = Date.now()) {
    this.state = "handshake";
    this.startedAt = now;
    return this;
  }
  transition(state) {
    const allowed = {
      idle: ["handshake", "failed"],
      handshake: ["exchanging", "failed", "done"],
      exchanging: ["exchanging", "verifying", "failed", "done"],
      verifying: ["done", "failed", "exchanging"],
      done: [],
      failed: ["handshake"],
    };
    if (!allowed[this.state].includes(state)) {
      throw new Error(`invalid sync transition ${this.state} -> ${state}`);
    }
    this.state = state;
    if (state === "done" || state === "failed") {
      this.finishedAt = Date.now();
    }
    return this;
  }
  recordRound(stats = {}) {
    this.rounds++;
    this.bytesSent += stats.bytesSent || 0;
    this.bytesReceived += stats.bytesReceived || 0;
    this.chunksSent += stats.chunksSent || 0;
    this.chunksReceived += stats.chunksReceived || 0;
    if (stats.conflicts) {
      this.conflicts.push(...stats.conflicts);
    }
    return this.summary();
  }
  fail(error) {
    this.errors.push(String(error && error.message ? error.message : error));
    if (this.state !== "done") {
      this.state = "failed";
      this.finishedAt = Date.now();
    }
    return this.summary();
  }
  summary() {
    return {
      localNodeId: this.localNodeId,
      remoteNodeId: this.remoteNodeId,
      state: this.state,
      rounds: this.rounds,
      bytesSent: this.bytesSent,
      bytesReceived: this.bytesReceived,
      chunksSent: this.chunksSent,
      chunksReceived: this.chunksReceived,
      conflicts: deepCloneJson(this.conflicts),
      errors: [...this.errors],
      durationMs: this.startedAt && this.finishedAt ? this.finishedAt - this.startedAt : null,
    };
  }
}
export function computeDelta(localState, remoteClock, remoteChunkIds = []) {
  const remote = remoteClock instanceof VectorClock ? remoteClock : new VectorClock(remoteClock || {});
  const remoteChunks = new Set(remoteChunkIds);
  const delta = {
    fromClock: localState.clock || {},
    baseClock: remote.toJSON(),
    lwwEntries: [],
    orSetDelta: null,
    rgaOperations: [],
    chunkIds: [],
    snapshotIds: [],
  };
  if (localState.lww && typeof localState.lww.deltaSince === "function") {
    delta.lwwEntries = localState.lww.deltaSince(remote);
  }
  if (localState.orSet && typeof localState.orSet.deltaSince === "function") {
    delta.orSetDelta = localState.orSet.deltaSince(remote);
  }
  if (localState.rga && typeof localState.rga.operationsSince === "function") {
    delta.rgaOperations = localState.rga.operationsSince(remote);
  }
  if (localState.chunkIds) {
    delta.chunkIds = localState.chunkIds.filter((id) => !remoteChunks.has(id)).sort(compareStrings);
  }
  if (localState.snapshotIds) {
    delta.snapshotIds = [...localState.snapshotIds];
  }
  delta.hash = sha256Hex(utf8Encode(stableStringify({ ...delta, hash: undefined })));
  return delta;
}
export function isDeltaEmpty(delta) {
  return (
    (delta.lwwEntries || []).length === 0 &&
    (delta.rgaOperations || []).length === 0 &&
    (delta.chunkIds || []).length === 0 &&
    (!delta.orSetDelta || ((delta.orSetDelta.adds || []).length === 0 && (delta.orSetDelta.removes || []).length === 0))
  );
}
export function estimateDeltaBytes(delta) {
  return utf8Encode(stableStringify(delta)).length;
}
export const ConflictStrategy = Object.freeze({
  LastWriterWins: "lww",
  KeepBoth: "keep-both",
  PreferLocal: "prefer-local",
  PreferRemote: "prefer-remote",
  MergeText: "merge-text",
  Manual: "manual",
});
export function resolveFileConflict(localFile, remoteFile, strategy = ConflictStrategy.LastWriterWins) {
  if (!localFile && remoteFile) {
    return { action: "take-remote", file: remoteFile, conflict: false };
  }
  if (localFile && !remoteFile) {
    return { action: "keep-local", file: localFile, conflict: false };
  }
  if (!localFile && !remoteFile) {
    return { action: "none", file: null, conflict: false };
  }
  if (localFile.manifest.hash === remoteFile.manifest.hash) {
    return { action: "identical", file: localFile, conflict: false };
  }
  const localClock = new VectorClock(localFile.clock || {});
  const remoteClock = new VectorClock(remoteFile.clock || {});
  const relation = localClock.compare(remoteClock);
  if (relation === "after") {
    return { action: "keep-local", file: localFile, conflict: false, relation };
  }
  if (relation === "before") {
    return { action: "take-remote", file: remoteFile, conflict: false, relation };
  }
  if (strategy === ConflictStrategy.PreferLocal) {
    return { action: "keep-local", file: localFile, conflict: true, relation, strategy };
  }
  if (strategy === ConflictStrategy.PreferRemote) {
    return { action: "take-remote", file: remoteFile, conflict: true, relation, strategy };
  }
  if (strategy === ConflictStrategy.KeepBoth) {
    const suffix = remoteFile.nodeId || "remote";
    return {
      action: "keep-both",
      file: localFile,
      conflictCopy: { ...remoteFile, path: `${remoteFile.path}.conflict-${suffix}` },
      conflict: true,
      relation,
      strategy,
    };
  }
  if (strategy === ConflictStrategy.Manual) {
    return { action: "manual", file: localFile, remoteFile, conflict: true, relation, strategy };
  }
  const localStamp = localFile.stamp || { lamport: 0, nodeId: localFile.nodeId || "" };
  const remoteStamp = remoteFile.stamp || { lamport: 0, nodeId: remoteFile.nodeId || "" };
  if (localStamp.lamport !== remoteStamp.lamport) {
    const winner = localStamp.lamport > remoteStamp.lamport ? "local" : "remote";
    return {
      action: winner === "local" ? "keep-local" : "take-remote",
      file: winner === "local" ? localFile : remoteFile,
      conflict: true,
      relation,
      strategy,
    };
  }
  const winner = compareStrings(localStamp.nodeId, remoteStamp.nodeId) >= 0 ? "local" : "remote";
  return {
    action: winner === "local" ? "keep-local" : "take-remote",
    file: winner === "local" ? localFile : remoteFile,
    conflict: true,
    relation,
    strategy,
  };
}
export class ConflictLog {
  constructor() {
    this.entries = [];
  }
  record(entry) {
    const record = {
      id: sha256Hex(utf8Encode(stableStringify(entry) + String(this.entries.length))).slice(0, 16),
      at: Date.now(),
      ...deepCloneJson(entry),
      resolved: false,
    };
    this.entries.push(record);
    return record;
  }
  resolve(id, resolution) {
    const entry = this.entries.find((item) => item.id === id);
    if (!entry) {
      throw new Error(`unknown conflict ${id}`);
    }
    entry.resolved = true;
    entry.resolution = resolution;
    entry.resolvedAt = Date.now();
    return entry;
  }
  unresolved() {
    return this.entries.filter((entry) => !entry.resolved);
  }
  all() {
    return deepCloneJson(this.entries);
  }
  clearResolved() {
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => !entry.resolved);
    return before - this.entries.length;
  }
}
