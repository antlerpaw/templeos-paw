import { buildMultipartBody } from "./body.mjs";
import { CookieJar } from "./cookies.mjs";
import { base64Encode } from "./crypto.mjs";
import { stringifyQuery, toBytes, toText } from "./utils.mjs";
export class TestResponse {
  constructor(response, requestInfo = {}) {
    this.response = response;
    this.status = response.statusCode;
    this.statusCode = response.statusCode;
    this.headers = response.headers;
    this.body = response.body;
    this.request = requestInfo;
  }
  get ok() {
    return this.status >= 200 && this.status < 300;
  }
  get text() {
    return toText(this.body);
  }
  json() {
    const text = this.text.trim();
    return text ? JSON.parse(text) : null;
  }
  header(name) {
    return this.headers[String(name).toLowerCase()];
  }
  get cookies() {
    const value = this.headers["set-cookie"];
    return Array.isArray(value) ? value : value ? [value] : [];
  }
  expectStatus(expected) {
    if (this.status !== expected) {
      throw new Error(`Expected status ${expected}, got ${this.status}: ${this.text}`);
    }
    return this;
  }
  expectHeader(name, expected) {
    const actual = this.header(name);
    if (expected instanceof RegExp) {
      if (!expected.test(String(actual || ""))) throw new Error(`Expected header ${name} to match ${expected}, got ${actual}`);
    } else if (String(actual) !== String(expected)) {
      throw new Error(`Expected header ${name} to be ${expected}, got ${actual}`);
    }
    return this;
  }
  expectJson(expected) {
    const actual = this.json();
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new Error(`Expected JSON ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
    return this;
  }
  expectBodyIncludes(text) {
    if (!this.text.includes(text)) throw new Error(`Expected body to include ${text}, got ${this.text}`);
    return this;
  }
}
export class TestClient {
  constructor(app, options = {}) {
    this.app = app;
    this.baseUrl = options.baseUrl || "";
    this.defaultHeaders = { ...(options.headers || {}) };
    this.jar = options.jar || new CookieJar();
    this.followRedirects = options.followRedirects ?? false;
    this.maxRedirects = options.maxRedirects ?? 5;
    this.history = [];
  }
  setHeader(name, value) {
    this.defaultHeaders[String(name).toLowerCase()] = value;
    return this;
  }
  bearer(token) {
    return this.setHeader("authorization", `Bearer ${token}`);
  }
  basic(username, password) {
    return this.setHeader("authorization", `Basic ${base64Encode(`${username}:${password}`)}`);
  }
  cookie(name, value) {
    this.jar.set(name, value);
    return this;
  }
  clearCookies() {
    this.jar.clear();
    return this;
  }
  buildRequest(options) {
    const method = String(options.method || "GET").toUpperCase();
    let url = String(options.url || options.path || "/");
    if (this.baseUrl && !/^https?:\/\//i.test(url)) {
      url = `${this.baseUrl.replace(/\/$/, "")}/${url.replace(/^\//, "")}`;
    }
    if (options.query && Object.keys(options.query).length) {
      const separator = url.includes("?") ? "&" : "?";
      url += separator + stringifyQuery(options.query);
    }
    const headers = { ...this.defaultHeaders };
    for (const [name, value] of Object.entries(options.headers || {})) {
      headers[String(name).toLowerCase()] = value;
    }
    let body = options.body;
    if (options.json !== undefined) {
      body = JSON.stringify(options.json);
      if (!headers["content-type"]) headers["content-type"] = "application/json";
    } else if (options.form !== undefined) {
      body = stringifyQuery(options.form);
      if (!headers["content-type"]) headers["content-type"] = "application/x-www-form-urlencoded";
    } else if (options.multipart !== undefined) {
      const built = buildMultipartBody(options.multipart.fields || {}, options.multipart.files || {}, options.multipart.boundary);
      body = built.body;
      headers["content-type"] = built.contentType;
    } else if (body !== undefined && typeof body === "object" && !(body instanceof Uint8Array)) {
      body = JSON.stringify(body);
      if (!headers["content-type"]) headers["content-type"] = "application/json";
    }
    const cookieHeader = this.jar.header();
    if (cookieHeader && !headers.cookie) headers.cookie = cookieHeader;
    if (options.cookies) {
      const extra = Object.entries(options.cookies)
        .map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`)
        .join("; ");
      headers.cookie = headers.cookie ? `${headers.cookie}; ${extra}` : extra;
    }
    if (body !== undefined && body !== null && !headers["content-length"]) {
      headers["content-length"] = String(toBytes(body).length);
    }
    return {
      method,
      url,
      headers,
      body: body === undefined || body === null ? new Uint8Array(0) : toBytes(body),
      remoteAddress: options.remoteAddress || "127.0.0.1",
    };
  }
  async request(options = {}) {
    const follow = options.followRedirects ?? this.followRedirects;
    let current = { ...options };
    let redirects = 0;
    while (true) {
      const requestInfo = this.buildRequest(current);
      const response = await this.app.handle(requestInfo);
      const wrapped = new TestResponse(response, requestInfo);
      this.history.push({ request: requestInfo, response: wrapped });
      this.jar.absorbSetCookie(wrapped.cookies);
      const location = wrapped.header("location");
      const isRedirect = [301, 302, 303, 307, 308].includes(wrapped.status) && location;
      if (!follow || !isRedirect || redirects >= this.maxRedirects) return wrapped;
      redirects++;
      const nextMethod = wrapped.status === 303 || ((wrapped.status === 301 || wrapped.status === 302) && requestInfo.method === "POST")
        ? "GET"
        : requestInfo.method;
      current = {
        method: nextMethod,
        url: location,
        headers: current.headers,
        followRedirects: follow,
      };
      if (nextMethod === "GET") {
        delete current.body;
        delete current.json;
        delete current.form;
      }
    }
  }
  get(url, options = {}) {
    return this.request({ ...options, method: "GET", url });
  }
  head(url, options = {}) {
    return this.request({ ...options, method: "HEAD", url });
  }
  post(url, options = {}) {
    return this.request({ ...options, method: "POST", url });
  }
  put(url, options = {}) {
    return this.request({ ...options, method: "PUT", url });
  }
  patch(url, options = {}) {
    return this.request({ ...options, method: "PATCH", url });
  }
  delete(url, options = {}) {
    return this.request({ ...options, method: "DELETE", url });
  }
  options(url, options = {}) {
    return this.request({ ...options, method: "OPTIONS", url });
  }
  async websocket(url, options = {}) {
    const headers = {
      upgrade: "websocket",
      connection: "Upgrade",
      "sec-websocket-key": options.key || "dGhlIHNhbXBsZSBub25jZQ==",
      "sec-websocket-version": "13",
      ...(options.headers || {}),
    };
    if (options.protocols) headers["sec-websocket-protocol"] = options.protocols.join(", ");
    return this.request({ method: "GET", url, headers });
  }
}
export function createTestClient(app, options = {}) {
  return new TestClient(app, options);
}
export async function inject(app, options = {}) {
  const client = new TestClient(app);
  return client.request(options);
}
