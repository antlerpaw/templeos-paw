import { RNG, clamp } from "./rng.mjs";
import {
  griffinLim, hannWindow, inverseLogMel, melFilterbank, melToLinearMagnitude,
  overlapAdd, peakAmplitude,
} from "./dsp.mjs";
import { normalizePeak } from "./audio.mjs";
import {
  Adam, Tensor, clipGradNorm, deserializeParams, gelu, linear, mseLoss,
  serializeParams, tanh,
} from "./tensor.mjs";
export class GriffinLimVocoder {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate ?? 8000;
    this.fftSize = options.fftSize ?? 256;
    this.hop = options.hop ?? 64;
    this.nMels = options.nMels ?? 24;
    this.iterations = options.iterations ?? 24;
    this.filterbank = melFilterbank({
      sampleRate: this.sampleRate,
      fftSize: this.fftSize,
      nMels: this.nMels,
      fMin: options.fMin ?? 40,
      fMax: options.fMax ?? this.sampleRate / 2,
    });
    this.inverse = null;
  }
  melToMagnitude(logMelFrames) {
    const mel = inverseLogMel(logMelFrames);
    return melToLinearMagnitude(mel, this.filterbank, { inverse: this.inverse ?? undefined });
  }
  synthesize(logMelFrames, options = {}) {
    const magnitude = this.melToMagnitude(logMelFrames);
    const length = options.length ?? logMelFrames.length * this.hop;
    const result = griffinLim(magnitude, {
      fftSize: this.fftSize,
      hop: this.hop,
      iterations: options.iterations ?? this.iterations,
      length,
      seed: options.seed ?? 17,
      momentum: options.momentum ?? 0.99,
    });
    return normalizePeak(result.signal, options.peak ?? 0.92);
  }
  synthesizeWithDiagnostics(logMelFrames, options = {}) {
    const magnitude = this.melToMagnitude(logMelFrames);
    const length = options.length ?? logMelFrames.length * this.hop;
    const result = griffinLim(magnitude, {
      fftSize: this.fftSize,
      hop: this.hop,
      iterations: options.iterations ?? this.iterations,
      length,
      seed: options.seed ?? 17,
    });
    return { waveform: normalizePeak(result.signal, 0.92), magnitude, errors: result.errors };
  }
}
export function estimateF0FromMelFrame(logMelFrame, sampleRate, nMels, options = {}) {
  const fMin = options.fMin ?? 40;
  const fMax = options.fMax ?? sampleRate / 2;
  let best = 0;
  for (let i = 1; i < logMelFrame.length; i++) {
    if (logMelFrame[i] > logMelFrame[best]) best = i;
  }
  const melMin = 2595 * Math.log10(1 + fMin / 700);
  const melMax = 2595 * Math.log10(1 + fMax / 700);
  const mel = melMin + ((melMax - melMin) * (best + 1)) / (nMels + 1);
  const frequency = 700 * (10 ** (mel / 2595) - 1);
  const energy = logMelFrame.reduce((sum, value) => sum + Math.exp(clamp(value, -20, 5)), 0);
  return { frequency: clamp(frequency, 50, 1200), bin: best, energy };
}
export function smoothPitchContour(frequencies, factor = 0.35) {
  const out = [];
  let previous = frequencies[0] ?? 220;
  for (const frequency of frequencies) {
    previous = previous * (1 - factor) + frequency * factor;
    out.push(previous);
  }
  return out;
}
export class HarmonicVocoder {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate ?? 8000;
    this.hop = options.hop ?? 64;
    this.frameLength = options.frameLength ?? 256;
    this.nMels = options.nMels ?? 24;
    this.harmonics = options.harmonics ?? 12;
    this.noiseMix = options.noiseMix ?? 0.08;
    this.rng = options.rng ?? new RNG(options.seed ?? 23);
  }
  spectralEnvelope(logMelFrame) {
    const mel = logMelFrame.map((value) => Math.exp(clamp(value, -20, 8)));
    const max = Math.max(...mel, 1e-9);
    return mel.map((value) => Math.sqrt(value / max));
  }
  harmonicAmplitude(envelope, harmonic, f0) {
    const frequency = harmonic * f0;
    if (frequency >= this.sampleRate / 2) return 0;
    const fMin = 40;
    const fMax = this.sampleRate / 2;
    const melMin = 2595 * Math.log10(1 + fMin / 700);
    const melMax = 2595 * Math.log10(1 + fMax / 700);
    const mel = 2595 * Math.log10(1 + frequency / 700);
    const position = ((mel - melMin) / (melMax - melMin)) * (this.nMels + 1) - 1;
    const index = clamp(Math.round(position), 0, envelope.length - 1);
    return envelope[index] / Math.sqrt(harmonic);
  }
  synthesizeFrame(logMelFrame, f0, phaseState) {
    const frame = new Float64Array(this.frameLength);
    const envelope = this.spectralEnvelope(logMelFrame);
    const energy = clamp(Math.exp(clamp(Math.max(...logMelFrame), -12, 4)) * 0.02, 0.02, 0.8);
    for (let i = 0; i < this.frameLength; i++) {
      let value = 0;
      for (let harmonic = 1; harmonic <= this.harmonics; harmonic++) {
        const amplitude = this.harmonicAmplitude(envelope, harmonic, f0);
        value += amplitude * Math.sin(phaseState.phase * harmonic + harmonic * 0.11);
      }
      value += this.noiseMix * this.rng.gaussian(0, 0.25);
      frame[i] = value * energy;
      phaseState.phase += (2 * Math.PI * f0) / this.sampleRate;
      if (phaseState.phase > 2 * Math.PI * 1024) phaseState.phase %= 2 * Math.PI;
    }
    return frame;
  }
  synthesize(logMelFrames, options = {}) {
    const estimates = logMelFrames.map((frame) => estimateF0FromMelFrame(frame, this.sampleRate, this.nMels));
    const rawPitch = options.f0Contour ?? estimates.map((estimate) => estimate.frequency);
    const pitch = smoothPitchContour(rawPitch, options.pitchSmoothing ?? 0.45);
    const phaseState = { phase: 0 };
    const frames = logMelFrames.map((frame, index) => this.synthesizeFrame(frame, pitch[index], phaseState));
    const window = hannWindow(this.frameLength);
    const length = options.length ?? logMelFrames.length * this.hop;
    const waveform = overlapAdd(frames, this.hop, window, length + this.frameLength);
    return normalizePeak(waveform.slice(0, length), options.peak ?? 0.9);
  }
}
export class NeuralVocoderLite {
  constructor(options = {}) {
    this.melDim = options.melDim ?? 24;
    this.hiddenDim = options.hiddenDim ?? 64;
    this.hop = options.hop ?? 64;
    this.sampleRate = options.sampleRate ?? 8000;
    this.rng = options.rng ?? new RNG(options.seed ?? 29);
    this.inputWeight = Tensor.xavier(this.melDim * 3, this.hiddenDim, this.rng);
    this.inputBias = Tensor.zeros(1, this.hiddenDim);
    this.hiddenWeight = Tensor.he(this.hiddenDim, this.hiddenDim, this.rng);
    this.hiddenBias = Tensor.zeros(1, this.hiddenDim);
    this.outputWeight = Tensor.xavier(this.hiddenDim, this.hop, this.rng);
    this.outputBias = Tensor.zeros(1, this.hop);
    this.optimizer = new Adam(this.parameters(), { lr: options.lr ?? 0.004 });
    this.trainingSteps = 0;
    this.lossHistory = [];
  }
  parameters() {
    return [
      this.inputWeight, this.inputBias, this.hiddenWeight,
      this.hiddenBias, this.outputWeight, this.outputBias,
    ];
  }
  contextFrames(logMelFrames) {
    return logMelFrames.map((frame, index) => {
      const previous = logMelFrames[Math.max(0, index - 1)];
      const next = logMelFrames[Math.min(logMelFrames.length - 1, index + 1)];
      return [...previous, ...frame, ...next];
    });
  }
  forward(logMelFrames) {
    const context = Tensor.from2D(this.contextFrames(logMelFrames));
    const hidden1 = gelu(linear(context, this.inputWeight, this.inputBias));
    const hidden2 = gelu(linear(hidden1, this.hiddenWeight, this.hiddenBias));
    return tanh(linear(hidden2, this.outputWeight, this.outputBias));
  }
  waveformFrames(waveform, frameCount) {
    const frames = [];
    for (let index = 0; index < frameCount; index++) {
      const frame = [];
      for (let i = 0; i < this.hop; i++) frame.push(waveform[index * this.hop + i] ?? 0);
      frames.push(frame);
    }
    return frames;
  }
  trainStep(logMelFrames, waveform) {
    const prediction = this.forward(logMelFrames);
    const targetFrames = this.waveformFrames(waveform, logMelFrames.length);
    const target = new Float64Array(prediction.data.length);
    targetFrames.forEach((frame, row) => frame.forEach((value, col) => { target[row * this.hop + col] = value; }));
    const loss = mseLoss(prediction, target);
    this.optimizer.zeroGrad();
    loss.backward();
    clipGradNorm(this.parameters(), 5);
    this.optimizer.step();
    this.trainingSteps++;
    const record = { step: this.trainingSteps, loss: loss.item() };
    this.lossHistory.push(record);
    return record;
  }
  train(pairs, options = {}) {
    const epochs = options.epochs ?? 8;
    const history = [];
    for (let epoch = 0; epoch < epochs; epoch++) {
      const order = this.rng.shuffle(pairs);
      let total = 0;
      for (const pair of order) {
        const frames = pair.logMel ?? pair.frames;
        total += this.trainStep(frames, pair.waveform).loss;
      }
      history.push({ epoch, loss: order.length ? total / order.length : 0 });
    }
    return history;
  }
  synthesize(logMelFrames, options = {}) {
    const predicted = this.forward(logMelFrames).to2D().map((frame) => Float64Array.from(frame));
    const length = options.length ?? logMelFrames.length * this.hop;
    const joined = overlapAdd(predicted, this.hop, null, length);
    return normalizePeak(joined.slice(0, length), options.peak ?? 0.92);
  }
  serialize() {
    return {
      kind: "neural-vocoder-lite",
      melDim: this.melDim,
      hiddenDim: this.hiddenDim,
      hop: this.hop,
      sampleRate: this.sampleRate,
      trainingSteps: this.trainingSteps,
      params: serializeParams(this.parameters()),
    };
  }
  static deserialize(data) {
    const vocoder = new NeuralVocoderLite(data);
    const params = deserializeParams(data.params);
    vocoder.parameters().forEach((target, index) => target.data.set(params[index].data));
    vocoder.trainingSteps = data.trainingSteps ?? 0;
    vocoder.optimizer = new Adam(vocoder.parameters(), { lr: 0.004 });
    return vocoder;
  }
}
export class VocoderBank {
  constructor(options = {}) {
    this.griffinLim = new GriffinLimVocoder(options);
    this.harmonic = new HarmonicVocoder(options);
    this.neural = new NeuralVocoderLite(options);
    this.sampleRate = options.sampleRate ?? 8000;
  }
  synthesize(logMelFrames, kind = "griffin-lim", options = {}) {
    if (kind === "harmonic") return this.harmonic.synthesize(logMelFrames, options);
    if (kind === "neural") return this.neural.synthesize(logMelFrames, options);
    if (kind === "blend") {
      const a = this.griffinLim.synthesize(logMelFrames, options);
      const b = this.harmonic.synthesize(logMelFrames, options);
      const length = Math.min(a.length, b.length);
      const out = new Float64Array(length);
      for (let i = 0; i < length; i++) out[i] = 0.65 * a[i] + 0.35 * b[i];
      return normalizePeak(out, 0.92);
    }
    return this.griffinLim.synthesize(logMelFrames, options);
  }
  peakOf(waveform) {
    return peakAmplitude(waveform);
  }
}
export function crossfadeWaveforms(a, b, fadeSamples) {
  const length = a.length + b.length - fadeSamples;
  const out = new Float64Array(length);
  out.set(a.slice(0, a.length - fadeSamples));
  for (let i = 0; i < fadeSamples; i++) {
    const alpha = i / Math.max(1, fadeSamples);
    out[a.length - fadeSamples + i] = a[a.length - fadeSamples + i] * (1 - alpha) + b[i] * alpha;
  }
  out.set(b.slice(fadeSamples), a.length);
  return out;
}
export function applyGainEnvelope(waveform, gains, hop) {
  const out = Float64Array.from(waveform);
  gains.forEach((gain, frameIndex) => {
    for (let i = 0; i < hop; i++) {
      const position = frameIndex * hop + i;
      if (position < out.length) out[position] *= gain;
    }
  });
  return out;
}
