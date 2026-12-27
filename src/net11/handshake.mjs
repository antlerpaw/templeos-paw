import { createHash, randomBytes } from "node:crypto";
import { CLOSE_CODE, ERROR_KIND, WS_GUID, WS_VERSION, WsError, handshakeError } from "./constants.mjs";
import { buildClientDeflateOffer, formatExtension, negotiatePermessageDeflate, parseExtensionList } from "./deflate.mjs";
import { OriginPolicy, assertNoHeaderInjection, assertSubprotocolList, isValidSubprotocol, sanitizeHeaderValue } from "./security.mjs";
export function computeAcceptKey(clientKey) {
  if (!clientKey || typeof clientKey !== "string") throw handshakeError("missing Sec-WebSocket-Key");
  return createHash("sha1").update(clientKey.trim() + WS_GUID).digest("base64");
}
export function generateClientKey() {
  return randomBytes(16).toString("base64");
}
export function validateClientKey(key) {
  if (typeof key !== "string" || key.trim() === "") return { valid: false, reason: "missing" };
  let decoded;
  try {
    decoded = Buffer.from(key.trim(), "base64");
  } catch {
    return { valid: false, reason: "not-base64" };
  }
  if (decoded.length !== 16) return { valid: false, reason: `decoded length ${decoded.length}, expected 16` };
  if (decoded.toString("base64") !== key.trim()) return { valid: false, reason: "non-canonical-base64" };
  return { valid: true, reason: "ok", bytes: decoded.length };
}
export function assertClientKey(key) {
  const result = validateClientKey(key);
  if (!result.valid) throw handshakeError(`invalid Sec-WebSocket-Key: ${result.reason}`);
  return key.trim();
}
export function parseHeaderBlock(text) {
  const raw = String(text ?? "");
  const separator = raw.indexOf("\r\n\r\n");
  const headerText = separator === -1 ? raw : raw.slice(0, separator);
  const rest = separator === -1 ? "" : raw.slice(separator + 4);
  const lines = headerText.split(/\r\n|\n/).filter((line) => line.length > 0);
  if (lines.length === 0) throw handshakeError("empty HTTP header block");
  const startLine = lines[0].trim();
  const headers = {};
  const rawHeaders = [];
  for (const line of lines.slice(1)) {
    if (/^[ \t]/.test(line)) throw handshakeError("obsolete folded header line is not accepted");
    const colon = line.indexOf(":");
    if (colon <= 0) throw handshakeError(`malformed header line: ${line}`);
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (!/^[!#$%&'*+\-.^_`|~0-9a-z]+$/.test(name)) throw handshakeError(`invalid header name: ${name}`);
    rawHeaders.push([name, value]);
    if (headers[name] === undefined) headers[name] = value;
    else headers[name] = `${headers[name]}, ${value}`;
  }
  return { startLine, headers, rawHeaders, rest };
}
export function getHeader(headers, name) {
  return headers[String(name).toLowerCase()] ?? null;
}
export function headerHasToken(headers, name, token) {
  const value = getHeader(headers, name);
  if (!value) return false;
  return value.split(",").map((part) => part.trim().toLowerCase()).includes(token.toLowerCase());
}
export function parseCommaList(value) {
  if (!value) return [];
  return String(value).split(",").map((part) => part.trim()).filter(Boolean);
}
export function parseSubprotocolsHeader(value) {
  return parseCommaList(value);
}
export function negotiateSubprotocol(clientProtocols, serverProtocols) {
  const client = assertSubprotocolList(clientProtocols ?? []);
  const server = assertSubprotocolList(serverProtocols ?? []);
  if (client.length === 0 || server.length === 0) return null;
  for (const protocol of server) {
    if (client.includes(protocol)) return protocol;
  }
  return null;
}
export function negotiateSubprotocolClientPreference(clientProtocols, serverProtocols) {
  const client = assertSubprotocolList(clientProtocols ?? []);
  const server = assertSubprotocolList(serverProtocols ?? []);
  for (const protocol of client) {
    if (server.includes(protocol)) return protocol;
  }
  return null;
}
export function buildClientHandshake(options = {}) {
  const host = assertNoHeaderInjection(options.host ?? "localhost", "host");
  const path = assertNoHeaderInjection(options.path ?? "/", "path");
  if (!path.startsWith("/")) throw handshakeError("handshake path must start with /");
  const key = options.key ?? generateClientKey();
  assertClientKey(key);
  const protocols = assertSubprotocolList(options.protocols ?? options.subprotocols ?? []);
  const lines = [];
  lines.push(`GET ${path} HTTP/1.1`);
  lines.push(`Host: ${sanitizeHeaderValue(host)}`);
  lines.push("Upgrade: websocket");
  lines.push("Connection: Upgrade");
  lines.push(`Sec-WebSocket-Key: ${key}`);
  lines.push(`Sec-WebSocket-Version: ${options.version ?? WS_VERSION}`);
  if (options.origin) lines.push(`Origin: ${sanitizeHeaderValue(assertNoHeaderInjection(options.origin, "origin"))}`);
  if (protocols.length > 0) lines.push(`Sec-WebSocket-Protocol: ${protocols.join(", ")}`);
  const extensions = [];
  if (options.deflate) extensions.push(buildClientDeflateOffer(options.deflateOptions ?? {}));
  for (const ext of options.extensions ?? []) extensions.push(sanitizeHeaderValue(ext));
  if (extensions.length > 0) lines.push(`Sec-WebSocket-Extensions: ${extensions.join(", ")}`);
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    assertNoHeaderInjection(name, "header name");
    assertNoHeaderInjection(value, `header ${name}`);
    lines.push(`${name}: ${sanitizeHeaderValue(value)}`);
  }
  const request = `${lines.join("\r\n")}\r\n\r\n`;
  return { request, key, host, path, protocols, extensions };
}
export function parseClientHandshake(text) {
  const { startLine, headers, rest } = parseHeaderBlock(text);
  const match = /^GET\s+(\S+)\s+HTTP\/(\d+)\.(\d+)$/.exec(startLine);
  if (!match) throw handshakeError(`invalid request line: ${startLine}`);
  const path = match[1];
  const httpVersion = `${match[2]}.${match[3]}`;
  let url;
  try {
    url = new URL(path, "http://websocket.invalid");
  } catch {
    throw handshakeError(`invalid request path: ${path}`);
  }
  return {
    method: "GET",
    path,
    pathname: url.pathname,
    query: Object.fromEntries(url.searchParams.entries()),
    httpVersion,
    headers,
    host: getHeader(headers, "host"),
    origin: getHeader(headers, "origin"),
    key: getHeader(headers, "sec-websocket-key"),
    version: getHeader(headers, "sec-websocket-version"),
    protocols: parseSubprotocolsHeader(getHeader(headers, "sec-websocket-protocol")),
    extensions: parseExtensionList(getHeader(headers, "sec-websocket-extensions") ?? ""),
    extensionsHeader: getHeader(headers, "sec-websocket-extensions"),
    rest,
  };
}
export function validateClientHandshake(parsed, options = {}) {
  const errors = [];
  if (parsed.method !== "GET") errors.push("method must be GET");
  const [major, minor] = String(parsed.httpVersion).split(".").map(Number);
  if (major < 1 || (major === 1 && minor < 1)) errors.push("HTTP version must be at least 1.1");
  if (!parsed.host) errors.push("missing Host header");
  if (!headerHasToken(parsed.headers, "upgrade", "websocket")) errors.push("Upgrade header must contain websocket");
  if (!headerHasToken(parsed.headers, "connection", "upgrade")) errors.push("Connection header must contain Upgrade");
  const keyCheck = validateClientKey(parsed.key);
  if (!keyCheck.valid) errors.push(`invalid Sec-WebSocket-Key: ${keyCheck.reason}`);
  if (String(parsed.version) !== String(WS_VERSION)) errors.push(`unsupported Sec-WebSocket-Version: ${parsed.version}`);
  const protocolCheck = (() => {
    try {
      assertSubprotocolList(parsed.protocols);
      return null;
    } catch (error) {
      return error.message;
    }
  })();
  if (protocolCheck) errors.push(protocolCheck);
  if (options.requireOrigin && !parsed.origin) errors.push("missing Origin header");
  if (options.originPolicy) {
    const policy = options.originPolicy instanceof OriginPolicy ? options.originPolicy : new OriginPolicy(options.originPolicy);
    const originResult = policy.check(parsed.origin, parsed.host);
    if (!originResult.allowed) errors.push(`origin rejected: ${originResult.reason}`);
  }
  if (options.allowedPaths && !options.allowedPaths.includes(parsed.pathname)) {
    errors.push(`path not allowed: ${parsed.pathname}`);
  }
  if (options.pathPrefix && !parsed.pathname.startsWith(options.pathPrefix)) {
    errors.push(`path must start with ${options.pathPrefix}`);
  }
  return { ok: errors.length === 0, errors };
}
export function assertClientHandshake(parsed, options = {}) {
  const result = validateClientHandshake(parsed, options);
  if (!result.ok) {
    const originFailure = result.errors.some((e) => e.startsWith("origin rejected"));
    if (originFailure) {
      throw new WsError(`handshake rejected: ${result.errors.join("; ")}`, {
        kind: ERROR_KIND.ORIGIN,
        closeCode: CLOSE_CODE.POLICY_VIOLATION,
        detail: result,
      });
    }
    throw handshakeError(`handshake rejected: ${result.errors.join("; ")}`, result);
  }
  return parsed;
}
export function buildServerHandshake(options = {}) {
  const parsed = options.parsed ?? null;
  const clientKey = options.clientKey ?? parsed?.key;
  assertClientKey(clientKey);
  const accept = computeAcceptKey(clientKey);
  const protocol = options.protocol ?? options.subprotocol ?? null;
  if (protocol !== null && !isValidSubprotocol(protocol)) throw handshakeError(`invalid subprotocol: ${protocol}`);
  if (protocol !== null && parsed && parsed.protocols.length > 0 && !parsed.protocols.includes(protocol)) {
    throw handshakeError(`server selected subprotocol not offered by client: ${protocol}`);
  }
  const lines = [];
  lines.push("HTTP/1.1 101 Switching Protocols");
  lines.push("Upgrade: websocket");
  lines.push("Connection: Upgrade");
  lines.push(`Sec-WebSocket-Accept: ${accept}`);
  if (protocol) lines.push(`Sec-WebSocket-Protocol: ${protocol}`);
  const extensions = [];
  if (options.extensionsHeader) extensions.push(options.extensionsHeader);
  for (const ext of options.extensions ?? []) extensions.push(ext);
  if (extensions.length > 0) lines.push(`Sec-WebSocket-Extensions: ${extensions.join(", ")}`);
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    assertNoHeaderInjection(name, "header name");
    assertNoHeaderInjection(value, `header ${name}`);
    lines.push(`${name}: ${sanitizeHeaderValue(value)}`);
  }
  return {
    response: `${lines.join("\r\n")}\r\n\r\n`,
    accept,
    protocol,
    extensions,
  };
}
export function buildErrorResponse(status = 400, message = "Bad Request", extraHeaders = {}) {
  const reasons = {
    400: "Bad Request",
    401: "Unauthorized",
    403: "Forbidden",
    404: "Not Found",
    426: "Upgrade Required",
    429: "Too Many Requests",
    500: "Internal Server Error",
    503: "Service Unavailable",
  };
  const reason = reasons[status] ?? "Error";
  const body = String(message);
  const lines = [`HTTP/1.1 ${status} ${reason}`];
  lines.push("Connection: close");
  lines.push("Content-Type: text/plain; charset=utf-8");
  lines.push(`Content-Length: ${Buffer.byteLength(body, "utf8")}`);
  if (status === 426) lines.push(`Sec-WebSocket-Version: ${WS_VERSION}`);
  for (const [name, value] of Object.entries(extraHeaders)) {
    lines.push(`${name}: ${sanitizeHeaderValue(value)}`);
  }
  return `${lines.join("\r\n")}\r\n\r\n${body}`;
}
export function parseServerHandshake(text) {
  const { startLine, headers, rest } = parseHeaderBlock(text);
  const match = /^HTTP\/(\d+)\.(\d+)\s+(\d{3})\s*(.*)$/.exec(startLine);
  if (!match) throw handshakeError(`invalid status line: ${startLine}`);
  return {
    httpVersion: `${match[1]}.${match[2]}`,
    status: Number(match[3]),
    statusText: match[4] ?? "",
    headers,
    accept: getHeader(headers, "sec-websocket-accept"),
    protocol: getHeader(headers, "sec-websocket-protocol"),
    extensions: parseExtensionList(getHeader(headers, "sec-websocket-extensions") ?? ""),
    extensionsHeader: getHeader(headers, "sec-websocket-extensions"),
    rest,
  };
}
export function validateServerHandshake(parsed, options = {}) {
  const errors = [];
  if (parsed.status !== 101) errors.push(`expected status 101, got ${parsed.status}`);
  if (!headerHasToken(parsed.headers, "upgrade", "websocket")) errors.push("Upgrade header must contain websocket");
  if (!headerHasToken(parsed.headers, "connection", "upgrade")) errors.push("Connection header must contain Upgrade");
  if (options.clientKey) {
    const expected = computeAcceptKey(options.clientKey);
    if (parsed.accept !== expected) errors.push("Sec-WebSocket-Accept mismatch");
  } else if (!parsed.accept) {
    errors.push("missing Sec-WebSocket-Accept");
  }
  if (parsed.protocol && options.offeredProtocols && !options.offeredProtocols.includes(parsed.protocol)) {
    errors.push(`server selected unoffered subprotocol: ${parsed.protocol}`);
  }
  if (parsed.protocol && !isValidSubprotocol(parsed.protocol)) errors.push("invalid subprotocol from server");
  return { ok: errors.length === 0, errors };
}
export function assertServerHandshake(parsed, options = {}) {
  const result = validateServerHandshake(parsed, options);
  if (!result.ok) throw handshakeError(`server handshake rejected: ${result.errors.join("; ")}`, result);
  return parsed;
}
export function performServerHandshake(requestText, options = {}) {
  const parsed = parseClientHandshake(requestText);
  assertClientHandshake(parsed, options);
  const protocol = negotiateSubprotocol(parsed.protocols, options.protocols ?? options.subprotocols ?? []);
  if (options.requireSubprotocol && !protocol) {
    throw handshakeError("no acceptable subprotocol");
  }
  let deflate = null;
  if (options.deflate) {
    deflate = negotiatePermessageDeflate(parsed.extensionsHeader, options.deflateOptions ?? {});
  }
  const built = buildServerHandshake({
    parsed,
    protocol,
    extensionsHeader: deflate ? deflate.responseHeader : null,
    headers: options.responseHeaders ?? {},
  });
  return {
    parsed,
    response: built.response,
    accept: built.accept,
    protocol,
    deflate: deflate ? deflate.options : null,
    deflateEnabled: Boolean(deflate),
    origin: parsed.origin,
    host: parsed.host,
    path: parsed.pathname,
    query: parsed.query,
  };
}
export function performClientHandshakeValidation(responseText, clientHandshake) {
  const parsed = parseServerHandshake(responseText);
  assertServerHandshake(parsed, {
    clientKey: clientHandshake.key,
    offeredProtocols: clientHandshake.protocols,
  });
  const deflateExtension = parsed.extensions.find((ext) => ext.name === "permessage-deflate") ?? null;
  return {
    parsed,
    protocol: parsed.protocol,
    deflateEnabled: Boolean(deflateExtension),
    extensions: parsed.extensions,
  };
}
export function extensionOffered(extensions, name) {
  return (extensions ?? []).some((ext) => ext.name === name.toLowerCase());
}
export function summarizeHandshake(parsed) {
  return {
    path: parsed.pathname ?? null,
    host: parsed.host ?? null,
    origin: parsed.origin ?? null,
    protocols: parsed.protocols ?? [],
    extensions: (parsed.extensions ?? []).map((ext) => ext.name),
    version: parsed.version ?? null,
  };
}
export function buildExtensionHeader(extensions) {
  return (extensions ?? []).map((ext) => {
    if (typeof ext === "string") return ext;
    return formatExtension(ext.name, ext.params ?? {});
  }).join(", ");
}
export const RFC6455_ACCEPT_EXAMPLE = Object.freeze({
  key: "dGhlIHNhbXBsZSBub25jZQ==",
  accept: "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=",
});
export function verifyHandshakeExample() {
  return computeAcceptKey(RFC6455_ACCEPT_EXAMPLE.key) === RFC6455_ACCEPT_EXAMPLE.accept;
}
