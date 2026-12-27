export const SIGMA = 5.670374419e-8;
export const R_GAS = 8.314462618;
export const GRAVITY = 9.80665;
export const ABS_ZERO_C = -273.15;
export function assertFinite(name, value) {
if (typeof value !== 'number' || !Number.isFinite(value)) {
throw new TypeError(`${name} must be a finite number, got ${value}`);
}
return value;
}
export function assertPositive(name, value) {
assertFinite(name, value);
if (value <= 0) {
throw new RangeError(`${name} must be > 0, got ${value}`);
}
return value;
}
export function assertNonNegative(name, value) {
assertFinite(name, value);
if (value < 0) {
throw new RangeError(`${name} must be >= 0, got ${value}`);
}
return value;
}
export function assertInteger(name, value, min = 1) {
if (!Number.isInteger(value) || value < min) {
throw new RangeError(`${name} must be an integer >= ${min}, got ${value}`);
}
return value;
}
export function clamp(value, lo, hi) {
assertFinite('value', value);
assertFinite('lo', lo);
assertFinite('hi', hi);
if (lo > hi) {
throw new RangeError('clamp lo must be <= hi');
}
return Math.min(hi, Math.max(lo, value));
}
export function lerp(a, b, t) {
return a + (b - a) * t;
}
export function celsiusToKelvin(c) {
assertFinite('celsius', c);
return c + 273.15;
}
export function kelvinToCelsius(k) {
assertFinite('kelvin', k);
return k - 273.15;
}
export function fahrenheitToKelvin(f) {
assertFinite('fahrenheit', f);
return (f - 32) * 5 / 9 + 273.15;
}
export function kelvinToFahrenheit(k) {
assertFinite('kelvin', k);
return (k - 273.15) * 9 / 5 + 32;
}
export function celsiusToFahrenheit(c) {
assertFinite('celsius', c);
return c * 9 / 5 + 32;
}
export function fahrenheitToCelsius(f) {
assertFinite('fahrenheit', f);
return (f - 32) * 5 / 9;
}
export function convertTemperature(value, from, to) {
const f = String(from).toLowerCase();
const t = String(to).toLowerCase();
let kelvin;
if (f === 'k' || f === 'kelvin') kelvin = assertFinite('value', value);
else if (f === 'c' || f === 'celsius') kelvin = celsiusToKelvin(value);
else if (f === 'f' || f === 'fahrenheit') kelvin = fahrenheitToKelvin(value);
else if (f === 'r' || f === 'rankine') kelvin = value * 5 / 9;
else throw new RangeError(`unknown temperature unit ${from}`);
if (t === 'k' || t === 'kelvin') return kelvin;
if (t === 'c' || t === 'celsius') return kelvinToCelsius(kelvin);
if (t === 'f' || t === 'fahrenheit') return kelvinToFahrenheit(kelvin);
if (t === 'r' || t === 'rankine') return kelvin * 9 / 5;
throw new RangeError(`unknown temperature unit ${to}`);
}
const LENGTH_TO_M = {
m: 1,
metre: 1,
meter: 1,
mm: 1e-3,
millimetre: 1e-3,
millimeter: 1e-3,
cm: 1e-2,
centimetre: 1e-2,
centimeter: 1e-2,
km: 1e3,
um: 1e-6,
micrometre: 1e-6,
micrometer: 1e-6,
nm: 1e-9,
in: 0.0254,
inch: 0.0254,
ft: 0.3048,
foot: 0.3048,
feet: 0.3048,
mil: 2.54e-5,
thou: 2.54e-5,
};
export function lengthToMetres(value, unit) {
assertFinite('value', value);
const factor = LENGTH_TO_M[String(unit).toLowerCase()];
if (factor === undefined) {
throw new RangeError(`unknown length unit ${unit}`);
}
return value * factor;
}
export function metresToLength(value, unit) {
assertFinite('value', value);
const factor = LENGTH_TO_M[String(unit).toLowerCase()];
if (factor === undefined) {
throw new RangeError(`unknown length unit ${unit}`);
}
return value / factor;
}
const POWER_TO_W = {
w: 1,
watt: 1,
mw: 1e-3,
kw: 1e3,
mwatt: 1e6,
btu_h: 0.29307107,
btu_per_hour: 0.29307107,
cal_s: 4.184,
kcal_h: 1.163,
hp: 745.699872,
};
export function powerToWatts(value, unit) {
assertFinite('value', value);
const factor = POWER_TO_W[String(unit).toLowerCase()];
if (factor === undefined) {
throw new RangeError(`unknown power unit ${unit}`);
}
return value * factor;
}
export function wattsToPower(value, unit) {
assertFinite('value', value);
const factor = POWER_TO_W[String(unit).toLowerCase()];
if (factor === undefined) {
throw new RangeError(`unknown power unit ${unit}`);
}
return value / factor;
}
const ENERGY_TO_J = {
j: 1,
joule: 1,
kj: 1e3,
mj: 1e6,
wh: 3600,
kwh: 3.6e6,
cal: 4.184,
kcal: 4184,
btu: 1055.05585,
ev: 1.602176634e-19,
};
export function energyToJoules(value, unit) {
assertFinite('value', value);
const factor = ENERGY_TO_J[String(unit).toLowerCase()];
if (factor === undefined) {
throw new RangeError(`unknown energy unit ${unit}`);
}
return value * factor;
}
export function joulesToEnergy(value, unit) {
assertFinite('value', value);
const factor = ENERGY_TO_J[String(unit).toLowerCase()];
if (factor === undefined) {
throw new RangeError(`unknown energy unit ${unit}`);
}
return value / factor;
}
export function heatFluxWm2(powerW, areaM2) {
assertFinite('powerW', powerW);
assertPositive('areaM2', areaM2);
return powerW / areaM2;
}
export function wCm2ToWm2(value) {
return assertFinite('value', value) * 1e4;
}
export function wm2ToWCm2(value) {
return assertFinite('value', value) / 1e4;
}
export function conductivityBtuToSI(value) {
return assertFinite('value', value) * 1.730734666;
}
export function conductivitySIToBtu(value) {
return assertFinite('value', value) / 1.730734666;
}
export function hBtuToSI(value) {
return assertFinite('value', value) * 5.678263337;
}
export function hSIToBtu(value) {
return assertFinite('value', value) / 5.678263337;
}
export function thermalResistanceSIToBtu(value) {
return assertFinite('value', value) * 1.895634;
}
export function thermalResistanceBtuToSI(value) {
return assertFinite('value', value) / 1.895634;
}
export function biotNumber(h, characteristicLength, k) {
assertNonNegative('h', h);
assertPositive('characteristicLength', characteristicLength);
assertPositive('k', k);
return h * characteristicLength / k;
}
export function fourierNumber(alpha, time, characteristicLength) {
assertPositive('alpha', alpha);
assertNonNegative('time', time);
assertPositive('characteristicLength', characteristicLength);
return alpha * time / (characteristicLength * characteristicLength);
}
export function pecletNumber(velocity, length, alpha) {
assertFinite('velocity', velocity);
assertPositive('length', length);
assertPositive('alpha', alpha);
return velocity * length / alpha;
}
export function reynoldsNumber(density, velocity, length, dynamicViscosity) {
assertPositive('density', density);
assertFinite('velocity', velocity);
assertPositive('length', length);
assertPositive('dynamicViscosity', dynamicViscosity);
return density * Math.abs(velocity) * length / dynamicViscosity;
}
export function prandtlNumber(dynamicViscosity, cp, k) {
assertPositive('dynamicViscosity', dynamicViscosity);
assertPositive('cp', cp);
assertPositive('k', k);
return dynamicViscosity * cp / k;
}
export function grashofNumber(beta, deltaT, length, kinematicViscosity, gravity = GRAVITY) {
assertFinite('beta', beta);
assertFinite('deltaT', deltaT);
assertPositive('length', length);
assertPositive('kinematicViscosity', kinematicViscosity);
return gravity * beta * Math.abs(deltaT) * length ** 3 / (kinematicViscosity ** 2);
}
export function rayleighNumber(beta, deltaT, length, kinematicViscosity, alpha, gravity = GRAVITY) {
assertPositive('alpha', alpha);
const gr = grashofNumber(beta, deltaT, length, kinematicViscosity, gravity);
const pr = kinematicViscosity / alpha;
return gr * pr;
}
export function nusseltNumber(h, length, k) {
assertNonNegative('h', h);
assertPositive('length', length);
assertPositive('k', k);
return h * length / k;
}
export function hFromNusselt(nu, length, k) {
assertNonNegative('nu', nu);
assertPositive('length', length);
assertPositive('k', k);
return nu * k / length;
}
export function stefanBoltzmannFlux(emissivity, temperatureK) {
assertFinite('emissivity', emissivity);
assertNonNegative('temperatureK', temperatureK);
return emissivity * SIGMA * temperatureK ** 4;
}
export function netRadiationFlux(emissivity, surfaceK, surroundingsK) {
assertFinite('emissivity', emissivity);
assertNonNegative('surfaceK', surfaceK);
assertNonNegative('surroundingsK', surroundingsK);
return emissivity * SIGMA * (surfaceK ** 4 - surroundingsK ** 4);
}
export function linearizedRadiationH(emissivity, surfaceK, surroundingsK) {
assertFinite('emissivity', emissivity);
assertNonNegative('surfaceK', surfaceK);
assertNonNegative('surroundingsK', surroundingsK);
const sum = surfaceK + surroundingsK;
const squares = surfaceK * surfaceK + surroundingsK * surroundingsK;
return emissivity * SIGMA * sum * squares;
}
export function formatSI(value, unit = '', digits = 4) {
assertFinite('value', value);
assertInteger('digits', digits, 1);
if (value === 0) {
return `0 ${unit}`.trim();
}
const prefixes = [
[1e12, 'T'],
[1e9, 'G'],
[1e6, 'M'],
[1e3, 'k'],
[1, ''],
[1e-3, 'm'],
[1e-6, 'u'],
[1e-9, 'n'],
[1e-12, 'p'],
];
const magnitude = Math.abs(value);
for (const [factor, prefix] of prefixes) {
if (magnitude >= factor) {
const scaled = value / factor;
return `${scaled.toPrecision(digits)} ${prefix}${unit}`.trim();
}
}
return `${value.toExponential(digits - 1)} ${unit}`.trim();
}
export function parseLength(text) {
if (typeof text === 'number') {
return assertFinite('length', text);
}
const match = /^\s*([-+0-9.eE]+)\s*([a-zA-Z]*)\s*$/.exec(String(text));
if (!match) {
throw new RangeError(`cannot parse length ${text}`);
}
const value = Number(match[1]);
const unit = match[2] === '' ? 'm' : match[2];
return lengthToMetres(value, unit);
}
export function parseTemperature(text) {
if (typeof text === 'number') {
return assertFinite('temperature', text);
}
const match = /^\s*([-+0-9.eE]+)\s*°?\s*([KCFR]?)\s*$/i.exec(String(text));
if (!match) {
throw new RangeError(`cannot parse temperature ${text}`);
}
const unit = match[2] === '' ? 'K' : match[2];
return convertTemperature(Number(match[1]), unit, 'K');
}
export function makeRng(seed = 123456789) {
let state = (seed >>> 0) || 1;
function nextUint() {
state ^= state << 13;
state >>>= 0;
state ^= state >> 17;
state ^= state << 5;
state >>>= 0;
return state;
}
function next() {
return nextUint() / 4294967296;
}
function range(lo, hi) {
return lo + (hi - lo) * next();
}
function int(lo, hiInclusive) {
return lo + Math.floor(next() * (hiInclusive - lo + 1));
}
function gaussian(mean = 0, sigma = 1) {
let u = 0;
let v = 0;
while (u === 0) u = next();
while (v === 0) v = next();
const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
return mean + sigma * z;
}
function shuffle(array) {
for (let i = array.length - 1; i > 0; i--) {
const j = Math.floor(next() * (i + 1));
const tmp = array[i];
array[i] = array[j];
array[j] = tmp;
}
return array;
}
function choice(array) {
if (array.length === 0) {
throw new RangeError('choice from empty array');
}
return array[Math.floor(next() * array.length)];
}
return { next, nextUint, range, int, gaussian, shuffle, choice };
}
export function erf(x) {
assertFinite('x', x);
const sign = x < 0 ? -1 : 1;
const ax = Math.abs(x);
const a1 = 0.254829592;
const a2 = -0.284496736;
const a3 = 1.421413741;
const a4 = -1.453152027;
const a5 = 1.061405429;
const p = 0.3275911;
const t = 1 / (1 + p * ax);
const poly = (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t;
const y = 1 - poly * Math.exp(-ax * ax);
return sign * y;
}
export function erfc(x) {
return 1 - erf(x);
}
export function solveQuadratic(a, b, c) {
assertFinite('a', a);
assertFinite('b', b);
assertFinite('c', c);
if (a === 0) {
if (b === 0) return [];
return [-c / b];
}
const disc = b * b - 4 * a * c;
if (disc < 0) return [];
const root = Math.sqrt(disc);
return [(-b - root) / (2 * a), (-b + root) / (2 * a)];
}
export function thomasSolve(a, b, c, d) {
const n = b.length;
assertInteger('n', n, 1);
if (a.length !== n || c.length !== n || d.length !== n) {
throw new RangeError('thomasSolve arrays must have equal length');
}
const cp = new Float64Array(n);
const dp = new Float64Array(n);
let denom = b[0];
if (denom === 0) throw new RangeError('singular tridiagonal system');
cp[0] = c[0] / denom;
dp[0] = d[0] / denom;
for (let i = 1; i < n; i++) {
denom = b[i] - a[i] * cp[i - 1];
if (denom === 0) throw new RangeError('singular tridiagonal system');
cp[i] = i < n - 1 ? c[i] / denom : 0;
dp[i] = (d[i] - a[i] * dp[i - 1]) / denom;
}
const x = new Float64Array(n);
x[n - 1] = dp[n - 1];
for (let i = n - 2; i >= 0; i--) {
x[i] = dp[i] - cp[i] * x[i + 1];
}
return x;
}
export function interpolateTable(table, x) {
if (!Array.isArray(table) || table.length === 0) {
throw new RangeError('interpolateTable needs a non-empty table');
}
assertFinite('x', x);
if (x <= table[0][0]) return table[0][1];
const last = table[table.length - 1];
if (x >= last[0]) return last[1];
let lo = 0;
let hi = table.length - 1;
while (hi - lo > 1) {
const mid = (lo + hi) >> 1;
if (table[mid][0] <= x) lo = mid;
else hi = mid;
}
const x0 = table[lo][0];
const y0 = table[lo][1];
const x1 = table[hi][0];
const y1 = table[hi][1];
if (x1 === x0) return y0;
return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
}
export function derivativeTable(table, x) {
if (!Array.isArray(table) || table.length < 2) {
throw new RangeError('derivativeTable needs at least two points');
}
const span = Math.abs(table[table.length - 1][0] - table[0][0]);
const h = Math.max(span * 1e-6, 1e-9);
return (interpolateTable(table, x + h) - interpolateTable(table, x - h)) / (2 * h);
}
