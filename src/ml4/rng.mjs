export function hashSeed(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    let h = Math.floor(Math.abs(value)) >>> 0;
    h ^= h >>> 16;
    h = Math.imul(h, 0x21f0aaad);
    h ^= h >>> 15;
    h = Math.imul(h, 0x735a2d97);
    h ^= h >>> 15;
    return h >>> 0;
  }
  const text = String(value ?? "osaka");
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return h >>> 0;
}

export class SeededRNG {
  constructor(seed = 1) {
    this.seed = seed;
    this.state = hashSeed(seed) || 0x9e3779b9;
    this.spareGaussian = null;
    this.draws = 0;
  }

  nextUint32() {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    this.draws += 1;
    return (t ^ (t >>> 14)) >>> 0;
  }

  next() {
    return this.nextUint32() / 4294967296;
  }

  range(low, high) {
    if (!(high > low)) {
      throw new RangeError("range requires high > low");
    }
    return low + this.next() * (high - low);
  }

  int(low, highExclusive) {
    if (!Number.isInteger(low) || !Number.isInteger(highExclusive)) {
      throw new TypeError("int bounds must be integers");
    }
    if (highExclusive <= low) {
      throw new RangeError("int requires highExclusive > low");
    }
    return low + Math.floor(this.next() * (highExclusive - low));
  }

  bernoulli(probability) {
    if (probability < 0 || probability > 1) {
      throw new RangeError("probability must lie in [0, 1]");
    }
    return this.next() < probability;
  }

  choice(items) {
    if (!items || items.length === 0) {
      throw new RangeError("choice requires a non-empty array");
    }
    return items[this.int(0, items.length)];
  }

  sampleIndex(probabilities) {
    let total = 0;
    for (const p of probabilities) {
      if (p < 0 || !Number.isFinite(p)) {
        throw new RangeError("probabilities must be finite and non-negative");
      }
      total += p;
    }
    if (total <= 0) {
      throw new RangeError("probabilities must have positive mass");
    }
    let draw = this.next() * total;
    for (let i = 0; i < probabilities.length; i += 1) {
      draw -= probabilities[i];
      if (draw <= 0) {
        return i;
      }
    }
    return probabilities.length - 1;
  }

  shuffle(items) {
    const out = Array.from(items);
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = this.int(0, i + 1);
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  sampleWithoutReplacement(items, count) {
    if (count < 0 || count > items.length) {
      throw new RangeError("count out of bounds for sampling");
    }
    return this.shuffle(items).slice(0, count);
  }

  gaussian(meanValue = 0, stdDev = 1) {
    if (stdDev < 0) {
      throw new RangeError("stdDev must be non-negative");
    }
    if (this.spareGaussian !== null) {
      const value = this.spareGaussian;
      this.spareGaussian = null;
      return meanValue + stdDev * value;
    }
    let u = 0;
    let v = 0;
    let s = 0;
    do {
      u = this.next() * 2 - 1;
      v = this.next() * 2 - 1;
      s = u * u + v * v;
    } while (s >= 1 || s === 0);
    const scale = Math.sqrt((-2 * Math.log(s)) / s);
    this.spareGaussian = v * scale;
    return meanValue + stdDev * u * scale;
  }

  exponential(rate = 1) {
    if (rate <= 0) {
      throw new RangeError("rate must be positive");
    }
    return -Math.log(1 - this.next()) / rate;
  }

  gammaSample(shape) {
    if (shape <= 0) {
      throw new RangeError("shape must be positive");
    }
    if (shape < 1) {
      const boost = this.gammaSample(shape + 1);
      return boost * Math.pow(this.next(), 1 / shape);
    }
    const d = shape - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    for (;;) {
      let x = this.gaussian();
      let v = 1 + c * x;
      if (v <= 0) {
        continue;
      }
      v = v * v * v;
      const u = this.next();
      if (u < 1 - 0.0331 * x * x * x * x) {
        return d * v;
      }
      if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) {
        return d * v;
      }
    }
  }

  beta(alpha, betaParam) {
    const x = this.gammaSample(alpha);
    const y = this.gammaSample(betaParam);
    if (x + y === 0) {
      return 0.5;
    }
    return x / (x + y);
  }

  dirichlet(alphas) {
    const samples = alphas.map((a) => this.gammaSample(a));
    const total = samples.reduce((sum, v) => sum + v, 0);
    return samples.map((v) => v / total);
  }

  fork(label = "") {
    const childSeed = hashSeed(`${this.seed}:${label}:${this.nextUint32()}`);
    return new SeededRNG(childSeed);
  }

