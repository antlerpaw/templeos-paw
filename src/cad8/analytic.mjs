import { assertFinite, assertPositive, erf, SIGMA } from './units.mjs';
import { getMaterial, thermalDiffusivity } from './materials.mjs';
export function rodSteadyTemperature(x, length, tLeft, tRight) {
assertFinite('x', x);
assertPositive('length', length);
assertFinite('tLeft', tLeft);
assertFinite('tRight', tRight);
return tLeft + (tRight - tLeft) * x / length;
}
export function rodSteadyProfile(length, tLeft, tRight, points = 21) {
const out = [];
for (let i = 0; i < points; i++) {
const x = length * i / (points - 1);
out.push({ x, temperature: rodSteadyTemperature(x, length, tLeft, tRight) });
}
return out;
}
export function rodWithGenerationTemperature(x, length, k, generation, tLeft, tRight) {
assertFinite('x', x);
assertPositive('length', length);
assertPositive('k', k);
assertFinite('generation', generation);
const linear = rodSteadyTemperature(x, length, tLeft, tRight);
return linear + generation * x * (length - x) / (2 * k);
}
export function rodWithGenerationMax(length, k, generation, tLeft, tRight) {
assertPositive('length', length);
assertPositive('k', k);
const xStar = length / 2 + k * (tRight - tLeft) / (generation * length);
const xClamped = Math.min(length, Math.max(0, xStar));
return {
x: xClamped,
temperature: rodWithGenerationTemperature(xClamped, length, k, generation, tLeft, tRight),
};
}
export function slabWithGenerationTemperature(x, thickness, k, generation, tSurface) {
assertFinite('x', x);
assertPositive('thickness', thickness);
assertPositive('k', k);
const half = thickness / 2;
const centered = x - half;
return tSurface + generation * (half * half - centered * centered) / (2 * k);
}
export function cylinderWithGenerationTemperature(r, radius, k, generation, tSurface) {
assertFinite('r', r);
assertPositive('radius', radius);
assertPositive('k', k);
return tSurface + generation * (radius * radius - r * r) / (4 * k);
}
export function sphereWithGenerationTemperature(r, radius, k, generation, tSurface) {
assertFinite('r', r);
assertPositive('radius', radius);
assertPositive('k', k);
return tSurface + generation * (radius * radius - r * r) / (6 * k);
}
export function compositeWallHeatFlux(layers, tHot, tCold, hHot = Infinity, hCold = Infinity) {
if (!Array.isArray(layers) || layers.length === 0) {
throw new RangeError('layers must be non-empty');
}
let resistance = 0;
if (Number.isFinite(hHot)) resistance += 1 / hHot;
if (Number.isFinite(hCold)) resistance += 1 / hCold;
for (const layer of layers) {
const k = typeof layer.k === 'number' ? layer.k : getMaterial(layer.material).k;
assertPositive('layer thickness', layer.thickness);
assertPositive('layer k', k);
resistance += layer.thickness / k;
if (layer.contactResistance) resistance += layer.contactResistance;
}
const flux = (tHot - tCold) / resistance;
const interfaces = [];
let temperature = tHot;
if (Number.isFinite(hHot)) temperature -= flux / hHot;
interfaces.push(temperature);
for (const layer of layers) {
const k = typeof layer.k === 'number' ? layer.k : getMaterial(layer.material).k;
temperature -= flux * layer.thickness / k;
if (layer.contactResistance) temperature -= flux * layer.contactResistance;
interfaces.push(temperature);
}
return { flux, resistancePerArea: resistance, interfaces, overallU: 1 / resistance };
}
export function cylindricalShellHeatRate(k, length, rInner, rOuter, tInner, tOuter) {
assertPositive('k', k);
assertPositive('length', length);
assertPositive('rInner', rInner);
assertPositive('rOuter', rOuter);
if (rOuter <= rInner) throw new RangeError('rOuter must exceed rInner');
return 2 * Math.PI * k * length * (tInner - tOuter) / Math.log(rOuter / rInner);
}
export function cylindricalShellTemperature(r, k, rInner, rOuter, tInner, tOuter) {
assertPositive('r', r);
const fraction = Math.log(r / rInner) / Math.log(rOuter / rInner);
return tInner + (tOuter - tInner) * fraction;
}
export function sphericalShellHeatRate(k, rInner, rOuter, tInner, tOuter) {
assertPositive('k', k);
assertPositive('rInner', rInner);
assertPositive('rOuter', rOuter);
if (rOuter <= rInner) throw new RangeError('rOuter must exceed rInner');
return 4 * Math.PI * k * (tInner - tOuter) / (1 / rInner - 1 / rOuter);
}
export function criticalInsulationRadiusCylinder(kInsulation, h) {
assertPositive('kInsulation', kInsulation);
assertPositive('h', h);
return kInsulation / h;
}
export function criticalInsulationRadiusSphere(kInsulation, h) {
assertPositive('kInsulation', kInsulation);
assertPositive('h', h);
return 2 * kInsulation / h;
}
export function lumpedCapacitanceTemperature(time, tInitial, tInf, h, area, mass, cp) {
assertFinite('time', time);
assertPositive('h', h);
assertPositive('area', area);
assertPositive('mass', mass);
assertPositive('cp', cp);
const tau = mass * cp / (h * area);
return tInf + (tInitial - tInf) * Math.exp(-time / tau);
}
export function lumpedTimeConstant(h, area, mass, cp) {
assertPositive('h', h);
assertPositive('area', area);
assertPositive('mass', mass);
assertPositive('cp', cp);
return mass * cp / (h * area);
}
export function lumpedHeatRemoved(time, tInitial, tInf, h, area, mass, cp) {
const tau = lumpedTimeConstant(h, area, mass, cp);
return mass * cp * (tInitial - tInf) * (1 - Math.exp(-time / tau));
}
export function semiInfiniteTemperature(x, time, alpha, tInitial, tSurface) {
assertFinite('x', x);
assertPositive('time', time);
assertPositive('alpha', alpha);
const eta = x / (2 * Math.sqrt(alpha * time));
return tSurface + (tInitial - tSurface) * erf(eta);
}
export function semiInfiniteFlux(time, k, alpha, tInitial, tSurface) {
assertPositive('time', time);
assertPositive('k', k);
assertPositive('alpha', alpha);
return k * (tSurface - tInitial) / Math.sqrt(Math.PI * alpha * time);
}
export function semiInfiniteConvectionTemperature(x, time, alpha, k, h, tInitial, tInf) {
assertPositive('time', time);
assertPositive('alpha', alpha);
assertPositive('k', k);
assertPositive('h', h);
const sqrtAlphaT = Math.sqrt(alpha * time);
const eta = x / (2 * sqrtAlphaT);
const beta = h * sqrtAlphaT / k;
const term1 = 1 - erf(eta);
const exponent = h * x / k + beta * beta;
const term2 = Math.exp(Math.min(exponent, 700)) * (1 - erf(eta + beta));
return tInitial + (tInf - tInitial) * (term1 - term2);
}
export function slabEigenvalues(biot, count = 20) {
assertFinite('biot', biot);
if (biot < 0) throw new RangeError('biot must be >= 0');
const values = [];
for (let n = 0; n < count; n++) {
let lo = n * Math.PI + 1e-9;
let hi = n * Math.PI + Math.PI / 2 - 1e-9;
if (biot === 0) {
values.push(n * Math.PI);
continue;
}
if (!Number.isFinite(biot)) {
values.push((n + 0.5) * Math.PI);
continue;
}
for (let iter = 0; iter < 100; iter++) {
const mid = 0.5 * (lo + hi);
const f = mid * Math.tan(mid) - biot;
if (f > 0) hi = mid;
else lo = mid;
}
values.push(0.5 * (lo + hi));
}
return values;
}
export function transientSlabTemperature(x, time, halfThickness, alpha, k, h, tInitial, tInf, terms = 50) {
assertFinite('x', x);
assertFinite('time', time);
assertPositive('halfThickness', halfThickness);
assertPositive('alpha', alpha);
assertPositive('k', k);
if (time === 0) return tInitial;
const biot = h === Infinity ? Infinity : h * halfThickness / k;
const eigenvalues = slabEigenvalues(biot, terms);
const fourier = alpha * time / (halfThickness * halfThickness);
const xStar = x / halfThickness;
let sum = 0;
for (const zeta of eigenvalues) {
if (zeta === 0) continue;
const coefficient = 4 * Math.sin(zeta) / (2 * zeta + Math.sin(2 * zeta));
sum += coefficient * Math.exp(-zeta * zeta * fourier) * Math.cos(zeta * xStar);
}
return tInf + (tInitial - tInf) * sum;
}
export function transientSlabCenter(time, halfThickness, alpha, k, h, tInitial, tInf, terms = 50) {
return transientSlabTemperature(0, time, halfThickness, alpha, k, h, tInitial, tInf, terms);
}
export function plate2DSteadyTemperature(x, y, width, height, tBottom, tTop, terms = 100) {
assertFinite('x', x);
assertFinite('y', y);
assertPositive('width', width);
assertPositive('height', height);
if (y <= 0) return tBottom;
if (y >= height) return tTop;
let sum = 0;
for (let n = 1; n <= terms; n += 2) {
const lambda = n * Math.PI / width;
const coefficient = 4 / (n * Math.PI);
const ratio = Math.sinh(lambda * y) / Math.sinh(lambda * height);
sum += coefficient * Math.sin(lambda * x) * ratio;
}
return tBottom + (tTop - tBottom) * sum;
}
export function plate2DProfile(width, height, tBottom, tTop, nx = 11, ny = 11) {
const rows = [];
for (let j = 0; j < ny; j++) {
const row = [];
const y = height * j / (ny - 1);
for (let i = 0; i < nx; i++) {
const x = width * i / (nx - 1);
row.push(plate2DSteadyTemperature(x, y, width, height, tBottom, tTop));
}
rows.push(row);
}
return rows;
}
export function thermalResistanceSeries(resistances) {
let sum = 0;
for (const r of resistances) {
assertPositive('resistance', r);
sum += r;
}
return sum;
}
export function thermalResistanceParallel(resistances) {
let conductance = 0;
for (const r of resistances) {
assertPositive('resistance', r);
conductance += 1 / r;
}
return 1 / conductance;
}
export function spreadingResistance(k, sourceRadius, substrateRadius = Infinity) {
assertPositive('k', k);
assertPositive('sourceRadius', sourceRadius);
if (!Number.isFinite(substrateRadius)) {
return 1 / (4 * k * sourceRadius);
}
assertPositive('substrateRadius', substrateRadius);
const ratio = sourceRadius / substrateRadius;
const correction = 1 - 1.41 * ratio + 0.34 * ratio ** 3 + 0.043 * ratio ** 5;
return Math.max(correction, 0.01) / (4 * k * sourceRadius);
}
export function constrictionResistance(k, contactRadius) {
assertPositive('k', k);
assertPositive('contactRadius', contactRadius);
return 1 / (2 * k * contactRadius);
}
export function junctionTemperature(powerW, tAmbient, resistances) {
assertFinite('powerW', powerW);
assertFinite('tAmbient', tAmbient);
const total = thermalResistanceSeries(resistances);
return tAmbient + powerW * total;
}
export function requiredHeatSinkResistance(powerW, tJunctionMax, tAmbient, otherResistances = []) {
assertPositive('powerW', powerW);
const budget = (tJunctionMax - tAmbient) / powerW;
const others = otherResistances.length ? thermalResistanceSeries(otherResistances) : 0;
return budget - others;
}
export function radiationExchangeTwoSurfaces(area1, emissivity1, t1, area2, emissivity2, t2, viewFactor12 = 1) {
assertPositive('area1', area1);
assertPositive('area2', area2);
assertFinite('viewFactor12', viewFactor12);
const denominator = (1 - emissivity1) / (area1 * emissivity1)
+ 1 / (area1 * viewFactor12)
+ (1 - emissivity2) / (area2 * emissivity2);
return SIGMA * (t1 ** 4 - t2 ** 4) / denominator;
}
export function radiationShieldFlux(emissivityHot, emissivityCold, emissivityShield, tHot, tCold) {
const denominator = 1 / emissivityHot + 1 / emissivityCold + 2 / emissivityShield - 2;
return SIGMA * (tHot ** 4 - tCold ** 4) / denominator;
}
export function viewFactorParallelDiscs(radius1, radius2, distance) {
assertPositive('radius1', radius1);
assertPositive('radius2', radius2);
assertPositive('distance', distance);
const r1 = radius1 / distance;
const r2 = radius2 / distance;
const s = 1 + (1 + r2 * r2) / (r1 * r1);
const discriminant = s * s - 4 * (radius2 / radius1) ** 2;
return 0.5 * (s - Math.sqrt(Math.max(discriminant, 0)));
}
export function validateRodSolution(grid, tLeft, tRight) {
let maxError = 0;
let sumSquares = 0;
for (let i = 0; i < grid.nx; i++) {
const x = (i + 0.5) * grid.dx;
const exact = rodSteadyTemperature(x, grid.lx, tLeft, tRight);
const numeric = grid.temperature[i];
const error = Math.abs(numeric - exact);
maxError = Math.max(maxError, error);
sumSquares += error * error;
}
return {
maxError,
rmsError: Math.sqrt(sumSquares / grid.nx),
points: grid.nx,
};
}
export function validatePlateSolution(grid, tBottom, tTop) {
let maxError = 0;
let sumSquares = 0;
let count = 0;
for (let j = 1; j < grid.ny - 1; j++) {
for (let i = 1; i < grid.nx - 1; i++) {
const x = (i + 0.5) * grid.dx;
const y = (j + 0.5) * grid.dy;
const exact = plate2DSteadyTemperature(x, y, grid.lx, grid.ly, tBottom, tTop, 60);
const numeric = grid.temperature[j * grid.nx + i];
const error = Math.abs(numeric - exact);
maxError = Math.max(maxError, error);
sumSquares += error * error;
count++;
}
}
return { maxError, rmsError: Math.sqrt(sumSquares / Math.max(count, 1)), points: count };
}
export function gridConvergenceOrder(errors, refinementRatio = 2) {
if (!Array.isArray(errors) || errors.length < 2) {
throw new RangeError('need at least two error values');
}
const orders = [];
for (let i = 1; i < errors.length; i++) {
orders.push(Math.log(errors[i - 1] / errors[i]) / Math.log(refinementRatio));
}
return orders;
}
export function richardsonExtrapolation(coarse, fine, order = 2, refinementRatio = 2) {
const factor = refinementRatio ** order;
return fine + (fine - coarse) / (factor - 1);
}
export function materialDiffusionLength(material, time) {
const alpha = thermalDiffusivity(material);
assertPositive('time', time);
return Math.sqrt(alpha * time);
}
export function penetrationDepth(material, time, factor = 2) {
return factor * materialDiffusionLength(material, time);
}
