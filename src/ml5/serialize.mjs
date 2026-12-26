const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function bytesToBase64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += BASE64[a >> 2];
    out += BASE64[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? BASE64[((b & 15) << 2) | (c >> 6)] : '=';
    out += i + 2 < bytes.length ? BASE64[c & 63] : '=';
  }
  return out;
}
export function base64ToBytes(text) {
  const clean = text.replace(/=+$/, '');
  const bytes = [];
  let buffer = 0;
  let bits = 0;
  for (const char of clean) {
    const value = BASE64.indexOf(char);
    if (value < 0) throw new RangeError(`invalid base64 character ${char}`);
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 255);
    }
  }
  return Uint8Array.from(bytes);
}
export function float64ToBase64(values) {
  const buffer = new ArrayBuffer(values.length * 8);
  const view = new DataView(buffer);
  values.forEach((value, index) => view.setFloat64(index * 8, value, true));
  return bytesToBase64(new Uint8Array(buffer));
}
export function base64ToFloat64(text, expectedLength) {
  const bytes = base64ToBytes(text);
  if (bytes.length !== expectedLength * 8) {
    throw new RangeError(`expected ${expectedLength} float64 values, got ${bytes.length / 8}`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float64Array(expectedLength);
  for (let i = 0; i < expectedLength; i++) out[i] = view.getFloat64(i * 8, true);
  return out;
}
export function fnv1aChecksum(text) {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}
export function serializeParameters(namedParameters, options = {}) {
  const tensors = namedParameters.map(([name, param]) => {
    if (options.format === 'array') {
      const precision = options.precision ?? 8;
      return {
        name,
        shape: [...param.shape],
        values: Array.from(param.data).map((value) => Number(value.toFixed(precision))),
      };
    }
    return {
      name,
      shape: [...param.shape],
      encoding: 'float64-base64-le',
      data: float64ToBase64(param.data),
    };
  });
  return tensors;
}
export function deserializeParameters(namedParameters, tensors) {
  const byName = new Map(tensors.map((entry) => [entry.name, entry]));
  let loaded = 0;
  for (const [name, param] of namedParameters) {
    const entry = byName.get(name);
    if (!entry) throw new RangeError(`missing tensor ${name} in checkpoint`);
    if (entry.shape.join('x') !== param.shape.join('x')) {
      throw new RangeError(`shape mismatch for ${name}: ${entry.shape} vs ${param.shape}`);
    }
    if (entry.encoding === 'float64-base64-le') {
      param.data.set(base64ToFloat64(entry.data, param.size));
    } else if (Array.isArray(entry.values)) {
      if (entry.values.length !== param.size) throw new RangeError(`size mismatch for ${name}`);
      param.data.set(entry.values);
    } else {
      throw new RangeError(`unknown tensor encoding for ${name}`);
    }
    loaded += 1;
  }
  return loaded;
}
export function serializeModel(model, meta = {}, options = {}) {
  const payload = {
    format: 'templeos-paw-ml5-model',
    version: 1,
    model: model.constructor.name,
    meta,
    tensors: serializeParameters(model.namedParameters(), options),
  };
  const body = JSON.stringify(payload);
  return JSON.stringify({ ...payload, checksum: fnv1aChecksum(body) });
}
export function parseCheckpoint(text) {
  const parsed = typeof text === 'string' ? JSON.parse(text) : text;
  if (parsed.format !== 'templeos-paw-ml5-model' && parsed.format !== 'templeos-paw-ml5-gan') {
    throw new RangeError(`unknown checkpoint format ${parsed.format}`);
  }
  if (parsed.version !== 1) throw new RangeError(`unsupported checkpoint version ${parsed.version}`);
  if (parsed.checksum) {
    const { checksum, ...rest } = parsed;
    const expected = fnv1aChecksum(JSON.stringify(rest));
    if (expected !== checksum) throw new RangeError('checkpoint checksum mismatch');
  }
  return parsed;
}
export function loadModel(model, text) {
  const parsed = parseCheckpoint(text);
  deserializeParameters(model.namedParameters(), parsed.tensors);
  return parsed.meta || {};
}
export function serializeGan(generator, discriminator, meta = {}, options = {}) {
  const payload = {
    format: 'templeos-paw-ml5-gan',
    version: 1,
    meta,
    generator: {
      model: generator.constructor.name,
      tensors: serializeParameters(generator.namedParameters(), options),
    },
    discriminator: {
      model: discriminator.constructor.name,
      tensors: serializeParameters(discriminator.namedParameters(), options),
    },
  };
  const body = JSON.stringify(payload);
  return JSON.stringify({ ...payload, checksum: fnv1aChecksum(body) });
}
export function loadGan(generator, discriminator, text) {
  const parsed = parseCheckpoint(text);
  deserializeParameters(generator.namedParameters(), parsed.generator.tensors);
  deserializeParameters(discriminator.namedParameters(), parsed.discriminator.tensors);
  return parsed.meta || {};
}
export function checkpointSummary(text) {
  const parsed = parseCheckpoint(text);
  const countTensors = (tensors) => tensors.reduce((sum, entry) => {
    return sum + entry.shape.reduce((a, b) => a * b, 1);
  }, 0);
  if (parsed.generator) {
    return {
      format: parsed.format,
      meta: parsed.meta,
      generatorParameters: countTensors(parsed.generator.tensors),
      discriminatorParameters: countTensors(parsed.discriminator.tensors),
      bytes: typeof text === 'string' ? text.length : JSON.stringify(text).length,
    };
  }
  return {
    format: parsed.format,
    model: parsed.model,
    meta: parsed.meta,
    parameters: countTensors(parsed.tensors),
    bytes: typeof text === 'string' ? text.length : JSON.stringify(text).length,
  };
}
export function cloneParameters(params) {
  return params.map((param) => Float64Array.from(param.data));
}
export function restoreParameters(params, snapshot) {
  if (params.length !== snapshot.length) throw new RangeError('snapshot size mismatch');
  params.forEach((param, index) => param.data.set(snapshot[index]));
}
export function parameterDifference(params, snapshot) {
  let sum = 0;
  let maxAbs = 0;
  params.forEach((param, index) => {
    for (let i = 0; i < param.size; i++) {
      const diff = param.data[i] - snapshot[index][i];
      sum += diff * diff;
      maxAbs = Math.max(maxAbs, Math.abs(diff));
    }
  });
  return { l2: Math.sqrt(sum), maxAbs };
}
