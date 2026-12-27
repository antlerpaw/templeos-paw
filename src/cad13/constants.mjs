export const R_DRY_AIR = 287.055;
export const R_WATER_VAPOR = 461.52;
export const CP_DRY_AIR = 1006;
export const CP_WATER_VAPOR = 1860;
export const CP_LIQUID_WATER = 4186;
export const H_FG_0C = 2501000;
export const STANDARD_PRESSURE_PA = 101325;
export const STANDARD_GRAVITY = 9.80665;
export const WATER_DENSITY_20C = 998.2;
export const WATER_VISCOSITY_20C = 0.001002;
export const AIR_VISCOSITY_20C = 0.00001825;
export const MOLAR_MASS_RATIO = 0.621945;
export const STEFAN_BOLTZMANN = 5.670374419e-8;
export const KELVIN_OFFSET = 273.15;
export function assertFinite(name, value) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(name + " must be a finite number");
  }
  return value;
}
export function assertPositive(name, value) {
  assertFinite(name, value);
  if (value <= 0) throw new RangeError(name + " must be positive");
  return value;
}
export function assertNonNegative(name, value) {
  assertFinite(name, value);
  if (value < 0) throw new RangeError(name + " must be non-negative");
  return value;
}
export function assertRange(name, value, lo, hi) {
  assertFinite(name, value);
  if (value < lo || value > hi) {
    throw new RangeError(name + " must be in [" + lo + ", " + hi + "]");
  }
  return value;
}
export function assertArray(name, value, minLength = 0) {
  if (!Array.isArray(value) || value.length < minLength) {
    throw new TypeError(name + " must be an array of length >= " + minLength);
  }
  return value;
}
export function clamp(value, lo, hi) {
  assertFinite("value", value);
  assertFinite("lo", lo);
  assertFinite("hi", hi);
  if (lo > hi) throw new RangeError("lo must not exceed hi");
  return Math.min(hi, Math.max(lo, value));
}
export function lerp(a, b, t) {
  assertFinite("a", a);
  assertFinite("b", b);
  assertRange("t", t, 0, 1);
  return a + (b - a) * t;
}
export function inverseLerp(a, b, value) {
  assertFinite("a", a);
  assertFinite("b", b);
  assertFinite("value", value);
  if (a === b) throw new RangeError("a and b must differ");
  return (value - a) / (b - a);
}
export function celsiusToKelvin(c) {
  assertFinite("c", c);
  if (c < -KELVIN_OFFSET) throw new RangeError("below absolute zero");
  return c + KELVIN_OFFSET;
}
export function kelvinToCelsius(k) {
  assertNonNegative("k", k);
  return k - KELVIN_OFFSET;
}
export function celsiusToFahrenheit(c) {
  assertFinite("c", c);
  return c * 9 / 5 + 32;
}
export function fahrenheitToCelsius(f) {
  assertFinite("f", f);
  return (f - 32) * 5 / 9;
}
export function deltaCelsiusToFahrenheit(dc) {
  assertFinite("dc", dc);
  return dc * 9 / 5;
}
export function paToKpa(pa) {
  assertFinite("pa", pa);
  return pa / 1000;
}
export function kpaToPa(kpa) {
  assertFinite("kpa", kpa);
  return kpa * 1000;
}
export function paToInchWater(pa) {
  assertFinite("pa", pa);
  return pa / 249.08891;
}
export function inchWaterToPa(inwg) {
  assertFinite("inwg", inwg);
  return inwg * 249.08891;
}
export function paToMmWater(pa) {
  assertFinite("pa", pa);
  return pa / 9.80665;
}
export function mmWaterToPa(mm) {
  assertFinite("mm", mm);
  return mm * 9.80665;
}
export function m3sToCfm(m3s) {
  assertFinite("m3s", m3s);
  return m3s * 2118.8799727597;
}
export function cfmToM3s(cfm) {
  assertFinite("cfm", cfm);
  return cfm / 2118.8799727597;
}
export function m3hToM3s(m3h) {
  assertFinite("m3h", m3h);
  return m3h / 3600;
}
export function m3sToM3h(m3s) {
  assertFinite("m3s", m3s);
  return m3s * 3600;
}
export function litresPerSecondToM3s(lps) {
  assertFinite("lps", lps);
  return lps / 1000;
}
export function m3sToLitresPerSecond(m3s) {
  assertFinite("m3s", m3s);
  return m3s * 1000;
}
export function kwToBtuPerHour(kw) {
  assertFinite("kw", kw);
  return kw * 3412.1416331279;
}
export function btuPerHourToKw(btu) {
  assertFinite("btu", btu);
  return btu / 3412.1416331279;
}
export function kwToTonsRefrigeration(kw) {
  assertFinite("kw", kw);
  return kw / 3.5168528420667;
}
export function tonsRefrigerationToKw(tons) {
  assertFinite("tons", tons);
  return tons * 3.5168528420667;
}
export function kwToHorsepower(kw) {
  assertFinite("kw", kw);
  return kw / 0.745699872;
}
export function horsepowerToKw(hp) {
  assertFinite("hp", hp);
  return hp * 0.745699872;
}
export function metresToFeet(m) {
  assertFinite("m", m);
  return m * 3.2808398950131;
}
export function feetToMetres(ft) {
  assertFinite("ft", ft);
  return ft / 3.2808398950131;
}
export function mmToMetres(mm) {
  assertFinite("mm", mm);
  return mm / 1000;
}
export function metresToMm(m) {
  assertFinite("m", m);
  return m * 1000;
}
export function kgPerSecondToKgPerHour(v) {
  assertFinite("v", v);
  return v * 3600;
}
export function kjPerKgToBtuPerLb(v) {
  assertFinite("v", v);
  return v * 0.429922614;
}
export function roundTo(value, digits) {
  assertFinite("value", value);
  assertRange("digits", digits, 0, 12);
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
export function mean(values) {
  assertArray("values", values, 1);
  let sum = 0;
  for (const v of values) sum += assertFinite("value", v);
  return sum / values.length;
}
export function weightedMean(values, weights) {
  assertArray("values", values, 1);
  assertArray("weights", weights, values.length);
  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i < values.length; i++) {
    numerator += assertFinite("value", values[i]) * assertNonNegative("weight", weights[i]);
    denominator += weights[i];
  }
  if (denominator === 0) throw new RangeError("weights must not sum to zero");
  return numerator / denominator;
}
export function sum(values) {
  assertArray("values", values);
  let total = 0;
  for (const v of values) total += assertFinite("value", v);
  return total;
}
export function interpolateTable(table, x) {
  assertArray("table", table, 2);
  assertFinite("x", x);
  const sorted = [...table].sort((a, b) => a[0] - b[0]);
  if (x <= sorted[0][0]) return sorted[0][1];
  const last = sorted[sorted.length - 1];
  if (x >= last[0]) return last[1];
  for (let i = 1; i < sorted.length; i++) {
    if (x <= sorted[i][0]) {
      const x0 = sorted[i - 1][0];
      const y0 = sorted[i - 1][1];
      const x1 = sorted[i][0];
      const y1 = sorted[i][1];
      return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
    }
  }
  return last[1];
}
export function solveBisection(fn, lo, hi, tolerance = 1e-9, maxIter = 200) {
  assertFinite("lo", lo);
  assertFinite("hi", hi);
  assertPositive("tolerance", tolerance);
  let flo = fn(lo);
  let fhi = fn(hi);
  if (flo === 0) return lo;
  if (fhi === 0) return hi;
  if (flo * fhi > 0) throw new RangeError("root is not bracketed");
  for (let i = 0; i < maxIter; i++) {
    const mid = (lo + hi) / 2;
    const fmid = fn(mid);
    if (Math.abs(fmid) < tolerance || (hi - lo) / 2 < tolerance) return mid;
    if (flo * fmid < 0) {
      hi = mid;
      fhi = fmid;
    } else {
      lo = mid;
      flo = fmid;
    }
  }
  return (lo + hi) / 2;
}
export function airDensityApprox(tempC, pressurePa = STANDARD_PRESSURE_PA) {
  assertFinite("tempC", tempC);
  assertPositive("pressurePa", pressurePa);
  return pressurePa / (R_DRY_AIR * celsiusToKelvin(tempC));
}
export function waterDensity(tempC) {
  assertRange("tempC", tempC, 0, 100);
  const t = tempC;
  return 999.84 + 0.0679 * t - 0.009089 * t * t + 0.0001002 * t ** 3 - 1.12e-6 * t ** 4 + 6.54e-9 * t ** 5;
}
export function waterViscosity(tempC) {
  assertRange("tempC", tempC, 0, 100);
  const tk = celsiusToKelvin(tempC);
  return 2.414e-5 * 10 ** (247.8 / (tk - 140));
}
export function airViscosity(tempC) {
  assertRange("tempC", tempC, -50, 200);
  const tk = celsiusToKelvin(tempC);
  return 1.458e-6 * tk ** 1.5 / (tk + 110.4);
}
export function airThermalConductivity(tempC) {
  assertRange("tempC", tempC, -50, 200);
  return 0.0243 + 7.0e-5 * tempC;
}
export function waterSpecificHeat(tempC) {
  assertRange("tempC", tempC, 0, 100);
  return 4217 - 3.72 * tempC + 0.141 * tempC ** 2 - 0.0025 * tempC ** 3 + 2.3e-5 * tempC ** 4;
}
export const DESIGN_LIMITS = Object.freeze({
  officeTempSummerC: 24,
  officeTempWinterC: 21,
  officeRhMin: 0.3,
  officeRhMax: 0.6,
  maxDuctVelocityMainMs: 9,
  maxDuctVelocityBranchMs: 6,
  maxNoiseCriterionOffice: 40,
  minOutdoorAirPerPersonLps: 10,
  minOutdoorAirPerAreaLpsM2: 0.3,
  co2LimitPpm: 1000,
  outdoorCo2Ppm: 420,
});
