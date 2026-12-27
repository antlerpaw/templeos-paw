import { requireFinite, requireNonNegative, requirePositive, requireRange, requireArray, requireObject, sinDeg, cosDeg, tanDeg, clamp, GAMMA_WATER } from "./core.mjs";
export function rankineKa(phiDeg, slopeDeg = 0) {
  requireRange(phiDeg, "phiDeg", 0, 60);
  requireRange(slopeDeg, "slopeDeg", 0, 60);
  if (slopeDeg === 0) {
    const s = sinDeg(phiDeg);
    return (1 - s) / (1 + s);
  }
  if (slopeDeg > phiDeg) {
    throw new RangeError("backslope cannot exceed phi for Rankine slope formula");
  }
  const cosBeta = cosDeg(slopeDeg);
  const root = Math.sqrt(Math.max(0, cosBeta * cosBeta - cosDeg(phiDeg) ** 2));
  return cosBeta * (cosBeta - root) / (cosBeta + root);
}
export function rankineKp(phiDeg, slopeDeg = 0) {
  requireRange(phiDeg, "phiDeg", 0, 60);
  requireRange(slopeDeg, "slopeDeg", 0, 60);
  if (slopeDeg === 0) {
    const s = sinDeg(phiDeg);
    return (1 + s) / (1 - s);
  }
  if (slopeDeg > phiDeg) {
    throw new RangeError("backslope cannot exceed phi for Rankine slope formula");
  }
  const cosBeta = cosDeg(slopeDeg);
  const root = Math.sqrt(Math.max(0, cosBeta * cosBeta - cosDeg(phiDeg) ** 2));
  return cosBeta * (cosBeta + root) / (cosBeta - root);
}
export function rankineK0(phiDeg, ocr = 1) {
  requireRange(phiDeg, "phiDeg", 0, 60);
  requirePositive(ocr, "ocr");
  return (1 - sinDeg(phiDeg)) * ocr ** sinDeg(phiDeg);
}
export function coulombKa(input) {
  requireObject(input, "input");
  const phi = requireRange(input.phiDeg, "phiDeg", 0, 60);
  const delta = requireRange(input.wallFrictionDeg ?? 0, "wallFrictionDeg", 0, 45);
  const beta = requireRange(input.backslopeDeg ?? 0, "backslopeDeg", -30, 60);
  const alpha = requireRange(input.wallAngleDeg ?? 90, "wallAngleDeg", 30, 120);
  const numerator = sinDeg(alpha + phi) ** 2;
  const sinTerm = sinDeg(phi + delta) * sinDeg(phi - beta);
  const denomTerm = sinDeg(alpha - delta) * sinDeg(alpha + beta);
  if (denomTerm <= 0 || sinTerm < 0) {
    throw new RangeError("invalid Coulomb geometry");
  }
  const root = Math.sqrt(sinTerm / denomTerm);
  const denominator = sinDeg(alpha) ** 2 * sinDeg(alpha - delta) * (1 + root) ** 2;
  return numerator / denominator;
}
export function coulombKp(input) {
  requireObject(input, "input");
  const phi = requireRange(input.phiDeg, "phiDeg", 0, 60);
  const delta = requireRange(input.wallFrictionDeg ?? 0, "wallFrictionDeg", 0, 45);
  const beta = requireRange(input.backslopeDeg ?? 0, "backslopeDeg", -30, 60);
  const alpha = requireRange(input.wallAngleDeg ?? 90, "wallAngleDeg", 30, 120);
  const numerator = sinDeg(alpha - phi) ** 2;
  const sinTerm = sinDeg(phi + delta) * sinDeg(phi + beta);
  const denomTerm = sinDeg(alpha + delta) * sinDeg(alpha + beta);
  if (denomTerm <= 0) {
    throw new RangeError("invalid Coulomb geometry");
  }
  const root = Math.sqrt(Math.max(0, sinTerm / denomTerm));
  const denominator = sinDeg(alpha) ** 2 * sinDeg(alpha + delta) * (1 - root) ** 2;
  if (denominator <= 0) {
    throw new RangeError("Coulomb passive denominator invalid, reduce wall friction");
  }
  return numerator / denominator;
}
export function activePressureAtDepth(input) {
  requireObject(input, "input");
  const depth = requireNonNegative(input.depth, "depth");
  const gamma = requirePositive(input.unitWeight, "unitWeight");
  const ka = input.ka ?? rankineKa(input.phiDeg ?? 30);
  const cohesion = requireNonNegative(input.cohesion ?? 0, "cohesion");
  const surcharge = requireNonNegative(input.surcharge ?? 0, "surcharge");
  const pressure = ka * (gamma * depth + surcharge) - 2 * cohesion * Math.sqrt(ka);
  return Math.max(0, pressure);
}
export function passivePressureAtDepth(input) {
  requireObject(input, "input");
  const depth = requireNonNegative(input.depth, "depth");
  const gamma = requirePositive(input.unitWeight, "unitWeight");
  const kp = input.kp ?? rankineKp(input.phiDeg ?? 30);
  const cohesion = requireNonNegative(input.cohesion ?? 0, "cohesion");
  const surcharge = requireNonNegative(input.surcharge ?? 0, "surcharge");
  return kp * (gamma * depth + surcharge) + 2 * cohesion * Math.sqrt(kp);
}
export function atRestPressureAtDepth(input) {
  requireObject(input, "input");
  const depth = requireNonNegative(input.depth, "depth");
  const gamma = requirePositive(input.unitWeight, "unitWeight");
  const k0 = input.k0 ?? rankineK0(input.phiDeg ?? 30, input.ocr ?? 1);
  const surcharge = requireNonNegative(input.surcharge ?? 0, "surcharge");
  return k0 * (gamma * depth + surcharge);
}
export function tensionCrackDepth(input) {
  requireObject(input, "input");
  const cohesion = requireNonNegative(input.cohesion ?? 0, "cohesion");
  const gamma = requirePositive(input.unitWeight, "unitWeight");
  const ka = input.ka ?? rankineKa(input.phiDeg ?? 0);
  requirePositive(ka, "ka");
  const surcharge = requireNonNegative(input.surcharge ?? 0, "surcharge");
  const depth = 2 * cohesion / (gamma * Math.sqrt(ka)) - surcharge / gamma;
  return Math.max(0, depth);
}
export function activeThrust(input) {
  requireObject(input, "input");
  const height = requirePositive(input.height, "height");
  const gamma = requirePositive(input.unitWeight, "unitWeight");
  const ka = input.ka ?? (input.method === "coulomb" ? coulombKa(input) : rankineKa(input.phiDeg ?? 30, input.backslopeDeg ?? 0));
  const cohesion = requireNonNegative(input.cohesion ?? 0, "cohesion");
  const surcharge = requireNonNegative(input.surcharge ?? 0, "surcharge");
  const crack = tensionCrackDepth({ cohesion, unitWeight: gamma, ka, surcharge });
  const effectiveHeight = Math.max(0, height - crack);
  const soilThrust = 0.5 * ka * gamma * effectiveHeight * effectiveHeight;
  const surchargeThrust = ka * surcharge * effectiveHeight;
  const cohesionThrust = -2 * cohesion * Math.sqrt(ka) * effectiveHeight;
  const total = Math.max(0, soilThrust + surchargeThrust + cohesionThrust);
  const pressureAtBase = activePressureAtDepth({ depth: height, unitWeight: gamma, ka, cohesion, surcharge });
  let lineOfAction = height / 3;
  if (total > 0) {
    const momentSoil = soilThrust * (effectiveHeight / 3);
    const momentSurcharge = surchargeThrust * (effectiveHeight / 2);
    const momentCohesion = cohesionThrust * (effectiveHeight / 2);
    lineOfAction = Math.max(0, (momentSoil + momentSurcharge + momentCohesion) / total);
  }
  return { thrust: total, ka, tensionCrackDepth: crack, pressureAtBase, lineOfActionFromBase: lineOfAction, components: { soilThrust, surchargeThrust, cohesionThrust } };
}
export function passiveThrust(input) {
  requireObject(input, "input");
  const height = requirePositive(input.height, "height");
  const gamma = requirePositive(input.unitWeight, "unitWeight");
  const kp = input.kp ?? (input.method === "coulomb" ? coulombKp(input) : rankineKp(input.phiDeg ?? 30, input.backslopeDeg ?? 0));
  const cohesion = requireNonNegative(input.cohesion ?? 0, "cohesion");
  const surcharge = requireNonNegative(input.surcharge ?? 0, "surcharge");
  const soilThrust = 0.5 * kp * gamma * height * height;
  const surchargeThrust = kp * surcharge * height;
  const cohesionThrust = 2 * cohesion * Math.sqrt(kp) * height;
  const total = soilThrust + surchargeThrust + cohesionThrust;
  const moment = soilThrust * height / 3 + surchargeThrust * height / 2 + cohesionThrust * height / 2;
  return { thrust: total, kp, pressureAtBase: passivePressureAtDepth({ depth: height, unitWeight: gamma, kp, cohesion, surcharge }), lineOfActionFromBase: total === 0 ? height / 3 : moment / total, components: { soilThrust, surchargeThrust, cohesionThrust } };
}
export function atRestThrust(input) {
  requireObject(input, "input");
  const height = requirePositive(input.height, "height");
  const gamma = requirePositive(input.unitWeight, "unitWeight");
  const k0 = input.k0 ?? rankineK0(input.phiDeg ?? 30, input.ocr ?? 1);
  const surcharge = requireNonNegative(input.surcharge ?? 0, "surcharge");
  const soilThrust = 0.5 * k0 * gamma * height * height;
  const surchargeThrust = k0 * surcharge * height;
  const total = soilThrust + surchargeThrust;
  const moment = soilThrust * height / 3 + surchargeThrust * height / 2;
  return { thrust: total, k0, pressureAtBase: atRestPressureAtDepth({ depth: height, unitWeight: gamma, k0, surcharge }), lineOfActionFromBase: total === 0 ? height / 3 : moment / total };
}
export function layeredEarthPressure(input) {
  requireObject(input, "input");
  const layers = requireArray(input.layers, "layers", 1);
  const mode = input.mode ?? "active";
  const waterTableDepth = input.waterTableDepth ?? 1e9;
  const gammaWater = input.gammaWater ?? GAMMA_WATER;
  let depth = 0;
  let verticalStress = requireNonNegative(input.surcharge ?? 0, "surcharge");
  let totalThrust = 0;
  let totalMomentAboutBase = 0;
  const totalHeight = layers.reduce((acc, layer) => acc + requirePositive(layer.thickness, "thickness"), 0);
  const rows = [];
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i];
    const thickness = requirePositive(layer.thickness, "thickness");
    const gamma = requirePositive(layer.unitWeight, "unitWeight");
    const phi = requireRange(layer.phiDeg ?? 30, "phiDeg", 0, 60);
    const cohesion = requireNonNegative(layer.cohesion ?? 0, "cohesion");
    let k;
    if (mode === "active") {
      k = rankineKa(phi);
    } else if (mode === "passive") {
      k = rankineKp(phi);
    } else if (mode === "atRest") {
      k = rankineK0(phi, layer.ocr ?? 1);
    } else {
      throw new RangeError("mode must be active, passive or atRest");
    }
    const topDepth = depth;
    const bottomDepth = depth + thickness;
    const verticalTop = verticalStress;
    const verticalBottom = verticalStress + gamma * thickness;
    const waterTop = Math.max(0, topDepth - waterTableDepth) * gammaWater;
    const waterBottom = Math.max(0, bottomDepth - waterTableDepth) * gammaWater;
    const effectiveTop = verticalTop - waterTop;
    const effectiveBottom = verticalBottom - waterBottom;
    let pressureTop;
    let pressureBottom;
    if (mode === "active") {
      pressureTop = Math.max(0, k * effectiveTop - 2 * cohesion * Math.sqrt(k)) + waterTop;
      pressureBottom = Math.max(0, k * effectiveBottom - 2 * cohesion * Math.sqrt(k)) + waterBottom;
    } else if (mode === "passive") {
      pressureTop = k * effectiveTop + 2 * cohesion * Math.sqrt(k) + waterTop;
      pressureBottom = k * effectiveBottom + 2 * cohesion * Math.sqrt(k) + waterBottom;
    } else {
      pressureTop = k * effectiveTop + waterTop;
      pressureBottom = k * effectiveBottom + waterBottom;
    }
    const thrust = (pressureTop + pressureBottom) / 2 * thickness;
    const centroidFromTop = pressureTop + pressureBottom === 0 ? thickness / 2 : thickness * (2 * pressureBottom + pressureTop) / (3 * (pressureTop + pressureBottom));
    const leverFromBase = totalHeight - (topDepth + centroidFromTop);
    totalThrust += thrust;
    totalMomentAboutBase += thrust * leverFromBase;
    rows.push({ index: i, name: layer.name ?? "layer " + (i + 1), topDepth, bottomDepth, k, pressureTop, pressureBottom, thrust, centroidFromTop });
    depth = bottomDepth;
    verticalStress = verticalBottom;
  }
  return { thrust: totalThrust, lineOfActionFromBase: totalThrust === 0 ? totalHeight / 3 : totalMomentAboutBase / totalThrust, totalHeight, layers: rows };
}
export function hydrostaticThrust(input) {
  requireObject(input, "input");
  const height = requirePositive(input.waterHeight, "waterHeight");
  const gammaWater = input.gammaWater ?? GAMMA_WATER;
  requirePositive(gammaWater, "gammaWater");
  const thrust = 0.5 * gammaWater * height * height;
  return { thrust, pressureAtBase: gammaWater * height, lineOfActionFromBase: height / 3 };
}
export function mononobeOkabeKa(input) {
  requireObject(input, "input");
  const phi = requireRange(input.phiDeg, "phiDeg", 0, 60);
  const delta = requireRange(input.wallFrictionDeg ?? 0, "wallFrictionDeg", 0, 45);
  const beta = requireRange(input.backslopeDeg ?? 0, "backslopeDeg", -30, 60);
  const kh = requireRange(input.kh ?? 0, "kh", 0, 1);
  const kv = requireRange(input.kv ?? 0, "kv", -0.5, 0.5);
  const theta = Math.atan(kh / (1 - kv)) * 180 / Math.PI;
  const numerator = cosDeg(phi - theta) ** 2;
  const rootTerm = sinDeg(phi + delta) * sinDeg(phi - beta - theta);
  const denomRoot = cosDeg(delta + theta) * cosDeg(beta);
  if (rootTerm < 0 || denomRoot <= 0) {
    throw new RangeError("invalid Mononobe-Okabe geometry");
  }
  const root = Math.sqrt(rootTerm / denomRoot);
  const denominator = cosDeg(theta) * cosDeg(delta + theta) * (1 + root) ** 2;
  const kae = numerator / denominator;
  const staticKa = coulombKa({ phiDeg: phi, wallFrictionDeg: delta, backslopeDeg: beta });
  return { kae, thetaDeg: theta, staticKa, dynamicIncrement: Math.max(0, kae - staticKa) };
}
export function seismicActiveThrust(input) {
  requireObject(input, "input");
  const height = requirePositive(input.height, "height");
  const gamma = requirePositive(input.unitWeight, "unitWeight");
  const kv = input.kv ?? 0;
  const mo = mononobeOkabeKa(input);
  const total = 0.5 * gamma * height * height * (1 - kv) * mo.kae;
  const staticResult = activeThrust({ height, unitWeight: gamma, phiDeg: input.phiDeg, ka: mo.staticKa });
  const dynamicIncrement = Math.max(0, total - staticResult.thrust);
  const lineOfAction = total === 0 ? height / 3 : (staticResult.thrust * height / 3 + dynamicIncrement * 0.6 * height) / total;
  return { thrust: total, staticThrust: staticResult.thrust, dynamicIncrement, kae: mo.kae, lineOfActionFromBase: lineOfAction };
}
export function retainingWallStability(input) {
  requireObject(input, "input");
  const wallWeight = requirePositive(input.wallWeight, "wallWeight");
  const wallCentroidFromToe = requirePositive(input.wallCentroidFromToe, "wallCentroidFromToe");
  const baseWidth = requirePositive(input.baseWidth, "baseWidth");
  const active = input.activeThrust;
  const passive = input.passiveThrust ?? 0;
  requireNonNegative(active, "activeThrust");
  requireNonNegative(passive, "passiveThrust");
  const activeHeight = requireNonNegative(input.activeLineOfAction ?? 1, "activeLineOfAction");
  const passiveHeight = requireNonNegative(input.passiveLineOfAction ?? 0.5, "passiveLineOfAction");
  const phiBase = requireRange(input.basePhiDeg ?? 30, "basePhiDeg", 0, 60);
  const cohesionBase = requireNonNegative(input.baseCohesion ?? 0, "baseCohesion");
  const verticalLoad = wallWeight + requireNonNegative(input.verticalSoilLoad ?? 0, "verticalSoilLoad");
  const resistingMoment = wallWeight * wallCentroidFromToe + passive * passiveHeight + requireNonNegative(input.verticalSoilMoment ?? 0, "verticalSoilMoment");
  const overturningMoment = active * activeHeight;
  const slidingResistance = verticalLoad * tanDeg(phiBase) + cohesionBase * baseWidth + passive;
  const netMoment = resistingMoment - overturningMoment;
  const resultantFromToe = verticalLoad === 0 ? 0 : netMoment / verticalLoad;
  const eccentricity = baseWidth / 2 - resultantFromToe;
  return {
    factorOverturning: overturningMoment === 0 ? Infinity : resistingMoment / overturningMoment,
    factorSliding: active === 0 ? Infinity : slidingResistance / active,
    resistingMoment,
    overturningMoment,
    slidingResistance,
    resultantFromToe,
    eccentricity,
    withinMiddleThird: Math.abs(eccentricity) <= baseWidth / 6,
  };
}
export function anchorForceRequired(input) {
  requireObject(input, "input");
  const active = requireNonNegative(input.activeThrust, "activeThrust");
  const passive = requireNonNegative(input.passiveThrust ?? 0, "passiveThrust");
  const factor = requirePositive(input.factorOfSafety ?? 1.5, "factorOfSafety");
  const required = Math.max(0, active * factor - passive);
  return { requiredAnchorForce: required, designActive: active * factor };
}
export function surchargeLineLoadPressure(input) {
  requireObject(input, "input");
  const load = requireFinite(input.lineLoad, "lineLoad");
  const distance = requireNonNegative(input.distanceFromWall, "distanceFromWall");
  const depth = requirePositive(input.depth, "depth");
  const m = distance / depth;
  const n = 1;
  const pressure = load / depth * 0.5 / Math.PI * 1 / (0.16 + m * m) ** 2;
  return { pressure, m, n };
}
export function compactionInducedPressure(input) {
  requireObject(input, "input");
  const rollerLoad = requirePositive(input.rollerLoad, "rollerLoad");
  const depth = requirePositive(input.depth, "depth");
  const k0 = input.k0 ?? rankineK0(input.phiDeg ?? 35);
  const verticalStress = 2 * rollerLoad / (Math.PI * depth);
  return { horizontalPressure: k0 * verticalStress, verticalStress, k0 };
}
