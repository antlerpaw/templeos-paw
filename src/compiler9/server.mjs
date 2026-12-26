// PawPHP server-lite: simulated HTTP request/response, routing, sessions.
import { Interpreter, PhpThrow } from "./interpreter.mjs";
import { PhpArray, PhpObject, PhpClosure, deref, cloneValue, jsToPhp, phpToJs, toPhpString } from "./values.mjs";
import { parseQueryString } from "./stdlib.mjs";
export class PawRequest {
  constructor(options = {}) {
    this.method = (options.method || "GET").toUpperCase();
    this.url = options.url || "/";
    this.headers = normalizeHeaders(options.headers || {});
    this.body = options.body || "";
    this.cookies = options.cookies || parseCookieHeader(this.headers.cookie || "");
    this.remoteAddr = options.remoteAddr || "127.0.0.1";
    this.serverName = options.serverName || "localhost";
    this.serverPort = options.serverPort || 8080;
    const parsed = new URL(this.url, `http://${this.serverName}:${this.serverPort}`);
    this.path = parsed.pathname;
    this.queryString = parsed.search.startsWith("?") ? parsed.search.slice(1) : parsed.search;
    this.query = Object.fromEntries(parsed.searchParams.entries());
  }
  header(name) {
    return this.headers[name.toLowerCase()] || null;
  }
  isJson() {
    const type = this.header("content-type") || "";
    return type.includes("application/json");
  }
  isForm() {
    const type = this.header("content-type") || "";
    return type.includes("application/x-www-form-urlencoded");
  }
  isMultipart() {
    const type = this.header("content-type") || "";
    return type.includes("multipart/form-data");
  }
}
export class PawResponse {
  constructor() {
    this.status = 200;
    this.headers = new Map();
    this.cookies = [];
    this.body = "";
  }
  setHeader(name, value) {
    this.headers.set(name.toLowerCase(), { name, value: String(value) });
    return this;
  }
  getHeader(name) {
    const entry = this.headers.get(name.toLowerCase());
    return entry ? entry.value : null;
  }
  addHeaderLine(line) {
    const text = String(line);
    const statusMatch = /^HTTP\/[\d.]+\s+(\d+)/.exec(text);
    if (statusMatch) {
      this.status = parseInt(statusMatch[1], 10);
      return this;
    }
    const idx = text.indexOf(":");
    if (idx < 0) return this;
    const name = text.slice(0, idx).trim();
    const value = text.slice(idx + 1).trim();
    if (name.toLowerCase() === "set-cookie") {
      this.cookies.push(value);
      return this;
    }
    this.setHeader(name, value);
    if (name.toLowerCase() === "location" && this.status === 200) {
      this.status = 302;
    }
    return this;
  }
  setCookie(name, value, options = {}) {
    const parts = [`${name}=${encodeURIComponent(value)}`];
    if (options.expires) {
      parts.push(`expires=${new Date(options.expires * 1000).toUTCString()}`);
    }
    if (options.maxAge !== undefined) parts.push(`Max-Age=${options.maxAge}`);
    parts.push(`path=${options.path || "/"}`);
    if (options.domain) parts.push(`domain=${options.domain}`);
    if (options.secure) parts.push("secure");
    if (options.httponly) parts.push("httponly");
    if (options.samesite) parts.push(`SameSite=${options.samesite}`);
    this.cookies.push(parts.join("; "));
    return this;
  }
  redirect(location, status = 302) {
    this.status = status;
    this.setHeader("Location", location);
    return this;
  }
  json(data, status = 200) {
    this.status = status;
    this.setHeader("Content-Type", "application/json");
    this.body = typeof data === "string" ? data : JSON.stringify(data);
    return this;
  }
  html(body, status = 200) {
    this.status = status;
    this.setHeader("Content-Type", "text/html; charset=UTF-8");
    this.body = String(body);
    return this;
  }
  text(body, status = 200) {
    this.status = status;
    this.setHeader("Content-Type", "text/plain; charset=UTF-8");
    this.body = String(body);
    return this;
  }
  headerLines() {
    const lines = [];
    for (const { name, value } of this.headers.values()) {
      lines.push(`${name}: ${value}`);
    }
    for (const cookie of this.cookies) {
      lines.push(`Set-Cookie: ${cookie}`);
    }
    return lines;
  }
  toPlainObject() {
    const headers = {};
    for (const { name, value } of this.headers.values()) {
      headers[name] = value;
    }
    return {
      status: this.status,
      headers,
      cookies: this.cookies.slice(),
      body: this.body,
    };
  }
}
export class SessionStore {
  constructor() {
    this.sessions = new Map();
    this.counter = 0;
  }
  create() {
    this.counter += 1;
    const id = `paw${Date.now().toString(36)}${this.counter}${Math.floor(Math.random() * 1e9).toString(36)}`;
    this.sessions.set(id, new PhpArray());
    return id;
  }
  get(id) {
    return this.sessions.get(id) || null;
  }
  set(id, data) {
    this.sessions.set(id, data);
  }
  destroy(id) {
    this.sessions.delete(id);
  }
  has(id) {
    return this.sessions.has(id);
  }
}
export class RequestContext {
  constructor(server, request, response) {
    this.server = server;
    this.request = request;
    this.response = response;
    this.sessionId = null;
    this.sessionStarted = false;
    this.interp = null;
    this.outputBuffer = "";
  }
  get status() {
    return this.response.status;
  }
  set status(value) {
    this.response.status = value;
  }
  addHeader(line) {
    this.response.addHeaderLine(line);
  }
  setCookie(name, value, options) {
    this.response.setCookie(name, value, options || {});
  }
  startSession() {
    if (this.sessionStarted) return true;
    const cookieId = this.request.cookies[this.server.sessionCookieName];
    if (cookieId && this.server.sessions.has(cookieId)) {
      this.sessionId = cookieId;
    } else {
      this.sessionId = this.server.sessions.create();
      this.response.setCookie(this.server.sessionCookieName, this.sessionId, {
        httponly: true,
        path: "/",
      });
    }
    this.sessionStarted = true;
    if (this.interp) {
      this.interp.globalEnv.setVar("_SESSION", this.sessionData().clone());
    }
    return true;
  }
  sessionData() {
    if (!this.sessionId) return new PhpArray();
    let data = this.server.sessions.get(this.sessionId);
    if (!data) {
      data = new PhpArray();
      this.server.sessions.set(this.sessionId, data);
    }
    return data;
  }
  destroySession() {
    if (this.sessionId) this.server.sessions.destroy(this.sessionId);
    this.sessionId = null;
    this.sessionStarted = false;
    this.interp = null;
  }
  persistSession(interp) {
    if (!this.sessionStarted || !this.sessionId) return;
    const session = interp.globalEnv.getVar("_SESSION");
    if (session instanceof PhpArray) {
      this.server.sessions.set(this.sessionId, session.clone());
    }
  }
}
export class PawServer {
  constructor(options = {}) {
    this.routes = [];
    this.middlewares = [];
    this.sessions = options.sessions || new SessionStore();
    this.sessionCookieName = options.sessionCookieName || "PHPSESSID";
    this.documentRoot = options.documentRoot || "/var/www/html";
    this.errorHandler = options.errorHandler || null;
    this.notFoundHandler = options.notFoundHandler || null;
    this.interpreterOptions = options.interpreterOptions || {};
  }
  route(method, pattern, handler) {
    this.routes.push({
      method: method.toUpperCase(),
      pattern,
      handler,
      regex: compileRoutePattern(pattern),
      params: extractRouteParams(pattern),
    });
    return this;
  }
  get(pattern, handler) {
    return this.route("GET", pattern, handler);
  }
  post(pattern, handler) {
    return this.route("POST", pattern, handler);
  }
  put(pattern, handler) {
    return this.route("PUT", pattern, handler);
  }
  delete(pattern, handler) {
    return this.route("DELETE", pattern, handler);
  }
  patch(pattern, handler) {
    return this.route("PATCH", pattern, handler);
  }
  any(pattern, handler) {
    return this.route("*", pattern, handler);
  }
  use(middleware) {
    this.middlewares.push(middleware);
    return this;
  }
  matchRoute(request) {
    for (const route of this.routes) {
      if (route.method !== "*" && route.method !== request.method) continue;
      const match = route.regex.exec(request.path);
      if (!match) continue;
      const params = {};
      route.params.forEach((name, idx) => {
        params[name] = decodeURIComponent(match[idx + 1]);
      });
      return { route, params };
    }
    return null;
  }
  handle(options = {}) {
    const request = options instanceof PawRequest ? options : new PawRequest(options);
    const response = new PawResponse();
    const context = new RequestContext(this, request, response);
    const interp = new Interpreter(this.interpreterOptions);
    interp.requestContext = context;
    this.populateSuperglobals(interp, request, context);
    const matched = this.matchRoute(request);
    try {
      for (const middleware of this.middlewares) {
        const result = this.runHandler(middleware, interp, request, response, {});
        if (result === false) {
          return this.finish(interp, context, response);
        }
      }
      if (matched) {
        const paramsArray = new PhpArray();
        for (const [k, v] of Object.entries(matched.params)) {
          paramsArray.set(k, v);
        }
        interp.globalEnv.setVar("_ROUTE_PARAMS", paramsArray);
        this.runHandler(matched.route.handler, interp, request, response, matched.params);
      } else if (this.notFoundHandler) {
        response.status = 404;
        this.runHandler(this.notFoundHandler, interp, request, response, {});
      } else {
        response.status = 404;
        if (!response.getHeader("Content-Type")) {
          response.setHeader("Content-Type", "text/html; charset=UTF-8");
        }
        interp.emit("<h1>404 Not Found</h1>");
      }
    } catch (err) {
      this.handleError(err, interp, response);
    }
    return this.finish(interp, context, response);
  }
  finish(interp, context, response) {
    context.persistSession(interp);
    response.body = interp.output + response.body;
    if (!response.getHeader("Content-Type")) {
      response.setHeader("Content-Type", "text/html; charset=UTF-8");
    }
    response.setHeader("X-Powered-By", "PawPHP/8.3");
    return response;
  }
  handleError(err, interp, response) {
    if (err instanceof PhpThrow) {
      const obj = err.object;
      if (obj.className === "__PawExit") {
        const message = obj.getProp("message");
        if (message) interp.emit(String(message));
        return;
      }
      response.status = 500;
      if (this.errorHandler) {
        try {
          this.errorHandler(err, response);
          return;
        } catch {
          void 0;
        }
      }
      const message = obj.getProp("message") || "Internal Server Error";
      interp.emit(`<b>Fatal error</b>: Uncaught ${obj.className}: ${escapeForHtml(String(message))}`);
      return;
    }
    response.status = 500;
    interp.emit(`<b>Fatal error</b>: ${escapeForHtml(err.message || String(err))}`);
  }
  runHandler(handler, interp, request, response, params) {
    if (typeof handler === "string") {
      interp.run(handler);
      return true;
    }
    if (handler instanceof PhpClosure) {
      const paramsArray = new PhpArray();
      for (const [k, v] of Object.entries(params)) paramsArray.set(k, v);
      const gen = interp.callClosure(
        handler,
        { values: [paramsArray], refs: [null], named: new Map() },
        interp.globalEnv,
      );
      interp.drive(gen);
      return true;
    }
    if (typeof handler === "function") {
      const result = handler({
        request,
        response,
        params,
        interp,
        echo: (text) => interp.emit(String(text)),
        php: (source) => interp.run(source),
      });
      if (typeof result === "string") interp.emit(result);
      return result;
    }
    throw new Error("Unsupported route handler");
  }
  populateSuperglobals(interp, request, context) {
    const get = parseQueryString(request.queryString);
    let post = new PhpArray();
    const files = new PhpArray();
    if (request.method === "POST" || request.method === "PUT" || request.method === "PATCH") {
      if (request.isForm()) {
        post = parseQueryString(request.body);
      } else if (request.isMultipart()) {
        const parsed = parseMultipart(request);
        post = parsed.fields;
        for (const [k, v] of parsed.files.entries()) files.set(k, v);
      }
    }
    const cookie = new PhpArray();
    for (const [k, v] of Object.entries(request.cookies)) cookie.set(k, v);
    const server = new PhpArray();
    server.set("REQUEST_METHOD", request.method);
    server.set("REQUEST_URI", request.url);
    server.set("QUERY_STRING", request.queryString);
    server.set("SERVER_NAME", request.serverName);
    server.set("SERVER_PORT", String(request.serverPort));
    server.set("SERVER_PROTOCOL", "HTTP/1.1");
    server.set("REMOTE_ADDR", request.remoteAddr);
    server.set("DOCUMENT_ROOT", this.documentRoot);
    server.set("SCRIPT_NAME", request.path);
    server.set("PHP_SELF", request.path);
    server.set("REQUEST_TIME", Math.floor(Date.now() / 1000));
    server.set("REQUEST_TIME_FLOAT", Date.now() / 1000);
    server.set("GATEWAY_INTERFACE", "PawPHP-lite/1.0");
    server.set("SERVER_SOFTWARE", "PawPHP built-in server");
    for (const [name, value] of Object.entries(request.headers)) {
      const key = "HTTP_" + name.toUpperCase().replace(/-/g, "_");
      server.set(key, value);
    }
    if (request.header("content-type")) {
      server.set("CONTENT_TYPE", request.header("content-type"));
    }
    if (request.body) {
      server.set("CONTENT_LENGTH", String(request.body.length));
    }
    const requestArray = new PhpArray();
    for (const [k, v] of cookie.entries()) requestArray.set(k, v);
    for (const [k, v] of get.entries()) requestArray.set(k, v);
    for (const [k, v] of post.entries()) requestArray.set(k, v);
    const env = new PhpArray();
    interp.globalEnv.setVar("_GET", get);
    interp.globalEnv.setVar("_POST", post);
    interp.globalEnv.setVar("_FILES", files);
    interp.globalEnv.setVar("_COOKIE", cookie);
    interp.globalEnv.setVar("_SERVER", server);
    interp.globalEnv.setVar("_REQUEST", requestArray);
    interp.globalEnv.setVar("_ENV", env);
    interp.globalEnv.setVar("_SESSION", new PhpArray());
    interp.globalEnv.setVar("HTTP_RAW_POST_DATA", request.body || "");
    context.interp = interp;
    interp.registerNative("file_get_contents", (i, args) => {
      const path = toPhpString(args[0], i);
      if (path === "php://input") return request.body || "";
      if (i.fileProvider) {
        const content = i.fileProvider(path);
        return content === null || content === undefined ? false : String(content);
      }
      return false;
    });
    void context;
  }
}
export function compileRoutePattern(pattern) {
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const withParams = escaped.replace(/\\\{([A-Za-z_][A-Za-z0-9_]*)(?::[^}]+)?\\\}/g, "([^/]+)");
  return new RegExp(`^${withParams}/?$`);
}
export function extractRouteParams(pattern) {
  const params = [];
  const re = /\{([A-Za-z_][A-Za-z0-9_]*)(?::[^}]+)?\}/g;
  let match;
  while ((match = re.exec(pattern)) !== null) params.push(match[1]);
  return params;
}
export function normalizeHeaders(headers) {
  const out = {};
  for (const [name, value] of Object.entries(headers)) {
    out[name.toLowerCase()] = String(value);
  }
  return out;
}
export function parseCookieHeader(header) {
  const cookies = {};
  if (!header) return cookies;
  for (const part of String(header).split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      cookies[name] = value;
    }
  }
  return cookies;
}
export function parseMultipart(request) {
  const fields = new PhpArray();
  const files = new PhpArray();
  const contentType = request.header("content-type") || "";
  const boundaryMatch = /boundary=(.+)$/.exec(contentType);
  if (!boundaryMatch) return { fields, files };
  const boundary = boundaryMatch[1].trim().replace(/^"|"$/g, "");
  const parts = String(request.body).split(`--${boundary}`);
  for (const part of parts) {
    const trimmed = part.replace(/^\r\n/, "").replace(/\r\n$/, "");
    if (trimmed === "" || trimmed === "--") continue;
    const headerEnd = trimmed.indexOf("\r\n\r\n");
    const separatorLength = headerEnd >= 0 ? 4 : 2;
    const splitAt = headerEnd >= 0 ? headerEnd : trimmed.indexOf("\n\n");
    if (splitAt < 0) continue;
    const headerText = trimmed.slice(0, splitAt);
    const content = trimmed.slice(splitAt + separatorLength);
    const nameMatch = /name="([^"]+)"/.exec(headerText);
    if (!nameMatch) continue;
    const name = nameMatch[1];
    const filenameMatch = /filename="([^"]*)"/.exec(headerText);
    if (filenameMatch && filenameMatch[1] !== "") {
      const typeMatch = /Content-Type:\s*([^\r\n]+)/i.exec(headerText);
      const fileInfo = new PhpArray();
      fileInfo.set("name", filenameMatch[1]);
      fileInfo.set("type", typeMatch ? typeMatch[1].trim() : "application/octet-stream");
      fileInfo.set("tmp_name", `/tmp/pawphp_upload_${name}`);
      fileInfo.set("error", 0);
      fileInfo.set("size", content.length);
      fileInfo.set("__content", content);
      files.set(name, fileInfo);
    } else {
      fields.set(name, content);
    }
  }
  return { fields, files };
}
function escapeForHtml(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
export function runPhpRequest(source, requestOptions = {}, serverOptions = {}) {
  const server = new PawServer(serverOptions);
  server.any(requestOptions.path || "/*", source);
  const routes = server.routes;
  routes[0].regex = /^.*$/;
  routes[0].params = [];
  return server.handle(requestOptions);
}
export function createServer(options = {}) {
  return new PawServer(options);
}
export { jsToPhp, phpToJs, cloneValue, deref, PhpObject };
