import {
  MISSING, isPlainObject, clone, deepEqual, compareValues,
  getPathValues, encodeKey, estimateSize,
} from './values.mjs';
import { tokenizeText, collectTextValues, matches } from './query.mjs';
import { IndexError, DuplicateKeyError } from './errors.mjs';

export function defaultIndexName(spec) {
  const parts = [];
  for (const field of Object.keys(spec)) {
    const dir = spec[field];
    const suffix = dir === 'text' ? 'text' : String(dir);
    parts.push(field + '_' + suffix);
  }
  return parts.join('_');
}
export function normalizeIndexSpec(spec) {
  if (typeof spec === 'string') {
    const out = {};
    out[spec] = 1;
    return out;
  }
  if (Array.isArray(spec)) {
    const out = {};
    for (const entry of spec) {
      if (typeof entry === 'string') {
        out[entry] = 1;
      } else if (Array.isArray(entry) && entry.length === 2) {
        out[entry[0]] = entry[1];
      } else {
        throw new IndexError('Invalid index spec entry');
      }
    }
    return out;
  }
  if (!isPlainObject(spec) || Object.keys(spec).length === 0) {
    throw new IndexError('Index spec must be a non-empty object');
  }
  const out = {};
  for (const field of Object.keys(spec)) {
    const dir = spec[field];
    if (dir === 1 || dir === -1 || dir === 'text' || dir === 'hashed') {
      out[field] = dir;
    } else if (dir === 'asc' || dir === 'ascending') {
      out[field] = 1;
    } else if (dir === 'desc' || dir === 'descending') {
      out[field] = -1;
    } else {
      throw new IndexError('Invalid index direction for ' + field + ': ' + dir);
    }
  }
  return out;
}
export class Index {
  constructor(spec, options) {
    const opts = options || {};
    this.spec = normalizeIndexSpec(spec);
    this.fields = Object.keys(this.spec);
    this.name = opts.name || defaultIndexName(this.spec);
    this.unique = Boolean(opts.unique);
    this.sparse = Boolean(opts.sparse);
    this.expireAfterSeconds = opts.expireAfterSeconds;
    this.partialFilterExpression = opts.partialFilterExpression || null;
    this.weights = opts.weights || {};
    this.isText = this.fields.some((f) => this.spec[f] === 'text');
    this.isTtl = typeof this.expireAfterSeconds === 'number';
    if (this.isTtl && this.fields.length !== 1) {
      throw new IndexError('TTL index must be on a single field');
    }
    if (this.isText && this.unique) {
      throw new IndexError('Text index cannot be unique');
    }
    this.entries = [];
    this.textPostings = new Map();
    this.docTokens = new Map();
  }
  describe() {
    const description = {
      name: this.name,
      key: clone(this.spec),
      unique: this.unique,
      sparse: this.sparse,
      entries: this.isText ? this.textPostings.size : this.entries.length,
    };
    if (this.isTtl) {
      description.expireAfterSeconds = this.expireAfterSeconds;
    }
    if (this.isText) description.weights = clone(this.weights);
    if (this.partialFilterExpression) {
      description.partialFilterExpression = clone(this.partialFilterExpression);
    }
    return description;
  }
  extractKeys(doc) {
    const perField = [];
    for (const field of this.fields) {
      const values = getPathValues(doc, field);
      if (values.length === 0) {
        if (this.sparse) {
          return [];
        }
        perField.push([null]);
        continue;
      }
      const expanded = [];
      for (const value of values) {
        if (Array.isArray(value)) {
          if (value.length === 0) {
            expanded.push(null);
          }
          for (const element of value) {
            expanded.push(element);
          }
        } else {
          expanded.push(value);
        }
      }
      const deduped = [];
      const seen = new Set();
      for (const value of expanded) {
        const encoded = encodeKey(value);
        if (!seen.has(encoded)) {
          seen.add(encoded);
          deduped.push(value);
        }
      }
      perField.push(deduped);
    }
    let combos = [[]];
    for (const values of perField) {
      const next = [];
      for (const combo of combos) {
        for (const value of values) {
          next.push([...combo, value]);
        }
      }
      combos = next;
      if (combos.length > 4096) {
        throw new IndexError('Multikey index expansion too large for ' + this.name);
      }
    }
    return combos;
  }
  compareKeys(a, b) {
    for (let i = 0; i < this.fields.length; i++) {
      const dir = this.spec[this.fields[i]];
      const c = compareValues(a[i], b[i]);
      if (c !== 0) {
        return dir === -1 ? -c : c;
      }
    }
    return 0;
  }
  compareEntries(a, b) {
    const c = this.compareKeys(a.key, b.key);
    if (c !== 0) return c;
    return compareValues(a.id, b.id);
  }
  lowerBound(entry) {
    let lo = 0;
    let hi = this.entries.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (this.compareEntries(this.entries[mid], entry) < 0) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo;
  }
  appliesTo(doc) {
    if (!this.partialFilterExpression) return true;
    return matches(doc, this.partialFilterExpression);
  }
  checkUnique(doc, selfId) {
    if (!this.unique) {
      return;
    }
    if (!this.appliesTo(doc)) {
      return;
    }
    const keys = this.extractKeys(doc);
    for (const key of keys) {
      const probe = { key, id: selfId };
      let idx = this.lowerBound({ key, id: MISSING });
      while (idx < this.entries.length) {
        const entry = this.entries[idx];
        if (this.compareKeys(entry.key, key) !== 0) {
          break;
        }
        if (!deepEqual(entry.id, selfId)) {
          const keyValue = {};
          for (let i = 0; i < this.fields.length; i++) {
            keyValue[this.fields[i]] = clone(key[i]);
          }
          throw new DuplicateKeyError(
            'E11000 duplicate key error index: ' + this.name
              + ' dup key: ' + JSON.stringify(keyValue),
            keyValue,
            this.name,
          );
        }
        idx += 1;
      }
      void probe;
    }
  }
  add(doc) {
    if (!this.appliesTo(doc)) return;
    const id = doc._id;
    if (this.isText) {
      this.addText(doc);
      return;
    }
    const keys = this.extractKeys(doc);
    for (const key of keys) {
      const entry = { key: clone(key), id: clone(id) };
      const position = this.lowerBound(entry);
      this.entries.splice(position, 0, entry);
    }
  }
  remove(doc) {
    if (!this.appliesTo(doc)) return;
    const id = doc._id;
    if (this.isText) {
      this.removeText(doc);
      return;
    }
    const keys = this.extractKeys(doc);
    for (const key of keys) {
      let idx = this.lowerBound({ key, id: MISSING });
      while (idx < this.entries.length) {
        const entry = this.entries[idx];
        if (this.compareKeys(entry.key, key) !== 0) {
          break;
        }
        if (deepEqual(entry.id, id)) {
          this.entries.splice(idx, 1);
          break;
        }
        idx += 1;
      }
    }
  }
  update(oldDoc, newDoc) {
    this.remove(oldDoc);
    this.add(newDoc);
  }
  rebuild(docs) {
    this.entries = [];
    this.textPostings = new Map();
    this.docTokens = new Map();
    for (const doc of docs) {
      this.checkUnique(doc, doc._id);
      this.add(doc);
    }
  }
  textFields() {
    return this.fields.filter((f) => this.spec[f] === 'text');
  }
  addText(doc) {
    const fields = this.textFields();
    const wildcard = fields.includes('$**');
    const texts = collectTextValues(doc, wildcard ? null : fields);
    const tokenWeights = new Map();
    for (const field of fields) {
      const weight = this.weights[field] || 1;
      const fieldTexts = wildcard ? texts : collectTextValues(doc, [field]);
      for (const text of fieldTexts) {
        for (const token of tokenizeText(text)) {
          tokenWeights.set(token, (tokenWeights.get(token) || 0) + weight);
        }
      }
      if (wildcard) break;
    }
    const idKey = encodeKey(doc._id);
    this.docTokens.set(idKey, { id: clone(doc._id), tokenWeights });
    for (const [token, weight] of tokenWeights) {
      if (!this.textPostings.has(token)) {
        this.textPostings.set(token, new Map());
      }
      this.textPostings.get(token).set(idKey, { id: clone(doc._id), weight });
    }
  }
  removeText(doc) {
    const idKey = encodeKey(doc._id);
    const record = this.docTokens.get(idKey);
    if (!record) {
      return;
    }
    for (const token of record.tokenWeights.keys()) {
      const postings = this.textPostings.get(token);
      if (postings) {
        postings.delete(idKey);
        if (postings.size === 0) {
          this.textPostings.delete(token);
        }
      }
    }
    this.docTokens.delete(idKey);
  }
  searchText(terms) {
    const scores = new Map();
    for (const term of terms) {
      const postings = this.textPostings.get(term.toLowerCase());
      if (!postings) continue;
      for (const [idKey, posting] of postings) {
        const existing = scores.get(idKey) || { id: posting.id, score: 0 };
        existing.score += posting.weight;
        scores.set(idKey, existing);
      }
    }
    return [...scores.values()].sort((a, b) => b.score - a.score);
  }
  lookupEquality(prefixValues) {
    const ids = [];
    const seen = new Set();
    let keysExamined = 0;
    for (const entry of this.entries) {
      let match = true;
      for (let i = 0; i < prefixValues.length; i++) {
        if (!deepEqual(entry.key[i], prefixValues[i])) {
          match = false;
          break;
        }
      }
      if (match) {
        keysExamined += 1;
        const encoded = encodeKey(entry.id);
        if (!seen.has(encoded)) {
          seen.add(encoded);
          ids.push(entry.id);
        }
      }
    }
    return { ids, keysExamined };
  }
  lookupRange(prefixValues, rangeFieldIndex, range) {
    const ids = [];
    const seen = new Set();
    let keysExamined = 0;
    for (const entry of this.entries) {
      let match = true;
      for (let i = 0; i < prefixValues.length; i++) {
        if (!deepEqual(entry.key[i], prefixValues[i])) {
          match = false;
          break;
        }
      }
      if (!match) continue;
      const value = entry.key[rangeFieldIndex];
      if (range.gt !== undefined && !(compareValues(value, range.gt) > 0)) continue;
      if (range.gte !== undefined && !(compareValues(value, range.gte) >= 0)) continue;
      if (range.lt !== undefined && !(compareValues(value, range.lt) < 0)) continue;
      if (range.lte !== undefined && !(compareValues(value, range.lte) <= 0)) continue;
      keysExamined += 1;
      const encoded = encodeKey(entry.id);
      if (!seen.has(encoded)) {
        seen.add(encoded);
        ids.push(entry.id);
      }
    }
    return { ids, keysExamined };
  }
  expiredIds(docsById, now) {
    if (!this.isTtl) {
      return [];
    }
    const field = this.fields[0];
    const expired = [];
    const cutoff = now.getTime() - this.expireAfterSeconds * 1000;
    for (const entry of this.entries) {
      const value = entry.key[0];
      let time = null;
      if (value instanceof Date) {
        time = value.getTime();
      } else if (typeof value === 'number') {
        time = value;
      }
      if (time !== null && time <= cutoff) {
        if (docsById.has(encodeKey(entry.id))) {
          expired.push(entry.id);
        }
      }
      void field;
    }
    return expired;
  }
  stats() {
    let size = 0;
    if (this.isText) {
      for (const postings of this.textPostings.values()) {
        size += postings.size * 24;
      }
    } else {
      for (const entry of this.entries) {
        size += estimateSize(entry.key) + estimateSize(entry.id);
      }
    }
    return {
      name: this.name,
      entries: this.isText ? this.docTokens.size : this.entries.length,
      distinctKeys: this.distinctKeyCount(),
      sizeBytes: size,
    };
  }
  distinctKeyCount() {
    if (this.isText) {
      return this.textPostings.size;
    }
    const seen = new Set();
    for (const entry of this.entries) {
      seen.add(encodeKey(entry.key));
    }
    return seen.size;
  }
}
export class IndexManager {
  constructor() {
    this.indexes = new Map();
    const idIndex = new Index({ _id: 1 }, { name: '_id_', unique: true });
    this.indexes.set('_id_', idIndex);
  }
  createIndex(spec, options, docs) {
    const index = new Index(spec, options || {});
    const existing = this.indexes.get(index.name);
    if (existing) {
      if (deepEqual(existing.spec, index.spec) && existing.unique === index.unique) {
        return existing.name;
      }
      throw new IndexError('Index already exists with different options: ' + index.name);
    }
    for (const other of this.indexes.values()) {
      if (deepEqual(other.spec, index.spec) && other.name !== index.name) {
        return other.name;
      }
    }
    index.rebuild(docs || []);
    this.indexes.set(index.name, index);
    return index.name;
  }
  dropIndex(name) {
    if (name === '_id_') {
      throw new IndexError('Cannot drop the _id index');
    }
    if (!this.indexes.has(name)) {
      throw new IndexError('Index not found: ' + name);
    }
    this.indexes.delete(name);
    return true;
  }
  dropAll() {
    const names = [...this.indexes.keys()].filter((n) => n !== '_id_');
    for (const name of names) {
      this.indexes.delete(name);
    }
    return names;
  }
  list() {
    return [...this.indexes.values()].map((index) => index.describe());
  }
  get(name) {
    return this.indexes.get(name) || null;
  }
  all() {
    return [...this.indexes.values()];
  }
  textIndex() {
    for (const index of this.indexes.values()) {
      if (index.isText) return index;
    }
    return null;
  }
  ttlIndexes() {
    return this.all().filter((index) => index.isTtl);
  }
  checkUniqueAll(doc, selfId) {
    for (const index of this.indexes.values()) {
      if (index.unique) {
        index.checkUnique(doc, selfId);
      }
    }
  }
  addAll(doc) {
    for (const index of this.indexes.values()) {
      index.add(doc);
    }
  }
  removeAll(doc) {
    for (const index of this.indexes.values()) {
      index.remove(doc);
    }
  }
  updateAll(oldDoc, newDoc) {
    for (const index of this.indexes.values()) {
      index.update(oldDoc, newDoc);
    }
  }
  rebuildAll(docs) {
    for (const index of this.indexes.values()) {
      index.rebuild(docs);
    }
  }
}
export function planQuery(indexManager, filter, equalityFields) {
  let best = null;
  for (const index of indexManager.all()) {
    if (index.isText) {
      continue;
    }
    const prefix = [];
    let rangeField = null;
    let range = null;
    let inValues = null;
    for (let i = 0; i < index.fields.length; i++) {
      const field = index.fields[i];
      const condition = equalityFields.get(field);
      if (!condition) {
        break;
      }
      if (condition.kind === 'eq') {
        prefix.push(condition.value);
      } else if (condition.kind === 'in') {
        inValues = condition.values;
        rangeField = i;
        break;
      } else if (condition.kind === 'range') {
        range = condition;
        rangeField = i;
        break;
      }
    }
    const usable = prefix.length > 0 || rangeField === 0;
    if (!usable) {
      continue;
    }
    const score = prefix.length * 10 + (range ? 3 : 0) + (inValues ? 5 : 0);
    const coversAll = prefix.length === index.fields.length;
    const candidate = {
      index,
      prefix,
      rangeField,
      range,
      inValues,
      score: score + (coversAll ? 2 : 0),
    };
    if (!best || candidate.score > best.score) {
      best = candidate;
    }
  }
  if (!best) {
    return { stage: 'COLLSCAN', index: null, prefix: [], rangeField: null, range: null };
  }
  return {
    stage: 'IXSCAN',
    index: best.index,
    indexName: best.index.name,
    prefix: best.prefix,
    rangeField: best.rangeField,
    range: best.range,
    inValues: best.inValues,
  };
}
export function executePlan(plan, docsById, allDocs) {
  if (plan.stage === 'COLLSCAN' || !plan.index) {
    return { docs: allDocs, keysExamined: 0, docsExamined: allDocs.length };
  }
  const index = plan.index;
  let ids = [];
  let keysExamined = 0;
  if (plan.inValues) {
    const seen = new Set();
    for (const value of plan.inValues) {
      const prefix = [...plan.prefix, value];
      const result = index.lookupEquality(prefix);
      keysExamined += result.keysExamined;
      for (const id of result.ids) {
        const encoded = encodeKey(id);
        if (!seen.has(encoded)) {
          seen.add(encoded);
          ids.push(id);
        }
      }
    }
  } else if (plan.range && plan.rangeField !== null) {
    const result = index.lookupRange(plan.prefix, plan.rangeField, plan.range);
    ids = result.ids;
    keysExamined = result.keysExamined;
  } else {
    const result = index.lookupEquality(plan.prefix);
    ids = result.ids;
    keysExamined = result.keysExamined;
  }
  const docs = [];
  for (const id of ids) {
    const doc = docsById.get(encodeKey(id));
    if (doc) {
      docs.push(doc);
    }
  }
  return { docs, keysExamined, docsExamined: docs.length };
}
