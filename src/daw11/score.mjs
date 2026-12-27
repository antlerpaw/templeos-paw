import { SeededRandom, clamp, clamp01, midiToNoteName, noteNameToMidi } from "./util.mjs";
import {
  defaultPedals,
  findStringForMidi,
  glissandoPedals,
  nearestStringForMidi,
  normalizePedalPosition,
  normalizePedals,
  pedalDiagram,
  pedalsForKey,
  stringMidi,
} from "./tuning.mjs";
import { makeArpeggioEvents, makeGlissandoEvents } from "./harp.mjs";
export const DURATION_BEATS = {
  w: 4, whole: 4, h: 2, half: 2, q: 1, quarter: 1,
  "8": 0.5, eighth: 0.5, "16": 0.25, sixteenth: 0.25,
  "32": 0.125, "64": 0.0625, breve: 8,
};
export const DYNAMICS = {
  pppp: 0.08, ppp: 0.16, pp: 0.28, p: 0.42, mp: 0.55,
  mf: 0.68, f: 0.8, ff: 0.92, fff: 1, sfz: 1, fp: 0.85,
};
export function parseDuration(text, defaultBeats = 1) {
  if (text === undefined || text === null || text === "") {
    return defaultBeats;
  }
  const trimmed = String(text).trim();
  if (DURATION_BEATS[trimmed.toLowerCase()] !== undefined) {
    return DURATION_BEATS[trimmed.toLowerCase()];
  }
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric) && /^[0-9]*\.?[0-9]+$/.test(trimmed)) {
    return numeric;
  }
  const match = /^([a-z]+|[0-9]+)(\.*)$/i.exec(trimmed);
  if (!match) {
    throw new SyntaxError("invalid duration: " + text);
  }
  const base = DURATION_BEATS[match[1].toLowerCase()];
  if (base === undefined) {
    throw new SyntaxError("unknown duration: " + text);
  }
  let beats = base;
  let addition = base / 2;
  for (let i = 0; i < match[2].length; i++) {
    beats += addition;
    addition /= 2;
  }
  return beats;
}
export function beatsToDurationName(beats) {
  const entries = [
    [8, "breve"], [6, "w."], [4, "w"], [3, "h."], [2, "h"],
    [1.5, "q."], [1, "q"], [0.75, "8."], [0.5, "8"],
    [0.375, "16."], [0.25, "16"], [0.125, "32"],
  ];
  for (const [value, name] of entries) {
    if (Math.abs(beats - value) < 1e-9) {
      return name;
    }
  }
  return String(beats);
}
export function tokenizeScore(text) {
  const tokens = [];
  const lines = String(text).split(/\r?\n/);
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    let line = lines[lineIndex];
    const commentIndex = line.indexOf("//");
    if (commentIndex >= 0) {
      line = line.slice(0, commentIndex);
    }
    const hashIndex = line.indexOf("# ");
    if (hashIndex >= 0) {
      line = line.slice(0, hashIndex);
    }
    const parts = line.split(";").map((part) => part.trim()).filter(Boolean);
    for (const part of parts) {
      tokens.push({ text: part, line: lineIndex + 1 });
    }
  }
  return tokens;
}
export class ScoreCompiler {
  constructor(options = {}) {
    this.bpm = options.bpm || 96;
    this.beatsPerBar = options.beatsPerBar || 4;
    this.pedals = normalizePedals(options.pedals || defaultPedals(0));
    this.velocity = DYNAMICS[options.dynamic || "mf"] || 0.68;
    this.currentBeat = 0;
    this.events = [];
    this.tempoMap = [{ beat: 0, bpm: this.bpm }];
    this.pedalMap = [{ beat: 0, pedals: { ...this.pedals } }];
    this.markers = [];
    this.warnings = [];
    this.tiePending = new Map();
    this.repeatStartBeat = null;
    this.repeatStartEventIndex = 0;
    this.title = options.title || "Untitled Harp Score";
    this.composer = options.composer || "";
  }
  beatToSec(beat) {
    let seconds = 0;
    let previousBeat = 0;
    let previousBpm = this.tempoMap[0].bpm;
    for (let i = 1; i < this.tempoMap.length; i++) {
      const point = this.tempoMap[i];
      if (beat <= point.beat) {
        break;
      }
      seconds += ((point.beat - previousBeat) * 60) / previousBpm;
      previousBeat = point.beat;
      previousBpm = point.bpm;
    }
    seconds += ((beat - previousBeat) * 60) / previousBpm;
    return seconds;
  }
  setTempo(bpm, atBeat = this.currentBeat) {
    if (!(bpm >= 20 && bpm <= 300)) {
      throw new RangeError("bpm must be in 20..300");
    }
    this.bpm = bpm;
    const existing = this.tempoMap.find((point) => point.beat === atBeat);
    if (existing) {
      existing.bpm = bpm;
    } else {
      this.tempoMap.push({ beat: atBeat, bpm });
      this.tempoMap.sort((a, b) => a.beat - b.beat);
    }
    return this;
  }
  setPedals(pedals, atBeat = this.currentBeat) {
    this.pedals = normalizePedals(pedals);
    this.pedalMap.push({ beat: atBeat, pedals: { ...this.pedals } });
    this.events.push({
      type: "pedal",
      startBeat: atBeat,
      startSec: this.beatToSec(atBeat),
      pedals: { ...this.pedals },
      diagram: pedalDiagram(this.pedals),
    });
    return this;
  }
  addNote(midi, durationBeats, options = {}) {
    const startBeat = options.startBeat ?? this.currentBeat;
    const stringIndex = findStringForMidi(midi, this.pedals);
    if (stringIndex < 0) {
      this.warnings.push("midi " + midi + " (" + midiToNoteName(midi) + ") not playable at beat " + startBeat + " with " + pedalDiagram(this.pedals));
    }
    const event = {
      type: "note",
      midi,
      name: midiToNoteName(midi),
      stringIndex: stringIndex >= 0 ? stringIndex : nearestStringForMidi(midi, this.pedals),
      playable: stringIndex >= 0,
      startBeat,
      durationBeats,
      startSec: this.beatToSec(startBeat),
      durationSec: this.beatToSec(startBeat + durationBeats) - this.beatToSec(startBeat),
      velocity: clamp01(options.velocity ?? this.velocity),
      technique: options.technique || "pluck",
      harmonic: options.harmonic || 1,
      hand: options.hand || (midi < 60 ? "left" : "right"),
      bar: Math.floor(startBeat / this.beatsPerBar) + 1,
      beatInBar: startBeat % this.beatsPerBar,
    };
    if (options.tieFromPrevious && this.tiePending.has(midi)) {
      const previous = this.tiePending.get(midi);
      previous.durationBeats += durationBeats;
      previous.durationSec = this.beatToSec(previous.startBeat + previous.durationBeats) - previous.startSec;
      if (!options.tieToNext) {
        this.tiePending.delete(midi);
      }
      return previous;
    }
    this.events.push(event);
    if (options.tieToNext) {
      this.tiePending.set(midi, event);
    }
    return event;
  }
  compile(text) {
    const tokens = tokenizeScore(text);
    for (const token of tokens) {
      try {
        this.compileToken(token.text);
      } catch (error) {
        throw new SyntaxError("line " + token.line + ": " + error.message + " in '" + token.text + "'");
      }
    }
    return this.result();
  }
  compileToken(raw) {
    const text = raw.trim();
    if (!text) {
      return;
    }
    if (text === "|:" || text === "repeatStart") {
      this.repeatStartBeat = this.currentBeat;
      this.repeatStartEventIndex = this.events.length;
      return;
    }
    if (text === ":|" || text.startsWith("repeatEnd")) {
      this.applyRepeat(text);
      return;
    }
    if (text === "|" || text === "bar") {
      const nextBar = (Math.floor(this.currentBeat / this.beatsPerBar) + 1) * this.beatsPerBar;
      this.currentBeat = nextBar;
      return;
    }
    const words = text.split(/\s+/);
    const head = words[0].toLowerCase();
    if (head === "title") {
      this.title = text.slice(words[0].length).trim();
      return;
    }
    if (head === "composer") {
      this.composer = text.slice(words[0].length).trim();
      return;
    }
    if (head === "tempo" || head === "bpm") {
      this.setTempo(Number(words[1]));
      return;
    }
    if (head === "time" || head === "meter") {
      const match = /^(\d+)\/(\d+)$/.exec(words[1] || "");
      if (!match) {
        throw new SyntaxError("time signature must look like 3/4");
      }
      const numerator = Number(match[1]);
      const denominator = Number(match[2]);
      this.beatsPerBar = numerator * (4 / denominator);
      return;
    }
    if (head === "key") {
      this.setPedals(pedalsForKey(words[1]));
      return;
    }
    if (head === "pedal" || head === "pedals") {
      this.compilePedalDirective(words.slice(1));
      return;
    }
    if (head === "glisscale" || head === "glissando-scale") {
      this.setPedals(glissandoPedals(words[1]));
      return;
    }
    if (head === "dyn" || head === "dynamic") {
      const value = DYNAMICS[words[1]];
      if (value === undefined) {
        throw new SyntaxError("unknown dynamic: " + words[1]);
      }
      this.velocity = value;
      return;
    }
    if (DYNAMICS[head] !== undefined && words.length === 1) {
      this.velocity = DYNAMICS[head];
      return;
    }
    if (head === "marker" || head === "section") {
      this.markers.push({ beat: this.currentBeat, sec: this.beatToSec(this.currentBeat), label: words.slice(1).join(" ") });
      return;
    }
    if (head === "gliss" || head === "glissando") {
      this.compileGlissando(words.slice(1));
      return;
    }
    if (head === "arp" || head === "arpeggio") {
      this.compileArpeggio(text);
      return;
    }
    if (head === "harm" || head === "harmonic" || head === "harmonics") {
      this.compileHarmonics(words.slice(1));
      return;
    }
    if (head === "bisb" || head === "bisbigliando") {
      this.compileBisbigliando(text);
      return;
    }
    if (head === "mute" || head === "damp" || head === "etouffe") {
      const duration = parseDuration(words[1], 0.5);
      this.events.push({ type: "mute", startBeat: this.currentBeat, startSec: this.beatToSec(this.currentBeat), durationBeats: duration });
      this.currentBeat += duration;
      return;
    }
    this.compileNoteSequence(text);
  }
  compilePedalDirective(words) {
    if (words.length === 1 && words[0].includes("|")) {
      throw new SyntaxError("pedal diagram needs spaces around |");
    }
    const next = { ...this.pedals };
    for (const word of words) {
      if (word === "|") {
        continue;
      }
      const equals = /^([A-Ga-g])=(flat|natural|sharp|-1|0|1)$/.exec(word);
      if (equals) {
        next[equals[1].toUpperCase()] = normalizePedalPosition(equals[2]);
        continue;
      }
      const compact = /^([A-Ga-g])([#b♯♭♮])?$/.exec(word);
      if (compact) {
        const symbol = compact[2] || "♮";
        next[compact[1].toUpperCase()] = symbol === "#" || symbol === "♯" ? 1 : symbol === "b" || symbol === "♭" ? -1 : 0;
        continue;
      }
      throw new SyntaxError("invalid pedal directive: " + word);
    }
    this.setPedals(next);
  }
  compileGlissando(words) {
    let scale = null;
    let durationBeats = 2;
    let direction = "up";
    let fromIndex = 0;
    let toIndex = 46;
    for (const word of words) {
      if (word.startsWith("scale=")) {
        scale = word.slice(6);
      } else if (word.startsWith("dur=")) {
        durationBeats = parseDuration(word.slice(4), 2);
      } else if (word === "up" || word === "down" || word === "upDown" || word === "downUp") {
        direction = word;
      } else if (word.includes("..")) {
        const [fromName, toName] = word.split("..");
        fromIndex = nearestStringForMidi(noteNameToMidi(fromName), this.pedals);
        toIndex = nearestStringForMidi(noteNameToMidi(toName), this.pedals);
      } else if (word.includes(":")) {
        durationBeats = parseDuration(word.split(":")[1], 2);
      } else {
        scale = word;
      }
    }
    const startSec = this.beatToSec(this.currentBeat);
    const durationSec = this.beatToSec(this.currentBeat + durationBeats) - startSec;
    const events = makeGlissandoEvents({
      scale,
      pedals: this.pedals,
      fromIndex,
      toIndex,
      direction,
      startSec,
      durationSec,
      velocity: this.velocity,
    });
    for (const event of events) {
      if (event.type === "pedal") {
        this.pedals = normalizePedals(event.pedals);
        this.events.push({ ...event, startBeat: this.currentBeat });
      } else {
        const beat = this.currentBeat + ((event.startSec - startSec) / Math.max(0.001, durationSec)) * durationBeats;
        this.events.push({ ...event, startBeat: beat, durationBeats: 2 });
      }
    }
    this.currentBeat += durationBeats;
  }
  compileArpeggio(text) {
    const bracket = /\[([^\]]+)\]\s*(?::([^\s]+))?/.exec(text);
    if (!bracket) {
      throw new SyntaxError("arpeggio needs [notes]");
    }
    const midis = bracket[1].trim().split(/\s+/).map((name) => noteNameToMidi(name));
    const stepBeats = parseDuration(bracket[2], 0.5);
    const rest = text.slice(bracket.index + bracket[0].length).trim().split(/\s+/).filter(Boolean);
    let steps = midis.length;
    let pattern = "up";
    let octaves = 1;
    for (const word of rest) {
      if (/^x\d+$/.test(word)) {
        steps = Number(word.slice(1));
      } else if (word.startsWith("pattern=")) {
        pattern = word.slice(8);
      } else if (word.startsWith("octaves=")) {
        octaves = Number(word.slice(8));
      } else {
        pattern = word;
      }
    }
    const startSec = this.beatToSec(this.currentBeat);
    const stepSec = this.beatToSec(this.currentBeat + stepBeats) - startSec;
    const events = makeArpeggioEvents(midis, {
      pedals: this.pedals,
      startSec,
      stepSec,
      steps,
      pattern,
      octaves,
      velocity: this.velocity,
    });
    for (const event of events) {
      this.events.push({
        ...event,
        startBeat: this.currentBeat + event.step * stepBeats,
        durationBeats: stepBeats * 4,
      });
    }
    this.currentBeat += steps * stepBeats;
  }
  compileHarmonics(words) {
    let harmonic = 2;
    const notes = [];
    for (const word of words) {
      if (word.startsWith("n=")) {
        harmonic = Number(word.slice(2));
      } else {
        notes.push(word);
      }
    }
    for (const token of notes) {
      const [name, durationText] = token.split(":");
      if (name === "r" || name === "rest") {
        this.currentBeat += parseDuration(durationText, 1);
        continue;
      }
      const sounding = noteNameToMidi(name);
      const written = sounding - Math.round(12 * Math.log2(harmonic));
      const duration = parseDuration(durationText, 1);
      this.addNote(written, duration, { technique: "harmonic", harmonic });
      const event = this.events[this.events.length - 1];
      event.soundingMidi = sounding;
      this.currentBeat += duration;
    }
  }
  compileBisbigliando(text) {
    const bracket = /\[([^\]]+)\]\s*(?::([^\s]+))?/.exec(text);
    if (!bracket) {
      throw new SyntaxError("bisbigliando needs [notes]");
    }
    const midis = bracket[1].trim().split(/\s+/).map((name) => noteNameToMidi(name));
    const durationBeats = parseDuration(bracket[2], 4);
    const stepBeats = 0.125;
    const steps = Math.max(1, Math.round(durationBeats / stepBeats));
    const rng = new SeededRandom(2718 + Math.round(this.currentBeat * 10));
    let previous = -1;
    for (let i = 0; i < steps; i++) {
      let choice = rng.int(0, midis.length - 1);
      if (midis.length > 1 && choice === previous) {
        choice = (choice + 1) % midis.length;
      }
      previous = choice;
      this.addNote(midis[choice], stepBeats * 4, {
        startBeat: this.currentBeat + i * stepBeats,
        technique: "bisbigliando",
        velocity: this.velocity * rng.float(0.7, 1),
      });
    }
    this.currentBeat += durationBeats;
  }
  compileNoteSequence(text) {
    const tokens = splitNoteTokens(text);
    for (const token of tokens) {
      this.compileNoteToken(token);
    }
  }
  compileNoteToken(token) {
    if (token === "|:") {
      this.repeatStartBeat = this.currentBeat;
      this.repeatStartEventIndex = this.events.length;
      return;
    }
    if (token === ":|" || token.startsWith(":|x")) {
      this.applyRepeat(token.replace(":|", "repeatEnd"));
      return;
    }
    if (token === "|") {
      this.currentBeat = (Math.floor(this.currentBeat / this.beatsPerBar) + 1) * this.beatsPerBar;
      return;
    }
    if (token.startsWith("[")) {
      const bracket = /^\[([^\]]+)\](?::([^\s~]+))?(~)?$/.exec(token);
      if (!bracket) {
        throw new SyntaxError("invalid chord token: " + token);
      }
      const duration = parseDuration(bracket[2], 1);
      const names = bracket[1].trim().split(/\s+/);
      for (const name of names) {
        const tieFrom = name.startsWith("~");
        const clean = name.replace(/^~/, "");
        this.addNote(noteNameToMidi(clean), duration, {
          technique: "chord",
          tieFromPrevious: tieFrom,
          tieToNext: Boolean(bracket[3]),
        });
      }
      this.currentBeat += duration;
      return;
    }
    const match = /^([A-Ga-g][#b♯♭x]*-?\d+|r|rest)(?::([^\s~]+))?(~)?$/.exec(token);
    if (!match) {
      if (DYNAMICS[token.toLowerCase()] !== undefined) {
        this.velocity = DYNAMICS[token.toLowerCase()];
        return;
      }
      throw new SyntaxError("invalid note token: " + token);
    }
    const duration = parseDuration(match[2], 1);
    if (match[1] === "r" || match[1] === "rest") {
      this.currentBeat += duration;
      return;
    }
    const midi = noteNameToMidi(match[1]);
    this.addNote(midi, duration, { tieToNext: Boolean(match[3]) });
    this.currentBeat += duration;
  }
  applyRepeat(text) {
    if (this.repeatStartBeat === null) {
      throw new SyntaxError("repeat end without repeat start");
    }
    const timesMatch = /x(\d+)/.exec(text);
    const extraTimes = timesMatch ? Number(timesMatch[1]) - 1 : 1;
    const sectionBeats = this.currentBeat - this.repeatStartBeat;
    const sectionEvents = this.events.slice(this.repeatStartEventIndex);
    for (let repeat = 0; repeat < extraTimes; repeat++) {
      const offsetBeats = sectionBeats * (repeat + 1);
      for (const event of sectionEvents) {
        const copy = { ...event };
        copy.startBeat = event.startBeat + offsetBeats;
        copy.startSec = this.beatToSec(copy.startBeat);
        if (copy.durationBeats) {
          copy.durationSec = this.beatToSec(copy.startBeat + copy.durationBeats) - copy.startSec;
        }
        this.events.push(copy);
      }
    }
    this.currentBeat += sectionBeats * extraTimes;
    this.repeatStartBeat = null;
  }
  result() {
    const events = this.events.slice().sort((a, b) => a.startBeat - b.startBeat || (a.midi || 0) - (b.midi || 0));
    return {
      title: this.title,
      composer: this.composer,
      bpm: this.bpm,
      beatsPerBar: this.beatsPerBar,
      durationBeats: this.currentBeat,
      durationSec: this.beatToSec(this.currentBeat),
      bars: Math.ceil(this.currentBeat / this.beatsPerBar),
      events,
      notes: events.filter((event) => event.type === "note"),
      tempoMap: this.tempoMap.slice(),
      pedalMap: this.pedalMap.slice(),
      markers: this.markers.slice(),
      warnings: this.warnings.slice(),
      finalPedals: { ...this.pedals },
      finalPedalDiagram: pedalDiagram(this.pedals),
    };
  }
}
export function splitNoteTokens(text) {
  const tokens = [];
  let depth = 0;
  let current = "";
  for (const ch of text) {
    if (ch === "[") {
      depth++;
    }
    if (ch === "]") {
      depth--;
    }
    if (/\s/.test(ch) && depth === 0) {
      if (current) {
        tokens.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current) {
    tokens.push(current);
  }
  return tokens;
}
export function compileScore(text, options = {}) {
  return new ScoreCompiler(options).compile(text);
}
export class ScoreBuilder {
  constructor(options = {}) {
    this.compiler = new ScoreCompiler(options);
  }
  title(title) {
    this.compiler.title = title;
    return this;
  }
  tempo(bpm) {
    this.compiler.setTempo(bpm);
    return this;
  }
  time(beatsPerBar) {
    this.compiler.beatsPerBar = beatsPerBar;
    return this;
  }
  key(keyName) {
    this.compiler.setPedals(pedalsForKey(keyName));
    return this;
  }
  pedals(pedals) {
    this.compiler.setPedals(pedals);
    return this;
  }
  dynamic(dynamic) {
    const value = DYNAMICS[dynamic];
    if (value === undefined) {
      throw new RangeError("unknown dynamic: " + dynamic);
    }
    this.compiler.velocity = value;
    return this;
  }
  note(nameOrMidi, durationBeats = 1, options = {}) {
    const midi = typeof nameOrMidi === "string" ? noteNameToMidi(nameOrMidi) : nameOrMidi;
    this.compiler.addNote(midi, durationBeats, options);
    this.compiler.currentBeat += durationBeats;
    return this;
  }
  chord(namesOrMidis, durationBeats = 2, options = {}) {
    for (const item of namesOrMidis) {
      const midi = typeof item === "string" ? noteNameToMidi(item) : item;
      this.compiler.addNote(midi, durationBeats, { ...options, technique: "chord" });
    }
    this.compiler.currentBeat += durationBeats;
    return this;
  }
  rest(durationBeats = 1) {
    this.compiler.currentBeat += durationBeats;
    return this;
  }
  glissando(options = {}) {
    const durationBeats = options.durationBeats || 2;
    const words = [];
    if (options.scale) {
      words.push("scale=" + options.scale);
    }
    if (options.direction) {
      words.push(options.direction);
    }
    words.push("dur=" + durationBeats);
    this.compiler.compileGlissando(words);
    return this;
  }
  arpeggio(midis, options = {}) {
    const names = midis.map((midi) => typeof midi === "string" ? midi : midiToNoteName(midi));
    const step = options.stepBeats || 0.5;
    const steps = options.steps || names.length;
    const pattern = options.pattern || "up";
    this.compiler.compileArpeggio("arp [" + names.join(" ") + "]:" + step + " x" + steps + " " + pattern);
    return this;
  }
  harmonic(nameOrMidi, durationBeats = 2, harmonic = 2) {
    const sounding = typeof nameOrMidi === "string" ? noteNameToMidi(nameOrMidi) : nameOrMidi;
    const written = sounding - Math.round(12 * Math.log2(harmonic));
    this.compiler.addNote(written, durationBeats, { technique: "harmonic", harmonic });
    this.compiler.currentBeat += durationBeats;
    return this;
  }
  marker(label) {
    this.compiler.markers.push({ beat: this.compiler.currentBeat, sec: this.compiler.beatToSec(this.compiler.currentBeat), label });
    return this;
  }
  build() {
    return this.compiler.result();
  }
}
export function transposeEvents(events, semitones, pedals = null) {
  return events.map((event) => {
    if (event.type !== "note" || event.midi === undefined) {
      return { ...event };
    }
    const midi = clamp(event.midi + semitones, 0, 127);
    const copy = { ...event, midi, name: midiToNoteName(midi) };
    if (pedals) {
      const found = findStringForMidi(midi, pedals);
      copy.stringIndex = found >= 0 ? found : nearestStringForMidi(midi, pedals);
      copy.playable = found >= 0;
    }
    return copy;
  });
}
export function quantizeEvents(events, gridBeats = 0.25, strength = 1) {
  return events.map((event) => {
    if (event.startBeat === undefined) {
      return { ...event };
    }
    const quantized = Math.round(event.startBeat / gridBeats) * gridBeats;
    const startBeat = event.startBeat + (quantized - event.startBeat) * clamp01(strength);
    return { ...event, startBeat };
  });
}
export function humanizeEvents(events, options = {}) {
  const rng = new SeededRandom(options.seed ?? 60606);
  const timingSec = options.timingSec ?? 0.008;
  const velocityAmount = options.velocityAmount ?? 0.06;
  return events.map((event) => {
    if (event.type !== "note") {
      return { ...event };
    }
    return {
      ...event,
      startSec: Math.max(0, (event.startSec || 0) + rng.gaussian(0, timingSec)),
      velocity: clamp01((event.velocity ?? 0.8) + rng.gaussian(0, velocityAmount)),
    };
  });
}
export function swingEvents(events, swing = 0.6, gridBeats = 0.5) {
  return events.map((event) => {
    if (event.startBeat === undefined) {
      return { ...event };
    }
    const position = event.startBeat / gridBeats;
    const isOffbeat = Math.abs(position - Math.round(position)) < 1e-6 && Math.round(position) % 2 === 1;
    if (!isOffbeat) {
      return { ...event };
    }
    const delay = gridBeats * (swing - 0.5) * 2 * 0.5;
    return { ...event, startBeat: event.startBeat + delay };
  });
}
export function validateScore(compiled, pedals = null) {
  const problems = [];
  const notes = compiled.notes || compiled.events.filter((event) => event.type === "note");
  let previousBeat = -Infinity;
  for (const note of notes) {
    if (note.midi < 24 || note.midi > 103) {
      problems.push("note out of harp range: " + midiToNoteName(note.midi));
    }
    if (note.velocity <= 0 || note.velocity > 1) {
      problems.push("invalid velocity at beat " + note.startBeat);
    }
    if (note.durationBeats <= 0) {
      problems.push("non-positive duration at beat " + note.startBeat);
    }
    if (pedals && findStringForMidi(note.midi, pedals) < 0) {
      problems.push("unplayable with given pedals: " + midiToNoteName(note.midi));
    }
    previousBeat = Math.max(previousBeat, note.startBeat);
  }
  const byBeat = new Map();
  for (const note of notes) {
    const key = Math.round(note.startBeat * 1000);
    if (!byBeat.has(key)) {
      byBeat.set(key, []);
    }
    byBeat.get(key).push(note);
  }
  for (const group of byBeat.values()) {
    const strings = new Set(group.map((note) => note.stringIndex));
    if (strings.size !== group.length) {
      problems.push("duplicate string in chord at beat " + group[0].startBeat);
    }
    if (group.length > 8) {
      problems.push("more than eight simultaneous notes at beat " + group[0].startBeat);
    }
  }
  return { valid: problems.length === 0, problems, noteCount: notes.length };
}
export function scoreStatistics(compiled) {
  const notes = compiled.notes || [];
  if (!notes.length) {
    return { noteCount: 0, pitchRange: null, densityPerSec: 0, techniques: {} };
  }
  let low = Infinity;
  let high = -Infinity;
  let velocitySum = 0;
  const techniques = {};
  const pitchClasses = new Array(12).fill(0);
  for (const note of notes) {
    low = Math.min(low, note.midi);
    high = Math.max(high, note.midi);
    velocitySum += note.velocity;
    techniques[note.technique] = (techniques[note.technique] || 0) + 1;
    pitchClasses[((note.midi % 12) + 12) % 12]++;
  }
  return {
    noteCount: notes.length,
    pitchRange: { low, high, lowName: midiToNoteName(low), highName: midiToNoteName(high), semitones: high - low },
    densityPerSec: compiled.durationSec > 0 ? notes.length / compiled.durationSec : 0,
    meanVelocity: velocitySum / notes.length,
    techniques,
    pitchClasses,
    durationBeats: compiled.durationBeats,
    durationSec: compiled.durationSec,
    bars: compiled.bars,
  };
}
export function eventsToScoreText(compiledOrEvents, options = {}) {
  const events = Array.isArray(compiledOrEvents) ? compiledOrEvents : compiledOrEvents.events;
  const lines = [];
  if (!Array.isArray(compiledOrEvents)) {
    lines.push("title " + compiledOrEvents.title);
    lines.push("tempo " + compiledOrEvents.bpm);
  }
  const notes = events.filter((event) => event.type === "note").slice().sort((a, b) => a.startBeat - b.startBeat);
  let currentBeat = 0;
  let index = 0;
  while (index < notes.length) {
    const beat = notes[index].startBeat;
    if (beat > currentBeat + 1e-9) {
      lines.push("r:" + beatsToDurationName(beat - currentBeat));
      currentBeat = beat;
    }
    const group = [];
    while (index < notes.length && Math.abs(notes[index].startBeat - beat) < 1e-9) {
      group.push(notes[index]);
      index++;
    }
    const duration = group[0].durationBeats || 1;
    const names = group.map((note) => midiToNoteName(note.midi, options.preferFlat));
    if (names.length === 1) {
      lines.push(names[0] + ":" + beatsToDurationName(duration));
    } else {
      lines.push("[" + names.join(" ") + "]:" + beatsToDurationName(duration));
    }
    currentBeat = beat + duration;
  }
  return lines.join("\n");
}
export function stringIndexToNoteName(index, pedals = defaultPedals(0)) {
  return midiToNoteName(stringMidi(index, pedals));
}
export const EXAMPLE_SCORES = {
  cloudClock: [
    "title Sata Andagi Cloud Clock",
    "tempo 72",
    "time 3/4",
    "key Eb",
    "dyn mp",
    "arp [Eb3 G3 Bb3 Eb4] :8 x12 upDown",
    "gliss scale=eFlatMajor up dur=h",
    "[Eb4 G4 Bb4]:h r:q",
    "harm Eb5:h r:q",
  ].join("\n"),
  moonGarden: [
    "title Moon Garden",
    "tempo 84",
    "time 4/4",
    "key G",
    "dyn p",
    "G3:q B3:q D4:q G4:q",
    "arp [E3 G3 B3 E4]:8 x8 upDown",
    "gliss scale=gMajor down dur=q",
    "[G3 B3 D4 G4]:w",
  ].join("\n"),
};
