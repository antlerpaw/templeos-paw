export const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
export const WS_VERSION = 13;
export const MAX_CONTROL_PAYLOAD = 125;
export const MAX_CLOSE_REASON_BYTES = 123;
export const DEFAULT_MAX_PAYLOAD = 1048576;
export const DEFAULT_MAX_MESSAGE_SIZE = 4194304;
export const DEFAULT_MAX_FRAGMENTS = 1024;
export const DEFAULT_FRAGMENT_SIZE = 65536;
export const DEFAULT_HIGH_WATER_MARK = 262144;
export const DEFAULT_LOW_WATER_MARK = 65536;
export const DEFAULT_PING_INTERVAL_MS = 30000;
export const DEFAULT_PONG_TIMEOUT_MS = 10000;
export const DEFAULT_CLOSE_TIMEOUT_MS = 5000;
export const DEFAULT_HANDSHAKE_TIMEOUT_MS = 10000;
export const OPCODE = Object.freeze({
  CONTINUATION: 0x0,
  TEXT: 0x1,
  BINARY: 0x2,
  CLOSE: 0x8,
  PING: 0x9,
  PONG: 0xa,
});
export const OPCODE_NAMES = Object.freeze({
  0: "continuation",
  1: "text",
  2: "binary",
  8: "close",
  9: "ping",
  10: "pong",
});
export const RESERVED_OPCODES = Object.freeze([3, 4, 5, 6, 7, 11, 12, 13, 14, 15]);
export const CLOSE_CODE = Object.freeze({
  NORMAL: 1000,
  GOING_AWAY: 1001,
  PROTOCOL_ERROR: 1002,
  UNSUPPORTED_DATA: 1003,
  NO_STATUS: 1005,
  ABNORMAL: 1006,
  INVALID_PAYLOAD: 1007,
  POLICY_VIOLATION: 1008,
  MESSAGE_TOO_BIG: 1009,
  MANDATORY_EXTENSION: 1010,
  INTERNAL_ERROR: 1011,
  SERVICE_RESTART: 1012,
  TRY_AGAIN_LATER: 1013,
  BAD_GATEWAY: 1014,
  TLS_HANDSHAKE: 1015,
});
export const CLOSE_CODE_INFO = Object.freeze({
  1000: { name: "normal", sendable: true, description: "Normal closure" },
  1001: { name: "going-away", sendable: true, description: "Endpoint going away" },
  1002: { name: "protocol-error", sendable: true, description: "Protocol error" },
  1003: { name: "unsupported-data", sendable: true, description: "Unacceptable data type" },
  1005: { name: "no-status", sendable: false, description: "No status code present" },
  1006: { name: "abnormal", sendable: false, description: "Abnormal closure" },
  1007: { name: "invalid-payload", sendable: true, description: "Payload inconsistent with type" },
  1008: { name: "policy-violation", sendable: true, description: "Policy violation" },
  1009: { name: "message-too-big", sendable: true, description: "Message too big" },
  1010: { name: "mandatory-extension", sendable: true, description: "Required extension missing" },
  1011: { name: "internal-error", sendable: true, description: "Internal server error" },
  1012: { name: "service-restart", sendable: true, description: "Service restart" },
  1013: { name: "try-again-later", sendable: true, description: "Try again later" },
  1014: { name: "bad-gateway", sendable: true, description: "Bad gateway" },
  1015: { name: "tls-handshake", sendable: false, description: "TLS handshake failure" },
});
export const READY_STATE = Object.freeze({
  CONNECTING: 0,
  OPEN: 1,
  CLOSING: 2,
  CLOSED: 3,
});
export const READY_STATE_NAMES = Object.freeze({
  0: "connecting",
  1: "open",
  2: "closing",
  3: "closed",
});
export const ROLE = Object.freeze({ CLIENT: "client", SERVER: "server" });
export const ERROR_KIND = Object.freeze({
  PROTOCOL: "protocol",
  INVALID_UTF8: "invalid-utf8",
  MESSAGE_TOO_BIG: "message-too-big",
  POLICY: "policy",
  HANDSHAKE: "handshake",
  RATE_LIMIT: "rate-limit",
  ORIGIN: "origin",
  STATE: "state",
  COMPRESSION: "compression",
  TIMEOUT: "timeout",
  TRANSPORT: "transport",
});
export class WsError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = "WsError";
    this.kind = options.kind ?? ERROR_KIND.PROTOCOL;
    this.closeCode = options.closeCode ?? CLOSE_CODE.PROTOCOL_ERROR;
    this.detail = options.detail ?? null;
    this.cause = options.cause ?? null;
  }
  toJSON() {
    return {
      name: this.name,
      message: this.message,
      kind: this.kind,
      closeCode: this.closeCode,
      detail: this.detail,
    };
  }
}
export function protocolError(message, detail = null) {
  return new WsError(message, { kind: ERROR_KIND.PROTOCOL, closeCode: CLOSE_CODE.PROTOCOL_ERROR, detail });
}
export function invalidPayloadError(message, detail = null) {
  return new WsError(message, { kind: ERROR_KIND.INVALID_UTF8, closeCode: CLOSE_CODE.INVALID_PAYLOAD, detail });
}
export function tooBigError(message, detail = null) {
  return new WsError(message, { kind: ERROR_KIND.MESSAGE_TOO_BIG, closeCode: CLOSE_CODE.MESSAGE_TOO_BIG, detail });
}
export function policyError(message, detail = null) {
  return new WsError(message, { kind: ERROR_KIND.POLICY, closeCode: CLOSE_CODE.POLICY_VIOLATION, detail });
}
export function handshakeError(message, detail = null) {
  return new WsError(message, { kind: ERROR_KIND.HANDSHAKE, closeCode: CLOSE_CODE.PROTOCOL_ERROR, detail });
}
export function isControlOpcode(opcode) {
  return opcode === OPCODE.CLOSE || opcode === OPCODE.PING || opcode === OPCODE.PONG;
}
export function isDataOpcode(opcode) {
  return opcode === OPCODE.TEXT || opcode === OPCODE.BINARY;
}
export function isContinuationOpcode(opcode) {
  return opcode === OPCODE.CONTINUATION;
}
export function isReservedOpcode(opcode) {
  return RESERVED_OPCODES.includes(opcode);
}
export function isKnownOpcode(opcode) {
  return Object.prototype.hasOwnProperty.call(OPCODE_NAMES, opcode);
}
export function opcodeName(opcode) {
  return OPCODE_NAMES[opcode] ?? `reserved-${opcode}`;
}
export function assertOpcode(opcode) {
  if (!Number.isInteger(opcode) || opcode < 0 || opcode > 15) {
    throw protocolError(`opcode out of range: ${opcode}`);
  }
  if (isReservedOpcode(opcode)) {
    throw protocolError(`reserved opcode: ${opcode}`);
  }
  return opcode;
}
export function isSendableCloseCode(code) {
  if (!Number.isInteger(code)) return false;
  if (code >= 3000 && code <= 4999) return true;
  const info = CLOSE_CODE_INFO[code];
  return Boolean(info && info.sendable);
}
export function isValidCloseCode(code) {
  if (!Number.isInteger(code)) return false;
  if (code >= 3000 && code <= 4999) return true;
  return Object.prototype.hasOwnProperty.call(CLOSE_CODE_INFO, code);
}
export function isReservedCloseCode(code) {
  return code === 1004 || code === 1005 || code === 1006 || code === 1015;
}
export function closeCodeName(code) {
  if (code >= 3000 && code <= 3999) return "library";
  if (code >= 4000 && code <= 4999) return "private";
  return CLOSE_CODE_INFO[code]?.name ?? "unknown";
}
export function closeCodeDescription(code) {
  if (code >= 3000 && code <= 3999) return "Registered library or framework code";
  if (code >= 4000 && code <= 4999) return "Private use code";
  return CLOSE_CODE_INFO[code]?.description ?? "Unknown close code";
}
export function closeCodeCategory(code) {
  if (code >= 1000 && code <= 1015) return "standard";
  if (code >= 3000 && code <= 3999) return "library";
  if (code >= 4000 && code <= 4999) return "private";
  return "invalid";
}
export function assertSendableCloseCode(code) {
  if (!isSendableCloseCode(code)) {
    throw protocolError(`close code ${code} must not be sent on the wire`);
  }
  return code;
}
export function readyStateName(state) {
  return READY_STATE_NAMES[state] ?? "unknown";
}
export function assertRole(role) {
  if (role !== ROLE.CLIENT && role !== ROLE.SERVER) {
    throw new WsError(`invalid role: ${role}`, { kind: ERROR_KIND.STATE });
  }
  return role;
}
export function peerRole(role) {
  assertRole(role);
  return role === ROLE.CLIENT ? ROLE.SERVER : ROLE.CLIENT;
}
export function shouldMaskForRole(role) {
  assertRole(role);
  return role === ROLE.CLIENT;
}
export function expectMaskFromPeer(role) {
  assertRole(role);
  return role === ROLE.SERVER;
}
export function toBuffer(data) {
  if (data === null || data === undefined) return Buffer.alloc(0);
  if (Buffer.isBuffer(data)) return data;
  if (typeof data === "string") return Buffer.from(data, "utf8");
  if (data instanceof ArrayBuffer) return Buffer.from(new Uint8Array(data));
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (Array.isArray(data)) return Buffer.from(data);
  throw new TypeError(`cannot convert ${typeof data} to Buffer`);
}
export function concatBuffers(chunks) {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  if (total === 0) return Buffer.alloc(0);
  return Buffer.concat(chunks, total);
}
export function byteLengthOf(data) {
  if (typeof data === "string") return Buffer.byteLength(data, "utf8");
  return toBuffer(data).length;
}
export function clampInteger(value, min, max, fallback) {
  if (!Number.isFinite(value)) return fallback;
  const rounded = Math.trunc(value);
  if (rounded < min) return min;
  if (rounded > max) return max;
  return rounded;
}
export function positiveInteger(value, fallback, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(Math.trunc(value), max);
}
export function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) && !Buffer.isBuffer(value);
}
export function freezeSnapshot(object) {
  return Object.freeze({ ...object });
}
export const DEFAULT_OPTIONS = Object.freeze({
  maxPayload: DEFAULT_MAX_PAYLOAD,
  maxMessageSize: DEFAULT_MAX_MESSAGE_SIZE,
  maxFragments: DEFAULT_MAX_FRAGMENTS,
  fragmentSize: DEFAULT_FRAGMENT_SIZE,
  highWaterMark: DEFAULT_HIGH_WATER_MARK,
  lowWaterMark: DEFAULT_LOW_WATER_MARK,
  pingIntervalMs: DEFAULT_PING_INTERVAL_MS,
  pongTimeoutMs: DEFAULT_PONG_TIMEOUT_MS,
  closeTimeoutMs: DEFAULT_CLOSE_TIMEOUT_MS,
  handshakeTimeoutMs: DEFAULT_HANDSHAKE_TIMEOUT_MS,
  autoPong: true,
  autoFragment: false,
  deflate: false,
  deflateThreshold: 1024,
  validateUtf8: true,
});
export function normalizeOptions(options = {}) {
  const merged = { ...DEFAULT_OPTIONS, ...options };
  merged.maxPayload = positiveInteger(merged.maxPayload, DEFAULT_MAX_PAYLOAD);
  merged.maxMessageSize = positiveInteger(merged.maxMessageSize, DEFAULT_MAX_MESSAGE_SIZE);
  merged.maxFragments = positiveInteger(merged.maxFragments, DEFAULT_MAX_FRAGMENTS, 1000000);
  merged.fragmentSize = positiveInteger(merged.fragmentSize, DEFAULT_FRAGMENT_SIZE);
  merged.highWaterMark = positiveInteger(merged.highWaterMark, DEFAULT_HIGH_WATER_MARK);
  merged.lowWaterMark = positiveInteger(merged.lowWaterMark, DEFAULT_LOW_WATER_MARK);
  if (merged.lowWaterMark > merged.highWaterMark) merged.lowWaterMark = merged.highWaterMark;
  merged.pingIntervalMs = positiveInteger(merged.pingIntervalMs, DEFAULT_PING_INTERVAL_MS);
  merged.pongTimeoutMs = positiveInteger(merged.pongTimeoutMs, DEFAULT_PONG_TIMEOUT_MS);
  merged.closeTimeoutMs = positiveInteger(merged.closeTimeoutMs, DEFAULT_CLOSE_TIMEOUT_MS);
  merged.handshakeTimeoutMs = positiveInteger(merged.handshakeTimeoutMs, DEFAULT_HANDSHAKE_TIMEOUT_MS);
  merged.deflateThreshold = clampInteger(merged.deflateThreshold, 0, 1048576, 1024);
  merged.autoPong = merged.autoPong !== false;
  merged.autoFragment = Boolean(merged.autoFragment);
  merged.deflate = Boolean(merged.deflate);
  merged.validateUtf8 = merged.validateUtf8 !== false;
  return merged;
}
let nextConnectionNumber = 1;
export function nextConnectionId(prefix = "ws") {
  const id = `${prefix}-${nextConnectionNumber}`;
  nextConnectionNumber += 1;
  return id;
}
export function resetConnectionIdCounterForTests(value = 1) {
  nextConnectionNumber = positiveInteger(value, 1);
}
export function describeClose(code, reason = "") {
  const name = closeCodeName(code);
  const text = reason ? `: ${reason}` : "";
  return `${code} (${name})${text}`;
}
export function isNormalClose(code) {
  return code === CLOSE_CODE.NORMAL || code === CLOSE_CODE.GOING_AWAY;
}
export function isRetryableClose(code) {
  if (code === CLOSE_CODE.ABNORMAL) return true;
  if (code === CLOSE_CODE.SERVICE_RESTART) return true;
  if (code === CLOSE_CODE.TRY_AGAIN_LATER) return true;
  if (code === CLOSE_CODE.BAD_GATEWAY) return true;
  if (code === CLOSE_CODE.INTERNAL_ERROR) return true;
  return false;
}
export function retryHintForClose(code) {
  if (code === CLOSE_CODE.NORMAL) return "do-not-retry";
  if (code === CLOSE_CODE.POLICY_VIOLATION) return "fix-request-first";
  if (code === CLOSE_CODE.MESSAGE_TOO_BIG) return "send-smaller-messages";
  if (code === CLOSE_CODE.INVALID_PAYLOAD) return "fix-payload-encoding";
  if (isRetryableClose(code)) return "retry-with-backoff";
  return "inspect-before-retry";
}
