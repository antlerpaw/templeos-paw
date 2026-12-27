import test from "node:test";
import assert from "node:assert/strict";
import { SeededRNG, deterministicBucket } from "../src/ml14/rng.mjs";
import { cosine, dot, softmax, solveLinear, pearsonCorrelation } from "../src/ml14/linalg.mjs";
import {
  InteractionStore,
  generateLatentFactorData,
  generateClusteredData,
  generateSequentialSessions,
  generateContentCatalog,
  randomSplit,
  temporalSplit,
  leaveOneOutSplit,
  relevantByUser,
  buildBPRTriples,
} from "../src/ml14/dataset.mjs";
import {
  ndcgAtK,
  averagePrecisionAtK,
  precisionAtK,
  recallAtK,
  evaluateRanking,
  rmse,
  auc,
  bootstrapConfidenceInterval,
} from "../src/ml14/metrics.mjs";
import { UserBasedCF, ItemBasedCF, SlopeOne, CooccurrenceRecommender } from "../src/ml14/collaborative.mjs";
import {
  MatrixFactorizationSGD,
  MatrixFactorizationALS,
  ImplicitALS,
  BPRMatrixFactorization,
} from "../src/ml14/matrix-factorization.mjs";
import { MLP, NeuMFLite, DINLite, attentionPooling, multiHeadAttention } from "../src/ml14/deep-lite.mjs";
import {
  MarkovChainRecommender,
  SessionKNN,
  SequentialAttentionRecommender,
  FPMCLite,
  GRUCell,
} from "../src/ml14/sequential.mjs";
import {
  EpsilonGreedyBandit,
  UCB1Bandit,
  ThompsonSamplingBandit,
  LinUCBBandit,
  EXP3Bandit,
  ABTest,
  twoProportionZTest,
  assignVariant,
  simulateBandit,
} from "../src/ml14/bandits.mjs";
import {
  ContentBasedRecommender,
  PopularityRecommender,
  ColdStartHybrid,
  OnboardingScorer,
  TfidfVectorizer,
} from "../src/ml14/cold-start.mjs";
import {
  blendRankings,
  reciprocalRankFusion,
  maximalMarginalRelevance,
  LambdaRankLite,
  applyBusinessRules,
} from "../src/ml14/ranking.mjs";
import {
  createCheckpoint,
  verifyCheckpoint,
  serializeCheckpoint,
  deserializeCheckpoint,
  CheckpointManager,
  EarlyStopping,
} from "../src/ml14/checkpoint.mjs";
import { RecommenderV2 } from "../src/ml14/recommender.mjs";

function clusteredStore() {
  const { records } = generateClusteredData({ users: 60, items: 60, clusters: 4, seed: 5 });
  const store = new InteractionStore();
  store.addMany(records);
  return { records, store };
}

test("seeded RNG is deterministic and distributions stay in range", () => {
  const a = new SeededRNG(42);
  const b = new SeededRNG(42);
  const seqA = Array.from({ length: 20 }, () => a.next());
  const seqB = Array.from({ length: 20 }, () => b.next());
  assert.deepEqual(seqA, seqB);
  const rng = new SeededRNG("osaka");
  for (let i = 0; i < 200; i++) {
    const value = rng.beta(2, 5);
    assert.ok(value >= 0 && value <= 1);
    assert.ok(rng.int(0, 10) >= 0);
  }
  const shuffled = rng.shuffle([1, 2, 3, 4, 5]);
  assert.deepEqual([...shuffled].sort(), [1, 2, 3, 4, 5]);
  assert.equal(deterministicBucket("user-1", 100), deterministicBucket("user-1", 100));
  const state = rng.getState();
  const nextValue = rng.next();
  const restored = SeededRNG.fromState(state);
  assert.equal(restored.next(), nextValue);
});

