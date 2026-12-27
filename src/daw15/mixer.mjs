import {
  TAU,
  assertSampleRate,
  clamp,
  clamp01,
  dbToGain,
  gainToDb,
  peakOf,
  rmsOf,
} from './util.mjs';
import { panGains } from './voice.mjs';

// RBJ audio EQ cookbook biquad, direct form I, stereo with shared coeffs.
export class Biquad {
  constructor(sampleRate, type = 'peaking', freq = 1000, q = 0.707, gainDb = 0) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.x1L = 0;
    this.x2L = 0;
    this.y1L = 0;
    this.y2L = 0;
    this.x1R = 0;
    this.x2R = 0;
    this.y1R = 0;
    this.y2R = 0;
    this.setParams(type, freq, q, gainDb);
  }

  setParams(type, freq, q = 0.707, gainDb = 0) {
    this.type = type;
    this.freq = clamp(freq, 12, this.sampleRate * 0.49);
    this.q = clamp(q, 0.1, 24);
    this.gainDb = gainDb;
    const w0 = TAU * this.freq / this.sampleRate;
    const cosW = Math.cos(w0);
    const sinW = Math.sin(w0);
    const alpha = sinW / (2 * this.q);
    const a = dbToGain(gainDb / 2);
    let b0;
    let b1;
    let b2;
    let a0;
    let a1;
    let a2;
    if (type === 'lowpass') {
      b0 = (1 - cosW) / 2;
      b1 = 1 - cosW;
      b2 = (1 - cosW) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
    } else if (type === 'highpass') {
      b0 = (1 + cosW) / 2;
      b1 = -(1 + cosW);
      b2 = (1 + cosW) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
    } else if (type === 'bandpass') {
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
    } else if (type === 'notch') {
      b0 = 1;
      b1 = -2 * cosW;
      b2 = 1;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
    } else if (type === 'peaking') {
      b0 = 1 + alpha * a;
      b1 = -2 * cosW;
      b2 = 1 - alpha * a;
      a0 = 1 + alpha / a;
      a1 = -2 * cosW;
      a2 = 1 - alpha / a;
    } else if (type === 'lowshelf') {
      const shelfAlpha = sinW / 2
        * Math.sqrt((a + 1 / a) * (1 / 0.9 - 1) + 2);
      const twoSqrtAAlpha = 2 * Math.sqrt(a) * shelfAlpha;
      b0 = a * ((a + 1) - (a - 1) * cosW + twoSqrtAAlpha);
      b1 = 2 * a * ((a - 1) - (a + 1) * cosW);
      b2 = a * ((a + 1) - (a - 1) * cosW - twoSqrtAAlpha);
      a0 = (a + 1) + (a - 1) * cosW + twoSqrtAAlpha;
      a1 = -2 * ((a - 1) + (a + 1) * cosW);
      a2 = (a + 1) + (a - 1) * cosW - twoSqrtAAlpha;
    } else if (type === 'highshelf') {
      const shelfAlpha = sinW / 2
        * Math.sqrt((a + 1 / a) * (1 / 0.9 - 1) + 2);
      const twoSqrtAAlpha = 2 * Math.sqrt(a) * shelfAlpha;
      b0 = a * ((a + 1) + (a - 1) * cosW + twoSqrtAAlpha);
      b1 = -2 * a * ((a - 1) + (a + 1) * cosW);
      b2 = a * ((a + 1) + (a - 1) * cosW - twoSqrtAAlpha);
      a0 = (a + 1) - (a - 1) * cosW + twoSqrtAAlpha;
      a1 = 2 * ((a - 1) - (a + 1) * cosW);
      a2 = (a + 1) - (a - 1) * cosW - twoSqrtAAlpha;
    } else {
      throw new RangeError(`unknown biquad type ${type}`);
    }
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
    return this;
  }

  processMonoSample(x) {
    const y = this.b0 * x + this.b1 * this.x1L + this.b2 * this.x2L
      - this.a1 * this.y1L - this.a2 * this.y2L;
    this.x2L = this.x1L;
    this.x1L = x;
    this.y2L = this.y1L;
    this.y1L = y;
    return y;
  }

  processStereo(left, right, start = 0, count = left.length - start) {
    for (let i = 0; i < count; i++) {
      const idx = start + i;
      const xL = left[idx];
      const yL = this.b0 * xL + this.b1 * this.x1L + this.b2 * this.x2L
        - this.a1 * this.y1L - this.a2 * this.y2L;
      this.x2L = this.x1L;
      this.x1L = xL;
      this.y2L = this.y1L;
      this.y1L = yL;
      left[idx] = yL;
      const xR = right[idx];
      const yR = this.b0 * xR + this.b1 * this.x1R + this.b2 * this.x2R
        - this.a1 * this.y1R - this.a2 * this.y2R;
      this.x2R = this.x1R;
      this.x1R = xR;
      this.y2R = this.y1R;
      this.y1R = yR;
      right[idx] = yR;
    }
  }

  magnitudeAt(freq) {
    const w = TAU * freq / this.sampleRate;
    const cosW = Math.cos(w);
    const cos2W = Math.cos(2 * w);
    const sinW = Math.sin(w);
    const sin2W = Math.sin(2 * w);
    const numRe = this.b0 + this.b1 * cosW + this.b2 * cos2W;
    const numIm = -(this.b1 * sinW + this.b2 * sin2W);
    const denRe = 1 + this.a1 * cosW + this.a2 * cos2W;
    const denIm = -(this.a1 * sinW + this.a2 * sin2W);
    return Math.hypot(numRe, numIm) / Math.max(1e-12, Math.hypot(denRe, denIm));
  }

  reset() {
    this.x1L = 0;
    this.x2L = 0;
    this.y1L = 0;
    this.y2L = 0;
    this.x1R = 0;
    this.x2R = 0;
    this.y1R = 0;
    this.y2R = 0;
  }
}

