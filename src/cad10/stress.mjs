import { requireFinite, requireNonNegative, requirePositive, requireRange, requireArray, requireObject, sinDeg, cosDeg, tanDeg, atanDeg, clamp, GAMMA_WATER } from "./core.mjs";
export function totalStressAtDepth(layers, depth) {
  requireArray(layers, "layers", 1);
  requireNonNegative(depth, "depth");
  let remaining = depth;
  let stress = 0;
  let consumed = 0;
  for (const layer of layers) {
    const thickness = requirePositive(layer.thickness, "layer.thickness");
    const gamma = requirePositive(layer.unitWeight, "layer.unitWeight");
    const used = Math.min(thickness, remaining);
    stress += used * gamma;
    consumed += used;
    remaining -= used;
    if (remaining <= 0) {
      break;
    }
  }
  if (remaining > 1e-9) {
    const last = layers[layers.length - 1];
    stress += remaining * requirePositive(last.unitWeight, "layer.unitWeight");
    consumed += remaining;
  }
  return { totalStress: stress, depth: consumed };
}
export function poreWaterPressure(input) {
  requireObject(input, "input");
  const depth = requireNonNegative(input.depth, "depth");
  const waterTableDepth = requireNonNegative(input.waterTableDepth ?? 1e9, "waterTableDepth");
  const gammaWater = input.gammaWater ?? GAMMA_WATER;
  requirePositive(gammaWater, "gammaWater");
  const head = Math.max(0, depth - waterTableDepth);
  const excess = requireFinite(input.excessPorePressure ?? 0, "excessPorePressure");
  return head * gammaWater + excess;
}
export function effectiveStressProfile(input) {
  requireObject(input, "input");
  const layers = requireArray(input.layers, "layers", 1);
  const depths = requireArray(input.depths, "depths", 1);
  const waterTableDepth = input.waterTableDepth ?? 1e9;
  const gammaWater = input.gammaWater ?? GAMMA_WATER;
  const surcharge = requireNonNegative(input.surcharge ?? 0, "surcharge");
  const profile = [];
  for (const depth of depths) {
    requireNonNegative(depth, "depth");
    const total = totalStressAtDepth(layers, depth).totalStress + surcharge;
    const pore = poreWaterPressure({ depth, waterTableDepth, gammaWater });
    profile.push({ depth, totalStress: total, porePressure: pore, effectiveStress: total - pore });
  }
  return profile;
}
export function effectiveStressAtDepth(input) {
  const profile = effectiveStressProfile({ ...input, depths: [input.depth] });
  return profile[0];
}
export function layeredStressTable(input) {
  requireObject(input, "input");
  const layers = requireArray(input.layers, "layers", 1);
  const waterTableDepth = input.waterTableDepth ?? 1e9;
  const gammaWater = input.gammaWater ?? GAMMA_WATER;
  const rows = [];
  let top = 0;
  let totalAtTop = requireNonNegative(input.surcharge ?? 0, "surcharge");
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i];
    const thickness = requirePositive(layer.thickness, "thickness");
    const gamma = requirePositive(layer.unitWeight, "unitWeight");
    const bottom = top + thickness;
    const totalAtBottom = totalAtTop + gamma * thickness;
    const poreTop = Math.max(0, top - waterTableDepth) * gammaWater;
    const poreBottom = Math.max(0, bottom - waterTableDepth) * gammaWater;
    rows.push({
      index: i,
      name: layer.name ?? "layer " + (i + 1),
      top,
      bottom,
      thickness,
      unitWeight: gamma,
      totalStressTop: totalAtTop,
      totalStressBottom: totalAtBottom,
      porePressureTop: poreTop,
      porePressureBottom: poreBottom,
      effectiveStressTop: totalAtTop - poreTop,
      effectiveStressBottom: totalAtBottom - poreBottom,
      effectiveStressMid: (totalAtTop + totalAtBottom) / 2 - (poreTop + poreBottom) / 2,
    });
    top = bottom;
    totalAtTop = totalAtBottom;
  }
  return rows;
}
export function overconsolidationRatio(input) {
  requireObject(input, "input");
  const pc = requirePositive(input.preconsolidationStress, "preconsolidationStress");
  const sigma = requirePositive(input.currentEffectiveStress, "currentEffectiveStress");
  return pc / sigma;
}
export function stressHistoryDescription(ocr) {
  requirePositive(ocr, "ocr");
  if (ocr < 0.95) {
    return "underconsolidated";
  }
  if (ocr <= 1.05) {
    return "normally consolidated";
  }
  if (ocr < 4) {
    return "lightly overconsolidated";
  }
  return "heavily overconsolidated";
}
export function k0Jaky(phiDeg) {
  requireRange(phiDeg, "phiDeg", 0, 60);
  return 1 - sinDeg(phiDeg);
}
export function k0Overconsolidated(input) {
  requireObject(input, "input");
  const phi = requireRange(input.phiDeg, "phiDeg", 0, 60);
  const ocr = requirePositive(input.ocr, "ocr");
  const k0nc = k0Jaky(phi);
  return k0nc * ocr ** sinDeg(phi);
}
export function horizontalEffectiveStress(input) {
  requireObject(input, "input");
  const vertical = requireNonNegative(input.verticalEffectiveStress, "verticalEffectiveStress");
  const k0 = input.k0 ?? k0Jaky(input.phiDeg ?? 30);
  requireNonNegative(k0, "k0");
  return k0 * vertical;
}
export function boussinesqPointLoad(input) {
  requireObject(input, "input");
  const load = requireFinite(input.load, "load");
  const z = requirePositive(input.depth, "depth");
  const r = requireNonNegative(input.radialDistance ?? 0, "radialDistance");
  const denominator = 1 + (r / z) ** 2;
  const influence = 3 / (2 * Math.PI) / denominator ** 2.5;
  return { deltaSigmaZ: influence * load / (z * z), influence };
}
export function westergaardPointLoad(input) {
  requireObject(input, "input");
  const load = requireFinite(input.load, "load");
  const z = requirePositive(input.depth, "depth");
  const r = requireNonNegative(input.radialDistance ?? 0, "radialDistance");
  const nu = requireRange(input.poissonRatio ?? 0, "poissonRatio", 0, 0.5);
  const eta = Math.sqrt((1 - 2 * nu) / (2 - 2 * nu));
  const ratio = r / (eta * z);
  const influence = eta / (Math.PI * (1 + ratio * ratio) ** 1.5);
  return { deltaSigmaZ: influence * load / (z * z), influence, eta };
}
export function lineLoadStress(input) {
  requireObject(input, "input");
  const q = requireFinite(input.loadPerLength, "loadPerLength");
  const z = requirePositive(input.depth, "depth");
  const x = requireFinite(input.offset ?? 0, "offset");
  const denom = (x * x + z * z) ** 2;
  const deltaZ = 2 * q / Math.PI * z ** 3 / denom;
  const deltaX = 2 * q / Math.PI * x * x * z / denom;
  const tauXZ = 2 * q / Math.PI * x * z * z / denom;
  return { deltaSigmaZ: deltaZ, deltaSigmaX: deltaX, tauXZ };
}
export function stripLoadStress(input) {
  requireObject(input, "input");
  const q = requireFinite(input.pressure, "pressure");
  const width = requirePositive(input.width, "width");
  const z = requirePositive(input.depth, "depth");
  const x = requireFinite(input.offset ?? 0, "offset");
  const alpha1 = Math.atan2(x + width / 2, z);
  const alpha2 = Math.atan2(x - width / 2, z);
  const beta = alpha1 - alpha2;
  const deltaZ = q / Math.PI * (beta + Math.sin(beta) * Math.cos(alpha1 + alpha2));
  const deltaX = q / Math.PI * (beta - Math.sin(beta) * Math.cos(alpha1 + alpha2));
  const tau = q / Math.PI * Math.sin(beta) * Math.sin(alpha1 + alpha2);
  return { deltaSigmaZ: deltaZ, deltaSigmaX: deltaX, tauXZ: tau, betaDeg: beta * 180 / Math.PI };
}
export function rectangularCornerInfluence(m, n) {
  requirePositive(m, "m");
  requirePositive(n, "n");
  const m2 = m * m;
  const n2 = n * n;
  const sum = m2 + n2 + 1;
  const sqrtTerm = Math.sqrt(sum);
  const term1 = 2 * m * n * sqrtTerm / (sum + m2 * n2);
  const term2 = (m2 + n2 + 2) / sum;
  let term3 = 2 * m * n * sqrtTerm / (sum - m2 * n2);
  let atanTerm = Math.atan(term3);
  if (sum - m2 * n2 < 0) {
    atanTerm += Math.PI;
  }
  const influence = (term1 * term2 + atanTerm) / (4 * Math.PI);
  return clamp(influence, 0, 0.25);
}
export function rectangularLoadStress(input) {
  requireObject(input, "input");
  const q = requireFinite(input.pressure, "pressure");
  const length = requirePositive(input.length, "length");
  const width = requirePositive(input.width, "width");
  const z = requirePositive(input.depth, "depth");
  const position = input.position ?? "center";
  let influence;
  if (position === "corner") {
    influence = rectangularCornerInfluence(length / z, width / z);
  } else if (position === "center") {
    influence = 4 * rectangularCornerInfluence(length / (2 * z), width / (2 * z));
  } else if (position === "edge") {
    influence = 2 * rectangularCornerInfluence(length / (2 * z), width / z);
  } else {
    throw new RangeError("position must be corner, center or edge");
  }
  return { deltaSigmaZ: q * influence, influence };
}
export function rectangularLoadAtPoint(input) {
  requireObject(input, "input");
  const q = requireFinite(input.pressure, "pressure");
  const length = requirePositive(input.length, "length");
  const width = requirePositive(input.width, "width");
  const z = requirePositive(input.depth, "depth");
  const x = requireFinite(input.x ?? length / 2, "x");
  const y = requireFinite(input.y ?? width / 2, "y");
  const corners = [
    [x, y],
    [length - x, y],
    [x, width - y],
    [length - x, width - y],
  ];
  let influence = 0;
  for (const [a, b] of corners) {
    if (a > 0 && b > 0) {
      influence += rectangularCornerInfluence(a / z, b / z);
    }
  }
  if (x < 0 || x > length || y < 0 || y > width) {
    const big = rectangularCornerInfluence(Math.max(length, Math.abs(x)) / z, Math.max(width, Math.abs(y)) / z);
    influence = Math.min(influence, big);
  }
  return { deltaSigmaZ: q * influence, influence };
}
export function circularLoadStress(input) {
  requireObject(input, "input");
  const q = requireFinite(input.pressure, "pressure");
  const radius = requirePositive(input.radius, "radius");
  const z = requirePositive(input.depth, "depth");
  const ratio = z / radius;
  const influence = 1 - 1 / (1 + 1 / (ratio * ratio)) ** 1.5;
  return { deltaSigmaZ: q * influence, influence };
}
export function twoToOneStress(input) {
  requireObject(input, "input");
  const q = requireFinite(input.pressure, "pressure");
  const length = requirePositive(input.length, "length");
  const width = requirePositive(input.width, "width");
  const z = requireNonNegative(input.depth, "depth");
  const area0 = length * width;
  const areaZ = (length + z) * (width + z);
  const delta = q * area0 / areaZ;
  return { deltaSigmaZ: delta, influence: area0 / areaZ, spreadLength: length + z, spreadWidth: width + z };
}
export function embankmentStress(input) {
  requireObject(input, "input");
  const q = requireFinite(input.pressure, "pressure");
  const topWidth = requirePositive(input.topWidth, "topWidth");
  const sideSlope = requirePositive(input.sideSlopeRatio ?? 1.5, "sideSlopeRatio");
  const height = requirePositive(input.height, "height");
  const z = requirePositive(input.depth, "depth");
  const offset = requireFinite(input.offset ?? 0, "offset");
  const baseHalf = topWidth / 2 + sideSlope * height;
  const segments = 200;
  let influence = 0;
  const dx = 2 * baseHalf / segments;
  for (let i = 0; i < segments; i++) {
    const xc = -baseHalf + (i + 0.5) * dx;
    const distFromCenter = Math.abs(xc);
    let localQ = q;
    if (distFromCenter > topWidth / 2) {
      const frac = 1 - (distFromCenter - topWidth / 2) / (sideSlope * height);
      localQ = q * clamp(frac, 0, 1);
    }
    const strip = stripLoadStress({ pressure: localQ, width: dx, depth: z, offset: offset - xc });
    influence += strip.deltaSigmaZ / (q || 1);
  }
  return { deltaSigmaZ: q * influence, influence, baseWidth: 2 * baseHalf };
}
export function mohrCircle(input) {
  requireObject(input, "input");
  const sx = requireFinite(input.sigmaX, "sigmaX");
  const sy = requireFinite(input.sigmaY, "sigmaY");
  const tau = requireFinite(input.tauXY ?? 0, "tauXY");
  const center = (sx + sy) / 2;
  const radius = Math.sqrt(((sx - sy) / 2) ** 2 + tau * tau);
  const sigma1 = center + radius;
  const sigma3 = center - radius;
  const thetaP = 0.5 * Math.atan2(2 * tau, sx - sy) * 180 / Math.PI;
  return { center, radius, sigma1, sigma3, maxShear: radius, principalAngleDeg: thetaP };
}
export function stressOnPlane(input) {
  requireObject(input, "input");
  const sx = requireFinite(input.sigmaX, "sigmaX");
  const sy = requireFinite(input.sigmaY, "sigmaY");
  const tau = requireFinite(input.tauXY ?? 0, "tauXY");
  const theta = requireFinite(input.thetaDeg, "thetaDeg");
  const avg = (sx + sy) / 2;
  const diff = (sx - sy) / 2;
  const sigma = avg + diff * cosDeg(2 * theta) + tau * sinDeg(2 * theta);
  const shear = -diff * sinDeg(2 * theta) + tau * cosDeg(2 * theta);
  return { normalStress: sigma, shearStress: shear };
}
export function mohrCoulombStrength(input) {
  requireObject(input, "input");
  const cohesion = requireNonNegative(input.cohesion ?? 0, "cohesion");
  const sigma = requireFinite(input.normalEffectiveStress, "normalEffectiveStress");
  const phi = requireRange(input.phiDeg ?? 0, "phiDeg", 0, 60);
  return cohesion + sigma * tanDeg(phi);
}
export function triaxialPhiFromPrincipal(input) {
  requireObject(input, "input");
  const s1 = requirePositive(input.sigma1, "sigma1");
  const s3 = requireNonNegative(input.sigma3, "sigma3");
  const cohesion = requireNonNegative(input.cohesion ?? 0, "cohesion");
  if (cohesion === 0) {
    const sinPhi = (s1 - s3) / (s1 + s3);
    return Math.asin(clamp(sinPhi, -1, 1)) * 180 / Math.PI;
  }
  const fn = (phi) => s3 * (1 + sinDeg(phi)) / (1 - sinDeg(phi)) + 2 * cohesion * cosDeg(phi) / (1 - sinDeg(phi)) - s1;
  let low = 0;
  let high = 59;
  if (fn(low) * fn(high) > 0) {
    throw new RangeError("cannot solve phi from principal stresses");
  }
  for (let i = 0; i < 80; i++) {
    const mid = (low + high) / 2;
    if (fn(low) * fn(mid) <= 0) {
      high = mid;
    } else {
      low = mid;
    }
  }
  return (low + high) / 2;
}
export function principalStressAtFailure(input) {
  requireObject(input, "input");
  const s3 = requireNonNegative(input.sigma3, "sigma3");
  const phi = requireRange(input.phiDeg, "phiDeg", 0, 60);
  const cohesion = requireNonNegative(input.cohesion ?? 0, "cohesion");
  const kp = (1 + sinDeg(phi)) / (1 - sinDeg(phi));
  const sigma1 = s3 * kp + 2 * cohesion * Math.sqrt(kp);
  return { sigma1, kp, deviator: sigma1 - s3 };
}
export function stressPathParameters(input) {
  requireObject(input, "input");
  const s1 = requireFinite(input.sigma1, "sigma1");
  const s3 = requireFinite(input.sigma3, "sigma3");
  const p = (s1 + 2 * s3) / 3;
  const q = s1 - s3;
  const s = (s1 + s3) / 2;
  const t = (s1 - s3) / 2;
  return { p, q, s, t, stressRatio: p === 0 ? Infinity : q / p };
}
export function criticalStateM(phiDeg) {
  requireRange(phiDeg, "phiDeg", 0, 60);
  const s = sinDeg(phiDeg);
  return 6 * s / (3 - s);
}
export function porePressureParameterB(input) {
  requireObject(input, "input");
  const dSigma = requireFinite(input.deltaTotalStress, "deltaTotalStress");
  const dU = requireFinite(input.deltaPorePressure, "deltaPorePressure");
  requirePositive(Math.abs(dSigma), "deltaTotalStress");
  return dU / dSigma;
}
export function skemptonPorePressure(input) {
  requireObject(input, "input");
  const b = requireRange(input.b ?? 1, "b", 0, 1.2);
  const a = requireFinite(input.a ?? 0.5, "a");
  const dS3 = requireFinite(input.deltaSigma3, "deltaSigma3");
  const dS1 = requireFinite(input.deltaSigma1, "deltaSigma1");
  return b * (dS3 + a * (dS1 - dS3));
}
export function boussinesqProfile(input) {
  requireObject(input, "input");
  const depths = requireArray(input.depths, "depths", 1);
  return depths.map((depth) => ({ depth, ...boussinesqPointLoad({ load: input.load, depth, radialDistance: input.radialDistance ?? 0 }) }));
}
export function rectangularStressProfile(input) {
  requireObject(input, "input");
  const depths = requireArray(input.depths, "depths", 1);
  return depths.map((depth) => ({ depth, ...rectangularLoadStress({ pressure: input.pressure, length: input.length, width: input.width, depth, position: input.position }) }));
}
export function averageStressIncrease(input) {
  requireObject(input, "input");
  const top = requireNonNegative(input.topDepth, "topDepth");
  const bottom = requirePositive(input.bottomDepth, "bottomDepth");
  if (bottom <= top) {
    throw new RangeError("bottomDepth must exceed topDepth");
  }
  const steps = Math.max(3, Math.floor(input.steps ?? 21));
  let total = 0;
  for (let i = 0; i < steps; i++) {
    const depth = top + (bottom - top) * i / (steps - 1);
    const weight = i === 0 || i === steps - 1 ? 0.5 : 1;
    const stress = rectangularLoadStress({ pressure: input.pressure, length: input.length, width: input.width, depth: Math.max(depth, 0.01), position: input.position ?? "center" });
    total += weight * stress.deltaSigmaZ;
  }
  return total / (steps - 1);
}
export function newmarkInfluenceValue(segments = 20) {
  requirePositive(segments, "segments");
  return 1 / segments;
}
export function stressBulbDepth(input) {
  requireObject(input, "input");
  const width = requirePositive(input.width, "width");
  const ratio = requireRange(input.stressRatio ?? 0.1, "stressRatio", 0.01, 0.9);
  const length = input.length ?? width;
  let low = 0.01;
  let high = 20 * Math.max(width, length);
  for (let i = 0; i < 80; i++) {
    const mid = (low + high) / 2;
    const influence = rectangularLoadStress({ pressure: 1, length, width, depth: mid, position: "center" }).influence;
    if (influence > ratio) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return (low + high) / 2;
}
