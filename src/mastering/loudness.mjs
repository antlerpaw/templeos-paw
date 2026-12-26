import { besselI0 } from "./fft.mjs";
import { assertSampleRate, clamp, linToDb, validateChannels } from "./util.mjs";

export const LUFS_OFFSET = -0.691;
export const ABSOLUTE_GATE_LUFS = -70;
export const RELATIVE_GATE_LU = -10;

export function kWeightingCoefficients(sampleRate) {
  assertSampleRate(sampleRate);
  const shelfFreq = 1681.974450955533;
  const shelfGainDb = 3.999843853973347;
  const shelfQ = 0.7071752369554196;
  const k1 = Math.tan((Math.PI * shelfFreq) / sampleRate);
  const vh = Math.pow(10, shelfGainDb / 20);
  const vb = Math.pow(vh, 0.4996667741545416);
  const a0Shelf = 1 + k1 / shelfQ + k1 * k1;
  const shelf = {
    b0: (vh + (vb * k1) / shelfQ + k1 * k1) / a0Shelf,
    b1: (2 * (k1 * k1 - vh)) / a0Shelf,
    b2: (vh - (vb * k1) / shelfQ + k1 * k1) / a0Shelf,
    a1: (2 * (k1 * k1 - 1)) / a0Shelf,
    a2: (1 - k1 / shelfQ + k1 * k1) / a0Shelf,
  };
  const hpFreq = 38.13547087602444;
  const hpQ = 0.5003270373238773;
  const k2 = Math.tan((Math.PI * hpFreq) / sampleRate);
  const a0Hp = 1 + k2 / hpQ + k2 * k2;
  const highpass = {
    b0: 1,
    b1: -2,
    b2: 1,
    a1: (2 * (k2 * k2 - 1)) / a0Hp,
    a2: (1 - k2 / hpQ + k2 * k2) / a0Hp,
  };
  return { shelf, highpass };
}

export class KWeightingFilter {
  constructor(sampleRate = 48000) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.coeffs = kWeightingCoefficients(sampleRate);
    this.reset();
  }
  reset() {
    this.shelfX1 = 0;
    this.shelfX2 = 0;
    this.shelfY1 = 0;
    this.shelfY2 = 0;
    this.hpX1 = 0;
    this.hpX2 = 0;
    this.hpY1 = 0;
    this.hpY2 = 0;
  }
  processSample(x) {
    const s = this.coeffs.shelf;
    const shelfOut =
      s.b0 * x + s.b1 * this.shelfX1 + s.b2 * this.shelfX2 - s.a1 * this.shelfY1 - s.a2 * this.shelfY2;
    this.shelfX2 = this.shelfX1;
    this.shelfX1 = x;
    this.shelfY2 = this.shelfY1;
    this.shelfY1 = shelfOut;
    const h = this.coeffs.highpass;
    const out = h.b0 * shelfOut + h.b1 * this.hpX1 + h.b2 * this.hpX2 - h.a1 * this.hpY1 - h.a2 * this.hpY2;
    this.hpX2 = this.hpX1;
    this.hpX1 = shelfOut;
    this.hpY2 = this.hpY1;
    this.hpY1 = out;
    return out;
  }
  process(input) {
    const out = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
  clone() {
    return new KWeightingFilter(this.sampleRate);
  }
}

export function channelWeights(channelCount) {
  if (channelCount === 1) return [1];
  if (channelCount === 2) return [1, 1];
  if (channelCount === 3) return [1, 1, 1];
  if (channelCount === 5) return [1, 1, 1, 1.41, 1.41];
  if (channelCount === 6) return [1, 1, 1, 0, 1.41, 1.41];
  return new Array(channelCount).fill(1);
}

export function kWeightedChannels(channelData, sampleRate) {
  const chans = validateChannels(channelData);
  return chans.map((ch) => new KWeightingFilter(sampleRate).process(ch));
}

