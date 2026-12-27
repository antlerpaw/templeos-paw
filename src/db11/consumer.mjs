import { GroupNotFoundError, IllegalGenerationError, MemberNotFoundError, ValidationError } from "./errors.mjs";
import { lagForPartition, summarizeLag } from "./metrics.mjs";
import { createAssignor } from "./policies.mjs";
import { deepClone, resolveClock, topicPartitionKey, uid } from "./util.mjs";
import { assertGroupId } from "./validators.mjs";
export class ConsumerGroupCoordinator {
  constructor(broker, { clock = null } = {}) {
    this.broker = broker;
    this.clock = resolveClock(clock ?? broker.clock);
    this.groups = new Map();
  }
  now() {
    return this.clock.now();
  }
  getOrCreateGroup(groupId, options = {}) {
    assertGroupId(groupId);
    if (!this.groups.has(groupId)) {
      this.groups.set(groupId, {
        groupId,
        members: new Map(),
        generation: 0,
        assignment: new Map(),
        committed: new Map(),
        assignor: options.assignor ?? "range",
        sessionTimeoutMs: options.sessionTimeoutMs ?? 30000,
        state: "empty",
        createdAt: this.now(),
        rebalanceCount: 0,
      });
    }
    const group = this.groups.get(groupId);
    if (options.assignor) group.assignor = options.assignor;
    if (options.sessionTimeoutMs) group.sessionTimeoutMs = options.sessionTimeoutMs;
    return group;
  }
  getGroup(groupId) {
    const group = this.groups.get(groupId);
    if (!group) throw new GroupNotFoundError(groupId);
    return group;
  }
  partitionsForTopics(topics) {
    const partitions = [];
    for (const topicName of topics) {
      const topic = this.broker.getTopic(topicName);
      for (let partition = 0; partition < topic.config.partitions; partition += 1) partitions.push({ topic: topicName, partition });
    }
    return partitions;
  }
  join(groupId, memberId, topics, options = {}) {
    const group = this.getOrCreateGroup(groupId, options);
    const id = memberId ?? uid("member");
    const existing = group.members.get(id);
    group.members.set(id, {
      memberId: id,
      topics: [...topics],
      metadata: options.metadata ?? {},
      joinedAt: existing?.joinedAt ?? this.now(),
      lastHeartbeat: this.now(),
      onRebalance: options.onRebalance ?? existing?.onRebalance ?? null,
    });
    this.rebalance(groupId, existing ? "member-rejoined" : "member-joined");
    return { groupId, memberId: id, generation: group.generation, assignment: deepClone(group.assignment.get(id) ?? []) };
  }
  leave(groupId, memberId) {
    const group = this.getGroup(groupId);
    if (!group.members.delete(memberId)) throw new MemberNotFoundError(groupId, memberId);
    group.assignment.delete(memberId);
    if (group.members.size === 0) {
      group.state = "empty";
      group.generation += 1;
    } else {
      this.rebalance(groupId, "member-left");
    }
    return { groupId, memberId, generation: group.generation };
  }
  heartbeat(groupId, memberId, generation = null) {
    const group = this.getGroup(groupId);
    const member = group.members.get(memberId);
    if (!member) throw new MemberNotFoundError(groupId, memberId);
    if (generation !== null && generation !== group.generation) throw new IllegalGenerationError(groupId, group.generation, generation);
    member.lastHeartbeat = this.now();
    return { groupId, memberId, generation: group.generation, assignment: deepClone(group.assignment.get(memberId) ?? []) };
  }
  rebalance(groupId, reason = "manual") {
    const group = this.getGroup(groupId);
    const previous = new Map([...group.assignment.entries()].map(([member, owned]) => [member, deepClone(owned)]));
    const allTopics = [...new Set([...group.members.values()].flatMap((member) => member.topics))];
    const partitions = this.partitionsForTopics(allTopics);
    const memberIds = [...group.members.keys()];
    const assignor = createAssignor(group.assignor);
    const assignment = assignor.assign(memberIds, partitions, previous);
    group.assignment = assignment;
    group.generation += 1;
    group.rebalanceCount += 1;
    group.state = group.members.size === 0 ? "empty" : "stable";
    group.lastRebalanceAt = this.now();
    group.lastRebalanceReason = reason;
    for (const member of group.members.values()) {
      if (typeof member.onRebalance === "function") {
        const revoked = (previous.get(member.memberId) ?? []).filter((item) => !(assignment.get(member.memberId) ?? []).some((owned) => owned.topic === item.topic && owned.partition === item.partition));
        const assigned = (assignment.get(member.memberId) ?? []).filter((item) => !(previous.get(member.memberId) ?? []).some((owned) => owned.topic === item.topic && owned.partition === item.partition));
        member.onRebalance({ groupId, memberId: member.memberId, generation: group.generation, revoked, assigned, assignment: deepClone(assignment.get(member.memberId) ?? []), reason });
      }
    }
    return { groupId, generation: group.generation, assignment: this.assignmentSnapshot(group), reason };
  }
  assignmentSnapshot(group) {
    const out = {};
    for (const [member, owned] of group.assignment.entries()) out[member] = deepClone(owned);
    return out;
  }
  expireMembers(now = this.now()) {
    const expired = [];
    for (const group of this.groups.values()) {
      const stale = [...group.members.values()].filter((member) => now - member.lastHeartbeat > group.sessionTimeoutMs);
      for (const member of stale) {
        group.members.delete(member.memberId);
        group.assignment.delete(member.memberId);
        expired.push({ groupId: group.groupId, memberId: member.memberId });
      }
      if (stale.length > 0 && group.members.size > 0) this.rebalance(group.groupId, "session-timeout");
      if (stale.length > 0 && group.members.size === 0) group.state = "empty";
    }
    return expired;
  }
  commit(groupId, memberId, offsets, generation = null) {
    const group = this.getGroup(groupId);
    if (memberId && !group.members.has(memberId)) throw new MemberNotFoundError(groupId, memberId);
    if (generation !== null && generation !== group.generation) throw new IllegalGenerationError(groupId, group.generation, generation);
    const committed = [];
    for (const entry of offsets) {
      if (!Number.isInteger(entry.offset) || entry.offset < 0) throw new ValidationError("committed offset must be a non-negative integer");
      const key = topicPartitionKey(entry.topic, entry.partition);
      const previous = group.committed.get(key)?.offset ?? null;
      if (previous !== null && entry.offset < previous && !entry.allowRegression) {
        throw new ValidationError(`offset regression for ${key}: ${previous} -> ${entry.offset}`);
      }
      group.committed.set(key, { topic: entry.topic, partition: entry.partition, offset: entry.offset, metadata: entry.metadata ?? null, committedAt: this.now(), memberId });
      committed.push({ topic: entry.topic, partition: entry.partition, offset: entry.offset });
    }
    return committed;
  }
  committedOffset(groupId, topic, partition) {
    const group = this.groups.get(groupId);
    if (!group) return null;
    return group.committed.get(topicPartitionKey(topic, partition))?.offset ?? null;
  }
  committedOffsets(groupId) {
    const group = this.getGroup(groupId);
    return [...group.committed.values()].map((entry) => ({ ...entry }));
  }
  resetOffsets(groupId, topic, strategy = "earliest") {
    const group = this.getGroup(groupId);
    const topicData = this.broker.getTopic(topic);
    const out = [];
    for (let partition = 0; partition < topicData.config.partitions; partition += 1) {
      const log = topicData.partitions[partition];
      const offset = strategy === "latest" ? log.logEndOffset : log.logStartOffset;
      group.committed.set(topicPartitionKey(topic, partition), { topic, partition, offset, metadata: "reset", committedAt: this.now(), memberId: null });
      out.push({ topic, partition, offset });
    }
    return out;
  }
  lag(groupId) {
    const group = this.getGroup(groupId);
    const entries = [];
    const topics = [...new Set([...group.members.values()].flatMap((member) => member.topics))];
    const committedTopics = [...new Set([...group.committed.values()].map((entry) => entry.topic))];
    for (const topicName of [...new Set([...topics, ...committedTopics])]) {
      if (!this.broker.hasTopic(topicName)) continue;
      const topic = this.broker.getTopic(topicName);
      for (let partition = 0; partition < topic.config.partitions; partition += 1) {
        const log = topic.partitions[partition];
        const committed = this.committedOffset(groupId, topicName, partition);
        entries.push({
          topic: topicName,
          partition,
          logEndOffset: log.logEndOffset,
          committedOffset: committed,
          lag: lagForPartition(log.logEndOffset, committed),
        });
      }
    }
    return { groupId, partitions: entries, summary: summarizeLag(entries) };
  }
  describeGroup(groupId) {
    const group = this.getGroup(groupId);
    return {
      groupId,
      state: group.state,
      generation: group.generation,
      assignor: group.assignor,
      sessionTimeoutMs: group.sessionTimeoutMs,
      rebalanceCount: group.rebalanceCount,
      members: [...group.members.values()].map((member) => ({
        memberId: member.memberId,
        topics: [...member.topics],
        joinedAt: member.joinedAt,
        lastHeartbeat: member.lastHeartbeat,
        assignment: deepClone(group.assignment.get(member.memberId) ?? []),
      })),
      committed: this.committedOffsets(groupId),
      lag: this.lag(groupId),
    };
  }
  listGroups() {
    return [...this.groups.keys()].sort();
  }
  deleteGroup(groupId) {
    const group = this.getGroup(groupId);
    if (group.members.size > 0) throw new ValidationError(`group ${groupId} still has active members`);
    this.groups.delete(groupId);
    return true;
  }
  snapshot() {
    const groups = {};
    for (const [groupId, group] of this.groups.entries()) {
      groups[groupId] = {
        groupId,
        generation: group.generation,
        assignor: group.assignor,
        sessionTimeoutMs: group.sessionTimeoutMs,
        state: group.state,
        rebalanceCount: group.rebalanceCount,
        committed: [...group.committed.values()],
        members: [...group.members.values()].map((member) => ({ memberId: member.memberId, topics: member.topics, metadata: member.metadata, joinedAt: member.joinedAt, lastHeartbeat: member.lastHeartbeat })),
        assignment: this.assignmentSnapshot(group),
      };
    }
    return { groups };
  }
  restore(snapshot) {
    this.groups.clear();
    for (const [groupId, data] of Object.entries(snapshot.groups)) {
      const group = this.getOrCreateGroup(groupId, { assignor: data.assignor, sessionTimeoutMs: data.sessionTimeoutMs });
      group.generation = data.generation;
      group.state = data.state;
      group.rebalanceCount = data.rebalanceCount;
      for (const entry of data.committed) group.committed.set(topicPartitionKey(entry.topic, entry.partition), { ...entry });
      for (const member of data.members) group.members.set(member.memberId, { ...member, onRebalance: null });
      group.assignment = new Map(Object.entries(data.assignment).map(([member, owned]) => [member, deepClone(owned)]));
    }
    return this;
  }
}
export class Consumer {
  constructor(broker, coordinator, { groupId, memberId = null, autoOffsetReset = "earliest", enableAutoCommit = false, assignor = "range", sessionTimeoutMs = 30000, isolationLevel = "read_uncommitted" } = {}) {
    if (!groupId) throw new ValidationError("groupId is required");
    this.broker = broker;
    this.coordinator = coordinator;
    this.groupId = groupId;
    this.memberId = memberId ?? uid("member");
    this.autoOffsetReset = autoOffsetReset;
    this.enableAutoCommit = enableAutoCommit;
    this.assignor = assignor;
    this.sessionTimeoutMs = sessionTimeoutMs;
    this.isolationLevel = isolationLevel;
    this.positions = new Map();
    this.assignment = [];
    this.generation = null;
    this.paused = new Set();
    this.closed = false;
    this.subscribedTopics = [];
  }
  subscribe(topics, { onRebalance = null } = {}) {
    this.subscribedTopics = [...topics];
    const joined = this.coordinator.join(this.groupId, this.memberId, topics, { assignor: this.assignor, sessionTimeoutMs: this.sessionTimeoutMs, onRebalance });
    this.generation = joined.generation;
    this.assignment = joined.assignment;
    this.initPositions();
    return joined;
  }
  initPositions() {
    for (const item of this.assignment) {
      const key = topicPartitionKey(item.topic, item.partition);
      if (this.positions.has(key)) continue;
      const committed = this.coordinator.committedOffset(this.groupId, item.topic, item.partition);
      if (committed !== null) {
        this.positions.set(key, committed);
        continue;
      }
      const offsets = this.broker.getOffsets(item.topic, item.partition);
      if (this.autoOffsetReset === "latest") this.positions.set(key, offsets.latest);
      else if (this.autoOffsetReset === "none") throw new ValidationError(`no committed offset for ${key} and autoOffsetReset=none`);
      else this.positions.set(key, offsets.earliest);
    }
  }
  refreshAssignment() {
    const heartbeat = this.coordinator.heartbeat(this.groupId, this.memberId);
    if (heartbeat.generation !== this.generation) {
      this.generation = heartbeat.generation;
      this.assignment = heartbeat.assignment;
      this.initPositions();
    }
    return heartbeat;
  }
  poll(maxRecords = 100) {
    if (this.closed) throw new ValidationError("consumer is closed");
    this.refreshAssignment();
    const records = [];
    const perPartition = Math.max(1, Math.ceil(maxRecords / Math.max(1, this.assignment.length)));
    for (const item of this.assignment) {
      if (records.length >= maxRecords) break;
      const key = topicPartitionKey(item.topic, item.partition);
      if (this.paused.has(key)) continue;
      const position = this.positions.get(key) ?? 0;
      const fetched = this.broker.fetch(item.topic, item.partition, position, Math.min(perPartition, maxRecords - records.length), { isolationLevel: this.isolationLevel });
      for (const record of fetched) records.push(record);
      if (fetched.length > 0) this.positions.set(key, fetched[fetched.length - 1].offset + 1);
    }
    if (this.enableAutoCommit && records.length > 0) this.commitSync();
    return records;
  }
  position(topic, partition) {
    return this.positions.get(topicPartitionKey(topic, partition)) ?? null;
  }
  committed(topic, partition) {
    return this.coordinator.committedOffset(this.groupId, topic, partition);
  }
  seek(topic, partition, offset) {
    this.positions.set(topicPartitionKey(topic, partition), offset);
    return offset;
  }
  seekToBeginning(topic = null) {
    for (const item of this.assignment) {
      if (topic && item.topic !== topic) continue;
      this.seek(item.topic, item.partition, this.broker.getOffsets(item.topic, item.partition).earliest);
    }
  }
  seekToEnd(topic = null) {
    for (const item of this.assignment) {
      if (topic && item.topic !== topic) continue;
      this.seek(item.topic, item.partition, this.broker.getOffsets(item.topic, item.partition).latest);
    }
  }
  pause(topic, partition) {
    this.paused.add(topicPartitionKey(topic, partition));
  }
  resume(topic, partition) {
    this.paused.delete(topicPartitionKey(topic, partition));
  }
  commitSync(offsets = null) {
    const toCommit = offsets ?? this.assignment.map((item) => ({ topic: item.topic, partition: item.partition, offset: this.positions.get(topicPartitionKey(item.topic, item.partition)) ?? 0 }));
    return this.coordinator.commit(this.groupId, this.memberId, toCommit, this.generation);
  }
  async commitAsync(offsets = null) {
    return this.commitSync(offsets);
  }
  lag() {
    return this.coordinator.lag(this.groupId);
  }
  close() {
    if (this.closed) return;
    if (this.enableAutoCommit) {
      try {
        this.commitSync();
      } catch {
        void 0;
      }
    }
    try {
      this.coordinator.leave(this.groupId, this.memberId);
    } catch {
      void 0;
    }
    this.closed = true;
  }
}
export class Producer {
  constructor(broker, { producerId = null, partitioner = "key-hash", acks = "all", transactionalId = null, schemaSubject = null } = {}) {
    this.broker = broker;
    const initialized = broker.initProducer(producerId, { transactionalId });
    this.producerId = initialized.producerId;
    this.epoch = initialized.epoch;
    this.partitioner = partitioner;
    this.acks = acks;
    this.transactionalId = transactionalId;
    this.schemaSubject = schemaSubject;
    this.sequences = new Map();
    this.closed = false;
  }
  nextSequence(topic, partition) {
    const key = topicPartitionKey(topic, partition);
    const next = this.sequences.get(key) ?? 0;
    this.sequences.set(key, next + 1);
    return next;
  }
  send(topic, message = {}) {
    if (this.closed) throw new ValidationError("producer is closed");
    const topicData = this.broker.getTopic(topic);
    const partition = this.broker.choosePartition(topicData, { key: message.key ?? null, partition: message.partition ?? null, partitioner: message.partitioner ?? this.partitioner });
    const sequence = message.sequence ?? this.nextSequence(topic, partition);
    return this.broker.produce(topic, {
      ...message,
      partition,
      producerId: this.producerId,
      sequence,
      epoch: this.epoch,
      acks: message.acks ?? this.acks,
      schemaSubject: message.schemaSubject ?? this.schemaSubject,
    });
  }
  sendBatch(topic, messages) {
    return messages.map((message) => this.send(topic, message));
  }
  flush() {
    return this.broker.releaseDelayed();
  }
  close() {
    this.closed = true;
  }
}
