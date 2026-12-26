export const OCTAVE_BANDS = [63, 125, 250, 500, 1000, 2000, 4000, 8000];
export const THIRD_OCTAVE_BANDS = [
  50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000,
  1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000,
];
export const REFERENCE_PRESSURE = 20e-6;
export const REFERENCE_INTENSITY = 1e-12;
export const REFERENCE_POWER = 1e-12;
export const DEFAULT_TEMPERATURE_C = 20;
export const DEFAULT_HUMIDITY = 0.5;
export const DEFAULT_PRESSURE_PA = 101325;

export function assertFinite(value, name) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number, got ${value}`);
  }
  return value;
}

export function assertPositive(value, name) {
  assertFinite(value, name);
  if (value <= 0) {
    throw new RangeError(`${name} must be > 0, got ${value}`);
  }
  return value;
}

export function assertNonNegative(value, name) {
  assertFinite(value, name);
  if (value < 0) {
    throw new RangeError(`${name} must be >= 0, got ${value}`);
  }
  return value;
}

export function clamp(value, lo, hi) {
  assertFinite(value, "value");
  if (lo > hi) {
    throw new RangeError(`clamp lower bound ${lo} exceeds upper bound ${hi}`);
  }
  if (value < lo) {
    return lo;
  }
  if (value > hi) {
    return hi;
  }
  return value;
}

export function lerp(a, b, t) {
  assertFinite(a, "a");
  assertFinite(b, "b");
  assertFinite(t, "t");
  return a + (b - a) * t;
}

export function degreesToRadians(degrees) {
  return (assertFinite(degrees, "degrees") * Math.PI) / 180;
}

export function radiansToDegrees(radians) {
  return (assertFinite(radians, "radians") * 180) / Math.PI;
}

export function speedOfSound(temperatureC = DEFAULT_TEMPERATURE_C, humidity = 0) {
  assertFinite(temperatureC, "temperatureC");
  assertFinite(humidity, "humidity");
  if (temperatureC <= -273.15) {
    throw new RangeError("temperatureC must be above absolute zero");
  }
  const dry = 331.3 * Math.sqrt(1 + temperatureC / 273.15);
  const humidityCorrection = 1 + 0.0014 * clamp(humidity, 0, 1);
  return dry * humidityCorrection;
}

export function airDensity(
  temperatureC = DEFAULT_TEMPERATURE_C,
  pressurePa = DEFAULT_PRESSURE_PA,
) {
  assertPositive(pressurePa, "pressurePa");
  const kelvin = temperatureC + 273.15;
  if (kelvin <= 0) {
    throw new RangeError("temperatureC must be above absolute zero");
  }
  const gasConstantDryAir = 287.05;
  return pressurePa / (gasConstantDryAir * kelvin);
}

export function characteristicImpedance(
  temperatureC = DEFAULT_TEMPERATURE_C,
  pressurePa = DEFAULT_PRESSURE_PA,
) {
  const rho = airDensity(temperatureC, pressurePa);
  const c = speedOfSound(temperatureC);
  return rho * c;
}

export function wavelength(frequency, temperatureC = DEFAULT_TEMPERATURE_C) {
  assertPositive(frequency, "frequency");
  return speedOfSound(temperatureC) / frequency;
}

export function wavenumber(frequency, temperatureC = DEFAULT_TEMPERATURE_C) {
  assertPositive(frequency, "frequency");
  return (2 * Math.PI * frequency) / speedOfSound(temperatureC);
}

export function angularFrequency(frequency) {
  assertNonNegative(frequency, "frequency");
  return 2 * Math.PI * frequency;
}

export function periodOf(frequency) {
  assertPositive(frequency, "frequency");
  return 1 / frequency;
}

export function splFromPressure(pressureRms) {
  assertPositive(pressureRms, "pressureRms");
  return 20 * Math.log10(pressureRms / REFERENCE_PRESSURE);
}

export function pressureFromSpl(splDb) {
  assertFinite(splDb, "splDb");
  return REFERENCE_PRESSURE * Math.pow(10, splDb / 20);
}

export function intensityFromSpl(splDb) {
  assertFinite(splDb, "splDb");
  return REFERENCE_INTENSITY * Math.pow(10, splDb / 10);
}

export function splFromIntensity(intensity) {
  assertPositive(intensity, "intensity");
  return 10 * Math.log10(intensity / REFERENCE_INTENSITY);
}

export function soundPowerLevel(powerWatts) {
  assertPositive(powerWatts, "powerWatts");
  return 10 * Math.log10(powerWatts / REFERENCE_POWER);
}

export function powerFromLevel(levelDb) {
  assertFinite(levelDb, "levelDb");
  return REFERENCE_POWER * Math.pow(10, levelDb / 10);
}

export function addDecibels(levels) {
  if (!Array.isArray(levels) || levels.length === 0) {
    throw new TypeError("levels must be a non-empty array");
  }
  let powerSum = 0;
  for (const level of levels) {
    assertFinite(level, "level");
    powerSum += Math.pow(10, level / 10);
  }
  return 10 * Math.log10(powerSum);
}

export function subtractDecibels(totalDb, partDb) {
  assertFinite(totalDb, "totalDb");
  assertFinite(partDb, "partDb");
  const rest = Math.pow(10, totalDb / 10) - Math.pow(10, partDb / 10);
  if (rest <= 0) {
    return -Infinity;
  }
  return 10 * Math.log10(rest);
}

export function averageDecibels(levels) {
  if (!Array.isArray(levels) || levels.length === 0) {
    throw new TypeError("levels must be a non-empty array");
  }
  return addDecibels(levels) - 10 * Math.log10(levels.length);
}

export function amplitudeToDb(amplitude, reference = 1) {
  assertPositive(Math.abs(amplitude), "amplitude");
  assertPositive(reference, "reference");
  return 20 * Math.log10(Math.abs(amplitude) / reference);
}

export function energyToDb(energy, reference = 1) {
  assertPositive(energy, "energy");
  assertPositive(reference, "reference");
  return 10 * Math.log10(energy / reference);
}

export function dbToAmplitude(db) {
  assertFinite(db, "db");
  return Math.pow(10, db / 20);
}

export function dbToEnergy(db) {
  assertFinite(db, "db");
  return Math.pow(10, db / 10);
}

export function aWeightingDb(frequency) {
  assertPositive(frequency, "frequency");
  const f2 = frequency * frequency;
  const numerator = 12194 * 12194 * f2 * f2;
  const term1 = f2 + 20.6 * 20.6;
  const term2 = Math.sqrt((f2 + 107.7 * 107.7) * (f2 + 737.9 * 737.9));
  const term3 = f2 + 12194 * 12194;
  const response = numerator / (term1 * term2 * term3);
  return 20 * Math.log10(response) + 2.0;
}

export function cWeightingDb(frequency) {
  assertPositive(frequency, "frequency");
  const f2 = frequency * frequency;
  const numerator = 12194 * 12194 * f2;
  const denominator = (f2 + 20.6 * 20.6) * (f2 + 12194 * 12194);
  return 20 * Math.log10(numerator / denominator) + 0.06;
}

export function airAbsorptionDbPerMetre(
  frequency,
  temperatureC = DEFAULT_TEMPERATURE_C,
  humidity = DEFAULT_HUMIDITY,
  pressurePa = DEFAULT_PRESSURE_PA,
) {
  assertPositive(frequency, "frequency");
  assertFinite(temperatureC, "temperatureC");
  const relativeHumidity = clamp(humidity, 0.01, 1) * 100;
  const kelvin = temperatureC + 273.15;
  const pressureRatio = pressurePa / DEFAULT_PRESSURE_PA;
  const saturationExponent =
    -6.8346 * Math.pow(273.16 / kelvin, 1.261) + 4.6151;
  const saturationRatio = Math.pow(10, saturationExponent);
  const molarWater = (relativeHumidity * saturationRatio) / pressureRatio;
  const frOxygen =
    pressureRatio *
    (24 + (4.04e4 * molarWater * (0.02 + molarWater)) / (0.391 + molarWater));
  const frNitrogen =
    pressureRatio *
    Math.pow(kelvin / 293.15, -0.5) *
    (9 +
      280 *
        molarWater *
        Math.exp(-4.17 * (Math.pow(kelvin / 293.15, -1 / 3) - 1)));
  const f2 = frequency * frequency;
  const classicalTerm = 1.84e-11 / pressureRatio;
  const oxygenTerm =
    0.01275 *
    Math.exp(-2239.1 / kelvin) *
    (frOxygen / (frOxygen * frOxygen + f2));
  const nitrogenTerm =
    0.1068 *
    Math.exp(-3352 / kelvin) *
    (frNitrogen / (frNitrogen * frNitrogen + f2));
  const alphaNeperPerMetre =
    f2 *
    (classicalTerm +
      Math.pow(kelvin / 293.15, -2.5) * (oxygenTerm + nitrogenTerm));
  return 8.686 * alphaNeperPerMetre;
}

export function airAbsorptionFactor(
  frequency,
  distance,
  temperatureC = DEFAULT_TEMPERATURE_C,
  humidity = DEFAULT_HUMIDITY,
) {
  assertNonNegative(distance, "distance");
  const db = airAbsorptionDbPerMetre(frequency, temperatureC, humidity);
  return Math.pow(10, (-db * distance) / 20);
}

export function vec3(x = 0, y = 0, z = 0) {
  return {
    x: assertFinite(x, "x"),
    y: assertFinite(y, "y"),
    z: assertFinite(z, "z"),
  };
}

export function toVec3(point, name = "point") {
  if (Array.isArray(point)) {
    if (point.length !== 3) {
      throw new TypeError(`${name} array must have exactly 3 components`);
    }
    return vec3(point[0], point[1], point[2]);
  }
  if (point && typeof point === "object") {
    return vec3(point.x, point.y, point.z);
  }
  throw new TypeError(`${name} must be {x,y,z} or [x,y,z]`);
}

export function vecAdd(a, b) {
  return vec3(a.x + b.x, a.y + b.y, a.z + b.z);
}

export function vecSub(a, b) {
  return vec3(a.x - b.x, a.y - b.y, a.z - b.z);
}

export function vecScale(a, scalar) {
  assertFinite(scalar, "scalar");
  return vec3(a.x * scalar, a.y * scalar, a.z * scalar);
}

export function vecDot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function vecCross(a, b) {
  return vec3(
    a.y * b.z - a.z * b.y,
    a.z * b.x - a.x * b.z,
    a.x * b.y - a.y * b.x,
  );
}

export function vecLength(a) {
  return Math.sqrt(vecDot(a, a));
}

export function vecDistance(a, b) {
  return vecLength(vecSub(a, b));
}

export function vecNormalize(a) {
  const length = vecLength(a);
  if (length === 0) {
    throw new RangeError("cannot normalize a zero vector");
  }
  return vecScale(a, 1 / length);
}

export function vecReflect(direction, normal) {
  const n = vecNormalize(normal);
  const scale = 2 * vecDot(direction, n);
  return vecSub(direction, vecScale(n, scale));
}

export function angleBetween(a, b) {
  const denominator = vecLength(a) * vecLength(b);
  if (denominator === 0) {
    throw new RangeError("angle is undefined for a zero vector");
  }
  return Math.acos(clamp(vecDot(a, b) / denominator, -1, 1));
}

export function sphericalToCartesian(radius, azimuth, elevation) {
  assertNonNegative(radius, "radius");
  assertFinite(azimuth, "azimuth");
  assertFinite(elevation, "elevation");
  const horizontal = radius * Math.cos(elevation);
  return vec3(
    horizontal * Math.cos(azimuth),
    horizontal * Math.sin(azimuth),
    radius * Math.sin(elevation),
  );
}

export function cartesianToSpherical(point) {
  const p = toVec3(point);
  const radius = vecLength(p);
  if (radius === 0) {
    return { radius: 0, azimuth: 0, elevation: 0 };
  }
  return {
    radius,
    azimuth: Math.atan2(p.y, p.x),
    elevation: Math.asin(clamp(p.z / radius, -1, 1)),
  };
}

export function complex(re = 0, im = 0) {
  return { re: assertFinite(re, "re"), im: assertFinite(im, "im") };
}

export function complexAdd(a, b) {
  return complex(a.re + b.re, a.im + b.im);
}

export function complexSub(a, b) {
  return complex(a.re - b.re, a.im - b.im);
}

export function complexMul(a, b) {
  return complex(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
}

export function complexDiv(a, b) {
  const denominator = b.re * b.re + b.im * b.im;
  if (denominator === 0) {
    throw new RangeError("complex division by zero");
  }
  return complex(
    (a.re * b.re + a.im * b.im) / denominator,
    (a.im * b.re - a.re * b.im) / denominator,
  );
}

export function complexScale(a, scalar) {
  assertFinite(scalar, "scalar");
  return complex(a.re * scalar, a.im * scalar);
}

export function complexAbs(a) {
  return Math.hypot(a.re, a.im);
}

export function complexArg(a) {
  return Math.atan2(a.im, a.re);
}

export function complexConjugate(a) {
  return complex(a.re, -a.im);
}

export function complexExp(a) {
  const magnitude = Math.exp(a.re);
  return complex(magnitude * Math.cos(a.im), magnitude * Math.sin(a.im));
}

export function complexSqrt(a) {
  const magnitude = Math.sqrt(complexAbs(a));
  const halfAngle = complexArg(a) / 2;
  return complex(magnitude * Math.cos(halfAngle), magnitude * Math.sin(halfAngle));
}

export function complexCot(a) {
  const sin = complex(
    Math.sin(a.re) * Math.cosh(a.im),
    Math.cos(a.re) * Math.sinh(a.im),
  );
  const cos = complex(
    Math.cos(a.re) * Math.cosh(a.im),
    -Math.sin(a.re) * Math.sinh(a.im),
  );
  return complexDiv(cos, sin);
}

export function complexTan(a) {
  const sin = complex(
    Math.sin(a.re) * Math.cosh(a.im),
    Math.cos(a.re) * Math.sinh(a.im),
  );
  const cos = complex(
    Math.cos(a.re) * Math.cosh(a.im),
    -Math.sin(a.re) * Math.sinh(a.im),
  );
  return complexDiv(sin, cos);
}

export function bandIndexForFrequency(frequency) {
  assertPositive(frequency, "frequency");
  let bestIndex = 0;
  let bestRatio = Infinity;
  for (let i = 0; i < OCTAVE_BANDS.length; i++) {
    const ratio = Math.abs(Math.log2(frequency / OCTAVE_BANDS[i]));
    if (ratio < bestRatio) {
      bestRatio = ratio;
      bestIndex = i;
    }
  }
  return bestIndex;
}

export function interpolateBandValue(values, frequency) {
  if (!Array.isArray(values) || values.length !== OCTAVE_BANDS.length) {
    throw new TypeError(`values must have ${OCTAVE_BANDS.length} band entries`);
  }
  assertPositive(frequency, "frequency");
  if (frequency <= OCTAVE_BANDS[0]) {
    return values[0];
  }
  const last = OCTAVE_BANDS.length - 1;
  if (frequency >= OCTAVE_BANDS[last]) {
    return values[last];
  }
  for (let i = 0; i < last; i++) {
    const f0 = OCTAVE_BANDS[i];
    const f1 = OCTAVE_BANDS[i + 1];
    if (frequency >= f0 && frequency <= f1) {
      const t = Math.log(frequency / f0) / Math.log(f1 / f0);
      return lerp(values[i], values[i + 1], t);
    }
  }
  return values[last];
}

export function validateAlphaArray(alpha, name = "alpha") {
  if (!Array.isArray(alpha) || alpha.length !== OCTAVE_BANDS.length) {
    throw new TypeError(
      `${name} must be an array of ${OCTAVE_BANDS.length} absorption coefficients`,
    );
  }
  return alpha.map((value, index) => {
    assertFinite(value, `${name}[${index}]`);
    if (value < 0 || value > 1) {
      throw new RangeError(`${name}[${index}] must be within [0,1], got ${value}`);
    }
    return value;
  });
}

export const MATERIALS = Object.freeze({
  concrete: [0.01, 0.01, 0.02, 0.02, 0.02, 0.03, 0.04, 0.05],
  paintedBrick: [0.01, 0.01, 0.01, 0.02, 0.02, 0.02, 0.03, 0.03],
  plaster: [0.01, 0.02, 0.02, 0.03, 0.04, 0.05, 0.05, 0.05],
  gypsumBoard: [0.29, 0.10, 0.05, 0.04, 0.07, 0.09, 0.08, 0.07],
  woodPanel: [0.28, 0.22, 0.17, 0.09, 0.10, 0.07, 0.06, 0.05],
  woodFloor: [0.15, 0.11, 0.10, 0.07, 0.06, 0.06, 0.07, 0.07],
  glass: [0.35, 0.25, 0.18, 0.12, 0.07, 0.04, 0.03, 0.02],
  carpetThin: [0.01, 0.02, 0.06, 0.14, 0.37, 0.60, 0.65, 0.70],
  carpetThick: [0.02, 0.06, 0.14, 0.37, 0.60, 0.74, 0.80, 0.82],
  acousticTile: [0.20, 0.45, 0.70, 0.85, 0.90, 0.90, 0.85, 0.80],
  mineralWool50: [0.25, 0.60, 0.90, 0.98, 1.00, 0.99, 0.98, 0.97],
  mineralWool100: [0.55, 0.85, 0.98, 1.00, 1.00, 0.99, 0.98, 0.97],
  curtainHeavy: [0.07, 0.31, 0.49, 0.75, 0.70, 0.60, 0.55, 0.50],
  audienceSeated: [0.39, 0.57, 0.80, 0.94, 0.96, 0.93, 0.88, 0.85],
  upholsteredSeat: [0.30, 0.45, 0.65, 0.80, 0.85, 0.82, 0.78, 0.75],
  perforatedPanel: [0.20, 0.45, 0.70, 0.75, 0.60, 0.45, 0.35, 0.30],
  openWindow: [1.00, 1.00, 1.00, 1.00, 1.00, 1.00, 1.00, 1.00],
  anechoicWedge: [0.60, 0.90, 0.99, 1.00, 1.00, 1.00, 1.00, 1.00],
});

export function materialAlpha(name) {
  const alpha = MATERIALS[name];
  if (!alpha) {
    const known = Object.keys(MATERIALS).join(", ");
    throw new RangeError(`unknown material "${name}"; known materials: ${known}`);
  }
  return [...alpha];
}

export function resolveSurfaceAlpha(surface, name = "surface") {
  if (typeof surface === "string") {
    return materialAlpha(surface);
  }
  if (Array.isArray(surface)) {
    return validateAlphaArray(surface, name);
  }
  if (surface && typeof surface === "object") {
    if (typeof surface.material === "string") {
      return materialAlpha(surface.material);
    }
    if (Array.isArray(surface.alpha)) {
      return validateAlphaArray(surface.alpha, `${name}.alpha`);
    }
    if (typeof surface.alpha === "number") {
      assertFinite(surface.alpha, `${name}.alpha`);
      if (surface.alpha < 0 || surface.alpha > 1) {
        throw new RangeError(`${name}.alpha must be within [0,1]`);
      }
      return OCTAVE_BANDS.map(() => surface.alpha);
    }
  }
  throw new TypeError(
    `${name} must be a material name, alpha array, or {material}/{alpha} object`,
  );
}

export function resolveScattering(surface, fallback = 0.1) {
  if (surface && typeof surface === "object" && !Array.isArray(surface)) {
    if (Array.isArray(surface.scattering)) {
      return validateAlphaArray(surface.scattering, "scattering");
    }
    if (typeof surface.scattering === "number") {
      const value = clamp(surface.scattering, 0, 1);
      return OCTAVE_BANDS.map(() => value);
    }
  }
  const value = clamp(fallback, 0, 1);
  return OCTAVE_BANDS.map(() => value);
}

export function reflectionCoefficientFromAlpha(alpha) {
  assertFinite(alpha, "alpha");
  if (alpha < 0 || alpha > 1) {
    throw new RangeError(`alpha must be within [0,1], got ${alpha}`);
  }
  return Math.sqrt(1 - alpha);
}

export function alphaFromReflectionCoefficient(magnitude) {
  assertFinite(magnitude, "magnitude");
  if (magnitude < 0 || magnitude > 1) {
    throw new RangeError(`|R| must be within [0,1], got ${magnitude}`);
  }
  return 1 - magnitude * magnitude;
}

export function seededRandom(seed = 1) {
  let state = (Math.floor(Math.abs(seed)) || 1) >>> 0;
  return function nextRandom() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function linearRegression(xs, ys) {
  if (!Array.isArray(xs) || !Array.isArray(ys) || xs.length !== ys.length) {
    throw new TypeError("xs and ys must be arrays of equal length");
  }
  if (xs.length < 2) {
    throw new RangeError("linearRegression needs at least 2 points");
  }
  const n = xs.length;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    assertFinite(xs[i], `xs[${i}]`);
    assertFinite(ys[i], `ys[${i}]`);
    sumX += xs[i];
    sumY += ys[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  if (sxx === 0) {
    throw new RangeError("linearRegression undefined when all x are equal");
  }
  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;
  const correlation = syy === 0 ? 0 : sxy / Math.sqrt(sxx * syy);
  return { slope, intercept, correlation, count: n };
}
