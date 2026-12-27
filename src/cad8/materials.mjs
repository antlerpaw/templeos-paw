import { MATERIALS } from './materials-data.mjs';
import { assertFinite, assertPositive, interpolateTable, clamp } from './units.mjs';
export { MATERIALS };
const ALIASES = {
al: 'aluminium',
aluminum: 'aluminium',
cu: 'copper',
ag: 'silver',
au: 'gold',
fe: 'iron',
si: 'silicon',
steel: 'carbonSteel',
stainless: 'stainless304',
ss304: 'stainless304',
ss316: 'stainless316',
ti: 'titanium',
w: 'tungsten',
glass: 'sodaLimeGlass',
wood: 'woodPine',
tim: 'thermalPaste',
paste: 'thermalPaste',
sic: 'siliconCarbide',
aln: 'aluminiumNitride',
al2o3: 'alumina',
ptfe2: 'ptfe',
};
export function normalizeMaterialName(name) {
const raw = String(name).trim();
if (MATERIALS[raw]) return raw;
const lower = raw.toLowerCase().replace(/[\s_-]+/g, '');
for (const key of Object.keys(MATERIALS)) {
if (key.toLowerCase() === lower) return key;
}
if (ALIASES[raw]) return ALIASES[raw];
if (ALIASES[lower]) return ALIASES[lower];
throw new RangeError(`unknown material ${name}`);
}
export function getMaterial(name) {
if (name && typeof name === 'object') {
return validateMaterial(name);
}
const key = normalizeMaterialName(name);
return { ...MATERIALS[key] };
}
export function hasMaterial(name) {
try {
normalizeMaterialName(name);
return true;
} catch {
return false;
}
}
export function listMaterials(category = null) {
const all = Object.values(MATERIALS).map((m) => ({ ...m }));
if (category === null) return all;
return all.filter((m) => m.category === category);
}
export function materialCategories() {
const set = new Set();
for (const m of Object.values(MATERIALS)) {
set.add(m.category);
}
return [...set].sort();
}
export function validateMaterial(material) {
if (!material || typeof material !== 'object') {
throw new TypeError('material must be an object');
}
const m = { ...material };
m.name = m.name ? String(m.name) : 'custom';
assertPositive('material.k', m.k);
assertPositive('material.rho', m.rho);
assertPositive('material.cp', m.cp);
if (m.emissivity === undefined) m.emissivity = 0.9;
assertFinite('material.emissivity', m.emissivity);
if (m.emissivity < 0 || m.emissivity > 1) {
throw new RangeError('emissivity must be within [0,1]');
}
if (m.meltingK === undefined) m.meltingK = 0;
assertNonNegativeMelting(m.meltingK);
if (m.kx !== undefined) assertPositive('material.kx', m.kx);
if (m.ky !== undefined) assertPositive('material.ky', m.ky);
if (m.kz !== undefined) assertPositive('material.kz', m.kz);
return m;
}
function assertNonNegativeMelting(value) {
assertFinite('material.meltingK', value);
if (value < 0) {
throw new RangeError('meltingK must be >= 0');
}
}
export function createMaterial(spec) {
return validateMaterial(spec);
}
export function thermalDiffusivity(material) {
const m = getMaterial(material);
return m.k / (m.rho * m.cp);
}
export function volumetricHeatCapacity(material) {
const m = getMaterial(material);
return m.rho * m.cp;
}
export function thermalEffusivity(material) {
const m = getMaterial(material);
return Math.sqrt(m.k * m.rho * m.cp);
}
export function thermalResistanceSlab(material, thickness, area) {
const m = getMaterial(material);
assertPositive('thickness', thickness);
assertPositive('area', area);
return thickness / (m.k * area);
}
export function conductionHeatRate(material, area, thickness, tHot, tCold) {
const m = getMaterial(material);
assertPositive('area', area);
assertPositive('thickness', thickness);
assertFinite('tHot', tHot);
assertFinite('tCold', tCold);
return m.k * area * (tHot - tCold) / thickness;
}
const K_TABLES = {
copper: [[100, 482], [200, 413], [300, 401], [400, 393], [600, 379], [800, 366], [1000, 352]],
aluminium: [[100, 302], [200, 255], [300, 237], [400, 240], [600, 231], [800, 218]],
silicon: [[200, 266], [300, 148], [400, 105], [500, 80], [700, 52], [1000, 35]],
carbonSteel: [[200, 60], [300, 50], [400, 46], [600, 38], [800, 30], [1000, 26]],
stainless304: [[200, 13], [300, 16.2], [400, 18], [600, 21], [800, 24], [1000, 27]],
water: [[273, 0.56], [293, 0.60], [313, 0.63], [333, 0.65], [353, 0.67], [373, 0.68]],
air: [[200, 0.018], [250, 0.022], [300, 0.0263], [350, 0.030], [400, 0.0337], [500, 0.0407]],
diamond: [[200, 3000], [300, 2200], [400, 1400], [600, 700], [1000, 350]],
};
const CP_TABLES = {
copper: [[100, 250], [200, 350], [300, 385], [400, 397], [600, 422], [1000, 460]],
aluminium: [[100, 600], [200, 800], [300, 897], [400, 950], [600, 1030], [800, 1120]],
silicon: [[200, 550], [300, 700], [400, 780], [600, 860], [1000, 950]],
water: [[273, 4217], [293, 4182], [313, 4178], [353, 4195], [373, 4216]],
air: [[200, 1002], [300, 1007], [400, 1013], [500, 1030], [700, 1075], [1000, 1151]],
carbonSteel: [[200, 430], [300, 490], [400, 520], [600, 590], [800, 680]],
};
export function conductivityAt(material, temperatureK) {
const m = getMaterial(material);
assertPositive('temperatureK', temperatureK);
if (m.kTable) {
return interpolateTable(m.kTable, temperatureK);
}
if (typeof m.kOfT === 'function') {
return assertPositive('kOfT result', m.kOfT(temperatureK));
}
const table = K_TABLES[m.name];
if (table) {
return interpolateTable(table, temperatureK);
}
return m.k;
}
export function specificHeatAt(material, temperatureK) {
const m = getMaterial(material);
assertPositive('temperatureK', temperatureK);
if (m.cpTable) {
return interpolateTable(m.cpTable, temperatureK);
}
if (typeof m.cpOfT === 'function') {
return assertPositive('cpOfT result', m.cpOfT(temperatureK));
}
const table = CP_TABLES[m.name];
if (table) {
return interpolateTable(table, temperatureK);
}
return m.cp;
}
export function propertiesAt(material, temperatureK) {
const m = getMaterial(material);
const k = conductivityAt(m, temperatureK);
const cp = specificHeatAt(m, temperatureK);
return {
name: m.name,
k,
rho: m.rho,
cp,
emissivity: m.emissivity,
alpha: k / (m.rho * cp),
effusivity: Math.sqrt(k * m.rho * cp),
volumetricHeatCapacity: m.rho * cp,
temperatureK,
};
}
export function harmonicMeanK(k1, k2) {
assertPositive('k1', k1);
assertPositive('k2', k2);
return 2 * k1 * k2 / (k1 + k2);
}
export function arithmeticMeanK(k1, k2) {
assertPositive('k1', k1);
assertPositive('k2', k2);
return 0.5 * (k1 + k2);
}
export function geometricMeanK(k1, k2) {
assertPositive('k1', k1);
assertPositive('k2', k2);
return Math.sqrt(k1 * k2);
}
export function faceConductivity(k1, k2, mode = 'harmonic') {
if (mode === 'harmonic') return harmonicMeanK(k1, k2);
if (mode === 'arithmetic') return arithmeticMeanK(k1, k2);
if (mode === 'geometric') return geometricMeanK(k1, k2);
throw new RangeError(`unknown face conductivity mode ${mode}`);
}
export function mixMaterials(entries) {
if (!Array.isArray(entries) || entries.length === 0) {
throw new RangeError('mixMaterials needs entries');
}
let totalFraction = 0;
for (const e of entries) {
assertPositive('fraction', e.fraction);
totalFraction += e.fraction;
}
let rho = 0;
let rhoCp = 0;
let kParallel = 0;
let invKSeries = 0;
let emissivity = 0;
for (const e of entries) {
const m = getMaterial(e.material);
const f = e.fraction / totalFraction;
rho += f * m.rho;
rhoCp += f * m.rho * m.cp;
kParallel += f * m.k;
invKSeries += f / m.k;
emissivity += f * m.emissivity;
}
const kSeries = 1 / invKSeries;
return validateMaterial({
name: 'mixture',
k: Math.sqrt(kParallel * kSeries),
kParallel,
kSeries,
rho,
cp: rhoCp / rho,
emissivity: clamp(emissivity, 0, 1),
category: 'mixture',
});
}
export function hashinShtrikmanBounds(entries) {
if (!Array.isArray(entries) || entries.length !== 2) {
throw new RangeError('hashinShtrikmanBounds needs exactly two phases');
}
const m1 = getMaterial(entries[0].material);
const m2 = getMaterial(entries[1].material);
const total = entries[0].fraction + entries[1].fraction;
const f1 = entries[0].fraction / total;
const f2 = entries[1].fraction / total;
const kLowPhase = Math.min(m1.k, m2.k);
const kHighPhase = Math.max(m1.k, m2.k);
const fLow = m1.k <= m2.k ? f1 : f2;
const fHigh = 1 - fLow;
const lower = kLowPhase + fHigh / (1 / (kHighPhase - kLowPhase) + fLow / (3 * kLowPhase));
const upper = kHighPhase + fLow / (1 / (kLowPhase - kHighPhase) + fHigh / (3 * kHighPhase));
return { lower, upper };
}
export function maxwellGarnett(matrix, inclusion, inclusionFraction) {
const km = getMaterial(matrix).k;
const ki = getMaterial(inclusion).k;
assertFinite('inclusionFraction', inclusionFraction);
if (inclusionFraction < 0 || inclusionFraction > 1) {
throw new RangeError('inclusionFraction must be within [0,1]');
}
const f = inclusionFraction;
const numerator = ki + 2 * km + 2 * f * (ki - km);
const denominator = ki + 2 * km - f * (ki - km);
return km * numerator / denominator;
}
export function anisotropicMaterial(material, kx, ky, kz) {
const m = getMaterial(material);
assertPositive('kx', kx);
assertPositive('ky', ky);
assertPositive('kz', kz);
return validateMaterial({ ...m, kx, ky, kz, k: Math.cbrt(kx * ky * kz) });
}
export function rotateConductivity2D(kx, ky, angleRad) {
assertPositive('kx', kx);
assertPositive('ky', ky);
assertFinite('angleRad', angleRad);
const c = Math.cos(angleRad);
const s = Math.sin(angleRad);
const kxx = kx * c * c + ky * s * s;
const kyy = kx * s * s + ky * c * c;
const kxy = (kx - ky) * s * c;
return { kxx, kyy, kxy, kyx: kxy };
}
export function rankMaterialsBy(property, category = null) {
const allowed = ['k', 'rho', 'cp', 'emissivity', 'meltingK'];
if (!allowed.includes(property)) {
throw new RangeError(`cannot rank by ${property}`);
}
return listMaterials(category).sort((a, b) => b[property] - a[property]);
}
export function bestConductors(count = 5, category = null) {
return rankMaterialsBy('k', category).slice(0, count);
}
export function bestInsulators(count = 5) {
return listMaterials().sort((a, b) => a.k - b.k).slice(0, count);
}
export function isMolten(material, temperatureK) {
const m = getMaterial(material);
assertFinite('temperatureK', temperatureK);
return m.meltingK > 0 && temperatureK >= m.meltingK;
}
export function safetyMarginK(material, temperatureK) {
const m = getMaterial(material);
assertFinite('temperatureK', temperatureK);
if (m.meltingK === 0) return Infinity;
return m.meltingK - temperatureK;
}
export function contactResistance(pressurePa, roughnessUm = 1) {
assertPositive('pressurePa', pressurePa);
assertPositive('roughnessUm', roughnessUm);
const reference = 2.5e-4 * roughnessUm;
const scaled = reference * Math.pow(1e5 / pressurePa, 0.5);
return clamp(scaled, 1e-6, 1e-2);
}
export function interfaceConductance(material, thickness, contactR = 0) {
const m = getMaterial(material);
assertPositive('thickness', thickness);
assertFinite('contactR', contactR);
if (contactR < 0) throw new RangeError('contactR must be >= 0');
const totalR = thickness / m.k + contactR;
return 1 / totalR;
}
