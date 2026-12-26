import {
  assertFinite,
  assertNonNegative,
  assertPositive,
  clamp,
  speedOfSound,
  toVec3,
  vecDistance,
} from "./core.mjs";
import { convolve, crossCorrelation } from "./fft.mjs";

export const DEFAULT_HEAD_RADIUS = 0.0875;

export function woodworthItd(azimuthRadians, headRadius = DEFAULT_HEAD_RADIUS, temperatureC = 20) {
  assertFinite(azimuthRadians, "azimuthRadians");
  assertPositive(headRadius, "headRadius");
  const c = speedOfSound(temperatureC);
  let theta = azimuthRadians;
  while (theta > Math.PI) {
    theta -= 2 * Math.PI;
  }
  while (theta < -Math.PI) {
    theta += 2 * Math.PI;
  }
  const magnitude = Math.abs(theta);
  let pathFactor;
  if (magnitude <= Math.PI / 2) {
    pathFactor = magnitude + Math.sin(magnitude);
  } else {
    pathFactor = Math.PI - magnitude + Math.sin(magnitude);
  }
  const sign = theta >= 0 ? 1 : -1;
  return (sign * headRadius * pathFactor) / c;
}

export function simpleItd(azimuthRadians, earSpacing = 0.175, temperatureC = 20) {
  assertFinite(azimuthRadians, "azimuthRadians");
  assertPositive(earSpacing, "earSpacing");
  return (earSpacing * Math.sin(azimuthRadians)) / speedOfSound(temperatureC);
}

export function ildDb(frequency, azimuthRadians, headRadius = DEFAULT_HEAD_RADIUS, temperatureC = 20) {
  assertPositive(frequency, "frequency");
  assertFinite(azimuthRadians, "azimuthRadians");
  assertPositive(headRadius, "headRadius");
  const c = speedOfSound(temperatureC);
  const ka = ((2 * Math.PI * frequency) / c) * headRadius;
  const maxIld = (24 * ka * ka) / (ka * ka + 9);
  return maxIld * Math.sin(azimuthRadians);
}

export function earPositions(headCentre, facingAzimuth = 0, headRadius = DEFAULT_HEAD_RADIUS) {
  const centre = toVec3(headCentre, "headCentre");
  assertPositive(headRadius, "headRadius");
  const leftDirection = {
    x: -Math.sin(facingAzimuth),
    y: Math.cos(facingAzimuth),
    z: 0,
  };
  return {
    left: {
      x: centre.x + leftDirection.x * headRadius,
      y: centre.y + leftDirection.y * headRadius,
      z: centre.z,
    },
    right: {
      x: centre.x - leftDirection.x * headRadius,
      y: centre.y - leftDirection.y * headRadius,
      z: centre.z,
    },
    centre,
  };
}

export function sourceCuesForListener(source, headCentre, options = {}) {
  const facingAzimuth = options.facingAzimuth ?? 0;
  const headRadius = options.headRadius ?? DEFAULT_HEAD_RADIUS;
  const temperatureC = options.temperatureC ?? 20;
  const src = toVec3(source, "source");
  const ears = earPositions(headCentre, facingAzimuth, headRadius);
  const dx = src.x - ears.centre.x;
  const dy = src.y - ears.centre.y;
  const dz = src.z - ears.centre.z;
  const distance = Math.hypot(dx, dy, dz);
  const worldAzimuth = Math.atan2(dy, dx);
  let relativeAzimuth = worldAzimuth - facingAzimuth;
  while (relativeAzimuth > Math.PI) {
    relativeAzimuth -= 2 * Math.PI;
  }
  while (relativeAzimuth < -Math.PI) {
    relativeAzimuth += 2 * Math.PI;
  }
  const elevation = Math.asin(clamp(dz / Math.max(distance, 1e-9), -1, 1));
  const leftDistance = vecDistance(src, ears.left);
  const rightDistance = vecDistance(src, ears.right);
  const c = speedOfSound(temperatureC);
  return {
    distance,
    azimuth: relativeAzimuth,
    azimuthDegrees: (relativeAzimuth * 180) / Math.PI,
    elevation,
    elevationDegrees: (elevation * 180) / Math.PI,
    leftDistance,
    rightDistance,
    leftDelay: leftDistance / c,
    rightDelay: rightDistance / c,
    itdSeconds: (rightDistance - leftDistance) / c,
    woodworthItdSeconds: woodworthItd(relativeAzimuth, headRadius, temperatureC),
    ildDbAt1k: ildDb(1000, relativeAzimuth, headRadius, temperatureC),
    ildDbAt4k: ildDb(4000, relativeAzimuth, headRadius, temperatureC),
    ears,
  };
}

