import { ValidationError } from "./errors.mjs";
import { clone, compareValues, getPath, hashValue, quantile, stableStringify } from "./util.mjs";

function numeric(value, name) {
  if (typeof value !== "number" || Number.isNaN(value)) {
    throw new ValidationError(`${name} aggregation requires numeric values`, { value });
  }
  return value;
}
export class CountAggregator {
  constructor() { this.kind = "count"; }
  create() { return { n: 0 }; }
  add(acc) { acc.n++; return acc; }
  merge(a, b) { return { n: a.n + b.n }; }
  result(acc) { return acc.n; }
  serialize(acc) { return { n: acc.n }; }
  deserialize(data) { return { n: data.n ?? 0 }; }
}
export class SumAggregator {
  constructor(field) { this.kind = "sum"; this.field = field; }
  create() { return { total: 0, n: 0 }; }
  add(acc, event) {
    const v = this.field === undefined ? event : getPath(event, this.field);
    acc.total += numeric(v, "sum");
    acc.n++;
    return acc;
  }
  merge(a, b) { return { total: a.total + b.total, n: a.n + b.n }; }
  result(acc) { return acc.total; }
  serialize(acc) { return { ...acc }; }
  deserialize(data) { return { total: data.total ?? 0, n: data.n ?? 0 }; }
}
export class AvgAggregator {
  constructor(field) { this.kind = "avg"; this.field = field; }
  create() { return { total: 0, n: 0 }; }
  add(acc, event) {
    const v = this.field === undefined ? event : getPath(event, this.field);
    acc.total += numeric(v, "avg");
    acc.n++;
    return acc;
  }
  merge(a, b) { return { total: a.total + b.total, n: a.n + b.n }; }
  result(acc) { return acc.n === 0 ? null : acc.total / acc.n; }
  serialize(acc) { return { ...acc }; }
  deserialize(data) { return { total: data.total ?? 0, n: data.n ?? 0 }; }
}
export class MinAggregator {
  constructor(field) { this.kind = "min"; this.field = field; }
  create() { return { value: null, n: 0 }; }
  add(acc, event) {
    const v = this.field === undefined ? event : getPath(event, this.field);
    if (acc.value === null || compareValues(v, acc.value) < 0) acc.value = clone(v);
    acc.n++;
    return acc;
  }
  merge(a, b) {
    if (a.value === null) return { value: clone(b.value), n: a.n + b.n };
    if (b.value === null) return { value: clone(a.value), n: a.n + b.n };
    return { value: clone(compareValues(a.value, b.value) <= 0 ? a.value : b.value), n: a.n + b.n };
  }
  result(acc) { return acc.value; }
  serialize(acc) { return { value: clone(acc.value), n: acc.n }; }
  deserialize(data) { return { value: data.value ?? null, n: data.n ?? 0 }; }
}
export class MaxAggregator {
  constructor(field) { this.kind = "max"; this.field = field; }
  create() { return { value: null, n: 0 }; }
  add(acc, event) {
    const v = this.field === undefined ? event : getPath(event, this.field);
    if (acc.value === null || compareValues(v, acc.value) > 0) acc.value = clone(v);
    acc.n++;
    return acc;
  }
  merge(a, b) {
    if (a.value === null) return { value: clone(b.value), n: a.n + b.n };
    if (b.value === null) return { value: clone(a.value), n: a.n + b.n };
    return { value: clone(compareValues(a.value, b.value) >= 0 ? a.value : b.value), n: a.n + b.n };
  }
  result(acc) { return acc.value; }
  serialize(acc) { return { value: clone(acc.value), n: acc.n }; }
  deserialize(data) { return { value: data.value ?? null, n: data.n ?? 0 }; }
}
export class VarianceAggregator {
  constructor(field, sample = false) {
    this.kind = sample ? "stddevSamp" : "variance";
    this.field = field;
    this.sample = sample;
  }
  create() { return { n: 0, mean: 0, m2: 0 }; }
  add(acc, event) {
    const v = numeric(this.field === undefined ? event : getPath(event, this.field), "variance");
    acc.n++;
    const delta = v - acc.mean;
    acc.mean += delta / acc.n;
    const delta2 = v - acc.mean;
    acc.m2 += delta * delta2;
    return acc;
  }
  merge(a, b) {
    if (a.n === 0) return { ...b };
    if (b.n === 0) return { ...a };
    const n = a.n + b.n;
    const delta = b.mean - a.mean;
    const mean = a.mean + (delta * b.n) / n;
    const m2 = a.m2 + b.m2 + (delta * delta * a.n * b.n) / n;
    return { n, mean, m2 };
  }
  variance(acc) {
    if (acc.n === 0) return null;
    if (this.sample) return acc.n < 2 ? null : acc.m2 / (acc.n - 1);
    return acc.m2 / acc.n;
  }
  result(acc) { return this.variance(acc); }
  serialize(acc) { return { ...acc }; }
  deserialize(data) { return { n: data.n ?? 0, mean: data.mean ?? 0, m2: data.m2 ?? 0 }; }
}
export class StddevAggregator extends VarianceAggregator {
  constructor(field, sample = false) {
    super(field, sample);
    this.kind = sample ? "stddevSamp" : "stddev";
  }
  result(acc) {
    const variance = this.variance(acc);
    return variance === null ? null : Math.sqrt(variance);
  }
}
export class FirstAggregator {
  constructor(field) { this.kind = "first"; this.field = field; }
  create() { return { value: null, ts: null, seen: false }; }
  add(acc, event, timestamp = 0) {
    if (!acc.seen || timestamp < acc.ts) {
      acc.value = clone(this.field === undefined ? event : getPath(event, this.field));
      acc.ts = timestamp;
      acc.seen = true;
    }
    return acc;
  }
  merge(a, b) {
    if (!a.seen) return clone(b);
    if (!b.seen) return clone(a);
    return clone(a.ts <= b.ts ? a : b);
  }
  result(acc) { return acc.seen ? acc.value : null; }
  serialize(acc) { return clone(acc); }
  deserialize(data) { return { value: data.value ?? null, ts: data.ts ?? null, seen: Boolean(data.seen) }; }
}
export class LastAggregator {
  constructor(field) { this.kind = "last"; this.field = field; }
  create() { return { value: null, ts: null, seen: false }; }
  add(acc, event, timestamp = 0) {
    if (!acc.seen || timestamp >= acc.ts) {
      acc.value = clone(this.field === undefined ? event : getPath(event, this.field));
      acc.ts = timestamp;
      acc.seen = true;
    }
    return acc;
  }
  merge(a, b) {
    if (!a.seen) return clone(b);
    if (!b.seen) return clone(a);
    return clone(a.ts >= b.ts ? a : b);
  }
  result(acc) { return acc.seen ? acc.value : null; }
  serialize(acc) { return clone(acc); }
  deserialize(data) { return { value: data.value ?? null, ts: data.ts ?? null, seen: Boolean(data.seen) }; }
}
export class CollectAggregator {
  constructor(field, limit = 1000) {
    this.kind = "collect";
    this.field = field;
    this.limit = limit;
  }
  create() { return { items: [], truncated: 0 }; }
  add(acc, event) {
    if (acc.items.length >= this.limit) {
      acc.truncated++;
      return acc;
    }
    acc.items.push(clone(this.field === undefined ? event : getPath(event, this.field)));
    return acc;
  }
  merge(a, b) {
    const items = [...a.items, ...b.items].slice(0, this.limit);
    const truncated = a.truncated + b.truncated + Math.max(0, a.items.length + b.items.length - this.limit);
    return { items: clone(items), truncated };
  }
  result(acc) { return clone(acc.items); }
  serialize(acc) { return clone(acc); }
  deserialize(data) { return { items: clone(data.items ?? []), truncated: data.truncated ?? 0 }; }
}
export class DistinctAggregator {
  constructor(field) { this.kind = "distinct"; this.field = field; }
  create() { return { values: new Map() }; }
  add(acc, event) {
    const v = this.field === undefined ? event : getPath(event, this.field);
    acc.values.set(stableStringify(v), clone(v));
    return acc;
  }
  merge(a, b) {
    const values = new Map(a.values);
    for (const [k, v] of b.values) values.set(k, clone(v));
    return { values };
  }
  result(acc) { return acc.values.size; }
  values(acc) { return [...acc.values.values()]; }
  serialize(acc) { return { values: [...acc.values.values()] }; }
  deserialize(data) {
    const values = new Map();
    for (const v of data.values ?? []) values.set(stableStringify(v), v);
    return { values };
  }
}
export class ApproxDistinctAggregator {
  constructor(field, precision = 12) {
    if (precision < 4 || precision > 18) throw new ValidationError("HLL precision must be 4..18");
    this.kind = "approxDistinct";
    this.field = field;
    this.precision = precision;
    this.m = 1 << precision;
  }
  create() { return { registers: new Array(this.m).fill(0) }; }
  add(acc, event) {
    const v = this.field === undefined ? event : getPath(event, this.field);
    const hash = hashValue(v);
    const index = Math.floor(hash / 4294967296) % this.m;
    const rest = hash % 4294967296;
    let rank = 1;
    let bits = rest >>> 0;
    while (rank <= 32 && (bits & 0x80000000) === 0) {
      rank++;
      bits = (bits << 1) >>> 0;
      if (bits === 0) break;
    }
    if (rank > acc.registers[index]) acc.registers[index] = rank;
    return acc;
  }
  merge(a, b) {
    const registers = a.registers.map((r, i) => Math.max(r, b.registers[i] ?? 0));
    return { registers };
  }
  result(acc) {
    const m = this.m;
    let alpha;
    if (m === 16) alpha = 0.673;
    else if (m === 32) alpha = 0.697;
    else if (m === 64) alpha = 0.709;
    else alpha = 0.7213 / (1 + 1.079 / m);
    let harmonic = 0;
    let zeros = 0;
    for (const r of acc.registers) {
      harmonic += Math.pow(2, -r);
      if (r === 0) zeros++;
    }
    let estimate = alpha * m * m / harmonic;
    if (estimate <= 2.5 * m && zeros > 0) {
      estimate = m * Math.log(m / zeros);
    }
    return Math.round(estimate);
  }
  serialize(acc) { return { registers: [...acc.registers], precision: this.precision }; }
  deserialize(data) { return { registers: [...(data.registers ?? new Array(this.m).fill(0))] }; }
}
export class QuantileAggregator {
  constructor(field, q = 0.5, capacity = 10000) {
    if (q < 0 || q > 1) throw new ValidationError("quantile q must be 0..1");
    this.kind = "quantile";
    this.field = field;
    this.q = q;
    this.capacity = capacity;
  }
  create() { return { values: [], seen: 0 }; }
  add(acc, event) {
    const v = numeric(this.field === undefined ? event : getPath(event, this.field), "quantile");
    acc.seen++;
    if (acc.values.length < this.capacity) {
      acc.values.push(v);
    } else {
      const slot = Math.floor(Math.random() * acc.seen);
      if (slot < this.capacity) acc.values[slot] = v;
    }
    return acc;
  }
  merge(a, b) {
    return { values: [...a.values, ...b.values].slice(0, this.capacity), seen: a.seen + b.seen };
  }
  result(acc) {
    if (acc.values.length === 0) return null;
    const sorted = [...acc.values].sort((x, y) => x - y);
    return quantile(sorted, this.q);
  }
  serialize(acc) { return { values: [...acc.values], seen: acc.seen }; }
  deserialize(data) { return { values: [...(data.values ?? [])], seen: data.seen ?? 0 }; }
}
export class TopKAggregator {
  constructor(field, k = 10, order = "desc") {
    if (!Number.isInteger(k) || k <= 0) throw new ValidationError("topK k must be positive");
    this.kind = "topK";
    this.field = field;
    this.k = k;
    this.order = order;
  }
  create() { return { items: [] }; }
  _sort(items) {
    const sorted = [...items].sort(compareValues);
    if (this.order === "desc") sorted.reverse();
    return sorted.slice(0, this.k);
  }
  add(acc, event) {
    const v = this.field === undefined ? event : getPath(event, this.field);
    acc.items.push(clone(v));
    acc.items = this._sort(acc.items);
    return acc;
  }
  merge(a, b) { return { items: this._sort([...a.items, ...b.items]) }; }
  result(acc) { return clone(acc.items); }
  serialize(acc) { return { items: clone(acc.items) }; }
  deserialize(data) { return { items: clone(data.items ?? []) }; }
}
export class HistogramAggregator {
  constructor(field, buckets) {
    if (!Array.isArray(buckets) || buckets.length === 0) throw new ValidationError("histogram needs bucket bounds");
    this.kind = "histogram";
    this.field = field;
    this.buckets = [...buckets].sort((a, b) => a - b);
  }
  create() { return { counts: new Array(this.buckets.length + 1).fill(0), n: 0 }; }
  add(acc, event) {
    const v = numeric(this.field === undefined ? event : getPath(event, this.field), "histogram");
    let idx = this.buckets.findIndex((bound) => v < bound);
    if (idx === -1) idx = this.buckets.length;
    acc.counts[idx]++;
    acc.n++;
    return acc;
  }
  merge(a, b) {
    return { counts: a.counts.map((c, i) => c + (b.counts[i] ?? 0)), n: a.n + b.n };
  }
  result(acc) {
    const labels = [];
    for (let i = 0; i <= this.buckets.length; i++) {
      const lo = i === 0 ? "-inf" : String(this.buckets[i - 1]);
      const hi = i === this.buckets.length ? "+inf" : String(this.buckets[i]);
      labels.push({ bucket: `[${lo},${hi})`, count: acc.counts[i] });
    }
    return labels;
  }
  serialize(acc) { return { counts: [...acc.counts], n: acc.n }; }
  deserialize(data) { return { counts: [...(data.counts ?? [])], n: data.n ?? 0 }; }
}
export class ProductAggregator {
  constructor(field) { this.kind = "product"; this.field = field; }
  create() { return { value: 1, n: 0 }; }
  add(acc, event) {
    acc.value *= numeric(this.field === undefined ? event : getPath(event, this.field), "product");
    acc.n++;
    return acc;
  }
  merge(a, b) { return { value: a.value * b.value, n: a.n + b.n }; }
  result(acc) { return acc.n === 0 ? null : acc.value; }
  serialize(acc) { return { ...acc }; }
  deserialize(data) { return { value: data.value ?? 1, n: data.n ?? 0 }; }
}
export class StringAggAggregator {
  constructor(field, separator = ",") {
    this.kind = "stringAgg";
    this.field = field;
    this.separator = separator;
  }
  create() { return { parts: [] }; }
  add(acc, event) {
    const v = this.field === undefined ? event : getPath(event, this.field);
    acc.parts.push(String(v));
    return acc;
  }
  merge(a, b) { return { parts: [...a.parts, ...b.parts] }; }
  result(acc) { return acc.parts.join(this.separator); }
  serialize(acc) { return { parts: [...acc.parts] }; }
  deserialize(data) { return { parts: [...(data.parts ?? [])] }; }
}
export class CustomAggregator {
  constructor({ create, add, merge, result, serialize, deserialize }) {
    if (typeof create !== "function" || typeof add !== "function" || typeof result !== "function") {
      throw new ValidationError("custom aggregator requires create/add/result");
    }
    this.kind = "custom";
    this._create = create;
    this._add = add;
    this._merge = merge;
    this._result = result;
    this._serialize = serialize;
    this._deserialize = deserialize;
  }
  create() { return this._create(); }
  add(acc, event, ts) { return this._add(acc, event, ts) ?? acc; }
  merge(a, b) {
    if (!this._merge) throw new ValidationError("custom aggregator has no merge function");
    return this._merge(a, b);
  }
  result(acc) { return this._result(acc); }
  serialize(acc) { return this._serialize ? this._serialize(acc) : clone(acc); }
  deserialize(data) { return this._deserialize ? this._deserialize(data) : clone(data); }
}
export function createAggregator(spec) {
  if (spec && typeof spec.create === "function" && typeof spec.add === "function") return spec;
  if (typeof spec === "string") spec = { kind: spec };
  const kind = spec.kind ?? spec.type ?? spec.fn;
  const field = spec.field ?? spec.column;
  switch (kind) {
    case "count": return new CountAggregator();
    case "sum": return new SumAggregator(field);
    case "avg": case "mean": return new AvgAggregator(field);
    case "min": return new MinAggregator(field);
    case "max": return new MaxAggregator(field);
    case "variance": case "var": return new VarianceAggregator(field, spec.sample);
    case "stddev": case "std": return new StddevAggregator(field, spec.sample);
    case "first": return new FirstAggregator(field);
    case "last": return new LastAggregator(field);
    case "collect": return new CollectAggregator(field, spec.limit);
    case "distinct": case "countDistinct": return new DistinctAggregator(field);
    case "approxDistinct": return new ApproxDistinctAggregator(field, spec.precision);
    case "quantile": case "median": return new QuantileAggregator(field, spec.q ?? (kind === "median" ? 0.5 : 0.5));
    case "topK": return new TopKAggregator(field, spec.k, spec.order);
    case "histogram": return new HistogramAggregator(field, spec.buckets);
    case "product": return new ProductAggregator(field);
    case "stringAgg": return new StringAggAggregator(field, spec.separator);
    case "custom": return new CustomAggregator(spec);
    default: throw new ValidationError(`unknown aggregator kind: ${kind}`);
  }
}
export class CompositeAggregator {
  constructor(specs) {
    this.kind = "composite";
    this.entries = Object.entries(specs).map(([name, spec]) => [name, createAggregator(spec)]);
    if (this.entries.length === 0) throw new ValidationError("composite aggregator needs at least one entry");
  }
  create() {
    const acc = {};
    for (const [name, agg] of this.entries) acc[name] = agg.create();
    return acc;
  }
  add(acc, event, timestamp) {
    for (const [name, agg] of this.entries) acc[name] = agg.add(acc[name], event, timestamp);
    return acc;
  }
  merge(a, b) {
    const out = {};
    for (const [name, agg] of this.entries) out[name] = agg.merge(a[name], b[name]);
    return out;
  }
  result(acc) {
    const out = {};
    for (const [name, agg] of this.entries) out[name] = agg.result(acc[name]);
    return out;
  }
  serialize(acc) {
    const out = {};
    for (const [name, agg] of this.entries) out[name] = agg.serialize(acc[name]);
    return out;
  }
  deserialize(data) {
    const out = {};
    for (const [name, agg] of this.entries) out[name] = agg.deserialize(data[name] ?? {});
    return out;
  }
  names() { return this.entries.map(([name]) => name); }
}
export function aggregateEvents(events, spec, timestampExtractor = () => 0) {
  const agg = spec instanceof CompositeAggregator ? spec : createAggregator(spec);
  let acc = agg.create();
  for (const event of events) acc = agg.add(acc, event, timestampExtractor(event));
  return agg.result(acc);
}
export const aggregators = Object.freeze({
  count: () => new CountAggregator(),
  sum: (field) => new SumAggregator(field),
  avg: (field) => new AvgAggregator(field),
  min: (field) => new MinAggregator(field),
  max: (field) => new MaxAggregator(field),
  first: (field) => new FirstAggregator(field),
  last: (field) => new LastAggregator(field),
  collect: (field, limit) => new CollectAggregator(field, limit),
  distinct: (field) => new DistinctAggregator(field),
  median: (field) => new QuantileAggregator(field, 0.5),
});
