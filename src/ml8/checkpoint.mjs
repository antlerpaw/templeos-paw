import { AcousticCtcModel } from './acoustic.mjs';
import { NGramLM } from './lm.mjs';
import { Lexicon } from './lexicon.mjs';
import { HmmGmm } from './hmm.mjs';
export const CHECKPOINT_VERSION = 1;
export function serializeCheckpoint(state) {
  const payload = {
    version: CHECKPOINT_VERSION,
    createdAt: state.createdAt ?? new Date().toISOString(),
    epoch: state.epoch ?? 0,
    step: state.step ?? 0,
    metrics: state.metrics ?? {},
    config: state.config ?? {},
    acousticModel: state.acousticModel ? state.acousticModel.toJSON() : null,
    languageModel: state.languageModel ? state.languageModel.toJSON() : null,
    lexiconText: state.lexicon ? state.lexicon.toText() : null,
    hmm: state.hmm ? state.hmm.toJSON() : null,
    extra: state.extra ?? null,
  };
  payload.checksum = checksumString(JSON.stringify({ ...payload, checksum: undefined }));
  return payload;
}
export function deserializeCheckpoint(payload) {
  const data = typeof payload === 'string' ? JSON.parse(payload) : payload;
  if (data.version !== CHECKPOINT_VERSION) {
    throw new RangeError(`unsupported checkpoint version: ${data.version}`);
  }
  if (data.checksum) {
    const expected = checksumString(JSON.stringify({ ...data, checksum: undefined }));
    if (expected !== data.checksum) {
      throw new Error('checkpoint checksum mismatch');
    }
  }
  return {
    version: data.version,
    createdAt: data.createdAt,
    epoch: data.epoch,
    step: data.step,
    metrics: data.metrics,
    config: data.config,
    acousticModel: data.acousticModel ? AcousticCtcModel.fromJSON(data.acousticModel) : null,
    languageModel: data.languageModel ? NGramLM.fromJSON(data.languageModel) : null,
    lexicon: data.lexiconText ? Lexicon.fromText(data.lexiconText) : null,
    hmm: data.hmm ? HmmGmm.fromJSON(data.hmm) : null,
    extra: data.extra,
  };
}
export function checkpointToString(state) {
  return JSON.stringify(serializeCheckpoint(state));
}
export function checkpointFromString(text) {
  return deserializeCheckpoint(JSON.parse(text));
}
export function checksumString(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}
export class CheckpointManager {
  constructor(options = {}) {
    this.keepBest = options.keepBest ?? 3;
    this.metricName = options.metricName ?? 'loss';
    this.lowerIsBetter = options.lowerIsBetter ?? true;
    this.checkpoints = [];
  }
  consider(state) {
    const serialized = serializeCheckpoint(state);
    const metric = state.metrics?.[this.metricName] ?? Infinity;
    const entry = { epoch: state.epoch ?? 0, metric, serialized };
    this.checkpoints.push(entry);
    this.checkpoints.sort((a, b) => {
      if (this.lowerIsBetter) {
        return a.metric - b.metric;
      }
      return b.metric - a.metric;
    });
    const kept = this.checkpoints.slice(0, this.keepBest);
    const isKept = kept.includes(entry);
    this.checkpoints = kept;
    return { kept: isKept, bestMetric: this.checkpoints[0]?.metric ?? null, count: this.checkpoints.length };
  }
  best() {
    if (this.checkpoints.length === 0) {
      return null;
    }
    return deserializeCheckpoint(this.checkpoints[0].serialized);
  }
  latest() {
    if (this.checkpoints.length === 0) {
      return null;
    }
    let latestEntry = this.checkpoints[0];
    for (const entry of this.checkpoints) {
      if (entry.epoch > latestEntry.epoch) {
        latestEntry = entry;
      }
    }
    return deserializeCheckpoint(latestEntry.serialized);
  }
  summary() {
    return this.checkpoints.map((entry) => ({ epoch: entry.epoch, metric: entry.metric }));
  }
}
export function earlyStopping(history, patience = 5, minDelta = 0) {
  if (history.length <= patience) {
    return { shouldStop: false, bestIndex: history.length - 1 };
  }
  let bestIndex = 0;
  for (let i = 1; i < history.length; i++) {
    if (history[i] < history[bestIndex] - minDelta) {
      bestIndex = i;
    }
  }
  const epochsSinceBest = history.length - 1 - bestIndex;
  return { shouldStop: epochsSinceBest >= patience, bestIndex, epochsSinceBest };
}
export function learningRateSchedule(step, options = {}) {
  const baseRate = options.baseRate ?? 0.005;
  const warmupSteps = options.warmupSteps ?? 100;
  const totalSteps = options.totalSteps ?? 10000;
  const minRate = options.minRate ?? baseRate * 0.01;
  if (step < warmupSteps) {
    return baseRate * (step + 1) / warmupSteps;
  }
  const progress = Math.min(1, (step - warmupSteps) / Math.max(1, totalSteps - warmupSteps));
  const cosine = 0.5 * (1 + Math.cos(Math.PI * progress));
  return minRate + (baseRate - minRate) * cosine;
}
