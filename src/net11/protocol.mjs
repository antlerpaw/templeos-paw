import { policyError, protocolError } from "./constants.mjs";
import { SimpleEmitter } from "./connection.mjs";
let nextMessageNumber = 1;
export function nextMessageId(prefix = "msg") {
  const id = `${prefix}-${nextMessageNumber}`;
  nextMessageNumber += 1;
  return id;
}
export function resetMessageIdCounterForTests(value = 1) {
  nextMessageNumber = Math.max(1, Math.trunc(value) || 1);
}
export function createEnvelope(type, data = null, options = {}) {
  if (!type || typeof type !== "string") throw protocolError("envelope type must be a non-empty string");
  return {
    type,
    id: options.id ?? nextMessageId(),
    data,
    room: options.room ?? null,
    from: options.from ?? null,
    to: options.to ?? null,
    replyTo: options.replyTo ?? null,
    at: options.at ?? Date.now(),
    meta: { ...(options.meta ?? {}) },
  };
}
export function serializeEnvelope(envelope) {
  return JSON.stringify(envelope);
}
export function parseEnvelope(text) {
  let value;
  try {
    value = JSON.parse(String(text));
  } catch (error) {
    throw protocolError(`invalid JSON envelope: ${error.message}`);
  }
  return validateEnvelope(value);
}
export function validateEnvelope(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw protocolError("envelope must be a JSON object");
  }
  if (typeof value.type !== "string" || value.type.length === 0) {
    throw protocolError("envelope.type must be a non-empty string");
  }
  if (value.type.length > 128) throw protocolError("envelope.type exceeds 128 characters");
  return {
    type: value.type,
    id: value.id ?? null,
    data: value.data ?? null,
    room: value.room ?? null,
    from: value.from ?? null,
    to: value.to ?? null,
    replyTo: value.replyTo ?? null,
    at: typeof value.at === "number" ? value.at : null,
    meta: value.meta && typeof value.meta === "object" ? value.meta : {},
  };
}
export function isEnvelope(value) {
  try {
    validateEnvelope(value);
    return true;
  } catch {
    return false;
  }
}
export function createRequest(method, params = null, options = {}) {
  return createEnvelope("request", { method, params }, options);
}
export function createResponse(request, result = null, options = {}) {
  return createEnvelope("response", { result }, { ...options, replyTo: request?.id ?? options.replyTo ?? null });
}
export function createErrorResponse(request, error, options = {}) {
  const message = error instanceof Error ? error.message : String(error);
  const code = error?.closeCode ?? error?.code ?? "error";
  return createEnvelope("error", { message, code }, { ...options, replyTo: request?.id ?? null });
}
export function createEvent(name, data = null, options = {}) {
  return createEnvelope(`event:${name}`, data, options);
}
export class EnvelopeRouter extends SimpleEmitter {
  constructor() {
    super();
    this.handlers = new Map();
    this.methods = new Map();
    this.pending = new Map();
    this.fallback = null;
  }
  handle(type, handler) {
    this.handlers.set(String(type), handler);
    return this;
  }
  method(name, handler) {
    this.methods.set(String(name), handler);
    return this;
  }
  setFallback(handler) {
    this.fallback = handler;
    return this;
  }
  async dispatch(envelope, context = {}) {
    const validated = validateEnvelope(envelope);
    if (validated.type === "request") {
      const methodName = validated.data?.method;
      const handler = this.methods.get(String(methodName));
      if (!handler) return createErrorResponse(validated, new Error(`unknown method: ${methodName}`));
      try {
        const result = await handler(validated.data?.params ?? null, { ...context, envelope: validated });
        return createResponse(validated, result ?? null);
      } catch (error) {
        return createErrorResponse(validated, error);
      }
    }
    if (validated.type === "response" || validated.type === "error") {
      const pending = this.pending.get(validated.replyTo);
      if (pending) {
        this.pending.delete(validated.replyTo);
        if (validated.type === "error") pending.reject(new Error(validated.data?.message ?? "remote error"));
        else pending.resolve(validated.data?.result ?? null);
        return null;
      }
    }
    const handler = this.handlers.get(validated.type);
    if (handler) {
      const result = await handler(validated, context);
      return result ?? null;
    }
    if (this.fallback) return this.fallback(validated, context);
    this.emit("unhandled", validated);
    return null;
  }
  dispatchText(text, context = {}) {
    return this.dispatch(parseEnvelope(text), context);
  }
  trackRequest(envelope) {
    return new Promise((resolve, reject) => {
      this.pending.set(envelope.id, { resolve, reject, sentAt: Date.now() });
    });
  }
  expirePending(maxAgeMs = 30000, now = Date.now()) {
    const expired = [];
    for (const [id, pending] of this.pending) {
      if (now - pending.sentAt > maxAgeMs) {
        this.pending.delete(id);
        pending.reject(new Error(`request ${id} timed out`));
        expired.push(id);
      }
    }
    return expired;
  }
  get pendingCount() {
    return this.pending.size;
  }
  snapshot() {
    return {
      types: [...this.handlers.keys()],
      methods: [...this.methods.keys()],
      pending: this.pending.size,
    };
  }
}
export function normalizeTopic(topic) {
  const text = String(topic ?? "").trim();
  if (text.length === 0) throw policyError("topic must not be empty");
  if (text.length > 256) throw policyError("topic exceeds 256 characters");
  if (text.startsWith("/") || text.endsWith("/")) throw policyError("topic must not start or end with /");
  if (text.includes("//")) throw policyError("topic must not contain empty segments");
  return text;
}
export function topicMatches(pattern, topic) {
  const patternParts = normalizeTopic(pattern).split("/");
  const topicParts = normalizeTopic(topic).split("/");
  for (let i = 0; i < patternParts.length; i += 1) {
    const part = patternParts[i];
    if (part === "#") return i === patternParts.length - 1;
    if (i >= topicParts.length) return false;
    if (part === "+") continue;
    if (part !== topicParts[i]) return false;
  }
  return patternParts.length === topicParts.length;
}
export class TopicBus extends SimpleEmitter {
  constructor(options = {}) {
    super();
    this.maxSubscriptionsPerMember = options.maxSubscriptionsPerMember ?? 100;
    this.subscriptions = new Map();
    this.retained = new Map();
    this.publishCount = 0;
  }
  subscribe(memberId, pattern, connection = null) {
    const id = String(memberId);
    const normalized = normalizeTopic(pattern);
    if (!this.subscriptions.has(id)) this.subscriptions.set(id, new Map());
    const memberSubs = this.subscriptions.get(id);
    if (!memberSubs.has(normalized) && memberSubs.size >= this.maxSubscriptionsPerMember) {
      throw policyError(`subscription limit reached for ${id}`);
    }
    memberSubs.set(normalized, { pattern: normalized, connection, subscribedAt: Date.now() });
    const retained = [];
    for (const [topic, message] of this.retained) {
      if (topicMatches(normalized, topic)) retained.push(message);
    }
    this.emit("subscribe", { memberId: id, pattern: normalized, retained: retained.length });
    return { subscribed: true, pattern: normalized, retained };
  }
  unsubscribe(memberId, pattern = null) {
    const id = String(memberId);
    const memberSubs = this.subscriptions.get(id);
    if (!memberSubs) return 0;
    if (pattern === null) {
      const count = memberSubs.size;
      this.subscriptions.delete(id);
      return count;
    }
    const removed = memberSubs.delete(normalizeTopic(pattern)) ? 1 : 0;
    if (memberSubs.size === 0) this.subscriptions.delete(id);
    return removed;
  }
  subscriptionsOf(memberId) {
    return [...(this.subscriptions.get(String(memberId))?.keys() ?? [])].sort();
  }
  subscribersOf(topic) {
    const normalized = normalizeTopic(topic);
    const out = [];
    for (const [memberId, subs] of this.subscriptions) {
      for (const sub of subs.values()) {
        if (topicMatches(sub.pattern, normalized)) {
          out.push({ memberId, pattern: sub.pattern, connection: sub.connection });
          break;
        }
      }
    }
    return out;
  }
  publish(topic, data, options = {}) {
    const normalized = normalizeTopic(topic);
    const envelope = createEnvelope("topic", data, { ...options, meta: { ...(options.meta ?? {}), topic: normalized } });
    if (options.retain) this.retained.set(normalized, envelope);
    const subscribers = this.subscribersOf(normalized);
    let delivered = 0;
    let failed = 0;
    for (const subscriber of subscribers) {
      if (options.except && subscriber.memberId === String(options.except)) continue;
      if (!subscriber.connection || typeof subscriber.connection.sendJson !== "function") continue;
      if (subscriber.connection.isOpen === false) continue;
      try {
        subscriber.connection.sendJson(envelope);
        delivered += 1;
      } catch {
        failed += 1;
      }
    }
    this.publishCount += 1;
    this.emit("publish", { topic: normalized, delivered, failed, subscribers: subscribers.length });
    return { topic: normalized, envelope, delivered, failed, subscribers: subscribers.length };
  }
  retainedMessage(topic) {
    return this.retained.get(normalizeTopic(topic)) ?? null;
  }
  clearRetained(topic = null) {
    if (topic === null) {
      const count = this.retained.size;
      this.retained.clear();
      return count;
    }
    return this.retained.delete(normalizeTopic(topic)) ? 1 : 0;
  }
  snapshot() {
    const subscriptions = {};
    for (const [memberId, subs] of this.subscriptions) subscriptions[memberId] = [...subs.keys()].sort();
    return {
      subscriptions,
      retainedTopics: [...this.retained.keys()].sort(),
      publishCount: this.publishCount,
    };
  }
  clear() {
    this.subscriptions.clear();
    this.retained.clear();
    this.publishCount = 0;
    return this;
  }
}
export class MessageDeduplicator {
  constructor(options = {}) {
    this.capacity = options.capacity ?? 10000;
    this.ttlMs = options.ttlMs ?? 300000;
    this.now = options.now ?? (() => Date.now());
    this.seen = new Map();
  }
  check(id) {
    if (id === null || id === undefined) return false;
    const key = String(id);
    const stamp = this.seen.get(key);
    if (stamp === undefined) return false;
    if (this.now() - stamp > this.ttlMs) {
      this.seen.delete(key);
      return false;
    }
    return true;
  }
  record(id) {
    if (id === null || id === undefined) return false;
    const key = String(id);
    if (this.check(key)) return false;
    this.seen.set(key, this.now());
    while (this.seen.size > this.capacity) {
      const oldest = this.seen.keys().next().value;
      this.seen.delete(oldest);
    }
    return true;
  }
  checkAndRecord(id) {
    return this.record(id);
  }
  prune() {
    const cutoff = this.now() - this.ttlMs;
    let removed = 0;
    for (const [id, stamp] of this.seen) {
      if (stamp < cutoff) {
        this.seen.delete(id);
        removed += 1;
      }
    }
    return removed;
  }
  get size() {
    return this.seen.size;
  }
  clear() {
    this.seen.clear();
    return this;
  }
}
export class AckTracker {
  constructor(options = {}) {
    this.now = options.now ?? (() => Date.now());
    this.pending = new Map();
    this.ackedCount = 0;
  }
  track(id, data = null) {
    const key = String(id);
    this.pending.set(key, { id: key, data, sentAt: this.now(), attempts: 1 });
    return key;
  }
  ack(id) {
    const key = String(id);
    const entry = this.pending.get(key);
    if (!entry) return null;
    this.pending.delete(key);
    this.ackedCount += 1;
    return { ...entry, latencyMs: this.now() - entry.sentAt };
  }
  overdue(timeoutMs = 5000) {
    const cutoff = this.now() - timeoutMs;
    return [...this.pending.values()].filter((entry) => entry.sentAt < cutoff);
  }
  retry(id) {
    const entry = this.pending.get(String(id));
    if (!entry) return null;
    entry.attempts += 1;
    entry.sentAt = this.now();
    return { ...entry };
  }
  get pendingCount() {
    return this.pending.size;
  }
  snapshot() {
    return { pending: [...this.pending.keys()], ackedCount: this.ackedCount };
  }
  clear() {
    this.pending.clear();
    return this;
  }
}
