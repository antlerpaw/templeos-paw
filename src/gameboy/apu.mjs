const DUTY_PATTERNS = [
  [0, 0, 0, 0, 0, 0, 0, 1],
  [1, 0, 0, 0, 0, 0, 0, 1],
  [1, 0, 0, 0, 0, 1, 1, 1],
  [0, 1, 1, 1, 1, 1, 1, 0],
];

const NOISE_DIVISORS = [8, 16, 32, 48, 64, 80, 96, 112];

class Envelope {
  constructor() {
    this.reset();
  }

  reset() {
    this.initialVolume = 0;
    this.addMode = false;
    this.period = 0;
    this.volume = 0;
    this.timer = 0;
  }

  write(value) {
    this.initialVolume = (value >> 4) & 0x0f;
    this.addMode = (value & 0x08) !== 0;
    this.period = value & 0x07;
  }

  read() {
    return (this.initialVolume << 4) | (this.addMode ? 0x08 : 0x00) | this.period;
  }

  get dacEnabled() {
    return this.initialVolume !== 0 || this.addMode;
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
    if (!state) return;
    this.initialVolume = state.initialVolume ?? 0;
    this.addMode = Boolean(state.addMode);
    this.period = state.period ?? 0;
    this.volume = state.volume ?? 0;
    this.timer = state.timer ?? 0;
  }
}

class LengthCounter {
  constructor(max) {
    this.max = max;
    this.reset();
  }

  reset() {
    this.counter = 0;
    this.enabled = false;
  }

  load(value) {
    this.counter = this.max - value;
  }

  clock() {
    if (!this.enabled) return false;
    if (this.counter > 0) {
      this.counter -= 1;
      return this.counter === 0;
    }
    return false;
  }

  trigger() {
    if (this.counter === 0) {
      this.counter = this.max;
    }
  }

  serialize() {
    return { counter: this.counter, enabled: this.enabled };
  }

  deserialize(state) {
    if (!state) return;
    this.counter = state.counter ?? 0;
    this.enabled = Boolean(state.enabled);
  }
}

