import { WAVELENGTHS, refractiveIndex } from './glass.mjs';
import { curvature } from './surface.mjs';
import { cardinalPoints, solveMarginalChief, petzvalSum } from './paraxial.mjs';
import { chiefRay, traceFan, traceField, rayForPupil, traceRay } from './trace.mjs';
import { solveLinear, clamp } from './vec.mjs';
import { zernikePolynomial } from './surface.mjs';
export function seidelCoefficients(sys, opts = {}) {
  const wavelengthUm = opts.wavelengthUm ?? WAVELENGTHS.d;
  const { marginal, chief, lagrangeInvariant: H } = solveMarginalChief(sys, opts);
  const perSurface = [];
  let S1 = 0;
  let S2 = 0;
  let S3 = 0;
  let S4 = 0;
  let S5 = 0;
  for (let i = 0; i < sys.surfaces.length; i++) {
    const surf = sys.surfaces[i];
    const type = surf.type ?? 'refract';
    if (type === 'image' || type === 'stop' || type === 'dummy' || type === 'object') continue;
    const m = marginal.rows[i];
    const cbar = chief.rows[i];
    if (!m || !cbar) continue;
    const c = curvature(surf.radius ?? Infinity);
    const n = m.nBefore;
    const nPrime = m.nAfter;
    const y = m.y;
    const yBar = cbar.y;
    const u = m.uBefore;
    const uBar = cbar.uBefore;
    const uPrime = m.uAfter;
    const A = n * (u + y * c);
    const Abar = n * (uBar + yBar * c);
    const deltaUoverN = uPrime / nPrime - u / n;
    const deltaInvN = 1 / nPrime - 1 / n;
    const s1 = -A * A * y * deltaUoverN;
    const s2 = -A * Abar * y * deltaUoverN;
    const s3 = -Abar * Abar * y * deltaUoverN;
    const s4 = -H * H * c * deltaInvN;
    let s5 = 0;
    if (Math.abs(A) > 1e-14) {
      s5 = (Abar / A) * (s3 + s4);
    }
    S1 += s1;
    S2 += s2;
    S3 += s3;
    S4 += s4;
    S5 += s5;
    perSurface.push({ index: i, name: surf.name ?? '', y, yBar, u, uBar, A, Abar, deltaUoverN, s1, s2, s3, s4, s5, power: m.power });
  }
  return {
    S1,
    S2,
    S3,
    S4,
    S5,
    spherical: S1,
    coma: S2,
    astigmatism: S3,
    fieldCurvature: S4,
    distortion: S5,
    petzvalSum: petzvalSum(sys, wavelengthUm),
    lagrangeInvariant: H,
    perSurface,
    wavelengthUm,
  };
}
export function seidelWavefront(seidel, rho, thetaDeg, fieldFraction = 1) {
  const theta = (thetaDeg * Math.PI) / 180;
  const h = fieldFraction;
  const w040 = seidel.S1 / 8;
  const w131 = seidel.S2 / 2;
  const w222 = seidel.S3 / 2;
  const w220 = (seidel.S3 + seidel.S4) / 4;
  const w311 = seidel.S5 / 2;
  const terms = {
    spherical: w040 * rho ** 4,
    coma: w131 * h * rho ** 3 * Math.cos(theta),
    astigmatism: w222 * h * h * rho * rho * Math.cos(theta) ** 2,
    fieldCurvature: w220 * h * h * rho * rho,
    distortion: w311 * h ** 3 * rho * Math.cos(theta),
  };
  const total = Object.values(terms).reduce((s, v) => s + v, 0);
  return { total, terms, coefficients: { w040, w131, w222, w220, w311 } };
}
export function transverseAberrationFromSeidel(seidel, rho, thetaDeg, fieldFraction, opts = {}) {
  const nImg = opts.nImage ?? 1;
  const uMarginal = opts.marginalAngle ?? 0.1;
  const theta = (thetaDeg * Math.PI) / 180;
  const h = fieldFraction;
  const dWdrho = (seidel.S1 / 2) * rho ** 3
    + (3 * seidel.S2 / 2) * h * rho ** 2 * Math.cos(theta)
    + seidel.S3 * h * h * rho * Math.cos(theta) ** 2
    + ((seidel.S3 + seidel.S4) / 2) * h * h * rho
    + (seidel.S5 / 2) * h ** 3 * Math.cos(theta);
  const denom = nImg * uMarginal;
  return denom !== 0 ? -dWdrho / denom : NaN;
}
export function longitudinalSphericalAberration(sys, opts = {}) {
  const n = opts.count ?? 11;
  const traces = traceFan(sys, { ...opts, count: 2 * n + 1, axis: 'y' });
  const cp = cardinalPoints(sys, opts.wavelengthUm);
  const rows = [];
  for (const tr of traces) {
    if (!tr.ok || !tr.hits.length) continue;
    const lastOptical = [...tr.hits].reverse().find((h) => h.type !== 'image');
    const img = tr.imagePoint;
    if (!lastOptical || !img) continue;
    const dir = lastOptical.dirAfter || tr.finalDir;
    let zCross = NaN;
    if (Math.abs(dir[1]) > 1e-12) {
      const t = -lastOptical.point[1] / dir[1];
      zCross = lastOptical.point[2] + t * dir[2];
    }
    rows.push({
      pupilY: tr.pupil[1],
      imageY: img[1],
      imageX: img[0],
      zCross,
      lsa: Number.isFinite(zCross) ? zCross - cp.backFocalZ : NaN,
      transverse: img[1],
    });
  }
  rows.sort((a, b) => Math.abs(a.pupilY) - Math.abs(b.pupilY));
  const marginal = rows.length ? rows[rows.length - 1] : null;
  const paraxial = rows.length ? rows[0] : null;
  return { rows, marginalLSA: marginal ? marginal.lsa : NaN, paraxialLSA: paraxial ? paraxial.lsa : NaN, backFocalZ: cp.backFocalZ };
}
export function comaEstimate(sys, fieldDeg = 5, opts = {}) {
  const traces = traceFan(sys, { ...opts, fieldDeg, count: 21, axis: 'y' });
  const chief = chiefRay(sys, { ...opts, fieldDeg });
  const chiefY = chief.imagePoint ? chief.imagePoint[1] : 0;
  const pts = traces.filter((t) => t.ok && t.imagePoint).map((t) => ({ pupilY: t.pupil[1], dy: t.imagePoint[1] - chiefY }));
  const top = pts.reduce((a, b) => (b.pupilY > (a?.pupilY ?? -2) ? b : a), null);
  const bottom = pts.reduce((a, b) => (b.pupilY < (a?.pupilY ?? 2) ? b : a), null);
  const tangentialComa = top && bottom ? (top.dy + bottom.dy) / 2 : NaN;
  return { chiefY, points: pts, tangentialComa, sagittalApprox: tangentialComa / 3 };
}
export function astigmatismEstimate(sys, fieldDeg = 10, opts = {}) {
  const yFan = traceFan(sys, { ...opts, fieldDeg, count: 21, axis: 'y' });
  const xFan = traceFan(sys, { ...opts, fieldDeg, count: 21, axis: 'x' });
  function bestFocusZ(traces) {
    const rays = traces.filter((t) => t.ok && t.hits.length);
    if (!rays.length) return NaN;
    let bestZ = NaN;
    let bestRms = Infinity;
    const cp = cardinalPoints(sys, opts.wavelengthUm);
    for (let dz = -5; dz <= 5; dz += 0.05) {
      const z = cp.imageZ + dz;
      const pts = [];
      for (const tr of rays) {
        const last = [...tr.hits].reverse().find((h) => h.type !== 'image') || tr.hits[tr.hits.length - 1];
        const dir = last.dirAfter || tr.finalDir;
        if (Math.abs(dir[2]) < 1e-12) continue;
        const t = (z - last.point[2]) / dir[2];
        pts.push([last.point[0] + t * dir[0], last.point[1] + t * dir[1]]);
      }
      if (!pts.length) continue;
      const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
      const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
      const rms = Math.sqrt(pts.reduce((s, p) => s + (p[0] - cx) ** 2 + (p[1] - cy) ** 2, 0) / pts.length);
      if (rms < bestRms) {
        bestRms = rms;
        bestZ = z;
      }
    }
    return bestZ;
  }
  const tangentialZ = bestFocusZ(yFan);
  const sagittalZ = bestFocusZ(xFan);
  return { tangentialZ, sagittalZ, astigmaticDifference: tangentialZ - sagittalZ, medialZ: (tangentialZ + sagittalZ) / 2 };
}
export function distortion(sys, fieldsDeg, opts = {}) {
  const cp = cardinalPoints(sys, opts.wavelengthUm);
  const rows = [];
  for (const fieldDeg of fieldsDeg) {
    const chief = chiefRay(sys, { ...opts, fieldDeg });
    const actualY = chief.imagePoint ? chief.imagePoint[1] : NaN;
    let idealY;
    if (Number.isFinite(opts.objectDistance ?? sys.objectDistance)) {
      const objH = opts.objectHeight ?? Math.tan((fieldDeg * Math.PI) / 180) * (opts.objectDistance ?? sys.objectDistance);
      const m = cp.efl / (cp.efl - (opts.objectDistance ?? sys.objectDistance));
      idealY = m * objH;
    } else {
      idealY = cp.efl * Math.tan((fieldDeg * Math.PI) / 180);
      if (opts.fTheta) idealY = cp.efl * ((fieldDeg * Math.PI) / 180);
    }
    const distortionMm = actualY - idealY;
    const distortionPercent = idealY !== 0 ? (distortionMm / Math.abs(idealY)) * 100 : 0;
    rows.push({ fieldDeg, actualY, idealY, distortionMm, distortionPercent });
  }
  return rows;
}
export function fieldCurvature(sys, fieldsDeg, opts = {}) {
  const rows = [];
  const cp = cardinalPoints(sys, opts.wavelengthUm);
  for (const fieldDeg of fieldsDeg) {
    const ast = astigmatismEstimate(sys, fieldDeg, opts);
    rows.push({
      fieldDeg,
      tangentialFocusShift: ast.tangentialZ - cp.imageZ,
      sagittalFocusShift: ast.sagittalZ - cp.imageZ,
      medialFocusShift: ast.medialZ - cp.imageZ,
    });
  }
  return rows;
}
export function chromaticFocalShift(sys, wavelengths = [WAVELENGTHS.F, WAVELENGTHS.d, WAVELENGTHS.C]) {
  const rows = wavelengths.map((wavelengthUm) => {
    const cp = cardinalPoints(sys, wavelengthUm);
    return { wavelengthUm, efl: cp.efl, bfl: cp.bfl, backFocalZ: cp.backFocalZ, power: cp.power };
  });
  const efls = rows.map((r) => r.efl);
  return { rows, eflSpread: Math.max(...efls) - Math.min(...efls), bflSpread: Math.max(...rows.map((r) => r.bfl)) - Math.min(...rows.map((r) => r.bfl)) };
}
export function longitudinalChromaticAberration(sys) {
  const f = cardinalPoints(sys, WAVELENGTHS.F);
  const c = cardinalPoints(sys, WAVELENGTHS.C);
  const d = cardinalPoints(sys, WAVELENGTHS.d);
  return { FCshift: f.backFocalZ - c.backFocalZ, FdShift: f.backFocalZ - d.backFocalZ, CdShift: c.backFocalZ - d.backFocalZ };
}
export function lateralColor(sys, fieldDeg = 10, wavelengths = [WAVELENGTHS.F, WAVELENGTHS.d, WAVELENGTHS.C]) {
  const rows = wavelengths.map((wavelengthUm) => {
    const chief = chiefRay(sys, { fieldDeg, wavelengthUm });
    return { wavelengthUm, imageY: chief.imagePoint ? chief.imagePoint[1] : NaN, imageX: chief.imagePoint ? chief.imagePoint[0] : NaN };
  });
  const ys = rows.map((r) => r.imageY).filter(Number.isFinite);
  return { rows, spreadMm: ys.length ? Math.max(...ys) - Math.min(...ys) : NaN, spreadUm: ys.length ? (Math.max(...ys) - Math.min(...ys)) * 1000 : NaN };
}
export function wavefrontFromOPL(sys, opts = {}) {
  const fieldDeg = opts.fieldDeg ?? 0;
  const wavelengthUm = opts.wavelengthUm ?? WAVELENGTHS.d;
  const traces = traceField(sys, fieldDeg, { ...opts, wavelengthUm, count: opts.count ?? 81 });
  const ok = traces.filter((t) => t.ok);
  if (!ok.length) return { samples: [], rmsWaves: NaN, pvWaves: NaN };
  const chief = chiefRay(sys, { fieldDeg, wavelengthUm });
  const refOPL = chief.ok ? chief.opl : ok[0].opl;
  const lambdaMm = wavelengthUm / 1000;
  const samples = ok.map((t) => ({
    pupil: t.pupil,
    rho: Math.hypot(t.pupil[0], t.pupil[1]),
    theta: Math.atan2(t.pupil[1], t.pupil[0]),
    opl: t.opl,
    opdMm: t.opl - refOPL,
    opdWaves: (t.opl - refOPL) / lambdaMm,
    imagePoint: t.imagePoint,
  }));
  const mean = samples.reduce((s, x) => s + x.opdWaves, 0) / samples.length;
  const centered = samples.map((s) => ({ ...s, opdWavesCentered: s.opdWaves - mean }));
  const rmsWaves = Math.sqrt(centered.reduce((s, x) => s + x.opdWavesCentered ** 2, 0) / centered.length);
  const vals = centered.map((s) => s.opdWavesCentered);
  return { samples: centered, rmsWaves, pvWaves: Math.max(...vals) - Math.min(...vals), meanWaves: mean, referenceOPL: refOPL };
}
export function fitZernike(samples, maxIndex = 11) {
  const indices = [];
  for (let i = 1; i <= maxIndex; i++) indices.push(i);
  const n = indices.length;
  const AtA = Array.from({ length: n }, () => new Array(n).fill(0));
  const Atb = new Array(n).fill(0);
  for (const s of samples) {
    const rho = s.rho ?? Math.hypot(s.pupil[0], s.pupil[1]);
    const theta = s.theta ?? Math.atan2(s.pupil[1], s.pupil[0]);
    const row = indices.map((idx) => zernikePolynomial(idx, rho, theta));
    const b = s.opdWavesCentered ?? s.opdWaves ?? s.value ?? 0;
    for (let i = 0; i < n; i++) {
      Atb[i] += row[i] * b;
      for (let j = 0; j < n; j++) AtA[i][j] += row[i] * row[j];
    }
  }
  for (let i = 0; i < n; i++) AtA[i][i] += 1e-12;
  const coeffsArr = solveLinear(AtA, Atb);
  const coeffs = {};
  indices.forEach((idx, i) => {
    coeffs[idx] = coeffsArr[i];
  });
  let ssRes = 0;
  let ssTot = 0;
  const vals = samples.map((s) => s.opdWavesCentered ?? s.opdWaves ?? s.value ?? 0);
  const mean = vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length);
  for (const s of samples) {
    const rho = s.rho ?? Math.hypot(s.pupil[0], s.pupil[1]);
    const theta = s.theta ?? Math.atan2(s.pupil[1], s.pupil[0]);
    let pred = 0;
    for (const idx of indices) pred += coeffs[idx] * zernikePolynomial(idx, rho, theta);
    const b = s.opdWavesCentered ?? s.opdWaves ?? s.value ?? 0;
    ssRes += (b - pred) ** 2;
    ssTot += (b - mean) ** 2;
  }
  const rmsResidual = Math.sqrt(ssRes / Math.max(1, samples.length));
  const rmsCoeffs = Math.sqrt(coeffsArr.slice(1).reduce((s, c) => s + c * c, 0));
  return { coeffs, coeffsArray: coeffsArr, rmsResidual, rmsFromCoeffs: rmsCoeffs, rSquared: ssTot ? 1 - ssRes / ssTot : 1 };
}
export function strehlFromRmsWaves(rmsWaves) {
  return Math.exp(-((2 * Math.PI * rmsWaves) ** 2));
}
export function marechalCriterion(rmsWaves) {
  return { diffractionLimited: rmsWaves <= 1 / 14, strehl: strehlFromRmsWaves(rmsWaves), limit: 1 / 14 };
}
export function rayAberrationFan(sys, fieldDeg = 0, opts = {}) {
  const chief = chiefRay(sys, { ...opts, fieldDeg });
  const chiefY = chief.imagePoint ? chief.imagePoint[1] : 0;
  const chiefX = chief.imagePoint ? chief.imagePoint[0] : 0;
  const yFan = traceFan(sys, { ...opts, fieldDeg, axis: 'y', count: opts.count ?? 21 });
  const xFan = traceFan(sys, { ...opts, fieldDeg, axis: 'x', count: opts.count ?? 21 });
  return {
    chief: { x: chiefX, y: chiefY },
    tangential: yFan.filter((t) => t.ok).map((t) => ({ pupil: t.pupil[1], dy: t.imagePoint[1] - chiefY, dx: t.imagePoint[0] - chiefX })),
    sagittal: xFan.filter((t) => t.ok).map((t) => ({ pupil: t.pupil[0], dx: t.imagePoint[0] - chiefX, dy: t.imagePoint[1] - chiefY })),
  };
}
export function spherochromatism(sys, wavelengths = [WAVELENGTHS.F, WAVELENGTHS.d, WAVELENGTHS.C]) {
  return wavelengths.map((wavelengthUm) => {
    const lsa = longitudinalSphericalAberration(sys, { wavelengthUm });
    return { wavelengthUm, marginalLSA: lsa.marginalLSA };
  });
}
export function indexVariationEffect(sys, surfaceIndex, deltaN, wavelengthUm = WAVELENGTHS.d) {
  const surf = sys.surfaces[surfaceIndex];
  const n = refractiveIndex(surf.glass ?? 'AIR', wavelengthUm);
  const c = curvature(surf.radius ?? Infinity);
  const dPhi = deltaN * c;
  void n;
  return { deltaPower: dPhi, deltaEflApprox: null, curvature: c };
}
export function clampField(fieldDeg, maxFieldDeg = 90) {
  return clamp(fieldDeg, -maxFieldDeg, maxFieldDeg);
}
export function traceSingleAberrationRay(sys, pupil, fieldDeg, wavelengthUm) {
  return traceRay(sys, rayForPupil(sys, pupil, { fieldDeg, wavelengthUm }));
}
