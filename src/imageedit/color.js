import { clamp, clampByte, normalizeColor } from "./image.js";

export const TEMPLEOS_PALETTE = Object.freeze([
  { r: 0, g: 0, b: 0, a: 255, name: "black" },
  { r: 0, g: 0, b: 170, a: 255, name: "blue" },
  { r: 0, g: 170, b: 0, a: 255, name: "green" },
  { r: 0, g: 170, b: 170, a: 255, name: "cyan" },
  { r: 170, g: 0, b: 0, a: 255, name: "red" },
  { r: 170, g: 0, b: 170, a: 255, name: "magenta" },
  { r: 170, g: 85, b: 0, a: 255, name: "brown" },
  { r: 170, g: 170, b: 170, a: 255, name: "lightgray" },
  { r: 85, g: 85, b: 85, a: 255, name: "darkgray" },
  { r: 85, g: 85, b: 255, a: 255, name: "lightblue" },
  { r: 85, g: 255, b: 85, a: 255, name: "lightgreen" },
  { r: 85, g: 255, b: 255, a: 255, name: "lightcyan" },
  { r: 255, g: 85, b: 85, a: 255, name: "lightred" },
  { r: 255, g: 85, b: 255, a: 255, name: "lightmagenta" },
  { r: 255, g: 255, b: 85, a: 255, name: "yellow" },
  { r: 255, g: 255, b: 255, a: 255, name: "white" },
]);

