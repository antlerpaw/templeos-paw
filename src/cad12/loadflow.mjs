import { cx, cAdd, cMul, cConj, cAbs, cPolar, solveLinear, vecNormInf, zeros, invertMatrix } from './complex.mjs';
import { buildYbus, specifiedPowerPu, branchFlows, busInjections, initialVoltages, getBus, cloneNetwork, scaleLoads } from './network.mjs';
export function powerInjectionsPu(ybus, magnitudes, angles) {
  const n = magnitudes.length;
  const p = new Array(n).fill(0);
  const q = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    let pi = 0;
    let qi = 0;
    for (let k = 0; k < n; k++) {
      const g = ybus[i][k].re;
      const b = ybus[i][k].im;
      const diff = angles[i] - angles[k];
      const vk = magnitudes[i] * magnitudes[k];
      pi += vk * (g * Math.cos(diff) + b * Math.sin(diff));
      qi += vk * (g * Math.sin(diff) - b * Math.cos(diff));
    }
    p[i] = pi;
    q[i] = qi;
  }
  return { p, q };
}
export function mismatchVector(net, magnitudes, angles, types = null) {
  const ybus = buildYbus(net);
  const calc = powerInjectionsPu(ybus, magnitudes, angles);
  const spec = specifiedPowerPu(net);
  const busTypes = types ?? net.buses.map((b) => b.type);
  const values = [];
  const labels = [];
  for (let i = 0; i < net.buses.length; i++) {
    if (busTypes[i] !== 'slack') {
      values.push(spec.p[i] - calc.p[i]);
      labels.push(`P${net.buses[i].id}`);
    }
  }
  for (let i = 0; i < net.buses.length; i++) {
    if (busTypes[i] === 'PQ') {
      values.push(spec.q[i] - calc.q[i]);
      labels.push(`Q${net.buses[i].id}`);
    }
  }
  return { values, labels, calc, spec, maxAbs: vecNormInf(values) };
}
export function buildJacobian(net, magnitudes, angles, types = null) {
  const ybus = buildYbus(net);
  const calc = powerInjectionsPu(ybus, magnitudes, angles);
  const busTypes = types ?? net.buses.map((b) => b.type);
  const angleIdx = [];
  const voltIdx = [];
  for (let i = 0; i < net.buses.length; i++) {
    if (busTypes[i] !== 'slack') angleIdx.push(i);
    if (busTypes[i] === 'PQ') voltIdx.push(i);
  }
  const size = angleIdx.length + voltIdx.length;
  const jac = zeros(size);
  const rowOfAngle = new Map(angleIdx.map((bus, pos) => [bus, pos]));
  const rowOfVolt = new Map(voltIdx.map((bus, pos) => [bus, angleIdx.length + pos]));
  for (const i of angleIdx) {
    const row = rowOfAngle.get(i);
    for (const k of angleIdx) {
      if (i === k) {
        jac[row][rowOfAngle.get(k)] = -calc.q[i] - ybus[i][i].im * magnitudes[i] * magnitudes[i];
      } else {
        const g = ybus[i][k].re;
        const b = ybus[i][k].im;
        const diff = angles[i] - angles[k];
        jac[row][rowOfAngle.get(k)] = magnitudes[i] * magnitudes[k] * (g * Math.sin(diff) - b * Math.cos(diff));
      }
    }
    for (const k of voltIdx) {
      const col = rowOfVolt.get(k);
      if (i === k) {
        jac[row][col] = calc.p[i] / magnitudes[i] + ybus[i][i].re * magnitudes[i];
      } else {
        const g = ybus[i][k].re;
        const b = ybus[i][k].im;
        const diff = angles[i] - angles[k];
        jac[row][col] = magnitudes[i] * (g * Math.cos(diff) + b * Math.sin(diff));
      }
    }
  }
  for (const i of voltIdx) {
    const row = rowOfVolt.get(i);
    for (const k of angleIdx) {
      const col = rowOfAngle.get(k);
      if (i === k) {
        jac[row][col] = calc.p[i] - ybus[i][i].re * magnitudes[i] * magnitudes[i];
      } else {
        const g = ybus[i][k].re;
        const b = ybus[i][k].im;
        const diff = angles[i] - angles[k];
        jac[row][col] = -magnitudes[i] * magnitudes[k] * (g * Math.cos(diff) + b * Math.sin(diff));
      }
    }
    for (const k of voltIdx) {
      const col = rowOfVolt.get(k);
      if (i === k) {
        jac[row][col] = calc.q[i] / magnitudes[i] - ybus[i][i].im * magnitudes[i];
      } else {
        const g = ybus[i][k].re;
        const b = ybus[i][k].im;
        const diff = angles[i] - angles[k];
        jac[row][col] = magnitudes[i] * (g * Math.sin(diff) - b * Math.cos(diff));
      }
    }
  }
  return { jacobian: jac, angleIdx, voltIdx, calc };
}
function prepareState(net, options) {
  const init = initialVoltages(net);
  const magnitudes = options.initialMagnitudes ? options.initialMagnitudes.slice() : init.magnitudes;
  const angles = options.initialAngles ? options.initialAngles.slice() : init.angles;
  if (options.flatStart) {
    for (let i = 0; i < net.buses.length; i++) {
      if (net.buses[i].type === 'PQ') magnitudes[i] = 1;
      if (net.buses[i].type !== 'slack') angles[i] = 0;
    }
  }
  return { magnitudes, angles };
}
function finalizeResult(net, magnitudes, angles, meta) {
  const phasors = magnitudes.map((v, i) => cPolar(v, angles[i]));
  const flows = branchFlows(net, phasors);
  const injections = busInjections(net, phasors);
  let pLossMw = 0;
  let qLossMvar = 0;
  for (const flow of flows) {
    pLossMw += flow.pLossMw;
    qLossMvar += flow.qLossMvar;
  }
  const buses = net.buses.map((bus, i) => ({
    id: bus.id,
    name: bus.name,
    kv: bus.kv,
    type: meta.effectiveTypes ? meta.effectiveTypes[i] : bus.type,
    vPu: magnitudes[i],
    vKv: magnitudes[i] * bus.kv,
    angleDeg: angles[i] * 180 / Math.PI,
    pMw: injections[i].pMw,
    qMvar: injections[i].qMvar,
    voltageViolation: magnitudes[i] < bus.vMin || magnitudes[i] > bus.vMax,
  }));
  const overloaded = flows.filter((f) => f.overloaded);
  return {
    converged: meta.converged,
    method: meta.method,
    iterations: meta.iterations,
    maxMismatchPu: meta.maxMismatchPu,
    history: meta.history,
    magnitudes: magnitudes.slice(),
    anglesRad: angles.slice(),
    phasors,
    buses,
    flows,
    injections,
    pLossMw,
    qLossMvar,
    overloadedCount: overloaded.length,
    voltageViolationCount: buses.filter((b) => b.voltageViolation).length,
    switchedBuses: meta.switchedBuses ?? [],
  };
}
export function solveNewtonRaphson(net, options = {}) {
  const tolerance = options.tolerance ?? 1e-10;
  const maxIterations = options.maxIterations ?? 50;
  const enforceQLimits = options.enforceQLimits ?? false;
  const state = prepareState(net, options);
  const types = net.buses.map((b) => b.type);
  const switchedBuses = [];
  const history = [];
  let converged = false;
  let maxMismatch = Infinity;
  let iteration = 0;
  for (iteration = 0; iteration <= maxIterations; iteration++) {
    const mismatch = mismatchVector(net, state.magnitudes, state.angles, types);
    maxMismatch = mismatch.maxAbs;
    history.push({ iteration, maxMismatchPu: maxMismatch });
    if (maxMismatch < tolerance) {
      converged = true;
      break;
    }
    if (iteration === maxIterations) break;
    const built = buildJacobian(net, state.magnitudes, state.angles, types);
    let correction;
    try {
      correction = solveLinear(built.jacobian, mismatch.values);
    } catch (error) {
      return finalizeResult(net, state.magnitudes, state.angles, {
        converged: false,
        method: 'newton-raphson',
        iterations: iteration,
        maxMismatchPu: maxMismatch,
        history,
        effectiveTypes: types,
        switchedBuses,
      });
    }
    let stepScale = 1;
    if (options.damping) {
      const largest = vecNormInf(correction);
      if (largest > 0.5) stepScale = 0.5 / largest;
    }
    built.angleIdx.forEach((busIdx, pos) => {
      state.angles[busIdx] += stepScale * correction[pos];
    });
    built.voltIdx.forEach((busIdx, pos) => {
      const col = built.angleIdx.length + pos;
      state.magnitudes[busIdx] += stepScale * correction[col];
      if (state.magnitudes[busIdx] < 0.1) state.magnitudes[busIdx] = 0.1;
      if (state.magnitudes[busIdx] > 2) state.magnitudes[busIdx] = 2;
    });
    if (enforceQLimits) {
      const changed = enforceReactiveLimits(net, state, types, switchedBuses);
      if (changed && iteration > 2) continue;
    }
  }
  return finalizeResult(net, state.magnitudes, state.angles, {
    converged,
    method: 'newton-raphson',
    iterations: iteration,
    maxMismatchPu: maxMismatch,
    history,
    effectiveTypes: types,
    switchedBuses,
  });
}
function enforceReactiveLimits(net, state, types, switchedBuses) {
  const ybus = buildYbus(net);
  const calc = powerInjectionsPu(ybus, state.magnitudes, state.angles);
  const spec = specifiedPowerPu(net);
  let changed = false;
  for (let i = 0; i < net.buses.length; i++) {
    if (types[i] !== 'PV') continue;
    const gens = net.generators.filter((g) => g.bus === net.buses[i].id && g.inService);
    if (gens.length === 0) continue;
    const qLoadPu = gens.reduce((sum, g) => sum, 0);
    const loadQ = net.loads.filter((l) => l.bus === net.buses[i].id && l.inService).reduce((s, l) => s + l.qMvar, 0);
    const qGenMvar = calc.q[i] * net.mvaBase + loadQ + qLoadPu;
    const qMax = gens.reduce((s, g) => s + (Number.isFinite(g.qMaxMvar) ? g.qMaxMvar : 1e9), 0);
    const qMin = gens.reduce((s, g) => s + (Number.isFinite(g.qMinMvar) ? g.qMinMvar : -1e9), 0);
    if (qGenMvar > qMax + 1e-6 || qGenMvar < qMin - 1e-6) {
      const limit = qGenMvar > qMax ? qMax : qMin;
      for (const gen of gens) gen.qMvar = limit / gens.length;
      types[i] = 'PQ';
      switchedBuses.push(net.buses[i].id);
      changed = true;
    }
  }
  return changed;
}
export function solveGaussSeidel(net, options = {}) {
  const tolerance = options.tolerance ?? 1e-9;
  const maxIterations = options.maxIterations ?? 5000;
  const acceleration = options.acceleration ?? 1.4;
  const ybus = buildYbus(net);
  const spec = specifiedPowerPu(net);
  const state = prepareState(net, options);
  const phasors = state.magnitudes.map((v, i) => cPolar(v, state.angles[i]));
  const history = [];
  let converged = false;
  let maxMismatch = Infinity;
  let iteration = 0;
  for (iteration = 1; iteration <= maxIterations; iteration++) {
    let maxChange = 0;
    for (let i = 0; i < net.buses.length; i++) {
      if (net.buses[i].type === 'slack') continue;
      let sum = cx(0, 0);
      for (let k = 0; k < net.buses.length; k++) {
        if (k === i) continue;
        sum = cAdd(sum, cMul(ybus[i][k], phasors[k]));
      }
      let qSpec = spec.q[i];
      if (net.buses[i].type === 'PV') {
        let current = cMul(ybus[i][i], phasors[i]);
        for (let k = 0; k < net.buses.length; k++) {
          if (k !== i) current = cAdd(current, cMul(ybus[i][k], phasors[k]));
        }
        const sCalc = cMul(phasors[i], cConj(current));
        qSpec = sCalc.im;
      }
      const sSpec = cx(spec.p[i], qSpec);
      const numerator = cAdd(cDivSafe(cConj(sSpec), cConj(phasors[i])), cMul(cx(-1, 0), sum));
      let newVoltage = cDivSafe(numerator, ybus[i][i]);
      if (net.buses[i].type === 'PV') {
        const mag = net.buses[i].vPu;
        const angle = Math.atan2(newVoltage.im, newVoltage.re);
        newVoltage = cPolar(mag, angle);
      }
      const accelerated = cx(
        phasors[i].re + acceleration * (newVoltage.re - phasors[i].re),
        phasors[i].im + acceleration * (newVoltage.im - phasors[i].im),
      );
      if (net.buses[i].type === 'PV') {
        const angle = Math.atan2(accelerated.im, accelerated.re);
        phasors[i] = cPolar(net.buses[i].vPu, angle);
      } else {
        phasors[i] = accelerated;
      }
      maxChange = Math.max(maxChange, cAbs({ re: newVoltage.re - state.magnitudes[i] * Math.cos(state.angles[i]), im: newVoltage.im - state.magnitudes[i] * Math.sin(state.angles[i]) }));
    }
    for (let i = 0; i < phasors.length; i++) {
      state.magnitudes[i] = cAbs(phasors[i]);
      state.angles[i] = Math.atan2(phasors[i].im, phasors[i].re);
    }
    const mismatch = mismatchVector(net, state.magnitudes, state.angles);
    maxMismatch = mismatch.maxAbs;
    if (iteration % 10 === 0 || maxMismatch < tolerance) history.push({ iteration, maxMismatchPu: maxMismatch, maxChange });
    if (maxMismatch < tolerance) {
      converged = true;
      break;
    }
  }
  return finalizeResult(net, state.magnitudes, state.angles, {
    converged,
    method: 'gauss-seidel',
    iterations: iteration,
    maxMismatchPu: maxMismatch,
    history,
  });
}
function cDivSafe(a, b) {
  const d = b.re * b.re + b.im * b.im;
  if (d < 1e-18) throw new RangeError('division by near-zero in Gauss-Seidel');
  return cx((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d);
}
export function solveFastDecoupled(net, options = {}) {
  const tolerance = options.tolerance ?? 1e-8;
  const maxIterations = options.maxIterations ?? 100;
  const ybus = buildYbus(net);
  const state = prepareState(net, { ...options, flatStart: options.flatStart ?? true });
  const angleIdx = net.buses.map((b, i) => (b.type !== 'slack' ? i : -1)).filter((i) => i >= 0);
  const voltIdx = net.buses.map((b, i) => (b.type === 'PQ' ? i : -1)).filter((i) => i >= 0);
  const bPrime = angleIdx.map((i) => angleIdx.map((k) => -ybus[i][k].im));
  const bDoublePrime = voltIdx.map((i) => voltIdx.map((k) => -ybus[i][k].im));
  const history = [];
  let converged = false;
  let maxMismatch = Infinity;
  let iteration = 0;
  for (iteration = 0; iteration < maxIterations; iteration++) {
    const mismatch = mismatchVector(net, state.magnitudes, state.angles);
    maxMismatch = mismatch.maxAbs;
    history.push({ iteration, maxMismatchPu: maxMismatch });
    if (maxMismatch < tolerance) {
      converged = true;
      break;
    }
    const pMismatch = angleIdx.map((i) => (mismatch.spec.p[i] - mismatch.calc.p[i]) / state.magnitudes[i]);
    const dTheta = solveLinear(bPrime, pMismatch);
    angleIdx.forEach((busIdx, pos) => {
      state.angles[busIdx] += dTheta[pos];
    });
    const afterP = mismatchVector(net, state.magnitudes, state.angles);
    const qMismatch = voltIdx.map((i) => (afterP.spec.q[i] - afterP.calc.q[i]) / state.magnitudes[i]);
    if (voltIdx.length > 0) {
      const dV = solveLinear(bDoublePrime, qMismatch);
      voltIdx.forEach((busIdx, pos) => {
        state.magnitudes[busIdx] += dV[pos];
      });
    }
  }
  const finalMismatch = mismatchVector(net, state.magnitudes, state.angles);
  return finalizeResult(net, state.magnitudes, state.angles, {
    converged: converged || finalMismatch.maxAbs < tolerance,
    method: 'fast-decoupled',
    iterations: iteration,
    maxMismatchPu: finalMismatch.maxAbs,
    history,
  });
}
export function solveLoadFlow(net, options = {}) {
  const method = options.method ?? 'newton-raphson';
  if (method === 'newton-raphson' || method === 'nr') return solveNewtonRaphson(net, options);
  if (method === 'gauss-seidel' || method === 'gs') return solveGaussSeidel(net, options);
  if (method === 'fast-decoupled' || method === 'fdlf') return solveFastDecoupled(net, options);
  throw new RangeError(`unknown load flow method ${method}`);
}
export function twoBusAnalytic(vSlack, rPu, xPu, pPu, qPu) {
  const a = rPu * pPu + xPu * qPu;
  const b = xPu * pPu - rPu * qPu;
  const vs2 = vSlack * vSlack;
  const discriminant = (vs2 - 2 * a) * (vs2 - 2 * a) - 4 * (a * a + b * b);
  if (discriminant < 0) return { feasible: false, discriminant, vPu: null, angleRad: null };
  const v2 = ((vs2 - 2 * a) + Math.sqrt(discriminant)) / 2;
  const v = Math.sqrt(Math.max(0, v2));
  const angle = Math.atan2(-b, v2 + a);
  return { feasible: true, discriminant, vPu: v, angleRad: angle, lowVoltagePu: Math.sqrt(Math.max(0, ((vs2 - 2 * a) - Math.sqrt(discriminant)) / 2)) };
}
export function dcLoadFlow(net, options = {}) {
  const n = net.buses.length;
  const slackIdx = net.buses.findIndex((b) => b.type === 'slack');
  if (slackIdx < 0) throw new RangeError('DC load flow needs slack');
  const others = net.buses.map((_, i) => i).filter((i) => i !== slackIdx);
  const size = others.length;
  const bMatrix = zeros(size);
  const pos = new Map(others.map((bus, i) => [bus, i]));
  for (const branch of net.branches) {
    if (!branch.inService) continue;
    const f = net.buses.findIndex((b) => b.id === branch.from);
    const t = net.buses.findIndex((b) => b.id === branch.to);
    const susceptance = 1 / branch.xPu;
    if (pos.has(f)) bMatrix[pos.get(f)][pos.get(f)] += susceptance;
    if (pos.has(t)) bMatrix[pos.get(t)][pos.get(t)] += susceptance;
    if (pos.has(f) && pos.has(t)) {
      bMatrix[pos.get(f)][pos.get(t)] -= susceptance;
      bMatrix[pos.get(t)][pos.get(f)] -= susceptance;
    }
  }
  const spec = specifiedPowerPu(net);
  const injections = others.map((i) => spec.p[i]);
  const anglesOthers = size > 0 ? solveLinear(bMatrix, injections) : [];
  const angles = new Array(n).fill(0);
  others.forEach((busIdx, i) => {
    angles[busIdx] = anglesOthers[i];
  });
  const flows = [];
  for (const branch of net.branches) {
    if (!branch.inService) continue;
    const f = net.buses.findIndex((b) => b.id === branch.from);
    const t = net.buses.findIndex((b) => b.id === branch.to);
    const pPu = (angles[f] - angles[t]) / branch.xPu;
    flows.push({ id: branch.id, from: branch.from, to: branch.to, pMw: pPu * net.mvaBase, loadingPercent: Number.isFinite(branch.ratingMva) ? 100 * Math.abs(pPu * net.mvaBase) / branch.ratingMva : 0 });
  }
  const slackPMw = -flows.reduce((sum, flow) => sum, 0) - spec.p.reduce((s, v, i) => (i === slackIdx ? s : s + v), 0) * net.mvaBase;
  return { anglesRad: angles, anglesDeg: angles.map((a) => a * 180 / Math.PI), flows, slackPMw, lossesMw: 0 };
}
export function ptdf(net, branchId) {
  const branch = net.branches.find((b) => b.id === branchId);
  if (!branch) throw new RangeError(`unknown branch ${branchId}`);
  const base = dcLoadFlow(net);
  const baseFlow = base.flows.find((f) => f.id === branchId).pMw;
  const factors = {};
  for (const bus of net.buses) {
    if (bus.type === 'slack') {
      factors[bus.id] = 0;
      continue;
    }
    const copy = cloneNetwork(net);
    const gen = copy.generators.find((g) => g.bus === bus.id);
    if (gen) gen.pMw += 1;
    else copy.loads.push({ id: 'ptdf-probe', bus: bus.id, pMw: -1, qMvar: 0, zipP: [0, 0, 1], zipQ: [0, 0, 1], inService: true });
    const perturbed = dcLoadFlow(copy);
    factors[bus.id] = perturbed.flows.find((f) => f.id === branchId).pMw - baseFlow;
  }
  return factors;
}
export function continuationLoadFlow(net, options = {}) {
  const step = options.step ?? 0.1;
  const maxLambda = options.maxLambda ?? 2;
  const points = [];
  let lastGood = null;
  for (let lambda = 0; lambda <= maxLambda + 1e-9; lambda += step) {
    const scaled = scaleLoads(net, 1 + lambda, 1 + lambda);
    const initial = lastGood ? { initialMagnitudes: lastGood.magnitudes, initialAngles: lastGood.anglesRad } : {};
    const result = solveNewtonRaphson(scaled, { ...initial, maxIterations: 30 });
    const minVoltage = Math.min(...result.magnitudes);
    points.push({ lambda, converged: result.converged, minVoltagePu: minVoltage, lossesMw: result.pLossMw, maxMismatchPu: result.maxMismatchPu });
    if (!result.converged) break;
    lastGood = result;
  }
  const nose = points.filter((p) => p.converged).pop() ?? null;
  return { points, noseLambda: nose ? nose.lambda : null, marginPercent: nose ? 100 * nose.lambda : 0 };
}
export function voltageSensitivity(net, result) {
  const built = buildJacobian(net, result.magnitudes, result.anglesRad);
  const inverse = invertMatrix(built.jacobian);
  const sensitivities = [];
  built.voltIdx.forEach((busIdx, pos) => {
    const row = built.angleIdx.length + pos;
    const entries = {};
    built.voltIdx.forEach((qBus, qPos) => {
      const col = built.angleIdx.length + qPos;
      entries[net.buses[qBus].id] = inverse[row][col] / net.mvaBase;
    });
    sensitivities.push({ bus: net.buses[busIdx].id, dVdQPerMvar: entries, self: entries[net.buses[busIdx].id] });
  });
  return sensitivities;
}
export function lossSensitivity(net, result) {
  const baseLoss = result.pLossMw;
  const entries = [];
  for (const bus of net.buses) {
    if (bus.type === 'slack') continue;
    const copy = cloneNetwork(net);
    const load = copy.loads.find((l) => l.bus === bus.id && l.inService);
    if (load) load.pMw += 1;
    else copy.loads.push({ id: 'loss-probe', bus: bus.id, pMw: 1, qMvar: 0, zipP: [0, 0, 1], zipQ: [0, 0, 1], inService: true });
    const perturbed = solveNewtonRaphson(copy, { initialMagnitudes: result.magnitudes, initialAngles: result.anglesRad });
    entries.push({ bus: bus.id, dLossPerMw: perturbed.converged ? perturbed.pLossMw - baseLoss : null });
  }
  return entries;
}
export function contingencyNminus1(net, options = {}) {
  const base = solveNewtonRaphson(net, options);
  const cases = [];
  for (const branch of net.branches) {
    if (!branch.inService) continue;
    const copy = cloneNetwork(net);
    const target = copy.branches.find((b) => b.id === branch.id);
    target.inService = false;
    let result = null;
    let error = null;
    try {
      result = solveNewtonRaphson(copy, { initialMagnitudes: base.magnitudes, initialAngles: base.anglesRad, maxIterations: 40 });
    } catch (err) {
      error = String(err.message ?? err);
    }
    cases.push({
      outage: branch.id,
      converged: result ? result.converged : false,
      error,
      minVoltagePu: result ? Math.min(...result.magnitudes) : null,
      maxLoadingPercent: result && result.flows.length ? Math.max(...result.flows.map((f) => f.loadingPercent)) : null,
      overloadedCount: result ? result.overloadedCount : null,
      voltageViolationCount: result ? result.voltageViolationCount : null,
      lossesMw: result ? result.pLossMw : null,
    });
  }
  const severity = (c) => (c.converged ? (c.overloadedCount ?? 0) * 100 + (c.maxLoadingPercent ?? 0) : 1e6);
  cases.sort((a, b) => severity(b) - severity(a));
  return { base, cases, worst: cases[0] ?? null };
}
export function optimalTapSearch(net, transformerId, options = {}) {
  const branch = net.branches.find((b) => b.id === transformerId);
  if (!branch) throw new RangeError(`unknown transformer branch ${transformerId}`);
  const low = options.low ?? 0.9;
  const high = options.high ?? 1.1;
  const step = options.step ?? 0.0125;
  const targetBus = options.targetBus ?? branch.to;
  const candidates = [];
  for (let tap = low; tap <= high + 1e-9; tap += step) {
    const copy = cloneNetwork(net);
    copy.branches.find((b) => b.id === transformerId).tap = tap;
    const result = solveNewtonRaphson(copy);
    const busResult = result.buses.find((b) => b.id === targetBus);
    const voltageError = busResult ? Math.abs(busResult.vPu - (options.targetVoltagePu ?? 1)) : Infinity;
    candidates.push({ tap, converged: result.converged, targetVoltagePu: busResult?.vPu ?? null, voltageError, lossesMw: result.pLossMw });
  }
  const feasible = candidates.filter((c) => c.converged);
  feasible.sort((a, b) => a.voltageError - b.voltageError || a.lossesMw - b.lossesMw);
  return { candidates, best: feasible[0] ?? null };
}
export function loadFlowSummary(result) {
  const minBus = result.buses.reduce((a, b) => (b.vPu < a.vPu ? b : a), result.buses[0]);
  const maxBus = result.buses.reduce((a, b) => (b.vPu > a.vPu ? b : a), result.buses[0]);
  const maxFlow = result.flows.length ? result.flows.reduce((a, f) => (f.loadingPercent > a.loadingPercent ? f : a), result.flows[0]) : null;
  return {
    converged: result.converged,
    method: result.method,
    iterations: result.iterations,
    maxMismatchPu: result.maxMismatchPu,
    lossesMw: result.pLossMw,
    lossesMvar: result.qLossMvar,
    minVoltage: { bus: minBus.id, vPu: minBus.vPu },
    maxVoltage: { bus: maxBus.id, vPu: maxBus.vPu },
    maxLoading: maxFlow ? { branch: maxFlow.id, percent: maxFlow.loadingPercent } : null,
    overloadedCount: result.overloadedCount,
    voltageViolationCount: result.voltageViolationCount,
  };
}
export function checkBusVoltage(result, busId) {
  const bus = result.buses.find((b) => b.id === busId);
  if (!bus) throw new RangeError(`bus ${busId} not in result`);
  return bus;
}
export function slackPower(result, net) {
  const slack = net.buses.find((b) => b.type === 'slack');
  if (!slack) throw new RangeError('no slack bus');
  return checkBusVoltage(result, slack.id);
}
export function reactiveReserve(net, result) {
  const reserves = [];
  for (const gen of net.generators) {
    if (!gen.inService) continue;
    const bus = result.buses.find((b) => b.id === gen.bus);
    const loadQ = net.loads.filter((l) => l.bus === gen.bus && l.inService).reduce((s, l) => s + l.qMvar, 0);
    const qGen = bus.qMvar + loadQ;
    reserves.push({
      generator: gen.id,
      bus: gen.bus,
      qMvar: qGen,
      qMinMvar: gen.qMinMvar,
      qMaxMvar: gen.qMaxMvar,
      reserveUpMvar: Number.isFinite(gen.qMaxMvar) ? gen.qMaxMvar - qGen : Infinity,
      reserveDownMvar: Number.isFinite(gen.qMinMvar) ? qGen - gen.qMinMvar : Infinity,
    });
  }
  return reserves;
}
export function economicDispatch(generators, totalMw) {
  const active = generators.filter((g) => (g.pMaxMw ?? Infinity) > (g.pMinMw ?? 0));
  if (active.length === 0) throw new RangeError('no generators for dispatch');
  const minTotal = active.reduce((s, g) => s + (g.pMinMw ?? 0), 0);
  const maxTotal = active.reduce((s, g) => s + (Number.isFinite(g.pMaxMw) ? g.pMaxMw : 1e9), 0);
  if (totalMw < minTotal || totalMw > maxTotal) throw new RangeError('dispatch demand outside capability');
  let lambdaLow = -1000;
  let lambdaHigh = 1000;
  const dispatchAt = (lambda) => active.map((g) => {
    const a = g.costA ?? 0.01;
    const b = g.costB ?? 20;
    const unconstrained = (lambda - b) / (2 * a);
    return Math.min(g.pMaxMw ?? Infinity, Math.max(g.pMinMw ?? 0, unconstrained));
  });
  for (let iter = 0; iter < 200; iter++) {
    const lambda = (lambdaLow + lambdaHigh) / 2;
    const total = dispatchAt(lambda).reduce((s, v) => s + v, 0);
    if (total < totalMw) lambdaLow = lambda;
    else lambdaHigh = lambda;
  }
  const lambda = (lambdaLow + lambdaHigh) / 2;
  const outputs = dispatchAt(lambda);
  let cost = 0;
  const units = active.map((g, i) => {
    const unitCost = (g.costA ?? 0.01) * outputs[i] * outputs[i] + (g.costB ?? 20) * outputs[i] + (g.costC ?? 0);
    cost += unitCost;
    return { id: g.id, pMw: outputs[i], costPerHour: unitCost };
  });
  return { lambda, units, totalMw: outputs.reduce((s, v) => s + v, 0), costPerHour: cost };
}
