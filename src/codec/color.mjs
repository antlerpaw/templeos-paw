// Colour conversion: RGB <-> YCbCr (BT.601 / BT.709, limited and full range),
// YCoCg as an alternative reversible-ish transform, and chroma subsampling
// 4:4:4 / 4:2:2 / 4:2:0 / 4:0:0 with matching upsampling.

import {
  assertPlane,
  clampSample,
  createPlane,
  sampleBilinear,
  sampleClamped,
} from './planes.mjs';

export const COLOR_STANDARDS = {
  bt601: { kr: 0.299, kb: 0.114 },
  bt709: { kr: 0.2126, kb: 0.0722 },
  bt2020: { kr: 0.2627, kb: 0.0593 },
};

export const SUBSAMPLING_MODES = ['444', '422', '420', '400'];

function resolveStandard(standard) {
  const resolved = COLOR_STANDARDS[standard];
  if (!resolved) {
    throw new RangeError(`unknown colour standard: ${standard}`);
  }
  return resolved;
}

export function rgbToYcbcrPixel(r, g, b, options = {}) {
  const { kr, kb } = resolveStandard(options.standard ?? 'bt601');
  const kg = 1 - kr - kb;
  const fullRange = options.fullRange ?? true;
  const y = kr * r + kg * g + kb * b;
  const cb = (b - y) / (2 * (1 - kb));
  const cr = (r - y) / (2 * (1 - kr));
  if (fullRange) {
    return [y, cb + 128, cr + 128];
  }
  return [
    16 + (219 / 255) * y,
    128 + (224 / 255) * cb,
    128 + (224 / 255) * cr,
  ];
}

export function ycbcrToRgbPixel(y, cb, cr, options = {}) {
  const { kr, kb } = resolveStandard(options.standard ?? 'bt601');
  const kg = 1 - kr - kb;
  const fullRange = options.fullRange ?? true;
  let yy = y;
  let cbb = cb;
  let crr = cr;
  if (!fullRange) {
    yy = (y - 16) * (255 / 219);
    cbb = 128 + (cb - 128) * (255 / 224);
    crr = 128 + (cr - 128) * (255 / 224);
  }
  const cbNorm = (cbb - 128) / 255;
  const crNorm = (crr - 128) / 255;
  const r = yy + 2 * (1 - kr) * crNorm * 255;
  const b = yy + 2 * (1 - kb) * cbNorm * 255;
  const g = (yy - kr * r - kb * b) / kg;
  return [clampSample(r), clampSample(g), clampSample(b)];
}

export function rgbToYcocgPixel(r, g, b) {
  const co = r - b;
  const tmp = b + co / 2;
  const cg = g - tmp;
  const y = tmp + cg / 2;
  return [y, co / 2 + 128, cg / 2 + 128];
}

export function ycocgToRgbPixel(y, co, cg) {
  const coScaled = (co - 128) * 2;
  const cgScaled = (cg - 128) * 2;
  const tmp = y - cgScaled / 2;
  const g = cgScaled + tmp;
  const b = tmp - coScaled / 2;
  const r = b + coScaled;
  return [clampSample(r), clampSample(g), clampSample(b)];
}

export function srgbToLinear(value) {
  const normalized = value / 255;
  if (normalized <= 0.04045) {
    return normalized / 12.92;
  }
  return ((normalized + 0.055) / 1.055) ** 2.4;
}

export function linearToSrgb(value) {
  const clamped = Math.min(1, Math.max(0, value));
  if (clamped <= 0.0031308) {
    return clamped * 12.92 * 255;
  }
  return (1.055 * clamped ** (1 / 2.4) - 0.055) * 255;
}

