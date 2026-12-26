import { compareStrings, deepCloneJson, stableStringify, toBytes } from "./bytes.mjs";
import { ChunkStore } from "./chunks.mjs";
import { KeyRing, openBytes, sealBytes } from "./encryption.mjs";
import { LwwMap } from "./lww-map.mjs";
import { MerkleTree, leafHash } from "./merkle.mjs";
import { OrSet } from "./or-set.mjs";
import {
  ConflictLog,
  ConflictStrategy,
  InMemoryTransport,
  MessageType,
  SyncSession,
  computeDelta,
  createMessage,
  estimateDeltaBytes,
  isDeltaEmpty,
  resolveFileConflict,
} from "./protocol.mjs";
import { RgaText } from "./rga.mjs";
import { Snapshot, SnapshotStore, createSnapshot } from "./snapshot.mjs";
import { VectorClock, assertNodeId } from "./vector-clock.mjs";
import { sha256Hex, utf8Decode, utf8Encode } from "./sha256.mjs";
export function normalizePath(path) {
  if (typeof path !== "string" || path.length === 0) {
    throw new TypeError("path must be non-empty string");
  }
  const normalized = path.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\.\//, "");
  if (normalized.startsWith("/") || normalized.split("/").includes("..")) {
    throw new RangeError(`unsafe path ${path}`);
  }
  return normalized;
}
export class BackupReplica {
  constructor(nodeId, options = {}) {
    this.nodeId = assertNodeId(nodeId);
    this.chunkStore = options.chunkStore || new ChunkStore(options);
    this.snapshotStore = options.snapshotStore || new SnapshotStore({ chunkStore: this.chunkStore, now: options.now });
    this.files = new Map();
    this.lww = new LwwMap(nodeId);
    this.orSet = new OrSet(nodeId);
    this.rga = new RgaText(nodeId);
    this.vector = new VectorClock();
    this.lamport = 0;
    this.transport = options.transport || new InMemoryTransport(nodeId);
    this.keyRing = options.keyRing || null;
    this.encryptionKey = options.encryptionKey || null;
    this.conflictLog = new ConflictLog();
    this.conflictStrategy = options.conflictStrategy || ConflictStrategy.LastWriterWins;
    this.now = options.now || (() => Date.now());
    this.seenMessages = new Set();
    this.#attachTransport();
  }
  #tick() {
    this.lamport += 1;
    const seq = this.vector.tick(this.nodeId);
    return { lamport: this.lamport, nodeId: this.nodeId, seq };
  }
  #observeClock(clock) {
    if (clock) {
      this.vector.merge(clock);
    }
  }
  #attachTransport() {
    this.transport.onMessage((message) => this.handleMessage(message));
  }
  connectTo(other) {
    if (other instanceof BackupReplica) {
      this.transport.connect(other.transport);
      return this;
    }
    if (other instanceof InMemoryTransport) {
      this.transport.connect(other);
      return this;
    }
    throw new TypeError("connectTo expects BackupReplica or transport");
  }
  putFile(path, data, options = {}) {
    const normalized = normalizePath(path);
    const bytes = toBytes(data);
    const stored = this.chunkStore.storeFile(bytes, options);
    const stamp = this.#tick();
    const record = {
      path: normalized,
      manifest: stored.manifest,
      stamp,
      clock: this.vector.toJSON(),
      nodeId: this.nodeId,
      modifiedAt: options.modifiedAt ?? this.now(),
      deleted: false,
      metadata: deepCloneJson(options.metadata || {}),
    };
    const previous = this.files.get(normalized);
    if (previous && !previous.deleted) {
      this.chunkStore.releaseManifest(previous.manifest);
    }
    this.files.set(normalized, record);
    this.lww.set(`file:${normalized}`, {
      hash: stored.manifest.hash,
      size: stored.manifest.size,
      manifestId: stored.manifest.id,
    });
    return deepCloneJson(record);
  }
  putTextFile(path, text, options = {}) {
    return this.putFile(path, utf8Encode(text), options);
  }
  getFile(path) {
    const normalized = normalizePath(path);
    const record = this.files.get(normalized);
    if (!record || record.deleted) {
      return undefined;
    }
    return this.chunkStore.readFile(record.manifest);
  }
  getTextFile(path) {
    const data = this.getFile(path);
    return data ? utf8Decode(data) : undefined;
  }
  deleteFile(path) {
    const normalized = normalizePath(path);
    const previous = this.files.get(normalized);
    const stamp = this.#tick();
    if (previous && !previous.deleted) {
      this.chunkStore.releaseManifest(previous.manifest);
    }
    const record = {
      path: normalized,
      manifest: previous ? previous.manifest : { chunks: [], size: 0, hash: sha256Hex(new Uint8Array(0)) },
      stamp,
      clock: this.vector.toJSON(),
      nodeId: this.nodeId,
      modifiedAt: this.now(),
      deleted: true,
      metadata: {},
    };
    this.files.set(normalized, record);
    this.lww.delete(`file:${normalized}`);
    return deepCloneJson(record);
  }
  listFiles() {
    const out = [];
    for (const record of this.files.values()) {
      if (!record.deleted) {
        out.push(record.path);
      }
    }
    return out.sort(compareStrings);
  }
  fileRecord(path) {
    const record = this.files.get(normalizePath(path));
    return record ? deepCloneJson(record) : undefined;
  }
  setMetadata(key, value) {
    const entry = this.lww.set(key, value);
    this.#observeClock(this.lww.vector.toJSON());
    this.lamport = Math.max(this.lamport, this.lww.clock.value);
    return entry;
  }
  getMetadata(key) {
    return this.lww.get(key);
  }
  addTag(tag) {
    const operation = this.orSet.add(tag);
    this.#observeClock(this.orSet.vector.toJSON());
    return operation;
  }
  removeTag(tag) {
    const operation = this.orSet.remove(tag);
    this.#observeClock(this.orSet.vector.toJSON());
    return operation;
  }
  tags() {
    return this.orSet.values();
  }
  editNotes(nextText) {
    const current = this.rga.toString();
    if (current === nextText) {
      return [];
    }
    let prefix = 0;
    while (prefix < current.length && prefix < nextText.length && current[prefix] === nextText[prefix]) {
      prefix++;
    }
    let suffix = 0;
    while (
      suffix < current.length - prefix &&
      suffix < nextText.length - prefix &&
      current[current.length - 1 - suffix] === nextText[nextText.length - 1 - suffix]
    ) {
      suffix++;
    }
    const operations = [];
    const removed = current.slice(prefix, current.length - suffix);
    const inserted = nextText.slice(prefix, nextText.length - suffix);
    if (removed.length > 0) {
      operations.push(...this.rga.delete(prefix, [...removed].length));
    }
    if (inserted.length > 0) {
      operations.push(...this.rga.insert(prefix, inserted));
    }
    this.#observeClock(this.rga.vector.toJSON());
    return operations;
  }
  notes() {
    return this.rga.toString();
  }
  merkleRoot() {
    const leaves = this.listFiles().map((path) => {
      const record = this.files.get(path);
      return leafHash(`${path}:${record.manifest.hash}`);
    });
    return new MerkleTree(leaves).root();
  }
  stateSummary() {
    return {
      nodeId: this.nodeId,
      clock: this.vector.toJSON(),
      lamport: this.lamport,
      files: this.listFiles(),
      fileHashes: Object.fromEntries(this.listFiles().map((path) => [path, this.files.get(path).manifest.hash])),
      merkleRoot: this.merkleRoot(),
      chunkIds: this.chunkStore.ids(),
      snapshotIds: this.snapshotStore.listSnapshots().map((snap) => snap.id),
      lwwClock: this.lww.vector.toJSON(),
      orSetClock: this.orSet.vector.toJSON(),
      rgaClock: this.rga.vector.toJSON(),
      tags: this.tags(),
      notesHash: sha256Hex(utf8Encode(this.notes())),
    };
  }
  createSnapshot(label = "", options = {}) {
    const files = {};
    for (const path of this.listFiles()) {
      files[path] = deepCloneJson(this.files.get(path));
    }
    const latest = this.snapshotStore.latest();
    const snapshot = createSnapshot({
      createdAt: options.createdAt ?? this.now(),
      nodeId: this.nodeId,
      label,
      clock: this.vector.toJSON(),
      files,
      crdt: {
        lww: this.lww.toJSON(),
        orSet: this.orSet.toJSON(),
        rga: this.rga.toJSON(),
      },
      parentId: latest ? latest.id : null,
      tags: options.tags || [],
      pinned: options.pinned || false,
    });
    this.snapshotStore.putSnapshot(snapshot);
    return snapshot;
  }
  restoreSnapshot(snapshotId) {
    const snapshot = this.snapshotStore.getSnapshot(snapshotId);
    if (!snapshot) {
      throw new Error(`unknown snapshot ${snapshotId}`);
    }
    const restored = this.snapshotStore.restoreFiles(snapshotId);
    for (const path of this.listFiles()) {
      if (!snapshot.files[path]) {
        this.deleteFile(path);
      }
    }
    for (const path of Object.keys(restored)) {
      this.putFile(path, restored[path]);
    }
    if (snapshot.crdt && snapshot.crdt.lww) {
      this.lww.merge(snapshot.crdt.lww);
    }
    if (snapshot.crdt && snapshot.crdt.orSet) {
      this.orSet.merge(snapshot.crdt.orSet);
    }
    if (snapshot.crdt && snapshot.crdt.rga) {
      this.rga.merge(snapshot.crdt.rga);
    }
    this.#observeClock(snapshot.clock);
    return { snapshotId, files: Object.keys(restored).sort(compareStrings) };
  }
  applyRetention(policy = {}) {
    return this.snapshotStore.applyRetention(policy);
  }
  encryptState(key = this.encryptionKey) {
    if (!key && !this.keyRing) {
      throw new Error("no encryption key configured");
    }
    const payload = utf8Encode(stableStringify(this.exportState()));
    if (this.keyRing) {
      return this.keyRing.seal(payload, { context: `replica:${this.nodeId}` });
    }
    return sealBytes(key, payload, { context: `replica:${this.nodeId}` });
  }
  decryptState(sealed, key = this.encryptionKey) {
    let payload;
    if (this.keyRing && sealed.keyId) {
      payload = this.keyRing.open(sealed);
    } else if (key) {
      payload = openBytes(key, sealed);
    } else {
      throw new Error("no encryption key configured");
    }
    return JSON.parse(utf8Decode(payload));
  }
  exportState() {
    return {
      type: "backup-replica",
      version: 1,
      nodeId: this.nodeId,
      lamport: this.lamport,
      clock: this.vector.toJSON(),
      files: [...this.files.values()].map((record) => deepCloneJson(record)),
      lww: this.lww.toJSON(),
      orSet: this.orSet.toJSON(),
      rga: this.rga.toJSON(),
      chunkStore: this.chunkStore.toJSON(),
      snapshots: this.snapshotStore.listSnapshots().map((snap) => snap.toJSON()),
      conflicts: this.conflictLog.all(),
    };
  }
  importState(state) {
    if (!state || state.type !== "backup-replica") {
      throw new TypeError("invalid replica state");
    }
    this.chunkStore = ChunkStore.fromJSON(state.chunkStore, { now: this.now });
    this.snapshotStore = new SnapshotStore({ chunkStore: this.chunkStore, now: this.now });
    for (const snap of state.snapshots || []) {
      this.snapshotStore.snapshots.set(snap.id, Snapshot.fromJSON(snap));
    }
    this.files = new Map();
    for (const record of state.files || []) {
      this.files.set(record.path, deepCloneJson(record));
    }
    this.lww = LwwMap.fromJSON(this.nodeId, state.lww);
    this.orSet = OrSet.fromJSON(this.nodeId, state.orSet);
    this.rga = RgaText.fromJSON(this.nodeId, state.rga);
    this.vector = new VectorClock(state.clock || {});
    this.lamport = state.lamport || 0;
    return this.stateSummary();
  }
  mergeReplica(other) {
    const source = other instanceof BackupReplica ? other.exportState() : other;
    const stats = { chunksImported: 0, filesApplied: 0, conflicts: 0 };
    const importResult = this.chunkStore.importChunks(source.chunkStore.chunks || []);
    stats.chunksImported = importResult.imported;
    for (const remoteRecord of source.files || []) {
      const result = this.#mergeFileRecord(remoteRecord);
      if (result.applied) {
        stats.filesApplied++;
      }
      if (result.conflict) {
        stats.conflicts++;
      }
    }
    this.lww.merge(source.lww);
    this.orSet.merge(source.orSet);
    this.rga.merge(source.rga);
    for (const snap of source.snapshots || []) {
      if (!this.snapshotStore.hasSnapshot(snap.id)) {
        try {
          this.snapshotStore.putSnapshot(snap);
        } catch {
          this.snapshotStore.snapshots.set(snap.id, Snapshot.fromJSON(snap));
        }
      }
    }
    this.#observeClock(source.clock);
    this.lamport = Math.max(this.lamport, source.lamport || 0);
    return stats;
  }
  #mergeFileRecord(remoteRecord) {
    const local = this.files.get(remoteRecord.path);
    this.#observeClock(remoteRecord.clock);
    this.lamport = Math.max(this.lamport, remoteRecord.stamp ? remoteRecord.stamp.lamport : 0);
    if (!local) {
      this.files.set(remoteRecord.path, deepCloneJson(remoteRecord));
      if (!remoteRecord.deleted) {
        this.chunkStore.retainManifest(remoteRecord.manifest);
      }
      return { applied: true, conflict: false };
    }
    if (local.manifest.hash === remoteRecord.manifest.hash && local.deleted === remoteRecord.deleted) {
      if ((remoteRecord.stamp?.lamport || 0) > (local.stamp?.lamport || 0)) {
        this.files.set(remoteRecord.path, deepCloneJson(remoteRecord));
      }
      return { applied: false, conflict: false };
    }
    const resolution = resolveFileConflict(local, remoteRecord, this.conflictStrategy);
    if (resolution.conflict) {
      this.conflictLog.record({
        path: remoteRecord.path,
        localHash: local.manifest.hash,
        remoteHash: remoteRecord.manifest.hash,
        action: resolution.action,
        strategy: this.conflictStrategy,
      });
    }
    if (resolution.action === "take-remote") {
      if (!local.deleted) {
        this.chunkStore.releaseManifest(local.manifest);
      }
      this.files.set(remoteRecord.path, deepCloneJson(remoteRecord));
      if (!remoteRecord.deleted) {
        this.chunkStore.retainManifest(remoteRecord.manifest);
      }
      return { applied: true, conflict: resolution.conflict };
    }
    if (resolution.action === "keep-both" && resolution.conflictCopy) {
      const copy = resolution.conflictCopy;
      this.files.set(copy.path, deepCloneJson(copy));
      if (!copy.deleted) {
        this.chunkStore.retainManifest(copy.manifest);
      }
      return { applied: true, conflict: true };
    }
    return { applied: false, conflict: resolution.conflict };
  }
  buildDeltaFor(remoteSummary) {
    const remoteClock = remoteSummary.clock || {};
    const delta = computeDelta(
      {
        clock: this.vector.toJSON(),
        lww: this.lww,
        orSet: this.orSet,
        rga: this.rga,
        chunkIds: this.chunkStore.ids(),
        snapshotIds: this.snapshotStore.listSnapshots().map((snap) => snap.id),
      },
      remoteClock,
      remoteSummary.chunkIds || [],
    );
    delta.files = [];
    const remoteHashes = remoteSummary.fileHashes || {};
    for (const record of this.files.values()) {
      const remoteHash = remoteHashes[record.path];
      if (record.deleted) {
        delta.files.push(deepCloneJson(record));
      } else if (remoteHash !== record.manifest.hash) {
        delta.files.push(deepCloneJson(record));
      }
    }
    delta.chunks = this.chunkStore.exportChunks(delta.chunkIds);
    delta.snapshots = this.snapshotStore
      .listSnapshots()
      .filter((snap) => !(remoteSummary.snapshotIds || []).includes(snap.id))
      .map((snap) => snap.toJSON());
    delta.summary = this.stateSummary();
    return delta;
  }
  applyDelta(delta) {
    const stats = { chunksImported: 0, filesApplied: 0, conflicts: 0, lwwApplied: 0 };
    if (delta.chunks && delta.chunks.length > 0) {
      stats.chunksImported = this.chunkStore.importChunks(delta.chunks).imported;
    }
    for (const entry of delta.lwwEntries || []) {
      const result = this.lww.applyEntry(entry);
      if (result.applied) {
        stats.lwwApplied++;
      }
      if (result.conflict) {
        stats.conflicts++;
      }
    }
    if (delta.orSetDelta) {
      this.orSet.applyDelta(delta.orSetDelta);
    }
    if (delta.rgaOperations && delta.rgaOperations.length > 0) {
      this.rga.applyOperations(delta.rgaOperations);
    }
    for (const record of delta.files || []) {
      const result = this.#mergeFileRecord(record);
      if (result.applied) {
        stats.filesApplied++;
      }
      if (result.conflict) {
        stats.conflicts++;
      }
    }
    for (const snap of delta.snapshots || []) {
      if (!this.snapshotStore.hasSnapshot(snap.id)) {
        try {
          this.snapshotStore.putSnapshot(snap);
        } catch {
          this.snapshotStore.snapshots.set(snap.id, Snapshot.fromJSON(snap));
        }
      }
    }
    if (delta.summary) {
      this.#observeClock(delta.summary.clock);
      this.lamport = Math.max(this.lamport, delta.summary.lamport || 0);
    }
    if (delta.fromClock) {
      this.#observeClock(delta.fromClock);
    }
    return stats;
  }
  syncWith(other) {
    if (!(other instanceof BackupReplica)) {
      throw new TypeError("syncWith expects BackupReplica");
    }
    this.connectTo(other);
    const session = new SyncSession(this.nodeId, other.nodeId);
    session.start(this.now());
    try {
      const hello = createMessage(MessageType.Hello, this.nodeId, other.nodeId, {
        summary: this.stateSummary(),
      }, { clock: this.vector.toJSON() });
      const helloResult = this.transport.send(hello);
      session.transition("exchanging");
      const remoteSummary = other.stateSummary();
      const deltaToRemote = this.buildDeltaFor(remoteSummary);
      const deltaMessage = createMessage(MessageType.Delta, this.nodeId, other.nodeId, {
        delta: deltaToRemote,
      }, { clock: this.vector.toJSON() });
      const deltaResult = this.transport.send(deltaMessage);
      const localSummaryAfterPush = this.stateSummary();
      const deltaToLocal = other.buildDeltaFor(localSummaryAfterPush);
      const backMessage = createMessage(MessageType.Delta, other.nodeId, this.nodeId, {
        delta: deltaToLocal,
      }, { clock: other.vector.toJSON() });
      const backResult = other.transport.send(backMessage);
      session.recordRound({
        bytesSent: estimateDeltaBytes(deltaToRemote),
        bytesReceived: estimateDeltaBytes(deltaToLocal),
        chunksSent: deltaToRemote.chunkIds.length,
        chunksReceived: deltaToLocal.chunkIds.length,
      });
      session.transition("verifying");
      const converged = this.merkleRoot() === other.merkleRoot();
      session.transition("done");
      return {
        session: session.summary(),
        helloDelivered: helloResult.delivered,
        deltaDelivered: deltaResult.delivered,
        backDelivered: backResult.delivered,
        converged,
        localRoot: this.merkleRoot(),
        remoteRoot: other.merkleRoot(),
        emptyDelta: isDeltaEmpty(deltaToRemote) && isDeltaEmpty(deltaToLocal),
      };
    } catch (error) {
      session.fail(error);
      throw error;
    }
  }
  handleMessage(message) {
    if (this.seenMessages.has(message.id)) {
      return createMessage(MessageType.Ack, this.nodeId, message.from, {
        duplicate: true,
        summary: this.stateSummary(),
      }, { inReplyTo: message.id });
    }
    this.seenMessages.add(message.id);
    if (message.type === MessageType.Hello) {
      return createMessage(MessageType.HelloAck, this.nodeId, message.from, {
        summary: this.stateSummary(),
      }, { inReplyTo: message.id, clock: this.vector.toJSON() });
    }
    if (message.type === MessageType.Delta) {
      const stats = this.applyDelta(message.payload.delta);
      return createMessage(MessageType.Ack, this.nodeId, message.from, {
        stats,
        summary: this.stateSummary(),
      }, { inReplyTo: message.id, clock: this.vector.toJSON() });
    }
    if (message.type === MessageType.Want) {
      const wanted = message.payload.chunkIds || [];
      const available = wanted.filter((id) => this.chunkStore.has(id));
      return createMessage(MessageType.Chunks, this.nodeId, message.from, {
        chunks: this.chunkStore.exportChunks(available),
        missing: wanted.filter((id) => !this.chunkStore.has(id)),
      }, { inReplyTo: message.id });
    }
    if (message.type === MessageType.Chunks) {
      const stats = this.chunkStore.importChunks(message.payload.chunks || []);
      return createMessage(MessageType.Ack, this.nodeId, message.from, { stats }, { inReplyTo: message.id });
    }
    if (message.type === MessageType.Ping) {
      return createMessage(MessageType.Pong, this.nodeId, message.from, {
        summary: this.stateSummary(),
      }, { inReplyTo: message.id });
    }
    if (message.type === MessageType.SnapshotRequest) {
      const snap = this.snapshotStore.getSnapshot(message.payload.snapshotId);
      return createMessage(MessageType.SnapshotOffer, this.nodeId, message.from, {
        snapshot: snap ? snap.toJSON() : null,
      }, { inReplyTo: message.id });
    }
    if (message.type === MessageType.Ack || message.type === MessageType.HelloAck || message.type === MessageType.Pong) {
      return null;
    }
    return createMessage(MessageType.Error, this.nodeId, message.from, {
      error: `unsupported message ${message.type}`,
    }, { inReplyTo: message.id });
  }
  requestChunksFrom(other, chunkIds) {
    this.connectTo(other);
    const message = createMessage(MessageType.Want, this.nodeId, other.nodeId, { chunkIds });
    return this.transport.send(message);
  }
  stats() {
    return {
      nodeId: this.nodeId,
      files: this.listFiles().length,
      merkleRoot: this.merkleRoot(),
      clock: this.vector.toJSON(),
      chunks: this.chunkStore.stats(),
      snapshots: this.snapshotStore.stats(),
      conflicts: this.conflictLog.unresolved().length,
      transport: this.transport.stats(),
    };
  }
}
export function createReplicaPair(nodeA = "alice", nodeB = "bob", options = {}) {
  const a = new BackupReplica(nodeA, options);
  const b = new BackupReplica(nodeB, options);
  a.connectTo(b);
  return [a, b];
}
export function syncUntilConverged(a, b, maxRounds = 5) {
  const results = [];
  for (let round = 0; round < maxRounds; round++) {
    const result = a.syncWith(b);
    results.push(result);
    if (result.converged && result.emptyDelta) {
      break;
    }
    if (result.converged && round > 0) {
      break;
    }
  }
  return {
    rounds: results.length,
    converged: a.merkleRoot() === b.merkleRoot(),
    results,
  };
}
