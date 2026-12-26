import { BPETokenizer } from './tokenizer.mjs';
import { GPT } from './transformer.mjs';
export function fnv1aChecksum(text) {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}
export function serializeModel(model) {
  const params = {};
  for (const entry of model.params()) {
    params[entry.name] = {
      shape: Array.from(entry.var.shape),
      data: Array.from(entry.var.data),
    };
  }
  const payload = {
    format: 'ml2-gpt',
    version: 1,
    config: { ...model.config },
    params,
  };
  payload.checksum = fnv1aChecksum(JSON.stringify({ config: payload.config, params: payload.params }));
  return payload;
}
export function serializeModelToString(model) {
  return JSON.stringify(serializeModel(model));
}
export function validateSerializedModel(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new TypeError('serialized model must be an object');
  }
  if (payload.format !== 'ml2-gpt') {
    throw new TypeError(`unknown model format ${payload.format}`);
  }
  if (payload.version !== 1) {
    throw new TypeError(`unsupported model version ${payload.version}`);
  }
  if (!payload.config || !payload.params) {
    throw new TypeError('serialized model is missing config or params');
  }
  if (payload.checksum) {
    const expected = fnv1aChecksum(JSON.stringify({ config: payload.config, params: payload.params }));
    if (expected !== payload.checksum) {
      throw new Error(`model checksum mismatch: expected ${expected}, got ${payload.checksum}`);
    }
  }
  return payload;
}
export function deserializeModel(payload) {
  const data = typeof payload === 'string' ? JSON.parse(payload) : payload;
  validateSerializedModel(data);
  const model = new GPT(data.config);
  const known = new Map(model.params().map((entry) => [entry.name, entry.var]));
  for (const [name, saved] of Object.entries(data.params)) {
    const target = known.get(name);
    if (!target) {
      throw new Error(`serialized param ${name} does not exist in model`);
    }
    if (saved.shape.join(',') !== target.shape.join(',')) {
      throw new Error(`param ${name} shape mismatch [${saved.shape}] vs [${target.shape}]`);
    }
    if (saved.data.length !== target.size) {
      throw new Error(`param ${name} data length mismatch`);
    }
    for (let i = 0; i < saved.data.length; i++) {
      if (!Number.isFinite(saved.data[i])) {
        throw new Error(`param ${name} contains a non-finite value at ${i}`);
      }
      target.data[i] = saved.data[i];
    }
  }
  for (const name of known.keys()) {
    if (!Object.prototype.hasOwnProperty.call(data.params, name)) {
      throw new Error(`serialized model is missing param ${name}`);
    }
  }
  return model;
}
export function serializeCheckpoint(model, tokenizer, meta = {}) {
  return {
    format: 'ml2-checkpoint',
    version: 1,
    model: serializeModel(model),
    tokenizer: tokenizer ? tokenizer.toJSON() : null,
    meta,
  };
}
export function deserializeCheckpoint(payload) {
  const data = typeof payload === 'string' ? JSON.parse(payload) : payload;
  if (!data || data.format !== 'ml2-checkpoint') {
    throw new TypeError('invalid ml2 checkpoint payload');
  }
  const model = deserializeModel(data.model);
  const tokenizer = data.tokenizer ? BPETokenizer.fromJSON(data.tokenizer) : null;
  return { model, tokenizer, meta: data.meta ?? {} };
}
export function checkpointToString(model, tokenizer, meta) {
  return JSON.stringify(serializeCheckpoint(model, tokenizer, meta));
}
export function modelSizeBytes(model) {
  return serializeModelToString(model).length;
}
export function cloneModel(model) {
  return deserializeModel(serializeModel(model));
}
