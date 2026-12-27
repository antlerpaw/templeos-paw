import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Analyzer, SearchEngine, parseQuery, queryToString, stemLite, foldDiacritics,
  charNgrams, wordNgrams, BM25Scorer, idf, SuggestTrie, SpellChecker,
  levenshtein, damerauLevenshtein, VectorIndex, HnswLite, hashEmbedding,
  cosineSimilarity, TfidfVectorizer, WriteAheadLog, makeSnapshot,
  parseSnapshot, verifySnapshot, HyperLogLog, BKTree, reciprocalRankFusion,
  highlightText, makeSnippet, computeFacets,
} from '../src/db15/index.mjs';

function sampleEngine() {
  const engine = new SearchEngine({ nowFn: () => 1700000000000 });
  engine.indexMany([
    { id: '1', title: 'Szybki kot', body: 'Kot śpi na dachu domu. Kot jest szybki.', category: 'zwierzęta', tags: ['kot', 'dom'], price: 10, popularity: 100, timestamp: 1700000000000 },
    { id: '2', title: 'Wolny pies', body: 'Pies biega po parku i goni kota.', category: 'zwierzęta', tags: ['pies', 'park'], price: 20, popularity: 10, timestamp: 1600000000000 },
    { id: '3', title: 'Książka o kotach', body: 'Dobra książka o szybkich kotach i psach.', category: 'książki', tags: ['kot', 'książka'], price: 50, popularity: 50, timestamp: 1650000000000 },
    { id: '4', title: 'Fast car guide', body: 'A fast car is a quick vehicle for racing.', category: 'moto', tags: ['car'], price: 100, popularity: 5, timestamp: 1700000000000 },
    { id: '5', title: 'Sata andagi', body: 'Słodkie pączki z Okinawy, ulubione jedzenie.', category: 'jedzenie', tags: ['słodkie'], price: 5, popularity: 999, timestamp: 1700000000000 },
  ]);
  return engine;
}

test('analyzer: tokenize, lowercase, stopwords PL/EN', () => {
  const analyzer = new Analyzer();
  const tokens = analyzer.analyze('Kot i Pies oraz the Cat');
  const terms = tokens.map((t) => t.term);
  assert.ok(!terms.includes('i'));
  assert.ok(!terms.includes('the'));
  assert.ok(terms.length >= 3);
  assert.equal(tokens[0].original, 'Kot');
  assert.equal(tokens[0].start, 0);
});

test('analyzer: stemming lite PL/EN and folding', () => {
  assert.equal(foldDiacritics('zażółć gęślą'), 'zazolc gesla');
  assert.ok(stemLite('running', 'en').startsWith('run'));
  assert.ok(stemLite('książki', 'pl').length < 'książki'.length);
  const analyzer = new Analyzer({ foldDiacritics: true });
  assert.ok(analyzer.terms('Żaba').includes('zab') || analyzer.terms('Żaba')[0].startsWith('zab'));
});

test('analyzer: ngrams and synonyms', () => {
  assert.ok(charNgrams('kot', 2, 2).includes('ko'));
  assert.deepEqual(wordNgrams(['a', 'b', 'c'], 2, 2), ['a b', 'b c']);
  const analyzer = new Analyzer();
  const tokens = analyzer.analyze('kot', { expandSynonyms: true });
  assert.ok(tokens.some((t) => t.type === 'synonym'));
  assert.ok(analyzer.synonymsFor('kot').length > 0);
  const edge = analyzer.analyze('kotek', { edgeNgrams: [1, 3] });
  assert.ok(edge.some((t) => t.type === 'edge-ngram' && t.term === 'ko'));
});

