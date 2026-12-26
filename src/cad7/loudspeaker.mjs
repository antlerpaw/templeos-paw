import {
  assertFinite,
  assertNonNegative,
  assertPositive,
  clamp,
  speedOfSound,
} from "./core.mjs";

export function besselJ1(x) {
  assertFinite(x, "x");
  if (x === 0) {
    return 0;
  }
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  let sum = 0;
  let term = ax / 2;
  for (let k = 0; k < 60; k++) {
    sum += term;
    const ratio = (-(ax * ax) / 4) / ((k + 1) * (k + 2));
    term *= ratio;
    if (Math.abs(term) < 1e-16) {
      break;
    }
  }
  return sign * sum;
}

export function pistonDirectivity(ka, thetaRadians) {
  assertNonNegative(ka, "ka");
  assertFinite(thetaRadians, "thetaRadians");
  const argument = ka * Math.sin(thetaRadians);
  if (Math.abs(argument) < 1e-9) {
    return 1;
  }
  return (2 * besselJ1(argument)) / argument;
}

export function pistonDirectivityAtFrequency(frequency, radius, thetaRadians, temperatureC = 20) {
  assertPositive(frequency, "frequency");
  assertPositive(radius, "radius");
  const ka = ((2 * Math.PI * frequency) / speedOfSound(temperatureC)) * radius;
  return pistonDirectivity(ka, thetaRadians);
}

export function directivityIndexFromPattern(patternFn, steps = 720) {
  if (typeof patternFn !== "function") {
    throw new TypeError("patternFn must be a function of theta in radians");
  }
  let integral = 0;
  for (let i = 0; i <= steps; i++) {
    const theta = (i / steps) * Math.PI;
    const weight = i === 0 || i === steps ? 0.5 : 1;
    const value = patternFn(theta);
    integral += weight * value * value * Math.sin(theta);
  }
  integral *= Math.PI / steps;
  const averagePower = integral / 2;
  const onAxis = patternFn(0);
  if (averagePower <= 0 || onAxis === 0) {
    return -Infinity;
  }
  return 10 * Math.log10((onAxis * onAxis) / averagePower);
}

export function pistonDirectivityIndex(frequency, radius, temperatureC = 20) {
  assertPositive(frequency, "frequency");
  assertPositive(radius, "radius");
  const ka = ((2 * Math.PI * frequency) / speedOfSound(temperatureC)) * radius;
  const pattern = (theta) => {
    if (theta > Math.PI / 2) {
      return 0;
    }
    return pistonDirectivity(ka, theta);
  };
  return directivityIndexFromPattern(pattern);
}

export function firstOrderPattern(thetaRadians, blend = 0.5) {
  assertFinite(thetaRadians, "thetaRadians");
  const a = clamp(blend, 0, 1);
  return a + (1 - a) * Math.cos(thetaRadians);
}

export function patternNameForBlend(blend) {
  const a = clamp(blend, 0, 1);
  if (a > 0.95) {
    return "omnidirectional";
  }
  if (a > 0.6) {
    return "subcardioid";
  }
  if (a > 0.4) {
    return "cardioid";
  }
  if (a > 0.15) {
    return "hypercardioid";
  }
  return "figure-of-eight";
}

export function cardioidPattern(thetaRadians) {
  return 0.5 * (1 + Math.cos(thetaRadians));
}

export function dipolePattern(thetaRadians) {
  return Math.cos(thetaRadians);
}

export function hypercardioidPattern(thetaRadians) {
  return 0.25 + 0.75 * Math.cos(thetaRadians);
}

export function polarResponse(patternFn, angleCount = 72) {
  if (!Number.isInteger(angleCount) || angleCount < 4) {
    throw new RangeError("angleCount must be an integer >= 4");
  }
  const points = [];
  for (let i = 0; i < angleCount; i++) {
    const theta = (i / angleCount) * 2 * Math.PI;
    const value = patternFn(theta);
    points.push({
      theta,
      thetaDegrees: (theta * 180) / Math.PI,
      value,
      levelDb: 20 * Math.log10(Math.max(Math.abs(value), 1e-9)),
    });
  }
  return points;
}

