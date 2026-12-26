import { cloneSystem, solveLinear, clamp } from './vec.mjs';
import { spotDiagram } from './analysis.mjs';
import { cardinalPoints } from './paraxial.mjs';
import { WAVELENGTHS } from './glass.mjs';
export function getVariable(sys, variable) {
  const surf = sys.surfaces[variable.surface];
  if (!surf) throw new RangeError(`no surface ${variable.surface}`);
  const field = variable.field ?? 'radius';
  if (field === 'curvature') {
    return Number.isFinite(surf.radius) ? 1 / surf.radius : 0;
  }
  if (field.startsWith('aspheric')) {
    const idx = Number(field.slice('aspheric'.length)) || 0;
    return surf.aspheric && surf.aspheric[idx] ? surf.aspheric[idx] : 0;
  }
  if (field.startsWith('zernike')) {
    const idx = field.slice('zernike'.length);
    return surf.zernike && surf.zernike[idx] ? surf.zernike[idx] : 0;
  }
  return surf[field];
}
export function setVariable(sys, variable, value) {
  const surf = sys.surfaces[variable.surface];
  if (!surf) throw new RangeError(`no surface ${variable.surface}`);
  const field = variable.field ?? 'radius';
  const lo = variable.min ?? -Infinity;
  const hi = variable.max ?? Infinity;
  const v = clamp(value, lo, hi);
  if (field === 'curvature') {
    surf.radius = v === 0 ? Infinity : 1 / v;
    return v;
  }
  if (field.startsWith('aspheric')) {
    const idx = Number(field.slice('aspheric'.length)) || 0;
    if (!surf.aspheric) surf.aspheric = [];
    while (surf.aspheric.length <= idx) surf.aspheric.push(0);
    surf.aspheric[idx] = v;
    return v;
  }
  if (field.startsWith('zernike')) {
    const idx = field.slice('zernike'.length);
    if (!surf.zernike) surf.zernike = {};
    surf.zernike[idx] = v;
    return v;
  }
  if (field === 'decenterX' || field === 'decenterY') {
    if (!surf.decenter) surf.decenter = [0, 0];
    surf.decenter[field === 'decenterX' ? 0 : 1] = v;
    return v;
  }
  if (field === 'tiltX' || field === 'tiltY') {
    if (!surf.tilt) surf.tilt = [0, 0];
    surf.tilt[field === 'tiltX' ? 0 : 1] = v;
    return v;
  }
  surf[field] = v;
  return v;
}
export function applyVariables(baseSys, variables, values) {
  const sys = cloneSystem(baseSys);
  variables.forEach((variable, i) => setVariable(sys, variable, values[i]));
  return sys;
}
export function meritFunction(sys, opts = {}) {
  const fields = opts.fieldsDeg ?? sys.fieldsDeg ?? [0];
  const wavelengths = opts.wavelengths ?? [opts.wavelengthUm ?? WAVELENGTHS.d];
  const fieldWeights = opts.fieldWeights ?? fields.map(() => 1);
  let merit = 0;
  let weightSum = 0;
  const details = [];
  fields.forEach((fieldDeg, fi) => {
    for (const wavelengthUm of wavelengths) {
      const spot = spotDiagram(sys, fieldDeg, { count: opts.count ?? 49, wavelengthUm, pattern: opts.pattern ?? 'fibonacci' });
      const rms = Number.isFinite(spot.stats.rmsRadius) ? spot.stats.rmsRadius : 10;
      const w = fieldWeights[fi] ?? 1;
      merit += w * rms * rms;
      weightSum += w;
      details.push({ fieldDeg, wavelengthUm, rmsMm: rms, rmsUm: rms * 1000, vignettedFraction: spot.vignettedFraction });
      if (spot.vignettedFraction > 0) merit += w * spot.vignettedFraction * (opts.vignettingPenalty ?? 0.01);
    }
  });
  merit = weightSum ? merit / weightSum : merit;
  const cp = cardinalPoints(sys, wavelengths[0]);
  if (opts.targetEfl != null) {
    const err = (cp.efl - opts.targetEfl) / Math.max(1, Math.abs(opts.targetEfl));
    merit += (opts.eflWeight ?? 0.001) * err * err;
    details.push({ targetEfl: opts.targetEfl, actualEfl: cp.efl, eflError: cp.efl - opts.targetEfl });
  }
  if (opts.targetBfl != null) {
    const err = cp.bfl - opts.targetBfl;
    merit += (opts.bflWeight ?? 1e-6) * err * err;
  }
  if (opts.minBackFocus != null && cp.bfl < opts.minBackFocus) {
    merit += 0.01 * (opts.minBackFocus - cp.bfl) ** 2;
  }
  for (let i = 0; i < sys.surfaces.length; i++) {
    const s = sys.surfaces[i];
    if (s.thickness < 0 && s.type !== 'reflect' && s.type !== 'image') merit += 0.1 * s.thickness * s.thickness;
    if (opts.minThickness != null && s.type === 'refract' && s.thickness < opts.minThickness && s.glass !== 'AIR') {
      merit += 0.001 * (opts.minThickness - s.thickness) ** 2;
    }
  }
  return { merit, rmsMm: Math.sqrt(Math.max(merit, 0)), details, efl: cp.efl, bfl: cp.bfl };
}
export function meritValue(sys, opts = {}) {
  return meritFunction(sys, opts).merit;
}
export function residualsVector(sys, opts = {}) {
  const fields = opts.fieldsDeg ?? sys.fieldsDeg ?? [0];
  const wavelengths = opts.wavelengths ?? [opts.wavelengthUm ?? WAVELENGTHS.d];
  const residuals = [];
  for (const fieldDeg of fields) {
    for (const wavelengthUm of wavelengths) {
      const spot = spotDiagram(sys, fieldDeg, { count: opts.count ?? 37, wavelengthUm });
      const c = spot.stats.centroid;
      for (const p of spot.points) {
        residuals.push(p[0] - c[0]);
        residuals.push(p[1] - c[1]);
      }
      if (!spot.points.length) residuals.push(1, 1);
    }
  }
  if (opts.targetEfl != null) {
    const cp = cardinalPoints(sys, wavelengths[0]);
    residuals.push(Math.sqrt(opts.eflWeight ?? 0.001) * (cp.efl - opts.targetEfl) / Math.max(1, Math.abs(opts.targetEfl)));
  }
  return residuals;
}
export function numericJacobian(baseSys, variables, values, opts = {}) {
  const r0 = residualsVector(applyVariables(baseSys, variables, values), opts);
  const J = r0.map(() => new Array(variables.length).fill(0));
  variables.forEach((variable, j) => {
    const step = variable.step ?? Math.max(Math.abs(values[j]) * 1e-4, 1e-5);
    const perturbed = values.slice();
    perturbed[j] += step;
    const r1 = residualsVector(applyVariables(baseSys, variables, perturbed), opts);
    const m = Math.min(r0.length, r1.length);
    for (let i = 0; i < m; i++) J[i][j] = (r1[i] - r0[i]) / step;
  });
  return { J, residuals: r0 };
}
export function dampedLeastSquares(baseSys, variables, opts = {}) {
  let values = variables.map((v) => v.initial ?? getVariable(baseSys, v));
  let lambda = opts.initialDamping ?? 1e-3;
  const maxIter = opts.maxIterations ?? 25;
  const history = [];
  let current = meritFunction(applyVariables(baseSys, variables, values), opts);
  history.push({ iteration: 0, merit: current.merit, rmsUm: current.rmsMm * 1000, values: values.slice(), lambda });
  for (let iter = 1; iter <= maxIter; iter++) {
    const { J, residuals } = numericJacobian(baseSys, variables, values, opts);
    const nVar = variables.length;
    const JtJ = Array.from({ length: nVar }, () => new Array(nVar).fill(0));
    const Jtr = new Array(nVar).fill(0);
    for (let i = 0; i < residuals.length; i++) {
      for (let a = 0; a < nVar; a++) {
        Jtr[a] += J[i][a] * residuals[i];
        for (let b = 0; b < nVar; b++) JtJ[a][b] += J[i][a] * J[i][b];
      }
    }
    let improved = false;
    for (let attempt = 0; attempt < 12; attempt++) {
      const A = JtJ.map((row, a) => row.map((v, b) => v + (a === b ? lambda * (JtJ[a][a] || 1) + 1e-12 : 0)));
      let delta;
      try {
        delta = solveLinear(A, Jtr.map((v) => -v));
      } catch {
        lambda *= 10;
        continue;
      }
      const maxStep = opts.maxStep ?? Infinity;
      delta = delta.map((d, j) => {
        const limit = variables[j].maxStep ?? maxStep;
        return clamp(d, -limit, limit);
      });
      const trialValues = values.map((v, j) => {
        const lo = variables[j].min ?? -Infinity;
        const hi = variables[j].max ?? Infinity;
        return clamp(v + delta[j], lo, hi);
      });
      const trial = meritFunction(applyVariables(baseSys, variables, trialValues), opts);
      if (trial.merit < current.merit) {
        values = trialValues;
        current = trial;
        lambda = Math.max(lambda / 3, 1e-9);
        improved = true;
        break;
      }
      lambda *= 5;
      if (lambda > 1e9) break;
    }
    history.push({ iteration: iter, merit: current.merit, rmsUm: current.rmsMm * 1000, values: values.slice(), lambda });
    if (!improved) break;
    if (opts.tolerance && history.length > 1) {
      const prev = history[history.length - 2].merit;
      if (Math.abs(prev - current.merit) < opts.tolerance) break;
    }
  }
  const system = applyVariables(baseSys, variables, values);
  return { system, values, merit: current.merit, rmsUm: current.rmsMm * 1000, history, iterations: history.length - 1, details: current.details };
}
export function coordinateDescent(baseSys, variables, opts = {}) {
  let values = variables.map((v) => v.initial ?? getVariable(baseSys, v));
  const steps = variables.map((v) => v.step ?? Math.max(Math.abs(getVariable(baseSys, v)) * 0.05, 0.1));
  let current = meritFunction(applyVariables(baseSys, variables, values), opts);
  const history = [{ iteration: 0, merit: current.merit, values: values.slice() }];
  const rounds = opts.rounds ?? 30;
  for (let round = 1; round <= rounds; round++) {
    let anyImprovement = false;
    for (let j = 0; j < variables.length; j++) {
      for (const dirSign of [1, -1]) {
        const trialValues = values.slice();
        trialValues[j] = clamp(trialValues[j] + dirSign * steps[j], variables[j].min ?? -Infinity, variables[j].max ?? Infinity);
        const trial = meritFunction(applyVariables(baseSys, variables, trialValues), opts);
        if (trial.merit < current.merit - 1e-15) {
          values = trialValues;
          current = trial;
          anyImprovement = true;
        }
      }
    }
    history.push({ iteration: round, merit: current.merit, values: values.slice(), steps: steps.slice() });
    if (!anyImprovement) {
      for (let j = 0; j < steps.length; j++) steps[j] /= 2;
      if (Math.max(...steps) < (opts.minStep ?? 1e-5)) break;
    }
  }
  return { system: applyVariables(baseSys, variables, values), values, merit: current.merit, rmsUm: current.rmsMm * 1000, history };
}
export function nelderMead(baseSys, variables, opts = {}) {
  const n = variables.length;
  const x0 = variables.map((v) => v.initial ?? getVariable(baseSys, v));
  const simplex = [x0.slice()];
  for (let j = 0; j < n; j++) {
    const x = x0.slice();
    x[j] += variables[j].step ?? Math.max(Math.abs(x0[j]) * 0.05, 0.1);
    simplex.push(x);
  }
  const evaluate = (x) => {
    const clamped = x.map((v, j) => clamp(v, variables[j].min ?? -Infinity, variables[j].max ?? Infinity));
    return meritValue(applyVariables(baseSys, variables, clamped), opts);
  };
  let f = simplex.map(evaluate);
  const maxIter = opts.maxIterations ?? 200;
  const alpha = 1;
  const gamma = 2;
  const rho = 0.5;
  const sigma = 0.5;
  for (let iter = 0; iter < maxIter; iter++) {
    const order = f.map((v, i) => i).sort((a, b) => f[a] - f[b]);
    const sortedSimplex = order.map((i) => simplex[i]);
    const sortedF = order.map((i) => f[i]);
    for (let i = 0; i <= n; i++) {
      simplex[i] = sortedSimplex[i];
      f[i] = sortedF[i];
    }
    if (Math.abs(f[n] - f[0]) < (opts.tolerance ?? 1e-12)) break;
    const centroid = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) centroid[j] += simplex[i][j] / n;
    }
    const reflected = centroid.map((c, j) => c + alpha * (c - simplex[n][j]));
    const fReflected = evaluate(reflected);
    if (fReflected < f[0]) {
      const expanded = centroid.map((c, j) => c + gamma * (reflected[j] - c));
      const fExpanded = evaluate(expanded);
      if (fExpanded < fReflected) {
        simplex[n] = expanded;
        f[n] = fExpanded;
      } else {
        simplex[n] = reflected;
        f[n] = fReflected;
      }
    } else if (fReflected < f[n - 1]) {
      simplex[n] = reflected;
      f[n] = fReflected;
    } else {
      const contracted = centroid.map((c, j) => c + rho * (simplex[n][j] - c));
      const fContracted = evaluate(contracted);
      if (fContracted < f[n]) {
        simplex[n] = contracted;
        f[n] = fContracted;
      } else {
        for (let i = 1; i <= n; i++) {
          simplex[i] = simplex[i].map((v, j) => simplex[0][j] + sigma * (v - simplex[0][j]));
          f[i] = evaluate(simplex[i]);
        }
      }
    }
  }
  const bestIdx = f.indexOf(Math.min(...f));
  const values = simplex[bestIdx].map((v, j) => clamp(v, variables[j].min ?? -Infinity, variables[j].max ?? Infinity));
  const finalMerit = meritFunction(applyVariables(baseSys, variables, values), opts);
  return { system: applyVariables(baseSys, variables, values), values, merit: finalMerit.merit, rmsUm: finalMerit.rmsMm * 1000, evaluations: maxIter };
}
export function optimize(sys, variables, opts = {}) {
  const method = opts.method ?? 'dls';
  if (method === 'dls' || method === 'dampedLeastSquares') return dampedLeastSquares(sys, variables, opts);
  if (method === 'coordinate' || method === 'coordinateDescent') return coordinateDescent(sys, variables, opts);
  if (method === 'nelderMead' || method === 'simplex') return nelderMead(sys, variables, opts);
  throw new RangeError(`unknown optimization method ${method}`);
}
export function refocus(sys, opts = {}) {
  const imageIdx = sys.surfaces.findIndex((s) => s.type === 'image');
  const lastOpticalIdx = imageIdx > 0 ? imageIdx - 1 : sys.surfaces.length - 1;
  const variable = { surface: lastOpticalIdx, field: 'thickness', min: 0.1, max: 1000, step: 0.5 };
  return coordinateDescent(sys, [variable], { ...opts, rounds: opts.rounds ?? 40 });
}
export function variableSensitivity(sys, variables, opts = {}) {
  const base = meritFunction(sys, opts);
  return variables.map((variable) => {
    const value = getVariable(sys, variable);
    const step = variable.step ?? Math.max(Math.abs(value) * 1e-3, 1e-4);
    const perturbed = cloneSystem(sys);
    setVariable(perturbed, variable, value + step);
    const m = meritFunction(perturbed, opts);
    return { variable, value, step, dMerit: (m.merit - base.merit) / step, dRmsUm: ((m.rmsMm - base.rmsMm) * 1000) / step };
  });
}
