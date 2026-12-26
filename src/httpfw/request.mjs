import {
  getHeader,
  negotiate,
  normalizeHeaders,
  parseAccept,
  parseContentType,
  parseQuery,
  parseUrl,
  toBytes,
  toText,
} from "./utils.mjs";
import { parseCookies } from "./cookies.mjs";
export const HTTP_METHODS = [
  "GET",
  "HEAD",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
  "TRACE",
  "CONNECT",
];
export class Request {
  constructor(input = {}) {
    this.method = String(input.method || "GET").toUpperCase();
    this.originalMethod = this.method;
    this.url = String(input.url || input.path || "/");
    const parsed = parseUrl(this.url);
    this.protocol = input.protocol || parsed.protocol || "http";
    this.host = input.host || parsed.host || getHeader(normalizeHeaders(input.headers), "host") || "";
    this.hostname = parsed.hostname || this.host.split(":")[0] || "";
    this.path = parsed.pathname;
    this.pathname = parsed.pathname;
    this.queryString = parsed.queryString;
    this.query = input.query ? { ...parsed.query, ...input.query } : parsed.query;
    this.hash = parsed.hash;
    this.headers = normalizeHeaders(input.headers);
    this.rawBody = input.body === undefined || input.body === null ? new Uint8Array(0) : toBytes(input.body);
    this.body = input.parsedBody !== undefined ? input.parsedBody : undefined;
    this.params = input.params ? { ...input.params } : {};
    this.remoteAddress = input.remoteAddress || input.ip || "127.0.0.1";
    this.ip = this.remoteAddress;
    this.httpVersion = input.httpVersion || "1.1";
    this.state = input.state || {};
    this.session = null;
    this.sessionId = null;
    this.user = null;
    this.files = {};
    this._cookies = null;
    this._contentType = null;
  }
  get(name) {
    return getHeader(this.headers, name);
  }
  header(name) {
    return this.get(name);
  }
  has(name) {
    return this.get(name) !== undefined;
  }
  set(name, value) {
    this.headers[String(name).toLowerCase()] = value;
    return this;
  }
  get contentType() {
    if (!this._contentType) this._contentType = parseContentType(this.get("content-type") || "");
    return this._contentType;
  }
  is(types) {
    const list = Array.isArray(types) ? types : [types];
    const current = this.contentType.type;
    if (!current) return false;
    return list.some((candidate) => {
      const wanted = String(candidate).toLowerCase();
      if (wanted === "json") return current === "application/json" || current.endsWith("+json");
      if (wanted === "form" || wanted === "urlencoded") return current === "application/x-www-form-urlencoded";
      if (wanted === "multipart") return current.startsWith("multipart/");
      if (wanted === "text") return current.startsWith("text/");
      if (wanted === "html") return current === "text/html";
      if (wanted.endsWith("/*")) return current.startsWith(wanted.slice(0, -1));
      return current === wanted;
    });
  }
  accepts(types) {
    const list = Array.isArray(types) ? types : [types];
    const expanded = list.map((type) => {
      if (type === "json") return "application/json";
      if (type === "html") return "text/html";
      if (type === "text") return "text/plain";
      return type;
    });
    const chosen = negotiate(this.get("accept") || "*/*", expanded);
    if (!chosen) return null;
    const index = expanded.indexOf(chosen);
    return list[index] || chosen;
  }
  acceptsEncodings() {
    return parseAccept(this.get("accept-encoding") || "").map((entry) => entry.type);
  }
  acceptsLanguages() {
    return parseAccept(this.get("accept-language") || "").map((entry) => entry.type);
  }
  get cookies() {
    if (!this._cookies) this._cookies = parseCookies(this.get("cookie") || "");
    return this._cookies;
  }
  cookie(name) {
    return this.cookies[name];
  }
  text() {
    return toText(this.rawBody);
  }
  bytes() {
    return this.rawBody;
  }
  json() {
    const text = this.text().trim();
    if (!text) return null;
    return JSON.parse(text);
  }
  param(name, fallback = undefined) {
    return Object.prototype.hasOwnProperty.call(this.params, name) ? this.params[name] : fallback;
  }
  queryParam(name, fallback = undefined) {
    return Object.prototype.hasOwnProperty.call(this.query, name) ? this.query[name] : fallback;
  }
  get secure() {
    return this.protocol === "https" || this.get("x-forwarded-proto") === "https";
  }
  get xhr() {
    return this.get("x-requested-with") === "XMLHttpRequest";
  }
  get fresh() {
    return false;
  }
  get stale() {
    return true;
  }
  get subdomains() {
    if (!this.hostname) return [];
    const parts = this.hostname.split(".");
    return parts.length > 2 ? parts.slice(0, -2).reverse() : [];
  }
  get origin() {
    return this.get("origin") || "";
  }
  get referer() {
    return this.get("referer") || this.get("referrer") || "";
  }
  get userAgent() {
    return this.get("user-agent") || "";
  }
  get contentLength() {
    const header = Number.parseInt(this.get("content-length") || "", 10);
    return Number.isNaN(header) ? this.rawBody.length : header;
  }
  range(size) {
    const value = this.get("range");
    if (!value) return null;
    const match = String(value).match(/^bytes=(\d*)-(\d*)$/);
    if (!match) return null;
    if (match[1] === "") {
      const suffix = Number.parseInt(match[2], 10);
      return { start: Math.max(0, size - suffix), end: size - 1 };
    }
    const start = Number.parseInt(match[1], 10);
    const end = match[2] === "" ? size - 1 : Math.min(size - 1, Number.parseInt(match[2], 10));
    return { start, end };
  }
  clone(overrides = {}) {
    return new Request({
      method: overrides.method || this.method,
      url: overrides.url || this.url,
      headers: overrides.headers || { ...this.headers },
      body: overrides.body !== undefined ? overrides.body : this.rawBody,
      parsedBody: overrides.parsedBody !== undefined ? overrides.parsedBody : this.body,
      params: overrides.params || { ...this.params },
      remoteAddress: overrides.remoteAddress || this.remoteAddress,
      protocol: overrides.protocol || this.protocol,
      host: overrides.host || this.host,
      state: overrides.state || this.state,
    });
  }
  toJSON() {
    return {
      method: this.method,
      url: this.url,
      path: this.path,
      query: this.query,
      params: this.params,
      headers: this.headers,
      remoteAddress: this.remoteAddress,
    };
  }
}
export function createRequest(input = {}) {
  return input instanceof Request ? input : new Request(input);
}
export function parseForwardedFor(value) {
  if (!value) return [];
  return String(value).split(",").map((part) => part.trim()).filter(Boolean);
}
export function clientIp(request, trustProxy = false) {
  if (trustProxy) {
    const forwarded = parseForwardedFor(request.get("x-forwarded-for"));
    if (forwarded.length) return forwarded[0];
    const realIp = request.get("x-real-ip");
    if (realIp) return realIp;
  }
  return request.remoteAddress || "127.0.0.1";
}
export function requestIdFrom(request) {
  return request.get("x-request-id") || request.get("x-correlation-id") || null;
}
export function isIdempotentMethod(method) {
  return ["GET", "HEAD", "PUT", "DELETE", "OPTIONS", "TRACE"].includes(String(method).toUpperCase());
}
export function isSafeMethod(method) {
  return ["GET", "HEAD", "OPTIONS", "TRACE"].includes(String(method).toUpperCase());
}
export function hasBody(request) {
  return request.rawBody.length > 0 || request.contentLength > 0 || Boolean(request.get("transfer-encoding"));
}
export { parseQuery };
