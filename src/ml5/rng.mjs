export function hashSeed(seed) {
  let h = 2166136261 >>> 0;
  const text = String(seed);
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519);
  h ^= h >>> 13;
  return h >>> 0;
}
export class Rng {
  constructor(seed = 1) {
    this.state = hashSeed(seed) || 2463534242;
    this.spareGaussian = null;
    this.seedLabel = String(seed);
    this.draws = 0;
  }
  nextUint32() {
    let x = this.state >>> 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    this.draws += 1;
    return this.state;
  }
  next() {
    return this.nextUint32() / 4294967296;
  }
  uniform(low = 0, high = 1) {
    if (!(high > low)) throw new RangeError('uniform requires high > low');
    return low + (high - low) * this.next();
  }
  integer(low, highExclusive) {
    if (!Number.isInteger(low) || !Number.isInteger(highExclusive)) {
      throw new TypeError('integer bounds must be integers');
    }
    if (highExclusive <= low) throw new RangeError('empty integer range');
    return low + Math.floor(this.next() * (highExclusive - low));
  }
  boolean(probability = 0.5) {
    if (probability < 0 || probability > 1) throw new RangeError('bad probability');
    return this.next() < probability;
  }
  gaussian(mean = 0, std = 1) {
    if (std < 0) throw new RangeError('std must be non-negative');
    if (this.spareGaussian !== null) {
      const value = this.spareGaussian;
      this.spareGaussian = null;
      return mean + std * value;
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
    return mean + std * u * scale;
  }
  exponential(rate = 1) {
    if (rate <= 0) throw new RangeError('rate must be positive');
    return -Math.log(1 - this.next()) / rate;
  }
  laplace(location = 0, scale = 1) {
    const u = this.next() - 0.5;
    const sign = u < 0 ? -1 : 1;
    return location - scale * sign * Math.log(1 - 2 * Math.abs(u));
  }
  choice(items) {
    if (!items.length) throw new RangeError('choice from empty array');
    return items[this.integer(0, items.length)];
  }
  weightedChoice(items, weights) {
    if (items.length !== weights.length || !items.length) {
      throw new RangeError('weightedChoice length mismatch');
    }
    let total = 0;
    for (const w of weights) {
      if (w < 0 || !Number.isFinite(w)) throw new RangeError('bad weight');
      total += w;
    }
    if (total <= 0) throw new RangeError('weights sum to zero');
    let ticket = this.next() * total;
    for (let i = 0; i < items.length; i++) {
      ticket -= weights[i];
      if (ticket <= 0) return items[i];
    }
    return items[items.length - 1];
  }
  shuffle(items) {
    const out = Array.from(items);
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.integer(0, i + 1);
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }
  permutation(n) {
    const out = new Array(n);
    for (let i = 0; i < n; i++) out[i] = i;
    return this.shuffle(out);
  }
  sampleIndices(n, count, replace = false) {
    if (count < 0) throw new RangeError('negative sample count');
    if (!replace && count > n) throw new RangeError('sample larger than population');
    if (replace) {
      const out = new Array(count);
      for (let i = 0; i < count; i++) out[i] = this.integer(0, n);
      return out;
    }
    return this.permutation(n).slice(0, count);
  }
  normalArray(count, mean = 0, std = 1) {
    const out = new Float64Array(count);
    for (let i = 0; i < count; i++) out[i] = this.gaussian(mean, std);
    return out;
  }
  uniformArray(count, low = -1, high = 1) {
    const out = new Float64Array(count);
    for (let i = 0; i < count; i++) out[i] = this.uniform(low, high);
    return out;
  }
  normalMatrix(rows, cols, std = 1) {
    const out = [];
    for (let r = 0; r < rows; r++) {
      const row = new Array(cols);
      for (let c = 0; c < cols; c++) row[c] = this.gaussian(0, std);
      out.push(row);
    }
    return out;
  }
  fork(label) {
    return new Rng(`${this.seedLabel}:${label}:${this.nextUint32()}`);
  }
  snapshot() {
    return { state: this.state, spareGaussian: this.spareGaussian, draws: this.draws };
  }
  restore(snapshot) {
    this.state = snapshot.state >>> 0;
    this.spareGaussian = snapshot.spareGaussian;
    this.draws = snapshot.draws;
    return this;
  }
}
export function xavierStd(fanIn, fanOut) {
  return Math.sqrt(2 / (fanIn + fanOut));
}
export function heStd(fanIn) {
  return Math.sqrt(2 / fanIn);
}
export function xavierLimit(fanIn, fanOut) {
  return Math.sqrt(6 / (fanIn + fanOut));
}
export function initWeightData(rows, cols, rng, scheme = 'xavier') {
  const out = new Float64Array(rows * cols);
  if (scheme === 'zeros') return out;
  if (scheme === 'ones') {
    out.fill(1);
    return out;
  }
  if (scheme === 'orthogonal') return orthogonalData(rows, cols, rng);
  let std = 0.01;
  if (scheme === 'xavier') std = xavierStd(rows, cols);
  else if (scheme === 'he') std = heStd(rows);
  else if (scheme === 'small') std = 0.02;
  else if (scheme === 'normal') std = 1;
  else throw new RangeError(`unknown init scheme ${scheme}`);
  for (let i = 0; i < out.length; i++) out[i] = rng.gaussian(0, std);
  return out;
}
export function orthogonalData(rows, cols, rng, gain = 1) {
  const tall = rows >= cols;
  const n = tall ? rows : cols;
  const m = tall ? cols : rows;
  const columns = [];
  for (let c = 0; c < m; c++) {
    const vec = new Float64Array(n);
    for (let i = 0; i < n; i++) vec[i] = rng.gaussian();
    for (const prev of columns) {
      let dot = 0;
      for (let i = 0; i < n; i++) dot += vec[i] * prev[i];
      for (let i = 0; i < n; i++) vec[i] -= dot * prev[i];
    }
    let norm = 0;
    for (let i = 0; i < n; i++) norm += vec[i] * vec[i];
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < n; i++) vec[i] = (vec[i] / norm) * gain;
    columns.push(vec);
  }
  const out = new Float64Array(rows * cols);
  for (let c = 0; c < m; c++) {
    for (let i = 0; i < n; i++) {
      if (tall) out[i * cols + c] = columns[c][i];
      else out[c * cols + i] = columns[c][i];
    }
  }
  return out;
}
export function dirichlet(rng, alphas) {
  const draws = alphas.map((alpha) => {
    if (alpha <= 0) throw new RangeError('dirichlet alpha must be positive');
    let x = 0;
    const whole = Math.floor(alpha);
    for (let i = 0; i < whole; i++) x += rng.exponential(1);
    const frac = alpha - whole;
    if (frac > 0) x += Math.pow(rng.next(), 1 / frac) * rng.exponential(1);
    return x;
  });
  const total = draws.reduce((a, b) => a + b, 0) || 1;
  return draws.map((x) => x / total);
}
export function categorical(rng, probabilities) {
  return rng.weightedChoice(probabilities.map((_, i) => i), probabilities);
}
export function stratifiedIndices(labels, fraction, rng) {
  const byLabel = new Map();
  labels.forEach((label, index) => {
    if (!byLabel.has(label)) byLabel.set(label, []);
    byLabel.get(label).push(index);
  });
  const picked = [];
  const rest = [];
  for (const indices of byLabel.values()) {
    const shuffled = rng.shuffle(indices);
    const cut = Math.round(shuffled.length * fraction);
    picked.push(...shuffled.slice(0, cut));
    rest.push(...shuffled.slice(cut));
  }
  return { picked: rng.shuffle(picked), rest: rng.shuffle(rest) };
}
