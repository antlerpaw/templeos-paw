import { Biquad, clamp, convolveFft, dbToLin, DelayLine, linToDb, OnePole, peakOf, rmsOf } from './dsp.mjs';
import { PinkNoise, Rng } from './rng.mjs';

export function equalPowerPan(pan) {
  const clamped = clamp(pan, -1, 1);
  const angle = ((clamped + 1) * Math.PI) / 4;
  return { left: Math.cos(angle), right: Math.sin(angle) };
}

export function linearPan(pan) {
  const clamped = clamp(pan, -1, 1);
  return { left: clamped <= 0 ? 1 : 1 - clamped, right: clamped >= 0 ? 1 : 1 + clamped };
}

export class ThreeBandEq {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.lowShelf = Biquad.create(sampleRate, 'lowshelf', options.lowFreq ?? 220, 0.7, options.lowGainDb ?? 0);
    this.midPeak = Biquad.create(sampleRate, 'peaking', options.midFreq ?? 1100, options.midQ ?? 0.9, options.midGainDb ?? 0);
    this.highShelf = Biquad.create(sampleRate, 'highshelf', options.highFreq ?? 5200, 0.7, options.highGainDb ?? 0);
    this.presence = Biquad.create(sampleRate, 'peaking', options.presenceFreq ?? 3200, 1.1, options.presenceGainDb ?? 0);
    this.highpass = Biquad.create(sampleRate, 'highpass', options.highpassHz ?? 55, 0.707);
    this.lowpass = Biquad.create(sampleRate, 'lowpass', options.lowpassHz ?? Math.min(16000, sampleRate * 0.46), 0.707);
  }

  setBand(band, gainDb, frequency, q) {
    if (band === 'low') {
      this.lowShelf.design('lowshelf', frequency ?? 220, q ?? 0.7, gainDb);
    } else if (band === 'mid') {
      this.midPeak.design('peaking', frequency ?? 1100, q ?? 0.9, gainDb);
    } else if (band === 'high') {
      this.highShelf.design('highshelf', frequency ?? 5200, q ?? 0.7, gainDb);
    } else if (band === 'presence') {
      this.presence.design('peaking', frequency ?? 3200, q ?? 1.1, gainDb);
    } else {
      throw new RangeError(`unknown EQ band ${band}`);
    }
  }

  process(input) {
    let value = this.highpass.process(input);
    value = this.lowShelf.process(value);
    value = this.midPeak.process(value);
    value = this.presence.process(value);
    value = this.highShelf.process(value);
    value = this.lowpass.process(value);
    return value;
  }

  processBlock(buffer) {
    for (let i = 0; i < buffer.length; i++) {
      buffer[i] = this.process(buffer[i]);
    }
    return buffer;
  }

  magnitudeAt(frequency) {
    return (
      this.highpass.magnitudeAt(frequency) *
      this.lowShelf.magnitudeAt(frequency) *
      this.midPeak.magnitudeAt(frequency) *
      this.presence.magnitudeAt(frequency) *
      this.highShelf.magnitudeAt(frequency) *
      this.lowpass.magnitudeAt(frequency)
    );
  }

  reset() {
    this.lowShelf.reset();
    this.midPeak.reset();
    this.highShelf.reset();
    this.presence.reset();
    this.highpass.reset();
    this.lowpass.reset();
  }
}

export class Compressor {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.thresholdDb = options.thresholdDb ?? -18;
    this.ratio = options.ratio ?? 3;
    this.kneeDb = options.kneeDb ?? 6;
    this.attackSec = options.attackSec ?? 0.008;
    this.releaseSec = options.releaseSec ?? 0.16;
    this.makeupDb = options.makeupDb ?? 0;
    this.attackCoeff = Math.exp(-1 / Math.max(1, this.attackSec * sampleRate));
    this.releaseCoeff = Math.exp(-1 / Math.max(1, this.releaseSec * sampleRate));
    this.envelope = 0;
    this.gainReductionDb = 0;
    this.maxGainReductionDb = 0;
  }

  gainForLevelDb(levelDb) {
    const over = levelDb - this.thresholdDb;
    if (this.kneeDb > 0 && Math.abs(over) <= this.kneeDb / 2) {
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
    const level = Math.abs(input);
    const coeff = level > this.envelope ? this.attackCoeff : this.releaseCoeff;
    this.envelope = level + coeff * (this.envelope - level);
    const levelDb = linToDb(this.envelope);
    const targetReduction = this.gainForLevelDb(levelDb);
    const smoothing = targetReduction < this.gainReductionDb ? this.attackCoeff : this.releaseCoeff;
    this.gainReductionDb = targetReduction + smoothing * (this.gainReductionDb - targetReduction);
    this.maxGainReductionDb = Math.min(this.maxGainReductionDb, this.gainReductionDb);
    return input * dbToLin(this.gainReductionDb + this.makeupDb);
  }

  processBlock(buffer) {
    for (let i = 0; i < buffer.length; i++) {
      buffer[i] = this.process(buffer[i]);
    }
    return buffer;
  }

  reset() {
    this.envelope = 0;
    this.gainReductionDb = 0;
    this.maxGainReductionDb = 0;
  }
}

