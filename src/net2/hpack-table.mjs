import { HpackError } from './errors.mjs';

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
].map((entry) => Object.freeze(entry)));

export const HPACK_STATIC_SIZE = HPACK_STATIC_TABLE.length;
export const HPACK_ENTRY_OVERHEAD = 32;
export const HPACK_DEFAULT_TABLE_SIZE = 4096;

export function headerEntrySize(name, value) {
  return Buffer.byteLength(String(name), 'utf8') + Buffer.byteLength(String(value), 'utf8') + HPACK_ENTRY_OVERHEAD;
}

export class DynamicTable {
  constructor(maxSize = HPACK_DEFAULT_TABLE_SIZE) {
    if (!Number.isInteger(maxSize) || maxSize < 0) {
      throw new HpackError(`invalid HPACK dynamic table size: ${maxSize}`);
    }
    this.maxSize = maxSize;
    this.entries = [];
    this.size = 0;
  }

  get length() {
    return this.entries.length;
  }

  setMaxSize(maxSize) {
    if (!Number.isInteger(maxSize) || maxSize < 0) {
      throw new HpackError(`invalid HPACK dynamic table size: ${maxSize}`);
    }
    this.maxSize = maxSize;
    this.evict();
  }

  evict() {
    let evicted = 0;
    while (this.size > this.maxSize && this.entries.length > 0) {
      const removed = this.entries.pop();
      this.size -= headerEntrySize(removed[0], removed[1]);
      evicted += 1;
    }
    return evicted;
  }

  add(name, value) {
    const entrySize = headerEntrySize(name, value);
    this.entries.unshift([String(name), String(value)]);
    this.size += entrySize;
    this.evict();
    return entrySize <= this.maxSize;
  }

  get(index) {
    const entry = this.entries[index];
    if (!entry) {
      throw new HpackError(`HPACK dynamic table index out of range: ${index}`);
    }
    return entry;
  }

  clear() {
    this.entries = [];
    this.size = 0;
  }

  snapshot() {
    return this.entries.map(([name, value], i) => ({
      index: HPACK_STATIC_SIZE + 1 + i,
      name,
      value,
      size: headerEntrySize(name, value),
    }));
  }
}

export class HeaderTable {
  constructor(maxDynamicSize = HPACK_DEFAULT_TABLE_SIZE) {
    this.dynamic = new DynamicTable(maxDynamicSize);
  }

  get dynamicSize() {
    return this.dynamic.size;
  }

  get maxDynamicSize() {
    return this.dynamic.maxSize;
  }

  get totalEntries() {
    return HPACK_STATIC_SIZE + this.dynamic.length;
  }

  setMaxDynamicSize(size) {
    this.dynamic.setMaxSize(size);
  }

  add(name, value) {
    return this.dynamic.add(name, value);
  }

  get(index) {
    if (!Number.isInteger(index) || index <= 0) {
      throw new HpackError(`invalid HPACK index: ${index}`);
    }
    if (index <= HPACK_STATIC_SIZE) {
      const [name, value] = HPACK_STATIC_TABLE[index - 1];
      return { name, value, index, source: 'static' };
    }
    const dynamicIndex = index - HPACK_STATIC_SIZE - 1;
    if (dynamicIndex >= this.dynamic.length) {
      throw new HpackError(
        `HPACK index ${index} out of range (table has ${this.totalEntries} entries)`,
      );
    }
    const [name, value] = this.dynamic.get(dynamicIndex);
    return { name, value, index, source: 'dynamic' };
  }

  findExact(name, value) {
    const lowerName = String(name).toLowerCase();
    for (let i = 0; i < HPACK_STATIC_SIZE; i += 1) {
      const [entryName, entryValue] = HPACK_STATIC_TABLE[i];
      if (entryName === lowerName && entryValue === value) {
        return i + 1;
      }
    }
    for (let i = 0; i < this.dynamic.length; i += 1) {
      const [entryName, entryValue] = this.dynamic.entries[i];
      if (entryName === lowerName && entryValue === value) {
        return HPACK_STATIC_SIZE + 1 + i;
      }
    }
    return 0;
  }

  findName(name) {
    const lowerName = String(name).toLowerCase();
    for (let i = 0; i < this.dynamic.length; i += 1) {
      if (this.dynamic.entries[i][0] === lowerName) {
        return HPACK_STATIC_SIZE + 1 + i;
      }
    }
    for (let i = 0; i < HPACK_STATIC_SIZE; i += 1) {
      if (HPACK_STATIC_TABLE[i][0] === lowerName) {
        return i + 1;
      }
    }
    return 0;
  }

  snapshot() {
    return {
      staticEntries: HPACK_STATIC_SIZE,
      dynamicEntries: this.dynamic.snapshot(),
      dynamicSize: this.dynamic.size,
      maxDynamicSize: this.dynamic.maxSize,
    };
  }
}
