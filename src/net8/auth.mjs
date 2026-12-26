import { topicMatches, validateTopicFilter, fail, payloadToText } from "./topic.mjs";
export class AclRule {
  constructor(rule = {}) {
    this.action = rule.action ?? "publish";
    this.effect = rule.effect ?? "allow";
    this.topicFilter = rule.topicFilter ?? rule.topic ?? "#";
    validateTopicFilter(this.topicFilter);
    this.clientId = rule.clientId ?? null;
    this.username = rule.username ?? null;
    this.clientIdPattern = rule.clientIdPattern ?? null;
    if (!["publish", "subscribe", "connect", "all"].includes(this.action)) fail(`invalid acl action ${this.action}`, "acl");
    if (!["allow", "deny"].includes(this.effect)) fail(`invalid acl effect ${this.effect}`, "acl");
  }
  matches(context, action, topic) {
    if (this.action !== "all" && this.action !== action) return false;
    if (this.clientId !== null && this.clientId !== context.clientId) return false;
    if (this.username !== null && this.username !== context.username) return false;
    if (this.clientIdPattern !== null && !wildcardMatch(this.clientIdPattern, context.clientId ?? "")) return false;
    if (topic !== undefined && topic !== null && !topicMatches(this.topicFilter, topic)) return false;
    return true;
  }
}
export function wildcardMatch(pattern, value) {
  const escaped = String(pattern).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`).test(String(value));
}
export class AccessControl {
  constructor(options = {}) {
    this.rules = (options.rules ?? []).map((r) => (r instanceof AclRule ? r : new AclRule(r)));
    this.defaultEffect = options.defaultEffect ?? "allow";
    this.users = new Map();
    for (const user of options.users ?? []) this.addUser(user.username, user.password, user);
    this.allowAnonymous = options.allowAnonymous ?? this.users.size === 0;
  }
  addUser(username, password, extra = {}) {
    this.users.set(username, { username, password: password === undefined ? null : String(password), roles: extra.roles ?? [], disabled: !!extra.disabled });
    return this;
  }
  removeUser(username) { return this.users.delete(username); }
  addRule(rule) { this.rules.push(rule instanceof AclRule ? rule : new AclRule(rule)); return this; }
  authenticate(context) {
    const { username, password } = context;
    if (username === undefined || username === null || username === "") {
      if (this.allowAnonymous) return { ok: true, anonymous: true };
      return { ok: false, reasonCode: 0x86, reason: "anonymous access denied" };
    }
    const user = this.users.get(username);
    if (!user) {
      if (this.users.size === 0 && this.allowAnonymous) return { ok: true, anonymous: false };
      return { ok: false, reasonCode: 0x86, reason: "unknown user" };
    }
    if (user.disabled) return { ok: false, reasonCode: 0x8a, reason: "user banned" };
    const presented = password === undefined || password === null ? null : payloadToText(password);
    if (user.password !== null && presented !== user.password) return { ok: false, reasonCode: 0x86, reason: "bad password" };
    return { ok: true, user, roles: user.roles };
  }
  authorize(context, action, topic) {
    let decision = null;
    for (const rule of this.rules) {
      if (!rule.matches(context, action, topic)) continue;
      if (rule.effect === "deny") return { ok: false, reasonCode: 0x87, reason: `denied by acl for ${action} ${topic ?? ""}`.trim(), rule };
      decision = { ok: true, rule };
    }
    if (decision) return decision;
    if (this.defaultEffect === "deny") return { ok: false, reasonCode: 0x87, reason: `no acl rule allows ${action}` };
    return { ok: true, rule: null };
  }
  canPublish(context, topic) { return this.authorize(context, "publish", topic).ok; }
  canSubscribe(context, filter) {
    const probe = probeTopicForFilter(filter);
    return this.authorize(context, "subscribe", probe).ok;
  }
}
export function probeTopicForFilter(filter) {
  const shared = filter.startsWith("$share/") ? filter.slice(filter.indexOf("/", 7) + 1) : filter;
  return shared.split("/").map((level) => (level === "+" || level === "#" ? "probe" : level)).join("/");
}
export class EnhancedAuth {
  constructor(options = {}) {
    this.method = options.method ?? "SCRAM-SHA-256";
    this.challenges = new Map();
    this.random = options.random ?? Math.random;
    this.expectedToken = options.expectedToken ?? null;
  }
  begin(clientId, packet) {
    const method = packet.properties?.authenticationMethod;
    if (method && method !== this.method) return { ok: false, reasonCode: 0x8c, reason: "bad authentication method" };
    if (!method) return { ok: true, complete: true };
    const nonce = Math.floor(this.random() * 1e9).toString(36);
    this.challenges.set(clientId, { nonce, step: 1 });
    return { ok: true, complete: false, authPacket: { type: "auth", reasonCode: 0x18, properties: { authenticationMethod: this.method, authenticationData: new TextEncoder().encode(nonce) } } };
  }
  continueAuth(clientId, packet) {
    const challenge = this.challenges.get(clientId);
    if (!challenge) return { ok: false, reasonCode: 0x82, reason: "no auth challenge in progress" };
    const data = payloadToText(packet.properties?.authenticationData ?? "");
    const expected = this.expectedToken ?? challenge.nonce;
    if (data !== expected) {
      this.challenges.delete(clientId);
      return { ok: false, reasonCode: 0x86, reason: "bad authentication data" };
    }
    this.challenges.delete(clientId);
    return { ok: true, complete: true };
  }
  forget(clientId) { this.challenges.delete(clientId); }
}
export function parseAclText(text) {
  const rules = [];
  for (const rawLine of String(text).split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 3) fail(`invalid acl line: ${line}`, "acl");
    const [effect, action, topicFilter, ...rest] = parts;
    const rule = { effect, action, topicFilter };
    for (const token of rest) {
      const eq = token.indexOf("=");
      if (eq > 0) rule[token.slice(0, eq)] = token.slice(eq + 1);
    }
    rules.push(new AclRule(rule));
  }
  return rules;
}
export function hashPasswordPlaceholder(password, salt = "paw") {
  let hash = 2166136261;
  const text = `${salt}:${password}`;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a:${(hash >>> 0).toString(16).padStart(8, "0")}`;
}
