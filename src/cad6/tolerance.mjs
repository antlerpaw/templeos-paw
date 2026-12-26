import { cloneSystem, mulberry32, gaussianRandom, percentile, mean, stdDev } from './vec.mjs';
import { spotDiagram } from './analysis.mjs';
import { cardinalPoints } from './paraxial.mjs';
import { refractiveIndex, WAVELENGTHS } from './glass.mjs';
import { traceRay, rayForPupil, transmissionEstimate } from './trace.mjs';
import { intersectSurface, surfaceVertexZ } from './surface.mjs';
import { normalize, reflectDir, dot, scale, add } from './vec.mjs';
export const DEFAULT_TOLERANCES = {
  radiusFraction: 0.001,
  thicknessMm: 0.05,
  decenterMm: 0.02,
  tiltDeg: 0.03,
  indexDelta: 0.0005,
  conicDelta: 0.01,
  asphericFraction: 0.01,
};
export function perturbSystem(sys, tolerances = {}, rng = Math.random) {
  const tol = { ...DEFAULT_TOLERANCES, ...tolerances };
  const out = cloneSystem(sys);
  const perturbations = [];
  out.surfaces.forEach((surf, i) => {
    if (surf.type === 'image') return;
    if (Number.isFinite(surf.radius) && tol.radiusFraction) {
      const delta = gaussianRandom(rng) * tol.radiusFraction * Math.abs(surf.radius);
      surf.radius += delta;
      perturbations.push({ surface: i, parameter: 'radius', delta });
    }
    if (tol.thicknessMm && surf.type !== 'stop') {
      const delta = gaussianRandom(rng) * tol.thicknessMm;
      surf.thickness = Math.max(0.05, (surf.thickness || 0) + delta);
      perturbations.push({ surface: i, parameter: 'thickness', delta });
    }
    if (tol.decenterMm) {
      const dx = gaussianRandom(rng) * tol.decenterMm;
      const dy = gaussianRandom(rng) * tol.decenterMm;
      surf.decenter = [(surf.decenter?.[0] || 0) + dx, (surf.decenter?.[1] || 0) + dy];
      perturbations.push({ surface: i, parameter: 'decenter', delta: Math.hypot(dx, dy) });
    }
    if (tol.tiltDeg) {
      const tx = gaussianRandom(rng) * tol.tiltDeg;
      const ty = gaussianRandom(rng) * tol.tiltDeg;
      surf.tilt = [(surf.tilt?.[0] || 0) + tx, (surf.tilt?.[1] || 0) + ty];
      perturbations.push({ surface: i, parameter: 'tilt', delta: Math.hypot(tx, ty) });
    }
    if (tol.indexDelta && surf.glass && surf.glass !== 'AIR') {
      const dn = gaussianRandom(rng) * tol.indexDelta;
      const n0 = refractiveIndex(surf.glass, WAVELENGTHS.d);
      surf.glass = { name: `${surf.glass}_perturbed`, model: 'constant', n: n0 + dn };
      perturbations.push({ surface: i, parameter: 'index', delta: dn });
    }
    if (tol.conicDelta && surf.conic) {
      const delta = gaussianRandom(rng) * tol.conicDelta;
      surf.conic += delta;
      perturbations.push({ surface: i, parameter: 'conic', delta });
    }
    if (tol.asphericFraction && surf.aspheric) {
      surf.aspheric = surf.aspheric.map((a) => a * (1 + gaussianRandom(rng) * tol.asphericFraction));
      perturbations.push({ surface: i, parameter: 'aspheric', delta: tol.asphericFraction });
    }
  });
  return { system: out, perturbations };
}
export function monteCarloTolerance(sys, opts = {}) {
  const trials = opts.trials ?? 100;
  const seed = opts.seed ?? 12345;
  const rng = mulberry32(seed);
  const fields = opts.fieldsDeg ?? [0];
  const nominalSpots = fields.map((fieldDeg) => spotDiagram(sys, fieldDeg, { count: opts.count ?? 49 }).rmsRadiusUm);
  const nominalCp = cardinalPoints(sys);
  const results = [];
  for (let trial = 0; trial < trials; trial++) {
    const { system, perturbations } = perturbSystem(sys, opts.tolerances, rng);
    let refocusShift = 0;
    if (opts.refocus) {
      const cp = cardinalPoints(system);
      const imageIdx = system.surfaces.findIndex((s) => s.type === 'image');
      if (imageIdx > 0) {
        const nominalImageZ = cardinalPoints(sys).imageZ;
        refocusShift = cp.backFocalZ - nominalCp.backFocalZ;
        system.surfaces[imageIdx - 1].thickness = Math.max(0.1, system.surfaces[imageIdx - 1].thickness + refocusShift);
        void nominalImageZ;
      }
    }
    const spots = fields.map((fieldDeg) => spotDiagram(system, fieldDeg, { count: opts.count ?? 49 }).rmsRadiusUm);
    const cp = cardinalPoints(system);
    results.push({
      trial,
      rmsUm: Math.max(...spots),
      spotsUm: spots,
      efl: cp.efl,
      bfl: cp.bfl,
      refocusShift,
      perturbationCount: perturbations.length,
    });
  }
  const rmsValues = results.map((r) => r.rmsUm).filter(Number.isFinite);
  const eflValues = results.map((r) => r.efl).filter(Number.isFinite);
  const specUm = opts.specRmsUm;
  const yieldFraction = specUm != null ? rmsValues.filter((v) => v <= specUm).length / Math.max(1, rmsValues.length) : null;
  return {
    trials,
    seed,
    nominalRmsUm: Math.max(...nominalSpots),
    nominalEfl: nominalCp.efl,
    meanRmsUm: mean(rmsValues),
    stdRmsUm: stdDev(rmsValues),
    medianRmsUm: percentile(rmsValues, 50),
    p90RmsUm: percentile(rmsValues, 90),
    p95RmsUm: percentile(rmsValues, 95),
    worstRmsUm: Math.max(...rmsValues),
    bestRmsUm: Math.min(...rmsValues),
    meanEfl: mean(eflValues),
    stdEfl: stdDev(eflValues),
    yieldFraction,
    specRmsUm: specUm ?? null,
    results,
  };
}
export function sensitivityTable(sys, opts = {}) {
  const tol = { ...DEFAULT_TOLERANCES, ...(opts.tolerances || {}) };
  const base = spotDiagram(sys, opts.fieldDeg ?? 0, { count: opts.count ?? 49 }).rmsRadiusUm;
  const rows = [];
  const params = [
    ['radiusFraction', tol.radiusFraction],
    ['thicknessMm', tol.thicknessMm],
    ['decenterMm', tol.decenterMm],
    ['tiltDeg', tol.tiltDeg],
    ['indexDelta', tol.indexDelta],
  ];
  for (const [name, magnitude] of params) {
    if (!magnitude) continue;
    const only = { radiusFraction: 0, thicknessMm: 0, decenterMm: 0, tiltDeg: 0, indexDelta: 0, conicDelta: 0, asphericFraction: 0 };
    only[name] = magnitude;
    const mc = monteCarloTolerance(sys, { trials: opts.trials ?? 30, seed: opts.seed ?? 999, tolerances: only, fieldsDeg: [opts.fieldDeg ?? 0], count: opts.count ?? 37 });
    rows.push({ parameter: name, magnitude, meanRmsUm: mc.meanRmsUm, degradationUm: mc.meanRmsUm - base, p90RmsUm: mc.p90RmsUm });
  }
  rows.sort((a, b) => b.degradationUm - a.degradationUm);
  return { nominalRmsUm: base, rows };
}
export function rssToleranceBudget(contributions) {
  const rss = Math.sqrt(contributions.reduce((s, c) => s + c * c, 0));
  const worstCase = contributions.reduce((s, c) => s + Math.abs(c), 0);
  return { rss, worstCase };
}
export function ghostReflectionPaths(sys, opts = {}) {
  const wavelengthUm = opts.wavelengthUm ?? WAVELENGTHS.d;
  const fieldDeg = opts.fieldDeg ?? 0;
  const optical = sys.surfaces.map((s, i) => ({ s, i })).filter(({ s }) => s.type === 'refract' || s.type === 'reflect');
  const paths = [];
  const zs = surfaceVertexZ(sys);
  for (let a = 0; a < optical.length; a++) {
    for (let b = a + 1; b < optical.length; b++) {
      const i = optical[a].i;
      const j = optical[b].i;
      const ray = rayForPupil(sys, [0, 0.5], { fieldDeg, wavelengthUm });
      const nominal = traceRay(sys, ray, { ignoreApertures: true });
      const hitJ = nominal.hits.find((h) => h.index === j);
      const hitI = nominal.hits.find((h) => h.index === i);
      if (!hitJ || !hitI) continue;
      const rI = hitI.reflectance ?? 0.04;
      const rJ = hitJ.reflectance ?? 0.04;
      const ghostIntensity = rI * rJ;
      let ghostPoint = null;
      let ghostDir = null;
      const dirAtJ = hitJ.dirBefore;
      let normalJ = hitJ.normal;
      if (dot(dirAtJ, normalJ) > 0) normalJ = scale(normalJ, -1);
      ghostDir = reflectDir(dirAtJ, normalJ);
      let origin = add(hitJ.point, scale(ghostDir, 1e-7));
      const backHit = intersectSurface(sys.surfaces[i], zs[i], origin, ghostDir);
      if (backHit) {
        let normalI = backHit.normal;
        if (dot(ghostDir, normalI) > 0) normalI = scale(normalI, -1);
        ghostDir = reflectDir(ghostDir, normalI);
        origin = add(backHit.point, scale(ghostDir, 1e-7));
        const imageZ = zs[zs.length - 1];
        if (Math.abs(ghostDir[2]) > 1e-12) {
          const t = (imageZ - origin[2]) / ghostDir[2];
          if (t > 0) ghostPoint = add(origin, scale(ghostDir, t));
        }
      }
      paths.push({
        surfaces: [i, j],
        names: [sys.surfaces[i].name ?? '', sys.surfaces[j].name ?? ''],
        reflectanceProduct: ghostIntensity,
        relativeIntensity: ghostIntensity,
        ghostImagePoint: ghostPoint,
        focused: ghostPoint != null,
      });
    }
  }
  paths.sort((x, y) => y.relativeIntensity - x.relativeIntensity);
  return paths;
}
export function strayLightEstimate(sys, opts = {}) {
  const ghosts = ghostReflectionPaths(sys, opts);
  const transmission = transmissionEstimate(sys, opts.wavelengthUm);
  const totalGhost = ghosts.reduce((s, g) => s + g.relativeIntensity, 0);
  const scatter = opts.scatterFraction ?? 0.001 * sys.surfaces.filter((s) => s.type === 'refract').length;
  const veilingGlareIndex = totalGhost + scatter;
  return {
    ghosts,
    worstGhost: ghosts[0] ?? null,
    totalGhostIntensity: totalGhost,
    scatterFraction: scatter,
    veilingGlareIndex,
    veilingGlarePercent: veilingGlareIndex * 100,
    transmission: transmission.total,
  };
}
export function baffleCheck(sys, baffle) {
  const zs = surfaceVertexZ(sys);
  const zBaffle = baffle.z ?? zs[baffle.afterSurface ?? 0] + (baffle.offset ?? 0);
  const radius = baffle.radius;
  const fields = baffle.fieldsDeg ?? sys.fieldsDeg ?? [0, 10];
  const rows = fields.map((fieldDeg) => {
    let maxR = 0;
    let blocked = 0;
    let total = 0;
    for (const pupil of [[0, 1], [0, -1], [1, 0], [-1, 0], [0, 0]]) {
      const ray = rayForPupil(sys, pupil, { fieldDeg });
      const tr = traceRay(sys, ray, { ignoreApertures: true });
      total++;
      for (let h = 0; h < tr.hits.length - 1; h++) {
        const p1 = tr.hits[h].point;
        const p2 = tr.hits[h + 1].point;
        if ((p1[2] - zBaffle) * (p2[2] - zBaffle) <= 0 && p2[2] !== p1[2]) {
          const t = (zBaffle - p1[2]) / (p2[2] - p1[2]);
          const x = p1[0] + t * (p2[0] - p1[0]);
          const y = p1[1] + t * (p2[1] - p1[1]);
          const r = Math.hypot(x, y);
          if (r > maxR) maxR = r;
          if (r > radius) blocked++;
        }
      }
    }
    return { fieldDeg, maxRayRadiusMm: maxR, baffleRadiusMm: radius, clearanceMm: radius - maxR, blockedRays: blocked, totalRays: total };
  });
  return { z: zBaffle, radius, rows, vignettes: rows.some((r) => r.clearanceMm < 0) };
}
export function thermalFocusShift(sys, deltaTempC, opts = {}) {
  const cp0 = cardinalPoints(sys, opts.wavelengthUm);
  const expanded = cloneSystem(sys);
  const cte = opts.ctePerC ?? 7e-6;
  for (const surf of expanded.surfaces) {
    if (Number.isFinite(surf.radius)) surf.radius *= 1 + cte * deltaTempC;
    surf.thickness *= 1 + (opts.barrelCtePerC ?? 23e-6) * deltaTempC;
  }
  const cp1 = cardinalPoints(expanded, opts.wavelengthUm);
  return {
    deltaTempC,
    eflShiftMm: cp1.efl - cp0.efl,
    backFocalShiftMm: cp1.backFocalZ - cp0.backFocalZ,
    nominalEfl: cp0.efl,
    heatedEfl: cp1.efl,
  };
}
export function normalizeDir(d) {
  return normalize(d);
}
