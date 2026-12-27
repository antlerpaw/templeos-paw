import { Biquad, OnePole, Rng, TAU, clamp, clamp01, dbToGain, lerp, mapRange, velocityCurve } from "./util.mjs";
import { PIANO_HIGH, PIANO_LOW, Tuning, isPianoKey } from "./temperament.mjs";
import { damperReleaseSec, describeString, hasDamper, sympatheticCoupling } from "./strings.mjs";
export const DEFAULT_PIANO_OPTIONS = {
  sampleRate: 44100,
  a4: 440,
  temperament: "equal",
  stretch: 0.55,
  voicing: 0.5,
  inharmonicityScale: 1,
  sympatheticAmount: 0.55,
  soundboardAmount: 0.35,
  soundboardSize: 1,
  lidOpen: 0.85,
  keyNoise: 0.5,
  pedalNoise: 0.5,
  stereoWidth: 0.8,
  masterGainDb: -3,
  velocityCurve: "soft",
  maxVoices: 96,
  sympatheticMax: 14,
  seed: 20261227,
};
class Voice {
  constructor(spec) {
    Object.assign(this, spec);
    this.ageSamples = 0;
    this.releasing = false;
    this.releaseGain = 1;
    this.releaseCoeff = 1;
    this.dead = false;
    this.peak = 0;
  }
}
export class Soundboard {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.amount = options.amount ?? 0.35;
    this.size = options.size ?? 1;
    this.modes = [];
    const rng = new Rng(options.seed ?? 7);
    const baseModes = [52, 71, 98, 131, 174, 233, 311, 415, 554, 739, 987, 1318, 1759, 2349, 3135];
    for (let i = 0; i < baseModes.length; i++) {
      const freq = baseModes[i] / this.size * rng.range(0.97, 1.03);
      const q = mapRange(i, 0, baseModes.length - 1, 22, 7);
      const filter = new Biquad(sampleRate).design("bandpass", freq, q);
      const gain = Math.pow(0.82, i) * 0.55;
      this.modes.push({ freq, q, filter, gain, pan: rng.range(-0.5, 0.5) });
    }
    this.bodyLow = new Biquad(sampleRate).design("lowshelf", 180, 0.7, 2.2);
    this.bodyHigh = new Biquad(sampleRate).design("highshelf", 5200, 0.7, 1.1);
    this.cavity = new Biquad(sampleRate).design("peaking", 240, 1.1, 1.6);
  }
  processStereo(left, right) {
    const mono = (left + right) * 0.5;
    let modalL = 0, modalR = 0;
    for (const mode of this.modes) {
      const y = mode.filter.process(mono) * mode.gain;
      modalL += y * (1 - Math.max(0, mode.pan));
      modalR += y * (1 + Math.min(0, mode.pan));
    }
    const shapedL = this.bodyHigh.process(this.cavity.process(this.bodyLow.process(left)));
    const shapedR = right;
    const a = this.amount;
    return [
      shapedL * (1 - a * 0.25) + modalL * a,
      shapedR * (1 - a * 0.25) + modalR * a,
    ];
  }
  reset() {
    for (const m of this.modes) m.filter.reset();
    this.bodyLow.reset(); this.bodyHigh.reset(); this.cavity.reset();
  }
  modalReport() {
    return this.modes.map((m) => ({ freq: m.freq, q: m.q, gain: m.gain, pan: m.pan }));
  }
}
export class Piano {
  constructor(options = {}) {
    this.options = { ...DEFAULT_PIANO_OPTIONS, ...options };
    this.sampleRate = this.options.sampleRate;
    this.tuning = new Tuning({
      a4: this.options.a4,
      temperament: this.options.temperament,
      stretch: this.options.stretch,
    });
    this.rng = new Rng(this.options.seed);
    this.voices = [];
    this.keys = new Map();
    for (let m = PIANO_LOW; m <= PIANO_HIGH; m++) {
      this.keys.set(m, {
        midi: m, down: false, velocity: 0, damperLifted: !hasDamper(m),
        sostenutoHeld: false, sympatheticEnergy: 0, lastStrikeAt: -1,
      });
    }
    this.pedals = { sustain: 0, sostenuto: 0, soft: 0 };
    this.sostenutoKeys = new Set();
    this.timeSamples = 0;
    this.soundboard = new Soundboard(this.sampleRate, {
      amount: this.options.soundboardAmount,
      size: this.options.soundboardSize,
      seed: this.options.seed,
    });
    this.noiseLpL = new OnePole(this.sampleRate, 900);
    this.noiseLpR = new OnePole(this.sampleRate, 900);
    this.noiseBursts = [];
    this.stats = { notesPlayed: 0, sympatheticSpawned: 0, voicesStolen: 0, peakVoices: 0 };
    this.stringCache = new Map();
  }
  get timeSec() { return this.timeSamples / this.sampleRate; }
  freqOf(midi) { return this.tuning.freq(midi); }
  stringSpec(midi, velocity01) {
    const bucket = Math.round(velocity01 * 8);
    const key = `${midi}:${bucket}:${this.pedals.soft > 0.5 ? 1 : 0}`;
    if (!this.stringCache.has(key)) {
      this.stringCache.set(key, describeString(midi, this.freqOf(midi), {
        velocity01: bucket / 8,
        voicing: this.options.voicing,
        inharmonicityScale: this.options.inharmonicityScale,
        softPedal: this.pedals.soft > 0.5,
        maxPartial: 28,
      }));
    }
    return this.stringCache.get(key);
  }
  damperLiftedFor(midi) {
    const key = this.keys.get(midi);
    if (!hasDamper(midi)) return true;
    if (key && key.down) return true;
    if (this.sostenutoKeys.has(midi)) return true;
    if (this.pedals.sustain > 0.08) return true;
    return false;
  }
  damperAmountFor(midi) {
    if (!hasDamper(midi)) return 1;
    const key = this.keys.get(midi);
    if ((key && key.down) || this.sostenutoKeys.has(midi)) return 1;
    return clamp01(this.pedals.sustain);
  }
  panFor(midi) {
    const pos = mapRange(midi, PIANO_LOW, PIANO_HIGH, -1, 1);
    return clamp(pos * 0.62 * this.options.stereoWidth, -0.92, 0.92);
  }
  noteOn(midi, velocity = 80, options = {}) {
    if (!isPianoKey(midi)) throw new Error(`noteOn outside 88 keys: ${midi}`);
    const vel127 = clamp(Math.round(velocity), 1, 127);
    const vel01 = velocityCurve(vel127 / 127, this.options.velocityCurve, 0.85);
    const key = this.keys.get(midi);
    const wasDown = key.down;
    key.down = true;
    key.velocity = vel127;
    key.lastStrikeAt = this.timeSec;
    this.stats.notesPlayed++;
    for (const v of this.voices) {
      if (v.midi === midi && !v.sympathetic && !v.releasing) this.beginRelease(v, 0.012);
    }
    const soft = clamp01(this.pedals.soft);
    const spec = this.stringSpec(midi, vel01);
    const unisons = soft > 0.5 && spec.stringCount === 3 ? 2 : spec.stringCount;
    const gain = Math.pow(vel01, 1.35) * (1 - soft * 0.42) * 0.5;
    const pan = this.panFor(midi);
    const voice = this.makeVoice({
      midi, velocity: vel127, vel01, spec, gain, pan,
      unisons, sympathetic: false, sourceMidi: midi,
      attackSec: 0.0012 + (1 - vel01) * 0.004,
    });
    this.addVoice(voice);
    if (this.options.keyNoise > 0 && !options.silentKey) {
      this.spawnNoise(0.018, (0.01 + vel01 * 0.05) * this.options.keyNoise, pan, 700 + vel01 * 1600);
    }
    if (this.options.sympatheticAmount > 0 && !options.noSympathetic) {
      this.exciteSympathetic(midi, vel01);
    }
    return { midi, velocity: vel127, retrigger: wasDown, voiceId: voice.id };
  }
  makeVoice({ midi, velocity, vel01, spec, gain, pan, unisons, sympathetic, sourceMidi, attackSec }) {
    const partials = [];
    const nyquist = this.sampleRate * 0.48;
    for (const p of spec.partials) {
      if (p.freq >= nyquist) break;
      if (p.amplitude < 0.0018 && p.n > 3) continue;
      for (let u = 0; u < unisons; u++) {
        const detune = spec.unisonDetunes[u] ?? 0;
        const freq = p.freq * Math.pow(2, detune / 1200);
        if (freq >= nyquist) continue;
        const twoStage = spec.decay;
        partials.push({
          n: p.n,
          phase: this.rng.range(0, TAU) * (p.n > 1 ? 1 : 0.08),
          inc: TAU * freq / this.sampleRate,
          amp: p.amplitude * gain / Math.sqrt(unisons),
          promptCoeff: Math.pow(10, -3 / (Math.max(0.05, twoStage.promptT60 * Math.pow(p.n, -0.5)) * this.sampleRate)),
          afterCoeff: Math.pow(10, -3 / (Math.max(0.08, p.t60) * this.sampleRate)),
          promptLevel: 1,
          afterLevel: 1,
          promptFraction: twoStage.promptFraction,
        });
      }
    }
    if (spec.duplex && !sympathetic) {
      const duplexFreq = spec.freq * spec.duplex.ratio;
      if (duplexFreq < nyquist) {
        partials.push({
          n: 0, phase: 0, inc: TAU * duplexFreq / this.sampleRate,
          amp: gain * spec.duplex.gain, promptCoeff: 0.99995,
          afterCoeff: Math.pow(10, -3 / (2.2 * this.sampleRate)),
          promptLevel: 1, afterLevel: 1, promptFraction: 0.4,
        });
      }
    }
    const angle = (pan + 1) * Math.PI / 4;
    return new Voice({
      id: (this.nextVoiceId = (this.nextVoiceId ?? 0) + 1),
      midi, velocity, vel01, partials, sympathetic, sourceMidi,
      panL: Math.cos(angle), panR: Math.sin(angle),
      attackSamples: Math.max(1, Math.round(attackSec * this.sampleRate)),
      bornAt: this.timeSec,
      damperHeld: true,
    });
  }
  addVoice(voice) {
    if (this.voices.length >= this.options.maxVoices) {
      const victim = this.voices
        .filter((v) => v.sympathetic || v.releasing)
        .sort((a, b) => a.peak - b.peak)[0] ?? this.voices[0];
      victim.dead = true;
      this.voices = this.voices.filter((v) => v !== victim);
      this.stats.voicesStolen++;
    }
    this.voices.push(voice);
    this.stats.peakVoices = Math.max(this.stats.peakVoices, this.voices.length);
  }
  exciteSympathetic(sourceMidi, vel01) {
    const sourceFreq = this.freqOf(sourceMidi);
    const candidates = [];
    for (let m = PIANO_LOW; m <= PIANO_HIGH; m++) {
      if (m === sourceMidi) continue;
      if (!this.damperLiftedFor(m)) continue;
      const coupling = sympatheticCoupling(sourceMidi, m, sourceFreq, this.freqOf(m));
      if (coupling > 0.02) candidates.push({ midi: m, coupling });
    }
    candidates.sort((a, b) => b.coupling - a.coupling);
    const chosen = candidates.slice(0, this.options.sympatheticMax);
    for (const { midi, coupling } of chosen) {
      const existing = this.voices.find((v) => v.sympathetic && v.midi === midi && !v.releasing);
      const gain = coupling * vel01 * 0.16 * this.options.sympatheticAmount;
      if (existing) {
        for (const p of existing.partials) {
          p.promptLevel = Math.min(1.4, p.promptLevel + gain * 2);
          p.afterLevel = Math.min(1.4, p.afterLevel + gain);
        }
        continue;
      }
      const spec = this.stringSpec(midi, 0.35);
      const voice = this.makeVoice({
        midi, velocity: Math.round(vel01 * 60), vel01: vel01 * 0.5, spec,
        gain, pan: this.panFor(midi), unisons: Math.min(2, spec.stringCount),
        sympathetic: true, sourceMidi, attackSec: 0.045,
      });
      this.addVoice(voice);
      this.stats.sympatheticSpawned++;
      const key = this.keys.get(midi);
      if (key) key.sympatheticEnergy += coupling;
    }
    return chosen.length;
  }
  beginRelease(voice, releaseSec) {
    voice.releasing = true;
    const samples = Math.max(16, releaseSec * this.sampleRate);
    voice.releaseCoeff = Math.pow(10, -3 / samples);
  }
  noteOff(midi, releaseVelocity = 64) {
    if (!isPianoKey(midi)) throw new Error(`noteOff outside 88 keys: ${midi}`);
    const key = this.keys.get(midi);
    key.down = false;
    if (this.damperLiftedFor(midi) && hasDamper(midi)) {
      return { midi, damped: false, reason: this.pedals.sustain > 0.08 ? "sustain" : "sostenuto" };
    }
    const relSec = damperReleaseSec(midi, this.pedals.sustain)
      * mapRange(clamp(releaseVelocity, 0, 127), 0, 127, 1.25, 0.75);
    let count = 0;
    for (const v of this.voices) {
      if (v.midi === midi && !v.releasing) { this.beginRelease(v, relSec); count++; }
    }
    if (this.options.keyNoise > 0) {
      this.spawnNoise(0.03, 0.008 * this.options.keyNoise, this.panFor(midi), 420);
    }
    return { midi, damped: true, voicesReleased: count, releaseSec: relSec };
  }
  setPedal(name, amount) {
    const value = clamp01(amount);
    const previous = this.pedals[name];
    if (previous === undefined) throw new Error(`unknown pedal: ${name}`);
    this.pedals[name] = value;
    if (name === "sostenuto") {
      if (value > 0.5 && previous <= 0.5) {
        this.sostenutoKeys = new Set(
          [...this.keys.values()].filter((k) => k.down).map((k) => k.midi),
        );
      } else if (value <= 0.5 && previous > 0.5) {
        const held = [...this.sostenutoKeys];
        this.sostenutoKeys.clear();
        for (const midi of held) {
          if (!this.keys.get(midi).down && this.pedals.sustain <= 0.08) this.dampVoices(midi);
        }
      }
    }
    if (name === "sustain" && value <= 0.08 && previous > 0.08) {
      for (let m = PIANO_LOW; m <= PIANO_HIGH; m++) {
        if (!this.keys.get(m).down && !this.sostenutoKeys.has(m)) this.dampVoices(m);
      }
    }
    if (this.options.pedalNoise > 0 && Math.abs(value - previous) > 0.45) {
      this.spawnNoise(0.07, 0.02 * this.options.pedalNoise, 0, 260);
    }
    return { pedal: name, amount: value, sostenutoKeys: [...this.sostenutoKeys] };
  }
  dampVoices(midi) {
    const relSec = damperReleaseSec(midi, this.pedals.sustain);
    for (const v of this.voices) {
      if (v.midi === midi && !v.releasing) this.beginRelease(v, relSec);
    }
  }
  spawnNoise(durationSec, gain, pan, cutoffHz) {
    const angle = (clamp(pan, -1, 1) + 1) * Math.PI / 4;
    this.noiseBursts.push({
      remaining: Math.round(durationSec * this.sampleRate),
      total: Math.round(durationSec * this.sampleRate),
      gain, panL: Math.cos(angle), panR: Math.sin(angle),
      lp: new OnePole(this.sampleRate, cutoffHz),
    });
  }
  allNotesOff() {
    for (const key of this.keys.values()) key.down = false;
    this.sostenutoKeys.clear();
    this.pedals = { sustain: 0, sostenuto: 0, soft: 0 };
    for (let m = PIANO_LOW; m <= PIANO_HIGH; m++) this.dampVoices(m);
  }
  panic() {
    this.voices = [];
    this.noiseBursts = [];
    this.soundboard.reset();
    for (const key of this.keys.values()) key.down = false;
    this.sostenutoKeys.clear();
    this.pedals = { sustain: 0, sostenuto: 0, soft: 0 };
  }
  activeNotes() {
    return [...this.keys.values()].filter((k) => k.down).map((k) => k.midi);
  }
  soundingNotes() {
    return [...new Set(this.voices.filter((v) => !v.dead).map((v) => v.midi))].sort((a, b) => a - b);
  }
  renderBlock(frames) {
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    const lidGain = 0.55 + clamp01(this.options.lidOpen) * 0.6;
    const master = dbToGain(this.options.masterGainDb) * lidGain;
    for (let i = 0; i < frames; i++) {
      let sampleL = 0, sampleR = 0;
      for (const voice of this.voices) {
        if (voice.dead) continue;
        const attack = voice.ageSamples < voice.attackSamples
          ? voice.ageSamples / voice.attackSamples : 1;
        const attackGain = attack * attack * (3 - 2 * attack);
        let sum = 0;
        for (const p of voice.partials) {
          p.phase += p.inc;
          if (p.phase > TAU * 1024) p.phase %= TAU;
          p.promptLevel *= p.promptCoeff;
          p.afterLevel *= p.afterCoeff;
          const env = p.promptFraction * p.promptLevel
            + (1 - p.promptFraction) * p.afterLevel;
          sum += Math.sin(p.phase) * p.amp * env;
        }
        if (voice.releasing) {
          voice.releaseGain *= voice.releaseCoeff;
          if (voice.releaseGain < 0.0004) voice.dead = true;
        }
        const out = sum * attackGain * voice.releaseGain;
        voice.peak = Math.max(voice.peak * 0.9995, Math.abs(out));
        sampleL += out * voice.panL;
        sampleR += out * voice.panR;
        voice.ageSamples++;
        if (voice.ageSamples > this.sampleRate * 25) voice.dead = true;
      }
      for (const burst of this.noiseBursts) {
        if (burst.remaining <= 0) continue;
        const t = 1 - burst.remaining / burst.total;
        const env = Math.sin(Math.PI * clamp01(t)) * (1 - t * 0.6);
        const noise = burst.lp.process(this.rng.range(-1, 1)) * burst.gain * env * 3;
        sampleL += noise * burst.panL;
        sampleR += noise * burst.panR;
        burst.remaining--;
      }
      const [sbL, sbR] = this.soundboard.processStereo(sampleL, sampleR);
      left[i] = sbL * master;
      right[i] = sbR * master;
      this.timeSamples++;
    }
    this.voices = this.voices.filter((v) => !v.dead);
    this.noiseBursts = this.noiseBursts.filter((b) => b.remaining > 0);
    return { left, right };
  }
  renderEvents(events, durationSec, options = {}) {
    const sorted = events.slice().sort((a, b) => a.time - b.time);
    const totalFrames = Math.ceil(durationSec * this.sampleRate);
    const left = new Float32Array(totalFrames);
    const right = new Float32Array(totalFrames);
    const block = options.blockSize ?? 256;
    let eventIndex = 0;
    let frame = 0;
    const startTime = this.timeSec;
    while (frame < totalFrames) {
      const blockTime = startTime + frame / this.sampleRate;
      while (eventIndex < sorted.length && sorted[eventIndex].time <= blockTime + 1e-9) {
        this.applyEvent(sorted[eventIndex]);
        eventIndex++;
      }
      const frames = Math.min(block, totalFrames - frame);
      const rendered = this.renderBlock(frames);
      left.set(rendered.left, frame);
      right.set(rendered.right, frame);
      frame += frames;
    }
    while (eventIndex < sorted.length && sorted[eventIndex].time <= startTime + durationSec) {
      this.applyEvent(sorted[eventIndex]);
      eventIndex++;
    }
    return { left, right, sampleRate: this.sampleRate, durationSec };
  }
  applyEvent(event) {
    switch (event.type) {
      case "noteOn": return this.noteOn(event.midi, event.velocity ?? 80, event);
      case "noteOff": return this.noteOff(event.midi, event.releaseVelocity ?? 64);
      case "pedal": return this.setPedal(event.pedal, event.amount);
      case "sustain": return this.setPedal("sustain", event.amount);
      case "sostenuto": return this.setPedal("sostenuto", event.amount);
      case "soft": return this.setPedal("soft", event.amount);
      case "allNotesOff": return this.allNotesOff();
      default: throw new Error(`unknown piano event type: ${event.type}`);
    }
  }
  keyReport() {
    const rows = [];
    for (let m = PIANO_LOW; m <= PIANO_HIGH; m++) {
      const key = this.keys.get(m);
      rows.push({
        midi: m,
        freq: this.freqOf(m),
        down: key.down,
        damperLifted: this.damperLiftedFor(m),
        damperAmount: this.damperAmountFor(m),
        hasDamper: hasDamper(m),
        pan: this.panFor(m),
        sympatheticEnergy: key.sympatheticEnergy,
      });
    }
    return rows;
  }
}
export function noteEventsFromNotes(notes) {
  const events = [];
  for (const note of notes) {
    events.push({ type: "noteOn", time: note.start, midi: note.midi, velocity: note.velocity ?? 80 });
    events.push({
      type: "noteOff", time: note.start + note.duration, midi: note.midi,
      releaseVelocity: note.releaseVelocity ?? 64,
    });
    if (note.pedalDown !== undefined) {
      events.push({ type: "pedal", time: note.start, pedal: "sustain", amount: note.pedalDown });
    }
  }
  return events.sort((a, b) => a.time - b.time || (a.type === "noteOff" ? -1 : 1));
}
export { lerp };