export function blockMeanSquare(weightedChannels, start, length, weights) {
  let sum = 0;
  for (let c = 0; c < weightedChannels.length; c++) {
    if (weights[c] === 0) continue;
    let channelSum = 0;
    const ch = weightedChannels[c];
    const end = Math.min(start + length, ch.length);
    for (let i = start; i < end; i++) channelSum += ch[i] * ch[i];
    const count = Math.max(end - start, 1);
    sum += weights[c] * (channelSum / count);
  }
  return sum;
}

export function meanSquareToLufs(meanSquare) {
  if (!(meanSquare > 0)) return -Infinity;
  return LUFS_OFFSET + 10 * Math.log10(meanSquare);
}

export function loudnessBlocks(channelData, sampleRate, blockMs = 400, hopMs = 100) {
  assertSampleRate(sampleRate);
  const weighted = kWeightedChannels(channelData, sampleRate);
  const weights = channelWeights(weighted.length);
  const frames = weighted[0].length;
  const blockSamples = Math.max(1, Math.round((blockMs / 1000) * sampleRate));
  const hopSamples = Math.max(1, Math.round((hopMs / 1000) * sampleRate));
  const blocks = [];
  if (frames === 0) return blocks;
  if (frames <= blockSamples) {
    const ms = blockMeanSquare(weighted, 0, frames, weights);
    blocks.push({ start: 0, meanSquare: ms, lufs: meanSquareToLufs(ms) });
    return blocks;
  }
  for (let start = 0; start + blockSamples <= frames; start += hopSamples) {
    const ms = blockMeanSquare(weighted, start, blockSamples, weights);
    blocks.push({ start, meanSquare: ms, lufs: meanSquareToLufs(ms) });
  }
  return blocks;
}

export function gatedIntegratedLufs(blocks) {
  const absolute = blocks.filter((b) => b.lufs > ABSOLUTE_GATE_LUFS);
  if (absolute.length === 0) return -Infinity;
  const meanMs = absolute.reduce((acc, b) => acc + b.meanSquare, 0) / absolute.length;
  const ungated = meanSquareToLufs(meanMs);
  const relativeThreshold = ungated + RELATIVE_GATE_LU;
  const gated = absolute.filter((b) => b.lufs > relativeThreshold);
  if (gated.length === 0) return ungated;
  const gatedMs = gated.reduce((acc, b) => acc + b.meanSquare, 0) / gated.length;
  return meanSquareToLufs(gatedMs);
}

export function integratedLufs(channelData, sampleRate) {
  const blocks = loudnessBlocks(channelData, sampleRate, 400, 100);
  return gatedIntegratedLufs(blocks);
}

export function momentaryLufs(channelData, sampleRate, hopMs = 100) {
  return loudnessBlocks(channelData, sampleRate, 400, hopMs).map((b) => ({
    start: b.start,
    timeSeconds: b.start / sampleRate,
    lufs: b.lufs,
  }));
}

export function shortTermLufs(channelData, sampleRate, hopMs = 100) {
  return loudnessBlocks(channelData, sampleRate, 3000, hopMs).map((b) => ({
    start: b.start,
    timeSeconds: b.start / sampleRate,
    lufs: b.lufs,
  }));
}

export function maxMomentaryLufs(channelData, sampleRate) {
  const values = momentaryLufs(channelData, sampleRate).map((b) => b.lufs);
  return values.length ? Math.max(...values) : -Infinity;
}

export function maxShortTermLufs(channelData, sampleRate) {
  const values = shortTermLufs(channelData, sampleRate).map((b) => b.lufs);
  return values.length ? Math.max(...values) : -Infinity;
}

export function percentile(sortedValues, p) {
  if (sortedValues.length === 0) return -Infinity;
  const index = clamp(p, 0, 1) * (sortedValues.length - 1);
  const lo = Math.floor(index);
  const hi = Math.ceil(index);
  if (lo === hi) return sortedValues[lo];
  const frac = index - lo;
  return sortedValues[lo] * (1 - frac) + sortedValues[hi] * frac;
}

