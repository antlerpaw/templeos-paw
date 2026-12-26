export const LENGTH_TABLE = Object.freeze([
  10, 254, 20, 2, 40, 4, 80, 6, 160, 8, 60, 10, 14, 12, 26, 14,
  12, 16, 24, 18, 48, 20, 96, 22, 192, 24, 72, 26, 16, 28, 32, 30,
]);

export const DUTY_SEQUENCES = Object.freeze([
  Object.freeze([0, 1, 0, 0, 0, 0, 0, 0]),
  Object.freeze([0, 1, 1, 0, 0, 0, 0, 0]),
  Object.freeze([0, 1, 1, 1, 1, 0, 0, 0]),
  Object.freeze([1, 0, 0, 1, 1, 1, 1, 1]),
]);

export const TRIANGLE_SEQUENCE = Object.freeze([
  15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0,
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
]);

export const NOISE_PERIODS = Object.freeze([
  4, 8, 16, 32, 64, 96, 128, 160, 202, 254, 380, 508, 762, 1016, 2034, 4068,
]);

export const DMC_RATES = Object.freeze([
  428, 380, 340, 320, 286, 254, 226, 214, 190, 160, 142, 128, 106, 84, 72, 54,
]);

class Envelope {
  constructor() {
    this.startFlag = false;
    this.divider = 0;
    this.decayLevel = 0;
    this.loop = false;
    this.constantVolume = false;
    this.volume = 0;
  }

  write(value) {
    this.loop = (value & 0x20) !== 0;
    this.constantVolume = (value & 0x10) !== 0;
    this.volume = value & 0x0f;
  }

  restart() {
    this.startFlag = true;
  }

  clock() {
    if (this.startFlag) {
      this.startFlag = false;
      this.decayLevel = 15;
      this.divider = this.volume;
      return;
    }
    if (this.divider > 0) {
      this.divider -= 1;
      return;
    }
    this.divider = this.volume;
    if (this.decayLevel > 0) {
      this.decayLevel -= 1;
    } else if (this.loop) {
      this.decayLevel = 15;
    }
  }

  output() {
    return this.constantVolume ? this.volume : this.decayLevel;
  }

  serialize() {
    return { ...this };
  }

  restore(state) {
    Object.assign(this, state);
  }
}

class LengthCounter {
  constructor() {
    this.value = 0;
    this.halt = false;
    this.enabled = false;
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (!enabled) {
      this.value = 0;
    }
  }

  load(index) {
    if (this.enabled) {
      this.value = LENGTH_TABLE[index & 0x1f];
    }
  }

  clock() {
    if (!this.halt && this.value > 0) {
      this.value -= 1;
    }
  }

  active() {
    return this.value > 0;
  }
}

export class PulseChannel {
  constructor(isPulse1) {
    this.isPulse1 = isPulse1;
    this.duty = 0;
    this.sequenceIndex = 0;
    this.timer = 0;
    this.timerPeriod = 0;
    this.envelope = new Envelope();
    this.length = new LengthCounter();
    this.sweepEnabled = false;
    this.sweepPeriod = 0;
    this.sweepNegate = false;
    this.sweepShift = 0;
    this.sweepDivider = 0;
    this.sweepReload = false;
  }

  writeRegister(offset, value) {
    if (offset === 0) {
      this.duty = (value >> 6) & 0x03;
      this.length.halt = (value & 0x20) !== 0;
      this.envelope.write(value);
    } else if (offset === 1) {
      this.sweepEnabled = (value & 0x80) !== 0;
      this.sweepPeriod = (value >> 4) & 0x07;
      this.sweepNegate = (value & 0x08) !== 0;
      this.sweepShift = value & 0x07;
      this.sweepReload = true;
    } else if (offset === 2) {
      this.timerPeriod = (this.timerPeriod & 0x700) | value;
    } else if (offset === 3) {
      this.timerPeriod = (this.timerPeriod & 0x0ff) | ((value & 0x07) << 8);
      this.timer = this.timerPeriod;
      this.sequenceIndex = 0;
      this.length.load(value >> 3);
      this.envelope.restart();
    }
  }

  sweepTarget() {
    const delta = this.timerPeriod >> this.sweepShift;
    if (!this.sweepNegate) {
      return this.timerPeriod + delta;
    }
    if (this.isPulse1) {
      return this.timerPeriod - delta - 1;
    }
    return this.timerPeriod - delta;
  }

  muted() {
    return this.timerPeriod < 8 || this.sweepTarget() > 0x7ff;
  }

