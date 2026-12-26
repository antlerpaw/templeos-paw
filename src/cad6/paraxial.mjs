import { refractiveIndex, WAVELENGTHS } from './glass.mjs';
import { curvature, surfaceVertexZ, stopIndex } from './surface.mjs';
import { mediumIndexBefore, mediumIndexAfter, entrancePupilRadius } from './trace.mjs';
export function mat2Identity() {
  return [[1, 0], [0, 1]];
}
export function mat2Mul(A, B) {
  return [
    [A[0][0] * B[0][0] + A[0][1] * B[1][0], A[0][0] * B[0][1] + A[0][1] * B[1][1]],
    [A[1][0] * B[0][0] + A[1][1] * B[1][0], A[1][0] * B[0][1] + A[1][1] * B[1][1]],
  ];
}
export function mat2Vec(A, v) {
  return [A[0][0] * v[0] + A[0][1] * v[1], A[1][0] * v[0] + A[1][1] * v[1]];
}
export function mat2Det(A) {
  return A[0][0] * A[1][1] - A[0][1] * A[1][0];
}
export function transferMatrix(distance, n = 1) {
  return [[1, distance / n], [0, 1]];
}
export function refractionMatrix(power) {
  return [[1, 0], [-power, 1]];
}
export function thinLensMatrix(focalLength) {
  return refractionMatrix(1 / focalLength);
}
export function mirrorMatrix(radius, n = 1) {
  const power = -2 * n * curvature(radius);
  return refractionMatrix(power);
}
export function surfacePowerParaxial(sys, index, wavelengthUm = WAVELENGTHS.d, directionSign = 1) {
  const surf = sys.surfaces[index];
  if (surf.type === 'reflect') {
    const n = mediumIndexBefore(sys, index, wavelengthUm);
    return -2 * n * curvature(surf.radius ?? Infinity) * directionSign;
  }
  const n1 = mediumIndexBefore(sys, index, wavelengthUm);
  const n2 = mediumIndexAfter(sys, index, wavelengthUm);
  return (n2 - n1) * curvature(surf.radius ?? Infinity);
}
export function elementMatrices(sys, wavelengthUm = WAVELENGTHS.d) {
  const elems = [];
  let directionSign = 1;
  for (let i = 0; i < sys.surfaces.length; i++) {
    const surf = sys.surfaces[i];
    const type = surf.type ?? 'refract';
    if (type === 'image' || type === 'object') continue;
    if (type !== 'stop' && type !== 'dummy') {
      const power = surfacePowerParaxial(sys, i, wavelengthUm, directionSign);
      elems.push({ kind: 'refraction', index: i, power, matrix: refractionMatrix(power) });
      if (type === 'reflect') directionSign = -directionSign;
    }
    const isLast = i === sys.surfaces.length - 1;
    const nextIsImage = !isLast && sys.surfaces[i + 1].type === 'image';
    if (!isLast && !nextIsImage) {
      const nAfter = type === 'reflect' ? mediumIndexBefore(sys, i, wavelengthUm) : mediumIndexAfter(sys, i, wavelengthUm);
      const rawD = surf.thickness || 0;
      const d = directionSign < 0 || type === 'reflect' ? Math.abs(rawD) : rawD;
      elems.push({ kind: 'transfer', index: i, distance: d, n: nAfter, matrix: transferMatrix(d, nAfter) });
    }
  }
  return elems;
}
export function systemMatrix(sys, wavelengthUm = WAVELENGTHS.d, opts = {}) {
  let M = mat2Identity();
  const elems = elementMatrices(sys, wavelengthUm);
  for (const e of elems) {
    if (opts.upToIndex != null && e.index > opts.upToIndex) continue;
    if (opts.fromIndex != null && e.index < opts.fromIndex) continue;
    M = mat2Mul(e.matrix, M);
  }
  return M;
}
export function paraxialTrace(sys, y0, nu0, wavelengthUm = WAVELENGTHS.d) {
  const rows = [];
  let y = y0;
  let nu = nu0;
  let n = refractiveIndex(sys.objectGlass ?? 'AIR', wavelengthUm);
  let directionSign = 1;
  const zs = surfaceVertexZ(sys);
  for (let i = 0; i < sys.surfaces.length; i++) {
    const surf = sys.surfaces[i];
    const type = surf.type ?? 'refract';
    const uBefore = nu / n;
    const row = { index: i, name: surf.name ?? '', type, z: zs[i], y, uBefore, nuBefore: nu, nBefore: n };
    if (type === 'image' || type === 'stop' || type === 'dummy' || type === 'object') {
      row.yAfter = y;
      row.uAfter = uBefore;
      row.nuAfter = nu;
      row.nAfter = n;
      row.power = 0;
    } else if (type === 'reflect') {
      const power = -2 * n * curvature(surf.radius ?? Infinity) * directionSign;
      directionSign = -directionSign;
      nu = nu - y * power;
      row.power = power;
      row.yAfter = y;
      row.uAfter = nu / n;
      row.nuAfter = nu;
      row.nAfter = n;
    } else {
      const nAfter = mediumIndexAfter(sys, i, wavelengthUm);
      const power = (nAfter - n) * curvature(surf.radius ?? Infinity);
      nu = nu - y * power;
      row.power = power;
      row.yAfter = y;
      row.uAfter = nu / nAfter;
      row.nuAfter = nu;
      row.nAfter = nAfter;
      n = nAfter;
    }
    rows.push(row);
    const isLast = i === sys.surfaces.length - 1;
    if (!isLast && sys.surfaces[i + 1].type !== 'image' && type !== 'image') {
      const rawD = surf.thickness || 0;
      const d = directionSign < 0 || type === 'reflect' ? Math.abs(rawD) : rawD;
      y = y + (d / n) * nu;
    }
  }
  return { rows, yFinal: y, nuFinal: nu, uFinal: nu / n, nFinal: n };
}
export function cardinalPoints(sys, wavelengthUm = WAVELENGTHS.d) {
  const M = systemMatrix(sys, wavelengthUm);
  const A = M[0][0];
  const B = M[0][1];
  const C = M[1][0];
  const D = M[1][1];
  const nObj = refractiveIndex(sys.objectGlass ?? 'AIR', wavelengthUm);
  const lastRefract = [...sys.surfaces].reverse().find((s) => s.type !== 'image');
  const nImg = lastRefract ? refractiveIndex(lastRefract.glass ?? 'AIR', wavelengthUm) : 1;
  const power = -C;
  const efl = power !== 0 ? nImg / power : Infinity;
  const fflFromFirst = power !== 0 ? (-nObj * D) / power : Infinity;
  const bflFromLast = power !== 0 ? (nImg * A) / power : Infinity;
  const zs = surfaceVertexZ(sys);
  const opticalSurfaces = sys.surfaces.map((s, i) => ({ s, i })).filter(({ s }) => s.type !== 'image');
  const zFirst = opticalSurfaces.length ? zs[opticalSurfaces[0].i] : 0;
  const zLast = opticalSurfaces.length ? zs[opticalSurfaces[opticalSurfaces.length - 1].i] : 0;
  const frontFocalZ = zFirst + fflFromFirst;
  const backFocalZ = zLast + bflFromLast;
  const frontPrincipalZ = frontFocalZ + (power !== 0 ? nObj / power : 0);
  const backPrincipalZ = backFocalZ - (power !== 0 ? nImg / power : 0);
  const frontNodalZ = frontPrincipalZ + (nImg - nObj) / (power || Infinity);
  const backNodalZ = backPrincipalZ + (nImg - nObj) / (power || Infinity);
  const imageSurfIdx = sys.surfaces.findIndex((s) => s.type === 'image');
  const imageZ = imageSurfIdx >= 0 ? zs[imageSurfIdx] : zLast + (lastRefract ? lastRefract.thickness || 0 : 0);
  return {
    matrix: M,
    A,
    B,
    C,
    D,
    determinant: mat2Det(M),
    power,
    powerDiopters: power * 1000,
    efl,
    effectiveFocalLength: efl,
    ffl: fflFromFirst,
    frontFocalLength: Math.abs(fflFromFirst),
    bfl: bflFromLast,
    backFocalLength: bflFromLast,
    frontFocalZ,
    backFocalZ,
    frontPrincipalZ,
    backPrincipalZ,
    frontNodalZ,
    backNodalZ,
    principalPlaneSeparation: backPrincipalZ - frontPrincipalZ,
    zFirst,
    zLast,
    imageZ,
    defocusFromBackFocal: imageZ - backFocalZ,
    nObject: nObj,
    nImage: nImg,
  };
}
export function effectiveFocalLength(sys, wavelengthUm = WAVELENGTHS.d) {
  return cardinalPoints(sys, wavelengthUm).efl;
}
export function backFocalLength(sys, wavelengthUm = WAVELENGTHS.d) {
  return cardinalPoints(sys, wavelengthUm).bfl;
}
export function frontFocalLength(sys, wavelengthUm = WAVELENGTHS.d) {
  return cardinalPoints(sys, wavelengthUm).ffl;
}
export function opticalPower(sys, wavelengthUm = WAVELENGTHS.d) {
  return cardinalPoints(sys, wavelengthUm).power;
}
export function imageDistanceForObject(sys, objectDistance, wavelengthUm = WAVELENGTHS.d) {
  const cp = cardinalPoints(sys, wavelengthUm);
  const nObj = cp.nObject;
  const nImg = cp.nImage;
  const phi = cp.power;
  if (phi === 0) return Infinity;
  if (!Number.isFinite(objectDistance)) return cp.bfl;
  const s = -(objectDistance + (cp.frontPrincipalZ - cp.zFirst));
  const denom = phi + nObj / s;
  if (denom === 0) return Infinity;
  const sPrime = nImg / denom;
  const fromLast = cp.backPrincipalZ + sPrime - cp.zLast;
  return fromLast;
}
export function magnification(sys, objectDistance, wavelengthUm = WAVELENGTHS.d) {
  const cp = cardinalPoints(sys, wavelengthUm);
  if (!Number.isFinite(objectDistance)) return 0;
  const s = -(objectDistance + (cp.frontPrincipalZ - cp.zFirst));
  const sPrime = imageDistanceForObject(sys, objectDistance, wavelengthUm) + cp.zLast - cp.backPrincipalZ;
  if (s === 0) return Infinity;
  return (cp.nObject * sPrime) / (cp.nImage * s);
}
export function angularMagnification(sys, objectDistance, wavelengthUm = WAVELENGTHS.d) {
  const m = magnification(sys, objectDistance, wavelengthUm);
  const cp = cardinalPoints(sys, wavelengthUm);
  if (m === 0) return Infinity;
  return cp.nObject / (cp.nImage * m);
}
export function longitudinalMagnification(sys, objectDistance, wavelengthUm = WAVELENGTHS.d) {
  const m = magnification(sys, objectDistance, wavelengthUm);
  const cp = cardinalPoints(sys, wavelengthUm);
  return (cp.nImage / cp.nObject) * m * m;
}
export function numericalAperture(sys, opts = {}) {
  const cp = cardinalPoints(sys, opts.wavelengthUm ?? WAVELENGTHS.d);
  const pupilR = opts.pupilRadius ?? entrancePupilRadius(sys);
  if (Number.isFinite(opts.objectDistance ?? sys.objectDistance)) {
    const s = opts.objectDistance ?? sys.objectDistance;
    return cp.nObject * Math.sin(Math.atan2(pupilR, s));
  }
  const fNumber = Math.abs(cp.efl) / (2 * pupilR);
  return cp.nImage / (2 * fNumber);
}
export function fNumber(sys, opts = {}) {
  const cp = cardinalPoints(sys, opts.wavelengthUm ?? WAVELENGTHS.d);
  const pupilR = opts.pupilRadius ?? entrancePupilRadius(sys);
  return Math.abs(cp.efl) / (2 * pupilR);
}
export function workingFNumber(sys, opts = {}) {
  const m = Math.abs(magnification(sys, opts.objectDistance ?? sys.objectDistance ?? Infinity, opts.wavelengthUm));
  const fn = fNumber(sys, opts);
  if (!Number.isFinite(m)) return fn;
  return fn * (1 + m);
}
export function entranceExitPupils(sys, wavelengthUm = WAVELENGTHS.d) {
  const si = stopIndex(sys);
  const zs = surfaceVertexZ(sys);
  if (si < 0) {
    return { entrance: null, exit: null, stopIndex: -1 };
  }
  const stopZ = zs[si];
  const stopR = sys.surfaces[si].semiDiameter;
  const frontSurfaces = sys.surfaces.slice(0, si);
  let entranceZ = stopZ;
  let entranceR = stopR;
  if (frontSurfaces.length) {
    const frontSys = { ...sys, surfaces: frontSurfaces };
    const Mfront = systemMatrix(frontSys, wavelengthUm);
    const gapToStop = frontSurfaces[frontSurfaces.length - 1].thickness || 0;
    const nGap = refractiveIndex(frontSurfaces[frontSurfaces.length - 1].glass ?? 'AIR', wavelengthUm);
    const M = mat2Mul(transferMatrix(gapToStop, nGap), Mfront);
    const A = M[0][0];
    const B = M[0][1];
    if (Math.abs(A) > 1e-14) {
      const s = -B / A;
      entranceZ = zs[0] - s;
      entranceR = Math.abs(stopR / A);
    }
  }
  const backSurfaces = sys.surfaces.slice(si + 1).filter((surf) => surf.type !== 'image');
  let exitZ = stopZ;
  let exitR = stopR;
  if (backSurfaces.length) {
    const backSys = { ...sys, surfaces: backSurfaces };
    const Mback = systemMatrix(backSys, wavelengthUm);
    const gapFromStop = sys.surfaces[si].thickness || 0;
    const nGap = refractiveIndex(sys.surfaces[si].glass ?? 'AIR', wavelengthUm);
    const M = mat2Mul(Mback, transferMatrix(gapFromStop, nGap));
    const B = M[0][1];
    const D = M[1][1];
    if (Math.abs(D) > 1e-14) {
      const sPrime = -B / D;
      const zBackLast = zs[si + backSurfaces.length];
      exitZ = zBackLast + sPrime;
      exitR = Math.abs(stopR / D);
    }
  }
  const cp = cardinalPoints(sys, wavelengthUm);
  return {
    stopIndex: si,
    stopZ,
    stopRadius: stopR,
    entrance: { z: entranceZ, radius: entranceR, diameter: 2 * entranceR },
    exit: { z: exitZ, radius: exitR, diameter: 2 * exitR },
    pupilMagnification: entranceR ? exitR / entranceR : NaN,
    chiefRayAngleDegAtImage: Math.abs(cp.imageZ - exitZ) > 0 ? (Math.atan2(exitR, Math.abs(cp.imageZ - exitZ)) * 180) / Math.PI : NaN,
  };
}
export function lagrangeInvariant(y, u, yBar, uBar, n = 1) {
  return n * (uBar * y - u * yBar);
}
export function etendue(areaMm2, solidAngleSr, n = 1) {
  return areaMm2 * solidAngleSr * n * n;
}
export function gaussianBeamRadius(w0, wavelengthUm, zMm, n = 1) {
  const lambdaMm = wavelengthUm / 1000 / n;
  const zR = (Math.PI * w0 * w0) / lambdaMm;
  return w0 * Math.sqrt(1 + (zMm / zR) ** 2);
}
export function rayleighRange(w0, wavelengthUm, n = 1) {
  const lambdaMm = wavelengthUm / 1000 / n;
  return (Math.PI * w0 * w0) / lambdaMm;
}
export function gaussianBeamThroughABCD(qIn, M) {
  const A = M[0][0];
  const B = M[0][1];
  const C = M[1][0];
  const D = M[1][1];
  const num = { re: A * qIn.re + B, im: A * qIn.im };
  const den = { re: C * qIn.re + D, im: C * qIn.im };
  const den2 = den.re ** 2 + den.im ** 2;
  return {
    re: (num.re * den.re + num.im * den.im) / den2,
    im: (num.im * den.re - num.re * den.im) / den2,
  };
}
export function beamWaistFromQ(q, wavelengthUm, n = 1) {
  const lambdaMm = wavelengthUm / 1000 / n;
  const invIm = q.im / (q.re ** 2 + q.im ** 2);
  const w = Math.sqrt(lambdaMm / (Math.PI * Math.abs(invIm)));
  return { w, radiusOfCurvature: (q.re ** 2 + q.im ** 2) / q.re, waistPosition: -q.re };
}
export function depthOfFocus(sys, wavelengthUm = WAVELENGTHS.d, opts = {}) {
  const fn = workingFNumber(sys, { ...opts, wavelengthUm });
  const lambdaMm = wavelengthUm / 1000;
  return 2 * lambdaMm * fn * fn;
}
export function depthOfField(sys, objectDistance, opts = {}) {
  const m = Math.abs(magnification(sys, objectDistance, opts.wavelengthUm));
  const dofFocus = depthOfFocus(sys, opts.wavelengthUm, { ...opts, objectDistance });
  if (m === 0) return Infinity;
  return dofFocus / (m * m);
}
export function hyperfocalDistance(sys, opts = {}) {
  const cp = cardinalPoints(sys, opts.wavelengthUm ?? WAVELENGTHS.d);
  const fn = fNumber(sys, opts);
  const coc = opts.circleOfConfusionMm ?? 0.03;
  return (cp.efl * cp.efl) / (fn * coc) + cp.efl;
}
export function petzvalSum(sys, wavelengthUm = WAVELENGTHS.d) {
  let sum = 0;
  let directionSign = 1;
  for (let i = 0; i < sys.surfaces.length; i++) {
    const surf = sys.surfaces[i];
    if (surf.type === 'image' || surf.type === 'stop' || surf.type === 'dummy') continue;
    const n1 = mediumIndexBefore(sys, i, wavelengthUm);
    const n2 = surf.type === 'reflect' ? n1 : mediumIndexAfter(sys, i, wavelengthUm);
    const phi = surfacePowerParaxial(sys, i, wavelengthUm, directionSign);
    if (surf.type === 'reflect') directionSign = -directionSign;
    sum += phi / (n1 * n2);
  }
  return sum;
}
export function petzvalRadius(sys, wavelengthUm = WAVELENGTHS.d) {
  const p = petzvalSum(sys, wavelengthUm);
  if (p === 0) return Infinity;
  const cp = cardinalPoints(sys, wavelengthUm);
  return -cp.nImage / p;
}
export function solveMarginalChief(sys, opts = {}) {
  const wavelengthUm = opts.wavelengthUm ?? WAVELENGTHS.d;
  const pupilR = opts.pupilRadius ?? entrancePupilRadius(sys);
  const fieldDeg = opts.fieldDeg ?? 5;
  const objectDistance = opts.objectDistance ?? sys.objectDistance ?? Infinity;
  const si = stopIndex(sys);
  const zs = surfaceVertexZ(sys);
  function traceBasis(y0, nu0) {
    return paraxialTrace(sys, y0, nu0, wavelengthUm);
  }
  function yAtStop(trace) {
    if (si >= 0 && trace.rows[si]) return trace.rows[si].y;
    return trace.rows.length ? trace.rows[0].y : 0;
  }
  const basisY = traceBasis(1, 0);
  const basisU = traceBasis(0, 1);
  let marginal;
  let chief;
  if (Number.isFinite(objectDistance)) {
    const objH = opts.objectHeight ?? 1;
    const nObj = refractiveIndex(sys.objectGlass ?? 'AIR', wavelengthUm);
    const yAtFirstFromObject = (nu0) => objH + (objectDistance / nObj) * nu0;
    void yAtFirstFromObject;
    const a11 = 1;
    const a12 = objectDistance / nObj;
    const b1 = -objH;
    const sY = yAtStop(basisY);
    const sU = yAtStop(basisU);
    const detM = a11 * sU - a12 * sY;
    const y0m = (b1 * sU - a12 * pupilR) / detM;
    const nu0m = (a11 * pupilR - b1 * sY) / detM;
    marginal = traceBasis(y0m, nu0m);
    const detC = a11 * sU - a12 * sY;
    const y0c = (b1 * sU - a12 * 0) / detC;
    const nu0c = (a11 * 0 - b1 * sY) / detC;
    chief = traceBasis(y0c, nu0c);
    void zs;
  } else {
    const uField = Math.tan((fieldDeg * Math.PI) / 180);
    const nObj = refractiveIndex(sys.objectGlass ?? 'AIR', wavelengthUm);
    marginal = traceBasis(pupilR, 0);
    const sY = yAtStop(basisY);
    const sU = yAtStop(basisU);
    if (Math.abs(sY) > 1e-12) {
      const y0c = (-sU * nObj * uField) / sY;
      chief = traceBasis(y0c, nObj * uField);
    } else {
      chief = traceBasis(0, nObj * uField);
    }
  }
  const H = marginal.rows.length && chief.rows.length
    ? lagrangeInvariant(marginal.rows[0].y, marginal.rows[0].uBefore, chief.rows[0].y, chief.rows[0].uBefore, marginal.rows[0].nBefore)
    : 0;
  return { marginal, chief, lagrangeInvariant: H, pupilRadius: pupilR, fieldDeg, stopIndex: si };
}
export function thickLensFocalLength(R1, R2, thickness, n) {
  const phi1 = (n - 1) / R1;
  const phi2 = (1 - n) / R2;
  const phi = phi1 + phi2 - (thickness / n) * phi1 * phi2;
  return 1 / phi;
}
export function thinLensFocalLength(R1, R2, n) {
  const phi = (n - 1) * (1 / R1 - 1 / R2);
  return 1 / phi;
}
export function lensmakerPower(R1, R2, n, thickness = 0) {
  if (thickness === 0) return 1 / thinLensFocalLength(R1, R2, n);
  return 1 / thickLensFocalLength(R1, R2, thickness, n);
}
export function twoLensSystemPower(phi1, phi2, separation) {
  return phi1 + phi2 - separation * phi1 * phi2;
}
export function telescopeMagnification(fObjective, fEyepiece) {
  return -fObjective / fEyepiece;
}
export function microscopeMagnification(fObjective, fEyepiece, tubeLength = 160) {
  const mObj = -tubeLength / fObjective;
  const mEye = 250 / fEyepiece;
  return { objective: mObj, eyepiece: mEye, total: mObj * mEye };
}
