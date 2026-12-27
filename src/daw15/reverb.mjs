import {
  assertSampleRate,
  clamp,
  clamp01,
  lerp,
  mulberry32,
  nextPowerOfTwo,
} from './util.mjs';

export function fft(real, imag, inverse = false) {
  const n = real.length;
  if (n !== imag.length) {
    throw new RangeError('real and imag lengths differ');
  }
  if (n === 0 || (n & (n - 1)) !== 0) {
    throw new RangeError('FFT length must be a power of two');
  }
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      const tmpRe = real[i];
      real[i] = real[j];
      real[j] = tmpRe;
      const tmpIm = imag[i];
      imag[i] = imag[j];
      imag[j] = tmpIm;
    }
  }
  for (let length = 2; length <= n; length <<= 1) {
    const angle = (inverse ? 2 : -2) * Math.PI / length;
    const wLenRe = Math.cos(angle);
    const wLenIm = Math.sin(angle);
    for (let i = 0; i < n; i += length) {
      let wRe = 1;
      let wIm = 0;
      const half = length / 2;
      for (let j = 0; j < half; j++) {
        const uRe = real[i + j];
        const uIm = imag[i + j];
        const vRe = real[i + j + half] * wRe - imag[i + j + half] * wIm;
        const vIm = real[i + j + half] * wIm + imag[i + j + half] * wRe;
        real[i + j] = uRe + vRe;
        imag[i + j] = uIm + vIm;
        real[i + j + half] = uRe - vRe;
        imag[i + j + half] = uIm - vIm;
        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) {
      real[i] /= n;
      imag[i] /= n;
    }
  }
  return { real, imag };
}

export function fftMagnitudes(signal, fftSize = null) {
  const size = fftSize ?? nextPowerOfTwo(signal.length);
  const real = new Float64Array(size);
  const imag = new Float64Array(size);
  const count = Math.min(signal.length, size);
  for (let i = 0; i < count; i++) {
    real[i] = signal[i];
  }
  fft(real, imag, false);
  const magnitudes = new Float64Array(size / 2 + 1);
  for (let i = 0; i < magnitudes.length; i++) {
    magnitudes[i] = Math.hypot(real[i], imag[i]);
  }
  return magnitudes;
}

export function convolveDirect(signal, impulse) {
  const out = new Float32Array(signal.length + impulse.length - 1);
  for (let i = 0; i < signal.length; i++) {
    if (signal[i] === 0) {
      continue;
    }
    for (let j = 0; j < impulse.length; j++) {
      out[i + j] += signal[i] * impulse[j];
    }
  }
  return out;
}

export function convolveFft(signal, impulse) {
  const size = nextPowerOfTwo(signal.length + impulse.length - 1);
  const sigRe = new Float64Array(size);
  const sigIm = new Float64Array(size);
  const impRe = new Float64Array(size);
  const impIm = new Float64Array(size);
  for (let i = 0; i < signal.length; i++) {
    sigRe[i] = signal[i];
  }
  for (let i = 0; i < impulse.length; i++) {
    impRe[i] = impulse[i];
  }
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
  for (let i = 0; i < outLength; i++) {
    out[i] = sigRe[i];
  }
  return out;
}

export const HALL_PRESETS = {
  chamber: {
    durationSeconds: 1.1,
    decaySeconds: 0.55,
    preDelayMs: 9,
    damping: 0.42,
    earlyLevel: 0.5,
    roomSizeMeters: 9,
  },
  recital: {
    durationSeconds: 1.9,
    decaySeconds: 0.95,
    preDelayMs: 16,
    damping: 0.34,
    earlyLevel: 0.42,
    roomSizeMeters: 17,
  },
  concertHall: {
    durationSeconds: 2.9,
    decaySeconds: 1.45,
    preDelayMs: 24,
    damping: 0.27,
    earlyLevel: 0.34,
    roomSizeMeters: 28,
  },
  cathedral: {
    durationSeconds: 5.2,
    decaySeconds: 2.7,
    preDelayMs: 38,
    damping: 0.2,
    earlyLevel: 0.22,
    roomSizeMeters: 52,
  },
  studioPlate: {
    durationSeconds: 1.4,
    decaySeconds: 0.8,
    preDelayMs: 4,
    damping: 0.16,
    earlyLevel: 0.12,
    roomSizeMeters: 6,
  },
};

