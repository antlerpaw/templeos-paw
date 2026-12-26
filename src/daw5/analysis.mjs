import { TAU, clamp, isPowerOfTwo, nextPowerOfTwo } from "./core.mjs";
export function rms(buffer) {
  if (!buffer.length) return 0;
  let sum = 0;
  for (let i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
  return Math.sqrt(sum / buffer.length);
}
export function peak(buffer) {
  let max = 0;
  for (let i = 0; i < buffer.length; i++) max = Math.max(max, Math.abs(buffer[i]));
  return max;
}
export function peakIndex(buffer) {
  let max = 0;
  let index = 0;
  for (let i = 0; i < buffer.length; i++) {
    if (Math.abs(buffer[i]) > max) {
      max = Math.abs(buffer[i]);
      index = i;
    }
  }
  return index;
}
export function mean(buffer) {
  if (!buffer.length) return 0;
  let sum = 0;
  for (let i = 0; i < buffer.length; i++) sum += buffer[i];
  return sum / buffer.length;
}
export function dcOffset(buffer) {
  return mean(buffer);
}
export function crestFactor(buffer) {
  const r = rms(buffer);
  return r > 0 ? peak(buffer) / r : 0;
}
export function isSilent(buffer, threshold = 1e-5) {
  return peak(buffer) < threshold;
}
export function countClipped(buffer, threshold = 0.999) {
  let count = 0;
  for (let i = 0; i < buffer.length; i++) if (Math.abs(buffer[i]) >= threshold) count += 1;
  return count;
}
export function zeroCrossingRate(buffer) {
  if (buffer.length < 2) return 0;
  let crossings = 0;
  for (let i = 1; i < buffer.length; i++) {
    if ((buffer[i - 1] < 0 && buffer[i] >= 0) || (buffer[i - 1] >= 0 && buffer[i] < 0)) crossings += 1;
  }
  return crossings / buffer.length;
}
export function estimateFrequencyZeroCrossing(buffer, sampleRate) {
  if (buffer.length < 2) return 0;
  let crossings = 0;
  let first = -1;
  let last = -1;
  for (let i = 1; i < buffer.length; i++) {
    if (buffer[i - 1] < 0 && buffer[i] >= 0) {
      const frac = -buffer[i - 1] / (buffer[i] - buffer[i - 1] || 1);
      const position = i - 1 + frac;
      if (first < 0) first = position;
      last = position;
      crossings += 1;
    }
  }
  if (crossings < 2 || last <= first) return 0;
  return ((crossings - 1) * sampleRate) / (last - first);
}
export function autocorrelationPitch(buffer, sampleRate, minFreq = 40, maxFreq = 1200) {
  const minLag = Math.floor(sampleRate / maxFreq);
  const maxLag = Math.min(buffer.length - 1, Math.ceil(sampleRate / minFreq));
  let bestLag = 0;
  let bestValue = -Infinity;
  const energy = rms(buffer);
  if (energy < 1e-6) return 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    const count = buffer.length - lag;
    for (let i = 0; i < count; i++) sum += buffer[i] * buffer[i + lag];
    const normalized = sum / count;
    if (normalized > bestValue) {
      bestValue = normalized;
      bestLag = lag;
    }
  }
  return bestLag > 0 ? sampleRate / bestLag : 0;
}
export function applyWindow(buffer, window = "hann") {
  const out = new Float32Array(buffer.length);
  for (let i = 0; i < buffer.length; i++) {
    let gain = 1;
    const phase = buffer.length > 1 ? i / (buffer.length - 1) : 0;
    if (window === "hann") gain = 0.5 - 0.5 * Math.cos(TAU * phase);
    else if (window === "hamming") gain = 0.54 - 0.46 * Math.cos(TAU * phase);
    else if (window === "blackman") {
      gain = 0.42 - 0.5 * Math.cos(TAU * phase) + 0.08 * Math.cos(2 * TAU * phase);
    } else if (window !== "rect") throw new RangeError(`unknown window: ${window}`);
    out[i] = buffer[i] * gain;
  }
  return out;
}
export function fft(realInput, imagInput = null) {
  const n = realInput.length;
  if (!isPowerOfTwo(n)) throw new RangeError("fft size must be a power of two");
  const real = Float64Array.from(realInput);
  const imag = imagInput ? Float64Array.from(imagInput) : new Float64Array(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tmpR = real[i];
      real[i] = real[j];
      real[j] = tmpR;
      const tmpI = imag[i];
      imag[i] = imag[j];
      imag[j] = tmpI;
    }
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    const angleStep = (-TAU / size);
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const angle = angleStep * k;
        const wr = Math.cos(angle);
        const wi = Math.sin(angle);
        const evenIndex = start + k;
        const oddIndex = start + k + half;
        const oddReal = real[oddIndex] * wr - imag[oddIndex] * wi;
        const oddImag = real[oddIndex] * wi + imag[oddIndex] * wr;
        real[oddIndex] = real[evenIndex] - oddReal;
        imag[oddIndex] = imag[evenIndex] - oddImag;
        real[evenIndex] += oddReal;
        imag[evenIndex] += oddImag;
      }
    }
  }
  return { real, imag };
}
export function magnitudeSpectrum(buffer, options = {}) {
  const size = options.size ?? nextPowerOfTwo(buffer.length);
  if (!isPowerOfTwo(size)) throw new RangeError("spectrum size must be a power of two");
  const windowed = applyWindow(buffer.subarray(0, Math.min(buffer.length, size)), options.window ?? "hann");
  const padded = new Float32Array(size);
  padded.set(windowed);
  const { real, imag } = fft(padded);
  const magnitudes = new Float32Array(size / 2);
  for (let i = 0; i < size / 2; i++) {
    magnitudes[i] = Math.sqrt(real[i] * real[i] + imag[i] * imag[i]) / (size / 2);
  }
  return magnitudes;
}
export function spectralPeakFrequency(buffer, sampleRate, options = {}) {
  const magnitudes = magnitudeSpectrum(buffer, options);
  const size = magnitudes.length * 2;
  let bestBin = 1;
  for (let i = 1; i < magnitudes.length; i++) {
    if (magnitudes[i] > magnitudes[bestBin]) bestBin = i;
  }
  const alpha = magnitudes[bestBin - 1] ?? 0;
  const beta = magnitudes[bestBin];
  const gamma = magnitudes[bestBin + 1] ?? 0;
  const denominator = alpha - 2 * beta + gamma;
  const offset = denominator !== 0 ? 0.5 * (alpha - gamma) / denominator : 0;
  return ((bestBin + clamp(offset, -0.5, 0.5)) * sampleRate) / size;
}
export function spectralCentroid(buffer, sampleRate, options = {}) {
  const magnitudes = magnitudeSpectrum(buffer, options);
  const size = magnitudes.length * 2;
  let weighted = 0;
  let total = 0;
  for (let i = 0; i < magnitudes.length; i++) {
    const freq = (i * sampleRate) / size;
    weighted += freq * magnitudes[i];
    total += magnitudes[i];
  }
  return total > 0 ? weighted / total : 0;
}
export function harmonicMagnitudes(buffer, sampleRate, fundamental, harmonics = 8) {
  const magnitudes = magnitudeSpectrum(buffer, { size: nextPowerOfTwo(buffer.length), window: "hann" });
  const size = magnitudes.length * 2;
  const result = [];
  for (let h = 1; h <= harmonics; h++) {
    const bin = Math.round((fundamental * h * size) / sampleRate);
    let best = 0;
    for (let offset = -1; offset <= 1; offset++) {
      const index = bin + offset;
      if (index >= 0 && index < magnitudes.length) best = Math.max(best, magnitudes[index]);
    }
    result.push(best);
  }
  return result;
}
export function totalHarmonicDistortion(buffer, sampleRate, fundamental = null) {
  const freq = fundamental ?? spectralPeakFrequency(buffer, sampleRate);
  if (!(freq > 0)) return 0;
  const harmonics = harmonicMagnitudes(buffer, sampleRate, freq, 10);
  const fundamentalMag = harmonics[0];
  if (fundamentalMag <= 0) return 0;
  let harmonicPower = 0;
  for (let i = 1; i < harmonics.length; i++) harmonicPower += harmonics[i] * harmonics[i];
  return Math.sqrt(harmonicPower) / fundamentalMag;
}
export function analyzeBuffer(buffer, sampleRate = 44100) {
  const peakValue = peak(buffer);
  const rmsValue = rms(buffer);
  return {
    samples: buffer.length,
    duration: buffer.length / sampleRate,
    sampleRate,
    peak: peakValue,
    peakDb: peakValue > 0 ? 20 * Math.log10(peakValue) : -Infinity,
    rms: rmsValue,
    rmsDb: rmsValue > 0 ? 20 * Math.log10(rmsValue) : -Infinity,
    dc: dcOffset(buffer),
    crestFactor: crestFactor(buffer),
    clippedSamples: countClipped(buffer),
    zeroCrossingRate: zeroCrossingRate(buffer),
    estimatedFrequency: estimateFrequencyZeroCrossing(buffer, sampleRate),
    spectralPeak: buffer.length >= 64 ? spectralPeakFrequency(buffer, sampleRate) : 0,
    spectralCentroid: buffer.length >= 64 ? spectralCentroid(buffer, sampleRate) : 0,
    silent: isSilent(buffer),
  };
}
export function normalizeBuffer(buffer, targetPeak = 0.95) {
  const current = peak(buffer);
  const out = new Float32Array(buffer.length);
  if (current === 0) return out;
  const gain = targetPeak / current;
  for (let i = 0; i < buffer.length; i++) out[i] = buffer[i] * gain;
  return out;
}
export function fadeInOut(buffer, fadeSeconds, sampleRate) {
  const out = Float32Array.from(buffer);
  const fadeSamples = Math.min(Math.floor(out.length / 2), Math.round(fadeSeconds * sampleRate));
  for (let i = 0; i < fadeSamples; i++) {
    const gain = i / Math.max(1, fadeSamples);
    out[i] *= gain;
    out[out.length - 1 - i] *= gain;
  }
  return out;
}
export function trimSilence(buffer, threshold = 0.001) {
  let start = 0;
  let end = buffer.length;
  while (start < end && Math.abs(buffer[start]) < threshold) start += 1;
  while (end > start && Math.abs(buffer[end - 1]) < threshold) end -= 1;
  return buffer.slice(start, end);
}
export function mixBuffers(buffers, gains = null) {
  const length = Math.max(0, ...buffers.map((b) => b.length));
  const out = new Float32Array(length);
  buffers.forEach((buffer, index) => {
    const gain = gains ? gains[index] ?? 1 : 1;
    for (let i = 0; i < buffer.length; i++) out[i] += buffer[i] * gain;
  });
  return out;
}
export function renderOffline(graph, options = {}) {
  const buffer = graph.render({
    seconds: options.seconds ?? 1,
    blockSize: options.blockSize ?? 128,
    sampleRate: options.sampleRate ?? graph.sampleRate,
    onBlock: options.onBlock,
  });
  let result = buffer;
  if (options.fade) result = fadeInOut(result, options.fade, graph.sampleRate);
  if (options.normalize) result = normalizeBuffer(result, options.normalize === true ? 0.95 : options.normalize);
  return result;
}
export function encodeWav(channels, sampleRate = 44100, options = {}) {
  const channelArrays = Array.isArray(channels) ? channels : [channels];
  const numChannels = channelArrays.length;
  const frames = channelArrays[0].length;
  const bitsPerSample = options.bitsPerSample ?? 16;
  if (![16, 24, 32].includes(bitsPerSample)) throw new RangeError("bitsPerSample must be 16, 24 or 32");
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = frames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeString = (offset, text) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeString(36, "data");
  view.setUint32(40, dataSize, true);
  let offset = 44;
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < numChannels; channel++) {
      const sample = clamp(channelArrays[channel][frame] ?? 0, -1, 1);
      if (bitsPerSample === 16) {
        view.setInt16(offset, Math.round(sample * 32767), true);
      } else if (bitsPerSample === 24) {
        const value = Math.round(sample * 8388607);
        view.setUint8(offset, value & 0xff);
        view.setUint8(offset + 1, (value >> 8) & 0xff);
        view.setUint8(offset + 2, (value >> 16) & 0xff);
      } else {
        view.setInt32(offset, Math.round(sample * 2147483647), true);
      }
      offset += bytesPerSample;
    }
  }
  return new Uint8Array(buffer);
}
export function decodeWav(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const readString = (offset, length) => {
    let text = "";
    for (let i = 0; i < length; i++) text += String.fromCharCode(view.getUint8(offset + i));
    return text;
  };
  if (readString(0, 4) !== "RIFF" || readString(8, 4) !== "WAVE") {
    throw new Error("not a WAV file");
  }
  const audioFormat = view.getUint16(20, true);
  const numChannels = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const bitsPerSample = view.getUint16(34, true);
  let offset = 12;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= bytes.length) {
    const chunkId = readString(offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === "data") {
      dataOffset = offset + 8;
      dataSize = chunkSize;
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }
  if (dataOffset < 0) throw new Error("WAV has no data chunk");
  const bytesPerSample = bitsPerSample / 8;
  const frames = Math.floor(dataSize / (numChannels * bytesPerSample));
  const channels = [];
  for (let ch = 0; ch < numChannels; ch++) channels.push(new Float32Array(frames));
  let cursor = dataOffset;
  for (let frame = 0; frame < frames; frame++) {
    for (let ch = 0; ch < numChannels; ch++) {
      let value = 0;
      if (bitsPerSample === 16) value = view.getInt16(cursor, true) / 32767;
      else if (bitsPerSample === 24) {
        let raw = view.getUint8(cursor) | (view.getUint8(cursor + 1) << 8) | (view.getUint8(cursor + 2) << 16);
        if (raw & 0x800000) raw -= 0x1000000;
        value = raw / 8388607;
      } else if (bitsPerSample === 32) value = view.getInt32(cursor, true) / 2147483647;
      channels[ch][frame] = value;
      cursor += bytesPerSample;
    }
  }
  return { audioFormat, numChannels, sampleRate, bitsPerSample, frames, channels };
}
export function sineBuffer(freq, seconds, sampleRate = 44100, amplitude = 0.8) {
  const length = Math.round(seconds * sampleRate);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) out[i] = Math.sin((TAU * freq * i) / sampleRate) * amplitude;
  return out;
}
