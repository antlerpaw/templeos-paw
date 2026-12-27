import { assertArray, assertFinite, assertNonNegative, assertPositive, assertRange, clamp } from "./constants.mjs";
import { makeAirState, mixAirStates, coolingCoil, heatingCoil, steamHumidifier, heatRecoveryVentilator, requiredOutdoorAirForCo2 } from "./psychro.mjs";
import { designCoolingLoadW, designHeatingLoadW, requiredSupplyAirflowM3s } from "./loads.mjs";
import { sizeDuctEqualFriction, nextStandardDiameterMm, ductRunPressurePa, checkDuctVelocity } from "./ducts.mjs";
import { fanElectricalPowerW, pumpElectricalPowerW, waterFlowForLoadM3s, vsdPowerW } from "./fans-pumps.mjs";
import { chillerPowerKw, boilerFuelInputKw, chilledWaterFlowM3s, hotWaterFlowM3s } from "./plants.mjs";
import { selectFan, selectPump, selectChiller, selectBoiler } from "./catalog.mjs";
export function outdoorAirRequirement(occupants, floorAreaM2, perPersonLps = 10, perAreaLpsM2 = 0.3) {
  assertNonNegative("occupants", occupants);
  assertNonNegative("floorAreaM2", floorAreaM2);
  const peopleComponentM3s = occupants * perPersonLps / 1000;
  const areaComponentM3s = floorAreaM2 * perAreaLpsM2 / 1000;
  const co2ComponentM3s = occupants > 0 ? requiredOutdoorAirForCo2(occupants, 1000) : 0;
  return Object.freeze({
    peopleComponentM3s, areaComponentM3s, co2ComponentM3s,
    requiredM3s: Math.max(peopleComponentM3s + areaComponentM3s, co2ComponentM3s),
    perPersonLps: occupants > 0 ? Math.max(peopleComponentM3s + areaComponentM3s, co2ComponentM3s) * 1000 / occupants : 0,
  });
}
export function zoneDesign(zone, indoorTempC = 24, supplyTempC = 13) {
  const load = designCoolingLoadW({ ...zone, indoorTempC });
  const airflowM3s = requiredSupplyAirflowM3s(load.sensibleW, supplyTempC, indoorTempC);
  const outdoorAir = outdoorAirRequirement(zone.occupants ?? 0, zone.floorAreaM2 ?? 0);
  const ach = zone.volumeM3 ? airflowM3s * 3600 / zone.volumeM3 : 0;
  return Object.freeze({
    name: zone.name, floorAreaM2: zone.floorAreaM2, volumeM3: zone.volumeM3,
    sensibleW: load.sensibleW, latentW: load.latentW, totalW: load.totalW,
    supplyAirflowM3s: airflowM3s, outdoorAirM3s: outdoorAir.requiredM3s,
    airChangesPerHour: ach, loadPerAreaWm2: load.totalW / Math.max(1, zone.floorAreaM2),
    shr: load.shr, breakdown: load,
  });
}
export function ahuDesign(options) {
  const {
    supplyFlowM3s, outdoorFraction, outdoorTempC, outdoorRh, returnTempC, returnRh,
    supplyTempC, fanPressurePa, fanEfficiency = 0.68, heatRecoveryEffectiveness = 0,
    heatingSupplyTempC = 18, humidifyToW = null,
  } = options;
  assertPositive("supplyFlowM3s", supplyFlowM3s);
  assertRange("outdoorFraction", outdoorFraction, 0, 1);
  const outdoor = makeAirState(outdoorTempC, outdoorRh);
  const returnAir = makeAirState(returnTempC, returnRh);
  let freshAir = outdoor;
  let recoveredKw = 0;
  if (heatRecoveryEffectiveness > 0) {
    const massFlow = supplyFlowM3s * outdoorFraction * outdoor.densityKgM3;
    const hrv = heatRecoveryVentilator(outdoor, returnAir, massFlow, heatRecoveryEffectiveness, heatRecoveryEffectiveness * 0.7);
    freshAir = hrv.supply;
    recoveredKw = hrv.recoveredKw;
  }
  const mixed = mixAirStates(freshAir, returnAir, supplyFlowM3s * outdoorFraction, supplyFlowM3s * (1 - outdoorFraction));
  const massFlowKgS = supplyFlowM3s * mixed.densityKgM3;
  let process = null;
  let coilKw = 0;
  let supplyState = mixed;
  if (supplyTempC < mixed.tempC) {
    process = coolingCoil(mixed, massFlowKgS, supplyTempC - 2, 0.12);
    coilKw = process.totalCoolingKw;
    supplyState = process.stateOut;
  } else if (supplyTempC > mixed.tempC) {
    process = heatingCoil(mixed, massFlowKgS, Math.min(supplyTempC, heatingSupplyTempC));
    coilKw = process.powerKw;
    supplyState = process.stateOut;
  }
  let humidifier = null;
  if (humidifyToW !== null && humidifyToW > supplyState.humidityRatio) {
    humidifier = steamHumidifier(supplyState, massFlowKgS, humidifyToW);
    supplyState = humidifier.stateOut;
  }
  const fanPowerW = fanElectricalPowerW(supplyFlowM3s, fanPressurePa, fanEfficiency);
  const fanHeatKw = fanPowerW / 1000 * 0.9;
  return Object.freeze({
    outdoor, returnAir, freshAir, mixed, supplyState, process, humidifier,
    massFlowKgS, coilKw, recoveredKw, fanPowerW, fanHeatKw,
    specificFanPower: fanPowerW / supplyFlowM3s,
    outdoorFlowM3s: supplyFlowM3s * outdoorFraction,
  });
}
export function ductSystemDesign(branches, targetGradientPaPerM = 1.0) {
  assertArray("branches", branches, 1);
  const sized = branches.map((branch) => {
    const sizing = sizeDuctEqualFriction(branch.volumeFlowM3s, targetGradientPaPerM);
    const standardMm = nextStandardDiameterMm(sizing.diameterMm);
    const velocityCheck = checkDuctVelocity(sizing.velocityMs, branch.application ?? "branch");
    return Object.freeze({
      name: branch.name, volumeFlowM3s: branch.volumeFlowM3s, lengthM: branch.lengthM,
      requiredDiameterMm: sizing.diameterMm, selectedDiameterMm: standardMm,
      diameterM: standardMm / 1000, velocityMs: sizing.velocityMs,
      pressureGradientPaPerM: sizing.pressureGradientPaPerM, velocityOk: velocityCheck.ok,
      fittings: branch.fittings ?? [],
    });
  });
  const run = ductRunPressurePa(sized.map((s) => ({
    name: s.name, volumeFlowM3s: s.volumeFlowM3s, diameterM: s.diameterM,
    lengthM: s.lengthM, fittings: s.fittings,
  })));
  return Object.freeze({ branches: sized, totalPressurePa: run.totalPa, details: run.details });
}
export function hydronicDesign(loadKw, supplyTempC, returnTempC, pipeLengthM, pipeDiameterM, pumpEfficiency = 0.72) {
  assertNonNegative("loadKw", loadKw);
  const deltaT = Math.abs(supplyTempC - returnTempC);
  const flowM3s = waterFlowForLoadM3s(loadKw, deltaT);
  const velocityMs = flowM3s / (Math.PI * pipeDiameterM * pipeDiameterM / 4);
  const frictionGradientPaPerM = 300 * velocityMs ** 1.85 / (pipeDiameterM * 1000 / 100) ** 0.2;
  const pressureDropPa = frictionGradientPaPerM * pipeLengthM * 1.6;
  const headM = pressureDropPa / (998 * 9.80665);
  const pumpPowerW = pumpElectricalPowerW(flowM3s, headM, pumpEfficiency);
  return Object.freeze({ flowM3s, flowM3h: flowM3s * 3600, velocityMs, pressureDropPa, headM, pumpPowerW, deltaTK: deltaT });
}
export function plantDesign(coolingLoadKw, heatingLoadKw, catalogs, outdoorTempC = 35) {
  const chillerSelection = selectChiller(catalogs.chillers, coolingLoadKw, outdoorTempC);
  const boilerSelection = selectBoiler(catalogs.boilers, heatingLoadKw);
  const chillerPower = chillerSelection ? chillerPowerKw(coolingLoadKw, chillerSelection.chiller.cop, chillerSelection.chiller.capacityKw, outdoorTempC) : 0;
  const boilerFuel = boilerSelection ? boilerFuelInputKw(heatingLoadKw, boilerSelection.efficiency) : 0;
  const chilledFlow = chilledWaterFlowM3s(coolingLoadKw);
  const hotFlow = hotWaterFlowM3s(heatingLoadKw);
  return Object.freeze({
    chillerSelection, boilerSelection, chillerPowerKw: chillerPower,
    boilerFuelKw: boilerFuel, chilledWaterFlowM3s: chilledFlow, hotWaterFlowM3s: hotFlow,
    totalPlantPowerKw: chillerPower + boilerFuel,
  });
}
export function buildingDesign(building, catalogs, options = {}) {
  const indoorSummerC = options.indoorSummerC ?? 24;
  const indoorWinterC = options.indoorWinterC ?? 21;
  const outdoorSummerC = options.outdoorSummerC ?? 32;
  const outdoorWinterC = options.outdoorWinterC ?? -15;
  const supplyTempC = options.supplyTempC ?? 13;
  const zones = building.zones.map((zone) => zoneDesign({ ...zone, outdoorTempC: outdoorSummerC }, indoorSummerC, supplyTempC));
  const totalCoolingW = zones.reduce((acc, z) => acc + z.totalW, 0);
  const totalSupplyM3s = zones.reduce((acc, z) => acc + z.supplyAirflowM3s, 0);
  const totalOutdoorM3s = zones.reduce((acc, z) => acc + z.outdoorAirM3s, 0);
  const floorAreaM2 = zones.reduce((acc, z) => acc + z.floorAreaM2, 0);
  const heating = designHeatingLoadW(building, indoorWinterC, outdoorWinterC);
  const outdoorFraction = totalSupplyM3s > 0 ? clamp(totalOutdoorM3s / totalSupplyM3s, 0.05, 1) : 0.15;
  const ahu = ahuDesign({
    supplyFlowM3s: totalSupplyM3s, outdoorFraction,
    outdoorTempC: outdoorSummerC, outdoorRh: options.outdoorRh ?? 0.45,
    returnTempC: indoorSummerC, returnRh: 0.5, supplyTempC,
    fanPressurePa: options.fanPressurePa ?? 750,
    heatRecoveryEffectiveness: options.heatRecoveryEffectiveness ?? 0.75,
  });
  const plant = plantDesign(totalCoolingW / 1000, heating.totalW / 1000, catalogs, outdoorSummerC);
  const fanSelection = selectFan(catalogs.fans, totalSupplyM3s, options.fanPressurePa ?? 750);
  const pumpSelection = selectPump(catalogs.pumps, plant.chilledWaterFlowM3s, 18);
  const annualCoolingKwh = totalCoolingW / 1000 * (options.equivalentFullLoadCoolingHours ?? 900) / Math.max(1, plant.chillerSelection?.cop ?? 4);
  const annualHeatingKwh = heating.totalW / 1000 * (options.equivalentFullLoadHeatingHours ?? 1400) / Math.max(0.5, plant.boilerSelection?.efficiency ?? 0.92);
  const annualFanKwh = vsdPowerW(ahu.fanPowerW, 0.65) * (options.operatingHours ?? 3000) / 1000;
  const annualEnergyKwh = annualCoolingKwh + annualHeatingKwh + annualFanKwh;
  return Object.freeze({
    name: building.name ?? "building", zones, floorAreaM2,
    coolingLoadKw: totalCoolingW / 1000, heatingLoadKw: heating.totalW / 1000,
    heatingBreakdown: heating, supplyAirflowM3s: totalSupplyM3s,
    outdoorAirM3s: totalOutdoorM3s, outdoorFraction, ahu, plant,
    fanSelection, pumpSelection, fanPressurePa: options.fanPressurePa ?? 750,
    annualCoolingKwh, annualHeatingKwh, annualFanKwh, annualEnergyKwh,
    euiKwhM2: annualEnergyKwh / floorAreaM2,
    coolingIntensityWm2: totalCoolingW / floorAreaM2,
    heatingIntensityWm2: heating.totalW / floorAreaM2,
  });
}
export function retrofitComparison(baseline, proposed) {
  assertFinite("baselineEnergy", baseline.annualEnergyKwh);
  assertFinite("proposedEnergy", proposed.annualEnergyKwh);
  const savingKwh = baseline.annualEnergyKwh - proposed.annualEnergyKwh;
  return Object.freeze({
    savingKwh,
    savingFraction: baseline.annualEnergyKwh > 0 ? savingKwh / baseline.annualEnergyKwh : 0,
    coolingSavingKw: baseline.coolingLoadKw - proposed.coolingLoadKw,
    heatingSavingKw: baseline.heatingLoadKw - proposed.heatingLoadKw,
    euiImprovement: baseline.euiKwhM2 - proposed.euiKwhM2,
  });
}
export function commissioningChecklist(design) {
  const checks = [];
  checks.push(Object.freeze({ item: "supply airflow within 10% of design", targetM3s: design.supplyAirflowM3s, toleranceFraction: 0.1 }));
  checks.push(Object.freeze({ item: "fan pressure verified", targetPa: design.fanPressurePa, toleranceFraction: 0.15 }));
  checks.push(Object.freeze({ item: "outdoor air fraction verified", targetFraction: design.outdoorFraction, toleranceFraction: 0.1 }));
  checks.push(Object.freeze({ item: "chilled water delta T at least 4K", targetDeltaTK: 5, toleranceFraction: 0.2 }));
  checks.push(Object.freeze({ item: "zone temperatures within 1K of setpoint", targetDeltaTK: 1, toleranceFraction: 0 }));
  checks.push(Object.freeze({ item: "condensate drain slope verified", targetSlopePct: 1, toleranceFraction: 0 }));
  return checks;
}
export function designWarnings(design) {
  const warnings = [];
  if (design.coolingIntensityWm2 > 180) warnings.push("cooling intensity above 180 W/m2, check envelope and solar gains");
  if (design.heatingIntensityWm2 > 120) warnings.push("heating intensity above 120 W/m2, check insulation and infiltration");
  if (design.outdoorFraction > 0.6) warnings.push("outdoor air fraction above 60%, consider dedicated outdoor air system");
  if (design.euiKwhM2 > 180) warnings.push("EUI above 180 kWh/m2/year, energy review recommended");
  if (design.ahu.specificFanPower > 2000) warnings.push("specific fan power above 2000 W/(m3/s), check duct pressure drops");
  for (const zone of design.zones) {
    if (zone.airChangesPerHour > 12) warnings.push(zone.name + " air change rate above 12/h, check noise and drafts");
    if (zone.loadPerAreaWm2 > 200) warnings.push(zone.name + " load above 200 W/m2");
  }
  return warnings;
}
