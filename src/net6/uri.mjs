import { SipParseError } from "./errors.mjs";
const USER_CHARS = /^[A-Za-z0-9\-_.!~*'()&=+$,;?/%]+$/;
const HOST_CHARS = /^[A-Za-z0-9\-._~%]+$/;
export function pctEncode(str, extra = "") {
  let out = "";
  for (const ch of String(str)) {
    if (/[A-Za-z0-9\-_.~]/.test(ch) || extra.includes(ch)) {
      out += ch;
    } else {
      for (const b of new TextEncoder().encode(ch)) {
        out += "%" + b.toString(16).toUpperCase().padStart(2, "0");
      }
    }
  }
  return out;
}
export function pctDecode(str) {
  const bytes = [];
  for (let i = 0; i < str.length; i++) {
    if (str[i] === "%") {
      const hex = str.slice(i + 1, i + 3);
      if (!/^[0-9A-Fa-f]{2}$/.test(hex)) {
        throw new SipParseError(`invalid percent-encoding at ${i} in ${str}`);
      }
      bytes.push(parseInt(hex, 16));
      i += 2;
    } else {
      for (const b of new TextEncoder().encode(str[i])) bytes.push(b);
    }
  }
  return new TextDecoder().decode(Uint8Array.from(bytes));
}
export function parseParams(str, separator = ";") {
  const params = new Map();
  if (!str) return params;
  let i = 0;
  while (i < str.length) {
    while (i < str.length && (str[i] === separator || str[i] === " " || str[i] === "\t")) i++;
    if (i >= str.length) break;
    let name = "";
    while (i < str.length && str[i] !== "=" && str[i] !== separator) name += str[i++];
    name = name.trim().toLowerCase();
    if (!name) throw new SipParseError(`empty parameter name in ${str}`);
    let value = null;
    if (str[i] === "=") {
      i++;
      if (str[i] === '"') {
        i++;
        value = "";
        while (i < str.length && str[i] !== '"') {
          if (str[i] === "\\" && i + 1 < str.length) i++;
          value += str[i++];
        }
        if (str[i] !== '"') throw new SipParseError(`unterminated quoted param in ${str}`);
        i++;
      } else {
        value = "";
        while (i < str.length && str[i] !== separator) value += str[i++];
        value = value.trim();
      }
    }
    params.set(name, value);
  }
  return params;
}
export function serializeParams(params, separator = ";") {
  if (!params) return "";
  const entries = params instanceof Map ? [...params.entries()] : Object.entries(params);
  let out = "";
  for (const [name, value] of entries) {
    if (value === undefined) continue;
    out += separator + name;
    if (value !== null && value !== true) {
      const v = String(value);
      if (/[\s;,"=]/.test(v)) out += `="${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
      else out += "=" + v;
    }
  }
  return out;
}
export class SipUri {
  constructor({ scheme = "sip", user = null, password = null, host, port = null, params = new Map(), headers = new Map() }) {
    if (!host) throw new SipParseError("SIP URI requires host");
    this.scheme = String(scheme).toLowerCase();
    if (this.scheme !== "sip" && this.scheme !== "sips" && this.scheme !== "tel") {
      throw new SipParseError(`unsupported URI scheme: ${scheme}`);
    }
    this.user = user;
    this.password = password;
    this.host = String(host).toLowerCase();
    this.port = port === null || port === undefined ? null : Number(port);
    if (this.port !== null && (!Number.isInteger(this.port) || this.port < 1 || this.port > 65535)) {
      throw new SipParseError(`invalid port: ${port}`);
    }
    this.params = params instanceof Map ? new Map(params) : new Map(Object.entries(params || {}));
    this.headers = headers instanceof Map ? new Map(headers) : new Map(Object.entries(headers || {}));
  }
  get isSecure() {
    return this.scheme === "sips";
  }
  get effectivePort() {
    if (this.port !== null) return this.port;
    return this.scheme === "sips" ? 5061 : 5060;
  }
  get transport() {
    const t = this.params.get("transport");
    return t ? String(t).toLowerCase() : this.isSecure ? "tls" : "udp";
  }
  get aor() {
    const user = this.user ? `${this.user}@` : "";
    return `${this.scheme}:${user}${this.host}`;
  }
  param(name) {
    return this.params.get(String(name).toLowerCase()) ?? null;
  }
  withParam(name, value) {
    const copy = this.clone();
    copy.params.set(String(name).toLowerCase(), value);
    return copy;
  }
  withoutParam(name) {
    const copy = this.clone();
    copy.params.delete(String(name).toLowerCase());
    return copy;
  }
  clone() {
    return new SipUri({
      scheme: this.scheme,
      user: this.user,
      password: this.password,
      host: this.host,
      port: this.port,
      params: new Map(this.params),
      headers: new Map(this.headers),
    });
  }
  equals(other) {
    if (!other) return false;
    const o = typeof other === "string" ? parseSipUri(other) : other;
    if (this.scheme !== o.scheme) return false;
    if ((this.user || "") !== (o.user || "")) return false;
    if (this.host !== o.host) return false;
    if (this.effectivePort !== o.effectivePort) return false;
    for (const key of ["transport", "user", "method", "maddr", "ttl"]) {
      if ((this.param(key) || null) !== (o.param(key) || null)) return false;
    }
    return true;
  }
  toString() {
    let out = this.scheme + ":";
    if (this.user !== null && this.user !== undefined && this.user !== "") {
      out += pctEncode(this.user, "-_.!~*'()&=+$,;?/");
      if (this.password) out += ":" + pctEncode(this.password, "-_.!~*'()&=+$,");
      out += "@";
    }
    out += this.host.includes(":") && !this.host.startsWith("[") ? `[${this.host}]` : this.host;
    if (this.port !== null) out += ":" + this.port;
    out += serializeParams(this.params);
    if (this.headers.size > 0) {
      const parts = [];
      for (const [k, v] of this.headers) parts.push(`${k}=${pctEncode(v)}`);
      out += "?" + parts.join("&");
    }
    return out;
  }
}
export function parseSipUri(str) {
  if (typeof str !== "string") throw new SipParseError("URI must be string");
  const input = str.trim();
  const colon = input.indexOf(":");
  if (colon < 0) throw new SipParseError(`URI missing scheme: ${str}`);
  const scheme = input.slice(0, colon).toLowerCase();
  if (scheme !== "sip" && scheme !== "sips" && scheme !== "tel") {
    throw new SipParseError(`unsupported URI scheme: ${scheme}`);
  }
  let rest = input.slice(colon + 1);
  let headerStr = "";
  const q = rest.indexOf("?");
  if (q >= 0) {
    headerStr = rest.slice(q + 1);
    rest = rest.slice(0, q);
  }
  const headers = new Map();
  if (headerStr) {
    for (const pair of headerStr.split("&")) {
      const eq = pair.indexOf("=");
      if (eq < 0) headers.set(pair.toLowerCase(), "");
      else headers.set(pair.slice(0, eq).toLowerCase(), pctDecode(pair.slice(eq + 1)));
    }
  }
  let paramStr = "";
  const semi = rest.indexOf(";");
  if (semi >= 0) {
    paramStr = rest.slice(semi + 1);
    rest = rest.slice(0, semi);
  }
  const params = parseParams(paramStr);
  let user = null;
  let password = null;
  const at = rest.lastIndexOf("@");
  let hostport = rest;
  if (at >= 0) {
    const userinfo = rest.slice(0, at);
    hostport = rest.slice(at + 1);
    const pwColon = userinfo.indexOf(":");
    if (pwColon >= 0) {
      user = pctDecode(userinfo.slice(0, pwColon));
      password = pctDecode(userinfo.slice(pwColon + 1));
    } else {
      user = pctDecode(userinfo);
    }
    if (user && !USER_CHARS.test(userinfo.split(":")[0])) {
      throw new SipParseError(`invalid user in URI: ${str}`);
    }
  }
  let host;
  let port = null;
  if (hostport.startsWith("[")) {
    const close = hostport.indexOf("]");
    if (close < 0) throw new SipParseError(`unterminated IPv6 host: ${str}`);
    host = hostport.slice(1, close);
    const tail = hostport.slice(close + 1);
    if (tail.startsWith(":")) port = Number(tail.slice(1));
    else if (tail !== "") throw new SipParseError(`trailing data after IPv6 host: ${str}`);
  } else {
    const parts = hostport.split(":");
    if (parts.length > 2) throw new SipParseError(`invalid host:port in URI: ${str}`);
    host = parts[0];
    if (parts.length === 2) {
      if (!/^\d+$/.test(parts[1])) throw new SipParseError(`invalid port in URI: ${str}`);
      port = Number(parts[1]);
    }
  }
  if (!host) throw new SipParseError(`URI missing host: ${str}`);
  if (!host.includes(":") && !HOST_CHARS.test(host)) {
    throw new SipParseError(`invalid host in URI: ${str}`);
  }
  return new SipUri({ scheme, user, password, host, port, params, headers });
}
export function isSipUri(str) {
  try {
    parseSipUri(str);
    return true;
  } catch {
    return false;
  }
}
export function normalizeAor(uri) {
  const parsed = typeof uri === "string" ? parseSipUri(uri) : uri;
  return parsed.aor;
}
export function splitTopLevel(str, delimiter = ",") {
  const parts = [];
  let depthAngle = 0;
  let inQuote = false;
  let current = "";
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (inQuote) {
      current += ch;
      if (ch === "\\" && i + 1 < str.length) current += str[++i];
      else if (ch === '"') inQuote = false;
      continue;
    }
    if (ch === '"') {
      inQuote = true;
      current += ch;
    } else if (ch === "<") {
      depthAngle++;
      current += ch;
    } else if (ch === ">") {
      depthAngle = Math.max(0, depthAngle - 1);
      current += ch;
    } else if (ch === delimiter && depthAngle === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim() !== "" || parts.length === 0) parts.push(current.trim());
  return parts.filter((p) => p !== "");
}
export function unquote(str) {
  const s = String(str).trim();
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    return s.slice(1, -1).replace(/\\(.)/g, "$1");
  }
  return s;
}
export function quote(str) {
  return '"' + String(str).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}