export function beamwidthDegrees(patternFn, dropDb = -6) {
  assertFinite(dropDb, "dropDb");
  const threshold = Math.pow(10, dropDb / 20);
  const onAxis = Math.abs(patternFn(0));
  let halfAngle = Math.PI;
  const steps = 3600;
  for (let i = 1; i <= steps; i++) {
    const theta = (i / steps) * Math.PI;
    if (Math.abs(patternFn(theta)) <= threshold * onAxis) {
      halfAngle = theta;
      break;
    }
  }
  return (2 * halfAngle * 180) / Math.PI;
}

export function lineArrayFactor(elementCount, spacing, frequency, thetaRadians, temperatureC = 20) {
  if (!Number.isInteger(elementCount) || elementCount < 1) {
    throw new RangeError("elementCount must be a positive integer");
  }
  assertPositive(spacing, "spacing");
  assertPositive(frequency, "frequency");
  const k = (2 * Math.PI * frequency) / speedOfSound(temperatureC);
  const psi = k * spacing * Math.sin(thetaRadians);
  if (Math.abs(Math.sin(psi / 2)) < 1e-12) {
    return 1;
  }
  return (
    Math.sin((elementCount * psi) / 2) /
    (elementCount * Math.sin(psi / 2))
  );
}

export function arrayGratingLobeFrequency(spacing, maxSteeringDegrees = 0, temperatureC = 20) {
  assertPositive(spacing, "spacing");
  const sinSteer = Math.sin((Math.abs(maxSteeringDegrees) * Math.PI) / 180);
  return speedOfSound(temperatureC) / (spacing * (1 + sinSteer));
}

export function combFilterResponse(pathDifference, frequency, temperatureC = 20) {
  assertNonNegative(pathDifference, "pathDifference");
  assertPositive(frequency, "frequency");
  const k = (2 * Math.PI * frequency) / speedOfSound(temperatureC);
  return Math.abs(Math.cos((k * pathDifference) / 2));
}

export function combNotchFrequencies(pathDifference, maxFrequency = 10000, temperatureC = 20) {
  assertPositive(pathDifference, "pathDifference");
  const c = speedOfSound(temperatureC);
  const firstNotch = c / (2 * pathDifference);
  const spacing = c / pathDifference;
  const notches = [];
  for (let f = firstNotch; f <= maxFrequency; f += spacing) {
    notches.push(f);
  }
  return notches;
}

export function splAtDistance(splAtReference, distance, referenceDistance = 1) {
  assertFinite(splAtReference, "splAtReference");
  assertPositive(distance, "distance");
  assertPositive(referenceDistance, "referenceDistance");
  return splAtReference - 20 * Math.log10(distance / referenceDistance);
}

export function splFromPowerAndDirectivity(soundPowerLevelDb, distance, directivityIndexDb = 0) {
  assertFinite(soundPowerLevelDb, "soundPowerLevelDb");
  assertPositive(distance, "distance");
  return (
    soundPowerLevelDb +
    directivityIndexDb -
    20 * Math.log10(distance) -
    11
  );
}

export function sensitivityToPowerLevel(sensitivityDbAt1W1m, directivityIndexDb = 0) {
  assertFinite(sensitivityDbAt1W1m, "sensitivityDbAt1W1m");
  return sensitivityDbAt1W1m - directivityIndexDb + 11;
}

export function maxSpl(sensitivityDb, powerWatts, distance = 1) {
  assertFinite(sensitivityDb, "sensitivityDb");
  assertPositive(powerWatts, "powerWatts");
  assertPositive(distance, "distance");
  return sensitivityDb + 10 * Math.log10(powerWatts) - 20 * Math.log10(distance);
}

