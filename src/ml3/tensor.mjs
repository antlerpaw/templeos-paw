import { SeededRNG } from "./rng.mjs";
export function shapeSize(shape) {
  let size = 1;
  for (const dim of shape) {
    if (!Number.isInteger(dim) || dim < 0) {
      throw new RangeError("shape dimensions must be non-negative integers");
    }
    size *= dim;
  }
  return size;
}
export function stridesFor(shape) {
  const strides = new Array(shape.length).fill(1);
  for (let i = shape.length - 2; i >= 0; i--) {
    strides[i] = strides[i + 1] * shape[i + 1];
  }
  return strides;
}
export function shapesEqual(a, b) {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}
export function broadcastShapes(a, b) {
  const rank = Math.max(a.length, b.length);
  const result = new Array(rank);
  for (let i = 0; i < rank; i++) {
    const da = i < rank - a.length ? 1 : a[i - (rank - a.length)];
    const db = i < rank - b.length ? 1 : b[i - (rank - b.length)];
    if (da !== db && da !== 1 && db !== 1) {
      throw new RangeError(`shapes [${a}] and [${b}] do not broadcast`);
    }
    result[i] = Math.max(da, db);
  }
  return result;
}
function broadcastOffset(flatIndex, outShape, inShape) {
  const rank = outShape.length;
  const offsetRank = rank - inShape.length;
  let remaining = flatIndex;
  let offset = 0;
  const inStrides = stridesFor(inShape);
  for (let axis = rank - 1; axis >= 0; axis--) {
    const coordinate = remaining % outShape[axis];
    remaining = Math.floor(remaining / outShape[axis]);
    const inAxis = axis - offsetRank;
    if (inAxis >= 0 && inShape[inAxis] !== 1) {
      offset += coordinate * inStrides[inAxis];
    }
  }
  return offset;
}
export function flattenNested(nested, shape = [], out = []) {
  if (Array.isArray(nested)) {
    shape.push(nested.length);
    if (nested.length > 0 && Array.isArray(nested[0])) {
      const innerShape = [];
      for (const row of nested) {
        const rowShape = [];
        flattenNested(row, rowShape, out);
        if (innerShape.length === 0) {
          innerShape.push(...rowShape);
        } else if (!shapesEqual(innerShape, rowShape)) {
          throw new RangeError("nested array is ragged");
        }
      }
      shape.push(...innerShape);
    } else {
      for (const value of nested) {
        out.push(Number(value));
      }
    }
    return { data: out, shape };
  }
  out.push(Number(nested));
  return { data: out, shape };
}
export class Tensor {
  constructor(data, shape) {
    const values = data instanceof Float64Array ? data : Float64Array.from(data);
    const dims = Array.from(shape);
    if (values.length !== shapeSize(dims)) {
      throw new RangeError(`data length ${values.length} does not match shape [${dims}]`);
    }
    this.data = values;
    this.shape = dims;
  }
  static zeros(shape) {
    return new Tensor(new Float64Array(shapeSize(shape)), shape);
  }
  static ones(shape) {
    return Tensor.full(shape, 1);
  }
  static full(shape, value) {
    const data = new Float64Array(shapeSize(shape));
    data.fill(value);
    return new Tensor(data, shape);
  }
  static arange(length, start = 0, step = 1) {
    const data = new Float64Array(length);
    for (let i = 0; i < length; i++) {
      data[i] = start + i * step;
    }
    return new Tensor(data, [length]);
  }
  static eye(size) {
    const result = Tensor.zeros([size, size]);
    for (let i = 0; i < size; i++) {
      result.data[i * size + i] = 1;
    }
    return result;
  }
  static randn(shape, rng = new SeededRNG(0), std = 1) {
    const data = new Float64Array(shapeSize(shape));
    rng.fillGaussian(data, 0, std);
    return new Tensor(data, shape);
  }
  static uniform(shape, rng = new SeededRNG(0), min = -1, max = 1) {
    const data = new Float64Array(shapeSize(shape));
    rng.fillUniform(data, min, max);
    return new Tensor(data, shape);
  }
  static fromNested(nested) {
    const flat = flattenNested(nested);
    return new Tensor(Float64Array.from(flat.data), flat.shape);
  }
  get size() {
    return this.data.length;
  }
  get rank() {
    return this.shape.length;
  }
  clone() {
    return new Tensor(Float64Array.from(this.data), this.shape);
  }
  reshape(shape) {
    const dims = Array.from(shape);
    let unknown = -1;
    let known = 1;
    for (let i = 0; i < dims.length; i++) {
      if (dims[i] === -1) {
        if (unknown >= 0) {
          throw new RangeError("reshape allows at most one -1");
        }
        unknown = i;
      } else {
        known *= dims[i];
      }
    }
    if (unknown >= 0) {
      if (this.size % known !== 0) {
        throw new RangeError("cannot infer reshape dimension");
      }
      dims[unknown] = this.size / known;
    }
    if (shapeSize(dims) !== this.size) {
      throw new RangeError("reshape must preserve element count");
    }
    return new Tensor(Float64Array.from(this.data), dims);
  }
  flatten() {
    return this.reshape([this.size]);
  }
  transpose(axes = null) {
    const order = axes ?? this.shape.map((_, i) => this.rank - 1 - i);
    if (order.length !== this.rank) {
      throw new RangeError("transpose axes must match rank");
    }
    const outShape = order.map((axis) => this.shape[axis]);
    const inStrides = stridesFor(this.shape);
    const outStrides = stridesFor(outShape);
    const out = new Float64Array(this.size);
    for (let flat = 0; flat < this.size; flat++) {
      let remaining = flat;
      let source = 0;
      for (let axis = 0; axis < this.rank; axis++) {
        const coordinate = Math.floor(remaining / outStrides[axis]);
        remaining -= coordinate * outStrides[axis];
        source += coordinate * inStrides[order[axis]];
      }
      out[flat] = this.data[source];
    }
    return new Tensor(out, outShape);
  }
  toNested() {
    const build = (offset, axis) => {
      if (axis === this.rank - 1) {
        return Array.from(this.data.slice(offset, offset + this.shape[axis]));
      }
      const stride = stridesFor(this.shape)[axis];
      const rows = [];
      for (let i = 0; i < this.shape[axis]; i++) {
        rows.push(build(offset + i * stride, axis + 1));
      }
      return rows;
    };
    if (this.rank === 0) {
      return this.data[0];
    }
    return build(0, 0);
  }
  map(fn) {
    const out = new Float64Array(this.size);
    for (let i = 0; i < this.size; i++) {
      out[i] = fn(this.data[i], i);
    }
    return new Tensor(out, this.shape);
  }
  binary(other, fn) {
    const rhs = other instanceof Tensor ? other : Tensor.full([], other);
    const outShape = broadcastShapes(this.shape, rhs.shape);
    const out = new Float64Array(shapeSize(outShape));
    for (let i = 0; i < out.length; i++) {
      const a = this.data[broadcastOffset(i, outShape, this.shape)];
      const b = rhs.data[broadcastOffset(i, outShape, rhs.shape)];
      out[i] = fn(a, b);
    }
    return new Tensor(out, outShape);
  }
  add(other) {
    return this.binary(other, (a, b) => a + b);
  }
  sub(other) {
    return this.binary(other, (a, b) => a - b);
  }
  mul(other) {
    return this.binary(other, (a, b) => a * b);
  }
  div(other) {
    return this.binary(other, (a, b) => a / b);
  }
  pow(exponent) {
    return this.map((value) => Math.pow(value, exponent));
  }
  neg() {
    return this.map((value) => -value);
  }
  scale(factor) {
    return this.map((value) => value * factor);
  }
  clamp(min, max) {
    return this.map((value) => Math.min(max, Math.max(min, value)));
  }
  relu() {
    return this.map((value) => Math.max(0, value));
  }
  leakyRelu(alpha = 0.01) {
    return this.map((value) => (value > 0 ? value : alpha * value));
  }
  sigmoid() {
    return this.map((value) => 1 / (1 + Math.exp(-value)));
  }
  tanh() {
    return this.map((value) => Math.tanh(value));
  }
  silu() {
    return this.map((value) => value / (1 + Math.exp(-value)));
  }
  gelu() {
    return this.map((value) => {
      const inner = Math.sqrt(2 / Math.PI) * (value + 0.044715 * value ** 3);
      return 0.5 * value * (1 + Math.tanh(inner));
    });
  }
  exp() {
    return this.map((value) => Math.exp(value));
  }
  log() {
    return this.map((value) => Math.log(value));
  }
  sqrt() {
    return this.map((value) => Math.sqrt(value));
  }
  abs() {
    return this.map((value) => Math.abs(value));
  }
  sum(axis = null) {
    if (axis === null) {
      let total = 0;
      for (const value of this.data) {
        total += value;
      }
      return total;
    }
    const normalized = axis < 0 ? axis + this.rank : axis;
    const outShape = this.shape.filter((_, i) => i !== normalized);
    const out = new Float64Array(shapeSize(outShape));
    const strides = stridesFor(this.shape);
    const outStrides = stridesFor(outShape);
    for (let flat = 0; flat < this.size; flat++) {
      let remaining = flat;
      let outIndex = 0;
      let outAxis = 0;
      for (let a = 0; a < this.rank; a++) {
        const coordinate = Math.floor(remaining / strides[a]);
        remaining -= coordinate * strides[a];
        if (a !== normalized) {
          outIndex += coordinate * outStrides[outAxis];
          outAxis += 1;
        }
      }
      out[outIndex] += this.data[flat];
    }
    return new Tensor(out, outShape);
  }
  mean(axis = null) {
    if (axis === null) {
      return this.sum() / this.size;
    }
    const normalized = axis < 0 ? axis + this.rank : axis;
    return this.sum(normalized).scale(1 / this.shape[normalized]);
  }
  variance(axis = null) {
    if (axis === null) {
      const average = this.mean();
      let total = 0;
      for (const value of this.data) {
        total += (value - average) ** 2;
      }
      return total / this.size;
    }
    const normalized = axis < 0 ? axis + this.rank : axis;
    const average = this.mean(normalized);
    const centered = this.sub(expandAxis(average, normalized));
    return centered.mul(centered).mean(normalized);
  }
  std(axis = null) {
    const result = this.variance(axis);
    if (typeof result === "number") {
      return Math.sqrt(result);
    }
    return result.sqrt();
  }
  max(axis = null) {
    if (axis === null) {
      let best = -Infinity;
      for (const value of this.data) {
        best = Math.max(best, value);
      }
      return best;
    }
    const normalized = axis < 0 ? axis + this.rank : axis;
    const outShape = this.shape.filter((_, i) => i !== normalized);
    const out = new Float64Array(shapeSize(outShape)).fill(-Infinity);
    const strides = stridesFor(this.shape);
    const outStrides = stridesFor(outShape);
    for (let flat = 0; flat < this.size; flat++) {
      let remaining = flat;
      let outIndex = 0;
      let outAxis = 0;
      for (let a = 0; a < this.rank; a++) {
        const coordinate = Math.floor(remaining / strides[a]);
        remaining -= coordinate * strides[a];
        if (a !== normalized) {
          outIndex += coordinate * outStrides[outAxis];
          outAxis += 1;
        }
      }
      out[outIndex] = Math.max(out[outIndex], this.data[flat]);
    }
    return new Tensor(out, outShape);
  }
  min(axis = null) {
    return this.neg().max(axis) instanceof Tensor ? this.neg().max(axis).neg() : -this.neg().max(axis);
  }
  argmax(axis = null) {
    if (axis !== null) {
      throw new RangeError("argmax axis is not supported; flatten first");
    }
    let bestIndex = 0;
    for (let i = 1; i < this.size; i++) {
      if (this.data[i] > this.data[bestIndex]) {
        bestIndex = i;
      }
    }
    return bestIndex;
  }
  norm(order = 2) {
    if (order === Infinity) {
      return this.abs().max();
    }
    let total = 0;
    for (const value of this.data) {
      total += Math.abs(value) ** order;
    }
    return total ** (1 / order);
  }
  matmul(other) {
    if (this.rank !== 2 || other.rank !== 2) {
      throw new RangeError("matmul requires rank-2 tensors");
    }
    const [rows, inner] = this.shape;
    const [innerB, cols] = other.shape;
    if (inner !== innerB) {
      throw new RangeError(`matmul inner dimensions differ: ${inner} vs ${innerB}`);
    }
    const out = new Float64Array(rows * cols);
    for (let i = 0; i < rows; i++) {
      for (let k = 0; k < inner; k++) {
        const a = this.data[i * inner + k];
        if (a === 0) {
          continue;
        }
        for (let j = 0; j < cols; j++) {
          out[i * cols + j] += a * other.data[k * cols + j];
        }
      }
    }
    return new Tensor(out, [rows, cols]);
  }
  softmax(axis = -1) {
    const normalized = axis < 0 ? axis + this.rank : axis;
    const maximum = expandAxis(this.max(normalized), normalized);
    const shifted = this.sub(maximum).exp();
    const denominator = expandAxis(shifted.sum(normalized), normalized);
    return shifted.div(denominator);
  }
  logSoftmax(axis = -1) {
    const normalized = axis < 0 ? axis + this.rank : axis;
    const maximum = expandAxis(this.max(normalized), normalized);
    const shifted = this.sub(maximum);
    const logDenominator = expandAxis(shifted.exp().sum(normalized).log(), normalized);
    return shifted.sub(logDenominator);
  }
  normalize(axis = -1, eps = 1e-8) {
    const normalized = axis < 0 ? axis + this.rank : axis;
    const average = expandAxis(this.mean(normalized), normalized);
    const variance = expandAxis(this.variance(normalized), normalized);
    return this.sub(average).div(variance.add(eps).sqrt());
  }
}
export function expandAxis(tensor, axis) {
  const shape = Array.from(tensor.shape);
  shape.splice(axis, 0, 1);
  return tensor.reshape(shape);
}
export function concat(tensors, axis = 0) {
  if (tensors.length === 0) {
    throw new RangeError("concat requires at least one tensor");
  }
  const rank = tensors[0].rank;
  const normalized = axis < 0 ? axis + rank : axis;
  const outShape = Array.from(tensors[0].shape);
  let axisTotal = 0;
  for (const tensor of tensors) {
    if (tensor.rank !== rank) {
      throw new RangeError("concat rank mismatch");
    }
    for (let i = 0; i < rank; i++) {
      if (i !== normalized && tensor.shape[i] !== outShape[i]) {
        throw new RangeError("concat shape mismatch outside axis");
      }
    }
    axisTotal += tensor.shape[normalized];
  }
  outShape[normalized] = axisTotal;
  const out = Tensor.zeros(outShape);
  const outStrides = stridesFor(outShape);
  let axisOffset = 0;
  for (const tensor of tensors) {
    const inStrides = stridesFor(tensor.shape);
    for (let flat = 0; flat < tensor.size; flat++) {
      let remaining = flat;
      let target = axisOffset * outStrides[normalized];
      for (let a = 0; a < rank; a++) {
        const coordinate = Math.floor(remaining / inStrides[a]);
        remaining -= coordinate * inStrides[a];
        target += coordinate * outStrides[a];
      }
      out.data[target] = tensor.data[flat];
    }
    axisOffset += tensor.shape[normalized];
  }
  return out;
}
export function stack(tensors, axis = 0) {
  const expanded = tensors.map((tensor) => expandAxis(tensor, axis));
  return concat(expanded, axis);
}
export function conv2d(input, weight, bias = null, options = {}) {
  const stride = options.stride ?? 1;
  const padding = options.padding ?? 0;
  if (input.rank !== 4 || weight.rank !== 4) {
    throw new RangeError("conv2d requires NCHW input and OIHW weight");
  }
  const [batch, inChannels, height, width] = input.shape;
  const [outChannels, weightIn, kernelH, kernelW] = weight.shape;
  if (weightIn !== inChannels) {
    throw new RangeError("conv2d channel mismatch");
  }
  const outH = Math.floor((height + 2 * padding - kernelH) / stride) + 1;
  const outW = Math.floor((width + 2 * padding - kernelW) / stride) + 1;
  if (outH <= 0 || outW <= 0) {
    throw new RangeError("conv2d kernel does not fit input");
  }
  const out = new Float64Array(batch * outChannels * outH * outW);
  for (let n = 0; n < batch; n++) {
    for (let oc = 0; oc < outChannels; oc++) {
      for (let oy = 0; oy < outH; oy++) {
        for (let ox = 0; ox < outW; ox++) {
          let total = bias ? bias.data[oc] : 0;
          for (let ic = 0; ic < inChannels; ic++) {
            for (let ky = 0; ky < kernelH; ky++) {
              const iy = oy * stride + ky - padding;
              if (iy < 0 || iy >= height) {
                continue;
              }
              for (let kx = 0; kx < kernelW; kx++) {
                const ix = ox * stride + kx - padding;
                if (ix < 0 || ix >= width) {
                  continue;
                }
                const inputIndex = ((n * inChannels + ic) * height + iy) * width + ix;
                const weightIndex = ((oc * inChannels + ic) * kernelH + ky) * kernelW + kx;
                total += input.data[inputIndex] * weight.data[weightIndex];
              }
            }
          }
          out[((n * outChannels + oc) * outH + oy) * outW + ox] = total;
        }
      }
    }
  }
  return new Tensor(out, [batch, outChannels, outH, outW]);
}
export function pool2d(input, options = {}) {
  const kernel = options.kernel ?? 2;
  const stride = options.stride ?? kernel;
  const mode = options.mode ?? "max";
  if (input.rank !== 4) {
    throw new RangeError("pool2d requires NCHW input");
  }
  const [batch, channels, height, width] = input.shape;
  const outH = Math.floor((height - kernel) / stride) + 1;
  const outW = Math.floor((width - kernel) / stride) + 1;
  const out = new Float64Array(batch * channels * outH * outW);
  for (let n = 0; n < batch; n++) {
    for (let c = 0; c < channels; c++) {
      for (let oy = 0; oy < outH; oy++) {
        for (let ox = 0; ox < outW; ox++) {
          let best = -Infinity;
          let total = 0;
          for (let ky = 0; ky < kernel; ky++) {
            for (let kx = 0; kx < kernel; kx++) {
              const iy = oy * stride + ky;
              const ix = ox * stride + kx;
              const value = input.data[((n * channels + c) * height + iy) * width + ix];
              best = Math.max(best, value);
              total += value;
            }
          }
          const index = ((n * channels + c) * outH + oy) * outW + ox;
          out[index] = mode === "avg" ? total / (kernel * kernel) : best;
        }
      }
    }
  }
  return new Tensor(out, [batch, channels, outH, outW]);
}
export function upsampleNearest2d(input, scale = 2) {
  if (input.rank !== 4) {
    throw new RangeError("upsampleNearest2d requires NCHW input");
  }
  const [batch, channels, height, width] = input.shape;
  const outH = height * scale;
  const outW = width * scale;
  const out = new Float64Array(batch * channels * outH * outW);
  for (let n = 0; n < batch; n++) {
    for (let c = 0; c < channels; c++) {
      for (let oy = 0; oy < outH; oy++) {
        const iy = Math.floor(oy / scale);
        for (let ox = 0; ox < outW; ox++) {
          const ix = Math.floor(ox / scale);
          out[((n * channels + c) * outH + oy) * outW + ox] =
            input.data[((n * channels + c) * height + iy) * width + ix];
        }
      }
    }
  }
  return new Tensor(out, [batch, channels, outH, outW]);
}
export function pad2d(input, padding, value = 0) {
  if (input.rank !== 4) {
    throw new RangeError("pad2d requires NCHW input");
  }
  const [batch, channels, height, width] = input.shape;
  const outH = height + 2 * padding;
  const outW = width + 2 * padding;
  const out = new Float64Array(batch * channels * outH * outW).fill(value);
  for (let n = 0; n < batch; n++) {
    for (let c = 0; c < channels; c++) {
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          out[((n * channels + c) * outH + y + padding) * outW + x + padding] =
            input.data[((n * channels + c) * height + y) * width + x];
        }
      }
    }
  }
  return new Tensor(out, [batch, channels, outH, outW]);
}
export function groupNorm(input, groups = 4, eps = 1e-5) {
  if (input.rank !== 4) {
    throw new RangeError("groupNorm requires NCHW input");
  }
  const [batch, channels, height, width] = input.shape;
  if (channels % groups !== 0) {
    throw new RangeError("channels must divide evenly into groups");
  }
  const channelsPerGroup = channels / groups;
  const groupSize = channelsPerGroup * height * width;
  const out = new Float64Array(input.size);
  for (let n = 0; n < batch; n++) {
    for (let g = 0; g < groups; g++) {
      let mean = 0;
      for (let c = g * channelsPerGroup; c < (g + 1) * channelsPerGroup; c++) {
        for (let i = 0; i < height * width; i++) {
          mean += input.data[(n * channels + c) * height * width + i];
        }
      }
      mean /= groupSize;
      let variance = 0;
      for (let c = g * channelsPerGroup; c < (g + 1) * channelsPerGroup; c++) {
        for (let i = 0; i < height * width; i++) {
          const diff = input.data[(n * channels + c) * height * width + i] - mean;
          variance += diff * diff;
        }
      }
      variance /= groupSize;
      const invStd = 1 / Math.sqrt(variance + eps);
      for (let c = g * channelsPerGroup; c < (g + 1) * channelsPerGroup; c++) {
        for (let i = 0; i < height * width; i++) {
          const index = (n * channels + c) * height * width + i;
          out[index] = (input.data[index] - mean) * invStd;
        }
      }
    }
  }
  return new Tensor(out, input.shape);
}
export function arrayMean(values) {
  let total = 0;
  for (const value of values) {
    total += value;
  }
  return total / values.length;
}
export function arrayVariance(values) {
  const mean = arrayMean(values);
  let total = 0;
  for (const value of values) {
    total += (value - mean) ** 2;
  }
  return total / values.length;
}
export function arrayStd(values) {
  return Math.sqrt(arrayVariance(values));
}
export function dot(a, b) {
  if (a.length !== b.length) {
    throw new RangeError("dot length mismatch");
  }
  let total = 0;
  for (let i = 0; i < a.length; i++) {
    total += a[i] * b[i];
  }
  return total;
}
export function cosineSimilarity(a, b) {
  const denom = Math.sqrt(dot(a, a) * dot(b, b));
  if (denom === 0) {
    return 0;
  }
  return dot(a, b) / denom;
}
