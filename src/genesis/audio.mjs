const PSG_CLOCK = 3579545;
const YM_CLOCK = 7670454;
export class SN76489 {
  constructor(options = {}) {
    this.clock = options.clock ?? PSG_CLOCK;
    this.sampleRate = options.sampleRate ?? 44100;
    this.reset();
  }
  reset() {
    this.periods = [0, 0, 0, 0];
    this.volumes = [15, 15, 15, 15];
    this.counters = [0, 0, 0, 0];
    this.outputs = [1, 1, 1, 1];
    this.noiseControl = 0;
    this.lfsr = 0x8000;
    this.latchedChannel = 0;
    this.latchedType = 0;
  }
  write(value) {
    value &= 0xff;
    if (value & 0x80) {
      this.latchedChannel = (value >> 5) & 3;
      this.latchedType = (value >> 4) & 1;
      if (this.latchedType === 1) {
        this.volumes[this.latchedChannel] = value & 0x0f;
      } else if (this.latchedChannel === 3) {
        this.noiseControl = value & 7;
        this.lfsr = 0x8000;
      } else {
        this.periods[this.latchedChannel] =
          (this.periods[this.latchedChannel] & 0x3f0) | (value & 0x0f);
      }
      return;
    }
    if (this.latchedType === 1) {
      this.volumes[this.latchedChannel] = value & 0x0f;
    } else if (this.latchedChannel < 3) {
      this.periods[this.latchedChannel] =
        (this.periods[this.latchedChannel] & 0x0f) | ((value & 0x3f) << 4);
    }
  }
  setTone(channel, frequency, volume = 0) {
    if (channel < 0 || channel > 2) throw new RangeError("PSG tone channel 0..2");
    const period = Math.max(1, Math.round(this.clock / (32 * frequency)));
    this.periods[channel] = Math.min(0x3ff, period);
    this.volumes[channel] = volume & 0x0f;
  }
  setNoise(control, volume = 0) {
    this.noiseControl = control & 7;
    this.volumes[3] = volume & 0x0f;
    this.lfsr = 0x8000;
  }
  toneFrequency(channel) {
    const period = this.periods[channel];
    return period === 0 ? 0 : this.clock / (32 * period);
  }
  noisePeriod() {
    const rate = this.noiseControl & 3;
    if (rate === 3) return Math.max(1, this.periods[2]);
    return [16, 32, 64][rate];
  }
  stepNoise() {
    const white = (this.noiseControl & 4) !== 0;
    const feedback = white
      ? ((this.lfsr & 1) ^ ((this.lfsr >> 3) & 1))
      : (this.lfsr & 1);
    this.lfsr = (this.lfsr >> 1) | (feedback << 15);
    this.outputs[3] = this.lfsr & 1 ? 1 : -1;
  }
  renderSample() {
    const cyclesPerSample = this.clock / 16 / this.sampleRate;
    let mix = 0;
    for (let ch = 0; ch < 3; ch++) {
      if (this.periods[ch] > 0 && this.volumes[ch] < 15) {
        this.counters[ch] -= cyclesPerSample;
        while (this.counters[ch] <= 0) {
          this.counters[ch] += this.periods[ch];
          this.outputs[ch] = -this.outputs[ch];
        }
        const amplitude = Math.pow(10, -this.volumes[ch] * 2 / 20) * 0.25;
        mix += this.outputs[ch] * amplitude;
      }
    }
    if (this.volumes[3] < 15) {
      this.counters[3] -= cyclesPerSample;
      while (this.counters[3] <= 0) {
        this.counters[3] += this.noisePeriod();
        this.stepNoise();
      }
      const amplitude = Math.pow(10, -this.volumes[3] * 2 / 20) * 0.25;
      mix += this.outputs[3] * amplitude;
    }
    return Math.max(-1, Math.min(1, mix));
  }
  render(count) {
    const out = new Float32Array(count);
    for (let i = 0; i < count; i++) out[i] = this.renderSample();
    return out;
  }
  serialize() {
    return {
      periods: this.periods.slice(),
      volumes: this.volumes.slice(),
      counters: this.counters.slice(),
      outputs: this.outputs.slice(),
      noiseControl: this.noiseControl,
      lfsr: this.lfsr,
      latchedChannel: this.latchedChannel,
      latchedType: this.latchedType,
    };
  }
  deserialize(state) {
    this.periods = state.periods.slice();
    this.volumes = state.volumes.slice();
    this.counters = state.counters.slice();
    this.outputs = state.outputs.slice();
    this.noiseControl = state.noiseControl;
    this.lfsr = state.lfsr;
    this.latchedChannel = state.latchedChannel;
    this.latchedType = state.latchedType;
  }
}
const ALGORITHMS = [
  [[0, 1], [1, 2], [2, 3]],
  [[0, 2], [1, 2], [2, 3]],
  [[0, 3], [1, 3], [2, 3]],
  [[0, 1], [1, 3], [2, 3]],
  [[0, 1], [2, 3]],
  [[0, 1], [0, 2], [0, 3]],
  [[0, 1], [2, -1]],
  [[0, -1], [1, -1], [2, -1]],
];
const CARRIERS = [
  [3], [3], [3], [3], [1, 3], [1, 2, 3], [1, 2, 3], [0, 1, 2, 3],
];
class FMOperator {
  constructor() { this.reset(); }
  reset() {
    this.detune = 0;
    this.multiple = 1;
    this.totalLevel = 127;
    this.keyScale = 0;
    this.attackRate = 31;
    this.decayRate = 0;
    this.sustainRate = 0;
    this.sustainLevel = 0;
    this.releaseRate = 15;
    this.phase = 0;
    this.envelope = 0;
    this.state = "off";
    this.previousOutput = 0;
    this.output = 0;
  }
  keyOn() {
    this.phase = 0;
    this.state = "attack";
    this.envelope = 0;
  }
  keyOff() {
    if (this.state !== "off") this.state = "release";
  }
  stepEnvelope(sampleRate) {
    const rateScale = 44100 / sampleRate;
    if (this.state === "attack") {
      const step = (this.attackRate + 1) / 32 * 0.02 * rateScale;
      this.envelope = Math.min(1, this.envelope + Math.max(step, 0.0005));
      if (this.envelope >= 1) this.state = "decay";
    } else if (this.state === "decay") {
      const sustain = 1 - this.sustainLevel / 15;
      const step = this.decayRate / 31 * 0.005 * rateScale;
      this.envelope = Math.max(sustain, this.envelope - step);
      if (this.envelope <= sustain) this.state = "sustain";
    } else if (this.state === "sustain") {
      const step = this.sustainRate / 31 * 0.002 * rateScale;
      this.envelope = Math.max(0, this.envelope - step);
    } else if (this.state === "release") {
      const step = (this.releaseRate + 1) / 16 * 0.01 * rateScale;
      this.envelope = Math.max(0, this.envelope - step);
      if (this.envelope <= 0) this.state = "off";
    }
    return this.envelope;
  }
  level() {
    return Math.pow(10, -this.totalLevel * 0.75 / 20);
  }
}
class FMChannel {
  constructor() {
    this.operators = [new FMOperator(), new FMOperator(), new FMOperator(), new FMOperator()];
    this.algorithm = 7;
    this.feedback = 0;
    this.fNumber = 0;
    this.block = 4;
    this.panLeft = true;
    this.panRight = true;
    this.ams = 0;
    this.fms = 0;
    this.keyOnMask = 0;
  }
  frequency(clock) {
    return this.fNumber * Math.pow(2, this.block - 1) * clock / 144 / 1048576;
  }
  setFrequencyHz(hz, clock) {
    let block = 0;
    let fnum = hz * 144 * 1048576 / clock;
    while (fnum >= 2048 && block < 7) {
      fnum /= 2;
      block++;
    }
    while (fnum < 1024 && block > 0) {
      fnum *= 2;
      block--;
    }
    this.block = block;
    this.fNumber = Math.max(0, Math.min(2047, Math.round(fnum)));
  }
  keyOn(mask = 0x0f) {
    this.keyOnMask = mask;
    this.operators.forEach((op, i) => {
      if (mask & (1 << i)) op.keyOn();
    });
  }
  keyOff() {
    this.keyOnMask = 0;
    for (const op of this.operators) op.keyOff();
  }
  render(clock, sampleRate, lfoValue) {
    const baseFreq = this.frequency(clock);
    if (baseFreq <= 0) return 0;
    const modulations = [0, 0, 0, 0];
    const outputs = [0, 0, 0, 0];
    const opOrder = [0, 1, 2, 3];
    for (const i of opOrder) {
      const op = this.operators[i];
      const envelope = op.stepEnvelope(sampleRate);
      if (envelope <= 0 && op.state === "off") {
        outputs[i] = 0;
        continue;
      }
      let modulation = 0;
      for (const [source, dest] of ALGORITHMS[this.algorithm]) {
        if (dest === i) modulation += outputs[source];
      }
      if (i === 0 && this.feedback > 0) {
        modulation += (op.previousOutput + op.output) * 0.5 *
          Math.pow(2, this.feedback - 4);
      }
      const multiple = op.multiple === 0 ? 0.5 : op.multiple;
      const detuneFactor = Math.pow(2, op.detune / 1200);
      const vibrato = 1 + lfoValue * this.fms * 0.001;
      const freq = baseFreq * multiple * detuneFactor * vibrato;
      op.phase = (op.phase + freq / sampleRate) % 1;
      const tremolo = 1 - Math.abs(lfoValue) * this.ams * 0.02;
      const value = Math.sin(2 * Math.PI * op.phase + modulation * 2.2) *
        envelope * op.level() * tremolo;
      op.previousOutput = op.output;
      op.output = value;
      outputs[i] = value;
      modulations[i] = modulation;
    }
    let mix = 0;
    for (const carrier of CARRIERS[this.algorithm]) mix += outputs[carrier];
    return mix / CARRIERS[this.algorithm].length;
  }
}
export class YM2612 {
  constructor(options = {}) {
    this.clock = options.clock ?? YM_CLOCK;
    this.sampleRate = options.sampleRate ?? 44100;
    this.channels = Array.from({ length: 6 }, () => new FMChannel());
    this.registers = [new Uint8Array(256), new Uint8Array(256)];
    this.addressLatch = [0, 0];
    this.timerA = 0;
    this.timerB = 0;
    this.timerACounter = 0;
    this.timerBCounter = 0;
    this.timerAEnabled = false;
    this.timerBEnabled = false;
    this.status = 0;
    this.lfoEnabled = false;
    this.lfoFrequency = 0;
    this.lfoPhase = 0;
    this.dacEnabled = false;
    this.dacValue = 128;
    this.channel3Mode = 0;
  }
  reset() {
    for (const channel of this.channels) {
      channel.keyOff();
      channel.algorithm = 7;
      channel.feedback = 0;
      channel.fNumber = 0;
      for (const op of channel.operators) op.reset();
    }
    this.registers[0].fill(0);
    this.registers[1].fill(0);
    this.status = 0;
    this.dacEnabled = false;
  }
  writeAddress(bank, value) { this.addressLatch[bank & 1] = value & 0xff; }
  writeData(bank, value) {
    this.writeRegister(bank & 1, this.addressLatch[bank & 1], value & 0xff);
  }
  writePort(offset, value) {
    if (offset === 0) this.writeAddress(0, value);
    else if (offset === 1) this.writeData(0, value);
    else if (offset === 2) this.writeAddress(1, value);
    else if (offset === 3) this.writeData(1, value);
  }
  readStatus() { return this.status; }
  channelForRegister(bank, reg) {
    const slot = reg & 3;
    if (slot === 3) return null;
    return this.channels[bank * 3 + slot];
  }
  operatorForRegister(bank, reg) {
    const channel = this.channelForRegister(bank, reg);
    if (!channel) return null;
    const opIndex = [0, 2, 1, 3][(reg >> 2) & 3];
    return channel.operators[opIndex];
  }
  writeRegister(bank, reg, value) {
    bank &= 1;
    reg &= 0xff;
    value &= 0xff;
    this.registers[bank][reg] = value;
    if (bank === 0 && reg === 0x22) {
      this.lfoEnabled = (value & 8) !== 0;
      this.lfoFrequency = value & 7;
      return;
    }
    if (bank === 0 && reg === 0x24) { this.timerA = (this.timerA & 3) | (value << 2); return; }
    if (bank === 0 && reg === 0x25) { this.timerA = (this.timerA & 0x3fc) | (value & 3); return; }
    if (bank === 0 && reg === 0x26) { this.timerB = value; return; }
    if (bank === 0 && reg === 0x27) {
      this.channel3Mode = (value >> 6) & 3;
      this.timerAEnabled = (value & 1) !== 0;
      this.timerBEnabled = (value & 2) !== 0;
      if (value & 0x10) this.status &= ~1;
      if (value & 0x20) this.status &= ~2;
      return;
    }
    if (bank === 0 && reg === 0x28) {
      const channelIndex = (value & 3) + ((value & 4) ? 3 : 0);
      if ((value & 3) === 3) return;
      const mask = (value >> 4) & 0x0f;
      if (mask === 0) this.channels[channelIndex].keyOff();
      else this.channels[channelIndex].keyOn(mask);
      return;
    }
    if (bank === 0 && reg === 0x2a) { this.dacValue = value; return; }
    if (bank === 0 && reg === 0x2b) { this.dacEnabled = (value & 0x80) !== 0; return; }
    if (reg >= 0x30 && reg <= 0x9f) {
      const op = this.operatorForRegister(bank, reg);
      if (!op) return;
      const group = reg & 0xf0;
      if (group === 0x30) {
        op.multiple = value & 0x0f;
        const detuneRaw = (value >> 4) & 7;
        op.detune = detuneRaw < 4 ? detuneRaw * 4 : -(detuneRaw - 4) * 4;
      } else if (group === 0x40) {
        op.totalLevel = value & 0x7f;
      } else if (group === 0x50) {
        op.keyScale = (value >> 6) & 3;
        op.attackRate = value & 0x1f;
      } else if (group === 0x60) {
        op.decayRate = value & 0x1f;
      } else if (group === 0x70) {
        op.sustainRate = value & 0x1f;
      } else if (group === 0x80) {
        op.sustainLevel = (value >> 4) & 0x0f;
        op.releaseRate = value & 0x0f;
      }
      return;
    }
    if (reg >= 0xa0 && reg <= 0xa2) {
      const channel = this.channelForRegister(bank, reg);
      if (channel) channel.fNumber = (channel.fNumber & 0x700) | value;
      return;
    }
    if (reg >= 0xa4 && reg <= 0xa6) {
      const channel = this.channelForRegister(bank, reg);
      if (channel) {
        channel.block = (value >> 3) & 7;
        channel.fNumber = (channel.fNumber & 0xff) | ((value & 7) << 8);
      }
      return;
    }
    if (reg >= 0xb0 && reg <= 0xb2) {
      const channel = this.channelForRegister(bank, reg);
      if (channel) {
        channel.algorithm = value & 7;
        channel.feedback = (value >> 3) & 7;
      }
      return;
    }
    if (reg >= 0xb4 && reg <= 0xb6) {
      const channel = this.channelForRegister(bank, reg);
      if (channel) {
        channel.panLeft = (value & 0x80) !== 0;
        channel.panRight = (value & 0x40) !== 0;
        channel.ams = (value >> 4) & 3;
        channel.fms = value & 7;
      }
    }
  }
  programChannel(index, patch) {
    const channel = this.channels[index];
    if (!channel) throw new RangeError("YM2612 channel 0..5");
    channel.algorithm = patch.algorithm ?? 7;
    channel.feedback = patch.feedback ?? 0;
    channel.panLeft = patch.panLeft !== false;
    channel.panRight = patch.panRight !== false;
    if (patch.frequency) channel.setFrequencyHz(patch.frequency, this.clock);
    (patch.operators ?? []).forEach((opPatch, i) => {
      Object.assign(channel.operators[i], opPatch);
    });
    return channel;
  }
  noteOn(index, frequency, patch = {}) {
    this.programChannel(index, { ...patch, frequency });
    const channel = this.channels[index];
    for (const op of channel.operators) {
      if (op.totalLevel === 127 && patch.operators === undefined) op.totalLevel = 0;
      if (op.attackRate === 0) op.attackRate = 31;
    }
    channel.keyOn(0x0f);
  }
  noteOff(index) { this.channels[index].keyOff(); }
  advanceTimers(samples) {
    const cycles = samples * this.clock / this.sampleRate;
    if (this.timerAEnabled) {
      this.timerACounter += cycles / 144;
      const period = 1024 - this.timerA;
      if (period > 0 && this.timerACounter >= period) {
        this.timerACounter %= period;
        this.status |= 1;
      }
    }
    if (this.timerBEnabled) {
      this.timerBCounter += cycles / 2304;
      const period = 256 - this.timerB;
      if (period > 0 && this.timerBCounter >= period) {
        this.timerBCounter %= period;
        this.status |= 2;
      }
    }
  }
  lfoValue() {
    if (!this.lfoEnabled) return 0;
    const frequencies = [3.98, 5.56, 6.02, 6.37, 6.88, 9.63, 48.1, 72.2];
    this.lfoPhase = (this.lfoPhase + frequencies[this.lfoFrequency] / this.sampleRate) % 1;
    return Math.sin(2 * Math.PI * this.lfoPhase);
  }
  renderStereoSample() {
    const lfo = this.lfoValue();
    let left = 0;
    let right = 0;
    this.channels.forEach((channel, index) => {
      if (index === 5 && this.dacEnabled) {
        const dac = (this.dacValue - 128) / 128 * 0.5;
        if (channel.panLeft) left += dac;
        if (channel.panRight) right += dac;
        return;
      }
      const sample = channel.render(this.clock, this.sampleRate, lfo) * 0.35;
      if (channel.panLeft) left += sample;
      if (channel.panRight) right += sample;
    });
    return [Math.max(-1, Math.min(1, left)), Math.max(-1, Math.min(1, right))];
  }
  render(count) {
    const out = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      const [left, right] = this.renderStereoSample();
      out[i * 2] = left;
      out[i * 2 + 1] = right;
    }
    this.advanceTimers(count);
    return out;
  }
  renderMono(count) {
    const stereo = this.render(count);
    const out = new Float32Array(count);
    for (let i = 0; i < count; i++) out[i] = (stereo[i * 2] + stereo[i * 2 + 1]) / 2;
    return out;
  }
  serialize() {
    return {
      registers: this.registers.map((bank) => Array.from(bank)),
      channels: this.channels.map((channel) => ({
        algorithm: channel.algorithm,
        feedback: channel.feedback,
        fNumber: channel.fNumber,
        block: channel.block,
        panLeft: channel.panLeft,
        panRight: channel.panRight,
        operators: channel.operators.map((op) => ({ ...op })),
      })),
      status: this.status,
      dacEnabled: this.dacEnabled,
      dacValue: this.dacValue,
      timerA: this.timerA,
      timerB: this.timerB,
    };
  }
  deserialize(state) {
    this.registers = state.registers.map((bank) => Uint8Array.from(bank));
    state.channels.forEach((saved, i) => {
      const channel = this.channels[i];
      Object.assign(channel, {
        algorithm: saved.algorithm,
        feedback: saved.feedback,
        fNumber: saved.fNumber,
        block: saved.block,
        panLeft: saved.panLeft,
        panRight: saved.panRight,
      });
      saved.operators.forEach((opState, j) => Object.assign(channel.operators[j], opState));
    });
    this.status = state.status;
    this.dacEnabled = state.dacEnabled;
    this.dacValue = state.dacValue;
    this.timerA = state.timerA;
    this.timerB = state.timerB;
  }
}
export class GenesisAudio {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate ?? 44100;
    this.psg = new SN76489({ sampleRate: this.sampleRate });
    this.ym2612 = new YM2612({ sampleRate: this.sampleRate });
    this.masterVolume = options.masterVolume ?? 0.9;
  }
  writePsg(value) { this.psg.write(value); }
  writeYm(offset, value) { this.ym2612.writePort(offset, value); }
  render(count) {
    const fm = this.ym2612.render(count);
    const psg = this.psg.render(count);
    const out = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      out[i * 2] = Math.max(-1, Math.min(1, (fm[i * 2] + psg[i] * 0.6) * this.masterVolume));
      out[i * 2 + 1] = Math.max(-1, Math.min(1, (fm[i * 2 + 1] + psg[i] * 0.6) * this.masterVolume));
    }
    return out;
  }
  renderMono(count) {
    const stereo = this.render(count);
    const out = new Float32Array(count);
    for (let i = 0; i < count; i++) out[i] = (stereo[i * 2] + stereo[i * 2 + 1]) / 2;
    return out;
  }
  serialize() {
    return { psg: this.psg.serialize(), ym2612: this.ym2612.serialize(), masterVolume: this.masterVolume };
  }
  deserialize(state) {
    this.psg.deserialize(state.psg);
    this.ym2612.deserialize(state.ym2612);
    this.masterVolume = state.masterVolume;
  }
  reset() {
    this.psg.reset();
    this.ym2612.reset();
  }
}
export function rms(samples) {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / samples.length);
}
export function peak(samples) {
  let max = 0;
  for (const sample of samples) max = Math.max(max, Math.abs(sample));
  return max;
}
