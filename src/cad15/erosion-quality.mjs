import {
  G, assertNum, assertPositive, assertNonNegative, assertRange, assertArray,
  clamp, interp1, bisect, kinematicViscosity,
} from './core.mjs';
export function rusleSoilLoss(opts) {
  const { rainfallErosivityR, soilErodibilityK, slopeLengthM, slopePercent, coverC, practiceP = 1 } = opts;
  assertPositive(rainfallErosivityR, 'R');
  assertPositive(soilErodibilityK, 'K');
  assertPositive(slopeLengthM, 'slopeLengthM');
  assertNonNegative(slopePercent, 'slopePercent');
  assertRange(coverC, 0, 1, 'coverC');
  assertRange(practiceP, 0, 1, 'practiceP');
  const ls = lsFactor(slopeLengthM, slopePercent);
  return {
    soilLossTHaYear: rainfallErosivityR * soilErodibilityK * ls * coverC * practiceP,
    lsFactor: ls,
  };
}
export function lsFactor(slopeLengthM, slopePercent) {
  assertPositive(slopeLengthM, 'slopeLengthM');
  assertNonNegative(slopePercent, 'slopePercent');
  const theta = Math.atan(slopePercent / 100);
  const sinTheta = Math.sin(theta);
  const beta = sinTheta / 0.0896 / (3 * sinTheta ** 0.8 + 0.56);
  const m = beta / (1 + beta);
  const lFactor = (slopeLengthM / 22.13) ** m;
  let sFactor;
  if (slopePercent < 9) sFactor = 10.8 * sinTheta + 0.03;
  else sFactor = 16.8 * sinTheta - 0.5;
  return lFactor * Math.max(sFactor, 0.01);
}
export function musleSedimentYield(opts) {
  const { runoffVolumeM3, peakFlowM3s, soilErodibilityK, ls, coverC, practiceP = 1, areaHa } = opts;
  assertPositive(runoffVolumeM3, 'runoffVolumeM3');
  assertPositive(peakFlowM3s, 'peakFlowM3s');
  assertPositive(areaHa, 'areaHa');
  const totalTonnes = 11.8 * (runoffVolumeM3 * peakFlowM3s) ** 0.56
    * soilErodibilityK * ls * coverC * practiceP;
  return { totalTonnes, tonnesPerHa: totalTonnes / areaHa };
}
export function sedimentDeliveryRatio(areaKm2) {
  assertPositive(areaKm2, 'areaKm2');
  return clamp(0.42 * areaKm2 ** -0.125, 0.05, 0.95);
}
export function annualSedimentLoadTHaYear(grossErosionTHaYear, areaKm2) {
  assertNonNegative(grossErosionTHaYear, 'grossErosion');
  return grossErosionTHaYear * sedimentDeliveryRatio(areaKm2);
}
export function shieldsParameter(shearPa, grainDiameterM, sedimentDensity = 2650) {
  assertNonNegative(shearPa, 'shearPa');
  assertPositive(grainDiameterM, 'grainDiameterM');
  return shearPa / ((sedimentDensity - 998.2) * G * grainDiameterM);
}
export function criticalShearPa(grainDiameterM, shieldsCritical = 0.045, sedimentDensity = 2650) {
  assertPositive(grainDiameterM, 'grainDiameterM');
  return shieldsCritical * (sedimentDensity - 998.2) * G * grainDiameterM;
}
export function meyerPeterMuller(shearPa, grainDiameterM, sedimentDensity = 2650) {
  assertNonNegative(shearPa, 'shearPa');
  assertPositive(grainDiameterM, 'grainDiameterM');
  const theta = shieldsParameter(shearPa, grainDiameterM, sedimentDensity);
  const thetaC = 0.047;
  if (theta <= thetaC) return { bedloadM2s: 0, shields: theta, mobile: false };
  const dimensionless = 8 * (theta - thetaC) ** 1.5;
  const scale = Math.sqrt((sedimentDensity / 998.2 - 1) * G * grainDiameterM ** 3);
  return { bedloadM2s: dimensionless * scale, shields: theta, mobile: true };
}
export function stokesSettlingVelocityMs(grainDiameterM, sedimentDensity = 2650, tempC = 20) {
  assertPositive(grainDiameterM, 'grainDiameterM');
  const nu = kinematicViscosity(tempC);
  const mu = nu * 998.2;
  return (sedimentDensity - 998.2) * G * grainDiameterM ** 2 / (18 * mu);
}
export function settlingVelocityMs(grainDiameterM, sedimentDensity = 2650, tempC = 20) {
  assertPositive(grainDiameterM, 'grainDiameterM');
  const nu = kinematicViscosity(tempC);
  const s = sedimentDensity / 998.2;
  const dStar = grainDiameterM * ((s - 1) * G / nu ** 2) ** (1 / 3);
  const wStar = (Math.sqrt(25 + 1.2 * dStar ** 2) - 5) ** 1.5;
  return wStar * nu / grainDiameterM;
}
export function rouseNumber(settlingVelocity, shearVelocityMs, vonKarman = 0.41) {
  assertPositive(settlingVelocity, 'settlingVelocity');
  assertPositive(shearVelocityMs, 'shearVelocityMs');
  const rouse = settlingVelocity / (vonKarman * shearVelocityMs);
  const mode = rouse > 2.5 ? 'bedload' : rouse > 1.2 ? '50% suspended'
    : rouse > 0.8 ? '100% suspended' : 'wash load';
  return { rouse, mode };
}
export function shearVelocityMs(depthM, slope) {
  assertPositive(depthM, 'depthM');
  assertPositive(slope, 'slope');
  return Math.sqrt(G * depthM * slope);
}
export function channelErosionRate(shearPa, criticalPa, erodibility = 0.001) {
  assertNonNegative(shearPa, 'shearPa');
  assertPositive(criticalPa, 'criticalPa');
  return erodibility * Math.max(0, shearPa - criticalPa);
}
export function turbidityFromSSC(sscMgL, factor = 1) {
  assertNonNegative(sscMgL, 'sscMgL');
  assertPositive(factor, 'factor');
  return sscMgL * factor;
}
export function suspendedLoadTonnesDay(flowM3s, concentrationMgL) {
  assertNonNegative(flowM3s, 'flowM3s');
  assertNonNegative(concentrationMgL, 'concentrationMgL');
  return flowM3s * concentrationMgL * 86400 / 1e6;
}
export function doSaturationMgL(tempC, pressurePa = 101325, salinityPpt = 0) {
  assertRange(tempC, 0, 40, 'tempC');
  assertPositive(pressurePa, 'pressurePa');
  assertNonNegative(salinityPpt, 'salinityPpt');
  const tKelvin = tempC + 273.15;
  const lnC = -139.34411 + 1.575701e5 / tKelvin - 6.642308e7 / tKelvin ** 2
    + 1.243800e10 / tKelvin ** 3 - 8.621949e11 / tKelvin ** 4;
  let saturation = Math.exp(lnC);
  saturation *= Math.exp(-salinityPpt * (0.017674 - 10.754 / tKelvin + 2140.7 / tKelvin ** 2));
  saturation *= pressurePa / 101325;
  return saturation;
}
export function temperatureCorrection(rate20, tempC, theta = 1.047) {
  assertPositive(rate20, 'rate20');
  assertNum(tempC, 'tempC');
  assertPositive(theta, 'theta');
  return rate20 * theta ** (tempC - 20);
}
export function reaerationOConnorDobbins(velocityMs, depthM) {
  assertPositive(velocityMs, 'velocityMs');
  assertPositive(depthM, 'depthM');
  return 3.93 * Math.sqrt(velocityMs) / depthM ** 1.5;
}
export function reaerationChurchill(velocityMs, depthM) {
  assertPositive(velocityMs, 'velocityMs');
  assertPositive(depthM, 'depthM');
  return 5.03 * velocityMs ** 0.969 / depthM ** 1.673;
}
export function reaerationOwensGibbs(velocityMs, depthM) {
  assertPositive(velocityMs, 'velocityMs');
  assertPositive(depthM, 'depthM');
  return 5.32 * velocityMs ** 0.67 / depthM ** 1.85;
}
export function reaerationTsivoglou(slope, velocityMs) {
  assertPositive(slope, 'slope');
  assertPositive(velocityMs, 'velocityMs');
  const slopeFtPerMile = slope * 5280;
  const velocityFtS = velocityMs * 3.28084;
  if (slopeFtPerMile < 10) return 0.054 * (slopeFtPerMile * velocityFtS) ** 0.423 * 2.31;
  return 0.116 * (slopeFtPerMile * velocityFtS) ** 0.423 * 2.31;
}
export function bodDecay(bod0MgL, kdPerDay, days) {
  assertNonNegative(bod0MgL, 'bod0MgL');
  assertPositive(kdPerDay, 'kdPerDay');
  assertNonNegative(days, 'days');
  return bod0MgL * Math.exp(-kdPerDay * days);
}
export function bodExerted(bodUltimateMgL, kdPerDay, days) {
  assertNonNegative(bodUltimateMgL, 'bodUltimateMgL');
  return bodUltimateMgL - bodDecay(bodUltimateMgL, kdPerDay, days);
}
export function bod5ToUltimate(bod5MgL, kdPerDay) {
  assertNonNegative(bod5MgL, 'bod5MgL');
  assertPositive(kdPerDay, 'kdPerDay');
  return bod5MgL / (1 - Math.exp(-kdPerDay * 5));
}
export function streeterPhelpsDeficit(opts) {
  const { days, bod0MgL, kdPerDay, kaPerDay, initialDeficitMgL = 0 } = opts;
  assertNonNegative(days, 'days');
  assertNonNegative(bod0MgL, 'bod0MgL');
  assertPositive(kdPerDay, 'kdPerDay');
  assertPositive(kaPerDay, 'kaPerDay');
  if (Math.abs(kaPerDay - kdPerDay) < 1e-12) {
    return (kdPerDay * bod0MgL * days + initialDeficitMgL) * Math.exp(-kdPerDay * days);
  }
  const term = kdPerDay * bod0MgL / (kaPerDay - kdPerDay)
    * (Math.exp(-kdPerDay * days) - Math.exp(-kaPerDay * days));
  return term + initialDeficitMgL * Math.exp(-kaPerDay * days);
}
export function streeterPhelpsDO(opts) {
  const { tempC = 20, ...rest } = opts;
  const saturation = doSaturationMgL(tempC);
  const deficit = streeterPhelpsDeficit(rest);
  return { doMgL: Math.max(0, saturation - deficit), deficitMgL: deficit, saturationMgL: saturation };
}
export function criticalDeficitPoint(opts) {
  const { bod0MgL, kdPerDay, kaPerDay, initialDeficitMgL = 0, velocityMs = null } = opts;
  assertPositive(bod0MgL, 'bod0MgL');
  assertPositive(kdPerDay, 'kdPerDay');
  assertPositive(kaPerDay, 'kaPerDay');
  if (Math.abs(kaPerDay - kdPerDay) < 1e-12) throw new RangeError('kd equals ka, use numeric search');
  const argument = kaPerDay / kdPerDay
    * (1 - initialDeficitMgL * (kaPerDay - kdPerDay) / (kdPerDay * bod0MgL));
  if (argument <= 0) throw new RangeError('no interior critical point for these inputs');
  const tc = Math.log(argument) / (kaPerDay - kdPerDay);
  const criticalDays = Math.max(0, tc);
  const deficit = streeterPhelpsDeficit({ days: criticalDays, bod0MgL, kdPerDay, kaPerDay, initialDeficitMgL });
  return {
    criticalDays,
    criticalDeficitMgL: deficit,
    criticalDistanceKm: velocityMs === null ? null : velocityMs * criticalDays * 86400 / 1000,
  };
}
export function doSagCurve(opts, maxDays, steps = 50) {
  assertPositive(maxDays, 'maxDays');
  const points = [];
  for (let i = 0; i <= steps; i++) {
    const days = maxDays * i / steps;
    const result = streeterPhelpsDO({ ...opts, days });
    points.push({
      days,
      distanceKm: opts.velocityMs ? opts.velocityMs * days * 86400 / 1000 : null,
      doMgL: result.doMgL,
      deficitMgL: result.deficitMgL,
      bodMgL: bodDecay(opts.bod0MgL, opts.kdPerDay, days),
    });
  }
  const minDO = Math.min(...points.map((p) => p.doMgL));
  return { points, minDOMgL: minDO, saturationMgL: doSaturationMgL(opts.tempC ?? 20) };
}
export function mixingConcentration(flows, concentrations) {
  assertArray(flows, 'flows');
  assertArray(concentrations, 'concentrations', flows.length);
  let totalFlow = 0;
  let load = 0;
  for (let i = 0; i < flows.length; i++) {
    assertNonNegative(flows[i], 'flow');
    assertNonNegative(concentrations[i], 'concentration');
    totalFlow += flows[i];
    load += flows[i] * concentrations[i];
  }
  if (totalFlow <= 0) throw new RangeError('total flow must be > 0');
  return load / totalFlow;
}
export function effluentMixingDO(riverFlow, riverDO, effluentFlow, effluentDO, tempC = 20) {
  const mixedDO = mixingConcentration([riverFlow, effluentFlow], [riverDO, effluentDO]);
  const saturation = doSaturationMgL(tempC);
  return { mixedDOMgL: mixedDO, initialDeficitMgL: Math.max(0, saturation - mixedDO), saturationMgL: saturation };
}
export function nutrientDecay(initialMgL, decayPerDay, days) {
  return bodDecay(initialMgL, decayPerDay, days);
}
export function nitrogenOxygenDemand(ammoniaMgLAsN) {
  assertNonNegative(ammoniaMgLAsN, 'ammoniaMgLAsN');
  return 4.57 * ammoniaMgLAsN;
}
export function carlsonTSI(secchiDepthM, chlorophyllUgL = null, totalPhosphorusUgL = null) {
  assertPositive(secchiDepthM, 'secchiDepthM');
  const tsiSD = 60 - 14.41 * Math.log(secchiDepthM);
  const values = { secchi: tsiSD };
  if (chlorophyllUgL !== null) values.chlorophyll = 9.81 * Math.log(chlorophyllUgL) + 30.6;
  if (totalPhosphorusUgL !== null) values.phosphorus = 14.42 * Math.log(totalPhosphorusUgL) + 4.15;
  const meanTSI = Object.values(values).reduce((a, b) => a + b, 0) / Object.keys(values).length;
  const trophic = meanTSI < 40 ? 'oligotrophic' : meanTSI < 50 ? 'mesotrophic'
    : meanTSI < 70 ? 'eutrophic' : 'hypereutrophic';
  return { ...values, meanTSI, trophicState: trophic };
}
export function waterQualityIndex(measurements) {
  if (!measurements || typeof measurements !== 'object') throw new TypeError('measurements required');
  const subindices = {};
  if (measurements.doPercent !== undefined) {
    subindices.do = clamp(measurements.doPercent, 0, 100);
  }
  if (measurements.ph !== undefined) {
    subindices.ph = clamp(100 - Math.abs(measurements.ph - 7.5) * 25, 0, 100);
  }
  if (measurements.bodMgL !== undefined) {
    subindices.bod = clamp(100 * Math.exp(-0.25 * measurements.bodMgL), 0, 100);
  }
  if (measurements.turbidityNTU !== undefined) {
    subindices.turbidity = clamp(100 * Math.exp(-0.05 * measurements.turbidityNTU), 0, 100);
  }
  if (measurements.nitrateMgL !== undefined) {
    subindices.nitrate = clamp(100 * Math.exp(-0.08 * measurements.nitrateMgL), 0, 100);
  }
  const keys = Object.keys(subindices);
  if (keys.length === 0) throw new TypeError('at least one measurement required');
  const weights = { do: 0.25, ph: 0.15, bod: 0.25, turbidity: 0.15, nitrate: 0.20 };
  let weightSum = 0;
  let acc = 0;
  for (const key of keys) {
    weightSum += weights[key];
    acc += weights[key] * subindices[key];
  }
  const wqi = acc / weightSum;
  const category = wqi >= 90 ? 'excellent' : wqi >= 70 ? 'good' : wqi >= 50 ? 'medium'
    : wqi >= 25 ? 'bad' : 'very bad';
  return { wqi, category, subindices };
}
export function firstOrderReach(concInMgL, decayPerDay, lengthM, velocityMs) {
  assertNonNegative(concInMgL, 'concInMgL');
  assertPositive(lengthM, 'lengthM');
  assertPositive(velocityMs, 'velocityMs');
  const travelDays = lengthM / velocityMs / 86400;
  return { concOutMgL: concInMgL * Math.exp(-decayPerDay * travelDays), travelDays };
}
export function advectionDispersionPulse(opts) {
  const { massKg, areaM2, velocityMs, dispersionM2s, distanceM, timeS, decayPerDay = 0 } = opts;
  assertPositive(massKg, 'massKg');
  assertPositive(areaM2, 'areaM2');
  assertPositive(dispersionM2s, 'dispersionM2s');
  assertPositive(timeS, 'timeS');
  const exponent = -((distanceM - velocityMs * timeS) ** 2) / (4 * dispersionM2s * timeS)
    - decayPerDay / 86400 * timeS;
  const concKgM3 = massKg / (areaM2 * Math.sqrt(4 * Math.PI * dispersionM2s * timeS)) * Math.exp(exponent);
  return { concentrationMgL: concKgM3 * 1000, concentrationKgM3: concKgM3 };
}
export function coliformDecay(initialPer100mL, decayPerDay, days, tempC = 20) {
  assertNonNegative(initialPer100mL, 'initialPer100mL');
  const k = temperatureCorrection(decayPerDay, tempC, 1.07);
  return initialPer100mL * Math.exp(-k * days);
}
export function requiredDilutionFlow(effluentFlow, effluentConc, riverConc, targetConc) {
  assertPositive(effluentFlow, 'effluentFlow');
  assertNonNegative(effluentConc, 'effluentConc');
  assertNonNegative(riverConc, 'riverConc');
  assertPositive(targetConc, 'targetConc');
  if (targetConc <= riverConc) throw new RangeError('target must exceed river background');
  if (effluentConc <= targetConc) return 0;
  return effluentFlow * (effluentConc - targetConc) / (targetConc - riverConc);
}
export function wasteloadAllocation(opts) {
  const { riverFlowM3s, riverBodMgL, targetDeficitMgL, kdPerDay, kaPerDay, initialDeficitMgL = 0 } = opts;
  assertPositive(riverFlowM3s, 'riverFlowM3s');
  assertPositive(targetDeficitMgL, 'targetDeficitMgL');
  const deficitForBod = (bod) => {
    const crit = criticalDeficitPoint({
      bod0MgL: Math.max(bod, 0.001), kdPerDay, kaPerDay, initialDeficitMgL,
    });
    return crit.criticalDeficitMgL;
  };
  const allowableBod = bisect((bod) => deficitForBod(bod) - targetDeficitMgL, 0.01, 1000, 1e-8);
  return {
    allowableMixedBodMgL: allowableBod,
    allowableLoadKgDay: allowableBod * riverFlowM3s * 86.4,
    backgroundBodMgL: riverBodMgL,
  };
}
export function sedimentRatingCurve(flowM3s, a, b) {
  assertNonNegative(flowM3s, 'flowM3s');
  assertPositive(a, 'a');
  assertNum(b, 'b');
  return a * flowM3s ** b;
}
export function fitSedimentRatingCurve(flows, loads) {
  assertArray(flows, 'flows', 2);
  assertArray(loads, 'loads', flows.length);
  const xs = flows.map((q) => Math.log(q));
  const ys = loads.map((l) => Math.log(l));
  const n = flows.length;
  const sumX = xs.reduce((a, b) => a + b, 0);
  const sumY = ys.reduce((a, b) => a + b, 0);
  const sumXX = xs.reduce((a, x) => a + x * x, 0);
  const sumXY = xs.reduce((a, x, i) => a + x * ys[i], 0);
  const b = (n * sumXY - sumX * sumY) / (n * sumXX - sumX ** 2);
  const lnA = (sumY - b * sumX) / n;
  return { a: Math.exp(lnA), b };
}
export function bufferStripRemoval(widthM, pollutant = 'sediment') {
  assertNonNegative(widthM, 'widthM');
  const rates = { sediment: 0.12, nitrogen: 0.04, phosphorus: 0.06, pesticide: 0.08 };
  const rate = rates[pollutant];
  if (rate === undefined) throw new RangeError(`unknown pollutant ${pollutant}`);
  return 1 - Math.exp(-rate * widthM);
}
export function wetlandRemoval(concInMgL, arealRateMYear, areaM2, flowM3Year, backgroundMgL = 0) {
  assertNonNegative(concInMgL, 'concInMgL');
  assertPositive(arealRateMYear, 'arealRateMYear');
  assertPositive(areaM2, 'areaM2');
  assertPositive(flowM3Year, 'flowM3Year');
  const exponent = -arealRateMYear * areaM2 / flowM3Year;
  return backgroundMgL + (concInMgL - backgroundMgL) * Math.exp(exponent);
}
