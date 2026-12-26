// HPACK header compression (RFC 7541), lite profile.
// Implements prefix integers, the static table, the dynamic table with
// eviction, indexed fields and the three literal forms. Huffman-coded
// strings are rejected explicitly instead of being silently misread.

import {
  WireError,
  concatBytes,
  decodeUtf8,
  encodeUtf8,
  toUint8Array,
} from './wire.mjs';

export const HPACK_STATIC_TABLE = Object.freeze([
  [':authority', ''],
  [':method', 'GET'],
  [':method', 'POST'],
  [':path', '/'],
  [':path', '/index.html'],
  [':scheme', 'http'],
  [':scheme', 'https'],
  [':status', '200'],
  [':status', '204'],
  [':status', '206'],
  [':status', '304'],
  [':status', '400'],
  [':status', '404'],
  [':status', '500'],
  ['accept-charset', ''],
  ['accept-encoding', 'gzip, deflate'],
  ['accept-language', ''],
  ['accept-ranges', ''],
  ['accept', ''],
  ['access-control-allow-origin', ''],
  ['age', ''],
  ['allow', ''],
  ['authorization', ''],
  ['cache-control', ''],
  ['content-disposition', ''],
  ['content-encoding', ''],
  ['content-language', ''],
  ['content-length', ''],
  ['content-location', ''],
  ['content-range', ''],
  ['content-type', ''],
  ['cookie', ''],
  ['date', ''],
  ['etag', ''],
  ['expect', ''],
  ['expires', ''],
  ['from', ''],
  ['host', ''],
  ['if-match', ''],
  ['if-modified-since', ''],
  ['if-none-match', ''],
  ['if-range', ''],
  ['if-unmodified-since', ''],
  ['last-modified', ''],
  ['link', ''],
  ['location', ''],
  ['max-forwards', ''],
  ['proxy-authenticate', ''],
  ['proxy-authorization', ''],
  ['range', ''],
  ['referer', ''],
  ['refresh', ''],
  ['retry-after', ''],
  ['server', ''],
  ['set-cookie', ''],
  ['strict-transport-security', ''],
  ['transfer-encoding', ''],
  ['user-agent', ''],
  ['vary', ''],
  ['via', ''],
  ['www-authenticate', ''],
]);

export class HpackError extends Error {
  constructor(message) {
    super(message);
    this.name = 'HpackError';
  }
}

export function encodeHpackInteger(value, prefixBits, prefixMask = 0) {
  if (!Number.isInteger(value) || value < 0) {
    throw new HpackError(`HPACK integer must be non-negative: ${value}`);
  }
  if (prefixBits < 1 || prefixBits > 8) {
    throw new HpackError(`bad HPACK prefix width ${prefixBits}`);
  }
  const limit = (1 << prefixBits) - 1;
  if (value < limit) {
    return Uint8Array.from([prefixMask | value]);
  }
  const out = [prefixMask | limit];
  let remaining = value - limit;
  while (remaining >= 128) {
    out.push((remaining % 128) + 128);
    remaining = Math.floor(remaining / 128);
  }
  out.push(remaining);
  return Uint8Array.from(out);
}

export function decodeHpackInteger(bytes, offset, prefixBits) {
  const input = toUint8Array(bytes);
  if (offset >= input.length) {
    throw new HpackError('truncated HPACK integer');
  }
  const limit = (1 << prefixBits) - 1;
  let value = input[offset] & limit;
  let pos = offset + 1;
  if (value < limit) {
    return { value, bytesRead: 1 };
  }
  let shift = 0;
  for (;;) {
    if (pos >= input.length) {
      throw new HpackError('truncated HPACK integer continuation');
    }
    const byte = input[pos];
    pos += 1;
    value += (byte & 0x7f) * (2 ** shift);
    if (value > Number.MAX_SAFE_INTEGER) {
      throw new HpackError('HPACK integer overflow');
    }
    shift += 7;
    if ((byte & 0x80) === 0) {
      break;
    }
    if (shift > 56) {
      throw new HpackError('HPACK integer is too long');
    }
  }
  return { value, bytesRead: pos - offset };
}

export function encodeHpackString(text) {
  const bytes = encodeUtf8(text);
  return concatBytes([encodeHpackInteger(bytes.length, 7, 0), bytes]);
}

export function decodeHpackString(bytes, offset) {
  const input = toUint8Array(bytes);
  if (offset >= input.length) {
    throw new HpackError('truncated HPACK string');
  }
  const huffman = (input[offset] & 0x80) !== 0;
  if (huffman) {
    throw new HpackError(
      'Huffman-coded HPACK strings are outside the lite profile',
    );
  }
  const { value: length, bytesRead } = decodeHpackInteger(input, offset, 7);
  const start = offset + bytesRead;
  if (start + length > input.length) {
    throw new HpackError('HPACK string overruns the header block');
  }
  const text = decodeUtf8(input.subarray(start, start + length), false);
  return { value: text, bytesRead: bytesRead + length };
}

