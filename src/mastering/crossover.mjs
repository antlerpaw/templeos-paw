import { Biquad, BiquadCascade } from "./biquad.mjs";
import { Compressor } from "./dynamics.mjs";
import { assertSampleRate, clamp } from "./util.mjs";

export function linkwitzRileyQs(order) {
  if (order === 2) return [0.5];
  if (order === 4) return [0.7071067811865476, 0.7071067811865476];
  if (order === 8) {
    return [0.541196100146197, 1.3065629648763766, 0.541196100146197, 1.3065629648763766];
  }
  throw new RangeError("Linkwitz-Riley order must be 2, 4 or 8");
}

export function makeLinkwitzRiley(type, sampleRate, freq, order = 4) {
  assertSampleRate(sampleRate);
  if (type !== "lowpass" && type !== "highpass") {
    throw new RangeError("crossover type lowpass/highpass");
  }
  const cascade = new BiquadCascade();
  if (order === 2) {
    cascade.add(new Biquad(type, sampleRate, freq, 0.5, 0));
    return cascade;
  }
  for (const q of linkwitzRileyQs(order)) {
    cascade.add(new Biquad(type, sampleRate, freq, q, 0));
  }
  return cascade;
}

export class TwoWayCrossover {
  constructor(sampleRate = 48000, freq = 1000, order = 4) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.freq = freq;
    this.order = order;
    this.lowpass = makeLinkwitzRiley("lowpass", sampleRate, freq, order);
    this.highpass = makeLinkwitzRiley("highpass", sampleRate, freq, order);
    this.allpassCompensation = makeLinkwitzRiley("lowpass", sampleRate, freq, order);
  }
  reset() {
    this.lowpass.reset();
    this.highpass.reset();
  }
  split(input) {
    const lowClone = this.lowpass.clone();
    const highClone = this.highpass.clone();
    return {
      low: lowClone.process(input),
      high: highClone.process(input),
    };
  }
  splitStreaming(input) {
    return {
      low: this.lowpass.process(input),
      high: this.highpass.process(input),
    };
  }
  magnitudeDbAt(freq) {
    return {
      lowDb: this.lowpass.magnitudeDbAt(freq, this.sampleRate),
      highDb: this.highpass.magnitudeDbAt(freq, this.sampleRate),
    };
  }
  clone() {
    return new TwoWayCrossover(this.sampleRate, this.freq, this.order);
  }
}

export class MultibandSplitter {
  constructor(sampleRate = 48000, crossoverFreqs = [200, 2000], order = 4) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.crossoverFreqs = [...crossoverFreqs].sort((a, b) => a - b);
    this.order = order;
    for (const f of this.crossoverFreqs) {
      if (!(f > 20 && f < sampleRate / 2 - 100)) {
        throw new RangeError(`crossover freq out of range ${f}`);
      }
    }
    this.bandCount = this.crossoverFreqs.length + 1;
  }
  bandEdges() {
    const edges = [0, ...this.crossoverFreqs, this.sampleRate / 2];
    const bands = [];
    for (let i = 0; i < this.bandCount; i++) {
      bands.push({ index: i, lowHz: edges[i], highHz: edges[i + 1] });
    }
    return bands;
  }
  split(input) {
    if (this.crossoverFreqs.length === 0) return [Float32Array.from(input)];
    const bands = [];
    let remaining = Float32Array.from(input);
    for (let i = 0; i < this.crossoverFreqs.length; i++) {
      const freq = this.crossoverFreqs[i];
      const low = makeLinkwitzRiley("lowpass", this.sampleRate, freq, this.order).process(remaining);
      const high = makeLinkwitzRiley("highpass", this.sampleRate, freq, this.order).process(remaining);
      bands.push(low);
      remaining = high;
    }
    bands.push(remaining);
    return bands;
  }
  splitChannels(channelData) {
    const perChannel = channelData.map((ch) => this.split(ch));
    const bands = [];
    for (let b = 0; b < this.bandCount; b++) {
      bands.push(perChannel.map((chBands) => chBands[b]));
    }
    return bands;
  }
  recombine(bands) {
    if (bands.length !== this.bandCount) throw new RangeError("band count mismatch");
    const length = bands[0].length;
    const out = new Float32Array(length);
    for (const band of bands) {
      if (band.length !== length) throw new RangeError("band length mismatch");
      for (let i = 0; i < length; i++) out[i] += band[i];
    }
    return out;
  }
  recombineChannels(bandChannels) {
    const channels = bandChannels[0].length;
    const out = [];
    for (let c = 0; c < channels; c++) {
      out.push(this.recombine(bandChannels.map((band) => band[c])));
    }
    return out;
  }
}

