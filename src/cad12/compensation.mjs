import { assertPositive, assertFinite, reactiveFromPf, powerFactor } from './units.mjs';
import { CAPACITOR_STEPS_KVAR } from './catalog.mjs';
import { parallelResonanceOrder, resonanceRisk } from './harmonics.mjs';
export function capacitorKvarForPf(pMw, pfInitial, pfTarget, leadingInitial = false) {
  assertPositive(pMw, 'pMw');
  const qInitial = reactiveFromPf(pMw, pfInitial, leadingInitial);
  const qTarget = reactiveFromPf(pMw, pfTarget, false);
  const kvar = (qInitial - qTarget) * 1000;
  return { kvar: Math.max(0, kvar), qInitialMvar: qInitial, qTargetMvar: qTarget, overcompensated: kvar < 0 };
}
export function pfAfterCompensation(pMw, qMvar, capacitorMvar) {
  const qNet = qMvar - capacitorMvar;
  return { pf: powerFactor(pMw, qNet), qNetMvar: qNet, leading: qNet < 0, sMva: Math.hypot(pMw, qNet) };
}
export function selectCapacitorSteps(requiredKvar, availableSteps = CAPACITOR_STEPS_KVAR, maxSteps = 8) {
  assertPositive(requiredKvar, 'requiredKvar');
  const steps = availableSteps.slice().sort((a, b) => b - a);
  let remaining = requiredKvar;
  const chosen = [];
  while (remaining > 0 && chosen.length < maxSteps) {
    const step = steps.find((s) => s <= remaining) ?? steps[steps.length - 1];
    chosen.push(step);
    remaining -= step;
    if (remaining <= 0) break;
  }
  const total = chosen.reduce((s, v) => s + v, 0);
  return { stepsKvar: chosen, totalKvar: total, errorKvar: total - requiredKvar, errorPercent: 100 * (total - requiredKvar) / requiredKvar };
}
export function optimalCapacitorBank(pMw, qMvar, options = {}) {
  const targetPf = options.targetPf ?? 0.95;
  const stepKvar = options.stepKvar ?? 25;
  const maxKvar = options.maxKvar ?? 2000;
  const candidates = [];
  for (let kvar = 0; kvar <= maxKvar; kvar += stepKvar) {
    const after = pfAfterCompensation(pMw, qMvar, kvar / 1000);
    const pfPenalty = Math.abs(after.pf - targetPf) * 10000 + (after.leading ? 500 : 0);
    const cost = kvar * (options.costPerKvar ?? 30);
    candidates.push({ kvar, pf: after.pf, leading: after.leading, score: pfPenalty + cost / 1000 });
  }
  candidates.sort((a, b) => a.score - b.score);
  return { best: candidates[0], candidates: candidates.slice(0, 5) };
}
export function voltageRiseFromCapacitor(capacitorMvar, shortCircuitMva) {
  assertPositive(shortCircuitMva, 'shortCircuitMva');
  return capacitorMvar / shortCircuitMva;
}
export function voltageRisePercent(capacitorMvar, shortCircuitMva) {
  return 100 * voltageRiseFromCapacitor(capacitorMvar, shortCircuitMva);
}
export function lossReductionMw(pMw, qBeforeMvar, qAfterMvar, rOhm, kvLineLine) {
  const before = (pMw * pMw + qBeforeMvar * qBeforeMvar) * rOhm / (kvLineLine * kvLineLine);
  const after = (pMw * pMw + qAfterMvar * qAfterMvar) * rOhm / (kvLineLine * kvLineLine);
  return { beforeMw: before, afterMw: after, reductionMw: before - after, reductionPercent: before > 0 ? 100 * (before - after) / before : 0 };
}
export function compensationEconomics(spec) {
  const loss = lossReductionMw(spec.pMw, spec.qMvar, spec.qMvar - spec.capacitorMvar, spec.rOhm, spec.kv);
  const annualEnergySavingMwh = loss.reductionMw * (spec.hoursPerYear ?? 6000) * (spec.lossLoadFactor ?? 0.6);
  const annualSaving = annualEnergySavingMwh * (spec.energyPricePerMwh ?? 400) + (spec.demandSavingPerYear ?? 0);
  const investment = spec.capacitorMvar * 1000 * (spec.costPerKvar ?? 120);
  const paybackYears = annualSaving > 0 ? investment / annualSaving : Infinity;
  return { loss, annualEnergySavingMwh, annualSaving, investment, paybackYears };
}
export function shuntReactorForLine(kvLineLine, bMicroSKm, lengthKm, compensationDegree = 0.7) {
  const chargingMvar = kvLineLine * kvLineLine * bMicroSKm * 1e-6 * lengthKm;
  return { chargingMvar, reactorMvar: chargingMvar * compensationDegree, residualMvar: chargingMvar * (1 - compensationDegree) };
}
export function seriesCapacitorOhm(xLineOhm, degreePercent) {
  assertPositive(xLineOhm, 'xLineOhm');
  if (degreePercent < 0 || degreePercent >= 100) throw new RangeError('degree in [0,100)');
  return xLineOhm * degreePercent / 100;
}
export function svcReactivePower(vPu, susceptancePu, mvaBase) {
  assertFinite(vPu, 'vPu');
  return susceptancePu * vPu * vPu * mvaBase;
}
export function svcSusceptanceForVoltage(vTargetPu, vTheveninPu, xTheveninPu) {
  assertPositive(xTheveninPu, 'xTheveninPu');
  const qNeededPu = (vTargetPu - vTheveninPu) / xTheveninPu;
  const bPu = qNeededPu / (vTargetPu * vTargetPu);
  return { qMvarPer100MvaBase: qNeededPu * 100, susceptancePu: bPu };
}
export function statcomReactivePower(vPu, currentLimitPu, mvaBase, qSetpointMvar = null) {
  const qMax = vPu * currentLimitPu * mvaBase;
  const q = qSetpointMvar === null ? qMax : Math.max(-qMax, Math.min(qMax, qSetpointMvar));
  return { qMvar: q, qMaxMvar: qMax, qMinMvar: -qMax, currentPu: mvaBase > 0 ? Math.abs(q) / (vPu * mvaBase) : 0 };
}
export function synchronousCondenserRange(mva, pfMin = 0.9) {
  const qMax = mva * Math.sqrt(1 - 0.01);
  return { qMaxMvar: qMax, qMinMvar: -mva * 0.6, pfMin };
}
export function capacitorSwitchingInrush(capacitorMvar, shortCircuitMva, kvLineLine) {
  const ratedCurrentAmp = capacitorMvar * 1000 / (Math.sqrt(3) * kvLineLine);
  const inrushMultiple = Math.sqrt(shortCircuitMva / capacitorMvar);
  const frequencyHz = 50 * inrushMultiple;
  return { ratedCurrentAmp, inrushPeakAmp: ratedCurrentAmp * Math.SQRT2 * inrushMultiple, inrushMultiple, frequencyHz };
}
export function backToBackSwitchingInrush(capacitorMvar, bankMvar, inductanceMicroH, kvLineLine) {
  const vPhasePeak = kvLineLine / Math.sqrt(3) * Math.SQRT2 * 1000;
  const capacitanceF = capacitorMvar * 1e6 / (2 * Math.PI * 50 * kvLineLine * kvLineLine * 1e6);
  const peak = vPhasePeak * Math.sqrt(capacitanceF / (inductanceMicroH * 1e-6));
  return { inrushPeakAmp: peak, bankMvar, frequencyHz: 1 / (2 * Math.PI * Math.sqrt(inductanceMicroH * 1e-6 * capacitanceF)) };
}
export function capacitorVoltageRating(kvLineLine, detuningPercent = 0, harmonicVoltagePercent = 0) {
  const fundamentalFactor = 1 / (1 - detuningPercent / 100);
  const harmonicFactor = 1 + harmonicVoltagePercent / 100;
  return { requiredKv: kvLineLine * fundamentalFactor * harmonicFactor, fundamentalFactor, harmonicFactor };
}
export function capacitorCurrentRating(capacitorMvar, kvLineLine, harmonicCurrentPercent = 0) {
  const fundamentalAmp = capacitorMvar * 1000 / (Math.sqrt(3) * kvLineLine);
  const totalAmp = fundamentalAmp * Math.sqrt(1 + Math.pow(harmonicCurrentPercent / 100, 2));
  return { fundamentalAmp, totalAmp, requiredRatingAmp: totalAmp * 1.3 };
}
export function resonanceCheckForBank(shortCircuitMva, capacitorMvar) {
  const risk = resonanceRisk(shortCircuitMva, capacitorMvar);
  return { ...risk, resonanceOrder: parallelResonanceOrder(shortCircuitMva, capacitorMvar), recommendation: risk.risky ? 'use detuned bank' : 'plain bank acceptable' };
}
export function stagedBankResonance(shortCircuitMva, stepMvar, stages) {
  const results = [];
  for (let stage = 1; stage <= stages; stage++) {
    const total = stepMvar * stage;
    results.push({ stage, totalMvar: total, ...resonanceCheckForBank(shortCircuitMva, total) });
  }
  return results;
}
export function dynamicCompensationSizing(loadStepsMvar, responseTimeMs = 20) {
  const maxStep = Math.max(...loadStepsMvar.map((v) => Math.abs(v)));
  const flickerReduction = responseTimeMs <= 20 ? 0.8 : responseTimeMs <= 100 ? 0.5 : 0.2;
  return { requiredMvar: maxStep, responseTimeMs, flickerReductionPercent: 100 * flickerReduction };
}
export function powerFactorPenalty(pMw, pf, targetPf, energyMwh, pricePerMwh) {
  if (pf >= targetPf) return { penalty: 0, excessKvarh: 0 };
  const qActual = reactiveFromPf(pMw, pf);
  const qAllowed = reactiveFromPf(pMw, targetPf);
  const excessKvarh = (qActual - qAllowed) * 1000 * (energyMwh / Math.max(pMw, 0.001));
  return { penalty: excessKvarh / 1000 * pricePerMwh * 0.1, excessKvarh };
}
export function reactivePowerPriceOptimization(qNeededMvar, sources) {
  const sorted = sources.slice().sort((a, b) => a.costPerMvar - b.costPerMvar);
  let remaining = qNeededMvar;
  const dispatch = [];
  let totalCost = 0;
  for (const source of sorted) {
    if (remaining <= 0) break;
    const take = Math.min(source.maxMvar, remaining);
    dispatch.push({ name: source.name, qMvar: take, cost: take * source.costPerMvar });
    totalCost += take * source.costPerMvar;
    remaining -= take;
  }
  return { dispatch, totalCost, unmetMvar: Math.max(0, remaining) };
}
export function voltageControlDeadband(vPu, targetPu, deadbandPu) {
  const error = vPu - targetPu;
  if (Math.abs(error) <= deadbandPu) return { action: 'none', error };
  return { action: error > 0 ? 'absorb-reactive' : 'inject-reactive', error, qChangePu: -error * 10 };
}
export function capacitorBankController(qMvar, stepKvar, targetQMinMvar, targetQMaxMvar, stagesOn, maxStages) {
  if (qMvar > targetQMaxMvar && stagesOn < maxStages) return { action: 'switch-on', stagesOn: stagesOn + 1, stepKvar };
  if (qMvar < targetQMinMvar && stagesOn > 0) return { action: 'switch-off', stagesOn: stagesOn - 1, stepKvar };
  return { action: 'hold', stagesOn, stepKvar };
}
export function groundingCoilTuning(capacitiveCurrentAmp, kvLineLine, frequencyHz = 50) {
  assertPositive(capacitiveCurrentAmp, 'capacitiveCurrentAmp');
  const vPhaseKv = kvLineLine / Math.sqrt(3);
  const reactanceOhm = vPhaseKv * 1000 / capacitiveCurrentAmp;
  const inductanceH = reactanceOhm / (2 * Math.PI * frequencyHz);
  return { reactanceOhm, inductanceH, ratingKva: vPhaseKv * capacitiveCurrentAmp };
}
export function petersenCoilDetuning(coilCurrentAmp, capacitiveCurrentAmp) {
  const detuning = (capacitiveCurrentAmp - coilCurrentAmp) / capacitiveCurrentAmp;
  return { detuningPercent: 100 * detuning, residualAmp: Math.abs(capacitiveCurrentAmp - coilCurrentAmp), tuned: Math.abs(detuning) < 0.05 };
}
export function capacitiveEarthFaultCurrent(kvLineLine, totalCapacitanceMicroF, frequencyHz = 50) {
  const omega = 2 * Math.PI * frequencyHz;
  const vPhase = kvLineLine / Math.sqrt(3) * 1000;
  return 3 * omega * totalCapacitanceMicroF * 1e-6 * vPhase;
}