export function requiredPower(sensitivityDb, targetSplDb, distance = 1, headroomDb = 0) {
  assertFinite(sensitivityDb, "sensitivityDb");
  assertFinite(targetSplDb, "targetSplDb");
  assertPositive(distance, "distance");
  const neededAtOneMetre = targetSplDb + 20 * Math.log10(distance) + headroomDb;
  return Math.pow(10, (neededAtOneMetre - sensitivityDb) / 10);
}

export function baffleStepFrequency(baffleWidth, temperatureC = 20) {
  assertPositive(baffleWidth, "baffleWidth");
  return 115 / baffleWidth * (speedOfSound(temperatureC) / 343);
}

export function driverPistonArea(radius) {
  assertPositive(radius, "radius");
  return Math.PI * radius * radius;
}

export function volumeDisplacement(radius, excursion) {
  assertPositive(radius, "radius");
  assertNonNegative(excursion, "excursion");
  return driverPistonArea(radius) * excursion;
}

export function sealedBoxResponse(frequency, driver) {
  assertPositive(frequency, "frequency");
  const { fs, qts, vas, boxVolume } = driver;
  assertPositive(fs, "driver.fs");
  assertPositive(qts, "driver.qts");
  assertPositive(vas, "driver.vas");
  assertPositive(boxVolume, "driver.boxVolume");
  const alpha = vas / boxVolume;
  const fc = fs * Math.sqrt(1 + alpha);
  const qtc = qts * Math.sqrt(1 + alpha);
  const ratio = frequency / fc;
  const numerator = ratio * ratio;
  const denominator = Math.sqrt(
    (1 - ratio * ratio) ** 2 + (ratio / qtc) ** 2,
  );
  const magnitude = numerator / denominator;
  return {
    fc,
    qtc,
    magnitude,
    magnitudeDb: 20 * Math.log10(Math.max(magnitude, 1e-12)),
    f3: sealedF3(fc, qtc),
  };
}

export function sealedF3(fc, qtc) {
  assertPositive(fc, "fc");
  assertPositive(qtc, "qtc");
  const term = 1 / (qtc * qtc) - 2;
  const ratioSquared =
    (term + Math.sqrt(term * term + 4)) / 2;
  return fc * Math.sqrt(Math.max(ratioSquared, 0));
}

export function portTuningFrequency(options) {
  const { boxVolume, portArea, portLength, portRadius, temperatureC = 20 } = options;
  assertPositive(boxVolume, "boxVolume");
  assertPositive(portArea, "portArea");
  assertPositive(portLength, "portLength");
  const radius = portRadius ?? Math.sqrt(portArea / Math.PI);
  const effectiveLength = portLength + 1.46 * radius;
  const c = speedOfSound(temperatureC);
  return (c / (2 * Math.PI)) * Math.sqrt(portArea / (boxVolume * effectiveLength));
}

export function requiredPortLength(targetFrequency, boxVolume, portArea, options = {}) {
  assertPositive(targetFrequency, "targetFrequency");
  assertPositive(boxVolume, "boxVolume");
  assertPositive(portArea, "portArea");
  const radius = options.portRadius ?? Math.sqrt(portArea / Math.PI);
  const c = speedOfSound(options.temperatureC ?? 20);
  const omega = 2 * Math.PI * targetFrequency;
  const effectiveLength = (portArea * c * c) / (omega * omega * boxVolume);
  return effectiveLength - 1.46 * radius;
}