test("linalg core operations are correct", () => {
  assert.equal(dot([1, 2, 3], [4, 5, 6]), 32);
  assert.ok(Math.abs(cosine([1, 0], [1, 0]) - 1) < 1e-9);
  assert.ok(Math.abs(cosine([1, 0], [0, 1])) < 1e-9);
  const probs = softmax([1, 2, 3]);
  assert.ok(Math.abs(probs.reduce((s, v) => s + v, 0) - 1) < 1e-9);
  assert.ok(probs[2] > probs[0]);
  const solution = solveLinear([[2, 1], [1, 3]], [5, 10]);
  assert.ok(Math.abs(solution[0] - 1) < 1e-6);
  assert.ok(Math.abs(solution[1] - 3) < 1e-6);
  assert.ok(pearsonCorrelation([1, 2, 3], [2, 4, 6]) > 0.99);
});

test("dataset generators and splits are seeded and complete", () => {
  const first = generateLatentFactorData({ users: 20, items: 25, seed: 3 });
  const second = generateLatentFactorData({ users: 20, items: 25, seed: 3 });
  assert.deepEqual(first.records, second.records);
  assert.ok(first.records.length > 20);
  assert.ok(first.records.every((r) => r.rating >= 1 && r.rating <= 5));
  const split = randomSplit(first.records, 0.25, 9);
  assert.equal(split.train.length + split.test.length, first.records.length);
  const temporal = temporalSplit(first.records, 0.2);
  const maxTrain = Math.max(...temporal.train.map((r) => r.timestamp));
  const minTest = Math.min(...temporal.test.map((r) => r.timestamp));
  assert.ok(maxTrain <= minTest);
  const loo = leaveOneOutSplit(first.records, 4);
  assert.equal(loo.train.length + loo.test.length, first.records.length);
  assert.ok(loo.test.length > 0);
});

test("interaction store tracks users, items and popularity", () => {
  const { store } = clusteredStore();
  const stats = store.stats();
  assert.equal(stats.users, 60);
  assert.ok(stats.interactions > 500);
  assert.ok(stats.sparsity > 0 && stats.sparsity < 1);
  const popularity = store.popularity();
  assert.ok(popularity[0].count >= popularity[popularity.length - 1].count);
  const userId = store.users.toId[0];
  assert.ok(store.userHistory(userId).length > 0);
  assert.ok(store.userMean(userId) >= 1);
  const roundTrip = InteractionStore.fromJSON(store.toJSON());
  assert.equal(roundTrip.interactions.length, store.interactions.length);
});

test("ranking metrics match hand-computed values", () => {
  const relevant = new Set(["a", "c"]);
  const recommended = ["a", "b", "c", "d"];
  assert.equal(precisionAtK(recommended, relevant, 2), 0.5);
  assert.equal(recallAtK(recommended, relevant, 4), 1);
  assert.ok(ndcgAtK(["a", "c"], relevant, 2) > 0.99);
  assert.ok(ndcgAtK(recommended, relevant, 4) < ndcgAtK(["a", "c", "b"], relevant, 3));
  const ap = averagePrecisionAtK(recommended, relevant, 4);
  assert.ok(ap > 0.7 && ap <= 1);
  assert.ok(Math.abs(rmse([{ predicted: 3, actual: 3 }, { predicted: 5, actual: 3 }]) - Math.SQRT2) < 1e-9);
  assert.equal(auc([{ predicted: 0.9, actual: 1 }, { predicted: 0.1, actual: 0 }]), 1);
  const evaluation = evaluateRanking(
    new Map([["u1", recommended]]),
    new Map([["u1", relevant]]),
    { ks: [2, 4], catalogSize: 10 },
  );
  assert.equal(evaluation["recall@4"], 1);
  assert.ok(evaluation.coverage > 0);
  const interval = bootstrapConfidenceInterval([1, 2, 3, 4, 5], { iterations: 200, seed: 1 });
  assert.ok(interval.lower <= interval.mean && interval.mean <= interval.upper);
});