  clockTimer() {
    if (this.timer === 0) {
      this.timer = this.timerPeriod;
      this.sequenceIndex = (this.sequenceIndex + 1) & 0x07;
    } else {
      this.timer -= 1;
    }
  }

  clockSweep() {
    if (this.sweepDivider === 0 && this.sweepEnabled && this.sweepShift > 0 && !this.muted()) {
      this.timerPeriod = Math.max(0, this.sweepTarget()) & 0x7ff;
    }
    if (this.sweepDivider === 0 || this.sweepReload) {
      this.sweepDivider = this.sweepPeriod;
      this.sweepReload = false;
    } else {
      this.sweepDivider -= 1;
    }
  }

  output() {
    if (!this.length.active() || this.muted()) {
      return 0;
    }
    const bit = DUTY_SEQUENCES[this.duty][this.sequenceIndex];
    return bit ? this.envelope.output() : 0;
  }

  serialize() {
    return {
      duty: this.duty,
      sequenceIndex: this.sequenceIndex,
      timer: this.timer,
      timerPeriod: this.timerPeriod,
      envelope: this.envelope.serialize(),
      lengthValue: this.length.value,
      lengthHalt: this.length.halt,
      lengthEnabled: this.length.enabled,
      sweepEnabled: this.sweepEnabled,
      sweepPeriod: this.sweepPeriod,
      sweepNegate: this.sweepNegate,
      sweepShift: this.sweepShift,
      sweepDivider: this.sweepDivider,
      sweepReload: this.sweepReload,
    };
  }

  restore(state) {
    this.duty = state.duty;
    this.sequenceIndex = state.sequenceIndex;
    this.timer = state.timer;
    this.timerPeriod = state.timerPeriod;
    this.envelope.restore(state.envelope);
    this.length.value = state.lengthValue;
    this.length.halt = state.lengthHalt;
    this.length.enabled = state.lengthEnabled;
    this.sweepEnabled = state.sweepEnabled;
    this.sweepPeriod = state.sweepPeriod;
    this.sweepNegate = state.sweepNegate;
    this.sweepShift = state.sweepShift;
    this.sweepDivider = state.sweepDivider;
    this.sweepReload = state.sweepReload;
  }
}

export class TriangleChannel {
  constructor() {
    this.control = false;
    this.linearReloadValue = 0;
    this.linearCounter = 0;
    this.linearReloadFlag = false;
    this.timer = 0;
    this.timerPeriod = 0;
    this.sequenceIndex = 0;
    this.length = new LengthCounter();
  }

  writeRegister(offset, value) {
    if (offset === 0) {
      this.control = (value & 0x80) !== 0;
      this.length.halt = this.control;
      this.linearReloadValue = value & 0x7f;
    } else if (offset === 2) {
      this.timerPeriod = (this.timerPeriod & 0x700) | value;
    } else if (offset === 3) {
      this.timerPeriod = (this.timerPeriod & 0x0ff) | ((value & 0x07) << 8);
      this.timer = this.timerPeriod;
      this.length.load(value >> 3);
      this.linearReloadFlag = true;
    }
  }

  clockTimer() {
    if (this.timer === 0) {
      this.timer = this.timerPeriod;
      if (this.length.active() && this.linearCounter > 0) {
        this.sequenceIndex = (this.sequenceIndex + 1) & 0x1f;
      }
    } else {
      this.timer -= 1;
    }
  }

  clockLinear() {
    if (this.linearReloadFlag) {
      this.linearCounter = this.linearReloadValue;
    } else if (this.linearCounter > 0) {
      this.linearCounter -= 1;
    }
    if (!this.control) {
      this.linearReloadFlag = false;
    }
  }

  output() {
    if (this.timerPeriod < 2) {
      return TRIANGLE_SEQUENCE[this.sequenceIndex];
    }
    return TRIANGLE_SEQUENCE[this.sequenceIndex];
  }

  serialize() {
    return {
      control: this.control,
      linearReloadValue: this.linearReloadValue,
      linearCounter: this.linearCounter,
      linearReloadFlag: this.linearReloadFlag,
      timer: this.timer,
      timerPeriod: this.timerPeriod,
      sequenceIndex: this.sequenceIndex,
      lengthValue: this.length.value,
      lengthHalt: this.length.halt,
      lengthEnabled: this.length.enabled,
    };
  }

