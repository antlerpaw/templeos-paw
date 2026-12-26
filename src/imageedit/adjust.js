import { RGBAImage, clamp, clampByte } from "./image.js";
import {
  TEMPLEOS_PALETTE, rgbToHsl, hslToRgb, rgbToHsv, hsvToRgb,
  luminance, nearestPaletteColor, quantizeColor, temperatureShift,
} from "./color.js";

export function applyLut(image, lutR, lutG = lutR, lutB = lutR, lutA = null) {
  const out = new RGBAImage(image.width, image.height);
  for (let i = 0; i < image.data.length; i += 4) {
    out.data[i] = lutR[image.data[i]];
    out.data[i + 1] = lutG[image.data[i + 1]];
    out.data[i + 2] = lutB[image.data[i + 2]];
    out.data[i + 3] = lutA ? lutA[image.data[i + 3]] : image.data[i + 3];
  }
  return out;
}
export function buildLut(fn) {
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) lut[i] = clampByte(fn(i));
  return lut;
}
export function invert(image) {
  return applyLut(image, buildLut((v) => 255 - v));
}
export function invertAlpha(image) {
  const out = image.clone();
  for (let i = 3; i < out.data.length; i += 4) out.data[i] = 255 - out.data[i];
  return out;
}
export function grayscale(image, method = "luminance") {
  const out = new RGBAImage(image.width, image.height);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const p = image.getPixel(x, y);
      let v;
      if (method === "average") v = (p.r + p.g + p.b) / 3;
      else if (method === "lightness") v = (Math.max(p.r, p.g, p.b) + Math.min(p.r, p.g, p.b)) / 2;
      else if (method === "red") v = p.r;
      else if (method === "green") v = p.g;
      else if (method === "blue") v = p.b;
      else if (method === "desaturate") {
        const hsl = rgbToHsl(p);
        const c = hslToRgb(hsl.h, 0, hsl.l, p.a);
        out.setPixel(x, y, c);
        continue;
      } else v = luminance(p);
      out.setPixel(x, y, { r: v, g: v, b: v, a: p.a });
    }
  }
  return out;
}
export function sepia(image, intensity = 1) {
  const k = clamp(intensity, 0, 1);
  const out = new RGBAImage(image.width, image.height);
  for (let i = 0; i < image.data.length; i += 4) {
    const r = image.data[i], g = image.data[i + 1], b = image.data[i + 2];
    const sr = clampByte(0.393 * r + 0.769 * g + 0.189 * b);
    const sg = clampByte(0.349 * r + 0.686 * g + 0.168 * b);
    const sb = clampByte(0.272 * r + 0.534 * g + 0.131 * b);
    out.data[i] = clampByte(r + (sr - r) * k);
    out.data[i + 1] = clampByte(g + (sg - g) * k);
    out.data[i + 2] = clampByte(b + (sb - b) * k);
    out.data[i + 3] = image.data[i + 3];
  }
  return out;
}
export function brightnessContrast(image, brightness = 0, contrast = 0) {
  const b = clamp(brightness, -255, 255);
  const c = clamp(contrast, -1, 1);
  const factor = c < 0 ? 1 + c : 1 / (1 - c || 1e-9);
  const lut = buildLut((v) => (v - 128) * (c === 0 ? 1 : factor) + 128 + b);
  return applyLut(image, lut);
}
export function gammaCorrect(image, gamma = 1) {
  if (!(gamma > 0)) throw new RangeError("gamma > 0");
  const lut = buildLut((v) => 255 * Math.pow(v / 255, gamma));
  return applyLut(image, lut);
}
export function exposure(image, stops = 0) {
  const factor = Math.pow(2, stops);
  const lut = buildLut((v) => v * factor);
  return applyLut(image, lut);
}
export function threshold(image, level = 128, invertResult = false) {
  const out = new RGBAImage(image.width, image.height);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const p = image.getPixel(x, y);
      let v = luminance(p) >= level ? 255 : 0;
      if (invertResult) v = 255 - v;
      out.setPixel(x, y, { r: v, g: v, b: v, a: p.a });
    }
  }
  return out;
}
export function posterize(image, levels = 4) {
  const out = image.clone();
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      out.setPixel(x, y, quantizeColor(image.getPixel(x, y), levels));
    }
  }
  return out;
}
export function solarize(image, thresholdLevel = 128) {
  const lut = buildLut((v) => (v < thresholdLevel ? v : 255 - v));
  return applyLut(image, lut);
}
export function adjustHsl(image, hueShift = 0, saturationScale = 1, lightnessShift = 0) {
  const out = new RGBAImage(image.width, image.height);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const p = image.getPixel(x, y);
      const hsl = rgbToHsl(p);
      out.setPixel(x, y, hslToRgb(
        hsl.h + hueShift,
        clamp(hsl.s * saturationScale, 0, 1),
        clamp(hsl.l + lightnessShift, 0, 1),
        p.a,
      ));
    }
  }
  return out;
}
export function adjustHsv(image, hueShift = 0, saturationScale = 1, valueScale = 1) {
  const out = new RGBAImage(image.width, image.height);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const p = image.getPixel(x, y);
      const hsv = rgbToHsv(p);
      out.setPixel(x, y, hsvToRgb(
        hsv.h + hueShift,
        clamp(hsv.s * saturationScale, 0, 1),
        clamp(hsv.v * valueScale, 0, 1),
        p.a,
      ));
    }
  }
  return out;
}
export function hueRotate(image, degrees) { return adjustHsl(image, degrees, 1, 0); }
export function saturate(image, scale) { return adjustHsl(image, 0, scale, 0); }
export function vibrance(image, amount = 0) {
  const out = new RGBAImage(image.width, image.height);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const p = image.getPixel(x, y);
      const hsl = rgbToHsl(p);
      const boost = amount * (1 - hsl.s);
      out.setPixel(x, y, hslToRgb(hsl.h, clamp(hsl.s + boost, 0, 1), hsl.l, p.a));
    }
  }
  return out;
}
export function levels(image, options = {}) {
  const inBlack = clamp(options.inputBlack ?? 0, 0, 254);
  const inWhite = clamp(options.inputWhite ?? 255, inBlack + 1, 255);
  const gamma = options.gamma ?? 1;
  const outBlack = clamp(options.outputBlack ?? 0, 0, 255);
  const outWhite = clamp(options.outputWhite ?? 255, 0, 255);
  if (!(gamma > 0)) throw new RangeError("gamma > 0");
  const makeLut = (overrides = {}) => {
    const ib = overrides.inputBlack ?? inBlack;
    const iw = overrides.inputWhite ?? inWhite;
    const gm = overrides.gamma ?? gamma;
    const ob = overrides.outputBlack ?? outBlack;
    const ow = overrides.outputWhite ?? outWhite;
    return buildLut((v) => {
      const normalized = clamp((v - ib) / Math.max(1, iw - ib), 0, 1);
      const corrected = Math.pow(normalized, 1 / gm);
      return ob + corrected * (ow - ob);
    });
  };
  const channels = options.channels ?? {};
  return applyLut(
    image,
    channels.r ? makeLut(channels.r) : makeLut(),
    channels.g ? makeLut(channels.g) : makeLut(),
    channels.b ? makeLut(channels.b) : makeLut(),
  );
}
export function curveLut(points) {
  if (!Array.isArray(points) || points.length < 2) throw new RangeError("curve needs >=2 points");
  const sorted = [...points].sort((a, b) => a[0] - b[0]);
  for (const [x, y] of sorted) {
    if (x < 0 || x > 255 || y < 0 || y > 255) throw new RangeError("curve points in 0..255");
  }
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) {
    if (v <= sorted[0][0]) { lut[v] = sorted[0][1]; continue; }
    if (v >= sorted[sorted.length - 1][0]) { lut[v] = sorted[sorted.length - 1][1]; continue; }
    for (let i = 0; i < sorted.length - 1; i++) {
      const [x0, y0] = sorted[i];
      const [x1, y1] = sorted[i + 1];
      if (v >= x0 && v <= x1) {
        const t = x1 === x0 ? 0 : (v - x0) / (x1 - x0);
        const smooth = t * t * (3 - 2 * t);
        lut[v] = clampByte(y0 + (y1 - y0) * smooth);
        break;
      }
    }
  }
  return lut;
}
export function curves(image, points, channelPoints = {}) {
  const base = curveLut(points);
  return applyLut(
    image,
    channelPoints.r ? curveLut(channelPoints.r) : base,
    channelPoints.g ? curveLut(channelPoints.g) : base,
    channelPoints.b ? curveLut(channelPoints.b) : base,
  );
}
export function channelMixer(image, matrix) {
  if (!Array.isArray(matrix) || matrix.length !== 3) throw new RangeError("matrix 3x3 required");
  const out = new RGBAImage(image.width, image.height);
  for (let i = 0; i < image.data.length; i += 4) {
    const r = image.data[i], g = image.data[i + 1], b = image.data[i + 2];
    out.data[i] = clampByte(matrix[0][0] * r + matrix[0][1] * g + matrix[0][2] * b);
    out.data[i + 1] = clampByte(matrix[1][0] * r + matrix[1][1] * g + matrix[1][2] * b);
    out.data[i + 2] = clampByte(matrix[2][0] * r + matrix[2][1] * g + matrix[2][2] * b);
    out.data[i + 3] = image.data[i + 3];
  }
  return out;
}
export function colorBalance(image, shadows = [0, 0, 0], midtones = [0, 0, 0], highlights = [0, 0, 0]) {
  const out = image.clone();
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const p = image.getPixel(x, y);
      const lum = luminance(p) / 255;
      const shadowW = Math.max(0, 1 - lum * 2);
      const highlightW = Math.max(0, lum * 2 - 1);
      const midW = 1 - shadowW - highlightW;
      const shift = (idx) =>
        shadows[idx] * shadowW + midtones[idx] * midW + highlights[idx] * highlightW;
      out.setPixel(x, y, {
        r: p.r + shift(0), g: p.g + shift(1), b: p.b + shift(2), a: p.a,
      });
    }
  }
  return out;
}
export function whiteBalance(image, temperatureAmount = 0, tintAmount = 0) {
  const out = image.clone();
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const shifted = temperatureShift(image.getPixel(x, y), temperatureAmount);
      shifted.g = clampByte(shifted.g + tintAmount * 20);
      out.setPixel(x, y, shifted);
    }
  }
  return out;
}
export function tint(image, color, amount = 0.5) {
  const gray = grayscale(image);
  const out = new RGBAImage(image.width, image.height);
  const target = { r: color.r ?? color[0] ?? 255, g: color.g ?? color[1] ?? 255, b: color.b ?? color[2] ?? 255 };
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const p = image.getPixel(x, y);
      const lum = gray.getPixel(x, y).r / 255;
      const tinted = { r: target.r * lum, g: target.g * lum, b: target.b * lum };
      out.setPixel(x, y, {
        r: p.r + (tinted.r - p.r) * amount,
        g: p.g + (tinted.g - p.g) * amount,
        b: p.b + (tinted.b - p.b) * amount,
        a: p.a,
      });
    }
  }
  return out;
}
export function duotone(image, dark, light) {
  const out = new RGBAImage(image.width, image.height);
  const d = { r: dark.r ?? dark[0], g: dark.g ?? dark[1], b: dark.b ?? dark[2] };
  const l = { r: light.r ?? light[0], g: light.g ?? light[1], b: light.b ?? light[2] };
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const p = image.getPixel(x, y);
      const t = luminance(p) / 255;
      out.setPixel(x, y, {
        r: d.r + (l.r - d.r) * t,
        g: d.g + (l.g - d.g) * t,
        b: d.b + (l.b - d.b) * t,
        a: p.a,
      });
    }
  }
  return out;
}
export function paletteQuantize(image, palette = TEMPLEOS_PALETTE) {
  const out = new RGBAImage(image.width, image.height);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      out.setPixel(x, y, nearestPaletteColor(image.getPixel(x, y), palette).color);
    }
  }
  return out;
}
export function templeOSQuantize(image) {
  return paletteQuantize(image, TEMPLEOS_PALETTE);
}
const BAYER4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];
const BAYER8 = [
  [0, 32, 8, 40, 2, 34, 10, 42],
  [48, 16, 56, 24, 50, 18, 58, 26],
  [12, 44, 4, 36, 14, 46, 6, 38],
  [60, 28, 52, 20, 62, 30, 54, 22],
  [3, 35, 11, 43, 1, 33, 9, 41],
  [51, 19, 59, 27, 49, 17, 57, 25],
  [15, 47, 7, 39, 13, 45, 5, 37],
  [63, 31, 55, 23, 61, 29, 53, 21],
];
export function orderedDither(image, palette = TEMPLEOS_PALETTE, matrixSize = 4, strength = 32) {
  const matrix = matrixSize === 8 ? BAYER8 : BAYER4;
  const n = matrix.length;
  const maxVal = n * n - 1;
  const out = new RGBAImage(image.width, image.height);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const p = image.getPixel(x, y);
      const offset = (matrix[y % n][x % n] / maxVal - 0.5) * strength;
      const shifted = {
        r: clampByte(p.r + offset),
        g: clampByte(p.g + offset),
        b: clampByte(p.b + offset),
        a: p.a,
      };
      out.setPixel(x, y, nearestPaletteColor(shifted, palette).color);
    }
  }
  return out;
}
export function floydSteinbergDither(image, palette = TEMPLEOS_PALETTE) {
  const work = new Float32Array(image.width * image.height * 3);
  for (let p = 0; p < image.pixelCount; p++) {
    work[p * 3] = image.data[p * 4];
    work[p * 3 + 1] = image.data[p * 4 + 1];
    work[p * 3 + 2] = image.data[p * 4 + 2];
  }
  const out = new RGBAImage(image.width, image.height);
  const spread = (x, y, er, eg, eb, factor) => {
    if (x < 0 || y < 0 || x >= image.width || y >= image.height) return;
    const idx = (y * image.width + x) * 3;
    work[idx] += er * factor;
    work[idx + 1] += eg * factor;
    work[idx + 2] += eb * factor;
  };
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const idx = (y * image.width + x) * 3;
      const old = { r: clampByte(work[idx]), g: clampByte(work[idx + 1]), b: clampByte(work[idx + 2]), a: image.getPixel(x, y).a };
      const nearest = nearestPaletteColor(old, palette).color;
      out.setPixel(x, y, nearest);
      const er = old.r - nearest.r;
      const eg = old.g - nearest.g;
      const eb = old.b - nearest.b;
      spread(x + 1, y, er, eg, eb, 7 / 16);
      spread(x - 1, y + 1, er, eg, eb, 3 / 16);
      spread(x, y + 1, er, eg, eb, 5 / 16);
      spread(x + 1, y + 1, er, eg, eb, 1 / 16);
    }
  }
  return out;
}
export function atkinsonDither(image, palette = TEMPLEOS_PALETTE) {
  const work = new Float32Array(image.width * image.height * 3);
  for (let p = 0; p < image.pixelCount; p++) {
    work[p * 3] = image.data[p * 4];
    work[p * 3 + 1] = image.data[p * 4 + 1];
    work[p * 3 + 2] = image.data[p * 4 + 2];
  }
  const out = new RGBAImage(image.width, image.height);
  const offsets = [[1, 0], [2, 0], [-1, 1], [0, 1], [1, 1], [0, 2]];
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const idx = (y * image.width + x) * 3;
      const old = { r: clampByte(work[idx]), g: clampByte(work[idx + 1]), b: clampByte(work[idx + 2]), a: image.getPixel(x, y).a };
      const nearest = nearestPaletteColor(old, palette).color;
      out.setPixel(x, y, nearest);
      const er = (old.r - nearest.r) / 8;
      const eg = (old.g - nearest.g) / 8;
      const eb = (old.b - nearest.b) / 8;
      for (const [dx, dy] of offsets) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= image.width || ny >= image.height) continue;
        const ni = (ny * image.width + nx) * 3;
        work[ni] += er; work[ni + 1] += eg; work[ni + 2] += eb;
      }
    }
  }
  return out;
}
export function dither(image, method = "floyd-steinberg", palette = TEMPLEOS_PALETTE) {
  if (method === "ordered" || method === "bayer") return orderedDither(image, palette);
  if (method === "atkinson") return atkinsonDither(image, palette);
  if (method === "none") return paletteQuantize(image, palette);
  return floydSteinbergDither(image, palette);
}
export function noise(image, amount = 20, seed = 1, monochrome = false) {
  let state = seed >>> 0 || 1;
  const rand = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
  const out = image.clone();
  for (let i = 0; i < out.data.length; i += 4) {
    if (monochrome) {
      const n = (rand() - 0.5) * 2 * amount;
      out.data[i] = clampByte(out.data[i] + n);
      out.data[i + 1] = clampByte(out.data[i + 1] + n);
      out.data[i + 2] = clampByte(out.data[i + 2] + n);
    } else {
      out.data[i] = clampByte(out.data[i] + (rand() - 0.5) * 2 * amount);
      out.data[i + 1] = clampByte(out.data[i + 1] + (rand() - 0.5) * 2 * amount);
      out.data[i + 2] = clampByte(out.data[i + 2] + (rand() - 0.5) * 2 * amount);
    }
  }
  return out;
}
export function vignette(image, strength = 0.5, radius = 0.75) {
  const out = image.clone();
  const cx = image.width / 2;
  const cy = image.height / 2;
  const maxDist = Math.hypot(cx, cy);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const dist = Math.hypot(x - cx, y - cy) / maxDist;
      const factor = 1 - strength * Math.max(0, dist - radius) / Math.max(0.01, 1 - radius);
      const p = image.getPixel(x, y);
      out.setPixel(x, y, { r: p.r * factor, g: p.g * factor, b: p.b * factor, a: p.a });
    }
  }
  return out;
}
export function chromaticAberration(image, offset = 2) {
  const out = new RGBAImage(image.width, image.height);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      out.setPixel(x, y, {
        r: image.getPixelClamped(x + offset, y).r,
        g: image.getPixel(x, y).g,
        b: image.getPixelClamped(x - offset, y).b,
        a: image.getPixel(x, y).a,
      });
    }
  }
  return out;
}
export const FILTERS = Object.freeze({
  invert: (img) => invert(img),
  grayscale: (img) => grayscale(img),
  sepia: (img) => sepia(img),
  posterize: (img) => posterize(img, 4),
  templeos: (img) => templeOSQuantize(img),
  dither: (img) => dither(img),
  solarize: (img) => solarize(img),
  threshold: (img) => threshold(img),
});
export function applyFilter(image, name, ...args) {
  const fn = FILTERS[name];
  if (!fn) throw new RangeError(`unknown filter ${name}`);
  return fn(image, ...args);
}
