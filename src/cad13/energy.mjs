import { assertArray, assertFinite, assertNonNegative, assertPositive, assertRange, clamp } from "./constants.mjs";
export function binEnergyKwh(bins, powerAtTempKw) {
  assertArray("bins", bins, 1);
  let total = 0;
  const rows = [];
  for (const bin of bins) {
    assertNonNegative("hours", bin.hours);
    const powerKw = powerAtTempKw(bin.tempC, bin);
    const energyKwh = powerKw * bin.hours;
    total += energyKwh;
    rows.push(Object.freeze({ tempC: bin.tempC, hours: bin.hours, powerKw, energyKwh }));
  }
  return Object.freeze({ totalKwh: total, rows });
}
export function temperatureBins(hourlyTempsC, binWidthC = 2) {
  assertArray("hourlyTempsC", hourlyTempsC, 1);
  assertPositive("binWidthC", binWidthC);
  const map = new Map();
  for (const temp of hourlyTempsC) {
    const binCenter = Math.round(temp / binWidthC) * binWidthC;
    map.set(binCenter, (map.get(binCenter) ?? 0) + 1);
  }
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([tempC, hours]) => Object.freeze({ tempC, hours }));
}
export function heatingLoadAtTempKw(outdoorTempC, balancePointC, designLoadKw, designOutdoorC) {
  assertFinite("outdoorTempC", outdoorTempC);
  if (outdoorTempC >= balancePointC) return 0;
  const fraction = (balancePointC - outdoorTempC) / (balancePointC - designOutdoorC);
  return designLoadKw * clamp(fraction, 0, 1.2);
}
export function coolingLoadAtTempKw(outdoorTempC, balancePointC, designLoadKw, designOutdoorC, baseLoadKw = 0) {
  assertFinite("outdoorTempC", outdoorTempC);
  if (outdoorTempC <= balancePointC) return baseLoadKw;
  const fraction = (outdoorTempC - balancePointC) / (designOutdoorC - balancePointC);
  return baseLoadKw + designLoadKw * clamp(fraction, 0, 1.2);
}
export function energyUseIntensityKwhM2(annualEnergyKwh, floorAreaM2) {
  assertNonNegative("annualEnergyKwh", annualEnergyKwh);
  assertPositive("floorAreaM2", floorAreaM2);
  return annualEnergyKwh / floorAreaM2;
}
export function carbonEmissionsKg(energyKwh, emissionFactorKgPerKwh) {
  assertNonNegative("energyKwh", energyKwh);
  assertNonNegative("emissionFactorKgPerKwh", emissionFactorKgPerKwh);
  return energyKwh * emissionFactorKgPerKwh;
}
export function energyCost(energyKwh, pricePerKwh, fixedCharge = 0) {
  assertNonNegative("energyKwh", energyKwh);
  assertNonNegative("pricePerKwh", pricePerKwh);
  return energyKwh * pricePerKwh + fixedCharge;
}
export function timeOfUseCost(hourlyKwh, pricesPerKwh) {
  assertArray("hourlyKwh", hourlyKwh, 1);
  assertArray("pricesPerKwh", pricesPerKwh, hourlyKwh.length);
  let cost = 0;
  let energy = 0;
  let peakKw = 0;
  for (let i = 0; i < hourlyKwh.length; i++) {
    cost += hourlyKwh[i] * pricesPerKwh[i];
    energy += hourlyKwh[i];
    peakKw = Math.max(peakKw, hourlyKwh[i]);
  }
  return Object.freeze({ cost, energyKwh: energy, peakKw, meanPrice: energy > 0 ? cost / energy : 0 });
}
export function demandCharge(peakKw, ratePerKw) {
  assertNonNegative("peakKw", peakKw);
  assertNonNegative("ratePerKw", ratePerKw);
  return peakKw * ratePerKw;
}
export function simplePaybackYears(incrementalCost, annualSaving) {
  assertNonNegative("incrementalCost", incrementalCost);
  assertPositive("annualSaving", annualSaving);
  return incrementalCost / annualSaving;
}
export function netPresentValue(initialCost, annualSavings, discountRate, years) {
  assertNonNegative("initialCost", initialCost);
  assertPositive("years", years);
  assertRange("discountRate", discountRate, -0.5, 1);
  let npv = -initialCost;
  for (let year = 1; year <= years; year++) {
    const saving = Array.isArray(annualSavings) ? annualSavings[year - 1] ?? 0 : annualSavings;
    npv += saving / (1 + discountRate) ** year;
  }
  return npv;
}
export function lifeCycleCost(initialCost, annualEnergyCost, annualMaintenanceCost, discountRate, years, residualValue = 0) {
  let total = initialCost;
  for (let year = 1; year <= years; year++) {
    total += (annualEnergyCost + annualMaintenanceCost) / (1 + discountRate) ** year;
  }
  return total - residualValue / (1 + discountRate) ** years;
}
export function internalRateOfReturn(initialCost, annualSaving, years) {
  assertPositive("initialCost", initialCost);
  assertPositive("annualSaving", annualSaving);
  let lo = -0.9;
  let hi = 5;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const npv = netPresentValue(initialCost, annualSaving, mid, years);
    if (npv > 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}
export function loadDurationCurve(hourlyLoadsKw) {
  assertArray("hourlyLoadsKw", hourlyLoadsKw, 1);
  const sorted = [...hourlyLoadsKw].sort((a, b) => b - a);
  const totalEnergy = sorted.reduce((a, b) => a + b, 0);
  const peak = sorted[0];
  const hoursAbove = (thresholdKw) => sorted.filter((v) => v >= thresholdKw).length;
  return Object.freeze({
    sortedLoadsKw: sorted, peakKw: peak, totalEnergyKwh: totalEnergy,
    meanKw: totalEnergy / sorted.length, loadFactor: totalEnergy / sorted.length / peak,
    hoursAbove50PctPeak: hoursAbove(peak * 0.5), hoursAbove80PctPeak: hoursAbove(peak * 0.8),
  });
}
export function coincidentDemandKw(profilesKw) {
  assertArray("profilesKw", profilesKw, 1);
  const hours = profilesKw[0].length;
  const coincident = new Array(hours).fill(0);
  for (const profile of profilesKw) {
    for (let h = 0; h < hours; h++) coincident[h] += profile[h];
  }
  return Object.freeze({ profileKw: coincident, peakKw: Math.max(...coincident), peakHour: coincident.indexOf(Math.max(...coincident)) });
}
export function degreeDayEnergyKwh(heatLossCoefficientWPerK, degreeDays, efficiency = 1) {
  assertNonNegative("heatLossCoefficientWPerK", heatLossCoefficientWPerK);
  assertNonNegative("degreeDays", degreeDays);
  assertPositive("efficiency", efficiency);
  return heatLossCoefficientWPerK * degreeDays * 24 / 1000 / efficiency;
}
export function heatRecoverySavingKwh(airflowM3s, effectiveness, degreeDays, densityKgM3 = 1.2, cpJkgK = 1006) {
  assertNonNegative("airflowM3s", airflowM3s);
  assertRange("effectiveness", effectiveness, 0, 1);
  const conductanceWPerK = airflowM3s * densityKgM3 * cpJkgK * effectiveness;
  return degreeDayEnergyKwh(conductanceWPerK, degreeDays, 1);
}
export function fanEnergySavingVsdKwh(designPowerKw, hours, flowFractions) {
  assertNonNegative("designPowerKw", designPowerKw);
  assertArray("flowFractions", flowFractions, 1);
  const meanCube = flowFractions.reduce((acc, f) => acc + f ** 3, 0) / flowFractions.length;
  const vsdKwh = designPowerKw * meanCube * hours;
  const constantKwh = designPowerKw * hours;
  return Object.freeze({ vsdKwh, constantKwh, savingKwh: constantKwh - vsdKwh, savingFraction: 1 - meanCube });
}
export function insulationSavingKwh(areaM2, uBefore, uAfter, degreeDays) {
  assertNonNegative("areaM2", areaM2);
  return degreeDayEnergyKwh(areaM2 * Math.max(0, uBefore - uAfter), degreeDays, 1);
}
export function glazingSavingKwh(areaM2, uBefore, uAfter, degreeDays, solarGainChangeKwh = 0) {
  return insulationSavingKwh(areaM2, uBefore, uAfter, degreeDays) - solarGainChangeKwh;
}
export function primaryEnergyKwh(deliveredKwh, primaryEnergyFactor) {
  assertNonNegative("deliveredKwh", deliveredKwh);
  assertPositive("primaryEnergyFactor", primaryEnergyFactor);
  return deliveredKwh * primaryEnergyFactor;
}
export function renewableFraction(renewableKwh, totalKwh) {
  assertNonNegative("renewableKwh", renewableKwh);
  assertPositive("totalKwh", totalKwh);
  return clamp(renewableKwh / totalKwh, 0, 1);
}
export function photovoltaicYieldKwh(capacityKwp, specificYieldKwhPerKwp, performanceRatio = 0.85) {
  assertNonNegative("capacityKwp", capacityKwp);
  assertNonNegative("specificYieldKwhPerKwp", specificYieldKwhPerKwp);
  assertRange("performanceRatio", performanceRatio, 0, 1);
  return capacityKwp * specificYieldKwhPerKwp * performanceRatio;
}
export function solarThermalYieldKwh(collectorAreaM2, irradianceKwhM2, collectorEfficiency = 0.55) {
  assertNonNegative("collectorAreaM2", collectorAreaM2);
  assertNonNegative("irradianceKwhM2", irradianceKwhM2);
  assertRange("collectorEfficiency", collectorEfficiency, 0, 1);
  return collectorAreaM2 * irradianceKwhM2 * collectorEfficiency;
}
export function measurementVerificationSaving(baselineKwh, reportingKwh, adjustmentKwh = 0) {
  assertFinite("baselineKwh", baselineKwh);
  assertFinite("reportingKwh", reportingKwh);
  const saving = baselineKwh + adjustmentKwh - reportingKwh;
  return Object.freeze({ savingKwh: saving, savingFraction: baselineKwh > 0 ? saving / baselineKwh : 0 });
}
export function regressionEnergyModel(points) {
  assertArray("points", points, 2);
  const n = points.length;
  const meanX = points.reduce((a, p) => a + p.x, 0) / n;
  const meanY = points.reduce((a, p) => a + p.y, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (const point of points) {
    sxy += (point.x - meanX) * (point.y - meanY);
    sxx += (point.x - meanX) ** 2;
    syy += (point.y - meanY) ** 2;
  }
  if (sxx === 0) throw new RangeError("x values must vary");
  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;
  const rSquared = syy === 0 ? 1 : sxy * sxy / (sxx * syy);
  return Object.freeze({ slope, intercept, rSquared, predict: (x) => intercept + slope * x });
}
export function changePointModel(points, changePointC) {
  assertArray("points", points, 2);
  const heating = points.filter((p) => p.tempC < changePointC);
  const cooling = points.filter((p) => p.tempC >= changePointC);
  const baseLoad = points.reduce((acc, p) => Math.min(acc, p.energyKwh), Infinity);
  const heatingSlope = heating.length > 1 ? regressionEnergyModel(heating.map((p) => ({ x: p.tempC, y: p.energyKwh }))).slope : 0;
  const coolingSlope = cooling.length > 1 ? regressionEnergyModel(cooling.map((p) => ({ x: p.tempC, y: p.energyKwh }))).slope : 0;
  return Object.freeze({ changePointC, baseLoadKwh: baseLoad, heatingSlopeKwhPerC: heatingSlope, coolingSlopeKwhPerC: coolingSlope });
}
export function tariffComparison(annualKwh, peakKw, tariffs) {
  assertArray("tariffs", tariffs, 1);
  const results = tariffs.map((tariff) => {
    const cost = tariff.fixedAnnual + annualKwh * tariff.pricePerKwh + peakKw * (tariff.demandRatePerKwYear ?? 0);
    return Object.freeze({ name: tariff.name, annualCost: cost });
  });
  results.sort((a, b) => a.annualCost - b.annualCost);
  return results;
}
