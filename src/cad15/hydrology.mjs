import {
  assertNum, assertPositive, assertNonNegative, assertRange, assertArray,
  clamp, interp1, sum, mean, stdDev, mulberry32, normalSample,
} from './core.mjs';
import { soilInfiltration } from './catalogs.mjs';
export function scsRetentionMm(cn) {
  assertRange(cn, 1, 100, 'cn');
  return 25400 / cn - 254;
}
export function scsInitialAbstractionMm(cn, lambda = 0.2) {
  assertRange(lambda, 0, 0.3, 'lambda');
  return lambda * scsRetentionMm(cn);
}
export function scsRunoffMm(rainMm, cn, lambda = 0.2) {
  assertNonNegative(rainMm, 'rainMm');
  const s = scsRetentionMm(cn);
  const ia = lambda * s;
  if (rainMm <= ia) return 0;
  return (rainMm - ia) ** 2 / (rainMm - ia + s);
}
export function scsRunoffSeries(rainMmSeries, cn, lambda = 0.2) {
  assertArray(rainMmSeries, 'rainMmSeries');
  const cumulative = [];
  let acc = 0;
  for (const p of rainMmSeries) {
    assertNonNegative(p, 'rain increment');
    acc += p;
    cumulative.push(scsRunoffMm(acc, cn, lambda));
  }
  const incremental = cumulative.map((v, i) => v - (i === 0 ? 0 : cumulative[i - 1]));
  return { cumulativeRunoffMm: cumulative, incrementalRunoffMm: incremental, totalRainMm: acc };
}
export function cnForAMC(cn2, amc) {
  assertRange(cn2, 1, 100, 'cn2');
  if (amc === 2 || amc === 'II') return cn2;
  if (amc === 1 || amc === 'I') return cn2 / (2.281 - 0.01281 * cn2);
  if (amc === 3 || amc === 'III') return cn2 / (0.427 + 0.00573 * cn2);
  throw new RangeError(`unknown AMC ${amc}`);
}
export function cnAdjustedForSlope(cn2, slopePercent) {
  assertRange(cn2, 1, 100, 'cn2');
  assertNonNegative(slopePercent, 'slopePercent');
  const cn3 = cnForAMC(cn2, 3);
  const factor = 1 - 2 * Math.exp(-13.86 * slopePercent / 100);
  return clamp((cn3 - cn2) / 3 * factor + cn2, 1, 100);
}
export function runoffCoefficientFromCN(rainMm, cn, lambda = 0.2) {
  assertPositive(rainMm, 'rainMm');
  return scsRunoffMm(rainMm, cn, lambda) / rainMm;
}
export function runoffVolumeM3(runoffMm, areaKm2) {
  assertNonNegative(runoffMm, 'runoffMm');
  assertPositive(areaKm2, 'areaKm2');
  return runoffMm / 1000 * areaKm2 * 1e6;
}
export function idfIntensityMmH(durationMin, a, b, c) {
  assertPositive(durationMin, 'durationMin');
  assertPositive(a, 'a');
  assertNonNegative(b, 'b');
  assertRange(c, 0, 2, 'c');
  return a / (durationMin + b) ** c;
}
export function idfDepthMm(durationMin, a, b, c) {
  return idfIntensityMmH(durationMin, a, b, c) * durationMin / 60;
}
export function rationalPeakM3s(runoffCoeff, intensityMmH, areaHa) {
  assertRange(runoffCoeff, 0, 1, 'runoffCoeff');
  assertNonNegative(intensityMmH, 'intensityMmH');
  assertPositive(areaHa, 'areaHa');
  return runoffCoeff * intensityMmH * areaHa / 360;
}
export function modifiedRationalPeak(runoffCoeff, intensityMmH, areaHa, frequencyFactor = 1) {
  assertRange(frequencyFactor, 0.5, 1.5, 'frequencyFactor');
  return rationalPeakM3s(runoffCoeff, intensityMmH, areaHa) * frequencyFactor;
}
export function kirpichTcMin(lengthM, slope) {
  assertPositive(lengthM, 'lengthM');
  assertPositive(slope, 'slope');
  return 0.0195 * lengthM ** 0.77 * slope ** -0.385;
}
export function faaTcMin(lengthM, slope, runoffCoeff) {
  assertPositive(lengthM, 'lengthM');
  assertPositive(slope, 'slope');
  assertRange(runoffCoeff, 0.01, 1, 'runoffCoeff');
  const lengthFt = lengthM * 3.28084;
  const slopePercent = slope * 100;
  return 1.8 * (1.1 - runoffCoeff) * Math.sqrt(lengthFt) / slopePercent ** (1 / 3);
}
export function scsLagHours(lengthM, cn, slopePercent) {
  assertPositive(lengthM, 'lengthM');
  assertRange(cn, 1, 100, 'cn');
  assertPositive(slopePercent, 'slopePercent');
  const lengthFt = lengthM * 3.28084;
  const retentionIn = 1000 / cn - 10;
  return lengthFt ** 0.8 * (retentionIn + 1) ** 0.7 / (1900 * Math.sqrt(slopePercent));
}
export function scsTcHours(lengthM, cn, slopePercent) {
  return scsLagHours(lengthM, cn, slopePercent) / 0.6;
}
export function sheetFlowTcHours(lengthM, n, intensityMmH, slope) {
  assertPositive(lengthM, 'lengthM');
  assertPositive(n, 'n');
  assertPositive(intensityMmH, 'intensityMmH');
  assertPositive(slope, 'slope');
  const lengthFt = lengthM * 3.28084;
  const intensityInH = intensityMmH / 25.4;
  return 0.007 * (n * lengthFt) ** 0.8 / (intensityInH ** 0.5 * slope ** 0.4);
}
export function shallowConcentratedVelocityMs(slope, paved = false) {
  assertPositive(slope, 'slope');
  const coeff = paved ? 6.196 : 4.918;
  return coeff * Math.sqrt(slope);
}
export function travelTimeHours(lengthM, velocityMs) {
  assertPositive(lengthM, 'lengthM');
  assertPositive(velocityMs, 'velocityMs');
  return lengthM / velocityMs / 3600;
}
export function alternatingBlockHyetograph(durationMin, dtMin, a, b, c) {
  assertPositive(durationMin, 'durationMin');
  assertPositive(dtMin, 'dtMin');
  const n = Math.round(durationMin / dtMin);
  if (n < 1) throw new RangeError('duration must cover at least one block');
  const depths = [];
  for (let i = 1; i <= n; i++) depths.push(idfDepthMm(i * dtMin, a, b, c));
  const increments = depths.map((d, i) => d - (i === 0 ? 0 : depths[i - 1]));
  const sortedDesc = [...increments].sort((x, y) => y - x);
  const blocks = new Array(n).fill(0);
  const centre = Math.floor(n / 2);
  let left = centre;
  let right = centre;
  blocks[centre] = sortedDesc[0];
  for (let i = 1; i < n; i++) {
    if (i % 2 === 1 && right + 1 < n) {
      right += 1;
      blocks[right] = sortedDesc[i];
    } else if (left - 1 >= 0) {
      left -= 1;
      blocks[left] = sortedDesc[i];
    } else {
      right += 1;
      blocks[right] = sortedDesc[i];
    }
  }
  return blocks.map((depthMm, i) => ({
    index: i,
    startMin: i * dtMin,
    endMin: (i + 1) * dtMin,
    depthMm,
    intensityMmH: depthMm / dtMin * 60,
  }));
}
export function chicagoHyetograph(durationMin, dtMin, a, b, c, peakRatio = 0.4) {
  assertRange(peakRatio, 0.05, 0.95, 'peakRatio');
  assertPositive(dtMin, 'dtMin');
  const n = Math.round(durationMin / dtMin);
  const peakTime = peakRatio * durationMin;
  const out = [];
  for (let i = 0; i < n; i++) {
    const tMid = (i + 0.5) * dtMin;
    const before = tMid <= peakTime;
    const tb = before ? (peakTime - tMid) / peakRatio : (tMid - peakTime) / (1 - peakRatio);
    const intensity = a * ((1 - c) * tb / (tb + b) + 1) / (tb + b) ** c;
    out.push({ startMin: i * dtMin, depthMm: intensity * dtMin / 60, intensityMmH: intensity });
  }
  return out;
}
export function hortonInfiltrationMmH(tHours, f0, fc, kPerHour) {
  assertNonNegative(tHours, 'tHours');
  assertNonNegative(f0, 'f0');
  assertNonNegative(fc, 'fc');
  assertPositive(kPerHour, 'kPerHour');
  if (f0 < fc) throw new RangeError('f0 must be >= fc');
  return fc + (f0 - fc) * Math.exp(-kPerHour * tHours);
}
export function hortonCumulativeMm(tHours, f0, fc, kPerHour) {
  assertNonNegative(tHours, 'tHours');
  assertPositive(kPerHour, 'kPerHour');
  return fc * tHours + (f0 - fc) / kPerHour * (1 - Math.exp(-kPerHour * tHours));
}
export function greenAmptCumulativeMm(tHours, ksMmH, suctionMm, moistureDeficit) {
  assertNonNegative(tHours, 'tHours');
  assertPositive(ksMmH, 'ksMmH');
  assertPositive(suctionMm, 'suctionMm');
  assertRange(moistureDeficit, 0.001, 0.6, 'moistureDeficit');
  if (tHours === 0) return 0;
  const m = suctionMm * moistureDeficit;
  let f = ksMmH * tHours + m;
  for (let i = 0; i < 80; i++) {
    const g = f - m * Math.log(1 + f / m) - ksMmH * tHours;
    const dg = 1 - m / (m + f);
    const next = f - g / dg;
    if (Math.abs(next - f) < 1e-10) return next;
    f = Math.max(next, 1e-9);
  }
  return f;
}
export function greenAmptRateMmH(cumulativeMm, ksMmH, suctionMm, moistureDeficit) {
  assertPositive(cumulativeMm, 'cumulativeMm');
  assertPositive(ksMmH, 'ksMmH');
  return ksMmH * (1 + suctionMm * moistureDeficit / cumulativeMm);
}
export function greenAmptForSoil(tHours, soilName, initialMoisture) {
  const soil = soilInfiltration(soilName);
  assertRange(initialMoisture, 0, soil.porosity, 'initialMoisture');
  const deficit = soil.porosity - initialMoisture;
  const cumulativeMm = greenAmptCumulativeMm(tHours, soil.ksMmH, soil.suctionMm, deficit);
  return { cumulativeMm, rateMmH: greenAmptRateMmH(Math.max(cumulativeMm, 0.01), soil.ksMmH, soil.suctionMm, deficit), soil };
}
export function phiIndexMmH(rainMmSeries, dtHours, runoffMm) {
  assertArray(rainMmSeries, 'rainMmSeries');
  assertPositive(dtHours, 'dtHours');
  assertNonNegative(runoffMm, 'runoffMm');
  const totalRain = sum(rainMmSeries);
  if (runoffMm > totalRain) throw new RangeError('runoff cannot exceed rainfall');
  let lo = 0;
  let hi = Math.max(...rainMmSeries) / dtHours + 1;
  for (let i = 0; i < 100; i++) {
    const mid = 0.5 * (lo + hi);
    const excess = sum(rainMmSeries.map((p) => Math.max(0, p - mid * dtHours)));
    if (excess > runoffMm) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}
export function excessRainfallPhi(rainMmSeries, dtHours, phiMmH) {
  assertArray(rainMmSeries, 'rainMmSeries');
  assertPositive(dtHours, 'dtHours');
  assertNonNegative(phiMmH, 'phiMmH');
  return rainMmSeries.map((p) => Math.max(0, p - phiMmH * dtHours));
}
export function baseflowRecession(q0, recessionConstantPerDay, days) {
  assertNonNegative(q0, 'q0');
  assertRange(recessionConstantPerDay, 0.001, 0.999, 'recessionConstant');
  assertNonNegative(days, 'days');
  return q0 * recessionConstantPerDay ** days;
}
export function baseflowSeries(q0, recessionConstantPerDay, steps, dtDays = 1) {
  assertPositive(dtDays, 'dtDays');
  if (!Number.isInteger(steps) || steps < 1) throw new RangeError('steps >= 1');
  const out = [];
  for (let i = 0; i < steps; i++) out.push(baseflowRecession(q0, recessionConstantPerDay, i * dtDays));
  return out;
}
export function linearReservoirOutflow(storageM3, residenceTimeSeconds) {
  assertNonNegative(storageM3, 'storageM3');
  assertPositive(residenceTimeSeconds, 'residenceTimeSeconds');
  return storageM3 / residenceTimeSeconds;
}
export function degreeDaySnowmeltMm(tempC, degreeDayFactor = 4, baseTempC = 0) {
  assertNum(tempC, 'tempC');
  assertPositive(degreeDayFactor, 'degreeDayFactor');
  return Math.max(0, degreeDayFactor * (tempC - baseTempC));
}
export function snowpackStep(sweMm, precipMm, tempC, degreeDayFactor = 4, rainSnowThresholdC = 1) {
  assertNonNegative(sweMm, 'sweMm');
  assertNonNegative(precipMm, 'precipMm');
  const snowfall = tempC <= rainSnowThresholdC ? precipMm : 0;
  const rainfall = precipMm - snowfall;
  const melt = Math.min(sweMm + snowfall, degreeDaySnowmeltMm(tempC, degreeDayFactor));
  return { sweMm: sweMm + snowfall - melt, meltMm: melt, rainfallMm: rainfall, liquidInputMm: rainfall + melt };
}
export function hargreavesET0MmDay(tMeanC, tMaxC, tMinC, extraterrestrialRadiationMmDay) {
  assertNum(tMeanC, 'tMeanC');
  assertNum(tMaxC, 'tMaxC');
  assertNum(tMinC, 'tMinC');
  assertPositive(extraterrestrialRadiationMmDay, 'Ra');
  if (tMaxC < tMinC) throw new RangeError('tMax must be >= tMin');
  return 0.0023 * (tMeanC + 17.8) * Math.sqrt(tMaxC - tMinC) * extraterrestrialRadiationMmDay;
}
export function penmanMonteithET0(opts) {
  const { netRadiation, soilHeatFlux = 0, tempC, windMs, vapourPressureDeficitKpa } = opts;
  assertNum(netRadiation, 'netRadiation');
  assertNum(tempC, 'tempC');
  assertNonNegative(windMs, 'windMs');
  assertNonNegative(vapourPressureDeficitKpa, 'vpd');
  const slope = 4098 * (0.6108 * Math.exp(17.27 * tempC / (tempC + 237.3))) / (tempC + 237.3) ** 2;
  const gamma = 0.066;
  const numerator = 0.408 * slope * (netRadiation - soilHeatFlux)
    + gamma * 900 / (tempC + 273) * windMs * vapourPressureDeficitKpa;
  const denominator = slope + gamma * (1 + 0.34 * windMs);
  return numerator / denominator;
}
export function cropEvapotranspiration(et0, cropCoefficient) {
  assertNonNegative(et0, 'et0');
  assertRange(cropCoefficient, 0, 2, 'cropCoefficient');
  return et0 * cropCoefficient;
}
export function soilWaterBalanceStep(storageMm, precipMm, etMm, capacityMm, runoffCoeff = 0) {
  assertNonNegative(storageMm, 'storageMm');
  assertNonNegative(precipMm, 'precipMm');
  assertNonNegative(etMm, 'etMm');
  assertPositive(capacityMm, 'capacityMm');
  assertRange(runoffCoeff, 0, 1, 'runoffCoeff');
  const directRunoff = precipMm * runoffCoeff;
  const infiltrated = precipMm - directRunoff;
  const afterRain = storageMm + infiltrated;
  const actualET = Math.min(etMm, afterRain);
  const afterET = afterRain - actualET;
  const drainage = Math.max(0, afterET - capacityMm);
  const newStorage = Math.min(capacityMm, afterET);
  return { storageMm: newStorage, actualETMm: actualET, drainageMm: drainage, runoffMm: directRunoff + drainage };
}
export function waterBalanceClosure(precip, et, runoff, storageChange) {
  assertNum(precip, 'precip');
  assertNum(et, 'et');
  assertNum(runoff, 'runoff');
  assertNum(storageChange, 'storageChange');
  const residual = precip - et - runoff - storageChange;
  return { residual, relativeResidual: precip === 0 ? 0 : residual / precip, closed: Math.abs(residual) < 1e-9 };
}
export function arealReductionFactor(areaKm2, durationHours) {
  assertPositive(areaKm2, 'areaKm2');
  assertPositive(durationHours, 'durationHours');
  const arf = 1 - 0.045 * Math.log10(areaKm2 + 1) * Math.exp(-durationHours / 24);
  return clamp(arf, 0.55, 1);
}
export function thiessenMeanRainfall(stations) {
  if (!Array.isArray(stations) || stations.length === 0) throw new TypeError('stations required');
  let wSum = 0;
  let acc = 0;
  for (const s of stations) {
    assertNonNegative(s.rainMm, 'rainMm');
    assertPositive(s.area, 'area');
    wSum += s.area;
    acc += s.area * s.rainMm;
  }
  return acc / wSum;
}
export function idwRainfall(stations, x, y, power = 2) {
  if (!Array.isArray(stations) || stations.length === 0) throw new TypeError('stations required');
  assertPositive(power, 'power');
  let wSum = 0;
  let acc = 0;
  for (const s of stations) {
    assertNum(s.x, 'station.x');
    assertNum(s.y, 'station.y');
    assertNonNegative(s.rainMm, 'rainMm');
    const dist = Math.hypot(s.x - x, s.y - y);
    if (dist < 1e-9) return s.rainMm;
    const w = 1 / dist ** power;
    wSum += w;
    acc += w * s.rainMm;
  }
  return acc / wSum;
}
export function flowDurationCurve(flows, exceedancePercents = [5, 10, 25, 50, 75, 90, 95]) {
  assertArray(flows, 'flows', 2);
  const sorted = [...flows].sort((a, b) => b - a);
  const probs = sorted.map((_, i) => (i + 1) / (sorted.length + 1) * 100);
  return exceedancePercents.map((p) => ({ exceedancePercent: p, flow: interp1(probs, sorted, p) }));
}
export function annualMaxima(dailyFlows, daysPerYear = 365) {
  assertArray(dailyFlows, 'dailyFlows', daysPerYear);
  const out = [];
  for (let start = 0; start + daysPerYear <= dailyFlows.length; start += daysPerYear) {
    out.push(Math.max(...dailyFlows.slice(start, start + daysPerYear)));
  }
  return out;
}
export function weibullPlottingPositions(n) {
  if (!Number.isInteger(n) || n < 2) throw new RangeError('n >= 2');
  const out = [];
  for (let rank = 1; rank <= n; rank++) {
    out.push({ rank, exceedanceProbability: rank / (n + 1), returnPeriodYears: (n + 1) / rank });
  }
  return out;
}
export function gumbelQuantile(meanFlow, stdFlow, returnPeriodYears) {
  assertNum(meanFlow, 'meanFlow');
  assertPositive(stdFlow, 'stdFlow');
  assertPositive(returnPeriodYears, 'returnPeriodYears');
  if (returnPeriodYears <= 1) throw new RangeError('return period must be > 1');
  const y = -Math.log(-Math.log(1 - 1 / returnPeriodYears));
  const beta = stdFlow * Math.sqrt(6) / Math.PI;
  const mu = meanFlow - 0.5772156649 * beta;
  return mu + beta * y;
}
export function gumbelFromSample(annualMax, returnPeriodYears) {
  assertArray(annualMax, 'annualMax', 3);
  return gumbelQuantile(mean(annualMax), stdDev(annualMax, true), returnPeriodYears);
}
export function logPearson3Quantile(logMean, logStd, skew, returnPeriodYears) {
  assertNum(logMean, 'logMean');
  assertPositive(logStd, 'logStd');
  assertNum(skew, 'skew');
  assertPositive(returnPeriodYears, 'returnPeriodYears');
  const p = 1 - 1 / returnPeriodYears;
  const z = normalQuantile(p);
  const k = skew === 0 ? z : (2 / skew) * ((1 + skew * z / 6 - skew ** 2 / 36) ** 3 - 1);
  return 10 ** (logMean + k * logStd);
}
export function normalQuantile(p) {
  assertRange(p, 0.000001, 0.999999, 'p');
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285984469534e2, 1.383577518672690e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const plow = 0.02425;
  const phigh = 1 - plow;
  let q;
  let r;
  if (p < plow) {
    q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5])
      / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > phigh) {
    q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5])
      / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  q = p - 0.5;
  r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q
    / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
