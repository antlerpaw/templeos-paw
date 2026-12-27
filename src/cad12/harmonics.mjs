import { cx, cAbs } from './complex.mjs';
import { assertPositive, assertNonNegative, frequencyToOmega } from './units.mjs';
export function normalizeSpectrum(spectrum) {
  if (!Array.isArray(spectrum) || spectrum.length === 0) throw new TypeError('spectrum required');
  return spectrum.map((entry) => {
    if (typeof entry === 'number') return { order: 1, magnitude: entry };
    return { order: entry.order, magnitude: entry.magnitude, angleDeg: entry.angleDeg ?? 0 };
  }).sort((a, b) => a.order - b.order);
}
export function fundamentalMagnitude(spectrum) {
  const entries = normalizeSpectrum(spectrum);
  const fund = entries.find((e) => e.order === 1);
  if (!fund) throw new RangeError('spectrum has no fundamental');
  return fund.magnitude;
}
export function thdPercent(spectrum) {
  const entries = normalizeSpectrum(spectrum);
  const fund = fundamentalMagnitude(entries);
  if (fund < 1e-12) return 0;
  let sumSquares = 0;
  for (const entry of entries) {
    if (entry.order > 1) sumSquares += entry.magnitude * entry.magnitude;
  }
  return 100 * Math.sqrt(sumSquares) / fund;
}
export function totalDemandDistortionPercent(spectrum, maxDemandCurrentAmp) {
  assertPositive(maxDemandCurrentAmp, 'maxDemandCurrentAmp');
  const entries = normalizeSpectrum(spectrum);
  let sumSquares = 0;
  for (const entry of entries) {
    if (entry.order > 1) sumSquares += entry.magnitude * entry.magnitude;
  }
  return 100 * Math.sqrt(sumSquares) / maxDemandCurrentAmp;
}
export function rmsFromSpectrum(spectrum) {
  const entries = normalizeSpectrum(spectrum);
  let sumSquares = 0;
  for (const entry of entries) sumSquares += entry.magnitude * entry.magnitude;
  return Math.sqrt(sumSquares);
}
export function individualHarmonicPercent(spectrum, order) {
  const entries = normalizeSpectrum(spectrum);
  const fund = fundamentalMagnitude(entries);
  const entry = entries.find((e) => e.order === order);
  if (!entry) return 0;
  return 100 * entry.magnitude / fund;
}
export function distortionPowerFactor(thd) {
  const ratio = thd / 100;
  return 1 / Math.sqrt(1 + ratio * ratio);
}
export function truePowerFactor(displacementPf, thdCurrentPercent) {
  return displacementPf * distortionPowerFactor(thdCurrentPercent);
}
export function crestFactor(spectrum, samples = 720) {
  const entries = normalizeSpectrum(spectrum);
  let peak = 0;
  for (let s = 0; s < samples; s++) {
    const theta = 2 * Math.PI * s / samples;
    let value = 0;
    for (const entry of entries) {
      const phase = (entry.angleDeg ?? 0) * Math.PI / 180;
      value += Math.SQRT2 * entry.magnitude * Math.cos(entry.order * theta + phase);
    }
    peak = Math.max(peak, Math.abs(value));
  }
  const rms = rmsFromSpectrum(entries);
  return rms > 0 ? peak / rms : 0;
}
export function harmonicSequence(order) {
  if (!Number.isInteger(order) || order < 1) throw new RangeError('order positive integer');
  const remainder = order % 3;
  if (remainder === 0) return 'zero';
  if (remainder === 1) return 'positive';
  return 'negative';
}
export function characteristicHarmonics(pulseNumber, maxOrder = 49) {
  const orders = [];
  for (let k = 1; k * pulseNumber - 1 <= maxOrder; k++) {
    orders.push(k * pulseNumber - 1);
    if (k * pulseNumber + 1 <= maxOrder) orders.push(k * pulseNumber + 1);
  }
  return orders;
}
export function sixPulseSpectrum(fundamentalAmp, maxOrder = 25) {
  const spectrum = [{ order: 1, magnitude: fundamentalAmp }];
  for (const order of characteristicHarmonics(6, maxOrder)) {
    spectrum.push({ order, magnitude: fundamentalAmp / order });
  }
  return spectrum;
}
export function twelvePulseSpectrum(fundamentalAmp, maxOrder = 49) {
  const spectrum = [{ order: 1, magnitude: fundamentalAmp }];
  for (const order of characteristicHarmonics(12, maxOrder)) {
    spectrum.push({ order, magnitude: fundamentalAmp / order });
  }
  return spectrum;
}
export function parallelResonanceOrder(shortCircuitMva, capacitorMvar) {
  assertPositive(shortCircuitMva, 'shortCircuitMva');
  assertPositive(capacitorMvar, 'capacitorMvar');
  return Math.sqrt(shortCircuitMva / capacitorMvar);
}
export function resonanceFrequencyHz(shortCircuitMva, capacitorMvar, fundamentalHz = 50) {
  return parallelResonanceOrder(shortCircuitMva, capacitorMvar) * fundamentalHz;
}
export function resonanceRisk(shortCircuitMva, capacitorMvar, dominantHarmonics = [5, 7, 11, 13]) {
  const order = parallelResonanceOrder(shortCircuitMva, capacitorMvar);
  let nearest = dominantHarmonics[0];
  for (const h of dominantHarmonics) {
    if (Math.abs(h - order) < Math.abs(nearest - order)) nearest = h;
  }
  const distance = Math.abs(order - nearest);
  return { resonanceOrder: order, nearestHarmonic: nearest, distance, risky: distance < 0.5 };
}
export function singleTunedFilter(spec) {
  const kv = spec.kv;
  const kvar = spec.kvar;
  const tuningOrder = spec.tuningOrder;
  const frequencyHz = spec.frequencyHz ?? 50;
  const qualityFactor = spec.qualityFactor ?? 30;
  assertPositive(kv, 'kv');
  assertPositive(kvar, 'kvar');
  assertPositive(tuningOrder, 'tuningOrder');
  const omega = frequencyToOmega(frequencyHz);
  const capacitanceMicroF = kvar / (omega * kv * kv * 1000) * 1e6 * (tuningOrder * tuningOrder) / (tuningOrder * tuningOrder - 1);
  const capacitanceF = capacitanceMicroF * 1e-6;
  const tuningOmega = omega * tuningOrder;
  const inductanceH = 1 / (tuningOmega * tuningOmega * capacitanceF);
  const reactanceAtTuning = tuningOmega * inductanceH;
  const resistanceOhm = reactanceAtTuning / qualityFactor;
  const fundamentalCurrentAmp = kvar * 1000 / (Math.sqrt(3) * kv * 1000);
  return {
    capacitanceMicroFPerPhase: capacitanceMicroF,
    inductanceMhPerPhase: inductanceH * 1000,
    resistanceOhmPerPhase: resistanceOhm,
    tuningFrequencyHz: tuningOrder * frequencyHz,
    fundamentalCurrentAmp,
    capacitorVoltageKv: kv / Math.sqrt(3) * tuningOrder * tuningOrder / (tuningOrder * tuningOrder - 1),
  };
}
export function filterImpedanceAtOrder(filter, order, frequencyHz = 50) {
  const omega = frequencyToOmega(frequencyHz) * order;
  const inductanceH = filter.inductanceMhPerPhase / 1000;
  const capacitanceF = filter.capacitanceMicroFPerPhase * 1e-6;
  const reactance = omega * inductanceH - 1 / (omega * capacitanceF);
  return cx(filter.resistanceOhmPerPhase, reactance);
}
export function highPassFilter(spec) {
  const kv = spec.kv;
  const kvar = spec.kvar;
  const cornerOrder = spec.cornerOrder ?? 11;
  const frequencyHz = spec.frequencyHz ?? 50;
  const omega = frequencyToOmega(frequencyHz);
  const capacitanceMicroF = kvar / (omega * kv * kv * 1000) * 1e6;
  const capacitanceF = capacitanceMicroF * 1e-6;
  const cornerOmega = omega * cornerOrder;
  const inductanceH = 1 / (cornerOmega * cornerOmega * capacitanceF);
  const resistanceOhm = 1 / (cornerOmega * capacitanceF) * (spec.dampingFactor ?? 1);
  return {
    capacitanceMicroFPerPhase: capacitanceMicroF,
    inductanceMhPerPhase: inductanceH * 1000,
    resistanceOhmPerPhase: resistanceOhm,
    cornerFrequencyHz: cornerOrder * frequencyHz,
  };
}
export function detunedCapacitor(spec) {
  const detuningPercent = spec.detuningPercent ?? 7;
  const frequencyHz = spec.frequencyHz ?? 50;
  const tuningOrder = 1 / Math.sqrt(detuningPercent / 100);
  const filter = singleTunedFilter({ kv: spec.kv, kvar: spec.kvar, tuningOrder, frequencyHz, qualityFactor: spec.qualityFactor ?? 15 });
  return { ...filter, detuningPercent, tuningOrder, tuningFrequencyHz: tuningOrder * frequencyHz };
}
export function impedanceScan(spec) {
  const sourceXMva = spec.shortCircuitMva;
  const kv = spec.kv;
  const capacitorMvar = spec.capacitorMvar ?? 0;
  const maxOrder = spec.maxOrder ?? 25;
  const step = spec.step ?? 0.5;
  const xSourceOhm = kv * kv / sourceXMva;
  const points = [];
  for (let order = 1; order <= maxOrder + 1e-9; order += step) {
    const zSource = cx(0, xSourceOhm * order);
    let zTotal = zSource;
    if (capacitorMvar > 0) {
      const xCapFundamental = kv * kv / capacitorMvar;
      const zCap = cx(0, -xCapFundamental / order);
      const denominator = cx(zSource.re + zCap.re, zSource.im + zCap.im);
      const numerator = cx(zSource.re * zCap.re - zSource.im * zCap.im, zSource.re * zCap.im + zSource.im * zCap.re);
      const d = denominator.re * denominator.re + denominator.im * denominator.im;
      zTotal = d < 1e-12 ? cx(1e6, 0) : cx((numerator.re * denominator.re + numerator.im * denominator.im) / d, (numerator.im * denominator.re - numerator.re * denominator.im) / d);
    }
    points.push({ order: Math.round(order * 100) / 100, impedanceOhm: cAbs(zTotal), impedance: zTotal });
  }
  const peak = points.reduce((a, b) => (b.impedanceOhm > a.impedanceOhm ? b : a), points[0]);
  return { points, peakOrder: peak.order, peakImpedanceOhm: peak.impedanceOhm };
}
export function harmonicVoltageSpectrum(currentSpectrum, shortCircuitMva, kv) {
  const xSourceOhm = kv * kv / shortCircuitMva;
  const vPhaseKv = kv / Math.sqrt(3);
  return normalizeSpectrum(currentSpectrum).map((entry) => {
    const voltageKv = entry.magnitude * xSourceOhm * entry.order / 1000;
    return { order: entry.order, currentAmp: entry.magnitude, voltageKv, voltagePercent: 100 * voltageKv / vPhaseKv };
  });
}
export function ieee519CurrentLimits(iscOverIl) {
  assertPositive(iscOverIl, 'iscOverIl');
  if (iscOverIl < 20) return { hBelow11: 4, h11to17: 2, h17to23: 1.5, h23to35: 0.6, hAbove35: 0.3, tdd: 5 };
  if (iscOverIl < 50) return { hBelow11: 7, h11to17: 3.5, h17to23: 2.5, h23to35: 1, hAbove35: 0.5, tdd: 8 };
  if (iscOverIl < 100) return { hBelow11: 10, h11to17: 4.5, h17to23: 4, h23to35: 1.5, hAbove35: 0.7, tdd: 12 };
  if (iscOverIl < 1000) return { hBelow11: 12, h11to17: 5.5, h17to23: 5, h23to35: 2, hAbove35: 1, tdd: 15 };
  return { hBelow11: 15, h11to17: 7, h17to23: 6, h23to35: 2.5, hAbove35: 1.4, tdd: 20 };
}
export function ieee519VoltageLimits(kv) {
  assertPositive(kv, 'kv');
  if (kv <= 1) return { individualPercent: 5, thdPercent: 8 };
  if (kv <= 69) return { individualPercent: 3, thdPercent: 5 };
  if (kv <= 161) return { individualPercent: 1.5, thdPercent: 2.5 };
  return { individualPercent: 1, thdPercent: 1.5 };
}
export function ieee519Compliance(spec) {
  const currentLimits = ieee519CurrentLimits(spec.iscAmp / spec.ilAmp);
  const voltageLimits = ieee519VoltageLimits(spec.kv);
  const tdd = totalDemandDistortionPercent(spec.currentSpectrum, spec.ilAmp);
  const voltageThd = thdPercent(spec.voltageSpectrum);
  const violations = [];
  if (tdd > currentLimits.tdd) violations.push(`TDD ${tdd.toFixed(2)}% exceeds ${currentLimits.tdd}%`);
  if (voltageThd > voltageLimits.thdPercent) violations.push(`voltage THD ${voltageThd.toFixed(2)}% exceeds ${voltageLimits.thdPercent}%`);
  for (const entry of normalizeSpectrum(spec.currentSpectrum)) {
    if (entry.order <= 1) continue;
    const percent = 100 * entry.magnitude / spec.ilAmp;
    let limit = currentLimits.hAbove35;
    if (entry.order < 11) limit = currentLimits.hBelow11;
    else if (entry.order < 17) limit = currentLimits.h11to17;
    else if (entry.order < 23) limit = currentLimits.h17to23;
    else if (entry.order < 35) limit = currentLimits.h23to35;
    if (entry.order % 2 === 0) limit *= 0.25;
    if (percent > limit) violations.push(`harmonic ${entry.order} ${percent.toFixed(2)}% exceeds ${limit}%`);
  }
  return { compliant: violations.length === 0, violations, tddPercent: tdd, voltageThdPercent: voltageThd, currentLimits, voltageLimits };
}
export function kFactor(spectrum) {
  const entries = normalizeSpectrum(spectrum);
  const rms = rmsFromSpectrum(entries);
  if (rms < 1e-12) return 1;
  let numerator = 0;
  for (const entry of entries) {
    const pu = entry.magnitude / rms;
    numerator += pu * pu * entry.order * entry.order;
  }
  return numerator;
}
export function transformerDeratingForHarmonics(spectrum, eddyLossFactor = 0.1) {
  const k = kFactor(spectrum);
  const derating = Math.sqrt((1 + eddyLossFactor) / (1 + k * eddyLossFactor));
  return { kFactor: k, deratingFactor: derating, maxLoadPercent: 100 * derating };
}
export function neutralCurrentFromTriplens(spectrum) {
  const entries = normalizeSpectrum(spectrum);
  let sumSquares = 0;
  for (const entry of entries) {
    if (entry.order % 3 === 0) sumSquares += Math.pow(3 * entry.magnitude, 2);
  }
  return Math.sqrt(sumSquares);
}
export function flickerPstApprox(voltageChangesPercent, changesPerMinute) {
  assertNonNegative(voltageChangesPercent, 'voltageChangesPercent');
  assertPositive(changesPerMinute, 'changesPerMinute');
  const factor = Math.pow(changesPerMinute / 10, 0.35);
  return voltageChangesPercent / 3 * factor;
}
export function voltageFluctuationPercent(deltaMva, shortCircuitMva) {
  assertPositive(shortCircuitMva, 'shortCircuitMva');
  return 100 * deltaMva / shortCircuitMva;
}
export function telephoneInterferenceFactor(spectrum) {
  const weights = { 1: 0.5, 3: 30, 5: 150, 7: 300, 9: 500, 11: 700, 13: 900 };
  const entries = normalizeSpectrum(spectrum);
  const rms = rmsFromSpectrum(entries);
  let sum = 0;
  for (const entry of entries) {
    const weight = weights[entry.order] ?? entry.order * 60;
    sum += Math.pow(weight * entry.magnitude, 2);
  }
  return rms > 0 ? Math.sqrt(sum) / rms : 0;
}
export function activeFilterRatingAmp(currentSpectrum, maxOrder = 25) {
  const entries = normalizeSpectrum(currentSpectrum);
  let sumSquares = 0;
  for (const entry of entries) {
    if (entry.order > 1 && entry.order <= maxOrder) sumSquares += entry.magnitude * entry.magnitude;
  }
  return Math.sqrt(sumSquares);
}
export function harmonicLossFactor(spectrum, resistanceExponent = 0.5) {
  const entries = normalizeSpectrum(spectrum);
  const fund = fundamentalMagnitude(entries);
  let factor = 0;
  for (const entry of entries) {
    const pu = entry.magnitude / fund;
    factor += pu * pu * Math.pow(entry.order, resistanceExponent);
  }
  return factor;
}
export function interharmonicCheck(spectrum, limitPercent = 0.2) {
  const entries = normalizeSpectrum(spectrum);
  const fund = fundamentalMagnitude(entries);
  const violations = entries.filter((e) => !Number.isInteger(e.order) && 100 * e.magnitude / fund > limitPercent);
  return { ok: violations.length === 0, violations };
}
