import { domainError, indexError, lengthError, rankError } from "./errors.mjs";

// PawArray: dense row-major array. shape [] is a scalar, [n] a vector,
// [r,c] a matrix, and so on. Elements are numbers, one-character strings,
// or nested PawArrays (enclosed / stranded values). `proto` is the fill
// element used for overtake and for empty arrays (0, ' ', or an array).
export class PawArray {
  constructor(shape, data, proto = 0) {
    this.shape = shape.slice();
    this.data = data.slice();
    this.proto = proto;
    const expected = sizeOfShape(this.shape);
    if (this.data.length !== expected) {
      throw lengthError(
        "internal: shape " + shapeText(this.shape) + " needs " +
          expected + " elements, got " + this.data.length,
      );
    }
  }
  get rank() {
    return this.shape.length;
  }
  get size() {
    return this.data.length;
  }
  get isScalar() {
    return this.shape.length === 0;
  }
  get isEmpty() {
    return this.data.length === 0;
  }
  get isChar() {
    if (this.data.length === 0) return this.proto === " ";
    return this.data.every((x) => typeof x === "string");
  }
  get isNumeric() {
    if (this.data.length === 0) return typeof this.proto === "number";
    return this.data.every((x) => typeof x === "number");
  }
  get isNested() {
    return this.data.some((x) => x instanceof PawArray);
  }
  clone() {
    return new PawArray(this.shape, this.data, this.proto);
  }
  scalarValue() {
    if (!this.isScalar) throw rankError("expected a scalar array");
    return this.data[0];
  }
  first() {
    if (this.data.length === 0) return this.proto;
    return this.data[0];
  }
  at(index) {
    // index: array of zero-based coordinates, one per axis
    let flat = 0;
    const strides = stridesOf(this.shape);
    for (let axis = 0; axis < this.rank; axis++) {
      const i = index[axis];
      if (i < 0 || i >= this.shape[axis]) {
        throw indexError("index " + i + " out of range on axis " + axis);
      }
      flat += i * strides[axis];
    }
    return this.data[flat];
  }
  flatAt(flat) {
    return this.data[flat];
  }
  toNested() {
    if (this.isScalar) return elementToNested(this.data[0]);
    if (this.rank === 1 && this.isChar) return this.data.join("");
    if (this.rank === 1) return this.data.map(elementToNested);
    const rows = [];
    const rest = this.shape.slice(1);
    const block = sizeOfShape(rest);
    for (let i = 0; i < this.shape[0]; i++) {
      const sub = new PawArray(rest, this.data.slice(i * block, (i + 1) * block), this.proto);
      rows.push(sub.toNested());
    }
    return rows;
  }
  toString() {
    return "PawArray" + shapeText(this.shape);
  }
}

function elementToNested(x) {
  if (x instanceof PawArray) return x.toNested();
  return x;
}

export function sizeOfShape(shape) {
  let n = 1;
  for (const d of shape) n *= d;
  return n;
}

export function stridesOf(shape) {
  const strides = new Array(shape.length).fill(1);
  for (let i = shape.length - 2; i >= 0; i--) {
    strides[i] = strides[i + 1] * shape[i + 1];
  }
  return strides;
}

export function shapeText(shape) {
  return "[" + shape.join(" ") + "]";
}

export function scalar(value) {
  if (value instanceof PawArray) {
    if (value.isScalar) return value;
    return new PawArray([], [value], value.proto);
  }
  return new PawArray([], [value], typeof value === "string" ? " " : 0);
}

export function vector(items, proto = 0) {
  const p = items.length > 0 ? prototypeOf(items[0]) : proto;
  return new PawArray([items.length], items.slice(), p);
}

export function charVector(text) {
  return new PawArray([text.length], [...text], " ");
}

export function emptyVector(proto = 0) {
  return new PawArray([0], [], proto);
}

export function prototypeOf(element) {
  if (element instanceof PawArray) return prototypeArray(element);
  if (typeof element === "string") return " ";
  return 0;
}

