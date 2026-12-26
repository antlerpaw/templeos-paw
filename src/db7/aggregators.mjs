import { memberKey } from "./schema.mjs";
export function hashString(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  const text = String(str);
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return [h2 >>> 0, h1 >>> 0];
}
export function hash64(str, seed = 0) {
  const [hi, lo] = hashString(str, seed);
  return (BigInt(hi) << 32n) | BigInt(lo);
}
export class HyperLogLog {
  constructor(precision = 12) {
    if (precision < 4 || precision > 18) throw new RangeError("HLL precision 4..18");
    this.precision = precision;
    this.m = 1 << precision;
    this.registers = new Uint8Array(this.m);
    this.alpha = this.computeAlpha();
  }
  computeAlpha() {
    if (this.m === 16) return 0.673;
    if (this.m === 32) return 0.697;
    if (this.m === 64) return 0.709;
    return 0.7213 / (1 + 1.079 / this.m);
  }
  add(value) {
    if (value === null || value === undefined) return this;
    const hash = hash64(memberKey(value));
    const index = Number(hash >> BigInt(64 - this.precision));
    const rest = (hash << BigInt(this.precision)) & ((1n << 64n) - 1n);
    let rank = 1;
    let mask = 1n << 63n;
    while (rank <= 64 - this.precision && (rest & mask) === 0n) {
      rank++;
      mask >>= 1n;
    }
    if (rank > this.registers[index]) this.registers[index] = rank;
    return this;
  }
  addAll(values) {
    for (const value of values) this.add(value);
    return this;
  }
  merge(other) {
    if (!(other instanceof HyperLogLog)) throw new TypeError("merge expects HyperLogLog");
    if (other.precision !== this.precision) throw new RangeError("HLL precision mismatch");
    for (let i = 0; i < this.m; i++) {
      if (other.registers[i] > this.registers[i]) this.registers[i] = other.registers[i];
    }
    return this;
  }
  clone() {
    const copy = new HyperLogLog(this.precision);
    copy.registers.set(this.registers);
    return copy;
  }
  estimate() {
    let sum = 0;
    let zeros = 0;
    for (let i = 0; i < this.m; i++) {
      sum += Math.pow(2, -this.registers[i]);
      if (this.registers[i] === 0) zeros++;
    }
    let estimate = (this.alpha * this.m * this.m) / sum;
    if (estimate <= 2.5 * this.m && zeros > 0) {
      estimate = this.m * Math.log(this.m / zeros);
    } else if (estimate > (1 / 30) * Math.pow(2, 32)) {
      estimate = -Math.pow(2, 32) * Math.log(1 - estimate / Math.pow(2, 32));
    }
    return estimate;
  }
  count() {
    return Math.round(this.estimate());
  }
  standardError() {
    return 1.04 / Math.sqrt(this.m);
  }
  isEmpty() {
    return this.registers.every((r) => r === 0);
  }
  toJSON() {
    return { type: "hll", precision: this.precision, registers: [...this.registers] };
  }
  static fromJSON(json) {
    const hll = new HyperLogLog(json.precision);
    hll.registers.set(json.registers);
    return hll;
  }
  serialize() {
    return Buffer.from(this.registers).toString("base64");
  }
  static deserialize(text, precision = 12) {
    const hll = new HyperLogLog(precision);
    const bytes = Buffer.from(text, "base64");
    hll.registers.set(bytes.subarray(0, hll.m));
    return hll;
  }
}
export class QuantileSketch {
  constructor(compression = 100) {
    this.compression = compression;
    this.centroids = [];
    this.countTotal = 0;
    this.minValue = Infinity;
    this.maxValue = -Infinity;
  }
  add(value, weight = 1) {
    if (value === null || value === undefined || !Number.isFinite(value)) return this;
    this.centroids.push({ mean: value, weight });
    this.countTotal += weight;
    if (value < this.minValue) this.minValue = value;
    if (value > this.maxValue) this.maxValue = value;
    if (this.centroids.length > this.compression * 4) this.compress();
    return this;
  }
  compress() {
    if (this.centroids.length <= 1) return this;
    this.centroids.sort((a, b) => a.mean - b.mean);
    const merged = [];
    let current = { ...this.centroids[0] };
    const maxWeight = Math.max(1, this.countTotal / this.compression);
    for (let i = 1; i < this.centroids.length; i++) {
      const next = this.centroids[i];
      if (current.weight + next.weight <= maxWeight) {
        const total = current.weight + next.weight;
        current.mean = (current.mean * current.weight + next.mean * next.weight) / total;
        current.weight = total;
      } else {
        merged.push(current);
        current = { ...next };
      }
    }
    merged.push(current);
    this.centroids = merged;
    return this;
  }
  merge(other) {
    for (const centroid of other.centroids) {
      this.centroids.push({ ...centroid });
    }
    this.countTotal += other.countTotal;
    this.minValue = Math.min(this.minValue, other.minValue);
    this.maxValue = Math.max(this.maxValue, other.maxValue);
    if (this.centroids.length > this.compression * 2) this.compress();
    return this;
  }
  clone() {
    const copy = new QuantileSketch(this.compression);
    copy.centroids = this.centroids.map((c) => ({ ...c }));
    copy.countTotal = this.countTotal;
    copy.minValue = this.minValue;
    copy.maxValue = this.maxValue;
    return copy;
  }
  quantile(q) {
    if (this.countTotal === 0) return null;
    if (q <= 0) return this.minValue;
    if (q >= 1) return this.maxValue;
    this.compress();
    const target = q * this.countTotal;
    let cumulative = 0;
    for (const centroid of this.centroids) {
      cumulative += centroid.weight;
      if (cumulative >= target) return centroid.mean;
    }
    return this.maxValue;
  }
  median() {
    return this.quantile(0.5);
  }
  toJSON() {
    return { compression: this.compression, centroids: this.centroids, count: this.countTotal, min: this.minValue, max: this.maxValue };
  }
  static fromJSON(json) {
    const sketch = new QuantileSketch(json.compression);
    sketch.centroids = (json.centroids || []).map((c) => ({ ...c }));
    sketch.countTotal = json.count || 0;
    sketch.minValue = json.min ?? Infinity;
    sketch.maxValue = json.max ?? -Infinity;
    return sketch;
  }
}
export class SumState {
  constructor() { this.value = 0; this.seen = false; }
  add(v) { if (v !== null && v !== undefined) { this.value += Number(v); this.seen = true; } return this; }
  remove(v) { if (v !== null && v !== undefined) this.value -= Number(v); return this; }
  merge(o) { this.value += o.value; this.seen = this.seen || o.seen; return this; }
  clone() { const s = new SumState(); s.value = this.value; s.seen = this.seen; return s; }
  finalize() { return this.seen ? this.value : null; }
  toJSON() { return { kind: "sum", value: this.value, seen: this.seen }; }
  static fromJSON(j) { const s = new SumState(); s.value = j.value; s.seen = j.seen; return s; }
}
export class CountState {
  constructor() { this.value = 0; }
  add(v) { if (v !== null && v !== undefined) this.value++; return this; }
  addRow() { this.value++; return this; }
  remove(v) { if (v !== null && v !== undefined) this.value--; return this; }
  merge(o) { this.value += o.value; return this; }
  clone() { const s = new CountState(); s.value = this.value; return s; }
  finalize() { return this.value; }
  toJSON() { return { kind: "count", value: this.value }; }
  static fromJSON(j) { const s = new CountState(); s.value = j.value; return s; }
}
export class AvgState {
  constructor() { this.sum = 0; this.count = 0; }
  add(v) { if (v !== null && v !== undefined) { this.sum += Number(v); this.count++; } return this; }
  remove(v) { if (v !== null && v !== undefined) { this.sum -= Number(v); this.count--; } return this; }
  merge(o) { this.sum += o.sum; this.count += o.count; return this; }
  clone() { const s = new AvgState(); s.sum = this.sum; s.count = this.count; return s; }
  finalize() { return this.count === 0 ? null : this.sum / this.count; }
  toJSON() { return { kind: "avg", sum: this.sum, count: this.count }; }
  static fromJSON(j) { const s = new AvgState(); s.sum = j.sum; s.count = j.count; return s; }
}
export class MinState {
  constructor() { this.value = null; }
  add(v) { if (v !== null && v !== undefined && (this.value === null || v < this.value)) this.value = v; return this; }
  merge(o) { if (o.value !== null) this.add(o.value); return this; }
  clone() { const s = new MinState(); s.value = this.value; return s; }
  finalize() { return this.value; }
  toJSON() { return { kind: "min", value: this.value }; }
  static fromJSON(j) { const s = new MinState(); s.value = j.value; return s; }
}
export class MaxState {
  constructor() { this.value = null; }
  add(v) { if (v !== null && v !== undefined && (this.value === null || v > this.value)) this.value = v; return this; }
  merge(o) { if (o.value !== null) this.add(o.value); return this; }
  clone() { const s = new MaxState(); s.value = this.value; return s; }
  finalize() { return this.value; }
  toJSON() { return { kind: "max", value: this.value }; }
  static fromJSON(j) { const s = new MaxState(); s.value = j.value; return s; }
}
export class DistinctState {
  constructor() { this.values = new Map(); }
  add(v) {
    if (v === null || v === undefined) return this;
    const key = memberKey(v);
    this.values.set(key, (this.values.get(key) || 0) + 1);
    return this;
  }
  remove(v) {
    if (v === null || v === undefined) return this;
    const key = memberKey(v);
    const count = (this.values.get(key) || 0) - 1;
    if (count <= 0) this.values.delete(key);
    else this.values.set(key, count);
    return this;
  }
  merge(o) {
    for (const [key, count] of o.values) {
      this.values.set(key, (this.values.get(key) || 0) + count);
    }
    return this;
  }
  clone() { const s = new DistinctState(); s.values = new Map(this.values); return s; }
  finalize() { return this.values.size; }
  toJSON() { return { kind: "distinct", entries: [...this.values.entries()] }; }
  static fromJSON(j) { const s = new DistinctState(); s.values = new Map(j.entries); return s; }
}
export class ApproxDistinctState {
  constructor(precision = 12) { this.hll = new HyperLogLog(precision); }
  add(v) { this.hll.add(v); return this; }
  merge(o) { this.hll.merge(o.hll); return this; }
  clone() { const s = new ApproxDistinctState(this.hll.precision); s.hll = this.hll.clone(); return s; }
  finalize() { return this.hll.count(); }
  estimate() { return this.hll.estimate(); }
  toJSON() { return { kind: "approxDistinct", hll: this.hll.toJSON() }; }
  static fromJSON(j) { const s = new ApproxDistinctState(j.hll.precision); s.hll = HyperLogLog.fromJSON(j.hll); return s; }
}
export class VarianceState {
  constructor(sample = false) {
    this.count = 0;
    this.mean = 0;
    this.m2 = 0;
    this.sample = sample;
  }
  add(v) {
    if (v === null || v === undefined) return this;
    const x = Number(v);
    this.count++;
    const delta = x - this.mean;
    this.mean += delta / this.count;
    const delta2 = x - this.mean;
    this.m2 += delta * delta2;
    return this;
  }
  merge(o) {
    if (o.count === 0) return this;
    if (this.count === 0) {
      this.count = o.count;
      this.mean = o.mean;
      this.m2 = o.m2;
      return this;
    }
    const total = this.count + o.count;
    const delta = o.mean - this.mean;
    this.m2 = this.m2 + o.m2 + (delta * delta * this.count * o.count) / total;
    this.mean = this.mean + (delta * o.count) / total;
    this.count = total;
    return this;
  }
  clone() {
    const s = new VarianceState(this.sample);
    s.count = this.count;
    s.mean = this.mean;
    s.m2 = this.m2;
    return s;
  }
  variance() {
    if (this.count === 0) return null;
    if (this.sample) return this.count < 2 ? null : this.m2 / (this.count - 1);
    return this.m2 / this.count;
  }
  stddev() {
    const v = this.variance();
    return v === null ? null : Math.sqrt(v);
  }
  finalize() { return this.variance(); }
  toJSON() { return { kind: "variance", count: this.count, mean: this.mean, m2: this.m2, sample: this.sample }; }
  static fromJSON(j) {
    const s = new VarianceState(j.sample);
    s.count = j.count;
    s.mean = j.mean;
    s.m2 = j.m2;
    return s;
  }
}
export class StddevState extends VarianceState {
  finalize() { return this.stddev(); }
  toJSON() { return { ...super.toJSON(), kind: "stddev" }; }
  static fromJSON(j) {
    const s = new StddevState(j.sample);
    s.count = j.count;
    s.mean = j.mean;
    s.m2 = j.m2;
    return s;
  }
}
export class FirstState {
  constructor() { this.value = null; this.seen = false; }
  add(v) { if (!this.seen && v !== null && v !== undefined) { this.value = v; this.seen = true; } return this; }
  merge(o) { if (!this.seen && o.seen) { this.value = o.value; this.seen = true; } return this; }
  clone() { const s = new FirstState(); s.value = this.value; s.seen = this.seen; return s; }
  finalize() { return this.seen ? this.value : null; }
  toJSON() { return { kind: "first", value: this.value, seen: this.seen }; }
  static fromJSON(j) { const s = new FirstState(); s.value = j.value; s.seen = j.seen; return s; }
}
export class LastState {
  constructor() { this.value = null; this.seen = false; }
  add(v) { if (v !== null && v !== undefined) { this.value = v; this.seen = true; } return this; }
  merge(o) { if (o.seen) { this.value = o.value; this.seen = true; } return this; }
  clone() { const s = new LastState(); s.value = this.value; s.seen = this.seen; return s; }
  finalize() { return this.seen ? this.value : null; }
  toJSON() { return { kind: "last", value: this.value, seen: this.seen }; }
  static fromJSON(j) { const s = new LastState(); s.value = j.value; s.seen = j.seen; return s; }
}
export class MedianApproxState {
  constructor() { this.sketch = new QuantileSketch(100); }
  add(v) { this.sketch.add(v); return this; }
  merge(o) { this.sketch.merge(o.sketch); return this; }
  clone() { const s = new MedianApproxState(); s.sketch = this.sketch.clone(); return s; }
  finalize() { return this.sketch.median(); }
  quantile(q) { return this.sketch.quantile(q); }
  toJSON() { return { kind: "medianApprox", sketch: this.sketch.toJSON() }; }
  static fromJSON(j) { const s = new MedianApproxState(); s.sketch = QuantileSketch.fromJSON(j.sketch); return s; }
}
const STATE_CLASSES = {
  sum: SumState,
  count: CountState,
  avg: AvgState,
  min: MinState,
  max: MaxState,
  distinct: DistinctState,
  approxDistinct: ApproxDistinctState,
  variance: VarianceState,
  stddev: StddevState,
  first: FirstState,
  last: LastState,
  medianApprox: MedianApproxState,
};
export function createState(aggregation) {
  const cls = STATE_CLASSES[aggregation];
  if (!cls) throw new Error(`unknown aggregation ${aggregation}`);
  return new cls();
}
export function stateFromJSON(json) {
  const cls = STATE_CLASSES[json.kind];
  if (!cls) throw new Error(`unknown state kind ${json.kind}`);
  return cls.fromJSON(json);
}
export function aggregateValues(values, aggregation) {
  const state = createState(aggregation);
  for (const value of values) state.add(value);
  return state.finalize();
}
export class MeasureStateSet {
  constructor(measures) {
    this.measures = measures;
    this.states = new Map();
    for (const measure of measures) {
      this.states.set(measure.name, createState(measure.aggregation));
    }
    this.rowCount = 0;
  }
  addRow(row) {
    this.rowCount++;
    for (const measure of this.measures) {
      const state = this.states.get(measure.name);
      if (measure.aggregation === "count" && measure.column === "*") {
        state.addRow();
      } else {
        state.add(row[measure.column]);
      }
    }
    return this;
  }
  removeRow(row) {
    this.rowCount--;
    for (const measure of this.measures) {
      const state = this.states.get(measure.name);
      if (typeof state.remove === "function") {
        if (measure.aggregation === "count" && measure.column === "*") state.value--;
        else state.remove(row[measure.column]);
      }
    }
    return this;
  }
  merge(other) {
    this.rowCount += other.rowCount;
    for (const measure of this.measures) {
      const mine = this.states.get(measure.name);
      const theirs = other.states.get(measure.name);
      if (mine && theirs) mine.merge(theirs.clone ? theirs.clone() : theirs);
    }
    return this;
  }
  clone() {
    const copy = new MeasureStateSet(this.measures);
    copy.rowCount = this.rowCount;
    for (const [name, state] of this.states) {
      copy.states.set(name, state.clone());
    }
    return copy;
  }
  finalize() {
    const out = {};
    for (const measure of this.measures) {
      out[measure.name] = this.states.get(measure.name).finalize();
    }
    out._count = this.rowCount;
    return out;
  }
  toJSON() {
    const states = {};
    for (const [name, state] of this.states) states[name] = state.toJSON();
    return { rowCount: this.rowCount, states };
  }
  static fromJSON(measures, json) {
    const set = new MeasureStateSet(measures);
    set.rowCount = json.rowCount;
    for (const [name, stateJson] of Object.entries(json.states)) {
      set.states.set(name, stateFromJSON(stateJson));
    }
    return set;
  }
}
export function weightedAverage(pairs) {
  let sum = 0;
  let weight = 0;
  for (const [value, w] of pairs) {
    if (value === null || value === undefined) continue;
    sum += value * w;
    weight += w;
  }
  return weight === 0 ? null : sum / weight;
}
export function percentOfTotal(value, total) {
  if (value === null || total === null || total === 0) return null;
  return (value / total) * 100;
}
export function growthRate(current, previous) {
  if (current === null || previous === null || previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}
export function compoundGrowth(start, end, periods) {
  if (!start || !end || periods <= 0 || start <= 0) return null;
  return Math.pow(end / start, 1 / periods) - 1;
}
export function movingAverage(values, windowSize) {
  const out = [];
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i] ?? 0;
    if (i >= windowSize) sum -= values[i - windowSize] ?? 0;
    const count = Math.min(i + 1, windowSize);
    out.push(sum / count);
  }
  return out;
}
export function exponentialSmoothing(values, alpha = 0.3) {
  if (values.length === 0) return [];
  const out = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(alpha * values[i] + (1 - alpha) * out[i - 1]);
  }
  return out;
}
export function zScores(values) {
  const nums = values.filter((v) => typeof v === "number");
  if (nums.length === 0) return values.map(() => null);
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  const variance = nums.reduce((a, b) => a + (b - mean) ** 2, 0) / nums.length;
  const sd = Math.sqrt(variance);
  return values.map((v) => (typeof v !== "number" || sd === 0 ? null : (v - mean) / sd));
}
export function correlation(xs, ys) {
  const pairs = [];
  for (let i = 0; i < Math.min(xs.length, ys.length); i++) {
    if (typeof xs[i] === "number" && typeof ys[i] === "number") pairs.push([xs[i], ys[i]]);
  }
  if (pairs.length < 2) return null;
  const meanX = pairs.reduce((a, p) => a + p[0], 0) / pairs.length;
  const meanY = pairs.reduce((a, p) => a + p[1], 0) / pairs.length;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (const [x, y] of pairs) {
    num += (x - meanX) * (y - meanY);
    denX += (x - meanX) ** 2;
    denY += (y - meanY) ** 2;
  }
  if (denX === 0 || denY === 0) return null;
  return num / Math.sqrt(denX * denY);
}
export function linearRegression(xs, ys) {
  const pairs = [];
  for (let i = 0; i < Math.min(xs.length, ys.length); i++) {
    if (typeof xs[i] === "number" && typeof ys[i] === "number") pairs.push([xs[i], ys[i]]);
  }
  if (pairs.length < 2) return null;
  const meanX = pairs.reduce((a, p) => a + p[0], 0) / pairs.length;
  const meanY = pairs.reduce((a, p) => a + p[1], 0) / pairs.length;
  let num = 0;
  let den = 0;
  for (const [x, y] of pairs) {
    num += (x - meanX) * (y - meanY);
    den += (x - meanX) ** 2;
  }
  const slope = den === 0 ? 0 : num / den;
  const intercept = meanY - slope * meanX;
  return { slope, intercept, predict: (x) => slope * x + intercept };
}