export class Limiter {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.ceiling = options.ceiling ?? 0.92;
    this.lookaheadSamples = Math.max(1, Math.round(((options.lookaheadMs ?? 3) / 1000) * sampleRate));
    this.delay = new DelayLine(this.lookaheadSamples + 2);
    this.releaseCoeff = Math.exp(-1 / Math.max(1, ((options.releaseMs ?? 90) / 1000) * sampleRate));
    this.gain = 1;
    this.maxReductionDb = 0;
  }

  process(input) {
    const delayed = this.delay.process(input, this.lookaheadSamples);
    const peakAhead = Math.max(Math.abs(input), Math.abs(delayed));
    const targetGain = peakAhead > this.ceiling ? this.ceiling / peakAhead : 1;
    if (targetGain < this.gain) {
      this.gain = targetGain;
    } else {
      this.gain = targetGain + this.releaseCoeff * (this.gain - targetGain);
    }
    this.maxReductionDb = Math.min(this.maxReductionDb, linToDb(this.gain));
    const out = delayed * this.gain;
    return clamp(out, -this.ceiling, this.ceiling);
  }

  processStereo(left, right) {
    const length = Math.min(left.length, right.length);
    const outLeft = new Float32Array(length);
    const outRight = new Float32Array(length);
    const delayL = new DelayLine(this.lookaheadSamples + 2);
    const delayR = new DelayLine(this.lookaheadSamples + 2);
    let gain = 1;
    for (let i = 0; i < length; i++) {
      const delayedL = delayL.process(left[i], this.lookaheadSamples);
      const delayedR = delayR.process(right[i], this.lookaheadSamples);
      const peakAhead = Math.max(Math.abs(left[i]), Math.abs(right[i]), Math.abs(delayedL), Math.abs(delayedR));
      const targetGain = peakAhead > this.ceiling ? this.ceiling / peakAhead : 1;
      if (targetGain < gain) {
        gain = targetGain;
      } else {
        gain = targetGain + this.releaseCoeff * (gain - targetGain);
      }
      outLeft[i] = clamp(delayedL * gain, -this.ceiling, this.ceiling);
      outRight[i] = clamp(delayedR * gain, -this.ceiling, this.ceiling);
    }
    this.maxReductionDb = Math.min(this.maxReductionDb, linToDb(gain));
    return { left: outLeft, right: outRight };
  }
}

