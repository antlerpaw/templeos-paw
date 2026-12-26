import { HpackError } from './errors.mjs';
import { huffmanDecode, huffmanEncode, huffmanEncodedLength } from './hpack-huffman.mjs';
import { HPACK_DEFAULT_TABLE_SIZE, HeaderTable } from './hpack-table.mjs';

export function encodeInteger(value, prefixBits, prefixValue = 0) {
  if (!Number.isInteger(value) || value < 0) {
    throw new HpackError(`HPACK integer must be a non-negative integer, got ${value}`);
  }
  if (!Number.isInteger(prefixBits) || prefixBits < 1 || prefixBits > 8) {
    throw new HpackError(`HPACK prefix bits must be 1..8, got ${prefixBits}`);
  }
  const maxPrefix = 2 ** prefixBits - 1;
  if (value < maxPrefix) {
    return Buffer.from([prefixValue | value]);
  }
  const out = [prefixValue | maxPrefix];
  let remaining = value - maxPrefix;
  while (remaining >= 128) {
    out.push((remaining % 128) + 128);
    remaining = Math.floor(remaining / 128);
  }
  out.push(remaining);
  return Buffer.from(out);
}

export function decodeInteger(buffer, offset, prefixBits) {
  if (offset >= buffer.length) {
    throw new HpackError('truncated HPACK integer');
  }
  const maxPrefix = 2 ** prefixBits - 1;
  let value = buffer[offset] & maxPrefix;
  let cursor = offset + 1;
  if (value < maxPrefix) {
    return { value, nextOffset: cursor };
  }
  let shift = 0;
  for (;;) {
    if (cursor >= buffer.length) {
      throw new HpackError('truncated HPACK integer continuation');
    }
    const byte = buffer[cursor];
    cursor += 1;
    value += (byte & 0x7f) * 2 ** shift;
    shift += 7;
    if (shift > 56) {
      throw new HpackError('HPACK integer is too large');
    }
    if ((byte & 0x80) === 0) {
      break;
    }
  }
  if (!Number.isSafeInteger(value)) {
    throw new HpackError('HPACK integer exceeds safe range');
  }
  return { value, nextOffset: cursor };
}

export function encodeString(value, options = {}) {
  const raw = Buffer.from(String(value), 'utf8');
  const useHuffman = options.huffman === true
    || (options.huffman !== false && huffmanEncodedLength(raw) < raw.length);
  const payload = useHuffman ? huffmanEncode(raw) : raw;
  const prefix = encodeInteger(payload.length, 7, useHuffman ? 0x80 : 0x00);
  return Buffer.concat([prefix, payload]);
}

export function decodeString(buffer, offset) {
  if (offset >= buffer.length) {
    throw new HpackError('truncated HPACK string');
  }
  const huffman = (buffer[offset] & 0x80) !== 0;
  const { value: length, nextOffset } = decodeInteger(buffer, offset, 7);
  const end = nextOffset + length;
  if (end > buffer.length) {
    throw new HpackError(`HPACK string of ${length} bytes overruns header block`);
  }
  const payload = buffer.subarray(nextOffset, end);
  const decoded = huffman ? huffmanDecode(payload) : Buffer.from(payload);
  return { value: decoded.toString('utf8'), huffman, nextOffset: end };
}

const NEVER_INDEXED_NAMES = new Set([
  'authorization',
  'cookie',
  'proxy-authorization',
  'set-cookie',
]);

export function normalizeHeaders(headers) {
  if (Array.isArray(headers)) {
    return headers.map((entry) => {
      if (Array.isArray(entry)) {
        return [String(entry[0]).toLowerCase(), String(entry[1])];
      }
      if (entry && typeof entry === 'object' && 'name' in entry) {
        return [String(entry.name).toLowerCase(), String(entry.value)];
      }
      throw new HpackError('header entries must be [name, value] pairs or {name, value}');
    });
  }
  if (headers && typeof headers === 'object') {
    const pairs = [];
    for (const [name, value] of Object.entries(headers)) {
      if (Array.isArray(value)) {
        for (const item of value) {
          pairs.push([name.toLowerCase(), String(item)]);
        }
      } else if (value !== undefined && value !== null) {
        pairs.push([name.toLowerCase(), String(value)]);
      }
    }
    return pairs;
  }
  throw new HpackError('headers must be an array of pairs or a plain object');
}

export class HpackEncoder {
  constructor(options = {}) {
    this.table = new HeaderTable(options.maxTableSize ?? HPACK_DEFAULT_TABLE_SIZE);
    this.huffman = options.huffman !== false;
    this.indexing = options.indexing !== false;
    this.pendingTableSize = null;
  }

  setMaxTableSize(size) {
    this.table.setMaxDynamicSize(size);
    this.pendingTableSize = size;
  }

  encode(headers, options = {}) {
    const pairs = normalizeHeaders(headers);
    const chunks = [];
    const huffman = options.huffman === undefined ? this.huffman : options.huffman;
    if (this.pendingTableSize !== null) {
      chunks.push(encodeInteger(this.pendingTableSize, 5, 0x20));
      this.pendingTableSize = null;
    }
    for (const [name, value] of pairs) {
      if (name.length === 0) {
        throw new HpackError('header name must not be empty');
      }
      const exactIndex = this.table.findExact(name, value);
      if (exactIndex > 0) {
        chunks.push(encodeInteger(exactIndex, 7, 0x80));
        continue;
      }
      const nameIndex = this.table.findName(name);
      const sensitive = NEVER_INDEXED_NAMES.has(name) || options.neverIndex?.includes(name);
      const shouldIndex = this.indexing && !sensitive && options.indexing !== false;
      if (sensitive) {
        chunks.push(encodeInteger(nameIndex, 4, 0x10));
        if (nameIndex === 0) {
          chunks.push(encodeString(name, { huffman }));
        }
        chunks.push(encodeString(value, { huffman }));
      } else if (shouldIndex) {
        chunks.push(encodeInteger(nameIndex, 6, 0x40));
        if (nameIndex === 0) {
          chunks.push(encodeString(name, { huffman }));
        }
        chunks.push(encodeString(value, { huffman }));
        this.table.add(name, value);
      } else {
        chunks.push(encodeInteger(nameIndex, 4, 0x00));
        if (nameIndex === 0) {
          chunks.push(encodeString(name, { huffman }));
        }
        chunks.push(encodeString(value, { huffman }));
      }
    }
    return Buffer.concat(chunks);
  }

