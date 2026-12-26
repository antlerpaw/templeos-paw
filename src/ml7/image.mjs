import { clamp } from "./rng.mjs";

export function makeImage(h, w, c = 1, fill = 0) {
  if (h <= 0 || w <= 0 || c <= 0) throw new RangeError("bad image dims");
  return { data: new Float64Array(h * w * c).fill(fill), h, w, c, label: -1 };
}
export function cloneImage(img) {
  return { data: Float64Array.from(img.data), h: img.h, w: img.w, c: img.c, label: img.label };
}
export function imageIndex(img, y, x, ch = 0) {
  return (y * img.w + x) * img.c + ch;
}
export function getPixel(img, y, x, ch = 0) {
  if (y < 0 || y >= img.h || x < 0 || x >= img.w) return 0;
  return img.data[imageIndex(img, y, x, ch)];
}
export function setPixel(img, y, x, ch, value) {
  if (y < 0 || y >= img.h || x < 0 || x >= img.w) return;
  img.data[imageIndex(img, y, x, ch)] = value;
}
export function validateImage(img) {
  if (!img || !(img.data instanceof Float64Array)) throw new TypeError("image.data must be Float64Array");
  if (img.data.length !== img.h * img.w * img.c) throw new RangeError("image data length mismatch");
  return true;
}
export function imageMean(img) {
  let s = 0;
  for (const v of img.data) s += v;
  return s / img.data.length;
}
export function imageStd(img) {
  const m = imageMean(img);
  let s = 0;
  for (const v of img.data) s += (v - m) * (v - m);
  return Math.sqrt(s / img.data.length);
}
export function channelStats(img) {
  const stats = [];
  for (let ch = 0; ch < img.c; ch++) {
    let s = 0;
    let n = 0;
    for (let y = 0; y < img.h; y++)
      for (let x = 0; x < img.w; x++) {
        s += getPixel(img, y, x, ch);
        n++;
      }
    const mean = s / n;
    let v = 0;
    for (let y = 0; y < img.h; y++)
      for (let x = 0; x < img.w; x++) {
        const d = getPixel(img, y, x, ch) - mean;
        v += d * d;
      }
    stats.push({ mean, std: Math.sqrt(v / n) });
  }
  return stats;
}
export function normalizeImage(img, mean = 0.5, std = 0.5) {
  const out = cloneImage(img);
  const means = Array.isArray(mean) ? mean : new Array(img.c).fill(mean);
  const stds = Array.isArray(std) ? std : new Array(img.c).fill(std);
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++)
      for (let ch = 0; ch < img.c; ch++) {
        const idx = imageIndex(img, y, x, ch);
        out.data[idx] = (img.data[idx] - means[ch]) / (stds[ch] || 1);
      }
  return out;
}
export function denormalizeImage(img, mean = 0.5, std = 0.5) {
  const out = cloneImage(img);
  const means = Array.isArray(mean) ? mean : new Array(img.c).fill(mean);
  const stds = Array.isArray(std) ? std : new Array(img.c).fill(std);
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++)
      for (let ch = 0; ch < img.c; ch++) {
        const idx = imageIndex(img, y, x, ch);
        out.data[idx] = img.data[idx] * stds[ch] + means[ch];
      }
  return out;
}
export function toGrayscale(img) {
  if (img.c === 1) return cloneImage(img);
  const out = makeImage(img.h, img.w, 1);
  out.label = img.label;
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) {
      const r = getPixel(img, y, x, 0);
      const g = img.c > 1 ? getPixel(img, y, x, 1) : r;
      const b = img.c > 2 ? getPixel(img, y, x, 2) : r;
      setPixel(out, y, x, 0, 0.299 * r + 0.587 * g + 0.114 * b);
    }
  return out;
}
export function repeatChannels(img, c) {
  if (img.c === c) return cloneImage(img);
  const out = makeImage(img.h, img.w, c);
  out.label = img.label;
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++)
      for (let ch = 0; ch < c; ch++) {
        setPixel(out, y, x, ch, getPixel(img, y, x, Math.min(ch, img.c - 1)));
      }
  return out;
}
export function cropImage(img, top, left, h, w) {
  const out = makeImage(h, w, img.c);
  out.label = img.label;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let ch = 0; ch < img.c; ch++) {
        setPixel(out, y, x, ch, getPixel(img, top + y, left + x, ch));
      }
  return out;
}
export function padImage(img, pad, value = 0) {
  const out = makeImage(img.h + 2 * pad, img.w + 2 * pad, img.c, value);
  out.label = img.label;
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++)
      for (let ch = 0; ch < img.c; ch++) {
        setPixel(out, y + pad, x + pad, ch, getPixel(img, y, x, ch));
      }
  return out;
}
export function padReflect(img, pad) {
  const out = makeImage(img.h + 2 * pad, img.w + 2 * pad, img.c);
  out.label = img.label;
  const reflect = (v, n) => {
    if (n === 1) return 0;
    let r = v;
    while (r < 0 || r >= n) {
      if (r < 0) r = -r;
      if (r >= n) r = 2 * (n - 1) - r;
    }
    return r;
  };
  for (let y = 0; y < out.h; y++)
    for (let x = 0; x < out.w; x++)
      for (let ch = 0; ch < img.c; ch++) {
        setPixel(out, y, x, ch, getPixel(img, reflect(y - pad, img.h), reflect(x - pad, img.w), ch));
      }
  return out;
}
export function resizeNearest(img, h, w) {
  const out = makeImage(h, w, img.c);
  out.label = img.label;
  for (let y = 0; y < h; y++) {
    const sy = Math.min(img.h - 1, Math.floor((y * img.h) / h));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(img.w - 1, Math.floor((x * img.w) / w));
      for (let ch = 0; ch < img.c; ch++) setPixel(out, y, x, ch, getPixel(img, sy, sx, ch));
    }
  }
  return out;
}
export function sampleBilinear(img, fy, fx, ch = 0) {
  const y0 = Math.floor(fy);
  const x0 = Math.floor(fx);
  const dy = fy - y0;
  const dx = fx - x0;
  const v00 = getPixel(img, y0, x0, ch);
  const v01 = getPixel(img, y0, x0 + 1, ch);
  const v10 = getPixel(img, y0 + 1, x0, ch);
  const v11 = getPixel(img, y0 + 1, x0 + 1, ch);
  return v00 * (1 - dx) * (1 - dy) + v01 * dx * (1 - dy) + v10 * (1 - dx) * dy + v11 * dx * dy;
}
export function resizeBilinear(img, h, w) {
  const out = makeImage(h, w, img.c);
  out.label = img.label;
  for (let y = 0; y < h; y++) {
    const fy = h === 1 ? 0 : (y * (img.h - 1)) / (h - 1);
    for (let x = 0; x < w; x++) {
      const fx = w === 1 ? 0 : (x * (img.w - 1)) / (w - 1);
      for (let ch = 0; ch < img.c; ch++) setPixel(out, y, x, ch, sampleBilinear(img, fy, fx, ch));
    }
  }
  return out;
}
export function flipHorizontal(img) {
  const out = makeImage(img.h, img.w, img.c);
  out.label = img.label;
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++)
      for (let ch = 0; ch < img.c; ch++) {
        setPixel(out, y, x, ch, getPixel(img, y, img.w - 1 - x, ch));
      }
  return out;
}
export function flipVertical(img) {
  const out = makeImage(img.h, img.w, img.c);
  out.label = img.label;
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++)
      for (let ch = 0; ch < img.c; ch++) {
        setPixel(out, y, x, ch, getPixel(img, img.h - 1 - y, x, ch));
      }
  return out;
}
export function transposeImage(img) {
  const out = makeImage(img.w, img.h, img.c);
  out.label = img.label;
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++)
      for (let ch = 0; ch < img.c; ch++) setPixel(out, x, y, ch, getPixel(img, y, x, ch));
  return out;
}
export function rotate90(img, times = 1) {
  let out = cloneImage(img);
  const k = ((times % 4) + 4) % 4;
  for (let i = 0; i < k; i++) out = flipHorizontal(transposeImage(out));
  out.label = img.label;
  return out;
}
export function affineTransform(img, matrix, fill = 0) {
  const [a, b, tx, c, d, ty] = matrix;
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) throw new RangeError("singular affine matrix");
  const out = makeImage(img.h, img.w, img.c, fill);
  out.label = img.label;
  const cx = (img.w - 1) / 2;
  const cy = (img.h - 1) / 2;
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) {
      const dx = x - cx - tx;
      const dy = y - cy - ty;
      const sx = (d * dx - b * dy) / det + cx;
      const sy = (-c * dx + a * dy) / det + cy;
      for (let ch = 0; ch < img.c; ch++) {
        if (sx < -0.5 || sx > img.w - 0.5 || sy < -0.5 || sy > img.h - 0.5) continue;
        setPixel(out, y, x, ch, sampleBilinear(img, sy, sx, ch));
      }
    }
  return out;
}
export function rotateImage(img, degrees, fill = 0) {
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return affineTransform(img, [cos, -sin, 0, sin, cos, 0], fill);
}
export function translateImage(img, dx, dy, fill = 0) {
  return affineTransform(img, [1, 0, dx, 0, 1, dy], fill);
}
export function scaleImage(img, factor, fill = 0) {
  if (factor <= 0) throw new RangeError("scale factor must be positive");
  return affineTransform(img, [factor, 0, 0, 0, factor, 0], fill);
}
export function shearImage(img, shearX = 0, shearY = 0, fill = 0) {
  return affineTransform(img, [1, shearX, 0, shearY, 1, 0], fill);
}
export function convolve2d(img, kernel, opts = {}) {
  const kh = kernel.length;
  const kw = kernel[0].length;
  const padY = Math.floor(kh / 2);
  const padX = Math.floor(kw / 2);
  const stride = opts.stride || 1;
  const outH = Math.ceil(img.h / stride);
  const outW = Math.ceil(img.w / stride);
  const out = makeImage(outH, outW, img.c);
  out.label = img.label;
  for (let oy = 0; oy < outH; oy++)
    for (let ox = 0; ox < outW; ox++)
      for (let ch = 0; ch < img.c; ch++) {
        let s = 0;
        for (let ky = 0; ky < kh; ky++)
          for (let kx = 0; kx < kw; kx++) {
            s += getPixel(img, oy * stride + ky - padY, ox * stride + kx - padX, ch) * kernel[ky][kx];
          }
        setPixel(out, oy, ox, ch, s);
      }
  return out;
}
export function boxBlur(img, radius = 1) {
  const size = 2 * radius + 1;
  const kernel = Array.from({ length: size }, () => new Array(size).fill(1 / (size * size)));
  return convolve2d(img, kernel);
}
export function gaussianKernel1d(sigma = 1, radius = null) {
  const r = radius === null ? Math.max(1, Math.ceil(3 * sigma)) : radius;
  const k = [];
  let s = 0;
  for (let i = -r; i <= r; i++) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    k.push(v);
    s += v;
  }
  return k.map((v) => v / s);
}
export function gaussianBlur(img, sigma = 1) {
  const k1 = gaussianKernel1d(sigma);
  const rowKernel = [k1];
  const colKernel = k1.map((v) => [v]);
  return convolve2d(convolve2d(img, rowKernel), colKernel);
}
export function sobelEdges(img) {
  const gray = toGrayscale(img);
  const gx = convolve2d(gray, [
    [-1, 0, 1],
    [-2, 0, 2],
    [-1, 0, 1],
  ]);
  const gy = convolve2d(gray, [
    [-1, -2, -1],
    [0, 0, 0],
    [1, 2, 1],
  ]);
  const out = makeImage(img.h, img.w, 1);
  out.label = img.label;
  for (let i = 0; i < out.data.length; i++) {
    out.data[i] = Math.sqrt(gx.data[i] * gx.data[i] + gy.data[i] * gy.data[i]);
  }
  return out;
}
export function sharpen(img, amount = 1) {
  const blurred = boxBlur(img, 1);
  const out = cloneImage(img);
  for (let i = 0; i < out.data.length; i++) {
    out.data[i] = img.data[i] + amount * (img.data[i] - blurred.data[i]);
  }
  return out;
}
export function thresholdImage(img, t = 0.5) {
  const out = cloneImage(img);
  for (let i = 0; i < out.data.length; i++) out.data[i] = out.data[i] >= t ? 1 : 0;
  return out;
}
export function invertImage(img) {
  const out = cloneImage(img);
  for (let i = 0; i < out.data.length; i++) out.data[i] = 1 - out.data[i];
  return out;
}
export function histogram(img, bins = 16, channel = 0) {
  const counts = new Array(bins).fill(0);
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) {
      const v = clamp(getPixel(img, y, x, channel), 0, 0.999999);
      counts[Math.floor(v * bins)]++;
    }
  return counts;
}
export function extractPatches(img, patchSize, stride = patchSize) {
  if (img.h % patchSize !== 0 || img.w % patchSize !== 0) {
    throw new RangeError(`image ${img.h}x${img.w} not divisible by patch ${patchSize}`);
  }
  const gridH = Math.floor((img.h - patchSize) / stride) + 1;
  const gridW = Math.floor((img.w - patchSize) / stride) + 1;
  const patches = [];
  for (let gy = 0; gy < gridH; gy++)
    for (let gx = 0; gx < gridW; gx++) {
      const patch = new Float64Array(patchSize * patchSize * img.c);
      let idx = 0;
      for (let y = 0; y < patchSize; y++)
        for (let x = 0; x < patchSize; x++)
          for (let ch = 0; ch < img.c; ch++) {
            patch[idx++] = getPixel(img, gy * stride + y, gx * stride + x, ch);
          }
      patches.push(patch);
    }
  return { patches, gridH, gridW, patchDim: patchSize * patchSize * img.c };
}
export function patchifyToMatrix(img, patchSize) {
  const { patches, gridH, gridW, patchDim } = extractPatches(img, patchSize);
  const data = new Float64Array(patches.length * patchDim);
  patches.forEach((p, i) => data.set(p, i * patchDim));
  return { data, rows: patches.length, cols: patchDim, gridH, gridW };
}
export function unpatchify(patches, gridH, gridW, patchSize, channels) {
  const out = makeImage(gridH * patchSize, gridW * patchSize, channels);
  let pIdx = 0;
  for (let gy = 0; gy < gridH; gy++)
    for (let gx = 0; gx < gridW; gx++) {
      const patch = patches[pIdx++];
      let idx = 0;
      for (let y = 0; y < patchSize; y++)
        for (let x = 0; x < patchSize; x++)
          for (let ch = 0; ch < channels; ch++) {
            setPixel(out, gy * patchSize + y, gx * patchSize + x, ch, patch[idx++]);
          }
    }
  return out;
}
export function imageToAscii(img, chars = " .:-=+*#%@") {
  const gray = toGrayscale(img);
  const lines = [];
  for (let y = 0; y < gray.h; y++) {
    let line = "";
    for (let x = 0; x < gray.w; x++) {
      const v = clamp(getPixel(gray, y, x, 0), 0, 1);
      line += chars[Math.min(chars.length - 1, Math.floor(v * chars.length))];
    }
    lines.push(line);
  }
  return lines.join("\n");
}
export function imageToPPM(img) {
  const rgb = repeatChannels(img, 3);
  const lines = ["P3", `${rgb.w} ${rgb.h}`, "255"];
  for (let y = 0; y < rgb.h; y++) {
    const row = [];
    for (let x = 0; x < rgb.w; x++)
      for (let ch = 0; ch < 3; ch++) {
        row.push(String(Math.round(clamp(getPixel(rgb, y, x, ch), 0, 1) * 255)));
      }
    lines.push(row.join(" "));
  }
  return lines.join("\n") + "\n";
}
export function parsePPM(text) {
  const tokens = text.trim().split(/\s+/);
  if (tokens[0] !== "P3") throw new TypeError("only P3 PPM supported");
  const w = Number(tokens[1]);
  const h = Number(tokens[2]);
  const maxVal = Number(tokens[3]);
  const img = makeImage(h, w, 3);
  let idx = 4;
  for (let i = 0; i < h * w * 3; i++) {
    img.data[i] = Number(tokens[idx++]) / maxVal;
  }
  return img;
}
export function blendImages(a, b, alpha) {
  if (a.h !== b.h || a.w !== b.w || a.c !== b.c) throw new RangeError("blend shape mismatch");
  const out = cloneImage(a);
  for (let i = 0; i < out.data.length; i++) out.data[i] = alpha * a.data[i] + (1 - alpha) * b.data[i];
  return out;
}
export function pastePatch(img, patch, top, left) {
  const out = cloneImage(img);
  for (let y = 0; y < patch.h; y++)
    for (let x = 0; x < patch.w; x++)
      for (let ch = 0; ch < Math.min(img.c, patch.c); ch++) {
        setPixel(out, top + y, left + x, ch, getPixel(patch, y, x, ch));
      }
  return out;
}
export function centerCrop(img, h, w) {
  const top = Math.max(0, Math.floor((img.h - h) / 2));
  const left = Math.max(0, Math.floor((img.w - w) / 2));
  return cropImage(img, top, left, h, w);
}
