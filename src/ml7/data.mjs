import { RNG, clamp } from "./rng.mjs";
import { makeImage, setPixel, cloneImage, channelStats } from "./image.mjs";

export const SHAPE_NAMES = ["circle", "square", "triangle", "cross", "diamond", "ring"];
export const DIGIT_FONT = [
  ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
  ["11111", "00010", "00100", "00010", "00001", "10001", "01110"],
  ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
];

function insideShape(shape, dx, dy, r) {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  switch (shape) {
    case 0:
      return dx * dx + dy * dy <= r * r;
    case 1:
      return ax <= r * 0.85 && ay <= r * 0.85;
    case 2:
      return dy <= r * 0.8 && dy >= -r && ax <= (r * 0.9 * (dy + r)) / (1.8 * r);
    case 3:
      return (ax <= r * 0.32 && ay <= r) || (ay <= r * 0.32 && ax <= r);
    case 4:
      return ax + ay <= r;
    case 5: {
      const d = Math.sqrt(dx * dx + dy * dy);
      return d <= r && d >= r * 0.55;
    }
    default:
      throw new RangeError(`unknown shape ${shape}`);
  }
}

export function renderShape(shape, opts = {}) {
  const rng = opts.rng || new RNG(opts.seed ?? 1);
  const size = opts.size ?? 12;
  const channels = opts.channels ?? 1;
  const noise = opts.noise ?? 0.05;
  const img = makeImage(size, size, channels);
  img.label = shape;
  const cx = (size - 1) / 2 + rng.uniform(-1, 1);
  const cy = (size - 1) / 2 + rng.uniform(-1, 1);
  const r = size * rng.uniform(0.28, 0.4);
  const fg = [];
  const bg = [];
  for (let ch = 0; ch < channels; ch++) {
    fg.push(channels === 1 ? rng.uniform(0.8, 1) : rng.uniform(0.55, 1));
    bg.push(channels === 1 ? rng.uniform(0, 0.12) : rng.uniform(0, 0.25));
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const inside = insideShape(shape, x - cx, y - cy, r);
      for (let ch = 0; ch < channels; ch++) {
        const base = inside ? fg[ch] : bg[ch];
        setPixel(img, y, x, ch, clamp(base + rng.gauss(0, noise), 0, 1));
      }
    }
  }
  return img;
}

export function makeShapesDataset(nPerClass = 40, opts = {}) {
  const rng = opts.rng || new RNG(opts.seed ?? 42);
  const numClasses = opts.numClasses ?? 4;
  if (numClasses > SHAPE_NAMES.length) throw new RangeError("too many shape classes");
  const data = [];
  for (let label = 0; label < numClasses; label++) {
    for (let i = 0; i < nPerClass; i++) {
      data.push(renderShape(label, { ...opts, rng }));
    }
  }
  return rng.shuffle(data);
}

export function renderDigit(digit, opts = {}) {
  const rng = opts.rng || new RNG(opts.seed ?? 2);
  const size = opts.size ?? 14;
  const channels = opts.channels ?? 1;
  const noise = opts.noise ?? 0.04;
  const img = makeImage(size, size, channels);
  img.label = digit;
  const font = DIGIT_FONT[digit];
  if (!font) throw new RangeError(`bad digit ${digit}`);
  const scaleX = (size - 2) / 5;
  const scaleY = (size - 2) / 7;
  const offsetX = 1 + rng.randint(-1, 2);
  const offsetY = 1 + rng.randint(-1, 2);
  const thickness = opts.thickness ?? 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const fx = Math.floor((x - offsetX) / scaleX);
      const fy = Math.floor((y - offsetY) / scaleY);
      let on = false;
      for (let dy = -thickness; dy <= thickness && !on; dy++) {
        for (let dx = -thickness; dx <= thickness && !on; dx++) {
          const gx = fx + dx;
          const gy = fy + dy;
          if (gy >= 0 && gy < 7 && gx >= 0 && gx < 5 && font[gy][gx] === "1") on = true;
        }
      }
      for (let ch = 0; ch < channels; ch++) {
        const base = on ? rng.uniform(0.85, 1) : rng.uniform(0, 0.08);
        setPixel(img, y, x, ch, clamp(base + rng.gauss(0, noise), 0, 1));
      }
    }
  }
  return img;
}

export function makeDigitsDataset(nPerClass = 20, opts = {}) {
  const rng = opts.rng || new RNG(opts.seed ?? 43);
  const data = [];
  for (let digit = 0; digit < 10; digit++) {
    for (let i = 0; i < nPerClass; i++) data.push(renderDigit(digit, { ...opts, rng }));
  }
  return rng.shuffle(data);
}

export const TEXTURE_NAMES = ["horizontal", "vertical", "diagonal", "checker"];
export function renderTexture(kind, opts = {}) {
  const rng = opts.rng || new RNG(opts.seed ?? 3);
  const size = opts.size ?? 12;
  const channels = opts.channels ?? 1;
  const img = makeImage(size, size, channels);
  img.label = kind;
  const freq = rng.uniform(0.7, 1.1);
  const phase = rng.uniform(0, Math.PI * 2);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v;
      if (kind === 0) v = 0.5 + 0.5 * Math.sin(freq * y + phase);
      else if (kind === 1) v = 0.5 + 0.5 * Math.sin(freq * x + phase);
      else if (kind === 2) v = 0.5 + 0.5 * Math.sin(freq * (x + y) * 0.7 + phase);
      else if (kind === 3) v = (Math.floor(x / 3) + Math.floor(y / 3)) % 2 === 0 ? 0.9 : 0.1;
      else throw new RangeError(`bad texture ${kind}`);
      for (let ch = 0; ch < channels; ch++) {
        setPixel(img, y, x, ch, clamp(v + rng.gauss(0, 0.04), 0, 1));
      }
    }
  }
  return img;
}
export function makeTexturesDataset(nPerClass = 30, opts = {}) {
  const rng = opts.rng || new RNG(opts.seed ?? 44);
  const data = [];
  for (let k = 0; k < 4; k++)
    for (let i = 0; i < nPerClass; i++) data.push(renderTexture(k, { ...opts, rng }));
  return rng.shuffle(data);
}