export class ParametricEq {
  constructor(sampleRate, bands = null) {
    this.sampleRate = assertSampleRate(sampleRate);
    const defaults = [
      { type: 'highpass', freq: 28, q: 0.707, gainDb: 0, enabled: true },
      { type: 'lowshelf', freq: 140, q: 0.8, gainDb: 0, enabled: true },
      { type: 'peaking', freq: 420, q: 0.9, gainDb: 0, enabled: true },
      { type: 'peaking', freq: 2400, q: 0.9, gainDb: 0, enabled: true },
      { type: 'highshelf', freq: 8200, q: 0.8, gainDb: 0, enabled: true },
    ];
    this.bands = (bands ?? defaults).map((band) => ({
      ...band,
      filter: new Biquad(
        sampleRate,
        band.type,
        band.freq,
        band.q ?? 0.707,
        band.gainDb ?? 0,
      ),
    }));
  }

  setBand(index, patch) {
    const band = this.bands[index];
    if (!band) {
      throw new RangeError(`no EQ band ${index}`);
    }
    Object.assign(band, patch);
    band.filter.setParams(band.type, band.freq, band.q ?? 0.707, band.gainDb ?? 0);
    return band;
  }

  processStereo(left, right, start = 0, count = left.length - start) {
    for (const band of this.bands) {
      if (band.enabled !== false) {
        band.filter.processStereo(left, right, start, count);
      }
    }
  }

  responseDbAt(freq) {
    let db = 0;
    for (const band of this.bands) {
      if (band.enabled !== false) {
        db += gainToDb(Math.max(1e-9, band.filter.magnitudeAt(freq)));
      }
    }
    return db;
  }

  reset() {
    for (const band of this.bands) {
      band.filter.reset();
    }
  }
}

export class Compressor {
  constructor(sampleRate, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.thresholdDb = options.thresholdDb ?? -18;
    this.ratio = options.ratio ?? 3;
    this.attackSeconds = options.attackSeconds ?? 0.008;
    this.releaseSeconds = options.releaseSeconds ?? 0.18;
    this.kneeDb = options.kneeDb ?? 6;
    this.makeupDb = options.makeupDb ?? 0;
    this.envelope = 0;
    this.gainReductionDb = 0;
    this.attackCoeff = Math.exp(-1 / (this.attackSeconds * sampleRate));
    this.releaseCoeff = Math.exp(-1 / (this.releaseSeconds * sampleRate));
  }

  staticGainDb(inputDb) {
    const over = inputDb - this.thresholdDb;
    if (over <= -this.kneeDb / 2) {
      return 0;
    }
    if (over >= this.kneeDb / 2) {
      return over * (1 / this.ratio - 1);
    }
    const x = over + this.kneeDb / 2;
    return (1 / this.ratio - 1) * x * x / (2 * this.kneeDb);
  }

  processStereo(left, right, start = 0, count = left.length - start) {
    const makeup = dbToGain(this.makeupDb);
    for (let i = 0; i < count; i++) {
      const idx = start + i;
      const detector = Math.max(Math.abs(left[idx]), Math.abs(right[idx]));
      const coeff = detector > this.envelope
        ? this.attackCoeff
        : this.releaseCoeff;
      this.envelope = detector + coeff * (this.envelope - detector);
      const inputDb = gainToDb(Math.max(this.envelope, 1e-9));
      const reduction = this.staticGainDb(inputDb);
      this.gainReductionDb = reduction;
      const gain = dbToGain(reduction) * makeup;
      left[idx] *= gain;
      right[idx] *= gain;
    }
  }

