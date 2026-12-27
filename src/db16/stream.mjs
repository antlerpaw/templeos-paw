import { BusyGroupError, NoGroupError, SyntaxErrorDb } from './errors.mjs';
import { estimateStringBytes } from './util.mjs';

export function parseStreamId(text, { allowStar = false, defaultSeq = 0 } = {}) {
  const raw = String(text).trim();
  if (raw === '*') {
    if (!allowStar) throw new SyntaxErrorDb('stream ID * is not allowed here');
    return { ms: null, seq: null, star: true };
  }
  if (raw === '-') return { ms: 0, seq: 0, star: false };
  if (raw === '+') return { ms: Number.MAX_SAFE_INTEGER, seq: Number.MAX_SAFE_INTEGER, star: false };
  const parts = raw.split('-');
  if (parts.length > 2 || !/^[0-9]+$/.test(parts[0])) {
    throw new SyntaxErrorDb(`invalid stream ID specified as stream command argument: ${text}`);
  }
  const ms = Number(parts[0]);
  let seq = defaultSeq;
  if (parts.length === 2) {
    if (parts[1] === '*') {
      if (!allowStar) throw new SyntaxErrorDb('stream ID sequence * is not allowed here');
      return { ms, seq: null, star: true };
    }
    if (!/^[0-9]+$/.test(parts[1])) throw new SyntaxErrorDb(`invalid stream ID: ${text}`);
    seq = Number(parts[1]);
  }
  if (!Number.isSafeInteger(ms) || !Number.isSafeInteger(seq)) {
    throw new SyntaxErrorDb(`stream ID out of range: ${text}`);
  }
  return { ms, seq, star: false };
}
export function formatStreamId(id) {
  return `${id.ms}-${id.seq}`;
}
export function compareStreamId(a, b) {
  if (a.ms !== b.ms) return a.ms < b.ms ? -1 : 1;
  if (a.seq !== b.seq) return a.seq < b.seq ? -1 : 1;
  return 0;
}
export class ConsumerGroup {
  constructor(name, lastDeliveredId) {
    this.name = name;
    this.lastDeliveredId = { ...lastDeliveredId };
    this.consumers = new Map();
    this.pending = new Map();
    this.entriesRead = 0;
    this.createdAt = Date.now();
  }
  ensureConsumer(name, now) {
    let consumer = this.consumers.get(name);
    if (!consumer) {
      consumer = { name, seenAt: now, activeAt: now, pendingCount: 0 };
      this.consumers.set(name, consumer);
      return { consumer, created: true };
    }
    consumer.seenAt = now;
    consumer.activeAt = now;
    return { consumer, created: false };
  }
  deleteConsumer(name) {
    const consumer = this.consumers.get(name);
    if (!consumer) return 0;
    let removedPending = 0;
    for (const [id, record] of this.pending) {
      if (record.consumer === name) {
        this.pending.delete(id);
        removedPending += 1;
      }
    }
    this.consumers.delete(name);
    return removedPending;
  }
  clone() {
    const copy = new ConsumerGroup(this.name, this.lastDeliveredId);
    copy.entriesRead = this.entriesRead;
    copy.createdAt = this.createdAt;
    for (const [name, consumer] of this.consumers) copy.consumers.set(name, { ...consumer });
    for (const [id, record] of this.pending) copy.pending.set(id, { ...record });
    return copy;
  }
}
export class StreamData {
  constructor() {
    this.entries = [];
    this.indexById = new Map();
    this.lastId = { ms: 0, seq: 0 };
    this.firstId = null;
    this.maxDeletedId = { ms: 0, seq: 0 };
    this.entriesAdded = 0;
    this.groups = new Map();
  }
  get length() { return this.entries.length; }
  nextId(requested, now) {
    if (requested.ms === null) {
      const ms = Math.max(now, this.lastId.ms);
      const seq = ms === this.lastId.ms ? this.lastId.seq + 1 : 0;
      return { ms, seq };
    }
    if (requested.seq === null) {
      const seq = requested.ms === this.lastId.ms ? this.lastId.seq + 1 : 0;
      return { ms: requested.ms, seq };
    }
    return { ms: requested.ms, seq: requested.seq };
  }
  add(requested, fields, now, { maxLen = null, minId = null, approximate = false, limit = null } = {}) {
    if (fields.size === 0) throw new SyntaxErrorDb('XADD requires at least one field-value pair');
    const id = this.nextId(requested, now);
    if (id.ms === 0 && id.seq === 0) {
      throw new SyntaxErrorDb('The ID specified in XADD must be greater than 0-0');
    }
    if (compareStreamId(id, this.lastId) <= 0 && this.entriesAdded > 0) {
      throw new SyntaxErrorDb('The ID specified in XADD is equal or smaller than the target stream top item');
    }
    if (compareStreamId(id, this.maxDeletedId) <= 0 && this.entriesAdded > 0) {
      throw new SyntaxErrorDb('The ID specified in XADD is equal or smaller than the target stream top item');
    }
    const entry = { id, fields: new Map(fields) };
    this.entries.push(entry);
    this.indexById.set(formatStreamId(id), entry);
    this.lastId = { ...id };
    if (!this.firstId) this.firstId = { ...id };
    this.entriesAdded += 1;
    if (maxLen !== null) this.trimMaxLen(maxLen, approximate, limit);
    if (minId !== null) this.trimMinId(minId, approximate, limit);
    return formatStreamId(id);
  }
  rebuildIndex() {
    this.indexById.clear();
    for (const entry of this.entries) this.indexById.set(formatStreamId(entry.id), entry);
    this.firstId = this.entries.length > 0 ? { ...this.entries[0].id } : null;
  }
  trimMaxLen(maxLen, approximate = false, limit = null) {
    if (maxLen < 0) throw new SyntaxErrorDb('MAXLEN must be non-negative');
    let excess = this.entries.length - maxLen;
    if (excess <= 0) return 0;
    if (approximate) excess = Math.floor(excess / 100) * 100;
    if (limit !== null) excess = Math.min(excess, limit);
    if (excess <= 0) return 0;
    const removed = this.entries.splice(0, excess);
    for (const entry of removed) {
      if (compareStreamId(entry.id, this.maxDeletedId) > 0) this.maxDeletedId = { ...entry.id };
    }
    this.rebuildIndex();
    return removed.length;
  }
  trimMinId(minId, approximate = false, limit = null) {
    let count = 0;
    while (count < this.entries.length && compareStreamId(this.entries[count].id, minId) < 0) {
      count += 1;
    }
    if (approximate) count = Math.floor(count / 100) * 100;
    if (limit !== null) count = Math.min(count, limit);
    if (count <= 0) return 0;
    const removed = this.entries.splice(0, count);
    for (const entry of removed) {
      if (compareStreamId(entry.id, this.maxDeletedId) > 0) this.maxDeletedId = { ...entry.id };
    }
    this.rebuildIndex();
    return removed.length;
  }
  deleteIds(ids) {
    let deleted = 0;
    const wanted = new Set(ids.map((id) => formatStreamId(id)));
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => !wanted.has(formatStreamId(entry.id)));
    deleted = before - this.entries.length;
    for (const id of ids) {
      if (compareStreamId(id, this.maxDeletedId) > 0 && !this.indexById.has(formatStreamId(id))) {
        this.maxDeletedId = { ...id };
      }
    }
    if (deleted > 0) this.rebuildIndex();
    return deleted;
  }
  range(start, end, { count = -1, reverse = false, exclusiveStart = false, exclusiveEnd = false } = {}) {
    let result = this.entries.filter((entry) => {
      const afterStart = exclusiveStart
        ? compareStreamId(entry.id, start) > 0
        : compareStreamId(entry.id, start) >= 0;
      const beforeEnd = exclusiveEnd
        ? compareStreamId(entry.id, end) < 0
        : compareStreamId(entry.id, end) <= 0;
      return afterStart && beforeEnd;
    });
    if (reverse) result = result.reverse();
    if (count >= 0) result = result.slice(0, count);
    return result.map(cloneEntry);
  }
  readAfter(id, count = -1) {
    let result = this.entries.filter((entry) => compareStreamId(entry.id, id) > 0);
    if (count >= 0) result = result.slice(0, count);
    return result.map(cloneEntry);
  }
  createGroup(name, startId, { mkStream = false } = {}) {
    if (this.groups.has(name)) throw new BusyGroupError();
    let lastDelivered;
    if (startId === '$') lastDelivered = { ...this.lastId };
    else if (startId === '0') lastDelivered = { ms: 0, seq: 0 };
    else lastDelivered = parseStreamId(startId);
    const group = new ConsumerGroup(name, lastDelivered);
    this.groups.set(name, group);
    return group;
  }
  destroyGroup(name) {
    return this.groups.delete(name) ? 1 : 0;
  }
  setGroupId(name, idText, entriesRead = null) {
    const group = this.requireGroup(name, '');
    group.lastDeliveredId = idText === '$' ? { ...this.lastId } : parseStreamId(idText);
    if (entriesRead !== null) group.entriesRead = entriesRead;
    return group;
  }
  requireGroup(name, key) {
    const group = this.groups.get(name);
    if (!group) throw new NoGroupError(key, name);
    return group;
  }
  readGroup(key, groupName, consumerName, idText, { count = -1, now = Date.now(), noAck = false } = {}) {
    const group = this.requireGroup(groupName, key);
    const { consumer } = group.ensureConsumer(consumerName, now);
    if (idText !== '>') {
      const fromId = parseStreamId(idText);
      const history = [];
      for (const [pendingId, record] of group.pending) {
        if (record.consumer !== consumerName) continue;
        const parsed = parseStreamId(pendingId);
        if (compareStreamId(parsed, fromId) <= 0) continue;
        const entry = this.indexById.get(pendingId);
        history.push(entry ? cloneEntry(entry) : { id: parsed, fields: null });
        if (count >= 0 && history.length >= count) break;
      }
      return history;
    }
    let fresh = this.entries.filter((entry) => compareStreamId(entry.id, group.lastDeliveredId) > 0);
    if (count >= 0) fresh = fresh.slice(0, count);
    for (const entry of fresh) {
      const idTextValue = formatStreamId(entry.id);
      group.lastDeliveredId = { ...entry.id };
      group.entriesRead += 1;
      if (!noAck) {
        group.pending.set(idTextValue, {
          consumer: consumerName, deliveryTime: now, deliveryCount: 1,
        });
        consumer.pendingCount += 1;
      }
    }
    return fresh.map(cloneEntry);
  }
  ack(groupName, ids, key = '') {
    const group = this.requireGroup(groupName, key);
    let acked = 0;
    for (const id of ids) {
      const idText = formatStreamId(id);
      const record = group.pending.get(idText);
      if (!record) continue;
      group.pending.delete(idText);
      const consumer = group.consumers.get(record.consumer);
      if (consumer) consumer.pendingCount = Math.max(0, consumer.pendingCount - 1);
      acked += 1;
    }
    return acked;
  }
  pendingSummary(groupName, key = '') {
    const group = this.requireGroup(groupName, key);
    if (group.pending.size === 0) {
      return { count: 0, minId: null, maxId: null, consumers: [] };
    }
    const ids = [...group.pending.keys()].sort((a, b) => compareStreamId(parseStreamId(a), parseStreamId(b)));
    const perConsumer = new Map();
    for (const record of group.pending.values()) {
      perConsumer.set(record.consumer, (perConsumer.get(record.consumer) || 0) + 1);
    }
    return {
      count: group.pending.size,
      minId: ids[0],
      maxId: ids[ids.length - 1],
      consumers: [...perConsumer.entries()].map(([name, count]) => ({ name, count })),
    };
  }
  pendingRange(groupName, start, end, count, { consumer = null, idleMs = null, now = Date.now() } = {}, key = '') {
    const group = this.requireGroup(groupName, key);
    const rows = [];
    const sorted = [...group.pending.entries()]
      .sort((a, b) => compareStreamId(parseStreamId(a[0]), parseStreamId(b[0])));
    for (const [idText, record] of sorted) {
      const id = parseStreamId(idText);
      if (compareStreamId(id, start) < 0 || compareStreamId(id, end) > 0) continue;
      if (consumer !== null && record.consumer !== consumer) continue;
      const idle = now - record.deliveryTime;
      if (idleMs !== null && idle < idleMs) continue;
      rows.push({
        id: idText, consumer: record.consumer, idleMs: idle, deliveryCount: record.deliveryCount,
      });
      if (count >= 0 && rows.length >= count) break;
    }
    return rows;
  }
  claim(groupName, consumerName, minIdleMs, ids, { now = Date.now(), force = false, justId = false } = {}, key = '') {
    const group = this.requireGroup(groupName, key);
    group.ensureConsumer(consumerName, now);
    const claimed = [];
    for (const id of ids) {
      const idText = formatStreamId(id);
      const record = group.pending.get(idText);
      if (!record) {
        if (!force) continue;
        const entry = this.indexById.get(idText);
        if (!entry) continue;
        group.pending.set(idText, { consumer: consumerName, deliveryTime: now, deliveryCount: 1 });
        claimed.push(justId ? idText : cloneEntry(entry));
        continue;
      }
      if (now - record.deliveryTime < minIdleMs) continue;
      const previous = group.consumers.get(record.consumer);
      if (previous) previous.pendingCount = Math.max(0, previous.pendingCount - 1);
      record.consumer = consumerName;
      record.deliveryTime = now;
      record.deliveryCount += 1;
      const owner = group.consumers.get(consumerName);
      if (owner) owner.pendingCount += 1;
      const entry = this.indexById.get(idText);
      claimed.push(justId ? idText : (entry ? cloneEntry(entry) : { id, fields: null }));
    }
    return claimed;
  }
  autoClaim(groupName, consumerName, minIdleMs, startId, { count = 100, now = Date.now(), justId = false } = {}, key = '') {
    const group = this.requireGroup(groupName, key);
    group.ensureConsumer(consumerName, now);
    const sorted = [...group.pending.entries()]
      .sort((a, b) => compareStreamId(parseStreamId(a[0]), parseStreamId(b[0])));
    const claimed = [];
    const deleted = [];
    let cursor = '0-0';
    let scanned = 0;
    for (const [idText, record] of sorted) {
      const id = parseStreamId(idText);
      if (compareStreamId(id, startId) < 0) continue;
      if (scanned >= count) { cursor = idText; break; }
      scanned += 1;
      cursor = idText;
      if (!this.indexById.has(idText)) {
        group.pending.delete(idText);
        deleted.push(idText);
        continue;
      }
      if (now - record.deliveryTime < minIdleMs) continue;
      const previous = group.consumers.get(record.consumer);
      if (previous) previous.pendingCount = Math.max(0, previous.pendingCount - 1);
      record.consumer = consumerName;
      record.deliveryTime = now;
      record.deliveryCount += 1;
      const owner = group.consumers.get(consumerName);
      if (owner) owner.pendingCount += 1;
      claimed.push(justId ? idText : cloneEntry(this.indexById.get(idText)));
    }
    if (scanned < count) cursor = '0-0';
    return { cursor, claimed, deleted };
  }
  info() {
    return {
      length: this.length,
      radixTreeKeys: this.entries.length,
      radixTreeNodes: this.entries.length + 1,
      lastGeneratedId: formatStreamId(this.lastId),
      maxDeletedEntryId: formatStreamId(this.maxDeletedId),
      entriesAdded: this.entriesAdded,
      recordedFirstEntryId: this.firstId ? formatStreamId(this.firstId) : '0-0',
      groups: this.groups.size,
      firstEntry: this.entries.length > 0 ? cloneEntry(this.entries[0]) : null,
      lastEntry: this.entries.length > 0 ? cloneEntry(this.entries[this.entries.length - 1]) : null,
    };
  }
  groupInfo() {
    return [...this.groups.values()].map((group) => ({
      name: group.name,
      consumers: group.consumers.size,
      pending: group.pending.size,
      lastDeliveredId: formatStreamId(group.lastDeliveredId),
      entriesRead: group.entriesRead,
      lag: this.entries.filter((entry) => compareStreamId(entry.id, group.lastDeliveredId) > 0).length,
    }));
  }
  consumerInfo(groupName, key = '') {
    const group = this.requireGroup(groupName, key);
    return [...group.consumers.values()].map((consumer) => ({
      name: consumer.name,
      pending: consumer.pendingCount,
      idleMs: Math.max(0, Date.now() - consumer.seenAt),
      inactiveMs: Math.max(0, Date.now() - consumer.activeAt),
    }));
  }
  estimateBytes() {
    let total = 96;
    for (const entry of this.entries) {
      total += 32;
      for (const [field, value] of entry.fields) {
        total += estimateStringBytes(field) + estimateStringBytes(value);
      }
    }
    for (const group of this.groups.values()) {
      total += 96 + group.pending.size * 48 + group.consumers.size * 64;
    }
    return total;
  }
  clone() {
    const copy = new StreamData();
    copy.entries = this.entries.map(cloneEntry);
    copy.lastId = { ...this.lastId };
    copy.maxDeletedId = { ...this.maxDeletedId };
    copy.entriesAdded = this.entriesAdded;
    copy.rebuildIndex();
    for (const [name, group] of this.groups) copy.groups.set(name, group.clone());
    return copy;
  }
}
export function cloneEntry(entry) {
  return { id: { ...entry.id }, fields: entry.fields ? new Map(entry.fields) : null };
}
export function entryToReply(entry) {
  if (!entry.fields) return [formatStreamId(entry.id), null];
  const flat = [];
  for (const [field, value] of entry.fields) { flat.push(field); flat.push(value); }
  return [formatStreamId(entry.id), flat];
}
