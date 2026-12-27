import { autocorrelationPitch, clamp, goertzel, linToDb, mean, peak, rfftMagnitude, rms } from './dsp.mjs';
function writeAscii(view, offset, text) {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
}
function readAscii(view, offset, length) {
  let text = '';
  for (let i = 0; i < length; i++) text += String.fromCharCode(view.getUint8(offset + i));
  return text;
}
export function interleave(left, right) {
  const n = Math.min(left.length, right.length);
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    out[i * 2] = left[i];
    out[i * 2 + 1] = right[i];
  }
  return out;
}
export function deinterleave(interleaved, channels = 2) {
  const frames = Math.floor(interleaved.length / channels);
  const out = [];
  for (let c = 0; c < channels; c++) out.push(new Float32Array(frames));
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) out[c][i] = interleaved[i * channels + c];
  }
  return out;
}
export function encodeWav(channels, sampleRate = 48000, options = {}) {
  const bitsPerSample = options.bitsPerSample || 16;
  const format = options.float ? 3 : 1;
  const channelCount = channels.length;
  const frames = channels[0]?.length || 0;
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = channelCount * bytesPerSample;
  const dataSize = frames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, format, true);
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);
  let offset = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channelCount; c++) {
      const sample = clamp(channels[c][i] || 0, -1, 1);
      if (format === 3 && bitsPerSample === 32) {
        view.setFloat32(offset, sample, true);
        offset += 4;
      } else if (bitsPerSample === 16) {
        view.setInt16(offset, Math.round(sample * 32767), true);
        offset += 2;
      } else if (bitsPerSample === 24) {
        const value = Math.round(sample * 8388607);
        view.setUint8(offset, value & 0xff);
        view.setUint8(offset + 1, (value >> 8) & 0xff);
        view.setUint8(offset + 2, (value >> 16) & 0xff);
        offset += 3;
      } else if (bitsPerSample === 8) {
        view.setUint8(offset, Math.round((sample + 1) * 127.5));
        offset += 1;
      } else if (bitsPerSample === 32) {
        view.setInt32(offset, Math.round(sample * 2147483647), true);
        offset += 4;
      } else {
        throw new Error(`unsupported WAV bit depth ${bitsPerSample}`);
      }
    }
  }
  return new Uint8Array(buffer);
}
export function decodeWav(bytesInput) {
  const bytes = bytesInput instanceof Uint8Array ? bytesInput : new Uint8Array(bytesInput);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (readAscii(view, 0, 4) !== 'RIFF' || readAscii(view, 8, 4) !== 'WAVE') {
    throw new Error('not a WAV file');
  }
  let offset = 12;
  let format = 1;
  let channelCount = 1;
  let sampleRate = 48000;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= bytes.length) {
    const chunkId = readAscii(view, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkStart = offset + 8;
    if (chunkId === 'fmt ') {
      format = view.getUint16(chunkStart, true);
      channelCount = view.getUint16(chunkStart + 2, true);
      sampleRate = view.getUint32(chunkStart + 4, true);
      bitsPerSample = view.getUint16(chunkStart + 14, true);
    } else if (chunkId === 'data') {
      dataOffset = chunkStart;
      dataSize = Math.min(chunkSize, bytes.length - chunkStart);
      break;
    }
    offset = chunkStart + chunkSize + (chunkSize % 2);
  }
  if (dataOffset < 0) throw new Error('WAV data chunk not found');
  const bytesPerSample = bitsPerSample / 8;
  const frames = Math.floor(dataSize / (channelCount * bytesPerSample));
  const channels = [];
  for (let c = 0; c < channelCount; c++) channels.push(new Float32Array(frames));
  let pos = dataOffset;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channelCount; c++) {
      let sample = 0;
      if (format === 3 && bitsPerSample === 32) {
        sample = view.getFloat32(pos, true);
        pos += 4;
      } else if (bitsPerSample === 16) {
        sample = view.getInt16(pos, true) / 32768;
        pos += 2;
      } else if (bitsPerSample === 24) {
        let value = view.getUint8(pos) | (view.getUint8(pos + 1) << 8) | (view.getUint8(pos + 2) << 16);
        if (value & 0x800000) value -= 0x1000000;
        sample = value / 8388608;
        pos += 3;
      } else if (bitsPerSample === 8) {
        sample = view.getUint8(pos) / 127.5 - 1;
        pos += 1;
      } else if (bitsPerSample === 32) {
        sample = view.getInt32(pos, true) / 2147483648;
        pos += 4;
      } else {
        throw new Error(`unsupported WAV bit depth ${bitsPerSample}`);
      }
      channels[c][i] = sample;
    }
  }
  return { channels, sampleRate, bitsPerSample, format, frames, durationSeconds: frames / sampleRate };
}
export function analyzeBuffer(input, sampleRate = 48000) {
  const p = peak(input);
  const r = rms(input);
  let zeroCrossings = 0;
  for (let i = 1; i < input.length; i++) {
    if ((input[i - 1] >= 0 && input[i] < 0) || (input[i - 1] < 0 && input[i] >= 0)) zeroCrossings++;
  }
  return {
    length: input.length,
    durationSeconds: input.length / sampleRate,
    peak: p,
    peakDb: linToDb(Math.max(p, 1e-12)),
    rms: r,
    rmsDb: linToDb(Math.max(r, 1e-12)),
    crestDb: linToDb(Math.max(p, 1e-12)) - linToDb(Math.max(r, 1e-12)),
    dcOffset: mean(input),
    zeroCrossingRate: input.length > 1 ? zeroCrossings / (input.length - 1) : 0,
    clippedSamples: countClipped(input),
  };
}
export function countClipped(input, threshold = 0.999) {
  let count = 0;
  for (let i = 0; i < input.length; i++) if (Math.abs(input[i]) >= threshold) count++;
  return count;
}
export function spectrum(input, sampleRate = 48000, window = 'hann') {
  const mags = rfftMagnitude(input, window);
  const fftSize = (mags.length - 1) * 2;
  const bins = [];
  for (let i = 0; i < mags.length; i++) {
    bins.push({
      index: i,
      frequency: (i * sampleRate) / fftSize,
      magnitude: mags[i],
      db: linToDb(Math.max(mags[i], 1e-12)),
    });
  }
  return bins;
}
export function spectralPeaks(input, sampleRate = 48000, count = 8, minFrequency = 30) {
  const bins = spectrum(input, sampleRate);
  const peaks = [];
  for (let i = 1; i < bins.length - 1; i++) {
    if (bins[i].frequency < minFrequency) continue;
    if (bins[i].magnitude > bins[i - 1].magnitude && bins[i].magnitude >= bins[i + 1].magnitude) {
      peaks.push(bins[i]);
    }
  }
  peaks.sort((a, b) => b.magnitude - a.magnitude);
  return peaks.slice(0, count).sort((a, b) => a.frequency - b.frequency);
}
export function dominantFrequency(input, sampleRate = 48000) {
  const peaks = spectralPeaks(input, sampleRate, 1);
  return peaks.length ? peaks[0].frequency : 0;
}
export function spectralCentroid(input, sampleRate = 48000) {
  const bins = spectrum(input, sampleRate);
  let weighted = 0;
  let total = 0;
  for (const bin of bins) {
    weighted += bin.frequency * bin.magnitude;
    total += bin.magnitude;
  }
  return total === 0 ? 0 : weighted / total;
}
export function spectralRolloff(input, sampleRate = 48000, fraction = 0.85) {
  const bins = spectrum(input, sampleRate);
  let total = 0;
  for (const bin of bins) total += bin.magnitude;
  let cumulative = 0;
  for (const bin of bins) {
    cumulative += bin.magnitude;
    if (cumulative >= total * fraction) return bin.frequency;
  }
  return sampleRate / 2;
}
export function spectralFlatness(input, sampleRate = 48000) {
  const bins = spectrum(input, sampleRate).filter((b) => b.frequency > 40);
  if (bins.length === 0) return 0;
  let logSum = 0;
  let sum = 0;
  for (const bin of bins) {
    logSum += Math.log(Math.max(bin.magnitude, 1e-12));
    sum += bin.magnitude;
  }
  const geometric = Math.exp(logSum / bins.length);
  const arithmetic = sum / bins.length;
  return arithmetic === 0 ? 0 : geometric / arithmetic;
}
export function harmonicAmplitudes(input, fundamental, sampleRate = 48000, harmonics = 8) {
  const out = [];
  for (let h = 1; h <= harmonics; h++) {
    const freq = fundamental * h;
    if (freq >= sampleRate / 2) break;
    out.push({ harmonic: h, frequency: freq, amplitude: goertzel(input, freq, sampleRate) });
  }
  return out;
}
export function totalHarmonicDistortion(input, fundamental, sampleRate = 48000, harmonics = 10) {
  const amps = harmonicAmplitudes(input, fundamental, sampleRate, harmonics);
  if (amps.length === 0 || amps[0].amplitude === 0) {
    return { thd: 0, thdDb: -Infinity, fundamentalAmplitude: 0, harmonics: amps };
  }
  let sumSquares = 0;
  for (let i = 1; i < amps.length; i++) sumSquares += amps[i].amplitude ** 2;
  const thd = Math.sqrt(sumSquares) / amps[0].amplitude;
  return {
    thd,
    thdPercent: thd * 100,
    thdDb: linToDb(Math.max(thd, 1e-12)),
    fundamentalAmplitude: amps[0].amplitude,
    harmonics: amps,
  };
}
export function thdPlusNoise(input, fundamental, sampleRate = 48000) {
  const totalRms = rms(input);
  const fundAmp = goertzel(input, fundamental, sampleRate);
  const fundRms = fundAmp / Math.SQRT2;
  const residual = Math.sqrt(Math.max(0, totalRms * totalRms - fundRms * fundRms));
  const ratio = fundRms === 0 ? 0 : residual / fundRms;
  return { ratio, percent: ratio * 100, db: linToDb(Math.max(ratio, 1e-12)), totalRms, fundamentalRms: fundRms };
}
export function signalToNoiseRatio(signal, noise) {
  const s = rms(signal);
  const n = rms(noise);
  if (n === 0) return Infinity;
  return 20 * Math.log10(s / n);
}
export function estimatePitch(input, sampleRate = 48000) {
  const byAutocorr = autocorrelationPitch(input, sampleRate, 28, 2400);
  const bySpectrum = dominantFrequency(input, sampleRate);
  return {
    autocorrelation: byAutocorr,
    spectralPeakHz: bySpectrum,
    frequency: byAutocorr?.confidence > 0.45 ? byAutocorr.frequency : bySpectrum,
  };
}
export function loudnessApprox(left, right) {
  const meanSquare = (rms(left) ** 2 + rms(right) ** 2) / 2;
  return -0.691 + 10 * Math.log10(Math.max(meanSquare, 1e-12));
}
export function truePeakEstimate(input, oversample = 4) {
  let p = peak(input);
  for (let i = 0; i < input.length - 1; i++) {
    for (let k = 1; k < oversample; k++) {
      const t = k / oversample;
      const a = input[Math.max(0, i - 1)];
      const b = input[i];
      const c = input[i + 1];
      const d = input[Math.min(input.length - 1, i + 2)];
      const value = 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
      p = Math.max(p, Math.abs(value));
    }
  }
  return p;
}