test("user-based and item-based CF recommend unseen items", () => {
  const { store } = clusteredStore();
  const userCf = new UserBasedCF({ neighbors: 20 }).fit(store);
  const itemCf = new ItemBasedCF({ neighbors: 20 }).fit(store);
  const userId = store.users.toId[0];
  const seen = store.userItemSet(userId);
  for (const model of [userCf, itemCf]) {
    const recommendations = model.recommend(userId, 10);
    assert.ok(recommendations.length > 0);
    assert.ok(recommendations.every((entry) => !seen.has(entry.itemId)));
    assert.ok(recommendations[0].score >= recommendations[recommendations.length - 1].score);
    const prediction = model.predict(userId, store.items.toId[0]);
    assert.ok(prediction >= 1 && prediction <= 5);
  }
  const similar = itemCf.similarItems(store.items.toId[0], 5);
  assert.ok(Array.isArray(similar));
  assert.ok(userCf.nearestNeighbors(userId, 5).length > 0);
});

test("slope one and cooccurrence produce rankings", () => {
  const { store } = clusteredStore();
  const slope = new SlopeOne().fit(store);
  const cooccurrence = new CooccurrenceRecommender().fit(store);
  const userId = store.users.toId[1];
  assert.ok(slope.recommend(userId, 5).length > 0);
  assert.ok(slope.predict(userId, store.items.toId[0]) >= 1);
  assert.ok(cooccurrence.recommend(userId, 5).length > 0);
  assert.ok(cooccurrence.similarItems(store.items.toId[0], 5).length > 0);
});

test("MF SGD reduces training RMSE and serializes", () => {
  const { records } = generateLatentFactorData({ users: 50, items: 60, density: 0.2, seed: 8 });
  const store = new InteractionStore().addMany(records);
  const model = new MatrixFactorizationSGD({ factors: 12, epochs: 30, seed: 2 }).fit(store);
  assert.ok(model.history.length === 30);
  assert.ok(model.history[model.history.length - 1].rmse < model.history[0].rmse);
  const recommendations = model.recommend(store.users.toId[0], 10);
  assert.equal(recommendations.length, 10);
  const restored = MatrixFactorizationSGD.fromJSON(JSON.parse(JSON.stringify(model.toJSON())));
  assert.ok(Math.abs(restored.predict("u0", "i0") - model.predict("u0", "i0")) < 1e-9);
  const folded = model.foldInUser(store.userHistory("u0"), 30);
  assert.equal(folded.vector.length, 12);
  assert.ok(model.recommendForVector(folded.vector, folded.bias, 5).length === 5);
  assert.ok(model.similarItems("i0", 5).length === 5);
});

test("MF ALS fits and predicts within rating range", () => {
  const { records } = generateLatentFactorData({ users: 40, items: 50, density: 0.2, seed: 6 });
  const store = new InteractionStore().addMany(records);
  const model = new MatrixFactorizationALS({ factors: 10, iterations: 12, seed: 3 }).fit(store);
  assert.ok(model.history[model.history.length - 1].rmse < model.history[0].rmse + 0.5);
  assert.ok(model.history[model.history.length - 1].rmse < 1.2);
  const prediction = model.predict("u0", "i0");
  assert.ok(prediction >= 1 && prediction <= 5);
  assert.equal(model.recommend("u0", 8).length, 8);
  const restored = MatrixFactorizationALS.fromJSON(model.toJSON());
  assert.ok(Math.abs(restored.predict("u1", "i2") - model.predict("u1", "i2")) < 1e-9);
});

test("implicit ALS and BPR learn ranking signal", () => {
  const { store } = clusteredStore();
  const implicit = new ImplicitALS({ factors: 12, iterations: 8, seed: 4 }).fit(store);
  assert.equal(implicit.recommend(store.users.toId[0], 10).length, 10);
  const triples = buildBPRTriples(store.interactions.slice(0, 300), store, 1, 7);
  assert.ok(triples.length > 0);
  const bpr = new BPRMatrixFactorization({ factors: 12, epochs: 20, seed: 4 }).fit(store, triples);
  assert.ok(bpr.history[bpr.history.length - 1].pairwiseAccuracy > 0.55);
  assert.equal(bpr.recommend(store.users.toId[0], 10).length, 10);
});

