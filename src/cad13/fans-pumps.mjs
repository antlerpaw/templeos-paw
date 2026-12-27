import { assertArray, assertFinite, assertNonNegative, assertPositive, assertRange, clamp, solveBisection } from "./constants.mjs";
export function fanAirPowerW(volumeFlowM3s, pressurePa) {
  assertFinite("volumeFlowM3s", volumeFlowM3s);
  assertFinite("pressurePa", pressurePa);
  return volumeFlowM3s * pressurePa;
}
export function fanShaftPowerW(volumeFlowM3s, pressurePa, fanEfficiency) {
  assertRange("fanEfficiency", fanEfficiency, 0.01, 1);
  return fanAirPowerW(volumeFlowM3s, pressurePa) / fanEfficiency;
}
export function fanElectricalPowerW(volumeFlowM3s, pressurePa, fanEfficiency, motorEfficiency = 0.92, driveEfficiency = 0.97) {
  assertRange("motorEfficiency", motorEfficiency, 0.01, 1);
  assertRange("driveEfficiency", driveEfficiency, 0.01, 1);
  return fanShaftPowerW(volumeFlowM3s, pressurePa, fanEfficiency) / motorEfficiency / driveEfficiency;
}
export function specificFanPowerWPerM3s(volumeFlowM3s, pressurePa, totalEfficiency) {
  assertPositive("volumeFlowM3s", volumeFlowM3s);
  assertRange("totalEfficiency", totalEfficiency, 0.01, 1);
  return pressurePa / totalEfficiency;
}
export function fanAffinity(base, speedRatio) {
  assertPositive("speedRatio", speedRatio);
  return Object.freeze({
    volumeFlowM3s: base.volumeFlowM3s * speedRatio,
    pressurePa: base.pressurePa * speedRatio ** 2,
    powerW: base.powerW * speedRatio ** 3,
    speedRpm: (base.speedRpm ?? 0) * speedRatio,
  });
}
export function fanAffinityDiameter(base, diameterRatio) {
  assertPositive("diameterRatio", diameterRatio);
  return Object.freeze({
    volumeFlowM3s: base.volumeFlowM3s * diameterRatio ** 3,
    pressurePa: base.pressurePa * diameterRatio ** 2,
    powerW: base.powerW * diameterRatio ** 5,
  });
}
export function fanCurvePressurePa(flowM3s, shutoffPressurePa, maxFlowM3s, curveExponent = 2) {
  assertNonNegative("flowM3s", flowM3s);
  assertPositive("shutoffPressurePa", shutoffPressurePa);
  assertPositive("maxFlowM3s", maxFlowM3s);
  assertPositive("curveExponent", curveExponent);
  if (flowM3s >= maxFlowM3s) return 0;
  return shutoffPressurePa * (1 - (flowM3s / maxFlowM3s) ** curveExponent);
}
export function systemCurvePressurePa(flowM3s, resistance) {
  assertFinite("flowM3s", flowM3s);
  assertNonNegative("resistance", resistance);
  return resistance * flowM3s * Math.abs(flowM3s);
}
export function systemResistance(pressurePa, flowM3s) {
  assertNonNegative("pressurePa", pressurePa);
  assertPositive("flowM3s", flowM3s);
  return pressurePa / (flowM3s * flowM3s);
}
export function fanOperatingPoint(shutoffPressurePa, maxFlowM3s, resistance, curveExponent = 2) {
  assertPositive("resistance", resistance);
  const fn = (q) => fanCurvePressurePa(q, shutoffPressurePa, maxFlowM3s, curveExponent) - systemCurvePressurePa(q, resistance);
  const flowM3s = solveBisection(fn, 0, maxFlowM3s, 1e-10, 200);
  const pressurePa = systemCurvePressurePa(flowM3s, resistance);
  return Object.freeze({ flowM3s, pressurePa, airPowerW: fanAirPowerW(flowM3s, pressurePa) });
}
export function fanEfficiencyAtFlow(flowM3s, bestFlowM3s, peakEfficiency) {
  assertPositive("bestFlowM3s", bestFlowM3s);
  assertRange("peakEfficiency", peakEfficiency, 0.01, 1);
  const ratio = flowM3s / bestFlowM3s;
  const eff = peakEfficiency * (1 - 0.85 * (ratio - 1) ** 2);
  return clamp(eff, 0.02, peakEfficiency);
}
export function fanSoundPowerDb(volumeFlowM3s, pressurePa, bladeCount = 12, speedRpm = 1450) {
  assertPositive("volumeFlowM3s", volumeFlowM3s);
  assertPositive("pressurePa", pressurePa);
  return 35 + 10 * Math.log10(volumeFlowM3s) + 20 * Math.log10(pressurePa / 100) + 5 * Math.log10(speedRpm / 1450) + 2 * Math.log10(bladeCount / 12);
}
export function bladePassFrequencyHz(bladeCount, speedRpm) {
  assertPositive("bladeCount", bladeCount);
  assertPositive("speedRpm", speedRpm);
  return bladeCount * speedRpm / 60;
}
export function fanTipSpeedMs(diameterM, speedRpm) {
  assertPositive("diameterM", diameterM);
  assertPositive("speedRpm", speedRpm);
  return Math.PI * diameterM * speedRpm / 60;
}
export function vsdPowerW(designPowerW, flowFraction, minSpeedFraction = 0.2, staticPressureFraction = 0) {
  assertNonNegative("designPowerW", designPowerW);
  assertRange("flowFraction", flowFraction, 0, 1.2);
  assertRange("minSpeedFraction", minSpeedFraction, 0, 1);
  assertRange("staticPressureFraction", staticPressureFraction, 0, 1);
  const speed = Math.max(minSpeedFraction, flowFraction);
  const powerFraction = staticPressureFraction * speed + (1 - staticPressureFraction) * speed ** 3;
  return designPowerW * powerFraction;
}
export function pumpHydraulicPowerW(volumeFlowM3s, headM, densityKgM3 = 998) {
  assertFinite("volumeFlowM3s", volumeFlowM3s);
  assertFinite("headM", headM);
  assertPositive("densityKgM3", densityKgM3);
  return densityKgM3 * 9.80665 * volumeFlowM3s * headM;
}
export function pumpShaftPowerW(volumeFlowM3s, headM, pumpEfficiency, densityKgM3 = 998) {
  assertRange("pumpEfficiency", pumpEfficiency, 0.01, 1);
  return pumpHydraulicPowerW(volumeFlowM3s, headM, densityKgM3) / pumpEfficiency;
}
export function pumpElectricalPowerW(volumeFlowM3s, headM, pumpEfficiency, motorEfficiency = 0.93, vsdEfficiency = 0.97) {
  assertRange("motorEfficiency", motorEfficiency, 0.01, 1);
  assertRange("vsdEfficiency", vsdEfficiency, 0.01, 1);
  return pumpShaftPowerW(volumeFlowM3s, headM, pumpEfficiency) / motorEfficiency / vsdEfficiency;
}
export function headFromPressurePa(pressurePa, densityKgM3 = 998) {
  assertFinite("pressurePa", pressurePa);
  assertPositive("densityKgM3", densityKgM3);
  return pressurePa / (densityKgM3 * 9.80665);
}
export function pressureFromHeadPa(headM, densityKgM3 = 998) {
  assertFinite("headM", headM);
  assertPositive("densityKgM3", densityKgM3);
  return headM * densityKgM3 * 9.80665;
}
export function pumpCurveHeadM(flowM3s, shutoffHeadM, maxFlowM3s) {
  assertNonNegative("flowM3s", flowM3s);
  assertPositive("shutoffHeadM", shutoffHeadM);
  assertPositive("maxFlowM3s", maxFlowM3s);
  if (flowM3s >= maxFlowM3s) return 0;
  return shutoffHeadM * (1 - (flowM3s / maxFlowM3s) ** 2);
}
export function pumpOperatingPoint(shutoffHeadM, maxFlowM3s, staticHeadM, resistance) {
  assertNonNegative("staticHeadM", staticHeadM);
  assertNonNegative("resistance", resistance);
  if (staticHeadM >= shutoffHeadM) throw new RangeError("static head exceeds pump shutoff head");
  const fn = (q) => pumpCurveHeadM(q, shutoffHeadM, maxFlowM3s) - staticHeadM - resistance * q * q;
  const flowM3s = solveBisection(fn, 0, maxFlowM3s, 1e-12, 200);
  const headM = staticHeadM + resistance * flowM3s * flowM3s;
  return Object.freeze({ flowM3s, headM, hydraulicPowerW: pumpHydraulicPowerW(flowM3s, headM) });
}
export function npshAvailableM(atmosphericPressurePa, vaporPressurePa, suctionHeadM, frictionLossM, densityKgM3 = 998) {
  assertPositive("densityKgM3", densityKgM3);
  return (atmosphericPressurePa - vaporPressurePa) / (densityKgM3 * 9.80665) + suctionHeadM - frictionLossM;
}
export function npshMarginM(npshAvailable, npshRequired) {
  assertFinite("npshAvailable", npshAvailable);
  assertFinite("npshRequired", npshRequired);
  return npshAvailable - npshRequired;
}
export function specificSpeed(flowM3s, headM, speedRpm) {
  assertPositive("flowM3s", flowM3s);
  assertPositive("headM", headM);
  assertPositive("speedRpm", speedRpm);
  return speedRpm * Math.sqrt(flowM3s) / headM ** 0.75;
}
export function pumpAffinity(base, speedRatio) {
  return fanAffinity({ volumeFlowM3s: base.volumeFlowM3s, pressurePa: base.headM, powerW: base.powerW, speedRpm: base.speedRpm }, speedRatio);
}
export function parallelPumpsOperatingPoint(pumpCount, shutoffHeadM, maxFlowEachM3s, staticHeadM, resistance) {
  assertPositive("pumpCount", pumpCount);
  return pumpOperatingPoint(shutoffHeadM, maxFlowEachM3s * pumpCount, staticHeadM, resistance);
}
export function seriesPumpsHeadM(pumpCount, flowM3s, shutoffHeadEachM, maxFlowM3s) {
  assertPositive("pumpCount", pumpCount);
  return pumpCount * pumpCurveHeadM(flowM3s, shutoffHeadEachM, maxFlowM3s);
}
export function waterFlowForLoadM3s(loadKw, deltaTK, densityKgM3 = 998, cpJkgK = 4186) {
  assertFinite("loadKw", loadKw);
  assertPositive("deltaTK", deltaTK);
  return Math.abs(loadKw) * 1000 / (densityKgM3 * cpJkgK * deltaTK);
}
export function airFlowForLoadM3s(loadKw, deltaTK, densityKgM3 = 1.2, cpJkgK = 1006) {
  assertFinite("loadKw", loadKw);
  assertPositive("deltaTK", deltaTK);
  return Math.abs(loadKw) * 1000 / (densityKgM3 * cpJkgK * deltaTK);
}
export function valveAuthority(valvePressureDropPa, branchPressureDropPa) {
  assertNonNegative("valvePressureDropPa", valvePressureDropPa);
  assertPositive("branchPressureDropPa", branchPressureDropPa);
  return valvePressureDropPa / branchPressureDropPa;
}
export function valveKv(volumeFlowM3h, pressureDropBar, specificGravity = 1) {
  assertPositive("volumeFlowM3h", volumeFlowM3h);
  assertPositive("pressureDropBar", pressureDropBar);
  assertPositive("specificGravity", specificGravity);
  return volumeFlowM3h * Math.sqrt(specificGravity / pressureDropBar);
}
export function valveFlowM3h(kv, pressureDropBar, specificGravity = 1, openingFraction = 1) {
  assertPositive("kv", kv);
  assertNonNegative("pressureDropBar", pressureDropBar);
  assertRange("openingFraction", openingFraction, 0, 1);
  return kv * openingFraction * Math.sqrt(pressureDropBar / specificGravity);
}
export function equalPercentageValveFlow(openingFraction, rangeability = 50) {
  assertRange("openingFraction", openingFraction, 0, 1);
  assertPositive("rangeability", rangeability);
  if (openingFraction === 0) return 0;
  return rangeability ** (openingFraction - 1);
}
export function linearValveFlow(openingFraction) {
  assertRange("openingFraction", openingFraction, 0, 1);
  return openingFraction;
}
export function expansionVesselVolumeL(systemVolumeL, expansionCoefficient, acceptanceFactor = 0.5) {
  assertPositive("systemVolumeL", systemVolumeL);
  assertNonNegative("expansionCoefficient", expansionCoefficient);
  assertRange("acceptanceFactor", acceptanceFactor, 0.01, 1);
  return systemVolumeL * expansionCoefficient / acceptanceFactor;
}
export function waterExpansionCoefficient(tempLowC, tempHighC, densityLow = 999.8, densityHigh = 983.2) {
  assertFinite("tempLowC", tempLowC);
  assertFinite("tempHighC", tempHighC);
  assertPositive("densityLow", densityLow);
  assertPositive("densityHigh", densityHigh);
  return densityLow / densityHigh - 1;
}
export function pressurizationPressureBar(staticHeightM, marginBar = 0.5) {
  assertNonNegative("staticHeightM", staticHeightM);
  return staticHeightM * 998 * 9.80665 / 100000 + marginBar;
}
export function motorEfficiencyAtLoad(ratedEfficiency, loadFraction) {
  assertRange("ratedEfficiency", ratedEfficiency, 0.01, 1);
  assertRange("loadFraction", loadFraction, 0, 1.5);
  if (loadFraction === 0) return 0;
  const lossFraction = (1 - ratedEfficiency) * (0.35 + 0.65 * loadFraction * loadFraction);
  return clamp(1 - lossFraction / Math.max(loadFraction, 0.01), 0.05, ratedEfficiency);
}
export function annualFanEnergyKwh(powerW, hoursPerYear, loadProfile = null) {
  assertNonNegative("powerW", powerW);
  assertNonNegative("hoursPerYear", hoursPerYear);
  if (loadProfile === null) return powerW * hoursPerYear / 1000;
  assertArray("loadProfile", loadProfile, 1);
  let weighted = 0;
  let totalHours = 0;
  for (const bin of loadProfile) {
    weighted += vsdPowerW(powerW, bin.flowFraction) * bin.hours;
    totalHours += bin.hours;
  }
  return Object.freeze({ energyKwh: weighted / 1000, totalHours, meanPowerW: weighted / totalHours });
}
export function dutyStandbySelection(requiredFlowM3s, requiredPressurePa, candidates) {
  assertArray("candidates", candidates, 1);
  const suitable = candidates.filter((c) => c.maxFlowM3s >= requiredFlowM3s && c.maxPressurePa >= requiredPressurePa);
  suitable.sort((a, b) => a.ratedPowerW - b.ratedPowerW);
  return suitable.length > 0 ? suitable[0] : null;
}
export function throttlingLossW(flowM3s, excessPressurePa, efficiency) {
  assertRange("efficiency", efficiency, 0.01, 1);
  return flowM3s * excessPressurePa / efficiency;
}
export function staticPressureResetSetpointPa(damperPositions, minPa = 150, maxPa = 600, targetMaxDamper = 0.9) {
  assertArray("damperPositions", damperPositions, 1);
  const maxDamper = Math.max(...damperPositions);
  const fraction = clamp(maxDamper / targetMaxDamper, 0, 1);
  return minPa + fraction * (maxPa - minPa);
}
export function differentialPressureResetPa(valvePositions, minPa = 20000, maxPa = 80000) {
  assertArray("valvePositions", valvePositions, 1);
  const maxValve = Math.max(...valvePositions);
  return minPa + clamp(maxValve, 0, 1) * (maxPa - minPa);
}
