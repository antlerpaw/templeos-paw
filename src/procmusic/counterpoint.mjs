import { mod, motionType, isStep, pitchClass, consonanceScore } from "./theory.mjs";
import { findParallelPerfects, findDirectPerfects } from "./voiceLeading.mjs";
export const COUNTERPOINT_RULES = [
  { id: "parallel-fifths", severity: "error", description: "No parallel perfect fifths" },
  { id: "parallel-octaves", severity: "error", description: "No parallel octaves" },
  { id: "direct-perfect", severity: "warning", description: "Avoid direct perfect intervals in outer voices" },
  { id: "dissonance", severity: "warning", description: "Strong-beat dissonances need preparation/resolution" },
  { id: "voice-crossing", severity: "error", description: "Voices should not cross" },
  { id: "voice-overlap", severity: "warning", description: "Avoid voice overlap" },
  { id: "melodic-augmented", severity: "error", description: "No melodic augmented intervals" },
  { id: "melodic-seventh", severity: "warning", description: "Avoid melodic sevenths" },
  { id: "large-leap", severity: "warning", description: "Leaps larger than octave are forbidden" },
  { id: "unresolved-leading", severity: "warning", description: "Leading tone should resolve to tonic" },
  { id: "doubled-leading", severity: "error", description: "Never double the leading tone" },
  { id: "spacing", severity: "warning", description: "Upper voices within an octave" },
  { id: "range", severity: "warning", description: "Keep voices in singable ranges" },
  { id: "repeated-note", severity: "info", description: "Excessive repeated notes weaken line" },
  { id: "contrary-preference", severity: "info", description: "Prefer contrary motion" },
];
export const VOICE_RANGES = {
  soprano: [60, 81], alto: [55, 74], tenor: [48, 69], bass: [41, 62],
  melody: [55, 86], harmony: [50, 79], bassline: [31, 55],
};
export function verticalInterval(lower, upper) {
  return Math.abs(upper - lower);
}
export function isDissonant(lower, upper) {
  return consonanceScore(upper - lower) < 0.5;
}
export function checkTwoVoices(lower, upper, options = {}) {
  const violations = [];
  const length = Math.min(lower.length, upper.length);
  for (let i = 0; i < length; i++) {
    if (lower[i] === null || upper[i] === null) continue;
    if (lower[i] > upper[i]) {
      violations.push({ rule: "voice-crossing", severity: "error", index: i,
        message: `voices cross at ${i}` });
    }
    const interval = mod(upper[i] - lower[i], 12);
    if ([1, 2, 6, 10, 11].includes(interval) && i % (options.strongEvery ?? 2) === 0) {
      violations.push({ rule: "dissonance", severity: "warning", index: i, interval,
        message: `strong dissonance at ${i}` });
    }
    if (i === 0) continue;
    if (lower[i - 1] === null || upper[i - 1] === null) continue;
    const before = mod(upper[i - 1] - lower[i - 1], 12);
    const motion = motionType(lower[i - 1], lower[i], upper[i - 1], upper[i]);
    if (before === interval && interval === 7 && motion === "parallel") {
      violations.push({ rule: "parallel-fifths", severity: "error", index: i,
        message: `parallel fifths into ${i}` });
    }
    if (before === interval && interval === 0 && motion === "parallel") {
      violations.push({ rule: "parallel-octaves", severity: "error", index: i,
        message: `parallel octaves into ${i}` });
    }
    if (before !== interval && [0, 7].includes(interval) && motion === "similar") {
      const leap = Math.abs(upper[i] - upper[i - 1]) > 2;
      if (leap) violations.push({ rule: "direct-perfect", severity: "warning", index: i,
        message: `direct perfect at ${i}` });
    }
    if (upper[i] < lower[i - 1] || lower[i] > upper[i - 1]) {
      violations.push({ rule: "voice-overlap", severity: "warning", index: i,
        message: `voice overlap at ${i}` });
    }
  }
  violations.push(...checkMelodicLine(lower, "lower"));
  violations.push(...checkMelodicLine(upper, "upper"));
  return summarizeViolations(violations, length);
}
export function checkMelodicLine(notes, voice = "voice", options = {}) {
  const violations = [];
  let repeats = 0;
  for (let i = 1; i < notes.length; i++) {
    if (notes[i] === null || notes[i - 1] === null) continue;
    const interval = notes[i] - notes[i - 1];
    const size = Math.abs(interval);
    if (size === 0) repeats++;
    else repeats = 0;
    if (size > 12) violations.push({ rule: "large-leap", severity: "warning", index: i, voice,
      message: `${voice} leap ${interval} at ${i}` });
    if (size === 6 && options.strict) violations.push({ rule: "melodic-augmented",
      severity: "error", index: i, voice, message: `${voice} tritone leap at ${i}` });
    if ([10, 11].includes(size)) violations.push({ rule: "melodic-seventh",
      severity: "warning", index: i, voice, message: `${voice} seventh leap at ${i}` });
    if (size > 4 && i + 1 < notes.length && notes[i + 1] !== null) {
      const recovery = notes[i + 1] - notes[i];
      if (Math.sign(recovery) === Math.sign(interval) && Math.abs(recovery) > 2) {
        violations.push({ rule: "leap-recovery", severity: "warning", index: i + 1, voice,
          message: `${voice} leap not recovered by step` });
      }
    }
    if (repeats >= 3) violations.push({ rule: "repeated-note", severity: "info", index: i, voice,
      message: `${voice} repeated note run` });
  }
  return violations;
}
export function checkVoiceLeadingFull(voicedChords, options = {}) {
  const violations = [];
  const keyRootPc = options.keyRootPc ?? 0;
  voicedChords.forEach((chord, index) => {
    const notes = [...(chord.notes ?? chord)].sort((a, b) => a - b);
    const leadingCount = notes.filter((note) => pitchClass(note) === mod(keyRootPc + 11, 12)).length;
    if (leadingCount > 1) violations.push({ rule: "doubled-leading", severity: "error", index,
      message: `doubled leading tone at chord ${index}` });
    for (let i = 1; i < notes.length - 1; i++) {
      if (notes[i + 1] - notes[i] > 12) violations.push({ rule: "spacing", severity: "warning",
        index, message: `wide spacing at chord ${index}` });
    }
    notes.forEach((note, voice) => {
      const names = ["bass", "tenor", "alto", "soprano"];
      const range = VOICE_RANGES[names[Math.min(voice, 3)]];
      if (options.checkRanges && (note < range[0] - 7 || note > range[1] + 7)) {
        violations.push({ rule: "range", severity: "warning", index, voice,
          message: `voice ${voice} out of range` });
      }
    });
    if (index === 0) return;
    const previous = [...(voicedChords[index - 1].notes ?? voicedChords[index - 1])].sort((a, b) => a - b);
    for (const problem of findParallelPerfects(previous, notes)) {
      violations.push({ rule: problem.interval.includes("fifth") ? "parallel-fifths" : "parallel-octaves",
        severity: "error", index, voices: problem.voices,
        message: `parallel ${problem.interval} into chord ${index}` });
    }
    for (const problem of findDirectPerfects(previous, notes)) {
      violations.push({ rule: "direct-perfect", severity: "warning", index,
        voices: problem.voices, message: `direct ${problem.interval} into chord ${index}` });
    }
    previous.forEach((note, voice) => {
      if (pitchClass(note) === mod(keyRootPc + 11, 12) && notes[voice] !== undefined &&
          pitchClass(notes[voice]) !== mod(keyRootPc, 12) && voice === previous.length - 1) {
        violations.push({ rule: "unresolved-leading", severity: "warning", index, voice,
          message: "soprano leading tone unresolved" });
      }
    });
  });
  return summarizeViolations(violations, voicedChords.length);
}
export function summarizeViolations(violations, length = 0) {
  const errors = violations.filter((v) => v.severity === "error");
  const warnings = violations.filter((v) => v.severity === "warning");
  const score = Math.max(0, 100 - errors.length * 18 - warnings.length * 5 -
    violations.filter((v) => v.severity === "info").length);
  return {
    violations, errors, warnings, ok: errors.length === 0, score,
    density: length ? violations.length / length : 0,
    byRule: Object.fromEntries([...new Set(violations.map((v) => v.rule))]
      .map((rule) => [rule, violations.filter((v) => v.rule === rule).length])),
  };
}
export function speciesCounterpoint(cantus, options = {}) {
  const { species = 1, keyRootPc = 0, above = true } = options;
  const consonantOffsets = above ? [0, 3, 4, 7, 8, 9, 12] : [0, -3, -4, -7, -8, -9, -12];
  const counter = [];
  let previous = null;
  cantus.forEach((note, i) => {
    const candidates = consonantOffsets.map((offset) => note + offset)
      .filter((candidate) => candidate >= 48 && candidate <= 84);
    candidates.sort((a, b) => {
      const costA = previous === null ? Math.abs(a - (note + 7)) : Math.abs(a - previous) +
        (Math.abs(a - previous) > 4 ? 6 : 0);
      const costB = previous === null ? Math.abs(b - (note + 7)) : Math.abs(b - previous) +
        (Math.abs(b - previous) > 4 ? 6 : 0);
      return costA - costB;
    });
    let chosen = candidates.find((candidate) => {
      if (previous === null || i === 0) return true;
      const before = mod(previous - cantus[i - 1], 12);
      const after = mod(candidate - note, 12);
      const motion = motionType(cantus[i - 1], note, previous, candidate);
      return !(before === after && [0, 7].includes(before) && motion === "parallel");
    }) ?? candidates[0];
    if (i === cantus.length - 1) chosen = note + (above ? 12 : 0);
    if (i === cantus.length - 2 && above) {
      const leading = note + 11 - mod(note - keyRootPc, 12);
      if (Math.abs(leading - chosen) <= 7) chosen = leading;
    }
    if (species >= 2 && i > 0 && previous !== null && Math.abs(chosen - previous) > 2) {
      counter.push(Math.round((previous + chosen) / 2));
    }
    counter.push(chosen);
    previous = chosen;
  });
  return counter;
}
export function checkSpecies(cantus, counter) {
  const lower = cantus.map((note, i) => Math.min(note, counter[i] ?? note));
  const upper = cantus.map((note, i) => Math.max(note, counter[i] ?? note));
  return checkTwoVoices(lower, upper);
}
export function imitation(leader, delaySteps = 2, transposeDegrees = 0, rootMidi = 60) {
  void rootMidi;
  const follower = Array(delaySteps).fill(null);
  for (const note of leader) follower.push(note === null ? null : note + transposeDegrees);
  return follower.slice(0, leader.length + delaySteps);
}
export function canon(leader, voices = 3, delaySteps = 2, intervals = [0, 7, 12]) {
  return Array.from({ length: voices }, (_, voice) =>
    imitation(leader, delaySteps * voice, intervals[voice % intervals.length]));
}
export function fugueExposition(subject, answerInterval = 7) {
  return {
    subject,
    answer: subject.map((note) => note === null ? null : note + answerInterval),
    countersubject: subject.map((note) => note === null ? null : note - 5),
    entries: ["alto subject", "soprano answer", "bass subject", "tenor answer"],
  };
}
export function suspensionResolution(lower, upper) {
  const interval = mod(upper - lower, 12);
  if (interval === 5) return upper - 1;
  if (interval === 2) return upper - 2;
  if (interval === 10) return upper - 1;
  if (interval === 7) return upper - 2;
  return upper;
}
export function passingTone(from, to) {
  if (Math.abs(to - from) < 3) return null;
  return Math.round((from + to) / 2);
}
export function neighborTone(note, direction = 1) {
  return note + direction * 2;
}
export function appoggiatura(target, direction = 1) {
  return target + direction * 2;
}
export function motionStatistics(lower, upper) {
  const stats = { parallel: 0, similar: 0, contrary: 0, oblique: 0, static: 0 };
  const length = Math.min(lower.length, upper.length);
  for (let i = 1; i < length; i++) {
    const motion = motionType(lower[i - 1], lower[i], upper[i - 1], upper[i]);
    stats[motion] = (stats[motion] ?? 0) + 1;
  }
  const total = Math.max(1, length - 1);
  return { ...stats, contraryRatio: stats.contrary / total, parallelRatio: stats.parallel / total };
}
export function independenceScore(lower, upper) {
  const stats = motionStatistics(lower, upper);
  const rhythmDiversity = lower.filter((note, i) => (note === null) !== (upper[i] === null)).length /
    Math.max(1, lower.length);
  return Math.min(1, stats.contraryRatio * 0.7 + rhythmDiversity * 0.3 + 0.2);
}
export function fixParallels(lower, upper) {
  const fixed = [...upper];
  for (let i = 1; i < Math.min(lower.length, fixed.length); i++) {
    const before = mod(fixed[i - 1] - lower[i - 1], 12);
    const after = mod(fixed[i] - lower[i], 12);
    const motion = motionType(lower[i - 1], lower[i], fixed[i - 1], fixed[i]);
    if (before === after && [0, 7].includes(before) && motion === "parallel") {
      fixed[i] += isStep(fixed[i], fixed[i] + 2) ? 2 : -2;
      if (mod(fixed[i] - lower[i], 12) === before) fixed[i] -= 4;
    }
  }
  return fixed;
}
export function gradeCounterpoint(report) {
  if (report.score >= 95) return "excellent";
  if (report.score >= 85) return "good";
  if (report.score >= 70) return "acceptable";
  if (report.score >= 50) return "needs work";
  return "poor";
}
