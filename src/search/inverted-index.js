import { Tokenizer } from './tokenizer.js';
export const DEFAULT_FIELDS = {
  title: { boost: 3 },
  body: { boost: 1 },
  tags: { boost: 2 },
  author: { boost: 1.5 },
  category: { boost: 1.5 },
  description: { boost: 1.2 },
};
export function normalizeFieldConfig(fields) {
  const config = {};
  if (!fields) {
    for (const [name, value] of Object.entries(DEFAULT_FIELDS)) config[name] = { ...value };
    return config;
  }
  if (Array.isArray(fields)) {
    for (const name of fields) config[name] = { boost: 1 };
    return config;
  }
  for (const [name, value] of Object.entries(fields)) {
    if (typeof value === 'number') config[name] = { boost: value };
    else config[name] = { boost: value?.boost ?? 1, ...(value ?? {}) };
  }
  return config;
}
export class InvertedIndex {
  constructor(options = {}) {
    this.tokenizer = options.tokenizer ?? new Tokenizer(options.tokenizerOptions);
    this.fields = normalizeFieldConfig(options.fields);
    this.fieldNames = Object.keys(this.fields);
    this.postings = new Map();
    this.documents = new Map();
    this.docLengths = new Map();
    this.fieldLengths = new Map();
    this.fieldTotalLengths = new Map(this.fieldNames.map((f) => [f, 0]));
    this.docTerms = new Map();
    this.totalTokens = 0;
    this.version = 0;
  }
  get size() {
    return this.documents.size;
  }
  get vocabularySize() {
    return this.postings.size;
  }
  has(id) {
    return this.documents.has(String(id));
  }
  getDocument(id) {
    return this.documents.get(String(id)) ?? null;
  }
  documentIds() {
    return [...this.documents.keys()];
  }
  vocabulary() {
    return [...this.postings.keys()];
  }
  docFreq(term) {
    return this.postings.get(term)?.size ?? 0;
  }
  termFrequency(term) {
    const posting = this.postings.get(term);
    if (!posting) return 0;
    let total = 0;
    for (const entry of posting.values()) total += entry.tf;
    return total;
  }
  frequencies() {
    const freq = new Map();
    for (const [term, posting] of this.postings) {
      let total = 0;
      for (const entry of posting.values()) total += entry.tf;
      freq.set(term, total);
    }
    return freq;
  }
  avgDocLength() {
    if (!this.size) return 0;
    return this.totalTokens / this.size;
  }
  avgFieldLength(field) {
    if (!this.size) return 0;
    return (this.fieldTotalLengths.get(field) ?? 0) / this.size;
  }
  docLength(id) {
    return this.docLengths.get(String(id)) ?? 0;
  }
  fieldLength(id, field) {
    return this.fieldLengths.get(String(id))?.get(field) ?? 0;
  }
  posting(term) {
    return this.postings.get(term) ?? new Map();
  }
  postingEntry(term, id) {
    return this.postings.get(term)?.get(String(id)) ?? null;
  }
  addDocument(doc) {
    if (!doc || doc.id === undefined || doc.id === null) {
      throw new TypeError('document must have an id');
    }
    const id = String(doc.id);
    if (this.documents.has(id)) this.removeDocument(id);
    const stored = { ...doc, id: doc.id };
    this.documents.set(id, stored);
    const perFieldLengths = new Map();
    const termsInDoc = new Set();
    let totalLength = 0;
    for (const field of this.fieldNames) {
      const value = doc[field];
      if (value === undefined || value === null) {
        perFieldLengths.set(field, 0);
        continue;
      }
      const tokens = this.tokenizer.analyzeField(value);
      perFieldLengths.set(field, tokens.length);
      totalLength += tokens.length;
      this.fieldTotalLengths.set(
        field, (this.fieldTotalLengths.get(field) ?? 0) + tokens.length,
      );
      for (const token of tokens) {
        termsInDoc.add(token.term);
        if (!this.postings.has(token.term)) this.postings.set(token.term, new Map());
        const posting = this.postings.get(token.term);
        if (!posting.has(id)) {
          posting.set(id, { tf: 0, fields: {}, positions: {}, offsets: {} });
        }
        const entry = posting.get(id);
        entry.tf++;
        entry.fields[field] = (entry.fields[field] ?? 0) + 1;
        if (!entry.positions[field]) entry.positions[field] = [];
        entry.positions[field].push(token.position);
        if (!entry.offsets[field]) entry.offsets[field] = [];
        entry.offsets[field].push({ start: token.start, end: token.end, raw: token.raw });
      }
    }
    this.docLengths.set(id, totalLength);
    this.fieldLengths.set(id, perFieldLengths);
    this.docTerms.set(id, termsInDoc);
    this.totalTokens += totalLength;
    this.version++;
    return stored;
  }
  addDocuments(docs) {
    let added = 0;
    for (const doc of docs) {
      this.addDocument(doc);
      added++;
    }
    return added;
  }
  removeDocument(id) {
    const key = String(id);
    if (!this.documents.has(key)) return false;
    const terms = this.docTerms.get(key) ?? new Set();
    for (const term of terms) {
      const posting = this.postings.get(term);
      if (!posting) continue;
      posting.delete(key);
      if (!posting.size) this.postings.delete(term);
    }
    const perField = this.fieldLengths.get(key);
    if (perField) {
      for (const [field, length] of perField) {
        this.fieldTotalLengths.set(
          field, Math.max(0, (this.fieldTotalLengths.get(field) ?? 0) - length),
        );
      }
    }
    this.totalTokens -= this.docLengths.get(key) ?? 0;
    this.documents.delete(key);
    this.docLengths.delete(key);
    this.fieldLengths.delete(key);
    this.docTerms.delete(key);
    this.version++;
    return true;
  }
  updateDocument(doc) {
    return this.addDocument(doc);
  }
  clear() {
    this.postings.clear();
    this.documents.clear();
    this.docLengths.clear();
    this.fieldLengths.clear();
    this.docTerms.clear();
    for (const field of this.fieldNames) this.fieldTotalLengths.set(field, 0);
    this.totalTokens = 0;
    this.version++;
  }
  termsForDocument(id) {
    return [...(this.docTerms.get(String(id)) ?? [])];
  }
  documentsWithTerm(term, field = null) {
    const posting = this.postings.get(term);
    if (!posting) return [];
    if (!field) return [...posting.keys()];
    const ids = [];
    for (const [id, entry] of posting) {
      if (entry.fields[field]) ids.push(id);
    }
    return ids;
  }
  positions(term, id, field = null) {
    const entry = this.postingEntry(term, id);
    if (!entry) return [];
    if (field) return [...(entry.positions[field] ?? [])];
    const all = [];
    for (const positions of Object.values(entry.positions)) all.push(...positions);
    return all.sort((a, b) => a - b);
  }
  phraseOccurrences(terms, id, field = null, slop = 0) {
    if (!terms.length) return 0;
    const fieldsToCheck = field ? [field] : this.fieldNames;
    let occurrences = 0;
    for (const currentField of fieldsToCheck) {
      const positionLists = terms.map((term) => this.positions(term, id, currentField));
      if (positionLists.some((list) => !list.length)) continue;
      const sets = positionLists.map((list) => new Set(list));
      for (const start of positionLists[0]) {
        if (this.matchesPhraseAt(sets, start, slop)) occurrences++;
      }
    }
    return occurrences;
  }
  matchesPhraseAt(positionSets, start, slop) {
    if (slop === 0) {
      for (let i = 1; i < positionSets.length; i++) {
        if (!positionSets[i].has(start + i)) return false;
      }
      return true;
    }
    let previous = start;
    let totalSlop = 0;
    for (let i = 1; i < positionSets.length; i++) {
      let found = null;
      for (let candidate = previous + 1; candidate <= previous + 1 + slop; candidate++) {
        if (positionSets[i].has(candidate)) {
          found = candidate;
          break;
        }
      }
      if (found === null) return false;
      totalSlop += found - previous - 1;
      if (totalSlop > slop) return false;
      previous = found;
    }
    return true;
  }
  stats() {
    const fieldStats = {};
    for (const field of this.fieldNames) {
      fieldStats[field] = {
        totalLength: this.fieldTotalLengths.get(field) ?? 0,
        avgLength: this.avgFieldLength(field),
        boost: this.fields[field].boost,
      };
    }
    return {
      documents: this.size,
      vocabulary: this.vocabularySize,
      totalTokens: this.totalTokens,
      avgDocLength: this.avgDocLength(),
      fields: fieldStats,
      version: this.version,
    };
  }
  topTerms(limit = 20) {
    const freq = this.frequencies();
    return [...freq.entries()]
      .map(([term, count]) => ({ term, count, docFreq: this.docFreq(term) }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limit);
  }
  rareTerms(maxDocFreq = 1, limit = 100) {
    const out = [];
    for (const [term, posting] of this.postings) {
      if (posting.size <= maxDocFreq) out.push({ term, docFreq: posting.size });
      if (out.length >= limit) break;
    }
    return out;
  }
  serialize() {
    return {
      fields: this.fields,
      documents: [...this.documents.values()],
      version: this.version,
    };
  }
  static deserialize(data, options = {}) {
    const index = new InvertedIndex({ ...options, fields: data.fields });
    index.addDocuments(data.documents ?? []);
    return index;
  }
  mergeFrom(other) {
    let merged = 0;
    for (const doc of other.documents.values()) {
      this.addDocument(doc);
      merged++;
    }
    return merged;
  }
  clone() {
    const copy = new InvertedIndex({
      tokenizer: this.tokenizer,
      fields: this.fields,
    });
    copy.addDocuments([...this.documents.values()]);
    return copy;
  }
  validate() {
    const problems = [];
    for (const [term, posting] of this.postings) {
      for (const id of posting.keys()) {
        if (!this.documents.has(id)) problems.push(`posting ${term} -> missing doc ${id}`);
      }
    }
    for (const id of this.documents.keys()) {
      if (!this.docLengths.has(id)) problems.push(`missing length for ${id}`);
      if (!this.docTerms.has(id)) problems.push(`missing terms for ${id}`);
    }
    const summedLengths = [...this.docLengths.values()].reduce((a, b) => a + b, 0);
    if (summedLengths !== this.totalTokens) {
      problems.push(`token total mismatch ${summedLengths} != ${this.totalTokens}`);
    }
    return { valid: problems.length === 0, problems };
  }
}
export function buildIndex(docs, options = {}) {
  const index = new InvertedIndex(options);
  index.addDocuments(docs);
  return index;
}
