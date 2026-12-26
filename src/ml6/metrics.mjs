import { clamp, meanOf, stdOf } from "./rng.mjs";
import { estimatePitchAutocorr, melSpectrogram, pitchContour, rmsEnergy } from "./dsp.mjs";
import { centsBetween } from "./audio.mjs";
export function melDistance(framesA, framesB) {
  const rows = Math.min(framesA.length, framesB.length);
  if (!rows) return Infinity;
  let sum = 0;
  let count = 0;
  for (let row = 0; row < rows; row++) {
    const cols = Math.min(framesA[row].length, framesB[row].length);
    for (let col = 0; col < cols; col++) {
      sum += (framesA[row][col] - framesB[row][col]) ** 2;
      count++;
    }
  }
  return Math.sqrt(sum / Math.max(1, count));
}
export function melMae(framesA, framesB) {
  const rows = Math.min(framesA.length, framesB.length);
  let sum = 0;
  let count = 0;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < Math.min(framesA[row].length, framesB[row].length); col++) {
      sum += Math.abs(framesA[row][col] - framesB[row][col]);
      count++;
    }
  }
  return count ? sum / count : Infinity;
}
export function logSpectralDistance(magnitudeA, magnitudeB) {
  const rows = Math.min(magnitudeA.length, magnitudeB.length);
  let total = 0;
  for (let row = 0; row < rows; row++) {
    let frameSum = 0;
    const cols = Math.min(magnitudeA[row].length, magnitudeB[row].length);
    for (let col = 0; col < cols; col++) {
      const diff = 10 * Math.log10(Math.max(1e-12, magnitudeA[row][col] ** 2))
        - 10 * Math.log10(Math.max(1e-12, magnitudeB[row][col] ** 2));
      frameSum += diff * diff;
    }
    total += Math.sqrt(frameSum / Math.max(1, cols));
  }
  return rows ? total / rows : Infinity;
}
export function spectralConvergence(magnitudeA, magnitudeB) {
  let numerator = 0;
  let denominator = 0;
  const rows = Math.min(magnitudeA.length, magnitudeB.length);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < Math.min(magnitudeA[row].length, magnitudeB[row].length); col++) {
      numerator += (magnitudeA[row][col] - magnitudeB[row][col]) ** 2;
      denominator += magnitudeA[row][col] ** 2;
    }
  }
  return Math.sqrt(numerator / Math.max(1e-12, denominator));
}
export function snrDb(reference, estimate) {
  const length = Math.min(reference.length, estimate.length);
  let signalPower = 0;
  let noisePower = 0;
  for (let i = 0; i < length; i++) {
    signalPower += reference[i] ** 2;
    noisePower += (reference[i] - estimate[i]) ** 2;
  }
  return 10 * Math.log10(signalPower / Math.max(1e-12, noisePower));
}
export function waveformMse(a, b) {
  const length = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < length; i++) sum += (a[i] - b[i]) ** 2;
  return length ? sum / length : Infinity;
}
export function pitchAccuracy(referenceFreqs, estimateFreqs, toleranceCents = 50) {
  const length = Math.min(referenceFreqs.length, estimateFreqs.length);
  if (!length) return 0;
  let correct = 0;
  let voiced = 0;
  for (let i = 0; i < length; i++) {
    const reference = typeof referenceFreqs[i] === "number" ? referenceFreqs[i] : referenceFreqs[i].frequency;
    const estimate = typeof estimateFreqs[i] === "number" ? estimateFreqs[i] : estimateFreqs[i].frequency;
    if (!reference || reference <= 0) continue;
    voiced++;
    if (estimate > 0 && Math.abs(centsBetween(estimate, reference)) <= toleranceCents) correct++;
  }
  return voiced ? correct / voiced : 0;
}
export function pitchErrorCents(referenceFreqs, estimateFreqs) {
  const errors = [];
  const length = Math.min(referenceFreqs.length, estimateFreqs.length);
  for (let i = 0; i < length; i++) {
    const reference = typeof referenceFreqs[i] === "number" ? referenceFreqs[i] : referenceFreqs[i].frequency;
    const estimate = typeof estimateFreqs[i] === "number" ? estimateFreqs[i] : estimateFreqs[i].frequency;
    if (reference > 0 && estimate > 0) errors.push(Math.abs(centsBetween(estimate, reference)));
  }
  return { mean: meanOf(errors), median: medianOf(errors), max: Math.max(...errors, 0), count: errors.length };
}
export function medianOf(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
export function featureMean(frames) {
  if (!frames.length) return [];
  const dims = frames[0].length;
  const mean = new Array(dims).fill(0);
  for (const frame of frames) frame.forEach((value, dim) => { mean[dim] += value / frames.length; });
  return mean;
}
export function covarianceMatrix(frames, regularization = 1e-6) {
  const mean = featureMean(frames);
  const dims = mean.length;
  const covariance = Array.from({ length: dims }, () => new Array(dims).fill(0));
  for (const frame of frames) {
    for (let i = 0; i < dims; i++) {
      for (let j = 0; j < dims; j++) {
        covariance[i][j] += ((frame[i] - mean[i]) * (frame[j] - mean[j])) / Math.max(1, frames.length - 1);
      }
    }
  }
  for (let i = 0; i < dims; i++) covariance[i][i] += regularization;
  return covariance;
}
export function matrixTrace(matrix) {
  let sum = 0;
  for (let i = 0; i < matrix.length; i++) sum += matrix[i][i];
  return sum;
}
export function matrixMultiply(a, b) {
  const rows = a.length;
  const inner = b.length;
  const cols = b[0].length;
  const out = Array.from({ length: rows }, () => new Array(cols).fill(0));
  for (let r = 0; r < rows; r++) {
    for (let k = 0; k < inner; k++) {
      for (let c = 0; c < cols; c++) out[r][c] += a[r][k] * b[k][c];
    }
  }
  return out;
}
export function jacobiEigenDecomposition(matrixInput, iterations = 80) {
  const n = matrixInput.length;
  const a = matrixInput.map((row) => [...row]);
  const vectors = Array.from({ length: n }, (_, i) => {
    const row = new Array(n).fill(0);
    row[i] = 1;
    return row;
  });
  for (let iteration = 0; iteration < iterations; iteration++) {
    let offDiagonal = 0;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) offDiagonal += a[p][q] ** 2;
    }
    if (offDiagonal < 1e-18) break;
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-14) continue;
        const theta = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]);
        const cos = Math.cos(theta);
        const sin = Math.sin(theta);
        for (let k = 0; k < n; k++) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = cos * akp - sin * akq;
          a[k][q] = sin * akp + cos * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = cos * apk - sin * aqk;
          a[q][k] = sin * apk + cos * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = vectors[k][p];
          const vkq = vectors[k][q];
          vectors[k][p] = cos * vkp - sin * vkq;
          vectors[k][q] = sin * vkp + cos * vkq;
        }
      }
    }
  }
  const values = [];
  for (let i = 0; i < n; i++) values.push(a[i][i]);
  return { values, vectors };
}
export function symmetricMatrixSqrt(matrix) {
  const { values, vectors } = jacobiEigenDecomposition(matrix);
  const n = matrix.length;
  const scaled = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) scaled[i][j] = vectors[i][j] * Math.sqrt(Math.max(0, values[j]));
  }
  const transposed = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => vectors[j][i]));
  return matrixMultiply(scaled, transposed);
}
export function frechetDistance(meanA, covarianceA, meanB, covarianceB) {
  let meanDistance = 0;
  for (let i = 0; i < meanA.length; i++) meanDistance += (meanA[i] - meanB[i]) ** 2;
  const product = matrixMultiply(covarianceA, covarianceB);
  const symmetricProduct = product.map((row, i) => row.map((value, j) => 0.5 * (value + product[j][i])));
  const sqrtProduct = symmetricMatrixSqrt(symmetricProduct);
  const traceTerm = matrixTrace(covarianceA) + matrixTrace(covarianceB) - 2 * matrixTrace(sqrtProduct);
  return Math.max(0, meanDistance + traceTerm);
}
export function flattenSequences(sequences) {
  const frames = [];
  for (const sequence of sequences) {
    const items = sequence.frames ?? sequence.logMel ?? sequence;
    for (const frame of items) frames.push(frame);
  }
  return frames;
}
export function fadLike(referenceSequences, generatedSequences, options = {}) {
  const referenceFrames = flattenSequences(referenceSequences);
  const generatedFrames = flattenSequences(generatedSequences);
  const maxDims = options.maxDims ?? 12;
  const slice = (frames) => frames.map((frame) => frame.slice(0, maxDims));
  const reference = slice(referenceFrames);
  const generated = slice(generatedFrames);
  return frechetDistance(
    featureMean(reference),
    covarianceMatrix(reference),
    featureMean(generated),
    covarianceMatrix(generated),
  );
}
export function codebookMetrics(indices, codebookSize) {
  const counts = new Array(codebookSize).fill(0);
  for (const index of indices) if (index >= 0 && index < codebookSize) counts[index]++;
  const total = Math.max(1, indices.length);
  let entropy = 0;
  let used = 0;
  for (const count of counts) {
    if (count > 0) {
      used++;
      const probability = count / total;
      entropy -= probability * Math.log(probability);
    }
  }
  return { used, usageFraction: used / codebookSize, entropy, perplexity: Math.exp(entropy) };
}
export function tokenEntropy(tokens) {
  const counts = new Map();
  for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) {
    const probability = count / Math.max(1, tokens.length);
    entropy -= probability * Math.log(probability);
  }
  return entropy;
}
export function tokenRepetitionRate(tokens, ngram = 2) {
  if (tokens.length < ngram) return 0;
  const seen = new Set();
  let repeated = 0;
  let total = 0;
  for (let i = 0; i + ngram <= tokens.length; i++) {
    const key = tokens.slice(i, i + ngram).join(",");
    if (seen.has(key)) repeated++;
    seen.add(key);
    total++;
  }
  return total ? repeated / total : 0;
}
export function onsetEnvelope(waveform, hop = 128) {
  const energies = [];
  for (let start = 0; start < waveform.length; start += hop) {
    energies.push(rmsEnergy(waveform.slice(start, start + hop)));
  }
  const onsets = [0];
  for (let i = 1; i < energies.length; i++) onsets.push(Math.max(0, energies[i] - energies[i - 1]));
  return onsets;
}
export function detectOnsets(waveform, options = {}) {
  const envelope = onsetEnvelope(waveform, options.hop ?? 128);
  const threshold = (options.thresholdFactor ?? 2.5) * (meanOf(envelope) + stdOf(envelope) * 0.5);
  const onsets = [];
  for (let i = 1; i < envelope.length - 1; i++) {
    if (envelope[i] > threshold && envelope[i] >= envelope[i - 1] && envelope[i] >= envelope[i + 1]) onsets.push(i);
  }
  return onsets;
}
export function onsetF1(referenceWaveform, generatedWaveform, toleranceFrames = 2) {
  const reference = detectOnsets(referenceWaveform);
  const generated = detectOnsets(generatedWaveform);
  if (!reference.length && !generated.length) return 1;
  let matches = 0;
  const used = new Set();
  for (const onset of generated) {
    const matchIndex = reference.findIndex((candidate, index) => !used.has(index) && Math.abs(candidate - onset) <= toleranceFrames);
    if (matchIndex >= 0) {
      matches++;
      used.add(matchIndex);
    }
  }
  const precision = generated.length ? matches / generated.length : 0;
  const recall = reference.length ? matches / reference.length : 0;
  return precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
}
export function evaluateWaveformPair(reference, generated, options = {}) {
  const sampleRate = options.sampleRate ?? 8000;
  const melOptions = {
    sampleRate,
    fftSize: options.fftSize ?? 256,
    hop: options.hop ?? 64,
    nMels: options.nMels ?? 24,
  };
  const referenceMel = melSpectrogram(reference, melOptions);
  const generatedMel = melSpectrogram(generated, melOptions);
  const referencePitch = pitchContour(reference, sampleRate, { frameLength: 512, hop: 128 });
  const generatedPitch = pitchContour(generated, sampleRate, { frameLength: 512, hop: 128 });
  return {
    melDistance: melDistance(referenceMel.logMel, generatedMel.logMel),
    melMae: melMae(referenceMel.logMel, generatedMel.logMel),
    logSpectralDistance: logSpectralDistance(referenceMel.mag, generatedMel.mag),
    spectralConvergence: spectralConvergence(referenceMel.mag, generatedMel.mag),
    snrDb: snrDb(reference, generated),
    pitchAccuracy: pitchAccuracy(referencePitch, generatedPitch, options.toleranceCents ?? 100),
    pitchError: pitchErrorCents(referencePitch, generatedPitch),
    onsetF1: onsetF1(reference, generated),
    fadLike: fadLike([referenceMel.logMel], [generatedMel.logMel]),
  };
}
export function evaluateGeneratedSet(referenceClips, generatedWaveforms, options = {}) {
  const pairs = [];
  const count = Math.min(referenceClips.length, generatedWaveforms.length);
  for (let i = 0; i < count; i++) {
    const reference = referenceClips[i].waveform ?? referenceClips[i];
    pairs.push(evaluateWaveformPair(reference, generatedWaveforms[i], options));
  }
  const average = (key) => meanOf(pairs.map((pair) => pair[key]));
  return {
    count,
    melDistance: average("melDistance"),
    snrDb: average("snrDb"),
    pitchAccuracy: average("pitchAccuracy"),
    onsetF1: average("onsetF1"),
    pairs,
  };
}
export function dominantPitch(waveform, sampleRate) {
  return estimatePitchAutocorr(waveform, sampleRate);
}
export function clampMetric(value, min = 0, max = 1) {
  return clamp(value, min, max);
}
