import test from 'node:test';
import assert from 'node:assert/strict';
import * as cad8 from '../src/cad8/index.mjs';
const {
createGrid, dirichlet, neumann, convection, radiation, adiabatic,
solveSteady, explicitStep, implicitStep, crankNicolsonStep, adiStep,
stableTimeStep, runTransient, addPointSource, addBoxSource, addGaussianSource,
totalSourcePower, temperatureStats, energyBalance, boundaryHeatRates,
getMaterial, listMaterials, thermalDiffusivity, conductivityAt, mixMaterials,
rodSteadyTemperature, validateRodSolution, transientSlabCenter, lumpedCapacitanceTemperature,
plate2DSteadyTemperature, compositeWallHeatFlux, rectangularFin, pinFin, heatSink,
annularFinEfficiency, triangularFinEfficiency, heatPipeTemperatureDrop, heatPipeLimits,
airProperties, waterProperties, convectionCoefficient, naturalConvectionCoefficient,
coupledChannelWall, exportCSV, exportJSON, exportPPM, exportPPMBinary, exportSVG,
exportVTK, asciiHeatmap, greedyPlacement, simulatedAnnealingPlacement, evaluatePlacement,
celsiusToKelvin, kelvinToCelsius, lengthToMetres, biotNumber, erf, thomasSolve,
setMaterialRegion, sampleBilinear, isothermSegments, hotspots, simulatePlate, simulateRod,
} = cad8;
function approx(actual, expected, tol, msg = '') {
assert.ok(Math.abs(actual - expected) <= tol, `${msg} expected ${expected} got ${actual} tol ${tol}`);
}
test('units and special functions', () => {
approx(celsiusToKelvin(100), 373.15, 1e-9);
approx(kelvinToCelsius(273.15), 0, 1e-9);
approx(lengthToMetres(25.4, 'mm'), 0.0254, 1e-12);
approx(biotNumber(10, 0.01, 200), 0.0005, 1e-12);
approx(erf(0), 0, 1e-7);
approx(erf(3), 0.99998, 1e-4);
const x = thomasSolve([0, -1, -1], [2, 2, 2], [-1, -1, 0], [1, 0, 1]);
approx(x[0], 1, 1e-9);
approx(x[1], 1, 1e-9);
approx(x[2], 1, 1e-9);
});
test('materials database and temperature dependence', () => {
assert.ok(listMaterials().length >= 60);
assert.equal(getMaterial('Cu').name, 'copper');
assert.ok(getMaterial('copper').k > getMaterial('aluminium').k);
assert.ok(thermalDiffusivity('copper') > thermalDiffusivity('fr4'));
assert.ok(conductivityAt('silicon', 400) < conductivityAt('silicon', 300));
const mix = mixMaterials([
{ material: 'copper', fraction: 0.5 },
{ material: 'epoxy', fraction: 0.5 },
]);
assert.ok(mix.k > getMaterial('epoxy').k);
assert.ok(mix.k < getMaterial('copper').k);
assert.throws(() => getMaterial('unobtainium'));
});
test('1D rod steady state matches analytic linear profile', () => {
const { grid } = simulateRod({ nx: 40, tLeft: 400, tRight: 300 });
const validation = validateRodSolution(grid, 400, 300);
assert.ok(validation.maxError < 0.01, `maxError ${validation.maxError}`);
approx(grid.temperature[20], rodSteadyTemperature(20.5 * grid.dx, grid.lx, 400, 300), 0.01);
});
test('rod with volumetric generation peaks in middle', () => {
const grid = createGrid({
nx: 41, ny: 1, nz: 1, lx: 0.1, ly: 0.01, lz: 0.01,
material: 'copper', initialTemperature: 300,
boundaries: { west: dirichlet(300), east: dirichlet(300) },
});
cad8.addUniformSource(grid, 1e7);
solveSteady(grid);
const stats = temperatureStats(grid);
assert.ok(stats.max > 320);
assert.ok(Math.abs(stats.maxIndex - 20) <= 1);
const exact = cad8.rodWithGenerationTemperature(0.05, 0.1, 401, 1e7, 300, 300);
approx(stats.max, exact, 1.5);
});
test('explicit transient heats toward steady and respects stability', () => {
const grid = createGrid({
nx: 12, ny: 12, lx: 0.05, ly: 0.05, lz: 0.002,
material: 'aluminium', initialTemperature: 300,
boundaries: { all: convection(20, 300) },
});
addPointSource(grid, 6, 6, 0, 5);
const dt = stableTimeStep(grid);
assert.ok(dt > 0 && dt < 1);
const before = temperatureStats(grid).max;
for (let i = 0; i < 200; i++) explicitStep(grid, dt);
const after = temperatureStats(grid).max;
assert.ok(after > before + 1);
assert.ok(Number.isFinite(after));
});
test('explicit auto-substeps an oversized dt', () => {
const grid = createGrid({
nx: 8, ny: 8, lx: 0.04, ly: 0.04, lz: 0.002,
material: 'copper', initialTemperature: 300,
boundaries: { west: dirichlet(400), east: dirichlet(300) },
});
const result = explicitStep(grid, 1);
assert.ok(result.substeps > 1);
assert.ok(temperatureStats(grid).max <= 400.001);
});
test('Crank-Nicolson and implicit agree and are stable at large dt', () => {
function make() {
const grid = createGrid({
nx: 16, ny: 16, lx: 0.05, ly: 0.05, lz: 0.002,
material: 'aluminium', initialTemperature: 300,
boundaries: { west: dirichlet(400), east: convection(10, 300), south: convection(10, 300), north: convection(10, 300), bottom: convection(10, 300), top: convection(10, 300) },
});
return grid;
}
const cn = make();
const be = make();
for (let i = 0; i < 40; i++) crankNicolsonStep(cn, 0.5);
for (let i = 0; i < 40; i++) implicitStep(be, 0.5);
const diff = cad8.compareFields(cn, be);
assert.ok(diff.maxDifference < 3, `diff ${diff.maxDifference}`);
assert.ok(temperatureStats(cn).max <= 400.01);
assert.ok(temperatureStats(cn).min >= 299.99);
});
test('ADI splitting approaches implicit solution', () => {
function make() {
return createGrid({
nx: 16, ny: 16, lx: 0.05, ly: 0.05, lz: 0.002,
material: 'aluminium', initialTemperature: 300,
boundaries: { west: dirichlet(400), east: convection(10, 300), south: convection(10, 300), north: convection(10, 300), bottom: convection(10, 300), top: convection(10, 300) },
});
}
const adi = make();
const ref = make();
for (let i = 0; i < 100; i++) adiStep(adi, 0.2, { theta: 1 });
for (let i = 0; i < 100; i++) implicitStep(ref, 0.2);
const diff = cad8.compareFields(adi, ref);
assert.ok(diff.maxDifference < 2.5, `adi diff ${diff.maxDifference}`);
assert.ok(temperatureStats(adi).max <= 400.01);
});
test('steady solve conserves energy with convection and source', () => {
const { grid } = simulatePlate({ nx: 20, ny: 20, powerW: 10, h: 15 });
const balance = energyBalance(grid);
approx(balance.sourcePower, 10, 1e-6);
assert.ok(Math.abs(balance.netPower) < 0.05, `net ${balance.netPower}`);
const rates = boundaryHeatRates(grid);
assert.ok(rates.total < 0);
approx(-rates.total, 10, 0.05);
});
test('radiation boundary cools a hot plate', () => {
const grid = createGrid({
nx: 6, ny: 6, lx: 0.05, ly: 0.05, lz: 0.002,
material: 'aluminium', initialTemperature: 600,
boundaries: { all: radiation(0.9, 300) },
});
const before = temperatureStats(grid).mean;
runTransient(grid, { duration: 20, dt: 0.5, method: 'implicit' });
const after = temperatureStats(grid).mean;
assert.ok(after < before - 20, `${before} -> ${after}`);
assert.ok(after > 300);
});
test('neumann flux heats insulated block at analytic rate', () => {
const grid = createGrid({
nx: 4, ny: 1, nz: 1, lx: 0.04, ly: 0.01, lz: 0.01,
material: 'copper', initialTemperature: 300,
boundaries: { west: neumann(10000) },
});
const meanBefore = temperatureStats(grid).mean;
runTransient(grid, { duration: 10, dt: 0.1, method: 'implicit' });
const meanAfter = temperatureStats(grid).mean;
const power = 10000 * 0.01 * 0.01;
const mass = 8960 * 0.04 * 0.01 * 0.01;
const expectedRise = power * 10 / (mass * 385);
approx(meanAfter - meanBefore, expectedRise, expectedRise * 0.02);
});
test('3D grid steady with internal source', () => {
const grid = createGrid({
nx: 8, ny: 8, nz: 8, lx: 0.04, ly: 0.04, lz: 0.04,
material: 'aluminium', initialTemperature: 300,
boundaries: { all: convection(25, 300) },
});
addBoxSource(grid, { i0: 3, i1: 4, j0: 3, j1: 4, k0: 3, k1: 4 }, 20);
approx(totalSourcePower(grid), 20, 1e-9);
solveSteady(grid);
const stats = temperatureStats(grid);
assert.ok(stats.max > stats.mean);
assert.ok(stats.min >= 300);
const balance = energyBalance(grid);
assert.ok(Math.abs(balance.netPower) < 0.1);
});
test('heterogeneous materials create temperature jump', () => {
const grid = createGrid({
nx: 20, ny: 4, lx: 0.1, ly: 0.02, lz: 0.005,
material: 'copper', initialTemperature: 350,
boundaries: { west: dirichlet(400), east: dirichlet(300) },
});
setMaterialRegion(grid, 'fr4', { i0: 10, i1: 19 });
solveSteady(grid);
const leftDrop = grid.temperature[0] - grid.temperature[9];
const rightDrop = grid.temperature[10] - grid.temperature[19];
assert.ok(rightDrop > leftDrop * 5, `${leftDrop} vs ${rightDrop}`);
});
test('gaussian source total power is normalised', () => {
const grid = createGrid({ nx: 20, ny: 20, lx: 0.1, ly: 0.1, lz: 0.002, material: 'aluminium' });
addGaussianSource(grid, [0.05, 0.05], 0.01, 7);
approx(totalSourcePower(grid), 7, 1e-6);
});
test('analytic slab, lumped and composite wall', () => {
const alpha = thermalDiffusivity('aluminium');
const centre = transientSlabCenter(5, 0.01, alpha, 237, 100, 400, 300);
assert.ok(centre < 400 && centre > 300);
const lumped = lumpedCapacitanceTemperature(100, 400, 300, 10, 0.01, 0.1, 900);
assert.ok(lumped < 400 && lumped > 300);
const wall = compositeWallHeatFlux(
[{ material: 'brick', thickness: 0.1 }, { material: 'polystyreneFoam', thickness: 0.05 }],
300, 270,
);
assert.ok(wall.flux > 0 && wall.flux < 30);
assert.ok(wall.interfaces[1] < 300 && wall.interfaces[1] > 270);
const plateCentre = plate2DSteadyTemperature(0.05, 0.05, 0.1, 0.1, 300, 400);
assert.ok(plateCentre > 300 && plateCentre < 400);
});
test('fin efficiency, heat sink and annular fin', () => {
const fin = rectangularFin({ length: 0.03, thickness: 0.002, width: 0.1, h: 10, tBase: 350, tInf: 300 });
assert.ok(fin.efficiency > 0.5 && fin.efficiency <= 1);
assert.ok(fin.heatRate > 0);
approx(fin.efficiency, Math.tanh(fin.m * fin.correctedLength) / (fin.m * fin.correctedLength), 1e-12);
const pin = pinFin({ length: 0.02, diameter: 0.003, h: 50 });
assert.ok(pin.efficiency > 0 && pin.efficiency <= 1);
const sink = heatSink({ finCount: 12, h: 20, tBase: 350, tInf: 300 });
assert.ok(sink.heatRate > fin.heatRate);
assert.ok(sink.overallEfficiency <= 1);
assert.ok(sink.thermalResistance > 0);
const annular = annularFinEfficiency({ rInner: 0.01, rOuter: 0.03, thickness: 0.001, h: 20 });
assert.ok(annular.efficiency > 0 && annular.efficiency <= 1.01, `annular ${annular.efficiency}`);
const triangular = triangularFinEfficiency(20, 0.03);
assert.ok(triangular > 0 && triangular <= 1);
const search = cad8.searchHeatSinkDesign({ powerW: 30, h: 25 });
assert.ok(search.best);
assert.ok(search.candidates.length > 10);
});
test('heat pipe limits, resistance and dryout', () => {
const limits = heatPipeLimits({ fluid: 'water', temperatureK: 320, diameter: 0.006, length: 0.2 });
assert.ok(limits.maxPower > 0);
assert.ok(['capillary', 'sonic', 'entrainment', 'boiling'].includes(limits.limitingFactor));
const ok = heatPipeTemperatureDrop(10, { fluid: 'water', temperatureK: 320 });
assert.ok(ok.temperatureDrop > 0);
assert.ok(ok.effectiveConductivity > 1000, `keff ${ok.effectiveConductivity}`);
const huge = heatPipeTemperatureDrop(100000, { fluid: 'water', temperatureK: 320 });
assert.equal(huge.dryout, true);
const tilted = heatPipeLimits({ fluid: 'water', temperatureK: 320, tiltRad: 0.5 });
assert.ok(tilted.maxPower <= limits.maxPower + 1e-9);
});
test('flow correlations and coupled channel', () => {
const air = airProperties(300);
approx(air.rho, 1.177, 0.01);
const water = waterProperties(300);
assert.ok(water.cp > 4000);
const forced = convectionCoefficient({ fluid: 'air', velocity: 5, length: 0.05, geometry: 'flatPlate' });
assert.ok(forced.h > 5 && forced.h < 100);
const natural = naturalConvectionCoefficient({ fluid: 'air', length: 0.1, deltaT: 40 });
assert.ok(natural.h > 1 && natural.h < 20);
const channel = coupledChannelWall({ powerW: 50, velocity: 3, segments: 20 });
assert.ok(channel.outletTemperature > 300);
assert.ok(channel.maxWallTemperature > channel.outletTemperature);
assert.equal(channel.profile.length, 20);
const hx = cad8.heatExchangerNTU({ cHot: 100, cCold: 200, ua: 150, tHotIn: 400, tColdIn: 300, type: 'counterflow' });
assert.ok(hx.effectiveness > 0 && hx.effectiveness < 1);
assert.ok(hx.tHotOut < 400 && hx.tColdOut > 300);
});
test('exports CSV JSON PPM SVG VTK ascii', () => {
const { grid } = simulatePlate({ nx: 10, ny: 8, powerW: 5 });
const csv = exportCSV(grid);
assert.ok(csv.startsWith('i,j,k,'));
assert.equal(csv.trim().split('\n').length, 81);
const json = JSON.parse(exportJSON(grid));
assert.equal(json.temperature.length, 80);
assert.equal(json.units.temperature, 'K');
const ppm = exportPPM(grid);
assert.ok(ppm.startsWith('P3\n10 8\n255'));
const binary = exportPPMBinary(grid);
assert.equal(binary[0], 80);
assert.equal(binary[1], 54);
const svg = exportSVG(grid);
assert.ok(svg.includes('<svg'));
assert.ok(svg.includes('</svg>'));
assert.ok(exportVTK(grid).includes('STRUCTURED_POINTS'));
assert.equal(asciiHeatmap(grid).split('\n').length, 8);
});
test('analysis: isotherms, hotspots, sampling', () => {
const { grid } = simulatePlate({ nx: 20, ny: 20, powerW: 20, h: 10 });
const stats = temperatureStats(grid);
const segments = isothermSegments(grid, (stats.min + stats.max) / 2);
assert.ok(segments.length > 0);
const spots = hotspots(grid, stats.mean, 5);
assert.ok(spots.length >= 1);
approx(spots[0].temperature, stats.max, 1e-9);
const centre = sampleBilinear(grid, 0.05, 0.05);
assert.ok(centre > stats.mean);
});
test('greedy placement beats clustered placement', () => {
const base = createGrid({
nx: 12, ny: 12, lx: 0.12, ly: 0.12, lz: 0.002,
material: 'aluminium', initialTemperature: 300,
boundaries: { all: convection(15, 300) },
});
const clustered = evaluatePlacement(base, [
{ i: 5, j: 5, powerW: 5 },
{ i: 6, j: 5, powerW: 5 },
{ i: 5, j: 6, powerW: 5 },
]);
const greedy = greedyPlacement(base, { count: 3, powerEach: 5, minDistance: 2 });
assert.equal(greedy.placements.length, 3);
assert.ok(greedy.objective < clustered.objective, `${greedy.objective} vs ${clustered.objective}`);
});
test('simulated annealing placement improves or matches random start', () => {
const base = createGrid({
nx: 12, ny: 12, lx: 0.12, ly: 0.12, lz: 0.002,
material: 'aluminium', initialTemperature: 300,
boundaries: { all: convection(15, 300) },
});
const clustered = evaluatePlacement(base, [
{ i: 5, j: 5, powerW: 5 },
{ i: 6, j: 6, powerW: 5 },
{ i: 5, j: 6, powerW: 5 },
]);
const annealed = simulatedAnnealingPlacement(base, {
count: 3, powerEach: 5, minDistance: 2, iterations: 120, seed: 123,
initial: [{ i: 5, j: 5 }, { i: 6, j: 6 }, { i: 5, j: 6 }],
});
assert.equal(annealed.placements.length, 3);
assert.ok(annealed.objective <= clustered.objective + 1e-9, `${annealed.objective} vs ${clustered.objective}`);
});
test('solver methods converge to same steady state', () => {
function make() {
const grid = createGrid({
nx: 14, ny: 14, lx: 0.07, ly: 0.07, lz: 0.002,
material: 'aluminium', initialTemperature: 300,
boundaries: { all: convection(12, 300) },
});
addPointSource(grid, 7, 7, 0, 8);
return grid;
}
const cg = make();
solveSteady(cg, { method: 'cg' });
const sor = make();
solveSteady(sor, { method: 'sor', omega: 1.6, tolerance: 1e-10 });
const gs = make();
solveSteady(gs, { method: 'gauss-seidel', tolerance: 1e-10 });
assert.ok(cad8.compareFields(cg, sor).maxDifference < 0.01);
assert.ok(cad8.compareFields(cg, gs).maxDifference < 0.01);
});
test('insulated steady with net source throws', () => {
const grid = createGrid({
nx: 4, ny: 4, lx: 0.04, ly: 0.04, lz: 0.002,
material: 'aluminium', initialTemperature: 300,
boundaries: { all: adiabatic() },
});
addPointSource(grid, 2, 2, 0, 5);
assert.throws(() => solveSteady(grid), /no steady state/);
});
test('time-varying boundary and source profiles', () => {
const grid = createGrid({
nx: 10, ny: 1, nz: 1, lx: 0.1, ly: 0.01, lz: 0.01,
material: 'copper', initialTemperature: 300,
boundaries: { west: cad8.makeSinusoidalDirichlet(350, 50, 10), east: dirichlet(300) },
});
runTransient(grid, { duration: 5, dt: 0.1, method: 'implicit' });
assert.ok(temperatureStats(grid).max > 320);
const profile = cad8.pulseProfile(100, 10, 0.5);
assert.equal(profile(1), 100);
assert.equal(profile(7), 0);
});
