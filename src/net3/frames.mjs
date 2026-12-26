import { ByteWriter, ByteReader, textToBytes, bytesToText } from "./bytes.mjs";
export const FrameType = Object.freeze({
  PADDING: 0, PING: 1, ACK: 2, ACK_ECN: 3, RESET_STREAM: 4, STOP_SENDING: 5,
  CRYPTO: 6, NEW_TOKEN: 7, STREAM: 8, MAX_DATA: 16, MAX_STREAM_DATA: 17,
  MAX_STREAMS_BIDI: 18, MAX_STREAMS_UNI: 19, DATA_BLOCKED: 20,
  STREAM_DATA_BLOCKED: 21, STREAMS_BLOCKED_BIDI: 22, STREAMS_BLOCKED_UNI: 23,
  NEW_CONNECTION_ID: 24, RETIRE_CONNECTION_ID: 25, PATH_CHALLENGE: 26,
  PATH_RESPONSE: 27, CONNECTION_CLOSE: 28, CONNECTION_CLOSE_APP: 29,
  HANDSHAKE_DONE: 30, DATAGRAM: 48, DATAGRAM_LEN: 49,
});
export class FrameError extends Error {
  constructor(message, code = "FRAME_ERROR") {
    super(message);
    this.name = "FrameError";
    this.code = code;
  }
}
export function isStreamFrameType(type) {
  return type >= 8 && type <= 15;
}
export function isAckEliciting(frame) {
  if (frame.type === FrameType.PADDING) return false;
  if (frame.type === FrameType.ACK || frame.type === FrameType.ACK_ECN) return false;
  if (frame.type === FrameType.CONNECTION_CLOSE) return false;
  if (frame.type === FrameType.CONNECTION_CLOSE_APP) return false;
  return true;
}
export function isFlowControlled(frame) {
  return isStreamFrameType(frame.type) || frame.type === FrameType.CRYPTO;
}
export function streamFrameFlags(frame) {
  let flags = 0;
  if (frame.offset && frame.offset > 0) flags |= 4;
  if (frame.data !== undefined && frame.data !== null) flags |= 2;
  if (frame.fin) flags |= 1;
  return flags;
}
export function encodeFrame(frame) {
  const w = new ByteWriter();
  const type = frame.type;
  if (type === FrameType.PADDING) {
    const count = frame.count || 1;
    for (let i = 0; i < count; i++) w.u8(0);
    return w.build();
  }
  if (isStreamFrameType(type) || frame.kind === "STREAM") {
    const flags = streamFrameFlags(frame);
    w.u8(8 | flags);
    w.varint(frame.streamId);
    if (flags & 4) w.varint(frame.offset || 0);
    if (flags & 2) w.bytesField(frame.data || new Uint8Array(0));
    return w.build();
  }
  w.varint(type);
  switch (type) {
    case FrameType.PING:
    case FrameType.HANDSHAKE_DONE:
      break;
    case FrameType.ACK:
    case FrameType.ACK_ECN: {
      const ranges = frame.ranges || [];
      if (ranges.length === 0) throw new FrameError("ACK needs ranges");
      w.varint(ranges[0].largest);
      w.varint(frame.ackDelay || 0);
      w.varint(ranges.length - 1);
      w.varint(ranges[0].largest - ranges[0].smallest);
      for (let i = 1; i < ranges.length; i++) {
        const gap = ranges[i - 1].smallest - ranges[i].largest - 2;
        if (gap < 0) throw new FrameError("ACK ranges overlap or unordered");
        w.varint(gap);
        w.varint(ranges[i].largest - ranges[i].smallest);
      }
      if (type === FrameType.ACK_ECN) {
        w.varint(frame.ect0 || 0);
        w.varint(frame.ect1 || 0);
        w.varint(frame.ecnCe || 0);
      }
      break;
    }
    case FrameType.RESET_STREAM:
      w.varint(frame.streamId); w.varint(frame.errorCode || 0); w.varint(frame.finalSize || 0);
      break;
    case FrameType.STOP_SENDING:
      w.varint(frame.streamId); w.varint(frame.errorCode || 0);
      break;
    case FrameType.CRYPTO:
      w.varint(frame.offset || 0); w.bytesField(frame.data || new Uint8Array(0));
      break;
    case FrameType.NEW_TOKEN:
      w.bytesField(frame.token || new Uint8Array(0));
      break;
    case FrameType.MAX_DATA:
      w.varint(frame.maximum || 0);
      break;
    case FrameType.MAX_STREAM_DATA:
      w.varint(frame.streamId); w.varint(frame.maximum || 0);
      break;
    case FrameType.MAX_STREAMS_BIDI:
    case FrameType.MAX_STREAMS_UNI:
    case FrameType.STREAMS_BLOCKED_BIDI:
    case FrameType.STREAMS_BLOCKED_UNI:
      w.varint(frame.maximum !== undefined ? frame.maximum : frame.limit || 0);
      break;
    case FrameType.DATA_BLOCKED:
      w.varint(frame.limit || 0);
      break;
    case FrameType.STREAM_DATA_BLOCKED:
      w.varint(frame.streamId); w.varint(frame.limit || 0);
      break;
    case FrameType.NEW_CONNECTION_ID: {
      w.varint(frame.sequence || 0);
      w.varint(frame.retirePriorTo || 0);
      const cid = frame.connectionId || new Uint8Array(0);
      w.u8(cid.length);
      w.push(cid);
      const token = frame.statelessResetToken || new Uint8Array(16);
      if (token.length !== 16) throw new FrameError("reset token must be 16 bytes");
      w.push(token);
      break;
    }
    case FrameType.RETIRE_CONNECTION_ID:
      w.varint(frame.sequence || 0);
      break;
    case FrameType.PATH_CHALLENGE:
    case FrameType.PATH_RESPONSE: {
      const data = frame.data || new Uint8Array(8);
      if (data.length !== 8) throw new FrameError("path data must be 8 bytes");
      w.push(data);
      break;
    }
    case FrameType.CONNECTION_CLOSE:
      w.varint(frame.errorCode || 0);
      w.varint(frame.frameType || 0);
      w.bytesField(textToBytes(frame.reason || ""));
      break;
    case FrameType.CONNECTION_CLOSE_APP:
      w.varint(frame.errorCode || 0);
      w.bytesField(textToBytes(frame.reason || ""));
      break;
    case FrameType.DATAGRAM:
      w.push(frame.data || new Uint8Array(0));
      break;
    case FrameType.DATAGRAM_LEN:
      w.bytesField(frame.data || new Uint8Array(0));
      break;
    default:
      throw new FrameError("unknown frame type " + type, "UNKNOWN_FRAME");
  }
  return w.build();
}
export function decodeFrame(reader) {
  const start = reader.offset;
  const type = reader.varint();
  if (type === FrameType.PADDING) {
    let count = 1;
    while (!reader.done && reader.peekU8() === 0) {
      reader.u8();
      count++;
    }
    return { type, kind: "PADDING", count };
  }
  if (isStreamFrameType(type)) {
    const flags = type & 7;
    const streamId = reader.varint();
    const offset = flags & 4 ? reader.varint() : 0;
    const data = flags & 2 ? reader.bytesField() : new Uint8Array(0);
    return { type, kind: "STREAM", streamId, offset, data, fin: Boolean(flags & 1), hasLength: Boolean(flags & 2) };
  }
  switch (type) {
    case FrameType.PING: return { type, kind: "PING" };
    case FrameType.HANDSHAKE_DONE: return { type, kind: "HANDSHAKE_DONE" };
    case FrameType.ACK:
    case FrameType.ACK_ECN: {
      const largest = reader.varint();
      const ackDelay = reader.varint();
      const rangeCount = reader.varint();
      const firstSpan = reader.varint();
      const ranges = [{ largest, smallest: largest - firstSpan }];
      let previousSmallest = ranges[0].smallest;
      for (let i = 0; i < rangeCount; i++) {
        const gap = reader.varint();
        const span = reader.varint();
        const rangeLargest = previousSmallest - gap - 2;
        const rangeSmallest = rangeLargest - span;
        if (rangeSmallest < 0) throw new FrameError("ACK range below zero");
        ranges.push({ largest: rangeLargest, smallest: rangeSmallest });
        previousSmallest = rangeSmallest;
      }
      const frame = { type, kind: "ACK", ackDelay, ranges, largestAcked: largest };
      if (type === FrameType.ACK_ECN) {
        frame.ect0 = reader.varint();
        frame.ect1 = reader.varint();
        frame.ecnCe = reader.varint();
      }
      return frame;
    }
    case FrameType.RESET_STREAM:
      return { type, kind: "RESET_STREAM", streamId: reader.varint(), errorCode: reader.varint(), finalSize: reader.varint() };
    case FrameType.STOP_SENDING:
      return { type, kind: "STOP_SENDING", streamId: reader.varint(), errorCode: reader.varint() };
    case FrameType.CRYPTO: {
      const offset = reader.varint();
      const data = reader.bytesField();
      return { type, kind: "CRYPTO", offset, data };
    }
    case FrameType.NEW_TOKEN:
      return { type, kind: "NEW_TOKEN", token: reader.bytesField() };
    case FrameType.MAX_DATA:
      return { type, kind: "MAX_DATA", maximum: reader.varint() };
    case FrameType.MAX_STREAM_DATA: {
      const streamId = reader.varint();
      return { type, kind: "MAX_STREAM_DATA", streamId, maximum: reader.varint() };
    }
    case FrameType.MAX_STREAMS_BIDI:
      return { type, kind: "MAX_STREAMS_BIDI", maximum: reader.varint() };
    case FrameType.MAX_STREAMS_UNI:
      return { type, kind: "MAX_STREAMS_UNI", maximum: reader.varint() };
    case FrameType.DATA_BLOCKED:
      return { type, kind: "DATA_BLOCKED", limit: reader.varint() };
    case FrameType.STREAM_DATA_BLOCKED: {
      const streamId = reader.varint();
      return { type, kind: "STREAM_DATA_BLOCKED", streamId, limit: reader.varint() };
    }
    case FrameType.STREAMS_BLOCKED_BIDI:
      return { type, kind: "STREAMS_BLOCKED_BIDI", limit: reader.varint() };
    case FrameType.STREAMS_BLOCKED_UNI:
      return { type, kind: "STREAMS_BLOCKED_UNI", limit: reader.varint() };
    case FrameType.NEW_CONNECTION_ID: {
      const sequence = reader.varint();
      const retirePriorTo = reader.varint();
      const cidLength = reader.u8();
      const connectionId = reader.bytes(cidLength);
      const statelessResetToken = reader.bytes(16);
      return { type, kind: "NEW_CONNECTION_ID", sequence, retirePriorTo, connectionId, statelessResetToken };
    }
    case FrameType.RETIRE_CONNECTION_ID:
      return { type, kind: "RETIRE_CONNECTION_ID", sequence: reader.varint() };
    case FrameType.PATH_CHALLENGE:
      return { type, kind: "PATH_CHALLENGE", data: reader.bytes(8) };
    case FrameType.PATH_RESPONSE:
      return { type, kind: "PATH_RESPONSE", data: reader.bytes(8) };
    case FrameType.CONNECTION_CLOSE: {
      const errorCode = reader.varint();
      const frameType = reader.varint();
      const reason = bytesToText(reader.bytesField());
      return { type, kind: "CONNECTION_CLOSE", errorCode, frameType, reason };
    }
    case FrameType.CONNECTION_CLOSE_APP: {
      const errorCode = reader.varint();
      const reason = bytesToText(reader.bytesField());
      return { type, kind: "CONNECTION_CLOSE", errorCode, reason, application: true };
    }
    case FrameType.DATAGRAM:
      return { type, kind: "DATAGRAM", data: reader.rest() };
    case FrameType.DATAGRAM_LEN:
      return { type, kind: "DATAGRAM", data: reader.bytesField() };
    default:
      reader.offset = start;
      throw new FrameError("unknown frame type " + type, "UNKNOWN_FRAME");
  }
}
export function encodeFrames(frames) {
  const w = new ByteWriter();
  for (const frame of frames) w.push(encodeFrame(frame));
  return w.build();
}
export function decodeFrames(bytes) {
  const reader = new ByteReader(bytes);
  const frames = [];
  while (!reader.done) frames.push(decodeFrame(reader));
  return frames;
}
export function frameEncodedSize(frame) {
  return encodeFrame(frame).length;
}
export function framesEncodedSize(frames) {
  let total = 0;
  for (const frame of frames) total += frameEncodedSize(frame);
  return total;
}
export function makePing() { return { type: FrameType.PING, kind: "PING" }; }
export function makePadding(count) { return { type: FrameType.PADDING, kind: "PADDING", count }; }
export function makeStreamFrame(streamId, offset, data, fin = false) {
  return { type: FrameType.STREAM, kind: "STREAM", streamId, offset, data, fin };
}
export function makeCryptoFrame(offset, data) {
  return { type: FrameType.CRYPTO, kind: "CRYPTO", offset, data };
}
export function makeAckFrame(ranges, ackDelay = 0, ecn = null) {
  if (ecn) return { type: FrameType.ACK_ECN, kind: "ACK", ranges, ackDelay, ect0: ecn.ect0 || 0, ect1: ecn.ect1 || 0, ecnCe: ecn.ecnCe || 0 };
  return { type: FrameType.ACK, kind: "ACK", ranges, ackDelay };
}
export function makeMaxData(maximum) { return { type: FrameType.MAX_DATA, kind: "MAX_DATA", maximum }; }
export function makeMaxStreamData(streamId, maximum) {
  return { type: FrameType.MAX_STREAM_DATA, kind: "MAX_STREAM_DATA", streamId, maximum };
}
export function makeResetStream(streamId, errorCode, finalSize) {
  return { type: FrameType.RESET_STREAM, kind: "RESET_STREAM", streamId, errorCode, finalSize };
}
export function makeStopSending(streamId, errorCode) {
  return { type: FrameType.STOP_SENDING, kind: "STOP_SENDING", streamId, errorCode };
}
export function makeConnectionClose(errorCode, reason, frameType = 0) {
  return { type: FrameType.CONNECTION_CLOSE, kind: "CONNECTION_CLOSE", errorCode, reason, frameType };
}
export function makePathChallenge(data) { return { type: FrameType.PATH_CHALLENGE, kind: "PATH_CHALLENGE", data }; }
export function makePathResponse(data) { return { type: FrameType.PATH_RESPONSE, kind: "PATH_RESPONSE", data }; }
export function makeNewConnectionId(sequence, retirePriorTo, connectionId, statelessResetToken) {
  return { type: FrameType.NEW_CONNECTION_ID, kind: "NEW_CONNECTION_ID", sequence, retirePriorTo, connectionId, statelessResetToken };
}
export function makeDatagramFrame(data, withLength = true) {
  return { type: withLength ? FrameType.DATAGRAM_LEN : FrameType.DATAGRAM, kind: "DATAGRAM", data };
}
export function summarizeFrames(frames) {
  const summary = {};
  for (const frame of frames) {
    const key = frame.kind || String(frame.type);
    summary[key] = (summary[key] || 0) + 1;
  }
  return summary;
}
export function validateFrame(frame) {
  if (!frame || typeof frame.type !== "number") throw new FrameError("frame missing type");
  if (frame.kind === "STREAM" && frame.streamId === undefined) throw new FrameError("stream frame missing id");
  if (frame.kind === "ACK" && (!frame.ranges || frame.ranges.length === 0)) throw new FrameError("ack missing ranges");
  encodeFrame(frame);
  return true;
}
