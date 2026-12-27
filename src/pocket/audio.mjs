// Four-channel audio: two square waves (one with frequency sweep), a
// programmable wave channel and an LFSR noise channel, with envelopes,
// length counters, stereo panning and a 512 Hz frame sequencer.

import { CLOCK_HZ, IO } from './constants.mjs';
import { clamp } from './util.mjs';

const DUTY_PATTERNS = Object.freeze([
  Object.freeze([0, 0, 0, 0, 0, 0, 0, 1]),
  Object.freeze([1, 0, 0, 0, 0, 0, 0, 1]),
  Object.freeze([1, 0, 0, 0, 0, 1, 1, 1]),
  Object.freeze([0, 1, 1, 1, 1, 1, 1, 0]),
]);

const NOISE_DIVISORS = Object.freeze([8, 16, 32, 48, 64, 80, 96, 112]);
const WAVE_VOLUME_SHIFTS = Object.freeze([4, 0, 1, 2]);

class Envelope {
  constructor() {
    this.reset();
  }

  reset() {
    this.initialVolume = 0;
    this.increasing = false;
    this.period = 0;
    this.volume = 0;
    this.timer = 0;
  }

  write(value) {
    this.initialVolume = (value >> 4) & 0x0f;
    this.increasing = (value & 0x08) !== 0;
    this.period = value & 0x07;
  }

  read() {
    return (
      (this.initialVolume << 4) |
      (this.increasing ? 0x08 : 0) |
      this.period
    );
  }

  get dacEnabled() {
    return this.initialVolume !== 0 || this.increasing;
  }

  trigger() {
    this.volume = this.initialVolume;
    this.timer = this.period === 0 ? 8 : this.period;
  }

  clock() {
    if (this.period === 0) return;
    this.timer -= 1;
    if (this.timer > 0) return;
    this.timer = this.period;
    if (this.increasing && this.volume < 15) this.volume += 1;
    if (!this.increasing && this.volume > 0) this.volume -= 1;
  }
}

class LengthCounter {
  constructor(maximum) {
    this.maximum = maximum;
    this.reset();
  }

  reset() {
    this.counter = 0;
    this.enabled = false;
  }

  load(value) {
    this.counter = this.maximum - value;
  }

  trigger() {
    if (this.counter === 0) {
      this.counter = this.maximum;
    }
  }

  clock() {
    if (!this.enabled || this.counter === 0) return false;
    this.counter -= 1;
    return this.counter === 0;
  }
}

class SquareChannel {
  constructor(hasSweep) {
    this.hasSweep = hasSweep;
    this.envelope = new Envelope();
    this.length = new LengthCounter(64);
    this.reset();
  }

  reset() {
    this.enabled = false;
    this.duty = 0;
    this.frequency = 0;
    this.timer = 0;
    this.phase = 0;
    this.sweepPeriod = 0;
    this.sweepNegate = false;
    this.sweepShift = 0;
    this.sweepTimer = 0;
    this.sweepEnabled = false;
    this.shadowFrequency = 0;
    this.negateUsed = false;
    this.envelope.reset();
    this.length.reset();
  }

  periodCycles() {
    return (2048 - this.frequency) * 4;
  }

  trigger() {
    this.enabled = this.envelope.dacEnabled;
    this.length.trigger();
    this.timer = this.periodCycles();
    this.envelope.trigger();
    if (this.hasSweep) {
      this.shadowFrequency = this.frequency;
      this.sweepTimer = this.sweepPeriod === 0 ? 8 : this.sweepPeriod;
      this.sweepEnabled = this.sweepPeriod !== 0 || this.sweepShift !== 0;
      this.negateUsed = false;
      if (this.sweepShift !== 0) this.calculateSweep();
    }
  }

  calculateSweep() {
    const delta = this.shadowFrequency >> this.sweepShift;
    let next;
    if (this.sweepNegate) {
      next = this.shadowFrequency - delta;
      this.negateUsed = true;
    } else {
      next = this.shadowFrequency + delta;
    }
    if (next > 2047) {
      this.enabled = false;
      return this.shadowFrequency;
    }
    return Math.max(0, next);
  }

  clockSweep() {
    if (!this.hasSweep) return;
    this.sweepTimer -= 1;
    if (this.sweepTimer > 0) return;
    this.sweepTimer = this.sweepPeriod === 0 ? 8 : this.sweepPeriod;
    if (!this.sweepEnabled || this.sweepPeriod === 0) return;
    const next = this.calculateSweep();
    if (next <= 2047 && this.sweepShift !== 0) {
      this.shadowFrequency = next;
      this.frequency = next;
      this.calculateSweep();
    }
  }

