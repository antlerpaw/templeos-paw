import {
  AuthorizationError,
  BrokerUnavailableError,
  MessageTooLargeError,
  NotEnoughReplicasError,
  NotLeaderError,
  OutOfOrderSequenceError,
  PartitionNotFoundError,
  ProducerFencedError,
  QuotaExceededError,
  TopicExistsError,
  TopicNotFoundError,
  ValidationError,
} from "./errors.mjs";
import { MetricsRegistry } from "./metrics.mjs";
import { PartitionLog } from "./partition.mjs";
import { chooseLeader, computeIsr, createPartitioner } from "./policies.mjs";
import { byteLength, deepClone, resolveClock, topicPartitionKey, uid } from "./util.mjs";
import { assertPartitionCount, assertReplicationFactor, assertTopicName } from "./validators.mjs";
export const DEFAULT_TOPIC_CONFIG = Object.freeze({
  partitions: 1,
  replicationFactor: 1,
  retentionMs: 604800000,
  retentionBytes: -1,
  segmentBytes: 1048576,
  cleanupPolicy: "delete",
  maxMessageBytes: 1048576,
  minInsyncReplicas: 1,
  deleteRetentionMs: 86400000,
  priorityOrdering: false,
  schemaSubject: null,
});
export function normalizeTopicConfig(config = {}) {
  const merged = { ...DEFAULT_TOPIC_CONFIG, ...config };
  assertPartitionCount(merged.partitions);
  assertReplicationFactor(merged.replicationFactor);
  if (!["delete", "compact", "compact,delete"].includes(merged.cleanupPolicy)) throw new ValidationError(`invalid cleanupPolicy ${merged.cleanupPolicy}`);
  if (merged.minInsyncReplicas < 1) throw new ValidationError("minInsyncReplicas must be >= 1");
  if (merged.minInsyncReplicas > merged.replicationFactor) throw new ValidationError("minInsyncReplicas cannot exceed replicationFactor");
  return merged;
}
export class Broker {
  constructor({ brokerCount = 3, clock = null, schemaRegistry = null, onEvent = null, maxLagForIsr = 0 } = {}) {
    this.clock = resolveClock(clock);
    this.schemaRegistry = schemaRegistry;
    this.onEvent = onEvent;
    this.maxLagForIsr = maxLagForIsr;
    this.brokers = [];
    for (let id = 0; id < brokerCount; id += 1) this.brokers.push({ id, alive: true, rack: `rack-${id % 3}`, followerLag: 0 });
    this.topics = new Map();
    this.producers = new Map();
    this.metrics = new MetricsRegistry();
    this.partitioners = new Map();
    this.delayed = [];
    this.abortedTransactions = new Set();
    this.committedTransactions = new Set();
    this.acls = [];
    this.quotas = new Map();
    this.quotaUsage = new Map();
    this.controllerId = 0;
    this.clusterId = uid("cluster");
  }
  emit(type, payload) {
    this.metrics.inc(`events.${type}`);
    if (this.onEvent) this.onEvent({ type, payload: deepClone(payload), timestamp: this.clock.now() });
  }
  now() {
    return this.clock.now();
  }
  aliveBrokers() {
    return this.brokers.filter((broker) => broker.alive);
  }
  getBroker(id) {
    const broker = this.brokers.find((item) => item.id === id);
    if (!broker) throw new ValidationError(`unknown broker ${id}`);
    return broker;
  }
  createTopic(name, config = {}) {
    assertTopicName(name);
    if (this.topics.has(name)) throw new TopicExistsError(name);
    const normalized = normalizeTopicConfig(config);
    if (normalized.replicationFactor > this.brokers.length) throw new ValidationError("replicationFactor exceeds broker count");
    const partitions = [];
    const replicas = [];
    for (let partition = 0; partition < normalized.partitions; partition += 1) {
      partitions.push(new PartitionLog(name, partition, normalized));
      const replicaSet = [];
      for (let r = 0; r < normalized.replicationFactor; r += 1) {
        replicaSet.push({ brokerId: (partition + r) % this.brokers.length, logEndOffset: 0 });
      }
      const leader = replicaSet[0].brokerId;
      replicas.push({ leader, isr: replicaSet.map((replica) => replica.brokerId), replicas: replicaSet, leaderEpoch: 0 });
    }
    const topic = { name, config: normalized, partitions, replicas, createdAt: this.now() };
    this.topics.set(name, topic);
    this.emit("topic.created", { name, config: normalized });
    return this.describeTopic(name);
  }
  deleteTopic(name) {
    if (!this.topics.delete(name)) throw new TopicNotFoundError(name);
    this.delayed = this.delayed.filter((item) => item.topic !== name);
    this.emit("topic.deleted", { name });
    return true;
  }
  hasTopic(name) {
    return this.topics.has(name);
  }
  listTopics() {
    return [...this.topics.keys()].sort();
  }
  getTopic(name) {
    const topic = this.topics.get(name);
    if (!topic) throw new TopicNotFoundError(name);
    return topic;
  }
  describeTopic(name) {
    const topic = this.getTopic(name);
    return {
      name: topic.name,
      config: { ...topic.config },
      createdAt: topic.createdAt,
      partitions: topic.partitions.map((log, index) => ({
        ...log.describe(),
        leader: topic.replicas[index].leader,
        isr: [...topic.replicas[index].isr],
        replicas: topic.replicas[index].replicas.map((replica) => ({ ...replica, alive: this.getBroker(replica.brokerId).alive })),
        underReplicated: topic.replicas[index].isr.length < topic.config.replicationFactor,
        offline: topic.replicas[index].leader === null,
      })),
    };
  }
  alterTopicConfig(name, patch = {}) {
    const topic = this.getTopic(name);
    const merged = normalizeTopicConfig({ ...topic.config, ...patch, partitions: topic.config.partitions, replicationFactor: topic.config.replicationFactor });
    topic.config = merged;
    for (const log of topic.partitions) {
      log.config.retentionMs = merged.retentionMs;
      log.config.retentionBytes = merged.retentionBytes;
      log.config.cleanupPolicy = merged.cleanupPolicy;
      log.config.maxMessageBytes = merged.maxMessageBytes;
      log.config.segmentBytes = merged.segmentBytes;
      log.config.deleteRetentionMs = merged.deleteRetentionMs;
    }
    this.emit("topic.config.altered", { name, patch });
    return this.describeTopic(name);
  }
  addPartitions(name, newCount) {
    const topic = this.getTopic(name);
    assertPartitionCount(newCount);
    if (newCount <= topic.config.partitions) throw new ValidationError("new partition count must be greater than current");
    for (let partition = topic.config.partitions; partition < newCount; partition += 1) {
      topic.partitions.push(new PartitionLog(name, partition, topic.config));
      const replicaSet = [];
      for (let r = 0; r < topic.config.replicationFactor; r += 1) replicaSet.push({ brokerId: (partition + r) % this.brokers.length, logEndOffset: 0 });
      topic.replicas.push({ leader: replicaSet[0].brokerId, isr: replicaSet.map((replica) => replica.brokerId), replicas: replicaSet, leaderEpoch: 0 });
    }
    topic.config.partitions = newCount;
    this.emit("topic.partitions.added", { name, newCount });
    return this.describeTopic(name);
  }
  partitionerFor(name = "key-hash") {
    if (!this.partitioners.has(name)) this.partitioners.set(name, createPartitioner(name));
    return this.partitioners.get(name);
  }
  initProducer(producerId = null, { transactionalId = null } = {}) {
    const id = producerId ?? uid("producer");
    const existing = this.producers.get(id);
    const epoch = existing ? existing.epoch + 1 : 0;
    if (!existing) this.producers.set(id, { producerId: id, epoch, transactionalId, partitions: new Map() });
    else {
      existing.epoch = epoch;
      existing.transactionalId = transactionalId ?? existing.transactionalId;
    }
    this.emit("producer.initialized", { producerId: id, epoch });
    return { producerId: id, epoch };
  }
  producerState(producerId) {
    if (!this.producers.has(producerId)) this.initProducer(producerId);
    return this.producers.get(producerId);
  }
  addAcl({ principal, action, resource, effect = "allow" }) {
    const acl = { principal, action, resource, effect };
    this.acls.push(acl);
    return acl;
  }
  checkAcl(principal, action, resource) {
    if (!principal || this.acls.length === 0) return true;
    const matching = this.acls.filter((acl) => (acl.principal === principal || acl.principal === "*") && (acl.action === action || acl.action === "*") && (acl.resource === resource || acl.resource === "*"));
    if (matching.some((acl) => acl.effect === "deny")) throw new AuthorizationError(principal, action, resource);
    if (matching.length === 0) throw new AuthorizationError(principal, action, resource);
    return true;
  }
  setQuota(principal, bytesPerSecond) {
    this.quotas.set(principal, bytesPerSecond);
    return { principal, bytesPerSecond };
  }
  checkQuota(principal, bytes) {
    if (!principal || !this.quotas.has(principal)) return true;
    const window = Math.floor(this.now() / 1000);
    const key = `${principal}:${window}`;
    const used = (this.quotaUsage.get(key) ?? 0) + bytes;
    if (used > this.quotas.get(principal)) throw new QuotaExceededError(principal, this.quotas.get(principal), used);
    this.quotaUsage.set(key, used);
    return true;
  }
  choosePartition(topic, { key = null, partition = null, partitioner = "key-hash" } = {}) {
    if (partition !== null && partition !== undefined) {
      if (!Number.isInteger(partition) || partition < 0 || partition >= topic.config.partitions) throw new PartitionNotFoundError(topic.name, partition);
      return partition;
    }
    return this.partitionerFor(partitioner).partition(topic.name, key, topic.config.partitions);
  }
  produce(topicName, message = {}) {
    const topic = this.getTopic(topicName);
    this.releaseDelayed();
    const {
      key = null,
      value = null,
      headers = {},
      partition = null,
      partitioner = "key-hash",
      producerId = null,
      sequence = null,
      epoch = null,
      timestamp = null,
      delayMs = 0,
      priority = 0,
      acks = "all",
      principal = null,
      schemaSubject = null,
      transactionId = null,
    } = message;
    this.checkAcl(principal, "write", topicName);
    const size = byteLength(key) + byteLength(value) + byteLength(headers);
    if (size > topic.config.maxMessageBytes) throw new MessageTooLargeError(size, topic.config.maxMessageBytes);
    this.checkQuota(principal, size);
    const subject = schemaSubject ?? topic.config.schemaSubject;
    if (subject && this.schemaRegistry) this.schemaRegistry.assertValid(subject, value);
    const chosenPartition = this.choosePartition(topic, { key, partition, partitioner });
    if (delayMs > 0) {
      const visibleAt = this.now() + delayMs;
      const delayedId = uid("delayed");
      this.delayed.push({ id: delayedId, topic: topicName, visibleAt, message: { ...message, delayMs: 0, partition: chosenPartition } });
      this.metrics.inc("produce.delayed");
      return { topic: topicName, partition: chosenPartition, offset: null, delayed: true, delayedId, visibleAt };
    }
    const replicaInfo = topic.replicas[chosenPartition];
    if (replicaInfo.leader === null) throw new BrokerUnavailableError("none");
    const leaderBroker = this.getBroker(replicaInfo.leader);
    if (!leaderBroker.alive) throw new NotLeaderError(topicName, chosenPartition, replicaInfo.leader);
    const wantsAll = acks === "all" || acks === -1;
    if (wantsAll && replicaInfo.isr.length < topic.config.minInsyncReplicas) {
      throw new NotEnoughReplicasError(topicName, chosenPartition, replicaInfo.isr.length, topic.config.minInsyncReplicas);
    }
    if (producerId !== null && sequence !== null) {
      const state = this.producerState(producerId);
      if (epoch !== null && epoch < state.epoch) throw new ProducerFencedError(producerId, epoch);
      const tpKey = topicPartitionKey(topicName, chosenPartition);
      if (!state.partitions.has(tpKey)) state.partitions.set(tpKey, { lastSequence: -1, offsetsBySequence: new Map() });
      const partitionState = state.partitions.get(tpKey);
      if (partitionState.offsetsBySequence.has(sequence)) {
        this.metrics.inc("produce.duplicates");
        return { topic: topicName, partition: chosenPartition, offset: partitionState.offsetsBySequence.get(sequence), duplicate: true, timestamp: this.now() };
      }
      const expected = partitionState.lastSequence + 1;
      if (sequence !== expected) throw new OutOfOrderSequenceError(producerId, chosenPartition, expected, sequence);
    }
    const log = topic.partitions[chosenPartition];
    const started = Date.now();
    const record = log.append({ key, value, headers, timestamp: timestamp ?? this.now(), producerId, sequence, priority, transactionId });
    this.replicate(topic, chosenPartition);
    if (producerId !== null && sequence !== null) {
      const state = this.producerState(producerId);
      const partitionState = state.partitions.get(topicPartitionKey(topicName, chosenPartition));
      partitionState.lastSequence = sequence;
      partitionState.offsetsBySequence.set(sequence, record.offset);
      if (partitionState.offsetsBySequence.size > 10000) {
        const oldest = partitionState.offsetsBySequence.keys().next().value;
        partitionState.offsetsBySequence.delete(oldest);
      }
    }
    this.metrics.inc("produce.records");
    this.metrics.inc("produce.bytes", record.sizeBytes);
    this.metrics.observe("produce.latencyMs", Date.now() - started);
    this.emit("record.produced", { topic: topicName, partition: chosenPartition, offset: record.offset, key });
    return { topic: topicName, partition: chosenPartition, offset: record.offset, duplicate: false, timestamp: record.timestamp, leader: replicaInfo.leader, isr: [...replicaInfo.isr] };
  }
  produceBatch(topicName, messages) {
    if (!Array.isArray(messages)) throw new ValidationError("messages must be an array");
    return messages.map((message) => this.produce(topicName, message));
  }
  replicate(topic, partition) {
    const log = topic.partitions[partition];
    const info = topic.replicas[partition];
    for (const replica of info.replicas) {
      const broker = this.getBroker(replica.brokerId);
      if (!broker.alive) continue;
      if (replica.brokerId === info.leader) replica.logEndOffset = log.logEndOffset;
      else replica.logEndOffset = Math.max(replica.logEndOffset, log.logEndOffset - broker.followerLag);
    }
    const replicaViews = info.replicas.map((replica) => ({ ...replica, alive: this.getBroker(replica.brokerId).alive }));
    info.isr = computeIsr(replicaViews, log.logEndOffset, this.maxLagForIsr);
    if (!info.isr.includes(info.leader) && this.getBroker(info.leader).alive) info.isr.push(info.leader);
    const isrOffsets = info.replicas.filter((replica) => info.isr.includes(replica.brokerId)).map((replica) => replica.logEndOffset);
    if (isrOffsets.length > 0) log.advanceHighWatermark(Math.min(...isrOffsets));
    return info.isr;
  }
  releaseDelayed() {
    const now = this.now();
    const ready = this.delayed.filter((item) => item.visibleAt <= now);
    this.delayed = this.delayed.filter((item) => item.visibleAt > now);
    const released = [];
    for (const item of ready) released.push(this.produce(item.topic, item.message));
    return released;
  }
  tick() {
    return this.releaseDelayed();
  }
  pendingDelayed(topicName = null) {
    return this.delayed.filter((item) => !topicName || item.topic === topicName).map((item) => ({ id: item.id, topic: item.topic, visibleAt: item.visibleAt }));
  }
  fetch(topicName, partition, offset, maxRecords = 100, options = {}) {
    const topic = this.getTopic(topicName);
    this.releaseDelayed();
    if (!Number.isInteger(partition) || partition < 0 || partition >= topic.config.partitions) throw new PartitionNotFoundError(topicName, partition);
    const log = topic.partitions[partition];
    let records = log.read(offset, maxRecords, { ...options, abortedTransactions: this.abortedTransactions });
    if (topic.config.priorityOrdering) {
      records = [...records].sort((a, b) => b.priority - a.priority || a.offset - b.offset);
    }
    this.metrics.inc("fetch.records", records.length);
    return records;
  }
  fetchAll(topicName, { maxRecordsPerPartition = 1000 } = {}) {
    const topic = this.getTopic(topicName);
    const out = [];
    for (let partition = 0; partition < topic.config.partitions; partition += 1) {
      const log = topic.partitions[partition];
      out.push(...this.fetch(topicName, partition, log.logStartOffset, maxRecordsPerPartition));
    }
    return out;
  }
  getOffsets(topicName, partition) {
    const topic = this.getTopic(topicName);
    const log = topic.partitions[partition];
    if (!log) throw new PartitionNotFoundError(topicName, partition);
    return { topic: topicName, partition, earliest: log.logStartOffset, latest: log.logEndOffset, highWatermark: log.highWatermark };
  }
  offsetForTimestamp(topicName, partition, timestamp) {
    const topic = this.getTopic(topicName);
    const log = topic.partitions[partition];
    if (!log) throw new PartitionNotFoundError(topicName, partition);
    return log.offsetForTimestamp(timestamp);
  }
  runMaintenance(now = this.now()) {
    const results = [];
    for (const topic of this.topics.values()) {
      for (const log of topic.partitions) {
        const retention = log.applyRetention(now);
        const compaction = log.shouldCompact() || topic.config.cleanupPolicy.includes("compact") ? log.compact(now) : { removedRecords: 0, skipped: true };
        results.push({ topic: topic.name, partition: log.partition, retention, compaction });
      }
    }
    this.emit("maintenance.completed", { partitions: results.length });
    return results;
  }
  compactTopic(topicName, now = this.now()) {
    const topic = this.getTopic(topicName);
    return topic.partitions.map((log) => ({ partition: log.partition, ...log.compact(now) }));
  }
  applyRetention(topicName = null, now = this.now()) {
    const topics = topicName ? [this.getTopic(topicName)] : [...this.topics.values()];
    const out = [];
    for (const topic of topics) {
      for (const log of topic.partitions) out.push({ topic: topic.name, partition: log.partition, ...log.applyRetention(now) });
    }
    return out;
  }
  setFollowerLag(brokerId, lag) {
    const broker = this.getBroker(brokerId);
    broker.followerLag = lag;
    for (const topic of this.topics.values()) {
      for (let partition = 0; partition < topic.config.partitions; partition += 1) this.replicate(topic, partition);
    }
    return { brokerId, lag };
  }
  failBroker(brokerId) {
    const broker = this.getBroker(brokerId);
    broker.alive = false;
    const elections = [];
    for (const topic of this.topics.values()) {
      for (let partition = 0; partition < topic.config.partitions; partition += 1) {
        const info = topic.replicas[partition];
        const views = info.replicas.map((replica) => ({ ...replica, alive: this.getBroker(replica.brokerId).alive }));
        info.isr = info.isr.filter((id) => this.getBroker(id).alive);
        if (info.leader === brokerId) {
          const newLeader = chooseLeader(views, info.isr);
          info.leader = newLeader;
          info.leaderEpoch += 1;
          topic.partitions[partition].leaderEpoch = info.leaderEpoch;
          elections.push({ topic: topic.name, partition, oldLeader: brokerId, newLeader, leaderEpoch: info.leaderEpoch });
        }
      }
    }
    if (this.controllerId === brokerId) {
      const alive = this.aliveBrokers();
      this.controllerId = alive.length ? alive[0].id : null;
    }
    this.metrics.inc("broker.failures");
    this.emit("broker.failed", { brokerId, elections });
    return { brokerId, alive: false, elections, controllerId: this.controllerId };
  }
  recoverBroker(brokerId) {
    const broker = this.getBroker(brokerId);
    broker.alive = true;
    broker.followerLag = 0;
    const caughtUp = [];
    for (const topic of this.topics.values()) {
      for (let partition = 0; partition < topic.config.partitions; partition += 1) {
        const info = topic.replicas[partition];
        const log = topic.partitions[partition];
        if (info.leader === null) {
          info.leader = brokerId;
          info.leaderEpoch += 1;
        }
        for (const replica of info.replicas) {
          if (replica.brokerId === brokerId) {
            replica.logEndOffset = log.logEndOffset;
            caughtUp.push({ topic: topic.name, partition, logEndOffset: replica.logEndOffset });
          }
        }
        this.replicate(topic, partition);
      }
    }
    if (this.controllerId === null) this.controllerId = brokerId;
    this.metrics.inc("broker.recoveries");
    this.emit("broker.recovered", { brokerId, caughtUp });
    return { brokerId, alive: true, caughtUp, controllerId: this.controllerId };
  }
  describeCluster() {
    let totalPartitions = 0;
    let underReplicated = 0;
    let offline = 0;
    for (const topic of this.topics.values()) {
      totalPartitions += topic.config.partitions;
      for (const info of topic.replicas) {
        if (info.isr.length < topic.config.replicationFactor) underReplicated += 1;
        if (info.leader === null) offline += 1;
      }
    }
    return {
      clusterId: this.clusterId,
      controllerId: this.controllerId,
      brokers: this.brokers.map((broker) => ({ ...broker })),
      topics: this.listTopics(),
      totalPartitions,
      underReplicatedPartitions: underReplicated,
      offlinePartitions: offline,
      delayedMessages: this.delayed.length,
    };
  }
  markTransactionAborted(transactionId) {
    this.abortedTransactions.add(transactionId);
    this.committedTransactions.delete(transactionId);
  }
  markTransactionCommitted(transactionId) {
    this.committedTransactions.add(transactionId);
    this.abortedTransactions.delete(transactionId);
  }
  snapshot() {
    const topics = {};
    for (const [name, topic] of this.topics.entries()) {
      topics[name] = {
        name,
        config: { ...topic.config },
        createdAt: topic.createdAt,
        partitions: topic.partitions.map((log) => log.snapshot()),
        replicas: deepClone(topic.replicas),
      };
    }
    const producers = {};
    for (const [id, state] of this.producers.entries()) {
      const partitions = {};
      for (const [key, partitionState] of state.partitions.entries()) {
        partitions[key] = { lastSequence: partitionState.lastSequence, offsetsBySequence: [...partitionState.offsetsBySequence.entries()] };
      }
      producers[id] = { producerId: id, epoch: state.epoch, transactionalId: state.transactionalId, partitions };
    }
    return {
      clusterId: this.clusterId,
      controllerId: this.controllerId,
      brokers: deepClone(this.brokers),
      topics,
      producers,
      delayed: deepClone(this.delayed),
      abortedTransactions: [...this.abortedTransactions],
      committedTransactions: [...this.committedTransactions],
      acls: deepClone(this.acls),
      quotas: [...this.quotas.entries()],
    };
  }
  static restore(snapshot, options = {}) {
    const broker = new Broker({ brokerCount: snapshot.brokers.length, ...options });
    broker.clusterId = snapshot.clusterId;
    broker.controllerId = snapshot.controllerId;
    broker.brokers = deepClone(snapshot.brokers);
    for (const [name, topicData] of Object.entries(snapshot.topics)) {
      broker.topics.set(name, {
        name,
        config: { ...topicData.config },
        createdAt: topicData.createdAt,
        partitions: topicData.partitions.map((partition) => PartitionLog.restore(partition)),
        replicas: deepClone(topicData.replicas),
      });
    }
    for (const [id, state] of Object.entries(snapshot.producers)) {
      const partitions = new Map();
      for (const [key, partitionState] of Object.entries(state.partitions)) {
        partitions.set(key, { lastSequence: partitionState.lastSequence, offsetsBySequence: new Map(partitionState.offsetsBySequence) });
      }
      broker.producers.set(id, { producerId: id, epoch: state.epoch, transactionalId: state.transactionalId, partitions });
    }
    broker.delayed = deepClone(snapshot.delayed);
    broker.abortedTransactions = new Set(snapshot.abortedTransactions);
    broker.committedTransactions = new Set(snapshot.committedTransactions);
    broker.acls = deepClone(snapshot.acls ?? []);
    broker.quotas = new Map(snapshot.quotas ?? []);
    return broker;
  }
}
