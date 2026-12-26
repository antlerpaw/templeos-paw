import {
  ByteReader,
  ByteWriter,
  base64Decode,
  base64Encode,
  bytesToString,
  concatBytes,
  sha1,
  toBytes,
} from "./bytes.mjs";
import { HttpHeaders, parseHttpRequest, serializeHttpResponse } from "./http.mjs";

export const WS_OP_CONTINUATION = 0x0;
export const WS_OP_TEXT = 0x1;
export const WS_OP_BINARY = 0x2;
export const WS_OP_CLOSE = 0x8;
export const WS_OP_PING = 0x9;
export const WS_OP_PONG = 0xa;
export const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
export const WS_CLOSE_NORMAL = 1000;
export const WS_CLOSE_GOING_AWAY = 1001;
export const WS_CLOSE_PROTOCOL_ERROR = 1002;
export const WS_CLOSE_UNSUPPORTED = 1003;

export function wsOpcodeName(opcode) {
  switch (opcode) {
    case WS_OP_CONTINUATION:
      return "continuation";
    case WS_OP_TEXT:
      return "text";
    case WS_OP_BINARY:
      return "binary";
    case WS_OP_CLOSE:
      return "close";
    case WS_OP_PING:
      return "ping";
    case WS_OP_PONG:
      return "pong";
    default:
      return `opcode-${opcode}`;
  }
}

export function isControlOpcode(opcode) {
  return opcode >= 0x8;
}

export function computeAcceptKey(clientKey) {
  const combined = `${String(clientKey).trim()}${WS_GUID}`;
  return base64Encode(sha1(toBytes(combined)));
}

export function generateClientKey(rng) {
  return base64Encode(rng.bytes(16));
}

export function validateClientKey(key) {
  try {
    return base64Decode(key).length === 16;
  } catch {
    return false;
  }
}

export function buildHandshakeRequest({ path = "/", host = "localhost", key, protocols = [] }) {
  const headers = new HttpHeaders();
  headers.set("host", host);
  headers.set("upgrade", "websocket");
  headers.set("connection", "Upgrade");
  headers.set("sec-websocket-key", key);
  headers.set("sec-websocket-version", "13");
  if (protocols.length > 0) {
    headers.set("sec-websocket-protocol", protocols.join(", "));
  }
  const head = `GET ${path} HTTP/1.1\r\n${headers.serialize()}\r\n`;
  return toBytes(head);
}

export function buildHandshakeResponse({ key, protocol = null }) {
  const headers = new HttpHeaders();
  headers.set("upgrade", "websocket");
  headers.set("connection", "Upgrade");
  headers.set("sec-websocket-accept", computeAcceptKey(key));
  if (protocol) {
    headers.set("sec-websocket-protocol", protocol);
  }
  return serializeHttpResponse({ status: 101, headers, body: new Uint8Array(0) });
}

export function parseHandshakeRequest(data) {
  const request = parseHttpRequest(data);
  return validateHandshakeRequest(request);
}

export function validateHandshakeRequest(request) {
  const upgrade = (request.headers.get("upgrade") ?? "").toLowerCase();
  const connection = (request.headers.get("connection") ?? "").toLowerCase();
  const key = request.headers.get("sec-websocket-key");
  const version = request.headers.get("sec-websocket-version");
  const errors = [];
  if (request.method !== "GET") errors.push("method must be GET");
  if (upgrade !== "websocket") errors.push("missing upgrade: websocket");
  if (!connection.includes("upgrade")) errors.push("missing connection: upgrade");
  if (!key || !validateClientKey(key)) errors.push("invalid sec-websocket-key");
  if (version !== "13") errors.push("unsupported websocket version");
  const protocolsHeader = request.headers.get("sec-websocket-protocol");
  const protocols = protocolsHeader
    ? protocolsHeader.split(",").map((part) => part.trim()).filter(Boolean)
    : [];
  return {
    ok: errors.length === 0,
    errors,
    key,
    path: request.url.pathname,
    protocols,
    request,
  };
}

export function verifyHandshakeResponse(response, expectedKey) {
  if (response.status !== 101) {
    return { ok: false, errors: [`expected status 101, got ${response.status}`] };
  }
  const accept = response.headers.get("sec-websocket-accept");
  const expected = computeAcceptKey(expectedKey);
  if (accept !== expected) {
    return { ok: false, errors: ["sec-websocket-accept mismatch"] };
  }
  return { ok: true, errors: [], protocol: response.headers.get("sec-websocket-protocol") };
}

export function applyMask(data, maskingKey) {
  const bytes = toBytes(data);
  const key = toBytes(maskingKey);
  if (key.length !== 4) {
    throw new RangeError("masking key must be 4 bytes");
  }
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    out[i] = bytes[i] ^ key[i % 4];
  }
  return out;
}