export function generateHallIr(options = {}) {
  const sampleRate = options.sampleRate ?? 44100;
  const durationSec = options.durationSec ?? 2.4;
  const rt60 = options.rt60 ?? durationSec * 0.92;
  const predelaySec = options.predelaySec ?? 0.018;
  const dampingHz = options.dampingHz ?? 5200;
  const seed = options.seed ?? 2026;
  const width = clamp(options.stereoWidth ?? 0.75, 0, 1);
  const room = options.room ?? { widthM: 18, depthM: 30, heightM: 11 };
  const source = options.source ?? { x: room.widthM / 2, y: 4, z: 1.7 };
  const listener = options.listener ?? { x: room.widthM / 2, y: room.depthM * 0.62, z: 1.6 };
  const length = Math.max(1, Math.round(durationSec * sampleRate));
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const rng = new Rng(seed);
  const pinkL = new PinkNoise(rng.fork('left').state);
  const pinkR = new PinkNoise(rng.fork('right').state);
  const dampL = new OnePole(sampleRate, dampingHz, 'lowpass');
  const dampR = new OnePole(sampleRate, dampingHz * 0.94, 'lowpass');
  const buildUpSec = options.buildUpSec ?? 0.045;
  const predelaySamples = Math.round(predelaySec * sampleRate);
  const decayPerSample = Math.pow(10, -3 / Math.max(1, rt60 * sampleRate));
  let envelope = 1;
  let commonState = 0;
  for (let i = 0; i < length; i++) {
    if (i < predelaySamples) {
      continue;
    }
    const t = (i - predelaySamples) / sampleRate;
    const buildUp = 1 - Math.exp(-t / Math.max(buildUpSec, 0.001));
    envelope *= decayPerSample;
    const lateGain = envelope * buildUp;
    const common = (pinkL.next() + pinkR.next()) * 0.5;
    commonState = 0.35 * commonState + 0.65 * common;
    const noiseL = pinkL.next() * width + commonState * (1 - width);
    const noiseR = pinkR.next() * width + commonState * (1 - width);
    const dynamicDamping = Math.max(900, dampingHz * Math.exp(-t * 0.55));
    if (i % 256 === 0) {
      dampL.setCutoff(dynamicDamping);
      dampR.setCutoff(dynamicDamping * 0.94);
    }
    left[i] += dampL.process(noiseL) * lateGain;
    right[i] += dampR.process(noiseR) * lateGain;
  }
  const speedOfSound = 343;
  const reflections = [];
  const mirrorSources = [
    { x: -source.x, y: source.y, z: source.z, gain: 0.55 },
    { x: 2 * room.widthM - source.x, y: source.y, z: source.z, gain: 0.55 },
    { x: source.x, y: -source.y, z: source.z, gain: 0.48 },
    { x: source.x, y: 2 * room.depthM - source.y, z: source.z, gain: 0.42 },
    { x: source.x, y: source.y, z: -source.z, gain: 0.6 },
    { x: source.x, y: source.y, z: 2 * room.heightM - source.z, gain: 0.5 },
    { x: -source.x, y: -source.y, z: source.z, gain: 0.3 },
    { x: 2 * room.widthM - source.x, y: 2 * room.depthM - source.y, z: source.z, gain: 0.26 },
    { x: -source.x, y: source.y, z: 2 * room.heightM - source.z, gain: 0.28 },
    { x: source.x, y: -source.y, z: 2 * room.heightM - source.z, gain: 0.27 },
  ];
  const directDistance = Math.hypot(listener.x - source.x, listener.y - source.y, listener.z - source.z);
  for (const mirror of mirrorSources) {
    const distance = Math.hypot(listener.x - mirror.x, listener.y - mirror.y, listener.z - mirror.z);
    const delaySec = distance / speedOfSound;
    const sample = Math.round(delaySec * sampleRate);
    if (sample >= length) {
      continue;
    }
    const gain = (mirror.gain * directDistance) / Math.max(distance, 0.1) * 0.55;
    const pan = clamp((mirror.x - room.widthM / 2) / room.widthM, -0.8, 0.8);
    const panGains = equalPowerPan(pan);
    reflections.push({ delaySec, gain, pan });
    const tapLength = Math.min(64, length - sample);
    for (let n = 0; n < tapLength; n++) {
      const shape = Math.exp(-n / 14) * (n === 0 ? 1 : 0.55);
      left[sample + n] += gain * panGains.left * shape * (n % 2 === 0 ? 1 : -0.35);
      right[sample + n] += gain * panGains.right * shape * (n % 2 === 0 ? 1 : -0.35);
    }
  }
  const energy = Math.sqrt(rmsOf(left) ** 2 + rmsOf(right) ** 2);
  const targetRms = options.targetRms ?? 0.16;
  if (energy > 0) {
    const scale = targetRms / energy;
    for (let i = 0; i < length; i++) {
      left[i] *= scale;
      right[i] *= scale;
    }
  }
  const fadeSamples = Math.min(length, Math.round(0.03 * sampleRate));
  for (let i = 0; i < fadeSamples; i++) {
    const index = length - 1 - i;
    const gain = i / fadeSamples;
    left[index] *= gain;
    right[index] *= gain;
  }
  return { left, right, sampleRate, durationSec, rt60, predelaySec, reflections };
}

export class ConvolutionReverb {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.ir = options.ir ?? generateHallIr({ sampleRate, ...options });
    this.wetGain = options.wetGain ?? 0.32;
    this.dryGain = options.dryGain ?? 1;
    this.predelaySec = options.predelaySec ?? 0;
  }

  processStereo(left, right) {
    const wetLeft = convolveFft(left, this.ir.left);
    const wetRight = convolveFft(right, this.ir.right);
    const predelaySamples = Math.round(this.predelaySec * this.sampleRate);
    const length = Math.max(left.length, Math.min(wetLeft.length, left.length + this.ir.left.length));
    const outLeft = new Float32Array(length);
    const outRight = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const dryL = i < left.length ? left[i] * this.dryGain : 0;
      const dryR = i < right.length ? right[i] * this.dryGain : 0;
      const wetIndex = i - predelaySamples;
      const wetL = wetIndex >= 0 && wetIndex < wetLeft.length ? wetLeft[wetIndex] * this.wetGain : 0;
      const wetR = wetIndex >= 0 && wetIndex < wetRight.length ? wetRight[wetIndex] * this.wetGain : 0;
      outLeft[i] = dryL + wetL;
      outRight[i] = dryR + wetR;
    }
    return { left: outLeft, right: outRight };
  }

  processMono(buffer) {
    const wet = convolveFft(buffer, this.ir.left);
    const length = Math.max(buffer.length, wet.length);
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      out[i] = (i < buffer.length ? buffer[i] * this.dryGain : 0) + (i < wet.length ? wet[i] * this.wetGain : 0);
    }
    return out;
  }
}

