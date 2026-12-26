export function quantizeInt8(data, opts = {}) {
  let maxAbs = 0;
  for (const v of data) maxAbs = Math.max(maxAbs, Math.abs(v));
  const scale = maxAbs > 0 ? maxAbs / 127 : 1;
  const quantized = new Int8Array(data.length);
  for (let i = 0; i < data.length; i++) {
    quantized[i] = Math.max(-127, Math.min(127, Math.round(data[i] / scale)));
  }
  return { quantized, scale, zeroPoint: 0, shape: opts.shape || [data.length] };
}
export function dequantizeInt8(q) {
  const out = new Float64Array(q.quantized.length);
  for (let i = 0; i < out.length; i++) out[i] = (q.quantized[i] - q.zeroPoint) * q.scale;
  return out;
}
export function quantizeAsymmetric(data) {
  let mn = Infinity;
  let mx = -Infinity;
  for (const v of data) {
    mn = Math.min(mn, v);
    mx = Math.max(mx, v);
  }
  const scale = mx > mn ? (mx - mn) / 255 : 1;
  const zeroPoint = Math.round(-mn / scale);
  const quantized = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) {
    quantized[i] = Math.max(0, Math.min(255, Math.round(data[i] / scale) + zeroPoint));
  }
  return { quantized, scale, zeroPoint, min: mn, max: mx };
}
export function dequantizeAsymmetric(q) {
  const out = new Float64Array(q.quantized.length);
  for (let i = 0; i < out.length; i++) out[i] = (q.quantized[i] - q.zeroPoint) * q.scale;
  return out;
}
export function quantizePerChannel(data, rows, cols) {
  if (data.length !== rows * cols) throw new RangeError("shape mismatch");
  const scales = new Float64Array(rows);
  const quantized = new Int8Array(data.length);
  for (let r = 0; r < rows; r++) {
    let maxAbs = 0;
    for (let c = 0; c < cols; c++) maxAbs = Math.max(maxAbs, Math.abs(data[r * cols + c]));
    scales[r] = maxAbs > 0 ? maxAbs / 127 : 1;
    for (let c = 0; c < cols; c++) {
      quantized[r * cols + c] = Math.max(-127, Math.min(127, Math.round(data[r * cols + c] / scales[r])));
    }
  }
  return { quantized, scales, rows, cols };
}
export function dequantizePerChannel(q) {
  const out = new Float64Array(q.quantized.length);
  for (let r = 0; r < q.rows; r++)
    for (let c = 0; c < q.cols; c++) {
      out[r * q.cols + c] = q.quantized[r * q.cols + c] * q.scales[r];
    }
  return out;
}
export function quantizationError(original, restored) {
  let mse = 0;
  let maxErr = 0;
  let signal = 0;
  for (let i = 0; i < original.length; i++) {
    const err = original[i] - restored[i];
    mse += err * err;
    maxErr = Math.max(maxErr, Math.abs(err));
    signal += original[i] * original[i];
  }
  mse /= original.length;
  const sqnr = mse > 0 ? 10 * Math.log10(signal / original.length / mse) : Infinity;
  return { mse, rmse: Math.sqrt(mse), maxError: maxErr, sqnrDb: sqnr };
}
export function quantizeModelParams(params) {
  return params.map((p) => {
    const q = quantizeInt8(p.data);
    return {
      name: p.name,
      shape: p.shape ? [...p.shape] : [p.data.length],
      scale: q.scale,
      quantized: Array.from(q.quantized),
      originalBytes: p.data.length * 8,
      quantizedBytes: q.quantized.length,
    };
  });
}
export function dequantizeModelParams(quantizedParams) {
  return quantizedParams.map((qp) => ({
    name: qp.name,
    shape: qp.shape,
    data: dequantizeInt8({ quantized: Int8Array.from(qp.quantized), scale: qp.scale, zeroPoint: 0 }),
  }));
}
export function applyQuantizedParams(model, quantizedParams) {
  const restored = dequantizeModelParams(quantizedParams);
  const byName = new Map(restored.map((r) => [r.name, r.data]));
  let applied = 0;
  for (const p of model.params()) {
    if (byName.has(p.name)) {
      p.data.set(byName.get(p.name));
      applied++;
    }
  }
  return applied;
}
export function quantizedLinearForward(input, weightData, weightShape, biasData) {
  const [inFeatures, outFeatures] = weightShape;
  const q = quantizeInt8(weightData);
  const restored = dequantizeInt8(q);
  const out = new Float64Array(outFeatures);
  for (let j = 0; j < outFeatures; j++) {
    let s = biasData ? biasData[j] : 0;
    for (let i = 0; i < inFeatures; i++) s += input[i] * restored[i * outFeatures + j];
    out[j] = s;
  }
  return out;
}
export function int8MatVec(inputQuantized, inputScale, weightQuantized, weightScale, rows, cols) {
  const out = new Float64Array(cols);
  for (let j = 0; j < cols; j++) {
    let acc = 0;
    for (let i = 0; i < rows; i++) acc += inputQuantized[i] * weightQuantized[i * cols + j];
    out[j] = acc * inputScale * weightScale;
  }
  return out;
}
export function fakeQuantize(data, bits = 8) {
  const levels = Math.pow(2, bits - 1) - 1;
  let maxAbs = 0;
  for (const v of data) maxAbs = Math.max(maxAbs, Math.abs(v));
  const scale = maxAbs > 0 ? maxAbs / levels : 1;
  const out = new Float64Array(data.length);
  for (let i = 0; i < data.length; i++) {
    out[i] = Math.max(-levels, Math.min(levels, Math.round(data[i] / scale))) * scale;
  }
  return out;
}
export function pruneWeights(data, sparsity = 0.5) {
  if (sparsity < 0 || sparsity >= 1) throw new RangeError("sparsity in [0,1)");
  const sorted = Array.from(data, (v) => Math.abs(v)).sort((a, b) => a - b);
  const threshold = sorted[Math.floor(sparsity * sorted.length)] || 0;
  const out = new Float64Array(data.length);
  let pruned = 0;
  for (let i = 0; i < data.length; i++) {
    if (Math.abs(data[i]) <= threshold) {
      out[i] = 0;
      pruned++;
    } else out[i] = data[i];
  }
  return { data: out, threshold, actualSparsity: pruned / data.length };
}
export function modelSizeReport(params) {
  const totalParams = params.reduce((s, p) => s + p.data.length, 0);
  return {
    totalParams,
    float64Bytes: totalParams * 8,
    float32Bytes: totalParams * 4,
    int8Bytes: totalParams,
    compressionRatioInt8: 8,
  };
}

