import { clamp, clampInt, lerp } from "./geometry.mjs";
export function clampByte(v) {
  return clampInt(v, 0, 255);
}
export class Color {
  constructor(r = 0, g = 0, b = 0, a = 255) {
    this.r = clampByte(r);
    this.g = clampByte(g);
    this.b = clampByte(b);
    this.a = clampByte(a);
  }
  static from(v) {
    if (v instanceof Color) return v.clone();
    if (typeof v === "number") return Color.fromPacked(v);
    if (typeof v === "string") return Color.parse(v);
    if (Array.isArray(v)) return new Color(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0, v[3] ?? 255);
    return new Color(v?.r ?? 0, v?.g ?? 0, v?.b ?? 0, v?.a ?? 255);
  }
  static fromPacked(n) {
    return new Color((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
  }
  static fromARGB(n) {
    return new Color((n >>> 16) & 255, (n >>> 8) & 255, n & 255, (n >>> 24) & 255);
  }
  static parse(text) {
    const s = String(text).trim().toLowerCase();
    const named = NAMED_COLORS[s];
    if (named) return named.clone();
    if (s.startsWith("#")) {
      const hex = s.slice(1);
      if (hex.length === 3) {
        return new Color(
          parseInt(hex[0] + hex[0], 16),
          parseInt(hex[1] + hex[1], 16),
          parseInt(hex[2] + hex[2], 16),
        );
      }
      if (hex.length === 6) {
        return new Color(
          parseInt(hex.slice(0, 2), 16),
          parseInt(hex.slice(2, 4), 16),
          parseInt(hex.slice(4, 6), 16),
        );
      }
      if (hex.length === 8) {
        return new Color(
          parseInt(hex.slice(0, 2), 16),
          parseInt(hex.slice(2, 4), 16),
          parseInt(hex.slice(4, 6), 16),
          parseInt(hex.slice(6, 8), 16),
        );
      }
      throw new RangeError(`bad hex color ${text}`);
    }
    const rgb = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+%?))?\s*\)$/);
    if (rgb) {
      let alpha = 255;
      if (rgb[4] !== undefined) {
        alpha = rgb[4].endsWith("%")
          ? (parseFloat(rgb[4]) / 100) * 255
          : parseFloat(rgb[4]) <= 1 ? parseFloat(rgb[4]) * 255 : parseFloat(rgb[4]);
      }
      return new Color(+rgb[1], +rgb[2], +rgb[3], alpha);
    }
    const hsl = s.match(/^hsla?\(\s*([\d.]+)(?:deg)?[,\s]+([\d.]+)%[,\s]+([\d.]+)%(?:[,/\s]+([\d.]+))?\s*\)$/);
    if (hsl) {
      const alpha = hsl[4] === undefined ? 255 : parseFloat(hsl[4]) * 255;
      return Color.fromHSL(+hsl[1], +hsl[2] / 100, +hsl[3] / 100, alpha);
    }
    throw new RangeError(`unknown color ${text}`);
  }
  static fromHSL(h, s, l, a = 255) {
    const hue = ((h % 360) + 360) % 360;
    const sat = clamp(s, 0, 1);
    const lig = clamp(l, 0, 1);
    const c = (1 - Math.abs(2 * lig - 1)) * sat;
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = lig - c / 2;
    let rgb = [0, 0, 0];
    if (hue < 60) rgb = [c, x, 0];
    else if (hue < 120) rgb = [x, c, 0];
    else if (hue < 180) rgb = [0, c, x];
    else if (hue < 240) rgb = [0, x, c];
    else if (hue < 300) rgb = [x, 0, c];
    else rgb = [c, 0, x];
    return new Color((rgb[0] + m) * 255, (rgb[1] + m) * 255, (rgb[2] + m) * 255, a);
  }
  static fromHSV(h, s, v, a = 255) {
    const hue = ((h % 360) + 360) % 360;
    const sat = clamp(s, 0, 1);
    const val = clamp(v, 0, 1);
    const c = val * sat;
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = val - c;
    let rgb = [0, 0, 0];
    if (hue < 60) rgb = [c, x, 0];
    else if (hue < 120) rgb = [x, c, 0];
    else if (hue < 180) rgb = [0, c, x];
    else if (hue < 240) rgb = [0, x, c];
    else if (hue < 300) rgb = [x, 0, c];
    else rgb = [c, 0, x];
    return new Color((rgb[0] + m) * 255, (rgb[1] + m) * 255, (rgb[2] + m) * 255, a);
  }
  clone() {
    return new Color(this.r, this.g, this.b, this.a);
  }
  packed() {
    return (((this.r << 24) >>> 0) | (this.g << 16) | (this.b << 8) | this.a) >>> 0;
  }
  packedARGB() {
    return (((this.a << 24) >>> 0) | (this.r << 16) | (this.g << 8) | this.b) >>> 0;
  }
  packedABGR() {
    return (((this.a << 24) >>> 0) | (this.b << 16) | (this.g << 8) | this.r) >>> 0;
  }
  toHex() {
    const part = (v) => v.toString(16).padStart(2, "0");
    return `#${part(this.r)}${part(this.g)}${part(this.b)}`;
  }
  toHexAlpha() {
    const part = (v) => v.toString(16).padStart(2, "0");
    return `#${part(this.r)}${part(this.g)}${part(this.b)}${part(this.a)}`;
  }
  toCSS() {
    if (this.a === 255) return this.toHex();
    return `rgba(${this.r},${this.g},${this.b},${(this.a / 255).toFixed(3)})`;
  }
  withAlpha(a) {
    return new Color(this.r, this.g, this.b, a);
  }
  withOpacity(opacity) {
    return new Color(this.r, this.g, this.b, this.a * clamp(opacity, 0, 1));
  }
  premultiplied() {
    const f = this.a / 255;
    return new Color(this.r * f, this.g * f, this.b * f, this.a);
  }
  unpremultiplied() {
    if (this.a === 0) return new Color(0, 0, 0, 0);
    const f = 255 / this.a;
    return new Color(this.r * f, this.g * f, this.b * f, this.a);
  }
  luminance() {
    return 0.2126 * this.r + 0.7152 * this.g + 0.0722 * this.b;
  }
  perceivedLightness() {
    const f = (v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(this.r) + 0.7152 * f(this.g) + 0.0722 * f(this.b);
  }
  contrastRatio(other) {
    const a = this.perceivedLightness() + 0.05;
    const b = Color.from(other).perceivedLightness() + 0.05;
    return Math.max(a, b) / Math.min(a, b);
  }
  isDark() {
    return this.luminance() < 128;
  }
  grayscale() {
    const y = this.luminance();
    return new Color(y, y, y, this.a);
  }
  invert() {
    return new Color(255 - this.r, 255 - this.g, 255 - this.b, this.a);
  }
  lighten(amount) {
    const t = clamp(amount, 0, 1);
    return new Color(lerp(this.r, 255, t), lerp(this.g, 255, t), lerp(this.b, 255, t), this.a);
  }
  darken(amount) {
    const t = clamp(amount, 0, 1);
    return new Color(lerp(this.r, 0, t), lerp(this.g, 0, t), lerp(this.b, 0, t), this.a);
  }
  saturate(amount) {
    const gray = this.luminance();
    const f = 1 + amount;
    return new Color(
      gray + (this.r - gray) * f,
      gray + (this.g - gray) * f,
      gray + (this.b - gray) * f,
      this.a,
    );
  }
  mix(other, t) {
    const o = Color.from(other);
    const k = clamp(t, 0, 1);
    return new Color(
      lerp(this.r, o.r, k),
      lerp(this.g, o.g, k),
      lerp(this.b, o.b, k),
      lerp(this.a, o.a, k),
    );
  }
  over(dst) {
    const d = Color.from(dst);
    const sa = this.a / 255;
    const da = d.a / 255;
    const outA = sa + da * (1 - sa);
    if (outA === 0) return new Color(0, 0, 0, 0);
    const channel = (sc, dc) => (sc * sa + dc * da * (1 - sa)) / outA;
    return new Color(
      channel(this.r, d.r),
      channel(this.g, d.g),
      channel(this.b, d.b),
      outA * 255,
    );
  }
  multiply(other) {
    const o = Color.from(other);
    return new Color(
      (this.r * o.r) / 255,
      (this.g * o.g) / 255,
      (this.b * o.b) / 255,
      (this.a * o.a) / 255,
    );
  }
  screen(other) {
    const o = Color.from(other);
    const f = (a, b) => 255 - ((255 - a) * (255 - b)) / 255;
    return new Color(f(this.r, o.r), f(this.g, o.g), f(this.b, o.b), Math.max(this.a, o.a));
  }
  add(other) {
    const o = Color.from(other);
    return new Color(this.r + o.r, this.g + o.g, this.b + o.b, Math.max(this.a, o.a));
  }
  distanceSq(other) {
    const o = Color.from(other);
    const dr = this.r - o.r;
    const dg = this.g - o.g;
    const db = this.b - o.b;
    return dr * dr + dg * dg + db * db;
  }
  weightedDistanceSq(other) {
    const o = Color.from(other);
    const rm = (this.r + o.r) / 2;
    const dr = this.r - o.r;
    const dg = this.g - o.g;
    const db = this.b - o.b;
    return (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
  }
  toHSL() {
    const r = this.r / 255;
    const g = this.g / 255;
    const b = this.b / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return { h: 0, s: 0, l, a: this.a / 255 };
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h = 0;
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
    return { h, s, l, a: this.a / 255 };
  }
  rotateHue(deg) {
    const hsl = this.toHSL();
    return Color.fromHSL(hsl.h + deg, hsl.s, hsl.l, this.a);
  }
  equals(o) {
    const c = Color.from(o);
    return this.r === c.r && this.g === c.g && this.b === c.b && this.a === c.a;
  }
  toJSON() {
    return { r: this.r, g: this.g, b: this.b, a: this.a };
  }
}
export const NAMED_COLORS = Object.freeze({
  black: new Color(0, 0, 0),
  white: new Color(255, 255, 255),
  red: new Color(255, 0, 0),
  green: new Color(0, 170, 0),
  blue: new Color(0, 0, 255),
  yellow: new Color(255, 255, 0),
  cyan: new Color(0, 255, 255),
  magenta: new Color(255, 0, 255),
  transparent: new Color(0, 0, 0, 0),
  gray: new Color(128, 128, 128),
  grey: new Color(128, 128, 128),
  orange: new Color(255, 128, 0),
  pink: new Color(255, 170, 200),
  purple: new Color(128, 0, 200),
  brown: new Color(140, 90, 40),
  navy: new Color(0, 0, 128),
  teal: new Color(0, 128, 128),
  lime: new Color(128, 255, 0),
  silver: new Color(192, 192, 192),
  maroon: new Color(128, 0, 0),
  olive: new Color(128, 128, 0),
});
export const TEMPLE_PALETTE = Object.freeze([
  new Color(0, 0, 0),
  new Color(0, 0, 170),
  new Color(0, 170, 0),
  new Color(0, 170, 170),
  new Color(170, 0, 0),
  new Color(170, 0, 170),
  new Color(170, 85, 0),
  new Color(170, 170, 170),
  new Color(85, 85, 85),
  new Color(85, 85, 255),
  new Color(85, 255, 85),
  new Color(85, 255, 255),
  new Color(255, 85, 85),
  new Color(255, 85, 255),
  new Color(255, 255, 85),
  new Color(255, 255, 255),
]);
export const BAYER2 = Object.freeze([[0, 2], [3, 1]]);
export const BAYER4 = Object.freeze([
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
]);
export const BAYER8 = Object.freeze([
  [0, 32, 8, 40, 2, 34, 10, 42],
  [48, 16, 56, 24, 50, 18, 58, 26],
  [12, 44, 4, 36, 14, 46, 6, 38],
  [60, 28, 52, 20, 62, 30, 54, 22],
  [3, 35, 11, 43, 1, 33, 9, 41],
  [51, 19, 59, 27, 49, 17, 57, 25],
  [15, 47, 7, 39, 13, 45, 5, 37],
  [63, 31, 55, 23, 61, 29, 53, 21],
]);
export function nearestPaletteIndex(color, palette = TEMPLE_PALETTE) {
  const c = Color.from(color);
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const dist = c.weightedDistanceSq(palette[i]);
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }
  return best;
}
export function ditheredPaletteIndex(color, x, y, palette = TEMPLE_PALETTE, spread = 48) {
  const c = Color.from(color);
  const matrix = BAYER4;
  const threshold = (matrix[y & 3][x & 3] / 16 - 0.5) * spread;
  const adjusted = new Color(c.r + threshold, c.g + threshold, c.b + threshold, c.a);
  return nearestPaletteIndex(adjusted, palette);
}
export class Gradient {
  constructor(stops = []) {
    this.stops = [];
    for (const stop of stops) this.addStop(stop.at ?? stop[0], stop.color ?? stop[1]);
  }
  addStop(at, color) {
    this.stops.push({ at: clamp(at, 0, 1), color: Color.from(color) });
    this.stops.sort((a, b) => a.at - b.at);
    return this;
  }
  sample(t) {
    if (this.stops.length === 0) return new Color(0, 0, 0, 0);
    const k = clamp(t, 0, 1);
    if (k <= this.stops[0].at) return this.stops[0].color.clone();
    const last = this.stops[this.stops.length - 1];
    if (k >= last.at) return last.color.clone();
    for (let i = 1; i < this.stops.length; i++) {
      const prev = this.stops[i - 1];
      const next = this.stops[i];
      if (k <= next.at) {
        const local = (k - prev.at) / Math.max(1e-9, next.at - prev.at);
        return prev.color.mix(next.color, local);
      }
    }
    return last.color.clone();
  }
  reversed() {
    const gradient = new Gradient();
    for (const stop of this.stops) gradient.addStop(1 - stop.at, stop.color);
    return gradient;
  }
  toLUT(size = 256) {
    const lut = new Uint8ClampedArray(size * 4);
    for (let i = 0; i < size; i++) {
      const c = this.sample(size === 1 ? 0 : i / (size - 1));
      lut[i * 4] = c.r;
      lut[i * 4 + 1] = c.g;
      lut[i * 4 + 2] = c.b;
      lut[i * 4 + 3] = c.a;
    }
    return lut;
  }
}
export function blendPremultipliedPixel(dst, di, sr, sg, sb, sa) {
  if (sa === 0) return 0;
  if (sa === 255) {
    dst[di] = sr;
    dst[di + 1] = sg;
    dst[di + 2] = sb;
    dst[di + 3] = 255;
    return 1;
  }
  const inv = 255 - sa;
  dst[di] = sr + Math.round((dst[di] * inv) / 255);
  dst[di + 1] = sg + Math.round((dst[di + 1] * inv) / 255);
  dst[di + 2] = sb + Math.round((dst[di + 2] * inv) / 255);
  dst[di + 3] = sa + Math.round((dst[di + 3] * inv) / 255);
  return 1;
}
export function blendStraightPixel(dst, di, sr, sg, sb, sa, opacity = 1) {
  const alpha = Math.round(sa * clamp(opacity, 0, 1));
  if (alpha === 0) return 0;
  const pr = Math.round((sr * alpha) / 255);
  const pg = Math.round((sg * alpha) / 255);
  const pb = Math.round((sb * alpha) / 255);
  return blendPremultipliedPixel(dst, di, pr, pg, pb, alpha);
}
export function applyColorMatrix(color, matrix) {
  const c = Color.from(color);
  const input = [c.r, c.g, c.b, c.a, 255];
  const out = [0, 0, 0, 0];
  for (let row = 0; row < 4; row++) {
    let sum = 0;
    for (let col = 0; col < 5; col++) sum += (matrix[row * 5 + col] ?? 0) * input[col];
    out[row] = sum;
  }
  return new Color(out[0], out[1], out[2], out[3]);
}
export const SEPIA_MATRIX = Object.freeze([
  0.393, 0.769, 0.189, 0, 0,
  0.349, 0.686, 0.168, 0, 0,
  0.272, 0.534, 0.131, 0, 0,
  0, 0, 0, 1, 0,
]);
export const GRAYSCALE_MATRIX = Object.freeze([
  0.2126, 0.7152, 0.0722, 0, 0,
  0.2126, 0.7152, 0.0722, 0, 0,
  0.2126, 0.7152, 0.0722, 0, 0,
  0, 0, 0, 1, 0,
]);