export function syntheticRainfallSeries(days, meanMm, seed = 42) {
  if (!Number.isInteger(days) || days < 1) throw new RangeError('days >= 1');
  assertPositive(meanMm, 'meanMm');
  const rng = mulberry32(seed);
  const out = [];
  for (let i = 0; i < days; i++) {
    const wet = rng() < 0.35;
    out.push(wet ? -meanMm * Math.log(1 - rng()) : 0);
  }
  return out;
}
export function antecedentPrecipitationIndex(rainSeries, decay = 0.9) {
  assertArray(rainSeries, 'rainSeries');
  assertRange(decay, 0, 0.999, 'decay');
  let api = 0;
  const out = [];
  for (const p of rainSeries) {
    api = p + decay * api;
    out.push(api);
  }
  return out;
}
export function droughtIndexSPI(precipSeries) {
  assertArray(precipSeries, 'precipSeries', 3);
  const m = mean(precipSeries);
  const sd = stdDev(precipSeries, true);
  if (sd === 0) throw new RangeError('zero variance in precip series');
  return precipSeries.map((p) => (p - m) / sd);
}
export function monteCarloRunoff(rainMeanMm, rainStdMm, cn, samples = 1000, seed = 7) {
  assertPositive(rainMeanMm, 'rainMeanMm');
  assertPositive(rainStdMm, 'rainStdMm');
  if (!Number.isInteger(samples) || samples < 10) throw new RangeError('samples >= 10');
  const rng = mulberry32(seed);
  const runoffs = [];
  for (let i = 0; i < samples; i++) {
    const rain = Math.max(0, normalSample(rng, rainMeanMm, rainStdMm));
    runoffs.push(scsRunoffMm(rain, cn));
  }
  runoffs.sort((a, b) => a - b);
  return {
    meanMm: mean(runoffs),
    medianMm: runoffs[Math.floor(samples / 2)],
    p90Mm: runoffs[Math.floor(samples * 0.9)],
    p99Mm: runoffs[Math.floor(samples * 0.99)],
    maxMm: runoffs[samples - 1],
  };
}
