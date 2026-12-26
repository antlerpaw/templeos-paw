export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const FLAT_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
export const A4_FREQ = 440;
export const A4_MIDI = 69;
export const SPEED_OF_SOUND = 343;
export function clamp(value, lo, hi) {
  if (value < lo) return lo;
  if (value > hi) return hi;
  return value;
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function midiToFreq(midi, a4 = A4_FREQ) {
  return a4 * Math.pow(2, (midi - A4_MIDI) / 12);
}
export function freqToMidi(freq, a4 = A4_FREQ) {
  if (!(freq > 0)) throw new RangeError("freq must be positive");
  return A4_MIDI + 12 * Math.log2(freq / a4);
}
export function centsBetween(freqA, freqB) {
  if (!(freqA > 0) || !(freqB > 0)) throw new RangeError("freq must be positive");
  return 1200 * Math.log2(freqB / freqA);
}
export function detuneFreq(freq, cents) {
  return freq * Math.pow(2, cents / 1200);
}
export function pitchClass(midi) {
  return ((Math.round(midi) % 12) + 12) % 12;
}
export function octaveOf(midi) {
  return Math.floor(Math.round(midi) / 12) - 1;
}
export function midiToName(midi, flats = false) {
  const m = Math.round(midi);
  const names = flats ? FLAT_NAMES : NOTE_NAMES;
  return names[pitchClass(m)] + String(octaveOf(m));
}
export function nameToMidi(name) {
  const match = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(String(name).trim());
  if (!match) throw new SyntaxError("bad note name: " + name);
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[match[1].toUpperCase()];
  let pc = base;
  if (match[2] === "#") pc += 1;
  if (match[2] === "b") pc -= 1;
  return (Number(match[3]) + 1) * 12 + pc;
}
export function transposeMidi(midi, semitones) {
  return midi + semitones;
}
export function intervalName(semitones) {
  const names = ["P1", "m2", "M2", "m3", "M3", "P4", "TT", "P5", "m6", "M6", "m7", "M7", "P8"];
  const octaves = Math.floor(Math.abs(semitones) / 12);
  const rest = Math.abs(semitones) % 12;
  if (octaves === 0) return names[rest];
  return names[rest] + "+" + octaves + "oct";
}
export function mulberry32(seed) {
  let state = (seed >>> 0) || 1;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function gaussian(rng) {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
export function hashString(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
export const VALVE_SEMITONES = [2, 1, 3];
export function valveCombination(semitonesDown) {
  if (semitonesDown < 0 || semitonesDown > 6) return null;
  const combos = [];
  for (let mask = 0; mask < 8; mask++) {
    let sum = 0;
    const valves = [];
    for (let v = 0; v < 3; v++) {
      if (mask & (1 << v)) {
        sum += VALVE_SEMITONES[v];
        valves.push(v + 1);
      }
    }
    if (sum === semitonesDown) combos.push(valves);
  }
  combos.sort((a, b) => a.length - b.length);
  return combos.length ? combos[0] : null;
}
export function allValveCombinations(semitonesDown) {
  const out = [];
  for (let mask = 0; mask < 8; mask++) {
    let sum = 0;
    const valves = [];
    for (let v = 0; v < 3; v++) {
      if (mask & (1 << v)) {
        sum += VALVE_SEMITONES[v];
        valves.push(v + 1);
      }
    }
    if (sum === semitonesDown) out.push(valves);
  }
  return out;
}
export function valveTubeRatio(semitonesDown) {
  return Math.pow(2, semitonesDown / 12);
}
export function valveIntonationErrorCents(valves) {
  let ideal = 0;
  let actual = 1;
  for (const v of valves) {
    ideal += VALVE_SEMITONES[v - 1];
    actual += valveTubeRatio(VALVE_SEMITONES[v - 1]) - 1;
  }
  const idealRatio = valveTubeRatio(ideal);
  return centsBetween(actual, idealRatio);
}
export function tubeLengthForFreq(freq, temperatureC = 20) {
  const c = 331.3 + 0.606 * temperatureC;
  return c / (2 * freq);
}
export function fundamentalForLength(lengthM, temperatureC = 20) {
  const c = 331.3 + 0.606 * temperatureC;
  return c / (2 * lengthM);
}
export function endCorrection(bellRadiusM) {
  return 0.6 * bellRadiusM;
}
export function harmonicSeries(fundamentalFreq, count = 16) {
  const out = [];
  for (let n = 1; n <= count; n++) {
    const freq = fundamentalFreq * n;
    const midiFloat = freqToMidi(freq);
    const nearest = Math.round(midiFloat);
    out.push({
      partial: n,
      freq,
      midiFloat,
      nearestMidi: nearest,
      name: midiToName(nearest),
      centsDeviation: (midiFloat - nearest) * 100,
      playable: n >= 2,
    });
  }
  return out;
}
export function nearestHarmonic(fundamentalFreq, targetFreq) {
  const ratio = targetFreq / fundamentalFreq;
  const partial = Math.max(1, Math.round(ratio));
  const freq = fundamentalFreq * partial;
  return { partial, freq, centsDeviation: centsBetween(targetFreq, freq) };
}
export function brassFingering(soundingMidi, pedalMidi) {
  let best = null;
  for (let down = 0; down <= 6; down++) {
    const openPedal = pedalMidi - down;
    const openFreq = midiToFreq(openPedal);
    const targetFreq = midiToFreq(soundingMidi);
    const harm = nearestHarmonic(openFreq, targetFreq);
    if (harm.partial < 2 || harm.partial > 16) continue;
    const score = Math.abs(harm.centsDeviation) + down * 2 + harm.partial * 0.5;
    if (!best || score < best.score) {
      best = {
        valves: valveCombination(down) || [],
        semitonesDown: down,
        partial: harm.partial,
        centsDeviation: harm.centsDeviation,
        score,
      };
    }
  }
  return best;
}
export const SLIDE_POSITIONS = [1, 2, 3, 4, 5, 6, 7];
export function slidePositionFor(semitonesDown) {
  if (semitonesDown < 0 || semitonesDown > 6) return null;
  return semitonesDown + 1;
}
export function slideExtensionM(semitonesDown, openLengthM = 2.74) {
  return (openLengthM * (valveTubeRatio(semitonesDown) - 1)) / 2;
}
export function trombonePosition(soundingMidi, pedalMidi = 34) {
  let best = null;
  for (let down = 0; down <= 6; down++) {
    const openFreq = midiToFreq(pedalMidi - down);
    const harm = nearestHarmonic(openFreq, midiToFreq(soundingMidi));
    if (harm.partial < 2 || harm.partial > 12) continue;
    const score = Math.abs(harm.centsDeviation) + down * 3;
    if (!best || score < best.score) {
      best = {
        position: down + 1,
        partial: harm.partial,
        centsDeviation: harm.centsDeviation,
        extensionM: slideExtensionM(down),
        score,
      };
    }
  }
  return best;
}
export const MODES = {
  ionian: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  melodicMinor: [0, 2, 3, 5, 7, 9, 11],
  majorPentatonic: [0, 2, 4, 7, 9],
  minorPentatonic: [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
  wholeTone: [0, 2, 4, 6, 8, 10],
  diminished: [0, 2, 3, 5, 6, 8, 9, 11],
};
export function scaleNotes(rootMidi, mode = "major", octaves = 1) {
  const steps = MODES[mode];
  if (!steps) throw new RangeError("unknown mode: " + mode);
  const out = [];
  for (let oct = 0; oct < octaves; oct++) {
    for (const step of steps) out.push(rootMidi + oct * 12 + step);
  }
  out.push(rootMidi + octaves * 12);
  return out;
}
export function isInScale(midi, rootMidi, mode = "major") {
  const steps = MODES[mode];
  if (!steps) throw new RangeError("unknown mode: " + mode);
  const pc = pitchClass(midi - rootMidi);
  return steps.includes(pc);
}
export function snapToScale(midi, rootMidi, mode = "major") {
  if (isInScale(midi, rootMidi, mode)) return midi;
  for (let d = 1; d <= 6; d++) {
    if (isInScale(midi - d, rootMidi, mode)) return midi - d;
    if (isInScale(midi + d, rootMidi, mode)) return midi + d;
  }
  return midi;
}
export const CHORD_QUALITIES = {
  maj: [0, 4, 7],
  min: [0, 3, 7],
  dim: [0, 3, 6],
  aug: [0, 4, 8],
  sus4: [0, 5, 7],
  sus2: [0, 2, 7],
  maj7: [0, 4, 7, 11],
  dom7: [0, 4, 7, 10],
  min7: [0, 3, 7, 10],
  halfDim7: [0, 3, 6, 10],
  dim7: [0, 3, 6, 9],
  maj9: [0, 4, 7, 11, 14],
  dom9: [0, 4, 7, 10, 14],
  min9: [0, 3, 7, 10, 14],
  add9: [0, 4, 7, 14],
  six: [0, 4, 7, 9],
  min6: [0, 3, 7, 9],
};
export function chordNotes(rootMidi, quality = "maj", inversion = 0) {
  const steps = CHORD_QUALITIES[quality];
  if (!steps) throw new RangeError("unknown chord quality: " + quality);
  const notes = steps.map((s) => rootMidi + s);
  for (let i = 0; i < inversion; i++) {
    const low = notes.shift();
    notes.push(low + 12);
  }
  return notes;
}
export function closeVoicing(rootMidi, quality, voices) {
  const chord = chordNotes(rootMidi, quality);
  const out = [];
  let octave = 0;
  let idx = 0;
  while (out.length < voices) {
    out.push(chord[idx % chord.length] + octave * 12);
    idx++;
    if (idx % chord.length === 0) octave++;
  }
  return out.sort((a, b) => a - b);
}
export function spreadVoicing(rootMidi, quality, voices) {
  const close = closeVoicing(rootMidi, quality, voices);
  return close.map((note, i) => (i % 2 === 1 && i > 0 ? note + 12 : note)).sort((a, b) => a - b);
}
export function dropVoicing(rootMidi, quality, voices, dropIndex = 1) {
  const close = closeVoicing(rootMidi, quality, voices);
  const sorted = [...close].sort((a, b) => b - a);
  if (sorted[dropIndex] !== undefined) sorted[dropIndex] -= 12;
  return sorted.sort((a, b) => a - b);
}
export function voiceLeadingCost(fromNotes, toNotes) {
  const a = [...fromNotes].sort((x, y) => x - y);
  const b = [...toNotes].sort((x, y) => x - y);
  const n = Math.min(a.length, b.length);
  let cost = Math.abs(a.length - b.length) * 12;
  for (let i = 0; i < n; i++) cost += Math.abs(a[i] - b[i]);
  return cost;
}
export function bestInversionNear(rootMidi, quality, referenceNotes) {
  let best = null;
  for (let inv = 0; inv < 4; inv++) {
    for (let oct = -1; oct <= 1; oct++) {
      const notes = chordNotes(rootMidi + oct * 12, quality, inv);
      const cost = voiceLeadingCost(referenceNotes, notes);
      if (!best || cost < best.cost) best = { notes, inversion: inv, octaveShift: oct, cost };
    }
  }
  return best;
}
export const DYNAMICS = {
  pppp: { velocity: 8, gain: 0.03 },
  ppp: { velocity: 16, gain: 0.06 },
  pp: { velocity: 32, gain: 0.12 },
  p: { velocity: 48, gain: 0.22 },
  mp: { velocity: 64, gain: 0.38 },
  mf: { velocity: 80, gain: 0.55 },
  f: { velocity: 96, gain: 0.74 },
  ff: { velocity: 112, gain: 0.9 },
  fff: { velocity: 124, gain: 1.0 },
  ffff: { velocity: 127, gain: 1.05 },
};
export function dynamicVelocity(mark) {
  const entry = DYNAMICS[String(mark).toLowerCase()];
  if (!entry) throw new RangeError("unknown dynamic: " + mark);
  return entry.velocity;
}
export function dynamicGain(mark) {
  const entry = DYNAMICS[String(mark).toLowerCase()];
  if (!entry) throw new RangeError("unknown dynamic: " + mark);
  return entry.gain;
}
export function velocityToGain(velocity) {
  const v = clamp(velocity, 0, 127) / 127;
  return Math.pow(v, 1.6);
}
export function gainToVelocity(gain) {
  return Math.round(clamp(Math.pow(clamp(gain, 0, 1), 1 / 1.6) * 127, 0, 127));
}
export function hairpinGain(fromMark, toMark, t) {
  const a = dynamicGain(fromMark);
  const b = dynamicGain(toMark);
  const shaped = t * t * (3 - 2 * t);
  return lerp(a, b, shaped);
}
export const NOTE_VALUES = {
  whole: 4,
  half: 2,
  quarter: 1,
  eighth: 0.5,
  sixteenth: 0.25,
  thirtySecond: 0.125,
  breve: 8,
};
export function noteValueBeats(value, dots = 0) {
  const base = NOTE_VALUES[value];
  if (base === undefined) throw new RangeError("unknown note value: " + value);
  let total = base;
  let add = base;
  for (let i = 0; i < dots; i++) {
    add /= 2;
    total += add;
  }
  return total;
}
export function tupletBeats(value, count, inTimeOf) {
  return (noteValueBeats(value) * inTimeOf) / count;
}
export function beatsToSeconds(beats, bpm) {
  return (beats * 60) / bpm;
}
export function secondsToBeats(seconds, bpm) {
  return (seconds * bpm) / 60;
}
export function quantizeBeat(beat, grid) {
  return Math.round(beat / grid) * grid;
}
export function swingBeat(beat, amount, grid = 0.5) {
  const position = beat / grid;
  const index = Math.floor(position);
  const frac = position - index;
  if (index % 2 === 1 && frac < 0.01) return beat + amount * grid;
  return beat;
}
export const KEY_SIGNATURES = {
  C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, "F#": 6, "C#": 7,
  F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6, Cb: -7,
};
export function keySignatureAccidentals(key) {
  const count = KEY_SIGNATURES[key];
  if (count === undefined) throw new RangeError("unknown key: " + key);
  const sharps = ["F#", "C#", "G#", "D#", "A#", "E#", "B#"];
  const flats = ["Bb", "Eb", "Ab", "Db", "Gb", "Cb", "Fb"];
  if (count >= 0) return sharps.slice(0, count);
  return flats.slice(0, -count);
}
export function spellInKey(midi, key) {
  const count = KEY_SIGNATURES[key] ?? 0;
  return midiToName(midi, count < 0);
}
export function fanfareChordProgression(rootMidi = 58) {
  return [
    { root: rootMidi, quality: "maj", beats: 2 },
    { root: rootMidi + 5, quality: "maj", beats: 1 },
    { root: rootMidi + 7, quality: "dom7", beats: 1 },
    { root: rootMidi, quality: "maj", beats: 4 },
  ];
}