export function makeXORDataset(n = 200, opts = {}) {
  const rng = opts.rng || new RNG(opts.seed ?? 45);
  const size = opts.size ?? 8;
  const data = [];
  for (let i = 0; i < n; i++) {
    const a = rng.bernoulli();
    const b = rng.bernoulli();
    const img = makeImage(size, size, 1);
    img.label = a ^ b;
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        let v = 0.05;
        if (a && x < size / 2) v = 0.9;
        if (b && x >= size / 2) v = 0.9;
        setPixel(img, y, x, 0, clamp(v + rng.gauss(0, 0.03), 0, 1));
      }
    data.push(img);
  }
  return data;
}

export function stratifiedSplit(data, valFraction = 0.2, rng = new RNG(9)) {
  const byLabel = new Map();
  for (const item of data) {
    if (!byLabel.has(item.label)) byLabel.set(item.label, []);
    byLabel.get(item.label).push(item);
  }
  const train = [];
  const val = [];
  for (const items of byLabel.values()) {
    const shuffled = rng.shuffle(items);
    const nVal = Math.max(1, Math.round(shuffled.length * valFraction));
    val.push(...shuffled.slice(0, nVal));
    train.push(...shuffled.slice(nVal));
  }
  return { train: rng.shuffle(train), val: rng.shuffle(val) };
}

export function classCounts(data, numClasses = null) {
  const maxLabel = data.reduce((m, d) => Math.max(m, d.label), -1);
  const counts = new Array(numClasses ?? maxLabel + 1).fill(0);
  for (const d of data) counts[d.label]++;
  return counts;
}

export function datasetStats(data) {
  if (!data.length) throw new RangeError("empty dataset");
  const channels = data[0].c;
  const means = new Array(channels).fill(0);
  const sqMeans = new Array(channels).fill(0);
  let pixels = 0;
  for (const img of data) {
    const stats = channelStats(img);
    for (let ch = 0; ch < channels; ch++) {
      means[ch] += stats[ch].mean;
      sqMeans[ch] += stats[ch].std * stats[ch].std + stats[ch].mean * stats[ch].mean;
    }
    pixels++;
  }
  const mean = means.map((m) => m / pixels);
  const std = sqMeans.map((s, ch) => Math.sqrt(Math.max(0, s / pixels - mean[ch] * mean[ch])));
  return { mean, std, count: data.length, classCounts: classCounts(data) };
}

export function* batchIterator(data, batchSize, rng = new RNG(1), shuffle = true) {
  const order = shuffle ? rng.permutation(data.length) : data.map((_, i) => i);
  for (let start = 0; start < order.length; start += batchSize) {
    yield order.slice(start, start + batchSize).map((i) => data[i]);
  }
}

export function oneHot(label, numClasses, smoothing = 0) {
  if (label < 0 || label >= numClasses) throw new RangeError("label out of range");
  const dist = new Array(numClasses).fill(smoothing / numClasses);
  dist[label] += 1 - smoothing;
  return dist;
}

export function labelSmoothedDistribution(label, numClasses, epsilon = 0.1) {
  return oneHot(label, numClasses, epsilon);
}

export function balanceDataset(data, rng = new RNG(6)) {
  const counts = classCounts(data);
  const maxCount = Math.max(...counts);
  const byLabel = new Map();
  for (const item of data) {
    if (!byLabel.has(item.label)) byLabel.set(item.label, []);
    byLabel.get(item.label).push(item);
  }
  const out = [...data];
  for (const [label, items] of byLabel.entries()) {
    let needed = maxCount - counts[label];
    while (needed > 0) {
      out.push(cloneImage(rng.choice(items)));
      needed--;
    }
  }
  return rng.shuffle(out);
}

export class Dataset {
  constructor(items, opts = {}) {
    this.items = items;
    this.numClasses = opts.numClasses ?? (items.length ? Math.max(...items.map((i) => i.label)) + 1 : 0);
    this.transform = opts.transform || null;
  }
  get length() {
    return this.items.length;
  }
  get(index) {
    const item = this.items[index];
    return this.transform ? this.transform(cloneImage(item)) : item;
  }
  batches(batchSize, rng = new RNG(1)) {
    return [...batchIterator(this.items.map((_, i) => this.get(i)), batchSize, rng)];
  }
  split(valFraction = 0.2, rng = new RNG(9)) {
    const { train, val } = stratifiedSplit(this.items, valFraction, rng);
    return {
      train: new Dataset(train, { numClasses: this.numClasses, transform: this.transform }),
      val: new Dataset(val, { numClasses: this.numClasses }),
    };
  }
  counts() {
    return classCounts(this.items, this.numClasses);
  }
  stats() {
    return datasetStats(this.items);
  }
}
