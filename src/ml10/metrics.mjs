import { Counter, levenshtein, ngrams, normalizeText, stem, tokenizeWords } from "./core.mjs";

export function accuracy(yTrue, yPred) {
  if (!yTrue.length) return 0;
  return yTrue.filter((y, i) => y === yPred[i]).length / yTrue.length;
}
export function confusionMatrix(yTrue, yPred, labels = null) {
  const classes = labels || [...new Set([...yTrue, ...yPred])];
  const index = new Map(classes.map((c, i) => [c, i]));
  const matrix = classes.map(() => new Array(classes.length).fill(0));
  yTrue.forEach((y, i) => {
    matrix[index.get(y)][index.get(yPred[i])]++;
  });
  return { labels: classes, matrix };
}
export function precisionRecallF1(yTrue, yPred, options = {}) {
  const labels = options.labels || [...new Set([...yTrue, ...yPred])];
  const perClass = {};
  for (const label of labels) {
    let tp = 0;
    let fp = 0;
    let fn = 0;
    let support = 0;
    yTrue.forEach((y, i) => {
      if (y === label) support++;
      if (y === label && yPred[i] === label) tp++;
      if (y !== label && yPred[i] === label) fp++;
      if (y === label && yPred[i] !== label) fn++;
    });
    const precision = tp + fp ? tp / (tp + fp) : 0;
    const recall = tp + fn ? tp / (tp + fn) : 0;
    const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
    perClass[label] = { precision, recall, f1, support, tp, fp, fn };
  }
  const average = (key, weighted) => {
    if (!weighted) return labels.reduce((s, l) => s + perClass[l][key], 0) / Math.max(1, labels.length);
    const total = labels.reduce((s, l) => s + perClass[l].support, 0) || 1;
    return labels.reduce((s, l) => s + perClass[l][key] * perClass[l].support, 0) / total;
  };
  return {
    perClass,
    macro: { precision: average("precision"), recall: average("recall"), f1: average("f1") },
    weighted: {
      precision: average("precision", true),
      recall: average("recall", true),
      f1: average("f1", true),
    },
    accuracy: accuracy(yTrue, yPred),
  };
}
export function classificationReport(yTrue, yPred) {
  const metrics = precisionRecallF1(yTrue, yPred);
  const lines = ["label precision recall f1 support"];
  for (const [label, values] of Object.entries(metrics.perClass)) {
    lines.push(
      `${label} ${values.precision.toFixed(3)} ${values.recall.toFixed(3)} ${values.f1.toFixed(3)} ${values.support}`,
    );
  }
  lines.push(`accuracy ${metrics.accuracy.toFixed(3)}`);
  lines.push(`macro-f1 ${metrics.macro.f1.toFixed(3)}`);
  return lines.join("\n");
}
export function logLoss(yTrue, probabilities, labels) {
  let total = 0;
  yTrue.forEach((y, i) => {
    const index = labels.indexOf(y);
    const prob = Math.min(1 - 1e-15, Math.max(1e-15, probabilities[i][index] || 0));
    total -= Math.log(prob);
  });
  return yTrue.length ? total / yTrue.length : 0;
}
export function rocAuc(yTrue, scores, positiveLabel = 1) {
  const pairs = yTrue.map((y, i) => ({ y: y === positiveLabel ? 1 : 0, score: scores[i] }));
  const positives = pairs.filter((p) => p.y === 1);
  const negatives = pairs.filter((p) => p.y === 0);
  if (!positives.length || !negatives.length) return 0;
  let wins = 0;
  for (const pos of positives) {
    for (const neg of negatives) {
      if (pos.score > neg.score) wins += 1;
      else if (pos.score === neg.score) wins += 0.5;
    }
  }
  return wins / (positives.length * negatives.length);
}
export function averagePrecision(yTrue, scores, positiveLabel = 1) {
  const sorted = yTrue
    .map((y, i) => ({ y: y === positiveLabel ? 1 : 0, score: scores[i] }))
    .sort((a, b) => b.score - a.score);
  const totalPositives = sorted.filter((x) => x.y).length;
  if (!totalPositives) return 0;
  let tp = 0;
  let sum = 0;
  sorted.forEach((item, i) => {
    if (item.y) {
      tp++;
      sum += tp / (i + 1);
    }
  });
  return sum / totalPositives;
}
function toTokens(value) {
  return Array.isArray(value) ? value : tokenizeWords(value);
}
export function bleuScore(reference, candidate, options = {}) {
  const references = Array.isArray(reference) && reference.length && (Array.isArray(reference[0]) || typeof reference[0] === "string") && options.multiReference
    ? reference.map(toTokens)
    : [toTokens(reference)];
  const cand = toTokens(candidate);
  const maxN = options.maxN ?? 4;
  const weights = options.weights || new Array(maxN).fill(1 / maxN);
  if (!cand.length) return 0;
  let logSum = 0;
  for (let n = 1; n <= maxN; n++) {
    const candGrams = new Counter(ngrams(cand, n).map((g) => g.join("\u0000")));
    const refMax = new Counter();
    for (const ref of references) {
      const refGrams = new Counter(ngrams(ref, n).map((g) => g.join("\u0000")));
      for (const [gram, count] of refGrams.entries()) {
        if (count > refMax.get(gram)) refMax.map.set(gram, count);
      }
    }
    let clipped = 0;
    for (const [gram, count] of candGrams.entries()) clipped += Math.min(count, refMax.get(gram));
    const total = candGrams.total();
    let precision = total ? clipped / total : 0;
    if (precision === 0) {
      if (options.smoothing === false) return 0;
      precision = 1 / (total + 1);
    }
    logSum += (weights[n - 1] || 0) * Math.log(precision);
  }
  const refLength = references
    .map((r) => r.length)
    .sort((a, b) => Math.abs(a - cand.length) - Math.abs(b - cand.length))[0];
  const brevityPenalty = cand.length >= refLength ? 1 : Math.exp(1 - refLength / cand.length);
  return brevityPenalty * Math.exp(logSum);
}
export function corpusBleu(references, candidates, options = {}) {
  const scores = candidates.map((candidate, i) => bleuScore(references[i], candidate, options));
  return scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;
}
export function rougeN(reference, candidate, n = 1) {
  const refGrams = new Counter(ngrams(toTokens(reference), n).map((g) => g.join("\u0000")));
  const candGrams = new Counter(ngrams(toTokens(candidate), n).map((g) => g.join("\u0000")));
  let overlap = 0;
  for (const [gram, count] of candGrams.entries()) overlap += Math.min(count, refGrams.get(gram));
  const precision = candGrams.total() ? overlap / candGrams.total() : 0;
  const recall = refGrams.total() ? overlap / refGrams.total() : 0;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  return { precision, recall, f1, overlap };
}
export function lcsLength(a, b) {
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
    }
  }
  return dp[a.length][b.length];
}
export function rougeL(reference, candidate) {
  const ref = toTokens(reference);
  const cand = toTokens(candidate);
  const lcs = lcsLength(ref, cand);
  const precision = cand.length ? lcs / cand.length : 0;
  const recall = ref.length ? lcs / ref.length : 0;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  return { precision, recall, f1, lcs };
}
export function rouge(reference, candidate) {
  return {
    rouge1: rougeN(reference, candidate, 1),
    rouge2: rougeN(reference, candidate, 2),
    rougeL: rougeL(reference, candidate),
  };
}
export function chrfScore(reference, candidate, options = {}) {
  const maxN = options.maxN ?? 6;
  const beta = options.beta ?? 2;
  const ref = normalizeText(Array.isArray(reference) ? reference.join(" ") : reference);
  const cand = normalizeText(Array.isArray(candidate) ? candidate.join(" ") : candidate);
  let precisionSum = 0;
  let recallSum = 0;
  let orders = 0;
  for (let n = 1; n <= maxN; n++) {
    const refGrams = new Counter();
    const candGrams = new Counter();
    for (let i = 0; i + n <= ref.length; i++) refGrams.increment(ref.slice(i, i + n));
    for (let i = 0; i + n <= cand.length; i++) candGrams.increment(cand.slice(i, i + n));
    if (!refGrams.total() && !candGrams.total()) continue;
    let overlap = 0;
    for (const [gram, count] of candGrams.entries()) overlap += Math.min(count, refGrams.get(gram));
    precisionSum += candGrams.total() ? overlap / candGrams.total() : 0;
    recallSum += refGrams.total() ? overlap / refGrams.total() : 0;
    orders++;
  }
  const precision = orders ? precisionSum / orders : 0;
  const recall = orders ? recallSum / orders : 0;
  if (!precision && !recall) return 0;
  return ((1 + beta * beta) * precision * recall) / (beta * beta * precision + recall);
}
export function meteorLite(reference, candidate, options = {}) {
  const lang = options.lang || "en";
  const ref = toTokens(reference).map((t) => stem(t, lang));
  const cand = toTokens(candidate).map((t) => stem(t, lang));
  const refCounts = new Counter(ref);
  let matches = 0;
  const matchedRefPositions = [];
  const used = new Set();
  cand.forEach((token) => {
    const index = ref.findIndex((r, i) => r === token && !used.has(i));
    if (index >= 0) {
      used.add(index);
      matches++;
      matchedRefPositions.push(index);
    }
  });
  if (!matches) return 0;
  const precision = matches / cand.length;
  const recall = matches / ref.length;
  const fmean = (10 * precision * recall) / (recall + 9 * precision);
  let chunks = 1;
  for (let i = 1; i < matchedRefPositions.length; i++) {
    if (matchedRefPositions[i] !== matchedRefPositions[i - 1] + 1) chunks++;
  }
  const penalty = 0.5 * Math.pow(chunks / matches, 3);
  return fmean * (1 - penalty);
}
export function perplexityFromLogProbs(logProbs) {
  if (!logProbs.length) return Infinity;
  const mean = logProbs.reduce((a, b) => a + b, 0) / logProbs.length;
  return Math.exp(-mean);
}
export function perplexityFromLoss(loss) {
  return Math.exp(loss);
}
export function exactMatch(reference, candidate) {
  const normalize = (x) => normalizeText(Array.isArray(x) ? x.join(" ") : x);
  return normalize(reference) === normalize(candidate) ? 1 : 0;
}
export function tokenF1(reference, candidate) {
  const ref = new Counter(toTokens(reference));
  const cand = new Counter(toTokens(candidate));
  let overlap = 0;
  for (const [token, count] of cand.entries()) overlap += Math.min(count, ref.get(token));
  const precision = cand.total() ? overlap / cand.total() : 0;
  const recall = ref.total() ? overlap / ref.total() : 0;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  return { precision, recall, f1, overlap };
}
export function wordErrorRate(reference, candidate) {
  const ref = toTokens(reference);
  const cand = toTokens(candidate);
  if (!ref.length) return cand.length ? 1 : 0;
  return levenshtein(ref, cand) / ref.length;
}
export function charErrorRate(reference, candidate) {
  const ref = String(reference);
  const cand = String(candidate);
  if (!ref.length) return cand.length ? 1 : 0;
  return levenshtein([...ref], [...cand]) / ref.length;
}
export function spanF1(goldSpans, predictedSpans) {
  const key = (span) => `${span.start}:${span.end}:${span.type || span.label || ""}`;
  const gold = new Set(goldSpans.map(key));
  const predicted = new Set(predictedSpans.map(key));
  let tp = 0;
  for (const item of predicted) if (gold.has(item)) tp++;
  const precision = predicted.size ? tp / predicted.size : 0;
  const recall = gold.size ? tp / gold.size : 0;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  return { precision, recall, f1, tp, fp: predicted.size - tp, fn: gold.size - tp };
}
export function retrievalMetrics(rankedIds, relevantIds, options = {}) {
  const relevant = new Set(relevantIds);
  const k = options.k ?? rankedIds.length;
  const top = rankedIds.slice(0, k);
  const hits = top.filter((id) => relevant.has(id)).length;
  let dcg = 0;
  top.forEach((id, i) => {
    if (relevant.has(id)) dcg += 1 / Math.log2(i + 2);
  });
  let idcg = 0;
  for (let i = 0; i < Math.min(k, relevant.size); i++) idcg += 1 / Math.log2(i + 2);
  const firstRelevant = rankedIds.findIndex((id) => relevant.has(id));
  let apSum = 0;
  let seenHits = 0;
  rankedIds.forEach((id, i) => {
    if (relevant.has(id)) {
      seenHits++;
      apSum += seenHits / (i + 1);
    }
  });
  return {
    precisionAtK: k ? hits / k : 0,
    recallAtK: relevant.size ? hits / relevant.size : 0,
    ndcgAtK: idcg ? dcg / idcg : 0,
    mrr: firstRelevant >= 0 ? 1 / (firstRelevant + 1) : 0,
    averagePrecision: relevant.size ? apSum / relevant.size : 0,
    hits,
  };
}
export function meanReciprocalRank(rankings, relevantSets) {
  if (!rankings.length) return 0;
  const total = rankings.reduce((sum, ranking, i) => {
    return sum + retrievalMetrics(ranking, relevantSets[i]).mrr;
  }, 0);
  return total / rankings.length;
}
export function calibrationError(probabilities, outcomes, bins = 10) {
  const bucketData = Array.from({ length: bins }, () => ({ count: 0, probSum: 0, outcomeSum: 0 }));
  probabilities.forEach((prob, i) => {
    const bucket = Math.min(bins - 1, Math.floor(prob * bins));
    bucketData[bucket].count++;
    bucketData[bucket].probSum += prob;
    bucketData[bucket].outcomeSum += outcomes[i];
  });
  let error = 0;
  for (const bucket of bucketData) {
    if (!bucket.count) continue;
    const avgProb = bucket.probSum / bucket.count;
    const avgOutcome = bucket.outcomeSum / bucket.count;
    error += (bucket.count / probabilities.length) * Math.abs(avgProb - avgOutcome);
  }
  return error;
}
export function distinctN(texts, n = 2) {
  const all = [];
  const unique = new Set();
  for (const text of texts) {
    for (const gram of ngrams(toTokens(text), n)) {
      const key = gram.join(" ");
      all.push(key);
      unique.add(key);
    }
  }
  return all.length ? unique.size / all.length : 0;
}
export function selfBleu(texts) {
  if (texts.length < 2) return 0;
  let total = 0;
  texts.forEach((text, i) => {
    const others = texts.filter((_, j) => j !== i);
    total += Math.max(...others.map((other) => bleuScore(other, text)));
  });
  return total / texts.length;
}
