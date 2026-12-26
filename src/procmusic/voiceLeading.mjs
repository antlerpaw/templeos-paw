import { mod, pitchClass, motionType, isPerfectInterval } from "./theory.mjs";
import { voicingCandidates, buildChord } from "./chords.mjs";
export function voiceLeadingCost(fromNotes, toNotes, options = {}) {
  const {
    leapPenalty = 0.35, parallelPenalty = 14, crossingPenalty = 20,
    spacingPenalty = 0.6, commonToneBonus = 1.2, bassLeapPenalty = 0.12,
  } = options;
  const from = [...fromNotes].sort((a, b) => a - b);
  const to = [...toNotes].sort((a, b) => a - b);
  const voices = Math.min(from.length, to.length);
  let cost = Math.abs(from.length - to.length) * 4;
  for (let i = 0; i < voices; i++) {
    const movement = Math.abs(to[i] - from[i]);
    cost += movement;
    if (movement > 4) cost += (movement - 4) * leapPenalty * 4;
    if (movement === 0) cost -= commonToneBonus;
    if (i === 0) cost += movement * bassLeapPenalty;
  }
  for (let i = 0; i < voices; i++) {
    for (let j = i + 1; j < voices; j++) {
      const before = mod(from[j] - from[i], 12);
      const after = mod(to[j] - to[i], 12);
      const motion = motionType(from[i], to[i], from[j], to[j]);
      if (before === after && [0, 7].includes(before) && motion === "parallel") {
        cost += parallelPenalty;
      }
      if (before !== after && [0, 7].includes(after) && motion === "similar") {
        cost += parallelPenalty * 0.35;
      }
    }
  }
  for (let i = 1; i < to.length; i++) {
    if (to[i] <= to[i - 1]) cost += crossingPenalty;
    const gap = to[i] - to[i - 1];
    if (gap > 12) cost += (gap - 12) * spacingPenalty;
  }
  return cost;
}
export function movementProfile(fromNotes, toNotes) {
  const from = [...fromNotes].sort((a, b) => a - b);
  const to = [...toNotes].sort((a, b) => a - b);
  return from.slice(0, to.length).map((note, i) => ({
    voice: i, from: note, to: to[i], movement: to[i] - note,
    kind: to[i] === note ? "common" : Math.abs(to[i] - note) <= 2 ? "step" : "leap",
  }));
}
export function totalMovement(fromNotes, toNotes) {
  return movementProfile(fromNotes, toNotes)
    .reduce((sum, voice) => sum + Math.abs(voice.movement), 0);
}
export function commonToneCount(fromNotes, toNotes) {
  const toPcs = new Set(toNotes.map(pitchClass));
  return fromNotes.filter((note) => toPcs.has(pitchClass(note))).length;
}
export function findParallelPerfects(fromNotes, toNotes) {
  const from = [...fromNotes].sort((a, b) => a - b);
  const to = [...toNotes].sort((a, b) => a - b);
  const voices = Math.min(from.length, to.length);
  const problems = [];
  for (let i = 0; i < voices; i++) {
    for (let j = i + 1; j < voices; j++) {
      const before = mod(from[j] - from[i], 12);
      const after = mod(to[j] - to[i], 12);
      const motion = motionType(from[i], to[i], from[j], to[j]);
      if (before === after && [0, 7].includes(before) && motion === "parallel") {
        problems.push({
          voices: [i, j], interval: before === 0 ? "octave/unison" : "fifth",
          from: [from[i], from[j]], to: [to[i], to[j]],
        });
      }
    }
  }
  return problems;
}
export function findDirectPerfects(fromNotes, toNotes) {
  const from = [...fromNotes].sort((a, b) => a - b);
  const to = [...toNotes].sort((a, b) => a - b);
  const voices = Math.min(from.length, to.length);
  const problems = [];
  for (let i = 0; i < voices; i++) {
    for (let j = i + 1; j < voices; j++) {
      const before = mod(from[j] - from[i], 12);
      const after = mod(to[j] - to[i], 12);
      const motion = motionType(from[i], to[i], from[j], to[j]);
      if (before !== after && [0, 7].includes(after) && motion === "similar") {
        problems.push({ voices: [i, j], interval: after === 0 ? "octave" : "fifth" });
      }
    }
  }
  return problems;
}
export function hasVoiceCrossing(notes) {
  const sorted = [...notes];
  return sorted.some((note, i) => i > 0 && note <= sorted[i - 1]);
}
export function spacingIssues(notes, maxGap = 12) {
  const sorted = [...notes].sort((a, b) => a - b);
  const issues = [];
  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i] - sorted[i - 1];
    if (gap > maxGap) issues.push({ voices: [i - 1, i], gap });
    if (gap === 0) issues.push({ voices: [i - 1, i], gap, doubled: true });
  }
  return issues;
}
export function doubledPitchClasses(notes) {
  const counts = new Map();
  for (const note of notes) counts.set(pitchClass(note), (counts.get(pitchClass(note)) ?? 0) + 1);
  return [...counts.entries()].filter(([, count]) => count > 1).map(([pc]) => pc);
}
export function bestVoicing(previousNotes, rootMidi, quality, options = {}) {
  const { low = 48, high = 76, rng = null, randomness = 0 } = options;
  const candidates = voicingCandidates(rootMidi, quality, low, high);
  if (!candidates.length) return buildChord(rootMidi, quality);
  if (!previousNotes?.length) {
    return candidates.sort((a, b) =>
      Math.abs(a[0] - rootMidi) - Math.abs(b[0] - rootMidi))[0];
  }
  let best = null;
  let bestCost = Infinity;
  for (const candidate of candidates) {
    let cost = voiceLeadingCost(previousNotes, candidate, options);
    if (rng && randomness > 0) cost += rng.float(0, randomness);
    if (cost < bestCost) {
      bestCost = cost;
      best = candidate;
    }
  }
  return best;
}
export function voiceLeadProgression(chords, options = {}) {
  const { low = 48, high = 76, startOctave = 60 } = options;
  const voiced = [];
  let previous = null;
  for (const chord of chords) {
    const rootMidi = chord.rootMidi ?? (startOctave - mod(startOctave, 12) + mod(chord.rootPc, 12));
    const notes = bestVoicing(previous, rootMidi, chord.quality ?? "major", { ...options, low, high });
    voiced.push({ ...chord, notes, cost: previous ? voiceLeadingCost(previous, notes) : 0 });
    previous = notes;
  }
  return voiced;
}
export function optimizeProgression(chords, options = {}) {
  const candidateSets = chords.map((chord) => {
    const rootMidi = chord.rootMidi ?? 60 - mod(60, 12) + mod(chord.rootPc, 12);
    return voicingCandidates(rootMidi, chord.quality ?? "major", options.low ?? 48, options.high ?? 76);
  });
  if (candidateSets.some((set) => !set.length)) return voiceLeadProgression(chords, options);
  let states = candidateSets[0].map((notes) => ({ notes, path: [notes], cost: 0 }));
  const beamWidth = options.beamWidth ?? 24;
  for (let i = 1; i < candidateSets.length; i++) {
    const next = [];
    for (const state of states) {
      for (const candidate of candidateSets[i]) {
        next.push({
          notes: candidate, path: [...state.path, candidate],
          cost: state.cost + voiceLeadingCost(state.notes, candidate, options),
        });
      }
    }
    next.sort((a, b) => a.cost - b.cost);
    states = next.slice(0, beamWidth);
  }
  states.sort((a, b) => a.cost - b.cost);
  const best = states[0];
  return chords.map((chord, i) => ({
    ...chord, notes: best.path[i],
    cost: i === 0 ? 0 : voiceLeadingCost(best.path[i - 1], best.path[i]),
  }));
}
export function smoothBassLine(chords, low = 36, high = 55) {
  const line = [];
  let previous = null;
  for (const chord of chords) {
    const pc = mod(chord.rootPc ?? pitchClass(chord.notes?.[0] ?? 60), 12);
    const candidates = [];
    for (let note = low; note <= high; note++) {
      if (pitchClass(note) === pc) candidates.push(note);
    }
    const chosen = previous === null
      ? candidates[Math.floor(candidates.length / 2)]
      : candidates.sort((a, b) => Math.abs(a - previous) - Math.abs(b - previous))[0];
    line.push(chosen);
    previous = chosen;
  }
  return line;
}
export function resolveLeadingTone(note, keyRootPc) {
  if (pitchClass(note) === mod(keyRootPc + 11, 12)) return note + 1;
  if (pitchClass(note) === mod(keyRootPc + 1, 12)) return note - 1;
  return note;
}
export function resolveChordTones(notes, keyRootPc) {
  return notes.map((note) => resolveLeadingTone(note, keyRootPc));
}
export function checkVoiceLeading(voicedChords) {
  const report = { parallels: [], direct: [], crossings: [], spacing: [], totalCost: 0, ok: true };
  for (let i = 1; i < voicedChords.length; i++) {
    const from = voicedChords[i - 1].notes ?? voicedChords[i - 1];
    const to = voicedChords[i].notes ?? voicedChords[i];
    report.parallels.push(...findParallelPerfects(from, to).map((p) => ({ ...p, index: i })));
    report.direct.push(...findDirectPerfects(from, to).map((p) => ({ ...p, index: i })));
    report.totalCost += voiceLeadingCost(from, to);
  }
  voicedChords.forEach((chord, i) => {
    const notes = chord.notes ?? chord;
    if (hasVoiceCrossing(notes)) report.crossings.push({ index: i, notes });
    report.spacing.push(...spacingIssues(notes).map((issue) => ({ ...issue, index: i })));
  });
  report.ok = report.parallels.length === 0 && report.crossings.length === 0;
  report.averageCost = voicedChords.length > 1 ? report.totalCost / (voicedChords.length - 1) : 0;
  return report;
}
export function contraryMotionRatio(voicedChords) {
  let contrary = 0;
  let total = 0;
  for (let i = 1; i < voicedChords.length; i++) {
    const from = [...(voicedChords[i - 1].notes ?? voicedChords[i - 1])].sort((a, b) => a - b);
    const to = [...(voicedChords[i].notes ?? voicedChords[i])].sort((a, b) => a - b);
    if (from.length >= 2 && to.length >= 2) {
      total++;
      const bass = Math.sign(to[0] - from[0]);
      const soprano = Math.sign(to[to.length - 1] - from[from.length - 1]);
      if (bass !== 0 && bass === -soprano) contrary++;
    }
  }
  return total ? contrary / total : 0;
}
export function ensureNoParallels(previous, candidate, rootMidi, quality, options = {}) {
  if (!findParallelPerfects(previous, candidate).length) return candidate;
  const alternatives = voicingCandidates(rootMidi, quality, options.low ?? 48, options.high ?? 76)
    .filter((notes) => !findParallelPerfects(previous, notes).length)
    .sort((a, b) => voiceLeadingCost(previous, a) - voiceLeadingCost(previous, b));
  return alternatives[0] ?? candidate;
}
export function voiceRanges(voicedChords) {
  const maxVoices = Math.max(0, ...voicedChords.map((c) => (c.notes ?? c).length));
  return Array.from({ length: maxVoices }, (_, voice) => {
    const notes = voicedChords.map((c) => [...(c.notes ?? c)].sort((a, b) => a - b)[voice])
      .filter((note) => note !== undefined);
    return { voice, low: Math.min(...notes), high: Math.max(...notes), range: Math.max(...notes) - Math.min(...notes) };
  });
}
export { isPerfectInterval };
