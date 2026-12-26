import { Tokenizer } from './tokenizer.js';
import { InvertedIndex, normalizeFieldConfig } from './inverted-index.js';
import { BM25Scorer, coordinationFactor, freshnessBoost, normalizeScores } from './bm25.js';
import { QueryParser, NodeType, collectPositiveTerms, simplifyAst } from './query-parser.js';
import { findFuzzyMatches, expandPrefix, expandWildcard, TrigramIndex } from './fuzzy.js';
import { computeFacets, applyFilters, matchesFilters, getFieldValue } from './facets.js';
import { SnippetGenerator } from './snippets.js';
import { SegmentManager } from './segments.js';
import { SuggestEngine } from './suggest.js';
export class SearchEngine {
  constructor(options = {}) {
    this.fields = normalizeFieldConfig(options.fields);
    this.tokenizer = options.tokenizer ?? new Tokenizer(options.tokenizerOptions);
    this.scorer = new BM25Scorer({
      ...(options.bm25 ?? {}),
      fieldBoosts: Object.fromEntries(
        Object.entries(this.fields).map(([name, cfg]) => [name, cfg.boost]),
      ),
    });
    this.parser = new QueryParser({
      tokenizer: this.tokenizer,
      defaultOperator: options.defaultOperator ?? 'OR',
    });
    this.segments = new SegmentManager({
      ...options,
      tokenizer: this.tokenizer,
      fields: this.fields,
    });
    this.suggester = new SuggestEngine({ tokenizer: this.tokenizer });
    this.snippets = new SnippetGenerator({ tokenizer: this.tokenizer });
    this.trigramIndex = new TrigramIndex();
    this.cachedIndex = null;
    this.cachedVersion = -1;
    this.queryCount = 0;
    this.options = options;
  }
  get size() {
    return this.segments.size;
  }
  add(doc) {
    this.segments.addDocument(doc);
    this.suggester.addDocument(doc, Object.keys(this.fields));
    this.cachedIndex = null;
    return this;
  }
  addAll(docs) {
    for (const doc of docs) this.add(doc);
    return this;
  }
  addDocuments(docs) {
    return this.addAll(docs);
  }
  remove(id) {
    const removed = this.segments.deleteDocument(id);
    if (removed) this.cachedIndex = null;
    return removed;
  }
  delete(id) {
    return this.remove(id);
  }
  update(doc) {
    return this.add(doc);
  }
  has(id) {
    return this.segments.has(id);
  }
  get(id) {
    return this.segments.getDocument(id);
  }
  clear() {
    this.segments.clear();
    this.suggester = new SuggestEngine({ tokenizer: this.tokenizer });
    this.trigramIndex.clear();
    this.cachedIndex = null;
    return this;
  }
  index() {
    if (this.cachedIndex && this.cachedVersion === this.segments.globalVersion) {
      return this.cachedIndex;
    }
    this.cachedIndex = this.segments.buildMergedIndex();
    this.cachedVersion = this.segments.globalVersion;
    this.trigramIndex.clear();
    this.trigramIndex.addAll(this.cachedIndex.vocabulary());
    return this.cachedIndex;
  }
  vocabulary() {
    return this.index().vocabulary();
  }
  merge() {
    const merged = this.segments.mergeAll();
    this.cachedIndex = null;
    return merged.stats();
  }
  compact() {
    const result = this.segments.compact();
    this.cachedIndex = null;
    return result;
  }
  stats() {
    const index = this.index();
    return {
      documents: this.size,
      vocabulary: index.vocabularySize,
      totalTokens: index.totalTokens,
      avgDocLength: index.avgDocLength(),
      segments: this.segments.stats(),
      queries: this.queryCount,
      fields: this.fields,
    };
  }
  suggest(prefix, limit = 10) {
    this.index();
    if (this.suggester.trie.size === 0) {
      this.suggester.addTerms(this.cachedIndex.frequencies());
    }
    return this.suggester.suggest(prefix, limit);
  }
  didYouMean(query) {
    const index = this.index();
    const fresh = new SuggestEngine({ tokenizer: this.tokenizer });
    fresh.addTerms(index.frequencies());
    const stemmedWords = String(query ?? '').split(/\s+/).map((word) => {
      return this.tokenizer.processTerm(word) ?? word;
    });
    const suggestion = fresh.didYouMean(stemmedWords.join(' '));
    return suggestion;
  }
  scoreTerm(index, term, docId, field = null, boost = 1) {
    const entry = index.postingEntry(term, docId);
    if (!entry) return { score: 0, explanation: null };
    const docFreq = index.docFreq(term);
    const totalDocs = index.size;
    let score = 0;
    const fieldScores = [];
    const fieldsToScore = field ? [field] : Object.keys(entry.fields);
    for (const currentField of fieldsToScore) {
      const fieldTf = entry.fields[currentField] ?? 0;
      if (!fieldTf) continue;
      const fieldBoost = this.fields[currentField]?.boost ?? 1;
      const part = this.scorer.score({
        tf: fieldTf,
        docFreq,
        totalDocs,
        docLength: index.fieldLength(docId, currentField),
        avgDocLength: index.avgFieldLength(currentField),
        boost: fieldBoost * boost,
      });
      score += part;
      fieldScores.push({
        term, field: currentField, tf: fieldTf, docFreq,
        idf: this.scorer.idf(docFreq, totalDocs), score: part,
      });
    }
    return { score, explanation: fieldScores };
  }
  expandTermNode(index, node) {
    if (node.prefix) {
      return expandPrefix(node.term, index.vocabulary(), {
        limit: 50, frequencies: index.frequencies(),
      }).map((entry) => ({ term: entry.term, weight: entry.exact ? 1 : 0.8 }));
    }
    if (node.wildcard) {
      return expandWildcard(`*${node.term}`, index.vocabulary(), { limit: 50 })
        .map((entry) => ({ term: entry.term, weight: 0.8 }));
    }
    if (node.fuzzy !== null && node.fuzzy !== undefined) {
      const matches = findFuzzyMatches(node.term, index.vocabulary(), {
        maxDistance: node.fuzzy,
        limit: 20,
        frequencies: index.frequencies(),
        trigramIndex: this.trigramIndex,
      });
      if (matches.length) {
        return matches.map((match) => ({
          term: match.term,
          weight: 1 / (1 + match.distance * 0.5),
        }));
      }
      return [];
    }
    return [{ term: node.term, weight: 1 }];
  }
  evaluateTerm(index, node) {
    const results = new Map();
    const expansions = this.expandTermNode(index, node);
    for (const expansion of expansions) {
      const docIds = index.documentsWithTerm(expansion.term, node.field);
      for (const docId of docIds) {
        const { score, explanation } = this.scoreTerm(
          index, expansion.term, docId, node.field,
          (node.boost ?? 1) * expansion.weight,
        );
        if (score <= 0) continue;
        const existing = results.get(docId) ?? {
          score: 0, matchedTerms: new Set(), explanation: [],
        };
        existing.score += score;
        existing.matchedTerms.add(expansion.term);
        existing.explanation.push(...explanation);
        results.set(docId, existing);
      }
    }
    return results;
  }
  evaluatePhrase(index, node) {
    const results = new Map();
    if (!node.terms.length) return results;
    let candidateIds = new Set(index.documentsWithTerm(node.terms[0], node.field));
    for (const term of node.terms.slice(1)) {
      const ids = new Set(index.documentsWithTerm(term, node.field));
      candidateIds = new Set([...candidateIds].filter((id) => ids.has(id)));
    }
    for (const docId of candidateIds) {
      const occurrences = index.phraseOccurrences(
        node.terms, docId, node.field, node.slop ?? 0,
      );
      if (!occurrences) continue;
      let termScoreTotal = 0;
      const explanation = [];
      for (const term of node.terms) {
        const { score, explanation: parts } = this.scoreTerm(
          index, term, docId, node.field, node.boost ?? 1,
        );
        termScoreTotal += score;
        explanation.push(...parts);
      }
      const exactness = 1 / (1 + (node.slop ?? 0));
      const score = termScoreTotal * (1 + 0.8 * exactness)
        * (1 + Math.log1p(occurrences) * 0.2);
      results.set(docId, {
        score,
        matchedTerms: new Set(node.terms),
        explanation,
        phraseOccurrences: occurrences,
      });
    }
    return results;
  }
  evaluate(index, node) {
    switch (node.type) {
      case NodeType.ALL: {
        const results = new Map();
        for (const id of index.documentIds()) {
          results.set(id, { score: 0.001, matchedTerms: new Set(), explanation: [] });
        }
        return results;
      }
      case NodeType.NONE:
        return new Map();
      case NodeType.TERM:
        return this.evaluateTerm(index, node);
      case NodeType.PHRASE:
        return this.evaluatePhrase(index, node);
      case NodeType.NOT:
      case NodeType.MUST_NOT: {
        const child = this.evaluate(index, node.children[0]);
        const results = new Map();
        for (const id of index.documentIds()) {
          if (!child.has(id)) {
            results.set(id, { score: 0, matchedTerms: new Set(), explanation: [] });
          }
        }
        return results;
      }
      case NodeType.MUST:
        return this.evaluate(index, node.children[0]);
      case NodeType.AND: {
        const childResults = node.children.map((child) => this.evaluate(index, child));
        if (!childResults.length) return new Map();
        const positive = [];
        const negativeSets = [];
        node.children.forEach((child, i) => {
          if (child.type === NodeType.NOT || child.type === NodeType.MUST_NOT) {
            const excluded = this.evaluate(index, child.children[0]);
            negativeSets.push(new Set(excluded.keys()));
          } else {
            positive.push(childResults[i]);
          }
        });
        if (!positive.length) return childResults[0];
        let ids = new Set(positive[0].keys());
        for (const result of positive.slice(1)) {
          ids = new Set([...ids].filter((id) => result.has(id)));
        }
        for (const negative of negativeSets) {
          ids = new Set([...ids].filter((id) => !negative.has(id)));
        }
        const results = new Map();
        for (const id of ids) {
          const merged = { score: 0, matchedTerms: new Set(), explanation: [] };
          for (const result of positive) {
            const entry = result.get(id);
            merged.score += entry.score;
            for (const term of entry.matchedTerms) merged.matchedTerms.add(term);
            merged.explanation.push(...entry.explanation);
          }
          results.set(id, merged);
        }
        return results;
      }
      case NodeType.OR: {
        const mustChildren = node.children.filter((c) => c.type === NodeType.MUST);
        const mustNotChildren = node.children.filter(
          (c) => c.type === NodeType.MUST_NOT || c.type === NodeType.NOT,
        );
        const optionalChildren = node.children.filter(
          (c) => c.type !== NodeType.MUST && c.type !== NodeType.MUST_NOT
            && c.type !== NodeType.NOT,
        );
        const results = new Map();
        const mergeInto = (childResult) => {
          for (const [id, entry] of childResult) {
            const existing = results.get(id) ?? {
              score: 0, matchedTerms: new Set(), explanation: [],
            };
            existing.score += entry.score;
            for (const term of entry.matchedTerms) existing.matchedTerms.add(term);
            existing.explanation.push(...entry.explanation);
            results.set(id, existing);
          }
        };
        for (const child of optionalChildren) mergeInto(this.evaluate(index, child));
        for (const child of mustChildren) mergeInto(this.evaluate(index, child));
        if (mustChildren.length) {
          let mustIds = null;
          for (const child of mustChildren) {
            const ids = new Set(this.evaluate(index, child.children[0]).keys());
            mustIds = mustIds === null ? ids : new Set([...mustIds].filter((id) => ids.has(id)));
          }
          for (const id of [...results.keys()]) {
            if (!mustIds.has(id)) results.delete(id);
          }
        }
        for (const child of mustNotChildren) {
          const excluded = this.evaluate(index, child.children[0]);
          for (const id of excluded.keys()) results.delete(id);
        }
        if (!optionalChildren.length && !mustChildren.length && mustNotChildren.length) {
          for (const id of index.documentIds()) {
            let excluded = false;
            for (const child of mustNotChildren) {
              if (this.evaluate(index, child.children[0]).has(id)) excluded = true;
            }
            if (!excluded) {
              results.set(id, { score: 0.001, matchedTerms: new Set(), explanation: [] });
            }
          }
        }
        return results;
      }
      default:
        return new Map();
    }
  }
  sortHits(hits, sort) {
    const sorted = [...hits];
    if (!sort || sort === 'relevance' || sort === '_score') {
      sorted.sort((a, b) => b.score - a.score || String(a.id).localeCompare(String(b.id)));
      return sorted;
    }
    const spec = typeof sort === 'string'
      ? { field: sort.replace(/^-/, ''), order: sort.startsWith('-') ? 'desc' : 'asc' }
      : sort;
    const direction = spec.order === 'desc' ? -1 : 1;
    sorted.sort((a, b) => {
      const valueA = getFieldValue(a.doc, spec.field);
      const valueB = getFieldValue(b.doc, spec.field);
      if (valueA === valueB) return b.score - a.score;
      if (valueA === undefined || valueA === null) return 1;
      if (valueB === undefined || valueB === null) return -1;
      const numA = Number(valueA);
      const numB = Number(valueB);
      if (Number.isFinite(numA) && Number.isFinite(numB)
        && typeof valueA !== 'string') {
        return (numA - numB) * direction;
      }
      const dateA = Date.parse(valueA);
      const dateB = Date.parse(valueB);
      if (Number.isFinite(dateA) && Number.isFinite(dateB)
        && /\d{4}/.test(String(valueA))) {
        return (dateA - dateB) * direction;
      }
      return String(valueA).localeCompare(String(valueB)) * direction;
    });
    return sorted;
  }
  search(query, options = {}) {
    const started = performance.now();
    this.queryCount++;
    const index = this.index();
    const ast = typeof query === 'string' || query === undefined || query === null
      ? simplifyAst(this.parser.parse(query ?? ''))
      : query;
    let evaluated = this.evaluate(index, ast);
    if (options.fuzzy && evaluated.size === 0 && typeof query === 'string') {
      const terms = this.tokenizer.terms(query);
      const fuzzyAst = {
        type: NodeType.OR,
        children: terms.map((term) => ({
          type: NodeType.TERM, term, field: null, boost: 1,
          fuzzy: typeof options.fuzzy === 'number' ? options.fuzzy : 2,
          prefix: false, wildcard: false,
        })),
      };
      evaluated = this.evaluate(index, fuzzyAst);
    }
    const positiveTerms = collectPositiveTerms(ast);
    const totalPositive = Math.max(1, new Set(positiveTerms.map((t) => t.term)).size);
    let hits = [];
    for (const [docId, entry] of evaluated) {
      const doc = index.getDocument(docId);
      if (!doc) continue;
      let score = entry.score;
      if (options.coordination !== false && ast.type === NodeType.OR) {
        score *= coordinationFactor(entry.matchedTerms.size, totalPositive);
      }
      if (options.freshness && doc.date) score *= freshnessBoost(doc.date);
      if (options.boostFn) score *= options.boostFn(doc) || 1;
      hits.push({
        id: doc.id,
        score,
        doc,
        matchedTerms: [...entry.matchedTerms],
        explanation: options.explain ? entry.explanation : undefined,
      });
    }
    const totalBeforeFilters = hits.length;
    if (options.filters) {
      hits = hits.filter((hit) => matchesFilters(hit.doc, options.filters));
    }
    if (options.filterFn) hits = hits.filter((hit) => options.filterFn(hit.doc));
    if (options.minScore) hits = hits.filter((hit) => hit.score >= options.minScore);
    const matchedDocs = hits.map((hit) => hit.doc);
    const facets = options.facets ? computeFacets(matchedDocs, options.facets) : undefined;
    hits = this.sortHits(hits, options.sort);
    const total = hits.length;
    const offset = options.offset ?? (options.page
      ? (options.page - 1) * (options.limit ?? 10) : 0);
    const limit = options.limit ?? 10;
    let page = hits.slice(offset, offset + limit);
    if (options.normalizeScores) page = normalizeScores(page);
    const queryTerms = [...new Set([
      ...positiveTerms.map((t) => t.term),
      ...page.flatMap((hit) => hit.matchedTerms),
    ])];
    if (options.highlight !== false) {
      page = page.map((hit) => {
        const snippet = this.snippets.forDocument(hit.doc, queryTerms);
        return {
          ...hit,
          snippet: snippet.text,
          highlightedSnippet: snippet.highlighted,
          highlights: snippet.highlights,
          snippetField: snippet.field,
        };
      });
    }
    if (options.fields) {
      page = page.map((hit) => {
        const projected = { id: hit.doc.id };
        for (const field of options.fields) projected[field] = hit.doc[field];
        return { ...hit, doc: projected };
      });
    }
    const tookMs = performance.now() - started;
    const result = {
      total,
      totalBeforeFilters,
      hits: page,
      offset,
      limit,
      page: Math.floor(offset / Math.max(1, limit)) + 1,
      totalPages: Math.ceil(total / Math.max(1, limit)),
      tookMs,
      query: typeof query === 'string' ? query : null,
      ast: options.explain ? ast : undefined,
      facets,
    };
    if (options.suggest !== false && total === 0 && typeof query === 'string' && query.trim()) {
      result.didYouMean = this.didYouMean(query);
      result.suggestions = this.suggest(query, 5);
    }
    if (options.recordQuery && typeof query === 'string') {
      this.suggester.recordQuery(query);
    }
    return result;
  }
  count(query, options = {}) {
    return this.search(query, { ...options, limit: 0, highlight: false }).total;
  }
  explain(query, docId) {
    const result = this.search(query, { limit: 10000, explain: true, highlight: false });
    const hit = result.hits.find((h) => String(h.id) === String(docId));
    if (!hit) return { id: docId, found: false, score: 0, explanation: [] };
    return { id: hit.id, found: true, score: hit.score, explanation: hit.explanation };
  }
  moreLikeThis(docId, options = {}) {
    const index = this.index();
    const doc = index.getDocument(String(docId));
    if (!doc) return { total: 0, hits: [] };
    const terms = index.termsForDocument(String(docId))
      .map((term) => ({
        term,
        weight: this.scorer.idf(index.docFreq(term), index.size)
          * (index.postingEntry(term, String(docId))?.tf ?? 0),
      }))
      .sort((a, b) => b.weight - a.weight)
      .slice(0, options.terms ?? 10);
    const query = terms.map((entry) => entry.term).join(' ');
    const result = this.search(query, { ...options, limit: (options.limit ?? 10) + 1 });
    result.hits = result.hits.filter((hit) => String(hit.id) !== String(docId))
      .slice(0, options.limit ?? 10);
    result.total = Math.max(0, result.total - 1);
    result.basedOnTerms = terms;
    return result;
  }
  serialize() {
    return {
      fields: this.fields,
      documents: this.segments.liveDocuments(),
    };
  }
  static deserialize(data, options = {}) {
    const engine = new SearchEngine({ ...options, fields: data.fields });
    engine.addAll(data.documents ?? []);
    return engine;
  }
}
export function createSearchEngine(options = {}) {
  return new SearchEngine(options);
}
export { InvertedIndex };