export function rgbToHsl(color) {
  const c = normalizeColor(color);
  const r = c.r / 255;
  const g = c.g / 255;
  const b = c.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  return { h, s, l, a: c.a };
}
export function hslToRgb(h, s, l, a = 255) {
  h = ((h % 360) + 360) % 360;
  s = clamp(s, 0, 1);
  l = clamp(l, 0, 1);
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return {
    r: clampByte((r + m) * 255),
    g: clampByte((g + m) * 255),
    b: clampByte((b + m) * 255),
    a: clampByte(a),
  };
}
export function rgbToHsv(color) {
  const c = normalizeColor(color);
  const r = c.r / 255;
  const g = c.g / 255;
  const b = c.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = (((g - b) / d) % 6) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  if (h < 0) h += 360;
  return { h, s: max === 0 ? 0 : d / max, v: max, a: c.a };
}
export function hsvToRgb(h, s, v, a = 255) {
  h = ((h % 360) + 360) % 360;
  s = clamp(s, 0, 1);
  v = clamp(v, 0, 1);
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let rgb = [0, 0, 0];
  if (h < 60) rgb = [c, x, 0];
  else if (h < 120) rgb = [x, c, 0];
  else if (h < 180) rgb = [0, c, x];
  else if (h < 240) rgb = [0, x, c];
  else if (h < 300) rgb = [x, 0, c];
  else rgb = [c, 0, x];
  return {
    r: clampByte((rgb[0] + m) * 255),
    g: clampByte((rgb[1] + m) * 255),
    b: clampByte((rgb[2] + m) * 255),
    a: clampByte(a),
  };
}
export function rgbToYuv(color) {
  const c = normalizeColor(color);
  return {
    y: 0.299 * c.r + 0.587 * c.g + 0.114 * c.b,
    u: -0.14713 * c.r - 0.28886 * c.g + 0.436 * c.b,
    v: 0.615 * c.r - 0.51499 * c.g - 0.10001 * c.b,
    a: c.a,
  };
}
export function yuvToRgb(y, u, v, a = 255) {
  return {
    r: clampByte(y + 1.13983 * v),
    g: clampByte(y - 0.39465 * u - 0.5806 * v),
    b: clampByte(y + 2.03211 * u),
    a: clampByte(a),
  };
}
export function rgbToCmyk(color) {
  const c = normalizeColor(color);
  const r = c.r / 255;
  const g = c.g / 255;
  const b = c.b / 255;
  const k = 1 - Math.max(r, g, b);
  if (k >= 1) return { c: 0, m: 0, y: 0, k: 1, a: c.a };
  return {
    c: (1 - r - k) / (1 - k),
    m: (1 - g - k) / (1 - k),
    y: (1 - b - k) / (1 - k),
    k,
    a: c.a,
  };
}
export function cmykToRgb(c, m, y, k, a = 255) {
  return {
    r: clampByte(255 * (1 - clamp(c, 0, 1)) * (1 - clamp(k, 0, 1))),
    g: clampByte(255 * (1 - clamp(m, 0, 1)) * (1 - clamp(k, 0, 1))),
    b: clampByte(255 * (1 - clamp(y, 0, 1)) * (1 - clamp(k, 0, 1))),
    a: clampByte(a),
  };
}
export function luminance(color) {
  const c = normalizeColor(color);
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}
export function perceivedBrightness(color) {
  const c = normalizeColor(color);
  return Math.sqrt(0.299 * c.r * c.r + 0.587 * c.g * c.g + 0.114 * c.b * c.b);
}
export function srgbToLinear(v) {
  const x = clamp(v, 0, 255) / 255;
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}
export function linearToSrgb(x) {
  const v = x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
  return clampByte(v * 255);
}
export function relativeLuminance(color) {
  const c = normalizeColor(color);
  return 0.2126 * srgbToLinear(c.r) + 0.7152 * srgbToLinear(c.g) + 0.0722 * srgbToLinear(c.b);
}
export function contrastRatio(a, b) {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}
export function colorDistance(a, b, weighted = true) {
  const ca = normalizeColor(a);
  const cb = normalizeColor(b);
  const dr = ca.r - cb.r;
  const dg = ca.g - cb.g;
  const db = ca.b - cb.b;
  if (!weighted) return Math.hypot(dr, dg, db);
  const rm = (ca.r + cb.r) / 2;
  return Math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db);
}
export function nearestPaletteColor(color, palette = TEMPLEOS_PALETTE) {
  let best = palette[0];
  let bestDist = Infinity;
  let bestIndex = 0;
  palette.forEach((entry, i) => {
    const d = colorDistance(color, entry);
    if (d < bestDist) {
      bestDist = d;
      best = entry;
      bestIndex = i;
    }
  });
  return { color: { r: best.r, g: best.g, b: best.b, a: normalizeColor(color).a }, index: bestIndex, distance: bestDist, name: best.name };
}
export function mixColors(a, b, t) {
  const ca = normalizeColor(a);
  const cb = normalizeColor(b);
  const k = clamp(t, 0, 1);
  return {
    r: clampByte(ca.r + (cb.r - ca.r) * k),
    g: clampByte(ca.g + (cb.g - ca.g) * k),
    b: clampByte(ca.b + (cb.b - ca.b) * k),
    a: clampByte(ca.a + (cb.a - ca.a) * k),
  };
}
export function complementary(color) {
  const hsl = rgbToHsl(color);
  return hslToRgb(hsl.h + 180, hsl.s, hsl.l, hsl.a);
}
export function analogous(color, angle = 30) {
  const hsl = rgbToHsl(color);
  return [
    hslToRgb(hsl.h - angle, hsl.s, hsl.l, hsl.a),
    normalizeColor(color),
    hslToRgb(hsl.h + angle, hsl.s, hsl.l, hsl.a),
  ];
}
export function triadic(color) {
  const hsl = rgbToHsl(color);
  return [0, 120, 240].map((off) => hslToRgb(hsl.h + off, hsl.s, hsl.l, hsl.a));
}
export function tetradic(color) {
  const hsl = rgbToHsl(color);
  return [0, 90, 180, 270].map((off) => hslToRgb(hsl.h + off, hsl.s, hsl.l, hsl.a));
}
export function shades(color, count = 5) {
  const hsl = rgbToHsl(color);
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push(hslToRgb(hsl.h, hsl.s, hsl.l * (1 - i / Math.max(1, count)), hsl.a));
  }
  return out;
}
export function tints(color, count = 5) {
  const hsl = rgbToHsl(color);
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push(hslToRgb(hsl.h, hsl.s, hsl.l + (1 - hsl.l) * (i / Math.max(1, count)), hsl.a));
  }
  return out;
}
export function temperatureShift(color, amount) {
  const c = normalizeColor(color);
  const t = clamp(amount, -1, 1);
  return {
    r: clampByte(c.r + t * 30),
    g: clampByte(c.g + t * 8),
    b: clampByte(c.b - t * 30),
    a: c.a,
  };
}
export function kelvinToRgb(kelvin) {
  const temp = clamp(kelvin, 1000, 40000) / 100;
  let r;
  let g;
  let b;
  if (temp <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(temp) - 161.1195681661;
    b = temp <= 19 ? 0 : 138.5177312231 * Math.log(temp - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(temp - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(temp - 60, -0.0755148492);
    b = 255;
  }
  return { r: clampByte(r), g: clampByte(g), b: clampByte(b), a: 255 };
}
export function rgbToLab(color) {
  const c = normalizeColor(color);
  let r = srgbToLinear(c.r);
  let g = srgbToLinear(c.g);
  let b = srgbToLinear(c.b);
  let x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
  let y = r * 0.2126 + g * 0.7152 + b * 0.0722;
  let z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  x = f(x);
  y = f(y);
  z = f(z);
  return { l: 116 * y - 16, a: 500 * (x - y), b: 200 * (y - z), alpha: c.a };
}
export function labDistance(a, b) {
  const la = rgbToLab(a);
  const lb = rgbToLab(b);
  return Math.hypot(la.l - lb.l, la.a - lb.a, la.b - lb.b);
}
export function quantizeColor(color, levels) {
  if (!Number.isInteger(levels) || levels < 2) throw new RangeError("levels >= 2");
  const c = normalizeColor(color);
  const q = (v) => clampByte(Math.round((v / 255) * (levels - 1)) * (255 / (levels - 1)));
  return { r: q(c.r), g: q(c.g), b: q(c.b), a: c.a };
}
export function isGray(color, tolerance = 2) {
  const c = normalizeColor(color);
  return Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b) <= tolerance;
}
export function dominantChannel(color) {
  const c = normalizeColor(color);
  if (c.r >= c.g && c.r >= c.b) return "r";
  if (c.g >= c.b) return "g";
  return "b";
}
