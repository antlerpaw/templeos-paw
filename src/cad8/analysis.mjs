import { assertFinite, clamp } from './units.mjs';
import { index, cellVolume, boundaryFacesOfCell, cellCenter } from './grid.mjs';
import { resolveBoundary, boundaryConductance, faceArea, faceDistance } from './boundary.mjs';
import { buildSystem } from './solvers.mjs';
export function temperatureStats(grid) {
let min = Infinity;
let max = -Infinity;
let minIndex = 0;
let maxIndex = 0;
let sum = 0;
for (let idx = 0; idx < grid.n; idx++) {
const t = grid.temperature[idx];
sum += t;
if (t < min) {
min = t;
minIndex = idx;
}
if (t > max) {
max = t;
maxIndex = idx;
}
}
const mean = sum / grid.n;
let variance = 0;
for (let idx = 0; idx < grid.n; idx++) {
variance += (grid.temperature[idx] - mean) ** 2;
}
variance /= grid.n;
const sorted = Float64Array.from(grid.temperature).sort();
const percentile = (p) => sorted[clamp(Math.floor(p * (sorted.length - 1)), 0, sorted.length - 1)];
return {
min,
max,
mean,
stdDev: Math.sqrt(variance),
range: max - min,
minIndex,
maxIndex,
median: percentile(0.5),
p10: percentile(0.1),
p90: percentile(0.9),
p99: percentile(0.99),
};
}
export function histogram(grid, bins = 10) {
const stats = temperatureStats(grid);
const width = stats.range === 0 ? 1 : stats.range / bins;
const counts = new Array(bins).fill(0);
for (let idx = 0; idx < grid.n; idx++) {
const bin = clamp(Math.floor((grid.temperature[idx] - stats.min) / width), 0, bins - 1);
counts[bin]++;
}
return counts.map((count, i) => ({
bin: i,
lower: stats.min + i * width,
upper: stats.min + (i + 1) * width,
count,
fraction: count / grid.n,
}));
}
export function totalThermalEnergy(grid, referenceTemperature = 0) {
const volume = cellVolume(grid);
let energy = 0;
for (let idx = 0; idx < grid.n; idx++) {
energy += grid.density[idx] * grid.specificHeat[idx] * volume
* (grid.temperature[idx] - referenceTemperature);
}
return energy;
}
export function boundaryHeatRates(grid) {
const rates = {
west: 0,
east: 0,
south: 0,
north: 0,
bottom: 0,
top: 0,
total: 0,
};
for (let k = 0; k < grid.nz; k++) {
for (let j = 0; j < grid.ny; j++) {
for (let i = 0; i < grid.nx; i++) {
const idx = index(grid, i, j, k);
const center = cellCenter(grid, i, j, k);
for (const face of boundaryFacesOfCell(grid, i, j, k)) {
const bc = resolveBoundary(grid.boundaries[face], {
time: grid.time,
x: center.x,
y: center.y,
z: center.z,
i,
j,
k,
face,
});
const result = boundaryConductance(
bc,
grid.conductivity[idx],
faceArea(grid, face),
faceDistance(grid, face),
grid.temperature[idx],
);
rates[face] += result.power;
rates.total += result.power;
}
}
}
}
return rates;
}
export function energyBalance(grid) {
const system = buildSystem(grid);
let source = 0;
for (let idx = 0; idx < grid.n; idx++) {
source += system.sourcePower[idx];
}
const boundary = boundaryHeatRates(grid);
const net = source + boundary.total;
return {
sourcePower: source,
boundaryPower: boundary.total,
boundaryByFace: boundary,
netPower: net,
balanced: Math.abs(net) < 1e-6 * Math.max(1, Math.abs(source)),
};
}
export function gradientAt(grid, i, j = 0, k = 0) {
const idx = index(grid, i, j, k);
const t = grid.temperature[idx];
let dTdx = 0;
let dTdy = 0;
let dTdz = 0;
if (grid.nx > 1) {
if (i === 0) dTdx = (grid.temperature[index(grid, 1, j, k)] - t) / grid.dx;
else if (i === grid.nx - 1) dTdx = (t - grid.temperature[index(grid, i - 1, j, k)]) / grid.dx;
else dTdx = (grid.temperature[index(grid, i + 1, j, k)] - grid.temperature[index(grid, i - 1, j, k)]) / (2 * grid.dx);
}
if (grid.ny > 1) {
if (j === 0) dTdy = (grid.temperature[index(grid, i, 1, k)] - t) / grid.dy;
else if (j === grid.ny - 1) dTdy = (t - grid.temperature[index(grid, i, j - 1, k)]) / grid.dy;
else dTdy = (grid.temperature[index(grid, i, j + 1, k)] - grid.temperature[index(grid, i, j - 1, k)]) / (2 * grid.dy);
}
if (grid.nz > 1) {
if (k === 0) dTdz = (grid.temperature[index(grid, i, j, 1)] - t) / grid.dz;
else if (k === grid.nz - 1) dTdz = (t - grid.temperature[index(grid, i, j, k - 1)]) / grid.dz;
else dTdz = (grid.temperature[index(grid, i, j, k + 1)] - grid.temperature[index(grid, i, j, k - 1)]) / (2 * grid.dz);
}
const conductivity = grid.conductivity[idx];
return {
dTdx,
dTdy,
dTdz,
magnitude: Math.sqrt(dTdx * dTdx + dTdy * dTdy + dTdz * dTdz),
fluxX: -conductivity * dTdx,
fluxY: -conductivity * dTdy,
fluxZ: -conductivity * dTdz,
};
}
export function maxGradient(grid) {
let best = null;
for (let k = 0; k < grid.nz; k++) {
for (let j = 0; j < grid.ny; j++) {
for (let i = 0; i < grid.nx; i++) {
const gradient = gradientAt(grid, i, j, k);
if (!best || gradient.magnitude > best.magnitude) {
best = { i, j, k, ...gradient };
}
}
}
}
return best;
}
export function hotspots(grid, threshold = null, limit = 10) {
const stats = temperatureStats(grid);
const cutoff = threshold ?? (stats.mean + 2 * stats.stdDev);
const spots = [];
for (let k = 0; k < grid.nz; k++) {
for (let j = 0; j < grid.ny; j++) {
for (let i = 0; i < grid.nx; i++) {
const idx = index(grid, i, j, k);
const t = grid.temperature[idx];
if (t < cutoff) continue;
let isLocalMax = true;
const neighbours = [
[i - 1, j, k],
[i + 1, j, k],
[i, j - 1, k],
[i, j + 1, k],
[i, j, k - 1],
[i, j, k + 1],
];
for (const [ni, nj, nk] of neighbours) {
if (ni < 0 || ni >= grid.nx || nj < 0 || nj >= grid.ny || nk < 0 || nk >= grid.nz) continue;
if (grid.temperature[index(grid, ni, nj, nk)] > t) {
isLocalMax = false;
break;
}
}
if (isLocalMax) {
const center = cellCenter(grid, i, j, k);
spots.push({ i, j, k, x: center.x, y: center.y, z: center.z, temperature: t });
}
}
}
}
spots.sort((a, b) => b.temperature - a.temperature);
return spots.slice(0, limit);
}
export function isothermSegments(grid, level, kLayer = 0) {
assertFinite('level', level);
const segments = [];
const interpolate = (x0, y0, t0, x1, y1, t1) => {
const fraction = t1 === t0 ? 0.5 : (level - t0) / (t1 - t0);
return [x0 + (x1 - x0) * fraction, y0 + (y1 - y0) * fraction];
};
for (let j = 0; j < grid.ny - 1; j++) {
for (let i = 0; i < grid.nx - 1; i++) {
const x0 = (i + 0.5) * grid.dx;
const x1 = (i + 1.5) * grid.dx;
const y0 = (j + 0.5) * grid.dy;
const y1 = (j + 1.5) * grid.dy;
const t00 = grid.temperature[index(grid, i, j, kLayer)];
const t10 = grid.temperature[index(grid, i + 1, j, kLayer)];
const t11 = grid.temperature[index(grid, i + 1, j + 1, kLayer)];
const t01 = grid.temperature[index(grid, i, j + 1, kLayer)];
const points = [];
if ((t00 - level) * (t10 - level) < 0) points.push(interpolate(x0, y0, t00, x1, y0, t10));
if ((t10 - level) * (t11 - level) < 0) points.push(interpolate(x1, y0, t10, x1, y1, t11));
if ((t01 - level) * (t11 - level) < 0) points.push(interpolate(x0, y1, t01, x1, y1, t11));
if ((t00 - level) * (t01 - level) < 0) points.push(interpolate(x0, y0, t00, x0, y1, t01));
if (points.length === 2) {
segments.push({ x1: points[0][0], y1: points[0][1], x2: points[1][0], y2: points[1][1] });
} else if (points.length === 4) {
segments.push({ x1: points[0][0], y1: points[0][1], x2: points[1][0], y2: points[1][1] });
segments.push({ x1: points[2][0], y1: points[2][1], x2: points[3][0], y2: points[3][1] });
}
}
}
return segments;
}
export function areaAboveTemperature(grid, threshold, kLayer = null) {
let cells = 0;
let total = 0;
for (let k = 0; k < grid.nz; k++) {
if (kLayer !== null && k !== kLayer) continue;
for (let j = 0; j < grid.ny; j++) {
for (let i = 0; i < grid.nx; i++) {
total++;
if (grid.temperature[index(grid, i, j, k)] >= threshold) cells++;
}
}
}
return {
cells,
total,
fraction: total ? cells / total : 0,
area: cells * grid.dx * grid.dy,
volume: cells * cellVolume(grid),
};
}
export function thermalResistanceFromField(grid, powerW, tAmbient) {
assertFinite('powerW', powerW);
assertFinite('tAmbient', tAmbient);
if (powerW === 0) return Infinity;
const stats = temperatureStats(grid);
return (stats.max - tAmbient) / powerW;
}
export function uniformityIndex(grid) {
const stats = temperatureStats(grid);
if (stats.mean === 0) return 0;
return 1 - stats.stdDev / Math.abs(stats.mean - 273.15 + 1);
}
export function convergenceHistory(history) {
if (!Array.isArray(history) || history.length === 0) {
return { points: 0, finalMaxChange: null, monotonic: true };
}
let monotonic = true;
for (let i = 1; i < history.length; i++) {
if (history[i].maxChange !== null && history[i - 1].maxChange !== null) {
if (history[i].maxChange > history[i - 1].maxChange * 1.5 + 1e-12) {
monotonic = false;
}
}
}
return {
points: history.length,
finalMaxChange: history[history.length - 1].maxChange,
monotonic,
duration: history[history.length - 1].elapsed ?? history[history.length - 1].time,
};
}
export function compareFields(gridA, gridB) {
if (gridA.n !== gridB.n) {
throw new RangeError('fields must have same cell count');
}
let maxDiff = 0;
let sumSquares = 0;
let sumAbs = 0;
for (let idx = 0; idx < gridA.n; idx++) {
const diff = gridA.temperature[idx] - gridB.temperature[idx];
maxDiff = Math.max(maxDiff, Math.abs(diff));
sumSquares += diff * diff;
sumAbs += Math.abs(diff);
}
return {
maxDifference: maxDiff,
rmsDifference: Math.sqrt(sumSquares / gridA.n),
meanAbsoluteDifference: sumAbs / gridA.n,
};
}
