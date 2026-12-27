import { randomBytes } from "node:crypto";
import {
  CLOSE_CODE,
  MAX_CLOSE_REASON_BYTES,
  MAX_CONTROL_PAYLOAD,
  OPCODE,
  assertOpcode,
  assertSendableCloseCode,
  isControlOpcode,
  isValidCloseCode,
  opcodeName,
  protocolError,
  toBuffer,
  tooBigError,
} from "./constants.mjs";
import { assertValidUtf8, decodeUtf8Strict, encodeUtf8, truncateUtf8 } from "./utf8.mjs";
export function generateMaskKey() {
  return randomBytes(4);
}
export function isValidMaskKey(key) {
  return Buffer.isBuffer(key) && key.length === 4;
}
export function applyMask(payload, maskKey, offset = 0) {
  const buffer = toBuffer(payload);
  if (!isValidMaskKey(maskKey)) throw protocolError("masking key must be exactly 4 bytes");
  const out = Buffer.alloc(buffer.length);
  for (let i = 0; i < buffer.length; i += 1) {
    out[i] = buffer[i] ^ maskKey[(i + offset) % 4];
  }
  return out;
}
export function applyMaskInPlace(buffer, maskKey, offset = 0) {
  if (!Buffer.isBuffer(buffer)) throw new TypeError("applyMaskInPlace expects a Buffer");
  if (!isValidMaskKey(maskKey)) throw protocolError("masking key must be exactly 4 bytes");
  for (let i = 0; i < buffer.length; i += 1) {
    buffer[i] ^= maskKey[(i + offset) % 4];
  }
  return buffer;
}
export function headerLengthFor(payloadLength, masked) {
  let length = 2;
  if (payloadLength >= 126 && payloadLength <= 65535) length += 2;
  else if (payloadLength > 65535) length += 8;
  if (masked) length += 4;
  return length;
}
export function encodePayloadLength(length) {
  if (!Number.isSafeInteger(length) || length < 0) throw protocolError(`invalid payload length ${length}`);
  if (length < 126) return Buffer.from([length]);
  if (length <= 65535) {
    const out = Buffer.alloc(3);
    out[0] = 126;
    out.writeUInt16BE(length, 1);
    return out;
  }
  const out = Buffer.alloc(9);
  out[0] = 127;
  out.writeBigUInt64BE(BigInt(length), 1);
  return out;
}
export function validateFrameShape(frame) {
  const fin = frame.fin !== false;
  const rsv1 = Boolean(frame.rsv1);
  const rsv2 = Boolean(frame.rsv2);
  const rsv3 = Boolean(frame.rsv3);
  const opcode = frame.opcode;
  assertOpcode(opcode);
  if (rsv2 || rsv3) throw protocolError("RSV2 and RSV3 must be zero without an extension");
  if (rsv1 && opcode === OPCODE.CONTINUATION) throw protocolError("RSV1 must not be set on continuation frames");
  if (rsv1 && isControlOpcode(opcode)) throw protocolError("RSV1 must not be set on control frames");
  const payload = toBuffer(frame.payload ?? Buffer.alloc(0));
  if (isControlOpcode(opcode)) {
    if (!fin) throw protocolError("control frames must not be fragmented");
    if (payload.length > MAX_CONTROL_PAYLOAD) throw protocolError("control frame payload exceeds 125 bytes");
  }
  return { fin, rsv1, rsv2, rsv3, opcode, payload };
}
export function encodeFrame(frame = {}) {
  const shape = validateFrameShape(frame);
  const masked = Boolean(frame.mask);
  let maskKey = frame.maskKey ?? null;
  if (masked && maskKey === null) maskKey = generateMaskKey();
  if (masked && !isValidMaskKey(maskKey)) throw protocolError("masking key must be exactly 4 bytes");
  if (!masked && maskKey !== null && frame.maskKey !== undefined) {
    maskKey = null;
  }
  const first = (shape.fin ? 0x80 : 0x00) | (shape.rsv1 ? 0x40 : 0x00) | shape.opcode;
  const lengthBytes = encodePayloadLength(shape.payload.length);
  const secondBase = lengthBytes[0];
  const header = Buffer.alloc(1 + lengthBytes.length + (masked ? 4 : 0));
  header[0] = first;
  header[1] = (masked ? 0x80 : 0x00) | secondBase;
  if (lengthBytes.length > 1) lengthBytes.copy(header, 2, 1);
  let body = shape.payload;
  if (masked) {
    maskKey.copy(header, 1 + lengthBytes.length);
    body = applyMask(shape.payload, maskKey);
  }
  return Buffer.concat([header, body]);
}
export function encodeTextFrame(text, options = {}) {
  return encodeFrame({ ...options, opcode: OPCODE.TEXT, payload: encodeUtf8(String(text)) });
}
export function encodeBinaryFrame(data, options = {}) {
  return encodeFrame({ ...options, opcode: OPCODE.BINARY, payload: toBuffer(data) });
}
export function encodePingFrame(payload = Buffer.alloc(0), options = {}) {
  return encodeFrame({ ...options, fin: true, opcode: OPCODE.PING, payload: toBuffer(payload) });
}
export function encodePongFrame(payload = Buffer.alloc(0), options = {}) {
  return encodeFrame({ ...options, fin: true, opcode: OPCODE.PONG, payload: toBuffer(payload) });
}
export function buildClosePayload(code = CLOSE_CODE.NORMAL, reason = "") {
  if (code === null || code === undefined) return Buffer.alloc(0);
  assertSendableCloseCode(code);
  const reasonBytes = truncateUtf8(encodeUtf8(String(reason ?? "")), MAX_CLOSE_REASON_BYTES);
  const payload = Buffer.alloc(2 + reasonBytes.length);
  payload.writeUInt16BE(code, 0);
  reasonBytes.copy(payload, 2);
  return payload;
}
export function encodeCloseFrame(code = CLOSE_CODE.NORMAL, reason = "", options = {}) {
  return encodeFrame({ ...options, fin: true, opcode: OPCODE.CLOSE, payload: buildClosePayload(code, reason) });
}
export function parseClosePayload(payload) {
  const buffer = toBuffer(payload);
  if (buffer.length === 0) return { code: CLOSE_CODE.NO_STATUS, reason: "", hasCode: false };
  if (buffer.length === 1) throw protocolError("close frame payload of 1 byte is invalid");
  const code = buffer.readUInt16BE(0);
  if (!isValidCloseCode(code) || code === 1005 || code === 1006 || code === 1015 || code === 1004) {
    throw protocolError(`invalid close code on wire: ${code}`);
  }
  const reasonBytes = buffer.subarray(2);
  assertValidUtf8(reasonBytes, "close reason");
  return { code, reason: reasonBytes.toString("utf8"), hasCode: true };
}
export function tryParseClosePayload(payload) {
  try {
    return { ok: true, ...parseClosePayload(payload) };
  } catch (error) {
    return { ok: false, code: CLOSE_CODE.PROTOCOL_ERROR, reason: "", error };
  }
}
export function decodeFrame(buffer, options = {}) {
  const data = toBuffer(buffer);
  const maxPayload = options.maxPayload ?? Number.MAX_SAFE_INTEGER;
  if (data.length < 2) return null;
  const first = data[0];
  const second = data[1];
  const fin = (first & 0x80) !== 0;
  const rsv1 = (first & 0x40) !== 0;
  const rsv2 = (first & 0x20) !== 0;
  const rsv3 = (first & 0x10) !== 0;
  const opcode = first & 0x0f;
  const masked = (second & 0x80) !== 0;
  const lengthCode = second & 0x7f;
  assertOpcode(opcode);
  if (rsv2 || rsv3) throw protocolError("RSV2 and RSV3 must be zero");
  if (rsv1 && !options.allowRsv1) throw protocolError("RSV1 set without negotiated permessage-deflate");
  if (rsv1 && opcode === OPCODE.CONTINUATION) throw protocolError("RSV1 on continuation frame");
  if (options.expectMask === true && !masked) throw protocolError("expected a masked frame from client");
  if (options.expectMask === false && masked) throw protocolError("server frames must not be masked");
  let offset = 2;
  let payloadLength = lengthCode;
  if (lengthCode === 126) {
    if (data.length < offset + 2) return null;
    payloadLength = data.readUInt16BE(offset);
    offset += 2;
    if (payloadLength < 126) throw protocolError("non-minimal payload length encoding (126 form)");
  } else if (lengthCode === 127) {
    if (data.length < offset + 8) return null;
    const bigLength = data.readBigUInt64BE(offset);
    offset += 8;
    if ((bigLength & (1n << 63n)) !== 0n) throw protocolError("payload length most significant bit must be zero");
    if (bigLength > BigInt(Number.MAX_SAFE_INTEGER)) throw tooBigError("payload length exceeds safe integer range");
    payloadLength = Number(bigLength);
    if (payloadLength <= 65535) throw protocolError("non-minimal payload length encoding (127 form)");
  }
  if (isControlOpcode(opcode)) {
    if (!fin) throw protocolError("fragmented control frame");
    if (payloadLength > MAX_CONTROL_PAYLOAD) throw protocolError("control frame payload exceeds 125 bytes");
  }
  if (payloadLength > maxPayload) {
    throw tooBigError(`frame payload ${payloadLength} exceeds limit ${maxPayload}`);
  }
  let maskKey = null;
  if (masked) {
    if (data.length < offset + 4) return null;
    maskKey = Buffer.from(data.subarray(offset, offset + 4));
    offset += 4;
  }
  if (data.length < offset + payloadLength) return null;
  let payload = Buffer.from(data.subarray(offset, offset + payloadLength));
  if (masked) payload = applyMask(payload, maskKey);
  const frame = {
    fin,
    rsv1,
    rsv2,
    rsv3,
    opcode,
    opcodeName: opcodeName(opcode),
    masked,
    maskKey,
    payload,
    payloadLength,
    headerLength: offset,
  };
  return { frame, bytesConsumed: offset + payloadLength };
}
export class FrameParser {
  constructor(options = {}) {
    this.options = { ...options };
    this.buffer = Buffer.alloc(0);
    this.framesParsed = 0;
    this.bytesReceived = 0;
    this.failed = null;
  }
  get bufferedBytes() {
    return this.buffer.length;
  }
  setExpectMask(value) {
    this.options.expectMask = value;
    return this;
  }
  setAllowRsv1(value) {
    this.options.allowRsv1 = Boolean(value);
    return this;
  }
  reset() {
    this.buffer = Buffer.alloc(0);
    this.framesParsed = 0;
    this.bytesReceived = 0;
    this.failed = null;
    return this;
  }
  push(chunk) {
    if (this.failed) throw this.failed;
    const incoming = toBuffer(chunk);
    this.bytesReceived += incoming.length;
    this.buffer = this.buffer.length === 0 ? Buffer.from(incoming) : Buffer.concat([this.buffer, incoming]);
    const frames = [];
    try {
      for (;;) {
        if (this.buffer.length === 0) break;
        const decoded = decodeFrame(this.buffer, this.options);
        if (decoded === null) break;
        frames.push(decoded.frame);
        this.framesParsed += 1;
        this.buffer = Buffer.from(this.buffer.subarray(decoded.bytesConsumed));
      }
    } catch (error) {
      this.failed = error;
      throw error;
    }
    const maxBuffered = this.options.maxBufferedBytes ?? 16777216;
    if (this.buffer.length > maxBuffered) {
      this.failed = tooBigError(`parser buffer ${this.buffer.length} exceeds ${maxBuffered}`);
      throw this.failed;
    }
    return frames;
  }
  snapshot() {
    return {
      bufferedBytes: this.buffer.length,
      framesParsed: this.framesParsed,
      bytesReceived: this.bytesReceived,
      failed: this.failed ? this.failed.message : null,
    };
  }
}
export function fragmentPayload(payload, fragmentSize) {
  const buffer = toBuffer(payload);
  if (!Number.isInteger(fragmentSize) || fragmentSize <= 0) throw new RangeError("fragmentSize must be positive");
  if (buffer.length === 0) return [Buffer.alloc(0)];
  const parts = [];
  for (let offset = 0; offset < buffer.length; offset += fragmentSize) {
    parts.push(Buffer.from(buffer.subarray(offset, Math.min(offset + fragmentSize, buffer.length))));
  }
  return parts;
}
export function encodeFragmentedMessage(opcode, payload, options = {}) {
  if (opcode !== OPCODE.TEXT && opcode !== OPCODE.BINARY) {
    throw protocolError("only text and binary messages can be fragmented");
  }
  const fragmentSize = options.fragmentSize ?? 65536;
  const parts = fragmentPayload(payload, fragmentSize);
  const frames = [];
  for (let i = 0; i < parts.length; i += 1) {
    const isFirst = i === 0;
    const isLast = i === parts.length - 1;
    frames.push(encodeFrame({
      fin: isLast,
      rsv1: isFirst && Boolean(options.rsv1),
      opcode: isFirst ? opcode : OPCODE.CONTINUATION,
      payload: parts[i],
      mask: options.mask,
      maskKey: options.maskKey,
    }));
  }
  return frames;
}
export function describeFrame(frame) {
  const parts = [];
  parts.push(frame.fin ? "fin" : "fragment");
  if (frame.rsv1) parts.push("rsv1");
  parts.push(opcodeName(frame.opcode));
  parts.push(`${frame.payload?.length ?? frame.payloadLength ?? 0}B`);
  parts.push(frame.masked ? "masked" : "unmasked");
  return parts.join(" ");
}
export function frameToHex(frameBuffer) {
  return toBuffer(frameBuffer).toString("hex");
}
export function parseFrameHex(hex) {
  const cleaned = String(hex).replace(/\s+/g, "");
  if (cleaned.length % 2 !== 0) throw protocolError("hex frame must have even length");
  if (!/^[0-9a-fA-F]*$/.test(cleaned)) throw protocolError("hex frame contains non-hex characters");
  return Buffer.from(cleaned, "hex");
}
export class MessageReassembler {
  constructor(options = {}) {
    this.maxMessageSize = options.maxMessageSize ?? 4194304;
    this.maxFragments = options.maxFragments ?? 1024;
    this.reset();
  }
  reset() {
    this.active = false;
    this.opcode = null;
    this.chunks = [];
    this.totalBytes = 0;
    this.fragmentCount = 0;
    this.compressed = false;
    return this;
  }
  get inProgress() {
    return this.active;
  }
  push(frame) {
    if (isControlOpcode(frame.opcode)) {
      return { kind: "control", frame };
    }
    if (frame.opcode === OPCODE.TEXT || frame.opcode === OPCODE.BINARY) {
      if (this.active) throw protocolError("new data frame before fragmented message finished");
      if (frame.fin) {
        this.checkSize(frame.payload.length);
        return {
          kind: "message",
          opcode: frame.opcode,
          payload: Buffer.from(frame.payload),
          compressed: Boolean(frame.rsv1),
          fragments: 1,
        };
      }
      this.active = true;
      this.opcode = frame.opcode;
      this.compressed = Boolean(frame.rsv1);
      this.chunks = [Buffer.from(frame.payload)];
      this.totalBytes = frame.payload.length;
      this.fragmentCount = 1;
      this.checkSize(this.totalBytes);
      return { kind: "fragment", fragments: 1, totalBytes: this.totalBytes };
    }
    if (frame.opcode === OPCODE.CONTINUATION) {
      if (!this.active) throw protocolError("continuation frame without a fragmented message");
      if (frame.rsv1) throw protocolError("RSV1 on continuation frame");
      this.fragmentCount += 1;
      if (this.fragmentCount > this.maxFragments) {
        throw tooBigError(`fragment count exceeds ${this.maxFragments}`);
      }
      this.chunks.push(Buffer.from(frame.payload));
      this.totalBytes += frame.payload.length;
      this.checkSize(this.totalBytes);
      if (!frame.fin) {
        return { kind: "fragment", fragments: this.fragmentCount, totalBytes: this.totalBytes };
      }
      const message = {
        kind: "message",
        opcode: this.opcode,
        payload: Buffer.concat(this.chunks, this.totalBytes),
        compressed: this.compressed,
        fragments: this.fragmentCount,
      };
      this.reset();
      return message;
    }
    throw protocolError(`unexpected opcode ${frame.opcode}`);
  }
  checkSize(size) {
    if (size > this.maxMessageSize) {
      throw tooBigError(`message size ${size} exceeds ${this.maxMessageSize}`);
    }
  }
  snapshot() {
    return {
      active: this.active,
      opcode: this.opcode,
      totalBytes: this.totalBytes,
      fragmentCount: this.fragmentCount,
      compressed: this.compressed,
    };
  }
}
export function reassembleFrames(frames, options = {}) {
  const reassembler = new MessageReassembler(options);
  const messages = [];
  const controls = [];
  for (const frame of frames) {
    const result = reassembler.push(frame);
    if (result.kind === "message") messages.push(result);
    if (result.kind === "control") controls.push(result.frame);
  }
  if (reassembler.inProgress) throw protocolError("incomplete fragmented message");
  return { messages, controls };
}
export function textPayloadToString(payload) {
  return decodeUtf8Strict(payload);
}
export function isEmptyFrame(frame) {
  return !frame.payload || frame.payload.length === 0;
}
export function cloneFrame(frame) {
  return {
    ...frame,
    payload: frame.payload ? Buffer.from(frame.payload) : Buffer.alloc(0),
    maskKey: frame.maskKey ? Buffer.from(frame.maskKey) : null,
  };
}
export const RFC6455_EXAMPLES = Object.freeze({
  unmaskedTextHello: "810548656c6c6f",
  maskedTextHello: "818537fa213d7f9f4d5158",
  fragmentedHelloFirst: "010348656c",
  fragmentedHelloSecond: "80026c6f",
  pingHello: "890548656c6c6f",
  pongHello: "8a0548656c6c6f",
});
export function verifyRfcExamples() {
  const failures = [];
  const unmasked = encodeTextFrame("Hello");
  if (unmasked.toString("hex") !== RFC6455_EXAMPLES.unmaskedTextHello) failures.push("unmasked hello");
  const masked = encodeTextFrame("Hello", { mask: true, maskKey: Buffer.from([0x37, 0xfa, 0x21, 0x3d]) });
  if (masked.toString("hex") !== RFC6455_EXAMPLES.maskedTextHello) failures.push("masked hello");
  const ping = encodePingFrame(Buffer.from("Hello"));
  if (ping.toString("hex") !== RFC6455_EXAMPLES.pingHello) failures.push("ping hello");
  const decoded = decodeFrame(parseFrameHex(RFC6455_EXAMPLES.maskedTextHello), { expectMask: true });
  if (decoded.frame.payload.toString("utf8") !== "Hello") failures.push("decode masked hello");
  return { ok: failures.length === 0, failures };
}
