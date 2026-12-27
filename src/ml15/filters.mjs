import {
  assertImage, clamp, clamp255, createImage, cloneImage, idx,
  sampleClamp, sampleReflect, toGrayscale, normalizeMinMax, mapImage,
} from "./tensor.mjs";

export function kernelFromRows(rows) {
  const h = rows.length;
  const w = rows[0].length;
  const data = new Float64Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = rows[y][x];
  return { width: w, height: h, data };
}
export function normalizeKernel(kernel) {
  let sum = 0;
  for (const v of kernel.data) sum += v;
  if (Math.abs(sum) < 1e-12) return kernel;
  const data = new Float64Array(kernel.data.length);
  for (let i = 0; i < data.length; i++) data[i] = kernel.data[i] / sum;
  return { width: kernel.width, height: kernel.height, data };
}
export function convolve(img, kernel, options = {}) {
  assertImage(img);
  const border = options.border || "reflect";
  const flip = options.flip !== false;
  const out = createImage(img.width, img.height, img.channels);
  const kw = kernel.width;
  const kh = kernel.height;
  const ax = Math.floor(kw / 2);
  const ay = Math.floor(kh / 2);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      for (let c = 0; c < img.channels; c++) {
        let acc = 0;
        for (let ky = 0; ky < kh; ky++) {
          for (let kx = 0; kx < kw; kx++) {
            const kxx = flip ? kw - 1 - kx : kx;
            const kyy = flip ? kh - 1 - ky : ky;
            const kv = kernel.data[kyy * kw + kxx];
            if (kv === 0) continue;
            const sx = x + kx - ax;
            const sy = y + ky - ay;
            let v;
            if (border === "constant") {
              v = sx < 0 || sy < 0 || sx >= img.width || sy >= img.height ? 0 : img.data[idx(img, sx, sy, c)];
            } else if (border === "replicate") v = sampleClamp(img, sx, sy, c);
            else v = sampleReflect(img, sx, sy, c);
            acc += kv * v;
          }
        }
        out.data[idx(out, x, y, c)] = acc;
      }
    }
  }
  return out;
}
export function correlate(img, kernel, options = {}) {
  return convolve(img, kernel, { ...options, flip: false });
}
export function convolveSeparable(img, kernelX, kernelY, options = {}) {
  const kx = { width: kernelX.length, height: 1, data: Float64Array.from(kernelX) };
  const ky = { width: 1, height: kernelY.length, data: Float64Array.from(kernelY) };
  const tmp = convolve(img, kx, options);
  return convolve(tmp, ky, options);
}
export function gaussianKernel1D(size, sigma) {
  if (size % 2 === 0) throw new RangeError("kernel size must be odd");
  const half = Math.floor(size / 2);
  const k = new Float64Array(size);
  let sum = 0;
  for (let i = -half; i <= half; i++) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    k[i + half] = v;
    sum += v;
  }
  for (let i = 0; i < size; i++) k[i] /= sum;
  return k;
}
export function gaussianKernel2D(size, sigma) {
  const k1 = gaussianKernel1D(size, sigma);
  const data = new Float64Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) data[y * size + x] = k1[y] * k1[x];
  return { width: size, height: size, data };
}
export function gaussianBlur(img, size = 5, sigma = 1) {
  const k = gaussianKernel1D(size, sigma);
  return convolveSeparable(img, k, k);
}
export function boxBlur(img, size = 3) {
  if (size % 2 === 0) throw new RangeError("size must be odd");
  const k = new Float64Array(size).fill(1 / size);
  return convolveSeparable(img, k, k);
}
export function medianFilter(img, size = 3) {
  assertImage(img);
  const half = Math.floor(size / 2);
  const out = createImage(img.width, img.height, img.channels);
  const window = [];
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      for (let c = 0; c < img.channels; c++) {
        window.length = 0;
        for (let dy = -half; dy <= half; dy++) {
          for (let dx = -half; dx <= half; dx++) window.push(sampleReflect(img, x + dx, y + dy, c));
        }
        window.sort((a, b) => a - b);
        out.data[idx(out, x, y, c)] = window[Math.floor(window.length / 2)];
      }
    }
  }
  return out;
}
export function minFilter(img, size = 3) {
  return rankFilter(img, size, 0);
}
export function maxFilter(img, size = 3) {
  return rankFilter(img, size, 1);
}
export function rankFilter(img, size, quantile) {
  assertImage(img);
  const half = Math.floor(size / 2);
  const out = createImage(img.width, img.height, img.channels);
  const window = [];
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      for (let c = 0; c < img.channels; c++) {
        window.length = 0;
        for (let dy = -half; dy <= half; dy++) {
          for (let dx = -half; dx <= half; dx++) window.push(sampleReflect(img, x + dx, y + dy, c));
        }
        window.sort((a, b) => a - b);
        const pos = Math.round(quantile * (window.length - 1));
        out.data[idx(out, x, y, c)] = window[pos];
      }
    }
  }
  return out;
}
export function bilateralFilter(img, size = 5, sigmaSpace = 2, sigmaColor = 25) {
  assertImage(img);
  const half = Math.floor(size / 2);
  const out = createImage(img.width, img.height, img.channels);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      for (let c = 0; c < img.channels; c++) {
        const center = img.data[idx(img, x, y, c)];
        let acc = 0;
        let wsum = 0;
        for (let dy = -half; dy <= half; dy++) {
          for (let dx = -half; dx <= half; dx++) {
            const v = sampleReflect(img, x + dx, y + dy, c);
            const ws = Math.exp(-(dx * dx + dy * dy) / (2 * sigmaSpace * sigmaSpace));
            const wc = Math.exp(-((v - center) ** 2) / (2 * sigmaColor * sigmaColor));
            const w = ws * wc;
            acc += w * v;
            wsum += w;
          }
        }
        out.data[idx(out, x, y, c)] = acc / wsum;
      }
    }
  }
  return out;
}
export function sharpen(img, amount = 1) {
  const blurred = gaussianBlur(img, 3, 1);
  const out = cloneImage(img);
  for (let i = 0; i < img.data.length; i++) {
    out.data[i] = clamp255(img.data[i] + amount * (img.data[i] - blurred.data[i]));
  }
  return out;
}
export function unsharpMask(img, size = 5, sigma = 1, amount = 1) {
  const blurred = gaussianBlur(img, size, sigma);
  const out = cloneImage(img);
  for (let i = 0; i < img.data.length; i++) out.data[i] = img.data[i] + amount * (img.data[i] - blurred.data[i]);
  return out;
}
export function emboss(img) {
  const k = kernelFromRows([[-2, -1, 0], [-1, 1, 1], [0, 1, 2]]);
  return mapImage(correlate(toGrayscale(img), k), (v) => clamp255(v + 128));
}
export const SOBEL_X = kernelFromRows([[-1, 0, 1], [-2, 0, 2], [-1, 0, 1]]);
export const SOBEL_Y = kernelFromRows([[-1, -2, -1], [0, 0, 0], [1, 2, 1]]);
export const PREWITT_X = kernelFromRows([[-1, 0, 1], [-1, 0, 1], [-1, 0, 1]]);
export const PREWITT_Y = kernelFromRows([[-1, -1, -1], [0, 0, 0], [1, 1, 1]]);
export const SCHARR_X = kernelFromRows([[-3, 0, 3], [-10, 0, 10], [-3, 0, 3]]);
export const SCHARR_Y = kernelFromRows([[-3, -10, -3], [0, 0, 0], [3, 10, 3]]);
export const LAPLACIAN_4 = kernelFromRows([[0, 1, 0], [1, -4, 1], [0, 1, 0]]);
export const LAPLACIAN_8 = kernelFromRows([[1, 1, 1], [1, -8, 1], [1, 1, 1]]);

