import {
  OCTAVE_BANDS,
  assertFinite,
  assertNonNegative,
  assertPositive,
  clamp,
  linearRegression,
} from "./core.mjs";
import { convolve, normalizePeak, octaveBandFilter, peakLevel, rmsLevel } from "./fft.mjs";

export function rirEnergy(rir) {
  let energy = 0;
  for (const sample of rir) {
    energy += sample * sample;
  }
  return energy;
}

export function detectDirectArrival(rir, sampleRate, thresholdDb = -20) {
  assertPositive(sampleRate, "sampleRate");
  const peak = peakLevel(rir);
  if (peak === 0) {
    return { index: 0, time: 0, peak };
  }
  const threshold = peak * Math.pow(10, thresholdDb / 20);
  for (let i = 0; i < rir.length; i++) {
    if (Math.abs(rir[i]) >= threshold) {
      return { index: i, time: i / sampleRate, peak };
    }
  }
  return { index: 0, time: 0, peak };
}

export function energyDecayCurve(rir, sampleRate) {
  assertPositive(sampleRate, "sampleRate");
  const total = rirEnergy(rir);
  if (total <= 0) {
    return Array.from(rir, (_, index) => ({
      time: index / sampleRate,
      levelDb: -Infinity,
    }));
  }
  const curve = new Array(rir.length);
  let remaining = total;
  for (let i = 0; i < rir.length; i++) {
    curve[i] = {
      time: i / sampleRate,
      levelDb: 10 * Math.log10(Math.max(remaining / total, 1e-15)),
    };
    remaining -= rir[i] * rir[i];
  }
  return curve;
}

export function decaySlopeRt60(curve, fromDb, toDb, timeOffset = 0) {
  assertFinite(fromDb, "fromDb");
  assertFinite(toDb, "toDb");
  if (toDb >= fromDb) {
    throw new RangeError("toDb must be below fromDb");
  }
  const points = curve.filter(
    (point) => point.levelDb <= fromDb && point.levelDb >= toDb,
  );
  if (points.length < 2) {
    return {
      rt60: NaN,
      slopeDbPerSecond: NaN,
      correlation: NaN,
      pointsUsed: points.length,
      fromDb,
      toDb,
    };
  }
  const regression = linearRegression(
    points.map((point) => point.time - timeOffset),
    points.map((point) => point.levelDb),
  );
  return {
    rt60: regression.slope < 0 ? -60 / regression.slope : Infinity,
    slopeDbPerSecond: regression.slope,
    correlation: regression.correlation,
    pointsUsed: points.length,
    fromDb,
    toDb,
  };
}

export function rirDecayMetrics(rir, sampleRate) {
  const arrival = detectDirectArrival(rir, sampleRate);
  const trimmed = rir.slice(arrival.index);
  const curve = energyDecayCurve(trimmed, sampleRate);
  const edt = decaySlopeRt60(curve, 0, -10);
  const t20 = decaySlopeRt60(curve, -5, -25);
  const t30 = decaySlopeRt60(curve, -5, -35);
  const t10 = decaySlopeRt60(curve, -5, -15);
  return {
    directArrivalTime: arrival.time,
    edt: edt.rt60,
    t10: t10.rt60,
    t20: t20.rt60,
    t30: t30.rt60,
    details: { edt, t10, t20, t30 },
    decayCurve: curve,
  };
}

export function clarity(rir, sampleRate, earlyMs) {
  assertPositive(sampleRate, "sampleRate");
  assertPositive(earlyMs, "earlyMs");
  const arrival = detectDirectArrival(rir, sampleRate);
  const splitIndex = arrival.index + Math.round((earlyMs / 1000) * sampleRate);
  let earlyEnergy = 0;
  let lateEnergy = 0;
  for (let i = arrival.index; i < rir.length; i++) {
    const energy = rir[i] * rir[i];
    if (i < splitIndex) {
      earlyEnergy += energy;
    } else {
      lateEnergy += energy;
    }
  }
  if (lateEnergy <= 0) {
    return Infinity;
  }
  if (earlyEnergy <= 0) {
    return -Infinity;
  }
  return 10 * Math.log10(earlyEnergy / lateEnergy);
}

