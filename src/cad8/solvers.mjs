import { assertFinite, assertPositive, thomasSolve } from './units.mjs';
import { index, cellVolume, boundaryFacesOfCell, cellCenter, updateTemperatureDependentProperties } from './grid.mjs';
import { resolveBoundary, boundaryConductance, faceArea, faceDistance } from './boundary.mjs';
import { harmonicMeanK } from './materials.mjs';
export function axisArea(grid, axis) {
if (axis === 'x') return grid.dy * grid.dz;
if (axis === 'y') return grid.dx * grid.dz;
if (axis === 'z') return grid.dx * grid.dy;
throw new RangeError(`unknown axis ${axis}`);
}
export function axisSpacing(grid, axis) {
if (axis === 'x') return grid.dx;
if (axis === 'y') return grid.dy;
if (axis === 'z') return grid.dz;
throw new RangeError(`unknown axis ${axis}`);
}
export function neighbourConductance(grid, idx, neighbourIdx, axis) {
const kFace = harmonicMeanK(grid.conductivity[idx], grid.conductivity[neighbourIdx]);
return kFace * axisArea(grid, axis) / axisSpacing(grid, axis);
}
export function buildSystem(grid, time = grid.time) {
const n = grid.n;
const diag = new Float64Array(n);
const boundaryRhs = new Float64Array(n);
const boundaryPowerExact = new Float64Array(n);
const sourcePower = new Float64Array(n);
const heatCapacity = new Float64Array(n);
const offsets = new Int32Array(n + 1);
const neighbourIndex = [];
const neighbourG = [];
const volume = cellVolume(grid);
let totalBoundaryConductance = 0;
for (let k = 0; k < grid.nz; k++) {
for (let j = 0; j < grid.ny; j++) {
for (let i = 0; i < grid.nx; i++) {
const idx = index(grid, i, j, k);
offsets[idx] = neighbourIndex.length;
heatCapacity[idx] = grid.density[idx] * grid.specificHeat[idx] * volume;
sourcePower[idx] = grid.source[idx] * volume;
let d = 0;
const dirs = [
[i - 1, j, k, 'x'],
[i + 1, j, k, 'x'],
[i, j - 1, k, 'y'],
[i, j + 1, k, 'y'],
[i, j, k - 1, 'z'],
[i, j, k + 1, 'z'],
];
for (const [ni, nj, nk, axis] of dirs) {
if (ni < 0 || ni >= grid.nx || nj < 0 || nj >= grid.ny || nk < 0 || nk >= grid.nz) continue;
const nidx = index(grid, ni, nj, nk);
const g = neighbourConductance(grid, idx, nidx, axis);
neighbourIndex.push(nidx);
neighbourG.push(g);
d += g;
}
const center = cellCenter(grid, i, j, k);
for (const face of boundaryFacesOfCell(grid, i, j, k)) {
const context = { time, x: center.x, y: center.y, z: center.z, i, j, k, face };
const bc = resolveBoundary(grid.boundaries[face], context);
const area = faceArea(grid, face);
const distance = faceDistance(grid, face);
const result = boundaryConductance(bc, grid.conductivity[idx], area, distance, grid.temperature[idx]);
d += result.conductance;
totalBoundaryConductance += result.conductance;
boundaryRhs[idx] += result.conductance * result.referenceTemperature;
if (bc.type === 'neumann') {
boundaryRhs[idx] += result.power;
}
boundaryPowerExact[idx] += result.power;
}
diag[idx] = d;
}
}
}
offsets[n] = neighbourIndex.length;
return {
diag,
boundaryRhs,
boundaryPowerExact,
sourcePower,
heatCapacity,
offsets,
neighbourIndex: Int32Array.from(neighbourIndex),
neighbourG: Float64Array.from(neighbourG),
totalBoundaryConductance,
};
}
export function applyLaplacian(system, temperature, out = new Float64Array(temperature.length)) {
const n = temperature.length;
for (let idx = 0; idx < n; idx++) {
let value = system.diag[idx] * temperature[idx];
for (let p = system.offsets[idx]; p < system.offsets[idx + 1]; p++) {
value -= system.neighbourG[p] * temperature[system.neighbourIndex[p]];
}
out[idx] = value;
}
return out;
}
export function stableTimeStep(grid, safety = 0.9) {
assertPositive('safety', safety);
const system = buildSystem(grid);
let dtMax = Infinity;
for (let idx = 0; idx < grid.n; idx++) {
if (system.diag[idx] > 0) {
const limit = system.heatCapacity[idx] / system.diag[idx];
if (limit < dtMax) dtMax = limit;
}
}
if (!Number.isFinite(dtMax)) return Infinity;
return dtMax * safety;
}
export function explicitStep(grid, dt, options = {}) {
assertPositive('dt', dt);
const safety = options.safety ?? 0.9;
const limit = stableTimeStep(grid, 1);
let substeps = 1;
if (dt > limit) {
if (options.autoSubstep === false) {
throw new RangeError(`explicit dt ${dt} exceeds stability limit ${limit}`);
}
substeps = Math.ceil(dt / (limit * safety));
}
const h = dt / substeps;
for (let s = 0; s < substeps; s++) {
explicitSubstep(grid, h);
}
return { dt, substeps, stabilityLimit: limit };
}
function explicitSubstep(grid, dt) {
const system = buildSystem(grid);
const old = Float64Array.from(grid.temperature);
let maxChange = 0;
for (let idx = 0; idx < grid.n; idx++) {
let power = system.sourcePower[idx] + system.boundaryPowerExact[idx];
for (let p = system.offsets[idx]; p < system.offsets[idx + 1]; p++) {
power += system.neighbourG[p] * (old[system.neighbourIndex[p]] - old[idx]);
}
const change = dt * power / system.heatCapacity[idx];
grid.temperature[idx] = old[idx] + change;
if (Math.abs(change) > maxChange) maxChange = Math.abs(change);
}
grid.time += dt;
grid.stepCount++;
grid.lastMaxChange = maxChange;
return maxChange;
}
export function solveLinearSystem(system, diagExtra, rhs, initial, options = {}) {
const linearMethods = ['cg', 'jacobi', 'sor', 'gs', 'gauss-seidel'];
const method = options.solver ?? (linearMethods.includes(options.method) ? options.method : 'cg');
if (method === 'cg') return solveCG(system, diagExtra, rhs, initial, options);
if (method === 'jacobi') return solveJacobi(system, diagExtra, rhs, initial, options);
if (method === 'gauss-seidel' || method === 'gs') return solveGaussSeidel(system, diagExtra, rhs, initial, options);
if (method === 'sor') return solveSOR(system, diagExtra, rhs, initial, options);
throw new RangeError(`unknown linear solver ${method}`);
}
function residualNorm(system, diagExtra, rhs, x) {
let sum = 0;
let rhsSum = 0;
for (let idx = 0; idx < x.length; idx++) {
let ax = (system.diag[idx] + diagExtra[idx]) * x[idx];
for (let p = system.offsets[idx]; p < system.offsets[idx + 1]; p++) {
ax -= system.neighbourG[p] * x[system.neighbourIndex[p]];
}
const r = rhs[idx] - ax;
sum += r * r;
rhsSum += rhs[idx] * rhs[idx];
}
return Math.sqrt(sum) / Math.max(1, Math.sqrt(rhsSum));
}
export function solveCG(system, diagExtra, rhs, initial, options = {}) {
const tol = options.tolerance ?? 1e-10;
const maxIter = options.maxIterations ?? Math.max(1000, initial.length * 4);
const n = initial.length;
const x = Float64Array.from(initial);
const r = new Float64Array(n);
const z = new Float64Array(n);
const p = new Float64Array(n);
const ap = new Float64Array(n);
const apply = (vec, out) => {
for (let idx = 0; idx < n; idx++) {
let value = (system.diag[idx] + diagExtra[idx]) * vec[idx];
for (let q = system.offsets[idx]; q < system.offsets[idx + 1]; q++) {
value -= system.neighbourG[q] * vec[system.neighbourIndex[q]];
}
out[idx] = value;
}
};
apply(x, ap);
let rz = 0;
for (let idx = 0; idx < n; idx++) {
r[idx] = rhs[idx] - ap[idx];
const preconditioner = system.diag[idx] + diagExtra[idx];
z[idx] = preconditioner !== 0 ? r[idx] / preconditioner : r[idx];
p[idx] = z[idx];
rz += r[idx] * z[idx];
}
let iterations = 0;
let rel = residualNorm(system, diagExtra, rhs, x);
while (rel > tol && iterations < maxIter) {
apply(p, ap);
let pap = 0;
for (let idx = 0; idx < n; idx++) pap += p[idx] * ap[idx];
if (pap === 0) break;
const alpha = rz / pap;
for (let idx = 0; idx < n; idx++) {
x[idx] += alpha * p[idx];
r[idx] -= alpha * ap[idx];
}
let rzNew = 0;
for (let idx = 0; idx < n; idx++) {
const preconditioner = system.diag[idx] + diagExtra[idx];
z[idx] = preconditioner !== 0 ? r[idx] / preconditioner : r[idx];
rzNew += r[idx] * z[idx];
}
const beta = rz === 0 ? 0 : rzNew / rz;
for (let idx = 0; idx < n; idx++) {
p[idx] = z[idx] + beta * p[idx];
}
rz = rzNew;
iterations++;
if (iterations % 20 === 0) {
rel = residualNorm(system, diagExtra, rhs, x);
}
}
rel = residualNorm(system, diagExtra, rhs, x);
return { solution: x, iterations, residual: rel, converged: rel <= Math.max(tol, 1e-12) };
}
export function solveJacobi(system, diagExtra, rhs, initial, options = {}) {
const tol = options.tolerance ?? 1e-10;
const maxIter = options.maxIterations ?? 100000;
let x = Float64Array.from(initial);
let iterations = 0;
let rel = residualNorm(system, diagExtra, rhs, x);
while (rel > tol && iterations < maxIter) {
const next = new Float64Array(x.length);
for (let idx = 0; idx < x.length; idx++) {
let sum = rhs[idx];
for (let p = system.offsets[idx]; p < system.offsets[idx + 1]; p++) {
sum += system.neighbourG[p] * x[system.neighbourIndex[p]];
}
next[idx] = sum / (system.diag[idx] + diagExtra[idx]);
}
x = next;
iterations++;
if (iterations % 50 === 0) rel = residualNorm(system, diagExtra, rhs, x);
}
rel = residualNorm(system, diagExtra, rhs, x);
return { solution: x, iterations, residual: rel, converged: rel <= tol };
}
export function solveGaussSeidel(system, diagExtra, rhs, initial, options = {}) {
return solveSOR(system, diagExtra, rhs, initial, { ...options, omega: 1 });
}
export function solveSOR(system, diagExtra, rhs, initial, options = {}) {
const tol = options.tolerance ?? 1e-10;
const maxIter = options.maxIterations ?? 100000;
const omega = options.omega ?? 1.5;
assertFinite('omega', omega);
if (omega <= 0 || omega >= 2) {
throw new RangeError('omega must be within (0,2)');
}
const x = Float64Array.from(initial);
let iterations = 0;
let rel = residualNorm(system, diagExtra, rhs, x);
while (rel > tol && iterations < maxIter) {
for (let idx = 0; idx < x.length; idx++) {
let sum = rhs[idx];
for (let p = system.offsets[idx]; p < system.offsets[idx + 1]; p++) {
sum += system.neighbourG[p] * x[system.neighbourIndex[p]];
}
const target = sum / (system.diag[idx] + diagExtra[idx]);
x[idx] += omega * (target - x[idx]);
}
iterations++;
if (iterations % 20 === 0) rel = residualNorm(system, diagExtra, rhs, x);
}
rel = residualNorm(system, diagExtra, rhs, x);
return { solution: x, iterations, residual: rel, converged: rel <= tol };
}
export function thetaStep(grid, dt, theta = 1, options = {}) {
assertPositive('dt', dt);
assertFinite('theta', theta);
if (theta < 0 || theta > 1) {
throw new RangeError('theta must be within [0,1]');
}
if (theta === 0) {
return explicitStep(grid, dt, options);
}
const picardIterations = options.picardIterations ?? 1;
let result = null;
const oldTemperature = Float64Array.from(grid.temperature);
for (let picard = 0; picard < picardIterations; picard++) {
const system = buildSystem(grid);
const diagExtra = new Float64Array(grid.n);
const rhs = new Float64Array(grid.n);
const lapOld = applyLaplacian(system, oldTemperature);
for (let idx = 0; idx < grid.n; idx++) {
const capacityRate = system.heatCapacity[idx] / dt;
diagExtra[idx] = capacityRate / theta;
rhs[idx] = (capacityRate * oldTemperature[idx]
- (1 - theta) * lapOld[idx]
+ system.boundaryRhs[idx]
+ system.sourcePower[idx]) / theta;
}
const scaledSystem = scaleSystem(system, 1);
result = solveLinearSystem(scaledSystem, diagExtra, rhs, grid.temperature, options);
grid.temperature.set(result.solution);
}
let maxChange = 0;
for (let idx = 0; idx < grid.n; idx++) {
maxChange = Math.max(maxChange, Math.abs(grid.temperature[idx] - oldTemperature[idx]));
}
grid.time += dt;
grid.stepCount++;
grid.lastMaxChange = maxChange;
return { dt, theta, iterations: result.iterations, residual: result.residual, converged: result.converged, maxChange };
}
function scaleSystem(system, factor) {
if (factor === 1) return system;
const neighbourG = Float64Array.from(system.neighbourG, (v) => v * factor);
const diag = Float64Array.from(system.diag, (v) => v * factor);
return { ...system, neighbourG, diag };
}
export function implicitStep(grid, dt, options = {}) {
return thetaStep(grid, dt, 1, options);
}
export function crankNicolsonStep(grid, dt, options = {}) {
return thetaStep(grid, dt, 0.5, options);
}
export function solveSteady(grid, options = {}) {
const picardIterations = options.picardIterations ?? 3;
let result = null;
for (let picard = 0; picard < picardIterations; picard++) {
const system = buildSystem(grid);
if (system.totalBoundaryConductance === 0) {
let net = 0;
for (let idx = 0; idx < grid.n; idx++) {
net += system.sourcePower[idx] + system.boundaryRhs[idx];
}
if (Math.abs(net) > 1e-12) {
throw new RangeError('no steady state: insulated domain with net heat input');
}
return { iterations: 0, residual: 0, converged: true, note: 'insulated, temperature unchanged' };
}
const rhs = new Float64Array(grid.n);
for (let idx = 0; idx < grid.n; idx++) {
rhs[idx] = system.boundaryRhs[idx] + system.sourcePower[idx];
}
const diagExtra = new Float64Array(grid.n);
result = solveLinearSystem(system, diagExtra, rhs, grid.temperature, options);
grid.temperature.set(result.solution);
}
return { iterations: result.iterations, residual: result.residual, converged: result.converged };
}
const AXIS_FACES = {
x: ['west', 'east'],
y: ['south', 'north'],
z: ['bottom', 'top'],
};
function adiAxisStep(grid, dt, axis, theta) {
const dims = { x: grid.nx, y: grid.ny, z: grid.nz };
const length = dims[axis];
const volume = cellVolume(grid);
const old = Float64Array.from(grid.temperature);
const next = Float64Array.from(grid.temperature);
const lines = [];
if (axis === 'x') {
for (let k = 0; k < grid.nz; k++) for (let j = 0; j < grid.ny; j++) lines.push([0, j, k]);
} else if (axis === 'y') {
for (let k = 0; k < grid.nz; k++) for (let i = 0; i < grid.nx; i++) lines.push([i, 0, k]);
} else {
for (let j = 0; j < grid.ny; j++) for (let i = 0; i < grid.nx; i++) lines.push([i, j, 0]);
}
for (const [baseI, baseJ, baseK] of lines) {
const a = new Float64Array(length);
const b = new Float64Array(length);
const c = new Float64Array(length);
const d = new Float64Array(length);
for (let s = 0; s < length; s++) {
const i = axis === 'x' ? s : baseI;
const j = axis === 'y' ? s : baseJ;
const k = axis === 'z' ? s : baseK;
const idx = index(grid, i, j, k);
const capacity = grid.density[idx] * grid.specificHeat[idx] * volume;
let gLeft = 0;
let gRight = 0;
let boundaryG = 0;
let boundaryRhs = 0;
if (s > 0) {
const nidx = axis === 'x' ? index(grid, i - 1, j, k) : axis === 'y' ? index(grid, i, j - 1, k) : index(grid, i, j, k - 1);
gLeft = neighbourConductance(grid, idx, nidx, axis);
}
if (s < length - 1) {
const nidx = axis === 'x' ? index(grid, i + 1, j, k) : axis === 'y' ? index(grid, i, j + 1, k) : index(grid, i, j, k + 1);
gRight = neighbourConductance(grid, idx, nidx, axis);
}
const center = cellCenter(grid, i, j, k);
for (const face of boundaryFacesOfCell(grid, i, j, k)) {
if (!AXIS_FACES[axis].includes(face)) continue;
const bc = resolveBoundary(grid.boundaries[face], { time: grid.time, x: center.x, y: center.y, z: center.z, i, j, k, face });
const result = boundaryConductance(bc, grid.conductivity[idx], faceArea(grid, face), faceDistance(grid, face), old[idx]);
boundaryG += result.conductance;
boundaryRhs += result.conductance * result.referenceTemperature;
if (bc.type === 'neumann') boundaryRhs += result.power;
}
const diagL = gLeft + gRight + boundaryG;
let explicitPart = -diagL * old[idx] + boundaryRhs;
if (s > 0) {
const nidx = axis === 'x' ? index(grid, i - 1, j, k) : axis === 'y' ? index(grid, i, j - 1, k) : index(grid, i, j, k - 1);
explicitPart += gLeft * old[nidx];
}
if (s < length - 1) {
const nidx = axis === 'x' ? index(grid, i + 1, j, k) : axis === 'y' ? index(grid, i, j + 1, k) : index(grid, i, j, k + 1);
explicitPart += gRight * old[nidx];
}
a[s] = -theta * gLeft;
c[s] = -theta * gRight;
b[s] = capacity / dt + theta * diagL;
d[s] = capacity / dt * old[idx] + (1 - theta) * explicitPart + theta * boundaryRhs + grid.source[idx] * volume / 3;
}
const solved = thomasSolve(a, b, c, d);
for (let s = 0; s < length; s++) {
const i = axis === 'x' ? s : baseI;
const j = axis === 'y' ? s : baseJ;
const k = axis === 'z' ? s : baseK;
next[index(grid, i, j, k)] = solved[s];
}
}
grid.temperature.set(next);
}
export function adiStep(grid, dt, options = {}) {
assertPositive('dt', dt);
const theta = options.theta ?? 0.5;
const method = options.splitting ?? 'strang';
const before = Float64Array.from(grid.temperature);
if (method === 'lie') {
adiAxisStep(grid, dt, 'x', theta);
adiAxisStep(grid, dt, 'y', theta);
adiAxisStep(grid, dt, 'z', theta);
} else if (method === 'strang') {
adiAxisStep(grid, dt / 2, 'x', theta);
adiAxisStep(grid, dt / 2, 'y', theta);
adiAxisStep(grid, dt, 'z', theta);
adiAxisStep(grid, dt / 2, 'y', theta);
adiAxisStep(grid, dt / 2, 'x', theta);
} else {
throw new RangeError(`unknown ADI splitting ${method}`);
}
let maxChange = 0;
for (let idx = 0; idx < grid.n; idx++) {
maxChange = Math.max(maxChange, Math.abs(grid.temperature[idx] - before[idx]));
}
grid.time += dt;
grid.stepCount++;
grid.lastMaxChange = maxChange;
return { dt, theta, splitting: method, maxChange };
}
export function step(grid, dt, options = {}) {
const method = options.method ?? 'explicit';
if (options.temperatureDependent) {
updateTemperatureDependentProperties(grid);
}
if (method === 'explicit') return explicitStep(grid, dt, options);
if (method === 'implicit' || method === 'backward-euler') return implicitStep(grid, dt, options);
if (method === 'crank-nicolson' || method === 'cn') return crankNicolsonStep(grid, dt, options);
if (method === 'theta') return thetaStep(grid, dt, options.theta ?? 0.5, options);
if (method === 'adi') return adiStep(grid, dt, options);
throw new RangeError(`unknown time integration method ${method}`);
}
export function runTransient(grid, options = {}) {
const duration = assertPositive('duration', options.duration ?? 1);
const method = options.method ?? 'explicit';
let dt = options.dt;
if (!dt) {
dt = method === 'explicit' ? stableTimeStep(grid) : duration / 100;
}
assertPositive('dt', dt);
const recordEvery = options.recordEvery ?? 1;
const history = [];
let elapsed = 0;
let stepIndex = 0;
const maxSteps = options.maxSteps ?? 1000000;
while (elapsed < duration - 1e-15 && stepIndex < maxSteps) {
const h = Math.min(dt, duration - elapsed);
if (typeof options.beforeStep === 'function') {
options.beforeStep(grid, grid.time, h);
}
const info = step(grid, h, { ...options, method });
elapsed += h;
stepIndex++;
if (stepIndex % recordEvery === 0 || elapsed >= duration) {
let min = Infinity;
let max = -Infinity;
let sum = 0;
for (let idx = 0; idx < grid.n; idx++) {
const t = grid.temperature[idx];
min = Math.min(min, t);
max = Math.max(max, t);
sum += t;
}
history.push({ time: grid.time, elapsed, min, max, mean: sum / grid.n, maxChange: grid.lastMaxChange ?? info.maxChange ?? null });
}
if (typeof options.onStep === 'function') {
options.onStep(grid, history[history.length - 1], info);
}
}
return { history, steps: stepIndex, dt, duration, finalTime: grid.time };
}
export function iterateToSteady(grid, options = {}) {
const tolerance = options.tolerance ?? 1e-8;
const maxSteps = options.maxSteps ?? 100000;
const method = options.method ?? 'implicit';
let dt = options.dt ?? (method === 'explicit' ? stableTimeStep(grid) : 1);
let steps = 0;
while (steps < maxSteps) {
const before = Float64Array.from(grid.temperature);
step(grid, dt, { ...options, method });
let maxChange = 0;
for (let idx = 0; idx < grid.n; idx++) {
maxChange = Math.max(maxChange, Math.abs(grid.temperature[idx] - before[idx]));
}
steps++;
if (maxChange < tolerance) {
return { steps, maxChange, converged: true, dt };
}
if (options.growDt && method !== 'explicit') {
dt *= 1.2;
}
}
return { steps, maxChange: grid.lastMaxChange, converged: false, dt };
}
export function estimateDiffusionTime(grid, materialAlpha = null) {
let alpha = materialAlpha;
if (!alpha) {
alpha = grid.conductivity[0] / (grid.density[0] * grid.specificHeat[0]);
}
const length = Math.max(grid.lx, grid.ny > 1 ? grid.ly : 0, grid.nz > 1 ? grid.lz : 0);
return length * length / alpha;
}
