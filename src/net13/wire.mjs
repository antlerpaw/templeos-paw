import { DnsFormatError, assertUint } from './constants.mjs';
import { decodeLabelBytes, encodeLabelBytes, normalizeName, splitLabels } from './names.mjs';
export class ByteWriter {
  constructor(capacity = 512) {
    this.buffer = new Uint8Array(Math.max(16, capacity));
    this.length = 0;
    this.compression = new Map();
  }
  ensure(extra) {
    if (this.length + extra <= this.buffer.length) return;
    let next = this.buffer.length * 2;
    while (next < this.length + extra) next *= 2;
    const grown = new Uint8Array(next);
    grown.set(this.buffer.subarray(0, this.length));
    this.buffer = grown;
  }
  get offset() {
    return this.length;
  }
  u8(value) {
    assertUint(value, 8, 'u8');
    this.ensure(1);
    this.buffer[this.length] = value;
    this.length += 1;
    return this;
  }
  u16(value) {
    assertUint(value, 16, 'u16');
    this.ensure(2);
    this.buffer[this.length] = value >> 8;
    this.buffer[this.length + 1] = value & 0xff;
    this.length += 2;
    return this;
  }
  u32(value) {
    assertUint(value, 32, 'u32');
    this.ensure(4);
    this.buffer[this.length] = (value >>> 24) & 0xff;
    this.buffer[this.length + 1] = (value >>> 16) & 0xff;
    this.buffer[this.length + 2] = (value >>> 8) & 0xff;
    this.buffer[this.length + 3] = value & 0xff;
    this.length += 4;
    return this;
  }
  bytes(data) {
    const view = data instanceof Uint8Array ? data : Uint8Array.from(data);
    this.ensure(view.length);
    this.buffer.set(view, this.length);
    this.length += view.length;
    return this;
  }
  patchU16(at, value) {
    assertUint(value, 16, 'patchU16');
    if (at + 2 > this.length) throw new DnsFormatError('patch beyond written data');
    this.buffer[at] = value >> 8;
    this.buffer[at + 1] = value & 0xff;
    return this;
  }
  reserveU16() {
    const at = this.length;
    this.u16(0);
    return at;
  }
  characterString(text) {
    const bytes = typeof text === 'string' ? encodeLabelBytes(text) : Uint8Array.from(text);
    if (bytes.length > 255) throw new DnsFormatError('character-string longer than 255 bytes');
    this.u8(bytes.length);
    this.bytes(bytes);
    return this;
  }
  name(name, compress = true) {
    const labels = splitLabels(normalizeName(name));
    for (let i = 0; i < labels.length; i += 1) {
      const suffix = `${labels.slice(i).join('.')}.`.toLowerCase();
      if (compress && this.compression.has(suffix)) {
        const pointer = this.compression.get(suffix);
        this.u16(0xc000 | pointer);
        return this;
      }
      if (compress && this.length < 0x3fff && !this.compression.has(suffix)) {
        this.compression.set(suffix, this.length);
      }
      const bytes = encodeLabelBytes(labels[i]);
      this.u8(bytes.length);
      this.bytes(bytes);
    }
    this.u8(0);
    return this;
  }
  uncompressedName(name) {
    return this.name(name, false);
  }
  finish() {
    return this.buffer.slice(0, this.length);
  }
}
export class ByteReader {
  constructor(data, offset = 0, end = undefined) {
    this.data = data instanceof Uint8Array ? data : Uint8Array.from(data);
    this.offset = offset;
    this.end = end === undefined ? this.data.length : end;
    if (this.offset < 0 || this.end > this.data.length || this.offset > this.end) {
      throw new DnsFormatError('reader bounds out of range');
    }
  }
  remaining() {
    return this.end - this.offset;
  }
  eof() {
    return this.offset >= this.end;
  }
  require(count, what = 'field') {
    if (this.remaining() < count) {
      throw new DnsFormatError(`truncated ${what}: need ${count}, have ${this.remaining()}`);
    }
  }
  u8() {
    this.require(1, 'u8');
    const value = this.data[this.offset];
    this.offset += 1;
    return value;
  }
  peekU8() {
    this.require(1, 'u8');
    return this.data[this.offset];
  }
  u16() {
    this.require(2, 'u16');
    const value = (this.data[this.offset] << 8) | this.data[this.offset + 1];
    this.offset += 2;
    return value;
  }
  u32() {
    this.require(4, 'u32');
    const value = (
      this.data[this.offset] * 0x1000000
      + (this.data[this.offset + 1] << 16)
      + (this.data[this.offset + 2] << 8)
      + this.data[this.offset + 3]
    ) >>> 0;
    this.offset += 4;
    return value;
  }
  bytes(count) {
    this.require(count, 'bytes');
    const out = this.data.slice(this.offset, this.offset + count);
    this.offset += count;
    return out;
  }
  characterString() {
    const length = this.u8();
    const bytes = this.bytes(length);
    return decodeLabelBytes(bytes);
  }
  name() {
    const labels = [];
    let jumped = false;
    let jumpTargetEnd = 0;
    let cursor = this.offset;
    const visited = new Set();
    let totalWire = 1;
    for (;;) {
      if (cursor >= this.data.length) throw new DnsFormatError('name runs past end of message');
      if (visited.has(cursor)) throw new DnsFormatError('compression pointer loop');
      visited.add(cursor);
      const length = this.data[cursor];
      if (length === 0) {
        cursor += 1;
        break;
      }
      if ((length & 0xc0) === 0xc0) {
        if (cursor + 2 > this.data.length) throw new DnsFormatError('truncated compression pointer');
        const pointer = ((length & 0x3f) << 8) | this.data[cursor + 1];
        if (pointer >= this.data.length) throw new DnsFormatError('compression pointer out of range');
        if (!jumped) {
          jumped = true;
          jumpTargetEnd = cursor + 2;
        }
        cursor = pointer;
        continue;
      }
      if ((length & 0xc0) !== 0) throw new DnsFormatError(`reserved label type bits in ${length}`);
      if (length > 63) throw new DnsFormatError('label longer than 63 bytes');
      if (cursor + 1 + length > this.data.length) throw new DnsFormatError('truncated label');
      totalWire += 1 + length;
      if (totalWire > 255) throw new DnsFormatError('decoded name longer than 255 wire bytes');
      labels.push(decodeLabelBytes(this.data.subarray(cursor + 1, cursor + 1 + length)));
      cursor += 1 + length;
    }
    this.offset = jumped ? jumpTargetEnd : cursor;
    if (labels.length === 0) return '.';
    return `${labels.join('.')}.`;
  }
  subReader(count) {
    this.require(count, 'sub-reader');
    const sub = new ByteReader(this.data, this.offset, this.offset + count);
    this.offset += count;
    return sub;
  }
  skip(count) {
    this.require(count, 'skip');
    this.offset += count;
    return this;
  }
}
export function bytesToHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
export function hexToBytes(hex) {
  const clean = String(hex).replace(/[\s:]/g, '');
  if (clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) {
    throw new DnsFormatError(`invalid hex string ${hex}`);
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function bytesToBase64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += BASE64_ALPHABET[a >> 2];
    out += BASE64_ALPHABET[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? BASE64_ALPHABET[((b & 15) << 2) | (c >> 6)] : '=';
    out += i + 2 < bytes.length ? BASE64_ALPHABET[c & 63] : '=';
  }
  return out;
}
export function base64ToBytes(text) {
  const clean = String(text).replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (/[^A-Za-z0-9+/=]/.test(clean)) throw new DnsFormatError('invalid base64');
  const padded = clean.padEnd(Math.ceil(clean.length / 4) * 4, '=');
  const out = [];
  for (let i = 0; i < padded.length; i += 4) {
    const values = [...padded.slice(i, i + 4)].map((ch) => (ch === '=' ? 0 : BASE64_ALPHABET.indexOf(ch)));
    if (values.some((value) => value < 0)) throw new DnsFormatError('invalid base64');
    out.push((values[0] << 2) | (values[1] >> 4));
    if (padded[i + 2] !== '=') out.push(((values[1] & 15) << 4) | (values[2] >> 2));
    if (padded[i + 3] !== '=') out.push(((values[2] & 3) << 6) | values[3]);
  }
  return Uint8Array.from(out);
}
export function bytesToBase64Url(bytes) {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function base64UrlToBytes(text) {
  return base64ToBytes(text);
}
const BASE32_ALPHABET = '0123456789abcdefghijklmnopqrstuv';
export function bytesToBase32Hex(bytes) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32_ALPHABET[(value >>> bits) & 31];
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}
export function base32HexToBytes(text) {
  const clean = String(text).toLowerCase().replace(/=+$/, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const index = BASE32_ALPHABET.indexOf(ch);
    if (index < 0) throw new DnsFormatError(`invalid base32hex character ${ch}`);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}
export function randomId(random = Math.random) {
  return Math.floor(random() * 65536) & 0xffff;
}
export function encodeHeader(writer, header) {
  writer.u16(header.id ?? 0);
  let flags = 0;
  if (header.qr) flags |= 0x8000;
  flags |= ((header.opcode ?? 0) & 0x0f) << 11;
  if (header.aa) flags |= 0x0400;
  if (header.tc) flags |= 0x0200;
  if (header.rd) flags |= 0x0100;
  if (header.ra) flags |= 0x0080;
  if (header.z) flags |= 0x0040;
  if (header.ad) flags |= 0x0020;
  if (header.cd) flags |= 0x0010;
  flags |= (header.rcode ?? 0) & 0x0f;
  writer.u16(flags);
  writer.u16(header.qdcount ?? 0);
  writer.u16(header.ancount ?? 0);
  writer.u16(header.nscount ?? 0);
  writer.u16(header.arcount ?? 0);
  return writer;
}
export function decodeHeader(reader) {
  const id = reader.u16();
  const flags = reader.u16();
  return {
    id,
    qr: Boolean(flags & 0x8000),
    opcode: (flags >> 11) & 0x0f,
    aa: Boolean(flags & 0x0400),
    tc: Boolean(flags & 0x0200),
    rd: Boolean(flags & 0x0100),
    ra: Boolean(flags & 0x0080),
    z: Boolean(flags & 0x0040),
    ad: Boolean(flags & 0x0020),
    cd: Boolean(flags & 0x0010),
    rcode: flags & 0x0f,
    qdcount: reader.u16(),
    ancount: reader.u16(),
    nscount: reader.u16(),
    arcount: reader.u16(),
  };
}
export function flagsToString(header) {
  const flags = [];
  if (header.qr) flags.push('qr');
  if (header.aa) flags.push('aa');
  if (header.tc) flags.push('tc');
  if (header.rd) flags.push('rd');
  if (header.ra) flags.push('ra');
  if (header.ad) flags.push('ad');
  if (header.cd) flags.push('cd');
  return flags.join(' ');
}