export function encodeWsFrame({ opcode, payload = new Uint8Array(0), fin = true, mask = false, maskingKey = null, rng = null }) {
  const body = toBytes(payload);
  if (isControlOpcode(opcode)) {
    if (!fin) {
      throw new RangeError("control frames must not be fragmented");
    }
    if (body.length > 125) {
      throw new RangeError("control frame payload too large");
    }
  }
  const writer = new ByteWriter(14 + body.length);
  writer.u8((fin ? 0x80 : 0) | (opcode & 0x0f));
  const maskBit = mask ? 0x80 : 0;
  if (body.length < 126) {
    writer.u8(maskBit | body.length);
  } else if (body.length <= 0xffff) {
    writer.u8(maskBit | 126);
    writer.u16(body.length);
  } else {
    writer.u8(maskBit | 127);
    writer.u64(BigInt(body.length));
  }
  let wirePayload = body;
  if (mask) {
    const key = maskingKey ? toBytes(maskingKey) : rng ? rng.bytes(4) : new Uint8Array([1, 2, 3, 4]);
    writer.bytes(key);
    wirePayload = applyMask(body, key);
  }
  writer.bytes(wirePayload);
  return writer.finish();
}

export function decodeWsFrame(data, offset = 0) {
  const bytes = toBytes(data);
  if (bytes.length - offset < 2) {
    return null;
  }
  const first = bytes[offset];
  const second = bytes[offset + 1];
  const fin = (first & 0x80) !== 0;
  const rsv = (first >>> 4) & 0x07;
  const opcode = first & 0x0f;
  const masked = (second & 0x80) !== 0;
  let payloadLength = second & 0x7f;
  let position = offset + 2;
  if (payloadLength === 126) {
    if (bytes.length - position < 2) return null;
    payloadLength = (bytes[position] << 8) | bytes[position + 1];
    position += 2;
  } else if (payloadLength === 127) {
    if (bytes.length - position < 8) return null;
    const reader = new ByteReader(bytes.subarray(position, position + 8));
    const bigLength = reader.u64();
    if (bigLength > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new RangeError("websocket frame too large");
    }
    payloadLength = Number(bigLength);
    position += 8;
  }
  let maskingKey = null;
  if (masked) {
    if (bytes.length - position < 4) return null;
    maskingKey = bytes.slice(position, position + 4);
    position += 4;
  }
  if (bytes.length - position < payloadLength) {
    return null;
  }
  let payload = bytes.slice(position, position + payloadLength);
  if (masked) {
    payload = applyMask(payload, maskingKey);
  }
  return {
    frame: {
      fin,
      rsv,
      opcode,
      opcodeName: wsOpcodeName(opcode),
      masked,
      maskingKey,
      payload,
      payloadText: opcode === WS_OP_TEXT ? bytesToString(payload) : null,
    },
    bytesConsumed: position + payloadLength - offset,
  };
}

export class WsFrameParser {
  constructor() {
    this.buffer = new Uint8Array(0);
  }

  feed(data) {
    this.buffer = concatBytes([this.buffer, toBytes(data)]);
    const frames = [];
    while (true) {
      const result = decodeWsFrame(this.buffer, 0);
      if (!result) break;
      frames.push(result.frame);
      this.buffer = this.buffer.slice(result.bytesConsumed);
    }
    return frames;
  }

  bufferedBytes() {
    return this.buffer.length;
  }
}

export class WsMessageAssembler {
  constructor() {
    this.fragmentOpcode = null;
    this.fragmentParts = [];
  }

  push(frame) {
    if (isControlOpcode(frame.opcode)) {
      return { kind: "control", frame };
    }
    if (frame.opcode === WS_OP_TEXT || frame.opcode === WS_OP_BINARY) {
      if (this.fragmentOpcode !== null) {
        throw new Error("new data frame during fragmented message");
      }
      if (frame.fin) {
        return {
          kind: "message",
          opcode: frame.opcode,
          data: frame.payload,
          text: frame.opcode === WS_OP_TEXT ? bytesToString(frame.payload) : null,
        };
      }
      this.fragmentOpcode = frame.opcode;
      this.fragmentParts = [frame.payload];
      return null;
    }
    if (frame.opcode === WS_OP_CONTINUATION) {
      if (this.fragmentOpcode === null) {
        throw new Error("continuation frame without fragmented message");
      }
      this.fragmentParts.push(frame.payload);
      if (!frame.fin) {
        return null;
      }
      const data = concatBytes(this.fragmentParts);
      const opcode = this.fragmentOpcode;
      this.fragmentOpcode = null;
      this.fragmentParts = [];
      return {
        kind: "message",
        opcode,
        data,
        text: opcode === WS_OP_TEXT ? bytesToString(data) : null,
      };
    }
    throw new Error(`unknown websocket opcode: ${frame.opcode}`);
  }

