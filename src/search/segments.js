import { InvertedIndex } from './inverted-index.js';
let segmentCounter = 0;
export class Segment {
  constructor(options = {}) {
    this.id = options.id ?? `seg-${++segmentCounter}`;
    this.index = new InvertedIndex(options);
    this.tombstones = new Set();
    this.versions = new Map();
    this.createdAt = Date.now();
    this.sealed = false;
    this.merges = 0;
  }
  get size() {
    return this.index.size;
  }
  get liveSize() {
    let live = 0;
    for (const id of this.index.documentIds()) {
      if (!this.tombstones.has(id)) live++;
    }
    return live;
  }
  add(doc, version = 1) {
    const id = String(doc.id);
    this.index.addDocument(doc);
    this.tombstones.delete(id);
    this.versions.set(id, version);
    return this;
  }
  tombstone(id) {
    const key = String(id);
    if (!this.index.has(key)) return false;
    this.tombstones.add(key);
    return true;
  }
  isLive(id) {
    const key = String(id);
    return this.index.has(key) && !this.tombstones.has(key);
  }
  liveDocuments() {
    const docs = [];
    for (const doc of this.index.documents.values()) {
      if (!this.tombstones.has(String(doc.id))) docs.push(doc);
    }
    return docs;
  }
  seal() {
    this.sealed = true;
    return this;
  }
  stats() {
    return {
      id: this.id,
      documents: this.index.size,
      liveDocuments: this.liveSize,
      tombstones: this.tombstones.size,
      vocabulary: this.index.vocabularySize,
      totalTokens: this.index.totalTokens,
      sealed: this.sealed,
      merges: this.merges,
      createdAt: this.createdAt,
    };
  }
  compact() {
    let removed = 0;
    for (const id of [...this.tombstones]) {
      if (this.index.removeDocument(id)) removed++;
      this.versions.delete(id);
    }
    this.tombstones.clear();
    return removed;
  }
}
export function mergeSegments(segments, options = {}) {
  const merged = new Segment(options);
  const latest = new Map();
  for (const segment of segments) {
    for (const doc of segment.liveDocuments()) {
      const id = String(doc.id);
      const version = segment.versions.get(id) ?? 1;
      const existing = latest.get(id);
      if (!existing || version >= existing.version) {
        latest.set(id, { doc, version });
      }
    }
  }
  const sorted = [...latest.values()].sort((a, b) => a.version - b.version);
  for (const { doc, version } of sorted) merged.add(doc, version);
  merged.merges = segments.reduce((sum, s) => sum + s.merges + 1, 0);
  merged.sealed = true;
  return merged;
}
export class SegmentManager {
  constructor(options = {}) {
    this.options = options;
    this.maxSegmentSize = options.maxSegmentSize ?? 1000;
    this.maxSegments = options.maxSegments ?? 8;
    this.mergeThreshold = options.mergeThreshold ?? 4;
    this.segments = [];
    this.active = new Segment(options);
    this.segments.push(this.active);
    this.docVersions = new Map();
    this.deletedVersions = new Map();
    this.globalVersion = 0;
    this.mergeCount = 0;
    this.autoMerge = options.autoMerge ?? true;
  }
  get segmentCount() {
    return this.segments.length;
  }
  nextVersion() {
    return ++this.globalVersion;
  }
  addDocument(doc) {
    const id = String(doc.id);
    const version = this.nextVersion();
    this.docVersions.set(id, version);
    this.deletedVersions.delete(id);
    for (const segment of this.segments) {
      if (segment !== this.active && segment.index.has(id)) segment.tombstone(id);
    }
    if (this.active.size >= this.maxSegmentSize && !this.active.index.has(id)) {
      this.rollSegment();
    }
    this.active.add(doc, version);
    if (this.autoMerge) this.maybeMerge();
    return version;
  }
  addDocuments(docs) {
    let added = 0;
    for (const doc of docs) {
      this.addDocument(doc);
      added++;
    }
    return added;
  }
  updateDocument(doc) {
    return this.addDocument(doc);
  }
  deleteDocument(id) {
    const key = String(id);
    if (!this.docVersions.has(key)) return false;
    const version = this.nextVersion();
    this.deletedVersions.set(key, version);
    this.docVersions.delete(key);
    let found = false;
    for (const segment of this.segments) {
      if (segment.tombstone(key)) found = true;
    }
    if (this.autoMerge) this.maybeMerge();
    return found;
  }
  has(id) {
    return this.docVersions.has(String(id));
  }
  getDocument(id) {
    const key = String(id);
    if (!this.has(key)) return null;
    const version = this.docVersions.get(key);
    let best = null;
    for (const segment of this.segments) {
      if (!segment.isLive(key)) continue;
      const segmentVersion = segment.versions.get(key) ?? 0;
      if (segmentVersion === version) return segment.index.getDocument(key);
      if (!best || segmentVersion > best.version) {
        best = { doc: segment.index.getDocument(key), version: segmentVersion };
      }
    }
    return best?.doc ?? null;
  }
  liveDocumentIds() {
    return [...this.docVersions.keys()];
  }
  liveDocuments() {
    const docs = [];
    for (const id of this.docVersions.keys()) {
      const doc = this.getDocument(id);
      if (doc) docs.push(doc);
    }
    return docs;
  }
  get size() {
    return this.docVersions.size;
  }
  rollSegment() {
    this.active.seal();
    this.active = new Segment(this.options);
    this.segments.push(this.active);
    return this.active;
  }
  sealedSegments() {
    return this.segments.filter((s) => s.sealed);
  }
  maybeMerge() {
    const sealed = this.sealedSegments();
    if (this.segments.length > this.maxSegments && sealed.length >= 2) {
      this.mergeOldest(Math.min(sealed.length, this.mergeThreshold));
      return true;
    }
    if (sealed.length >= this.mergeThreshold * 2) {
      this.mergeOldest(this.mergeThreshold);
      return true;
    }
    return false;
  }
  mergeOldest(count = 2) {
    const sealed = this.sealedSegments();
    if (sealed.length < 2) return null;
    const toMerge = sealed.slice(0, Math.max(2, count));
    const merged = mergeSegments(toMerge, this.options);
    for (const id of [...merged.index.documentIds()]) {
      const currentVersion = this.docVersions.get(id);
      const mergedVersion = merged.versions.get(id) ?? 0;
      if (currentVersion === undefined || mergedVersion < currentVersion) {
        merged.tombstone(id);
      }
    }
    const remaining = this.segments.filter((s) => !toMerge.includes(s));
    this.segments = [merged, ...remaining];
    if (!this.segments.includes(this.active)) {
      this.active = new Segment(this.options);
      this.segments.push(this.active);
    }
    this.mergeCount++;
    return merged;
  }
  mergeAll() {
    const liveDocs = this.liveDocuments();
    const merged = new Segment(this.options);
    for (const doc of liveDocs) {
      merged.add(doc, this.docVersions.get(String(doc.id)) ?? 1);
    }
    merged.sealed = true;
    merged.merges = this.mergeCount + 1;
    this.active = new Segment(this.options);
    this.segments = [merged, this.active];
    this.mergeCount++;
    return merged;
  }
  compact() {
    let removed = 0;
    for (const segment of this.segments) removed += segment.compact();
    const before = this.segments.length;
    this.segments = this.segments.filter(
      (s) => s === this.active || s.liveSize > 0,
    );
    return { removedTombstones: removed, segmentsRemoved: before - this.segments.length };
  }
  buildMergedIndex() {
    const index = new InvertedIndex(this.options);
    for (const doc of this.liveDocuments()) index.addDocument(doc);
    return index;
  }
  vocabulary() {
    const vocab = new Set();
    for (const segment of this.segments) {
      for (const term of segment.index.vocabulary()) vocab.add(term);
    }
    return [...vocab];
  }
  stats() {
    return {
      documents: this.size,
      segments: this.segments.length,
      sealedSegments: this.sealedSegments().length,
      merges: this.mergeCount,
      globalVersion: this.globalVersion,
      deleted: this.deletedVersions.size,
      perSegment: this.segments.map((s) => s.stats()),
    };
  }
  clear() {
    this.segments = [];
    this.active = new Segment(this.options);
    this.segments.push(this.active);
    this.docVersions.clear();
    this.deletedVersions.clear();
    this.globalVersion = 0;
    this.mergeCount = 0;
  }
  serialize() {
    return {
      documents: this.liveDocuments(),
      docVersions: [...this.docVersions.entries()],
      globalVersion: this.globalVersion,
      mergeCount: this.mergeCount,
    };
  }
  static deserialize(data, options = {}) {
    const manager = new SegmentManager(options);
    for (const doc of data.documents ?? []) manager.addDocument(doc);
    manager.mergeCount = data.mergeCount ?? 0;
    return manager;
  }
}
export class IncrementalIndexer {
  constructor(options = {}) {
    this.manager = new SegmentManager(options);
    this.pending = [];
    this.batchSize = options.batchSize ?? 100;
    this.flushCount = 0;
  }
  queue(doc) {
    this.pending.push({ op: 'add', doc });
    if (this.pending.length >= this.batchSize) this.flush();
    return this.pending.length;
  }
  queueDelete(id) {
    this.pending.push({ op: 'delete', id });
    if (this.pending.length >= this.batchSize) this.flush();
    return this.pending.length;
  }
  flush() {
    if (!this.pending.length) return 0;
    const ops = this.pending.splice(0, this.pending.length);
    for (const op of ops) {
      if (op.op === 'add') this.manager.addDocument(op.doc);
      else this.manager.deleteDocument(op.id);
    }
    this.flushCount++;
    return ops.length;
  }
  get pendingCount() {
    return this.pending.length;
  }
  searchIndex() {
    this.flush();
    return this.manager.buildMergedIndex();
  }
}
