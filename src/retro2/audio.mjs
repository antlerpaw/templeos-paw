import { U8, clamp, XorShift32 } from "./util.mjs";
export const SAMPLE_RATE = 44100;
export const CPU_CLOCK = 1789773;
export const DUTY_TABLE = [
  [0, 1, 0, 0, 0, 0, 0, 0],
  [0, 1, 1, 0, 0, 0, 0, 0],
  [0, 1, 1, 1, 1, 0, 0, 0],
  [1, 0, 0, 1, 1, 1, 1, 1],
];
export const TRIANGLE_STEPS = [
  15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0,
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
];
export const LENGTH_TABLE = [
  10, 254, 20, 2, 40, 4, 80, 6, 160, 8, 60, 10, 14, 12, 26, 14,
  12, 16, 24, 18, 48, 20, 96, 22, 192, 24, 72, 26, 16, 28, 32, 30,
];
export const NOISE_PERIODS = [
  4, 8, 16, 32, 64, 96, 128, 160, 202, 254, 380, 508, 762, 1016, 2034, 4068,
];
export const NOTE_FREQUENCIES = {};
{
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  for (let octave = 0; octave <= 8; octave += 1) {
    for (let i = 0; i < 12; i += 1) {
      const midi = octave * 12 + i + 12;
      NOTE_FREQUENCIES[`${names[i]}${octave}`] = 440 * Math.pow(2, (midi - 69) / 12);
    }
  }
}
export function frequencyToPeriod(freq, clock = CPU_CLOCK) {
  if (freq <= 0) return 0x7ff;
  const period = Math.round(clock / (16 * freq)) - 1;
  return clamp(period, 0, 0x7ff);
}
export function periodToFrequency(period, clock = CPU_CLOCK) {
  return clock / (16 * (period + 1));
}
export function midiToFrequency(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}
export class Envelope {
  constructor() {
    this.startFlag = false;
    this.divider = 0;
    this.decay = 0;
    this.period = 0;
    this.loop = false;
    this.constant = false;
    this.volume = 0;
  }
  configure(loop, constant, periodOrVolume) {
    this.loop = loop;
    this.constant = constant;
    this.period = periodOrVolume & 15;
    this.volume = periodOrVolume & 15;
  }
  restart() {
    this.startFlag = true;
  }
  clockQuarter() {
    if (this.startFlag) {
      this.startFlag = false;
      this.decay = 15;
      this.divider = this.period;
      return;
    }
    if (this.divider > 0) {
      this.divider -= 1;
      return;
    }
    this.divider = this.period;
    if (this.decay > 0) this.decay -= 1;
    else if (this.loop) this.decay = 15;
  }
  output() {
    return this.constant ? this.volume : this.decay;
  }
  snapshot() {
    return { ...this };
  }
  restore(state) {
    Object.assign(this, state);
  }
}
export class LengthCounter {
  constructor() {
    this.counter = 0;
    this.halt = false;
  }
  load(index) {
    if (!this.halt) this.counter = LENGTH_TABLE[index & 31];
  }
  clockHalf() {
    if (!this.halt && this.counter > 0) this.counter -= 1;
  }
  get active() {
    return this.counter > 0;
  }
}
export class SweepUnit {
  constructor(isFirstChannel) {
    this.enabled = false;
    this.period = 0;
    this.negate = false;
    this.shift = 0;
    this.divider = 0;
    this.reload = false;
    this.isFirstChannel = isFirstChannel;
  }
  configure(enabled, period, negate, shift) {
    this.enabled = enabled;
    this.period = period;
    this.negate = negate;
    this.shift = shift;
    this.reload = true;
  }
  targetPeriod(current) {
    const delta = current >> this.shift;
    if (!this.negate) return current + delta;
    if (this.isFirstChannel) return current - delta - 1;
    return current - delta;
  }
  muting(current) {
    return current < 8 || this.targetPeriod(current) > 0x7ff;
  }
  clockHalf(channel) {
    const target = this.targetPeriod(channel.period);
    if (this.divider === 0 && this.enabled && this.shift > 0 && !this.muting(channel.period)) {
      channel.period = clamp(target, 0, 0x7ff);
    }
    if (this.divider === 0 || this.reload) {
      this.divider = this.period;
      this.reload = false;
    } else {
      this.divider -= 1;
    }
  }
}
export class PulseChannel {
  constructor(isFirst) {
    this.duty = 0;
    this.period = 0;
    this.phase = 0;
    this.timer = 0;
    this.enabled = false;
    this.envelope = new Envelope();
    this.length = new LengthCounter();
    this.sweep = new SweepUnit(isFirst);
  }
  writeControl(value) {
    this.duty = (value >> 6) & 3;
    this.length.halt = (value & 0x20) !== 0;
    this.envelope.configure(this.length.halt, (value & 0x10) !== 0, value & 15);
  }
  writeSweep(value) {
    this.sweep.configure((value & 0x80) !== 0, (value >> 4) & 7, (value & 8) !== 0, value & 7);
  }
  writePeriodLow(value) {
    this.period = (this.period & 0x700) | value;
  }
  writePeriodHigh(value) {
    this.period = (this.period & 0xff) | ((value & 7) << 8);
    this.length.load((value >> 3) & 31);
    this.phase = 0;
    this.envelope.restart();
  }
  setFrequency(freq) {
    this.period = frequencyToPeriod(freq);
    this.enabled = true;
    this.length.counter = 255;
    this.length.halt = true;
  }
  tick() {
    if (this.timer === 0) {
      this.timer = this.period;
      this.phase = (this.phase + 1) & 7;
    } else {
      this.timer -= 1;
    }
  }
  output() {
    if (!this.enabled) return 0;
    if (!this.length.active) return 0;
    if (this.sweep.muting(this.period)) return 0;
    if (DUTY_TABLE[this.duty][this.phase] === 0) return 0;
    return this.envelope.output();
  }
  snapshot() {
    return {
      duty: this.duty, period: this.period, phase: this.phase, timer: this.timer,
      enabled: this.enabled, envelope: this.envelope.snapshot(),
      length: { counter: this.length.counter, halt: this.length.halt },
      sweep: { ...this.sweep },
    };
  }
  restore(state) {
    this.duty = state.duty;
    this.period = state.period;
    this.phase = state.phase;
    this.timer = state.timer;
    this.enabled = state.enabled;
    this.envelope.restore(state.envelope);
    this.length.counter = state.length.counter;
    this.length.halt = state.length.halt;
    Object.assign(this.sweep, state.sweep);
  }
}
export class TriangleChannel {
  constructor() {
    this.period = 0;
    this.timer = 0;
    this.step = 0;
    this.enabled = false;
    this.length = new LengthCounter();
    this.linearCounter = 0;
    this.linearReloadValue = 0;
    this.linearReload = false;
    this.control = false;
  }
  writeControl(value) {
    this.control = (value & 0x80) !== 0;
    this.length.halt = this.control;
    this.linearReloadValue = value & 0x7f;
  }
  writePeriodLow(value) {
    this.period = (this.period & 0x700) | value;
  }
  writePeriodHigh(value) {
    this.period = (this.period & 0xff) | ((value & 7) << 8);
    this.length.load((value >> 3) & 31);
    this.linearReload = true;
  }
  setFrequency(freq) {
    this.period = Math.round(CPU_CLOCK / (32 * freq)) - 1;
    this.period = clamp(this.period, 0, 0x7ff);
    this.enabled = true;
    this.length.counter = 255;
    this.length.halt = true;
    this.linearCounter = 127;
    this.control = true;
  }
  clockQuarter() {
    if (this.linearReload) this.linearCounter = this.linearReloadValue;
    else if (this.linearCounter > 0) this.linearCounter -= 1;
    if (!this.control) this.linearReload = false;
  }
  tick() {
    if (this.timer === 0) {
      this.timer = this.period;
      if (this.length.active && this.linearCounter > 0) {
        this.step = (this.step + 1) & 31;
      }
    } else {
      this.timer -= 1;
    }
  }
  output() {
    if (!this.enabled) return 0;
    return TRIANGLE_STEPS[this.step];
  }
  snapshot() {
    return {
      period: this.period, timer: this.timer, step: this.step, enabled: this.enabled,
      linearCounter: this.linearCounter, linearReloadValue: this.linearReloadValue,
      linearReload: this.linearReload, control: this.control,
      length: { counter: this.length.counter, halt: this.length.halt },
    };
  }
  restore(state) {
    Object.assign(this, state);
    this.length = new LengthCounter();
    this.length.counter = state.length.counter;
    this.length.halt = state.length.halt;
  }
}
export class NoiseChannel {
  constructor() {
    this.shiftRegister = 1;
    this.mode = false;
    this.periodIndex = 0;
    this.timer = 0;
    this.enabled = false;
    this.envelope = new Envelope();
    this.length = new LengthCounter();
  }
  writeControl(value) {
    this.length.halt = (value & 0x20) !== 0;
    this.envelope.configure(this.length.halt, (value & 0x10) !== 0, value & 15);
  }
  writePeriod(value) {
    this.mode = (value & 0x80) !== 0;
    this.periodIndex = value & 15;
  }
  writeLength(value) {
    this.length.load((value >> 3) & 31);
    this.envelope.restart();
  }
  tick() {
    if (this.timer === 0) {
      this.timer = NOISE_PERIODS[this.periodIndex];
      const tap = this.mode ? 6 : 1;
      const feedback = (this.shiftRegister & 1) ^ ((this.shiftRegister >> tap) & 1);
      this.shiftRegister = (this.shiftRegister >> 1) | (feedback << 14);
    } else {
      this.timer -= 1;
    }
  }
  output() {
    if (!this.enabled) return 0;
    if (!this.length.active) return 0;
    if ((this.shiftRegister & 1) !== 0) return 0;
    return this.envelope.output();
  }
  snapshot() {
    return {
      shiftRegister: this.shiftRegister, mode: this.mode, periodIndex: this.periodIndex,
      timer: this.timer, enabled: this.enabled, envelope: this.envelope.snapshot(),
      length: { counter: this.length.counter, halt: this.length.halt },
    };
  }
  restore(state) {
    this.shiftRegister = state.shiftRegister;
    this.mode = state.mode;
    this.periodIndex = state.periodIndex;
    this.timer = state.timer;
    this.enabled = state.enabled;
    this.envelope.restore(state.envelope);
    this.length.counter = state.length.counter;
    this.length.halt = state.length.halt;
  }
}
export class DpcmChannel {
  constructor(readByte) {
    this.readByte = readByte || (() => 0);
    this.enabled = false;
    this.rateIndex = 0;
    this.loop = false;
    this.irqEnabled = false;
    this.irqPending = false;
    this.outputLevel = 0;
    this.sampleAddress = 0xc000;
    this.sampleLength = 1;
    this.currentAddress = 0xc000;
    this.bytesRemaining = 0;
    this.shiftRegister = 0;
    this.bitsRemaining = 0;
    this.silence = true;
    this.timer = 0;
    this.rates = [428, 380, 340, 320, 286, 254, 226, 214, 190, 160, 142, 128, 106, 84, 72, 54];
  }
  writeControl(value) {
    this.irqEnabled = (value & 0x80) !== 0;
    this.loop = (value & 0x40) !== 0;
    this.rateIndex = value & 15;
    if (!this.irqEnabled) this.irqPending = false;
  }
  writeDirect(value) {
    this.outputLevel = value & 0x7f;
  }
  writeAddress(value) {
    this.sampleAddress = 0xc000 + value * 64;
  }
  writeLength(value) {
    this.sampleLength = value * 16 + 1;
  }
  restart() {
    this.currentAddress = this.sampleAddress;
    this.bytesRemaining = this.sampleLength;
  }
  tick() {
    if (this.timer > 0) {
      this.timer -= 1;
      return;
    }
    this.timer = this.rates[this.rateIndex];
    if (!this.silence) {
      if ((this.shiftRegister & 1) !== 0) {
        if (this.outputLevel <= 125) this.outputLevel += 2;
      } else if (this.outputLevel >= 2) {
        this.outputLevel -= 2;
      }
      this.shiftRegister >>= 1;
    }
    this.bitsRemaining -= 1;
    if (this.bitsRemaining <= 0) {
      this.bitsRemaining = 8;
      if (this.bytesRemaining > 0) {
        this.silence = false;
        this.shiftRegister = this.readByte(this.currentAddress);
        this.currentAddress = this.currentAddress >= 0xffff ? 0x8000 : this.currentAddress + 1;
        this.bytesRemaining -= 1;
        if (this.bytesRemaining === 0) {
          if (this.loop) this.restart();
          else if (this.irqEnabled) this.irqPending = true;
        }
      } else {
        this.silence = true;
      }
    }
  }
  output() {
    return this.enabled ? this.outputLevel : 0;
  }
}
export class Audio {
  constructor(readByte) {
    this.pulse1 = new PulseChannel(true);
    this.pulse2 = new PulseChannel(false);
    this.triangle = new TriangleChannel();
    this.noise = new NoiseChannel();
    this.dpcm = new DpcmChannel(readByte);
    this.frameCounterMode = 0;
    this.frameIrqInhibit = false;
    this.frameIrqPending = false;
    this.cycle = 0;
    this.sampleAccumulator = 0;
    this.masterVolume = 0.8;
    this.muted = false;
    this.lowpassState = 0;
    this.highpassState = 0;
    this.highpassPrev = 0;
    this.samplesGenerated = 0;
    this.peak = 0;
  }
  reset() {
    this.pulse1 = new PulseChannel(true);
    this.pulse2 = new PulseChannel(false);
    this.triangle = new TriangleChannel();
    this.noise = new NoiseChannel();
    const readByte = this.dpcm.readByte;
    this.dpcm = new DpcmChannel(readByte);
    this.cycle = 0;
    this.sampleAccumulator = 0;
    this.frameIrqPending = false;
    this.lowpassState = 0;
    this.highpassState = 0;
    this.highpassPrev = 0;
    this.samplesGenerated = 0;
    this.peak = 0;
  }
  writeRegister(offset, value) {
    const byte = value & U8;
    if (offset === 0x00) this.pulse1.writeControl(byte);
    else if (offset === 0x01) this.pulse1.writeSweep(byte);
    else if (offset === 0x02) this.pulse1.writePeriodLow(byte);
    else if (offset === 0x03) this.pulse1.writePeriodHigh(byte);
    else if (offset === 0x04) this.pulse2.writeControl(byte);
    else if (offset === 0x05) this.pulse2.writeSweep(byte);
    else if (offset === 0x06) this.pulse2.writePeriodLow(byte);
    else if (offset === 0x07) this.pulse2.writePeriodHigh(byte);
    else if (offset === 0x08) this.triangle.writeControl(byte);
    else if (offset === 0x0a) this.triangle.writePeriodLow(byte);
    else if (offset === 0x0b) this.triangle.writePeriodHigh(byte);
    else if (offset === 0x0c) this.noise.writeControl(byte);
    else if (offset === 0x0e) this.noise.writePeriod(byte);
    else if (offset === 0x0f) this.noise.writeLength(byte);
    else if (offset === 0x10) this.dpcm.writeControl(byte);
    else if (offset === 0x11) this.dpcm.writeDirect(byte);
    else if (offset === 0x12) this.dpcm.writeAddress(byte);
    else if (offset === 0x13) this.dpcm.writeLength(byte);
    else if (offset === 0x15) this.writeStatus(byte);
    else if (offset === 0x17) this.writeFrameCounter(byte);
  }
  readRegister(offset) {
    if (offset !== 0x15) return 0;
    let status = 0;
    if (this.pulse1.length.active) status |= 1;
    if (this.pulse2.length.active) status |= 2;
    if (this.triangle.length.active) status |= 4;
    if (this.noise.length.active) status |= 8;
    if (this.dpcm.bytesRemaining > 0) status |= 16;
    if (this.frameIrqPending) status |= 64;
    if (this.dpcm.irqPending) status |= 128;
    this.frameIrqPending = false;
    return status;
  }
  writeStatus(value) {
    this.pulse1.enabled = (value & 1) !== 0;
    this.pulse2.enabled = (value & 2) !== 0;
    this.triangle.enabled = (value & 4) !== 0;
    this.noise.enabled = (value & 8) !== 0;
    this.dpcm.enabled = (value & 16) !== 0;
    if (!this.pulse1.enabled) this.pulse1.length.counter = 0;
    if (!this.pulse2.enabled) this.pulse2.length.counter = 0;
    if (!this.triangle.enabled) this.triangle.length.counter = 0;
    if (!this.noise.enabled) this.noise.length.counter = 0;
    if (this.dpcm.enabled && this.dpcm.bytesRemaining === 0) this.dpcm.restart();
    if (!this.dpcm.enabled) this.dpcm.bytesRemaining = 0;
    this.dpcm.irqPending = false;
  }
  writeFrameCounter(value) {
    this.frameCounterMode = (value & 0x80) !== 0 ? 1 : 0;
    this.frameIrqInhibit = (value & 0x40) !== 0;
    if (this.frameIrqInhibit) this.frameIrqPending = false;
    if (this.frameCounterMode === 1) {
      this.clockQuarterFrame();
      this.clockHalfFrame();
    }
  }
  clockQuarterFrame() {
    this.pulse1.envelope.clockQuarter();
    this.pulse2.envelope.clockQuarter();
    this.noise.envelope.clockQuarter();
    this.triangle.clockQuarter();
  }
  clockHalfFrame() {
    this.pulse1.length.clockHalf();
    this.pulse2.length.clockHalf();
    this.triangle.length.clockHalf();
    this.noise.length.clockHalf();
    this.pulse1.sweep.clockHalf(this.pulse1);
    this.pulse2.sweep.clockHalf(this.pulse2);
  }
  tick(cycles = 1) {
    for (let i = 0; i < cycles; i += 1) {
      this.cycle += 1;
      if (this.cycle % 2 === 0) {
        this.pulse1.tick();
        this.pulse2.tick();
        this.noise.tick();
        this.dpcm.tick();
      }
      this.triangle.tick();
      const step = this.cycle % 29830;
      if (step === 7457 || step === 22371) this.clockQuarterFrame();
      if (step === 14913) {
        this.clockQuarterFrame();
        this.clockHalfFrame();
      }
      if (step === 29829 && this.frameCounterMode === 0) {
        this.clockQuarterFrame();
        this.clockHalfFrame();
        if (!this.frameIrqInhibit) this.frameIrqPending = true;
      }
    }
  }
  mixSample() {
    if (this.muted) return 0;
    const pulseSum = this.pulse1.output() + this.pulse2.output();
    const pulseOut = pulseSum === 0 ? 0 : 95.88 / (8128 / pulseSum + 100);
    const tndSum = this.triangle.output() / 8227 + this.noise.output() / 12241 + this.dpcm.output() / 22638;
    const tndOut = tndSum === 0 ? 0 : 159.79 / (1 / tndSum + 100);
    let sample = (pulseOut + tndOut) * this.masterVolume;
    sample = clamp(sample, -1, 1);
    this.lowpassState += 0.35 * (sample - this.lowpassState);
    const highpassed = 0.995 * (this.highpassState + this.lowpassState - this.highpassPrev);
    this.highpassPrev = this.lowpassState;
    this.highpassState = highpassed;
    const out = clamp(highpassed * 1.4, -1, 1);
    if (Math.abs(out) > this.peak) this.peak = Math.abs(out);
    return out;
  }
  generateSamples(count, cyclesPerSample = CPU_CLOCK / SAMPLE_RATE) {
    const out = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
      this.sampleAccumulator += cyclesPerSample;
      const wholeCycles = Math.floor(this.sampleAccumulator);
      this.sampleAccumulator -= wholeCycles;
      this.tick(wholeCycles);
      out[i] = this.mixSample();
      this.samplesGenerated += 1;
    }
    return out;
  }
  playNote(channelName, noteName, volume = 12, duty = 2) {
    const freq = NOTE_FREQUENCIES[noteName];
    if (!freq) throw new RangeError(`unknown note ${noteName}`);
    if (channelName === "pulse1" || channelName === "pulse2") {
      const channel = channelName === "pulse1" ? this.pulse1 : this.pulse2;
      channel.writeControl((duty << 6) | 0x30 | (volume & 15));
      channel.setFrequency(freq);
    } else if (channelName === "triangle") {
      this.triangle.writeControl(0xff);
      this.triangle.setFrequency(freq);
    } else {
      throw new RangeError(`cannot play note on ${channelName}`);
    }
    return freq;
  }
  stopAll() {
    this.writeStatus(0);
  }
  snapshot() {
    return {
      pulse1: this.pulse1.snapshot(),
      pulse2: this.pulse2.snapshot(),
      triangle: this.triangle.snapshot(),
      noise: this.noise.snapshot(),
      cycle: this.cycle,
      frameCounterMode: this.frameCounterMode,
      frameIrqPending: this.frameIrqPending,
      masterVolume: this.masterVolume,
      muted: this.muted,
      samplesGenerated: this.samplesGenerated,
    };
  }
  restore(state) {
    this.pulse1.restore(state.pulse1);
    this.pulse2.restore(state.pulse2);
    this.triangle.restore(state.triangle);
    this.noise.restore(state.noise);
    this.cycle = state.cycle;
    this.frameCounterMode = state.frameCounterMode;
    this.frameIrqPending = state.frameIrqPending;
    this.masterVolume = state.masterVolume;
    this.muted = state.muted;
    this.samplesGenerated = state.samplesGenerated;
  }
}
export function samplesToWav(samples, sampleRate = SAMPLE_RATE) {
  const dataSize = samples.length * 2;
  const buffer = new Uint8Array(44 + dataSize);
  const view = new DataView(buffer.buffer);
  const writeAscii = (offset, text) => {
    for (let i = 0; i < text.length; i += 1) buffer[offset + i] = text.charCodeAt(i);
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = clamp(samples[i], -1, 1);
    view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
  }
  return buffer;
}
export function analyzeSamples(samples) {
  let peak = 0;
  let sumSquares = 0;
  let zeroCrossings = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const value = samples[i];
    if (Math.abs(value) > peak) peak = Math.abs(value);
    sumSquares += value * value;
    if (i > 0 && ((samples[i - 1] < 0 && value >= 0) || (samples[i - 1] >= 0 && value < 0))) {
      zeroCrossings += 1;
    }
  }
  const rms = samples.length ? Math.sqrt(sumSquares / samples.length) : 0;
  return { peak, rms, zeroCrossings, length: samples.length };
}
export function renderMelody(audio, notes, samplesPerNote = 4410) {
  const chunks = [];
  for (const note of notes) {
    if (note === null || note === "rest") {
      audio.stopAll();
    } else {
      audio.playNote("pulse1", note, 10, 2);
      audio.writeStatus(1);
    }
    chunks.push(audio.generateSamples(samplesPerNote));
  }
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const out = new Float32Array(total);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}
export function noiseBurst(audio, periodIndex = 4, samples = 2205) {
  audio.noise.writeControl(0x3f);
  audio.noise.writePeriod(periodIndex & 15);
  audio.noise.enabled = true;
  audio.noise.length.counter = 255;
  audio.noise.length.halt = true;
  audio.noise.envelope.restart();
  return audio.generateSamples(samples);
}
export { XorShift32 };