export function gradients(img, operator = "sobel") {
  const gray = toGrayscale(img);
  let kx;
  let ky;
  let scale = 1;
  if (operator === "sobel") { kx = SOBEL_X; ky = SOBEL_Y; scale = 1 / 8; }
  else if (operator === "prewitt") { kx = PREWITT_X; ky = PREWITT_Y; scale = 1 / 6; }
  else if (operator === "scharr") { kx = SCHARR_X; ky = SCHARR_Y; scale = 1 / 32; }
  else throw new RangeError(`unknown operator ${operator}`);
  const gx = correlate(gray, kx);
  const gy = correlate(gray, ky);
  for (let i = 0; i < gx.data.length; i++) {
    gx.data[i] *= scale;
    gy.data[i] *= scale;
  }
  const magnitude = createImage(gray.width, gray.height, 1);
  const direction = createImage(gray.width, gray.height, 1);
  for (let i = 0; i < gx.data.length; i++) {
    magnitude.data[i] = Math.hypot(gx.data[i], gy.data[i]);
    direction.data[i] = Math.atan2(gy.data[i], gx.data[i]);
  }
  return { gx, gy, magnitude, direction };
}
export function sobelEdges(img, threshold = 50) {
  const { magnitude } = gradients(img, "sobel");
  return mapImage(magnitude, (v) => (v >= threshold ? 255 : 0));
}
export function laplacian(img, eight = false) {
  return correlate(toGrayscale(img), eight ? LAPLACIAN_8 : LAPLACIAN_4);
}
export function laplacianOfGaussian(img, size = 5, sigma = 1.4) {
  const blurred = gaussianBlur(toGrayscale(img), size, sigma);
  return laplacian(blurred);
}
export function differenceOfGaussians(img, sigma1 = 1, sigma2 = 1.6) {
  const gray = toGrayscale(img);
  const size1 = Math.max(3, Math.ceil(sigma1 * 6) | 1);
  const size2 = Math.max(3, Math.ceil(sigma2 * 6) | 1);
  const a = gaussianBlur(gray, size1, sigma1);
  const b = gaussianBlur(gray, size2, sigma2);
  const out = createImage(gray.width, gray.height, 1);
  for (let i = 0; i < out.data.length; i++) out.data[i] = a.data[i] - b.data[i];
  return out;
}
export function nonMaxSuppression(magnitude, direction) {
  assertImage(magnitude);
  assertImage(direction);
  const out = createImage(magnitude.width, magnitude.height, 1);
  for (let y = 1; y < magnitude.height - 1; y++) {
    for (let x = 1; x < magnitude.width - 1; x++) {
      const angle = ((direction.data[y * magnitude.width + x] * 180) / Math.PI + 180) % 180;
      const m = magnitude.data[y * magnitude.width + x];
      let n1;
      let n2;
      if (angle < 22.5 || angle >= 157.5) {
        n1 = magnitude.data[y * magnitude.width + x - 1];
        n2 = magnitude.data[y * magnitude.width + x + 1];
      } else if (angle < 67.5) {
        n1 = magnitude.data[(y - 1) * magnitude.width + x + 1];
        n2 = magnitude.data[(y + 1) * magnitude.width + x - 1];
      } else if (angle < 112.5) {
        n1 = magnitude.data[(y - 1) * magnitude.width + x];
        n2 = magnitude.data[(y + 1) * magnitude.width + x];
      } else {
        n1 = magnitude.data[(y - 1) * magnitude.width + x - 1];
        n2 = magnitude.data[(y + 1) * magnitude.width + x + 1];
      }
      out.data[y * magnitude.width + x] = m >= n1 && m >= n2 ? m : 0;
    }
  }
  return out;
}
export function hysteresisThreshold(nms, low, high) {
  assertImage(nms);
  const w = nms.width;
  const h = nms.height;
  const out = createImage(w, h, 1);
  const stack = [];
  for (let i = 0; i < nms.data.length; i++) {
    if (nms.data[i] >= high) {
      out.data[i] = 255;
      stack.push(i);
    }
  }
  while (stack.length > 0) {
    const i = stack.pop();
    const x = i % w;
    const y = Math.floor(i / w);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (out.data[j] === 0 && nms.data[j] >= low) {
          out.data[j] = 255;
          stack.push(j);
        }
      }
    }
  }
  return out;
}
export function cannyLite(img, options = {}) {
  const low = options.low ?? 30;
  const high = options.high ?? 90;
  const sigma = options.sigma ?? 1;
  const size = options.size ?? 5;
  const blurred = gaussianBlur(toGrayscale(img), size, sigma);
  const { magnitude, direction } = gradients(blurred, "sobel");
  const nms = nonMaxSuppression(magnitude, direction);
  const edges = hysteresisThreshold(nms, low, high);
  return { edges, magnitude, direction, nms };
}
export function zeroCrossings(img, threshold = 5) {
  const log = laplacianOfGaussian(img);
  const out = createImage(log.width, log.height, 1);
  for (let y = 1; y < log.height - 1; y++) {
    for (let x = 1; x < log.width - 1; x++) {
      const v = log.data[y * log.width + x];
      const neighbors = [
        log.data[y * log.width + x - 1], log.data[y * log.width + x + 1],
        log.data[(y - 1) * log.width + x], log.data[(y + 1) * log.width + x],
      ];
      for (const n of neighbors) {
        if ((v > 0 && n < 0) || (v < 0 && n > 0)) {
          if (Math.abs(v - n) >= threshold) out.data[y * log.width + x] = 255;
        }
      }
    }
  }
  return out;
}
function structuringOffsets(size, shape) {
  const half = Math.floor(size / 2);
  const offsets = [];
  for (let dy = -half; dy <= half; dy++) {
    for (let dx = -half; dx <= half; dx++) {
      if (shape === "cross" && dx !== 0 && dy !== 0) continue;
      if (shape === "ellipse" && (dx * dx + dy * dy) > half * half + 0.5) continue;
      offsets.push([dx, dy]);
    }
  }
  return offsets;
}
export function erode(img, size = 3, shape = "rect") {
  const gray = toGrayscale(img);
  const offsets = structuringOffsets(size, shape);
  const out = createImage(gray.width, gray.height, 1);
  for (let y = 0; y < gray.height; y++) {
    for (let x = 0; x < gray.width; x++) {
      let m = Infinity;
      for (const [dx, dy] of offsets) {
        const v = sampleClamp(gray, x + dx, y + dy);
        if (v < m) m = v;
      }
      out.data[y * gray.width + x] = m;
    }
  }
  return out;
}
export function dilate(img, size = 3, shape = "rect") {
  const gray = toGrayscale(img);
  const offsets = structuringOffsets(size, shape);
  const out = createImage(gray.width, gray.height, 1);
  for (let y = 0; y < gray.height; y++) {
    for (let x = 0; x < gray.width; x++) {
      let m = -Infinity;
      for (const [dx, dy] of offsets) {
        const v = sampleClamp(gray, x + dx, y + dy);
        if (v > m) m = v;
      }
      out.data[y * gray.width + x] = m;
    }
  }
  return out;
}
export function morphOpen(img, size = 3, shape = "rect") {
  return dilate(erode(img, size, shape), size, shape);
}
export function morphClose(img, size = 3, shape = "rect") {
  return erode(dilate(img, size, shape), size, shape);
}
export function morphGradient(img, size = 3, shape = "rect") {
  const d = dilate(img, size, shape);
  const e = erode(img, size, shape);
  const out = createImage(d.width, d.height, 1);
  for (let i = 0; i < out.data.length; i++) out.data[i] = d.data[i] - e.data[i];
  return out;
}
export function topHat(img, size = 5, shape = "rect") {
  const gray = toGrayscale(img);
  const opened = morphOpen(gray, size, shape);
  const out = createImage(gray.width, gray.height, 1);
  for (let i = 0; i < out.data.length; i++) out.data[i] = clamp255(gray.data[i] - opened.data[i]);
  return out;
}
export function blackHat(img, size = 5, shape = "rect") {
  const gray = toGrayscale(img);
  const closed = morphClose(gray, size, shape);
  const out = createImage(gray.width, gray.height, 1);
  for (let i = 0; i < out.data.length; i++) out.data[i] = clamp255(closed.data[i] - gray.data[i]);
  return out;
}
export function skeletonize(img, maxIter = 200) {
  const gray = toGrayscale(img);
  const w = gray.width;
  const h = gray.height;
  const cur = new Uint8Array(w * h);
  for (let i = 0; i < cur.length; i++) cur[i] = gray.data[i] > 127 ? 1 : 0;
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : cur[y * w + x]);
  for (let iter = 0; iter < maxIter; iter++) {
    let changed = false;
    for (let step = 0; step < 2; step++) {
      const toRemove = [];
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          if (!at(x, y)) continue;
          const p2 = at(x, y - 1);
          const p3 = at(x + 1, y - 1);
          const p4 = at(x + 1, y);
          const p5 = at(x + 1, y + 1);
          const p6 = at(x, y + 1);
          const p7 = at(x - 1, y + 1);
          const p8 = at(x - 1, y);
          const p9 = at(x - 1, y - 1);
          const seq = [p2, p3, p4, p5, p6, p7, p8, p9];
          const sum = seq.reduce((a, b) => a + b, 0);
          if (sum < 2 || sum > 6) continue;
          let transitions = 0;
          for (let i = 0; i < 8; i++) if (seq[i] === 0 && seq[(i + 1) % 8] === 1) transitions++;
          if (transitions !== 1) continue;
          if (step === 0) {
            if (p2 * p4 * p6 !== 0) continue;
            if (p4 * p6 * p8 !== 0) continue;
          } else {
            if (p2 * p4 * p8 !== 0) continue;
            if (p2 * p6 * p8 !== 0) continue;
          }
          toRemove.push(y * w + x);
        }
      }
      for (const i of toRemove) {
        cur[i] = 0;
        changed = true;
      }
    }
    if (!changed) break;
  }
  const out = createImage(w, h, 1);
  for (let i = 0; i < cur.length; i++) out.data[i] = cur[i] ? 255 : 0;
  return out;
}
export function distanceTransform(img) {
  const gray = toGrayscale(img);
  const w = gray.width;
  const h = gray.height;
  const dist = new Float64Array(w * h);
  const INF = 1e9;
  for (let i = 0; i < dist.length; i++) dist[i] = gray.data[i] > 127 ? INF : 0;
  const d1 = 1;
  const d2 = Math.SQRT2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (dist[i] === 0) continue;
      if (x > 0) dist[i] = Math.min(dist[i], dist[i - 1] + d1);
      if (y > 0) dist[i] = Math.min(dist[i], dist[i - w] + d1);
      if (x > 0 && y > 0) dist[i] = Math.min(dist[i], dist[i - w - 1] + d2);
      if (x < w - 1 && y > 0) dist[i] = Math.min(dist[i], dist[i - w + 1] + d2);
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (dist[i] === 0) continue;
      if (x < w - 1) dist[i] = Math.min(dist[i], dist[i + 1] + d1);
      if (y < h - 1) dist[i] = Math.min(dist[i], dist[i + w] + d1);
      if (x < w - 1 && y < h - 1) dist[i] = Math.min(dist[i], dist[i + w + 1] + d2);
      if (x > 0 && y < h - 1) dist[i] = Math.min(dist[i], dist[i + w - 1] + d2);
    }
  }
  const out = createImage(w, h, 1);
  for (let i = 0; i < dist.length; i++) out.data[i] = dist[i] >= INF ? 0 : dist[i];
  return out;
}
export function claheLite(img, tilesX = 4, tilesY = 4, clipLimit = 40) {
  const gray = toGrayscale(img);
  const out = createImage(gray.width, gray.height, 1);
  const tileW = Math.ceil(gray.width / tilesX);
  const tileH = Math.ceil(gray.height / tilesY);
  const luts = [];
  for (let ty = 0; ty < tilesY; ty++) {
    luts.push([]);
    for (let tx = 0; tx < tilesX; tx++) {
      const hist = new Float64Array(256);
      let n = 0;
      for (let y = ty * tileH; y < Math.min(gray.height, (ty + 1) * tileH); y++) {
        for (let x = tx * tileW; x < Math.min(gray.width, (tx + 1) * tileW); x++) {
          hist[clamp(Math.round(gray.data[y * gray.width + x]), 0, 255)]++;
          n++;
        }
      }
      let excess = 0;
      const clip = Math.max(1, (clipLimit / 255) * n);
      for (let i = 0; i < 256; i++) {
        if (hist[i] > clip) {
          excess += hist[i] - clip;
          hist[i] = clip;
        }
      }
      for (let i = 0; i < 256; i++) hist[i] += excess / 256;
      const lut = new Float32Array(256);
      let acc = 0;
      for (let i = 0; i < 256; i++) {
        acc += hist[i];
        lut[i] = n === 0 ? i : (acc / n) * 255;
      }
      luts[ty].push(lut);
    }
  }
  for (let y = 0; y < gray.height; y++) {
    for (let x = 0; x < gray.width; x++) {
      const tx = Math.min(tilesX - 1, Math.floor(x / tileW));
      const ty = Math.min(tilesY - 1, Math.floor(y / tileH));
      const v = clamp(Math.round(gray.data[y * gray.width + x]), 0, 255);
      out.data[y * gray.width + x] = luts[ty][tx][v];
    }
  }
  return out;
}
export function gaborKernel(size, sigma, theta, lambda, gamma = 0.5, psi = 0) {
  const half = Math.floor(size / 2);
  const data = new Float64Array(size * size);
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);
  for (let y = -half; y <= half; y++) {
    for (let x = -half; x <= half; x++) {
      const xp = x * cosT + y * sinT;
      const yp = -x * sinT + y * cosT;
      const env = Math.exp(-(xp * xp + gamma * gamma * yp * yp) / (2 * sigma * sigma));
      data[(y + half) * size + (x + half)] = env * Math.cos((2 * Math.PI * xp) / lambda + psi);
    }
  }
  return { width: size, height: size, data };
}
export function gaborFilter(img, theta = 0, lambda = 6) {
  const k = gaborKernel(9, 3, theta, lambda);
  return correlate(toGrayscale(img), k);
}
export function structureTensor(img, sigma = 1.5) {
  const { gx, gy } = gradients(gaussianBlur(toGrayscale(img), 5, 1), "sobel");
  const ixx = createImage(gx.width, gx.height, 1);
  const iyy = createImage(gx.width, gx.height, 1);
  const ixy = createImage(gx.width, gx.height, 1);
  for (let i = 0; i < gx.data.length; i++) {
    ixx.data[i] = gx.data[i] * gx.data[i];
    iyy.data[i] = gy.data[i] * gy.data[i];
    ixy.data[i] = gx.data[i] * gy.data[i];
  }
  const size = Math.max(3, Math.ceil(sigma * 4) | 1);
  return {
    sxx: gaussianBlur(ixx, size, sigma),
    syy: gaussianBlur(iyy, size, sigma),
    sxy: gaussianBlur(ixy, size, sigma),
  };
}
export function edgeDensity(img, threshold = 50) {
  const edges = sobelEdges(img, threshold);
  let count = 0;
  for (const v of edges.data) if (v > 0) count++;
  return count / edges.data.length;
}
export function normalizedEdgeMap(img) {
  const { magnitude } = gradients(img, "sobel");
  return normalizeMinMax(magnitude, 0, 255);
}