export function headerEntrySize(name, value) {
  return encodeUtf8(name).length + encodeUtf8(value).length + 32;
}

export class HpackDynamicTable {
  constructor(maxSize = 4096) {
    this.maxSize = maxSize;
    this.entries = [];
    this.size = 0;
  }

  setMaxSize(maxSize) {
    if (!Number.isInteger(maxSize) || maxSize < 0) {
      throw new HpackError(`bad dynamic table size ${maxSize}`);
    }
    this.maxSize = maxSize;
    this.evict();
  }

  evict() {
    while (this.size > this.maxSize && this.entries.length > 0) {
      const removed = this.entries.pop();
      this.size -= headerEntrySize(removed[0], removed[1]);
    }
  }

  insert(name, value) {
    const entrySize = headerEntrySize(name, value);
    if (entrySize > this.maxSize) {
      this.entries = [];
      this.size = 0;
      return;
    }
    this.entries.unshift([name, value]);
    this.size += entrySize;
    this.evict();
  }

  get(dynamicIndex) {
    return this.entries[dynamicIndex] ?? null;
  }

  clear() {
    this.entries = [];
    this.size = 0;
  }
}

function normalizeHeaders(headers) {
  const list = [];
  if (Array.isArray(headers)) {
    for (const entry of headers) {
      if (Array.isArray(entry)) {
        list.push([String(entry[0]).toLowerCase(), String(entry[1] ?? '')]);
      } else if (entry && typeof entry === 'object') {
        list.push([
          String(entry.name).toLowerCase(),
          String(entry.value ?? ''),
        ]);
      }
    }
    return list;
  }
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (Array.isArray(value)) {
      for (const single of value) {
        list.push([name.toLowerCase(), String(single)]);
      }
    } else {
      list.push([name.toLowerCase(), String(value)]);
    }
  }
  return list;
}

const NEVER_INDEXED = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
]);

export class HpackEncoder {
  constructor(options = {}) {
    this.table = new HpackDynamicTable(options.maxTableSize ?? 4096);
    this.pendingTableSizeUpdate = null;
  }

  setMaxTableSize(size) {
    this.table.setMaxSize(size);
    this.pendingTableSizeUpdate = size;
  }

  findExact(name, value) {
    for (let i = 0; i < HPACK_STATIC_TABLE.length; i += 1) {
      const entry = HPACK_STATIC_TABLE[i];
      if (entry[0] === name && entry[1] === value) {
        return i + 1;
      }
    }
    for (let i = 0; i < this.table.entries.length; i += 1) {
      const entry = this.table.entries[i];
      if (entry[0] === name && entry[1] === value) {
        return HPACK_STATIC_TABLE.length + i + 1;
      }
    }
    return 0;
  }

  findName(name) {
    for (let i = 0; i < HPACK_STATIC_TABLE.length; i += 1) {
      if (HPACK_STATIC_TABLE[i][0] === name) {
        return i + 1;
      }
    }
    for (let i = 0; i < this.table.entries.length; i += 1) {
      if (this.table.entries[i][0] === name) {
        return HPACK_STATIC_TABLE.length + i + 1;
      }
    }
    return 0;
  }

  encode(headers, options = {}) {
    const parts = [];
    if (this.pendingTableSizeUpdate !== null) {
      parts.push(encodeHpackInteger(this.pendingTableSizeUpdate, 5, 0x20));
      this.pendingTableSizeUpdate = null;
    }
    for (const [name, value] of normalizeHeaders(headers)) {
      const exactIndex = this.findExact(name, value);
      if (exactIndex > 0 && !options.neverIndex) {
        parts.push(encodeHpackInteger(exactIndex, 7, 0x80));
        continue;
      }
      const sensitive = NEVER_INDEXED.has(name) || options.neverIndex;
      const nameIndex = this.findName(name);
      if (sensitive) {
        parts.push(encodeHpackInteger(nameIndex, 4, 0x10));
        if (nameIndex === 0) {
          parts.push(encodeHpackString(name));
        }
        parts.push(encodeHpackString(value));
        continue;
      }
      if (options.withoutIndexing) {
        parts.push(encodeHpackInteger(nameIndex, 4, 0x00));
        if (nameIndex === 0) {
          parts.push(encodeHpackString(name));
        }
        parts.push(encodeHpackString(value));
        continue;
      }
      parts.push(encodeHpackInteger(nameIndex, 6, 0x40));
      if (nameIndex === 0) {
        parts.push(encodeHpackString(name));
      }
      parts.push(encodeHpackString(value));
      this.table.insert(name, value);
    }
    return concatBytes(parts);
  }
}