test("MLP forward/backward and attention pooling work", () => {
  const mlp = new MLP([4, 8, 1], { seed: 1 });
  const output = mlp.forward([0.1, 0.2, 0.3, 0.4], true);
  assert.equal(output.length, 1);
  const gradInput = mlp.backward([0.5], 0.01, 0.001);
  assert.equal(gradInput.length, 4);
  const restored = MLP.fromJSON(mlp.toJSON());
  assert.equal(restored.predict([0.1, 0.2, 0.3, 0.4]).length, 1);
  const attention = attentionPooling([1, 0], [[1, 0], [0, 1]], [[10, 0], [0, 10]]);
  assert.ok(attention.weights[0] > attention.weights[1]);
  assert.ok(Math.abs(attention.weights[0] + attention.weights[1] - 1) < 1e-9);
  const multi = multiHeadAttention([1, 0, 1, 0], [[1, 0, 1, 0], [0, 1, 0, 1]], [[1, 0, 1, 0], [0, 1, 0, 1]], 2);
  assert.equal(multi.pooled.length, 4);
});

test("NeuMF lite trains with decreasing loss", () => {
  const { store } = clusteredStore();
  const model = new NeuMFLite({ embeddingDim: 10, hiddenLayers: [20, 10], epochs: 8, seed: 5 }).fit(store);
  assert.equal(model.history.length, 8);
  assert.ok(model.history[model.history.length - 1].loss < model.history[0].loss);
  const score = model.score(store.users.toId[0], store.items.toId[0]);
  assert.ok(score >= 0 && score <= 1);
  assert.equal(model.recommend(store.users.toId[0], 10).length, 10);
  const restored = NeuMFLite.fromJSON(JSON.parse(JSON.stringify(model.toJSON())));
  assert.ok(Math.abs(restored.score("u0", "i0") - model.score("u0", "i0")) < 1e-9);
});

test("DIN lite uses history attention", () => {
  const sessions = generateSequentialSessions({ sessions: 80, items: 30, seed: 9 });
  const store = new InteractionStore();
  for (const session of sessions) {
    session.items.forEach((itemId, index) => {
      store.add(session.userId, itemId, 5, session.timestamps[index]);
    });
  }
  const model = new DINLite({ embeddingDim: 10, epochs: 4, seed: 6 });
  model.fitSequences(sessions, store);
  assert.equal(model.history.length, 4);
  const interest = model.userInterest(sessions[0].items.slice(0, 3), sessions[0].items[3]);
  assert.ok(interest.weights.length > 0);
  assert.equal(model.recommend(sessions[0].items.slice(0, 3), 5).length, 5);
});

test("markov chain learns sequential transitions", () => {
  const sessions = generateSequentialSessions({ sessions: 200, items: 30, seed: 12 });
  const model = new MarkovChainRecommender({ order: 1 }).fitSequences(sessions);
  const recommendations = model.recommend(["i5"], 5);
  assert.equal(recommendations.length, 5);
  assert.equal(recommendations[0].itemId, "i6");
  assert.ok(model.perplexity(sessions.slice(0, 20)) > 1);
  const generated = model.generate(["i5"], 4, 3);
  assert.equal(generated.length, 4);
  const restored = MarkovChainRecommender.fromJSON(model.toJSON());
  assert.equal(restored.recommend(["i5"], 1)[0].itemId, "i6");
  const sessionKnn = new SessionKNN().fitSequences(sessions);
  assert.ok(sessionKnn.recommend(["i5", "i6"], 5).length > 0);
});