export function earlyReflectionTaps(roomSizeMeters, sampleRate, seed = 31) {
  const rng = mulberry32(seed);
  const speedOfSound = 343;
  const taps = [];
  const surfaces = [
    { name: 'floor', distanceFactor: 0.32, absorption: 0.24 },
    { name: 'ceiling', distanceFactor: 0.58, absorption: 0.34 },
    { name: 'leftWall', distanceFactor: 0.44, absorption: 0.28 },
    { name: 'rightWall', distanceFactor: 0.47, absorption: 0.3 },
    { name: 'rearWall', distanceFactor: 1.0, absorption: 0.38 },
    { name: 'balcony', distanceFactor: 0.76, absorption: 0.42 },
  ];
  for (const surface of surfaces) {
    const pathMeters = roomSizeMeters * surface.distanceFactor * 2;
    const delaySeconds = pathMeters / speedOfSound;
    const gain = (1 - surface.absorption) * 3.2 / Math.max(2, pathMeters);
    taps.push({
      surface: surface.name,
      delaySeconds,
      delaySamples: Math.round(delaySeconds * sampleRate),
      gain,
      pan: clamp((rng() * 2 - 1) * 0.8, -1, 1),
    });
    const secondDelay = delaySeconds * (1.7 + rng() * 0.4);
    taps.push({
      surface: `${surface.name}2`,
      delaySeconds: secondDelay,
      delaySamples: Math.round(secondDelay * sampleRate),
      gain: gain * 0.42,
      pan: clamp((rng() * 2 - 1) * 0.9, -1, 1),
    });
  }
  return taps.sort((a, b) => a.delaySeconds - b.delaySeconds);
}

// Exponentially decaying, progressively darkened stereo noise plus
// discrete early reflections. Left/right decorrelated by seed.
export function generateHallIr(options = {}) {
  const sampleRate = assertSampleRate(options.sampleRate ?? 44100);
  const preset = HALL_PRESETS[options.preset ?? 'concertHall'];
  if (!preset && options.preset) {
    throw new RangeError(`unknown hall preset ${options.preset}`);
  }
  const base = preset ?? HALL_PRESETS.concertHall;
  const duration = options.durationSeconds ?? base.durationSeconds;
  const decay = options.decaySeconds ?? base.decaySeconds;
  const preDelayMs = options.preDelayMs ?? base.preDelayMs;
  const damping = clamp01(options.damping ?? base.damping);
  const earlyLevel = options.earlyLevel ?? base.earlyLevel;
  const roomSize = options.roomSizeMeters ?? base.roomSizeMeters;
  const seed = options.seed ?? 2026;
  const length = Math.max(16, Math.round(duration * sampleRate));
  const preDelay = Math.round(preDelayMs / 1000 * sampleRate);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const channels = [
    { buffer: left, rng: mulberry32(seed) },
    { buffer: right, rng: mulberry32(seed + 104729) },
  ];
  for (const channel of channels) {
    let lowState = 0;
    let lowState2 = 0;
    for (let i = preDelay; i < length; i++) {
      const t = (i - preDelay) / sampleRate;
      const envelope = Math.exp(-t / decay)
        * (1 - Math.exp(-t / 0.018));
      const darkening = clamp01(damping + t / duration * 0.55);
      const coeff = lerp(0.72, 0.045, darkening);
      const white = channel.rng() * 2 - 1;
      lowState += coeff * (white - lowState);
      lowState2 += coeff * 0.7 * (lowState - lowState2);
      const high = white - lowState;
      channel.buffer[i] = (lowState2 * 1.5 + high * (1 - darkening) * 0.5)
        * envelope;
    }
  }
  const taps = earlyReflectionTaps(roomSize, sampleRate, seed + 7);
  for (const tap of taps) {
    const index = preDelay + tap.delaySamples;
    if (index >= length) {
      continue;
    }
    const leftGain = earlyLevel * tap.gain * (tap.pan <= 0 ? 1 : 1 - tap.pan * 0.7);
    const rightGain = earlyLevel * tap.gain * (tap.pan >= 0 ? 1 : 1 + tap.pan * 0.7);
    left[index] += leftGain;
    right[index] += rightGain;
    if (index + 1 < length) {
      left[index + 1] -= leftGain * 0.35;
      right[index + 1] -= rightGain * 0.35;
    }
  }
  let energy = 0;
  for (let i = 0; i < length; i++) {
    energy += left[i] * left[i] + right[i] * right[i];
  }
  const normalise = energy > 0 ? 0.32 / Math.sqrt(energy) : 1;
  for (let i = 0; i < length; i++) {
    left[i] *= normalise;
    right[i] *= normalise;
  }
  return {
    left,
    right,
    sampleRate,
    durationSeconds: duration,
    preDelayMs,
    taps,
  };
}

