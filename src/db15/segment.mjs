let segmentCounter = 0;
export function nextSegmentId(prefix = 'seg') {
  segmentCounter++;
  return `${prefix}-${segmentCounter}`;
}
export class Segment {
  constructor(id, analyzer, options = {}) {
    this.id = id ?? nextSegmentId();
    this.analyzer = analyzer;
    this.docs = new Map();
    this.postings = new Map();
    this.fieldLengths = new Map();
    this.fieldTotalLength = new Map();
    this.fieldDocCount = new Map();
    this.deleted = new Set();
    this.createdAt = options.createdAt ?? 0;
    this.frozen = false;
    this.version = 0;
  }
  get size() {
    return this.docs.size - this.deleted.size;
  }
  get totalDocs() {
    return this.docs.size;
  }
  has(id) {
    return this.docs.has(String(id)) && !this.deleted.has(String(id));
  }
  get(id) {
    const key = String(id);
    if (this.deleted.has(key)) return null;
    return this.docs.get(key) ?? null;
  }
  add(doc) {
    if (this.frozen) throw new Error(`segment ${this.id} is frozen`);
    const id = String(doc.id);
    if (this.docs.has(id) && !this.deleted.has(id)) this.removeFromPostings(id);
    this.deleted.delete(id);
    const stored = normalizeDoc(doc);
    this.docs.set(id, stored);
    const analyzed = this.analyzer.analyzeFields(stored.fields, {
      expandSynonyms: stored.expandSynonyms === true,
    });
    const lengths = {};
    for (const [field, tokens] of Object.entries(analyzed)) {
      const wordTokens = tokens.filter((t) => t.type === 'word' || t.type === 'synonym');
      lengths[field] = tokens.filter((t) => t.type === 'word').length;
      for (const token of tokens) {
        this.addPosting(token.term, id, field, token.position, token.type);
      }
      void wordTokens;
    }
    const previous = this.fieldLengths.get(id);
    if (previous) this.subtractFieldLengths(previous);
    this.fieldLengths.set(id, lengths);
    for (const [field, length] of Object.entries(lengths)) {
      this.fieldTotalLength.set(field, (this.fieldTotalLength.get(field) ?? 0) + length);
      this.fieldDocCount.set(field, (this.fieldDocCount.get(field) ?? 0) + 1);
    }
    this.version++;
    return stored;
  }
  addPosting(term, docId, field, position, type = 'word') {
    let byDoc = this.postings.get(term);
    if (!byDoc) {
      byDoc = new Map();
      this.postings.set(term, byDoc);
    }
    let byField = byDoc.get(docId);
    if (!byField) {
      byField = new Map();
      byDoc.set(docId, byField);
    }
    let entry = byField.get(field);
    if (!entry) {
      entry = { tf: 0, positions: [] };
      byField.set(field, entry);
    }
    if (type === 'word' || type === 'synonym') entry.tf++;
    if (!entry.positions.includes(position)) entry.positions.push(position);
  }
  subtractFieldLengths(lengths) {
    for (const [field, length] of Object.entries(lengths)) {
      this.fieldTotalLength.set(field, (this.fieldTotalLength.get(field) ?? 0) - length);
      this.fieldDocCount.set(field, Math.max(0, (this.fieldDocCount.get(field) ?? 0) - 1));
    }
  }
  removeFromPostings(id) {
    for (const [term, byDoc] of this.postings) {
      if (byDoc.delete(id) && byDoc.size === 0) this.postings.delete(term);
    }
    const lengths = this.fieldLengths.get(id);
    if (lengths) {
      this.subtractFieldLengths(lengths);
      this.fieldLengths.delete(id);
    }
  }
  delete(id) {
    const key = String(id);
    if (!this.docs.has(key) || this.deleted.has(key)) return false;
    if (this.frozen) {
      this.deleted.add(key);
    } else {
      this.removeFromPostings(key);
      this.docs.delete(key);
    }
    this.version++;
    return true;
  }
  update(doc) {
    const id = String(doc.id);
    const existed = this.has(id);
    if (this.frozen && existed) this.deleted.add(id);
    if (this.frozen) throw new Error(`segment ${this.id} is frozen; update via engine`);
    this.add(doc);
    return existed;
  }
  freeze() {
    this.frozen = true;
    for (const byDoc of this.postings.values()) {
      for (const byField of byDoc.values()) {
        for (const entry of byField.values()) entry.positions.sort((a, b) => a - b);
      }
    }
    return this;
  }
  liveDocIds() {
    const ids = [];
    for (const id of this.docs.keys()) {
      if (!this.deleted.has(id)) ids.push(id);
    }
    return ids;
  }
  liveDocs() {
    return this.liveDocIds().map((id) => this.docs.get(id));
  }
  docFreq(term, field = null) {
    const byDoc = this.postings.get(term);
    if (!byDoc) return 0;
    let count = 0;
    for (const [docId, byField] of byDoc) {
      if (this.deleted.has(docId)) continue;
      if (field && !byField.has(field)) continue;
      count++;
    }
    return count;
  }
  termDocs(term, field = null) {
    const byDoc = this.postings.get(term);
    const result = new Map();
    if (!byDoc) return result;
    for (const [docId, byField] of byDoc) {
      if (this.deleted.has(docId)) continue;
      if (field) {
        const entry = byField.get(field);
        if (entry) result.set(docId, new Map([[field, entry]]));
      } else {
        result.set(docId, byField);
      }
    }
    return result;
  }
  vocabulary() {
    return [...this.postings.keys()];
  }
  termsWithPrefix(prefix) {
    const out = [];
    for (const term of this.postings.keys()) {
      if (term.startsWith(prefix)) out.push(term);
    }
    return out.sort();
  }
  termsMatching(regex) {
    const out = [];
    for (const term of this.postings.keys()) {
      if (regex.test(term)) out.push(term);
    }
    return out.sort();
  }
  avgFieldLength(field) {
    const count = this.fieldDocCount.get(field) ?? 0;
    if (count === 0) return 0;
    return (this.fieldTotalLength.get(field) ?? 0) / count;
  }
  fieldLength(docId, field) {
    return this.fieldLengths.get(String(docId))?.[field] ?? 0;
  }
  fields() {
    return [...this.fieldTotalLength.keys()];
  }
  stats() {
    let postingCount = 0;
    let positionCount = 0;
    for (const byDoc of this.postings.values()) {
      for (const byField of byDoc.values()) {
        postingCount += byField.size;
        for (const entry of byField.values()) positionCount += entry.positions.length;
      }
    }
    return {
      id: this.id,
      docs: this.size,
      totalDocs: this.totalDocs,
      deleted: this.deleted.size,
      terms: this.postings.size,
      postings: postingCount,
      positions: positionCount,
      frozen: this.frozen,
      version: this.version,
      fields: Object.fromEntries(
        this.fields().map((f) => [f, {
          avgLength: this.avgFieldLength(f),
          totalLength: this.fieldTotalLength.get(f) ?? 0,
          docCount: this.fieldDocCount.get(f) ?? 0,
        }]),
      ),
    };
  }
  toJSON() {
    return {
      id: this.id,
      frozen: this.frozen,
      createdAt: this.createdAt,
      docs: this.liveDocs().map((doc) => serializeDoc(doc)),
    };
  }
  static fromJSON(data, analyzer) {
    const segment = new Segment(data.id, analyzer, { createdAt: data.createdAt });
    for (const doc of data.docs ?? []) segment.add(doc);
    if (data.frozen) segment.freeze();
    return segment;
  }
}
export function normalizeDoc(doc) {
  if (!doc || doc.id === undefined || doc.id === null) {
    throw new Error('document requires an id');
  }
  const fields = {};
  const stored = {};
  const numeric = {};
  const keywords = {};
  const reserved = new Set(['id', 'fields', 'stored', 'numeric', 'keywords', 'boost', 'timestamp']);
  if (doc.fields) Object.assign(fields, doc.fields);
  if (doc.stored) Object.assign(stored, doc.stored);
  if (doc.numeric) Object.assign(numeric, doc.numeric);
  if (doc.keywords) Object.assign(keywords, doc.keywords);
  for (const [key, value] of Object.entries(doc)) {
    if (reserved.has(key)) continue;
    if (typeof value === 'string') {
      if (!(key in fields)) fields[key] = value;
      if (!(key in stored)) stored[key] = value;
    } else if (typeof value === 'number') {
      if (!(key in numeric)) numeric[key] = value;
      if (!(key in stored)) stored[key] = value;
    } else if (typeof value === 'boolean') {
      if (!(key in keywords)) keywords[key] = [String(value)];
      if (!(key in stored)) stored[key] = value;
    } else if (Array.isArray(value)) {
      if (value.every((v) => typeof v === 'string')) {
        if (!(key in keywords)) keywords[key] = [...value];
        if (!(key in fields)) fields[key] = value;
      }
      if (!(key in stored)) stored[key] = [...value];
    } else if (value instanceof Date) {
      if (!(key in numeric)) numeric[key] = value.getTime();
      if (!(key in stored)) stored[key] = value.getTime();
    } else if (value !== null && value !== undefined) {
      if (!(key in stored)) stored[key] = value;
    }
  }
  for (const [key, value] of Object.entries(fields)) {
    if (!(key in stored)) stored[key] = value;
  }
  for (const [key, value] of Object.entries(numeric)) {
    if (!(key in stored)) stored[key] = value;
  }
  for (const [key, value] of Object.entries(keywords)) {
    if (!(key in stored)) stored[key] = value;
  }
  return {
    id: String(doc.id),
    fields,
    stored,
    numeric,
    keywords,
    boost: doc.boost ?? 1,
    timestamp: doc.timestamp ?? numeric.timestamp ?? stored.timestamp ?? null,
    expandSynonyms: doc.expandSynonyms === true,
  };
}
export function serializeDoc(doc) {
  return {
    id: doc.id,
    fields: doc.fields,
    stored: doc.stored,
    numeric: doc.numeric,
    keywords: doc.keywords,
    boost: doc.boost,
    timestamp: doc.timestamp,
  };
}
export class SegmentManager {
  constructor(analyzer, options = {}) {
    this.analyzer = analyzer;
    this.segments = [];
    this.buffer = new Segment(nextSegmentId('buffer'), analyzer);
    this.maxBufferDocs = options.maxBufferDocs ?? 1000;
    this.maxSegments = options.maxSegments ?? 8;
    this.refreshCount = 0;
    this.mergeCount = 0;
    this.searchableBuffer = options.searchableBuffer !== false;
  }
  allSegments() {
    const list = [...this.segments];
    if (this.searchableBuffer && this.buffer.size > 0) list.push(this.buffer);
    else if (!this.searchableBuffer && this.buffer.size > 0) {
      list.push(this.buffer);
    }
    return list;
  }
  visibleSegments() {
    return this.allSegments();
  }
  add(doc) {
    const id = String(doc.id);
    for (const segment of this.segments) {
      if (segment.has(id)) segment.delete(id);
    }
    this.buffer.add(doc);
    if (this.buffer.size >= this.maxBufferDocs) this.refresh();
    return id;
  }
  delete(id) {
    let deleted = false;
    if (this.buffer.delete(id)) deleted = true;
    for (const segment of this.segments) {
      if (segment.delete(id)) deleted = true;
    }
    return deleted;
  }
  update(doc) {
    const existed = this.get(doc.id) !== null;
    this.add(doc);
    return existed;
  }
  get(id) {
    const fromBuffer = this.buffer.get(id);
    if (fromBuffer) return fromBuffer;
    for (let i = this.segments.length - 1; i >= 0; i--) {
      const doc = this.segments[i].get(id);
      if (doc) return doc;
    }
    return null;
  }
  has(id) {
    return this.get(id) !== null;
  }
  refresh() {
    if (this.buffer.size === 0 && this.buffer.totalDocs === 0) {
      this.refreshCount++;
      return null;
    }
    const flushed = this.buffer;
    flushed.id = nextSegmentId('seg');
    flushed.freeze();
    this.segments.push(flushed);
    this.buffer = new Segment(nextSegmentId('buffer'), this.analyzer);
    this.refreshCount++;
    if (this.segments.length > this.maxSegments) this.mergeSmallest();
    return flushed;
  }
  merge(segmentList) {
    const targets = segmentList ?? [...this.segments];
    if (targets.length < 2) return null;
    const merged = new Segment(nextSegmentId('merged'), this.analyzer);
    const seen = new Set();
    for (let i = targets.length - 1; i >= 0; i--) {
      for (const doc of targets[i].liveDocs()) {
        if (seen.has(doc.id)) continue;
        if (this.buffer.has(doc.id)) continue;
        seen.add(doc.id);
        merged.add(serializeDoc(doc));
      }
    }
    merged.freeze();
    const targetSet = new Set(targets);
    this.segments = this.segments.filter((s) => !targetSet.has(s));
    this.segments.push(merged);
    this.mergeCount++;
    return merged;
  }
  mergeSmallest() {
    const sorted = [...this.segments].sort((a, b) => a.size - b.size);
    const count = Math.max(2, Math.ceil(sorted.length / 2));
    return this.merge(sorted.slice(0, count));
  }
  forceMerge() {
    this.refresh();
    if (this.segments.length < 2) return this.segments[0] ?? null;
    return this.merge([...this.segments]);
  }
  purgeDeletes() {
    let purged = 0;
    for (const segment of this.segments) purged += segment.deleted.size;
    if (purged > 0) this.forceMerge();
    return purged;
  }
  docCount() {
    const ids = new Set();
    for (const segment of this.allSegments()) {
      for (const id of segment.liveDocIds()) ids.add(id);
    }
    return ids.size;
  }
  liveDocIds() {
    const ids = new Set();
    for (const segment of this.allSegments()) {
      for (const id of segment.liveDocIds()) ids.add(id);
    }
    return [...ids];
  }
  liveDocs() {
    const byId = new Map();
    for (const segment of this.segments) {
      for (const doc of segment.liveDocs()) byId.set(doc.id, doc);
    }
    for (const doc of this.buffer.liveDocs()) byId.set(doc.id, doc);
    return [...byId.values()];
  }
  docFreq(term, field = null) {
    const ids = new Set();
    for (const segment of this.allSegments()) {
      for (const docId of segment.termDocs(term, field).keys()) ids.add(docId);
    }
    return ids.size;
  }
  vocabulary() {
    const terms = new Set();
    for (const segment of this.allSegments()) {
      for (const term of segment.vocabulary()) terms.add(term);
    }
    return [...terms].sort();
  }
  avgFieldLength(field) {
    let total = 0;
    let count = 0;
    for (const segment of this.allSegments()) {
      total += segment.fieldTotalLength.get(field) ?? 0;
      count += segment.fieldDocCount.get(field) ?? 0;
    }
    return count === 0 ? 0 : total / count;
  }
  stats() {
    return {
      docCount: this.docCount(),
      segmentCount: this.segments.length,
      bufferDocs: this.buffer.size,
      refreshCount: this.refreshCount,
      mergeCount: this.mergeCount,
      vocabularySize: this.vocabulary().length,
      segments: this.allSegments().map((s) => s.stats()),
    };
  }
  toJSON() {
    return {
      segments: this.segments.map((s) => s.toJSON()),
      buffer: this.buffer.toJSON(),
      refreshCount: this.refreshCount,
      mergeCount: this.mergeCount,
    };
  }
  static fromJSON(data, analyzer, options = {}) {
    const manager = new SegmentManager(analyzer, options);
    manager.segments = (data.segments ?? []).map((s) => Segment.fromJSON(s, analyzer));
    manager.buffer = Segment.fromJSON(
      data.buffer ?? { id: nextSegmentId('buffer'), docs: [] },
      analyzer,
    );
    manager.refreshCount = data.refreshCount ?? 0;
    manager.mergeCount = data.mergeCount ?? 0;
    return manager;
  }
}
