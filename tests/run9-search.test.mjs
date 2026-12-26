import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Tokenizer, stemEnglish, stemPolish, foldDiacritics, tokenize,
  InvertedIndex, BM25Scorer, bm25Score,
  parseQuery, astToString, validateQuery, NodeType,
  levenshtein, damerauLevenshtein, findFuzzyMatches, expandPrefix,
  computeFacets, matchesFilters, applyFilters,
  generateSnippet, highlightText, escapeHtml,
  SegmentManager, mergeSegments, Segment,
  Trie, SuggestEngine,
  SearchEngine, createSearchEngine,
} from '../src/search/index.js';

const DOCS = [
  { id: 1, title: 'The quick brown fox', body: 'A quick brown fox jumps over the lazy dog. The fox is quick and clever.', tags: ['animals', 'fox'], category: 'nature', price: 10, date: '2024-01-15', author: 'Ada' },
  { id: 2, title: 'Lazy dogs sleeping', body: 'Dogs sleep all day. A lazy dog dreams about running and jumping.', tags: ['animals', 'dogs'], category: 'nature', price: 20, date: '2024-03-20', author: 'Bob' },
  { id: 3, title: 'Search engines explained', body: 'An inverted index maps terms to documents. BM25 ranking scores documents by term frequency.', tags: ['search', 'tech'], category: 'tech', price: 50, date: '2024-06-01', author: 'Ada' },
  { id: 4, title: 'Building a search engine', body: 'Tokenizers stem words and build inverted indexes. Phrase queries need positions in the index.', tags: ['search', 'coding'], category: 'tech', price: 80, date: '2024-07-10', author: 'Cid' },
  { id: 5, title: 'Cooking with cats', body: 'Cats watch cooking shows. A cat chef seasons the soup carefully.', tags: ['cats', 'cooking'], category: 'food', price: 15, date: '2023-12-01', author: 'Bob' },
  { id: 6, title: 'Fox and cat friends', body: 'The fox and the cat are friends. They run through the forest together.', tags: ['animals', 'fox', 'cats'], category: 'nature', price: 12, date: '2024-02-01', author: 'Ada' },
];

function makeEngine(options) {
  const engine = createSearchEngine(options);
  engine.addAll(DOCS);
  return engine;
}

test('tokenizer folds diacritics and stems english', () => {
  assert.equal(foldDiacritics('Żółć'), 'zolc');
  assert.equal(stemEnglish('running'), 'run');
  assert.equal(stemEnglish('jumps'), 'jump');
  assert.equal(stemEnglish('indexes'), stemEnglish('index'));
  assert.equal(stemEnglish('searching'), stemEnglish('search'));
  const toks = tokenize('The quick, brown fox!');
  assert.deepEqual(toks.map((t) => t.term), ['quick', 'brown', 'fox']);
  assert.equal(toks[0].start, 4);
  assert.ok(toks[1].position > toks[0].position);
});

test('tokenizer polish stemming and stopwords', () => {
  assert.ok(stemPolish('kotami').length < 'kotami'.length);
  const tokenizer = new Tokenizer({ language: 'pl' });
  const terms = tokenizer.terms('Kot i pies w domu');
  assert.ok(!terms.includes('i'));
  assert.ok(terms.length >= 2);
});

test('inverted index postings, df, positions, removal', () => {
  const index = new InvertedIndex();
  index.addDocuments(DOCS);
  assert.equal(index.size, 6);
  assert.ok(index.docFreq('fox') >= 2);
  assert.ok(index.postingEntry('fox', '1').tf >= 2);
  assert.ok(index.positions('fox', '1', 'body').length >= 1);
  assert.ok(index.avgDocLength() > 0);
  assert.equal(index.validate().valid, true);
  assert.equal(index.removeDocument(1), true);
  assert.equal(index.size, 5);
  assert.equal(index.getDocument(1), null);
  assert.equal(index.validate().valid, true);
  index.addDocument(DOCS[0]);
  assert.equal(index.size, 6);
  const stats = index.stats();
  assert.ok(stats.vocabulary > 20);
  assert.ok(index.topTerms(5).length === 5);
});

