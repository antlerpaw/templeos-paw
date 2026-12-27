import { cx, cAdd, cMul, cDiv, cAbs, cSqrt, cSinh, cCosh, cTanh } from './complex.mjs';
import { assertPositive, assertNonNegative, frequencyToOmega } from './units.mjs';
import { conductorResistanceAtTemp, cableResistanceAtTemp } from './catalog.mjs';
export function geometricMeanDistance(spacingsM) {
  if (!Array.isArray(spacingsM) || spacingsM.length === 0) throw new TypeError('spacings required');
  let product = 1;
  for (const d of spacingsM) {
    assertPositive(d, 'spacing');
    product *= d;
  }
  return Math.pow(product, 1 / spacingsM.length);
}
export function bundleGmr(subconductorGmrM, bundleRadiusM, count) {
  assertPositive(subconductorGmrM, 'subconductorGmrM');
  assertNonNegative(bundleRadiusM, 'bundleRadiusM');
  if (!Number.isInteger(count) || count < 1) throw new RangeError('bundle count positive integer');
  if (count === 1) return subconductorGmrM;
  return Math.pow(count * subconductorGmrM * Math.pow(bundleRadiusM, count - 1), 1 / count);
}
export function bundleEquivalentRadius(conductorRadiusM, bundleRadiusM, count) {
  assertPositive(conductorRadiusM, 'conductorRadiusM');
  if (count === 1) return conductorRadiusM;
  return Math.pow(count * conductorRadiusM * Math.pow(bundleRadiusM, count - 1), 1 / count);
}
export function overheadLineParameters(spec) {
  const conductor = spec.conductor;
  const lengthKm = spec.lengthKm ?? 1;
  const tempC = spec.tempC ?? 50;
  const frequencyHz = spec.frequencyHz ?? 50;
  const gmdM = spec.gmdM ?? geometricMeanDistance(spec.spacingsM ?? [5, 5, 10]);
  const bundleCount = spec.bundleCount ?? 1;
  const bundleSpacingM = spec.bundleSpacingM ?? 0.4;
  const bundleRadiusM = bundleCount > 1 ? bundleSpacingM / (2 * Math.sin(Math.PI / bundleCount)) : 0;
  const gmrM = bundleGmr(conductor.gmrMm / 1000, bundleRadiusM, bundleCount);
  const radiusM = bundleEquivalentRadius(conductor.diameterMm / 2000, bundleRadiusM, bundleCount);
  const inductanceHkm = 2e-4 * Math.log(gmdM / gmrM);
  const capacitanceFkm = 2 * Math.PI * 8.8541878128e-12 * 1000 / Math.log(gmdM / radiusM);
  const omega = frequencyToOmega(frequencyHz);
  const rOhmKm = conductorResistanceAtTemp(conductor, tempC) / bundleCount;
  const xOhmKm = omega * inductanceHkm;
  const bMicroSKm = omega * capacitanceFkm * 1e6;
  return {
    rOhmKm,
    xOhmKm,
    bMicroSKm,
    gMicroSKm: spec.gMicroSKm ?? 0,
    inductanceMhKm: inductanceHkm * 1000,
    capacitanceMicroFKm: capacitanceFkm * 1e6,
    gmdM,
    gmrM,
    equivalentRadiusM: radiusM,
    rOhm: rOhmKm * lengthKm,
    xOhm: xOhmKm * lengthKm,
    bSiemens: bMicroSKm * 1e-6 * lengthKm,
    lengthKm,
  };
}
export function cableParameters(spec) {
  const cable = spec.cable;
  const lengthKm = spec.lengthKm ?? 1;
  const tempC = spec.tempC ?? 70;
  const frequencyHz = spec.frequencyHz ?? 50;
  const rOhmKm = cableResistanceAtTemp(cable, tempC);
  const omega = frequencyToOmega(frequencyHz);
  const bMicroSKm = omega * cable.cMicroFkm;
  return {
    rOhmKm,
    xOhmKm: cable.xOhmKm,
    bMicroSKm,
    gMicroSKm: spec.gMicroSKm ?? 0,
    capacitanceMicroFKm: cable.cMicroFkm,
    rOhm: rOhmKm * lengthKm,
    xOhm: cable.xOhmKm * lengthKm,
    bSiemens: bMicroSKm * 1e-6 * lengthKm,
    lengthKm,
  };
}
export function skinDepthM(material, frequencyHz = 50) {
  const resistivity = { Cu: 1.72e-8, Al: 2.82e-8, AlFe: 2.82e-8, steel: 1.4e-7 }[material];
  if (resistivity === undefined) throw new RangeError(`unknown material ${material}`);
  const mu0 = 4 * Math.PI * 1e-7;
  return Math.sqrt(resistivity / (Math.PI * frequencyHz * mu0));
}
export function skinEffectFactor(radiusM, material, frequencyHz = 50) {
  assertPositive(radiusM, 'radiusM');
  const delta = skinDepthM(material, frequencyHz);
  const ratio = radiusM / delta;
  if (ratio < 0.5) return 1 + Math.pow(ratio, 4) / 48;
  return 0.25 + ratio / 2;
}
export function surgeImpedanceOhm(lHkm, cFkm) {
  assertPositive(lHkm, 'lHkm');
  assertPositive(cFkm, 'cFkm');
  return Math.sqrt(lHkm / cFkm);
}
export function surgeImpedanceFromParams(params) {
  const lHkm = params.inductanceMhKm / 1000;
  const cFkm = params.capacitanceMicroFKm * 1e-6;
  return surgeImpedanceOhm(lHkm, cFkm);
}
export function surgeImpedanceLoadingMw(kvLineLine, surgeImpedance) {
  assertPositive(kvLineLine, 'kvLineLine');
  assertPositive(surgeImpedance, 'surgeImpedance');
  return kvLineLine * kvLineLine / surgeImpedance;
}
export function propagationConstant(rOhmKm, xOhmKm, gSiemensKm, bSiemensKm) {
  const z = cx(rOhmKm, xOhmKm);
  const y = cx(gSiemensKm, bSiemensKm);
  return cSqrt(cMul(z, y));
}
export function characteristicImpedance(rOhmKm, xOhmKm, gSiemensKm, bSiemensKm) {
  const z = cx(rOhmKm, xOhmKm);
  const y = cx(gSiemensKm, bSiemensKm);
  return cSqrt(cDiv(z, y));
}
export function abcdShortLine(rOhm, xOhm) {
  return { a: cx(1, 0), b: cx(rOhm, xOhm), c: cx(0, 0), d: cx(1, 0) };
}
export function abcdNominalPi(rOhm, xOhm, bSiemens, gSiemens = 0) {
  const z = cx(rOhm, xOhm);
  const y = cx(gSiemens, bSiemens);
  const zy = cMul(z, y);
  const a = cAdd(cx(1, 0), cMul(zy, cx(0.5, 0)));
  const cParam = cMul(y, cAdd(cx(1, 0), cMul(zy, cx(0.25, 0))));
  return { a, b: z, c: cParam, d: a };
}
export function abcdNominalT(rOhm, xOhm, bSiemens, gSiemens = 0) {
  const z = cx(rOhm, xOhm);
  const y = cx(gSiemens, bSiemens);
  const zy = cMul(z, y);
  const a = cAdd(cx(1, 0), cMul(zy, cx(0.5, 0)));
  const bParam = cMul(z, cAdd(cx(1, 0), cMul(zy, cx(0.25, 0))));
  return { a, b: bParam, c: y, d: a };
}
export function abcdLongLine(paramsPerKm, lengthKm) {
  assertPositive(lengthKm, 'lengthKm');
  const z = cx(paramsPerKm.rOhmKm, paramsPerKm.xOhmKm);
  const y = cx((paramsPerKm.gMicroSKm ?? 0) * 1e-6, paramsPerKm.bMicroSKm * 1e-6);
  const gamma = cSqrt(cMul(z, y));
  const zc = cSqrt(cDiv(z, y));
  const gammaL = cMul(gamma, cx(lengthKm, 0));
  const a = cCosh(gammaL);
  const b = cMul(zc, cSinh(gammaL));
  const cParam = cDiv(cSinh(gammaL), zc);
  return { a, b, c: cParam, d: a, gamma, zc };
}
export function abcdDeterminant(abcd) {
  const ad = cMul(abcd.a, abcd.d);
  const bc = cMul(abcd.b, abcd.c);
  return cx(ad.re - bc.re, ad.im - bc.im);
}
export function equivalentPiFromLongLine(paramsPerKm, lengthKm) {
  const z = cx(paramsPerKm.rOhmKm, paramsPerKm.xOhmKm);
  const y = cx((paramsPerKm.gMicroSKm ?? 0) * 1e-6, paramsPerKm.bMicroSKm * 1e-6);
  const gamma = cSqrt(cMul(z, y));
  const gammaL = cMul(gamma, cx(lengthKm, 0));
  const zSeries = cMul(cMul(z, cx(lengthKm, 0)), cDiv(cSinh(gammaL), gammaL));
  const yShuntTotal = cMul(cMul(y, cx(lengthKm, 0)), cDiv(cTanh(cMul(gammaL, cx(0.5, 0))), cMul(gammaL, cx(0.5, 0))));
  return { zSeries, yShuntTotal, yShuntHalf: cMul(yShuntTotal, cx(0.5, 0)) };
}
export function sendingEnd(abcd, vReceivingPhase, iReceiving) {
  const vs = cAdd(cMul(abcd.a, vReceivingPhase), cMul(abcd.b, iReceiving));
  const is = cAdd(cMul(abcd.c, vReceivingPhase), cMul(abcd.d, iReceiving));
  return { vs, is };
}
export function receivingEnd(abcd, vSendingPhase, iSending) {
  const det = abcdDeterminant(abcd);
  const vr = cDiv(cAdd(cMul(abcd.d, vSendingPhase), cMul(cx(-1, 0), cMul(abcd.b, iSending))), det);
  const ir = cDiv(cAdd(cMul(cx(-1, 0), cMul(abcd.c, vSendingPhase)), cMul(abcd.a, iSending)), det);
  return { vr, ir };
}
export function voltageRegulationPercent(vNoLoad, vFullLoad) {
  assertPositive(vFullLoad, 'vFullLoad');
  return 100 * (vNoLoad - vFullLoad) / vFullLoad;
}
export function ferrantiRisePercent(bMicroSKm, lengthKm, frequencyHz = 50) {
  const betaApprox = 2 * Math.PI * frequencyHz / 300000;
  const electricalLength = betaApprox * lengthKm;
  const rise = 1 / Math.cos(electricalLength) - 1;
  const charging = bMicroSKm;
  if (charging <= 0) return 0;
  return 100 * rise;
}
export function chargingMvar(kvLineLine, bMicroSKm, lengthKm) {
  assertPositive(kvLineLine, 'kvLineLine');
  return kvLineLine * kvLineLine * bMicroSKm * 1e-6 * lengthKm;
}
export function chargingCurrentAmp(kvLineLine, bMicroSKm, lengthKm) {
  const q = chargingMvar(kvLineLine, bMicroSKm, lengthKm);
  return q * 1000 / (Math.sqrt(3) * kvLineLine);
}
export function lineLossesMw(currentAmp, rOhmPerPhase) {
  assertNonNegative(currentAmp, 'currentAmp');
  assertNonNegative(rOhmPerPhase, 'rOhmPerPhase');
  return 3 * currentAmp * currentAmp * rOhmPerPhase / 1e6;
}
export function lineEfficiencyPercent(pReceivingMw, lossesMw) {
  assertPositive(pReceivingMw, 'pReceivingMw');
  return 100 * pReceivingMw / (pReceivingMw + lossesMw);
}
export function thermalRatingMva(kvLineLine, ampacityA) {
  return Math.sqrt(3) * kvLineLine * ampacityA / 1000;
}
export function sagParabolicM(spanM, massKgM, tensionN) {
  assertPositive(spanM, 'spanM');
  assertPositive(massKgM, 'massKgM');
  assertPositive(tensionN, 'tensionN');
  const weightPerM = massKgM * 9.80665;
  return weightPerM * spanM * spanM / (8 * tensionN);
}
export function sagCatenaryM(spanM, massKgM, tensionN) {
  assertPositive(spanM, 'spanM');
  const weightPerM = massKgM * 9.80665;
  const c = tensionN / weightPerM;
  return c * (Math.cosh(spanM / (2 * c)) - 1);
}
export function conductorLengthWithSagM(spanM, sagM) {
  assertPositive(spanM, 'spanM');
  assertNonNegative(sagM, 'sagM');
  return spanM * (1 + 8 / 3 * Math.pow(sagM / spanM, 2) - 32 / 5 * Math.pow(sagM / spanM, 4));
}
export function rulingSpanM(spansM) {
  if (!Array.isArray(spansM) || spansM.length === 0) throw new TypeError('spans required');
  const numerator = spansM.reduce((s, span) => s + Math.pow(span, 3), 0);
  const denominator = spansM.reduce((s, span) => s + span, 0);
  return Math.sqrt(numerator / denominator);
}
export function windLoadNPerM(diameterMm, windPressurePa) {
  assertPositive(diameterMm, 'diameterMm');
  assertNonNegative(windPressurePa, 'windPressurePa');
  return diameterMm / 1000 * windPressurePa;
}
export function iceLoadKgPerM(diameterMm, iceThicknessMm, iceDensity = 900) {
  assertPositive(diameterMm, 'diameterMm');
  assertNonNegative(iceThicknessMm, 'iceThicknessMm');
  const r = diameterMm / 2000;
  const t = iceThicknessMm / 1000;
  const area = Math.PI * ((r + t) * (r + t) - r * r);
  return area * iceDensity;
}
export function resultantLoadKgPerM(massKgM, diameterMm, windPressurePa, iceThicknessMm = 0) {
  const vertical = massKgM + iceLoadKgPerM(diameterMm, iceThicknessMm);
  const horizontal = windLoadNPerM(diameterMm + 2 * iceThicknessMm, windPressurePa) / 9.80665;
  return Math.hypot(vertical, horizontal);
}
export function coronaCriticalVoltageKv(radiusCm, spacingCm, surfaceFactor = 0.85, airDensityFactor = 1) {
  assertPositive(radiusCm, 'radiusCm');
  assertPositive(spacingCm, 'spacingCm');
  const gradientKvCm = 21.1 * surfaceFactor * airDensityFactor * (1 + 0.301 / Math.sqrt(radiusCm * airDensityFactor));
  return gradientKvCm * radiusCm * Math.log(spacingCm / radiusCm);
}
export function coronaLossKwKm(frequencyHz, vPhaseKv, vCriticalKv, radiusCm, spacingCm, airDensityFactor = 1) {
  if (vPhaseKv <= vCriticalKv) return 0;
  const factor = 241e-5 * (frequencyHz + 25) / airDensityFactor;
  return factor * Math.sqrt(radiusCm / spacingCm) * Math.pow(vPhaseKv - vCriticalKv, 2);
}
export function earthReturnDepthM(resistivityOhmM, frequencyHz = 50) {
  assertPositive(resistivityOhmM, 'resistivityOhmM');
  return 658 * Math.sqrt(resistivityOhmM / frequencyHz);
}
export function zeroSequenceLineApprox(positiveParams, earthResistivity = 100, frequencyHz = 50) {
  const depth = earthReturnDepthM(earthResistivity, frequencyHz);
  const earthResistance = Math.PI * Math.PI * frequencyHz * 1e-4;
  const r0 = positiveParams.rOhmKm + 3 * earthResistance;
  const x0 = positiveParams.xOhmKm + 0.45 + 0.15 * Math.log10(depth / 100);
  const b0 = positiveParams.bMicroSKm * 0.65;
  return { r0OhmKm: r0, x0OhmKm: x0, b0MicroSKm: b0, earthReturnDepthM: depth };
}
export function sequenceImpedancesFromPhase(zSelf, zMutual) {
  const z1 = cx(zSelf.re - zMutual.re, zSelf.im - zMutual.im);
  const z0 = cx(zSelf.re + 2 * zMutual.re, zSelf.im + 2 * zMutual.im);
  return { z0, z1, z2: z1 };
}
export function mutualInductanceReactanceOhmKm(gmdM, frequencyHz = 50) {
  assertPositive(gmdM, 'gmdM');
  const inductance = 2e-4 * Math.log(1000 / gmdM);
  return frequencyToOmega(frequencyHz) * inductance;
}
export function ampacityTemperatureCorrection(ampacityRefA, ambientC, maxConductorC = 75, refAmbientC = 30) {
  if (ambientC >= maxConductorC) return 0;
  return ampacityRefA * Math.sqrt((maxConductorC - ambientC) / (maxConductorC - refAmbientC));
}
export function economicConductorAreaMm2(currentAmp, loadFactor, energyPricePerMwh, material = 'Al') {
  assertPositive(currentAmp, 'currentAmp');
  const resistivity = material === 'Cu' ? 0.0175 : 0.0282;
  const hours = 8760;
  const lossFactor = 0.3 * loadFactor + 0.7 * loadFactor * loadFactor;
  const annualLossCostPerOhmKm = 3 * currentAmp * currentAmp * lossFactor * hours / 1e6 * energyPricePerMwh;
  const capitalPerMm2Km = material === 'Cu' ? 9000 : 3500;
  const annuity = 0.1;
  const area = Math.sqrt(annualLossCostPerOhmKm * resistivity / (capitalPerMm2Km * annuity));
  return area;
}
export function voltageDropLinePercent(pMw, qMvar, rOhm, xOhm, kvLineLine) {
  const longitudinalKv = (pMw * rOhm + qMvar * xOhm) / kvLineLine;
  const transverseKv = (pMw * xOhm - qMvar * rOhm) / kvLineLine;
  const magnitudeKv = Math.hypot(kvLineLine - longitudinalKv, transverseKv);
  return { dropPercent: 100 * (kvLineLine - magnitudeKv) / kvLineLine, angleDeg: Math.atan2(transverseKv, kvLineLine - longitudinalKv) * 180 / Math.PI, receivingKv: magnitudeKv };
}
export function maxTransferMw(vSendingPu, vReceivingPu, xPu, angleLimitDeg = 35) {
  assertPositive(xPu, 'xPu');
  const angle = angleLimitDeg * Math.PI / 180;
  return vSendingPu * vReceivingPu * Math.sin(angle) / xPu;
}
export function stabilityLimitMw(vSendingPu, vReceivingPu, xPu) {
  assertPositive(xPu, 'xPu');
  return vSendingPu * vReceivingPu / xPu;
}
export function seriesCompensationDegree(xCapacitorOhm, xLineOhm) {
  assertPositive(xLineOhm, 'xLineOhm');
  return 100 * xCapacitorOhm / xLineOhm;
}
export function compensatedReactanceOhm(xLineOhm, degreePercent) {
  return xLineOhm * (1 - degreePercent / 100);
}
export function shuntCompensationForCharging(kvLineLine, bMicroSKm, lengthKm, degree = 0.7) {
  const charging = chargingMvar(kvLineLine, bMicroSKm, lengthKm);
  return { chargingMvar: charging, reactorMvar: charging * degree, residualMvar: charging * (1 - degree) };
}
