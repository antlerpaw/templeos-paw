// Score combination, ensembles and checkpoint (de)serialisation.
import { BaseDetector } from "./base.mjs";
import { assertMatrix } from "./linalg.mjs";
import { percentileRanks, sigmoidScores, zScores } from "./stats.mjs";

export function normalizeScores(scores, method = "rank") {
  if (method === "rank") return percentileRanks(scores);
  if (method === "zscore") return zScores(scores);
  if (method === "sigmoid") return sigmoidScores(scores);
  if (method === "minmax") {
    const min = Math.min(...scores);
    const max = Math.max(...scores);
    const range = max - min || 1;
    return scores.map((v) => (v - min) / range);
  }
  throw new RangeError(`unknown normalization: ${method}`);
}

export function combineScores(scoreLists, options = {}) {
  const method = options.method ?? "mean";
  const weights = options.weights ?? scoreLists.map(() => 1);
  const normalization = options.normalization ?? "rank";
  if (scoreLists.length === 0) throw new RangeError("no score lists given");
  const n = scoreLists[0].length;
  const normalized = scoreLists.map((scores) =>
    normalizeScores(scores, normalization),
  );
  const weightSum = weights.reduce((a, b) => a + b, 0) || 1;
  const out = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const values = normalized.map((list) => list[i]);
    if (method === "mean") {
      out[i] =
        values.reduce((acc, v, j) => acc + v * weights[j], 0) / weightSum;
    } else if (method === "max") {
      out[i] = Math.max(...values);
    } else if (method === "median") {
      const sorted = values.slice().sort((a, b) => a - b);
      out[i] = sorted[Math.floor(sorted.length / 2)];
    } else if (method === "product") {
      out[i] = values.reduce((acc, v) => acc * Math.max(v, 1e-9), 1);
    } else if (method === "trimmedMean") {
      const sorted = values.slice().sort((a, b) => a - b);
      const kept = sorted.slice(1, -1);
      const use = kept.length ? kept : sorted;
      out[i] = use.reduce((a, b) => a + b, 0) / use.length;
    } else {
      throw new RangeError(`unknown combination method: ${method}`);
    }
  }
  return out;
}

export class EnsembleDetector extends BaseDetector {
  constructor(members, options = {}) {
    super(options);
    if (!Array.isArray(members) || members.length === 0) {
      throw new RangeError("EnsembleDetector needs at least one member");
    }
    this.members = members;
    this.weights = options.weights ?? members.map(() => 1);
    this.method = options.method ?? "mean";
    this.normalization = options.normalization ?? "rank";
  }

  fit(X) {
    const { dim } = assertMatrix(X);
    this.dim = dim;
    for (const member of this.members) member.fit(X);
    return this.finishFit(X);
  }

  memberScores(X) {
    return this.members.map((member) => member.score(X));
  }

  score(X) {
    this.checkInput(X);
    return combineScores(this.memberScores(X), {
      method: this.method,
      weights: this.weights,
      normalization: this.normalization,
    });
  }

  toJSON() {
    return {
      type: "EnsembleDetector",
      contamination: this.contamination,
      weights: this.weights,
      method: this.method,
      normalization: this.normalization,
      dim: this.dim,
      members: this.members.map((member) => member.toJSON()),
      threshold: this.threshold,
      trainScores: this.trainScores,
    };
  }

  static fromJSON(data, registry) {
    const members = data.members.map((member) =>
      restoreDetector(member, registry),
    );
    const model = new EnsembleDetector(members, data);
    model.dim = data.dim;
    model.threshold = data.threshold;
    model.trainScores = data.trainScores;
    model.fitted = true;
    return model;
  }
}

export class BaggingDetector extends BaseDetector {
  // Feature-bagging wrapper: many copies of a base detector on random
  // feature subspaces (Lazarevic & Kumar style), rank-averaged.
  constructor(factory, options = {}) {
    super(options);
    this.factory = factory;
    this.nEstimators = options.nEstimators ?? 10;
    this.maxFeatures = options.maxFeatures ?? 0.7;
    this.seed = options.seed ?? 42;
    this.estimators = [];
    this.subspaces = [];
  }

  fit(X) {
    const { dim } = assertMatrix(X);
    this.dim = dim;
    let state = (this.seed >>> 0) || 1;
    const nextRandom = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
    const subspaceSize = Math.max(
      1,
      Math.min(dim, Math.round(dim * this.maxFeatures)),
    );
    this.estimators = [];
    this.subspaces = [];
    for (let e = 0; e < this.nEstimators; e++) {
      const features = [];
      const pool = Array.from({ length: dim }, (_, j) => j);
      for (let s = 0; s < subspaceSize; s++) {
        const pick = Math.floor(nextRandom() * pool.length);
        features.push(pool.splice(pick, 1)[0]);
      }
      features.sort((a, b) => a - b);
      const projected = X.map((row) => features.map((j) => row[j]));
      const estimator = this.factory(e);
      estimator.fit(projected);
      this.estimators.push(estimator);
      this.subspaces.push(features);
    }
    return this.finishFit(X);
  }

  score(X) {
    this.checkInput(X);
    const lists = this.estimators.map((estimator, e) => {
      const features = this.subspaces[e];
      const projected = X.map((row) => features.map((j) => row[j]));
      return estimator.score(projected);
    });
    return combineScores(lists, { method: "mean", normalization: "rank" });
  }
}

export function fnv1aChecksum(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function checkpointDetector(detector, metadata = {}) {
  if (typeof detector.toJSON !== "function") {
    throw new TypeError("detector does not support checkpointing");
  }
  const payload = {
    format: "ml12-checkpoint",
    version: 1,
    createdAt: new Date().toISOString(),
    metadata,
    detector: detector.toJSON(),
  };
  const body = JSON.stringify(payload);
  return JSON.stringify({ ...payload, checksum: fnv1aChecksum(body) });
}

export function parseCheckpoint(text) {
  const parsed = typeof text === "string" ? JSON.parse(text) : text;
  if (parsed.format !== "ml12-checkpoint") {
    throw new TypeError("not an ml12 checkpoint");
  }
  if (parsed.version !== 1) {
    throw new TypeError(`unsupported checkpoint version: ${parsed.version}`);
  }
  const { checksum, ...rest } = parsed;
  const body = JSON.stringify(rest);
  if (checksum !== fnv1aChecksum(body)) {
    throw new Error("checkpoint checksum mismatch");
  }
  return parsed;
}

export function restoreDetector(data, registry) {
  const entry = registry[data.type];
  if (!entry) throw new TypeError(`unknown detector type: ${data.type}`);
  if (data.type === "EnsembleDetector") {
    return EnsembleDetector.fromJSON(data, registry);
  }
  return entry.fromJSON(data);
}

export function loadCheckpoint(text, registry) {
  const parsed = parseCheckpoint(text);
  return {
    detector: restoreDetector(parsed.detector, registry),
    metadata: parsed.metadata,
    createdAt: parsed.createdAt,
  };
}
