import { WAVELENGTHS } from './glass.mjs';
import { traceField, traceFields, chiefRay, focusAtPlane } from './trace.mjs';
import { cardinalPoints, fNumber, numericalAperture, depthOfFocus } from './paraxial.mjs';
import { wavefrontFromOPL, fitZernike, strehlFromRmsWaves, distortion } from './aberrations.mjs';
import { airyPattern, clamp, percentile } from './vec.mjs';
import { zernikePolynomial } from './surface.mjs';
export function spotStats(points) {
  const pts = points.filter((p) => p && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (!pts.length) {
    return { count: 0, centroid: [NaN, NaN], rmsRadius: NaN, rmsX: NaN, rmsY: NaN, geoRadius: NaN, maxRadius: NaN };
  }
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  let ssx = 0;
  let ssy = 0;
  let maxR = 0;
  const radii = [];
  for (const p of pts) {
    const dx = p[0] - cx;
    const dy = p[1] - cy;
    ssx += dx * dx;
    ssy += dy * dy;
    const r = Math.hypot(dx, dy);
    radii.push(r);
    if (r > maxR) maxR = r;
  }
  const rmsX = Math.sqrt(ssx / pts.length);
  const rmsY = Math.sqrt(ssy / pts.length);
  const rmsRadius = Math.sqrt(rmsX * rmsX + rmsY * rmsY);
  return {
    count: pts.length,
    centroid: [cx, cy],
    rmsRadius,
    rmsDiameter: 2 * rmsRadius,
    rmsX,
    rmsY,
    geoRadius: maxR,
    maxRadius: maxR,
    medianRadius: percentile(radii, 50),
    p90Radius: percentile(radii, 90),
    bbox: {
      minX: Math.min(...pts.map((p) => p[0])),
      maxX: Math.max(...pts.map((p) => p[0])),
      minY: Math.min(...pts.map((p) => p[1])),
      maxY: Math.max(...pts.map((p) => p[1])),
    },
  };
}
export function spotDiagram(sys, fieldDeg = 0, opts = {}) {
  const traces = traceField(sys, fieldDeg, { ...opts, count: opts.count ?? 127 });
  const ok = traces.filter((t) => t.ok && t.imagePoint);
  const points = ok.map((t) => t.imagePoint);
  const stats = spotStats(points);
  const chief = chiefRay(sys, { ...opts, fieldDeg });
  const chiefPoint = chief.imagePoint;
  let rmsAboutChief = NaN;
  if (chiefPoint && points.length) {
    rmsAboutChief = Math.sqrt(points.reduce((s, p) => s + (p[0] - chiefPoint[0]) ** 2 + (p[1] - chiefPoint[1]) ** 2, 0) / points.length);
  }
  return {
    fieldDeg,
    wavelengthUm: opts.wavelengthUm ?? sys.wavelengthUm ?? WAVELENGTHS.d,
    points,
    traces,
    stats,
    rmsRadiusMm: stats.rmsRadius,
    rmsRadiusUm: stats.rmsRadius * 1000,
    geoRadiusUm: stats.geoRadius * 1000,
    chiefPoint,
    rmsAboutChiefMm: rmsAboutChief,
    vignettedFraction: traces.length ? 1 - ok.length / traces.length : 0,
  };
}
export function spotVsField(sys, fieldsDeg, opts = {}) {
  return fieldsDeg.map((fieldDeg) => {
    const s = spotDiagram(sys, fieldDeg, opts);
    return { fieldDeg, rmsUm: s.rmsRadiusUm, geoUm: s.geoRadiusUm, centroid: s.stats.centroid, vignettedFraction: s.vignettedFraction };
  });
}
export function spotVsWavelength(sys, wavelengths, fieldDeg = 0, opts = {}) {
  return wavelengths.map((wavelengthUm) => {
    const s = spotDiagram(sys, fieldDeg, { ...opts, wavelengthUm });
    return { wavelengthUm, rmsUm: s.rmsRadiusUm, geoUm: s.geoRadiusUm, centroid: s.stats.centroid };
  });
}
export function polychromaticSpot(sys, fieldDeg = 0, opts = {}) {
  const wavelengths = opts.wavelengths ?? [WAVELENGTHS.F, WAVELENGTHS.d, WAVELENGTHS.C];
  const weights = opts.weights ?? wavelengths.map(() => 1);
  const allPoints = [];
  const perWavelength = [];
  wavelengths.forEach((wavelengthUm, i) => {
    const s = spotDiagram(sys, fieldDeg, { ...opts, wavelengthUm });
    perWavelength.push({ wavelengthUm, weight: weights[i], rmsUm: s.rmsRadiusUm, centroid: s.stats.centroid });
    for (const p of s.points) allPoints.push(p);
  });
  const stats = spotStats(allPoints);
  return { fieldDeg, points: allPoints, stats, rmsUm: stats.rmsRadius * 1000, perWavelength };
}
export function airyRadiusMm(sys, wavelengthUm = WAVELENGTHS.d, opts = {}) {
  const fn = fNumber(sys, { ...opts, wavelengthUm });
  return 1.22 * (wavelengthUm / 1000) * fn;
}
export function airyDiameterUm(sys, wavelengthUm = WAVELENGTHS.d, opts = {}) {
  return airyRadiusMm(sys, wavelengthUm, opts) * 2 * 1000;
}
export function diffractionCutoffLpMm(sys, wavelengthUm = WAVELENGTHS.d, opts = {}) {
  const fn = fNumber(sys, { ...opts, wavelengthUm });
  return 1 / ((wavelengthUm / 1000) * fn);
}
export function rayleighResolutionUm(sys, wavelengthUm = WAVELENGTHS.d, opts = {}) {
  return airyRadiusMm(sys, wavelengthUm, opts) * 1000;
}
export function bestFocus(sys, fieldDeg = 0, opts = {}) {
  const traces = traceField(sys, fieldDeg, { ...opts, count: opts.count ?? 127 });
  const cp = cardinalPoints(sys, opts.wavelengthUm);
  const range = opts.rangeMm ?? 2;
  const steps = opts.steps ?? 81;
  let best = { z: cp.imageZ, rmsMm: Infinity, stats: null };
  const curve = [];
  for (let i = 0; i < steps; i++) {
    const z = cp.imageZ - range + (2 * range * i) / Math.max(1, steps - 1);
    const pts = focusAtPlane(traces, z);
    const stats = spotStats(pts);
    curve.push({ z, dz: z - cp.imageZ, rmsUm: stats.rmsRadius * 1000 });
    if (stats.rmsRadius < best.rmsMm) best = { z, rmsMm: stats.rmsRadius, stats };
  }
  for (let iter = 0; iter < 3; iter++) {
    const span = range / (4 ** iter) / 4;
    for (let i = -5; i <= 5; i++) {
      const z = best.z + (span * i) / 5;
      const pts = focusAtPlane(traces, z);
      const stats = spotStats(pts);
      if (stats.rmsRadius < best.rmsMm) best = { z, rmsMm: stats.rmsRadius, stats };
    }
  }
  return { bestZ: best.z, shiftFromImageMm: best.z - cp.imageZ, rmsUm: best.rmsMm * 1000, stats: best.stats, curve, imageZ: cp.imageZ };
}
export function throughFocusSpot(sys, dzList, fieldDeg = 0, opts = {}) {
  const traces = traceField(sys, fieldDeg, { ...opts, count: opts.count ?? 127 });
  const cp = cardinalPoints(sys, opts.wavelengthUm);
  return dzList.map((dz) => {
    const pts = focusAtPlane(traces, cp.imageZ + dz);
    const stats = spotStats(pts);
    return { dz, z: cp.imageZ + dz, rmsUm: stats.rmsRadius * 1000, geoUm: stats.geoRadius * 1000 };
  });
}
export function encircledEnergyFromSpot(points, radiiMm) {
  const stats = spotStats(points);
  const c = stats.centroid;
  const radii = points.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1]));
  return radiiMm.map((r) => ({
    radiusMm: r,
    radiusUm: r * 1000,
    fraction: radii.length ? radii.filter((x) => x <= r).length / radii.length : 0,
  }));
}
export function encircledEnergyAiry(rOverAiry) {
  const x = 3.8317 * rOverAiry;
  let sum = 0;
  const steps = 400;
  for (let i = 0; i < steps; i++) {
    const rho = (x * (i + 0.5)) / steps;
    sum += airyPattern(rho) * rho * (x / steps);
  }
  const totalSteps = 2000;
  const xMax = 30;
  let total = 0;
  for (let i = 0; i < totalSteps; i++) {
    const rho = (xMax * (i + 0.5)) / totalSteps;
    total += airyPattern(rho) * rho * (xMax / totalSteps);
  }
  return clamp(sum / total, 0, 1);
}
export function fft1d(re, im, inverse = false) {
  const n = re.length;
  if (n === 1) return;
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cwr = 1;
      let cwi = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k];
        const ui = im[i + k];
        const vr = re[i + k + len / 2] * cwr - im[i + k + len / 2] * cwi;
        const vi = re[i + k + len / 2] * cwi + im[i + k + len / 2] * cwr;
        re[i + k] = ur + vr;
        im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr;
        im[i + k + len / 2] = ui - vi;
        const nwr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr;
        cwr = nwr;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i] /= n;
      im[i] /= n;
    }
  }
}
export function fft2d(re, im, size, inverse = false) {
  for (let row = 0; row < size; row++) {
    const rRe = [];
    const rIm = [];
    for (let col = 0; col < size; col++) {
      rRe.push(re[row * size + col]);
      rIm.push(im[row * size + col]);
    }
    fft1d(rRe, rIm, inverse);
    for (let col = 0; col < size; col++) {
      re[row * size + col] = rRe[col];
      im[row * size + col] = rIm[col];
    }
  }
  for (let col = 0; col < size; col++) {
    const cRe = [];
    const cIm = [];
    for (let row = 0; row < size; row++) {
      cRe.push(re[row * size + col]);
      cIm.push(im[row * size + col]);
    }
    fft1d(cRe, cIm, inverse);
    for (let row = 0; row < size; row++) {
      re[row * size + col] = cRe[row];
      im[row * size + col] = cIm[row];
    }
  }
}
export function pupilFunction(size, zernikeCoeffsWaves = {}, opts = {}) {
  const re = new Float64Array(size * size);
  const im = new Float64Array(size * size);
  const obscuration = opts.obscuration ?? 0;
  const apodization = opts.apodization ?? 0;
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const x = (2 * col) / (size - 1) - 1;
      const y = (2 * row) / (size - 1) - 1;
      const rho = Math.hypot(x, y);
      const idx = row * size + col;
      if (rho > 1 || rho < obscuration) continue;
      const theta = Math.atan2(y, x);
      let waves = 0;
      for (const [k, c] of Object.entries(zernikeCoeffsWaves)) {
        waves += c * zernikePolynomial(Number(k), rho, theta);
      }
      if (opts.defocusWaves) waves += opts.defocusWaves * (2 * rho * rho - 1);
      const amp = Math.exp(-apodization * rho * rho);
      const phase = 2 * Math.PI * waves;
      re[idx] = amp * Math.cos(phase);
      im[idx] = amp * Math.sin(phase);
    }
  }
  return { re, im, size };
}
export function psfFromZernike(zernikeCoeffsWaves = {}, opts = {}) {
  const size = opts.size ?? 64;
  const pupil = pupilFunction(size, zernikeCoeffsWaves, opts);
  const re = Float64Array.from(pupil.re);
  const im = Float64Array.from(pupil.im);
  fft2d(re, im, size, false);
  const psf = new Float64Array(size * size);
  let max = 0;
  let sum = 0;
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const srcRow = (row + size / 2) % size;
      const srcCol = (col + size / 2) % size;
      const v = re[srcRow * size + srcCol] ** 2 + im[srcRow * size + srcCol] ** 2;
      psf[row * size + col] = v;
      sum += v;
      if (v > max) max = v;
    }
  }
  const normalized = Float64Array.from(psf, (v) => (max ? v / max : 0));
  const sumNorm = Float64Array.from(psf, (v) => (sum ? v / sum : 0));
  let cx = 0;
  let cy = 0;
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const w = sumNorm[row * size + col];
      cx += w * col;
      cy += w * row;
    }
  }
  return { psf: normalized, psfSumNormalized: sumNorm, size, peak: 1, peakValue: max, centroidPx: [cx, cy], totalPower: sum };
}
export function psfFromSystem(sys, fieldDeg = 0, opts = {}) {
  const wf = wavefrontFromOPL(sys, { ...opts, fieldDeg, count: opts.wavefrontSamples ?? 201 });
  const fit = fitZernike(wf.samples, opts.maxZernike ?? 11);
  const coeffs = { ...fit.coeffs };
  delete coeffs[1];
  delete coeffs[2];
  delete coeffs[3];
  const psf = psfFromZernike(coeffs, opts);
  const ideal = psfFromZernike({}, opts);
  const strehlApprox = strehlFromRmsWaves(wf.rmsWaves);
  return {
    ...psf,
    wavefrontRmsWaves: wf.rmsWaves,
    wavefrontPvWaves: wf.pvWaves,
    zernikeCoeffs: fit.coeffs,
    zernikeFitRmsResidual: fit.rmsResidual,
    strehlApprox,
    idealPeakReference: ideal.peakValue,
    strehlFromPsfPeak: ideal.peakValue ? psf.peakValue / ideal.peakValue : NaN,
    airyRadiusUm: airyRadiusMm(sys, opts.wavelengthUm ?? WAVELENGTHS.d) * 1000,
  };
}
export function mtfDiffractionLimited(freqLpMm, sys, wavelengthUm = WAVELENGTHS.d, opts = {}) {
  const fc = diffractionCutoffLpMm(sys, wavelengthUm, opts);
  const s = Math.abs(freqLpMm) / fc;
  if (s >= 1) return 0;
  return (2 / Math.PI) * (Math.acos(s) - s * Math.sqrt(1 - s * s));
}
export function mtfGeometricApprox(freqLpMm, rmsRadiusMm) {
  const sigma = rmsRadiusMm / Math.SQRT2;
  return Math.exp(-2 * (Math.PI * sigma * freqLpMm) ** 2);
}
export function mtfCurve(sys, frequencies, opts = {}) {
  const fieldDeg = opts.fieldDeg ?? 0;
  const spot = spotDiagram(sys, fieldDeg, opts);
  const wf = wavefrontFromOPL(sys, { ...opts, fieldDeg, count: opts.count ?? 127 });
  const strehl = strehlFromRmsWaves(wf.rmsWaves);
  return frequencies.map((freqLpMm) => {
    const diffraction = mtfDiffractionLimited(freqLpMm, sys, opts.wavelengthUm, opts);
    const geometric = mtfGeometricApprox(freqLpMm, spot.stats.rmsRadius);
    const combined = freqLpMm === 0 ? 1 : Math.min(diffraction, geometric);
    const approx = freqLpMm === 0 ? 1 : diffraction * Math.sqrt(Math.max(geometric, 0));
    return { freqLpMm, diffraction, geometric, combined, approx: clamp(approx, 0, 1), strehl };
  });
}
export function mtfFromPsf(psfResult, frequencies, pixelScaleUm) {
  const { psfSumNormalized, size } = psfResult;
  const re = Float64Array.from(psfSumNormalized);
  const im = new Float64Array(size * size);
  fft2d(re, im, size, false);
  const dc = Math.hypot(re[0], im[0]) || 1;
  return frequencies.map((freqLpMm) => {
    const cyclesPerPixel = freqLpMm * (pixelScaleUm / 1000);
    const bin = Math.round(cyclesPerPixel * size);
    const col = ((bin % size) + size) % size;
    const val = Math.hypot(re[col], im[col]) / dc;
    return { freqLpMm, mtf: clamp(val, 0, 1), bin };
  });
}
export function systemSummary(sys, opts = {}) {
  const wavelengthUm = opts.wavelengthUm ?? sys.wavelengthUm ?? WAVELENGTHS.d;
  const cp = cardinalPoints(sys, wavelengthUm);
  const fields = opts.fieldsDeg ?? sys.fieldsDeg ?? [0, 5, 10];
  const spots = spotVsField(sys, fields, { ...opts, wavelengthUm });
  const wf = wavefrontFromOPL(sys, { fieldDeg: 0, wavelengthUm, count: 127 });
  const dist = distortion(sys, fields, { wavelengthUm });
  return {
    name: sys.name ?? 'unnamed',
    eflMm: cp.efl,
    bflMm: cp.bfl,
    fflMm: cp.ffl,
    powerDiopters: cp.powerDiopters,
    fNumber: fNumber(sys, { wavelengthUm }),
    numericalAperture: numericalAperture(sys, { wavelengthUm }),
    airyRadiusUm: airyRadiusMm(sys, wavelengthUm) * 1000,
    diffractionCutoffLpMm: diffractionCutoffLpMm(sys, wavelengthUm),
    depthOfFocusMm: depthOfFocus(sys, wavelengthUm),
    wavefrontRmsWaves: wf.rmsWaves,
    strehlApprox: strehlFromRmsWaves(wf.rmsWaves),
    spots,
    distortion: dist,
    cardinal: cp,
    surfaceCount: sys.surfaces.length,
  };
}
export function compareSystems(systems, opts = {}) {
  return systems.map((sys) => systemSummary(sys, opts));
}
export function imageCircleDiameter(sys, maxFieldDeg, opts = {}) {
  const chief = chiefRay(sys, { ...opts, fieldDeg: maxFieldDeg });
  const y = chief.imagePoint ? Math.abs(chief.imagePoint[1]) : NaN;
  return 2 * y;
}
export function fieldOfViewDeg(sys, sensorHalfDiagonalMm, opts = {}) {
  const cp = cardinalPoints(sys, opts.wavelengthUm);
  return 2 * Math.atan2(sensorHalfDiagonalMm, Math.abs(cp.efl)) * 180 / Math.PI;
}
export function plateScaleArcsecPerMm(sys, opts = {}) {
  const cp = cardinalPoints(sys, opts.wavelengthUm);
  return 206265 / Math.abs(cp.efl);
}
export function traceAllFieldsSummary(sys, fieldsDeg, opts = {}) {
  const traced = traceFields(sys, fieldsDeg, opts);
  return traced.map(({ fieldDeg, rays }) => {
    const pts = rays.filter((r) => r.ok && r.imagePoint).map((r) => r.imagePoint);
    const stats = spotStats(pts);
    return { fieldDeg, rmsUm: stats.rmsRadius * 1000, passed: pts.length, total: rays.length };
  });
}
