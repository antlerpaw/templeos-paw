import { OnePole, Rng, clamp, clamp01, convolveFft, fft, lerp, nextPowerOfTwo, peak, rms } from './dsp.mjs';
export const HALL_PRESETS = {
  chamber: { name: 'chamber', duration: 1.4, decay: 2.6, predelayMs: 12, damping: 0.55, earlyGain: 0.5, wet: 0.22, width: 0.8 },
  concertHall: { name: 'concertHall', duration: 2.8, decay: 3.4, predelayMs: 28, damping: 0.42, earlyGain: 0.38, wet: 0.3, width: 1 },
  cathedral: { name: 'cathedral', duration: 5.5, decay: 4.6, predelayMs: 45, damping: 0.34, earlyGain: 0.25, wet: 0.38, width: 1.1 },
  studio: { name: 'studio', duration: 0.8, decay: 2.0, predelayMs: 6, damping: 0.68, earlyGain: 0.62, wet: 0.15, width: 0.65 },
  plate: { name: 'plate', duration: 1.9, decay: 2.9, predelayMs: 4, damping: 0.28, earlyGain: 0.18, wet: 0.24, width: 0.9 },
};
export function earlyReflectionTaps(roomSize = 1, seed = 5) {
  const rng = new Rng(seed);
  const base = [0.011, 0.017, 0.023, 0.031, 0.043, 0.059, 0.077, 0.101];
  return base.map((time, i) => ({
    timeSeconds: time * roomSize * rng.range(0.92, 1.08),
    gain: Math.pow(0.72, i) * rng.range(0.75, 1),
    pan: rng.range(-0.8, 0.8),
  }));
}
export function generateImpulseResponse(options = {}) {
  const sampleRate = options.sampleRate || 48000;
  const duration = options.duration ?? 2.5;
  const decay = options.decay ?? 3.2;
  const predelayMs = options.predelayMs ?? 20;
  const damping = clamp01(options.damping ?? 0.45);
  const earlyGain = options.earlyGain ?? 0.4;
  const width = options.width ?? 1;
  const seed = options.seed ?? 2024;
  const length = Math.max(1, Math.round(duration * sampleRate));
  const predelay = Math.round((predelayMs / 1000) * sampleRate);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const rngL = new Rng(seed);
  const rngR = new Rng(seed + 7919);
  const lpL = new OnePole(sampleRate, 9000);
  const lpR = new OnePole(sampleRate, 9000);
  for (let i = predelay; i < length; i++) {
    const t = (i - predelay) / sampleRate;
    const envelope = Math.exp((-decay * t) / Math.max(0.1, duration)) * Math.pow(1 - t / duration, 0.35);
    const cutoff = lerp(9500, 900, Math.pow(t / duration, 0.7) * (0.35 + damping));
    lpL.setCutoff(cutoff);
    lpR.setCutoff(cutoff * 0.94);
    const noiseL = lpL.process(rngL.bipolar());
    const noiseR = lpR.process(rngR.bipolar());
    const common = 0.5 * (noiseL + noiseR);
    const side = 0.5 * (noiseL - noiseR) * width;
    const buildUp = Math.min(1, t / 0.045);
    left[i] = (common + side) * envelope * buildUp;
    right[i] = (common - side) * envelope * buildUp;
  }
  const taps = earlyReflectionTaps(options.roomSize ?? 1, seed + 13);
  for (const tap of taps) {
    const idx = predelay + Math.round(tap.timeSeconds * sampleRate);
    if (idx >= length) continue;
    const g = tap.gain * earlyGain;
    left[idx] += g * (1 - Math.max(0, tap.pan) * 0.6);
    right[idx] += g * (1 - Math.max(0, -tap.pan) * 0.6);
    if (idx + 1 < length) {
      left[idx + 1] += g * 0.35;
      right[idx + 1] += g * 0.3;
    }
  }
  const energy = Math.sqrt(rms(left) ** 2 + rms(right) ** 2);
  const target = options.normalizeTo ?? 0.32;
  if (energy > 0) {
    const scale = target / Math.max(energy, 1e-9) * 0.08;
    const capped = Math.min(scale, 4);
    for (let i = 0; i < length; i++) {
      left[i] *= capped;
      right[i] *= capped;
    }
  }
  return { left, right, sampleRate, duration, predelayMs };
}
export function measureRt60(ir, sampleRate) {
  const window = Math.max(64, Math.round(sampleRate * 0.02));
  const energies = [];
  for (let start = 0; start + window <= ir.length; start += window) {
    let sum = 0;
    for (let i = start; i < start + window; i++) sum += ir[i] * ir[i];
    energies.push(sum / window);
  }
  if (energies.length < 2) return 0;
  const maxEnergy = Math.max(...energies);
  if (maxEnergy <= 0) return 0;
  const target = maxEnergy * 1e-6;
  for (let i = 0; i < energies.length; i++) {
    if (energies[i] <= target) return (i * window) / sampleRate;
  }
  const firstDb = 10 * Math.log10(Math.max(1e-12, energies[0] / maxEnergy));
  const lastDb = 10 * Math.log10(Math.max(1e-12, energies[energies.length - 1] / maxEnergy));
  const slope = (lastDb - firstDb) / Math.max(0.01, ir.length / sampleRate);
  if (slope >= -0.1) return ir.length / sampleRate;
  return Math.min(ir.length / sampleRate * 2, -60 / slope);
}
export class FftConvolver {
  constructor(impulse, blockSize = 1024) {
    this.blockSize = blockSize;
    this.impulse = Float32Array.from(impulse);
    this.fftSize = nextPowerOfTwo(blockSize + this.impulse.length - 1);
    this.irReal = new Float64Array(this.fftSize);
    this.irImag = new Float64Array(this.fftSize);
    for (let i = 0; i < this.impulse.length; i++) this.irReal[i] = this.impulse[i];
    fft(this.irReal, this.irImag, false);
    this.overlap = new Float32Array(Math.max(0, this.impulse.length - 1));
    this.inputBuffer = [];
  }
  processBlock(input) {
    const out = new Float32Array(input.length);
    let written = 0;
    let offset = 0;
    while (offset < input.length) {
      const chunkLength = Math.min(this.blockSize, input.length - offset);
      const chunk = input.subarray(offset, offset + chunkLength);
      const rendered = this.processChunk(chunk);
      const take = Math.min(chunkLength, rendered.length);
      for (let i = 0; i < take; i++) out[written++] = rendered[i];
      offset += chunkLength;
    }
    return out;
  }
  processChunk(chunk) {
    const real = new Float64Array(this.fftSize);
    const imag = new Float64Array(this.fftSize);
    for (let i = 0; i < chunk.length; i++) real[i] = chunk[i];
    fft(real, imag, false);
    for (let i = 0; i < this.fftSize; i++) {
      const r = real[i] * this.irReal[i] - imag[i] * this.irImag[i];
      const im = real[i] * this.irImag[i] + imag[i] * this.irReal[i];
      real[i] = r;
      imag[i] = im;
    }
    fft(real, imag, true);
    const totalLength = chunk.length + this.impulse.length - 1;
    const out = new Float32Array(totalLength);
    for (let i = 0; i < totalLength; i++) out[i] = real[i];
    for (let i = 0; i < this.overlap.length && i < totalLength; i++) out[i] += this.overlap[i];
    const nextOverlap = new Float32Array(Math.max(0, this.impulse.length - 1));
    for (let i = 0; i < nextOverlap.length; i++) {
      const idx = chunk.length + i;
      if (idx < totalLength) nextOverlap[i] = out[idx];
    }
    this.overlap = nextOverlap;
    return out.subarray(0, chunk.length);
  }
  flush() {
    const tail = Float32Array.from(this.overlap);
    this.overlap = new Float32Array(Math.max(0, this.impulse.length - 1));
    return tail;
  }
  reset() {
    this.overlap.fill(0);
  }
}
export function convolveStereo(left, right, ir) {
  const wetLeft = convolveFft(left, ir.left);
  const wetRight = convolveFft(right, ir.right);
  return { left: wetLeft, right: wetRight };
}
export class HallReverb {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    const preset = HALL_PRESETS[options.preset] || {};
    this.options = { ...preset, ...options, sampleRate };
    this.wet = this.options.wet ?? 0.28;
    this.dry = this.options.dry ?? 1;
    this.ir = generateImpulseResponse(this.options);
    this.convolverL = new FftConvolver(this.ir.left, options.blockSize || 2048);
    this.convolverR = new FftConvolver(this.ir.right, options.blockSize || 2048);
  }
  setWet(wet) {
    this.wet = clamp01(wet);
    return this;
  }
  setPreset(name) {
    const preset = HALL_PRESETS[name];
    if (!preset) throw new Error(`unknown hall preset ${name}`);
    this.options = { ...preset, sampleRate: this.sampleRate };
    this.wet = preset.wet;
    this.ir = generateImpulseResponse(this.options);
    this.convolverL = new FftConvolver(this.ir.left, 2048);
    this.convolverR = new FftConvolver(this.ir.right, 2048);
    return this;
  }
  process(left, right) {
    const wetL = this.convolverL.processBlock(left);
    const wetR = this.convolverR.processBlock(right);
    const outL = new Float32Array(left.length);
    const outR = new Float32Array(right.length);
    for (let i = 0; i < left.length; i++) {
      outL[i] = left[i] * this.dry + wetL[i] * this.wet;
      outR[i] = right[i] * this.dry + wetR[i] * this.wet;
    }
    return { left: outL, right: outR, wetLeft: wetL, wetRight: wetR };
  }
  processWithTail(left, right) {
    const tailLength = this.ir.left.length;
    const paddedL = new Float32Array(left.length + tailLength);
    const paddedR = new Float32Array(right.length + tailLength);
    paddedL.set(left);
    paddedR.set(right);
    const wetL = convolveFft(left, this.ir.left);
    const wetR = convolveFft(right, this.ir.right);
    const outL = new Float32Array(paddedL.length);
    const outR = new Float32Array(paddedR.length);
    for (let i = 0; i < outL.length; i++) {
      outL[i] = (paddedL[i] || 0) * this.dry + (wetL[i] || 0) * this.wet;
      outR[i] = (paddedR[i] || 0) * this.dry + (wetR[i] || 0) * this.wet;
    }
    return { left: outL, right: outR };
  }
  processSend(sendMono, dryLeft, dryRight) {
    const wetLFull = convolveFft(sendMono, this.ir.left);
    const wetRFull = convolveFft(sendMono, this.ir.right);
    const length = Math.max(dryLeft.length, wetLFull.length);
    const outL = new Float32Array(length);
    const outR = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      outL[i] = (dryLeft[i] || 0) + (wetLFull[i] || 0) * this.wet;
      outR[i] = (dryRight[i] || 0) + (wetRFull[i] || 0) * this.wet;
    }
    return { left: outL, right: outR };
  }
  reset() {
    this.convolverL.reset();
    this.convolverR.reset();
  }
  describe() {
    return {
      preset: this.options.name || 'custom',
      duration: this.ir.duration,
      wet: this.wet,
      dry: this.dry,
      peakIr: Math.max(peak(this.ir.left), peak(this.ir.right)),
      rt60Estimate: measureRt60(this.ir.left, this.sampleRate),
    };
  }
}
export function estimateWetGain(ir, targetRms = 0.2) {
  const energy = rms(ir.left);
  if (energy === 0) return 0;
  return clamp(targetRms / energy, 0, 4);
}