export function rgbaToPlanes444(rgba, width, height, options = {}) {
  if (rgba.length < width * height * 4) {
    throw new RangeError(`RGBA buffer too small: ${rgba.length} < ${width * height * 4}`);
  }
  const yPlane = createPlane(width, height, 0, Float64Array);
  const cbPlane = createPlane(width, height, 0, Float64Array);
  const crPlane = createPlane(width, height, 0, Float64Array);
  const alphaPlane = createPlane(width, height, 255, Uint8ClampedArray);
  const useYcocg = options.transform === 'ycocg';
  for (let i = 0; i < width * height; i += 1) {
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    const converted = useYcocg
      ? rgbToYcocgPixel(r, g, b)
      : rgbToYcbcrPixel(r, g, b, options);
    yPlane.data[i] = converted[0];
    cbPlane.data[i] = converted[1];
    crPlane.data[i] = converted[2];
    alphaPlane.data[i] = rgba[i * 4 + 3];
  }
  return { y: yPlane, cb: cbPlane, cr: crPlane, alpha: alphaPlane };
}

export function rgbToPlanes444(rgb, width, height, options = {}) {
  if (rgb.length < width * height * 3) {
    throw new RangeError(`RGB buffer too small: ${rgb.length} < ${width * height * 3}`);
  }
  const yPlane = createPlane(width, height, 0, Float64Array);
  const cbPlane = createPlane(width, height, 0, Float64Array);
  const crPlane = createPlane(width, height, 0, Float64Array);
  for (let i = 0; i < width * height; i += 1) {
    const converted = rgbToYcbcrPixel(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2], options);
    yPlane.data[i] = converted[0];
    cbPlane.data[i] = converted[1];
    crPlane.data[i] = converted[2];
  }
  return { y: yPlane, cb: cbPlane, cr: crPlane };
}

export function subsampleChroma420(plane, filter = 'box') {
  assertPlane(plane);
  const width = Math.ceil(plane.width / 2);
  const height = Math.ceil(plane.height / 2);
  const out = createPlane(width, height, 0, Float64Array);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const sx = x * 2;
      const sy = y * 2;
      if (filter === 'nearest') {
        out.data[y * width + x] = sampleClamped(plane, sx, sy);
      } else if (filter === 'triangle') {
        let sum = 0;
        let weightSum = 0;
        for (let dy = -1; dy <= 2; dy += 1) {
          const wy = dy === 0 || dy === 1 ? 2 : 1;
          for (let dx = -1; dx <= 2; dx += 1) {
            const wx = dx === 0 || dx === 1 ? 2 : 1;
            const weight = wx * wy;
            sum += sampleClamped(plane, sx + dx, sy + dy) * weight;
            weightSum += weight;
          }
        }
        out.data[y * width + x] = sum / weightSum;
      } else if (filter === 'mpeg2') {
        const top = (sampleClamped(plane, sx, sy) + sampleClamped(plane, sx + 1, sy)) / 2;
        const bottom = (sampleClamped(plane, sx, sy + 1) + sampleClamped(plane, sx + 1, sy + 1)) / 2;
        out.data[y * width + x] = (top * 3 + bottom) / 4;
      } else {
        const sum = sampleClamped(plane, sx, sy) + sampleClamped(plane, sx + 1, sy)
          + sampleClamped(plane, sx, sy + 1) + sampleClamped(plane, sx + 1, sy + 1);
        out.data[y * width + x] = sum / 4;
      }
    }
  }
  return out;
}

export function subsampleChroma422(plane, filter = 'box') {
  assertPlane(plane);
  const width = Math.ceil(plane.width / 2);
  const out = createPlane(width, plane.height, 0, Float64Array);
  for (let y = 0; y < plane.height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (filter === 'nearest') {
        out.data[y * width + x] = sampleClamped(plane, x * 2, y);
      } else if (filter === 'triangle') {
        const sum = sampleClamped(plane, x * 2 - 1, y)
          + sampleClamped(plane, x * 2, y) * 2
          + sampleClamped(plane, x * 2 + 1, y) * 2
          + sampleClamped(plane, x * 2 + 2, y);
        out.data[y * width + x] = sum / 6;
      } else {
        out.data[y * width + x] = (sampleClamped(plane, x * 2, y)
          + sampleClamped(plane, x * 2 + 1, y)) / 2;
      }
    }
  }
  return out;
}