export function loudnessRange(channelData, sampleRate) {
  const shortTerm = shortTermLufs(channelData, sampleRate)
    .map((b) => b.lufs)
    .filter((v) => v > ABSOLUTE_GATE_LUFS);
  if (shortTerm.length < 2) return 0;
  const meanPower = shortTerm.reduce((acc, v) => acc + Math.pow(10, v / 10), 0) / shortTerm.length;
  const relativeThreshold = 10 * Math.log10(meanPower) - 20;
  const gated = shortTerm.filter((v) => v > relativeThreshold).sort((a, b) => a - b);
  if (gated.length < 2) return 0;
  return percentile(gated, 0.95) - percentile(gated, 0.1);
}

export function sinc(x) {
  if (Math.abs(x) < 1e-12) return 1;
  return Math.sin(Math.PI * x) / (Math.PI * x);
}

export function interpolateSample(input, position, taps = 32) {
  const center = Math.floor(position);
  const frac = position - center;
  if (Math.abs(frac) < 1e-12) {
    return center >= 0 && center < input.length ? input[center] : 0;
  }
  let sum = 0;
  const half = Math.floor(taps / 2);
  for (let k = -half + 1; k <= half; k++) {
    const index = center + k;
    if (index < 0 || index >= input.length) continue;
    const distance = frac - k;
    const r = distance / half;
    const window = besselI0(8.6 * Math.sqrt(Math.max(0, 1 - r * r))) / besselI0(8.6);
    sum += input[index] * sinc(distance) * window;
  }
  return sum;
}

const oversampleKernelCache = new Map();
export function oversampleKernels(factor, taps = 32) {
  const key = `${factor}:${taps}`;
  let kernels = oversampleKernelCache.get(key);
  if (kernels) return kernels;
  const half = Math.floor(taps / 2);
  const betaDenominator = besselI0(8.6);
  kernels = [];
  for (let phase = 0; phase < factor; phase++) {
    const frac = phase / factor;
    const weights = new Float64Array(taps);
    for (let tap = 0; tap < taps; tap++) {
      const k = tap - half + 1;
      const distance = frac - k;
      const r = distance / half;
      const window = besselI0(8.6 * Math.sqrt(Math.max(0, 1 - r * r))) / betaDenominator;
      weights[tap] = sinc(distance) * window;
    }
    kernels.push(weights);
  }
  oversampleKernelCache.set(key, kernels);
  return kernels;
}

export function oversample(input, factor = 4, taps = 32) {
  if (![2, 4, 8, 16].includes(factor)) throw new RangeError("oversample factor 2/4/8/16");
  if (input.length === 0) return new Float32Array(0);
  const outLength = (input.length - 1) * factor + 1;
  const out = new Float32Array(outLength);
  const kernels = oversampleKernels(factor, taps);
  const half = Math.floor(taps / 2);
  for (let i = 0; i < input.length; i++) {
    out[i * factor] = input[i];
    if (i === input.length - 1) break;
    for (let phase = 1; phase < factor; phase++) {
      const weights = kernels[phase];
      let sum = 0;
      for (let tap = 0; tap < taps; tap++) {
        const index = i + tap - half + 1;
        if (index >= 0 && index < input.length) sum += input[index] * weights[tap];
      }
      out[i * factor + phase] = sum;
    }
  }
  return out;
}

export function truePeakLin(input, factor = 4) {
  if (input.length === 0) return 0;
  let peak = 0;
  for (let i = 0; i < input.length; i++) peak = Math.max(peak, Math.abs(input[i]));
  if (factor <= 1) return peak;
  const over = oversample(input, factor);
  for (let i = 0; i < over.length; i++) peak = Math.max(peak, Math.abs(over[i]));
  return peak;
}

export function truePeakDb(input, factor = 4) {
  return linToDb(truePeakLin(input, factor));
}

export function truePeakChannelsDb(channelData, factor = 4) {
  const chans = validateChannels(channelData);
  let peak = 0;
  for (const ch of chans) peak = Math.max(peak, truePeakLin(ch, factor));
  return linToDb(peak);
}

