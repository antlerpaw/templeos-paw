import {
  TAU,
  Biquad,
  clamp,
  clamp01,
  hannWindow,
  makeRng,
  nextPowerOfTwo,
  peakOf,
  rmsOf,
  secondsToSamples,
  softClipSample,
} from "./util.mjs";
export function fft(real, imag, inverse = false) {
  const n = real.length;
  if (n !== imag.length) {
    throw new Error("fft real/imag length mismatch");
  }
  if (n === 0 || (n & (n - 1)) !== 0) {
    throw new Error("fft size must be a power of two");
  }
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      const tr = real[i];
      real[i] = real[j];
      real[j] = tr;
      const ti = imag[i];
      imag[i] = imag[j];
      imag[j] = ti;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const angleStep = ((inverse ? 1 : -1) * TAU) / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k += 1) {
        const angle = angleStep * k;
        const wr = Math.cos(angle);
        const wi = Math.sin(angle);
        const evenIndex = start + k;
        const oddIndex = start + k + half;
        const or = real[oddIndex] * wr - imag[oddIndex] * wi;
        const oi = real[oddIndex] * wi + imag[oddIndex] * wr;
        real[oddIndex] = real[evenIndex] - or;
        imag[oddIndex] = imag[evenIndex] - oi;
        real[evenIndex] += or;
        imag[evenIndex] += oi;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i += 1) {
      real[i] /= n;
      imag[i] /= n;
    }
  }
  return {
    real,
    imag,
  };
}
export function magnitudeSpectrum(buffer, options = {}) {
  const size = options.fftSize ?? nextPowerOfTwo(Math.max(buffer.length, 2));
  const real = new Float64Array(size);
  const imag = new Float64Array(size);
  const window = options.window === "none" ? null : hannWindow(Math.min(buffer.length, size));
  const count = Math.min(buffer.length, size);
  let windowSum = 0;
  for (let i = 0; i < count; i += 1) {
    const w = window ? window[i] : 1;
    real[i] = buffer[i] * w;
    windowSum += w;
  }
  fft(real, imag, false);
  const magnitudes = new Float64Array(size / 2);
  const scale = windowSum > 0 ? 2 / windowSum : 2 / size;
  for (let i = 0; i < magnitudes.length; i += 1) {
    magnitudes[i] = Math.hypot(real[i], imag[i]) * scale;
  }
  return magnitudes;
}
export function peakFrequency(buffer, sampleRate, options = {}) {
  const magnitudes = magnitudeSpectrum(buffer, options);
  const minBin = Math.max(1, Math.floor(((options.minFreq ?? 20) / sampleRate) * magnitudes.length * 2));
  const maxBin = Math.min(magnitudes.length - 2, Math.ceil(((options.maxFreq ?? sampleRate / 2) / sampleRate) * magnitudes.length * 2));
  let bestBin = minBin;
  let bestMag = -1;
  for (let bin = minBin; bin <= maxBin; bin += 1) {
    if (magnitudes[bin] > bestMag) {
      bestMag = magnitudes[bin];
      bestBin = bin;
    }
  }
  const left = magnitudes[bestBin - 1] || bestMag;
  const center = magnitudes[bestBin];
  const right = magnitudes[bestBin + 1] || bestMag;
  const denominator = left - 2 * center + right;
  let offset = 0;
  if (denominator !== 0) {
    offset = 0.5 * (left - right) / denominator;
  }
  const fftSize = magnitudes.length * 2;
  return {
    freq: ((bestBin + offset) * sampleRate) / fftSize,
    bin: bestBin,
    magnitude: bestMag,
    binWidthHz: sampleRate / fftSize,
  };
}
export function harmonicMagnitudes(buffer, sampleRate, fundamentalFreq, maxHarmonic = 12) {
  const magnitudes = magnitudeSpectrum(buffer, {
    fftSize: nextPowerOfTwo(Math.max(buffer.length, 8192)),
  });
  const fftSize = magnitudes.length * 2;
  const rows = [];
  for (let h = 1; h <= maxHarmonic; h += 1) {
    const freq = fundamentalFreq * h;
    if (freq >= sampleRate / 2) {
      break;
    }
    const exactBin = (freq * fftSize) / sampleRate;
    const bin = Math.round(exactBin);
    let best = 0;
    for (let b = Math.max(1, bin - 2); b <= Math.min(magnitudes.length - 1, bin + 2); b += 1) {
      if (magnitudes[b] > best) {
        best = magnitudes[b];
      }
    }
    rows.push({
      harmonic: h,
      freq,
      magnitude: best,
    });
  }
  const fundamental = rows.length > 0 ? rows[0].magnitude : 0;
  for (const row of rows) {
    row.relativeDb = fundamental > 0 && row.magnitude > 0 ? 20 * Math.log10(row.magnitude / fundamental) : -Infinity;
    row.relative = fundamental > 0 ? row.magnitude / fundamental : 0;
  }
  return rows;
}
export function totalHarmonicDistortion(buffer, sampleRate, fundamentalFreq, maxHarmonic = 16) {
  const rows = harmonicMagnitudes(buffer, sampleRate, fundamentalFreq, maxHarmonic);
  if (rows.length < 2 || rows[0].magnitude <= 0) {
    return {
      thd: 0,
      thdPercent: 0,
      thdDb: -Infinity,
      harmonics: rows,
    };
  }
  let sumSquares = 0;
  for (let i = 1; i < rows.length; i += 1) {
    sumSquares += rows[i].magnitude * rows[i].magnitude;
  }
  const thd = Math.sqrt(sumSquares) / rows[0].magnitude;
  return {
    thd,
    thdPercent: thd * 100,
    thdDb: 20 * Math.log10(Math.max(thd, 1e-12)),
    harmonics: rows,
  };
}
export function spectralCentroid(buffer, sampleRate) {
  const magnitudes = magnitudeSpectrum(buffer);
  const fftSize = magnitudes.length * 2;
  let weighted = 0;
  let total = 0;
  for (let bin = 1; bin < magnitudes.length; bin += 1) {
    const freq = (bin * sampleRate) / fftSize;
    weighted += freq * magnitudes[bin];
    total += magnitudes[bin];
  }
  return total > 0 ? weighted / total : 0;
}
export function spectralFlatness(buffer) {
  const magnitudes = magnitudeSpectrum(buffer);
  let logSum = 0;
  let sum = 0;
  let count = 0;
  for (let bin = 1; bin < magnitudes.length; bin += 1) {
    const mag = Math.max(magnitudes[bin], 1e-12);
    logSum += Math.log(mag);
    sum += mag;
    count += 1;
  }
  if (count === 0 || sum === 0) {
    return 0;
  }
  const geometric = Math.exp(logSum / count);
  const arithmetic = sum / count;
  return geometric / arithmetic;
}
export function zeroCrossingRate(buffer, sampleRate) {
  if (buffer.length < 2) {
    return 0;
  }
  let crossings = 0;
  for (let i = 1; i < buffer.length; i += 1) {
    if ((buffer[i - 1] >= 0 && buffer[i] < 0) || (buffer[i - 1] < 0 && buffer[i] >= 0)) {
      crossings += 1;
    }
  }
  return crossings / (buffer.length / sampleRate);
}
export function analyzeBuffer(buffer, sampleRate, options = {}) {
  const peak = peakOf(buffer);
  const rms = rmsOf(buffer);
  const peakInfo = peakFrequency(buffer, sampleRate, options);
  const fundamental = options.fundamentalFreq ?? peakInfo.freq;
  const thdInfo = totalHarmonicDistortion(buffer, sampleRate, fundamental, options.maxHarmonic ?? 16);
  return {
    sampleRate,
    samples: buffer.length,
    durationSeconds: buffer.length / sampleRate,
    peak,
    peakDb: 20 * Math.log10(Math.max(peak, 1e-12)),
    rms,
    rmsDb: 20 * Math.log10(Math.max(rms, 1e-12)),
    crestFactorDb: 20 * Math.log10(Math.max(peak, 1e-12) / Math.max(rms, 1e-12)),
    peakFrequency: peakInfo.freq,
    peakMagnitude: peakInfo.magnitude,
    spectralCentroidHz: spectralCentroid(buffer, sampleRate),
    spectralFlatness: spectralFlatness(buffer),
    zeroCrossingRateHz: zeroCrossingRate(buffer, sampleRate),
    thd: thdInfo.thd,
    thdPercent: thdInfo.thdPercent,
    thdDb: thdInfo.thdDb,
    harmonics: thdInfo.harmonics,
  };
}
export function convolveDirect(signal, impulse) {
  const outLength = signal.length + impulse.length - 1;
  const out = new Float32Array(Math.max(outLength, 0));
  for (let i = 0; i < signal.length; i += 1) {
    if (signal[i] === 0) {
      continue;
    }
    for (let j = 0; j < impulse.length; j += 1) {
      out[i + j] += signal[i] * impulse[j];
    }
  }
  return out;
}
export function convolveFFT(signal, impulse) {
  if (signal.length === 0 || impulse.length === 0) {
    return new Float32Array(0);
  }
  const outLength = signal.length + impulse.length - 1;
  const size = nextPowerOfTwo(outLength);
  const sr = new Float64Array(size);
  const si = new Float64Array(size);
  const ir = new Float64Array(size);
  const ii = new Float64Array(size);
  for (let i = 0; i < signal.length; i += 1) {
    sr[i] = signal[i];
  }
  for (let i = 0; i < impulse.length; i += 1) {
    ir[i] = impulse[i];
  }
  fft(sr, si, false);
  fft(ir, ii, false);
  for (let i = 0; i < size; i += 1) {
    const real = sr[i] * ir[i] - si[i] * ii[i];
    const imag = sr[i] * ii[i] + si[i] * ir[i];
    sr[i] = real;
    si[i] = imag;
  }
  fft(sr, si, true);
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i += 1) {
    out[i] = sr[i];
  }
  return out;
}
export function generateHallIR(options = {}) {
  const sampleRate = options.sampleRate ?? 44100;
  const durationSeconds = options.durationSeconds ?? 2.8;
  const rt60 = options.rt60 ?? durationSeconds;
  const channels = options.channels ?? 2;
  const seed = options.seed ?? 42;
  const predelaySeconds = options.predelaySeconds ?? 0.018;
  const damping = clamp01(options.damping ?? 0.55);
  const earlyLevel = options.earlyLevel ?? 0.5;
  const length = secondsToSamples(durationSeconds, sampleRate);
  const predelay = secondsToSamples(predelaySeconds, sampleRate);
  const result = [];
  for (let channel = 0; channel < channels; channel += 1) {
    const rng = makeRng((seed + channel * 7919) >>> 0);
    const ir = new Float32Array(length);
    const lowpass = new Biquad(sampleRate).lowpass(9000 - damping * 5200, 0.5);
    const highpass = new Biquad(sampleRate).highpass(90, 0.5);
    let smooth = 0;
    const smoothing = 0.12 + damping * 0.55;
    for (let i = predelay; i < length; i += 1) {
      const time = (i - predelay) / sampleRate;
      const decay = Math.pow(10, (-3 * time) / Math.max(rt60, 0.05));
      const buildUp = 1 - Math.exp(-time / 0.045);
      const noise = rng.gaussian() * 0.55;
      smooth += (noise - smooth) * (1 - smoothing);
      const mixed = noise * (1 - damping * 0.55) + smooth * damping * 0.9;
      ir[i] = highpass.process(lowpass.process(mixed)) * decay * buildUp;
    }
    const earlyTimes = [0.011, 0.019, 0.027, 0.038, 0.052, 0.071, 0.094];
    for (let e = 0; e < earlyTimes.length; e += 1) {
      const index = predelay + secondsToSamples(earlyTimes[e] * (1 + channel * 0.07), sampleRate);
      if (index < length) {
        const sign = e % 2 === 0 ? 1 : -1;
        ir[index] += sign * earlyLevel * Math.pow(0.72, e) * 0.55;
        if (index + 1 < length) {
          ir[index + 1] += sign * earlyLevel * Math.pow(0.72, e) * 0.22;
        }
      }
    }
    const peak = peakOf(ir);
    if (peak > 0) {
      const target = options.peak ?? 0.65;
      for (let i = 0; i < length; i += 1) {
        ir[i] = (ir[i] / peak) * target;
      }
    }
    result.push(ir);
  }
  return {
    sampleRate,
    durationSeconds,
    rt60,
    channels: result,
  };
}
export const HALL_PRESETS = {
  chapel: {
    durationSeconds: 1.6,
    rt60: 1.5,
    damping: 0.62,
    predelaySeconds: 0.012,
  },
  cathedral: {
    durationSeconds: 4.5,
    rt60: 4.2,
    damping: 0.48,
    predelaySeconds: 0.028,
  },
  concertHall: {
    durationSeconds: 2.8,
    rt60: 2.6,
    damping: 0.55,
    predelaySeconds: 0.018,
  },
  chamber: {
    durationSeconds: 1.1,
    rt60: 1.0,
    damping: 0.7,
    predelaySeconds: 0.008,
  },
  crypt: {
    durationSeconds: 3.4,
    rt60: 3.1,
    damping: 0.38,
    predelaySeconds: 0.022,
  },
};
export function generateHallPreset(name, options = {}) {
  const preset = HALL_PRESETS[name];
  if (!preset) {
    throw new Error("unknown hall preset: " + name);
  }
  return generateHallIR({
    ...preset,
    ...options,
  });
}
export function applyReverb(channels, ir, options = {}) {
  const wet = clamp01(options.wet ?? 0.32);
  const dry = options.dry ?? 1 - wet * 0.55;
  const irChannels = ir.channels ?? ir;
  const outChannels = [];
  for (let ch = 0; ch < channels.length; ch += 1) {
    const irChannel = irChannels[Math.min(ch, irChannels.length - 1)];
    const wetSignal = convolveFFT(channels[ch], irChannel);
    const outLength = options.keepTail === false ? channels[ch].length : wetSignal.length;
    const out = new Float32Array(outLength);
    for (let i = 0; i < outLength; i += 1) {
      const drySample = i < channels[ch].length ? channels[ch][i] * dry : 0;
      const wetSample = i < wetSignal.length ? wetSignal[i] * wet : 0;
      out[i] = drySample + wetSample;
    }
    outChannels.push(out);
  }
  return outChannels;
}
export class Mixer {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate ?? 44100;
    this.masterGain = options.masterGain ?? 0.9;
    this.limiterThreshold = options.limiterThreshold ?? 0.96;
    this.channels = new Map();
  }
  addChannel(name, options = {}) {
    this.channels.set(name, {
      name,
      gain: options.gain ?? 1,
      pan: clamp(options.pan ?? 0, -1, 1),
      mute: options.mute ?? false,
      solo: options.solo ?? false,
      eq: options.eq ?? null,
    });
    return this.channels.get(name);
  }
  setGain(name, gain) {
    this.requireChannel(name).gain = gain;
  }
  setPan(name, pan) {
    this.requireChannel(name).pan = clamp(pan, -1, 1);
  }
  setMute(name, mute) {
    this.requireChannel(name).mute = Boolean(mute);
  }
  setSolo(name, solo) {
    this.requireChannel(name).solo = Boolean(solo);
  }
  requireChannel(name) {
    const channel = this.channels.get(name);
    if (!channel) {
      throw new Error("unknown mixer channel: " + name);
    }
    return channel;
  }
  panGains(pan) {
    const angle = ((clamp(pan, -1, 1) + 1) * Math.PI) / 4;
    return {
      left: Math.cos(angle),
      right: Math.sin(angle),
    };
  }
  mix(buffersByName, options = {}) {
    const entries = Object.entries(buffersByName);
    let length = 0;
    for (const [, buffer] of entries) {
      const monoLength = Array.isArray(buffer) ? buffer[0].length : buffer.length;
      if (monoLength > length) {
        length = monoLength;
      }
    }
    if (options.lengthSamples) {
      length = options.lengthSamples;
    }
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    const anySolo = [...this.channels.values()].some((channel) => channel.solo);
    for (const [name, buffer] of entries) {
      if (!this.channels.has(name)) {
        this.addChannel(name);
      }
      const channel = this.channels.get(name);
      if (channel.mute) {
        continue;
      }
      if (anySolo && !channel.solo) {
        continue;
      }
      const isStereo = Array.isArray(buffer);
      const sourceLeft = isStereo ? buffer[0] : buffer;
      const sourceRight = isStereo ? buffer[1] ?? buffer[0] : buffer;
      const eqLeft = channel.eq ? this.applyEq(sourceLeft, channel.eq) : sourceLeft;
      const eqRight = channel.eq ? this.applyEq(sourceRight, channel.eq) : sourceRight;
      const gains = this.panGains(channel.pan);
      const count = Math.min(length, eqLeft.length);
      for (let i = 0; i < count; i += 1) {
        left[i] += eqLeft[i] * channel.gain * gains.left;
        right[i] += eqRight[i] * channel.gain * gains.right;
      }
    }
    for (let i = 0; i < length; i += 1) {
      left[i] = this.limitSample(left[i] * this.masterGain);
      right[i] = this.limitSample(right[i] * this.masterGain);
    }
    return [left, right];
  }
  applyEq(buffer, eq) {
    let current = buffer;
    if (eq.highpassHz) {
      current = new Biquad(this.sampleRate).highpass(eq.highpassHz, 0.7071).processBuffer(current);
    }
    if (eq.lowShelfDb) {
      current = new Biquad(this.sampleRate).lowshelf(eq.lowShelfHz ?? 180, 0.8, eq.lowShelfDb).processBuffer(current);
    }
    if (eq.presenceDb) {
      current = new Biquad(this.sampleRate).peaking(eq.presenceHz ?? 3200, 0.9, eq.presenceDb).processBuffer(current);
    }
    if (eq.highShelfDb) {
      current = new Biquad(this.sampleRate).highshelf(eq.highShelfHz ?? 7500, 0.8, eq.highShelfDb).processBuffer(current);
    }
    if (eq.lowpassHz) {
      current = new Biquad(this.sampleRate).lowpass(eq.lowpassHz, 0.7071).processBuffer(current);
    }
    return current;
  }
  limitSample(sample) {
    const threshold = this.limiterThreshold;
    const magnitude = Math.abs(sample);
    if (magnitude <= threshold) {
      return sample;
    }
    const excess = magnitude - threshold;
    const compressed = threshold + (1 - threshold) * Math.tanh(excess / Math.max(1 - threshold, 0.01));
    return Math.sign(sample) * Math.min(compressed, 0.999);
  }
  snapshot() {
    return {
      masterGain: this.masterGain,
      limiterThreshold: this.limiterThreshold,
      channels: [...this.channels.values()].map((channel) => ({ ...channel })),
    };
  }
}
export function mixMono(buffers, gains = []) {
  let length = 0;
  for (const buffer of buffers) {
    if (buffer.length > length) {
      length = buffer.length;
    }
  }
  const out = new Float32Array(length);
  for (let b = 0; b < buffers.length; b += 1) {
    const gain = gains[b] ?? 1;
    for (let i = 0; i < buffers[b].length; i += 1) {
      out[i] += buffers[b][i] * gain;
    }
  }
  return out;
}
export function stereoFromMono(buffer, pan = 0) {
  const angle = ((clamp(pan, -1, 1) + 1) * Math.PI) / 4;
  const leftGain = Math.cos(angle);
  const rightGain = Math.sin(angle);
  const left = new Float32Array(buffer.length);
  const right = new Float32Array(buffer.length);
  for (let i = 0; i < buffer.length; i += 1) {
    left[i] = buffer[i] * leftGain;
    right[i] = buffer[i] * rightGain;
  }
  return [left, right];
}
export function applySoftClip(channels, drive = 1.4) {
  return channels.map((channel) => {
    const out = new Float32Array(channel.length);
    for (let i = 0; i < channel.length; i += 1) {
      out[i] = softClipSample(channel[i], drive);
    }
    return out;
  });
}
export function stereoWidth(channels, width = 1) {
  const [left, right] = channels;
  const length = Math.min(left.length, right.length);
  const outLeft = new Float32Array(length);
  const outRight = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const mid = (left[i] + right[i]) * 0.5;
    const side = (left[i] - right[i]) * 0.5;
    outLeft[i] = mid + side * width;
    outRight[i] = mid - side * width;
  }
  return [outLeft, outRight];
}
