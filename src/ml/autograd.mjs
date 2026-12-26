import { Tensor, broadcastShapes, broadcastOffset, numel, unravelIndex, ravelIndex } from "./tensor.mjs";

let nextVariableId = 1;
export class Variable {
  constructor(data, shape, options = {}) {
    this.id = nextVariableId++;
    this.shape = Array.from(shape);
    this.data = data instanceof Float64Array ? data : Float64Array.from(data);
    if (this.data.length !== numel(this.shape)) {
      throw new RangeError(`data length ${this.data.length} does not match shape [${shape}]`);
    }
    this.grad = new Float64Array(this.data.length);
    this.parents = options.parents ?? [];
    this.requiresGrad = options.requiresGrad ?? this.parents.length > 0;
    this.name = options.name ?? "";
  }
  static from(nested, options = {}) {
    if (nested instanceof Variable) return nested;
    const tensor = nested instanceof Tensor ? nested : Tensor.from(nested);
    return new Variable(Float64Array.from(tensor.data), tensor.shape, options);
  }
  static scalar(value, options = {}) {
    return new Variable([value], [], options);
  }
  static zeros(shape, options = {}) {
    return new Variable(new Float64Array(numel(shape)), shape, options);
  }
  static ones(shape, options = {}) {
    return new Variable(new Float64Array(numel(shape)).fill(1), shape, options);
  }
  static parameter(data, shape, name = "") {
    return new Variable(data, shape, { requiresGrad: true, name });
  }
  get size() {
    return this.data.length;
  }
  get ndim() {
    return this.shape.length;
  }
  item() {
    if (this.size !== 1) throw new RangeError("item() requires a single element");
    return this.data[0];
  }
  toTensor() {
    return new Tensor(Float64Array.from(this.data), this.shape);
  }
  toArray() {
    return this.toTensor().toArray();
  }
  zeroGrad() {
    this.grad.fill(0);
    return this;
  }
  detach() {
    return new Variable(Float64Array.from(this.data), this.shape, { name: this.name });
  }
  backward(seedGrad = null) {
    const order = [];
    const visited = new Set();
    const visit = (node) => {
      if (visited.has(node.id)) return;
      visited.add(node.id);
      for (const parent of node.parents) visit(parent.variable);
      order.push(node);
    };
    visit(this);
    if (seedGrad === null) {
      if (this.size !== 1) throw new RangeError("backward on non-scalar needs seedGrad");
      this.grad[0] += 1;
    } else {
      const seed = seedGrad instanceof Float64Array ? seedGrad : Float64Array.from(seedGrad);
      if (seed.length !== this.size) throw new RangeError("seedGrad length mismatch");
      for (let i = 0; i < this.size; i++) this.grad[i] += seed[i];
    }
    for (let i = order.length - 1; i >= 0; i--) {
      const node = order[i];
      for (const parent of node.parents) {
        const contribution = parent.backward(node.grad);
        if (contribution.length !== parent.variable.size) {
          throw new RangeError("backward contribution size mismatch");
        }
        for (let j = 0; j < contribution.length; j++) {
          parent.variable.grad[j] += contribution[j];
        }
      }
    }
    return this;
  }
}
export function isVariable(value) {
  return value instanceof Variable;
}
function asVariable(value) {
  return value instanceof Variable ? value : Variable.from(value);
}
export function reduceGradToShape(grad, gradShape, targetShape) {
  if (gradShape.length === targetShape.length && gradShape.every((d, i) => d === targetShape[i])) {
    return Float64Array.from(grad);
  }
  const out = new Float64Array(numel(targetShape));
  for (let flat = 0; flat < grad.length; flat++) {
    const coords = unravelIndex(flat, gradShape);
    out[broadcastOffset(coords, targetShape, gradShape)] += grad[flat];
  }
  return out;
}
function binaryOp(aInput, bInput, forward, gradA, gradB) {
  const a = asVariable(aInput);
  const b = asVariable(bInput);
  const outShape = broadcastShapes(a.shape, b.shape);
  const out = new Float64Array(numel(outShape));
  for (let flat = 0; flat < out.length; flat++) {
    const coords = unravelIndex(flat, outShape);
    const av = a.data[broadcastOffset(coords, a.shape, outShape)];
    const bv = b.data[broadcastOffset(coords, b.shape, outShape)];
    out[flat] = forward(av, bv);
  }
  const parents = [];
  if (a.requiresGrad) {
    parents.push({
      variable: a,
      backward: (g) => {
        const full = new Float64Array(g.length);
        for (let flat = 0; flat < g.length; flat++) {
          const coords = unravelIndex(flat, outShape);
          const av = a.data[broadcastOffset(coords, a.shape, outShape)];
          const bv = b.data[broadcastOffset(coords, b.shape, outShape)];
          full[flat] = g[flat] * gradA(av, bv, out[flat]);
        }
        return reduceGradToShape(full, outShape, a.shape);
      },
    });
  }
  if (b.requiresGrad) {
    parents.push({
      variable: b,
      backward: (g) => {
        const full = new Float64Array(g.length);
        for (let flat = 0; flat < g.length; flat++) {
          const coords = unravelIndex(flat, outShape);
          const av = a.data[broadcastOffset(coords, a.shape, outShape)];
          const bv = b.data[broadcastOffset(coords, b.shape, outShape)];
          full[flat] = g[flat] * gradB(av, bv, out[flat]);
        }
        return reduceGradToShape(full, outShape, b.shape);
      },
    });
  }
  return new Variable(out, outShape, { parents });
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
export function powVar(a, b) {
  return binaryOp(
    a,
    b,
    (x, y) => x ** y,
    (x, y) => y * x ** (y - 1),
    (x, y) => x ** y * Math.log(x),
  );
}
function unaryOp(input, forward, derivative) {
  const x = asVariable(input);
  const out = new Float64Array(x.size);
  for (let i = 0; i < x.size; i++) out[i] = forward(x.data[i]);
  const parents = [];
  if (x.requiresGrad) {
    parents.push({
      variable: x,
      backward: (g) => {
        const grad = new Float64Array(x.size);
        for (let i = 0; i < x.size; i++) grad[i] = g[i] * derivative(x.data[i], out[i]);
        return grad;
      },
    });
  }
  return new Variable(out, x.shape, { parents });
}
export function neg(x) {
  return unaryOp(x, (v) => -v, () => -1);
}
export function expVar(x) {
  return unaryOp(x, (v) => Math.exp(v), (v, out) => out);
}
export function logVar(x) {
  return unaryOp(x, (v) => Math.log(v), (v) => 1 / v);
}
export function sqrtVar(x) {
  return unaryOp(x, (v) => Math.sqrt(v), (v) => 0.5 / Math.sqrt(v));
}
export function squareVar(x) {
  return unaryOp(x, (v) => v * v, (v) => 2 * v);
}
export function absVar(x) {
  return unaryOp(x, (v) => Math.abs(v), (v) => (v > 0 ? 1 : v < 0 ? -1 : 0));
}
export function scale(x, factor) {
  return unaryOp(x, (v) => v * factor, () => factor);
}
export function addScalar(x, offset) {
  return unaryOp(x, (v) => v + offset, () => 1);
}
export function powScalar(x, exponent) {
  return unaryOp(x, (v) => v ** exponent, (v) => exponent * v ** (exponent - 1));
}
export function clipVar(x, min, max) {
  return unaryOp(
    x,
    (v) => Math.min(max, Math.max(min, v)),
    (v) => (v > min && v < max ? 1 : 0),
  );
}
export function matmul(aInput, bInput) {
  const a = asVariable(aInput);
  const b = asVariable(bInput);
  if (a.ndim !== 2 || b.ndim !== 2) throw new RangeError("autograd matmul needs matrices");
  const [m, k] = a.shape;
  const [k2, n] = b.shape;
  if (k !== k2) throw new RangeError(`matmul inner dims ${k} and ${k2} differ`);
  const out = new Float64Array(m * n);
  for (let i = 0; i < m; i++) {
    for (let p = 0; p < k; p++) {
      const av = a.data[i * k + p];
      if (av === 0) continue;
      for (let j = 0; j < n; j++) out[i * n + j] += av * b.data[p * n + j];
    }
  }
  const parents = [];
  if (a.requiresGrad) {
    parents.push({
      variable: a,
      backward: (g) => {
        const grad = new Float64Array(m * k);
        for (let i = 0; i < m; i++) {
          for (let j = 0; j < n; j++) {
            const gv = g[i * n + j];
            if (gv === 0) continue;
            for (let p = 0; p < k; p++) grad[i * k + p] += gv * b.data[p * n + j];
          }
        }
        return grad;
      },
    });
  }
  if (b.requiresGrad) {
    parents.push({
      variable: b,
      backward: (g) => {
        const grad = new Float64Array(k * n);
        for (let i = 0; i < m; i++) {
          for (let p = 0; p < k; p++) {
            const av = a.data[i * k + p];
            if (av === 0) continue;
            for (let j = 0; j < n; j++) grad[p * n + j] += av * g[i * n + j];
          }
        }
        return grad;
      },
    });
  }
  return new Variable(out, [m, n], { parents });
}
export function transposeVar(input, axes = null) {
  const x = asVariable(input);
  const order = axes ?? x.shape.map((_, i) => x.ndim - 1 - i);
  const outShape = order.map((a) => x.shape[a]);
  const out = new Float64Array(x.size);
  for (let flat = 0; flat < x.size; flat++) {
    const coords = unravelIndex(flat, x.shape);
    out[ravelIndex(order.map((a) => coords[a]), outShape)] = x.data[flat];
  }
  const parents = [];
  if (x.requiresGrad) {
    parents.push({
      variable: x,
      backward: (g) => {
        const grad = new Float64Array(x.size);
        for (let flat = 0; flat < x.size; flat++) {
          const coords = unravelIndex(flat, x.shape);
          grad[flat] = g[ravelIndex(order.map((a) => coords[a]), outShape)];
        }
        return grad;
      },
    });
  }
  return new Variable(out, outShape, { parents });
}
export function reshapeVar(input, shape) {
  const x = asVariable(input);
  const target = Array.from(shape);
  const unknown = target.indexOf(-1);
  if (unknown >= 0) {
    const known = numel(target.map((d) => (d === -1 ? 1 : d)));
    if (x.size % known !== 0) throw new RangeError("cannot infer reshape dimension");
    target[unknown] = x.size / known;
  }
  if (numel(target) !== x.size) throw new RangeError("reshape changes element count");
  const parents = [];
  if (x.requiresGrad) {
    parents.push({ variable: x, backward: (g) => Float64Array.from(g) });
  }
  return new Variable(Float64Array.from(x.data), target, { parents });
}
export function sumAll(input) {
  const x = asVariable(input);
  let total = 0;
  for (const v of x.data) total += v;
  const parents = [];
  if (x.requiresGrad) {
    parents.push({ variable: x, backward: (g) => new Float64Array(x.size).fill(g[0]) });
  }
  return new Variable([total], [], { parents });
}
export function meanAll(input) {
  const x = asVariable(input);
  return scale(sumAll(x), 1 / x.size);
}
export function sumAxis(input, axis, keepDims = false) {
  const x = asVariable(input);
  const ax = axis < 0 ? axis + x.ndim : axis;
  if (ax < 0 || ax >= x.ndim) throw new RangeError("axis out of range");
  const reducedShape = x.shape.filter((_, i) => i !== ax);
  const outShape = keepDims ? x.shape.map((d, i) => (i === ax ? 1 : d)) : reducedShape;
  const out = new Float64Array(numel(outShape));
  for (let flat = 0; flat < x.size; flat++) {
    const coords = unravelIndex(flat, x.shape);
    const outCoords = keepDims
      ? coords.map((c, i) => (i === ax ? 0 : c))
      : coords.filter((_, i) => i !== ax);
    out[outShape.length ? ravelIndex(outCoords, outShape) : 0] += x.data[flat];
  }
  const parents = [];
  if (x.requiresGrad) {
    parents.push({
      variable: x,
      backward: (g) => {
        const grad = new Float64Array(x.size);
        for (let flat = 0; flat < x.size; flat++) {
          const coords = unravelIndex(flat, x.shape);
          const outCoords = keepDims
            ? coords.map((c, i) => (i === ax ? 0 : c))
            : coords.filter((_, i) => i !== ax);
          grad[flat] = g[outShape.length ? ravelIndex(outCoords, outShape) : 0];
        }
        return grad;
      },
    });
  }
  return new Variable(out, outShape, { parents });
}
export function meanAxis(input, axis, keepDims = false) {
  const x = asVariable(input);
  const ax = axis < 0 ? axis + x.ndim : axis;
  return scale(sumAxis(x, ax, keepDims), 1 / x.shape[ax]);
}
export function concatVars(inputs, axis = 0) {
  const list = inputs.map(asVariable);
  if (!list.length) throw new RangeError("concat needs inputs");
  const ax = axis < 0 ? axis + list[0].ndim : axis;
  const outShape = [...list[0].shape];
  outShape[ax] = list.reduce((sum, v) => sum + v.shape[ax], 0);
  const out = new Float64Array(numel(outShape));
  let offset = 0;
  for (const v of list) {
    for (let flat = 0; flat < v.size; flat++) {
      const coords = unravelIndex(flat, v.shape);
      coords[ax] += offset;
      out[ravelIndex(coords, outShape)] = v.data[flat];
    }
    offset += v.shape[ax];
  }
  const parents = [];
  let parentOffset = 0;
  for (const v of list) {
    const start = parentOffset;
    if (v.requiresGrad) {
      parents.push({
        variable: v,
        backward: (g) => {
          const grad = new Float64Array(v.size);
          for (let flat = 0; flat < v.size; flat++) {
            const coords = unravelIndex(flat, v.shape);
            coords[ax] += start;
            grad[flat] = g[ravelIndex(coords, outShape)];
          }
          return grad;
        },
      });
    }
    parentOffset += v.shape[ax];
  }
  return new Variable(out, outShape, { parents });
}
export function sliceAxis(input, axis, start, stop) {
  const x = asVariable(input);
  const ax = axis < 0 ? axis + x.ndim : axis;
  const from = start < 0 ? x.shape[ax] + start : start;
  const to = stop < 0 ? x.shape[ax] + stop : stop;
  if (from < 0 || to > x.shape[ax] || to < from) throw new RangeError("slice out of range");
  const outShape = [...x.shape];
  outShape[ax] = to - from;
  const out = new Float64Array(numel(outShape));
  for (let flat = 0; flat < out.length; flat++) {
    const coords = unravelIndex(flat, outShape);
    coords[ax] += from;
    out[flat] = x.data[ravelIndex(coords, x.shape)];
  }
  const parents = [];
  if (x.requiresGrad) {
    parents.push({
      variable: x,
      backward: (g) => {
        const grad = new Float64Array(x.size);
        for (let flat = 0; flat < out.length; flat++) {
          const coords = unravelIndex(flat, outShape);
          coords[ax] += from;
          grad[ravelIndex(coords, x.shape)] += g[flat];
        }
        return grad;
      },
    });
  }
  return new Variable(out, outShape, { parents });
}
export function customOp(inputs, outData, outShape, backwardFns) {
  const list = inputs.map(asVariable);
  const parents = [];
  list.forEach((variable, i) => {
    if (variable.requiresGrad && backwardFns[i]) {
      parents.push({ variable, backward: backwardFns[i] });
    }
  });
  return new Variable(outData, outShape, { parents });
}
export function collectGraph(root) {
  const nodes = [];
  const seen = new Set();
  const visit = (node) => {
    if (seen.has(node.id)) return;
    seen.add(node.id);
    for (const parent of node.parents) visit(parent.variable);
    nodes.push(node);
  };
  visit(root);
  return nodes;
}
export function zeroGrads(params) {
  for (const p of params) p.zeroGrad();
}
export function gradNorm(params) {
  let sum = 0;
  for (const p of params) for (const g of p.grad) sum += g * g;
  return Math.sqrt(sum);
}
export function clipGradNorm(params, maxNorm) {
  if (maxNorm <= 0) throw new RangeError("maxNorm must be positive");
  const norm = gradNorm(params);
  if (norm <= maxNorm || norm === 0) return norm;
  const factor = maxNorm / norm;
  for (const p of params) {
    for (let i = 0; i < p.grad.length; i++) p.grad[i] *= factor;
  }
  return norm;
}
export function clipGradValue(params, limit) {
  if (limit <= 0) throw new RangeError("limit must be positive");
  for (const p of params) {
    for (let i = 0; i < p.grad.length; i++) {
      p.grad[i] = Math.min(limit, Math.max(-limit, p.grad[i]));
    }
  }
}
