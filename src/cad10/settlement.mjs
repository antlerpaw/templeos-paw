import { requireFinite, requireNonNegative, requirePositive, requireRange, requireArray, requireObject, clamp, interpolateTable } from "./core.mjs";
import { primaryConsolidationSettlement, settlementWithPreconsolidation, secondaryCompressionSettlement } from "./consolidation.mjs";
import { rectangularLoadStress } from "./stress.mjs";
export const ELASTIC_INFLUENCE = [
  { ratio: 1, flexibleCenter: 1.12, flexibleCorner: 0.56, rigid: 0.82 },
  { ratio: 1.5, flexibleCenter: 1.36, flexibleCorner: 0.68, rigid: 1.06 },
  { ratio: 2, flexibleCenter: 1.53, flexibleCorner: 0.76, rigid: 1.2 },
  { ratio: 3, flexibleCenter: 1.78, flexibleCorner: 0.89, rigid: 1.42 },
  { ratio: 5, flexibleCenter: 2.1, flexibleCorner: 1.05, rigid: 1.7 },
  { ratio: 10, flexibleCenter: 2.54, flexibleCorner: 1.27, rigid: 2.1 },
  { ratio: 100, flexibleCenter: 4.0, flexibleCorner: 2.0, rigid: 3.4 },
];
export function elasticInfluenceFactor(input) {
  requireObject(input, "input");
  const length = requirePositive(input.length, "length");
  const width = requirePositive(input.width, "width");
  const ratio = Math.max(length, width) / Math.min(length, width);
  const kind = input.kind ?? "flexibleCenter";
  if (!["flexibleCenter", "flexibleCorner", "rigid"].includes(kind)) {
    throw new RangeError("kind must be flexibleCenter, flexibleCorner or rigid");
  }
  return interpolateTable(ELASTIC_INFLUENCE, ratio, "ratio", kind);
}
export function immediateElasticSettlement(input) {
  requireObject(input, "input");
  const q = requireFinite(input.pressure, "pressure");
  const width = requirePositive(input.width, "width");
  const length = requirePositive(input.length ?? width, "length");
  const modulus = requirePositive(input.elasticModulus, "elasticModulus");
  const nu = requireRange(input.poissonRatio ?? 0.3, "poissonRatio", 0, 0.5);
  const influence = input.influenceFactor ?? elasticInfluenceFactor({ length, width, kind: input.kind });
  requirePositive(influence, "influenceFactor");
  const settlement = q * width * (1 - nu * nu) / modulus * influence;
  return { settlement, influenceFactor: influence };
}
export function janbuSettlement(input) {
  requireObject(input, "input");
  const q = requireFinite(input.pressure, "pressure");
  const width = requirePositive(input.width, "width");
  const length = requirePositive(input.length ?? width, "length");
  const modulus = requirePositive(input.elasticModulus, "elasticModulus");
  const layerThickness = requirePositive(input.layerThickness, "layerThickness");
  const mu0 = janbuMu0(input.depth ?? 0, width);
  const mu1 = janbuMu1(layerThickness, width, length);
  const settlement = mu0 * mu1 * q * width / modulus;
  return { settlement, mu0, mu1 };
}
export function janbuMu0(depth, width) {
  requireNonNegative(depth, "depth");
  requirePositive(width, "width");
  const ratio = depth / width;
  return clamp(1 - 0.25 * Math.min(ratio, 2), 0.5, 1);
}
export function janbuMu1(thickness, width, length) {
  requirePositive(thickness, "thickness");
  requirePositive(width, "width");
  requirePositive(length, "length");
  const hRatio = thickness / width;
  const lRatio = length / width;
  const base = Math.log(1 + hRatio) / Math.log(2);
  const shape = 0.8 + 0.2 * Math.min(lRatio, 5) / 5;
  return clamp(base * shape, 0.1, 2.5);
}
export function schmertmannSettlement(input) {
  requireObject(input, "input");
  const qNet = requireFinite(input.netPressure, "netPressure");
  const width = requirePositive(input.width, "width");
  const length = requirePositive(input.length ?? width, "length");
  const layers = requireArray(input.layers, "layers", 1);
  const timeYears = requirePositive(input.timeYears ?? 1, "timeYears");
  const sigmaV0 = requirePositive(input.effectiveStressAtBase ?? 50, "effectiveStressAtBase");
  const c1 = Math.max(0.5, 1 - 0.5 * sigmaV0 / Math.max(qNet, 1e-9));
  const c2 = 1 + 0.2 * Math.log10(10 * timeYears);
  const shape = length / width >= 10 ? "strip" : "square";
  const peakDepth = shape === "strip" ? width : width / 2;
  const influenceDepth = shape === "strip" ? 4 * width : 2 * width;
  const peakIz = 0.5 + 0.1 * Math.sqrt(Math.max(qNet, 0) / sigmaV0);
  let sum = 0;
  const details = [];
  for (const layer of layers) {
    const thickness = requirePositive(layer.thickness, "layer.thickness");
    const modulus = requirePositive(layer.modulus ?? 2.5 * (layer.qc ?? 0), "layer.modulus");
    const midDepth = requireNonNegative(layer.midDepth, "layer.midDepth");
    let iz;
    if (midDepth <= peakDepth) {
      iz = 0.1 + (peakIz - 0.1) * midDepth / peakDepth;
    } else if (midDepth >= influenceDepth) {
      iz = 0;
    } else {
      iz = peakIz * (influenceDepth - midDepth) / (influenceDepth - peakDepth);
    }
    const contribution = iz * thickness / modulus;
    sum += contribution;
    details.push({ midDepth, thickness, modulus, iz, contribution });
  }
  const settlement = c1 * c2 * qNet * sum;
  return { settlement, c1, c2, peakIz, peakDepth, influenceDepth, details };
}
export function immediateClaySettlement(input) {
  requireObject(input, "input");
  const q = requireFinite(input.pressure, "pressure");
  const width = requirePositive(input.width, "width");
  const cu = requirePositive(input.cu, "cu");
  const modulusRatio = requirePositive(input.modulusRatio ?? 500, "modulusRatio");
  const eu = modulusRatio * cu;
  return immediateElasticSettlement({ pressure: q, width, length: input.length, elasticModulus: eu, poissonRatio: 0.5, kind: input.kind });
}
export function totalSettlement(input) {
  requireObject(input, "input");
  const immediate = requireFinite(input.immediateSettlement ?? 0, "immediateSettlement");
  const primary = requireFinite(input.primarySettlement ?? 0, "primarySettlement");
  const secondary = requireFinite(input.secondarySettlement ?? 0, "secondarySettlement");
  const total = immediate + primary + secondary;
  return { immediate, primary, secondary, total };
}
export function foundationSettlementAnalysis(input) {
  requireObject(input, "input");
  const immediate = immediateElasticSettlement({
    pressure: input.netPressure,
    width: input.width,
    length: input.length,
    elasticModulus: input.elasticModulus,
    poissonRatio: input.poissonRatio,
    kind: input.kind,
  }).settlement;
  let primary = 0;
  const layerDetails = [];
  for (const layer of input.clayLayers ?? []) {
    let result;
    if (layer.preconsolidationStress !== undefined) {
      result = settlementWithPreconsolidation(layer);
    } else {
      result = primaryConsolidationSettlement(layer);
    }
    primary += result.settlement;
    layerDetails.push(result);
  }
  let secondary = 0;
  if (input.secondary) {
    secondary = secondaryCompressionSettlement(input.secondary).settlement;
  }
  const total = immediate + primary + secondary;
  return { immediateSettlement: immediate, primarySettlement: primary, secondarySettlement: secondary, totalSettlement: total, layerDetails };
}
export function differentialSettlement(settlements) {
  requireArray(settlements, "settlements", 2);
  let min = Infinity;
  let max = -Infinity;
  for (const value of settlements) {
    requireFinite(value, "settlement");
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  return { min, max, differential: max - min, ratioToMax: max === 0 ? 0 : (max - min) / Math.abs(max) };
}
export function angularDistortion(input) {
  requireObject(input, "input");
  const differential = Math.abs(requireFinite(input.differentialSettlement, "differentialSettlement"));
  const distance = requirePositive(input.distance, "distance");
  const ratio = differential / distance;
  let damage;
  if (ratio < 1 / 500) {
    damage = "negligible";
  } else if (ratio < 1 / 300) {
    damage = "slight";
  } else if (ratio < 1 / 150) {
    damage = "moderate";
  } else {
    damage = "severe";
  }
  return { ratio, reciprocal: ratio === 0 ? Infinity : 1 / ratio, damage };
}
export function settlementFromPlateLoad(input) {
  requireObject(input, "input");
  const plateSettlement = requireNonNegative(input.plateSettlement, "plateSettlement");
  const plateWidth = requirePositive(input.plateWidth ?? 0.3, "plateWidth");
  const footingWidth = requirePositive(input.footingWidth, "footingWidth");
  const soilType = input.soilType ?? "sand";
  let settlement;
  if (soilType === "clay") {
    settlement = plateSettlement * footingWidth / plateWidth;
  } else {
    const factor = 2 * footingWidth / (footingWidth + plateWidth);
    settlement = plateSettlement * factor * factor;
  }
  return { settlement, scaleFactor: plateSettlement === 0 ? 0 : settlement / plateSettlement };
}
export function burlandBurbidgeSettlement(input) {
  requireObject(input, "input");
  const n = requirePositive(input.averageN, "averageN");
  const width = requirePositive(input.width, "width");
  const q = requireFinite(input.effectivePressure, "effectivePressure");
  const sigmaV = requireNonNegative(input.effectiveOverburden ?? 0, "effectiveOverburden");
  const fs = width > 1 ? (1.25 * width / (width + 0.25)) ** 2 : 1;
  const fl = 1;
  const ft = 1 + 0.3 + 0.2 * Math.log10(Math.max(input.timeYears ?? 3, 3) / 3);
  const ic = 1.71 / n ** 1.4;
  const settlementMm = fs * fl * ft * ic * Math.max(q - 2 / 3 * sigmaV, 0);
  return { settlement: settlementMm / 1000, settlementMm, ic, fs, ft };
}
export function consolidationSettlementUnderFooting(input) {
  requireObject(input, "input");
  const layers = requireArray(input.layers, "layers", 1);
  let total = 0;
  const details = [];
  for (const layer of layers) {
    const midDepth = requirePositive(layer.midDepthBelowBase, "midDepthBelowBase");
    const stress = rectangularLoadStress({
      pressure: input.netPressure,
      length: input.length ?? input.width,
      width: input.width,
      depth: midDepth,
      position: "center",
    });
    const layerInput = { ...layer, deltaSigma: stress.deltaSigmaZ };
    let result;
    if (layer.preconsolidationStress !== undefined) {
      result = settlementWithPreconsolidation(layerInput);
    } else {
      result = primaryConsolidationSettlement(layerInput);
    }
    total += result.settlement;
    details.push({ deltaSigma: stress.deltaSigmaZ, influence: stress.influence, ...result });
  }
  return { totalSettlement: total, details };
}
export function heaveFromExcavation(input) {
  requireObject(input, "input");
  const thickness = requirePositive(input.thickness, "thickness");
  const e0 = requireNonNegative(input.e0, "e0");
  const cr = requireNonNegative(input.cr, "cr");
  const sigma0 = requirePositive(input.sigma0, "sigma0");
  const unloading = requirePositive(input.unloadingStress, "unloadingStress");
  const sigmaF = sigma0 - unloading;
  if (sigmaF <= 0) {
    throw new RangeError("unloading exceeds initial stress");
  }
  const heave = cr / (1 + e0) * thickness * Math.log10(sigma0 / sigmaF);
  return { heave, finalStress: sigmaF };
}
export function swellPressureCheck(input) {
  requireObject(input, "input");
  const swell = requireNonNegative(input.swellPressure, "swellPressure");
  const applied = requireNonNegative(input.appliedPressure, "appliedPressure");
  return { netSwellPressure: Math.max(0, swell - applied), factorAgainstHeave: swell === 0 ? Infinity : applied / swell, heaveExpected: applied < swell };
}
export function settlementLimitCheck(input) {
  requireObject(input, "input");
  const settlement = requireNonNegative(input.settlement, "settlement");
  const limit = requirePositive(input.limit, "limit");
  return { settlement, limit, utilization: settlement / limit, passes: settlement <= limit, margin: limit - settlement };
}
export function creepSettlement(input) {
  requireObject(input, "input");
  const thickness = requirePositive(input.thickness, "thickness");
  const creepCoefficient = requireNonNegative(input.creepCoefficient, "creepCoefficient");
  const t1 = requirePositive(input.t1, "t1");
  const t2 = requirePositive(input.t2, "t2");
  if (t2 <= t1) {
    throw new RangeError("t2 must exceed t1");
  }
  return creepCoefficient * thickness * Math.log10(t2 / t1);
}
export function cyclicSettlement(input) {
  requireObject(input, "input");
  const initial = requireNonNegative(input.initialSettlement, "initialSettlement");
  const cycles = requirePositive(input.cycles, "cycles");
  const coefficient = requireNonNegative(input.coefficient ?? 0.1, "coefficient");
  return initial * (1 + coefficient * Math.log10(cycles));
}
