import { IO, noteFrequency, noteName } from "./constants.mjs";
import { ByteWriter, clamp } from "./util.mjs";

export const DUTY_CYCLES = [0.125, 0.25, 0.5, 0.75];
export class SquareChannel {
  constructor(index) {
    this.index = index;
    this.reset();
  }
  reset() {
    this.frequency = 440;
    this.duty = 2;
    this.volume = 0;
    this.phase = 0;
    this.enabled = false;
    this.length = 0;
    this.lengthEnabled = false;
    this.envPeriod = 0;
    this.envDirection = 1;
    this.envTimer = 0;
    this.envVolume = 0;
    this.sweepShift = 0;
    this.sweepPeriod = 0;
    this.sweepTimer = 0;
    this.sweepNegate = false;
  }
  trigger() {
    this.enabled = true;
    this.phase = 0;
    this.envVolume = this.volume;
    this.envTimer = this.envPeriod;
    this.sweepTimer = this.sweepPeriod;
    if (this.length === 0) this.length = 64;
  }
  setFrequencyHz(hz) {
    this.frequency = clamp(hz, 20, 12000);
  }
  setNote(midi) {
    this.setFrequencyHz(noteFrequency(midi));
    this.midi = midi;
  }
  tickEnvelope() {
    if (this.envPeriod === 0) return;
    if (--this.envTimer > 0) return;
    this.envTimer = this.envPeriod;
    this.envVolume = clamp(this.envVolume + this.envDirection, 0, 15);
    if (this.envVolume === 0 && this.envDirection < 0) this.enabled = false;
  }
  tickLength() {
    if (!this.lengthEnabled || this.length === 0) return;
    this.length--;
    if (this.length === 0) this.enabled = false;
  }
  tickSweep() {
    if (this.sweepPeriod === 0 || this.sweepShift === 0) return;
    if (--this.sweepTimer > 0) return;
    this.sweepTimer = this.sweepPeriod;
    const delta = this.frequency / (1 << this.sweepShift);
    this.frequency = clamp(
      this.frequency + (this.sweepNegate ? -delta : delta), 20, 12000);
  }
  sample(sampleRate) {
    if (!this.enabled || this.envVolume === 0) return 0;
    this.phase += this.frequency / sampleRate;
    if (this.phase >= 1) this.phase -= Math.floor(this.phase);
    const level = this.phase < DUTY_CYCLES[this.duty] ? 1 : -1;
    return level * (this.envVolume / 15);
  }
  snapshot() {
    return { ...this };
  }
  restore(state) {
    Object.assign(this, state);
  }
}
export class NoiseChannel {
  constructor() {
    this.reset();
  }
  reset() {
    this.volume = 0;
    this.envVolume = 0;
    this.envPeriod = 0;
    this.envDirection = -1;
    this.envTimer = 0;
    this.enabled = false;
    this.lfsr = 0x7fff;
    this.clockShift = 4;
    this.widthMode = false;
    this.phase = 0;
    this.length = 0;
    this.lengthEnabled = false;
  }
  trigger() {
    this.enabled = true;
    this.lfsr = 0x7fff;
    this.envVolume = this.volume;
    this.envTimer = this.envPeriod;
    if (this.length === 0) this.length = 64;
  }
  tickEnvelope() {
    if (this.envPeriod === 0) return;
    if (--this.envTimer > 0) return;
    this.envTimer = this.envPeriod;
    this.envVolume = clamp(this.envVolume + this.envDirection, 0, 15);
  }
  tickLength() {
    if (!this.lengthEnabled || this.length === 0) return;
    if (--this.length === 0) this.enabled = false;
  }
  clockLfsr() {
    const xorBit = (this.lfsr & 1) ^ ((this.lfsr >> 1) & 1);
    this.lfsr = (this.lfsr >> 1) | (xorBit << 14);
    if (this.widthMode) {
      this.lfsr = (this.lfsr & ~(1 << 6)) | (xorBit << 6);
    }
    return (this.lfsr & 1) === 0 ? 1 : -1;
  }
  sample(sampleRate) {
    if (!this.enabled || this.envVolume === 0) return 0;
    const rate = 524288 / (1 << this.clockShift);
    this.phase += rate / sampleRate;
    let level = (this.lfsr & 1) === 0 ? 1 : -1;
    while (this.phase >= 1) {
      this.phase -= 1;
      level = this.clockLfsr();
    }
    return level * (this.envVolume / 15);
  }
  snapshot() {
    return { ...this };
  }
  restore(state) {
    Object.assign(this, state);
  }
}
export class Audio {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate ?? 44100;
    this.channels = [new SquareChannel(0), new SquareChannel(1),
      new SquareChannel(2)];
    this.noise = new NoiseChannel();
    this.masterVolume = 0.8;
    this.enabled = true;
    this.beeperLevel = 0;
    this.beeperVolume = 0.3;
    this.frameCounter = 0;
    this.cycleAccum = 0;
    this.history = [];
    this.historyLimit = 8192;
    this.onSample = options.onSample ?? null;
  }
  reset() {
    for (const channel of this.channels) channel.reset();
    this.noise.reset();
    this.beeperLevel = 0;
    this.frameCounter = 0;
    this.history.length = 0;
  }
  readIo(offset) {
    if (offset === IO.AUDIO_CTRL) {
      let bits = this.enabled ? 0x80 : 0;
      this.channels.forEach((ch, i) => {
        if (ch.enabled) bits |= 1 << i;
      });
      if (this.noise.enabled) bits |= 0x08;
      return bits;
    }
    const channel = this.channelForOffset(offset);
    if (channel) {
      const reg = (offset - IO.CH0_FREQ_LO) % 4;
      if (reg === 0) return Math.round(channel.frequency) & 0xff;
      if (reg === 1) return (Math.round(channel.frequency) >> 8) & 0xff;
      if (reg === 2) return (channel.duty << 6) | channel.volume;
      return (channel.envPeriod << 4) |
        (channel.envDirection > 0 ? 0x08 : 0) | channel.volume;
    }
    if (offset === IO.NOISE_CTRL) return this.noise.clockShift;
    if (offset === IO.BEEPER) return this.beeperLevel ? 1 : 0;
    return null;
  }
  channelForOffset(offset) {
    if (offset >= IO.CH0_FREQ_LO && offset <= IO.CH0_ENV) return this.channels[0];
    if (offset >= IO.CH1_FREQ_LO && offset <= IO.CH1_ENV) return this.channels[1];
    if (offset >= IO.CH2_FREQ_LO && offset <= IO.CH2_ENV) return this.channels[2];
    return null;
  }
  writeIo(offset, value) {
    if (offset === IO.AUDIO_CTRL) {
      this.enabled = (value & 0x80) !== 0;
      if (!this.enabled) this.reset();
      return true;
    }
    const channel = this.channelForOffset(offset);
    if (channel) {
      const base = IO.CH0_FREQ_LO + channel.index * 4;
      const reg = offset - base;
      if (reg === 0) {
        channel.frequency = (Math.round(channel.frequency) & 0xff00) | value;
      } else if (reg === 1) {
        const raw = (Math.round(channel.frequency) & 0x00ff) |
          ((value & 0x07) << 8);
        channel.setFrequencyHz(131072 / (2048 - Math.min(2047, raw)));
        if (value & 0x80) channel.trigger();
        if (value & 0x40) channel.lengthEnabled = true;
      } else if (reg === 2) {
        channel.duty = (value >> 6) & 3;
        channel.volume = value & 0x0f;
        channel.envVolume = channel.volume;
        channel.length = 64 - ((value >> 4) & 3) * 16;
      } else {
        channel.volume = (value >> 4) & 0x0f;
        channel.envDirection = (value & 0x08) ? 1 : -1;
        channel.envPeriod = value & 0x07;
        channel.envVolume = channel.volume;
      }
      return true;
    }
    if (offset === IO.NOISE_CTRL) {
      this.noise.clockShift = (value >> 4) & 0x0f;
      this.noise.widthMode = (value & 0x08) !== 0;
      if (value & 0x80) this.noise.trigger();
      return true;
    }
    if (offset === IO.NOISE_ENV) {
      this.noise.volume = (value >> 4) & 0x0f;
      this.noise.envDirection = (value & 0x08) ? 1 : -1;
      this.noise.envPeriod = value & 0x07;
      this.noise.envVolume = this.noise.volume;
      return true;
    }
    if (offset === IO.BEEPER) {
      this.beeperLevel = value & 1;
      return true;
    }
    return false;
  }
  playNote(channelIndex, midi, volume = 12, duty = 2) {
    const channel = this.channels[channelIndex];
    if (!channel) throw new Error("bad channel");
    channel.setNote(midi);
    channel.volume = clamp(volume, 0, 15);
    channel.envVolume = channel.volume;
    channel.duty = duty & 3;
    channel.trigger();
    return noteName(midi);
  }
  playFrequency(channelIndex, hz, volume = 12) {
    const channel = this.channels[channelIndex];
    channel.setFrequencyHz(hz);
    channel.volume = clamp(volume, 0, 15);
    channel.envVolume = channel.volume;
    channel.trigger();
  }
  stopChannel(channelIndex) {
    if (channelIndex === 3) this.noise.enabled = false;
    else this.channels[channelIndex].enabled = false;
  }
  stopAll() {
    for (const channel of this.channels) channel.enabled = false;
    this.noise.enabled = false;
    this.beeperLevel = 0;
  }
  beep(hz, seconds, volume = 12) {
    this.playFrequency(2, hz, volume);
    return this.render(seconds);
  }
  step(cycles, cpuHz = 4194304) {
    this.cycleAccum += cycles;
    const frameSequencerPeriod = cpuHz / 512;
    while (this.cycleAccum >= frameSequencerPeriod) {
      this.cycleAccum -= frameSequencerPeriod;
      this.frameCounter = (this.frameCounter + 1) & 7;
      if (this.frameCounter % 2 === 0) {
        for (const ch of this.channels) ch.tickLength();
        this.noise.tickLength();
      }
      if (this.frameCounter === 2 || this.frameCounter === 6) {
        for (const ch of this.channels) ch.tickSweep();
      }
      if (this.frameCounter === 7) {
        for (const ch of this.channels) ch.tickEnvelope();
        this.noise.tickEnvelope();
      }
    }
  }
  sample() {
    if (!this.enabled) return 0;
    let mix = 0;
    for (const channel of this.channels) mix += channel.sample(this.sampleRate);
    mix += this.noise.sample(this.sampleRate);
    mix += (this.beeperLevel ? 1 : -1) * this.beeperVolume *
      (this.beeperLevel ? 1 : 0);
    const value = clamp(mix / 4 * this.masterVolume, -1, 1);
    if (this.onSample) this.onSample(value);
    return value;
  }
  render(seconds) {
    const count = Math.floor(seconds * this.sampleRate);
    const out = new Float32Array(count);
    for (let i = 0; i < count; i++) out[i] = this.sample();
    return out;
  }
  renderPcm16(seconds) {
    const floats = this.render(seconds);
    const out = new Int16Array(floats.length);
    for (let i = 0; i < floats.length; i++) {
      out[i] = Math.round(clamp(floats[i], -1, 1) * 32767);
    }
    return out;
  }
  toWav(seconds) {
    const pcm = this.renderPcm16(seconds);
    const writer = new ByteWriter(44 + pcm.length * 2);
    writer.ascii("RIFF");
    writer.u32le(36 + pcm.length * 2);
    writer.ascii("WAVE");
    writer.ascii("fmt ");
    writer.u32le(16);
    writer.u16le(1);
    writer.u16le(1);
    writer.u32le(this.sampleRate);
    writer.u32le(this.sampleRate * 2);
    writer.u16le(2);
    writer.u16le(16);
    writer.ascii("data");
    writer.u32le(pcm.length * 2);
    for (const sample of pcm) writer.u16le(sample & 0xffff);
    return writer.toBytes();
  }
  analyse(samples) {
    let peak = 0;
    let sumSquares = 0;
    let zeroCrossings = 0;
    for (let i = 0; i < samples.length; i++) {
      peak = Math.max(peak, Math.abs(samples[i]));
      sumSquares += samples[i] * samples[i];
      if (i > 0 && Math.sign(samples[i]) !== Math.sign(samples[i - 1])) {
        zeroCrossings++;
      }
    }
    return {
      peak,
      rms: samples.length ? Math.sqrt(sumSquares / samples.length) : 0,
      zeroCrossings,
      estimatedHz: samples.length
        ? zeroCrossings / 2 / (samples.length / this.sampleRate) : 0,
    };
  }
  snapshot() {
    return {
      enabled: this.enabled,
      masterVolume: this.masterVolume,
      beeperLevel: this.beeperLevel,
      frameCounter: this.frameCounter,
      channels: this.channels.map((ch) => ch.snapshot()),
      noise: this.noise.snapshot(),
    };
  }
  restore(state) {
    this.enabled = state.enabled;
    this.masterVolume = state.masterVolume;
    this.beeperLevel = state.beeperLevel;
    this.frameCounter = state.frameCounter;
    state.channels.forEach((ch, i) => this.channels[i].restore(ch));
    this.noise.restore(state.noise);
  }
}
export function parseNoteSequence(text) {
  const notes = [];
  for (const token of String(text).trim().split(/\s+/)) {
    if (token === "" || token === "-") {
      notes.push(null);
      continue;
    }
    const match = /^([A-G])(#|b)?(\d)(?::(\d+))?$/.exec(token.toUpperCase());
    if (!match) throw new Error(`bad note ${token}`);
    const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[match[1]];
    const accidental = match[2] === "#" ? 1 : match[2] === "B" ? -1 : 0;
    const midi = (Number(match[3]) + 1) * 12 + base + accidental;
    notes.push({ midi, name: noteName(midi), length: Number(match[4] ?? 1) });
  }
  return notes;
}
export class Sequencer {
  constructor(audio, channel = 0, bpm = 120) {
    this.audio = audio;
    this.channel = channel;
    this.bpm = bpm;
    this.notes = [];
    this.position = 0;
    this.playing = false;
    this.loop = false;
  }
  load(text) {
    this.notes = parseNoteSequence(text);
    this.position = 0;
    return this.notes.length;
  }
  secondsPerStep() {
    return 60 / this.bpm / 2;
  }
  step() {
    if (this.position >= this.notes.length) {
      if (!this.loop) {
        this.playing = false;
        return null;
      }
      this.position = 0;
    }
    const note = this.notes[this.position++];
    if (note === null) this.audio.stopChannel(this.channel);
    else this.audio.playNote(this.channel, note.midi, 11, 2);
    return note;
  }
  renderAll() {
    const chunks = [];
    this.position = 0;
    this.playing = true;
    while (this.position < this.notes.length) {
      const note = this.step();
      const length = note?.length ?? 1;
      chunks.push(this.audio.render(this.secondsPerStep() * length));
    }
    const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const out = new Float32Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  }
}
