import { Rng, clamp, mean, sigmoid, approach } from "./rng.mjs";
import { SUBJECT_DEFS, subjectById } from "./content.mjs";
export function subjectGraph() {
  const graph = {};
  for (const s of SUBJECT_DEFS) graph[s.id] = [...s.prereq];
  return graph;
}
export function prerequisitesOf(subjectId, transitive = true) {
  const seen = new Set();
  const stack = [...(subjectById(subjectId)?.prereq ?? [])];
  while (stack.length) {
    const id = stack.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    if (transitive) stack.push(...(subjectById(id)?.prereq ?? []));
  }
  return [...seen];
}
export function dependentsOf(subjectId) {
  return SUBJECT_DEFS.filter((s) => prerequisitesOf(s.id).includes(subjectId)).map((s) => s.id);
}
export function topologicalOrder() {
  const order = [];
  const state = new Map();
  const visit = (id) => {
    if (state.get(id) === 2) return;
    if (state.get(id) === 1) throw new Error("prerequisite cycle at " + id);
    state.set(id, 1);
    for (const p of subjectById(id)?.prereq ?? []) visit(p);
    state.set(id, 2);
    order.push(id);
  };
  for (const s of SUBJECT_DEFS) visit(s.id);
  return order;
}
export function createMastery(seed = 1) {
  const rng = new Rng("mastery:" + seed);
  const mastery = {};
  for (const s of SUBJECT_DEFS) {
    mastery[s.id] = {
      subjectId: s.id,
      level: clamp(rng.gaussian(32, 9), 5, 70),
      xp: 0,
      lessons: 0,
      homeworkDone: 0,
      homeworkMissed: 0,
      bestQuiz: 0,
      streak: 0,
      lastStudiedDay: -99,
      skills: Object.fromEntries(s.skills.map((k) => [k, clamp(rng.gaussian(30, 10), 0, 80)])),
    };
  }
  return mastery;
}
export function masteryBand(level) {
  if (level >= 90) return "sparkling";
  if (level >= 75) return "confident";
  if (level >= 60) return "steady";
  if (level >= 45) return "growing";
  if (level >= 30) return "sprouting";
  return "seedling";
}
export function effectiveDifficulty(subjectId, mastery) {
  const def = subjectById(subjectId);
  const level = mastery?.[subjectId]?.level ?? 30;
  const prereqPenalty = prerequisitesOf(subjectId).reduce((acc, p) => {
    const pl = mastery?.[p]?.level ?? 30;
    return acc + clamp((55 - pl) / 220, 0, 0.18);
  }, 0);
  return clamp(def.difficulty - level / 260 + prereqPenalty, 0.03, 0.98);
}
export function learnGain(subjectId, mastery, opts = {}) {
  const focus = clamp(opts.focus ?? 0.7, 0, 1);
  const energy = clamp(opts.energy ?? 70, 0, 100) / 100;
  const mood = clamp(opts.mood ?? 60, 0, 100) / 100;
  const teacher = clamp(opts.teacher ?? 0.75, 0, 1);
  const diff = effectiveDifficulty(subjectId, mastery);
  const level = mastery?.[subjectId]?.level ?? 30;
  const headroom = clamp((100 - level) / 100, 0.05, 1);
  const base = 4.4 * focus * (0.45 + energy * 0.55) * (0.7 + mood * 0.4) * (0.6 + teacher * 0.6);
  const challengeBonus = 1 + sigmoid((diff - 0.45) * 4) * 0.35;
  return base * headroom * challengeBonus * (opts.multiplier ?? 1);
}
export function applyLesson(mastery, subjectId, opts = {}) {
  const entry = mastery[subjectId];
  if (!entry) throw new Error("unknown subject " + subjectId);
  const gain = learnGain(subjectId, mastery, opts);
  entry.level = clamp(entry.level + gain, 0, 100);
  entry.xp += Math.round(gain * 12);
  entry.lessons++;
  entry.lastStudiedDay = opts.day ?? entry.lastStudiedDay;
  const skills = Object.keys(entry.skills);
  const focusSkill = opts.skill && entry.skills[opts.skill] !== undefined ? opts.skill : skills[entry.lessons % skills.length];
  entry.skills[focusSkill] = clamp(entry.skills[focusSkill] + gain * 1.25, 0, 100);
  for (const p of prerequisitesOf(subjectId, false)) {
    if (mastery[p]) mastery[p].level = clamp(mastery[p].level + gain * 0.12, 0, 100);
  }
  return { subjectId, gain, level: entry.level, band: masteryBand(entry.level), skill: focusSkill };
}
export function applyStudy(mastery, subjectId, minutes = 30, opts = {}) {
  const blocks = Math.max(1, Math.round(minutes / 25));
  let totalGain = 0;
  for (let i = 0; i < blocks; i++) {
    const fatigue = 1 - i * 0.16;
    const r = applyLesson(mastery, subjectId, { ...opts, multiplier: 0.55 * Math.max(0.3, fatigue), focus: clamp((opts.focus ?? 0.75) - i * 0.05, 0.1, 1) });
    totalGain += r.gain;
  }
  return { subjectId, minutes, gain: totalGain, level: mastery[subjectId].level };
}
export function forgetting(mastery, currentDay, rate = 0.012) {
  const changed = [];
  for (const entry of Object.values(mastery)) {
    const idle = Math.max(0, currentDay - entry.lastStudiedDay);
    if (idle <= 2) continue;
    const before = entry.level;
    entry.level = clamp(approach(entry.level, 18, rate * Math.min(idle, 14), 1), 0, 100);
    if (Math.abs(before - entry.level) > 0.01) changed.push({ subjectId: entry.subjectId, before, after: entry.level, idle });
  }
  return changed;
}
export function quizScore(subjectId, mastery, rng, opts = {}) {
  const level = mastery?.[subjectId]?.level ?? 30;
  const diff = effectiveDifficulty(subjectId, mastery);
  const focus = clamp(opts.focus ?? 0.7, 0, 1);
  const expected = clamp(34 + level * 0.66 - diff * 18 + (focus - 0.6) * 14, 2, 99);
  const noise = rng.gaussian(0, opts.sd ?? 8);
  const score = clamp(Math.round(expected + noise), 0, 100);
  return { subjectId, score, expected: Math.round(expected), grade: gradeLetter(score) };
}
export function gradeLetter(score) {
  if (score >= 93) return "S";
  if (score >= 85) return "A";
  if (score >= 75) return "B";
  if (score >= 65) return "C";
  if (score >= 55) return "D";
  if (score >= 45) return "E";
  return "F";
}
export function gradePoints(letter) {
  return { S: 4.0, A: 3.7, B: 3.0, C: 2.3, D: 1.7, E: 1.0, F: 0 }[letter] ?? 0;
}
export function recordQuiz(mastery, subjectId, score) {
  const entry = mastery[subjectId];
  entry.bestQuiz = Math.max(entry.bestQuiz, score);
  if (score >= 75) entry.streak++;
  else entry.streak = 0;
  entry.level = clamp(entry.level + (score - 60) / 55, 0, 100);
  return entry;
}
export function weakestSubjects(mastery, n = 3) {
  return Object.values(mastery).sort((a, b) => a.level - b.level).slice(0, n).map((e) => e.subjectId);
}
export function strongestSubjects(mastery, n = 3) {
  return Object.values(mastery).sort((a, b) => b.level - a.level).slice(0, n).map((e) => e.subjectId);
}
export function averageMastery(mastery) {
  return mean(Object.values(mastery), (e) => e.level);
}
export function weightedMastery(mastery) {
  let num = 0;
  let den = 0;
  for (const s of SUBJECT_DEFS) {
    num += (mastery[s.id]?.level ?? 0) * s.credits;
    den += s.credits;
  }
  return den ? num / den : 0;
}
export function studyPlan(mastery, minutes = 120, examInDays = 20) {
  const urgency = clamp(1 - examInDays / 40, 0.2, 1);
  const ranked = SUBJECT_DEFS.map((s) => {
    const level = mastery[s.id]?.level ?? 30;
    const need = clamp((82 - level) / 82, 0, 1);
    const weight = need * (0.6 + s.difficulty) * s.credits * (0.7 + urgency * 0.6);
    return { subjectId: s.id, level, weight };
  }).sort((a, b) => b.weight - a.weight);
  const totalWeight = ranked.reduce((a, r) => a + r.weight, 0) || 1;
  return ranked
    .map((r) => ({ subjectId: r.subjectId, minutes: Math.max(0, Math.round((r.weight / totalWeight) * minutes / 5) * 5), level: Math.round(r.level) }))
    .filter((r) => r.minutes >= 10)
    .slice(0, 5);
}
export function skillProfile(mastery) {
  const out = {};
  for (const entry of Object.values(mastery)) {
    for (const [skill, level] of Object.entries(entry.skills)) out[skill] = Math.max(out[skill] ?? 0, level);
  }
  return out;
}
export function unlocksFor(mastery) {
  const unlocks = [];
  for (const s of SUBJECT_DEFS) {
    const ready = prerequisitesOf(s.id).every((p) => (mastery[p]?.level ?? 0) >= 45);
    unlocks.push({ subjectId: s.id, ready, missing: prerequisitesOf(s.id).filter((p) => (mastery[p]?.level ?? 0) < 45) });
  }
  return unlocks;
}
