export function fieldValues(doc, field) {
  if (!doc) return [];
  if (doc.keywords && field in doc.keywords) {
    const value = doc.keywords[field];
    return Array.isArray(value) ? value : [value];
  }
  if (doc.numeric && field in doc.numeric) return [doc.numeric[field]];
  if (doc.stored && field in doc.stored) {
    const value = doc.stored[field];
    return Array.isArray(value) ? value : [value];
  }
  if (field in doc) {
    const value = doc[field];
    return Array.isArray(value) ? value : [value];
  }
  return [];
}
export function termsFacet(docs, field, options = {}) {
  const size = options.size ?? 10;
  const minDocCount = options.minDocCount ?? 1;
  const counts = new Map();
  for (const doc of docs) {
    const seen = new Set();
    for (const value of fieldValues(doc, field)) {
      const key = String(value);
      if (seen.has(key)) continue;
      seen.add(key);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  let buckets = [...counts.entries()]
    .filter(([, count]) => count >= minDocCount)
    .map(([key, count]) => ({ key, count }));
  if (options.order === 'key_asc') buckets.sort((a, b) => a.key.localeCompare(b.key));
  else if (options.order === 'key_desc') buckets.sort((a, b) => b.key.localeCompare(a.key));
  else if (options.order === 'count_asc') buckets.sort((a, b) => a.count - b.count || a.key.localeCompare(b.key));
  else buckets.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  const otherCount = buckets.slice(size).reduce((sum, b) => sum + b.count, 0);
  buckets = buckets.slice(0, size);
  return { field, type: 'terms', buckets, otherCount, distinct: counts.size };
}
export function rangeFacet(docs, field, ranges) {
  const buckets = ranges.map((range) => ({
    key: range.key ?? `${range.from ?? '*'}..${range.to ?? '*'}`,
    from: range.from ?? null,
    to: range.to ?? null,
    count: 0,
  }));
  for (const doc of docs) {
    for (const value of fieldValues(doc, field)) {
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) continue;
      for (const bucket of buckets) {
        const aboveFrom = bucket.from === null || numeric >= bucket.from;
        const belowTo = bucket.to === null || numeric < bucket.to;
        if (aboveFrom && belowTo) bucket.count++;
      }
    }
  }
  return { field, type: 'range', buckets };
}
export function histogramFacet(docs, field, interval, options = {}) {
  if (!interval || interval <= 0) throw new Error('histogram interval must be positive');
  const counts = new Map();
  for (const doc of docs) {
    for (const value of fieldValues(doc, field)) {
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) continue;
      const bucketStart = Math.floor(numeric / interval) * interval;
      counts.set(bucketStart, (counts.get(bucketStart) ?? 0) + 1);
    }
  }
  let buckets = [...counts.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([key, count]) => ({ key, count }));
  if (options.minDocCount) {
    buckets = buckets.filter((b) => b.count >= options.minDocCount);
  }
  return { field, type: 'histogram', interval, buckets };
}
export function dateHistogramFacet(docs, field, intervalMs) {
  const result = histogramFacet(docs, field, intervalMs);
  return {
    ...result,
    type: 'date_histogram',
    buckets: result.buckets.map((b) => ({
      ...b,
      keyAsString: new Date(b.key).toISOString(),
    })),
  };
}
export function statsFacet(docs, field) {
  const values = [];
  for (const doc of docs) {
    for (const value of fieldValues(doc, field)) {
      const numeric = Number(value);
      if (Number.isFinite(numeric)) values.push(numeric);
    }
  }
  if (values.length === 0) {
    return { field, type: 'stats', count: 0, min: null, max: null, avg: null, sum: 0, variance: null, stdDev: null };
  }
  const sum = values.reduce((a, b) => a + b, 0);
  const avg = sum / values.length;
  const variance = values.reduce((acc, v) => acc + (v - avg) ** 2, 0) / values.length;
  const sorted = [...values].sort((a, b) => a - b);
  const percentile = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  return {
    field,
    type: 'stats',
    count: values.length,
    min: sorted[0],
    max: sorted[sorted.length - 1],
    avg,
    sum,
    variance,
    stdDev: Math.sqrt(variance),
    median: percentile(0.5),
    p25: percentile(0.25),
    p75: percentile(0.75),
    p90: percentile(0.9),
    p99: percentile(0.99),
  };
}
export function cardinalityFacet(docs, field) {
  const values = new Set();
  for (const doc of docs) {
    for (const value of fieldValues(doc, field)) values.add(String(value));
  }
  return { field, type: 'cardinality', value: values.size };
}
export class HyperLogLog {
  constructor(bits = 10) {
    this.bits = bits;
    this.m = 1 << bits;
    this.registers = new Uint8Array(this.m);
  }
  add(value) {
    let hash = 2166136261;
    const text = String(value);
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    hash >>>= 0;
    hash ^= hash >>> 16;
    hash = Math.imul(hash, 2246822507);
    hash ^= hash >>> 13;
    hash = Math.imul(hash, 3266489909);
    hash ^= hash >>> 16;
    hash >>>= 0;
    const index = hash >>> (32 - this.bits);
    const rest = (hash << this.bits) >>> 0;
    let rank = 1;
    let mask = 0x80000000;
    while (rank <= 32 - this.bits && (rest & mask) === 0) {
      rank++;
      mask >>>= 1;
    }
    if (rank > this.registers[index]) this.registers[index] = rank;
  }
  estimate() {
    const alpha = this.m === 16 ? 0.673 : this.m === 32 ? 0.697 : this.m === 64 ? 0.709 : 0.7213 / (1 + 1.079 / this.m);
    let sum = 0;
    let zeros = 0;
    for (const register of this.registers) {
      sum += Math.pow(2, -register);
      if (register === 0) zeros++;
    }
    let estimate = alpha * this.m * this.m / sum;
    if (estimate <= 2.5 * this.m && zeros > 0) {
      estimate = this.m * Math.log(this.m / zeros);
    }
    return estimate;
  }
  merge(other) {
    if (other.m !== this.m) throw new Error('HLL size mismatch');
    for (let i = 0; i < this.m; i++) {
      this.registers[i] = Math.max(this.registers[i], other.registers[i]);
    }
    return this;
  }
}
export function computeFacets(docs, facetSpecs = {}) {
  const result = {};
  for (const [name, spec] of Object.entries(facetSpecs)) {
    const type = spec.type ?? 'terms';
    if (type === 'terms') result[name] = termsFacet(docs, spec.field, spec);
    else if (type === 'range') result[name] = rangeFacet(docs, spec.field, spec.ranges ?? []);
    else if (type === 'histogram') result[name] = histogramFacet(docs, spec.field, spec.interval, spec);
    else if (type === 'date_histogram') result[name] = dateHistogramFacet(docs, spec.field, spec.interval);
    else if (type === 'stats') result[name] = statsFacet(docs, spec.field);
    else if (type === 'cardinality') result[name] = cardinalityFacet(docs, spec.field);
    else throw new Error(`unknown facet type ${type}`);
    if (spec.subFacets) {
      result[name].subFacets = computeFacets(docs, spec.subFacets);
    }
  }
  return result;
}
export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
export function highlightText(text, terms, analyzer, options = {}) {
  const preTag = options.preTag ?? '<em>';
  const postTag = options.postTag ?? '</em>';
  const termSet = new Set();
  for (const term of terms) {
    const analyzed = analyzer ? analyzer.analyzeTerm(term) : String(term).toLowerCase();
    if (analyzed) termSet.add(analyzed);
    termSet.add(String(term).toLowerCase());
  }
  const tokens = analyzer
    ? analyzer.analyze(text, { keepStopwords: true })
    : [];
  if (tokens.length === 0) return escapeHtml(text);
  let out = '';
  let cursor = 0;
  for (const token of tokens) {
    if (token.type !== 'word') continue;
    out += escapeHtml(text.slice(cursor, token.start));
    const original = text.slice(token.start, token.end);
    if (termSet.has(token.term) || termSet.has(token.normalized)) {
      out += preTag + escapeHtml(original) + postTag;
    } else {
      out += escapeHtml(original);
    }
    cursor = token.end;
  }
  out += escapeHtml(text.slice(cursor));
  return out;
}
export function makeSnippet(text, terms, analyzer, options = {}) {
  const source = String(text ?? '');
  const maxLength = options.maxLength ?? 160;
  const contextWords = options.contextWords ?? 12;
  if (source.length <= maxLength && !options.forceWindow) {
    return highlightText(source, terms, analyzer, options);
  }
  const termSet = new Set();
  for (const term of terms) {
    const analyzed = analyzer ? analyzer.analyzeTerm(term) : String(term).toLowerCase();
    if (analyzed) termSet.add(analyzed);
  }
  const tokens = analyzer ? analyzer.analyze(source, { keepStopwords: true }) : [];
  const words = tokens.filter((t) => t.type === 'word');
  let bestIndex = -1;
  let bestScore = -1;
  for (let i = 0; i < words.length; i++) {
    let score = 0;
    const windowEnd = Math.min(words.length, i + contextWords * 2);
    for (let j = i; j < windowEnd; j++) {
      if (termSet.has(words[j].term)) score += 1 + 1 / (1 + Math.abs(j - i));
    }
    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }
  if (bestIndex === -1 || bestScore <= 0) {
    const cut = source.slice(0, maxLength);
    return escapeHtml(cut) + (source.length > maxLength ? '…' : '');
  }
  const startWord = Math.max(0, bestIndex - Math.floor(contextWords / 2));
  const endWord = Math.min(words.length - 1, bestIndex + contextWords);
  const startChar = words[startWord].start;
  const endChar = words[endWord].end;
  const slice = source.slice(startChar, endChar);
  const prefix = startChar > 0 ? '…' : '';
  const suffix = endChar < source.length ? '…' : '';
  return prefix + highlightText(slice, terms, analyzer, options) + suffix;
}
export function highlightDoc(doc, terms, analyzer, options = {}) {
  const fields = options.fields ?? Object.keys(doc.fields ?? {});
  const highlights = {};
  for (const field of fields) {
    const value = doc.fields?.[field];
    if (typeof value !== 'string') continue;
    const snippet = makeSnippet(value, terms, analyzer, options);
    const preTag = options.preTag ?? '<em>';
    if (snippet.includes(preTag)) highlights[field] = [snippet];
  }
  return highlights;
}
class TrieNode {
  constructor() {
    this.children = new Map();
    this.weight = 0;
    this.docCount = 0;
    this.isEnd = false;
  }
}
export class SuggestTrie {
  constructor() {
    this.root = new TrieNode();
    this.size = 0;
  }
  insert(term, weight = 1) {
    const word = String(term).toLowerCase();
    if (!word) return;
    let node = this.root;
    for (const ch of word) {
      if (!node.children.has(ch)) node.children.set(ch, new TrieNode());
      node = node.children.get(ch);
    }
    if (!node.isEnd) this.size++;
    node.isEnd = true;
    node.weight += weight;
    node.docCount++;
  }
  insertPhrase(phrase, weight = 1) {
    for (const word of String(phrase).toLowerCase().split(/\s+/).filter(Boolean)) {
      this.insert(word, weight);
    }
  }
  remove(term) {
    const word = String(term).toLowerCase();
    const path = [];
    let node = this.root;
    for (const ch of word) {
      const child = node.children.get(ch);
      if (!child) return false;
      path.push([node, ch]);
      node = child;
    }
    if (!node.isEnd) return false;
    node.isEnd = false;
    node.weight = 0;
    this.size--;
    for (let i = path.length - 1; i >= 0; i--) {
      const [parent, ch] = path[i];
      const child = parent.children.get(ch);
      if (!child.isEnd && child.children.size === 0) parent.children.delete(ch);
      else break;
    }
    return true;
  }
  has(term) {
    let node = this.root;
    for (const ch of String(term).toLowerCase()) {
      node = node.children.get(ch);
      if (!node) return false;
    }
    return node.isEnd;
  }
  suggest(prefix, limit = 10) {
    const normalized = String(prefix).toLowerCase();
    let node = this.root;
    for (const ch of normalized) {
      node = node.children.get(ch);
      if (!node) return [];
    }
    const results = [];
    const walk = (current, built) => {
      if (current.isEnd) {
        results.push({ text: built, weight: current.weight, docCount: current.docCount });
      }
      for (const [ch, child] of current.children) walk(child, built + ch);
    };
    walk(node, normalized);
    results.sort((a, b) => b.weight - a.weight || a.text.localeCompare(b.text));
    return results.slice(0, limit);
  }
  fuzzySuggest(term, maxDistance = 1, limit = 10) {
    const word = String(term).toLowerCase();
    const results = [];
    const initialRow = Array.from({ length: word.length + 1 }, (_, i) => i);
    const walk = (node, ch, built, previousRow) => {
      const currentRow = [previousRow[0] + 1];
      for (let i = 1; i <= word.length; i++) {
        const insertCost = currentRow[i - 1] + 1;
        const deleteCost = previousRow[i] + 1;
        const replaceCost = previousRow[i - 1] + (word[i - 1] === ch ? 0 : 1);
        currentRow.push(Math.min(insertCost, deleteCost, replaceCost));
      }
      if (node.isEnd && currentRow[word.length] <= maxDistance) {
        results.push({ text: built, distance: currentRow[word.length], weight: node.weight });
      }
      if (Math.min(...currentRow) <= maxDistance) {
        for (const [nextCh, child] of node.children) {
          walk(child, nextCh, built + nextCh, currentRow);
        }
      }
    };
    for (const [ch, child] of this.root.children) walk(child, ch, ch, initialRow);
    results.sort((a, b) => a.distance - b.distance || b.weight - a.weight || a.text.localeCompare(b.text));
    return results.slice(0, limit);
  }
  allTerms() {
    return this.suggest('', Number.MAX_SAFE_INTEGER).map((r) => r.text);
  }
}
export function levenshtein(a, b, maxDistance = Infinity) {
  const left = String(a);
  const right = String(b);
  if (Math.abs(left.length - right.length) > maxDistance) return maxDistance + 1;
  let previous = Array.from({ length: right.length + 1 }, (_, i) => i);
  for (let i = 1; i <= left.length; i++) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= right.length; j++) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      const value = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + cost);
      current.push(value);
      rowMin = Math.min(rowMin, value);
    }
    if (rowMin > maxDistance) return maxDistance + 1;
    previous = current;
  }
  return previous[right.length];
}
export function damerauLevenshtein(a, b) {
  const left = String(a);
  const right = String(b);
  const rows = left.length + 1;
  const cols = right.length + 1;
  const dist = Array.from({ length: rows }, () => new Array(cols).fill(0));
  for (let i = 0; i < rows; i++) dist[i][0] = i;
  for (let j = 0; j < cols; j++) dist[0][j] = j;
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      dist[i][j] = Math.min(
        dist[i - 1][j] + 1,
        dist[i][j - 1] + 1,
        dist[i - 1][j - 1] + cost,
      );
      if (i > 1 && j > 1 && left[i - 1] === right[j - 2] && left[i - 2] === right[j - 1]) {
        dist[i][j] = Math.min(dist[i][j], dist[i - 2][j - 2] + 1);
      }
    }
  }
  return dist[left.length][right.length];
}
export function jaroWinkler(a, b) {
  const left = String(a);
  const right = String(b);
  if (left === right) return 1;
  if (!left.length || !right.length) return 0;
  const matchDistance = Math.max(left.length, right.length) / 2 - 1;
  const leftMatches = new Array(left.length).fill(false);
  const rightMatches = new Array(right.length).fill(false);
  let matches = 0;
  for (let i = 0; i < left.length; i++) {
    const start = Math.max(0, Math.floor(i - matchDistance));
    const end = Math.min(right.length, Math.floor(i + matchDistance + 1));
    for (let j = start; j < end; j++) {
      if (!rightMatches[j] && left[i] === right[j]) {
        leftMatches[i] = true;
        rightMatches[j] = true;
        matches++;
        break;
      }
    }
  }
  if (matches === 0) return 0;
  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < left.length; i++) {
    if (!leftMatches[i]) continue;
    while (!rightMatches[k]) k++;
    if (left[i] !== right[k]) transpositions++;
    k++;
  }
  const jaro = (matches / left.length + matches / right.length
    + (matches - transpositions / 2) / matches) / 3;
  let prefix = 0;
  while (prefix < Math.min(4, left.length, right.length) && left[prefix] === right[prefix]) {
    prefix++;
  }
  return jaro + prefix * 0.1 * (1 - jaro);
}
export class SpellChecker {
  constructor(vocabulary = []) {
    this.frequencies = new Map();
    for (const entry of vocabulary) {
      if (typeof entry === 'string') this.add(entry, 1);
      else this.add(entry.term, entry.frequency ?? entry.docCount ?? 1);
    }
  }
  add(term, frequency = 1) {
    const word = String(term).toLowerCase();
    this.frequencies.set(word, (this.frequencies.get(word) ?? 0) + frequency);
  }
  has(term) {
    return this.frequencies.has(String(term).toLowerCase());
  }
  correct(term, options = {}) {
    const word = String(term).toLowerCase();
    if (this.has(word) && !options.alwaysSuggest) {
      return [{ text: word, distance: 0, frequency: this.frequencies.get(word), score: 1 }];
    }
    const maxDistance = options.maxDistance ?? (word.length <= 4 ? 1 : 2);
    const limit = options.limit ?? 5;
    const candidates = [];
    for (const [candidate, frequency] of this.frequencies) {
      if (Math.abs(candidate.length - word.length) > maxDistance) continue;
      const distance = damerauLevenshtein(word, candidate);
      if (distance > maxDistance) continue;
      const similarity = jaroWinkler(word, candidate);
      const score = similarity * 0.7 + Math.log1p(frequency) / 10 - distance * 0.15;
      candidates.push({ text: candidate, distance, frequency, similarity, score });
    }
    candidates.sort((a, b) => b.score - a.score || a.text.localeCompare(b.text));
    return candidates.slice(0, limit);
  }
  correctPhrase(phrase, options = {}) {
    const words = String(phrase).split(/\s+/).filter(Boolean);
    const corrections = words.map((word) => {
      const best = this.correct(word, options)[0];
      return {
        original: word,
        corrected: best ? best.text : word,
        changed: best ? best.text !== word.toLowerCase() : false,
        suggestions: this.correct(word, options),
      };
    });
    return {
      original: phrase,
      corrected: corrections.map((c) => c.corrected).join(' '),
      changed: corrections.some((c) => c.changed),
      corrections,
    };
  }
}
export class BKTree {
  constructor(distanceFn = levenshtein) {
    this.root = null;
    this.distanceFn = distanceFn;
    this.size = 0;
  }
  add(term) {
    const word = String(term);
    if (!this.root) {
      this.root = { term: word, children: new Map() };
      this.size++;
      return;
    }
    let node = this.root;
    for (;;) {
      const distance = this.distanceFn(word, node.term);
      if (distance === 0) return;
      if (!node.children.has(distance)) {
        node.children.set(distance, { term: word, children: new Map() });
        this.size++;
        return;
      }
      node = node.children.get(distance);
    }
  }
  search(term, maxDistance = 2) {
    const results = [];
    if (!this.root) return results;
    const stack = [this.root];
    while (stack.length > 0) {
      const node = stack.pop();
      const distance = this.distanceFn(term, node.term);
      if (distance <= maxDistance) results.push({ text: node.term, distance });
      for (const [edge, child] of node.children) {
        if (edge >= distance - maxDistance && edge <= distance + maxDistance) {
          stack.push(child);
        }
      }
    }
    results.sort((a, b) => a.distance - b.distance || a.text.localeCompare(b.text));
    return results;
  }
}
