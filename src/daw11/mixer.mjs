import {
  Biquad,
  DcBlocker,
  EnvelopeFollower,
  assertBuffer,
  bufferFromChannels,
  bufferPeak,
  clamp,
  clamp01,
  createBuffer,
  dbToGain,
  gainToDb,
  mixInto,
  panGains,
  peakOf,
  rmsOf,
  softClip,
} from "./util.mjs";
export class ThreeBandEq {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.low = new Biquad("lowshelf", sampleRate, options.lowFreq || 180, 0.7, options.lowDb || 0);
    this.mid = new Biquad("peaking", sampleRate, options.midFreq || 1200, options.midQ || 0.9, options.midDb || 0);
    this.high = new Biquad("highshelf", sampleRate, options.highFreq || 6500, 0.7, options.highDb || 0);
    this.lowCut = new Biquad("highpass", sampleRate, options.lowCutHz || 28, 0.7071, 0);
    this.highCut = new Biquad("lowpass", sampleRate, options.highCutHz || Math.min(18000, sampleRate * 0.45), 0.7071, 0);
    this.enabled = options.enabled !== false;
  }
  setGains(lowDb, midDb, highDb) {
    this.low.set("lowshelf", this.low.frequency, 0.7, clamp(lowDb, -18, 18));
    this.mid.set("peaking", this.mid.frequency, this.mid.q, clamp(midDb, -18, 18));
    this.high.set("highshelf", this.high.frequency, 0.7, clamp(highDb, -18, 18));
    return this;
  }
  process(input) {
    if (!this.enabled) {
      return input;
    }
    let value = this.lowCut.process(input);
    value = this.low.process(value);
    value = this.mid.process(value);
    value = this.high.process(value);
    value = this.highCut.process(value);
    return value;
  }
  processBlock(samples) {
    const out = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      out[i] = this.process(samples[i]);
    }
    return out;
  }
  magnitudeAt(freq) {
    return this.lowCut.magnitudeAt(freq) * this.low.magnitudeAt(freq) * this.mid.magnitudeAt(freq) * this.high.magnitudeAt(freq) * this.highCut.magnitudeAt(freq);
  }
  reset() {
    this.low.reset();
    this.mid.reset();
    this.high.reset();
    this.lowCut.reset();
    this.highCut.reset();
  }
}
export class StereoEq {
  constructor(sampleRate, options = {}) {
    this.left = new ThreeBandEq(sampleRate, options);
    this.right = new ThreeBandEq(sampleRate, options);
  }
  setGains(lowDb, midDb, highDb) {
    this.left.setGains(lowDb, midDb, highDb);
    this.right.setGains(lowDb, midDb, highDb);
    return this;
  }
  processBuffer(buffer) {
    const channels = buffer.channels.map((channel, index) => {
      const eq = index === 0 ? this.left : this.right;
      eq.reset();
      return eq.processBlock(channel);
    });
    return bufferFromChannels(buffer.sampleRate, channels);
  }
}
export class Compressor {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.thresholdDb = options.thresholdDb ?? -18;
    this.ratio = options.ratio ?? 3;
    this.attackMs = options.attackMs ?? 8;
    this.releaseMs = options.releaseMs ?? 180;
    this.kneeDb = options.kneeDb ?? 6;
    this.makeupDb = options.makeupDb ?? 0;
    this.envelope = new EnvelopeFollower(sampleRate, this.attackMs, this.releaseMs);
    this.gainReductionDb = 0;
    this.enabled = options.enabled !== false;
  }
  computeGainDb(levelDb) {
    const over = levelDb - this.thresholdDb;
    if (this.kneeDb > 0 && over > -this.kneeDb / 2 && over < this.kneeDb / 2) {
      const x = over + this.kneeDb / 2;
      const compressed = (1 / this.ratio - 1) * (x * x) / (2 * this.kneeDb);
      return compressed;
    }
    if (over <= 0) {
      return 0;
    }
    return over * (1 / this.ratio - 1);
  }
  process(input) {
    if (!this.enabled) {
      return input;
    }
    const level = this.envelope.process(input);
    const levelDb = gainToDb(Math.max(level, 1e-9));
    this.gainReductionDb = this.computeGainDb(levelDb);
    const gain = dbToGain(this.gainReductionDb + this.makeupDb);
    return input * gain;
  }
  processBlock(samples) {
    const out = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      out[i] = this.process(samples[i]);
    }
    return out;
  }
  reset() {
    this.envelope.reset();
    this.gainReductionDb = 0;
  }
}
export class StereoCompressor {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.thresholdDb = options.thresholdDb ?? -16;
    this.ratio = options.ratio ?? 2.5;
    this.makeupDb = options.makeupDb ?? 0;
    this.envelope = new EnvelopeFollower(sampleRate, options.attackMs ?? 10, options.releaseMs ?? 220);
    this.kneeDb = options.kneeDb ?? 8;
    this.maxGainReductionDb = 0;
  }
  processPair(left, right) {
    const level = this.envelope.process(Math.max(Math.abs(left), Math.abs(right)));
    const levelDb = gainToDb(Math.max(level, 1e-9));
    const over = levelDb - this.thresholdDb;
    let gainDb = 0;
    if (over > 0) {
      gainDb = over * (1 / this.ratio - 1);
    }
    this.maxGainReductionDb = Math.min(this.maxGainReductionDb, gainDb);
    const gain = dbToGain(gainDb + this.makeupDb);
    return [left * gain, right * gain];
  }
  processBuffer(buffer) {
    const left = new Float32Array(buffer.length);
    const right = new Float32Array(buffer.length);
    const sourceLeft = buffer.channels[0];
    const sourceRight = buffer.channels[1] || buffer.channels[0];
    for (let i = 0; i < buffer.length; i++) {
      const pair = this.processPair(sourceLeft[i], sourceRight[i]);
      left[i] = pair[0];
      right[i] = pair[1];
    }
    return bufferFromChannels(buffer.sampleRate, [left, right]);
  }
}
export class Limiter {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.ceilingDb = options.ceilingDb ?? -0.8;
    this.ceiling = dbToGain(this.ceilingDb);
    this.releaseMs = options.releaseMs ?? 90;
    this.envelope = new EnvelopeFollower(sampleRate, 0.1, this.releaseMs);
    this.gain = 1;
    this.maxGainReductionDb = 0;
  }
  process(input) {
    const level = this.envelope.process(input);
    const targetGain = level > this.ceiling ? this.ceiling / level : 1;
    if (targetGain < this.gain) {
      this.gain = targetGain;
    } else {
      const releaseCoeff = Math.exp(-1 / Math.max(1, (this.releaseMs / 1000) * this.sampleRate));
      this.gain = releaseCoeff * this.gain + (1 - releaseCoeff) * targetGain;
    }
    this.maxGainReductionDb = Math.min(this.maxGainReductionDb, gainToDb(this.gain));
    const output = input * this.gain;
    return clamp(output, -this.ceiling, this.ceiling);
  }
  processBuffer(buffer) {
    const channels = buffer.channels.map((channel) => {
      const out = new Float32Array(channel.length);
      for (let i = 0; i < channel.length; i++) {
        out[i] = this.process(channel[i]);
      }
      return out;
    });
    return bufferFromChannels(buffer.sampleRate, channels);
  }
}
export class DelayEffect {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.delaySec = options.delaySec ?? 0.28;
    this.feedback = clamp(options.feedback ?? 0.32, 0, 0.85);
    this.mix = clamp01(options.mix ?? 0.18);
    this.pingPong = options.pingPong !== false;
    this.lowpassStateLeft = 0;
    this.lowpassStateRight = 0;
    this.damping = clamp01(options.damping ?? 0.35);
    this.allocate();
  }
  allocate() {
    this.delaySamples = Math.max(1, Math.round(this.delaySec * this.sampleRate));
    this.bufferLeft = new Float32Array(this.delaySamples);
    this.bufferRight = new Float32Array(this.delaySamples);
    this.index = 0;
  }
  setDelaySec(delaySec) {
    this.delaySec = clamp(delaySec, 0.01, 2);
    this.allocate();
    return this;
  }
  processPair(left, right) {
    const delayedLeft = this.bufferLeft[this.index];
    const delayedRight = this.bufferRight[this.index];
    this.lowpassStateLeft += (1 - this.damping) * (delayedLeft - this.lowpassStateLeft);
    this.lowpassStateRight += (1 - this.damping) * (delayedRight - this.lowpassStateRight);
    const feedbackLeft = this.pingPong ? this.lowpassStateRight : this.lowpassStateLeft;
    const feedbackRight = this.pingPong ? this.lowpassStateLeft : this.lowpassStateRight;
    this.bufferLeft[this.index] = left + feedbackLeft * this.feedback;
    this.bufferRight[this.index] = right + feedbackRight * this.feedback;
    this.index = (this.index + 1) % this.delaySamples;
    return [
      left * (1 - this.mix) + delayedLeft * this.mix,
      right * (1 - this.mix) + delayedRight * this.mix,
    ];
  }
  processBuffer(buffer) {
    const left = new Float32Array(buffer.length);
    const right = new Float32Array(buffer.length);
    const sourceLeft = buffer.channels[0];
    const sourceRight = buffer.channels[1] || buffer.channels[0];
    for (let i = 0; i < buffer.length; i++) {
      const pair = this.processPair(sourceLeft[i], sourceRight[i]);
      left[i] = pair[0];
      right[i] = pair[1];
    }
    return bufferFromChannels(buffer.sampleRate, [left, right]);
  }
}
export class MixerChannel {
  constructor(name, sampleRate, options = {}) {
    this.name = name;
    this.sampleRate = sampleRate;
    this.gainDb = options.gainDb ?? 0;
    this.pan = clamp(options.pan ?? 0, -1, 1);
    this.mute = Boolean(options.mute);
    this.solo = Boolean(options.solo);
    this.reverbSend = clamp01(options.reverbSend ?? 0);
    this.delaySend = clamp01(options.delaySend ?? 0);
    this.eq = new StereoEq(sampleRate, options.eq || {});
    if (options.eq) {
      this.eq.setGains(options.eq.lowDb || 0, options.eq.midDb || 0, options.eq.highDb || 0);
    }
    this.compressor = options.compressor ? new StereoCompressor(sampleRate, options.compressor) : null;
    this.peak = 0;
    this.rms = 0;
  }
  setGainDb(gainDb) {
    this.gainDb = clamp(gainDb, -60, 18);
    return this;
  }
  setPan(pan) {
    this.pan = clamp(pan, -1, 1);
    return this;
  }
  process(buffer) {
    assertBuffer(buffer);
    let processed = this.eq.processBuffer(buffer);
    if (this.compressor) {
      processed = this.compressor.processBuffer(processed);
    }
    const gain = dbToGain(this.gainDb);
    const gains = panGains(this.pan);
    const left = new Float32Array(processed.length);
    const right = new Float32Array(processed.length);
    const sourceLeft = processed.channels[0];
    const sourceRight = processed.channels[1] || processed.channels[0];
    const isStereo = processed.channels.length > 1;
    for (let i = 0; i < processed.length; i++) {
      if (isStereo) {
        const balanceLeft = this.pan <= 0 ? 1 : 1 - this.pan * 0.65;
        const balanceRight = this.pan >= 0 ? 1 : 1 + this.pan * 0.65;
        left[i] = sourceLeft[i] * gain * balanceLeft;
        right[i] = sourceRight[i] * gain * balanceRight;
      } else {
        left[i] = sourceLeft[i] * gain * gains.left;
        right[i] = sourceLeft[i] * gain * gains.right;
      }
    }
    this.peak = Math.max(peakOf(left), peakOf(right));
    this.rms = Math.sqrt((rmsOf(left) ** 2 + rmsOf(right) ** 2) / 2);
    return bufferFromChannels(buffer.sampleRate, [left, right]);
  }
  describe() {
    return {
      name: this.name,
      gainDb: this.gainDb,
      pan: this.pan,
      mute: this.mute,
      solo: this.solo,
      reverbSend: this.reverbSend,
      delaySend: this.delaySend,
      peak: this.peak,
      peakDb: gainToDb(this.peak),
      rms: this.rms,
      rmsDb: gainToDb(this.rms),
    };
  }
}
export class Mixer {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.channels = new Map();
    this.masterGainDb = options.masterGainDb ?? 0;
    this.masterEq = new StereoEq(sampleRate, options.masterEq || {});
    if (options.masterEq) {
      this.masterEq.setGains(options.masterEq.lowDb || 0, options.masterEq.midDb || 0, options.masterEq.highDb || 0);
    }
    this.masterCompressor = options.masterCompressor === false ? null : new StereoCompressor(sampleRate, options.masterCompressor || {});
    this.limiter = options.limiter === false ? null : new Limiter(sampleRate, options.limiter || {});
    this.delay = options.delay ? new DelayEffect(sampleRate, options.delay) : null;
    this.dcBlockers = [new DcBlocker(sampleRate, 10), new DcBlocker(sampleRate, 10)];
  }
  addChannel(name, options = {}) {
    const channel = new MixerChannel(name, this.sampleRate, options);
    this.channels.set(name, channel);
    return channel;
  }
  getChannel(name) {
    const channel = this.channels.get(name);
    if (!channel) {
      throw new RangeError("unknown mixer channel: " + name);
    }
    return channel;
  }
  removeChannel(name) {
    return this.channels.delete(name);
  }
  mix(buffersByName, options = {}) {
    const names = Object.keys(buffersByName);
    if (!names.length) {
      return createBuffer(this.sampleRate, 0, 2);
    }
    let length = 0;
    for (const name of names) {
      length = Math.max(length, buffersByName[name].length);
    }
    const hasSolo = [...this.channels.values()].some((channel) => channel.solo);
    const dry = createBuffer(this.sampleRate, length / this.sampleRate, 2);
    const reverbBus = createBuffer(this.sampleRate, length / this.sampleRate, 2);
    const delayBus = createBuffer(this.sampleRate, length / this.sampleRate, 2);
    for (const name of names) {
      if (!this.channels.has(name)) {
        this.addChannel(name);
      }
      const channel = this.channels.get(name);
      if (channel.mute || (hasSolo && !channel.solo)) {
        continue;
      }
      const processed = channel.process(buffersByName[name]);
      mixInto(dry, processed, 0, 1);
      if (channel.reverbSend > 0) {
        mixInto(reverbBus, processed, 0, channel.reverbSend);
      }
      if (channel.delaySend > 0) {
        mixInto(delayBus, processed, 0, channel.delaySend);
      }
    }
    let mix = dry;
    if (options.reverb && bufferPeak(reverbBus) > 0) {
      const wet = options.reverb.processBuffer(reverbBus, { wet: 1, dry: 0 });
      const wetTrimmed = trimBufferToLength(wet, mix.length + Math.round((options.reverbTailSec || 0) * this.sampleRate));
      if (wetTrimmed.length > mix.length) {
        mix = extendBuffer(mix, wetTrimmed.length);
      }
      mixInto(mix, wetTrimmed, 0, options.reverbReturnGain ?? 0.9);
    }
    if (this.delay && bufferPeak(delayBus) > 0) {
      const delayed = this.delay.processBuffer(delayBus);
      mixInto(mix, delayed, 0, 1);
    }
    mix = this.masterEq.processBuffer(mix);
    if (this.masterCompressor) {
      mix = this.masterCompressor.processBuffer(mix);
    }
    const masterGain = dbToGain(this.masterGainDb);
    for (let c = 0; c < mix.channels.length; c++) {
      const channel = mix.channels[c];
      const blocker = this.dcBlockers[c];
      for (let i = 0; i < channel.length; i++) {
        channel[i] = blocker.process(channel[i] * masterGain);
      }
    }
    if (options.softClip) {
      for (const channel of mix.channels) {
        for (let i = 0; i < channel.length; i++) {
          channel[i] = softClip(channel[i], options.softClipDrive || 1.2);
        }
      }
    }
    if (this.limiter && options.limit !== false) {
      mix = this.limiter.processBuffer(mix);
    }
    return mix;
  }
  meter(buffer) {
    return meterBuffer(buffer);
  }
  describe() {
    return {
      sampleRate: this.sampleRate,
      masterGainDb: this.masterGainDb,
      channels: [...this.channels.values()].map((channel) => channel.describe()),
    };
  }
}
export function trimBufferToLength(buffer, length) {
  if (buffer.length <= length) {
    return buffer;
  }
  return bufferFromChannels(buffer.sampleRate, buffer.channels.map((channel) => channel.slice(0, length)));
}
export function extendBuffer(buffer, length) {
  if (buffer.length >= length) {
    return buffer;
  }
  const channels = buffer.channels.map((channel) => {
    const out = new Float32Array(length);
    out.set(channel);
    return out;
  });
  return bufferFromChannels(buffer.sampleRate, channels);
}
export function meterBuffer(buffer) {
  const channelMeters = buffer.channels.map((channel) => {
    const peak = peakOf(channel);
    const rms = rmsOf(channel);
    let dc = 0;
    for (let i = 0; i < channel.length; i++) {
      dc += channel[i];
    }
    dc /= Math.max(1, channel.length);
    return {
      peak,
      peakDb: gainToDb(peak),
      rms,
      rmsDb: gainToDb(rms),
      crestDb: gainToDb(peak) - gainToDb(rms),
      dc,
    };
  });
  const peak = Math.max(...channelMeters.map((meter) => meter.peak));
  const rms = Math.sqrt(channelMeters.reduce((sum, meter) => sum + meter.rms * meter.rms, 0) / channelMeters.length);
  return {
    peak,
    peakDb: gainToDb(peak),
    rms,
    rmsDb: gainToDb(rms),
    crestDb: gainToDb(peak) - gainToDb(rms),
    channels: channelMeters,
    duration: buffer.duration,
    sampleRate: buffer.sampleRate,
  };
}
export function approximateLufs(buffer) {
  const sampleRate = buffer.sampleRate;
  const shelf = new Biquad("highshelf", sampleRate, 1681, 0.7071, 4);
  const highpass = new Biquad("highpass", sampleRate, 38, 0.5, 0);
  let sumSquares = 0;
  let count = 0;
  for (const channel of buffer.channels) {
    shelf.reset();
    highpass.reset();
    for (let i = 0; i < channel.length; i++) {
      const filtered = highpass.process(shelf.process(channel[i]));
      sumSquares += filtered * filtered;
      count++;
    }
  }
  if (count === 0) {
    return -Infinity;
  }
  const meanSquarePerChannel = sumSquares / Math.max(1, buffer.length);
  return -0.691 + 10 * Math.log10(Math.max(meanSquarePerChannel, 1e-12));
}
export function stereoWidth(buffer) {
  if (buffer.channels.length < 2) {
    return { width: 0, correlation: 1, midRms: rmsOf(buffer.channels[0]), sideRms: 0 };
  }
  const left = buffer.channels[0];
  const right = buffer.channels[1];
  let midSum = 0;
  let sideSum = 0;
  let leftSum = 0;
  let rightSum = 0;
  let cross = 0;
  for (let i = 0; i < buffer.length; i++) {
    const mid = (left[i] + right[i]) / 2;
    const side = (left[i] - right[i]) / 2;
    midSum += mid * mid;
    sideSum += side * side;
    leftSum += left[i] * left[i];
    rightSum += right[i] * right[i];
    cross += left[i] * right[i];
  }
  const midRms = Math.sqrt(midSum / Math.max(1, buffer.length));
  const sideRms = Math.sqrt(sideSum / Math.max(1, buffer.length));
  const correlation = cross / Math.max(1e-12, Math.sqrt(leftSum * rightSum));
  return {
    width: midRms > 0 ? sideRms / midRms : 0,
    correlation: clamp(correlation, -1, 1),
    midRms,
    sideRms,
  };
}
export function crossfadeBuffers(a, b, crossfadeSec) {
  assertBuffer(a);
  assertBuffer(b);
  if (a.sampleRate !== b.sampleRate) {
    throw new RangeError("sample rates must match");
  }
  const fadeSamples = Math.min(a.length, b.length, Math.round(crossfadeSec * a.sampleRate));
  const outLength = a.length + b.length - fadeSamples;
  const channels = [];
  for (let c = 0; c < Math.max(a.channels.length, b.channels.length); c++) {
    const out = new Float32Array(outLength);
    const aChannel = a.channels[Math.min(c, a.channels.length - 1)];
    const bChannel = b.channels[Math.min(c, b.channels.length - 1)];
    for (let i = 0; i < a.length - fadeSamples; i++) {
      out[i] = aChannel[i];
    }
    for (let i = 0; i < fadeSamples; i++) {
      const t = fadeSamples <= 1 ? 1 : i / (fadeSamples - 1);
      const fadeOut = Math.cos((t * Math.PI) / 2);
      const fadeIn = Math.sin((t * Math.PI) / 2);
      out[a.length - fadeSamples + i] = aChannel[a.length - fadeSamples + i] * fadeOut + bChannel[i] * fadeIn;
    }
    for (let i = fadeSamples; i < b.length; i++) {
      out[a.length - fadeSamples + i] = bChannel[i];
    }
    channels.push(out);
  }
  return bufferFromChannels(a.sampleRate, channels);
}
export function ditherBuffer(buffer, bitDepth = 16, rng = null) {
  const step = 1 / Math.pow(2, bitDepth - 1);
  const random = rng || Math.random;
  const channels = buffer.channels.map((channel) => {
    const out = new Float32Array(channel.length);
    for (let i = 0; i < channel.length; i++) {
      const tpdf = (random() - random()) * step;
      out[i] = clamp(channel[i] + tpdf, -1, 1);
    }
    return out;
  });
  return bufferFromChannels(buffer.sampleRate, channels);
}
export function gainAutomation(buffer, points) {
  const sorted = points.slice().sort((a, b) => a.time - b.time);
  const channels = buffer.channels.map((channel) => {
    const out = new Float32Array(channel.length);
    for (let i = 0; i < channel.length; i++) {
      const time = i / buffer.sampleRate;
      let gainDb = sorted.length ? sorted[sorted.length - 1].gainDb : 0;
      for (let p = 0; p < sorted.length; p++) {
        if (time <= sorted[p].time) {
          if (p === 0) {
            gainDb = sorted[0].gainDb;
          } else {
            const prev = sorted[p - 1];
            const next = sorted[p];
            const t = (time - prev.time) / Math.max(1e-9, next.time - prev.time);
            gainDb = prev.gainDb + (next.gainDb - prev.gainDb) * t;
          }
          break;
        }
      }
      out[i] = channel[i] * dbToGain(gainDb);
    }
    return out;
  });
  return bufferFromChannels(buffer.sampleRate, channels);
}
