import { Biquad } from './formant.mjs';
import { bufferPeak, bufferRms, clamp, clamp01, dbToGain, equalPowerPan, gainToDb, peakOf, rmsOf, softClipSample } from './util.mjs';
export class ChannelStrip {
  constructor(id, options = {}) {
    this.id = id;
    this.gainDb = options.gainDb ?? 0;
    this.pan = options.pan ?? 0;
    this.muted = options.muted ?? false;
    this.solo = options.solo ?? false;
    this.eq = { lowDb: options.lowDb ?? 0, midDb: options.midDb ?? 0, highDb: options.highDb ?? 0 };
    this.reverbSend = options.reverbSend ?? 0.32;
    this.width = options.width ?? 1;
  }
  get gain() {
    return dbToGain(this.gainDb);
  }
  processMono(signal, sampleRate) {
    const filters = [
      new Biquad(sampleRate).setLowShelf(220, 0.7, this.eq.lowDb),
      new Biquad(sampleRate).setPeaking(1100, 0.9, this.eq.midDb),
      new Biquad(sampleRate).setHighShelf(5200, 0.7, this.eq.highDb),
    ];
    const out = new Float32Array(signal.length);
    for (let i = 0; i < signal.length; i++) {
      let sample = signal[i];
      for (const filter of filters) sample = filter.process(sample);
      out[i] = sample * this.gain;
    }
    return out;
  }
}
export class Compressor {
  constructor(options = {}) {
    this.thresholdDb = options.thresholdDb ?? -18;
    this.ratio = options.ratio ?? 3;
    this.attackSec = options.attackSec ?? 0.012;
    this.releaseSec = options.releaseSec ?? 0.18;
    this.makeupDb = options.makeupDb ?? 0;
    this.kneeDb = options.kneeDb ?? 6;
  }
  gainReductionDb(levelDb) {
    const over = levelDb - this.thresholdDb;
    if (over <= -this.kneeDb / 2) return 0;
    if (over >= this.kneeDb / 2) return over * (1 - 1 / this.ratio);
    const x = over + this.kneeDb / 2;
    return ((1 - 1 / this.ratio) * x * x) / (2 * this.kneeDb);
  }
  processBuffer(buffer) {
    const sampleRate = buffer.sampleRate;
    const attackCoeff = Math.exp(-1 / (this.attackSec * sampleRate));
    const releaseCoeff = Math.exp(-1 / (this.releaseSec * sampleRate));
    let envelope = 0;
    const makeup = dbToGain(this.makeupDb);
    const length = buffer.channels[0]?.length || 0;
    const outChannels = buffer.channels.map((c) => new Float32Array(c.length));
    let maxReduction = 0;
    for (let i = 0; i < length; i++) {
      let peak = 0;
      for (const channel of buffer.channels) peak = Math.max(peak, Math.abs(channel[i]));
      const coeff = peak > envelope ? attackCoeff : releaseCoeff;
      envelope = coeff * envelope + (1 - coeff) * peak;
      const levelDb = gainToDb(Math.max(1e-9, envelope));
      const reduction = this.gainReductionDb(levelDb);
      maxReduction = Math.max(maxReduction, reduction);
      const gain = dbToGain(-reduction) * makeup;
      buffer.channels.forEach((channel, index) => {
        outChannels[index][i] = channel[i] * gain;
      });
    }
    return { buffer: { sampleRate, channels: outChannels }, maxReductionDb: maxReduction };
  }
}
export class Limiter {
  constructor(options = {}) {
    this.ceiling = options.ceiling ?? 0.94;
    this.lookaheadSamples = options.lookaheadSamples ?? 64;
  }
  processBuffer(buffer) {
    const length = buffer.channels[0]?.length || 0;
    const gains = new Float32Array(length).fill(1);
    for (let i = 0; i < length; i++) {
      let peak = 0;
      for (const channel of buffer.channels) peak = Math.max(peak, Math.abs(channel[i]));
      if (peak > this.ceiling) gains[i] = this.ceiling / peak;
    }
    for (let i = length - 2; i >= 0; i--) {
      const ramped = gains[i + 1] + 1 / Math.max(1, this.lookaheadSamples);
      if (gains[i] > ramped) gains[i] = ramped;
    }
    let smoothed = 1;
    const outChannels = buffer.channels.map((c) => new Float32Array(c.length));
    for (let i = 0; i < length; i++) {
      smoothed = Math.min(gains[i], smoothed + 0.002);
      if (gains[i] < smoothed) smoothed = gains[i];
      buffer.channels.forEach((channel, index) => {
        outChannels[index][i] = clamp(channel[i] * smoothed, -this.ceiling, this.ceiling);
      });
    }
    return { sampleRate: buffer.sampleRate, channels: outChannels };
  }
}
export class Mixer {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate ?? 44100;
    this.channels = new Map();
    this.masterGainDb = options.masterGainDb ?? 0;
    this.compressor = new Compressor(options.compressor || {});
    this.limiter = new Limiter(options.limiter || {});
    this.useCompressor = options.useCompressor ?? true;
    this.useLimiter = options.useLimiter ?? true;
  }
  addChannel(id, options = {}) {
    const strip = new ChannelStrip(id, options);
    this.channels.set(id, strip);
    return strip;
  }
  channel(id) {
    if (!this.channels.has(id)) this.addChannel(id);
    return this.channels.get(id);
  }
  setGainDb(id, gainDb) {
    this.channel(id).gainDb = gainDb;
  }
  setPan(id, pan) {
    this.channel(id).pan = clamp(pan, -1, 1);
  }
  mix(stems, options = {}) {
    const length = Math.max(0, ...Object.values(stems).map((s) => s.length));
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    const anySolo = [...this.channels.values()].some((strip) => strip.solo);
    const meters = {};
    for (const [id, signal] of Object.entries(stems)) {
      const strip = this.channel(id);
      if (strip.muted || (anySolo && !strip.solo)) {
        meters[id] = { peak: 0, rms: 0, muted: true };
        continue;
      }
      const processed = strip.processMono(signal, this.sampleRate);
      const panGains = equalPowerPan(strip.pan);
      for (let i = 0; i < processed.length; i++) {
        left[i] += processed[i] * panGains.left;
        right[i] += processed[i] * panGains.right;
      }
      meters[id] = { peak: peakOf(processed), rms: rmsOf(processed), muted: false };
    }
    let buffer = { sampleRate: this.sampleRate, channels: [left, right] };
    const masterGain = dbToGain(this.masterGainDb);
    if (masterGain !== 1) {
      for (const channel of buffer.channels) {
        for (let i = 0; i < channel.length; i++) channel[i] *= masterGain;
      }
    }
    let maxReductionDb = 0;
    if (this.useCompressor && options.compress !== false) {
      const result = this.compressor.processBuffer(buffer);
      buffer = result.buffer;
      maxReductionDb = result.maxReductionDb;
    }
    if (this.useLimiter && options.limit !== false) buffer = this.limiter.processBuffer(buffer);
    return { buffer, meters, maxReductionDb, peak: bufferPeak(buffer), rms: bufferRms(buffer) };
  }
}
export function mixBuffers(buffers, gains = null) {
  if (!buffers.length) throw new Error('mixBuffers needs at least one buffer');
  const sampleRate = buffers[0].sampleRate;
  const channelCount = Math.max(...buffers.map((b) => b.channels.length));
  const length = Math.max(...buffers.map((b) => b.channels[0]?.length || 0));
  const channels = Array.from({ length: channelCount }, () => new Float32Array(length));
  buffers.forEach((buffer, bufferIndex) => {
    if (buffer.sampleRate !== sampleRate) throw new Error('sample rate mismatch in mixBuffers');
    const gain = gains ? gains[bufferIndex] ?? 1 : 1;
    buffer.channels.forEach((channel, channelIndex) => {
      for (let i = 0; i < channel.length; i++) channels[channelIndex][i] += channel[i] * gain;
    });
  });
  return { sampleRate, channels };
}
export function stereoWidth(buffer, width) {
  if (buffer.channels.length < 2) return buffer;
  const [left, right] = buffer.channels;
  const outLeft = new Float32Array(left.length);
  const outRight = new Float32Array(right.length);
  const amount = clamp(width, 0, 2);
  for (let i = 0; i < left.length; i++) {
    const mid = (left[i] + right[i]) / 2;
    const side = (left[i] - right[i]) / 2;
    outLeft[i] = mid + side * amount;
    outRight[i] = mid - side * amount;
  }
  return { sampleRate: buffer.sampleRate, channels: [outLeft, outRight] };
}
export function monoToStereo(signal, pan = 0) {
  const gains = equalPowerPan(pan);
  const left = new Float32Array(signal.length);
  const right = new Float32Array(signal.length);
  for (let i = 0; i < signal.length; i++) {
    left[i] = signal[i] * gains.left;
    right[i] = signal[i] * gains.right;
  }
  return [left, right];
}
export function analyzeLevels(buffer) {
  const peak = bufferPeak(buffer);
  const rms = bufferRms(buffer);
  return {
    peak,
    peakDb: gainToDb(peak),
    rms,
    rmsDb: gainToDb(rms),
    crestDb: peak > 0 && rms > 0 ? gainToDb(peak / rms) : 0,
    clippedSamples: buffer.channels.reduce((sum, channel) => {
      let count = 0;
      for (let i = 0; i < channel.length; i++) if (Math.abs(channel[i]) >= 0.999) count += 1;
      return sum + count;
    }, 0),
  };
}
export function applyFade(buffer, fadeInSec, fadeOutSec) {
  const channels = buffer.channels.map((channel) => {
    const out = new Float32Array(channel);
    const inLen = Math.min(out.length, Math.round(fadeInSec * buffer.sampleRate));
    const outLen = Math.min(out.length, Math.round(fadeOutSec * buffer.sampleRate));
    for (let i = 0; i < inLen; i++) out[i] *= clamp01(i / Math.max(1, inLen));
    for (let i = 0; i < outLen; i++) out[out.length - 1 - i] *= clamp01(i / Math.max(1, outLen));
    return out;
  });
  return { sampleRate: buffer.sampleRate, channels };
}
export function crossfadeBuffers(a, b, fadeSec) {
  if (a.sampleRate !== b.sampleRate) throw new Error('sample rate mismatch in crossfade');
  const fadeSamples = Math.min(Math.round(fadeSec * a.sampleRate), a.channels[0].length, b.channels[0].length);
  const totalLength = a.channels[0].length + b.channels[0].length - fadeSamples;
  const channels = a.channels.map((channel, channelIndex) => {
    const out = new Float32Array(totalLength);
    out.set(channel);
    const bChannel = b.channels[channelIndex] || b.channels[0];
    const start = channel.length - fadeSamples;
    for (let i = 0; i < bChannel.length; i++) {
      if (i < fadeSamples) {
        const t = i / Math.max(1, fadeSamples);
        out[start + i] = out[start + i] * Math.cos((t * Math.PI) / 2) + bChannel[i] * Math.sin((t * Math.PI) / 2);
      } else {
        out[start + i] = bChannel[i];
      }
    }
    return out;
  });
  return { sampleRate: a.sampleRate, channels };
}
export function saturateBuffer(buffer, drive = 1.4, mix = 0.35) {
  const channels = buffer.channels.map((channel) => {
    const out = new Float32Array(channel.length);
    for (let i = 0; i < channel.length; i++) {
      out[i] = channel[i] * (1 - mix) + softClipSample(channel[i], drive) * mix;
    }
    return out;
  });
  return { sampleRate: buffer.sampleRate, channels };
}