export class HpackDecoder {
  constructor(options = {}) {
    this.table = new HpackDynamicTable(options.maxTableSize ?? 4096);
    this.maxTableSizeLimit = options.maxTableSize ?? 4096;
    this.maxHeaderListSize = options.maxHeaderListSize ?? 65536;
  }

  entryAt(index) {
    if (index === 0) {
      throw new HpackError('HPACK index zero is not a header field');
    }
    if (index <= HPACK_STATIC_TABLE.length) {
      return HPACK_STATIC_TABLE[index - 1];
    }
    const dynamic = this.table.get(index - HPACK_STATIC_TABLE.length - 1);
    if (!dynamic) {
      throw new HpackError(`HPACK index ${index} is out of range`);
    }
    return dynamic;
  }

  nameAt(index) {
    if (index === 0) {
      return null;
    }
    return this.entryAt(index)[0];
  }

  decode(bytes) {
    const input = toUint8Array(bytes);
    const headers = [];
    let pos = 0;
    let listSize = 0;
    let sawRegularHeader = false;
    const pushHeader = (name, value) => {
      listSize += headerEntrySize(name, value);
      if (listSize > this.maxHeaderListSize) {
        throw new HpackError('decoded header list exceeds the size limit');
      }
      if (!name.startsWith(':')) {
        sawRegularHeader = true;
      } else if (sawRegularHeader) {
        throw new HpackError(
          `pseudo-header ${name} arrived after regular headers`,
        );
      }
      headers.push([name, value]);
    };
    while (pos < input.length) {
      const byte = input[pos];
      if ((byte & 0x80) !== 0) {
        const { value: index, bytesRead } = decodeHpackInteger(
          input,
          pos,
          7,
        );
        pos += bytesRead;
        const [name, value] = this.entryAt(index);
        pushHeader(name, value);
        continue;
      }
      if ((byte & 0xe0) === 0x20) {
        if (headers.length > 0) {
          throw new HpackError(
            'dynamic table size update must start the header block',
          );
        }
        const { value: size, bytesRead } = decodeHpackInteger(
          input,
          pos,
          5,
        );
        pos += bytesRead;
        if (size > this.maxTableSizeLimit) {
          throw new HpackError(
            `dynamic table size ${size} exceeds the negotiated limit`,
          );
        }
        this.table.setMaxSize(size);
        continue;
      }
      if ((byte & 0xc0) === 0x40) {
        const { value: nameIndex, bytesRead } = decodeHpackInteger(
          input,
          pos,
          6,
        );
        pos += bytesRead;
        let name = this.nameAt(nameIndex);
        if (name === null) {
          const decoded = decodeHpackString(input, pos);
          name = decoded.value;
          pos += decoded.bytesRead;
        }
        const decodedValue = decodeHpackString(input, pos);
        pos += decodedValue.bytesRead;
        pushHeader(name, decodedValue.value);
        this.table.insert(name, decodedValue.value);
        continue;
      }
      const neverIndexed = (byte & 0xf0) === 0x10;
      const withoutIndexing = (byte & 0xf0) === 0x00;
      if (neverIndexed || withoutIndexing) {
        const { value: nameIndex, bytesRead } = decodeHpackInteger(
          input,
          pos,
          4,
        );
        pos += bytesRead;
        let name = this.nameAt(nameIndex);
        if (name === null) {
          const decoded = decodeHpackString(input, pos);
          name = decoded.value;
          pos += decoded.bytesRead;
        }
        const decodedValue = decodeHpackString(input, pos);
        pos += decodedValue.bytesRead;
        pushHeader(name, decodedValue.value);
        continue;
      }
      throw new HpackError(
        `unrecognized HPACK representation byte 0x${byte.toString(16)}`,
      );
    }
    return headers;
  }
}

export function headersToObject(headers) {
  const out = {};
  for (const [name, value] of headers) {
    if (name in out) {
      const existing = out[name];
      out[name] = Array.isArray(existing)
        ? [...existing, value]
        : [existing, value];
    } else {
      out[name] = value;
    }
  }
  return out;
}

export function validatePseudoHeaders(headers, kind) {
  const problems = [];
  const seen = new Set();
  for (const [name] of headers) {
    if (!name.startsWith(':')) {
      continue;
    }
    if (seen.has(name)) {
      problems.push(`duplicate pseudo-header ${name}`);
    }
    seen.add(name);
  }
  if (kind === 'request') {
    for (const required of [':method', ':scheme', ':path']) {
      if (!seen.has(required)) {
        problems.push(`request is missing ${required}`);
      }
    }
    if (seen.has(':status')) {
      problems.push('request must not carry :status');
    }
  }
  if (kind === 'response') {
    if (!seen.has(':status')) {
      problems.push('response is missing :status');
    }
    for (const forbidden of [':method', ':scheme', ':path', ':authority']) {
      if (seen.has(forbidden)) {
        problems.push(`response must not carry ${forbidden}`);
      }
    }
  }
  return problems;
}

export { WireError };
