export * from './units.mjs';
export * from './materials.mjs';
export * from './boundary.mjs';
export * from './grid.mjs';
export * from './sources.mjs';
export * from './solvers.mjs';
export * from './analytic.mjs';
export * from './fin.mjs';
export * from './heatpipe.mjs';
export * from './flow.mjs';
export * from './analysis.mjs';
export * from './exporters.mjs';
export * from './optimize.mjs';
import { createGrid } from './grid.mjs';
import { convection, dirichlet } from './boundary.mjs';
import { addBoxSource, addPointSource } from './sources.mjs';
import { solveSteady, runTransient } from './solvers.mjs';
import { temperatureStats } from './analysis.mjs';
export const CAD8_VERSION = '1.0.0';
export const CAD8_MODULE = 'cad8-thermal';
export function simulatePlate(options = {}) {
const grid = createGrid({
nx: options.nx ?? 24,
ny: options.ny ?? 24,
nz: options.nz ?? 1,
lx: options.lx ?? 0.1,
ly: options.ly ?? 0.1,
lz: options.lz ?? 0.002,
material: options.material ?? 'aluminium',
initialTemperature: options.initialTemperature ?? 300,
boundaries: options.boundaries ?? {
west: convection(options.h ?? 10, options.tAmbient ?? 300),
east: convection(options.h ?? 10, options.tAmbient ?? 300),
south: convection(options.h ?? 10, options.tAmbient ?? 300),
north: convection(options.h ?? 10, options.tAmbient ?? 300),
bottom: convection(options.h ?? 10, options.tAmbient ?? 300),
top: convection(options.h ?? 10, options.tAmbient ?? 300),
},
});
const powerW = options.powerW ?? 10;
if (options.sourceRegion) {
addBoxSource(grid, options.sourceRegion, powerW);
} else {
addPointSource(grid, Math.floor(grid.nx / 2), Math.floor(grid.ny / 2), 0, powerW);
}
if (options.transient) {
const result = runTransient(grid, {
duration: options.duration ?? 60,
dt: options.dt,
method: options.method ?? 'crank-nicolson',
});
return { grid, stats: temperatureStats(grid), history: result.history };
}
solveSteady(grid);
return { grid, stats: temperatureStats(grid) };
}
export function simulateRod(options = {}) {
const grid = createGrid({
nx: options.nx ?? 50,
ny: 1,
nz: 1,
lx: options.length ?? 0.1,
ly: options.width ?? 0.01,
lz: options.thickness ?? 0.01,
material: options.material ?? 'copper',
initialTemperature: options.initialTemperature ?? 300,
boundaries: {
west: dirichlet(options.tLeft ?? 400),
east: dirichlet(options.tRight ?? 300),
south: convection(options.h ?? 0.000001, options.tAmbient ?? 300),
north: convection(options.h ?? 0.000001, options.tAmbient ?? 300),
bottom: convection(options.h ?? 0.000001, options.tAmbient ?? 300),
top: convection(options.h ?? 0.000001, options.tAmbient ?? 300),
},
});
if (options.transient) {
const result = runTransient(grid, {
duration: options.duration ?? 10,
dt: options.dt,
method: options.method ?? 'crank-nicolson',
});
return { grid, stats: temperatureStats(grid), history: result.history };
}
solveSteady(grid);
return { grid, stats: temperatureStats(grid) };
}
