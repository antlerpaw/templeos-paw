import { SeededRandom, clamp, clamp01, midiToNoteName, noteNameToMidi } from './util.mjs';
import { formantScaleForVoice } from './vowels.mjs';
function sectionDef(id, label, voiceType, low, high, tessituraLow, tessituraHigh, pan, gainDb, vibratoRate, vibratoDepth) {
  return { id, label, voiceType, low, high, tessituraLow, tessituraHigh, pan, gainDb, vibratoRate, vibratoDepth };
}
export const SECTIONS = {
  soprano: sectionDef('soprano', 'Soprano', 'soprano', 60, 84, 65, 79, -0.32, 0, 5.6, 34),
  alto: sectionDef('alto', 'Alto', 'alto', 53, 74, 57, 69, -0.12, -1.2, 5.2, 28),
  tenor: sectionDef('tenor', 'Tenor', 'tenor', 48, 72, 53, 67, 0.14, -0.8, 5.4, 30),
  bass: sectionDef('bass', 'Bass', 'bass', 41, 64, 45, 59, 0.34, -0.4, 4.9, 24),
  mezzo: sectionDef('mezzo', 'Mezzo-soprano', 'mezzo', 57, 79, 60, 74, -0.22, -0.6, 5.4, 32),
  baritone: sectionDef('baritone', 'Baritone', 'baritone', 45, 67, 50, 62, 0.24, -0.6, 5.1, 27),
  countertenor: sectionDef('countertenor', 'Countertenor', 'countertenor', 55, 76, 60, 71, -0.05, -1.5, 5.5, 26),
  boy: sectionDef('boy', 'Boy treble', 'boy', 60, 81, 64, 76, -0.25, -1, 4.6, 12),
};
export const SATB = ['soprano', 'alto', 'tenor', 'bass'];
export function getSection(id) {
  const found = SECTIONS[id];
  if (!found) throw new Error('unknown section: ' + id);
  return found;
}
export function sectionRange(id) {
  const section = getSection(id);
  return { low: section.low, high: section.high, lowName: midiToNoteName(section.low), highName: midiToNoteName(section.high) };
}
export function isInRange(sectionId, midi) {
  const section = getSection(sectionId);
  return midi >= section.low && midi <= section.high;
}
export function isInTessitura(sectionId, midi) {
  const section = getSection(sectionId);
  return midi >= section.tessituraLow && midi <= section.tessituraHigh;
}
export function rangePenalty(sectionId, midi) {
  const section = getSection(sectionId);
  if (midi < section.low) return (section.low - midi) * 4 + 12;
  if (midi > section.high) return (midi - section.high) * 4 + 12;
  if (midi < section.tessituraLow) return (section.tessituraLow - midi) * 0.7;
  if (midi > section.tessituraHigh) return (midi - section.tessituraHigh) * 0.9;
  return 0;
}
export class Singer {
  constructor(sectionId, index, options = {}) {
    const section = getSection(sectionId);
    this.section = sectionId;
    this.index = index;
    this.id = sectionId + '-' + (index + 1);
    const random = new SeededRandom((options.seed ?? 5) + index * 131 + section.low * 17);
    this.detuneCents = random.gaussian(0, options.detuneStdCents ?? 6);
    this.formantScale = formantScaleForVoice(section.voiceType) * (1 + random.gaussian(0, 0.022));
    this.vibratoRate = section.vibratoRate * (1 + random.gaussian(0, 0.045));
    this.vibratoDepth = section.vibratoDepth * (1 + random.gaussian(0, 0.16));
    this.vibratoPhase = random.range(0, Math.PI * 2);
    this.breathiness = clamp01((options.breathiness ?? 0.14) * (1 + random.gaussian(0, 0.3)));
    this.brightness = clamp(random.gaussian(0, 0.24), -0.8, 0.8);
    this.timingOffsetSec = random.gaussian(0, options.timingStdSec ?? 0.011);
    this.gain = Math.pow(10, random.gaussian(0, 0.9) / 20);
    this.panOffset = random.gaussian(0, 0.09);
    this.seed = Math.floor(random.range(1, 1000000000));
  }
  voiceOptions(sampleRate) {
    return {
      sampleRate,
      voiceType: getSection(this.section).voiceType,
      formantScale: this.formantScale,
      seed: this.seed,
      breathiness: this.breathiness,
      brightness: this.brightness,
      vibrato: { rateHz: this.vibratoRate, depthCents: this.vibratoDepth, phase: this.vibratoPhase },
    };
  }
}
export class ChoirSection {
  constructor(sectionId, singerCount = 6, options = {}) {
    this.id = sectionId;
    this.definition = getSection(sectionId);
    this.singers = [];
    for (let i = 0; i < singerCount; i++) this.singers.push(new Singer(sectionId, i, options));
    this.gainDb = options.gainDb ?? this.definition.gainDb;
    this.pan = options.pan ?? this.definition.pan;
    this.muted = options.muted ?? false;
    this.solo = options.solo ?? false;
  }
  get singerCount() {
    return this.singers.length;
  }
  divisiGroups(groupCount) {
    const groups = [];
    const count = Math.max(1, Math.min(groupCount, this.singers.length || 1));
    for (let g = 0; g < count; g++) groups.push([]);
    this.singers.forEach((singer, index) => groups[index % count].push(singer));
    return groups;
  }
  assignDivisi(pitches) {
    if (!pitches.length) return [];
    const groups = this.divisiGroups(pitches.length);
    return pitches.map((midi, index) => ({
      section: this.id,
      divisiIndex: index,
      midi: typeof midi === 'string' ? noteNameToMidi(midi) : midi,
      singers: groups[index],
      inRange: isInRange(this.id, typeof midi === 'string' ? noteNameToMidi(midi) : midi),
    }));
  }
  checkPitch(midi) {
    return {
      midi,
      name: midiToNoteName(midi),
      inRange: isInRange(this.id, midi),
      inTessitura: isInTessitura(this.id, midi),
      penalty: rangePenalty(this.id, midi),
    };
  }
}
export function createSATB(options = {}) {
  const counts = options.singers || {};
  const choir = {};
  for (const id of SATB) {
    choir[id] = new ChoirSection(id, counts[id] ?? options.singersPerSection ?? 6, options);
  }
  return choir;
}
export function totalSingers(choir) {
  return Object.values(choir).reduce((sum, section) => sum + section.singerCount, 0);
}
export function assignChordToSATB(pitches, previous = null) {
  const sorted = pitches.map((p) => (typeof p === 'string' ? noteNameToMidi(p) : p)).sort((a, b) => b - a);
  if (sorted.length > 4) throw new Error('assignChordToSATB accepts at most 4 pitches, use divisi for more');
  const assignment = {};
  if (sorted.length === 3 && isInRange('bass', sorted[2] - 12) && isInRange('tenor', sorted[2])) {
    assignment.soprano = sorted[0];
    assignment.alto = sorted[1];
    assignment.tenor = sorted[2];
    assignment.bass = sorted[2] - 12;
  } else {
    const chosen = sorted.length === 3 ? ['soprano', 'alto', 'bass'] : SATB.slice(0, sorted.length);
    chosen.forEach((sectionId, index) => {
      assignment[sectionId] = sorted[index];
    });
  }
  if (previous) {
    for (const sectionId of Object.keys(assignment)) {
      let midi = assignment[sectionId];
      const prev = previous[sectionId];
      if (prev !== undefined) {
        while (midi - prev > 6 && isInRange(sectionId, midi - 12)) midi -= 12;
        while (prev - midi > 6 && isInRange(sectionId, midi + 12)) midi += 12;
        assignment[sectionId] = midi;
      }
    }
  }
  return assignment;
}
export function voiceLeadingCost(fromAssignment, toAssignment) {
  let cost = 0;
  let moves = 0;
  for (const sectionId of Object.keys(toAssignment)) {
    if (fromAssignment[sectionId] === undefined) continue;
    const interval = Math.abs(toAssignment[sectionId] - fromAssignment[sectionId]);
    cost += interval;
    if (interval > 7) cost += (interval - 7) * 1.6;
    if (interval === 0) cost -= 0.4;
    moves += 1;
  }
  return { total: cost, average: moves ? cost / moves : 0, moves };
}
export function checkVoiceCrossing(assignment) {
  const problems = [];
  const pairs = [['soprano', 'alto'], ['alto', 'tenor'], ['tenor', 'bass']];
  for (const [upper, lower] of pairs) {
    if (assignment[upper] !== undefined && assignment[lower] !== undefined) {
      if (assignment[upper] < assignment[lower]) {
        problems.push({ type: 'crossing', upper, lower, upperMidi: assignment[upper], lowerMidi: assignment[lower] });
      }
      const spacing = assignment[upper] - assignment[lower];
      if (upper !== 'tenor' && spacing > 12) {
        problems.push({ type: 'spacing', upper, lower, spacing });
      }
    }
  }
  return problems;
}
export function checkParallelFifthsOctaves(prev, next) {
  const problems = [];
  const ids = Object.keys(next).filter((id) => prev[id] !== undefined);
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = ids[i];
      const b = ids[j];
      const prevInterval = Math.abs(prev[a] - prev[b]) % 12;
      const nextInterval = Math.abs(next[a] - next[b]) % 12;
      const movedA = next[a] !== prev[a];
      const movedB = next[b] !== prev[b];
      if (!movedA || !movedB) continue;
      if (prevInterval === 7 && nextInterval === 7) problems.push({ type: 'parallel-fifths', voices: [a, b] });
      if (prevInterval === 0 && nextInterval === 0) problems.push({ type: 'parallel-octaves', voices: [a, b] });
    }
  }
  return problems;
}
export function balanceGains(choir, options = {}) {
  const gains = {};
  const reference = options.referenceSingers ?? 6;
  for (const [id, section] of Object.entries(choir)) {
    const countCompensation = Math.sqrt(reference / Math.max(1, section.singerCount));
    const sectionGain = Math.pow(10, (section.gainDb ?? 0) / 20);
    gains[id] = section.muted ? 0 : countCompensation * sectionGain;
  }
  const anySolo = Object.values(choir).some((section) => section.solo);
  if (anySolo) {
    for (const [id, section] of Object.entries(choir)) {
      if (!section.solo) gains[id] = 0;
    }
  }
  return gains;
}
export function suggestTransposition(events, sectionId) {
  const midis = events.filter((e) => e.section === sectionId).map((e) => e.midi);
  if (!midis.length) return 0;
  let bestShift = 0;
  let bestPenalty = Infinity;
  for (let shift = -12; shift <= 12; shift++) {
    const penalty = midis.reduce((sum, midi) => sum + rangePenalty(sectionId, midi + shift), 0) + Math.abs(shift) * 0.6;
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestShift = shift;
    }
  }
  return bestShift;
}
export function sectionStats(events, sectionId) {
  const own = events.filter((e) => e.section === sectionId);
  if (!own.length) return { section: sectionId, notes: 0, low: null, high: null, outOfRange: 0 };
  const midis = own.map((e) => e.midi);
  return {
    section: sectionId,
    notes: own.length,
    low: Math.min(...midis),
    high: Math.max(...midis),
    lowName: midiToNoteName(Math.min(...midis)),
    highName: midiToNoteName(Math.max(...midis)),
    outOfRange: own.filter((e) => !isInRange(sectionId, e.midi)).length,
    totalDuration: own.reduce((sum, e) => sum + e.duration, 0),
  };
}