  reset() {
    this.envelope = 0;
    this.gainReductionDb = 0;
  }
}

export class Limiter {
  constructor(sampleRate, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.ceilingDb = options.ceilingDb ?? -0.8;
    this.releaseSeconds = options.releaseSeconds ?? 0.09;
    this.lookaheadSamples = Math.round(
      (options.lookaheadSeconds ?? 0.0015) * sampleRate,
    );
    this.gain = 1;
    this.releaseCoeff = Math.exp(-1 / (this.releaseSeconds * sampleRate));
    this.maxGainReductionDb = 0;
    this.delayL = new Float32Array(Math.max(1, this.lookaheadSamples));
    this.delayR = new Float32Array(Math.max(1, this.lookaheadSamples));
    this.delayIndex = 0;
  }

  processStereo(left, right, start = 0, count = left.length - start) {
    const ceiling = dbToGain(this.ceilingDb);
    for (let i = 0; i < count; i++) {
      const idx = start + i;
      const inL = left[idx];
      const inR = right[idx];
      const peak = Math.max(Math.abs(inL), Math.abs(inR));
      const targetGain = peak > ceiling ? ceiling / peak : 1;
      if (targetGain < this.gain) {
        const attackRate = 1 / Math.max(1, this.lookaheadSamples);
        this.gain = Math.max(targetGain, this.gain - attackRate * (1 - targetGain) * 4);
        if (this.lookaheadSamples <= 1) {
          this.gain = targetGain;
        }
      } else {
        this.gain = 1 + this.releaseCoeff * (this.gain - 1);
      }
      const reductionDb = gainToDb(Math.max(this.gain, 1e-9));
      if (reductionDb < this.maxGainReductionDb) {
        this.maxGainReductionDb = reductionDb;
      }
      let outL = inL;
      let outR = inR;
      if (this.lookaheadSamples > 1) {
        outL = this.delayL[this.delayIndex];
        outR = this.delayR[this.delayIndex];
        this.delayL[this.delayIndex] = inL;
        this.delayR[this.delayIndex] = inR;
        this.delayIndex = (this.delayIndex + 1) % this.delayL.length;
      }
      const hardCeiling = ceiling * 1.0001;
      left[idx] = clamp(outL * this.gain, -hardCeiling, hardCeiling);
      right[idx] = clamp(outR * this.gain, -hardCeiling, hardCeiling);
    }
  }

  reset() {
    this.gain = 1;
    this.maxGainReductionDb = 0;
    this.delayL.fill(0);
    this.delayR.fill(0);
    this.delayIndex = 0;
  }
}

export class NoiseGate {
  constructor(sampleRate, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.thresholdDb = options.thresholdDb ?? -52;
    this.attackSeconds = options.attackSeconds ?? 0.002;
    this.releaseSeconds = options.releaseSeconds ?? 0.12;
    this.rangeDb = options.rangeDb ?? -42;
    this.envelope = 0;
    this.gain = dbToGain(this.rangeDb);
  }

  processStereo(left, right, start = 0, count = left.length - start) {
    const attackCoeff = Math.exp(-1 / (this.attackSeconds * this.sampleRate));
    const releaseCoeff = Math.exp(-1 / (this.releaseSeconds * this.sampleRate));
    const floorGain = dbToGain(this.rangeDb);
    for (let i = 0; i < count; i++) {
      const idx = start + i;
      const detector = Math.max(Math.abs(left[idx]), Math.abs(right[idx]));
      const coeff = detector > this.envelope ? attackCoeff : releaseCoeff;
      this.envelope = detector + coeff * (this.envelope - detector);
      const open = gainToDb(Math.max(this.envelope, 1e-9)) > this.thresholdDb;
      const target = open ? 1 : floorGain;
      const slew = open ? 0.24 : 0.004;
      this.gain += (target - this.gain) * slew;
      left[idx] *= this.gain;
      right[idx] *= this.gain;
    }
  }
}

export function stereoWidth(left, right, width, start = 0, count = left.length - start) {
  const w = clamp(width, 0, 2);
  for (let i = 0; i < count; i++) {
    const idx = start + i;
    const mid = (left[idx] + right[idx]) / 2;
    const side = (left[idx] - right[idx]) / 2;
    left[idx] = mid + side * w;
    right[idx] = mid - side * w;
  }
}

export function monoCompatibility(left, right) {
  const n = Math.min(left.length, right.length);
  let correlationNumerator = 0;
  let energyL = 0;
  let energyR = 0;
  for (let i = 0; i < n; i++) {
    correlationNumerator += left[i] * right[i];
    energyL += left[i] * left[i];
    energyR += right[i] * right[i];
  }
  const denominator = Math.sqrt(energyL * energyR);
  return denominator <= 1e-12 ? 1 : correlationNumerator / denominator;
}

