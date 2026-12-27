import { MatrixFactorization, ALSImplicit } from './mf.mjs';
import { UserKNN, ItemKNN } from './knn.mjs';
import { BPRModel } from './bpr.mjs';
import { MarkovChain, GRULite } from './sequential.mjs';
import { TfidfVectorizer } from './content.mjs';
export const CHECKPOINT_VERSION = 1;
export function fnv1aHash(text) {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}
const MODEL_REGISTRY = {
  'mf-sgd': MatrixFactorization,
  'als-implicit': ALSImplicit,
  'user-knn': UserKNN,
  'item-knn': ItemKNN,
  bpr: BPRModel,
  markov: MarkovChain,
  'gru-lite': GRULite,
  tfidf: TfidfVectorizer,
};
export function serializeModel(model) {
  if (!model || typeof model.toJSON !== 'function') {
    throw new TypeError('model does not implement toJSON');
  }
  const payload = model.toJSON();
  if (!MODEL_REGISTRY[payload.type]) {
    throw new Error(`unregistered model type for checkpoint: ${payload.type}`);
  }
  return payload;
}
export function deserializeModel(payload) {
  const Cls = MODEL_REGISTRY[payload.type];
  if (!Cls) throw new Error(`unknown model type in checkpoint: ${payload.type}`);
  return Cls.fromJSON(payload);
}
export function createCheckpoint(models, { metadata = {} } = {}) {
  const entries = {};
  for (const [name, model] of Object.entries(models)) {
    entries[name] = serializeModel(model);
  }
  const body = {
    version: CHECKPOINT_VERSION,
    createdAt: new Date().toISOString(),
    metadata,
    models: entries,
  };
  const checksum = fnv1aHash(JSON.stringify(body));
  return { ...body, checksum };
}
export function checkpointToJson(checkpoint, { pretty = false } = {}) {
  return JSON.stringify(checkpoint, null, pretty ? 2 : 0);
}
export function parseCheckpoint(json) {
  const checkpoint = typeof json === 'string' ? JSON.parse(json) : json;
  if (checkpoint.version !== CHECKPOINT_VERSION) {
    throw new Error(`unsupported checkpoint version: ${checkpoint.version}`);
  }
  const { checksum, ...body } = checkpoint;
  const expected = fnv1aHash(JSON.stringify(body));
  if (checksum !== expected) {
    throw new Error(`checkpoint checksum mismatch: stored ${checksum}, computed ${expected}`);
  }
  return checkpoint;
}
export function restoreCheckpoint(json) {
  const checkpoint = parseCheckpoint(json);
  const models = {};
  for (const [name, payload] of Object.entries(checkpoint.models)) {
    models[name] = deserializeModel(payload);
  }
  return { models, metadata: checkpoint.metadata, createdAt: checkpoint.createdAt, version: checkpoint.version };
}
export function checkpointSizeBytes(checkpoint) {
  return new TextEncoder().encode(checkpointToJson(checkpoint)).length;
}
export function summarizeCheckpoint(checkpoint) {
  const parsed = typeof checkpoint === 'string' ? parseCheckpoint(checkpoint) : checkpoint;
  return {
    version: parsed.version,
    createdAt: parsed.createdAt,
    checksum: parsed.checksum,
    sizeBytes: checkpointSizeBytes(parsed),
    models: Object.entries(parsed.models).map(([name, payload]) => ({
      name,
      type: payload.type,
      users: payload.users?.length ?? null,
      items: payload.items?.length ?? payload.vocab?.length ?? null,
      factors: payload.factors ?? null,
    })),
    metadata: parsed.metadata,
  };
}
export function roundFloats(value, digits = 6) {
  if (typeof value === 'number') return Number(value.toFixed(digits));
  if (Array.isArray(value)) return value.map((v) => roundFloats(v, digits));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, roundFloats(v, digits)]));
  }
  return value;
}
export function compactCheckpoint(models, opts = {}) {
  const checkpoint = createCheckpoint(models, opts);
  const compacted = roundFloats(checkpoint, 6);
  const { checksum: _old, ...body } = compacted;
  return { ...body, checksum: fnv1aHash(JSON.stringify(body)) };
}