  restore(state) {
    Object.assign(this, {
      control: state.control,
      linearReloadValue: state.linearReloadValue,
      linearCounter: state.linearCounter,
      linearReloadFlag: state.linearReloadFlag,
      timer: state.timer,
      timerPeriod: state.timerPeriod,
      sequenceIndex: state.sequenceIndex,
    });
    this.length.value = state.lengthValue;
    this.length.halt = state.lengthHalt;
    this.length.enabled = state.lengthEnabled;
  }
}

export class NoiseChannel {
  constructor() {
    this.envelope = new Envelope();
    this.length = new LengthCounter();
    this.mode = false;
    this.periodIndex = 0;
    this.timer = 0;
    this.shiftRegister = 1;
  }

  writeRegister(offset, value) {
    if (offset === 0) {
      this.length.halt = (value & 0x20) !== 0;
      this.envelope.write(value);
    } else if (offset === 2) {
      this.mode = (value & 0x80) !== 0;
      this.periodIndex = value & 0x0f;
    } else if (offset === 3) {
      this.length.load(value >> 3);
      this.envelope.restart();
    }
  }

  clockTimer() {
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
    if (!this.length.active() || (this.shiftRegister & 1) !== 0) {
      return 0;
    }
    return this.envelope.output();
  }

  serialize() {
    return {
      envelope: this.envelope.serialize(),
      lengthValue: this.length.value,
      lengthHalt: this.length.halt,
      lengthEnabled: this.length.enabled,
      mode: this.mode,
      periodIndex: this.periodIndex,
      timer: this.timer,
      shiftRegister: this.shiftRegister,
    };
  }

  restore(state) {
    this.envelope.restore(state.envelope);
    this.length.value = state.lengthValue;
    this.length.halt = state.lengthHalt;
    this.length.enabled = state.lengthEnabled;
    this.mode = state.mode;
    this.periodIndex = state.periodIndex;
    this.timer = state.timer;
    this.shiftRegister = state.shiftRegister & 0x7fff;
  }
}

export class DmcChannel {
  constructor(readMemory) {
    this.readMemory = readMemory;
    this.irqEnabled = false;
    this.loop = false;
    this.rateIndex = 0;
    this.timer = 0;
    this.outputLevel = 0;
    this.sampleAddress = 0xc000;
    this.sampleLength = 1;
    this.currentAddress = 0xc000;
    this.bytesRemaining = 0;
    this.sampleBuffer = 0;
    this.sampleBufferFull = false;
    this.shiftRegister = 0;
    this.bitsRemaining = 0;
    this.silence = true;
    this.irqFlag = false;
    this.enabled = false;
    this.stallCycles = 0;
  }

  writeRegister(offset, value) {
    if (offset === 0) {
      this.irqEnabled = (value & 0x80) !== 0;
      this.loop = (value & 0x40) !== 0;
      this.rateIndex = value & 0x0f;
      if (!this.irqEnabled) {
        this.irqFlag = false;
      }
    } else if (offset === 1) {
      this.outputLevel = value & 0x7f;
    } else if (offset === 2) {
      this.sampleAddress = 0xc000 + value * 64;
    } else if (offset === 3) {
      this.sampleLength = value * 16 + 1;
    }
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (!enabled) {
      this.bytesRemaining = 0;
    } else if (this.bytesRemaining === 0) {
      this.restartSample();
    }
    this.irqFlag = false;
  }

  restartSample() {
    this.currentAddress = this.sampleAddress;
    this.bytesRemaining = this.sampleLength;
  }

  fetchByte() {
    if (this.bytesRemaining === 0 || this.sampleBufferFull) {
      return;
    }
    this.sampleBuffer = this.readMemory ? this.readMemory(this.currentAddress) & 0xff : 0;
    this.sampleBufferFull = true;
    this.stallCycles += 4;
    this.currentAddress += 1;
    if (this.currentAddress > 0xffff) {
      this.currentAddress = 0x8000;
    }
    this.bytesRemaining -= 1;
    if (this.bytesRemaining === 0) {
      if (this.loop) {
        this.restartSample();
      } else if (this.irqEnabled) {
        this.irqFlag = true;
      }
    }
  }