export class ChannelStrip {
  constructor(sampleRate, name = 'channel', options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.name = name;
    this.gainDb = options.gainDb ?? 0;
    this.pan = options.pan ?? 0;
    this.muted = options.muted ?? false;
    this.solo = options.solo ?? false;
    this.eq = new ParametricEq(sampleRate, options.eqBands ?? null);
    this.compressor = new Compressor(sampleRate, options.compressor ?? {});
    this.useCompressor = options.useCompressor ?? false;
    this.reverbSend = clamp01(options.reverbSend ?? 0.22);
    this.meterPeak = 0;
    this.meterRms = 0;
  }

  processInto(inputL, inputR, mixL, mixR, sendL, sendR) {
    const n = Math.min(inputL.length, mixL.length);
    if (this.muted) {
      this.meterPeak = 0;
      this.meterRms = 0;
      return;
    }
    const workL = Float32Array.from(inputL.subarray(0, n));
    const workR = Float32Array.from(inputR.subarray(0, n));
    this.eq.processStereo(workL, workR);
    if (this.useCompressor) {
      this.compressor.processStereo(workL, workR);
    }
    const gain = dbToGain(this.gainDb);
    const pan = panGains(this.pan);
    for (let i = 0; i < n; i++) {
      const l = workL[i] * gain * pan.left;
      const r = workR[i] * gain * pan.right;
      mixL[i] += l;
      mixR[i] += r;
      if (sendL && sendR) {
        sendL[i] += l * this.reverbSend;
        sendR[i] += r * this.reverbSend;
      }
    }
    this.meterPeak = Math.max(peakOf(workL), peakOf(workR)) * gain;
    this.meterRms = Math.max(rmsOf(workL), rmsOf(workR)) * gain;
  }
}

export class Mixer {
  constructor(sampleRate, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.channels = new Map();
    this.masterGainDb = options.masterGainDb ?? 0;
    this.masterEq = new ParametricEq(sampleRate, options.masterEqBands ?? null);
    this.masterCompressor = new Compressor(sampleRate, options.compressor ?? {
      thresholdDb: -16,
      ratio: 2.2,
      makeupDb: 1.2,
    });
    this.useMasterCompressor = options.useMasterCompressor ?? true;
    this.limiter = new Limiter(sampleRate, options.limiter ?? {});
    this.useLimiter = options.useLimiter ?? true;
    this.width = options.width ?? 1;
    this.masterPeak = 0;
    this.masterRms = 0;
  }

  addChannel(name, options = {}) {
    const strip = new ChannelStrip(this.sampleRate, name, options);
    this.channels.set(name, strip);
    return strip;
  }

  channel(name) {
    const strip = this.channels.get(name);
    if (!strip) {
      throw new RangeError(`no mixer channel ${name}`);
    }
    return strip;
  }

  processMaster(left, right, start = 0, count = left.length - start) {
    this.masterEq.processStereo(left, right, start, count);
    if (this.width !== 1) {
      stereoWidth(left, right, this.width, start, count);
    }
    if (this.useMasterCompressor) {
      this.masterCompressor.processStereo(left, right, start, count);
    }
    const gain = dbToGain(this.masterGainDb);
    if (gain !== 1) {
      for (let i = 0; i < count; i++) {
        left[start + i] *= gain;
        right[start + i] *= gain;
      }
    }
    if (this.useLimiter) {
      this.limiter.processStereo(left, right, start, count);
    }
    this.masterPeak = Math.max(
      peakOf(left, start, count),
      peakOf(right, start, count),
    );
    this.masterRms = Math.max(
      rmsOf(left, start, count),
      rmsOf(right, start, count),
    );
    return {
      peak: this.masterPeak,
      peakDb: gainToDb(Math.max(this.masterPeak, 1e-9)),
      rms: this.masterRms,
      rmsDb: gainToDb(Math.max(this.masterRms, 1e-9)),
      gainReductionDb: this.masterCompressor.gainReductionDb,
      limiterReductionDb: this.limiter.maxGainReductionDb,
    };
  }

  meters() {
    const channels = {};
    for (const [name, strip] of this.channels) {
      channels[name] = {
        peakDb: gainToDb(Math.max(strip.meterPeak, 1e-9)),
        rmsDb: gainToDb(Math.max(strip.meterRms, 1e-9)),
      };
    }
    return {
      channels,
      masterPeakDb: gainToDb(Math.max(this.masterPeak, 1e-9)),
      masterRmsDb: gainToDb(Math.max(this.masterRms, 1e-9)),
    };
  }
}
