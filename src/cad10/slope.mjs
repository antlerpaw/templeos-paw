import { requireFinite, requireNonNegative, requirePositive, requireRange, requireArray, requireObject, sinDeg, cosDeg, tanDeg, clamp } from "./core.mjs";
export function infiniteSlopeFS(input) {
  requireObject(input, "input");
  const beta = requireRange(input.slopeAngleDeg, "slopeAngleDeg", 0.1, 89);
  const depth = requirePositive(input.depth, "depth");
  const gamma = requirePositive(input.unitWeight, "unitWeight");
  const cohesion = requireNonNegative(input.cohesion ?? 0, "cohesion");
  const phi = requireRange(input.phiDeg ?? 0, "phiDeg", 0, 60);
  const porePressure = requireNonNegative(input.porePressure ?? 0, "porePressure");
  const kh = requireRange(input.kh ?? 0, "kh", 0, 1);
  const cosBeta = cosDeg(beta);
  const sinBeta = sinDeg(beta);
  const normalStress = gamma * depth * cosBeta * cosBeta - kh * gamma * depth * sinBeta * cosBeta;
  const drivingStress = gamma * depth * sinBeta * cosBeta + kh * gamma * depth * cosBeta * cosBeta;
  const resistingStress = cohesion + Math.max(0, normalStress - porePressure) * tanDeg(phi);
  return { factorOfSafety: drivingStress === 0 ? Infinity : resistingStress / drivingStress, normalStress, drivingStress, resistingStress };
}
export function infiniteSlopeCriticalDepth(input) {
  requireObject(input, "input");
  const beta = requireRange(input.slopeAngleDeg, "slopeAngleDeg", 0.1, 89);
  const gamma = requirePositive(input.unitWeight, "unitWeight");
  const cohesion = requireNonNegative(input.cohesion ?? 0, "cohesion");
  const phi = requireRange(input.phiDeg ?? 0, "phiDeg", 0, 60);
  const poreRatio = requireRange(input.porePressureRatio ?? 0, "porePressureRatio", 0, 1);
  const denominator = gamma * cosDeg(beta) ** 2 * (tanDeg(beta) - (1 - poreRatio) * tanDeg(phi));
  if (denominator <= 0) {
    return { criticalDepth: Infinity, stableAtAllDepths: true };
  }
  return { criticalDepth: cohesion / denominator, stableAtAllDepths: false };
}
export function planarSlipFS(input) {
  requireObject(input, "input");
  const weight = requirePositive(input.weight, "weight");
  const planeAngle = requireRange(input.planeAngleDeg, "planeAngleDeg", 0.1, 89);
  const planeLength = requirePositive(input.planeLength, "planeLength");
  const cohesion = requireNonNegative(input.cohesion ?? 0, "cohesion");
  const phi = requireRange(input.phiDeg ?? 0, "phiDeg", 0, 60);
  const poreForce = requireNonNegative(input.poreWaterForce ?? 0, "poreWaterForce");
  const kh = requireRange(input.kh ?? 0, "kh", 0, 1);
  const normalForce = weight * cosDeg(planeAngle) - kh * weight * sinDeg(planeAngle) - poreForce;
  const drivingForce = weight * sinDeg(planeAngle) + kh * weight * cosDeg(planeAngle);
  const resistingForce = cohesion * planeLength + Math.max(0, normalForce) * tanDeg(phi);
  return { factorOfSafety: drivingForce === 0 ? Infinity : resistingForce / drivingForce, normalForce, drivingForce, resistingForce };
}
export function taylorStabilityNumber(input) {
  requireObject(input, "input");
  const beta = requireRange(input.slopeAngleDeg, "slopeAngleDeg", 5, 90);
  const phi = requireRange(input.phiDeg ?? 0, "phiDeg", 0, 45);
  const table = [
    { beta: 15, ns: 0.08 },
    { beta: 30, ns: 0.12 },
    { beta: 45, ns: 0.16 },
    { beta: 60, ns: 0.19 },
    { beta: 75, ns: 0.21 },
    { beta: 90, ns: 0.26 },
  ];
  let ns = table[table.length - 1].ns;
  for (let i = 1; i < table.length; i++) {
    if (beta <= table[i].beta) {
      const t = (beta - table[i - 1].beta) / (table[i].beta - table[i - 1].beta);
      ns = table[i - 1].ns + t * (table[i].ns - table[i - 1].ns);
      break;
    }
  }
  const phiReduction = clamp(1 - phi / 60, 0.35, 1);
  return ns * phiReduction;
}
export function criticalHeightTaylor(input) {
  requireObject(input, "input");
  const cohesion = requireNonNegative(input.cohesion, "cohesion");
  const gamma = requirePositive(input.unitWeight, "unitWeight");
  const ns = input.stabilityNumber ?? taylorStabilityNumber(input);
  requirePositive(ns, "stabilityNumber");
  const factor = requirePositive(input.factorOfSafety ?? 1, "factorOfSafety");
  return cohesion / (gamma * ns * factor);
}
export function normalizeSlice(slice, index) {
  requireObject(slice, "slice");
  const width = requirePositive(slice.width, "slice.width");
  const weight = slice.weight ?? requirePositive(slice.unitWeight, "slice.unitWeight") * requirePositive(slice.height, "slice.height") * width;
  requireNonNegative(weight, "slice.weight");
  const alpha = requireRange(slice.alphaDeg, "slice.alphaDeg", -80, 80);
  const cohesion = requireNonNegative(slice.cohesion ?? 0, "slice.cohesion");
  const phi = requireRange(slice.phiDeg ?? 0, "slice.phiDeg", 0, 60);
  const porePressure = requireNonNegative(slice.porePressure ?? 0, "slice.porePressure");
  const baseLength = slice.baseLength ?? width / Math.max(cosDeg(alpha), 0.05);
  requirePositive(baseLength, "slice.baseLength");
  return { index, width, weight, alphaDeg: alpha, cohesion, phiDeg: phi, porePressure, baseLength, x: slice.x ?? index * width, topY: slice.topY ?? 0, baseY: slice.baseY ?? 0 };
}
export function felleniusFS(slicesInput, options = {}) {
  const slices = requireArray(slicesInput, "slices", 1).map((slice, i) => normalizeSlice(slice, i));
  const kh = requireRange(options.kh ?? 0, "kh", 0, 1);
  let resisting = 0;
  let driving = 0;
  const details = [];
  for (const slice of slices) {
    const normal = slice.weight * cosDeg(slice.alphaDeg) - kh * slice.weight * sinDeg(slice.alphaDeg);
    const poreForce = slice.porePressure * slice.baseLength;
    const effectiveNormal = Math.max(0, normal - poreForce);
    const sliceResisting = slice.cohesion * slice.baseLength + effectiveNormal * tanDeg(slice.phiDeg);
    const sliceDriving = slice.weight * sinDeg(slice.alphaDeg) + kh * slice.weight * cosDeg(slice.alphaDeg);
    resisting += sliceResisting;
    driving += sliceDriving;
    details.push({ ...slice, normalForce: normal, poreForce, effectiveNormal, resisting: sliceResisting, driving: sliceDriving });
  }
  if (driving <= 0) {
    throw new RangeError("driving force must be positive");
  }
  return { factorOfSafety: resisting / driving, resisting, driving, method: "Fellenius", slices: details };
}
export function bishopSimplifiedFS(slicesInput, options = {}) {
  const slices = requireArray(slicesInput, "slices", 1).map((slice, i) => normalizeSlice(slice, i));
  const kh = requireRange(options.kh ?? 0, "kh", 0, 1);
  const tolerance = requirePositive(options.tolerance ?? 1e-7, "tolerance");
  const maxIterations = Math.floor(options.maxIterations ?? 100);
  let fs = options.initialFS ?? felleniusFS(slicesInput, options).factorOfSafety;
  if (!Number.isFinite(fs) || fs <= 0) {
    fs = 1;
  }
  let driving = 0;
  for (const slice of slices) {
    driving += slice.weight * sinDeg(slice.alphaDeg) + kh * slice.weight * cosDeg(slice.alphaDeg);
  }
  if (driving <= 0) {
    throw new RangeError("driving force must be positive");
  }
  let iterations = 0;
  let converged = false;
  let details = [];
  for (let iter = 0; iter < maxIterations; iter++) {
    iterations = iter + 1;
    let resisting = 0;
    details = [];
    for (const slice of slices) {
      const tanPhi = tanDeg(slice.phiDeg);
      const mAlpha = cosDeg(slice.alphaDeg) + sinDeg(slice.alphaDeg) * tanPhi / fs;
      if (mAlpha <= 0.05) {
        throw new RangeError("Bishop m-alpha too small for slice " + slice.index);
      }
      const numerator = slice.cohesion * slice.width + (slice.weight - slice.porePressure * slice.width - kh * slice.weight * tanDeg(slice.alphaDeg)) * tanPhi;
      const contribution = numerator / mAlpha;
      resisting += contribution;
      details.push({ ...slice, mAlpha, resisting: contribution, driving: slice.weight * sinDeg(slice.alphaDeg) });
    }
    const newFs = resisting / driving;
    if (Math.abs(newFs - fs) < tolerance) {
      fs = newFs;
      converged = true;
      break;
    }
    fs = newFs;
  }
  return { factorOfSafety: fs, driving, method: "Bishop simplified", iterations, converged, slices: details };
}
export function janbuSimplifiedFS(slicesInput, options = {}) {
  const bishop = bishopSimplifiedFS(slicesInput, options);
  const correction = requireRange(options.correctionFactor ?? 1.05, "correctionFactor", 1, 1.2);
  return { factorOfSafety: bishop.factorOfSafety * correction, method: "Janbu simplified corrected", correctionFactor: correction, bishopFS: bishop.factorOfSafety, slices: bishop.slices };
}
export function slopeGeometry(input) {
  requireObject(input, "input");
  const height = requirePositive(input.height, "height");
  const angle = requireRange(input.slopeAngleDeg, "slopeAngleDeg", 5, 89);
  const crestWidth = requireNonNegative(input.crestWidth ?? height, "crestWidth");
  const toeWidth = requireNonNegative(input.toeWidth ?? height, "toeWidth");
  const run = height / tanDeg(angle);
  const points = [
    { x: -toeWidth, y: 0 },
    { x: 0, y: 0 },
    { x: run, y: height },
    { x: run + crestWidth, y: height },
  ];
  return { height, slopeAngleDeg: angle, run, crestX: run, points };
}
export function groundSurfaceY(geometry, x) {
  requireObject(geometry, "geometry");
  requireFinite(x, "x");
  const points = geometry.points;
  if (x <= points[0].x) {
    return points[0].y;
  }
  for (let i = 1; i < points.length; i++) {
    if (x <= points[i].x) {
      const x0 = points[i - 1].x;
      const x1 = points[i].x;
      const y0 = points[i - 1].y;
      const y1 = points[i].y;
      if (x1 === x0) {
        return y1;
      }
      return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
    }
  }
  return points[points.length - 1].y;
}
export function circularSlipSlices(input) {
  requireObject(input, "input");
  const geometry = input.geometry ?? slopeGeometry(input);
  const centerX = requireFinite(input.centerX, "centerX");
  const centerY = requireFinite(input.centerY, "centerY");
  const radius = requirePositive(input.radius, "radius");
  const sliceCount = Math.max(3, Math.floor(input.sliceCount ?? 20));
  const gamma = requirePositive(input.unitWeight, "unitWeight");
  const cohesion = requireNonNegative(input.cohesion ?? 0, "cohesion");
  const phi = requireRange(input.phiDeg ?? 0, "phiDeg", 0, 60);
  const waterTableY = input.waterTableY ?? -1e9;
  const gammaWater = input.gammaWater ?? 9.81;
  const ru = requireRange(input.porePressureRatio ?? 0, "porePressureRatio", 0, 1);
  const xStart = centerX - radius;
  const xEnd = centerX + radius;
  const width = (xEnd - xStart) / sliceCount;
  const slices = [];
  for (let i = 0; i < sliceCount; i++) {
    const xMid = xStart + (i + 0.5) * width;
    const dx = xMid - centerX;
    const under = radius * radius - dx * dx;
    if (under <= 0) {
      continue;
    }
    const baseY = centerY - Math.sqrt(under);
    const topY = groundSurfaceY(geometry, xMid);
    const height = topY - baseY;
    if (height <= 0.01) {
      continue;
    }
    const alphaDeg = Math.asin(clamp(dx / radius, -1, 1)) * 180 / Math.PI;
    const weight = gamma * height * width;
    let porePressure = ru * gamma * height;
    if (baseY < waterTableY) {
      porePressure = Math.max(porePressure, (waterTableY - baseY) * gammaWater);
    }
    slices.push({ x: xMid, width, height, weight, alphaDeg, cohesion, phiDeg: phi, porePressure, topY, baseY });
  }
  if (slices.length < 3) {
    throw new RangeError("slip circle does not intersect slope enough");
  }
  return { geometry, centerX, centerY, radius, slices };
}
export function circularSlopeFS(input) {
  const generated = circularSlipSlices(input);
  const method = input.method ?? "bishop";
  let result;
  if (method === "fellenius") {
    result = felleniusFS(generated.slices, input);
  } else if (method === "janbu") {
    result = janbuSimplifiedFS(generated.slices, input);
  } else {
    result = bishopSimplifiedFS(generated.slices, input);
  }
  return { ...result, geometry: generated.geometry, centerX: generated.centerX, centerY: generated.centerY, radius: generated.radius, sliceCount: generated.slices.length };
}
export function searchCriticalCircle(input) {
  requireObject(input, "input");
  const geometry = input.geometry ?? slopeGeometry(input);
  const height = geometry.height;
  const centerXs = input.centerXs ?? rangeValues(-0.2 * height, geometry.crestX + 0.6 * height, input.gridStepsX ?? 7);
  const centerYs = input.centerYs ?? rangeValues(0.6 * height, 2.2 * height, input.gridStepsY ?? 7);
  const radii = input.radii ?? rangeValues(0.8 * height, 2.8 * height, input.gridStepsR ?? 9);
  let best = null;
  let evaluated = 0;
  let skipped = 0;
  for (const centerX of centerXs) {
    for (const centerY of centerYs) {
      for (const radius of radii) {
        try {
          const result = circularSlopeFS({ ...input, geometry, centerX, centerY, radius, sliceCount: input.sliceCount ?? 16 });
          evaluated += 1;
          if (result.factorOfSafety > 0.05 && result.factorOfSafety < 10) {
            if (best === null || result.factorOfSafety < best.factorOfSafety) {
              best = result;
            }
          }
        } catch (error) {
          skipped += 1;
        }
      }
    }
  }
  if (best === null) {
    throw new RangeError("no valid slip circle found in search grid");
  }
  return { ...best, evaluated, skipped };
}
export function rangeValues(start, end, steps) {
  requireFinite(start, "start");
  requireFinite(end, "end");
  const count = Math.max(2, Math.floor(steps));
  const values = [];
  for (let i = 0; i < count; i++) {
    values.push(start + (end - start) * i / (count - 1));
  }
  return values;
}
export function wedgeStabilityFS(input) {
  requireObject(input, "input");
  const weight = requirePositive(input.weight, "weight");
  const planeA = requireRange(input.planeAAngleDeg, "planeAAngleDeg", 0, 89);
  const planeB = requireRange(input.planeBAngleDeg, "planeBAngleDeg", 0, 89);
  const cohesionA = requireNonNegative(input.cohesionA ?? 0, "cohesionA");
  const cohesionB = requireNonNegative(input.cohesionB ?? 0, "cohesionB");
  const lengthA = requirePositive(input.lengthA, "lengthA");
  const lengthB = requirePositive(input.lengthB, "lengthB");
  const phiA = requireRange(input.phiADeg ?? 0, "phiADeg", 0, 60);
  const phiB = requireRange(input.phiBDeg ?? 0, "phiBDeg", 0, 60);
  const avgAngle = (planeA + planeB) / 2;
  const normalA = weight * cosDeg(planeA) * 0.5;
  const normalB = weight * cosDeg(planeB) * 0.5;
  const resisting = cohesionA * lengthA + cohesionB * lengthB + normalA * tanDeg(phiA) + normalB * tanDeg(phiB);
  const driving = weight * sinDeg(avgAngle);
  return { factorOfSafety: driving === 0 ? Infinity : resisting / driving, resisting, driving };
}
export function seismicYieldAcceleration(input) {
  requireObject(input, "input");
  const beta = requireRange(input.slopeAngleDeg, "slopeAngleDeg", 0.1, 89);
  const phi = requireRange(input.phiDeg, "phiDeg", 0, 60);
  const cohesionTerm = requireNonNegative(input.cohesionTerm ?? 0, "cohesionTerm");
  const ky = tanDeg(phi - beta) + cohesionTerm;
  return { ky: Math.max(0, ky), stableStatically: phi > beta || cohesionTerm > 0 };
}
export function newmarkDisplacement(input) {
  requireObject(input, "input");
  const pga = requirePositive(input.pga, "pga");
  const ky = requireNonNegative(input.ky, "ky");
  if (ky >= pga) {
    return { displacement: 0, ratio: ky / pga };
  }
  const ratio = ky / pga;
  const logD = 0.215 + Math.log10((1 - ratio) ** 2.341) + Math.log10(ratio ** -1.438);
  return { displacement: 10 ** logD / 100, displacementCm: 10 ** logD, ratio };
}
export function slopeClassification(fs) {
  requirePositive(fs, "fs");
  if (fs < 1) {
    return "unstable";
  }
  if (fs < 1.25) {
    return "marginal";
  }
  if (fs < 1.5) {
    return "acceptable for temporary works";
  }
  return "acceptable for permanent works";
}
