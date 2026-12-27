import { cx, cAdd, cMul, cDiv, cConj, cAbs, cArg, cPolar, degToRad, radToDeg } from './complex.mjs';
export const SQRT3 = Math.sqrt(3);
export function assertFinite(value, name) {
  if (!Number.isFinite(value)) throw new TypeError(`${name} must be finite`);
  return value;
}
export function assertPositive(value, name) {
  assertFinite(value, name);
  if (value <= 0) throw new RangeError(`${name} must be positive`);
  return value;
}
export function assertNonNegative(value, name) {
  assertFinite(value, name);
  if (value < 0) throw new RangeError(`${name} must be non-negative`);
  return value;
}
export function baseImpedanceOhm(kvLineLine, mvaBase) {
  assertPositive(kvLineLine, 'kvLineLine');
  assertPositive(mvaBase, 'mvaBase');
  return kvLineLine * kvLineLine / mvaBase;
}
export function baseCurrentAmp(kvLineLine, mvaBase) {
  assertPositive(kvLineLine, 'kvLineLine');
  assertPositive(mvaBase, 'mvaBase');
  return mvaBase * 1000 / (SQRT3 * kvLineLine);
}
export function baseAdmittanceSiemens(kvLineLine, mvaBase) {
  return 1 / baseImpedanceOhm(kvLineLine, mvaBase);
}
export function ohmToPu(impedanceOhm, kvLineLine, mvaBase) {
  const zBase = baseImpedanceOhm(kvLineLine, mvaBase);
  return cx(impedanceOhm.re / zBase, impedanceOhm.im / zBase);
}
export function puToOhm(impedancePu, kvLineLine, mvaBase) {
  const zBase = baseImpedanceOhm(kvLineLine, mvaBase);
  return cx(impedancePu.re * zBase, impedancePu.im * zBase);
}
export function siemensToPu(admittance, kvLineLine, mvaBase) {
  const yBase = baseAdmittanceSiemens(kvLineLine, mvaBase);
  return cx(admittance.re / yBase, admittance.im / yBase);
}
export function puToSiemens(admittancePu, kvLineLine, mvaBase) {
  const yBase = baseAdmittanceSiemens(kvLineLine, mvaBase);
  return cx(admittancePu.re * yBase, admittancePu.im * yBase);
}
export function convertImpedancePu(zPu, mvaOld, kvOld, mvaNew, kvNew) {
  assertPositive(mvaOld, 'mvaOld');
  assertPositive(kvOld, 'kvOld');
  assertPositive(mvaNew, 'mvaNew');
  assertPositive(kvNew, 'kvNew');
  const factor = (mvaNew / mvaOld) * (kvOld / kvNew) * (kvOld / kvNew);
  return cx(zPu.re * factor, zPu.im * factor);
}
export function convertPowerPu(sPu, mvaOld, mvaNew) {
  assertPositive(mvaOld, 'mvaOld');
  assertPositive(mvaNew, 'mvaNew');
  const factor = mvaOld / mvaNew;
  return cx(sPu.re * factor, sPu.im * factor);
}
export function threePhasePowerMva(kvLineLine, currentAmp, powerFactor = 1, leading = false) {
  assertPositive(kvLineLine, 'kvLineLine');
  assertNonNegative(currentAmp, 'currentAmp');
  if (powerFactor < 0 || powerFactor > 1) throw new RangeError('powerFactor in [0,1]');
  const s = SQRT3 * kvLineLine * currentAmp / 1000;
  const p = s * powerFactor;
  const qMagnitude = s * Math.sqrt(Math.max(0, 1 - powerFactor * powerFactor));
  return { sMva: s, pMw: p, qMvar: leading ? -qMagnitude : qMagnitude };
}
export function currentFromPowerAmp(pMw, qMvar, kvLineLine) {
  assertPositive(kvLineLine, 'kvLineLine');
  const s = Math.hypot(pMw, qMvar);
  return s * 1000 / (SQRT3 * kvLineLine);
}
export function powerFactor(pMw, qMvar) {
  const s = Math.hypot(pMw, qMvar);
  if (s < 1e-12) return 1;
  return Math.abs(pMw) / s;
}
export function powerFactorAngleDeg(pMw, qMvar) {
  return radToDeg(Math.atan2(qMvar, pMw));
}
export function reactiveFromPf(pMw, pf, leading = false) {
  assertFinite(pMw, 'pMw');
  if (pf <= 0 || pf > 1) throw new RangeError('pf in (0,1]');
  const q = Math.abs(pMw) * Math.tan(Math.acos(pf));
  return leading ? -q : q;
}
export function apparentPower(pMw, qMvar) {
  return Math.hypot(pMw, qMvar);
}
export function lineToPhaseVoltageKv(kvLineLine) {
  assertPositive(kvLineLine, 'kvLineLine');
  return kvLineLine / SQRT3;
}
export function phaseToLineVoltageKv(kvPhase) {
  assertPositive(kvPhase, 'kvPhase');
  return kvPhase * SQRT3;
}
export function deltaToWyeImpedance(zDelta) {
  return cx(zDelta.re / 3, zDelta.im / 3);
}
export function wyeToDeltaImpedance(zWye) {
  return cx(zWye.re * 3, zWye.im * 3);
}
export const A_OPERATOR = cPolar(1, degToRad(120));
export const A2_OPERATOR = cPolar(1, degToRad(240));
export function phaseToSequence(va, vb, vc) {
  const zero = cDiv(cAdd(cAdd(va, vb), vc), cx(3, 0));
  const positive = cDiv(cAdd(cAdd(va, cMul(A_OPERATOR, vb)), cMul(A2_OPERATOR, vc)), cx(3, 0));
  const negative = cDiv(cAdd(cAdd(va, cMul(A2_OPERATOR, vb)), cMul(A_OPERATOR, vc)), cx(3, 0));
  return { zero, positive, negative };
}
export function sequenceToPhase(zero, positive, negative) {
  const va = cAdd(cAdd(zero, positive), negative);
  const vb = cAdd(cAdd(zero, cMul(A2_OPERATOR, positive)), cMul(A_OPERATOR, negative));
  const vc = cAdd(cAdd(zero, cMul(A_OPERATOR, positive)), cMul(A2_OPERATOR, negative));
  return { va, vb, vc };
}
export function balancedPhaseVoltages(vPhaseMagnitude, angleRad = 0) {
  return {
    va: cPolar(vPhaseMagnitude, angleRad),
    vb: cPolar(vPhaseMagnitude, angleRad - degToRad(120)),
    vc: cPolar(vPhaseMagnitude, angleRad + degToRad(120)),
  };
}
export function unbalanceFactorPercent(va, vb, vc) {
  const seq = phaseToSequence(va, vb, vc);
  const pos = cAbs(seq.positive);
  if (pos < 1e-12) return 0;
  return 100 * cAbs(seq.negative) / pos;
}
export function zeroSequencePercent(va, vb, vc) {
  const seq = phaseToSequence(va, vb, vc);
  const pos = cAbs(seq.positive);
  if (pos < 1e-12) return 0;
  return 100 * cAbs(seq.zero) / pos;
}
export function clarkeTransform(ia, ib, ic) {
  const alpha = (2 / 3) * (ia - 0.5 * ib - 0.5 * ic);
  const beta = (2 / 3) * (SQRT3 / 2) * (ib - ic);
  const zero = (ia + ib + ic) / 3;
  return { alpha, beta, zero };
}
export function inverseClarke(alpha, beta, zero) {
  const ia = alpha + zero;
  const ib = -0.5 * alpha + (SQRT3 / 2) * beta + zero;
  const ic = -0.5 * alpha - (SQRT3 / 2) * beta + zero;
  return { ia, ib, ic };
}
export function parkTransform(ia, ib, ic, thetaRad) {
  const clarke = clarkeTransform(ia, ib, ic);
  const d = clarke.alpha * Math.cos(thetaRad) + clarke.beta * Math.sin(thetaRad);
  const q = -clarke.alpha * Math.sin(thetaRad) + clarke.beta * Math.cos(thetaRad);
  return { d, q, zero: clarke.zero };
}
export function inversePark(d, q, zero, thetaRad) {
  const alpha = d * Math.cos(thetaRad) - q * Math.sin(thetaRad);
  const beta = d * Math.sin(thetaRad) + q * Math.cos(thetaRad);
  return inverseClarke(alpha, beta, zero);
}
export function instantaneousPower3Ph(va, vb, vc, ia, ib, ic) {
  return va * ia + vb * ib + vc * ic;
}
export function complexPowerFromVI(vPhase, iPhase) {
  return cMul(vPhase, cConj(iPhase));
}
export function currentFromComplexPower(s, vPhase) {
  if (cAbs(vPhase) < 1e-12) throw new RangeError('voltage too small');
  return cConj(cDiv(s, vPhase));
}
export function impedanceFromPower(sMva, kvLineLine) {
  const s = cAbs(sMva);
  if (s < 1e-12) throw new RangeError('power too small');
  return kvLineLine * kvLineLine / s;
}
export function shortCircuitMva(kvLineLine, faultCurrentKa) {
  assertPositive(kvLineLine, 'kvLineLine');
  assertNonNegative(faultCurrentKa, 'faultCurrentKa');
  return SQRT3 * kvLineLine * faultCurrentKa;
}
export function faultCurrentKaFromMva(sMva, kvLineLine) {
  assertPositive(kvLineLine, 'kvLineLine');
  assertNonNegative(sMva, 'sMva');
  return sMva / (SQRT3 * kvLineLine);
}
export function sourceImpedancePuFromFaultMva(sFaultMva, mvaBase, xrRatio = 10) {
  assertPositive(sFaultMva, 'sFaultMva');
  assertPositive(mvaBase, 'mvaBase');
  assertPositive(xrRatio, 'xrRatio');
  const magnitude = mvaBase / sFaultMva;
  const r = magnitude / Math.sqrt(1 + xrRatio * xrRatio);
  return cx(r, r * xrRatio);
}
export function percentToPu(percent) {
  assertFinite(percent, 'percent');
  return percent / 100;
}
export function puToPercent(pu) {
  assertFinite(pu, 'pu');
  return pu * 100;
}
export function frequencyToOmega(hz) {
  assertPositive(hz, 'hz');
  return 2 * Math.PI * hz;
}
export function omegaToFrequency(omega) {
  assertPositive(omega, 'omega');
  return omega / (2 * Math.PI);
}
export function inductiveReactanceOhm(inductanceHenry, hz) {
  assertNonNegative(inductanceHenry, 'inductanceHenry');
  return frequencyToOmega(hz) * inductanceHenry;
}
export function capacitiveReactanceOhm(capacitanceFarad, hz) {
  assertPositive(capacitanceFarad, 'capacitanceFarad');
  return 1 / (frequencyToOmega(hz) * capacitanceFarad);
}
export function capacitorKvar(kvLineLine, capacitanceMicroFaradPerPhase, hz = 50) {
  assertPositive(kvLineLine, 'kvLineLine');
  assertPositive(capacitanceMicroFaradPerPhase, 'capacitanceMicroFaradPerPhase');
  const omega = frequencyToOmega(hz);
  const cFarad = capacitanceMicroFaradPerPhase * 1e-6;
  return omega * cFarad * kvLineLine * kvLineLine * 1000;
}
export function capacitanceForKvar(kvLineLine, kvar, hz = 50) {
  assertPositive(kvLineLine, 'kvLineLine');
  assertPositive(kvar, 'kvar');
  const omega = frequencyToOmega(hz);
  return kvar / (omega * kvLineLine * kvLineLine * 1000) * 1e6;
}
export function reactorKvar(kvLineLine, inductanceHenryPerPhase, hz = 50) {
  assertPositive(kvLineLine, 'kvLineLine');
  assertPositive(inductanceHenryPerPhase, 'inductanceHenryPerPhase');
  const x = inductiveReactanceOhm(inductanceHenryPerPhase, hz);
  return kvLineLine * kvLineLine / x * 1000;
}
export function voltageDropApproxPercent(pMw, qMvar, rOhm, xOhm, kvLineLine) {
  assertPositive(kvLineLine, 'kvLineLine');
  const dropKv = (pMw * rOhm + qMvar * xOhm) / kvLineLine;
  return 100 * dropKv / kvLineLine;
}
export function lossesMw(pMw, qMvar, rOhm, kvLineLine) {
  assertPositive(kvLineLine, 'kvLineLine');
  assertNonNegative(rOhm, 'rOhm');
  return (pMw * pMw + qMvar * qMvar) * rOhm / (kvLineLine * kvLineLine);
}
export function energyMwh(pMw, hours) {
  assertFinite(pMw, 'pMw');
  assertNonNegative(hours, 'hours');
  return pMw * hours;
}
export function loadFactor(averageMw, peakMw) {
  assertPositive(peakMw, 'peakMw');
  return averageMw / peakMw;
}
export function lossFactorFromLoadFactor(lf) {
  if (lf < 0 || lf > 1) throw new RangeError('load factor in [0,1]');
  return 0.3 * lf + 0.7 * lf * lf;
}
export function diversityFactor(sumIndividualPeaksMw, coincidentPeakMw) {
  assertPositive(coincidentPeakMw, 'coincidentPeakMw');
  return sumIndividualPeaksMw / coincidentPeakMw;
}
export function demandFactor(maxDemandMw, connectedMw) {
  assertPositive(connectedMw, 'connectedMw');
  return maxDemandMw / connectedMw;
}
export function angleDifferenceDeg(a, b) {
  let diff = radToDeg(cArg(a)) - radToDeg(cArg(b));
  while (diff > 180) diff -= 360;
  while (diff <= -180) diff += 360;
  return diff;
}
export function phasorSum(list) {
  let total = cx(0, 0);
  for (const z of list) total = cAdd(total, z);
  return total;
}
