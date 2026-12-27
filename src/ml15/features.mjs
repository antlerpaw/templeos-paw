import {
  assertImage, clamp, createImage, idx, makeRng, sampleBilinear, sampleClamp,
  toGrayscale, cropImage, resizeBilinear, normalizeZScore,
} from "./tensor.mjs";
import { gaussianBlur, gradients, structureTensor, differenceOfGaussians } from "./filters.mjs";

export function harrisResponse(img, options = {}) {
  const k = options.k ?? 0.04;
  const sigma = options.sigma ?? 1.5;
  const { sxx, syy, sxy } = structureTensor(img, sigma);
  const out = createImage(sxx.width, sxx.height, 1);
  for (let i = 0; i < out.data.length; i++) {
    const det = sxx.data[i] * syy.data[i] - sxy.data[i] * sxy.data[i];
    const trace = sxx.data[i] + syy.data[i];
    out.data[i] = det - k * trace * trace;
  }
  return out;
}
export function shiTomasiResponse(img, sigma = 1.5) {
  const { sxx, syy, sxy } = structureTensor(img, sigma);
  const out = createImage(sxx.width, sxx.height, 1);
  for (let i = 0; i < out.data.length; i++) {
    const a = sxx.data[i];
    const b = sxy.data[i];
    const c = syy.data[i];
    const trace = a + c;
    const disc = Math.sqrt(Math.max(0, ((a - c) / 2) ** 2 + b * b));
    out.data[i] = trace / 2 - disc;
  }
  return out;
}
export function findLocalMaxima(response, options = {}) {
  assertImage(response);
  const thresholdRatio = options.thresholdRatio ?? 0.01;
  const minDistance = options.minDistance ?? 5;
  const maxPoints = options.maxPoints ?? 200;
  const border = options.border ?? 2;
  let maxVal = -Infinity;
  for (const v of response.data) if (v > maxVal) maxVal = v;
  const threshold = options.threshold ?? maxVal * thresholdRatio;
  const candidates = [];
  for (let y = border; y < response.height - border; y++) {
    for (let x = border; x < response.width - border; x++) {
      const v = response.data[y * response.width + x];
      if (v < threshold) continue;
      let isMax = true;
      for (let dy = -1; dy <= 1 && isMax; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (response.data[(y + dy) * response.width + (x + dx)] > v) isMax = false;
        }
      }
      if (isMax) candidates.push({ x, y, response: v });
    }
  }
  candidates.sort((a, b) => b.response - a.response);
  const selected = [];
  for (const cand of candidates) {
    let ok = true;
    for (const sel of selected) {
      if (Math.hypot(cand.x - sel.x, cand.y - sel.y) < minDistance) {
        ok = false;
        break;
      }
    }
    if (ok) selected.push(cand);
    if (selected.length >= maxPoints) break;
  }
  return selected;
}
export function harrisCorners(img, options = {}) {
  const response = harrisResponse(img, options);
  const points = findLocalMaxima(response, options);
  return points.map((p) => ({ ...p, type: "harris" }));
}
export function goodFeaturesToTrack(img, options = {}) {
  const response = shiTomasiResponse(img, options.sigma ?? 1.5);
  const points = findLocalMaxima(response, options);
  return points.map((p) => ({ ...p, type: "shi-tomasi" }));
}
export function refineCornerSubpix(img, point, windowSize = 5, iterations = 10) {
  const gray = toGrayscale(img);
  const { gx, gy } = gradients(gaussianBlur(gray, 3, 1), "sobel");
  let cx = point.x;
  let cy = point.y;
  const half = Math.floor(windowSize / 2);
  for (let iter = 0; iter < iterations; iter++) {
    let a11 = 0;
    let a12 = 0;
    let a22 = 0;
    let b1 = 0;
    let b2 = 0;
    const ix = Math.round(cx);
    const iy = Math.round(cy);
    for (let dy = -half; dy <= half; dy++) {
      for (let dx = -half; dx <= half; dx++) {
        const x = ix + dx;
        const y = iy + dy;
        if (x < 0 || y < 0 || x >= gray.width || y >= gray.height) continue;
        const gxv = gx.data[y * gray.width + x];
        const gyv = gy.data[y * gray.width + x];
        a11 += gxv * gxv;
        a12 += gxv * gyv;
        a22 += gyv * gyv;
        b1 += gxv * gxv * x + gxv * gyv * y;
        b2 += gxv * gyv * x + gyv * gyv * y;
      }
    }
    const det = a11 * a22 - a12 * a12;
    if (Math.abs(det) < 1e-9) break;
    const nx = (a22 * b1 - a12 * b2) / det;
    const ny = (-a12 * b1 + a11 * b2) / det;
    if (Math.hypot(nx - cx, ny - cy) < 0.01) {
      cx = nx;
      cy = ny;
      break;
    }
    cx = nx;
    cy = ny;
  }
  return { x: cx, y: cy };
}
const FAST_CIRCLE = [
  [0, -3], [1, -3], [2, -2], [3, -1], [3, 0], [3, 1], [2, 2], [1, 3],
  [0, 3], [-1, 3], [-2, 2], [-3, 1], [-3, 0], [-3, -1], [-2, -2], [-1, -3],
];
export function fastCorners(img, threshold = 20, nonMax = true) {
  const gray = toGrayscale(img);
  const scores = createImage(gray.width, gray.height, 1);
  const points = [];
  for (let y = 3; y < gray.height - 3; y++) {
    for (let x = 3; x < gray.width - 3; x++) {
      const center = gray.data[y * gray.width + x];
      const circle = FAST_CIRCLE.map(([dx, dy]) => gray.data[(y + dy) * gray.width + (x + dx)]);
      const brighter = circle.map((v) => v > center + threshold);
      const darker = circle.map((v) => v < center - threshold);
      const hasArc = (flags) => {
        const doubled = flags.concat(flags);
        let run = 0;
        for (const f of doubled) {
          run = f ? run + 1 : 0;
          if (run >= 9) return true;
        }
        return false;
      };
      if (hasArc(brighter) || hasArc(darker)) {
        let score = 0;
        for (const v of circle) score += Math.abs(v - center);
        scores.data[y * gray.width + x] = score;
        points.push({ x, y, response: score, type: "fast" });
      }
    }
  }
  if (!nonMax) return points;
  return points.filter((p) => {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        if (scores.data[(p.y + dy) * gray.width + (p.x + dx)] > p.response) return false;
      }
    }
    return true;
  });
}
export function blobDetection(img, options = {}) {
  const sigmas = options.sigmas ?? [1, 1.6, 2.5, 4];
  const threshold = options.threshold ?? 8;
  const gray = toGrayscale(img);
  const responses = sigmas.map((sigma, i) => {
    const next = sigmas[i + 1] ?? sigma * 1.6;
    const dog = differenceOfGaussians(gray, sigma, next);
    const scaled = createImage(dog.width, dog.height, 1);
    for (let j = 0; j < dog.data.length; j++) scaled.data[j] = Math.abs(dog.data[j]) * sigma;
    return scaled;
  });
  const blobs = [];
  for (let s = 0; s < responses.length; s++) {
    const resp = responses[s];
    for (let y = 2; y < gray.height - 2; y++) {
      for (let x = 2; x < gray.width - 2; x++) {
        const v = resp.data[y * gray.width + x];
        if (v < threshold) continue;
        let isMax = true;
        for (let ds = -1; ds <= 1 && isMax; ds++) {
          const layer = responses[s + ds];
          if (!layer) continue;
          for (let dy = -1; dy <= 1 && isMax; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (ds === 0 && dx === 0 && dy === 0) continue;
              if (layer.data[(y + dy) * gray.width + (x + dx)] > v) isMax = false;
            }
          }
        }
        if (isMax) blobs.push({ x, y, sigma: sigmas[s], radius: sigmas[s] * Math.SQRT2, response: v });
      }
    }
  }
  blobs.sort((a, b) => b.response - a.response);
  const kept = [];
  for (const blob of blobs) {
    let overlap = false;
    for (const other of kept) {
      if (Math.hypot(blob.x - other.x, blob.y - other.y) < Math.max(blob.radius, other.radius)) overlap = true;
    }
    if (!overlap) kept.push(blob);
    if (kept.length >= (options.maxBlobs ?? 50)) break;
  }
  return kept;
}
export function lbpImage(img, radius = 1, neighbors = 8) {
  const gray = toGrayscale(img);
  const out = createImage(gray.width, gray.height, 1);
  for (let y = 0; y < gray.height; y++) {
    for (let x = 0; x < gray.width; x++) {
      const center = gray.data[y * gray.width + x];
      let code = 0;
      for (let n = 0; n < neighbors; n++) {
        const angle = (2 * Math.PI * n) / neighbors;
        const sx = x + radius * Math.cos(angle);
        const sy = y - radius * Math.sin(angle);
        const v = sampleBilinear(gray, sx, sy);
        if (v >= center) code |= 1 << n;
      }
      out.data[y * gray.width + x] = code;
    }
  }
  return out;
}
export function lbpHistogram(img, radius = 1, neighbors = 8) {
  const lbp = lbpImage(img, radius, neighbors);
  const bins = 1 << neighbors;
  const hist = new Float64Array(bins);
  for (const v of lbp.data) hist[Math.round(v)]++;
  for (let i = 0; i < bins; i++) hist[i] /= lbp.data.length;
  return hist;
}
export function hogDescriptor(img, options = {}) {
  const cellSize = options.cellSize ?? 8;
  const bins = options.bins ?? 9;
  const gray = toGrayscale(img);
  const { gx, gy } = gradients(gray, "sobel");
  const cellsX = Math.floor(gray.width / cellSize);
  const cellsY = Math.floor(gray.height / cellSize);
  const cells = [];
  for (let cy = 0; cy < cellsY; cy++) {
    cells.push([]);
    for (let cx = 0; cx < cellsX; cx++) {
      const hist = new Float64Array(bins);
      for (let y = cy * cellSize; y < (cy + 1) * cellSize; y++) {
        for (let x = cx * cellSize; x < (cx + 1) * cellSize; x++) {
          const i = y * gray.width + x;
          const mag = Math.hypot(gx.data[i], gy.data[i]);
          let angle = (Math.atan2(gy.data[i], gx.data[i]) * 180) / Math.PI;
          if (angle < 0) angle += 180;
          if (angle >= 180) angle -= 180;
          const binPos = (angle / 180) * bins;
          const bin0 = Math.floor(binPos) % bins;
          const bin1 = (bin0 + 1) % bins;
          const frac = binPos - Math.floor(binPos);
          hist[bin0] += mag * (1 - frac);
          hist[bin1] += mag * frac;
        }
      }
      cells[cy].push(hist);
    }
  }
  const descriptor = [];
  const blockCells = options.blockCells ?? 2;
  for (let by = 0; by <= cellsY - blockCells; by++) {
    for (let bx = 0; bx <= cellsX - blockCells; bx++) {
      const block = [];
      for (let dy = 0; dy < blockCells; dy++) {
        for (let dx = 0; dx < blockCells; dx++) {
          for (const v of cells[by + dy][bx + dx]) block.push(v);
        }
      }
      let norm = 0;
      for (const v of block) norm += v * v;
      norm = Math.sqrt(norm + 1e-6);
      for (let i = 0; i < block.length; i++) {
        block[i] = Math.min(block[i] / norm, 0.2);
      }
      let norm2 = 0;
      for (const v of block) norm2 += v * v;
      norm2 = Math.sqrt(norm2 + 1e-6);
      for (const v of block) descriptor.push(v / norm2);
    }
  }
  if (descriptor.length === 0) {
    for (let cy = 0; cy < cellsY; cy++) {
      for (let cx = 0; cx < cellsX; cx++) {
        for (const v of cells[cy][cx]) descriptor.push(v);
      }
    }
  }
  return Float64Array.from(descriptor);
}
export function patchDescriptor(img, point, patchSize = 16, outSize = 8) {
  const gray = toGrayscale(img);
  const half = Math.floor(patchSize / 2);
  const patch = cropImage(gray, Math.round(point.x) - half, Math.round(point.y) - half, patchSize, patchSize);
  const small = resizeBilinear(patch, outSize, outSize);
  const normed = normalizeZScore(small);
  const desc = new Float64Array(outSize * outSize);
  for (let i = 0; i < desc.length; i++) desc[i] = normed.data[i];
  let norm = 0;
  for (const v of desc) norm += v * v;
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < desc.length; i++) desc[i] /= norm;
  return desc;
}
export function briefDescriptor(img, point, options = {}) {
  const gray = gaussianBlur(toGrayscale(img), 5, 1.5);
  const patchSize = options.patchSize ?? 31;
  const bits = options.bits ?? 128;
  const rng = makeRng(options.seed ?? 42);
  const half = Math.floor(patchSize / 2);
  const pairs = [];
  for (let i = 0; i < bits; i++) {
    pairs.push({
      x1: rng.gaussian(0, half / 2), y1: rng.gaussian(0, half / 2),
      x2: rng.gaussian(0, half / 2), y2: rng.gaussian(0, half / 2),
    });
  }
  const bytes = new Uint8Array(Math.ceil(bits / 8));
  pairs.forEach((p, i) => {
    const v1 = sampleBilinear(gray, point.x + clamp(p.x1, -half, half), point.y + clamp(p.y1, -half, half));
    const v2 = sampleBilinear(gray, point.x + clamp(p.x2, -half, half), point.y + clamp(p.y2, -half, half));
    if (v1 < v2) bytes[Math.floor(i / 8)] |= 1 << (i % 8);
  });
  return bytes;
}
export function hammingDistance(a, b) {
  let dist = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    let v = a[i] ^ b[i];
    while (v) {
      dist += v & 1;
      v >>= 1;
    }
  }
  return dist;
}
export function euclideanDistance(a, b) {
  let s = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) s += (a[i] - b[i]) ** 2;
  return Math.sqrt(s);
}
export function describeKeypoints(img, keypoints, method = "patch") {
  return keypoints.map((kp) => {
    let descriptor;
    if (method === "brief") descriptor = briefDescriptor(img, kp);
    else if (method === "hog") {
      const patch = cropImage(toGrayscale(img), Math.round(kp.x) - 16, Math.round(kp.y) - 16, 32, 32);
      descriptor = hogDescriptor(patch, { cellSize: 8 });
    } else descriptor = patchDescriptor(img, kp);
    return { ...kp, descriptor };
  });
}
export function matchDescriptors(descA, descB, options = {}) {
  const ratio = options.ratio ?? 0.75;
  const binary = options.binary ?? false;
  const distFn = binary ? hammingDistance : euclideanDistance;
  const matches = [];
  for (let i = 0; i < descA.length; i++) {
    let best = Infinity;
    let second = Infinity;
    let bestJ = -1;
    for (let j = 0; j < descB.length; j++) {
      const d = distFn(descA[i], descB[j]);
      if (d < best) {
        second = best;
        best = d;
        bestJ = j;
      } else if (d < second) second = d;
    }
    if (bestJ >= 0 && best < ratio * second) {
      matches.push({ queryIdx: i, trainIdx: bestJ, distance: best, secondDistance: second });
    }
  }
  if (options.crossCheck) {
    const reverse = matchDescriptors(descB, descA, { ...options, crossCheck: false });
    const reverseSet = new Set(reverse.map((m) => `${m.trainIdx}:${m.queryIdx}`));
    return matches.filter((m) => reverseSet.has(`${m.queryIdx}:${m.trainIdx}`));
  }
  matches.sort((a, b) => a.distance - b.distance);
  return matches;
}
export function dominantOrientation(img, point, radius = 8) {
  const gray = toGrayscale(img);
  const { gx, gy } = gradients(gray, "sobel");
  const bins = new Float64Array(36);
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const x = Math.round(point.x) + dx;
      const y = Math.round(point.y) + dy;
      if (x < 0 || y < 0 || x >= gray.width || y >= gray.height) continue;
      const i = y * gray.width + x;
      const mag = Math.hypot(gx.data[i], gy.data[i]);
      const weight = Math.exp(-(dx * dx + dy * dy) / (2 * (radius / 2) ** 2));
      let angle = (Math.atan2(gy.data[i], gx.data[i]) * 180) / Math.PI;
      if (angle < 0) angle += 360;
      bins[Math.floor(angle / 10) % 36] += mag * weight;
    }
  }
  let best = 0;
  for (let i = 1; i < 36; i++) if (bins[i] > bins[best]) best = i;
  return best * 10 + 5;
}
export function estimateAffineRansac(srcPoints, dstPoints, options = {}) {
  const iterations = options.iterations ?? 200;
  const threshold = options.threshold ?? 3;
  const rng = makeRng(options.seed ?? 3);
  const n = srcPoints.length;
  if (n < 3) throw new RangeError("need at least 3 point pairs");
  let bestInliers = [];
  let bestModel = null;
  for (let iter = 0; iter < iterations; iter++) {
    const sampleIdx = new Set();
    while (sampleIdx.size < 3) sampleIdx.add(Math.floor(rng.next() * n));
    const idxs = [...sampleIdx];
    const model = affineFrom3Points(
      idxs.map((i) => srcPoints[i]),
      idxs.map((i) => dstPoints[i]),
    );
    if (!model) continue;
    const inliers = [];
    for (let i = 0; i < n; i++) {
      const pred = applyAffine(model, srcPoints[i]);
      if (Math.hypot(pred.x - dstPoints[i].x, pred.y - dstPoints[i].y) <= threshold) inliers.push(i);
    }
    if (inliers.length > bestInliers.length) {
      bestInliers = inliers;
      bestModel = model;
    }
  }
  if (bestInliers.length >= 3) {
    const refined = affineLeastSquares(
      bestInliers.map((i) => srcPoints[i]),
      bestInliers.map((i) => dstPoints[i]),
    );
    if (refined) bestModel = refined;
  }
  return { model: bestModel, inliers: bestInliers, inlierRatio: bestInliers.length / n };
}
export function affineFrom3Points(src, dst) {
  const [p1, p2, p3] = src;
  const det = (p2.x - p1.x) * (p3.y - p1.y) - (p3.x - p1.x) * (p2.y - p1.y);
  if (Math.abs(det) < 1e-9) return null;
  const solve = (vals) => {
    const d1 = vals[1] - vals[0];
    const d2 = vals[2] - vals[0];
    const a = (d1 * (p3.y - p1.y) - d2 * (p2.y - p1.y)) / det;
    const b = ((p2.x - p1.x) * d2 - (p3.x - p1.x) * d1) / det;
    const t = vals[0] - a * p1.x - b * p1.y;
    return [a, b, t];
  };
  const [a, b, tx] = solve(dst.map((p) => p.x));
  const [c, d, ty] = solve(dst.map((p) => p.y));
  return [a, b, tx, c, d, ty];
}
export function affineLeastSquares(src, dst) {
  const n = src.length;
  let sxx = 0;
  let sxy = 0;
  let sx = 0;
  let syy = 0;
  let sy = 0;
  for (const p of src) {
    sxx += p.x * p.x;
    sxy += p.x * p.y;
    sx += p.x;
    syy += p.y * p.y;
    sy += p.y;
  }
  const ata = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]];
  const solveFor = (vals) => {
    const atb = [0, 0, 0];
    src.forEach((p, i) => {
      atb[0] += p.x * vals[i];
      atb[1] += p.y * vals[i];
      atb[2] += vals[i];
    });
    return solve3x3(ata, atb);
  };
  const rowX = solveFor(dst.map((p) => p.x));
  const rowY = solveFor(dst.map((p) => p.y));
  if (!rowX || !rowY) return null;
  return [...rowX, ...rowY];
}
export function solve3x3(matrix, vector) {
  const a = matrix.map((row, i) => [...row, vector[i]]);
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let row = col + 1; row < 3; row++) {
      if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    }
    if (Math.abs(a[pivot][col]) < 1e-12) return null;
    const tmp = a[col];
    a[col] = a[pivot];
    a[pivot] = tmp;
    for (let row = 0; row < 3; row++) {
      if (row === col) continue;
      const factor = a[row][col] / a[col][col];
      for (let k = col; k < 4; k++) a[row][k] -= factor * a[col][k];
    }
  }
  return [a[0][3] / a[0][0], a[1][3] / a[1][1], a[2][3] / a[2][2]];
}
export function applyAffine(model, point) {
  return {
    x: model[0] * point.x + model[1] * point.y + model[2],
    y: model[3] * point.x + model[4] * point.y + model[5],
  };
}
export function colorHistogram(img, bins = 8) {
  assertImage(img);
  const channels = img.channels;
  const totalBins = Math.pow(bins, channels);
  const hist = new Float64Array(totalBins);
  const n = img.width * img.height;
  for (let i = 0; i < n; i++) {
    let index = 0;
    for (let c = 0; c < channels; c++) {
      const v = clamp(Math.round(img.data[i * channels + c]), 0, 255);
      const b = Math.min(bins - 1, Math.floor((v / 256) * bins));
      index = index * bins + b;
    }
    hist[index]++;
  }
  for (let i = 0; i < totalBins; i++) hist[i] /= n;
  return hist;
}
export function histogramIntersection(a, b) {
  let s = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) s += Math.min(a[i], b[i]);
  return s;
}
export function chiSquareDistance(a, b) {
  let s = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const denom = a[i] + b[i];
    if (denom > 0) s += ((a[i] - b[i]) ** 2) / denom;
  }
  return s / 2;
}
export function edgeOrientationHistogram(img, bins = 18) {
  const { magnitude, direction } = gradients(img, "sobel");
  const hist = new Float64Array(bins);
  for (let i = 0; i < magnitude.data.length; i++) {
    let angle = direction.data[i];
    if (angle < 0) angle += Math.PI;
    const bin = Math.min(bins - 1, Math.floor((angle / Math.PI) * bins));
    hist[bin] += magnitude.data[i];
  }
  let sum = 0;
  for (const v of hist) sum += v;
  if (sum > 0) for (let i = 0; i < bins; i++) hist[i] /= sum;
  return hist;
}
export function haarLikeFeatures(img, rects) {
  const gray = toGrayscale(img);
  const results = [];
  for (const rect of rects) {
    let pos = 0;
    let neg = 0;
    let posN = 0;
    let negN = 0;
    for (let y = rect.y; y < rect.y + rect.height; y++) {
      for (let x = rect.x; x < rect.x + rect.width; x++) {
        if (x < 0 || y < 0 || x >= gray.width || y >= gray.height) continue;
        const v = gray.data[y * gray.width + x];
        const leftHalf = x - rect.x < rect.width / 2;
        if (rect.type === "vertical") {
          if (leftHalf) { pos += v; posN++; } else { neg += v; negN++; }
        } else {
          const topHalf = y - rect.y < rect.height / 2;
          if (topHalf) { pos += v; posN++; } else { neg += v; negN++; }
        }
      }
    }
    results.push((posN ? pos / posN : 0) - (negN ? neg / negN : 0));
  }
  return results;
}
