export function isPowerOfTwo(n) {
  return Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
}
export function nextPowerOfTwo(n) {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}
export function bitReversePermute(re, im) {
  const n = re.length;
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
}
export function fft(reInput, imInput = null, inverse = false) {
  const n = reInput.length;
  if (!isPowerOfTwo(n)) throw new RangeError('fft size must be power of two');
  const re = Float64Array.from(reInput);
  const im = imInput ? Float64Array.from(imInput) : new Float64Array(n);
  if (im.length !== n) throw new RangeError('real/imag length mismatch');
  bitReversePermute(re, im);
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    const angle = (inverse ? 2 : -2) * Math.PI / size;
    const wRe = Math.cos(angle);
    const wIm = Math.sin(angle);
    for (let start = 0; start < n; start += size) {
      let curRe = 1;
      let curIm = 0;
      for (let k = 0; k < half; k++) {
        const even = start + k;
        const odd = start + k + half;
        const oddRe = re[odd] * curRe - im[odd] * curIm;
        const oddIm = re[odd] * curIm + im[odd] * curRe;
        re[odd] = re[even] - oddRe;
        im[odd] = im[even] - oddIm;
        re[even] += oddRe;
        im[even] += oddIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }
  return { re, im };
}
export function ifft(re, im) { return fft(re, im, true); }
export function windowCoefficients(type, size) {
  const out = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    const t = size <= 1 ? 0 : i / (size - 1);
    if (type === 'rectangular' || type === 'none') out[i] = 1;
    else if (type === 'hann') out[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * t);
    else if (type === 'hamming') out[i] = 0.54 - 0.46 * Math.cos(2 * Math.PI * t);
    else if (type === 'blackman') {
      out[i] = 0.42 - 0.5 * Math.cos(2 * Math.PI * t) +
        0.08 * Math.cos(4 * Math.PI * t);
    } else if (type === 'bartlett') out[i] = 1 - Math.abs(2 * t - 1);
    else if (type === 'flattop') {
      out[i] = 1 - 1.93 * Math.cos(2 * Math.PI * t) +
        1.29 * Math.cos(4 * Math.PI * t) -
        0.388 * Math.cos(6 * Math.PI * t) +
        0.028 * Math.cos(8 * Math.PI * t);
    } else throw new RangeError(`unknown window ${type}`);
  }
  return out;
}
export function applyWindow(buffer, type = 'hann') {
  const coeffs = windowCoefficients(type, buffer.length);
  const out = new Float64Array(buffer.length);
  for (let i = 0; i < buffer.length; i++) out[i] = buffer[i] * coeffs[i];
  return out;
}
export function magnitudeSpectrum(buffer, opts = {}) {
  const size = opts.size ?? nextPowerOfTwo(buffer.length);
  if (!isPowerOfTwo(size)) throw new RangeError('spectrum size power of two');
  const windowed = applyWindow(
    buffer.slice(0, Math.min(buffer.length, size)),
    opts.window ?? 'hann');
  const re = new Float64Array(size);
  re.set(windowed);
  const { re: fr, im: fi } = fft(re);
  const bins = size / 2 + 1;
  const magnitudes = new Float64Array(bins);
  for (let i = 0; i < bins; i++) {
    magnitudes[i] = Math.hypot(fr[i], fi[i]) * 2 / size;
  }
  if (bins > 0) magnitudes[0] /= 2;
  return magnitudes;
}
export function phaseSpectrum(buffer, opts = {}) {
  const size = opts.size ?? nextPowerOfTwo(buffer.length);
  const re = new Float64Array(size);
  re.set(applyWindow(buffer.slice(0, size), opts.window ?? 'hann'));
  const { re: fr, im: fi } = fft(re);
  const phases = new Float64Array(size / 2 + 1);
  for (let i = 0; i < phases.length; i++) {
    phases[i] = Math.atan2(fi[i], fr[i]);
  }
  return phases;
}
export function binFrequency(bin, size, sampleRate) {
  return bin * sampleRate / size;
}
export function frequencyToBin(freq, size, sampleRate) {
  return freq * size / sampleRate;
}
export function findPeakBin(magnitudes, minBin = 1) {
  let best = minBin;
  let bestValue = -Infinity;
  for (let i = minBin; i < magnitudes.length; i++) {
    if (magnitudes[i] > bestValue) {
      bestValue = magnitudes[i];
      best = i;
    }
  }
  return best;
}
export function parabolicInterpolatePeak(magnitudes, bin) {
  if (bin <= 0 || bin >= magnitudes.length - 1) return bin;
  const alpha = magnitudes[bin - 1];
  const beta = magnitudes[bin];
  const gamma = magnitudes[bin + 1];
  const denom = alpha - 2 * beta + gamma;
  if (denom === 0) return bin;
  return bin + 0.5 * (alpha - gamma) / denom;
}
export function dominantFrequency(buffer, sampleRate, opts = {}) {
  const size = opts.size ?? nextPowerOfTwo(buffer.length);
  const magnitudes = magnitudeSpectrum(buffer, { ...opts, size });
  const bin = findPeakBin(magnitudes, 1);
  const refined = parabolicInterpolatePeak(magnitudes, bin);
  return {
    frequency: refined * sampleRate / size,
    bin,
    magnitude: magnitudes[bin],
    magnitudes,
  };
}
export function findPeaks(magnitudes, sampleRate, size, opts = {}) {
  const threshold = opts.threshold ?? 0.05;
  const maxPeaks = opts.maxPeaks ?? 16;
  const minDistance = opts.minDistanceBins ?? 3;
  const candidates = [];
  for (let i = 1; i < magnitudes.length - 1; i++) {
    if (magnitudes[i] > magnitudes[i - 1] &&
        magnitudes[i] >= magnitudes[i + 1] &&
        magnitudes[i] >= threshold) {
      candidates.push({ bin: i, magnitude: magnitudes[i] });
    }
  }
  candidates.sort((a, b) => b.magnitude - a.magnitude);
  const chosen = [];
  for (const cand of candidates) {
    if (chosen.some((c) => Math.abs(c.bin - cand.bin) < minDistance)) continue;
    chosen.push({
      bin: cand.bin,
      frequency: parabolicInterpolatePeak(magnitudes, cand.bin) *
        sampleRate / size,
      magnitude: cand.magnitude,
    });
    if (chosen.length >= maxPeaks) break;
  }
  return chosen.sort((a, b) => a.frequency - b.frequency);
}
export function spectralCentroid(magnitudes, sampleRate, size) {
  let weighted = 0;
  let total = 0;
  for (let i = 0; i < magnitudes.length; i++) {
    const freq = i * sampleRate / size;
    weighted += freq * magnitudes[i];
    total += magnitudes[i];
  }
  return total === 0 ? 0 : weighted / total;
}
export function spectralRolloff(magnitudes, sampleRate, size, ratio = 0.85) {
  let total = 0;
  for (const m of magnitudes) total += m;
  const target = total * ratio;
  let cumulative = 0;
  for (let i = 0; i < magnitudes.length; i++) {
    cumulative += magnitudes[i];
    if (cumulative >= target) return i * sampleRate / size;
  }
  return sampleRate / 2;
}
export function spectralFlatness(magnitudes) {
  if (magnitudes.length === 0) return 0;
  let logSum = 0;
  let sum = 0;
  let count = 0;
  for (const m of magnitudes) {
    if (m <= 0) continue;
    logSum += Math.log(m);
    sum += m;
    count++;
  }
  if (count === 0) return 0;
  const geometric = Math.exp(logSum / count);
  const arithmetic = sum / count;
  return arithmetic === 0 ? 0 : geometric / arithmetic;
}
export function bandEnergy(magnitudes, sampleRate, size, lowHz, highHz) {
  let sum = 0;
  for (let i = 0; i < magnitudes.length; i++) {
    const freq = i * sampleRate / size;
    if (freq >= lowHz && freq <= highHz) sum += magnitudes[i] ** 2;
  }
  return sum;
}
export function analyzeBuffer(buffer, sampleRate, opts = {}) {
  const size = opts.size ?? nextPowerOfTwo(buffer.length);
  const magnitudes = magnitudeSpectrum(buffer, { ...opts, size });
  const dominant = dominantFrequency(buffer, sampleRate, { ...opts, size });
  return {
    size,
    magnitudes,
    dominantFrequency: dominant.frequency,
    dominantMagnitude: dominant.magnitude,
    centroid: spectralCentroid(magnitudes, sampleRate, size),
    rolloff: spectralRolloff(magnitudes, sampleRate, size),
    flatness: spectralFlatness(magnitudes),
    peaks: findPeaks(magnitudes, sampleRate, size, opts),
    bassEnergy: bandEnergy(magnitudes, sampleRate, size, 20, 250),
    midEnergy: bandEnergy(magnitudes, sampleRate, size, 250, 4000),
    trebleEnergy: bandEnergy(magnitudes, sampleRate, size, 4000, 16000),
  };
}
export function spectrogram(buffer, opts = {}) {
  const frameSize = opts.frameSize ?? 1024;
  const hop = opts.hop ?? frameSize / 2;
  const frames = [];
  for (let start = 0; start + frameSize <= buffer.length; start += hop) {
    const frame = buffer.slice(start, start + frameSize);
    frames.push(magnitudeSpectrum(frame, {
      size: frameSize, window: opts.window ?? 'hann',
    }));
  }
  return frames;
}
export function convolutionViaFft(a, b) {
  const size = nextPowerOfTwo(a.length + b.length - 1);
  const ar = new Float64Array(size); ar.set(a);
  const br = new Float64Array(size); br.set(b);
  const fa = fft(ar);
  const fb = fft(br);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    re[i] = fa.re[i] * fb.re[i] - fa.im[i] * fb.im[i];
    im[i] = fa.re[i] * fb.im[i] + fa.im[i] * fb.re[i];
  }
  const result = ifft(re, im);
  return Float32Array.from(result.re.slice(0, a.length + b.length - 1));
}
export function autocorrelation(buffer) {
  const size = nextPowerOfTwo(buffer.length * 2);
  const re = new Float64Array(size);
  re.set(buffer);
  const spec = fft(re);
  const powerRe = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    powerRe[i] = spec.re[i] ** 2 + spec.im[i] ** 2;
  }
  const result = ifft(powerRe, new Float64Array(size));
  return result.re.slice(0, buffer.length);
}
export function estimatePitchAutocorrelation(buffer, sampleRate,
    minFreq = 50, maxFreq = 2000) {
  const corr = autocorrelation(buffer);
  const minLag = Math.floor(sampleRate / maxFreq);
  const maxLag = Math.min(buffer.length - 1,
    Math.ceil(sampleRate / minFreq));
  let bestLag = minLag;
  let bestValue = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (corr[lag] > bestValue) {
      bestValue = corr[lag];
      bestLag = lag;
    }
  }
  const clarity = corr[0] > 0 ? bestValue / corr[0] : 0;
  return { frequency: sampleRate / bestLag, lag: bestLag, clarity };
}
