import { AUDIO_SAMPLE_RATE, CPU_CLOCK_HZ, clamp } from "./constants.mjs";
const DUTY_PATTERNS = [
  [0, 0, 0, 0, 0, 0, 0, 1],
  [1, 0, 0, 0, 0, 0, 0, 1],
  [1, 0, 0, 0, 0, 1, 1, 1],
  [0, 1, 1, 1, 1, 1, 1, 0],
];
const NOISE_DIVISORS = [8, 16, 32, 48, 64, 80, 96, 112];
class Envelope {
  constructor() {
    this.initialVolume = 0;
    this.addMode = false;
    this.period = 0;
    this.volume = 0;
    this.timer = 0;
  }
  writeRegister(value) {
    this.initialVolume = (value >> 4) & 0x0f;
    this.addMode = (value & 0x08) !== 0;
    this.period = value & 7;
  }
  readRegister() {
    return (this.initialVolume << 4) | (this.addMode ? 0x08 : 0) | this.period;
  }
  dacEnabled() {
    return this.initialVolume !== 0 || this.addMode;
  }
  trigger() {
    this.volume = this.initialVolume;
    this.timer = this.period === 0 ? 8 : this.period;
  }
  step() {
    if (this.period === 0) return;
    this.timer -= 1;
    if (this.timer > 0) return;
    this.timer = this.period;
    if (this.addMode && this.volume < 15) this.volume += 1;
    if (!this.addMode && this.volume > 0) this.volume -= 1;
  }
  serialize() {
    return {
      initialVolume: this.initialVolume,
      addMode: this.addMode,
      period: this.period,
      volume: this.volume,
      timer: this.timer,
    };
  }
  deserialize(state) {
    this.initialVolume = state.initialVolume & 0x0f;
    this.addMode = Boolean(state.addMode);
    this.period = state.period & 7;
    this.volume = state.volume & 0x0f;
    this.timer = state.timer | 0;
  }
}
class LengthCounter {
  constructor(maxLength) {
    this.maxLength = maxLength;
    this.length = 0;
    this.enabled = false;
  }
  load(value) {
    this.length = this.maxLength - (value & (this.maxLength - 1));
  }
  trigger() {
    if (this.length === 0) this.length = this.maxLength;
  }
  step() {
    if (!this.enabled || this.length === 0) return false;
    this.length -= 1;
    return this.length === 0;
  }
  serialize() {
    return { length: this.length, enabled: this.enabled };
  }
  deserialize(state) {
    this.length = state.length | 0;
    this.enabled = Boolean(state.enabled);
  }
}
export class SquareChannel {
  constructor(withSweep) {
    this.withSweep = withSweep;
    this.enabled = false;
    this.dacEnabled = false;
    this.duty = 0;
    this.dutyPosition = 0;
    this.frequency = 0;
    this.timer = 0;
    this.envelope = new Envelope();
    this.lengthCounter = new LengthCounter(64);
    this.sweepPeriod = 0;
    this.sweepNegate = false;
    this.sweepShift = 0;
    this.sweepTimer = 0;
    this.shadowFrequency = 0;
    this.sweepEnabled = false;
    this.sweepNegatedUsed = false;
  }
  writeSweep(value) {
    if (!this.withSweep) return;
    const wasNegate = this.sweepNegate;
    this.sweepPeriod = (value >> 4) & 7;
    this.sweepNegate = (value & 0x08) !== 0;
    this.sweepShift = value & 7;
    if (wasNegate && !this.sweepNegate && this.sweepNegatedUsed) {
      this.enabled = false;
    }
  }
  readSweep() {
    return 0x80 | (this.sweepPeriod << 4) | (this.sweepNegate ? 0x08 : 0) | this.sweepShift;
  }
  writeDutyAndLength(value) {
    this.duty = (value >> 6) & 3;
    this.lengthCounter.load(value & 0x3f);
  }
  readDuty() {
    return (this.duty << 6) | 0x3f;
  }
  writeEnvelope(value) {
    this.envelope.writeRegister(value);
    this.dacEnabled = this.envelope.dacEnabled();
    if (!this.dacEnabled) this.enabled = false;
  }
  writeFrequencyLow(value) {
    this.frequency = (this.frequency & 0x700) | (value & 0xff);
  }
  writeFrequencyHigh(value) {
    this.frequency = (this.frequency & 0xff) | ((value & 7) << 8);
    this.lengthCounter.enabled = (value & 0x40) !== 0;
    if (value & 0x80) this.trigger();
  }
  trigger() {
    this.enabled = this.dacEnabled;
    this.lengthCounter.trigger();
    this.timer = (2048 - this.frequency) * 4;
    this.envelope.trigger();
    this.shadowFrequency = this.frequency;
    this.sweepTimer = this.sweepPeriod === 0 ? 8 : this.sweepPeriod;
    this.sweepEnabled = this.sweepPeriod !== 0 || this.sweepShift !== 0;
    this.sweepNegatedUsed = false;
    if (this.sweepShift !== 0) this.calculateSweep(true);
  }
  calculateSweep(checkOnly = false) {
    const delta = this.shadowFrequency >> this.sweepShift;
    let next;
    if (this.sweepNegate) {
      next = this.shadowFrequency - delta;
      this.sweepNegatedUsed = true;
    } else {
      next = this.shadowFrequency + delta;
    }
    if (next > 2047) {
      this.enabled = false;
      return this.shadowFrequency;
    }
    if (!checkOnly && this.sweepShift !== 0) {
      this.shadowFrequency = next;
      this.frequency = next;
    }
    return next;
  }
  stepSweep() {
    if (!this.withSweep) return;
    this.sweepTimer -= 1;
    if (this.sweepTimer > 0) return;
    this.sweepTimer = this.sweepPeriod === 0 ? 8 : this.sweepPeriod;
    if (this.sweepEnabled && this.sweepPeriod !== 0) {
      this.calculateSweep(false);
      this.calculateSweep(true);
    }
  }
  stepLength() {
    if (this.lengthCounter.step()) this.enabled = false;
  }
  stepEnvelope() {
    this.envelope.step();
  }
  stepTimer(cycles) {
    if (!this.enabled) return;
    this.timer -= cycles;
    while (this.timer <= 0) {
      this.timer += Math.max(4, (2048 - this.frequency) * 4);
      this.dutyPosition = (this.dutyPosition + 1) & 7;
    }
  }
  output() {
    if (!this.enabled || !this.dacEnabled) return 0;
    const high = DUTY_PATTERNS[this.duty][this.dutyPosition];
    return high ? this.envelope.volume : 0;
  }
  frequencyHz() {
    return 131072 / (2048 - this.frequency);
  }
  serialize() {
    return {
      enabled: this.enabled,
      dacEnabled: this.dacEnabled,
      duty: this.duty,
      dutyPosition: this.dutyPosition,
      frequency: this.frequency,
      timer: this.timer,
      envelope: this.envelope.serialize(),
      length: this.lengthCounter.serialize(),
      sweepPeriod: this.sweepPeriod,
      sweepNegate: this.sweepNegate,
      sweepShift: this.sweepShift,
      sweepTimer: this.sweepTimer,
      shadowFrequency: this.shadowFrequency,
      sweepEnabled: this.sweepEnabled,
    };
  }
  deserialize(state) {
    this.enabled = Boolean(state.enabled);
    this.dacEnabled = Boolean(state.dacEnabled);
    this.duty = state.duty & 3;
    this.dutyPosition = state.dutyPosition & 7;
    this.frequency = state.frequency & 0x7ff;
    this.timer = state.timer | 0;
    this.envelope.deserialize(state.envelope);
    this.lengthCounter.deserialize(state.length);
    this.sweepPeriod = state.sweepPeriod & 7;
    this.sweepNegate = Boolean(state.sweepNegate);
    this.sweepShift = state.sweepShift & 7;
    this.sweepTimer = state.sweepTimer | 0;
    this.shadowFrequency = state.shadowFrequency & 0x7ff;
    this.sweepEnabled = Boolean(state.sweepEnabled);
  }
}
export class WaveChannel {
  constructor() {
    this.enabled = false;
    this.dacEnabled = false;
    this.lengthCounter = new LengthCounter(256);
    this.volumeCode = 0;
    this.frequency = 0;
    this.timer = 0;
    this.position = 0;
    this.waveRam = new Uint8Array(16);
    this.currentSample = 0;
    const defaultWave = [0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef];
    for (let i = 0; i < 16; i += 1) this.waveRam[i] = defaultWave[i % 8];
  }
  writeDac(value) {
    this.dacEnabled = (value & 0x80) !== 0;
    if (!this.dacEnabled) this.enabled = false;
  }
  writeLength(value) {
    this.lengthCounter.load(value);
  }
  writeVolume(value) {
    this.volumeCode = (value >> 5) & 3;
  }
  readVolume() {
    return 0x9f | (this.volumeCode << 5);
  }
  writeFrequencyLow(value) {
    this.frequency = (this.frequency & 0x700) | (value & 0xff);
  }
  writeFrequencyHigh(value) {
    this.frequency = (this.frequency & 0xff) | ((value & 7) << 8);
    this.lengthCounter.enabled = (value & 0x40) !== 0;
    if (value & 0x80) this.trigger();
  }
  trigger() {
    this.enabled = this.dacEnabled;
    this.lengthCounter.trigger();
    this.timer = (2048 - this.frequency) * 2;
    this.position = 0;
  }
  stepLength() {
    if (this.lengthCounter.step()) this.enabled = false;
  }
  stepTimer(cycles) {
    if (!this.enabled) return;
    this.timer -= cycles;
    while (this.timer <= 0) {
      this.timer += Math.max(2, (2048 - this.frequency) * 2);
      this.position = (this.position + 1) & 31;
      const byte = this.waveRam[this.position >> 1];
      this.currentSample = this.position & 1 ? byte & 0x0f : (byte >> 4) & 0x0f;
    }
  }
  output() {
    if (!this.enabled || !this.dacEnabled) return 0;
    if (this.volumeCode === 0) return 0;
    return this.currentSample >> (this.volumeCode - 1);
  }
  frequencyHz() {
    return 65536 / (2048 - this.frequency);
  }
  readWaveRam(index) {
    return this.waveRam[index & 0x0f];
  }
  writeWaveRam(index, value) {
    this.waveRam[index & 0x0f] = value & 0xff;
  }
  serialize() {
    return {
      enabled: this.enabled,
      dacEnabled: this.dacEnabled,
      length: this.lengthCounter.serialize(),
      volumeCode: this.volumeCode,
      frequency: this.frequency,
      timer: this.timer,
      position: this.position,
      waveRam: new Uint8Array(this.waveRam),
      currentSample: this.currentSample,
    };
  }
  deserialize(state) {
    this.enabled = Boolean(state.enabled);
    this.dacEnabled = Boolean(state.dacEnabled);
    this.lengthCounter.deserialize(state.length);
    this.volumeCode = state.volumeCode & 3;
    this.frequency = state.frequency & 0x7ff;
    this.timer = state.timer | 0;
    this.position = state.position & 31;
    this.waveRam.set(state.waveRam.subarray(0, 16));
    this.currentSample = state.currentSample & 0x0f;
  }
}
export class NoiseChannel {
  constructor() {
    this.enabled = false;
    this.dacEnabled = false;
    this.lengthCounter = new LengthCounter(64);
    this.envelope = new Envelope();
    this.clockShift = 0;
    this.widthMode = false;
    this.divisorCode = 0;
    this.timer = 0;
    this.lfsr = 0x7fff;
  }
  writeLength(value) {
    this.lengthCounter.load(value & 0x3f);
  }
  writeEnvelope(value) {
    this.envelope.writeRegister(value);
    this.dacEnabled = this.envelope.dacEnabled();
    if (!this.dacEnabled) this.enabled = false;
  }
  writePolynomial(value) {
    this.clockShift = (value >> 4) & 0x0f;
    this.widthMode = (value & 0x08) !== 0;
    this.divisorCode = value & 7;
  }
  readPolynomial() {
    return (this.clockShift << 4) | (this.widthMode ? 0x08 : 0) | this.divisorCode;
  }
  writeControl(value) {
    this.lengthCounter.enabled = (value & 0x40) !== 0;
    if (value & 0x80) this.trigger();
  }
  trigger() {
    this.enabled = this.dacEnabled;
    this.lengthCounter.trigger();
    this.envelope.trigger();
    this.lfsr = 0x7fff;
    this.timer = this.periodCycles();
  }
  periodCycles() {
    return NOISE_DIVISORS[this.divisorCode] << this.clockShift;
  }
  stepLength() {
    if (this.lengthCounter.step()) this.enabled = false;
  }
  stepEnvelope() {
    this.envelope.step();
  }
  stepTimer(cycles) {
    if (!this.enabled) return;
    this.timer -= cycles;
    while (this.timer <= 0) {
      this.timer += Math.max(8, this.periodCycles());
      const xorBit = (this.lfsr & 1) ^ ((this.lfsr >> 1) & 1);
      this.lfsr = (this.lfsr >> 1) | (xorBit << 14);
      if (this.widthMode) {
        this.lfsr = (this.lfsr & ~(1 << 6)) | (xorBit << 6);
      }
    }
  }
  output() {
    if (!this.enabled || !this.dacEnabled) return 0;
    return (this.lfsr & 1) === 0 ? this.envelope.volume : 0;
  }
  serialize() {
    return {
      enabled: this.enabled,
      dacEnabled: this.dacEnabled,
      length: this.lengthCounter.serialize(),
      envelope: this.envelope.serialize(),
      clockShift: this.clockShift,
      widthMode: this.widthMode,
      divisorCode: this.divisorCode,
      timer: this.timer,
      lfsr: this.lfsr,
    };
  }
  deserialize(state) {
    this.enabled = Boolean(state.enabled);
    this.dacEnabled = Boolean(state.dacEnabled);
    this.lengthCounter.deserialize(state.length);
    this.envelope.deserialize(state.envelope);
    this.clockShift = state.clockShift & 0x0f;
    this.widthMode = Boolean(state.widthMode);
    this.divisorCode = state.divisorCode & 7;
    this.timer = state.timer | 0;
    this.lfsr = state.lfsr & 0x7fff;
  }
}
export class Audio {
  constructor(sampleRate = AUDIO_SAMPLE_RATE) {
    this.sampleRate = sampleRate;
    this.channel1 = new SquareChannel(true);
    this.channel2 = new SquareChannel(false);
    this.channel3 = new WaveChannel();
    this.channel4 = new NoiseChannel();
    this.channels = [this.channel1, this.channel2, this.channel3, this.channel4];
    this.powered = true;
    this.masterVolumeLeft = 7;
    this.masterVolumeRight = 7;
    this.vinLeft = false;
    this.vinRight = false;
    this.panning = 0xff;
    this.frameSequencerTimer = 0;
    this.frameSequencerStep = 0;
    this.sampleAccumulator = 0;
    this.samples = [];
    this.maxBufferedSamples = sampleRate * 2;
    this.highPassLeft = 0;
    this.highPassRight = 0;
    this.previousLeft = 0;
    this.previousRight = 0;
    this.totalSamplesGenerated = 0;
  }
  reset() {
    const fresh = new Audio(this.sampleRate);
    this.channel1 = fresh.channel1;
    this.channel2 = fresh.channel2;
    this.channel3 = fresh.channel3;
    this.channel4 = fresh.channel4;
    this.channels = [this.channel1, this.channel2, this.channel3, this.channel4];
    this.powered = true;
    this.masterVolumeLeft = 7;
    this.masterVolumeRight = 7;
    this.panning = 0xff;
    this.frameSequencerTimer = 0;
    this.frameSequencerStep = 0;
    this.sampleAccumulator = 0;
    this.samples = [];
    this.highPassLeft = 0;
    this.highPassRight = 0;
    this.previousLeft = 0;
    this.previousRight = 0;
    this.totalSamplesGenerated = 0;
  }
  readRegister(address) {
    if (address >= 0xff30 && address <= 0xff3f) {
      return this.channel3.readWaveRam(address - 0xff30);
    }
    switch (address) {
      case 0xff10: return this.channel1.readSweep();
      case 0xff11: return this.channel1.readDuty();
      case 0xff12: return this.channel1.envelope.readRegister();
      case 0xff13: return 0xff;
      case 0xff14: return this.channel1.lengthCounter.enabled ? 0xbf : 0xff;
      case 0xff15: return 0xff;
      case 0xff16: return this.channel2.readDuty();
      case 0xff17: return this.channel2.envelope.readRegister();
      case 0xff18: return 0xff;
      case 0xff19: return this.channel2.lengthCounter.enabled ? 0xbf : 0xff;
      case 0xff1a: return this.channel3.dacEnabled ? 0xff : 0x7f;
      case 0xff1b: return 0xff;
      case 0xff1c: return this.channel3.readVolume();
      case 0xff1d: return 0xff;
      case 0xff1e: return this.channel3.lengthCounter.enabled ? 0xbf : 0xff;
      case 0xff1f: return 0xff;
      case 0xff20: return 0xff;
      case 0xff21: return this.channel4.envelope.readRegister();
      case 0xff22: return this.channel4.readPolynomial();
      case 0xff23: return this.channel4.lengthCounter.enabled ? 0xbf : 0xff;
      case 0xff24: return this.readMasterVolume();
      case 0xff25: return this.panning;
      case 0xff26: return this.readStatus();
      default: return 0xff;
    }
  }
  readMasterVolume() {
    return (this.vinLeft ? 0x80 : 0)
      | (this.masterVolumeLeft << 4)
      | (this.vinRight ? 0x08 : 0)
      | this.masterVolumeRight;
  }
  readStatus() {
    let status = 0x70;
    if (this.powered) status |= 0x80;
    for (let i = 0; i < 4; i += 1) {
      if (this.channels[i].enabled) status |= 1 << i;
    }
    return status;
  }
  writeRegister(address, value) {
    const byte = value & 0xff;
    if (address >= 0xff30 && address <= 0xff3f) {
      this.channel3.writeWaveRam(address - 0xff30, byte);
      return;
    }
    if (address === 0xff26) {
      this.writePower(byte);
      return;
    }
    if (!this.powered) {
      if (address === 0xff11) this.channel1.lengthCounter.load(byte & 0x3f);
      if (address === 0xff16) this.channel2.lengthCounter.load(byte & 0x3f);
      if (address === 0xff1b) this.channel3.writeLength(byte);
      if (address === 0xff20) this.channel4.writeLength(byte);
      return;
    }
    switch (address) {
      case 0xff10: this.channel1.writeSweep(byte); break;
      case 0xff11: this.channel1.writeDutyAndLength(byte); break;
      case 0xff12: this.channel1.writeEnvelope(byte); break;
      case 0xff13: this.channel1.writeFrequencyLow(byte); break;
      case 0xff14: this.channel1.writeFrequencyHigh(byte); break;
      case 0xff16: this.channel2.writeDutyAndLength(byte); break;
      case 0xff17: this.channel2.writeEnvelope(byte); break;
      case 0xff18: this.channel2.writeFrequencyLow(byte); break;
      case 0xff19: this.channel2.writeFrequencyHigh(byte); break;
      case 0xff1a: this.channel3.writeDac(byte); break;
      case 0xff1b: this.channel3.writeLength(byte); break;
      case 0xff1c: this.channel3.writeVolume(byte); break;
      case 0xff1d: this.channel3.writeFrequencyLow(byte); break;
      case 0xff1e: this.channel3.writeFrequencyHigh(byte); break;
      case 0xff20: this.channel4.writeLength(byte); break;
      case 0xff21: this.channel4.writeEnvelope(byte); break;
      case 0xff22: this.channel4.writePolynomial(byte); break;
      case 0xff23: this.channel4.writeControl(byte); break;
      case 0xff24: this.writeMasterVolume(byte); break;
      case 0xff25: this.panning = byte; break;
      default: break;
    }
  }
  writeMasterVolume(byte) {
    this.vinLeft = (byte & 0x80) !== 0;
    this.masterVolumeLeft = (byte >> 4) & 7;
    this.vinRight = (byte & 0x08) !== 0;
    this.masterVolumeRight = byte & 7;
  }
  writePower(byte) {
    const nextPowered = (byte & 0x80) !== 0;
    if (this.powered && !nextPowered) {
      const waveRam = new Uint8Array(this.channel3.waveRam);
      this.reset();
      this.channel3.waveRam.set(waveRam);
      this.powered = false;
    } else if (!this.powered && nextPowered) {
      this.powered = true;
      this.frameSequencerStep = 0;
      this.frameSequencerTimer = 0;
    }
  }
  stepFrameSequencer(cycles) {
    this.frameSequencerTimer += cycles;
    const period = CPU_CLOCK_HZ / 512;
    while (this.frameSequencerTimer >= period) {
      this.frameSequencerTimer -= period;
      const step = this.frameSequencerStep;
      if (step % 2 === 0) {
        for (const channel of this.channels) channel.stepLength();
      }
      if (step === 2 || step === 6) this.channel1.stepSweep();
      if (step === 7) {
        this.channel1.stepEnvelope();
        this.channel2.stepEnvelope();
        this.channel4.stepEnvelope();
      }
      this.frameSequencerStep = (this.frameSequencerStep + 1) & 7;
    }
  }
  mixSample() {
    if (!this.powered) return [0, 0];
    const outputs = this.channels.map((channel) => channel.output() / 15);
    let left = 0;
    let right = 0;
    let leftCount = 0;
    let rightCount = 0;
    for (let i = 0; i < 4; i += 1) {
      if (this.panning & (0x10 << i)) {
        left += outputs[i];
        leftCount += 1;
      }
      if (this.panning & (1 << i)) {
        right += outputs[i];
        rightCount += 1;
      }
    }
    const leftGain = (this.masterVolumeLeft + 1) / 8;
    const rightGain = (this.masterVolumeRight + 1) / 8;
    left = leftCount ? (left / 4) * leftGain : 0;
    right = rightCount ? (right / 4) * rightGain : 0;
    return [clamp(left * 2 - 0.25, -1, 1), clamp(right * 2 - 0.25, -1, 1)];
  }
  step(cycles) {
    if (this.powered) {
      this.stepFrameSequencer(cycles);
      for (const channel of this.channels) channel.stepTimer(cycles);
    }
    const cyclesPerSample = CPU_CLOCK_HZ / this.sampleRate;
    this.sampleAccumulator += cycles;
    while (this.sampleAccumulator >= cyclesPerSample) {
      this.sampleAccumulator -= cyclesPerSample;
      const [rawLeft, rawRight] = this.mixSample();
      this.highPassLeft = rawLeft - this.previousLeft + 0.996 * this.highPassLeft;
      this.highPassRight = rawRight - this.previousRight + 0.996 * this.highPassRight;
      this.previousLeft = rawLeft;
      this.previousRight = rawRight;
      this.samples.push(clamp(this.highPassLeft, -1, 1));
      this.samples.push(clamp(this.highPassRight, -1, 1));
      this.totalSamplesGenerated += 1;
      if (this.samples.length > this.maxBufferedSamples * 2) {
        this.samples.splice(0, this.samples.length - this.maxBufferedSamples * 2);
      }
    }
  }
  drainSamples(maxFrames = Infinity) {
    const frames = Math.min(Math.floor(this.samples.length / 2), maxFrames);
    const out = new Float32Array(this.samples.splice(0, frames * 2));
    return out;
  }
  bufferedFrames() {
    return Math.floor(this.samples.length / 2);
  }
  encodeWav(interleaved) {
    const frames = Math.floor(interleaved.length / 2);
    const dataBytes = frames * 4;
    const buffer = new ArrayBuffer(44 + dataBytes);
    const view = new DataView(buffer);
    const writeText = (offset, text) => {
      for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
    };
    writeText(0, "RIFF");
    view.setUint32(4, 36 + dataBytes, true);
    writeText(8, "WAVE");
    writeText(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 2, true);
    view.setUint32(24, this.sampleRate, true);
    view.setUint32(28, this.sampleRate * 4, true);
    view.setUint16(32, 4, true);
    view.setUint16(34, 16, true);
    writeText(36, "data");
    view.setUint32(40, dataBytes, true);
    for (let i = 0; i < frames * 2; i += 1) {
      const sample = clamp(interleaved[i], -1, 1);
      view.setInt16(44 + i * 2, Math.round(sample * 32767), true);
    }
    return new Uint8Array(buffer);
  }
  serialize() {
    return {
      powered: this.powered,
      masterVolumeLeft: this.masterVolumeLeft,
      masterVolumeRight: this.masterVolumeRight,
      vinLeft: this.vinLeft,
      vinRight: this.vinRight,
      panning: this.panning,
      frameSequencerTimer: this.frameSequencerTimer,
      frameSequencerStep: this.frameSequencerStep,
      sampleAccumulator: this.sampleAccumulator,
      channel1: this.channel1.serialize(),
      channel2: this.channel2.serialize(),
      channel3: this.channel3.serialize(),
      channel4: this.channel4.serialize(),
      totalSamplesGenerated: this.totalSamplesGenerated,
    };
  }
  deserialize(state) {
    this.powered = Boolean(state.powered);
    this.masterVolumeLeft = state.masterVolumeLeft & 7;
    this.masterVolumeRight = state.masterVolumeRight & 7;
    this.vinLeft = Boolean(state.vinLeft);
    this.vinRight = Boolean(state.vinRight);
    this.panning = state.panning & 0xff;
    this.frameSequencerTimer = state.frameSequencerTimer | 0;
    this.frameSequencerStep = state.frameSequencerStep & 7;
    this.sampleAccumulator = Number(state.sampleAccumulator) || 0;
    this.channel1.deserialize(state.channel1);
    this.channel2.deserialize(state.channel2);
    this.channel3.deserialize(state.channel3);
    this.channel4.deserialize(state.channel4);
    this.totalSamplesGenerated = state.totalSamplesGenerated | 0;
    this.samples = [];
  }
}
