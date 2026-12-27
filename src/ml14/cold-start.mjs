import { SeededRNG } from "./rng.mjs";
import { clip, cosine, mean, normalize, zeros } from "./linalg.mjs";
export function tokenize(text) {
  return String(text)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 1);
}
export function itemDocument(item) {
  const parts = [];
  if (item.title) {
    parts.push(item.title);
  }
  for (const genre of item.genres ?? []) {
    parts.push(genre, genre);
  }
  for (const tag of item.tags ?? []) {
    parts.push(tag);
  }
  if (item.description) {
    parts.push(item.description);
  }
  return parts.join(" ");
}
export class TfidfVectorizer {
  constructor(options = {}) {
    this.minDocumentFrequency = options.minDocumentFrequency ?? 1;
    this.maxFeatures = options.maxFeatures ?? 5000;
    this.vocabulary = new Map();
    this.idf = [];
    this.documents = [];
  }
  fit(documents) {
    this.documents = documents;
    const documentFrequency = new Map();
    const tokenized = documents.map((document) => tokenize(document));
    for (const tokens of tokenized) {
      for (const token of new Set(tokens)) {
        documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
      }
    }
    const candidates = [...documentFrequency.entries()]
      .filter(([, frequency]) => frequency >= this.minDocumentFrequency)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, this.maxFeatures);
    this.vocabulary = new Map(candidates.map(([token], index) => [token, index]));
    this.idf = candidates.map(([, frequency]) => {
      return Math.log((1 + documents.length) / (1 + frequency)) + 1;
    });
    return this;
  }
  transform(document) {
    const tokens = tokenize(document);
    const vector = zeros(this.vocabulary.size);
    const counts = new Map();
    for (const token of tokens) {
      counts.set(token, (counts.get(token) ?? 0) + 1);
    }
    for (const [token, count] of counts.entries()) {
      const index = this.vocabulary.get(token);
      if (index === undefined) {
        continue;
      }
      const termFrequency = 1 + Math.log(count);
      vector[index] = termFrequency * this.idf[index];
    }
    return normalize(vector);
  }
  fitTransform(documents) {
    this.fit(documents);
    return documents.map((document) => this.transform(document));
  }
  featureNames() {
    const names = new Array(this.vocabulary.size);
    for (const [token, index] of this.vocabulary.entries()) {
      names[index] = token;
    }
    return names;
  }
  toJSON() {
    return {
      vocabulary: Object.fromEntries(this.vocabulary.entries()),
      idf: this.idf,
    };
  }
  static fromJSON(data) {
    const vectorizer = new TfidfVectorizer();
    vectorizer.vocabulary = new Map(Object.entries(data.vocabulary).map(([token, index]) => [token, Number(index)]));
    vectorizer.idf = data.idf;
    return vectorizer;
  }
}
export class ContentBasedRecommender {
  constructor(options = {}) {
    this.ratingThreshold = options.ratingThreshold ?? 4;
    this.catalog = [];
    this.itemVectors = new Map();
    this.vectorizer = new TfidfVectorizer(options);
  }
  fitCatalog(catalog) {
    this.catalog = catalog;
    const documents = catalog.map((item) => itemDocument(item));
    const vectors = this.vectorizer.fitTransform(documents);
    this.itemVectors = new Map(catalog.map((item, index) => [String(item.itemId), vectors[index]]));
    this.catalogById = new Map(catalog.map((item) => [String(item.itemId), item]));
    return this;
  }
  userProfile(history) {
    const dimension = this.vectorizer.vocabulary.size;
    const profile = zeros(dimension);
    let totalWeight = 0;
    for (const entry of history) {
      const vector = this.itemVectors.get(String(entry.itemId));
      if (!vector) {
        continue;
      }
      const weight = (entry.rating ?? 1) - 3;
      totalWeight += Math.abs(weight);
      for (let d = 0; d < dimension; d++) {
        profile[d] += weight * vector[d];
      }
    }
    if (totalWeight > 0) {
      for (let d = 0; d < dimension; d++) {
        profile[d] /= totalWeight;
      }
    }
    return normalize(profile);
  }
  profileFromLikedItems(itemIds) {
    const history = itemIds.map((itemId) => ({ itemId, rating: 5 }));
    return this.userProfile(history);
  }
  scoreProfile(profile, itemId) {
    const vector = this.itemVectors.get(String(itemId));
    if (!vector) {
      return 0;
    }
    return cosine(profile, vector);
  }
  recommendForHistory(history, k = 10, excludeSeen = true) {
    const profile = this.userProfile(history);
    const seen = excludeSeen ? new Set(history.map((entry) => String(entry.itemId))) : new Set();
    const ranked = [];
    for (const item of this.catalog) {
      if (seen.has(String(item.itemId))) {
        continue;
      }
      ranked.push({ itemId: String(item.itemId), score: this.scoreProfile(profile, item.itemId) });
    }
    ranked.sort((a, b) => b.score - a.score);
    return ranked.slice(0, k);
  }
  recommendForUser(userId, store, k = 10) {
    const history = store.userHistory(userId);
    return this.recommendForHistory(history, k, true);
  }
  similarItems(itemId, k = 10) {
    const target = this.itemVectors.get(String(itemId));
    if (!target) {
      return [];
    }
    const ranked = [];
    for (const item of this.catalog) {
      if (String(item.itemId) === String(itemId)) {
        continue;
      }
      ranked.push({
        itemId: String(item.itemId),
        similarity: cosine(target, this.itemVectors.get(String(item.itemId))),
      });
    }
    ranked.sort((a, b) => b.similarity - a.similarity);
    return ranked.slice(0, k);
  }
  explain(history, itemId) {
    const profile = this.userProfile(history);
    const vector = this.itemVectors.get(String(itemId));
    const featureNames = this.vectorizer.featureNames();
    const contributions = [];
    if (vector) {
      for (let d = 0; d < vector.length; d++) {
        const contribution = profile[d] * vector[d];
        if (Math.abs(contribution) > 1e-9) {
          contributions.push({ feature: featureNames[d], contribution });
        }
      }
    }
    contributions.sort((a, b) => b.contribution - a.contribution);
    return {
      itemId: String(itemId),
      score: this.scoreProfile(profile, itemId),
      topFeatures: contributions.slice(0, 8),
    };
  }
}
export class PopularityRecommender {
  constructor(options = {}) {
    this.decayHalfLife = options.decayHalfLife ?? null;
    this.ratingWeight = options.ratingWeight ?? 0;
    this.scores = new Map();
  }
  fit(store, now = null) {
    const currentTime = now ?? Math.max(...store.interactions.map((record) => record.timestamp ?? 0), 0);
    this.scores = new Map();
    for (const record of store.interactions) {
      let weight = 1 + this.ratingWeight * Math.max(0, record.rating - 3);
      if (this.decayHalfLife) {
        const age = Math.max(0, currentTime - (record.timestamp ?? currentTime));
        weight *= Math.pow(0.5, age / this.decayHalfLife);
      }
      this.scores.set(record.itemId, (this.scores.get(record.itemId) ?? 0) + weight);
    }
    this.catalog = [...store.items.toId];
    return this;
  }
  fitCatalog(catalog) {
    this.catalog = catalog.map((item) => String(item.itemId));
    this.scores = new Map(catalog.map((item) => [String(item.itemId), item.popularity ?? 0]));
    return this;
  }
  recommend(userId = null, store = null, k = 10) {
    const seen = userId && store ? store.userItemSet(userId) : new Set();
    const ranked = [...this.scores.entries()]
      .filter(([itemId]) => !seen.has(itemId))
      .map(([itemId, score]) => ({ itemId, score }));
    ranked.sort((a, b) => b.score - a.score || a.itemId.localeCompare(b.itemId));
    return ranked.slice(0, k);
  }
  score(itemId) {
    return this.scores.get(String(itemId)) ?? 0;
  }
  normalizedScore(itemId) {
    const maxScore = Math.max(...this.scores.values(), 1);
    return this.score(itemId) / maxScore;
  }
}
export class BayesianAverageRecommender {
  constructor(options = {}) {
    this.priorWeight = options.priorWeight ?? 10;
    this.scores = new Map();
  }
  fit(store) {
    const globalMean = store.globalMean();
    const sums = new Map();
    const counts = new Map();
    for (const record of store.interactions) {
      sums.set(record.itemId, (sums.get(record.itemId) ?? 0) + record.rating);
      counts.set(record.itemId, (counts.get(record.itemId) ?? 0) + 1);
    }
    this.scores = new Map();
    for (const itemId of store.items.toId) {
      const count = counts.get(itemId) ?? 0;
      const sum = sums.get(itemId) ?? 0;
      const score = (sum + this.priorWeight * globalMean) / (count + this.priorWeight);
      this.scores.set(itemId, score);
    }
    return this;
  }
  recommend(userId, store, k = 10) {
    const seen = store ? store.userItemSet(userId) : new Set();
    const ranked = [...this.scores.entries()]
      .filter(([itemId]) => !seen.has(itemId))
      .map(([itemId, score]) => ({ itemId, score }));
    ranked.sort((a, b) => b.score - a.score);
    return ranked.slice(0, k);
  }
}
export class DemographicRecommender {
  constructor() {
    this.segmentScores = new Map();
    this.globalScores = new Map();
  }
  fit(records, userSegments) {
    const segmentSums = new Map();
    const segmentCounts = new Map();
    const globalSums = new Map();
    const globalCounts = new Map();
    for (const record of records) {
      const segment = userSegments.get(String(record.userId)) ?? "unknown";
      const key = `${segment}|${record.itemId}`;
      segmentSums.set(key, (segmentSums.get(key) ?? 0) + record.rating);
      segmentCounts.set(key, (segmentCounts.get(key) ?? 0) + 1);
      globalSums.set(record.itemId, (globalSums.get(record.itemId) ?? 0) + record.rating);
      globalCounts.set(record.itemId, (globalCounts.get(record.itemId) ?? 0) + 1);
    }
    this.segmentScores = new Map();
    for (const [key, sum] of segmentSums.entries()) {
      this.segmentScores.set(key, sum / segmentCounts.get(key));
    }
    this.globalScores = new Map();
    for (const [itemId, sum] of globalSums.entries()) {
      this.globalScores.set(itemId, sum / globalCounts.get(itemId));
    }
    this.catalog = [...globalSums.keys()];
    return this;
  }
  recommend(segment, k = 10, exclude = new Set()) {
    const ranked = this.catalog
      .filter((itemId) => !exclude.has(itemId))
      .map((itemId) => {
        const segmentScore = this.segmentScores.get(`${segment}|${itemId}`);
        const globalScore = this.globalScores.get(itemId) ?? 0;
        const score = segmentScore === undefined ? globalScore : 0.75 * segmentScore + 0.25 * globalScore;
        return { itemId, score };
      });
    ranked.sort((a, b) => b.score - a.score);
    return ranked.slice(0, k);
  }
}
export class OnboardingScorer {
  constructor(catalog) {
    this.catalog = catalog;
    this.content = new ContentBasedRecommender();
    this.content.fitCatalog(catalog);
  }
  scoreAnswers(answers) {
    const likedGenres = new Set(answers.genres ?? []);
    const likedTags = new Set(answers.tags ?? []);
    const dislikedGenres = new Set(answers.dislikedGenres ?? []);
    const ranked = this.catalog.map((item) => {
      let score = 0;
      for (const genre of item.genres ?? []) {
        if (likedGenres.has(genre)) {
          score += 2;
        }
        if (dislikedGenres.has(genre)) {
          score -= 3;
        }
      }
      for (const tag of item.tags ?? []) {
        if (likedTags.has(tag)) {
          score += 1;
        }
      }
      score += 0.2 * ((item.quality ?? 3) - 3);
      if (answers.minYear && item.year < answers.minYear) {
        score -= 1;
      }
      if (answers.maxYear && item.year > answers.maxYear) {
        score -= 1;
      }
      return { itemId: String(item.itemId), score };
    });
    ranked.sort((a, b) => b.score - a.score);
    return ranked;
  }
  recommend(answers, k = 10) {
    return this.scoreAnswers(answers).slice(0, k);
  }
  nextQuestion(askedFeatures, catalogSubset = this.catalog) {
    const featureCounts = new Map();
    for (const item of catalogSubset) {
      for (const feature of [...(item.genres ?? []), ...(item.tags ?? [])]) {
        if (!askedFeatures.has(feature)) {
          featureCounts.set(feature, (featureCounts.get(feature) ?? 0) + 1);
        }
      }
    }
    let bestFeature = null;
    let bestEntropyScore = -Infinity;
    for (const [feature, count] of featureCounts.entries()) {
      const probability = count / Math.max(1, catalogSubset.length);
      const entropy = -(probability * Math.log2(probability + 1e-12) + (1 - probability) * Math.log2(1 - probability + 1e-12));
      if (entropy > bestEntropyScore) {
        bestEntropyScore = entropy;
        bestFeature = feature;
      }
    }
    return { feature: bestFeature, informationGain: bestEntropyScore };
  }
}
export class ColdStartHybrid {
  constructor(options = {}) {
    this.minHistoryForCF = options.minHistoryForCF ?? 5;
    this.contentWeightNew = options.contentWeightNew ?? 0.7;
    this.popularityWeightNew = options.popularityWeightNew ?? 0.3;
  }
  blend(rankings, weights, k = 10) {
    const scores = new Map();
    rankings.forEach((ranking, rankingIndex) => {
      const weight = weights[rankingIndex] ?? 0;
      const maxScore = Math.max(...ranking.map((entry) => entry.score), 1e-9);
      const minScore = Math.min(...ranking.map((entry) => entry.score), 0);
      const span = Math.max(maxScore - minScore, 1e-9);
      for (const entry of ranking) {
        const normalized = (entry.score - minScore) / span;
        scores.set(entry.itemId, (scores.get(entry.itemId) ?? 0) + weight * normalized);
      }
    });
    const ranked = [...scores.entries()].map(([itemId, score]) => ({ itemId, score }));
    ranked.sort((a, b) => b.score - a.score);
    return ranked.slice(0, k);
  }
  recommend(context) {
    const {
      userId,
      store,
      contentRecommender,
      popularityRecommender,
      collaborativeRecommender,
      k = 10,
      onboardingAnswers = null,
      catalog = null,
    } = context;
    const history = store ? store.userHistory(userId) : [];
    const historyLength = history.length;
    if (historyLength === 0 && onboardingAnswers && catalog) {
      const onboarding = new OnboardingScorer(catalog);
      return { strategy: "onboarding", recommendations: onboarding.recommend(onboardingAnswers, k) };
    }
    if (historyLength === 0) {
      return {
        strategy: "popularity",
        recommendations: popularityRecommender.recommend(userId, store, k),
      };
    }
    const contentRanking = contentRecommender ? contentRecommender.recommendForUser(userId, store, k * 3) : [];
    const popularityRanking = popularityRecommender ? popularityRecommender.recommend(userId, store, k * 3) : [];
    if (historyLength < this.minHistoryForCF) {
      return {
        strategy: "content-popularity",
        recommendations: this.blend(
          [contentRanking, popularityRanking],
          [this.contentWeightNew, this.popularityWeightNew],
          k,
        ),
      };
    }
    const cfRanking = collaborativeRecommender ? collaborativeRecommender.recommend(userId, k * 3) : [];
    const cfWeight = clip(0.4 + historyLength / 100, 0.4, 0.8);
    const remaining = 1 - cfWeight;
    return {
      strategy: "hybrid",
      recommendations: this.blend(
        [cfRanking, contentRanking, popularityRanking],
        [cfWeight, remaining * 0.7, remaining * 0.3],
        k,
      ),
    };
  }
}
export class NewItemExplorer {
  constructor(options = {}) {
    this.explorationRate = options.explorationRate ?? 0.15;
    this.rng = new SeededRNG(options.seed ?? 42);
    this.impressions = new Map();
    this.clicks = new Map();
  }
  registerItem(itemId) {
    if (!this.impressions.has(String(itemId))) {
      this.impressions.set(String(itemId), 0);
      this.clicks.set(String(itemId), 0);
    }
  }
  recordImpression(itemId, clicked) {
    this.registerItem(itemId);
    this.impressions.set(String(itemId), this.impressions.get(String(itemId)) + 1);
    if (clicked) {
      this.clicks.set(String(itemId), this.clicks.get(String(itemId)) + 1);
    }
  }
  uncertainty(itemId) {
    const impressions = this.impressions.get(String(itemId)) ?? 0;
    return 1 / Math.sqrt(1 + impressions);
  }
  injectExploration(recommendations, newItemIds, k = 10) {
    const result = [...recommendations];
    const shuffledNew = this.rng.shuffle(newItemIds.map(String));
    const slots = Math.max(1, Math.floor(k * this.explorationRate));
    for (let slot = 0; slot < slots && slot < shuffledNew.length; slot++) {
      const itemId = shuffledNew[slot];
      if (result.some((entry) => entry.itemId === itemId)) {
        continue;
      }
      const insertPosition = Math.min(result.length, 2 + slot * 3);
      result.splice(insertPosition, 0, {
        itemId,
        score: 0,
        exploration: true,
        uncertainty: this.uncertainty(itemId),
      });
    }
    return result.slice(0, k);
  }
  estimatedCtr(itemId) {
    const impressions = this.impressions.get(String(itemId)) ?? 0;
    const clicks = this.clicks.get(String(itemId)) ?? 0;
    return (clicks + 1) / (impressions + 10);
  }
}
export function featureOverlap(itemA, itemB) {
  const featuresA = new Set([...(itemA.genres ?? []), ...(itemA.tags ?? [])]);
  const featuresB = new Set([...(itemB.genres ?? []), ...(itemB.tags ?? [])]);
  let intersection = 0;
  for (const feature of featuresA) {
    if (featuresB.has(feature)) {
      intersection += 1;
    }
  }
  const union = featuresA.size + featuresB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}
export function catalogStatistics(catalog) {
  const genreCounts = new Map();
  const tagCounts = new Map();
  for (const item of catalog) {
    for (const genre of item.genres ?? []) {
      genreCounts.set(genre, (genreCounts.get(genre) ?? 0) + 1);
    }
    for (const tag of item.tags ?? []) {
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    }
  }
  return {
    items: catalog.length,
    genres: Object.fromEntries(genreCounts.entries()),
    tags: Object.fromEntries(tagCounts.entries()),
    avgQuality: mean(catalog.map((item) => item.quality ?? 0)),
    avgPopularity: mean(catalog.map((item) => item.popularity ?? 0)),
  };
}
