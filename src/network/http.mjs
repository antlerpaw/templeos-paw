import { bytesToString, concatBytes, toBytes } from "./bytes.mjs";

export const HTTP_STATUS_TEXT = Object.freeze({
  100: "Continue",
  101: "Switching Protocols",
  200: "OK",
  201: "Created",
  202: "Accepted",
  204: "No Content",
  301: "Moved Permanently",
  302: "Found",
  304: "Not Modified",
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  408: "Request Timeout",
  409: "Conflict",
  413: "Payload Too Large",
  418: "I'm a teapot",
  426: "Upgrade Required",
  500: "Internal Server Error",
  501: "Not Implemented",
  502: "Bad Gateway",
  503: "Service Unavailable",
});

export function statusText(status) {
  return HTTP_STATUS_TEXT[status] ?? "Unknown";
}

export class HttpHeaders {
  constructor(entries = []) {
    this.map = new Map();
    for (const [name, value] of entries) {
      this.append(name, value);
    }
  }

  normalize(name) {
    return String(name).trim().toLowerCase();
  }

  set(name, value) {
    this.map.set(this.normalize(name), [String(value)]);
    return this;
  }

  append(name, value) {
    const key = this.normalize(name);
    if (!this.map.has(key)) {
      this.map.set(key, []);
    }
    this.map.get(key).push(String(value));
    return this;
  }

  get(name) {
    const values = this.map.get(this.normalize(name));
    return values ? values.join(", ") : null;
  }

  getAll(name) {
    return [...(this.map.get(this.normalize(name)) ?? [])];
  }

  has(name) {
    return this.map.has(this.normalize(name));
  }

  delete(name) {
    return this.map.delete(this.normalize(name));
  }

  entries() {
    const out = [];
    for (const [name, values] of this.map.entries()) {
      for (const value of values) {
        out.push([name, value]);
      }
    }
    return out;
  }

  toObject() {
    const object = {};
    for (const [name, value] of this.entries()) {
      object[name] = value;
    }
    return object;
  }

  serialize() {
    let text = "";
    for (const [name, value] of this.entries()) {
      const pretty = name
        .split("-")
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join("-");
      text += `${pretty}: ${value}\r\n`;
    }
    return text;
  }

  static parse(lines) {
    const headers = new HttpHeaders();
    for (const line of lines) {
      const colon = line.indexOf(":");
      if (colon <= 0) {
        throw new Error(`malformed HTTP header: ${line}`);
      }
      const name = line.slice(0, colon).trim();
      const value = line.slice(colon + 1).trim();
      headers.append(name, value);
    }
    return headers;
  }
}

