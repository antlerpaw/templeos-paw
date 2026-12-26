import { ChunkStore } from './chunk.mjs';
import { TagIndex, matcherFromObject } from './tag-index.mjs';
import { WriteAheadLog } from './wal.mjs';
import { RetentionManager, compactDatabase } from './retention.mjs';
import { parseQuery, normalizeFill } from './query-parser.mjs';
import { executeQuery, rowsToSeries } from './query-exec.mjs';
import { exportSnapshot, importSnapshot } from './snapshot.mjs';
import { detectAnomalies, forecastPoints } from './anomaly.mjs';
import { summarize, downsampleSummary } from './aggregates.mjs';
import {
  CardinalityError,
  LatePointError,
  ValidationError,
  normalizePoint,
  parseLine,
  seriesKey,
} from './model.mjs';
export class TSDB {
  constructor(options = {}) {
    this.chunkWindowMs = options.chunkWindowMs ?? 3_600_000;
    this.store = new ChunkStore(this.chunkWindowMs);
    this.index = new TagIndex();
    this.seriesMeta = new Map();
    this.nonNumeric = new Map();
    this.maxSeries = options.maxSeries ?? 100_000;
    this.maxSeriesPerMetric = options.maxSeriesPerMetric ?? null;
    this.maxTags = options.maxTags ?? 32;
    this.lateWindowMs = options.lateWindowMs ?? null;
    this.watermark = null;
    this.retention = new RetentionManager();
    this.wal = options.wal === false
      ? null
      : new WriteAheadLog(options.wal ?? {});
    this.counters = {
      writes: 0,
      pointsWritten: 0,
      duplicates: 0,
      lateAccepted: 0,
      lateRejected: 0,
      cardinalityRejected: 0,
      queries: 0,
      deletes: 0,
    };
    if (options.retention) {
      for (const policy of options.retention) {
        this.retention.add(policy);
      }
    }
  }
  write(rawPoint) {
    const point = normalizePoint(rawPoint, { maxTags: this.maxTags });
    this.checkLate(point);
    this.checkCardinality(point);
    if (this.wal) {
      this.wal.append(point);
    }
    return this.writeInternal(point);
  }
  writeBatch(points) {
    const results = [];
    for (const point of points) {
      results.push(this.write(point));
    }
    return results;
  }
  writeLine(line) {
    const point = parseLine(line);
    if (!point) {
      return null;
    }
    return this.write(point);
  }
  writeLines(text) {
    const results = [];
    for (const line of String(text).split('\n')) {
      const result = this.writeLine(line);
      if (result) {
        results.push(result);
      }
    }
    return results;
  }
  checkLate(point) {
    if (this.watermark === null) {
      return;
    }
    if (point.ts >= this.watermark) {
      return;
    }
    const lateness = this.watermark - point.ts;
    if (this.lateWindowMs !== null && lateness > this.lateWindowMs) {
      this.counters.lateRejected += 1;
      throw new LatePointError(
        `point ${lateness}ms behind watermark exceeds late window ${this.lateWindowMs}ms`,
      );
    }
    this.counters.lateAccepted += 1;
  }
  checkCardinality(point) {
    const key = seriesKey(point.metric, point.tags);
    if (this.seriesMeta.has(key)) {
      return key;
    }
    if (this.seriesMeta.size >= this.maxSeries) {
      this.counters.cardinalityRejected += 1;
      throw new CardinalityError(
        `series cardinality limit ${this.maxSeries} reached`,
      );
    }
    if (
      this.maxSeriesPerMetric !== null &&
      this.index.cardinality(point.metric) >= this.maxSeriesPerMetric
    ) {
      this.counters.cardinalityRejected += 1;
      throw new CardinalityError(
        `metric ${point.metric} cardinality limit ${this.maxSeriesPerMetric} reached`,
      );
    }
    return key;
  }
  writeInternal(rawPoint) {
    const point = normalizePoint(rawPoint, { maxTags: this.maxTags });
    const key = this.checkCardinality(point);
    if (!this.seriesMeta.has(key)) {
      this.seriesMeta.set(key, { metric: point.metric, tags: { ...point.tags } });
      this.index.add(key, point.metric, point.tags);
    }
    let duplicate = false;
    let numericCount = 0;
    for (const [field, value] of Object.entries(point.fields)) {
      if (typeof value === 'number') {
        const result = this.store.append(key, field, point.ts, value);
        if (result.duplicate) {
          duplicate = true;
        }
        numericCount += 1;
      } else {
        let list = this.nonNumeric.get(key);
        if (!list) {
          list = [];
          this.nonNumeric.set(key, list);
        }
        const existing = list.findIndex(
          (item) => item.ts === point.ts && item.field === field,
        );
        if (existing >= 0) {
          list[existing] = { ts: point.ts, field, value };
          duplicate = true;
        } else {
          list.push({ ts: point.ts, field, value });
        }
      }
    }
    if (duplicate) {
      this.counters.duplicates += 1;
    }
    this.counters.writes += 1;
    this.counters.pointsWritten += 1;
    if (this.watermark === null || point.ts > this.watermark) {
      this.watermark = point.ts;
    }
    return { seriesKey: key, ts: point.ts, duplicate, numericFields: numericCount };
  }
  series(metric = null, where = null) {
    const keys = this.index.query(metric, matcherFromObject(where));
    return keys.map((key) => ({
      key,
      metric: this.index.metricOf(key),
      tags: this.index.tagsOf(key),
      fields: this.store.fieldsFor(key),
    }));
  }
  points(metric, options = {}) {
    const keys = this.index.query(metric, matcherFromObject(options.where));
    const field = options.field ?? 'value';
    const out = [];
    for (const key of keys) {
      const tags = this.index.tagsOf(key);
      for (const point of this.store.points(key, field, options.from ?? null, options.to ?? null)) {
        out.push({ ts: point.ts, value: point.value, tags, seriesKey: key });
      }
    }
    out.sort((a, b) => a.ts - b.ts);
    return out;
  }
  query(textOrAst) {
    this.counters.queries += 1;
    const ast = typeof textOrAst === 'string' ? parseQuery(textOrAst) : textOrAst;
    return executeQuery(this, ast);
  }
  select(options) {
    if (!options || !options.metric) {
      throw new ValidationError('select needs a metric');
    }
    const field = options.field ?? 'value';
    const agg = options.agg ?? (options.bucketMs ? 'avg' : null);
    const ast = {
      type: 'select',
      select: [{ agg, field, arg: options.percentile ?? null }],
      metric: options.metric,
      where: matcherFromObject(options.where),
      from: options.from ?? null,
      to: options.to ?? null,
      groupBy: {
        bucketMs: options.bucketMs ?? null,
        tags: options.groupBy ?? [],
      },
      fill: normalizeFill(options.fill ?? 'none'),
      order: options.order ?? 'asc',
      limit: options.limit ?? null,
    };
    this.counters.queries += 1;
    return executeQuery(this, ast);
  }
  aggregate(metric, options = {}) {
    const points = this.points(metric, options);
    return summarize(points.map((point) => point.value));
  }
  downsample(metric, options = {}) {
    const bucketMs = options.bucketMs ?? 300_000;
    const points = this.points(metric, options);
    return downsampleSummary(
      points.map((point) => ({ ts: point.ts, value: point.value })),
      bucketMs,
    );
  }
  anomalies(metric, options = {}) {
    const rows = options.bucketMs
      ? this.select({ ...options, metric, agg: options.agg ?? 'avg' })
      : null;
    const points = rows
      ? rowsToSeries(rows, `${options.agg ?? 'avg'}_${options.field ?? 'value'}`)
      : this.points(metric, options).map((point) => ({
          ts: point.ts,
          value: point.value,
        }));
    return detectAnomalies(points, options);
  }
  forecast(metric, options = {}) {
    const rows = options.bucketMs
      ? this.select({ ...options, metric, agg: options.agg ?? 'avg' })
      : null;
    const points = rows
      ? rowsToSeries(rows, `${options.agg ?? 'avg'}_${options.field ?? 'value'}`)
      : this.points(metric, options).map((point) => ({
          ts: point.ts,
          value: point.value,
        }));
    return forecastPoints(points, options);
  }
  dropBefore(metric, cutoff) {
    let removed = 0;
    const keys = metric
      ? this.index.seriesForMetric(metric)
      : [...this.seriesMeta.keys()];
    for (const key of keys) {
      for (const shard of this.store.shards.values()) {
        for (const chunk of shard.chunks.values()) {
          if (chunk.seriesKey === key) {
            removed += chunk.removeBefore(cutoff);
          }
        }
      }
      const extra = this.nonNumeric.get(key);
      if (extra) {
        const kept = extra.filter((item) => item.ts >= cutoff);
        removed += extra.length - kept.length;
        this.nonNumeric.set(key, kept);
      }
    }
    this.counters.deletes += removed;
    return removed;
  }
  deleteSeries(metric, where = null) {
    const keys = this.index.query(metric, matcherFromObject(where));
    let removedPoints = 0;
    for (const key of keys) {
      removedPoints += this.store.dropSeries(key);
      this.nonNumeric.delete(key);
      this.seriesMeta.delete(key);
      this.index.remove(key);
    }
    this.counters.deletes += removedPoints;
    return { series: keys.length, points: removedPoints };
  }
  addRetention(policy) {
    return this.retention.add(policy);
  }
  applyRetention(now = Date.now()) {
    return this.retention.apply(this, now);
  }
  compact(options = {}) {
    return compactDatabase(this, options);
  }
  snapshot() {
    return exportSnapshot(this);
  }
  restore(buffer, options = {}) {
    return importSnapshot(this, buffer, options);
  }
  recoverWal(buffer = null) {
    const source = buffer ?? (this.wal ? this.wal.toBuffer() : Buffer.alloc(0));
    return WriteAheadLog.recover(source, (point) => {
      this.writeInternal(point);
    });
  }
  checkpointWal() {
    return this.wal ? this.wal.checkpoint() : null;
  }
  clear() {
    this.store = new ChunkStore(this.chunkWindowMs);
    this.index.clear();
    this.seriesMeta.clear();
    this.nonNumeric.clear();
    this.watermark = null;
  }
  stats() {
    const store = this.store.stats();
    return {
      series: this.seriesMeta.size,
      metrics: this.index.metrics(),
      watermark: this.watermark,
      counters: { ...this.counters },
      store,
      index: this.index.stats(),
      wal: this.wal ? this.wal.stats() : null,
      retentionPolicies: this.retention.list(),
      cardinality: {
        total: this.seriesMeta.size,
        limit: this.maxSeries,
        perMetric: this.index.metricCardinality(),
        perTag: this.index.tagCardinality(),
        highCardinalityTags: this.index.highCardinalityTags(100),
      },
      compression: {
        rawBytes: store.rawBytes,
        encodedBytes: store.encodedBytes,
        ratio: store.ratio,
        bytesPerPoint: store.bytesPerPoint,
      },
    };
  }
}
export function createTSDB(options = {}) {
  return new TSDB(options);
}
