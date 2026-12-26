import { bucketStart } from './model.mjs';
export function sortedCopy(values) {
  return [...values].sort((a, b) => a - b);
}
export function percentile(values, p) {
  if (values.length === 0) {
    return null;
  }
  if (p < 0 || p > 100) {
    throw new RangeError('percentile must be in [0,100]');
  }
  const sorted = sortedCopy(values);
  if (sorted.length === 1) {
    return sorted[0];
  }
  const rank = (p / 100) * (sorted.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  if (low === high) {
    return sorted[low];
  }
  const fraction = rank - low;
  return sorted[low] * (1 - fraction) + sorted[high] * fraction;
}
export function median(values) {
  return percentile(values, 50);
}
export function mean(values) {
  if (values.length === 0) {
    return null;
  }
  let sum = 0;
  for (const value of values) {
    sum += value;
  }
  return sum / values.length;
}
export function variance(values, sample = false) {
  if (values.length === 0) {
    return null;
  }
  if (sample && values.length < 2) {
    return null;
  }
  const avg = mean(values);
  let acc = 0;
  for (const value of values) {
    const diff = value - avg;
    acc += diff * diff;
  }
  return acc / (sample ? values.length - 1 : values.length);
}
export function stddev(values, sample = false) {
  const v = variance(values, sample);
  return v === null ? null : Math.sqrt(v);
}
export function summarize(values) {
  if (values.length === 0) {
    return {
      count: 0,
      sum: 0,
      avg: null,
      min: null,
      max: null,
      first: null,
      last: null,
      median: null,
      p90: null,
      p95: null,
      p99: null,
      stddev: null,
      variance: null,
    };
  }
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    sum += value;
    if (value < min) {
      min = value;
    }
    if (value > max) {
      max = value;
    }
  }
  return {
    count: values.length,
    sum,
    avg: sum / values.length,
    min,
    max,
    first: values[0],
    last: values[values.length - 1],
    median: median(values),
    p90: percentile(values, 90),
    p95: percentile(values, 95),
    p99: percentile(values, 99),
    stddev: stddev(values),
    variance: variance(values),
  };
}
export const AGGREGATORS = {
  avg: (values) => mean(values),
  mean: (values) => mean(values),
  min: (values) => (values.length ? Math.min(...values) : null),
  max: (values) => (values.length ? Math.max(...values) : null),
  sum: (values) => values.reduce((a, b) => a + b, 0),
  count: (values) => values.length,
  first: (values) => (values.length ? values[0] : null),
  last: (values) => (values.length ? values[values.length - 1] : null),
  median: (values) => median(values),
  stddev: (values) => stddev(values),
  variance: (values) => variance(values),
  range: (values) =>
    values.length ? Math.max(...values) - Math.min(...values) : null,
  p50: (values) => percentile(values, 50),
  p75: (values) => percentile(values, 75),
  p90: (values) => percentile(values, 90),
  p95: (values) => percentile(values, 95),
  p99: (values) => percentile(values, 99),
};
export function aggregate(name, values, arg = null) {
  const lower = String(name).toLowerCase();
  if (lower === 'percentile') {
    return percentile(values, arg ?? 95);
  }
  const fn = AGGREGATORS[lower];
  if (!fn) {
    throw new RangeError(`unknown aggregator ${name}`);
  }
  return fn(values);
}
export function isAggregator(name) {
  const lower = String(name).toLowerCase();
  return lower === 'percentile' || lower in AGGREGATORS;
}
export function rate(points) {
  if (points.length < 2) {
    return null;
  }
  const first = points[0];
  const last = points[points.length - 1];
  const seconds = (last.ts - first.ts) / 1000;
  if (seconds <= 0) {
    return null;
  }
  return (last.value - first.value) / seconds;
}
export function derivative(points) {
  const out = [];
  for (let i = 1; i < points.length; i += 1) {
    const dt = (points[i].ts - points[i - 1].ts) / 1000;
    if (dt <= 0) {
      continue;
    }
    out.push({
      ts: points[i].ts,
      value: (points[i].value - points[i - 1].value) / dt,
    });
  }
  return out;
}
export function integral(points) {
  let area = 0;
  for (let i = 1; i < points.length; i += 1) {
    const dt = (points[i].ts - points[i - 1].ts) / 1000;
    area += ((points[i].value + points[i - 1].value) / 2) * dt;
  }
  return area;
}
export function diff(points) {
  const out = [];
  for (let i = 1; i < points.length; i += 1) {
    out.push({ ts: points[i].ts, value: points[i].value - points[i - 1].value });
  }
  return out;
}
export function movingAverage(points, windowSize) {
  if (windowSize <= 0) {
    throw new RangeError('window size must be positive');
  }
  const out = [];
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    sum += points[i].value;
    if (i >= windowSize) {
      sum -= points[i - windowSize].value;
    }
    const count = Math.min(i + 1, windowSize);
    out.push({ ts: points[i].ts, value: sum / count });
  }
  return out;
}
export function ewmaSeries(points, alpha) {
  if (alpha <= 0 || alpha > 1) {
    throw new RangeError('alpha must be in (0,1]');
  }
  const out = [];
  let current = null;
  for (const point of points) {
    current =
      current === null ? point.value : alpha * point.value + (1 - alpha) * current;
    out.push({ ts: point.ts, value: current });
  }
  return out;
}
export function timeWeightedAverage(points, from, to) {
  if (points.length === 0 || to <= from) {
    return null;
  }
  let area = 0;
  let covered = 0;
  for (let i = 0; i < points.length; i += 1) {
    const start = Math.max(points[i].ts, from);
    const nextTs = i + 1 < points.length ? points[i + 1].ts : to;
    const end = Math.min(nextTs, to);
    if (end > start) {
      area += points[i].value * (end - start);
      covered += end - start;
    }
  }
  return covered === 0 ? null : area / covered;
}
export function bucketize(points, bucketMs, origin = 0) {
  const buckets = new Map();
  for (const point of points) {
    const start = bucketStart(point.ts, bucketMs, origin);
    let bucket = buckets.get(start);
    if (!bucket) {
      bucket = [];
      buckets.set(start, bucket);
    }
    bucket.push(point);
  }
  return [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([time, bucketPoints]) => ({ time, points: bucketPoints }));
}
export function rollupPoints(points, bucketMs, aggregators = ['avg']) {
  return bucketize(points, bucketMs).map(({ time, points: bucketPoints }) => {
    const values = bucketPoints.map((point) => point.value);
    const fields = {};
    for (const name of aggregators) {
      fields[name] = aggregate(name, values);
    }
    return { ts: time, fields, count: values.length };
  });
}
export function downsampleSummary(points, bucketMs) {
  return bucketize(points, bucketMs).map(({ time, points: bucketPoints }) => {
    const values = bucketPoints.map((point) => point.value);
    const summary = summarize(values);
    return { ts: time, ...summary };
  });
}
export function slidingWindow(points, windowMs, aggName = 'avg') {
  const out = [];
  let left = 0;
  for (let right = 0; right < points.length; right += 1) {
    while (points[right].ts - points[left].ts > windowMs) {
      left += 1;
    }
    const values = [];
    for (let i = left; i <= right; i += 1) {
      values.push(points[i].value);
    }
    out.push({ ts: points[right].ts, value: aggregate(aggName, values) });
  }
  return out;
}
export function histogram(values, bucketCount = 10) {
  if (values.length === 0) {
    return [];
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (min === max) {
    return [{ low: min, high: max, count: values.length }];
  }
  const width = (max - min) / bucketCount;
  const buckets = [];
  for (let i = 0; i < bucketCount; i += 1) {
    buckets.push({ low: min + i * width, high: min + (i + 1) * width, count: 0 });
  }
  for (const value of values) {
    let index = Math.floor((value - min) / width);
    if (index >= bucketCount) {
      index = bucketCount - 1;
    }
    buckets[index].count += 1;
  }
  return buckets;
}
export function mergeSummaries(summaries) {
  const present = summaries.filter((summary) => summary.count > 0);
  if (present.length === 0) {
    return summarize([]);
  }
  let count = 0;
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const summary of present) {
    count += summary.count;
    sum += summary.sum;
    min = Math.min(min, summary.min);
    max = Math.max(max, summary.max);
  }
  return {
    count,
    sum,
    avg: sum / count,
    min,
    max,
    first: present[0].first,
    last: present[present.length - 1].last,
  };
}
export function fillBuckets(rows, from, to, bucketMs, fill, key = 'value') {
  if (!bucketMs) {
    return rows;
  }
  const byTime = new Map(rows.map((row) => [row.time, row]));
  const times = [];
  const first = bucketStart(from, bucketMs);
  for (let time = first; time < to; time += bucketMs) {
    times.push(time);
  }
  const known = times
    .map((time) => byTime.get(time))
    .filter((row) => row && row[key] !== null && row[key] !== undefined);
  const out = [];
  let previous = null;
  for (const time of times) {
    const row = byTime.get(time);
    if (row && row[key] !== null && row[key] !== undefined) {
      previous = row[key];
      out.push(row);
      continue;
    }
    if (fill === 'none') {
      if (row) {
        out.push(row);
      }
      continue;
    }
    let value = null;
    if (fill === 'previous') {
      value = previous;
    } else if (fill === 'zero') {
      value = 0;
    } else if (fill === 'null') {
      value = null;
    } else if (fill === 'linear') {
      value = interpolateAt(known, time, key);
    }
    out.push({ ...(row ?? { time }), time, [key]: value });
    if (value !== null && fill === 'previous') {
      previous = value;
    }
  }
  return out;
}
export function interpolateAt(rows, time, key = 'value') {
  let before = null;
  let after = null;
  for (const row of rows) {
    if (row.time <= time) {
      before = row;
    }
    if (row.time >= time && after === null) {
      after = row;
    }
  }
  if (!before && !after) {
    return null;
  }
  if (!before) {
    return after[key];
  }
  if (!after) {
    return before[key];
  }
  if (before.time === after.time) {
    return before[key];
  }
  const fraction = (time - before.time) / (after.time - before.time);
  return before[key] + (after[key] - before[key]) * fraction;
}
