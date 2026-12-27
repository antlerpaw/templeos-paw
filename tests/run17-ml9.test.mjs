import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as ml9 from '../src/ml9/index.mjs';
const {
  Rng, Ratings, generateSynthetic, generateImplicitEvents, trainTestSplit,
  cosineSimilarity, pearsonSimilarity, jaccardSimilarity,
  UserKNN, ItemKNN, SlopeOne, BaselineModel,
  MatrixFactorization, ALSExplicit, ALSImplicit, SVDPlusPlus,
  TfidfVectorizer, BM25, ContentRecommender, tokenize,
  WeightedHybrid, RankFusionHybrid, SwitchingHybrid, StackingHybrid,
  reciprocalRankFusion, mmrRerank,
  PopularityModel, TrendingModel, ColdStartHandler, DemographicModel,
  rmse, mae, precisionAtK, recallAtK, ndcgAtK, averagePrecision, catalogCoverage,
  intraListDiversity, auc, giniCoefficient,
  evaluateModel, crossValidate, gridSearch, compareModels,
  BPRModel, WARPModel,
  MarkovChain, SessionKNN, GRULite, FPMCModel,
  twoProportionZTest, welchTTest, requiredSampleSize, ABTestSimulator,
  EpsilonGreedyBandit, UCBBandit, ThompsonBandit, simulateBandit, bayesianAbTest,
  createCheckpoint, restoreCheckpoint, checkpointToJson, summarizeCheckpoint,
  RecommenderSystem, quickTrainAndEvaluate,
} = ml9;
const synth = generateSynthetic({ numUsers: 60, numItems: 50, ratingsPerUser: 18, seed: 42 });
const { train, test: testSet } = trainTestSplit(synth.ratings, { testRatio: 0.2, seed: 1, perUser: true });
test('rng deterministic and distributions sane', () => {
  const a = new Rng(7);
  const b = new Rng(7);
  assert.deepEqual([a.next(), a.next(), a.int(100)], [b.next(), b.next(), b.int(100)]);
  const rng = new Rng(3);
  const samples = Array.from({ length: 4000 }, () => rng.gaussian(5, 2));
  const mean = samples.reduce((s, x) => s + x, 0) / samples.length;
  assert.ok(Math.abs(mean - 5) < 0.2);
  assert.equal(new Rng(1).shuffle([1, 2, 3]).length, 3);
  assert.ok(new Rng(1).beta(2, 2) > 0);
});
test('synthetic data reproducible with seed and has structure', () => {
  const again = generateSynthetic({ numUsers: 60, numItems: 50, ratingsPerUser: 18, seed: 42 });
  assert.equal(again.records.length, synth.records.length);
  assert.deepEqual(again.records[0], synth.records[0]);
  assert.ok(synth.ratings.numUsers === 60);
  assert.ok(synth.items.length === 50);
  assert.ok(synth.sequences.length === 60);
  const stats = synth.ratings.stats();
  assert.ok(stats.density > 0 && stats.density < 1);
  assert.ok(stats.globalMean > 1 && stats.globalMean < 5);
});
test('similarity functions', () => {
  const a = new Map([['x', 5], ['y', 3], ['z', 1]]);
  const b = new Map([['x', 5], ['y', 3], ['z', 1]]);
  const c = new Map([['x', 1], ['y', 3], ['z', 5]]);
  assert.ok(Math.abs(cosineSimilarity(a, b) - 1) < 1e-9);
  assert.ok(Math.abs(pearsonSimilarity(a, b) - 1) < 1e-9);
  assert.ok(pearsonSimilarity(a, c) < -0.99);
  assert.equal(jaccardSimilarity(new Set([1, 2]), new Set([2, 3])), 1 / 3);
  assert.ok(Math.abs(pearsonSimilarity(a, b, { shrinkage: 10 })) < 1);
});
test('user and item kNN predict and recommend', () => {
  const userKnn = new UserKNN({ k: 15, metric: 'pearson' }).fit(train);
  const itemKnn = new ItemKNN({ k: 15 }).fit(train);
  for (const model of [userKnn, itemKnn]) {
    const recs = model.recommend('u0', 10);
    assert.equal(recs.length, 10);
    assert.ok(recs[0].score >= recs[9].score);
    const seen = train.userItems('u0');
    assert.ok(recs.every((r) => !seen.has(r.item)));
    const pred = model.predict('u0', recs[0].item);
    assert.ok(pred >= 1 && pred <= 5);
    const evaluation = evaluateModel(model, train, testSet, { ks: [10] });
    assert.ok(evaluation.rating.rmse < 1.6, `rmse ${evaluation.rating.rmse}`);
  }
  assert.ok(itemKnn.similarItems('i0', 5).length > 0);
  assert.ok(userKnn.explain('u0', 'i0').neighbors !== undefined);
  const cosineKnn = new UserKNN({ k: 10, metric: 'cosine' }).fit(train);
  assert.ok(cosineKnn.recommend('u1', 5).length === 5);
});
test('slope one and baseline', () => {
  const slope = new SlopeOne().fit(train);
  const baseline = new BaselineModel().fit(train);
  assert.ok(slope.recommend('u0', 5).length === 5);
  assert.ok(baseline.predict('u0', 'i0') >= 1);
  assert.ok(evaluateModel(baseline, train, testSet).rating.rmse < 1.6);
});
test('matrix factorization SGD learns and beats global mean', () => {
  const mf = new MatrixFactorization({ factors: 16, epochs: 40, lr: 0.01, reg: 0.02, seed: 42 })
    .fit(train, { validation: testSet });
  assert.equal(mf.history.length, 40);
  assert.ok(mf.history[39].trainRmse < mf.history[0].trainRmse);
  const evaluation = evaluateModel(mf, train, testSet, { ks: [10] });
  assert.ok(evaluation.rating.rmse < 1.3, `mf rmse ${evaluation.rating.rmse}`);
  assert.equal(mf.recommend('u0', 10).length, 10);
  assert.ok(mf.similarItems('i0', 5).length === 5);
  const folded = mf.foldInUser([{ item: 'i0', rating: 5 }, { item: 'i1', rating: 1 }, { item: 'i2', rating: 5 }]);
  assert.ok(folded.predict('i3') >= 1 && folded.predict('i3') <= 5);
  assert.equal(mf.predict('unknown-user', 'unknown-item'), mf.mu);
});
test('ALS explicit and SVD++', () => {
  const als = new ALSExplicit({ factors: 12, iterations: 12, reg: 0.05 }).fit(train);
  assert.ok(als.history[11].trainRmse < als.history[0].trainRmse);
  assert.ok(evaluateModel(als, train, testSet).rating.rmse < 1.4);
  assert.equal(als.recommend('u0', 10).length, 10);
  const svdpp = new SVDPlusPlus({ factors: 8, epochs: 10 }).fit(train);
  assert.ok(svdpp.history[9].trainRmse < svdpp.history[0].trainRmse);
  assert.equal(svdpp.recommend('u0', 5).length, 5);
});
test('ALS implicit with confidence', () => {
  const { events } = generateImplicitEvents({ numUsers: 50, numItems: 40, eventsPerUser: 20, seed: 7 });
  const als = new ALSImplicit({ factors: 16, iterations: 10, alpha: 40 }).fit(events);
  assert.equal(als.history.length, 10);
  assert.ok(als.history[9].loss < als.history[0].loss);
  const recs = als.recommend('u0', 10);
  assert.equal(recs.length, 10);
  assert.ok(als.similarItems('i0', 5).length === 5);
  const folded = als.foldInUser([{ item: 'i0', count: 5 }, { item: 'i1', count: 3 }]);
  assert.equal(folded.recommend(5).length, 5);
  assert.ok(als.confidence(0) === 1 && als.confidence(2) === 81);
});
test('tf-idf and content-based recommender', () => {
  assert.deepEqual(tokenize('The Quick, brown FOX!'), ['quick', 'brown', 'fox']);
  const vectorizer = new TfidfVectorizer({ ngramRange: [1, 2] });
  const vecs = vectorizer.fitTransform(['cat dog cat', 'dog bird', 'fish water fish']);
  assert.ok(vecs[0].dot(vecs[1]) > 0);
  assert.ok(Math.abs(vecs[0].norm() - 1) < 1e-9);
  const bm25 = new BM25().fit(['cat dog cat', 'dog bird', 'fish water']);
  assert.equal(bm25.search('cat', 1)[0].index, 0);
  const content = new ContentRecommender().fit(synth.items, train);
  assert.equal(content.recommend('u0', 10).length, 10);
  assert.ok(content.similarItems('i0', 5).length === 5);
  assert.ok(content.recommendFromText('action cloud river', 5).length === 5);
  assert.ok(content.topProfileTerms('u0', 5).length > 0);
  assert.ok(content.explain('u0', content.recommend('u0', 1)[0].item).terms !== undefined);
});
test('hybrid blending, rank fusion, switching, stacking', () => {
  const mf = new MatrixFactorization({ factors: 12, epochs: 25, seed: 1 }).fit(train);
  const itemKnn = new ItemKNN({ k: 15 }).fit(train);
  const content = new ContentRecommender().fit(synth.items, train);
  const hybrid = new WeightedHybrid([mf, itemKnn, content], { weights: [0.5, 0.3, 0.2] });
  hybrid.data = train;
  assert.equal(hybrid.recommend('u0', 10).length, 10);
  assert.ok(hybrid.predict('u0', 'i0') >= 1);
  const fusion = new RankFusionHybrid([mf, itemKnn], { method: 'rrf' });
  assert.equal(fusion.recommend('u0', 10).length, 10);
  const rrf = reciprocalRankFusion([[{ item: 'a' }, { item: 'b' }], [{ item: 'b' }, { item: 'a' }]]);
  assert.equal(rrf.length, 2);
  const switching = new SwitchingHybrid({ primary: mf, fallback: content, minUserRatings: 5 });
  switching.data = train;
  assert.equal(switching.recommend('u0', 10).length, 10);
  assert.equal(switching.recommend('brand-new', 10).length, 10);
  const stacking = new StackingHybrid([mf, itemKnn]);
  stacking.data = train;
  stacking.fitMeta(testSet.records);
  assert.ok(stacking.coef.length === 2);
  assert.equal(stacking.recommend('u0', 10).length, 10);
  const reranked = mmrRerank(hybrid.recommend('u0', 20), () => 0.5, { lambda: 0.5, n: 10 });
  assert.equal(reranked.length, 10);
});
test('cold start and popularity', () => {
  const popularity = new PopularityModel().fit(train);
  assert.equal(popularity.recommend(null, 10, { excludeSeen: false }).length, 10);
  assert.equal(popularity.trending(5).length, 5);
  const trending = new TrendingModel().fit(train.records);
  assert.equal(trending.recommend('u0', 10).length, 10);
  const content = new ContentRecommender().fit(synth.items, train);
  const handler = new ColdStartHandler({ popularity, content });
  assert.equal(handler.classify('nobody', train), 'new');
  assert.equal(handler.recommendForNewUser(10).length, 10);
  const profile = content.profileFromText('action adventure cloud');
  assert.equal(handler.recommendForNewUser(10, { profile }).length, 10);
  assert.equal(handler.onboardingQuestions(train.items.toId, 5).length, 5);
  const explored = handler.exploreExploit(popularity.recommend('u0', 10), train.items.toId, 10);
  assert.equal(explored.length, 10);
  const segments = new Map(train.users.toId.map((u, i) => [u, i % 2 ? 'a' : 'b']));
  const demographic = new DemographicModel().fit(train, segments);
  assert.equal(demographic.recommend('u0', 10).length, 10);
  assert.equal(demographic.recommendForSegment('a', 10).length, 10);
});
test('metrics correctness on known values', () => {
  assert.ok(Math.abs(rmse([[3, 3], [4, 2]]) - Math.SQRT2) < 1e-9);
  assert.equal(mae([[3, 1], [4, 4]]), 1);
  const relevant = new Set(['a', 'c']);
  assert.equal(precisionAtK(['a', 'b', 'c'], relevant, 2), 0.5);
  assert.equal(recallAtK(['a', 'b', 'c'], relevant, 2), 0.5);
  assert.ok(Math.abs(ndcgAtK(['a', 'c'], relevant, 2) - 1) < 1e-9);
  assert.ok(ndcgAtK(['b', 'a'], relevant, 2) < 1);
  assert.ok(averagePrecision(['a', 'b', 'c'], relevant) > 0.8);
  assert.equal(catalogCoverage([['a', 'b'], ['b', 'c']], 6), 0.5);
  assert.equal(auc([0.9, 0.1], [1, 0]), 1);
  assert.ok(giniCoefficient([0, 0, 0, 10]) > 0.7);
  assert.ok(Math.abs(intraListDiversity(['a', 'b'], () => 0) - 1) < 1e-9);
});
test('cross-validation, grid search, compare', () => {
  const cv = crossValidate(
    () => new MatrixFactorization({ factors: 8, epochs: 12, seed: 5 }),
    synth.ratings, { folds: 3, ks: [10] },
  );
  assert.equal(cv.results.length, 3);
  assert.ok(cv.summary.rmse.mean < 1.5);
  assert.ok(cv.summary['ndcg@10'].mean >= 0);
  const grid = gridSearch(
    (params) => new MatrixFactorization({ epochs: 10, seed: 5, ...params }),
    { factors: [4, 12], reg: [0.01, 0.1] },
    train, testSet,
  );
  assert.equal(grid.results.length, 4);
  assert.ok(grid.best.value <= grid.results[3].value);
  const compared = compareModels({
    mf: () => new MatrixFactorization({ factors: 8, epochs: 10, seed: 5 }),
    baseline: () => new BaselineModel(),
  }, train, testSet);
  assert.equal(compared.length, 2);
});
test('BPR and WARP ranking', () => {
  const bpr = new BPRModel({ factors: 16, epochs: 25, seed: 42 }).fit(train, { threshold: 4 });
  assert.equal(bpr.history.length, 25);
  assert.ok(bpr.history[24].loss < bpr.history[0].loss);
  assert.ok(bpr.history[24].pairwiseAccuracy > 0.5);
  assert.equal(bpr.recommend('u0', 10).length, 10);
  assert.ok(bpr.pairwiseAuc(bpr.positives.slice(0, 30)) > 0.55);
  const warp = new WARPModel({ factors: 12, epochs: 5, seed: 42 }).fit(train, { threshold: 4 });
  assert.equal(warp.recommend('u0', 10).length, 10);
});
test('sequential: markov, session knn, fpmc', () => {
  const sequences = synth.sequences;
  const markov = new MarkovChain({ order: 2, alpha: 0.1 }).fit(sequences);
  const history = sequences[0].items.slice(0, 5);
  assert.equal(markov.predictNext(history, 10).length, 10);
  const dist = markov.distribution(history);
  const totalProb = [...dist.values()].reduce((s, p) => s + p, 0);
  assert.ok(Math.abs(totalProb - 1) < 1e-6);
  assert.ok(Number.isFinite(markov.logLikelihood(sequences.slice(0, 5)).perplexity));
  assert.equal(markov.generate(history, 3, { seed: 1 }).length, 3);
  const sessionKnn = new SessionKNN({ k: 30 }).fit(sequences);
  assert.ok(sessionKnn.recommend(history, 10).length > 0);
  const fpmc = new FPMCModel({ factors: 12, epochs: 8 }).fit(sequences);
  assert.equal(fpmc.recommend(sequences[0].user, history, 10).length, 10);
  assert.ok(fpmc.history[7].loss < fpmc.history[0].loss + 0.5);
});
test('GRU-lite forward and training reduces loss', () => {
  const sequences = synth.sequences.slice(0, 40);
  const gru = new GRULite({ embeddingDim: 12, hiddenDim: 16, epochs: 6, lr: 0.01, seed: 42 }).fit(sequences);
  assert.equal(gru.history.length, 6);
  assert.ok(gru.history[5].loss < gru.history[0].loss, `${gru.history[0].loss} -> ${gru.history[5].loss}`);
  const history = sequences[0].items.slice(0, 5);
  const recs = gru.predictNext(history, 10);
  assert.equal(recs.length, 10);
  const dist = gru.distribution(history);
  const totalProb = [...dist.values()].reduce((s, p) => s + p, 0);
  assert.ok(Math.abs(totalProb - 1) < 1e-6);
  assert.ok(Number.isFinite(gru.perplexity(sequences.slice(0, 3))));
  assert.ok(gru.similarItems(history[0], 5).length === 5);
  assert.equal(gru.hiddenState(history).length, 16);
});
test('A/B test statistics and simulation', () => {
  const z = twoProportionZTest({ successesA: 100, trialsA: 1000, successesB: 140, trialsB: 1000 });
  assert.ok(z.difference > 0 && z.pValue < 0.05 && z.significant);
  const t = welchTTest([1, 2, 3, 4, 5], [3, 4, 5, 6, 7]);
  assert.ok(t.difference === 2);
  const size = requiredSampleSize({ baselineRate: 0.1, minimumDetectableEffect: 0.1 });
  assert.ok(size.perGroup > 1000);
  const sim = new ABTestSimulator({ seed: 42 }).simulate({ users: 20000, rateA: 0.1, rateB: 0.12, days: 7 });
  assert.equal(sim.trialsA + sim.trialsB, 20000);
  assert.equal(sim.daily.length, 7);
  assert.ok(sim.result.difference > 0);
  assert.ok(sim.bayesian.probBWins > 0.9);
  const bayes = bayesianAbTest({ successesA: 100, trialsA: 1000, successesB: 100, trialsB: 1000, samples: 2000 });
  assert.ok(bayes.probBWins > 0.3 && bayes.probBWins < 0.7);
});
test('bandits learn best arm', () => {
  const rates = { a: 0.1, b: 0.3, c: 0.2 };
  for (const bandit of [
    new EpsilonGreedyBandit(['a', 'b', 'c'], { epsilon: 0.1, seed: 1 }),
    new UCBBandit(['a', 'b', 'c']),
    new ThompsonBandit(['a', 'b', 'c'], { seed: 1 }),
  ]) {
    const result = simulateBandit(bandit, rates, { steps: 1500, seed: 9 });
    assert.ok(result.averageReward > 0.2, `${bandit.constructor.name} avg ${result.averageReward}`);
    assert.ok(result.regret < 150);
  }
});
test('checkpoint JSON round-trip for all model types', () => {
  const mf = new MatrixFactorization({ factors: 8, epochs: 10, seed: 2 }).fit(train);
  const itemKnn = new ItemKNN({ k: 10 }).fit(train);
  const bpr = new BPRModel({ factors: 8, epochs: 5, seed: 2 }).fit(train, { threshold: 4 });
  const markov = new MarkovChain({ order: 1 }).fit(synth.sequences);
  const gru = new GRULite({ embeddingDim: 8, hiddenDim: 10, epochs: 2, seed: 2 }).fit(synth.sequences.slice(0, 20));
  const { events } = generateImplicitEvents({ numUsers: 30, numItems: 25, eventsPerUser: 12, seed: 3 });
  const alsImplicit = new ALSImplicit({ factors: 8, iterations: 5 }).fit(events);
  const checkpoint = createCheckpoint(
    { mf, itemKnn, bpr, markov, gru, alsImplicit },
    { metadata: { run: 17 } },
  );
  const json = checkpointToJson(checkpoint);
  const restored = restoreCheckpoint(json);
  assert.equal(restored.metadata.run, 17);
  assert.ok(Math.abs(restored.models.mf.predict('u0', 'i0') - mf.predict('u0', 'i0')) < 1e-9);
  assert.deepEqual(
    restored.models.itemKnn.recommend('u0', 5).map((r) => r.item),
    itemKnn.recommend('u0', 5).map((r) => r.item),
  );
  assert.equal(restored.models.bpr.recommend('u0', 5).length, 5);
  assert.equal(restored.models.markov.predictNext(['i0'], 5).length, 5);
  assert.equal(restored.models.gru.predictNext(['i0', 'i1'], 5).length, 5);
  assert.equal(restored.models.alsImplicit.recommend('u0', 5).length, 5);
  const summary = summarizeCheckpoint(json);
  assert.equal(summary.models.length, 6);
  assert.ok(summary.sizeBytes > 1000);
  assert.throws(() => restoreCheckpoint(json.replace('"run":17', '"run":18')), /checksum/);
});
test('full recommender system facade', () => {
  const system = new RecommenderSystem({ factors: 12, mfEpochs: 20, seed: 42 })
    .fit(train, { items: synth.items, sequences: synth.sequences });
  assert.equal(system.recommend('u0', 10).length, 10);
  assert.equal(system.recommend('brand-new-user', 10).length, 10);
  assert.ok(system.predict('u0', 'i0') >= 1);
  assert.ok(system.explain('u0', 'i0').mf !== undefined);
  assert.equal(system.recommendSequential(synth.sequences[0].items.slice(0, 4), 10).length, 10);
  assert.equal(system.similarItems('i0', 5).length, 5);
  const evaluation = system.evaluate(testSet, { ks: [10] });
  assert.ok(evaluation.rating.rmse < 1.4);
  assert.ok(evaluation.ranking.coverage > 0);
  const restored = RecommenderSystem.restoreCheckpoint(system.checkpoint());
  assert.ok(restored.models.mf);
  const quick = quickTrainAndEvaluate(synth.ratings, { items: synth.items, factors: 8, epochs: 10 });
  assert.ok(quick.evaluation.rating.rmse < 1.5);
});
test('ratings parsing and dedupe', () => {
  const parsed = ml9.parseRatingsCsv('user,item,rating,timestamp\nu1,i1,5,100\nu1,i1,3,200\nu2,i1,4,300');
  assert.equal(parsed.size, 3);
  assert.equal(parsed.dedupe('last').size, 2);
  assert.equal(parsed.dedupe('last').ratingOf('u1', 'i1'), 3);
  assert.ok(ml9.ratingsToCsv(parsed).includes('u1,i1,5,100'));
  const ratings = new Ratings([{ userId: 'x', itemId: 'y', value: 4 }]);
  assert.equal(ratings.ratingOf('x', 'y'), 4);
});
