export class BM25Scorer {
  constructor(options = {}) {
    this.k1 = options.k1 ?? 1.2;
    this.b = options.b ?? 0.75;
    this.delta = options.delta ?? 1.0;
    this.variant = options.variant ?? 'bm25plus';
    this.fieldBoosts = { ...(options.fieldBoosts ?? {}) };
  }
  idf(docFreq, totalDocs) {
    const df = Math.max(0, docFreq);
    const n = Math.max(1, totalDocs);
    if (this.variant === 'classic') {
      return Math.log((n - df + 0.5) / (df + 0.5) + 1);
    }
    if (this.variant === 'tfidf') {
      return Math.log(1 + n / (1 + df));
    }
    return Math.log(1 + (n - df + 0.5) / (df + 0.5));
  }
  tfComponent(tf, docLength, avgDocLength) {
    if (tf <= 0) return 0;
    const dl = Math.max(1, docLength);
    const avgdl = Math.max(1, avgDocLength || dl);
    if (this.variant === 'tfidf') {
      return (1 + Math.log(tf)) / Math.sqrt(dl / avgdl);
    }
    const norm = 1 - this.b + this.b * (dl / avgdl);
    const base = (tf * (this.k1 + 1)) / (tf + this.k1 * norm);
    if (this.variant === 'bm25plus') return base + this.delta * (tf > 0 ? 0.1 : 0);
    if (this.variant === 'bm25l') {
      const ctf = tf / norm;
      return ((this.k1 + 1) * ctf) / (this.k1 + ctf);
    }
    return base;
  }
  score({ tf, docFreq, totalDocs, docLength, avgDocLength, boost = 1 }) {
    if (tf <= 0 || docFreq <= 0) return 0;
    return this.idf(docFreq, totalDocs)
      * this.tfComponent(tf, docLength, avgDocLength) * boost;
  }
  fieldScore({ fieldTf, fieldLength, avgFieldLength, docFreq, totalDocs, field }) {
    const boost = this.fieldBoosts[field] ?? 1;
    return this.score({
      tf: fieldTf,
      docFreq,
      totalDocs,
      docLength: fieldLength,
      avgDocLength: avgFieldLength,
      boost,
    });
  }
  explain(params) {
    const idf = this.idf(params.docFreq, params.totalDocs);
    const tfPart = this.tfComponent(params.tf, params.docLength, params.avgDocLength);
    const boost = params.boost ?? 1;
    return {
      term: params.term ?? null,
      tf: params.tf,
      docFreq: params.docFreq,
      totalDocs: params.totalDocs,
      docLength: params.docLength,
      avgDocLength: params.avgDocLength,
      idf,
      tfComponent: tfPart,
      boost,
      k1: this.k1,
      b: this.b,
      variant: this.variant,
      score: idf * tfPart * boost,
    };
  }
  withParams(overrides = {}) {
    return new BM25Scorer({
      k1: overrides.k1 ?? this.k1,
      b: overrides.b ?? this.b,
      delta: overrides.delta ?? this.delta,
      variant: overrides.variant ?? this.variant,
      fieldBoosts: { ...this.fieldBoosts, ...(overrides.fieldBoosts ?? {}) },
    });
  }
}
export function bm25Score(tf, docFreq, totalDocs, docLength, avgDocLength, options = {}) {
  return new BM25Scorer(options).score({
    tf, docFreq, totalDocs, docLength, avgDocLength, boost: options.boost ?? 1,
  });
}
export function inverseDocumentFrequency(docFreq, totalDocs) {
  return new BM25Scorer().idf(docFreq, totalDocs);
}
export function tfidfVector(termFreqs, docFreqs, totalDocs) {
  const vector = new Map();
  let normSquared = 0;
  for (const [term, tf] of termFreqs) {
    const df = docFreqs.get?.(term) ?? docFreqs[term] ?? 0;
    const weight = (1 + Math.log(Math.max(1, tf)))
      * Math.log(1 + totalDocs / (1 + df));
    vector.set(term, weight);
    normSquared += weight * weight;
  }
  const norm = Math.sqrt(normSquared) || 1;
  for (const [term, weight] of vector) vector.set(term, weight / norm);
  return vector;
}
export function cosineSimilarity(vectorA, vectorB) {
  let dot = 0;
  const [smaller, larger] = vectorA.size <= vectorB.size
    ? [vectorA, vectorB] : [vectorB, vectorA];
  for (const [term, weight] of smaller) {
    const other = larger.get(term);
    if (other !== undefined) dot += weight * other;
  }
  return dot;
}
export function proximityBonus(positionsA, positionsB, window = 10) {
  if (!positionsA?.length || !positionsB?.length) return 0;
  let best = Infinity;
  let i = 0;
  let j = 0;
  const a = [...positionsA].sort((x, y) => x - y);
  const b = [...positionsB].sort((x, y) => x - y);
  while (i < a.length && j < b.length) {
    const diff = Math.abs(a[i] - b[j]);
    if (diff < best) best = diff;
    if (a[i] < b[j]) i++;
    else j++;
  }
  if (best > window) return 0;
  return (window - best + 1) / (window + 1);
}
export function phraseScore(termScores, occurrences, slop = 0) {
  if (!occurrences) return 0;
  const base = termScores.reduce((sum, s) => sum + s, 0);
  const exactness = 1 / (1 + slop);
  return base * (1.5 * exactness) * (1 + Math.log1p(occurrences) * 0.3);
}
export function coordinationFactor(matchedTerms, totalTerms) {
  if (!totalTerms) return 1;
  return 0.5 + 0.5 * (matchedTerms / totalTerms);
}
export function freshnessBoost(dateValue, now = Date.now(), halfLifeDays = 365) {
  const time = dateValue instanceof Date ? dateValue.getTime() : Date.parse(dateValue);
  if (!Number.isFinite(time)) return 1;
  const ageDays = Math.max(0, (now - time) / 86400000);
  return 1 + 0.2 * Math.pow(0.5, ageDays / halfLifeDays);
}
export function popularityBoost(value, scale = 100) {
  const numeric = Number(value) || 0;
  if (numeric <= 0) return 1;
  return 1 + Math.log1p(numeric) / Math.log1p(scale) * 0.3;
}
export function normalizeScores(hits) {
  if (!hits.length) return hits;
  const max = Math.max(...hits.map((h) => h.score), 0.000001);
  return hits.map((hit) => ({ ...hit, normalizedScore: hit.score / max }));
}
export function reciprocalRankFusion(rankedLists, k = 60) {
  const scores = new Map();
  for (const list of rankedLists) {
    list.forEach((item, index) => {
      const id = typeof item === 'string' ? item : item.id;
      scores.set(id, (scores.get(id) ?? 0) + 1 / (k + index + 1));
    });
  }
  return [...scores.entries()]
    .map(([id, score]) => ({ id, score }))
    .sort((a, b) => b.score - a.score);
}
export function diversifyResults(hits, keyFn, lambda = 0.7, limit = hits.length) {
  const remaining = [...hits];
  const selected = [];
  const seenKeys = new Map();
  const maxScore = Math.max(...hits.map((h) => h.score), 1);
  while (remaining.length && selected.length < limit) {
    let bestIndex = 0;
    let bestValue = -Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const hit = remaining[i];
      const key = keyFn(hit);
      const penalty = (seenKeys.get(key) ?? 0) * 0.25;
      const value = lambda * (hit.score / maxScore) - (1 - lambda) * penalty;
      if (value > bestValue) {
        bestValue = value;
        bestIndex = i;
      }
    }
    const [chosen] = remaining.splice(bestIndex, 1);
    selected.push(chosen);
    const key = keyFn(chosen);
    seenKeys.set(key, (seenKeys.get(key) ?? 0) + 1);
  }
  return selected;
}
export function explainHit(hit) {
  const parts = hit.explanation ?? [];
  const total = parts.reduce((sum, part) => sum + (part.score ?? 0), 0);
  return {
    id: hit.id,
    score: hit.score,
    explainedTotal: total,
    terms: parts.map((part) => ({
      term: part.term,
      field: part.field ?? null,
      tf: part.tf,
      idf: Number((part.idf ?? 0).toFixed(4)),
      contribution: Number((part.score ?? 0).toFixed(4)),
    })),
  };
}
