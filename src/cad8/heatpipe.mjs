import { assertFinite, assertPositive, interpolateTable, clamp } from './units.mjs';
const FLUIDS = {
water: {
name: 'water',
table: [
[280, 999, 4192, 0.582, 1.43e-3, 2485e3, 0.074, 0.00072, 2339],
[300, 997, 4182, 0.607, 0.855e-3, 2431e3, 0.072, 0.00071, 3536],
[350, 974, 4195, 0.668, 0.375e-3, 2318e3, 0.063, 0.00062, 41680],
[400, 937, 4256, 0.688, 0.217e-3, 2183e3, 0.053, 0.00051, 245700],
],
molarMass: 0.018,
gamma: 1.33,
gasConstant: 461.5,
},
ammonia: {
name: 'ammonia',
table: [
[240, 682, 4400, 0.55, 0.25e-3, 1369e3, 0.032, 0.00072, 190000],
[280, 610, 4700, 0.48, 0.15e-3, 1220e3, 0.023, 0.00068, 857000],
[320, 540, 5200, 0.40, 0.10e-3, 1020e3, 0.014, 0.00064, 2600000],
],
molarMass: 0.017,
gamma: 1.31,
gasConstant: 488,
},
methanol: {
name: 'methanol',
table: [
[280, 800, 2500, 0.20, 0.70e-3, 1170e3, 0.024, 0.0010, 5500],
[320, 760, 2600, 0.20, 0.40e-3, 1100e3, 0.020, 0.0010, 43000],
[360, 710, 2800, 0.19, 0.25e-3, 1000e3, 0.015, 0.0010, 180000],
],
molarMass: 0.032,
gamma: 1.20,
gasConstant: 260,
},
acetone: {
name: 'acetone',
table: [
[280, 790, 2150, 0.16, 0.36e-3, 540e3, 0.025, 0.0008, 15000],
[320, 750, 2250, 0.15, 0.25e-3, 510e3, 0.020, 0.0008, 80000],
[360, 700, 2400, 0.14, 0.18e-3, 460e3, 0.014, 0.0008, 280000],
],
molarMass: 0.058,
gamma: 1.13,
gasConstant: 143,
},
ethanol: {
name: 'ethanol',
table: [
[280, 800, 2400, 0.17, 1.4e-3, 900e3, 0.024, 0.0010, 2200],
[320, 770, 2600, 0.17, 0.70e-3, 860e3, 0.020, 0.0010, 24000],
[360, 730, 2900, 0.16, 0.40e-3, 800e3, 0.015, 0.0010, 120000],
],
molarMass: 0.046,
gamma: 1.13,
gasConstant: 181,
},
};
export function listHeatPipeFluids() {
return Object.keys(FLUIDS);
}
export function heatPipeFluid(name, temperatureK = 300) {
const fluid = FLUIDS[String(name).toLowerCase()];
if (!fluid) throw new RangeError(`unknown heat pipe fluid ${name}`);
assertPositive('temperatureK', temperatureK);
const column = (col) => interpolateTable(fluid.table.map((row) => [row[0], row[col]]), temperatureK);
const rhoLiquid = column(1);
const cpLiquid = column(2);
const kLiquid = column(3);
const muLiquid = column(4);
const hFg = column(5);
const surfaceTension = column(6);
const muVapor = column(7);
const saturationPressure = column(8);
const rhoVapor = saturationPressure / (fluid.gasConstant * temperatureK);
return {
name: fluid.name,
temperatureK,
rhoLiquid,
cpLiquid,
kLiquid,
muLiquid,
hFg,
surfaceTension,
muVapor,
saturationPressure,
rhoVapor,
molarMass: fluid.molarMass,
gamma: fluid.gamma,
gasConstant: fluid.gasConstant,
figureOfMerit: rhoLiquid * surfaceTension * hFg / muLiquid,
};
}
const WICKS = {
sintered: { porosity: 0.5, poreRadiusFactor: 0.21, permeabilityFactor: 0.00005 },
screen: { porosity: 0.65, poreRadiusFactor: 0.5, permeabilityFactor: 0.0002 },
groove: { porosity: 0.8, poreRadiusFactor: 1.0, permeabilityFactor: 0.001 },
};
export function wickProperties(type, particleDiameter = 100e-6) {
const wick = WICKS[type];
if (!wick) throw new RangeError(`unknown wick type ${type}`);
assertPositive('particleDiameter', particleDiameter);
const poreRadius = wick.poreRadiusFactor * particleDiameter;
const permeability = wick.permeabilityFactor * particleDiameter * particleDiameter;
return {
type,
porosity: wick.porosity,
poreRadius,
permeability,
particleDiameter,
};
}
export function capillaryPressure(fluid, poreRadius, contactAngleRad = 0) {
assertPositive('poreRadius', poreRadius);
return 2 * fluid.surfaceTension * Math.cos(contactAngleRad) / poreRadius;
}
export function heatPipeLimits(options = {}) {
const temperatureK = options.temperatureK ?? 320;
const fluid = heatPipeFluid(options.fluid ?? 'water', temperatureK);
const wick = wickProperties(options.wick ?? 'sintered', options.particleDiameter ?? 100e-6);
const diameter = assertPositive('diameter', options.diameter ?? 0.006);
const length = assertPositive('length', options.length ?? 0.2);
const evaporatorLength = options.evaporatorLength ?? length * 0.25;
const condenserLength = options.condenserLength ?? length * 0.25;
const effectiveLength = length - 0.5 * (evaporatorLength + condenserLength);
const wallThickness = options.wallThickness ?? 0.0005;
const wickThickness = options.wickThickness ?? 0.0005;
const vaporDiameter = Math.max(diameter - 2 * (wallThickness + wickThickness), diameter * 0.2);
const vaporArea = Math.PI * vaporDiameter * vaporDiameter / 4;
const wickArea = Math.PI / 4 * ((diameter - 2 * wallThickness) ** 2 - vaporDiameter ** 2);
const tiltRad = options.tiltRad ?? 0;
const gravityHead = fluid.rhoLiquid * 9.80665 * length * Math.sin(tiltRad);
const capillary = capillaryPressure(fluid, wick.poreRadius, options.contactAngleRad ?? 0);
const availablePressure = Math.max(capillary - gravityHead, 0);
const liquidResistance = fluid.muLiquid * effectiveLength / (wick.permeability * wickArea * fluid.rhoLiquid * fluid.hFg);
const vaporResistance = 8 * fluid.muVapor * effectiveLength
/ (Math.PI * Math.pow(vaporDiameter / 2, 4) * fluid.rhoVapor * fluid.hFg);
const capillaryLimit = availablePressure / Math.max(liquidResistance + vaporResistance, 1e-30);
const sonicLimit = vaporArea * fluid.rhoVapor * fluid.hFg
* Math.sqrt(fluid.gamma * fluid.gasConstant * temperatureK / (2 * (fluid.gamma + 1)));
const entrainmentLimit = vaporArea * fluid.hFg
* Math.sqrt(fluid.surfaceTension * fluid.rhoVapor / (2 * wick.poreRadius));
const boilingLimit = 2 * Math.PI * effectiveLength * fluid.kLiquid * temperatureK
/ (fluid.hFg * fluid.rhoVapor * Math.log(Math.max((diameter - 2 * wallThickness) / vaporDiameter, 1.01)))
* (2 * fluid.surfaceTension / Math.max(options.nucleationRadius ?? 2.5e-7, 1e-9)
- capillary) / Math.max(fluid.saturationPressure, 1);
const limits = {
capillary: capillaryLimit,
sonic: sonicLimit,
entrainment: entrainmentLimit,
boiling: Math.max(boilingLimit, 0),
};
const maxPower = Math.min(...Object.values(limits));
const limitingFactor = Object.entries(limits).sort((a, b) => a[1] - b[1])[0][0];
return {
fluid,
wick,
effectiveLength,
vaporDiameter,
vaporArea,
wickArea,
capillaryPressure: capillary,
gravityHead,
availablePressure,
limits,
maxPower,
limitingFactor,
};
}
export function heatPipeThermalResistance(options = {}) {
const limits = heatPipeLimits(options);
const fluid = limits.fluid;
const length = options.length ?? 0.2;
const evaporatorLength = options.evaporatorLength ?? length * 0.25;
const condenserLength = options.condenserLength ?? length * 0.25;
const diameter = options.diameter ?? 0.006;
const wallThickness = options.wallThickness ?? 0.0005;
const wickThickness = options.wickThickness ?? 0.0005;
const wallK = options.wallK ?? 401;
const wickEffectiveK = wickEffectiveConductivity(fluid, limits.wick.porosity, wallK);
const evaporatorArea = Math.PI * diameter * evaporatorLength;
const condenserArea = Math.PI * diameter * condenserLength;
const wallResistanceEvap = wallThickness / (wallK * evaporatorArea);
const wallResistanceCond = wallThickness / (wallK * condenserArea);
const wickResistanceEvap = wickThickness / (wickEffectiveK * evaporatorArea);
const wickResistanceCond = wickThickness / (wickEffectiveK * condenserArea);
const vaporResistance = options.vaporResistance ?? 0.005;
const interfaceResistance = options.interfaceResistance ?? 0.02;
const total = wallResistanceEvap + wallResistanceCond + wickResistanceEvap
+ wickResistanceCond + vaporResistance + interfaceResistance;
const effectiveConductivity = length / (total * Math.PI * diameter * diameter / 4);
return {
total,
effectiveConductivity,
wickEffectiveK,
components: {
wallEvaporator: wallResistanceEvap,
wallCondenser: wallResistanceCond,
wickEvaporator: wickResistanceEvap,
wickCondenser: wickResistanceCond,
vapor: vaporResistance,
interface: interfaceResistance,
},
limits,
};
}
export function wickEffectiveConductivity(fluid, porosity, solidK) {
assertFinite('porosity', porosity);
assertPositive('solidK', solidK);
const eps = clamp(porosity, 0, 1);
const numerator = fluid.kLiquid * (fluid.kLiquid + solidK - (1 - eps) * (fluid.kLiquid - solidK));
const denominator = fluid.kLiquid + solidK + (1 - eps) * (fluid.kLiquid - solidK);
return numerator / denominator;
}
export function heatPipeTemperatureDrop(powerW, options = {}) {
assertFinite('powerW', powerW);
const resistance = heatPipeThermalResistance(options);
const drop = powerW * resistance.total;
const dryout = powerW > resistance.limits.maxPower;
return {
powerW,
temperatureDrop: drop,
thermalResistance: resistance.total,
effectiveConductivity: resistance.effectiveConductivity,
maxPower: resistance.limits.maxPower,
limitingFactor: resistance.limits.limitingFactor,
dryout,
margin: resistance.limits.maxPower - powerW,
};
}
export function vapourChamber(options = {}) {
const width = assertPositive('width', options.width ?? 0.08);
const depth = assertPositive('depth', options.depth ?? 0.08);
const thickness = assertPositive('thickness', options.thickness ?? 0.003);
const powerW = options.powerW ?? 50;
const pipe = heatPipeTemperatureDrop(powerW, {
...options,
diameter: Math.min(width, depth),
length: Math.max(width, depth),
});
const spreading = 1 / (4 * 401 * Math.sqrt((options.sourceArea ?? 0.0004) / Math.PI));
return {
width,
depth,
thickness,
area: width * depth,
thermalResistance: pipe.thermalResistance * 0.5 + spreading * 0.2,
temperatureDrop: powerW * (pipe.thermalResistance * 0.5 + spreading * 0.2),
maxPower: pipe.maxPower * 2,
dryout: powerW > pipe.maxPower * 2,
};
}
export function heatPipeTransient(options = {}) {
const powerW = options.powerW ?? 30;
const tCondenser = options.tCondenser ?? 300;
const duration = options.duration ?? 60;
const dt = options.dt ?? 0.5;
const thermalMass = options.thermalMass ?? 20;
let tEvaporator = options.tInitial ?? tCondenser;
const resistance = heatPipeThermalResistance(options).total;
const history = [];
for (let time = 0; time <= duration; time += dt) {
history.push({ time, tEvaporator, tCondenser });
const heatOut = (tEvaporator - tCondenser) / resistance;
tEvaporator += dt * (powerW - heatOut) / thermalMass;
}
return {
history,
finalTemperature: tEvaporator,
steadyTemperature: tCondenser + powerW * resistance,
timeConstant: thermalMass * resistance,
};
}
export function selectHeatPipe(powerW, options = {}) {
assertPositive('powerW', powerW);
const candidates = [];
for (const diameter of [0.003, 0.004, 0.005, 0.006, 0.008, 0.01]) {
for (const fluid of listHeatPipeFluids()) {
try {
const result = heatPipeTemperatureDrop(powerW, { ...options, diameter, fluid });
candidates.push({ diameter, fluid, ...result });
} catch {
continue;
}
}
}
candidates.sort((a, b) => {
if (a.dryout !== b.dryout) return a.dryout ? 1 : -1;
return a.temperatureDrop - b.temperatureDrop;
});
return { best: candidates[0], candidates };
}
