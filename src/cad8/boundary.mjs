import { SIGMA, assertFinite, assertPositive, linearizedRadiationH } from './units.mjs';
export const FACES = ['west', 'east', 'south', 'north', 'bottom', 'top'];
export function adiabatic() {
return { type: 'adiabatic' };
}
export function dirichlet(temperature) {
assertFinite('temperature', temperature);
return { type: 'dirichlet', temperature };
}
export function neumann(flux) {
assertFinite('flux', flux);
return { type: 'neumann', flux };
}
export function convection(h, tInf) {
assertPositive('h', h);
assertFinite('tInf', tInf);
return { type: 'convection', h, tInf };
}
export function radiation(emissivity, tSurroundings) {
assertFinite('emissivity', emissivity);
if (emissivity < 0 || emissivity > 1) {
throw new RangeError('emissivity must be within [0,1]');
}
assertFinite('tSurroundings', tSurroundings);
return { type: 'radiation', emissivity, tSurroundings };
}
export function combinedConvectionRadiation(h, tInf, emissivity, tSurroundings = tInf) {
assertPositive('h', h);
assertFinite('tInf', tInf);
assertFinite('emissivity', emissivity);
if (emissivity < 0 || emissivity > 1) {
throw new RangeError('emissivity must be within [0,1]');
}
assertFinite('tSurroundings', tSurroundings);
return { type: 'combined', h, tInf, emissivity, tSurroundings };
}
export function validateBoundary(bc) {
if (bc === null || bc === undefined) return adiabatic();
if (typeof bc === 'function') return bc;
if (typeof bc !== 'object') {
throw new TypeError('boundary condition must be an object or function');
}
switch (bc.type) {
case 'adiabatic':
return { type: 'adiabatic' };
case 'dirichlet':
return dirichlet(bc.temperature);
case 'neumann':
return neumann(bc.flux);
case 'convection':
return convection(bc.h, bc.tInf);
case 'radiation':
return radiation(bc.emissivity, bc.tSurroundings);
case 'combined':
return combinedConvectionRadiation(bc.h, bc.tInf, bc.emissivity, bc.tSurroundings);
default:
throw new RangeError(`unknown boundary type ${bc.type}`);
}
}
export function resolveBoundary(bc, context) {
if (typeof bc === 'function') {
return validateBoundary(bc(context));
}
return validateBoundary(bc);
}
export function normalizeBoundaries(input = {}) {
const result = {};
for (const face of FACES) {
result[face] = input[face] === undefined ? adiabatic() : validateBoundary(input[face]);
}
if (input.all !== undefined) {
for (const face of FACES) {
if (input[face] === undefined) {
result[face] = validateBoundary(input.all);
}
}
}
return result;
}
export function faceArea(grid, face) {
const { dx, dy, dz } = grid;
if (face === 'west' || face === 'east') return dy * dz;
if (face === 'south' || face === 'north') return dx * dz;
if (face === 'bottom' || face === 'top') return dx * dy;
throw new RangeError(`unknown face ${face}`);
}
export function faceDistance(grid, face) {
if (face === 'west' || face === 'east') return grid.dx;
if (face === 'south' || face === 'north') return grid.dy;
if (face === 'bottom' || face === 'top') return grid.dz;
throw new RangeError(`unknown face ${face}`);
}
export function boundaryConductance(bc, kCell, area, distance, cellTemperature) {
assertPositive('kCell', kCell);
assertPositive('area', area);
assertPositive('distance', distance);
assertFinite('cellTemperature', cellTemperature);
const conductionHalf = distance / (2 * kCell * area);
switch (bc.type) {
case 'adiabatic':
return { conductance: 0, referenceTemperature: cellTemperature, power: 0 };
case 'dirichlet': {
const g = 1 / conductionHalf;
return { conductance: g, referenceTemperature: bc.temperature, power: g * (bc.temperature - cellTemperature) };
}
case 'neumann': {
const power = bc.flux * area;
return { conductance: 0, referenceTemperature: cellTemperature, power };
}
case 'convection': {
const g = 1 / (conductionHalf + 1 / (bc.h * area));
return { conductance: g, referenceTemperature: bc.tInf, power: g * (bc.tInf - cellTemperature) };
}
case 'radiation': {
const hRad = linearizedRadiationH(bc.emissivity, cellTemperature, bc.tSurroundings);
if (hRad === 0) {
return { conductance: 0, referenceTemperature: bc.tSurroundings, power: 0 };
}
const g = 1 / (conductionHalf + 1 / (hRad * area));
const exactPower = radiationPowerWithHalfConduction(bc, kCell, area, distance, cellTemperature);
return { conductance: g, referenceTemperature: bc.tSurroundings, power: exactPower };
}
case 'combined': {
const hRad = linearizedRadiationH(bc.emissivity, cellTemperature, bc.tSurroundings);
const hTotal = bc.h + hRad;
const g = 1 / (conductionHalf + 1 / (hTotal * area));
const tRef = (bc.h * bc.tInf + hRad * bc.tSurroundings) / hTotal;
return { conductance: g, referenceTemperature: tRef, power: g * (tRef - cellTemperature) };
}
default:
throw new RangeError(`unknown boundary type ${bc.type}`);
}
}
export function radiationPowerWithHalfConduction(bc, kCell, area, distance, cellTemperature) {
let surfaceT = cellTemperature;
for (let iter = 0; iter < 50; iter++) {
const radFlux = bc.emissivity * SIGMA * (bc.tSurroundings ** 4 - surfaceT ** 4);
const condFlux = kCell * (surfaceT - cellTemperature) / (distance / 2);
const residual = radFlux - condFlux;
if (Math.abs(residual) < 1e-10) break;
const dRad = -4 * bc.emissivity * SIGMA * surfaceT ** 3;
const dCond = kCell / (distance / 2);
const step = residual / (dRad - dCond);
surfaceT -= step;
if (surfaceT < 0) surfaceT = 0;
}
return bc.emissivity * SIGMA * area * (bc.tSurroundings ** 4 - surfaceT ** 4);
}
export function surfaceTemperature(bc, kCell, distance, cellTemperature) {
assertPositive('kCell', kCell);
assertPositive('distance', distance);
assertFinite('cellTemperature', cellTemperature);
if (bc.type === 'dirichlet') return bc.temperature;
if (bc.type === 'adiabatic') return cellTemperature;
if (bc.type === 'neumann') {
return cellTemperature + bc.flux * (distance / 2) / kCell;
}
const area = 1;
const { power } = boundaryConductance(bc, kCell, area, distance, cellTemperature);
return cellTemperature + power * (distance / 2) / kCell;
}
export function timeVarying(base, profile) {
if (typeof profile !== 'function') {
throw new TypeError('timeVarying profile must be a function');
}
return (context) => {
const resolved = resolveBoundary(base, context);
const factor = profile(context.time ?? 0);
assertFinite('profile factor', factor);
const copy = { ...resolved };
if (copy.temperature !== undefined) copy.temperature *= factor;
if (copy.flux !== undefined) copy.flux *= factor;
if (copy.tInf !== undefined) copy.tInf = copy.tInf + (factor - 1) * 0 + (profile.offset ?? 0);
return copy;
};
}
export function makeSinusoidalDirichlet(mean, amplitude, period, phase = 0) {
assertFinite('mean', mean);
assertFinite('amplitude', amplitude);
assertPositive('period', period);
assertFinite('phase', phase);
return (context) => dirichlet(mean + amplitude * Math.sin(2 * Math.PI * (context.time ?? 0) / period + phase));
}
export function makeStepDirichlet(before, after, switchTime) {
assertFinite('before', before);
assertFinite('after', after);
assertFinite('switchTime', switchTime);
return (context) => dirichlet((context.time ?? 0) < switchTime ? before : after);
}
export function makeRampDirichlet(start, ratePerSecond, cap = Infinity) {
assertFinite('start', start);
assertFinite('ratePerSecond', ratePerSecond);
return (context) => {
let value = start + ratePerSecond * (context.time ?? 0);
if (ratePerSecond > 0) value = Math.min(value, cap);
if (ratePerSecond < 0) value = Math.max(value, cap);
return dirichlet(value);
};
}
export function makePulseFlux(peakFlux, period, dutyCycle) {
assertFinite('peakFlux', peakFlux);
assertPositive('period', period);
assertFinite('dutyCycle', dutyCycle);
if (dutyCycle < 0 || dutyCycle > 1) {
throw new RangeError('dutyCycle must be within [0,1]');
}
return (context) => {
const phase = ((context.time ?? 0) % period) / period;
return neumann(phase < dutyCycle ? peakFlux : 0);
};
}
export function spatialProfileDirichlet(fn) {
if (typeof fn !== 'function') throw new TypeError('fn must be a function');
return (context) => dirichlet(fn(context.x, context.y, context.z));
}
export function gaussianHotSpot(face, center, sigma, peakTemperature, baseTemperature) {
assertPositive('sigma', sigma);
assertFinite('peakTemperature', peakTemperature);
assertFinite('baseTemperature', baseTemperature);
return (context) => {
const dx = context.x - center[0];
const dy = context.y - center[1];
const dz = context.z - (center[2] ?? context.z);
const r2 = dx * dx + dy * dy + dz * dz;
const value = baseTemperature + (peakTemperature - baseTemperature) * Math.exp(-r2 / (2 * sigma * sigma));
return dirichlet(value);
};
}
export function periodicPair() {
return { type: 'periodic' };
}
export function isPeriodic(bc) {
return bc && bc.type === 'periodic';
}
export function describeBoundary(bc) {
const resolved = validateBoundary(typeof bc === 'function' ? bc({ time: 0, x: 0, y: 0, z: 0 }) : bc);
switch (resolved.type) {
case 'adiabatic': return 'adiabatic (zero flux)';
case 'dirichlet': return `Dirichlet T=${resolved.temperature} K`;
case 'neumann': return `Neumann q''=${resolved.flux} W/m2 into domain`;
case 'convection': return `convection h=${resolved.h} W/m2K, Tinf=${resolved.tInf} K`;
case 'radiation': return `radiation eps=${resolved.emissivity}, Tsur=${resolved.tSurroundings} K`;
case 'combined': return `convection+radiation h=${resolved.h}, eps=${resolved.emissivity}`;
default: return String(resolved.type);
}
}
