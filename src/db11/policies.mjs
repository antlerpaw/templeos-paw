import { ValidationError } from "./errors.mjs";
import { fnv1a32, murmurish, seededRandom } from "./util.mjs";
export function keyHashPartition(key, partitionCount) {
  if (key === null || key === undefined) throw new ValidationError("key-hash partitioner requires a key");
  return fnv1a32(String(key)) % partitionCount;
}
export function murmurPartition(key, partitionCount) {
  if (key === null || key === undefined) throw new ValidationError("murmur partitioner requires a key");
  return murmurish(String(key)) % partitionCount;
}
export class RoundRobinPartitioner {
  constructor() {
    this.counter = 0;
  }
  partition(topic, key, partitionCount) {
    const result = this.counter % partitionCount;
    this.counter += 1;
    return result;
  }
  reset() {
    this.counter = 0;
  }
}
export class StickyPartitioner {
  constructor({ batchSize = 100 } = {}) {
    this.batchSize = batchSize;
    this.current = 0;
    this.inBatch = 0;
  }
  partition(topic, key, partitionCount) {
    if (key !== null && key !== undefined) return keyHashPartition(key, partitionCount);
    if (this.inBatch >= this.batchSize) {
      this.current = (this.current + 1) % partitionCount;
      this.inBatch = 0;
    }
    this.inBatch += 1;
    return this.current % partitionCount;
  }
  reset() {
    this.current = 0;
    this.inBatch = 0;
  }
}
export class RandomPartitioner {
  constructor(seed = 42) {
    this.random = seededRandom(seed);
  }
  partition(topic, key, partitionCount) {
    if (key !== null && key !== undefined) return keyHashPartition(key, partitionCount);
    return Math.floor(this.random() * partitionCount);
  }
}
export function createPartitioner(name = "key-hash", options = {}) {
  if (name === "key-hash") {
    const fallback = new RoundRobinPartitioner();
    return {
      name,
      partition(topic, key, partitionCount) {
        if (key !== null && key !== undefined) return keyHashPartition(key, partitionCount);
        return fallback.partition(topic, key, partitionCount);
      },
    };
  }
  if (name === "round-robin") return new RoundRobinPartitioner();
  if (name === "sticky") return new StickyPartitioner(options);
  if (name === "random") return new RandomPartitioner(options.seed ?? 42);
  if (name === "explicit") {
    return {
      name,
      partition() {
        throw new ValidationError("explicit partitioner requires an explicit partition");
      },
    };
  }
  throw new ValidationError(`unknown partitioner: ${name}`);
}
export function rangeAssign(members, partitions) {
  const sortedMembers = [...members].sort();
  const sortedPartitions = [...partitions].sort((a, b) => a.partition - b.partition || a.topic.localeCompare(b.topic));
  const assignment = new Map(sortedMembers.map((member) => [member, []]));
  if (sortedMembers.length === 0) return assignment;
  const perMember = Math.ceil(sortedPartitions.length / sortedMembers.length);
  sortedMembers.forEach((member, index) => {
    assignment.set(member, sortedPartitions.slice(index * perMember, (index + 1) * perMember));
  });
  return assignment;
}
export function roundRobinAssign(members, partitions) {
  const sortedMembers = [...members].sort();
  const sortedPartitions = [...partitions].sort((a, b) => a.topic.localeCompare(b.topic) || a.partition - b.partition);
  const assignment = new Map(sortedMembers.map((member) => [member, []]));
  if (sortedMembers.length === 0) return assignment;
  sortedPartitions.forEach((partition, index) => {
    assignment.get(sortedMembers[index % sortedMembers.length]).push(partition);
  });
  return assignment;
}
export function stickyAssign(members, partitions, previousAssignment = new Map()) {
  const sortedMembers = [...members].sort();
  const assignment = new Map(sortedMembers.map((member) => [member, []]));
  const unassigned = [];
  const partitionKey = (p) => `${p.topic}:${p.partition}`;
  const wanted = new Set(partitions.map(partitionKey));
  for (const partition of partitions) {
    let owner = null;
    for (const [member, owned] of previousAssignment.entries()) {
      if (!sortedMembers.includes(member)) continue;
      if (owned.some((item) => partitionKey(item) === partitionKey(partition))) owner = member;
    }
    if (owner) assignment.get(owner).push(partition);
    else unassigned.push(partition);
  }
  for (const partition of unassigned) {
    let target = sortedMembers[0];
    for (const member of sortedMembers) {
      if (assignment.get(member).length < assignment.get(target).length) target = member;
    }
    if (target) assignment.get(target).push(partition);
  }
  for (const [member, owned] of assignment.entries()) {
    assignment.set(member, owned.filter((item) => wanted.has(partitionKey(item))));
  }
  return assignment;
}
export function cooperativeStickyAssign(members, partitions, previousAssignment = new Map()) {
  const sticky = stickyAssign(members, partitions, previousAssignment);
  const revoked = new Map();
  for (const [member, owned] of previousAssignment.entries()) {
    const kept = new Set((sticky.get(member) ?? []).map((p) => `${p.topic}:${p.partition}`));
    revoked.set(member, owned.filter((p) => !kept.has(`${p.topic}:${p.partition}`)));
  }
  return { assignment: sticky, revoked };
}
export function createAssignor(name = "range") {
  if (name === "range") return { name, assign: (members, partitions) => rangeAssign(members, partitions) };
  if (name === "roundrobin") return { name, assign: (members, partitions) => roundRobinAssign(members, partitions) };
  if (name === "sticky") return { name, assign: (members, partitions, previous) => stickyAssign(members, partitions, previous) };
  if (name === "cooperative-sticky") return { name, assign: (members, partitions, previous) => cooperativeStickyAssign(members, partitions, previous).assignment };
  throw new ValidationError(`unknown assignor: ${name}`);
}
export function assignmentBalance(assignment) {
  const sizes = [...assignment.values()].map((items) => items.length);
  if (sizes.length === 0) return { min: 0, max: 0, spread: 0, balanced: true };
  const min = Math.min(...sizes);
  const max = Math.max(...sizes);
  return { min, max, spread: max - min, balanced: max - min <= 1 };
}
export function movementCount(previousAssignment, nextAssignment) {
  const ownerOf = (assignment) => {
    const map = new Map();
    for (const [member, owned] of assignment.entries()) {
      for (const item of owned) map.set(`${item.topic}:${item.partition}`, member);
    }
    return map;
  };
  const before = ownerOf(previousAssignment);
  const after = ownerOf(nextAssignment);
  let moved = 0;
  for (const [key, owner] of after.entries()) {
    if (before.has(key) && before.get(key) !== owner) moved += 1;
  }
  return moved;
}
export const BACKOFF_STRATEGIES = Object.freeze({
  fixed: (attempt, baseMs) => baseMs,
  linear: (attempt, baseMs) => baseMs * (attempt + 1),
  exponential: (attempt, baseMs) => baseMs * 2 ** attempt,
  fibonacci: (attempt, baseMs) => {
    let a = 1;
    let b = 1;
    for (let i = 0; i < attempt; i += 1) [a, b] = [b, a + b];
    return baseMs * a;
  },
});
export function retryDelay(strategy, attempt, { baseMs = 100, maxMs = 30000, jitterRatio = 0 } = {}) {
  const fn = BACKOFF_STRATEGIES[strategy];
  if (!fn) throw new ValidationError(`unknown backoff strategy: ${strategy}`);
  const capped = Math.min(maxMs, fn(attempt, baseMs));
  if (jitterRatio <= 0) return Math.round(capped);
  const jitter = capped * jitterRatio * (Math.random() * 2 - 1);
  return Math.max(0, Math.round(capped + jitter));
}
export function effectivePriority(message, now, { agingMs = 60000, maxBoost = 10 } = {}) {
  const base = message.priority ?? 0;
  const waited = Math.max(0, now - (message.enqueuedAt ?? message.timestamp ?? now));
  const boost = Math.min(maxBoost, Math.floor(waited / agingMs));
  return base + boost;
}
export function compareQueueMessages(a, b, now, options = {}) {
  const priorityA = effectivePriority(a, now, options);
  const priorityB = effectivePriority(b, now, options);
  if (priorityA !== priorityB) return priorityB - priorityA;
  return (a.sequenceNumber ?? 0) - (b.sequenceNumber ?? 0);
}
export function retentionDecision(record, now, config) {
  if (config.retentionMs >= 0 && now - record.timestamp > config.retentionMs) return "delete-expired";
  if (config.cleanupPolicy?.includes("compact") && record.key !== null) return "compact-candidate";
  return "keep";
}
export function isTombstone(record) {
  return record.key !== null && record.key !== undefined && record.value === null;
}
export function shouldElectLeader(replica, isr) {
  return replica.alive && isr.includes(replica.brokerId);
}
export function chooseLeader(replicas, isr) {
  const candidates = replicas.filter((replica) => replica.alive && isr.includes(replica.brokerId));
  if (candidates.length === 0) {
    const alive = replicas.filter((replica) => replica.alive);
    if (alive.length === 0) return null;
    return alive.sort((a, b) => b.logEndOffset - a.logEndOffset)[0].brokerId;
  }
  return candidates.sort((a, b) => b.logEndOffset - a.logEndOffset)[0].brokerId;
}
export function computeIsr(replicas, leaderLogEnd, maxLag = 0) {
  return replicas.filter((replica) => replica.alive && leaderLogEnd - replica.logEndOffset <= maxLag).map((replica) => replica.brokerId);
}