  snapshot() {
    return {
      seed: this.seed,
      state: this.state,
      draws: this.draws,
      spareGaussian: this.spareGaussian,
    };
  }

  restore(snapshot) {
    this.seed = snapshot.seed;
    this.state = snapshot.state >>> 0;
    this.draws = snapshot.draws ?? 0;
    this.spareGaussian = snapshot.spareGaussian ?? null;
    return this;
  }

  fill(count, fn) {
    const out = new Array(count);
    for (let i = 0; i < count; i += 1) {
      out[i] = fn(this, i);
    }
    return out;
  }
}

export function clamp(value, low, high) {
  if (value < low) {
    return low;
  }
  if (value > high) {
    return high;
  }
  return value;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function argmax(values) {
  let bestIndex = 0;
  let bestValue = values[0];
  for (let i = 1; i < values.length; i += 1) {
    if (values[i] > bestValue) {
      bestValue = values[i];
      bestIndex = i;
    }
  }
  return bestIndex;
}

export function argmin(values) {
  let bestIndex = 0;
  let bestValue = values[0];
  for (let i = 1; i < values.length; i += 1) {
    if (values[i] < bestValue) {
      bestValue = values[i];
      bestIndex = i;
    }
  }
  return bestIndex;
}

export function maxValue(values) {
  return values[argmax(values)];
}

export function minValue(values) {
  return values[argmin(values)];
}

export function sum(values) {
  let total = 0;
  for (const value of values) {
    total += value;
  }
  return total;
}

export function mean(values) {
  if (values.length === 0) {
    return 0;
  }
  return sum(values) / values.length;
}

export function variance(values, sample = false) {
  if (values.length === 0) {
    return 0;
  }
  const m = mean(values);
  let acc = 0;
  for (const value of values) {
    acc += (value - m) * (value - m);
  }
  const denom = sample ? Math.max(1, values.length - 1) : values.length;
  return acc / denom;
}

export function stdDev(values, sample = false) {
  return Math.sqrt(variance(values, sample));
}

export function median(values) {
  if (values.length === 0) {
    return 0;
  }
  const sorted = Array.from(values).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

export function quantile(values, q) {
  if (values.length === 0) {
    return 0;
  }
  const sorted = Array.from(values).sort((a, b) => a - b);
  const pos = clamp(q, 0, 1) * (sorted.length - 1);
  const low = Math.floor(pos);
  const high = Math.ceil(pos);
  if (low === high) {
    return sorted[low];
  }
  return lerp(sorted[low], sorted[high], pos - low);
}

export function softmax(logits, temperature = 1) {
  if (temperature <= 0) {
    throw new RangeError("temperature must be positive");
  }
  const scaled = logits.map((v) => v / temperature);
  const peak = maxValue(scaled);
  const exps = scaled.map((v) => Math.exp(v - peak));
  const total = sum(exps);
  return exps.map((v) => v / total);
}

export function logSumExp(values) {
  const peak = maxValue(values);
  if (!Number.isFinite(peak)) {
    return peak;
  }
  let acc = 0;
  for (const value of values) {
    acc += Math.exp(value - peak);
  }
  return peak + Math.log(acc);
}

export function oneHot(index, size) {
  const out = new Array(size).fill(0);
  if (index < 0 || index >= size) {
    throw new RangeError("oneHot index out of bounds");
  }
  out[index] = 1;
  return out;
}

export function dot(a, b) {
  if (a.length !== b.length) {
    throw new RangeError("dot product dimension mismatch");
  }
  let acc = 0;
  for (let i = 0; i < a.length; i += 1) {
    acc += a[i] * b[i];
  }
  return acc;
}

export function norm(values) {
  return Math.sqrt(dot(values, values));
}

export function discountedReturn(rewards, gamma) {
  let acc = 0;
  let discount = 1;
  for (const reward of rewards) {
    acc += discount * reward;
    discount *= gamma;
  }
  return acc;
}

export function returnsToGo(rewards, gamma) {
  const out = new Array(rewards.length).fill(0);
  let acc = 0;
  for (let i = rewards.length - 1; i >= 0; i -= 1) {
    acc = rewards[i] + gamma * acc;
    out[i] = acc;
  }
  return out;
}

export function normalize(values, epsilon = 1e-8) {
  const m = mean(values);
  const sd = stdDev(values) + epsilon;
  return values.map((v) => (v - m) / sd);
}

export function assertFiniteNumber(value, name) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
  return value;
}