  clockTimer() {
    if (this.timer > 0) {
      this.timer -= 1;
      return;
    }
    this.timer = DMC_RATES[this.rateIndex];
    if (!this.silence) {
      if ((this.shiftRegister & 1) !== 0) {
        if (this.outputLevel <= 125) {
          this.outputLevel += 2;
        }
      } else if (this.outputLevel >= 2) {
        this.outputLevel -= 2;
      }
    }
    this.shiftRegister >>= 1;
    this.bitsRemaining -= 1;
    if (this.bitsRemaining <= 0) {
      this.bitsRemaining = 8;
      if (this.sampleBufferFull) {
        this.silence = false;
        this.shiftRegister = this.sampleBuffer;
        this.sampleBufferFull = false;
        this.fetchByte();
      } else {
        this.silence = true;
      }
    }
  }

  output() {
    return this.outputLevel;
  }

  serialize() {
    return {
      irqEnabled: this.irqEnabled,
      loop: this.loop,
      rateIndex: this.rateIndex,
      timer: this.timer,
      outputLevel: this.outputLevel,
      sampleAddress: this.sampleAddress,
      sampleLength: this.sampleLength,
      currentAddress: this.currentAddress,
      bytesRemaining: this.bytesRemaining,
      sampleBuffer: this.sampleBuffer,
      sampleBufferFull: this.sampleBufferFull,
      shiftRegister: this.shiftRegister,
      bitsRemaining: this.bitsRemaining,
      silence: this.silence,
      irqFlag: this.irqFlag,
      enabled: this.enabled,
    };
  }

  restore(state) {
    Object.assign(this, state);
  }
}

export class APU {
  constructor(options = {}) {
    this.cpuClockHz = options.cpuClockHz ?? 1789773;
    this.sampleRate = options.sampleRate ?? 44100;
    this.readMemory = options.readMemory ?? null;
    this.pulse1 = new PulseChannel(true);
    this.pulse2 = new PulseChannel(false);
    this.triangle = new TriangleChannel();
    this.noise = new NoiseChannel();
    this.dmc = new DmcChannel(this.readMemory);
    this.frameCounterMode5 = false;
    this.frameIrqInhibit = false;
    this.frameIrqFlag = false;
    this.frameStep = 0;
    this.frameCycleCounter = 0;
    this.apuCycleToggle = false;
    this.sampleAccumulator = 0;
    this.samples = [];
    this.totalCycles = 0;
  }

  reset() {
    this.write(0x4015, 0);
    this.frameStep = 0;
    this.frameCycleCounter = 0;
    this.frameIrqFlag = false;
    this.samples.length = 0;
  }

  setReadMemory(readMemory) {
    this.readMemory = readMemory;
    this.dmc.readMemory = readMemory;
  }

  irqAsserted() {
    return this.frameIrqFlag || this.dmc.irqFlag;
  }

  write(address, value) {
    const byte = value & 0xff;
    if (address >= 0x4000 && address <= 0x4003) {
      this.pulse1.writeRegister(address - 0x4000, byte);
    } else if (address >= 0x4004 && address <= 0x4007) {
      this.pulse2.writeRegister(address - 0x4004, byte);
    } else if (address >= 0x4008 && address <= 0x400b) {
      this.triangle.writeRegister(address - 0x4008, byte);
    } else if (address >= 0x400c && address <= 0x400f) {
      this.noise.writeRegister(address - 0x400c, byte);
    } else if (address >= 0x4010 && address <= 0x4013) {
      this.dmc.writeRegister(address - 0x4010, byte);
    } else if (address === 0x4015) {
      this.pulse1.length.setEnabled((byte & 0x01) !== 0);
      this.pulse2.length.setEnabled((byte & 0x02) !== 0);
      this.triangle.length.setEnabled((byte & 0x04) !== 0);
      this.noise.length.setEnabled((byte & 0x08) !== 0);
      this.dmc.setEnabled((byte & 0x10) !== 0);
    } else if (address === 0x4017) {
      this.frameCounterMode5 = (byte & 0x80) !== 0;
      this.frameIrqInhibit = (byte & 0x40) !== 0;
      if (this.frameIrqInhibit) {
        this.frameIrqFlag = false;
      }
      this.frameStep = 0;
      this.frameCycleCounter = 0;
      if (this.frameCounterMode5) {
        this.clockQuarterFrame();
        this.clockHalfFrame();
      }
    }
  }

  readStatus() {
    let value = 0;
    if (this.pulse1.length.active()) {
      value |= 0x01;
    }
    if (this.pulse2.length.active()) {
      value |= 0x02;
    }
    if (this.triangle.length.active()) {
      value |= 0x04;
    }
    if (this.noise.length.active()) {
      value |= 0x08;
    }
    if (this.dmc.bytesRemaining > 0) {
      value |= 0x10;
    }
    if (this.frameIrqFlag) {
      value |= 0x40;
    }
    if (this.dmc.irqFlag) {
      value |= 0x80;
    }
    this.frameIrqFlag = false;
    return value;
  }

