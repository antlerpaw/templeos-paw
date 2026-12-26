import { Rng } from './rng.mjs';
import { rms, resampleLinear } from './dsp.mjs';
export function addNoise(signal, snrDb, rng = new Rng(1), noiseSignal = null) {
  const signalPower = rms(signal) ** 2;
  if (signalPower === 0) {
    return Float64Array.from(signal);
  }
  const noise = new Float64Array(signal.length);
  if (noiseSignal !== null && noiseSignal.length > 0) {
    const offset = rng.int(0, noiseSignal.length);
    for (let i = 0; i < signal.length; i++) {
      noise[i] = noiseSignal[(offset + i) % noiseSignal.length];
    }
  } else {
    for (let i = 0; i < signal.length; i++) {
      noise[i] = rng.gaussian(0, 1);
    }
  }
  const noisePower = rms(noise) ** 2;
  if (noisePower === 0) {
    return Float64Array.from(signal);
  }
  const targetNoisePower = signalPower / 10 ** (snrDb / 10);
  const scale = Math.sqrt(targetNoisePower / noisePower);
  const out = new Float64Array(signal.length);
  for (let i = 0; i < signal.length; i++) {
    out[i] = signal[i] + noise[i] * scale;
  }
  return out;
}
export function pinkNoise(length, rng = new Rng(2)) {
  const out = new Float64Array(length);
  const state = new Float64Array(7);
  for (let i = 0; i < length; i++) {
    const white = rng.gaussian(0, 1);
    state[0] = 0.99886 * state[0] + white * 0.0555179;
    state[1] = 0.99332 * state[1] + white * 0.0750759;
    state[2] = 0.969 * state[2] + white * 0.153852;
    state[3] = 0.8665 * state[3] + white * 0.3104856;
    state[4] = 0.55 * state[4] + white * 0.5329522;
    state[5] = -0.7616 * state[5] - white * 0.016898;
    const pink = state[0] + state[1] + state[2] + state[3] + state[4] + state[5] + state[6] + white * 0.5362;
    state[6] = white * 0.115926;
    out[i] = pink * 0.11;
  }
  return out;
}
export function babbleNoise(length, rng = new Rng(3), voices = 6) {
  const out = new Float64Array(length);
  for (let voice = 0; voice < voices; voice++) {
    const fundamental = rng.range(90, 260);
    const phase = rng.range(0, 2 * Math.PI);
    const amplitude = rng.range(0.3, 1);
    let envelopePhase = rng.range(0, 2 * Math.PI);
    const envelopeRate = rng.range(2, 6);
    for (let i = 0; i < length; i++) {
      const time = i / 16000;
      envelopePhase += (2 * Math.PI * envelopeRate) / 16000;
      const envelope = 0.5 + 0.5 * Math.sin(envelopePhase);
      let sample = 0;
      for (let harmonic = 1; harmonic <= 5; harmonic++) {
        sample += Math.sin(2 * Math.PI * fundamental * harmonic * time + phase * harmonic) / harmonic;
      }
      out[i] += amplitude * envelope * sample;
    }
  }
  const level = rms(out);
  if (level > 0) {
    for (let i = 0; i < length; i++) {
      out[i] /= level;
    }
  }
  return out;
}
export function speedPerturb(signal, factor) {
  if (factor <= 0) {
    throw new RangeError('speed factor must be positive');
  }
  const virtualRate = 16000;
  return resampleLinear(signal, virtualRate, virtualRate / factor);
}
export function pitchShift(signal, semitones, sampleRate = 16000) {
  const factor = 2 ** (semitones / 12);
  const stretched = speedPerturb(signal, factor);
  const out = new Float64Array(signal.length);
  const grainSize = Math.round(sampleRate * 0.03);
  const hop = Math.round(grainSize / 2);
  const window = new Float64Array(grainSize);
  for (let i = 0; i < grainSize; i++) {
    window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (grainSize - 1));
  }
  const weights = new Float64Array(signal.length);
  let readPosition = 0;
  for (let writePosition = 0; writePosition + grainSize <= signal.length; writePosition += hop) {
    const sourceStart = Math.floor(readPosition);
    for (let i = 0; i < grainSize; i++) {
      const sourceIndex = sourceStart + i;
      if (sourceIndex >= stretched.length) {
        break;
      }
      out[writePosition + i] += stretched[sourceIndex] * window[i];
      weights[writePosition + i] += window[i];
    }
    readPosition += hop * factor;
    if (readPosition + grainSize >= stretched.length) {
      readPosition = 0;
    }
  }
  for (let i = 0; i < signal.length; i++) {
    if (weights[i] > 1e-6) {
      out[i] /= weights[i];
    }
  }
  return out;
}
export function gainPerturb(signal, gainDb) {
  const factor = 10 ** (gainDb / 20);
  const out = new Float64Array(signal.length);
  for (let i = 0; i < signal.length; i++) {
    out[i] = Math.max(-1, Math.min(1, signal[i] * factor));
  }
  return out;
}
export function timeShift(signal, shiftSamples, rng = new Rng(4)) {
  const out = new Float64Array(signal.length);
  const shift = shiftSamples === null ? rng.int(-1600, 1600) : shiftSamples;
  for (let i = 0; i < signal.length; i++) {
    const source = i - shift;
    out[i] = source >= 0 && source < signal.length ? signal[source] : 0;
  }
  return out;
}
export function randomCrop(signal, length, rng = new Rng(5)) {
  if (length >= signal.length) {
    return Float64Array.from(signal);
  }
  const start = rng.int(0, signal.length - length + 1);
  return Float64Array.from(signal.slice(start, start + length));
}
export function reverb(signal, sampleRate = 16000, options = {}) {
  const decayTime = options.decayTime ?? 0.35;
  const wet = options.wet ?? 0.25;
  const rng = options.rng ?? new Rng(6);
  const impulseLength = Math.min(signal.length, Math.round(decayTime * sampleRate));
  const impulse = new Float64Array(impulseLength);
  for (let i = 0; i < impulseLength; i++) {
    const decay = Math.exp((-6.91 * i) / Math.max(impulseLength, 1));
    impulse[i] = rng.gaussian(0, 1) * decay;
  }
  const earlyReflections = options.earlyReflections ?? [0.011, 0.019, 0.037, 0.053];
  for (const delaySec of earlyReflections) {
    const index = Math.round(delaySec * sampleRate);
    if (index < impulseLength) {
      impulse[index] += 0.6 * Math.exp(-delaySec * 8);
    }
  }
  const out = new Float64Array(signal.length);
  for (let i = 0; i < signal.length; i++) {
    out[i] = (1 - wet) * signal[i];
  }
  for (let i = 0; i < signal.length; i++) {
    const limit = Math.min(impulseLength, signal.length - i);
    const contribution = wet * signal[i];
    for (let j = 0; j < limit; j++) {
      out[i + j] += contribution * impulse[j] * 0.05;
    }
  }
  let peak = 0;
  for (const value of out) {
    peak = Math.max(peak, Math.abs(value));
  }
  if (peak > 1) {
    for (let i = 0; i < out.length; i++) {
      out[i] /= peak;
    }
  }
  return out;
}
export function bandPassPerturb(signal, sampleRate = 16000, lowCutoff = 300, highCutoff = 3400) {
  const highPassAlpha = 1 / (1 + (2 * Math.PI * lowCutoff) / sampleRate);
  const lowPassAlpha = (2 * Math.PI * highCutoff) / sampleRate
    / (1 + (2 * Math.PI * highCutoff) / sampleRate);
  const out = new Float64Array(signal.length);
  let previousInput = 0;
  let previousHighPass = 0;
  let previousLowPass = 0;
  for (let i = 0; i < signal.length; i++) {
    const highPassed = highPassAlpha * (previousHighPass + signal[i] - previousInput);
    previousInput = signal[i];
    previousHighPass = highPassed;
    const lowPassed = previousLowPass + lowPassAlpha * (highPassed - previousLowPass);
    previousLowPass = lowPassed;
    out[i] = lowPassed;
  }
  return out;
}
export function specAugment(features, options = {}) {
  const rng = options.rng ?? new Rng(7);
  const freqMasks = options.freqMasks ?? 2;
  const timeMasks = options.timeMasks ?? 2;
  const maxFreqWidth = options.maxFreqWidth ?? 8;
  const maxTimeWidth = options.maxTimeWidth ?? 20;
  const maskValue = options.maskValue ?? null;
  const out = features.map((row) => Float64Array.from(row));
  if (out.length === 0) {
    return out;
  }
  const dim = out[0].length;
  let mean = 0;
  let count = 0;
  for (const row of out) {
    for (const value of row) {
      mean += value;
      count++;
    }
  }
  mean /= Math.max(count, 1);
  const fill = maskValue === null ? mean : maskValue;
  for (let mask = 0; mask < freqMasks; mask++) {
    const width = rng.int(0, Math.min(maxFreqWidth, dim) + 1);
    if (width === 0) {
      continue;
    }
    const start = rng.int(0, dim - width + 1);
    for (const row of out) {
      for (let d = start; d < start + width; d++) {
        row[d] = fill;
      }
    }
  }
  for (let mask = 0; mask < timeMasks; mask++) {
    const width = rng.int(0, Math.min(maxTimeWidth, out.length) + 1);
    if (width === 0) {
      continue;
    }
    const start = rng.int(0, out.length - width + 1);
    for (let t = start; t < start + width; t++) {
      out[t].fill(fill);
    }
  }
  return out;
}
export function timeWarp(features, options = {}) {
  const rng = options.rng ?? new Rng(8);
  const warpFactor = options.warpFactor ?? rng.range(0.85, 1.18);
  if (features.length === 0) {
    return [];
  }
  const outLength = Math.max(1, Math.round(features.length / warpFactor));
  const dim = features[0].length;
  const out = [];
  for (let t = 0; t < outLength; t++) {
    const position = t * warpFactor;
    const index = Math.floor(position);
    const fraction = position - index;
    const current = features[Math.min(index, features.length - 1)];
    const next = features[Math.min(index + 1, features.length - 1)];
    const row = new Float64Array(dim);
    for (let d = 0; d < dim; d++) {
      row[d] = current[d] * (1 - fraction) + next[d] * fraction;
    }
    out.push(row);
  }
  return out;
}
export function featureNoise(features, std = 0.1, rng = new Rng(9)) {
  return features.map((row) => {
    const out = new Float64Array(row.length);
    for (let d = 0; d < row.length; d++) {
      out[d] = row[d] + rng.gaussian(0, std);
    }
    return out;
  });
}
export function mixupFeatures(featuresA, featuresB, alpha = 0.2, rng = new Rng(10)) {
  const lambda = betaSample(alpha, alpha, rng);
  const length = Math.min(featuresA.length, featuresB.length);
  const out = [];
  for (let t = 0; t < length; t++) {
    const row = new Float64Array(featuresA[t].length);
    for (let d = 0; d < row.length; d++) {
      row[d] = lambda * featuresA[t][d] + (1 - lambda) * featuresB[t][d];
    }
    out.push(row);
  }
  return { features: out, lambda };
}
export function betaSample(alpha, beta, rng) {
  const x = gammaSample(alpha, rng);
  const y = gammaSample(beta, rng);
  return x / (x + y);
}
export function gammaSample(shape, rng) {
  if (shape < 1) {
    const boosted = gammaSample(shape + 1, rng);
    return boosted * rng.float() ** (1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  while (true) {
    let x = rng.gaussian(0, 1);
    let v = 1 + c * x;
    if (v <= 0) {
      continue;
    }
    v = v * v * v;
    const u = rng.float();
    if (u < 1 - 0.0331 * x * x * x * x) {
      return d * v;
    }
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) {
      return d * v;
    }
  }
}
export class AugmentPipeline {
  constructor(options = {}) {
    this.rng = options.rng ?? new Rng(options.seed ?? 42);
    this.noiseProbability = options.noiseProbability ?? 0.5;
    this.speedProbability = options.speedProbability ?? 0.5;
    this.gainProbability = options.gainProbability ?? 0.5;
    this.reverbProbability = options.reverbProbability ?? 0.2;
    this.specAugmentProbability = options.specAugmentProbability ?? 0.5;
    this.snrRange = options.snrRange ?? [5, 25];
    this.speedFactors = options.speedFactors ?? [0.9, 1.0, 1.1];
  }
  augmentWaveform(signal, sampleRate = 16000) {
    let out = Float64Array.from(signal);
    const applied = [];
    if (this.rng.bernoulli(this.speedProbability)) {
      const factor = this.rng.choice(this.speedFactors);
      if (factor !== 1) {
        out = speedPerturb(out, factor);
        applied.push(`speed:${factor}`);
      }
    }
    if (this.rng.bernoulli(this.gainProbability)) {
      const gainDb = this.rng.range(-6, 6);
      out = gainPerturb(out, gainDb);
      applied.push(`gain:${gainDb.toFixed(1)}dB`);
    }
    if (this.rng.bernoulli(this.noiseProbability)) {
      const snr = this.rng.range(this.snrRange[0], this.snrRange[1]);
      const noiseType = this.rng.choice(['white', 'pink', 'babble']);
      let noise = null;
      if (noiseType === 'pink') {
        noise = pinkNoise(out.length, this.rng);
      } else if (noiseType === 'babble') {
        noise = babbleNoise(out.length, this.rng);
      }
      out = addNoise(out, snr, this.rng, noise);
      applied.push(`noise:${noiseType}@${snr.toFixed(1)}dB`);
    }
    if (this.rng.bernoulli(this.reverbProbability)) {
      out = reverb(out, sampleRate, { rng: this.rng });
      applied.push('reverb');
    }
    return { signal: out, applied };
  }
  augmentFeatures(features) {
    let out = features.map((row) => Float64Array.from(row));
    const applied = [];
    if (this.rng.bernoulli(this.specAugmentProbability)) {
      out = specAugment(out, { rng: this.rng });
      applied.push('specaugment');
    }
    if (this.rng.bernoulli(0.3)) {
      out = featureNoise(out, 0.05, this.rng);
      applied.push('feature-noise');
    }
    return { features: out, applied };
  }
}
