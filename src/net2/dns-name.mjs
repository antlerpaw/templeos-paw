import { DnsError, DnsFormatError } from './errors.mjs';
import { DNS_MAX_LABEL, DNS_MAX_NAME, DNS_MAX_POINTER_OFFSET } from './dns-constants.mjs';

export class DnsWriter {
  constructor() {
    this.bytes = [];
  }

  get length() {
    return this.bytes.length;
  }

  u8(value) {
    if (!Number.isInteger(value) || value < 0 || value > 0xff) {
      throw new DnsError(`u8 out of range: ${value}`);
    }
    this.bytes.push(value);
    return this;
  }

  u16(value) {
    if (!Number.isInteger(value) || value < 0 || value > 0xffff) {
      throw new DnsError(`u16 out of range: ${value}`);
    }
    this.bytes.push((value >> 8) & 0xff, value & 0xff);
    return this;
  }

  u32(value) {
    if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
      throw new DnsError(`u32 out of range: ${value}`);
    }
    this.bytes.push(
      (value >>> 24) & 0xff,
      (value >>> 16) & 0xff,
      (value >>> 8) & 0xff,
      value & 0xff,
    );
    return this;
  }

  raw(buffer) {
    for (const byte of buffer) {
      this.bytes.push(byte);
    }
    return this;
  }

  patchU16(offset, value) {
    if (offset < 0 || offset + 1 >= this.bytes.length) {
      throw new DnsError(`patchU16 offset out of range: ${offset}`);
    }
    if (!Number.isInteger(value) || value < 0 || value > 0xffff) {
      throw new DnsError(`patchU16 value out of range: ${value}`);
    }
    this.bytes[offset] = (value >> 8) & 0xff;
    this.bytes[offset + 1] = value & 0xff;
    return this;
  }

  reserveU16() {
    const offset = this.length;
    this.u16(0);
    return offset;
  }

  toBuffer() {
    return Buffer.from(this.bytes);
  }
}

export class DnsReader {
  constructor(buffer, offset = 0) {
    if (!Buffer.isBuffer(buffer)) {
      buffer = Buffer.from(buffer);
    }
    this.buffer = buffer;
    this.offset = offset;
  }

  get remaining() {
    return this.buffer.length - this.offset;
  }

  ensure(count, what = 'field') {
    if (count < 0 || this.offset + count > this.buffer.length) {
      throw new DnsFormatError(
        `truncated DNS message: need ${count} bytes for ${what} at ${this.offset}`,
      );
    }
  }

  u8() {
    this.ensure(1, 'u8');
    const value = this.buffer[this.offset];
    this.offset += 1;
    return value;
  }

  u16() {
    this.ensure(2, 'u16');
    const value = this.buffer.readUInt16BE(this.offset);
    this.offset += 2;
    return value;
  }

  u32() {
    this.ensure(4, 'u32');
    const value = this.buffer.readUInt32BE(this.offset);
    this.offset += 4;
    return value;
  }

  bytes(count) {
    this.ensure(count, 'bytes');
    const value = Buffer.from(this.buffer.subarray(this.offset, this.offset + count));
    this.offset += count;
    return value;
  }

  name() {
    const result = decodeName(this.buffer, this.offset);
    this.offset = result.nextOffset;
    return result.name;
  }
}

const LABEL_PATTERN = /^[A-Za-z0-9_*-]+$/;

export function splitLabels(name) {
  if (name === '.' || name === '') {
    return [];
  }
  const trimmed = name.endsWith('.') ? name.slice(0, -1) : name;
  if (trimmed === '') {
    return [];
  }
  return trimmed.split('.');
}

export function validateLabel(label) {
  if (typeof label !== 'string' || label.length === 0) {
    throw new DnsError('DNS label must be a non-empty string');
  }
  const byteLength = Buffer.byteLength(label, 'utf8');
  if (byteLength > DNS_MAX_LABEL) {
    throw new DnsError(`DNS label too long (${byteLength} > ${DNS_MAX_LABEL}): ${label}`);
  }
  if (!LABEL_PATTERN.test(label)) {
    throw new DnsError(`invalid characters in DNS label: ${label}`);
  }
  if (label.startsWith('-') || label.endsWith('-')) {
    throw new DnsError(`DNS label must not start or end with a hyphen: ${label}`);
  }
  return label;
}

export function normalizeName(name, origin = null) {
  if (name === undefined || name === null || name === '') {
    if (origin) {
      return normalizeName(origin);
    }
    return '.';
  }
  if (typeof name !== 'string') {
    throw new DnsError(`DNS name must be a string, got ${typeof name}`);
  }
  let result = name.trim();
  if (result === '@') {
    if (!origin) {
      throw new DnsError('@ used without an origin');
    }
    return normalizeName(origin);
  }
  if (result === '.') {
    return '.';
  }
  if (!result.endsWith('.')) {
    if (origin) {
      const base = normalizeName(origin);
      result = base === '.' ? `${result}.` : `${result}.${base}`;
    } else {
      result = `${result}.`;
    }
  }
  const labels = splitLabels(result);
  for (const label of labels) {
    validateLabel(label);
  }
  const wireLength = labels.reduce((sum, label) => sum + 1 + Buffer.byteLength(label), 1);
  if (wireLength > DNS_MAX_NAME) {
    throw new DnsError(`DNS name too long (${wireLength} > ${DNS_MAX_NAME}): ${name}`);
  }
  return `${labels.join('.')}.`.toLowerCase();
}

