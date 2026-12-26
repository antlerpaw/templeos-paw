import { frameEnergy, frameSignal, zeroCrossingRate, spectralFlatness, powerSpectrum, applyWindow, hammingWindow } from './dsp.mjs';
export function frameLogEnergy(frame) {
  return Math.log(Math.max(frameEnergy(frame) / Math.max(frame.length, 1), 1e-12));
}
export function frameFeatures(signal, sampleRate = 16000, frameMs = 25, shiftMs = 10) {
  const frameLength = Math.round((frameMs * sampleRate) / 1000);
  const frameShift = Math.round((shiftMs * sampleRate) / 1000);
  const frames = frameSignal(signal, frameLength, frameShift, true);
  const window = hammingWindow(frameLength);
  return frames.map((frame, index) => {
    const power = powerSpectrum(applyWindow(frame, window));
    return {
      index,
      startSec: (index * frameShift) / sampleRate,
      endSec: (index * frameShift + frameLength) / sampleRate,
      logEnergy: frameLogEnergy(frame),
      zcr: zeroCrossingRate(frame),
      flatness: spectralFlatness(power),
      frame,
    };
  });
}
export class EnergyVad {
  constructor(options = {}) {
    this.thresholdDb = options.thresholdDb ?? 12;
    this.hangoverFrames = options.hangoverFrames ?? 8;
    this.minSpeechFrames = options.minSpeechFrames ?? 5;
    this.minSilenceFrames = options.minSilenceFrames ?? 10;
    this.adaptationRate = options.adaptationRate ?? 0.05;
    this.noiseFloor = options.initialNoiseFloor ?? -60;
    this.zcrMax = options.zcrMax ?? 0.45;
  }
  estimateNoiseFloor(features) {
    if (features.length === 0) {
      return this.noiseFloor;
    }
    const energies = features.map((item) => item.logEnergy).sort((a, b) => a - b);
    const percentileIndex = Math.floor(0.1 * (energies.length - 1));
    return energies[percentileIndex];
  }
  classify(features) {
    const noiseFloor = this.estimateNoiseFloor(features);
    const threshold = noiseFloor + this.thresholdDb / (10 / Math.log(10));
    const raw = features.map((item) => item.logEnergy > threshold && item.zcr < this.zcrMax);
    return this.applyHangover(raw);
  }
  applyHangover(raw) {
    const out = Array.from(raw);
    let hangover = 0;
    for (let i = 0; i < raw.length; i++) {
      if (raw[i]) {
        hangover = this.hangoverFrames;
        out[i] = true;
      } else if (hangover > 0) {
        out[i] = true;
        hangover--;
      }
    }
    return out;
  }
  segments(signal, sampleRate = 16000) {
    const features = frameFeatures(signal, sampleRate);
    const labels = this.classify(features);
    return labelsToSegments(labels, features, this.minSpeechFrames, this.minSilenceFrames);
  }
  processStream(chunks, sampleRate = 16000) {
    const results = [];
    let noise = this.noiseFloor;
    let hangover = 0;
    for (const chunk of chunks) {
      const features = frameFeatures(chunk, sampleRate);
      for (const item of features) {
        const threshold = noise + this.thresholdDb / (10 / Math.log(10));
        let speech = item.logEnergy > threshold && item.zcr < this.zcrMax;
        if (speech) {
          hangover = this.hangoverFrames;
        } else if (hangover > 0) {
          speech = true;
          hangover--;
        }
        if (!speech) {
          noise += this.adaptationRate * (item.logEnergy - noise);
        }
        results.push({ ...item, speech, noiseFloor: noise });
      }
    }
    this.noiseFloor = noise;
    return results;
  }
}
export function labelsToSegments(labels, features, minSpeech = 1, minSilence = 1) {
  const segments = [];
  let start = null;
  for (let i = 0; i <= labels.length; i++) {
    const speech = i < labels.length ? labels[i] : false;
    if (speech && start === null) {
      start = i;
    }
    if (!speech && start !== null) {
      if (i - start >= minSpeech) {
        segments.push({
          startFrame: start,
          endFrame: i,
          startSec: features[start]?.startSec ?? start * 0.01,
          endSec: features[i - 1]?.endSec ?? i * 0.01,
        });
      }
      start = null;
    }
  }
  if (segments.length < 2 || minSilence <= 0) {
    return segments;
  }
  const merged = [segments[0]];
  for (let i = 1; i < segments.length; i++) {
    const previous = merged[merged.length - 1];
    const gap = segments[i].startFrame - previous.endFrame;
    if (gap <= minSilence) {
      previous.endFrame = segments[i].endFrame;
      previous.endSec = segments[i].endSec;
    } else {
      merged.push(segments[i]);
    }
  }
  return merged;
}
export class GaussianVad {
  constructor(options = {}) {
    this.speechMean = options.speechMean ?? -20;
    this.speechVar = options.speechVar ?? 25;
    this.noiseMean = options.noiseMean ?? -50;
    this.noiseVar = options.noiseVar ?? 9;
    this.speechPrior = options.speechPrior ?? 0.5;
    this.transitionStay = options.transitionStay ?? 0.92;
  }
  logLikelihood(value, mean, variance) {
    const diff = value - mean;
    return -0.5 * (Math.log(2 * Math.PI * variance) + (diff * diff) / variance);
  }
  posterior(logEnergy) {
    const speech = Math.log(this.speechPrior) + this.logLikelihood(logEnergy, this.speechMean, this.speechVar);
    const noise = Math.log(1 - this.speechPrior) + this.logLikelihood(logEnergy, this.noiseMean, this.noiseVar);
    const max = Math.max(speech, noise);
    const speechExp = Math.exp(speech - max);
    const noiseExp = Math.exp(noise - max);
    return speechExp / (speechExp + noiseExp);
  }
  fit(logEnergies, iterations = 30) {
    if (logEnergies.length === 0) {
      throw new RangeError('fit requires energies');
    }
    const sorted = Array.from(logEnergies).sort((a, b) => a - b);
    this.noiseMean = sorted[Math.floor(0.2 * (sorted.length - 1))];
    this.speechMean = sorted[Math.floor(0.8 * (sorted.length - 1))];
    for (let iteration = 0; iteration < iterations; iteration++) {
      let speechWeight = 0;
      let noiseWeight = 0;
      let speechSum = 0;
      let noiseSum = 0;
      const responsibilities = [];
      for (const value of logEnergies) {
        const gamma = this.posterior(value);
        responsibilities.push(gamma);
        speechWeight += gamma;
        noiseWeight += 1 - gamma;
        speechSum += gamma * value;
        noiseSum += (1 - gamma) * value;
      }
      if (speechWeight < 1e-9 || noiseWeight < 1e-9) {
        break;
      }
      this.speechMean = speechSum / speechWeight;
      this.noiseMean = noiseSum / noiseWeight;
      let speechVar = 0;
      let noiseVar = 0;
      for (let i = 0; i < logEnergies.length; i++) {
        const gamma = responsibilities[i];
        const speechDiff = logEnergies[i] - this.speechMean;
        const noiseDiff = logEnergies[i] - this.noiseMean;
        speechVar += gamma * speechDiff * speechDiff;
        noiseVar += (1 - gamma) * noiseDiff * noiseDiff;
      }
      this.speechVar = Math.max(speechVar / speechWeight, 1e-3);
      this.noiseVar = Math.max(noiseVar / noiseWeight, 1e-3);
      this.speechPrior = speechWeight / logEnergies.length;
    }
    if (this.speechMean < this.noiseMean) {
      const mean = this.speechMean;
      const variance = this.speechVar;
      this.speechMean = this.noiseMean;
      this.speechVar = this.noiseVar;
      this.noiseMean = mean;
      this.noiseVar = variance;
      this.speechPrior = 1 - this.speechPrior;
    }
    return this;
  }
  smoothLabels(logEnergies) {
    const n = logEnergies.length;
    if (n === 0) {
      return [];
    }
    const logStay = Math.log(this.transitionStay);
    const logSwitch = Math.log(1 - this.transitionStay);
    const scores = [new Float64Array(n), new Float64Array(n)];
    const back = [new Int32Array(n), new Int32Array(n)];
    scores[0][0] = Math.log(1 - this.speechPrior) + this.logLikelihood(logEnergies[0], this.noiseMean, this.noiseVar);
    scores[1][0] = Math.log(this.speechPrior) + this.logLikelihood(logEnergies[0], this.speechMean, this.speechVar);
    for (let t = 1; t < n; t++) {
      const emissions = [
        this.logLikelihood(logEnergies[t], this.noiseMean, this.noiseVar),
        this.logLikelihood(logEnergies[t], this.speechMean, this.speechVar),
      ];
      for (let state = 0; state < 2; state++) {
        const stay = scores[state][t - 1] + logStay;
        const switched = scores[1 - state][t - 1] + logSwitch;
        if (stay >= switched) {
          scores[state][t] = stay + emissions[state];
          back[state][t] = state;
        } else {
          scores[state][t] = switched + emissions[state];
          back[state][t] = 1 - state;
        }
      }
    }
    const labels = new Array(n);
    let state = scores[1][n - 1] > scores[0][n - 1] ? 1 : 0;
    for (let t = n - 1; t >= 0; t--) {
      labels[t] = state === 1;
      state = back[state][t];
    }
    return labels;
  }
  segments(signal, sampleRate = 16000) {
    const features = frameFeatures(signal, sampleRate);
    const energies = features.map((item) => item.logEnergy);
    this.fit(energies);
    const labels = this.smoothLabels(energies);
    return labelsToSegments(labels, features, 3, 8);
  }
}
export function trimSilence(signal, sampleRate = 16000, padMs = 100) {
  const vad = new EnergyVad();
  const segments = vad.segments(signal, sampleRate);
  if (segments.length === 0) {
    return { signal: new Float64Array(0), startSec: 0, endSec: 0, segments };
  }
  const padSamples = Math.round((padMs * sampleRate) / 1000);
  const start = Math.max(0, Math.floor(segments[0].startSec * sampleRate) - padSamples);
  const end = Math.min(signal.length, Math.ceil(segments[segments.length - 1].endSec * sampleRate) + padSamples);
  return {
    signal: Float64Array.from(signal.slice(start, end)),
    startSec: start / sampleRate,
    endSec: end / sampleRate,
    segments,
  };
}
export function splitOnSilence(signal, sampleRate = 16000, options = {}) {
  const vad = options.gaussian ? new GaussianVad() : new EnergyVad(options);
  const segments = vad.segments(signal, sampleRate);
  return segments.map((segment) => {
    const start = Math.floor(segment.startSec * sampleRate);
    const end = Math.min(signal.length, Math.ceil(segment.endSec * sampleRate));
    return { ...segment, signal: Float64Array.from(signal.slice(start, end)) };
  });
}
export function speechRatio(labels) {
  if (labels.length === 0) {
    return 0;
  }
  let count = 0;
  for (const label of labels) {
    if (label) {
      count++;
    }
  }
  return count / labels.length;
}
export function snrEstimate(signal, sampleRate = 16000) {
  const features = frameFeatures(signal, sampleRate);
  if (features.length === 0) {
    return 0;
  }
  const vad = new GaussianVad();
  const energies = features.map((item) => item.logEnergy);
  vad.fit(energies);
  const diffDb = (vad.speechMean - vad.noiseMean) * (10 / Math.log(10));
  return diffDb;
}
