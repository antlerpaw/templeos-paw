import {
  G, assertNum, assertPositive, assertNonNegative, assertRange, assertArray,
  assertIncreasing, interp1, inverseInterp, trapz, peakOf, clamp, bisect,
} from './core.mjs';
import { modifiedPulsRoute } from './routing.mjs';
export function storageFromAreaCurve(elevations, areas, datumElevation = null) {
  assertIncreasing(elevations, 'elevations');
  assertArray(areas, 'areas', elevations.length);
  for (const a of areas) assertNonNegative(a, 'area');
  const storages = [0];
  for (let i = 1; i < elevations.length; i++) {
    const dz = elevations[i] - elevations[i - 1];
    const avgArea = 0.5 * (areas[i] + areas[i - 1]);
    storages.push(storages[i - 1] + avgArea * dz);
  }
  return {
    elevations: [...elevations],
    areas: [...areas],
    storages,
    datumElevation: datumElevation ?? elevations[0],
    totalStorage: storages[storages.length - 1],
  };
}
export function conicStorageIncrement(area1, area2, dz) {
  assertNonNegative(area1, 'area1');
  assertNonNegative(area2, 'area2');
  assertPositive(dz, 'dz');
  return dz / 3 * (area1 + area2 + Math.sqrt(area1 * area2));
}
export function storageAtElevation(curve, elevation) {
  return interp1(curve.elevations, curve.storages, elevation);
}
export function elevationAtStorage(curve, storage) {
  return inverseInterp(curve.elevations, curve.storages, storage);
}
export function areaAtElevation(curve, elevation) {
  return interp1(curve.elevations, curve.areas, elevation);
}
export function weirDischarge(lengthM, headM, coeff = 1.84) {
  assertPositive(lengthM, 'lengthM');
  assertNonNegative(headM, 'headM');
  assertPositive(coeff, 'coeff');
  return coeff * lengthM * headM ** 1.5;
}
export function sharpCrestedWeir(lengthM, headM, cd = 0.62, endContractions = 0) {
  assertPositive(lengthM, 'lengthM');
  assertNonNegative(headM, 'headM');
  assertRange(cd, 0.1, 1, 'cd');
  const effectiveLength = lengthM - 0.2 * endContractions * headM;
  if (effectiveLength <= 0) throw new RangeError('effective weir length <= 0');
  return cd * (2 / 3) * effectiveLength * Math.sqrt(2 * G) * headM ** 1.5;
}
export function vNotchDischarge(headM, angleDeg = 90, cd = 0.58) {
  assertNonNegative(headM, 'headM');
  assertRange(angleDeg, 10, 170, 'angleDeg');
  assertRange(cd, 0.1, 1, 'cd');
  return cd * (8 / 15) * Math.tan(angleDeg * Math.PI / 360) * Math.sqrt(2 * G) * headM ** 2.5;
}
export function orificeDischarge(diameterM, headM, cd = 0.62) {
  assertPositive(diameterM, 'diameterM');
  assertNonNegative(headM, 'headM');
  assertRange(cd, 0.1, 1, 'cd');
  const area = Math.PI * diameterM ** 2 / 4;
  return cd * area * Math.sqrt(2 * G * headM);
}
export function sluiceGateDischarge(widthM, openingM, headM, cd = 0.61) {
  assertPositive(widthM, 'widthM');
  assertPositive(openingM, 'openingM');
  assertNonNegative(headM, 'headM');
  if (headM <= openingM) return weirDischarge(widthM, headM, 1.7);
  return cd * widthM * openingM * Math.sqrt(2 * G * (headM - openingM / 2));
}
export function spillwayRatingCurve(crestElevation, lengthM, coeff, maxHeadM, steps = 20) {
  assertNum(crestElevation, 'crestElevation');
  assertPositive(maxHeadM, 'maxHeadM');
  if (!Number.isInteger(steps) || steps < 2) throw new RangeError('steps >= 2');
  const elevations = [];
  const discharges = [];
  for (let i = 0; i <= steps; i++) {
    const head = maxHeadM * i / steps;
    elevations.push(crestElevation + head);
    discharges.push(weirDischarge(lengthM, head, coeff));
  }
  return { elevations, discharges };
}
export function combinedRatingCurve(curve, outlets, elevations) {
  assertArray(elevations, 'elevations', 2);
  const discharges = elevations.map((elev) => {
    let q = 0;
    for (const outlet of outlets) {
      const head = Math.max(0, elev - outlet.elevation);
      if (outlet.type === 'weir') q += weirDischarge(outlet.lengthM, head, outlet.coeff ?? 1.84);
      else if (outlet.type === 'orifice') q += orificeDischarge(outlet.diameterM, head, outlet.cd ?? 0.62);
      else if (outlet.type === 'vnotch') q += vNotchDischarge(head, outlet.angleDeg ?? 90, outlet.cd ?? 0.58);
      else throw new RangeError(`unknown outlet type ${outlet.type}`);
    }
    return q;
  });
  const storages = elevations.map((e) => storageAtElevation(curve, e));
  return { elevations: [...elevations], discharges, storages };
}
export function floodRouteReservoir(inflow, dtHours, curve, outlets, initialElevation) {
  assertArray(inflow, 'inflow', 2);
  const minElev = Math.min(initialElevation, curve.elevations[0]);
  const maxElev = curve.elevations[curve.elevations.length - 1];
  const steps = 60;
  const elevations = [];
  for (let i = 0; i <= steps; i++) elevations.push(minElev + (maxElev - minElev) * i / steps);
  const rating = combinedRatingCurve(curve, outlets, elevations);
  const initialStorage = storageAtElevation(curve, initialElevation);
  const routed = modifiedPulsRoute(inflow, dtHours, rating.storages, rating.discharges, initialStorage);
  const routedElevations = routed.storageM3.map((s) => elevationAtStorage(curve, s));
  return {
    ...routed,
    elevations: routedElevations,
    maxElevation: Math.max(...routedElevations),
    inflowPeak: peakOf(inflow).value,
    peakReductionPercent: (1 - routed.outflowPeak / peakOf(inflow).value) * 100,
  };
}
export function detentionStorageEstimate(inflowPeak, outflowPeak, timeToPeakHours, shapeFactor = 1) {
  assertPositive(inflowPeak, 'inflowPeak');
  assertNonNegative(outflowPeak, 'outflowPeak');
  assertPositive(timeToPeakHours, 'timeToPeakHours');
  if (outflowPeak >= inflowPeak) return 0;
  const ratio = outflowPeak / inflowPeak;
  return shapeFactor * inflowPeak * timeToPeakHours * 3600 * (1 - ratio) ** 2 / (1 + ratio);
}
export function modifiedRationalDetention(intensityMmH, areaHa, runoffCoeff, allowableOutflow, stormDurationMin) {
  assertPositive(stormDurationMin, 'stormDurationMin');
  const inflowPeak = runoffCoeff * intensityMmH * areaHa / 360;
  const inflowVolume = inflowPeak * stormDurationMin * 60;
  const outflowVolume = allowableOutflow * stormDurationMin * 60;
  return {
    inflowPeakM3s: inflowPeak,
    requiredStorageM3: Math.max(0, inflowVolume - outflowVolume),
    inflowVolumeM3: inflowVolume,
  };
}
export function drawdownTimeHours(curve, outlet, startElevation, endElevation, steps = 100) {
  assertNum(startElevation, 'startElevation');
  assertNum(endElevation, 'endElevation');
  if (startElevation <= endElevation) throw new RangeError('start must be above end');
  let seconds = 0;
  for (let i = 0; i < steps; i++) {
    const elev = startElevation - (startElevation - endElevation) * (i + 0.5) / steps;
    const area = areaAtElevation(curve, elev);
    const head = Math.max(0, elev - outlet.elevation);
    let q;
    if (outlet.type === 'orifice') q = orificeDischarge(outlet.diameterM, head, outlet.cd ?? 0.62);
    else if (outlet.type === 'weir') q = weirDischarge(outlet.lengthM, head, outlet.coeff ?? 1.84);
    else throw new RangeError(`unknown outlet ${outlet.type}`);
    if (q <= 0) throw new RangeError('zero discharge during drawdown');
    seconds += area * (startElevation - endElevation) / steps / q;
  }
  return seconds / 3600;
}
export function evaporationLossM3(areaM2, evaporationMmDay, days) {
  assertNonNegative(areaM2, 'areaM2');
  assertNonNegative(evaporationMmDay, 'evaporationMmDay');
  assertNonNegative(days, 'days');
  return areaM2 * evaporationMmDay / 1000 * days;
}
export function seepageLossM3(permeabilityMs, wettedAreaM2, hydraulicGradient, days) {
  assertPositive(permeabilityMs, 'permeabilityMs');
  assertNonNegative(wettedAreaM2, 'wettedAreaM2');
  assertNonNegative(hydraulicGradient, 'hydraulicGradient');
  return permeabilityMs * wettedAreaM2 * hydraulicGradient * days * 86400;
}
export function reservoirWaterBalanceStep(state, inflowM3s, demandM3s, dtHours, curve, losses = {}) {
  assertNonNegative(state.storageM3, 'storageM3');
  assertNonNegative(inflowM3s, 'inflowM3s');
  assertNonNegative(demandM3s, 'demandM3s');
  assertPositive(dtHours, 'dtHours');
  const elevation = elevationAtStorage(curve, state.storageM3);
  const area = areaAtElevation(curve, elevation);
  const evapM3 = evaporationLossM3(area, losses.evaporationMmDay ?? 0, dtHours / 24);
  const seepM3 = losses.seepageM3s ? losses.seepageM3s * dtHours * 3600 : 0;
  const inflowVol = inflowM3s * dtHours * 3600;
  const demandVol = demandM3s * dtHours * 3600;
  const available = state.storageM3 + inflowVol - evapM3 - seepM3;
  const releaseVol = Math.min(demandVol, Math.max(0, available));
  const shortageVol = demandVol - releaseVol;
  let newStorage = Math.max(0, available - releaseVol);
  let spillVol = 0;
  const capacity = curve.totalStorage;
  if (newStorage > capacity) {
    spillVol = newStorage - capacity;
    newStorage = capacity;
  }
  return {
    storageM3: newStorage,
    elevation: elevationAtStorage(curve, newStorage),
    releaseM3s: releaseVol / (dtHours * 3600),
    spillM3s: spillVol / (dtHours * 3600),
    shortageM3: shortageVol,
    evaporationM3: evapM3,
  };
}
export function simulateReservoirOperation(inflows, demands, dtHours, curve, initialStorage, losses = {}) {
  assertArray(inflows, 'inflows', 1);
  assertArray(demands, 'demands', inflows.length);
  let state = { storageM3: initialStorage };
  const records = [];
  let totalShortage = 0;
  let totalSpill = 0;
  for (let i = 0; i < inflows.length; i++) {
    state = reservoirWaterBalanceStep(state, inflows[i], demands[i], dtHours, curve, losses);
    totalShortage += state.shortageM3;
    totalSpill += state.spillM3s * dtHours * 3600;
    records.push({ step: i, inflowM3s: inflows[i], demandM3s: demands[i], ...state });
  }
  const reliability = records.filter((r) => r.shortageM3 <= 1e-9).length / records.length;
  return { records, totalShortageM3: totalShortage, totalSpillM3: totalSpill, reliability };
}
export function ripplStorageRequired(inflowsM3, demandsM3) {
  assertArray(inflowsM3, 'inflowsM3', 1);
  assertArray(demandsM3, 'demandsM3', inflowsM3.length);
  let cumulative = 0;
  let maxDeficit = 0;
  let peak = 0;
  const massCurve = [];
  for (let i = 0; i < inflowsM3.length; i++) {
    cumulative += inflowsM3[i] - demandsM3[i];
    massCurve.push(cumulative);
    peak = Math.max(peak, cumulative);
    maxDeficit = Math.max(maxDeficit, peak - cumulative);
  }
  return { requiredStorageM3: maxDeficit, massCurve, finalSurplusM3: cumulative };
}
export function firmYieldM3s(inflows, dtHours, capacityM3, initialStorage = null) {
  assertArray(inflows, 'inflows', 2);
  assertPositive(capacityM3, 'capacityM3');
  const start = initialStorage ?? capacityM3;
  const feasible = (yieldFlow) => {
    let storage = start;
    for (const inflow of inflows) {
      storage += (inflow - yieldFlow) * dtHours * 3600;
      if (storage < -1e-6) return false;
      storage = Math.min(storage, capacityM3);
    }
    return true;
  };
  let lo = 0;
  let hi = Math.max(...inflows) + capacityM3 / (dtHours * 3600);
  for (let i = 0; i < 80; i++) {
    const mid = 0.5 * (lo + hi);
    if (feasible(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}
export function sedimentTrapEfficiency(capacityM3, annualInflowM3) {
  assertPositive(capacityM3, 'capacityM3');
  assertPositive(annualInflowM3, 'annualInflowM3');
  const ratio = capacityM3 / annualInflowM3;
  const logRatio = Math.log10(ratio);
  const efficiency = 100 / (1 + 0.0021 * 10 ** (-logRatio));
  return clamp(efficiency, 0, 100);
}
export function reservoirLifeYears(capacityM3, annualSedimentM3, trapEfficiencyPercent = 90) {
  assertPositive(capacityM3, 'capacityM3');
  assertPositive(annualSedimentM3, 'annualSedimentM3');
  assertRange(trapEfficiencyPercent, 0, 100, 'trapEfficiencyPercent');
  const deposited = annualSedimentM3 * trapEfficiencyPercent / 100;
  return deposited > 0 ? capacityM3 / deposited : Infinity;
}
export function deadStorageForSediment(annualSedimentM3, designLifeYears, trapEfficiencyPercent = 90) {
  assertNonNegative(annualSedimentM3, 'annualSedimentM3');
  assertPositive(designLifeYears, 'designLifeYears');
  return annualSedimentM3 * designLifeYears * trapEfficiencyPercent / 100;
}
export function freeboardCheck(crestElevation, maxWaterElevation, waveHeightM = 0, safetyM = 0.5) {
  assertNum(crestElevation, 'crestElevation');
  assertNum(maxWaterElevation, 'maxWaterElevation');
  assertNonNegative(waveHeightM, 'waveHeightM');
  const available = crestElevation - maxWaterElevation;
  const required = waveHeightM + safetyM;
  return { availableM: available, requiredM: required, ok: available >= required, marginM: available - required };
}
export function waveHeightFetch(fetchKm, windMs) {
  assertPositive(fetchKm, 'fetchKm');
  assertPositive(windMs, 'windMs');
  return 0.0016 * windMs * Math.sqrt(fetchKm * 1000 / G) * Math.sqrt(G) / 10;
}
export function hydropowerMW(flowM3s, headM, efficiency = 0.9) {
  assertNonNegative(flowM3s, 'flowM3s');
  assertNonNegative(headM, 'headM');
  assertRange(efficiency, 0, 1, 'efficiency');
  return 998.2 * G * flowM3s * headM * efficiency / 1e6;
}
export function annualEnergyMWh(flowsM3s, headM, efficiency, dtHours) {
  assertArray(flowsM3s, 'flowsM3s', 1);
  assertPositive(dtHours, 'dtHours');
  let energy = 0;
  for (const q of flowsM3s) energy += hydropowerMW(q, headM, efficiency) * dtHours;
  return energy;
}
export function ruleCurveRelease(storageM3, targetStorageM3, inflowM3s, dtHours, maxReleaseM3s) {
  assertNonNegative(storageM3, 'storageM3');
  assertNonNegative(targetStorageM3, 'targetStorageM3');
  assertPositive(dtHours, 'dtHours');
  assertPositive(maxReleaseM3s, 'maxReleaseM3s');
  const excess = storageM3 - targetStorageM3;
  const correction = excess / (dtHours * 3600);
  return clamp(inflowM3s + correction, 0, maxReleaseM3s);
}
export function sizeOrificeForPeak(targetOutflowM3s, headM, cd = 0.62) {
  assertPositive(targetOutflowM3s, 'targetOutflowM3s');
  assertPositive(headM, 'headM');
  const area = targetOutflowM3s / (cd * Math.sqrt(2 * G * headM));
  return { areaM2: area, diameterM: Math.sqrt(4 * area / Math.PI) };
}
export function sizeWeirForPeak(targetOutflowM3s, headM, coeff = 1.84) {
  assertPositive(targetOutflowM3s, 'targetOutflowM3s');
  assertPositive(headM, 'headM');
  return targetOutflowM3s / (coeff * headM ** 1.5);
}
export function storageIndicationCurve(curve, outlets, dtHours, elevations) {
  const rating = combinedRatingCurve(curve, outlets, elevations);
  const dtSec = dtHours * 3600;
  return rating.elevations.map((elev, i) => ({
    elevation: elev,
    storageM3: rating.storages[i],
    outflowM3s: rating.discharges[i],
    indication: 2 * rating.storages[i] / dtSec + rating.discharges[i],
  }));
}
export function checkDamSafety(inflowPeak, spillwayCapacity, designFloodFactor = 1) {
  assertPositive(inflowPeak, 'inflowPeak');
  assertPositive(spillwayCapacity, 'spillwayCapacity');
  const required = inflowPeak * designFloodFactor;
  return {
    requiredCapacityM3s: required,
    capacityRatio: spillwayCapacity / required,
    ok: spillwayCapacity >= required,
  };
}
export function residenceTimeDays(storageM3, meanOutflowM3s) {
  assertPositive(storageM3, 'storageM3');
  assertPositive(meanOutflowM3s, 'meanOutflowM3s');
  return storageM3 / meanOutflowM3s / 86400;
}
export function flushingRatePerYear(annualInflowM3, storageM3) {
  assertPositive(annualInflowM3, 'annualInflowM3');
  assertPositive(storageM3, 'storageM3');
  return annualInflowM3 / storageM3;
}
