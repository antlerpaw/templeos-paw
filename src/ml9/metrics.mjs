import { mean, std } from './linalg.mjs';
export function rmse(pairs) {
  if (!pairs.length) return 0;
  return Math.sqrt(mean(pairs.map(([actual, pred]) => (actual - pred) ** 2)));
}
export function mae(pairs) {
  if (!pairs.length) return 0;
  return mean(pairs.map(([actual, pred]) => Math.abs(actual - pred)));
}
export function mse(pairs) {
  if (!pairs.length) return 0;
  return mean(pairs.map(([actual, pred]) => (actual - pred) ** 2));
}
export function ratingMetrics(pairs) {
  const errors = pairs.map(([a, p]) => a - p);
  return {
    n: pairs.length, rmse: rmse(pairs), mae: mae(pairs), mse: mse(pairs),
    bias: mean(errors), errorStd: std(errors),
    within05: pairs.length ? pairs.filter(([a, p]) => Math.abs(a - p) <= 0.5).length / pairs.length : 0,
    within1: pairs.length ? pairs.filter(([a, p]) => Math.abs(a - p) <= 1).length / pairs.length : 0,
  };
}
export function precisionAtK(recommended, relevant, k = 10) {
  if (k <= 0) return 0;
  const top = recommended.slice(0, k);
  const hits = top.filter((i) => relevant.has(i)).length;
  return hits / k;
}
export function recallAtK(recommended, relevant, k = 10) {
  if (!relevant.size) return 0;
  const top = recommended.slice(0, k);
  const hits = top.filter((i) => relevant.has(i)).length;
  return hits / relevant.size;
}
export function f1AtK(recommended, relevant, k = 10) {
  const p = precisionAtK(recommended, relevant, k);
  const r = recallAtK(recommended, relevant, k);
  return p + r === 0 ? 0 : (2 * p * r) / (p + r);
}
export function hitRateAtK(recommended, relevant, k = 10) {
  return recommended.slice(0, k).some((i) => relevant.has(i)) ? 1 : 0;
}
export function dcgAtK(recommended, relevance, k = 10) {
  let total = 0;
  const top = recommended.slice(0, k);
  top.forEach((item, idx) => {
    const rel = typeof relevance === 'function' ? relevance(item) : (relevance.get(item) ?? 0);
    total += (Math.pow(2, rel) - 1) / Math.log2(idx + 2);
  });
  return total;
}
export function idealDcgAtK(relevance, k = 10) {
  const rels = relevance instanceof Map ? [...relevance.values()] : [...relevance];
  const sorted = rels.filter((r) => r > 0).sort((a, b) => b - a).slice(0, k);
  return sorted.reduce((s, rel, idx) => s + (Math.pow(2, rel) - 1) / Math.log2(idx + 2), 0);
}
export function ndcgAtK(recommended, relevance, k = 10) {
  const relMap = relevance instanceof Set
    ? new Map([...relevance].map((i) => [i, 1]))
    : relevance;
  const ideal = idealDcgAtK(relMap, k);
  return ideal === 0 ? 0 : dcgAtK(recommended, relMap, k) / ideal;
}
export function averagePrecision(recommended, relevant, k = Infinity) {
  if (!relevant.size) return 0;
  let hits = 0, sum = 0;
  const top = recommended.slice(0, k);
  top.forEach((item, idx) => {
    if (relevant.has(item)) {
      hits++;
      sum += hits / (idx + 1);
    }
  });
  return sum / Math.min(relevant.size, k === Infinity ? relevant.size : k);
}
export function reciprocalRank(recommended, relevant) {
  for (let i = 0; i < recommended.length; i++) {
    if (relevant.has(recommended[i])) return 1 / (i + 1);
  }
  return 0;
}
export function rankBiasedPrecision(recommended, relevant, persistence = 0.9) {
  let total = 0;
  recommended.forEach((item, idx) => {
    if (relevant.has(item)) total += Math.pow(persistence, idx);
  });
  return (1 - persistence) * total;
}
export function auc(scores, labels) {
  const pos = [], neg = [];
  scores.forEach((s, i) => (labels[i] ? pos : neg).push(s));
  if (!pos.length || !neg.length) return 0.5;
  let wins = 0;
  for (const p of pos) {
    for (const n of neg) wins += p > n ? 1 : p === n ? 0.5 : 0;
  }
  return wins / (pos.length * neg.length);
}
export function logLoss(probs, labels, eps = 1e-15) {
  if (!probs.length) return 0;
  return -mean(probs.map((p, i) => {
    const q = Math.min(1 - eps, Math.max(eps, p));
    return labels[i] ? Math.log(q) : Math.log(1 - q);
  }));
}
export function catalogCoverage(allRecommendations, catalogSize) {
  const seen = new Set();
  for (const list of allRecommendations) for (const item of list) seen.add(item);
  return catalogSize ? seen.size / catalogSize : 0;
}
export function userCoverage(allRecommendations) {
  if (!allRecommendations.length) return 0;
  return allRecommendations.filter((l) => l.length > 0).length / allRecommendations.length;
}
export function intraListDiversity(recommended, similarityFn) {
  if (recommended.length < 2) return 0;
  let sum = 0, count = 0;
  for (let i = 0; i < recommended.length; i++) {
    for (let j = i + 1; j < recommended.length; j++) {
      sum += 1 - similarityFn(recommended[i], recommended[j]);
      count++;
    }
  }
  return count ? sum / count : 0;
}
export function novelty(recommended, popularity, totalUsers) {
  if (!recommended.length) return 0;
  return mean(recommended.map((item) => {
    const p = (popularity.get(item) ?? 0) / Math.max(1, totalUsers);
    return p > 0 ? -Math.log2(p) : Math.log2(Math.max(2, totalUsers));
  }));
}
export function serendipity(recommended, relevant, expectedItems) {
  if (!recommended.length) return 0;
  const hits = recommended.filter((i) => relevant.has(i) && !expectedItems.has(i)).length;
  return hits / recommended.length;
}
export function giniCoefficient(counts) {
  const sorted = [...counts].sort((a, b) => a - b);
  const n = sorted.length;
  const total = sorted.reduce((s, x) => s + x, 0);
  if (!n || total === 0) return 0;
  let weighted = 0;
  sorted.forEach((x, i) => { weighted += (i + 1) * x; });
  return (2 * weighted) / (n * total) - (n + 1) / n;
}
export function popularityBias(allRecommendations, popularity) {
  const flat = allRecommendations.flat();
  if (!flat.length) return 0;
  return mean(flat.map((i) => popularity.get(i) ?? 0));
}
export function longTailShare(allRecommendations, popularity, headFraction = 0.2) {
  const sortedItems = [...popularity.entries()].sort((a, b) => b[1] - a[1]);
  const headSize = Math.ceil(sortedItems.length * headFraction);
  const head = new Set(sortedItems.slice(0, headSize).map(([i]) => i));
  const flat = allRecommendations.flat();
  if (!flat.length) return 0;
  return flat.filter((i) => !head.has(i)).length / flat.length;
}
export function rankingMetrics(recommended, relevant, k = 10, relevanceMap = null) {
  const relMap = relevanceMap ?? new Map([...relevant].map((i) => [i, 1]));
  return {
    [`precision@${k}`]: precisionAtK(recommended, relevant, k),
    [`recall@${k}`]: recallAtK(recommended, relevant, k),
    [`f1@${k}`]: f1AtK(recommended, relevant, k),
    [`ndcg@${k}`]: ndcgAtK(recommended, relMap, k),
    [`hitRate@${k}`]: hitRateAtK(recommended, relevant, k),
    map: averagePrecision(recommended, relevant, k),
    mrr: reciprocalRank(recommended, relevant),
    rbp: rankBiasedPrecision(recommended, relevant),
  };
}
export function aggregateRankingMetrics(perUser, ks = [5, 10, 20]) {
  const out = { users: perUser.length };
  for (const k of ks) {
    out[`precision@${k}`] = mean(perUser.map((u) => precisionAtK(u.recommended, u.relevant, k)));
    out[`recall@${k}`] = mean(perUser.map((u) => recallAtK(u.recommended, u.relevant, k)));
    out[`f1@${k}`] = mean(perUser.map((u) => f1AtK(u.recommended, u.relevant, k)));
    out[`ndcg@${k}`] = mean(perUser.map((u) => ndcgAtK(u.recommended, u.relevanceMap ?? u.relevant, k)));
    out[`hitRate@${k}`] = mean(perUser.map((u) => hitRateAtK(u.recommended, u.relevant, k)));
  }
  out.map = mean(perUser.map((u) => averagePrecision(u.recommended, u.relevant)));
  out.mrr = mean(perUser.map((u) => reciprocalRank(u.recommended, u.relevant)));
  out.rbp = mean(perUser.map((u) => rankBiasedPrecision(u.recommended, u.relevant)));
  return out;
}
export function kendallTau(a, b) {
  const n = Math.min(a.length, b.length);
  let concordant = 0, discordant = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const da = Math.sign(a[i] - a[j]);
      const db = Math.sign(b[i] - b[j]);
      if (da * db > 0) concordant++;
      else if (da * db < 0) discordant++;
    }
  }
  const total = concordant + discordant;
  return total ? (concordant - discordant) / total : 0;
}
export function spearmanCorrelation(a, b) {
  const rank = (xs) => {
    const order = xs.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]);
    const ranks = new Array(xs.length);
    order.forEach(([, i], r) => { ranks[i] = r; });
    return ranks;
  };
  const ra = rank(a), rb = rank(b);
  const n = a.length;
  const ma = mean(ra), mb = mean(rb);
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) {
    num += (ra[i] - ma) * (rb[i] - mb);
    da += (ra[i] - ma) ** 2;
    db += (rb[i] - mb) ** 2;
  }
  return da === 0 || db === 0 ? 0 : num / Math.sqrt(da * db);
}
export function calibrationError(probs, labels, bins = 10) {
  const bucket = Array.from({ length: bins }, () => ({ sumP: 0, sumY: 0, n: 0 }));
  probs.forEach((p, i) => {
    const idx = Math.min(bins - 1, Math.floor(p * bins));
    bucket[idx].sumP += p;
    bucket[idx].sumY += labels[i];
    bucket[idx].n++;
  });
  let ece = 0;
  for (const b of bucket) {
    if (!b.n) continue;
    ece += (b.n / probs.length) * Math.abs(b.sumP / b.n - b.sumY / b.n);
  }
  return ece;
}
export function confusionAtThreshold(scores, labels, threshold = 0.5) {
  let tp = 0, fp = 0, tn = 0, fn = 0;
  scores.forEach((s, i) => {
    const pred = s >= threshold ? 1 : 0;
    if (pred && labels[i]) tp++;
    else if (pred && !labels[i]) fp++;
    else if (!pred && labels[i]) fn++;
    else tn++;
  });
  return {
    tp, fp, tn, fn,
    accuracy: (tp + tn) / Math.max(1, scores.length),
    precision: tp + fp ? tp / (tp + fp) : 0,
    recall: tp + fn ? tp / (tp + fn) : 0,
    specificity: tn + fp ? tn / (tn + fp) : 0,
  };
}