  clockQuarterFrame() {
    this.pulse1.envelope.clock();
    this.pulse2.envelope.clock();
    this.noise.envelope.clock();
    this.triangle.clockLinear();
  }

  clockHalfFrame() {
    this.pulse1.length.clock();
    this.pulse2.length.clock();
    this.triangle.length.clock();
    this.noise.length.clock();
    this.pulse1.clockSweep();
    this.pulse2.clockSweep();
  }

  clockFrameCounter() {
    this.frameCycleCounter += 1;
    const stepLengths = this.frameCounterMode5
      ? [7457, 7456, 7457, 7458, 7452]
      : [7457, 7456, 7457, 7458];
    if (this.frameCycleCounter < stepLengths[this.frameStep]) {
      return;
    }
    this.frameCycleCounter = 0;
    const step = this.frameStep;
    this.frameStep = (this.frameStep + 1) % stepLengths.length;
    if (this.frameCounterMode5) {
      if (step === 0 || step === 1 || step === 3) {
        this.clockQuarterFrame();
      }
      if (step === 1 || step === 3) {
        this.clockHalfFrame();
      }
    } else {
      this.clockQuarterFrame();
      if (step === 1 || step === 3) {
        this.clockHalfFrame();
      }
      if (step === 3 && !this.frameIrqInhibit) {
        this.frameIrqFlag = true;
      }
    }
  }

  mix() {
    const pulseSum = this.pulse1.output() + this.pulse2.output();
    const pulseOut = pulseSum === 0 ? 0 : 95.88 / (8128 / pulseSum + 100);
    const tndInput =
      this.triangle.output() / 8227 +
      this.noise.output() / 12241 +
      this.dmc.output() / 22638;
    const tndOut = tndInput === 0 ? 0 : 159.79 / (1 / tndInput + 100);
    return pulseOut + tndOut;
  }

  step(cycles) {
    for (let i = 0; i < cycles; i += 1) {
      this.totalCycles += 1;
      this.triangle.clockTimer();
      this.dmc.clockTimer();
      this.apuCycleToggle = !this.apuCycleToggle;
      if (this.apuCycleToggle) {
        this.pulse1.clockTimer();
        this.pulse2.clockTimer();
        this.noise.clockTimer();
      }
      this.clockFrameCounter();
      this.sampleAccumulator += this.sampleRate;
      if (this.sampleAccumulator >= this.cpuClockHz) {
        this.sampleAccumulator -= this.cpuClockHz;
        this.samples.push(this.mix());
      }
    }
    const stalls = this.dmc.stallCycles;
    this.dmc.stallCycles = 0;
    return stalls;
  }

  drainSamples() {
    const out = Float32Array.from(this.samples);
    this.samples.length = 0;
    return out;
  }

  peekSamples() {
    return Float32Array.from(this.samples);
  }

  serialize() {
    return {
      pulse1: this.pulse1.serialize(),
      pulse2: this.pulse2.serialize(),
      triangle: this.triangle.serialize(),
      noise: this.noise.serialize(),
      dmc: this.dmc.serialize(),
      frameCounterMode5: this.frameCounterMode5,
      frameIrqInhibit: this.frameIrqInhibit,
      frameIrqFlag: this.frameIrqFlag,
      frameStep: this.frameStep,
      frameCycleCounter: this.frameCycleCounter,
      apuCycleToggle: this.apuCycleToggle,
      sampleAccumulator: this.sampleAccumulator,
      totalCycles: this.totalCycles,
    };
  }

  restore(state) {
    this.pulse1.restore(state.pulse1);
    this.pulse2.restore(state.pulse2);
    this.triangle.restore(state.triangle);
    this.noise.restore(state.noise);
    this.dmc.restore(state.dmc);
    this.dmc.readMemory = this.readMemory;
    this.frameCounterMode5 = state.frameCounterMode5;
    this.frameIrqInhibit = state.frameIrqInhibit;
    this.frameIrqFlag = state.frameIrqFlag;
    this.frameStep = state.frameStep;
    this.frameCycleCounter = state.frameCycleCounter;
    this.apuCycleToggle = state.apuCycleToggle;
    this.sampleAccumulator = state.sampleAccumulator;
    this.totalCycles = state.totalCycles;
    this.samples.length = 0;
  }
}