export function definition(rir, sampleRate, earlyMs = 50) {
  assertPositive(sampleRate, "sampleRate");
  const arrival = detectDirectArrival(rir, sampleRate);
  const splitIndex = arrival.index + Math.round((earlyMs / 1000) * sampleRate);
  let earlyEnergy = 0;
  let totalEnergy = 0;
  for (let i = arrival.index; i < rir.length; i++) {
    const energy = rir[i] * rir[i];
    totalEnergy += energy;
    if (i < splitIndex) {
      earlyEnergy += energy;
    }
  }
  if (totalEnergy <= 0) {
    return 0;
  }
  return earlyEnergy / totalEnergy;
}

export function centreTime(rir, sampleRate) {
  assertPositive(sampleRate, "sampleRate");
  const arrival = detectDirectArrival(rir, sampleRate);
  let weightedSum = 0;
  let totalEnergy = 0;
  for (let i = arrival.index; i < rir.length; i++) {
    const energy = rir[i] * rir[i];
    const time = (i - arrival.index) / sampleRate;
    weightedSum += time * energy;
    totalEnergy += energy;
  }
  if (totalEnergy <= 0) {
    return 0;
  }
  return weightedSum / totalEnergy;
}

export function earlyLateFractions(rir, sampleRate, splitMs = 80) {
  const d = definition(rir, sampleRate, splitMs);
  return { earlyFraction: d, lateFraction: 1 - d, splitMs };
}

export function directToReverberantRatio(rir, sampleRate, directWindowMs = 5) {
  assertPositive(sampleRate, "sampleRate");
  assertPositive(directWindowMs, "directWindowMs");
  const arrival = detectDirectArrival(rir, sampleRate);
  const splitIndex =
    arrival.index + Math.round((directWindowMs / 1000) * sampleRate);
  let directEnergy = 0;
  let restEnergy = 0;
  for (let i = arrival.index; i < rir.length; i++) {
    const energy = rir[i] * rir[i];
    if (i < splitIndex) {
      directEnergy += energy;
    } else {
      restEnergy += energy;
    }
  }
  if (restEnergy <= 0) {
    return Infinity;
  }
  return 10 * Math.log10(directEnergy / restEnergy);
}

export function strengthG(rir, sampleRate, calibrationEnergy = 1) {
  assertPositive(calibrationEnergy, "calibrationEnergy");
  const energy = rirEnergy(rir);
  return 10 * Math.log10(Math.max(energy, 1e-20) / calibrationEnergy);
}

export function lateralFraction(leftRir, rightRir) {
  const leftEnergy = rirEnergy(leftRir);
  const rightEnergy = rirEnergy(rightRir);
  const difference = rirEnergy(
    Float64Array.from(leftRir, (value, index) => value - (rightRir[index] ?? 0)),
  );
  const total = leftEnergy + rightEnergy;
  if (total <= 0) {
    return 0;
  }
  return clamp(difference / (2 * total), 0, 1);
}

export const STI_MODULATION_FREQUENCIES = [
  0.63, 0.8, 1.0, 1.25, 1.6, 2.0, 2.5, 3.15, 4.0, 5.0, 6.3, 8.0, 10.0, 12.5,
];
export const STI_BAND_WEIGHTS = [0.13, 0.14, 0.11, 0.12, 0.19, 0.17, 0.14];
export const STI_BANDS = [125, 250, 500, 1000, 2000, 4000, 8000];

export function modulationTransfer(rir, sampleRate, modulationFrequency) {
  assertPositive(sampleRate, "sampleRate");
  assertPositive(modulationFrequency, "modulationFrequency");
  let re = 0;
  let im = 0;
  let total = 0;
  const omega = 2 * Math.PI * modulationFrequency;
  for (let i = 0; i < rir.length; i++) {
    const energy = rir[i] * rir[i];
    const time = i / sampleRate;
    re += energy * Math.cos(omega * time);
    im -= energy * Math.sin(omega * time);
    total += energy;
  }
  if (total <= 0) {
    return 0;
  }
  return clamp(Math.hypot(re, im) / total, 0, 1);
}

