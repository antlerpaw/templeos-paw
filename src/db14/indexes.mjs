import { IndexError, UniqueViolationError, ValidationError } from "./errors.mjs";
import {
  compareValues,
  deepEqual,
  hashKey,
  hashValue,
  normalizeLabel,
  normalizeRelType,
} from "./values.mjs";
function trigrams(text) {
  const normalized = `  ${String(text).toLowerCase()} `;
  const grams = new Set();
  for (let i = 0; i + 3 <= normalized.length; i += 1) {
    grams.add(normalized.slice(i, i + 3));
  }
  return [...grams];
}
function tokenizeText(text) {
  return String(text)
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((token) => token.length > 0);
}
export class PropertyIndex {
  constructor(label, key) {
    this.label = normalizeLabel(label);
    this.key = key;
    this.buckets = new Map();
    this.valuesById = new Map();
  }
  name() {
    return `${this.label}.${this.key}`;
  }
  add(node) {
    if (!node.labels.includes(this.label)) {
      return false;
    }
    if (!Object.hasOwn(node.props, this.key)) {
      return false;
    }
    this.remove(node.id);
    const value = node.props[this.key];
    const hash = hashValue(value);
    let bucket = this.buckets.get(hash);
    if (!bucket) {
      bucket = new Set();
      this.buckets.set(hash, bucket);
    }
    bucket.add(node.id);
    this.valuesById.set(node.id, value);
    return true;
  }
  remove(id) {
    if (!this.valuesById.has(id)) {
      return false;
    }
    const hash = hashValue(this.valuesById.get(id));
    const bucket = this.buckets.get(hash);
    if (bucket) {
      bucket.delete(id);
      if (bucket.size === 0) {
        this.buckets.delete(hash);
      }
    }
    this.valuesById.delete(id);
    return true;
  }
  update(node) {
    this.remove(node.id);
    return this.add(node);
  }
  lookup(value) {
    const bucket = this.buckets.get(hashValue(value));
    if (!bucket) {
      return [];
    }
    return [...bucket].filter((id) => deepEqual(this.valuesById.get(id), value));
  }
  has(value) {
    return this.lookup(value).length > 0;
  }
  entries() {
    return [...this.valuesById.entries()].map(([id, value]) => ({ id, value }));
  }
  range(min, max, options = {}) {
    const includeMin = options.includeMin ?? true;
    const includeMax = options.includeMax ?? true;
    const out = [];
    for (const [id, value] of this.valuesById) {
      if (min !== null && min !== undefined) {
        const cmp = compareValues(value, min);
        if (cmp < 0 || (cmp === 0 && !includeMin)) {
          continue;
        }
      }
      if (max !== null && max !== undefined) {
        const cmp = compareValues(value, max);
        if (cmp > 0 || (cmp === 0 && !includeMax)) {
          continue;
        }
      }
      out.push({ id, value });
    }
    out.sort((a, b) => compareValues(a.value, b.value));
    return out;
  }
  prefix(text) {
    const needle = String(text);
    const out = [];
    for (const [id, value] of this.valuesById) {
      if (typeof value === "string" && value.startsWith(needle)) {
        out.push({ id, value });
      }
    }
    return out;
  }
  distinctValues() {
    const seen = new Map();
    for (const value of this.valuesById.values()) {
      seen.set(hashValue(value), value);
    }
    return [...seen.values()].sort(compareValues);
  }
  size() {
    return this.valuesById.size;
  }
  clear() {
    this.buckets.clear();
    this.valuesById.clear();
  }
  stats() {
    return {
      kind: "property",
      name: this.name(),
      entries: this.valuesById.size,
      buckets: this.buckets.size,
      distinct: this.distinctValues().length,
    };
  }
}
export class CompositeIndex {
  constructor(label, keys) {
    this.label = normalizeLabel(label);
    if (!Array.isArray(keys) || keys.length < 2) {
      throw new ValidationError("composite index needs at least two keys");
    }
    this.keys = [...keys];
    this.buckets = new Map();
    this.valuesById = new Map();
  }
  name() {
    return `${this.label}(${this.keys.join(",")})`;
  }
  extract(node) {
    if (!node.labels.includes(this.label)) {
      return null;
    }
    const values = [];
    for (const key of this.keys) {
      if (!Object.hasOwn(node.props, key)) {
        return null;
      }
      values.push(node.props[key]);
    }
    return values;
  }
  add(node) {
    const values = this.extract(node);
    if (values === null) {
      return false;
    }
    this.remove(node.id);
    const hash = hashKey(values);
    let bucket = this.buckets.get(hash);
    if (!bucket) {
      bucket = new Set();
      this.buckets.set(hash, bucket);
    }
    bucket.add(node.id);
    this.valuesById.set(node.id, values);
    return true;
  }
  remove(id) {
    if (!this.valuesById.has(id)) {
      return false;
    }
    const hash = hashKey(this.valuesById.get(id));
    const bucket = this.buckets.get(hash);
    if (bucket) {
      bucket.delete(id);
      if (bucket.size === 0) {
        this.buckets.delete(hash);
      }
    }
    this.valuesById.delete(id);
    return true;
  }
  update(node) {
    this.remove(node.id);
    return this.add(node);
  }
  lookup(values) {
    if (!Array.isArray(values) || values.length !== this.keys.length) {
      throw new IndexError(`composite lookup needs ${this.keys.length} values`);
    }
    const bucket = this.buckets.get(hashKey(values));
    if (!bucket) {
      return [];
    }
    return [...bucket].filter((id) => deepEqual(this.valuesById.get(id), values));
  }
  lookupPrefix(values) {
    const out = [];
    for (const [id, stored] of this.valuesById) {
      const ok = values.every((value, i) => deepEqual(stored[i], value));
      if (ok) {
        out.push(id);
      }
    }
    return out;
  }
  size() {
    return this.valuesById.size;
  }
  clear() {
    this.buckets.clear();
    this.valuesById.clear();
  }
  stats() {
    return {
      kind: "composite",
      name: this.name(),
      entries: this.valuesById.size,
      buckets: this.buckets.size,
    };
  }
}
export class TextIndex {
  constructor(label, key) {
    this.label = normalizeLabel(label);
    this.key = key;
    this.tokenBuckets = new Map();
    this.trigramBuckets = new Map();
    this.textById = new Map();
  }
  name() {
    return `text:${this.label}.${this.key}`;
  }
  addTo(map, term, id) {
    let bucket = map.get(term);
    if (!bucket) {
      bucket = new Set();
      map.set(term, bucket);
    }
    bucket.add(id);
  }
  removeFrom(map, term, id) {
    const bucket = map.get(term);
    if (!bucket) {
      return;
    }
    bucket.delete(id);
    if (bucket.size === 0) {
      map.delete(term);
    }
  }
  add(node) {
    if (!node.labels.includes(this.label)) {
      return false;
    }
    const value = node.props[this.key];
    if (typeof value !== "string") {
      return false;
    }
    this.remove(node.id);
    this.textById.set(node.id, value);
    for (const token of tokenizeText(value)) {
      this.addTo(this.tokenBuckets, token, node.id);
    }
    for (const gram of trigrams(value)) {
      this.addTo(this.trigramBuckets, gram, node.id);
    }
    return true;
  }
  remove(id) {
    const text = this.textById.get(id);
    if (text === undefined) {
      return false;
    }
    for (const token of tokenizeText(text)) {
      this.removeFrom(this.tokenBuckets, token, id);
    }
    for (const gram of trigrams(text)) {
      this.removeFrom(this.trigramBuckets, gram, id);
    }
    this.textById.delete(id);
    return true;
  }
  update(node) {
    this.remove(node.id);
    return this.add(node);
  }
  searchToken(token) {
    const bucket = this.tokenBuckets.get(String(token).toLowerCase());
    return bucket ? [...bucket] : [];
  }
  searchAllTokens(query) {
    const tokens = tokenizeText(query);
    if (tokens.length === 0) {
      return [];
    }
    let result = null;
    for (const token of tokens) {
      const hits = new Set(this.searchToken(token));
      result = result === null ? hits : new Set([...result].filter((id) => hits.has(id)));
      if (result.size === 0) {
        return [];
      }
    }
    return [...result];
  }
  searchAnyToken(query) {
    const hits = new Set();
    for (const token of tokenizeText(query)) {
      for (const id of this.searchToken(token)) {
        hits.add(id);
      }
    }
    return [...hits];
  }
  searchSubstring(needle) {
    const lower = String(needle).toLowerCase();
    if (lower.length < 3) {
      const out = [];
      for (const [id, text] of this.textById) {
        if (text.toLowerCase().includes(lower)) {
          out.push(id);
        }
      }
      return out;
    }
    let candidates = null;
    const needleGrams = [];
    for (let i = 0; i + 3 <= lower.length; i += 1) {
      needleGrams.push(lower.slice(i, i + 3));
    }
    for (const gram of needleGrams) {
      const bucket = this.trigramBuckets.get(gram);
      if (!bucket) {
        return [];
      }
      candidates = candidates === null
        ? new Set(bucket)
        : new Set([...candidates].filter((id) => bucket.has(id)));
    }
    return [...(candidates ?? [])].filter((id) =>
      this.textById.get(id).toLowerCase().includes(lower),
    );
  }
  rankedSearch(query) {
    const tokens = tokenizeText(query);
    const scores = new Map();
    for (const token of tokens) {
      for (const id of this.searchToken(token)) {
        scores.set(id, (scores.get(id) ?? 0) + 1);
      }
    }
    return [...scores.entries()]
      .map(([id, score]) => ({ id, score, text: this.textById.get(id) }))
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  }
  size() {
    return this.textById.size;
  }
  clear() {
    this.tokenBuckets.clear();
    this.trigramBuckets.clear();
    this.textById.clear();
  }
  stats() {
    return {
      kind: "text",
      name: this.name(),
      entries: this.textById.size,
      tokens: this.tokenBuckets.size,
      trigrams: this.trigramBuckets.size,
    };
  }
}
export class EdgePropertyIndex {
  constructor(type, key) {
    this.type = normalizeRelType(type);
    this.key = key;
    this.buckets = new Map();
    this.valuesById = new Map();
  }
  name() {
    return `edge:${this.type}.${this.key}`;
  }
  add(edge) {
    if (edge.type !== this.type || !Object.hasOwn(edge.props, this.key)) {
      return false;
    }
    this.remove(edge.id);
    const value = edge.props[this.key];
    const hash = hashValue(value);
    let bucket = this.buckets.get(hash);
    if (!bucket) {
      bucket = new Set();
      this.buckets.set(hash, bucket);
    }
    bucket.add(edge.id);
    this.valuesById.set(edge.id, value);
    return true;
  }
  remove(id) {
    if (!this.valuesById.has(id)) {
      return false;
    }
    const hash = hashValue(this.valuesById.get(id));
    const bucket = this.buckets.get(hash);
    if (bucket) {
      bucket.delete(id);
      if (bucket.size === 0) {
        this.buckets.delete(hash);
      }
    }
    this.valuesById.delete(id);
    return true;
  }
  update(edge) {
    this.remove(edge.id);
    return this.add(edge);
  }
  lookup(value) {
    const bucket = this.buckets.get(hashValue(value));
    if (!bucket) {
      return [];
    }
    return [...bucket].filter((id) => deepEqual(this.valuesById.get(id), value));
  }
  range(min, max) {
    const out = [];
    for (const [id, value] of this.valuesById) {
      if (min !== null && compareValues(value, min) < 0) {
        continue;
      }
      if (max !== null && compareValues(value, max) > 0) {
        continue;
      }
      out.push({ id, value });
    }
    return out.sort((a, b) => compareValues(a.value, b.value));
  }
  size() {
    return this.valuesById.size;
  }
  clear() {
    this.buckets.clear();
    this.valuesById.clear();
  }
  stats() {
    return { kind: "edge-property", name: this.name(), entries: this.valuesById.size };
  }
}
export class IndexManager {
  constructor(graph) {
    this.graph = graph;
    this.propertyIndexes = new Map();
    this.compositeIndexes = new Map();
    this.textIndexes = new Map();
    this.edgeIndexes = new Map();
    this.uniqueConstraints = new Map();
    this.requiredConstraints = new Map();
  }
  propertyKey(label, key) {
    return `${label}.${key}`;
  }
  createPropertyIndex(label, key) {
    const name = this.propertyKey(label, key);
    if (this.propertyIndexes.has(name)) {
      return this.propertyIndexes.get(name);
    }
    const index = new PropertyIndex(label, key);
    for (const node of this.graph.allNodes()) {
      index.add(node);
    }
    this.propertyIndexes.set(name, index);
    return index;
  }
  dropPropertyIndex(label, key) {
    return this.propertyIndexes.delete(this.propertyKey(label, key));
  }
  getPropertyIndex(label, key) {
    return this.propertyIndexes.get(this.propertyKey(label, key)) ?? null;
  }
  createCompositeIndex(label, keys) {
    const index = new CompositeIndex(label, keys);
    const name = index.name();
    if (this.compositeIndexes.has(name)) {
      return this.compositeIndexes.get(name);
    }
    for (const node of this.graph.allNodes()) {
      index.add(node);
    }
    this.compositeIndexes.set(name, index);
    return index;
  }
  createTextIndex(label, key) {
    const index = new TextIndex(label, key);
    const name = index.name();
    if (this.textIndexes.has(name)) {
      return this.textIndexes.get(name);
    }
    for (const node of this.graph.allNodes()) {
      index.add(node);
    }
    this.textIndexes.set(name, index);
    return index;
  }
  createEdgeIndex(type, key) {
    const index = new EdgePropertyIndex(type, key);
    const name = index.name();
    if (this.edgeIndexes.has(name)) {
      return this.edgeIndexes.get(name);
    }
    for (const edge of this.graph.allEdges()) {
      index.add(edge);
    }
    this.edgeIndexes.set(name, index);
    return index;
  }
  addUniqueConstraint(label, key) {
    const name = this.propertyKey(label, key);
    const index = this.createPropertyIndex(label, key);
    for (const value of index.distinctValues()) {
      const hits = index.lookup(value);
      if (hits.length > 1) {
        throw new UniqueViolationError(label, key, value, hits[0]);
      }
    }
    this.uniqueConstraints.set(name, { label, key });
    return { label, key, kind: "unique" };
  }
  dropUniqueConstraint(label, key) {
    return this.uniqueConstraints.delete(this.propertyKey(label, key));
  }
  addRequiredConstraint(label, key) {
    const normalized = normalizeLabel(label);
    for (const node of this.graph.nodesByLabel(normalized)) {
      if (!Object.hasOwn(node.props, key) || node.props[key] === null) {
        throw new IndexError(`node ${node.id} missing required ${label}.${key}`);
      }
    }
    this.requiredConstraints.set(this.propertyKey(label, key), { label, key });
    return { label, key, kind: "required" };
  }
  dropRequiredConstraint(label, key) {
    return this.requiredConstraints.delete(this.propertyKey(label, key));
  }
  checkNodeConstraints(node, excludeId = null) {
    for (const { label, key } of this.requiredConstraints.values()) {
      if (node.labels.includes(label)) {
        if (!Object.hasOwn(node.props, key) || node.props[key] === null) {
          throw new IndexError(`missing required property ${label}.${key}`);
        }
      }
    }
    for (const { label, key } of this.uniqueConstraints.values()) {
      if (!node.labels.includes(label) || !Object.hasOwn(node.props, key)) {
        continue;
      }
      const index = this.getPropertyIndex(label, key);
      const hits = index ? index.lookup(node.props[key]) : [];
      const clash = hits.find((id) => id !== excludeId && id !== node.id);
      if (clash !== undefined) {
        throw new UniqueViolationError(label, key, node.props[key], clash);
      }
    }
    return true;
  }
  onNodeUpsert(node) {
    for (const index of this.propertyIndexes.values()) {
      index.update(node);
    }
    for (const index of this.compositeIndexes.values()) {
      index.update(node);
    }
    for (const index of this.textIndexes.values()) {
      index.update(node);
    }
  }
  onNodeDelete(id) {
    for (const index of this.propertyIndexes.values()) {
      index.remove(id);
    }
    for (const index of this.compositeIndexes.values()) {
      index.remove(id);
    }
    for (const index of this.textIndexes.values()) {
      index.remove(id);
    }
  }
  onEdgeUpsert(edge) {
    for (const index of this.edgeIndexes.values()) {
      index.update(edge);
    }
  }
  onEdgeDelete(id) {
    for (const index of this.edgeIndexes.values()) {
      index.remove(id);
    }
  }
  lookupNodes(label, key, value) {
    const index = this.getPropertyIndex(label, key);
    if (index) {
      return index.lookup(value).map((id) => this.graph.findNode(id)).filter(Boolean);
    }
    return this.graph.findNodesByProperty(key, value, label);
  }
  lookupNodeIds(label, key, value) {
    const index = this.getPropertyIndex(label, key);
    if (index) {
      return index.lookup(value);
    }
    return this.graph.findNodesByProperty(key, value, label).map((node) => node.id);
  }
  rangeNodes(label, key, min, max, options = {}) {
    const index = this.getPropertyIndex(label, key);
    if (index) {
      return index
        .range(min, max, options)
        .map((entry) => this.graph.findNode(entry.id))
        .filter(Boolean);
    }
    return this.graph
      .nodesByLabel(label)
      .filter((node) => {
        if (!Object.hasOwn(node.props, key)) {
          return false;
        }
        if (min !== null && compareValues(node.props[key], min) < 0) {
          return false;
        }
        if (max !== null && compareValues(node.props[key], max) > 0) {
          return false;
        }
        return true;
      })
      .sort((a, b) => compareValues(a.props[key], b.props[key]));
  }
  rebuildAll() {
    const nodes = this.graph.allNodes();
    const edges = this.graph.allEdges();
    for (const index of this.propertyIndexes.values()) {
      index.clear();
      for (const node of nodes) {
        index.add(node);
      }
    }
    for (const index of this.compositeIndexes.values()) {
      index.clear();
      for (const node of nodes) {
        index.add(node);
      }
    }
    for (const index of this.textIndexes.values()) {
      index.clear();
      for (const node of nodes) {
        index.add(node);
      }
    }
    for (const index of this.edgeIndexes.values()) {
      index.clear();
      for (const edge of edges) {
        index.add(edge);
      }
    }
    return this.stats();
  }
  verify() {
    const problems = [];
    for (const index of this.propertyIndexes.values()) {
      for (const entry of index.entries()) {
        const node = this.graph.findNode(entry.id);
        if (!node) {
          problems.push(`${index.name()} references missing node ${entry.id}`);
        } else if (!deepEqual(node.props[index.key], entry.value)) {
          problems.push(`${index.name()} stale value for ${entry.id}`);
        }
      }
    }
    return { ok: problems.length === 0, problems };
  }
  listIndexes() {
    const out = [];
    for (const index of this.propertyIndexes.values()) {
      out.push(index.stats());
    }
    for (const index of this.compositeIndexes.values()) {
      out.push(index.stats());
    }
    for (const index of this.textIndexes.values()) {
      out.push(index.stats());
    }
    for (const index of this.edgeIndexes.values()) {
      out.push(index.stats());
    }
    return out;
  }
  listConstraints() {
    const out = [];
    for (const item of this.uniqueConstraints.values()) {
      out.push({ ...item, kind: "unique" });
    }
    for (const item of this.requiredConstraints.values()) {
      out.push({ ...item, kind: "required" });
    }
    return out;
  }
  stats() {
    return {
      indexes: this.listIndexes(),
      constraints: this.listConstraints(),
      indexCount:
        this.propertyIndexes.size +
        this.compositeIndexes.size +
        this.textIndexes.size +
        this.edgeIndexes.size,
    };
  }
  toJSON() {
    return {
      property: [...this.propertyIndexes.values()].map((i) => ({ label: i.label, key: i.key })),
      composite: [...this.compositeIndexes.values()].map((i) => ({ label: i.label, keys: i.keys })),
      text: [...this.textIndexes.values()].map((i) => ({ label: i.label, key: i.key })),
      edge: [...this.edgeIndexes.values()].map((i) => ({ type: i.type, key: i.key })),
      unique: [...this.uniqueConstraints.values()],
      required: [...this.requiredConstraints.values()],
    };
  }
  loadJSON(data) {
    if (!data) {
      return this;
    }
    for (const item of data.property ?? []) {
      this.createPropertyIndex(item.label, item.key);
    }
    for (const item of data.composite ?? []) {
      this.createCompositeIndex(item.label, item.keys);
    }
    for (const item of data.text ?? []) {
      this.createTextIndex(item.label, item.key);
    }
    for (const item of data.edge ?? []) {
      this.createEdgeIndex(item.type, item.key);
    }
    for (const item of data.unique ?? []) {
      this.uniqueConstraints.set(this.propertyKey(item.label, item.key), item);
    }
    for (const item of data.required ?? []) {
      this.requiredConstraints.set(this.propertyKey(item.label, item.key), item);
    }
    return this;
  }
}
export { tokenizeText, trigrams };
