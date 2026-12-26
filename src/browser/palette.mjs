// TempleOS / CGA 16-colour palette and colour math.
// Colour indices 0..15 are the only values a framebuffer ever stores;
// everything in this module converts between indices, RGB triples and
// CSS strings, and provides the small colour algebra the shell needs
// (nearest-colour quantisation, dithering thresholds, ramps).

export const COLOR = Object.freeze({
  BLACK: 0,
  BLUE: 1,
  GREEN: 2,
  CYAN: 3,
  RED: 4,
  MAGENTA: 5,
  BROWN: 6,
  LIGHT_GRAY: 7,
  DARK_GRAY: 8,
  LIGHT_BLUE: 9,
  LIGHT_GREEN: 10,
  LIGHT_CYAN: 11,
  LIGHT_RED: 12,
  LIGHT_MAGENTA: 13,
  YELLOW: 14,
  WHITE: 15,
});

export const COLOR_NAMES = Object.freeze([
  'black', 'blue', 'green', 'cyan',
  'red', 'magenta', 'brown', 'lightGray',
  'darkGray', 'lightBlue', 'lightGreen', 'lightCyan',
  'lightRed', 'lightMagenta', 'yellow', 'white',
]);

// The classic IBM CGA palette as TempleOS programs it into the VGA DAC.
// Brown (6) is the special case: dark yellow would be (170,85,0) in a
// naive intensity scheme, CGA hardware renders it as (170,85,0) too,
// but every emulator table lists it explicitly, so we do the same.
export const PALETTE_RGB = Object.freeze([
  Object.freeze([0, 0, 0]),
  Object.freeze([0, 0, 170]),
  Object.freeze([0, 170, 0]),
  Object.freeze([0, 170, 170]),
  Object.freeze([170, 0, 0]),
  Object.freeze([170, 0, 170]),
  Object.freeze([170, 85, 0]),
  Object.freeze([170, 170, 170]),
  Object.freeze([85, 85, 85]),
  Object.freeze([85, 85, 255]),
  Object.freeze([85, 255, 85]),
  Object.freeze([85, 255, 255]),
  Object.freeze([255, 85, 85]),
  Object.freeze([255, 85, 255]),
  Object.freeze([255, 255, 85]),
  Object.freeze([255, 255, 255]),
]);

export function assertColorIndex(index, what = 'color') {
  if (!Number.isInteger(index) || index < 0 || index > 15) {
    throw new RangeError(`${what} must be an integer 0..15, got ${index}`);
  }
  return index;
}

export function isColorIndex(value) {
  return Number.isInteger(value) && value >= 0 && value <= 15;
}

export function wrapColor(index) {
  const n = Math.trunc(Number(index)) || 0;
  return ((n % 16) + 16) % 16;
}

export function colorRgb(index) {
  assertColorIndex(index);
  const [r, g, b] = PALETTE_RGB[index];
  return { r, g, b };
}

export function colorCss(index) {
  const { r, g, b } = colorRgb(index);
  return `rgb(${r},${g},${b})`;
}

