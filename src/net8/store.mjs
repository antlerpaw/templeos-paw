import { topicMatches, validateTopicFilter, cloneProperties, toBytes, payloadToText, fail } from "./topic.mjs";
export class MemoryKeyValueStore {
  constructor() {
    this.data = new Map();
  }
  get(key) {
    const value = this.data.get(key);
    return value === undefined ? null : structuredClone(value);
  }
  set(key, value) {
    this.data.set(key, structuredClone(value));
    return this;
  }
  delete(key) { return this.data.delete(key); }
  has(key) { return this.data.has(key); }
  keys(prefix = "") {
    return [...this.data.keys()].filter((key) => key.startsWith(prefix)).sort();
  }
  clear() { this.data.clear(); }
  dump() { return Object.fromEntries([...this.data.entries()].map(([k, v]) => [k, structuredClone(v)])); }
  load(rows) {
    this.clear();
    for (const [key, value] of Object.entries(rows ?? {})) this.set(key, value);
    return this;
  }
}
export class BrokerPersistence {
  constructor(options = {}) {
    this.store = options.store ?? new MemoryKeyValueStore();
    this.prefix = options.prefix ?? "mqtt:";
    this.clock = options.clock ?? null;
    this.saves = 0;
    this.loads = 0;
  }
  saveBroker(broker) {
    const snapshot = broker.snapshot();
    this.store.set(`${this.prefix}snapshot`, snapshot);
    this.store.set(`${this.prefix}savedAt`, this.clock ? this.clock.now() : Date.now());
    this.saves++;
    return snapshot;
  }
  loadBroker(broker) {
    const snapshot = this.store.get(`${this.prefix}snapshot`);
    if (!snapshot) return false;
    broker.restore(snapshot);
    this.loads++;
    return true;
  }
  saveRetained(broker) {
    this.store.set(`${this.prefix}retained`, broker.retained.snapshot());
    return broker.retained.messages.size;
  }
  loadRetained(broker) {
    const rows = this.store.get(`${this.prefix}retained`);
    if (!rows) return false;
    broker.retained.restore(rows);
    return true;
  }
  clear() {
    for (const key of this.store.keys(this.prefix)) this.store.delete(key);
  }
}
export class MessageArchive {
  constructor(options = {}) {
    this.capacity = options.capacity ?? 10000;
    this.entries = [];
    this.sequence = 0;
    this.clock = options.clock ?? null;
  }
  record(message) {
    const entry = {
      sequence: ++this.sequence,
      at: this.clock ? this.clock.now() : Date.now(),
      topic: message.topic,
      payload: toBytes(message.payload ?? ""),
      text: payloadToText(message.payload ?? ""),
      qos: message.qos ?? 0,
      retain: !!message.retain,
      sourceClientId: message.sourceClientId ?? null,
      properties: cloneProperties(message.properties ?? {}),
    };
    this.entries.push(entry);
    while (this.entries.length > this.capacity) this.entries.shift();
    return entry;
  }
  query(options = {}) {
    let rows = this.entries;
    if (options.filter) {
      validateTopicFilter(options.filter);
      rows = rows.filter((entry) => topicMatches(options.filter, entry.topic));
    }
    if (options.sourceClientId) rows = rows.filter((entry) => entry.sourceClientId === options.sourceClientId);
    if (options.since !== undefined) rows = rows.filter((entry) => entry.at >= options.since);
    if (options.until !== undefined) rows = rows.filter((entry) => entry.at <= options.until);
    if (options.minQos !== undefined) rows = rows.filter((entry) => entry.qos >= options.minQos);
    if (options.limit !== undefined) rows = rows.slice(-options.limit);
    return rows;
  }
  latestByTopic() {
    const latest = new Map();
    for (const entry of this.entries) latest.set(entry.topic, entry);
    return latest;
  }
  countByTopic() {
    const counts = new Map();
    for (const entry of this.entries) counts.set(entry.topic, (counts.get(entry.topic) ?? 0) + 1);
    return Object.fromEntries([...counts.entries()].sort((a, b) => b[1] - a[1]));
  }
  clear() {
    this.entries = [];
    this.sequence = 0;
  }
  attachToBroker(broker, filter = "#") {
    return broker.addInternalSubscription(filter, (message) => this.record(message), { qos: 2 });
  }
}
export class SubscriptionRegistry {
  constructor() {
    this.byClient = new Map();
  }
  set(clientId, subscription) {
    validateTopicFilter(subscription.filter);
    if (!this.byClient.has(clientId)) this.byClient.set(clientId, new Map());
    this.byClient.get(clientId).set(subscription.filter, { ...subscription });
    return this;
  }
  remove(clientId, filter) {
    const subs = this.byClient.get(clientId);
    if (!subs) return false;
    const removed = subs.delete(filter);
    if (subs.size === 0) this.byClient.delete(clientId);
    return removed;
  }
  removeClient(clientId) { return this.byClient.delete(clientId); }
  forClient(clientId) { return [...(this.byClient.get(clientId)?.values() ?? [])]; }
  matching(topic) {
    const out = [];
    for (const [clientId, subs] of this.byClient) {
      for (const sub of subs.values()) {
        if (topicMatches(sub.filter, topic)) out.push({ clientId, subscription: sub });
      }
    }
    return out;
  }
  clients() { return [...this.byClient.keys()]; }
  total() {
    let count = 0;
    for (const subs of this.byClient.values()) count += subs.size;
    return count;
  }
  snapshot() {
    return [...this.byClient.entries()].map(([clientId, subs]) => ({ clientId, subscriptions: [...subs.values()] }));
  }
  restore(rows) {
    this.byClient.clear();
    for (const row of rows ?? []) {
      for (const sub of row.subscriptions ?? []) this.set(row.clientId, sub);
    }
    return this;
  }
}
export function encodeSnapshotJson(snapshot) {
  return JSON.stringify(snapshot);
}
export function decodeSnapshotJson(text) {
  let parsed;
  try {
    parsed = JSON.parse(String(text));
  } catch {
    fail("snapshot is not valid JSON", "snapshot");
  }
  if (!parsed || typeof parsed !== "object") fail("snapshot must be an object", "snapshot");
  return parsed;
}
export function diffSnapshots(before, after) {
  const beforeClients = new Set((before?.sessions ?? []).map((s) => s.clientId));
  const afterClients = new Set((after?.sessions ?? []).map((s) => s.clientId));
  const beforeRetained = new Set((before?.retained ?? []).map((r) => r.topic));
  const afterRetained = new Set((after?.retained ?? []).map((r) => r.topic));
  return {
    clientsAdded: [...afterClients].filter((id) => !beforeClients.has(id)),
    clientsRemoved: [...beforeClients].filter((id) => !afterClients.has(id)),
    retainedAdded: [...afterRetained].filter((topic) => !beforeRetained.has(topic)),
    retainedRemoved: [...beforeRetained].filter((topic) => !afterRetained.has(topic)),
  };
}
