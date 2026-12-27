import { assertFinite, assertPositive, makeRng } from './units.mjs';
import { createGrid, cloneGrid } from './grid.mjs';
import { clearSources, addPointSource, addBoxSource } from './sources.mjs';
import { solveSteady } from './solvers.mjs';
import { temperatureStats } from './analysis.mjs';
export function evaluatePlacement(baseGrid, placements, options = {}) {
const grid = cloneGrid(baseGrid);
clearSources(grid);
const powerEach = options.powerEach ?? 5;
for (const placement of placements) {
if (placement.region) {
addBoxSource(grid, placement.region, placement.powerW ?? powerEach);
} else {
addPointSource(grid, placement.i, placement.j ?? 0, placement.k ?? 0, placement.powerW ?? powerEach);
}
}
solveSteady(grid, options.solverOptions ?? {});
const stats = temperatureStats(grid);
const objective = objectiveValue(stats, options.objective ?? 'max');
return { grid, stats, objective, placements: placements.map((p) => ({ ...p })) };
}
export function objectiveValue(stats, objective) {
if (objective === 'max') return stats.max;
if (objective === 'mean') return stats.mean;
if (objective === 'stdDev') return stats.stdDev;
if (objective === 'range') return stats.range;
if (objective === 'maxPlusStd') return stats.max + stats.stdDev;
if (typeof objective === 'function') return objective(stats);
throw new RangeError(`unknown objective ${objective}`);
}
function candidateCells(grid, options) {
const cells = [];
const margin = options.margin ?? 0;
const forbidden = new Set((options.forbidden ?? []).map((c) => `${c.i},${c.j ?? 0},${c.k ?? 0}`));
for (let k = 0; k < grid.nz; k++) {
for (let j = margin; j < grid.ny - margin; j++) {
for (let i = margin; i < grid.nx - margin; i++) {
if (forbidden.has(`${i},${j},${k}`)) continue;
if (options.allowed && !options.allowed(i, j, k)) continue;
cells.push({ i, j, k });
}
}
}
return cells;
}
function distanceOk(candidate, placements, minDistance) {
for (const p of placements) {
const dx = candidate.i - p.i;
const dy = candidate.j - (p.j ?? 0);
const dz = candidate.k - (p.k ?? 0);
if (Math.sqrt(dx * dx + dy * dy + dz * dz) < minDistance) {
return false;
}
}
return true;
}
export function greedyPlacement(baseGrid, options = {}) {
const count = options.count ?? 3;
const powerEach = options.powerEach ?? 5;
const minDistance = options.minDistance ?? 1;
const cells = candidateCells(baseGrid, options);
const placements = [];
const history = [];
for (let stepIndex = 0; stepIndex < count; stepIndex++) {
let best = null;
for (const cell of cells) {
if (!distanceOk(cell, placements, minDistance)) continue;
const trial = [...placements, { ...cell, powerW: powerEach }];
const remaining = count - trial.length;
const evaluation = evaluateWithRemaining(baseGrid, trial, remaining, options);
if (!best || evaluation.objective < best.objective) {
best = { cell, objective: evaluation.objective, stats: evaluation.stats };
}
}
if (!best) break;
placements.push({ ...best.cell, powerW: powerEach });
history.push({ step: stepIndex, placement: { ...best.cell }, objective: best.objective });
}
const final = evaluatePlacement(baseGrid, placements, options);
return { placements, objective: final.objective, stats: final.stats, grid: final.grid, history };
}
function evaluateWithRemaining(baseGrid, placements, remaining, options) {
if (remaining === 0) {
return evaluatePlacement(baseGrid, placements, options);
}
const scaled = placements.map((p) => ({
...p,
powerW: (p.powerW ?? options.powerEach ?? 5) * (placements.length + remaining) / placements.length,
}));
return evaluatePlacement(baseGrid, scaled, options);
}
export function localSearchPlacement(baseGrid, initialPlacements, options = {}) {
let placements = initialPlacements.map((p) => ({ ...p }));
let current = evaluatePlacement(baseGrid, placements, options);
const maxIterations = options.maxIterations ?? 50;
const cells = candidateCells(baseGrid, options);
const minDistance = options.minDistance ?? 1;
let iterations = 0;
let improved = true;
while (improved && iterations < maxIterations) {
improved = false;
iterations++;
for (let s = 0; s < placements.length; s++) {
for (const cell of cells) {
const trial = placements.map((p) => ({ ...p }));
trial[s] = { ...cell, powerW: placements[s].powerW ?? options.powerEach ?? 5 };
const others = trial.filter((_, idx) => idx !== s);
if (!distanceOk(cell, others, minDistance)) continue;
const evaluation = evaluatePlacement(baseGrid, trial, options);
if (evaluation.objective < current.objective - 1e-9) {
placements = trial;
current = evaluation;
improved = true;
}
}
}
}
return { placements, objective: current.objective, stats: current.stats, grid: current.grid, iterations };
}
export function simulatedAnnealingPlacement(baseGrid, options = {}) {
const count = options.count ?? 3;
const powerEach = options.powerEach ?? 5;
const minDistance = options.minDistance ?? 1;
const iterations = options.iterations ?? 300;
const rng = makeRng(options.seed ?? 42);
const cells = candidateCells(baseGrid, options);
if (cells.length === 0) throw new RangeError('no candidate cells');
let placements = options.initial ? options.initial.map((p) => ({ ...p })) : [];
while (placements.length < count) {
const cell = rng.choice(cells);
if (distanceOk(cell, placements, minDistance)) {
placements.push({ ...cell, powerW: powerEach });
}
}
let current = evaluatePlacement(baseGrid, placements, options);
let bestPlacements = placements.map((p) => ({ ...p }));
let best = current;
const initialTemperature = options.initialTemperature ?? 5;
const finalTemperature = options.finalTemperature ?? 0.01;
const history = [];
for (let iter = 0; iter < iterations; iter++) {
const fraction = iterations === 1 ? 1 : iter / (iterations - 1);
const temperature = initialTemperature * Math.pow(finalTemperature / initialTemperature, fraction);
const sourceIndex = rng.int(0, count - 1);
const cell = rng.choice(cells);
const trial = placements.map((p) => ({ ...p }));
trial[sourceIndex] = { ...cell, powerW: powerEach };
const others = trial.filter((_, idx) => idx !== sourceIndex);
if (!distanceOk(cell, others, minDistance)) continue;
const evaluation = evaluatePlacement(baseGrid, trial, options);
const delta = evaluation.objective - current.objective;
if (delta < 0 || rng.next() < Math.exp(-delta / Math.max(temperature, 1e-12))) {
placements = trial;
current = evaluation;
if (evaluation.objective < best.objective) {
best = evaluation;
bestPlacements = trial.map((p) => ({ ...p }));
}
}
if (iter % 50 === 0) {
history.push({ iteration: iter, temperature, objective: current.objective, bestObjective: best.objective });
}
}
return {
placements: bestPlacements,
objective: best.objective,
stats: best.stats,
grid: best.grid,
history,
iterations,
};
}
export function optimizePlacement(baseGrid, options = {}) {
const method = options.method ?? 'annealing';
if (method === 'greedy') return greedyPlacement(baseGrid, options);
if (method === 'annealing') return simulatedAnnealingPlacement(baseGrid, options);
if (method === 'greedy+local') {
const greedy = greedyPlacement(baseGrid, options);
return localSearchPlacement(baseGrid, greedy.placements, options);
}
if (method === 'annealing+local') {
const annealed = simulatedAnnealingPlacement(baseGrid, options);
return localSearchPlacement(baseGrid, annealed.placements, options);
}
throw new RangeError(`unknown optimization method ${method}`);
}
export function randomPlacementBaseline(baseGrid, options = {}) {
const rng = makeRng(options.seed ?? 7);
const cells = candidateCells(baseGrid, options);
const count = options.count ?? 3;
const trials = options.trials ?? 20;
let best = null;
for (let trial = 0; trial < trials; trial++) {
const placements = [];
while (placements.length < count) {
const cell = rng.choice(cells);
if (distanceOk(cell, placements, options.minDistance ?? 1)) {
placements.push({ ...cell, powerW: options.powerEach ?? 5 });
}
}
const evaluation = evaluatePlacement(baseGrid, placements, options);
if (!best || evaluation.objective < best.objective) {
best = { placements, objective: evaluation.objective, stats: evaluation.stats };
}
}
return best;
}
export function optimizePowerAllocation(baseGrid, placements, totalPowerW, options = {}) {
assertPositive('totalPowerW', totalPowerW);
const iterations = options.iterations ?? 200;
const rng = makeRng(options.seed ?? 99);
let weights = placements.map(() => 1 / placements.length);
const toPlacements = (w) => placements.map((p, i) => ({ ...p, powerW: w[i] * totalPowerW }));
let current = evaluatePlacement(baseGrid, toPlacements(weights), options);
let bestWeights = [...weights];
for (let iter = 0; iter < iterations; iter++) {
const trialWeights = weights.map((w) => Math.max(0.01, w + rng.gaussian(0, 0.05)));
const sum = trialWeights.reduce((a, b) => a + b, 0);
for (let i = 0; i < trialWeights.length; i++) trialWeights[i] /= sum;
const evaluation = evaluatePlacement(baseGrid, toPlacements(trialWeights), options);
const temperature = 2 * Math.pow(0.01, iter / Math.max(iterations - 1, 1));
if (evaluation.objective < current.objective
|| rng.next() < Math.exp(-(evaluation.objective - current.objective) / temperature)) {
weights = trialWeights;
current = evaluation;
if (evaluation.objective <= current.objective) {
bestWeights = [...trialWeights];
}
}
}
const finalPlacements = toPlacements(bestWeights);
const final = evaluatePlacement(baseGrid, finalPlacements, options);
return { placements: finalPlacements, weights: bestWeights, objective: final.objective, stats: final.stats };
}
export function makeOptimizationGrid(options = {}) {
return createGrid({
nx: options.nx ?? 12,
ny: options.ny ?? 12,
nz: 1,
lx: options.lx ?? 0.12,
ly: options.ly ?? 0.12,
lz: options.lz ?? 0.002,
material: options.material ?? 'aluminium',
initialTemperature: options.initialTemperature ?? 300,
boundaries: options.boundaries ?? {},
});
}
export function placementReport(result) {
const lines = [];
lines.push(`objective ${result.objective.toFixed(3)}`);
lines.push(`max temperature ${result.stats.max.toFixed(3)} K`);
lines.push(`mean temperature ${result.stats.mean.toFixed(3)} K`);
result.placements.forEach((p, i) => {
lines.push(`source ${i}: i=${p.i} j=${p.j ?? 0} k=${p.k ?? 0} power=${p.powerW ?? ''} W`);
});
return lines.join('\n');
}
export function assertPlacementValid(grid, placements, minDistance = 1) {
for (const p of placements) {
assertFinite('placement.i', p.i);
if (p.i < 0 || p.i >= grid.nx) throw new RangeError('placement i out of range');
if ((p.j ?? 0) < 0 || (p.j ?? 0) >= grid.ny) throw new RangeError('placement j out of range');
}
for (let a = 0; a < placements.length; a++) {
for (let b = a + 1; b < placements.length; b++) {
const dx = placements[a].i - placements[b].i;
const dy = (placements[a].j ?? 0) - (placements[b].j ?? 0);
if (Math.sqrt(dx * dx + dy * dy) < minDistance) {
throw new RangeError('placements violate minimum distance');
}
}
}
return true;
}