test("sequential attention and FPMC recommend next items", () => {
  const sessions = generateSequentialSessions({ sessions: 150, items: 30, seed: 14 });
  const model = new SequentialAttentionRecommender({ embeddingDim: 16, epochs: 8, seed: 7 });
  model.fitSequences(sessions);
  assert.equal(model.history.length, 8);
  assert.ok(model.history[model.history.length - 1].loss < model.history[0].loss);
  const recommendations = model.recommend(["i5"], 5);
  assert.equal(recommendations.length, 5);
  const restored = SequentialAttentionRecommender.fromJSON(model.toJSON());
  assert.equal(restored.recommend(["i5"], 5).length, 5);
  const fpmc = new FPMCLite({ factors: 10, epochs: 6, seed: 8 }).fitSequences(sessions);
  assert.equal(fpmc.recommend(sessions[0].userId, "i5", 5).length, 5);
  const gru = new GRUCell(4, 6, 1);
  const result = gru.runSequence([[1, 0, 0, 0], [0, 1, 0, 0]]);
  assert.equal(result.hidden.length, 6);
  assert.ok(result.hidden.every((value) => value >= -1 && value <= 1));
});

test("bandits explore, exploit and track regret", () => {
  const epsilon = new EpsilonGreedyBandit(["a", "b"], { epsilon: 0.1, seed: 1 });
  for (let i = 0; i < 50; i++) {
    epsilon.update("a", 1);
    epsilon.update("b", 0);
  }
  assert.equal(epsilon.bestArm().armId, "a");
  const ucb = new UCB1Bandit(["a", "b", "c"]);
  assert.ok(["a", "b", "c"].includes(ucb.selectArm()));
  ucb.update("a", 1);
  assert.ok(ucb.upperBounds().length === 3);
  const thompson = new ThompsonSamplingBandit(["a", "b"], { seed: 2 });
  for (let i = 0; i < 80; i++) {
    thompson.update("a", 1);
    thompson.update("b", 0);
  }
  const probabilities = thompson.probabilityBest(500);
  assert.ok(probabilities.find((entry) => entry.armId === "a").probability > 0.9);
  const exp3 = new EXP3Bandit(["a", "b"], { seed: 3 });
  const arm = exp3.selectArm();
  exp3.update(arm, 1);
  assert.ok(exp3.probabilities().every((entry) => entry.probability > 0));
  const simulation = simulateBandit(new UCB1Bandit(["a", "b"]), { a: 0.8, b: 0.2 }, 300, 5);
  assert.ok(simulation.averageReward > 0.5);
  assert.ok(simulation.cumulativeRegret < 60);
});

test("LinUCB uses context to choose arms", () => {
  const bandit = new LinUCBBandit(["x", "y"], 2, { alpha: 0.5 });
  for (let i = 0; i < 60; i++) {
    bandit.update("x", [1, 0], 1);
    bandit.update("x", [0, 1], 0);
    bandit.update("y", [1, 0], 0);
    bandit.update("y", [0, 1], 1);
  }
  assert.equal(bandit.selectArm([1, 0]), "x");
  assert.equal(bandit.selectArm([0, 1]), "y");
  assert.equal(bandit.rankedArms([1, 0]).length, 2);
});

test("A/B testing assignment is stable and statistics detect lift", () => {
  assert.equal(assignVariant("user-9", "exp-1"), assignVariant("user-9", "exp-1"));
  const result = twoProportionZTest(100, 1000, 150, 1000);
  assert.ok(result.rateB > result.rateA);
  assert.ok(result.pValue < 0.05);
  assert.ok(result.significant);
  const experiment = new ABTest("exp-2");
  for (let i = 0; i < 400; i++) {
    experiment.record(`u${i}`, i % 3 === 0);
  }
  const summary = experiment.summary();
  assert.equal(summary.control.total + summary.treatment.total, 400);
  const comparison = experiment.compare();
  assert.ok(comparison.pValue >= 0 && comparison.pValue <= 1);
  const probability = experiment.bayesianProbabilityTreatmentBetter(500, 1);
  assert.ok(probability >= 0 && probability <= 1);
});

