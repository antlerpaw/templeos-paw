import { IndexError, ValidationError } from "./errors.mjs";
import { compareValues, indexKey, tokenizeText } from "./util.mjs";
export class IndexManager {
  constructor() {
    this.labelIndex = new Map();
    this.propIndexes = new Map();
    this.compositeIndexes = new Map();
    this.fulltextIndexes = new Map();
    this.edgeTypeIndex = new Map();
    this.definitions = [];
  }
  definePropIndex(label, prop) {
    const key = `${label}\u0000${prop}`;
    if (this.propIndexes.has(key)) {
      return this.describePropIndex(label, prop);
    }
    const index = {
      kind: "property",
      label,
      prop,
      buckets: new Map(),
      sortedKeys: null,
    };
    this.propIndexes.set(key, index);
    this.definitions.push({ kind: "property", label, prop });
    return { kind: "property", label, prop };
  }
  defineCompositeIndex(label, props) {
    if (!Array.isArray(props) || props.length < 2) {
      throw new ValidationError("composite index needs at least two properties");
    }
    const key = `${label}\u0000${props.join("\u0000")}`;
    if (this.compositeIndexes.has(key)) {
      return { kind: "composite", label, props: [...props] };
    }
    const index = {
      kind: "composite",
      label,
      props: [...props],
      buckets: new Map(),
    };
    this.compositeIndexes.set(key, index);
    this.definitions.push({ kind: "composite", label, props: [...props] });
    return { kind: "composite", label, props: [...props] };
  }
  defineFulltextIndex(name, label, props) {
    if (!name || !label || !Array.isArray(props) || props.length === 0) {
      throw new ValidationError("fulltext index needs name, label and properties");
    }
    if (this.fulltextIndexes.has(name)) {
      return { kind: "fulltext", name, label, props: [...props] };
    }
    const index = {
      kind: "fulltext",
      name,
      label,
      props: [...props],
      terms: new Map(),
      docLengths: new Map(),
      totalDocs: 0,
    };
    this.fulltextIndexes.set(name, index);
    this.definitions.push({ kind: "fulltext", name, label, props: [...props] });
    return { kind: "fulltext", name, label, props: [...props] };
  }
  dropIndex(kind, label, propOrProps) {
    if (kind === "property") {
      const key = `${label}\u0000${propOrProps}`;
      const removed = this.propIndexes.delete(key);
      this.definitions = this.definitions.filter((d) => !(d.kind === kind && d.label === label && d.prop === propOrProps));
      return removed;
    }
    if (kind === "composite") {
      const props = Array.isArray(propOrProps) ? propOrProps : [propOrProps];
      const key = `${label}\u0000${props.join("\u0000")}`;
      const removed = this.compositeIndexes.delete(key);
      this.definitions = this.definitions.filter((d) => !(d.kind === kind && d.label === label));
      return removed;
    }
    if (kind === "fulltext") {
      const removed = this.fulltextIndexes.delete(label);
      this.definitions = this.definitions.filter((d) => !(d.kind === kind && d.name === label));
      return removed;
    }
    throw new IndexError(`unknown index kind: ${kind}`);
  }
  describePropIndex(label, prop) {
    return { kind: "property", label, prop };
  }
  listIndexes() {
    const out = [];
    for (const label of this.labelIndex.keys()) {
      out.push({ kind: "label", label, size: this.labelIndex.get(label).size });
    }
    for (const index of this.propIndexes.values()) {
      let size = 0;
      for (const bucket of index.buckets.values()) {
        size += bucket.size;
      }
      out.push({ kind: "property", label: index.label, prop: index.prop, size });
    }
    for (const index of this.compositeIndexes.values()) {
      let size = 0;
      for (const bucket of index.buckets.values()) {
        size += bucket.size;
      }
      out.push({ kind: "composite", label: index.label, props: [...index.props], size });
    }
    for (const index of this.fulltextIndexes.values()) {
      out.push({
        kind: "fulltext",
        name: index.name,
        label: index.label,
        props: [...index.props],
        size: index.totalDocs,
        terms: index.terms.size,
      });
    }
    for (const type of this.edgeTypeIndex.keys()) {
      out.push({ kind: "edgeType", type, size: this.edgeTypeIndex.get(type).size });
    }
    return out;
  }
  addToBucket(buckets, key, id) {
    if (!buckets.has(key)) {
      buckets.set(key, new Set());
    }
    buckets.get(key).add(id);
  }
  removeFromBucket(buckets, key, id) {
    const bucket = buckets.get(key);
    if (!bucket) {
      return;
    }
    bucket.delete(id);
    if (bucket.size === 0) {
      buckets.delete(key);
    }
  }
  indexNode(node) {
    for (const label of node.labels) {
      this.addToBucket(this.labelIndex, label, node.id);
    }
    for (const index of this.propIndexes.values()) {
      if (!node.labels.has(index.label)) {
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(node.props, index.prop)) {
        this.addToBucket(index.buckets, indexKey(node.props[index.prop]), node.id);
        index.sortedKeys = null;
      }
    }
    for (const index of this.compositeIndexes.values()) {
      if (!node.labels.has(index.label)) {
        continue;
      }
      const key = this.compositeKey(index.props, node.props);
      if (key !== null) {
        this.addToBucket(index.buckets, key, node.id);
      }
    }
    for (const index of this.fulltextIndexes.values()) {
      if (!node.labels.has(index.label)) {
        continue;
      }
      this.indexFulltextDoc(index, node);
    }
  }
  unindexNode(node) {
    for (const label of node.labels) {
      this.removeFromBucket(this.labelIndex, label, node.id);
    }
    for (const index of this.propIndexes.values()) {
      if (!node.labels.has(index.label)) {
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(node.props, index.prop)) {
        this.removeFromBucket(index.buckets, indexKey(node.props[index.prop]), node.id);
        index.sortedKeys = null;
      }
    }
    for (const index of this.compositeIndexes.values()) {
      if (!node.labels.has(index.label)) {
        continue;
      }
      const key = this.compositeKey(index.props, node.props);
      if (key !== null) {
        this.removeFromBucket(index.buckets, key, node.id);
      }
    }
    for (const index of this.fulltextIndexes.values()) {
      if (!node.labels.has(index.label)) {
        continue;
      }
      this.unindexFulltextDoc(index, node);
    }
  }
  compositeKey(props, values) {
    const parts = [];
    for (const prop of props) {
      if (!Object.prototype.hasOwnProperty.call(values, prop)) {
        return null;
      }
      parts.push(indexKey(values[prop]));
    }
    return parts.join("\u0001");
  }
  indexFulltextDoc(index, node) {
    const counts = new Map();
    let length = 0;
    for (const prop of index.props) {
      const value = node.props[prop];
      if (value === null || value === undefined) {
        continue;
      }
      const texts = Array.isArray(value) ? value : [value];
      for (const text of texts) {
        for (const token of tokenizeText(text)) {
          counts.set(token, (counts.get(token) || 0) + 1);
          length++;
        }
      }
    }
    if (index.docLengths.has(node.id)) {
      this.unindexFulltextDoc(index, node, true);
    }
    index.docLengths.set(node.id, length);
    index.totalDocs++;
    for (const [term, tf] of counts) {
      if (!index.terms.has(term)) {
        index.terms.set(term, new Map());
      }
      index.terms.get(term).set(node.id, tf);
    }
  }
  unindexFulltextDoc(index, node, keepDocCount = false) {
    if (!index.docLengths.has(node.id)) {
      return;
    }
    for (const prop of index.props) {
      const value = node.props[prop];
      if (value === null || value === undefined) {
        continue;
      }
      const texts = Array.isArray(value) ? value : [value];
      const seen = new Set();
      for (const text of texts) {
        for (const token of tokenizeText(text)) {
          seen.add(token);
        }
      }
      for (const term of seen) {
        const postings = index.terms.get(term);
        if (postings) {
          postings.delete(node.id);
          if (postings.size === 0) {
            index.terms.delete(term);
          }
        }
      }
    }
    index.docLengths.delete(node.id);
    if (!keepDocCount) {
      index.totalDocs = Math.max(0, index.totalDocs - 1);
    } else {
      index.totalDocs = Math.max(0, index.totalDocs - 1);
    }
  }
  indexEdge(edge) {
    this.addToBucket(this.edgeTypeIndex, edge.type, edge.id);
  }
  unindexEdge(edge) {
    this.removeFromBucket(this.edgeTypeIndex, edge.type, edge.id);
  }
  nodesByLabel(label) {
    const bucket = this.labelIndex.get(label);
    return bucket ? [...bucket] : [];
  }
  labelCardinality(label) {
    const bucket = this.labelIndex.get(label);
    return bucket ? bucket.size : 0;
  }
  edgesByType(type) {
    const bucket = this.edgeTypeIndex.get(type);
    return bucket ? [...bucket] : [];
  }
  hasPropIndex(label, prop) {
    return this.propIndexes.has(`${label}\u0000${prop}`);
  }
  lookupProp(label, prop, value) {
    const index = this.propIndexes.get(`${label}\u0000${prop}`);
    if (!index) {
      return null;
    }
    const bucket = index.buckets.get(indexKey(value));
    return bucket ? [...bucket] : [];
  }
  propCardinality(label, prop, value) {
    const found = this.lookupProp(label, prop, value);
    return found === null ? null : found.length;
  }
  lookupComposite(label, values) {
    for (const index of this.compositeIndexes.values()) {
      if (index.label !== label) {
        continue;
      }
      const key = this.compositeKey(index.props, values);
      if (key === null) {
        continue;
      }
      const bucket = index.buckets.get(key);
      return bucket ? [...bucket] : [];
    }
    return null;
  }
  lookupPropRange(label, prop, options = {}) {
    const index = this.propIndexes.get(`${label}\u0000${prop}`);
    if (!index) {
      return null;
    }
    const out = [];
    for (const [key, bucket] of index.buckets) {
      const raw = key.slice(2);
      let value = raw;
      if (key.startsWith("n:")) {
        value = Number(raw);
      } else if (key.startsWith("b:")) {
        value = raw === "true";
      }
      if (options.gt !== undefined && !(compareValues(value, options.gt) > 0)) {
        continue;
      }
      if (options.gte !== undefined && !(compareValues(value, options.gte) >= 0)) {
        continue;
      }
      if (options.lt !== undefined && !(compareValues(value, options.lt) < 0)) {
        continue;
      }
      if (options.lte !== undefined && !(compareValues(value, options.lte) <= 0)) {
        continue;
      }
      for (const id of bucket) {
        out.push(id);
      }
    }
    return out;
  }
  searchFulltext(name, query, options = {}) {
    const index = this.fulltextIndexes.get(name);
    if (!index) {
      throw new IndexError(`fulltext index not found: ${name}`);
    }
    const limit = options.limit ?? 20;
    const operator = (options.operator || "OR").toUpperCase();
    const terms = [...new Set(tokenizeText(query))];
    if (terms.length === 0) {
      return [];
    }
    const scores = new Map();
    const matchedTerms = new Map();
    const total = Math.max(1, index.totalDocs);
    for (const term of terms) {
      const postings = index.terms.get(term);
      if (!postings) {
        continue;
      }
      const idf = Math.log(1 + total / postings.size);
      for (const [nodeId, tf] of postings) {
        const docLength = index.docLengths.get(nodeId) || 1;
        const normalizedTf = tf / Math.sqrt(Math.max(1, docLength));
        scores.set(nodeId, (scores.get(nodeId) || 0) + normalizedTf * idf);
        matchedTerms.set(nodeId, (matchedTerms.get(nodeId) || 0) + 1);
      }
    }
    const results = [];
    for (const [nodeId, score] of scores) {
      if (operator === "AND" && matchedTerms.get(nodeId) < terms.length) {
        continue;
      }
      results.push({ nodeId, score, matchedTerms: matchedTerms.get(nodeId) });
    }
    results.sort((a, b) => b.score - a.score || compareValues(a.nodeId, b.nodeId));
    return results.slice(0, limit);
  }
  rebuild(nodes, edges) {
    const definitions = this.definitions;
    this.labelIndex.clear();
    this.edgeTypeIndex.clear();
    for (const index of this.propIndexes.values()) {
      index.buckets.clear();
      index.sortedKeys = null;
    }
    for (const index of this.compositeIndexes.values()) {
      index.buckets.clear();
    }
    for (const index of this.fulltextIndexes.values()) {
      index.terms.clear();
      index.docLengths.clear();
      index.totalDocs = 0;
    }
    for (const node of nodes) {
      this.indexNode(node);
    }
    for (const edge of edges) {
      this.indexEdge(edge);
    }
    this.definitions = definitions;
  }
  clear() {
    this.labelIndex.clear();
    this.edgeTypeIndex.clear();
    for (const index of this.propIndexes.values()) {
      index.buckets.clear();
    }
    for (const index of this.compositeIndexes.values()) {
      index.buckets.clear();
    }
    for (const index of this.fulltextIndexes.values()) {
      index.terms.clear();
      index.docLengths.clear();
      index.totalDocs = 0;
    }
  }
  serializeDefinitions() {
    return this.definitions.map((d) => {
      const out = { ...d };
      if (d.props) {
        out.props = [...d.props];
      } else {
        delete out.props;
      }
      return out;
    });
  }
  restoreDefinitions(definitions) {
    this.propIndexes.clear();
    this.compositeIndexes.clear();
    this.fulltextIndexes.clear();
    this.definitions = [];
    for (const def of definitions || []) {
      if (def.kind === "property") {
        this.definePropIndex(def.label, def.prop);
      } else if (def.kind === "composite") {
        this.defineCompositeIndex(def.label, def.props);
      } else if (def.kind === "fulltext") {
        this.defineFulltextIndex(def.name, def.label, def.props);
      }
    }
  }
  stats() {
    let labelEntries = 0;
    for (const bucket of this.labelIndex.values()) {
      labelEntries += bucket.size;
    }
    let propEntries = 0;
    for (const index of this.propIndexes.values()) {
      for (const bucket of index.buckets.values()) {
        propEntries += bucket.size;
      }
    }
    let fulltextTerms = 0;
    for (const index of this.fulltextIndexes.values()) {
      fulltextTerms += index.terms.size;
    }
    return {
      labels: this.labelIndex.size,
      labelEntries,
      propIndexes: this.propIndexes.size,
      propEntries,
      compositeIndexes: this.compositeIndexes.size,
      fulltextIndexes: this.fulltextIndexes.size,
      fulltextTerms,
      edgeTypes: this.edgeTypeIndex.size,
    };
  }
}
