import { interpolate, clamp } from './complex.mjs';
import { assertPositive, assertNonNegative } from './units.mjs';
export const CONDUCTORS = [
  { name: 'AFL-6 35', material: 'AlFe', areaMm2: 35, diameterMm: 8.4, rOhmKm20: 0.852, gmrMm: 3.27, ampacityA: 175, massKgKm: 140, breakingKn: 11.4 },
  { name: 'AFL-6 50', material: 'AlFe', areaMm2: 50, diameterMm: 9.6, rOhmKm20: 0.595, gmrMm: 3.74, ampacityA: 215, massKgKm: 195, breakingKn: 16.3 },
  { name: 'AFL-6 70', material: 'AlFe', areaMm2: 70, diameterMm: 11.4, rOhmKm20: 0.443, gmrMm: 4.44, ampacityA: 270, massKgKm: 275, breakingKn: 22.9 },
  { name: 'AFL-6 95', material: 'AlFe', areaMm2: 95, diameterMm: 13.5, rOhmKm20: 0.316, gmrMm: 5.26, ampacityA: 330, massKgKm: 380, breakingKn: 30.5 },
  { name: 'AFL-6 120', material: 'AlFe', areaMm2: 120, diameterMm: 15.2, rOhmKm20: 0.253, gmrMm: 5.92, ampacityA: 390, ampacityNote: 'air', massKgKm: 480, breakingKn: 39.2 },
  { name: 'AFL-6 185', material: 'AlFe', areaMm2: 185, diameterMm: 18.9, rOhmKm20: 0.164, gmrMm: 7.36, ampacityA: 515, massKgKm: 740, breakingKn: 59.7 },
  { name: 'AFL-6 240', material: 'AlFe', areaMm2: 240, diameterMm: 21.7, rOhmKm20: 0.125, gmrMm: 8.45, ampacityA: 610, massKgKm: 970, breakingKn: 76.4 },
  { name: 'AFL-6 300', material: 'AlFe', areaMm2: 300, diameterMm: 24.5, rOhmKm20: 0.1, gmrMm: 9.54, ampacityA: 700, massKgKm: 1220, breakingKn: 94.8 },
  { name: 'AFL-6 400', material: 'AlFe', areaMm2: 400, diameterMm: 28.0, rOhmKm20: 0.075, gmrMm: 10.9, ampacityA: 830, massKgKm: 1620, breakingKn: 124 },
  { name: 'AFL-6 525', material: 'AlFe', areaMm2: 525, diameterMm: 32.0, rOhmKm20: 0.057, gmrMm: 12.5, ampacityA: 960, massKgKm: 2110, breakingKn: 158 },
  { name: 'AAAC 70', material: 'AlMgSi', areaMm2: 70, diameterMm: 10.5, rOhmKm20: 0.443, gmrMm: 4.08, ampacityA: 255, massKgKm: 190, breakingKn: 20.8 },
  { name: 'AAAC 120', material: 'AlMgSi', areaMm2: 120, diameterMm: 14.0, rOhmKm20: 0.253, gmrMm: 5.45, ampacityA: 370, massKgKm: 330, breakingKn: 35.4 },
  { name: 'AAAC 240', material: 'AlMgSi', areaMm2: 240, diameterMm: 20.0, rOhmKm20: 0.125, gmrMm: 7.79, ampacityA: 580, massKgKm: 660, breakingKn: 70.5 },
  { name: 'Cu 50', material: 'Cu', areaMm2: 50, diameterMm: 9.0, rOhmKm20: 0.387, gmrMm: 3.5, ampacityA: 300, massKgKm: 445, breakingKn: 19.5 },
  { name: 'Cu 95', material: 'Cu', areaMm2: 95, diameterMm: 12.6, rOhmKm20: 0.193, gmrMm: 4.91, ampacityA: 440, massKgKm: 845, breakingKn: 36.8 },
];
export const CABLES = [
  { name: 'YAKXS 4x35', material: 'Al', areaMm2: 35, insulation: 'XLPE', kv: 1, rOhmKm20: 0.868, xOhmKm: 0.08, cMicroFkm: 0.28, ampacityGroundA: 115, ampacityAirA: 130 },
  { name: 'YAKXS 4x70', material: 'Al', areaMm2: 70, insulation: 'XLPE', kv: 1, rOhmKm20: 0.443, xOhmKm: 0.075, cMicroFkm: 0.36, ampacityGroundA: 165, ampacityAirA: 195 },
  { name: 'YAKXS 4x120', material: 'Al', areaMm2: 120, insulation: 'XLPE', kv: 1, rOhmKm20: 0.253, xOhmKm: 0.072, cMicroFkm: 0.45, ampacityGroundA: 220, ampacityAirA: 270 },
  { name: 'YAKXS 4x240', material: 'Al', areaMm2: 240, insulation: 'XLPE', kv: 1, rOhmKm20: 0.125, xOhmKm: 0.068, cMicroFkm: 0.58, ampacityGroundA: 320, ampacityAirA: 415 },
  { name: 'YKXS 4x35', material: 'Cu', areaMm2: 35, insulation: 'XLPE', kv: 1, rOhmKm20: 0.524, xOhmKm: 0.08, cMicroFkm: 0.3, ampacityGroundA: 145, ampacityAirA: 165 },
  { name: 'YKXS 4x95', material: 'Cu', areaMm2: 95, insulation: 'XLPE', kv: 1, rOhmKm20: 0.193, xOhmKm: 0.073, cMicroFkm: 0.44, ampacityGroundA: 260, ampacityAirA: 315 },
  { name: 'YKXS 4x240', material: 'Cu', areaMm2: 240, insulation: 'XLPE', kv: 1, rOhmKm20: 0.0754, xOhmKm: 0.068, cMicroFkm: 0.6, ampacityGroundA: 415, ampacityAirA: 545 },
  { name: 'XRUHAKXS 1x70 20kV', material: 'Al', areaMm2: 70, insulation: 'XLPE', kv: 20, rOhmKm20: 0.443, xOhmKm: 0.12, cMicroFkm: 0.22, ampacityGroundA: 190, ampacityAirA: 225 },
  { name: 'XRUHAKXS 1x120 20kV', material: 'Al', areaMm2: 120, insulation: 'XLPE', kv: 20, rOhmKm20: 0.253, xOhmKm: 0.11, cMicroFkm: 0.27, ampacityGroundA: 255, ampacityAirA: 310 },
  { name: 'XRUHAKXS 1x240 20kV', material: 'Al', areaMm2: 240, insulation: 'XLPE', kv: 20, rOhmKm20: 0.125, xOhmKm: 0.1, cMicroFkm: 0.35, ampacityGroundA: 380, ampacityAirA: 485 },
  { name: 'XRUHAKXS 1x400 20kV', material: 'Al', areaMm2: 400, insulation: 'XLPE', kv: 20, rOhmKm20: 0.0778, xOhmKm: 0.095, cMicroFkm: 0.43, ampacityGroundA: 500, ampacityAirA: 660 },
  { name: 'YKXS 1x400 110kV', material: 'Cu', areaMm2: 400, insulation: 'XLPE', kv: 110, rOhmKm20: 0.047, xOhmKm: 0.16, cMicroFkm: 0.18, ampacityGroundA: 650, ampacityAirA: 820 },
  { name: 'YKXS 1x800 110kV', material: 'Cu', areaMm2: 800, insulation: 'XLPE', kv: 110, rOhmKm20: 0.0221, xOhmKm: 0.14, cMicroFkm: 0.24, ampacityGroundA: 920, ampacityAirA: 1180 },
  { name: 'YKXS 1x1600 220kV', material: 'Cu', areaMm2: 1600, insulation: 'XLPE', kv: 220, rOhmKm20: 0.0113, xOhmKm: 0.13, cMicroFkm: 0.2, ampacityGroundA: 1300, ampacityAirA: 1700 },
];
export const TRANSFORMERS = [
  { name: 'T 0.25MVA 15/0.4', mva: 0.25, kvHv: 15, kvLv: 0.4, ukPercent: 4, pkKw: 3.25, p0Kw: 0.65, i0Percent: 1.8, vectorGroup: 'Dyn11', cooling: 'ONAN' },
  { name: 'T 0.4MVA 15/0.4', mva: 0.4, kvHv: 15, kvLv: 0.4, ukPercent: 4, pkKw: 4.6, p0Kw: 0.93, i0Percent: 1.6, vectorGroup: 'Dyn11', cooling: 'ONAN' },
  { name: 'T 0.63MVA 15/0.4', mva: 0.63, kvHv: 15, kvLv: 0.4, ukPercent: 4, pkKw: 6.5, p0Kw: 1.3, i0Percent: 1.4, vectorGroup: 'Dyn11', cooling: 'ONAN' },
  { name: 'T 1MVA 15/0.4', mva: 1, kvHv: 15, kvLv: 0.4, ukPercent: 5, pkKw: 9.5, p0Kw: 1.9, i0Percent: 1.2, vectorGroup: 'Dyn11', cooling: 'ONAN' },
  { name: 'T 1.6MVA 15/0.4', mva: 1.6, kvHv: 15, kvLv: 0.4, ukPercent: 6, pkKw: 14, p0Kw: 2.8, i0Percent: 1.0, vectorGroup: 'Dyn11', cooling: 'ONAN' },
  { name: 'T 2.5MVA 15/0.4', mva: 2.5, kvHv: 15, kvLv: 0.4, ukPercent: 6, pkKw: 20, p0Kw: 3.9, i0Percent: 0.9, vectorGroup: 'Dyn11', cooling: 'ONAN' },
  { name: 'T 6.3MVA 110/15', mva: 6.3, kvHv: 110, kvLv: 15, ukPercent: 8, pkKw: 42, p0Kw: 8, i0Percent: 0.6, vectorGroup: 'YNd11', cooling: 'ONAN' },
  { name: 'T 10MVA 110/15', mva: 10, kvHv: 110, kvLv: 15, ukPercent: 9, pkKw: 62, p0Kw: 11, i0Percent: 0.5, vectorGroup: 'YNd11', cooling: 'ONAF' },
  { name: 'T 16MVA 110/20', mva: 16, kvHv: 110, kvLv: 20, ukPercent: 10, pkKw: 90, p0Kw: 15, i0Percent: 0.45, vectorGroup: 'YNd11', cooling: 'ONAF' },
  { name: 'T 25MVA 110/20', mva: 25, kvHv: 110, kvLv: 20, ukPercent: 11, pkKw: 125, p0Kw: 21, i0Percent: 0.4, vectorGroup: 'YNd11', cooling: 'ONAF' },
  { name: 'T 40MVA 110/15', mva: 40, kvHv: 110, kvLv: 15, ukPercent: 12, pkKw: 180, p0Kw: 30, i0Percent: 0.35, vectorGroup: 'YNd11', cooling: 'ONAF' },
  { name: 'T 63MVA 220/110', mva: 63, kvHv: 220, kvLv: 110, ukPercent: 12, pkKw: 240, p0Kw: 45, i0Percent: 0.3, vectorGroup: 'YNyn0', cooling: 'ONAF' },
  { name: 'T 160MVA 220/110', mva: 160, kvHv: 220, kvLv: 110, ukPercent: 13, pkKw: 520, p0Kw: 95, i0Percent: 0.25, vectorGroup: 'YNyn0', cooling: 'ONAF' },
  { name: 'T 250MVA 400/220', mva: 250, kvHv: 400, kvLv: 220, ukPercent: 14, pkKw: 750, p0Kw: 130, i0Percent: 0.2, vectorGroup: 'YNyn0', cooling: 'OFAF' },
  { name: 'T 500MVA 400/110', mva: 500, kvHv: 400, kvLv: 110, ukPercent: 15, pkKw: 1300, p0Kw: 220, i0Percent: 0.15, vectorGroup: 'YNyn0', cooling: 'OFAF' },
];
export const BREAKERS = [
  { name: 'MCB B16', ratedA: 16, breakingKa: 6, kv: 0.4, poles: 3, curve: 'B' },
  { name: 'MCB C32', ratedA: 32, breakingKa: 10, kv: 0.4, poles: 3, curve: 'C' },
  { name: 'MCCB 160A', ratedA: 160, breakingKa: 25, kv: 0.69, poles: 3, curve: 'electronic' },
  { name: 'MCCB 400A', ratedA: 400, breakingKa: 36, kv: 0.69, poles: 3, curve: 'electronic' },
  { name: 'ACB 1600A', ratedA: 1600, breakingKa: 65, kv: 0.69, poles: 3, curve: 'electronic' },
  { name: 'ACB 3200A', ratedA: 3200, breakingKa: 85, kv: 0.69, poles: 3, curve: 'electronic' },
  { name: 'VCB 12kV 630A 25kA', ratedA: 630, breakingKa: 25, kv: 12, poles: 3, curve: 'relay' },
  { name: 'VCB 24kV 1250A 31.5kA', ratedA: 1250, breakingKa: 31.5, kv: 24, poles: 3, curve: 'relay' },
  { name: 'SF6 123kV 2000A 40kA', ratedA: 2000, breakingKa: 40, kv: 123, poles: 3, curve: 'relay' },
  { name: 'SF6 245kV 3150A 50kA', ratedA: 3150, breakingKa: 50, kv: 245, poles: 3, curve: 'relay' },
  { name: 'SF6 420kV 4000A 63kA', ratedA: 4000, breakingKa: 63, kv: 420, poles: 3, curve: 'relay' },
];
export const CT_RATIOS = [50, 75, 100, 150, 200, 250, 300, 400, 500, 600, 750, 800, 1000, 1250, 1500, 2000, 2500, 3000, 4000, 5000];
export const VT_RATIOS_KV = [0.4, 6, 10, 15, 20, 30, 110, 220, 400];
export const STANDARD_VOLTAGES_KV = [0.23, 0.4, 0.69, 3.3, 6, 10, 15, 20, 30, 60, 110, 220, 400, 750];
export const FUSE_RATINGS_A = [2, 4, 6, 10, 16, 20, 25, 32, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630];
export const CAPACITOR_STEPS_KVAR = [5, 7.5, 10, 12.5, 15, 20, 25, 30, 40, 50, 60, 75, 100, 125, 150, 200, 250, 300, 400, 500, 600, 900, 1200];
export const MOTORS = [
  { name: 'M 15kW IE3', kw: 15, kv: 0.4, efficiency: 0.912, pf: 0.84, startCurrentPu: 7.0, startTorquePu: 2.2 },
  { name: 'M 55kW IE3', kw: 55, kv: 0.4, efficiency: 0.942, pf: 0.86, startCurrentPu: 7.2, startTorquePu: 2.4 },
  { name: 'M 160kW IE3', kw: 160, kv: 0.69, efficiency: 0.955, pf: 0.87, startCurrentPu: 7.0, startTorquePu: 2.5 },
  { name: 'M 500kW IE3', kw: 500, kv: 6, efficiency: 0.963, pf: 0.88, startCurrentPu: 6.5, startTorquePu: 2.3 },
  { name: 'M 2000kW', kw: 2000, kv: 6, efficiency: 0.97, pf: 0.89, startCurrentPu: 6.0, startTorquePu: 2.0 },
  { name: 'M 6300kW', kw: 6300, kv: 10, efficiency: 0.975, pf: 0.9, startCurrentPu: 5.5, startTorquePu: 1.8 },
];
export const GENERATORS = [
  { name: 'G 1MVA diesel', mva: 1, kv: 0.4, pf: 0.8, xdPu: 2.2, xdPrimePu: 0.22, xdSubPu: 0.14, hSeconds: 1.2 },
  { name: 'G 10MVA hydro', mva: 10, kv: 6.3, pf: 0.85, xdPu: 1.05, xdPrimePu: 0.3, xdSubPu: 0.2, hSeconds: 3.5 },
  { name: 'G 60MVA steam', mva: 60, kv: 11, pf: 0.85, xdPu: 1.9, xdPrimePu: 0.28, xdSubPu: 0.18, hSeconds: 4.5 },
  { name: 'G 250MVA steam', mva: 250, kv: 15.75, pf: 0.85, xdPu: 2.1, xdPrimePu: 0.3, xdSubPu: 0.19, hSeconds: 5.5 },
  { name: 'G 1200MVA nuclear', mva: 1200, kv: 24, pf: 0.9, xdPu: 2.3, xdPrimePu: 0.32, xdSubPu: 0.2, hSeconds: 6.5 },
  { name: 'PV inverter 1MVA', mva: 1, kv: 0.4, pf: 1, xdPu: 10, xdPrimePu: 5, xdSubPu: 1.2, hSeconds: 0.05 },
  { name: 'Wind DFIG 3MVA', mva: 3, kv: 0.69, pf: 0.95, xdPu: 3, xdPrimePu: 0.6, xdSubPu: 0.35, hSeconds: 0.8 },
];
export const TEMP_COEFF = { Al: 0.00403, Cu: 0.00393, AlFe: 0.00403, AlMgSi: 0.0036 };
export function findConductor(name) {
  const found = CONDUCTORS.find((c) => c.name === name);
  if (!found) throw new RangeError(`unknown conductor ${name}`);
  return { ...found };
}
export function findCable(name) {
  const found = CABLES.find((c) => c.name === name);
  if (!found) throw new RangeError(`unknown cable ${name}`);
  return { ...found };
}
export function findTransformer(name) {
  const found = TRANSFORMERS.find((t) => t.name === name);
  if (!found) throw new RangeError(`unknown transformer ${name}`);
  return { ...found };
}
export function resistanceAtTemp(r20, material, tempC) {
  const alpha = TEMP_COEFF[material];
  if (alpha === undefined) throw new RangeError(`unknown material ${material}`);
  return r20 * (1 + alpha * (tempC - 20));
}
export function conductorResistanceAtTemp(conductor, tempC) {
  return resistanceAtTemp(conductor.rOhmKm20, conductor.material, tempC);
}
export function cableResistanceAtTemp(cable, tempC) {
  return resistanceAtTemp(cable.rOhmKm20, cable.material, tempC);
}
export function selectConductor(requiredAmp, material = null) {
  assertPositive(requiredAmp, 'requiredAmp');
  const pool = CONDUCTORS.filter((c) => material === null || c.material === material);
  const sorted = pool.slice().sort((a, b) => a.ampacityA - b.ampacityA);
  const found = sorted.find((c) => c.ampacityA >= requiredAmp);
  if (!found) throw new RangeError('no conductor large enough');
  return { ...found, marginPercent: 100 * (found.ampacityA - requiredAmp) / requiredAmp };
}
export function selectCable(requiredAmp, options = {}) {
  assertPositive(requiredAmp, 'requiredAmp');
  const kv = options.kv ?? 1;
  const buried = options.buried ?? true;
  const derating = options.derating ?? 1;
  if (derating <= 0 || derating > 1.5) throw new RangeError('derating out of range');
  const pool = CABLES.filter((c) => c.kv >= kv);
  const rated = (c) => (buried ? c.ampacityGroundA : c.ampacityAirA) * derating;
  const sorted = pool.slice().sort((a, b) => rated(a) - rated(b));
  const found = sorted.find((c) => rated(c) >= requiredAmp);
  if (!found) throw new RangeError('no cable large enough');
  return { ...found, deratedAmpacityA: rated(found), marginPercent: 100 * (rated(found) - requiredAmp) / requiredAmp };
}
export function selectTransformer(requiredMva, kvHv = null, kvLv = null) {
  assertPositive(requiredMva, 'requiredMva');
  let pool = TRANSFORMERS.filter((t) => t.mva >= requiredMva);
  if (kvHv !== null) pool = pool.filter((t) => Math.abs(t.kvHv - kvHv) < 0.01);
  if (kvLv !== null) pool = pool.filter((t) => Math.abs(t.kvLv - kvLv) < 0.01);
  pool = pool.slice().sort((a, b) => a.mva - b.mva);
  if (pool.length === 0) throw new RangeError('no transformer matches');
  return { ...pool[0], loadingPercent: 100 * requiredMva / pool[0].mva };
}
export function selectBreaker(loadAmp, faultKa, kv) {
  assertPositive(loadAmp, 'loadAmp');
  assertNonNegative(faultKa, 'faultKa');
  assertPositive(kv, 'kv');
  const pool = BREAKERS.filter((b) => b.ratedA >= loadAmp && b.breakingKa >= faultKa && b.kv >= kv);
  const sorted = pool.slice().sort((a, b) => a.ratedA - b.ratedA || a.breakingKa - b.breakingKa);
  if (sorted.length === 0) throw new RangeError('no breaker matches duty');
  return { ...sorted[0] };
}
export function selectCtRatio(loadAmp, secondaryAmp = 5) {
  assertPositive(loadAmp, 'loadAmp');
  if (secondaryAmp !== 1 && secondaryAmp !== 5) throw new RangeError('CT secondary must be 1 or 5 A');
  const primary = CT_RATIOS.find((r) => r >= loadAmp * 1.2);
  if (!primary) throw new RangeError('load above largest CT');
  return { primaryA: primary, secondaryA: secondaryAmp, ratio: primary / secondaryAmp, loadingPercent: 100 * loadAmp / primary };
}
export function selectFuse(loadAmp, factor = 1.25) {
  assertPositive(loadAmp, 'loadAmp');
  assertPositive(factor, 'factor');
  const rating = FUSE_RATINGS_A.find((r) => r >= loadAmp * factor);
  if (!rating) throw new RangeError('no fuse large enough');
  return { ratingA: rating, requiredA: loadAmp * factor };
}
export function nearestStandardVoltage(kv) {
  assertPositive(kv, 'kv');
  let best = STANDARD_VOLTAGES_KV[0];
  for (const v of STANDARD_VOLTAGES_KV) {
    if (Math.abs(Math.log(v / kv)) < Math.abs(Math.log(best / kv))) best = v;
  }
  return best;
}
export function ambientDeratingFactor(ambientC, maxConductorC = 75, referenceC = 30) {
  if (ambientC >= maxConductorC) return 0;
  const numerator = maxConductorC - ambientC;
  const denominator = maxConductorC - referenceC;
  return Math.sqrt(numerator / denominator);
}
export function groupingDeratingFactor(circuits) {
  if (!Number.isInteger(circuits) || circuits < 1) throw new RangeError('circuits must be positive integer');
  const tableX = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20];
  const tableY = [1, 0.8, 0.7, 0.65, 0.6, 0.57, 0.52, 0.48, 0.45, 0.41, 0.38];
  return interpolate(circuits, tableX, tableY);
}
export function soilThermalDerating(resistivityKmW) {
  assertPositive(resistivityKmW, 'resistivityKmW');
  const xs = [0.5, 1, 1.5, 2, 2.5, 3];
  const ys = [1.28, 1.1, 1, 0.93, 0.88, 0.84];
  return interpolate(clamp(resistivityKmW, 0.5, 3), xs, ys);
}
export function burialDepthDerating(depthM) {
  assertPositive(depthM, 'depthM');
  const xs = [0.5, 0.7, 1, 1.25, 1.5, 2];
  const ys = [1.04, 1, 0.97, 0.95, 0.93, 0.9];
  return interpolate(clamp(depthM, 0.5, 2), xs, ys);
}
export function cableDerating(options = {}) {
  const ambient = ambientDeratingFactor(options.ambientC ?? 20, options.maxConductorC ?? 90, options.referenceC ?? 20);
  const grouping = groupingDeratingFactor(options.circuits ?? 1);
  const soil = soilThermalDerating(options.soilResistivity ?? 1.5);
  const depth = burialDepthDerating(options.depthM ?? 0.7);
  const total = ambient * grouping * soil * depth;
  return { ambient, grouping, soil, depth, total };
}
export function shortCircuitWithstandKa(areaMm2, material, seconds) {
  assertPositive(areaMm2, 'areaMm2');
  assertPositive(seconds, 'seconds');
  const kTable = { Cu: 143, Al: 94, AlFe: 94, AlMgSi: 94 };
  const k = kTable[material];
  if (k === undefined) throw new RangeError(`unknown material ${material}`);
  return k * areaMm2 / Math.sqrt(seconds) / 1000;
}
export function minimumAreaForFault(faultKa, seconds, material) {
  assertPositive(faultKa, 'faultKa');
  assertPositive(seconds, 'seconds');
  const kTable = { Cu: 143, Al: 94, AlFe: 94, AlMgSi: 94 };
  const k = kTable[material];
  if (k === undefined) throw new RangeError(`unknown material ${material}`);
  return faultKa * 1000 * Math.sqrt(seconds) / k;
}
export function motorRatedCurrentAmp(motor) {
  assertPositive(motor.kw, 'motor.kw');
  const inputKw = motor.kw / motor.efficiency;
  return inputKw * 1000 / (Math.sqrt(3) * motor.kv * 1000 * motor.pf);
}
export function motorStartingCurrentAmp(motor) {
  return motorRatedCurrentAmp(motor) * motor.startCurrentPu;
}
export function generatorRatedCurrentAmp(generator) {
  return generator.mva * 1000 / (Math.sqrt(3) * generator.kv);
}
export function catalogSummary() {
  return {
    conductors: CONDUCTORS.length,
    cables: CABLES.length,
    transformers: TRANSFORMERS.length,
    breakers: BREAKERS.length,
    motors: MOTORS.length,
    generators: GENERATORS.length,
    ctRatios: CT_RATIOS.length,
    fuseRatings: FUSE_RATINGS_A.length,
  };
}