test('query parser: boolean, field, phrase, fuzzy, prefix, range, boost', () => {
  const ast = parseQuery('title:kot AND (pies OR "szybki kot"~2) NOT mysz');
  assert.equal(ast.type, 'and');
  const fuzzy = parseQuery('kot~1');
  assert.equal(fuzzy.type, 'fuzzy');
  assert.equal(fuzzy.fuzziness, 1);
  const prefix = parseQuery('kot*');
  assert.equal(prefix.type, 'prefix');
  const range = parseQuery('price:[10 TO 50]');
  assert.equal(range.type, 'range');
  assert.equal(range.lower, 10);
  assert.equal(range.upper, 50);
  const cmp = parseQuery('price:>=20');
  assert.equal(cmp.lower, 20);
  assert.equal(cmp.includeLower, true);
  const boosted = parseQuery('kot^2.5');
  assert.equal(boosted.boost, 2.5);
  assert.ok(queryToString(parseQuery('kot AND pies')).includes('AND'));
  assert.throws(() => parseQuery('"unterminated'));
});

test('search: term, field boost, boolean, not', () => {
  const engine = sampleEngine();
  const result = engine.search('kot');
  assert.ok(result.total >= 2);
  assert.ok(result.hits[0].score > 0);
  const fieldResult = engine.search('title:książka');
  assert.equal(fieldResult.total, 1);
  assert.equal(fieldResult.hits[0].id, '3');
  const andResult = engine.search('kot AND szybki');
  assert.ok(andResult.hits.every((h) => ['1', '3'].includes(h.id)));
  const notResult = engine.search('kot NOT książka', { defaultOperator: 'AND' });
  assert.ok(!notResult.hits.some((h) => h.id === '3'));
});

test('search: phrase, prefix, wildcard, fuzzy', () => {
  const engine = sampleEngine();
  const phrase = engine.search('"szybki kot"');
  assert.ok(phrase.hits.some((h) => h.id === '1'));
  const prefix = engine.search('książ*');
  assert.ok(prefix.total >= 1);
  const wildcard = engine.search('k?t');
  assert.ok(wildcard.total >= 1);
  const fuzzy = engine.search('kott~1');
  assert.ok(fuzzy.total >= 1);
});

test('search: range, exists, filter, pagination, sort', () => {
  const engine = sampleEngine();
  assert.equal(engine.search('price:[10 TO 50]').total, 3);
  assert.equal(engine.search('price:>50').total, 1);
  assert.ok(engine.search('category:*').total >= 5);
  const filtered = engine.search('kot', { filter: 'price:[0 TO 20]' });
  assert.ok(filtered.hits.every((h) => h.source.price <= 20));
  const page = engine.search('*:*', { from: 1, size: 2, sort: [{ field: 'price', order: 'asc' }] });
  assert.equal(page.total, 5);
  assert.equal(page.hits.length, 2);
  assert.equal(page.hits[0].source.price, 10);
});

test('facets and aggregations', () => {
  const engine = sampleEngine();
  const result = engine.search('*:*', {
    facets: {
      cat: { type: 'terms', field: 'category' },
      priceRanges: { type: 'range', field: 'price', ranges: [{ to: 20 }, { from: 20, to: 100 }, { from: 100 }] },
      priceHist: { type: 'histogram', field: 'price', interval: 50 },
      priceStats: { type: 'stats', field: 'price' },
      cats: { type: 'cardinality', field: 'category' },
    },
  });
  assert.equal(result.facets.cat.buckets[0].key, 'zwierzęta');
  assert.equal(result.facets.cat.buckets[0].count, 2);
  assert.equal(result.facets.priceStats.max, 100);
  assert.equal(result.facets.cats.value, 4);
  assert.ok(result.facets.priceHist.buckets.length >= 2);
  const direct = computeFacets([{ keywords: { a: ['x'] }, stored: {} }], { a: { type: 'terms', field: 'a' } });
  assert.equal(direct.a.buckets[0].count, 1);
});

test('highlighting and snippets', () => {
  const engine = sampleEngine();
  const result = engine.search('kot', { highlight: true });
  assert.ok(result.hits.some((h) => JSON.stringify(h.highlight).includes('<em>')));
  const analyzer = new Analyzer();
  assert.ok(highlightText('Kot śpi', ['kot'], analyzer).includes('<em>Kot</em>'));
  const long = 'lorem '.repeat(50) + 'kot śpi tutaj ' + 'ipsum '.repeat(50);
  const snippet = makeSnippet(long, ['kot'], analyzer, { maxLength: 80 });
  assert.ok(snippet.includes('<em>kot</em>'));
  assert.ok(snippet.length < long.length);
});