  clockLength() {
    if (this.length.clock()) this.enabled = false;
  }

  clockEnvelope() {
    this.envelope.clock();
  }

  step(cycles) {
    if (!this.enabled) return;
    this.timer -= cycles;
    while (this.timer <= 0) {
      this.timer += this.periodCycles();
      this.phase = (this.phase + 1) & 7;
    }
  }

  output() {
    if (!this.enabled || !this.envelope.dacEnabled) return 0;
    const bit = DUTY_PATTERNS[this.duty][this.phase];
    return bit === 1 ? this.envelope.volume / 15 : -this.envelope.volume / 15;
  }

  snapshot() {
    return {
      enabled: this.enabled,
      duty: this.duty,
      frequency: this.frequency,
      timer: this.timer,
      phase: this.phase,
      sweepPeriod: this.sweepPeriod,
      sweepNegate: this.sweepNegate,
      sweepShift: this.sweepShift,
      sweepTimer: this.sweepTimer,
      sweepEnabled: this.sweepEnabled,
      shadowFrequency: this.shadowFrequency,
      negateUsed: this.negateUsed,
      envelope: { ...this.envelope },
      length: { counter: this.length.counter, enabled: this.length.enabled },
    };
  }

  restore(state) {
    Object.assign(this, {
      enabled: state.enabled,
      duty: state.duty,
      frequency: state.frequency,
      timer: state.timer,
      phase: state.phase,
      sweepPeriod: state.sweepPeriod,
      sweepNegate: state.sweepNegate,
      sweepShift: state.sweepShift,
      sweepTimer: state.sweepTimer,
      sweepEnabled: state.sweepEnabled,
      shadowFrequency: state.shadowFrequency,
      negateUsed: state.negateUsed,
    });
    Object.assign(this.envelope, state.envelope);
    this.length.counter = state.length.counter;
    this.length.enabled = state.length.enabled;
  }
}

class WaveChannel {
  constructor() {
    this.length = new LengthCounter(256);
    this.waveRam = new Uint8Array(16);
    this.reset();
  }

  reset() {
    this.enabled = false;
    this.dacEnabled = false;
    this.volumeCode = 0;
    this.frequency = 0;
    this.timer = 0;
    this.position = 0;
    this.length.reset();
    for (let i = 0; i < 16; i += 1) {
      this.waveRam[i] = (i << 4) | (15 - i);
    }
  }

  periodCycles() {
    return (2048 - this.frequency) * 2;
  }

  trigger() {
    this.enabled = this.dacEnabled;
    this.length.trigger();
    this.timer = this.periodCycles();
    this.position = 0;
  }

  clockLength() {
    if (this.length.clock()) this.enabled = false;
  }

  step(cycles) {
    if (!this.enabled) return;
    this.timer -= cycles;
    while (this.timer <= 0) {
      this.timer += this.periodCycles();
      this.position = (this.position + 1) & 31;
    }
  }

  currentSample() {
    const byte = this.waveRam[this.position >> 1];
    return (this.position & 1) === 0 ? byte >> 4 : byte & 0x0f;
  }

  output() {
    if (!this.enabled || !this.dacEnabled) return 0;
    const shift = WAVE_VOLUME_SHIFTS[this.volumeCode];
    const value = this.currentSample() >> shift;
    return (value - 7.5) / 7.5;
  }

  snapshot() {
    return {
      enabled: this.enabled,
      dacEnabled: this.dacEnabled,
      volumeCode: this.volumeCode,
      frequency: this.frequency,
      timer: this.timer,
      position: this.position,
      waveRam: new Uint8Array(this.waveRam),
      length: { counter: this.length.counter, enabled: this.length.enabled },
    };
  }

  restore(state) {
    this.enabled = state.enabled;
    this.dacEnabled = state.dacEnabled;
    this.volumeCode = state.volumeCode;
    this.frequency = state.frequency;
    this.timer = state.timer;
    this.position = state.position;
    this.waveRam.set(state.waveRam);
    this.length.counter = state.length.counter;
    this.length.enabled = state.length.enabled;
  }
}

