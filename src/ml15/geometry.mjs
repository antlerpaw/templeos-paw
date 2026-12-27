import {
  assertImage, clamp, createImage, idx, makeRng, sampleBilinear, toGrayscale,
  integralImage, integralSum, buildPyramid, resizeBilinear, mapImage,
} from "./tensor.mjs";
import { cannyLite, gradients, gaussianBlur } from "./filters.mjs";

export function boxIoU(a, b) {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.width, b.x + b.width);
  const y1 = Math.min(a.y + a.height, b.y + b.height);
  const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  const areaA = a.width * a.height;
  const areaB = b.width * b.height;
  const union = areaA + areaB - inter;
  return union <= 0 ? 0 : inter / union;
}
export function boxArea(box) {
  return box.width * box.height;
}
export function boxCenter(box) {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
export function nonMaxSuppressionBoxes(boxes, iouThreshold = 0.5) {
  const sorted = boxes.slice().sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const kept = [];
  const suppressed = new Set();
  for (let i = 0; i < sorted.length; i++) {
    if (suppressed.has(i)) continue;
    kept.push(sorted[i]);
    for (let j = i + 1; j < sorted.length; j++) {
      if (suppressed.has(j)) continue;
      const sameClass = (sorted[i].label ?? null) === (sorted[j].label ?? null);
      if (sameClass && boxIoU(sorted[i], sorted[j]) > iouThreshold) suppressed.add(j);
    }
  }
  return kept;
}
export function softNms(boxes, iouThreshold = 0.5, sigma = 0.5) {
  const pool = boxes.map((b) => ({ ...b, score: b.score ?? 1 }));
  const kept = [];
  while (pool.length > 0) {
    pool.sort((a, b) => b.score - a.score);
    const best = pool.shift();
    kept.push(best);
    for (const box of pool) {
      const iou = boxIoU(best, box);
      if (iou > iouThreshold) box.score *= Math.exp(-(iou * iou) / sigma);
    }
    for (let i = pool.length - 1; i >= 0; i--) {
      if (pool[i].score < 0.01) pool.splice(i, 1);
    }
  }
  return kept;
}
export function houghLines(edgeImg, options = {}) {
  const gray = toGrayscale(edgeImg);
  const thetaSteps = options.thetaSteps ?? 180;
  const threshold = options.threshold ?? 30;
  const maxLines = options.maxLines ?? 20;
  const diag = Math.ceil(Math.hypot(gray.width, gray.height));
  const rhoBins = diag * 2 + 1;
  const accumulator = new Float64Array(thetaSteps * rhoBins);
  const thetas = [];
  for (let t = 0; t < thetaSteps; t++) thetas.push((t * Math.PI) / thetaSteps);
  for (let y = 0; y < gray.height; y++) {
    for (let x = 0; x < gray.width; x++) {
      if (gray.data[y * gray.width + x] <= 127) continue;
      for (let t = 0; t < thetaSteps; t++) {
        const rho = x * Math.cos(thetas[t]) + y * Math.sin(thetas[t]);
        const rhoIdx = Math.round(rho) + diag;
        accumulator[t * rhoBins + rhoIdx]++;
      }
    }
  }
  const peaks = [];
  for (let t = 0; t < thetaSteps; t++) {
    for (let r = 0; r < rhoBins; r++) {
      const v = accumulator[t * rhoBins + r];
      if (v < threshold) continue;
      let isMax = true;
      for (let dt = -2; dt <= 2 && isMax; dt++) {
        for (let dr = -2; dr <= 2; dr++) {
          if (dt === 0 && dr === 0) continue;
          const tt = t + dt;
          const rr = r + dr;
          if (tt < 0 || tt >= thetaSteps || rr < 0 || rr >= rhoBins) continue;
          if (accumulator[tt * rhoBins + rr] > v) isMax = false;
        }
      }
      if (isMax) peaks.push({ rho: r - diag, theta: thetas[t], votes: v });
    }
  }
  peaks.sort((a, b) => b.votes - a.votes);
  return peaks.slice(0, maxLines);
}
export function houghLinesFromImage(img, options = {}) {
  const { edges } = cannyLite(img, options.canny || {});
  return houghLines(edges, options);
}
export function lineEndpoints(line, width, height) {
  const { rho, theta } = line;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const x0 = rho * cos;
  const y0 = rho * sin;
  const dx = -sin;
  const dy = cos;
  const points = [];
  const ts = [];
  if (Math.abs(dx) > 1e-9) {
    ts.push((0 - x0) / dx);
    ts.push((width - 1 - x0) / dx);
  }
  if (Math.abs(dy) > 1e-9) {
    ts.push((0 - y0) / dy);
    ts.push((height - 1 - y0) / dy);
  }
  for (const t of ts) {
    const x = x0 + dx * t;
    const y = y0 + dy * t;
    if (x >= -0.5 && x < width && y >= -0.5 && y < height) points.push({ x, y });
  }
  if (points.length < 2) return null;
  points.sort((a, b) => a.x - b.x || a.y - b.y);
  return { x1: points[0].x, y1: points[0].y, x2: points[points.length - 1].x, y2: points[points.length - 1].y };
}
export function houghCircles(img, options = {}) {
  const gray = gaussianBlur(toGrayscale(img), 5, 1.5);
  const { magnitude, direction } = gradients(gray, "sobel");
  const minRadius = options.minRadius ?? 8;
  const maxRadius = options.maxRadius ?? 40;
  const radiusStep = options.radiusStep ?? 2;
  const threshold = options.threshold ?? 25;
  const edgeThreshold = options.edgeThreshold ?? 40;
  const radii = [];
  for (let r = minRadius; r <= maxRadius; r += radiusStep) radii.push(r);
  const w = gray.width;
  const h = gray.height;
  const accumulator = new Float64Array(w * h * radii.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (magnitude.data[i] < edgeThreshold) continue;
      const angle = direction.data[i];
      const ux = Math.cos(angle);
      const uy = Math.sin(angle);
      radii.forEach((r, ri) => {
        for (const sign of [1, -1]) {
          const cx = Math.round(x + sign * ux * r);
          const cy = Math.round(y + sign * uy * r);
          if (cx >= 0 && cy >= 0 && cx < w && cy < h) {
            accumulator[ri * w * h + cy * w + cx]++;
          }
        }
      });
    }
  }
  const candidates = [];
  radii.forEach((r, ri) => {
    const normThreshold = threshold * (r / 20);
    for (let y = 2; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        const v = accumulator[ri * w * h + y * w + x];
        if (v < Math.max(10, normThreshold)) continue;
        let isMax = true;
        for (let dy = -2; dy <= 2 && isMax; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            if (dx === 0 && dy === 0) continue;
            if (accumulator[ri * w * h + (y + dy) * w + (x + dx)] > v) isMax = false;
          }
        }
        if (isMax) candidates.push({ x, y, radius: r, votes: v });
      }
    }
  });
  candidates.sort((a, b) => b.votes - a.votes);
  const kept = [];
  const minDist = options.minDist ?? 15;
  for (const cand of candidates) {
    let ok = true;
    for (const other of kept) {
      if (Math.hypot(cand.x - other.x, cand.y - other.y) < minDist) ok = false;
    }
    if (ok) kept.push(cand);
    if (kept.length >= (options.maxCircles ?? 10)) break;
  }
  return kept;
}
export function templateMatch(img, template, method = "ncc") {
  const gray = toGrayscale(img);
  const tpl = toGrayscale(template);
  const outW = gray.width - tpl.width + 1;
  const outH = gray.height - tpl.height + 1;
  if (outW <= 0 || outH <= 0) throw new RangeError("template larger than image");
  const out = createImage(outW, outH, 1);
  let tplMean = 0;
  for (const v of tpl.data) tplMean += v;
  tplMean /= tpl.data.length;
  let tplVar = 0;
  for (const v of tpl.data) tplVar += (v - tplMean) ** 2;
  const tplStd = Math.sqrt(tplVar);
  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      if (method === "ssd") {
        let ssd = 0;
        for (let ty = 0; ty < tpl.height; ty++) {
          for (let tx = 0; tx < tpl.width; tx++) {
            const d = gray.data[(y + ty) * gray.width + (x + tx)] - tpl.data[ty * tpl.width + tx];
            ssd += d * d;
          }
        }
        out.data[y * outW + x] = -ssd;
      } else if (method === "sad") {
        let sad = 0;
        for (let ty = 0; ty < tpl.height; ty++) {
          for (let tx = 0; tx < tpl.width; tx++) {
            sad += Math.abs(gray.data[(y + ty) * gray.width + (x + tx)] - tpl.data[ty * tpl.width + tx]);
          }
        }
        out.data[y * outW + x] = -sad;
      } else {
        let patchMean = 0;
        for (let ty = 0; ty < tpl.height; ty++) {
          for (let tx = 0; tx < tpl.width; tx++) patchMean += gray.data[(y + ty) * gray.width + (x + tx)];
        }
        patchMean /= tpl.data.length;
        let num = 0;
        let patchVar = 0;
        for (let ty = 0; ty < tpl.height; ty++) {
          for (let tx = 0; tx < tpl.width; tx++) {
            const pv = gray.data[(y + ty) * gray.width + (x + tx)] - patchMean;
            const tv = tpl.data[ty * tpl.width + tx] - tplMean;
            num += pv * tv;
            patchVar += pv * pv;
          }
        }
        const denom = Math.sqrt(patchVar) * tplStd;
        out.data[y * outW + x] = denom < 1e-9 ? 0 : num / denom;
      }
    }
  }
  return out;
}
export function findTemplate(img, template, method = "ncc") {
  const scores = templateMatch(img, template, method);
  let best = -Infinity;
  let bestX = 0;
  let bestY = 0;
  for (let y = 0; y < scores.height; y++) {
    for (let x = 0; x < scores.width; x++) {
      const v = scores.data[y * scores.width + x];
      if (v > best) {
        best = v;
        bestX = x;
        bestY = y;
      }
    }
  }
  return {
    x: bestX, y: bestY, width: template.width, height: template.height, score: best,
    center: { x: bestX + template.width / 2, y: bestY + template.height / 2 },
  };
}
export function slidingWindowDetect(img, classifier, options = {}) {
  const windowWidth = options.windowWidth ?? 24;
  const windowHeight = options.windowHeight ?? 24;
  const step = options.step ?? 6;
  const scales = options.scales ?? [1, 0.75, 0.5];
  const scoreThreshold = options.scoreThreshold ?? 0.5;
  const detections = [];
  for (const scale of scales) {
    const scaledW = Math.max(8, Math.round(img.width * scale));
    const scaledH = Math.max(8, Math.round(img.height * scale));
    if (scaledW < windowWidth || scaledH < windowHeight) continue;
    const scaled = scale === 1 ? img : resizeBilinear(img, scaledW, scaledH);
    for (let y = 0; y + windowHeight <= scaledH; y += step) {
      for (let x = 0; x + windowWidth <= scaledW; x += step) {
        const window = cropWindow(scaled, x, y, windowWidth, windowHeight);
        const result = classifier(window);
        const score = typeof result === "number" ? result : result.score;
        const label = typeof result === "number" ? 0 : (result.label ?? 0);
        if (score >= scoreThreshold) {
          detections.push({
            x: x / scale, y: y / scale,
            width: windowWidth / scale, height: windowHeight / scale,
            score, label, scale,
          });
        }
      }
    }
  }
  return nonMaxSuppressionBoxes(detections, options.iouThreshold ?? 0.4);
}
function cropWindow(img, x0, y0, width, height) {
  const out = createImage(width, height, img.channels);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < img.channels; c++) {
        out.data[idx(out, x, y, c)] = img.data[idx(img, x0 + x, y0 + y, c)];
      }
    }
  }
  return out;
}
export function meanShiftTrack(img, box, options = {}) {
  const gray = toGrayscale(img);
  const iterations = options.iterations ?? 10;
  let cx = box.x + box.width / 2;
  let cy = box.y + box.height / 2;
  const halfW = box.width / 2;
  const halfH = box.height / 2;
  const targetHist = options.targetHistogram || windowHistogram(gray, cx, cy, halfW, halfH);
  for (let iter = 0; iter < iterations; iter++) {
    const hist = windowHistogram(gray, cx, cy, halfW, halfH);
    let sumW = 0;
    let sumX = 0;
    let sumY = 0;
    const x0 = Math.max(0, Math.floor(cx - halfW));
    const x1 = Math.min(gray.width - 1, Math.ceil(cx + halfW));
    const y0 = Math.max(0, Math.floor(cy - halfH));
    const y1 = Math.min(gray.height - 1, Math.ceil(cy + halfH));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const bin = Math.min(15, Math.floor(gray.data[y * gray.width + x] / 16));
        const w = Math.sqrt((targetHist[bin] + 1e-9) / (hist[bin] + 1e-9));
        sumW += w;
        sumX += w * x;
        sumY += w * y;
      }
    }
    if (sumW === 0) break;
    const nx = sumX / sumW;
    const ny = sumY / sumW;
    if (Math.hypot(nx - cx, ny - cy) < 0.5) {
      cx = nx;
      cy = ny;
      break;
    }
    cx = nx;
    cy = ny;
  }
  return { x: cx - halfW, y: cy - halfH, width: box.width, height: box.height, center: { x: cx, y: cy } };
}
export function windowHistogram(gray, cx, cy, halfW, halfH) {
  const hist = new Float64Array(16);
  const x0 = Math.max(0, Math.floor(cx - halfW));
  const x1 = Math.min(gray.width - 1, Math.ceil(cx + halfW));
  const y0 = Math.max(0, Math.floor(cy - halfH));
  const y1 = Math.min(gray.height - 1, Math.ceil(cy + halfH));
  let n = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const bin = Math.min(15, Math.floor(gray.data[y * gray.width + x] / 16));
      hist[bin]++;
      n++;
    }
  }
  if (n > 0) for (let i = 0; i < 16; i++) hist[i] /= n;
  return hist;
}
export function lucasKanade(prevImg, nextImg, points, options = {}) {
  const prev = toGrayscale(prevImg);
  const next = toGrayscale(nextImg);
  const windowSize = options.windowSize ?? 15;
  const iterations = options.iterations ?? 10;
  const half = Math.floor(windowSize / 2);
  const { gx, gy } = gradients(prev, "sobel");
  const results = [];
  for (const point of points) {
    let dx = point.dx ?? 0;
    let dy = point.dy ?? 0;
    let status = 1;
    let error = 0;
    for (let iter = 0; iter < iterations; iter++) {
      let a11 = 0;
      let a12 = 0;
      let a22 = 0;
      let b1 = 0;
      let b2 = 0;
      error = 0;
      let count = 0;
      for (let wy = -half; wy <= half; wy++) {
        for (let wx = -half; wx <= half; wx++) {
          const x = point.x + wx;
          const y = point.y + wy;
          if (x < 1 || y < 1 || x >= prev.width - 1 || y >= prev.height - 1) continue;
          const warpedX = x + dx;
          const warpedY = y + dy;
          if (warpedX < 0 || warpedY < 0 || warpedX >= next.width || warpedY >= next.height) continue;
          const ix = sampleBilinear(gx, x, y);
          const iy = sampleBilinear(gy, x, y);
          const it = sampleBilinear(next, warpedX, warpedY) - sampleBilinear(prev, x, y);
          a11 += ix * ix;
          a12 += ix * iy;
          a22 += iy * iy;
          b1 += -ix * it;
          b2 += -iy * it;
          error += it * it;
          count++;
        }
      }
      const det = a11 * a22 - a12 * a12;
      if (Math.abs(det) < 1e-6 || count === 0) {
        status = 0;
        break;
      }
      const stepX = (a22 * b1 - a12 * b2) / det;
      const stepY = (-a12 * b1 + a11 * b2) / det;
      dx += stepX;
      dy += stepY;
      if (Math.hypot(stepX, stepY) < 0.01) break;
    }
    results.push({
      from: { x: point.x, y: point.y },
      to: { x: point.x + dx, y: point.y + dy },
      dx, dy, status, error,
    });
  }
  return results;
}
export function lucasKanadePyramidal(prevImg, nextImg, points, options = {}) {
  const levels = options.levels ?? 3;
  const prevPyr = buildPyramid(toGrayscale(prevImg), levels);
  const nextPyr = buildPyramid(toGrayscale(nextImg), levels);
  const actualLevels = Math.min(prevPyr.length, nextPyr.length);
  let guesses = points.map(() => ({ dx: 0, dy: 0 }));
  for (let level = actualLevels - 1; level >= 0; level--) {
    const scale = prevPyr[level].width / prevImg.width;
    const scaledPoints = points.map((p, i) => ({
      x: p.x * scale,
      y: p.y * scale,
      dx: guesses[i].dx * scale,
      dy: guesses[i].dy * scale,
    }));
    const tracked = lucasKanade(prevPyr[level], nextPyr[level], scaledPoints, options);
    guesses = tracked.map((t, i) => ({
      dx: t.dx / scale,
      dy: t.dy / scale,
      status: t.status,
      error: t.error,
    }));
  }
  return points.map((p, i) => ({
    from: { x: p.x, y: p.y },
    to: { x: p.x + guesses[i].dx, y: p.y + guesses[i].dy },
    dx: guesses[i].dx, dy: guesses[i].dy,
    status: guesses[i].status ?? 1, error: guesses[i].error ?? 0,
  }));
}
export function hornSchunckFlow(prevImg, nextImg, options = {}) {
  const prev = gaussianBlur(toGrayscale(prevImg), 3, 1);
  const next = gaussianBlur(toGrayscale(nextImg), 3, 1);
  const iterations = options.iterations ?? 50;
  const alpha = options.alpha ?? 10;
  const w = prev.width;
  const h = prev.height;
  const { gx, gy } = gradients(prev, "sobel");
  const it = createImage(w, h, 1);
  for (let i = 0; i < it.data.length; i++) it.data[i] = next.data[i] - prev.data[i];
  let u = new Float64Array(w * h);
  let v = new Float64Array(w * h);
  for (let iter = 0; iter < iterations; iter++) {
    const uNext = new Float64Array(w * h);
    const vNext = new Float64Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const uAvg = (u[i - 1] + u[i + 1] + u[i - w] + u[i + w]) / 4;
        const vAvg = (v[i - 1] + v[i + 1] + v[i - w] + v[i + w]) / 4;
        const ix = gx.data[i];
        const iy = gy.data[i];
        const denom = alpha * alpha + ix * ix + iy * iy;
        const common = (ix * uAvg + iy * vAvg + it.data[i]) / denom;
        uNext[i] = uAvg - ix * common;
        vNext[i] = vAvg - iy * common;
      }
    }
    u = uNext;
    v = vNext;
  }
  const flow = createImage(w, h, 2);
  for (let i = 0; i < w * h; i++) {
    flow.data[i * 2] = u[i];
    flow.data[i * 2 + 1] = v[i];
  }
  return flow;
}
export function farnebackLite(prevImg, nextImg, options = {}) {
  const points = [];
  const step = options.step ?? 8;
  for (let y = step; y < prevImg.height - step; y += step) {
    for (let x = step; x < prevImg.width - step; x += step) points.push({ x, y });
  }
  const tracked = lucasKanadePyramidal(prevImg, nextImg, points, options);
  return tracked.map((t) => ({ x: t.from.x, y: t.from.y, dx: t.dx, dy: t.dy, magnitude: Math.hypot(t.dx, t.dy) }));
}
export function evaluateDetections(predictions, groundTruth, iouThreshold = 0.5) {
  const sorted = predictions.slice().sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const matched = new Set();
  const results = [];
  for (const pred of sorted) {
    let bestIoU = 0;
    let bestIdx = -1;
    groundTruth.forEach((gt, i) => {
      if (matched.has(i)) return;
      if ((pred.label ?? 0) !== (gt.label ?? 0)) return;
      const iou = boxIoU(pred, gt);
      if (iou > bestIoU) {
        bestIoU = iou;
        bestIdx = i;
      }
    });
    const isTP = bestIoU >= iouThreshold;
    if (isTP) matched.add(bestIdx);
    results.push({ ...pred, tp: isTP, fp: !isTP, iou: bestIoU });
  }
  const tp = results.filter((r) => r.tp).length;
  const fp = results.length - tp;
  const fn = groundTruth.length - matched.size;
  const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { tp, fp, fn, precision, recall, f1, results };
}
export function averagePrecision(predictions, groundTruth, iouThreshold = 0.5) {
  if (groundTruth.length === 0) return predictions.length === 0 ? 1 : 0;
  const sorted = predictions.slice().sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const matched = new Set();
  const precisions = [];
  const recalls = [];
  let tp = 0;
  let fp = 0;
  for (const pred of sorted) {
    let bestIoU = 0;
    let bestIdx = -1;
    groundTruth.forEach((gt, i) => {
      if (matched.has(i)) return;
      if ((pred.label ?? 0) !== (gt.label ?? 0)) return;
      const iou = boxIoU(pred, gt);
      if (iou > bestIoU) {
        bestIoU = iou;
        bestIdx = i;
      }
    });
    if (bestIoU >= iouThreshold) {
      tp++;
      matched.add(bestIdx);
    } else fp++;
    precisions.push(tp / (tp + fp));
    recalls.push(tp / groundTruth.length);
  }
  let ap = 0;
  let prevRecall = 0;
  for (let i = 0; i < precisions.length; i++) {
    let maxPrecision = 0;
    for (let j = i; j < precisions.length; j++) {
      if (precisions[j] > maxPrecision) maxPrecision = precisions[j];
    }
    ap += (recalls[i] - prevRecall) * maxPrecision;
    prevRecall = recalls[i];
  }
  return ap;
}
export function meanAveragePrecision(predictions, groundTruth, iouThresholds = [0.5]) {
  const labels = new Set();
  for (const gt of groundTruth) labels.add(gt.label ?? 0);
  for (const p of predictions) labels.add(p.label ?? 0);
  if (labels.size === 0) return 0;
  let total = 0;
  let count = 0;
  for (const label of labels) {
    const preds = predictions.filter((p) => (p.label ?? 0) === label);
    const gts = groundTruth.filter((g) => (g.label ?? 0) === label);
    if (gts.length === 0) continue;
    for (const thr of iouThresholds) {
      total += averagePrecision(preds, gts, thr);
      count++;
    }
  }
  return count === 0 ? 0 : total / count;
}
export function confusionMatrix(predicted, actual, numClasses) {
  const matrix = Array.from({ length: numClasses }, () => new Array(numClasses).fill(0));
  for (let i = 0; i < predicted.length; i++) {
    matrix[actual[i]][predicted[i]]++;
  }
  return matrix;
}
export function classificationMetrics(predicted, actual, numClasses) {
  const matrix = confusionMatrix(predicted, actual, numClasses);
  let correct = 0;
  for (let i = 0; i < numClasses; i++) correct += matrix[i][i];
  const accuracy = predicted.length === 0 ? 0 : correct / predicted.length;
  const perClass = [];
  for (let c = 0; c < numClasses; c++) {
    const tp = matrix[c][c];
    let fp = 0;
    let fn = 0;
    for (let i = 0; i < numClasses; i++) {
      if (i !== c) {
        fp += matrix[i][c];
        fn += matrix[c][i];
      }
    }
    const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
    const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
    const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
    perClass.push({ precision, recall, f1, support: tp + fn });
  }
  const macroF1 = perClass.reduce((s, c) => s + c.f1, 0) / numClasses;
  return { accuracy, confusionMatrix: matrix, perClass, macroF1 };
}
export function lineSegmentDetectLite(img, options = {}) {
  const { edges } = cannyLite(img, options.canny || {});
  const lines = houghLines(edges, { threshold: options.threshold ?? 25, maxLines: options.maxLines ?? 30 });
  const segments = [];
  for (const line of lines) {
    const endpoints = lineEndpoints(line, img.width, img.height);
    if (!endpoints) continue;
    const length = Math.hypot(endpoints.x2 - endpoints.x1, endpoints.y2 - endpoints.y1);
    segments.push({ ...endpoints, rho: line.rho, theta: line.theta, votes: line.votes, length });
  }
  return segments;
}
export function ransacLine(points, options = {}) {
  const iterations = options.iterations ?? 200;
  const threshold = options.threshold ?? 2;
  const rng = makeRng(options.seed ?? 5);
  let best = null;
  let bestInliers = [];
  for (let iter = 0; iter < iterations; iter++) {
    const i = Math.floor(rng.next() * points.length);
    let j = Math.floor(rng.next() * points.length);
    if (j === i) j = (j + 1) % points.length;
    const a = points[i];
    const b = points[j];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) continue;
    const inliers = [];
    points.forEach((p, idx2) => {
      const dist = Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / len;
      if (dist <= threshold) inliers.push(idx2);
    });
    if (inliers.length > bestInliers.length) {
      bestInliers = inliers;
      best = { a, b };
    }
  }
  return { line: best, inliers: bestInliers };
}
export function fitCircle(points) {
  const n = points.length;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  let sxz = 0;
  let syz = 0;
  let sz = 0;
  for (const p of points) {
    const z = p.x * p.x + p.y * p.y;
    sx += p.x;
    sy += p.y;
    sxx += p.x * p.x;
    syy += p.y * p.y;
    sxy += p.x * p.y;
    sxz += p.x * z;
    syz += p.y * z;
    sz += z;
  }
  const a = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]];
  const b = [sxz, syz, sz];
  const sol = solveLinear3(a, b);
  if (!sol) return null;
  const cx = sol[0] / 2;
  const cy = sol[1] / 2;
  const radius = Math.sqrt(Math.max(0, sol[2] + cx * cx + cy * cy));
  return { x: cx, y: cy, radius };
}
function solveLinear3(matrix, vector) {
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
export function distancePointToLine(point, line) {
  return Math.abs(point.x * Math.cos(line.theta) + point.y * Math.sin(line.theta) - line.rho);
}
export function integralBoxMean(img, box) {
  const integral = integralImage(img);
  const x0 = clamp(Math.floor(box.x), 0, img.width);
  const y0 = clamp(Math.floor(box.y), 0, img.height);
  const x1 = clamp(Math.ceil(box.x + box.width), 0, img.width);
  const y1 = clamp(Math.ceil(box.y + box.height), 0, img.height);
  const area = (x1 - x0) * (y1 - y0);
  return area === 0 ? 0 : integralSum(integral, x0, y0, x1, y1) / area;
}
export function drawBox(img, box, value = 255, thickness = 1) {
  assertImage(img);
  const out = createImage(img.width, img.height, img.channels);
  out.data.set(img.data);
  const x0 = Math.round(box.x);
  const y0 = Math.round(box.y);
  const x1 = Math.round(box.x + box.width - 1);
  const y1 = Math.round(box.y + box.height - 1);
  for (let t = 0; t < thickness; t++) {
    for (let x = x0; x <= x1; x++) {
      setAllChannels(out, x, y0 + t, value);
      setAllChannels(out, x, y1 - t, value);
    }
    for (let y = y0; y <= y1; y++) {
      setAllChannels(out, x0 + t, y, value);
      setAllChannels(out, x1 - t, y, value);
    }
  }
  return out;
}
function setAllChannels(img, x, y, value) {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  const values = Array.isArray(value) ? value : [value, value, value, value];
  for (let c = 0; c < img.channels; c++) img.data[idx(img, x, y, c)] = values[c] ?? values[0];
}
export function drawCircle(img, circle, value = 255, thickness = 1) {
  assertImage(img);
  const out = createImage(img.width, img.height, img.channels);
  out.data.set(img.data);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const dist = Math.hypot(x - circle.x, y - circle.y);
      if (Math.abs(dist - circle.radius) <= thickness / 2) setAllChannels(out, x, y, value);
    }
  }
  return out;
}
export function drawLine(img, x1, y1, x2, y2, value = 255, thickness = 1) {
  assertImage(img);
  const out = createImage(img.width, img.height, img.channels);
  out.data.set(img.data);
  const steps = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1), 1) * 2;
  const radius = Math.floor(thickness / 2);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = Math.round(x1 + (x2 - x1) * t);
    const y = Math.round(y1 + (y2 - y1) * t);
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) setAllChannels(out, x + dx, y + dy, value);
    }
  }
  return out;
}
