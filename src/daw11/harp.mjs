import { SeededRandom, addMonoIntoStereo, clamp, clamp01, createBuffer, panGains } from "./util.mjs";
import {
  STRING_COUNT,
  defaultPedals,
  describeString,
  findStringForMidi,
  glissandoPedals,
  nearestStringForMidi,
  normalizePedals,
  pedalDiagram,
  stringMidi,
} from "./tuning.mjs";
import { HarpString, stringGain, stringPan } from "./string.mjs";
export class ModalResonator {
  constructor(freq, sampleRate, options = {}) {
    this.freq = freq;
    this.sampleRate = sampleRate;
    this.q = options.q || 28;
    this.gain = options.gain ?? 0.08;
    const radius = Math.exp((-Math.PI * freq) / (this.q * sampleRate));
    this.radius = clamp(radius, 0.8, 0.9999);
    this.theta = (2 * Math.PI * freq) / sampleRate;
    this.a1 = -2 * this.radius * Math.cos(this.theta);
    this.a2 = this.radius * this.radius;
    this.y1 = 0;
    this.y2 = 0;
  }
  process(input) {
    const normalizedGain = this.gain * (1 - this.radius) * Math.max(0.08, Math.sin(this.theta)) * 14;
    const output = input * normalizedGain - this.a1 * this.y1 - this.a2 * this.y2;
    this.y2 = this.y1;
    this.y1 = output;
    return output;
  }
  reset() {
    this.y1 = 0;
    this.y2 = 0;
  }
}
export class Soundboard {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.gain = options.gain ?? 0.35;
    const modes = options.modes || [
      { freq: 82, q: 18, gain: 0.16 },
      { freq: 124, q: 22, gain: 0.13 },
      { freq: 196, q: 26, gain: 0.11 },
      { freq: 294, q: 30, gain: 0.09 },
      { freq: 440, q: 34, gain: 0.07 },
      { freq: 659, q: 38, gain: 0.05 },
      { freq: 988, q: 42, gain: 0.035 },
      { freq: 1480, q: 46, gain: 0.022 },
    ];
    this.resonators = modes.map((mode) => new ModalResonator(mode.freq, sampleRate, mode));
    this.lowState = 0;
  }
  process(input) {
    let sum = 0;
    for (const resonator of this.resonators) {
      sum += resonator.process(input);
    }
    this.lowState += 0.08 * (input - this.lowState);
    return input * (1 - this.gain * 0.35) + sum * this.gain + this.lowState * this.gain * 0.18;
  }
  processBlock(samples) {
    const out = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      out[i] = this.process(samples[i]);
    }
    return out;
  }
  reset() {
    for (const resonator of this.resonators) {
      resonator.reset();
    }
    this.lowState = 0;
  }
}
export const ARPEGGIO_PATTERNS = ["up", "down", "upDown", "downUp", "alberti", "outsideIn", "insideOut", "random", "pedalTone"];
export function arpeggioOrder(noteCount, pattern = "up", steps = null, rng = null) {
  if (noteCount <= 0) {
    return [];
  }
  const ascending = Array.from({ length: noteCount }, (_, i) => i);
  const descending = ascending.slice().reverse();
  let base;
  if (pattern === "up") {
    base = ascending;
  } else if (pattern === "down") {
    base = descending;
  } else if (pattern === "upDown") {
    base = ascending.concat(descending.slice(1, -1));
    if (base.length === 0) {
      base = ascending;
    }
  } else if (pattern === "downUp") {
    base = descending.concat(ascending.slice(1, -1));
    if (base.length === 0) {
      base = descending;
    }
  } else if (pattern === "alberti") {
    base = [];
    for (let i = 0; i < noteCount; i++) {
      base.push(0);
      if (noteCount > 2) {
        base.push(noteCount - 1);
      }
      if (noteCount > 1) {
        base.push(Math.floor(noteCount / 2));
      }
      if (noteCount > 2) {
        base.push(noteCount - 1);
      }
    }
  } else if (pattern === "outsideIn") {
    base = [];
    let low = 0;
    let high = noteCount - 1;
    while (low <= high) {
      base.push(low);
      if (high !== low) {
        base.push(high);
      }
      low++;
      high--;
    }
  } else if (pattern === "insideOut") {
    base = [];
    const middle = Math.floor(noteCount / 2);
    for (let offset = 0; offset < noteCount; offset++) {
      if (middle + offset < noteCount) {
        base.push(middle + offset);
      }
      if (offset > 0 && middle - offset >= 0) {
        base.push(middle - offset);
      }
    }
  } else if (pattern === "pedalTone") {
    base = [];
    for (let i = 1; i < noteCount; i++) {
      base.push(0);
      base.push(i);
    }
    if (base.length === 0) {
      base = [0];
    }
  } else if (pattern === "random") {
    const random = rng || new SeededRandom(99);
    base = random.shuffle(ascending);
  } else {
    throw new RangeError("unknown arpeggio pattern: " + pattern);
  }
  if (steps === null || steps === undefined) {
    return base;
  }
  const out = [];
  const random = rng || new SeededRandom(123);
  for (let i = 0; i < steps; i++) {
    if (pattern === "random" && i > 0 && i % base.length === 0) {
      base = random.shuffle(ascending);
    }
    out.push(base[i % base.length]);
  }
  return out;
}
export class Harp {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate || 44100;
    this.a4 = options.a4 || 440;
    this.pedals = normalizePedals(options.pedals || defaultPedals(0));
    this.brightness = clamp01(options.brightness ?? 0.55);
    this.t60Scale = options.t60Scale ?? 1;
    this.pluckPosition = clamp(options.pluckPosition ?? 0.22, 0.02, 0.5);
    this.sympathetic = clamp01(options.sympathetic ?? 0.22);
    this.bodyGain = clamp01(options.bodyGain ?? 0.35);
    this.masterGain = options.masterGain ?? 0.85;
    this.seed = options.seed ?? 20261227;
    this.rng = new SeededRandom(this.seed);
    this.strings = [];
    for (let i = 0; i < STRING_COUNT; i++) {
      this.strings.push(new HarpString(i, {
        sampleRate: this.sampleRate,
        a4: this.a4,
        pedals: this.pedals,
        brightness: this.brightness,
        t60Scale: this.t60Scale,
        pluckPosition: this.pluckPosition,
        seed: this.seed + i * 104729,
      }));
    }
    this.soundboardLeft = new Soundboard(this.sampleRate, { gain: this.bodyGain });
    this.soundboardRight = new Soundboard(this.sampleRate, { gain: this.bodyGain * 0.92 });
    this.lastPlucked = [];
  }
  setPedals(pedals) {
    this.pedals = normalizePedals(pedals);
    const changes = [];
    for (const string of this.strings) {
      const result = string.setPedals(this.pedals);
      if (result.changed) {
        changes.push({ index: string.index, ...result });
      }
    }
    return changes;
  }
  setPedal(letter, position) {
    const next = { ...this.pedals };
    next[letter.toUpperCase()] = position;
    return this.setPedals(next);
  }
  pedalDiagram() {
    return pedalDiagram(this.pedals);
  }
  stringInfo(index) {
    return describeString(index, this.pedals, this.a4);
  }
  allStringInfo() {
    return this.strings.map((string) => string.describe());
  }
  findString(midi, options = {}) {
    const found = findStringForMidi(midi, this.pedals, options);
    if (found >= 0) {
      return found;
    }
    if (options.nearest) {
      return nearestStringForMidi(midi, this.pedals);
    }
    return -1;
  }
  pluckString(index, options = {}) {
    const string = this.strings[index];
    if (!string) {
      throw new RangeError("string index out of range: " + index);
    }
    if (options.harmonic && options.harmonic > 1) {
      string.pluckHarmonic(options.harmonic, options);
    } else {
      string.pluck(options);
    }
    this.lastPlucked.push({ index, midi: string.midi, velocity: options.velocity ?? 0.8 });
    if (this.sympathetic > 0 && !options.noSympathetic) {
      for (const other of this.strings) {
        if (other.index !== index) {
          other.exciteSympathetic((options.velocity ?? 0.8) * this.sympathetic, string.activeFreq);
        }
      }
    }
    return string;
  }
  pluckMidi(midi, options = {}) {
    const index = this.findString(midi, options);
    if (index < 0) {
      throw new RangeError("midi " + midi + " is not playable with pedals " + this.pedalDiagram());
    }
    return this.pluckString(index, options);
  }
  muteString(index, fadeMs) {
    this.strings[index].mute(fadeMs);
    return this;
  }
  muteAll(fadeMs = 45) {
    for (const string of this.strings) {
      string.mute(fadeMs);
    }
    return this;
  }
  dampAll() {
    return this.muteAll(16);
  }
  activeStrings() {
    return this.strings.filter((string) => string.active);
  }
  processSample() {
    let left = 0;
    let right = 0;
    for (const string of this.strings) {
      if (!string.active) {
        continue;
      }
      const sample = string.processSample() * stringGain(string.index);
      const gains = panGains(stringPan(string.index));
      left += sample * gains.left;
      right += sample * gains.right;
    }
    left = this.soundboardLeft.process(left);
    right = this.soundboardRight.process(right);
    return [left * this.masterGain, right * this.masterGain];
  }
  processBlock(length) {
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const pair = this.processSample();
      left[i] = pair[0];
      right[i] = pair[1];
    }
    return { sampleRate: this.sampleRate, channels: [left, right], length, duration: length / this.sampleRate };
  }
  renderEvents(events, options = {}) {
    const sorted = events.slice().sort((a, b) => eventStartSec(a) - eventStartSec(b));
    let endSec = options.durationSec || 0;
    for (const event of sorted) {
      const start = eventStartSec(event);
      const duration = event.durationSec ?? event.duration ?? 1.5;
      endSec = Math.max(endSec, start + Math.min(duration, 6) + (options.tailSec ?? 0.6));
    }
    if (options.durationSec) {
      endSec = options.durationSec;
    }
    const buffer = createBuffer(this.sampleRate, Math.max(0.05, endSec), 2);
    const savedPedals = { ...this.pedals };
    for (const event of sorted) {
      if (event.type === "pedal" || event.type === "pedals") {
        this.setPedals(event.pedals || event.value);
        continue;
      }
      if (event.type === "mute" || event.type === "damp") {
        continue;
      }
      const startSample = Math.round(eventStartSec(event) * this.sampleRate);
      const noteDuration = clamp(event.durationSec ?? event.duration ?? 2.2, 0.05, 12);
      const renderDuration = Math.min(noteDuration + (options.tailSec ?? 0.6), buffer.duration - eventStartSec(event));
      if (renderDuration <= 0) {
        continue;
      }
      const stringIndex = resolveEventString(this, event);
      if (stringIndex < 0) {
        if (options.strict) {
          throw new RangeError("unplayable event midi " + event.midi);
        }
        continue;
      }
      const velocity = clamp01(event.velocity ?? 0.8);
      const string = this.strings[stringIndex];
      const mono = string.renderNote(renderDuration, {
        velocity,
        harmonic: event.harmonic || (event.technique === "harmonic" ? 2 : 1),
        position: event.pluckPosition ?? this.pluckPosition,
        brightness: event.brightness ?? this.brightness,
        nail: event.technique === "nail" || event.nail,
        detuneCents: event.detuneCents || 0,
      });
      const pan = event.pan ?? stringPan(stringIndex);
      const gains = panGains(pan);
      const gain = stringGain(stringIndex) * this.masterGain * (event.gain ?? 1);
      addMonoIntoStereo(buffer, mono, startSample, gains.left * gain, gains.right * gain);
      if (this.sympathetic > 0 && !event.noSympathetic) {
        this.renderSympathetic(buffer, stringIndex, startSample, velocity, renderDuration);
      }
      if (event.muteAfterSec) {
        const muteSample = startSample + Math.round(event.muteAfterSec * this.sampleRate);
        const fade = Math.round(0.04 * this.sampleRate);
        for (const channel of buffer.channels) {
          for (let i = muteSample; i < Math.min(channel.length, muteSample + fade); i++) {
            channel[i] *= 1 - (i - muteSample) / Math.max(1, fade);
          }
        }
      }
    }
    this.applySoundboard(buffer);
    this.setPedals(savedPedals);
    return buffer;
  }
  renderSympathetic(buffer, sourceIndex, startSample, velocity, durationSec) {
    const source = this.strings[sourceIndex];
    const sourceFreq = source.freq;
    for (const other of this.strings) {
      if (other.index === sourceIndex) {
        continue;
      }
      const ratio = sourceFreq / other.freq;
      const inverse = other.freq / sourceFreq;
      let coupling = 0;
      if (Math.abs(ratio - Math.round(ratio)) < 0.02 && Math.round(ratio) >= 1 && Math.round(ratio) <= 5) {
        coupling = 1 / Math.round(ratio);
      } else if (Math.abs(inverse - Math.round(inverse)) < 0.02 && Math.round(inverse) >= 2 && Math.round(inverse) <= 5) {
        coupling = 0.55 / Math.round(inverse);
      }
      if (coupling <= 0) {
        continue;
      }
      const sympatheticVelocity = clamp01(velocity * this.sympathetic * coupling * 0.55);
      if (sympatheticVelocity < 0.004) {
        continue;
      }
      const mono = other.renderNote(Math.min(durationSec, 2.5), {
        velocity: sympatheticVelocity,
        brightness: this.brightness * 0.65,
      });
      const gains = panGains(stringPan(other.index));
      const gain = stringGain(other.index) * this.masterGain;
      addMonoIntoStereo(buffer, mono, startSample + 24, gains.left * gain, gains.right * gain);
    }
  }
  applySoundboard(buffer) {
    if (this.bodyGain <= 0) {
      return buffer;
    }
    this.soundboardLeft.reset();
    this.soundboardRight.reset();
    const boards = [this.soundboardLeft, this.soundboardRight];
    for (let c = 0; c < buffer.channels.length; c++) {
      const board = boards[Math.min(c, 1)];
      const channel = buffer.channels[c];
      for (let i = 0; i < channel.length; i++) {
        channel[i] = board.process(channel[i]);
      }
    }
    return buffer;
  }
  glissandoEvents(options = {}) {
    return makeGlissandoEvents({ ...options, pedals: options.pedals || this.pedals });
  }
  arpeggioEvents(midis, options = {}) {
    return makeArpeggioEvents(midis, { ...options, pedals: options.pedals || this.pedals });
  }
  chordEvents(midis, options = {}) {
    return makeChordEvents(midis, { ...options, pedals: options.pedals || this.pedals });
  }
  harmonicEvents(midis, options = {}) {
    return makeHarmonicEvents(midis, { ...options, pedals: options.pedals || this.pedals });
  }
  renderGlissando(options = {}) {
    const events = this.glissandoEvents(options);
    const duration = (options.startSec || 0) + (options.durationSec || 1.4) + (options.tailSec ?? 1.2);
    return this.renderEvents(events, { durationSec: duration, tailSec: options.tailSec ?? 0.4 });
  }
  renderArpeggio(midis, options = {}) {
    const events = this.arpeggioEvents(midis, options);
    let end = 0;
    for (const event of events) {
      end = Math.max(end, event.startSec + event.durationSec);
    }
    return this.renderEvents(events, { durationSec: end + (options.tailSec ?? 0.8) });
  }
  applyPreset(preset) {
    if (preset.brightness !== undefined) {
      this.brightness = clamp01(preset.brightness);
    }
    if (preset.t60Scale !== undefined) {
      this.t60Scale = preset.t60Scale;
    }
    if (preset.pluckPosition !== undefined) {
      this.pluckPosition = clamp(preset.pluckPosition, 0.02, 0.5);
    }
    if (preset.sympathetic !== undefined) {
      this.sympathetic = clamp01(preset.sympathetic);
    }
    if (preset.bodyGain !== undefined) {
      this.bodyGain = clamp01(preset.bodyGain);
      this.soundboardLeft.gain = this.bodyGain;
      this.soundboardRight.gain = this.bodyGain * 0.92;
    }
    if (preset.masterGain !== undefined) {
      this.masterGain = preset.masterGain;
    }
    if (preset.pedals) {
      this.setPedals(preset.pedals);
    }
    for (const string of this.strings) {
      string.setBrightness(this.brightness);
      string.setT60Scale(this.t60Scale);
      string.pluckPosition = this.pluckPosition;
    }
    return this;
  }
  describe() {
    return {
      stringCount: STRING_COUNT,
      sampleRate: this.sampleRate,
      a4: this.a4,
      pedals: { ...this.pedals },
      pedalDiagram: this.pedalDiagram(),
      brightness: this.brightness,
      t60Scale: this.t60Scale,
      pluckPosition: this.pluckPosition,
      sympathetic: this.sympathetic,
      bodyGain: this.bodyGain,
      masterGain: this.masterGain,
      range: {
        low: this.stringInfo(0),
        high: this.stringInfo(STRING_COUNT - 1),
      },
    };
  }
}
export function eventStartSec(event) {
  if (event.startSec !== undefined) {
    return event.startSec;
  }
  if (event.time !== undefined) {
    return event.time;
  }
  if (event.start !== undefined) {
    return event.start;
  }
  return 0;
}
export function resolveEventString(harp, event) {
  if (event.stringIndex !== undefined && event.stringIndex !== null) {
    return clamp(Math.round(event.stringIndex), 0, STRING_COUNT - 1);
  }
  if (event.midi !== undefined) {
    const found = findStringForMidi(event.midi, harp.pedals);
    if (found >= 0) {
      return found;
    }
    return nearestStringForMidi(event.midi, harp.pedals);
  }
  return -1;
}
export function makeGlissandoEvents(options = {}) {
  const pedals = options.scale ? glissandoPedals(options.scale) : normalizePedals(options.pedals || defaultPedals(0));
  const fromIndex = clamp(Math.round(options.fromIndex ?? 0), 0, STRING_COUNT - 1);
  const toIndex = clamp(Math.round(options.toIndex ?? STRING_COUNT - 1), 0, STRING_COUNT - 1);
  const startSec = options.startSec || 0;
  const durationSec = options.durationSec || 1.4;
  const direction = options.direction || (toIndex >= fromIndex ? "up" : "down");
  let indices = [];
  if (direction === "up") {
    for (let i = Math.min(fromIndex, toIndex); i <= Math.max(fromIndex, toIndex); i++) {
      indices.push(i);
    }
  } else if (direction === "down") {
    for (let i = Math.max(fromIndex, toIndex); i >= Math.min(fromIndex, toIndex); i--) {
      indices.push(i);
    }
  } else if (direction === "upDown" || direction === "downUp") {
    const up = [];
    for (let i = Math.min(fromIndex, toIndex); i <= Math.max(fromIndex, toIndex); i++) {
      up.push(i);
    }
    const down = up.slice().reverse();
    indices = direction === "upDown" ? up.concat(down.slice(1)) : down.concat(up.slice(1));
  } else {
    throw new RangeError("unknown glissando direction: " + direction);
  }
  if (options.every && options.every > 1) {
    indices = indices.filter((_, i) => i % options.every === 0 || i === indices.length - 1);
  }
  const curve = options.curve || "accelerate";
  const velocityStart = clamp01(options.velocityStart ?? options.velocity ?? 0.55);
  const velocityEnd = clamp01(options.velocityEnd ?? options.velocity ?? 0.9);
  const events = [];
  if (options.scale || options.includePedalEvent) {
    events.push({ type: "pedal", startSec: Math.max(0, startSec - 0.001), pedals });
  }
  for (let i = 0; i < indices.length; i++) {
    const t = indices.length <= 1 ? 0 : i / (indices.length - 1);
    let shaped = t;
    if (curve === "accelerate") {
      shaped = Math.pow(t, 0.72);
    } else if (curve === "decelerate") {
      shaped = Math.pow(t, 1.38);
    } else if (curve === "sCurve") {
      shaped = t * t * (3 - 2 * t);
    } else if (curve !== "linear") {
      throw new RangeError("unknown glissando curve: " + curve);
    }
    const accent = options.accentEvery && i % options.accentEvery === 0 ? 1.12 : 1;
    events.push({
      type: "note",
      technique: "glissando",
      stringIndex: indices[i],
      midi: stringMidi(indices[i], pedals),
      startSec: startSec + shaped * durationSec,
      durationSec: options.noteDurationSec || 2.4,
      velocity: clamp01((velocityStart + (velocityEnd - velocityStart) * t) * accent),
      hand: indices[i] < 24 ? "left" : "right",
    });
  }
  return events;
}
export function makeArpeggioEvents(midis, options = {}) {
  if (!Array.isArray(midis) || !midis.length) {
    throw new RangeError("arpeggio needs at least one midi note");
  }
  const pedals = normalizePedals(options.pedals || defaultPedals(0));
  const startSec = options.startSec || 0;
  const stepSec = options.stepSec || (options.bpm ? 60 / options.bpm / (options.stepsPerBeat || 2) : 0.16);
  const pattern = options.pattern || "up";
  const steps = options.steps || midis.length;
  const octaves = options.octaves || 1;
  const expanded = [];
  for (let octave = 0; octave < octaves; octave++) {
    for (const midi of midis) {
      expanded.push(midi + octave * 12);
    }
  }
  const rng = new SeededRandom(options.seed ?? 4242);
  const order = arpeggioOrder(expanded.length, pattern, steps, rng);
  const velocity = clamp01(options.velocity ?? 0.78);
  const events = [];
  for (let i = 0; i < order.length; i++) {
    const midi = expanded[order[i]];
    const stringIndex = findStringForMidi(midi, pedals);
    const accent = options.accentFirst && i % expanded.length === 0 ? 1.15 : 1;
    const humanize = options.humanizeSec ? rng.float(-options.humanizeSec, options.humanizeSec) : 0;
    events.push({
      type: "note",
      technique: options.technique || "arpeggio",
      midi,
      stringIndex: stringIndex >= 0 ? stringIndex : nearestStringForMidi(midi, pedals),
      startSec: Math.max(0, startSec + i * stepSec + humanize),
      durationSec: options.noteDurationSec || Math.max(0.4, stepSec * 6),
      velocity: clamp01(velocity * accent * (options.velocityCurve ? 0.75 + 0.25 * Math.sin((i / Math.max(1, order.length - 1)) * Math.PI) : 1)),
      pattern,
      step: i,
    });
  }
  return events;
}
export function makeChordEvents(midis, options = {}) {
  const pedals = normalizePedals(options.pedals || defaultPedals(0));
  const startSec = options.startSec || 0;
  const spreadSec = options.spreadSec || 0;
  const velocity = clamp01(options.velocity ?? 0.8);
  const sorted = options.sort === false ? midis.slice() : midis.slice().sort((a, b) => a - b);
  return sorted.map((midi, i) => {
    const stringIndex = findStringForMidi(midi, pedals);
    return {
      type: "note",
      technique: spreadSec > 0 ? "rolledChord" : "chord",
      midi,
      stringIndex: stringIndex >= 0 ? stringIndex : nearestStringForMidi(midi, pedals),
      startSec: startSec + i * spreadSec,
      durationSec: options.durationSec || 3,
      velocity: clamp01(velocity * (options.bassAccent && i === 0 ? 1.15 : 1)),
    };
  });
}
export function makeHarmonicEvents(midis, options = {}) {
  const pedals = normalizePedals(options.pedals || defaultPedals(0));
  const harmonic = options.harmonic || 2;
  const startSec = options.startSec || 0;
  const stepSec = options.stepSec || 0;
  return midis.map((midi, i) => {
    const writtenMidi = midi - Math.round(12 * Math.log2(harmonic));
    const stringIndex = findStringForMidi(writtenMidi, pedals);
    return {
      type: "note",
      technique: "harmonic",
      harmonic,
      midi: writtenMidi,
      soundingMidi: midi,
      stringIndex: stringIndex >= 0 ? stringIndex : nearestStringForMidi(writtenMidi, pedals),
      startSec: startSec + i * stepSec,
      durationSec: options.durationSec || 2,
      velocity: clamp01(options.velocity ?? 0.62),
    };
  });
}
export function makeBisbigliandoEvents(midis, options = {}) {
  const startSec = options.startSec || 0;
  const stepSec = options.stepSec || 0.07;
  const steps = options.steps || 32;
  const rng = new SeededRandom(options.seed ?? 31415);
  const events = [];
  let previous = -1;
  for (let i = 0; i < steps; i++) {
    let choice = rng.int(0, midis.length - 1);
    if (midis.length > 1 && choice === previous) {
      choice = (choice + 1) % midis.length;
    }
    previous = choice;
    events.push({
      type: "note",
      technique: "bisbigliando",
      midi: midis[choice],
      startSec: startSec + i * stepSec,
      durationSec: options.noteDurationSec || 0.9,
      velocity: clamp01((options.velocity ?? 0.45) * rng.float(0.75, 1.1)),
    });
  }
  return events;
}
export function makeTremoloEvents(midi, options = {}) {
  const startSec = options.startSec || 0;
  const durationSec = options.durationSec || 2;
  const rateHz = options.rateHz || 9;
  const count = Math.max(1, Math.floor(durationSec * rateHz));
  const events = [];
  for (let i = 0; i < count; i++) {
    events.push({
      type: "note",
      technique: "tremolo",
      midi,
      startSec: startSec + i / rateHz,
      durationSec: options.noteDurationSec || 0.7,
      velocity: clamp01((options.velocity ?? 0.55) * (i % 2 === 0 ? 1 : 0.82)),
      hand: i % 2 === 0 ? "left" : "right",
    });
  }
  return events;
}
export function createHarp(options = {}) {
  return new Harp(options);
}
