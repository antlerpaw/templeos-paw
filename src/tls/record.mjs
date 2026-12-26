import {
  ByteReader,
  ByteWriter,
  assertBytes,
  assertRange,
  cloneBytes,
  concatBytes,
  fail,
} from "./bytes.mjs";
import { AeadContext } from "./chacha.mjs";
import { AlertDescription, parseAlert } from "./handshake.mjs";

export const ContentType = {
  CHANGE_CIPHER_SPEC: 20,
  ALERT: 21,
  HANDSHAKE: 22,
  APPLICATION_DATA: 23,
};
export const MAX_PLAINTEXT_FRAGMENT = 16384;
export const MAX_CIPHERTEXT_FRAGMENT = 16640;
export const RECORD_HEADER_LENGTH = 5;
export function contentTypeName(type) {
  for (const [name, value] of Object.entries(ContentType)) {
    if (value === type) {
      return name.toLowerCase();
    }
  }
  return `content_type_${type}`;
}
export function encodeRecordHeader(type, length, version = 0x0303) {
  assertRange(type, 0, 255, "content type");
  assertRange(length, 0, 65535, "record length");
  assertRange(version, 0, 65535, "record version");
  const writer = new ByteWriter();
  writer.writeByte(type);
  writer.writeU16(version);
  writer.writeU16(length);
  return writer.build();
}
export function encodePlaintextRecord(type, fragment, version = 0x0303) {
  assertBytes(fragment, "record fragment");
  if (fragment.length > MAX_PLAINTEXT_FRAGMENT) {
    fail("plaintext record fragment exceeds 16384 bytes", AlertDescription.RECORD_OVERFLOW);
  }
  return concatBytes([encodeRecordHeader(type, fragment.length, version), fragment]);
}
export function encodeHandshakeRecord(handshakeMessage) {
  return encodePlaintextRecord(ContentType.HANDSHAKE, handshakeMessage);
}
export function encodeAlertRecord(level, description) {
  return encodePlaintextRecord(ContentType.ALERT, Uint8Array.of(level, description));
}
export function encodeChangeCipherSpecRecord() {
  return encodePlaintextRecord(ContentType.CHANGE_CIPHER_SPEC, Uint8Array.of(1));
}
export function parseRecordHeader(bytes) {
  assertBytes(bytes, "record header");
  if (bytes.length < RECORD_HEADER_LENGTH) {
    fail("record header is truncated", AlertDescription.DECODE_ERROR);
  }
  const reader = new ByteReader(bytes.subarray(0, RECORD_HEADER_LENGTH), "record header");
  const type = reader.readByte("content type");
  const version = reader.readU16("record version");
  const length = reader.readU16("record length");
  return { type, version, length };
}
export function validateRecordHeader(header, encrypted) {
  if (!Object.values(ContentType).includes(header.type)) {
    fail(`unknown record content type ${header.type}`, AlertDescription.UNEXPECTED_MESSAGE);
  }
  if (header.version !== 0x0301 && header.version !== 0x0303) {
    fail(`unsupported record version ${header.version}`, AlertDescription.PROTOCOL_VERSION);
  }
  if (encrypted) {
    if (header.type !== ContentType.APPLICATION_DATA) {
      fail("encrypted record outer type must be application_data", AlertDescription.UNEXPECTED_MESSAGE);
    }
    if (header.length > MAX_CIPHERTEXT_FRAGMENT) {
      fail("ciphertext record exceeds maximum length", AlertDescription.RECORD_OVERFLOW);
    }
    if (header.length < 17) {
      fail("ciphertext record is too short for inner type and tag", AlertDescription.DECODE_ERROR);
    }
  } else if (header.length > MAX_PLAINTEXT_FRAGMENT) {
    fail("plaintext record exceeds maximum length", AlertDescription.RECORD_OVERFLOW);
  }
  return header;
}
export class RecordReader {
  constructor() {
    this.buffer = new Uint8Array(0);
  }
  get bufferedLength() {
    return this.buffer.length;
  }
  push(bytes) {
    assertBytes(bytes, "record bytes");
    this.buffer = concatBytes([this.buffer, bytes]);
    return this;
  }
  hasCompleteRecord() {
    if (this.buffer.length < RECORD_HEADER_LENGTH) {
      return false;
    }
    const header = parseRecordHeader(this.buffer);
    return this.buffer.length >= RECORD_HEADER_LENGTH + header.length;
  }
  nextRecord() {
    if (!this.hasCompleteRecord()) {
      return null;
    }
    const header = parseRecordHeader(this.buffer);
    const totalLength = RECORD_HEADER_LENGTH + header.length;
    const raw = this.buffer.slice(0, totalLength);
    const fragment = this.buffer.slice(RECORD_HEADER_LENGTH, totalLength);
    this.buffer = this.buffer.slice(totalLength);
    return { header, fragment, raw };
  }
  drainRecords() {
    const records = [];
    while (true) {
      const record = this.nextRecord();
      if (record === null) {
        break;
      }
      records.push(record);
      if (records.length > 10000) {
        fail("too many records in one drain", AlertDescription.RECORD_OVERFLOW);
      }
    }
    return records;
  }
  ensureEmpty(what = "record stream") {
    if (this.buffer.length !== 0) {
      fail(`${what} has ${this.buffer.length} trailing bytes`, AlertDescription.DECODE_ERROR);
    }
  }
  clear() {
    this.buffer = new Uint8Array(0);
  }
}
export function splitRecords(bytes) {
  const reader = new RecordReader();
  reader.push(bytes);
  const records = reader.drainRecords();
  reader.ensureEmpty("record bytes");
  return records;
}
export function protectRecord(aeadContext, innerType, plaintext, paddingLength = 0) {
  if (!(aeadContext instanceof AeadContext)) {
    fail("protectRecord needs an AeadContext");
  }
  assertRange(innerType, 0, 255, "inner content type");
  assertBytes(plaintext, "plaintext");
  assertRange(paddingLength, 0, MAX_PLAINTEXT_FRAGMENT, "padding length");
  if (plaintext.length + 1 + paddingLength > MAX_PLAINTEXT_FRAGMENT) {
    fail("protected record plaintext exceeds maximum", AlertDescription.RECORD_OVERFLOW);
  }
  const innerPlaintext = concatBytes([
    plaintext,
    Uint8Array.of(innerType),
    new Uint8Array(paddingLength),
  ]);
  const ciphertextLength = innerPlaintext.length + 16;
  const header = encodeRecordHeader(ContentType.APPLICATION_DATA, ciphertextLength, 0x0303);
  const sealed = aeadContext.seal(innerPlaintext, header);
  return concatBytes([header, sealed.ciphertext, sealed.tag]);
}
export function unprotectRecord(aeadContext, record) {
  if (!(aeadContext instanceof AeadContext)) {
    fail("unprotectRecord needs an AeadContext");
  }
  const header = record.header;
  const fragment = record.fragment;
  validateRecordHeader(header, true);
  const headerBytes = encodeRecordHeader(header.type, header.length, header.version);
  const innerPlaintext = aeadContext.openCombined(fragment, headerBytes);
  let end = innerPlaintext.length;
  while (end > 0 && innerPlaintext[end - 1] === 0) {
    end--;
  }
  if (end === 0) {
    fail("protected record has no inner content type", AlertDescription.DECODE_ERROR);
  }
  const innerType = innerPlaintext[end - 1];
  const content = innerPlaintext.slice(0, end - 1);
  if (!Object.values(ContentType).includes(innerType)) {
    fail(`unknown inner content type ${innerType}`, AlertDescription.UNEXPECTED_MESSAGE);
  }
  if (innerType === ContentType.CHANGE_CIPHER_SPEC) {
    fail("change cipher spec must not be encrypted", AlertDescription.UNEXPECTED_MESSAGE);
  }
  return { innerType, content, paddingLength: innerPlaintext.length - end };
}
export function fragmentPlaintext(type, data, maxFragment = MAX_PLAINTEXT_FRAGMENT) {
  assertBytes(data, "data");
  assertRange(maxFragment, 1, MAX_PLAINTEXT_FRAGMENT, "max fragment");
  const records = [];
  if (data.length === 0) {
    records.push(encodePlaintextRecord(type, new Uint8Array(0)));
    return records;
  }
  let offset = 0;
  while (offset < data.length) {
    const take = Math.min(maxFragment, data.length - offset);
    records.push(encodePlaintextRecord(type, data.subarray(offset, offset + take)));
    offset += take;
  }
  return records;
}
export function fragmentProtected(aeadContext, innerType, data, maxFragment = MAX_PLAINTEXT_FRAGMENT - 1) {
  assertBytes(data, "data");
  assertRange(maxFragment, 1, MAX_PLAINTEXT_FRAGMENT - 1, "max fragment");
  const records = [];
  if (data.length === 0) {
    records.push(protectRecord(aeadContext, innerType, new Uint8Array(0)));
    return records;
  }
  let offset = 0;
  while (offset < data.length) {
    const take = Math.min(maxFragment, data.length - offset);
    records.push(protectRecord(aeadContext, innerType, data.subarray(offset, offset + take)));
    offset += take;
  }
  return records;
}
export class HandshakeReassembler {
  constructor(maxMessageLength = 1048576) {
    assertRange(maxMessageLength, 1024, 16777216, "max message length");
    this.buffer = new Uint8Array(0);
    this.maxMessageLength = maxMessageLength;
  }
  get bufferedLength() {
    return this.buffer.length;
  }
  push(bytes) {
    assertBytes(bytes, "handshake bytes");
    this.buffer = concatBytes([this.buffer, bytes]);
    if (this.buffer.length > this.maxMessageLength + 4) {
      fail("handshake reassembly buffer exceeds maximum", AlertDescription.RECORD_OVERFLOW);
    }
    const messages = [];
    while (this.buffer.length >= 4) {
      const bodyLength = (this.buffer[1] << 16) | (this.buffer[2] << 8) | this.buffer[3];
      if (bodyLength > this.maxMessageLength) {
        fail("handshake message exceeds maximum length", AlertDescription.RECORD_OVERFLOW);
      }
      const totalLength = 4 + bodyLength;
      if (this.buffer.length < totalLength) {
        break;
      }
      messages.push(this.buffer.slice(0, totalLength));
      this.buffer = this.buffer.slice(totalLength);
    }
    return messages;
  }
  ensureEmpty() {
    if (this.buffer.length !== 0) {
      fail("incomplete handshake message remains buffered", AlertDescription.DECODE_ERROR);
    }
  }
  clear() {
    this.buffer = new Uint8Array(0);
  }
}
export function decodePlaintextRecordContent(record) {
  validateRecordHeader(record.header, false);
  if (record.header.type === ContentType.ALERT) {
    return { type: record.header.type, alert: parseAlert(record.fragment) };
  }
  if (record.header.type === ContentType.CHANGE_CIPHER_SPEC) {
    if (record.fragment.length !== 1 || record.fragment[0] !== 1) {
      fail("invalid change cipher spec record", AlertDescription.DECODE_ERROR);
    }
    return { type: record.header.type, changeCipherSpec: true };
  }
  return { type: record.header.type, content: cloneBytes(record.fragment) };
}
export function isAlertRecord(record) {
  return record.header.type === ContentType.ALERT;
}
export function isHandshakeRecord(record) {
  return record.header.type === ContentType.HANDSHAKE;
}
export function isApplicationDataRecord(record) {
  return record.header.type === ContentType.APPLICATION_DATA;
}
