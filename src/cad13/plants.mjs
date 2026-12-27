import { assertArray, assertFinite, assertNonNegative, assertPositive, assertRange, clamp, celsiusToKelvin } from "./constants.mjs";
export function carnotCopCooling(coldTempC, hotTempC) {
  const tc = celsiusToKelvin(coldTempC);
  const th = celsiusToKelvin(hotTempC);
  if (th <= tc) throw new RangeError("hotTempC must exceed coldTempC");
  return tc / (th - tc);
}
export function carnotCopHeating(coldTempC, hotTempC) {
  return carnotCopCooling(coldTempC, hotTempC) + 1;
}
export function chillerCop(coolingKw, electricalKw) {
  assertNonNegative("coolingKw", coolingKw);
  assertPositive("electricalKw", electricalKw);
  return coolingKw / electricalKw;
}
export function chillerEer(coolingKw, electricalKw) {
  return chillerCop(coolingKw, electricalKw) * 3.412141633;
}
export function kwPerTon(coolingKw, electricalKw) {
  assertPositive("coolingKw", coolingKw);
  assertPositive("electricalKw", electricalKw);
  return electricalKw / (coolingKw / 3.516852842);
}
export function iplvCop(points) {
  assertArray("points", points, 1);
  const weights = { 1: 0.01, 0.75: 0.42, 0.5: 0.45, 0.25: 0.12 };
  let weightedInverse = 0;
  let totalWeight = 0;
  for (const point of points) {
    const w = weights[point.loadFraction] ?? point.weight;
    if (w === undefined) throw new RangeError("weight required for loadFraction " + point.loadFraction);
    weightedInverse += w / assertPositive("cop", point.cop);
    totalWeight += w;
  }
  return totalWeight / weightedInverse;
}
export function chillerPartLoadCop(fullLoadCop, loadFraction, outdoorTempC = 32, designOutdoorTempC = 35) {
  assertPositive("fullLoadCop", fullLoadCop);
  assertRange("loadFraction", loadFraction, 0.05, 1.1);
  const partLoadFactor = 1 + 0.55 * (1 - loadFraction) - 1.1 * Math.max(0, 0.35 - loadFraction) ** 2 * 4;
  const ambientFactor = 1 + 0.018 * (designOutdoorTempC - outdoorTempC);
  return Math.max(0.5, fullLoadCop * partLoadFactor * ambientFactor);
}
export function chillerPowerKw(coolingLoadKw, fullLoadCop, ratedCoolingKw, outdoorTempC = 32) {
  assertNonNegative("coolingLoadKw", coolingLoadKw);
  assertPositive("ratedCoolingKw", ratedCoolingKw);
  if (coolingLoadKw === 0) return 0;
  const fraction = clamp(coolingLoadKw / ratedCoolingKw, 0.05, 1.1);
  const cop = chillerPartLoadCop(fullLoadCop, fraction, outdoorTempC);
  return coolingLoadKw / cop;
}
export function heatRejectionKw(coolingKw, electricalKw) {
  assertNonNegative("coolingKw", coolingKw);
  assertNonNegative("electricalKw", electricalKw);
  return coolingKw + electricalKw;
}
export function coolingTowerApproachC(leavingWaterTempC, wetBulbC) {
  assertFinite("leavingWaterTempC", leavingWaterTempC);
  assertFinite("wetBulbC", wetBulbC);
  return leavingWaterTempC - wetBulbC;
}
export function coolingTowerRangeC(enteringWaterTempC, leavingWaterTempC) {
  return enteringWaterTempC - leavingWaterTempC;
}
export function coolingTowerWaterFlowM3s(heatRejectionKwValue, rangeC) {
  assertNonNegative("heatRejectionKwValue", heatRejectionKwValue);
  assertPositive("rangeC", rangeC);
  return heatRejectionKwValue * 1000 / (998 * 4186 * rangeC);
}
export function coolingTowerEvaporationKgS(heatRejectionKwValue, evaporationFraction = 0.85) {
  assertNonNegative("heatRejectionKwValue", heatRejectionKwValue);
  assertRange("evaporationFraction", evaporationFraction, 0, 1);
  return heatRejectionKwValue * evaporationFraction / 2430;
}
export function coolingTowerMakeupKgS(heatRejectionKwValue, cyclesOfConcentration = 4, driftFraction = 0.001, circulatingFlowKgS = 50) {
  const evaporation = coolingTowerEvaporationKgS(heatRejectionKwValue);
  assertPositive("cyclesOfConcentration", cyclesOfConcentration);
  const blowdown = evaporation / Math.max(0.1, cyclesOfConcentration - 1);
  const drift = driftFraction * circulatingFlowKgS;
  return Object.freeze({ evaporationKgS: evaporation, blowdownKgS: blowdown, driftKgS: drift, makeupKgS: evaporation + blowdown + drift });
}
export function boilerEfficiency(usefulHeatKw, fuelInputKw) {
  assertNonNegative("usefulHeatKw", usefulHeatKw);
  assertPositive("fuelInputKw", fuelInputKw);
  return usefulHeatKw / fuelInputKw;
}
export function boilerFuelInputKw(heatingLoadKw, efficiency) {
  assertNonNegative("heatingLoadKw", heatingLoadKw);
  assertRange("efficiency", efficiency, 0.01, 1.2);
  return heatingLoadKw / efficiency;
}
export function condensingBoilerEfficiency(returnTempC, fullLoadEfficiency = 0.98) {
  assertFinite("returnTempC", returnTempC);
  const dewPoint = 55;
  if (returnTempC >= 70) return fullLoadEfficiency - 0.09;
  if (returnTempC >= dewPoint) return fullLoadEfficiency - 0.09 * (returnTempC - dewPoint) / 15;
  return fullLoadEfficiency + Math.min(0.02, (dewPoint - returnTempC) * 0.0008);
}
export function boilerPartLoadEfficiency(ratedEfficiency, loadFraction, returnTempC = 50) {
  assertRange("loadFraction", loadFraction, 0.05, 1.1);
  const cyclingLoss = loadFraction < 0.3 ? (0.3 - loadFraction) * 0.12 : 0;
  const condensingBonus = returnTempC < 55 ? 0.03 : 0;
  return clamp(ratedEfficiency - cyclingLoss + condensingBonus, 0.5, 1.08);
}
export function heatPumpCopHeating(sourceTempC, sinkTempC, secondLawEfficiency = 0.45) {
  assertRange("secondLawEfficiency", secondLawEfficiency, 0.05, 1);
  return carnotCopHeating(sourceTempC, sinkTempC) * secondLawEfficiency;
}
export function heatPumpCopCooling(sourceTempC, sinkTempC, secondLawEfficiency = 0.42) {
  assertRange("secondLawEfficiency", secondLawEfficiency, 0.05, 1);
  return carnotCopCooling(sourceTempC, sinkTempC) * secondLawEfficiency;
}
export function heatPumpCapacityKw(ratedKw, sourceTempC, ratedSourceTempC = 7, deratePerK = 0.025) {
  assertPositive("ratedKw", ratedKw);
  return ratedKw * Math.max(0.2, 1 - deratePerK * (ratedSourceTempC - sourceTempC));
}
export function defrostPenaltyFactor(sourceTempC, relativeHumidity = 0.8) {
  assertRange("relativeHumidity", relativeHumidity, 0, 1);
  if (sourceTempC > 5 || sourceTempC < -10) return 1;
  const severity = Math.exp(-((sourceTempC - 0) ** 2) / 18) * relativeHumidity;
  return 1 - 0.18 * severity;
}
export function seasonalCop(points) {
  assertArray("points", points, 1);
  let heat = 0;
  let electricity = 0;
  for (const point of points) {
    assertNonNegative("hours", point.hours);
    assertNonNegative("loadKw", point.loadKw);
    assertPositive("cop", point.cop);
    heat += point.hours * point.loadKw;
    electricity += point.hours * point.loadKw / point.cop;
  }
  if (electricity === 0) throw new RangeError("no electrical consumption");
  return Object.freeze({ scop: heat / electricity, heatKwh: heat, electricityKwh: electricity });
}
export function lmtdC(hotInC, hotOutC, coldInC, coldOutC, counterflow = true) {
  let dt1;
  let dt2;
  if (counterflow) {
    dt1 = hotInC - coldOutC;
    dt2 = hotOutC - coldInC;
  } else {
    dt1 = hotInC - coldInC;
    dt2 = hotOutC - coldOutC;
  }
  if (dt1 <= 0 || dt2 <= 0) throw new RangeError("temperature cross in heat exchanger");
  if (Math.abs(dt1 - dt2) < 1e-9) return dt1;
  return (dt1 - dt2) / Math.log(dt1 / dt2);
}
export function heatExchangerDutyKw(uaWPerK, lmtd) {
  assertNonNegative("uaWPerK", uaWPerK);
  assertFinite("lmtd", lmtd);
  return uaWPerK * lmtd / 1000;
}
export function requiredUaWPerK(dutyKw, lmtd, correctionFactor = 0.95) {
  assertNonNegative("dutyKw", dutyKw);
  assertPositive("lmtd", lmtd);
  assertRange("correctionFactor", correctionFactor, 0.1, 1);
  return dutyKw * 1000 / (lmtd * correctionFactor);
}
export function ntuEffectiveness(ntu, capacityRatio, counterflow = true) {
  assertNonNegative("ntu", ntu);
  assertRange("capacityRatio", capacityRatio, 0, 1);
  if (capacityRatio === 1 && counterflow) return ntu / (1 + ntu);
  if (counterflow) {
    const expTerm = Math.exp(-ntu * (1 - capacityRatio));
    return (1 - expTerm) / (1 - capacityRatio * expTerm);
  }
  return 1 - Math.exp((Math.exp(-ntu * capacityRatio) - 1) / Math.max(capacityRatio, 1e-9));
}
export function heatExchangerNtu(options) {
  const { hotFlowKgS, coldFlowKgS, hotInC, coldInC, uaWPerK, cpHot = 4186, cpCold = 4186, counterflow = true } = options;
  const cHot = hotFlowKgS * cpHot;
  const cCold = coldFlowKgS * cpCold;
  const cMin = Math.min(cHot, cCold);
  const cMax = Math.max(cHot, cCold);
  const ntu = uaWPerK / cMin;
  const effectiveness = ntuEffectiveness(ntu, cMin / cMax, counterflow);
  const qMaxW = cMin * (hotInC - coldInC);
  const qW = effectiveness * qMaxW;
  return Object.freeze({
    effectiveness, ntu, dutyKw: qW / 1000,
    hotOutC: hotInC - qW / cHot, coldOutC: coldInC + qW / cCold,
    capacityRatio: cMin / cMax,
  });
}
export function coilDutyKw(airMassFlowKgS, enthalpyInKj, enthalpyOutKj) {
  assertFinite("airMassFlowKgS", airMassFlowKgS);
  return airMassFlowKgS * (enthalpyInKj - enthalpyOutKj);
}
export function coilRowsEstimate(dutyKw, faceAreaM2, enteringTempDiffC) {
  assertPositive("faceAreaM2", faceAreaM2);
  assertPositive("enteringTempDiffC", enteringTempDiffC);
  const dutyPerRowKw = faceAreaM2 * enteringTempDiffC * 0.85;
  return Math.max(1, Math.ceil(Math.abs(dutyKw) / dutyPerRowKw));
}
export function chilledWaterFlowM3s(coolingKw, supplyTempC = 7, returnTempC = 12) {
  const dt = returnTempC - supplyTempC;
  assertPositive("deltaT", dt);
  return coolingKw * 1000 / (998 * 4186 * dt);
}
export function hotWaterFlowM3s(heatingKw, supplyTempC = 70, returnTempC = 50) {
  const dt = supplyTempC - returnTempC;
  assertPositive("deltaT", dt);
  return heatingKw * 1000 / (983 * 4186 * dt);
}
export function glycolProperties(concentrationFraction, tempC = 0) {
  assertRange("concentrationFraction", concentrationFraction, 0, 0.6);
  const freezePointC = -38 * concentrationFraction - 55 * concentrationFraction ** 2;
  const density = 998 + 110 * concentrationFraction - 0.3 * tempC;
  const cp = 4186 - 2400 * concentrationFraction;
  const viscosity = 0.0018 * Math.exp(3.2 * concentrationFraction) * Math.exp(-0.02 * tempC);
  return Object.freeze({ freezePointC, densityKgM3: density, cpJkgK: cp, viscosityPas: viscosity });
}
export function refrigerantMassFlowKgS(coolingKw, enthalpyEvapOutKj, enthalpyEvapInKj) {
  assertNonNegative("coolingKw", coolingKw);
  const dh = enthalpyEvapOutKj - enthalpyEvapInKj;
  assertPositive("enthalpyDifference", dh);
  return coolingKw / dh;
}
export function compressorPowerKw(massFlowKgS, enthalpyInKj, enthalpyOutKj, isentropicEfficiency = 0.72) {
  assertNonNegative("massFlowKgS", massFlowKgS);
  assertRange("isentropicEfficiency", isentropicEfficiency, 0.05, 1);
  return massFlowKgS * (enthalpyOutKj - enthalpyInKj) / isentropicEfficiency;
}
export function superheatC(suctionTempC, saturationTempC) {
  return suctionTempC - saturationTempC;
}
export function subcoolingC(saturationTempC, liquidTempC) {
  return saturationTempC - liquidTempC;
}
export function thermalStorageKwh(volumeM3, deltaTK, densityKgM3 = 998, cpJkgK = 4186) {
  assertNonNegative("volumeM3", volumeM3);
  assertFinite("deltaTK", deltaTK);
  return volumeM3 * densityKgM3 * cpJkgK * deltaTK / 3600000;
}
export function iceStorageKwh(iceMassKg, meltFraction = 1) {
  assertNonNegative("iceMassKg", iceMassKg);
  assertRange("meltFraction", meltFraction, 0, 1);
  return iceMassKg * 334 * meltFraction / 3600;
}
export function plantSequencing(loadKw, units) {
  assertNonNegative("loadKw", loadKw);
  assertArray("units", units, 1);
  const sorted = [...units].sort((a, b) => b.cop - a.cop);
  let remaining = loadKw;
  const dispatch = [];
  for (const unit of sorted) {
    if (remaining <= 0) {
      dispatch.push(Object.freeze({ name: unit.name, loadKw: 0, powerKw: 0, loadFraction: 0 }));
      continue;
    }
    const assigned = Math.min(remaining, unit.capacityKw);
    const fraction = assigned / unit.capacityKw;
    const cop = chillerPartLoadCop(unit.cop, Math.max(0.05, fraction));
    dispatch.push(Object.freeze({ name: unit.name, loadKw: assigned, powerKw: assigned / cop, loadFraction: fraction, cop }));
    remaining -= assigned;
  }
  const totalPowerKw = dispatch.reduce((acc, d) => acc + d.powerKw, 0);
  return Object.freeze({ dispatch, totalPowerKw, unmetKw: Math.max(0, remaining), plantCop: loadKw > 0 ? loadKw / totalPowerKw : 0 });
}
export function freeCoolingAvailable(outdoorWetBulbC, chilledWaterSupplyC, approachC = 3) {
  assertFinite("outdoorWetBulbC", outdoorWetBulbC);
  return outdoorWetBulbC + approachC <= chilledWaterSupplyC;
}
export function watersideEconomizerKw(loadKw, outdoorWetBulbC, chilledWaterSupplyC, maxCapacityKw) {
  if (!freeCoolingAvailable(outdoorWetBulbC, chilledWaterSupplyC)) {
    const partial = clamp((chilledWaterSupplyC + 6 - outdoorWetBulbC) / 6, 0, 1);
    return Math.min(loadKw, maxCapacityKw) * partial * 0.6;
  }
  return Math.min(loadKw, maxCapacityKw);
}
export function airsideEconomizerFraction(outdoorTempC, returnTempC, supplyTempC, minFraction = 0.15) {
  assertRange("minFraction", minFraction, 0, 1);
  if (outdoorTempC >= returnTempC) return minFraction;
  if (outdoorTempC <= supplyTempC) return clamp((returnTempC - supplyTempC) / (returnTempC - outdoorTempC), minFraction, 1);
  return 1;
}
export function demandControlledVentilationFraction(co2Ppm, setpointPpm = 1000, outdoorPpm = 420, minFraction = 0.2) {
  assertRange("minFraction", minFraction, 0, 1);
  const fraction = (co2Ppm - outdoorPpm) / (setpointPpm - outdoorPpm);
  return clamp(fraction, minFraction, 1);
}