export function isSubdomain(name, parent) {
  const child = normalizeName(name);
  const base = normalizeName(parent);
  if (base === '.') {
    return true;
  }
  return child === base || child.endsWith(`.${base}`);
}

export function parentName(name) {
  const labels = splitLabels(normalizeName(name));
  if (labels.length === 0) {
    return null;
  }
  if (labels.length === 1) {
    return '.';
  }
  return `${labels.slice(1).join('.')}.`;
}

export function relativeName(name, origin) {
  const full = normalizeName(name);
  const base = normalizeName(origin);
  if (full === base) {
    return '@';
  }
  if (base !== '.' && full.endsWith(`.${base}`)) {
    return full.slice(0, -(base.length + 1));
  }
  return full;
}

export function commonSuffix(a, b) {
  const labelsA = splitLabels(normalizeName(a));
  const labelsB = splitLabels(normalizeName(b));
  const common = [];
  let i = labelsA.length - 1;
  let j = labelsB.length - 1;
  while (i >= 0 && j >= 0 && labelsA[i] === labelsB[j]) {
    common.unshift(labelsA[i]);
    i -= 1;
    j -= 1;
  }
  if (common.length === 0) {
    return '.';
  }
  return `${common.join('.')}.`;
}

export function nameKey(name) {
  return normalizeName(name);
}

export class NameCompressor {
  constructor(enabled = true) {
    this.enabled = enabled;
    this.pointers = new Map();
  }

  reset() {
    this.pointers.clear();
  }

  write(writer, name) {
    const fqdn = normalizeName(name);
    const labels = splitLabels(fqdn);
    for (let i = 0; i < labels.length; i += 1) {
      const suffix = `${labels.slice(i).join('.')}.`;
      if (this.enabled && this.pointers.has(suffix)) {
        writer.u16(0xc000 | this.pointers.get(suffix));
        return writer;
      }
      if (this.enabled && writer.length <= DNS_MAX_POINTER_OFFSET) {
        this.pointers.set(suffix, writer.length);
      }
      const labelBytes = Buffer.from(labels[i], 'utf8');
      writer.u8(labelBytes.length);
      writer.raw(labelBytes);
    }
    writer.u8(0);
    return writer;
  }
}

export function encodeName(name, compressor = null, baseOffset = 0) {
  const writer = new DnsWriter();
  if (baseOffset !== 0) {
    writer.raw(Buffer.alloc(baseOffset));
  }
  const comp = compressor ?? new NameCompressor(false);
  comp.write(writer, name);
  const buffer = writer.toBuffer();
  return baseOffset === 0 ? buffer : buffer.subarray(baseOffset);
}

export function decodeName(buffer, offset = 0) {
  if (!Buffer.isBuffer(buffer)) {
    buffer = Buffer.from(buffer);
  }
  const labels = [];
  let cursor = offset;
  let nextOffset = null;
  let jumps = 0;
  const visited = new Set();
  for (;;) {
    if (cursor >= buffer.length) {
      throw new DnsFormatError(`DNS name runs past end of message at ${cursor}`);
    }
    if (visited.has(cursor)) {
      throw new DnsFormatError(`DNS compression pointer loop at ${cursor}`);
    }
    visited.add(cursor);
    const length = buffer[cursor];
    if (length === 0) {
      cursor += 1;
      if (nextOffset === null) {
        nextOffset = cursor;
      }
      break;
    }
    const tag = length & 0xc0;
    if (tag === 0xc0) {
      if (cursor + 1 >= buffer.length) {
        throw new DnsFormatError('truncated DNS compression pointer');
      }
      const pointer = ((length & 0x3f) << 8) | buffer[cursor + 1];
      if (pointer >= buffer.length) {
        throw new DnsFormatError(`DNS compression pointer out of range: ${pointer}`);
      }
      if (nextOffset === null) {
        nextOffset = cursor + 2;
      }
      jumps += 1;
      if (jumps > 128) {
        throw new DnsFormatError('too many DNS compression pointer jumps');
      }
      cursor = pointer;
      continue;
    }
    if (tag !== 0) {
      throw new DnsFormatError(`reserved DNS label type bits: 0x${length.toString(16)}`);
    }
    if (length > DNS_MAX_LABEL) {
      throw new DnsFormatError(`DNS label too long: ${length}`);
    }
    const start = cursor + 1;
    const end = start + length;
    if (end > buffer.length) {
      throw new DnsFormatError('truncated DNS label');
    }
    labels.push(buffer.toString('utf8', start, end));
    const wireLength = labels.reduce((sum, label) => sum + 1 + Buffer.byteLength(label), 1);
    if (wireLength > DNS_MAX_NAME) {
      throw new DnsFormatError('decoded DNS name exceeds 255 bytes');
    }
    cursor = end;
  }
  const name = labels.length === 0 ? '.' : `${labels.join('.')}.`;
  return { name: name.toLowerCase(), nextOffset };
}

export function escapeTxtString(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}
