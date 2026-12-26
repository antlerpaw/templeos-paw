import { clamp, clamp01, lerp } from './time.js';
export function parseHex(hex) {
  if (typeof hex !== 'string') throw new TypeError('hex color must be a string');
  const text = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(text)) {
    return [...text].map((ch) => parseInt(ch + ch, 16) / 255);
  }
  if (/^[0-9a-fA-F]{6}$/.test(text)) {
    return [0, 2, 4].map((i) => parseInt(text.slice(i, i + 2), 16) / 255);
  }
  if (/^[0-9a-fA-F]{8}$/.test(text)) {
    return [0, 2, 4, 6].map((i) => parseInt(text.slice(i, i + 2), 16) / 255);
  }
  throw new SyntaxError(`invalid hex color: ${hex}`);
}
export function toHex(rgb) {
  const parts = rgb.slice(0, 3).map((v) => {
    const byte = Math.round(clamp01(v) * 255);
    return byte.toString(16).padStart(2, '0');
  });
  return `#${parts.join('')}`;
}
export function rgbToHsl([r, g, b]) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  if (max === min) return [0, 0, lightness];
  const delta = max - min;
  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  let hue;
  if (max === r) hue = ((g - b) / delta + (g < b ? 6 : 0)) / 6;
  else if (max === g) hue = ((b - r) / delta + 2) / 6;
  else hue = ((r - g) / delta + 4) / 6;
  return [hue * 360, saturation, lightness];
}
export function hslToRgb([h, s, l]) {
  const hue = (((h % 360) + 360) % 360) / 360;
  if (s === 0) return [l, l, l];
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
  return [channel(hue + 1 / 3), channel(hue), channel(hue - 1 / 3)];
}
export function rgbToYuv([r, g, b]) {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const u = (b - y) * 0.492;
  const v = (r - y) * 0.877;
  return [y, u, v];
}
export function yuvToRgb([y, u, v]) {
  const r = y + v / 0.877;
  const b = y + u / 0.492;
  const g = (y - 0.299 * r - 0.114 * b) / 0.587;
  return [r, g, b];
}
export function luminance([r, g, b]) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function relativeLuminance(rgb) {
  const linear = rgb.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return luminance(linear);
}
export function contrastRatio(a, b) {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}
export function srgbToLinear(v) {
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}
export function linearToSrgb(v) {
  return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
}
export function applyExposure(rgb, stops) {
  const factor = 2 ** stops;
  return rgb.map((v) => clamp01(v * factor));
}
export function applyContrast(rgb, amount) {
  const factor = 1 + clamp(amount, -1, 2);
  return rgb.map((v) => clamp01((v - 0.5) * factor + 0.5));
}
export function applyBrightness(rgb, amount) {
  return rgb.map((v) => clamp01(v + amount));
}
export function applySaturation(rgb, amount) {
  const gray = luminance(rgb);
  return rgb.map((v) => clamp01(gray + (v - gray) * (1 + amount)));
}
export function applyVibrance(rgb, amount) {
  const max = Math.max(...rgb);
  const min = Math.min(...rgb);
  const saturation = max - min;
  const strength = amount * (1 - saturation);
  return applySaturation(rgb, strength);
}
export function applyTemperatureTint(rgb, temperature = 0, tint = 0) {
  const [r, g, b] = rgb;
  return [
    clamp01(r + temperature * 0.12),
    clamp01(g + tint * 0.08),
    clamp01(b - temperature * 0.12),
  ];
}
export function kelvinToRgbShift(kelvin) {
  const neutral = 6500;
  const temperature = clamp((kelvin - neutral) / 4000, -1, 1);
  return temperature;
}
export function applyLiftGammaGain(rgb, lift, gamma, gain) {
  return rgb.map((v, i) => {
    const l = Array.isArray(lift) ? lift[i] : lift;
    const gm = Array.isArray(gamma) ? gamma[i] : gamma;
    const gn = Array.isArray(gain) ? gain[i] : gain;
    const lifted = v * (1 - l) + l;
    const gained = lifted * gn;
    const safe = Math.max(0, gained);
    return clamp01(safe ** (1 / Math.max(0.01, gm)));
  });
}
export function applyHueRotate(rgb, degrees) {
  const [h, s, l] = rgbToHsl(rgb);
  return hslToRgb([h + degrees, s, l]);
}
export function applyInvert(rgb, amount = 1) {
  return rgb.map((v) => clamp01(lerp(v, 1 - v, clamp01(amount))));
}
export function applySepia(rgb, amount = 1) {
  const [r, g, b] = rgb;
  const sepia = [
    clamp01(r * 0.393 + g * 0.769 + b * 0.189),
    clamp01(r * 0.349 + g * 0.686 + b * 0.168),
    clamp01(r * 0.272 + g * 0.534 + b * 0.131),
  ];
  return rgb.map((v, i) => lerp(v, sepia[i], clamp01(amount)));
}
export function evaluateCurve(points, x) {
  if (!Array.isArray(points) || points.length === 0) return clamp01(x);
  const sorted = [...points].sort((a, b) => a[0] - b[0]);
  if (x <= sorted[0][0]) return clamp01(sorted[0][1]);
  const last = sorted[sorted.length - 1];
  if (x >= last[0]) return clamp01(last[1]);
  for (let i = 1; i < sorted.length; i += 1) {
    const [x1, y1] = sorted[i];
    const [x0, y0] = sorted[i - 1];
    if (x <= x1) {
      const t = x1 === x0 ? 0 : (x - x0) / (x1 - x0);
      const smooth = t * t * (3 - 2 * t);
      return clamp01(lerp(y0, y1, smooth));
    }
  }
  return clamp01(x);
}
export function sCurvePoints(strength = 0.3) {
  const s = clamp(strength, -1, 1);
  return [
    [0, 0],
    [0.25, 0.25 - s * 0.12],
    [0.5, 0.5],
    [0.75, 0.75 + s * 0.12],
    [1, 1],
  ];
}
export function vignetteFactor(x, y, amount = 0.4, feather = 0.6) {
  const dx = x - 0.5;
  const dy = y - 0.5;
  const distance = Math.sqrt(dx * dx + dy * dy) * 2;
  const start = 1 - clamp01(feather);
  const t = clamp01((distance - start) / Math.max(0.01, 1 - start));
  return 1 - clamp01(amount) * t * t;
}
export function applyVignette(rgb, x, y, amount, feather) {
  const factor = vignetteFactor(x, y, amount, feather);
  return rgb.map((v) => clamp01(v * factor));
}
export function blendColors(a, b, t, mode = 'normal') {
  const amount = clamp01(t);
  if (mode === 'multiply') return a.map((v, i) => lerp(v, v * b[i], amount));
  if (mode === 'screen') return a.map((v, i) => lerp(v, 1 - (1 - v) * (1 - b[i]), amount));
  if (mode === 'overlay') {
    return a.map((v, i) => {
      const blended = v < 0.5 ? 2 * v * b[i] : 1 - 2 * (1 - v) * (1 - b[i]);
      return lerp(v, blended, amount);
    });
  }
  if (mode === 'softlight') {
    return a.map((v, i) => {
      const blended = (1 - 2 * b[i]) * v * v + 2 * b[i] * v;
      return lerp(v, blended, amount);
    });
  }
  if (mode === 'difference') return a.map((v, i) => lerp(v, Math.abs(v - b[i]), amount));
  return a.map((v, i) => lerp(v, b[i], amount));
}
export const GRADE_DEFAULTS = Object.freeze({
  exposure: 0,
  contrast: 0,
  brightness: 0,
  saturation: 0,
  vibrance: 0,
  temperature: 0,
  tint: 0,
  hue: 0,
  lift: [0, 0, 0],
  gamma: [1, 1, 1],
  gain: [1, 1, 1],
  curve: null,
  curveStrength: 0,
  sepia: 0,
  invert: 0,
  vignette: 0,
  vignetteFeather: 0.6,
  fade: 0,
});
export class ColorGrade {
  constructor(params = {}) {
    this.params = { ...structuredClone(GRADE_DEFAULTS), ...structuredClone(params) };
  }
  static preset(name) {
    const presets = {
      neutral: {},
      warm: { temperature: 0.45, saturation: 0.12, contrast: 0.08 },
      cool: { temperature: -0.45, tint: -0.1, saturation: 0.05 },
      bw: { saturation: -1, contrast: 0.22 },
      vintage: { sepia: 0.45, fade: 0.22, contrast: -0.12, saturation: -0.18 },
      tealOrange: {
        temperature: 0.2,
        lift: [0, 0.04, 0.07],
        gain: [1.08, 1.0, 0.9],
        saturation: 0.18,
        contrast: 0.14,
      },
      pastel: { saturation: -0.25, brightness: 0.06, contrast: -0.18, fade: 0.12 },
      punchy: { saturation: 0.35, vibrance: 0.25, contrast: 0.2, curveStrength: 0.4 },
      night: { exposure: -0.6, temperature: -0.35, contrast: 0.15, saturation: -0.1 },
      goldenHour: { temperature: 0.7, exposure: 0.15, saturation: 0.22, vignette: 0.25 },
    };
    if (!(name in presets)) throw new RangeError(`unknown grade preset: ${name}`);
    return new ColorGrade(presets[name]);
  }
  static presetNames() {
    return ['neutral', 'warm', 'cool', 'bw', 'vintage', 'tealOrange', 'pastel', 'punchy', 'night', 'goldenHour'];
  }
  set(key, value) {
    if (!(key in GRADE_DEFAULTS)) throw new RangeError(`unknown grade parameter: ${key}`);
    this.params[key] = value;
    return this;
  }
  get(key) {
    return this.params[key];
  }
  clone() {
    return new ColorGrade(this.params);
  }
  isNeutral() {
    const fresh = new ColorGrade();
    return JSON.stringify(this.params) === JSON.stringify(fresh.params);
  }
  applyToPixel(rgb, position = null) {
    const p = this.params;
    let out = rgb.slice(0, 3).map(clamp01);
    if (p.exposure) out = applyExposure(out, p.exposure);
    if (p.temperature || p.tint) out = applyTemperatureTint(out, p.temperature, p.tint);
    out = applyLiftGammaGain(out, p.lift, p.gamma, p.gain);
    if (p.curve) out = out.map((v) => evaluateCurve(p.curve, v));
    if (p.curveStrength) {
      const points = sCurvePoints(p.curveStrength);
      out = out.map((v) => evaluateCurve(points, v));
    }
    if (p.contrast) out = applyContrast(out, p.contrast);
    if (p.brightness) out = applyBrightness(out, p.brightness);
    if (p.saturation) out = applySaturation(out, p.saturation);
    if (p.vibrance) out = applyVibrance(out, p.vibrance);
    if (p.hue) out = applyHueRotate(out, p.hue);
    if (p.sepia) out = applySepia(out, p.sepia);
    if (p.invert) out = applyInvert(out, p.invert);
    if (p.fade) out = out.map((v) => clamp01(lerp(v, v * (1 - p.fade) + p.fade * 0.35, 1)));
    if (p.vignette && position) out = applyVignette(out, position.x, position.y, p.vignette, p.vignetteFeather);
    return out;
  }
  applyToPixels(pixels, width = 0) {
    return pixels.map((pixel, index) => {
      if (!width) return this.applyToPixel(pixel);
      const height = Math.ceil(pixels.length / width);
      const x = (index % width) / Math.max(1, width - 1);
      const y = Math.floor(index / width) / Math.max(1, height - 1);
      return this.applyToPixel(pixel, { x, y });
    });
  }
  compose(other) {
    const merged = this.clone();
    for (const [key, value] of Object.entries(other.params)) {
      if (typeof value === 'number') merged.params[key] = (merged.params[key] ?? 0) + value;
      else if (Array.isArray(value) && key === 'gain') merged.params[key] = value.map((v, i) => v * merged.params[key][i]);
      else if (value !== null) merged.params[key] = structuredClone(value);
    }
    return merged;
  }
  static interpolate(a, b, t) {
    const amount = clamp01(t);
    const params = {};
    for (const key of Object.keys(GRADE_DEFAULTS)) {
      const av = a.params[key];
      const bv = b.params[key];
      if (typeof av === 'number' && typeof bv === 'number') params[key] = lerp(av, bv, amount);
      else if (Array.isArray(av) && Array.isArray(bv) && typeof av[0] === 'number') {
        params[key] = av.map((v, i) => lerp(v, bv[i] ?? v, amount));
      } else params[key] = amount < 0.5 ? structuredClone(av) : structuredClone(bv);
    }
    return new ColorGrade(params);
  }
  toCssFilter() {
    const p = this.params;
    const parts = [];
    if (p.brightness || p.exposure) parts.push(`brightness(${(1 + p.brightness) * 2 ** p.exposure})`);
    if (p.contrast) parts.push(`contrast(${1 + p.contrast})`);
    if (p.saturation) parts.push(`saturate(${Math.max(0, 1 + p.saturation)})`);
    if (p.hue) parts.push(`hue-rotate(${p.hue}deg)`);
    if (p.sepia) parts.push(`sepia(${clamp01(p.sepia)})`);
    if (p.invert) parts.push(`invert(${clamp01(p.invert)})`);
    return parts.length ? parts.join(' ') : 'none';
  }
  validate() {
    const issues = [];
    const p = this.params;
    if (Math.abs(p.exposure) > 5) issues.push('exposure beyond +/-5 stops');
    if (p.saturation < -1) issues.push('saturation below -1');
    if (p.vignette < 0 || p.vignette > 1) issues.push('vignette outside 0..1');
    for (const key of ['lift', 'gamma', 'gain']) {
      if (!Array.isArray(p[key]) || p[key].length !== 3) issues.push(`${key} must be a 3-vector`);
    }
    return issues;
  }
  toJSON() {
    return structuredClone(this.params);
  }
  static fromJSON(json) {
    return new ColorGrade(json ?? {});
  }
}
export function buildLUT(grade, size = 17) {
  if (!Number.isInteger(size) || size < 2) throw new RangeError('LUT size must be an integer >= 2');
  const data = new Float32Array(size * size * size * 3);
  let offset = 0;
  for (let b = 0; b < size; b += 1) {
    for (let g = 0; g < size; g += 1) {
      for (let r = 0; r < size; r += 1) {
        const input = [r / (size - 1), g / (size - 1), b / (size - 1)];
        const output = grade.applyToPixel(input);
        data[offset] = output[0];
        data[offset + 1] = output[1];
        data[offset + 2] = output[2];
        offset += 3;
      }
    }
  }
  return { size, data };
}
export function applyLUT(lut, rgb) {
  const { size, data } = lut;
  const scaled = rgb.map((v) => clamp01(v) * (size - 1));
  const base = scaled.map((v) => Math.min(size - 2, Math.floor(v)));
  const frac = scaled.map((v, i) => v - base[i]);
  const sample = (r, g, b) => {
    const index = ((b * size + g) * size + r) * 3;
    return [data[index], data[index + 1], data[index + 2]];
  };
  const c000 = sample(base[0], base[1], base[2]);
  const c100 = sample(base[0] + 1, base[1], base[2]);
  const c010 = sample(base[0], base[1] + 1, base[2]);
  const c110 = sample(base[0] + 1, base[1] + 1, base[2]);
  const c001 = sample(base[0], base[1], base[2] + 1);
  const c101 = sample(base[0] + 1, base[1], base[2] + 1);
  const c011 = sample(base[0], base[1] + 1, base[2] + 1);
  const c111 = sample(base[0] + 1, base[1] + 1, base[2] + 1);
  const out = [0, 0, 0];
  for (let i = 0; i < 3; i += 1) {
    const x00 = lerp(c000[i], c100[i], frac[0]);
    const x10 = lerp(c010[i], c110[i], frac[0]);
    const x01 = lerp(c001[i], c101[i], frac[0]);
    const x11 = lerp(c011[i], c111[i], frac[0]);
    const y0 = lerp(x00, x10, frac[1]);
    const y1 = lerp(x01, x11, frac[1]);
    out[i] = lerp(y0, y1, frac[2]);
  }
  return out;
}
export function serializeCubeLUT(lut, title = 'templeos-paw grade') {
  const lines = [`TITLE "${title}"`, `LUT_3D_SIZE ${lut.size}`];
  for (let i = 0; i < lut.data.length; i += 3) {
    lines.push(`${lut.data[i].toFixed(6)} ${lut.data[i + 1].toFixed(6)} ${lut.data[i + 2].toFixed(6)}`);
  }
  return lines.join('\n') + '\n';
}
export function histogram(pixels, bins = 32) {
  const channels = [new Array(bins).fill(0), new Array(bins).fill(0), new Array(bins).fill(0)];
  const lumaBins = new Array(bins).fill(0);
  for (const pixel of pixels) {
    for (let c = 0; c < 3; c += 1) {
      const bin = Math.min(bins - 1, Math.floor(clamp01(pixel[c]) * bins));
      channels[c][bin] += 1;
    }
    const bin = Math.min(bins - 1, Math.floor(clamp01(luminance(pixel)) * bins));
    lumaBins[bin] += 1;
  }
  return { r: channels[0], g: channels[1], b: channels[2], luma: lumaBins, count: pixels.length };
}
export function averageColor(pixels) {
  if (!pixels.length) return [0, 0, 0];
  const sum = [0, 0, 0];
  for (const pixel of pixels) {
    sum[0] += pixel[0];
    sum[1] += pixel[1];
    sum[2] += pixel[2];
  }
  return sum.map((v) => v / pixels.length);
}
export function exposureStats(pixels) {
  if (!pixels.length) return { mean: 0, clippedShadows: 0, clippedHighlights: 0, min: 0, max: 0 };
  let sum = 0;
  let shadows = 0;
  let highlights = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const pixel of pixels) {
    const luma = luminance(pixel);
    sum += luma;
    if (luma <= 0.01) shadows += 1;
    if (luma >= 0.99) highlights += 1;
    min = Math.min(min, luma);
    max = Math.max(max, luma);
  }
  return {
    mean: sum / pixels.length,
    clippedShadows: shadows / pixels.length,
    clippedHighlights: highlights / pixels.length,
    min,
    max,
  };
}
export function whiteBalanceGains(pixels) {
  const average = averageColor(pixels);
  const gray = (average[0] + average[1] + average[2]) / 3;
  return average.map((v) => (v > 0 ? gray / v : 1));
}
export function chromaKeyAlpha(rgb, keyColor, tolerance = 0.25, softness = 0.1) {
  const distance = Math.sqrt(
    (rgb[0] - keyColor[0]) ** 2 + (rgb[1] - keyColor[1]) ** 2 + (rgb[2] - keyColor[2]) ** 2,
  );
  if (distance <= tolerance) return 0;
  if (distance >= tolerance + softness) return 1;
  return (distance - tolerance) / Math.max(1e-6, softness);
}
export function despill(rgb, keyChannel = 1, amount = 1) {
  const out = [...rgb];
  const others = rgb.filter((_, i) => i !== keyChannel);
  const cap = Math.max(...others);
  if (out[keyChannel] > cap) out[keyChannel] = lerp(out[keyChannel], cap, clamp01(amount));
  return out;
}
