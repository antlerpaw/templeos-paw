import { generatePatternChart } from "./chart.mjs";
import { clamp, createRng, seedFromString } from "./util.mjs";

export const STAMP_KINDS = ["cloud", "sata", "sunset", "stamp-star", "teacup", "ribbon"];
export const CAMPAIGN_STAGES = [
  { id: "cloud-morning", title: "Poranna chmurka", lanes: 4, bpm: 112, bars: 6, density: 0.4, seed: 101, stamp: "cloud", unlockAfter: null },
  { id: "sata-snack", title: "Przekaska sata andagi", lanes: 4, bpm: 120, bars: 8, density: 0.5, seed: 202, stamp: "sata", unlockAfter: "cloud-morning" },
  { id: "afternoon-tea", title: "Herbatka popoludniu", lanes: 4, bpm: 126, bars: 8, density: 0.55, seed: 303, stamp: "teacup", unlockAfter: "sata-snack" },
  { id: "ribbon-wind", title: "Wstazka na wietrze", lanes: 6, bpm: 132, bars: 10, density: 0.55, seed: 404, stamp: "ribbon", unlockAfter: "afternoon-tea" },
  { id: "sunset-stamp", title: "Pieczatka zachodu", lanes: 6, bpm: 138, bars: 10, density: 0.62, seed: 505, stamp: "sunset", unlockAfter: "ribbon-wind" },
  { id: "cloud-parade", title: "Parada chmurek", lanes: 6, bpm: 144, bars: 12, density: 0.66, seed: 606, stamp: "cloud", unlockAfter: "sunset-stamp" },
  { id: "sata-festival", title: "Festiwal sata andagi", lanes: 8, bpm: 150, bars: 12, density: 0.68, seed: 707, stamp: "sata", unlockAfter: "cloud-parade" },
  { id: "star-stamp-office", title: "Biuro gwiazdowych pieczatek", lanes: 8, bpm: 158, bars: 14, density: 0.72, seed: 808, stamp: "stamp-star", unlockAfter: "sata-festival" },
  { id: "lady-afternoon", title: "Pani Popoludnie", lanes: 8, bpm: 166, bars: 16, density: 0.76, seed: 909, stamp: "sunset", unlockAfter: "star-stamp-office" },
];
export function stageById(stageId) {
  return CAMPAIGN_STAGES.find((stage) => stage.id === stageId) ?? null;
}
export function chartForStage(stageId) {
  const stage = stageById(stageId);
  if (!stage) throw new Error(`unknown stage ${stageId}`);
  const chart = generatePatternChart({
    id: stage.id,
    title: stage.title,
    lanes: stage.lanes,
    bpm: stage.bpm,
    bars: stage.bars,
    density: stage.density,
    seed: stage.seed,
  });
  chart.meta.stageId = stage.id;
  chart.meta.stamp = stage.stamp;
  return chart;
}
export function starsForResults(results) {
  if (!results.cleared) return 0;
  if (results.allPerfect) return 3;
  if (results.accuracy >= 0.95 && results.fullCombo) return 3;
  if (results.accuracy >= 0.9) return 2;
  return 1;
}
export const ACHIEVEMENTS = [
  { id: "first-clear", title: "Pierwsza chmurka", description: "Ukoncz pierwszy utwor", check: (p) => p.totalClears >= 1 },
  { id: "full-combo", title: "Bez potkniecia", description: "Zdobadz full combo", check: (p) => p.fullCombos >= 1 },
  { id: "all-perfect", title: "Idealne popoludnie", description: "Zdobadz all perfect", check: (p) => p.allPerfects >= 1 },
  { id: "combo-100", title: "Sto w rzedu", description: "Combo 100", check: (p) => p.bestCombo >= 100 },
  { id: "stamp-collector", title: "Kolekcjonerka pieczatek", description: "Zbierz 5 pieczatek", check: (p) => p.totalStamps() >= 5 },
  { id: "cloud-walker", title: "Spacer po chmurach", description: "Ukoncz 5 etapow kampanii", check: (p) => p.clearedStages().length >= 5 },
  { id: "sata-lover", title: "Milosc do sata andagi", description: "Zdobadz 3 pieczatki sata", check: (p) => (p.stamps.sata ?? 0) >= 3 },
  { id: "marathon", title: "Dlugi spacer", description: "Zagraj 25 partii", check: (p) => p.totalPlays >= 25 },
];
export const SHOP_ITEMS = [
  { id: "cloud-note-skin", title: "Nutki-chmurki", kind: "noteSkin", price: 120 },
  { id: "sata-note-skin", title: "Nutki sata andagi", kind: "noteSkin", price: 180 },
  { id: "sunset-theme", title: "Motyw zachodu", kind: "theme", price: 220 },
  { id: "ribbon-trail", title: "Wstazkowy slad", kind: "effect", price: 150 },
  { id: "stamp-frame", title: "Ramka pieczatek", kind: "frame", price: 90 },
  { id: "teacup-mascot", title: "Maskotka filiżanki", kind: "mascot", price: 300 },
];
export class PlayerProgress {
  constructor(data = {}) {
    this.playerName = data.playerName ?? "Ivi-cloud";
    this.coins = data.coins ?? 0;
    this.stageRecords = data.stageRecords ?? {};
    this.stamps = data.stamps ?? {};
    this.achievements = new Set(data.achievements ?? []);
    this.inventory = new Set(data.inventory ?? []);
    this.equipped = data.equipped ?? {};
    this.totalPlays = data.totalPlays ?? 0;
    this.totalClears = data.totalClears ?? 0;
    this.fullCombos = data.fullCombos ?? 0;
    this.allPerfects = data.allPerfects ?? 0;
    this.bestCombo = data.bestCombo ?? 0;
    this.history = data.history ?? [];
  }
  isUnlocked(stageId) {
    const stage = stageById(stageId);
    if (!stage) return false;
    if (!stage.unlockAfter) return true;
    const previous = this.stageRecords[stage.unlockAfter];
    return Boolean(previous && previous.cleared);
  }
  unlockedStages() {
    return CAMPAIGN_STAGES.filter((stage) => this.isUnlocked(stage.id)).map((stage) => stage.id);
  }
  clearedStages() {
    return Object.entries(this.stageRecords).filter(([, record]) => record.cleared).map(([id]) => id);
  }
  totalStamps() {
    return Object.values(this.stamps).reduce((total, count) => total + count, 0);
  }
  totalStars() {
    return Object.values(this.stageRecords).reduce((total, record) => total + (record.stars ?? 0), 0);
  }
  completionRatio() {
    return this.clearedStages().length / CAMPAIGN_STAGES.length;
  }
  recordResult(stageId, results) {
    const stage = stageById(stageId);
    if (!stage) throw new Error(`unknown stage ${stageId}`);
    if (!this.isUnlocked(stageId)) throw new Error(`stage ${stageId} is locked`);
    const previous = this.stageRecords[stageId] ?? { bestScore: 0, bestAccuracy: 0, stars: 0, cleared: false, plays: 0 };
    const stars = starsForResults(results);
    const firstClear = results.cleared && !previous.cleared;
    const record = {
      bestScore: Math.max(previous.bestScore, results.score),
      bestAccuracy: Math.max(previous.bestAccuracy, results.accuracy),
      bestGrade: results.accuracy >= previous.bestAccuracy ? results.grade : previous.bestGrade ?? results.grade,
      stars: Math.max(previous.stars, stars),
      cleared: previous.cleared || results.cleared,
      plays: previous.plays + 1,
      lastPlayedGrade: results.grade,
    };
    this.stageRecords[stageId] = record;
    this.totalPlays += 1;
    if (results.cleared) this.totalClears += 1;
    if (results.fullCombo) this.fullCombos += 1;
    if (results.allPerfect) this.allPerfects += 1;
    this.bestCombo = Math.max(this.bestCombo, results.maxCombo);
    const coinsEarned = Math.round(results.score / 500) + stars * 10 + (firstClear ? 50 : 0);
    this.coins += coinsEarned;
    let stampEarned = null;
    if (results.cleared) {
      stampEarned = stage.stamp;
      this.stamps[stampEarned] = (this.stamps[stampEarned] ?? 0) + 1;
      if (results.fullCombo) {
        this.stamps["stamp-star"] = (this.stamps["stamp-star"] ?? 0) + 1;
      }
    }
    const newlyUnlocked = CAMPAIGN_STAGES.filter((candidate) => candidate.unlockAfter === stageId && this.isUnlocked(candidate.id)).map((candidate) => candidate.id);
    const newAchievements = this.#checkAchievements();
    const entry = {
      stageId,
      score: results.score,
      accuracy: results.accuracy,
      grade: results.grade,
      stars,
      firstClear,
      coinsEarned,
      stampEarned,
      newlyUnlocked,
      newAchievements,
    };
    this.history.push(entry);
    return entry;
  }
  #checkAchievements() {
    const earned = [];
    for (const achievement of ACHIEVEMENTS) {
      if (this.achievements.has(achievement.id)) continue;
      if (achievement.check(this)) {
        this.achievements.add(achievement.id);
        earned.push(achievement.id);
      }
    }
    return earned;
  }
  buyItem(itemId) {
    const item = SHOP_ITEMS.find((candidate) => candidate.id === itemId);
    if (!item) throw new Error(`unknown item ${itemId}`);
    if (this.inventory.has(itemId)) return { ok: false, reason: "already-owned", item };
    if (this.coins < item.price) return { ok: false, reason: "not-enough-coins", item, missing: item.price - this.coins };
    this.coins -= item.price;
    this.inventory.add(itemId);
    return { ok: true, item, coinsLeft: this.coins };
  }
  equipItem(itemId) {
    const item = SHOP_ITEMS.find((candidate) => candidate.id === itemId);
    if (!item) throw new Error(`unknown item ${itemId}`);
    if (!this.inventory.has(itemId)) return { ok: false, reason: "not-owned", item };
    this.equipped[item.kind] = itemId;
    return { ok: true, item, equipped: { ...this.equipped } };
  }
  nextStage() {
    for (const stage of CAMPAIGN_STAGES) {
      if (this.isUnlocked(stage.id) && !this.stageRecords[stage.id]?.cleared) return stage.id;
    }
    return null;
  }
  summary() {
    return {
      playerName: this.playerName,
      coins: this.coins,
      cleared: this.clearedStages().length,
      totalStages: CAMPAIGN_STAGES.length,
      completionRatio: this.completionRatio(),
      stars: this.totalStars(),
      maxStars: CAMPAIGN_STAGES.length * 3,
      stamps: { ...this.stamps },
      totalStamps: this.totalStamps(),
      achievements: [...this.achievements],
      totalPlays: this.totalPlays,
      bestCombo: this.bestCombo,
      nextStage: this.nextStage(),
    };
  }
  toJSON() {
    return {
      playerName: this.playerName,
      coins: this.coins,
      stageRecords: this.stageRecords,
      stamps: this.stamps,
      achievements: [...this.achievements],
      inventory: [...this.inventory],
      equipped: this.equipped,
      totalPlays: this.totalPlays,
      totalClears: this.totalClears,
      fullCombos: this.fullCombos,
      allPerfects: this.allPerfects,
      bestCombo: this.bestCombo,
      history: this.history,
    };
  }
  static fromJSON(data) {
    return new PlayerProgress(typeof data === "string" ? JSON.parse(data) : data);
  }
}
export function dailyChallenge(dateString) {
  const seed = seedFromString(`rhythm2-daily-${dateString}`);
  const rng = createRng(seed);
  const lanes = [4, 6, 8][rng.int(0, 2)];
  const bpm = rng.int(118, 168);
  const chart = generatePatternChart({
    id: `daily-${dateString}`,
    title: `Codzienna chmurka ${dateString}`,
    lanes,
    bpm,
    bars: rng.int(8, 14),
    density: clamp(rng.range(0.45, 0.78), 0.2, 0.9),
    seed,
  });
  return { date: dateString, seed, lanes, bpm, chart, stamp: STAMP_KINDS[rng.int(0, STAMP_KINDS.length - 1)] };
}
export function weeklyChallenge(weekString) {
  const days = [];
  for (let day = 0; day < 7; day += 1) days.push(dailyChallenge(`${weekString}-day${day + 1}`));
  return { week: weekString, days, totalNotes: days.reduce((total, day) => total + day.chart.notes.length, 0) };
}
export function campaignMap(progress) {
  return CAMPAIGN_STAGES.map((stage, index) => ({
    index,
    id: stage.id,
    title: stage.title,
    lanes: stage.lanes,
    bpm: stage.bpm,
    stamp: stage.stamp,
    unlocked: progress.isUnlocked(stage.id),
    cleared: Boolean(progress.stageRecords[stage.id]?.cleared),
    stars: progress.stageRecords[stage.id]?.stars ?? 0,
    bestScore: progress.stageRecords[stage.id]?.bestScore ?? 0,
  }));
}