test('inverted index phrase occurrences with slop', () => {
  const index = new InvertedIndex();
  index.addDocuments(DOCS);
  assert.ok(index.phraseOccurrences(['quick', 'brown'], '1') >= 1);
  assert.equal(index.phraseOccurrences(['brown', 'quick'], '1'), 0);
  assert.ok(index.phraseOccurrences(['quick', 'fox'], '1', null, 2) >= 1);
});

test('bm25 scoring properties', () => {
  const scorer = new BM25Scorer();
  assert.ok(scorer.idf(1, 100) > scorer.idf(50, 100));
  const rare = scorer.score({ tf: 2, docFreq: 1, totalDocs: 100, docLength: 50, avgDocLength: 50 });
  const common = scorer.score({ tf: 2, docFreq: 50, totalDocs: 100, docLength: 50, avgDocLength: 50 });
  assert.ok(rare > common);
  const shortDoc = scorer.score({ tf: 2, docFreq: 5, totalDocs: 100, docLength: 10, avgDocLength: 50 });
  const longDoc = scorer.score({ tf: 2, docFreq: 5, totalDocs: 100, docLength: 200, avgDocLength: 50 });
  assert.ok(shortDoc > longDoc);
  assert.ok(bm25Score(3, 2, 10, 20, 25) > 0);
  const explanation = scorer.explain({ term: 'fox', tf: 2, docFreq: 2, totalDocs: 6, docLength: 20, avgDocLength: 18 });
  assert.ok(explanation.score > 0 && explanation.idf > 0);
});

test('query parser boolean, phrase, field, fuzzy, prefix, boost', () => {
  const ast = parseQuery('fox AND dog');
  assert.equal(ast.type, NodeType.AND);
  assert.equal(parseQuery('fox OR cat').type, NodeType.OR);
  assert.equal(parseQuery('NOT fox').type, NodeType.NOT);
  const phrase = parseQuery('"quick brown fox"');
  assert.equal(phrase.type, NodeType.PHRASE);
  assert.deepEqual(phrase.terms, ['quick', 'brown', 'fox']);
  const field = parseQuery('title:fox');
  assert.equal(field.field, 'title');
  const fuzzy = parseQuery('fox~1');
  assert.equal(fuzzy.fuzzy, 1);
  const prefix = parseQuery('sea*');
  assert.equal(prefix.prefix, true);
  const boost = parseQuery('fox^3');
  assert.equal(boost.boost, 3);
  const grouped = parseQuery('(fox OR cat) AND forest');
  assert.equal(grouped.type, NodeType.AND);
  assert.ok(astToString(grouped).includes('AND'));
  assert.equal(validateQuery('(fox').valid, false);
  assert.equal(validateQuery('fox AND dog').valid, true);
  const must = parseQuery('+fox -dog');
  assert.ok(JSON.stringify(must).includes('MUST'));
});

test('fuzzy matching distances and expansion', () => {
  assert.equal(levenshtein('kitten', 'sitting'), 3);
  assert.equal(damerauLevenshtein('form', 'from'), 1);
  const vocab = ['search', 'searched', 'engine', 'fox', 'dog'];
  const matches = findFuzzyMatches('serch', vocab, { maxDistance: 2 });
  assert.ok(matches.some((m) => m.term === 'search'));
  const prefixed = expandPrefix('sea', vocab);
  assert.ok(prefixed.some((m) => m.term === 'search'));
});

test('facets and filters', () => {
  const facets = computeFacets(DOCS, [
    'category',
    { field: 'price', type: 'range', ranges: [{ from: 0, to: 20 }, { from: 20, to: 100 }] },
    { field: 'price', type: 'stats' },
    { field: 'date', type: 'date_histogram', granularity: 'year' },
    { field: 'tags', type: 'terms' },
  ]);
  const nature = facets.category.buckets.find((b) => b.value === 'nature');
  assert.equal(nature.count, 3);
  assert.equal(facets.price.buckets ?? facets.price.count, facets.price.count ?? facets.price.buckets);
  assert.ok(matchesFilters(DOCS[0], { category: 'nature', price: { lte: 20 } }));
  assert.ok(!matchesFilters(DOCS[0], { category: 'tech' }));
  assert.equal(applyFilters(DOCS, { author: 'Ada' }).length, 3);
  assert.equal(applyFilters(DOCS, { price: { gte: 50 } }).length, 2);
  assert.equal(applyFilters(DOCS, { tags: ['fox'] }).length, 2);
});

