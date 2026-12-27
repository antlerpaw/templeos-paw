import { SeededRandom, TAU, clamp, clamp01, lerp, onePoleCoeff } from './util.mjs';
export function rosenbergPulse(phase, openQuotient = 0.6) {
  const p = phase - Math.floor(phase);
  const open = clamp(openQuotient, 0.2, 0.95);
  const riseEnd = open * 0.65;
  if (p < riseEnd) {
    const t = p / riseEnd;
    return 0.5 - 0.5 * Math.cos(Math.PI * t);
  }
  if (p < open) {
    const t = (p - riseEnd) / (open - riseEnd);
    return Math.cos((Math.PI / 2) * t);
  }
  return 0;
}
export function lfPulse(phase, options = {}) {
  const p = phase - Math.floor(phase);
  const openQuotient = clamp(options.openQuotient ?? 0.62, 0.25, 0.92);
  const asymmetry = clamp(options.asymmetry ?? 0.72, 0.4, 0.95);
  const returnPhase = clamp(options.returnPhase ?? 0.08, 0.01, 0.3);
  const peakPhase = openQuotient * asymmetry;
  if (p < peakPhase) {
    const t = p / peakPhase;
    return Math.sin(Math.PI * 0.5 * Math.pow(t, 1.35)) * (0.35 + 0.65 * t);
  }
  if (p < openQuotient) {
    const t = (p - peakPhase) / (openQuotient - peakPhase);
    return Math.cos(Math.PI * 0.5 * Math.pow(t, 0.8));
  }
  if (p < openQuotient + returnPhase) {
    const t = (p - openQuotient) / returnPhase;
    return -0.18 * Math.sin(Math.PI * t) * (1 - t);
  }
  return 0;
}
export function glottalDerivative(phase, options = {}) {
  const epsilon = 0.0015;
  const a = lfPulse(phase - epsilon, options);
  const b = lfPulse(phase + epsilon, options);
  return (b - a) / (2 * epsilon) * 0.12;
}
export class Vibrato {
  constructor(options = {}) {
    this.rateHz = options.rateHz ?? 5.4;
    this.depthCents = options.depthCents ?? 32;
    this.delaySec = options.delaySec ?? 0.18;
    this.onsetSec = options.onsetSec ?? 0.35;
    this.phase = options.phase ?? 0;
    this.rateDrift = options.rateDrift ?? 0.12;
  }
  depthAt(t) {
    if (t < this.delaySec) return 0;
    const ramp = clamp01((t - this.delaySec) / Math.max(0.01, this.onsetSec));
    return this.depthCents * ramp * ramp;
  }
  centsAt(t) {
    const depth = this.depthAt(t);
    if (depth === 0) return 0;
    const rate = this.rateHz * (1 + this.rateDrift * 0.04 * Math.sin(TAU * 0.23 * t));
    return depth * Math.sin(TAU * rate * t + this.phase);
  }
  ratioAt(t) {
    return Math.pow(2, this.centsAt(t) / 1200);
  }
}
export class BreathNoise {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.random = new SeededRandom(options.seed ?? 7);
    this.pinkState = [0, 0, 0];
    this.lowpassState = 0;
    this.highpassState = 0;
    this.prevInput = 0;
    this.brightness = options.brightness ?? 0.55;
    this.setBand(options.lowHz ?? 900, options.highHz ?? 6500);
  }
  setBand(lowHz, highHz) {
    this.lowCoeff = onePoleCoeff(lowHz, this.sampleRate);
    this.highCoeff = onePoleCoeff(highHz, this.sampleRate);
  }
  nextWhite() {
    return this.random.next() * 2 - 1;
  }
  nextPink() {
    const white = this.nextWhite();
    this.pinkState[0] = 0.997 * this.pinkState[0] + 0.029 * white;
    this.pinkState[1] = 0.985 * this.pinkState[1] + 0.032 * white;
    this.pinkState[2] = 0.95 * this.pinkState[2] + 0.048 * white;
    return (this.pinkState[0] + this.pinkState[1] + this.pinkState[2] + white * 0.05) * 2.4;
  }
  next() {
    const source = lerp(this.nextPink(), this.nextWhite(), this.brightness * 0.55);
    this.lowpassState += this.highCoeff * (source - this.lowpassState);
    const highpassed = this.lowpassState - this.highpassState;
    this.highpassState += this.lowCoeff * (this.lowpassState - this.highpassState);
    return highpassed;
  }
  render(length, gain = 1) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.next() * gain;
    return out;
  }
}
export class GlottalSource {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.phase = options.phase ?? 0;
    this.openQuotient = options.openQuotient ?? 0.6;
    this.spectralTilt = options.spectralTilt ?? 0.35;
    this.breathiness = options.breathiness ?? 0.14;
    this.jitterAmount = options.jitter ?? 0.004;
    this.shimmerAmount = options.shimmer ?? 0.03;
    this.random = new SeededRandom(options.seed ?? 11);
    this.breath = new BreathNoise(sampleRate, { seed: (options.seed ?? 11) + 101, brightness: 0.5 });
    this.tiltState = 0;
    this.jitterState = 0;
    this.shimmerState = 1;
    this.cycleCount = 0;
    this.lastPhase = 0;
  }
  setEffort(effort) {
    const e = clamp01(effort);
    this.openQuotient = lerp(0.78, 0.46, e);
    this.spectralTilt = lerp(0.62, 0.16, e);
    this.breathiness = lerp(0.3, 0.05, e);
  }
  nextSample(freq) {
    const jitter = 1 + this.jitterState;
    const increment = (freq * jitter) / this.sampleRate;
    this.phase += increment;
    if (this.phase >= 1) {
      this.phase -= Math.floor(this.phase);
      this.cycleCount += 1;
      this.jitterState = this.random.gaussian(0, this.jitterAmount);
      this.shimmerState = 1 + this.random.gaussian(0, this.shimmerAmount);
    }
    const pulse = lfPulse(this.phase, { openQuotient: this.openQuotient });
    const derivative = glottalDerivative(this.phase, { openQuotient: this.openQuotient });
    const voiced = (pulse * 0.72 + derivative * 0.55) * this.shimmerState;
    const tiltCoeff = 1 - this.spectralTilt * 0.72;
    this.tiltState += tiltCoeff * (voiced - this.tiltState);
    const tilted = lerp(voiced, this.tiltState, this.spectralTilt);
    const breathGate = 0.35 + 0.65 * pulse;
    const breath = this.breath.next() * this.breathiness * breathGate;
    return tilted + breath;
  }
  render(freq, durationSec, options = {}) {
    const length = Math.round(durationSec * this.sampleRate);
    const out = new Float32Array(length);
    const vibrato = options.vibrato || new Vibrato(options.vibratoOptions);
    const glideFrom = options.glideFromFreq ?? null;
    const glideSec = options.glideSec ?? 0.09;
    for (let i = 0; i < length; i++) {
      const t = i / this.sampleRate;
      let currentFreq = freq;
      if (glideFrom && t < glideSec) {
        const amount = t / glideSec;
        currentFreq = Math.exp(lerp(Math.log(glideFrom), Math.log(freq), amount * amount));
      }
      currentFreq *= vibrato.ratioAt(t);
      if (options.pitchDriftCents) {
        currentFreq *= Math.pow(2, (options.pitchDriftCents * t) / 1200);
      }
      out[i] = this.nextSample(currentFreq);
    }
    return out;
  }
}
export function harmonicAmplitudes(f0, count, options = {}) {
  const tiltDbPerOctave = options.tiltDbPerOctave ?? -11;
  const effort = clamp01(options.effort ?? 0.55);
  const amplitudes = [];
  for (let harmonic = 1; harmonic <= count; harmonic++) {
    const freq = f0 * harmonic;
    if (freq > 16000) break;
    const octaves = Math.log2(harmonic);
    const tilt = Math.pow(10, (tiltDbPerOctave * (1 - effort * 0.45) * octaves) / 20);
    const singerFormant = 1 + 0.85 * Math.exp(-Math.pow((freq - 2850) / 520, 2)) * effort;
    amplitudes.push({ harmonic, freq, amplitude: tilt * singerFormant });
  }
  return amplitudes;
}
export function additiveGlottalTone(freq, durationSec, sampleRate, options = {}) {
  const length = Math.round(durationSec * sampleRate);
  const out = new Float32Array(length);
  const harmonics = harmonicAmplitudes(freq, options.harmonics ?? 32, options);
  const vibrato = new Vibrato(options.vibratoOptions);
  let phase = options.phase ?? 0;
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    phase += (freq * vibrato.ratioAt(t)) / sampleRate;
    let sum = 0;
    for (const item of harmonics) {
      sum += item.amplitude * Math.sin(TAU * phase * item.harmonic - item.harmonic * 0.22);
    }
    out[i] = sum * 0.32;
  }
  return out;
}
export function aspirationBurst(durationSec, sampleRate, options = {}) {
  const noise = new BreathNoise(sampleRate, { seed: options.seed ?? 31, lowHz: 1200, highHz: 8000, brightness: 0.8 });
  const length = Math.round(durationSec * sampleRate);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const t = length > 1 ? i / (length - 1) : 1;
    const envelope = Math.sin(Math.PI * Math.min(1, t * 1.15)) * (1 - t * 0.55);
    out[i] = noise.next() * envelope * (options.gain ?? 0.4);
  }
  return out;
}
export function subharmonicMix(signal, freq, sampleRate, amount = 0.12) {
  const out = new Float32Array(signal.length);
  let phase = 0;
  for (let i = 0; i < signal.length; i++) {
    phase += (freq / 2) / sampleRate;
    out[i] = signal[i] + amount * Math.sin(TAU * phase) * Math.abs(signal[i]);
  }
  return out;
}
export function estimateOpenQuotient(effort, register = 'modal') {
  const base = lerp(0.78, 0.46, clamp01(effort));
  if (register === 'falsetto') return clamp(base + 0.16, 0.3, 0.92);
  if (register === 'chest') return clamp(base - 0.07, 0.3, 0.9);
  if (register === 'head') return clamp(base + 0.06, 0.3, 0.9);
  return base;
}
export function registerForPitch(midi, voiceType) {
  const breaks = { soprano: 72, alto: 65, tenor: 64, bass: 57, mezzo: 69, baritone: 60, boy: 70 };
  const breakPoint = breaks[voiceType] ?? 65;
  if (midi >= breakPoint + 7) return 'head';
  if (midi >= breakPoint) return 'mixed';
  return 'chest';
}
