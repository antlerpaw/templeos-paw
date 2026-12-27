import { assertArray, assertFinite, assertNonNegative, assertPositive, assertRange, clamp, STEFAN_BOLTZMANN, celsiusToKelvin } from "./constants.mjs";
import { enthalpyKjPerKg, humidityRatioFromRh } from "./psychro.mjs";
export function layerResistance(thicknessM, conductivityWmK) {
  assertPositive("thicknessM", thicknessM);
  assertPositive("conductivityWmK", conductivityWmK);
  return thicknessM / conductivityWmK;
}
export function uValue(layers, insideFilmR = 0.13, outsideFilmR = 0.04) {
  assertArray("layers", layers, 1);
  assertNonNegative("insideFilmR", insideFilmR);
  assertNonNegative("outsideFilmR", outsideFilmR);
  let rTotal = insideFilmR + outsideFilmR;
  for (const layer of layers) rTotal += layerResistance(layer.thicknessM, layer.conductivityWmK);
  return 1 / rTotal;
}
export function totalResistance(layers, insideFilmR = 0.13, outsideFilmR = 0.04) {
  return 1 / uValue(layers, insideFilmR, outsideFilmR);
}
export function conductionW(u, areaM2, tempInsideC, tempOutsideC) {
  assertNonNegative("u", u);
  assertNonNegative("areaM2", areaM2);
  assertFinite("tempInsideC", tempInsideC);
  assertFinite("tempOutsideC", tempOutsideC);
  return u * areaM2 * (tempOutsideC - tempInsideC);
}
export function conductionThroughLayersW(layers, areaM2, tempInsideC, tempOutsideC) {
  return conductionW(uValue(layers), areaM2, tempInsideC, tempOutsideC);
}
export function layerInterfaceTemps(layers, tempInsideC, tempOutsideC, insideFilmR = 0.13, outsideFilmR = 0.04) {
  assertArray("layers", layers, 1);
  const resistances = [insideFilmR, ...layers.map((l) => layerResistance(l.thicknessM, l.conductivityWmK)), outsideFilmR];
  const rTotal = resistances.reduce((a, b) => a + b, 0);
  const heatFlux = (tempOutsideC - tempInsideC) / rTotal;
  const temps = [tempInsideC];
  let current = tempInsideC;
  for (const r of resistances) {
    current += heatFlux * r;
    temps.push(current);
  }
  return Object.freeze({ heatFluxWm2: heatFlux, interfaceTempsC: temps, rTotal });
}
export function solAirTempC(outdoorTempC, solarIrradianceWm2, absorptance, outsideFilmCoeff = 17, longwaveCorrectionC = 0) {
  assertFinite("outdoorTempC", outdoorTempC);
  assertNonNegative("solarIrradianceWm2", solarIrradianceWm2);
  assertRange("absorptance", absorptance, 0, 1);
  assertPositive("outsideFilmCoeff", outsideFilmCoeff);
  return outdoorTempC + absorptance * solarIrradianceWm2 / outsideFilmCoeff - longwaveCorrectionC;
}
export function solarGainW(areaM2, irradianceWm2, shgc, shadingFactor = 1, frameFactor = 0.9) {
  assertNonNegative("areaM2", areaM2);
  assertNonNegative("irradianceWm2", irradianceWm2);
  assertRange("shgc", shgc, 0, 1);
  assertRange("shadingFactor", shadingFactor, 0, 1);
  assertRange("frameFactor", frameFactor, 0, 1);
  return areaM2 * irradianceWm2 * shgc * shadingFactor * frameFactor;
}
export function solarPosition(latitudeDeg, dayOfYear, solarHour) {
  assertRange("latitudeDeg", latitudeDeg, -90, 90);
  assertRange("dayOfYear", dayOfYear, 1, 365);
  assertRange("solarHour", solarHour, 0, 24);
  const declinationDeg = 23.45 * Math.sin(2 * Math.PI * (284 + dayOfYear) / 365);
  const hourAngleDeg = 15 * (solarHour - 12);
  const lat = latitudeDeg * Math.PI / 180;
  const dec = declinationDeg * Math.PI / 180;
  const ha = hourAngleDeg * Math.PI / 180;
  const sinAlt = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha);
  const altitudeDeg = Math.asin(clamp(sinAlt, -1, 1)) * 180 / Math.PI;
  const cosAz = (Math.sin(dec) - Math.sin(lat) * sinAlt) / (Math.cos(lat) * Math.cos(Math.asin(clamp(sinAlt, -1, 1))) || 1);
  let azimuthDeg = Math.acos(clamp(cosAz, -1, 1)) * 180 / Math.PI;
  if (solarHour > 12) azimuthDeg = 360 - azimuthDeg;
  return Object.freeze({ declinationDeg, hourAngleDeg, altitudeDeg, azimuthDeg });
}
export function clearSkyIrradianceWm2(altitudeDeg, clearness = 0.75) {
  assertFinite("altitudeDeg", altitudeDeg);
  assertRange("clearness", clearness, 0, 1);
  if (altitudeDeg <= 0) return 0;
  const sinAlt = Math.sin(altitudeDeg * Math.PI / 180);
  return 1367 * clearness * sinAlt ** 1.15;
}
export function facadeIrradianceWm2(latitudeDeg, dayOfYear, solarHour, facadeAzimuthDeg, facadeTiltDeg = 90, albedo = 0.2) {
  const pos = solarPosition(latitudeDeg, dayOfYear, solarHour);
  if (pos.altitudeDeg <= 0) return Object.freeze({ total: 0, beam: 0, diffuse: 0, reflected: 0, ...pos });
  const ghi = clearSkyIrradianceWm2(pos.altitudeDeg);
  const diffuseHorizontal = 0.12 * ghi;
  const beamNormal = Math.max(0, (ghi - diffuseHorizontal) / Math.sin(pos.altitudeDeg * Math.PI / 180));
  const alt = pos.altitudeDeg * Math.PI / 180;
  const azDiff = (pos.azimuthDeg - facadeAzimuthDeg) * Math.PI / 180;
  const tilt = facadeTiltDeg * Math.PI / 180;
  const cosIncidence = Math.sin(alt) * Math.cos(tilt) + Math.cos(alt) * Math.sin(tilt) * Math.cos(azDiff);
  const beam = beamNormal * Math.max(0, cosIncidence);
  const diffuse = diffuseHorizontal * (1 + Math.cos(tilt)) / 2;
  const reflected = ghi * albedo * (1 - Math.cos(tilt)) / 2;
  return Object.freeze({ total: beam + diffuse + reflected, beam, diffuse, reflected, ghi, ...pos });
}
export function occupantHeatW(count, activityMet = 1.2, sensibleFraction = 0.65) {
  assertNonNegative("count", count);
  assertPositive("activityMet", activityMet);
  assertRange("sensibleFraction", sensibleFraction, 0, 1);
  const totalPerPerson = 58.2 * activityMet * 1.8;
  const total = count * totalPerPerson;
  return Object.freeze({ totalW: total, sensibleW: total * sensibleFraction, latentW: total * (1 - sensibleFraction), perPersonW: totalPerPerson });
}
export function lightingHeatW(areaM2, powerDensityWm2, usageFactor = 1, ballastFactor = 1) {
  assertNonNegative("areaM2", areaM2);
  assertNonNegative("powerDensityWm2", powerDensityWm2);
  assertRange("usageFactor", usageFactor, 0, 1);
  assertPositive("ballastFactor", ballastFactor);
  return areaM2 * powerDensityWm2 * usageFactor * ballastFactor;
}
export function equipmentHeatW(items) {
  assertArray("items", items);
  let total = 0;
  for (const item of items) {
    assertNonNegative("count", item.count);
    assertNonNegative("powerW", item.powerW);
    const usage = item.usageFactor === undefined ? 1 : assertRange("usageFactor", item.usageFactor, 0, 1);
    const heatFraction = item.heatFraction === undefined ? 1 : assertRange("heatFraction", item.heatFraction, 0, 1);
    total += item.count * item.powerW * usage * heatFraction;
  }
  return total;
}
export function infiltrationLoadW(volumeM3, airChangesPerHour, tempInsideC, tempOutsideC, densityKgM3 = 1.2, cpJkgK = 1006) {
  assertNonNegative("volumeM3", volumeM3);
  assertNonNegative("airChangesPerHour", airChangesPerHour);
  const massFlow = volumeM3 * airChangesPerHour / 3600 * densityKgM3;
  return Object.freeze({ sensibleW: massFlow * cpJkgK * (tempOutsideC - tempInsideC), massFlowKgS: massFlow, volumeFlowM3s: volumeM3 * airChangesPerHour / 3600 });
}
export function ventilationLoadKw(volumeFlowM3s, indoor, outdoor) {
  assertNonNegative("volumeFlowM3s", volumeFlowM3s);
  const massFlow = volumeFlowM3s * outdoor.densityKgM3;
  const totalKw = massFlow * (outdoor.enthalpyKjPerKg - indoor.enthalpyKjPerKg);
  const sensibleKw = massFlow * 1.02 * (outdoor.tempC - indoor.tempC);
  return Object.freeze({ totalKw, sensibleKw, latentKw: totalKw - sensibleKw, massFlowKgS: massFlow });
}
export function thermalMassTimeConstantHours(capacitanceKjPerK, conductanceWPerK) {
  assertPositive("capacitanceKjPerK", capacitanceKjPerK);
  assertPositive("conductanceWPerK", conductanceWPerK);
  return capacitanceKjPerK * 1000 / conductanceWPerK / 3600;
}
export function decrementFactor(uValueWm2K, capacitanceKjM2K, periodHours = 24) {
  assertPositive("uValueWm2K", uValueWm2K);
  assertPositive("capacitanceKjM2K", capacitanceKjM2K);
  const tau = thermalMassTimeConstantHours(capacitanceKjM2K, uValueWm2K);
  const omega = 2 * Math.PI / periodHours;
  return 1 / Math.sqrt(1 + (omega * tau) ** 2);
}
export function rcZoneStep(tempC, outdoorTempC, internalGainW, capacitanceKjPerK, conductanceWPerK, dtSeconds, hvacW = 0) {
  assertPositive("capacitanceKjPerK", capacitanceKjPerK);
  assertNonNegative("conductanceWPerK", conductanceWPerK);
  assertPositive("dtSeconds", dtSeconds);
  const netW = conductanceWPerK * (outdoorTempC - tempC) + internalGainW + hvacW;
  return tempC + netW * dtSeconds / (capacitanceKjPerK * 1000);
}
export function simulateRcZone(options) {
  const { initialTempC, outdoorTempsC, internalGainsW, capacitanceKjPerK, conductanceWPerK, dtSeconds = 3600, hvacW = null } = options;
  assertArray("outdoorTempsC", outdoorTempsC, 1);
  assertArray("internalGainsW", internalGainsW, outdoorTempsC.length);
  let temp = initialTempC;
  const temps = [temp];
  for (let i = 0; i < outdoorTempsC.length; i++) {
    const hvac = hvacW === null ? 0 : hvacW[i];
    temp = rcZoneStep(temp, outdoorTempsC[i], internalGainsW[i], capacitanceKjPerK, conductanceWPerK, dtSeconds, hvac);
    temps.push(temp);
  }
  return Object.freeze({ tempsC: temps, peakTempC: Math.max(...temps), minTempC: Math.min(...temps), meanTempC: temps.reduce((a, b) => a + b, 0) / temps.length });
}
export function degreeDays(dailyMeanTempsC, baseTempC = 18) {
  assertArray("dailyMeanTempsC", dailyMeanTempsC, 1);
  let heating = 0;
  let cooling = 0;
  for (const t of dailyMeanTempsC) {
    assertFinite("temp", t);
    heating += Math.max(0, baseTempC - t);
    cooling += Math.max(0, t - baseTempC);
  }
  return Object.freeze({ heatingDegreeDays: heating, coolingDegreeDays: cooling, baseTempC, days: dailyMeanTempsC.length });
}
export function designHeatingLoadW(building, indoorTempC, outdoorDesignTempC) {
  assertFinite("indoorTempC", indoorTempC);
  assertFinite("outdoorDesignTempC", outdoorDesignTempC);
  let ua = 0;
  const breakdown = [];
  for (const element of building.envelope) {
    const elementUa = element.uValue * element.areaM2;
    ua += elementUa;
    breakdown.push(Object.freeze({ name: element.name, uaWPerK: elementUa, loadW: elementUa * (indoorTempC - outdoorDesignTempC) }));
  }
  const infiltration = infiltrationLoadW(building.volumeM3, building.airChangesPerHour, indoorTempC, outdoorDesignTempC);
  const transmissionW = ua * (indoorTempC - outdoorDesignTempC);
  const infiltrationW = -infiltration.sensibleW;
  return Object.freeze({ transmissionW, infiltrationW, totalW: transmissionW + infiltrationW, uaWPerK: ua, breakdown });
}
export function designCoolingLoadW(zone) {
  const indoorTempC = zone.indoorTempC ?? 24;
  const outdoorTempC = zone.outdoorTempC ?? 32;
  let conduction = 0;
  const parts = [];
  for (const element of zone.envelope ?? []) {
    const solAir = element.solarIrradianceWm2 ? solAirTempC(outdoorTempC, element.solarIrradianceWm2, element.absorptance ?? 0.6) : outdoorTempC;
    const w = conductionW(element.uValue, element.areaM2, indoorTempC, solAir);
    conduction += w;
    parts.push(Object.freeze({ name: element.name, loadW: w, solAirTempC: solAir }));
  }
  let solar = 0;
  for (const glazing of zone.glazing ?? []) {
    const w = solarGainW(glazing.areaM2, glazing.irradianceWm2, glazing.shgc, glazing.shadingFactor ?? 1);
    solar += w;
    parts.push(Object.freeze({ name: glazing.name, loadW: w }));
  }
  const people = occupantHeatW(zone.occupants ?? 0, zone.activityMet ?? 1.2);
  const lighting = lightingHeatW(zone.floorAreaM2 ?? 0, zone.lightingWm2 ?? 0, zone.lightingUsage ?? 1);
  const equipment = equipmentHeatW(zone.equipment ?? []);
  const infiltration = infiltrationLoadW(zone.volumeM3 ?? 0, zone.airChangesPerHour ?? 0, indoorTempC, outdoorTempC);
  const sensibleW = conduction + solar + people.sensibleW + lighting + equipment + infiltration.sensibleW;
  const latentW = people.latentW;
  const safety = zone.safetyFactor ?? 1.1;
  return Object.freeze({
    conductionW: conduction, solarW: solar, peopleSensibleW: people.sensibleW,
    peopleLatentW: people.latentW, lightingW: lighting, equipmentW: equipment,
    infiltrationSensibleW: infiltration.sensibleW, sensibleW, latentW,
    totalW: (sensibleW + latentW) * safety, totalWithoutSafetyW: sensibleW + latentW,
    shr: sensibleW / Math.max(1, sensibleW + latentW), parts,
  });
}
export function requiredSupplyAirflowM3s(sensibleLoadW, supplyTempC, roomTempC, densityKgM3 = 1.2) {
  assertFinite("sensibleLoadW", sensibleLoadW);
  const dt = Math.abs(roomTempC - supplyTempC);
  if (dt < 0.1) throw new RangeError("supply-room temperature difference too small");
  return Math.abs(sensibleLoadW) / (densityKgM3 * 1006 * dt);
}
export function requiredSupplyForLatentM3s(latentLoadW, roomW, supplyW, densityKgM3 = 1.2) {
  const dw = Math.abs(roomW - supplyW);
  if (dw < 1e-6) throw new RangeError("humidity ratio difference too small");
  return Math.abs(latentLoadW) / (densityKgM3 * 2501000 * dw);
}
export function radiantHeatW(emissivity, areaM2, surfaceTempC, surroundingsTempC) {
  assertRange("emissivity", emissivity, 0, 1);
  assertNonNegative("areaM2", areaM2);
  const ts = celsiusToKelvin(surfaceTempC);
  const tr = celsiusToKelvin(surroundingsTempC);
  return emissivity * STEFAN_BOLTZMANN * areaM2 * (ts ** 4 - tr ** 4);
}
export function naturalConvectionCoeffWm2K(deltaTC, characteristicLengthM = 1, orientation = "vertical") {
  assertPositive("characteristicLengthM", characteristicLengthM);
  const dt = Math.abs(deltaTC);
  if (dt === 0) return 0;
  const factors = { vertical: 1.42, horizontalUp: 1.32, horizontalDown: 0.59, ceiling: 0.59, floor: 1.32 };
  const factor = factors[orientation];
  if (factor === undefined) throw new RangeError("unknown orientation " + orientation);
  return factor * (dt / characteristicLengthM) ** 0.25;
}
export function windowCondensationRisk(indoorTempC, indoorRh, outdoorTempC, windowU) {
  assertRange("indoorRh", indoorRh, 0, 1);
  assertPositive("windowU", windowU);
  const insideFilmR = 0.13;
  const surfaceTempC = indoorTempC - windowU * insideFilmR * (indoorTempC - outdoorTempC);
  const w = humidityRatioFromRh(indoorTempC, indoorRh);
  const enthalpy = enthalpyKjPerKg(indoorTempC, w);
  return Object.freeze({ surfaceTempC, enthalpyKjPerKg: enthalpy, humidityRatio: w, marginC: surfaceTempC - (indoorTempC - 10) });
}
export function annualHeatingEnergyKwh(uaWPerK, heatingDegreeDays, systemEfficiency = 0.92, gainsUtilization = 0.9) {
  assertNonNegative("uaWPerK", uaWPerK);
  assertNonNegative("heatingDegreeDays", heatingDegreeDays);
  assertRange("systemEfficiency", systemEfficiency, 0.01, 5);
  assertRange("gainsUtilization", gainsUtilization, 0, 1);
  return uaWPerK * heatingDegreeDays * 24 / 1000 * gainsUtilization / systemEfficiency;
}
export function peakLoadFromProfileW(hourlyLoadsW) {
  assertArray("hourlyLoadsW", hourlyLoadsW, 1);
  let peak = -Infinity;
  let peakHour = 0;
  let total = 0;
  for (let i = 0; i < hourlyLoadsW.length; i++) {
    assertFinite("load", hourlyLoadsW[i]);
    total += hourlyLoadsW[i];
    if (hourlyLoadsW[i] > peak) {
      peak = hourlyLoadsW[i];
      peakHour = i;
    }
  }
  return Object.freeze({ peakW: peak, peakHour, meanW: total / hourlyLoadsW.length, loadFactor: total / hourlyLoadsW.length / peak, energyKwh: total / 1000 });
}
export function diversityFactor(individualPeaksW, coincidentPeakW) {
  assertArray("individualPeaksW", individualPeaksW, 1);
  assertPositive("coincidentPeakW", coincidentPeakW);
  return individualPeaksW.reduce((a, b) => a + b, 0) / coincidentPeakW;
}
export function blockLoadW(zones) {
  assertArray("zones", zones, 1);
  const hours = zones[0].hourlyLoadsW.length;
  const coincident = new Array(hours).fill(0);
  for (const zone of zones) {
    assertArray("hourlyLoadsW", zone.hourlyLoadsW, hours);
    for (let h = 0; h < hours; h++) coincident[h] += zone.hourlyLoadsW[h];
  }
  const peak = peakLoadFromProfileW(coincident);
  const sumPeaks = zones.reduce((acc, z) => acc + Math.max(...z.hourlyLoadsW), 0);
  return Object.freeze({ coincidentLoadsW: coincident, blockPeakW: peak.peakW, peakHour: peak.peakHour, sumOfZonePeaksW: sumPeaks, diversity: sumPeaks / peak.peakW });
}