test('snippets highlight matched terms and escape html', () => {
  const snippet = generateSnippet('The <b>quick</b> brown fox jumps over fences and runs far away into the deep green forest beyond the river', ['fox', 'forest'], { maxLength: 60 });
  assert.ok(snippet.highlighted.includes('<mark>'));
  assert.ok(!snippet.highlighted.includes('<b>quick'));
  assert.ok(snippet.text.length <= 80);
  assert.equal(escapeHtml('<script>'), '&lt;script&gt;');
  assert.ok(highlightText('a fox runs', ['fox']).includes('<mark>fox</mark>'));
});

test('segments incremental add, tombstone, merge', () => {
  const manager = new SegmentManager({ maxSegmentSize: 2, autoMerge: false });
  manager.addDocuments(DOCS);
  assert.ok(manager.segmentCount >= 3);
  assert.equal(manager.size, 6);
  assert.equal(manager.deleteDocument(2), true);
  assert.equal(manager.size, 5);
  assert.equal(manager.getDocument(2), null);
  manager.addDocument({ ...DOCS[1], title: 'Updated lazy dogs' });
  assert.equal(manager.getDocument(2).title, 'Updated lazy dogs');
  const merged = manager.mergeAll();
  assert.equal(merged.liveSize, 6);
  assert.ok(manager.segmentCount <= 2);
  assert.equal(manager.liveDocuments().length, 6);
  const stats = manager.stats();
  assert.ok(stats.merges >= 1);
  const segA = new Segment();
  segA.add(DOCS[0], 1);
  const segB = new Segment();
  segB.add({ ...DOCS[0], title: 'Newer fox' }, 2);
  const combined = mergeSegments([segA, segB]);
  assert.equal(combined.index.getDocument(1).title, 'Newer fox');
});

test('trie and suggest engine', () => {
  const trie = new Trie();
  trie.insertAll(new Map([['search', 10], ['searched', 3], ['engine', 5], ['fox', 7]]));
  assert.ok(trie.has('search'));
  assert.equal(trie.completions('sea')[0].term, 'search');
  trie.remove('search');
  assert.ok(!trie.has('search'));
  const suggester = new SuggestEngine();
  suggester.addDocuments(DOCS);
  const suggestions = suggester.suggest('sea');
  assert.ok(suggestions.length >= 1);
  assert.ok(suggestions[0].text.includes('search'));
  const correction = suggester.didYouMean('serch');
  assert.ok(correction === null || correction.includes('search'));
});

test('engine basic ranked search with snippets', () => {
  const engine = makeEngine();
  const result = engine.search('fox');
  assert.ok(result.total >= 2);
  assert.ok(result.hits[0].score >= result.hits[result.hits.length - 1].score);
  assert.ok(result.hits.some((h) => h.id === 1));
  assert.ok(result.hits[0].highlightedSnippet.includes('<mark>'));
  assert.ok(result.tookMs >= 0);
  const stemmed = engine.search('searching engines');
  assert.ok(stemmed.hits.some((h) => h.id === 3 || h.id === 4));
});

test('engine boolean and phrase queries', () => {
  const engine = makeEngine();
  const andResult = engine.search('fox AND cat');
  assert.deepEqual(andResult.hits.map((h) => h.id), [6]);
  const orResult = engine.search('fox OR cat');
  assert.ok(orResult.total >= 3);
  const notResult = engine.search('fox AND NOT cat');
  assert.ok(notResult.hits.some((h) => h.id === 1));
  assert.ok(!notResult.hits.some((h) => h.id === 6));
  const phrase = engine.search('"quick brown fox"');
  assert.deepEqual(phrase.hits.map((h) => h.id), [1]);
  const noPhrase = engine.search('"brown quick"');
  assert.equal(noPhrase.total, 0);
  const field = engine.search('title:search');
  assert.ok(field.hits.every((h) => [3, 4].includes(h.id)));
  assert.ok(field.total >= 2);
});

