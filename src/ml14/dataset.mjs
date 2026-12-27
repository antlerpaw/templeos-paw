import { SeededRNG } from "./rng.mjs";
import { clip, mean, stdDev } from "./linalg.mjs";
export class IdMap {
  constructor() {
    this.toIndex = new Map();
    this.toId = [];
  }
  add(id) {
    const key = String(id);
    if (!this.toIndex.has(key)) {
      this.toIndex.set(key, this.toId.length);
      this.toId.push(key);
    }
    return this.toIndex.get(key);
  }
  get(id) {
    const index = this.toIndex.get(String(id));
    return index === undefined ? -1 : index;
  }
  has(id) {
    return this.toIndex.has(String(id));
  }
  idAt(index) {
    return this.toId[index];
  }
  get size() {
    return this.toId.length;
  }
  toJSON() {
    return { ids: [...this.toId] };
  }
  static fromJSON(data) {
    const map = new IdMap();
    for (const id of data.ids ?? []) {
      map.add(id);
    }
    return map;
  }
}
export class InteractionStore {
  constructor() {
    this.interactions = [];
    this.users = new IdMap();
    this.items = new IdMap();
    this.byUser = new Map();
    this.byItem = new Map();
  }
  add(userId, itemId, rating = 1, timestamp = 0, extra = {}) {
    const userIndex = this.users.add(userId);
    const itemIndex = this.items.add(itemId);
    const record = {
      userId: String(userId),
      itemId: String(itemId),
      userIndex,
      itemIndex,
      rating,
      timestamp,
      ...extra,
    };
    this.interactions.push(record);
    if (!this.byUser.has(record.userId)) {
      this.byUser.set(record.userId, []);
    }
    if (!this.byItem.has(record.itemId)) {
      this.byItem.set(record.itemId, []);
    }
    this.byUser.get(record.userId).push(record);
    this.byItem.get(record.itemId).push(record);
    return record;
  }
  addMany(records) {
    for (const record of records) {
      this.add(record.userId, record.itemId, record.rating ?? 1, record.timestamp ?? 0, record.extra ?? {});
    }
    return this;
  }
  userHistory(userId) {
    const history = this.byUser.get(String(userId)) ?? [];
    return [...history].sort((a, b) => a.timestamp - b.timestamp);
  }
  itemHistory(itemId) {
    const history = this.byItem.get(String(itemId)) ?? [];
    return [...history].sort((a, b) => a.timestamp - b.timestamp);
  }
  userItemSet(userId) {
    return new Set(this.userHistory(userId).map((record) => record.itemId));
  }
  itemUserSet(itemId) {
    return new Set(this.itemHistory(itemId).map((record) => record.userId));
  }
  ratingOf(userId, itemId) {
    const history = this.byUser.get(String(userId)) ?? [];
    let found = null;
    for (const record of history) {
      if (record.itemId === String(itemId)) {
        found = record;
      }
    }
    return found ? found.rating : null;
  }
  userMean(userId) {
    const history = this.byUser.get(String(userId)) ?? [];
    if (history.length === 0) {
      return this.globalMean();
    }
    return mean(history.map((record) => record.rating));
  }
  itemMean(itemId) {
    const history = this.byItem.get(String(itemId)) ?? [];
    if (history.length === 0) {
      return this.globalMean();
    }
    return mean(history.map((record) => record.rating));
  }
  globalMean() {
    if (this.interactions.length === 0) {
      return 0;
    }
    return mean(this.interactions.map((record) => record.rating));
  }
  popularity() {
    const counts = new Map();
    for (const record of this.interactions) {
      counts.set(record.itemId, (counts.get(record.itemId) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([itemId, count]) => ({ itemId, count }))
      .sort((a, b) => b.count - a.count || a.itemId.localeCompare(b.itemId));
  }
  stats() {
    const ratings = this.interactions.map((record) => record.rating);
    const possible = this.users.size * this.items.size;
    const timestamps = this.interactions.map((record) => record.timestamp);
    return {
      users: this.users.size,
      items: this.items.size,
      interactions: this.interactions.length,
      density: possible === 0 ? 0 : this.interactions.length / possible,
      sparsity: possible === 0 ? 1 : 1 - this.interactions.length / possible,
      ratingMean: mean(ratings),
      ratingStd: stdDev(ratings),
      ratingMin: ratings.length ? Math.min(...ratings) : 0,
      ratingMax: ratings.length ? Math.max(...ratings) : 0,
      timeMin: timestamps.length ? Math.min(...timestamps) : 0,
      timeMax: timestamps.length ? Math.max(...timestamps) : 0,
      avgPerUser: this.users.size ? this.interactions.length / this.users.size : 0,
      avgPerItem: this.items.size ? this.interactions.length / this.items.size : 0,
    };
  }
  toJSON() {
    return {
      interactions: this.interactions.map((record) => ({
        userId: record.userId,
        itemId: record.itemId,
        rating: record.rating,
        timestamp: record.timestamp,
      })),
    };
  }
  static fromJSON(data) {
    const store = new InteractionStore();
    store.addMany(data.interactions ?? []);
    return store;
  }
}
export function storeFromRecords(records) {
  const store = new InteractionStore();
  store.addMany(records);
  return store;
}
export function randomSplit(records, testRatio = 0.2, seed = 42) {
  const rng = new SeededRNG(seed);
  const shuffled = rng.shuffle(records);
  const testSize = Math.floor(shuffled.length * testRatio);
  return {
    test: shuffled.slice(0, testSize),
    train: shuffled.slice(testSize),
  };
}
export function temporalSplit(records, testRatio = 0.2) {
  const sorted = [...records].sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0));
  const cut = Math.floor(sorted.length * (1 - testRatio));
  return {
    train: sorted.slice(0, cut),
    test: sorted.slice(cut),
  };
}
export function leaveOneOutSplit(records, seed = 42) {
  const rng = new SeededRNG(seed);
  const byUser = groupByUser(records);
  const train = [];
  const test = [];
  for (const history of byUser.values()) {
    if (history.length < 2) {
      train.push(...history);
      continue;
    }
    const heldIndex = rng.int(0, history.length);
    history.forEach((record, index) => {
      if (index === heldIndex) {
        test.push(record);
      } else {
        train.push(record);
      }
    });
  }
  return { train, test };
}
export function lastItemSplit(records) {
  const byUser = groupByUser(records);
  const train = [];
  const test = [];
  for (const history of byUser.values()) {
    const sorted = [...history].sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0));
    if (sorted.length < 2) {
      train.push(...sorted);
    } else {
      train.push(...sorted.slice(0, -1));
      test.push(sorted[sorted.length - 1]);
    }
  }
  return { train, test };
}
export function kFoldSplit(records, folds = 5, seed = 42) {
  const rng = new SeededRNG(seed);
  const shuffled = rng.shuffle(records);
  const result = [];
  for (let fold = 0; fold < folds; fold++) {
    const test = [];
    const train = [];
    shuffled.forEach((record, index) => {
      if (index % folds === fold) {
        test.push(record);
      } else {
        train.push(record);
      }
    });
    result.push({ fold, train, test });
  }
  return result;
}
export function groupByUser(records) {
  const groups = new Map();
  for (const record of records) {
    const key = String(record.userId);
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key).push(record);
  }
  return groups;
}
export function groupByItem(records) {
  const groups = new Map();
  for (const record of records) {
    const key = String(record.itemId);
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key).push(record);
  }
  return groups;
}
export function relevantByUser(records, threshold = 4) {
  const relevant = new Map();
  for (const record of records) {
    if ((record.rating ?? 1) >= threshold) {
      const key = String(record.userId);
      if (!relevant.has(key)) {
        relevant.set(key, new Set());
      }
      relevant.get(key).add(String(record.itemId));
    }
  }
  return relevant;
}
export function generateLatentFactorData(options = {}) {
  const users = options.users ?? 60;
  const items = options.items ?? 80;
  const factors = options.factors ?? 6;
  const density = options.density ?? 0.12;
  const noise = options.noise ?? 0.35;
  const rng = new SeededRNG(options.seed ?? 7);
  const userFactors = [];
  const itemFactors = [];
  const userBias = [];
  const itemBias = [];
  for (let u = 0; u < users; u++) {
    userFactors.push(rng.normalVector(factors, 0, 0.7));
    userBias.push(rng.normal(0, 0.4));
  }
  for (let i = 0; i < items; i++) {
    itemFactors.push(rng.normalVector(factors, 0, 0.7));
    itemBias.push(rng.normal(0, 0.4));
  }
  const records = [];
  let timestamp = 1700000000;
  for (let u = 0; u < users; u++) {
    for (let i = 0; i < items; i++) {
      if (!rng.bernoulli(density)) {
        continue;
      }
      let latent = 3.4 + userBias[u] + itemBias[i];
      for (let f = 0; f < factors; f++) {
        latent += userFactors[u][f] * itemFactors[i][f];
      }
      const rating = clip(Math.round(latent + rng.normal(0, noise)), 1, 5);
      timestamp += rng.int(60, 86400);
      records.push({ userId: `u${u}`, itemId: `i${i}`, rating, timestamp });
    }
  }
  return { records, userFactors, itemFactors, userBias, itemBias };
}
export function generateClusteredData(options = {}) {
  const users = options.users ?? 90;
  const items = options.items ?? 90;
  const clusters = options.clusters ?? 5;
  const rng = new SeededRNG(options.seed ?? 11);
  const userCluster = Array.from({ length: users }, () => rng.int(0, clusters));
  const itemCluster = Array.from({ length: items }, () => rng.int(0, clusters));
  const records = [];
  let timestamp = 1700000000;
  for (let u = 0; u < users; u++) {
    const historyLength = rng.intInclusive(8, 30);
    const seen = new Set();
    for (let step = 0; step < historyLength; step++) {
      const preferOwn = rng.bernoulli(0.78);
      let item = rng.int(0, items);
      if (preferOwn) {
        const ownItems = [];
        for (let i = 0; i < items; i++) {
          if (itemCluster[i] === userCluster[u]) {
            ownItems.push(i);
          }
        }
        item = rng.choice(ownItems);
      }
      if (seen.has(item)) {
        continue;
      }
      seen.add(item);
      const affinity = itemCluster[item] === userCluster[u] ? 1.3 : -0.8;
      const rating = clip(Math.round(3.4 + affinity + rng.normal(0, 0.5)), 1, 5);
      timestamp += rng.int(100, 5000);
      records.push({ userId: `u${u}`, itemId: `i${item}`, rating, timestamp });
    }
  }
  return { records, userCluster, itemCluster };
}
export function generateSequentialSessions(options = {}) {
  const sessions = options.sessions ?? 120;
  const items = options.items ?? 50;
  const rng = new SeededRNG(options.seed ?? 13);
  const transitions = [];
  for (let i = 0; i < items; i++) {
    const row = new Array(items).fill(0.02);
    row[(i + 1) % items] += 2.5;
    row[(i + 2) % items] += 1.2;
    row[(i + 7) % items] += 0.7;
    transitions.push(row);
  }
  const result = [];
  for (let s = 0; s < sessions; s++) {
    const length = rng.intInclusive(3, 12);
    let current = rng.int(0, items);
    const sequence = [current];
    for (let step = 1; step < length; step++) {
      current = rng.weightedIndex(transitions[current]);
      sequence.push(current);
    }
    result.push({
      sessionId: `s${s}`,
      userId: `u${s % Math.max(1, options.users ?? 40)}`,
      items: sequence.map((item) => `i${item}`),
      timestamps: sequence.map((_, index) => 1700000000 + s * 10000 + index * 300),
    });
  }
  return result;
}
export function generateContentCatalog(options = {}) {
  const items = options.items ?? 60;
  const rng = new SeededRNG(options.seed ?? 17);
  const genres = options.genres ?? ["action", "comedy", "drama", "horror", "romance", "scifi", "fantasy", "crime"];
  const tags = options.tags ?? ["space", "magic", "school", "ocean", "robot", "music", "cooking", "detective", "summer", "winter", "train", "cat"];
  const catalog = [];
  for (let i = 0; i < items; i++) {
    const genre = genres[i % genres.length];
    const chosenTags = rng.sample(tags, rng.intInclusive(2, 4));
    catalog.push({
      itemId: `i${i}`,
      title: `${genre} story ${i}`,
      genres: [genre, rng.choice(genres)],
      tags: chosenTags,
      year: rng.intInclusive(1980, 2025),
      popularity: Math.round(rng.pareto(10, 1.4)),
      quality: clip(rng.normal(3.6, 0.7), 1, 5),
    });
  }
  return catalog;
}
export function sampleNegatives(userId, store, count, rng, popularityWeighted = false) {
  const seen = store.userItemSet(userId);
  const allItems = store.items.toId.filter((itemId) => !seen.has(itemId));
  if (allItems.length === 0) {
    return [];
  }
  if (!popularityWeighted) {
    return rng.sample(allItems, Math.min(count, allItems.length));
  }
  const popularity = new Map(store.popularity().map((entry) => [entry.itemId, entry.count]));
  const weights = allItems.map((itemId) => Math.pow(popularity.get(itemId) ?? 1, 0.75));
  const chosen = new Set();
  let guard = 0;
  while (chosen.size < Math.min(count, allItems.length) && guard < count * 50) {
    chosen.add(rng.weightedChoice(allItems, weights));
    guard += 1;
  }
  return [...chosen];
}
export function buildBPRTriples(records, store, negativesPerPositive = 1, seed = 42) {
  const rng = new SeededRNG(seed);
  const triples = [];
  for (const record of records) {
    const negatives = sampleNegatives(record.userId, store, negativesPerPositive, rng, true);
    for (const negativeItemId of negatives) {
      triples.push({
        userId: String(record.userId),
        positiveItemId: String(record.itemId),
        negativeItemId,
      });
    }
  }
  return triples;
}
export function buildPointwiseSamples(records, store, negativeRatio = 2, seed = 42) {
  const rng = new SeededRNG(seed);
  const samples = [];
  for (const record of records) {
    samples.push({ userId: String(record.userId), itemId: String(record.itemId), label: 1, rating: record.rating });
    const negatives = sampleNegatives(record.userId, store, negativeRatio, rng);
    for (const itemId of negatives) {
      samples.push({ userId: String(record.userId), itemId, label: 0, rating: 0 });
    }
  }
  return rng.shuffle(samples);
}
export function dedupeRecords(records, keep = "last") {
  const map = new Map();
  for (const record of records) {
    const key = `${record.userId}\u0000${record.itemId}`;
    if (keep === "first" && map.has(key)) {
      continue;
    }
    if (keep === "max" && map.has(key) && map.get(key).rating >= record.rating) {
      continue;
    }
    map.set(key, record);
  }
  return [...map.values()];
}
export function filterByMinCounts(records, minUser = 3, minItem = 3) {
  let current = records;
  for (let iteration = 0; iteration < 10; iteration++) {
    const userCounts = new Map();
    const itemCounts = new Map();
    for (const record of current) {
      userCounts.set(record.userId, (userCounts.get(record.userId) ?? 0) + 1);
      itemCounts.set(record.itemId, (itemCounts.get(record.itemId) ?? 0) + 1);
    }
    const next = current.filter((record) => {
      return userCounts.get(record.userId) >= minUser && itemCounts.get(record.itemId) >= minItem;
    });
    if (next.length === current.length) {
      return next;
    }
    current = next;
  }
  return current;
}
export function binarize(records, threshold = 4) {
  return records.map((record) => ({
    ...record,
    rating: record.rating >= threshold ? 1 : 0,
    implicit: record.rating >= threshold,
  }));
}