export function colorHex(index) {
  const { r, g, b } = colorRgb(index);
  const part = (v) => v.toString(16).padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`;
}

export function colorName(index) {
  assertColorIndex(index);
  return COLOR_NAMES[index];
}

export function colorByName(name) {
  if (typeof name !== 'string') return -1;
  const wanted = name.trim().toLowerCase().replace(/[\s_-]+/g, '');
  for (let i = 0; i < COLOR_NAMES.length; i += 1) {
    if (COLOR_NAMES[i].toLowerCase() === wanted) return i;
  }
  const aliases = {
    grey: 7, lightgrey: 7, darkgrey: 8, gray: 7,
    pink: 13, orange: 6, purple: 5, teal: 3, lime: 10,
  };
  return Object.prototype.hasOwnProperty.call(aliases, wanted)
    ? aliases[wanted]
    : -1;
}

export function brighten(index) {
  assertColorIndex(index);
  if (index === COLOR.BROWN) return COLOR.YELLOW;
  if (index === COLOR.LIGHT_GRAY) return COLOR.WHITE;
  return index < 8 ? index + 8 : index;
}

export function darken(index) {
  assertColorIndex(index);
  if (index === COLOR.YELLOW) return COLOR.BROWN;
  if (index === COLOR.WHITE) return COLOR.LIGHT_GRAY;
  return index >= 8 ? index - 8 : index;
}

export function complement(index) {
  assertColorIndex(index);
  const table = [15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0];
  return table[index];
}

export function luminance(index) {
  const { r, g, b } = colorRgb(index);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

export function bestTextOn(background) {
  return luminance(background) > 0.55 ? COLOR.BLACK : COLOR.WHITE;
}

export function rgbDistanceSquared(a, b) {
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  // Weighted "redmean" approximation: cheap and much closer to human
  // perception than plain Euclidean distance in RGB space.
  const meanRed = (a.r + b.r) / 2;
  const redWeight = 2 + meanRed / 256;
  const blueWeight = 2 + (255 - meanRed) / 256;
  return redWeight * dr * dr + 4 * dg * dg + blueWeight * db * db;
}

export function nearestColor(r, g, b) {
  const target = {
    r: clampByte(r),
    g: clampByte(g),
    b: clampByte(b),
  };
  let best = 0;
  let bestDistance = Infinity;
  for (let i = 0; i < 16; i += 1) {
    const [pr, pg, pb] = PALETTE_RGB[i];
    const d = rgbDistanceSquared(target, { r: pr, g: pg, b: pb });
    if (d < bestDistance) {
      bestDistance = d;
      best = i;
    }
  }
  return best;
}

export function clampByte(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 0;
  if (n < 0) return 0;
  if (n > 255) return 255;
  return n;
}

export function parseHexColor(text) {
  if (typeof text !== 'string') return null;
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim());
  if (!match) return null;
  let hex = match[1];
  if (hex.length === 3) {
    hex = hex.split('').map((c) => c + c).join('');
  }
  return {
    r: parseInt(hex.slice(0, 2), 16),
    g: parseInt(hex.slice(2, 4), 16),
    b: parseInt(hex.slice(4, 6), 16),
  };
}

export function quantizeHex(text) {
  const rgb = parseHexColor(text);
  if (!rgb) return -1;
  return nearestColor(rgb.r, rgb.g, rgb.b);
}

// Ordered Bayer matrices used by the framebuffer dither fills. Values
// are thresholds in 0..1; a pixel takes the "on" colour when the
// requested density exceeds the threshold at its matrix position.
export const BAYER_2 = Object.freeze([
  Object.freeze([0 / 4, 2 / 4]),
  Object.freeze([3 / 4, 1 / 4]),
]);

export const BAYER_4 = Object.freeze([
  Object.freeze([0, 8, 2, 10].map((v) => v / 16)),
  Object.freeze([12, 4, 14, 6].map((v) => v / 16)),
  Object.freeze([3, 11, 1, 9].map((v) => v / 16)),
  Object.freeze([15, 7, 13, 5].map((v) => v / 16)),
]);

export const BAYER_8 = Object.freeze(buildBayer8());

function buildBayer8() {
  const base = [
    [0, 32, 8, 40, 2, 34, 10, 42],
    [48, 16, 56, 24, 50, 18, 58, 26],
    [12, 44, 4, 36, 14, 46, 6, 38],
    [60, 28, 52, 20, 62, 30, 54, 22],
    [3, 35, 11, 43, 1, 33, 9, 41],
    [51, 19, 59, 27, 49, 17, 57, 25],
    [15, 47, 7, 39, 13, 45, 5, 37],
    [63, 31, 55, 23, 61, 29, 53, 21],
  ];
  return base.map((row) => Object.freeze(row.map((v) => v / 64)));
}

export function bayerThreshold(x, y, size = 4) {
  const matrix = size === 2 ? BAYER_2 : size === 8 ? BAYER_8 : BAYER_4;
  const n = matrix.length;
  const row = matrix[((y % n) + n) % n];
  return row[((x % n) + n) % n];
}

// A gradient ramp between two palette colours, quantised to indices.
// Intermediate stops are chosen by nearest-colour matching along the
// RGB interpolation, which produces the chunky banding a real 16
// colour display would show instead of pretending to be truecolour.
export function colorRamp(fromIndex, toIndex, steps) {
  assertColorIndex(fromIndex, 'from');
  assertColorIndex(toIndex, 'to');
  const count = Math.max(2, Math.trunc(steps) || 2);
  const a = colorRgb(fromIndex);
  const b = colorRgb(toIndex);
  const ramp = [];
  for (let i = 0; i < count; i += 1) {
    const t = i / (count - 1);
    ramp.push(nearestColor(
      a.r + (b.r - a.r) * t,
      a.g + (b.g - a.g) * t,
      a.b + (b.b - a.b) * t,
    ));
  }
  ramp[0] = fromIndex;
  ramp[count - 1] = toIndex;
  return ramp;
}

export function mixColors(aIndex, bIndex, t) {
  const a = colorRgb(aIndex);
  const b = colorRgb(bIndex);
  const k = Math.min(1, Math.max(0, Number(t) || 0));
  return nearestColor(
    a.r + (b.r - a.r) * k,
    a.g + (b.g - a.g) * k,
    a.b + (b.b - a.b) * k,
  );
}

// Precomputed RGBA lookup table: index -> 4 bytes. The canvas adapter
// walks the framebuffer once per frame and copies from this table,
// which keeps the hot loop free of palette array destructuring.
export function buildRgbaLut(alpha = 255) {
  const lut = new Uint8ClampedArray(16 * 4);
  for (let i = 0; i < 16; i += 1) {
    const [r, g, b] = PALETTE_RGB[i];
    lut[i * 4] = r;
    lut[i * 4 + 1] = g;
    lut[i * 4 + 2] = b;
    lut[i * 4 + 3] = clampByte(alpha);
  }
  return lut;
}

export function paletteAsCssVariables(prefix = '--cga') {
  const lines = [];
  for (let i = 0; i < 16; i += 1) {
    lines.push(`${prefix}-${COLOR_NAMES[i]}: ${colorHex(i)};`);
  }
  return lines.join('\n');
}

export function isBright(index) {
  assertColorIndex(index);
  return index >= 8;
}

export function isDark(index) {
  assertColorIndex(index);
  return luminance(index) < 0.35;
}

export function contrastRatio(aIndex, bIndex) {
  const la = luminance(aIndex);
  const lb = luminance(bIndex);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

export function readablePair(background) {
  let best = COLOR.WHITE;
  let bestRatio = -1;
  for (let i = 0; i < 16; i += 1) {
    if (i === background) continue;
    const ratio = contrastRatio(background, i);
    if (ratio > bestRatio) {
      bestRatio = ratio;
      best = i;
    }
  }
  return best;
}
