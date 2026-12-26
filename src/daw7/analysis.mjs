import { clamp, freqToMidi, midiToName } from "./theory.mjs";
export function nextPow2(n) {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}
export function isPow2(n) {
  return n > 0 && (n & (n - 1)) === 0;
}
export function hannWindow(size) {
  const out = new Float64Array(size);
  for (let i = 0; i < size; i++) out[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
  return out;
}
export function hammingWindow(size) {
  const out = new Float64Array(size);
  for (let i = 0; i < size; i++) out[i] = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (size - 1));
  return out;
}
export function blackmanWindow(size) {
  const out = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    const x = (2 * Math.PI * i) / (size - 1);
    out[i] = 0.42 - 0.5 * Math.cos(x) + 0.08 * Math.cos(2 * x);
  }
  return out;
}
export function rectangularWindow(size) {
  return new Float64Array(size).fill(1);
}
export function windowByName(name, size) {
  if (name === "hann") return hannWindow(size);
  if (name === "hamming") return hammingWindow(size);
  if (name === "blackman") return blackmanWindow(size);
  if (name === "rectangular") return rectangularWindow(size);
  throw new RangeError("unknown window: " + name);
}
export function fft(real, imag, inverse = false) {
  const n = real.length;
  if (!isPow2(n)) throw new RangeError("fft size must be power of two");
  if (imag.length !== n) throw new RangeError("real/imag length mismatch");
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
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
  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len *= 2) {
    const angle = (sign * 2 * Math.PI) / len;
    const wRe = Math.cos(angle);
    const wIm = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let curRe = 1;
      let curIm = 0;
      for (let k = 0; k < len / 2; k++) {
        const aRe = real[i + k];
        const aIm = imag[i + k];
        const bRe = real[i + k + len / 2] * curRe - imag[i + k + len / 2] * curIm;
        const bIm = real[i + k + len / 2] * curIm + imag[i + k + len / 2] * curRe;
        real[i + k] = aRe + bRe;
        imag[i + k] = aIm + bIm;
        real[i + k + len / 2] = aRe - bRe;
        imag[i + k + len / 2] = aIm - bIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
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
export function magnitudeSpectrum(buffer, options = {}) {
  const size = options.size || nextPow2(buffer.length);
  const windowName = options.window || "hann";
  const win = windowByName(windowName, Math.min(buffer.length, size));
  const real = new Float64Array(size);
  const imag = new Float64Array(size);
  const count = Math.min(buffer.length, size);
  let windowSum = 0;
  for (let i = 0; i < count; i++) {
    real[i] = buffer[i] * win[i];
    windowSum += win[i];
  }
  fft(real, imag, false);
  const magnitudes = new Float64Array(size / 2 + 1);
  for (let k = 0; k < magnitudes.length; k++) {
    magnitudes[k] = (2 * Math.hypot(real[k], imag[k])) / Math.max(windowSum, 1e-12);
  }
  return magnitudes;
}
export function binFrequency(bin, size, sampleRate) {
  return (bin * sampleRate) / size;
}
export function frequencyBin(freq, size, sampleRate) {
  return (freq * size) / sampleRate;
}
export function parabolicPeak(magnitudes, bin) {
  if (bin <= 0 || bin >= magnitudes.length - 1) return { bin, magnitude: magnitudes[bin] || 0 };
  const a = magnitudes[bin - 1];
  const b = magnitudes[bin];
  const c = magnitudes[bin + 1];
  const denom = a - 2 * b + c;
  if (denom === 0) return { bin, magnitude: b };
  const shift = (0.5 * (a - c)) / denom;
  return { bin: bin + shift, magnitude: b - 0.25 * (a - c) * shift };
}
export function spectralPeaks(buffer, sampleRate, options = {}) {
  const size = options.size || nextPow2(buffer.length);
  const mags = magnitudeSpectrum(buffer, { size, window: options.window });
  const threshold = options.threshold ?? 0.01;
  const maxPeaks = options.maxPeaks ?? 32;
  let peak = 0;
  for (const m of mags) if (m > peak) peak = m;
  const peaks = [];
  for (let k = 2; k < mags.length - 2; k++) {
    if (mags[k] <= mags[k - 1] || mags[k] <= mags[k + 1]) continue;
    if (mags[k] < peak * threshold) continue;
    const refined = parabolicPeak(mags, k);
    peaks.push({
      bin: k,
      freq: binFrequency(refined.bin, size, sampleRate),
      magnitude: refined.magnitude,
      db: 20 * Math.log10(Math.max(refined.magnitude, 1e-12)),
    });
  }
  peaks.sort((a, b) => b.magnitude - a.magnitude);
  return peaks.slice(0, maxPeaks).sort((a, b) => a.freq - b.freq);
}
export function harmonicAnalysis(buffer, sampleRate, fundamentalFreq, options = {}) {
  const harmonics = options.harmonics ?? 16;
  const size = options.size || nextPow2(Math.max(buffer.length, 4096));
  const mags = magnitudeSpectrum(buffer, { size, window: options.window || "hann" });
  const rows = [];
  let fundamentalMag = 0;
  for (let h = 1; h <= harmonics; h++) {
    const freq = fundamentalFreq * h;
    if (freq >= sampleRate / 2) break;
    const center = Math.round(frequencyBin(freq, size, sampleRate));
    let bestBin = center;
    let bestMag = 0;
    for (let k = Math.max(1, center - 2); k <= Math.min(mags.length - 2, center + 2); k++) {
      if (mags[k] > bestMag) {
        bestMag = mags[k];
        bestBin = k;
      }
    }
    const refined = parabolicPeak(mags, bestBin);
    if (h === 1) fundamentalMag = refined.magnitude;
    rows.push({
      harmonic: h,
      freq,
      measuredFreq: binFrequency(refined.bin, size, sampleRate),
      magnitude: refined.magnitude,
      relativeDb: 0,
      relative: 0,
    });
  }
  for (const row of rows) {
    row.relative = fundamentalMag > 0 ? row.magnitude / fundamentalMag : 0;
    row.relativeDb = 20 * Math.log10(Math.max(row.relative, 1e-12));
  }
  return rows;
}
export function totalHarmonicDistortion(buffer, sampleRate, fundamentalFreq) {
  const rows = harmonicAnalysis(buffer, sampleRate, fundamentalFreq, { harmonics: 16 });
  if (!rows.length || rows[0].magnitude === 0) return 0;
  let sum = 0;
  for (let i = 1; i < rows.length; i++) sum += rows[i].magnitude * rows[i].magnitude;
  return Math.sqrt(sum) / rows[0].magnitude;
}
export function oddEvenRatio(buffer, sampleRate, fundamentalFreq) {
  const rows = harmonicAnalysis(buffer, sampleRate, fundamentalFreq, { harmonics: 16 });
  let odd = 0;
  let even = 0;
  for (const row of rows) {
    if (row.harmonic === 1) continue;
    if (row.harmonic % 2 === 1) odd += row.magnitude;
    else even += row.magnitude;
  }
  return even === 0 ? Infinity : odd / even;
}
export function spectralCentroid(buffer, sampleRate) {
  const mags = magnitudeSpectrum(buffer);
  const size = (mags.length - 1) * 2;
  let weighted = 0;
  let total = 0;
  for (let k = 0; k < mags.length; k++) {
    weighted += binFrequency(k, size, sampleRate) * mags[k];
    total += mags[k];
  }
  return total === 0 ? 0 : weighted / total;
}
export function spectralRolloff(buffer, sampleRate, fraction = 0.85) {
  const mags = magnitudeSpectrum(buffer);
  const size = (mags.length - 1) * 2;
  let total = 0;
  for (const m of mags) total += m;
  let cumulative = 0;
  for (let k = 0; k < mags.length; k++) {
    cumulative += mags[k];
    if (cumulative >= total * fraction) return binFrequency(k, size, sampleRate);
  }
  return sampleRate / 2;
}
export function spectralFlatness(buffer) {
  const mags = magnitudeSpectrum(buffer);
  let logSum = 0;
  let sum = 0;
  let count = 0;
  for (let k = 1; k < mags.length; k++) {
    logSum += Math.log(Math.max(mags[k], 1e-12));
    sum += mags[k];
    count++;
  }
  if (count === 0 || sum === 0) return 0;
  const geometric = Math.exp(logSum / count);
  const arithmetic = sum / count;
  return geometric / arithmetic;
}
export function rms(buffer) {
  if (!buffer.length) return 0;
  let sum = 0;
  for (const x of buffer) sum += x * x;
  return Math.sqrt(sum / buffer.length);
}
export function peakAmplitude(buffer) {
  let peak = 0;
  for (const x of buffer) peak = Math.max(peak, Math.abs(x));
  return peak;
}
export function crestFactorDb(buffer) {
  const r = rms(buffer);
  if (r === 0) return 0;
  return 20 * Math.log10(peakAmplitude(buffer) / r);
}
export function dcOffset(buffer) {
  if (!buffer.length) return 0;
  let sum = 0;
  for (const x of buffer) sum += x;
  return sum / buffer.length;
}
export function zeroCrossingRate(buffer, sampleRate) {
  if (buffer.length < 2) return 0;
  let crossings = 0;
  for (let i = 1; i < buffer.length; i++) {
    if ((buffer[i - 1] >= 0 && buffer[i] < 0) || (buffer[i - 1] < 0 && buffer[i] >= 0)) crossings++;
  }
  return (crossings * sampleRate) / buffer.length;
}
export function envelope(buffer, sampleRate, windowMs = 10) {
  const hop = Math.max(1, Math.round((sampleRate * windowMs) / 1000));
  const out = [];
  for (let start = 0; start < buffer.length; start += hop) {
    let sum = 0;
    let count = 0;
    for (let i = start; i < Math.min(buffer.length, start + hop); i++) {
      sum += buffer[i] * buffer[i];
      count++;
    }
    out.push({ time: start / sampleRate, rms: Math.sqrt(sum / Math.max(count, 1)) });
  }
  return out;
}
export function attackTimeMs(buffer, sampleRate) {
  const env = envelope(buffer, sampleRate, 2);
  let peak = 0;
  for (const point of env) peak = Math.max(peak, point.rms);
  if (peak === 0) return 0;
  const low = env.find((p) => p.rms >= peak * 0.1);
  const high = env.find((p) => p.rms >= peak * 0.9);
  if (!low || !high) return 0;
  return Math.max(0, (high.time - low.time) * 1000);
}
export function autocorrelation(buffer, maxLag) {
  const out = new Float64Array(maxLag + 1);
  for (let lag = 0; lag <= maxLag; lag++) {
    let sum = 0;
    const count = buffer.length - lag;
    for (let i = 0; i < count; i++) sum += buffer[i] * buffer[i + lag];
    out[lag] = count > 0 ? sum / count : 0;
  }
  return out;
}
export function estimatePitch(buffer, sampleRate, options = {}) {
  const minFreq = options.minFreq ?? 30;
  const maxFreq = options.maxFreq ?? 2000;
  const minLag = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxLag = Math.min(buffer.length - 2, Math.ceil(sampleRate / minFreq));
  if (maxLag <= minLag) return { freq: 0, confidence: 0, midi: 0, name: "" };
  const corr = autocorrelation(buffer, maxLag);
  const zero = corr[0] || 1e-12;
  let bestLag = minLag;
  let bestValue = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const isPeak = corr[lag] >= corr[lag - 1] && corr[lag] >= corr[lag + 1];
    if (isPeak && corr[lag] > bestValue) {
      bestValue = corr[lag];
      bestLag = lag;
    }
  }
  for (let lag = minLag; lag < bestLag; lag++) {
    const isPeak = corr[lag] >= corr[lag - 1] && corr[lag] >= corr[lag + 1];
    if (isPeak && corr[lag] >= bestValue * 0.92) {
      bestLag = lag;
      bestValue = corr[lag];
      break;
    }
  }
  let shift = 0;
  const a = corr[bestLag - 1];
  const b = corr[bestLag];
  const c = corr[bestLag + 1];
  const denom = a - 2 * b + c;
  if (denom !== 0) shift = (0.5 * (a - c)) / denom;
  const freq = sampleRate / (bestLag + shift);
  const midi = freqToMidi(freq);
  return {
    freq,
    confidence: clamp(bestValue / zero, 0, 1),
    midi,
    name: midiToName(Math.round(midi)),
    centsDeviation: (midi - Math.round(midi)) * 100,
  };
}
export function brightnessIndex(buffer, sampleRate, fundamentalFreq) {
  const centroid = spectralCentroid(buffer, sampleRate);
  return fundamentalFreq > 0 ? centroid / fundamentalFreq : 0;
}
export function describeTimbre(buffer, sampleRate, fundamentalFreq) {
  const harmonics = harmonicAnalysis(buffer, sampleRate, fundamentalFreq, { harmonics: 12 });
  return {
    rms: rms(buffer),
    peak: peakAmplitude(buffer),
    crestDb: crestFactorDb(buffer),
    centroidHz: spectralCentroid(buffer, sampleRate),
    rolloffHz: spectralRolloff(buffer, sampleRate),
    flatness: spectralFlatness(buffer),
    thd: totalHarmonicDistortion(buffer, sampleRate, fundamentalFreq),
    oddEven: oddEvenRatio(buffer, sampleRate, fundamentalFreq),
    harmonics,
    pitch: estimatePitch(buffer, sampleRate),
  };
}
function writeAscii(view, offset, text) {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
}
function readAscii(view, offset, length) {
  let out = "";
  for (let i = 0; i < length; i++) out += String.fromCharCode(view.getUint8(offset + i));
  return out;
}
export function encodeWav(channels, sampleRate, options = {}) {
  const channelList = Array.isArray(channels) && channels[0] instanceof Float32Array ? channels : [channels];
  const numChannels = channelList.length;
  const frames = channelList[0].length;
  const bitDepth = options.bitDepth ?? 16;
  const isFloat = bitDepth === 32;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = numChannels * bytesPerSample;
  const dataBytes = frames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, isFloat ? 3 : 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, dataBytes, true);
  let offset = 44;
  for (let frame = 0; frame < frames; frame++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = clamp(channelList[ch][frame] || 0, -1, 1);
      if (bitDepth === 16) {
        view.setInt16(offset, Math.round(sample * 32767), true);
      } else if (bitDepth === 24) {
        const value = Math.round(sample * 8388607);
        view.setUint8(offset, value & 0xff);
        view.setUint8(offset + 1, (value >> 8) & 0xff);
        view.setUint8(offset + 2, (value >> 16) & 0xff);
      } else if (bitDepth === 32) {
        view.setFloat32(offset, sample, true);
      } else {
        throw new RangeError("unsupported bit depth: " + bitDepth);
      }
      offset += bytesPerSample;
    }
  }
  return new Uint8Array(buffer);
}
export function decodeWav(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (readAscii(view, 0, 4) !== "RIFF" || readAscii(view, 8, 4) !== "WAVE") {
    throw new SyntaxError("not a WAV file");
  }
  let offset = 12;
  let format = null;
  let dataOffset = -1;
  let dataBytes = 0;
  while (offset + 8 <= bytes.length) {
    const id = readAscii(view, offset, 4);
    const size = view.getUint32(offset + 4, true);
    if (id === "fmt ") {
      format = {
        audioFormat: view.getUint16(offset + 8, true),
        channels: view.getUint16(offset + 10, true),
        sampleRate: view.getUint32(offset + 12, true),
        bitsPerSample: view.getUint16(offset + 22, true),
      };
    }
    if (id === "data") {
      dataOffset = offset + 8;
      dataBytes = size;
      break;
    }
    offset += 8 + size + (size % 2);
  }
  if (!format || dataOffset < 0) throw new SyntaxError("missing fmt/data chunk");
  const bytesPerSample = format.bitsPerSample / 8;
  const frames = Math.floor(dataBytes / (bytesPerSample * format.channels));
  const channels = [];
  for (let ch = 0; ch < format.channels; ch++) channels.push(new Float32Array(frames));
  let pos = dataOffset;
  for (let frame = 0; frame < frames; frame++) {
    for (let ch = 0; ch < format.channels; ch++) {
      let sample = 0;
      if (format.bitsPerSample === 16) sample = view.getInt16(pos, true) / 32767;
      else if (format.bitsPerSample === 24) {
        let value = view.getUint8(pos) | (view.getUint8(pos + 1) << 8) | (view.getUint8(pos + 2) << 16);
        if (value & 0x800000) value -= 0x1000000;
        sample = value / 8388607;
      } else if (format.bitsPerSample === 32 && format.audioFormat === 3) {
        sample = view.getFloat32(pos, true);
      } else if (format.bitsPerSample === 8) {
        sample = (view.getUint8(pos) - 128) / 128;
      }
      channels[ch][frame] = sample;
      pos += bytesPerSample;
    }
  }
  return { ...format, frames, duration: frames / format.sampleRate, channels };
}
export function mixToMono(channels) {
  if (!channels.length) return new Float32Array(0);
  const out = new Float32Array(channels[0].length);
  for (const channel of channels) {
    for (let i = 0; i < out.length; i++) out[i] += channel[i] / channels.length;
  }
  return out;
}
export function trimSilence(buffer, threshold = 0.001) {
  let start = 0;
  let end = buffer.length;
  while (start < end && Math.abs(buffer[start]) < threshold) start++;
  while (end > start && Math.abs(buffer[end - 1]) < threshold) end--;
  return buffer.slice(start, end);
}