export function headShadowLowpassCoefficient(azimuthRadians, sampleRate, ear = "left") {
  assertFinite(azimuthRadians, "azimuthRadians");
  assertPositive(sampleRate, "sampleRate");
  const side = ear === "left" ? 1 : -1;
  const facingFactor = 0.5 + 0.5 * Math.sin(azimuthRadians) * side;
  const cutoff = 800 + facingFactor * 12000;
  const alpha = 1 - Math.exp((-2 * Math.PI * cutoff) / sampleRate);
  return { cutoffHz: cutoff, alpha: clamp(alpha, 0, 1), facingFactor };
}

export function generateHrir(azimuthRadians, options = {}) {
  const sampleRate = options.sampleRate ?? 44100;
  const duration = options.duration ?? 0.005;
  const ear = options.ear ?? "left";
  const headRadius = options.headRadius ?? DEFAULT_HEAD_RADIUS;
  assertPositive(sampleRate, "sampleRate");
  assertPositive(duration, "duration");
  const itd = woodworthItd(azimuthRadians, headRadius, options.temperatureC ?? 20);
  const earDelay = ear === "left" ? Math.max(0, -itd) : Math.max(0, itd);
  const baseDelay = headRadius / speedOfSound(options.temperatureC ?? 20);
  const totalDelay = baseDelay + earDelay;
  const sampleCount = Math.max(8, Math.round(duration * sampleRate));
  const hrir = new Float64Array(sampleCount);
  const { alpha } = headShadowLowpassCoefficient(azimuthRadians, sampleRate, ear);
  const delaySamples = totalDelay * sampleRate;
  const integerDelay = Math.floor(delaySamples);
  const fraction = delaySamples - integerDelay;
  let state = 0;
  for (let i = integerDelay; i < sampleCount; i++) {
    const input =
      i === integerDelay
        ? 1 - fraction
        : i === integerDelay + 1
          ? fraction
          : 0;
    state += alpha * (input - state);
    hrir[i] = state;
  }
  const gainDb = ildDb(2000, azimuthRadians, headRadius) / 2;
  const earGain = Math.pow(10, ((ear === "left" ? gainDb : -gainDb)) / 20);
  for (let i = 0; i < sampleCount; i++) {
    hrir[i] *= earGain;
  }
  return { samples: hrir, sampleRate, delaySeconds: totalDelay, ear, azimuthRadians };
}

export function binauralPair(source, headCentre, options = {}) {
  const cues = sourceCuesForListener(source, headCentre, options);
  const left = generateHrir(cues.azimuth, { ...options, ear: "left" });
  const right = generateHrir(cues.azimuth, { ...options, ear: "right" });
  return { cues, left, right };
}

export function binauralizeMono(signal, source, headCentre, options = {}) {
  const { cues, left, right } = binauralPair(source, headCentre, options);
  const distanceGain = 1 / Math.max(cues.distance, 0.1);
  const scaled = Float64Array.from(signal, (sample) => sample * distanceGain);
  return {
    left: convolve(scaled, left.samples),
    right: convolve(scaled, right.samples),
    cues,
    sampleRate: options.sampleRate ?? 44100,
  };
}

export function binauralRir(roomRir, source, headCentre, options = {}) {
  const { cues, left, right } = binauralPair(source, headCentre, options);
  return {
    left: convolve(roomRir, left.samples),
    right: convolve(roomRir, right.samples),
    cues,
    sampleRate: options.sampleRate ?? 44100,
  };
}

export function interauralCrossCorrelation(left, right, sampleRate, maxItdMs = 1) {
  assertPositive(sampleRate, "sampleRate");
  assertPositive(maxItdMs, "maxItdMs");
  const maxLag = Math.max(1, Math.round((maxItdMs / 1000) * sampleRate));
  const correlations = crossCorrelation(left, right, maxLag);
  let best = correlations[0];
  for (const entry of correlations) {
    if (entry.correlation > best.correlation) {
      best = entry;
    }
  }
  return {
    iacc: clamp(best.correlation, -1, 1),
    lagSamples: best.lag,
    lagSeconds: best.lag / sampleRate,
    correlations,
  };
}

