import { assertFinite, assertPositive, assertRange, clamp, MOLAR_MASS_RATIO, STANDARD_PRESSURE_PA, celsiusToKelvin, R_DRY_AIR, CP_DRY_AIR, CP_WATER_VAPOR, H_FG_0C, solveBisection } from "./constants.mjs";
export function saturationPressurePa(tempC) {
  assertRange("tempC", tempC, -60, 80);
  if (tempC >= 0) return 610.94 * Math.exp(17.625 * tempC / (tempC + 243.04));
  return 610.94 * Math.exp(21.875 * tempC / (tempC + 265.5));
}
export function saturationPressureAshraePa(tempC) {
  assertRange("tempC", tempC, -60, 80);
  const tk = celsiusToKelvin(tempC);
  let lnP;
  if (tempC < 0) {
    lnP = -5674.5359 / tk + 6.3925247 - 0.009677843 * tk + 0.00000062215701 * tk ** 2 + 2.0747825e-9 * tk ** 3 - 9.484024e-13 * tk ** 4 + 4.1635019 * Math.log(tk);
  } else {
    lnP = -5800.2206 / tk + 1.3914993 - 0.048640239 * tk + 0.000041764768 * tk ** 2 - 1.4452093e-8 * tk ** 3 + 6.5459673 * Math.log(tk);
  }
  return Math.exp(lnP);
}
export function vaporPressurePa(tempC, relativeHumidity) {
  assertRange("relativeHumidity", relativeHumidity, 0, 1);
  return relativeHumidity * saturationPressurePa(tempC);
}
export function humidityRatioFromRh(tempC, relativeHumidity, pressurePa = STANDARD_PRESSURE_PA) {
  assertPositive("pressurePa", pressurePa);
  const pv = vaporPressurePa(tempC, relativeHumidity);
  if (pv >= pressurePa) throw new RangeError("vapor pressure exceeds total pressure");
  return MOLAR_MASS_RATIO * pv / (pressurePa - pv);
}
export function saturationHumidityRatio(tempC, pressurePa = STANDARD_PRESSURE_PA) {
  return humidityRatioFromRh(tempC, 1, pressurePa);
}
export function humidityRatioFromDewPoint(dewPointC, pressurePa = STANDARD_PRESSURE_PA) {
  assertPositive("pressurePa", pressurePa);
  const pv = saturationPressurePa(dewPointC);
  if (pv >= pressurePa) throw new RangeError("vapor pressure exceeds total pressure");
  return MOLAR_MASS_RATIO * pv / (pressurePa - pv);
}
export function vaporPressureFromHumidityRatio(w, pressurePa = STANDARD_PRESSURE_PA) {
  assertRange("w", w, 0, 0.5);
  assertPositive("pressurePa", pressurePa);
  return pressurePa * w / (MOLAR_MASS_RATIO + w);
}
export function relativeHumidityFromW(tempC, w, pressurePa = STANDARD_PRESSURE_PA) {
  const pv = vaporPressureFromHumidityRatio(w, pressurePa);
  return clamp(pv / saturationPressurePa(tempC), 0, 1.5);
}
export function dewPointC(tempC, relativeHumidity) {
  assertRange("relativeHumidity", relativeHumidity, 0.001, 1);
  const pv = vaporPressurePa(tempC, relativeHumidity);
  const alpha = Math.log(pv / 610.94);
  if (tempC >= 0) return 243.04 * alpha / (17.625 - alpha);
  return 265.5 * alpha / (21.875 - alpha);
}
export function dewPointFromW(w, pressurePa = STANDARD_PRESSURE_PA) {
  const pv = vaporPressureFromHumidityRatio(w, pressurePa);
  const alpha = Math.log(pv / 610.94);
  const warm = 243.04 * alpha / (17.625 - alpha);
  if (warm >= 0) return warm;
  return 265.5 * alpha / (21.875 - alpha);
}
export function enthalpyKjPerKg(tempC, w) {
  assertFinite("tempC", tempC);
  assertRange("w", w, 0, 0.5);
  return 1.006 * tempC + w * (2501 + 1.86 * tempC);
}
export function enthalpyFromRh(tempC, relativeHumidity, pressurePa = STANDARD_PRESSURE_PA) {
  return enthalpyKjPerKg(tempC, humidityRatioFromRh(tempC, relativeHumidity, pressurePa));
}
export function tempFromEnthalpyW(enthalpyKj, w) {
  assertFinite("enthalpyKj", enthalpyKj);
  assertRange("w", w, 0, 0.5);
  return (enthalpyKj - 2501 * w) / (1.006 + 1.86 * w);
}
export function wetBulbStullC(tempC, relativeHumidity) {
  assertRange("relativeHumidity", relativeHumidity, 0.01, 1);
  const rhPct = relativeHumidity * 100;
  const t = tempC;
  return t * Math.atan(0.151977 * Math.sqrt(rhPct + 8.313659)) + Math.atan(t + rhPct) - Math.atan(rhPct - 1.676331) + 0.00391838 * rhPct ** 1.5 * Math.atan(0.023101 * rhPct) - 4.686035;
}
export function wetBulbC(tempC, relativeHumidity, pressurePa = STANDARD_PRESSURE_PA) {
  assertRange("relativeHumidity", relativeHumidity, 0.01, 1);
  if (relativeHumidity >= 0.999) return tempC;
  const w = humidityRatioFromRh(tempC, relativeHumidity, pressurePa);
  const h = enthalpyKjPerKg(tempC, w);
  const fn = (twb) => {
    const ws = saturationHumidityRatio(twb, pressurePa);
    const hs = enthalpyKjPerKg(twb, ws);
    return hs - (ws - w) * 4.186 * twb - h;
  };
  const lo = Math.min(dewPointC(tempC, relativeHumidity), tempC) - 0.01;
  return solveBisection(fn, lo, tempC, 1e-7, 120);
}
export function humidityRatioFromWetBulb(tempC, wetBulb, pressurePa = STANDARD_PRESSURE_PA) {
  assertFinite("tempC", tempC);
  assertFinite("wetBulb", wetBulb);
  if (wetBulb > tempC) throw new RangeError("wet bulb cannot exceed dry bulb");
  const ws = saturationHumidityRatio(wetBulb, pressurePa);
  const numerator = (2501 - 2.326 * wetBulb) * ws - 1.006 * (tempC - wetBulb);
  const denominator = 2501 + 1.86 * tempC - 4.186 * wetBulb;
  return Math.max(0, numerator / denominator);
}
export function specificVolumeM3PerKg(tempC, w, pressurePa = STANDARD_PRESSURE_PA) {
  assertRange("w", w, 0, 0.5);
  assertPositive("pressurePa", pressurePa);
  return R_DRY_AIR * celsiusToKelvin(tempC) * (1 + 1.6078 * w) / pressurePa;
}
export function moistAirDensity(tempC, relativeHumidity, pressurePa = STANDARD_PRESSURE_PA) {
  const w = humidityRatioFromRh(tempC, relativeHumidity, pressurePa);
  const pv = vaporPressureFromHumidityRatio(w, pressurePa);
  const tk = celsiusToKelvin(tempC);
  return (pressurePa - pv) / (R_DRY_AIR * tk) + pv / (461.52 * tk);
}
export function dryAirMassFlow(volumeFlowM3s, tempC, relativeHumidity, pressurePa = STANDARD_PRESSURE_PA) {
  assertFinite("volumeFlowM3s", volumeFlowM3s);
  const w = humidityRatioFromRh(tempC, relativeHumidity, pressurePa);
  const pv = vaporPressureFromHumidityRatio(w, pressurePa);
  const rhoDryPartial = (pressurePa - pv) / (R_DRY_AIR * celsiusToKelvin(tempC));
  return volumeFlowM3s * rhoDryPartial;
}
export function makeAirState(tempC, relativeHumidity, pressurePa = STANDARD_PRESSURE_PA) {
  assertRange("relativeHumidity", relativeHumidity, 0, 1);
  const w = humidityRatioFromRh(tempC, relativeHumidity, pressurePa);
  return Object.freeze({
    tempC,
    relativeHumidity,
    pressurePa,
    humidityRatio: w,
    dewPointC: relativeHumidity > 0 ? dewPointC(tempC, relativeHumidity) : -60,
    wetBulbC: relativeHumidity > 0 ? wetBulbC(tempC, relativeHumidity, pressurePa) : tempC,
    enthalpyKjPerKg: enthalpyKjPerKg(tempC, w),
    densityKgM3: moistAirDensity(tempC, relativeHumidity, pressurePa),
    specificVolumeM3PerKg: specificVolumeM3PerKg(tempC, w, pressurePa),
    vaporPressurePa: vaporPressurePa(tempC, relativeHumidity),
    saturationPressurePa: saturationPressurePa(tempC),
  });
}
export function airStateFromTempW(tempC, w, pressurePa = STANDARD_PRESSURE_PA) {
  const rh = relativeHumidityFromW(tempC, w, pressurePa);
  if (rh > 1.0001) throw new RangeError("supersaturated air state");
  return makeAirState(tempC, Math.min(1, rh), pressurePa);
}
export function mixAirStates(a, b, massFlowA, massFlowB) {
  assertFinite("massFlowA", massFlowA);
  assertFinite("massFlowB", massFlowB);
  if (massFlowA < 0 || massFlowB < 0 || massFlowA + massFlowB <= 0) {
    throw new RangeError("mass flows must be non-negative and not both zero");
  }
  const total = massFlowA + massFlowB;
  const w = (a.humidityRatio * massFlowA + b.humidityRatio * massFlowB) / total;
  const h = (a.enthalpyKjPerKg * massFlowA + b.enthalpyKjPerKg * massFlowB) / total;
  const tempC = tempFromEnthalpyW(h, w);
  const state = airStateFromTempW(tempC, w, a.pressurePa);
  return Object.freeze({ ...state, massFlowKgS: total, fractionA: massFlowA / total, fractionB: massFlowB / total });
}
export function sensibleHeatKw(massFlowKgS, tempInC, tempOutC, w = 0.01) {
  assertFinite("massFlowKgS", massFlowKgS);
  const cp = (CP_DRY_AIR + w * CP_WATER_VAPOR) / 1000;
  return massFlowKgS * cp * (tempOutC - tempInC);
}
export function latentHeatKw(massFlowKgS, wIn, wOut) {
  assertFinite("massFlowKgS", massFlowKgS);
  assertRange("wIn", wIn, 0, 0.5);
  assertRange("wOut", wOut, 0, 0.5);
  return massFlowKgS * (H_FG_0C / 1000) * (wOut - wIn);
}
export function totalHeatKw(massFlowKgS, stateIn, stateOut) {
  assertFinite("massFlowKgS", massFlowKgS);
  return massFlowKgS * (stateOut.enthalpyKjPerKg - stateIn.enthalpyKjPerKg);
}
export function sensibleHeatRatio(sensibleKw, totalKw) {
  assertFinite("sensibleKw", sensibleKw);
  assertFinite("totalKw", totalKw);
  if (totalKw === 0) throw new RangeError("totalKw must be non-zero");
  return sensibleKw / totalKw;
}
export function heatingCoil(stateIn, massFlowKgS, targetTempC) {
  assertFinite("targetTempC", targetTempC);
  const stateOut = airStateFromTempW(targetTempC, stateIn.humidityRatio, stateIn.pressurePa);
  const powerKw = totalHeatKw(massFlowKgS, stateIn, stateOut);
  return Object.freeze({ stateIn, stateOut, massFlowKgS, powerKw, sensibleKw: powerKw, latentKw: 0 });
}
export function coolingCoil(stateIn, massFlowKgS, targetTempC, bypassFactor = 0.1) {
  assertRange("bypassFactor", bypassFactor, 0, 0.9);
  const adpTempC = targetTempC;
  const wAdp = saturationHumidityRatio(adpTempC, stateIn.pressurePa);
  const wOut = wAdp + bypassFactor * (stateIn.humidityRatio - wAdp);
  const tempOutC = adpTempC + bypassFactor * (stateIn.tempC - adpTempC);
  const stateOut = airStateFromTempW(tempOutC, Math.max(0, wOut), stateIn.pressurePa);
  const totalKw = totalHeatKw(massFlowKgS, stateOut, stateIn);
  const sensibleKw = sensibleHeatKw(massFlowKgS, stateOut.tempC, stateIn.tempC, stateIn.humidityRatio);
  const condensateKgS = massFlowKgS * Math.max(0, stateIn.humidityRatio - stateOut.humidityRatio);
  return Object.freeze({
    stateIn, stateOut, massFlowKgS, apparatusDewPointC: adpTempC, bypassFactor,
    totalCoolingKw: totalKw, sensibleCoolingKw: sensibleKw,
    latentCoolingKw: totalKw - sensibleKw, condensateKgS,
    condensateLitresPerHour: condensateKgS * 3600,
    shr: totalKw !== 0 ? sensibleKw / totalKw : 1,
  });
}
export function steamHumidifier(stateIn, massFlowKgS, targetW, steamEnthalpyKj = 2676) {
  assertRange("targetW", targetW, 0, 0.5);
  if (targetW < stateIn.humidityRatio) throw new RangeError("targetW below inlet humidity ratio");
  const steamKgS = massFlowKgS * (targetW - stateIn.humidityRatio);
  const hOut = stateIn.enthalpyKjPerKg + steamKgS / massFlowKgS * steamEnthalpyKj;
  const tempOutC = tempFromEnthalpyW(hOut, targetW);
  const stateOut = airStateFromTempW(tempOutC, targetW, stateIn.pressurePa);
  return Object.freeze({ stateIn, stateOut, steamKgS, steamKgPerHour: steamKgS * 3600, powerKw: steamKgS * steamEnthalpyKj });
}
export function adiabaticHumidifier(stateIn, massFlowKgS, effectiveness) {
  assertRange("effectiveness", effectiveness, 0, 1);
  const wetBulb = stateIn.wetBulbC;
  const tempOutC = stateIn.tempC - effectiveness * (stateIn.tempC - wetBulb);
  const h = stateIn.enthalpyKjPerKg;
  const wOut = (h - 1.006 * tempOutC) / (2501 + 1.86 * tempOutC);
  const stateOut = airStateFromTempW(tempOutC, Math.max(0, wOut), stateIn.pressurePa);
  const waterKgS = massFlowKgS * Math.max(0, stateOut.humidityRatio - stateIn.humidityRatio);
  return Object.freeze({ stateIn, stateOut, effectiveness, waterKgS, waterLitresPerHour: waterKgS * 3600 });
}
export function desiccantDehumidifier(stateIn, massFlowKgS, targetW, regenerationTempC = 80) {
  assertRange("targetW", targetW, 0, 0.5);
  if (targetW > stateIn.humidityRatio) throw new RangeError("targetW above inlet humidity ratio");
  const removedKgS = massFlowKgS * (stateIn.humidityRatio - targetW);
  const adsorptionHeatKw = removedKgS * 2800;
  const tempRiseC = adsorptionHeatKw / (massFlowKgS * 1.02);
  const stateOut = airStateFromTempW(stateIn.tempC + tempRiseC, targetW, stateIn.pressurePa);
  const regenerationKw = removedKgS * 3500 * (1 + Math.max(0, regenerationTempC - 60) / 200);
  return Object.freeze({ stateIn, stateOut, removedKgS, adsorptionHeatKw, regenerationKw, regenerationTempC });
}
export function heatRecoveryVentilator(outdoor, exhaust, massFlowKgS, sensibleEffectiveness, latentEffectiveness) {
  assertRange("sensibleEffectiveness", sensibleEffectiveness, 0, 1);
  assertRange("latentEffectiveness", latentEffectiveness, 0, 1);
  const supplyTempC = outdoor.tempC + sensibleEffectiveness * (exhaust.tempC - outdoor.tempC);
  const supplyW = outdoor.humidityRatio + latentEffectiveness * (exhaust.humidityRatio - outdoor.humidityRatio);
  const supply = airStateFromTempW(supplyTempC, Math.max(0, supplyW), outdoor.pressurePa);
  const recoveredKw = totalHeatKw(massFlowKgS, outdoor, supply);
  const exhaustOutTempC = exhaust.tempC - sensibleEffectiveness * (exhaust.tempC - outdoor.tempC);
  const exhaustOutW = exhaust.humidityRatio - latentEffectiveness * (exhaust.humidityRatio - outdoor.humidityRatio);
  const exhaustOut = airStateFromTempW(exhaustOutTempC, Math.max(0, exhaustOutW), outdoor.pressurePa);
  return Object.freeze({ outdoor, exhaust, supply, exhaustOut, recoveredKw, massFlowKgS });
}
export function altitudePressurePa(altitudeM) {
  assertRange("altitudeM", altitudeM, -500, 11000);
  return STANDARD_PRESSURE_PA * (1 - 2.25577e-5 * altitudeM) ** 5.25588;
}
export function altitudeFromPressurePa(pressurePa) {
  assertPositive("pressurePa", pressurePa);
  return (1 - (pressurePa / STANDARD_PRESSURE_PA) ** (1 / 5.25588)) / 2.25577e-5;
}
export function psychrometricChartPoints(pressurePa = STANDARD_PRESSURE_PA, tempMinC = -10, tempMaxC = 45, stepC = 5) {
  assertPositive("stepC", stepC);
  const points = [];
  for (let t = tempMinC; t <= tempMaxC + 1e-9; t += stepC) {
    for (const rh of [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]) {
      points.push(Object.freeze({
        tempC: Math.round(t * 1000) / 1000,
        relativeHumidity: rh,
        humidityRatio: humidityRatioFromRh(t, rh, pressurePa),
        enthalpyKjPerKg: enthalpyFromRh(t, rh, pressurePa),
      }));
    }
  }
  return points;
}
export function comfortPmvApprox(tempC, relativeHumidity, airVelocityMs = 0.1, met = 1.2, clo = 0.5, radiantTempC = null) {
  assertFinite("tempC", tempC);
  assertRange("relativeHumidity", relativeHumidity, 0, 1);
  assertNonNegativeVelocity(airVelocityMs);
  const tr = radiantTempC === null ? tempC : radiantTempC;
  const operative = (tempC + tr) / 2;
  const humidityPenalty = (relativeHumidity - 0.5) * 0.6;
  const velocityPenalty = Math.sqrt(airVelocityMs) * 0.9;
  const clothingOffset = (clo - 0.5) * 2.2;
  const activityOffset = (met - 1.2) * 1.8;
  const neutral = 24.5 - clothingOffset - activityOffset + velocityPenalty - humidityPenalty;
  const pmv = clamp((operative - neutral) * 0.33, -3, 3);
  const ppd = 100 - 95 * Math.exp(-0.03353 * pmv ** 4 - 0.2179 * pmv ** 2);
  return Object.freeze({ pmv, ppd, operativeTempC: operative, neutralTempC: neutral });
}
function assertNonNegativeVelocity(v) {
  assertFinite("airVelocityMs", v);
  if (v < 0) throw new RangeError("airVelocityMs must be non-negative");
}
export function draftRate(tempC, airVelocityMs, turbulenceIntensityPct = 40) {
  assertFinite("tempC", tempC);
  assertNonNegativeVelocity(airVelocityMs);
  if (airVelocityMs <= 0.05) return 0;
  const dr = (34 - tempC) * (airVelocityMs - 0.05) ** 0.62 * (0.37 * airVelocityMs * turbulenceIntensityPct + 3.14);
  return clamp(dr, 0, 100);
}
export function co2SteadyStatePpm(occupants, outdoorAirM3s, outdoorPpm = 420, generationLpsPerPerson = 0.0052) {
  assertFinite("occupants", occupants);
  assertPositive("outdoorAirM3s", outdoorAirM3s);
  const generationM3s = occupants * generationLpsPerPerson / 1000;
  return outdoorPpm + generationM3s / outdoorAirM3s * 1e6;
}
export function requiredOutdoorAirForCo2(occupants, targetPpm = 1000, outdoorPpm = 420, generationLpsPerPerson = 0.0052) {
  assertFinite("occupants", occupants);
  if (targetPpm <= outdoorPpm) throw new RangeError("targetPpm must exceed outdoorPpm");
  return occupants * generationLpsPerPerson / 1000 / ((targetPpm - outdoorPpm) / 1e6);
}
