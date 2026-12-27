export {
  Analyzer, createAnalyzer, tokenizeRaw, foldDiacritics, normalizeText,
  stemLite, stemPolish, stemEnglish, charNgrams, wordNgrams, edgeNgrams,
  STOPWORDS_PL, STOPWORDS_EN, DEFAULT_SYNONYMS,
} from './analyzer.mjs';
export {
  Segment, SegmentManager, normalizeDoc, serializeDoc, nextSegmentId,
} from './segment.mjs';
export {
  QueryParser, QueryParseError, parseQuery, lexQuery, collectTerms,
  positiveTerms, queryToString, wildcardToRegExp, termQuery, phraseQuery,
  boolQuery, rangeQuery,
} from './query.mjs';
export {
  BM25Scorer, idf, classicIdf, tfNorm, bm25Score, recencyBoost, decayScore,
  popularityBoost, geoDistanceBoost, haversineKm, combineScores,
  normalizeScores, reciprocalRankFusion, phraseScore, proximityScore,
  coordinationFactor, ScoreExplanation, explainSum, applyRankingSignals,
} from './scoring.mjs';
export {
  fieldValues, termsFacet, rangeFacet, histogramFacet, dateHistogramFacet,
  statsFacet, cardinalityFacet, HyperLogLog, computeFacets, escapeHtml,
  highlightText, makeSnippet, highlightDoc, SuggestTrie, levenshtein,
  damerauLevenshtein, jaroWinkler, SpellChecker, BKTree,
} from './facets.mjs';
export {
  fnv1a, hashEmbedding, normalizeVector, cosineSimilarity, dotProduct,
  euclideanDistance, TfidfVectorizer, VectorIndex, HnswLite, kMeans,
} from './vector.mjs';
export {
  crc32, checksumHex, WriteAheadLog, makeSnapshot, verifySnapshot,
  parseSnapshot, serializeSnapshot, deserializeSnapshot, SnapshotStore,
  diffSnapshots, compactWal,
} from './persistence.mjs';
export { SearchEngine, createSearchEngine } from './engine.mjs';
