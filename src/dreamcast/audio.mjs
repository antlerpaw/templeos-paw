import { clamp, encodeSparseBytes, decodeSparseBytes } from "./memory.mjs";
export const AICA_VOICES = 64;
export const AICA_SAMPLE_RATE = 44100;
export const FMT_PCM16 = 0;
export const FMT_PCM8 = 1;
export const FMT_ADPCM = 2;
export const ENV_ATTACK = 0;
export const ENV_DECAY1 = 1;
export const ENV_DECAY2 = 2;
export const ENV_SUSTAIN = 3;
export const ENV_RELEASE = 4;
export const ENV_OFF = 5;
export const ADPCM_STEP_TABLE = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31,
  34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143,
  157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658,
  724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024,
];
export const ADPCM_INDEX_TABLE = [-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8];
export class ADPCMDecoder {
  constructor() {
    this.predictor = 0;
    this.stepIndex = 0;
    this.step = ADPCM_STEP_TABLE[0];
  }
  reset() {
    this.predictor = 0;
    this.stepIndex = 0;
    this.step = ADPCM_STEP_TABLE[0];
  }
  decodeNibble(nibble) {
    const code = nibble & 0xf;
    const sign = code & 8;
    const magnitude = code & 7;
    let delta = this.step >> 3;
    if (magnitude & 4) delta += this.step;
    if (magnitude & 2) delta += this.step >> 1;
    if (magnitude & 1) delta += this.step >> 2;
    if (sign) this.predictor -= delta;
    else this.predictor += delta;
    this.predictor = clamp(this.predictor, -32768, 32767);
    this.stepIndex = clamp(this.stepIndex + ADPCM_INDEX_TABLE[code], 0, ADPCM_STEP_TABLE.length - 1);
    this.step = ADPCM_STEP_TABLE[this.stepIndex];
    return this.predictor;
  }
  decode(data) {
    const out = new Int16Array(data.length * 2);
    for (let i = 0; i < data.length; i++) {
      out[i * 2] = this.decodeNibble(data[i] & 0xf);
      out[i * 2 + 1] = this.decodeNibble((data[i] >> 4) & 0xf);
    }
    return out;
  }
}
export class ADPCMEncoder {
  constructor() {
    this.predictor = 0;
    this.stepIndex = 0;
    this.step = ADPCM_STEP_TABLE[0];
  }
  reset() {
    this.predictor = 0;
    this.stepIndex = 0;
    this.step = ADPCM_STEP_TABLE[0];
  }
  encodeSample(sample) {
    let diff = sample - this.predictor;
    let code = 0;
    if (diff < 0) {
      code = 8;
      diff = -diff;
    }
    let delta = this.step >> 3;
    if (diff >= this.step) {
      code |= 4;
      diff -= this.step;
      delta += this.step;
    }
    if (diff >= (this.step >> 1)) {
      code |= 2;
      diff -= this.step >> 1;
      delta += this.step >> 1;
    }
    if (diff >= (this.step >> 2)) {
      code |= 1;
      delta += this.step >> 2;
    }
    if (code & 8) this.predictor -= delta;
    else this.predictor += delta;
    this.predictor = clamp(this.predictor, -32768, 32767);
    this.stepIndex = clamp(this.stepIndex + ADPCM_INDEX_TABLE[code], 0, ADPCM_STEP_TABLE.length - 1);
    this.step = ADPCM_STEP_TABLE[this.stepIndex];
    return code;
  }
  encode(samples) {
    const out = new Uint8Array(Math.ceil(samples.length / 2));
    for (let i = 0; i < samples.length; i += 2) {
      const lo = this.encodeSample(samples[i]);
      const hi = i + 1 < samples.length ? this.encodeSample(samples[i + 1]) : 0;
      out[i / 2] = lo | (hi << 4);
    }
    return out;
  }
}
export function noteToFrequency(note) {
  return 440 * Math.pow(2, (note - 69) / 12);
}
export function frequencyToPitch(frequency, baseRate = AICA_SAMPLE_RATE) {
  return Math.round(0x2000 * Math.log2(frequency / baseRate) + 0x2000);
}
export class Envelope {
  constructor() {
    this.state = ENV_OFF;
    this.level = 0;
    this.attackRate = 31;
    this.decay1Rate = 10;
    this.decay2Rate = 5;
    this.releaseRate = 12;
    this.sustainLevel = 0.7;
    this.decayLevel = 0.8;
    this.keyOnFlag = false;
  }
  keyOn() {
    this.state = ENV_ATTACK;
    this.keyOnFlag = true;
  }
  keyOff() {
    if (this.state !== ENV_OFF) this.state = ENV_RELEASE;
    this.keyOnFlag = false;
  }
  rateToStep(rate) {
    if (rate <= 0) return 0;
    return Math.pow(2, (rate - 31) / 4) * 0.02;
  }
  tick() {
    if (this.state === ENV_ATTACK) {
      this.level += this.rateToStep(this.attackRate) + 0.001;
      if (this.level >= 1) {
        this.level = 1;
        this.state = ENV_DECAY1;
      }
    } else if (this.state === ENV_DECAY1) {
      this.level -= this.rateToStep(this.decay1Rate);
      if (this.level <= this.decayLevel) {
        this.level = this.decayLevel;
        this.state = ENV_DECAY2;
      }
    } else if (this.state === ENV_DECAY2) {
      this.level -= this.rateToStep(this.decay2Rate) * 0.5;
      if (this.level <= this.sustainLevel) {
        this.level = this.sustainLevel;
        this.state = ENV_SUSTAIN;
      }
    } else if (this.state === ENV_SUSTAIN) {
      this.level = this.sustainLevel;
    } else if (this.state === ENV_RELEASE) {
      this.level -= this.rateToStep(this.releaseRate);
      if (this.level <= 0) {
        this.level = 0;
        this.state = ENV_OFF;
      }
    } else {
      this.level = 0;
    }
    return this.level;
  }
  snapshot() {
    return {
      state: this.state,
      level: this.level,
      attackRate: this.attackRate,
      decay1Rate: this.decay1Rate,
      decay2Rate: this.decay2Rate,
      releaseRate: this.releaseRate,
      sustainLevel: this.sustainLevel,
      decayLevel: this.decayLevel,
      keyOnFlag: this.keyOnFlag,
    };
  }
  restore(state) {
    if (!state) return;
    Object.assign(this, state);
  }
}
export class Voice {
  constructor(index, audioRam) {
    this.index = index;
    this.audioRam = audioRam;
    this.active = false;
    this.format = FMT_PCM16;
    this.startAddress = 0;
    this.loopStart = 0;
    this.loopEnd = 0;
    this.loopEnabled = false;
    this.position = 0;
    this.pitch = 1;
    this.octave = 0;
    this.fns = 0;
    this.volume = 1;
    this.pan = 0;
    this.envelope = new Envelope();
    this.decoder = new ADPCMDecoder();
    this.filterState = 0;
    this.filterCutoff = 1;
    this.lfoPhase = 0;
    this.lfoRate = 0;
    this.lfoDepth = 0;
    this.directLevel = 1;
    this.sendLevel = 0;
    this.sampleData = null;
    this.decodedCache = null;
  }
  setSampleData(data, format = FMT_PCM16) {
    this.sampleData = data;
    this.format = format;
    this.decodedCache = null;
    this.loopEnd = this.sampleLength();
  }
  sampleLength() {
    if (this.sampleData) {
      if (this.format === FMT_ADPCM) return this.sampleData.length * 2;
      if (this.format === FMT_PCM16) return Math.floor(this.sampleData.length / 2);
      return this.sampleData.length;
    }
    if (this.loopEnd > 0) return this.loopEnd;
    return 0;
  }
  ensureDecoded() {
    if (this.format !== FMT_ADPCM) return null;
    if (this.decodedCache) return this.decodedCache;
    const decoder = new ADPCMDecoder();
    const source = this.sampleData || this.audioRam.data.subarray(this.startAddress, this.startAddress + 65536);
    this.decodedCache = decoder.decode(source);
    return this.decodedCache;
  }
  readSampleAt(position) {
    const index = Math.floor(position);
    if (this.format === FMT_ADPCM) {
      const decoded = this.ensureDecoded();
      if (!decoded || index < 0 || index >= decoded.length) return 0;
      return decoded[index] / 32768;
    }
    if (this.sampleData) {
      if (this.format === FMT_PCM16) {
        const offset = index * 2;
        if (offset + 1 >= this.sampleData.length) return 0;
        const value = this.sampleData[offset] | (this.sampleData[offset + 1] << 8);
        return ((value << 16) >> 16) / 32768;
      }
      if (index < 0 || index >= this.sampleData.length) return 0;
      return (this.sampleData[index] - 128) / 128;
    }
    const ram = this.audioRam.data;
    if (this.format === FMT_PCM16) {
      const offset = this.startAddress + index * 2;
      if (offset + 1 >= ram.length) return 0;
      const value = ram[offset] | (ram[offset + 1] << 8);
      return ((value << 16) >> 16) / 32768;
    }
    const offset = this.startAddress + index;
    if (offset >= ram.length) return 0;
    return (ram[offset] - 128) / 128;
  }
  keyOn() {
    this.active = true;
    this.position = 0;
    this.decoder.reset();
    this.envelope.keyOn();
    this.filterState = 0;
  }
  keyOff() {
    this.envelope.keyOff();
  }
  stop() {
    this.active = false;
    this.envelope.state = ENV_OFF;
    this.envelope.level = 0;
  }
  setPitchFromOctaveFns() {
    this.pitch = Math.pow(2, this.octave + this.fns / 1024);
    return this.pitch;
  }
  setFrequency(frequency, baseFrequency = 44100) {
    this.pitch = frequency / baseFrequency;
    return this.pitch;
  }
  renderSample() {
    if (!this.active) return [0, 0];
    const level = this.envelope.tick();
    if (this.envelope.state === ENV_OFF && level === 0) {
      this.active = false;
      return [0, 0];
    }
    const length = this.sampleLength();
    if (length > 0 && this.position >= length) {
      if (this.loopEnabled && this.loopEnd > this.loopStart) {
        this.position = this.loopStart + (this.position - this.loopEnd);
      } else if (!this.loopEnabled) {
        this.stop();
        return [0, 0];
      }
    }
    const index = Math.floor(this.position);
    const fraction = this.position - index;
    const current = this.readSampleAt(index);
    const next = this.readSampleAt(index + 1);
    let sample = current + (next - current) * fraction;
    this.filterState += this.filterCutoff * (sample - this.filterState);
    sample = this.filterState;
    let pitchMod = 1;
    if (this.lfoRate > 0 && this.lfoDepth > 0) {
      this.lfoPhase += this.lfoRate / AICA_SAMPLE_RATE;
      pitchMod = 1 + Math.sin(this.lfoPhase * Math.PI * 2) * this.lfoDepth;
    }
    this.position += this.pitch * pitchMod;
    if (this.loopEnabled && this.loopEnd > this.loopStart && this.position >= this.loopEnd) {
      this.position = this.loopStart + (this.position - this.loopEnd) % (this.loopEnd - this.loopStart);
    }
    const amplitude = sample * level * this.volume * this.directLevel;
    const leftGain = Math.cos((this.pan + 1) * Math.PI / 4);
    const rightGain = Math.sin((this.pan + 1) * Math.PI / 4);
    return [amplitude * leftGain, amplitude * rightGain];
  }
  snapshot() {
    return {
      index: this.index,
      active: this.active,
      format: this.format,
      startAddress: this.startAddress,
      loopStart: this.loopStart,
      loopEnd: this.loopEnd,
      loopEnabled: this.loopEnabled,
      position: this.position,
      pitch: this.pitch,
      volume: this.volume,
      pan: this.pan,
      envelope: this.envelope.snapshot(),
      sampleData: this.sampleData ? encodeSparseBytes(this.sampleData) : null,
    };
  }
  restore(state) {
    if (!state) return;
    this.active = state.active;
    this.format = state.format;
    this.startAddress = state.startAddress;
    this.loopStart = state.loopStart;
    this.loopEnd = state.loopEnd;
    this.loopEnabled = state.loopEnabled;
    this.position = state.position;
    this.pitch = state.pitch;
    this.volume = state.volume;
    this.pan = state.pan;
    this.envelope.restore(state.envelope);
    this.sampleData = state.sampleData ? decodeSparseBytes(state.sampleData) : null;
    this.decodedCache = null;
  }
}
export class Reverb {
  constructor(sampleRate = AICA_SAMPLE_RATE) {
    this.sampleRate = sampleRate;
    this.combDelays = [1557, 1617, 1491, 1422, 1277, 1356, 1188, 1116];
    this.combs = this.combDelays.map((d) => ({ buffer: new Float32Array(d), index: 0, filter: 0 }));
    this.allpassDelays = [556, 441, 341, 225];
    this.allpasses = this.allpassDelays.map((d) => ({ buffer: new Float32Array(d), index: 0 }));
    this.feedback = 0.84;
    this.damping = 0.2;
    this.wet = 0.3;
    this.dry = 1;
  }
  process(input) {
    let combSum = 0;
    for (const comb of this.combs) {
      const output = comb.buffer[comb.index];
      comb.filter = output * (1 - this.damping) + comb.filter * this.damping;
      comb.buffer[comb.index] = input + comb.filter * this.feedback;
      comb.index = (comb.index + 1) % comb.buffer.length;
      combSum += output;
    }
    let signal = combSum / this.combs.length;
    for (const ap of this.allpasses) {
      const buffered = ap.buffer[ap.index];
      const output = -signal + buffered;
      ap.buffer[ap.index] = signal + buffered * 0.5;
      ap.index = (ap.index + 1) % ap.buffer.length;
      signal = output;
    }
    return input * this.dry + signal * this.wet;
  }
  clear() {
    for (const comb of this.combs) comb.buffer.fill(0);
    for (const ap of this.allpasses) ap.buffer.fill(0);
  }
}
export class AICA {
  constructor(audioRam, options = {}) {
    this.audioRam = audioRam;
    this.sampleRate = options.sampleRate || AICA_SAMPLE_RATE;
    this.voices = [];
    for (let i = 0; i < AICA_VOICES; i++) {
      this.voices.push(new Voice(i, audioRam));
    }
    this.masterVolume = 1;
    this.reverb = new Reverb(this.sampleRate);
    this.reverbEnabled = false;
    this.registers = new Uint32Array(0x2000);
    this.timers = [
      { counter: 0, period: 256, enabled: false, prescale: 1 },
      { counter: 0, period: 256, enabled: false, prescale: 1 },
      { counter: 0, period: 256, enabled: false, prescale: 1 },
    ];
    this.interruptPending = 0;
    this.samplesRendered = 0;
    this.armCpuRunning = true;
    this.rtcSeconds = 0;
  }
  getVoice(index) {
    return this.voices[index & 63];
  }
  keyOn(index) {
    this.getVoice(index).keyOn();
  }
  keyOff(index) {
    this.getVoice(index).keyOff();
  }
  stopAll() {
    for (const voice of this.voices) voice.stop();
  }
  activeVoiceCount() {
    let count = 0;
    for (const voice of this.voices) if (voice.active) count++;
    return count;
  }
  playTone(index, frequency, durationSamples, options = {}) {
    const voice = this.getVoice(index);
    const data = new Uint8Array(durationSamples * 2);
    for (let i = 0; i < durationSamples; i++) {
      const sample = Math.sin(2 * Math.PI * frequency * i / this.sampleRate) * 0.8;
      const value = Math.round(sample * 32767);
      data[i * 2] = value & 0xff;
      data[i * 2 + 1] = (value >> 8) & 0xff;
    }
    voice.setSampleData(data, FMT_PCM16);
    voice.volume = options.volume !== undefined ? options.volume : 1;
    voice.pan = options.pan || 0;
    voice.loopEnabled = options.loop === true;
    voice.loopStart = 0;
    voice.loopEnd = durationSamples;
    voice.envelope.attackRate = 31;
    voice.envelope.sustainLevel = 0.9;
    voice.envelope.decayLevel = 0.95;
    voice.keyOn();
    return voice;
  }
  playNote(index, note, durationSamples, options = {}) {
    return this.playTone(index, noteToFrequency(note), durationSamples, options);
  }
  loadSample(index, data, format = FMT_PCM16, options = {}) {
    const voice = this.getVoice(index);
    voice.setSampleData(data, format);
    voice.loopEnabled = options.loop === true;
    voice.loopStart = options.loopStart || 0;
    voice.loopEnd = options.loopEnd || voice.sampleLength();
    voice.pitch = options.pitch || 1;
    voice.volume = options.volume !== undefined ? options.volume : 1;
    voice.pan = options.pan || 0;
    return voice;
  }
  render(frames) {
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
      let sumL = 0;
      let sumR = 0;
      let send = 0;
      for (const voice of this.voices) {
        if (!voice.active) continue;
        const pair = voice.renderSample();
        sumL += pair[0];
        sumR += pair[1];
        send += (pair[0] + pair[1]) * 0.5 * voice.sendLevel;
      }
      if (this.reverbEnabled) {
        const wet = this.reverb.process(send);
        sumL += wet;
        sumR += wet;
      }
      left[i] = clamp(sumL * this.masterVolume, -1, 1);
      right[i] = clamp(sumR * this.masterVolume, -1, 1);
      this.tickTimers();
    }
    this.samplesRendered += frames;
    return { left, right };
  }
  renderInt16(frames) {
    const rendered = this.render(frames);
    const out = new Int16Array(frames * 2);
    for (let i = 0; i < frames; i++) {
      out[i * 2] = Math.round(rendered.left[i] * 32767);
      out[i * 2 + 1] = Math.round(rendered.right[i] * 32767);
    }
    return out;
  }
  tickTimers() {
    for (let i = 0; i < this.timers.length; i++) {
      const timer = this.timers[i];
      if (!timer.enabled) continue;
      timer.counter++;
      if (timer.counter >= timer.period * timer.prescale) {
        timer.counter = 0;
        this.interruptPending |= 1 << i;
      }
    }
  }
  writeRegister(offset, value) {
    const index = (offset >> 2) & 0x1fff;
    this.registers[index] = value >>> 0;
    if (offset < 0x2000) {
      const voiceIndex = Math.floor(offset / 0x80);
      const reg = offset % 0x80;
      if (voiceIndex < AICA_VOICES) this.writeVoiceRegister(voiceIndex, reg, value);
      return;
    }
    if (offset === 0x2800) this.masterVolume = clamp((value & 0xff) / 255, 0, 1);
    if (offset === 0x2890) this.interruptPending &= ~(value >>> 0);
    if (offset >= 0x2898 && offset < 0x28a4) {
      const timerIndex = Math.floor((offset - 0x2898) / 4);
      const timer = this.timers[timerIndex];
      if (timer) {
        timer.period = value & 0xff;
        timer.enabled = (value & 0x100) !== 0;
      }
    }
  }
  writeVoiceRegister(voiceIndex, reg, value) {
    const voice = this.getVoice(voiceIndex);
    if (reg === 0x00) {
      const keyOn = (value & 0x4000) !== 0;
      const keyOff = (value & 0x8000) !== 0;
      voice.format = (value >> 7) & 3;
      voice.loopEnabled = (value & 0x200) !== 0;
      voice.startAddress = ((value & 0x7f) << 16) | (voice.startAddress & 0xffff);
      if (keyOn) voice.keyOn();
      if (keyOff) voice.keyOff();
    }
    if (reg === 0x04) {
      voice.startAddress = (voice.startAddress & 0x7f0000) | (value & 0xffff);
    }
    if (reg === 0x08) voice.loopStart = value & 0xffff;
    if (reg === 0x0c) voice.loopEnd = value & 0xffff;
    if (reg === 0x10) {
      voice.envelope.attackRate = (value >> 11) & 31;
      voice.envelope.decay1Rate = (value >> 6) & 31;
      voice.envelope.sustainLevel = ((value >> 1) & 31) / 31;
    }
    if (reg === 0x14) {
      voice.envelope.decay2Rate = (value >> 11) & 31;
      voice.envelope.releaseRate = (value >> 6) & 31;
      voice.envelope.decayLevel = ((value >> 1) & 31) / 31;
    }
    if (reg === 0x18) {
      voice.octave = signExtendValue((value >> 11) & 15, 4);
      voice.fns = value & 0x3ff;
      voice.setPitchFromOctaveFns();
    }
    if (reg === 0x1c) {
      voice.volume = ((value >> 8) & 0xff) / 255;
      voice.pan = (((value & 0x1f) - 15) / 15);
    }
    if (reg === 0x20) {
      voice.sendLevel = (value & 0xff) / 255;
      voice.directLevel = ((value >> 8) & 0xff) / 255;
    }
    if (reg === 0x24) {
      voice.filterCutoff = clamp((value & 0x1fff) / 8191, 0.01, 1);
    }
    if (reg === 0x28) {
      voice.lfoRate = value & 0xff;
      voice.lfoDepth = ((value >> 8) & 0xff) / 2550;
    }
  }
  readRegister(offset) {
    if (offset === 0x2890) return this.interruptPending >>> 0;
    if (offset === 0x2800) return Math.round(this.masterVolume * 255);
    const index = (offset >> 2) & 0x1fff;
    return this.registers[index] >>> 0;
  }
  snapshot() {
    return {
      voices: this.voices.map((v) => v.snapshot()),
      masterVolume: this.masterVolume,
      registers: Array.from(this.registers),
      timers: this.timers.map((t) => ({ ...t })),
      interruptPending: this.interruptPending,
      samplesRendered: this.samplesRendered,
      reverbEnabled: this.reverbEnabled,
    };
  }
  restore(state) {
    if (!state) return;
    for (let i = 0; i < this.voices.length; i++) {
      this.voices[i].restore(state.voices ? state.voices[i] : null);
    }
    this.masterVolume = state.masterVolume;
    this.registers.set(state.registers || []);
    this.timers = (state.timers || this.timers).map((t) => ({ ...t }));
    this.interruptPending = state.interruptPending || 0;
    this.samplesRendered = state.samplesRendered || 0;
    this.reverbEnabled = state.reverbEnabled === true;
  }
}
function signExtendValue(value, bits) {
  const shift = 32 - bits;
  return (value << shift) >> shift;
}
export function createAudio(audioRam, options) {
  return new AICA(audioRam, options);
}
export function mixBuffers(buffers, gains = []) {
  if (!buffers.length) return new Float32Array(0);
  const length = Math.max(...buffers.map((b) => b.length));
  const out = new Float32Array(length);
  for (let b = 0; b < buffers.length; b++) {
    const gain = gains[b] !== undefined ? gains[b] : 1;
    for (let i = 0; i < buffers[b].length; i++) {
      out[i] += buffers[b][i] * gain;
    }
  }
  for (let i = 0; i < length; i++) out[i] = clamp(out[i], -1, 1);
  return out;
}
export function applyGain(buffer, gain) {
  const out = new Float32Array(buffer.length);
  for (let i = 0; i < buffer.length; i++) out[i] = clamp(buffer[i] * gain, -1, 1);
  return out;
}
export function normalizeBuffer(buffer) {
  let peak = 0;
  for (const sample of buffer) peak = Math.max(peak, Math.abs(sample));
  if (peak === 0) return buffer.slice();
  return applyGain(buffer, 1 / peak);
}
