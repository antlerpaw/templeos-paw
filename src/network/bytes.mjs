const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: false });

export function toBytes(value) {
  if (value instanceof Uint8Array) {
    return new Uint8Array(value);
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value.slice(0));
  }
  if (Array.isArray(value)) {
    return Uint8Array.from(value);
  }
  if (typeof value === "string") {
    return textEncoder.encode(value);
  }
  if (value === null || value === undefined) {
    return new Uint8Array(0);
  }
  throw new TypeError("cannot convert value to bytes");
}

export function bytesToString(bytes) {
  return textDecoder.decode(toBytes(bytes));
}

export function concatBytes(parts) {
  let total = 0;
  const list = [];
  for (const part of parts) {
    const bytes = toBytes(part);
    list.push(bytes);
    total += bytes.length;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const bytes of list) {
    out.set(bytes, offset);
    offset += bytes.length;
  }
  return out;
}

export function equalBytes(a, b) {
  const left = toBytes(a);
  const right = toBytes(b);
  if (left.length !== right.length) {
    return false;
  }
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) {
      return false;
    }
  }
  return true;
}

export function compareBytes(a, b) {
  const left = toBytes(a);
  const right = toBytes(b);
  const shared = Math.min(left.length, right.length);
  for (let i = 0; i < shared; i += 1) {
    if (left[i] !== right[i]) {
      return left[i] < right[i] ? -1 : 1;
    }
  }
  if (left.length === right.length) {
    return 0;
  }
  return left.length < right.length ? -1 : 1;
}

export function bytesToHex(bytes, separator = "") {
  const parts = [];
  for (const byte of toBytes(bytes)) {
    parts.push(byte.toString(16).padStart(2, "0"));
  }
  return parts.join(separator);
}