export class SquareChannel {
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
    this.dutyPosition = 0;
    this.sweepPeriod = 0;
    this.sweepNegate = false;
    this.sweepShift = 0;
    this.sweepTimer = 0;
    this.sweepEnabled = false;
    this.shadowFrequency = 0;
    this.envelope.reset();
    this.length.reset();
  }

  get dacEnabled() {
    return this.envelope.dacEnabled;
  }

  period() {
    return (2048 - this.frequency) * 4;
  }

  writeRegister(index, value) {
    if (index === 0 && this.hasSweep) {
      this.sweepPeriod = (value >> 4) & 0x07;
      this.sweepNegate = (value & 0x08) !== 0;
      this.sweepShift = value & 0x07;
      return;
    }
    if (index === 1) {
      this.duty = (value >> 6) & 0x03;
      this.length.load(value & 0x3f);
      return;
    }
    if (index === 2) {
      this.envelope.write(value);
      if (!this.dacEnabled) this.enabled = false;
      return;
    }
    if (index === 3) {
      this.frequency = (this.frequency & 0x700) | value;
      return;
    }
    if (index === 4) {
      this.frequency = (this.frequency & 0x0ff) | ((value & 0x07) << 8);
      this.length.enabled = (value & 0x40) !== 0;
      if ((value & 0x80) !== 0) this.trigger();
    }
  }

  readRegister(index) {
    if (index === 0) {
      if (!this.hasSweep) return 0xff;
      return 0x80 | (this.sweepPeriod << 4) | (this.sweepNegate ? 0x08 : 0) | this.sweepShift;
    }
    if (index === 1) return (this.duty << 6) | 0x3f;
    if (index === 2) return this.envelope.read();
    if (index === 3) return 0xff;
    if (index === 4) return 0xbf | (this.length.enabled ? 0x40 : 0x00);
    return 0xff;
  }

  trigger() {
    this.enabled = this.dacEnabled;
    this.length.trigger();
    this.timer = this.period();
    this.envelope.trigger();
    if (this.hasSweep) {
      this.shadowFrequency = this.frequency;
      this.sweepTimer = this.sweepPeriod === 0 ? 8 : this.sweepPeriod;
      this.sweepEnabled = this.sweepPeriod !== 0 || this.sweepShift !== 0;
      if (this.sweepShift !== 0) this.calculateSweep(true);
    }
  }

  calculateSweep(checkOnly = false) {
    const delta = this.shadowFrequency >> this.sweepShift;
    const next = this.sweepNegate
      ? this.shadowFrequency - delta
      : this.shadowFrequency + delta;
    if (next > 2047) {
      this.enabled = false;
      return next;
    }
    if (!checkOnly && this.sweepShift !== 0) {
      this.shadowFrequency = next;
      this.frequency = next;
    }
    return next;
  }

  clockSweep() {
    if (!this.hasSweep || !this.sweepEnabled) return;
    this.sweepTimer -= 1;
    if (this.sweepTimer > 0) return;
    this.sweepTimer = this.sweepPeriod === 0 ? 8 : this.sweepPeriod;
    if (this.sweepPeriod !== 0) {
      const next = this.calculateSweep(false);
      if (next <= 2047 && this.sweepShift !== 0) {
        this.calculateSweep(true);
      }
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
      this.timer += this.period();
      this.dutyPosition = (this.dutyPosition + 1) & 0x07;
    }
  }

  output() {
    if (!this.enabled || !this.dacEnabled) return 0;
    const high = DUTY_PATTERNS[this.duty][this.dutyPosition];
    return high ? this.envelope.volume : 0;
  }

  serialize() {
    return {
      enabled: this.enabled,
      duty: this.duty,
      frequency: this.frequency,
      timer: this.timer,
      dutyPosition: this.dutyPosition,
      sweepPeriod: this.sweepPeriod,
      sweepNegate: this.sweepNegate,
      sweepShift: this.sweepShift,
      sweepTimer: this.sweepTimer,
      sweepEnabled: this.sweepEnabled,
      shadowFrequency: this.shadowFrequency,
      envelope: this.envelope.serialize(),
      length: this.length.serialize(),
    };
  }

  deserialize(state) {
    if (!state) return;
    this.enabled = Boolean(state.enabled);
    this.duty = state.duty ?? 0;
    this.frequency = state.frequency ?? 0;
    this.timer = state.timer ?? 0;
    this.dutyPosition = state.dutyPosition ?? 0;
    this.sweepPeriod = state.sweepPeriod ?? 0;
    this.sweepNegate = Boolean(state.sweepNegate);
    this.sweepShift = state.sweepShift ?? 0;
    this.sweepTimer = state.sweepTimer ?? 0;
    this.sweepEnabled = Boolean(state.sweepEnabled);
    this.shadowFrequency = state.shadowFrequency ?? 0;
    this.envelope.deserialize(state.envelope);
    this.length.deserialize(state.length);
  }
}

export class WaveChannel {
  constructor() {
    this.length = new LengthCounter(256);
    this.waveRam = new Uint8Array(16);
    this.reset();
  }

  reset() {
    this.enabled = false;
    this.dacEnabled = false;
    this.frequency = 0;
    this.timer = 0;
    this.position = 0;
    this.volumeCode = 0;
    this.length.reset();
    const defaults = [0x84, 0x40, 0x43, 0xaa, 0x2d, 0x78, 0x92, 0x3c];
    for (let i = 0; i < 16; i++) {
      this.waveRam[i] = defaults[i % defaults.length];
    }
  }

  period() {
    return (2048 - this.frequency) * 2;
  }

  writeRegister(index, value) {
    if (index === 0) {
      this.dacEnabled = (value & 0x80) !== 0;
      if (!this.dacEnabled) this.enabled = false;
      return;
    }
    if (index === 1) {
      this.length.load(value);
      return;
    }
    if (index === 2) {
      this.volumeCode = (value >> 5) & 0x03;
      return;
    }
    if (index === 3) {
      this.frequency = (this.frequency & 0x700) | value;
      return;
    }
    if (index === 4) {
      this.frequency = (this.frequency & 0x0ff) | ((value & 0x07) << 8);
      this.length.enabled = (value & 0x40) !== 0;
      if ((value & 0x80) !== 0) this.trigger();
    }
  }

