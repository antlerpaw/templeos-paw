import { NoteType, noteEndBeat } from "./chart.mjs";
import { playInputs } from "./engine.mjs";
import { clamp, createRng, gaussian, mean, stddev } from "./util.mjs";

export const BOT_PROFILES = Object.freeze({
  sleepyCloud: Object.freeze({
    name: "sleepyCloud",
    label: "Senna Chmurka",
    meanError: 0.028,
    errorStddev: 0.052,
    missChance: 0.09,
    holdDropChance: 0.12,
    flickWrongChance: 0.18,
    chordDropChance: 0.14,
    fatiguePerMinute: 0.35,
    learningRate: 0.04,
  }),
  afternoonFriend: Object.freeze({
    name: "afternoonFriend",
    label: "Popoludniowa Kolezanka",
    meanError: 0.008,
    errorStddev: 0.034,
    missChance: 0.035,
    holdDropChance: 0.05,
    flickWrongChance: 0.07,
    chordDropChance: 0.05,
    fatiguePerMinute: 0.18,
    learningRate: 0.06,
  }),
  stampMaster: Object.freeze({
    name: "stampMaster",
    label: "Mistrzyni Pieczatek",
    meanError: 0.001,
    errorStddev: 0.016,
    missChance: 0.006,
    holdDropChance: 0.01,
    flickWrongChance: 0.015,
    chordDropChance: 0.01,
    fatiguePerMinute: 0.06,
    learningRate: 0.02,
  }),
  sataDreamer: Object.freeze({
    name: "sataDreamer",
    label: "Marzycielka Sata Andagi",
    meanError: -0.014,
    errorStddev: 0.041,
    missChance: 0.055,
    holdDropChance: 0.08,
    flickWrongChance: 0.1,
    chordDropChance: 0.08,
    fatiguePerMinute: 0.25,
    learningRate: 0.09,
  }),
});
export function resolveProfile(profile) {
  if (typeof profile === "string") {
    const found = BOT_PROFILES[profile];
    if (!found) throw new Error(`unknown bot profile ${profile}`);
    return { ...found };
  }
  return { ...BOT_PROFILES.afternoonFriend, ...profile };
}
export class RhythmBot {
  constructor(profile = "afternoonFriend", seed = 1) {
    this.profile = resolveProfile(profile);
    this.seed = seed;
    this.plays = 0;
    this.experience = 0;
  }
  skillFactor() {
    const learned = 1 - Math.min(0.45, this.experience * this.profile.learningRate);
    return clamp(learned, 0.45, 1);
  }
  errorAt(timeSeconds, rng) {
    const fatigue = 1 + (timeSeconds / 60) * this.profile.fatiguePerMinute;
    const stddevNow = this.profile.errorStddev * this.skillFactor() * fatigue;
    return gaussian(rng, this.profile.meanError * this.skillFactor(), stddevNow);
  }
  inputsForChart(chart, seedOverride = null) {
    const rng = createRng(seedOverride ?? this.seed + this.plays * 1009);
    const inputs = [];
    const errors = [];
    const byBeat = new Map();
    for (const note of chart.notes) {
      const key = note.beat.toFixed(6);
      byBeat.set(key, (byBeat.get(key) ?? 0) + 1);
    }
    for (const note of chart.notes) {
      const time = chart.bpmMap.beatToTime(note.beat);
      const endTime = chart.bpmMap.beatToTime(noteEndBeat(note));
      const isChord = byBeat.get(note.beat.toFixed(6)) > 1;
      const missChance = this.profile.missChance * this.skillFactor() + (isChord ? this.profile.chordDropChance : 0);
      if (rng.chance(clamp(missChance, 0, 0.9))) {
        errors.push({ noteId: note.id, error: null, missedIntentionally: true });
        continue;
      }
      const error = this.errorAt(time, rng);
      errors.push({ noteId: note.id, error, missedIntentionally: false });
      const hitTime = Math.max(0, time + error);
      if (note.type === NoteType.TAP) {
        inputs.push({ kind: "down", lane: note.lane, time: hitTime });
        inputs.push({ kind: "up", lane: note.lane, time: hitTime + 0.055 });
      } else if (note.type === NoteType.FLICK) {
        let direction = note.direction;
        if (rng.chance(this.profile.flickWrongChance * this.skillFactor())) {
          const others = ["up", "down", "left", "right"].filter((item) => item !== direction);
          direction = others[rng.int(0, others.length - 1)];
        }
        inputs.push({ kind: "flick", lane: note.lane, direction, time: hitTime });
      } else if (note.type === NoteType.HOLD) {
        inputs.push({ kind: "down", lane: note.lane, time: hitTime });
        const drop = rng.chance(this.profile.holdDropChance * this.skillFactor());
        const releaseTime = drop ? hitTime + (endTime - hitTime) * rng.range(0.25, 0.7) : endTime + Math.abs(gaussian(rng, 0, 0.015));
        inputs.push({ kind: "up", lane: note.lane, time: Math.max(hitTime + 0.05, releaseTime) });
      } else if (note.type === NoteType.SLIDE) {
        inputs.push({ kind: "down", lane: note.lane, time: hitTime });
        const midTime = (hitTime + endTime) / 2;
        inputs.push({ kind: "slide", lane: note.endLane, time: midTime });
        inputs.push({ kind: "up", lane: note.endLane, time: endTime + 0.01 });
      }
    }
    inputs.sort((a, b) => a.time - b.time);
    return { inputs, errors };
  }
  play(chart, seedOverride = null) {
    const { inputs, errors } = this.inputsForChart(chart, seedOverride);
    const { game, results, hash } = playInputs(chart, inputs);
    this.plays += 1;
    this.experience += results.accuracy;
    return { inputs, errors, game, results, hash, profile: this.profile.name };
  }
  train(sessions = 1, quality = 0.8) {
    this.experience += sessions * quality;
    return this.skillFactor();
  }
  describe() {
    return {
      name: this.profile.name,
      label: this.profile.label,
      plays: this.plays,
      experience: this.experience,
      skillFactor: this.skillFactor(),
      expectedStddevMs: this.profile.errorStddev * this.skillFactor() * 1000,
    };
  }
}
export function createBot(profile, seed) {
  return new RhythmBot(profile, seed);
}
export function simulateBot(chart, profile = "afternoonFriend", seed = 1) {
  return createBot(profile, seed).play(chart);
}
export function simulateBotMany(chart, profile = "afternoonFriend", runs = 20, seed = 1) {
  const outcomes = [];
  for (let run = 0; run < runs; run += 1) {
    const bot = createBot(profile, seed + run * 7919);
    outcomes.push(bot.play(chart).results);
  }
  const accuracies = outcomes.map((result) => result.accuracy);
  const scores = outcomes.map((result) => result.score);
  const clearRate = outcomes.filter((result) => result.cleared).length / Math.max(1, runs);
  const fullComboRate = outcomes.filter((result) => result.fullCombo).length / Math.max(1, runs);
  const grades = {};
  for (const result of outcomes) grades[result.grade] = (grades[result.grade] ?? 0) + 1;
  return {
    runs,
    meanAccuracy: mean(accuracies),
    stddevAccuracy: stddev(accuracies),
    minAccuracy: Math.min(...accuracies),
    maxAccuracy: Math.max(...accuracies),
    meanScore: mean(scores),
    clearRate,
    fullComboRate,
    grades,
    outcomes,
  };
}
export function analyzeErrors(errors) {
  const values = errors.filter((entry) => entry.error !== null).map((entry) => entry.error);
  return {
    count: values.length,
    skipped: errors.length - values.length,
    mean: mean(values),
    stddev: stddev(values),
    earlyRate: values.length ? values.filter((value) => value < -0.008).length / values.length : 0,
    lateRate: values.length ? values.filter((value) => value > 0.008).length / values.length : 0,
    withinPerfectRate: values.length ? values.filter((value) => Math.abs(value) <= 0.045).length / values.length : 0,
  };
}
export function botForLevel(level) {
  if (level <= 3) return "sleepyCloud";
  if (level <= 7) return "afternoonFriend";
  if (level <= 10) return "sataDreamer";
  return "stampMaster";
}
export function handicapProfile(profile, handicap) {
  const base = resolveProfile(profile);
  const factor = clamp(1 - handicap * 0.08, 0.4, 1.8);
  return {
    ...base,
    errorStddev: base.errorStddev * factor,
    missChance: clamp(base.missChance * factor, 0, 0.9),
    holdDropChance: clamp(base.holdDropChance * factor, 0, 0.9),
  };
}
