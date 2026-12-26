import { Variable, customOp } from "./autograd.mjs";

export function sigmoidScalar(x) {
  if (x >= 0) return 1 / (1 + Math.exp(-x));
  const e = Math.exp(x);
  return e / (1 + e);
}
export function tanhScalar(x) {
  return Math.tanh(x);
}
export function reluScalar(x) {
  return x > 0 ? x : 0;
}
export function leakyReluScalar(x, alpha = 0.01) {
  return x > 0 ? x : alpha * x;
}
export function eluScalar(x, alpha = 1) {
  return x > 0 ? x : alpha * (Math.exp(x) - 1);
}
export function geluScalar(x) {
  const c = Math.sqrt(2 / Math.PI);
  return 0.5 * x * (1 + Math.tanh(c * (x + 0.044715 * x * x * x)));
}
export function geluDerivative(x) {
  const c = Math.sqrt(2 / Math.PI);
  const inner = c * (x + 0.044715 * x * x * x);
  const t = Math.tanh(inner);
  const dInner = c * (1 + 3 * 0.044715 * x * x);
  return 0.5 * (1 + t) + 0.5 * x * (1 - t * t) * dInner;
}
export function swishScalar(x, beta = 1) {
  return x * sigmoidScalar(beta * x);
}
export function softplusScalar(x) {
  if (x > 30) return x;
  if (x < -30) return Math.exp(x);
  return Math.log1p(Math.exp(x));
}
export function mishScalar(x) {
  return x * Math.tanh(softplusScalar(x));
}
function elementwise(input, forward, derivative) {
  const x = input instanceof Variable ? input : Variable.from(input);
  const out = new Float64Array(x.size);
  for (let i = 0; i < x.size; i++) out[i] = forward(x.data[i]);
  return customOp([x], out, x.shape, [
    (g) => {
      const grad = new Float64Array(x.size);
      for (let i = 0; i < x.size; i++) grad[i] = g[i] * derivative(x.data[i], out[i]);
      return grad;
    },
  ]);
}
export function relu(x) {
  return elementwise(x, reluScalar, (v) => (v > 0 ? 1 : 0));
}
export function leakyRelu(x, alpha = 0.01) {
  return elementwise(x, (v) => leakyReluScalar(v, alpha), (v) => (v > 0 ? 1 : alpha));
}
export function elu(x, alpha = 1) {
  return elementwise(
    x,
    (v) => eluScalar(v, alpha),
    (v, out) => (v > 0 ? 1 : out + alpha),
  );
}
export function sigmoid(x) {
  return elementwise(x, sigmoidScalar, (v, out) => out * (1 - out));
}
export function tanh(x) {
  return elementwise(x, tanhScalar, (v, out) => 1 - out * out);
}
export function gelu(x) {
  return elementwise(x, geluScalar, (v) => geluDerivative(v));
}
export function swish(x, beta = 1) {
  return elementwise(
    x,
    (v) => swishScalar(v, beta),
    (v, out) => {
      const s = sigmoidScalar(beta * v);
      return s + beta * v * s * (1 - s);
    },
  );
}
export function softplus(x) {
  return elementwise(x, softplusScalar, (v) => sigmoidScalar(v));
}
export function mish(x) {
  return elementwise(x, mishScalar, (v) => {
    const sp = softplusScalar(v);
    const t = Math.tanh(sp);
    return t + v * (1 - t * t) * sigmoidScalar(v);
  });
}
export function softmaxRows(input) {
  const x = input instanceof Variable ? input : Variable.from(input);
  if (x.ndim !== 2) throw new RangeError("softmaxRows needs a 2D input");
  const [rows, cols] = x.shape;
  const out = new Float64Array(x.size);
  for (let i = 0; i < rows; i++) {
    let max = -Infinity;
    for (let j = 0; j < cols; j++) max = Math.max(max, x.data[i * cols + j]);
    let sum = 0;
    for (let j = 0; j < cols; j++) {
      out[i * cols + j] = Math.exp(x.data[i * cols + j] - max);
      sum += out[i * cols + j];
    }
    for (let j = 0; j < cols; j++) out[i * cols + j] /= sum;
  }
  return customOp([x], out, x.shape, [
    (g) => {
      const grad = new Float64Array(x.size);
      for (let i = 0; i < rows; i++) {
        let dot = 0;
        for (let j = 0; j < cols; j++) dot += g[i * cols + j] * out[i * cols + j];
        for (let j = 0; j < cols; j++) {
          grad[i * cols + j] = out[i * cols + j] * (g[i * cols + j] - dot);
        }
      }
      return grad;
    },
  ]);
}
export function logSoftmaxRows(input) {
  const x = input instanceof Variable ? input : Variable.from(input);
  if (x.ndim !== 2) throw new RangeError("logSoftmaxRows needs a 2D input");
  const [rows, cols] = x.shape;
  const out = new Float64Array(x.size);
  const probs = new Float64Array(x.size);
  for (let i = 0; i < rows; i++) {
    let max = -Infinity;
    for (let j = 0; j < cols; j++) max = Math.max(max, x.data[i * cols + j]);
    let sum = 0;
    for (let j = 0; j < cols; j++) sum += Math.exp(x.data[i * cols + j] - max);
    const logSum = max + Math.log(sum);
    for (let j = 0; j < cols; j++) {
      out[i * cols + j] = x.data[i * cols + j] - logSum;
      probs[i * cols + j] = Math.exp(out[i * cols + j]);
    }
  }
  return customOp([x], out, x.shape, [
    (g) => {
      const grad = new Float64Array(x.size);
      for (let i = 0; i < rows; i++) {
        let rowSum = 0;
        for (let j = 0; j < cols; j++) rowSum += g[i * cols + j];
        for (let j = 0; j < cols; j++) {
          grad[i * cols + j] = g[i * cols + j] - probs[i * cols + j] * rowSum;
        }
      }
      return grad;
    },
  ]);
}
export function softmaxArray(values) {
  const max = Math.max(...values);
  const exps = values.map((v) => Math.exp(v - max));
  const sum = exps.reduce((a, b) => a + b, 0);
  return exps.map((v) => v / sum);
}
export const ACTIVATIONS = {
  relu: (x) => relu(x),
  sigmoid: (x) => sigmoid(x),
  tanh: (x) => tanh(x),
  gelu: (x) => gelu(x),
  leakyRelu: (x) => leakyRelu(x),
  elu: (x) => elu(x),
  swish: (x) => swish(x),
  softplus: (x) => softplus(x),
  mish: (x) => mish(x),
  identity: (x) => x,
  linear: (x) => x,
  softmax: (x) => softmaxRows(x),
};
export function applyActivation(name, x) {
  const fn = ACTIVATIONS[name];
  if (!fn) throw new RangeError(`unknown activation: ${name}`);
  return fn(x);
}
export function activationScalar(name, x) {
  switch (name) {
    case "relu": return reluScalar(x);
    case "sigmoid": return sigmoidScalar(x);
    case "tanh": return tanhScalar(x);
    case "gelu": return geluScalar(x);
    case "leakyRelu": return leakyReluScalar(x);
    case "elu": return eluScalar(x);
    case "swish": return swishScalar(x);
    case "softplus": return softplusScalar(x);
    case "mish": return mishScalar(x);
    case "identity":
    case "linear": return x;
    default: throw new RangeError(`unknown activation: ${name}`);
  }
}