  readRegister(index) {
    if (index === 0) return 0x7f | (this.dacEnabled ? 0x80 : 0x00);
    if (index === 1) return 0xff;
    if (index === 2) return 0x9f | (this.volumeCode << 5);
    if (index === 3) return 0xff;
    if (index === 4) return 0xbf | (this.length.enabled ? 0x40 : 0x00);
    return 0xff;
  }

  trigger() {
    this.enabled = this.dacEnabled;
    this.length.trigger();
    this.timer = this.period();
    this.position = 0;
  }

  clockLength() {
    if (this.length.clock()) this.enabled = false;
  }

  step(cycles) {
    if (!this.enabled) return;
    this.timer -= cycles;
    while (this.timer <= 0) {
      this.timer += this.period();
      this.position = (this.position + 1) & 0x1f;
    }
  }

  currentSample() {
    const byte = this.waveRam[this.position >> 1];
    return (this.position & 1) === 0 ? byte >> 4 : byte & 0x0f;
  }

  output() {
    if (!this.enabled || !this.dacEnabled) return 0;
    const sample = this.currentSample();
    if (this.volumeCode === 0) return 0;
    return sample >> (this.volumeCode - 1);
  }

  serialize() {
    return {
      enabled: this.enabled,
      dacEnabled: this.dacEnabled,
      frequency: this.frequency,
      timer: this.timer,
      position: this.position,
      volumeCode: this.volumeCode,
      waveRam: Array.from(this.waveRam),
      length: this.length.serialize(),
    };
  }

  deserialize(state) {
    if (!state) return;
    this.enabled = Boolean(state.enabled);
    this.dacEnabled = Boolean(state.dacEnabled);
    this.frequency = state.frequency ?? 0;
    this.timer = state.timer ?? 0;
    this.position = state.position ?? 0;
    this.volumeCode = state.volumeCode ?? 0;
    if (Array.isArray(state.waveRam)) this.waveRam.set(state.waveRam);
    this.length.deserialize(state.length);
  }
}

export class NoiseChannel {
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

  get dacEnabled() {
    return this.envelope.dacEnabled;
  }

  period() {
    return NOISE_DIVISORS[this.divisorCode] << this.clockShift;
  }

  writeRegister(index, value) {
    if (index === 0) {
      this.length.load(value & 0x3f);
      return;
    }
    if (index === 1) {
      this.envelope.write(value);
      if (!this.dacEnabled) this.enabled = false;
      return;
    }
    if (index === 2) {
      this.clockShift = (value >> 4) & 0x0f;
      this.widthMode = (value & 0x08) !== 0;
      this.divisorCode = value & 0x07;
      return;
    }
    if (index === 3) {
      this.length.enabled = (value & 0x40) !== 0;
      if ((value & 0x80) !== 0) this.trigger();
    }
  }

  readRegister(index) {
    if (index === 0) return 0xff;
    if (index === 1) return this.envelope.read();
    if (index === 2) {
      return (this.clockShift << 4) | (this.widthMode ? 0x08 : 0x00) | this.divisorCode;
    }
    if (index === 3) return 0xbf | (this.length.enabled ? 0x40 : 0x00);
    return 0xff;
  }

  trigger() {
    this.enabled = this.dacEnabled;
    this.length.trigger();
    this.timer = this.period();
    this.lfsr = 0x7fff;
    this.envelope.trigger();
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
      this.timer += this.period();
      const xorBit = (this.lfsr & 1) ^ ((this.lfsr >> 1) & 1);
      this.lfsr = (this.lfsr >> 1) | (xorBit << 14);
      if (this.widthMode) {
        this.lfsr = (this.lfsr & ~(1 << 6)) | (xorBit << 6);
      }
      this.lfsr &= 0x7fff;
    }
  }

  output() {
    if (!this.enabled || !this.dacEnabled) return 0;
    return (this.lfsr & 1) === 0 ? this.envelope.volume : 0;
  }

  serialize() {
    return {
      enabled: this.enabled,
      clockShift: this.clockShift,
      widthMode: this.widthMode,
      divisorCode: this.divisorCode,
      timer: this.timer,
      lfsr: this.lfsr,
      envelope: this.envelope.serialize(),
      length: this.length.serialize(),
    };
  }

  deserialize(state) {
    if (!state) return;
    this.enabled = Boolean(state.enabled);
    this.clockShift = state.clockShift ?? 0;
    this.widthMode = Boolean(state.widthMode);
    this.divisorCode = state.divisorCode ?? 0;
    this.timer = state.timer ?? 0;
    this.lfsr = state.lfsr ?? 0x7fff;
    this.envelope.deserialize(state.envelope);
    this.length.deserialize(state.length);
  }
}

