import { Vec3, PI, TAU, clamp, clamp01 } from './vec.mjs';
import { HDRImage } from './image.mjs';
export function directionToEquirect(dir) {
  const d = dir.normalized();
  const u = 0.5 + Math.atan2(d.z, d.x) / TAU;
  const v = 0.5 - Math.asin(clamp(d.y, -1, 1)) / PI;
  return { u: u - Math.floor(u), v: clamp01(v) };
}
export function equirectToDirection(u, v) {
  const phi = (u - 0.5) * TAU;
  const theta = (0.5 - v) * PI;
  return new Vec3(Math.cos(theta) * Math.cos(phi), Math.sin(theta), Math.cos(theta) * Math.sin(phi)).normalized();
}
export class EnvironmentMap {
  constructor(image, intensity = 1, rotation = 0) {
    this.image = image; this.intensity = intensity; this.rotation = rotation;
    this.buildDistribution();
  }
  static fromFunction(width, height, fn, intensity = 1) {
    const img = new HDRImage(width, height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const dir = equirectToDirection((x + 0.5) / width, (y + 0.5) / height);
      img.set(x, y, fn(dir, x / width, y / height));
    }
    return new EnvironmentMap(img, intensity);
  }
  static gradientSky(width = 64, height = 32, zenith = [0.2, 0.45, 0.9], horizon = [0.9, 0.95, 1], ground = [0.3, 0.25, 0.2], sunDirection = null) {
    return EnvironmentMap.fromFunction(width, height, (dir) => {
      let col;
      if (dir.y >= 0) col = Vec3.of(horizon).lerp(Vec3.of(zenith), Math.pow(dir.y, 0.6));
      else col = Vec3.of(horizon).lerp(Vec3.of(ground), Math.min(1, -dir.y * 2));
      if (sunDirection) {
        const cos = Math.max(0, dir.dot(Vec3.of(sunDirection).normalized()));
        col = col.add(new Vec3(1, 0.9, 0.7).scale(Math.pow(cos, 500) * 20 + Math.pow(cos, 10) * 0.2));
      }
      return col;
    });
  }
  buildDistribution() {
    const { width, height } = this.image;
    this.rowWeights = new Float64Array(height);
    this.rowCdf = new Float64Array(height);
    this.colCdfs = [];
    let total = 0;
    for (let y = 0; y < height; y++) {
      const sinTheta = Math.sin(PI * (y + 0.5) / height);
      const colCdf = new Float64Array(width);
      let rowSum = 0;
      for (let x = 0; x < width; x++) {
        const lum = Math.max(0, this.image.get(x, y).luminance()) * sinTheta;
        rowSum += lum; colCdf[x] = rowSum;
      }
      if (rowSum > 0) for (let x = 0; x < width; x++) colCdf[x] /= rowSum;
      this.colCdfs.push(colCdf);
      this.rowWeights[y] = rowSum;
      total += rowSum;
      this.rowCdf[y] = total;
    }
    this.totalWeight = total;
    if (total > 0) for (let y = 0; y < height; y++) this.rowCdf[y] /= total;
  }
  sampleDirection(dir) {
    let { u, v } = directionToEquirect(dir.rotateY(this.rotation));
    const x = Math.min(this.image.width - 1, Math.floor(u * this.image.width));
    const y = Math.min(this.image.height - 1, Math.floor(v * this.image.height));
    return this.image.get(x, y).scale(this.intensity);
  }
  pdf(dir) {
    const { u, v } = directionToEquirect(dir.rotateY(this.rotation));
    const x = Math.min(this.image.width - 1, Math.floor(u * this.image.width));
    const y = Math.min(this.image.height - 1, Math.floor(v * this.image.height));
    const sinTheta = Math.sin(PI * (y + 0.5) / this.image.height);
    if (sinTheta < 1e-6 || this.totalWeight <= 0) return 0;
    const lum = Math.max(0, this.image.get(x, y).luminance());
    const texelSolidAngle = TAU * PI * sinTheta / (this.image.width * this.image.height);
    const avgLum = this.totalWeight / (this.image.width * this.image.height);
    return avgLum <= 0 ? 0 : lum / (avgLum * 4 * PI * Math.max(texelSolidAngle, 1e-9) / texelSolidAngle);
  }
  sample(rng) {
    const pickFromCdf = (cdf, r) => {
      let lo = 0, hi = cdf.length - 1;
      while (lo < hi) { const mid = Math.floor((lo + hi) / 2); if (cdf[mid] < r) lo = mid + 1; else hi = mid; }
      return lo;
    };
    const y = pickFromCdf(this.rowCdf, rng.nextFloat());
    const x = pickFromCdf(this.colCdfs[y], rng.nextFloat());
    const u = (x + rng.nextFloat()) / this.image.width;
    const v = (y + rng.nextFloat()) / this.image.height;
    const direction = equirectToDirection(u, v).rotateY(-this.rotation);
    return { direction, color: this.sampleDirection(direction), pdf: this.pdf(direction), u, v };
  }
  averageColor() {
    let sum = Vec3.zero();
    for (let y = 0; y < this.image.height; y++) for (let x = 0; x < this.image.width; x++) sum = sum.add(this.image.get(x, y));
    return sum.div(this.image.width * this.image.height).scale(this.intensity);
  }
}
export function applyVignette(image, strength = 0.35, softness = 0.7) {
  const out = image.clone();
  const cx = image.width / 2, cy = image.height / 2;
  const maxDist = Math.hypot(cx, cy);
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
    const d = Math.hypot(x - cx, y - cy) / maxDist;
    const factor = 1 - strength * Math.pow(Math.max(0, d - (1 - softness)), 2) / Math.max(softness * softness, 1e-6);
    out.set(x, y, image.get(x, y).scale(clamp01(factor)));
  }
  return out;
}
export function bloom(image, threshold = 1, strength = 0.4, radius = 4) {
  const bright = new HDRImage(image.width, image.height);
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
    const c = image.get(x, y);
    const lum = c.luminance();
    if (lum > threshold) bright.set(x, y, c.scale((lum - threshold) / lum));
  }
  let blurred = bright;
  for (let pass = 0; pass < 2; pass++) blurred = gaussianBlur(blurred, radius / (pass + 1));
  const out = image.clone();
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
    out.set(x, y, image.get(x, y).add(blurred.get(x, y).scale(strength)));
  }
  return out;
}
export function gaussianBlur(image, sigma = 2) {
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const kernel = [];
  let ksum = 0;
  for (let i = -radius; i <= radius; i++) { const w = Math.exp(-(i * i) / (2 * sigma * sigma)); kernel.push(w); ksum += w; }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= ksum;
  const tmp = new HDRImage(image.width, image.height);
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
    let sum = Vec3.zero();
    for (let i = -radius; i <= radius; i++) {
      const nx = clamp(x + i, 0, image.width - 1);
      sum = sum.add(image.get(nx, y).scale(kernel[i + radius]));
    }
    tmp.set(x, y, sum);
  }
  const out = new HDRImage(image.width, image.height);
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
    let sum = Vec3.zero();
    for (let i = -radius; i <= radius; i++) {
      const ny = clamp(y + i, 0, image.height - 1);
      sum = sum.add(tmp.get(x, ny).scale(kernel[i + radius]));
    }
    out.set(x, y, sum);
  }
  return out;
}
export function chromaticAberration(image, amount = 2) {
  const out = new HDRImage(image.width, image.height);
  const cx = image.width / 2, cy = image.height / 2;
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
    const dx = (x - cx) / cx, dy = (y - cy) / cy;
    const sample = (scale) => {
      const sx = clamp(Math.round(cx + (x - cx) * scale), 0, image.width - 1);
      const sy = clamp(Math.round(cy + (y - cy) * scale), 0, image.height - 1);
      return image.get(sx, sy);
    };
    const shift = amount / Math.max(image.width, image.height) * Math.hypot(dx, dy);
    out.set(x, y, new Vec3(sample(1 + shift).x, image.get(x, y).y, sample(1 - shift).z));
  }
  return out;
}
export function filmGrain(image, rng, amount = 0.03) {
  const out = image.clone();
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
    const n = rng.gaussian(0, amount);
    out.set(x, y, image.get(x, y).addScalar(n));
  }
  return out;
}