export function transmissionIndexFromMtf(mtf) {
  const clamped = clamp(mtf, 0.001, 0.999);
  const apparentSnr = 10 * Math.log10(clamped / (1 - clamped));
  const limitedSnr = clamp(apparentSnr, -15, 15);
  return (limitedSnr + 15) / 30;
}

export function stiFromRir(rir, sampleRate, options = {}) {
  assertPositive(sampleRate, "sampleRate");
  const arrival = detectDirectArrival(rir, sampleRate);
  const trimmed = rir.slice(arrival.index);
  const useBandFiltering = options.bandFiltering ?? true;
  const bandResults = [];
  let weightedSum = 0;
  let weightTotal = 0;
  for (let bandIndex = 0; bandIndex < STI_BANDS.length; bandIndex++) {
    const centre = STI_BANDS[bandIndex];
    let bandSignal = trimmed;
    if (useBandFiltering && centre * Math.SQRT2 < sampleRate / 2) {
      bandSignal = octaveBandFilter(trimmed, centre, sampleRate);
    }
    const modulationIndices = STI_MODULATION_FREQUENCIES.map((frequency) => {
      const mtf = modulationTransfer(bandSignal, sampleRate, frequency);
      return {
        modulationFrequency: frequency,
        mtf,
        transmissionIndex: transmissionIndexFromMtf(mtf),
      };
    });
    const bandTi =
      modulationIndices.reduce((sum, entry) => sum + entry.transmissionIndex, 0) /
      modulationIndices.length;
    const weight = STI_BAND_WEIGHTS[bandIndex];
    weightedSum += weight * bandTi;
    weightTotal += weight;
    bandResults.push({ frequency: centre, transmissionIndex: bandTi, modulationIndices });
  }
  const sti = clamp(weightedSum / weightTotal, 0, 1);
  return {
    sti,
    rating: stiRating(sti),
    bands: bandResults,
    method: "STI-lite (Schroeder modulation transfer, no noise or masking model)",
  };
}

export function stiRating(sti) {
  assertFinite(sti, "sti");
  if (sti < 0.3) {
    return "bad";
  }
  if (sti < 0.45) {
    return "poor";
  }
  if (sti < 0.6) {
    return "fair";
  }
  if (sti < 0.75) {
    return "good";
  }
  return "excellent";
}

export function expectedStiFromRt60(rt60, snrDb = 20) {
  assertPositive(rt60, "rt60");
  assertFinite(snrDb, "snrDb");
  let sum = 0;
  for (const modulationFrequency of STI_MODULATION_FREQUENCIES) {
    const reverbMtf =
      1 /
      Math.sqrt(
        1 + Math.pow((2 * Math.PI * modulationFrequency * rt60) / 13.8, 2),
      );
    const noiseMtf = 1 / (1 + Math.pow(10, -snrDb / 10));
    sum += transmissionIndexFromMtf(reverbMtf * noiseMtf);
  }
  return clamp(sum / STI_MODULATION_FREQUENCIES.length, 0, 1);
}

export function auralize(signal, rir, options = {}) {
  const wet = convolve(signal, rir);
  const dryGain = options.dryGain ?? 0;
  const wetGain = options.wetGain ?? 1;
  const output = new Float64Array(wet.length);
  for (let i = 0; i < wet.length; i++) {
    const dry = i < signal.length ? signal[i] * dryGain : 0;
    output[i] = dry + wet[i] * wetGain;
  }
  if (options.normalize) {
    return normalizePeak(output, options.targetPeak ?? 0.99);
  }
  return output;
}