export class APU {
  constructor({ sampleRate = 44100, cpuFrequency = 4194304 } = {}) {
    this.sampleRate = sampleRate;
    this.cpuFrequency = cpuFrequency;
    this.channel1 = new SquareChannel(true);
    this.channel2 = new SquareChannel(false);
    this.channel3 = new WaveChannel();
    this.channel4 = new NoiseChannel();
    this.channels = [this.channel1, this.channel2, this.channel3, this.channel4];
    this.samples = [];
    this.reset();
  }

  reset() {
    this.powered = true;
    this.nr50 = 0x77;
    this.nr51 = 0xf3;
    this.frameSequencerStep = 0;
    this.frameSequencerTimer = 8192;
    this.sampleTimer = 0;
    this.samples.length = 0;
    for (const channel of this.channels) channel.reset();
  }

  read(address) {
    if (address >= 0xff10 && address <= 0xff14) {
      return this.channel1.readRegister(address - 0xff10);
    }
    if (address >= 0xff16 && address <= 0xff19) {
      return this.channel2.readRegister(address - 0xff15);
    }
    if (address >= 0xff1a && address <= 0xff1e) {
      return this.channel3.readRegister(address - 0xff1a);
    }
    if (address >= 0xff20 && address <= 0xff23) {
      return this.channel4.readRegister(address - 0xff20);
    }
    if (address === 0xff24) return this.nr50;
    if (address === 0xff25) return this.nr51;
    if (address === 0xff26) return this.readNr52();
    if (address >= 0xff30 && address <= 0xff3f) {
      return this.channel3.waveRam[address - 0xff30];
    }
    if (address === 0xff15 || address === 0xff1f) return 0xff;
    return undefined;
  }

  readNr52() {
    let value = 0x70;
    if (this.powered) value |= 0x80;
    if (this.channel1.enabled) value |= 0x01;
    if (this.channel2.enabled) value |= 0x02;
    if (this.channel3.enabled) value |= 0x04;
    if (this.channel4.enabled) value |= 0x08;
    return value;
  }

  write(address, value) {
    value &= 0xff;
    if (address >= 0xff30 && address <= 0xff3f) {
      this.channel3.waveRam[address - 0xff30] = value;
      return true;
    }
    if (address === 0xff26) {
      this.writeNr52(value);
      return true;
    }
    if (!this.powered) {
      if (address >= 0xff10 && address <= 0xff25) return true;
      return false;
    }
    if (address >= 0xff10 && address <= 0xff14) {
      this.channel1.writeRegister(address - 0xff10, value);
      return true;
    }
    if (address >= 0xff16 && address <= 0xff19) {
      this.channel2.writeRegister(address - 0xff15, value);
      return true;
    }
    if (address >= 0xff1a && address <= 0xff1e) {
      this.channel3.writeRegister(address - 0xff1a, value);
      return true;
    }
    if (address >= 0xff20 && address <= 0xff23) {
      this.channel4.writeRegister(address - 0xff20, value);
      return true;
    }
    if (address === 0xff24) {
      this.nr50 = value;
      return true;
    }
    if (address === 0xff25) {
      this.nr51 = value;
      return true;
    }
    if (address === 0xff15 || address === 0xff1f) return true;
    return false;
  }

