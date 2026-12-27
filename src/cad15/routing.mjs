import {
  assertNum, assertPositive, assertNonNegative, assertRange, assertArray,
  peakOf, trapz, interp1, clamp,
} from './core.mjs';
export function muskingumCoefficients(kHours, x, dtHours) {
  assertPositive(kHours, 'kHours');
  assertRange(x, 0, 0.5, 'x');
  assertPositive(dtHours, 'dtHours');
  const denom = kHours * (1 - x) + dtHours / 2;
  const c1 = (dtHours / 2 - kHours * x) / denom;
  const c2 = (dtHours / 2 + kHours * x) / denom;
  const c3 = (kHours * (1 - x) - dtHours / 2) / denom;
  return { c1, c2, c3, sum: c1 + c2 + c3 };
}
export function muskingumStability(kHours, x, dtHours) {
  const { c1, c2, c3 } = muskingumCoefficients(kHours, x, dtHours);
  const warnings = [];
  if (c1 < 0) warnings.push('C1 negative: dt too small relative to 2Kx');
  if (c3 < 0) warnings.push('C3 negative: dt too large relative to 2K(1-x)');
  if (dtHours < 2 * kHours * x) warnings.push('dt < 2Kx may cause negative outflow dip');
  if (dtHours > 2 * kHours * (1 - x)) warnings.push('dt > 2K(1-x) may oscillate');
  return { stable: warnings.length === 0, coefficients: { c1, c2, c3 }, warnings };
}
export function muskingumRoute(inflow, kHours, x, dtHours, initialOutflow = null) {
  assertArray(inflow, 'inflow', 2);
  for (const q of inflow) assertNonNegative(q, 'inflow');
  const { c1, c2, c3 } = muskingumCoefficients(kHours, x, dtHours);
  const outflow = new Array(inflow.length);
  outflow[0] = initialOutflow === null ? inflow[0] : assertNonNegative(initialOutflow, 'initialOutflow');
  for (let i = 1; i < inflow.length; i++) {
    outflow[i] = c1 * inflow[i] + c2 * inflow[i - 1] + c3 * outflow[i - 1];
  }
  const times = inflow.map((_, i) => i * dtHours);
  return {
    timesHours: times,
    inflowM3s: [...inflow],
    outflowM3s: outflow,
    coefficients: { c1, c2, c3 },
    inflowPeak: peakOf(inflow).value,
    outflowPeak: peakOf(outflow).value,
    lagHours: times[peakOf(outflow).index] - times[peakOf(inflow).index],
    volumeInM3: trapz(times, inflow) * 3600,
    volumeOutM3: trapz(times, outflow) * 3600,
  };
}
export function muskingumStorageM3(kHours, x, inflow, outflow) {
  assertPositive(kHours, 'kHours');
  assertRange(x, 0, 0.5, 'x');
  assertNonNegative(inflow, 'inflow');
  assertNonNegative(outflow, 'outflow');
  return kHours * 3600 * (x * inflow + (1 - x) * outflow);
}
export function estimateMuskingumKX(timesHours, inflow, outflow) {
  assertArray(timesHours, 'timesHours', 3);
  assertArray(inflow, 'inflow', timesHours.length);
  assertArray(outflow, 'outflow', timesHours.length);
  const storage = [];
  let acc = 0;
  for (let i = 0; i < timesHours.length; i++) {
    if (i > 0) {
      const dt = (timesHours[i] - timesHours[i - 1]) * 3600;
      const netAvg = 0.5 * ((inflow[i] - outflow[i]) + (inflow[i - 1] - outflow[i - 1]));
      acc += netAvg * dt;
    }
    storage.push(acc);
  }
  let best = { x: 0, kHours: 0, error: Infinity };
  for (let xi = 0; xi <= 50; xi++) {
    const x = xi / 100;
    const weighted = inflow.map((q, i) => x * q + (1 - x) * outflow[i]);
    const denom = weighted.reduce((s, v) => s + v * v, 0);
    if (denom === 0) continue;
    const slopeSeconds = weighted.reduce((s, v, i) => s + v * storage[i], 0) / denom;
    let err = 0;
    for (let i = 0; i < storage.length; i++) err += (storage[i] - slopeSeconds * weighted[i]) ** 2;
    if (err < best.error) best = { x, kHours: slopeSeconds / 3600, error: err };
  }
  return { ...best, storageM3: storage };
}
export function muskingumCungeParams(opts) {
  const { dxM, waveCelerityMs, referenceFlowM3s, topWidthM, slope } = opts;
  assertPositive(dxM, 'dxM');
  assertPositive(waveCelerityMs, 'waveCelerityMs');
  assertPositive(referenceFlowM3s, 'referenceFlowM3s');
  assertPositive(topWidthM, 'topWidthM');
  assertPositive(slope, 'slope');
  const kSeconds = dxM / waveCelerityMs;
  const x = 0.5 * (1 - referenceFlowM3s / (topWidthM * slope * waveCelerityMs * dxM));
  return { kHours: kSeconds / 3600, x: clamp(x, 0, 0.5), rawX: x, kSeconds };
}
export function muskingumCungeRoute(inflow, reach, dtHours) {
  const params = muskingumCungeParams(reach);
  const routed = muskingumRoute(inflow, params.kHours, params.x, dtHours);
  return { ...routed, params };
}
export function linearReservoirRoute(inflow, kHours, dtHours, initialOutflow = null) {
  assertArray(inflow, 'inflow', 2);
  assertPositive(kHours, 'kHours');
  assertPositive(dtHours, 'dtHours');
  const coeff = dtHours / (kHours + dtHours / 2);
  const outflow = [initialOutflow === null ? inflow[0] : initialOutflow];
  for (let i = 1; i < inflow.length; i++) {
    const avgIn = 0.5 * (inflow[i] + inflow[i - 1]);
    outflow.push(outflow[i - 1] + coeff * (avgIn - outflow[i - 1]));
  }
  const times = inflow.map((_, i) => i * dtHours);
  return { timesHours: times, outflowM3s: outflow, outflowPeak: peakOf(outflow).value };
}
export function nashCascadeRoute(inflow, reservoirs, kHours, dtHours) {
  if (!Number.isInteger(reservoirs) || reservoirs < 1) throw new RangeError('reservoirs >= 1');
  let current = [...inflow];
  for (let r = 0; r < reservoirs; r++) {
    current = linearReservoirRoute(current, kHours, dtHours).outflowM3s;
  }
  const times = inflow.map((_, i) => i * dtHours);
  return { timesHours: times, outflowM3s: current, outflowPeak: peakOf(current).value };
}
export function translationRoute(inflow, lagSteps) {
  assertArray(inflow, 'inflow');
  if (!Number.isInteger(lagSteps) || lagSteps < 0) throw new RangeError('lagSteps >= 0');
  const outflow = [...new Array(lagSteps).fill(inflow[0]), ...inflow.slice(0, inflow.length - lagSteps || undefined)];
  return { outflowM3s: outflow.slice(0, inflow.length) };
}
export function lagAndRoute(inflow, lagSteps, kHours, dtHours) {
  const shifted = translationRoute(inflow, lagSteps).outflowM3s;
  return linearReservoirRoute(shifted, kHours, dtHours);
}
export function modifiedPulsRoute(inflow, dtHours, storageCurve, outflowCurve, initialStorage) {
  assertArray(inflow, 'inflow', 2);
  assertPositive(dtHours, 'dtHours');
  assertArray(storageCurve, 'storageCurve', 2);
  assertArray(outflowCurve, 'outflowCurve', storageCurve.length);
  assertNonNegative(initialStorage, 'initialStorage');
  const dtSec = dtHours * 3600;
  const indication = storageCurve.map((s, i) => 2 * s / dtSec + outflowCurve[i]);
  let storage = initialStorage;
  let outflow = interp1(storageCurve, outflowCurve, storage);
  const storages = [storage];
  const outflows = [outflow];
  for (let i = 1; i < inflow.length; i++) {
    const rhs = inflow[i - 1] + inflow[i] + (2 * storage / dtSec - outflow);
    outflow = interp1(indication, outflowCurve, rhs);
    storage = interp1(outflowCurve, storageCurve, outflow);
    storages.push(storage);
    outflows.push(outflow);
  }
  const times = inflow.map((_, i) => i * dtHours);
  return {
    timesHours: times,
    outflowM3s: outflows,
    storageM3: storages,
    outflowPeak: peakOf(outflows).value,
    maxStorageM3: Math.max(...storages),
    volumeInM3: trapz(times, inflow) * 3600,
    volumeOutM3: trapz(times, outflows) * 3600,
  };
}
export function kinematicWaveCelerity(velocityMs, exponent = 5 / 3) {
  assertPositive(velocityMs, 'velocityMs');
  assertPositive(exponent, 'exponent');
  return exponent * velocityMs;
}
export function kinematicWaveRoute(inflow, lengthM, velocityMs, dtHours) {
  assertPositive(lengthM, 'lengthM');
  const celerity = kinematicWaveCelerity(velocityMs);
  const travelHours = lengthM / celerity / 3600;
  const lagSteps = Math.round(travelHours / dtHours);
  const shifted = translationRoute(inflow, lagSteps).outflowM3s;
  return { outflowM3s: shifted, celerityMs: celerity, travelHours, lagSteps };
}
export function diffusionCoefficient(referenceFlowM3s, topWidthM, slope) {
  assertPositive(referenceFlowM3s, 'referenceFlowM3s');
  assertPositive(topWidthM, 'topWidthM');
  assertPositive(slope, 'slope');
  return referenceFlowM3s / (2 * topWidthM * slope);
}
export function routeThroughReaches(inflow, reaches, dtHours) {
  if (!Array.isArray(reaches) || reaches.length === 0) throw new TypeError('reaches required');
  let current = [...inflow];
  const reachResults = [];
  for (const reach of reaches) {
    const result = muskingumRoute(current, reach.kHours, reach.x, dtHours);
    reachResults.push({
      name: reach.name ?? `reach-${reachResults.length + 1}`,
      inflowPeak: result.inflowPeak,
      outflowPeak: result.outflowPeak,
      lagHours: result.lagHours,
    });
    current = result.outflowM3s;
  }
  const times = inflow.map((_, i) => i * dtHours);
  return {
    timesHours: times,
    outflowM3s: current,
    outflowPeak: peakOf(current).value,
    totalLagHours: times[peakOf(current).index] - times[peakOf(inflow).index],
    reaches: reachResults,
  };
}
export function subdivideReach(kHours, x, dtHours, maxCoeffViolation = 0) {
  assertPositive(kHours, 'kHours');
  assertRange(x, 0, 0.5, 'x');
  assertPositive(dtHours, 'dtHours');
  for (let n = 1; n <= 100; n++) {
    const subK = kHours / n;
    const stability = muskingumStability(subK, x, dtHours);
    const { c1, c3 } = stability.coefficients;
    if (c1 >= -maxCoeffViolation && c3 >= -maxCoeffViolation) {
      return { subreaches: n, subKHours: subK, x, coefficients: stability.coefficients };
    }
  }
  return { subreaches: 100, subKHours: kHours / 100, x, coefficients: muskingumCoefficients(kHours / 100, x, dtHours) };
}
export function routeWithSubreaches(inflow, kHours, x, dtHours) {
  const plan = subdivideReach(kHours, x, dtHours, 0.5);
  const reaches = Array.from({ length: plan.subreaches }, (_, i) => ({
    name: `sub-${i + 1}`, kHours: plan.subKHours, x,
  }));
  const result = routeThroughReaches(inflow, reaches, dtHours);
  return { ...result, plan };
}
export function confluenceHydrographs(branches) {
  if (!Array.isArray(branches) || branches.length === 0) throw new TypeError('branches required');
  const n = Math.max(...branches.map((b) => b.length));
  const combined = new Array(n).fill(0);
  for (const branch of branches) {
    assertArray(branch, 'branch');
    for (let i = 0; i < branch.length; i++) combined[i] += branch[i];
  }
  return { combinedM3s: combined, peakM3s: peakOf(combined).value, peakIndex: peakOf(combined).index };
}
export function routeAndCombine(branches, dtHours) {
  if (!Array.isArray(branches) || branches.length === 0) throw new TypeError('branches required');
  const routed = branches.map((b) => {
    if (b.kHours !== undefined) return muskingumRoute(b.inflow, b.kHours, b.x ?? 0.2, dtHours).outflowM3s;
    return [...b.inflow];
  });
  const combined = confluenceHydrographs(routed);
  return { routedBranches: routed, ...combined };
}
export function attenuationReport(inflow, outflow, dtHours) {
  assertArray(inflow, 'inflow', 2);
  assertArray(outflow, 'outflow', 2);
  const timesIn = inflow.map((_, i) => i * dtHours);
  const timesOut = outflow.map((_, i) => i * dtHours);
  const inPeak = peakOf(inflow);
  const outPeak = peakOf(outflow);
  return {
    inflowPeakM3s: inPeak.value,
    outflowPeakM3s: outPeak.value,
    peakReductionPercent: inPeak.value > 0 ? (1 - outPeak.value / inPeak.value) * 100 : 0,
    lagHours: (outPeak.index - inPeak.index) * dtHours,
    volumeInM3: trapz(timesIn, inflow) * 3600,
    volumeOutM3: trapz(timesOut, outflow) * 3600,
    volumeRatio: trapz(timesOut, outflow) / Math.max(trapz(timesIn, inflow), 1e-12),
  };
}
export function variableParameterMuskingum(inflow, dtHours, paramsForFlow) {
  assertArray(inflow, 'inflow', 2);
  if (typeof paramsForFlow !== 'function') throw new TypeError('paramsForFlow must be function');
  const outflow = [inflow[0]];
  const usedParams = [];
  for (let i = 1; i < inflow.length; i++) {
    const refFlow = 0.5 * (inflow[i] + outflow[i - 1]);
    const { kHours, x } = paramsForFlow(Math.max(refFlow, 0.001));
    const { c1, c2, c3 } = muskingumCoefficients(kHours, clamp(x, 0, 0.5), dtHours);
    outflow.push(c1 * inflow[i] + c2 * inflow[i - 1] + c3 * outflow[i - 1]);
    usedParams.push({ kHours, x });
  }
  return { outflowM3s: outflow, usedParams, outflowPeak: peakOf(outflow).value };
}
export function saintVenantContinuityResidual(areaSeries, inflow, outflow, dtSeconds, dxM) {
  assertArray(areaSeries, 'areaSeries', 2);
  assertArray(inflow, 'inflow');
  assertArray(outflow, 'outflow');
  assertPositive(dtSeconds, 'dtSeconds');
  assertPositive(dxM, 'dxM');
  const residuals = [];
  for (let i = 1; i < areaSeries.length; i++) {
    const dAdt = (areaSeries[i] - areaSeries[i - 1]) / dtSeconds;
    const dQdx = (outflow[i] - inflow[i]) / dxM;
    residuals.push(dAdt + dQdx);
  }
  return residuals;
}
export function waveTravelTime(lengthM, depthM, velocityMs) {
  assertPositive(lengthM, 'lengthM');
  assertPositive(depthM, 'depthM');
  assertNonNegative(velocityMs, 'velocityMs');
  const celerity = velocityMs + Math.sqrt(9.80665 * depthM);
  return { celerityMs: celerity, travelSeconds: lengthM / celerity, travelHours: lengthM / celerity / 3600 };
}
export function froudeRegime(depthM, velocityMs) {
  assertPositive(depthM, 'depthM');
  assertNonNegative(velocityMs, 'velocityMs');
  const fr = velocityMs / Math.sqrt(9.80665 * depthM);
  const regime = fr < 0.95 ? 'subcritical' : fr > 1.05 ? 'supercritical' : 'critical';
  return { froude: fr, regime };
}
