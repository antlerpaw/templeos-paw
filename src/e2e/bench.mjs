import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
export function computeStats(samplesMs) {
  if (!Array.isArray(samplesMs) || samplesMs.length === 0) throw new TypeError("computeStats needs samples");
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const count = sorted.length;
  const sum = sorted.reduce((acc, value) => acc + value, 0);
  const mean = sum / count;
  const variance = sorted.reduce((acc, value) => acc + (value - mean) ** 2, 0) / count;
  const stddev = Math.sqrt(variance);
  const percentile = (fraction) => {
    const rank = Math.min(count - 1, Math.max(0, Math.ceil(fraction * count) - 1));
    return sorted[rank];
  };
  const median = count % 2 === 1 ? sorted[(count - 1) / 2] : (sorted[count / 2 - 1] + sorted[count / 2]) / 2;
  return {
    count,
    min: sorted[0],
    max: sorted[count - 1],
    mean,
    median,
    p90: percentile(0.9),
    p95: percentile(0.95),
    p99: percentile(0.99),
    stddev,
    variance,
    coefficientOfVariation: mean === 0 ? 0 : stddev / mean,
    opsPerSecond: median > 0 ? 1000 / median : Infinity,
    meanOpsPerSecond: mean > 0 ? 1000 / mean : Infinity,
    sum,
  };
}
export function trimOutliers(samplesMs, options = {}) {
  if (samplesMs.length < 5) return [...samplesMs];
  const stats = computeStats(samplesMs);
  const lower = stats.median - (options.madFactor ?? 5) * Math.max(stats.stddev, 1e-9);
  const upper = stats.median + (options.madFactor ?? 5) * Math.max(stats.stddev, 1e-9);
  const kept = samplesMs.filter((value) => value >= lower && value <= upper);
  return kept.length >= 3 ? kept : [...samplesMs];
}
export class BenchCase {
  constructor(name, fn, options = {}) {
    this.name = name;
    this.fn = fn;
    this.options = options;
  }
}
export class BenchSuite {
  constructor(name, options = {}) {
    this.name = name;
    this.cases = [];
    this.options = options;
    this.setupFn = null;
    this.teardownFn = null;
  }
  add(name, fn, options = {}) {
    this.cases.push(new BenchCase(name, fn, options));
    return this;
  }
  setup(fn) {
    this.setupFn = fn;
    return this;
  }
  teardown(fn) {
    this.teardownFn = fn;
    return this;
  }
  async run(options = {}) {
    const warmup = options.warmup ?? this.options.warmup ?? 5;
    const iterations = options.iterations ?? this.options.iterations ?? 50;
    const minTimeMs = options.minTimeMs ?? this.options.minTimeMs ?? 0;
    const context = this.setupFn ? await this.setupFn() : {};
    const results = [];
    try {
      for (const benchCase of this.cases) {
        results.push(await runBenchCase(benchCase, { warmup, iterations, minTimeMs, context }));
      }
    } finally {
      if (this.teardownFn) await this.teardownFn(context);
    }
    return {
      suite: this.name,
      timestamp: new Date().toISOString(),
      node: process.version,
      platform: `${process.platform}/${process.arch}`,
      results,
    };
  }
}
export async function runBenchCase(benchCase, options = {}) {
  const warmup = options.warmup ?? benchCase.options?.warmup ?? 5;
  const iterations = options.iterations ?? benchCase.options?.iterations ?? 50;
  const minTimeMs = options.minTimeMs ?? 0;
  const context = options.context ?? {};
  let sink = 0;
  for (let i = 0; i < warmup; i++) {
    const value = await benchCase.fn(context, i);
    if (typeof value === "number") sink += value;
  }
  const samples = [];
  const startedAt = performance.now();
  let iteration = 0;
  while (iteration < iterations || performance.now() - startedAt < minTimeMs) {
    const start = performance.now();
    const value = await benchCase.fn(context, iteration);
    const elapsed = performance.now() - start;
    if (typeof value === "number") sink += value;
    samples.push(elapsed);
    iteration += 1;
    if (iteration > 1000000) break;
  }
  const trimmed = trimOutliers(samples);
  const stats = computeStats(trimmed);
  return {
    name: benchCase.name,
    samples: samples.length,
    trimmedSamples: trimmed.length,
    stats,
    sink,
    rawSamplesMs: options.keepRaw ? samples : undefined,
  };
}
export function compareToBaseline(current, baseline, options = {}) {
  const threshold = options.regressionThreshold ?? 0.1;
  const baselineByName = new Map((baseline.results ?? []).map((result) => [result.name, result]));
  const comparisons = [];
  for (const result of current.results) {
    const base = baselineByName.get(result.name);
    if (!base) {
      comparisons.push({ name: result.name, status: "new", currentMedian: result.stats.median, baselineMedian: null, deltaRatio: null });
      continue;
    }
    const deltaRatio = base.stats.median === 0 ? 0 : (result.stats.median - base.stats.median) / base.stats.median;
    let status = "stable";
    if (deltaRatio > threshold) status = "regression";
    else if (deltaRatio < -threshold) status = "improvement";
    comparisons.push({
      name: result.name,
      status,
      currentMedian: result.stats.median,
      baselineMedian: base.stats.median,
      deltaRatio,
      currentOps: result.stats.opsPerSecond,
      baselineOps: base.stats.opsPerSecond,
    });
  }
  for (const base of baseline.results ?? []) {
    if (!current.results.some((result) => result.name === base.name)) {
      comparisons.push({ name: base.name, status: "removed", currentMedian: null, baselineMedian: base.stats.median, deltaRatio: null });
    }
  }
  return {
    suite: current.suite,
    threshold,
    comparisons,
    regressions: comparisons.filter((entry) => entry.status === "regression"),
    improvements: comparisons.filter((entry) => entry.status === "improvement"),
    ok: comparisons.every((entry) => entry.status !== "regression"),
  };
}
export function formatBenchMarkdown(report, comparison = null) {
  const lines = [`# Benchmark: ${report.suite}`, "", `Node ${report.node} on ${report.platform}, ${report.timestamp}`, ""];
  lines.push("| case | median ms | mean ms | p95 ms | stddev | ops/sec | samples |");
  lines.push("|---|---:|---:|---:|---:|---:|---:|");
  for (const result of report.results) {
    const stats = result.stats;
    lines.push(
      `| ${result.name} | ${stats.median.toFixed(4)} | ${stats.mean.toFixed(4)} | ${stats.p95.toFixed(4)} | ${stats.stddev.toFixed(4)} | ${formatOps(stats.opsPerSecond)} | ${result.samples} |`,
    );
  }
  if (comparison) {
    lines.push("", `## Baseline comparison (threshold ${(comparison.threshold * 100).toFixed(1)}%)`, "");
    lines.push("| case | status | baseline median | current median | delta |");
    lines.push("|---|---|---:|---:|---:|");
    for (const entry of comparison.comparisons) {
      const delta = entry.deltaRatio === null ? "n/a" : `${(entry.deltaRatio * 100).toFixed(1)}%`;
      lines.push(`| ${entry.name} | ${entry.status} | ${formatMs(entry.baselineMedian)} | ${formatMs(entry.currentMedian)} | ${delta} |`);
    }
    lines.push("", comparison.ok ? "No regressions above threshold." : `REGRESSIONS: ${comparison.regressions.map((r) => r.name).join(", ")}`);
  }
  return lines.join("\n");
}
function formatMs(value) {
  return value === null || value === undefined ? "n/a" : value.toFixed(4);
}
export function formatOps(ops) {
  if (!Number.isFinite(ops)) return "inf";
  if (ops >= 1e6) return `${(ops / 1e6).toFixed(2)}M`;
  if (ops >= 1e3) return `${(ops / 1e3).toFixed(2)}k`;
  return ops.toFixed(1);
}
export function benchReportToJSON(report) {
  return JSON.stringify(report, null, 2);
}
export async function saveBaseline(filePath, report) {
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, `${benchReportToJSON(report)}\n`, "utf8");
  return filePath;
}
export async function loadBaseline(filePath) {
  const raw = await readFile(filePath, "utf8");
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed.results)) throw new TypeError(`baseline ${filePath} has no results array`);
  return parsed;
}
export async function checkRegressions(suite, baselinePath, options = {}) {
  const report = await suite.run(options);
  let baseline = null;
  try {
    baseline = await loadBaseline(baselinePath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (baseline === null) {
    if (options.writeBaselineIfMissing) await saveBaseline(baselinePath, report);
    return { report, comparison: null, ok: true, baselineMissing: true };
  }
  const comparison = compareToBaseline(report, baseline, options);
  return { report, comparison, ok: comparison.ok, baselineMissing: false };
}
export function measureSync(fn, iterations = 1000) {
  const samples = [];
  let sink = 0;
  for (let i = 0; i < iterations; i++) {
    const start = performance.now();
    const value = fn(i);
    samples.push(performance.now() - start);
    if (typeof value === "number") sink += value;
  }
  return { stats: computeStats(samples), sink, samples: samples.length };
}
export function estimateComplexity(points) {
  const usable = points.filter((point) => point.n > 1 && point.ms > 0);
  if (usable.length < 2) throw new TypeError("estimateComplexity needs at least two points");
  const xs = usable.map((point) => Math.log(point.n));
  const ys = usable.map((point) => Math.log(point.ms));
  const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
  const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i < xs.length; i++) {
    numerator += (xs[i] - meanX) * (ys[i] - meanY);
    denominator += (xs[i] - meanX) ** 2;
  }
  const exponent = denominator === 0 ? 0 : numerator / denominator;
  let labelText = "unknown";
  if (exponent < 0.3) labelText = "O(1)-ish";
  else if (exponent < 0.8) labelText = "sublinear";
  else if (exponent < 1.3) labelText = "O(n)-ish";
  else if (exponent < 1.7) labelText = "O(n log n) / superlinear";
  else if (exponent < 2.3) labelText = "O(n^2)-ish";
  else labelText = "worse than quadratic";
  return { exponent, label: labelText, points: usable.length };
}
export async function scalingBenchmark(name, makeInput, fn, sizes, options = {}) {
  const points = [];
  for (const size of sizes) {
    const input = makeInput(size);
    const result = await runBenchCase(new BenchCase(`${name} n=${size}`, () => fn(input)), {
      warmup: options.warmup ?? 2,
      iterations: options.iterations ?? 10,
    });
    points.push({ n: size, ms: result.stats.median, opsPerSecond: result.stats.opsPerSecond });
  }
  return { name, points, complexity: estimateComplexity(points) };
}
