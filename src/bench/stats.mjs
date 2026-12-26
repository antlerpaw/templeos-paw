export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function sortedCopy(samples) {
  const out = Array.from(samples, Number);
  for (const v of out) {
    if (!Number.isFinite(v)) throw new TypeError(`sample is not finite: ${v}`);
  }
  out.sort((x, y) => x - y);
  return out;
}

export function percentile(sorted, p) {
  if (sorted.length === 0) throw new RangeError("percentile of empty samples");
  if (p < 0 || p > 100) throw new RangeError(`percentile out of range: ${p}`);
  if (sorted.length === 1) return sorted[0];
  const rank = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  if (lo === hi) return sorted[lo];
  const frac = rank - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

export function mean(samples) {
  if (samples.length === 0) throw new RangeError("mean of empty samples");
  let sum = 0;
  for (const v of samples) sum += v;
  return sum / samples.length;
}

export function variance(samples, sampleVariance = true) {
  if (samples.length === 0) throw new RangeError("variance of empty samples");
  if (samples.length === 1) return 0;
  const m = mean(samples);
  let acc = 0;
  for (const v of samples) acc += (v - m) * (v - m);
  return acc / (sampleVariance ? samples.length - 1 : samples.length);
}

export function trimmedMean(sorted, trimFraction = 0.1) {
  if (trimFraction < 0 || trimFraction >= 0.5) {
    throw new RangeError(`trim fraction out of range: ${trimFraction}`);
  }
  const cut = Math.floor(sorted.length * trimFraction);
  const kept = sorted.slice(cut, sorted.length - cut);
  return mean(kept.length > 0 ? kept : sorted);
}

export function summarize(samples) {
  const sorted = sortedCopy(samples);
  if (sorted.length === 0) throw new RangeError("cannot summarize empty samples");
  const m = mean(sorted);
  const sd = Math.sqrt(variance(sorted));
  const med = percentile(sorted, 50);
  const q1 = percentile(sorted, 25);
  const q3 = percentile(sorted, 75);
  const deviations = sortedCopy(sorted.map((v) => Math.abs(v - med)));
  let sum = 0;
  for (const v of sorted) sum += v;
  return {
    count: sorted.length,
    sum,
    min: sorted[0],
    max: sorted[sorted.length - 1],
    mean: m,
    median: med,
    p90: percentile(sorted, 90),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    q1,
    q3,
    iqr: q3 - q1,
    mad: percentile(deviations, 50),
    stddev: sd,
    variance: sd * sd,
    cv: m === 0 ? 0 : sd / Math.abs(m),
    trimmedMean: trimmedMean(sorted),
    range: sorted[sorted.length - 1] - sorted[0],
  };
}

export function removeOutliers(samples, k = 1.5) {
  const sorted = sortedCopy(samples);
  if (sorted.length < 4) return { kept: sorted, removed: [] };
  const q1 = percentile(sorted, 25);
  const q3 = percentile(sorted, 75);
  const fence = k * (q3 - q1);
  const lo = q1 - fence;
  const hi = q3 + fence;
  const kept = [];
  const removed = [];
  for (const v of sorted) {
    if (v < lo || v > hi) removed.push(v);
    else kept.push(v);
  }
  return { kept: kept.length > 0 ? kept : sorted, removed };
}

export function histogram(samples, bucketCount = 10) {
  const sorted = sortedCopy(samples);
  if (sorted.length === 0) throw new RangeError("histogram of empty samples");
  if (!Number.isInteger(bucketCount) || bucketCount < 1) {
    throw new RangeError(`bucket count must be a positive integer: ${bucketCount}`);
  }
  const lo = sorted[0];
  const hi = sorted[sorted.length - 1];
  const width = hi === lo ? 1 : (hi - lo) / bucketCount;
  const buckets = [];
  for (let i = 0; i < bucketCount; i++) {
    buckets.push({ from: lo + i * width, to: lo + (i + 1) * width, count: 0 });
  }
  for (const v of sorted) {
    let idx = Math.floor((v - lo) / width);
    if (idx >= bucketCount) idx = bucketCount - 1;
    if (idx < 0) idx = 0;
    buckets[idx].count++;
  }
  return buckets;
}

export function renderHistogram(samples, bucketCount = 10, barWidth = 40) {
  const buckets = histogram(samples, bucketCount);
  const peak = Math.max(1, ...buckets.map((b) => b.count));
  const lines = [];
  for (const b of buckets) {
    const bar = "#".repeat(Math.round((b.count / peak) * barWidth));
    lines.push(`${formatMs(b.from).padStart(10)} .. ${formatMs(b.to).padStart(10)} | ${bar} ${b.count}`);
  }
  return lines.join("\n");
}

export function bootstrapMedianCI(samples, options = {}) {
  const resamples = options.resamples ?? 1000;
  const confidence = options.confidence ?? 0.95;
  const rng = mulberry32(options.seed ?? 0x5eed);
  const sorted = sortedCopy(samples);
  if (sorted.length === 0) throw new RangeError("bootstrap of empty samples");
  if (confidence <= 0 || confidence >= 1) {
    throw new RangeError(`confidence out of range: ${confidence}`);
  }
  const medians = [];
  const n = sorted.length;
  for (let r = 0; r < resamples; r++) {
    const draw = [];
    for (let i = 0; i < n; i++) draw.push(sorted[Math.floor(rng() * n)]);
    draw.sort((x, y) => x - y);
    medians.push(percentile(draw, 50));
  }
  medians.sort((x, y) => x - y);
  const alpha = (1 - confidence) / 2;
  return {
    median: percentile(sorted, 50),
    low: percentile(medians, alpha * 100),
    high: percentile(medians, (1 - alpha) * 100),
    confidence,
    resamples,
  };
}

export function compareSamples(current, baseline) {
  const cur = summarize(current);
  const base = summarize(baseline);
  const ratio = base.median === 0 ? Infinity : cur.median / base.median;
  const deltaPct = (ratio - 1) * 100;
  const pooled = Math.sqrt((cur.variance + base.variance) / 2);
  const effectSize = pooled === 0 ? 0 : (cur.median - base.median) / pooled;
  let verdict = "unchanged";
  if (deltaPct > 1) verdict = "slower";
  else if (deltaPct < -1) verdict = "faster";
  return { current: cur, baseline: base, ratio, deltaPct, effectSize, verdict };
}

export function regressionCheck(currentSummary, baselineSummary, options = {}) {
  const thresholdPct = options.thresholdPct ?? 10;
  const p95ThresholdPct = options.p95ThresholdPct ?? thresholdPct * 2;
  const medianDeltaPct = baselineSummary.median === 0
    ? 0
    : ((currentSummary.median - baselineSummary.median) / baselineSummary.median) * 100;
  const p95DeltaPct = baselineSummary.p95 === 0
    ? 0
    : ((currentSummary.p95 - baselineSummary.p95) / baselineSummary.p95) * 100;
  const regressed = medianDeltaPct > thresholdPct || p95DeltaPct > p95ThresholdPct;
  const improved = medianDeltaPct < -thresholdPct && p95DeltaPct <= p95ThresholdPct;
  return {
    regressed,
    improved,
    medianDeltaPct,
    p95DeltaPct,
    thresholdPct,
    p95ThresholdPct,
    status: regressed ? "regression" : improved ? "improvement" : "ok",
  };
}

export function formatMs(ms) {
  if (!Number.isFinite(ms)) return String(ms);
  const abs = Math.abs(ms);
  if (abs !== 0 && abs < 0.001) return `${(ms * 1e6).toFixed(0)}ns`;
  if (abs < 1) return `${(ms * 1000).toFixed(1)}us`;
  if (abs < 1000) return `${ms.toFixed(abs < 10 ? 3 : 2)}ms`;
  return `${(ms / 1000).toFixed(3)}s`;
}

export function formatOpsPerSecond(medianMs) {
  if (medianMs <= 0) return "inf ops/s";
  const ops = 1000 / medianMs;
  if (ops >= 1e6) return `${(ops / 1e6).toFixed(2)}M ops/s`;
  if (ops >= 1e3) return `${(ops / 1e3).toFixed(2)}k ops/s`;
  return `${ops.toFixed(1)} ops/s`;
}

export function formatDeltaPct(pct) {
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(1)}%`;
}

export function checksumValue(value, acc = 0) {
  let h = acc >>> 0;
  const mix = (n) => {
    h ^= (n >>> 0) + 0x9e3779b9 + ((h << 6) >>> 0) + (h >>> 2);
    h >>>= 0;
  };
  if (typeof value === "number") {
    mix(Math.floor(Math.abs(value)) >>> 0);
    mix(Math.floor((Math.abs(value) % 1) * 1e9) >>> 0);
    if (value < 0) mix(0x80000000);
  } else if (typeof value === "string") {
    mix(value.length);
    for (let i = 0; i < value.length; i++) mix(value.charCodeAt(i));
  } else if (typeof value === "boolean") {
    mix(value ? 1 : 0);
  } else if (value === null || value === undefined) {
    mix(0xdead);
  } else if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    mix(value.length);
    for (const item of value) h = checksumValue(item, h);
  } else if (typeof value === "object") {
    const keys = Object.keys(value).sort();
    mix(keys.length);
    for (const key of keys) {
      h = checksumValue(key, h);
      h = checksumValue(value[key], h);
    }
  } else {
    h = checksumValue(String(value), h);
  }
  return h >>> 0;
}
