import {
  Counter, cosineSimilarity, normalizeText, removeStopwords, sparseCosine,
  splitParagraphs, splitSentences, tokenizeWords,
} from "./core.mjs";
import { TfidfVectorizer, analyzeText } from "./classifiers.mjs";
import { detectLanguage } from "./ner-sentiment.mjs";

export class BM25Index {
  constructor(options = {}) {
    this.k1 = options.k1 ?? 1.5;
    this.b = options.b ?? 0.75;
    this.documents = [];
    this.docTokens = [];
    this.docLengths = [];
    this.avgLength = 0;
    this.idf = new Map();
    this.inverted = new Map();
    this.options = options;
  }
  addDocuments(documents) {
    const start = this.documents.length;
    documents.forEach((doc, offset) => {
      const text = typeof doc === "string" ? doc : doc.text;
      const id = typeof doc === "string" ? start + offset : doc.id ?? start + offset;
      const tokens = analyzeText(text, this.options);
      this.documents.push({ id, text, metadata: doc.metadata || {} });
      this.docTokens.push(tokens);
      this.docLengths.push(tokens.length);
      const counts = new Counter(tokens);
      for (const [term, tf] of counts.entries()) {
        if (!this.inverted.has(term)) this.inverted.set(term, []);
        this.inverted.get(term).push({ doc: this.documents.length - 1, tf });
      }
    });
    this.rebuildStats();
    return this;
  }
  rebuildStats() {
    this.avgLength = this.docLengths.length
      ? this.docLengths.reduce((a, b) => a + b, 0) / this.docLengths.length
      : 0;
    this.idf = new Map();
    const n = this.documents.length;
    for (const [term, postings] of this.inverted) {
      const df = postings.length;
      this.idf.set(term, Math.log(1 + (n - df + 0.5) / (df + 0.5)));
    }
  }
  scoreDocument(queryTokens, docIndex) {
    const counts = new Counter(this.docTokens[docIndex]);
    let score = 0;
    for (const term of new Set(queryTokens)) {
      const tf = counts.get(term);
      if (!tf) continue;
      const idf = this.idf.get(term) || 0;
      const denominator = tf + this.k1 * (1 - this.b + this.b * (this.docLengths[docIndex] / (this.avgLength || 1)));
      score += idf * ((tf * (this.k1 + 1)) / denominator);
    }
    return score;
  }
  search(query, k = 10) {
    const queryTokens = analyzeText(query, this.options);
    const candidateDocs = new Set();
    for (const term of queryTokens) {
      for (const posting of this.inverted.get(term) || []) candidateDocs.add(posting.doc);
    }
    return [...candidateDocs]
      .map((docIndex) => ({
        id: this.documents[docIndex].id,
        text: this.documents[docIndex].text,
        metadata: this.documents[docIndex].metadata,
        score: this.scoreDocument(queryTokens, docIndex),
        index: docIndex,
      }))
      .filter((result) => result.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, k);
  }
  get size() {
    return this.documents.length;
  }
  toJSON() {
    return { type: "bm25", k1: this.k1, b: this.b, options: this.options, documents: this.documents };
  }
  static fromJSON(data) {
    const index = new BM25Index(data);
    index.addDocuments(data.documents || []);
    return index;
  }
}
export class TfidfRetriever {
  constructor(options = {}) {
    this.options = options;
    this.vectorizer = new TfidfVectorizer(options);
    this.documents = [];
    this.vectors = [];
  }
  addDocuments(documents) {
    this.documents = documents.map((doc, i) =>
      typeof doc === "string" ? { id: i, text: doc, metadata: {} } : { id: doc.id ?? i, text: doc.text, metadata: doc.metadata || {} },
    );
    this.vectors = this.vectorizer.fitTransform(this.documents.map((d) => d.text));
    return this;
  }
  search(query, k = 10) {
    const queryVector = this.vectorizer.transformOne(query);
    return this.documents
      .map((doc, i) => ({ ...doc, index: i, score: sparseCosine(queryVector, this.vectors[i]) }))
      .filter((result) => result.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, k);
  }
  toJSON() {
    return { type: "tfidf-retriever", options: this.options, documents: this.documents, vectorizer: this.vectorizer.toJSON() };
  }
  static fromJSON(data) {
    const retriever = new TfidfRetriever(data.options);
    retriever.addDocuments(data.documents || []);
    return retriever;
  }
}
export class DenseRetriever {
  constructor(embeddingStore, options = {}) {
    this.store = embeddingStore;
    this.documents = [];
    this.vectors = [];
    this.options = options;
  }
  addDocuments(documents) {
    this.documents = documents.map((doc, i) =>
      typeof doc === "string" ? { id: i, text: doc, metadata: {} } : { id: doc.id ?? i, text: doc.text, metadata: doc.metadata || {} },
    );
    this.vectors = this.documents.map((doc) => this.store.documentVector(doc.text, { normalize: true }));
    return this;
  }
  search(query, k = 10) {
    const queryVector = this.store.documentVector(query, { normalize: true });
    return this.documents
      .map((doc, i) => ({ ...doc, index: i, score: cosineSimilarity(queryVector, this.vectors[i]) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, k);
  }
}
export class HybridRetriever {
  constructor(options = {}) {
    this.bm25 = new BM25Index(options);
    this.tfidf = new TfidfRetriever(options);
    this.bm25Weight = options.bm25Weight ?? 0.6;
    this.tfidfWeight = options.tfidfWeight ?? 0.4;
  }
  addDocuments(documents) {
    this.bm25.addDocuments(documents);
    this.tfidf.addDocuments(documents);
    return this;
  }
  search(query, k = 10) {
    const bm25Results = this.bm25.search(query, Math.max(k * 3, 20));
    const tfidfResults = this.tfidf.search(query, Math.max(k * 3, 20));
    const maxBm25 = Math.max(...bm25Results.map((r) => r.score), 1e-9);
    const combined = new Map();
    for (const result of bm25Results) {
      combined.set(result.id, { ...result, score: this.bm25Weight * (result.score / maxBm25) });
    }
    for (const result of tfidfResults) {
      const existing = combined.get(result.id);
      if (existing) existing.score += this.tfidfWeight * result.score;
      else combined.set(result.id, { ...result, score: this.tfidfWeight * result.score });
    }
    return [...combined.values()].sort((a, b) => b.score - a.score).slice(0, k);
  }
}
function sentenceVectors(sentences, options = {}) {
  const vectorizer = new TfidfVectorizer(options);
  const vectors = vectorizer.fitTransform(sentences);
  return { vectorizer, vectors };
}
export function textRankScores(sentences, options = {}) {
  const damping = options.damping ?? 0.85;
  const iterations = options.iterations ?? 100;
  const threshold = options.threshold ?? 0.0001;
  const { vectors } = sentenceVectors(sentences, options);
  const n = sentences.length;
  const similarity = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => (i === j ? 0 : sparseCosine(vectors[i], vectors[j]))),
  );
  const outSums = similarity.map((row) => row.reduce((a, b) => a + b, 0) || 1);
  let scores = new Array(n).fill(1 / Math.max(1, n));
  for (let iter = 0; iter < iterations; iter++) {
    const next = scores.map((_, i) => {
      let sum = 0;
      for (let j = 0; j < n; j++) {
        if (j !== i) sum += (similarity[j][i] / outSums[j]) * scores[j];
      }
      return (1 - damping) / n + damping * sum;
    });
    const change = next.reduce((acc, value, i) => acc + Math.abs(value - scores[i]), 0);
    scores = next;
    if (change < threshold) break;
  }
  return scores;
}
export function lexRankScores(sentences, options = {}) {
  const threshold = options.similarityThreshold ?? 0.1;
  const { vectors } = sentenceVectors(sentences, options);
  const n = sentences.length;
  const adjacency = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => {
      if (i === j) return 0;
      return sparseCosine(vectors[i], vectors[j]) > threshold ? 1 : 0;
    }),
  );
  const degrees = adjacency.map((row) => row.reduce((a, b) => a + b, 0) || 1);
  let scores = new Array(n).fill(1 / Math.max(1, n));
  for (let iter = 0; iter < 100; iter++) {
    const next = scores.map((_, i) => {
      let sum = 0;
      for (let j = 0; j < n; j++) sum += (adjacency[j][i] / degrees[j]) * scores[j];
      return 0.15 / n + 0.85 * sum;
    });
    const change = next.reduce((acc, value, i) => acc + Math.abs(value - scores[i]), 0);
    scores = next;
    if (change < 0.0001) break;
  }
  return scores;
}
export function centroidScores(sentences, options = {}) {
  const { vectors } = sentenceVectors(sentences, options);
  const centroid = new Map();
  for (const vector of vectors) {
    for (const [feature, value] of vector) {
      centroid.set(feature, (centroid.get(feature) || 0) + value / Math.max(1, vectors.length));
    }
  }
  return vectors.map((vector, i) => {
    const positionBonus = i === 0 ? 0.15 : i === 1 ? 0.08 : 0;
    const lengthPenalty = Math.abs(tokenizeWords(sentences[i]).length - 20) * 0.001;
    return sparseCosine(vector, centroid) + positionBonus - lengthPenalty;
  });
}
export function extractiveSummarize(text, options = {}) {
  const sentences = splitSentences(text);
  const count = options.sentences ?? 3;
  if (sentences.length <= count) {
    return {
      summary: sentences.join(" "),
      sentences: sentences.map((sentence, index) => ({ sentence, index, score: 1 })),
      compressionRatio: 1,
    };
  }
  const method = options.method || "textrank";
  let scores;
  if (method === "lexrank") scores = lexRankScores(sentences, options);
  else if (method === "centroid") scores = centroidScores(sentences, options);
  else scores = textRankScores(sentences, options);
  if (options.query) {
    const queryTokens = new Set(removeStopwords(tokenizeWords(options.query)));
    scores = scores.map((score, i) => {
      const overlap = tokenizeWords(sentences[i]).filter((t) => queryTokens.has(t)).length;
      return score + overlap * 0.05;
    });
  }
  let selected;
  if (options.mmr) {
    selected = mmrSelect(sentences, scores, count, options);
  } else {
    selected = scores
      .map((score, index) => ({ score, index }))
      .sort((a, b) => b.score - a.score)
      .slice(0, count)
      .map((x) => x.index);
  }
  selected.sort((a, b) => a - b);
  const chosen = selected.map((index) => ({ sentence: sentences[index], index, score: scores[index] }));
  const summary = chosen.map((x) => x.sentence).join(" ");
  return {
    summary,
    sentences: chosen,
    compressionRatio: text.length ? summary.length / text.length : 0,
    method,
  };
}
export function mmrSelect(sentences, relevanceScores, count, options = {}) {
  const lambda = options.lambda ?? 0.7;
  const { vectors } = sentenceVectors(sentences, options);
  const maxScore = Math.max(...relevanceScores, 1e-9);
  const selected = [];
  const remaining = new Set(sentences.map((_, i) => i));
  while (selected.length < count && remaining.size) {
    let best = null;
    let bestValue = -Infinity;
    for (const candidate of remaining) {
      const redundancy = selected.length
        ? Math.max(...selected.map((s) => sparseCosine(vectors[candidate], vectors[s])))
        : 0;
      const value = lambda * (relevanceScores[candidate] / maxScore) - (1 - lambda) * redundancy;
      if (value > bestValue) {
        bestValue = value;
        best = candidate;
      }
    }
    selected.push(best);
    remaining.delete(best);
  }
  return selected;
}
export function summarizeParagraphs(text, options = {}) {
  const paragraphs = splitParagraphs(text);
  return paragraphs.map((paragraph) => extractiveSummarize(paragraph, { ...options, sentences: options.sentencesPerParagraph ?? 1 }));
}
export function extractKeywords(text, options = {}) {
  const method = options.method || "tfidf";
  if (method === "rake") return rakeKeywords(text, options);
  if (method === "frequency") return frequencyKeywords(text, options);
  const vectorizer = new TfidfVectorizer({ ngramRange: options.ngramRange || [1, 2], removeStopwords: options.removeStopwords !== false });
  vectorizer.fit([text]);
  return vectorizer.topTerms(text, options.k ?? 10);
}
export function frequencyKeywords(text, options = {}) {
  const lang = detectLanguage(text).language;
  const tokens = removeStopwords(tokenizeWords(text), lang === "unknown" ? "both" : lang);
  const counter = new Counter(tokens);
  return counter.mostCommon(options.k ?? 10).map(([term, score]) => ({ term, score }));
}
export function rakeKeywords(text, options = {}) {
  const lang = detectLanguage(text).language;
  const stop = new Set(removeStopwords(tokenizeWords(text), "both"));
  const allTokens = tokenizeWords(text);
  const stopwords = new Set(allTokens.filter((t) => !stop.has(t)));
  const phrases = [];
  let current = [];
  for (const token of allTokens) {
    if (stopwords.has(token) || token.length < 3) {
      if (current.length) phrases.push(current);
      current = [];
    } else {
      current.push(token);
      if (current.length >= 4) {
        phrases.push(current);
        current = [];
      }
    }
  }
  if (current.length) phrases.push(current);
  const frequency = new Counter();
  const degree = new Counter();
  for (const phrase of phrases) {
    for (const word of phrase) {
      frequency.increment(word);
      degree.increment(word, phrase.length - 1);
    }
  }
  const wordScore = new Map();
  for (const word of frequency.keys()) {
    wordScore.set(word, (degree.get(word) + frequency.get(word)) / frequency.get(word));
  }
  const phraseScores = new Map();
  for (const phrase of phrases) {
    const key = phrase.join(" ");
    const score = phrase.reduce((sum, word) => sum + (wordScore.get(word) || 0), 0);
    phraseScores.set(key, Math.max(phraseScores.get(key) || 0, score));
  }
  return [...phraseScores.entries()]
    .map(([term, score]) => ({ term, score }))
    .sort((a, b) => b.score - a.score)
    .slice(0, options.k ?? 10);
}
export function classifyQuestion(question) {
  const normalized = normalizeText(question);
  const patterns = [
    ["who", /^(who|kto|kogo|komu)\b/],
    ["when", /^(when|kiedy|o której)\b/],
    ["where", /^(where|gdzie|dokąd|skąd)\b/],
    ["why", /^(why|dlaczego|czemu|po co)\b/],
    ["how-many", /^(how many|how much|ile|ilu)\b/],
    ["how", /^(how|jak|w jaki sposób)\b/],
    ["what", /^(what|co|czym|jakie|jaki|jaka)\b/],
    ["yes-no", /^(is|are|was|were|do|does|did|can|could|czy)\b/],
  ];
  for (const [type, regex] of patterns) {
    if (regex.test(normalized)) return type;
  }
  return "other";
}
export class QAEngine {
  constructor(options = {}) {
    this.retriever = new HybridRetriever(options);
    this.passages = [];
    this.options = options;
  }
  index(documents) {
    const passages = [];
    documents.forEach((doc, docIndex) => {
      const text = typeof doc === "string" ? doc : doc.text;
      const id = typeof doc === "string" ? docIndex : doc.id ?? docIndex;
      const paragraphs = splitParagraphs(text);
      const chunks = paragraphs.length > 1 ? paragraphs : [text];
      chunks.forEach((chunk, chunkIndex) => {
        passages.push({
          id: `${id}:${chunkIndex}`,
          text: chunk,
          metadata: { docId: id, chunkIndex, ...(doc.metadata || {}) },
        });
      });
    });
    this.passages = passages;
    this.retriever.addDocuments(passages);
    return this;
  }
  retrieve(question, k = 5) {
    return this.retriever.search(question, k);
  }
  answer(question, options = {}) {
    const results = this.retrieve(question, options.k ?? 5);
    if (!results.length) {
      return { answer: null, confidence: 0, passages: [], questionType: classifyQuestion(question) };
    }
    const queryTokens = new Set(removeStopwords(tokenizeWords(question)));
    let bestSentence = null;
    let bestScore = -Infinity;
    let bestPassage = null;
    for (const result of results) {
      for (const sentence of splitSentences(result.text)) {
        const tokens = tokenizeWords(sentence);
        const overlap = tokens.filter((t) => queryTokens.has(t)).length;
        const score = result.score + overlap * 0.1 - Math.abs(tokens.length - 18) * 0.002;
        if (score > bestScore) {
          bestScore = score;
          bestSentence = sentence;
          bestPassage = result;
        }
      }
    }
    const span = this.extractSpan(question, bestSentence);
    return {
      answer: span || bestSentence,
      sentence: bestSentence,
      confidence: Math.min(1, Math.max(0, bestScore)),
      passages: results,
      source: bestPassage,
      questionType: classifyQuestion(question),
    };
  }
  extractSpan(question, sentence) {
    if (!sentence) return null;
    const type = classifyQuestion(question);
    if (type === "when") {
      const match = sentence.match(/\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b|\b(?:19|20)\d{2}\b|\b\d{1,2}\s+(?:stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia)\s+\d{4}\b/i);
      if (match) return match[0];
    }
    if (type === "how-many") {
      const match = sentence.match(/\b\d+(?:[.,]\d+)?(?:\s*(?:zł|pln|eur|usd|%|km|kg|m|osób|people))?/i);
      if (match) return match[0];
    }
    if (type === "who") {
      const match = sentence.match(/[\p{Lu}][\p{Ll}]+(?:\s+[\p{Lu}][\p{Ll}]+)+/u);
      if (match) return match[0];
    }
    if (type === "where") {
      const match = sentence.match(/(?:w|we|in|at|na)\s+([\p{Lu}][\p{Ll}]+(?:\s+[\p{Lu}][\p{Ll}]+)*)/u);
      if (match) return match[1];
    }
    return null;
  }
  answerBatch(questions, options = {}) {
    return questions.map((question) => ({ question, ...this.answer(question, options) }));
  }
}
export function chunkText(text, options = {}) {
  const maxWords = options.maxWords ?? 200;
  const overlap = options.overlap ?? 30;
  const sentences = splitSentences(text);
  const chunks = [];
  let current = [];
  let currentWords = 0;
  for (const sentence of sentences) {
    const words = tokenizeWords(sentence).length;
    if (currentWords + words > maxWords && current.length) {
      chunks.push(current.join(" "));
      const overlapSentences = [];
      let overlapWords = 0;
      for (let i = current.length - 1; i >= 0 && overlapWords < overlap; i--) {
        overlapSentences.unshift(current[i]);
        overlapWords += tokenizeWords(current[i]).length;
      }
      current = overlapSentences;
      currentWords = overlapWords;
    }
    current.push(sentence);
    currentWords += words;
  }
  if (current.length) chunks.push(current.join(" "));
  return chunks;
}
