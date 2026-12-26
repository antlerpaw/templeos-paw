import { shapeSize, stridesFor, broadcastShapes } from "./tensor.mjs";
export class Variable {
  constructor(data, shape, options = {}) {
    const values = data instanceof Float64Array ? data : Float64Array.from(data);
    if (values.length !== shapeSize(shape)) {
      throw new RangeError(`Variable data length does not match shape [${shape}]`);
    }
    this.data = values;
    this.shape = Array.from(shape);
    this.grad = new Float64Array(values.length);
    this.parents = options.parents ?? [];
    this.requiresGrad = options.requiresGrad ?? true;
    this.name = options.name ?? "";
  }
  static constant(data, shape) {
    return new Variable(data, shape, { requiresGrad: false });
  }
  static zeros(shape, options = {}) {
    return new Variable(new Float64Array(shapeSize(shape)), shape, options);
  }
  get size() {
    return this.data.length;
  }
  get rank() {
    return this.shape.length;
  }
  zeroGrad() {
    this.grad.fill(0);
    return this;
  }
  detach() {
    return Variable.constant(Float64Array.from(this.data), this.shape);
  }
  cloneData() {
    return Float64Array.from(this.data);
  }
  backward(seedGrad = null) {
    const order = [];
    const visited = new Set();
    const visit = (node) => {
      if (visited.has(node)) {
        return;
      }
      visited.add(node);
      for (const parent of node.parents) {
        visit(parent.variable);
      }
      order.push(node);
    };
    visit(this);
    if (seedGrad) {
      if (seedGrad.length !== this.size) {
        throw new RangeError("seed gradient length mismatch");
      }
      for (let i = 0; i < this.size; i++) {
        this.grad[i] += seedGrad[i];
      }
    } else {
      if (this.size !== 1) {
        throw new RangeError("backward without seed requires a scalar variable");
      }
      this.grad[0] += 1;
    }
    for (let i = order.length - 1; i >= 0; i--) {
      const node = order[i];
      for (const parent of node.parents) {
        if (!parent.variable.requiresGrad && parent.variable.parents.length === 0) {
          continue;
        }
        parent.backward(node.grad);
      }
    }
    return this;
  }
}
function makeVariable(data, shape, parents) {
  return new Variable(data, shape, { parents, requiresGrad: true });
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
function binaryOp(a, b, forward, gradA, gradB) {
  const outShape = broadcastShapes(a.shape, b.shape);
  const out = new Float64Array(shapeSize(outShape));
  for (let i = 0; i < out.length; i++) {
    const av = a.data[broadcastOffset(i, outShape, a.shape)];
    const bv = b.data[broadcastOffset(i, outShape, b.shape)];
    out[i] = forward(av, bv);
  }
  const parents = [
    {
      variable: a,
      backward: (upstream) => {
        for (let i = 0; i < out.length; i++) {
          const av = a.data[broadcastOffset(i, outShape, a.shape)];
          const bv = b.data[broadcastOffset(i, outShape, b.shape)];
          a.grad[broadcastOffset(i, outShape, a.shape)] += upstream[i] * gradA(av, bv, out[i]);
        }
      },
    },
    {
      variable: b,
      backward: (upstream) => {
        for (let i = 0; i < out.length; i++) {
          const av = a.data[broadcastOffset(i, outShape, a.shape)];
          const bv = b.data[broadcastOffset(i, outShape, b.shape)];
          b.grad[broadcastOffset(i, outShape, b.shape)] += upstream[i] * gradB(av, bv, out[i]);
        }
      },
    },
  ];
  return makeVariable(out, outShape, parents);
}
export function add(a, b) {
  return binaryOp(a, b, (x, y) => x + y, () => 1, () => 1);
}
export function sub(a, b) {
  return binaryOp(a, b, (x, y) => x - y, () => 1, () => -1);
}
export function mul(a, b) {
  return binaryOp(a, b, (x, y) => x * y, (x, y) => y, (x) => x);
}
export function div(a, b) {
  return binaryOp(a, b, (x, y) => x / y, (x, y) => 1 / y, (x, y) => -x / (y * y));
}
function unaryOp(a, forward, derivative) {
  const out = new Float64Array(a.size);
  for (let i = 0; i < a.size; i++) {
    out[i] = forward(a.data[i]);
  }
  const parents = [
    {
      variable: a,
      backward: (upstream) => {
        for (let i = 0; i < a.size; i++) {
          a.grad[i] += upstream[i] * derivative(a.data[i], out[i]);
        }
      },
    },
  ];
  return makeVariable(out, a.shape, parents);
}
export function neg(a) {
  return unaryOp(a, (x) => -x, () => -1);
}
export function scale(a, factor) {
  return unaryOp(a, (x) => x * factor, () => factor);
}
export function addScalar(a, value) {
  return unaryOp(a, (x) => x + value, () => 1);
}
export function relu(a) {
  return unaryOp(a, (x) => Math.max(0, x), (x) => (x > 0 ? 1 : 0));
}
export function leakyRelu(a, alpha = 0.01) {
  return unaryOp(a, (x) => (x > 0 ? x : alpha * x), (x) => (x > 0 ? 1 : alpha));
}
export function sigmoid(a) {
  return unaryOp(
    a,
    (x) => 1 / (1 + Math.exp(-x)),
    (x, y) => y * (1 - y),
  );
}
export function tanh(a) {
  return unaryOp(a, (x) => Math.tanh(x), (x, y) => 1 - y * y);
}
export function silu(a) {
  return unaryOp(
    a,
    (x) => x / (1 + Math.exp(-x)),
    (x) => {
      const s = 1 / (1 + Math.exp(-x));
      return s + x * s * (1 - s);
    },
  );
}
export function gelu(a) {
  return unaryOp(
    a,
    (x) => 0.5 * x * (1 + Math.tanh(Math.sqrt(2 / Math.PI) * (x + 0.044715 * x ** 3))),
    (x) => {
      const c = Math.sqrt(2 / Math.PI);
      const inner = c * (x + 0.044715 * x ** 3);
      const t = Math.tanh(inner);
      const dInner = c * (1 + 3 * 0.044715 * x * x);
      return 0.5 * (1 + t) + 0.5 * x * (1 - t * t) * dInner;
    },
  );
}
export function exp(a) {
  return unaryOp(a, (x) => Math.exp(x), (x, y) => y);
}
export function log(a) {
  return unaryOp(a, (x) => Math.log(x), (x) => 1 / x);
}
export function sqrtOp(a) {
  return unaryOp(a, (x) => Math.sqrt(x), (x, y) => 0.5 / y);
}
export function powConst(a, exponent) {
  return unaryOp(a, (x) => x ** exponent, (x) => exponent * x ** (exponent - 1));
}
export function clamp(a, min, max) {
  return unaryOp(
    a,
    (x) => Math.min(max, Math.max(min, x)),
    (x) => (x > min && x < max ? 1 : 0),
  );
}
export function activation(a, name = "silu") {
  if (name === "silu") {
    return silu(a);
  }
  if (name === "relu") {
    return relu(a);
  }
  if (name === "gelu") {
    return gelu(a);
  }
  if (name === "tanh") {
    return tanh(a);
  }
  if (name === "sigmoid") {
    return sigmoid(a);
  }
  if (name === "leaky_relu") {
    return leakyRelu(a);
  }
  if (name === "identity" || name === "none") {
    return scale(a, 1);
  }
  throw new RangeError(`unknown activation ${name}`);
}
export function reshape(a, shape) {
  if (shapeSize(shape) !== a.size) {
    throw new RangeError("reshape must preserve element count");
  }
  const out = Float64Array.from(a.data);
  const parents = [
    {
      variable: a,
      backward: (upstream) => {
        for (let i = 0; i < a.size; i++) {
          a.grad[i] += upstream[i];
        }
      },
    },
  ];
  return makeVariable(out, shape, parents);
}
export function transpose2d(a) {
  if (a.rank !== 2) {
    throw new RangeError("transpose2d requires rank 2");
  }
  const [rows, cols] = a.shape;
  const out = new Float64Array(a.size);
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      out[j * rows + i] = a.data[i * cols + j];
    }
  }
  const parents = [
    {
      variable: a,
      backward: (upstream) => {
        for (let i = 0; i < rows; i++) {
          for (let j = 0; j < cols; j++) {
            a.grad[i * cols + j] += upstream[j * rows + i];
          }
        }
      },
    },
  ];
  return makeVariable(out, [cols, rows], parents);
}
export function matmul(a, b) {
  if (a.rank !== 2 || b.rank !== 2) {
    throw new RangeError("matmul requires rank-2 variables");
  }
  const [rows, inner] = a.shape;
  const [innerB, cols] = b.shape;
  if (inner !== innerB) {
    throw new RangeError("matmul inner dimension mismatch");
  }
  const out = new Float64Array(rows * cols);
  for (let i = 0; i < rows; i++) {
    for (let k = 0; k < inner; k++) {
      const av = a.data[i * inner + k];
      for (let j = 0; j < cols; j++) {
        out[i * cols + j] += av * b.data[k * cols + j];
      }
    }
  }
  const parents = [
    {
      variable: a,
      backward: (upstream) => {
        for (let i = 0; i < rows; i++) {
          for (let k = 0; k < inner; k++) {
            let total = 0;
            for (let j = 0; j < cols; j++) {
              total += upstream[i * cols + j] * b.data[k * cols + j];
            }
            a.grad[i * inner + k] += total;
          }
        }
      },
    },
    {
      variable: b,
      backward: (upstream) => {
        for (let k = 0; k < inner; k++) {
          for (let j = 0; j < cols; j++) {
            let total = 0;
            for (let i = 0; i < rows; i++) {
              total += a.data[i * inner + k] * upstream[i * cols + j];
            }
            b.grad[k * cols + j] += total;
          }
        }
      },
    },
  ];
  return makeVariable(out, [rows, cols], parents);
}
export function addBias(a, bias) {
  if (a.rank !== 2 || bias.rank !== 1 || a.shape[1] !== bias.shape[0]) {
    throw new RangeError("addBias requires [N,D] and [D]");
  }
  const [rows, cols] = a.shape;
  const out = new Float64Array(a.size);
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      out[i * cols + j] = a.data[i * cols + j] + bias.data[j];
    }
  }
  const parents = [
    {
      variable: a,
      backward: (upstream) => {
        for (let i = 0; i < a.size; i++) {
          a.grad[i] += upstream[i];
        }
      },
    },
    {
      variable: bias,
      backward: (upstream) => {
        for (let i = 0; i < rows; i++) {
          for (let j = 0; j < cols; j++) {
            bias.grad[j] += upstream[i * cols + j];
          }
        }
      },
    },
  ];
  return makeVariable(out, a.shape, parents);
}
export function scaleRows(a, factors) {
  if (a.rank !== 2 || factors.length !== a.shape[0]) {
    throw new RangeError("scaleRows requires [N,D] and N factors");
  }
  const [rows, cols] = a.shape;
  const out = new Float64Array(a.size);
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      out[i * cols + j] = a.data[i * cols + j] * factors[i];
    }
  }
  const parents = [
    {
      variable: a,
      backward: (upstream) => {
        for (let i = 0; i < rows; i++) {
          for (let j = 0; j < cols; j++) {
            a.grad[i * cols + j] += upstream[i * cols + j] * factors[i];
          }
        }
      },
    },
  ];
  return makeVariable(out, a.shape, parents);
}
export function addRowsConstant(a, constant) {
  if (constant.length !== a.size) {
    throw new RangeError("addRowsConstant length mismatch");
  }
  const out = new Float64Array(a.size);
  for (let i = 0; i < a.size; i++) {
    out[i] = a.data[i] + constant[i];
  }
  const parents = [
    {
      variable: a,
      backward: (upstream) => {
        for (let i = 0; i < a.size; i++) {
          a.grad[i] += upstream[i];
        }
      },
    },
  ];
  return makeVariable(out, a.shape, parents);
}
export function concatCols(variables) {
  if (variables.length === 0) {
    throw new RangeError("concatCols requires variables");
  }
  const rows = variables[0].shape[0];
  let cols = 0;
  for (const variable of variables) {
    if (variable.rank !== 2 || variable.shape[0] !== rows) {
      throw new RangeError("concatCols requires matching [N,D] variables");
    }
    cols += variable.shape[1];
  }
  const out = new Float64Array(rows * cols);
  let offset = 0;
  for (const variable of variables) {
    const width = variable.shape[1];
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < width; j++) {
        out[i * cols + offset + j] = variable.data[i * width + j];
      }
    }
    offset += width;
  }
  const parents = variables.map((variable, index) => {
    let start = 0;
    for (let k = 0; k < index; k++) {
      start += variables[k].shape[1];
    }
    const width = variable.shape[1];
    return {
      variable,
      backward: (upstream) => {
        for (let i = 0; i < rows; i++) {
          for (let j = 0; j < width; j++) {
            variable.grad[i * width + j] += upstream[i * cols + start + j];
          }
        }
      },
    };
  });
  return makeVariable(out, [rows, cols], parents);
}
export function sliceCols(a, start, end) {
  if (a.rank !== 2 || start < 0 || end > a.shape[1] || end <= start) {
    throw new RangeError("invalid sliceCols range");
  }
  const [rows, cols] = a.shape;
  const width = end - start;
  const out = new Float64Array(rows * width);
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < width; j++) {
      out[i * width + j] = a.data[i * cols + start + j];
    }
  }
  const parents = [
    {
      variable: a,
      backward: (upstream) => {
        for (let i = 0; i < rows; i++) {
          for (let j = 0; j < width; j++) {
            a.grad[i * cols + start + j] += upstream[i * width + j];
          }
        }
      },
    },
  ];
  return makeVariable(out, [rows, width], parents);
}
export function sumAll(a) {
  let total = 0;
  for (const value of a.data) {
    total += value;
  }
  const parents = [
    {
      variable: a,
      backward: (upstream) => {
        for (let i = 0; i < a.size; i++) {
          a.grad[i] += upstream[0];
        }
      },
    },
  ];
  return makeVariable(new Float64Array([total]), [1], parents);
}
export function meanAll(a) {
  return scale(sumAll(a), 1 / a.size);
}
export function mseLoss(prediction, target) {
  if (prediction.size !== target.length) {
    throw new RangeError("mseLoss target length mismatch");
  }
  let total = 0;
  for (let i = 0; i < prediction.size; i++) {
    const diff = prediction.data[i] - target[i];
    total += diff * diff;
  }
  const loss = total / prediction.size;
  const parents = [
    {
      variable: prediction,
      backward: (upstream) => {
        for (let i = 0; i < prediction.size; i++) {
          const diff = prediction.data[i] - target[i];
          prediction.grad[i] += upstream[0] * (2 * diff) / prediction.size;
        }
      },
    },
  ];
  return makeVariable(new Float64Array([loss]), [1], parents);
}
export function weightedMseLoss(prediction, target, rowWeights, rowWidth) {
  if (prediction.size !== target.length) {
    throw new RangeError("weightedMseLoss target length mismatch");
  }
  if (prediction.size !== rowWeights.length * rowWidth) {
    throw new RangeError("weightedMseLoss row shape mismatch");
  }
  let total = 0;
  let weightTotal = 0;
  for (let row = 0; row < rowWeights.length; row++) {
    weightTotal += rowWeights[row];
    for (let j = 0; j < rowWidth; j++) {
      const index = row * rowWidth + j;
      const diff = prediction.data[index] - target[index];
      total += rowWeights[row] * diff * diff;
    }
  }
  const denominator = Math.max(weightTotal * rowWidth, 1e-12);
  const parents = [
    {
      variable: prediction,
      backward: (upstream) => {
        for (let row = 0; row < rowWeights.length; row++) {
          for (let j = 0; j < rowWidth; j++) {
            const index = row * rowWidth + j;
            const diff = prediction.data[index] - target[index];
            prediction.grad[index] += upstream[0] * rowWeights[row] * 2 * diff / denominator;
          }
        }
      },
    },
  ];
  return makeVariable(new Float64Array([total / denominator]), [1], parents);
}
export function huberLoss(prediction, target, delta = 1) {
  let total = 0;
  for (let i = 0; i < prediction.size; i++) {
    const diff = prediction.data[i] - target[i];
    const absolute = Math.abs(diff);
    total += absolute <= delta ? 0.5 * diff * diff : delta * (absolute - 0.5 * delta);
  }
  const parents = [
    {
      variable: prediction,
      backward: (upstream) => {
        for (let i = 0; i < prediction.size; i++) {
          const diff = prediction.data[i] - target[i];
          const derivative = Math.abs(diff) <= delta ? diff : delta * Math.sign(diff);
          prediction.grad[i] += upstream[0] * derivative / prediction.size;
        }
      },
    },
  ];
  return makeVariable(new Float64Array([total / prediction.size]), [1], parents);
}
export function layerNorm(a, gamma = null, beta = null, eps = 1e-5) {
  if (a.rank !== 2) {
    throw new RangeError("layerNorm requires [N,D]");
  }
  const [rows, cols] = a.shape;
  const out = new Float64Array(a.size);
  const means = new Float64Array(rows);
  const invStds = new Float64Array(rows);
  const normalized = new Float64Array(a.size);
  for (let i = 0; i < rows; i++) {
    let mean = 0;
    for (let j = 0; j < cols; j++) {
      mean += a.data[i * cols + j];
    }
    mean /= cols;
    let variance = 0;
    for (let j = 0; j < cols; j++) {
      variance += (a.data[i * cols + j] - mean) ** 2;
    }
    variance /= cols;
    const invStd = 1 / Math.sqrt(variance + eps);
    means[i] = mean;
    invStds[i] = invStd;
    for (let j = 0; j < cols; j++) {
      const value = (a.data[i * cols + j] - mean) * invStd;
      normalized[i * cols + j] = value;
      const g = gamma ? gamma.data[j] : 1;
      const b = beta ? beta.data[j] : 0;
      out[i * cols + j] = value * g + b;
    }
  }
  const parents = [
    {
      variable: a,
      backward: (upstream) => {
        for (let i = 0; i < rows; i++) {
          let sumGrad = 0;
          let sumGradNorm = 0;
          for (let j = 0; j < cols; j++) {
            const g = gamma ? gamma.data[j] : 1;
            const gradNorm = upstream[i * cols + j] * g;
            sumGrad += gradNorm;
            sumGradNorm += gradNorm * normalized[i * cols + j];
          }
          for (let j = 0; j < cols; j++) {
            const g = gamma ? gamma.data[j] : 1;
            const gradNorm = upstream[i * cols + j] * g;
            const term = cols * gradNorm - sumGrad - normalized[i * cols + j] * sumGradNorm;
            a.grad[i * cols + j] += invStds[i] * term / cols;
          }
        }
      },
    },
  ];
  if (gamma) {
    parents.push({
      variable: gamma,
      backward: (upstream) => {
        for (let i = 0; i < rows; i++) {
          for (let j = 0; j < cols; j++) {
            gamma.grad[j] += upstream[i * cols + j] * normalized[i * cols + j];
          }
        }
      },
    });
  }
  if (beta) {
    parents.push({
      variable: beta,
      backward: (upstream) => {
        for (let i = 0; i < rows; i++) {
          for (let j = 0; j < cols; j++) {
            beta.grad[j] += upstream[i * cols + j];
          }
        }
      },
    });
  }
  return makeVariable(out, a.shape, parents);
}
export function softmaxRows(a) {
  if (a.rank !== 2) {
    throw new RangeError("softmaxRows requires [N,D]");
  }
  const [rows, cols] = a.shape;
  const out = new Float64Array(a.size);
  for (let i = 0; i < rows; i++) {
    let maximum = -Infinity;
    for (let j = 0; j < cols; j++) {
      maximum = Math.max(maximum, a.data[i * cols + j]);
    }
    let total = 0;
    for (let j = 0; j < cols; j++) {
      out[i * cols + j] = Math.exp(a.data[i * cols + j] - maximum);
      total += out[i * cols + j];
    }
    for (let j = 0; j < cols; j++) {
      out[i * cols + j] /= total;
    }
  }
  const parents = [
    {
      variable: a,
      backward: (upstream) => {
        for (let i = 0; i < rows; i++) {
          let dot = 0;
          for (let j = 0; j < cols; j++) {
            dot += upstream[i * cols + j] * out[i * cols + j];
          }
          for (let j = 0; j < cols; j++) {
            a.grad[i * cols + j] += out[i * cols + j] * (upstream[i * cols + j] - dot);
          }
        }
      },
    },
  ];
  return makeVariable(out, a.shape, parents);
}
export function conv2dVar(input, weight, bias = null, options = {}) {
  const stride = options.stride ?? 1;
  const padding = options.padding ?? 0;
  if (input.rank !== 4 || weight.rank !== 4) {
    throw new RangeError("conv2dVar requires NCHW and OIHW");
  }
  const [batch, inChannels, height, width] = input.shape;
  const [outChannels, weightIn, kernelH, kernelW] = weight.shape;
  if (weightIn !== inChannels) {
    throw new RangeError("conv2dVar channel mismatch");
  }
  const outH = Math.floor((height + 2 * padding - kernelH) / stride) + 1;
  const outW = Math.floor((width + 2 * padding - kernelW) / stride) + 1;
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
                total += input.data[((n * inChannels + ic) * height + iy) * width + ix] *
                  weight.data[((oc * inChannels + ic) * kernelH + ky) * kernelW + kx];
              }
            }
          }
          out[((n * outChannels + oc) * outH + oy) * outW + ox] = total;
        }
      }
    }
  }
  const parents = [
    {
      variable: input,
      backward: (upstream) => {
        for (let n = 0; n < batch; n++) {
          for (let oc = 0; oc < outChannels; oc++) {
            for (let oy = 0; oy < outH; oy++) {
              for (let ox = 0; ox < outW; ox++) {
                const gradOut = upstream[((n * outChannels + oc) * outH + oy) * outW + ox];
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
                      input.grad[((n * inChannels + ic) * height + iy) * width + ix] +=
                        gradOut * weight.data[((oc * inChannels + ic) * kernelH + ky) * kernelW + kx];
                    }
                  }
                }
              }
            }
          }
        }
      },
    },
    {
      variable: weight,
      backward: (upstream) => {
        for (let n = 0; n < batch; n++) {
          for (let oc = 0; oc < outChannels; oc++) {
            for (let oy = 0; oy < outH; oy++) {
              for (let ox = 0; ox < outW; ox++) {
                const gradOut = upstream[((n * outChannels + oc) * outH + oy) * outW + ox];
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
                      weight.grad[((oc * inChannels + ic) * kernelH + ky) * kernelW + kx] +=
                        gradOut * input.data[((n * inChannels + ic) * height + iy) * width + ix];
                    }
                  }
                }
              }
            }
          }
        }
      },
    },
  ];
  if (bias) {
    parents.push({
      variable: bias,
      backward: (upstream) => {
        for (let n = 0; n < batch; n++) {
          for (let oc = 0; oc < outChannels; oc++) {
            for (let i = 0; i < outH * outW; i++) {
              bias.grad[oc] += upstream[(n * outChannels + oc) * outH * outW + i];
            }
          }
        }
      },
    });
  }
  return makeVariable(out, [batch, outChannels, outH, outW], parents);
}
export function addChannelBias(input, channelValues) {
  if (input.rank !== 4 || channelValues.rank !== 2) {
    throw new RangeError("addChannelBias requires [N,C,H,W] and [N,C]");
  }
  const [batch, channels, height, width] = input.shape;
  if (channelValues.shape[0] !== batch || channelValues.shape[1] !== channels) {
    throw new RangeError("addChannelBias shape mismatch");
  }
  const out = new Float64Array(input.size);
  for (let n = 0; n < batch; n++) {
    for (let c = 0; c < channels; c++) {
      for (let i = 0; i < height * width; i++) {
        const index = (n * channels + c) * height * width + i;
        out[index] = input.data[index] + channelValues.data[n * channels + c];
      }
    }
  }
  const parents = [
    {
      variable: input,
      backward: (upstream) => {
        for (let i = 0; i < input.size; i++) {
          input.grad[i] += upstream[i];
        }
      },
    },
    {
      variable: channelValues,
      backward: (upstream) => {
        for (let n = 0; n < batch; n++) {
          for (let c = 0; c < channels; c++) {
            let total = 0;
            for (let i = 0; i < height * width; i++) {
              total += upstream[(n * channels + c) * height * width + i];
            }
            channelValues.grad[n * channels + c] += total;
          }
        }
      },
    },
  ];
  return makeVariable(out, input.shape, parents);
}
export function upsampleNearestVar(input, scaleFactor = 2) {
  if (input.rank !== 4) {
    throw new RangeError("upsampleNearestVar requires NCHW");
  }
  const [batch, channels, height, width] = input.shape;
  const outH = height * scaleFactor;
  const outW = width * scaleFactor;
  const out = new Float64Array(batch * channels * outH * outW);
  for (let n = 0; n < batch; n++) {
    for (let c = 0; c < channels; c++) {
      for (let oy = 0; oy < outH; oy++) {
        for (let ox = 0; ox < outW; ox++) {
          out[((n * channels + c) * outH + oy) * outW + ox] =
            input.data[((n * channels + c) * height + Math.floor(oy / scaleFactor)) * width +
              Math.floor(ox / scaleFactor)];
        }
      }
    }
  }
  const parents = [
    {
      variable: input,
      backward: (upstream) => {
        for (let n = 0; n < batch; n++) {
          for (let c = 0; c < channels; c++) {
            for (let oy = 0; oy < outH; oy++) {
              for (let ox = 0; ox < outW; ox++) {
                input.grad[((n * channels + c) * height + Math.floor(oy / scaleFactor)) * width +
                  Math.floor(ox / scaleFactor)] +=
                  upstream[((n * channels + c) * outH + oy) * outW + ox];
              }
            }
          }
        }
      },
    },
  ];
  return makeVariable(out, [batch, channels, outH, outW], parents);
}
export function concatChannels(variables) {
  if (variables.length === 0) {
    throw new RangeError("concatChannels requires variables");
  }
  const [batch, , height, width] = variables[0].shape;
  let channels = 0;
  for (const variable of variables) {
    if (variable.rank !== 4 || variable.shape[0] !== batch) {
      throw new RangeError("concatChannels batch mismatch");
    }
    if (variable.shape[2] !== height || variable.shape[3] !== width) {
      throw new RangeError("concatChannels spatial mismatch");
    }
    channels += variable.shape[1];
  }
  const out = new Float64Array(batch * channels * height * width);
  let channelOffset = 0;
  for (const variable of variables) {
    const count = variable.shape[1];
    for (let n = 0; n < batch; n++) {
      for (let c = 0; c < count; c++) {
        for (let i = 0; i < height * width; i++) {
          out[(n * channels + channelOffset + c) * height * width + i] =
            variable.data[(n * count + c) * height * width + i];
        }
      }
    }
    channelOffset += count;
  }
  const parents = variables.map((variable, index) => {
    let start = 0;
    for (let k = 0; k < index; k++) {
      start += variables[k].shape[1];
    }
    const count = variable.shape[1];
    return {
      variable,
      backward: (upstream) => {
        for (let n = 0; n < batch; n++) {
          for (let c = 0; c < count; c++) {
            for (let i = 0; i < height * width; i++) {
              variable.grad[(n * count + c) * height * width + i] +=
                upstream[(n * channels + start + c) * height * width + i];
            }
          }
        }
      },
    };
  });
  return makeVariable(out, [batch, channels, height, width], parents);
}
export function embeddingLookup(table, indices) {
  if (table.rank !== 2) {
    throw new RangeError("embeddingLookup table must be [vocab, dim]");
  }
  const [vocab, dim] = table.shape;
  const out = new Float64Array(indices.length * dim);
  for (let row = 0; row < indices.length; row++) {
    const index = indices[row];
    if (!Number.isInteger(index) || index < 0 || index >= vocab) {
      throw new RangeError(`embedding index ${index} out of range`);
    }
    for (let j = 0; j < dim; j++) {
      out[row * dim + j] = table.data[index * dim + j];
    }
  }
  const parents = [
    {
      variable: table,
      backward: (upstream) => {
        for (let row = 0; row < indices.length; row++) {
          const index = indices[row];
          for (let j = 0; j < dim; j++) {
            table.grad[index * dim + j] += upstream[row * dim + j];
          }
        }
      },
    },
  ];
  return makeVariable(out, [indices.length, dim], parents);
}
export function gradNorm(variables) {
  let total = 0;
  for (const variable of variables) {
    for (const value of variable.grad) {
      total += value * value;
    }
  }
  return Math.sqrt(total);
}
export function clipGradNorm(variables, maxNorm) {
  const norm = gradNorm(variables);
  if (norm > maxNorm && norm > 0) {
    const factor = maxNorm / norm;
    for (const variable of variables) {
      for (let i = 0; i < variable.grad.length; i++) {
        variable.grad[i] *= factor;
      }
    }
  }
  return norm;
}
export function zeroGrads(variables) {
  for (const variable of variables) {
    variable.zeroGrad();
  }
}
