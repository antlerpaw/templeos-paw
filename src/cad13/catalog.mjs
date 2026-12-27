import { assertArray, assertFinite, assertNonNegative, assertPositive } from "./constants.mjs";
export function selectByCapacity(catalog, requiredCapacity, capacityKey = "capacityKw", marginFraction = 0.05) {
  assertArray("catalog", catalog, 1);
  assertPositive("requiredCapacity", requiredCapacity);
  const required = requiredCapacity * (1 + marginFraction);
  const suitable = catalog.filter((item) => item[capacityKey] >= required);
  suitable.sort((a, b) => a[capacityKey] - b[capacityKey]);
  return suitable.length > 0 ? suitable[0] : null;
}
export function selectFan(catalog, requiredFlowM3s, requiredPressurePa) {
  assertArray("catalog", catalog, 1);
  const suitable = catalog.filter((fan) => fan.maxFlowM3s >= requiredFlowM3s && fan.maxPressurePa >= requiredPressurePa);
  const scored = suitable.map((fan) => {
    const flowRatio = requiredFlowM3s / fan.maxFlowM3s;
    const pressureRatio = requiredPressurePa / fan.maxPressurePa;
    const efficiency = fan.peakEfficiency * (1 - 0.7 * (flowRatio - 0.75) ** 2);
    const powerW = requiredFlowM3s * requiredPressurePa / Math.max(0.05, efficiency);
    return Object.freeze({ fan, flowRatio, pressureRatio, efficiency, powerW });
  });
  scored.sort((a, b) => a.powerW - b.powerW);
  return scored.length > 0 ? scored[0] : null;
}
export function selectPump(catalog, requiredFlowM3s, requiredHeadM) {
  assertArray("catalog", catalog, 1);
  const suitable = catalog.filter((pump) => pump.maxFlowM3s >= requiredFlowM3s && pump.maxHeadM >= requiredHeadM);
  const scored = suitable.map((pump) => {
    const flowRatio = requiredFlowM3s / pump.bestEfficiencyFlowM3s;
    const efficiency = pump.peakEfficiency * (1 - 0.6 * (flowRatio - 1) ** 2);
    const powerW = 998 * 9.80665 * requiredFlowM3s * requiredHeadM / Math.max(0.05, efficiency);
    return Object.freeze({ pump, flowRatio, efficiency, powerW });
  });
  scored.sort((a, b) => a.powerW - b.powerW);
  return scored.length > 0 ? scored[0] : null;
}
export function selectChiller(catalog, requiredCoolingKw, outdoorTempC = 35) {
  assertArray("catalog", catalog, 1);
  const suitable = catalog.filter((c) => c.capacityKw >= requiredCoolingKw);
  const scored = suitable.map((chiller) => {
    const derate = Math.max(0.7, 1 - 0.012 * Math.max(0, outdoorTempC - chiller.ratedAmbientC));
    const availableKw = chiller.capacityKw * derate;
    const loadFraction = requiredCoolingKw / availableKw;
    const cop = chiller.cop * (1 + 0.4 * (1 - loadFraction));
    return Object.freeze({ chiller, availableKw, loadFraction, cop, powerKw: requiredCoolingKw / cop, feasible: availableKw >= requiredCoolingKw });
  }).filter((entry) => entry.feasible);
  scored.sort((a, b) => a.powerKw - b.powerKw);
  return scored.length > 0 ? scored[0] : null;
}
export function selectBoiler(catalog, requiredHeatingKw, returnTempC = 50) {
  assertArray("catalog", catalog, 1);
  const suitable = catalog.filter((b) => b.capacityKw >= requiredHeatingKw);
  const scored = suitable.map((boiler) => {
    const condensingBonus = boiler.condensing && returnTempC < 55 ? 0.04 : 0;
    const efficiency = boiler.efficiency + condensingBonus;
    return Object.freeze({ boiler, efficiency, fuelKw: requiredHeatingKw / efficiency, loadFraction: requiredHeatingKw / boiler.capacityKw });
  });
  scored.sort((a, b) => a.fuelKw - b.fuelKw);
  return scored.length > 0 ? scored[0] : null;
}
export function filterCatalog(catalog, criteria) {
  assertArray("catalog", catalog);
  return catalog.filter((item) => {
    for (const [key, value] of Object.entries(criteria)) {
      if (typeof value === "function") {
        if (!value(item[key], item)) return false;
      } else if (item[key] !== value) return false;
    }
    return true;
  });
}
export function sortCatalog(catalog, key, ascending = true) {
  assertArray("catalog", catalog);
  return [...catalog].sort((a, b) => ascending ? a[key] - b[key] : b[key] - a[key]);
}
export function catalogStats(catalog, key) {
  assertArray("catalog", catalog, 1);
  const values = catalog.map((item) => assertFinite(key, item[key]));
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / values.length;
  return Object.freeze({ count: values.length, min: Math.min(...values), max: Math.max(...values), mean, stdDev: Math.sqrt(variance) });
}
export function findMaterial(materials, name) {
  assertArray("materials", materials, 1);
  const found = materials.find((m) => m.name.toLowerCase() === name.toLowerCase());
  if (!found) throw new RangeError("material not found: " + name);
  return found;
}
export function findClimateCity(cities, name) {
  assertArray("cities", cities, 1);
  const found = cities.find((c) => c.name.toLowerCase() === name.toLowerCase());
  if (!found) throw new RangeError("city not found: " + name);
  return found;
}
export function nearestClimateCity(cities, latitudeDeg, longitudeDeg) {
  assertArray("cities", cities, 1);
  assertFinite("latitudeDeg", latitudeDeg);
  assertFinite("longitudeDeg", longitudeDeg);
  let best = null;
  let bestDistance = Infinity;
  for (const city of cities) {
    const dLat = city.latitudeDeg - latitudeDeg;
    const dLon = (city.longitudeDeg - longitudeDeg) * Math.cos(latitudeDeg * Math.PI / 180);
    const distance = Math.sqrt(dLat * dLat + dLon * dLon);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = city;
    }
  }
  return Object.freeze({ city: best, distanceDeg: bestDistance });
}
export function equipmentLifeCycleRank(candidates, annualHours, energyPricePerKwh, years = 15, discountRate = 0.04) {
  assertArray("candidates", candidates, 1);
  assertNonNegative("annualHours", annualHours);
  const ranked = candidates.map((candidate) => {
    const annualEnergyKwh = candidate.powerKw * annualHours;
    const annualCost = annualEnergyKwh * energyPricePerKwh + (candidate.maintenanceCostPerYear ?? 0);
    let presentValue = candidate.purchaseCost;
    for (let year = 1; year <= years; year++) presentValue += annualCost / (1 + discountRate) ** year;
    return Object.freeze({ name: candidate.name, annualEnergyKwh, annualCost, lifeCycleCost: presentValue });
  });
  ranked.sort((a, b) => a.lifeCycleCost - b.lifeCycleCost);
  return ranked;
}
