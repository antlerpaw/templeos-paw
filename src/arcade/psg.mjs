export const PSG_CLOCK_NTSC = 1789773;
export const PSG_CLOCK_PAL = 1662607;
export const PSG_REGISTERS = 16;
export const NOTE_NAMES = Object.freeze([
  "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B",
]);
export function midiToFrequency(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}
export function frequencyToMidi(freq) {
  if (!(freq > 0)) throw new RangeError("frequency must be positive");
  return 69 + 12 * Math.log2(freq / 440);
}
export function noteNameToMidi(name) {
  const match = /^([A-Ga-g])(#|b)?(-?\d+)$/.exec(String(name).trim());
  if (!match) throw new RangeError(`bad note name: ${name}`);
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[match[1].toUpperCase()];
  let semitone = base;
  if (match[2] === "#") semitone += 1;
  if (match[2] === "b") semitone -= 1;
  const octave = Number.parseInt(match[3], 10);
  return (octave + 1) * 12 + semitone;
}
export function midiToNoteName(midi) {
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${octave}`;
}
export const VOLUME_TABLE = Object.freeze([
  0, 0.0039, 0.0055, 0.0078, 0.0110, 0.0156, 0.0221, 0.0313,
  0.0442, 0.0625, 0.0884, 0.1250, 0.1768, 0.2500, 0.3536, 0.5000,
]);
export const ENVELOPE_SHAPES = Object.freeze([
  { cont: 0, attack: 0, alternate: 0, hold: 0 },
  { cont: 0, attack: 0, alternate: 0, hold: 1 },
  { cont: 0, attack: 0, alternate: 1, hold: 0 },
  { cont: 0, attack: 0, alternate: 1, hold: 1 },
  { cont: 0, attack: 1, alternate: 0, hold: 0 },
  { cont: 0, attack: 1, alternate: 0, hold: 1 },
  { cont: 0, attack: 1, alternate: 1, hold: 0 },
  { cont: 0, attack: 1, alternate: 1, hold: 1 },
  { cont: 1, attack: 0, alternate: 0, hold: 0 },
  { cont: 1, attack: 0, alternate: 0, hold: 1 },
  { cont: 1, attack: 0, alternate: 1, hold: 0 },
  { cont: 1, attack: 0, alternate: 1, hold: 1 },
  { cont: 1, attack: 1, alternate: 0, hold: 0 },
  { cont: 1, attack: 1, alternate: 0, hold: 1 },
  { cont: 1, attack: 1, alternate: 1, hold: 0 },
  { cont: 1, attack: 1, alternate: 1, hold: 1 },
]);
export class ToneChannel {
  constructor(clock) {
    this.clock = clock;
    this.period = 0;
    this.counter = 0;
    this.output = 1;
    this.volume = 0;
    this.useEnvelope = false;
    this.enabledTone = true;
    this.enabledNoise = true;
  }
  get frequency() {
    if (this.period === 0) return 0;
    return this.clock / (16 * this.period);
  }
  setFrequency(freq) {
    if (!(freq > 0)) {
      this.period = 0;
      return 0;
    }
    this.period = Math.max(1, Math.min(0x0fff, Math.round(this.clock / (16 * freq))));
    return this.frequency;
  }
  setPeriod(period) {
    this.period = period & 0x0fff;
  }
  tick(cycles) {
    if (this.period === 0) {
      this.output = 1;
      return this.output;
    }
    this.counter += cycles;
    const halfPeriod = this.period * 8;
    while (this.counter >= halfPeriod) {
      this.counter -= halfPeriod;
      this.output ^= 1;
    }
    return this.output;
  }
  reset() {
    this.period = 0;
    this.counter = 0;
    this.output = 1;
    this.volume = 0;
    this.useEnvelope = false;
  }
}
export class NoiseGenerator {
  constructor(clock) {
    this.clock = clock;
    this.period = 1;
    this.counter = 0;
    this.lfsr = 1;
    this.output = 1;
  }
  get frequency() {
    return this.clock / (16 * Math.max(1, this.period));
  }
  setPeriod(period) {
    this.period = Math.max(1, period & 0x1f);
  }
  advanceLfsr() {
    const feedback = ((this.lfsr & 1) ^ ((this.lfsr >> 3) & 1)) & 1;
    this.lfsr = (this.lfsr >> 1) | (feedback << 16);
    this.output = this.lfsr & 1;
    return this.output;
  }
  tick(cycles) {
    this.counter += cycles;
    const step = Math.max(1, this.period) * 16;
    while (this.counter >= step) {
      this.counter -= step;
      this.advanceLfsr();
    }
    return this.output;
  }
  reset() {
    this.period = 1;
    this.counter = 0;
    this.lfsr = 1;
    this.output = 1;
  }
}
export class EnvelopeGenerator {
  constructor(clock) {
    this.clock = clock;
    this.period = 1;
    this.counter = 0;
    this.stepIndex = 0;
    this.shape = 0;
    this.holding = false;
    this.level = 0;
    this.direction = -1;
  }
  get frequency() {
    return this.clock / (256 * Math.max(1, this.period));
  }
  setPeriod(period) {
    this.period = Math.max(1, period & 0xffff);
  }
  retrigger(shape) {
    this.shape = shape & 0x0f;
    const def = ENVELOPE_SHAPES[this.shape];
    this.stepIndex = 0;
    this.counter = 0;
    this.holding = false;
    this.direction = def.attack ? 1 : -1;
    this.level = def.attack ? 0 : 15;
  }
  advanceStep() {
    if (this.holding) return this.level;
    const def = ENVELOPE_SHAPES[this.shape];
    this.stepIndex += 1;
    this.level += this.direction;
    if (this.level >= 0 && this.level <= 15) return this.level;
    if (!def.cont) {
      this.level = 0;
      this.holding = true;
      return this.level;
    }
    if (def.hold) {
      if (def.alternate) this.level = this.direction > 0 ? 0 : 15;
      else this.level = this.direction > 0 ? 15 : 0;
      this.holding = true;
      return this.level;
    }
    if (def.alternate) {
      this.direction = -this.direction;
      this.level = this.direction > 0 ? 0 : 15;
      this.level += this.direction;
    } else {
      this.level = this.direction > 0 ? 0 : 15;
    }
    return this.level;
  }
  tick(cycles) {
    this.counter += cycles;
    const step = Math.max(1, this.period) * 16;
    while (this.counter >= step) {
      this.counter -= step;
      this.advanceStep();
    }
    return this.level;
  }
  reset() {
    this.period = 1;
    this.counter = 0;
    this.stepIndex = 0;
    this.shape = 0;
    this.holding = false;
    this.level = 0;
    this.direction = -1;
  }
}
export class Psg {
  constructor(options = {}) {
    this.clock = options.clock ?? PSG_CLOCK_NTSC;
    this.sampleRate = options.sampleRate ?? 44100;
    this.registers = new Uint8Array(PSG_REGISTERS);
    this.channels = [
      new ToneChannel(this.clock),
      new ToneChannel(this.clock),
      new ToneChannel(this.clock),
    ];
    this.noise = new NoiseGenerator(this.clock);
    this.envelope = new EnvelopeGenerator(this.clock);
    this.selectedRegister = 0;
    this.cyclesPerSample = this.clock / this.sampleRate;
    this.cycleRemainder = 0;
    this.lowpassState = 0;
    this.lowpassAlpha = options.lowpassAlpha ?? 0.35;
    this.dcState = 0;
    this.dcPrevIn = 0;
    this.masterVolume = options.masterVolume ?? 0.9;
    this.muted = false;
    this.samplesRendered = 0;
  }
  reset() {
    this.registers.fill(0);
    for (const channel of this.channels) channel.reset();
    this.noise.reset();
    this.envelope.reset();
    this.selectedRegister = 0;
    this.cycleRemainder = 0;
    this.lowpassState = 0;
    this.dcState = 0;
    this.dcPrevIn = 0;
    this.samplesRendered = 0;
    this.applyMixer(0xff);
  }
  selectRegister(index) {
    this.selectedRegister = index & 0x0f;
    return this.selectedRegister;
  }
  writeSelected(value) {
    this.writeRegister(this.selectedRegister, value);
  }
  readSelected() {
    return this.readRegister(this.selectedRegister);
  }
  readRegister(index) {
    return this.registers[index & 0x0f];
  }
  writeRegister(index, value) {
    const reg = index & 0x0f;
    const v = value & 0xff;
    this.registers[reg] = v;
    switch (reg) {
      case 0: this.channels[0].setPeriod((this.channels[0].period & 0xf00) | v); break;
      case 1: this.channels[0].setPeriod(((v & 0x0f) << 8) | (this.channels[0].period & 0xff)); break;
      case 2: this.channels[1].setPeriod((this.channels[1].period & 0xf00) | v); break;
      case 3: this.channels[1].setPeriod(((v & 0x0f) << 8) | (this.channels[1].period & 0xff)); break;
      case 4: this.channels[2].setPeriod((this.channels[2].period & 0xf00) | v); break;
      case 5: this.channels[2].setPeriod(((v & 0x0f) << 8) | (this.channels[2].period & 0xff)); break;
      case 6: this.noise.setPeriod(v & 0x1f); break;
      case 7: this.applyMixer(v); break;
      case 8: this.applyVolume(0, v); break;
      case 9: this.applyVolume(1, v); break;
      case 10: this.applyVolume(2, v); break;
      case 11:
        this.envelope.setPeriod((this.envelope.period & 0xff00) | v);
        break;
      case 12:
        this.envelope.setPeriod(((v & 0xff) << 8) | (this.envelope.period & 0xff));
        break;
      case 13:
        this.envelope.retrigger(v & 0x0f);
        break;
      case 14:
      case 15:
        break;
      default:
        break;
    }
  }
  applyMixer(value) {
    for (let i = 0; i < 3; i += 1) {
      this.channels[i].enabledTone = ((value >> i) & 1) === 0;
      this.channels[i].enabledNoise = ((value >> (i + 3)) & 1) === 0;
    }
  }
  applyVolume(channel, value) {
    this.channels[channel].volume = value & 0x0f;
    this.channels[channel].useEnvelope = (value & 0x10) !== 0;
  }
  channelLevel(index) {
    const channel = this.channels[index];
    const toneOk = !channel.enabledTone || channel.output === 1;
    const noiseOk = !channel.enabledNoise || this.noise.output === 1;
    if (!toneOk || !noiseOk) return 0;
    if (!channel.enabledTone && !channel.enabledNoise) {
      const volume = channel.useEnvelope ? this.envelope.level : channel.volume;
      return VOLUME_TABLE[volume & 0x0f];
    }
    const volume = channel.useEnvelope ? this.envelope.level : channel.volume;
    return VOLUME_TABLE[volume & 0x0f];
  }
  tick(cycles) {
    for (const channel of this.channels) channel.tick(cycles);
    this.noise.tick(cycles);
    this.envelope.tick(cycles);
  }
  renderSample() {
    this.cycleRemainder += this.cyclesPerSample;
    const wholeCycles = Math.floor(this.cycleRemainder);
    this.cycleRemainder -= wholeCycles;
    if (wholeCycles > 0) this.tick(wholeCycles);
    if (this.muted) return 0;
    let mix = 0;
    mix += this.channelLevel(0);
    mix += this.channelLevel(1);
    mix += this.channelLevel(2);
    mix = (mix / 1.5) * this.masterVolume;
    this.lowpassState += this.lowpassAlpha * (mix - this.lowpassState);
    const filtered = this.lowpassState;
    const dcOut = filtered - this.dcPrevIn + 0.995 * this.dcState;
    this.dcPrevIn = filtered;
    this.dcState = dcOut;
    this.samplesRendered += 1;
    return Math.max(-1, Math.min(1, dcOut));
  }
  render(count) {
    const out = new Float32Array(count);
    for (let i = 0; i < count; i += 1) out[i] = this.renderSample();
    return out;
  }
  renderSeconds(seconds) {
    return this.render(Math.floor(seconds * this.sampleRate));
  }
  playNote(channel, midi, volume = 12) {
    const freq = midiToFrequency(midi);
    const actual = this.channels[channel].setFrequency(freq);
    this.registers[channel * 2] = this.channels[channel].period & 0xff;
    this.registers[channel * 2 + 1] = (this.channels[channel].period >> 8) & 0x0f;
    this.writeRegister(8 + channel, volume & 0x0f);
    const mixer = this.registers[7] & ~(1 << channel);
    this.writeRegister(7, mixer | (1 << (channel + 3)));
    return actual;
  }
  stopChannel(channel) {
    this.writeRegister(8 + channel, 0);
  }
  playNoise(volume = 12, period = 8) {
    this.writeRegister(6, period & 0x1f);
    this.writeRegister(8, volume & 0x0f);
    const mixer = (this.registers[7] | 0x01) & ~0x08;
    this.writeRegister(7, mixer);
  }
  setEnvelope(period, shape) {
    this.writeRegister(11, period & 0xff);
    this.writeRegister(12, (period >> 8) & 0xff);
    this.writeRegister(13, shape & 0x0f);
  }
  snapshot() {
    return {
      registers: Uint8Array.from(this.registers),
      selectedRegister: this.selectedRegister,
      channels: this.channels.map((c) => ({
        period: c.period,
        counter: c.counter,
        output: c.output,
        volume: c.volume,
        useEnvelope: c.useEnvelope,
        enabledTone: c.enabledTone,
        enabledNoise: c.enabledNoise,
      })),
      noise: {
        period: this.noise.period,
        counter: this.noise.counter,
        lfsr: this.noise.lfsr,
        output: this.noise.output,
      },
      envelope: {
        period: this.envelope.period,
        counter: this.envelope.counter,
        stepIndex: this.envelope.stepIndex,
        shape: this.envelope.shape,
        holding: this.envelope.holding,
        level: this.envelope.level,
        direction: this.envelope.direction,
      },
      cycleRemainder: this.cycleRemainder,
      samplesRendered: this.samplesRendered,
    };
  }
  restore(state) {
    this.registers.set(state.registers);
    this.selectedRegister = state.selectedRegister & 0x0f;
    state.channels.forEach((saved, i) => {
      Object.assign(this.channels[i], saved);
    });
    Object.assign(this.noise, state.noise);
    Object.assign(this.envelope, state.envelope);
    this.cycleRemainder = state.cycleRemainder ?? 0;
    this.samplesRendered = state.samplesRendered ?? 0;
  }
}
export function encodeWav(samples, sampleRate = 44100, channels = 1) {
  const bytesPerSample = 2;
  const dataSize = samples.length * bytesPerSample * channels;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeAscii = (offset, text) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * bytesPerSample, true);
  view.setUint16(32, channels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);
  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = Math.round(clamped * 32767);
    for (let ch = 0; ch < channels; ch += 1) {
      view.setInt16(offset, int16, true);
      offset += 2;
    }
  }
  return new Uint8Array(buffer);
}
export function decodeWavHeader(bytes) {
  if (bytes.length < 44) throw new RangeError("WAV data too short");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (offset, length) => {
    let text = "";
    for (let i = 0; i < length; i += 1) text += String.fromCharCode(view.getUint8(offset + i));
    return text;
  };
  if (ascii(0, 4) !== "RIFF" || ascii(8, 4) !== "WAVE") {
    throw new RangeError("not a RIFF/WAVE file");
  }
  return {
    audioFormat: view.getUint16(20, true),
    channels: view.getUint16(22, true),
    sampleRate: view.getUint32(24, true),
    byteRate: view.getUint32(28, true),
    bitsPerSample: view.getUint16(34, true),
    dataSize: view.getUint32(40, true),
  };
}
export function measureRms(samples) {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}
export function measurePeak(samples) {
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const abs = Math.abs(samples[i]);
    if (abs > peak) peak = abs;
  }
  return peak;
}
export function countZeroCrossings(samples) {
  let count = 0;
  for (let i = 1; i < samples.length; i += 1) {
    if ((samples[i - 1] < 0 && samples[i] >= 0) || (samples[i - 1] >= 0 && samples[i] < 0)) {
      count += 1;
    }
  }
  return count;
}
export function estimateFrequency(samples, sampleRate) {
  const crossings = countZeroCrossings(samples);
  const duration = samples.length / sampleRate;
  if (duration === 0) return 0;
  return crossings / 2 / duration;
}
export class MusicSequencer {
  constructor(psg, options = {}) {
    this.psg = psg;
    this.bpm = options.bpm ?? 140;
    this.stepsPerBeat = options.stepsPerBeat ?? 4;
    this.patterns = [];
    this.currentPattern = 0;
    this.currentStep = 0;
    this.playing = false;
    this.sampleCounter = 0;
    this.loop = options.loop ?? true;
    this.onStep = null;
  }
  get samplesPerStep() {
    const beatsPerSecond = this.bpm / 60;
    return Math.floor(this.psg.sampleRate / (beatsPerSecond * this.stepsPerBeat));
  }
  addPattern(pattern) {
    const normalized = pattern.map((step) => {
      if (!Array.isArray(step)) throw new TypeError("pattern step must be an array of channel notes");
      return step.slice(0, 3);
    });
    this.patterns.push(normalized);
    return this.patterns.length - 1;
  }
  play(patternIndex = 0) {
    if (this.patterns.length === 0) throw new RangeError("no patterns loaded");
    this.currentPattern = patternIndex % this.patterns.length;
    this.currentStep = 0;
    this.sampleCounter = 0;
    this.playing = true;
    this.applyStep();
  }
  stop() {
    this.playing = false;
    for (let ch = 0; ch < 3; ch += 1) this.psg.stopChannel(ch);
  }
  applyStep() {
    const pattern = this.patterns[this.currentPattern];
    const step = pattern[this.currentStep % pattern.length];
    for (let ch = 0; ch < 3; ch += 1) {
      const note = step[ch];
      if (note === null || note === undefined) continue;
      if (note === "off" || note === -1) {
        this.psg.stopChannel(ch);
      } else if (typeof note === "string" && note.startsWith("n:")) {
        this.psg.playNoise(10, Number.parseInt(note.slice(2), 10) || 8);
      } else if (typeof note === "string") {
        this.psg.playNote(ch, noteNameToMidi(note), 12);
      } else {
        this.psg.playNote(ch, note, 12);
      }
    }
    if (this.onStep) this.onStep(this.currentPattern, this.currentStep);
  }
  advanceStep() {
    const pattern = this.patterns[this.currentPattern];
    this.currentStep += 1;
    if (this.currentStep >= pattern.length) {
      this.currentStep = 0;
      this.currentPattern += 1;
      if (this.currentPattern >= this.patterns.length) {
        if (this.loop) this.currentPattern = 0;
        else {
          this.stop();
          return false;
        }
      }
    }
    this.applyStep();
    return true;
  }
  render(count) {
    const out = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
      if (this.playing) {
        this.sampleCounter += 1;
        if (this.sampleCounter >= this.samplesPerStep) {
          this.sampleCounter = 0;
          this.advanceStep();
        }
      }
      out[i] = this.psg.renderSample();
    }
    return out;
  }
}
export function arpeggio(midiNotes, steps) {
  const out = [];
  for (let i = 0; i < steps; i += 1) out.push(midiNotes[i % midiNotes.length]);
  return out;
}
export function vibratoFrequency(baseFreq, timeSeconds, depthCents = 25, rateHz = 5) {
  const cents = depthCents * Math.sin(2 * Math.PI * rateHz * timeSeconds);
  return baseFreq * Math.pow(2, cents / 1200);
}
