import {
  assertSampleRate,
  clamp,
  clamp01,
  lerp,
} from './util.mjs';
import { keyInfo } from './temperament.mjs';
import { ModalString } from './strings.mjs';

export function panForMidi(midi, width = 0.62) {
  const position = keyInfo(midi).position;
  return clamp((position - 0.5) * 2 * width, -1, 1);
}

export function panGains(pan, law = 'equalPower') {
  const p = clamp(pan, -1, 1);
  if (law === 'linear') {
    return {
      left: (1 - p) / 2,
      right: (1 + p) / 2,
    };
  }
  if (law === 'constantPower3db') {
    const angle = (p + 1) * Math.PI / 4;
    return {
      left: Math.cos(angle),
      right: Math.sin(angle),
    };
  }
  if (law === 'equalPower') {
    const angle = (p + 1) * Math.PI / 4;
    return {
      left: Math.cos(angle) * Math.SQRT1_2 * 1.4142,
      right: Math.sin(angle) * Math.SQRT1_2 * 1.4142,
    };
  }
  throw new RangeError(`unknown pan law ${law}`);
}

export class Voice {
  constructor(midi, options = {}) {
    this.midi = clamp(Math.round(midi), 21, 108);
    this.sampleRate = assertSampleRate(options.sampleRate ?? 44100);
    this.options = options;
    this.string = new ModalString(this.midi, options);
    this.state = 'idle';
    this.velocity = 0;
    this.startSample = 0;
    this.releaseSample = -1;
    this.ageSamples = 0;
    this.keyHeld = false;
    this.pan = panForMidi(this.midi, options.stereoWidth ?? 0.62);
    const gains = panGains(this.pan);
    this.gainLeft = gains.left;
    this.gainRight = gains.right;
    this.stealFade = 1;
    this.stealing = false;
  }

  noteOn(velocity, samplePosition = 0, options = {}) {
    this.velocity = clamp(Math.round(velocity), 1, 127);
    this.string.strike(this.velocity, { ...this.options, ...options });
    this.state = 'sounding';
    this.keyHeld = true;
    this.startSample = samplePosition;
    this.releaseSample = -1;
    this.ageSamples = 0;
    this.stealFade = 1;
    this.stealing = false;
    return this;
  }

  noteOff(samplePosition = 0) {
    this.keyHeld = false;
    this.releaseSample = samplePosition;
    if (this.state === 'sounding') {
      this.state = 'released';
    }
    return this;
  }

  setDamperLift(lift) {
    this.string.setDamperLift(lift);
  }

  beginSteal() {
    this.stealing = true;
    this.state = 'stealing';
  }

  level() {
    return this.string.level() * this.stealFade;
  }

  isActive() {
    return this.state !== 'idle' && this.state !== 'finished';
  }

  isSilent() {
    if (!this.isActive()) {
      return true;
    }
    if (this.stealing && this.stealFade <= 0.001) {
      return true;
    }
    return this.string.isSilent();
  }

  processStereo(left, right, start = 0, count = left.length - start) {
    if (!this.isActive()) {
      return;
    }
    const stealDecay = Math.exp(-1 / (0.006 * this.sampleRate));
    for (let i = 0; i < count; i++) {
      if (this.stealing) {
        this.stealFade *= stealDecay;
      }
      const sample = this.string.processSample() * this.stealFade;
      left[start + i] += sample * this.gainLeft;
      right[start + i] += sample * this.gainRight;
      this.ageSamples++;
    }
    if (this.isSilent() && this.ageSamples > this.sampleRate * 0.05) {
      this.state = 'finished';
    }
  }

  ageSeconds() {
    return this.ageSamples / this.sampleRate;
  }

  summary() {
    return {
      midi: this.midi,
      state: this.state,
      velocity: this.velocity,
      keyHeld: this.keyHeld,
      level: this.level(),
      ageSeconds: this.ageSeconds(),
      pan: this.pan,
    };
  }
}

export class VoicePool {
  constructor(options = {}) {
    this.sampleRate = assertSampleRate(options.sampleRate ?? 44100);
    this.maxVoices = options.maxVoices ?? 64;
    this.options = options;
    this.voices = [];
    this.samplePosition = 0;
    this.stealCount = 0;
    this.noteOnCount = 0;
    this.peakPolyphony = 0;
  }