  writeNr52(value) {
    const nextPower = (value & 0x80) !== 0;
    if (this.powered && !nextPower) {
      const waveRam = new Uint8Array(this.channel3.waveRam);
      for (const channel of this.channels) channel.reset();
      this.channel3.waveRam.set(waveRam);
      this.nr50 = 0;
      this.nr51 = 0;
    }
    if (!this.powered && nextPower) {
      this.frameSequencerStep = 0;
      this.frameSequencerTimer = 8192;
    }
    this.powered = nextPower;
  }

  clockFrameSequencer() {
    const step = this.frameSequencerStep;
    if (step === 0 || step === 2 || step === 4 || step === 6) {
      this.channel1.clockLength();
      this.channel2.clockLength();
      this.channel3.clockLength();
      this.channel4.clockLength();
    }
    if (step === 2 || step === 6) {
      this.channel1.clockSweep();
    }
    if (step === 7) {
      this.channel1.clockEnvelope();
      this.channel2.clockEnvelope();
      this.channel4.clockEnvelope();
    }
    this.frameSequencerStep = (this.frameSequencerStep + 1) & 0x07;
  }

  step(cycles) {
    if (!this.powered) return;
    let remaining = cycles;
    while (remaining > 0) {
      const chunk = Math.min(remaining, 4);
      remaining -= chunk;
      this.channel1.step(chunk);
      this.channel2.step(chunk);
      this.channel3.step(chunk);
      this.channel4.step(chunk);
      this.frameSequencerTimer -= chunk;
      if (this.frameSequencerTimer <= 0) {
        this.frameSequencerTimer += 8192;
        this.clockFrameSequencer();
      }
      this.sampleTimer += chunk;
      const cyclesPerSample = this.cpuFrequency / this.sampleRate;
      while (this.sampleTimer >= cyclesPerSample) {
        this.sampleTimer -= cyclesPerSample;
        this.pushSample();
      }
    }
  }

  mix() {
    const outputs = [
      this.channel1.output(),
      this.channel2.output(),
      this.channel3.output(),
      this.channel4.output(),
    ];
    let left = 0;
    let right = 0;
    for (let i = 0; i < 4; i++) {
      if ((this.nr51 & (1 << (i + 4))) !== 0) left += outputs[i];
      if ((this.nr51 & (1 << i)) !== 0) right += outputs[i];
    }
    const leftVolume = ((this.nr50 >> 4) & 0x07) + 1;
    const rightVolume = (this.nr50 & 0x07) + 1;
    const leftSample = (left / 60) * (leftVolume / 8) * 2 - 0.5;
    const rightSample = (right / 60) * (rightVolume / 8) * 2 - 0.5;
    return [Math.max(-1, Math.min(1, leftSample)), Math.max(-1, Math.min(1, rightSample))];
  }

  pushSample() {
    const [left, right] = this.mix();
    this.samples.push(left, right);
    if (this.samples.length > this.sampleRate * 4) {
      this.samples.splice(0, this.samples.length - this.sampleRate * 4);
    }
  }

  drainSamples() {
    const drained = Float32Array.from(this.samples);
    this.samples.length = 0;
    return drained;
  }

  serialize() {
    return {
      powered: this.powered,
      nr50: this.nr50,
      nr51: this.nr51,
      frameSequencerStep: this.frameSequencerStep,
      frameSequencerTimer: this.frameSequencerTimer,
      sampleTimer: this.sampleTimer,
      channel1: this.channel1.serialize(),
      channel2: this.channel2.serialize(),
      channel3: this.channel3.serialize(),
      channel4: this.channel4.serialize(),
    };
  }

  deserialize(state) {
    if (!state) return;
    this.powered = Boolean(state.powered);
    this.nr50 = state.nr50 ?? 0x77;
    this.nr51 = state.nr51 ?? 0xf3;
    this.frameSequencerStep = state.frameSequencerStep ?? 0;
    this.frameSequencerTimer = state.frameSequencerTimer ?? 8192;
    this.sampleTimer = state.sampleTimer ?? 0;
    this.channel1.deserialize(state.channel1);
    this.channel2.deserialize(state.channel2);
    this.channel3.deserialize(state.channel3);
    this.channel4.deserialize(state.channel4);
  }
}
