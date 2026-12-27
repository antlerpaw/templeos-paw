import { ValidationError } from "./errors.mjs";
import { healthScore } from "./metrics.mjs";
export const TOPIC_TEMPLATES = Object.freeze({
  "event-stream": { partitions: 6, replicationFactor: 3, retentionMs: 604800000, cleanupPolicy: "delete", minInsyncReplicas: 2 },
  "compacted-changelog": { partitions: 6, replicationFactor: 3, retentionMs: -1, cleanupPolicy: "compact", minInsyncReplicas: 2 },
  "audit-log": { partitions: 3, replicationFactor: 3, retentionMs: 2592000000, cleanupPolicy: "delete", minInsyncReplicas: 2 },
  "low-latency": { partitions: 12, replicationFactor: 2, retentionMs: 86400000, cleanupPolicy: "delete", minInsyncReplicas: 1 },
  "priority-tasks": { partitions: 1, replicationFactor: 2, retentionMs: 604800000, cleanupPolicy: "delete", priorityOrdering: true },
  "single-partition-ordered": { partitions: 1, replicationFactor: 3, retentionMs: 604800000, cleanupPolicy: "delete", minInsyncReplicas: 2 },
});
export function topicConfigFromTemplate(template, overrides = {}) {
  const base = TOPIC_TEMPLATES[template];
  if (!base) throw new ValidationError(`unknown topic template: ${template}`);
  return { ...base, ...overrides };
}
export const QUEUE_TEMPLATES = Object.freeze({
  "standard-tasks": { fifo: false, visibilityTimeoutMs: 30000, maxReceiveCount: 5 },
  "fifo-ordered": { fifo: true, visibilityTimeoutMs: 30000, maxReceiveCount: 5, contentBasedDeduplication: false },
  "fifo-content-dedup": { fifo: true, visibilityTimeoutMs: 30000, maxReceiveCount: 3, contentBasedDeduplication: true },
  "long-running": { fifo: false, visibilityTimeoutMs: 900000, maxReceiveCount: 3 },
  "priority-work": { fifo: false, visibilityTimeoutMs: 60000, maxReceiveCount: 5, priorityAgingMs: 30000 },
});
export function queueConfigFromTemplate(template, overrides = {}) {
  const base = QUEUE_TEMPLATES[template];
  if (!base) throw new ValidationError(`unknown queue template: ${template}`);
  return { ...base, ...overrides };
}
export function describeConfig(config) {
  return Object.entries(config).map(([name, value]) => ({ name, value, source: "dynamic" }));
}
export function validateTopicNameDetailed(name) {
  const issues = [];
  if (typeof name !== "string") issues.push("name must be a string");
  else {
    if (name.length === 0) issues.push("name must not be empty");
    if (name.length > 249) issues.push("name exceeds 249 characters");
    if (/[^A-Za-z0-9._-]/.test(name)) issues.push("name contains illegal characters");
    if (name === "." || name === "..") issues.push("name must not be . or ..");
    if (name.includes(".") && name.includes("_")) issues.push("name mixes . and _ which can collide in metrics");
  }
  return { valid: issues.length === 0, issues };
}
export function clusterHealth(broker, coordinator = null) {
  const cluster = broker.describeCluster();
  let maxLag = 0;
  const groupLags = [];
  if (coordinator) {
    for (const groupId of coordinator.listGroups()) {
      const lag = coordinator.lag(groupId);
      maxLag = Math.max(maxLag, lag.summary.maxLag);
      groupLags.push({ groupId, totalLag: lag.summary.totalLag, maxLag: lag.summary.maxLag });
    }
  }
  const score = healthScore({
    underReplicated: cluster.underReplicatedPartitions,
    offlinePartitions: cluster.offlinePartitions,
    totalPartitions: cluster.totalPartitions,
    maxLag,
  });
  return {
    score,
    status: score >= 90 ? "healthy" : score >= 60 ? "degraded" : "critical",
    cluster,
    groupLags,
    maxLag,
  };
}
export function partitionSkew(broker, topicName) {
  const description = broker.describeTopic(topicName);
  const counts = description.partitions.map((partition) => partition.recordCount);
  const total = counts.reduce((sum, count) => sum + count, 0);
  const average = counts.length ? total / counts.length : 0;
  const max = counts.length ? Math.max(...counts) : 0;
  const min = counts.length ? Math.min(...counts) : 0;
  return {
    topic: topicName,
    totalRecords: total,
    averagePerPartition: average,
    min,
    max,
    skewRatio: average > 0 ? max / average : 0,
    balanced: average === 0 || max / average < 1.5,
    counts,
  };
}
export function estimateStorageBytes(broker) {
  let total = 0;
  const perTopic = {};
  for (const topicName of broker.listTopics()) {
    const description = broker.describeTopic(topicName);
    const bytes = description.partitions.reduce((sum, partition) => sum + partition.sizeBytes * description.config.replicationFactor, 0);
    perTopic[topicName] = bytes;
    total += bytes;
  }
  return { totalBytes: total, perTopic };
}
export function recommendPartitions({ targetThroughputPerSecond, perPartitionThroughput = 10000, consumerParallelism = 1 }) {
  if (!Number.isFinite(targetThroughputPerSecond) || targetThroughputPerSecond <= 0) throw new ValidationError("targetThroughputPerSecond must be positive");
  const byThroughput = Math.ceil(targetThroughputPerSecond / perPartitionThroughput);
  return Math.max(byThroughput, consumerParallelism, 1);
}
export function recommendVisibilityTimeout({ p99ProcessingMs, safetyFactor = 2 }) {
  if (!Number.isFinite(p99ProcessingMs) || p99ProcessingMs <= 0) throw new ValidationError("p99ProcessingMs must be positive");
  return Math.round(p99ProcessingMs * safetyFactor);
}
export class AclManager {
  constructor() {
    this.acls = [];
  }
  allow(principal, action, resource) {
    this.acls.push({ principal, action, resource, effect: "allow" });
    return this;
  }
  deny(principal, action, resource) {
    this.acls.push({ principal, action, resource, effect: "deny" });
    return this;
  }
  isAllowed(principal, action, resource) {
    const matching = this.acls.filter((acl) => (acl.principal === principal || acl.principal === "*") && (acl.action === action || acl.action === "*") && (acl.resource === resource || acl.resource === "*"));
    if (matching.some((acl) => acl.effect === "deny")) return false;
    return matching.length > 0;
  }
  list() {
    return [...this.acls];
  }
  remove(principal, action, resource) {
    const before = this.acls.length;
    this.acls = this.acls.filter((acl) => !(acl.principal === principal && acl.action === action && acl.resource === resource));
    return before - this.acls.length;
  }
}
