import { clamp, clamp01, hannWindow } from "./util.mjs";
export function sampleLinear(buffer, position) {
  if (!buffer.length) return 0;
  if (position < 0 || position >= buffer.length) return 0;
  const i = Math.floor(position);
  const frac = position - i;
  const a = buffer[i];
  const b = i + 1 < buffer.length ? buffer[i + 1] : 0;
  return a + (b - a) * frac;
}
export function sampleCubic(buffer, position) {
  if (!buffer.length) return 0;
  if (position < -1 || position >= buffer.length) return 0;
  const i = Math.floor(position);
  const t = position - i;
  const get = (idx) => (idx < 0 || idx >= buffer.length ? 0 : buffer[idx]);
  const p0 = get(i - 1);
  const p1 = get(i);
  const p2 = get(i + 1);
  const p3 = get(i + 2);
  const a = -0.5 * p0 + 1.5 * p1 - 1.5 * p2 + 0.5 * p3;
  const b = p0 - 2.5 * p1 + 2 * p2 - 0.5 * p3;
  const c = -0.5 * p0 + 0.5 * p2;
  return ((a * t + b) * t + c) * t + p1;
}
export function sampleHermite(buffer, position) {
  if (!buffer.length) return 0;
  const i = Math.floor(position);
  const t = position - i;
  const get = (idx) => (idx < 0 || idx >= buffer.length ? 0 : buffer[idx]);
  const p0 = get(i - 1);
  const p1 = get(i);
  const p2 = get(i + 1);
  const p3 = get(i + 2);
  const m1 = (p2 - p0) / 2;
  const m2 = (p3 - p1) / 2;
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  return h00 * p1 + h10 * m1 + h01 * p2 + h11 * m2;
}
export function sincKernel(x, cutoff = 1) {
  if (Math.abs(x) < 1e-9) return cutoff;
  return Math.sin(Math.PI * cutoff * x) / (Math.PI * x);
}
export function sampleSinc(buffer, position, radius = 16, cutoff = 1) {
  if (!buffer.length) return 0;
  const center = Math.floor(position);
  const fc = clamp(cutoff, 0.05, 1);
  let sum = 0;
  let weightSum = 0;
  for (let k = center - radius + 1; k <= center + radius; k++) {
    if (k < 0 || k >= buffer.length) continue;
    const x = position - k;
    const windowArg = x / radius;
    const window = 0.42 + 0.5 * Math.cos(Math.PI * windowArg) + 0.08 * Math.cos(2 * Math.PI * windowArg);
    const w = sincKernel(x, fc) * window;
    sum += buffer[k] * w;
    weightSum += w;
  }
  if (Math.abs(weightSum) < 1e-9) return 0;
  return fc >= 0.999 ? sum : sum;
}
export function sampleAt(buffer, position, interpolation = "cubic", playbackRate = 1) {
  if (interpolation === "none" || interpolation === "nearest") {
    const i = Math.round(position);
    return i >= 0 && i < buffer.length ? buffer[i] : 0;
  }
  if (interpolation === "linear") return sampleLinear(buffer, position);
  if (interpolation === "hermite") return sampleHermite(buffer, position);
  if (interpolation === "sinc") {
    const cutoff = playbackRate > 1 ? 1 / playbackRate : 1;
    return sampleSinc(buffer, position, 16, cutoff);
  }
  return sampleCubic(buffer, position);
}
export function resampleBuffer(buffer, ratio, interpolation = "sinc") {
  if (ratio <= 0) throw new Error("resample ratio must be positive");
  if (!buffer.length) return new Float32Array(0);
  const outLength = Math.max(1, Math.floor(buffer.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    out[i] = sampleAt(buffer, i * ratio, interpolation, ratio);
  }
  return out;
}
export function resampleToSampleRate(buffer, fromRate, toRate, interpolation = "sinc") {
  return resampleBuffer(buffer, fromRate / toRate, interpolation);
}
export function pitchShiftResample(buffer, semitones, interpolation = "sinc") {
  const ratio = Math.pow(2, semitones / 12);
  return resampleBuffer(buffer, ratio, interpolation);
}
function findBestOverlap(buffer, targetPos, grainStart, searchRadius, overlap) {
  let bestOffset = 0;
  let bestScore = -Infinity;
  const lo = Math.max(0, grainStart - searchRadius);
  const hi = Math.min(buffer.length - overlap, grainStart + searchRadius);
  for (let candidate = lo; candidate <= hi; candidate++) {
    let score = 0;
    let energyA = 0;
    let energyB = 0;
    for (let i = 0; i < overlap; i++) {
      const a = buffer[targetPos + i] ?? 0;
      const b = buffer[candidate + i] ?? 0;
      score += a * b;
      energyA += a * a;
      energyB += b * b;
    }
    const normalized = score / Math.sqrt(Math.max(1e-12, energyA * energyB));
    if (normalized > bestScore) {
      bestScore = normalized;
      bestOffset = candidate - grainStart;
    }
  }
  return bestOffset;
}
export function timeStretchWsola(buffer, stretchFactor, opts = {}) {
  if (stretchFactor <= 0) throw new Error("stretch factor must be positive");
  if (!buffer.length) return new Float32Array(0);
  if (Math.abs(stretchFactor - 1) < 1e-6) return Float32Array.from(buffer);
  const grainSize = opts.grainSize ?? 1024;
  const synthesisHop = opts.synthesisHop ?? Math.floor(grainSize / 4);
  const overlap = grainSize - synthesisHop;
  const searchRadius = opts.searchRadius ?? Math.floor(grainSize / 4);
  const analysisHop = synthesisHop / stretchFactor;
  const outLength = Math.floor(buffer.length * stretchFactor) + grainSize;
  const out = new Float32Array(outLength);
  const windowSum = new Float32Array(outLength);
  const window = hannWindow(grainSize);
  let analysisPos = 0;
  let synthesisPos = 0;
  let first = true;
  while (synthesisPos + grainSize < outLength && analysisPos < buffer.length) {
    let grainStart = Math.round(analysisPos);
    if (!first && synthesisPos > 0) {
      const offset = findBestOverlap(out, synthesisPos, grainStart, searchRadius, Math.min(overlap, 256));
      grainStart = clamp(grainStart + offset, 0, Math.max(0, buffer.length - 1));
    }
    for (let i = 0; i < grainSize; i++) {
      const srcIdx = grainStart + i;
      const sample = srcIdx >= 0 && srcIdx < buffer.length ? buffer[srcIdx] : 0;
      out[synthesisPos + i] += sample * window[i];
      windowSum[synthesisPos + i] += window[i];
    }
    first = false;
    analysisPos += analysisHop;
    synthesisPos += synthesisHop;
  }
  const trimmedLength = Math.floor(buffer.length * stretchFactor);
  const result = new Float32Array(trimmedLength);
  for (let i = 0; i < trimmedLength; i++) {
    result[i] = windowSum[i] > 1e-6 ? out[i] / Math.max(windowSum[i], 0.35) : out[i];
  }
  return result;
}
export function timeStretchOla(buffer, stretchFactor, grainSize = 2048) {
  if (stretchFactor <= 0) throw new Error("stretch factor must be positive");
  const synthesisHop = Math.floor(grainSize / 4);
  const analysisHop = synthesisHop / stretchFactor;
  const outLength = Math.floor(buffer.length * stretchFactor) + grainSize;
  const out = new Float32Array(outLength);
  const windowSum = new Float32Array(outLength);
  const window = hannWindow(grainSize);
  let analysisPos = 0;
  let synthesisPos = 0;
  while (synthesisPos + grainSize < outLength && analysisPos < buffer.length) {
    const start = Math.round(analysisPos);
    for (let i = 0; i < grainSize; i++) {
      const idx = start + i;
      if (idx >= 0 && idx < buffer.length) out[synthesisPos + i] += buffer[idx] * window[i];
      windowSum[synthesisPos + i] += window[i];
    }
    analysisPos += analysisHop;
    synthesisPos += synthesisHop;
  }
  const result = new Float32Array(Math.floor(buffer.length * stretchFactor));
  for (let i = 0; i < result.length; i++) {
    result[i] = windowSum[i] > 1e-6 ? out[i] / Math.max(windowSum[i], 0.35) : 0;
  }
  return result;
}
export function pitchShift(buffer, semitones, opts = {}) {
  if (Math.abs(semitones) < 1e-9) return Float32Array.from(buffer);
  const ratio = Math.pow(2, semitones / 12);
  const stretched = timeStretchWsola(buffer, ratio, opts);
  const shifted = resampleBuffer(stretched, ratio, opts.interpolation ?? "cubic");
  const out = new Float32Array(buffer.length);
  const n = Math.min(buffer.length, shifted.length);
  for (let i = 0; i < n; i++) out[i] = shifted[i];
  if (shifted.length < buffer.length && shifted.length > 0) {
    const fade = Math.min(256, shifted.length);
    for (let i = 0; i < fade; i++) {
      const idx = shifted.length - fade + i;
      if (idx >= 0 && idx < out.length) out[idx] *= 1 - i / fade;
    }
  }
  return out;
}
export function formantPreservingPitchShift(buffer, semitones, opts = {}) {
  const shifted = pitchShift(buffer, semitones, opts);
  const alpha = opts.formantAmount ?? 0.5;
  const out = new Float32Array(buffer.length);
  let lpOriginal = 0;
  let lpShifted = 0;
  const coeff = 0.08;
  for (let i = 0; i < buffer.length; i++) {
    lpOriginal += coeff * (buffer[i] - lpOriginal);
    lpShifted += coeff * (shifted[i] - lpShifted);
    const correction = lpShifted !== 0 ? clamp(lpOriginal / (Math.abs(lpShifted) + 0.05), 0.4, 2.2) : 1;
    out[i] = shifted[i] * (1 - alpha + alpha * correction * 0.7);
  }
  return out;
}
export function reverseBuffer(buffer) {
  const out = new Float32Array(buffer.length);
  for (let i = 0; i < buffer.length; i++) out[i] = buffer[buffer.length - 1 - i];
  return out;
}
export function trimSilence(buffer, thresholdDb = -60, padSamples = 0) {
  const threshold = Math.pow(10, thresholdDb / 20);
  let start = 0;
  let end = buffer.length;
  while (start < buffer.length && Math.abs(buffer[start]) < threshold) start++;
  while (end > start && Math.abs(buffer[end - 1]) < threshold) end--;
  start = Math.max(0, start - padSamples);
  end = Math.min(buffer.length, end + padSamples);
  return { buffer: buffer.slice(start, end), start, end };
}
export function crossfadeBuffers(a, b, fadeSamples) {
  const fade = Math.min(fadeSamples, a.length, b.length);
  const outLength = a.length + b.length - fade;
  const out = new Float32Array(outLength);
  for (let i = 0; i < a.length - fade; i++) out[i] = a[i];
  for (let i = 0; i < fade; i++) {
    const t = fade <= 1 ? 0.5 : i / (fade - 1);
    const gainA = Math.cos((t * Math.PI) / 2);
    const gainB = Math.sin((t * Math.PI) / 2);
    out[a.length - fade + i] = a[a.length - fade + i] * gainA + b[i] * gainB;
  }
  for (let i = fade; i < b.length; i++) out[a.length - fade + i] = b[i];
  return out;
}
export function makeLoopCrossfade(buffer, loopStart, loopEnd, fadeSamples) {
  const out = Float32Array.from(buffer);
  const fade = Math.min(fadeSamples, loopEnd - loopStart, loopStart);
  if (fade <= 0) return out;
  for (let i = 0; i < fade; i++) {
    const t = i / fade;
    const gainIn = Math.sin((t * Math.PI) / 2);
    const gainOut = Math.cos((t * Math.PI) / 2);
    const tailIdx = loopEnd - fade + i;
    const headIdx = loopStart + i;
    out[tailIdx] = buffer[tailIdx] * gainOut + buffer[headIdx] * gainIn;
  }
  return out;
}
export function detectLoopPoints(buffer, sampleRate, opts = {}) {
  const minLoop = opts.minLoopSamples ?? Math.floor(sampleRate * 0.05);
  const searchStart = opts.searchStart ?? Math.floor(buffer.length * 0.3);
  let best = { start: searchStart, end: buffer.length, score: -Infinity };
  const windowSize = opts.windowSize ?? 512;
  for (let end = buffer.length - windowSize; end > searchStart + minLoop; end -= 64) {
    for (let start = searchStart; start < end - minLoop; start += 64) {
      let score = 0;
      let energy = 0;
      for (let i = 0; i < windowSize; i += 4) {
        const diff = buffer[start + i] - buffer[end + i];
        score -= diff * diff;
        energy += buffer[start + i] * buffer[start + i];
      }
      const normalized = energy > 0 ? score / energy : score;
      if (normalized > best.score) best = { start, end, score: normalized };
    }
  }
  return best;
}
export function interpolateParameterTrajectory(points, totalSamples) {
  const out = new Float32Array(totalSamples);
  if (!points.length) return out;
  const sorted = points.slice().sort((a, b) => a.sample - b.sample);
  let segment = 0;
  for (let i = 0; i < totalSamples; i++) {
    while (segment < sorted.length - 2 && i > sorted[segment + 1].sample) segment++;
    const a = sorted[segment];
    const b = sorted[Math.min(segment + 1, sorted.length - 1)];
    if (i <= a.sample) out[i] = a.value;
    else if (i >= b.sample) out[i] = b.value;
    else {
      const t = (i - a.sample) / Math.max(1, b.sample - a.sample);
      out[i] = a.value + (b.value - a.value) * clamp01(t);
    }
  }
  return out;
}
