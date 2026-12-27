export function clamp(v, lo, hi) {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}
export function clamp255(v) {
  return clamp(v, 0, 255);
}
export function isFiniteNumber(v) {
  return typeof v === "number" && Number.isFinite(v);
}
export function assertImage(img, name = "image") {
  if (!img || typeof img !== "object") throw new TypeError(`${name} must be an image object`);
  if (!Number.isInteger(img.width) || img.width <= 0) throw new RangeError(`${name}.width must be positive integer`);
  if (!Number.isInteger(img.height) || img.height <= 0) throw new RangeError(`${name}.height must be positive integer`);
  if (!Number.isInteger(img.channels) || img.channels <= 0) throw new RangeError(`${name}.channels must be positive integer`);
  if (!img.data || img.data.length !== img.width * img.height * img.channels) {
    throw new RangeError(`${name}.data length does not match dimensions`);
  }
  return img;
}
export function createImage(width, height, channels = 1, fill = 0) {
  if (!Number.isInteger(width) || width <= 0) throw new RangeError("width must be positive integer");
  if (!Number.isInteger(height) || height <= 0) throw new RangeError("height must be positive integer");
  if (!Number.isInteger(channels) || channels <= 0 || channels > 4) throw new RangeError("channels must be 1..4");
  const data = new Float32Array(width * height * channels);
  if (fill !== 0) data.fill(fill);
  return { width, height, channels, data };
}
export function imageFromArray(width, height, channels, values) {
  const img = createImage(width, height, channels);
  if (values.length !== img.data.length) throw new RangeError("values length mismatch");
  for (let i = 0; i < values.length; i++) img.data[i] = values[i];
  return img;
}
export function imageFromRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) throw new RangeError("rows must be non-empty array");
  const height = rows.length;
  const width = rows[0].length;
  const img = createImage(width, height, 1);
  for (let y = 0; y < height; y++) {
    if (rows[y].length !== width) throw new RangeError("rows must be rectangular");
    for (let x = 0; x < width; x++) img.data[y * width + x] = rows[y][x];
  }
  return img;
}
export function imageToRows(img) {
  assertImage(img);
  const rows = [];
  for (let y = 0; y < img.height; y++) {
    const row = [];
    for (let x = 0; x < img.width; x++) row.push(img.data[(y * img.width + x) * img.channels]);
    rows.push(row);
  }
  return rows;
}
export function cloneImage(img) {
  assertImage(img);
  return { width: img.width, height: img.height, channels: img.channels, data: new Float32Array(img.data) };
}
export function idx(img, x, y, c = 0) {
  return (y * img.width + x) * img.channels + c;
}
export function getPixel(img, x, y, c = 0) {
  assertImage(img);
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return 0;
  return img.data[idx(img, x, y, c)];
}
export function setPixel(img, x, y, value, c = 0) {
  assertImage(img);
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return img;
  img.data[idx(img, x, y, c)] = value;
  return img;
}
export function sampleClamp(img, x, y, c = 0) {
  const cx = clamp(Math.round(x), 0, img.width - 1);
  const cy = clamp(Math.round(y), 0, img.height - 1);
  return img.data[idx(img, cx, cy, c)];
}
export function sampleReflect(img, x, y, c = 0) {
  const rx = reflectIndex(Math.round(x), img.width);
  const ry = reflectIndex(Math.round(y), img.height);
  return img.data[idx(img, rx, ry, c)];
}
export function reflectIndex(i, n) {
  if (n === 1) return 0;
  let v = i;
  while (v < 0 || v >= n) {
    if (v < 0) v = -v;
    if (v >= n) v = 2 * (n - 1) - v;
  }
  return v;
}
export function sampleBilinear(img, x, y, c = 0) {
  assertImage(img);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const v00 = sampleClamp(img, x0, y0, c);
  const v10 = sampleClamp(img, x0 + 1, y0, c);
  const v01 = sampleClamp(img, x0, y0 + 1, c);
  const v11 = sampleClamp(img, x0 + 1, y0 + 1, c);
  const top = v00 * (1 - fx) + v10 * fx;
  const bottom = v01 * (1 - fx) + v11 * fx;
  return top * (1 - fy) + bottom * fy;
}
export function fillImage(img, value) {
  assertImage(img);
  img.data.fill(value);
  return img;
}
export function mapImage(img, fn) {
  assertImage(img);
  const out = createImage(img.width, img.height, img.channels);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      for (let c = 0; c < img.channels; c++) {
        const i = idx(img, x, y, c);
        out.data[i] = fn(img.data[i], x, y, c);
      }
    }
  }
  return out;
}
export function mapChannels(img, fn) {
  assertImage(img);
  const out = cloneImage(img);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const px = [];
      for (let c = 0; c < img.channels; c++) px.push(img.data[idx(img, x, y, c)]);
      const res = fn(px, x, y);
      for (let c = 0; c < img.channels; c++) out.data[idx(out, x, y, c)] = res[c];
    }
  }
  return out;
}
export function toGrayscale(img) {
  assertImage(img);
  if (img.channels === 1) return cloneImage(img);
  const out = createImage(img.width, img.height, 1);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const r = img.data[idx(img, x, y, 0)];
      const g = img.channels > 1 ? img.data[idx(img, x, y, 1)] : r;
      const b = img.channels > 2 ? img.data[idx(img, x, y, 2)] : r;
      out.data[y * img.width + x] = 0.299 * r + 0.587 * g + 0.114 * b;
    }
  }
  return out;
}
export function toRGB(img) {
  assertImage(img);
  if (img.channels === 3) return cloneImage(img);
  const out = createImage(img.width, img.height, 3);
  for (let i = 0; i < img.width * img.height; i++) {
    const r = img.data[i * img.channels];
    const g = img.channels > 1 ? img.data[i * img.channels + 1] : r;
    const b = img.channels > 2 ? img.data[i * img.channels + 2] : r;
    out.data[i * 3] = r;
    out.data[i * 3 + 1] = g;
    out.data[i * 3 + 2] = b;
  }
  return out;
}
export function splitChannels(img) {
  assertImage(img);
  const parts = [];
  for (let c = 0; c < img.channels; c++) {
    const out = createImage(img.width, img.height, 1);
    for (let i = 0; i < img.width * img.height; i++) out.data[i] = img.data[i * img.channels + c];
    parts.push(out);
  }
  return parts;
}
export function mergeChannels(parts) {
  if (!Array.isArray(parts) || parts.length === 0) throw new RangeError("parts required");
  const w = parts[0].width;
  const h = parts[0].height;
  for (const p of parts) {
    assertImage(p);
    if (p.width !== w || p.height !== h || p.channels !== 1) throw new RangeError("channel size mismatch");
  }
  const out = createImage(w, h, parts.length);
  for (let c = 0; c < parts.length; c++) {
    for (let i = 0; i < w * h; i++) out.data[i * parts.length + c] = parts[c].data[i];
  }
  return out;
}
export function extractChannel(img, c) {
  assertImage(img);
  if (c < 0 || c >= img.channels) throw new RangeError("channel out of range");
  return splitChannels(img)[c];
}
export function cropImage(img, x0, y0, width, height) {
  assertImage(img);
  const out = createImage(width, height, img.channels);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < img.channels; c++) {
        out.data[idx(out, x, y, c)] = sampleClamp(img, x0 + x, y0 + y, c);
      }
    }
  }
  return out;
}
export function padImage(img, pad, mode = "constant", value = 0) {
  assertImage(img);
  const p = typeof pad === "number" ? { left: pad, right: pad, top: pad, bottom: pad } : pad;
  const out = createImage(img.width + p.left + p.right, img.height + p.top + p.bottom, img.channels, value);
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      const sx = x - p.left;
      const sy = y - p.top;
      for (let c = 0; c < img.channels; c++) {
        let v = value;
        if (sx >= 0 && sy >= 0 && sx < img.width && sy < img.height) v = img.data[idx(img, sx, sy, c)];
        else if (mode === "replicate") v = sampleClamp(img, sx, sy, c);
        else if (mode === "reflect") v = sampleReflect(img, sx, sy, c);
        out.data[idx(out, x, y, c)] = v;
      }
    }
  }
  return out;
}
export function resizeNearest(img, width, height) {
  assertImage(img);
  const out = createImage(width, height, img.channels);
  for (let y = 0; y < height; y++) {
    const sy = Math.floor(((y + 0.5) * img.height) / height);
    for (let x = 0; x < width; x++) {
      const sx = Math.floor(((x + 0.5) * img.width) / width);
      for (let c = 0; c < img.channels; c++) out.data[idx(out, x, y, c)] = img.data[idx(img, sx, sy, c)];
    }
  }
  return out;
}
export function resizeBilinear(img, width, height) {
  assertImage(img);
  const out = createImage(width, height, img.channels);
  const scaleX = img.width / width;
  const scaleY = img.height / height;
  for (let y = 0; y < height; y++) {
    const sy = (y + 0.5) * scaleY - 0.5;
    for (let x = 0; x < width; x++) {
      const sx = (x + 0.5) * scaleX - 0.5;
      for (let c = 0; c < img.channels; c++) out.data[idx(out, x, y, c)] = sampleBilinear(img, sx, sy, c);
    }
  }
  return out;
}
export function resizeArea(img, width, height) {
  assertImage(img);
  if (width > img.width || height > img.height) return resizeBilinear(img, width, height);
  const out = createImage(width, height, img.channels);
  const scaleX = img.width / width;
  const scaleY = img.height / height;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * scaleX);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * scaleX));
      const y0 = Math.floor(y * scaleY);
      const y1 = Math.max(y0 + 1, Math.floor((y + 1) * scaleY));
      for (let c = 0; c < img.channels; c++) {
        let sum = 0;
        let n = 0;
        for (let yy = y0; yy < y1 && yy < img.height; yy++) {
          for (let xx = x0; xx < x1 && xx < img.width; xx++) {
            sum += img.data[idx(img, xx, yy, c)];
            n++;
          }
        }
        out.data[idx(out, x, y, c)] = sum / n;
      }
    }
  }
  return out;
}
export function flipHorizontal(img) {
  assertImage(img);
  const out = createImage(img.width, img.height, img.channels);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      for (let c = 0; c < img.channels; c++) {
        out.data[idx(out, x, y, c)] = img.data[idx(img, img.width - 1 - x, y, c)];
      }
    }
  }
  return out;
}
export function flipVertical(img) {
  assertImage(img);
  const out = createImage(img.width, img.height, img.channels);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      for (let c = 0; c < img.channels; c++) {
        out.data[idx(out, x, y, c)] = img.data[idx(img, x, img.height - 1 - y, c)];
      }
    }
  }
  return out;
}
export function transposeImage(img) {
  assertImage(img);
  const out = createImage(img.height, img.width, img.channels);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      for (let c = 0; c < img.channels; c++) out.data[idx(out, y, x, c)] = img.data[idx(img, x, y, c)];
    }
  }
  return out;
}
export function rotate90(img, turns = 1) {
  assertImage(img);
  let t = ((turns % 4) + 4) % 4;
  let cur = cloneImage(img);
  while (t-- > 0) {
    const out = createImage(cur.height, cur.width, cur.channels);
    for (let y = 0; y < cur.height; y++) {
      for (let x = 0; x < cur.width; x++) {
        for (let c = 0; c < cur.channels; c++) {
          out.data[idx(out, cur.height - 1 - y, x, c)] = cur.data[idx(cur, x, y, c)];
        }
      }
    }
    cur = out;
  }
  return cur;
}
export function rotateImage(img, angleDeg, fill = 0) {
  assertImage(img);
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = (img.width - 1) / 2;
  const cy = (img.height - 1) / 2;
  const out = createImage(img.width, img.height, img.channels, fill);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const sx = cx + dx * cos + dy * sin;
      const sy = cy - dx * sin + dy * cos;
      if (sx < -0.5 || sy < -0.5 || sx > img.width - 0.5 || sy > img.height - 0.5) continue;
      for (let c = 0; c < img.channels; c++) out.data[idx(out, x, y, c)] = sampleBilinear(img, sx, sy, c);
    }
  }
  return out;
}
export function translateImage(img, dx, dy, fill = 0) {
  assertImage(img);
  const out = createImage(img.width, img.height, img.channels, fill);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const sx = x - dx;
      const sy = y - dy;
      if (sx < 0 || sy < 0 || sx >= img.width || sy >= img.height) continue;
      for (let c = 0; c < img.channels; c++) out.data[idx(out, x, y, c)] = sampleBilinear(img, sx, sy, c);
    }
  }
  return out;
}
export function warpAffine(img, matrix, width = img.width, height = img.height, fill = 0) {
  assertImage(img);
  const [a, b, tx, c2, d, ty] = matrix;
  const det = a * d - b * c2;
  if (Math.abs(det) < 1e-12) throw new RangeError("singular affine matrix");
  const ia = d / det;
  const ib = -b / det;
  const ic = -c2 / det;
  const id = a / det;
  const out = createImage(width, height, img.channels, fill);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = x - tx;
      const py = y - ty;
      const sx = ia * px + ib * py;
      const sy = ic * px + id * py;
      if (sx < -0.5 || sy < -0.5 || sx > img.width - 0.5 || sy > img.height - 0.5) continue;
      for (let c = 0; c < img.channels; c++) out.data[idx(out, x, y, c)] = sampleBilinear(img, sx, sy, c);
    }
  }
  return out;
}
export function imageStats(img) {
  assertImage(img);
  const perChannel = [];
  for (let c = 0; c < img.channels; c++) {
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    const n = img.width * img.height;
    for (let i = 0; i < n; i++) {
      const v = img.data[i * img.channels + c];
      if (v < min) min = v;
      if (v > max) max = v;
      sum += v;
    }
    const mean = sum / n;
    let varSum = 0;
    for (let i = 0; i < n; i++) {
      const d = img.data[i * img.channels + c] - mean;
      varSum += d * d;
    }
    const variance = varSum / n;
    perChannel.push({ min, max, mean, variance, std: Math.sqrt(variance), sum });
  }
  return perChannel;
}
export function histogram(img, bins = 256, channel = 0) {
  assertImage(img);
  const hist = new Float64Array(bins);
  const n = img.width * img.height;
  for (let i = 0; i < n; i++) {
    const v = clamp(Math.round(img.data[i * img.channels + channel]), 0, 255);
    const b = Math.min(bins - 1, Math.floor((v / 256) * bins));
    hist[b]++;
  }
  return hist;
}
export function normalizedHistogram(img, bins = 256, channel = 0) {
  const hist = histogram(img, bins, channel);
  const n = img.width * img.height;
  for (let i = 0; i < hist.length; i++) hist[i] /= n;
  return hist;
}
export function cumulativeHistogram(img, bins = 256, channel = 0) {
  const hist = normalizedHistogram(img, bins, channel);
  let acc = 0;
  for (let i = 0; i < hist.length; i++) {
    acc += hist[i];
    hist[i] = acc;
  }
  return hist;
}
export function equalizeHistogram(img) {
  const gray = toGrayscale(img);
  const cdf = cumulativeHistogram(gray, 256, 0);
  let cdfMin = 1;
  for (let i = 0; i < 256; i++) if (cdf[i] > 0 && cdf[i] < cdfMin) cdfMin = cdf[i];
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    lut[i] = cdfMin >= 1 ? i : clamp255(((cdf[i] - cdfMin) / (1 - cdfMin)) * 255);
  }
  return mapImage(gray, (v) => lut[clamp(Math.round(v), 0, 255)]);
}
export function normalizeMinMax(img, lo = 0, hi = 255) {
  assertImage(img);
  const stats = imageStats(img);
  const out = cloneImage(img);
  for (let c = 0; c < img.channels; c++) {
    const { min, max } = stats[c];
    const range = max - min;
    for (let i = 0; i < img.width * img.height; i++) {
      const j = i * img.channels + c;
      out.data[j] = range < 1e-12 ? lo : lo + ((img.data[j] - min) / range) * (hi - lo);
    }
  }
  return out;
}
export function normalizeZScore(img) {
  assertImage(img);
  const stats = imageStats(img);
  const out = cloneImage(img);
  for (let c = 0; c < img.channels; c++) {
    const std = stats[c].std || 1;
    for (let i = 0; i < img.width * img.height; i++) {
      const j = i * img.channels + c;
      out.data[j] = (img.data[j] - stats[c].mean) / std;
    }
  }
  return out;
}
export function invertImage(img) {
  return mapImage(img, (v) => 255 - v);
}
export function gammaCorrect(img, gamma) {
  if (!(gamma > 0)) throw new RangeError("gamma must be positive");
  return mapImage(img, (v) => 255 * Math.pow(clamp255(v) / 255, gamma));
}
export function adjustBrightnessContrast(img, brightness = 0, contrast = 1) {
  return mapImage(img, (v) => clamp255((v - 127.5) * contrast + 127.5 + brightness));
}
export function addImages(a, b, weightA = 1, weightB = 1, bias = 0) {
  assertImage(a);
  assertImage(b);
  if (a.width !== b.width || a.height !== b.height || a.channels !== b.channels) throw new RangeError("size mismatch");
  const out = createImage(a.width, a.height, a.channels);
  for (let i = 0; i < a.data.length; i++) out.data[i] = a.data[i] * weightA + b.data[i] * weightB + bias;
  return out;
}
export function subtractImages(a, b) {
  return addImages(a, b, 1, -1, 0);
}
export function absDiffImages(a, b) {
  assertImage(a);
  assertImage(b);
  if (a.data.length !== b.data.length) throw new RangeError("size mismatch");
  const out = createImage(a.width, a.height, a.channels);
  for (let i = 0; i < a.data.length; i++) out.data[i] = Math.abs(a.data[i] - b.data[i]);
  return out;
}
export function multiplyImages(a, b, scale = 1 / 255) {
  assertImage(a);
  assertImage(b);
  if (a.data.length !== b.data.length) throw new RangeError("size mismatch");
  const out = createImage(a.width, a.height, a.channels);
  for (let i = 0; i < a.data.length; i++) out.data[i] = a.data[i] * b.data[i] * scale;
  return out;
}
export function blendImages(a, b, alpha) {
  return addImages(a, b, 1 - alpha, alpha, 0);
}
export function applyMask(img, mask) {
  assertImage(img);
  assertImage(mask);
  if (img.width !== mask.width || img.height !== mask.height) throw new RangeError("mask size mismatch");
  const out = createImage(img.width, img.height, img.channels);
  for (let i = 0; i < img.width * img.height; i++) {
    const m = mask.data[i * mask.channels] / 255;
    for (let c = 0; c < img.channels; c++) out.data[i * img.channels + c] = img.data[i * img.channels + c] * m;
  }
  return out;
}
export function integralImage(img) {
  const gray = toGrayscale(img);
  const w = gray.width + 1;
  const h = gray.height + 1;
  const out = createImage(w, h, 1);
  for (let y = 0; y < gray.height; y++) {
    let rowSum = 0;
    for (let x = 0; x < gray.width; x++) {
      rowSum += gray.data[y * gray.width + x];
      out.data[(y + 1) * w + (x + 1)] = out.data[y * w + (x + 1)] + rowSum;
    }
  }
  return out;
}
export function integralSum(integral, x0, y0, x1, y1) {
  const w = integral.width;
  const a = integral.data[y0 * w + x0];
  const b = integral.data[y0 * w + x1];
  const c = integral.data[y1 * w + x0];
  const d = integral.data[y1 * w + x1];
  return d - b - c + a;
}
export function integralImageSquared(img) {
  const gray = toGrayscale(img);
  const squared = mapImage(gray, (v) => v * v);
  return integralImage(squared);
}
export function rgbToHsv(img) {
  const rgb = toRGB(img);
  const out = createImage(rgb.width, rgb.height, 3);
  for (let i = 0; i < rgb.width * rgb.height; i++) {
    const r = rgb.data[i * 3] / 255;
    const g = rgb.data[i * 3 + 1] / 255;
    const b = rgb.data[i * 3 + 2] / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    let h = 0;
    if (d > 1e-9) {
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    const s = max === 0 ? 0 : d / max;
    out.data[i * 3] = h / 2;
    out.data[i * 3 + 1] = s * 255;
    out.data[i * 3 + 2] = max * 255;
  }
  return out;
}
export function hsvToRgb(img) {
  assertImage(img);
  const out = createImage(img.width, img.height, 3);
  for (let i = 0; i < img.width * img.height; i++) {
    const h = (img.data[i * img.channels] * 2) % 360;
    const s = clamp(img.data[i * img.channels + 1] / 255, 0, 1);
    const v = clamp(img.data[i * img.channels + 2] / 255, 0, 1);
    const c = v * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = v - c;
    let r = 0;
    let g = 0;
    let b = 0;
    if (h < 60) { r = c; g = x; }
    else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; }
    else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; }
    else { r = c; b = x; }
    out.data[i * 3] = (r + m) * 255;
    out.data[i * 3 + 1] = (g + m) * 255;
    out.data[i * 3 + 2] = (b + m) * 255;
  }
  return out;
}
export function rgbToYcbcr(img) {
  const rgb = toRGB(img);
  const out = createImage(rgb.width, rgb.height, 3);
  for (let i = 0; i < rgb.width * rgb.height; i++) {
    const r = rgb.data[i * 3];
    const g = rgb.data[i * 3 + 1];
    const b = rgb.data[i * 3 + 2];
    out.data[i * 3] = 0.299 * r + 0.587 * g + 0.114 * b;
    out.data[i * 3 + 1] = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    out.data[i * 3 + 2] = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  }
  return out;
}
export function makeRng(seed = 1) {
  let state = (seed >>> 0) || 0x9e3779b9;
  function next() {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  }
  function range(lo, hi) {
    return lo + next() * (hi - lo);
  }
  function int(lo, hiInclusive) {
    return lo + Math.floor(next() * (hiInclusive - lo + 1));
  }
  function gaussian(mean = 0, std = 1) {
    let u = 0;
    let v = 0;
    while (u === 0) u = next();
    while (v === 0) v = next();
    return mean + std * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      const t = a[i];
      a[i] = a[j];
      a[j] = t;
    }
    return a;
  }
  function choice(arr) {
    return arr[Math.floor(next() * arr.length)];
  }
  return { next, range, int, gaussian, shuffle, choice, getState: () => state };
}
export function addGaussianNoise(img, std, seed = 1) {
  const rng = makeRng(seed);
  return mapImage(img, (v) => clamp255(v + rng.gaussian(0, std)));
}
export function addSaltPepper(img, density, seed = 1) {
  const rng = makeRng(seed);
  return mapImage(img, (v) => {
    const r = rng.next();
    if (r < density / 2) return 0;
    if (r < density) return 255;
    return v;
  });
}
export function psnr(a, b) {
  assertImage(a);
  assertImage(b);
  if (a.data.length !== b.data.length) throw new RangeError("size mismatch");
  let mse = 0;
  for (let i = 0; i < a.data.length; i++) {
    const d = a.data[i] - b.data[i];
    mse += d * d;
  }
  mse /= a.data.length;
  if (mse === 0) return Infinity;
  return 10 * Math.log10((255 * 255) / mse);
}
export function mseImages(a, b) {
  assertImage(a);
  assertImage(b);
  let s = 0;
  for (let i = 0; i < a.data.length; i++) s += (a.data[i] - b.data[i]) ** 2;
  return s / a.data.length;
}
export function ssimLite(a, b) {
  const ga = toGrayscale(a);
  const gb = toGrayscale(b);
  const sa = imageStats(ga)[0];
  const sb = imageStats(gb)[0];
  let cov = 0;
  const n = ga.data.length;
  for (let i = 0; i < n; i++) cov += (ga.data[i] - sa.mean) * (gb.data[i] - sb.mean);
  cov /= n;
  const c1 = (0.01 * 255) ** 2;
  const c2 = (0.03 * 255) ** 2;
  const num = (2 * sa.mean * sb.mean + c1) * (2 * cov + c2);
  const den = (sa.mean ** 2 + sb.mean ** 2 + c1) * (sa.variance + sb.variance + c2);
  return num / den;
}
export function imageChecksum(img) {
  assertImage(img);
  let hash = 2166136261;
  for (let i = 0; i < img.data.length; i++) {
    const v = Math.round(clamp255(img.data[i])) & 0xff;
    hash ^= v;
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
export function pyramidDown(img) {
  assertImage(img);
  const w = Math.max(1, Math.floor(img.width / 2));
  const h = Math.max(1, Math.floor(img.height / 2));
  return resizeArea(img, w, h);
}
export function pyramidUp(img, width, height) {
  return resizeBilinear(img, width, height);
}
export function buildPyramid(img, levels) {
  const pyr = [cloneImage(img)];
  for (let i = 1; i < levels; i++) {
    const prev = pyr[i - 1];
    if (prev.width <= 2 || prev.height <= 2) break;
    pyr.push(pyramidDown(prev));
  }
  return pyr;
}
