import { eigenvalues2x2 } from './complex.mjs';
import { assertPositive } from './units.mjs';
export function powerAngleCurve(ePu, vPu, xTotalPu, anglesDeg) {
  assertPositive(xTotalPu, 'xTotalPu');
  const pMax = ePu * vPu / xTotalPu;
  return anglesDeg.map((deg) => ({ angleDeg: deg, pPu: pMax * Math.sin(deg * Math.PI / 180), pMaxPu: pMax }));
}
export function synchronizingCoefficient(ePu, vPu, xTotalPu, angleDeg) {
  const pMax = ePu * vPu / xTotalPu;
  return pMax * Math.cos(angleDeg * Math.PI / 180);
}
export function steadyStateAngleDeg(pPu, ePu, vPu, xTotalPu) {
  const pMax = ePu * vPu / xTotalPu;
  if (Math.abs(pPu) > pMax) throw new RangeError('power above stability limit');
  return Math.asin(pPu / pMax) * 180 / Math.PI;
}
export function equalAreaCriticalAngle(pMechPu, pMaxPre, pMaxFault, pMaxPost) {
  const delta0 = Math.asin(pMechPu / pMaxPre);
  const deltaMax = Math.PI - Math.asin(pMechPu / pMaxPost);
  const numerator = pMechPu * (deltaMax - delta0) + pMaxPost * Math.cos(deltaMax) - pMaxFault * Math.cos(delta0);
  const denominator = pMaxPost - pMaxFault;
  const cosCritical = numerator / denominator;
  const clamped = Math.max(-1, Math.min(1, cosCritical));
  return { delta0Deg: delta0 * 180 / Math.PI, deltaMaxDeg: deltaMax * 180 / Math.PI, criticalAngleDeg: Math.acos(clamped) * 180 / Math.PI };
}
export function criticalClearingTimeApprox(pMechPu, pMaxFault, hSeconds, frequencyHz, delta0Deg, criticalAngleDeg) {
  const accelerating = pMechPu - pMaxFault * Math.sin(delta0Deg * Math.PI / 180);
  if (accelerating <= 0) return Infinity;
  const deltaTravel = (criticalAngleDeg - delta0Deg) * Math.PI / 180;
  const omega0 = 2 * Math.PI * frequencyHz;
  return Math.sqrt(4 * hSeconds * deltaTravel / (omega0 * accelerating));
}
export function swingSimulation(spec) {
  const h = spec.hSeconds;
  const damping = spec.dampingPu ?? 0.02;
  const pMech = spec.pMechPu;
  const pMaxPre = spec.pMaxPrePu;
  const pMaxFault = spec.pMaxFaultPu;
  const pMaxPost = spec.pMaxPostPu;
  const faultStart = spec.faultStartS ?? 0.1;
  const faultClear = spec.faultClearS ?? 0.25;
  const duration = spec.durationS ?? 3;
  const dt = spec.dtS ?? 0.001;
  const frequencyHz = spec.frequencyHz ?? 50;
  const omega0 = 2 * Math.PI * frequencyHz;
  let delta = Math.asin(Math.min(1, pMech / pMaxPre));
  let omegaDeviation = 0;
  const trace = [];
  const derivative = (d, w, t) => {
    const pMax = t < faultStart ? pMaxPre : t < faultClear ? pMaxFault : pMaxPost;
    const pElec = pMax * Math.sin(d);
    const dDelta = w;
    const dOmega = omega0 / (2 * h) * (pMech - pElec - damping * w / omega0);
    return { dDelta, dOmega, pElec };
  };
  let maxAngleDeg = delta * 180 / Math.PI;
  for (let t = 0; t <= duration + 1e-12; t += dt) {
    const current = derivative(delta, omegaDeviation, t);
    if (Math.round(t / dt) % 10 === 0) {
      trace.push({ t: Math.round(t * 1000) / 1000, angleDeg: delta * 180 / Math.PI, speedDeviationPu: omegaDeviation / omega0, pElecPu: current.pElec });
    }
    maxAngleDeg = Math.max(maxAngleDeg, delta * 180 / Math.PI);
    const k1 = derivative(delta, omegaDeviation, t);
    const k2 = derivative(delta + k1.dDelta * dt / 2, omegaDeviation + k1.dOmega * dt / 2, t + dt / 2);
    const k3 = derivative(delta + k2.dDelta * dt / 2, omegaDeviation + k2.dOmega * dt / 2, t + dt / 2);
    const k4 = derivative(delta + k3.dDelta * dt, omegaDeviation + k3.dOmega * dt, t + dt);
    delta += dt / 6 * (k1.dDelta + 2 * k2.dDelta + 2 * k3.dDelta + k4.dDelta);
    omegaDeviation += dt / 6 * (k1.dOmega + 2 * k2.dOmega + 2 * k3.dOmega + k4.dOmega);
    if (delta > Math.PI * 2) break;
  }
  const stable = maxAngleDeg < 180 && Math.abs(delta * 180 / Math.PI) < 180;
  return { trace, maxAngleDeg, finalAngleDeg: delta * 180 / Math.PI, stable };
}
export function smallSignalModes(spec) {
  const h = spec.hSeconds;
  const damping = spec.dampingPu ?? 0.02;
  const syncCoeff = synchronizingCoefficient(spec.ePu, spec.vPu, spec.xTotalPu, spec.angleDeg);
  const omega0 = 2 * Math.PI * (spec.frequencyHz ?? 50);
  const aMatrix = [[0, 1], [-omega0 * syncCoeff / (2 * h), -damping / (2 * h)]];
  const values = eigenvalues2x2(aMatrix);
  return values.map((value) => {
    const frequencyHz = Math.abs(value.im) / (2 * Math.PI);
    const dampingRatio = Math.hypot(value.re, value.im) > 0 ? -value.re / Math.hypot(value.re, value.im) : 0;
    return { eigenvalue: value, frequencyHz, dampingRatio, stable: value.re < 0 };
  });
}
export function inertiaConstantFromKineticEnergy(kineticEnergyMwSeconds, mvaRating) {
  assertPositive(mvaRating, 'mvaRating');
  return kineticEnergyMwSeconds / mvaRating;
}
export function systemInertia(machines) {
  let totalKinetic = 0;
  let totalMva = 0;
  for (const machine of machines) {
    totalKinetic += machine.hSeconds * machine.mva;
    totalMva += machine.mva;
  }
  return { totalKineticMwSeconds: totalKinetic, totalMva, equivalentHSeconds: totalMva > 0 ? totalKinetic / totalMva : 0 };
}
export function rocofHzPerSecond(powerImbalanceMw, totalKineticMwSeconds, frequencyHz = 50) {
  assertPositive(totalKineticMwSeconds, 'totalKineticMwSeconds');
  return frequencyHz * powerImbalanceMw / (2 * totalKineticMwSeconds);
}
export function frequencyNadirApprox(spec) {
  const rocof = rocofHzPerSecond(-spec.lossMw, spec.totalKineticMwSeconds, spec.frequencyHz ?? 50);
  const responseTime = spec.responseTimeS ?? 5;
  const droopResponse = spec.droopPercent ?? 5;
  const steadyDeviation = -(spec.frequencyHz ?? 50) * droopResponse / 100 * spec.lossMw / spec.systemMw;
  const nadirDeviation = rocof * responseTime * 0.5 + steadyDeviation * 0.5;
  return { rocofHzPerSecond: rocof, nadirHz: (spec.frequencyHz ?? 50) + nadirDeviation, steadyHz: (spec.frequencyHz ?? 50) + steadyDeviation };
}
export function governorDroopResponse(deltaFrequencyHz, systemMw, droopPercent = 5, frequencyHz = 50) {
  return -systemMw * (deltaFrequencyHz / frequencyHz) / (droopPercent / 100);
}
export function loadFrequencyDamping(deltaFrequencyHz, loadMw, dampingPercentPerHz = 1.5) {
  return loadMw * dampingPercentPerHz / 100 * deltaFrequencyHz;
}
export function voltageCollapseTwoBus(vSlackPu, xPu, powerFactor = 0.95) {
  assertPositive(xPu, 'xPu');
  const tanPhi = Math.tan(Math.acos(powerFactor));
  const points = [];
  for (let pPu = 0; pPu <= 3; pPu += 0.1) {
    const qPu = pPu * tanPhi;
    const a = xPu * qPu;
    const b = xPu * pPu;
    const discriminant = Math.pow(vSlackPu * vSlackPu - 2 * a, 2) - 4 * (a * a + b * b);
    if (discriminant < 0) {
      points.push({ pPu, feasible: false, vPu: null });
      break;
    }
    const v2 = ((vSlackPu * vSlackPu - 2 * a) + Math.sqrt(discriminant)) / 2;
    points.push({ pPu: Math.round(pPu * 100) / 100, feasible: true, vPu: Math.sqrt(v2) });
  }
  const feasible = points.filter((p) => p.feasible);
  return { points, nosePPu: feasible.length ? feasible[feasible.length - 1].pPu : 0 };
}
export function transientStabilityMargin(maxAngleDeg) {
  return { marginDeg: 180 - maxAngleDeg, stable: maxAngleDeg < 180, marginPercent: 100 * (180 - maxAngleDeg) / 180 };
}
export function pssDampingContribution(gain, phaseLeadDeg) {
  const effective = gain * Math.cos(phaseLeadDeg * Math.PI / 180);
  return { effectiveDamping: effective, synchronizingComponent: gain * Math.sin(phaseLeadDeg * Math.PI / 180) };
}
export function avrGainEffect(ka, exciterTimeConstantS) {
  return { steadyGain: ka / (1 + ka), bandwidthHz: (1 + ka) / (2 * Math.PI * exciterTimeConstantS) };
}
export function motorStallingVoltage(motorRatedPu, xSourcePu) {
  const lockedImpedance = 1 / 6;
  const voltage = lockedImpedance / (lockedImpedance + xSourcePu) * motorRatedPu;
  return { retainedVoltagePu: voltage, stallingRisk: voltage < 0.7 };
}
export function faultInducedDelayedVoltageRecovery(clearingSeconds, motorSharePercent) {
  const recoveryTime = 0.5 + motorSharePercent / 50 + clearingSeconds * 2;
  return { recoveryTimeS: recoveryTime, acceptable: recoveryTime < 3 };
}
