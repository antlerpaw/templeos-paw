export function idf(docCount, docFreq) {
  const n = Math.max(0, docCount);
  const df = Math.max(0, Math.min(docFreq, n || docFreq));
  return Math.log(1 + (n - df + 0.5) / (df + 0.5));
}
export function classicIdf(docCount, docFreq) {
  if (docFreq <= 0 || docCount <= 0) return 0;
  return Math.log(1 + docCount / docFreq);
}
export function tfNorm(tf, docLength, avgDocLength, k1 = 1.2, b = 0.75) {
  if (tf <= 0) return 0;
  const avg = avgDocLength > 0 ? avgDocLength : 1;
  const lengthNorm = 1 - b + b * (docLength / avg);
  return (tf * (k1 + 1)) / (tf + k1 * lengthNorm);
}
export function bm25Score(params) {
  const {
    tf, docLength, avgDocLength, docCount, docFreq,
    k1 = 1.2, b = 0.75, boost = 1,
  } = params;
  const idfValue = idf(docCount, docFreq);
  const tfValue = tfNorm(tf, docLength, avgDocLength, k1, b);
  return { score: idfValue * tfValue * boost, idf: idfValue, tfNorm: tfValue };
}
export class BM25Scorer {
  constructor(options = {}) {
    this.k1 = options.k1 ?? 1.2;
    this.b = options.b ?? 0.75;
    this.fieldBoosts = { ...(options.fieldBoosts ?? {}) };
    this.fieldB = { ...(options.fieldB ?? {}) };
  }
  boostFor(field) {
    return this.fieldBoosts[field] ?? 1;
  }
  bFor(field) {
    return this.fieldB[field] ?? this.b;
  }
  scoreTerm({ tf, docLength, avgDocLength, docCount, docFreq, field, boost }) {
    const fieldBoost = (boost ?? 1) * (field ? this.boostFor(field) : 1);
    return bm25Score({
      tf, docLength, avgDocLength, docCount, docFreq,
      k1: this.k1, b: field ? this.bFor(field) : this.b, boost: fieldBoost,
    });
  }
  explainTerm(input) {
    const result = this.scoreTerm(input);
    return {
      term: input.term ?? null,
      field: input.field ?? null,
      tf: input.tf,
      docLength: input.docLength,
      avgDocLength: input.avgDocLength,
      docCount: input.docCount,
      docFreq: input.docFreq,
      idf: result.idf,
      tfNorm: result.tfNorm,
      k1: this.k1,
      b: input.field ? this.bFor(input.field) : this.b,
      fieldBoost: input.field ? this.boostFor(input.field) : 1,
      queryBoost: input.boost ?? 1,
      score: result.score,
      formula: 'idf * tf*(k1+1)/(tf+k1*(1-b+b*dl/avgdl)) * boost',
    };
  }
  scoreBM25F({ fields, docCount, docFreq, boost = 1 }) {
    let weightedTf = 0;
    const parts = [];
    for (const fieldData of fields) {
      const b = this.bFor(fieldData.field);
      const avg = fieldData.avgDocLength > 0 ? fieldData.avgDocLength : 1;
      const lengthNorm = 1 - b + b * (fieldData.docLength / avg);
      const normalized = lengthNorm > 0 ? fieldData.tf / lengthNorm : fieldData.tf;
      const weighted = normalized * this.boostFor(fieldData.field);
      weightedTf += weighted;
      parts.push({
        field: fieldData.field,
        tf: fieldData.tf,
        docLength: fieldData.docLength,
        avgDocLength: fieldData.avgDocLength,
        lengthNorm,
        normalizedTf: normalized,
        fieldBoost: this.boostFor(fieldData.field),
        weightedTf: weighted,
      });
    }
    const idfValue = idf(docCount, docFreq);
    const saturated = (weightedTf * (this.k1 + 1)) / (weightedTf + this.k1);
    const score = idfValue * saturated * boost;
    return { score, idf: idfValue, weightedTf, saturatedTf: saturated, parts };
  }
  explainBM25F(input) {
    const result = this.scoreBM25F(input);
    return {
      term: input.term ?? null,
      docCount: input.docCount,
      docFreq: input.docFreq,
      idf: result.idf,
      weightedTf: result.weightedTf,
      saturatedTf: result.saturatedTf,
      k1: this.k1,
      queryBoost: input.boost ?? 1,
      fields: result.parts,
      score: result.score,
      formula: 'idf * wtf*(k1+1)/(wtf+k1) * boost, wtf=sum(boost_f*tf_f/lenNorm_f)',
    };
  }
}
export function recencyBoost(timestamp, now, halfLifeMs, weight = 1) {
  if (!timestamp || !halfLifeMs || halfLifeMs <= 0) return 0;
  const age = Math.max(0, now - timestamp);
  return weight * Math.pow(0.5, age / halfLifeMs);
}
export function decayScore(timestamp, now, scaleMs, mode = 'exp') {
  const age = Math.max(0, now - (timestamp ?? now));
  if (mode === 'linear') return Math.max(0, 1 - age / scaleMs);
  if (mode === 'gauss') {
    const ratio = age / scaleMs;
    return Math.exp(-0.5 * ratio * ratio);
  }
  return Math.exp(-age / scaleMs);
}
export function popularityBoost(value, weight = 1, cap = Infinity) {
  const v = Math.max(0, Math.min(value ?? 0, cap));
  return weight * Math.log1p(v);
}
export function geoDistanceBoost(distanceKm, weight = 1, scaleKm = 10) {
  if (!Number.isFinite(distanceKm)) return 0;
  return weight * Math.exp(-Math.max(0, distanceKm) / scaleKm);
}
export function haversineKm(lat1, lon1, lat2, lon2) {
  const radius = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * radius * Math.asin(Math.sqrt(a));
}
export function combineScores(scores, mode = 'sum', weights = []) {
  const values = scores.filter((s) => Number.isFinite(s));
  if (values.length === 0) return 0;
  if (mode === 'max') return Math.max(...values);
  if (mode === 'min') return Math.min(...values);
  if (mode === 'product') return values.reduce((acc, v) => acc * v, 1);
  if (mode === 'avg') return values.reduce((a, b) => a + b, 0) / values.length;
  if (mode === 'weighted') {
    return values.reduce((acc, v, i) => acc + v * (weights[i] ?? 1), 0);
  }
  if (mode === 'dis_max') {
    const max = Math.max(...values);
    const rest = values.reduce((a, b) => a + b, 0) - max;
    return max + 0.3 * rest;
  }
  return values.reduce((a, b) => a + b, 0);
}
export function normalizeScores(hits) {
  if (hits.length === 0) return hits;
  const max = Math.max(...hits.map((h) => h.score));
  const min = Math.min(...hits.map((h) => h.score));
  const range = max - min;
  return hits.map((hit) => ({
    ...hit,
    normalizedScore: range === 0 ? 1 : (hit.score - min) / range,
  }));
}
export function reciprocalRankFusion(rankedLists, k = 60) {
  const fused = new Map();
  for (const list of rankedLists) {
    list.forEach((item, index) => {
      const id = typeof item === 'string' ? item : item.id;
      const entry = fused.get(id) ?? { id, score: 0, ranks: [] };
      entry.score += 1 / (k + index + 1);
      entry.ranks.push(index + 1);
      fused.set(id, entry);
    });
  }
  return [...fused.values()].sort((a, b) => b.score - a.score || String(a.id).localeCompare(String(b.id)));
}
export function phraseScore(occurrences, docCount, phraseDocFreq, boost = 1) {
  if (occurrences <= 0) return 0;
  return idf(docCount, Math.max(1, phraseDocFreq)) * (1 + Math.log1p(occurrences)) * boost;
}
export function proximityScore(distance, slop = 0, boost = 1) {
  if (!Number.isFinite(distance)) return 0;
  const excess = Math.max(0, distance - 1 - slop);
  return boost / (1 + excess);
}
export function coordinationFactor(matchedTerms, totalTerms) {
  if (totalTerms <= 0) return 1;
  return matchedTerms / totalTerms;
}
export class ScoreExplanation {
  constructor(description, value, details = []) {
    this.description = description;
    this.value = value;
    this.details = details;
  }
  add(child) {
    this.details.push(child);
    return this;
  }
  total() {
    if (this.details.length === 0) return this.value;
    return this.details.reduce((sum, child) => sum + child.total(), 0);
  }
  toJSON() {
    return {
      description: this.description,
      value: this.value,
      details: this.details.map((d) => (d instanceof ScoreExplanation ? d.toJSON() : d)),
    };
  }
  toString(indent = 0) {
    const pad = '  '.repeat(indent);
    let out = `${pad}${this.value.toFixed(6)} ${this.description}\n`;
    for (const child of this.details) {
      if (child instanceof ScoreExplanation) out += child.toString(indent + 1);
      else out += `${pad}  ${JSON.stringify(child)}\n`;
    }
    return out;
  }
}
export function explainSum(description, children) {
  const explanation = new ScoreExplanation(
    description,
    children.reduce((sum, c) => sum + (c.value ?? c.score ?? 0), 0),
  );
  for (const child of children) {
    if (child instanceof ScoreExplanation) explanation.add(child);
    else {
      explanation.add(new ScoreExplanation(
        child.description ?? child.term ?? 'term',
        child.value ?? child.score ?? 0,
        [child],
      ));
    }
  }
  return explanation;
}
export function applyRankingSignals(baseScore, doc, signals = {}, now = Date.now()) {
  let score = baseScore;
  const applied = [];
  const docBoost = doc.boost ?? doc._boost ?? 1;
  if (docBoost !== 1) {
    score *= docBoost;
    applied.push({ signal: 'docBoost', factor: docBoost, scoreAfter: score });
  }
  if (signals.recency) {
    const { halfLifeMs, weight = 0.5, field = 'timestamp' } = signals.recency;
    const ts = doc[field] ?? doc.timestamp ?? doc.createdAt;
    const bonus = recencyBoost(ts, now, halfLifeMs, weight);
    score += bonus;
    applied.push({ signal: 'recency', bonus, scoreAfter: score });
  }
  if (signals.popularity) {
    const { field = 'popularity', weight = 0.2, cap } = signals.popularity;
    const bonus = popularityBoost(doc[field], weight, cap);
    score += bonus;
    applied.push({ signal: 'popularity', bonus, scoreAfter: score });
  }
  if (signals.geo && doc.lat !== undefined && doc.lon !== undefined) {
    const { lat, lon, weight = 0.5, scaleKm = 10 } = signals.geo;
    const distance = haversineKm(lat, lon, doc.lat, doc.lon);
    const bonus = geoDistanceBoost(distance, weight, scaleKm);
    score += bonus;
    applied.push({ signal: 'geo', distanceKm: distance, bonus, scoreAfter: score });
  }
  if (signals.fieldValue) {
    const { field, weight = 0.1, mode = 'log' } = signals.fieldValue;
    const raw = Number(doc[field] ?? 0);
    const bonus = mode === 'log' ? weight * Math.log1p(Math.max(0, raw)) : weight * raw;
    score += bonus;
    applied.push({ signal: 'fieldValue', field, raw, bonus, scoreAfter: score });
  }
  if (signals.custom) {
    const bonus = signals.custom(doc, baseScore) ?? 0;
    score += bonus;
    applied.push({ signal: 'custom', bonus, scoreAfter: score });
  }
  return { score, applied };
}
