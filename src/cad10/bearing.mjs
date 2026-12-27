import { requireFinite, requireNonNegative, requirePositive, requireRange, requireObject, sinDeg, cosDeg, tanDeg, clamp, interpolateTable } from "./core.mjs";
export const TERZAGHI_FACTORS = [
  { phi: 0, nc: 5.7, nq: 1.0, ngamma: 0.0 },
  { phi: 5, nc: 7.3, nq: 1.6, ngamma: 0.5 },
  { phi: 10, nc: 9.6, nq: 2.7, ngamma: 1.2 },
  { phi: 15, nc: 12.9, nq: 4.4, ngamma: 2.5 },
  { phi: 20, nc: 17.7, nq: 7.4, ngamma: 5.0 },
  { phi: 25, nc: 25.1, nq: 12.7, ngamma: 9.7 },
  { phi: 30, nc: 37.2, nq: 22.5, ngamma: 19.7 },
  { phi: 35, nc: 57.8, nq: 41.4, ngamma: 42.4 },
  { phi: 40, nc: 95.7, nq: 81.3, ngamma: 100.4 },
  { phi: 45, nc: 172.3, nq: 173.3, ngamma: 297.5 },
  { phi: 50, nc: 347.5, nq: 415.1, ngamma: 1153.2 },
];
export function prandtlNq(phiDeg) {
  requireRange(phiDeg, "phiDeg", 0, 55);
  if (phiDeg === 0) {
    return 1;
  }
  return Math.exp(Math.PI * tanDeg(phiDeg)) * tanDeg(45 + phiDeg / 2) ** 2;
}
export function prandtlNc(phiDeg) {
  requireRange(phiDeg, "phiDeg", 0, 55);
  if (phiDeg === 0) {
    return Math.PI + 2;
  }
  return (prandtlNq(phiDeg) - 1) / tanDeg(phiDeg);
}
export function terzaghiFactors(phiDeg) {
  requireRange(phiDeg, "phiDeg", 0, 50);
  const nc = interpolateTable(TERZAGHI_FACTORS, phiDeg, "phi", "nc");
  const nq = interpolateTable(TERZAGHI_FACTORS, phiDeg, "phi", "nq");
  const ngamma = interpolateTable(TERZAGHI_FACTORS, phiDeg, "phi", "ngamma");
  return { nc, nq, ngamma, method: "Terzaghi table" };
}
export function meyerhofFactors(phiDeg) {
  requireRange(phiDeg, "phiDeg", 0, 55);
  const nq = prandtlNq(phiDeg);
  const nc = phiDeg === 0 ? 5.14 : (nq - 1) / tanDeg(phiDeg);
  const ngamma = phiDeg === 0 ? 0 : (nq - 1) * tanDeg(1.4 * phiDeg);
  return { nc, nq, ngamma, method: "Meyerhof" };
}
export function hansenFactors(phiDeg) {
  requireRange(phiDeg, "phiDeg", 0, 55);
  const nq = prandtlNq(phiDeg);
  const nc = phiDeg === 0 ? 5.14 : (nq - 1) / tanDeg(phiDeg);
  const ngamma = phiDeg === 0 ? 0 : 1.5 * (nq - 1) * tanDeg(phiDeg);
  return { nc, nq, ngamma, method: "Hansen" };
}
export function vesicFactors(phiDeg) {
  requireRange(phiDeg, "phiDeg", 0, 55);
  const nq = prandtlNq(phiDeg);
  const nc = phiDeg === 0 ? 5.14 : (nq - 1) / tanDeg(phiDeg);
  const ngamma = phiDeg === 0 ? 0 : 2 * (nq + 1) * tanDeg(phiDeg);
  return { nc, nq, ngamma, method: "Vesic" };
}
export function eurocodeFactors(phiDeg) {
  requireRange(phiDeg, "phiDeg", 0, 55);
  const nq = prandtlNq(phiDeg);
  const nc = phiDeg === 0 ? Math.PI + 2 : (nq - 1) / tanDeg(phiDeg);
  const ngamma = phiDeg === 0 ? 0 : 2 * (nq - 1) * tanDeg(phiDeg);
  return { nc, nq, ngamma, method: "Eurocode 7 Annex D" };
}
export function bearingFactors(method, phiDeg) {
  const key = String(method ?? "meyerhof").toLowerCase();
  if (key === "terzaghi") {
    return terzaghiFactors(phiDeg);
  }
  if (key === "meyerhof") {
    return meyerhofFactors(phiDeg);
  }
  if (key === "hansen") {
    return hansenFactors(phiDeg);
  }
  if (key === "vesic") {
    return vesicFactors(phiDeg);
  }
  if (key === "eurocode" || key === "ec7") {
    return eurocodeFactors(phiDeg);
  }
  throw new RangeError("unknown bearing capacity method " + method);
}
export function shapeFactors(input) {
  requireObject(input, "input");
  const method = String(input.method ?? "meyerhof").toLowerCase();
  const width = requirePositive(input.width, "width");
  const length = requirePositive(input.length ?? width, "length");
  const phi = requireRange(input.phiDeg ?? 0, "phiDeg", 0, 55);
  const ratio = width / length;
  const kp = tanDeg(45 + phi / 2) ** 2;
  if (method === "terzaghi") {
    const shape = input.shape ?? (Math.abs(length - width) < 1e-9 ? "square" : "strip");
    if (shape === "strip") {
      return { sc: 1, sq: 1, sgamma: 1 };
    }
    if (shape === "square") {
      return { sc: 1.3, sq: 1, sgamma: 0.8 };
    }
    if (shape === "circular") {
      return { sc: 1.3, sq: 1, sgamma: 0.6 };
    }
    if (shape === "rectangular") {
      return { sc: 1 + 0.3 * ratio, sq: 1, sgamma: 1 - 0.2 * ratio };
    }
    throw new RangeError("unknown footing shape");
  }
  if (method === "meyerhof") {
    const sc = phi === 0 ? 1 + 0.2 * ratio : 1 + 0.2 * kp * ratio;
    const sq = phi >= 10 ? 1 + 0.1 * kp * ratio : 1;
    const sgamma = sq;
    return { sc, sq, sgamma };
  }
  const nq = prandtlNq(phi);
  const nc = prandtlNc(phi);
  const sc = phi === 0 ? 1 + 0.2 * ratio : 1 + ratio * nq / nc;
  const sq = 1 + ratio * sinDeg(phi);
  const sgamma = 1 - 0.4 * ratio;
  return { sc, sq, sgamma };
}
export function depthFactors(input) {
  requireObject(input, "input");
  const method = String(input.method ?? "meyerhof").toLowerCase();
  const depth = requireNonNegative(input.depth ?? 0, "depth");
  const width = requirePositive(input.width, "width");
  const phi = requireRange(input.phiDeg ?? 0, "phiDeg", 0, 55);
  const ratio = depth / width;
  const kp = tanDeg(45 + phi / 2) ** 2;
  if (method === "terzaghi") {
    return { dc: 1, dq: 1, dgamma: 1 };
  }
  if (method === "meyerhof") {
    const dc = phi === 0 ? 1 + 0.2 * Math.sqrt(kp) * ratio : 1 + 0.2 * Math.sqrt(kp) * ratio;
    const dq = phi >= 10 ? 1 + 0.1 * Math.sqrt(kp) * ratio : 1;
    return { dc, dq, dgamma: dq };
  }
  const k = ratio <= 1 ? ratio : Math.atan(ratio);
  const dc = 1 + 0.4 * k;
  const dq = 1 + 2 * tanDeg(phi) * (1 - sinDeg(phi)) ** 2 * k;
  return { dc, dq, dgamma: 1 };
}
export function inclinationFactors(input) {
  requireObject(input, "input");
  const method = String(input.method ?? "meyerhof").toLowerCase();
  const inclination = requireRange(input.loadInclinationDeg ?? 0, "loadInclinationDeg", 0, 90);
  const phi = requireRange(input.phiDeg ?? 0, "phiDeg", 0, 55);
  if (inclination === 0) {
    return { ic: 1, iq: 1, igamma: 1 };
  }
  if (method === "meyerhof") {
    const ic = (1 - inclination / 90) ** 2;
    const iq = ic;
    const igamma = phi === 0 ? 0 : (1 - inclination / phi) ** 2;
    return { ic, iq, igamma: clamp(igamma, 0, 1) };
  }
  const horizontal = requireNonNegative(input.horizontalLoad ?? 0, "horizontalLoad");
  const vertical = requirePositive(input.verticalLoad ?? 1, "verticalLoad");
  const cohesion = requireNonNegative(input.cohesion ?? 0, "cohesion");
  const area = requirePositive(input.area ?? 1, "area");
  const denom = vertical + area * cohesion / Math.max(tanDeg(phi), 1e-9);
  const ratio = horizontal / denom;
  const exponent = 2;
  const iq = clamp((1 - 0.5 * ratio) ** exponent, 0, 1);
  const igamma = clamp((1 - 0.7 * ratio) ** exponent, 0, 1);
  const nq = prandtlNq(phi);
  const nc = prandtlNc(phi);
  const ic = phi === 0 ? clamp(1 - horizontal / (area * Math.max(cohesion, 1e-9)), 0, 1) : iq - (1 - iq) / (nc * tanDeg(phi));
  return { ic: clamp(ic, 0, 1), iq, igamma };
}
export function effectiveDimensions(input) {
  requireObject(input, "input");
  const width = requirePositive(input.width, "width");
  const length = requirePositive(input.length ?? width, "length");
  const eB = Math.abs(requireFinite(input.eccentricityWidth ?? 0, "eccentricityWidth"));
  const eL = Math.abs(requireFinite(input.eccentricityLength ?? 0, "eccentricityLength"));
  const effectiveWidth = width - 2 * eB;
  const effectiveLength = length - 2 * eL;
  if (effectiveWidth <= 0 || effectiveLength <= 0) {
    throw new RangeError("eccentricity too large for footing");
  }
  return { effectiveWidth, effectiveLength, effectiveArea: effectiveWidth * effectiveLength, kernWidth: width / 6, kernLength: length / 6, withinKern: eB <= width / 6 && eL <= length / 6 };
}
export function groundwaterUnitWeight(input) {
  requireObject(input, "input");
  const gamma = requirePositive(input.unitWeight, "unitWeight");
  const gammaSat = requirePositive(input.saturatedUnitWeight ?? gamma, "saturatedUnitWeight");
  const gammaWater = requirePositive(input.gammaWater ?? 9.81, "gammaWater");
  const depth = requireNonNegative(input.depth ?? 0, "depth");
  const width = requirePositive(input.width, "width");
  const waterTableDepth = requireNonNegative(input.waterTableDepth ?? 1e9, "waterTableDepth");
  const gammaBuoyant = gammaSat - gammaWater;
  let gammaBelow;
  let gammaAbove;
  let caseName;
  if (waterTableDepth <= depth) {
    gammaAbove = gammaBuoyant;
    gammaBelow = gammaBuoyant;
    caseName = "water table above base";
  } else if (waterTableDepth >= depth + width) {
    gammaAbove = gamma;
    gammaBelow = gamma;
    caseName = "water table deep";
  } else {
    gammaAbove = gamma;
    const fraction = (waterTableDepth - depth) / width;
    gammaBelow = gammaBuoyant + fraction * (gamma - gammaBuoyant);
    caseName = "water table within influence zone";
  }
  return { gammaAbove, gammaBelow, gammaBuoyant, caseName };
}
export function ultimateBearingCapacity(input) {
  requireObject(input, "input");
  const method = input.method ?? "meyerhof";
  const phi = requireRange(input.phiDeg ?? 0, "phiDeg", 0, 55);
  const cohesion = requireNonNegative(input.cohesion ?? 0, "cohesion");
  const width = requirePositive(input.width, "width");
  const length = requirePositive(input.length ?? width, "length");
  const depth = requireNonNegative(input.depth ?? 0, "depth");
  const factors = bearingFactors(method, phi);
  const eff = effectiveDimensions({ width, length, eccentricityWidth: input.eccentricityWidth, eccentricityLength: input.eccentricityLength });
  const bEff = eff.effectiveWidth;
  const lEff = eff.effectiveLength;
  const gw = groundwaterUnitWeight({
    unitWeight: input.unitWeight,
    saturatedUnitWeight: input.saturatedUnitWeight,
    gammaWater: input.gammaWater,
    depth,
    width: bEff,
    waterTableDepth: input.waterTableDepth,
  });
  const surcharge = input.surchargeStress ?? gw.gammaAbove * depth;
  requireNonNegative(surcharge, "surchargeStress");
  const shape = shapeFactors({ method, width: bEff, length: lEff, phiDeg: phi, shape: input.shape });
  const depthF = depthFactors({ method, depth, width: bEff, phiDeg: phi });
  const incl = inclinationFactors({
    method,
    loadInclinationDeg: input.loadInclinationDeg,
    phiDeg: phi,
    horizontalLoad: input.horizontalLoad,
    verticalLoad: input.verticalLoad,
    cohesion,
    area: eff.effectiveArea,
  });
  const termCohesion = cohesion * factors.nc * shape.sc * depthF.dc * incl.ic;
  const termSurcharge = surcharge * factors.nq * shape.sq * depthF.dq * incl.iq;
  const gammaCoefficient = String(method).toLowerCase() === "terzaghi" && input.shape === "circular" ? 0.3 : 0.5;
  const termGamma = gammaCoefficient * gw.gammaBelow * bEff * factors.ngamma * shape.sgamma * depthF.dgamma * incl.igamma;
  const ultimate = termCohesion + termSurcharge + termGamma;
  const netUltimate = ultimate - surcharge;
  const factorOfSafety = requirePositive(input.factorOfSafety ?? 3, "factorOfSafety");
  const allowableGross = ultimate / factorOfSafety;
  const allowableNet = netUltimate / factorOfSafety;
  return {
    method,
    phiDeg: phi,
    factors,
    shapeFactors: shape,
    depthFactors: depthF,
    inclinationFactors: incl,
    effectiveWidth: bEff,
    effectiveLength: lEff,
    effectiveArea: eff.effectiveArea,
    surchargeStress: surcharge,
    gammaAbove: gw.gammaAbove,
    gammaBelow: gw.gammaBelow,
    groundwaterCase: gw.caseName,
    termCohesion,
    termSurcharge,
    termGamma,
    ultimate,
    netUltimate,
    allowableGross,
    allowableNet,
    allowable: allowableNet + surcharge,
  };
}
export function allowableBearingPressure(input) {
  const result = ultimateBearingCapacity(input);
  return result.allowable;
}
export function bearingCapacityClayUndrained(input) {
  requireObject(input, "input");
  const cu = requireNonNegative(input.cu, "cu");
  const depth = requireNonNegative(input.depth ?? 0, "depth");
  const gamma = requirePositive(input.unitWeight, "unitWeight");
  const width = requirePositive(input.width, "width");
  const length = requirePositive(input.length ?? width, "length");
  const shape = shapeFactors({ method: "hansen", width, length, phiDeg: 0 });
  const depthF = depthFactors({ method: "hansen", depth, width, phiDeg: 0 });
  const nc = (Math.PI + 2) * shape.sc * depthF.dc;
  const netUltimate = cu * nc;
  const ultimate = netUltimate + gamma * depth;
  return { nc, netUltimate, ultimate, allowableNet: netUltimate / (input.factorOfSafety ?? 3) };
}
export function skemptonBearingFactor(input) {
  requireObject(input, "input");
  const depth = requireNonNegative(input.depth, "depth");
  const width = requirePositive(input.width, "width");
  const length = requirePositive(input.length ?? width, "length");
  const ratioD = clamp(depth / width, 0, 2.5);
  const ratioB = clamp(width / length, 0, 1);
  const nc = 5 * (1 + 0.2 * ratioD) * (1 + 0.2 * ratioB);
  return Math.min(nc, 9);
}
export function bearingFromSPTMeyerhof(input) {
  requireObject(input, "input");
  const n = requireNonNegative(input.n60, "n60");
  const width = requirePositive(input.width, "width");
  const depth = requireNonNegative(input.depth ?? 0, "depth");
  const settlementMm = requirePositive(input.allowableSettlementMm ?? 25, "allowableSettlementMm");
  const depthFactor = 1 + 0.33 * Math.min(depth / width, 1);
  let qAllow;
  if (width <= 1.2) {
    qAllow = 12 * n * depthFactor;
  } else {
    qAllow = 8 * n * ((width + 0.3) / width) ** 2 * depthFactor;
  }
  qAllow *= settlementMm / 25;
  if (input.waterTableDepth !== undefined && input.waterTableDepth < depth + width) {
    qAllow *= 0.5;
  }
  return { allowablePressure: qAllow, depthFactor };
}
export function requiredFootingWidth(input) {
  requireObject(input, "input");
  const load = requirePositive(input.load, "load");
  const length = input.length;
  let low = 0.2;
  let high = 30;
  for (let i = 0; i < 80; i++) {
    const mid = (low + high) / 2;
    const result = ultimateBearingCapacity({ ...input, width: mid, length: length ?? mid });
    const capacity = result.allowable * mid * (length ?? mid);
    if (capacity < load) {
      low = mid;
    } else {
      high = mid;
    }
  }
  const width = (low + high) / 2;
  const check = ultimateBearingCapacity({ ...input, width, length: length ?? width });
  return { width, length: length ?? width, allowablePressure: check.allowable, capacity: check.allowable * width * (length ?? width) };
}
export function slidingResistance(input) {
  requireObject(input, "input");
  const vertical = requireNonNegative(input.verticalLoad, "verticalLoad");
  const horizontal = requireNonNegative(input.horizontalLoad, "horizontalLoad");
  const phi = requireRange(input.phiDeg ?? 0, "phiDeg", 0, 55);
  const cohesion = requireNonNegative(input.cohesion ?? 0, "cohesion");
  const area = requirePositive(input.area, "area");
  const adhesionFactor = requireRange(input.adhesionFactor ?? 0.67, "adhesionFactor", 0, 1);
  const interfacePhi = input.interfacePhiDeg ?? Math.atan(adhesionFactor * tanDeg(phi)) * 180 / Math.PI;
  const resistance = vertical * tanDeg(interfacePhi) + cohesion * adhesionFactor * area;
  const passive = requireNonNegative(input.passiveResistance ?? 0, "passiveResistance");
  const totalResistance = resistance + passive;
  return { resistance: totalResistance, baseFriction: resistance, interfacePhiDeg: interfacePhi, factorOfSafety: horizontal === 0 ? Infinity : totalResistance / horizontal };
}
export function overturningCheck(input) {
  requireObject(input, "input");
  const vertical = requirePositive(input.verticalLoad, "verticalLoad");
  const width = requirePositive(input.width, "width");
  const moment = requireFinite(input.overturningMoment, "overturningMoment");
  const eccentricity = moment / vertical;
  const qAverage = vertical / (width * requirePositive(input.length ?? width, "length"));
  const qMax = qAverage * (1 + 6 * Math.abs(eccentricity) / width);
  const qMin = qAverage * (1 - 6 * Math.abs(eccentricity) / width);
  return { eccentricity, qAverage, qMax, qMin, withinKern: Math.abs(eccentricity) <= width / 6, uplift: qMin < 0 };
}
export function compareBearingMethods(input) {
  const methods = ["terzaghi", "meyerhof", "hansen", "vesic", "eurocode"];
  return methods.map((method) => {
    const result = ultimateBearingCapacity({ ...input, method });
    return { method, ultimate: result.ultimate, allowable: result.allowable, nc: result.factors.nc, nq: result.factors.nq, ngamma: result.factors.ngamma };
  });
}