export function irDecayDbAt(ir, seconds) {
  const sampleRate = ir.sampleRate;
  const windowSamples = Math.round(0.05 * sampleRate);
  const centre = Math.round(seconds * sampleRate);
  let energy = 0;
  let count = 0;
  for (let i = Math.max(0, centre - windowSamples); i < centre + windowSamples; i++) {
    if (i < ir.left.length) {
      energy += ir.left[i] * ir.left[i] + ir.right[i] * ir.right[i];
      count++;
    }
  }
  if (count === 0 || energy <= 0) {
    return -Infinity;
  }
  return 10 * Math.log10(energy / count);
}

// Streaming partitioned overlap-add convolver: the impulse is cut into
// block-sized partitions, each pre-transformed once, and a frequency
// domain delay line holds past input spectra. Cost per block scales
// with the number of partitions, not with a full-length FFT.
export class Convolver {
  constructor(impulse, blockSize = 1024) {
    this.blockSize = blockSize;
    this.fftSize = blockSize * 2;
    this.partitionCount = Math.max(1, Math.ceil(impulse.length / blockSize));
    this.partitions = [];
    for (let part = 0; part < this.partitionCount; part++) {
      const re = new Float64Array(this.fftSize);
      const im = new Float64Array(this.fftSize);
      const offset = part * blockSize;
      const count = Math.min(blockSize, impulse.length - offset);
      for (let i = 0; i < count; i++) {
        re[i] = impulse[offset + i];
      }
      fft(re, im, false);
      this.partitions.push({ re, im });
    }
    this.delayLine = [];
    for (let i = 0; i < this.partitionCount; i++) {
      this.delayLine.push({
        re: new Float64Array(this.fftSize),
        im: new Float64Array(this.fftSize),
      });
    }
    this.delayIndex = 0;
    this.tail = new Float32Array(blockSize);
  }

  processBlock(input, output, count = input.length) {
    const size = this.fftSize;
    const inRe = new Float64Array(size);
    const inIm = new Float64Array(size);
    const n = Math.min(count, this.blockSize);
    for (let i = 0; i < n; i++) {
      inRe[i] = input[i];
    }
    fft(inRe, inIm, false);
    this.delayLine[this.delayIndex] = { re: inRe, im: inIm };
    const accRe = new Float64Array(size);
    const accIm = new Float64Array(size);
    for (let part = 0; part < this.partitionCount; part++) {
      const slot = (this.delayIndex - part + this.partitionCount * 2)
        % this.partitionCount;
      const delayed = this.delayLine[slot];
      const spectrum = this.partitions[part];
      for (let i = 0; i < size; i++) {
        accRe[i] += delayed.re[i] * spectrum.re[i]
          - delayed.im[i] * spectrum.im[i];
        accIm[i] += delayed.re[i] * spectrum.im[i]
          + delayed.im[i] * spectrum.re[i];
      }
    }
    this.delayIndex = (this.delayIndex + 1) % this.partitionCount;
    fft(accRe, accIm, true);
    for (let i = 0; i < count; i++) {
      output[i] = accRe[i] + (this.tail[i] ?? 0);
    }
    for (let i = 0; i < this.blockSize; i++) {
      this.tail[i] = accRe[this.blockSize + i];
    }
    return output;
  }