test("content-based cold start and TF-IDF work", () => {
  const catalog = generateContentCatalog({ items: 60, seed: 15 });
  const vectorizer = new TfidfVectorizer();
  const vectors = vectorizer.fitTransform(catalog.map((item) => `${item.genres.join(" ")} ${item.tags.join(" ")}`));
  assert.equal(vectors.length, 60);
  assert.ok(vectorizer.vocabulary.size > 5);
  const content = new ContentBasedRecommender().fitCatalog(catalog);
  const liked = catalog.filter((item) => item.genres.includes("scifi")).slice(0, 3);
  const history = liked.map((item) => ({ itemId: item.itemId, rating: 5 }));
  const recommendations = content.recommendForHistory(history, 10);
  assert.equal(recommendations.length, 10);
  assert.ok(recommendations.every((entry) => !history.some((h) => h.itemId === entry.itemId)));
  const similar = content.similarItems(catalog[0].itemId, 5);
  assert.equal(similar.length, 5);
  const explanation = content.explain(history, recommendations[0].itemId);
  assert.ok(Array.isArray(explanation.topFeatures));
  const onboarding = new OnboardingScorer(catalog);
  const onboarded = onboarding.recommend({ genres: ["scifi"], tags: ["space"] }, 10);
  assert.equal(onboarded.length, 10);
  assert.ok(onboarding.nextQuestion(new Set()).feature);
});

test("popularity and cold-start hybrid fall back gracefully", () => {
  const { store } = clusteredStore();
  const catalog = generateContentCatalog({ items: 60, seed: 16 });
  const content = new ContentBasedRecommender().fitCatalog(catalog);
  const popularity = new PopularityRecommender().fit(store);
  assert.equal(popularity.recommend(null, null, 10).length, 10);
  const hybrid = new ColdStartHybrid();
  const cold = hybrid.recommend({
    userId: "brand-new-user",
    store,
    contentRecommender: content,
    popularityRecommender: popularity,
    collaborativeRecommender: null,
    k: 10,
  });
  assert.equal(cold.strategy, "popularity");
  assert.equal(cold.recommendations.length, 10);
  const warmUser = store.users.toId[0];
  const warm = hybrid.recommend({
    userId: warmUser,
    store,
    contentRecommender: content,
    popularityRecommender: popularity,
    collaborativeRecommender: new ItemBasedCF().fit(store),
    k: 10,
  });
  assert.equal(warm.recommendations.length, 10);
});

test("ranking blend, RRF, MMR and business rules behave", () => {
  const rankingA = [
    { itemId: "a", score: 10 },
    { itemId: "b", score: 8 },
    { itemId: "c", score: 1 },
  ];
  const rankingB = [
    { itemId: "b", score: 5 },
    { itemId: "a", score: 4 },
    { itemId: "d", score: 1 },
  ];
  const blended = blendRankings([rankingA, rankingB], [0.6, 0.4], 4);
  assert.equal(blended.length, 4);
  assert.ok(["a", "b"].includes(blended[0].itemId));
  const fused = reciprocalRankFusion([rankingA, rankingB], 4);
  assert.equal(fused.length, 4);
  const similarity = (x, y) => (x === y ? 1 : x < "c" && y < "c" ? 0.9 : 0.1);
  const diverse = maximalMarginalRelevance(blended, similarity, 3, 0.5);
  assert.equal(diverse.length, 3);
  const ruled = applyBusinessRules(blended, { block: ["a"], boost: ["d"], boostAmount: 10 });
  assert.ok(!ruled.some((entry) => entry.itemId === "a"));
  assert.equal(ruled[0].itemId, "d");
  const ranker = new LambdaRankLite(2, { epochs: 20, seed: 1 });
  ranker.fit([
    {
      items: [
        { itemId: "good", features: [1, 0], relevance: 3 },
        { itemId: "mid", features: [0.5, 0.5], relevance: 1 },
        { itemId: "bad", features: [0, 1], relevance: 0 },
      ],
    },
  ]);
  assert.equal(ranker.rank([
    { itemId: "bad", features: [0, 1] },
    { itemId: "good", features: [1, 0] },
  ])[0].itemId, "good");
});