export function portedBoxResponse(frequency, driver) {
  assertPositive(frequency, "frequency");
  const { fs, qts, vas, boxVolume, tuningFrequency } = driver;
  assertPositive(fs, "driver.fs");
  assertPositive(qts, "driver.qts");
  assertPositive(vas, "driver.vas");
  assertPositive(boxVolume, "driver.boxVolume");
  assertPositive(tuningFrequency, "driver.tuningFrequency");
  const alpha = vas / boxVolume;
  const h = tuningFrequency / fs;
  const ratio = frequency / fs;
  const a = 1;
  const b = 1 / qts;
  const cCoef = 1 + alpha + h * h;
  const d = h * h / qts;
  const e = h * h;
  const numerator = ratio ** 4;
  const realPart =
    numerator - cCoef * ratio * ratio + e;
  const imagPart = -b * ratio ** 3 + d * ratio;
  const denominator = Math.sqrt(realPart * realPart + imagPart * imagPart);
  void a;
  const magnitude = numerator / Math.max(denominator, 1e-12);
  return {
    tuningFrequency,
    alpha,
    magnitude,
    magnitudeDb: 20 * Math.log10(Math.max(magnitude, 1e-12)),
  };
}

export function linkwitzRileyMagnitude(frequency, crossoverFrequency, order = 4) {
  assertPositive(frequency, "frequency");
  assertPositive(crossoverFrequency, "crossoverFrequency");
  if (![2, 4, 8].includes(order)) {
    throw new RangeError("Linkwitz-Riley order must be 2, 4 or 8");
  }
  const ratio = frequency / crossoverFrequency;
  const lowpass = 1 / (1 + Math.pow(ratio, order));
  const highpass = Math.pow(ratio, order) / (1 + Math.pow(ratio, order));
  return {
    lowpass,
    highpass,
    lowpassDb: 20 * Math.log10(Math.max(lowpass, 1e-12)),
    highpassDb: 20 * Math.log10(Math.max(highpass, 1e-12)),
    sum: lowpass + highpass,
  };
}

export function crossoverComponentValues(crossoverFrequency, impedance, order = 1) {
  assertPositive(crossoverFrequency, "crossoverFrequency");
  assertPositive(impedance, "impedance");
  const omega = 2 * Math.PI * crossoverFrequency;
  if (order === 1) {
    return {
      inductorHenry: impedance / omega,
      capacitorFarad: 1 / (omega * impedance),
    };
  }
  if (order === 2) {
    const q = Math.SQRT1_2;
    return {
      inductorHenry: (impedance * Math.SQRT2) / omega,
      capacitorFarad: 1 / (omega * impedance * Math.SQRT2),
      q,
    };
  }
  throw new RangeError("only first and second order values are provided");
}

export function thieleSmallEfficiency(fs, qes, vasLitres) {
  assertPositive(fs, "fs");
  assertPositive(qes, "qes");
  assertPositive(vasLitres, "vasLitres");
  const vasCubicMetres = vasLitres / 1000;
  const efficiency =
    (4 * Math.PI * Math.PI * fs ** 3 * vasCubicMetres) /
    (343 ** 3 * qes);
  return {
    efficiency,
    efficiencyPercent: efficiency * 100,
    sensitivityDb: 112.2 + 10 * Math.log10(efficiency),
  };
}

export function speakerPlacementModes(room, speakerPosition) {
  const distances = [
    { wall: "west", distance: speakerPosition.x },
    { wall: "east", distance: room.length - speakerPosition.x },
    { wall: "south", distance: speakerPosition.y },
    { wall: "north", distance: room.width - speakerPosition.y },
    { wall: "floor", distance: speakerPosition.z },
  ];
  return distances.map((entry) => ({
    ...entry,
    quarterWaveNotchHz: room.speedOfSound / (4 * Math.max(entry.distance, 0.01)),
    roundTripMs: (2 * entry.distance / room.speedOfSound) * 1000,
  }));
}

export function stereoTriangle(listenerDistance, speakerSeparation) {
  assertPositive(listenerDistance, "listenerDistance");
  assertPositive(speakerSeparation, "speakerSeparation");
  const halfAngle = Math.atan2(speakerSeparation / 2, listenerDistance);
  return {
    includedAngleDegrees: (2 * halfAngle * 180) / Math.PI,
    distanceToEachSpeaker: Math.hypot(listenerDistance, speakerSeparation / 2),
    idealSeparationFor60Degrees: 2 * listenerDistance * Math.tan(Math.PI / 6),
  };
}