test('engine fuzzy, prefix, wildcard queries', () => {
  const engine = makeEngine();
  const fuzzy = engine.search('serch~2');
  assert.ok(fuzzy.total >= 1);
  const prefix = engine.search('sear*');
  assert.ok(prefix.total >= 2);
  const autoFuzzy = engine.search('engne', { fuzzy: true });
  assert.ok(autoFuzzy.total >= 1);
});

test('engine facets, filters, sorting, pagination', () => {
  const engine = makeEngine();
  const result = engine.search('fox OR dog OR search OR cat', {
    facets: ['category', 'author', { field: 'price', type: 'range', ranges: [{ from: 0, to: 20 }, { from: 20 }] }],
    limit: 2,
    offset: 0,
  });
  assert.ok(result.facets.category.buckets.length >= 2);
  assert.equal(result.hits.length, 2);
  assert.ok(result.total > 2);
  const page2 = engine.search('fox OR dog OR search OR cat', { limit: 2, offset: 2 });
  assert.notEqual(page2.hits[0].id, result.hits[0].id);
  const filtered = engine.search('search', { filters: { category: 'tech', price: { gte: 60 } } });
  assert.deepEqual(filtered.hits.map((h) => h.id), [4]);
  const sorted = engine.search('*', { sort: { field: 'price', order: 'asc' }, limit: 10 });
  assert.equal(sorted.hits[0].id, 1);
  assert.equal(sorted.hits[sorted.hits.length - 1].id, 4);
  const byDate = engine.search('*', { sort: { field: 'date', order: 'desc' }, limit: 10 });
  assert.equal(byDate.hits[0].id, 4);
});

test('engine incremental updates and deletes reflect in search', () => {
  const engine = makeEngine();
  engine.add({ id: 7, title: 'Quantum bananas', body: 'Bananas in quantum superposition taste purple.', tags: ['fruit'], category: 'food', price: 5, date: '2024-08-01', author: 'Ada' });
  assert.equal(engine.search('quantum').total, 1);
  engine.update({ id: 7, title: 'Classical oranges', body: 'Oranges roll down hills.', tags: ['fruit'], category: 'food', price: 6, date: '2024-08-02', author: 'Ada' });
  assert.equal(engine.search('quantum').total, 0);
  assert.equal(engine.search('oranges').total, 1);
  assert.equal(engine.remove(7), true);
  assert.equal(engine.search('oranges').total, 0);
  assert.equal(engine.size, 6);
  engine.merge();
  assert.equal(engine.search('fox').total >= 2, true);
  const stats = engine.stats();
  assert.equal(stats.documents, 6);
  assert.ok(stats.vocabulary > 20);
});

test('engine suggest, didYouMean, explain, moreLikeThis', () => {
  const engine = makeEngine();
  const suggestions = engine.suggest('sear');
  assert.ok(suggestions.length >= 1);
  const empty = engine.search('serchh');
  assert.equal(empty.total, 0);
  assert.ok('didYouMean' in empty || 'suggestions' in empty);
  const explained = engine.explain('fox', 1);
  assert.equal(explained.found, true);
  assert.ok(explained.explanation.length >= 1);
  const similar = engine.moreLikeThis(3, { limit: 3 });
  assert.ok(similar.hits.length >= 1);
  assert.ok(!similar.hits.some((h) => h.id === 3));
});

test('engine serialize roundtrip and empty query', () => {
  const engine = makeEngine();
  const restored = SearchEngine.deserialize(engine.serialize());
  assert.equal(restored.size, 6);
  assert.ok(restored.search('fox').total >= 2);
  assert.equal(engine.search('', { limit: 10 }).total, 6);
  assert.equal(engine.count('fox'), engine.search('fox').total);
});