  activeVoices() {
    return this.voices.filter((voice) => voice.isActive());
  }

  activeCount() {
    return this.activeVoices().length;
  }

  voicesForMidi(midi) {
    return this.activeVoices().filter((voice) => voice.midi === midi);
  }

  heldNotes() {
    const held = new Set();
    for (const voice of this.activeVoices()) {
      if (voice.keyHeld) {
        held.add(voice.midi);
      }
    }
    return held;
  }

  pruneFinished() {
    this.voices = this.voices.filter(
      (voice) => voice.isActive() && !voice.isSilent(),
    );
  }

  chooseStealCandidate(excludeMidi = -1) {
    const candidates = this.activeVoices()
      .filter((voice) => voice.midi !== excludeMidi && !voice.keyHeld);
    const pool = candidates.length > 0 ? candidates : this.activeVoices();
    if (pool.length === 0) {
      return null;
    }
    let best = pool[0];
    let bestScore = Infinity;
    for (const voice of pool) {
      const score = voice.level() * 4 - voice.ageSeconds() * 0.002
        + (voice.keyHeld ? 10 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = voice;
      }
    }
    return best;
  }

  noteOn(midi, velocity, options = {}) {
    const m = clamp(Math.round(midi), 21, 108);
    this.pruneFinished();
    for (const existing of this.voicesForMidi(m)) {
      if (existing.keyHeld) {
        existing.beginSteal();
        this.stealCount++;
      }
    }
    if (this.activeCount() >= this.maxVoices) {
      const victim = this.chooseStealCandidate(m);
      if (victim) {
        victim.beginSteal();
        this.stealCount++;
      }
    }
    const voice = new Voice(m, { ...this.options, sampleRate: this.sampleRate });
    voice.noteOn(velocity, this.samplePosition, options);
    this.voices.push(voice);
    this.noteOnCount++;
    this.peakPolyphony = Math.max(this.peakPolyphony, this.activeCount());
    return voice;
  }

  noteOff(midi) {
    const m = clamp(Math.round(midi), 21, 108);
    let released = 0;
    for (const voice of this.voicesForMidi(m)) {
      if (voice.keyHeld) {
        voice.noteOff(this.samplePosition);
        released++;
      }
    }
    return released;
  }

  allNotesOff() {
    let released = 0;
    for (const voice of this.activeVoices()) {
      if (voice.keyHeld) {
        voice.noteOff(this.samplePosition);
        released++;
      }
    }
    return released;
  }

  allSoundOff() {
    for (const voice of this.activeVoices()) {
      voice.beginSteal();
    }
    this.voices = [];
  }

  updateDampers(pedalState) {
    const held = this.heldNotes();
    for (const voice of this.activeVoices()) {
      const lift = pedalState.damperLiftFor(voice.midi, held.has(voice.midi));
      voice.setDamperLift(lift);
    }
  }

  processStereo(left, right, start = 0, count = left.length - start) {
    for (const voice of this.voices) {
      voice.processStereo(left, right, start, count);
    }
    this.samplePosition += count;
    this.pruneFinished();
  }

  totalLevel() {
    let sum = 0;
    for (const voice of this.activeVoices()) {
      sum += voice.level();
    }
    return sum;
  }

  summaries() {
    return this.activeVoices().map((voice) => voice.summary());
  }

  stats() {
    return {
      active: this.activeCount(),
      maxVoices: this.maxVoices,
      stealCount: this.stealCount,
      noteOnCount: this.noteOnCount,
      peakPolyphony: this.peakPolyphony,
      samplePosition: this.samplePosition,
    };
  }
}

export function estimatePolyphonyLoad(voiceCount, averagePartials = 30) {
  const oscillators = voiceCount * averagePartials * 2;
  return {
    oscillators,
    operationsPerSecondAt44100: oscillators * 44100 * 9,
    loadClass: oscillators < 900
      ? 'light'
      : oscillators < 2600
        ? 'moderate'
        : 'heavy',
  };
}

export function voiceGainForRegister(midi, velocity) {
  const position = keyInfo(midi).position;
  const registerTrim = lerp(1.12, 0.78, position);
  const velocityTrim = 0.55 + 0.45 * clamp01(velocity / 127);
  return registerTrim * velocityTrim;
}