export function upsampleChroma420(plane, width, height, method = 'bilinear') {
  assertPlane(plane);
  const out = createPlane(width, height, 0, Float64Array);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (method === 'nearest') {
        out.data[y * width + x] = sampleClamped(plane, Math.floor(x / 2), Math.floor(y / 2));
      } else if (method === 'mpeg2') {
        out.data[y * width + x] = sampleBilinear(plane, (x - 0.5) / 2, y / 2 - 0.25);
      } else {
        out.data[y * width + x] = sampleBilinear(plane, (x - 0.5) / 2, (y - 0.5) / 2);
      }
    }
  }
  return out;
}

export function upsampleChroma422(plane, width, height, method = 'bilinear') {
  assertPlane(plane);
  const out = createPlane(width, height, 0, Float64Array);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (method === 'nearest') {
        out.data[y * width + x] = sampleClamped(plane, Math.floor(x / 2), y);
      } else {
        out.data[y * width + x] = sampleBilinear(plane, (x - 0.5) / 2, y);
      }
    }
  }
  return out;
}

export function chromaDimensions(width, height, subsampling) {
  switch (subsampling) {
    case '444':
      return { width, height };
    case '422':
      return { width: Math.ceil(width / 2), height };
    case '420':
      return { width: Math.ceil(width / 2), height: Math.ceil(height / 2) };
    case '400':
      return { width: 0, height: 0 };
    default:
      throw new RangeError(`unknown subsampling mode: ${subsampling}`);
  }
}

export function chromaScaleFactors(subsampling) {
  switch (subsampling) {
    case '444':
      return { scaleX: 1, scaleY: 1 };
    case '422':
      return { scaleX: 0.5, scaleY: 1 };
    case '420':
      return { scaleX: 0.5, scaleY: 0.5 };
    case '400':
      return { scaleX: 0, scaleY: 0 };
    default:
      throw new RangeError(`unknown subsampling mode: ${subsampling}`);
  }
}

export function rgbaToPlanes(rgba, width, height, options = {}) {
  const subsampling = options.subsampling ?? '420';
  const filter = options.chromaFilter ?? 'box';
  const full = rgbaToPlanes444(rgba, width, height, options);
  if (subsampling === '444') {
    return { y: full.y, cb: full.cb, cr: full.cr, alpha: full.alpha, subsampling };
  }
  if (subsampling === '422') {
    return {
      y: full.y,
      cb: subsampleChroma422(full.cb, filter),
      cr: subsampleChroma422(full.cr, filter),
      alpha: full.alpha,
      subsampling,
    };
  }
  if (subsampling === '420') {
    return {
      y: full.y,
      cb: subsampleChroma420(full.cb, filter),
      cr: subsampleChroma420(full.cr, filter),
      alpha: full.alpha,
      subsampling,
    };
  }
  if (subsampling === '400') {
    const neutralCb = createPlane(1, 1, 128, Float64Array);
    const neutralCr = createPlane(1, 1, 128, Float64Array);
    return { y: full.y, cb: neutralCb, cr: neutralCr, alpha: full.alpha, subsampling };
  }
  throw new RangeError(`unknown subsampling mode: ${subsampling}`);
}

