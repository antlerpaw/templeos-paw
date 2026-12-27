import { cx, cAbs } from './complex.mjs';
import { assertPositive, assertNonNegative } from './units.mjs';
export const IEC_CURVES = {
  SI: { k: 0.14, alpha: 0.02, name: 'standard-inverse' },
  VI: { k: 13.5, alpha: 1, name: 'very-inverse' },
  EI: { k: 80, alpha: 2, name: 'extremely-inverse' },
  LTI: { k: 120, alpha: 1, name: 'long-time-inverse' },
};
export const ANSI_CURVES = {
  moderatelyInverse: { a: 0.0515, b: 0.114, p: 0.02 },
  veryInverse: { a: 19.61, b: 0.491, p: 2 },
  extremelyInverse: { a: 28.2, b: 0.1217, p: 2 },
  inverse: { a: 5.95, b: 0.18, p: 2 },
};
export function iecOperatingTime(curve, currentAmp, pickupAmp, tms = 1) {
  const params = IEC_CURVES[curve];
  if (!params) throw new RangeError(`unknown IEC curve ${curve}`);
  assertPositive(pickupAmp, 'pickupAmp');
  assertPositive(tms, 'tms');
  const multiple = currentAmp / pickupAmp;
  if (multiple <= 1) return Infinity;
  return tms * params.k / (Math.pow(multiple, params.alpha) - 1);
}
export function ansiOperatingTime(curve, currentAmp, pickupAmp, timeDial = 1) {
  const params = ANSI_CURVES[curve];
  if (!params) throw new RangeError(`unknown ANSI curve ${curve}`);
  assertPositive(pickupAmp, 'pickupAmp');
  const multiple = currentAmp / pickupAmp;
  if (multiple <= 1) return Infinity;
  return timeDial * (params.a / (Math.pow(multiple, params.p) - 1) + params.b);
}
export function definiteTime(currentAmp, pickupAmp, delaySeconds) {
  return currentAmp > pickupAmp ? delaySeconds : Infinity;
}
export function instantaneousTrip(currentAmp, pickupAmp) {
  return currentAmp >= pickupAmp;
}
export function pickupSetting(loadAmp, options = {}) {
  assertPositive(loadAmp, 'loadAmp');
  const overloadFactor = options.overloadFactor ?? 1.25;
  const ctPrimary = options.ctPrimaryA ?? null;
  const desired = loadAmp * overloadFactor;
  if (ctPrimary) {
    const pickupPu = desired / ctPrimary;
    const rounded = Math.ceil(pickupPu * 20) / 20;
    return { pickupAmp: rounded * ctPrimary, pickupPuCt: rounded, desiredAmp: desired };
  }
  return { pickupAmp: desired, pickupPuCt: null, desiredAmp: desired };
}
export function gradingCheck(downstream, upstream, faultCurrentAmp, marginSeconds = 0.3) {
  const tDown = iecOperatingTime(downstream.curve, faultCurrentAmp, downstream.pickupAmp, downstream.tms);
  const tUp = iecOperatingTime(upstream.curve, faultCurrentAmp, upstream.pickupAmp, upstream.tms);
  const margin = tUp - tDown;
  return { tDownstreamS: tDown, tUpstreamS: tUp, marginS: margin, ok: margin >= marginSeconds };
}
export function gradingSweep(downstream, upstream, currentsAmp, marginSeconds = 0.3) {
  return currentsAmp.map((current) => ({ currentAmp: current, ...gradingCheck(downstream, upstream, current, marginSeconds) }));
}
export function requiredTms(curve, currentAmp, pickupAmp, desiredTimeS) {
  const params = IEC_CURVES[curve];
  if (!params) throw new RangeError(`unknown IEC curve ${curve}`);
  const multiple = currentAmp / pickupAmp;
  if (multiple <= 1) throw new RangeError('current below pickup');
  return desiredTimeS * (Math.pow(multiple, params.alpha) - 1) / params.k;
}
export function fuseMeltingTime(fuseRatingAmp, currentAmp) {
  assertPositive(fuseRatingAmp, 'fuseRatingAmp');
  const multiple = currentAmp / fuseRatingAmp;
  if (multiple <= 1.25) return Infinity;
  const k = 80 * Math.pow(fuseRatingAmp, 1.2);
  return k / (currentAmp * currentAmp) * 1000;
}
export function fuseI2t(fuseRatingAmp) {
  return 80 * Math.pow(fuseRatingAmp, 1.2) * 1000;
}
export function cableDamageTime(areaMm2, material, currentAmp) {
  const kTable = { Cu: 143, Al: 94 };
  const k = kTable[material];
  if (k === undefined) throw new RangeError(`unknown material ${material}`);
  return Math.pow(k * areaMm2 / currentAmp, 2);
}
export function protectionCoversCable(fuseRatingAmp, areaMm2, material, currentsAmp) {
  return currentsAmp.map((current) => {
    const fuseTime = fuseMeltingTime(fuseRatingAmp, current);
    const damageTime = cableDamageTime(areaMm2, material, current);
    return { currentAmp: current, fuseTimeS: fuseTime, damageTimeS: damageTime, ok: fuseTime < damageTime };
  });
}
export function distanceZones(lineImpedance, options = {}) {
  const z1Reach = options.zone1 ?? 0.8;
  const z2Reach = options.zone2 ?? 1.2;
  const z3Reach = options.zone3 ?? 2.2;
  const scale = (factor) => cx(lineImpedance.re * factor, lineImpedance.im * factor);
  return [
    { zone: 1, reachPu: z1Reach, impedance: scale(z1Reach), delayS: options.zone1DelayS ?? 0 },
    { zone: 2, reachPu: z2Reach, impedance: scale(z2Reach), delayS: options.zone2DelayS ?? 0.4 },
    { zone: 3, reachPu: z3Reach, impedance: scale(z3Reach), delayS: options.zone3DelayS ?? 1.2 },
  ];
}
export function mhoCharacteristic(measuredZ, reachZ) {
  const center = cx(reachZ.re / 2, reachZ.im / 2);
  const radius = cAbs(reachZ) / 2;
  const distance = cAbs(cx(measuredZ.re - center.re, measuredZ.im - center.im));
  return { inside: distance <= radius, distance, radius, margin: radius - distance };
}
export function quadrilateralCharacteristic(measuredZ, reachR, reachX, resistiveReach) {
  const inside = measuredZ.re >= -0.1 * resistiveReach && measuredZ.re <= resistiveReach && measuredZ.im >= -0.1 * reachX && measuredZ.im <= reachX;
  return { inside, rMargin: resistiveReach - measuredZ.re, xMargin: reachX - measuredZ.im, reachR };
}
export function apparentImpedance(vPhase, current) {
  const d = current.re * current.re + current.im * current.im;
  if (d < 1e-18) throw new RangeError('current too small');
  return cx((vPhase.re * current.re + vPhase.im * current.im) / d, (vPhase.im * current.re - vPhase.re * current.im) / d);
}
export function earthFaultCompensationFactor(z0, z1) {
  const numerator = cx(z0.re - z1.re, z0.im - z1.im);
  const denominator = cx(3 * z1.re, 3 * z1.im);
  const d = denominator.re * denominator.re + denominator.im * denominator.im;
  return cx((numerator.re * denominator.re + numerator.im * denominator.im) / d, (numerator.im * denominator.re - numerator.re * denominator.im) / d);
}
export function differentialTrip(i1, i2, pickupAmp, slope1 = 0.3, slope2 = 0.6, breakpointAmp = 1000) {
  const diff = Math.abs(i1 - i2);
  const restraint = (Math.abs(i1) + Math.abs(i2)) / 2;
  const threshold = restraint <= breakpointAmp
    ? pickupAmp + slope1 * restraint
    : pickupAmp + slope1 * breakpointAmp + slope2 * (restraint - breakpointAmp);
  return { differentialAmp: diff, restraintAmp: restraint, thresholdAmp: threshold, trip: diff > threshold };
}
export function restrictedEarthFault(phaseCurrents, neutralCurrent, pickupAmp) {
  const sumPhases = phaseCurrents.reduce((s, v) => s + v, 0);
  const diff = Math.abs(sumPhases - neutralCurrent);
  return { differentialAmp: diff, trip: diff > pickupAmp };
}
export function overvoltageTrip(vPu, pickupPu, delayS, durationS) {
  return { trip: vPu > pickupPu && durationS >= delayS, marginPu: vPu - pickupPu };
}
export function undervoltageTrip(vPu, pickupPu, delayS, durationS) {
  return { trip: vPu < pickupPu && durationS >= delayS, marginPu: pickupPu - vPu };
}
export function frequencyTrip(hz, pickupHz, direction, delayS, durationS) {
  const exceeded = direction === 'under' ? hz < pickupHz : hz > pickupHz;
  return { trip: exceeded && durationS >= delayS, deviationHz: hz - pickupHz };
}
export function rateOfChangeOfFrequency(samples) {
  if (samples.length < 2) throw new TypeError('need at least two samples');
  const first = samples[0];
  const last = samples[samples.length - 1];
  const dt = last.t - first.t;
  if (dt <= 0) throw new RangeError('sample times must increase');
  return (last.hz - first.hz) / dt;
}
export function ctSaturationCheck(spec) {
  const secondaryFaultAmp = spec.faultAmp * spec.ctSecondaryA / spec.ctPrimaryA;
  const burdenOhm = spec.burdenVa / (spec.ctSecondaryA * spec.ctSecondaryA);
  const leadOhm = spec.leadResistanceOhm ?? 0;
  const ctResistanceOhm = spec.ctResistanceOhm ?? 0.5;
  const requiredVoltage = secondaryFaultAmp * (burdenOhm + leadOhm + ctResistanceOhm);
  const kneeVoltage = spec.kneeVoltageV;
  return {
    secondaryFaultAmp,
    burdenOhm,
    requiredVoltageV: requiredVoltage,
    kneeVoltageV: kneeVoltage,
    saturated: requiredVoltage > kneeVoltage,
    marginPercent: 100 * (kneeVoltage - requiredVoltage) / kneeVoltage,
  };
}
export function ctAccuracyLimitFactor(spec) {
  const burdenRatio = spec.ratedBurdenVa / Math.max(spec.actualBurdenVa, 0.01);
  return spec.ratedAlf * burdenRatio;
}
export function vtBurdenCheck(ratedVa, connectedVa) {
  return { loadingPercent: 100 * connectedVa / ratedVa, ok: connectedVa <= ratedVa };
}
export function breakerFailureTimer(tripInitiated, currentStillFlowing, elapsedS, settingS = 0.2) {
  return { tripAdjacent: tripInitiated && currentStillFlowing && elapsedS >= settingS, remainingS: Math.max(0, settingS - elapsedS) };
}
export function recloserSequence(options = {}) {
  const shots = options.shots ?? 3;
  const deadTimes = options.deadTimesS ?? [0.3, 5, 15];
  const sequence = [];
  for (let i = 0; i < shots; i++) {
    sequence.push({ shot: i + 1, deadTimeS: deadTimes[Math.min(i, deadTimes.length - 1)], fastTrip: i === 0 });
  }
  return { sequence, lockoutAfterShots: shots };
}
export function earthFaultPickup(residualCurrentAmp, capacitiveCurrentAmp, factor = 1.5) {
  const pickup = Math.max(residualCurrentAmp * 0.2, capacitiveCurrentAmp * factor * 0.1);
  return { pickupAmp: pickup, sensitivity: residualCurrentAmp / pickup };
}
export function directionalDecision(voltageAngleDeg, currentAngleDeg, characteristicAngleDeg = 45) {
  let diff = currentAngleDeg - voltageAngleDeg - characteristicAngleDeg;
  while (diff > 180) diff -= 360;
  while (diff <= -180) diff += 360;
  return { forward: Math.abs(diff) < 90, angleDifferenceDeg: diff };
}
export function negativeSequenceTrip(i2Amp, ratedAmp, pickupPu = 0.1, delayS = 5) {
  const pu = i2Amp / ratedAmp;
  const time = pu > pickupPu ? delayS * Math.pow(pickupPu / pu, 2) : Infinity;
  return { i2Pu: pu, operatingTimeS: time, trip: Number.isFinite(time) };
}
export function thermalOverloadTrip(currentAmp, ratedAmp, thermalTimeConstantS = 600, initialTempPu = 0) {
  const steady = Math.pow(currentAmp / ratedAmp, 2);
  if (steady <= 1) return { trip: false, operatingTimeS: Infinity, steadyTempPu: steady };
  const time = thermalTimeConstantS * Math.log((steady - initialTempPu) / (steady - 1));
  return { trip: true, operatingTimeS: time, steadyTempPu: steady };
}
export function motorProtectionSettings(motorRatedAmp, startingAmp, startingTimeS) {
  return {
    thermalPickupAmp: motorRatedAmp * 1.05,
    lockedRotorPickupAmp: startingAmp * 0.9,
    lockedRotorDelayS: startingTimeS * 1.2,
    earthFaultPickupAmp: motorRatedAmp * 0.1,
    negativeSequencePickupPu: 0.15,
    undervoltagePickupPu: 0.7,
  };
}
export function generatorProtectionSettings(gen) {
  const ratedAmp = gen.mva * 1000 / (Math.sqrt(3) * gen.kv);
  return {
    ratedAmp,
    differentialPickupAmp: ratedAmp * 0.1,
    statorEarthFaultPickupPercent: 5,
    lossOfExcitationImpedanceOhm: gen.kv * gen.kv / gen.mva * gen.xdPu / 2,
    reversePowerPickupPercent: 2,
    overvoltagePickupPu: 1.1,
    underfrequencyPickupHz: 47.5,
    overfrequencyPickupHz: 51.5,
  };
}
export function selectivityCheck(downstream, upstream, currentsAmp) {
  const sweep = gradingSweep(downstream, upstream, currentsAmp);
  const failures = sweep.filter((point) => !point.ok);
  return { selective: failures.length === 0, failures, sweep };
}
export function arcFlashReductionWithMaintenanceSwitch(normalTimeS, maintenanceTimeS) {
  return { reductionPercent: 100 * (1 - maintenanceTimeS / normalTimeS), normalTimeS, maintenanceTimeS };
}
export function zoneInterlocking(faultInZone, downstreamPickup, delayS = 0.1) {
  if (!faultInZone) return { trip: false, timeS: Infinity };
  return { trip: true, timeS: downstreamPickup ? delayS : 0 };
}
export function busbarDifferential(bayCurrentsAmp, pickupAmp, slope = 0.5) {
  const diff = Math.abs(bayCurrentsAmp.reduce((s, v) => s + v, 0));
  const restraint = bayCurrentsAmp.reduce((s, v) => s + Math.abs(v), 0) / 2;
  const threshold = pickupAmp + slope * restraint;
  return { differentialAmp: diff, restraintAmp: restraint, thresholdAmp: threshold, trip: diff > threshold };
}
export function synchroCheck(v1Pu, v2Pu, angleDiffDeg, freqDiffHz, limits = {}) {
  const dvLimit = limits.dvPu ?? 0.1;
  const angleLimit = limits.angleDeg ?? 20;
  const freqLimit = limits.freqHz ?? 0.2;
  const ok = Math.abs(v1Pu - v2Pu) <= dvLimit && Math.abs(angleDiffDeg) <= angleLimit && Math.abs(freqDiffHz) <= freqLimit;
  return { ok, dvPu: Math.abs(v1Pu - v2Pu), angleDiffDeg, freqDiffHz };
}
export function loadEncroachmentCheck(measuredZ, loadImpedance, marginFactor = 1.5) {
  const measured = cAbs(measuredZ);
  const load = cAbs(loadImpedance);
  return { encroaches: measured * marginFactor > load, measuredOhm: measured, loadOhm: load };
}
export function protectionSummary(settings) {
  return settings.map((s) => ({
    name: s.name,
    curve: s.curve,
    pickupAmp: s.pickupAmp,
    tms: s.tms,
    timeAt2xS: iecOperatingTime(s.curve, s.pickupAmp * 2, s.pickupAmp, s.tms),
    timeAt10xS: iecOperatingTime(s.curve, s.pickupAmp * 10, s.pickupAmp, s.tms),
  }));
}
