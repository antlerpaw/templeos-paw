import {
  assertImage, clamp, clamp255, createImage, histogram, idx, makeRng,
  sampleClamp, toGrayscale, toRGB, integralImage, integralSum, mapImage,
} from "./tensor.mjs";
import { gaussianBlur, dilate, erode, distanceTransform } from "./filters.mjs";

export function threshold(img, value, maxValue = 255, invert = false) {
  const gray = toGrayscale(img);
  const out = createImage(gray.width, gray.height, 1);
  for (let i = 0; i < gray.data.length; i++) {
    const above = gray.data[i] > value;
    out.data[i] = above !== invert ? maxValue : 0;
  }
  return out;
}
export function thresholdRange(img, lo, hi) {
  const gray = toGrayscale(img);
  const out = createImage(gray.width, gray.height, 1);
  for (let i = 0; i < gray.data.length; i++) {
    out.data[i] = gray.data[i] >= lo && gray.data[i] <= hi ? 255 : 0;
  }
  return out;
}
export function otsuThresholdValue(img) {
  const gray = toGrayscale(img);
  const hist = histogram(gray, 256, 0);
  const total = gray.width * gray.height;
  let sumAll = 0;
  for (let i = 0; i < 256; i++) sumAll += i * hist[i];
  let sumB = 0;
  let weightB = 0;
  let best = -1;
  let bestT = 0;
  for (let t = 0; t < 256; t++) {
    weightB += hist[t];
    if (weightB === 0) continue;
    const weightF = total - weightB;
    if (weightF === 0) break;
    sumB += t * hist[t];
    const meanB = sumB / weightB;
    const meanF = (sumAll - sumB) / weightF;
    const between = weightB * weightF * (meanB - meanF) * (meanB - meanF);
    if (between > best) {
      best = between;
      bestT = t;
    }
  }
  return bestT;
}
export function otsu(img, invert = false) {
  const t = otsuThresholdValue(img);
  return { threshold: t, mask: threshold(img, t, 255, invert) };
}
export function multiOtsu(img, classes = 3) {
  if (classes !== 3) throw new RangeError("multiOtsu lite supports 3 classes");
  const gray = toGrayscale(img);
  const hist = histogram(gray, 256, 0);
  const total = gray.width * gray.height;
  const prob = new Float64Array(256);
  for (let i = 0; i < 256; i++) prob[i] = hist[i] / total;
  let best = -1;
  let bestT1 = 0;
  let bestT2 = 128;
  const omega = new Float64Array(256);
  const mu = new Float64Array(256);
  let accW = 0;
  let accM = 0;
  for (let i = 0; i < 256; i++) {
    accW += prob[i];
    accM += i * prob[i];
    omega[i] = accW;
    mu[i] = accM;
  }
  const muTotal = accM;
  for (let t1 = 0; t1 < 254; t1++) {
    for (let t2 = t1 + 1; t2 < 255; t2++) {
      const w0 = omega[t1];
      const w1 = omega[t2] - omega[t1];
      const w2 = 1 - omega[t2];
      if (w0 <= 0 || w1 <= 0 || w2 <= 0) continue;
      const m0 = mu[t1] / w0;
      const m1 = (mu[t2] - mu[t1]) / w1;
      const m2 = (muTotal - mu[t2]) / w2;
      const between =
        w0 * (m0 - muTotal) ** 2 + w1 * (m1 - muTotal) ** 2 + w2 * (m2 - muTotal) ** 2;
      if (between > best) {
        best = between;
        bestT1 = t1;
        bestT2 = t2;
      }
    }
  }
  const labels = createImage(gray.width, gray.height, 1);
  for (let i = 0; i < gray.data.length; i++) {
    const v = gray.data[i];
    labels.data[i] = v <= bestT1 ? 0 : v <= bestT2 ? 1 : 2;
  }
  return { thresholds: [bestT1, bestT2], labels };
}
export function adaptiveThresholdMean(img, blockSize = 11, c = 5) {
  const gray = toGrayscale(img);
  const integral = integralImage(gray);
  const half = Math.floor(blockSize / 2);
  const out = createImage(gray.width, gray.height, 1);
  for (let y = 0; y < gray.height; y++) {
    for (let x = 0; x < gray.width; x++) {
      const x0 = Math.max(0, x - half);
      const y0 = Math.max(0, y - half);
      const x1 = Math.min(gray.width, x + half + 1);
      const y1 = Math.min(gray.height, y + half + 1);
      const mean = integralSum(integral, x0, y0, x1, y1) / ((x1 - x0) * (y1 - y0));
      out.data[y * gray.width + x] = gray.data[y * gray.width + x] > mean - c ? 255 : 0;
    }
  }
  return out;
}
export function adaptiveThresholdGaussian(img, blockSize = 11, c = 5) {
  const gray = toGrayscale(img);
  const blurred = gaussianBlur(gray, blockSize, blockSize / 4);
  const out = createImage(gray.width, gray.height, 1);
  for (let i = 0; i < gray.data.length; i++) {
    out.data[i] = gray.data[i] > blurred.data[i] - c ? 255 : 0;
  }
  return out;
}
export function triangleThreshold(img) {
  const gray = toGrayscale(img);
  const hist = histogram(gray, 256, 0);
  let peak = 0;
  for (let i = 1; i < 256; i++) if (hist[i] > hist[peak]) peak = i;
  let end = peak > 127 ? 0 : 255;
  while (end !== peak && hist[end] === 0) end += end < peak ? 1 : -1;
  const dx = end - peak;
  const dy = hist[end] - hist[peak];
  const norm = Math.hypot(dx, dy) || 1;
  let bestDist = -1;
  let bestT = peak;
  const step = end > peak ? 1 : -1;
  for (let t = peak; t !== end; t += step) {
    const dist = Math.abs(dy * t - dx * hist[t] + end * hist[peak] - hist[end] * peak) / norm;
    if (dist > bestDist) {
      bestDist = dist;
      bestT = t;
    }
  }
  return bestT;
}
export function kmeansSegment(img, k = 3, options = {}) {
  assertImage(img);
  const iterations = options.iterations ?? 30;
  const seed = options.seed ?? 7;
  const rng = makeRng(seed);
  const n = img.width * img.height;
  const channels = img.channels;
  const centers = [];
  const first = Math.floor(rng.next() * n);
  centers.push(pixelVector(img, first));
  while (centers.length < k) {
    const distances = new Float64Array(n);
    let total = 0;
    for (let i = 0; i < n; i++) {
      let best = Infinity;
      for (const c of centers) {
        const d = distSqVec(pixelVector(img, i), c);
        if (d < best) best = d;
      }
      distances[i] = best;
      total += best;
    }
    let r = rng.next() * total;
    let chosen = n - 1;
    for (let i = 0; i < n; i++) {
      r -= distances[i];
      if (r <= 0) {
        chosen = i;
        break;
      }
    }
    centers.push(pixelVector(img, chosen));
  }
  const labels = new Int32Array(n);
  let inertia = 0;
  for (let iter = 0; iter < iterations; iter++) {
    inertia = 0;
    for (let i = 0; i < n; i++) {
      const px = pixelVector(img, i);
      let best = Infinity;
      let bestK = 0;
      for (let c = 0; c < k; c++) {
        const d = distSqVec(px, centers[c]);
        if (d < best) {
          best = d;
          bestK = c;
        }
      }
      labels[i] = bestK;
      inertia += best;
    }
    const sums = centers.map(() => new Float64Array(channels));
    const counts = new Float64Array(k);
    for (let i = 0; i < n; i++) {
      counts[labels[i]]++;
      for (let c = 0; c < channels; c++) sums[labels[i]][c] += img.data[i * channels + c];
    }
    let moved = 0;
    for (let c = 0; c < k; c++) {
      if (counts[c] === 0) continue;
      for (let ch = 0; ch < channels; ch++) {
        const next = sums[c][ch] / counts[c];
        moved += Math.abs(next - centers[c][ch]);
        centers[c][ch] = next;
      }
    }
    if (moved < 1e-6) break;
  }
  const labelImage = createImage(img.width, img.height, 1);
  for (let i = 0; i < n; i++) labelImage.data[i] = labels[i];
  const quantized = createImage(img.width, img.height, channels);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < channels; c++) quantized.data[i * channels + c] = centers[labels[i]][c];
  }
  return { labels: labelImage, centers, quantized, inertia };
}
function pixelVector(img, i) {
  const v = [];
  for (let c = 0; c < img.channels; c++) v.push(img.data[i * img.channels + c]);
  return v;
}
function distSqVec(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2;
  return s;
}
export function connectedComponents(mask, connectivity = 8) {
  const gray = toGrayscale(mask);
  const w = gray.width;
  const h = gray.height;
  const labels = new Int32Array(w * h).fill(-1);
  const components = [];
  const dirs = connectivity === 4
    ? [[1, 0], [-1, 0], [0, 1], [0, -1]]
    : [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const start = y * w + x;
      if (gray.data[start] <= 127 || labels[start] !== -1) continue;
      const id = components.length;
      const stack = [start];
      labels[start] = id;
      const pixels = [];
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let sumX = 0;
      let sumY = 0;
      while (stack.length > 0) {
        const i = stack.pop();
        const cx = i % w;
        const cy = Math.floor(i / w);
        pixels.push(i);
        sumX += cx;
        sumY += cy;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
        for (const [dx, dy] of dirs) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const j = ny * w + nx;
          if (labels[j] === -1 && gray.data[j] > 127) {
            labels[j] = id;
            stack.push(j);
          }
        }
      }
      components.push({
        id,
        area: pixels.length,
        bbox: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 },
        centroid: { x: sumX / pixels.length, y: sumY / pixels.length },
        pixels,
      });
    }
  }
  const labelImage = createImage(w, h, 1);
  for (let i = 0; i < labels.length; i++) labelImage.data[i] = labels[i];
  return { labels: labelImage, components, count: components.length };
}
export function removeSmallComponents(mask, minArea) {
  const { labels, components } = connectedComponents(mask);
  const keep = new Set();
  for (const c of components) if (c.area >= minArea) keep.add(c.id);
  const out = createImage(mask.width, mask.height, 1);
  for (let i = 0; i < out.data.length; i++) out.data[i] = keep.has(labels.data[i]) ? 255 : 0;
  return out;
}
export function fillHoles(mask) {
  const gray = toGrayscale(mask);
  const w = gray.width;
  const h = gray.height;
  const outside = new Uint8Array(w * h);
  const stack = [];
  for (let x = 0; x < w; x++) {
    stack.push(x);
    stack.push((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    stack.push(y * w);
    stack.push(y * w + w - 1);
  }
  while (stack.length > 0) {
    const i = stack.pop();
    if (outside[i] || gray.data[i] > 127) continue;
    outside[i] = 1;
    const x = i % w;
    const y = Math.floor(i / w);
    if (x > 0) stack.push(i - 1);
    if (x < w - 1) stack.push(i + 1);
    if (y > 0) stack.push(i - w);
    if (y < h - 1) stack.push(i + w);
  }
  const out = createImage(w, h, 1);
  for (let i = 0; i < out.data.length; i++) out.data[i] = outside[i] ? 0 : 255;
  return out;
}
export function floodFill(img, seedX, seedY, tolerance = 10) {
  const gray = toGrayscale(img);
  const w = gray.width;
  const h = gray.height;
  const seedValue = gray.data[seedY * w + seedX];
  const out = createImage(w, h, 1);
  const visited = new Uint8Array(w * h);
  const stack = [seedY * w + seedX];
  while (stack.length > 0) {
    const i = stack.pop();
    if (visited[i]) continue;
    visited[i] = 1;
    if (Math.abs(gray.data[i] - seedValue) > tolerance) continue;
    out.data[i] = 255;
    const x = i % w;
    const y = Math.floor(i / w);
    if (x > 0) stack.push(i - 1);
    if (x < w - 1) stack.push(i + 1);
    if (y > 0) stack.push(i - w);
    if (y < h - 1) stack.push(i + w);
  }
  return out;
}
export function regionGrowing(img, seeds, tolerance = 15) {
  const gray = toGrayscale(img);
  const w = gray.width;
  const h = gray.height;
  const labels = createImage(w, h, 1);
  for (let i = 0; i < labels.data.length; i++) labels.data[i] = -1;
  const queue = [];
  seeds.forEach((s, id) => {
    const i = s.y * w + s.x;
    labels.data[i] = id;
    queue.push({ i, mean: gray.data[i], count: 1, id });
  });
  const means = seeds.map((s) => gray.data[s.y * w + s.x]);
  const counts = seeds.map(() => 1);
  let head = 0;
  while (head < queue.length) {
    const { i, id } = queue[head++];
    const x = i % w;
    const y = Math.floor(i / w);
    const neighbors = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const [dx, dy] of neighbors) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (labels.data[j] !== -1) continue;
      if (Math.abs(gray.data[j] - means[id]) <= tolerance) {
        labels.data[j] = id;
        counts[id]++;
        means[id] += (gray.data[j] - means[id]) / counts[id];
        queue.push({ i: j, id });
      }
    }
  }
  return { labels, means, counts };
}
export function watershedLite(img, markers) {
  const gray = toGrayscale(img);
  const w = gray.width;
  const h = gray.height;
  const labels = new Int32Array(w * h).fill(-1);
  const heap = [];
  const push = (priority, i, label) => {
    heap.push({ priority, i, label });
    let c = heap.length - 1;
    while (c > 0) {
      const p = Math.floor((c - 1) / 2);
      if (heap[p].priority <= heap[c].priority) break;
      const t = heap[p];
      heap[p] = heap[c];
      heap[c] = t;
      c = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length > 0) {
      heap[0] = last;
      let c = 0;
      for (;;) {
        const l = c * 2 + 1;
        const r = l + 1;
        let smallest = c;
        if (l < heap.length && heap[l].priority < heap[smallest].priority) smallest = l;
        if (r < heap.length && heap[r].priority < heap[smallest].priority) smallest = r;
        if (smallest === c) break;
        const t = heap[smallest];
        heap[smallest] = heap[c];
        heap[c] = t;
        c = smallest;
      }
    }
    return top;
  };
  for (let i = 0; i < w * h; i++) {
    const m = Math.round(markers.data[i * markers.channels]);
    if (m > 0) {
      labels[i] = m;
      push(gray.data[i], i, m);
    }
  }
  while (heap.length > 0) {
    const { i, label } = pop();
    const x = i % w;
    const y = Math.floor(i / w);
    const neighbors = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const [dx, dy] of neighbors) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (labels[j] === -1) {
        labels[j] = label;
        push(gray.data[j], j, label);
      }
    }
  }
  const labelImage = createImage(w, h, 1);
  for (let i = 0; i < labels.length; i++) labelImage.data[i] = labels[i];
  const boundaries = createImage(w, h, 1);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const l = labels[y * w + x];
      if (x + 1 < w && labels[y * w + x + 1] !== l) boundaries.data[y * w + x] = 255;
      if (y + 1 < h && labels[(y + 1) * w + x] !== l) boundaries.data[y * w + x] = 255;
    }
  }
  return { labels: labelImage, boundaries };
}
export function watershedFromMask(mask) {
  const filled = fillHoles(mask);
  const dist = distanceTransform(filled);
  let maxDist = 0;
  for (const v of dist.data) if (v > maxDist) maxDist = v;
  const sureFg = threshold(dist, maxDist * 0.5);
  const sureBg = dilate(filled, 5);
  const unknown = createImage(mask.width, mask.height, 1);
  for (let i = 0; i < unknown.data.length; i++) {
    unknown.data[i] = sureBg.data[i] > 0 && sureFg.data[i] === 0 ? 255 : 0;
  }
  const { labels, count } = connectedComponents(sureFg);
  const markers = createImage(mask.width, mask.height, 1);
  for (let i = 0; i < markers.data.length; i++) markers.data[i] = labels.data[i] + 1;
  for (let i = 0; i < markers.data.length; i++) if (unknown.data[i] > 0) markers.data[i] = 0;
  const inverted = mapImage(toGrayscale(mask), (v) => 255 - v);
  const result = watershedLite(inverted, markers);
  return { ...result, markerCount: count, distance: dist, sureForeground: sureFg };
}
export function grabCutLite(img, rect, iterations = 3) {
  const rgb = toRGB(img);
  let mask = createImage(rgb.width, rgb.height, 1);
  for (let y = 0; y < rgb.height; y++) {
    for (let x = 0; x < rgb.width; x++) {
      const inside = x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
      mask.data[y * rgb.width + x] = inside ? 255 : 0;
    }
  }
  for (let iter = 0; iter < iterations; iter++) {
    const fg = gaussianModel(rgb, mask, true);
    const bg = gaussianModel(rgb, mask, false);
    const next = createImage(rgb.width, rgb.height, 1);
    for (let y = 0; y < rgb.height; y++) {
      for (let x = 0; x < rgb.width; x++) {
        const outsideRect = x < rect.x || x >= rect.x + rect.width || y < rect.y || y >= rect.y + rect.height;
        if (outsideRect) {
          next.data[y * rgb.width + x] = 0;
          continue;
        }
        const px = [rgb.data[idx(rgb, x, y, 0)], rgb.data[idx(rgb, x, y, 1)], rgb.data[idx(rgb, x, y, 2)]];
        const scoreFg = logGaussian(px, fg);
        const scoreBg = logGaussian(px, bg);
        next.data[y * rgb.width + x] = scoreFg >= scoreBg ? 255 : 0;
      }
    }
    mask = next;
  }
  return mask;
}
function gaussianModel(img, mask, foreground) {
  const mean = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < img.width * img.height; i++) {
    const isFg = mask.data[i] > 127;
    if (isFg !== foreground) continue;
    for (let c = 0; c < 3; c++) mean[c] += img.data[i * 3 + c];
    n++;
  }
  if (n === 0) return { mean: [0, 0, 0], variance: [1000, 1000, 1000] };
  for (let c = 0; c < 3; c++) mean[c] /= n;
  const variance = [0, 0, 0];
  for (let i = 0; i < img.width * img.height; i++) {
    const isFg = mask.data[i] > 127;
    if (isFg !== foreground) continue;
    for (let c = 0; c < 3; c++) variance[c] += (img.data[i * 3 + c] - mean[c]) ** 2;
  }
  for (let c = 0; c < 3; c++) variance[c] = variance[c] / n + 25;
  return { mean, variance };
}
function logGaussian(px, model) {
  let s = 0;
  for (let c = 0; c < 3; c++) {
    const v = model.variance[c];
    s += -0.5 * Math.log(2 * Math.PI * v) - ((px[c] - model.mean[c]) ** 2) / (2 * v);
  }
  return s;
}
export function findContours(mask) {
  const gray = toGrayscale(mask);
  const w = gray.width;
  const h = gray.height;
  const visited = new Uint8Array(w * h);
  const contours = [];
  const dirs = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const start = y * w + x;
      if (gray.data[start] <= 127 || visited[start]) continue;
      const contour = [];
      let cx = x;
      let cy = y;
      let dir = 0;
      const maxSteps = w * h * 4 + 16;
      for (let step = 0; step < maxSteps; step++) {
        contour.push({ x: cx, y: cy });
        visited[cy * w + cx] = 1;
        let found = false;
        for (let k = 0; k < 8; k++) {
          const d = (dir + 6 + k) % 8;
          const nx = cx + dirs[d][0];
          const ny = cy + dirs[d][1];
          if (nx >= 0 && ny >= 0 && nx < w && ny < h && gray.data[ny * w + nx] > 127) {
            const isBoundary =
              sampleClamp(gray, nx + 1, ny) <= 127 || sampleClamp(gray, nx - 1, ny) <= 127 ||
              sampleClamp(gray, nx, ny + 1) <= 127 || sampleClamp(gray, nx, ny - 1) <= 127;
            if (!isBoundary && contour.length > 1) continue;
            cx = nx;
            cy = ny;
            dir = d;
            found = true;
            break;
          }
        }
        if (!found) break;
        if (cx === x && cy === y && contour.length > 2) break;
      }
      if (contour.length > 0) contours.push(contour);
      const { components } = connectedComponents(gray);
      for (const comp of components) {
        if (comp.pixels.includes(start)) {
          for (const p of comp.pixels) visited[p] = 1;
        }
      }
    }
  }
  return contours;
}
export function contourArea(contour) {
  let area = 0;
  for (let i = 0; i < contour.length; i++) {
    const a = contour[i];
    const b = contour[(i + 1) % contour.length];
    area += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area) / 2;
}
export function contourPerimeter(contour, closed = true) {
  let p = 0;
  const n = closed ? contour.length : contour.length - 1;
  for (let i = 0; i < n; i++) {
    const a = contour[i];
    const b = contour[(i + 1) % contour.length];
    p += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return p;
}
export function approxPolygon(contour, epsilon) {
  if (contour.length < 3) return contour.slice();
  const douglas = (pts) => {
    if (pts.length < 3) return pts;
    const first = pts[0];
    const last = pts[pts.length - 1];
    let maxDist = 0;
    let maxIdx = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const d = pointLineDistance(pts[i], first, last);
      if (d > maxDist) {
        maxDist = d;
        maxIdx = i;
      }
    }
    if (maxDist > epsilon) {
      const left = douglas(pts.slice(0, maxIdx + 1));
      const right = douglas(pts.slice(maxIdx));
      return left.slice(0, -1).concat(right);
    }
    return [first, last];
  };
  return douglas(contour);
}
function pointLineDistance(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  return Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / len;
}
export function convexHull(points) {
  const pts = points.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts;
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}
export function imageMoments(mask) {
  const gray = toGrayscale(mask);
  const m = {};
  for (let p = 0; p <= 3; p++) {
    for (let q = 0; q <= 3 - p; q++) {
      let sum = 0;
      for (let y = 0; y < gray.height; y++) {
        for (let x = 0; x < gray.width; x++) {
          const v = gray.data[y * gray.width + x] > 127 ? 1 : 0;
          sum += Math.pow(x, p) * Math.pow(y, q) * v;
        }
      }
      m[`m${p}${q}`] = sum;
    }
  }
  m.cx = m.m00 === 0 ? 0 : m.m10 / m.m00;
  m.cy = m.m00 === 0 ? 0 : m.m01 / m.m00;
  const central = (p, q) => {
    let sum = 0;
    for (let y = 0; y < gray.height; y++) {
      for (let x = 0; x < gray.width; x++) {
        const v = gray.data[y * gray.width + x] > 127 ? 1 : 0;
        sum += Math.pow(x - m.cx, p) * Math.pow(y - m.cy, q) * v;
      }
    }
    return sum;
  };
  m.mu20 = central(2, 0);
  m.mu02 = central(0, 2);
  m.mu11 = central(1, 1);
  m.mu30 = central(3, 0);
  m.mu03 = central(0, 3);
  m.mu21 = central(2, 1);
  m.mu12 = central(1, 2);
  const eta = (mu, p, q) => (m.m00 === 0 ? 0 : mu / Math.pow(m.m00, 1 + (p + q) / 2));
  m.eta20 = eta(m.mu20, 2, 0);
  m.eta02 = eta(m.mu02, 0, 2);
  m.eta11 = eta(m.mu11, 1, 1);
  m.eta30 = eta(m.mu30, 3, 0);
  m.eta03 = eta(m.mu03, 0, 3);
  m.eta21 = eta(m.mu21, 2, 1);
  m.eta12 = eta(m.mu12, 1, 2);
  return m;
}
export function huMoments(mask) {
  const m = imageMoments(mask);
  const h1 = m.eta20 + m.eta02;
  const h2 = (m.eta20 - m.eta02) ** 2 + 4 * m.eta11 ** 2;
  const h3 = (m.eta30 - 3 * m.eta12) ** 2 + (3 * m.eta21 - m.eta03) ** 2;
  const h4 = (m.eta30 + m.eta12) ** 2 + (m.eta21 + m.eta03) ** 2;
  const h5 =
    (m.eta30 - 3 * m.eta12) * (m.eta30 + m.eta12) *
      ((m.eta30 + m.eta12) ** 2 - 3 * (m.eta21 + m.eta03) ** 2) +
    (3 * m.eta21 - m.eta03) * (m.eta21 + m.eta03) *
      (3 * (m.eta30 + m.eta12) ** 2 - (m.eta21 + m.eta03) ** 2);
  const h6 =
    (m.eta20 - m.eta02) * ((m.eta30 + m.eta12) ** 2 - (m.eta21 + m.eta03) ** 2) +
    4 * m.eta11 * (m.eta30 + m.eta12) * (m.eta21 + m.eta03);
  const h7 =
    (3 * m.eta21 - m.eta03) * (m.eta30 + m.eta12) *
      ((m.eta30 + m.eta12) ** 2 - 3 * (m.eta21 + m.eta03) ** 2) -
    (m.eta30 - 3 * m.eta12) * (m.eta21 + m.eta03) *
      (3 * (m.eta30 + m.eta12) ** 2 - (m.eta21 + m.eta03) ** 2);
  return [h1, h2, h3, h4, h5, h6, h7];
}
export function regionProperties(mask) {
  const { components } = connectedComponents(mask);
  return components.map((comp) => {
    const bw = comp.bbox.width;
    const bh = comp.bbox.height;
    const extent = comp.area / (bw * bh);
    const equivDiameter = Math.sqrt((4 * comp.area) / Math.PI);
    let perimeter = 0;
    const labelSet = new Set(comp.pixels);
    const w = mask.width;
    for (const p of comp.pixels) {
      const x = p % w;
      const y = Math.floor(p / w);
      const neighbors = [p - 1, p + 1, p - w, p + w];
      const coords = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]];
      for (let i = 0; i < 4; i++) {
        if (coords[i][0] < 0 || coords[i][1] < 0 || coords[i][0] >= w || coords[i][1] >= mask.height) perimeter++;
        else if (!labelSet.has(neighbors[i])) perimeter++;
      }
    }
    const circularity = perimeter === 0 ? 0 : (4 * Math.PI * comp.area) / (perimeter * perimeter);
    return { ...comp, extent, equivDiameter, perimeter, circularity, aspectRatio: bw / bh };
  });
}
export function inRangeColor(img, lo, hi) {
  assertImage(img);
  const out = createImage(img.width, img.height, 1);
  for (let i = 0; i < img.width * img.height; i++) {
    let ok = true;
    for (let c = 0; c < img.channels; c++) {
      const v = img.data[i * img.channels + c];
      if (v < lo[c] || v > hi[c]) ok = false;
    }
    out.data[i] = ok ? 255 : 0;
  }
  return out;
}
export function maskIoU(a, b) {
  const ga = toGrayscale(a);
  const gb = toGrayscale(b);
  let inter = 0;
  let union = 0;
  for (let i = 0; i < ga.data.length; i++) {
    const pa = ga.data[i] > 127;
    const pb = gb.data[i] > 127;
    if (pa && pb) inter++;
    if (pa || pb) union++;
  }
  return union === 0 ? 1 : inter / union;
}
export function maskDice(a, b) {
  const ga = toGrayscale(a);
  const gb = toGrayscale(b);
  let inter = 0;
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < ga.data.length; i++) {
    const pa = ga.data[i] > 127;
    const pb = gb.data[i] > 127;
    if (pa && pb) inter++;
    if (pa) sumA++;
    if (pb) sumB++;
  }
  return sumA + sumB === 0 ? 1 : (2 * inter) / (sumA + sumB);
}
export function erodeMask(mask, size = 3) {
  return erode(mask, size);
}
export function dilateMask(mask, size = 3) {
  return dilate(mask, size);
}
export function labelToColor(labels, palette) {
  assertImage(labels);
  const out = createImage(labels.width, labels.height, 3);
  const defaultPalette = [
    [0, 0, 0], [230, 25, 75], [60, 180, 75], [255, 225, 25], [0, 130, 200],
    [245, 130, 48], [145, 30, 180], [70, 240, 240], [240, 50, 230], [210, 245, 60],
  ];
  const pal = palette || defaultPalette;
  for (let i = 0; i < labels.width * labels.height; i++) {
    const id = Math.abs(Math.round(labels.data[i * labels.channels])) % pal.length;
    out.data[i * 3] = pal[id][0];
    out.data[i * 3 + 1] = pal[id][1];
    out.data[i * 3 + 2] = pal[id][2];
  }
  return out;
}
export function superpixelsSLICLite(img, segments = 50, iterations = 5, compactness = 10) {
  const rgb = toRGB(img);
  const w = rgb.width;
  const h = rgb.height;
  const step = Math.max(2, Math.round(Math.sqrt((w * h) / segments)));
  const centers = [];
  for (let y = Math.floor(step / 2); y < h; y += step) {
    for (let x = Math.floor(step / 2); x < w; x += step) {
      centers.push({
        x, y,
        r: rgb.data[idx(rgb, x, y, 0)],
        g: rgb.data[idx(rgb, x, y, 1)],
        b: rgb.data[idx(rgb, x, y, 2)],
      });
    }
  }
  const labels = new Int32Array(w * h).fill(-1);
  for (let iter = 0; iter < iterations; iter++) {
    const dist = new Float64Array(w * h).fill(Infinity);
    centers.forEach((center, id) => {
      const x0 = Math.max(0, Math.floor(center.x - step));
      const x1 = Math.min(w - 1, Math.ceil(center.x + step));
      const y0 = Math.max(0, Math.floor(center.y - step));
      const y1 = Math.min(h - 1, Math.ceil(center.y + step));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const i = y * w + x;
          const dc = Math.hypot(
            rgb.data[i * 3] - center.r,
            rgb.data[i * 3 + 1] - center.g,
            rgb.data[i * 3 + 2] - center.b,
          );
          const ds = Math.hypot(x - center.x, y - center.y);
          const d = Math.sqrt(dc * dc + ((ds / step) * compactness) ** 2);
          if (d < dist[i]) {
            dist[i] = d;
            labels[i] = id;
          }
        }
      }
    });
    const sums = centers.map(() => ({ x: 0, y: 0, r: 0, g: 0, b: 0, n: 0 }));
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const id = labels[i];
        if (id < 0) continue;
        sums[id].x += x;
        sums[id].y += y;
        sums[id].r += rgb.data[i * 3];
        sums[id].g += rgb.data[i * 3 + 1];
        sums[id].b += rgb.data[i * 3 + 2];
        sums[id].n++;
      }
    }
    centers.forEach((center, id) => {
      if (sums[id].n === 0) return;
      center.x = sums[id].x / sums[id].n;
      center.y = sums[id].y / sums[id].n;
      center.r = sums[id].r / sums[id].n;
      center.g = sums[id].g / sums[id].n;
      center.b = sums[id].b / sums[id].n;
    });
  }
  const labelImage = createImage(w, h, 1);
  for (let i = 0; i < labels.length; i++) labelImage.data[i] = labels[i];
  return { labels: labelImage, centers, count: centers.length };
}