test('suggest trie, autocomplete, spell correction', () => {
  const trie = new SuggestTrie();
  trie.insert('kot', 5);
  trie.insert('kotek', 2);
  trie.insert('pies', 3);
  assert.equal(trie.suggest('ko')[0].text, 'kot');
  assert.ok(trie.fuzzySuggest('kott', 1).some((r) => r.text === 'kot'));
  const engine = sampleEngine();
  assert.ok(engine.suggest('ksią').length >= 1);
  assert.ok(engine.autocomplete('szyb').length >= 1);
  const checker = new SpellChecker([{ term: 'kot', frequency: 10 }, { term: 'pies', frequency: 5 }]);
  assert.equal(checker.correct('kott')[0].text, 'kot');
  assert.equal(levenshtein('kot', 'kott'), 1);
  assert.equal(damerauLevenshtein('kot', 'kto'), 1);
  const spell = engine.spellcheck('kott');
  assert.ok(spell.corrections.length === 1);
  const bk = new BKTree();
  bk.add('kot'); bk.add('pies'); bk.add('kotek');
  assert.ok(bk.search('kott', 1).some((r) => r.text === 'kot'));
});

test('BM25 and BM25F scoring, explain', () => {
  assert.ok(idf(100, 5) > idf(100, 50));
  const scorer = new BM25Scorer({ fieldBoosts: { title: 3 } });
  const f = scorer.scoreBM25F({
    fields: [
      { field: 'title', tf: 1, docLength: 3, avgDocLength: 4 },
      { field: 'body', tf: 2, docLength: 20, avgDocLength: 18 },
    ],
    docCount: 100, docFreq: 5,
  });
  assert.ok(f.score > 0);
  assert.equal(f.parts.length, 2);
  const engine = sampleEngine();
  const explained = engine.explain('1', 'kot');
  assert.equal(explained.matched, true);
  assert.ok(explained.explanation.terms.length >= 1);
  assert.ok(explained.explanation.terms[0].idf > 0);
  const searchExplained = engine.search('kot', { explain: true });
  assert.ok(searchExplained.hits[0].explanation.finalScore > 0);
});

test('segments, refresh NRT, merge, delete, update', () => {
  const engine = new SearchEngine({ maxBufferDocs: 2 });
  engine.index({ id: 'a', title: 'alfa kot' });
  assert.equal(engine.search('kot').total, 1);
  engine.index({ id: 'b', title: 'beta pies' });
  engine.index({ id: 'c', title: 'gamma kot pies' });
  assert.ok(engine.stats().segments.segmentCount >= 1);
  engine.refresh();
  assert.equal(engine.search('kot').total, 2);
  engine.update({ id: 'a', title: 'alfa mysz' });
  assert.equal(engine.search('title:kot').total, 1);
  assert.equal(engine.search('mysz').total, 1);
  assert.equal(engine.delete('c'), true);
  assert.equal(engine.search('gamma').total, 0);
  engine.merge();
  assert.equal(engine.count(), 2);
  assert.equal(engine.search('pies').total, 1);
  assert.equal(engine.deleteByQuery('mysz'), 1);
  assert.equal(engine.count(), 1);
});

test('ranking signals: recency, popularity, doc boost', () => {
  const engine = new SearchEngine({ nowFn: () => 1700000000000 });
  engine.indexMany([
    { id: 'old', title: 'kot', body: 'kot', popularity: 0, timestamp: 1000000000000 },
    { id: 'new', title: 'kot', body: 'kot', popularity: 1000, timestamp: 1700000000000 },
  ]);
  const result = engine.search('kot', {
    rankingSignals: {
      recency: { halfLifeMs: 86400000 * 30, weight: 2 },
      popularity: { field: 'popularity', weight: 0.5 },
    },
    explain: true,
  });
  assert.equal(result.hits[0].id, 'new');
  assert.ok(result.hits[0].explanation.signals.length >= 2);
});

