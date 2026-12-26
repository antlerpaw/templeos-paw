import { Rng } from "./rng.mjs";
export function isBossWave(wave) {
  return wave % 10 === 0;
}
export function isMiniBossWave(wave) {
  return wave % 5 === 0 && wave % 10 !== 0;
}
export function unlockedTypes(wave) {
  const types = ["grunt"];
  if (wave >= 2) types.push("runner");
  if (wave >= 3) types.push("swarm");
  if (wave >= 4) types.push("armored");
  if (wave >= 5) types.push("tank");
  if (wave >= 6) types.push("flyer");
  if (wave >= 7) types.push("shielded");
  if (wave >= 8) types.push("regen");
  if (wave >= 9) types.push("splitter");
  if (wave >= 11) types.push("healer");
  if (wave >= 13) types.push("ghost");
  if (wave >= 15) types.push("brute");
  return types;
}
const WEIGHTS = {
  grunt: 30, runner: 18, swarm: 20, armored: 12, tank: 8, flyer: 10,
  shielded: 10, regen: 9, splitter: 9, healer: 5, ghost: 8, brute: 5,
};
export function waveBudget(wave) {
  return 6 + wave * 2.2 + Math.pow(wave, 1.35);
}
export function generateWave(wave, seed = 1) {
  const rng = new Rng((seed >>> 0) ^ Math.imul(wave, 2654435761));
  const groups = [];
  if (wave === 50) {
    groups.push({ type: "finalboss", count: 1, interval: 10, delay: 20 });
    groups.push({ type: "brute", count: 4, interval: 90, delay: 120 });
    groups.push({ type: "healer", count: 3, interval: 110, delay: 200 });
    return finalizeWave(wave, groups);
  }
  if (isBossWave(wave)) {
    groups.push({ type: "boss", count: 1, interval: 10, delay: 30 });
    groups.push({ type: "runner", count: 6 + wave / 2, interval: 26, delay: 90 });
    groups.push({ type: "shielded", count: 3 + wave / 5, interval: 55, delay: 160 });
    return finalizeWave(wave, groups);
  }
  if (isMiniBossWave(wave)) {
    groups.push({ type: "miniboss", count: 1, interval: 10, delay: 40 });
    groups.push({ type: "swarm", count: 10 + wave, interval: 12, delay: 80 });
    groups.push({ type: "grunt", count: 6 + wave, interval: 22, delay: 150 });
    return finalizeWave(wave, groups);
  }
  const types = unlockedTypes(wave);
  const groupCount = Math.min(2 + Math.floor(wave / 3), 6);
  let delay = 10;
  for (let g = 0; g < groupCount; g++) {
    const type = rng.weighted(types.map((t) => ({ value: t, weight: WEIGHTS[t] || 5 })));
    const base = type === "swarm" ? 10 : type === "tank" || type === "brute" ? 2 : 5;
    const count = Math.max(2, Math.round(base + wave * (type === "swarm" ? 0.9 : 0.45) + rng.int(-1, 3)));
    const interval = type === "swarm" ? 9 : type === "runner" ? 14 : type === "tank" ? 55 : 24;
    groups.push({ type, count, interval: Math.max(6, interval - Math.floor(wave / 6)), delay });
    delay += Math.round(count * interval * 0.55) + rng.int(20, 70);
  }
  if (wave >= 6 && rng.chance(0.5)) {
    groups.push({ type: "flyer", count: 3 + Math.floor(wave / 2), interval: 20, delay: delay + 30 });
  }
  return finalizeWave(wave, groups);
}
function finalizeWave(wave, groups) {
  const totalEnemies = groups.reduce((a, g) => a + g.count, 0);
  const duration = Math.max(...groups.map((g) => g.delay + g.count * g.interval));
  return { wave, groups, totalEnemies, estimatedDuration: duration, boss: isBossWave(wave) || wave === 50, miniboss: isMiniBossWave(wave) };
}
export function waveCompositionSummary(waveDef) {
  const counts = {};
  for (const g of waveDef.groups) counts[g.type] = (counts[g.type] || 0) + g.count;
  return counts;
}
export function expandWave(waveDef) {
  const schedule = [];
  for (const g of waveDef.groups) {
    for (let i = 0; i < g.count; i++) {
      schedule.push({ type: g.type, atTick: g.delay + i * g.interval });
    }
  }
  return schedule.sort((a, b) => a.atTick - b.atTick);
}
export class WaveSpawner {
  constructor(waveDef) {
    this.waveDef = waveDef;
    this.schedule = expandWave(waveDef);
    this.index = 0;
    this.elapsed = 0;
  }
  tick() {
    this.elapsed++;
    const due = [];
    while (this.index < this.schedule.length && this.schedule[this.index].atTick <= this.elapsed) {
      due.push(this.schedule[this.index].type);
      this.index++;
    }
    return due;
  }
  get done() {
    return this.index >= this.schedule.length;
  }
  get remaining() {
    return this.schedule.length - this.index;
  }
  serialize() {
    return { wave: this.waveDef.wave, index: this.index, elapsed: this.elapsed, schedule: this.schedule, waveDef: this.waveDef };
  }
  static deserialize(data) {
    const spawner = new WaveSpawner(data.waveDef);
    spawner.schedule = data.schedule;
    spawner.index = data.index;
    spawner.elapsed = data.elapsed;
    return spawner;
  }
}
export function previewWaves(fromWave, count, seed) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const def = generateWave(fromWave + i, seed);
    out.push({ wave: def.wave, total: def.totalEnemies, boss: def.boss, composition: waveCompositionSummary(def) });
  }
  return out;
}
export function difficultyRating(wave) {
  if (wave >= 50) return "final";
  if (isBossWave(wave)) return "boss";
  if (isMiniBossWave(wave)) return "miniboss";
  if (wave < 5) return "easy";
  if (wave < 12) return "medium";
  if (wave < 25) return "hard";
  return "brutal";
}
