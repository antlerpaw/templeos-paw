import { downsampleSummary } from './aggregates.mjs';
import { ValidationError, parseDuration } from './model.mjs';
export class RetentionPolicy {
  constructor(options) {
    if (!options || !options.name) {
      throw new ValidationError('retention policy needs a name');
    }
    this.name = options.name;
    this.metric = options.metric ?? null;
    this.durationMs =
      options.durationMs ??
      (options.duration ? parseDuration(options.duration) : null);
    if (!this.durationMs || this.durationMs <= 0) {
      throw new ValidationError('retention policy needs a positive duration');
    }
    this.downsample = options.downsample
      ? {
          bucketMs:
            options.downsample.bucketMs ??
            parseDuration(options.downsample.bucket ?? '5m'),
          afterMs:
            options.downsample.afterMs ??
            (options.downsample.after
              ? parseDuration(options.downsample.after)
              : Math.floor(this.durationMs / 2)),
          targetMetric: options.downsample.targetMetric ?? null,
        }
      : null;
    this.enabled = options.enabled ?? true;
  }
  appliesTo(metric) {
    return this.enabled && (this.metric === null || this.metric === metric);
  }
  cutoff(now) {
    return now - this.durationMs;
  }
  downsampleCutoff(now) {
    if (!this.downsample) {
      return null;
    }
    return now - this.downsample.afterMs;
  }
  describe() {
    return {
      name: this.name,
      metric: this.metric,
      durationMs: this.durationMs,
      downsample: this.downsample,
      enabled: this.enabled,
    };
  }
}
export class RetentionManager {
  constructor() {
    this.policies = new Map();
    this.runs = [];
  }
  add(policyOrOptions) {
    const policy =
      policyOrOptions instanceof RetentionPolicy
        ? policyOrOptions
        : new RetentionPolicy(policyOrOptions);
    this.policies.set(policy.name, policy);
    return policy;
  }
  remove(name) {
    return this.policies.delete(name);
  }
  get(name) {
    return this.policies.get(name) ?? null;
  }
  list() {
    return [...this.policies.values()].map((policy) => policy.describe());
  }
  policyFor(metric) {
    let best = null;
    for (const policy of this.policies.values()) {
      if (!policy.appliesTo(metric)) {
        continue;
      }
      if (policy.metric === metric) {
        return policy;
      }
      best = policy;
    }
    return best;
  }
  apply(db, now = Date.now()) {
    const report = {
      now,
      policiesApplied: 0,
      droppedPoints: 0,
      downsampledPoints: 0,
      rollupPointsWritten: 0,
      seriesAffected: 0,
    };
    for (const policy of this.policies.values()) {
      if (!policy.enabled) {
        continue;
      }
      report.policiesApplied += 1;
      const cutoff = policy.cutoff(now);
      const metrics = policy.metric ? [policy.metric] : db.index.metrics();
      for (const metric of metrics) {
        if (policy.downsample) {
          const result = downsampleMetric(db, metric, policy, now);
          report.downsampledPoints += result.sourcePoints;
          report.rollupPointsWritten += result.rollupPoints;
        }
        const dropped = db.dropBefore(metric, cutoff);
        report.droppedPoints += dropped;
        if (dropped > 0) {
          report.seriesAffected += 1;
        }
      }
    }
    this.runs.push(report);
    if (this.runs.length > 100) {
      this.runs.shift();
    }
    return report;
  }
  lastRun() {
    return this.runs[this.runs.length - 1] ?? null;
  }
}
export function downsampleMetric(db, metric, policy, now = Date.now()) {
  const cutoff = policy.downsampleCutoff(now);
  const bucketMs = policy.downsample.bucketMs;
  const targetMetric =
    policy.downsample.targetMetric ?? `${metric}_rollup_${bucketMs}ms`;
  let sourcePoints = 0;
  let rollupPoints = 0;
  const seriesKeys = db.index.seriesForMetric(metric);
  for (const key of seriesKeys) {
    const tags = db.index.tagsOf(key);
    for (const field of db.store.fieldsFor(key)) {
      const points = db.store.points(key, field, null, cutoff);
      if (points.length === 0) {
        continue;
      }
      sourcePoints += points.length;
      const summaries = downsampleSummary(points, bucketMs);
      for (const summary of summaries) {
        if (summary.count === 0) {
          continue;
        }
        db.writeInternal({
          metric: targetMetric,
          tags: { ...tags, __field: field, __source: metric },
          ts: summary.ts,
          fields: {
            avg: summary.avg,
            min: summary.min,
            max: summary.max,
            sum: summary.sum,
            count: summary.count,
            p95: summary.p95,
          },
        });
        rollupPoints += 1;
      }
    }
  }
  return { sourcePoints, rollupPoints, targetMetric, cutoff, bucketMs };
}
export function compactDatabase(db, options = {}) {
  const now = options.now ?? Date.now();
  const sealBefore = options.sealBefore ?? now;
  const sealed = db.store.sealOlderThan(sealBefore);
  const compacted = db.store.compact();
  let retention = null;
  if (options.applyRetention) {
    retention = db.retention.apply(db, now);
  }
  return { sealed, compacted, retention, stats: db.stats() };
}
export function planRetention(db, now = Date.now()) {
  const plans = [];
  for (const policy of db.retention.policies.values()) {
    const metrics = policy.metric ? [policy.metric] : db.index.metrics();
    for (const metric of metrics) {
      const cutoff = policy.cutoff(now);
      let expiring = 0;
      for (const key of db.index.seriesForMetric(metric)) {
        for (const field of db.store.fieldsFor(key)) {
          expiring += db.store.points(key, field, null, cutoff).length;
        }
      }
      plans.push({
        policy: policy.name,
        metric,
        cutoff,
        expiringPoints: expiring,
        downsample: policy.downsample,
      });
    }
  }
  return plans;
}
