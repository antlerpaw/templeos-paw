export class JidError extends Error {
  constructor(message, input) {
    super(message);
    this.name = "JidError";
    this.input = input;
  }
}
const LOCAL_FORBIDDEN = new Set([" ", '"', "&", "'", "/", ":", "<", ">", "@"]);
const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ESCAPE_MAP = new Map([
  [" ", "\\20"],
  ['"', "\\22"],
  ["&", "\\26"],
  ["'", "\\27"],
  ["/", "\\2f"],
  [":", "\\3a"],
  ["<", "\\3c"],
  [">", "\\3e"],
  ["@", "\\40"],
  ["\\", "\\5c"],
]);
const UNESCAPE_MAP = new Map([
  ["20", " "],
  ["22", '"'],
  ["26", "&"],
  ["27", "'"],
  ["2f", "/"],
  ["3a", ":"],
  ["3c", "<"],
  ["3e", ">"],
  ["40", "@"],
  ["5c", "\\"],
]);
export function escapeNode(node) {
  if (typeof node !== "string") {
    throw new JidError("node must be a string", node);
  }
  let out = "";
  for (const ch of node) {
    const escaped = ESCAPE_MAP.get(ch);
    out += escaped === undefined ? ch : escaped;
  }
  return out;
}
export function unescapeNode(node) {
  if (typeof node !== "string") {
    throw new JidError("node must be a string", node);
  }
  let out = "";
  let i = 0;
  while (i < node.length) {
    if (node[i] === "\\" && i + 2 < node.length + 1 && i + 3 <= node.length) {
      const code = node.slice(i + 1, i + 3).toLowerCase();
      const replacement = UNESCAPE_MAP.get(code);
      if (replacement !== undefined) {
        out += replacement;
        i += 3;
        continue;
      }
    }
    out += node[i];
    i += 1;
  }
  return out;
}
export function validateLocalpart(local) {
  const problems = [];
  if (local === null || local === undefined) {
    return problems;
  }
  if (typeof local !== "string") {
    problems.push("localpart is not a string");
    return problems;
  }
  if (local.length === 0) {
    problems.push("localpart is empty");
  }
  if (local.length > 1023) {
    problems.push("localpart exceeds 1023 bytes");
  }
  for (const ch of local) {
    if (LOCAL_FORBIDDEN.has(ch)) {
      problems.push("localpart contains forbidden character " + JSON.stringify(ch));
    }
    const code = ch.codePointAt(0);
    if (code < 0x20 || code === 0x7f) {
      problems.push("localpart contains control character");
    }
  }
  if (local.startsWith(".") || local.endsWith(".")) {
    problems.push("localpart starts or ends with a dot");
  }
  return problems;
}
export function validateDomain(domain) {
  const problems = [];
  if (typeof domain !== "string" || domain.length === 0) {
    problems.push("domain is empty");
    return problems;
  }
  if (domain.length > 253) {
    problems.push("domain exceeds 253 characters");
  }
  if (domain.startsWith(".") || domain.endsWith(".")) {
    problems.push("domain starts or ends with a dot");
  }
  if (domain.includes("..")) {
    problems.push("domain contains an empty label");
  }
  if (domain.includes("_")) {
    problems.push("domain contains underscore");
  }
  if (domain.includes(" ")) {
    problems.push("domain contains space");
  }
  const labels = domain.split(".");
  for (const label of labels) {
    if (label.length === 0) {
      problems.push("domain has empty label");
      continue;
    }
    if (label.length > 63) {
      problems.push("domain label too long: " + label);
    }
    if (!DOMAIN_LABEL.test(label)) {
      problems.push("domain label invalid: " + label);
    }
  }
  return problems;
}
export function validateResource(resource) {
  const problems = [];
  if (resource === null || resource === undefined) {
    return problems;
  }
  if (typeof resource !== "string") {
    problems.push("resource is not a string");
    return problems;
  }
  if (resource.length === 0) {
    problems.push("resource is empty");
  }
  if (resource.length > 1023) {
    problems.push("resource exceeds 1023 bytes");
  }
  for (const ch of resource) {
    const code = ch.codePointAt(0);
    if (code < 0x20 || code === 0x7f) {
      problems.push("resource contains control character");
    }
  }
  return problems;
}
export function normalizeDomain(domain) {
  return String(domain).trim().toLowerCase().replace(/\.$/, "");
}
export function normalizeLocal(local) {
  if (local === null || local === undefined) {
    return null;
  }
  return String(local).trim().toLowerCase();
}
export function normalizeResource(resource) {
  if (resource === null || resource === undefined) {
    return null;
  }
  return String(resource);
}
export class Jid {
  constructor(local, domain, resource = null) {
    this.local = normalizeLocal(local);
    this.domain = normalizeDomain(domain);
    this.resource = normalizeResource(resource);
    const problems = [
      ...validateLocalpart(this.local),
      ...validateDomain(this.domain),
      ...validateResource(this.resource),
    ];
    if (problems.length > 0) {
      throw new JidError(problems.join("; "), this.toString());
    }
    Object.freeze(this);
  }
  static parse(input) {
    if (input instanceof Jid) {
      return input;
    }
    if (typeof input !== "string") {
      throw new JidError("JID must be a string", input);
    }
    const trimmed = input.trim();
    if (trimmed.length === 0) {
      throw new JidError("JID is empty", input);
    }
    let rest = trimmed;
    let resource = null;
    const slash = rest.indexOf("/");
    if (slash !== -1) {
      resource = rest.slice(slash + 1);
      rest = rest.slice(0, slash);
      if (resource.length === 0) {
        throw new JidError("resourcepart is empty", input);
      }
    }
    let local = null;
    let domain = rest;
    const at = rest.indexOf("@");
    if (at !== -1) {
      local = rest.slice(0, at);
      domain = rest.slice(at + 1);
      if (local.length === 0) {
        throw new JidError("localpart is empty", input);
      }
      if (domain.includes("@")) {
        throw new JidError("JID contains more than one @", input);
      }
    }
    if (domain.length === 0) {
      throw new JidError("domainpart is empty", input);
    }
    return new Jid(local, domain, resource);
  }
  static tryParse(input) {
    try {
      return Jid.parse(input);
    } catch {
      return null;
    }
  }
  static isValid(input) {
    return Jid.tryParse(input) !== null;
  }
  get bare() {
    if (this.local === null) {
      return this.domain;
    }
    return this.local + "@" + this.domain;
  }
  get full() {
    if (this.resource === null) {
      return this.bare;
    }
    return this.bare + "/" + this.resource;
  }
  get isBare() {
    return this.resource === null;
  }
  get isFull() {
    return this.resource !== null;
  }
  get isDomainOnly() {
    return this.local === null;
  }
  get isComponent() {
    return this.local === null && this.resource === null;
  }
  bareJid() {
    return new Jid(this.local, this.domain, null);
  }
  domainJid() {
    return new Jid(null, this.domain, null);
  }
  withResource(resource) {
    return new Jid(this.local, this.domain, resource);
  }
  withLocal(local) {
    return new Jid(local, this.domain, this.resource);
  }
  withDomain(domain) {
    return new Jid(this.local, domain, this.resource);
  }
  withoutResource() {
    return this.bareJid();
  }
  equals(other) {
    const parsed = Jid.tryParse(other);
    if (parsed === null) {
      return false;
    }
    return this.full === parsed.full;
  }
  bareEquals(other) {
    const parsed = Jid.tryParse(other);
    if (parsed === null) {
      return false;
    }
    return this.bare === parsed.bare;
  }
  sameDomain(other) {
    const parsed = Jid.tryParse(other);
    if (parsed === null) {
      return false;
    }
    return this.domain === parsed.domain;
  }
  compare(other) {
    const parsed = Jid.parse(other);
    if (this.domain !== parsed.domain) {
      return this.domain < parsed.domain ? -1 : 1;
    }
    const a = this.local ?? "";
    const b = parsed.local ?? "";
    if (a !== b) {
      return a < b ? -1 : 1;
    }
    const ra = this.resource ?? "";
    const rb = parsed.resource ?? "";
    if (ra !== rb) {
      return ra < rb ? -1 : 1;
    }
    return 0;
  }
  toString() {
    return this.full;
  }
  toJSON() {
    return this.full;
  }
  [Symbol.toPrimitive]() {
    return this.full;
  }
}
export function parseJid(input) {
  return Jid.parse(input);
}
export function bareJid(input) {
  return Jid.parse(input).bare;
}
export function fullJid(input) {
  return Jid.parse(input).full;
}
export function resourceOf(input) {
  return Jid.parse(input).resource;
}
export function localOf(input) {
  return Jid.parse(input).local;
}
export function domainOf(input) {
  return Jid.parse(input).domain;
}
export function isBareJid(input) {
  const parsed = Jid.tryParse(input);
  return parsed !== null && parsed.isBare;
}
export function isFullJid(input) {
  const parsed = Jid.tryParse(input);
  return parsed !== null && parsed.isFull;
}
export function isDomainJid(input) {
  const parsed = Jid.tryParse(input);
  return parsed !== null && parsed.isDomainOnly;
}
export function sameBare(a, b) {
  const ja = Jid.tryParse(a);
  const jb = Jid.tryParse(b);
  if (ja === null || jb === null) {
    return false;
  }
  return ja.bare === jb.bare;
}
export function sortJids(list) {
  return [...list].map((item) => Jid.parse(item)).sort((a, b) => a.compare(b));
}
export function dedupeJids(list, bareOnly = false) {
  const seen = new Map();
  for (const item of list) {
    const parsed = Jid.parse(item);
    const key = bareOnly ? parsed.bare : parsed.full;
    if (!seen.has(key)) {
      seen.set(key, bareOnly ? parsed.bareJid() : parsed);
    }
  }
  return [...seen.values()];
}
export function groupByDomain(list) {
  const groups = new Map();
  for (const item of list) {
    const parsed = Jid.parse(item);
    if (!groups.has(parsed.domain)) {
      groups.set(parsed.domain, []);
    }
    groups.get(parsed.domain).push(parsed);
  }
  return groups;
}
export function jidFromParts(parts) {
  return new Jid(parts.local ?? null, parts.domain, parts.resource ?? null);
}
export function mucRoomJid(room, service) {
  const local = escapeNode(String(room).toLowerCase());
  return new Jid(local, service, null);
}
export function mucOccupantJid(roomJid, nick) {
  return Jid.parse(roomJid).withResource(nick);
}
export function splitOccupant(input) {
  const parsed = Jid.parse(input);
  return {
    room: parsed.bare,
    nick: parsed.resource,
    roomJid: parsed.bareJid(),
  };
}
export function generateResource(prefix = "paw") {
  const random = Math.random().toString(36).slice(2, 10);
  const stamp = Date.now().toString(36);
  return prefix + "-" + stamp + "-" + random;
}
