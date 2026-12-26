import { SeededRng, deepClone } from "./rng.mjs";
function pairKey(a, b) {
  return `${a}->${b}`;
}
export class NetworkSimulator {
  constructor(options = {}) {
    this.rng = options.rng ?? new SeededRng(options.seed ?? "network");
    this.baseLatencyMs = options.baseLatencyMs ?? 5;
    this.jitterMs = options.jitterMs ?? 5;
    this.dropRate = options.dropRate ?? 0;
    this.duplicateRate = options.duplicateRate ?? 0;
    this.reorderWindowMs = options.reorderWindowMs ?? 0;
    this.queue = [];
    this.sequence = 0;
    this.blockedPairs = new Set();
    this.groups = null;
    this.linkOverrides = new Map();
    this.downNodes = new Set();
    this.stats = { sent: 0, delivered: 0, dropped: 0, duplicated: 0, partitioned: 0, toDownNode: 0, bytes: 0 };
    this.history = [];
    this.historyLimit = options.historyLimit ?? 2000;
  }
  setLatency(baseLatencyMs, jitterMs = this.jitterMs) {
    if (!(baseLatencyMs >= 0) || !(jitterMs >= 0)) throw new RangeError("latency");
    this.baseLatencyMs = baseLatencyMs;
    this.jitterMs = jitterMs;
  }
  setDropRate(rate) {
    if (!(rate >= 0 && rate <= 1)) throw new RangeError("drop rate");
    this.dropRate = rate;
  }
  setDuplicateRate(rate) {
    if (!(rate >= 0 && rate <= 1)) throw new RangeError("duplicate rate");
    this.duplicateRate = rate;
  }
  setLink(from, to, override) {
    this.linkOverrides.set(pairKey(from, to), { ...override });
  }
  clearLink(from, to) {
    this.linkOverrides.delete(pairKey(from, to));
  }
  blockPair(a, b) {
    this.blockedPairs.add(pairKey(a, b));
    this.blockedPairs.add(pairKey(b, a));
  }
  unblockPair(a, b) {
    this.blockedPairs.delete(pairKey(a, b));
    this.blockedPairs.delete(pairKey(b, a));
  }
  partition(groups) {
    if (!Array.isArray(groups) || groups.length < 2) throw new TypeError("partition groups");
    this.groups = groups.map((group) => new Set(group));
  }
  heal() {
    this.groups = null;
    this.blockedPairs.clear();
  }
  isPartitioned(from, to) {
    if (from === to) return false;
    if (this.blockedPairs.has(pairKey(from, to))) return true;
    if (!this.groups) return false;
    let fromGroup = -1;
    let toGroup = -1;
    this.groups.forEach((group, index) => {
      if (group.has(from)) fromGroup = index;
      if (group.has(to)) toGroup = index;
    });
    if (fromGroup === -1 || toGroup === -1) return false;
    return fromGroup !== toGroup;
  }
  setNodeDown(id, down = true) {
    if (down) this.downNodes.add(id);
    else this.downNodes.delete(id);
  }
  latencyFor(from, to) {
    const override = this.linkOverrides.get(pairKey(from, to));
    const base = override?.latencyMs ?? this.baseLatencyMs;
    const jitter = override?.jitterMs ?? this.jitterMs;
    let latency = base + (jitter ? this.rng.nextInt(0, jitter + 1) : 0);
    if (this.reorderWindowMs > 0) latency += this.rng.nextInt(0, this.reorderWindowMs + 1);
    if (override?.extraLatencyMs) latency += override.extraLatencyMs;
    return latency;
  }
  dropRateFor(from, to) {
    const override = this.linkOverrides.get(pairKey(from, to));
    return override?.dropRate ?? this.dropRate;
  }
  send(from, to, message, now) {
    this.stats.sent++;
    const size = JSON.stringify(message).length;
    this.stats.bytes += size;
    if (this.downNodes.has(from) || this.downNodes.has(to)) {
      this.stats.toDownNode++;
      this.record(now, from, to, message.type, "down");
      return { queued: false, reason: "down" };
    }
    if (this.isPartitioned(from, to)) {
      this.stats.partitioned++;
      this.record(now, from, to, message.type, "partition");
      return { queued: false, reason: "partition" };
    }
    if (this.rng.bool(this.dropRateFor(from, to))) {
      this.stats.dropped++;
      this.record(now, from, to, message.type, "dropped");
      return { queued: false, reason: "dropped" };
    }
    const deliverAt = now + this.latencyFor(from, to);
    this.enqueue(from, to, message, deliverAt, now);
    let duplicated = false;
    if (this.rng.bool(this.duplicateRate)) {
      duplicated = true;
      this.stats.duplicated++;
      this.enqueue(from, to, message, deliverAt + 1 + this.rng.nextInt(0, 5), now);
    }
    this.record(now, from, to, message.type, duplicated ? "queued+dup" : "queued");
    return { queued: true, deliverAt, duplicated };
  }
  enqueue(from, to, message, deliverAt, sentAt) {
    const item = { from, to, message: deepClone(message), deliverAt, sentAt, sequence: this.sequence++ };
    let index = this.queue.length;
    while (index > 0) {
      const prev = this.queue[index - 1];
      if (prev.deliverAt < deliverAt || (prev.deliverAt === deliverAt && prev.sequence < item.sequence)) break;
      index--;
    }
    this.queue.splice(index, 0, item);
    return item;
  }
  record(now, from, to, type, outcome) {
    this.history.push({ now, from, to, type, outcome });
    if (this.history.length > this.historyLimit) this.history.splice(0, this.history.length - this.historyLimit);
  }
  deliverDue(now, handler) {
    let delivered = 0;
    while (this.queue.length && this.queue[0].deliverAt <= now) {
      const item = this.queue.shift();
      if (this.downNodes.has(item.to) || this.downNodes.has(item.from)) {
        this.stats.toDownNode++;
        continue;
      }
      if (this.isPartitioned(item.from, item.to)) {
        this.stats.partitioned++;
        continue;
      }
      this.stats.delivered++;
      delivered++;
      handler(item.from, item.to, deepClone(item.message), item.deliverAt);
    }
    return delivered;
  }
  inFlight() {
    return this.queue.length;
  }
  inFlightByType() {
    const counts = {};
    for (const item of this.queue) counts[item.message.type] = (counts[item.message.type] ?? 0) + 1;
    return counts;
  }
  nextDeliveryTime() {
    return this.queue.length ? this.queue[0].deliverAt : null;
  }
  drain(handler, maxTime = Infinity) {
    let now = this.nextDeliveryTime();
    let total = 0;
    while (now !== null && now <= maxTime) {
      total += this.deliverDue(now, handler);
      now = this.nextDeliveryTime();
    }
    return total;
  }
  clear() {
    const dropped = this.queue.length;
    this.queue = [];
    return dropped;
  }
  summary() {
    return {
      ...this.stats,
      inFlight: this.inFlight(),
      partitioned: this.groups !== null,
      dropRate: this.dropRate,
      baseLatencyMs: this.baseLatencyMs,
      jitterMs: this.jitterMs,
    };
  }
}
export function splitIntoGroups(ids, rng, groupCount = 2) {
  if (groupCount < 2 || groupCount > ids.length) throw new RangeError("group count");
  const shuffled = rng.shuffle(ids);
  const groups = Array.from({ length: groupCount }, () => []);
  shuffled.forEach((id, index) => groups[index % groupCount].push(id));
  for (let i = 0; i < groupCount; i++) {
    if (!groups[i].length) groups[i].push(groups[(i + 1) % groupCount].pop());
  }
  return groups;
}
export function majorityPartition(ids, minoritySize) {
  if (minoritySize < 1 || minoritySize >= ids.length) throw new RangeError("minority size");
  return [ids.slice(0, minoritySize), ids.slice(minoritySize)];
}