class NoiseChannel {
  constructor() {
    this.envelope = new Envelope();
    this.length = new LengthCounter(64);
    this.reset();
  }

  reset() {
    this.enabled = false;
    this.clockShift = 0;
    this.widthMode = false;
    this.divisorCode = 0;
    this.timer = 0;
    this.lfsr = 0x7fff;
    this.envelope.reset();
    this.length.reset();
  }

  periodCycles() {
    return NOISE_DIVISORS[this.divisorCode] << this.clockShift;
  }

  trigger() {
    this.enabled = this.envelope.dacEnabled;
    this.length.trigger();
    this.timer = this.periodCycles();
    this.lfsr = 0x7fff;
    this.envelope.trigger();
  }

  clockLength() {
    if (this.length.clock()) this.enabled = false;
  }

  clockEnvelope() {
    this.envelope.clock();
  }

  shiftLfsr() {
    const xorBit = (this.lfsr & 1) ^ ((this.lfsr >> 1) & 1);
    this.lfsr = (this.lfsr >> 1) | (xorBit << 14);
    if (this.widthMode) {
      this.lfsr = (this.lfsr & ~(1 << 6)) | (xorBit << 6);
    }
  }

  step(cycles) {
    if (!this.enabled) return;
    this.timer -= cycles;
    while (this.timer <= 0) {
      this.timer += this.periodCycles();
      this.shiftLfsr();
    }
  }

  output() {
    if (!this.enabled || !this.envelope.dacEnabled) return 0;
    const bit = (this.lfsr & 1) === 0 ? 1 : -1;
    return (bit * this.envelope.volume) / 15;
  }

  snapshot() {
    return {
      enabled: this.enabled,
      clockShift: this.clockShift,
      widthMode: this.widthMode,
      divisorCode: this.divisorCode,
      timer: this.timer,
      lfsr: this.lfsr,
      envelope: { ...this.envelope },
      length: { counter: this.length.counter, enabled: this.length.enabled },
    };
  }

  restore(state) {
    Object.assign(this, {
      enabled: state.enabled,
      clockShift: state.clockShift,
      widthMode: state.widthMode,
      divisorCode: state.divisorCode,
      timer: state.timer,
      lfsr: state.lfsr,
    });
    Object.assign(this.envelope, state.envelope);
    this.length.counter = state.length.counter;
    this.length.enabled = state.length.enabled;
  }
}

