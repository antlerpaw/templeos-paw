import {
  ByteReader,
  assertBytes,
  assertRange,
  bigIntToBytesBE,
  bytesToBigIntBE,
  cloneBytes,
  concatBytes,
  fail,
  utf8Decode,
  utf8Encode,
} from "./bytes.mjs";

export const Asn1Tag = {
  BOOLEAN: 1,
  INTEGER: 2,
  BIT_STRING: 3,
  OCTET_STRING: 4,
  NULL: 5,
  OID: 6,
  UTF8_STRING: 12,
  SEQUENCE: 16,
  SET: 17,
  PRINTABLE_STRING: 19,
  TELETEX_STRING: 20,
  IA5_STRING: 22,
  UTC_TIME: 23,
  GENERALIZED_TIME: 24,
  VISIBLE_STRING: 26,
  BMP_STRING: 30,
};
export const Asn1Class = {
  UNIVERSAL: 0,
  APPLICATION: 1,
  CONTEXT: 2,
  PRIVATE: 3,
};
export function encodeDerLength(length) {
  assertRange(length, 0, 16777215, "der length");
  if (length < 128) {
    return Uint8Array.of(length);
  }
  const bytes = [];
  let rest = length;
  while (rest > 0) {
    bytes.unshift(rest & 255);
    rest >>= 8;
  }
  return Uint8Array.of(128 | bytes.length, ...bytes);
}
export function decodeDerLength(reader) {
  const first = reader.readByte("der length");
  if (first < 128) {
    return first;
  }
  const count = first & 127;
  if (count === 0) {
    fail("indefinite der length is not allowed", 50);
  }
  if (count > 4) {
    fail("der length uses too many bytes", 50);
  }
  const bytes = reader.read(count, "der long length");
  if (bytes[0] === 0) {
    fail("der length is not minimally encoded", 50);
  }
  let length = 0;
  for (const byte of bytes) {
    length = length * 256 + byte;
  }
  if (length < 128) {
    fail("der long length used for short length", 50);
  }
  return length;
}
export function encodeDerTlv(tagByte, content) {
  assertRange(tagByte, 0, 255, "der tag byte");
  assertBytes(content, "der content");
  return concatBytes([Uint8Array.of(tagByte), encodeDerLength(content.length), content]);
}
export function encodeUniversal(tag, constructed, content) {
  assertRange(tag, 0, 30, "universal tag");
  const tagByte = tag | (constructed ? 32 : 0);
  return encodeDerTlv(tagByte, content);
}
export function encodeContext(tag, constructed, content) {
  assertRange(tag, 0, 30, "context tag");
  const tagByte = 128 | tag | (constructed ? 32 : 0);
  return encodeDerTlv(tagByte, content);
}
export function encodeSequence(parts) {
  if (!Array.isArray(parts)) {
    fail("sequence parts must be an array");
  }
  return encodeUniversal(Asn1Tag.SEQUENCE, true, concatBytes(parts));
}
export function encodeSet(parts) {
  if (!Array.isArray(parts)) {
    fail("set parts must be an array");
  }
  const sorted = parts.slice().sort((a, b) => {
    const limit = Math.min(a.length, b.length);
    for (let i = 0; i < limit; i++) {
      if (a[i] !== b[i]) {
        return a[i] - b[i];
      }
    }
    return a.length - b.length;
  });
  return encodeUniversal(Asn1Tag.SET, true, concatBytes(sorted));
}
export function encodeInteger(value) {
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) {
      fail("integer number must be a safe integer");
    }
    value = BigInt(value);
  }
  if (typeof value !== "bigint") {
    fail("integer value must be a bigint or number");
  }
  if (value === 0n) {
    return encodeUniversal(Asn1Tag.INTEGER, false, Uint8Array.of(0));
  }
  if (value > 0n) {
    let bytes = bigIntToBytesBE(value);
    if ((bytes[0] & 128) !== 0) {
      bytes = concatBytes([Uint8Array.of(0), bytes]);
    }
    return encodeUniversal(Asn1Tag.INTEGER, false, bytes);
  }
  let byteCount = 1;
  while (true) {
    const min = -(1n << BigInt(byteCount * 8 - 1));
    const max = (1n << BigInt(byteCount * 8 - 1)) - 1n;
    if (value >= min && value <= max) {
      break;
    }
    byteCount++;
  }
  const modulus = 1n << BigInt(byteCount * 8);
  const encoded = value + modulus;
  return encodeUniversal(Asn1Tag.INTEGER, false, bigIntToBytesBE(encoded, byteCount));
}
export function decodeIntegerContent(content) {
  assertBytes(content, "integer content");
  if (content.length === 0) {
    fail("der integer has empty content", 50);
  }
  if (content.length > 1 && content[0] === 0 && (content[1] & 128) === 0) {
    fail("der integer is not minimally encoded", 50);
  }
  if (content.length > 1 && content[0] === 255 && (content[1] & 128) !== 0) {
    fail("der integer is not minimally encoded", 50);
  }
  const unsigned = bytesToBigIntBE(content);
  if ((content[0] & 128) === 0) {
    return unsigned;
  }
  return unsigned - (1n << BigInt(content.length * 8));
}
export function encodeBoolean(value) {
  if (typeof value !== "boolean") {
    fail("boolean value must be a boolean");
  }
  return encodeUniversal(Asn1Tag.BOOLEAN, false, Uint8Array.of(value ? 255 : 0));
}
export function decodeBooleanContent(content) {
  assertBytes(content, "boolean content");
  if (content.length !== 1) {
    fail("der boolean must have one content byte", 50);
  }
  if (content[0] === 0) {
    return false;
  }
  if (content[0] === 255) {
    return true;
  }
  fail("der boolean true must be encoded as 0xff", 50);
}
export function encodeNull() {
  return encodeUniversal(Asn1Tag.NULL, false, new Uint8Array(0));
}
export function encodeOctetString(bytes) {
  assertBytes(bytes, "octet string");
  return encodeUniversal(Asn1Tag.OCTET_STRING, false, bytes);
}
export function encodeBitString(bytes, unusedBits = 0) {
  assertBytes(bytes, "bit string");
  assertRange(unusedBits, 0, 7, "unused bits");
  if (bytes.length === 0 && unusedBits !== 0) {
    fail("empty bit string cannot have unused bits");
  }
  if (unusedBits > 0 && bytes.length > 0) {
    const mask = (1 << unusedBits) - 1;
    if ((bytes[bytes.length - 1] & mask) !== 0) {
      fail("unused bits in bit string must be zero");
    }
  }
  return encodeUniversal(Asn1Tag.BIT_STRING, false, concatBytes([Uint8Array.of(unusedBits), bytes]));
}
export function decodeBitStringContent(content) {
  assertBytes(content, "bit string content");
  if (content.length === 0) {
    fail("der bit string is empty", 50);
  }
  const unusedBits = content[0];
  if (unusedBits > 7) {
    fail("der bit string unused bits above 7", 50);
  }
  const bytes = content.slice(1);
  if (bytes.length === 0 && unusedBits !== 0) {
    fail("empty der bit string has unused bits", 50);
  }
  if (unusedBits > 0 && bytes.length > 0) {
    const mask = (1 << unusedBits) - 1;
    if ((bytes[bytes.length - 1] & mask) !== 0) {
      fail("der bit string unused bits are not zero", 50);
    }
  }
  return { bytes, unusedBits };
}
export function bitStringFromBitFlags(flags) {
  if (!Array.isArray(flags)) {
    fail("bit flags must be an array");
  }
  if (flags.length === 0) {
    return encodeBitString(new Uint8Array(0), 0);
  }
  let lastSet = -1;
  for (let i = 0; i < flags.length; i++) {
    if (flags[i]) {
      lastSet = i;
    }
  }
  if (lastSet < 0) {
    return encodeBitString(Uint8Array.of(0), 7);
  }
  const byteCount = Math.floor(lastSet / 8) + 1;
  const bytes = new Uint8Array(byteCount);
  for (let i = 0; i <= lastSet; i++) {
    if (flags[i]) {
      bytes[Math.floor(i / 8)] |= 128 >> (i % 8);
    }
  }
  const unusedBits = byteCount * 8 - (lastSet + 1);
  return encodeBitString(bytes, unusedBits);
}
export function bitFlagsFromBitString(content, flagCount) {
  const decoded = decodeBitStringContent(content);
  assertRange(flagCount, 0, 1024, "flag count");
  const flags = [];
  for (let i = 0; i < flagCount; i++) {
    const byteIndex = Math.floor(i / 8);
    if (byteIndex >= decoded.bytes.length) {
      flags.push(false);
    } else {
      flags.push((decoded.bytes[byteIndex] & (128 >> (i % 8))) !== 0);
    }
  }
  return flags;
}
export function encodeOid(arcs) {
  let list = arcs;
  if (typeof arcs === "string") {
    list = arcs.split(".").map((part) => {
      if (!/^[0-9]+$/.test(part)) {
        fail(`invalid oid arc ${part}`);
      }
      return Number(part);
    });
  }
  if (!Array.isArray(list) || list.length < 2) {
    fail("oid needs at least two arcs");
  }
  for (const arc of list) {
    assertRange(arc, 0, 4294967295, "oid arc");
  }
  if (list[0] > 2) {
    fail("oid first arc must be 0, 1 or 2");
  }
  if (list[0] < 2 && list[1] > 39) {
    fail("oid second arc must be below 40 when first arc is below 2");
  }
  const content = [];
  content.push(list[0] * 40 + list[1]);
  for (let i = 2; i < list.length; i++) {
    let arc = list[i];
    if (arc === 0) {
      content.push(0);
      continue;
    }
    const encoded = [];
    while (arc > 0) {
      encoded.unshift(arc & 127);
      arc = Math.floor(arc / 128);
    }
    for (let j = 0; j < encoded.length - 1; j++) {
      encoded[j] |= 128;
    }
    content.push(...encoded);
  }
  return encodeUniversal(Asn1Tag.OID, false, Uint8Array.from(content));
}
export function decodeOidContent(content) {
  assertBytes(content, "oid content");
  if (content.length === 0) {
    fail("der oid is empty", 50);
  }
  const arcs = [];
  const first = content[0];
  if (first < 40) {
    arcs.push(0, first);
  } else if (first < 80) {
    arcs.push(1, first - 40);
  } else {
    arcs.push(2, first - 80);
  }
  let value = 0;
  let inArc = false;
  for (let i = 1; i < content.length; i++) {
    const byte = content[i];
    if (!inArc && byte === 128) {
      fail("der oid arc is not minimally encoded", 50);
    }
    inArc = true;
    value = value * 128 + (byte & 127);
    if (value > 4294967295) {
      fail("der oid arc is too large", 50);
    }
    if ((byte & 128) === 0) {
      arcs.push(value);
      value = 0;
      inArc = false;
    }
  }
  if (inArc) {
    fail("der oid ends inside an arc", 50);
  }
  return arcs;
}
export function oidToString(arcs) {
  if (!Array.isArray(arcs)) {
    fail("oid arcs must be an array");
  }
  return arcs.join(".");
}
export function encodeUtf8String(text) {
  if (typeof text !== "string") {
    fail("utf8 string value must be a string");
  }
  return encodeUniversal(Asn1Tag.UTF8_STRING, false, utf8Encode(text));
}
export function encodePrintableString(text) {
  if (typeof text !== "string") {
    fail("printable string value must be a string");
  }
  if (!/^[A-Za-z0-9 '()+,.\/:=?-]*$/.test(text)) {
    fail("printable string contains illegal characters");
  }
  return encodeUniversal(Asn1Tag.PRINTABLE_STRING, false, utf8Encode(text));
}
export function encodeIa5String(text) {
  if (typeof text !== "string") {
    fail("ia5 string value must be a string");
  }
  for (const ch of text) {
    if (ch.charCodeAt(0) > 127) {
      fail("ia5 string contains non-ascii characters");
    }
  }
  return encodeUniversal(Asn1Tag.IA5_STRING, false, utf8Encode(text));
}
export function encodeVisibleString(text) {
  if (typeof text !== "string") {
    fail("visible string value must be a string");
  }
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (code < 32 || code > 126) {
      fail("visible string contains illegal characters");
    }
  }
  return encodeUniversal(Asn1Tag.VISIBLE_STRING, false, utf8Encode(text));
}
export function decodeStringContent(tag, content) {
  assertBytes(content, "string content");
  if (tag === Asn1Tag.UTF8_STRING) {
    return utf8Decode(content);
  }
  if (tag === Asn1Tag.BMP_STRING) {
    if (content.length % 2 !== 0) {
      fail("bmp string has odd length", 50);
    }
    let out = "";
    for (let i = 0; i < content.length; i += 2) {
      out += String.fromCharCode((content[i] << 8) | content[i + 1]);
    }
    return out;
  }
  let out = "";
  for (const byte of content) {
    if (byte > 127 && tag !== Asn1Tag.TELETEX_STRING) {
      fail("ascii string type contains byte above 127", 50);
    }
    out += String.fromCharCode(byte);
  }
  return out;
}
function pad2(value) {
  return String(value).padStart(2, "0");
}
export function encodeUtcTime(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    fail("utc time needs a valid Date");
  }
  const year = date.getUTCFullYear();
  if (year < 1950 || year > 2049) {
    fail("utc time year must be between 1950 and 2049");
  }
  const text = `${pad2(year % 100)}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`;
  return encodeUniversal(Asn1Tag.UTC_TIME, false, utf8Encode(text));
}
export function encodeGeneralizedTime(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    fail("generalized time needs a valid Date");
  }
  const year = String(date.getUTCFullYear()).padStart(4, "0");
  const text = `${year}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`;
  return encodeUniversal(Asn1Tag.GENERALIZED_TIME, false, utf8Encode(text));
}
export function encodeTime(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    fail("time needs a valid Date");
  }
  const year = date.getUTCFullYear();
  if (year >= 1950 && year <= 2049) {
    return encodeUtcTime(date);
  }
  return encodeGeneralizedTime(date);
}
export function decodeTimeContent(tag, content) {
  const text = decodeStringContent(Asn1Tag.IA5_STRING, content);
  if (tag === Asn1Tag.UTC_TIME) {
    const match = text.match(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/);
    if (!match) {
      fail(`invalid utc time ${text}`, 50);
    }
    const shortYear = Number(match[1]);
    const year = shortYear < 50 ? 2000 + shortYear : 1900 + shortYear;
    return makeUtcDate(year, match[2], match[3], match[4], match[5], match[6], text);
  }
  if (tag === Asn1Tag.GENERALIZED_TIME) {
    const match = text.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/);
    if (!match) {
      fail(`invalid generalized time ${text}`, 50);
    }
    return makeUtcDate(Number(match[1]), match[2], match[3], match[4], match[5], match[6], text);
  }
  fail("time content has wrong tag", 50);
}
function makeUtcDate(year, month, day, hour, minute, second, original) {
  const date = new Date(Date.UTC(year, Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)));
  if (date.getUTCFullYear() !== year) {
    fail(`invalid calendar date ${original}`, 50);
  }
  if (date.getUTCMonth() !== Number(month) - 1) {
    fail(`invalid calendar date ${original}`, 50);
  }
  if (date.getUTCDate() !== Number(day)) {
    fail(`invalid calendar date ${original}`, 50);
  }
  return date;
}
export class Asn1Node {
  constructor(tagClass, constructed, tag, content, raw, headerLength) {
    this.tagClass = tagClass;
    this.constructed = constructed;
    this.tag = tag;
    this.content = content;
    this.raw = raw;
    this.headerLength = headerLength;
    this.childrenCache = null;
  }
  get isUniversal() {
    return this.tagClass === Asn1Class.UNIVERSAL;
  }
  get isContext() {
    return this.tagClass === Asn1Class.CONTEXT;
  }
  expectUniversal(tag, what = "value") {
    if (!this.isUniversal || this.tag !== tag) {
      fail(`expected universal tag ${tag} for ${what}, got class ${this.tagClass} tag ${this.tag}`, 50);
    }
    return this;
  }
  expectContext(tag, what = "value") {
    if (!this.isContext || this.tag !== tag) {
      fail(`expected context tag ${tag} for ${what}, got class ${this.tagClass} tag ${this.tag}`, 50);
    }
    return this;
  }
  children() {
    if (this.childrenCache !== null) {
      return this.childrenCache;
    }
    if (!this.constructed) {
      fail("primitive asn1 node has no children", 50);
    }
    const nodes = parseAsn1Sequence(this.content);
    this.childrenCache = nodes;
    return nodes;
  }
  child(index, what = "child") {
    const nodes = this.children();
    if (index < 0 || index >= nodes.length) {
      fail(`asn1 ${what} index ${index} out of range`, 50);
    }
    return nodes[index];
  }
  asInteger() {
    this.expectUniversal(Asn1Tag.INTEGER, "integer");
    return decodeIntegerContent(this.content);
  }
  asBoolean() {
    this.expectUniversal(Asn1Tag.BOOLEAN, "boolean");
    return decodeBooleanContent(this.content);
  }
  asOctetString() {
    this.expectUniversal(Asn1Tag.OCTET_STRING, "octet string");
    return cloneBytes(this.content);
  }
  asBitString() {
    this.expectUniversal(Asn1Tag.BIT_STRING, "bit string");
    return decodeBitStringContent(this.content);
  }
  asOid() {
    this.expectUniversal(Asn1Tag.OID, "oid");
    return oidToString(decodeOidContent(this.content));
  }
  asString() {
    if (!this.isUniversal) {
      fail("string node is not universal", 50);
    }
    return decodeStringContent(this.tag, this.content);
  }
  asTime() {
    if (!this.isUniversal) {
      fail("time node is not universal", 50);
    }
    return decodeTimeContent(this.tag, this.content);
  }
  innerNode(what = "explicit value") {
    if (!this.constructed) {
      fail(`explicit ${what} is not constructed`, 50);
    }
    const nodes = parseAsn1Sequence(this.content);
    if (nodes.length !== 1) {
      fail(`explicit ${what} must contain exactly one value`, 50);
    }
    return nodes[0];
  }
}
export function parseAsn1Node(reader, depth = 0) {
  if (depth > 32) {
    fail("asn1 nesting is too deep", 50);
  }
  const startOffset = reader.position;
  const tagByte = reader.readByte("asn1 tag");
  const tagClass = tagByte >> 6;
  const constructed = (tagByte & 32) !== 0;
  let tag = tagByte & 31;
  if (tag === 31) {
    tag = 0;
    let firstArcByte = true;
    while (true) {
      const byte = reader.readByte("asn1 long tag");
      if (firstArcByte && (byte & 127) === 0) {
        fail("asn1 long tag is not minimally encoded", 50);
      }
      firstArcByte = false;
      tag = tag * 128 + (byte & 127);
      if (tag > 1048576) {
        fail("asn1 tag number is too large", 50);
      }
      if ((byte & 128) === 0) {
        break;
      }
    }
    if (tag < 31) {
      fail("asn1 long tag used for small tag", 50);
    }
  }
  const length = decodeDerLength(reader);
  if (length > reader.remaining) {
    fail("asn1 content length overruns buffer", 50);
  }
  const headerLength = reader.position - startOffset;
  const content = reader.read(length, "asn1 content");
  const raw = reader.buffer.slice(startOffset, reader.position);
  const node = new Asn1Node(tagClass, constructed, tag, content, raw, headerLength);
  if (constructed && depth < 32) {
    parseAsn1Sequence(content, depth + 1);
  }
  return node;
}
export function parseAsn1Sequence(bytes, depth = 0) {
  assertBytes(bytes, "asn1 bytes");
  const reader = new ByteReader(bytes, "asn1 sequence");
  const nodes = [];
  while (!reader.eof()) {
    nodes.push(parseAsn1Node(reader, depth));
    if (nodes.length > 4096) {
      fail("asn1 sequence has too many elements", 50);
    }
  }
  return nodes;
}
export function parseAsn1(bytes) {
  assertBytes(bytes, "asn1 bytes");
  const reader = new ByteReader(bytes, "asn1 value");
  const node = parseAsn1Node(reader, 0);
  reader.ensureDone("asn1 value");
  return node;
}
export function encodeExplicitContext(tag, innerDer) {
  assertBytes(innerDer, "inner der");
  return encodeContext(tag, true, innerDer);
}
export function encodeImplicitContext(tag, constructed, content) {
  return encodeContext(tag, constructed, content);
}
export function reencodeNode(node) {
  if (!(node instanceof Asn1Node)) {
    fail("reencode expects an Asn1Node");
  }
  return cloneBytes(node.raw);
}
export function describeNode(node, indent = 0) {
  if (!(node instanceof Asn1Node)) {
    fail("describe expects an Asn1Node");
  }
  const pad = "  ".repeat(indent);
  const classNames = ["universal", "application", "context", "private"];
  const lines = [];
  lines.push(`${pad}${classNames[node.tagClass]} tag ${node.tag} constructed=${node.constructed} length=${node.content.length}`);
  if (node.constructed) {
    for (const child of node.children()) {
      lines.push(describeNode(child, indent + 1));
    }
  }
  return lines.join("\n");
}
