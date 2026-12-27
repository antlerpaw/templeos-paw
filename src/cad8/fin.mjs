import { assertFinite, assertPositive } from './units.mjs';
import { getMaterial } from './materials.mjs';
export function finParameterM(h, perimeter, k, crossArea) {
assertPositive('h', h);
assertPositive('perimeter', perimeter);
assertPositive('k', k);
assertPositive('crossArea', crossArea);
return Math.sqrt(h * perimeter / (k * crossArea));
}
export function straightFinEfficiency(m, correctedLength) {
assertPositive('m', m);
assertPositive('correctedLength', correctedLength);
const ml = m * correctedLength;
return Math.tanh(ml) / ml;
}
export function correctedLength(length, thickness) {
assertPositive('length', length);
assertPositive('thickness', thickness);
return length + thickness / 2;
}
export function correctedLengthPin(length, diameter) {
assertPositive('length', length);
assertPositive('diameter', diameter);
return length + diameter / 4;
}
export function rectangularFin(options) {
const material = getMaterial(options.material ?? 'aluminium');
const k = options.k ?? material.k;
const length = assertPositive('length', options.length);
const thickness = assertPositive('thickness', options.thickness);
const width = assertPositive('width', options.width ?? 0.1);
const h = assertPositive('h', options.h ?? 10);
const tBase = options.tBase ?? 350;
const tInf = options.tInf ?? 300;
const perimeter = 2 * (width + thickness);
const crossArea = width * thickness;
const m = finParameterM(h, perimeter, k, crossArea);
const lc = correctedLength(length, thickness);
const efficiency = straightFinEfficiency(m, lc);
const surfaceArea = perimeter * lc;
const heatRate = efficiency * h * surfaceArea * (tBase - tInf);
const effectiveness = heatRate / (h * crossArea * (tBase - tInf));
const thermalResistance = (tBase - tInf) / heatRate;
return {
type: 'rectangular',
m,
correctedLength: lc,
efficiency,
surfaceArea,
crossArea,
perimeter,
heatRate,
effectiveness,
thermalResistance,
tipTemperature: finTipTemperature(tBase, tInf, m, lc),
};
}
export function finTipTemperature(tBase, tInf, m, correctedLengthValue) {
assertFinite('tBase', tBase);
assertFinite('tInf', tInf);
return tInf + (tBase - tInf) / Math.cosh(m * correctedLengthValue);
}
export function finTemperatureProfile(tBase, tInf, m, length, points = 21) {
const out = [];
for (let i = 0; i < points; i++) {
const x = length * i / (points - 1);
const ratio = Math.cosh(m * (length - x)) / Math.cosh(m * length);
out.push({ x, temperature: tInf + (tBase - tInf) * ratio });
}
return out;
}
export function pinFin(options) {
const material = getMaterial(options.material ?? 'aluminium');
const k = options.k ?? material.k;
const length = assertPositive('length', options.length);
const diameter = assertPositive('diameter', options.diameter);
const h = assertPositive('h', options.h ?? 10);
const tBase = options.tBase ?? 350;
const tInf = options.tInf ?? 300;
const perimeter = Math.PI * diameter;
const crossArea = Math.PI * diameter * diameter / 4;
const m = finParameterM(h, perimeter, k, crossArea);
const lc = correctedLengthPin(length, diameter);
const efficiency = straightFinEfficiency(m, lc);
const surfaceArea = perimeter * lc;
const heatRate = efficiency * h * surfaceArea * (tBase - tInf);
return {
type: 'pin',
m,
correctedLength: lc,
efficiency,
surfaceArea,
crossArea,
perimeter,
heatRate,
effectiveness: heatRate / (h * crossArea * (tBase - tInf)),
thermalResistance: (tBase - tInf) / heatRate,
tipTemperature: finTipTemperature(tBase, tInf, m, lc),
};
}
export function triangularFinEfficiency(m, length) {
assertPositive('m', m);
assertPositive('length', length);
const ml = m * length;
const numerator = besselI1(2 * ml);
const denominator = ml * besselI0(2 * ml);
return numerator / denominator;
}
export function parabolicFinEfficiency(m, length) {
assertPositive('m', m);
assertPositive('length', length);
const ml = m * length;
return 2 / (1 + Math.sqrt(1 + (2 * ml) ** 2));
}
export function besselI0(x) {
assertFinite('x', x);
let sum = 1;
let term = 1;
for (let n = 1; n < 60; n++) {
term *= (x * x / 4) / (n * n);
sum += term;
if (term < 1e-15 * sum) break;
}
return sum;
}
export function besselI1(x) {
assertFinite('x', x);
let sum = x / 2;
let term = x / 2;
for (let n = 1; n < 60; n++) {
term *= (x * x / 4) / (n * (n + 1));
sum += term;
if (Math.abs(term) < 1e-15 * Math.abs(sum)) break;
}
return sum;
}
export function besselK0(x) {
assertPositive('x', x);
if (x < 2) {
const y = x * x / 4;
const poly = -0.57721566 + 0.42278420 * y + 0.23069756 * y ** 2
+ 0.03488590 * y ** 3 + 0.00262698 * y ** 4 + 0.00010750 * y ** 5 + 0.00000740 * y ** 6;
return -Math.log(x / 2) * besselI0(x) + poly;
}
const y = 2 / x;
const poly = 1.25331414 - 0.07832358 * y + 0.02189568 * y ** 2
- 0.01062446 * y ** 3 + 0.00587872 * y ** 4 - 0.00251540 * y ** 5 + 0.00053208 * y ** 6;
return poly * Math.exp(-x) / Math.sqrt(x);
}
export function besselK1(x) {
assertPositive('x', x);
if (x < 2) {
const y = x * x / 4;
const poly = 1 + 0.15443144 * y - 0.67278579 * y ** 2 - 0.18156897 * y ** 3
- 0.01919402 * y ** 4 - 0.00110404 * y ** 5 - 0.00004686 * y ** 6;
return Math.log(x / 2) * besselI1(x) + poly / x;
}
const y = 2 / x;
const poly = 1.25331414 + 0.23498619 * y - 0.03655620 * y ** 2
+ 0.01504268 * y ** 3 - 0.00780353 * y ** 4 + 0.00325614 * y ** 5 - 0.00068245 * y ** 6;
return poly * Math.exp(-x) / Math.sqrt(x);
}
export function annularFinEfficiency(options) {
const material = getMaterial(options.material ?? 'aluminium');
const k = options.k ?? material.k;
const rInner = assertPositive('rInner', options.rInner);
const rOuter = assertPositive('rOuter', options.rOuter);
const thickness = assertPositive('thickness', options.thickness);
const h = assertPositive('h', options.h ?? 10);
if (rOuter <= rInner) throw new RangeError('rOuter must exceed rInner');
const r2c = rOuter + thickness / 2;
const m = Math.sqrt(2 * h / (k * thickness));
const numerator = besselK1(m * rInner) * besselI1(m * r2c) - besselI1(m * rInner) * besselK1(m * r2c);
const denominator = besselK0(m * rInner) * besselI1(m * r2c) + besselI0(m * rInner) * besselK1(m * r2c);
const efficiency = (2 * rInner / (m * (r2c * r2c - rInner * rInner))) * (numerator / denominator);
const surfaceArea = 2 * Math.PI * (r2c * r2c - rInner * rInner);
const tBase = options.tBase ?? 350;
const tInf = options.tInf ?? 300;
const heatRate = efficiency * h * surfaceArea * (tBase - tInf);
return {
type: 'annular',
m,
efficiency,
surfaceArea,
heatRate,
thermalResistance: heatRate !== 0 ? (tBase - tInf) / heatRate : Infinity,
correctedOuterRadius: r2c,
};
}
export function overallSurfaceEfficiency(finEfficiency, finArea, totalArea) {
assertFinite('finEfficiency', finEfficiency);
assertPositive('finArea', finArea);
assertPositive('totalArea', totalArea);
if (finArea > totalArea) throw new RangeError('finArea cannot exceed totalArea');
return 1 - (finArea / totalArea) * (1 - finEfficiency);
}
export function heatSink(options) {
const finCount = options.finCount ?? 10;
if (!Number.isInteger(finCount) || finCount < 1) {
throw new RangeError('finCount must be a positive integer');
}
const baseWidth = assertPositive('baseWidth', options.baseWidth ?? 0.1);
const baseLength = assertPositive('baseLength', options.baseLength ?? 0.1);
const baseThickness = assertPositive('baseThickness', options.baseThickness ?? 0.005);
const finHeight = assertPositive('finHeight', options.finHeight ?? 0.03);
const finThickness = assertPositive('finThickness', options.finThickness ?? 0.002);
const h = assertPositive('h', options.h ?? 10);
const tBase = options.tBase ?? 350;
const tInf = options.tInf ?? 300;
const material = options.material ?? 'aluminium';
const single = rectangularFin({
material,
length: finHeight,
thickness: finThickness,
width: baseLength,
h,
tBase,
tInf,
});
const finArea = finCount * single.surfaceArea;
const exposedBaseArea = Math.max(0, baseWidth * baseLength - finCount * finThickness * baseLength);
const totalArea = finArea + exposedBaseArea;
const overall = overallSurfaceEfficiency(single.efficiency, finArea, totalArea);
const heatRate = overall * h * totalArea * (tBase - tInf);
const materialProps = getMaterial(material);
const baseResistance = baseThickness / (materialProps.k * baseWidth * baseLength);
const finSpacing = finCount > 1 ? (baseWidth - finCount * finThickness) / (finCount - 1) : baseWidth;
const mass = materialProps.rho * (baseWidth * baseLength * baseThickness
+ finCount * finHeight * finThickness * baseLength);
return {
finCount,
singleFin: single,
finArea,
exposedBaseArea,
totalArea,
overallEfficiency: overall,
heatRate,
thermalResistance: (tBase - tInf) / heatRate,
baseResistance,
totalResistance: (tBase - tInf) / heatRate + baseResistance,
finSpacing,
mass,
};
}
export function optimalFinSpacingNaturalConvection(channelHeight, deltaT, fluid = 'air') {
assertPositive('channelHeight', channelHeight);
assertPositive('deltaT', deltaT);
let nu = 15.8e-6;
let alpha = 22.5e-6;
let beta = 1 / 300;
if (fluid === 'water') {
nu = 0.85e-6;
alpha = 0.14e-6;
beta = 2.1e-4;
}
const rayleighStar = 9.80665 * beta * deltaT * channelHeight ** 3 / (nu * alpha);
const spacing = 2.71 * channelHeight / Math.pow(rayleighStar, 0.25);
return { spacing, rayleighStar };
}
export function optimalFinThickness(h, k, length) {
assertPositive('h', h);
assertPositive('k', k);
assertPositive('length', length);
const mlOptimum = 1.4192;
const m = mlOptimum / length;
return 2 * h / (k * m * m);
}
export function finVolumeRectangular(length, thickness, width) {
return assertPositive('length', length) * assertPositive('thickness', thickness) * assertPositive('width', width);
}
export function searchHeatSinkDesign(options = {}) {
const powerW = options.powerW ?? 50;
const tAmbient = options.tAmbient ?? 300;
const tMax = options.tMax ?? 360;
const h = options.h ?? 25;
const baseWidth = options.baseWidth ?? 0.1;
const baseLength = options.baseLength ?? 0.1;
const candidates = [];
for (const finCount of [5, 8, 10, 13, 16, 20, 25, 30]) {
for (const finHeight of [0.015, 0.025, 0.04, 0.06]) {
for (const finThickness of [0.001, 0.002, 0.003]) {
if (finCount * finThickness >= baseWidth) continue;
const design = heatSink({
finCount,
finHeight,
finThickness,
baseWidth,
baseLength,
h,
tBase: tMax,
tInf: tAmbient,
material: options.material ?? 'aluminium',
});
const baseTemperature = tAmbient + powerW * design.totalResistance;
candidates.push({
finCount,
finHeight,
finThickness,
mass: design.mass,
thermalResistance: design.totalResistance,
baseTemperature,
feasible: baseTemperature <= tMax,
overallEfficiency: design.overallEfficiency,
});
}
}
}
candidates.sort((a, b) => {
if (a.feasible !== b.feasible) return a.feasible ? -1 : 1;
return a.mass - b.mass;
});
return { best: candidates[0], candidates };
}
export function pinFinArray(options = {}) {
const rows = options.rows ?? 5;
const columns = options.columns ?? 5;
const diameter = assertPositive('diameter', options.diameter ?? 0.003);
const length = assertPositive('length', options.length ?? 0.02);
const h = assertPositive('h', options.h ?? 50);
const baseArea = assertPositive('baseArea', options.baseArea ?? 0.01);
const tBase = options.tBase ?? 350;
const tInf = options.tInf ?? 300;
const single = pinFin({ diameter, length, h, tBase, tInf, material: options.material });
const count = rows * columns;
const finArea = count * single.surfaceArea;
const exposed = Math.max(0, baseArea - count * single.crossArea);
const totalArea = finArea + exposed;
const overall = overallSurfaceEfficiency(single.efficiency, finArea, totalArea);
const heatRate = overall * h * totalArea * (tBase - tInf);
return {
count,
singleFin: single,
finArea,
totalArea,
overallEfficiency: overall,
heatRate,
thermalResistance: (tBase - tInf) / heatRate,
};
}
