import { fft, nextPow2 } from "./analysis.mjs";
import { equalPowerPan } from "./section.mjs";
import { clamp, mulberry32 } from "./theory.mjs";
import { Biquad, OnePole } from "./waveguide.mjs";
export function dbToGain(db) {
  return Math.pow(10, db / 20);
}
export function gainToDb(gain) {
  return 20 * Math.log10(Math.max(gain, 1e-12));
}
export function applyGain(buffer, gain) {
  const out = new Float32Array(buffer.length);
  for (let i = 0; i < buffer.length; i++) out[i] = buffer[i] * gain;
  return out;
}
export function normalizeStereo(left, right, targetPeak = 0.95) {
  let peak = 0;
  for (const x of left) peak = Math.max(peak, Math.abs(x));
  for (const x of right) peak = Math.max(peak, Math.abs(x));
  if (peak === 0) return { left, right, gain: 1, peak };
  const gain = targetPeak / peak;
  return { left: applyGain(left, gain), right: applyGain(right, gain), gain, peak };
}
export function normalizeMono(buffer, targetPeak = 0.95) {
  let peak = 0;
  for (const x of buffer) peak = Math.max(peak, Math.abs(x));
  if (peak === 0) return { buffer, gain: 1, peak };
  const gain = targetPeak / peak;
  return { buffer: applyGain(buffer, gain), gain, peak };
}
export function panMonoToStereo(buffer, pan, gain = 1) {
  const gains = equalPowerPan(pan);
  const left = new Float32Array(buffer.length);
  const right = new Float32Array(buffer.length);
  for (let i = 0; i < buffer.length; i++) {
    left[i] = buffer[i] * gains.left * gain;
    right[i] = buffer[i] * gains.right * gain;
  }
  return { left, right };
}
export function stereoWidth(left, right, width) {
  const outL = new Float32Array(left.length);
  const outR = new Float32Array(right.length);
  for (let i = 0; i < left.length; i++) {
    const mid = (left[i] + right[i]) / 2;
    const side = (left[i] - right[i]) / 2;
    outL[i] = mid + side * width;
    outR[i] = mid - side * width;
  }
  return { left: outL, right: outR };
}
export function generateHallIR(sampleRate, options = {}) {
  const seconds = options.seconds ?? 2.4;
  const decay = options.decay ?? 3.2;
  const predelayMs = options.predelayMs ?? 18;
  const damping = options.damping ?? 0.55;
  const seed = options.seed ?? 777;
  const frames = Math.ceil(seconds * sampleRate);
  const predelay = Math.round((predelayMs / 1000) * sampleRate);
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  const rngL = mulberry32(seed);
  const rngR = mulberry32(seed + 99991);
  const filterL = new OnePole();
  const filterR = new OnePole();
  const earlyReflections = [
    { ms: 11, gain: 0.42 }, { ms: 19, gain: 0.36 }, { ms: 27, gain: 0.31 },
    { ms: 38, gain: 0.26 }, { ms: 52, gain: 0.21 }, { ms: 71, gain: 0.16 },
    { ms: 94, gain: 0.12 }, { ms: 123, gain: 0.09 },
  ];
  for (let i = 0; i < frames; i++) {
    if (i < predelay) continue;
    const t = (i - predelay) / sampleRate;
    const envelope = Math.exp(-decay * t) * (1 - Math.exp(-t * 90));
    const cutoff = 9000 * Math.exp(-damping * t * 1.6) + 700;
    if (i % 128 === 0) {
      filterL.setLowpass(cutoff, sampleRate);
      filterR.setLowpass(cutoff * 0.94, sampleRate);
    }
    left[i] = filterL.process(rngL() * 2 - 1) * envelope;
    right[i] = filterR.process(rngR() * 2 - 1) * envelope;
  }
  for (const reflection of earlyReflections) {
    const index = predelay + Math.round((reflection.ms / 1000) * sampleRate);
    if (index < frames) {
      left[index] += reflection.gain;
      const rightIndex = Math.min(frames - 1, index + Math.round(sampleRate * 0.003));
      right[rightIndex] += reflection.gain * 0.88;
    }
  }
  const normalized = normalizeStereo(left, right, 0.7);
  return { left: normalized.left, right: normalized.right, sampleRate, seconds };
}
export function convolveDirect(signal, impulse) {
  const out = new Float32Array(signal.length + impulse.length - 1);
  for (let i = 0; i < signal.length; i++) {
    if (signal[i] === 0) continue;
    for (let j = 0; j < impulse.length; j++) {
      out[i + j] += signal[i] * impulse[j];
    }
  }
  return out;
}
export function convolveFFT(signal, impulse) {
  const size = nextPow2(signal.length + impulse.length - 1);
  const sigRe = new Float64Array(size);
  const sigIm = new Float64Array(size);
  const impRe = new Float64Array(size);
  const impIm = new Float64Array(size);
  sigRe.set(signal);
  impRe.set(impulse);
  fft(sigRe, sigIm, false);
  fft(impRe, impIm, false);
  for (let i = 0; i < size; i++) {
    const re = sigRe[i] * impRe[i] - sigIm[i] * impIm[i];
    const im = sigRe[i] * impIm[i] + sigIm[i] * impRe[i];
    sigRe[i] = re;
    sigIm[i] = im;
  }
  fft(sigRe, sigIm, true);
  const outLength = signal.length + impulse.length - 1;
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) out[i] = sigRe[i];
  return out;
}
export function convolve(signal, impulse) {
  const directCost = signal.length * impulse.length;
  if (directCost < 250000) return convolveDirect(signal, impulse);
  return convolveFFT(signal, impulse);
}
export function convolutionReverb(left, right, impulse, options = {}) {
  const wetGain = options.wet ?? 0.32;
  const dryGain = options.dry ?? 1;
  const wetL = convolve(left, impulse.left);
  const wetR = convolve(right, impulse.right);
  const frames = Math.max(left.length, wetL.length);
  const outL = new Float32Array(frames);
  const outR = new Float32Array(frames);
  let wetPeak = 0;
  for (const x of wetL) wetPeak = Math.max(wetPeak, Math.abs(x));
  for (const x of wetR) wetPeak = Math.max(wetPeak, Math.abs(x));
  const wetScale = wetPeak > 0 ? wetGain / Math.max(wetPeak, 1) : wetGain;
  for (let i = 0; i < frames; i++) {
    outL[i] = (left[i] || 0) * dryGain + (wetL[i] || 0) * wetScale;
    outR[i] = (right[i] || 0) * dryGain + (wetR[i] || 0) * wetScale;
  }
  return { left: outL, right: outR };
}
export class Compressor {
  constructor(options = {}) {
    this.thresholdDb = options.thresholdDb ?? -14;
    this.ratio = options.ratio ?? 3;
    this.attackMs = options.attackMs ?? 8;
    this.releaseMs = options.releaseMs ?? 140;
    this.makeupDb = options.makeupDb ?? 2;
    this.sampleRate = options.sampleRate ?? 44100;
    this.envelope = 0;
  }
  gainForLevel(levelDb) {
    if (levelDb <= this.thresholdDb) return 1;
    const over = levelDb - this.thresholdDb;
    const reduced = over / this.ratio;
    return dbToGain(reduced - over);
  }
  processStereo(left, right) {
    const outL = new Float32Array(left.length);
    const outR = new Float32Array(right.length);
    const attackCoeff = Math.exp(-1 / ((this.attackMs / 1000) * this.sampleRate));
    const releaseCoeff = Math.exp(-1 / ((this.releaseMs / 1000) * this.sampleRate));
    const makeup = dbToGain(this.makeupDb);
    let envelope = 0;
    for (let i = 0; i < left.length; i++) {
      const level = Math.max(Math.abs(left[i]), Math.abs(right[i]));
      const coeff = level > envelope ? attackCoeff : releaseCoeff;
      envelope = coeff * envelope + (1 - coeff) * level;
      const gain = this.gainForLevel(gainToDb(Math.max(envelope, 1e-9))) * makeup;
      outL[i] = left[i] * gain;
      outR[i] = right[i] * gain;
    }
    this.envelope = envelope;
    return { left: outL, right: outR };
  }
}
export function limitStereo(left, right, ceiling = 0.96) {
  const outL = new Float32Array(left.length);
  const outR = new Float32Array(right.length);
  for (let i = 0; i < left.length; i++) {
    outL[i] = ceiling * Math.tanh(left[i] / ceiling);
    outR[i] = ceiling * Math.tanh(right[i] / ceiling);
  }
  return { left: outL, right: outR };
}
export class ChannelStrip {
  constructor(name, options = {}) {
    this.name = name;
    this.sampleRate = options.sampleRate ?? 44100;
    this.gainDb = options.gainDb ?? 0;
    this.pan = options.pan ?? 0;
    this.muted = options.muted ?? false;
    this.solo = options.solo ?? false;
    this.hallSend = options.hallSend ?? 0.35;
    this.lowEq = new Biquad().lowshelf(220, 0.8, options.lowDb ?? 0, this.sampleRate);
    this.midEq = new Biquad().peaking(1200, 0.9, options.midDb ?? 0, this.sampleRate);
    this.highEq = new Biquad().highshelf(5200, 0.8, options.highDb ?? 0, this.sampleRate);
    this.highpass = new Biquad().highpass(options.highpassHz ?? 35, 0.7, this.sampleRate);
  }
  setEq(lowDb, midDb, highDb) {
    this.lowEq.lowshelf(220, 0.8, lowDb, this.sampleRate);
    this.midEq.peaking(1200, 0.9, midDb, this.sampleRate);
    this.highEq.highshelf(5200, 0.8, highDb, this.sampleRate);
    return this;
  }
  process(left, right) {
    const gain = dbToGain(this.gainDb);
    const panGains = equalPowerPan(this.pan);
    const outL = new Float32Array(left.length);
    const outR = new Float32Array(right.length);
    const sendL = new Float32Array(left.length);
    const sendR = new Float32Array(right.length);
    const filtersL = [
      new Biquad().highpass(35, 0.7, this.sampleRate),
      new Biquad().lowshelf(220, 0.8, 0, this.sampleRate),
    ];
    void filtersL;
    const hpL = new Biquad();
    const hpR = new Biquad();
    hpL.b0 = this.highpass.b0; hpL.b1 = this.highpass.b1; hpL.b2 = this.highpass.b2;
    hpL.a1 = this.highpass.a1; hpL.a2 = this.highpass.a2;
    hpR.b0 = this.highpass.b0; hpR.b1 = this.highpass.b1; hpR.b2 = this.highpass.b2;
    hpR.a1 = this.highpass.a1; hpR.a2 = this.highpass.a2;
    const lowL = cloneBiquad(this.lowEq);
    const lowR = cloneBiquad(this.lowEq);
    const midL = cloneBiquad(this.midEq);
    const midR = cloneBiquad(this.midEq);
    const highL = cloneBiquad(this.highEq);
    const highR = cloneBiquad(this.highEq);
    for (let i = 0; i < left.length; i++) {
      let sampleL = highL.process(midL.process(lowL.process(hpL.process(left[i]))));
      let sampleR = highR.process(midR.process(lowR.process(hpR.process(right[i]))));
      sampleL *= gain * (0.72 + panGains.left * 0.55);
      sampleR *= gain * (0.72 + panGains.right * 0.55);
      outL[i] = sampleL;
      outR[i] = sampleR;
      sendL[i] = sampleL * this.hallSend;
      sendR[i] = sampleR * this.hallSend;
    }
    return { left: outL, right: outR, sendLeft: sendL, sendRight: sendR };
  }
}
export function cloneBiquad(source) {
  const copy = new Biquad();
  copy.b0 = source.b0;
  copy.b1 = source.b1;
  copy.b2 = source.b2;
  copy.a1 = source.a1;
  copy.a2 = source.a2;
  return copy;
}
export class Mixer {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate ?? 44100;
    this.channels = new Map();
    this.masterGainDb = options.masterGainDb ?? 0;
    this.hallSeconds = options.hallSeconds ?? 2.2;
    this.hallWet = options.hallWet ?? 0.3;
    this.compressor = new Compressor({ sampleRate: this.sampleRate, ...(options.compressor || {}) });
    this.impulse = null;
  }
  addChannel(name, options = {}) {
    const strip = new ChannelStrip(name, { sampleRate: this.sampleRate, ...options });
    this.channels.set(name, strip);
    return strip;
  }
  channel(name) {
    if (!this.channels.has(name)) this.addChannel(name);
    return this.channels.get(name);
  }
  setMute(name, muted) {
    this.channel(name).muted = muted;
    return this;
  }
  setSolo(name, solo) {
    this.channel(name).solo = solo;
    return this;
  }
  audible(name) {
    const anySolo = [...this.channels.values()].some((strip) => strip.solo);
    const strip = this.channel(name);
    if (strip.muted) return false;
    if (anySolo && !strip.solo) return false;
    return true;
  }
  hallImpulse() {
    if (!this.impulse) {
      this.impulse = generateHallIR(this.sampleRate, { seconds: this.hallSeconds });
    }
    return this.impulse;
  }
  mix(buffersByName, options = {}) {
    let frames = 0;
    for (const buffer of Object.values(buffersByName)) {
      frames = Math.max(frames, buffer.left.length);
    }
    const dryL = new Float32Array(frames);
    const dryR = new Float32Array(frames);
    const sendL = new Float32Array(frames);
    const sendR = new Float32Array(frames);
    for (const [name, buffer] of Object.entries(buffersByName)) {
      if (!this.audible(name)) continue;
      const strip = this.channel(name);
      const processed = strip.process(buffer.left, buffer.right);
      for (let i = 0; i < processed.left.length; i++) {
        dryL[i] += processed.left[i];
        dryR[i] += processed.right[i];
        sendL[i] += processed.sendLeft[i];
        sendR[i] += processed.sendRight[i];
      }
    }
    let mixedL = dryL;
    let mixedR = dryR;
    if (options.hall !== false && this.hallWet > 0) {
      const impulse = this.hallImpulse();
      const wetL = convolve(sendL, impulse.left);
      const wetR = convolve(sendR, impulse.right);
      const totalFrames = Math.max(frames, wetL.length);
      mixedL = new Float32Array(totalFrames);
      mixedR = new Float32Array(totalFrames);
      let wetPeak = 0;
      for (const x of wetL) wetPeak = Math.max(wetPeak, Math.abs(x));
      for (const x of wetR) wetPeak = Math.max(wetPeak, Math.abs(x));
      const wetScale = wetPeak > 0 ? this.hallWet / Math.max(wetPeak, 0.6) : this.hallWet;
      for (let i = 0; i < totalFrames; i++) {
        mixedL[i] = (dryL[i] || 0) + (wetL[i] || 0) * wetScale;
        mixedR[i] = (dryR[i] || 0) + (wetR[i] || 0) * wetScale;
      }
    }
    const masterGain = dbToGain(this.masterGainDb);
    mixedL = applyGain(mixedL, masterGain);
    mixedR = applyGain(mixedR, masterGain);
    if (options.compress !== false) {
      const compressed = this.compressor.processStereo(mixedL, mixedR);
      mixedL = compressed.left;
      mixedR = compressed.right;
    }
    if (options.limit !== false) {
      const limited = limitStereo(mixedL, mixedR, options.ceiling ?? 0.96);
      mixedL = limited.left;
      mixedR = limited.right;
    }
    if (options.normalize) {
      const normalized = normalizeStereo(mixedL, mixedR, 0.95);
      mixedL = normalized.left;
      mixedR = normalized.right;
    }
    return {
      left: mixedL,
      right: mixedR,
      sampleRate: this.sampleRate,
      duration: mixedL.length / this.sampleRate,
    };
  }
}
export function fadeStereo(left, right, sampleRate, fadeInSec = 0.01, fadeOutSec = 0.08) {
  const outL = new Float32Array(left);
  const outR = new Float32Array(right);
  const inSamples = Math.round(fadeInSec * sampleRate);
  const outSamples = Math.round(fadeOutSec * sampleRate);
  for (let i = 0; i < Math.min(inSamples, outL.length); i++) {
    const gain = i / Math.max(inSamples, 1);
    outL[i] *= gain;
    outR[i] *= gain;
  }
  for (let i = 0; i < Math.min(outSamples, outL.length); i++) {
    const index = outL.length - 1 - i;
    const gain = i / Math.max(outSamples, 1);
    outL[index] *= gain;
    outR[index] *= gain;
  }
  return { left: outL, right: outR };
}
export function meterLevels(left, right) {
  let peakL = 0;
  let peakR = 0;
  let sumL = 0;
  let sumR = 0;
  for (let i = 0; i < left.length; i++) {
    peakL = Math.max(peakL, Math.abs(left[i]));
    peakR = Math.max(peakR, Math.abs(right[i]));
    sumL += left[i] * left[i];
    sumR += right[i] * right[i];
  }
  const rmsL = Math.sqrt(sumL / Math.max(left.length, 1));
  const rmsR = Math.sqrt(sumR / Math.max(right.length, 1));
  return {
    peakLeftDb: gainToDb(peakL),
    peakRightDb: gainToDb(peakR),
    rmsLeftDb: gainToDb(rmsL),
    rmsRightDb: gainToDb(rmsR),
    peak: Math.max(peakL, peakR),
    clipped: peakL > 1 || peakR > 1,
  };
}
export function trimStereoToDuration(left, right, sampleRate, seconds) {
  const frames = Math.round(seconds * sampleRate);
  return { left: left.slice(0, frames), right: right.slice(0, frames) };
}
export function padStereo(left, right, sampleRate, seconds) {
  const frames = Math.max(left.length, Math.round(seconds * sampleRate));
  const outL = new Float32Array(frames);
  const outR = new Float32Array(frames);
  outL.set(left);
  outR.set(right);
  return { left: outL, right: outR };
}
