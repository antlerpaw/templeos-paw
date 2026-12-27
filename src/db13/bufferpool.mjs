import { crc32 } from "./crc32.mjs";
import { DbError } from "./types.mjs";
export const PAGE_SIZE = 4096;
const PAGE_MAGIC = 0x5041;
export function encodePage(pageId, records) {
  const payload = new TextEncoder().encode(JSON.stringify(records));
  if (payload.length + 16 > PAGE_SIZE) throw new DbError(`page ${pageId} overflow: ${payload.length} bytes`, "PAGE_OVERFLOW");
  const buf = new Uint8Array(PAGE_SIZE);
  const view = new DataView(buf.buffer);
  view.setUint16(0, PAGE_MAGIC);
  view.setUint32(2, pageId >>> 0);
  view.setUint32(6, payload.length);
  view.setUint32(10, 0);
  view.setUint16(14, records.length);
  buf.set(payload, 16);
  view.setUint32(10, crc32(buf));
  return buf;
}
export function decodePage(buf) {
  if (buf.length !== PAGE_SIZE) throw new DbError(`bad page size ${buf.length}`, "PAGE_CORRUPT");
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (view.getUint16(0) !== PAGE_MAGIC) throw new DbError("bad page magic", "PAGE_CORRUPT");
  const pageId = view.getUint32(2);
  const len = view.getUint32(6);
  const stored = view.getUint32(10);
  const count = view.getUint16(14);
  const copy = Uint8Array.from(buf);
  new DataView(copy.buffer).setUint32(10, 0);
  if (crc32(copy) !== stored) throw new DbError(`page ${pageId} CRC mismatch`, "PAGE_CORRUPT");
  const records = JSON.parse(new TextDecoder().decode(buf.slice(16, 16 + len)));
  if (records.length !== count) throw new DbError(`page ${pageId} record count mismatch`, "PAGE_CORRUPT");
  return { pageId, records };
}
export function packRowsIntoPages(rows, startPageId = 0) {
  const pages = [];
  let current = [];
  let currentBytes = 16;
  let pageId = startPageId;
  for (const row of rows) {
    const size = JSON.stringify(row).length + 1;
    if (size + 16 > PAGE_SIZE) throw new DbError("row too large for page", "PAGE_OVERFLOW");
    if (currentBytes + size > PAGE_SIZE && current.length) {
      pages.push(encodePage(pageId++, current));
      current = [];
      currentBytes = 16;
    }
    current.push(row);
    currentBytes += size;
  }
  if (current.length || pages.length === 0) pages.push(encodePage(pageId, current));
  return pages;
}
export class BufferPool {
  constructor(capacityPages = 64, opts = {}) {
    if (capacityPages < 1) throw new DbError("buffer pool capacity must be >= 1");
    this.capacity = capacityPages;
    this.frames = new Map();
    this.disk = opts.disk || new Map();
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
    this.writebacks = 0;
    this.clock = 0;
  }
  _touch(frame) { frame.lastUsed = ++this.clock; }
  fetch(pageId) {
    const frame = this.frames.get(pageId);
    if (frame) { this.hits++; frame.pinCount++; this._touch(frame); return frame; }
    this.misses++;
    const bytes = this.disk.get(pageId);
    if (!bytes) throw new DbError(`page ${pageId} not on disk`, "PAGE_NOT_FOUND");
    this._makeRoom();
    const decoded = decodePage(bytes);
    const newFrame = { pageId, records: decoded.records, dirty: false, pinCount: 1, lastUsed: ++this.clock };
    this.frames.set(pageId, newFrame);
    return newFrame;
  }
  create(pageId, records = []) {
    if (this.frames.has(pageId) || this.disk.has(pageId)) throw new DbError(`page ${pageId} already exists`);
    this._makeRoom();
    const frame = { pageId, records, dirty: true, pinCount: 1, lastUsed: ++this.clock };
    this.frames.set(pageId, frame);
    return frame;
  }
  unpin(pageId, dirty = false) {
    const frame = this.frames.get(pageId);
    if (!frame) throw new DbError(`page ${pageId} not in buffer pool`);
    if (frame.pinCount > 0) frame.pinCount--;
    if (dirty) frame.dirty = true;
    this._touch(frame);
    return frame.pinCount;
  }
  markDirty(pageId) {
    const frame = this.frames.get(pageId);
    if (!frame) throw new DbError(`page ${pageId} not in buffer pool`);
    frame.dirty = true;
  }
  _makeRoom() {
    while (this.frames.size >= this.capacity) {
      let victim = null;
      for (const frame of this.frames.values()) {
        if (frame.pinCount > 0) continue;
        if (!victim || frame.lastUsed < victim.lastUsed) victim = frame;
      }
      if (!victim) throw new DbError("buffer pool exhausted: all frames pinned", "BUFFER_POOL_EXHAUSTED");
      this._evict(victim);
    }
  }
  _evict(frame) {
    if (frame.dirty) this._writeback(frame);
    this.frames.delete(frame.pageId);
    this.evictions++;
  }
  _writeback(frame) {
    this.disk.set(frame.pageId, encodePage(frame.pageId, frame.records));
    frame.dirty = false;
    this.writebacks++;
  }
  flushPage(pageId) {
    const frame = this.frames.get(pageId);
    if (frame && frame.dirty) { this._writeback(frame); return true; }
    return false;
  }
  flushAll() {
    let flushed = 0;
    for (const frame of this.frames.values()) if (frame.dirty) { this._writeback(frame); flushed++; }
    return flushed;
  }
  discard(pageId) {
    const frame = this.frames.get(pageId);
    if (!frame) return false;
    if (frame.pinCount > 0) throw new DbError(`page ${pageId} is pinned`);
    this.frames.delete(pageId);
    return true;
  }
  hitRate() { const total = this.hits + this.misses; return total ? this.hits / total : 0; }
  stats() {
    let dirty = 0;
    let pinned = 0;
    for (const f of this.frames.values()) { if (f.dirty) dirty++; if (f.pinCount > 0) pinned++; }
    return { capacity: this.capacity, resident: this.frames.size, dirty, pinned, diskPages: this.disk.size, hits: this.hits, misses: this.misses, hitRate: this.hitRate(), evictions: this.evictions, writebacks: this.writebacks };
  }
}
