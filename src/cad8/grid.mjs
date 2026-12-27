import { assertFinite, assertPositive, assertInteger, clamp } from './units.mjs';
import { getMaterial, conductivityAt, specificHeatAt } from './materials.mjs';
import { normalizeBoundaries } from './boundary.mjs';
export function createGrid(options = {}) {
const nx = assertInteger('nx', options.nx ?? 10);
const ny = assertInteger('ny', options.ny ?? 1);
const nz = assertInteger('nz', options.nz ?? 1);
const lx = assertPositive('lx', options.lx ?? 0.1);
const ly = assertPositive('ly', options.ly ?? (ny > 1 ? lx : lx));
const lz = assertPositive('lz', options.lz ?? (nz > 1 ? lx : lx));
const dx = lx / nx;
const dy = ly / ny;
const dz = lz / nz;
const n = nx * ny * nz;
const material = getMaterial(options.material ?? 'aluminium');
const t0 = options.initialTemperature ?? 300;
assertFinite('initialTemperature', t0);
const grid = {
nx,
ny,
nz,
lx,
ly,
lz,
dx,
dy,
dz,
n,
dimension: nz > 1 ? 3 : (ny > 1 ? 2 : 1),
temperature: new Float64Array(n).fill(t0),
conductivity: new Float64Array(n).fill(material.k),
density: new Float64Array(n).fill(material.rho),
specificHeat: new Float64Array(n).fill(material.cp),
source: new Float64Array(n),
materialName: new Array(n).fill(material.name),
boundaries: normalizeBoundaries(options.boundaries ?? {}),
time: 0,
stepCount: 0,
};
if (typeof options.initialTemperature === 'function') {
forEachCell(grid, (i, j, k, idx, x, y, z) => {
grid.temperature[idx] = options.initialTemperature(x, y, z);
});
}
return grid;
}
export function index(grid, i, j = 0, k = 0) {
return (k * grid.ny + j) * grid.nx + i;
}
export function coords(grid, idx) {
const i = idx % grid.nx;
const rest = Math.floor(idx / grid.nx);
const j = rest % grid.ny;
const k = Math.floor(rest / grid.ny);
return { i, j, k };
}
export function cellCenter(grid, i, j = 0, k = 0) {
return {
x: (i + 0.5) * grid.dx,
y: (j + 0.5) * grid.dy,
z: (k + 0.5) * grid.dz,
};
}
export function cellVolume(grid) {
return grid.dx * grid.dy * grid.dz;
}
export function totalVolume(grid) {
return grid.lx * grid.ly * grid.lz;
}
export function forEachCell(grid, fn) {
for (let k = 0; k < grid.nz; k++) {
for (let j = 0; j < grid.ny; j++) {
for (let i = 0; i < grid.nx; i++) {
const idx = index(grid, i, j, k);
const c = cellCenter(grid, i, j, k);
fn(i, j, k, idx, c.x, c.y, c.z);
}
}
}
}
export function cloneGrid(grid) {
const copy = createGrid({
nx: grid.nx,
ny: grid.ny,
nz: grid.nz,
lx: grid.lx,
ly: grid.ly,
lz: grid.lz,
material: 'aluminium',
initialTemperature: 300,
boundaries: grid.boundaries,
});
copy.temperature.set(grid.temperature);
copy.conductivity.set(grid.conductivity);
copy.density.set(grid.density);
copy.specificHeat.set(grid.specificHeat);
copy.source.set(grid.source);
copy.materialName = [...grid.materialName];
copy.time = grid.time;
copy.stepCount = grid.stepCount;
return copy;
}
export function fillTemperature(grid, valueOrFn) {
if (typeof valueOrFn === 'function') {
forEachCell(grid, (i, j, k, idx, x, y, z) => {
grid.temperature[idx] = valueOrFn(x, y, z, i, j, k);
});
} else {
assertFinite('temperature', valueOrFn);
grid.temperature.fill(valueOrFn);
}
return grid;
}
export function setMaterialRegion(grid, material, region = {}) {
const m = getMaterial(material);
const i0 = region.i0 ?? 0;
const i1 = region.i1 ?? grid.nx - 1;
const j0 = region.j0 ?? 0;
const j1 = region.j1 ?? grid.ny - 1;
const k0 = region.k0 ?? 0;
const k1 = region.k1 ?? grid.nz - 1;
let count = 0;
for (let k = Math.max(0, k0); k <= Math.min(grid.nz - 1, k1); k++) {
for (let j = Math.max(0, j0); j <= Math.min(grid.ny - 1, j1); j++) {
for (let i = Math.max(0, i0); i <= Math.min(grid.nx - 1, i1); i++) {
const idx = index(grid, i, j, k);
grid.conductivity[idx] = m.k;
grid.density[idx] = m.rho;
grid.specificHeat[idx] = m.cp;
grid.materialName[idx] = m.name;
count++;
}
}
}
return count;
}
export function setMaterialBox(grid, material, box) {
const i0 = Math.floor(box.x0 / grid.dx);
const i1 = Math.floor(box.x1 / grid.dx);
const j0 = Math.floor((box.y0 ?? 0) / grid.dy);
const j1 = Math.floor((box.y1 ?? grid.ly) / grid.dy);
const k0 = Math.floor((box.z0 ?? 0) / grid.dz);
const k1 = Math.floor((box.z1 ?? grid.lz) / grid.dz);
return setMaterialRegion(grid, material, { i0, i1, j0, j1, k0, k1 });
}
export function setMaterialSphere(grid, material, center, radius) {
assertPositive('radius', radius);
const m = getMaterial(material);
let count = 0;
forEachCell(grid, (i, j, k, idx, x, y, z) => {
const dx = x - center[0];
const dy = y - (center[1] ?? y);
const dz = z - (center[2] ?? z);
if (dx * dx + dy * dy + dz * dz <= radius * radius) {
grid.conductivity[idx] = m.k;
grid.density[idx] = m.rho;
grid.specificHeat[idx] = m.cp;
grid.materialName[idx] = m.name;
count++;
}
});
return count;
}
export function setMaterialCylinder(grid, material, center, radius, axis = 'z') {
assertPositive('radius', radius);
const m = getMaterial(material);
let count = 0;
forEachCell(grid, (i, j, k, idx, x, y, z) => {
let d2;
if (axis === 'z') d2 = (x - center[0]) ** 2 + (y - center[1]) ** 2;
else if (axis === 'y') d2 = (x - center[0]) ** 2 + (z - center[1]) ** 2;
else if (axis === 'x') d2 = (y - center[0]) ** 2 + (z - center[1]) ** 2;
else throw new RangeError(`unknown axis ${axis}`);
if (d2 <= radius * radius) {
grid.conductivity[idx] = m.k;
grid.density[idx] = m.rho;
grid.specificHeat[idx] = m.cp;
grid.materialName[idx] = m.name;
count++;
}
});
return count;
}
export function setMaterialWhere(grid, material, predicate) {
const m = getMaterial(material);
let count = 0;
forEachCell(grid, (i, j, k, idx, x, y, z) => {
if (predicate(x, y, z, i, j, k)) {
grid.conductivity[idx] = m.k;
grid.density[idx] = m.rho;
grid.specificHeat[idx] = m.cp;
grid.materialName[idx] = m.name;
count++;
}
});
return count;
}
export function updateTemperatureDependentProperties(grid) {
for (let idx = 0; idx < grid.n; idx++) {
const name = grid.materialName[idx];
const t = clamp(grid.temperature[idx], 1, 5000);
try {
grid.conductivity[idx] = conductivityAt(name, t);
grid.specificHeat[idx] = specificHeatAt(name, t);
} catch {
continue;
}
}
return grid;
}
export function probe(grid, i, j = 0, k = 0) {
if (i < 0 || i >= grid.nx || j < 0 || j >= grid.ny || k < 0 || k >= grid.nz) {
throw new RangeError(`probe index out of range ${i},${j},${k}`);
}
return grid.temperature[index(grid, i, j, k)];
}
export function sampleBilinear(grid, x, y, k = 0) {
assertFinite('x', x);
assertFinite('y', y);
const fx = clamp(x / grid.dx - 0.5, 0, grid.nx - 1);
const fy = clamp(y / grid.dy - 0.5, 0, grid.ny - 1);
const i0 = Math.floor(fx);
const j0 = Math.floor(fy);
const i1 = Math.min(grid.nx - 1, i0 + 1);
const j1 = Math.min(grid.ny - 1, j0 + 1);
const tx = fx - i0;
const ty = fy - j0;
const t00 = probe(grid, i0, j0, k);
const t10 = probe(grid, i1, j0, k);
const t01 = probe(grid, i0, j1, k);
const t11 = probe(grid, i1, j1, k);
const bottom = t00 + (t10 - t00) * tx;
const top = t01 + (t11 - t01) * tx;
return bottom + (top - bottom) * ty;
}
export function sampleTrilinear(grid, x, y, z) {
assertFinite('z', z);
const fz = clamp(z / grid.dz - 0.5, 0, grid.nz - 1);
const k0 = Math.floor(fz);
const k1 = Math.min(grid.nz - 1, k0 + 1);
const tz = fz - k0;
const lower = sampleBilinear(grid, x, y, k0);
const upper = sampleBilinear(grid, x, y, k1);
return lower + (upper - lower) * tz;
}
export function sliceXY(grid, k = 0) {
const rows = [];
for (let j = grid.ny - 1; j >= 0; j--) {
const row = [];
for (let i = 0; i < grid.nx; i++) {
row.push(grid.temperature[index(grid, i, j, k)]);
}
rows.push(row);
}
return rows;
}
export function sliceXZ(grid, j = 0) {
const rows = [];
for (let k = grid.nz - 1; k >= 0; k--) {
const row = [];
for (let i = 0; i < grid.nx; i++) {
row.push(grid.temperature[index(grid, i, j, k)]);
}
rows.push(row);
}
return rows;
}
export function sliceYZ(grid, i = 0) {
const rows = [];
for (let k = grid.nz - 1; k >= 0; k--) {
const row = [];
for (let j = 0; j < grid.ny; j++) {
row.push(grid.temperature[index(grid, i, j, k)]);
}
rows.push(row);
}
return rows;
}
export function profileX(grid, j = 0, k = 0) {
const out = [];
for (let i = 0; i < grid.nx; i++) {
out.push({ x: (i + 0.5) * grid.dx, temperature: probe(grid, i, j, k) });
}
return out;
}
export function profileY(grid, i = 0, k = 0) {
const out = [];
for (let j = 0; j < grid.ny; j++) {
out.push({ y: (j + 0.5) * grid.dy, temperature: probe(grid, i, j, k) });
}
return out;
}
export function profileZ(grid, i = 0, j = 0) {
const out = [];
for (let k = 0; k < grid.nz; k++) {
out.push({ z: (k + 0.5) * grid.dz, temperature: probe(grid, i, j, k) });
}
return out;
}
export function neighbours(grid, i, j, k) {
const list = [];
if (i > 0) list.push({ face: 'west', i: i - 1, j, k, idx: index(grid, i - 1, j, k) });
if (i < grid.nx - 1) list.push({ face: 'east', i: i + 1, j, k, idx: index(grid, i + 1, j, k) });
if (j > 0) list.push({ face: 'south', i, j: j - 1, k, idx: index(grid, i, j - 1, k) });
if (j < grid.ny - 1) list.push({ face: 'north', i, j: j + 1, k, idx: index(grid, i, j + 1, k) });
if (k > 0) list.push({ face: 'bottom', i, j, k: k - 1, idx: index(grid, i, j, k - 1) });
if (k < grid.nz - 1) list.push({ face: 'top', i, j, k: k + 1, idx: index(grid, i, j, k + 1) });
return list;
}
export function boundaryFacesOfCell(grid, i, j, k) {
const faces = [];
if (i === 0) faces.push('west');
if (i === grid.nx - 1) faces.push('east');
if (j === 0 && grid.ny > 1) faces.push('south');
if (j === grid.ny - 1 && grid.ny > 1) faces.push('north');
if (k === 0 && grid.nz > 1) faces.push('bottom');
if (k === grid.nz - 1 && grid.nz > 1) faces.push('top');
if (grid.ny === 1) {
faces.push('south');
faces.push('north');
}
if (grid.nz === 1) {
faces.push('bottom');
faces.push('top');
}
return faces;
}
export function resampleGrid(grid, nx, ny, nz) {
const next = createGrid({
nx,
ny,
nz,
lx: grid.lx,
ly: grid.ly,
lz: grid.lz,
material: 'aluminium',
boundaries: grid.boundaries,
});
forEachCell(next, (i, j, k, idx, x, y, z) => {
next.temperature[idx] = sampleTrilinear(grid, x, y, z);
const oi = clamp(Math.floor(x / grid.dx), 0, grid.nx - 1);
const oj = clamp(Math.floor(y / grid.dy), 0, grid.ny - 1);
const ok = clamp(Math.floor(z / grid.dz), 0, grid.nz - 1);
const oidx = index(grid, oi, oj, ok);
next.conductivity[idx] = grid.conductivity[oidx];
next.density[idx] = grid.density[oidx];
next.specificHeat[idx] = grid.specificHeat[oidx];
next.source[idx] = grid.source[oidx];
next.materialName[idx] = grid.materialName[oidx];
});
next.time = grid.time;
return next;
}
export function gridSummary(grid) {
let min = Infinity;
let max = -Infinity;
let sum = 0;
for (let idx = 0; idx < grid.n; idx++) {
const t = grid.temperature[idx];
if (t < min) min = t;
if (t > max) max = t;
sum += t;
}
return {
nx: grid.nx,
ny: grid.ny,
nz: grid.nz,
cells: grid.n,
dimension: grid.dimension,
lx: grid.lx,
ly: grid.ly,
lz: grid.lz,
dx: grid.dx,
dy: grid.dy,
dz: grid.dz,
time: grid.time,
stepCount: grid.stepCount,
minTemperature: min,
maxTemperature: max,
meanTemperature: sum / grid.n,
};
}