export function mixDryWet(dry, wet, wetFraction = 0.5) {
  const fraction = clamp(wetFraction, 0, 1);
  const length = Math.max(dry.length, wet.length);
  const output = new Float64Array(length);
  for (let i = 0; i < length; i++) {
    const drySample = i < dry.length ? dry[i] : 0;
    const wetSample = i < wet.length ? wet[i] : 0;
    output[i] = drySample * (1 - fraction) + wetSample * fraction;
  }
  return output;
}

export function syntheticExponentialRir(options = {}) {
  const sampleRate = options.sampleRate ?? 16000;
  const duration = options.duration ?? 2;
  const rt60 = options.rt60 ?? 0.8;
  const seed = options.seed ?? 42;
  assertPositive(sampleRate, "sampleRate");
  assertPositive(duration, "duration");
  assertPositive(rt60, "rt60");
  const sampleCount = Math.round(duration * sampleRate);
  const rir = new Float64Array(sampleCount);
  let state = (Math.floor(Math.abs(seed)) || 1) >>> 0;
  const nextRandom = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const decayConstant = 6.91 / rt60;
  const directDelay = options.directDelay ?? 0.005;
  const directIndex = Math.round(directDelay * sampleRate);
  for (let i = 0; i < sampleCount; i++) {
    const time = i / sampleRate;
    if (time < directDelay) {
      continue;
    }
    const envelope = Math.exp(-decayConstant * (time - directDelay));
    rir[i] = (nextRandom() * 2 - 1) * envelope;
  }
  if (directIndex < sampleCount) {
    rir[directIndex] += options.directAmplitude ?? 1;
  }
  return { samples: rir, sampleRate, rt60, duration };
}

export function fullRirReport(rir, sampleRate) {
  const decay = rirDecayMetrics(rir, sampleRate);
  const sti = stiFromRir(rir, sampleRate);
  return {
    sampleRate,
    durationSeconds: rir.length / sampleRate,
    peak: peakLevel(rir),
    rms: rmsLevel(rir),
    energy: rirEnergy(rir),
    directArrivalTime: decay.directArrivalTime,
    edt: decay.edt,
    t20: decay.t20,
    t30: decay.t30,
    c50: clarity(rir, sampleRate, 50),
    c80: clarity(rir, sampleRate, 80),
    d50: definition(rir, sampleRate, 50),
    centreTimeMs: centreTime(rir, sampleRate) * 1000,
    directToReverberantDb: directToReverberantRatio(rir, sampleRate),
    sti: sti.sti,
    stiRating: sti.rating,
  };
}

export function bandDecayMetrics(multibandRir, sampleRate) {
  return multibandRir.bands.map((band) => {
    const decay = rirDecayMetrics(band.samples, sampleRate);
    return {
      frequency: band.frequency,
      edt: decay.edt,
      t20: decay.t20,
      t30: decay.t30,
      c50: clarity(band.samples, sampleRate, 50),
      c80: clarity(band.samples, sampleRate, 80),
    };
  });
}

export function bassRatio(bandRt60) {
  const lookup = new Map(bandRt60.map((entry) => [entry.frequency, entry.rt60 ?? entry.t30]));
  const low = ((lookup.get(125) ?? NaN) + (lookup.get(250) ?? NaN)) / 2;
  const mid = ((lookup.get(500) ?? NaN) + (lookup.get(1000) ?? NaN)) / 2;
  if (!Number.isFinite(low) || !Number.isFinite(mid) || mid === 0) {
    return NaN;
  }
  return low / mid;
}

export function trebleRatio(bandRt60) {
  const lookup = new Map(bandRt60.map((entry) => [entry.frequency, entry.rt60 ?? entry.t30]));
  const high = ((lookup.get(2000) ?? NaN) + (lookup.get(4000) ?? NaN)) / 2;
  const mid = ((lookup.get(500) ?? NaN) + (lookup.get(1000) ?? NaN)) / 2;
  if (!Number.isFinite(high) || !Number.isFinite(mid) || mid === 0) {
    return NaN;
  }
  return high / mid;
}

export function octaveBandList() {
  return [...OCTAVE_BANDS];
}

export function assertNonNegativeDuration(seconds) {
  return assertNonNegative(seconds, "seconds");
}
