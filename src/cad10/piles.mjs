import { requireFinite, requireNonNegative, requirePositive, requireRange, requireArray, requireObject, sinDeg, cosDeg, tanDeg, clamp } from "./core.mjs";
import { prandtlNq } from "./bearing.mjs";
export function pileGeometry(input) {
  requireObject(input, "input");
  const diameter = requirePositive(input.diameter, "diameter");
  const length = requirePositive(input.length, "length");
  const shape = input.shape ?? "circular";
  let perimeter;
  let baseArea;
  if (shape === "circular") {
    perimeter = Math.PI * diameter;
    baseArea = Math.PI * diameter * diameter / 4;
  } else if (shape === "square") {
    perimeter = 4 * diameter;
    baseArea = diameter * diameter;
  } else {
    throw new RangeError("shape must be circular or square");
  }
  return { diameter, length, shape, perimeter, baseArea, shaftArea: perimeter * length, volume: baseArea * length, slenderness: length / diameter };
}
export function alphaAdhesionFactor(cuKpa, sigmaVPrime = null) {
  requireNonNegative(cuKpa, "cuKpa");
  if (sigmaVPrime !== null && sigmaVPrime > 0) {
    const ratio = cuKpa / sigmaVPrime;
    if (ratio <= 1) {
      return clamp(0.5 * ratio ** -0.5, 0.3, 1);
    }
    return clamp(0.5 * ratio ** -0.25, 0.3, 1);
  }
  if (cuKpa <= 25) {
    return 1;
  }
  if (cuKpa <= 50) {
    return 0.9;
  }
  if (cuKpa <= 75) {
    return 0.75;
  }
  if (cuKpa <= 100) {
    return 0.6;
  }
  if (cuKpa <= 150) {
    return 0.5;
  }
  return 0.4;
}
export function lambdaMethodShaft(input) {
  requireObject(input, "input");
  const sigmaV = requireNonNegative(input.averageEffectiveStress, "averageEffectiveStress");
  const cu = requireNonNegative(input.averageCu, "averageCu");
  const length = requirePositive(input.length, "length");
  const lambdaTable = [
    { x: 0, y: 0.5 },
    { x: 5, y: 0.35 },
    { x: 10, y: 0.25 },
    { x: 15, y: 0.2 },
    { x: 20, y: 0.16 },
    { x: 30, y: 0.12 },
    { x: 50, y: 0.08 },
  ];
  let lambda = lambdaTable[lambdaTable.length - 1].y;
  for (let i = 1; i < lambdaTable.length; i++) {
    if (length <= lambdaTable[i].x) {
      const t = (length - lambdaTable[i - 1].x) / (lambdaTable[i].x - lambdaTable[i - 1].x);
      lambda = lambdaTable[i - 1].y + t * (lambdaTable[i].y - lambdaTable[i - 1].y);
      break;
    }
  }
  return { unitShaftResistance: lambda * (sigmaV + 2 * cu), lambda };
}
export function betaShaftResistance(input) {
  requireObject(input, "input");
  const phi = requireRange(input.phiDeg, "phiDeg", 0, 55);
  const sigmaV = requireNonNegative(input.effectiveStress, "effectiveStress");
  const ocr = requirePositive(input.ocr ?? 1, "ocr");
  const k0 = (1 - sinDeg(phi)) * ocr ** sinDeg(phi);
  const delta = input.interfacePhiDeg ?? 0.75 * phi;
  requireRange(delta, "interfacePhiDeg", 0, 55);
  const beta = k0 * tanDeg(delta);
  return { unitShaftResistance: beta * sigmaV, beta, k0, deltaDeg: delta };
}
export function pileCapacityAlphaBeta(input) {
  requireObject(input, "input");
  const geometry = pileGeometry(input);
  const layers = requireArray(input.layers, "layers", 1);
  let shaftCapacity = 0;
  let depth = 0;
  let verticalStress = requireNonNegative(input.surchargeStress ?? 0, "surchargeStress");
  const details = [];
  for (const layer of layers) {
    const thickness = requirePositive(layer.thickness, "layer.thickness");
    const gamma = requirePositive(layer.unitWeight, "layer.unitWeight");
    const midStress = verticalStress + gamma * thickness / 2;
    const pore = requireNonNegative(layer.porePressureMid ?? 0, "porePressureMid");
    const effectiveMid = Math.max(0, midStress - pore);
    let unitShaft;
    let method;
    if (layer.cu !== undefined) {
      const alpha = layer.alpha ?? alphaAdhesionFactor(layer.cu, effectiveMid);
      unitShaft = alpha * layer.cu;
      method = "alpha";
      details.push({ depthTop: depth, thickness, method, alpha, unitShaftResistance: unitShaft });
    } else {
      const betaResult = betaShaftResistance({ phiDeg: layer.phiDeg ?? 30, effectiveStress: effectiveMid, ocr: layer.ocr, interfacePhiDeg: layer.interfacePhiDeg });
      unitShaft = betaResult.unitShaftResistance;
      method = "beta";
      details.push({ depthTop: depth, thickness, method, beta: betaResult.beta, unitShaftResistance: unitShaft });
    }
    const capped = Math.min(unitShaft, layer.maxUnitShaft ?? Infinity);
    shaftCapacity += capped * geometry.perimeter * thickness;
    depth += thickness;
    verticalStress += gamma * thickness;
  }
  const baseLayer = layers[layers.length - 1];
  let unitBase;
  if (baseLayer.cu !== undefined && baseLayer.phiDeg === undefined) {
    unitBase = 9 * baseLayer.cu;
  } else {
    const phi = requireRange(baseLayer.phiDeg ?? 30, "phiDeg", 0, 55);
    const nq = prandtlNq(phi);
    const effectiveBase = Math.max(0, verticalStress - requireNonNegative(input.porePressureBase ?? 0, "porePressureBase"));
    unitBase = effectiveBase * nq;
    if (baseLayer.cu !== undefined) {
      unitBase += baseLayer.cu * 9;
    }
  }
  const baseCapacity = unitBase * geometry.baseArea;
  const ultimate = shaftCapacity + baseCapacity;
  const factor = requirePositive(input.factorOfSafety ?? 2.5, "factorOfSafety");
  const pileWeight = requireNonNegative(input.pileWeight ?? 0, "pileWeight");
  return {
    geometry,
    shaftCapacity,
    baseCapacity,
    unitBaseResistance: unitBase,
    ultimateCapacity: ultimate,
    allowableCapacity: ultimate / factor,
    netAllowable: ultimate / factor - pileWeight,
    details,
  };
}
export function pileCapacityMeyerhofSPT(input) {
  requireObject(input, "input");
  const geometry = pileGeometry(input);
  const nShaft = requireNonNegative(input.averageNShaft, "averageNShaft");
  const nBase = requireNonNegative(input.nBase, "nBase");
  const pileType = input.pileType ?? "driven";
  const shaftCoefficient = pileType === "driven" ? 2 : 1;
  const unitShaft = Math.min(shaftCoefficient * nShaft, 100);
  const lengthRatio = Math.min(geometry.length / geometry.diameter, 50);
  const unitBase = Math.min(40 * nBase * lengthRatio / 10, 400 * nBase);
  const shaftCapacity = unitShaft * geometry.shaftArea;
  const baseCapacity = unitBase * geometry.baseArea;
  const ultimate = shaftCapacity + baseCapacity;
  return { unitShaftResistance: unitShaft, unitBaseResistance: unitBase, shaftCapacity, baseCapacity, ultimateCapacity: ultimate, allowableCapacity: ultimate / (input.factorOfSafety ?? 3) };
}
export function pileCapacityCPT(input) {
  requireObject(input, "input");
  const geometry = pileGeometry(input);
  const qcShaft = requireNonNegative(input.averageQcShaft, "averageQcShaft");
  const qcBase = requireNonNegative(input.qcBase, "qcBase");
  const alphaS = requireRange(input.alphaS ?? 0.01, "alphaS", 0, 0.1);
  const alphaP = requireRange(input.alphaP ?? 0.5, "alphaP", 0, 1);
  const unitShaft = alphaS * qcShaft;
  const unitBase = alphaP * qcBase;
  const shaftCapacity = unitShaft * geometry.shaftArea;
  const baseCapacity = unitBase * geometry.baseArea;
  return { unitShaftResistance: unitShaft, unitBaseResistance: unitBase, shaftCapacity, baseCapacity, ultimateCapacity: shaftCapacity + baseCapacity };
}
export function pileGroupEfficiency(input) {
  requireObject(input, "input");
  const rows = Math.max(1, Math.floor(requirePositive(input.rows, "rows")));
  const cols = Math.max(1, Math.floor(requirePositive(input.cols, "cols")));
  const diameter = requirePositive(input.diameter, "diameter");
  const spacing = requirePositive(input.spacing, "spacing");
  const theta = Math.atan(diameter / spacing) * 180 / Math.PI;
  const efficiency = 1 - theta * ((rows - 1) * cols + (cols - 1) * rows) / (90 * rows * cols);
  return { efficiency: clamp(efficiency, 0.3, 1), thetaDeg: theta, pileCount: rows * cols };
}
export function pileGroupCapacity(input) {
  requireObject(input, "input");
  const single = requirePositive(input.singlePileUltimate, "singlePileUltimate");
  const group = pileGroupEfficiency(input);
  const ultimate = single * group.pileCount * group.efficiency;
  return { ...group, ultimateCapacity: ultimate, allowableCapacity: ultimate / (input.factorOfSafety ?? 2.5) };
}
export function pileBlockFailure(input) {
  requireObject(input, "input");
  const blockWidth = requirePositive(input.blockWidth, "blockWidth");
  const blockLength = requirePositive(input.blockLength, "blockLength");
  const length = requirePositive(input.length, "length");
  const cu = requireNonNegative(input.cu, "cu");
  const perimeter = 2 * (blockWidth + blockLength);
  const shaft = cu * perimeter * length;
  const base = 9 * cu * blockWidth * blockLength;
  return { shaftCapacity: shaft, baseCapacity: base, ultimateCapacity: shaft + base };
}
export function negativeSkinFriction(input) {
  requireObject(input, "input");
  const geometry = pileGeometry({ diameter: input.diameter, length: input.length, shape: input.shape });
  const layers = requireArray(input.layers, "layers", 1);
  let dragload = 0;
  const details = [];
  for (const layer of layers) {
    const thickness = requirePositive(layer.thickness, "thickness");
    let unitDrag;
    if (layer.cu !== undefined) {
      unitDrag = alphaAdhesionFactor(layer.cu) * layer.cu;
    } else {
      unitDrag = betaShaftResistance({ phiDeg: layer.phiDeg ?? 30, effectiveStress: layer.effectiveStressMid ?? 50 }).unitShaftResistance;
    }
    const contribution = unitDrag * geometry.perimeter * thickness;
    dragload += contribution;
    details.push({ thickness, unitDrag, contribution });
  }
  return { dragload, details };
}
export function pileUpliftCapacity(input) {
  const compression = pileCapacityAlphaBeta(input);
  const upliftFactor = requireRange(input.upliftFactor ?? 0.75, "upliftFactor", 0, 1);
  const pileWeight = requireNonNegative(input.pileWeight ?? 0, "pileWeight");
  const ultimateUplift = compression.shaftCapacity * upliftFactor + pileWeight;
  return { ultimateUplift, allowableUplift: ultimateUplift / (input.factorOfSafety ?? 3), shaftCapacity: compression.shaftCapacity };
}
export function pileSettlement(input) {
  requireObject(input, "input");
  const load = requireNonNegative(input.load, "load");
  const length = requirePositive(input.length, "length");
  const diameter = requirePositive(input.diameter, "diameter");
  const area = Math.PI * diameter * diameter / 4;
  const pileModulus = requirePositive(input.pileModulus ?? 30000000, "pileModulus");
  const shaftLoad = requireNonNegative(input.shaftLoad ?? load * 0.7, "shaftLoad");
  const baseLoad = requireNonNegative(input.baseLoad ?? load * 0.3, "baseLoad");
  const elasticShortening = (baseLoad + 0.5 * shaftLoad) * length / (area * pileModulus);
  const soilModulus = requirePositive(input.soilModulus ?? 50000, "soilModulus");
  const baseSettlement = baseLoad / (soilModulus * diameter);
  const shaftSettlement = shaftLoad / (soilModulus * length) * 0.5;
  const total = elasticShortening + baseSettlement + shaftSettlement;
  return { settlement: total, elasticShortening, baseSettlement, shaftSettlement };
}
export function pileLoadSettlementHyperbolic(input) {
  requireObject(input, "input");
  const ultimate = requirePositive(input.ultimateCapacity, "ultimateCapacity");
  const initialStiffness = requirePositive(input.initialStiffness, "initialStiffness");
  const settlements = requireArray(input.settlements, "settlements", 1);
  const a = 1 / initialStiffness;
  const b = 1 / ultimate;
  return settlements.map((settlement) => {
    requireNonNegative(settlement, "settlement");
    const load = settlement === 0 ? 0 : settlement / (a + b * settlement);
    return { settlement, load, mobilization: load / ultimate };
  });
}
export function engineeringNewsFormula(input) {
  requireObject(input, "input");
  const hammerWeight = requirePositive(input.hammerWeight, "hammerWeight");
  const dropHeight = requirePositive(input.dropHeight, "dropHeight");
  const setPerBlow = requirePositive(input.setPerBlow, "setPerBlow");
  const ultimate = hammerWeight * dropHeight / (setPerBlow + 0.0254);
  return { ultimateCapacity: ultimate, allowableCapacity: ultimate / 6 };
}
export function hileyFormula(input) {
  requireObject(input, "input");
  const hammerWeight = requirePositive(input.hammerWeight, "hammerWeight");
  const pileWeight = requirePositive(input.pileWeight, "pileWeight");
  const dropHeight = requirePositive(input.dropHeight, "dropHeight");
  const setPerBlow = requirePositive(input.setPerBlow, "setPerBlow");
  const efficiency = requireRange(input.efficiency ?? 0.8, "efficiency", 0, 1);
  const restitution = requireRange(input.restitution ?? 0.4, "restitution", 0, 1);
  const temporaryCompression = requireNonNegative(input.temporaryCompression ?? 0.01, "temporaryCompression");
  const energyFactor = (hammerWeight + restitution * restitution * pileWeight) / (hammerWeight + pileWeight);
  const ultimate = efficiency * hammerWeight * dropHeight * energyFactor / (setPerBlow + temporaryCompression / 2);
  return { ultimateCapacity: ultimate, allowableCapacity: ultimate / (input.factorOfSafety ?? 2.5), energyFactor };
}
export function bromsLateralCapacityClay(input) {
  requireObject(input, "input");
  const diameter = requirePositive(input.diameter, "diameter");
  const length = requirePositive(input.length, "length");
  const cu = requireNonNegative(input.cu, "cu");
  const eccentricity = requireNonNegative(input.eccentricity ?? 0, "eccentricity");
  const ultimateSoilPressure = 9 * cu;
  const shortPile = length / diameter < 8;
  let ultimateLoad;
  if (shortPile) {
    ultimateLoad = ultimateSoilPressure * diameter * Math.max(0, length - 1.5 * diameter) ** 2 / (2 * (eccentricity + length));
  } else {
    const yieldMoment = requirePositive(input.yieldMoment ?? 500, "yieldMoment");
    ultimateLoad = Math.sqrt(2 * yieldMoment * ultimateSoilPressure * diameter) - ultimateSoilPressure * diameter * eccentricity;
    ultimateLoad = Math.max(0, ultimateLoad);
  }
  return { ultimateLoad, allowableLoad: ultimateLoad / (input.factorOfSafety ?? 2.5), shortPile, ultimateSoilPressure };
}
export function bromsLateralCapacitySand(input) {
  requireObject(input, "input");
  const diameter = requirePositive(input.diameter, "diameter");
  const length = requirePositive(input.length, "length");
  const gamma = requirePositive(input.unitWeight, "unitWeight");
  const phi = requireRange(input.phiDeg ?? 35, "phiDeg", 0, 55);
  const kp = (1 + sinDeg(phi)) / (1 - sinDeg(phi));
  const eccentricity = requireNonNegative(input.eccentricity ?? 0, "eccentricity");
  const ultimateLoad = 0.5 * gamma * diameter * length ** 3 * kp / (eccentricity + length);
  return { ultimateLoad, allowableLoad: ultimateLoad / (input.factorOfSafety ?? 2.5), kp };
}
export function pileBucklingCheck(input) {
  requireObject(input, "input");
  const length = requirePositive(input.unsupportedLength, "unsupportedLength");
  const diameter = requirePositive(input.diameter, "diameter");
  const modulus = requirePositive(input.pileModulus ?? 30000000, "pileModulus");
  const momentOfInertia = Math.PI * diameter ** 4 / 64;
  const criticalLoad = Math.PI * Math.PI * modulus * momentOfInertia / (length * length);
  const applied = requireNonNegative(input.appliedLoad ?? 0, "appliedLoad");
  return { criticalLoad, momentOfInertia, factorOfSafety: applied === 0 ? Infinity : criticalLoad / applied };
}
export function requiredPileLength(input) {
  requireObject(input, "input");
  const target = requirePositive(input.targetAllowable, "targetAllowable");
  let low = 1;
  let high = 80;
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2;
    const layers = input.layers.map((layer) => ({ ...layer }));
    const totalThickness = layers.reduce((acc, layer) => acc + layer.thickness, 0);
    const scale = mid / totalThickness;
    for (const layer of layers) {
      layer.thickness *= scale;
    }
    const result = pileCapacityAlphaBeta({ ...input, length: mid, layers });
    if (result.allowableCapacity < target) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return { length: (low + high) / 2 };
}
