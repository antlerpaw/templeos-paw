import {
  ByteReader,
  ByteWriter,
  CorruptionError,
  DatabaseError,
  crc32,
  utf8Decode,
  utf8Encode,
} from "./util.mjs";

export const PAGE_MAGIC = "PAWP";
export const IMAGE_MAGIC = "PAWDB002";
export const PAGE_HEADER_SIZE = 32;
export const PAGE_TYPES = Object.freeze({
  free: 0,
  leaf: 1,
  internal: 2,
  overflow: 3,
  meta: 4,
});

export class Page {
  constructor(id, pageSize, type = PAGE_TYPES.leaf) {
    this.id = id;
    this.pageSize = pageSize;
    this.type = type;
    this.data = new Uint8Array(pageSize);
    this.pinCount = 0;
    this.dirty = false;
    this.lsn = 0;
    this.nextPage = -1;
    this.payloadLength = 0;
  }
  get capacity() {
    return this.pageSize - PAGE_HEADER_SIZE;
  }
  writePayload(bytes) {
    if (bytes.length > this.capacity) {
      throw new DatabaseError(
        `payload ${bytes.length} exceeds page capacity ${this.capacity}`,
        "PAGE_OVERFLOW",
      );
    }
    this.data.fill(0);
    this.data.set(bytes, PAGE_HEADER_SIZE);
    this.payloadLength = bytes.length;
    this.dirty = true;
    this.stampHeader();
  }
  readPayload() {
    this.verifyChecksum();
    return this.data.slice(
      PAGE_HEADER_SIZE,
      PAGE_HEADER_SIZE + this.payloadLength,
    );
  }
  stampHeader() {
    const view = new DataView(this.data.buffer, this.data.byteOffset);
    this.data.set(utf8Encode(PAGE_MAGIC), 0);
    view.setUint32(4, this.id, true);
    view.setUint8(8, this.type);
    view.setUint32(12, this.payloadLength, true);
    view.setInt32(16, this.nextPage, true);
    view.setBigUint64(20, BigInt(this.lsn), true);
    view.setUint32(28, 0, true);
    const checksum = crc32(this.data);
    view.setUint32(28, checksum, true);
  }
  verifyChecksum() {
    const view = new DataView(this.data.buffer, this.data.byteOffset);
    const magic = utf8Decode(this.data.slice(0, 4));
    if (magic !== PAGE_MAGIC) {
      throw new CorruptionError(`page ${this.id} has bad magic`);
    }
    const stored = view.getUint32(28, true);
    const copy = new Uint8Array(this.data);
    new DataView(copy.buffer).setUint32(28, 0, true);
    const computed = crc32(copy);
    if (stored !== computed) {
      throw new CorruptionError(
        `page ${this.id} checksum mismatch stored=${stored} computed=${computed}`,
      );
    }
    return true;
  }
  static decode(id, bytes, pageSize) {
    if (bytes.length !== pageSize) {
      throw new CorruptionError(
        `page ${id} has length ${bytes.length}, expected ${pageSize}`,
      );
    }
    const page = new Page(id, pageSize);
    page.data.set(bytes);
    const view = new DataView(page.data.buffer, page.data.byteOffset);
    page.type = view.getUint8(8);
    page.payloadLength = view.getUint32(12, true);
    page.nextPage = view.getInt32(16, true);
    page.lsn = Number(view.getBigUint64(20, true));
    if (page.payloadLength > page.capacity) {
      throw new CorruptionError(`page ${id} payload length out of range`);
    }
    page.verifyChecksum();
    page.dirty = false;
    return page;
  }
  cloneData() {
    this.stampHeader();
    return new Uint8Array(this.data);
  }
}

