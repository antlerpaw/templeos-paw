import { clamp, sum } from "./util.mjs";
export const ANDAGI_FLAVORS = [
  { id: "classic", name: "classic sata andagi", sweetness: 6, cost: 0.85, popularity: 10 },
  { id: "matcha", name: "matcha cloud andagi", sweetness: 4, cost: 1.05, popularity: 7 },
  { id: "sakura", name: "sakura paw andagi", sweetness: 7, cost: 1.1, popularity: 8 },
  { id: "honey", name: "honey deer andagi", sweetness: 9, cost: 1.0, popularity: 8 },
  { id: "sesame", name: "sesame nap andagi", sweetness: 3, cost: 0.95, popularity: 5 },
  { id: "strawberry", name: "strawberry station andagi", sweetness: 8, cost: 1.15, popularity: 9 },
];
export class AndagiBakery {
  constructor() {
    this.batches = [];
    this.counter = 0;
    this.totalBaked = 0;
    this.totalSold = 0;
    this.totalWasted = 0;
  }
  bake(flavorId, count, minute, qualityBonus = 0) {
    const flavor = ANDAGI_FLAVORS.find((f) => f.id === flavorId);
    if (!flavor) {
      throw new Error(`unknown flavor ${flavorId}`);
    }
    if (count <= 0) {
      throw new Error("bake count must be positive");
    }
    this.counter += 1;
    const batch = {
      id: `batch-${this.counter}`,
      flavorId,
      count,
      bakedMinute: minute,
      quality: clamp(0.75 + qualityBonus, 0.3, 1),
      cost: count * flavor.cost,
    };
    this.batches.push(batch);
    this.totalBaked += count;
    return batch;
  }
  freshnessOf(batch, minute) {
    const age = Math.max(0, minute - batch.bakedMinute);
    return clamp(1 - age / 480, 0, 1) * batch.quality;
  }
  stock() {
    return sum(this.batches, (b) => b.count);
  }
  averageFreshness(minute) {
    const total = this.stock();
    if (!total) {
      return 0;
    }
    return sum(this.batches, (b) => this.freshnessOf(b, minute) * b.count) / total;
  }
  sell(count, minute) {
    let remaining = count;
    let sold = 0;
    const sorted = [...this.batches].sort((a, b) => a.bakedMinute - b.bakedMinute);
    for (const batch of sorted) {
      if (remaining <= 0) {
        break;
      }
      const take = Math.min(batch.count, remaining);
      batch.count -= take;
      sold += take;
      remaining -= take;
    }
    this.batches = this.batches.filter((b) => b.count > 0);
    this.totalSold += sold;
    return { sold, freshness: this.averageFreshness(minute), unmet: remaining };
  }
  expireOld(minute, maxAge = 720) {
    let wasted = 0;
    const kept = [];
    for (const batch of this.batches) {
      if (minute - batch.bakedMinute > maxAge) {
        wasted += batch.count;
      } else {
        kept.push(batch);
      }
    }
    this.batches = kept;
    this.totalWasted += wasted;
    return wasted;
  }
  recommendBake(expectedPassengers, minute) {
    const hour = minute / 60;
    const snackRate = hour > 10 && hour < 16 ? 0.42 : 0.28;
    const target = Math.round(expectedPassengers * snackRate);
    const need = Math.max(0, target - this.stock());
    const flavor = ANDAGI_FLAVORS.reduce((best, f) => (f.popularity > best.popularity ? f : best), ANDAGI_FLAVORS[0]);
    return { need, flavorId: flavor.id, target };
  }
  serialize() {
    return { batches: this.batches.map((b) => ({ ...b })), counter: this.counter, totalBaked: this.totalBaked, totalSold: this.totalSold, totalWasted: this.totalWasted };
  }
  static deserialize(data) {
    const bakery = new AndagiBakery();
    bakery.batches = (data.batches || []).map((b) => ({ ...b }));
    bakery.counter = data.counter ?? 0;
    bakery.totalBaked = data.totalBaked ?? 0;
    bakery.totalSold = data.totalSold ?? 0;
    bakery.totalWasted = data.totalWasted ?? 0;
    return bakery;
  }
}
const CLOUD_SHAPES = ["sata andagi", "sleepy cat", "jelonek", "train with tiny ears", "rice ball", "whale", "paw", "teapot", "mochi stack", "umbrella"];
export class CloudSky {
  constructor(rng) {
    this.clouds = [];
    this.counter = 0;
    this.weather = "soft-cloudy";
    this.wind = 0.4;
    if (rng) {
      for (let i = 0; i < 7; i++) {
        this.spawn(rng);
      }
    }
  }
  spawn(rng) {
    this.counter += 1;
    const cloud = {
      id: `cloud-${this.counter}`,
      x: rng.range(-12, 14),
      y: rng.range(-8, 10),
      size: rng.range(0.8, 2.6),
      fluff: rng.range(0.4, 1),
      shape: rng.pick(CLOUD_SHAPES),
      drift: rng.range(0.02, 0.12),
    };
    this.clouds.push(cloud);
    return cloud;
  }
  tick(rng, minutes = 1) {
    for (const cloud of this.clouds) {
      cloud.x += cloud.drift * this.wind * minutes;
      cloud.y += Math.sin(cloud.x * 0.4) * 0.01 * minutes;
    }
    this.clouds = this.clouds.filter((c) => c.x < 18);
    while (this.clouds.length < 6) {
      const cloud = this.spawn(rng);
      cloud.x = -13;
    }
    const roll = rng.next();
    if (roll < 0.02) {
      this.weather = "gentle-rain";
    } else if (roll < 0.05) {
      this.weather = "sunny";
    } else if (roll < 0.08) {
      this.weather = "soft-cloudy";
    }
    this.wind = clamp(this.wind + rng.range(-0.03, 0.03), 0.05, 1.4);
    return this.weather;
  }
  cuteness() {
    if (!this.clouds.length) {
      return 3;
    }
    const fluff = sum(this.clouds, (c) => c.fluff) / this.clouds.length;
    let score = 4 + fluff * 5;
    if (this.weather === "sunny") {
      score += 1;
    }
    if (this.weather === "gentle-rain") {
      score -= 1.2;
    }
    const special = this.clouds.filter((c) => c.shape === "jelonek" || c.shape === "sata andagi").length;
    score += Math.min(1.5, special * 0.5);
    return clamp(score, 0, 10);
  }
  describe() {
    const biggest = [...this.clouds].sort((a, b) => b.size - a.size)[0];
    if (!biggest) {
      return "clear sky, very quiet";
    }
    return `${this.weather}; biggest cloud looks like a ${biggest.shape}`;
  }
  serialize() {
    return { clouds: this.clouds.map((c) => ({ ...c })), counter: this.counter, weather: this.weather, wind: this.wind };
  }
  static deserialize(data) {
    const sky = new CloudSky(null);
    sky.clouds = (data.clouds || []).map((c) => ({ ...c }));
    sky.counter = data.counter ?? 0;
    sky.weather = data.weather ?? "soft-cloudy";
    sky.wind = data.wind ?? 0.4;
    return sky;
  }
}
export class StampRally {
  constructor(stationIds) {
    this.stationIds = [...stationIds];
    this.collectedBy = new Map();
    this.completions = 0;
  }
  collect(passengerId, stationId) {
    if (!this.stationIds.includes(stationId)) {
      return { collected: false, reason: "no stamp here" };
    }
    if (!this.collectedBy.has(passengerId)) {
      this.collectedBy.set(passengerId, new Set());
    }
    const set = this.collectedBy.get(passengerId);
    const isNew = !set.has(stationId);
    set.add(stationId);
    const complete = set.size >= this.stationIds.length;
    if (isNew && complete) {
      this.completions += 1;
    }
    return { collected: isNew, progress: set.size, total: this.stationIds.length, complete };
  }
  progressOf(passengerId) {
    const set = this.collectedBy.get(passengerId);
    return { collected: set ? set.size : 0, total: this.stationIds.length, complete: set ? set.size >= this.stationIds.length : false };
  }
  leaderboard(limit = 5) {
    return [...this.collectedBy.entries()]
      .map(([passengerId, set]) => ({ passengerId, stamps: set.size }))
      .sort((a, b) => b.stamps - a.stamps)
      .slice(0, limit);
  }
  serialize() {
    return { stationIds: this.stationIds, completions: this.completions, collectedBy: [...this.collectedBy.entries()].map(([k, v]) => [k, [...v]]) };
  }
  static deserialize(data) {
    const rally = new StampRally(data.stationIds);
    rally.completions = data.completions ?? 0;
    for (const [key, values] of data.collectedBy || []) {
      rally.collectedBy.set(key, new Set(values));
    }
    return rally;
  }
}
export class DeerGuest {
  constructor() {
    this.name = "Jelonek";
    this.present = false;
    this.stationId = "deer";
    this.mood = 0.7;
    this.visits = 0;
    this.treatsEaten = 0;
    this.photosTaken = 0;
    this.arrivedMinute = null;
    this.leavesMinute = null;
  }
  maybeArrive(rng, minute, context = {}) {
    if (this.present) {
      return false;
    }
    let chance = 0.012;
    if (context.festival) {
      chance += 0.05;
    }
    if (context.weather === "sunny") {
      chance += 0.015;
    }
    if (context.andagiFresh) {
      chance += 0.02;
    }
    const hour = minute / 60;
    if (hour < 6 || hour > 21) {
      chance *= 0.2;
    }
    if (rng.chance(chance)) {
      this.present = true;
      this.visits += 1;
      this.arrivedMinute = minute;
      this.leavesMinute = minute + rng.int(45, 150);
      this.stationId = context.stationId || "deer";
      this.mood = clamp(0.6 + rng.range(0, 0.4), 0, 1);
      return true;
    }
    return false;
  }
  tick(rng, minute) {
    if (!this.present) {
      return null;
    }
    this.mood = clamp(this.mood + rng.range(-0.02, 0.025), 0, 1);
    if (minute >= this.leavesMinute || this.mood < 0.12) {
      this.present = false;
      return "left";
    }
    if (rng.chance(0.08)) {
      this.photosTaken += rng.int(1, 4);
      return "photo";
    }
    return "staying";
  }
  feedAndagi(count = 1) {
    if (!this.present) {
      return { fed: false, reason: "jelonek is not here" };
    }
    this.treatsEaten += count;
    this.mood = clamp(this.mood + 0.08 * count, 0, 1);
    if (this.leavesMinute) {
      this.leavesMinute += 10 * count;
    }
    return { fed: true, mood: this.mood, treatsEaten: this.treatsEaten };
  }
  demandBoost() {
    return this.present ? 1 + 0.35 * this.mood : 1;
  }
  describe() {
    if (!this.present) {
      return "jelonek is somewhere in the meadow, probably napping";
    }
    return `jelonek is visiting ${this.stationId}, mood ${Math.round(this.mood * 100)}%`;
  }
  serialize() {
    return { ...this };
  }
  static deserialize(data) {
    const deer = new DeerGuest();
    Object.assign(deer, data);
    return deer;
  }
}
export function cutenessScore(context = {}) {
  let score = 0;
  score += (context.stationCuteness ?? 5) * 0.28;
  score += (context.skyCuteness ?? 5) * 0.22;
  score += (context.andagiFreshness ?? 0) * 1.8;
  score += context.deerPresent ? 1.6 : 0;
  score += context.festival ? 1.2 : 0;
  score += clamp(context.decorations ?? 0, 0, 10) * 0.12;
  score += context.stampDesk ? 0.5 : 0;
  return clamp(Math.round(score * 10) / 10, 0, 10);
}
export class Decorations {
  constructor() {
    this.items = [];
    this.counter = 0;
  }
  place(kind, stationId, minute) {
    const kinds = ["paper-clouds", "andagi-banner", "paw-lanterns", "deer-sign", "flower-arch", "tiny-flags"];
    if (!kinds.includes(kind)) {
      throw new Error(`unknown decoration ${kind}`);
    }
    this.counter += 1;
    const item = { id: `decor-${this.counter}`, kind, stationId, placedMinute: minute, condition: 1 };
    this.items.push(item);
    return item;
  }
  scoreAt(stationId) {
    return clamp(sum(this.items.filter((i) => i.stationId === stationId), (i) => i.condition * 1.4), 0, 10);
  }
  decay(days = 1) {
    for (const item of this.items) {
      item.condition = clamp(item.condition - 0.03 * days, 0, 1);
    }
    this.items = this.items.filter((i) => i.condition > 0.05);
  }
  serialize() {
    return { items: this.items.map((i) => ({ ...i })), counter: this.counter };
  }
  static deserialize(data) {
    const decorations = new Decorations();
    decorations.items = (data.items || []).map((i) => ({ ...i }));
    decorations.counter = data.counter ?? 0;
    return decorations;
  }
}
