import { Rect, clamp } from "./geometry.mjs";
import { Color, applyColorMatrix } from "./color.mjs";
import { Framebuffer } from "./framebuffer.mjs";
export function boxBlur(src, radius, passes = 3) {
  const r = Math.max(0, Math.round(radius));
  if (r === 0) return src.clone();
  let current = src.clone();
  for (let pass = 0; pass < passes; pass++) {
    current = boxBlurPass(current, r, true);
    current = boxBlurPass(current, r, false);
  }
  return current;
}
function boxBlurPass(src, radius, horizontal) {
  const out = new Framebuffer(src.width, src.height, { premultiplied: src.premultiplied });
  const windowSize = radius * 2 + 1;
  const lines = horizontal ? src.height : src.width;
  const length = horizontal ? src.width : src.height;
  for (let line = 0; line < lines; line++) {
    const sums = [0, 0, 0, 0];
    const sample = (pos) => {
      const clamped = clamp(pos, 0, length - 1);
      return horizontal ? src.index(clamped, line) : src.index(line, clamped);
    };
    for (let k = -radius; k <= radius; k++) {
      const i = sample(k);
      sums[0] += src.data[i];
      sums[1] += src.data[i + 1];
      sums[2] += src.data[i + 2];
      sums[3] += src.data[i + 3];
    }
    for (let pos = 0; pos < length; pos++) {
      const di = horizontal ? out.index(pos, line) : out.index(line, pos);
      out.data[di] = sums[0] / windowSize;
      out.data[di + 1] = sums[1] / windowSize;
      out.data[di + 2] = sums[2] / windowSize;
      out.data[di + 3] = sums[3] / windowSize;
      const leaving = sample(pos - radius);
      const entering = sample(pos + radius + 1);
      sums[0] += src.data[entering] - src.data[leaving];
      sums[1] += src.data[entering + 1] - src.data[leaving + 1];
      sums[2] += src.data[entering + 2] - src.data[leaving + 2];
      sums[3] += src.data[entering + 3] - src.data[leaving + 3];
    }
  }
  out.pixelsWritten += src.width * src.height;
  out.markDamage(out.bounds());
  return out;
}
export function gaussianKernel(sigma, radius = Math.ceil(sigma * 3)) {
  const kernel = [];
  let sum = 0;
  for (let i = -radius; i <= radius; i++) {
    const value = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel.push(value);
    sum += value;
  }
  return kernel.map((v) => v / sum);
}
export function gaussianBlur(src, sigma) {
  if (sigma <= 0) return src.clone();
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const kernel = gaussianKernel(sigma, radius);
  const horizontal = convolvePass(src, kernel, radius, true);
  return convolvePass(horizontal, kernel, radius, false);
}
function convolvePass(src, kernel, radius, horizontal) {
  const out = new Framebuffer(src.width, src.height, { premultiplied: src.premultiplied });
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      for (let k = -radius; k <= radius; k++) {
        const sx = horizontal ? clamp(x + k, 0, src.width - 1) : x;
        const sy = horizontal ? y : clamp(y + k, 0, src.height - 1);
        const weight = kernel[k + radius];
        const i = src.index(sx, sy);
        sumR += src.data[i] * weight;
        sumG += src.data[i + 1] * weight;
        sumB += src.data[i + 2] * weight;
        sumA += src.data[i + 3] * weight;
      }
      const di = out.index(x, y);
      out.data[di] = sumR;
      out.data[di + 1] = sumG;
      out.data[di + 2] = sumB;
      out.data[di + 3] = sumA;
    }
  }
  out.pixelsWritten += src.width * src.height;
  return out;
}
export function blurRegion(fb, rect, radius) {
  const area = Rect.from(rect).floored().intersection(fb.bounds());
  if (area.isEmpty() || radius <= 0) return 0;
  const crop = fb.crop(area);
  const blurred = boxBlur(crop, radius, 2);
  return fb.blit(blurred, area.x, area.y, null, { blend: false });
}
export function makeShadow(width, height, options = {}) {
  const radius = options.radius ?? 12;
  const cornerRadius = options.cornerRadius ?? 8;
  const color = Color.from(options.color ?? new Color(0, 0, 0, 140));
  const pad = Math.ceil(radius * 2);
  const shadow = new Framebuffer(width + pad * 2, height + pad * 2);
  shadow.fillRoundedRect(new Rect(pad, pad, width, height), cornerRadius, color);
  const blurred = boxBlur(shadow, Math.max(1, Math.round(radius / 2)), 3);
  blurred.shadowPad = pad;
  return blurred;
}
export class ShadowCache {
  constructor(maxEntries = 32) {
    this.maxEntries = maxEntries;
    this.entries = new Map();
    this.hits = 0;
    this.misses = 0;
  }
  key(width, height, options) {
    const color = Color.from(options.color ?? new Color(0, 0, 0, 140));
    return [
      width, height, options.radius ?? 12, options.cornerRadius ?? 8,
      color.r, color.g, color.b, color.a,
    ].join(":");
  }
  get(width, height, options = {}) {
    const key = this.key(width, height, options);
    const cached = this.entries.get(key);
    if (cached) {
      this.hits++;
      this.entries.delete(key);
      this.entries.set(key, cached);
      return cached;
    }
    this.misses++;
    const shadow = makeShadow(width, height, options);
    this.entries.set(key, shadow);
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      this.entries.delete(oldest);
    }
    return shadow;
  }
  clear() {
    this.entries.clear();
    this.hits = 0;
    this.misses = 0;
  }
  stats() {
    return { size: this.entries.size, hits: this.hits, misses: this.misses };
  }
}
export function drawShadow(fb, rect, options = {}, cache = null) {
  const r = Rect.from(rect).floored();
  const offsetX = options.offsetX ?? 0;
  const offsetY = options.offsetY ?? 6;
  const shadow = cache
    ? cache.get(r.width, r.height, options)
    : makeShadow(r.width, r.height, options);
  const pad = shadow.shadowPad ?? 0;
  return fb.blit(shadow, r.x + offsetX - pad, r.y + offsetY - pad, null, {
    opacity: options.opacity ?? 1,
  });
}
export function applyMatrixToFramebuffer(src, matrix) {
  const out = new Framebuffer(src.width, src.height, { premultiplied: src.premultiplied });
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const color = src.getPixel(x, y);
      const mapped = applyColorMatrix(color, matrix);
      const p = out.premultiplied ? mapped.premultiplied() : mapped;
      const i = out.index(x, y);
      out.data[i] = p.r;
      out.data[i + 1] = p.g;
      out.data[i + 2] = p.b;
      out.data[i + 3] = p.a;
    }
  }
  return out;
}
export function adjustBrightness(src, factor) {
  const matrix = [
    factor, 0, 0, 0, 0,
    0, factor, 0, 0, 0,
    0, 0, factor, 0, 0,
    0, 0, 0, 1, 0,
  ];
  return applyMatrixToFramebuffer(src, matrix);
}
export function adjustContrast(src, factor) {
  const offset = 0.5 * (1 - factor);
  const matrix = [
    factor, 0, 0, 0, offset,
    0, factor, 0, 0, offset,
    0, 0, factor, 0, offset,
    0, 0, 0, 1, 0,
  ];
  return applyMatrixToFramebuffer(src, matrix);
}
export function adjustSaturation(src, factor) {
  const lr = 0.2126;
  const lg = 0.7152;
  const lb = 0.0722;
  const inv = 1 - factor;
  const matrix = [
    lr * inv + factor, lg * inv, lb * inv, 0, 0,
    lr * inv, lg * inv + factor, lb * inv, 0, 0,
    lr * inv, lg * inv, lb * inv + factor, 0, 0,
    0, 0, 0, 1, 0,
  ];
  return applyMatrixToFramebuffer(src, matrix);
}
export function vignette(fb, strength = 0.45) {
  const cx = fb.width / 2;
  const cy = fb.height / 2;
  const maxDist = Math.hypot(cx, cy);
  let count = 0;
  for (let y = 0; y < fb.height; y++) {
    for (let x = 0; x < fb.width; x++) {
      const t = Math.hypot(x - cx, y - cy) / maxDist;
      const alpha = Math.round(255 * strength * t * t);
      if (alpha > 0 && fb.blendPixel(x, y, new Color(0, 0, 0, alpha))) count++;
    }
  }
  return count;
}
export function scanlines(fb, spacing = 2, alpha = 36) {
  let count = 0;
  for (let y = 0; y < fb.height; y += spacing) {
    count += fb.blendRect(new Rect(0, y, fb.width, 1), new Color(0, 0, 0, alpha));
  }
  return count;
}
export function checkerboard(fb, rect, cell = 8, a = new Color(200, 200, 200), b = new Color(120, 120, 120)) {
  const area = Rect.from(rect).floored().intersection(fb.bounds());
  let count = 0;
  for (let y = area.y; y < area.bottom; y += cell) {
    for (let x = area.x; x < area.right; x += cell) {
      const useA = ((Math.floor((x - area.x) / cell) + Math.floor((y - area.y) / cell)) % 2) === 0;
      count += fb.fillRect(
        new Rect(x, y, Math.min(cell, area.right - x), Math.min(cell, area.bottom - y)),
        useA ? a : b,
      );
    }
  }
  return count;
}
export function noiseOverlay(fb, rect, amount = 18, seed = 1) {
  const area = Rect.from(rect).floored().intersection(fb.bounds());
  let state = seed >>> 0 || 1;
  const next = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
  let count = 0;
  for (let y = area.y; y < area.bottom; y++) {
    for (let x = area.x; x < area.right; x++) {
      const delta = Math.round((next() * 2 - 1) * amount);
      const i = fb.index(x, y);
      fb.data[i] = clamp(fb.data[i] + delta, 0, 255);
      fb.data[i + 1] = clamp(fb.data[i + 1] + delta, 0, 255);
      fb.data[i + 2] = clamp(fb.data[i + 2] + delta, 0, 255);
      count++;
    }
  }
  fb.pixelsWritten += count;
  fb.markDamage(area);
  return count;
}
export function roundedMask(width, height, radius) {
  const mask = new Framebuffer(width, height);
  mask.fillRoundedRect(new Rect(0, 0, width, height), radius, new Color(255, 255, 255, 255));
  return mask;
}
export function applyMask(src, mask) {
  const out = new Framebuffer(src.width, src.height, { premultiplied: src.premultiplied });
  const width = Math.min(src.width, mask.width);
  const height = Math.min(src.height, mask.height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const si = src.index(x, y);
      const mi = mask.index(x, y);
      const factor = mask.data[mi + 3] / 255;
      const di = out.index(x, y);
      out.data[di] = src.data[si] * factor;
      out.data[di + 1] = src.data[si + 1] * factor;
      out.data[di + 2] = src.data[si + 2] * factor;
      out.data[di + 3] = src.data[si + 3] * factor;
    }
  }
  return out;
}
export function frostedGlass(fb, rect, options = {}) {
  const area = Rect.from(rect).floored().intersection(fb.bounds());
  if (area.isEmpty()) return 0;
  const radius = options.radius ?? 8;
  const tint = Color.from(options.tint ?? new Color(255, 255, 255, 70));
  const cornerRadius = options.cornerRadius ?? 10;
  const backdrop = fb.crop(area);
  const blurred = boxBlur(backdrop, radius, 2);
  let count = 0;
  fb.pushClip(area);
  count += fb.blit(blurred, area.x, area.y, null, { blend: false, cornerRadius });
  count += fb.fillRoundedRect(area, cornerRadius, tint);
  fb.popClip();
  return count;
}
