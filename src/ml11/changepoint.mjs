import { assertSeries, mean, std, variance } from "./core.mjs";
export function cusum(xs, opts = {}) {
  assertSeries(xs);
  const target = opts.target ?? mean(xs);
  const k = opts.k ?? 0.5 * (std(xs) || 1);
  const h = opts.h ?? 5 * (std(xs) || 1);
  const upper = [];
  const lower = [];
  const indices = [];
  let sPos = 0;
  let sNeg = 0;
  for (let i = 0; i < xs.length; i++) {
    sPos = Math.max(0, sPos + (xs[i] - target) - k);
    sNeg = Math.min(0, sNeg + (xs[i] - target) + k);
    upper.push(sPos);
    lower.push(sNeg);
    if (sPos > h || sNeg < -h) {
      indices.push(i);
      sPos = 0;
      sNeg = 0;
    }
  }
  const result = {};
  result.upper = upper;
  result.lower = lower;
  result.indices = indices;
  result.target = target;
  result.k = k;
  result.h = h;
  result.method = "cusum";
  return result;
}
export function cusumStatistic(xs) {
  assertSeries(xs);
  const m = mean(xs);
  const s = std(xs) || 1;
  let cum = 0;
  let maxAbs = 0;
  let argmax = 0;
  const path = [];
  for (let i = 0; i < xs.length; i++) {
    cum += xs[i] - m;
    path.push(cum);
    if (Math.abs(cum) > maxAbs) {
      maxAbs = Math.abs(cum);
      argmax = i;
    }
  }
  const result = {};
  result.path = path;
  result.statistic = maxAbs / (s * Math.sqrt(xs.length));
  result.argmax = argmax;
  return result;
}
function segmentCost(xs, start, end) {
  const slice = xs.slice(start, end);
  if (slice.length === 0) {
    return 0;
  }
  const m = mean(slice);
  let acc = 0;
  for (const v of slice) {
    acc += (v - m) ** 2;
  }
  return acc;
}
function bestSplit(xs, start, end, minSize) {
  const totalCost = segmentCost(xs, start, end);
  let bestGain = 0;
  let bestIdx = -1;
  for (let cut = start + minSize; cut <= end - minSize; cut++) {
    const cost = segmentCost(xs, start, cut) + segmentCost(xs, cut, end);
    const gain = totalCost - cost;
    if (gain > bestGain) {
      bestGain = gain;
      bestIdx = cut;
    }
  }
  const result = {};
  result.index = bestIdx;
  result.gain = bestGain;
  result.totalCost = totalCost;
  return result;
}
export function binarySegmentation(xs, opts = {}) {
  assertSeries(xs);
  const maxBreaks = opts.maxBreaks ?? 5;
  const minSize = opts.minSize ?? 10;
  const penalty = opts.penalty ?? Math.log(xs.length) * variance(xs);
  const breaks = [];
  const queue = [{ start: 0, end: xs.length }];
  while (queue.length > 0 && breaks.length < maxBreaks) {
    let bestOverall = null;
    let bestSegment = null;
    for (const seg of queue) {
      if (seg.end - seg.start < 2 * minSize) {
        continue;
      }
      const split = bestSplit(xs, seg.start, seg.end, minSize);
      if (split.index === -1) {
        continue;
      }
      if (bestOverall === null || split.gain > bestOverall.gain) {
        bestOverall = split;
        bestSegment = seg;
      }
    }
    if (bestOverall === null) {
      break;
    }
    if (bestOverall.gain <= penalty) {
      break;
    }
    breaks.push(bestOverall.index);
    const nextQueue = [];
    for (const seg of queue) {
      if (seg === bestSegment) {
        nextQueue.push({ start: seg.start, end: bestOverall.index });
        nextQueue.push({ start: bestOverall.index, end: seg.end });
      } else {
        nextQueue.push(seg);
      }
    }
    queue.length = 0;
    for (const seg of nextQueue) {
      queue.push(seg);
    }
  }
  breaks.sort((a, b) => a - b);
  const result = {};
  result.breaks = breaks;
  result.segments = segmentsFromBreaks(xs, breaks);
  result.method = "binary-segmentation";
  result.penalty = penalty;
  return result;
}
export function segmentsFromBreaks(xs, breaks) {
  const points = [0].concat(breaks).concat([xs.length]);
  const segments = [];
  for (let i = 0; i < points.length - 1; i++) {
    const start = points[i];
    const end = points[i + 1];
    const slice = xs.slice(start, end);
    const seg = {};
    seg.start = start;
    seg.end = end;
    seg.length = end - start;
    seg.mean = slice.length > 0 ? mean(slice) : 0;
    seg.std = slice.length > 0 ? std(slice) : 0;
    seg.min = slice.length > 0 ? Math.min(...slice) : 0;
    seg.max = slice.length > 0 ? Math.max(...slice) : 0;
    segments.push(seg);
  }
  return segments;
}
export function peltLite(xs, opts = {}) {
  assertSeries(xs);
  const minSize = opts.minSize ?? 5;
  const penalty = opts.penalty ?? 2 * Math.log(xs.length) * Math.max(variance(xs), 1e-9);
  const n = xs.length;
  const F = new Array(n + 1).fill(Infinity);
  const prev = new Array(n + 1).fill(0);
  F[0] = -penalty;
  for (let end = minSize; end <= n; end++) {
    for (let start = 0; start <= end - minSize; start++) {
      if (start > 0 && start < minSize) {
        continue;
      }
      if (!Number.isFinite(F[start])) {
        continue;
      }
      const cost = F[start] + segmentCost(xs, start, end) + penalty;
      if (cost < F[end]) {
        F[end] = cost;
        prev[end] = start;
      }
    }
  }
  const breaks = [];
  let cur = n;
  while (cur > 0) {
    const p = prev[cur];
    if (p > 0) {
      breaks.push(p);
    }
    if (p === cur) {
      break;
    }
    cur = p;
  }
  breaks.reverse();
  const result = {};
  result.breaks = breaks;
  result.segments = segmentsFromBreaks(xs, breaks);
  result.cost = F[n];
  result.penalty = penalty;
  result.method = "pelt-lite";
  return result;
}
export function windowChangepoints(xs, opts = {}) {
  assertSeries(xs);
  const window = opts.window ?? 20;
  const threshold = opts.threshold ?? 2;
  const scores = new Array(xs.length).fill(0);
  for (let i = window; i < xs.length - window; i++) {
    const left = xs.slice(i - window, i);
    const right = xs.slice(i, i + window);
    const ml = mean(left);
    const mr = mean(right);
    const pooled = Math.sqrt((variance(left) + variance(right)) / 2) || 1;
    scores[i] = Math.abs(mr - ml) / pooled;
  }
  const breaks = [];
  for (let i = 1; i < xs.length - 1; i++) {
    if (scores[i] > threshold && scores[i] >= scores[i - 1] && scores[i] >= scores[i + 1]) {
      if (breaks.length === 0 || i - breaks[breaks.length - 1] >= window) {
        breaks.push(i);
      }
    }
  }
  const result = {};
  result.breaks = breaks;
  result.scores = scores;
  result.segments = segmentsFromBreaks(xs, breaks);
  result.method = "sliding-window";
  return result;
}
export function varianceChangepoints(xs, opts = {}) {
  assertSeries(xs);
  const transformed = xs.map((v) => {
    const m = mean(xs);
    return (v - m) ** 2;
  });
  const result = binarySegmentation(transformed, opts);
  result.method = "variance-binary-segmentation";
  result.segments = segmentsFromBreaks(xs, result.breaks);
  return result;
}
export function detectChangepoints(xs, opts = {}) {
  const method = opts.method ?? "binary";
  if (method === "cusum") {
    const r = cusum(xs, opts);
    const result = {};
    result.breaks = r.indices;
    result.segments = segmentsFromBreaks(xs, r.indices);
    result.method = "cusum";
    result.detail = r;
    return result;
  }
  if (method === "pelt") {
    return peltLite(xs, opts);
  }
  if (method === "window") {
    return windowChangepoints(xs, opts);
  }
  if (method === "variance") {
    return varianceChangepoints(xs, opts);
  }
  return binarySegmentation(xs, opts);
}
export function meanShiftMagnitude(xs, breaks) {
  const segments = segmentsFromBreaks(xs, breaks);
  const shifts = [];
  for (let i = 1; i < segments.length; i++) {
    const row = {};
    row.index = segments[i].start;
    row.fromMean = segments[i - 1].mean;
    row.toMean = segments[i].mean;
    row.shift = segments[i].mean - segments[i - 1].mean;
    shifts.push(row);
  }
  return shifts;
}
