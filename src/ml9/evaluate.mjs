import { Ratings, kFoldIndices } from './data.mjs';
import { ratingMetrics, aggregateRankingMetrics, catalogCoverage, intraListDiversity, novelty, giniCoefficient, popularityBias, longTailShare } from './metrics.mjs';
import { mean, std } from './linalg.mjs';
import { Rng } from './rng.mjs';
export function evaluateRatingModel(model, testRatings) {
  const records = testRatings instanceof Ratings ? testRatings.records : testRatings;
  const pairs = records.map((r) => [r.rating, model.predict(r.user, r.item)]);
  return ratingMetrics(pairs);
}
export function relevantItemsFor(testRatings, { threshold = 4 } = {}) {
  const records = testRatings instanceof Ratings ? testRatings.records : testRatings;
  const relevant = new Map();
  const relevanceMap = new Map();
  for (const r of records) {
    if (!relevanceMap.has(r.user)) relevanceMap.set(r.user, new Map());
    relevanceMap.get(r.user).set(r.item, Math.max(0, r.rating - threshold + 1));
    if (r.rating >= threshold) {
      if (!relevant.has(r.user)) relevant.set(r.user, new Set());
      relevant.get(r.user).add(r.item);
    }
  }
  return { relevant, relevanceMap };
}
export function evaluateRankingModel(model, trainRatings, testRatings, { ks = [5, 10, 20], threshold = 4, maxK = null, similarityFn = null } = {}) {
  const { relevant, relevanceMap } = relevantItemsFor(testRatings, { threshold });
  const limit = maxK ?? Math.max(...ks);
  const perUser = [];
  const allRecs = [];
  for (const [user, rel] of relevant) {
    if (!rel.size) continue;
    const recommended = model.recommend(user, limit).map((r) => r.item);
    perUser.push({ user, recommended, relevant: rel, relevanceMap: relevanceMap.get(user) });
    allRecs.push(recommended.slice(0, Math.max(...ks)));
  }
  const metrics = aggregateRankingMetrics(perUser, ks);
  const train = trainRatings instanceof Ratings ? trainRatings : new Ratings(trainRatings);
  metrics.coverage = catalogCoverage(allRecs, train.numItems);
  const popularity = new Map(train.items.toId.map((i) => [i, train.itemCount(i)]));
  metrics.popularityBias = popularityBias(allRecs, popularity);
  metrics.longTailShare = longTailShare(allRecs, popularity);
  metrics.novelty = mean(allRecs.map((list) => novelty(list, popularity, train.numUsers)));
  const recCounts = new Map(train.items.toId.map((i) => [i, 0]));
  for (const list of allRecs) for (const item of list) recCounts.set(item, (recCounts.get(item) ?? 0) + 1);
  metrics.gini = giniCoefficient([...recCounts.values()]);
  if (similarityFn) {
    metrics.diversity = mean(allRecs.map((list) => intraListDiversity(list, similarityFn)));
  }
  return { metrics, perUser };
}
export function evaluateModel(model, trainRatings, testRatings, opts = {}) {
  const rating = typeof model.predict === 'function' ? evaluateRatingModel(model, testRatings) : null;
  const { metrics: ranking } = evaluateRankingModel(model, trainRatings, testRatings, opts);
  return { rating, ranking };
}
export function crossValidate(modelFactory, ratings, { folds = 5, seed = 42, ks = [10], threshold = 4, fitExtra = null } = {}) {
  const data = ratings instanceof Ratings ? ratings : new Ratings(ratings);
  const foldIdx = kFoldIndices(data.size, folds, seed);
  const results = [];
  for (let f = 0; f < folds; f++) {
    const train = new Ratings(foldIdx[f].train.map((i) => data.records[i]));
    const test = new Ratings(foldIdx[f].test.map((i) => data.records[i]));
    const model = modelFactory(f);
    if (fitExtra) model.fit(train, fitExtra);
    else model.fit(train);
    const evaluation = evaluateModel(model, train, test, { ks, threshold });
    results.push({ fold: f, trainSize: train.size, testSize: test.size, ...evaluation });
  }
  const summarize = (getter) => {
    const values = results.map(getter).filter((v) => typeof v === 'number' && Number.isFinite(v));
    return { mean: mean(values), std: std(values), values };
  };
  const summary = {
    folds,
    rmse: summarize((r) => r.rating?.rmse),
    mae: summarize((r) => r.rating?.mae),
  };
  for (const k of ks) {
    summary[`precision@${k}`] = summarize((r) => r.ranking[`precision@${k}`]);
    summary[`recall@${k}`] = summarize((r) => r.ranking[`recall@${k}`]);
    summary[`ndcg@${k}`] = summarize((r) => r.ranking[`ndcg@${k}`]);
  }
  summary.map = summarize((r) => r.ranking.map);
  summary.mrr = summarize((r) => r.ranking.mrr);
  summary.coverage = summarize((r) => r.ranking.coverage);
  return { results, summary };
}
export function leaveOneOutEvaluate(modelFactory, ratings, { ks = [10], threshold = 1 } = {}) {
  const data = ratings instanceof Ratings ? ratings : new Ratings(ratings);
  const perUser = [];
  let se = 0, ae = 0, n = 0;
  for (const user of data.users.toId) {
    const rs = data.userRatings(user);
    if (rs.length < 2) continue;
    const sorted = [...rs].sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0));
    const held = sorted[sorted.length - 1];
    const train = new Ratings(data.records.filter((r) => r !== held));
    const model = modelFactory();
    model.fit(train);
    if (typeof model.predict === 'function') {
      const err = held.rating - model.predict(user, held.item);
      se += err * err;
      ae += Math.abs(err);
      n++;
    }
    const recommended = model.recommend(user, Math.max(...ks)).map((r) => r.item);
    perUser.push({ user, recommended, relevant: new Set([held.item]) });
  }
  return {
    users: perUser.length,
    rmse: n ? Math.sqrt(se / n) : 0,
    mae: n ? ae / n : 0,
    ranking: aggregateRankingMetrics(perUser, ks),
  };
}
export function gridSearch(modelFactory, paramGrid, trainRatings, testRatings, { metric = 'rmse', ks = [10], threshold = 4 } = {}) {
  const keys = Object.keys(paramGrid);
  const combos = [];
  const build = (idx, current) => {
    if (idx === keys.length) { combos.push({ ...current }); return; }
    for (const value of paramGrid[keys[idx]]) {
      current[keys[idx]] = value;
      build(idx + 1, current);
    }
  };
  build(0, {});
  const lowerIsBetter = ['rmse', 'mae', 'mse'].includes(metric);
  const results = combos.map((params) => {
    const model = modelFactory(params);
    model.fit(trainRatings);
    const evaluation = evaluateModel(model, trainRatings, testRatings, { ks, threshold });
    const value = metric in (evaluation.rating ?? {})
      ? evaluation.rating[metric]
      : evaluation.ranking[metric];
    return { params, value, evaluation };
  });
  results.sort((a, b) => (lowerIsBetter ? a.value - b.value : b.value - a.value));
  return { best: results[0], results };
}
export function randomSearch(modelFactory, paramSampler, trainRatings, testRatings, { trials = 10, seed = 42, metric = 'rmse', ks = [10] } = {}) {
  const rng = new Rng(seed);
  const lowerIsBetter = ['rmse', 'mae', 'mse'].includes(metric);
  const results = [];
  for (let t = 0; t < trials; t++) {
    const params = paramSampler(rng, t);
    const model = modelFactory(params);
    model.fit(trainRatings);
    const evaluation = evaluateModel(model, trainRatings, testRatings, { ks });
    const value = metric in (evaluation.rating ?? {}) ? evaluation.rating[metric] : evaluation.ranking[metric];
    results.push({ params, value, evaluation });
  }
  results.sort((a, b) => (lowerIsBetter ? a.value - b.value : b.value - a.value));
  return { best: results[0], results };
}
export function compareModels(namedFactories, trainRatings, testRatings, opts = {}) {
  const rows = [];
  for (const [name, factory] of Object.entries(namedFactories)) {
    const started = Date.now();
    const model = factory();
    if (opts.fitExtra) model.fit(trainRatings, opts.fitExtra);
    else model.fit(trainRatings);
    const fitMs = Date.now() - started;
    const evaluation = evaluateModel(model, trainRatings, testRatings, opts);
    rows.push({ name, fitMs, rating: evaluation.rating, ranking: evaluation.ranking });
  }
  rows.sort((a, b) => (a.rating?.rmse ?? Infinity) - (b.rating?.rmse ?? Infinity));
  return rows;
}
export function bootstrapMetricCi(perUser, metricFn, { samples = 500, seed = 42, alpha = 0.05 } = {}) {
  const rng = new Rng(seed);
  if (!perUser.length) return { mean: 0, low: 0, high: 0 };
  const point = mean(perUser.map(metricFn));
  const estimates = [];
  for (let s = 0; s < samples; s++) {
    const resampled = Array.from({ length: perUser.length }, () => rng.choice(perUser));
    estimates.push(mean(resampled.map(metricFn)));
  }
  estimates.sort((a, b) => a - b);
  const low = estimates[Math.floor((alpha / 2) * samples)];
  const high = estimates[Math.min(samples - 1, Math.floor((1 - alpha / 2) * samples))];
  return { mean: point, low, high, std: std(estimates) };
}
export function pairedPermutationTest(valuesA, valuesB, { permutations = 1000, seed = 42 } = {}) {
  const rng = new Rng(seed);
  const n = Math.min(valuesA.length, valuesB.length);
  const diffs = Array.from({ length: n }, (_, i) => valuesA[i] - valuesB[i]);
  const observed = Math.abs(mean(diffs));
  let extreme = 0;
  for (let p = 0; p < permutations; p++) {
    const flipped = diffs.map((d) => (rng.bool() ? d : -d));
    if (Math.abs(mean(flipped)) >= observed) extreme++;
  }
  return { meanDiff: mean(diffs), pValue: (extreme + 1) / (permutations + 1) };
}
export function temporalEvaluate(modelFactory, ratings, { splits = 3, ks = [10], threshold = 4 } = {}) {
  const data = ratings instanceof Ratings ? ratings : new Ratings(ratings);
  const sorted = [...data.records].sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0));
  const results = [];
  for (let s = 1; s <= splits; s++) {
    const cut = Math.floor(sorted.length * (s / (splits + 1)));
    const nextCut = Math.floor(sorted.length * ((s + 1) / (splits + 1)));
    const train = new Ratings(sorted.slice(0, cut));
    const test = new Ratings(sorted.slice(cut, nextCut));
    const model = modelFactory(s);
    model.fit(train);
    results.push({ split: s, trainSize: train.size, testSize: test.size, ...evaluateModel(model, train, test, { ks, threshold }) });
  }
  return {
    results,
    meanRmse: mean(results.map((r) => r.rating?.rmse ?? 0)),
    meanNdcg: mean(results.map((r) => r.ranking[`ndcg@${ks[0]}`] ?? 0)),
  };
}