test('vector search: hash embedding, cosine, tfidf, hnsw, hybrid', () => {
  const a = hashEmbedding(['kot', 'dom'], 64, { ngrams: true });
  const b = hashEmbedding(['kot', 'dom'], 64, { ngrams: true });
  assert.ok(Math.abs(cosineSimilarity(a, b) - 1) < 1e-9);
  const index = new VectorIndex({ dimensions: 64 });
  index.addTerms('1', ['kot', 'dom']);
  index.addTerms('2', ['samochód', 'droga']);
  assert.equal(index.searchTerms(['kot'])[0].id, '1');
  const hnsw = new HnswLite({ dimensions: 64, seed: 7 });
  for (let i = 0; i < 30; i++) {
    hnsw.add(String(i), hashEmbedding([`term${i % 5}`, 'wspolny'], 64));
  }
  const found = hnsw.search(hashEmbedding(['term1', 'wspolny'], 64), { limit: 5 });
  assert.ok(found.length >= 1);
  assert.ok(hnsw.stats().nodes === 30);
  const analyzer = new Analyzer();
  const vectorizer = new TfidfVectorizer(analyzer);
  const vectors = vectorizer.fitTransform(['kot dom kot', 'pies park']);
  assert.ok(cosineSimilarity(vectors[0], vectorizer.transform('kot')) > 0.5);
  const engine = sampleEngine();
  assert.ok(engine.vectorSearch('kot dom').hits.length >= 1);
  assert.ok(engine.vectorSearch('kot dom', { useHnsw: false }).method.includes('brute'));
  assert.ok(engine.hybridSearch('kot').hits.length >= 1);
  assert.ok(engine.moreLikeThis('1').hits.length >= 1);
  assert.ok(reciprocalRankFusion([[{ id: 'x' }, { id: 'y' }], [{ id: 'y' }]])[0].id === 'y');
});

test('WAL and snapshot roundtrip', () => {
  const engine = sampleEngine();
  assert.ok(engine.wal.stats().entries >= 5);
  assert.equal(engine.wal.verify().ok, true);
  const serialized = engine.wal.serialize();
  const restoredWal = WriteAheadLog.deserialize(serialized);
  const fresh = new SearchEngine();
  const replay = fresh.replayWal(restoredWal);
  assert.ok(replay.applied >= 5);
  assert.equal(fresh.count(), 5);
  const snap = engine.snapshot('test');
  assert.equal(verifySnapshot(snap.snapshot).ok, true);
  const state = parseSnapshot(snap.snapshot);
  assert.equal(state.docs.length, 5);
  const engine2 = new SearchEngine();
  engine2.restore(snap.snapshot);
  assert.equal(engine2.count(), 5);
  assert.ok(engine2.search('kot').total >= 2);
  const tampered = { ...snap.snapshot, body: snap.snapshot.body + 'x' };
  assert.equal(verifySnapshot(tampered).ok, false);
  const direct = makeSnapshot({ docs: [], walSequence: 3 });
  assert.equal(parseSnapshot(direct).walSequence, 3);
});

test('synonym expansion in search and HLL', () => {
  const engine = new SearchEngine();
  engine.index({ id: '1', title: 'cat sleeping', body: 'the cat sleeps' });
  const plain = engine.search('kot');
  const expanded = engine.search('kot', { expandSynonyms: true });
  assert.ok(expanded.total >= plain.total);
  assert.ok(expanded.total >= 1);
  const hll = new HyperLogLog(10);
  for (let i = 0; i < 1000; i++) hll.add(`value-${i}`);
  const estimate = hll.estimate();
  assert.ok(estimate > 700 && estimate < 1400, `hll estimate ${estimate}`);
});

test('determinism and stats', () => {
  const e1 = sampleEngine();
  const e2 = sampleEngine();
  const r1 = e1.search('kot szybki').hits.map((h) => h.id);
  const r2 = e2.search('kot szybki').hits.map((h) => h.id);
  assert.deepEqual(r1, r2);
  const stats = e1.stats();
  assert.equal(stats.docCount, 5);
  assert.ok(stats.segments.vocabularySize > 5);
  assert.ok(stats.vectors === 5);
});
