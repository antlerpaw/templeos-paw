import { cx, cAdd, cSub, cMul, cDiv, cConj, cAbs, cPolar, zerosCx, invertMatrixCx } from './complex.mjs';
import { buildYbus, busIndex, getBus } from './network.mjs';
import { sequenceToPhase, baseCurrentAmp, SQRT3 } from './units.mjs';
import { zeroSequenceImpedancePu } from './transformers.mjs';
export function buildShortCircuitYbus(net, options = {}) {
  const ybus = buildYbus(net, { includeShunts: false });
  const reactanceKey = options.reactance ?? 'xdSubPu';
  for (const gen of net.generators) {
    if (!gen.inService) continue;
    const i = busIndex(net, gen.bus);
    const xOwn = gen[reactanceKey] ?? gen.xdSubPu;
    const xOnBase = xOwn * net.mvaBase / gen.mva;
    const rOnBase = xOnBase / (options.generatorXr ?? 15);
    const yGen = cDiv(cx(1, 0), cx(rOnBase, xOnBase));
    ybus[i][i] = cAdd(ybus[i][i], yGen);
  }
  if (options.sourceFaultMva) {
    const slack = net.buses.find((b) => b.type === 'slack');
    if (slack) {
      const i = busIndex(net, slack.id);
      const magnitude = net.mvaBase / options.sourceFaultMva;
      const xr = options.sourceXr ?? 10;
      const r = magnitude / Math.sqrt(1 + xr * xr);
      const ySource = cDiv(cx(1, 0), cx(r, r * xr));
      ybus[i][i] = cAdd(ybus[i][i], ySource);
    }
  }
  for (const shunt of net.shunts) {
    if (!shunt.inService) continue;
    if (options.includeCapacitors && shunt.kind === 'capacitor') {
      const i = busIndex(net, shunt.bus);
      ybus[i][i] = cAdd(ybus[i][i], cx(shunt.gPu, shunt.bPu));
    }
  }
  return ybus;
}
export function buildZbus(net, options = {}) {
  const ybus = buildShortCircuitYbus(net, options);
  return invertMatrixCx(ybus);
}
export function theveninImpedance(net, busId, options = {}) {
  const zbus = options.zbus ?? buildZbus(net, options);
  const i = busIndex(net, busId);
  return zbus[i][i];
}
export function kappaFactor(rOhmOrPu, xOhmOrPu) {
  if (Math.abs(xOhmOrPu) < 1e-12) return 1.02;
  const ratio = Math.abs(rOhmOrPu / xOhmOrPu);
  return 1.02 + 0.98 * Math.exp(-3 * ratio);
}
export function peakCurrentKa(ikKa, r, x) {
  return kappaFactor(r, x) * Math.SQRT2 * ikKa;
}
export function thermalFactorM(kappa, frequencyHz, clearingSeconds) {
  const omegaT = 2 * Math.PI * frequencyHz * clearingSeconds;
  const lnKappa = Math.log(Math.max(kappa - 1, 1e-6));
  if (Math.abs(lnKappa) < 1e-9) return 0;
  const term = Math.exp(2 * omegaT * lnKappa / Math.PI) - 1;
  return term / (2 * omegaT * lnKappa / Math.PI);
}
export function thermalEquivalentCurrentKa(ikKa, r, x, clearingSeconds, frequencyHz = 50) {
  const kappa = kappaFactor(r, x);
  const m = Math.max(0, thermalFactorM(kappa, frequencyHz, clearingSeconds));
  const n = 1;
  return ikKa * Math.sqrt(m + n);
}
export function dcComponentPercent(r, x, timeSeconds, frequencyHz = 50) {
  if (Math.abs(r) < 1e-12) return 100;
  const tau = x / (2 * Math.PI * frequencyHz * r);
  return 100 * Math.exp(-timeSeconds / tau);
}
export function sequenceImpedancesAtBus(net, busId, options = {}) {
  const z1 = theveninImpedance(net, busId, options);
  const z2Factor = options.z2Factor ?? 1;
  const z2 = cx(z1.re * z2Factor, z1.im * z2Factor);
  let z0;
  if (options.z0) {
    z0 = options.z0;
  } else if (options.z0Factor !== undefined) {
    z0 = cx(z1.re * options.z0Factor, z1.im * options.z0Factor);
  } else {
    z0 = estimateZeroSequence(net, busId, z1);
  }
  if (options.neutralImpedancePu) {
    z0 = cAdd(z0, cMul(cx(3, 0), options.neutralImpedancePu));
  }
  return { z0, z1, z2 };
}
export function estimateZeroSequence(net, busId, z1) {
  const bus = getBus(net, busId);
  const connectedTransformers = net.transformers.filter((t) => t.from === busId || t.to === busId);
  for (const trafo of connectedTransformers) {
    const spec = { mva: trafo.mva, ukPercent: trafo.ukPercent ?? 10, pkKw: trafo.pkKw ?? 0, vectorGroup: trafo.vectorGroup };
    const result = zeroSequenceImpedancePu(spec);
    if (result.path === 'blocked') continue;
    const scale = net.mvaBase / trafo.mva;
    return cx(result.z0.re * scale, result.z0.im * scale);
  }
  const factor = bus.kv >= 110 ? 2.5 : bus.kv >= 15 ? 3 : 1;
  return cx(z1.re * factor, z1.im * factor);
}
function faultResultBase(net, busId, type, vPrefPu, sequenceCurrents, zSeq, zFault) {
  const bus = getBus(net, busId);
  const phase = sequenceToPhase(sequenceCurrents.zero, sequenceCurrents.positive, sequenceCurrents.negative);
  const iBaseAmp = baseCurrentAmp(bus.kv, net.mvaBase);
  const currentsKa = {
    ia: cAbs(phase.va) * iBaseAmp / 1000,
    ib: cAbs(phase.vb) * iBaseAmp / 1000,
    ic: cAbs(phase.vc) * iBaseAmp / 1000,
  };
  const maxPhaseKa = Math.max(currentsKa.ia, currentsKa.ib, currentsKa.ic);
  const v1 = cSub(cx(vPrefPu, 0), cMul(sequenceCurrents.positive, zSeq.z1));
  const v2 = cMul(cx(-1, 0), cMul(sequenceCurrents.negative, zSeq.z2));
  const v0 = cMul(cx(-1, 0), cMul(sequenceCurrents.zero, zSeq.z0));
  const voltages = sequenceToPhase(v0, v1, v2);
  const zth = zSeq.z1;
  const kappa = kappaFactor(zth.re, zth.im);
  return {
    type,
    bus: busId,
    kv: bus.kv,
    vPrefPu,
    z0: zSeq.z0,
    z1: zSeq.z1,
    z2: zSeq.z2,
    zFault,
    sequenceCurrentsPu: sequenceCurrents,
    phaseCurrentsPu: { ia: phase.va, ib: phase.vb, ic: phase.vc },
    phaseCurrentsKa: currentsKa,
    ikKa: maxPhaseKa,
    faultMva: SQRT3 * bus.kv * maxPhaseKa,
    kappa,
    ipKa: kappa * Math.SQRT2 * maxPhaseKa,
    residualCurrentKa: 3 * cAbs(sequenceCurrents.zero) * iBaseAmp / 1000,
    sequenceVoltagesPu: { zero: v0, positive: v1, negative: v2 },
    phaseVoltagesPu: { va: voltages.va, vb: voltages.vb, vc: voltages.vc },
    phaseVoltageMagnitudesPu: { va: cAbs(voltages.va), vb: cAbs(voltages.vb), vc: cAbs(voltages.vc) },
  };
}
export function faultThreePhase(net, busId, options = {}) {
  const zSeq = sequenceImpedancesAtBus(net, busId, options);
  const zFault = options.zFaultPu ?? cx(0, 0);
  const cFactor = options.cFactor ?? 1.1;
  const vPref = (options.vPrefPu ?? getBus(net, busId).vPu) * (options.applyCFactor ? cFactor : 1);
  const i1 = cDiv(cx(vPref, 0), cAdd(zSeq.z1, zFault));
  return faultResultBase(net, busId, 'three-phase', vPref, { zero: cx(0, 0), positive: i1, negative: cx(0, 0) }, zSeq, zFault);
}
export function faultLineToLine(net, busId, options = {}) {
  const zSeq = sequenceImpedancesAtBus(net, busId, options);
  const zFault = options.zFaultPu ?? cx(0, 0);
  const vPref = options.vPrefPu ?? getBus(net, busId).vPu;
  const denominator = cAdd(cAdd(zSeq.z1, zSeq.z2), zFault);
  const i1 = cDiv(cx(vPref, 0), denominator);
  const i2 = cMul(cx(-1, 0), i1);
  return faultResultBase(net, busId, 'line-to-line', vPref, { zero: cx(0, 0), positive: i1, negative: i2 }, zSeq, zFault);
}
export function faultLineToGround(net, busId, options = {}) {
  const zSeq = sequenceImpedancesAtBus(net, busId, options);
  const zFault = options.zFaultPu ?? cx(0, 0);
  const vPref = options.vPrefPu ?? getBus(net, busId).vPu;
  const denominator = cAdd(cAdd(cAdd(zSeq.z1, zSeq.z2), zSeq.z0), cMul(cx(3, 0), zFault));
  const iSeq = cDiv(cx(vPref, 0), denominator);
  return faultResultBase(net, busId, 'line-to-ground', vPref, { zero: iSeq, positive: iSeq, negative: iSeq }, zSeq, zFault);
}
export function faultDoubleLineToGround(net, busId, options = {}) {
  const zSeq = sequenceImpedancesAtBus(net, busId, options);
  const zFault = options.zFaultPu ?? cx(0, 0);
  const vPref = options.vPrefPu ?? getBus(net, busId).vPu;
  const z0Branch = cAdd(zSeq.z0, cMul(cx(3, 0), zFault));
  const parallel = cDiv(cMul(zSeq.z2, z0Branch), cAdd(zSeq.z2, z0Branch));
  const i1 = cDiv(cx(vPref, 0), cAdd(zSeq.z1, parallel));
  const i2 = cMul(cx(-1, 0), cMul(i1, cDiv(z0Branch, cAdd(zSeq.z2, z0Branch))));
  const i0 = cMul(cx(-1, 0), cMul(i1, cDiv(zSeq.z2, cAdd(zSeq.z2, z0Branch))));
  return faultResultBase(net, busId, 'double-line-to-ground', vPref, { zero: i0, positive: i1, negative: i2 }, zSeq, zFault);
}
export function faultAtBus(net, busId, type = 'three-phase', options = {}) {
  if (type === 'three-phase' || type === '3ph') return faultThreePhase(net, busId, options);
  if (type === 'line-to-line' || type === 'LL') return faultLineToLine(net, busId, options);
  if (type === 'line-to-ground' || type === 'LG' || type === 'SLG') return faultLineToGround(net, busId, options);
  if (type === 'double-line-to-ground' || type === 'LLG') return faultDoubleLineToGround(net, busId, options);
  throw new RangeError(`unknown fault type ${type}`);
}
export function allFaultTypes(net, busId, options = {}) {
  return {
    threePhase: faultThreePhase(net, busId, options),
    lineToLine: faultLineToLine(net, busId, options),
    lineToGround: faultLineToGround(net, busId, options),
    doubleLineToGround: faultDoubleLineToGround(net, busId, options),
  };
}
export function faultLevelsAllBuses(net, options = {}) {
  const zbus = buildZbus(net, options);
  return net.buses.map((bus) => {
    const result = faultThreePhase(net, bus.id, { ...options, zbus });
    return { bus: bus.id, kv: bus.kv, ikKa: result.ikKa, ipKa: result.ipKa, faultMva: result.faultMva, zth: result.z1 };
  });
}
export function branchFaultContributions(net, faultBusId, options = {}) {
  const zbus = buildZbus(net, options);
  const faultIdx = busIndex(net, faultBusId);
  const vPref = options.vPrefPu ?? getBus(net, faultBusId).vPu;
  const zFault = options.zFaultPu ?? cx(0, 0);
  const iFault = cDiv(cx(vPref, 0), cAdd(zbus[faultIdx][faultIdx], zFault));
  const voltagesDuring = net.buses.map((bus, i) => {
    const pref = cPolar(bus.vPu, bus.angleDeg * Math.PI / 180);
    return cSub(pref, cMul(zbus[i][faultIdx], iFault));
  });
  const contributions = [];
  for (const branch of net.branches) {
    if (!branch.inService) continue;
    const f = busIndex(net, branch.from);
    const t = busIndex(net, branch.to);
    const z = cx(branch.rPu, branch.xPu);
    const currentPu = cDiv(cSub(voltagesDuring[f], voltagesDuring[t]), z);
    const fromBus = getBus(net, branch.from);
    contributions.push({
      branch: branch.id,
      from: branch.from,
      to: branch.to,
      currentPu: cAbs(currentPu),
      currentKaFrom: cAbs(currentPu) * baseCurrentAmp(fromBus.kv, net.mvaBase) / 1000,
      direction: cAbs(currentPu) > 1e-9 ? 'from-to' : 'none',
    });
  }
  return { faultCurrentPu: iFault, voltagesDuring, contributions };
}
export function voltagesDuringFault(net, faultBusId, options = {}) {
  const data = branchFaultContributions(net, faultBusId, options);
  return net.buses.map((bus, i) => ({
    bus: bus.id,
    vPu: cAbs(data.voltagesDuring[i]),
    angleDeg: Math.atan2(data.voltagesDuring[i].im, data.voltagesDuring[i].re) * 180 / Math.PI,
  }));
}
export function breakerDutyCheck(faultResult, breaker, clearingSeconds = 0.1) {
  const ith = thermalEquivalentCurrentKa(faultResult.ikKa, faultResult.z1.re, faultResult.z1.im, clearingSeconds);
  return {
    breaker: breaker.name,
    ikKa: faultResult.ikKa,
    ipKa: faultResult.ipKa,
    ithKa: ith,
    breakingKa: breaker.breakingKa,
    adequate: breaker.breakingKa >= faultResult.ikKa,
    marginPercent: 100 * (breaker.breakingKa - faultResult.ikKa) / faultResult.ikKa,
    dcPercentAtClearing: dcComponentPercent(faultResult.z1.re, faultResult.z1.im, clearingSeconds),
  };
}
export function motorContributionKa(motorMva, kv, lockedRotorPu = 6) {
  const ratedKa = motorMva / (SQRT3 * kv);
  return ratedKa * lockedRotorPu;
}
export function arcFlashIncidentEnergy(spec) {
  const ikKa = spec.ikKa;
  const clearingSeconds = spec.clearingSeconds;
  const distanceMm = spec.distanceMm ?? 455;
  const kv = spec.kv ?? 0.4;
  const gapMm = spec.gapMm ?? 32;
  const enclosureFactor = spec.enclosed ? 1.5 : 1;
  const arcingCurrentKa = ikKa * (kv <= 1 ? 0.55 : 0.85);
  const energy = 4.184 * enclosureFactor * 0.01 * arcingCurrentKa * clearingSeconds * Math.pow(610 / distanceMm, 1.6) * (1 + gapMm / 200);
  const calPerCm2 = energy;
  let category = 0;
  if (calPerCm2 > 40) category = 4;
  else if (calPerCm2 > 25) category = 3;
  else if (calPerCm2 > 8) category = 2;
  else if (calPerCm2 > 4) category = 1;
  return { arcingCurrentKa, incidentEnergyCalCm2: calPerCm2, ppeCategory: category, boundaryM: distanceMm / 1000 * Math.sqrt(calPerCm2 / 1.2) };
}
export function touchVoltageEstimate(faultCurrentAmp, earthResistanceOhm, splitFactor = 0.6) {
  const gpr = faultCurrentAmp * earthResistanceOhm * splitFactor;
  return { groundPotentialRiseV: gpr, touchVoltageV: gpr * 0.7, stepVoltageV: gpr * 0.25 };
}
export function permissibleTouchVoltageV(clearingSeconds, bodyWeightKg = 50) {
  const k = bodyWeightKg >= 70 ? 0.157 : 0.116;
  return 1000 * k / Math.sqrt(clearingSeconds);
}
export function earthingGridResistanceOhm(areaM2, resistivityOhmM, conductorLengthM) {
  const radius = Math.sqrt(areaM2 / Math.PI);
  const term1 = 1 / conductorLengthM;
  const term2 = 1 / (Math.sqrt(20 * areaM2)) * (1 + 1 / (1 + 0.1 * Math.sqrt(areaM2)));
  void radius;
  return resistivityOhmM * (term1 + term2);
}
export function symmetricalFaultWithResistance(net, busId, resistanceOhm) {
  const bus = getBus(net, busId);
  const zBase = bus.kv * bus.kv / net.mvaBase;
  return faultThreePhase(net, busId, { zFaultPu: cx(resistanceOhm / zBase, 0) });
}
export function faultImpedanceFromOhm(net, busId, rOhm, xOhm) {
  const bus = getBus(net, busId);
  const zBase = bus.kv * bus.kv / net.mvaBase;
  return cx(rOhm / zBase, xOhm / zBase);
}
export function minFaultCurrent(net, busId, type = 'line-to-ground') {
  const maxCase = faultAtBus(net, busId, type, { vPrefPu: 1.1 });
  const minCase = faultAtBus(net, busId, type, { vPrefPu: 0.95, zFaultPu: cx(0.05, 0) });
  return { maxKa: maxCase.ikKa, minKa: minCase.ikKa, ratio: minCase.ikKa / maxCase.ikKa };
}
export function generatorDecrementCurrents(gen, netMvaBase, kv, timesSeconds) {
  const ratedKa = gen.mva / (SQRT3 * kv);
  const xSub = gen.xdSubPu * netMvaBase / gen.mva;
  const xPrime = gen.xdPrimePu * netMvaBase / gen.mva;
  const xSync = gen.xdPu * netMvaBase / gen.mva;
  const baseKa = netMvaBase / (SQRT3 * kv);
  return timesSeconds.map((t) => {
    const iSub = baseKa / xSub;
    const iPrime = baseKa / xPrime;
    const iSync = baseKa / xSync;
    const current = iSync + (iPrime - iSync) * Math.exp(-t / 0.8) + (iSub - iPrime) * Math.exp(-t / 0.04);
    return { t, currentKa: current, ratedKa };
  });
}
