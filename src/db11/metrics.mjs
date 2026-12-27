import { average, percentile, RingBuffer } from "./util.mjs";
export class Counter {
  constructor(name) {
    this.name = name;
    this.value = 0;
  }
  inc(amount = 1) {
    this.value += amount;
    return this.value;
  }
  reset() {
    this.value = 0;
  }
}
export class Gauge {
  constructor(name) {
    this.name = name;
    this.value = 0;
  }
  set(value) {
    this.value = value;
    return this.value;
  }
  inc(amount = 1) {
    this.value += amount;
    return this.value;
  }
  dec(amount = 1) {
    this.value -= amount;
    return this.value;
  }
}
export class Histogram {
  constructor(name, capacity = 1000) {
    this.name = name;
    this.samples = new RingBuffer(capacity);
    this.count = 0;
    this.sum = 0;
  }
  observe(value) {
    this.samples.push(value);
    this.count += 1;
    this.sum += value;
    return value;
  }
  snapshot() {
    const values = this.samples.toArray();
    return {
      name: this.name,
      count: this.count,
      sum: this.sum,
      avg: this.count ? this.sum / this.count : 0,
      min: values.length ? Math.min(...values) : 0,
      max: values.length ? Math.max(...values) : 0,
      p50: percentile(values, 50),
      p95: percentile(values, 95),
      p99: percentile(values, 99),
    };
  }
}
export class MetricsRegistry {
  constructor() {
    this.counters = new Map();
    this.gauges = new Map();
    this.histograms = new Map();
    this.startedAt = Date.now();
  }
  counter(name) {
    if (!this.counters.has(name)) this.counters.set(name, new Counter(name));
    return this.counters.get(name);
  }
  gauge(name) {
    if (!this.gauges.has(name)) this.gauges.set(name, new Gauge(name));
    return this.gauges.get(name);
  }
  histogram(name) {
    if (!this.histograms.has(name)) this.histograms.set(name, new Histogram(name));
    return this.histograms.get(name);
  }
  inc(name, amount = 1) {
    return this.counter(name).inc(amount);
  }
  setGauge(name, value) {
    return this.gauge(name).set(value);
  }
  observe(name, value) {
    return this.histogram(name).observe(value);
  }
  snapshot() {
    const counters = {};
    for (const [name, counter] of this.counters.entries()) counters[name] = counter.value;
    const gauges = {};
    for (const [name, gauge] of this.gauges.entries()) gauges[name] = gauge.value;
    const histograms = {};
    for (const [name, histogram] of this.histograms.entries()) histograms[name] = histogram.snapshot();
    return { uptimeMs: Date.now() - this.startedAt, counters, gauges, histograms };
  }
  reset() {
    this.counters.clear();
    this.gauges.clear();
    this.histograms.clear();
    this.startedAt = Date.now();
  }
}
export function lagForPartition(logEndOffset, committedOffset) {
  if (committedOffset === null || committedOffset === undefined || committedOffset < 0) return logEndOffset;
  return Math.max(0, logEndOffset - committedOffset);
}
export function summarizeLag(entries) {
  const lags = entries.map((entry) => entry.lag);
  return {
    partitions: entries.length,
    totalLag: lags.reduce((sum, lag) => sum + lag, 0),
    maxLag: lags.length ? Math.max(...lags) : 0,
    avgLag: average(lags),
    caughtUp: entries.filter((entry) => entry.lag === 0).length,
    behind: entries.filter((entry) => entry.lag > 0).length,
  };
}
export function throughputPerSecond(count, windowMs) {
  if (windowMs <= 0) return 0;
  return count / (windowMs / 1000);
}
export class RateMeter {
  constructor(windowMs = 60000) {
    this.windowMs = windowMs;
    this.events = [];
  }
  record(now = Date.now(), amount = 1) {
    this.events.push({ now, amount });
    this.prune(now);
  }
  prune(now = Date.now()) {
    const cutoff = now - this.windowMs;
    this.events = this.events.filter((event) => event.now >= cutoff);
  }
  ratePerSecond(now = Date.now()) {
    this.prune(now);
    const total = this.events.reduce((sum, event) => sum + event.amount, 0);
    return throughputPerSecond(total, this.windowMs);
  }
  totalInWindow(now = Date.now()) {
    this.prune(now);
    return this.events.reduce((sum, event) => sum + event.amount, 0);
  }
}
export function healthScore({ underReplicated = 0, offlinePartitions = 0, totalPartitions = 1, maxLag = 0 }) {
  let score = 100;
  score -= Math.min(40, (underReplicated / Math.max(1, totalPartitions)) * 40);
  score -= Math.min(50, (offlinePartitions / Math.max(1, totalPartitions)) * 50);
  if (maxLag > 10000) score -= 10;
  else if (maxLag > 1000) score -= 5;
  return Math.max(0, Math.round(score));
}