  snapshot() {
    return this.table.snapshot();
  }
}

export class HpackDecoder {
  constructor(options = {}) {
    this.maxAllowedTableSize = options.maxTableSize ?? HPACK_DEFAULT_TABLE_SIZE;
    this.table = new HeaderTable(this.maxAllowedTableSize);
    this.maxHeaderListSize = options.maxHeaderListSize ?? 65536;
  }

  setMaxTableSize(size) {
    this.maxAllowedTableSize = size;
  }

  decode(input) {
    const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input);
    const headers = [];
    let offset = 0;
    let sawHeaderField = false;
    let listSize = 0;
    while (offset < buffer.length) {
      const byte = buffer[offset];
      if ((byte & 0x80) !== 0) {
        sawHeaderField = true;
        const { value: index, nextOffset } = decodeInteger(buffer, offset, 7);
        offset = nextOffset;
        if (index === 0) {
          throw new HpackError('HPACK indexed field with index 0');
        }
        const entry = this.table.get(index);
        headers.push([entry.name, entry.value]);
        listSize += entry.name.length + entry.value.length + 32;
      } else if ((byte & 0xc0) === 0x40) {
        sawHeaderField = true;
        const { value: index, nextOffset } = decodeInteger(buffer, offset, 6);
        offset = nextOffset;
        let name;
        if (index === 0) {
          const decoded = decodeString(buffer, offset);
          name = decoded.value;
          offset = decoded.nextOffset;
        } else {
          name = this.table.get(index).name;
        }
        const decodedValue = decodeString(buffer, offset);
        offset = decodedValue.nextOffset;
        headers.push([name, decodedValue.value]);
        listSize += name.length + decodedValue.value.length + 32;
        this.table.add(name, decodedValue.value);
      } else if ((byte & 0xe0) === 0x20) {
        if (sawHeaderField) {
          throw new HpackError('HPACK dynamic table size update must start the header block');
        }
        const { value: size, nextOffset } = decodeInteger(buffer, offset, 5);
        offset = nextOffset;
        if (size > this.maxAllowedTableSize) {
          throw new HpackError(
            `HPACK dynamic table size ${size} exceeds limit ${this.maxAllowedTableSize}`,
          );
        }
        this.table.setMaxDynamicSize(size);
      } else {
        sawHeaderField = true;
        const neverIndexed = (byte & 0xf0) === 0x10;
        const { value: index, nextOffset } = decodeInteger(buffer, offset, 4);
        offset = nextOffset;
        let name;
        if (index === 0) {
          const decoded = decodeString(buffer, offset);
          name = decoded.value;
          offset = decoded.nextOffset;
        } else {
          name = this.table.get(index).name;
        }
        const decodedValue = decodeString(buffer, offset);
        offset = decodedValue.nextOffset;
        headers.push([name, decodedValue.value]);
        listSize += name.length + decodedValue.value.length + 32;
        void neverIndexed;
      }
      if (listSize > this.maxHeaderListSize) {
        throw new HpackError(`HPACK header list exceeds ${this.maxHeaderListSize} bytes`);
      }
    }
    return headers;
  }

  snapshot() {
    return this.table.snapshot();
  }
}

export function headersToObject(pairs) {
  const object = {};
  for (const [name, value] of pairs) {
    if (Object.hasOwn(object, name)) {
      if (Array.isArray(object[name])) {
        object[name].push(value);
      } else {
        object[name] = [object[name], value];
      }
    } else {
      object[name] = value;
    }
  }
  return object;
}

export function validateHeaderList(pairs, options = {}) {
  const errors = [];
  let sawRegular = false;
  const pseudoSeen = new Set();
  for (const [name, value] of pairs) {
    if (name !== name.toLowerCase()) {
      errors.push(`header name is not lowercase: ${name}`);
    }
    if (/[\0\r\n]/.test(name) || /[\0\r\n]/.test(value)) {
      errors.push(`header contains NUL/CR/LF: ${name}`);
    }
    if (name.startsWith(':')) {
      if (sawRegular) {
        errors.push(`pseudo-header ${name} appears after regular headers`);
      }
      if (pseudoSeen.has(name)) {
        errors.push(`duplicate pseudo-header ${name}`);
      }
      pseudoSeen.add(name);
    } else {
      sawRegular = true;
      if (['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade'].includes(name)) {
        errors.push(`connection-specific header forbidden in HTTP/2: ${name}`);
      }
      if (name === 'te' && value !== 'trailers') {
        errors.push('te header may only carry "trailers" in HTTP/2');
      }
    }
  }
  if (options.request) {
    for (const required of [':method', ':scheme', ':path']) {
      if (!pseudoSeen.has(required)) {
        errors.push(`request is missing pseudo-header ${required}`);
      }
    }
  }
  if (options.response && !pseudoSeen.has(':status')) {
    errors.push('response is missing pseudo-header :status');
  }
  return { valid: errors.length === 0, errors };
}
