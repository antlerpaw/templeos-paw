export const CHECKPOINT_VERSION = 1;
export function checksum(text) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return ((h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0"));
}
export function serializeCheckpoint(model, metadata = {}) {
  const payload = typeof model?.checkpoint === "function" ? model.checkpoint() : model;
  if (!payload || typeof payload !== "object") throw new TypeError("model does not expose a checkpoint object");
  const envelope = {
    format: "templeos-paw-ml13-checkpoint",
    version: CHECKPOINT_VERSION,
    createdAt: metadata.createdAt ?? new Date().toISOString(),
    metadata,
    payload: sanitizeForJSON(payload),
  };
  const body = JSON.stringify(envelope);
  return JSON.stringify({ ...envelope, checksum: checksum(body) });
}
export function parseCheckpoint(serialized, options = {}) {
  const envelope = typeof serialized === "string" ? JSON.parse(serialized) : serialized;
  if (!envelope || envelope.format !== "templeos-paw-ml13-checkpoint") throw new TypeError("not an ml13 checkpoint");
  if (envelope.version > CHECKPOINT_VERSION && !options.allowFutureVersion) {
    throw new Error(`checkpoint version ${envelope.version} is newer than supported ${CHECKPOINT_VERSION}`);
  }
  if (options.verifyChecksum !== false && envelope.checksum) {
    const { checksum: stored, ...rest } = envelope;
    const computed = checksum(JSON.stringify(rest));
    if (computed !== stored) throw new Error("checkpoint checksum mismatch");
  }
  return envelope;
}
export function deserializeCheckpoint(serialized, registry = {}) {
  const envelope = parseCheckpoint(serialized);
  const payload = migrateCheckpointPayload(envelope.payload, envelope.version);
  const ModelClass = registry[payload.type];
  if (ModelClass && typeof ModelClass.fromCheckpoint === "function") return ModelClass.fromCheckpoint(payload);
  return payload;
}
export function migrateCheckpointPayload(payload, version) {
  const migrated = JSON.parse(JSON.stringify(payload));
  if (version === 0) {
    migrated.version = 1;
    if (migrated.centers && !migrated.clusterCenters) migrated.clusterCenters = migrated.centers;
    if (migrated.params?.nClusters && !migrated.params.k) migrated.params.k = migrated.params.nClusters;
  }
  return migrated;
}
export function sanitizeForJSON(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (Array.isArray(value)) return value.map(sanitizeForJSON);
  if (value instanceof Map) return Object.fromEntries([...value.entries()].map(([key, entry]) => [String(key), sanitizeForJSON(entry)]));
  if (value instanceof Set) return [...value].map(sanitizeForJSON);
  if (typeof value === "object") {
    const result = {};
    for (const [key, entry] of Object.entries(value)) {
      if (typeof entry !== "function") result[key] = sanitizeForJSON(entry);
    }
    return result;
  }
  return value;
}
export class CheckpointStore {
  constructor(options = {}) {
    this.maxCheckpoints = options.maxCheckpoints ?? 20;
    this.entries = new Map();
    this.order = [];
    this.counter = 0;
  }
  save(model, name = null, metadata = {}) {
    this.counter++;
    const id = name ?? `checkpoint-${this.counter}`;
    const serialized = serializeCheckpoint(model, { ...metadata, name: id, sequence: this.counter });
    const envelope = parseCheckpoint(serialized);
    this.entries.set(id, { id, serialized, envelope, sequence: this.counter, metadata });
    this.order = this.order.filter((entry) => entry !== id);
    this.order.push(id);
    while (this.order.length > this.maxCheckpoints) {
      const evicted = this.order.shift();
      this.entries.delete(evicted);
    }
    return id;
  }
  load(id, registry = {}) {
    const entry = this.entries.get(id);
    if (!entry) throw new Error(`unknown checkpoint ${id}`);
    return deserializeCheckpoint(entry.serialized, registry);
  }
  latest(registry = {}) {
    if (this.order.length === 0) return null;
    return this.load(this.order[this.order.length - 1], registry);
  }
  list() {
    return this.order.map((id) => {
      const entry = this.entries.get(id);
      return {
        id,
        sequence: entry.sequence,
        type: entry.envelope.payload.type,
        createdAt: entry.envelope.createdAt,
        checksum: entry.envelope.checksum,
        metadata: entry.metadata,
      };
    });
  }
  remove(id) {
    this.order = this.order.filter((entry) => entry !== id);
    return this.entries.delete(id);
  }
  clear() {
    this.entries.clear();
    this.order = [];
  }
  exportAll() {
    return JSON.stringify(this.order.map((id) => this.entries.get(id).serialized));
  }
  importAll(serializedList) {
    const list = typeof serializedList === "string" ? JSON.parse(serializedList) : serializedList;
    const ids = [];
    for (const serialized of list) {
      const envelope = parseCheckpoint(serialized);
      const id = envelope.metadata?.name ?? `imported-${++this.counter}`;
      this.entries.set(id, { id, serialized, envelope, sequence: ++this.counter, metadata: envelope.metadata ?? {} });
      this.order.push(id);
      ids.push(id);
    }
    return ids;
  }
  diff(firstId, secondId) {
    const first = this.entries.get(firstId)?.envelope.payload;
    const second = this.entries.get(secondId)?.envelope.payload;
    if (!first || !second) throw new Error("both checkpoints must exist");
    return diffObjects(first, second);
  }
}
export function diffObjects(first, second, path = "") {
  const differences = [];
  const keys = new Set([...Object.keys(first ?? {}), ...Object.keys(second ?? {})]);
  for (const key of keys) {
    const currentPath = path ? `${path}.${key}` : key;
    const a = first?.[key];
    const b = second?.[key];
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
      differences.push(...diffObjects(a, b, currentPath));
    } else differences.push({ path: currentPath, before: a, after: b });
  }
  return differences;
}
export class TrainingSnapshot {
  constructor(options = {}) {
    this.name = options.name ?? "snapshot";
    this.createdAt = options.createdAt ?? new Date().toISOString();
    this.state = options.state ?? {};
    this.metrics = options.metrics ?? {};
    this.rngState = options.rngState ?? null;
    this.iteration = options.iteration ?? 0;
  }
  static capture(model, options = {}) {
    return new TrainingSnapshot({
      name: options.name,
      iteration: options.iteration ?? model.nIter_ ?? 0,
      state: typeof model.checkpoint === "function" ? model.checkpoint() : sanitizeForJSON(model),
      metrics: options.metrics ?? {},
      rngState: options.rng?.snapshot ? options.rng.snapshot() : null,
    });
  }
  serialize() {
    return serializeCheckpoint(this.state, { name: this.name, iteration: this.iteration, metrics: this.metrics, rngState: this.rngState });
  }
  static deserialize(serialized, registry = {}) {
    const envelope = parseCheckpoint(serialized);
    return new TrainingSnapshot({
      name: envelope.metadata.name,
      iteration: envelope.metadata.iteration,
      metrics: envelope.metadata.metrics,
      rngState: envelope.metadata.rngState,
      state: deserializeCheckpoint(serialized, registry),
    });
  }
}
export function checkpointRoundTrip(model, registry = {}) {
  const serialized = serializeCheckpoint(model);
  const restored = deserializeCheckpoint(serialized, registry);
  return { serialized, restored, bytes: new TextEncoder().encode(serialized).length };
}