export function samplePeakDb(channelData) {
  const chans = validateChannels(channelData);
  let peak = 0;
  for (const ch of chans) {
    for (let i = 0; i < ch.length; i++) peak = Math.max(peak, Math.abs(ch[i]));
  }
  return linToDb(peak);
}

export class LoudnessMeter {
  constructor(sampleRate = 48000, channelCount = 2) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.channelCount = channelCount;
    this.filters = [];
    for (let i = 0; i < channelCount; i++) this.filters.push(new KWeightingFilter(sampleRate));
    this.weights = channelWeights(channelCount);
    this.history = [];
    this.maxHistorySamples = sampleRate * 10;
    this.truePeak = 0;
  }
  reset() {
    for (const f of this.filters) f.reset();
    this.history = [];
    this.truePeak = 0;
  }
  push(channelData) {
    const chans = validateChannels(channelData);
    if (chans.length !== this.channelCount) throw new RangeError("channel count mismatch");
    const frames = chans[0].length;
    for (let i = 0; i < frames; i++) {
      let power = 0;
      for (let c = 0; c < chans.length; c++) {
        const weighted = this.filters[c].processSample(chans[c][i]);
        power += this.weights[c] * weighted * weighted;
        this.truePeak = Math.max(this.truePeak, Math.abs(chans[c][i]));
      }
      this.history.push(power);
    }
    if (this.history.length > this.maxHistorySamples) {
      this.history.splice(0, this.history.length - this.maxHistorySamples);
    }
    return this;
  }
  windowLufs(windowMs) {
    const samples = Math.min(
      this.history.length,
      Math.max(1, Math.round((windowMs / 1000) * this.sampleRate)),
    );
    if (samples === 0) return -Infinity;
    let sum = 0;
    const start = this.history.length - samples;
    for (let i = start; i < this.history.length; i++) sum += this.history[i];
    return meanSquareToLufs(sum / samples);
  }
  momentary() {
    return this.windowLufs(400);
  }
  shortTerm() {
    return this.windowLufs(3000);
  }
  samplePeakDb() {
    return linToDb(this.truePeak);
  }
}

export function analyzeLoudness(channelData, sampleRate) {
  const chans = validateChannels(channelData);
  const integrated = integratedLufs(chans, sampleRate);
  const momentary = momentaryLufs(chans, sampleRate);
  const shortTerm = shortTermLufs(chans, sampleRate);
  return {
    integratedLufs: integrated,
    maxMomentaryLufs: momentary.length ? Math.max(...momentary.map((b) => b.lufs)) : -Infinity,
    maxShortTermLufs: shortTerm.length ? Math.max(...shortTerm.map((b) => b.lufs)) : -Infinity,
    loudnessRangeLu: loudnessRange(chans, sampleRate),
    samplePeakDb: samplePeakDb(chans),
    truePeakDb: truePeakChannelsDb(chans, 4),
    durationSeconds: chans[0].length / sampleRate,
    sampleRate,
    channels: chans.length,
  };
}

export function gainToTargetLufs(channelData, sampleRate, targetLufs) {
  const current = integratedLufs(channelData, sampleRate);
  if (!Number.isFinite(current)) return 0;
  return targetLufs - current;
}

export function normalizeToLufs(channelData, sampleRate, targetLufs, ceilingDbTp = -1) {
  const chans = validateChannels(channelData);
  let gainDb = gainToTargetLufs(chans, sampleRate, targetLufs);
  const peakDb = truePeakChannelsDb(chans, 4);
  const maxGainDb = ceilingDbTp - peakDb;
  let limitedByCeiling = false;
  if (gainDb > maxGainDb) {
    gainDb = maxGainDb;
    limitedByCeiling = true;
  }
  const gain = Math.pow(10, gainDb / 20);
  const output = chans.map((ch) => {
    const out = new Float32Array(ch.length);
    for (let i = 0; i < ch.length; i++) out[i] = ch[i] * gain;
    return out;
  });
  return { channels: output, gainDb, limitedByCeiling, targetLufs };
}
