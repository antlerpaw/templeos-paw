import { Vec3, clamp, clamp01, linearToSrgb } from './vec.mjs';
export class HDRImage {
  constructor(width, height) {
    this.width = width; this.height = height;
    this.data = new Float32Array(width * height * 3);
    this.samples = new Uint32Array(width * height);
  }
  index(x, y) { return (y * this.width + x) * 3; }
  inBounds(x, y) { return x >= 0 && x < this.width && y >= 0 && y < this.height; }
  set(x, y, color) {
    const i = this.index(x, y), c = Vec3.of(color);
    this.data[i] = c.x; this.data[i + 1] = c.y; this.data[i + 2] = c.z;
  }
  get(x, y) { const i = this.index(x, y); return new Vec3(this.data[i], this.data[i + 1], this.data[i + 2]); }
  add(x, y, color) {
    const i = this.index(x, y), c = Vec3.of(color);
    this.data[i] += c.x; this.data[i + 1] += c.y; this.data[i + 2] += c.z;
    this.samples[y * this.width + x]++;
  }
  addScaled(x, y, color, scale) { this.add(x, y, Vec3.of(color).scale(scale)); }
  scaleAll(s) { for (let i = 0; i < this.data.length; i++) this.data[i] *= s; return this; }
  clone() { const img = new HDRImage(this.width, this.height); img.data.set(this.data); img.samples.set(this.samples); return img; }
  fill(color) { const c = Vec3.of(color); for (let i = 0; i < this.data.length; i += 3) { this.data[i] = c.x; this.data[i + 1] = c.y; this.data[i + 2] = c.z; } return this; }
  maxLuminance() {
    let m = 0;
    for (let i = 0; i < this.data.length; i += 3) m = Math.max(m, 0.2126 * this.data[i] + 0.7152 * this.data[i + 1] + 0.0722 * this.data[i + 2]);
    return m;
  }
  averageLuminance() {
    let sum = 0; const n = this.width * this.height;
    for (let i = 0; i < this.data.length; i += 3) sum += 0.2126 * this.data[i] + 0.7152 * this.data[i + 1] + 0.0722 * this.data[i + 2];
    return sum / n;
  }
  logAverageLuminance(eps = 1e-4) {
    let sum = 0; const n = this.width * this.height;
    for (let i = 0; i < this.data.length; i += 3) sum += Math.log(eps + 0.2126 * this.data[i] + 0.7152 * this.data[i + 1] + 0.0722 * this.data[i + 2]);
    return Math.exp(sum / n);
  }
  histogram(bins = 16) {
    const max = this.maxLuminance() || 1, hist = new Array(bins).fill(0);
    for (let i = 0; i < this.data.length; i += 3) {
      const lum = 0.2126 * this.data[i] + 0.7152 * this.data[i + 1] + 0.0722 * this.data[i + 2];
      hist[Math.min(bins - 1, Math.floor(lum / max * bins))]++;
    }
    return hist;
  }
  hasNaN() { for (const v of this.data) if (!Number.isFinite(v)) return true; return false; }
  sanitize(fallback = 0) {
    for (let i = 0; i < this.data.length; i++) if (!Number.isFinite(this.data[i])) this.data[i] = fallback;
    return this;
  }
  crop(x0, y0, w, h) {
    const out = new HDRImage(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (this.inBounds(x0 + x, y0 + y)) out.set(x, y, this.get(x0 + x, y0 + y));
    return out;
  }
  flipVertical() {
    const out = new HDRImage(this.width, this.height);
    for (let y = 0; y < this.height; y++) for (let x = 0; x < this.width; x++) out.set(x, this.height - 1 - y, this.get(x, y));
    return out;
  }
}
export function reinhard(c) { const v = Vec3.of(c); return v.div(v.addScalar(1)); }
export function reinhardExtended(c, white = 4) {
  const v = Vec3.of(c);
  const f = (x) => x * (1 + x / (white * white)) / (1 + x);
  return new Vec3(f(v.x), f(v.y), f(v.z));
}
export function acesFilmic(c) {
  const f = (x) => clamp01(x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14));
  const v = Vec3.of(c); return new Vec3(f(Math.max(0, v.x)), f(Math.max(0, v.y)), f(Math.max(0, v.z)));
}
export function uncharted2(c) {
  const f = (x) => ((x * (0.15 * x + 0.05) + 0.004) / (x * (0.15 * x + 0.5) + 0.06)) - 0.02 / 0.3;
  const v = Vec3.of(c);
  const white = f(11.2);
  return new Vec3(f(v.x) / white, f(v.y) / white, f(v.z) / white);
}
export function filmic(c) {
  const f = (x) => { const y = Math.max(0, x - 0.004); return y * (6.2 * y + 0.5) / (y * (6.2 * y + 1.7) + 0.06); };
  const v = Vec3.of(c); return new Vec3(f(v.x), f(v.y), f(v.z));
}
export function agxApprox(c) {
  const v = Vec3.of(c).clampComponents(0, 16);
  const f = (x) => clamp01(Math.pow(clamp01((Math.log2(Math.max(x, 1e-6)) + 12.47) / 16.5), 1.4));
  return new Vec3(f(v.x), f(v.y), f(v.z));
}
export const TONE_MAPPERS = { none: (c) => Vec3.of(c).clamp01(), reinhard, reinhardExtended, aces: acesFilmic, uncharted2, filmic, agx: agxApprox };
export function toneMap(color, { operator = 'aces', exposure = 1, gamma = null, srgb = true } = {}) {
  const exposed = Vec3.of(color).scale(exposure);
  const fn = TONE_MAPPERS[operator] || TONE_MAPPERS.aces;
  let mapped = fn(exposed);
  if (gamma) mapped = mapped.pow(1 / gamma);
  else if (srgb && operator !== 'filmic') mapped = linearToSrgb(mapped.clamp01());
  return mapped.clamp01();
}
export function applyToneMapping(image, opts = {}) {
  const out = new HDRImage(image.width, image.height);
  const autoExposure = opts.autoExposure ? 0.18 / Math.max(1e-6, image.logAverageLuminance()) : 1;
  const exposure = (opts.exposure ?? 1) * autoExposure;
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) out.set(x, y, toneMap(image.get(x, y), { ...opts, exposure }));
  return out;
}
export function colorToByte(c) { return Math.round(clamp01(c) * 255.999); }
export function imageToPPM(image, opts = {}) {
  const { binary = false, toneMapped = false } = opts;
  const img = toneMapped ? image : applyToneMapping(image, opts);
  if (!binary) {
    let out = `P3\n${img.width} ${img.height}\n255\n`;
    for (let y = 0; y < img.height; y++) {
      const row = [];
      for (let x = 0; x < img.width; x++) { const c = img.get(x, y); row.push(colorToByte(c.x), colorToByte(c.y), colorToByte(c.z)); }
      out += row.join(' ') + '\n';
    }
    return out;
  }
  const header = Buffer.from(`P6\n${img.width} ${img.height}\n255\n`, 'ascii');
  const body = Buffer.alloc(img.width * img.height * 3);
  let i = 0;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const c = img.get(x, y);
    body[i++] = colorToByte(c.x); body[i++] = colorToByte(c.y); body[i++] = colorToByte(c.z);
  }
  return Buffer.concat([header, body]);
}
export function parsePPM(buffer) {
  const isBuffer = Buffer.isBuffer(buffer);
  const text = isBuffer ? buffer.toString('latin1') : String(buffer);
  const tokens = [];
  let idx = 0;
  const nextToken = () => {
    while (idx < text.length) {
      if (text[idx] === '#') { while (idx < text.length && text[idx] !== '\n') idx++; }
      else if (/\s/.test(text[idx])) idx++;
      else break;
    }
    const start = idx;
    while (idx < text.length && !/\s/.test(text[idx])) idx++;
    return text.slice(start, idx);
  };
  const magic = nextToken();
  if (magic !== 'P3' && magic !== 'P6') throw new Error(`unsupported PPM magic ${magic}`);
  const width = parseInt(nextToken(), 10), height = parseInt(nextToken(), 10), maxVal = parseInt(nextToken(), 10);
  const img = new HDRImage(width, height);
  if (magic === 'P3') {
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      img.set(x, y, new Vec3(parseInt(nextToken(), 10) / maxVal, parseInt(nextToken(), 10) / maxVal, parseInt(nextToken(), 10) / maxVal));
    }
  } else {
    idx++;
    const bytes = isBuffer ? buffer : Buffer.from(text, 'latin1');
    let p = idx;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      img.set(x, y, new Vec3(bytes[p++] / maxVal, bytes[p++] / maxVal, bytes[p++] / maxVal));
    }
  }
  return img;
}
export function boxBlur(image, radius = 1) {
  const out = new HDRImage(image.width, image.height);
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
    let sum = Vec3.zero(), count = 0;
    for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
      const nx = x + dx, ny = y + dy;
      if (image.inBounds(nx, ny)) { sum = sum.add(image.get(nx, ny)); count++; }
    }
    out.set(x, y, sum.div(count));
  }
  return out;
}
export function bilateralFilter(image, spatialSigma = 2, rangeSigma = 0.2, radius = 2) {
  const out = new HDRImage(image.width, image.height);
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
    const center = image.get(x, y);
    let sum = Vec3.zero(), wsum = 0;
    for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
      const nx = x + dx, ny = y + dy;
      if (!image.inBounds(nx, ny)) continue;
      const c = image.get(nx, ny);
      const spatial = Math.exp(-(dx * dx + dy * dy) / (2 * spatialSigma * spatialSigma));
      const diff = c.sub(center).length();
      const range = Math.exp(-(diff * diff) / (2 * rangeSigma * rangeSigma));
      const w = spatial * range;
      sum = sum.add(c.scale(w)); wsum += w;
    }
    out.set(x, y, sum.div(wsum));
  }
  return out;
}
export function difference(a, b) {
  if (a.width !== b.width || a.height !== b.height) throw new Error('size mismatch');
  const out = new HDRImage(a.width, a.height);
  for (let y = 0; y < a.height; y++) for (let x = 0; x < a.width; x++) out.set(x, y, a.get(x, y).sub(b.get(x, y)).abs());
  return out;
}
export function meanSquaredError(a, b) {
  let sum = 0; const n = a.width * a.height * 3;
  for (let i = 0; i < n; i++) { const d = a.data[i] - b.data[i]; sum += d * d; }
  return sum / n;
}
export function resizeBilinear(image, newWidth, newHeight) {
  const out = new HDRImage(newWidth, newHeight);
  for (let y = 0; y < newHeight; y++) for (let x = 0; x < newWidth; x++) {
    const sx = (x + 0.5) / newWidth * image.width - 0.5;
    const sy = (y + 0.5) / newHeight * image.height - 0.5;
    const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0;
    const sample = (px, py) => image.get(clamp(px, 0, image.width - 1), clamp(py, 0, image.height - 1));
    const top = sample(x0, y0).lerp(sample(x0 + 1, y0), fx);
    const bottom = sample(x0, y0 + 1).lerp(sample(x0 + 1, y0 + 1), fx);
    out.set(x, y, top.lerp(bottom, fy));
  }
  return out;
}
export function downsampleBox(image, factor = 2) {
  const w = Math.floor(image.width / factor), h = Math.floor(image.height / factor);
  const out = new HDRImage(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = Vec3.zero();
    for (let dy = 0; dy < factor; dy++) for (let dx = 0; dx < factor; dx++) sum = sum.add(image.get(x * factor + dx, y * factor + dy));
    out.set(x, y, sum.div(factor * factor));
  }
  return out;
}
export function checkerboardComposite(a, b, cell = 8) {
  const out = new HDRImage(a.width, a.height);
  for (let y = 0; y < a.height; y++) for (let x = 0; x < a.width; x++) {
    const pickA = (Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0;
    out.set(x, y, pickA ? a.get(x, y) : b.get(x, y));
  }
  return out;
}
