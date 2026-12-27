import { requireFinite, requireNonNegative, requirePositive, requireRange, requireArray, requireObject, quadraticRegression, clamp, GAMMA_WATER } from "./core.mjs";
export const PROCTOR_STANDARD = { name: "Standard Proctor", hammerMassKg: 2.5, dropHeightM: 0.305, layers: 3, blowsPerLayer: 25, moldVolumeM3: 0.000944, energyKJPerM3: 600 };
export const PROCTOR_MODIFIED = { name: "Modified Proctor", hammerMassKg: 4.54, dropHeightM: 0.457, layers: 5, blowsPerLayer: 25, moldVolumeM3: 0.000944, energyKJPerM3: 2700 };
export function compactionEnergy(input) {
  requireObject(input, "input");
  const hammerMass = requirePositive(input.hammerMassKg, "hammerMassKg");
  const dropHeight = requirePositive(input.dropHeightM, "dropHeightM");
  const layers = requirePositive(input.layers, "layers");
  const blows = requirePositive(input.blowsPerLayer, "blowsPerLayer");
  const volume = requirePositive(input.moldVolumeM3, "moldVolumeM3");
  const energyJoules = hammerMass * 9.80665 * dropHeight * layers * blows;
  return { energyJoules, energyKJPerM3: energyJoules / volume / 1000 };
}
export function dryDensityFromMoist(input) {
  requireObject(input, "input");
  const moist = requirePositive(input.moistUnitWeight ?? input.moistDensity, "moistUnitWeight");
  const w = requireNonNegative(input.waterContent, "waterContent");
  return moist / (1 + w);
}
export function zeroAirVoidsUnitWeight(input) {
  requireObject(input, "input");
  const w = requireNonNegative(input.waterContent, "waterContent");
  const gs = requirePositive(input.specificGravity, "specificGravity");
  const gammaWater = input.gammaWater ?? GAMMA_WATER;
  requirePositive(gammaWater, "gammaWater");
  return gs * gammaWater / (1 + w * gs);
}
export function saturationLineUnitWeight(input) {
  requireObject(input, "input");
  const w = requireNonNegative(input.waterContent, "waterContent");
  const gs = requirePositive(input.specificGravity, "specificGravity");
  const saturation = requireRange(input.saturation, "saturation", 0.01, 1);
  const gammaWater = input.gammaWater ?? GAMMA_WATER;
  return gs * gammaWater / (1 + w * gs / saturation);
}
export function degreeOfSaturationAtCompaction(input) {
  requireObject(input, "input");
  const dry = requirePositive(input.dryUnitWeight, "dryUnitWeight");
  const w = requireNonNegative(input.waterContent, "waterContent");
  const gs = requirePositive(input.specificGravity, "specificGravity");
  const gammaWater = input.gammaWater ?? GAMMA_WATER;
  const e = gs * gammaWater / dry - 1;
  requirePositive(e, "void ratio");
  return { saturation: w * gs / e, voidRatio: e };
}
export function fitProctorCurve(points) {
  requireArray(points, "points", 3);
  const normalized = points.map((point) => {
    const w = requireNonNegative(point.waterContent, "waterContent");
    let dry = point.dryUnitWeight ?? point.dryDensity;
    if (dry === undefined && point.moistUnitWeight !== undefined) {
      dry = dryDensityFromMoist(point);
    }
    requirePositive(dry, "dryUnitWeight");
    return { x: w, y: dry, waterContent: w, dryUnitWeight: dry };
  });
  const fit = quadraticRegression(normalized);
  if (fit.a >= 0) {
    throw new RangeError("Proctor curve must be concave down");
  }
  const optimumWaterContent = -fit.b / (2 * fit.a);
  const maxDryUnitWeight = fit.a * optimumWaterContent ** 2 + fit.b * optimumWaterContent + fit.c;
  const minW = Math.min(...normalized.map((p) => p.waterContent));
  const maxW = Math.max(...normalized.map((p) => p.waterContent));
  return {
    optimumWaterContent,
    maxDryUnitWeight,
    coefficients: fit,
    points: normalized,
    optimumWithinRange: optimumWaterContent >= minW && optimumWaterContent <= maxW,
    predictedAt: (w) => fit.a * w * w + fit.b * w + fit.c,
  };
}
export function proctorCurvePoints(input) {
  requireObject(input, "input");
  const fit = input.fit ?? fitProctorCurve(input.points);
  const count = Math.max(5, Math.floor(input.count ?? 25));
  const minW = requireNonNegative(input.minWaterContent ?? Math.max(0, fit.optimumWaterContent - 0.08), "minWaterContent");
  const maxW = requirePositive(input.maxWaterContent ?? fit.optimumWaterContent + 0.08, "maxWaterContent");
  const rows = [];
  for (let i = 0; i < count; i++) {
    const w = minW + (maxW - minW) * i / (count - 1);
    rows.push({ waterContent: w, dryUnitWeight: fit.predictedAt(w) });
  }
  return rows;
}
export function relativeCompaction(input) {
  requireObject(input, "input");
  const fieldDry = requirePositive(input.fieldDryUnitWeight, "fieldDryUnitWeight");
  const maxDry = requirePositive(input.maxDryUnitWeight, "maxDryUnitWeight");
  const ratio = fieldDry / maxDry;
  return { ratio, percent: ratio * 100, passes95: ratio >= 0.95, passes90: ratio >= 0.9 };
}
export function fieldDensitySandCone(input) {
  requireObject(input, "input");
  const sandMassUsed = requirePositive(input.sandMassUsed, "sandMassUsed");
  const sandDensity = requirePositive(input.sandDensity, "sandDensity");
  const wetSoilMass = requirePositive(input.wetSoilMass, "wetSoilMass");
  const waterContent = requireNonNegative(input.waterContent, "waterContent");
  const holeVolume = sandMassUsed / sandDensity;
  const moistDensity = wetSoilMass / holeVolume;
  const dryDensity = moistDensity / (1 + waterContent);
  return { holeVolume, moistDensity, dryDensity };
}
export function fieldDensityDriveCylinder(input) {
  requireObject(input, "input");
  const wetMass = requirePositive(input.wetSoilMass, "wetSoilMass");
  const volume = requirePositive(input.cylinderVolume, "cylinderVolume");
  const waterContent = requireNonNegative(input.waterContent, "waterContent");
  const moistDensity = wetMass / volume;
  return { moistDensity, dryDensity: moistDensity / (1 + waterContent) };
}
export function oversizeCorrection(input) {
  requireObject(input, "input");
  const maxDryFine = requirePositive(input.maxDryUnitWeightFine, "maxDryUnitWeightFine");
  const optimumFine = requireNonNegative(input.optimumWaterContentFine, "optimumWaterContentFine");
  const oversizeFraction = requireRange(input.oversizeFraction, "oversizeFraction", 0, 0.7);
  const oversizeGs = requirePositive(input.oversizeSpecificGravity ?? 2.65, "oversizeSpecificGravity");
  const absorption = requireNonNegative(input.oversizeAbsorption ?? 0.01, "oversizeAbsorption");
  const gammaWater = input.gammaWater ?? GAMMA_WATER;
  const oversizeUnitWeight = oversizeGs * gammaWater;
  const correctedMaxDry = 1 / ((1 - oversizeFraction) / maxDryFine + oversizeFraction / oversizeUnitWeight);
  const correctedOptimum = (1 - oversizeFraction) * optimumFine + oversizeFraction * absorption;
  return { correctedMaxDryUnitWeight: correctedMaxDry, correctedOptimumWaterContent: correctedOptimum };
}
export function compactionAcceptance(input) {
  requireObject(input, "input");
  const rc = relativeCompaction(input);
  const required = requireRange(input.requiredRelativeCompaction ?? 0.95, "requiredRelativeCompaction", 0.5, 1.05);
  const fieldW = requireNonNegative(input.fieldWaterContent, "fieldWaterContent");
  const optimumW = requireNonNegative(input.optimumWaterContent, "optimumWaterContent");
  const tolerance = requireNonNegative(input.waterContentTolerance ?? 0.02, "waterContentTolerance");
  const moistureDeviation = fieldW - optimumW;
  const moistureOk = Math.abs(moistureDeviation) <= tolerance;
  return {
    relativeCompaction: rc.ratio,
    percent: rc.percent,
    densityPasses: rc.ratio >= required,
    moistureDeviation,
    moistureOk,
    passes: rc.ratio >= required && moistureOk,
    sideOfOptimum: moistureDeviation < -0.001 ? "dry of optimum" : moistureDeviation > 0.001 ? "wet of optimum" : "at optimum",
  };
}
export function estimateOptimumWaterContent(input) {
  requireObject(input, "input");
  const liquidLimit = requireNonNegative(input.liquidLimit ?? 30, "liquidLimit");
  const plasticLimit = requireNonNegative(input.plasticLimit ?? liquidLimit * 0.6, "plasticLimit");
  const fines = requireRange(input.percentFines ?? 50, "percentFines", 0, 100);
  const estimatePercent = clamp(0.55 * plasticLimit + 0.08 * fines, 4, 35);
  return { optimumWaterContent: estimatePercent / 100, optimumPercent: estimatePercent };
}
export function estimateMaxDryUnitWeight(input) {
  requireObject(input, "input");
  const optimum = requireNonNegative(input.optimumWaterContent, "optimumWaterContent");
  const gs = requirePositive(input.specificGravity ?? 2.7, "specificGravity");
  const saturation = requireRange(input.saturationAtOptimum ?? 0.85, "saturationAtOptimum", 0.5, 1);
  return saturationLineUnitWeight({ waterContent: optimum, specificGravity: gs, saturation });
}
export function relativeDensityCompaction(input) {
  requireObject(input, "input");
  const dry = requirePositive(input.dryUnitWeight, "dryUnitWeight");
  const minDry = requirePositive(input.minDryUnitWeight, "minDryUnitWeight");
  const maxDry = requirePositive(input.maxDryUnitWeight, "maxDryUnitWeight");
  if (maxDry <= minDry) {
    throw new RangeError("maxDryUnitWeight must exceed min");
  }
  const dr = (1 / minDry - 1 / dry) / (1 / minDry - 1 / maxDry);
  return { relativeDensity: dr, percent: dr * 100 };
}
export function airVoidsContent(input) {
  requireObject(input, "input");
  const dry = requirePositive(input.dryUnitWeight, "dryUnitWeight");
  const w = requireNonNegative(input.waterContent, "waterContent");
  const gs = requirePositive(input.specificGravity, "specificGravity");
  const gammaWater = input.gammaWater ?? GAMMA_WATER;
  const e = gs * gammaWater / dry - 1;
  const saturation = w * gs / e;
  const porosity = e / (1 + e);
  const airVoids = porosity * (1 - clamp(saturation, 0, 1));
  return { voidRatio: e, porosity, saturation, airVoidsPercent: airVoids * 100 };
}
export function compactionLayerVolume(input) {
  requireObject(input, "input");
  const area = requirePositive(input.area, "area");
  const looseThickness = requirePositive(input.looseThickness, "looseThickness");
  const shrinkFactor = requireRange(input.shrinkFactor ?? 0.85, "shrinkFactor", 0.5, 1.2);
  const compactedThickness = looseThickness * shrinkFactor;
  return { looseVolume: area * looseThickness, compactedVolume: area * compactedThickness, compactedThickness };
}
export function waterToAddForCompaction(input) {
  requireObject(input, "input");
  const dryMass = requirePositive(input.drySoilMass, "drySoilMass");
  const currentW = requireNonNegative(input.currentWaterContent, "currentWaterContent");
  const targetW = requireNonNegative(input.targetWaterContent, "targetWaterContent");
  const waterMass = dryMass * (targetW - currentW);
  return { waterMassToAdd: waterMass, needsDrying: waterMass < 0, waterVolumeLitres: waterMass };
}