test("checkpoints verify, serialize and detect tampering", () => {
  const checkpoint = createCheckpoint("DemoModel", { weights: [1, 2, 3] }, {
    epoch: 5,
    metrics: { "ndcg@10": 0.42 },
    config: { factors: 16 },
  });
  assert.ok(verifyCheckpoint(checkpoint).valid);
  const text = serializeCheckpoint(checkpoint);
  const restored = deserializeCheckpoint(text);
  assert.deepEqual(restored.payload.weights, [1, 2, 3]);
  const tampered = { ...checkpoint, payload: { weights: [9, 9, 9] } };
  assert.ok(!verifyCheckpoint(tampered).valid);
  assert.throws(() => deserializeCheckpoint(JSON.stringify(tampered)));
  const manager = new CheckpointManager({ maxCheckpoints: 3, bestMetric: "ndcg@10" });
  const fakeModel = (value) => ({ toJSON: () => ({ type: "Fake", value }) });
  manager.save(fakeModel(1), { metrics: { "ndcg@10": 0.3 } });
  manager.save(fakeModel(2), { metrics: { "ndcg@10": 0.5 } });
  manager.save(fakeModel(3), { metrics: { "ndcg@10": 0.4 } });
  assert.equal(manager.best().payload.value, 2);
  const early = new EarlyStopping({ patience: 2 });
  assert.ok(!early.update(0, 0.5).shouldStop);
  assert.ok(!early.update(1, 0.49).shouldStop);
  assert.ok(early.update(2, 0.48).shouldStop);
});

test("RecommenderV2 ensemble recommends, explains and evaluates", () => {
  const { records } = generateClusteredData({ users: 70, items: 70, clusters: 5, seed: 21 });
  const catalog = generateContentCatalog({ items: 70, seed: 22 });
  const split = leaveOneOutSplit(records, 23);
  const recommender = new RecommenderV2({ factors: 12, mfEpochs: 20, alsIterations: 8, seed: 24 });
  recommender.fit(split.train, catalog);
  const userId = "u0";
  const recommendations = recommender.recommend(userId, 10);
  assert.equal(recommendations.length, 10);
  const seen = recommender.store.userItemSet(userId);
  assert.ok(recommendations.every((entry) => !seen.has(entry.itemId)));
  const prediction = recommender.predictRating(userId, "i0");
  assert.ok(prediction >= 1 && prediction <= 5);
  assert.equal(recommender.similarItems("i0", 5).length, 5);
  const explanation = recommender.explain(userId, recommendations[0].itemId);
  assert.ok(explanation.components.mf >= 1);
  assert.ok(Array.isArray(explanation.itemCfContributors));
  const relevant = relevantByUser(split.test, 1);
  const metrics = recommender.evaluate(relevant, { k: 10, ks: [10] });
  assert.ok(metrics["ndcg@10"] >= 0 && metrics["ndcg@10"] <= 1);
  assert.ok(metrics["recall@10"] > 0);
  const coldRecommendations = recommender.recommend("totally-new-user", 10);
  assert.equal(coldRecommendations.length, 10);
  const checkpoint = recommender.saveCheckpoint({ metrics });
  assert.ok(verifyCheckpoint(checkpoint).valid);
  assert.ok(recommender.stats().store.interactions > 0);
});

test("RecommenderV2 with deep component trains end to end", () => {
  const { records } = generateClusteredData({ users: 40, items: 40, clusters: 4, seed: 31 });
  const recommender = new RecommenderV2({
    factors: 8,
    mfEpochs: 10,
    alsIterations: 5,
    useDeep: true,
    deepEpochs: 3,
    seed: 32,
  });
  recommender.fit(records);
  assert.equal(recommender.recommend("u0", 10).length, 10);
  const components = recommender.evaluateComponents(relevantByUser(records.slice(0, 40), 1), 10);
  assert.ok(components.ensemble);
  assert.ok(components.deep);
});
