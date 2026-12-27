import { MessageTooLargeError, QueueExistsError, QueueNotFoundError, ReceiptHandleInvalidError, ValidationError } from "./errors.mjs";
import { compareQueueMessages } from "./policies.mjs";
import { byteLength, deepClone, fnv1a64Hex, resolveClock, stableStringify, uid } from "./util.mjs";
import { assertQueueName } from "./validators.mjs";
export const DEFAULT_QUEUE_CONFIG = Object.freeze({
  fifo: false,
  visibilityTimeoutMs: 30000,
  delayMs: 0,
  maxMessageBytes: 262144,
  retentionMs: 345600000,
  maxReceiveCount: null,
  deadLetterQueue: null,
  deduplicationWindowMs: 300000,
  contentBasedDeduplication: false,
  priorityAgingMs: 60000,
});
export class MessageQueue {
  constructor(name, config = {}, clock = null) {
    assertQueueName(name);
    this.name = name;
    this.config = { ...DEFAULT_QUEUE_CONFIG, ...config };
    if (name.endsWith(".fifo")) this.config.fifo = true;
    this.clock = resolveClock(clock);
    this.messages = new Map();
    this.dedupIndex = new Map();
    this.sequenceCounter = 0;
    this.createdAt = this.clock.now();
    this.stats = { sent: 0, received: 0, deleted: 0, deduplicated: 0, deadLettered: 0, expired: 0, visibilityChanges: 0 };
    this.tags = {};
  }
  now() {
    return this.clock.now();
  }
  dedupKeyFor({ dedupId = null, body = null, groupId = null }) {
    if (dedupId) return `id:${dedupId}`;
    if (this.config.contentBasedDeduplication) return `content:${fnv1a64Hex(stableStringify(body))}`;
    if (this.config.fifo && groupId) return null;
    return null;
  }
  send({ body = null, groupId = null, dedupId = null, delayMs = null, priority = 0, attributes = {} } = {}) {
    if (body === null || body === undefined) throw new ValidationError("message body is required");
    const size = byteLength(body);
    if (size > this.config.maxMessageBytes) throw new MessageTooLargeError(size, this.config.maxMessageBytes);
    if (this.config.fifo && !groupId) throw new ValidationError("FIFO queue requires groupId (MessageGroupId)");
    this.pruneDedup();
    const dedupKey = this.dedupKeyFor({ dedupId, body, groupId });
    if (dedupKey && this.dedupIndex.has(dedupKey)) {
      const existing = this.dedupIndex.get(dedupKey);
      this.stats.deduplicated += 1;
      return { messageId: existing.messageId, sequenceNumber: existing.sequenceNumber, deduplicated: true, queue: this.name };
    }
    const now = this.now();
    const effectiveDelay = delayMs ?? this.config.delayMs;
    this.sequenceCounter += 1;
    const message = {
      messageId: uid("msg"),
      queue: this.name,
      body: deepClone(body),
      groupId: groupId ?? "default",
      dedupId,
      priority,
      attributes: deepClone(attributes),
      sequenceNumber: this.sequenceCounter,
      enqueuedAt: now,
      visibleAt: now + effectiveDelay,
      receiveCount: 0,
      firstReceivedAt: null,
      lastReceivedAt: null,
      receiptHandle: null,
      state: effectiveDelay > 0 ? "delayed" : "available",
      sizeBytes: size,
    };
    this.messages.set(message.messageId, message);
    if (dedupKey) this.dedupIndex.set(dedupKey, { messageId: message.messageId, sequenceNumber: message.sequenceNumber, expiresAt: now + this.config.deduplicationWindowMs });
    this.stats.sent += 1;
    return { messageId: message.messageId, sequenceNumber: message.sequenceNumber, deduplicated: false, queue: this.name, visibleAt: message.visibleAt };
  }
  sendBatch(entries) {
    if (!Array.isArray(entries)) throw new ValidationError("entries must be an array");
    const successful = [];
    const failed = [];
    entries.forEach((entry, index) => {
      try {
        successful.push({ index, ...this.send(entry) });
      } catch (error) {
        failed.push({ index, error: error.message, code: error.code ?? "ERROR" });
      }
    });
    return { successful, failed };
  }
  pruneDedup() {
    const now = this.now();
    for (const [key, entry] of this.dedupIndex.entries()) {
      if (entry.expiresAt <= now) this.dedupIndex.delete(key);
    }
  }
  expireMessages() {
    const now = this.now();
    let expired = 0;
    for (const [id, message] of this.messages.entries()) {
      if (now - message.enqueuedAt > this.config.retentionMs) {
        this.messages.delete(id);
        expired += 1;
      }
    }
    this.stats.expired += expired;
    return expired;
  }
  refreshStates() {
    const now = this.now();
    this.expireMessages();
    for (const message of this.messages.values()) {
      if (message.state === "delayed" && message.visibleAt <= now) message.state = "available";
      if (message.state === "inflight" && message.visibleAt <= now) {
        message.state = "available";
        message.receiptHandle = null;
      }
    }
  }
  inflightGroups() {
    const groups = new Set();
    for (const message of this.messages.values()) {
      if (message.state === "inflight") groups.add(message.groupId);
    }
    return groups;
  }
  receive({ maxMessages = 1, visibilityTimeoutMs = null, waitTimeMs = 0 } = {}) {
    void waitTimeMs;
    this.refreshStates();
    const now = this.now();
    const visibility = visibilityTimeoutMs ?? this.config.visibilityTimeoutMs;
    const blockedGroups = this.config.fifo ? this.inflightGroups() : new Set();
    const candidates = [...this.messages.values()]
      .filter((message) => message.state === "available" && message.visibleAt <= now)
      .sort((a, b) => {
        if (this.config.fifo) return a.sequenceNumber - b.sequenceNumber;
        return compareQueueMessages(a, b, now, { agingMs: this.config.priorityAgingMs });
      });
    const received = [];
    const groupsTakenInBatch = new Set();
    for (const message of candidates) {
      if (received.length >= maxMessages) break;
      if (this.config.fifo && blockedGroups.has(message.groupId)) continue;
      if (this.config.fifo && groupsTakenInBatch.has(message.groupId)) continue;
      message.receiveCount += 1;
      message.firstReceivedAt = message.firstReceivedAt ?? now;
      message.lastReceivedAt = now;
      message.state = "inflight";
      message.visibleAt = now + visibility;
      message.receiptHandle = uid("receipt");
      groupsTakenInBatch.add(message.groupId);
      this.stats.received += 1;
      received.push(this.publicMessage(message));
    }
    return received;
  }
  publicMessage(message) {
    return {
      messageId: message.messageId,
      queue: message.queue,
      body: deepClone(message.body),
      groupId: message.groupId,
      dedupId: message.dedupId,
      priority: message.priority,
      attributes: deepClone(message.attributes),
      sequenceNumber: message.sequenceNumber,
      enqueuedAt: message.enqueuedAt,
      receiveCount: message.receiveCount,
      receiptHandle: message.receiptHandle,
      visibleAt: message.visibleAt,
    };
  }
  findByReceipt(receiptHandle) {
    for (const message of this.messages.values()) {
      if (message.receiptHandle && message.receiptHandle === receiptHandle) return message;
    }
    return null;
  }
  deleteMessage(receiptHandle) {
    const message = this.findByReceipt(receiptHandle);
    if (!message) throw new ReceiptHandleInvalidError(receiptHandle);
    this.messages.delete(message.messageId);
    this.stats.deleted += 1;
    return { deleted: true, messageId: message.messageId };
  }
  deleteBatch(receiptHandles) {
    const successful = [];
    const failed = [];
    receiptHandles.forEach((receiptHandle, index) => {
      try {
        successful.push({ index, ...this.deleteMessage(receiptHandle) });
      } catch (error) {
        failed.push({ index, error: error.message, code: error.code ?? "ERROR" });
      }
    });
    return { successful, failed };
  }
  changeVisibility(receiptHandle, visibilityTimeoutMs) {
    const message = this.findByReceipt(receiptHandle);
    if (!message) throw new ReceiptHandleInvalidError(receiptHandle);
    if (!Number.isFinite(visibilityTimeoutMs) || visibilityTimeoutMs < 0) throw new ValidationError("visibilityTimeoutMs must be non-negative");
    message.visibleAt = this.now() + visibilityTimeoutMs;
    if (visibilityTimeoutMs === 0) {
      message.state = "available";
      message.receiptHandle = null;
    } else {
      message.state = "inflight";
    }
    this.stats.visibilityChanges += 1;
    return { messageId: message.messageId, visibleAt: message.visibleAt };
  }
  nack(receiptHandle, { delayMs = 0 } = {}) {
    return this.changeVisibility(receiptHandle, delayMs);
  }
  ack(receiptHandle) {
    return this.deleteMessage(receiptHandle);
  }
  collectDeadLetters() {
    this.refreshStates();
    if (!this.config.maxReceiveCount) return [];
    const now = this.now();
    const dead = [];
    for (const message of [...this.messages.values()]) {
      const exhausted = message.receiveCount >= this.config.maxReceiveCount;
      const visibleAgain = message.state === "available" && message.visibleAt <= now;
      if (exhausted && visibleAgain && message.receiveCount > 0) {
        this.messages.delete(message.messageId);
        this.stats.deadLettered += 1;
        dead.push({ ...this.publicMessage(message), deadLetteredAt: now, originalQueue: this.name, reason: "maxReceiveCount exceeded" });
      }
    }
    return dead;
  }
  purge() {
    const count = this.messages.size;
    this.messages.clear();
    this.dedupIndex.clear();
    return { purged: count };
  }
  peek(limit = 10) {
    this.refreshStates();
    return [...this.messages.values()].sort((a, b) => a.sequenceNumber - b.sequenceNumber).slice(0, limit).map((message) => this.publicMessage(message));
  }
  attributes() {
    this.refreshStates();
    const all = [...this.messages.values()];
    return {
      name: this.name,
      config: { ...this.config },
      createdAt: this.createdAt,
      approximateNumberOfMessages: all.filter((m) => m.state === "available").length,
      approximateNumberOfMessagesNotVisible: all.filter((m) => m.state === "inflight").length,
      approximateNumberOfMessagesDelayed: all.filter((m) => m.state === "delayed").length,
      totalMessages: all.length,
      stats: { ...this.stats },
      tags: { ...this.tags },
    };
  }
  setTags(tags) {
    this.tags = { ...this.tags, ...tags };
    return { ...this.tags };
  }
  snapshot() {
    return {
      name: this.name,
      config: { ...this.config },
      createdAt: this.createdAt,
      sequenceCounter: this.sequenceCounter,
      stats: { ...this.stats },
      tags: { ...this.tags },
      messages: [...this.messages.values()].map((message) => deepClone(message)),
      dedupIndex: [...this.dedupIndex.entries()],
    };
  }
  static restore(snapshot, clock = null) {
    const queue = new MessageQueue(snapshot.name, snapshot.config, clock);
    queue.createdAt = snapshot.createdAt;
    queue.sequenceCounter = snapshot.sequenceCounter;
    queue.stats = { ...snapshot.stats };
    queue.tags = { ...snapshot.tags };
    queue.messages = new Map(snapshot.messages.map((message) => [message.messageId, deepClone(message)]));
    queue.dedupIndex = new Map(snapshot.dedupIndex);
    return queue;
  }
}
export class QueueService {
  constructor({ clock = null } = {}) {
    this.clock = resolveClock(clock);
    this.queues = new Map();
  }
  createQueue(name, config = {}) {
    if (this.queues.has(name)) throw new QueueExistsError(name);
    const queue = new MessageQueue(name, config, this.clock);
    this.queues.set(name, queue);
    return queue.attributes();
  }
  getQueue(name) {
    const queue = this.queues.get(name);
    if (!queue) throw new QueueNotFoundError(name);
    return queue;
  }
  deleteQueue(name) {
    if (!this.queues.delete(name)) throw new QueueNotFoundError(name);
    return true;
  }
  listQueues(prefix = "") {
    return [...this.queues.keys()].filter((name) => name.startsWith(prefix)).sort();
  }
  send(queueName, message) {
    return this.getQueue(queueName).send(message);
  }
  receive(queueName, options = {}) {
    const queue = this.getQueue(queueName);
    this.sweepDeadLetters(queueName);
    return queue.receive(options);
  }
  deleteMessage(queueName, receiptHandle) {
    return this.getQueue(queueName).deleteMessage(receiptHandle);
  }
  changeVisibility(queueName, receiptHandle, visibilityTimeoutMs) {
    return this.getQueue(queueName).changeVisibility(receiptHandle, visibilityTimeoutMs);
  }
  sweepDeadLetters(queueName = null) {
    const names = queueName ? [queueName] : [...this.queues.keys()];
    const moved = [];
    for (const name of names) {
      const queue = this.queues.get(name);
      if (!queue || !queue.config.deadLetterQueue) continue;
      const dead = queue.collectDeadLetters();
      if (dead.length === 0) continue;
      if (!this.queues.has(queue.config.deadLetterQueue)) this.createQueue(queue.config.deadLetterQueue, { fifo: queue.config.fifo });
      const dlq = this.getQueue(queue.config.deadLetterQueue);
      for (const message of dead) {
        const sent = dlq.send({
          body: message.body,
          groupId: queue.config.fifo ? message.groupId : undefined,
          dedupId: queue.config.fifo ? uid("dlq") : undefined,
          priority: message.priority,
          attributes: { ...message.attributes, originalQueue: name, originalMessageId: message.messageId, receiveCount: message.receiveCount, deadLetterReason: message.reason },
        });
        moved.push({ from: name, to: queue.config.deadLetterQueue, originalMessageId: message.messageId, dlqMessageId: sent.messageId });
      }
    }
    return moved;
  }
  redrive(dlqName, targetName, { maxMessages = 100 } = {}) {
    const dlq = this.getQueue(dlqName);
    const target = this.getQueue(targetName);
    const messages = dlq.receive({ maxMessages, visibilityTimeoutMs: 0 });
    const redriven = [];
    for (const message of messages) {
      const sent = target.send({
        body: message.body,
        groupId: target.config.fifo ? message.groupId : undefined,
        dedupId: target.config.fifo ? uid("redrive") : undefined,
        priority: message.priority,
        attributes: { ...message.attributes, redrivenFrom: dlqName },
      });
      dlq.deleteMessage(message.receiptHandle);
      redriven.push({ originalMessageId: message.messageId, newMessageId: sent.messageId });
    }
    return redriven;
  }
  purgeQueue(name) {
    return this.getQueue(name).purge();
  }
  queueAttributes(name) {
    return this.getQueue(name).attributes();
  }
  snapshot() {
    const queues = {};
    for (const [name, queue] of this.queues.entries()) queues[name] = queue.snapshot();
    return { queues };
  }
  static restore(snapshot, options = {}) {
    const service = new QueueService(options);
    for (const [name, queueSnapshot] of Object.entries(snapshot.queues)) {
      service.queues.set(name, MessageQueue.restore(queueSnapshot, service.clock));
    }
    return service;
  }
}
