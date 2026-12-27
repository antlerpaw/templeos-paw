import { clamp, clamp01, dbToGain, midiToFreq } from "./util.mjs";
export const SCSP_VOICES = 32;
export const ENVELOPE_STAGE = Object.freeze({
  idle: "idle",
  attack: "attack",
  decay1: "decay1",
  decay2: "decay2",
  sustain: "sustain",
  release: "release",
});
export class Envelope {
  constructor() {
    this.stage = ENVELOPE_STAGE.idle;
    this.level = 0;
    this.attackRate = 0.01;
    this.decay1Rate = 0.001;
    this.decay2Rate = 0.0002;
    this.releaseRate = 0.002;
    this.sustainLevel = 0.7;
    this.decay1Level = 0.7;
  }
  configure(config) {
    if (config.attack !== undefined) this.attackRate = Math.max(0, config.attack);
    if (config.decay1 !== undefined) this.decay1Rate = Math.max(0, config.decay1);
    if (config.decay2 !== undefined) this.decay2Rate = Math.max(0, config.decay2);
    if (config.release !== undefined) this.releaseRate = Math.max(0, config.release);
    if (config.sustainLevel !== undefined) this.sustainLevel = clamp01(config.sustainLevel);
    if (config.decay1Level !== undefined) this.decay1Level = clamp01(config.decay1Level);
    return this;
  }
  setRatesFromRegisters(ar, d1r, d2r, rr, dl) {
    const rate = (value) => value === 0 ? 0 : Math.pow(2, value - 31) * 0.05;
    this.attackRate = ar >= 31 ? 1 : rate(ar);
    this.decay1Rate = rate(d1r);
    this.decay2Rate = rate(d2r);
    this.releaseRate = rate(rr);
    this.decay1Level = clamp01(1 - dl / 32);
    this.sustainLevel = this.decay1Level;
  }
  keyOn() {
    this.stage = ENVELOPE_STAGE.attack;
  }
  keyOff() {
    if (this.stage !== ENVELOPE_STAGE.idle) this.stage = ENVELOPE_STAGE.release;
  }
  forceIdle() {
    this.stage = ENVELOPE_STAGE.idle;
    this.level = 0;
  }
  tick() {
    switch (this.stage) {
      case ENVELOPE_STAGE.attack:
        this.level += this.attackRate * (1.05 - this.level);
        if (this.level >= 1) {
          this.level = 1;
          this.stage = ENVELOPE_STAGE.decay1;
        }
        break;
      case ENVELOPE_STAGE.decay1:
        this.level -= this.decay1Rate * Math.max(0.01, this.level);
        if (this.level <= this.decay1Level) {
          this.level = this.decay1Level;
          this.stage = this.decay2Rate > 0 ? ENVELOPE_STAGE.decay2 : ENVELOPE_STAGE.sustain;
        }
        break;
      case ENVELOPE_STAGE.decay2:
        this.level -= this.decay2Rate * Math.max(0.01, this.level);
        if (this.level <= this.sustainLevel * 0.5) {
          this.stage = ENVELOPE_STAGE.sustain;
        }
        break;
      case ENVELOPE_STAGE.sustain:
        break;
      case ENVELOPE_STAGE.release:
        this.level -= this.releaseRate * Math.max(0.02, this.level);
        if (this.level <= 0.0005) {
          this.level = 0;
          this.stage = ENVELOPE_STAGE.idle;
        }
        break;
      default:
        this.level = 0;
        break;
    }
    return this.level;
  }
  isActive() {
    return this.stage !== ENVELOPE_STAGE.idle;
  }
  serialize() {
    return { ...this };
  }
  deserialize(state) {
    Object.assign(this, state);
  }
}
export class ScspVoice {
  constructor(index, sampleRam) {
    this.index = index;
    this.sampleRam = sampleRam;
    this.active = false;
    this.keyOnState = false;
    this.sampleAddress = 0;
    this.loopStart = 0;
    this.loopEnd = 0;
    this.loopMode = 0;
    this.format = "pcm16";
    this.phase = 0;
    this.direction = 1;
    this.frequency = 440;
    this.octave = 0;
    this.fns = 0;
    this.totalLevel = 0.8;
    this.pan = 0;
    this.directLevel = 1;
    this.effectSend = 0;
    this.envelope = new Envelope();
    this.lfoRate = 0;
    this.lfoDepthAm = 0;
    this.lfoDepthPm = 0;
    this.lfoPhase = 0;
    this.lfoWaveform = "sine";
    this.filterCutoff = 1;
    this.filterResonance = 0;
    this.filterState = 0;
    this.filterState2 = 0;
    this.fmModulator = -1;
    this.fmDepth = 0;
    this.noise = false;
    this.noiseState = 0x12345678 ^ (index * 0x9e3779b9);
    this.lastOutput = 0;
    this.midiNote = 69;
  }
  setFrequencyHz(freq) {
    this.frequency = clamp(freq, 1, 96000);
    return this.frequency;
  }
  setMidiNote(note, detuneCents = 0) {
    this.midiNote = note;
    return this.setFrequencyHz(midiToFreq(note) * Math.pow(2, detuneCents / 1200));
  }
  setOctaveFns(octave, fns) {
    this.octave = clamp(octave, -8, 7);
    this.fns = clamp(fns, 0, 1023);
    const base = 440 * Math.pow(2, this.octave);
    this.frequency = base * (1 + this.fns / 1024);
    return this.frequency;
  }
  configure(config) {
    if (config.sampleAddress !== undefined) this.sampleAddress = config.sampleAddress >>> 0;
    if (config.loopStart !== undefined) this.loopStart = config.loopStart;
    if (config.loopEnd !== undefined) this.loopEnd = config.loopEnd;
    if (config.loopMode !== undefined) this.loopMode = config.loopMode & 3;
    if (config.format !== undefined) this.format = config.format;
    if (config.frequency !== undefined) this.setFrequencyHz(config.frequency);
    if (config.midiNote !== undefined) this.setMidiNote(config.midiNote);
    if (config.totalLevel !== undefined) this.totalLevel = clamp01(config.totalLevel);
    if (config.pan !== undefined) this.pan = clamp(config.pan, -1, 1);
    if (config.directLevel !== undefined) this.directLevel = clamp01(config.directLevel);
    if (config.effectSend !== undefined) this.effectSend = clamp01(config.effectSend);
    if (config.fmModulator !== undefined) this.fmModulator = config.fmModulator;
    if (config.fmDepth !== undefined) this.fmDepth = config.fmDepth;
    if (config.noise !== undefined) this.noise = Boolean(config.noise);
    if (config.filterCutoff !== undefined) this.filterCutoff = clamp01(config.filterCutoff);
    if (config.filterResonance !== undefined) this.filterResonance = clamp01(config.filterResonance);
    if (config.lfoRate !== undefined) this.lfoRate = Math.max(0, config.lfoRate);
    if (config.lfoDepthAm !== undefined) this.lfoDepthAm = clamp01(config.lfoDepthAm);
    if (config.lfoDepthPm !== undefined) this.lfoDepthPm = Math.max(0, config.lfoDepthPm);
    if (config.envelope) this.envelope.configure(config.envelope);
    return this;
  }
  keyOn() {
    this.active = true;
    this.keyOnState = true;
    this.phase = 0;
    this.direction = 1;
    this.filterState = 0;
    this.filterState2 = 0;
    this.envelope.keyOn();
  }
  keyOff() {
    this.keyOnState = false;
    this.envelope.keyOff();
  }
  stop() {
    this.active = false;
    this.keyOnState = false;
    this.envelope.forceIdle();
    this.lastOutput = 0;
  }
  sampleLength() {
    if (this.loopEnd > this.loopStart) return this.loopEnd;
    return this.format === "pcm8" ? 65536 : 32768;
  }
  readSample(position) {
    const length = this.sampleLength();
    let pos = position;
    if (pos < 0) pos = 0;
    if (pos >= length) pos = length - 1;
    const index = Math.floor(pos);
    const frac = pos - index;
    const current = this.readRawSample(index);
    const next = this.readRawSample(Math.min(length - 1, index + 1));
    return current + (next - current) * frac;
  }
  readRawSample(index) {
    if (this.format === "pcm8") {
      const address = (this.sampleAddress + index) & (this.sampleRam.length - 1);
      const value = this.sampleRam[address];
      return ((value << 24) >> 24) / 128;
    }
    const address = (this.sampleAddress + index * 2) & (this.sampleRam.length - 2);
    const value = (this.sampleRam[address] << 8) | this.sampleRam[address + 1];
    return ((value << 16) >> 16) / 32768;
  }
  nextNoise() {
    let x = this.noiseState >>> 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.noiseState = x >>> 0;
    return ((x >>> 8) / 0xffffff) * 2 - 1;
  }
  lfoValue(sampleRate) {
    if (this.lfoRate <= 0) return 0;
    this.lfoPhase += this.lfoRate / sampleRate;
    if (this.lfoPhase >= 1) this.lfoPhase -= Math.floor(this.lfoPhase);
    if (this.lfoWaveform === "triangle") return Math.abs(this.lfoPhase * 4 - 2) - 1;
    if (this.lfoWaveform === "square") return this.lfoPhase < 0.5 ? 1 : -1;
    if (this.lfoWaveform === "saw") return this.lfoPhase * 2 - 1;
    return Math.sin(this.lfoPhase * Math.PI * 2);
  }
  advancePhase(sampleRate, modulation = 0) {
    const lfo = this.lfoValue(sampleRate);
    const pitchFactor = 1 + lfo * this.lfoDepthPm;
    const baseRate = this.format === "pcm8" ? 44100 : 44100;
    const step = (this.frequency / 440) * (baseRate / sampleRate) * pitchFactor;
    this.phase += this.direction * step * (1 + modulation * this.fmDepth);
    const length = this.sampleLength();
    if (this.loopMode === 0) {
      if (this.phase >= length) {
        this.stop();
        return false;
      }
    } else if (this.loopMode === 1) {
      if (this.phase >= this.loopEnd && this.loopEnd > this.loopStart) {
        this.phase = this.loopStart + (this.phase - this.loopEnd);
      }
    } else if (this.loopMode === 2) {
      if (this.phase >= this.loopEnd && this.direction > 0) {
        this.direction = -1;
        this.phase = this.loopEnd - (this.phase - this.loopEnd);
      } else if (this.phase <= this.loopStart && this.direction < 0) {
        this.direction = 1;
        this.phase = this.loopStart + (this.loopStart - this.phase);
      }
    } else if (this.loopMode === 3) {
      if (this.phase < this.loopStart) this.phase = this.loopEnd - (this.loopStart - this.phase);
      if (this.phase >= length) this.stop();
    }
    return this.active;
  }
  renderSample(sampleRate, modulation = 0) {
    if (!this.active && !this.envelope.isActive()) {
      this.lastOutput = 0;
      return 0;
    }
    const envelopeLevel = this.envelope.tick();
    if (!this.envelope.isActive() && !this.keyOnState) {
      this.active = false;
      this.lastOutput = 0;
      return 0;
    }
    let raw;
    if (this.noise) raw = this.nextNoise();
    else if (this.format === "fm-sine") raw = Math.sin(this.phase * Math.PI * 2 / 256 + modulation * this.fmDepth * 6);
    else raw = this.readSample(this.phase + modulation * this.fmDepth * 32);
    const lfo = this.lfoRate > 0 ? Math.sin(this.lfoPhase * Math.PI * 2) : 0;
    const am = 1 - this.lfoDepthAm * 0.5 + lfo * this.lfoDepthAm * 0.5;
    let filtered = raw;
    if (this.filterCutoff < 1) {
      const coefficient = clamp(this.filterCutoff * this.filterCutoff, 0.001, 1);
      this.filterState += coefficient * (raw - this.filterState + this.filterResonance * (this.filterState - this.filterState2));
      this.filterState2 += coefficient * (this.filterState - this.filterState2);
      filtered = this.filterState2;
    }
    const output = filtered * envelopeLevel * this.totalLevel * am;
    this.lastOutput = output;
    this.advancePhase(sampleRate, modulation);
    return output;
  }
  serialize() {
    return {
      active: this.active,
      keyOnState: this.keyOnState,
      sampleAddress: this.sampleAddress,
      loopStart: this.loopStart,
      loopEnd: this.loopEnd,
      loopMode: this.loopMode,
      format: this.format,
      phase: this.phase,
      direction: this.direction,
      frequency: this.frequency,
      octave: this.octave,
      fns: this.fns,
      totalLevel: this.totalLevel,
      pan: this.pan,
      directLevel: this.directLevel,
      effectSend: this.effectSend,
      envelope: this.envelope.serialize(),
      lfoRate: this.lfoRate,
      lfoDepthAm: this.lfoDepthAm,
      lfoDepthPm: this.lfoDepthPm,
      lfoPhase: this.lfoPhase,
      lfoWaveform: this.lfoWaveform,
      filterCutoff: this.filterCutoff,
      filterResonance: this.filterResonance,
      filterState: this.filterState,
      filterState2: this.filterState2,
      fmModulator: this.fmModulator,
      fmDepth: this.fmDepth,
      noise: this.noise,
      noiseState: this.noiseState,
      midiNote: this.midiNote,
    };
  }
  deserialize(state) {
    const envelope = state.envelope;
    Object.assign(this, state);
    this.envelope = new Envelope();
    this.envelope.deserialize(envelope);
    this.lastOutput = 0;
  }
}
export class DelayEffect {
  constructor(sampleRate, delaySeconds, feedback, mix) {
    this.sampleRate = sampleRate;
    this.buffer = new Float32Array(Math.max(1, Math.floor(sampleRate * delaySeconds)));
    this.index = 0;
    this.feedback = clamp(feedback, 0, 0.95);
    this.mix = clamp01(mix);
  }
  process(input) {
    const delayed = this.buffer[this.index];
    this.buffer[this.index] = input + delayed * this.feedback;
    this.index = (this.index + 1) % this.buffer.length;
    return input * (1 - this.mix) + delayed * this.mix;
  }
  clear() {
    this.buffer.fill(0);
    this.index = 0;
  }
}
export class ReverbEffect {
  constructor(sampleRate = 44100) {
    this.combs = [
      new DelayEffect(sampleRate, 0.0297, 0.84, 0.5),
      new DelayEffect(sampleRate, 0.0311, 0.82, 0.5),
      new DelayEffect(sampleRate, 0.0371, 0.8, 0.5),
      new DelayEffect(sampleRate, 0.0411, 0.78, 0.5),
    ];
    this.allpass1 = new DelayEffect(sampleRate, 0.005, 0.5, 0.5);
    this.allpass2 = new DelayEffect(sampleRate, 0.0017, 0.5, 0.5);
    this.mix = 0.25;
  }
  process(input) {
    let sum = 0;
    for (const comb of this.combs) sum += comb.process(input);
    sum /= this.combs.length;
    sum = this.allpass1.process(sum);
    sum = this.allpass2.process(sum);
    return input * (1 - this.mix) + sum * this.mix;
  }
  clear() {
    for (const comb of this.combs) comb.clear();
    this.allpass1.clear();
    this.allpass2.clear();
  }
}
export class SCSP {
  constructor(options = {}) {
    this.sampleRam = options.sampleRam ?? new Uint8Array(512 * 1024);
    this.sampleRate = options.sampleRate ?? 44100;
    this.voices = [];
    for (let i = 0; i < SCSP_VOICES; i++) this.voices.push(new ScspVoice(i, this.sampleRam));
    this.masterVolume = 0.9;
    this.muted = false;
    this.registers = new Uint16Array(0x400);
    this.timers = [
      { counter: 0, prescaler: 256, enabled: false, onOverflow: null },
      { counter: 0, prescaler: 256, enabled: false, onOverflow: null },
      { counter: 0, prescaler: 256, enabled: false, onOverflow: null },
    ];
    this.reverb = new ReverbEffect(this.sampleRate);
    this.chorus = new DelayEffect(this.sampleRate, 0.023, 0.35, 0.18);
    this.reverbSend = 0;
    this.chorusSend = 0;
    this.cdInputLevel = 0.8;
    this.cdInputPan = 0;
    this.samplesRendered = 0;
    this.peakLevel = 0;
    this.onTimerOverflow = null;
  }
  voice(index) {
    if (index < 0 || index >= SCSP_VOICES) throw new RangeError(`scsp voice ${index}`);
    return this.voices[index];
  }
  loadSample(address, samples, format = "pcm16") {
    if (format === "pcm8") {
      for (let i = 0; i < samples.length; i++) {
        const value = clamp(Math.round(samples[i] * 127), -128, 127);
        this.sampleRam[(address + i) & (this.sampleRam.length - 1)] = value & 0xff;
      }
      return samples.length;
    }
    for (let i = 0; i < samples.length; i++) {
      const value = clamp(Math.round(samples[i] * 32767), -32768, 32767);
      const off = (address + i * 2) & (this.sampleRam.length - 2);
      this.sampleRam[off] = (value >>> 8) & 0xff;
      this.sampleRam[off + 1] = value & 0xff;
    }
    return samples.length * 2;
  }
  generateWaveform(address, type, length, cycles = 1) {
    const samples = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const phase = (i / length) * cycles;
      const frac = phase - Math.floor(phase);
      if (type === "sine") samples[i] = Math.sin(phase * Math.PI * 2);
      else if (type === "square") samples[i] = frac < 0.5 ? 0.8 : -0.8;
      else if (type === "saw") samples[i] = frac * 2 - 1;
      else if (type === "triangle") samples[i] = Math.abs(frac * 4 - 2) - 1;
      else if (type === "pulse") samples[i] = frac < 0.25 ? 0.9 : -0.3;
      else throw new RangeError(`waveform ${type}`);
    }
    this.loadSample(address, samples, "pcm16");
    return samples;
  }
  keyOn(index, config = {}) {
    const voice = this.voice(index);
    voice.configure(config);
    voice.keyOn();
    return voice;
  }
  keyOff(index) {
    this.voice(index).keyOff();
  }
  allNotesOff() {
    for (const voice of this.voices) voice.keyOff();
  }
  allSoundOff() {
    for (const voice of this.voices) voice.stop();
    this.reverb.clear();
    this.chorus.clear();
  }
  activeVoiceCount() {
    return this.voices.filter((voice) => voice.active || voice.envelope.isActive()).length;
  }
  render(frames, cdInput = null) {
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    if (this.muted) {
      this.samplesRendered += frames;
      return { left, right, interleaved: new Float32Array(frames * 2) };
    }
    for (let i = 0; i < frames; i++) {
      let mixL = 0;
      let mixR = 0;
      let effectInput = 0;
      const outputs = new Float32Array(SCSP_VOICES);
      for (let v = 0; v < SCSP_VOICES; v++) {
        const voice = this.voices[v];
        let modulation = 0;
        if (voice.fmModulator >= 0 && voice.fmModulator < SCSP_VOICES) {
          modulation = this.voices[voice.fmModulator].lastOutput;
        }
        outputs[v] = voice.renderSample(this.sampleRate, modulation);
      }
      for (let v = 0; v < SCSP_VOICES; v++) {
        const voice = this.voices[v];
        const sample = outputs[v] * voice.directLevel;
        const panL = Math.cos((voice.pan + 1) * Math.PI / 4);
        const panR = Math.sin((voice.pan + 1) * Math.PI / 4);
        mixL += sample * panL;
        mixR += sample * panR;
        effectInput += outputs[v] * voice.effectSend;
      }
      if (cdInput) {
        const cdSample = cdInput[i] ?? 0;
        mixL += cdSample * this.cdInputLevel;
        mixR += cdSample * this.cdInputLevel;
      }
      if (this.reverbSend > 0) {
        const wet = this.reverb.process(effectInput);
        mixL += wet * this.reverbSend;
        mixR += wet * this.reverbSend;
      }
      if (this.chorusSend > 0) {
        const wet = this.chorus.process(effectInput);
        mixL += wet * this.chorusSend;
        mixR += wet * this.chorusSend;
      }
      mixL = Math.tanh(mixL * this.masterVolume);
      mixR = Math.tanh(mixR * this.masterVolume);
      left[i] = mixL;
      right[i] = mixR;
      this.peakLevel = Math.max(this.peakLevel, Math.abs(mixL), Math.abs(mixR));
      this.tickTimers(1);
    }
    const interleaved = new Float32Array(frames * 2);
    for (let i = 0; i < frames; i++) {
      interleaved[i * 2] = left[i];
      interleaved[i * 2 + 1] = right[i];
    }
    this.samplesRendered += frames;
    return { left, right, interleaved };
  }
  renderMono(frames) {
    const { left, right } = this.render(frames);
    const mono = new Float32Array(frames);
    for (let i = 0; i < frames; i++) mono[i] = (left[i] + right[i]) / 2;
    return mono;
  }
  tickTimers(samples) {
    for (let i = 0; i < this.timers.length; i++) {
      const timer = this.timers[i];
      if (!timer.enabled) continue;
      timer.counter += samples;
      while (timer.counter >= timer.prescaler) {
        timer.counter -= timer.prescaler;
        if (timer.onOverflow) timer.onOverflow(i);
        if (this.onTimerOverflow) this.onTimerOverflow(i);
      }
    }
  }
  readRegister(offset) {
    const index = (offset >>> 1) & 0x3ff;
    if (index < SCSP_VOICES * 16) {
      const voice = this.voices[index >> 4];
      const field = index & 15;
      if (field === 0) return (voice.keyOnState ? 0x8000 : 0) | (voice.loopMode << 5);
      if (field === 1) return voice.sampleAddress & 0xffff;
      if (field === 2) return voice.loopStart & 0xffff;
      if (field === 3) return voice.loopEnd & 0xffff;
      if (field === 4) return Math.round(voice.envelope.level * 0x3ff);
      if (field === 5) return Math.round(voice.totalLevel * 255);
      if (field === 6) return Math.round((voice.pan + 1) * 15) & 31;
      if (field === 7) return voice.fns | ((voice.octave & 15) << 11);
      return this.registers[index];
    }
    if (index === 0x200) return Math.round(this.masterVolume * 15);
    if (index === 0x201) return this.activeVoiceCount();
    return this.registers[index];
  }
  writeRegister(offset, value) {
    const index = (offset >>> 1) & 0x3ff;
    this.registers[index] = value & 0xffff;
    if (index < SCSP_VOICES * 16) {
      const voice = this.voices[index >> 4];
      const field = index & 15;
      if (field === 0) {
        voice.loopMode = (value >>> 5) & 3;
        voice.format = value & 0x0010 ? "pcm8" : "pcm16";
        voice.noise = Boolean(value & 0x0008);
        if (value & 0x8000) voice.keyOn();
        else if (value & 0x4000) voice.keyOff();
      } else if (field === 1) {
        voice.sampleAddress = (voice.sampleAddress & 0xffff0000) | (value & 0xffff);
      } else if (field === 2) {
        voice.loopStart = value & 0xffff;
      } else if (field === 3) {
        voice.loopEnd = value & 0xffff;
      } else if (field === 4) {
        voice.envelope.setRatesFromRegisters((value >>> 11) & 31, (value >>> 6) & 31, value & 31, voice.envelope.releaseRate * 31, 8);
      } else if (field === 5) {
        voice.totalLevel = clamp01(1 - (value & 0xff) / 255);
        voice.directLevel = clamp01(((value >>> 8) & 7) / 7 || 1);
      } else if (field === 6) {
        voice.pan = clamp(((value & 31) / 15) - 1, -1, 1);
        voice.effectSend = clamp01(((value >>> 8) & 7) / 7);
      } else if (field === 7) {
        const octave = ((value >>> 11) << 28) >> 28;
        voice.setOctaveFns(octave, value & 0x3ff);
      } else if (field === 8) {
        voice.fmModulator = (value & 31) === 31 ? -1 : value & 31;
        voice.fmDepth = ((value >>> 8) & 31) / 8;
      } else if (field === 9) {
        voice.filterCutoff = clamp01((value & 0xff) / 255);
        voice.filterResonance = clamp01(((value >>> 8) & 31) / 31);
      } else if (field === 10) {
        voice.lfoRate = (value & 0xff) / 8;
        voice.lfoDepthAm = clamp01(((value >>> 8) & 15) / 15);
        voice.lfoDepthPm = ((value >>> 12) & 15) / 32;
      }
      return;
    }
    if (index === 0x200) this.masterVolume = clamp01((value & 15) / 15);
    if (index === 0x202) this.reverbSend = clamp01((value & 15) / 15);
    if (index === 0x203) this.chorusSend = clamp01((value & 15) / 15);
    if (index >= 0x210 && index < 0x213) {
      const timer = this.timers[index - 0x210];
      timer.prescaler = Math.max(1, value & 0x1ff);
      timer.enabled = Boolean(value & 0x8000);
    }
  }
  setMasterVolumeDb(db) {
    this.masterVolume = clamp01(dbToGain(db));
    return this.masterVolume;
  }
  serialize() {
    return {
      sampleRate: this.sampleRate,
      masterVolume: this.masterVolume,
      muted: this.muted,
      registers: [...this.registers],
      voices: this.voices.map((voice) => voice.serialize()),
      timers: this.timers.map((timer) => ({ counter: timer.counter, prescaler: timer.prescaler, enabled: timer.enabled })),
      reverbSend: this.reverbSend,
      chorusSend: this.chorusSend,
      cdInputLevel: this.cdInputLevel,
      samplesRendered: this.samplesRendered,
      peakLevel: this.peakLevel,
    };
  }
  deserialize(state) {
    this.sampleRate = state.sampleRate ?? this.sampleRate;
    this.masterVolume = state.masterVolume ?? 0.9;
    this.muted = Boolean(state.muted);
    this.registers.set(state.registers ?? []);
    state.voices.forEach((voiceState, i) => this.voices[i].deserialize(voiceState));
    this.timers = state.timers.map((timer) => ({ ...timer, onOverflow: null }));
    this.reverbSend = state.reverbSend ?? 0;
    this.chorusSend = state.chorusSend ?? 0;
    this.cdInputLevel = state.cdInputLevel ?? 0.8;
    this.samplesRendered = state.samplesRendered ?? 0;
    this.peakLevel = state.peakLevel ?? 0;
    this.reverb.clear();
    this.chorus.clear();
  }
}
