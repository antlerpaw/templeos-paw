import { SipParseError } from "./errors.mjs";
import { parseSipUri, parseParams, serializeParams, splitTopLevel, unquote, quote } from "./uri.mjs";
export const COMPACT_FORMS = {
  a: "Accept-Contact",
  b: "Referred-By",
  c: "Content-Type",
  d: "Request-Disposition",
  e: "Content-Encoding",
  f: "From",
  i: "Call-ID",
  j: "Reject-Contact",
  k: "Supported",
  l: "Content-Length",
  m: "Contact",
  o: "Event",
  r: "Refer-To",
  s: "Subject",
  t: "To",
  u: "Allow-Events",
  v: "Via",
};
export const CANONICAL_HEADERS = {
  "accept-contact": "Accept-Contact",
  "referred-by": "Referred-By",
  "content-type": "Content-Type",
  "request-disposition": "Request-Disposition",
  "content-encoding": "Content-Encoding",
  from: "From",
  "call-id": "Call-ID",
  "reject-contact": "Reject-Contact",
  supported: "Supported",
  "content-length": "Content-Length",
  contact: "Contact",
  event: "Event",
  "refer-to": "Refer-To",
  subject: "Subject",
  to: "To",
  "allow-events": "Allow-Events",
  via: "Via",
  cseq: "CSeq",
  "max-forwards": "Max-Forwards",
  allow: "Allow",
  authorization: "Authorization",
  "www-authenticate": "WWW-Authenticate",
  "proxy-authenticate": "Proxy-Authenticate",
  "proxy-authorization": "Proxy-Authorization",
  expires: "Expires",
  "min-expires": "Min-Expires",
  "record-route": "Record-Route",
  route: "Route",
  "user-agent": "User-Agent",
  server: "Server",
  date: "Date",
  "retry-after": "Retry-After",
  warning: "Warning",
  "session-expires": "Session-Expires",
  "min-se": "Min-SE",
  "rack": "RAck",
  "rseq": "RSeq",
  "subscription-state": "Subscription-State",
  "refer-sub": "Refer-Sub",
  "replaces": "Replaces",
  "in-reply-to": "In-Reply-To",
  "organization": "Organization",
  "priority": "Priority",
  "reply-to": "Reply-To",
  "timestamp": "Timestamp",
  "mime-version": "MIME-Version",
  "accept": "Accept",
  "accept-encoding": "Accept-Encoding",
  "accept-language": "Accept-Language",
  "alert-info": "Alert-Info",
  "authentication-info": "Authentication-Info",
  "call-info": "Call-Info",
  "error-info": "Error-Info",
  "require": "Require",
  "proxy-require": "Proxy-Require",
  "unsupported": "Unsupported",
};
export function canonicalHeaderName(name) {
  const trimmed = String(name).trim();
  if (trimmed.length === 1 && COMPACT_FORMS[trimmed.toLowerCase()]) {
    return COMPACT_FORMS[trimmed.toLowerCase()];
  }
  const lower = trimmed.toLowerCase();
  if (CANONICAL_HEADERS[lower]) return CANONICAL_HEADERS[lower];
  return trimmed
    .split("-")
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1).toLowerCase() : part))
    .join("-");
}
export class Headers {
  constructor(entries = []) {
    this.map = new Map();
    for (const [name, value] of entries) this.add(name, value);
  }
  add(name, value) {
    const key = canonicalHeaderName(name);
    if (!this.map.has(key)) this.map.set(key, []);
    this.map.get(key).push(String(value));
    return this;
  }
  set(name, value) {
    const key = canonicalHeaderName(name);
    this.map.set(key, [String(value)]);
    return this;
  }
  get(name) {
    const values = this.map.get(canonicalHeaderName(name));
    return values && values.length ? values[0] : null;
  }
  getAll(name) {
    return [...(this.map.get(canonicalHeaderName(name)) || [])];
  }
  has(name) {
    return this.map.has(canonicalHeaderName(name));
  }
  remove(name) {
    return this.map.delete(canonicalHeaderName(name));
  }
  names() {
    return [...this.map.keys()];
  }
  entries() {
    const out = [];
    for (const [name, values] of this.map) {
      for (const value of values) out.push([name, value]);
    }
    return out;
  }
  clone() {
    const copy = new Headers();
    for (const [name, values] of this.map) copy.map.set(name, [...values]);
    return copy;
  }
  toString() {
    return this.entries().map(([n, v]) => `${n}: ${v}`).join("\r\n");
  }
}
export class NameAddr {
  constructor({ displayName = null, uri, params = new Map() }) {
    this.displayName = displayName;
    this.uri = typeof uri === "string" ? parseSipUri(uri) : uri;
    this.params = params instanceof Map ? new Map(params) : new Map(Object.entries(params || {}));
  }
  get tag() {
    return this.params.get("tag") ?? null;
  }
  withTag(tag) {
    const copy = this.clone();
    copy.params.set("tag", tag);
    return copy;
  }
  clone() {
    return new NameAddr({
      displayName: this.displayName,
      uri: this.uri.clone(),
      params: new Map(this.params),
    });
  }
  toString() {
    let out = "";
    if (this.displayName) out += quote(this.displayName) + " ";
    out += `<${this.uri.toString()}>`;
    out += serializeParams(this.params);
    return out;
  }
}
export function parseNameAddr(str) {
  if (typeof str !== "string") throw new SipParseError("name-addr must be string");
  const input = str.trim();
  const lt = input.indexOf("<");
  if (lt >= 0) {
    const gt = input.indexOf(">", lt);
    if (gt < 0) throw new SipParseError(`unterminated < in name-addr: ${str}`);
    let display = input.slice(0, lt).trim();
    if (display) display = unquote(display);
    else display = null;
    const uri = parseSipUri(input.slice(lt + 1, gt).trim());
    const tail = input.slice(gt + 1).trim();
    let params = new Map();
    if (tail) {
      if (!tail.startsWith(";")) throw new SipParseError(`trailing data in name-addr: ${str}`);
      params = parseParams(tail.slice(1));
    }
    return new NameAddr({ displayName: display, uri, params });
  }
  const semi = input.indexOf(";");
  if (semi >= 0) {
    const uri = parseSipUri(input.slice(0, semi).trim());
    const params = parseParams(input.slice(semi + 1));
    return new NameAddr({ displayName: null, uri, params });
  }
  return new NameAddr({ displayName: null, uri: parseSipUri(input), params: new Map() });
}
export function parseNameAddrList(str) {
  if (!str) return [];
  if (str.trim() === "*") return ["*"];
  return splitTopLevel(str).map((part) => parseNameAddr(part));
}
export class Via {
  constructor({ protocol = "SIP", version = "2.0", transport = "UDP", host, port = null, params = new Map() }) {
    if (!host) throw new SipParseError("Via requires host");
    this.protocol = protocol;
    this.version = version;
    this.transport = String(transport).toUpperCase();
    this.host = String(host).toLowerCase();
    this.port = port === null || port === undefined ? null : Number(port);
    this.params = params instanceof Map ? new Map(params) : new Map(Object.entries(params || {}));
  }
  get branch() {
    return this.params.get("branch") ?? null;
  }
  get received() {
    return this.params.get("received") ?? null;
  }
  get rport() {
    const v = this.params.get("rport");
    return v === undefined || v === null ? null : Number(v);
  }
  get maddr() {
    return this.params.get("maddr") ?? null;
  }
  get ttl() {
    const v = this.params.get("ttl");
    return v === undefined || v === null ? null : Number(v);
  }
  get sentBy() {
    return this.port ? `${this.host}:${this.port}` : this.host;
  }
  clone() {
    return new Via({
      protocol: this.protocol,
      version: this.version,
      transport: this.transport,
      host: this.host,
      port: this.port,
      params: new Map(this.params),
    });
  }
  toString() {
    let out = `${this.protocol}/${this.version}/${this.transport} ${this.sentBy}`;
    out += serializeParams(this.params);
    return out;
  }
}
export function parseVia(str) {
  const input = String(str).trim();
  const space = input.indexOf(" ");
  if (space < 0) throw new SipParseError(`invalid Via: ${str}`);
  const protoPart = input.slice(0, space).trim();
  const rest = input.slice(space + 1).trim();
  const protoBits = protoPart.split("/");
  if (protoBits.length !== 3) throw new SipParseError(`invalid Via protocol: ${str}`);
  const [protocol, version, transport] = protoBits;
  if (protocol.toUpperCase() !== "SIP") throw new SipParseError(`Via protocol must be SIP: ${str}`);
  if (version !== "2.0") throw new SipParseError(`Via version must be 2.0: ${str}`);
  const semi = rest.indexOf(";");
  const hostport = (semi >= 0 ? rest.slice(0, semi) : rest).trim();
  const params = semi >= 0 ? parseParams(rest.slice(semi + 1)) : new Map();
  let host;
  let port = null;
  if (hostport.startsWith("[")) {
    const close = hostport.indexOf("]");
    if (close < 0) throw new SipParseError(`unterminated IPv6 in Via: ${str}`);
    host = hostport.slice(1, close);
    const tail = hostport.slice(close + 1);
    if (tail.startsWith(":")) port = Number(tail.slice(1));
  } else {
    const bits = hostport.split(":");
    host = bits[0];
    if (bits.length === 2) port = Number(bits[1]);
    else if (bits.length > 2) throw new SipParseError(`invalid Via host: ${str}`);
  }
  if (!host) throw new SipParseError(`Via missing host: ${str}`);
  if (port !== null && (!Number.isInteger(port) || port < 1 || port > 65535)) {
    throw new SipParseError(`invalid Via port: ${str}`);
  }
  return new Via({ protocol: "SIP", version, transport, host, port, params });
}
export function parseViaList(headers) {
  const values = headers instanceof Headers ? headers.getAll("Via") : [headers];
  const vias = [];
  for (const value of values) {
    if (!value) continue;
    for (const part of splitTopLevel(value)) vias.push(parseVia(part));
  }
  return vias;
}
export class CSeq {
  constructor(seq, method) {
    this.seq = Number(seq);
    this.method = String(method).toUpperCase();
    if (!Number.isInteger(this.seq) || this.seq < 0 || this.seq > 2147483647) {
      throw new SipParseError(`invalid CSeq number: ${seq}`);
    }
    if (!/^[A-Z][A-Z0-9_-]*$/.test(this.method)) {
      throw new SipParseError(`invalid CSeq method: ${method}`);
    }
  }
  next(method = this.method) {
    return new CSeq(this.seq + 1, method);
  }
  toString() {
    return `${this.seq} ${this.method}`;
  }
}
export function parseCSeq(str) {
  const parts = String(str).trim().split(/\s+/);
  if (parts.length !== 2) throw new SipParseError(`invalid CSeq: ${str}`);
  if (!/^\d+$/.test(parts[0])) throw new SipParseError(`invalid CSeq number: ${str}`);
  return new CSeq(Number(parts[0]), parts[1]);
}
export function parseAuthHeader(str) {
  const input = String(str).trim();
  const space = input.indexOf(" ");
  if (space < 0) throw new SipParseError(`invalid auth header: ${str}`);
  const scheme = input.slice(0, space);
  const rest = input.slice(space + 1).trim();
  const params = new Map();
  let i = 0;
  while (i < rest.length) {
    while (i < rest.length && (rest[i] === "," || rest[i] === " " || rest[i] === "\t")) i++;
    if (i >= rest.length) break;
    let name = "";
    while (i < rest.length && rest[i] !== "=" && rest[i] !== ",") name += rest[i++];
    name = name.trim().toLowerCase();
    if (!name) throw new SipParseError(`empty auth param in ${str}`);
    let value = null;
    if (rest[i] === "=") {
      i++;
      while (rest[i] === " ") i++;
      if (rest[i] === '"') {
        i++;
        value = "";
        while (i < rest.length && rest[i] !== '"') {
          if (rest[i] === "\\" && i + 1 < rest.length) i++;
          value += rest[i++];
        }
        if (rest[i] !== '"') throw new SipParseError(`unterminated quoted auth value in ${str}`);
        i++;
      } else {
        value = "";
        while (i < rest.length && rest[i] !== ",") value += rest[i++];
        value = value.trim();
      }
    }
    params.set(name, value);
  }
  return { scheme, params };
}
const AUTH_QUOTED = new Set(["username", "realm", "nonce", "uri", "response", "opaque", "cnonce", "auth", "qop"]);
export function serializeAuthHeader(scheme, params) {
  const entries = params instanceof Map ? [...params.entries()] : Object.entries(params);
  const parts = [];
  for (const [name, value] of entries) {
    if (value === undefined || value === null) continue;
    const v = String(value);
    if (AUTH_QUOTED.has(name) && name !== "qop") parts.push(`${name}=${quote(v)}`);
    else if (/[\s,]/.test(v)) parts.push(`${name}=${quote(v)}`);
    else parts.push(`${name}=${v}`);
  }
  return `${scheme} ${parts.join(", ")}`;
}
export function parseExpires(str) {
  const n = Number(String(str).trim());
  if (!Number.isInteger(n) || n < 0) throw new SipParseError(`invalid Expires: ${str}`);
  return n;
}
export function parseMaxForwards(str) {
  const n = Number(String(str).trim());
  if (!Number.isInteger(n) || n < 0 || n > 255) {
    throw new SipParseError(`invalid Max-Forwards: ${str}`);
  }
  return n;
}
export function parseAllow(str) {
  if (!str) return [];
  return splitTopLevel(str).map((m) => m.toUpperCase());
}
export function parseContactList(str) {
  if (!str) return [];
  if (str.trim() === "*") return [{ star: true, params: new Map() }];
  return splitTopLevel(str).map((part) => {
    const addr = parseNameAddr(part);
    const expiresRaw = addr.params.get("expires");
    const qRaw = addr.params.get("q");
    return {
      star: false,
      displayName: addr.displayName,
      uri: addr.uri,
      params: addr.params,
      expires: expiresRaw === undefined || expiresRaw === null ? null : Number(expiresRaw),
      q: qRaw === undefined || qRaw === null ? 1.0 : Number(qRaw),
      toString() {
        return addr.toString();
      },
    };
  });
}
let branchCounter = 0;
export function makeBranch(rng = null) {
  if (rng) {
    const a = Math.floor(rng() * 0xffffffff) >>> 0;
    const b = Math.floor(rng() * 0xffffffff) >>> 0;
    return `z9hG4bK${a.toString(16).padStart(8, "0")}${b.toString(16).padStart(8, "0")}`;
  }
  branchCounter = (branchCounter + 1) >>> 0;
  const rand = (branchCounter * 2654435761) >>> 0;
  return `z9hG4bK${rand.toString(16).padStart(8, "0")}${branchCounter.toString(16)}`;
}
export function isMagicBranch(branch) {
  return typeof branch === "string" && branch.startsWith("z9hG4bK") && branch.length > 7;
}
let tagCounter = 0;
export function makeTag(rng = null) {
  if (rng) {
    const a = Math.floor(rng() * 0xffffffff) >>> 0;
    const b = Math.floor(rng() * 0xffffffff) >>> 0;
    return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
  }
  tagCounter = (tagCounter + 1) >>> 0;
  const rand = (tagCounter * 2246822519) >>> 0;
  return rand.toString(16).padStart(8, "0") + tagCounter.toString(16);
}
let callIdCounter = 0;
export function makeCallId(host = "localhost", rng = null) {
  if (rng) {
    const a = Math.floor(rng() * 0xffffffff) >>> 0;
    const b = Math.floor(rng() * 0xffffffff) >>> 0;
    return `${a.toString(16).padStart(8, "0")}${b.toString(16).padStart(8, "0")}@${host}`;
  }
  callIdCounter = (callIdCounter + 1) >>> 0;
  const rand = (callIdCounter * 3266489917) >>> 0;
  return `${rand.toString(16).padStart(8, "0")}${callIdCounter.toString(16)}@${host}`;
}
export function makeNonce(seed = "") {
  let h = 2166136261;
  const s = String(seed) + ":" + (++branchCounter);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16).padStart(8, "0") + (h ^ 0x9e3779b9).toString(16).padStart(8, "0");
}
export function seededRng(seed = 1) {
  let state = (seed >>> 0) || 1;
  return function next() {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
}
