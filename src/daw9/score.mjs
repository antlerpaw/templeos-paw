import { Rng, clamp, clamp01, dynamicToVelocity, lerp, parseNoteName } from "./util.mjs";
import { foldToPiano } from "./temperament.mjs";
export const CHORD_QUALITIES = {
  "": [0, 4, 7], maj: [0, 4, 7], m: [0, 3, 7], min: [0, 3, 7],
  dim: [0, 3, 6], aug: [0, 4, 8], sus2: [0, 2, 7], sus4: [0, 5, 7],
  "5": [0, 7], "6": [0, 4, 7, 9], m6: [0, 3, 7, 9],
  "7": [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10],
  mMaj7: [0, 3, 7, 11], dim7: [0, 3, 6, 9], m7b5: [0, 3, 6, 10],
  "9": [0, 4, 7, 10, 14], maj9: [0, 4, 7, 11, 14], m9: [0, 3, 7, 10, 14],
  add9: [0, 4, 7, 14], "11": [0, 4, 7, 10, 14, 17], "13": [0, 4, 7, 10, 14, 21],
  "7sus4": [0, 5, 7, 10], "7b9": [0, 4, 7, 10, 13], "7#5": [0, 4, 8, 10],
};
export function chordNotes(symbol, octave = 4) {
  const m = /^([A-G])([#b]?)([^/]*)(?:\/([A-G])([#b]?))?$/.exec(String(symbol).trim());
  if (!m) throw new Error(`invalid chord symbol: ${symbol}`);
  const rootName = m[1] + m[2] + octave;
  const root = parseNoteName(rootName);
  const quality = CHORD_QUALITIES[m[3] ?? ""];
  if (!quality) throw new Error(`unknown chord quality in ${symbol}: ${m[3]}`);
  const notes = quality.map((i) => root + i);
  if (m[4]) {
    const bass = parseNoteName(m[4] + m[5] + (octave - 1));
    notes.unshift(bass);
  }
  return notes.map(foldToPiano);
}
export const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  naturalMinor: [0, 2, 3, 5, 7, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  melodicMinor: [0, 2, 3, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  majorPentatonic: [0, 2, 4, 7, 9],
  minorPentatonic: [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
  wholeTone: [0, 2, 4, 6, 8, 10],
  diminished: [0, 2, 3, 5, 6, 8, 9, 11],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  hirajoshi: [0, 2, 3, 7, 8],
  inSen: [0, 1, 5, 7, 10],
};
export function scaleNotes(rootName, scaleName, octaves = 1) {
  const scale = SCALES[scaleName];
  if (!scale) throw new Error(`unknown scale: ${scaleName}`);
  const root = parseNoteName(rootName);
  const notes = [];
  for (let o = 0; o < octaves; o++) {
    for (const step of scale) notes.push(foldToPiano(root + o * 12 + step));
  }
  notes.push(foldToPiano(root + octaves * 12));
  return notes;
}
export class TempoMap {
  constructor(bpm = 100, beatsPerBar = 4) {
    this.points = [{ beat: 0, bpm }];
    this.beatsPerBar = beatsPerBar;
  }
  setTempo(beat, bpm) {
    if (bpm <= 0) throw new Error("bpm must be positive");
    const existing = this.points.find((p) => p.beat === beat);
    if (existing) existing.bpm = bpm;
    else {
      this.points.push({ beat, bpm });
      this.points.sort((a, b) => a.beat - b.beat);
    }
    return this;
  }
  bpmAt(beat) {
    let bpm = this.points[0].bpm;
    for (const p of this.points) if (p.beat <= beat) bpm = p.bpm;
    return bpm;
  }
  beatToSec(beat) {
    let sec = 0;
    for (let i = 0; i < this.points.length; i++) {
      const start = this.points[i].beat;
      const end = i + 1 < this.points.length ? this.points[i + 1].beat : Infinity;
      if (beat <= start) break;
      const span = Math.min(beat, end) - start;
      if (span > 0) sec += span * 60 / this.points[i].bpm;
      if (beat <= end) break;
    }
    return sec;
  }
  secToBeat(sec) {
    let remaining = sec;
    for (let i = 0; i < this.points.length; i++) {
      const start = this.points[i].beat;
      const end = i + 1 < this.points.length ? this.points[i + 1].beat : Infinity;
      const spanSec = (end - start) * 60 / this.points[i].bpm;
      if (remaining <= spanSec || end === Infinity) {
        return start + remaining * this.points[i].bpm / 60;
      }
      remaining -= spanSec;
    }
    return 0;
  }
  durationSec(beats) { return this.beatToSec(beats); }
  barBeat(beat) {
    return { bar: Math.floor(beat / this.beatsPerBar) + 1, beatInBar: beat % this.beatsPerBar };
  }
}
const DURATION_BEATS = { w: 4, h: 2, q: 1, e: 0.5, s: 0.25, t: 0.125, "32": 0.125 };
export function parseDuration(token, defaultBeats = 1) {
  if (!token) return defaultBeats;
  let beats;
  let rest = token;
  const numeric = /^(\d+(?:\.\d+)?)/.exec(token);
  if (numeric && !/^[whqest]/.test(token)) {
    const denom = parseFloat(numeric[1]);
    beats = 4 / denom;
    rest = token.slice(numeric[1].length);
  } else {
    const letter = token[0];
    beats = DURATION_BEATS[letter];
    if (beats === undefined) throw new Error(`invalid duration: ${token}`);
    rest = token.slice(1);
  }
  let dots = 0;
  while (rest.startsWith(".")) { dots++; rest = rest.slice(1); }
  let added = beats;
  for (let i = 0; i < dots; i++) { added /= 2; beats += added; }
  if (rest.startsWith("~")) beats += parseDuration(rest.slice(1), 0);
  else if (rest.length) throw new Error(`invalid duration suffix: ${token}`);
  return beats;
}
function expandOrnament(midi, ornament, beats) {
  const upper = foldToPiano(midi + 2);
  const lower = foldToPiano(midi - 1);
  switch (ornament) {
    case "trill": {
      const count = Math.max(4, Math.round(beats * 8));
      const step = beats / count;
      return Array.from({ length: count }, (_, i) => ({
        midi: i % 2 === 0 ? midi : upper, offsetBeats: i * step, beats: step * 0.92,
      }));
    }
    case "mordent":
      return [
        { midi, offsetBeats: 0, beats: beats * 0.22 },
        { midi: lower, offsetBeats: beats * 0.22, beats: beats * 0.18 },
        { midi, offsetBeats: beats * 0.4, beats: beats * 0.6 },
      ];
    case "invertedMordent":
      return [
        { midi, offsetBeats: 0, beats: beats * 0.22 },
        { midi: upper, offsetBeats: beats * 0.22, beats: beats * 0.18 },
        { midi, offsetBeats: beats * 0.4, beats: beats * 0.6 },
      ];
    case "turn":
      return [
        { midi: upper, offsetBeats: 0, beats: beats * 0.25 },
        { midi, offsetBeats: beats * 0.25, beats: beats * 0.25 },
        { midi: lower, offsetBeats: beats * 0.5, beats: beats * 0.25 },
        { midi, offsetBeats: beats * 0.75, beats: beats * 0.25 },
      ];
    case "grace":
      return [
        { midi: lower, offsetBeats: -0.07, beats: 0.07 },
        { midi, offsetBeats: 0, beats },
      ];
    default:
      throw new Error(`unknown ornament: ${ornament}`);
  }
}
export class ScoreCompiler {
  constructor(options = {}) {
    this.bpm = options.bpm ?? 100;
    this.beatsPerBar = options.beatsPerBar ?? 4;
    this.velocity = options.velocity ?? 80;
    this.tempoMap = new TempoMap(this.bpm, this.beatsPerBar);
  }
  compile(source, options = {}) {
    const notes = [];
    const pedalEvents = [];
    const tempoMap = new TempoMap(options.bpm ?? this.bpm, this.beatsPerBar);
    let beat = 0;
    let velocity = options.velocity ?? this.velocity;
    let articulation = "normal";
    let transpose = 0;
    let repeatStartBeat = 0;
    let repeatStartIndex = 0;
    const tokens = tokenizeScore(source);
    let i = 0;
    const pushNote = (midi, startBeat, beats, vel, extra = {}) => {
      const gate = articulation === "staccato" ? 0.45
        : articulation === "legato" ? 1.02
        : articulation === "tenuto" ? 0.97 : 0.9;
      notes.push({
        midi: foldToPiano(midi + transpose),
        startBeat,
        beats,
        gateBeats: beats * gate,
        velocity: clamp(Math.round(vel), 1, 127),
        articulation,
        ...extra,
      });
    };
    while (i < tokens.length) {
      const token = tokens[i++];
      if (token === "|") {
        const barBeats = this.beatsPerBar;
        beat = Math.ceil((beat + 1e-9) / barBeats) * barBeats;
        continue;
      }
      if (token === "|:") { repeatStartBeat = beat; repeatStartIndex = notes.length; continue; }
      if (token === ":|") {
        const section = notes.slice(repeatStartIndex);
        const sectionBeats = beat - repeatStartBeat;
        for (const n of section) {
          notes.push({ ...n, startBeat: n.startBeat + sectionBeats });
        }
        beat += sectionBeats;
        continue;
      }
      if (token.startsWith("tempo=")) {
        tempoMap.setTempo(beat, parseFloat(token.slice(6)));
        continue;
      }
      if (token.startsWith("vel=")) { velocity = parseInt(token.slice(4), 10); continue; }
      if (token.startsWith("transpose=")) { transpose = parseInt(token.slice(10), 10); continue; }
      if (["staccato", "legato", "tenuto", "normal"].includes(token)) {
        articulation = token;
        continue;
      }
      if (token === "pedal" || token === "pedalDown") {
        pedalEvents.push({ beat, pedal: "sustain", amount: 1 });
        continue;
      }
      if (token === "pedalUp") {
        pedalEvents.push({ beat, pedal: "sustain", amount: 0 });
        continue;
      }
      if (token === "soft") { pedalEvents.push({ beat, pedal: "soft", amount: 1 }); continue; }
      if (token === "softUp") { pedalEvents.push({ beat, pedal: "soft", amount: 0 }); continue; }
      if (token === "sostenuto") {
        pedalEvents.push({ beat, pedal: "sostenuto", amount: 1 });
        continue;
      }
      if (token === "sostenutoUp") {
        pedalEvents.push({ beat, pedal: "sostenuto", amount: 0 });
        continue;
      }
      if (token.startsWith("halfPedal=")) {
        pedalEvents.push({ beat, pedal: "sustain", amount: clamp01(parseFloat(token.slice(10))) });
        continue;
      }
      if (/^(pppp|ppp|pp|p|mp|mf|f|ff|fff|ffff|sfz)$/.test(token)) {
        velocity = dynamicToVelocity(token);
        continue;
      }
      if (token.startsWith("(")) {
        const inner = token.slice(1, -1);
        const [ratio, body] = inner.split(":");
        const [count, inSpace] = ratio.split("/").map(Number);
        const sub = new ScoreCompiler({ bpm: this.bpm, beatsPerBar: this.beatsPerBar, velocity });
        const compiled = sub.compile(body.replace(/,/g, " "), { velocity });
        const totalBeats = inSpace || compiled.totalBeats;
        const scale = totalBeats / Math.max(1e-9, compiled.totalBeats);
        for (const n of compiled.notes) {
          pushNote(n.midi - transpose, beat + n.startBeat * scale, n.beats * scale, n.velocity);
        }
        beat += totalBeats;
        continue;
      }
      const parsed = parseNoteToken(token);
      if (parsed.rest) { beat += parsed.beats; continue; }
      const accent = parsed.accent ? 14 : 0;
      const ghost = parsed.ghost ? -26 : 0;
      const vel = velocity + accent + ghost + (parsed.velocityOffset ?? 0);
      if (parsed.ornament && parsed.midis.length === 1) {
        for (const piece of expandOrnament(parsed.midis[0], parsed.ornament, parsed.beats)) {
          pushNote(piece.midi, beat + piece.offsetBeats, piece.beats, vel, { ornament: parsed.ornament });
        }
      } else if (parsed.arpeggio) {
        const step = Math.min(0.09, parsed.beats / (parsed.midis.length * 2));
        parsed.midis.forEach((midi, idx) => {
          pushNote(midi, beat + idx * step, parsed.beats - idx * step, vel - idx * 2, { arpeggio: true });
        });
      } else {
        for (const midi of parsed.midis) pushNote(midi, beat, parsed.beats, vel);
      }
      beat += parsed.beats;
    }
    const timed = notes.map((n) => ({
      ...n,
      start: tempoMap.beatToSec(n.startBeat),
      duration: tempoMap.beatToSec(n.startBeat + n.gateBeats) - tempoMap.beatToSec(n.startBeat),
    })).sort((a, b) => a.start - b.start || a.midi - b.midi);
    const pedals = pedalEvents.map((p) => ({ ...p, time: tempoMap.beatToSec(p.beat) }));
    return {
      notes: timed,
      pedalEvents: pedals,
      tempoMap,
      totalBeats: beat,
      durationSec: tempoMap.beatToSec(beat),
      events: scoreToEvents(timed, pedals),
    };
  }
}
function tokenizeScore(source) {
  const tokens = [];
  let current = "";
  let depth = 0;
  for (const ch of String(source)) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (/\s/.test(ch) && depth === 0) {
      if (current) tokens.push(current);
      current = "";
    } else current += ch;
  }
  if (current) tokens.push(current);
  return tokens.filter((t) => !t.startsWith("#"));
}
function parseChordToken(rest) {
  const match = /^([A-G][#b]?)(.+)$/.exec(rest);
  if (!match) return null;
  const tail = match[2];
  const qualities = Object.keys(CHORD_QUALITIES)
    .filter((q) => q.length > 0)
    .sort((a, b) => b.length - a.length);
  for (const quality of qualities) {
    if (tail === quality) return chordNotes(match[1] + quality, 4);
    if (tail.startsWith(quality) && /^\d$/.test(tail.slice(quality.length))) {
      return chordNotes(match[1] + quality, parseInt(tail.slice(quality.length), 10));
    }
  }
  return null;
}
function parseNoteToken(token) {
  let rest = token;
  let accent = false, ghost = false, arpeggio = false, ornament = null;
  if (rest.startsWith(">")) { accent = true; rest = rest.slice(1); }
  if (rest.startsWith("~")) { arpeggio = true; rest = rest.slice(1); }
  if (rest.startsWith("(") && rest.endsWith(")")) { ghost = true; rest = rest.slice(1, -1); }
  const ornamentMatch = /@(trill|mordent|invertedMordent|turn|grace)$/.exec(rest);
  if (ornamentMatch) {
    ornament = ornamentMatch[1];
    rest = rest.slice(0, ornamentMatch.index);
  }
  const colon = rest.indexOf(":");
  let durationToken = "";
  if (colon >= 0) {
    durationToken = rest.slice(colon + 1);
    rest = rest.slice(0, colon);
  }
  const beats = parseDuration(durationToken, 1);
  if (/^r$/i.test(rest)) return { rest: true, beats };
  let velocityOffset = 0;
  const velMatch = /([+-]\d+)$/.exec(rest);
  if (velMatch && !/^\d+$/.test(rest)) {
    velocityOffset = parseInt(velMatch[1], 10);
    rest = rest.slice(0, velMatch.index);
  }
  let midis;
  if (rest.includes("+")) {
    midis = rest.split("+").map((part) => parseNoteName(part));
  } else if (/^\d+$/.test(rest)) {
    midis = [parseInt(rest, 10)];
  } else if (/^[A-G][#b]?-?\d+$/.test(rest)) {
    midis = [parseNoteName(rest)];
  } else if (parseChordToken(rest)) {
    midis = parseChordToken(rest);
  } else {
    midis = [parseNoteName(rest)];
  }
  return { midis, beats, accent, ghost, arpeggio, ornament, velocityOffset };
}
export function scoreToEvents(notes, pedalEvents = []) {
  const events = [];
  for (const p of pedalEvents) {
    events.push({ type: "pedal", time: p.time, pedal: p.pedal, amount: p.amount });
  }
  for (const n of notes) {
    events.push({ type: "noteOn", time: n.start, midi: n.midi, velocity: n.velocity });
    events.push({ type: "noteOff", time: n.start + n.duration, midi: n.midi, releaseVelocity: 64 });
  }
  return events.sort((a, b) => a.time - b.time || (a.type === "noteOff" ? -1 : 1));
}
export function compileScore(source, options = {}) {
  return new ScoreCompiler(options).compile(source, options);
}
export function humanize(notes, options = {}) {
  const rng = new Rng(options.seed ?? 42);
  const timingMs = options.timingMs ?? 9;
  const velocityAmount = options.velocity ?? 7;
  const chordSpreadMs = options.chordSpreadMs ?? 7;
  const phraseArch = options.phraseArch ?? 0.5;
  const swing = options.swing ?? 0;
  const melodyLeadMs = options.melodyLeadMs ?? 4;
  const sorted = notes.slice().sort((a, b) => a.start - b.start);
  const groups = new Map();
  for (const n of sorted) {
    const key = Math.round(n.start * 200);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(n);
  }
  const maxStart = Math.max(...sorted.map((n) => n.start), 1);
  const out = [];
  for (const group of groups.values()) {
    const groupShift = rng.gaussian() * timingMs / 1000;
    const ordered = group.slice().sort((a, b) => a.midi - b.midi);
    const topMidi = Math.max(...group.map((n) => n.midi));
    ordered.forEach((note, idx) => {
      const spread = group.length > 1
        ? (idx / Math.max(1, group.length - 1) - 0.35) * chordSpreadMs / 1000
        : 0;
      const arch = Math.sin(Math.PI * clamp01(note.start / maxStart)) * phraseArch;
      const swingShift = swing && note.startBeat !== undefined
        ? (Math.abs(note.startBeat % 1 - 0.5) < 0.01 ? swing * 0.045 : 0) : 0;
      const lead = note.midi === topMidi && group.length > 1 ? -melodyLeadMs / 1000 : 0;
      const velocityShift = Math.round(
        rng.gaussian() * velocityAmount + arch * 9
        + (note.midi === topMidi ? 5 : -2),
      );
      out.push({
        ...note,
        start: Math.max(0, note.start + groupShift + spread + swingShift + lead),
        velocity: clamp(note.velocity + velocityShift, 1, 127),
        humanized: true,
      });
    });
  }
  return out.sort((a, b) => a.start - b.start || a.midi - b.midi);
}
export function addPedaling(notes, options = {}) {
  const style = options.style ?? "perChord";
  const events = [];
  if (!notes.length) return events;
  const sorted = notes.slice().sort((a, b) => a.start - b.start);
  if (style === "perBar") {
    const barSec = options.barSec ?? 2;
    const end = Math.max(...sorted.map((n) => n.start + n.duration));
    for (let t = 0; t < end; t += barSec) {
      events.push({ type: "pedal", time: t, pedal: "sustain", amount: 1 });
      events.push({ type: "pedal", time: Math.min(end, t + barSec - 0.04), pedal: "sustain", amount: 0 });
    }
  } else if (style === "legato") {
    let lastChange = -Infinity;
    events.push({ type: "pedal", time: Math.max(0, sorted[0].start - 0.01), pedal: "sustain", amount: 1 });
    for (const note of sorted) {
      if (note.start - lastChange > (options.changeEverySec ?? 1.6)) {
        events.push({ type: "pedal", time: note.start - 0.015, pedal: "sustain", amount: 0 });
        events.push({ type: "pedal", time: note.start + 0.02, pedal: "sustain", amount: 1 });
        lastChange = note.start;
      }
    }
    const end = Math.max(...sorted.map((n) => n.start + n.duration));
    events.push({ type: "pedal", time: end, pedal: "sustain", amount: 0 });
  } else {
    const groups = new Map();
    for (const n of sorted) {
      const key = Math.round(n.start * 10);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(n);
    }
    for (const group of groups.values()) {
      const start = Math.min(...group.map((n) => n.start));
      const end = Math.max(...group.map((n) => n.start + n.duration));
      events.push({ type: "pedal", time: Math.max(0, start - 0.01), pedal: "sustain", amount: 0.92 });
      events.push({ type: "pedal", time: end + 0.02, pedal: "sustain", amount: 0 });
    }
  }
  return events.sort((a, b) => a.time - b.time);
}
export function transposeNotes(notes, semitones) {
  return notes.map((n) => ({ ...n, midi: foldToPiano(n.midi + semitones) }));
}
export function quantizeNotes(notes, gridSec, strength = 1) {
  return notes.map((n) => ({
    ...n,
    start: lerp(n.start, Math.round(n.start / gridSec) * gridSec, clamp01(strength)),
  }));
}
export function notesStatistics(notes) {
  if (!notes.length) return { count: 0 };
  const midis = notes.map((n) => n.midi);
  const velocities = notes.map((n) => n.velocity);
  return {
    count: notes.length,
    lowMidi: Math.min(...midis),
    highMidi: Math.max(...midis),
    meanVelocity: velocities.reduce((a, b) => a + b, 0) / velocities.length,
    durationSec: Math.max(...notes.map((n) => n.start + n.duration)),
    densityPerSec: notes.length / Math.max(0.001, Math.max(...notes.map((n) => n.start + n.duration))),
  };
}