export class Audio {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate ?? 44100;
    this.clockHz = options.clockHz ?? CLOCK_HZ;
    this.channel1 = new SquareChannel(true);
    this.channel2 = new SquareChannel(false);
    this.channel3 = new WaveChannel();
    this.channel4 = new NoiseChannel();
    this.channels = [this.channel1, this.channel2, this.channel3, this.channel4];
    this.sampleBuffer = [];
    this.reset();
  }

  reset() {
    this.powered = true;
    this.masterVolume = 0x77;
    this.panning = 0xff;
    this.frameSequencerStep = 0;
    this.frameSequencerTimer = 8192;
    this.sampleTimer = 0;
    this.highPassState = 0;
    for (const channel of this.channels) channel.reset();
    this.sampleBuffer.length = 0;
  }

  channelStatus() {
    let status = 0;
    this.channels.forEach((channel, i) => {
      if (channel.enabled) status |= 1 << i;
    });
    return status;
  }

  readRegister(address) {
    if (address >= IO.WAVE_RAM_START && address <= IO.WAVE_RAM_END) {
      return this.channel3.waveRam[address - IO.WAVE_RAM_START];
    }
    switch (address) {
      case IO.CH1_SWEEP:
        return (
          0x80 |
          (this.channel1.sweepPeriod << 4) |
          (this.channel1.sweepNegate ? 0x08 : 0) |
          this.channel1.sweepShift
        );
      case IO.CH1_DUTY: return (this.channel1.duty << 6) | 0x3f;
      case IO.CH1_ENV: return this.channel1.envelope.read();
      case IO.CH1_FREQ_LO: return 0xff;
      case IO.CH1_FREQ_HI:
        return 0xbf | (this.channel1.length.enabled ? 0x40 : 0);
      case IO.CH2_DUTY: return (this.channel2.duty << 6) | 0x3f;
      case IO.CH2_ENV: return this.channel2.envelope.read();
      case IO.CH2_FREQ_LO: return 0xff;
      case IO.CH2_FREQ_HI:
        return 0xbf | (this.channel2.length.enabled ? 0x40 : 0);
      case IO.CH3_DAC: return this.channel3.dacEnabled ? 0xff : 0x7f;
      case IO.CH3_LENGTH: return 0xff;
      case IO.CH3_VOLUME: return (this.channel3.volumeCode << 5) | 0x9f;
      case IO.CH3_FREQ_LO: return 0xff;
      case IO.CH3_FREQ_HI:
        return 0xbf | (this.channel3.length.enabled ? 0x40 : 0);
      case IO.CH4_LENGTH: return 0xff;
      case IO.CH4_ENV: return this.channel4.envelope.read();
      case IO.CH4_POLY:
        return (
          (this.channel4.clockShift << 4) |
          (this.channel4.widthMode ? 0x08 : 0) |
          this.channel4.divisorCode
        );
      case IO.CH4_CTRL:
        return 0xbf | (this.channel4.length.enabled ? 0x40 : 0);
      case IO.MASTER_VOLUME: return this.masterVolume;
      case IO.PANNING: return this.panning;
      case IO.AUDIO_POWER:
        return (this.powered ? 0x80 : 0) | 0x70 | this.channelStatus();
      default: return 0xff;
    }
  }

  writeRegister(address, value) {
    value &= 0xff;
    if (address >= IO.WAVE_RAM_START && address <= IO.WAVE_RAM_END) {
      this.channel3.waveRam[address - IO.WAVE_RAM_START] = value;
      return;
    }
    if (address === IO.AUDIO_POWER) {
      const power = (value & 0x80) !== 0;
      if (!power && this.powered) {
        const wave = new Uint8Array(this.channel3.waveRam);
        for (const channel of this.channels) channel.reset();
        this.channel3.waveRam.set(wave);
        this.masterVolume = 0;
        this.panning = 0;
      }
      this.powered = power;
      return;
    }
    if (!this.powered) return;
    switch (address) {
      case IO.CH1_SWEEP: {
        const ch = this.channel1;
        const wasNegate = ch.sweepNegate;
        ch.sweepPeriod = (value >> 4) & 7;
        ch.sweepNegate = (value & 0x08) !== 0;
        ch.sweepShift = value & 7;
        if (wasNegate && !ch.sweepNegate && ch.negateUsed) {
          ch.enabled = false;
        }
        break;
      }
      case IO.CH1_DUTY:
        this.channel1.duty = (value >> 6) & 3;
        this.channel1.length.load(value & 0x3f);
        break;
      case IO.CH1_ENV:
        this.channel1.envelope.write(value);
        if (!this.channel1.envelope.dacEnabled) this.channel1.enabled = false;
        break;
      case IO.CH1_FREQ_LO:
        this.channel1.frequency =
          (this.channel1.frequency & 0x700) | value;
        break;
      case IO.CH1_FREQ_HI:
        this.writeFrequencyHigh(this.channel1, value);
        break;
      case IO.CH2_DUTY:
        this.channel2.duty = (value >> 6) & 3;
        this.channel2.length.load(value & 0x3f);
        break;
      case IO.CH2_ENV:
        this.channel2.envelope.write(value);
        if (!this.channel2.envelope.dacEnabled) this.channel2.enabled = false;
        break;
      case IO.CH2_FREQ_LO:
        this.channel2.frequency =
          (this.channel2.frequency & 0x700) | value;
        break;
      case IO.CH2_FREQ_HI:
        this.writeFrequencyHigh(this.channel2, value);
        break;
      case IO.CH3_DAC:
        this.channel3.dacEnabled = (value & 0x80) !== 0;
        if (!this.channel3.dacEnabled) this.channel3.enabled = false;
        break;
      case IO.CH3_LENGTH:
        this.channel3.length.load(value);
        break;
      case IO.CH3_VOLUME:
        this.channel3.volumeCode = (value >> 5) & 3;
        break;
      case IO.CH3_FREQ_LO:
        this.channel3.frequency =
          (this.channel3.frequency & 0x700) | value;
        break;
      case IO.CH3_FREQ_HI:
        this.writeFrequencyHigh(this.channel3, value);
        break;
      case IO.CH4_LENGTH:
        this.channel4.length.load(value & 0x3f);
        break;
      case IO.CH4_ENV:
        this.channel4.envelope.write(value);
        if (!this.channel4.envelope.dacEnabled) this.channel4.enabled = false;
        break;
      case IO.CH4_POLY:
        this.channel4.clockShift = (value >> 4) & 0x0f;
        this.channel4.widthMode = (value & 0x08) !== 0;
        this.channel4.divisorCode = value & 7;
        break;
      case IO.CH4_CTRL:
        this.channel4.length.enabled = (value & 0x40) !== 0;
        if ((value & 0x80) !== 0) this.channel4.trigger();
        break;
      case IO.MASTER_VOLUME:
        this.masterVolume = value;
        break;
      case IO.PANNING:
        this.panning = value;
        break;
      default:
        break;
    }
  }

  writeFrequencyHigh(channel, value) {
    channel.frequency = (channel.frequency & 0xff) | ((value & 7) << 8);
    channel.length.enabled = (value & 0x40) !== 0;
    if ((value & 0x80) !== 0) channel.trigger();
  }

  clockFrameSequencer() {
    const step = this.frameSequencerStep;
    if (step % 2 === 0) {
      for (const channel of this.channels) channel.clockLength();
    }
    if (step === 2 || step === 6) {
      this.channel1.clockSweep();
    }
    if (step === 7) {
      this.channel1.clockEnvelope();
      this.channel2.clockEnvelope();
      this.channel4.clockEnvelope();
    }
    this.frameSequencerStep = (step + 1) & 7;
  }

  mixSample() {
    if (!this.powered) return [0, 0];
    const leftVolume = ((this.masterVolume >> 4) & 7) + 1;
    const rightVolume = (this.masterVolume & 7) + 1;
    let left = 0;
    let right = 0;
    this.channels.forEach((channel, i) => {
      const sample = channel.output();
      if ((this.panning & (0x10 << i)) !== 0) left += sample;
      if ((this.panning & (0x01 << i)) !== 0) right += sample;
    });
    left = (left / 4) * (leftVolume / 8);
    right = (right / 4) * (rightVolume / 8);
    return [clamp(left, -1, 1), clamp(right, -1, 1)];
  }

  step(cycles) {
    let remaining = cycles;
    const cyclesPerSample = this.clockHz / this.sampleRate;
    while (remaining > 0) {
      const chunk = Math.min(
        remaining,
        this.frameSequencerTimer,
        Math.max(1, Math.ceil(cyclesPerSample - this.sampleTimer)),
      );
      for (const channel of this.channels) channel.step(chunk);
      this.frameSequencerTimer -= chunk;
      if (this.frameSequencerTimer <= 0) {
        this.frameSequencerTimer += 8192;
        if (this.powered) this.clockFrameSequencer();
      }
      this.sampleTimer += chunk;
      if (this.sampleTimer >= cyclesPerSample) {
        this.sampleTimer -= cyclesPerSample;
        const [left, right] = this.mixSample();
        this.sampleBuffer.push(left, right);
      }
      remaining -= chunk;
    }
  }

  drainSamples() {
    const out = Float32Array.from(this.sampleBuffer);
    this.sampleBuffer.length = 0;
    return out;
  }

  peekSamples() {
    return Float32Array.from(this.sampleBuffer);
  }

  snapshotState() {
    return {
      powered: this.powered,
      masterVolume: this.masterVolume,
      panning: this.panning,
      frameSequencerStep: this.frameSequencerStep,
      frameSequencerTimer: this.frameSequencerTimer,
      sampleTimer: this.sampleTimer,
      channel1: this.channel1.snapshot(),
      channel2: this.channel2.snapshot(),
      channel3: this.channel3.snapshot(),
      channel4: this.channel4.snapshot(),
    };
  }

  restoreState(state) {
    this.powered = state.powered;
    this.masterVolume = state.masterVolume;
    this.panning = state.panning;
    this.frameSequencerStep = state.frameSequencerStep;
    this.frameSequencerTimer = state.frameSequencerTimer;
    this.sampleTimer = state.sampleTimer;
    this.channel1.restore(state.channel1);
    this.channel2.restore(state.channel2);
    this.channel3.restore(state.channel3);
    this.channel4.restore(state.channel4);
    this.sampleBuffer.length = 0;
  }
}

export function frequencyToRegister(hertz, clockHz = CLOCK_HZ) {
  const value = 2048 - Math.round(clockHz / (32 * hertz));
  return clamp(value, 0, 2047);
}

export function registerToFrequency(value, clockHz = CLOCK_HZ) {
  return clockHz / (32 * (2048 - (value & 0x7ff)));
}
