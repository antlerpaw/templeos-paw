import { clamp } from './rng.mjs';
export function coRated(a, b) {
  const pairs = [];
  const [small, big, flip] = a.size <= b.size ? [a, b, false] : [b, a, true];
  for (const [key, va] of small) {
    if (big.has(key)) pairs.push(flip ? [big.get(key), va] : [va, big.get(key)]);
  }
  return pairs;
}
export function cosineSimilarity(a, b, { shrinkage = 0 } = {}) {
  const pairs = coRated(a, b);
  if (!pairs.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (const [x, y] of pairs) { dot += x * y; na += x * x; nb += y * y; }
  if (na === 0 || nb === 0) return 0;
  const sim = dot / (Math.sqrt(na) * Math.sqrt(nb));
  return shrinkage ? sim * (pairs.length / (pairs.length + shrinkage)) : sim;
}
export function pearsonSimilarity(a, b, { shrinkage = 0, minCommon = 2 } = {}) {
  const pairs = coRated(a, b);
  if (pairs.length < minCommon) return 0;
  const n = pairs.length;
  const ma = pairs.reduce((s, p) => s + p[0], 0) / n;
  const mb = pairs.reduce((s, p) => s + p[1], 0) / n;
  let num = 0, da = 0, db = 0;
  for (const [x, y] of pairs) {
    num += (x - ma) * (y - mb);
    da += (x - ma) * (x - ma);
    db += (y - mb) * (y - mb);
  }
  if (da === 0 || db === 0) return 0;
  const sim = num / (Math.sqrt(da) * Math.sqrt(db));
  return shrinkage ? sim * (n / (n + shrinkage)) : sim;
}
export function adjustedCosine(itemA, itemB, userMeans, { shrinkage = 0 } = {}) {
  const pairs = [];
  for (const [user, ra] of itemA) {
    if (itemB.has(user)) {
      const mu = userMeans.get(user) ?? 0;
      pairs.push([ra - mu, itemB.get(user) - mu]);
    }
  }
  if (!pairs.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (const [x, y] of pairs) { dot += x * y; na += x * x; nb += y * y; }
  if (na === 0 || nb === 0) return 0;
  const sim = dot / (Math.sqrt(na) * Math.sqrt(nb));
  return shrinkage ? sim * (pairs.length / (pairs.length + shrinkage)) : sim;
}
export function jaccardSimilarity(setA, setB) {
  if (!setA.size && !setB.size) return 0;
  let inter = 0;
  for (const x of setA) if (setB.has(x)) inter++;
  return inter / (setA.size + setB.size - inter);
}
export function diceSimilarity(setA, setB) {
  if (!setA.size && !setB.size) return 0;
  let inter = 0;
  for (const x of setA) if (setB.has(x)) inter++;
  return (2 * inter) / (setA.size + setB.size);
}
export function overlapCoefficient(setA, setB) {
  const denom = Math.min(setA.size, setB.size);
  if (!denom) return 0;
  let inter = 0;
  for (const x of setA) if (setB.has(x)) inter++;
  return inter / denom;
}
export function euclideanSimilarity(a, b) {
  const pairs = coRated(a, b);
  if (!pairs.length) return 0;
  const dist = Math.sqrt(pairs.reduce((s, [x, y]) => s + (x - y) * (x - y), 0) / pairs.length);
  return 1 / (1 + dist);
}
export function meanSquaredDifferenceSimilarity(a, b) {
  const pairs = coRated(a, b);
  if (!pairs.length) return 0;
  const msd = pairs.reduce((s, [x, y]) => s + (x - y) * (x - y), 0) / pairs.length;
  return 1 / (1 + msd);
}
export function spearmanSimilarity(a, b) {
  const pairs = coRated(a, b);
  if (pairs.length < 2) return 0;
  const rankOf = (vals) => {
    const order = vals.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]);
    const ranks = new Array(vals.length);
    let i = 0;
    while (i < order.length) {
      let j = i;
      while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
      const avg = (i + j) / 2 + 1;
      for (let t = i; t <= j; t++) ranks[order[t][1]] = avg;
      i = j + 1;
    }
    return ranks;
  };
  const ra = rankOf(pairs.map((p) => p[0]));
  const rb = rankOf(pairs.map((p) => p[1]));
  const mapA = new Map(ra.map((v, i) => [i, v]));
  const mapB = new Map(rb.map((v, i) => [i, v]));
  return pearsonSimilarity(mapA, mapB);
}
export function significanceWeight(sim, commonCount, threshold = 50) {
  return sim * Math.min(commonCount, threshold) / threshold;
}
export function simTransform(sim, power = 2) {
  return Math.sign(sim) * Math.pow(Math.abs(sim), power);
}
export const SIMILARITIES = {
  cosine: (a, b, opts) => cosineSimilarity(a, b, opts),
  pearson: (a, b, opts) => pearsonSimilarity(a, b, opts),
  jaccard: (a, b) => jaccardSimilarity(new Set(a.keys()), new Set(b.keys())),
  dice: (a, b) => diceSimilarity(new Set(a.keys()), new Set(b.keys())),
  overlap: (a, b) => overlapCoefficient(new Set(a.keys()), new Set(b.keys())),
  euclidean: (a, b) => euclideanSimilarity(a, b),
  msd: (a, b) => meanSquaredDifferenceSimilarity(a, b),
  spearman: (a, b) => spearmanSimilarity(a, b),
};
export function similarityMatrix(vectors, metric = 'cosine', opts = {}) {
  const ids = [...vectors.keys()];
  const fn = SIMILARITIES[metric];
  if (!fn) throw new Error(`unknown similarity: ${metric}`);
  const matrix = new Map();
  for (const id of ids) matrix.set(id, new Map());
  for (let i = 0; i < ids.length; i++) {
    matrix.get(ids[i]).set(ids[i], 1);
    for (let j = i + 1; j < ids.length; j++) {
      const sim = fn(vectors.get(ids[i]), vectors.get(ids[j]), opts);
      matrix.get(ids[i]).set(ids[j], sim);
      matrix.get(ids[j]).set(ids[i], sim);
    }
  }
  return matrix;
}
export function topNeighbors(simRow, k, { minSim = 0, exclude = null } = {}) {
  return [...simRow.entries()]
    .filter(([id, sim]) => sim > minSim && id !== exclude)
    .sort((a, b) => b[1] - a[1])
    .slice(0, k)
    .map(([id, sim]) => ({ id, sim }));
}
export function denseCosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i];
  }
  return na === 0 || nb === 0 ? 0 : clamp(dot / (Math.sqrt(na) * Math.sqrt(nb)), -1, 1);
}
export function densePearson(a, b) {
  const n = Math.min(a.length, b.length);
  if (n < 2) return 0;
  const ma = a.slice(0, n).reduce((s, x) => s + x, 0) / n;
  const mb = b.slice(0, n).reduce((s, x) => s + x, 0) / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da === 0 || db === 0 ? 0 : num / (Math.sqrt(da) * Math.sqrt(db));
}
