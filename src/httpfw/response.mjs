import { clearCookieHeader, serializeCookie } from "./cookies.mjs";
import { strongEtag, weakEtag } from "./crypto.mjs";
import { statusMessage } from "./errors.mjs";
import { formatHttpDate, toBytes, toText } from "./utils.mjs";
export const MIME_TYPES = {
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  text: "text/plain; charset=utf-8",
  json: "application/json; charset=utf-8",
  xml: "application/xml; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  csv: "text/csv; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  avif: "image/avif",
  bmp: "image/bmp",
  tif: "image/tiff",
  tiff: "image/tiff",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  pdf: "application/pdf",
  zip: "application/zip",
  gz: "application/gzip",
  tar: "application/x-tar",
  wasm: "application/wasm",
  bin: "application/octet-stream",
  form: "application/x-www-form-urlencoded",
  multipart: "multipart/form-data",
  yaml: "application/yaml",
  yml: "application/yaml",
  toml: "application/toml",
  rss: "application/rss+xml",
  atom: "application/atom+xml",
  manifest: "application/manifest+json",
  map: "application/json",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  eot: "application/vnd.ms-fontobject",
};
export function mimeForExtension(extension) {
  const clean = String(extension || "").replace(/^\./, "").toLowerCase();
  return MIME_TYPES[clean] || "application/octet-stream";
}
export function mimeForPath(path) {
  const name = String(path || "").split("/").pop() || "";
  const dot = name.lastIndexOf(".");
  if (dot === -1) return "application/octet-stream";
  return mimeForExtension(name.slice(dot + 1));
}
export class Response {
  constructor(options = {}) {
    this.statusCode = options.status || options.statusCode || 200;
    this.headers = {};
    this.body = new Uint8Array(0);
    this.finished = false;
    this.locals = {};
    this._setCookie = [];
    if (options.headers) {
      for (const [name, value] of Object.entries(options.headers)) this.set(name, value);
    }
    if (options.body !== undefined) this.send(options.body);
  }
  get statusMessage() {
    return statusMessage(this.statusCode);
  }
  status(code) {
    this.statusCode = Number(code);
    return this;
  }
  set(name, value) {
    if (name && typeof name === "object") {
      for (const [key, val] of Object.entries(name)) this.set(key, val);
      return this;
    }
    const lower = String(name).toLowerCase();
    if (lower === "set-cookie") {
      const values = Array.isArray(value) ? value : [value];
      this._setCookie.push(...values.map(String));
      this.headers[lower] = [...this._setCookie];
      return this;
    }
    this.headers[lower] = value;
    return this;
  }
  get(name) {
    return this.headers[String(name).toLowerCase()];
  }
  has(name) {
    return Object.prototype.hasOwnProperty.call(this.headers, String(name).toLowerCase());
  }
  remove(name) {
    const lower = String(name).toLowerCase();
    delete this.headers[lower];
    if (lower === "set-cookie") this._setCookie = [];
    return this;
  }
  append(name, value) {
    const lower = String(name).toLowerCase();
    if (lower === "set-cookie") return this.set(name, value);
    const existing = this.headers[lower];
    if (existing === undefined) this.headers[lower] = value;
    else if (Array.isArray(existing)) existing.push(value);
    else this.headers[lower] = [existing, value];
    return this;
  }
  vary(field) {
    const existing = this.get("vary");
    if (!existing) return this.set("vary", field);
    const fields = String(existing).split(",").map((part) => part.trim().toLowerCase());
    if (!fields.includes(String(field).toLowerCase()) && !fields.includes("*")) {
      this.set("vary", `${existing}, ${field}`);
    }
    return this;
  }
  type(contentType) {
    const value = String(contentType);
    if (value.includes("/")) this.set("content-type", value);
    else this.set("content-type", mimeForExtension(value));
    return this;
  }
  contentType(contentType) {
    return this.type(contentType);
  }
  charset(value) {
    const current = this.get("content-type") || "text/plain";
    const base = String(current).split(";")[0].trim();
    this.set("content-type", `${base}; charset=${value}`);
    return this;
  }
  send(body) {
    if (body === null || body === undefined) {
      this.body = new Uint8Array(0);
      this.set("content-length", "0");
      this.finished = true;
      return this;
    }
    if (typeof body === "object" && !(body instanceof Uint8Array) && !(body instanceof ArrayBuffer) && !ArrayBuffer.isView(body)) {
      return this.json(body);
    }
    this.body = toBytes(body);
    if (!this.has("content-type")) this.type(typeof body === "string" ? "html" : "bin");
    this.set("content-length", String(this.body.length));
    this.finished = true;
    return this;
  }
  text(body) {
    this.type("txt");
    this.body = toBytes(body ?? "");
    this.set("content-length", String(this.body.length));
    this.finished = true;
    return this;
  }
  html(body) {
    this.type("html");
    this.body = toBytes(body ?? "");
    this.set("content-length", String(this.body.length));
    this.finished = true;
    return this;
  }
  json(value) {
    this.type("json");
    this.body = toBytes(JSON.stringify(value ?? null));
    this.set("content-length", String(this.body.length));
    this.finished = true;
    return this;
  }
  xml(body) {
    this.type("xml");
    this.body = toBytes(body ?? "");
    this.set("content-length", String(this.body.length));
    this.finished = true;
    return this;
  }
  bytes(body, contentType = "application/octet-stream") {
    this.set("content-type", contentType);
    this.body = toBytes(body);
    this.set("content-length", String(this.body.length));
    this.finished = true;
    return this;
  }
  redirect(url, status = 302) {
    this.status(status);
    this.set("location", String(url));
    return this.html(`<!doctype html><title>Redirect</title><p>Redirecting to <a href="${String(url)}">${String(url)}</a></p>`);
  }
  cookie(name, value, options = {}) {
    return this.set("set-cookie", serializeCookie(name, value, options));
  }
  clearCookie(name, options = {}) {
    return this.set("set-cookie", clearCookieHeader(name, options));
  }
  etag(value, weak = true) {
    const tag = value && String(value).startsWith('"') || String(value || "").startsWith("W/")
      ? String(value)
      : weak
        ? weakEtag(value ?? this.body)
        : strongEtag(value ?? this.body);
    this.set("etag", tag);
    return this;
  }
  lastModified(date) {
    this.set("last-modified", formatHttpDate(date));
    return this;
  }
  cacheControl(value) {
    this.set("cache-control", value);
    return this;
  }
  noCache() {
    this.set("cache-control", "no-store, no-cache, must-revalidate");
    this.set("pragma", "no-cache");
    this.set("expires", "0");
    return this;
  }
  attachment(filename) {
    if (filename) {
      this.type(mimeForPath(filename));
      this.set("content-disposition", `attachment; filename="${String(filename).replace(/"/g, "")}"`);
    } else {
      this.set("content-disposition", "attachment");
    }
    return this;
  }
  inline(filename) {
    if (filename) {
      this.type(mimeForPath(filename));
      this.set("content-disposition", `inline; filename="${String(filename).replace(/"/g, "")}"`);
    } else {
      this.set("content-disposition", "inline");
    }
    return this;
  }
  end(body) {
    if (body !== undefined) return this.send(body);
    if (!this.has("content-length")) this.set("content-length", String(this.body.length));
    this.finished = true;
    return this;
  }
  textBody() {
    return toText(this.body);
  }
  jsonBody() {
    const text = this.textBody().trim();
    return text ? JSON.parse(text) : null;
  }
  clone() {
    const copy = new Response({ status: this.statusCode });
    copy.headers = { ...this.headers };
    copy._setCookie = [...this._setCookie];
    if (this._setCookie.length) copy.headers["set-cookie"] = [...this._setCookie];
    copy.body = new Uint8Array(this.body);
    copy.finished = this.finished;
    copy.locals = { ...this.locals };
    return copy;
  }
  toJSON() {
    return {
      status: this.statusCode,
      statusMessage: this.statusMessage,
      headers: this.headers,
      body: this.textBody(),
    };
  }
}
export function createResponse(options = {}) {
  return options instanceof Response ? options : new Response(options);
}
export function isRedirectStatus(status) {
  return [301, 302, 303, 307, 308].includes(Number(status));
}
export function isSuccessStatus(status) {
  return Number(status) >= 200 && Number(status) < 300;
}
export function isErrorStatus(status) {
  return Number(status) >= 400;
}
