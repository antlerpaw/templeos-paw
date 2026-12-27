import { cx, cAbs } from './complex.mjs';
import { assertPositive, assertNonNegative } from './units.mjs';
export const VECTOR_GROUPS = {
  Yy0: { shiftDeg: 0, hv: 'Y', lv: 'Y', neutralHv: false, neutralLv: false },
  YNyn0: { shiftDeg: 0, hv: 'YN', lv: 'yn', neutralHv: true, neutralLv: true },
  Dyn11: { shiftDeg: 30, hv: 'D', lv: 'yn', neutralHv: false, neutralLv: true },
  Dyn5: { shiftDeg: -150, hv: 'D', lv: 'yn', neutralHv: false, neutralLv: true },
  YNd11: { shiftDeg: 30, hv: 'YN', lv: 'd', neutralHv: true, neutralLv: false },
  YNd1: { shiftDeg: -30, hv: 'YN', lv: 'd', neutralHv: true, neutralLv: false },
  Yd11: { shiftDeg: 30, hv: 'Y', lv: 'd', neutralHv: false, neutralLv: false },
  Yd1: { shiftDeg: -30, hv: 'Y', lv: 'd', neutralHv: false, neutralLv: false },
  Dd0: { shiftDeg: 0, hv: 'D', lv: 'd', neutralHv: false, neutralLv: false },
  Dy11: { shiftDeg: 30, hv: 'D', lv: 'y', neutralHv: false, neutralLv: false },
  Yzn11: { shiftDeg: 30, hv: 'Y', lv: 'zn', neutralHv: false, neutralLv: true },
  YNzn11: { shiftDeg: 30, hv: 'YN', lv: 'zn', neutralHv: true, neutralLv: true },
};
export function vectorGroupInfo(group) {
  const info = VECTOR_GROUPS[group];
  if (!info) throw new RangeError(`unknown vector group ${group}`);
  return { ...info, group };
}
export function canParallel(groupA, groupB) {
  const a = vectorGroupInfo(groupA);
  const b = vectorGroupInfo(groupB);
  const diff = ((a.shiftDeg - b.shiftDeg) % 360 + 360) % 360;
  return diff === 0;
}
export function transformerImpedancePu(spec, mvaBase = null) {
  assertPositive(spec.mva, 'mva');
  const uk = (spec.ukPercent ?? 10) / 100;
  const rOwn = (spec.pkKw ?? 0) / 1000 / spec.mva;
  if (rOwn > uk) throw new RangeError('load loss implies resistance above uk');
  const xOwn = Math.sqrt(uk * uk - rOwn * rOwn);
  const scale = mvaBase ? mvaBase / spec.mva : 1;
  return cx(rOwn * scale, xOwn * scale);
}
export function transformerImpedanceOhm(spec, side = 'hv') {
  const zPu = transformerImpedancePu(spec);
  const kv = side === 'hv' ? spec.kvHv : spec.kvLv;
  assertPositive(kv, 'kv');
  const zBase = kv * kv / spec.mva;
  return cx(zPu.re * zBase, zPu.im * zBase);
}
export function xrRatio(spec) {
  const z = transformerImpedancePu(spec);
  if (z.re < 1e-12) return Infinity;
  return z.im / z.re;
}
export function ratedCurrentsAmp(spec) {
  return {
    hvAmp: spec.mva * 1000 / (Math.sqrt(3) * spec.kvHv),
    lvAmp: spec.mva * 1000 / (Math.sqrt(3) * spec.kvLv),
  };
}
export function turnsRatio(spec, tap = 1) {
  return spec.kvHv / spec.kvLv * tap;
}
export function tapPositions(spec = {}) {
  const step = spec.tapStepPercent ?? 1.25;
  const min = spec.tapMin ?? 0.85;
  const max = spec.tapMax ?? 1.15;
  const positions = [];
  for (let tap = min; tap <= max + 1e-9; tap += step / 100) {
    positions.push(Math.round(tap * 10000) / 10000);
  }
  return positions;
}
export function nearestTap(spec, desiredTap) {
  const positions = tapPositions(spec);
  let best = positions[0];
  for (const tap of positions) {
    if (Math.abs(tap - desiredTap) < Math.abs(best - desiredTap)) best = tap;
  }
  return best;
}
export function oltcControl(measuredVoltagePu, targetPu, deadbandPu, currentTap, spec = {}) {
  const error = measuredVoltagePu - targetPu;
  const step = (spec.tapStepPercent ?? 1.25) / 100;
  if (Math.abs(error) <= deadbandPu) return { action: 'hold', tap: currentTap, error };
  const direction = error > 0 ? 1 : -1;
  const tap = nearestTap(spec, currentTap + direction * step);
  return { action: direction > 0 ? 'raise-tap' : 'lower-tap', tap, error };
}
export function lossesKw(spec, loadMva) {
  assertNonNegative(loadMva, 'loadMva');
  const loading = loadMva / spec.mva;
  const copper = (spec.pkKw ?? 0) * loading * loading;
  const iron = spec.p0Kw ?? 0;
  return { ironKw: iron, copperKw: copper, totalKw: iron + copper, loadingPercent: 100 * loading };
}
export function efficiencyPercent(spec, loadMva, powerFactor = 0.95) {
  assertNonNegative(loadMva, 'loadMva');
  if (powerFactor <= 0 || powerFactor > 1) throw new RangeError('powerFactor in (0,1]');
  const outputKw = loadMva * 1000 * powerFactor;
  const loss = lossesKw(spec, loadMva).totalKw;
  if (outputKw === 0) return 0;
  return 100 * outputKw / (outputKw + loss);
}
export function maxEfficiencyLoadMva(spec) {
  const p0 = spec.p0Kw ?? 0;
  const pk = spec.pkKw ?? 0;
  if (pk <= 0) return spec.mva;
  return spec.mva * Math.sqrt(p0 / pk);
}
export function allDayEfficiencyPercent(spec, profile) {
  let outputKwh = 0;
  let lossKwh = 0;
  for (const point of profile) {
    const hours = point.hours;
    assertPositive(hours, 'hours');
    outputKwh += point.loadMva * 1000 * (point.pf ?? 0.95) * hours;
    lossKwh += lossesKw(spec, point.loadMva).totalKw * hours;
  }
  return 100 * outputKwh / (outputKwh + lossKwh);
}
export function voltageRegulationApproxPercent(spec, loadMva, powerFactor = 0.9, leading = false) {
  const z = transformerImpedancePu(spec);
  const loading = loadMva / spec.mva;
  const sinPhi = Math.sqrt(Math.max(0, 1 - powerFactor * powerFactor)) * (leading ? -1 : 1);
  const drop = loading * (z.re * powerFactor + z.im * sinPhi);
  const quadrature = loading * (z.im * powerFactor - z.re * sinPhi);
  return 100 * (Math.hypot(1 - drop, quadrature) - 1) * -1;
}
export function shortCircuitCurrentKa(spec, side = 'lv', sourceFaultMva = Infinity) {
  const zTrafoPuOwn = (spec.ukPercent ?? 10) / 100;
  let zTotal = zTrafoPuOwn;
  if (Number.isFinite(sourceFaultMva)) zTotal += spec.mva / sourceFaultMva;
  const kv = side === 'hv' ? spec.kvHv : spec.kvLv;
  const ratedKa = spec.mva / (Math.sqrt(3) * kv);
  return ratedKa / zTotal;
}
export function throughFaultI2t(spec, seconds, side = 'lv') {
  const currentKa = shortCircuitCurrentKa(spec, side);
  return currentKa * currentKa * seconds;
}
export function parallelLoadSharing(transformers, totalMva) {
  if (!Array.isArray(transformers) || transformers.length === 0) throw new TypeError('transformers required');
  const admittances = transformers.map((t) => t.mva / ((t.ukPercent ?? 10) / 100));
  const sum = admittances.reduce((s, v) => s + v, 0);
  return transformers.map((t, i) => {
    const share = totalMva * admittances[i] / sum;
    return { name: t.name ?? `T${i + 1}`, shareMva: share, loadingPercent: 100 * share / t.mva };
  });
}
export function circulatingCurrentAmp(specA, specB, tapMismatchPercent) {
  const zA = (specA.ukPercent ?? 10) / 100 * (specA.mva / specA.mva);
  const zBOnA = (specB.ukPercent ?? 10) / 100 * specA.mva / specB.mva;
  const voltageDiffPu = Math.abs(tapMismatchPercent) / 100;
  const currentPu = voltageDiffPu / (zA + zBOnA);
  const rated = ratedCurrentsAmp(specA);
  return { currentPu, hvAmp: currentPu * rated.hvAmp, lvAmp: currentPu * rated.lvAmp };
}
export function inrushCurrentEstimate(spec, residualFluxPu = 0.6, switchingAngleDeg = 0) {
  const uk = (spec.ukPercent ?? 10) / 100;
  const angleFactor = 0.5 + 0.5 * Math.abs(Math.cos(switchingAngleDeg * Math.PI / 180));
  const peakPu = (1 + residualFluxPu) * angleFactor / Math.max(uk, 0.02) * 0.35;
  const rated = ratedCurrentsAmp(spec);
  return { peakPu, hvPeakAmp: peakPu * rated.hvAmp, decayTimeConstantS: 0.2 + spec.mva / 50 };
}
export function magnetizingBranchPu(spec, mvaBase) {
  const p0Pu = (spec.p0Kw ?? 0) / 1000 / mvaBase;
  const q0Mvar = spec.mva * (spec.i0Percent ?? 0) / 100;
  const q0Pu = q0Mvar / mvaBase;
  return { gPu: p0Pu, bPu: -q0Pu, p0Kw: spec.p0Kw ?? 0, q0Mvar };
}
export function threeWindingStar(spec) {
  const pairs = [
    { key: 'hv-mv', uk: spec.ukHvMvPercent, mva: spec.mvaHvMv ?? spec.mva },
    { key: 'hv-lv', uk: spec.ukHvLvPercent, mva: spec.mvaHvLv ?? spec.mva },
    { key: 'mv-lv', uk: spec.ukMvLvPercent, mva: spec.mvaMvLv ?? spec.mva },
  ];
  const z = pairs.map((p) => (p.uk / 100) * (spec.mva / p.mva));
  const zHv = 0.5 * (z[0] + z[1] - z[2]);
  const zMv = 0.5 * (z[0] + z[2] - z[1]);
  const zLv = 0.5 * (z[1] + z[2] - z[0]);
  return { zHvPu: zHv, zMvPu: zMv, zLvPu: zLv, baseMva: spec.mva };
}
export function autotransformerRating(spec) {
  assertPositive(spec.kvHv, 'kvHv');
  assertPositive(spec.kvLv, 'kvLv');
  if (spec.kvHv <= spec.kvLv) throw new RangeError('autotransformer HV must exceed LV');
  const ratio = spec.kvLv / spec.kvHv;
  const conducted = spec.mva * ratio;
  const transformed = spec.mva * (1 - ratio);
  return { throughputMva: spec.mva, conductedMva: conducted, transformedMva: transformed, advantageFactor: 1 / (1 - ratio) };
}
export function temperatureRiseC(spec, loadMva, ambientC = 30) {
  const loading = loadMva / spec.mva;
  const lossRatio = lossesKw(spec, loadMva).totalKw / lossesKw(spec, spec.mva).totalKw;
  const ratedTopOilRise = spec.topOilRiseK ?? 55;
  const ratedHotSpotRise = spec.hotSpotRiseK ?? 78;
  const topOil = ambientC + ratedTopOilRise * Math.pow(lossRatio, 0.9);
  const hotSpot = ambientC + ratedHotSpotRise * Math.pow(loading, 1.6);
  return { topOilC: topOil, hotSpotC: hotSpot, loadingPercent: 100 * loading };
}
export function agingFactor(hotSpotC) {
  return Math.pow(2, (hotSpotC - 98) / 6);
}
export function lossOfLifeHours(hotSpotC, hours) {
  return agingFactor(hotSpotC) * hours;
}
export function overloadCapability(spec, ambientC = 30, durationHours = 2) {
  const base = temperatureRiseC(spec, spec.mva, ambientC);
  const thermalTimeConstant = spec.thermalTimeConstantH ?? 3;
  const transientFactor = 1 - Math.exp(-durationHours / thermalTimeConstant);
  const allowedHotSpot = 140;
  const headroom = allowedHotSpot - base.hotSpotC;
  const extraLoading = headroom > 0 ? Math.sqrt(headroom / 60) / Math.max(transientFactor, 0.2) : 0;
  const maxMva = spec.mva * (1 + Math.min(0.6, extraLoading * 0.25));
  return { maxMva, overloadPercent: 100 * (maxMva / spec.mva - 1), baseHotSpotC: base.hotSpotC };
}
export function zeroSequenceImpedancePu(spec) {
  const info = vectorGroupInfo(spec.vectorGroup ?? 'YNd11');
  const z1 = transformerImpedancePu(spec);
  if (info.hv.includes('D') || info.lv.includes('d')) {
    return { z0: cx(z1.re, z1.im * 0.95), path: 'delta-circulating' };
  }
  if (info.neutralHv && info.neutralLv) {
    return { z0: cx(z1.re, z1.im * 0.9), path: 'both-neutrals' };
  }
  if (info.neutralHv || info.neutralLv) {
    return { z0: cx(z1.re * 3, z1.im * 3), path: 'magnetizing' };
  }
  return { z0: cx(1e6, 1e6), path: 'blocked' };
}
export function earthingTransformerImpedance(neutralCurrentAmp, kvLineLine, seconds = 10) {
  assertPositive(neutralCurrentAmp, 'neutralCurrentAmp');
  assertPositive(kvLineLine, 'kvLineLine');
  const vPhase = kvLineLine / Math.sqrt(3);
  const zOhm = vPhase * 1000 / neutralCurrentAmp;
  return { zOhm, ratingKvaShortTime: vPhase * neutralCurrentAmp, seconds };
}
export function neutralEarthingResistor(faultCurrentAmp, kvLineLine) {
  assertPositive(faultCurrentAmp, 'faultCurrentAmp');
  const vPhaseKv = kvLineLine / Math.sqrt(3);
  const resistanceOhm = vPhaseKv * 1000 / faultCurrentAmp;
  const powerMw = faultCurrentAmp * faultCurrentAmp * resistanceOhm / 1e6;
  return { resistanceOhm, powerMw, vPhaseKv };
}
export function phaseShiftingTransformerPower(v1Pu, v2Pu, xPu, shiftDeg) {
  assertPositive(xPu, 'xPu');
  const shift = shiftDeg * Math.PI / 180;
  return v1Pu * v2Pu * Math.sin(shift) / xPu;
}
export function tapChangerStepsNeeded(voltageErrorPercent, stepPercent = 1.25) {
  return Math.round(voltageErrorPercent / stepPercent);
}
export function impedanceAtTap(spec, tap) {
  const z = transformerImpedancePu(spec);
  const factor = 1 + 0.5 * Math.abs(tap - 1);
  return cx(z.re * factor, z.im * factor);
}
export function checkParallelCompatibility(specs) {
  const issues = [];
  if (specs.length < 2) return { ok: true, issues };
  const first = specs[0];
  for (let i = 1; i < specs.length; i++) {
    const other = specs[i];
    if (!canParallel(first.vectorGroup ?? 'YNd11', other.vectorGroup ?? 'YNd11')) issues.push(`vector group mismatch ${i}`);
    const ratioA = first.kvHv / first.kvLv;
    const ratioB = other.kvHv / other.kvLv;
    if (Math.abs(ratioA - ratioB) / ratioA > 0.005) issues.push(`ratio mismatch ${i}`);
    const ukDiff = Math.abs((first.ukPercent ?? 10) - (other.ukPercent ?? 10));
    if (ukDiff > 1) issues.push(`uk difference ${ukDiff.toFixed(2)} percent at ${i}`);
  }
  return { ok: issues.length === 0, issues };
}
export function transformerLoadingAfterOutage(specs, totalMva, outageIndex) {
  const remaining = specs.filter((_, i) => i !== outageIndex);
  if (remaining.length === 0) throw new RangeError('no transformer remains');
  return parallelLoadSharing(remaining, totalMva);
}