  reset() {
    this.fragmentOpcode = null;
    this.fragmentParts = [];
  }
}

export function encodeClosePayload(code = WS_CLOSE_NORMAL, reason = "") {
  const reasonBytes = toBytes(reason);
  const writer = new ByteWriter(2 + reasonBytes.length);
  writer.u16(code);
  writer.bytes(reasonBytes.subarray(0, 123));
  return writer.finish();
}

export function decodeClosePayload(payload) {
  const data = toBytes(payload);
  if (data.length === 0) {
    return { code: 1005, reason: "" };
  }
  if (data.length === 1) {
    throw new RangeError("invalid close payload length");
  }
  const code = (data[0] << 8) | data[1];
  return { code, reason: bytesToString(data.subarray(2)) };
}

export class WebSocketConnection {
  constructor({ sendRaw, isClient = false, rng = null }) {
    this.sendRaw = sendRaw;
    this.isClient = isClient;
    this.rng = rng;
    this.parser = new WsFrameParser();
    this.assembler = new WsMessageAssembler();
    this.state = "open";
    this.onMessage = null;
    this.onPing = null;
    this.onPong = null;
    this.onClose = null;
    this.closeSent = false;
    this.stats = { messagesSent: 0, messagesReceived: 0, pingsSent: 0, pongsSent: 0, framesReceived: 0 };
  }

  sendFrame(opcode, payload, options = {}) {
    const frame = encodeWsFrame({
      opcode,
      payload,
      fin: options.fin ?? true,
      mask: this.isClient,
      rng: this.rng,
      maskingKey: options.maskingKey ?? null,
    });
    this.sendRaw(frame);
    return frame;
  }

  sendText(text, options = {}) {
    return this.sendMessage(WS_OP_TEXT, toBytes(String(text)), options);
  }

  sendBinary(data, options = {}) {
    return this.sendMessage(WS_OP_BINARY, toBytes(data), options);
  }

  sendMessage(opcode, data, options = {}) {
    if (this.state !== "open") {
      throw new Error(`websocket is ${this.state}`);
    }
    const fragmentSize = options.fragmentSize ?? null;
    this.stats.messagesSent += 1;
    if (!fragmentSize || data.length <= fragmentSize) {
      return this.sendFrame(opcode, data, options);
    }
    let offset = 0;
    let first = true;
    let lastFrame = null;
    while (offset < data.length) {
      const chunk = data.subarray(offset, offset + fragmentSize);
      const isLast = offset + chunk.length >= data.length;
      lastFrame = this.sendFrame(first ? opcode : WS_OP_CONTINUATION, chunk, {
        ...options,
        fin: isLast,
      });
      first = false;
      offset += chunk.length;
    }
    return lastFrame;
  }

  ping(payload = new Uint8Array(0)) {
    this.stats.pingsSent += 1;
    return this.sendFrame(WS_OP_PING, toBytes(payload));
  }

  pong(payload = new Uint8Array(0)) {
    this.stats.pongsSent += 1;
    return this.sendFrame(WS_OP_PONG, toBytes(payload));
  }

  close(code = WS_CLOSE_NORMAL, reason = "") {
    if (this.closeSent) return;
    this.closeSent = true;
    this.state = "closing";
    this.sendFrame(WS_OP_CLOSE, encodeClosePayload(code, reason));
  }

  handleData(data) {
    const frames = this.parser.feed(data);
    for (const frame of frames) {
      this.stats.framesReceived += 1;
      this.handleFrame(frame);
    }
    return frames.length;
  }

  handleFrame(frame) {
    const assembled = this.assembler.push(frame);
    if (!assembled) {
      return;
    }
    if (assembled.kind === "message") {
      this.stats.messagesReceived += 1;
      if (this.onMessage) {
        this.onMessage({
          opcode: assembled.opcode,
          data: assembled.data,
          text: assembled.text,
          isText: assembled.opcode === WS_OP_TEXT,
        });
      }
      return;
    }
    const control = assembled.frame;
    if (control.opcode === WS_OP_PING) {
      if (this.onPing) this.onPing(control.payload);
      this.pong(control.payload);
    } else if (control.opcode === WS_OP_PONG) {
      if (this.onPong) this.onPong(control.payload);
    } else if (control.opcode === WS_OP_CLOSE) {
      const closeInfo = decodeClosePayload(control.payload);
      if (!this.closeSent) {
        this.closeSent = true;
        this.sendFrame(WS_OP_CLOSE, control.payload);
      }
      this.state = "closed";
      if (this.onClose) this.onClose(closeInfo);
    }
  }
}
