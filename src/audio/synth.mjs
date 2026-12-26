import { clamp, panLawGains } from './util.mjs';
import { midiToFreq, velocityToGain } from './notes.mjs';
import { Oscillator, WavetableOscillator, WAVETABLE_PRESETS, Lfo } from './oscillator.mjs';
import { AdsrEnvelope, ENVELOPE_PRESETS } from './envelope.mjs';
import { BiquadFilter, LadderFilter } from './filter.mjs';
export class SynthVoice {
  constructor(opts = {}) {
    this.sampleRate = opts.sampleRate ?? 44100;
    this.waveform = opts.waveform ?? 'sawtooth';
    this.midi = null;
    this.velocity = 0;
    this.active = false;
    this.age = 0;
    this.pan = clamp(opts.pan ?? 0, -1, 1);
    this.oscillator = null;
    this.subOscillator = null;
    this.subGain = opts.subGain ?? 0;
    this.envelope = new AdsrEnvelope({
      sampleRate: this.sampleRate,
      ...(opts.envelope ?? ENVELOPE_PRESETS.pluck),
    });
    this.filterEnvelope = new AdsrEnvelope({
      sampleRate: this.sampleRate,
      attack: 0.005, decay: 0.25, sustain: 0.3, release: 0.2,
      ...(opts.filterEnvelope ?? {}),
    });
    this.filter = new BiquadFilter({
      type: opts.filterType ?? 'lowpass',
      frequency: opts.cutoff ?? 3200,
      q: opts.resonance ?? 0.9,
      sampleRate: this.sampleRate,
    });
    this.baseCutoff = opts.cutoff ?? 3200;
    this.filterEnvAmount = opts.filterEnvAmount ?? 0.6;
    this.lfo = new Lfo({
      rateHz: opts.lfoRate ?? 5, sampleRate: this.sampleRate,
    });
    this.vibratoCents = opts.vibratoCents ?? 0;
    this.glideSeconds = opts.glideSeconds ?? 0;
    this.detuneCents = opts.detuneCents ?? 0;
    this.wavetableName = opts.wavetable ?? null;
  }
  noteOn(midi, velocity = 100, opts = {}) {
    this.midi = midi;
    this.velocity = velocity;
    this.active = true;
    this.age = 0;
    this.pan = clamp(opts.pan ?? this.pan, -1, 1);
    const freq = midiToFreq(midi);
    if (this.wavetableName) {
      const make = WAVETABLE_PRESETS[this.wavetableName];
      if (!make) throw new RangeError(`bad wavetable ${this.wavetableName}`);
      this.oscillator = new WavetableOscillator(make(), {
        frequency: freq, sampleRate: this.sampleRate,
        detuneCents: this.detuneCents,
      });
    } else {
      this.oscillator = new Oscillator({
        type: this.waveform, frequency: freq,
        sampleRate: this.sampleRate,
        detuneCents: this.detuneCents,
        duty: opts.duty ?? 0.5,
        seed: 1000 + midi * 17,
      });
      if (this.glideSeconds > 0 && opts.fromMidi !== undefined) {
        this.oscillator.frequency = midiToFreq(opts.fromMidi);
        this.oscillator.setFrequency(freq, this.glideSeconds);
      }
    }
    if (this.subGain > 0) {
      this.subOscillator = new Oscillator({
        type: 'sine', frequency: freq / 2,
        sampleRate: this.sampleRate,
      });
    } else {
      this.subOscillator = null;
    }
    this.filter.reset();
    this.envelope.noteOn(velocityToGain(velocity));
    this.filterEnvelope.noteOn(1);
    this.lfo.phase = 0;
  }
  noteOff() {
    if (!this.active) return;
    this.envelope.noteOff();
    this.filterEnvelope.noteOff();
  }
  get isSounding() {
    return this.active && this.envelope.isActive;
  }
  nextSample() {
    if (!this.active || !this.oscillator) return 0;
    const envValue = this.envelope.next();
    if (!this.envelope.isActive && envValue === 0) {
      this.active = false;
      return 0;
    }
    const filterEnv = this.filterEnvelope.next();
    const cutoff = clamp(
      this.baseCutoff * (1 + filterEnv * this.filterEnvAmount * 3),
      40, this.sampleRate * 0.45);
    if (Math.abs(cutoff - this.filter.frequency) > 1) {
      this.filter.setFrequency(cutoff);
    }
    if (this.vibratoCents > 0 && this.oscillator instanceof Oscillator) {
      const lfoValue = this.lfo.next();
      this.oscillator.detuneCents = this.detuneCents +
        lfoValue * this.vibratoCents;
    }
    let sample = this.oscillator.next();
    if (this.subOscillator) {
      sample += this.subOscillator.next() * this.subGain;
      sample /= 1 + this.subGain;
    }
    sample = this.filter.processSample(sample);
    this.age++;
    return sample * envValue;
  }
  render(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.nextSample();
    return out;
  }
}
export class WavetableSynth {
  constructor(opts = {}) {
    this.sampleRate = opts.sampleRate ?? 44100;
    this.maxVoices = opts.maxVoices ?? 16;
    this.masterGain = opts.masterGain ?? 0.8;
    this.voiceOpts = opts;
    this.voices = [];
    for (let i = 0; i < this.maxVoices; i++) {
      this.voices.push(new SynthVoice({
        sampleRate: this.sampleRate, ...opts,
      }));
    }
    this.stealCount = 0;
  }
  allocateVoice() {
    const free = this.voices.find((v) => !v.isSounding);
    if (free) return free;
    let oldest = this.voices[0];
    for (const voice of this.voices) {
      const score = voice.age - (voice.envelope.isReleasing ? 1e9 : 0);
      const best = oldest.age - (oldest.envelope.isReleasing ? 1e9 : 0);
      if (score > best) oldest = voice;
    }
    this.stealCount++;
    return oldest;
  }
  noteOn(midi, velocity = 100, opts = {}) {
    const same = this.voices.find((v) => v.isSounding && v.midi === midi);
    const voice = same ?? this.allocateVoice();
    voice.noteOn(midi, velocity, opts);
    return voice;
  }
  noteOff(midi) {
    for (const voice of this.voices) {
      if (voice.isSounding && voice.midi === midi) voice.noteOff();
    }
  }
  allNotesOff() {
    for (const voice of this.voices) voice.noteOff();
  }
  panic() {
    for (const voice of this.voices) {
      voice.active = false;
      voice.envelope.reset();
    }
  }
  get activeVoiceCount() {
    return this.voices.filter((v) => v.isSounding).length;
  }
  render(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      let sum = 0;
      for (const voice of this.voices) {
        if (voice.isSounding) sum += voice.nextSample();
      }
      out[i] = sum * this.masterGain;
    }
    return out;
  }
  renderStereo(length) {
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      let l = 0;
      let r = 0;
      for (const voice of this.voices) {
        if (!voice.isSounding) continue;
        const sample = voice.nextSample();
        const gains = panLawGains(voice.pan);
        l += sample * gains.left;
        r += sample * gains.right;
      }
      left[i] = l * this.masterGain;
      right[i] = r * this.masterGain;
    }
    return { left, right };
  }
  renderNote(midi, gateSeconds, opts = {}) {
    const release = this.voiceOpts.envelope?.release ?? 0.2;
    const total = Math.round((gateSeconds + release + 0.05) *
      this.sampleRate);
    this.noteOn(midi, opts.velocity ?? 100, opts);
    const gateSamples = Math.round(gateSeconds * this.sampleRate);
    const out = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      if (i === gateSamples) this.noteOff(midi);
      let sum = 0;
      for (const voice of this.voices) {
        if (voice.isSounding) sum += voice.nextSample();
      }
      out[i] = sum * this.masterGain;
    }
    return out;
  }
  renderChord(midis, gateSeconds, opts = {}) {
    for (const midi of midis) this.noteOn(midi, opts.velocity ?? 90, opts);
    const release = this.voiceOpts.envelope?.release ?? 0.2;
    const total = Math.round((gateSeconds + release + 0.05) *
      this.sampleRate);
    const gateSamples = Math.round(gateSeconds * this.sampleRate);
    const out = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      if (i === gateSamples) {
        for (const midi of midis) this.noteOff(midi);
      }
      let sum = 0;
      for (const voice of this.voices) {
        if (voice.isSounding) sum += voice.nextSample();
      }
      out[i] = sum * this.masterGain;
    }
    return out;
  }
}
export const SYNTH_PRESETS = {
  chipSquare: {
    waveform: 'square', cutoff: 6000, resonance: 0.7,
    envelope: ENVELOPE_PRESETS.chip,
  },
  pawBass: {
    waveform: 'sawtooth', cutoff: 900, resonance: 2.2,
    subGain: 0.6, envelope: { attack: 0.004, decay: 0.18,
      sustain: 0.55, release: 0.12 },
  },
  softPad: {
    wavetable: 'pawPad', cutoff: 2400, resonance: 0.6,
    envelope: ENVELOPE_PRESETS.pad, vibratoCents: 6, lfoRate: 0.4,
  },
  organ: {
    wavetable: 'organ', cutoff: 5200, resonance: 0.5,
    envelope: ENVELOPE_PRESETS.organ,
  },
  bell: {
    wavetable: 'bell', cutoff: 8000, resonance: 0.5,
    envelope: ENVELOPE_PRESETS.bell,
  },
  clarinet: {
    wavetable: 'clarinet', cutoff: 3800, resonance: 0.7,
    envelope: { attack: 0.04, decay: 0.12, sustain: 0.85, release: 0.1 },
    vibratoCents: 9, lfoRate: 5.2,
  },
  brassLead: {
    wavetable: 'brass', cutoff: 3400, resonance: 1.1,
    envelope: ENVELOPE_PRESETS.brass, filterEnvAmount: 0.9,
  },
  noiseHat: {
    waveform: 'noise', filterType: 'highpass', cutoff: 7000,
    envelope: { attack: 0.001, decay: 0.05, sustain: 0, release: 0.03 },
  },
};
export function createSynthPreset(name, opts = {}) {
  const preset = SYNTH_PRESETS[name];
  if (!preset) throw new RangeError(`unknown synth preset ${name}`);
  return new WavetableSynth({ ...preset, ...opts });
}
export class FmSynthVoice {
  constructor(opts = {}) {
    this.sampleRate = opts.sampleRate ?? 44100;
    this.carrierRatio = opts.carrierRatio ?? 1;
    this.modulatorRatio = opts.modulatorRatio ?? 2;
    this.modIndex = opts.modIndex ?? 3;
    this.envelope = new AdsrEnvelope({
      sampleRate: this.sampleRate,
      ...(opts.envelope ?? ENVELOPE_PRESETS.bell),
    });
    this.modEnvelope = new AdsrEnvelope({
      sampleRate: this.sampleRate,
      attack: 0.001, decay: 0.6, sustain: 0.1, release: 0.3,
    });
    this.active = false;
    this.midi = null;
  }
  noteOn(midi, velocity = 100) {
    this.midi = midi;
    this.baseFreq = midiToFreq(midi);
    this.carrierPhase = 0;
    this.modPhase = 0;
    this.active = true;
    this.envelope.noteOn(velocityToGain(velocity));
    this.modEnvelope.noteOn(1);
  }
  noteOff() {
    this.envelope.noteOff();
    this.modEnvelope.noteOff();
  }
  get isSounding() { return this.active && this.envelope.isActive; }
  nextSample() {
    if (!this.isSounding) return 0;
    const env = this.envelope.next();
    const modEnv = this.modEnvelope.next();
    const mod = Math.sin(2 * Math.PI * this.modPhase) *
      this.modIndex * modEnv;
    const sample = Math.sin(2 * Math.PI * this.carrierPhase + mod);
    this.carrierPhase += this.baseFreq * this.carrierRatio / this.sampleRate;
    this.modPhase += this.baseFreq * this.modulatorRatio / this.sampleRate;
    if (this.carrierPhase >= 1) this.carrierPhase %= 1;
    if (this.modPhase >= 1) this.modPhase %= 1;
    return sample * env;
  }
  render(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.nextSample();
    return out;
  }
}
export function renderFmNote(midi, gateSeconds, opts = {}) {
  const voice = new FmSynthVoice(opts);
  voice.noteOn(midi, opts.velocity ?? 100);
  const sampleRate = voice.sampleRate;
  const total = Math.round((gateSeconds + 0.5) * sampleRate);
  const gate = Math.round(gateSeconds * sampleRate);
  const out = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    if (i === gate) voice.noteOff();
    out[i] = voice.nextSample() * 0.8;
  }
  return out;
}
export class DrumSynth {
  constructor(opts = {}) {
    this.sampleRate = opts.sampleRate ?? 44100;
  }
  kick(opts = {}) {
    const duration = opts.duration ?? 0.35;
    const length = Math.round(duration * this.sampleRate);
    const out = new Float32Array(length);
    let phase = 0;
    const startFreq = opts.startFreq ?? 150;
    const endFreq = opts.endFreq ?? 48;
    for (let i = 0; i < length; i++) {
      const t = i / this.sampleRate;
      const freq = endFreq + (startFreq - endFreq) *
        Math.exp(-t * 28);
      const amp = Math.exp(-t * 9);
      out[i] = Math.sin(2 * Math.PI * phase) * amp;
      phase += freq / this.sampleRate;
    }
    return out;
  }
  snare(opts = {}) {
    const duration = opts.duration ?? 0.22;
    const length = Math.round(duration * this.sampleRate);
    const noise = new Oscillator({
      type: 'noise', sampleRate: this.sampleRate, seed: opts.seed ?? 42,
    });
    const hp = new BiquadFilter({
      type: 'highpass', frequency: 1400, sampleRate: this.sampleRate,
    });
    const out = new Float32Array(length);
    let phase = 0;
    for (let i = 0; i < length; i++) {
      const t = i / this.sampleRate;
      const body = Math.sin(2 * Math.PI * phase) * Math.exp(-t * 32);
      phase += 190 / this.sampleRate;
      const snap = hp.processSample(noise.next()) * Math.exp(-t * 20);
      out[i] = body * 0.55 + snap * 0.7;
    }
    return out;
  }
  hat(opts = {}) {
    const duration = opts.open ? 0.45 : 0.07;
    const length = Math.round(duration * this.sampleRate);
    const noise = new Oscillator({
      type: 'noise', sampleRate: this.sampleRate, seed: opts.seed ?? 77,
    });
    const hp = new BiquadFilter({
      type: 'highpass', frequency: 7800, sampleRate: this.sampleRate,
    });
    const out = new Float32Array(length);
    const decay = opts.open ? 9 : 55;
    for (let i = 0; i < length; i++) {
      const t = i / this.sampleRate;
      out[i] = hp.processSample(noise.next()) * Math.exp(-t * decay) * 0.8;
    }
    return out;
  }
  clap(opts = {}) {
    const duration = 0.3;
    const length = Math.round(duration * this.sampleRate);
    const noise = new Oscillator({
      type: 'noise', sampleRate: this.sampleRate, seed: opts.seed ?? 123,
    });
    const bp = new BiquadFilter({
      type: 'bandpass', frequency: 1100, q: 1.4,
      sampleRate: this.sampleRate,
    });
    const out = new Float32Array(length);
    const bursts = [0, 0.012, 0.024, 0.04];
    for (let i = 0; i < length; i++) {
      const t = i / this.sampleRate;
      let amp = Math.exp(-Math.max(0, t - 0.04) * 16) * 0.7;
      for (const burst of bursts) {
        if (t >= burst) amp += Math.exp(-(t - burst) * 90) * 0.35;
      }
      out[i] = bp.processSample(noise.next()) * clamp(amp, 0, 1);
    }
    return out;
  }
  tom(freq = 120, opts = {}) {
    const duration = opts.duration ?? 0.32;
    const length = Math.round(duration * this.sampleRate);
    const out = new Float32Array(length);
    let phase = 0;
    for (let i = 0; i < length; i++) {
      const t = i / this.sampleRate;
      const f = freq * (0.72 + 0.28 * Math.exp(-t * 18));
      out[i] = Math.sin(2 * Math.PI * phase) * Math.exp(-t * 11);
      phase += f / this.sampleRate;
    }
    return out;
  }
}
export { LadderFilter };