export function parseUrl(url) {
  const text = String(url);
  const match = text.match(/^(?:([a-z][a-z0-9+.-]*):\/\/([^/?#]*))?([^?#]*)(\?[^#]*)?(#.*)?$/i);
  if (!match) {
    throw new Error(`invalid URL: ${url}`);
  }
  const scheme = match[1] ? match[1].toLowerCase() : null;
  const authority = match[2] ?? null;
  let host = null;
  let port = null;
  if (authority) {
    const portMatch = authority.match(/^(.*):([0-9]+)$/);
    if (portMatch && !authority.startsWith("[")) {
      host = portMatch[1];
      port = Number(portMatch[2]);
    } else if (authority.startsWith("[")) {
      const close = authority.indexOf("]");
      host = authority.slice(1, close);
      if (authority[close + 1] === ":") {
        port = Number(authority.slice(close + 2));
      }
    } else {
      host = authority;
    }
  }
  const path = match[3] === "" ? "/" : match[3];
  const queryString = match[4] ? match[4].slice(1) : "";
  const query = new Map();
  if (queryString) {
    for (const pair of queryString.split("&")) {
      const eq = pair.indexOf("=");
      if (eq < 0) {
        query.set(decodeURIComponent(pair), "");
      } else {
        query.set(
          decodeURIComponent(pair.slice(0, eq)),
          decodeURIComponent(pair.slice(eq + 1).replace(/\+/g, " ")),
        );
      }
    }
  }
  return {
    scheme,
    host,
    port,
    path: decodeURI(path),
    rawPath: path,
    queryString,
    query,
    fragment: match[5] ? match[5].slice(1) : null,
    pathname: decodeURI(path),
  };
}

export function encodeChunked(body, chunkSize = 8192) {
  const data = toBytes(body);
  const parts = [];
  let offset = 0;
  while (offset < data.length) {
    const chunk = data.subarray(offset, offset + chunkSize);
    parts.push(toBytes(`${chunk.length.toString(16)}\r\n`));
    parts.push(chunk);
    parts.push(toBytes("\r\n"));
    offset += chunk.length;
  }
  parts.push(toBytes("0\r\n\r\n"));
  return concatBytes(parts);
}

export function serializeHttpRequest({ method = "GET", path = "/", version = "HTTP/1.1", headers = new HttpHeaders(), body = new Uint8Array(0), chunked = false }) {
  const data = toBytes(body);
  const finalHeaders = new HttpHeaders(headers.entries());
  if (chunked) {
    finalHeaders.set("transfer-encoding", "chunked");
    finalHeaders.delete("content-length");
  } else if (data.length > 0 || ["POST", "PUT", "PATCH"].includes(method.toUpperCase())) {
    finalHeaders.set("content-length", String(data.length));
  }
  const head = `${method.toUpperCase()} ${path} ${version}\r\n${finalHeaders.serialize()}\r\n`;
  const bodyBytes = chunked ? encodeChunked(data) : data;
  return concatBytes([toBytes(head), bodyBytes]);
}

export function serializeHttpResponse({ status = 200, version = "HTTP/1.1", headers = new HttpHeaders(), body = new Uint8Array(0), chunked = false }) {
  const data = toBytes(body);
  const finalHeaders = new HttpHeaders(headers.entries());
  if (chunked) {
    finalHeaders.set("transfer-encoding", "chunked");
    finalHeaders.delete("content-length");
  } else if (status !== 204 && status !== 304) {
    finalHeaders.set("content-length", String(data.length));
  }
  const head = `${version} ${status} ${statusText(status)}\r\n${finalHeaders.serialize()}\r\n`;
  const bodyBytes = chunked ? encodeChunked(data) : data;
  return concatBytes([toBytes(head), bodyBytes]);
}

export class HttpParser {
  constructor(kind = "request") {
    this.kind = kind;
    this.buffer = new Uint8Array(0);
    this.state = "headers";
    this.current = null;
    this.chunkRemaining = null;
    this.chunkState = "size";
    this.messages = [];
  }

  feed(data) {
    this.buffer = concatBytes([this.buffer, toBytes(data)]);
    const completed = [];
    while (true) {
      const message = this.tryParseOne();
      if (!message) break;
      completed.push(message);
      this.messages.push(message);
    }
    return completed;
  }

  findHeaderEnd() {
    const needle = [13, 10, 13, 10];
    outer: for (let i = 0; i + 3 < this.buffer.length; i += 1) {
      for (let j = 0; j < 4; j += 1) {
        if (this.buffer[i + j] !== needle[j]) continue outer;
      }
      return i;
    }
    return -1;
  }

  tryParseOne() {
    if (this.state === "headers") {
      const headerEnd = this.findHeaderEnd();
      if (headerEnd < 0) {
        if (this.buffer.length > 65536) {
          throw new Error("HTTP headers too large");
        }
        return null;
      }
      const headerText = bytesToString(this.buffer.subarray(0, headerEnd));
      const lines = headerText.split("\r\n");
      const startLine = lines[0];
      const headers = HttpHeaders.parse(lines.slice(1).filter((line) => line.length > 0));
      this.buffer = this.buffer.slice(headerEnd + 4);
      this.current = this.parseStartLine(startLine, headers);
      const transferEncoding = (headers.get("transfer-encoding") ?? "").toLowerCase();
      if (transferEncoding.includes("chunked")) {
        this.state = "chunked";
        this.chunkState = "size";
        this.current.bodyParts = [];
      } else {
        const contentLength = headers.get("content-length");
        const expected = contentLength === null ? 0 : Number(contentLength);
        if (!Number.isInteger(expected) || expected < 0) {
          throw new Error("invalid content-length");
        }
        this.current.expectedBodyLength = expected;
        this.state = "body";
      }
    }
    if (this.state === "body") {
      const expected = this.current.expectedBodyLength;
      if (this.buffer.length < expected) {
        return null;
      }
      this.current.body = this.buffer.slice(0, expected);
      this.buffer = this.buffer.slice(expected);
      return this.finishMessage();
    }
    if (this.state === "chunked") {
      return this.parseChunked();
    }
    return null;
  }

  parseStartLine(startLine, headers) {
    if (this.kind === "request") {
      const parts = startLine.split(" ");
      if (parts.length !== 3) {
        throw new Error(`malformed HTTP request line: ${startLine}`);
      }
      const [method, path, version] = parts;
      const url = parseUrl(path);
      return {
        kind: "request",
        method: method.toUpperCase(),
        path,
        url,
        version,
        headers,
        body: new Uint8Array(0),
      };
    }
    const match = startLine.match(/^(HTTP\/[0-9.]+)\s+([0-9]{3})\s*(.*)$/);
    if (!match) {
      throw new Error(`malformed HTTP status line: ${startLine}`);
    }
    return {
      kind: "response",
      version: match[1],
      status: Number(match[2]),
      statusText: match[3],
      headers,
      body: new Uint8Array(0),
    };
  }

  parseChunked() {
    while (true) {
      if (this.chunkState === "size") {
        const lineEnd = this.findCrlf();
        if (lineEnd < 0) return null;
        const line = bytesToString(this.buffer.subarray(0, lineEnd));
        this.buffer = this.buffer.slice(lineEnd + 2);
        const sizeText = line.split(";")[0].trim();
        const size = Number.parseInt(sizeText, 16);
        if (Number.isNaN(size) || size < 0) {
          throw new Error(`invalid chunk size: ${line}`);
        }
        if (size === 0) {
          this.chunkState = "trailers";
        } else {
          this.chunkRemaining = size;
          this.chunkState = "data";
        }
      } else if (this.chunkState === "data") {
        if (this.buffer.length < this.chunkRemaining + 2) {
          return null;
        }
        this.current.bodyParts.push(this.buffer.slice(0, this.chunkRemaining));
        const crlf = this.buffer.subarray(this.chunkRemaining, this.chunkRemaining + 2);
        if (crlf[0] !== 13 || crlf[1] !== 10) {
          throw new Error("chunk not terminated by CRLF");
        }
        this.buffer = this.buffer.slice(this.chunkRemaining + 2);
        this.chunkState = "size";
      } else if (this.chunkState === "trailers") {
        const lineEnd = this.findCrlf();
        if (lineEnd < 0) return null;
        const line = bytesToString(this.buffer.subarray(0, lineEnd));
        this.buffer = this.buffer.slice(lineEnd + 2);
        if (line.length === 0) {
          this.current.body = concatBytes(this.current.bodyParts);
          delete this.current.bodyParts;
          return this.finishMessage();
        }
        const colon = line.indexOf(":");
        if (colon > 0) {
          this.current.headers.append(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
        }
      }
    }
  }

  findCrlf() {
    for (let i = 0; i + 1 < this.buffer.length; i += 1) {
      if (this.buffer[i] === 13 && this.buffer[i + 1] === 10) {
        return i;
      }
    }
    return -1;
  }

  finishMessage() {
    const message = this.current;
    delete message.expectedBodyLength;
    message.bodyText = bytesToString(message.body);
    const connection = (message.headers.get("connection") ?? "").toLowerCase();
    message.keepAlive =
      message.version === "HTTP/1.1" ? connection !== "close" : connection === "keep-alive";
    this.current = null;
    this.state = "headers";
    return message;
  }

  bufferedBytes() {
    return this.buffer.length;
  }
}

export function parseHttpRequest(data) {
  const parser = new HttpParser("request");
  const messages = parser.feed(data);
  if (messages.length === 0) {
    throw new Error("incomplete HTTP request");
  }
  return messages[0];
}

export function parseHttpResponse(data) {
  const parser = new HttpParser("response");
  const messages = parser.feed(data);
  if (messages.length === 0) {
    throw new Error("incomplete HTTP response");
  }
  return messages[0];
}

export class HttpRouter {
  constructor() {
    this.routes = [];
    this.middlewares = [];
  }

  use(middleware) {
    this.middlewares.push(middleware);
    return this;
  }

  add(method, pattern, handler) {
    const segments = pattern.split("/").filter((part) => part.length > 0);
    this.routes.push({ method: method.toUpperCase(), pattern, segments, handler });
    return this;
  }

  get(pattern, handler) {
    return this.add("GET", pattern, handler);
  }

  post(pattern, handler) {
    return this.add("POST", pattern, handler);
  }

  put(pattern, handler) {
    return this.add("PUT", pattern, handler);
  }

  delete(pattern, handler) {
    return this.add("DELETE", pattern, handler);
  }

  patch(pattern, handler) {
    return this.add("PATCH", pattern, handler);
  }

  match(method, path) {
    const pathSegments = path.split("/").filter((part) => part.length > 0);
    let pathMatchedMethods = [];
    for (const route of this.routes) {
      const params = this.matchSegments(route.segments, pathSegments);
      if (params === null) continue;
      if (route.method === method.toUpperCase() || route.method === "ALL") {
        return { handler: route.handler, params, route };
      }
      pathMatchedMethods.push(route.method);
    }
    if (pathMatchedMethods.length > 0) {
      return { handler: null, params: {}, allowedMethods: pathMatchedMethods };
    }
    return null;
  }

  matchSegments(patternSegments, pathSegments) {
    if (patternSegments.length === 1 && patternSegments[0] === "*") {
      return { wildcard: pathSegments.join("/") };
    }
    if (patternSegments.length !== pathSegments.length) {
      const last = patternSegments[patternSegments.length - 1];
      if (last !== "*") {
        return null;
      }
    }
    const params = {};
    for (let i = 0; i < patternSegments.length; i += 1) {
      const pattern = patternSegments[i];
      if (pattern === "*") {
        params.wildcard = pathSegments.slice(i).join("/");
        return params;
      }
      const actual = pathSegments[i];
      if (actual === undefined) return null;
      if (pattern.startsWith(":")) {
        params[pattern.slice(1)] = decodeURIComponent(actual);
      } else if (pattern !== actual) {
        return null;
      }
    }
    return params;
  }
}

export class HttpResponseBuilder {
  constructor(sendRaw, request) {
    this.sendRaw = sendRaw;
    this.request = request;
    this.statusCode = 200;
    this.headers = new HttpHeaders();
    this.sent = false;
    this.headers.set("server", "TempleOS-paw/1.0");
  }

  status(code) {
    this.statusCode = code;
    return this;
  }

  header(name, value) {
    this.headers.set(name, value);
    return this;
  }

  type(contentType) {
    this.headers.set("content-type", contentType);
    return this;
  }

  send(body = "", options = {}) {
    if (this.sent) {
      throw new Error("HTTP response already sent");
    }
    this.sent = true;
    const data = toBytes(body);
    if (!this.headers.has("content-type")) {
      this.headers.set("content-type", "text/plain; charset=utf-8");
    }
    if (this.request && !this.request.keepAlive) {
      this.headers.set("connection", "close");
    }
    const raw = serializeHttpResponse({
      status: this.statusCode,
      headers: this.headers,
      body: data,
      chunked: options.chunked ?? false,
    });
    this.sendRaw(raw);
    return this;
  }

  json(value, options = {}) {
    this.headers.set("content-type", "application/json");
    return this.send(JSON.stringify(value), options);
  }

  html(markup, options = {}) {
    this.headers.set("content-type", "text/html; charset=utf-8");
    return this.send(markup, options);
  }

  redirect(location, status = 302) {
    this.statusCode = status;
    this.headers.set("location", location);
    return this.send("");
  }

  notFound(message = "not found") {
    this.statusCode = 404;
    return this.send(message);
  }
}

export class HttpServerConnection {
  constructor(tcpEndpoint, router, options = {}) {
    this.tcp = tcpEndpoint;
    this.router = router;
    this.parser = new HttpParser("request");
    this.requestsHandled = 0;
    this.closed = false;
    this.onUpgrade = options.onUpgrade ?? null;
    this.upgraded = false;
    this.tcp.onData = (data) => this.handleData(data);
    const previousOnClose = this.tcp.onClose;
    this.tcp.onClose = (conn) => {
      if (previousOnClose) previousOnClose(conn);
      if (!this.upgraded && this.requestsHandled > 0) {
        this.tcp.close();
      }
    };
  }

  handleData(data) {
    if (this.upgraded) {
      if (this.onUpgradeData) this.onUpgradeData(data);
      return;
    }
    let messages;
    try {
      messages = this.parser.feed(data);
    } catch (error) {
      const response = new HttpResponseBuilder((raw) => this.tcp.write(raw), null);
      response.status(400).send(`bad request: ${error.message}`);
      this.tcp.close();
      return;
    }
    for (const request of messages) {
      this.handleRequest(request);
      if (this.upgraded) break;
    }
  }

  handleRequest(request) {
    this.requestsHandled += 1;
    const upgrade = (request.headers.get("upgrade") ?? "").toLowerCase();
    if (upgrade && this.onUpgrade) {
      const handled = this.onUpgrade(request, this.tcp, this);
      if (handled) {
        this.upgraded = true;
        return;
      }
    }
    const matched = this.router.match(request.method, request.url.pathname);
    const response = new HttpResponseBuilder((raw) => this.tcp.write(raw), request);
    const enrichedRequest = {
      ...request,
      params: matched?.params ?? {},
      query: request.url.query,
      header: (name) => request.headers.get(name),
      json: () => JSON.parse(request.bodyText),
    };
    try {
      for (const middleware of this.router.middlewares) {
        let continued = false;
        middleware(enrichedRequest, response, () => {
          continued = true;
        });
        if (!continued || response.sent) {
          return;
        }
      }
      if (!matched || !matched.handler) {
        if (matched?.allowedMethods) {
          response.header("allow", matched.allowedMethods.join(", "));
          response.status(405).send("method not allowed");
        } else {
          response.status(404).send("not found");
        }
      } else {
        matched.handler(enrichedRequest, response);
        if (!response.sent) {
          response.status(204).send("");
        }
      }
    } catch (error) {
      if (!response.sent) {
        response.status(500).send(`internal error: ${error.message}`);
      }
    }
    if (!request.keepAlive) {
      this.tcp.close();
    }
  }
}

export class HttpClientConnection {
  constructor(tcpEndpoint) {
    this.tcp = tcpEndpoint;
    this.parser = new HttpParser("response");
    this.pending = [];
    this.tcp.onData = (data) => {
      const messages = this.parser.feed(data);
      for (const message of messages) {
        const waiter = this.pending.shift();
        if (waiter) {
          waiter(null, message);
        }
      }
    };
  }

  request(options, callback) {
    const headers = new HttpHeaders();
    headers.set("host", options.host ?? "localhost");
    headers.set("user-agent", "TempleOS-paw/1.0");
    if (options.keepAlive === false) {
      headers.set("connection", "close");
    }
    if (options.headers) {
      for (const [name, value] of Object.entries(options.headers)) {
        headers.set(name, value);
      }
    }
    const raw = serializeHttpRequest({
      method: options.method ?? "GET",
      path: options.path ?? "/",
      headers,
      body: options.body ?? new Uint8Array(0),
      chunked: options.chunked ?? false,
    });
    this.pending.push(callback);
    this.tcp.write(raw);
    return this;
  }

  get(path, callback, options = {}) {
    return this.request({ ...options, method: "GET", path }, callback);
  }

  post(path, body, callback, options = {}) {
    return this.request({ ...options, method: "POST", path, body }, callback);
  }
}
