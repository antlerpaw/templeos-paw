import { Rng } from './rng.mjs';
import { Tensor } from './tensor.mjs';
import { columnMeans, columnStds, oneHotRow } from './utils.mjs';
export function ringCenters(count = 8, radius = 2) {
  const centers = [];
  for (let i = 0; i < count; i++) {
    const angle = (2 * Math.PI * i) / count;
    centers.push([radius * Math.cos(angle), radius * Math.sin(angle)]);
  }
  return centers;
}
export function gridCenters(side = 3, spacing = 2) {
  const centers = [];
  const offset = ((side - 1) * spacing) / 2;
  for (let r = 0; r < side; r++) {
    for (let c = 0; c < side; c++) centers.push([c * spacing - offset, r * spacing - offset]);
  }
  return centers;
}
export function sampleGaussianMixture(count, options = {}) {
  const rng = options.rng || new Rng(31);
  const centers = options.centers || ringCenters(options.modes ?? 8, options.radius ?? 2);
  const std = options.std ?? 0.15;
  const weights = options.weights || centers.map(() => 1);
  const data = [];
  const labels = [];
  for (let i = 0; i < count; i++) {
    const label = rng.weightedChoice(centers.map((_, index) => index), weights);
    const center = centers[label];
    const row = center.map((value) => value + rng.gaussian(0, std));
    data.push(row);
    labels.push(label);
  }
  return { data, labels, centers };
}
export function sampleMoons(count, options = {}) {
  const rng = options.rng || new Rng(37);
  const noise = options.noise ?? 0.08;
  const data = [];
  const labels = [];
  for (let i = 0; i < count; i++) {
    const label = i % 2;
    const angle = rng.uniform(0, Math.PI);
    let x;
    let y;
    if (label === 0) {
      x = Math.cos(angle);
      y = Math.sin(angle) - 0.25;
    } else {
      x = 1 - Math.cos(angle);
      y = 0.75 - Math.sin(angle);
    }
    data.push([x - 0.5 + rng.gaussian(0, noise), y - 0.25 + rng.gaussian(0, noise)]);
    labels.push(label);
  }
  const order = rng.permutation(count);
  return {
    data: order.map((index) => data[index]),
    labels: order.map((index) => labels[index]),
  };
}
export function sampleCircles(count, options = {}) {
  const rng = options.rng || new Rng(41);
  const noise = options.noise ?? 0.05;
  const data = [];
  const labels = [];
  for (let i = 0; i < count; i++) {
    const label = i % 2;
    const radius = label === 0 ? 0.5 : 1.4;
    const angle = rng.uniform(0, 2 * Math.PI);
    data.push([
      radius * Math.cos(angle) + rng.gaussian(0, noise),
      radius * Math.sin(angle) + rng.gaussian(0, noise),
    ]);
    labels.push(label);
  }
  return { data, labels };
}
export function sampleCheckerboard(count, options = {}) {
  const rng = options.rng || new Rng(43);
  const data = [];
  const labels = [];
  while (data.length < count) {
    const x = rng.uniform(-2, 2);
    const y = rng.uniform(-2, 2);
    const cellX = Math.floor(x + 2);
    const cellY = Math.floor(y + 2);
    const label = (cellX + cellY) % 2;
    if (options.onlyEven && label !== 0) continue;
    data.push([x, y]);
    labels.push(label);
  }
  return { data, labels };
}
export function samplePinwheel(count, options = {}) {
  const rng = options.rng || new Rng(47);
  const arms = options.arms ?? 5;
  const data = [];
  const labels = [];
  for (let i = 0; i < count; i++) {
    const arm = rng.integer(0, arms);
    const radius = rng.uniform(0.2, 1.6);
    const angle = (2 * Math.PI * arm) / arms + radius * 0.7 + rng.gaussian(0, 0.08);
    data.push([radius * Math.cos(angle), radius * Math.sin(angle)]);
    labels.push(arm);
  }
  return { data, labels };
}
export function sampleSpiral(count, options = {}) {
  const rng = options.rng || new Rng(53);
  const noise = options.noise ?? 0.05;
  const data = [];
  const labels = [];
  for (let i = 0; i < count; i++) {
    const label = i % 2;
    const t = rng.uniform(0, 3 * Math.PI);
    const radius = 0.15 * t;
    const angle = t + label * Math.PI;
    data.push([
      radius * Math.cos(angle) + rng.gaussian(0, noise),
      radius * Math.sin(angle) + rng.gaussian(0, noise),
    ]);
    labels.push(label);
  }
  return { data, labels };
}
export function sampleSwissRoll2d(count, options = {}) {
  const rng = options.rng || new Rng(59);
  const data = [];
  const labels = [];
  for (let i = 0; i < count; i++) {
    const t = rng.uniform(0, 2.5 * Math.PI);
    const radius = 0.25 + 0.18 * t;
    data.push([
      radius * Math.cos(t) + rng.gaussian(0, 0.04),
      radius * Math.sin(t) + rng.gaussian(0, 0.04),
    ]);
    labels.push(Math.floor(t / Math.PI));
  }
  return { data, labels };
}
export function sampleBlobs(count, options = {}) {
  return sampleGaussianMixture(count, {
    ...options,
    centers: options.centers || [[-1.5, -1], [1.5, -0.5], [0, 1.5]],
    std: options.std ?? 0.35,
  });
}
const DIGIT_FONT = {
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  3: ['01110', '10001', '00001', '00110', '00001', '10001', '01110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
};
export function digitPattern8x8(digit) {
  const glyph = DIGIT_FONT[digit];
  if (!glyph) throw new RangeError(`unknown digit ${digit}`);
  const out = new Array(64).fill(-1);
  for (let r = 0; r < 7; r++) {
    for (let c = 0; c < 5; c++) {
      if (glyph[r][c] === '1') out[(r) * 8 + c + 1] = 1;
    }
  }
  return out;
}
export function shapePattern8x8(kind) {
  const out = new Array(64).fill(-1);
  const set = (r, c) => {
    if (r >= 0 && r < 8 && c >= 0 && c < 8) out[r * 8 + c] = 1;
  };
  if (kind === 'cross') {
    for (let i = 1; i < 7; i++) {
      set(3, i);
      set(4, i);
      set(i, 3);
      set(i, 4);
    }
  } else if (kind === 'x') {
    for (let i = 0; i < 8; i++) {
      set(i, i);
      set(i, 7 - i);
    }
  } else if (kind === 'ring') {
    for (let i = 1; i < 7; i++) {
      set(1, i);
      set(6, i);
      set(i, 1);
      set(i, 6);
    }
  } else if (kind === 'checker') {
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) if ((r + c) % 2 === 0) set(r, c);
    }
  } else if (kind === 'hbar') {
    for (let r = 3; r <= 4; r++) for (let c = 0; c < 8; c++) set(r, c);
  } else if (kind === 'vbar') {
    for (let c = 3; c <= 4; c++) for (let r = 0; r < 8; r++) set(r, c);
  } else if (kind === 'diagonal') {
    for (let i = 0; i < 8; i++) {
      set(i, i);
      set(i, Math.min(7, i + 1));
    }
  } else if (kind === 'corners') {
    for (const [r, c] of [[0, 0], [0, 7], [7, 0], [7, 7], [1, 1], [1, 6], [6, 1], [6, 6]]) {
      set(r, c);
    }
  } else if (kind === 'frame') {
    for (let i = 0; i < 8; i++) {
      set(0, i);
      set(7, i);
      set(i, 0);
      set(i, 7);
    }
  } else if (kind === 'plusThin') {
    for (let i = 0; i < 8; i++) {
      set(4, i);
      set(i, 4);
    }
  } else {
    throw new RangeError(`unknown pattern ${kind}`);
  }
  return out;
}
export const PATTERN_KINDS = [
  'cross', 'x', 'ring', 'checker', 'hbar', 'vbar', 'diagonal', 'corners', 'frame', 'plusThin',
];
export function shiftPattern8x8(flat, dx, dy) {
  const out = new Array(64).fill(-1);
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const nr = r + dy;
      const nc = c + dx;
      if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) out[nr * 8 + nc] = flat[r * 8 + c];
    }
  }
  return out;
}
export function flipPattern8x8(flat, horizontal = true) {
  const out = new Array(64).fill(-1);
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const nr = horizontal ? r : 7 - r;
      const nc = horizontal ? 7 - c : c;
      out[nr * 8 + nc] = flat[r * 8 + c];
    }
  }
  return out;
}
export function samplePatterns8x8(count, options = {}) {
  const rng = options.rng || new Rng(61);
  const kinds = options.kinds || PATTERN_KINDS;
  const noise = options.noise ?? 0.08;
  const flipProbability = options.flipProbability ?? 0.02;
  const jitter = options.jitter ?? 1;
  const data = [];
  const labels = [];
  for (let i = 0; i < count; i++) {
    const label = options.balanced ? i % kinds.length : rng.integer(0, kinds.length);
    let pattern = shapePattern8x8(kinds[label]);
    if (jitter > 0) {
      pattern = shiftPattern8x8(
        pattern,
        rng.integer(-jitter, jitter + 1),
        rng.integer(-jitter, jitter + 1),
      );
    }
    const row = pattern.map((value) => {
      let out = value + rng.gaussian(0, noise);
      if (rng.next() < flipProbability) out = -out;
      return Math.max(-1, Math.min(1, out));
    });
    data.push(row);
    labels.push(label);
  }
  return { data, labels, kinds };
}
export function sampleDigits8x8(count, options = {}) {
  const rng = options.rng || new Rng(67);
  const noise = options.noise ?? 0.08;
  const data = [];
  const labels = [];
  for (let i = 0; i < count; i++) {
    const label = options.balanced ? i % 10 : rng.integer(0, 10);
    let pattern = digitPattern8x8(label);
    if (options.jitter) {
      pattern = shiftPattern8x8(pattern, rng.integer(-1, 2), rng.integer(-1, 2));
    }
    data.push(pattern.map((value) => {
      return Math.max(-1, Math.min(1, value + rng.gaussian(0, noise)));
    }));
    labels.push(label);
  }
  return { data, labels };
}
export class Dataset {
  constructor(data, labels = null) {
    if (!data.length) throw new RangeError('empty dataset');
    this.data = data;
    this.labels = labels;
    this.dim = data[0].length;
  }
  get size() {
    return this.data.length;
  }
  batch(indices) {
    const rows = indices.map((index) => this.data[index]);
    const labels = this.labels ? indices.map((index) => this.labels[index]) : null;
    return { tensor: Tensor.constantFromRowsSafe(rows), rows, labels };
  }
  randomBatch(batchSize, rng) {
    const indices = [];
    for (let i = 0; i < batchSize; i++) indices.push(rng.integer(0, this.size));
    return this.batch(indices);
  }
  batches(batchSize, rng, shuffle = true) {
    const order = shuffle ? rng.permutation(this.size) : this.data.map((_, i) => i);
    const out = [];
    for (let start = 0; start < order.length; start += batchSize) {
      out.push(this.batch(order.slice(start, start + batchSize)));
    }
    return out;
  }
  split(fraction, rng) {
    const order = rng.permutation(this.size);
    const cut = Math.floor(this.size * fraction);
    const pick = (indices) => new Dataset(
      indices.map((index) => this.data[index]),
      this.labels ? indices.map((index) => this.labels[index]) : null,
    );
    return { first: pick(order.slice(0, cut)), second: pick(order.slice(cut)) };
  }
  means() {
    return columnMeans(this.data);
  }
  stds() {
    return columnStds(this.data);
  }
  normalized() {
    const means = this.means();
    const stds = this.stds().map((value) => value || 1);
    const rows = this.data.map((row) => row.map((value, i) => (value - means[i]) / stds[i]));
    return { dataset: new Dataset(rows, this.labels), means, stds };
  }
  classCounts() {
    const counts = new Map();
    for (const label of this.labels || []) counts.set(label, (counts.get(label) || 0) + 1);
    return Object.fromEntries([...counts.entries()].sort((a, b) => a[0] - b[0]));
  }
  subsetByLabel(label) {
    const indices = [];
    (this.labels || []).forEach((value, index) => {
      if (value === label) indices.push(index);
    });
    return new Dataset(
      indices.map((index) => this.data[index]),
      indices.map(() => label),
    );
  }
}
Tensor.constantFromRowsSafe = function constantFromRowsSafe(rows) {
  const tensor = Tensor.fromArray(rows);
  tensor.requiresGrad = false;
  return tensor;
};
export function rowsToTensor(rows, requiresGrad = false) {
  const tensor = Tensor.fromArray(rows);
  tensor.requiresGrad = requiresGrad;
  return tensor;
}
export function labelsToOneHot(labels, classes, smoothing = 0) {
  return rowsToTensor(labels.map((label) => oneHotRow(label, classes, smoothing)));
}
export function addGaussianNoise(rows, std, rng) {
  return rows.map((row) => row.map((value) => value + rng.gaussian(0, std)));
}
export function instanceNoiseTensor(tensor, std, rng) {
  if (std <= 0) return tensor;
  const noise = Tensor.constant(rng.normalArray(tensor.size, 0, std), [...tensor.shape]);
  return tensor.add(noise);
}
export function sampleLatent(batchSize, latentDim, rng, distribution = 'normal') {
  const data = new Float64Array(batchSize * latentDim);
  for (let i = 0; i < data.length; i++) {
    if (distribution === 'normal') data[i] = rng.gaussian();
    else if (distribution === 'uniform') data[i] = rng.uniform(-1, 1);
    else if (distribution === 'truncated') {
      let value = rng.gaussian();
      while (Math.abs(value) > 2) value = rng.gaussian();
      data[i] = value;
    } else {
      throw new RangeError(`unknown latent distribution ${distribution}`);
    }
  }
  const tensor = new Tensor(data, [batchSize, latentDim]);
  tensor.requiresGrad = false;
  return tensor;
}
export function sampleLabels(batchSize, classes, rng, balanced = false) {
  const labels = new Array(batchSize);
  for (let i = 0; i < batchSize; i++) {
    labels[i] = balanced ? i % classes : rng.integer(0, classes);
  }
  return balanced ? rng.shuffle(labels) : labels;
}
