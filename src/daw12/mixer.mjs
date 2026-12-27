import { Biquad, clamp, clamp01, dbToLin, lerp, linToDb, peak, rms, softClip } from './dsp.mjs';
export function panGains(pan, law = 'constantPower') {
  const p = clamp(pan, -1, 1);
  if (law === 'linear') {
    return { left: p <= 0 ? 1 : 1 - p, right: p >= 0 ? 1 : 1 + p };
  }
  if (law === 'constantPower') {
    const angle = ((p + 1) * Math.PI) / 4;
    return { left: Math.cos(angle), right: Math.sin(angle) };
  }
  if (law === 'minus3dB') {
    const angle = ((p + 1) * Math.PI) / 4;
    return { left: Math.cos(angle) * Math.SQRT2 * 0.7071, right: Math.sin(angle) * Math.SQRT2 * 0.7071 };
  }
  throw new Error(`unknown pan law ${law}`);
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
    this.envelope = 0;
    this.gainReductionDb = 0;
    this.updateCoefficients();
  }
  updateCoefficients() {
    this.attackCoeff = Math.exp(-1 / Math.max(1, (this.attackMs / 1000) * this.sampleRate));
    this.releaseCoeff = Math.exp(-1 / Math.max(1, (this.releaseMs / 1000) * this.sampleRate));
    return this;
  }
  setThreshold(db) {
    this.thresholdDb = db;
    return this;
  }
  setRatio(ratio) {
    this.ratio = clamp(ratio, 1, 40);
    return this;
  }
  gainForLevelDb(levelDb) {
    const over = levelDb - this.thresholdDb;
    if (over <= -this.kneeDb / 2) return 0;
    if (over >= this.kneeDb / 2) return -over * (1 - 1 / this.ratio);
    const x = over + this.kneeDb / 2;
    return (-(1 - 1 / this.ratio) * x * x) / (2 * this.kneeDb);
  }
  processSample(x) {
    const level = Math.abs(x);
    const coeff = level > this.envelope ? this.attackCoeff : this.releaseCoeff;
    this.envelope = coeff * this.envelope + (1 - coeff) * level;
    const levelDb = linToDb(Math.max(1e-9, this.envelope));
    this.gainReductionDb = this.gainForLevelDb(levelDb);
    const gain = dbToLin(this.gainReductionDb + this.makeupDb);
    return x * gain;
  }
  processStereo(left, right) {
    const outL = new Float32Array(left.length);
    const outR = new Float32Array(right.length);
    for (let i = 0; i < left.length; i++) {
      const mono = Math.max(Math.abs(left[i]), Math.abs(right[i]));
      const coeff = mono > this.envelope ? this.attackCoeff : this.releaseCoeff;
      this.envelope = coeff * this.envelope + (1 - coeff) * mono;
      const levelDb = linToDb(Math.max(1e-9, this.envelope));
      this.gainReductionDb = this.gainForLevelDb(levelDb);
      const gain = dbToLin(this.gainReductionDb + this.makeupDb);
      outL[i] = left[i] * gain;
      outR[i] = right[i] * gain;
    }
    return { left: outL, right: outR };
  }
  reset() {
    this.envelope = 0;
    this.gainReductionDb = 0;
  }
}
export class Limiter {
  constructor(sampleRate, ceilingDb = -0.3, releaseMs = 90) {
    this.sampleRate = sampleRate;
    this.ceiling = dbToLin(ceilingDb);
    this.releaseCoeff = Math.exp(-1 / Math.max(1, (releaseMs / 1000) * sampleRate));
    this.gain = 1;
  }
  processStereo(left, right) {
    const outL = new Float32Array(left.length);
    const outR = new Float32Array(right.length);
    for (let i = 0; i < left.length; i++) {
      const level = Math.max(Math.abs(left[i]), Math.abs(right[i]));
      const needed = level > this.ceiling ? this.ceiling / level : 1;
      if (needed < this.gain) this.gain = needed;
      else this.gain = this.releaseCoeff * this.gain + (1 - this.releaseCoeff) * 1;
      outL[i] = clamp(left[i] * this.gain, -this.ceiling, this.ceiling);
      outR[i] = clamp(right[i] * this.gain, -this.ceiling, this.ceiling);
    }
    return { left: outL, right: outR };
  }
  reset() {
    this.gain = 1;
  }
}
export class ChannelStrip {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.name = options.name || 'channel';
    this.gainDb = options.gainDb ?? 0;
    this.pan = options.pan ?? 0;
    this.panLaw = options.panLaw || 'constantPower';
    this.muted = Boolean(options.muted);
    this.solo = Boolean(options.solo);
    this.width = options.width ?? 1;
    this.sends = { hall: options.hallSend ?? 0.25, plate: 0, delay: 0 };
    this.lowShelf = Biquad.prototype ? new Biquad(sampleRate).design('lowshelf', 180, 0.7, options.lowGainDb ?? 0) : null;
    this.peakEq = new Biquad(sampleRate).design('peaking', options.midFreq ?? 1100, 0.9, options.midGainDb ?? 0);
    this.highShelf = new Biquad(sampleRate).design('highshelf', 6500, 0.7, options.highGainDb ?? 0);
    this.highpass = new Biquad(sampleRate).design('highpass', options.highpassHz ?? 32, 0.7071);
    this.compressor = options.compression ? new Compressor(sampleRate, options.compression) : null;
    this.automation = [];
    this.meterPeak = 0;
    this.meterRms = 0;
  }
  setGainDb(db) {
    this.gainDb = clamp(db, -60, 18);
    return this;
  }
  setPan(pan) {
    this.pan = clamp(pan, -1, 1);
    return this;
  }
  setSend(name, value) {
    this.sends[name] = clamp01(value);
    return this;
  }
  setEq({ lowGainDb, midGainDb, midFreq, highGainDb } = {}) {
    if (lowGainDb !== undefined) this.lowShelf.design('lowshelf', 180, 0.7, lowGainDb);
    if (midGainDb !== undefined || midFreq !== undefined) {
      this.peakEq.design('peaking', midFreq ?? this.peakEq.frequency, 0.9, midGainDb ?? this.peakEq.gainDb);
    }
    if (highGainDb !== undefined) this.highShelf.design('highshelf', 6500, 0.7, highGainDb);
    return this;
  }
  addAutomation(timeSeconds, parameter, value) {
    this.automation.push({ timeSeconds, parameter, value });
    this.automation.sort((a, b) => a.timeSeconds - b.timeSeconds);
    return this;
  }
  automationValue(parameter, timeSeconds, fallback) {
    const points = this.automation.filter((p) => p.parameter === parameter);
    if (points.length === 0) return fallback;
    if (timeSeconds <= points[0].timeSeconds) return points[0].value;
    for (let i = 1; i < points.length; i++) {
      if (timeSeconds <= points[i].timeSeconds) {
        const a = points[i - 1];
        const b = points[i];
        const t = (timeSeconds - a.timeSeconds) / Math.max(1e-9, b.timeSeconds - a.timeSeconds);
        return lerp(a.value, b.value, t);
      }
    }
    return points[points.length - 1].value;
  }
  processMono(input, startTimeSeconds = 0) {
    const out = new Float32Array(input.length);
    if (this.muted) return out;
    for (let i = 0; i < input.length; i++) {
      const t = startTimeSeconds + i / this.sampleRate;
      const gainDb = this.automationValue('gainDb', t, this.gainDb);
      let x = input[i];
      x = this.highpass.process(x);
      x = this.lowShelf.process(x);
      x = this.peakEq.process(x);
      x = this.highShelf.process(x);
      if (this.compressor) x = this.compressor.processSample(x);
      out[i] = x * dbToLin(gainDb);
    }
    this.meterPeak = peak(out);
    this.meterRms = rms(out);
    return out;
  }
  processToStereo(input, startTimeSeconds = 0) {
    const mono = this.processMono(input, startTimeSeconds);
    const left = new Float32Array(mono.length);
    const right = new Float32Array(mono.length);
    const send = new Float32Array(mono.length);
    for (let i = 0; i < mono.length; i++) {
      const t = startTimeSeconds + i / this.sampleRate;
      const pan = this.automationValue('pan', t, this.pan);
      const gains = panGains(pan, this.panLaw);
      left[i] = mono[i] * gains.left;
      right[i] = mono[i] * gains.right;
      send[i] = mono[i] * (this.sends.hall || 0);
    }
    return { left, right, send, mono };
  }
  processStereoInput(leftIn, rightIn) {
    const length = Math.min(leftIn.length, rightIn.length);
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    const send = new Float32Array(length);
    if (this.muted) return { left, right, send };
    const gain = dbToLin(this.gainDb);
    for (let i = 0; i < length; i++) {
      const mid = 0.5 * (leftIn[i] + rightIn[i]);
      const side = 0.5 * (leftIn[i] - rightIn[i]) * this.width;
      let l = (mid + side) * gain;
      let r = (mid - side) * gain;
      l = this.highShelf.process(l);
      r = this.peakEq.process(r);
      left[i] = l;
      right[i] = r;
      send[i] = mid * gain * (this.sends.hall || 0);
    }
    return { left, right, send };
  }
  reset() {
    this.lowShelf.reset();
    this.peakEq.reset();
    this.highShelf.reset();
    this.highpass.reset();
    if (this.compressor) this.compressor.reset();
    this.meterPeak = 0;
    this.meterRms = 0;
  }
}
export class Mixer {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.channels = new Map();
    this.masterGainDb = options.masterGainDb ?? 0;
    this.masterCompressor = options.masterCompression ? new Compressor(sampleRate, options.masterCompression) : null;
    this.limiter = options.limit === false ? null : new Limiter(sampleRate, options.ceilingDb ?? -0.3);
    this.softClipDrive = options.softClipDrive ?? 0;
  }
  addChannel(name, options = {}) {
    const strip = new ChannelStrip(this.sampleRate, { ...options, name });
    this.channels.set(name, strip);
    return strip;
  }
  getChannel(name) {
    if (!this.channels.has(name)) this.addChannel(name);
    return this.channels.get(name);
  }
  removeChannel(name) {
    return this.channels.delete(name);
  }
  hasSolo() {
    for (const strip of this.channels.values()) if (strip.solo) return true;
    return false;
  }
  audible(name) {
    const strip = this.channels.get(name);
    if (!strip || strip.muted) return false;
    if (this.hasSolo() && !strip.solo) return false;
    return true;
  }
  mix(buffers, length) {
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    const send = new Float32Array(length);
    for (const [name, buffer] of Object.entries(buffers)) {
      if (!this.audible(name)) continue;
      const strip = this.getChannel(name);
      const rendered = strip.processToStereo(buffer);
      for (let i = 0; i < length; i++) {
        left[i] += rendered.left[i] || 0;
        right[i] += rendered.right[i] || 0;
        send[i] += rendered.send[i] || 0;
      }
    }
    return { left, right, send };
  }
  master(left, right) {
    let outL = Float32Array.from(left);
    let outR = Float32Array.from(right);
    const gain = dbToLin(this.masterGainDb);
    for (let i = 0; i < outL.length; i++) {
      outL[i] *= gain;
      outR[i] *= gain;
      if (this.softClipDrive > 0) {
        outL[i] = softClip(outL[i], this.softClipDrive);
        outR[i] = softClip(outR[i], this.softClipDrive);
      }
    }
    if (this.masterCompressor) {
      const compressed = this.masterCompressor.processStereo(outL, outR);
      outL = compressed.left;
      outR = compressed.right;
    }
    if (this.limiter) {
      const limited = this.limiter.processStereo(outL, outR);
      outL = limited.left;
      outR = limited.right;
    }
    return { left: outL, right: outR };
  }
  meters(left, right) {
    return {
      peakLeft: peak(left),
      peakRight: peak(right),
      peakDb: linToDb(Math.max(peak(left), peak(right), 1e-9)),
      rmsLeft: rms(left),
      rmsRight: rms(right),
      rmsDb: linToDb(Math.max(rms(left), rms(right), 1e-9)),
      crestDb: linToDb(Math.max(peak(left), peak(right), 1e-9)) - linToDb(Math.max(rms(left), rms(right), 1e-9)),
      correlation: stereoCorrelation(left, right),
    };
  }
  reset() {
    for (const strip of this.channels.values()) strip.reset();
    if (this.masterCompressor) this.masterCompressor.reset();
    if (this.limiter) this.limiter.reset();
  }
}
export function stereoCorrelation(left, right) {
  const n = Math.min(left.length, right.length);
  if (n === 0) return 0;
  let ll = 0;
  let rr = 0;
  let lr = 0;
  for (let i = 0; i < n; i++) {
    ll += left[i] * left[i];
    rr += right[i] * right[i];
    lr += left[i] * right[i];
  }
  const denom = Math.sqrt(ll * rr);
  if (denom === 0) return 0;
  return clamp(lr / denom, -1, 1);
}
export function midSide(left, right) {
  const n = Math.min(left.length, right.length);
  const mid = new Float32Array(n);
  const side = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    mid[i] = 0.5 * (left[i] + right[i]);
    side[i] = 0.5 * (left[i] - right[i]);
  }
  return { mid, side };
}
export function fromMidSide(mid, side) {
  const n = Math.min(mid.length, side.length);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    left[i] = mid[i] + side[i];
    right[i] = mid[i] - side[i];
  }
  return { left, right };
}
