import { Rng } from "./rng.mjs";
import { mean, std, RunningStats } from "./linalg.mjs";
export function movingAverage(values, window = 10) {
  const out = [];
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= window) sum -= values[i - window];
    out.push(sum / Math.min(window, i + 1));
  }
  return out;
}
export function exponentialMovingAverage(values, alpha = 0.1) {
  const out = [];
  let ema = values[0] ?? 0;
  for (const v of values) {
    ema = alpha * v + (1 - alpha) * ema;
    out.push(ema);
  }
  return out;
}
export function percentile(values, p) {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(p / 100 * sorted.length)));
  return sorted[idx];
}
export function median(values) { return percentile(values, 50); }
export function summarize(values) {
  if (!values.length) return { count: 0, mean: NaN, std: NaN, min: NaN, max: NaN, median: NaN };
  return {
    count: values.length,
    mean: mean(values),
    std: std(values),
    min: Math.min(...values),
    max: Math.max(...values),
    median: median(values),
    p10: percentile(values, 10),
    p90: percentile(values, 90),
    sem: std(values) / Math.sqrt(values.length),
  };
}
export function learningCurve(returns, window = 20) {
  return {
    raw: [...returns],
    smoothed: movingAverage(returns, window),
    ema: exponentialMovingAverage(returns, 2 / (window + 1)),
    cumulativeMean: returns.map((_, i) => mean(returns.slice(0, i + 1))),
    bestSoFar: returns.map((_, i) => Math.max(...returns.slice(0, i + 1))),
  };
}
export function areaUnderCurve(values) {
  let area = 0;
  for (let i = 1; i < values.length; i++) area += (values[i] + values[i - 1]) / 2;
  return area;
}
export function normalizedAUC(returns, randomReturn, optimalReturn) {
  if (optimalReturn === randomReturn) return 0;
  const auc = areaUnderCurve(returns) / Math.max(1, returns.length - 1);
  return (auc - randomReturn) / (optimalReturn - randomReturn);
}
export function episodesToThreshold(returns, threshold, window = 10) {
  const smoothed = movingAverage(returns, window);
  for (let i = 0; i < smoothed.length; i++) if (smoothed[i] >= threshold) return i;
  return -1;
}
export function finalPerformance(returns, fraction = 0.1) {
  const n = Math.max(1, Math.floor(returns.length * fraction));
  return mean(returns.slice(-n));
}
export function initialPerformance(returns, fraction = 0.1) {
  const n = Math.max(1, Math.floor(returns.length * fraction));
  return mean(returns.slice(0, n));
}
export function improvementRatio(returns, randomReturn) {
  const initial = initialPerformance(returns);
  const final = finalPerformance(returns);
  return { initial, final, gain: final - initial, gainOverRandom: final - randomReturn };
}
export class MetricsTracker {
  constructor(name = "run") {
    this.name = name;
    this.series = new Map();
    this.episodeReturns = [];
    this.episodeLengths = [];
    this.startTime = Date.now();
  }
  log(key, value, step = null) {
    if (!this.series.has(key)) this.series.set(key, []);
    this.series.get(key).push({ step: step ?? this.series.get(key).length, value });
    return this;
  }
  logEpisode(totalReward, length, extra = {}) {
    this.episodeReturns.push(totalReward);
    this.episodeLengths.push(length);
    this.log("return", totalReward, this.episodeReturns.length);
    this.log("length", length, this.episodeReturns.length);
    for (const [k, v] of Object.entries(extra)) this.log(k, v, this.episodeReturns.length);
    return this;
  }
  get(key) { return (this.series.get(key) ?? []).map((p) => p.value); }
  summary(window = 20) {
    return {
      name: this.name,
      episodes: this.episodeReturns.length,
      returns: summarize(this.episodeReturns),
      lengths: summarize(this.episodeLengths),
      finalMean: finalPerformance(this.episodeReturns),
      curve: learningCurve(this.episodeReturns, window),
      elapsedMs: Date.now() - this.startTime,
    };
  }
  toJSON() {
    return {
      name: this.name,
      episodeReturns: this.episodeReturns,
      episodeLengths: this.episodeLengths,
      series: Object.fromEntries(this.series),
    };
  }
  static fromJSON(j) {
    const tracker = new MetricsTracker(j.name);
    tracker.episodeReturns = j.episodeReturns ?? [];
    tracker.episodeLengths = j.episodeLengths ?? [];
    tracker.series = new Map(Object.entries(j.series ?? {}));
    return tracker;
  }
  toCSV() {
    const lines = ["episode,return,length,smoothed"];
    const smoothed = movingAverage(this.episodeReturns, 10);
    for (let i = 0; i < this.episodeReturns.length; i++) {
      lines.push(`${i},${this.episodeReturns[i]},${this.episodeLengths[i] ?? ""},${smoothed[i]}`);
    }
    return lines.join("\n");
  }
  asciiCurve(width = 60, height = 10) {
    const smoothed = movingAverage(this.episodeReturns, Math.max(1, Math.floor(this.episodeReturns.length / width)));
    const sampled = [];
    for (let i = 0; i < width; i++) {
      const idx = Math.floor(i / width * smoothed.length);
      sampled.push(smoothed[Math.min(idx, smoothed.length - 1)] ?? 0);
    }
    const min = Math.min(...sampled);
    const max = Math.max(...sampled);
    const range = max - min || 1;
    const rows = [];
    for (let r = height - 1; r >= 0; r--) {
      let row = "";
      for (const v of sampled) {
        const level = Math.floor((v - min) / range * (height - 1));
        row += level === r ? "*" : level > r ? "|" : " ";
      }
      rows.push(row);
    }
    return rows.join("\n");
  }
}
export function compareRuns(runs) {
  return runs.map((run) => ({
    name: run.name,
    finalMean: finalPerformance(run.returns),
    auc: areaUnderCurve(movingAverage(run.returns, 10)),
    best: Math.max(...run.returns),
    summary: summarize(run.returns),
  })).sort((a, b) => b.finalMean - a.finalMean);
}
export function bootstrapCI(values, opts = {}) {
  const rng = new Rng(opts.seed ?? 1);
  const samples = opts.samples ?? 1000;
  const means = [];
  for (let i = 0; i < samples; i++) {
    let sum = 0;
    for (let j = 0; j < values.length; j++) sum += values[rng.int(values.length)];
    means.push(sum / values.length);
  }
  return {
    mean: mean(values),
    low: percentile(means, 2.5),
    high: percentile(means, 97.5),
  };
}
export function welchTTest(a, b) {
  const ma = mean(a); const mb = mean(b);
  const va = std(a) ** 2 / a.length;
  const vb = std(b) ** 2 / b.length;
  const t = (ma - mb) / Math.sqrt(va + vb);
  const df = (va + vb) ** 2 / (va * va / (a.length - 1) + vb * vb / (b.length - 1));
  return { t, df, meanA: ma, meanB: mb, difference: ma - mb };
}
export function cohensD(a, b) {
  const pooled = Math.sqrt(((a.length - 1) * std(a) ** 2 + (b.length - 1) * std(b) ** 2) / (a.length + b.length - 2));
  return pooled === 0 ? 0 : (mean(a) - mean(b)) / pooled;
}
export function isBetterThanRandom(agentReturns, randomReturns) {
  const test = welchTTest(agentReturns, randomReturns);
  return {
    better: test.difference > 0,
    difference: test.difference,
    t: test.t,
    effectSize: cohensD(agentReturns, randomReturns),
    agentMean: test.meanA,
    randomMean: test.meanB,
  };
}
export class Checkpoint {
  constructor(data = {}) {
    this.version = 1;
    this.createdAt = data.createdAt ?? new Date().toISOString();
    this.algorithm = data.algorithm ?? "unknown";
    this.agent = data.agent ?? null;
    this.metrics = data.metrics ?? null;
    this.config = data.config ?? {};
    this.seed = data.seed ?? null;
    this.episode = data.episode ?? 0;
  }
  serialize() { return JSON.stringify(this); }
  static parse(text) {
    const data = JSON.parse(text);
    if (data.version !== 1) throw new Error(`unsupported checkpoint version ${data.version}`);
    return new Checkpoint(data);
  }
  byteSize() { return new TextEncoder().encode(this.serialize()).length; }
}
export function makeCheckpoint(agent, opts = {}) {
  return new Checkpoint({
    algorithm: agent.algorithm ?? opts.algorithm ?? "unknown",
    agent: typeof agent.checkpoint === "function" ? agent.checkpoint() : null,
    metrics: opts.metrics?.toJSON ? opts.metrics.toJSON() : opts.metrics ?? null,
    config: opts.config ?? {},
    seed: opts.seed ?? null,
    episode: opts.episode ?? 0,
  });
}
export class EarlyStopping {
  constructor(opts = {}) {
    this.patience = opts.patience ?? 10;
    this.minDelta = opts.minDelta ?? 0;
    this.best = -Infinity;
    this.wait = 0;
  }
  update(value) {
    if (value > this.best + this.minDelta) {
      this.best = value;
      this.wait = 0;
      return false;
    }
    this.wait++;
    return this.wait >= this.patience;
  }
  reset() { this.best = -Infinity; this.wait = 0; }
}
export class RunningReturnNormalizer {
  constructor(gamma = 0.99) {
    this.gamma = gamma;
    this.stats = new RunningStats();
    this.returnEstimate = 0;
  }
  update(reward, done) {
    this.returnEstimate = reward + this.gamma * this.returnEstimate * (done ? 0 : 1);
    this.stats.push(this.returnEstimate);
    return reward / Math.sqrt(this.stats.variance() + 1e-8);
  }
}
export function regretCurve(regrets) {
  return {
    cumulative: [...regrets],
    final: regrets[regrets.length - 1] ?? 0,
    perStep: regrets.map((r, i) => r / (i + 1)),
  };
}
export function sampleEfficiency(returns, threshold) {
  const ep = episodesToThreshold(returns, threshold);
  return { episodesToThreshold: ep, reached: ep >= 0 };
}
export function stabilityScore(returns, window = 20) {
  const final = returns.slice(-window);
  const m = mean(final);
  const s = std(final);
  return { mean: m, std: s, coefficientOfVariation: m === 0 ? Infinity : s / Math.abs(m) };
}