export class Pager {
  constructor(options = {}) {
    this.pageSize = options.pageSize ?? 4096;
    this.cacheCapacity = options.cacheCapacity ?? 64;
    if (!Number.isInteger(this.pageSize) || this.pageSize < 256) {
      throw new DatabaseError("pageSize must be an integer >= 256", "CONFIG");
    }
    if ((this.pageSize & (this.pageSize - 1)) !== 0) {
      throw new DatabaseError("pageSize must be a power of two", "CONFIG");
    }
    if (!Number.isInteger(this.cacheCapacity) || this.cacheCapacity < 2) {
      throw new DatabaseError("cacheCapacity must be an integer >= 2", "CONFIG");
    }
    this.backing = new Map();
    this.cache = new Map();
    this.freeList = [];
    this.nextPageId = 0;
    this.currentLsn = 0;
    this.stats = {
      reads: 0,
      writes: 0,
      hits: 0,
      misses: 0,
      evictions: 0,
      writebacks: 0,
      allocations: 0,
      frees: 0,
      flushes: 0,
    };
    if (options.image) {
      this.importImage(options.image);
    }
  }
  get pageCount() {
    return this.nextPageId;
  }
  get cachedCount() {
    return this.cache.size;
  }
  get dirtyCount() {
    let count = 0;
    for (const page of this.cache.values()) {
      if (page.dirty) {
        count++;
      }
    }
    return count;
  }
  allocate(type = PAGE_TYPES.leaf) {
    let id;
    if (this.freeList.length > 0) {
      id = this.freeList.pop();
    } else {
      id = this.nextPageId++;
    }
    const page = new Page(id, this.pageSize, type);
    page.lsn = this.currentLsn;
    page.writePayload(new Uint8Array(0));
    this.stats.allocations++;
    this.insertIntoCache(page);
    return page;
  }
  fetch(pageId) {
    this.assertPageId(pageId);
    const cached = this.cache.get(pageId);
    if (cached) {
      this.stats.hits++;
      this.cache.delete(pageId);
      this.cache.set(pageId, cached);
      return cached;
    }
    this.stats.misses++;
    this.stats.reads++;
    const stored = this.backing.get(pageId);
    if (!stored) {
      throw new CorruptionError(`page ${pageId} does not exist`);
    }
    const page = Page.decode(pageId, stored, this.pageSize);
    this.insertIntoCache(page);
    return page;
  }
  pin(pageId) {
    const page = this.fetch(pageId);
    page.pinCount++;
    return page;
  }
  unpin(pageId, dirty = false) {
    const page = this.cache.get(pageId);
    if (!page) {
      throw new DatabaseError(`cannot unpin uncached page ${pageId}`, "PAGER");
    }
    if (page.pinCount <= 0) {
      throw new DatabaseError(`page ${pageId} pin count underflow`, "PAGER");
    }
    page.pinCount--;
    if (dirty) {
      this.markDirty(page);
    }
    return page;
  }
  markDirty(page) {
    page.dirty = true;
    page.lsn = this.currentLsn;
    page.stampHeader();
  }
  writePage(page) {
    page.stampHeader();
    this.backing.set(page.id, new Uint8Array(page.data));
    page.dirty = false;
    this.stats.writes++;
  }
  flush() {
    let flushed = 0;
    for (const page of this.cache.values()) {
      if (page.dirty) {
        this.writePage(page);
        flushed++;
      }
    }
    this.stats.flushes++;
    return flushed;
  }
  flushPage(pageId) {
    const page = this.cache.get(pageId);
    if (!page || !page.dirty) {
      return false;
    }
    this.writePage(page);
    return true;
  }
  free(pageId) {
    this.assertPageId(pageId);
    if (this.freeList.includes(pageId)) {
      throw new DatabaseError(`page ${pageId} freed twice`, "PAGER");
    }
    const page = this.cache.get(pageId);
    if (page && page.pinCount > 0) {
      throw new DatabaseError(`cannot free pinned page ${pageId}`, "PAGER");
    }
    this.cache.delete(pageId);
    this.backing.delete(pageId);
    this.freeList.push(pageId);
    this.stats.frees++;
  }
  insertIntoCache(page) {
    if (this.cache.has(page.id)) {
      this.cache.delete(page.id);
    }
    this.cache.set(page.id, page);
    while (this.cache.size > this.cacheCapacity) {
      if (!this.evictOne(page.id)) {
        break;
      }
    }
  }
  evictOne(protectedId = -1) {
    for (const [id, page] of this.cache.entries()) {
      if (id === protectedId) {
        continue;
      }
      if (page.pinCount > 0) {
        continue;
      }
      if (page.dirty) {
        this.writePage(page);
        this.stats.writebacks++;
      }
      this.cache.delete(id);
      this.stats.evictions++;
      return true;
    }
    return false;
  }
  evictAll() {
    let evicted = 0;
    for (const [id, page] of [...this.cache.entries()]) {
      if (page.pinCount > 0) {
        continue;
      }
      if (page.dirty) {
        this.writePage(page);
        this.stats.writebacks++;
      }
      this.cache.delete(id);
      evicted++;
    }
    this.stats.evictions += evicted;
    return evicted;
  }
  assertPageId(pageId) {
    if (!Number.isInteger(pageId) || pageId < 0 || pageId >= this.nextPageId) {
      throw new DatabaseError(`invalid page id ${pageId}`, "PAGER");
    }
    if (this.freeList.includes(pageId)) {
      throw new DatabaseError(`page ${pageId} is free`, "PAGER");
    }
  }
  exists(pageId) {
    return (
      Number.isInteger(pageId) &&
      pageId >= 0 &&
      pageId < this.nextPageId &&
      !this.freeList.includes(pageId)
    );
  }
  setLsn(lsn) {
    if (lsn > this.currentLsn) {
      this.currentLsn = lsn;
    }
  }
  exportImage() {
    this.flush();
    const writer = new ByteWriter(this.pageSize * Math.max(1, this.nextPageId));
    writer.bytes(utf8Encode(IMAGE_MAGIC));
    writer.u32(this.pageSize);
    writer.u32(this.nextPageId);
    writer.u64(this.currentLsn);
    writer.u32(this.freeList.length);
    for (const id of this.freeList) {
      writer.u32(id);
    }
    for (let id = 0; id < this.nextPageId; id++) {
      const stored = this.backing.get(id);
      if (!stored) {
        writer.u8(0);
        continue;
      }
      writer.u8(1);
      writer.u32(crc32(stored));
      writer.bytes(stored);
    }
    const body = writer.finish();
    const trailer = new ByteWriter(4);
    trailer.u32(crc32(body));
    const out = new Uint8Array(body.length + 4);
    out.set(body, 0);
    out.set(trailer.finish(), body.length);
    return out;
  }
  importImage(image) {
    if (!(image instanceof Uint8Array) || image.length < 32) {
      throw new CorruptionError("database image too small");
    }
    const body = image.slice(0, image.length - 4);
    const trailer = new DataView(
      image.buffer,
      image.byteOffset + image.length - 4,
      4,
    );
    const storedChecksum = trailer.getUint32(0, true);
    if (crc32(body) !== storedChecksum) {
      throw new CorruptionError("database image checksum mismatch");
    }
    const reader = new ByteReader(body);
    reader.expectMagic(IMAGE_MAGIC);
    const pageSize = reader.u32();
    if (pageSize !== this.pageSize) {
      throw new CorruptionError(
        `image page size ${pageSize} != pager ${this.pageSize}`,
      );
    }
    this.nextPageId = reader.u32();
    this.currentLsn = reader.u64();
    const freeCount = reader.u32();
    this.freeList = [];
    for (let i = 0; i < freeCount; i++) {
      this.freeList.push(reader.u32());
    }
    this.backing.clear();
    this.cache.clear();
    for (let id = 0; id < this.nextPageId; id++) {
      const present = reader.u8();
      if (present === 0) {
        continue;
      }
      const checksum = reader.u32();
      const bytes = reader.bytes(this.pageSize);
      if (crc32(bytes) !== checksum) {
        throw new CorruptionError(`image page ${id} checksum mismatch`);
      }
      Page.decode(id, bytes, this.pageSize);
      this.backing.set(id, bytes);
    }
    if (reader.remaining() !== 0) {
      throw new CorruptionError("trailing bytes in database image");
    }
    return this;
  }
  verify() {
    const problems = [];
    const free = new Set(this.freeList);
    if (free.size !== this.freeList.length) {
      problems.push("duplicate ids in free list");
    }
    for (let id = 0; id < this.nextPageId; id++) {
      if (free.has(id)) {
        if (this.backing.has(id)) {
          problems.push(`free page ${id} still has backing data`);
        }
        continue;
      }
      const cached = this.cache.get(id);
      const stored = this.backing.get(id);
      if (!cached && !stored) {
        problems.push(`live page ${id} missing`);
        continue;
      }
      try {
        if (cached) {
          cached.verifyChecksum();
        } else {
          Page.decode(id, stored, this.pageSize);
        }
      } catch (error) {
        problems.push(error.message);
      }
    }
    return { ok: problems.length === 0, problems };
  }
  cacheHitRatio() {
    const total = this.stats.hits + this.stats.misses;
    if (total === 0) {
      return 0;
    }
    return this.stats.hits / total;
  }
  snapshotStats() {
    return {
      ...this.stats,
      pageSize: this.pageSize,
      pageCount: this.pageCount,
      cachedPages: this.cachedCount,
      dirtyPages: this.dirtyCount,
      freePages: this.freeList.length,
      cacheHitRatio: this.cacheHitRatio(),
      currentLsn: this.currentLsn,
    };
  }
  resetStats() {
    for (const key of Object.keys(this.stats)) {
      this.stats[key] = 0;
    }
  }
  writeOverflow(bytes) {
    const capacity = this.pageSize - PAGE_HEADER_SIZE;
    if (bytes.length === 0) {
      const page = this.allocate(PAGE_TYPES.overflow);
      page.nextPage = -1;
      page.writePayload(bytes);
      return page.id;
    }
    const chunks = [];
    for (let offset = 0; offset < bytes.length; offset += capacity) {
      chunks.push(bytes.slice(offset, offset + capacity));
    }
    const ids = chunks.map(() => this.allocate(PAGE_TYPES.overflow).id);
    for (let i = 0; i < chunks.length; i++) {
      const page = this.fetch(ids[i]);
      page.nextPage = i + 1 < ids.length ? ids[i + 1] : -1;
      page.writePayload(chunks[i]);
      this.markDirty(page);
    }
    return ids[0];
  }
  readOverflow(firstPageId) {
    const parts = [];
    let pageId = firstPageId;
    const seen = new Set();
    while (pageId !== -1) {
      if (seen.has(pageId)) {
        throw new CorruptionError("cycle in overflow chain");
      }
      seen.add(pageId);
      const page = this.fetch(pageId);
      if (page.type !== PAGE_TYPES.overflow) {
        throw new CorruptionError(`page ${pageId} is not overflow`);
      }
      parts.push(page.readPayload());
      pageId = page.nextPage;
    }
    let total = 0;
    for (const part of parts) {
      total += part.length;
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  }
  freeOverflow(firstPageId) {
    let pageId = firstPageId;
    const seen = new Set();
    while (pageId !== -1) {
      if (seen.has(pageId)) {
        throw new CorruptionError("cycle in overflow chain");
      }
      seen.add(pageId);
      const page = this.fetch(pageId);
      const next = page.nextPage;
      this.free(pageId);
      pageId = next;
    }
    return seen.size;
  }
}
