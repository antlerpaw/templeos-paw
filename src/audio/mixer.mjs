import { clamp, dbToGain, gainToDb, panLawGains, peakOf, rmsOf } from './util.mjs';
import { Limiter, Compressor } from './effects.mjs';
export class MixerChannel {
  constructor(name, opts = {}) {
    this.name = name;
    this.gainDb = opts.gainDb ?? 0;
    this.pan = clamp(opts.pan ?? 0, -1, 1);
    this.muted = opts.muted ?? false;
    this.solo = opts.solo ?? false;
    this.sends = new Map();
    this.peak = 0;
    this.rms = 0;
    this.meterDecay = 0.92;
  }
  get gain() { return dbToGain(this.gainDb); }
  setGainDb(db) { this.gainDb = clamp(db, -60, 24); }
  setPan(pan) { this.pan = clamp(pan, -1, 1); }
  setSend(busName, amount) {
    this.sends.set(busName, clamp(amount, 0, 1.5));
  }
  getSend(busName) { return this.sends.get(busName) ?? 0; }
  updateMeters(buffer) {
    const peak = peakOf(buffer);
    this.peak = Math.max(peak, this.peak * this.meterDecay);
    this.rms = rmsOf(buffer);
  }
  resetMeters() { this.peak = 0; this.rms = 0; }
  get peakDb() { return gainToDb(this.peak); }
}
export class Mixer {
  constructor(opts = {}) {
    this.sampleRate = opts.sampleRate ?? 44100;
    this.masterGainDb = opts.masterGainDb ?? 0;
    this.channels = new Map();
    this.buses = new Map();
    this.limiter = new Limiter({
      ceiling: opts.ceiling ?? 0.98, sampleRate: this.sampleRate,
    });
    this.useLimiter = opts.useLimiter ?? true;
    this.masterPeak = 0;
  }
  addChannel(name, opts = {}) {
    if (this.channels.has(name)) throw new RangeError(`duplicate channel ${name}`);
    const channel = new MixerChannel(name, opts);
    this.channels.set(name, channel);
    return channel;
  }
  getChannel(name) {
    const channel = this.channels.get(name);
    if (!channel) throw new RangeError(`unknown channel ${name}`);
    return channel;
  }
  removeChannel(name) { return this.channels.delete(name); }
  addBus(name, effect = null, opts = {}) {
    this.buses.set(name, {
      name, effect, gainDb: opts.gainDb ?? 0,
      pan: clamp(opts.pan ?? 0, -1, 1),
    });
    return this.buses.get(name);
  }
  get anySolo() {
    for (const ch of this.channels.values()) if (ch.solo) return true;
    return false;
  }
  isAudible(channel) {
    if (channel.muted) return false;
    if (this.anySolo && !channel.solo) return false;
    return true;
  }
  mix(inputs) {
    const entries = Object.entries(inputs);
    let length = 0;
    for (const [, buf] of entries) length = Math.max(length, buf.length);
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    const busBuffers = new Map();
    for (const busName of this.buses.keys()) {
      busBuffers.set(busName, new Float32Array(length));
    }
    for (const [name, buffer] of entries) {
      const channel = this.channels.get(name) ?? this.addChannel(name);
      channel.updateMeters(buffer);
      if (!this.isAudible(channel)) continue;
      const gains = panLawGains(channel.pan);
      const gain = channel.gain;
      for (let i = 0; i < buffer.length; i++) {
        left[i] += buffer[i] * gain * gains.left;
        right[i] += buffer[i] * gain * gains.right;
      }
      for (const [busName, amount] of channel.sends) {
        const busBuf = busBuffers.get(busName);
        if (!busBuf) continue;
        for (let i = 0; i < buffer.length; i++) {
          busBuf[i] += buffer[i] * amount;
        }
      }
    }
    for (const [busName, bus] of this.buses) {
      let wet = busBuffers.get(busName);
      if (!wet || peakOf(wet) === 0) continue;
      if (bus.effect) wet = bus.effect.process(wet);
      const gains = panLawGains(bus.pan);
      const gain = dbToGain(bus.gainDb);
      for (let i = 0; i < length; i++) {
        left[i] += wet[i] * gain * gains.left;
        right[i] += wet[i] * gain * gains.right;
      }
    }
    const master = dbToGain(this.masterGainDb);
    for (let i = 0; i < length; i++) {
      left[i] *= master;
      right[i] *= master;
    }
    if (this.useLimiter) {
      const limitedL = this.limiter.process(left);
      this.limiter.reset();
      const limitedR = this.limiter.process(right);
      left.set(limitedL);
      right.set(limitedR);
    }
    this.masterPeak = Math.max(peakOf(left), peakOf(right));
    return { left, right };
  }
  mixMono(inputs) {
    const { left, right } = this.mix(inputs);
    const out = new Float32Array(left.length);
    for (let i = 0; i < left.length; i++) out[i] = (left[i] + right[i]) / 2;
    return out;
  }
  resetMeters() {
    for (const ch of this.channels.values()) ch.resetMeters();
    this.masterPeak = 0;
  }
  channelReport() {
    const rows = [];
    for (const ch of this.channels.values()) {
      rows.push({
        name: ch.name, gainDb: ch.gainDb, pan: ch.pan,
        muted: ch.muted, solo: ch.solo,
        peak: ch.peak, peakDb: ch.peakDb, rms: ch.rms,
        audible: this.isAudible(ch),
      });
    }
    return rows;
  }
}
export function sumBuffers(buffers, gains = null) {
  let length = 0;
  for (const b of buffers) length = Math.max(length, b.length);
  const out = new Float32Array(length);
  buffers.forEach((buffer, idx) => {
    const gain = gains ? gains[idx] ?? 1 : 1;
    for (let i = 0; i < buffer.length; i++) out[i] += buffer[i] * gain;
  });
  return out;
}
export function gainStage(buffer, gainDb) {
  const gain = dbToGain(gainDb);
  const out = new Float32Array(buffer.length);
  for (let i = 0; i < buffer.length; i++) out[i] = buffer[i] * gain;
  return out;
}
export class LevelMeter {
  constructor(opts = {}) {
    this.sampleRate = opts.sampleRate ?? 44100;
    this.peakHoldSeconds = opts.peakHoldSeconds ?? 1;
    this.peak = 0;
    this.heldPeak = 0;
    this.holdSamplesLeft = 0;
    this.rmsWindow = Math.round((opts.rmsWindowMs ?? 50) * 0.001 *
      this.sampleRate);
    this.history = [];
  }
  push(buffer) {
    const peak = peakOf(buffer);
    this.peak = peak;
    if (peak >= this.heldPeak) {
      this.heldPeak = peak;
      this.holdSamplesLeft = Math.round(
        this.peakHoldSeconds * this.sampleRate);
    } else {
      this.holdSamplesLeft -= buffer.length;
      if (this.holdSamplesLeft <= 0) this.heldPeak = peak;
    }
    const window = buffer.slice(-this.rmsWindow);
    this.rms = rmsOf(window);
    this.history.push({ peak, rms: this.rms });
    if (this.history.length > 512) this.history.shift();
    return this.reading();
  }
  reading() {
    return {
      peak: this.peak,
      peakDb: gainToDb(this.peak),
      heldPeak: this.heldPeak,
      heldPeakDb: gainToDb(this.heldPeak),
      rms: this.rms ?? 0,
      rmsDb: gainToDb(this.rms ?? 0),
      crestFactorDb: gainToDb(this.peak) - gainToDb(this.rms ?? 0),
      clipping: this.peak >= 1,
    };
  }
  reset() {
    this.peak = 0;
    this.heldPeak = 0;
    this.rms = 0;
    this.history = [];
  }
}
export class SidechainCompressor extends Compressor {
  processWithSidechain(buffer, sidechain) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) {
      const key = i < sidechain.length ? Math.abs(sidechain[i]) : 0;
      const coeff = key > this.envelope
        ? this.coefficient(this.attack)
        : this.coefficient(this.release);
      this.envelope = coeff * this.envelope + (1 - coeff) * key;
      const envDb = this.envelope > 1e-9
        ? 20 * Math.log10(this.envelope) : -120;
      let gr = 0;
      if (envDb > this.thresholdDb) {
        const over = envDb - this.thresholdDb;
        gr = over - over / this.ratio;
      }
      this.gainReductionDb = gr;
      out[i] = buffer[i] * dbToGain(-gr + this.makeupDb);
    }
    return out;
  }
}
export function duckingGain(sidechainLevel, threshold = 0.4, amount = 0.6) {
  if (sidechainLevel <= threshold) return 1;
  const over = clamp((sidechainLevel - threshold) / (1 - threshold), 0, 1);
  return 1 - over * clamp(amount, 0, 1);
}
