import { InteractionStore } from "./dataset.mjs";
import { ItemBasedCF, UserBasedCF } from "./collaborative.mjs";
import { MatrixFactorizationALS, MatrixFactorizationSGD } from "./matrix-factorization.mjs";
import { NeuMFLite } from "./deep-lite.mjs";
import { ContentBasedRecommender, PopularityRecommender, ColdStartHybrid } from "./cold-start.mjs";
import { blendRankings, maximalMarginalRelevance, reciprocalRankFusion } from "./ranking.mjs";
import { evaluateRanking } from "./metrics.mjs";
import { CheckpointManager } from "./checkpoint.mjs";
export class RecommenderV2 {
  constructor(options = {}) {
    this.options = options;
    this.weights = options.weights ?? {
      mf: 0.35,
      itemCf: 0.25,
      userCf: 0.1,
      deep: 0.15,
      content: 0.1,
      popularity: 0.05,
    };
    this.useDeep = options.useDeep ?? false;
    this.diversityLambda = options.diversityLambda ?? null;
    this.store = null;
    this.catalog = options.catalog ?? null;
    this.checkpoints = new CheckpointManager({ bestMetric: "ndcg@10" });
    this.trained = false;
  }
  fit(records, catalog = this.catalog) {
    this.store = records instanceof InteractionStore ? records : new InteractionStore().addMany(records);
    this.catalog = catalog;
    this.mf = new MatrixFactorizationSGD({
      factors: this.options.factors ?? 16,
      epochs: this.options.mfEpochs ?? 25,
      seed: this.options.seed ?? 42,
    });
    this.mf.fit(this.store);
    this.als = new MatrixFactorizationALS({
      factors: this.options.factors ?? 16,
      iterations: this.options.alsIterations ?? 10,
      seed: this.options.seed ?? 42,
    });
    this.als.fit(this.store);
    this.itemCf = new ItemBasedCF({ neighbors: 30 });
    this.itemCf.fit(this.store);
    this.userCf = new UserBasedCF({ neighbors: 30 });
    this.userCf.fit(this.store);
    this.popularity = new PopularityRecommender({ ratingWeight: 0.3 });
    this.popularity.fit(this.store);
    if (catalog) {
      this.content = new ContentBasedRecommender();
      this.content.fitCatalog(catalog);
    } else {
      this.content = null;
    }
    if (this.useDeep) {
      this.deep = new NeuMFLite({
        embeddingDim: 12,
        hiddenLayers: [24, 12],
        epochs: this.options.deepEpochs ?? 6,
        seed: this.options.seed ?? 42,
      });
      this.deep.fit(this.store);
    } else {
      this.deep = null;
    }
    this.coldStart = new ColdStartHybrid();
    this.trained = true;
    return this;
  }
  assertTrained() {
    if (!this.trained) {
      throw new Error("RecommenderV2 must be fitted before use");
    }
  }
  componentRankings(userId, candidateCount = 100) {
    this.assertTrained();
    const rankings = {};
    rankings.mf = this.mf.recommend(userId, candidateCount);
    rankings.als = this.als.recommend(userId, candidateCount);
    rankings.itemCf = this.itemCf.recommend(userId, candidateCount);
    rankings.userCf = this.userCf.recommend(userId, candidateCount);
    rankings.popularity = this.popularity.recommend(userId, this.store, candidateCount);
    if (this.content) {
      rankings.content = this.content.recommendForUser(userId, this.store, candidateCount);
    }
    if (this.deep) {
      rankings.deep = this.deep.recommend(userId, candidateCount);
    }
    return rankings;
  }
  recommend(userId, k = 10, options = {}) {
    this.assertTrained();
    const history = this.store.userHistory(userId);
    if (history.length === 0 && !options.forceEnsemble) {
      const cold = this.coldStart.recommend({
        userId,
        store: this.store,
        contentRecommender: this.content,
        popularityRecommender: this.popularity,
        collaborativeRecommender: this.itemCf,
        k,
        onboardingAnswers: options.onboardingAnswers ?? null,
        catalog: this.catalog,
      });
      return cold.recommendations;
    }
    const rankings = this.componentRankings(userId, Math.max(k * 5, 50));
    const orderedNames = [];
    const orderedRankings = [];
    const orderedWeights = [];
    const weightMap = {
      mf: this.weights.mf,
      als: this.weights.mf * 0.7,
      itemCf: this.weights.itemCf,
      userCf: this.weights.userCf,
      deep: this.weights.deep,
      content: this.weights.content,
      popularity: this.weights.popularity,
    };
    for (const [name, ranking] of Object.entries(rankings)) {
      if (ranking.length === 0) {
        continue;
      }
      orderedNames.push(name);
      orderedRankings.push(ranking);
      orderedWeights.push(weightMap[name] ?? 0.05);
    }
    let blended = null;
    if (options.fusion === "rrf") {
      blended = reciprocalRankFusion(orderedRankings, Math.max(k * 3, k), 60, orderedWeights);
    } else {
      blended = blendRankings(orderedRankings, orderedWeights, Math.max(k * 3, k));
    }
    const seen = this.store.userItemSet(userId);
    blended = blended.filter((entry) => !seen.has(entry.itemId));
    const lambda = options.diversityLambda ?? this.diversityLambda;
    if (lambda !== null && lambda !== undefined && this.content) {
      const similarityFn = (itemA, itemB) => {
        const similar = this.content.similarItems(itemA, 50);
        const found = similar.find((entry) => entry.itemId === String(itemB));
        return found ? found.similarity : 0;
      };
      blended = maximalMarginalRelevance(blended, similarityFn, k, lambda);
    }
    return blended.slice(0, k);
  }
  predictRating(userId, itemId) {
    this.assertTrained();
    const mfPrediction = this.mf.predict(userId, itemId);
    const alsPrediction = this.als.predict(userId, itemId);
    const itemCfPrediction = this.itemCf.predict(userId, itemId);
    const userCfPrediction = this.userCf.predict(userId, itemId);
    const weighted = 0.35 * mfPrediction + 0.25 * alsPrediction + 0.25 * itemCfPrediction + 0.15 * userCfPrediction;
    return Math.min(5, Math.max(1, weighted));
  }
  similarItems(itemId, k = 10) {
    this.assertTrained();
    const rankings = [];
    const weights = [];
    const mfSimilar = this.mf.similarItems(itemId, k * 2).map((entry) => ({
      itemId: entry.itemId,
      score: entry.similarity,
    }));
    if (mfSimilar.length > 0) {
      rankings.push(mfSimilar);
      weights.push(0.5);
    }
    const cfSimilar = this.itemCf.similarItems(itemId, k * 2).map((entry) => ({
      itemId: entry.itemId,
      score: entry.similarity,
    }));
    if (cfSimilar.length > 0) {
      rankings.push(cfSimilar);
      weights.push(0.3);
    }
    if (this.content) {
      const contentSimilar = this.content.similarItems(itemId, k * 2).map((entry) => ({
        itemId: entry.itemId,
        score: entry.similarity,
      }));
      if (contentSimilar.length > 0) {
        rankings.push(contentSimilar);
        weights.push(0.2);
      }
    }
    if (rankings.length === 0) {
      return [];
    }
    return blendRankings(rankings, weights, k);
  }
  explain(userId, itemId) {
    this.assertTrained();
    const explanation = {
      userId: String(userId),
      itemId: String(itemId),
      predictedRating: this.predictRating(userId, itemId),
      components: {
        mf: this.mf.predict(userId, itemId),
        als: this.als.predict(userId, itemId),
        itemCf: this.itemCf.predict(userId, itemId),
        userCf: this.userCf.predict(userId, itemId),
        popularity: this.popularity.normalizedScore(itemId),
      },
      itemCfContributors: this.itemCf.explain(userId, itemId).contributors.slice(0, 5),
      userCfContributors: this.userCf.explain(userId, itemId).contributors.slice(0, 5),
    };
    if (this.content) {
      const history = this.store.userHistory(userId);
      explanation.content = this.content.explain(history, itemId);
    }
    if (this.deep) {
      explanation.components.deep = this.deep.score(userId, itemId);
    }
    return explanation;
  }
  evaluate(relevantByUser, options = {}) {
    this.assertTrained();
    const k = options.k ?? 10;
    const recommendationsByUser = new Map();
    for (const userId of relevantByUser.keys()) {
      const recommendations = this.recommend(userId, k, options);
      recommendationsByUser.set(userId, recommendations.map((entry) => entry.itemId));
    }
    return evaluateRanking(recommendationsByUser, relevantByUser, {
      ks: options.ks ?? [5, 10],
      catalogSize: this.store.items.size,
    });
  }
  evaluateComponents(relevantByUser, k = 10) {
    this.assertTrained();
    const componentNames = ["mf", "als", "itemCf", "userCf", "popularity"];
    if (this.content) {
      componentNames.push("content");
    }
    if (this.deep) {
      componentNames.push("deep");
    }
    const results = {};
    for (const name of componentNames) {
      const recommendationsByUser = new Map();
      for (const userId of relevantByUser.keys()) {
        const rankings = this.componentRankings(userId, k);
        const ranking = rankings[name] ?? [];
        recommendationsByUser.set(userId, ranking.slice(0, k).map((entry) => entry.itemId));
      }
      results[name] = evaluateRanking(recommendationsByUser, relevantByUser, { ks: [k] });
    }
    results.ensemble = this.evaluate(relevantByUser, { k, ks: [k] });
    return results;
  }
  saveCheckpoint(metadata = {}) {
    this.assertTrained();
    return this.checkpoints.save(this.mf, {
      epoch: metadata.epoch ?? this.mf.history.length,
      metrics: metadata.metrics ?? {},
      config: { weights: this.weights, useDeep: this.useDeep },
    });
  }
  stats() {
    this.assertTrained();
    return {
      store: this.store.stats(),
      weights: this.weights,
      useDeep: this.useDeep,
      hasContent: Boolean(this.content),
      mfHistory: this.mf.history.slice(-3),
      alsHistory: this.als.history.slice(-3),
    };
  }
  toJSON() {
    this.assertTrained();
    return {
      type: "RecommenderV2",
      weights: this.weights,
      useDeep: this.useDeep,
      store: this.store.toJSON(),
      catalog: this.catalog,
      mf: this.mf.toJSON(),
      als: this.als.toJSON(),
    };
  }
}
export function trainTestEvaluate(records, relevantByUser, options = {}) {
  const recommender = new RecommenderV2(options);
  recommender.fit(records, options.catalog ?? null);
  const metrics = recommender.evaluate(relevantByUser, options);
  return { recommender, metrics };
}
export function compareWeightConfigurations(records, relevantByUser, configurations, options = {}) {
  const results = [];
  for (const configuration of configurations) {
    const recommender = new RecommenderV2({ ...options, weights: configuration.weights });
    recommender.fit(records, options.catalog ?? null);
    const metrics = recommender.evaluate(relevantByUser, { k: 10, ks: [10] });
    results.push({ name: configuration.name, weights: configuration.weights, metrics });
  }
  results.sort((a, b) => (b.metrics["ndcg@10"] ?? 0) - (a.metrics["ndcg@10"] ?? 0));
  return results;
}