  reset() {
    for (const slot of this.delayLine) {
      slot.re.fill(0);
      slot.im.fill(0);
    }
    this.delayIndex = 0;
    this.tail.fill(0);
  }
}

export class HallReverb {
  constructor(options = {}) {
    this.sampleRate = assertSampleRate(options.sampleRate ?? 44100);
    this.wet = clamp01(options.wet ?? 0.24);
    this.dry = clamp01(options.dry ?? 1);
    this.blockSize = options.blockSize ?? 1024;
    this.setImpulse(options);
  }

  setImpulse(options = {}) {
    this.ir = generateHallIr({ ...options, sampleRate: this.sampleRate });
    this.convolverL = new Convolver(this.ir.left, this.blockSize);
    this.convolverR = new Convolver(this.ir.right, this.blockSize);
    this.scratchL = new Float32Array(this.blockSize);
    this.scratchR = new Float32Array(this.blockSize);
    this.wetL = new Float32Array(this.blockSize);
    this.wetR = new Float32Array(this.blockSize);
    return this.ir;
  }

  setWet(value) {
    this.wet = clamp01(value);
  }

  processStereo(left, right, start = 0, count = left.length - start) {
    let done = 0;
    while (done < count) {
      const chunk = Math.min(this.blockSize, count - done);
      for (let i = 0; i < chunk; i++) {
        this.scratchL[i] = left[start + done + i];
        this.scratchR[i] = right[start + done + i];
      }
      for (let i = chunk; i < this.blockSize; i++) {
        this.scratchL[i] = 0;
        this.scratchR[i] = 0;
      }
      this.convolverL.processBlock(this.scratchL, this.wetL, chunk);
      this.convolverR.processBlock(this.scratchR, this.wetR, chunk);
      for (let i = 0; i < chunk; i++) {
        const idx = start + done + i;
        const dryL = left[idx];
        const dryR = right[idx];
        left[idx] = dryL * this.dry + this.wetL[i] * this.wet * 2.4;
        right[idx] = dryR * this.dry + this.wetR[i] * this.wet * 2.4;
      }
      done += chunk;
    }
  }

  processSend(sendL, sendR, mixL, mixR, count = sendL.length) {
    const wetL = new Float32Array(count);
    const wetR = new Float32Array(count);
    let done = 0;
    while (done < count) {
      const chunk = Math.min(this.blockSize, count - done);
      const inL = new Float32Array(this.blockSize);
      const inR = new Float32Array(this.blockSize);
      for (let i = 0; i < chunk; i++) {
        inL[i] = sendL[done + i];
        inR[i] = sendR[done + i];
      }
      const outL = new Float32Array(chunk);
      const outR = new Float32Array(chunk);
      this.convolverL.processBlock(inL, outL, chunk);
      this.convolverR.processBlock(inR, outR, chunk);
      wetL.set(outL, done);
      wetR.set(outR, done);
      done += chunk;
    }
    for (let i = 0; i < count; i++) {
      mixL[i] += wetL[i] * this.wet * 2.4;
      mixR[i] += wetR[i] * this.wet * 2.4;
    }
    return { wetL, wetR };
  }

  reset() {
    this.convolverL.reset();
    this.convolverR.reset();
  }
}