export function planesToRgba(planes, width, height, options = {}) {
  const subsampling = options.subsampling ?? planes.subsampling ?? '420';
  const method = options.upsampleMethod ?? 'bilinear';
  assertPlane(planes.y, 'planes.y');
  let cbFull;
  let crFull;
  if (subsampling === '444') {
    cbFull = planes.cb;
    crFull = planes.cr;
  } else if (subsampling === '422') {
    cbFull = upsampleChroma422(planes.cb, width, height, method);
    crFull = upsampleChroma422(planes.cr, width, height, method);
  } else if (subsampling === '420') {
    cbFull = upsampleChroma420(planes.cb, width, height, method);
    crFull = upsampleChroma420(planes.cr, width, height, method);
  } else if (subsampling === '400') {
    cbFull = createPlane(width, height, 128, Float64Array);
    crFull = createPlane(width, height, 128, Float64Array);
  } else {
    throw new RangeError(`unknown subsampling mode: ${subsampling}`);
  }
  const out = new Uint8ClampedArray(width * height * 4);
  const useYcocg = options.transform === 'ycocg';
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      const yy = sampleClamped(planes.y, x, y);
      const cb = sampleClamped(cbFull, x, y);
      const cr = sampleClamped(crFull, x, y);
      const rgb = useYcocg
        ? ycocgToRgbPixel(yy, cb, cr)
        : ycbcrToRgbPixel(yy, cb, cr, options);
      out[index * 4] = Math.round(rgb[0]);
      out[index * 4 + 1] = Math.round(rgb[1]);
      out[index * 4 + 2] = Math.round(rgb[2]);
      out[index * 4 + 3] = planes.alpha ? sampleClamped(planes.alpha, x, y) : 255;
    }
  }
  return out;
}

export function planesToRgb(planes, width, height, options = {}) {
  const rgba = planesToRgba(planes, width, height, options);
  const out = new Uint8ClampedArray(width * height * 3);
  for (let i = 0; i < width * height; i += 1) {
    out[i * 3] = rgba[i * 4];
    out[i * 3 + 1] = rgba[i * 4 + 1];
    out[i * 3 + 2] = rgba[i * 4 + 2];
  }
  return out;
}

export function rgbaToGrayscalePlane(rgba, width, height, standard = 'bt601') {
  const { kr, kb } = resolveStandard(standard);
  const kg = 1 - kr - kb;
  const out = createPlane(width, height, 0, Float64Array);
  for (let i = 0; i < width * height; i += 1) {
    out.data[i] = kr * rgba[i * 4] + kg * rgba[i * 4 + 1] + kb * rgba[i * 4 + 2];
  }
  return out;
}

export function grayscalePlaneToRgba(plane) {
  assertPlane(plane);
  const out = new Uint8ClampedArray(plane.width * plane.height * 4);
  for (let i = 0; i < plane.width * plane.height; i += 1) {
    const value = Math.round(clampSample(plane.data[i]));
    out[i * 4] = value;
    out[i * 4 + 1] = value;
    out[i * 4 + 2] = value;
    out[i * 4 + 3] = 255;
  }
  return out;
}

export function chromaErrorEnergy(original444, subsampledPlanes, width, height) {
  const cbRestored = upsampleChroma420(subsampledPlanes.cb, width, height);
  const crRestored = upsampleChroma420(subsampledPlanes.cr, width, height);
  let cbError = 0;
  let crError = 0;
  for (let i = 0; i < width * height; i += 1) {
    const dcb = original444.cb.data[i] - cbRestored.data[i];
    const dcr = original444.cr.data[i] - crRestored.data[i];
    cbError += dcb * dcb;
    crError += dcr * dcr;
  }
  return {
    cbMse: cbError / (width * height),
    crMse: crError / (width * height),
  };
}

export function estimateSubsamplingSavings(width, height, subsampling) {
  const lumaSamples = width * height;
  const chroma = chromaDimensions(width, height, subsampling);
  const totalSamples = lumaSamples + chroma.width * chroma.height * 2;
  const fullSamples = lumaSamples * 3;
  return {
    lumaSamples,
    chromaSamplesPerPlane: chroma.width * chroma.height,
    totalSamples,
    fullSamples,
    ratio: totalSamples / fullSamples,
    savedFraction: 1 - totalSamples / fullSamples,
  };
}