export function hexToBytes(hex) {
  const clean = String(hex).replace(/[\s:_-]/g, "");
  if (clean.length % 2 !== 0) {
    throw new RangeError("hex string must have even length");
  }
  if (!/^[0-9a-fA-F]*$/.test(clean)) {
    throw new RangeError("invalid hex string");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export class ByteWriter {
  constructor(capacity = 256) {
    this.buffer = new Uint8Array(Math.max(16, capacity));
    this.length = 0;
  }

  ensure(extra) {
    const needed = this.length + extra;
    if (needed <= this.buffer.length) {
      return;
    }
    let capacity = this.buffer.length;
    while (capacity < needed) {
      capacity *= 2;
    }
    const next = new Uint8Array(capacity);
    next.set(this.buffer.subarray(0, this.length));
    this.buffer = next;
  }

  u8(value) {
    this.ensure(1);
    this.buffer[this.length] = value & 0xff;
    this.length += 1;
    return this;
  }

  u16(value) {
    this.ensure(2);
    this.buffer[this.length] = (value >>> 8) & 0xff;
    this.buffer[this.length + 1] = value & 0xff;
    this.length += 2;
    return this;
  }

  u24(value) {
    this.ensure(3);
    this.buffer[this.length] = (value >>> 16) & 0xff;
    this.buffer[this.length + 1] = (value >>> 8) & 0xff;
    this.buffer[this.length + 2] = value & 0xff;
    this.length += 3;
    return this;
  }

  u32(value) {
    this.ensure(4);
    const v = value >>> 0;
    this.buffer[this.length] = (v >>> 24) & 0xff;
    this.buffer[this.length + 1] = (v >>> 16) & 0xff;
    this.buffer[this.length + 2] = (v >>> 8) & 0xff;
    this.buffer[this.length + 3] = v & 0xff;
    this.length += 4;
    return this;
  }

  u64(value) {
    let v = BigInt(value);
    const bytes = new Uint8Array(8);
    for (let i = 7; i >= 0; i -= 1) {
      bytes[i] = Number(v & 0xffn);
      v >>= 8n;
    }
    return this.bytes(bytes);
  }

  i8(value) {
    return this.u8(value < 0 ? value + 256 : value);
  }

  i16(value) {
    return this.u16(value < 0 ? value + 65536 : value);
  }

  i32(value) {
    return this.u32(value >>> 0);
  }

  bytes(value) {
    const data = toBytes(value);
    this.ensure(data.length);
    this.buffer.set(data, this.length);
    this.length += data.length;
    return this;
  }

  string(value) {
    return this.bytes(textEncoder.encode(String(value)));
  }

  zero(count) {
    this.ensure(count);
    this.buffer.fill(0, this.length, this.length + count);
    this.length += count;
    return this;
  }

  padTo(alignment) {
    const remainder = this.length % alignment;
    if (remainder !== 0) {
      this.zero(alignment - remainder);
    }
    return this;
  }

  patchU16(offset, value) {
    this.buffer[offset] = (value >>> 8) & 0xff;
    this.buffer[offset + 1] = value & 0xff;
    return this;
  }

  patchU32(offset, value) {
    const v = value >>> 0;
    this.buffer[offset] = (v >>> 24) & 0xff;
    this.buffer[offset + 1] = (v >>> 16) & 0xff;
    this.buffer[offset + 2] = (v >>> 8) & 0xff;
    this.buffer[offset + 3] = v & 0xff;
    return this;
  }

  finish() {
    return this.buffer.slice(0, this.length);
  }
}

export class ByteReader {
  constructor(bytes) {
    this.data = toBytes(bytes);
    this.offset = 0;
  }

  remaining() {
    return this.data.length - this.offset;
  }

  eof() {
    return this.offset >= this.data.length;
  }

  require(count, what = "bytes") {
    if (this.remaining() < count) {
      throw new RangeError(`truncated ${what}: need ${count}, have ${this.remaining()}`);
    }
  }

  u8() {
    this.require(1, "u8");
    const value = this.data[this.offset];
    this.offset += 1;
    return value;
  }

  peekU8() {
    this.require(1, "u8");
    return this.data[this.offset];
  }

  u16() {
    this.require(2, "u16");
    const value = (this.data[this.offset] << 8) | this.data[this.offset + 1];
    this.offset += 2;
    return value;
  }

  u24() {
    this.require(3, "u24");
    const value =
      (this.data[this.offset] << 16) |
      (this.data[this.offset + 1] << 8) |
      this.data[this.offset + 2];
    this.offset += 3;
    return value;
  }

  u32() {
    this.require(4, "u32");
    const value =
      ((this.data[this.offset] << 24) |
        (this.data[this.offset + 1] << 16) |
        (this.data[this.offset + 2] << 8) |
        this.data[this.offset + 3]) >>>
      0;
    this.offset += 4;
    return value;
  }

  u64() {
    this.require(8, "u64");
    let value = 0n;
    for (let i = 0; i < 8; i += 1) {
      value = (value << 8n) | BigInt(this.data[this.offset + i]);
    }
    this.offset += 8;
    return value;
  }

  i8() {
    const value = this.u8();
    return value > 127 ? value - 256 : value;
  }

  i16() {
    const value = this.u16();
    return value > 32767 ? value - 65536 : value;
  }

  i32() {
    return this.u32() | 0;
  }

  bytes(count) {
    this.require(count);
    const value = this.data.slice(this.offset, this.offset + count);
    this.offset += count;
    return value;
  }

  rest() {
    const value = this.data.slice(this.offset);
    this.offset = this.data.length;
    return value;
  }

  skip(count) {
    this.require(count, "skip");
    this.offset += count;
    return this;
  }

  seek(offset) {
    if (offset < 0 || offset > this.data.length) {
      throw new RangeError("seek out of range");
    }
    this.offset = offset;
    return this;
  }

  string(count) {
    return bytesToString(this.bytes(count));
  }
}

export function readU16(bytes, offset) {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

export function readU32(bytes, offset) {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

export function writeU16(bytes, offset, value) {
  bytes[offset] = (value >>> 8) & 0xff;
  bytes[offset + 1] = value & 0xff;
  return bytes;
}

export function writeU32(bytes, offset, value) {
  const v = value >>> 0;
  bytes[offset] = (v >>> 24) & 0xff;
  bytes[offset + 1] = (v >>> 16) & 0xff;
  bytes[offset + 2] = (v >>> 8) & 0xff;
  bytes[offset + 3] = v & 0xff;
  return bytes;
}

export function internetChecksum(bytes) {
  const data = toBytes(bytes);
  let sum = 0;
  let i = 0;
  while (i + 1 < data.length) {
    sum += (data[i] << 8) | data[i + 1];
    i += 2;
  }
  if (i < data.length) {
    sum += data[i] << 8;
  }
  while (sum >>> 16) {
    sum = (sum & 0xffff) + (sum >>> 16);
  }
  return (~sum) & 0xffff;
}

export function checksumValid(bytes) {
  return internetChecksum(bytes) === 0;
}

export function pseudoHeaderChecksum(srcIp, dstIp, protocol, payload) {
  const writer = new ByteWriter(12 + payload.length);
  writer.bytes(parseIpv4(srcIp));
  writer.bytes(parseIpv4(dstIp));
  writer.u8(0);
  writer.u8(protocol);
  writer.u16(payload.length);
  writer.bytes(payload);
  return internetChecksum(writer.finish());
}

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes, initial = 0) {
  let crc = (initial ^ 0xffffffff) >>> 0;
  for (const byte of toBytes(bytes)) {
    crc = (crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)) >>> 0;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function parseMac(mac) {
  if (mac instanceof Uint8Array) {
    if (mac.length !== 6) {
      throw new RangeError("MAC address must be 6 bytes");
    }
    return new Uint8Array(mac);
  }
  const clean = String(mac).trim().toLowerCase();
  if (clean === "broadcast") {
    return new Uint8Array([255, 255, 255, 255, 255, 255]);
  }
  const parts = clean.split(/[:-]/);
  if (parts.length !== 6) {
    throw new RangeError(`invalid MAC address: ${mac}`);
  }
  const out = new Uint8Array(6);
  for (let i = 0; i < 6; i += 1) {
    if (!/^[0-9a-f]{1,2}$/.test(parts[i])) {
      throw new RangeError(`invalid MAC octet: ${parts[i]}`);
    }
    out[i] = Number.parseInt(parts[i], 16);
  }
  return out;
}

export function formatMac(mac) {
  return bytesToHex(parseMac(mac), ":");
}

export function isBroadcastMac(mac) {
  return parseMac(mac).every((byte) => byte === 255);
}

export function isMulticastMac(mac) {
  return (parseMac(mac)[0] & 1) === 1;
}

export function macEquals(a, b) {
  return equalBytes(parseMac(a), parseMac(b));
}

export const BROADCAST_MAC = "ff:ff:ff:ff:ff:ff";
export const ZERO_MAC = "00:00:00:00:00:00";

export function parseIpv4(ip) {
  if (ip instanceof Uint8Array) {
    if (ip.length !== 4) {
      throw new RangeError("IPv4 address must be 4 bytes");
    }
    return new Uint8Array(ip);
  }
  if (typeof ip === "number") {
    const out = new Uint8Array(4);
    writeU32(out, 0, ip >>> 0);
    return out;
  }
  const parts = String(ip).trim().split(".");
  if (parts.length !== 4) {
    throw new RangeError(`invalid IPv4 address: ${ip}`);
  }
  const out = new Uint8Array(4);
  for (let i = 0; i < 4; i += 1) {
    if (!/^(0|[1-9][0-9]*)$/.test(parts[i])) {
      throw new RangeError(`invalid IPv4 octet: ${parts[i]}`);
    }
    const value = Number(parts[i]);
    if (value > 255) {
      throw new RangeError(`IPv4 octet out of range: ${parts[i]}`);
    }
    out[i] = value;
  }
  return out;
}

export function formatIpv4(ip) {
  return Array.from(parseIpv4(ip)).join(".");
}

export function ipv4ToInt(ip) {
  return readU32(parseIpv4(ip), 0);
}

export function intToIpv4(value) {
  return formatIpv4(value >>> 0);
}

export function ipv4Equals(a, b) {
  return ipv4ToInt(a) === ipv4ToInt(b);
}

export function prefixMask(prefixLength) {
  if (prefixLength < 0 || prefixLength > 32) {
    throw new RangeError("prefix length must be 0..32");
  }
  if (prefixLength === 0) {
    return 0;
  }
  return (0xffffffff << (32 - prefixLength)) >>> 0;
}

export function networkAddress(ip, prefixLength) {
  return intToIpv4((ipv4ToInt(ip) & prefixMask(prefixLength)) >>> 0);
}

export function broadcastAddress(ip, prefixLength) {
  const mask = prefixMask(prefixLength);
  return intToIpv4(((ipv4ToInt(ip) & mask) | (~mask >>> 0)) >>> 0);
}

export function ipInSubnet(ip, network, prefixLength) {
  const mask = prefixMask(prefixLength);
  return (ipv4ToInt(ip) & mask) >>> 0 === (ipv4ToInt(network) & mask) >>> 0;
}

export function parseCidr(cidr) {
  const text = String(cidr).trim();
  const slash = text.lastIndexOf("/");
  if (slash < 0) {
    return { address: formatIpv4(text), prefixLength: 32, network: formatIpv4(text) };
  }
  const address = formatIpv4(text.slice(0, slash));
  const prefixLength = Number(text.slice(slash + 1));
  if (!Number.isInteger(prefixLength) || prefixLength < 0 || prefixLength > 32) {
    throw new RangeError(`invalid CIDR prefix: ${cidr}`);
  }
  return { address, prefixLength, network: networkAddress(address, prefixLength) };
}

export function isPrivateIpv4(ip) {
  const value = ipv4ToInt(ip);
  const first = value >>> 24;
  const second = (value >>> 16) & 0xff;
  if (first === 10) return true;
  if (first === 172 && second >= 16 && second <= 31) return true;
  if (first === 192 && second === 168) return true;
  if (first === 127) return true;
  if (first === 169 && second === 254) return true;
  return false;
}

export function parseIpv6(ip) {
  if (ip instanceof Uint8Array) {
    if (ip.length !== 16) {
      throw new RangeError("IPv6 address must be 16 bytes");
    }
    return new Uint8Array(ip);
  }
  let text = String(ip).trim().toLowerCase();
  if (text.startsWith("[") && text.endsWith("]")) {
    text = text.slice(1, -1);
  }
  const halves = text.split("::");
  if (halves.length > 2) {
    throw new RangeError(`invalid IPv6 address: ${ip}`);
  }
  const parseGroups = (part) => {
    if (part === "") return [];
    return part.split(":").map((group) => {
      if (group.includes(".")) {
        const v4 = parseIpv4(group);
        return [(v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]];
      }
      if (!/^[0-9a-f]{1,4}$/.test(group)) {
        throw new RangeError(`invalid IPv6 group: ${group}`);
      }
      return [Number.parseInt(group, 16)];
    }).flat();
  };
  let groups;
  if (halves.length === 2) {
    const left = parseGroups(halves[0]);
    const right = parseGroups(halves[1]);
    const missing = 8 - left.length - right.length;
    if (missing < 1) {
      throw new RangeError(`invalid IPv6 compression: ${ip}`);
    }
    groups = [...left, ...new Array(missing).fill(0), ...right];
  } else {
    groups = parseGroups(text);
    if (groups.length !== 8) {
      throw new RangeError(`IPv6 address needs 8 groups: ${ip}`);
    }
  }
  const out = new Uint8Array(16);
  for (let i = 0; i < 8; i += 1) {
    writeU16(out, i * 2, groups[i]);
  }
  return out;
}

export function formatIpv6(ip) {
  const bytes = parseIpv6(ip);
  const groups = [];
  for (let i = 0; i < 8; i += 1) {
    groups.push(readU16(bytes, i * 2));
  }
  let bestStart = -1;
  let bestLength = 0;
  let runStart = -1;
  let runLength = 0;
  for (let i = 0; i < 8; i += 1) {
    if (groups[i] === 0) {
      if (runStart < 0) runStart = i;
      runLength += 1;
      if (runLength > bestLength) {
        bestStart = runStart;
        bestLength = runLength;
      }
    } else {
      runStart = -1;
      runLength = 0;
    }
  }
  const hex = groups.map((group) => group.toString(16));
  if (bestLength < 2) {
    return hex.join(":");
  }
  const left = hex.slice(0, bestStart).join(":");
  const right = hex.slice(bestStart + bestLength).join(":");
  return `${left}::${right}`;
}

const base64Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const base64Reverse = (() => {
  const map = new Map();
  for (let i = 0; i < base64Alphabet.length; i += 1) {
    map.set(base64Alphabet[i], i);
  }
  return map;
})();

export function base64Encode(bytes) {
  const data = toBytes(bytes);
  let out = "";
  for (let i = 0; i < data.length; i += 3) {
    const a = data[i];
    const b = i + 1 < data.length ? data[i + 1] : 0;
    const c = i + 2 < data.length ? data[i + 2] : 0;
    out += base64Alphabet[a >>> 2];
    out += base64Alphabet[((a & 3) << 4) | (b >>> 4)];
    out += i + 1 < data.length ? base64Alphabet[((b & 15) << 2) | (c >>> 6)] : "=";
    out += i + 2 < data.length ? base64Alphabet[c & 63] : "=";
  }
  return out;
}

export function base64Decode(text) {
  const clean = String(text).replace(/\s+/g, "");
  if (clean.length % 4 !== 0) {
    throw new RangeError("base64 length must be a multiple of 4");
  }
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  const out = new Uint8Array((clean.length / 4) * 3 - padding);
  let offset = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const values = [];
    for (let j = 0; j < 4; j += 1) {
      const char = clean[i + j];
      if (char === "=") {
        values.push(0);
      } else if (base64Reverse.has(char)) {
        values.push(base64Reverse.get(char));
      } else {
        throw new RangeError(`invalid base64 character: ${char}`);
      }
    }
    const triple = (values[0] << 18) | (values[1] << 12) | (values[2] << 6) | values[3];
    if (offset < out.length) out[offset++] = (triple >>> 16) & 0xff;
    if (offset < out.length) out[offset++] = (triple >>> 8) & 0xff;
    if (offset < out.length) out[offset++] = triple & 0xff;
  }
  return out;
}

function rotateLeft(value, bits) {
  return ((value << bits) | (value >>> (32 - bits))) >>> 0;
}

export function sha1(bytes) {
  const data = toBytes(bytes);
  const bitLength = data.length * 8;
  const paddedLength = Math.floor((data.length + 9 + 63) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(data);
  padded[data.length] = 0x80;
  writeU32(padded, paddedLength - 4, bitLength >>> 0);
  writeU32(padded, paddedLength - 8, Math.floor(bitLength / 4294967296));
  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;
  const w = new Uint32Array(80);
  for (let chunk = 0; chunk < paddedLength; chunk += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = readU32(padded, chunk + i * 4);
    }
    for (let i = 16; i < 80; i += 1) {
      w[i] = rotateLeft(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    for (let i = 0; i < 80; i += 1) {
      let f;
      let k;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = (rotateLeft(a, 5) + f + e + k + w[i]) >>> 0;
      e = d;
      d = c;
      c = rotateLeft(b, 30);
      b = a;
      a = temp;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }
  const out = new Uint8Array(20);
  writeU32(out, 0, h0);
  writeU32(out, 4, h1);
  writeU32(out, 8, h2);
  writeU32(out, 12, h3);
  writeU32(out, 16, h4);
  return out;
}

export function sha1Hex(bytes) {
  return bytesToHex(sha1(bytes));
}

export class SeededRng {
  constructor(seed = 1) {
    this.state = seed >>> 0;
    if (this.state === 0) {
      this.state = 0x9e3779b9;
    }
    this.calls = 0;
  }

  nextUint32() {
    this.calls += 1;
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }

  nextFloat() {
    return this.nextUint32() / 4294967296;
  }

  nextInt(min, max) {
    if (max < min) {
      throw new RangeError("max must be >= min");
    }
    const span = max - min + 1;
    return min + Math.floor(this.nextFloat() * span);
  }

  chance(probability) {
    if (probability <= 0) return false;
    if (probability >= 1) return true;
    return this.nextFloat() < probability;
  }

  bytes(count) {
    const out = new Uint8Array(count);
    for (let i = 0; i < count; i += 1) {
      out[i] = this.nextUint32() & 0xff;
    }
    return out;
  }

  pick(list) {
    if (list.length === 0) {
      throw new RangeError("cannot pick from empty list");
    }
    return list[this.nextInt(0, list.length - 1)];
  }

  shuffle(list) {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = this.nextInt(0, i);
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  fork(label = 0) {
    return new SeededRng((this.nextUint32() ^ (label * 2654435761)) >>> 0);
  }

  snapshot() {
    return { state: this.state, calls: this.calls };
  }

  restore(snapshot) {
    this.state = snapshot.state >>> 0;
    this.calls = snapshot.calls;
    return this;
  }
}

export class VirtualClock {
  constructor(startMs = 0) {
    this.nowMs = startMs;
    this.queue = [];
    this.sequence = 0;
    this.fired = 0;
  }

  now() {
    return this.nowMs;
  }

  schedule(delayMs, callback) {
    if (typeof callback !== "function") {
      throw new TypeError("callback must be a function");
    }
    const entry = {
      id: ++this.sequence,
      at: this.nowMs + Math.max(0, delayMs),
      callback,
      cancelled: false,
    };
    let low = 0;
    let high = this.queue.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      const other = this.queue[mid];
      if (other.at < entry.at || (other.at === entry.at && other.id < entry.id)) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }
    this.queue.splice(low, 0, entry);
    return entry.id;
  }

  scheduleAt(atMs, callback) {
    return this.schedule(atMs - this.nowMs, callback);
  }

  cancel(id) {
    for (const entry of this.queue) {
      if (entry.id === id && !entry.cancelled) {
        entry.cancelled = true;
        return true;
      }
    }
    return false;
  }

  pending() {
    return this.queue.filter((entry) => !entry.cancelled).length;
  }

  nextEventAt() {
    for (const entry of this.queue) {
      if (!entry.cancelled) {
        return entry.at;
      }
    }
    return null;
  }

  advance(deltaMs) {
    if (deltaMs < 0) {
      throw new RangeError("cannot move clock backwards");
    }
    const target = this.nowMs + deltaMs;
    this.runUntil(target);
    this.nowMs = target;
    return this.nowMs;
  }

  runUntil(targetMs) {
    let guard = 0;
    while (this.queue.length > 0) {
      const entry = this.queue[0];
      if (entry.at > targetMs) {
        break;
      }
      this.queue.shift();
      if (entry.cancelled) {
        continue;
      }
      this.nowMs = Math.max(this.nowMs, entry.at);
      this.fired += 1;
      guard += 1;
      if (guard > 1000000) {
        throw new Error("virtual clock event limit exceeded");
      }
      entry.callback();
    }
    if (targetMs > this.nowMs) {
      this.nowMs = targetMs;
    }
    return this.nowMs;
  }

  runUntilIdle(maxMs = 60000) {
    const deadline = this.nowMs + maxMs;
    let guard = 0;
    while (this.pending() > 0) {
      const next = this.nextEventAt();
      if (next === null || next > deadline) {
        break;
      }
      this.runUntil(next);
      guard += 1;
      if (guard > 1000000) {
        throw new Error("virtual clock idle limit exceeded");
      }
    }
    return this.nowMs;
  }

  every(intervalMs, callback, times = Infinity) {
    let count = 0;
    let cancelled = false;
    const tick = () => {
      if (cancelled) return;
      count += 1;
      callback(count);
      if (!cancelled && count < times) {
        this.schedule(intervalMs, tick);
      }
    };
    this.schedule(intervalMs, tick);
    return () => {
      cancelled = true;
    };
  }
}