export function fnv1aHash(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export function serializeCheckpoint(model, opts = {}) {
  const params = model.params().map((p) => ({
    name: p.name,
    shape: p.shape ? [...p.shape] : [p.data.length],
    data: Array.from(p.data, (v) => Number(v.toPrecision(8))),
  }));
  const checkpoint = {
    format: "ml7-checkpoint",
    version: 1,
    createdAt: opts.createdAt || "deterministic",
    config: model.config || {},
    meta: opts.meta || {},
    params,
  };
  checkpoint.checksum = fnv1aHash(JSON.stringify(params));
  return checkpoint;
}
export function checkpointToJSON(model, opts = {}) {
  return JSON.stringify(serializeCheckpoint(model, opts));
}
export function parseCheckpoint(json) {
  const checkpoint = typeof json === "string" ? JSON.parse(json) : json;
  if (checkpoint.format !== "ml7-checkpoint") throw new TypeError("bad checkpoint format");
  if (checkpoint.version !== 1) throw new TypeError(`unsupported checkpoint version ${checkpoint.version}`);
  const expected = fnv1aHash(JSON.stringify(checkpoint.params));
  if (expected !== checkpoint.checksum) throw new Error("checkpoint checksum mismatch");
  return checkpoint;
}
export function loadCheckpoint(model, json) {
  const checkpoint = parseCheckpoint(json);
  const byName = new Map(checkpoint.params.map((p) => [p.name, p]));
  let loaded = 0;
  const missing = [];
  for (const p of model.params()) {
    const saved = byName.get(p.name);
    if (!saved) {
      missing.push(p.name);
      continue;
    }
    if (saved.data.length !== p.data.length) {
      throw new RangeError(`checkpoint shape mismatch for ${p.name}`);
    }
    p.data.set(saved.data);
    loaded++;
  }
  return { loaded, missing, config: checkpoint.config, meta: checkpoint.meta };
}
export function serializeQuantizedCheckpoint(model, opts = {}) {
  const checkpoint = serializeCheckpoint(model, opts);
  checkpoint.quantizedParams = quantizeModelParams(model.params());
  delete checkpoint.params;
  checkpoint.format = "ml7-checkpoint-quantized";
  return checkpoint;
}
export function loadQuantizedCheckpoint(model, checkpoint) {
  if (checkpoint.format !== "ml7-checkpoint-quantized") throw new TypeError("bad quantized checkpoint");
  return applyQuantizedParams(model, checkpoint.quantizedParams);
}
export function cloneModelWeights(source, target) {
  const sourceParams = source.params();
  const targetParams = target.params();
  if (sourceParams.length !== targetParams.length) throw new RangeError("param count mismatch");
  for (let i = 0; i < sourceParams.length; i++) {
    if (sourceParams[i].data.length !== targetParams[i].data.length) {
      throw new RangeError(`param size mismatch at ${sourceParams[i].name}`);
    }
    targetParams[i].data.set(sourceParams[i].data);
  }
  return target;
}
export class EMA {
  constructor(model, decay = 0.999) {
    this.decay = decay;
    this.shadow = model.params().map((p) => Float64Array.from(p.data));
    this.numUpdates = 0;
  }
  update(model) {
    this.numUpdates++;
    const params = model.params();
    for (let i = 0; i < params.length; i++) {
      for (let j = 0; j < params[i].data.length; j++) {
        this.shadow[i][j] = this.decay * this.shadow[i][j] + (1 - this.decay) * params[i].data[j];
      }
    }
  }
  applyTo(model) {
    const params = model.params();
    const backup = params.map((p) => Float64Array.from(p.data));
    for (let i = 0; i < params.length; i++) params[i].data.set(this.shadow[i]);
    return () => {
      for (let i = 0; i < params.length; i++) params[i].data.set(backup[i]);
    };
  }
}
