import { IO_REG } from "./memory.mjs";
export const CPU_FREQUENCY = 16777216;
export const DEFAULT_SAMPLE_RATE = 32768;
const DUTY_PATTERNS = [
  [0, 0, 0, 0, 0, 0, 0, 1],
  [1, 0, 0, 0, 0, 0, 0, 1],
  [1, 0, 0, 0, 0, 1, 1, 1],
  [0, 1, 1, 1, 1, 1, 1, 0],
];
export function dutyPattern(index) {
  return DUTY_PATTERNS[index & 3].slice();
}
export class Envelope {
  constructor() {
    this.initialVolume = 0;
    this.direction = 0;
    this.stepTime = 0;
    this.volume = 0;
    this.timer = 0;
  }
  configure(value) {
    this.stepTime = value & 7;
    this.direction = (value >> 3) & 1;
    this.initialVolume = (value >> 4) & 15;
  }
  trigger() {
    this.volume = this.initialVolume;
    this.timer = this.stepTime;
  }
  step() {
    if (this.stepTime === 0) return;
    this.timer--;
    if (this.timer > 0) return;
    this.timer = this.stepTime;
    if (this.direction === 1) {
      if (this.volume < 15) this.volume++;
    } else {
      if (this.volume > 0) this.volume--;
    }
  }
  snapshot() {
    return {
      initialVolume: this.initialVolume,
      direction: this.direction,
      stepTime: this.stepTime,
      volume: this.volume,
      timer: this.timer,
    };
  }
  restore(snapshot) {
    if (!snapshot) return;
    this.initialVolume = snapshot.initialVolume || 0;
    this.direction = snapshot.direction || 0;
    this.stepTime = snapshot.stepTime || 0;
    this.volume = snapshot.volume || 0;
    this.timer = snapshot.timer || 0;
  }
}
export class SquareChannel {
  constructor(hasSweep) {
    this.hasSweep = hasSweep;
    this.enabled = false;
    this.dacEnabled = false;
    this.duty = 0;
    this.length = 0;
    this.lengthEnabled = false;
    this.frequencyRegister = 0;
    this.phase = 0;
    this.dutyPosition = 0;
    this.envelope = new Envelope();
    this.sweepShift = 0;
    this.sweepDirection = 0;
    this.sweepTime = 0;
    this.sweepTimer = 0;
    this.shadowFrequency = 0;
    this.sweepEnabled = false;
  }
  frequencyHz() {
    if (this.frequencyRegister >= 2048) return 0;
    return 131072 / (2048 - this.frequencyRegister);
  }
  writeSweep(value) {
    this.sweepShift = value & 7;
    this.sweepDirection = (value >> 3) & 1;
    this.sweepTime = (value >> 4) & 7;
  }
  writeDutyLengthEnvelope(value) {
    const lengthLoad = value & 0x3f;
    this.length = 64 - lengthLoad;
    this.duty = (value >> 6) & 3;
    const envelopeValue = (value >> 8) & 0xff;
    this.envelope.configure(envelopeValue);
    this.dacEnabled = (envelopeValue & 0xf8) !== 0;
    if (!this.dacEnabled) this.enabled = false;
  }
  writeFrequencyControl(value) {
    this.frequencyRegister = value & 0x7ff;
    this.lengthEnabled = ((value >> 14) & 1) === 1;
    if ((value >> 15) & 1) {
      this.trigger();
    }
  }
  trigger() {
    this.enabled = this.dacEnabled;
    if (this.length === 0) this.length = 64;
    this.envelope.trigger();
    this.phase = 0;
    this.shadowFrequency = this.frequencyRegister;
    this.sweepTimer = this.sweepTime || 8;
    this.sweepEnabled = this.sweepTime !== 0 || this.sweepShift !== 0;
    if (this.sweepShift !== 0) {
      this.calculateSweepFrequency();
    }
  }
  calculateSweepFrequency() {
    const delta = this.shadowFrequency >> this.sweepShift;
    let next;
    if (this.sweepDirection) {
      next = this.shadowFrequency - delta;
    } else {
      next = this.shadowFrequency + delta;
    }
    if (next > 2047) {
      this.enabled = false;
    }
    return next;
  }
  stepSweep() {
    if (!this.hasSweep) return;
    if (!this.sweepEnabled) return;
    this.sweepTimer--;
    if (this.sweepTimer > 0) return;
    this.sweepTimer = this.sweepTime || 8;
    if (this.sweepTime === 0) return;
    const next = this.calculateSweepFrequency();
    if (next <= 2047 && this.sweepShift !== 0) {
      this.shadowFrequency = next;
      this.frequencyRegister = next;
      this.calculateSweepFrequency();
    }
  }
  stepLength() {
    if (!this.lengthEnabled) return;
    if (this.length > 0) {
      this.length--;
      if (this.length === 0) this.enabled = false;
    }
  }
  advance(cycles) {
    if (!this.enabled) return;
    const hz = this.frequencyHz();
    if (hz <= 0) return;
    const cyclesPerStep = CPU_FREQUENCY / (hz * 8);
    this.phase += cycles;
    while (this.phase >= cyclesPerStep) {
      this.phase -= cyclesPerStep;
      this.dutyPosition = (this.dutyPosition + 1) & 7;
    }
  }
  output() {
    if (!this.enabled || !this.dacEnabled) return 0;
    const pattern = DUTY_PATTERNS[this.duty & 3];
    const level = pattern[this.dutyPosition] ? 1 : -1;
    return (level * this.envelope.volume) / 15;
  }
  snapshot() {
    return {
      enabled: this.enabled,
      dacEnabled: this.dacEnabled,
      duty: this.duty,
      length: this.length,
      lengthEnabled: this.lengthEnabled,
      frequencyRegister: this.frequencyRegister,
      phase: this.phase,
      dutyPosition: this.dutyPosition,
      envelope: this.envelope.snapshot(),
      sweepShift: this.sweepShift,
      sweepDirection: this.sweepDirection,
      sweepTime: this.sweepTime,
    };
  }
  restore(snapshot) {
    if (!snapshot) return;
    this.enabled = !!snapshot.enabled;
    this.dacEnabled = !!snapshot.dacEnabled;
    this.duty = snapshot.duty || 0;
    this.length = snapshot.length || 0;
    this.lengthEnabled = !!snapshot.lengthEnabled;
    this.frequencyRegister = snapshot.frequencyRegister || 0;
    this.phase = snapshot.phase || 0;
    this.dutyPosition = snapshot.dutyPosition || 0;
    this.envelope.restore(snapshot.envelope);
    this.sweepShift = snapshot.sweepShift || 0;
    this.sweepDirection = snapshot.sweepDirection || 0;
    this.sweepTime = snapshot.sweepTime || 0;
  }
}
export class WaveChannel {
  constructor() {
    this.enabled = false;
    this.dacEnabled = false;
    this.bank = 0;
    this.bankMode = 0;
    this.length = 0;
    this.lengthEnabled = false;
    this.volumeCode = 0;
    this.forceVolume75 = false;
    this.frequencyRegister = 0;
    this.position = 0;
    this.phase = 0;
    this.waveRam = new Uint8Array(32);
  }
  frequencyHz() {
    if (this.frequencyRegister >= 2048) return 0;
    return 2097152 / (2048 - this.frequencyRegister);
  }
  writeControl(value) {
    this.bankMode = (value >> 5) & 1;
    this.bank = (value >> 6) & 1;
    this.dacEnabled = ((value >> 7) & 1) === 1;
    if (!this.dacEnabled) this.enabled = false;
  }
  writeLengthVolume(value) {
    this.length = 256 - (value & 0xff);
    this.volumeCode = (value >> 13) & 3;
    this.forceVolume75 = ((value >> 15) & 1) === 1;
  }
  writeFrequencyControl(value) {
    this.frequencyRegister = value & 0x7ff;
    this.lengthEnabled = ((value >> 14) & 1) === 1;
    if ((value >> 15) & 1) this.trigger();
  }
  trigger() {
    this.enabled = this.dacEnabled;
    if (this.length === 0) this.length = 256;
    this.position = 0;
    this.phase = 0;
  }
  stepLength() {
    if (!this.lengthEnabled) return;
    if (this.length > 0) {
      this.length--;
      if (this.length === 0) this.enabled = false;
    }
  }
  writeWaveRam(offset, value) {
    const bankOffset = this.bankMode ? 0 : (1 - this.bank) * 16;
    if (offset >= 0 && offset < 16) {
      this.waveRam[bankOffset + offset] = value & 0xff;
    }
  }
  readWaveRam(offset) {
    const bankOffset = this.bankMode ? 0 : (1 - this.bank) * 16;
    if (offset < 0 || offset >= 16) return 0;
    return this.waveRam[bankOffset + offset];
  }
  sampleAt(position) {
    const totalSamples = this.bankMode ? 64 : 32;
    const pos = ((position % totalSamples) + totalSamples) % totalSamples;
    const bankOffset = this.bankMode ? 0 : this.bank * 16;
    const byteIndex = bankOffset + Math.floor(pos / 2);
    const packed = this.waveRam[byteIndex & 31];
    if (pos % 2 === 0) return (packed >> 4) & 15;
    return packed & 15;
  }
  advance(cycles) {
    if (!this.enabled) return;
    const hz = this.frequencyHz();
    if (hz <= 0) return;
    const cyclesPerSample = CPU_FREQUENCY / hz;
    this.phase += cycles;
    while (this.phase >= cyclesPerSample) {
      this.phase -= cyclesPerSample;
      this.position++;
      const total = this.bankMode ? 64 : 32;
      if (this.position >= total) this.position = 0;
    }
  }
  output() {
    if (!this.enabled || !this.dacEnabled) return 0;
    const raw = this.sampleAt(this.position);
    let scale = 0;
    if (this.volumeCode === 1) scale = 1;
    if (this.volumeCode === 2) scale = 0.5;
    if (this.volumeCode === 3) scale = 0.25;
    if (this.forceVolume75) scale = 0.75;
    return ((raw - 7.5) / 7.5) * scale;
  }
  snapshot() {
    return {
      enabled: this.enabled,
      dacEnabled: this.dacEnabled,
      bank: this.bank,
      bankMode: this.bankMode,
      length: this.length,
      lengthEnabled: this.lengthEnabled,
      volumeCode: this.volumeCode,
      forceVolume75: this.forceVolume75,
      frequencyRegister: this.frequencyRegister,
      position: this.position,
      waveRam: Array.from(this.waveRam),
    };
  }
  restore(snapshot) {
    if (!snapshot) return;
    this.enabled = !!snapshot.enabled;
    this.dacEnabled = !!snapshot.dacEnabled;
    this.bank = snapshot.bank || 0;
    this.bankMode = snapshot.bankMode || 0;
    this.length = snapshot.length || 0;
    this.lengthEnabled = !!snapshot.lengthEnabled;
    this.volumeCode = snapshot.volumeCode || 0;
    this.forceVolume75 = !!snapshot.forceVolume75;
    this.frequencyRegister = snapshot.frequencyRegister || 0;
    this.position = snapshot.position || 0;
    if (snapshot.waveRam) this.waveRam.set(snapshot.waveRam.slice(0, 32));
  }
}
export class NoiseChannel {
  constructor() {
    this.enabled = false;
    this.dacEnabled = false;
    this.length = 0;
    this.lengthEnabled = false;
    this.envelope = new Envelope();
    this.divisorCode = 0;
    this.widthMode = 0;
    this.shiftClock = 0;
    this.lfsr = 0x7fff;
    this.phase = 0;
  }
  writeLengthEnvelope(value) {
    this.length = 64 - (value & 0x3f);
    const envelopeValue = (value >> 8) & 0xff;
    this.envelope.configure(envelopeValue);
    this.dacEnabled = (envelopeValue & 0xf8) !== 0;
    if (!this.dacEnabled) this.enabled = false;
  }
  writeControl(value) {
    this.divisorCode = value & 7;
    this.widthMode = (value >> 3) & 1;
    this.shiftClock = (value >> 4) & 15;
    this.lengthEnabled = ((value >> 14) & 1) === 1;
    if ((value >> 15) & 1) this.trigger();
  }
  trigger() {
    this.enabled = this.dacEnabled;
    if (this.length === 0) this.length = 64;
    this.envelope.trigger();
    this.lfsr = this.widthMode ? 0x7f : 0x7fff;
    this.phase = 0;
  }
  clockPeriodCycles() {
    const divisors = [8, 16, 32, 48, 64, 80, 96, 112];
    const divisor = divisors[this.divisorCode & 7];
    return divisor << this.shiftClock;
  }
  stepLfsr() {
    const bit = (this.lfsr & 1) ^ ((this.lfsr >> 1) & 1);
    this.lfsr = (this.lfsr >> 1) | (bit << 14);
    if (this.widthMode) {
      this.lfsr = (this.lfsr & ~0x40) | (bit << 6);
      this.lfsr &= 0x7f;
      if (this.lfsr === 0) this.lfsr = 0x7f;
    } else {
      this.lfsr &= 0x7fff;
    }
    return this.lfsr & 1;
  }
  advance(cycles) {
    if (!this.enabled) return;
    const period = this.clockPeriodCycles() * 16;
    this.phase += cycles;
    while (this.phase >= period) {
      this.phase -= period;
      this.stepLfsr();
    }
  }
  stepLength() {
    if (!this.lengthEnabled) return;
    if (this.length > 0) {
      this.length--;
      if (this.length === 0) this.enabled = false;
    }
  }
  output() {
    if (!this.enabled || !this.dacEnabled) return 0;
    const level = (this.lfsr & 1) === 0 ? 1 : -1;
    return (level * this.envelope.volume) / 15;
  }
  snapshot() {
    return {
      enabled: this.enabled,
      dacEnabled: this.dacEnabled,
      length: this.length,
      lengthEnabled: this.lengthEnabled,
      envelope: this.envelope.snapshot(),
      divisorCode: this.divisorCode,
      widthMode: this.widthMode,
      shiftClock: this.shiftClock,
      lfsr: this.lfsr,
    };
  }
  restore(snapshot) {
    if (!snapshot) return;
    this.enabled = !!snapshot.enabled;
    this.dacEnabled = !!snapshot.dacEnabled;
    this.length = snapshot.length || 0;
    this.lengthEnabled = !!snapshot.lengthEnabled;
    this.envelope.restore(snapshot.envelope);
    this.divisorCode = snapshot.divisorCode || 0;
    this.widthMode = snapshot.widthMode || 0;
    this.shiftClock = snapshot.shiftClock || 0;
    this.lfsr = snapshot.lfsr || 0x7fff;
  }
}
export class DirectSoundFifo {
  constructor(name) {
    this.name = name;
    this.queue = [];
    this.currentSample = 0;
    this.capacity = 32;
  }
  pushWord(word) {
    for (let i = 0; i < 4; i++) {
      const byte = (word >>> (i * 8)) & 0xff;
      const signed = byte >= 128 ? byte - 256 : byte;
      if (this.queue.length < this.capacity) {
        this.queue.push(signed);
      }
    }
  }
  pushByte(byte) {
    const signed = byte >= 128 ? byte - 256 : byte;
    if (this.queue.length < this.capacity) this.queue.push(signed);
  }
  popSample() {
    if (this.queue.length > 0) {
      this.currentSample = this.queue.shift();
    }
    return this.currentSample;
  }
  needsRefill() {
    return this.queue.length <= 16;
  }
  reset() {
    this.queue.length = 0;
    this.currentSample = 0;
  }
  output() {
    return this.currentSample / 128;
  }
  snapshot() {
    return { queue: this.queue.slice(), currentSample: this.currentSample };
  }
  restore(snapshot) {
    if (!snapshot) return;
    this.queue = (snapshot.queue || []).slice(0, this.capacity);
    this.currentSample = snapshot.currentSample || 0;
  }
}
export class SoundSystem {
  constructor(memory) {
    this.memory = memory;
    this.square1 = new SquareChannel(true);
    this.square2 = new SquareChannel(false);
    this.wave = new WaveChannel();
    this.noise = new NoiseChannel();
    this.fifoA = new DirectSoundFifo("A");
    this.fifoB = new DirectSoundFifo("B");
    this.masterEnabled = false;
    this.psgVolumeRight = 0;
    this.psgVolumeLeft = 0;
    this.psgEnableRight = 0;
    this.psgEnableLeft = 0;
    this.directSoundControl = 0;
    this.bias = 0x200;
    this.frameSequencerTimer = 0;
    this.frameSequencerStep = 0;
    this.sampleRate = DEFAULT_SAMPLE_RATE;
    this.sampleAccumulator = 0;
    this.outputBuffer = [];
    this.onFifoNeedsRefill = null;
  }
  reset() {
    this.square1 = new SquareChannel(true);
    this.square2 = new SquareChannel(false);
    this.wave = new WaveChannel();
    this.noise = new NoiseChannel();
    this.fifoA.reset();
    this.fifoB.reset();
    this.masterEnabled = false;
    this.outputBuffer.length = 0;
    this.frameSequencerTimer = 0;
    this.frameSequencerStep = 0;
  }
  writeRegister(address, value, size = 16) {
    if (address === IO_REG.FIFO_A) {
      if (size === 32) this.fifoA.pushWord(value);
      else this.fifoA.pushByte(value & 0xff);
      return true;
    }
    if (address === IO_REG.FIFO_B) {
      if (size === 32) this.fifoB.pushWord(value);
      else this.fifoB.pushByte(value & 0xff);
      return true;
    }
    if (address >= IO_REG.WAVE_RAM && address < IO_REG.WAVE_RAM + 16) {
      const offset = address - IO_REG.WAVE_RAM;
      this.wave.writeWaveRam(offset, value & 0xff);
      if (size === 16) this.wave.writeWaveRam(offset + 1, (value >> 8) & 0xff);
      return true;
    }
    if (address === IO_REG.SOUND1CNT_L) {
      this.square1.writeSweep(value & 0xff);
      return true;
    }
    if (address === IO_REG.SOUND1CNT_H) {
      this.square1.writeDutyLengthEnvelope(value);
      return true;
    }
    if (address === IO_REG.SOUND1CNT_X) {
      this.square1.writeFrequencyControl(value);
      return true;
    }
    if (address === IO_REG.SOUND2CNT_L) {
      this.square2.writeDutyLengthEnvelope(value);
      return true;
    }
    if (address === IO_REG.SOUND2CNT_H) {
      this.square2.writeFrequencyControl(value);
      return true;
    }
    if (address === IO_REG.SOUND3CNT_L) {
      this.wave.writeControl(value & 0xff);
      return true;
    }
    if (address === IO_REG.SOUND3CNT_H) {
      this.wave.writeLengthVolume(value);
      return true;
    }
    if (address === IO_REG.SOUND3CNT_X) {
      this.wave.writeFrequencyControl(value);
      return true;
    }
    if (address === IO_REG.SOUND4CNT_L) {
      this.noise.writeLengthEnvelope(value);
      return true;
    }
    if (address === IO_REG.SOUND4CNT_H) {
      this.noise.writeControl(value);
      return true;
    }
    if (address === IO_REG.SOUNDCNT_L) {
      this.psgVolumeRight = value & 7;
      this.psgVolumeLeft = (value >> 4) & 7;
      this.psgEnableRight = (value >> 8) & 15;
      this.psgEnableLeft = (value >> 12) & 15;
      return true;
    }
    if (address === IO_REG.SOUNDCNT_H) {
      this.directSoundControl = value & 0xffff;
      if ((value >> 11) & 1) this.fifoA.reset();
      if ((value >> 15) & 1) this.fifoB.reset();
      return true;
    }
    if (address === IO_REG.SOUNDCNT_X) {
      this.masterEnabled = ((value >> 7) & 1) === 1;
      if (!this.masterEnabled) {
        this.square1.enabled = false;
        this.square2.enabled = false;
        this.wave.enabled = false;
        this.noise.enabled = false;
      }
      return true;
    }
    if (address === IO_REG.SOUNDBIAS) {
      this.bias = value & 0x3ff;
      return true;
    }
    return false;
  }
  readRegister(address) {
    if (address === IO_REG.SOUNDCNT_X) {
      let value = this.masterEnabled ? 0x80 : 0;
      if (this.square1.enabled) value |= 1;
      if (this.square2.enabled) value |= 2;
      if (this.wave.enabled) value |= 4;
      if (this.noise.enabled) value |= 8;
      return value;
    }
    if (address >= IO_REG.WAVE_RAM && address < IO_REG.WAVE_RAM + 16) {
      const offset = address - IO_REG.WAVE_RAM;
      return this.wave.readWaveRam(offset) | (this.wave.readWaveRam(offset + 1) << 8);
    }
    return null;
  }
  psgOutput(channelIndex, side) {
    const enableMask = side === "right" ? this.psgEnableRight : this.psgEnableLeft;
    if (!((enableMask >> channelIndex) & 1)) return 0;
    if (channelIndex === 0) return this.square1.output();
    if (channelIndex === 1) return this.square2.output();
    if (channelIndex === 2) return this.wave.output();
    return this.noise.output();
  }
  directSoundVolume(isB) {
    const bit = isB ? 3 : 2;
    return ((this.directSoundControl >> bit) & 1) ? 1 : 0.5;
  }
  directSoundTimer(isB) {
    const bit = isB ? 14 : 10;
    return (this.directSoundControl >> bit) & 1;
  }
  mixSample() {
    if (!this.masterEnabled) return { left: 0, right: 0 };
    const psgRatioCode = this.directSoundControl & 3;
    const psgRatios = [0.25, 0.5, 1, 1];
    const psgRatio = psgRatios[psgRatioCode];
    let leftPsg = 0;
    let rightPsg = 0;
    for (let i = 0; i < 4; i++) {
      leftPsg += this.psgOutput(i, "left");
      rightPsg += this.psgOutput(i, "right");
    }
    leftPsg = (leftPsg / 4) * psgRatio * ((this.psgVolumeLeft + 1) / 8);
    rightPsg = (rightPsg / 4) * psgRatio * ((this.psgVolumeRight + 1) / 8);
    let left = leftPsg;
    let right = rightPsg;
    const fifoAValue = this.fifoA.output() * this.directSoundVolume(false);
    const fifoBValue = this.fifoB.output() * this.directSoundVolume(true);
    if ((this.directSoundControl >> 9) & 1) left += fifoAValue;
    if ((this.directSoundControl >> 8) & 1) right += fifoAValue;
    if ((this.directSoundControl >> 13) & 1) left += fifoBValue;
    if ((this.directSoundControl >> 12) & 1) right += fifoBValue;
    left = Math.max(-1, Math.min(1, left));
    right = Math.max(-1, Math.min(1, right));
    return { left, right };
  }
  onTimerOverflow(timerIndex) {
    const timerA = this.directSoundTimer(false);
    const timerB = this.directSoundTimer(true);
    if (timerIndex === timerA) {
      this.fifoA.popSample();
      if (this.fifoA.needsRefill() && this.onFifoNeedsRefill) {
        this.onFifoNeedsRefill(IO_REG.FIFO_A);
      }
    }
    if (timerIndex === timerB) {
      this.fifoB.popSample();
      if (this.fifoB.needsRefill() && this.onFifoNeedsRefill) {
        this.onFifoNeedsRefill(IO_REG.FIFO_B);
      }
    }
  }
  stepFrameSequencer() {
    const step = this.frameSequencerStep;
    if (step % 2 === 0) {
      this.square1.stepLength();
      this.square2.stepLength();
      this.wave.stepLength();
      this.noise.stepLength();
    }
    if (step === 2 || step === 6) {
      this.square1.stepSweep();
    }
    if (step === 7) {
      this.square1.envelope.step();
      this.square2.envelope.step();
      this.noise.envelope.step();
    }
    this.frameSequencerStep = (this.frameSequencerStep + 1) & 7;
  }
  step(cycles) {
    this.square1.advance(cycles);
    this.square2.advance(cycles);
    this.wave.advance(cycles);
    this.noise.advance(cycles);
    this.frameSequencerTimer += cycles;
    const sequencerPeriod = Math.floor(CPU_FREQUENCY / 512);
    while (this.frameSequencerTimer >= sequencerPeriod) {
      this.frameSequencerTimer -= sequencerPeriod;
      this.stepFrameSequencer();
    }
    this.sampleAccumulator += cycles;
    const cyclesPerSample = CPU_FREQUENCY / this.sampleRate;
    while (this.sampleAccumulator >= cyclesPerSample) {
      this.sampleAccumulator -= cyclesPerSample;
      const sample = this.mixSample();
      this.outputBuffer.push(sample.left);
      this.outputBuffer.push(sample.right);
      if (this.outputBuffer.length > this.sampleRate * 4) {
        this.outputBuffer.splice(0, this.outputBuffer.length - this.sampleRate * 2);
      }
    }
  }
  drainSamples(maxSamples = Infinity) {
    const count = Math.min(this.outputBuffer.length, maxSamples * 2);
    const drained = this.outputBuffer.splice(0, count);
    return Float32Array.from(drained);
  }
  snapshot() {
    return {
      square1: this.square1.snapshot(),
      square2: this.square2.snapshot(),
      wave: this.wave.snapshot(),
      noise: this.noise.snapshot(),
      fifoA: this.fifoA.snapshot(),
      fifoB: this.fifoB.snapshot(),
      masterEnabled: this.masterEnabled,
      psgVolumeRight: this.psgVolumeRight,
      psgVolumeLeft: this.psgVolumeLeft,
      psgEnableRight: this.psgEnableRight,
      psgEnableLeft: this.psgEnableLeft,
      directSoundControl: this.directSoundControl,
      bias: this.bias,
    };
  }
  restore(snapshot) {
    if (!snapshot) return false;
    this.square1.restore(snapshot.square1);
    this.square2.restore(snapshot.square2);
    this.wave.restore(snapshot.wave);
    this.noise.restore(snapshot.noise);
    this.fifoA.restore(snapshot.fifoA);
    this.fifoB.restore(snapshot.fifoB);
    this.masterEnabled = !!snapshot.masterEnabled;
    this.psgVolumeRight = snapshot.psgVolumeRight || 0;
    this.psgVolumeLeft = snapshot.psgVolumeLeft || 0;
    this.psgEnableRight = snapshot.psgEnableRight || 0;
    this.psgEnableLeft = snapshot.psgEnableLeft || 0;
    this.directSoundControl = snapshot.directSoundControl || 0;
    this.bias = snapshot.bias || 0x200;
    return true;
  }
}
