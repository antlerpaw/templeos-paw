import { clamp, lerp } from './geometry.mjs';
import { formatNumber } from './objects.mjs';
export function rgb(r, g, b) {
  return { space: 'DeviceRGB', components: [clamp(r, 0, 1), clamp(g, 0, 1), clamp(b, 0, 1)] };
}
export function gray(g) { return { space: 'DeviceGray', components: [clamp(g, 0, 1)] }; }
export function cmyk(c, m, y, k) {
  return { space: 'DeviceCMYK', components: [c, m, y, k].map((v) => clamp(v, 0, 1)) };
}
export function rgb255(r, g, b) { return rgb(r / 255, g / 255, b / 255); }
export function hexColor(hex) {
  const h = String(hex).replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(h) && !/^[0-9a-fA-F]{3}$/.test(h)) {
    throw new TypeError(`bad hex color ${hex}`);
  }
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return rgb255(
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  );
}
export const NAMED_COLORS = Object.freeze({
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000',
  blue: '#0000ff', yellow: '#ffff00', cyan: '#00ffff', magenta: '#ff00ff',
  orange: '#ffa500', purple: '#800080', pink: '#ffc0cb', brown: '#a52a2a',
  gray: '#808080', grey: '#808080', silver: '#c0c0c0', maroon: '#800000',
  olive: '#808000', lime: '#00ff00', aqua: '#00ffff', teal: '#008080',
  navy: '#000080', fuchsia: '#ff00ff', gold: '#ffd700', coral: '#ff7f50',
  salmon: '#fa8072', khaki: '#f0e68c', lavender: '#e6e6fa', beige: '#f5f5dc',
  ivory: '#fffff0', turquoise: '#40e0d0', violet: '#ee82ee', indigo: '#4b0082',
  crimson: '#dc143c', tomato: '#ff6347', skyblue: '#87ceeb', peach: '#ffdab9',
});
export function parseColor(input) {
  if (!input) throw new TypeError('color required');
  if (typeof input === 'object' && input.space) return input;
  if (Array.isArray(input)) {
    if (input.length === 1) return gray(input[0]);
    if (input.length === 3) return rgb(...input);
    if (input.length === 4) return cmyk(...input);
    throw new TypeError('color array must have 1, 3 or 4 components');
  }
  const s = String(input).trim().toLowerCase();
  if (NAMED_COLORS[s]) return hexColor(NAMED_COLORS[s]);
  if (s.startsWith('#')) return hexColor(s);
  const m = s.match(/^rgb\(([^)]+)\)$/);
  if (m) {
    const parts = m[1].split(',').map((p) => parseFloat(p));
    return parts.some((p) => p > 1) ? rgb255(...parts) : rgb(...parts);
  }
  throw new TypeError(`unrecognized color ${input}`);
}
export function toRgb(color) {
  const c = parseColor(color);
  if (c.space === 'DeviceRGB') return c;
  if (c.space === 'DeviceGray') return rgb(c.components[0], c.components[0], c.components[0]);
  const [cc, m, y, k] = c.components;
  return rgb((1 - cc) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k));
}
export function toGray(color) {
  const { components } = toRgb(color);
  const [r, g, b] = components;
  return gray(0.299 * r + 0.587 * g + 0.114 * b);
}
export function toCmyk(color) {
  const { components } = toRgb(color);
  const [r, g, b] = components;
  const k = 1 - Math.max(r, g, b);
  if (k >= 0.9999) return cmyk(0, 0, 0, 1);
  return cmyk((1 - r - k) / (1 - k), (1 - g - k) / (1 - k), (1 - b - k) / (1 - k), k);
}
export function rgbToHsl(color) {
  const [r, g, b] = toRgb(color).components;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return { h: h * 360, s, l };
}
export function hslToRgb(h, s, l) {
  const hue = (((h % 360) + 360) % 360) / 360;
  if (s === 0) return gray(l);
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t0) => {
    let t = t0;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return rgb(channel(hue + 1 / 3), channel(hue), channel(hue - 1 / 3));
}
export function lighten(color, amount) {
  const { h, s, l } = rgbToHsl(color);
  return hslToRgb(h, s, clamp(l + amount, 0, 1));
}
export function darken(color, amount) { return lighten(color, -amount); }
export function mixColors(a, b, t) {
  const ca = toRgb(a).components;
  const cb = toRgb(b).components;
  return rgb(lerp(ca[0], cb[0], t), lerp(ca[1], cb[1], t), lerp(ca[2], cb[2], t));
}
export function luminance(color) {
  const [r, g, b] = toRgb(color).components.map((v) =>
    v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrastRatio(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}
export function colorToHex(color) {
  const [r, g, b] = toRgb(color).components;
  const part = (v) => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0');
  return '#' + part(r) + part(g) + part(b);
}
export function fillOperator(color) {
  const c = parseColor(color);
  const nums = c.components.map(formatNumber).join(' ');
  if (c.space === 'DeviceGray') return `${nums} g`;
  if (c.space === 'DeviceRGB') return `${nums} rg`;
  return `${nums} k`;
}
export function strokeOperator(color) {
  const c = parseColor(color);
  const nums = c.components.map(formatNumber).join(' ');
  if (c.space === 'DeviceGray') return `${nums} G`;
  if (c.space === 'DeviceRGB') return `${nums} RG`;
  return `${nums} K`;
}
export function colorArray(color) { return [...toRgb(color).components]; }
export function gradientStops(colors, steps) {
  if (colors.length < 2) throw new RangeError('gradient needs at least 2 colors');
  const out = [];
  for (let i = 0; i < steps; i++) {
    const t = steps === 1 ? 0 : i / (steps - 1);
    const scaled = t * (colors.length - 1);
    const idx = Math.min(colors.length - 2, Math.floor(scaled));
    out.push(mixColors(colors[idx], colors[idx + 1], scaled - idx));
  }
  return out;
}
