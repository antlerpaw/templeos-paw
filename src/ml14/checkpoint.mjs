export const CHECKPOINT_VERSION = 2;
export function fnv1aHash(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
export function stableStringify(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    const parts = value.map((entry) => stableStringify(entry));
    return `[${parts.join(",")}]`;
  }
  if (value instanceof Map) {
    const entries = [...value.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    const parts = entries.map(([key, entryValue]) => {
      return `${JSON.stringify(String(key))}:${stableStringify(entryValue)}`;
    });
    return `{${parts.join(",")}}`;
  }
  if (value instanceof Set) {
    const parts = [...value].map((entry) => stableStringify(entry)).sort();
    return `[${parts.join(",")}]`;
  }
  const keys = Object.keys(value).sort();
  const parts = keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`);
  return `{${parts.join(",")}}`;
}
export function createCheckpoint(modelType, payload, metadata = {}) {
  const body = {
    version: CHECKPOINT_VERSION,
    modelType,
    createdAt: metadata.createdAt ?? null,
    epoch: metadata.epoch ?? null,
    metrics: metadata.metrics ?? {},
    config: metadata.config ?? {},
    payload,
  };
  const checksum = fnv1aHash(stableStringify(body));
  return { ...body, checksum };
}
export function verifyCheckpoint(checkpoint) {
  if (!checkpoint || typeof checkpoint !== "object") {
    return { valid: false, reason: "checkpoint is not an object" };
  }
  if (checkpoint.version !== CHECKPOINT_VERSION) {
    return { valid: false, reason: `unsupported version ${checkpoint.version}` };
  }
  if (!checkpoint.modelType) {
    return { valid: false, reason: "missing modelType" };
  }
  if (!checkpoint.payload) {
    return { valid: false, reason: "missing payload" };
  }
  const { checksum, ...body } = checkpoint;
  const expected = fnv1aHash(stableStringify(body));
  if (checksum !== expected) {
    return { valid: false, reason: "checksum mismatch", expected, actual: checksum };
  }
  return { valid: true, reason: "ok" };
}
export function serializeCheckpoint(checkpoint) {
  const verification = verifyCheckpoint(checkpoint);
  if (!verification.valid) {
    throw new Error(`cannot serialize invalid checkpoint: ${verification.reason}`);
  }
  return JSON.stringify(checkpoint);
}
export function deserializeCheckpoint(text) {
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`invalid checkpoint JSON: ${error.message}`);
  }
  const verification = verifyCheckpoint(parsed);
  if (!verification.valid) {
    throw new Error(`invalid checkpoint: ${verification.reason}`);
  }
  return parsed;
}
export function checkpointModel(model, metadata = {}) {
  if (!model || typeof model.toJSON !== "function") {
    throw new TypeError("model must implement toJSON()");
  }
  const payload = model.toJSON();
  const modelType = payload.type ?? model.constructor.name;
  return createCheckpoint(modelType, payload, metadata);
}
export class CheckpointManager {
  constructor(options = {}) {
    this.maxCheckpoints = options.maxCheckpoints ?? 5;
    this.checkpoints = [];
    this.bestMetric = options.bestMetric ?? "ndcg@10";
    this.higherIsBetter = options.higherIsBetter ?? true;
  }
  save(model, metadata = {}) {
    const checkpoint = checkpointModel(model, metadata);
    this.checkpoints.push(checkpoint);
    if (this.checkpoints.length > this.maxCheckpoints) {
      const sorted = this.sortedByMetric();
      const worst = sorted[sorted.length - 1];
      const worstIndex = this.checkpoints.indexOf(worst);
      if (worstIndex >= 0) {
        this.checkpoints.splice(worstIndex, 1);
      }
    }
    return checkpoint;
  }
  metricValue(checkpoint) {
    return checkpoint.metrics?.[this.bestMetric] ?? null;
  }
  sortedByMetric() {
    const withMetric = this.checkpoints.filter((checkpoint) => this.metricValue(checkpoint) !== null);
    const withoutMetric = this.checkpoints.filter((checkpoint) => this.metricValue(checkpoint) === null);
    withMetric.sort((a, b) => {
      const diff = this.metricValue(b) - this.metricValue(a);
      return this.higherIsBetter ? diff : -diff;
    });
    return [...withMetric, ...withoutMetric];
  }
  best() {
    const sorted = this.sortedByMetric();
    return sorted[0] ?? null;
  }
  latest() {
    return this.checkpoints[this.checkpoints.length - 1] ?? null;
  }
  list() {
    return this.checkpoints.map((checkpoint) => ({
      modelType: checkpoint.modelType,
      epoch: checkpoint.epoch,
      metrics: checkpoint.metrics,
      checksum: checkpoint.checksum,
      createdAt: checkpoint.createdAt,
    }));
  }
  prune(keep = 3) {
    const sorted = this.sortedByMetric();
    const keepSet = new Set(sorted.slice(0, keep));
    this.checkpoints = this.checkpoints.filter((checkpoint) => keepSet.has(checkpoint));
    return this.checkpoints.length;
  }
  toJSON() {
    return {
      maxCheckpoints: this.maxCheckpoints,
      bestMetric: this.bestMetric,
      higherIsBetter: this.higherIsBetter,
      checkpoints: this.checkpoints,
    };
  }
  static fromJSON(data) {
    const manager = new CheckpointManager({
      maxCheckpoints: data.maxCheckpoints,
      bestMetric: data.bestMetric,
      higherIsBetter: data.higherIsBetter,
    });
    for (const checkpoint of data.checkpoints ?? []) {
      const verification = verifyCheckpoint(checkpoint);
      if (!verification.valid) {
        throw new Error(`invalid stored checkpoint: ${verification.reason}`);
      }
      manager.checkpoints.push(checkpoint);
    }
    return manager;
  }
}
export function diffCheckpoints(checkpointA, checkpointB) {
  const metricsA = checkpointA.metrics ?? {};
  const metricsB = checkpointB.metrics ?? {};
  const metricNames = new Set([...Object.keys(metricsA), ...Object.keys(metricsB)]);
  const metricDiff = {};
  for (const name of metricNames) {
    const valueA = metricsA[name] ?? null;
    const valueB = metricsB[name] ?? null;
    metricDiff[name] = {
      a: valueA,
      b: valueB,
      delta: valueA === null || valueB === null ? null : valueB - valueA,
    };
  }
  const configA = checkpointA.config ?? {};
  const configB = checkpointB.config ?? {};
  const configNames = new Set([...Object.keys(configA), ...Object.keys(configB)]);
  const configDiff = {};
  for (const name of configNames) {
    if (stableStringify(configA[name]) !== stableStringify(configB[name])) {
      configDiff[name] = { a: configA[name] ?? null, b: configB[name] ?? null };
    }
  }
  return {
    sameModelType: checkpointA.modelType === checkpointB.modelType,
    epochDelta: (checkpointB.epoch ?? 0) - (checkpointA.epoch ?? 0),
    metricDiff,
    configDiff,
    checksumA: checkpointA.checksum,
    checksumB: checkpointB.checksum,
  };
}
export function migrateCheckpoint(checkpoint) {
  if (checkpoint.version === CHECKPOINT_VERSION) {
    return checkpoint;
  }
  if (checkpoint.version === 1) {
    const migrated = createCheckpoint(checkpoint.modelType, checkpoint.payload, {
      epoch: checkpoint.epoch ?? null,
      metrics: checkpoint.metrics ?? {},
      config: checkpoint.config ?? {},
      createdAt: checkpoint.createdAt ?? null,
    });
    return migrated;
  }
  throw new Error(`cannot migrate checkpoint version ${checkpoint.version}`);
}
export function estimateCheckpointSize(checkpoint) {
  const text = stableStringify(checkpoint);
  return {
    characters: text.length,
    kilobytes: text.length / 1024,
    megabytes: text.length / (1024 * 1024),
  };
}
export function snapshotBandit(bandit, metadata = {}) {
  const payload = typeof bandit.toJSON === "function" ? bandit.toJSON() : { ...bandit };
  return createCheckpoint(payload.type ?? "Bandit", payload, metadata);
}
export function snapshotStore(store, metadata = {}) {
  const payload = store.toJSON();
  return createCheckpoint("InteractionStore", payload, {
    ...metadata,
    metrics: { interactions: payload.interactions.length },
  });
}
export function validatePayloadShape(payload, requiredFields) {
  const missing = [];
  for (const field of requiredFields) {
    if (!(field in payload)) {
      missing.push(field);
    }
  }
  return { valid: missing.length === 0, missing };
}
export class EarlyStopping {
  constructor(options = {}) {
    this.patience = options.patience ?? 5;
    this.minDelta = options.minDelta ?? 0.0001;
    this.higherIsBetter = options.higherIsBetter ?? true;
    this.bestValue = null;
    this.bestEpoch = null;
    this.wait = 0;
  }
  update(epoch, value) {
    if (this.bestValue === null) {
      this.bestValue = value;
      this.bestEpoch = epoch;
      this.wait = 0;
      return { shouldStop: false, improved: true, bestValue: this.bestValue, bestEpoch: this.bestEpoch };
    }
    const improvement = this.higherIsBetter ? value - this.bestValue : this.bestValue - value;
    if (improvement > this.minDelta) {
      this.bestValue = value;
      this.bestEpoch = epoch;
      this.wait = 0;
      return { shouldStop: false, improved: true, bestValue: this.bestValue, bestEpoch: this.bestEpoch };
    }
    this.wait += 1;
    return {
      shouldStop: this.wait >= this.patience,
      improved: false,
      bestValue: this.bestValue,
      bestEpoch: this.bestEpoch,
      wait: this.wait,
    };
  }
  reset() {
    this.bestValue = null;
    this.bestEpoch = null;
    this.wait = 0;
    return this;
  }
}
export class TrainingRunLogger {
  constructor(runId) {
    this.runId = runId;
    this.events = [];
  }
  log(epoch, metrics, message = "") {
    const event = { runId: this.runId, epoch, metrics: { ...metrics }, message };
    this.events.push(event);
    return event;
  }
  bestEpoch(metricName, higherIsBetter = true) {
    let best = null;
    for (const event of this.events) {
      const value = event.metrics[metricName];
      if (value === undefined) {
        continue;
      }
      if (best === null) {
        best = event;
        continue;
      }
      const isBetter = higherIsBetter ? value > best.metrics[metricName] : value < best.metrics[metricName];
      if (isBetter) {
        best = event;
      }
    }
    return best;
  }
  summary() {
    if (this.events.length === 0) {
      return { runId: this.runId, epochs: 0 };
    }
    const first = this.events[0];
    const last = this.events[this.events.length - 1];
    return {
      runId: this.runId,
      epochs: this.events.length,
      firstMetrics: first.metrics,
      lastMetrics: last.metrics,
    };
  }
  toJSON() {
    return { runId: this.runId, events: this.events };
  }
}
