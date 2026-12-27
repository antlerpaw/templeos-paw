import { Analyzer } from './analyzer.mjs';
import { SegmentManager, serializeDoc } from './segment.mjs';
import { parseQuery, positiveTerms, wildcardToRegExp } from './query.mjs';
import { BM25Scorer, applyRankingSignals, reciprocalRankFusion } from './scoring.mjs';
import {
  computeFacets, highlightDoc, SuggestTrie, SpellChecker, levenshtein, fieldValues,
} from './facets.mjs';
import { VectorIndex, HnswLite, hashEmbedding } from './vector.mjs';
import {
  WriteAheadLog, makeSnapshot, parseSnapshot, SnapshotStore,
} from './persistence.mjs';

export class SearchEngine {
  constructor(options = {}) {
    this.analyzer = options.analyzer ?? new Analyzer(options.analyzerOptions);
    this.segments = new SegmentManager(this.analyzer, {
      maxBufferDocs: options.maxBufferDocs ?? 1000,
      maxSegments: options.maxSegments ?? 8,
    });
    this.scorer = new BM25Scorer({
      k1: options.k1,
      b: options.b,
      fieldBoosts: options.fieldBoosts ?? { title: 3, name: 3, tags: 2 },
      fieldB: options.fieldB,
    });
    this.defaultFields = options.defaultFields ?? null;
    this.defaultOperator = options.defaultOperator ?? 'OR';
    this.useBM25F = options.bm25f !== false;
    this.vectorDimensions = options.vectorDimensions ?? 128;
    this.vectors = new VectorIndex({ dimensions: this.vectorDimensions });
    this.hnsw = options.hnsw === false
      ? null
      : new HnswLite({ dimensions: this.vectorDimensions, seed: options.hnswSeed });
    this.wal = new WriteAheadLog();
    this.snapshots = new SnapshotStore();
    this.suggestTrie = new SuggestTrie();
    this.spellVocabulary = new Map();
    this.queryLog = [];
    this.nowFn = options.nowFn ?? (() => Date.now());
  }
  index(doc, options = {}) {
    const id = this.segments.add(doc);
    const stored = this.segments.get(id);
    this.indexVector(stored);
    this.indexSuggest(stored);
    if (options.wal !== false) this.wal.appendIndex(serializeDoc(stored));
    return id;
  }
  indexMany(docs, options = {}) {
    const ids = [];
    for (const doc of docs) ids.push(this.index(doc, options));
    return ids;
  }
  update(doc, options = {}) {
    const existed = this.segments.has(doc.id);
    this.index(doc, { wal: false });
    if (options.wal !== false) {
      this.wal.appendUpdate(serializeDoc(this.segments.get(doc.id)));
    }
    return existed;
  }
  delete(id, options = {}) {
    const deleted = this.segments.delete(id);
    if (deleted) {
      this.vectors.remove(id);
      if (this.hnsw) this.hnsw.remove(id);
      if (options.wal !== false) this.wal.appendDelete(id);
    }
    return deleted;
  }
  deleteByQuery(query, options = {}) {
    const result = this.search(query, { size: Number.MAX_SAFE_INTEGER, ...options });
    let deleted = 0;
    for (const hit of result.hits) {
      if (this.delete(hit.id)) deleted++;
    }
    return deleted;
  }
  get(id) {
    const doc = this.segments.get(id);
    return doc ? serializeDoc(doc) : null;
  }
  has(id) {
    return this.segments.has(id);
  }
  count() {
    return this.segments.docCount();
  }
  refresh() {
    const flushed = this.segments.refresh();
    this.wal.appendRefresh();
    return flushed ? flushed.id : null;
  }
  merge() {
    const merged = this.segments.forceMerge();
    this.wal.appendMerge();
    this.rebuildSuggest();
    return merged ? merged.id : null;
  }
  indexVector(doc) {
    const terms = [];
    for (const value of Object.values(doc.fields)) {
      if (typeof value === 'string') terms.push(...this.analyzer.terms(value));
      else if (Array.isArray(value)) {
        for (const item of value) terms.push(...this.analyzer.terms(String(item)));
      }
    }
    const vector = hashEmbedding(terms, this.vectorDimensions, { ngrams: true });
    this.vectors.add(doc.id, vector);
    if (this.hnsw) this.hnsw.add(doc.id, vector);
  }
  indexSuggest(doc) {
    for (const [field, value] of Object.entries(doc.fields)) {
      const weight = field === 'title' || field === 'name' ? 3 : 1;
      const texts = Array.isArray(value) ? value : [value];
      for (const text of texts) {
        if (typeof text !== 'string') continue;
        for (const token of this.analyzer.analyze(text)) {
          if (token.type !== 'word') continue;
          this.suggestTrie.insert(token.normalized, weight);
          const current = this.spellVocabulary.get(token.normalized) ?? 0;
          this.spellVocabulary.set(token.normalized, current + 1);
        }
      }
    }
  }
  rebuildSuggest() {
    this.suggestTrie = new SuggestTrie();
    this.spellVocabulary = new Map();
    for (const doc of this.segments.liveDocs()) this.indexSuggest(doc);
  }
  rebuildVectors() {
    this.vectors = new VectorIndex({ dimensions: this.vectorDimensions });
    this.hnsw = this.hnsw
      ? new HnswLite({ dimensions: this.vectorDimensions })
      : null;
    for (const doc of this.segments.liveDocs()) this.indexVector(doc);
  }
  fieldsOf(doc) {
    if (this.defaultFields) return this.defaultFields;
    return Object.keys(doc.fields);
  }
  allFields() {
    const fields = new Set();
    for (const doc of this.segments.liveDocs()) {
      for (const field of Object.keys(doc.fields)) fields.add(field);
    }
    return [...fields];
  }
  termPostings(term, field) {
    const merged = new Map();
    for (const segment of this.segments.allSegments()) {
      for (const [docId, byField] of segment.termDocs(term, field)) {
        if (!this.segments.has(docId)) continue;
        const currentDoc = this.segments.get(docId);
        const segmentDoc = segment.get(docId);
        if (segmentDoc !== currentDoc && this.segments.buffer.has(docId)
          && segment !== this.segments.buffer) {
          continue;
        }
        if (!merged.has(docId)) merged.set(docId, new Map());
        for (const [f, entry] of byField) {
          const existing = merged.get(docId).get(f);
          if (!existing || entry.tf > existing.tf) {
            merged.get(docId).set(f, entry);
          }
        }
      }
    }
    return merged;
  }
  docFreq(term, field) {
    return this.termPostings(term, field).size;
  }
  scoreTermForDoc(term, doc, byField, boost, explain) {
    const docCount = this.count();
    const docFreq = this.docFreq(term, null);
    if (this.useBM25F) {
      const fields = [];
      for (const [field, entry] of byField) {
        fields.push({
          field,
          tf: entry.tf,
          docLength: this.fieldLength(doc.id, field),
          avgDocLength: this.segments.avgFieldLength(field),
        });
      }
      const result = this.scorer.scoreBM25F({ fields, docCount, docFreq, boost });
      if (explain) {
        explain.push(this.scorer.explainBM25F({
          term, fields, docCount, docFreq, boost,
        }));
      }
      return result.score;
    }
    let total = 0;
    for (const [field, entry] of byField) {
      const input = {
        term,
        tf: entry.tf,
        docLength: this.fieldLength(doc.id, field),
        avgDocLength: this.segments.avgFieldLength(field),
        docCount,
        docFreq,
        field,
        boost,
      };
      const result = this.scorer.scoreTerm(input);
      total += result.score;
      if (explain) explain.push(this.scorer.explainTerm(input));
    }
    return total;
  }
  fieldLength(docId, field) {
    const bufferLength = this.segments.buffer.fieldLength(docId, field);
    if (this.segments.buffer.has(docId)) return bufferLength;
    for (let i = this.segments.segments.length - 1; i >= 0; i--) {
      const segment = this.segments.segments[i];
      if (segment.has(docId)) return segment.fieldLength(docId, field);
    }
    return 0;
  }
  evaluate(node, explainMap = null) {
    switch (node.type) {
      case 'match_all': {
        const scores = new Map();
        for (const id of this.segments.liveDocIds()) scores.set(id, 1 * (node.boost ?? 1));
        return scores;
      }
      case 'term': return this.evaluateTerm(node, explainMap);
      case 'prefix': return this.evaluateExpansion(node, explainMap, (term) => term.startsWith(node.term));
      case 'wildcard': {
        const regex = wildcardToRegExp(node.pattern);
        return this.evaluateExpansion(node, explainMap, (term) => regex.test(term));
      }
      case 'fuzzy': return this.evaluateFuzzy(node, explainMap);
      case 'phrase': return this.evaluatePhrase(node, explainMap);
      case 'range': return this.evaluateRange(node);
      case 'exists': return this.evaluateExists(node);
      case 'not': {
        const inner = this.evaluate(node.clause, null);
        const scores = new Map();
        for (const id of this.segments.liveDocIds()) {
          if (!inner.has(id)) scores.set(id, 0);
        }
        return scores;
      }
      case 'must': return this.evaluate(node.clause, explainMap);
      case 'and': return this.evaluateAnd(node, explainMap);
      case 'or': return this.evaluateOr(node, explainMap);
      default: throw new Error(`unknown query node ${node.type}`);
    }
  }
  evaluateTerm(node, explainMap) {
    const analyzed = this.analyzer.analyzeTerm(node.term);
    const scores = new Map();
    if (!analyzed) return scores;
    const postings = this.termPostings(analyzed, node.field);
    for (const [docId, byField] of postings) {
      const doc = this.segments.get(docId);
      if (!doc) continue;
      const explain = explainMap ? [] : null;
      const score = this.scoreTermForDoc(analyzed, doc, byField, node.boost ?? 1, explain);
      scores.set(docId, score);
      if (explainMap) {
        const list = explainMap.get(docId) ?? [];
        list.push(...explain);
        explainMap.set(docId, list);
      }
    }
    if (node.expandSynonyms) {
      for (const synonym of this.analyzer.synonymsFor(node.term)) {
        const synScores = this.evaluateTerm(
          { ...node, term: synonym, boost: (node.boost ?? 1) * 0.6, expandSynonyms: false },
          explainMap,
        );
        for (const [docId, score] of synScores) {
          scores.set(docId, Math.max(scores.get(docId) ?? 0, score));
        }
      }
    }
    return scores;
  }
  evaluateExpansion(node, explainMap, predicate) {
    const scores = new Map();
    const vocabulary = this.segments.vocabulary();
    const expansions = vocabulary.filter(predicate).slice(0, node.maxExpansions ?? 50);
    for (const term of expansions) {
      const postings = this.termPostings(term, node.field);
      for (const [docId, byField] of postings) {
        const doc = this.segments.get(docId);
        if (!doc) continue;
        const explain = explainMap ? [] : null;
        const score = this.scoreTermForDoc(term, doc, byField, node.boost ?? 1, explain);
        scores.set(docId, (scores.get(docId) ?? 0) + score);
        if (explainMap && explain.length) {
          const list = explainMap.get(docId) ?? [];
          list.push(...explain.map((e) => ({ ...e, expansionOf: node.term ?? node.pattern })));
          explainMap.set(docId, list);
        }
      }
    }
    return scores;
  }
  evaluateFuzzy(node, explainMap) {
    const analyzed = this.analyzer.analyzeTerm(node.term) ?? node.term;
    const maxDistance = node.fuzziness ?? 1;
    const scores = new Map();
    for (const term of this.segments.vocabulary()) {
      if (Math.abs(term.length - analyzed.length) > maxDistance) continue;
      const distance = levenshtein(analyzed, term, maxDistance);
      if (distance > maxDistance) continue;
      const penalty = 1 / (1 + distance);
      const postings = this.termPostings(term, node.field);
      for (const [docId, byField] of postings) {
        const doc = this.segments.get(docId);
        if (!doc) continue;
        const explain = explainMap ? [] : null;
        const score = this.scoreTermForDoc(
          term, doc, byField, (node.boost ?? 1) * penalty, explain,
        );
        scores.set(docId, Math.max(scores.get(docId) ?? 0, score));
        if (explainMap && explain.length) {
          const list = explainMap.get(docId) ?? [];
          list.push(...explain.map((e) => ({ ...e, fuzzyDistance: distance, fuzzyOf: node.term })));
          explainMap.set(docId, list);
        }
      }
    }
    return scores;
  }
  evaluatePhrase(node, explainMap) {
    const terms = node.terms
      .map((term) => this.analyzer.analyzeTerm(term))
      .filter(Boolean);
    const scores = new Map();
    if (terms.length === 0) return scores;
    if (terms.length === 1) {
      return this.evaluateTerm(
        { type: 'term', term: terms[0], field: node.field, boost: node.boost },
        explainMap,
      );
    }
    const firstPostings = this.termPostings(terms[0], node.field);
    const otherPostings = terms.slice(1).map((term) => this.termPostings(term, node.field));
    const slop = node.slop ?? 0;
    let phraseDocFreq = 0;
    const occurrencesByDoc = new Map();
    for (const [docId, byField] of firstPostings) {
      let occurrences = 0;
      for (const [field, entry] of byField) {
        const positionSets = [new Set(entry.positions)];
        let fieldOk = true;
        for (const postings of otherPostings) {
          const otherEntry = postings.get(docId)?.get(field);
          if (!otherEntry) {
            fieldOk = false;
            break;
          }
          positionSets.push(new Set(otherEntry.positions));
        }
        if (!fieldOk) continue;
        for (const start of entry.positions) {
          let cursor = start;
          let matched = true;
          for (let i = 1; i < positionSets.length; i++) {
            let found = null;
            for (let delta = 1; delta <= 1 + slop; delta++) {
              if (positionSets[i].has(cursor + delta)) {
                found = cursor + delta;
                break;
              }
            }
            if (found === null) {
              matched = false;
              break;
            }
            cursor = found;
          }
          if (matched) occurrences++;
        }
      }
      if (occurrences > 0) {
        occurrencesByDoc.set(docId, occurrences);
        phraseDocFreq++;
      }
    }
    for (const [docId, occurrences] of occurrencesByDoc) {
      let termScore = 0;
      const explain = explainMap ? [] : null;
      for (const term of terms) {
        const postings = this.termPostings(term, node.field);
        const byField = postings.get(docId);
        const doc = this.segments.get(docId);
        if (byField && doc) {
          termScore += this.scoreTermForDoc(term, doc, byField, 1, explain);
        }
      }
      const phraseBonus = (1 + Math.log1p(occurrences)) * (node.boost ?? 1);
      const score = termScore * phraseBonus;
      scores.set(docId, score);
      if (explainMap) {
        const list = explainMap.get(docId) ?? [];
        list.push(...(explain ?? []), {
          term: terms.join(' '),
          phrase: true,
          occurrences,
          phraseDocFreq,
          slop,
          score,
        });
        explainMap.set(docId, list);
      }
    }
    return scores;
  }
  evaluateRange(node) {
    const scores = new Map();
    for (const doc of this.segments.liveDocs()) {
      const values = fieldValues(doc, node.field);
      for (const value of values) {
        if (rangeMatches(value, node)) {
          scores.set(doc.id, node.boost ?? 1);
          break;
        }
      }
    }
    return scores;
  }
  evaluateExists(node) {
    const scores = new Map();
    for (const doc of this.segments.liveDocs()) {
      const values = fieldValues(doc, node.field);
      const hasField = values.length > 0
        || (doc.fields && node.field in doc.fields);
      if (hasField) scores.set(doc.id, node.boost ?? 1);
    }
    return scores;
  }
  evaluateAnd(node, explainMap) {
    const mustClauses = [];
    const shouldClauses = [];
    const mustNotClauses = [];
    for (const clause of node.clauses) {
      if (clause.type === 'not') mustNotClauses.push(clause.clause);
      else if (clause.type === 'must') mustClauses.push(clause.clause);
      else mustClauses.push(clause);
    }
    void shouldClauses;
    let result = null;
    for (const clause of mustClauses) {
      const scores = this.evaluate(clause, explainMap);
      if (result === null) {
        result = new Map(scores);
      } else {
        for (const [docId, score] of result) {
          if (scores.has(docId)) result.set(docId, score + scores.get(docId));
          else result.delete(docId);
        }
      }
      if (result.size === 0) break;
    }
    if (result === null) {
      result = new Map(this.segments.liveDocIds().map((id) => [id, 0]));
    }
    for (const clause of mustNotClauses) {
      const excluded = this.evaluate(clause, null);
      for (const docId of excluded.keys()) result.delete(docId);
    }
    return result;
  }
  evaluateOr(node, explainMap) {
    const result = new Map();
    const mustClauses = node.clauses.filter((c) => c.type === 'must');
    const mustNotClauses = node.clauses.filter((c) => c.type === 'not');
    const shouldClauses = node.clauses.filter(
      (c) => c.type !== 'must' && c.type !== 'not',
    );
    const matchedMust = new Map();
    for (const clause of mustClauses) {
      const scores = this.evaluate(clause.clause, explainMap);
      for (const [docId, score] of scores) {
        result.set(docId, (result.get(docId) ?? 0) + score);
        matchedMust.set(docId, (matchedMust.get(docId) ?? 0) + 1);
      }
    }
    for (const clause of shouldClauses) {
      const scores = this.evaluate(clause, explainMap);
      for (const [docId, score] of scores) {
        result.set(docId, (result.get(docId) ?? 0) + score);
      }
    }
    if (mustClauses.length > 0) {
      for (const docId of [...result.keys()]) {
        if ((matchedMust.get(docId) ?? 0) < mustClauses.length) result.delete(docId);
      }
    }
    for (const clause of mustNotClauses) {
      const excluded = this.evaluate(clause.clause, null);
      for (const docId of excluded.keys()) result.delete(docId);
    }
    if (node.minimumShouldMatch && shouldClauses.length > 0) {
      const counts = new Map();
      for (const clause of shouldClauses) {
        for (const docId of this.evaluate(clause, null).keys()) {
          counts.set(docId, (counts.get(docId) ?? 0) + 1);
        }
      }
      for (const docId of [...result.keys()]) {
        if ((counts.get(docId) ?? 0) < node.minimumShouldMatch) result.delete(docId);
      }
    }
    return result;
  }
  applyFilters(scores, filters) {
    if (!filters) return scores;
    const filterList = Array.isArray(filters) ? filters : [filters];
    let result = scores;
    for (const filter of filterList) {
      const ast = typeof filter === 'string' ? parseQuery(filter) : filter;
      const filterScores = this.evaluate(ast, null);
      const next = new Map();
      for (const [docId, score] of result) {
        if (filterScores.has(docId)) next.set(docId, score);
      }
      result = next;
    }
    return result;
  }
  search(query, options = {}) {
    const started = this.nowFn();
    const ast = typeof query === 'string'
      ? parseQuery(query, {
        defaultOperator: options.defaultOperator ?? this.defaultOperator,
        defaultField: options.defaultField ?? null,
      })
      : (query ?? { type: 'match_all', boost: 1 });
    if (options.expandSynonyms) markSynonymExpansion(ast);
    const explainMap = options.explain ? new Map() : null;
    let scores = this.evaluate(ast, explainMap);
    scores = this.applyFilters(scores, options.filter);
    if (options.postFilter) scores = this.applyFilters(scores, options.postFilter);
    const now = options.now ?? this.nowFn();
    const hitsAll = [];
    for (const [docId, baseScore] of scores) {
      const doc = this.segments.get(docId);
      if (!doc) continue;
      const flat = { ...doc.stored, ...doc.numeric, boost: doc.boost, timestamp: doc.timestamp };
      const { score, applied } = applyRankingSignals(
        baseScore, flat, options.rankingSignals ?? {}, now,
      );
      hitsAll.push({ id: docId, score, baseScore, doc, signals: applied });
    }
    sortHits(hitsAll, options.sort);
    const total = hitsAll.length;
    const from = options.from ?? 0;
    const size = options.size ?? 10;
    const page = hitsAll.slice(from, from + size);
    const queryTerms = positiveTerms(ast).map((t) => t.term);
    const hits = page.map((hit) => {
      const out = {
        id: hit.id,
        score: hit.score,
        source: hit.doc.stored,
        fields: hit.doc.fields,
      };
      if (options.highlight) {
        out.highlight = highlightDoc(hit.doc, queryTerms, this.analyzer, {
          fields: options.highlightFields,
          maxLength: options.snippetLength,
        });
      }
      if (options.explain) {
        out.explanation = {
          baseScore: hit.baseScore,
          finalScore: hit.score,
          signals: hit.signals,
          terms: explainMap.get(hit.id) ?? [],
        };
      }
      return out;
    });
    const result = {
      total,
      hits,
      tookMs: Math.max(0, this.nowFn() - started),
      query: ast,
    };
    if (options.facets) {
      const facetDocs = hitsAll.map((hit) => hit.doc);
      result.facets = computeFacets(facetDocs, options.facets);
    }
    if (options.suggest) {
      result.suggestions = this.suggest(options.suggest, options.suggestSize ?? 5);
    }
    if (options.spellcheck && typeof query === 'string') {
      result.spellcheck = this.spellcheck(query);
    }
    this.queryLog.push({ query: String(query), total, at: now });
    if (this.queryLog.length > 200) this.queryLog.shift();
    return result;
  }
  explain(id, query, options = {}) {
    const result = this.search(query, {
      ...options, size: Number.MAX_SAFE_INTEGER, explain: true,
    });
    const hit = result.hits.find((h) => h.id === String(id));
    if (!hit) return { id: String(id), matched: false, score: 0, explanation: null };
    return { id: hit.id, matched: true, score: hit.score, explanation: hit.explanation };
  }
  suggest(prefix, limit = 10) {
    const words = String(prefix).toLowerCase().split(/\s+/);
    const last = words[words.length - 1] ?? '';
    const head = words.slice(0, -1).join(' ');
    return this.suggestTrie.suggest(last, limit).map((item) => ({
      text: head ? `${head} ${item.text}` : item.text,
      weight: item.weight,
      docCount: item.docCount,
    }));
  }
  autocomplete(prefix, limit = 10) {
    return this.suggest(prefix, limit);
  }
  spellcheck(text, options = {}) {
    const checker = new SpellChecker(
      [...this.spellVocabulary.entries()].map(([term, frequency]) => ({ term, frequency })),
    );
    return checker.correctPhrase(text, options);
  }
  didYouMean(text, options = {}) {
    const result = this.spellcheck(text, options);
    return result.changed ? result.corrected : null;
  }
  vectorSearch(textOrTerms, options = {}) {
    const terms = Array.isArray(textOrTerms)
      ? textOrTerms
      : this.analyzer.terms(String(textOrTerms));
    const queryVector = hashEmbedding(terms, this.vectorDimensions, { ngrams: true });
    const useHnsw = options.useHnsw !== false && this.hnsw && this.hnsw.size > 0;
    const raw = useHnsw
      ? this.hnsw.search(queryVector, { limit: options.size ?? 10, ef: options.ef })
      : this.vectors.search(queryVector, { limit: options.size ?? 10 });
    return {
      total: raw.length,
      hits: raw.map((hit) => ({
        id: hit.id,
        score: hit.score,
        source: this.segments.get(hit.id)?.stored ?? null,
      })),
      method: useHnsw ? 'hnsw-lite' : 'brute-force-cosine',
    };
  }
  hybridSearch(query, options = {}) {
    const size = options.size ?? 10;
    const textResult = this.search(query, { ...options, size: size * 3 });
    const vectorResult = this.vectorSearch(String(query), { size: size * 3 });
    const fused = reciprocalRankFusion(
      [textResult.hits, vectorResult.hits],
      options.rrfK ?? 60,
    );
    const textScores = new Map(textResult.hits.map((h) => [h.id, h.score]));
    const vectorScores = new Map(vectorResult.hits.map((h) => [h.id, h.score]));
    return {
      total: fused.length,
      hits: fused.slice(0, size).map((item) => ({
        id: item.id,
        score: item.score,
        textScore: textScores.get(item.id) ?? null,
        vectorScore: vectorScores.get(item.id) ?? null,
        ranks: item.ranks,
        source: this.segments.get(item.id)?.stored ?? null,
      })),
    };
  }
  moreLikeThis(id, options = {}) {
    const doc = this.segments.get(id);
    if (!doc) return { total: 0, hits: [] };
    const raw = this.vectors.similar(id, { limit: options.size ?? 10 });
    return {
      total: raw.length,
      hits: raw.map((hit) => ({
        id: hit.id,
        score: hit.score,
        source: this.segments.get(hit.id)?.stored ?? null,
      })),
    };
  }
  snapshot(name) {
    const state = this.serializeState();
    const saved = this.snapshots.save(state, name);
    return { ...saved, snapshot: makeSnapshot(state) };
  }
  serializeState() {
    return {
      docs: this.segments.liveDocs().map((doc) => serializeDoc(doc)),
      segments: this.segments.toJSON(),
      analyzer: this.analyzer.toJSON(),
      walSequence: this.wal.sequence,
      fieldBoosts: this.scorer.fieldBoosts,
    };
  }
  restore(snapshotOrState) {
    const state = snapshotOrState?.body
      ? parseSnapshot(snapshotOrState)
      : snapshotOrState;
    const fresh = new SearchEngine({
      analyzer: Analyzer.fromJSON(state.analyzer),
      fieldBoosts: state.fieldBoosts,
      vectorDimensions: this.vectorDimensions,
    });
    for (const doc of state.docs ?? []) fresh.index(doc, { wal: false });
    this.analyzer = fresh.analyzer;
    this.segments = fresh.segments;
    this.vectors = fresh.vectors;
    this.hnsw = fresh.hnsw;
    this.suggestTrie = fresh.suggestTrie;
    this.spellVocabulary = fresh.spellVocabulary;
    return this.count();
  }
  restoreFromStore(name) {
    const state = this.snapshots.load(name);
    if (!state) return null;
    return this.restore(state);
  }
  replayWal(wal) {
    const log = wal ?? this.wal;
    return log.replay({
      index: (payload) => this.index(payload.doc, { wal: false }),
      update: (payload) => this.update(payload.doc, { wal: false }),
      delete: (payload) => this.delete(payload.id, { wal: false }),
      refresh: () => this.segments.refresh(),
      merge: () => this.segments.forceMerge(),
    });
  }
  stats() {
    return {
      docCount: this.count(),
      segments: this.segments.stats(),
      vectors: this.vectors.size,
      hnsw: this.hnsw ? this.hnsw.stats() : null,
      suggestTerms: this.suggestTrie.size,
      wal: this.wal.stats(),
      snapshots: this.snapshots.list(),
      queriesLogged: this.queryLog.length,
    };
  }
  clear() {
    const fresh = new SearchEngine({
      analyzer: this.analyzer,
      vectorDimensions: this.vectorDimensions,
      fieldBoosts: this.scorer.fieldBoosts,
    });
    this.segments = fresh.segments;
    this.vectors = fresh.vectors;
    this.hnsw = fresh.hnsw;
    this.wal = fresh.wal;
    this.suggestTrie = fresh.suggestTrie;
    this.spellVocabulary = fresh.spellVocabulary;
    this.queryLog = [];
  }
}
function rangeMatches(value, node) {
  if (value === null || value === undefined) return false;
  const numericValue = Number(value);
  const lower = node.lower;
  const upper = node.upper;
  const useNumeric = Number.isFinite(numericValue)
    && (lower === null || typeof lower === 'number')
    && (upper === null || typeof upper === 'number');
  const cmpValue = useNumeric ? numericValue : String(value);
  if (lower !== null) {
    const cmpLower = useNumeric ? lower : String(lower);
    if (node.includeLower ? cmpValue < cmpLower : cmpValue <= cmpLower) return false;
  }
  if (upper !== null) {
    const cmpUpper = useNumeric ? upper : String(upper);
    if (node.includeUpper ? cmpValue > cmpUpper : cmpValue >= cmpUpper) return false;
  }
  return true;
}
function markSynonymExpansion(node) {
  if (!node) return;
  if (node.type === 'term') node.expandSynonyms = true;
  if (node.clauses) for (const clause of node.clauses) markSynonymExpansion(clause);
  if (node.clause) markSynonymExpansion(node.clause);
}
function sortHits(hits, sort) {
  if (!sort || sort === 'relevance' || sort === '_score') {
    hits.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    return;
  }
  const specs = Array.isArray(sort) ? sort : [sort];
  hits.sort((a, b) => {
    for (const spec of specs) {
      const field = typeof spec === 'string' ? spec : spec.field;
      const order = typeof spec === 'string' ? 'asc' : (spec.order ?? 'asc');
      if (field === '_score' || field === 'relevance') {
        const diff = b.score - a.score;
        if (diff !== 0) return order === 'asc' ? -diff : diff;
        continue;
      }
      const valueA = fieldValues(a.doc, field)[0];
      const valueB = fieldValues(b.doc, field)[0];
      if (valueA === undefined && valueB === undefined) continue;
      if (valueA === undefined) return 1;
      if (valueB === undefined) return -1;
      let diff;
      if (typeof valueA === 'number' && typeof valueB === 'number') diff = valueA - valueB;
      else diff = String(valueA).localeCompare(String(valueB));
      if (diff !== 0) return order === 'desc' ? -diff : diff;
    }
    return b.score - a.score || a.id.localeCompare(b.id);
  });
}
export function createSearchEngine(options) {
  return new SearchEngine(options);
}
