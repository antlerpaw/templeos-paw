import { assertFinite, assertPositive, clamp } from './units.mjs';
import { index, cellVolume, forEachCell } from './grid.mjs';
export function clearSources(grid) {
grid.source.fill(0);
return grid;
}
export function totalSourcePower(grid) {
let sum = 0;
const volume = cellVolume(grid);
for (let idx = 0; idx < grid.n; idx++) {
sum += grid.source[idx] * volume;
}
return sum;
}
export function addUniformSource(grid, wattsPerM3) {
assertFinite('wattsPerM3', wattsPerM3);
for (let idx = 0; idx < grid.n; idx++) {
grid.source[idx] += wattsPerM3;
}
return totalSourcePower(grid);
}
export function addPointSource(grid, i, j, k, powerW) {
assertFinite('powerW', powerW);
if (i < 0 || i >= grid.nx || j < 0 || j >= grid.ny || k < 0 || k >= grid.nz) {
throw new RangeError(`point source out of range ${i},${j},${k}`);
}
const idx = index(grid, i, j, k);
grid.source[idx] += powerW / cellVolume(grid);
return idx;
}
export function addPointSourceAt(grid, x, y, z, powerW) {
const i = clamp(Math.floor(x / grid.dx), 0, grid.nx - 1);
const j = clamp(Math.floor(y / grid.dy), 0, grid.ny - 1);
const k = clamp(Math.floor(z / grid.dz), 0, grid.nz - 1);
return addPointSource(grid, i, j, k, powerW);
}
export function addBoxSource(grid, region, powerW) {
assertFinite('powerW', powerW);
const cells = [];
const i0 = Math.max(0, region.i0 ?? 0);
const i1 = Math.min(grid.nx - 1, region.i1 ?? grid.nx - 1);
const j0 = Math.max(0, region.j0 ?? 0);
const j1 = Math.min(grid.ny - 1, region.j1 ?? grid.ny - 1);
const k0 = Math.max(0, region.k0 ?? 0);
const k1 = Math.min(grid.nz - 1, region.k1 ?? grid.nz - 1);
for (let k = k0; k <= k1; k++) {
for (let j = j0; j <= j1; j++) {
for (let i = i0; i <= i1; i++) {
cells.push(index(grid, i, j, k));
}
}
}
if (cells.length === 0) {
throw new RangeError('box source region is empty');
}
const density = powerW / (cells.length * cellVolume(grid));
for (const idx of cells) {
grid.source[idx] += density;
}
return cells.length;
}
export function addBoxSourcePhysical(grid, box, powerW) {
const region = {
i0: Math.floor(box.x0 / grid.dx),
i1: Math.floor(box.x1 / grid.dx),
j0: Math.floor((box.y0 ?? 0) / grid.dy),
j1: Math.floor((box.y1 ?? grid.ly) / grid.dy),
k0: Math.floor((box.z0 ?? 0) / grid.dz),
k1: Math.floor((box.z1 ?? grid.lz) / grid.dz),
};
return addBoxSource(grid, region, powerW);
}
export function addGaussianSource(grid, center, sigma, powerW) {
assertPositive('sigma', sigma);
assertFinite('powerW', powerW);
const weights = new Float64Array(grid.n);
let weightSum = 0;
forEachCell(grid, (i, j, k, idx, x, y, z) => {
const dx = x - center[0];
const dy = grid.ny > 1 ? y - (center[1] ?? y) : 0;
const dz = grid.nz > 1 ? z - (center[2] ?? z) : 0;
const w = Math.exp(-(dx * dx + dy * dy + dz * dz) / (2 * sigma * sigma));
weights[idx] = w;
weightSum += w;
});
if (weightSum === 0) {
throw new RangeError('gaussian source has zero weight on grid');
}
const volume = cellVolume(grid);
for (let idx = 0; idx < grid.n; idx++) {
grid.source[idx] += powerW * weights[idx] / (weightSum * volume);
}
return totalSourcePower(grid);
}
export function addDiscSource(grid, center, radius, powerW, kLayer = 0) {
assertPositive('radius', radius);
assertFinite('powerW', powerW);
const cells = [];
forEachCell(grid, (i, j, k, idx, x, y) => {
if (k !== kLayer) return;
const dx = x - center[0];
const dy = y - center[1];
if (dx * dx + dy * dy <= radius * radius) {
cells.push(idx);
}
});
if (cells.length === 0) {
return addPointSourceAt(grid, center[0], center[1], 0, powerW);
}
const density = powerW / (cells.length * cellVolume(grid));
for (const idx of cells) {
grid.source[idx] += density;
}
return cells.length;
}
export function addLineSource(grid, from, to, powerW, samples = 200) {
assertFinite('powerW', powerW);
if (!Number.isInteger(samples) || samples < 1) {
throw new RangeError('samples must be a positive integer');
}
const perSample = powerW / samples;
for (let s = 0; s < samples; s++) {
const t = samples === 1 ? 0 : s / (samples - 1);
const x = from[0] + (to[0] - from[0]) * t;
const y = (from[1] ?? 0) + ((to[1] ?? 0) - (from[1] ?? 0)) * t;
const z = (from[2] ?? 0) + ((to[2] ?? 0) - (from[2] ?? 0)) * t;
addPointSourceAt(grid, x, y, z, perSample);
}
return totalSourcePower(grid);
}
export function addSourceWhere(grid, predicate, powerW) {
assertFinite('powerW', powerW);
const cells = [];
forEachCell(grid, (i, j, k, idx, x, y, z) => {
if (predicate(x, y, z, i, j, k)) {
cells.push(idx);
}
});
if (cells.length === 0) {
throw new RangeError('source predicate matched no cells');
}
const density = powerW / (cells.length * cellVolume(grid));
for (const idx of cells) {
grid.source[idx] += density;
}
return cells.length;
}
export function scaleSources(grid, factor) {
assertFinite('factor', factor);
for (let idx = 0; idx < grid.n; idx++) {
grid.source[idx] *= factor;
}
return totalSourcePower(grid);
}
export function constantProfile(powerW) {
assertFinite('powerW', powerW);
return () => powerW;
}
export function stepProfile(beforeW, afterW, switchTime) {
assertFinite('beforeW', beforeW);
assertFinite('afterW', afterW);
assertFinite('switchTime', switchTime);
return (time) => (time < switchTime ? beforeW : afterW);
}
export function pulseProfile(peakW, period, dutyCycle, offsetW = 0) {
assertFinite('peakW', peakW);
assertPositive('period', period);
assertFinite('dutyCycle', dutyCycle);
if (dutyCycle < 0 || dutyCycle > 1) {
throw new RangeError('dutyCycle must be within [0,1]');
}
assertFinite('offsetW', offsetW);
return (time) => {
const phase = ((time % period) + period) % period / period;
return offsetW + (phase < dutyCycle ? peakW : 0);
};
}
export function sinusoidalProfile(meanW, amplitudeW, period, phase = 0) {
assertFinite('meanW', meanW);
assertFinite('amplitudeW', amplitudeW);
assertPositive('period', period);
return (time) => meanW + amplitudeW * Math.sin(2 * Math.PI * time / period + phase);
}
export function exponentialProfile(initialW, finalW, timeConstant) {
assertFinite('initialW', initialW);
assertFinite('finalW', finalW);
assertPositive('timeConstant', timeConstant);
return (time) => finalW + (initialW - finalW) * Math.exp(-time / timeConstant);
}
export function rampProfile(startW, rateWPerSecond, capW = Infinity) {
assertFinite('startW', startW);
assertFinite('rateWPerSecond', rateWPerSecond);
return (time) => {
let value = startW + rateWPerSecond * time;
if (rateWPerSecond > 0) value = Math.min(value, capW);
if (rateWPerSecond < 0) value = Math.max(value, capW);
return value;
};
}
export function piecewiseProfile(points) {
if (!Array.isArray(points) || points.length === 0) {
throw new RangeError('piecewiseProfile needs points');
}
const sorted = [...points].sort((a, b) => a[0] - b[0]);
return (time) => {
if (time <= sorted[0][0]) return sorted[0][1];
const last = sorted[sorted.length - 1];
if (time >= last[0]) return last[1];
for (let i = 1; i < sorted.length; i++) {
if (time <= sorted[i][0]) {
const t0 = sorted[i - 1][0];
const v0 = sorted[i - 1][1];
const t1 = sorted[i][0];
const v1 = sorted[i][1];
return v0 + (v1 - v0) * (time - t0) / (t1 - t0);
}
}
return last[1];
};
}
export class HeatSource {
constructor(options = {}) {
this.name = options.name ?? 'source';
this.powerW = options.powerW ?? 1;
assertFinite('powerW', this.powerW);
this.profile = options.profile ?? null;
this.position = options.position ?? null;
this.region = options.region ?? null;
this.sigma = options.sigma ?? null;
}
powerAt(time) {
if (this.profile) return this.profile(time);
return this.powerW;
}
applyTo(grid, time = 0) {
const power = this.powerAt(time);
if (this.sigma && this.position) {
return addGaussianSource(grid, this.position, this.sigma, power);
}
if (this.region) {
return addBoxSource(grid, this.region, power);
}
if (this.position) {
return addPointSourceAt(grid, this.position[0], this.position[1] ?? 0, this.position[2] ?? 0, power);
}
return addUniformSource(grid, power / (grid.lx * grid.ly * grid.lz));
}
}
export function applySources(grid, sources, time = 0) {
clearSources(grid);
let total = 0;
for (const source of sources) {
if (source instanceof HeatSource) {
source.applyTo(grid, time);
total += source.powerAt(time);
} else if (typeof source === 'function') {
source(grid, time);
} else {
throw new TypeError('source must be HeatSource or function');
}
}
return total;
}
export function jouleHeatingPower(currentA, resistanceOhm) {
assertFinite('currentA', currentA);
assertPositive('resistanceOhm', resistanceOhm);
return currentA * currentA * resistanceOhm;
}
export function resistiveHeatingDensity(resistivityOhmM, currentDensityAm2) {
assertPositive('resistivityOhmM', resistivityOhmM);
assertFinite('currentDensityAm2', currentDensityAm2);
return resistivityOhmM * currentDensityAm2 * currentDensityAm2;
}
export function dielectricHeatingDensity(frequencyHz, epsR, tanDelta, fieldVm) {
assertPositive('frequencyHz', frequencyHz);
assertPositive('epsR', epsR);
assertFinite('tanDelta', tanDelta);
assertFinite('fieldVm', fieldVm);
const eps0 = 8.8541878128e-12;
return 2 * Math.PI * frequencyHz * eps0 * epsR * tanDelta * fieldVm * fieldVm;
}
