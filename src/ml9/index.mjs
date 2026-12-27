export * from './rng.mjs';
export * from './linalg.mjs';
export * from './data.mjs';
export * from './similarity.mjs';
export * from './knn.mjs';
export * from './mf.mjs';
export * from './content.mjs';
export * from './hybrid.mjs';
export * from './coldstart.mjs';
export * from './metrics.mjs';
export * from './evaluate.mjs';
export * from './bpr.mjs';
export * from './sequential.mjs';
export * from './abtest.mjs';
export * from './checkpoint.mjs';
import { Ratings, trainTestSplit } from './data.mjs';
import { MatrixFactorization, ALSImplicit } from './mf.mjs';
import { ItemKNN, UserKNN } from './knn.mjs';
import { ContentRecommender } from './content.mjs';
import { WeightedHybrid, mmrRerank } from './hybrid.mjs';
import { PopularityModel, ColdStartHandler } from './coldstart.mjs';
import { BPRModel } from './bpr.mjs';
import { MarkovChain, GRULite } from './sequential.mjs';
import { evaluateModel } from './evaluate.mjs';
import { createCheckpoint, restoreCheckpoint, checkpointToJson } from './checkpoint.mjs';
export class RecommenderSystem {
  constructor({
    factors = 24, mfEpochs = 25, knnK = 20, seed = 42,
    weights = { mf: 0.45, itemKnn: 0.25, content: 0.2, popularity: 0.1 },
    diversityLambda = null,
  } = {}) {
    Object.assign(this, { factors, mfEpochs, knnK, seed, weights, diversityLambda });
    this.name = 'recommender-system';
    this.models = {};
  }
  fit(ratings, { items = null, sequences = null } = {}) {
    this.data = ratings instanceof Ratings ? ratings : new Ratings(ratings);
    this.items = items;
    this.models.mf = new MatrixFactorization({ factors: this.factors, epochs: this.mfEpochs, seed: this.seed }).fit(this.data);
    this.models.itemKnn = new ItemKNN({ k: this.knnK }).fit(this.data);
    this.models.userKnn = new UserKNN({ k: this.knnK }).fit(this.data);
    this.models.popularity = new PopularityModel().fit(this.data);
    const hybridModels = [this.models.mf, this.models.itemKnn];
    const hybridWeights = [this.weights.mf, this.weights.itemKnn];
    if (items) {
      this.models.content = new ContentRecommender().fit(items, this.data);
      hybridModels.push(this.models.content);
      hybridWeights.push(this.weights.content);
    }
    hybridModels.push(this.models.popularity);
    hybridWeights.push(this.weights.popularity);
    this.models.hybrid = new WeightedHybrid(hybridModels, { weights: hybridWeights });
    this.models.hybrid.data = this.data;
    this.coldStart = new ColdStartHandler({
      popularity: this.models.popularity,
      content: this.models.content ?? null,
      seed: this.seed,
    });
    if (sequences) {
      this.models.markov = new MarkovChain({ order: 2 }).fit(sequences);
      this.models.gru = new GRULite({ epochs: 5, seed: this.seed }).fit(sequences);
    }
    return this;
  }
  fitImplicit(events, { factors = 32, iterations = 12, alpha = 40 } = {}) {
    this.models.alsImplicit = new ALSImplicit({ factors, iterations, alpha, seed: this.seed }).fit(events);
    this.models.bpr = new BPRModel({ factors, epochs: 20, seed: this.seed }).fit(events);
    return this;
  }
  predict(user, item) {
    return this.models.hybrid.predict(user, item);
  }
  recommend(user, n = 10, opts = {}) {
    let ranked = this.coldStart.recommend(user, this.data, this.models.hybrid, n * (this.diversityLambda ? 3 : 1), opts);
    if (this.diversityLambda && this.models.content) {
      ranked = mmrRerank(ranked, (a, b) => {
        const va = this.models.content.itemVectors.get(a);
        const vb = this.models.content.itemVectors.get(b);
        return va && vb ? va.dot(vb) : 0;
      }, { lambda: this.diversityLambda, n });
    }
    return ranked.slice(0, n);
  }
  recommendSequential(history, n = 10, { model = 'gru' } = {}) {
    const seqModel = model === 'markov' ? this.models.markov : this.models.gru;
    if (!seqModel) throw new Error('sequential model not fitted; pass sequences to fit()');
    return seqModel.recommend(history, n);
  }
  similarItems(item, n = 10, { source = 'mf' } = {}) {
    const model = this.models[source];
    if (!model || typeof model.similarItems !== 'function') {
      throw new Error(`model ${source} does not support similarItems`);
    }
    return model.similarItems(item, n);
  }
  explain(user, item) {
    return {
      user,
      item,
      prediction: this.predict(user, item),
      mf: this.models.mf.predict(user, item),
      itemKnn: this.models.itemKnn.explain(user, item),
      userKnn: this.models.userKnn.explain(user, item),
      content: this.models.content ? this.models.content.explain(user, item) : null,
      popularity: this.models.popularity.predict(user, item),
      userActivity: this.data.userCount(user),
      itemPopularity: this.data.itemCount(item),
    };
  }
  evaluate(testRatings, opts = {}) {
    return evaluateModel(
      { predict: (u, i) => this.predict(u, i), recommend: (u, n) => this.recommend(u, n) },
      this.data,
      testRatings,
      opts,
    );
  }
  checkpoint(metadata = {}) {
    const models = { mf: this.models.mf, itemKnn: this.models.itemKnn, userKnn: this.models.userKnn };
    if (this.models.alsImplicit) models.alsImplicit = this.models.alsImplicit;
    if (this.models.bpr) models.bpr = this.models.bpr;
    if (this.models.markov) models.markov = this.models.markov;
    if (this.models.gru) models.gru = this.models.gru;
    return checkpointToJson(createCheckpoint(models, { metadata: { system: this.name, ...metadata } }));
  }
  static restoreCheckpoint(json) {
    return restoreCheckpoint(json);
  }
  stats() {
    return {
      data: this.data.stats(),
      models: Object.keys(this.models),
      mfHistory: this.models.mf.history.slice(-1),
    };
  }
}
export function quickTrainAndEvaluate(ratings, { items = null, seed = 42, testRatio = 0.2, factors = 16, epochs = 20 } = {}) {
  const { train, test } = trainTestSplit(ratings, { testRatio, seed, perUser: true });
  const system = new RecommenderSystem({ seed, factors, mfEpochs: epochs }).fit(train, { items });
  return { system, train, test, evaluation: system.evaluate(test) };
}