// The prototype of an array: same shape, every leaf replaced by its fill.
export function prototypeArray(arr) {
  if (arr.isScalar) {
    const v = arr.data[0];
    if (v instanceof PawArray) return scalar(prototypeArray(v));
    return scalar(prototypeOf(v));
  }
  const fill = arr.data.length > 0 ? prototypeOf(arr.data[0]) : arr.proto;
  const data = new Array(arr.size).fill(
    fill instanceof PawArray ? fill : fill,
  );
  return new PawArray(arr.shape, data, arr.proto);
}

export function fromNested(value) {
  if (value instanceof PawArray) return value;
  if (typeof value === "number" || typeof value === "string") {
    if (typeof value === "string" && value.length !== 1) {
      return charVector(value);
    }
    return scalar(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return emptyVector(0);
    const parts = value.map(fromNested);
    const allScalar = parts.every((p) => p.isScalar);
    if (allScalar) {
      return vector(parts.map((p) => p.data[0]));
    }
    const shape0 = parts[0].shape.join(",");
    const uniform = parts.every((p) => p.shape.join(",") === shape0);
    if (uniform) {
      const data = [];
      for (const p of parts) data.push(...p.data);
      return new PawArray([parts.length, ...parts[0].shape], data, parts[0].proto);
    }
    return vector(parts);
  }
  throw domainError("cannot convert value to a PawAPL array");
}

export function isSimpleNumber(x) {
  return typeof x === "number";
}

export function requireNumeric(arr, what = "argument") {
  if (!arr.isNumeric && arr.size > 0) {
    throw domainError(what + " must be numeric");
  }
  return arr;
}

export function requireIntegerValue(x, what = "value") {
  if (typeof x !== "number" || !Number.isInteger(x)) {
    throw domainError(what + " must be an integer, got " + String(x));
  }
  return x;
}

export function asIntegerVector(arr, what = "argument") {
  const flat = ravel(arr);
  return flat.data.map((x) => requireIntegerValue(x, what));
}

export function asNumberVector(arr, what = "argument") {
  const flat = ravel(arr);
  return flat.data.map((x) => {
    if (typeof x !== "number") throw domainError(what + " must be numeric");
    return x;
  });
}

export function singleNumber(arr, what = "argument") {
  if (arr.size !== 1) throw lengthError(what + " must be a single number");
  const v = arr.first();
  if (typeof v !== "number") throw domainError(what + " must be numeric");
  return v;
}

export function singleInteger(arr, what = "argument") {
  return requireIntegerValue(singleNumber(arr, what), what);
}

export function ravel(arr) {
  return new PawArray([arr.size], arr.data, arr.proto);
}

export function reshape(shape, arr) {
  for (const d of shape) {
    if (!Number.isInteger(d) || d < 0) {
      throw domainError("reshape dimensions must be non-negative integers");
    }
  }
  const total = sizeOfShape(shape);
  const src = arr.data;
  const data = new Array(total);
  if (src.length === 0) {
    const fill = arr.proto;
    for (let i = 0; i < total; i++) data[i] = fill;
  } else {
    for (let i = 0; i < total; i++) data[i] = src[i % src.length];
  }
  return new PawArray(shape, data, arr.proto);
}

export function enclose(arr) {
  if (arr.isScalar && !(arr.data[0] instanceof PawArray)) return arr;
  return new PawArray([], [arr], prototypeArray(arr));
}

export function disclose(arr) {
  // Mix: disclose every element and stack into a regular array if possible.
  if (arr.isScalar) {
    const v = arr.data[0];
    if (v instanceof PawArray) return v;
    return arr;
  }
  const parts = arr.data.map((x) => (x instanceof PawArray ? x : scalar(x)));
  const maxRank = Math.max(0, ...parts.map((p) => p.rank));
  if (maxRank === 0) {
    return new PawArray(arr.shape, parts.map((p) => p.data[0]), arr.proto);
  }
  const cellShape = [];
  for (let axis = 0; axis < maxRank; axis++) {
    let m = 0;
    for (const p of parts) {
      const d = p.shape[p.rank - maxRank + axis] ?? 1;
      if (d > m) m = d;
    }
    cellShape.push(m);
  }
  const cellSize = sizeOfShape(cellShape);
  const data = [];
  for (const p of parts) {
    const padded = padToShape(p, cellShape);
    data.push(...padded.data);
  }
  void cellSize;
  return new PawArray([...arr.shape, ...cellShape], data, arr.proto);
}

export function padToShape(arr, shape) {
  // Align trailing axes, pad with prototype on the right / bottom.
  if (arr.shape.join(",") === shape.join(",")) return arr;
  const rank = shape.length;
  const srcShape = [];
  for (let axis = 0; axis < rank; axis++) {
    srcShape.push(arr.shape[arr.rank - rank + axis] ?? 1);
  }
  const src = reshape(srcShape, arr);
  const total = sizeOfShape(shape);
  const data = new Array(total);
  const fill = prototypeOf(arr.first());
  const strides = stridesOf(shape);
  const srcStrides = stridesOf(srcShape);
  for (let flat = 0; flat < total; flat++) {
    const coords = coordsOf(flat, shape, strides);
    let inside = true;
    let srcFlat = 0;
    for (let axis = 0; axis < rank; axis++) {
      if (coords[axis] >= srcShape[axis]) {
        inside = false;
        break;
      }
      srcFlat += coords[axis] * srcStrides[axis];
    }
    data[flat] = inside ? src.data[srcFlat] : fill;
  }
  return new PawArray(shape, data, arr.proto);
}

export function coordsOf(flat, shape, strides = stridesOf(shape)) {
  const coords = new Array(shape.length).fill(0);
  let rest = flat;
  for (let axis = 0; axis < shape.length; axis++) {
    if (strides[axis] === 0) continue;
    coords[axis] = Math.floor(rest / strides[axis]);
    rest -= coords[axis] * strides[axis];
  }
  return coords;
}

export function flatIndex(coords, shape) {
  const strides = stridesOf(shape);
  let flat = 0;
  for (let axis = 0; axis < shape.length; axis++) {
    flat += coords[axis] * strides[axis];
  }
  return flat;
}

// Iterate coordinates of a shape in row-major order.
export function* eachCoord(shape) {
  const total = sizeOfShape(shape);
  const strides = stridesOf(shape);
  for (let flat = 0; flat < total; flat++) {
    yield coordsOf(flat, shape, strides);
  }
}

export function mapElements(arr, fn) {
  return new PawArray(arr.shape, arr.data.map(fn), arr.proto);
}

// Pervasive dyadic application with scalar extension. Nested elements
// recurse. fn(a, b) works on simple elements and returns a simple element
// or a PawArray (which then makes the result nested).
export function pervasiveDyadic(left, right, fn) {
  if (left.isScalar && right.isScalar) {
    return wrapElement(fn(left.data[0], right.data[0]));
  }
  if (left.isScalar) {
    const a = left.data[0];
    return new PawArray(
      right.shape,
      right.data.map((b) => pervasiveElement(a, b, fn)),
      right.proto,
    );
  }
  if (right.isScalar) {
    const b = right.data[0];
    return new PawArray(
      left.shape,
      left.data.map((a) => pervasiveElement(a, b, fn)),
      left.proto,
    );
  }
  if (left.shape.join(",") !== right.shape.join(",")) {
    throw lengthError(
      "shape mismatch: " + shapeText(left.shape) +
        " vs " + shapeText(right.shape),
    );
  }
  const data = left.data.map((a, i) => pervasiveElement(a, right.data[i], fn));
  return new PawArray(left.shape, data, left.proto);
}

function pervasiveElement(a, b, fn) {
  if (a instanceof PawArray || b instanceof PawArray) {
    const aa = a instanceof PawArray ? a : scalar(a);
    const bb = b instanceof PawArray ? b : scalar(b);
    const r = pervasiveDyadic(aa, bb, fn);
    return r.isScalar && !(r.data[0] instanceof PawArray) ? r.data[0] : r;
  }
  return fn(a, b);
}

export function pervasiveMonadic(arr, fn) {
  if (arr.isScalar) {
    const v = arr.data[0];
    if (v instanceof PawArray) return scalar(pervasiveMonadic(v, fn));
    return wrapElement(fn(v));
  }
  const data = arr.data.map((x) => {
    if (x instanceof PawArray) {
      const r = pervasiveMonadic(x, fn);
      return r.isScalar && !(r.data[0] instanceof PawArray) ? r.data[0] : r;
    }
    return fn(x);
  });
  return new PawArray(arr.shape, data, arr.proto);
}

export function wrapElement(x) {
  if (x instanceof PawArray) return x.isScalar ? x : scalar(x);
  return scalar(x);
}

export function depthOf(arr) {
  if (arr.isScalar) {
    const v = arr.data[0];
    if (v instanceof PawArray) return 1 + depthOf(v);
    return 0;
  }
  if (arr.size === 0) {
    const p = arr.proto;
    if (p instanceof PawArray) return 1 + depthOf(p);
    return 1;
  }
  let max = 0;
  for (const x of arr.data) {
    const d = x instanceof PawArray ? 1 + depthOf(x) : 1;
    if (d > max) max = d;
  }
  return max;
}

export function tallyOf(arr) {
  if (arr.isScalar) return 1;
  return arr.shape[0];
}

export function matchArrays(a, b, tolerance = 0) {
  if (a.shape.join(",") !== b.shape.join(",")) return false;
  for (let i = 0; i < a.size; i++) {
    if (!elementsMatch(a.data[i], b.data[i], tolerance)) return false;
  }
  return true;
}

export function elementsMatch(a, b, tolerance = 0) {
  if (a instanceof PawArray || b instanceof PawArray) {
    if (!(a instanceof PawArray) || !(b instanceof PawArray)) return false;
    return matchArrays(a, b, tolerance);
  }
  if (typeof a === "number" && typeof b === "number") {
    if (Number.isNaN(a) && Number.isNaN(b)) return true;
    if (a === b) return true;
    const scale = Math.max(Math.abs(a), Math.abs(b), 1);
    return Math.abs(a - b) <= tolerance * scale;
  }
  return a === b;
}

export function compareElements(a, b) {
  // Total order for grade / sort: numbers < chars < nested arrays.
  const rankOf = (x) => (x instanceof PawArray ? 2 : typeof x === "string" ? 1 : 0);
  const ra = rankOf(a);
  const rb = rankOf(b);
  if (ra !== rb) return ra - rb;
  if (typeof a === "number" && typeof b === "number") {
    if (Number.isNaN(a) && Number.isNaN(b)) return 0;
    if (Number.isNaN(a)) return 1;
    if (Number.isNaN(b)) return -1;
    return a < b ? -1 : a > b ? 1 : 0;
  }
  if (typeof a === "string" && typeof b === "string") {
    return a < b ? -1 : a > b ? 1 : 0;
  }
  if (a instanceof PawArray && b instanceof PawArray) {
    const n = Math.min(a.size, b.size);
    for (let i = 0; i < n; i++) {
      const c = compareElements(a.data[i], b.data[i]);
      if (c !== 0) return c;
    }
    if (a.size !== b.size) return a.size - b.size;
    return a.rank - b.rank;
  }
  return 0;
}

export function sliceAlongAxis(arr, axis, index) {
  // Fix one coordinate, dropping that axis.
  const shape = arr.shape.filter((_, i) => i !== axis);
  const total = sizeOfShape(shape);
  const data = new Array(total);
  const strides = stridesOf(arr.shape);
  const outStrides = stridesOf(shape);
  for (let flat = 0; flat < total; flat++) {
    const coords = coordsOf(flat, shape, outStrides);
    coords.splice(axis, 0, index);
    let src = 0;
    for (let i = 0; i < coords.length; i++) src += coords[i] * strides[i];
    data[flat] = arr.data[src];
  }
  return new PawArray(shape, data, arr.proto);
}

export function subArray(arr, starts, lengths) {
  // starts/lengths per axis; out-of-range reads give prototype fill.
  const total = sizeOfShape(lengths);
  const data = new Array(total);
  const strides = stridesOf(arr.shape);
  const fill = prototypeOf(arr.first());
  for (const coords of eachCoord(lengths)) {
    let inside = true;
    let src = 0;
    for (let axis = 0; axis < arr.rank; axis++) {
      const c = starts[axis] + coords[axis];
      if (c < 0 || c >= arr.shape[axis]) {
        inside = false;
        break;
      }
      src += c * strides[axis];
    }
    data[flatIndex(coords, lengths)] = inside ? arr.data[src] : fill;
  }
  return new PawArray(lengths, data, arr.proto);
}

export function takeAlongAxis(arr, axis, count) {
  const shape = arr.shape.slice();
  shape[axis] = Math.abs(count);
  const starts = new Array(arr.rank).fill(0);
  if (count < 0) starts[axis] = arr.shape[axis] + count;
  return subArray(arr, starts, shape);
}

export function dropAlongAxis(arr, axis, count) {
  const shape = arr.shape.slice();
  shape[axis] = Math.max(0, arr.shape[axis] - Math.abs(count));
  const starts = new Array(arr.rank).fill(0);
  if (count > 0) starts[axis] = count;
  return subArray(arr, starts, shape);
}

export function reverseAxis(arr, axis) {
  if (arr.rank === 0) return arr;
  const shape = arr.shape;
  const strides = stridesOf(shape);
  const data = new Array(arr.size);
  for (const coords of eachCoord(shape)) {
    const src = coords.slice();
    src[axis] = shape[axis] - 1 - coords[axis];
    let flat = 0;
    for (let i = 0; i < shape.length; i++) flat += src[i] * strides[i];
    data[flatIndex(coords, shape)] = arr.data[flat];
  }
  return new PawArray(shape, data, arr.proto);
}

export function rotateAxis(arr, axis, shifts) {
  // shifts: scalar or array broadcast over the other axes (APL rotate).
  if (arr.rank === 0) return arr;
  const len = arr.shape[axis];
  if (len === 0) return arr.clone();
  const otherShape = arr.shape.filter((_, i) => i !== axis);
  const shiftAt = (coords) => {
    if (shifts.isScalar) return singleInteger(shifts, "rotate amount");
    const key = coords.filter((_, i) => i !== axis);
    if (shifts.shape.join(",") === otherShape.join(",")) {
      return requireIntegerValue(shifts.at(key), "rotate amount");
    }
    if (shifts.size === 1) return singleInteger(shifts, "rotate amount");
    throw lengthError("rotate amount shape does not conform");
  };
  const strides = stridesOf(arr.shape);
  const data = new Array(arr.size);
  for (const coords of eachCoord(arr.shape)) {
    const shift = ((shiftAt(coords) % len) + len) % len;
    const src = coords.slice();
    src[axis] = (coords[axis] + shift) % len;
    let flat = 0;
    for (let i = 0; i < coords.length; i++) flat += src[i] * strides[i];
    data[flatIndex(coords, arr.shape)] = arr.data[flat];
  }
  return new PawArray(arr.shape, data, arr.proto);
}

export function transposePerm(arr, perm) {
  // perm lists, for each axis of arr, its position in the result.
  const rank = arr.rank;
  if (perm.length !== rank) throw rankError("transpose permutation length");
  const resultRank = rank === 0 ? 0 : Math.max(...perm) + 1;
  const shape = new Array(resultRank).fill(Infinity);
  for (let axis = 0; axis < rank; axis++) {
    shape[perm[axis]] = Math.min(shape[perm[axis]], arr.shape[axis]);
  }
  const data = new Array(sizeOfShape(shape));
  const strides = stridesOf(arr.shape);
  for (const coords of eachCoord(shape)) {
    let src = 0;
    for (let axis = 0; axis < rank; axis++) {
      src += coords[perm[axis]] * strides[axis];
    }
    data[flatIndex(coords, shape)] = arr.data[src];
  }
  return new PawArray(shape, data, arr.proto);
}

export function catenateAxis(left, right, axis) {
  // APL catenate: scalars extend, missing leading axes are added.
  let a = left;
  let b = right;
  const rank = Math.max(a.rank, b.rank, axis + 1);
  const grow = (arr) => {
    if (arr.rank === rank) return arr;
    if (arr.isScalar) {
      const shape = new Array(rank).fill(1);
      const other = arr === a ? b : a;
      for (let i = 0; i < rank; i++) {
        if (i !== axis) shape[i] = other.shape[other.rank - rank + i] ?? 1;
      }
      return reshape(shape, arr);
    }
    const shape = [];
    for (let i = 0; i < rank; i++) {
      shape.push(arr.shape[arr.rank - rank + i] ?? 1);
    }
    return reshape(shape, arr);
  };
  a = grow(a);
  b = grow(b);
  const shape = a.shape.slice();
  for (let i = 0; i < rank; i++) {
    if (i === axis) {
      shape[i] = a.shape[i] + b.shape[i];
    } else if (a.shape[i] !== b.shape[i]) {
      if (a.shape[i] === 1) {
        a = reshape(a.shape.map((d, j) => (j === i ? b.shape[i] : d)), a);
        shape[i] = b.shape[i];
      } else if (b.shape[i] === 1) {
        b = reshape(b.shape.map((d, j) => (j === i ? a.shape[i] : d)), b);
        shape[i] = a.shape[i];
      } else {
        throw lengthError("catenate shape mismatch on axis " + i);
      }
    }
  }
  const data = new Array(sizeOfShape(shape));
  const place = (arr, offset) => {
    const strides = stridesOf(arr.shape);
    for (const coords of eachCoord(arr.shape)) {
      const out = coords.slice();
      out[axis] += offset;
      let src = 0;
      for (let i = 0; i < coords.length; i++) src += coords[i] * strides[i];
      data[flatIndex(out, shape)] = arr.data[src];
    }
  };
  place(a, 0);
  place(b, a.shape[axis]);
  return new PawArray(shape, data, a.proto);
}

export function laminate(left, right) {
  // , with axis -0.5 style: stack along a new leading axis.
  const rank = Math.max(left.rank, right.rank);
  const shapeOf = (arr) => {
    const shape = [];
    for (let i = 0; i < rank; i++) {
      shape.push(arr.shape[arr.rank - rank + i] ?? 1);
    }
    return shape;
  };
  const a = reshape(shapeOf(left), left);
  const b = reshape(shapeOf(right), right);
  if (a.shape.join(",") !== b.shape.join(",")) {
    throw lengthError("laminate shape mismatch");
  }
  return new PawArray([2, ...a.shape], [...a.data, ...b.data], a.proto);
}

// Split arr into frame + cells of the given cell rank (trailing axes).
// Returns { frameShape, cellShape, cells: PawArray[] in row-major order }.
export function splitCells(arr, cellRank) {
  const rank = arr.rank;
  const cr = Math.min(Math.max(cellRank, 0), rank);
  const frameShape = arr.shape.slice(0, rank - cr);
  const cellShape = arr.shape.slice(rank - cr);
  const cellSize = sizeOfShape(cellShape);
  const cells = [];
  const count = sizeOfShape(frameShape);
  for (let i = 0; i < count; i++) {
    cells.push(
      new PawArray(cellShape, arr.data.slice(i * cellSize, (i + 1) * cellSize), arr.proto),
    );
  }
  if (count === 0) {
    // Keep one prototype cell so callers can learn the result shape.
    cells.push(new PawArray(cellShape, new Array(cellSize).fill(arr.proto), arr.proto));
  }
  return { frameShape, cellShape, cells, emptyFrame: count === 0 };
}

// Assemble cell results back under a frame. Uniform cell shapes stack into
// a regular array; otherwise the result is a nested array over the frame.
export function assembleCells(frameShape, results, proto = 0) {
  if (frameShape.length === 0) {
    return results[0] ?? emptyVector(proto);
  }
  if (results.length === 0) {
    return new PawArray(frameShape, [], proto);
  }
  const shape0 = results[0].shape.join(",");
  const uniform = results.every((r) => r.shape.join(",") === shape0);
  if (uniform) {
    const data = [];
    for (const r of results) data.push(...r.data);
    return new PawArray([...frameShape, ...results[0].shape], data, proto);
  }
  const items = results.map((r) => (r.isScalar ? r.data[0] : r));
  return new PawArray(frameShape, items, proto);
}

export function indexSelect(arr, indices) {
  // Bracket indexing: indices is an array (per axis) of PawArray or null.
  // A null entry means "all" along that axis. Result shape is the
  // concatenation of the index shapes for axes that were indexed.
  if (arr.isScalar) {
    if (indices.length === 0) return arr;
    throw rankError("cannot index a scalar");
  }
  if (indices.length > arr.rank) {
    throw rankError("too many indices for rank " + arr.rank);
  }
  const padded = indices.slice();
  while (padded.length < arr.rank) padded.push(null);
  const resultShape = [];
  for (let axis = 0; axis < arr.rank; axis++) {
    const idx = padded[axis];
    if (idx === null) resultShape.push(arr.shape[axis]);
    else resultShape.push(...idx.shape);
  }
  const total = sizeOfShape(resultShape);
  const data = new Array(total);
  const strides = stridesOf(arr.shape);
  // For each result coordinate, walk axes consuming result coordinates.
  for (const coords of eachCoord(resultShape)) {
    let cursor = 0;
    let src = 0;
    for (let axis = 0; axis < arr.rank; axis++) {
      const idx = padded[axis];
      let pick;
      if (idx === null) {
        pick = coords[cursor];
        cursor += 1;
      } else {
        const key = coords.slice(cursor, cursor + idx.rank);
        cursor += idx.rank;
        const v = idx.rank === 0 ? idx.data[0] : idx.at(key);
        pick = requireIntegerValue(v, "index");
      }
      if (pick < 0 || pick >= arr.shape[axis]) {
        throw indexError(
          "index " + pick + " out of range for axis length " + arr.shape[axis],
        );
      }
      src += pick * strides[axis];
    }
    data[flatIndex(coords, resultShape)] = arr.data[src];
  }
  return new PawArray(resultShape, data, arr.proto);
}

export function indexAssign(arr, indices, value) {
  // Returns a new array with the selected positions replaced by value
  // (scalar extension over the selection shape).
  const selection = indexSelect(arr, indices);
  const result = arr.clone();
  const padded = indices.slice();
  while (padded.length < arr.rank) padded.push(null);
  const strides = stridesOf(arr.shape);
  let counter = 0;
  for (const coords of eachCoord(selection.shape)) {
    let cursor = 0;
    let dst = 0;
    for (let axis = 0; axis < arr.rank; axis++) {
      const idx = padded[axis];
      let pick;
      if (idx === null) {
        pick = coords[cursor];
        cursor += 1;
      } else {
        const key = coords.slice(cursor, cursor + idx.rank);
        cursor += idx.rank;
        pick = idx.rank === 0 ? idx.data[0] : idx.at(key);
      }
      dst += pick * strides[axis];
    }
    const v = value.isScalar ? value.data[0] : value.data[counter];
    result.data[dst] = v;
    counter += 1;
  }
  if (!value.isScalar && value.size !== selection.size) {
    throw lengthError("indexed assignment length mismatch");
  }
  return result;
}

export function gradeIndices(arr, ascending = true) {
  // Grade along the first axis: compare major cells lexicographically.
  if (arr.rank === 0) return vector([0]);
  const cells = [];
  for (let i = 0; i < arr.shape[0]; i++) {
    cells.push(sliceAlongAxis(arr, 0, i));
  }
  const order = cells.map((_, i) => i);
  order.sort((x, y) => {
    const a = cells[x];
    const b = cells[y];
    const n = Math.min(a.size, b.size);
    for (let i = 0; i < n; i++) {
      const c = compareElements(a.data[i], b.data[i]);
      if (c !== 0) return ascending ? c : -c;
    }
    if (a.size !== b.size) return ascending ? a.size - b.size : b.size - a.size;
    return x - y;
  });
  return vector(order);
}

export function keyOfElement(x) {
  if (x instanceof PawArray) {
    return "A" + x.shape.join(",") + ":" + x.data.map(keyOfElement).join("|");
  }
  if (typeof x === "string") return "C" + x;
  if (Number.isNaN(x)) return "NNaN";
  return "N" + x;
}