export class ChannelStrip {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.name = options.name ?? 'channel';
    this.gainDb = options.gainDb ?? 0;
    this.pan = options.pan ?? 0;
    this.eq = new ThreeBandEq(sampleRate, options.eq ?? {});
    this.compressor = new Compressor(sampleRate, options.compressor ?? {});
    this.useCompressor = options.useCompressor ?? true;
    this.muted = options.muted ?? false;
    this.solo = options.solo ?? false;
  }

  processMono(buffer) {
    const out = new Float32Array(buffer.length);
    if (this.muted) {
      return out;
    }
    const gain = dbToLin(this.gainDb);
    for (let i = 0; i < buffer.length; i++) {
      let value = this.eq.process(buffer[i] * gain);
      if (this.useCompressor) {
        value = this.compressor.process(value);
      }
      out[i] = value;
    }
    return out;
  }

  meter(buffer) {
    return { name: this.name, peak: peakOf(buffer), rms: rmsOf(buffer), peakDb: linToDb(peakOf(buffer)) };
  }
}

export class Mixer {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.channels = [];
    this.masterEq = new ThreeBandEq(sampleRate, options.masterEq ?? {});
    this.masterCompressor = new Compressor(sampleRate, options.masterCompressor ?? {
      thresholdDb: -14,
      ratio: 2.2,
      kneeDb: 8,
      attackSec: 0.012,
      releaseSec: 0.22,
      makeupDb: 1.2,
    });
    this.limiter = new Limiter(sampleRate, options.limiter ?? { ceiling: 0.92 });
    this.reverb = options.reverb === false ? null : new ConvolutionReverb(sampleRate, options.reverb ?? {});
    this.masterGainDb = options.masterGainDb ?? 0;
  }

  addChannel(name, options = {}) {
    const strip = new ChannelStrip(this.sampleRate, { name, ...options });
    this.channels.push(strip);
    return strip;
  }

  render(channelBuffers, options = {}) {
    const anySolo = this.channels.some((channel) => channel.solo);
    let length = 0;
    channelBuffers.forEach((buffer) => {
      length = Math.max(length, buffer.length);
    });
    const mixLeft = new Float32Array(length);
    const mixRight = new Float32Array(length);
    const meters = [];
    channelBuffers.forEach((buffer, index) => {
      const strip = this.channels[index] || new ChannelStrip(this.sampleRate, { name: `ch${index}` });
      if (anySolo && !strip.solo) {
        meters.push({ name: strip.name, peak: 0, rms: 0, skipped: true });
        return;
      }
      const processed = strip.processMono(buffer);
      const panGains = equalPowerPan(strip.pan);
      for (let i = 0; i < processed.length; i++) {
        mixLeft[i] += processed[i] * panGains.left;
        mixRight[i] += processed[i] * panGains.right;
      }
      meters.push(strip.meter(processed));
    });
    let left = mixLeft;
    let right = mixRight;
    if (this.reverb && options.reverb !== false) {
      const reverbed = this.reverb.processStereo(left, right);
      left = reverbed.left;
      right = reverbed.right;
    }
    const masterGain = dbToLin(this.masterGainDb);
    const masterEqL = new ThreeBandEq(this.sampleRate, {});
    const masterEqR = new ThreeBandEq(this.sampleRate, {});
    const compL = new Compressor(this.sampleRate, {
      thresholdDb: this.masterCompressor.thresholdDb,
      ratio: this.masterCompressor.ratio,
      kneeDb: this.masterCompressor.kneeDb,
      attackSec: this.masterCompressor.attackSec,
      releaseSec: this.masterCompressor.releaseSec,
      makeupDb: this.masterCompressor.makeupDb,
    });
    const compR = new Compressor(this.sampleRate, {
      thresholdDb: this.masterCompressor.thresholdDb,
      ratio: this.masterCompressor.ratio,
      kneeDb: this.masterCompressor.kneeDb,
      attackSec: this.masterCompressor.attackSec,
      releaseSec: this.masterCompressor.releaseSec,
      makeupDb: this.masterCompressor.makeupDb,
    });
    for (let i = 0; i < left.length; i++) {
      left[i] = compL.process(masterEqL.process(left[i] * masterGain));
      right[i] = compR.process(masterEqR.process(right[i] * masterGain));
    }
    const limited = options.limiter === false ? { left, right } : this.limiter.processStereo(left, right);
    return {
      left: limited.left,
      right: limited.right,
      sampleRate: this.sampleRate,
      meters,
      master: {
        peakLeft: peakOf(limited.left),
        peakRight: peakOf(limited.right),
        rmsLeft: rmsOf(limited.left),
        rmsRight: rmsOf(limited.right),
      },
    };
  }
}
