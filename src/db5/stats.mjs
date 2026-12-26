import { compareValues, hashValue } from './types.mjs';
export class HyperLogLog {
  constructor(p = 10) {
    this.p = p;
    this.m = 1 << p;
    this.registers = new Uint8Array(this.m);
  }
  add(value) {
    let h = hashValue(value);
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
    h >>>= 0;
    const idx = h >>> (32 - this.p);
    const rest = (h << this.p) >>> 0;
    let rank = 1;
    let mask = 0x80000000;
    while (rank <= 32 - this.p && (rest & mask) === 0) {
      rank++;
      mask >>>= 1;
    }
    if (rank > this.registers[idx]) this.registers[idx] = rank;
  }
  estimate() {
    const m = this.m;
    let sum = 0;
    let zeros = 0;
    for (const r of this.registers) {
      sum += Math.pow(2, -r);
      if (r === 0) zeros++;
    }
    const alpha = m === 16 ? 0.673 : m === 32 ? 0.697 : m === 64 ? 0.709 : 0.7213 / (1 + 1.079 / m);
    let est = alpha * m * m / sum;
    if (est <= 2.5 * m && zeros > 0) est = m * Math.log(m / zeros);
    return est;
  }
  merge(other) {
    if (other.m !== this.m) throw new Error('HLL size mismatch');
    for (let i = 0; i < this.m; i++) this.registers[i] = Math.max(this.registers[i], other.registers[i]);
    return this;
  }
}
export function columnStats(values) {
  let nullCount = 0;
  let min = null;
  let max = null;
  let sum = 0;
  let numericCount = 0;
  let sumSq = 0;
  const distinct = new Set();
  const hll = new HyperLogLog(10);
  for (const v of values) {
    if (v === null) {
      nullCount++;
      continue;
    }
    distinct.add(v);
    hll.add(v);
    if (min === null || compareValues(v, min) < 0) min = v;
    if (max === null || compareValues(v, max) > 0) max = v;
    if (typeof v === 'number') {
      sum += v;
      sumSq += v * v;
      numericCount++;
    }
  }
  const count = values.length;
  const mean = numericCount ? sum / numericCount : null;
  const variance = numericCount ? Math.max(0, sumSq / numericCount - mean * mean) : null;
  return {
    count,
    nullCount,
    nonNull: count - nullCount,
    min,
    max,
    sum: numericCount ? sum : null,
    mean,
    variance,
    stddev: variance === null ? null : Math.sqrt(variance),
    distinct: distinct.size,
    distinctApprox: Math.round(hll.estimate()),
  };
}
export function mergeStats(a, b) {
  if (!a) return b;
  if (!b) return a;
  const count = a.count + b.count;
  const numericA = a.mean === null ? 0 : a.nonNull;
  const numericB = b.mean === null ? 0 : b.nonNull;
  const sum = (a.sum ?? 0) + (b.sum ?? 0);
  const mean = numericA + numericB ? sum / (numericA + numericB) : null;
  let min = a.min;
  if (b.min !== null && (min === null || compareValues(b.min, min) < 0)) min = b.min;
  let max = a.max;
  if (b.max !== null && (max === null || compareValues(b.max, max) > 0)) max = b.max;
  return {
    count,
    nullCount: a.nullCount + b.nullCount,
    nonNull: a.nonNull + b.nonNull,
    min,
    max,
    sum: mean === null ? null : sum,
    mean,
    variance: null,
    stddev: null,
    distinct: a.distinct + b.distinct,
    distinctApprox: a.distinctApprox + b.distinctApprox,
  };
}
export class Histogram {
  constructor(buckets = []) {
    this.buckets = buckets;
  }
  static equiDepth(values, bucketCount = 16) {
    const sorted = values.filter((v) => v !== null).slice().sort(compareValues);
    if (sorted.length === 0) return new Histogram([]);
    const buckets = [];
    const per = Math.ceil(sorted.length / bucketCount);
    for (let i = 0; i < sorted.length; i += per) {
      const slice = sorted.slice(i, i + per);
      buckets.push({ low: slice[0], high: slice[slice.length - 1], count: slice.length, distinct: new Set(slice).size });
    }
    return new Histogram(buckets);
  }
  static equiWidth(values, bucketCount = 16) {
    const nums = values.filter((v) => typeof v === 'number');
    if (nums.length === 0) return new Histogram([]);
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    const width = (max - min) / bucketCount || 1;
    const buckets = Array.from({ length: bucketCount }, (_, i) => ({ low: min + i * width, high: min + (i + 1) * width, count: 0, distinct: 0 }));
    for (const v of nums) {
      let idx = Math.floor((v - min) / width);
      if (idx >= bucketCount) idx = bucketCount - 1;
      buckets[idx].count++;
    }
    return new Histogram(buckets);
  }
  total() {
    return this.buckets.reduce((s, b) => s + b.count, 0);
  }
  estimateLessThan(value) {
    const total = this.total();
    if (total === 0) return 0;
    let rows = 0;
    for (const b of this.buckets) {
      if (compareValues(b.high, value) < 0) rows += b.count;
      else if (compareValues(b.low, value) < 0 && typeof b.low === 'number' && typeof b.high === 'number' && b.high > b.low) {
        rows += b.count * ((value - b.low) / (b.high - b.low));
      }
    }
    return rows / total;
  }
  estimateEqual(value) {
    const total = this.total();
    if (total === 0) return 0;
    for (const b of this.buckets) {
      if (compareValues(value, b.low) >= 0 && compareValues(value, b.high) <= 0) {
        return b.count / Math.max(1, b.distinct) / total;
      }
    }
    return 0;
  }
  estimateRange(low, high) {
    return Math.max(0, this.estimateLessThan(high) - this.estimateLessThan(low));
  }
  toJSON() {
    return { buckets: this.buckets };
  }
  static fromJSON(obj) {
    return new Histogram(obj?.buckets ?? []);
  }
}
export function selectivityForPredicate(stats, op, value, histogram = null) {
  if (!stats || stats.count === 0) return 0;
  if (op === 'IS NULL') return stats.nullCount / stats.count;
  if (op === 'IS NOT NULL') return stats.nonNull / stats.count;
  if (stats.min === null) return 0;
  if (op === '=' && compareValues(value, stats.min) < 0) return 0;
  if (op === '=' && compareValues(value, stats.max) > 0) return 0;
  if (histogram && histogram.buckets.length) {
    if (op === '=') return histogram.estimateEqual(value);
    if (op === '<' || op === '<=') return histogram.estimateLessThan(value);
    if (op === '>' || op === '>=') return 1 - histogram.estimateLessThan(value);
    if (op === '<>' || op === '!=') return 1 - histogram.estimateEqual(value);
  }
  if (op === '=') return stats.distinct ? 1 / stats.distinct : 0;
  if (typeof value === 'number' && typeof stats.min === 'number' && stats.max > stats.min) {
    const frac = Math.min(1, Math.max(0, (value - stats.min) / (stats.max - stats.min)));
    if (op === '<' || op === '<=') return frac;
    if (op === '>' || op === '>=') return 1 - frac;
  }
  return 0.33;
}
export function zoneCanMatch(stats, op, value) {
  if (!stats || stats.count === 0) return false;
  if (op === 'IS NULL') return stats.nullCount > 0;
  if (op === 'IS NOT NULL') return stats.nonNull > 0;
  if (stats.min === null || value === null) return false;
  switch (op) {
    case '=': return compareValues(value, stats.min) >= 0 && compareValues(value, stats.max) <= 0;
    case '<>':
    case '!=': return !(stats.min === stats.max && stats.min === value);
    case '<': return compareValues(stats.min, value) < 0;
    case '<=': return compareValues(stats.min, value) <= 0;
    case '>': return compareValues(stats.max, value) > 0;
    case '>=': return compareValues(stats.max, value) >= 0;
    default: return true;
  }
}
export function topValues(values, k = 10) {
  const counts = new Map();
  for (const v of values) {
    if (v === null) continue;
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, k).map(([value, count]) => ({ value, count }));
}
export function quantile(values, q) {
  const sorted = values.filter((v) => v !== null).slice().sort(compareValues);
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(q * sorted.length)));
  return sorted[idx];
}
export function correlation(xs, ys) {
  const pairs = [];
  for (let i = 0; i < Math.min(xs.length, ys.length); i++) {
    if (typeof xs[i] === 'number' && typeof ys[i] === 'number') pairs.push([xs[i], ys[i]]);
  }
  if (pairs.length < 2) return null;
  const mx = pairs.reduce((s, p) => s + p[0], 0) / pairs.length;
  const my = pairs.reduce((s, p) => s + p[1], 0) / pairs.length;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (const [x, y] of pairs) {
    num += (x - mx) * (y - my);
    dx += (x - mx) ** 2;
    dy += (y - my) ** 2;
  }
  if (dx === 0 || dy === 0) return 0;
  return num / Math.sqrt(dx * dy);
}
