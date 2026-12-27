import { assertFinite, assertPositive, interpolateTable, clamp } from './units.mjs';
const AIR_TABLE = [
[250, 1.412, 1006, 0.0223, 14.8e-6, 0.720],
[300, 1.177, 1007, 0.0263, 18.46e-6, 0.707],
[350, 0.998, 1008, 0.0300, 20.75e-6, 0.700],
[400, 0.871, 1013, 0.0337, 23.09e-6, 0.689],
[450, 0.774, 1020, 0.0371, 25.38e-6, 0.683],
[500, 0.696, 1030, 0.0407, 27.08e-6, 0.684],
];
const WATER_TABLE = [
[273, 1000, 4217, 0.561, 1.787e-3, 13.5],
[293, 998, 4182, 0.598, 1.004e-3, 7.0],
[313, 992, 4178, 0.631, 0.653e-3, 4.34],
[333, 983, 4178, 0.654, 0.467e-3, 2.99],
[353, 972, 4195, 0.670, 0.355e-3, 2.22],
[373, 958, 4216, 0.679, 0.279e-3, 1.76],
];
function fluidFromTable(table, temperatureK, name) {
assertPositive('temperatureK', temperatureK);
const column = (col) => interpolateTable(table.map((row) => [row[0], row[col]]), temperatureK);
const rho = column(1);
const cp = column(2);
const k = column(3);
const mu = column(4);
const pr = column(5);
return {
name,
temperatureK,
rho,
cp,
k,
mu,
nu: mu / rho,
pr,
alpha: k / (rho * cp),
beta: name === 'air' ? 1 / temperatureK : 2.1e-4,
};
}
export function airProperties(temperatureK = 300) {
return fluidFromTable(AIR_TABLE, temperatureK, 'air');
}
export function waterProperties(temperatureK = 300) {
return fluidFromTable(WATER_TABLE, temperatureK, 'water');
}
export function fluidProperties(name, temperatureK = 300) {
const key = String(name).toLowerCase();
if (key === 'air') return airProperties(temperatureK);
if (key === 'water') return waterProperties(temperatureK);
throw new RangeError(`unknown fluid ${name}`);
}
export function hydraulicDiameter(area, wettedPerimeter) {
assertPositive('area', area);
assertPositive('wettedPerimeter', wettedPerimeter);
return 4 * area / wettedPerimeter;
}
export function rectangularChannel(width, height) {
assertPositive('width', width);
assertPositive('height', height);
const area = width * height;
const perimeter = 2 * (width + height);
return {
width,
height,
area,
wettedPerimeter: perimeter,
hydraulicDiameter: hydraulicDiameter(area, perimeter),
aspectRatio: Math.min(width, height) / Math.max(width, height),
};
}
export function frictionFactor(reynolds, roughness = 0, diameter = 1) {
assertPositive('reynolds', reynolds);
if (reynolds < 2300) {
return 64 / reynolds;
}
if (roughness > 0) {
assertPositive('diameter', diameter);
let f = 0.02;
for (let iter = 0; iter < 50; iter++) {
const rhs = -2 * Math.log10(roughness / (3.7 * diameter) + 2.51 / (reynolds * Math.sqrt(f)));
const next = 1 / (rhs * rhs);
if (Math.abs(next - f) < 1e-12) return next;
f = next;
}
return f;
}
return 0.3164 * Math.pow(reynolds, -0.25);
}
export function pressureDrop(options) {
const density = assertPositive('density', options.density);
const velocity = assertFinite('velocity', options.velocity);
const length = assertPositive('length', options.length);
const diameter = assertPositive('diameter', options.diameter);
const mu = assertPositive('mu', options.mu);
const reynolds = density * Math.abs(velocity) * diameter / mu;
const f = frictionFactor(reynolds, options.roughness ?? 0, diameter);
const dynamic = 0.5 * density * velocity * velocity;
const major = f * (length / diameter) * dynamic;
const minor = (options.minorLossCoefficient ?? 0) * dynamic;
return { reynolds, frictionFactor: f, major, minor, total: major + minor };
}
export function nusseltInternalFlow(reynolds, prandtl, options = {}) {
assertPositive('reynolds', reynolds);
assertPositive('prandtl', prandtl);
if (reynolds < 2300) {
const boundary = options.boundary ?? 'constantFlux';
return boundary === 'constantTemperature' ? 3.66 : 4.36;
}
if (options.correlation === 'dittus-boelter') {
const exponent = options.heating === false ? 0.3 : 0.4;
return 0.023 * Math.pow(reynolds, 0.8) * Math.pow(prandtl, exponent);
}
const f = frictionFactor(reynolds);
const numerator = (f / 8) * (reynolds - 1000) * prandtl;
const denominator = 1 + 12.7 * Math.sqrt(f / 8) * (Math.pow(prandtl, 2 / 3) - 1);
return numerator / denominator;
}
export function nusseltFlatPlate(reynolds, prandtl) {
assertPositive('reynolds', reynolds);
assertPositive('prandtl', prandtl);
if (reynolds < 5e5) {
return 0.664 * Math.sqrt(reynolds) * Math.cbrt(prandtl);
}
return (0.037 * Math.pow(reynolds, 0.8) - 871) * Math.cbrt(prandtl);
}
export function nusseltCylinderCrossFlow(reynolds, prandtl) {
assertPositive('reynolds', reynolds);
assertPositive('prandtl', prandtl);
const table = [
[0.4, 0.989, 0.330],
[4, 0.911, 0.385],
[40, 0.683, 0.466],
[4000, 0.193, 0.618],
[40000, 0.027, 0.805],
[400000, 0.021, 0.805],
];
let c = table[table.length - 1][1];
let m = table[table.length - 1][2];
for (const [limit, cc, mm] of table) {
if (reynolds < limit) {
c = cc;
m = mm;
break;
}
}
return c * Math.pow(reynolds, m) * Math.cbrt(prandtl);
}
export function nusseltNaturalConvectionVerticalPlate(rayleigh, prandtl) {
assertPositive('rayleigh', rayleigh);
assertPositive('prandtl', prandtl);
if (rayleigh < 1e9) {
return 0.68 + 0.670 * Math.pow(rayleigh, 0.25) / Math.pow(1 + Math.pow(0.492 / prandtl, 9 / 16), 4 / 9);
}
return Math.pow(0.825 + 0.387 * Math.pow(rayleigh, 1 / 6) / Math.pow(1 + Math.pow(0.492 / prandtl, 9 / 16), 8 / 27), 2);
}
export function nusseltNaturalConvectionHorizontalPlate(rayleigh, prandtl, hotFacingUp = true) {
assertPositive('rayleigh', rayleigh);
assertPositive('prandtl', prandtl);
if (hotFacingUp) {
if (rayleigh < 1e7) return 0.54 * Math.pow(rayleigh, 0.25);
return 0.15 * Math.cbrt(rayleigh);
}
return 0.27 * Math.pow(rayleigh, 0.25);
}
export function convectionCoefficient(options) {
const fluid = fluidProperties(options.fluid ?? 'air', options.filmTemperature ?? 300);
const velocity = Math.abs(options.velocity ?? 1);
const length = assertPositive('length', options.length ?? 0.05);
const geometry = options.geometry ?? 'flatPlate';
const reynolds = fluid.rho * velocity * length / fluid.mu;
let nu;
if (geometry === 'flatPlate') nu = nusseltFlatPlate(Math.max(reynolds, 1), fluid.pr);
else if (geometry === 'cylinder') nu = nusseltCylinderCrossFlow(Math.max(reynolds, 0.1), fluid.pr);
else if (geometry === 'channel' || geometry === 'tube') nu = nusseltInternalFlow(Math.max(reynolds, 1), fluid.pr, options);
else throw new RangeError(`unknown geometry ${geometry}`);
return {
h: nu * fluid.k / length,
nusselt: nu,
reynolds,
prandtl: fluid.pr,
fluid,
};
}
export function naturalConvectionCoefficient(options) {
const fluid = fluidProperties(options.fluid ?? 'air', options.filmTemperature ?? 300);
const length = assertPositive('length', options.length ?? 0.1);
const deltaT = assertPositive('deltaT', options.deltaT ?? 30);
const rayleigh = 9.80665 * fluid.beta * deltaT * length ** 3 / (fluid.nu * fluid.alpha);
const orientation = options.orientation ?? 'vertical';
let nu;
if (orientation === 'vertical') nu = nusseltNaturalConvectionVerticalPlate(rayleigh, fluid.pr);
else if (orientation === 'horizontalUp') nu = nusseltNaturalConvectionHorizontalPlate(rayleigh, fluid.pr, true);
else if (orientation === 'horizontalDown') nu = nusseltNaturalConvectionHorizontalPlate(rayleigh, fluid.pr, false);
else throw new RangeError(`unknown orientation ${orientation}`);
return { h: nu * fluid.k / length, nusselt: nu, rayleigh, prandtl: fluid.pr, fluid };
}
export function channelBulkTemperatureRise(powerW, massFlowRate, cp) {
assertFinite('powerW', powerW);
assertPositive('massFlowRate', massFlowRate);
assertPositive('cp', cp);
return powerW / (massFlowRate * cp);
}
export function massFlowRate(fluidName, velocity, area, temperatureK = 300) {
const fluid = fluidProperties(fluidName, temperatureK);
assertFinite('velocity', velocity);
assertPositive('area', area);
return fluid.rho * Math.abs(velocity) * area;
}
export function coupledChannelWall(options) {
const segments = options.segments ?? 20;
if (!Number.isInteger(segments) || segments < 1) throw new RangeError('segments must be positive integer');
const powerW = assertFinite('powerW', options.powerW ?? 50);
const inletTemperature = options.inletTemperature ?? 300;
const fluidName = options.fluid ?? 'air';
const velocity = options.velocity ?? 2;
const channel = rectangularChannel(options.channelWidth ?? 0.05, options.channelHeight ?? 0.01);
const length = assertPositive('length', options.length ?? 0.2);
const wallAreaPerSegment = (options.wallWidth ?? channel.width) * length / segments;
let bulk = inletTemperature;
const profile = [];
for (let s = 0; s < segments; s++) {
const fluid = fluidProperties(fluidName, bulk);
const mdot = fluid.rho * Math.abs(velocity) * channel.area;
const coeff = convectionCoefficient({
fluid: fluidName,
filmTemperature: bulk,
velocity,
length: channel.hydraulicDiameter,
geometry: 'channel',
});
const segmentPower = powerW / segments;
const wallTemperature = bulk + segmentPower / (coeff.h * wallAreaPerSegment);
profile.push({
segment: s,
x: (s + 0.5) * length / segments,
bulkTemperature: bulk,
wallTemperature,
h: coeff.h,
nusselt: coeff.nusselt,
reynolds: coeff.reynolds,
});
bulk += segmentPower / (mdot * fluid.cp);
}
return {
profile,
outletTemperature: bulk,
maxWallTemperature: Math.max(...profile.map((p) => p.wallTemperature)),
channel,
};
}
export function fanOperatingPoint(systemCurve, fanCurve) {
let lo = 0;
let hi = 10;
for (let iter = 0; iter < 80; iter++) {
const mid = 0.5 * (lo + hi);
const diff = fanCurve(mid) - systemCurve(mid);
if (diff > 0) lo = mid;
else hi = mid;
}
const flow = 0.5 * (lo + hi);
return { volumetricFlow: flow, pressure: systemCurve(flow) };
}
export function pumpingPower(pressureDropPa, volumetricFlow, efficiency = 0.6) {
assertFinite('pressureDropPa', pressureDropPa);
assertFinite('volumetricFlow', volumetricFlow);
assertPositive('efficiency', efficiency);
return Math.abs(pressureDropPa * volumetricFlow) / efficiency;
}
export function logMeanTemperatureDifference(deltaT1, deltaT2) {
assertPositive('deltaT1', deltaT1);
assertPositive('deltaT2', deltaT2);
if (Math.abs(deltaT1 - deltaT2) < 1e-12) return deltaT1;
return (deltaT1 - deltaT2) / Math.log(deltaT1 / deltaT2);
}
export function heatExchangerNTU(options) {
const cHot = assertPositive('cHot', options.cHot);
const cCold = assertPositive('cCold', options.cCold);
const ua = assertPositive('ua', options.ua);
const cMin = Math.min(cHot, cCold);
const cMax = Math.max(cHot, cCold);
const cr = cMin / cMax;
const ntu = ua / cMin;
let effectiveness;
if (options.type === 'counterflow') {
if (Math.abs(cr - 1) < 1e-9) effectiveness = ntu / (1 + ntu);
else effectiveness = (1 - Math.exp(-ntu * (1 - cr))) / (1 - cr * Math.exp(-ntu * (1 - cr)));
} else {
effectiveness = (1 - Math.exp(-ntu * (1 + cr))) / (1 + cr);
}
const qMax = cMin * (options.tHotIn - options.tColdIn);
const heatRate = effectiveness * qMax;
return {
ntu,
effectiveness,
heatRate,
tHotOut: options.tHotIn - heatRate / cHot,
tColdOut: options.tColdIn + heatRate / cCold,
capacityRatio: cr,
};
}
export function clampVelocity(velocity, maxVelocity = 30) {
return clamp(velocity, -maxVelocity, maxVelocity);
}
