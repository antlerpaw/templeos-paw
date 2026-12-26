import { BoundedTopK, VectorError } from './metrics.mjs';
export const DEFAULT_STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'is', 'it', 'for', 'on', 'with', 'as', 'at', 'by',
  'i', 'w', 'z', 'na', 'do', 'nie', 'to', 'się', 'jest', 'jak', 'ale', 'o', 'u', 'za', 'po',
]);
export function normalizeText(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l');
}
export function stemLite(token) {
  let word = token;
  const suffixes = ['ing', 'edly', 'edly', 'ies', 'ied', 'es', 'ed', 'ly', 's'];
  for (const suffix of suffixes) {
    if (word.length > suffix.length + 3 && word.endsWith(suffix)) {
      word = suffix === 'ies' || suffix === 'ied' ? `${word.slice(0, -suffix.length)}y` : word.slice(0, -suffix.length);
      break;
    }
  }
  const polish = ['ami', 'ach', 'ego', 'emu', 'owie', 'ów', 'om', 'ie', 'y', 'a', 'e', 'u'];
  for (const suffix of polish) {
    if (word.length > suffix.length + 4 && word.endsWith(suffix)) {
      word = word.slice(0, -suffix.length);
      break;
    }
  }
  return word;
}
export function tokenize(text, options = {}) {
  const normalized = normalizeText(text);
  const raw = normalized.match(/[\p{L}\p{N}]+/gu) || [];
  const stopwords = options.stopwords === false ? null : (options.stopwords || DEFAULT_STOPWORDS);
  const minLength = options.minLength ?? 1;
  const out = [];
  for (const token of raw) {
    if (token.length < minLength) continue;
    if (stopwords && stopwords.has(token)) continue;
    out.push(options.stem ? stemLite(token) : token);
  }
  return out;
}
export function ngrams(tokens, n = 2) {
  const out = [];
  for (let i = 0; i + n <= tokens.length; i++) out.push(tokens.slice(i, i + n).join(' '));
  return out;
}
export function termFrequencies(tokens) {
  const frequencies = new Map();
  for (const token of tokens) frequencies.set(token, (frequencies.get(token) || 0) + 1);
  return frequencies;
}
export class BM25Index {
  constructor(options = {}) {
    this.k1 = options.k1 ?? 1.2;
    this.b = options.b ?? 0.75;
    this.delta = options.delta ?? 0;
    this.tokenizerOptions = options.tokenizerOptions ?? {};
    this.documents = new Map();
    this.postings = new Map();
    this.documentFrequencies = new Map();
    this.totalLength = 0;
    this.searches = 0;
  }
  get size() { return this.documents.size; }
  get averageDocLength() { return this.size ? this.totalLength / this.size : 0; }
  get vocabularySize() { return this.documentFrequencies.size; }
  has(id) { return this.documents.has(id); }
  add(id, text, options = {}) {
    if (this.documents.has(id)) this.remove(id);
    const tokens = Array.isArray(text) ? text : tokenize(text, { ...this.tokenizerOptions, ...options });
    const frequencies = termFrequencies(tokens);
    this.documents.set(id, { id, text: Array.isArray(text) ? tokens.join(' ') : String(text ?? ''), tokens, frequencies, length: tokens.length });
    this.totalLength += tokens.length;
    for (const [term, tf] of frequencies) {
      this.documentFrequencies.set(term, (this.documentFrequencies.get(term) || 0) + 1);
      if (!this.postings.has(term)) this.postings.set(term, new Map());
      this.postings.get(term).set(id, tf);
    }
    return this;
  }
  addMany(documents) {
    for (const doc of documents) {
      if (Array.isArray(doc)) this.add(doc[0], doc[1]);
      else this.add(doc.id, doc.text ?? doc.content ?? '');
    }
    return this;
  }
  remove(id) {
    const doc = this.documents.get(id);
    if (!doc) return false;
    this.totalLength -= doc.length;
    for (const term of doc.frequencies.keys()) {
      const df = (this.documentFrequencies.get(term) || 1) - 1;
      if (df <= 0) this.documentFrequencies.delete(term);
      else this.documentFrequencies.set(term, df);
      const posting = this.postings.get(term);
      if (posting) {
        posting.delete(id);
        if (!posting.size) this.postings.delete(term);
      }
    }
    this.documents.delete(id);
    return true;
  }
  idf(term) {
    const df = this.documentFrequencies.get(term) || 0;
    const n = this.size;
    return Math.log(1 + (n - df + 0.5) / (df + 0.5));
  }
  scoreDocument(queryTokens, doc) {
    const avgdl = this.averageDocLength || 1;
    let score = 0;
    const unique = [...new Set(queryTokens)];
    for (const term of unique) {
      const tf = doc.frequencies.get(term) || 0;
      if (!tf) continue;
      const idf = this.idf(term);
      const denom = tf + this.k1 * (1 - this.b + this.b * (doc.length / avgdl));
      score += idf * ((tf * (this.k1 + 1)) / denom + this.delta);
    }
    return score;
  }
  explain(query, id) {
    const doc = this.documents.get(id);
    if (!doc) return null;
    const queryTokens = tokenize(query, this.tokenizerOptions);
    const avgdl = this.averageDocLength || 1;
    const terms = [...new Set(queryTokens)].map((term) => {
      const tf = doc.frequencies.get(term) || 0;
      const idf = this.idf(term);
      const denom = tf + this.k1 * (1 - this.b + this.b * (doc.length / avgdl));
      const contribution = tf ? idf * ((tf * (this.k1 + 1)) / denom + this.delta) : 0;
      return { term, tf, df: this.documentFrequencies.get(term) || 0, idf, contribution };
    });
    return { id, score: terms.reduce((s, t) => s + t.contribution, 0), docLength: doc.length, averageDocLength: avgdl, terms };
  }
  search(query, k = 10, options = {}) {
    this.searches++;
    const queryTokens = Array.isArray(query) ? query : tokenize(query, this.tokenizerOptions);
    if (!queryTokens.length || k <= 0) return [];
    const candidateIds = new Set();
    for (const term of new Set(queryTokens)) {
      const posting = this.postings.get(term);
      if (posting) for (const id of posting.keys()) candidateIds.add(id);
    }
    const filter = options.filter ?? null;
    const top = new BoundedTopK(k, (r) => r.score);
    for (const id of candidateIds) {
      if (filter && !filter(id)) continue;
      const doc = this.documents.get(id);
      const score = this.scoreDocument(queryTokens, doc);
      if (score > 0) top.offer({ id, score, distance: -score });
    }
    return top.results();
  }
  phraseSearch(phrase, k = 10) {
    const phraseTokens = tokenize(phrase, { stopwords: false });
    if (!phraseTokens.length) return [];
    const results = [];
    for (const doc of this.documents.values()) {
      const docTokens = tokenize(doc.text, { stopwords: false });
      let occurrences = 0;
      for (let i = 0; i + phraseTokens.length <= docTokens.length; i++) {
        let match = true;
        for (let j = 0; j < phraseTokens.length; j++) {
          if (docTokens[i + j] !== phraseTokens[j]) {
            match = false;
            break;
          }
        }
        if (match) occurrences++;
      }
      if (occurrences) results.push({ id: doc.id, score: occurrences, occurrences });
    }
    return results.sort((a, b) => b.score - a.score).slice(0, k);
  }
  booleanSearch(expression, k = 10) {
    const ast = parseBooleanQuery(expression);
    const matched = evaluateBoolean(ast, (term) => new Set(this.postings.get(normalizeText(term))?.keys() || []), new Set(this.documents.keys()));
    const terms = collectBooleanTerms(ast).filter((term) => !term.negated).map((term) => term.term);
    const results = [...matched].map((id) => ({
      id,
      score: terms.length ? this.scoreDocument(terms, this.documents.get(id)) : 1,
    }));
    return results.sort((a, b) => b.score - a.score).slice(0, k);
  }
  topTerms(limit = 20) {
    return [...this.documentFrequencies.entries()]
      .map(([term, df]) => ({ term, df, idf: this.idf(term) }))
      .sort((a, b) => b.df - a.df)
      .slice(0, limit);
  }
  stats() {
    return {
      type: 'bm25',
      documents: this.size,
      vocabularySize: this.vocabularySize,
      averageDocLength: this.averageDocLength,
      totalTokens: this.totalLength,
      k1: this.k1,
      b: this.b,
      searches: this.searches,
    };
  }
  toJSON() {
    return {
      k1: this.k1,
      b: this.b,
      delta: this.delta,
      documents: [...this.documents.values()].map((doc) => ({ id: doc.id, text: doc.text })),
    };
  }
  static fromJSON(data) {
    const index = new BM25Index(data);
    index.addMany(data.documents || []);
    return index;
  }
  clear() {
    this.documents.clear();
    this.postings.clear();
    this.documentFrequencies.clear();
    this.totalLength = 0;
    return this;
  }
}
export function parseBooleanQuery(expression) {
  const tokens = String(expression).match(/\(|\)|"(?:[^"]+)"|[^\s()]+/g) || [];
  let position = 0;
  const peek = () => tokens[position];
  const consume = () => tokens[position++];
  function parseOr() {
    let left = parseAnd();
    while (peek() && peek().toUpperCase() === 'OR') {
      consume();
      left = { type: 'or', left, right: parseAnd() };
    }
    return left;
  }
  function parseAnd() {
    let left = parseUnary();
    for (;;) {
      const token = peek();
      if (!token || token === ')' || token.toUpperCase() === 'OR') break;
      if (token.toUpperCase() === 'AND') consume();
      left = { type: 'and', left, right: parseUnary() };
    }
    return left;
  }
  function parseUnary() {
    const token = consume();
    if (!token) throw new VectorError('unexpected end of boolean query');
    const upper = token.toUpperCase();
    if (upper === 'NOT' || token === '-') return { type: 'not', child: parseUnary() };
    if (token === '(') {
      const inner = parseOr();
      if (consume() !== ')') throw new VectorError('missing closing parenthesis in boolean query');
      return inner;
    }
    return { type: 'term', term: token.replace(/^"|"$/g, '') };
  }
  if (!tokens.length) throw new VectorError('empty boolean query');
  const ast = parseOr();
  if (position < tokens.length) throw new VectorError(`unexpected token ${tokens[position]}`);
  return ast;
}
export function evaluateBoolean(node, termDocs, universe) {
  if (node.type === 'term') return new Set(termDocs(node.term));
  if (node.type === 'not') {
    const excluded = evaluateBoolean(node.child, termDocs, universe);
    return new Set([...universe].filter((id) => !excluded.has(id)));
  }
  const left = evaluateBoolean(node.left, termDocs, universe);
  const right = evaluateBoolean(node.right, termDocs, universe);
  if (node.type === 'and') return new Set([...left].filter((id) => right.has(id)));
  return new Set([...left, ...right]);
}
export function collectBooleanTerms(node, negated = false, out = []) {
  if (node.type === 'term') out.push({ term: normalizeText(node.term), negated });
  else if (node.type === 'not') collectBooleanTerms(node.child, !negated, out);
  else {
    collectBooleanTerms(node.left, negated, out);
    collectBooleanTerms(node.right, negated, out);
  }
  return out;
}
export function reciprocalRankFusion(rankings, options = {}) {
  const rrfK = options.k ?? options.rrfK ?? 60;
  const weights = options.weights ?? rankings.map(() => 1);
  const scores = new Map();
  const sources = new Map();
  rankings.forEach((ranking, rankingIndex) => {
    const weight = weights[rankingIndex] ?? 1;
    ranking.forEach((result, rank) => {
      const id = typeof result === 'object' ? result.id : result;
      const contribution = weight / (rrfK + rank + 1);
      scores.set(id, (scores.get(id) || 0) + contribution);
      if (!sources.has(id)) sources.set(id, []);
      sources.get(id).push({ ranking: rankingIndex, rank: rank + 1, contribution, originalScore: result.score ?? null });
    });
  });
  const fused = [...scores.entries()].map(([id, score]) => ({ id, score, sources: sources.get(id) }));
  fused.sort((a, b) => b.score - a.score || String(a.id).localeCompare(String(b.id)));
  return options.limit ? fused.slice(0, options.limit) : fused;
}
export function weightedScoreFusion(rankings, options = {}) {
  const weights = options.weights ?? rankings.map(() => 1);
  const scores = new Map();
  rankings.forEach((ranking, rankingIndex) => {
    if (!ranking.length) return;
    const values = ranking.map((r) => r.score ?? 0);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const range = max - min || 1;
    for (const result of ranking) {
      const normalized = ((result.score ?? 0) - min) / range;
      scores.set(result.id, (scores.get(result.id) || 0) + weights[rankingIndex] * normalized);
    }
  });
  const fused = [...scores.entries()].map(([id, score]) => ({ id, score }));
  fused.sort((a, b) => b.score - a.score);
  return options.limit ? fused.slice(0, options.limit) : fused;
}
export function hybridRank(vectorResults, textResults, options = {}) {
  const method = options.method ?? 'rrf';
  const alpha = options.alpha ?? 0.5;
  const limit = options.limit ?? options.k ?? 10;
  if (method === 'weighted') {
    return weightedScoreFusion([vectorResults, textResults], { weights: [alpha, 1 - alpha], limit });
  }
  return reciprocalRankFusion([vectorResults, textResults], {
    k: options.rrfK ?? 60,
    weights: [alpha * 2, (1 - alpha) * 2],
    limit,
  });
}
export function expandQuery(query, synonyms = {}) {
  const tokens = tokenize(query);
  const expanded = [...tokens];
  for (const token of tokens) {
    for (const synonym of synonyms[token] || []) expanded.push(...tokenize(synonym));
  }
  return [...new Set(expanded)].join(' ');
}
