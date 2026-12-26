import { childValues, estimateBytes, heapKind, isHeapValue, isClosure } from "./values.mjs";
export class HeapRecord {
  constructor(id, value, generation) {
    this.id = id;
    this.value = value;
    this.kind = heapKind(value);
    this.bytes = estimateBytes(value);
    this.marked = false;
    this.generation = generation;
    this.bornAtAllocation = 0;
    this.survivedCollections = 0;
  }
  refresh() {
    this.kind = heapKind(this.value);
    this.bytes = estimateBytes(this.value);
    return this;
  }
  summary() {
    return {
      id: this.id,
      kind: this.kind,
      bytes: this.bytes,
      generation: this.generation,
      survivedCollections: this.survivedCollections,
    };
  }
}
export class Heap {
  constructor(options = {}) {
    this.records = new Set();
    this.byValue = new WeakMap();
    this.nextId = 1;
    this.generation = 0;
    this.threshold = options.threshold ?? 1024;
    this.enabled = options.enabled ?? true;
    this.onThreshold = null;
    this.listeners = new Set();
    this.allocations = 0;
    this.allocationsSinceCollect = 0;
    this.bytesAllocated = 0;
    this.collections = 0;
    this.totalFreed = 0;
    this.totalFreedBytes = 0;
    this.totalMarked = 0;
    this.peakLive = 0;
    this.peakBytes = 0;
    this.lastCollect = null;
    this.collecting = false;
    this.byKindAllocated = new Map();
    this.byKindFreed = new Map();
  }
  setThreshold(threshold) {
    if (!Number.isInteger(threshold) || threshold < 1) {
      throw new Error("GC threshold must be a positive integer");
    }
    this.threshold = threshold;
    return this.threshold;
  }
  setEnabled(enabled) {
    this.enabled = !!enabled;
    return this.enabled;
  }
  addListener(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  removeListener(listener) {
    return this.listeners.delete(listener);
  }
  notify(event) {
    for (const listener of [...this.listeners]) listener(event);
  }
  bumpKind(map, kind, amount = 1) {
    map.set(kind, (map.get(kind) ?? 0) + amount);
  }
  allocate(value) {
    if (!isHeapValue(value)) return value;
    const existing = this.byValue.get(value);
    if (existing && this.records.has(existing)) return value;
    const record = new HeapRecord(this.nextId++, value, this.generation);
    record.bornAtAllocation = this.allocations;
    this.records.add(record);
    this.byValue.set(value, record);
    this.allocations++;
    this.allocationsSinceCollect++;
    this.bytesAllocated += record.bytes;
    this.bumpKind(this.byKindAllocated, record.kind);
    if (this.records.size > this.peakLive) this.peakLive = this.records.size;
    const liveBytes = this.liveBytes();
    if (liveBytes > this.peakBytes) this.peakBytes = liveBytes;
    this.maybeCollect();
    return value;
  }
  track(value) {
    return this.allocate(value);
  }
  trackDeep(value, seen = new Set()) {
    if (!isHeapValue(value) || seen.has(value)) return value;
    seen.add(value);
    this.allocate(value);
    for (const child of childValues(value)) this.trackDeep(child, seen);
    return value;
  }
  isTracked(value) {
    if (!isHeapValue(value)) return false;
    const record = this.byValue.get(value);
    return !!record && this.records.has(record);
  }
  recordFor(value) {
    if (!isHeapValue(value)) return null;
    const record = this.byValue.get(value);
    return record && this.records.has(record) ? record : null;
  }
  liveCount() {
    return this.records.size;
  }
  liveBytes() {
    let total = 0;
    for (const record of this.records) total += record.refresh().bytes;
    return total;
  }
  liveByKind() {
    const counts = {};
    for (const record of this.records) {
      record.refresh();
      counts[record.kind] = (counts[record.kind] ?? 0) + 1;
    }
    return counts;
  }
  maybeCollect() {
    if (!this.enabled || this.collecting) return null;
    if (this.allocationsSinceCollect < this.threshold) return null;
    if (typeof this.onThreshold !== "function") return null;
    return this.onThreshold();
  }
  markValue(value, worklist) {
    if (!isHeapValue(value)) return;
    let record = this.byValue.get(value);
    if (!record || !this.records.has(record)) {
      record = new HeapRecord(this.nextId++, value, this.generation);
      record.bornAtAllocation = this.allocations;
      this.records.add(record);
      this.byValue.set(value, record);
      this.allocations++;
      this.bumpKind(this.byKindAllocated, record.kind);
    }
    if (record.marked) return;
    record.marked = true;
    worklist.push(value);
  }
  markRoots(roots) {
    const worklist = [];
    for (const root of roots) this.markValue(root, worklist);
    let marked = 0;
    while (worklist.length > 0) {
      const value = worklist.pop();
      marked++;
      if (isClosure(value) && value.proto) {
        for (const constant of value.proto.constants) this.markValue(constant, worklist);
      }
      for (const child of childValues(value)) this.markValue(child, worklist);
    }
    return marked;
  }
  sweep() {
    let freed = 0;
    let freedBytes = 0;
    const freedByKind = {};
    for (const record of [...this.records]) {
      record.refresh();
      if (record.marked) {
        record.marked = false;
        record.survivedCollections++;
        record.generation = this.generation;
      } else {
        this.records.delete(record);
        freed++;
        freedBytes += record.bytes;
        freedByKind[record.kind] = (freedByKind[record.kind] ?? 0) + 1;
        this.bumpKind(this.byKindFreed, record.kind);
      }
    }
    return { freed, freedBytes, freedByKind };
  }
  collect(roots = []) {
    if (this.collecting) return this.lastCollect;
    this.collecting = true;
    const started = Date.now();
    const before = this.records.size;
    const beforeBytes = this.liveBytes();
    try {
      const marked = this.markRoots(roots);
      const swept = this.sweep();
      this.collections++;
      this.generation++;
      this.allocationsSinceCollect = 0;
      this.totalFreed += swept.freed;
      this.totalFreedBytes += swept.freedBytes;
      this.totalMarked += marked;
      const result = {
        collection: this.collections,
        before,
        after: this.records.size,
        marked,
        freed: swept.freed,
        freedBytes: swept.freedBytes,
        freedByKind: swept.freedByKind,
        beforeBytes,
        afterBytes: this.liveBytes(),
        durationMs: Date.now() - started,
        generation: this.generation,
      };
      this.lastCollect = result;
      this.notify({ type: "collect", ...result });
      return result;
    } finally {
      this.collecting = false;
      for (const record of this.records) record.marked = false;
    }
  }
  pressure() {
    return {
      live: this.records.size,
      liveBytes: this.liveBytes(),
      allocationsSinceCollect: this.allocationsSinceCollect,
      threshold: this.threshold,
      ratio: this.threshold > 0 ? this.allocationsSinceCollect / this.threshold : 0,
      enabled: this.enabled,
    };
  }
  stats() {
    return {
      live: this.records.size,
      liveBytes: this.liveBytes(),
      liveByKind: this.liveByKind(),
      allocations: this.allocations,
      bytesAllocated: this.bytesAllocated,
      allocationsSinceCollect: this.allocationsSinceCollect,
      threshold: this.threshold,
      enabled: this.enabled,
      collections: this.collections,
      totalFreed: this.totalFreed,
      totalFreedBytes: this.totalFreedBytes,
      totalMarked: this.totalMarked,
      peakLive: this.peakLive,
      peakBytes: this.peakBytes,
      generation: this.generation,
      allocatedByKind: Object.fromEntries(this.byKindAllocated),
      freedByKind: Object.fromEntries(this.byKindFreed),
      lastCollect: this.lastCollect ? { ...this.lastCollect } : null,
    };
  }
  resetStats() {
    this.allocations = 0;
    this.allocationsSinceCollect = 0;
    this.bytesAllocated = 0;
    this.collections = 0;
    this.totalFreed = 0;
    this.totalFreedBytes = 0;
    this.totalMarked = 0;
    this.peakLive = this.records.size;
    this.peakBytes = this.liveBytes();
    this.byKindAllocated.clear();
    this.byKindFreed.clear();
    this.lastCollect = null;
  }
  clear() {
    const count = this.records.size;
    this.records.clear();
    this.allocationsSinceCollect = 0;
    return count;
  }
  snapshot(limit = 100) {
    const rows = [];
    for (const record of this.records) {
      rows.push(record.refresh().summary());
      if (rows.length >= limit) break;
    }
    return rows;
  }
  oldest(limit = 10) {
    return [...this.records]
      .sort((a, b) => a.bornAtAllocation - b.bornAtAllocation)
      .slice(0, limit)
      .map((record) => record.summary());
  }
  largest(limit = 10) {
    return [...this.records]
      .map((record) => record.refresh())
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, limit)
      .map((record) => record.summary());
  }
}
export function createHeap(options) {
  return new Heap(options);
}
