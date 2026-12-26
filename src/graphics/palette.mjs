export const PALETTE_SIZE = 16;
export const TEMPLE_PALETTE = Object.freeze([
  [0, 0, 0], [0, 0, 170], [0, 170, 0], [0, 170, 170],
  [170, 0, 0], [170, 0, 170], [170, 85, 0], [170, 170, 170],
  [85, 85, 85], [85, 85, 255], [85, 255, 85], [85, 255, 255],
  [255, 85, 85], [255, 85, 255], [255, 255, 85], [255, 255, 255],
].map((c) => Object.freeze(c)));
export const COLOR_NAMES = Object.freeze([
  "black", "blue", "green", "cyan", "red", "magenta", "brown", "lightGray",
  "darkGray", "brightBlue", "brightGreen", "brightCyan",
  "brightRed", "brightMagenta", "yellow", "white",
]);
export function clampByte(value) {
  if (!Number.isFinite(value)) throw new TypeError("color channel must be finite");
  return Math.max(0, Math.min(255, Math.round(value)));
}
export function normalizeRgb(rgb) {
  if (!rgb || rgb.length !== 3) throw new TypeError("rgb must have three channels");
  return [clampByte(rgb[0]), clampByte(rgb[1]), clampByte(rgb[2])];
}
export function rgbToHex(rgb) {
  const [r, g, b] = normalizeRgb(rgb);
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}
export function hexToRgb(hex) {
  if (typeof hex !== "string") throw new TypeError("hex color must be a string");
  const text = hex.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(text)) {
    return [...text].map((ch) => parseInt(ch + ch, 16));
  }
  if (!/^[0-9a-fA-F]{6}$/.test(text)) throw new RangeError(`invalid hex color: ${hex}`);
  return [0, 2, 4].map((i) => parseInt(text.slice(i, i + 2), 16));
}
export function luminance(rgb) {
  const [r, g, b] = normalizeRgb(rgb);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function colorDistance(a, b) {
  const x = normalizeRgb(a);
  const y = normalizeRgb(b);
  const rm = (x[0] + y[0]) / 2;
  const dr = x[0] - y[0];
  const dg = x[1] - y[1];
  const db = x[2] - y[2];
  return Math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db);
}
export function lerpRgb(a, b, t) {
  const x = normalizeRgb(a);
  const y = normalizeRgb(b);
  const k = Math.max(0, Math.min(1, t));
  return x.map((v, i) => clampByte(v + (y[i] - v) * k));
}
export function rgbToHsl(rgb) {
  const [r, g, b] = normalizeRgb(rgb).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return [h * 360, s, l];
}
export function hslToRgb(hsl) {
  const h = (((hsl[0] % 360) + 360) % 360) / 360;
  const s = Math.max(0, Math.min(1, hsl[1]));
  const l = Math.max(0, Math.min(1, hsl[2]));
  if (s === 0) {
    const v = clampByte(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [channel(h + 1 / 3), channel(h), channel(h - 1 / 3)].map((v) => clampByte(v * 255));
}
export function shiftHue(rgb, degrees) {
  const hsl = rgbToHsl(rgb);
  hsl[0] += degrees;
  return hslToRgb(hsl);
}
export function adjustBrightness(rgb, factor) {
  return normalizeRgb(rgb).map((v) => clampByte(v * factor));
}
export function adjustSaturation(rgb, factor) {
  const hsl = rgbToHsl(rgb);
  hsl[1] = Math.max(0, Math.min(1, hsl[1] * factor));
  return hslToRgb(hsl);
}
export function mixRgb(a, b, weightA = 0.5) {
  return lerpRgb(b, a, weightA);
}
export class Palette {
  constructor(colors = TEMPLE_PALETTE) {
    if (!colors || colors.length !== PALETTE_SIZE) {
      throw new RangeError("palette must contain exactly 16 colors");
    }
    this.colors = colors.map((c) => normalizeRgb(c));
  }
  static temple() {
    return new Palette();
  }
  static fromHexList(list) {
    return new Palette(list.map((hex) => hexToRgb(hex)));
  }
  static grayscale() {
    const colors = [];
    for (let i = 0; i < PALETTE_SIZE; i++) {
      const v = Math.round((i / (PALETTE_SIZE - 1)) * 255);
      colors.push([v, v, v]);
    }
    return new Palette(colors);
  }
  static gradient(stops) {
    if (!Array.isArray(stops) || stops.length < 2) throw new RangeError("gradient needs two stops");
    const colors = [];
    for (let i = 0; i < PALETTE_SIZE; i++) {
      const pos = (i / (PALETTE_SIZE - 1)) * (stops.length - 1);
      const lo = Math.floor(pos);
      const hi = Math.min(stops.length - 1, lo + 1);
      colors.push(lerpRgb(stops[lo], stops[hi], pos - lo));
    }
    return new Palette(colors);
  }
  static rainbow(lightness = 0.55, saturation = 0.85) {
    const colors = [[0, 0, 0]];
    for (let i = 1; i < PALETTE_SIZE - 1; i++) {
      colors.push(hslToRgb([((i - 1) / (PALETTE_SIZE - 2)) * 360, saturation, lightness]));
    }
    colors.push([255, 255, 255]);
    return new Palette(colors);
  }
  checkIndex(index) {
    if (!Number.isInteger(index) || index < 0 || index >= PALETTE_SIZE) {
      throw new RangeError(`palette index out of range: ${index}`);
    }
    return index;
  }
  get(index) {
    return [...this.colors[this.checkIndex(index)]];
  }
  set(index, rgb) {
    this.colors[this.checkIndex(index)] = normalizeRgb(rgb);
    return this;
  }
  nameOf(index) {
    return COLOR_NAMES[this.checkIndex(index)];
  }
  indexOfName(name) {
    const index = COLOR_NAMES.indexOf(name);
    if (index < 0) throw new RangeError(`unknown color name: ${name}`);
    return index;
  }
  clone() {
    return new Palette(this.colors);
  }
  equals(other) {
    if (!(other instanceof Palette)) return false;
    return this.colors.every((c, i) => c.every((v, j) => v === other.colors[i][j]));
  }
  nearest(rgb, allowed = null) {
    const target = normalizeRgb(rgb);
    let best = -1;
    let bestDist = Infinity;
    for (let i = 0; i < PALETTE_SIZE; i++) {
      if (allowed && !allowed.includes(i)) continue;
      const d = colorDistance(target, this.colors[i]);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    if (best < 0) throw new RangeError("no allowed palette colors");
    return best;
  }
  nearestExcluding(rgb, excluded) {
    const allowed = [];
    for (let i = 0; i < PALETTE_SIZE; i++) if (!excluded.includes(i)) allowed.push(i);
    return this.nearest(rgb, allowed);
  }
  luminanceOf(index) {
    return luminance(this.get(index));
  }
  sortedByLuminance() {
    return [...Array(PALETTE_SIZE).keys()].sort((a, b) => this.luminanceOf(a) - this.luminanceOf(b));
  }
  darkest() {
    return this.sortedByLuminance()[0];
  }
  brightest() {
    return this.sortedByLuminance()[PALETTE_SIZE - 1];
  }
  contrastIndex(index) {
    const lum = this.luminanceOf(index);
    return Math.abs(lum - 255) > Math.abs(lum - 0) ? this.brightest() : this.darkest();
  }
  cycle(start, end, steps = 1) {
    this.checkIndex(start);
    this.checkIndex(end);
    if (start > end) throw new RangeError("cycle start must not exceed end");
    const span = end - start + 1;
    if (span < 2) return this;
    const shift = ((steps % span) + span) % span;
    if (shift === 0) return this;
    const slice = this.colors.slice(start, end + 1);
    for (let i = 0; i < span; i++) {
      this.colors[start + i] = slice[(i - shift + span) % span];
    }
    return this;
  }
  swap(a, b) {
    this.checkIndex(a);
    this.checkIndex(b);
    [this.colors[a], this.colors[b]] = [this.colors[b], this.colors[a]];
    return this;
  }
  rotateAll(steps = 1, keepEndpoints = true) {
    if (keepEndpoints) return this.cycle(1, PALETTE_SIZE - 2, steps);
    return this.cycle(0, PALETTE_SIZE - 1, steps);
  }
  fadeTo(other, t) {
    const target = other instanceof Palette ? other : new Palette(other);
    const result = new Palette(this.colors.map((c, i) => lerpRgb(c, target.colors[i], t)));
    return result;
  }
  fadeToColor(rgb, t, except = []) {
    const target = normalizeRgb(rgb);
    return new Palette(this.colors.map((c, i) => (except.includes(i) ? c : lerpRgb(c, target, t))));
  }
  applyToSelf(other, t) {
    const faded = this.fadeTo(other, t);
    this.colors = faded.colors;
    return this;
  }
  inverted() {
    return new Palette(this.colors.map(([r, g, b]) => [255 - r, 255 - g, 255 - b]));
  }
  grayscaled() {
    return new Palette(this.colors.map((c) => {
      const v = clampByte(luminance(c));
      return [v, v, v];
    }));
  }
  hueShifted(degrees) {
    return new Palette(this.colors.map((c) => shiftHue(c, degrees)));
  }
  brightnessScaled(factor) {
    return new Palette(this.colors.map((c) => adjustBrightness(c, factor)));
  }
  saturationScaled(factor) {
    return new Palette(this.colors.map((c) => adjustSaturation(c, factor)));
  }
  remapTableTo(other) {
    const target = other instanceof Palette ? other : new Palette(other);
    return this.colors.map((c) => target.nearest(c));
  }
  shadeTable(levels = 4) {
    if (!Number.isInteger(levels) || levels < 2) throw new RangeError("levels must be at least 2");
    const table = [];
    for (let i = 0; i < PALETTE_SIZE; i++) {
      const row = [];
      for (let level = 0; level < levels; level++) {
        const factor = level / (levels - 1);
        row.push(this.nearest(adjustBrightness(this.colors[i], factor * 1.4)));
      }
      table.push(row);
    }
    return table;
  }
  blendTable() {
    const table = [];
    for (let a = 0; a < PALETTE_SIZE; a++) {
      const row = [];
      for (let b = 0; b < PALETTE_SIZE; b++) {
        row.push(this.nearest(lerpRgb(this.colors[a], this.colors[b], 0.5)));
      }
      table.push(row);
    }
    return table;
  }
  toHexList() {
    return this.colors.map((c) => rgbToHex(c));
  }
  toCssVariables(prefix = "--paw") {
    return this.colors.map((c, i) => `${prefix}-${i}: ${rgbToHex(c)};`).join("\n");
  }
  toBytes() {
    const bytes = new Uint8Array(PALETTE_SIZE * 3);
    this.colors.forEach((c, i) => bytes.set(c, i * 3));
    return bytes;
  }
  static fromBytes(bytes) {
    if (!bytes || bytes.length !== PALETTE_SIZE * 3) throw new RangeError("palette bytes must be 48 long");
    const colors = [];
    for (let i = 0; i < PALETTE_SIZE; i++) colors.push([bytes[i * 3], bytes[i * 3 + 1], bytes[i * 3 + 2]]);
    return new Palette(colors);
  }
  toJSON() {
    return { colors: this.toHexList() };
  }
  static fromJSON(data) {
    if (!data || !Array.isArray(data.colors)) throw new TypeError("palette JSON needs colors array");
    return Palette.fromHexList(data.colors);
  }
}
export class PaletteCycler {
  constructor(palette, ranges = []) {
    this.palette = palette;
    this.ranges = [];
    this.time = 0;
    for (const range of ranges) this.addRange(range);
  }
  addRange({ start, end, speed = 1, direction = 1 }) {
    this.palette.checkIndex(start);
    this.palette.checkIndex(end);
    if (start >= end) throw new RangeError("cycle range needs at least two colors");
    if (!(speed > 0)) throw new RangeError("cycle speed must be positive");
    const entry = { start, end, speed, direction: direction < 0 ? -1 : 1, accumulator: 0 };
    this.ranges.push(entry);
    return entry;
  }
  removeRange(start, end) {
    const before = this.ranges.length;
    this.ranges = this.ranges.filter((r) => !(r.start === start && r.end === end));
    return before - this.ranges.length;
  }
  clear() {
    this.ranges.length = 0;
  }
  update(dtSeconds) {
    if (!(dtSeconds >= 0)) throw new RangeError("dt must not be negative");
    this.time += dtSeconds;
    let stepsApplied = 0;
    for (const range of this.ranges) {
      range.accumulator += dtSeconds * range.speed;
      const whole = Math.floor(range.accumulator);
      if (whole > 0) {
        range.accumulator -= whole;
        this.palette.cycle(range.start, range.end, whole * range.direction);
        stepsApplied += whole;
      }
    }
    return stepsApplied;
  }
  stepOnce() {
    for (const range of this.ranges) {
      this.palette.cycle(range.start, range.end, range.direction);
    }
    return this.ranges.length;
  }
  setSpeed(start, end, speed) {
    const range = this.ranges.find((r) => r.start === start && r.end === end);
    if (!range) throw new RangeError("cycle range not found");
    if (!(speed > 0)) throw new RangeError("cycle speed must be positive");
    range.speed = speed;
    return range;
  }
  reverse(start, end) {
    const range = this.ranges.find((r) => r.start === start && r.end === end);
    if (!range) throw new RangeError("cycle range not found");
    range.direction *= -1;
    return range;
  }
}
export class PaletteFade {
  constructor(from, to, durationSeconds = 1) {
    this.from = from instanceof Palette ? from.clone() : new Palette(from);
    this.to = to instanceof Palette ? to.clone() : new Palette(to);
    if (!(durationSeconds > 0)) throw new RangeError("fade duration must be positive");
    this.duration = durationSeconds;
    this.elapsed = 0;
  }
  get done() {
    return this.elapsed >= this.duration;
  }
  get progress() {
    return Math.min(1, this.elapsed / this.duration);
  }
  current(easing = (t) => t) {
    return this.from.fadeTo(this.to, easing(this.progress));
  }
  update(dtSeconds) {
    this.elapsed = Math.min(this.duration, this.elapsed + Math.max(0, dtSeconds));
    return this.current();
  }
  reset() {
    this.elapsed = 0;
  }
  reverse() {
    [this.from, this.to] = [this.to, this.from];
    this.elapsed = 0;
  }
}
export const EASINGS = Object.freeze({
  linear: (t) => t,
  easeIn: (t) => t * t,
  easeOut: (t) => 1 - (1 - t) * (1 - t),
  easeInOut: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  smoothstep: (t) => t * t * (3 - 2 * t),
});
export const BAYER_2 = Object.freeze([[0, 2], [3, 1]]);
export const BAYER_4 = Object.freeze([
  [0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5],
]);
export const BAYER_8 = Object.freeze([
  [0, 32, 8, 40, 2, 34, 10, 42],
  [48, 16, 56, 24, 50, 18, 58, 26],
  [12, 44, 4, 36, 14, 46, 6, 38],
  [60, 28, 52, 20, 62, 30, 54, 22],
  [3, 35, 11, 43, 1, 33, 9, 41],
  [51, 19, 59, 27, 49, 17, 57, 25],
  [15, 47, 7, 39, 13, 45, 5, 37],
  [63, 31, 55, 23, 61, 29, 53, 21],
]);
export function bayerThreshold(x, y, size = 4) {
  const matrix = size === 2 ? BAYER_2 : size === 8 ? BAYER_8 : BAYER_4;
  const n = matrix.length;
  const value = matrix[((y % n) + n) % n][((x % n) + n) % n];
  return (value + 0.5) / (n * n);
}
