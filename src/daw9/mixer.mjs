import { Biquad, clamp, clamp01, dbToGain, gainToDb, peakOf, rmsOf } from "./util.mjs";
export class EqBand {
  constructor(sampleRate, config) {
    this.sampleRate = sampleRate;
    this.type = config.type;
    this.freq = config.freq;
    this.q = config.q ?? 0.9;
    this.gainDb = config.gainDb ?? 0;
    this.enabled = config.enabled ?? true;
    this.filterL = new Biquad(sampleRate);
    this.filterR = new Biquad(sampleRate);
    this.update();
  }
  update() {
    this.filterL.design(this.type, this.freq, this.q, this.gainDb);
    this.filterR.design(this.type, this.freq, this.q, this.gainDb);
  }
  set(patch) {
    Object.assign(this, patch);
    this.update();
    return this;
  }
  processStereo(l, r) {
    if (!this.enabled || (this.gainDb === 0 && this.type !== "lowpass" && this.type !== "highpass")) {
      return [l, r];
    }
    return [this.filterL.process(l), this.filterR.process(r)];
  }
  magnitudeDbAt(freq) {
    if (!this.enabled) return 0;
    return gainToDb(this.filterL.magnitudeAt(freq));
  }
  reset() { this.filterL.reset(); this.filterR.reset(); }
}
export const DEFAULT_EQ_BANDS = [
  { type: "highpass", freq: 28, q: 0.7, gainDb: 0 },
  { type: "lowshelf", freq: 140, q: 0.8, gainDb: 0 },
  { type: "peaking", freq: 420, q: 1.0, gainDb: 0 },
  { type: "peaking", freq: 1200, q: 1.0, gainDb: 0 },
  { type: "peaking", freq: 3400, q: 1.0, gainDb: 0 },
  { type: "highshelf", freq: 8200, q: 0.8, gainDb: 0 },
  { type: "lowpass", freq: 17500, q: 0.7, gainDb: 0 },
];
export class Eq {
  constructor(sampleRate, bands = DEFAULT_EQ_BANDS) {
    this.sampleRate = sampleRate;
    this.bands = bands.map((b) => new EqBand(sampleRate, b));
  }
  setBand(index, patch) {
    if (!this.bands[index]) throw new Error(`no EQ band ${index}`);
    return this.bands[index].set(patch);
  }
  applyPreset(gainsDb) {
    gainsDb.forEach((g, i) => {
      if (this.bands[i]) this.bands[i].set({ gainDb: g });
    });
    return this;
  }
  processStereo(l, r) {
    let a = l, b = r;
    for (const band of this.bands) [a, b] = band.processStereo(a, b);
    return [a, b];
  }
  processBuffer(left, right) {
    for (let i = 0; i < left.length; i++) {
      const [l, r] = this.processStereo(left[i], right[i]);
      left[i] = l; right[i] = r;
    }
    return { left, right };
  }
  responseDb(freqs) {
    return freqs.map((freq) => ({
      freq,
      db: this.bands.reduce((sum, band) => sum + band.magnitudeDbAt(freq), 0),
    }));
  }
  reset() { for (const b of this.bands) b.reset(); }
}
export class Compressor {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.thresholdDb = options.thresholdDb ?? -18;
    this.ratio = options.ratio ?? 3;
    this.attackMs = options.attackMs ?? 8;
    this.releaseMs = options.releaseMs ?? 160;
    this.kneeDb = options.kneeDb ?? 6;
    this.makeupDb = options.makeupDb ?? 0;
    this.enabled = options.enabled ?? true;
    this.envelope = 0;
    this.gainReductionDb = 0;
    this.updateCoeffs();
  }
  updateCoeffs() {
    this.attackCoeff = Math.exp(-1 / (this.attackMs / 1000 * this.sampleRate));
    this.releaseCoeff = Math.exp(-1 / (this.releaseMs / 1000 * this.sampleRate));
  }
  set(patch) {
    Object.assign(this, patch);
    this.updateCoeffs();
    return this;
  }
  staticCurveDb(inputDb) {
    const over = inputDb - this.thresholdDb;
    const knee = this.kneeDb;
    if (over <= -knee / 2) return inputDb;
    if (over >= knee / 2) return this.thresholdDb + over / this.ratio;
    const x = over + knee / 2;
    return inputDb + (1 / this.ratio - 1) * x * x / (2 * knee);
  }
  processStereo(l, r) {
    if (!this.enabled) return [l, r];
    const detector = Math.max(Math.abs(l), Math.abs(r));
    const coeff = detector > this.envelope ? this.attackCoeff : this.releaseCoeff;
    this.envelope = coeff * this.envelope + (1 - coeff) * detector;
    const envDb = gainToDb(Math.max(this.envelope, 1e-9));
    const outDb = this.staticCurveDb(envDb);
    this.gainReductionDb = outDb - envDb;
    const gain = dbToGain(this.gainReductionDb + this.makeupDb);
    return [l * gain, r * gain];
  }
  processBuffer(left, right) {
    let maxGr = 0;
    for (let i = 0; i < left.length; i++) {
      const [l, r] = this.processStereo(left[i], right[i]);
      left[i] = l; right[i] = r;
      maxGr = Math.min(maxGr, this.gainReductionDb);
    }
    return { left, right, maxGainReductionDb: maxGr };
  }
  reset() { this.envelope = 0; this.gainReductionDb = 0; }
}
export class Limiter {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.ceilingDb = options.ceilingDb ?? -0.8;
    this.lookaheadMs = options.lookaheadMs ?? 2;
    this.releaseMs = options.releaseMs ?? 80;
    this.enabled = options.enabled ?? true;
    this.delaySamples = Math.max(1, Math.round(this.lookaheadMs / 1000 * sampleRate));
    this.delayL = new Float32Array(this.delaySamples);
    this.delayR = new Float32Array(this.delaySamples);
    this.pos = 0;
    this.gain = 1;
    this.releaseCoeff = Math.exp(-1 / (this.releaseMs / 1000 * sampleRate));
    this.maxGainReductionDb = 0;
  }
  processStereo(l, r) {
    if (!this.enabled) return [l, r];
    const ceiling = dbToGain(this.ceilingDb);
    const peak = Math.max(Math.abs(l), Math.abs(r));
    const target = peak > ceiling ? ceiling / peak : 1;
    if (target < this.gain) this.gain = target;
    else this.gain = this.releaseCoeff * this.gain + (1 - this.releaseCoeff) * target;
    this.maxGainReductionDb = Math.min(this.maxGainReductionDb, gainToDb(this.gain));
    const outL = this.delayL[this.pos] * this.gain;
    const outR = this.delayR[this.pos] * this.gain;
    this.delayL[this.pos] = l;
    this.delayR[this.pos] = r;
    this.pos = (this.pos + 1) % this.delaySamples;
    return [clamp(outL, -ceiling, ceiling), clamp(outR, -ceiling, ceiling)];
  }
  processBuffer(left, right) {
    this.maxGainReductionDb = 0;
    for (let i = 0; i < left.length; i++) {
      const [l, r] = this.processStereo(left[i], right[i]);
      left[i] = l; right[i] = r;
    }
    return { left, right, maxGainReductionDb: this.maxGainReductionDb, latencySamples: this.delaySamples };
  }
  reset() {
    this.delayL.fill(0); this.delayR.fill(0);
    this.pos = 0; this.gain = 1; this.maxGainReductionDb = 0;
  }
}
export function panGains(pan, law = "constantPower") {
  const p = clamp(pan, -1, 1);
  if (law === "linear") return [1 - Math.max(0, p), 1 + Math.min(0, p)];
  if (law === "minus3db") {
    const angle = (p + 1) * Math.PI / 4;
    return [Math.cos(angle), Math.sin(angle)];
  }
  const angle = (p + 1) * Math.PI / 4;
  return [Math.cos(angle) * Math.SQRT2 * 0.7071, Math.sin(angle) * Math.SQRT2 * 0.7071];
}
export class ChannelStrip {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.name = options.name ?? "piano";
    this.gainDb = options.gainDb ?? 0;
    this.pan = options.pan ?? 0;
    this.muted = options.muted ?? false;
    this.solo = options.solo ?? false;
    this.width = options.width ?? 1;
    this.eq = new Eq(sampleRate, options.eqBands);
    if (options.eqGainsDb) this.eq.applyPreset(options.eqGainsDb);
    this.compressor = new Compressor(sampleRate, options.compressor);
    this.peakL = 0; this.peakR = 0;
  }
  processBuffer(left, right) {
    if (this.muted) {
      left.fill(0); right.fill(0);
      return { left, right };
    }
    this.eq.processBuffer(left, right);
    this.compressor.processBuffer(left, right);
    const gain = dbToGain(this.gainDb);
    const [panL, panR] = panGains(this.pan);
    for (let i = 0; i < left.length; i++) {
      const mid = (left[i] + right[i]) / 2;
      const side = (left[i] - right[i]) / 2 * this.width;
      left[i] = (mid + side) * gain * panL * Math.SQRT2;
      right[i] = (mid - side) * gain * panR * Math.SQRT2;
    }
    this.peakL = peakOf(left);
    this.peakR = peakOf(right);
    return { left, right };
  }
  reset() { this.eq.reset(); this.compressor.reset(); }
}
export function measureLoudness(left, right, sampleRate) {
  const shelfL = new Biquad(sampleRate).design("highshelf", 1680, 0.7, 4);
  const shelfR = new Biquad(sampleRate).design("highshelf", 1680, 0.7, 4);
  const hpL = new Biquad(sampleRate).design("highpass", 38, 0.5);
  const hpR = new Biquad(sampleRate).design("highpass", 38, 0.5);
  let sum = 0;
  for (let i = 0; i < left.length; i++) {
    const l = hpL.process(shelfL.process(left[i]));
    const r = hpR.process(shelfR.process(right[i]));
    sum += l * l + r * r;
  }
  const meanSquare = sum / Math.max(1, left.length);
  const lufs = meanSquare <= 0 ? -Infinity : -0.691 + 10 * Math.log10(meanSquare);
  return {
    lufsIntegratedApprox: lufs,
    peakDb: gainToDb(Math.max(peakOf(left), peakOf(right))),
    rmsDb: gainToDb(Math.sqrt((rmsOf(left) ** 2 + rmsOf(right) ** 2) / 2)),
    crestDb: gainToDb(Math.max(peakOf(left), peakOf(right)))
      - gainToDb(Math.sqrt((rmsOf(left) ** 2 + rmsOf(right) ** 2) / 2)),
  };
}
export class Mixer {
  constructor(sampleRate = 44100, options = {}) {
    this.sampleRate = sampleRate;
    this.channels = new Map();
    this.masterGainDb = options.masterGainDb ?? 0;
    this.masterEq = new Eq(sampleRate);
    if (options.masterEqGainsDb) this.masterEq.applyPreset(options.masterEqGainsDb);
    this.masterCompressor = new Compressor(sampleRate, {
      thresholdDb: -14, ratio: 2, attackMs: 12, releaseMs: 220, makeupDb: 1,
      ...(options.masterCompressor ?? {}),
    });
    this.limiter = new Limiter(sampleRate, options.limiter);
  }
  addChannel(name, options = {}) {
    const strip = new ChannelStrip(this.sampleRate, { ...options, name });
    this.channels.set(name, strip);
    return strip;
  }
  channel(name) {
    if (!this.channels.has(name)) this.addChannel(name);
    return this.channels.get(name);
  }
  mix(buffersByChannel, options = {}) {
    const names = Object.keys(buffersByChannel);
    const length = Math.max(...names.map((n) => buffersByChannel[n].left.length), 0);
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    const anySolo = [...this.channels.values()].some((c) => c.solo);
    for (const name of names) {
      const strip = this.channel(name);
      if (anySolo && !strip.solo) continue;
      const srcL = Float32Array.from(buffersByChannel[name].left);
      const srcR = Float32Array.from(buffersByChannel[name].right);
      strip.processBuffer(srcL, srcR);
      for (let i = 0; i < length; i++) {
        left[i] += srcL[i] ?? 0;
        right[i] += srcR[i] ?? 0;
      }
    }
    if (options.master !== false) this.processMaster(left, right);
    return { left, right, sampleRate: this.sampleRate };
  }
  processMaster(left, right) {
    this.masterEq.processBuffer(left, right);
    const comp = this.masterCompressor.processBuffer(left, right);
    const gain = dbToGain(this.masterGainDb);
    for (let i = 0; i < left.length; i++) { left[i] *= gain; right[i] *= gain; }
    const lim = this.limiter.processBuffer(left, right);
    return {
      compressorGainReductionDb: comp.maxGainReductionDb,
      limiterGainReductionDb: lim.maxGainReductionDb,
      latencySamples: lim.latencySamples,
      loudness: measureLoudness(left, right, this.sampleRate),
    };
  }
  reset() {
    for (const c of this.channels.values()) c.reset();
    this.masterEq.reset();
    this.masterCompressor.reset();
    this.limiter.reset();
  }
}
export function applyGainDb(left, right, gainDb) {
  const g = dbToGain(gainDb);
  for (let i = 0; i < left.length; i++) { left[i] *= g; right[i] *= g; }
  return { left, right };
}
export function crossfadeBuffers(a, b, fadeSamples) {
  const length = a.left.length + b.left.length - fadeSamples;
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  left.set(a.left); right.set(a.right);
  const start = a.left.length - fadeSamples;
  for (let i = 0; i < b.left.length; i++) {
    const pos = start + i;
    if (pos >= length) break;
    const t = i < fadeSamples ? i / fadeSamples : 1;
    const gainB = Math.sin(t * Math.PI / 2);
    const gainA = Math.cos(t * Math.PI / 2);
    if (i < fadeSamples) {
      left[pos] = left[pos] * gainA + b.left[i] * gainB;
      right[pos] = right[pos] * gainA + b.right[i] * gainB;
    } else {
      left[pos] = b.left[i];
      right[pos] = b.right[i];
    }
  }
  return { left, right };
}
export { clamp01 };
