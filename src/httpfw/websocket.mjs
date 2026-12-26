import { base64Encode, randomBytes, sha1 } from "./crypto.mjs";
import { BadRequestError } from "./errors.mjs";
import { concatBytes, toBytes, toText } from "./utils.mjs";
export const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
export const WS_OPCODES = {
  continuation: 0x0,
  text: 0x1,
  binary: 0x2,
  close: 0x8,
  ping: 0x9,
  pong: 0xa,
};
export const WS_CLOSE_CODES = {
  normal: 1000,
  goingAway: 1001,
  protocolError: 1002,
  unsupportedData: 1003,
  noStatus: 1005,
  abnormal: 1006,
  invalidPayload: 1007,
  policyViolation: 1008,
  messageTooBig: 1009,
  mandatoryExtension: 1010,
  internalError: 1011,
  serviceRestart: 1012,
  tryAgainLater: 1013,
};
export function websocketAcceptKey(key) {
  if (!key) throw new BadRequestError("Missing Sec-WebSocket-Key");
  return base64Encode(sha1(`${String(key).trim()}${WS_GUID}`));
}
export function isWebSocketUpgrade(request) {
  const upgrade = String(request.get("upgrade") || "").toLowerCase();
  const connection = String(request.get("connection") || "").toLowerCase();
  return upgrade === "websocket" && connection.split(",").map((part) => part.trim()).includes("upgrade");
}
export function parseWebSocketProtocols(request) {
  const value = request.get("sec-websocket-protocol");
  if (!value) return [];
  return String(value).split(",").map((part) => part.trim()).filter(Boolean);
}
export function negotiateProtocol(request, supported = []) {
  const offered = parseWebSocketProtocols(request);
  if (!supported.length) return offered[0] || null;
  for (const candidate of supported) {
    if (offered.includes(candidate)) return candidate;
  }
  return null;
}
export function websocketHandshake(ctx, options = {}) {
  const request = ctx.req || ctx;
  if (!isWebSocketUpgrade(request)) {
    throw new BadRequestError("Not a WebSocket upgrade request");
  }
  const version = request.get("sec-websocket-version");
  if (version && String(version) !== "13") {
    throw new BadRequestError(`Unsupported WebSocket version: ${version}`);
  }
  const key = request.get("sec-websocket-key");
  const accept = websocketAcceptKey(key);
  const protocol = negotiateProtocol(request, options.protocols || []);
  if (ctx.res) {
    ctx.res.status(101);
    ctx.res.set("upgrade", "websocket");
    ctx.res.set("connection", "Upgrade");
    ctx.res.set("sec-websocket-accept", accept);
    if (protocol) ctx.res.set("sec-websocket-protocol", protocol);
    ctx.res.body = new Uint8Array(0);
    ctx.res.remove("content-length");
    ctx.res.finished = true;
  }
  return { accept, protocol, key };
}
export function applyMask(payload, mask) {
  const bytes = toBytes(payload);
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) out[i] = bytes[i] ^ mask[i % 4];
  return out;
}
export function encodeFrame(options = {}) {
  const opcode = options.opcode ?? WS_OPCODES.text;
  const fin = options.fin ?? true;
  const payload = toBytes(options.payload ?? "");
  const mask = options.mask ? (options.mask instanceof Uint8Array ? options.mask : randomBytes(4)) : null;
  const length = payload.length;
  let headerLength = 2;
  if (length >= 126 && length <= 65535) headerLength += 2;
  else if (length > 65535) headerLength += 8;
  if (mask) headerLength += 4;
  const frame = new Uint8Array(headerLength + length);
  frame[0] = (fin ? 0x80 : 0) | (opcode & 0x0f);
  let offset = 2;
  const maskBit = mask ? 0x80 : 0;
  if (length < 126) {
    frame[1] = maskBit | length;
  } else if (length <= 65535) {
    frame[1] = maskBit | 126;
    frame[2] = (length >> 8) & 255;
    frame[3] = length & 255;
    offset = 4;
  } else {
    frame[1] = maskBit | 127;
    const view = new DataView(frame.buffer);
    view.setUint32(2, Math.floor(length / 4294967296), false);
    view.setUint32(6, length >>> 0, false);
    offset = 10;
  }
  if (mask) {
    frame.set(mask, offset);
    offset += 4;
    frame.set(applyMask(payload, mask), offset);
  } else {
    frame.set(payload, offset);
  }
  return frame;
}
export function encodeTextFrame(text, options = {}) {
  return encodeFrame({ ...options, opcode: WS_OPCODES.text, payload: toBytes(text) });
}
export function encodeBinaryFrame(data, options = {}) {
  return encodeFrame({ ...options, opcode: WS_OPCODES.binary, payload: toBytes(data) });
}
export function encodePingFrame(data = "", options = {}) {
  return encodeFrame({ ...options, opcode: WS_OPCODES.ping, payload: toBytes(data) });
}
export function encodePongFrame(data = "", options = {}) {
  return encodeFrame({ ...options, opcode: WS_OPCODES.pong, payload: toBytes(data) });
}
export function encodeCloseFrame(code = 1000, reason = "", options = {}) {
  const reasonBytes = toBytes(reason);
  const payload = new Uint8Array(2 + reasonBytes.length);
  payload[0] = (code >> 8) & 255;
  payload[1] = code & 255;
  payload.set(reasonBytes, 2);
  return encodeFrame({ ...options, opcode: WS_OPCODES.close, payload });
}
export function decodeFrame(input, offset = 0) {
  const bytes = toBytes(input);
  if (bytes.length - offset < 2) return null;
  const first = bytes[offset];
  const second = bytes[offset + 1];
  const fin = (first & 0x80) !== 0;
  const rsv1 = (first & 0x40) !== 0;
  const rsv2 = (first & 0x20) !== 0;
  const rsv3 = (first & 0x10) !== 0;
  const opcode = first & 0x0f;
  const masked = (second & 0x80) !== 0;
  let length = second & 0x7f;
  let cursor = offset + 2;
  if (length === 126) {
    if (bytes.length - cursor < 2) return null;
    length = (bytes[cursor] << 8) | bytes[cursor + 1];
    cursor += 2;
  } else if (length === 127) {
    if (bytes.length - cursor < 8) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const high = view.getUint32(cursor, false);
    const low = view.getUint32(cursor + 4, false);
    length = high * 4294967296 + low;
    cursor += 8;
  }
  let mask = null;
  if (masked) {
    if (bytes.length - cursor < 4) return null;
    mask = bytes.slice(cursor, cursor + 4);
    cursor += 4;
  }
  if (bytes.length - cursor < length) return null;
  let payload = bytes.slice(cursor, cursor + length);
  if (mask) payload = applyMask(payload, mask);
  return {
    fin,
    rsv1,
    rsv2,
    rsv3,
    opcode,
    masked,
    mask,
    payload,
    length,
    bytesConsumed: cursor + length - offset,
    text: opcode === WS_OPCODES.text ? toText(payload) : undefined,
  };
}
export class FrameParser {
  constructor(options = {}) {
    this.buffer = new Uint8Array(0);
    this.maxPayload = options.maxPayload || 1024 * 1024;
    this.fragments = [];
    this.fragmentOpcode = null;
  }
  push(chunk) {
    this.buffer = concatBytes([this.buffer, toBytes(chunk)]);
    const events = [];
    while (true) {
      const frame = decodeFrame(this.buffer, 0);
      if (!frame) break;
      if (frame.payload.length > this.maxPayload) {
        throw new Error("WebSocket frame too large");
      }
      this.buffer = this.buffer.slice(frame.bytesConsumed);
      events.push(...this.handleFrame(frame));
    }
    return events;
  }
  handleFrame(frame) {
    if (frame.opcode === WS_OPCODES.ping) {
      return [{ type: "ping", payload: frame.payload, frame }];
    }
    if (frame.opcode === WS_OPCODES.pong) {
      return [{ type: "pong", payload: frame.payload, frame }];
    }
    if (frame.opcode === WS_OPCODES.close) {
      let code = 1005;
      let reason = "";
      if (frame.payload.length >= 2) {
        code = (frame.payload[0] << 8) | frame.payload[1];
        reason = toText(frame.payload.slice(2));
      }
      return [{ type: "close", code, reason, payload: frame.payload, frame }];
    }
    if (frame.opcode === WS_OPCODES.continuation) {
      if (this.fragmentOpcode === null) throw new Error("Unexpected continuation frame");
      this.fragments.push(frame.payload);
      if (!frame.fin) return [];
      const payload = concatBytes(this.fragments);
      const opcode = this.fragmentOpcode;
      this.fragments = [];
      this.fragmentOpcode = null;
      return [this.messageEvent(opcode, payload, frame)];
    }
    if (!frame.fin) {
      this.fragmentOpcode = frame.opcode;
      this.fragments = [frame.payload];
      return [];
    }
    return [this.messageEvent(frame.opcode, frame.payload, frame)];
  }
  messageEvent(opcode, payload, frame) {
    if (opcode === WS_OPCODES.text) {
      return { type: "message", opcode, data: toText(payload), payload, frame };
    }
    return { type: "message", opcode, data: payload, payload, frame };
  }
  get bufferedBytes() {
    return this.buffer.length;
  }
}
export class MemoryWebSocket {
  constructor(options = {}) {
    this.readyState = 1;
    this.protocol = options.protocol || "";
    this.parser = new FrameParser(options);
    this.listeners = new Map();
    this.peer = null;
    this.sentFrames = [];
    this.maskOutgoing = Boolean(options.maskOutgoing);
  }
  on(event, handler) {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event).push(handler);
    return this;
  }
  emit(event, payload) {
    const handlers = this.listeners.get(event) || [];
    for (const handler of handlers) handler(payload);
    const property = this[`on${event}`];
    if (typeof property === "function") property(payload);
  }
  send(data) {
    if (this.readyState !== 1) throw new Error("WebSocket is not open");
    const frame = typeof data === "string"
      ? encodeTextFrame(data, { mask: this.maskOutgoing })
      : encodeBinaryFrame(data, { mask: this.maskOutgoing });
    this.sentFrames.push(frame);
    if (this.peer) this.peer.receive(frame);
    return frame;
  }
  ping(data = "") {
    const frame = encodePingFrame(data, { mask: this.maskOutgoing });
    this.sentFrames.push(frame);
    if (this.peer) this.peer.receive(frame);
    return frame;
  }
  pong(data = "") {
    const frame = encodePongFrame(data, { mask: this.maskOutgoing });
    this.sentFrames.push(frame);
    if (this.peer) this.peer.receive(frame);
    return frame;
  }
  close(code = 1000, reason = "") {
    if (this.readyState === 3) return;
    this.readyState = 2;
    const frame = encodeCloseFrame(code, reason, { mask: this.maskOutgoing });
    this.sentFrames.push(frame);
    if (this.peer && this.peer.readyState === 1) this.peer.receive(frame);
    this.readyState = 3;
    this.emit("close", { code, reason });
  }
  receive(chunk) {
    const events = this.parser.push(chunk);
    for (const event of events) {
      if (event.type === "message") this.emit("message", { data: event.data, opcode: event.opcode });
      else if (event.type === "ping") {
        this.emit("ping", event);
        this.pong(event.payload);
      } else if (event.type === "pong") this.emit("pong", event);
      else if (event.type === "close") {
        if (this.readyState === 1) {
          this.readyState = 3;
          this.emit("close", { code: event.code, reason: event.reason });
        }
      }
    }
    return events;
  }
}
export function createWebSocketPair(options = {}) {
  const client = new MemoryWebSocket({ ...options, maskOutgoing: true });
  const server = new MemoryWebSocket({ ...options, maskOutgoing: false });
  client.peer = server;
  server.peer = client;
  return { client, server };
}
export function websocketMiddleware(options = {}) {
  return async function websocketUpgradeMiddleware(ctx, next) {
    if (!isWebSocketUpgrade(ctx.req)) return next();
    const handshake = websocketHandshake(ctx, options);
    ctx.state.websocket = handshake;
    if (options.onUpgrade) {
      const pair = createWebSocketPair({ protocol: handshake.protocol || "" });
      ctx.state.websocketPair = pair;
      await options.onUpgrade(pair.server, ctx);
    }
    return undefined;
  };
}