export function earlyIacc(leftRir, rightRir, sampleRate, windowMs = 80) {
  assertPositive(sampleRate, "sampleRate");
  assertPositive(windowMs, "windowMs");
  const sampleCount = Math.min(
    leftRir.length,
    rightRir.length,
    Math.round((windowMs / 1000) * sampleRate),
  );
  const leftSlice = leftRir.slice(0, sampleCount);
  const rightSlice = rightRir.slice(0, sampleCount);
  return interauralCrossCorrelation(leftSlice, rightSlice, sampleRate);
}

export function pinnaNotchFrequency(elevationRadians) {
  assertFinite(elevationRadians, "elevationRadians");
  const elevationDegrees = (elevationRadians * 180) / Math.PI;
  return clamp(8000 + elevationDegrees * 60, 5000, 14000);
}

export function coneOfConfusionAzimuths(azimuthRadians) {
  assertFinite(azimuthRadians, "azimuthRadians");
  const front = azimuthRadians;
  const back = Math.PI - azimuthRadians;
  return {
    frontAzimuth: front,
    backAzimuth: back,
    sharedItdSeconds: woodworthItd(front),
  };
}

export function duplexTheoryCrossover(headRadius = DEFAULT_HEAD_RADIUS) {
  assertPositive(headRadius, "headRadius");
  const wavelengthAtCrossover = 2 * Math.PI * headRadius;
  return speedOfSound(20) / wavelengthAtCrossover;
}

export function localisationBlur(azimuthRadians) {
  assertFinite(azimuthRadians, "azimuthRadians");
  const frontFactor = Math.abs(Math.cos(azimuthRadians));
  return {
    azimuthDegrees: (azimuthRadians * 180) / Math.PI,
    blurDegrees: 1 + 9 * (1 - frontFactor),
    dominantCue:
      Math.abs(azimuthRadians) < Math.PI / 4 ? "ITD and ILD" : "ILD",
  };
}

export function applyInterauralDelay(signal, delaySeconds, sampleRate) {
  assertNonNegative(delaySeconds, "delaySeconds");
  assertPositive(sampleRate, "sampleRate");
  const delaySamples = delaySeconds * sampleRate;
  const integerDelay = Math.floor(delaySamples);
  const fraction = delaySamples - integerDelay;
  const output = new Float64Array(signal.length + integerDelay + 1);
  for (let i = 0; i < signal.length; i++) {
    output[i + integerDelay] += signal[i] * (1 - fraction);
    output[i + integerDelay + 1] += signal[i] * fraction;
  }
  return output;
}

export function stereoPanLaw(pan, law = "constant-power") {
  assertFinite(pan, "pan");
  const clampedPan = clamp(pan, -1, 1);
  if (law === "constant-power") {
    const angle = ((clampedPan + 1) * Math.PI) / 4;
    return { leftGain: Math.cos(angle), rightGain: Math.sin(angle) };
  }
  if (law === "linear") {
    return {
      leftGain: 0.5 * (1 - clampedPan),
      rightGain: 0.5 * (1 + clampedPan),
    };
  }
  if (law === "minus-4.5db") {
    const angle = ((clampedPan + 1) * Math.PI) / 4;
    const scale = Math.pow(10, -4.5 / 20) / Math.cos(Math.PI / 4);
    return {
      leftGain: Math.cos(angle) * scale * Math.SQRT1_2 * Math.SQRT2,
      rightGain: Math.sin(angle) * scale * Math.SQRT1_2 * Math.SQRT2,
    };
  }
  throw new RangeError(`unknown pan law "${law}"`);
}

export function azimuthFromItd(itdSeconds, headRadius = DEFAULT_HEAD_RADIUS, temperatureC = 20) {
  assertFinite(itdSeconds, "itdSeconds");
  let low = -Math.PI / 2;
  let high = Math.PI / 2;
  for (let iteration = 0; iteration < 80; iteration++) {
    const mid = (low + high) / 2;
    const value = woodworthItd(mid, headRadius, temperatureC);
    if (value < itdSeconds) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return (low + high) / 2;
}
