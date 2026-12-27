import { cx, cAdd, cSub, cMul, cDiv, cConj, cAbs, cPolar, zerosCx, isSymmetricCx } from './complex.mjs';
import { assertPositive, assertFinite, baseCurrentAmp } from './units.mjs';
let autoId = 1;
function nextId(prefix) {
  const id = `${prefix}${autoId}`;
  autoId += 1;
  return id;
}
export function createNetwork(options = {}) {
  const mvaBase = options.mvaBase ?? 100;
  assertPositive(mvaBase, 'mvaBase');
  return {
    name: options.name ?? 'network',
    mvaBase,
    frequencyHz: options.frequencyHz ?? 50,
    buses: [],
    branches: [],
    transformers: [],
    generators: [],
    loads: [],
    shunts: [],
  };
}
export function addBus(net, spec) {
  if (!spec || spec.id === undefined) throw new TypeError('bus id required');
  if (net.buses.some((b) => b.id === spec.id)) throw new RangeError(`duplicate bus ${spec.id}`);
  const type = spec.type ?? 'PQ';
  if (!['slack', 'PV', 'PQ'].includes(type)) throw new RangeError(`bad bus type ${type}`);
  const bus = {
    id: spec.id,
    name: spec.name ?? String(spec.id),
    kv: spec.kv ?? 110,
    type,
    vPu: spec.vPu ?? 1,
    angleDeg: spec.angleDeg ?? 0,
    vMin: spec.vMin ?? 0.95,
    vMax: spec.vMax ?? 1.05,
    x: spec.x ?? null,
    y: spec.y ?? null,
    area: spec.area ?? 'default',
  };
  assertPositive(bus.kv, 'bus.kv');
  assertPositive(bus.vPu, 'bus.vPu');
  if (bus.vMin >= bus.vMax) throw new RangeError('vMin must be below vMax');
  net.buses.push(bus);
  return bus;
}
export function getBus(net, id) {
  const bus = net.buses.find((b) => b.id === id);
  if (!bus) throw new RangeError(`unknown bus ${id}`);
  return bus;
}
export function busIndex(net, id) {
  const idx = net.buses.findIndex((b) => b.id === id);
  if (idx < 0) throw new RangeError(`unknown bus ${id}`);
  return idx;
}
export function addBranch(net, spec) {
  getBus(net, spec.from);
  getBus(net, spec.to);
  if (spec.from === spec.to) throw new RangeError('branch ends must differ');
  const branch = {
    id: spec.id ?? nextId('L'),
    name: spec.name ?? String(spec.id ?? 'line'),
    from: spec.from,
    to: spec.to,
    rPu: spec.rPu ?? 0,
    xPu: spec.xPu ?? 0,
    bPu: spec.bPu ?? 0,
    gPu: spec.gPu ?? 0,
    ratingMva: spec.ratingMva ?? Infinity,
    ratingAmp: spec.ratingAmp ?? null,
    lengthKm: spec.lengthKm ?? null,
    inService: spec.inService ?? true,
    tap: spec.tap ?? 1,
    shiftDeg: spec.shiftDeg ?? 0,
    kind: spec.kind ?? 'line',
  };
  assertFinite(branch.rPu, 'rPu');
  assertFinite(branch.xPu, 'xPu');
  if (Math.hypot(branch.rPu, branch.xPu) < 1e-12) throw new RangeError('branch impedance is zero');
  assertPositive(branch.tap, 'tap');
  net.branches.push(branch);
  return branch;
}
export function addLineFromOhm(net, spec) {
  const fromBus = getBus(net, spec.from);
  const zBase = fromBus.kv * fromBus.kv / net.mvaBase;
  const yBase = 1 / zBase;
  return addBranch(net, {
    ...spec,
    rPu: (spec.rOhm ?? 0) / zBase,
    xPu: (spec.xOhm ?? 0) / zBase,
    bPu: (spec.bSiemens ?? 0) / yBase,
    gPu: (spec.gSiemens ?? 0) / yBase,
  });
}
export function addLinePerKm(net, spec) {
  assertPositive(spec.lengthKm, 'lengthKm');
  return addLineFromOhm(net, {
    ...spec,
    rOhm: (spec.rOhmKm ?? 0) * spec.lengthKm,
    xOhm: (spec.xOhmKm ?? 0) * spec.lengthKm,
    bSiemens: (spec.bMicroSKm ?? 0) * 1e-6 * spec.lengthKm,
    gSiemens: (spec.gMicroSKm ?? 0) * 1e-6 * spec.lengthKm,
  });
}
export function addTransformer(net, spec) {
  const hv = getBus(net, spec.from);
  const lv = getBus(net, spec.to);
  const mva = spec.mva ?? net.mvaBase;
  assertPositive(mva, 'transformer mva');
  let rPu = spec.rPu;
  let xPu = spec.xPu;
  if (rPu === undefined || xPu === undefined) {
    const uk = (spec.ukPercent ?? 10) / 100;
    const pkMw = (spec.pkKw ?? 0) / 1000;
    const rOwn = pkMw / mva;
    const xOwn = Math.sqrt(Math.max(0, uk * uk - rOwn * rOwn));
    const scale = net.mvaBase / mva;
    rPu = rOwn * scale;
    xPu = xOwn * scale;
  }
  const turnsRatio = spec.turnsRatio ?? (hv.kv / lv.kv);
  const nominalRatio = hv.kv / lv.kv;
  const tap = spec.tap ?? (turnsRatio / nominalRatio);
  const branch = addBranch(net, {
    id: spec.id ?? nextId('T'),
    name: spec.name ?? 'transformer',
    from: spec.from,
    to: spec.to,
    rPu,
    xPu,
    bPu: 0,
    gPu: 0,
    ratingMva: spec.ratingMva ?? mva,
    lengthKm: null,
    inService: spec.inService ?? true,
    tap,
    shiftDeg: spec.shiftDeg ?? 0,
    kind: 'transformer',
  });
  const record = {
    id: branch.id,
    from: spec.from,
    to: spec.to,
    mva,
    kvHv: hv.kv,
    kvLv: lv.kv,
    ukPercent: spec.ukPercent ?? null,
    pkKw: spec.pkKw ?? null,
    p0Kw: spec.p0Kw ?? 0,
    i0Percent: spec.i0Percent ?? 0,
    vectorGroup: spec.vectorGroup ?? 'YNd11',
    tapStepPercent: spec.tapStepPercent ?? 1.25,
    tapMin: spec.tapMin ?? 0.85,
    tapMax: spec.tapMax ?? 1.15,
    branchId: branch.id,
  };
  net.transformers.push(record);
  if ((record.p0Kw > 0 || record.i0Percent > 0) && spec.magnetizing !== false) {
    const p0Pu = record.p0Kw / 1000 / net.mvaBase;
    const q0Mvar = mva * record.i0Percent / 100;
    const q0Pu = q0Mvar / net.mvaBase;
    addShunt(net, { id: `${branch.id}-mag`, bus: spec.from, gPu: p0Pu, bPu: -q0Pu, kind: 'magnetizing' });
  }
  return record;
}
export function addGenerator(net, spec) {
  const bus = getBus(net, spec.bus);
  const gen = {
    id: spec.id ?? nextId('G'),
    name: spec.name ?? 'generator',
    bus: spec.bus,
    pMw: spec.pMw ?? 0,
    qMvar: spec.qMvar ?? 0,
    qMinMvar: spec.qMinMvar ?? -Infinity,
    qMaxMvar: spec.qMaxMvar ?? Infinity,
    pMinMw: spec.pMinMw ?? 0,
    pMaxMw: spec.pMaxMw ?? Infinity,
    vPu: spec.vPu ?? bus.vPu,
    mva: spec.mva ?? net.mvaBase,
    xdPu: spec.xdPu ?? 1.8,
    xdPrimePu: spec.xdPrimePu ?? 0.3,
    xdSubPu: spec.xdSubPu ?? 0.2,
    hSeconds: spec.hSeconds ?? 4,
    inService: spec.inService ?? true,
  };
  assertFinite(gen.pMw, 'pMw');
  assertPositive(gen.mva, 'generator mva');
  net.generators.push(gen);
  return gen;
}
export function addLoad(net, spec) {
  getBus(net, spec.bus);
  const load = {
    id: spec.id ?? nextId('D'),
    name: spec.name ?? 'load',
    bus: spec.bus,
    pMw: spec.pMw ?? 0,
    qMvar: spec.qMvar ?? 0,
    zipP: spec.zipP ?? [0, 0, 1],
    zipQ: spec.zipQ ?? [0, 0, 1],
    inService: spec.inService ?? true,
    priority: spec.priority ?? 1,
  };
  assertFinite(load.pMw, 'pMw');
  assertFinite(load.qMvar, 'qMvar');
  validateZip(load.zipP, 'zipP');
  validateZip(load.zipQ, 'zipQ');
  net.loads.push(load);
  return load;
}
export function validateZip(zip, name) {
  if (!Array.isArray(zip) || zip.length !== 3) throw new TypeError(`${name} must have 3 coefficients`);
  const sum = zip[0] + zip[1] + zip[2];
  if (Math.abs(sum - 1) > 1e-6) throw new RangeError(`${name} coefficients must sum to 1`);
  return true;
}
export function zipPower(load, vPu) {
  const zp = load.zipP[0] * vPu * vPu + load.zipP[1] * vPu + load.zipP[2];
  const zq = load.zipQ[0] * vPu * vPu + load.zipQ[1] * vPu + load.zipQ[2];
  return { pMw: load.pMw * zp, qMvar: load.qMvar * zq };
}
export function addShunt(net, spec) {
  getBus(net, spec.bus);
  const shunt = {
    id: spec.id ?? nextId('S'),
    bus: spec.bus,
    gPu: spec.gPu ?? 0,
    bPu: spec.bPu ?? 0,
    kind: spec.kind ?? 'shunt',
    inService: spec.inService ?? true,
  };
  assertFinite(shunt.gPu, 'gPu');
  assertFinite(shunt.bPu, 'bPu');
  net.shunts.push(shunt);
  return shunt;
}
export function addCapacitorBank(net, spec) {
  assertPositive(spec.qMvar, 'qMvar');
  const bPu = spec.qMvar / net.mvaBase;
  return addShunt(net, { id: spec.id, bus: spec.bus, gPu: 0, bPu, kind: 'capacitor' });
}
export function addReactor(net, spec) {
  assertPositive(spec.qMvar, 'qMvar');
  const bPu = -spec.qMvar / net.mvaBase;
  return addShunt(net, { id: spec.id, bus: spec.bus, gPu: 0, bPu, kind: 'reactor' });
}
export function specifiedPowerPu(net) {
  const n = net.buses.length;
  const p = new Array(n).fill(0);
  const q = new Array(n).fill(0);
  for (const gen of net.generators) {
    if (!gen.inService) continue;
    const i = busIndex(net, gen.bus);
    p[i] += gen.pMw / net.mvaBase;
    q[i] += gen.qMvar / net.mvaBase;
  }
  for (const load of net.loads) {
    if (!load.inService) continue;
    const i = busIndex(net, load.bus);
    p[i] -= load.pMw / net.mvaBase;
    q[i] -= load.qMvar / net.mvaBase;
  }
  return { p, q };
}
export function branchAdmittances(branch) {
  const z = cx(branch.rPu, branch.xPu);
  const ySeries = cDiv(cx(1, 0), z);
  const yShuntHalf = cx(branch.gPu / 2, branch.bPu / 2);
  const tapComplex = cPolar(branch.tap, branch.shiftDeg * Math.PI / 180);
  const yff = cDiv(cAdd(ySeries, yShuntHalf), cMul(tapComplex, cConj(tapComplex)));
  const ytt = cAdd(ySeries, yShuntHalf);
  const yft = cDiv(cMul(cx(-1, 0), ySeries), cConj(tapComplex));
  const ytf = cDiv(cMul(cx(-1, 0), ySeries), tapComplex);
  return { ySeries, yShuntHalf, yff, ytt, yft, ytf, tapComplex };
}
export function buildYbus(net, options = {}) {
  const n = net.buses.length;
  const ybus = zerosCx(n);
  for (const branch of net.branches) {
    if (!branch.inService && !options.includeOutOfService) continue;
    const f = busIndex(net, branch.from);
    const t = busIndex(net, branch.to);
    const adm = branchAdmittances(branch);
    ybus[f][f] = cAdd(ybus[f][f], adm.yff);
    ybus[t][t] = cAdd(ybus[t][t], adm.ytt);
    ybus[f][t] = cAdd(ybus[f][t], adm.yft);
    ybus[t][f] = cAdd(ybus[t][f], adm.ytf);
  }
  if (options.includeShunts !== false) {
    for (const shunt of net.shunts) {
      if (!shunt.inService) continue;
      const i = busIndex(net, shunt.bus);
      ybus[i][i] = cAdd(ybus[i][i], cx(shunt.gPu, shunt.bPu));
    }
  }
  return ybus;
}
export function adjacency(net) {
  const map = new Map();
  for (const bus of net.buses) map.set(bus.id, []);
  for (const branch of net.branches) {
    if (!branch.inService) continue;
    map.get(branch.from).push(branch.to);
    map.get(branch.to).push(branch.from);
  }
  return map;
}
export function findIslands(net) {
  const adj = adjacency(net);
  const seen = new Set();
  const islands = [];
  for (const bus of net.buses) {
    if (seen.has(bus.id)) continue;
    const stack = [bus.id];
    const island = [];
    seen.add(bus.id);
    while (stack.length > 0) {
      const current = stack.pop();
      island.push(current);
      for (const next of adj.get(current)) {
        if (!seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
      }
    }
    islands.push(island);
  }
  return islands;
}
export function busDegree(net, busId) {
  let degree = 0;
  for (const branch of net.branches) {
    if (!branch.inService) continue;
    if (branch.from === busId || branch.to === busId) degree += 1;
  }
  return degree;
}
export function totalLoad(net) {
  let pMw = 0;
  let qMvar = 0;
  for (const load of net.loads) {
    if (!load.inService) continue;
    pMw += load.pMw;
    qMvar += load.qMvar;
  }
  return { pMw, qMvar, sMva: Math.hypot(pMw, qMvar) };
}
export function totalGeneration(net) {
  let pMw = 0;
  let qMvar = 0;
  for (const gen of net.generators) {
    if (!gen.inService) continue;
    pMw += gen.pMw;
    qMvar += gen.qMvar;
  }
  return { pMw, qMvar, sMva: Math.hypot(pMw, qMvar) };
}
export function validateNetwork(net) {
  const issues = [];
  const warnings = [];
  if (net.buses.length === 0) issues.push('network has no buses');
  const slacks = net.buses.filter((b) => b.type === 'slack');
  if (slacks.length === 0) issues.push('network has no slack bus');
  if (slacks.length > 1) warnings.push(`network has ${slacks.length} slack buses`);
  const islands = findIslands(net);
  if (islands.length > 1) issues.push(`network has ${islands.length} islands`);
  for (const bus of net.buses) {
    if (busDegree(net, bus.id) === 0 && net.buses.length > 1) warnings.push(`bus ${bus.id} is isolated`);
    if (bus.vPu < bus.vMin || bus.vPu > bus.vMax) warnings.push(`bus ${bus.id} setpoint outside limits`);
    if (bus.type === 'PV' && !net.generators.some((g) => g.bus === bus.id && g.inService)) {
      warnings.push(`PV bus ${bus.id} has no generator`);
    }
  }
  for (const branch of net.branches) {
    if (branch.rPu < 0) warnings.push(`branch ${branch.id} has negative resistance`);
    if (branch.xPu < 0 && branch.kind === 'line') warnings.push(`line ${branch.id} has negative reactance`);
    if (branch.ratingMva <= 0) issues.push(`branch ${branch.id} has non-positive rating`);
  }
  for (const gen of net.generators) {
    if (gen.qMinMvar > gen.qMaxMvar) issues.push(`generator ${gen.id} reactive limits reversed`);
    if (gen.pMw > gen.pMaxMw) warnings.push(`generator ${gen.id} above pMax`);
  }
  const ybus = net.buses.length > 0 ? buildYbus(net) : [];
  const hasShift = net.branches.some((b) => Math.abs(b.shiftDeg) > 1e-9);
  return {
    ok: issues.length === 0,
    issues,
    warnings,
    islands,
    slackCount: slacks.length,
    ybusSymmetric: hasShift ? false : isSymmetricCx(ybus, 1e-8),
  };
}
export function voltagesFromState(net, magnitudes, anglesRad) {
  return net.buses.map((bus, i) => cPolar(magnitudes[i], anglesRad[i]));
}
export function initialVoltages(net) {
  const magnitudes = net.buses.map((b) => b.vPu);
  const angles = net.buses.map((b) => b.angleDeg * Math.PI / 180);
  return { magnitudes, angles, phasors: voltagesFromState(net, magnitudes, angles) };
}
export function branchFlows(net, phasors) {
  const flows = [];
  for (const branch of net.branches) {
    if (!branch.inService) continue;
    const f = busIndex(net, branch.from);
    const t = busIndex(net, branch.to);
    const adm = branchAdmittances(branch);
    const vf = phasors[f];
    const vt = phasors[t];
    const iFrom = cAdd(cMul(adm.yff, vf), cMul(adm.yft, vt));
    const iTo = cAdd(cMul(adm.ytf, vf), cMul(adm.ytt, vt));
    const sFrom = cMul(vf, cConj(iFrom));
    const sTo = cMul(vt, cConj(iTo));
    const loss = cAdd(sFrom, sTo);
    const fromBus = getBus(net, branch.from);
    const toBus = getBus(net, branch.to);
    const iFromAmp = cAbs(iFrom) * baseCurrentAmp(fromBus.kv, net.mvaBase);
    const iToAmp = cAbs(iTo) * baseCurrentAmp(toBus.kv, net.mvaBase);
    const sFromMva = cAbs(sFrom) * net.mvaBase;
    const sToMva = cAbs(sTo) * net.mvaBase;
    const loading = Number.isFinite(branch.ratingMva) ? 100 * Math.max(sFromMva, sToMva) / branch.ratingMva : 0;
    flows.push({
      id: branch.id,
      kind: branch.kind,
      from: branch.from,
      to: branch.to,
      pFromMw: sFrom.re * net.mvaBase,
      qFromMvar: sFrom.im * net.mvaBase,
      pToMw: sTo.re * net.mvaBase,
      qToMvar: sTo.im * net.mvaBase,
      pLossMw: loss.re * net.mvaBase,
      qLossMvar: loss.im * net.mvaBase,
      sFromMva,
      sToMva,
      iFromAmp,
      iToAmp,
      iFromPu: cAbs(iFrom),
      iToPu: cAbs(iTo),
      loadingPercent: loading,
      overloaded: loading > 100,
    });
  }
  return flows;
}
export function busInjections(net, phasors) {
  const ybus = buildYbus(net);
  const result = [];
  for (let i = 0; i < net.buses.length; i++) {
    let current = cx(0, 0);
    for (let j = 0; j < net.buses.length; j++) current = cAdd(current, cMul(ybus[i][j], phasors[j]));
    const s = cMul(phasors[i], cConj(current));
    result.push({
      bus: net.buses[i].id,
      pMw: s.re * net.mvaBase,
      qMvar: s.im * net.mvaBase,
      currentPu: cAbs(current),
      vPu: cAbs(phasors[i]),
      angleDeg: Math.atan2(phasors[i].im, phasors[i].re) * 180 / Math.PI,
    });
  }
  return result;
}
export function networkSummary(net) {
  const load = totalLoad(net);
  const generation = totalGeneration(net);
  return {
    name: net.name,
    mvaBase: net.mvaBase,
    buses: net.buses.length,
    branches: net.branches.length,
    transformers: net.transformers.length,
    generators: net.generators.length,
    loads: net.loads.length,
    shunts: net.shunts.length,
    loadMw: load.pMw,
    loadMvar: load.qMvar,
    generationMw: generation.pMw,
    generationMvar: generation.qMvar,
  };
}
export function cloneNetwork(net) {
  return JSON.parse(JSON.stringify(net, (key, value) => (value === Infinity ? null : value)), (key, value) => {
    if ((key === 'ratingMva' || key === 'qMaxMvar' || key === 'pMaxMw') && value === null) return Infinity;
    if (key === 'qMinMvar' && value === null) return -Infinity;
    return value;
  });
}
export function scaleLoads(net, factorP, factorQ = factorP) {
  const copy = cloneNetwork(net);
  for (const load of copy.loads) {
    load.pMw *= factorP;
    load.qMvar *= factorQ;
  }
  return copy;
}
export function setBranchInService(net, branchId, inService) {
  const branch = net.branches.find((b) => b.id === branchId);
  if (!branch) throw new RangeError(`unknown branch ${branchId}`);
  branch.inService = Boolean(inService);
  return branch;
}
export function removeBranch(net, branchId) {
  const before = net.branches.length;
  net.branches = net.branches.filter((b) => b.id !== branchId);
  net.transformers = net.transformers.filter((t) => t.branchId !== branchId);
  return before - net.branches.length;
}
export function parallelBranchEquivalent(branches) {
  let yTotal = cx(0, 0);
  let bTotal = 0;
  for (const branch of branches) {
    const y = cDiv(cx(1, 0), cx(branch.rPu, branch.xPu));
    yTotal = cAdd(yTotal, y);
    bTotal += branch.bPu ?? 0;
  }
  const zEq = cDiv(cx(1, 0), yTotal);
  return { rPu: zEq.re, xPu: zEq.im, bPu: bTotal };
}
export function seriesBranchEquivalent(branches) {
  let r = 0;
  let x = 0;
  for (const branch of branches) {
    r += branch.rPu;
    x += branch.xPu;
  }
  return { rPu: r, xPu: x, bPu: 0 };
}
export function exampleTwoBus() {
  const net = createNetwork({ name: 'two-bus', mvaBase: 100 });
  addBus(net, { id: 1, name: 'Slack', kv: 110, type: 'slack', vPu: 1.02, x: 0, y: 0 });
  addBus(net, { id: 2, name: 'Load', kv: 110, type: 'PQ', vPu: 1, x: 1, y: 0 });
  addBranch(net, { id: 'L12', from: 1, to: 2, rPu: 0.02, xPu: 0.06, bPu: 0.04, ratingMva: 120 });
  addGenerator(net, { id: 'G1', bus: 1, pMw: 0, qMvar: 0, mva: 200 });
  addLoad(net, { id: 'D2', bus: 2, pMw: 60, qMvar: 25 });
  return net;
}
export function exampleThreeBus() {
  const net = createNetwork({ name: 'three-bus', mvaBase: 100 });
  addBus(net, { id: 1, name: 'Slack', kv: 230, type: 'slack', vPu: 1.04, x: 0, y: 1 });
  addBus(net, { id: 2, name: 'Gen', kv: 230, type: 'PV', vPu: 1.02, x: 1, y: 1 });
  addBus(net, { id: 3, name: 'Load', kv: 230, type: 'PQ', vPu: 1, x: 0.5, y: 0 });
  addBranch(net, { id: 'L12', from: 1, to: 2, rPu: 0.01, xPu: 0.05, bPu: 0.06, ratingMva: 250 });
  addBranch(net, { id: 'L13', from: 1, to: 3, rPu: 0.015, xPu: 0.07, bPu: 0.08, ratingMva: 200 });
  addBranch(net, { id: 'L23', from: 2, to: 3, rPu: 0.012, xPu: 0.06, bPu: 0.07, ratingMva: 200 });
  addGenerator(net, { id: 'G1', bus: 1, pMw: 0, mva: 300, qMinMvar: -150, qMaxMvar: 150 });
  addGenerator(net, { id: 'G2', bus: 2, pMw: 80, mva: 150, qMinMvar: -60, qMaxMvar: 80 });
  addLoad(net, { id: 'D3', bus: 3, pMw: 150, qMvar: 60 });
  return net;
}
export function exampleNineBus() {
  const net = createNetwork({ name: 'nine-bus-style', mvaBase: 100 });
  const types = ['slack', 'PV', 'PV', 'PQ', 'PQ', 'PQ', 'PQ', 'PQ', 'PQ'];
  for (let i = 1; i <= 9; i++) {
    addBus(net, { id: i, name: `B${i}`, kv: i <= 3 ? 16.5 : 230, type: types[i - 1], vPu: i === 1 ? 1.04 : i <= 3 ? 1.025 : 1, x: (i - 1) % 3, y: Math.floor((i - 1) / 3) });
  }
  addTransformer(net, { id: 'T14', from: 1, to: 4, mva: 250, ukPercent: 5.76, pkKw: 0, magnetizing: false });
  addTransformer(net, { id: 'T27', from: 2, to: 7, mva: 250, ukPercent: 6.25, pkKw: 0, magnetizing: false });
  addTransformer(net, { id: 'T39', from: 3, to: 9, mva: 250, ukPercent: 5.86, pkKw: 0, magnetizing: false });
  addBranch(net, { id: 'L45', from: 4, to: 5, rPu: 0.01, xPu: 0.085, bPu: 0.176, ratingMva: 250 });
  addBranch(net, { id: 'L46', from: 4, to: 6, rPu: 0.017, xPu: 0.092, bPu: 0.158, ratingMva: 250 });
  addBranch(net, { id: 'L57', from: 5, to: 7, rPu: 0.032, xPu: 0.161, bPu: 0.306, ratingMva: 250 });
  addBranch(net, { id: 'L69', from: 6, to: 9, rPu: 0.039, xPu: 0.17, bPu: 0.358, ratingMva: 250 });
  addBranch(net, { id: 'L78', from: 7, to: 8, rPu: 0.0085, xPu: 0.072, bPu: 0.149, ratingMva: 250 });
  addBranch(net, { id: 'L89', from: 8, to: 9, rPu: 0.0119, xPu: 0.1008, bPu: 0.209, ratingMva: 250 });
  addGenerator(net, { id: 'G1', bus: 1, pMw: 0, mva: 250, qMinMvar: -150, qMaxMvar: 200 });
  addGenerator(net, { id: 'G2', bus: 2, pMw: 163, mva: 250, qMinMvar: -100, qMaxMvar: 150 });
  addGenerator(net, { id: 'G3', bus: 3, pMw: 85, mva: 250, qMinMvar: -80, qMaxMvar: 120 });
  addLoad(net, { id: 'D5', bus: 5, pMw: 125, qMvar: 50 });
  addLoad(net, { id: 'D6', bus: 6, pMw: 90, qMvar: 30 });
  addLoad(net, { id: 'D8', bus: 8, pMw: 100, qMvar: 35 });
  return net;
}