export class MultibandCompressor {
  constructor(options = {}) {
    this.sampleRate = assertSampleRate(options.sampleRate ?? 48000);
    this.crossoverFreqs = options.crossoverFreqs ?? [120, 800, 4000];
    this.order = options.order ?? 4;
    this.splitter = new MultibandSplitter(this.sampleRate, this.crossoverFreqs, this.order);
    const defaults = [
      { thresholdDb: -20, ratio: 3, attackMs: 20, releaseMs: 180 },
      { thresholdDb: -18, ratio: 2.5, attackMs: 12, releaseMs: 140 },
      { thresholdDb: -16, ratio: 2.5, attackMs: 6, releaseMs: 100 },
      { thresholdDb: -16, ratio: 2, attackMs: 3, releaseMs: 80 },
      { thresholdDb: -16, ratio: 2, attackMs: 2, releaseMs: 60 },
    ];
    this.bandSettings = [];
    this.compressors = [];
    for (let i = 0; i < this.splitter.bandCount; i++) {
      const setting = { ...(defaults[i] ?? defaults[defaults.length - 1]), ...(options.bands?.[i] ?? {}) };
      setting.sampleRate = this.sampleRate;
      setting.makeupDb = setting.makeupDb ?? 0;
      setting.gainDb = setting.gainDb ?? 0;
      setting.enabled = setting.enabled ?? true;
      this.bandSettings.push(setting);
      this.compressors.push(new Compressor(setting));
    }
    this.mix = clamp(options.mix ?? 1, 0, 1);
    this.outputGainDb = options.outputGainDb ?? 0;
    this.lastGainReductionDb = new Array(this.splitter.bandCount).fill(0);
  }
  setBand(index, patch) {
    if (index < 0 || index >= this.compressors.length) throw new RangeError("band index");
    Object.assign(this.bandSettings[index], patch);
    this.compressors[index].setParams(this.bandSettings[index]);
    return this.bandSettings[index];
  }
  reset() {
    for (const comp of this.compressors) comp.reset();
    this.lastGainReductionDb.fill(0);
  }
  process(input) {
    const bands = this.splitter.split(input);
    const processed = bands.map((band, i) => {
      if (!this.bandSettings[i].enabled) return band;
      const comp = this.compressors[i].clone();
      const out = comp.process(band);
      this.lastGainReductionDb[i] = comp.maxGainReductionDb;
      const gainDb = this.bandSettings[i].gainDb ?? 0;
      if (gainDb !== 0) {
        const gain = Math.pow(10, gainDb / 20);
        for (let s = 0; s < out.length; s++) out[s] *= gain;
      }
      return out;
    });
    const wet = this.splitter.recombine(processed);
    const outGain = Math.pow(10, this.outputGainDb / 20);
    const out = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) {
      out[i] = (input[i] * (1 - this.mix) + wet[i] * this.mix) * outGain;
    }
    return out;
  }
  processChannels(channelData) {
    return channelData.map((ch) => this.process(ch));
  }
  bandInfo() {
    return this.splitter.bandEdges().map((edge, i) => ({
      ...edge,
      thresholdDb: this.bandSettings[i].thresholdDb,
      ratio: this.bandSettings[i].ratio,
      gainReductionDb: this.lastGainReductionDb[i],
    }));
  }
}

export function crossoverSumErrorDb(sampleRate, freq, order = 4) {
  const xo = new TwoWayCrossover(sampleRate, freq, order);
  const probes = [freq / 4, freq / 2, freq, freq * 2, freq * 4];
  return probes.map((f) => {
    const { lowDb, highDb } = xo.magnitudeDbAt(f);
    const low = Math.pow(10, lowDb / 20);
    const high = Math.pow(10, highDb / 20);
    return { freq: f, lowDb, highDb, powerSumDb: 10 * Math.log10(low * low + high * high) };
  });
}
