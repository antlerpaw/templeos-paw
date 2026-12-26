export class MqttError extends Error {
  constructor(message, code = "protocol-error", reasonCode = 0x82) {
    super(message);
    this.name = "MqttError";
    this.code = code;
    this.reasonCode = reasonCode;
  }
}
export function fail(message, code, reasonCode) {
  throw new MqttError(message, code, reasonCode);
}
export function isValidUtf8Topic(topic) {
  if (typeof topic !== "string") return false;
  if (topic.length === 0) return false;
  if (new TextEncoder().encode(topic).length > 65535) return false;
  for (const ch of topic) {
    const cp = ch.codePointAt(0);
    if (cp === 0) return false;
    if (cp >= 0xd800 && cp <= 0xdfff) return false;
    if (cp >= 0x01 && cp <= 0x1f) return false;
    if (cp >= 0x7f && cp <= 0x9f) return false;
  }
  return true;
}
export function validateTopicName(topic, options = {}) {
  const allowEmpty = options.allowEmpty === true;
  if (allowEmpty && topic === "") return topic;
  if (!isValidUtf8Topic(topic)) fail(`invalid topic name: ${String(topic)}`, "topic-name-invalid", 0x90);
  if (topic.includes("+") || topic.includes("#")) fail(`wildcards forbidden in topic name: ${topic}`, "topic-name-invalid", 0x90);
  return topic;
}
export function parseSharedSubscription(filter) {
  if (typeof filter !== "string" || !filter.startsWith("$share/")) return null;
  const rest = filter.slice(7);
  const slash = rest.indexOf("/");
  if (slash <= 0) fail(`invalid shared subscription: ${filter}`, "topic-filter-invalid", 0x8f);
  const group = rest.slice(0, slash);
  const inner = rest.slice(slash + 1);
  if (group.includes("+") || group.includes("#")) fail("shared group may not contain wildcards", "topic-filter-invalid", 0x8f);
  if (!inner) fail("shared subscription needs a filter", "topic-filter-invalid", 0x8f);
  return { group, filter: inner };
}
export function validateTopicFilter(filter, options = {}) {
  if (!isValidUtf8Topic(filter)) fail(`invalid topic filter: ${String(filter)}`, "topic-filter-invalid", 0x8f);
  const shared = parseSharedSubscription(filter);
  const effective = shared ? shared.filter : filter;
  if (shared && options.allowShared === false) fail("shared subscriptions not available", "shared-not-available", 0x9e);
  const levels = effective.split("/");
  for (let i = 0; i < levels.length; i++) {
    const level = levels[i];
    if (level.includes("#")) {
      if (level !== "#") fail(`# must occupy a whole level: ${filter}`, "topic-filter-invalid", 0x8f);
      if (i !== levels.length - 1) fail(`# must be the final level: ${filter}`, "topic-filter-invalid", 0x8f);
    }
    if (level.includes("+") && level !== "+") fail(`+ must occupy a whole level: ${filter}`, "topic-filter-invalid", 0x8f);
  }
  if (options.allowWildcard === false && (effective.includes("+") || effective.includes("#"))) {
    fail("wildcard subscriptions not available", "wildcard-not-available", 0xa2);
  }
  return filter;
}
export function topicLevels(topic) {
  return String(topic).split("/");
}
export function topicMatches(filter, topic) {
  const shared = parseSharedSubscription(filter);
  const effective = shared ? shared.filter : filter;
  if (topic.startsWith("$") && (effective.startsWith("#") || effective.startsWith("+"))) return false;
  const f = effective.split("/");
  const t = String(topic).split("/");
  for (let i = 0; i < f.length; i++) {
    const level = f[i];
    if (level === "#") return true;
    if (i >= t.length) return false;
    if (level === "+") continue;
    if (level !== t[i]) return false;
  }
  return f.length === t.length;
}
export function filtersOverlap(a, b) {
  const fa = (parseSharedSubscription(a)?.filter ?? a).split("/");
  const fb = (parseSharedSubscription(b)?.filter ?? b).split("/");
  const max = Math.max(fa.length, fb.length);
  for (let i = 0; i < max; i++) {
    const x = fa[i];
    const y = fb[i];
    if (x === "#" || y === "#") return true;
    if (x === undefined || y === undefined) return false;
    if (x === "+" || y === "+") continue;
    if (x !== y) return false;
  }
  return fa.length === fb.length;
}
export function isWildcardFilter(filter) {
  const effective = parseSharedSubscription(filter)?.filter ?? filter;
  return effective.includes("+") || effective.includes("#");
}
export function topicDepth(topic) {
  return topicLevels(topic).length;
}
export function parentTopic(topic) {
  const levels = topicLevels(topic);
  if (levels.length <= 1) return "";
  return levels.slice(0, -1).join("/");
}
export function joinTopic(...parts) {
  const cleaned = parts.filter((p) => p !== undefined && p !== null && p !== "").map((p) => String(p).replace(/^\/+|\/+$/g, ""));
  const joined = cleaned.join("/");
  return validateTopicName(joined);
}
export function normalizeFilter(filter) {
  validateTopicFilter(filter);
  return filter;
}
export class TopicTrie {
  constructor() {
    this.root = this.#node();
    this.size = 0;
  }
  #node() {
    return { children: new Map(), plus: null, hash: new Set(), exact: new Set() };
  }
  insert(filter, value) {
    validateTopicFilter(filter);
    const effective = parseSharedSubscription(filter)?.filter ?? filter;
    const levels = effective.split("/");
    let node = this.root;
    for (const level of levels) {
      if (level === "#") {
        if (!node.hash.has(value)) this.size++;
        node.hash.add(value);
        return this;
      }
      if (level === "+") {
        if (!node.plus) node.plus = this.#node();
        node = node.plus;
      } else {
        if (!node.children.has(level)) node.children.set(level, this.#node());
        node = node.children.get(level);
      }
    }
    if (!node.exact.has(value)) this.size++;
    node.exact.add(value);
    return this;
  }
  remove(filter, value) {
    const effective = parseSharedSubscription(filter)?.filter ?? filter;
    const levels = effective.split("/");
    let node = this.root;
    for (const level of levels) {
      if (level === "#") {
        if (node.hash.delete(value)) this.size--;
        return this;
      }
      node = level === "+" ? node.plus : node.children.get(level);
      if (!node) return this;
    }
    if (node.exact.delete(value)) this.size--;
    return this;
  }
  match(topic) {
    validateTopicName(topic);
    const levels = topic.split("/");
    const out = new Set();
    const dollarTopic = topic.startsWith("$");
    const walk = (node, index) => {
      if (!node) return;
      if (!(dollarTopic && index === 0)) {
        for (const v of node.hash) out.add(v);
      }
      if (index === levels.length) {
        for (const v of node.exact) out.add(v);
        return;
      }
      const exact = node.children.get(levels[index]);
      if (exact) walk(exact, index + 1);
      if (node.plus && !(dollarTopic && index === 0)) walk(node.plus, index + 1);
    };
    walk(this.root, 0);
    return [...out];
  }
  clear() {
    this.root = this.#node();
    this.size = 0;
  }
}
export class RetainedStore {
  constructor(options = {}) {
    this.maxMessages = options.maxMessages ?? 10000;
    this.maxBytes = options.maxBytes ?? 16 * 1024 * 1024;
    this.clock = options.clock ?? null;
    this.messages = new Map();
    this.bytes = 0;
  }
  #now() {
    return this.clock ? this.clock.now() : Date.now();
  }
  set(topic, payload, options = {}) {
    validateTopicName(topic);
    const data = payload instanceof Uint8Array ? payload.slice() : new TextEncoder().encode(String(payload ?? ""));
    const previous = this.messages.get(topic);
    if (previous) this.bytes -= previous.payload.length;
    if (data.length === 0) {
      this.messages.delete(topic);
      return null;
    }
    const expiry = options.messageExpiryInterval;
    const entry = {
      topic,
      payload: data,
      qos: options.qos ?? 0,
      properties: { ...(options.properties ?? {}) },
      storedAt: this.#now(),
      expiresAt: expiry === undefined ? null : this.#now() + expiry * 1000,
      sourceClientId: options.sourceClientId ?? null,
    };
    this.messages.set(topic, entry);
    this.bytes += data.length;
    this.#evict();
    return entry;
  }
  #evict() {
    while (this.messages.size > this.maxMessages || this.bytes > this.maxBytes) {
      const oldest = this.messages.keys().next().value;
      if (oldest === undefined) break;
      const entry = this.messages.get(oldest);
      this.bytes -= entry.payload.length;
      this.messages.delete(oldest);
    }
  }
  get(topic) {
    const entry = this.messages.get(topic);
    if (!entry) return null;
    if (entry.expiresAt !== null && entry.expiresAt <= this.#now()) {
      this.delete(topic);
      return null;
    }
    return entry;
  }
  delete(topic) {
    const entry = this.messages.get(topic);
    if (!entry) return false;
    this.bytes -= entry.payload.length;
    return this.messages.delete(topic);
  }
  matching(filter) {
    validateTopicFilter(filter);
    const out = [];
    for (const topic of [...this.messages.keys()]) {
      const entry = this.get(topic);
      if (entry && topicMatches(filter, topic)) out.push(entry);
    }
    out.sort((a, b) => a.storedAt - b.storedAt || a.topic.localeCompare(b.topic));
    return out;
  }
  purgeExpired() {
    let removed = 0;
    for (const topic of [...this.messages.keys()]) {
      const entry = this.messages.get(topic);
      if (entry.expiresAt !== null && entry.expiresAt <= this.#now()) {
        this.delete(topic);
        removed++;
      }
    }
    return removed;
  }
  clear() {
    this.messages.clear();
    this.bytes = 0;
  }
  snapshot() {
    return [...this.messages.values()].map((e) => ({
      topic: e.topic,
      payload: bytesToBase64(e.payload),
      qos: e.qos,
      properties: cloneProperties(e.properties),
      storedAt: e.storedAt,
      expiresAt: e.expiresAt,
      sourceClientId: e.sourceClientId,
    }));
  }
  restore(rows) {
    this.clear();
    for (const row of rows ?? []) {
      const payload = base64ToBytes(row.payload);
      this.messages.set(row.topic, { ...row, payload, properties: cloneProperties(row.properties) });
      this.bytes += payload.length;
    }
    this.#evict();
    return this;
  }
}
export function bytesToBase64(bytes) {
  let binary = "";
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes ?? []);
  for (let i = 0; i < data.length; i += 8192) {
    binary += String.fromCharCode(...data.subarray(i, i + 8192));
  }
  return btoa(binary);
}
export function base64ToBytes(text) {
  const binary = atob(String(text ?? ""));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}
export function cloneProperties(properties) {
  if (!properties) return {};
  const out = {};
  for (const [key, value] of Object.entries(properties)) {
    if (value instanceof Uint8Array) out[key] = value.slice();
    else if (Array.isArray(value)) out[key] = value.map((v) => (Array.isArray(v) ? [...v] : v));
    else out[key] = value;
  }
  return out;
}
export function payloadToText(payload) {
  if (payload === undefined || payload === null) return "";
  if (typeof payload === "string") return payload;
  return new TextDecoder().decode(payload);
}
export function toBytes(payload) {
  if (payload === undefined || payload === null) return new Uint8Array(0);
  if (payload instanceof Uint8Array) return payload.slice();
  if (payload instanceof ArrayBuffer) return new Uint8Array(payload.slice(0));
  if (Array.isArray(payload)) return Uint8Array.from(payload);
  return new TextEncoder().encode(String(payload));
}
