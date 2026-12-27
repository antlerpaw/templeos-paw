import {
  G, HydraulicsError, NU_WATER_20C, bisect, brent, circleArea, clamp,
  flowRegime, requireFinite, requireNonNegative, requirePositive,
  reynoldsNumber, signPow, velocityFromFlow, velocityHead,
} from "./core.mjs";

export const ROUGHNESS_M = Object.freeze({
  glass: 0.0000015,
  drawnCopper: 0.0000015,
  pvc: 0.0000015,
  pe: 0.000007,
  hdpe: 0.000007,
  stainlessSteel: 0.000015,
  commercialSteel: 0.000045,
  weldedSteel: 0.000045,
  galvanizedIron: 0.00015,
  castIron: 0.00026,
  ductileIronCementLined: 0.00012,
  ductileIronUnlined: 0.00025,
  concreteSmooth: 0.0003,
  concreteRough: 0.003,
  rivetedSteel: 0.0009,
  woodStave: 0.00018,
  clayTile: 0.00015,
  asbestosCement: 0.000025,
  agedCastIron: 0.001,
  heavilyTuberculated: 0.003,
});
export const HAZEN_WILLIAMS_C = Object.freeze({
  pvc: 150,
  pe: 150,
  hdpe: 150,
  glass: 140,
  drawnCopper: 140,
  stainlessSteel: 140,
  commercialSteel: 140,
  weldedSteel: 140,
  galvanizedIron: 120,
  castIron: 130,
  ductileIronCementLined: 140,
  ductileIronUnlined: 130,
  concreteSmooth: 130,
  concreteRough: 110,
  rivetedSteel: 110,
  woodStave: 120,
  clayTile: 110,
  asbestosCement: 140,
  agedCastIron: 100,
  heavilyTuberculated: 80,
});
export function roughnessFor(material) {
  const value = ROUGHNESS_M[material];
  if (value === undefined) throw new HydraulicsError(`unknown pipe material: ${material}`, "VALIDATION");
  return value;
}
export function hazenWilliamsCFor(material) {
  const value = HAZEN_WILLIAMS_C[material];
  if (value === undefined) throw new HydraulicsError(`unknown pipe material: ${material}`, "VALIDATION");
  return value;
}
export function colebrookResidual(invSqrtF, reynolds, relativeRoughness) {
  return invSqrtF + 2 * Math.log10(relativeRoughness / 3.7 + (2.51 * invSqrtF) / reynolds);
}
export function frictionFactorColebrook(reynolds, relativeRoughness) {
  requirePositive(reynolds, "reynolds");
  requireNonNegative(relativeRoughness, "relativeRoughness");
  if (reynolds < 2300) return 64 / reynolds;
  const guess = frictionFactorHaaland(reynolds, relativeRoughness);
  let invSqrtF = 1 / Math.sqrt(guess);
  for (let i = 0; i < 100; i++) {
    const next = -2 * Math.log10(relativeRoughness / 3.7 + (2.51 * invSqrtF) / reynolds);
    if (Math.abs(next - invSqrtF) < 1e-13) {
      invSqrtF = next;
      break;
    }
    invSqrtF = next;
  }
  return 1 / invSqrtF ** 2;
}
export function frictionFactorHaaland(reynolds, relativeRoughness) {
  requirePositive(reynolds, "reynolds");
  requireNonNegative(relativeRoughness, "relativeRoughness");
  if (reynolds < 2300) return 64 / reynolds;
  const term = (relativeRoughness / 3.7) ** 1.11 + 6.9 / reynolds;
  return (-1.8 * Math.log10(term)) ** -2;
}
export function frictionFactorSwameeJain(reynolds, relativeRoughness) {
  requirePositive(reynolds, "reynolds");
  requireNonNegative(relativeRoughness, "relativeRoughness");
  if (reynolds < 2300) return 64 / reynolds;
  const denom = Math.log10(relativeRoughness / 3.7 + 5.74 / reynolds ** 0.9);
  return 0.25 / denom ** 2;
}
export function frictionFactorChurchill(reynolds, relativeRoughness) {
  requirePositive(reynolds, "reynolds");
  requireNonNegative(relativeRoughness, "relativeRoughness");
  const aTerm = (-2.457 * Math.log((7 / reynolds) ** 0.9 + 0.27 * relativeRoughness)) ** 16;
  const bTerm = (37530 / reynolds) ** 16;
  const laminar = (8 / reynolds) ** 12;
  const turbulent = (aTerm + bTerm) ** -1.5;
  return 8 * (laminar + turbulent) ** (1 / 12);
}
export function frictionFactorSerghides(reynolds, relativeRoughness) {
  requirePositive(reynolds, "reynolds");
  requireNonNegative(relativeRoughness, "relativeRoughness");
  if (reynolds < 2300) return 64 / reynolds;
  const a = -2 * Math.log10(relativeRoughness / 3.7 + 12 / reynolds);
  const b = -2 * Math.log10(relativeRoughness / 3.7 + (2.51 * a) / reynolds);
  const c = -2 * Math.log10(relativeRoughness / 3.7 + (2.51 * b) / reynolds);
  const invSqrtF = a - ((b - a) ** 2) / (c - 2 * b + a);
  return 1 / invSqrtF ** 2;
}
export function frictionFactorFullyRough(relativeRoughness) {
  requirePositive(relativeRoughness, "relativeRoughness");
  return (-2 * Math.log10(relativeRoughness / 3.7)) ** -2;
}
export function frictionFactorSmoothPipe(reynolds) {
  requirePositive(reynolds, "reynolds");
  if (reynolds < 2300) return 64 / reynolds;
  if (reynolds < 1e5) return 0.3164 * reynolds ** -0.25;
  return 0.0032 + 0.221 * reynolds ** -0.237;
}
export function frictionFactor(reynolds, relativeRoughness, method = "colebrook") {
  switch (method) {
    case "colebrook": return frictionFactorColebrook(reynolds, relativeRoughness);
    case "haaland": return frictionFactorHaaland(reynolds, relativeRoughness);
    case "swamee-jain": return frictionFactorSwameeJain(reynolds, relativeRoughness);
    case "churchill": return frictionFactorChurchill(reynolds, relativeRoughness);
    case "serghides": return frictionFactorSerghides(reynolds, relativeRoughness);
    default: throw new HydraulicsError(`unknown friction method: ${method}`, "VALIDATION");
  }
}
export function moodyChartData(reynoldsValues, relativeRoughnessValues) {
  const rows = [];
  for (const rr of relativeRoughnessValues) {
    for (const re of reynoldsValues) {
      rows.push({ reynolds: re, relativeRoughness: rr, frictionFactor: frictionFactorColebrook(re, rr) });
    }
  }
  return rows;
}
export function normalizePipe(pipe) {
  if (!pipe || typeof pipe !== "object") throw new HydraulicsError("pipe must be an object", "VALIDATION");
  const diameter = pipe.diameter ?? pipe.innerDiameter;
  requirePositive(diameter, "pipe.diameter");
  const length = pipe.length ?? 0;
  requireNonNegative(length, "pipe.length");
  let roughness = pipe.roughness;
  if (roughness === undefined && pipe.material) roughness = roughnessFor(pipe.material);
  if (roughness === undefined) roughness = ROUGHNESS_M.commercialSteel;
  requireNonNegative(roughness, "pipe.roughness");
  const minorK = pipe.minorK ?? pipe.minorLossCoefficient ?? 0;
  requireNonNegative(minorK, "pipe.minorK");
  return {
    id: pipe.id ?? null,
    diameter,
    length,
    roughness,
    relativeRoughness: roughness / diameter,
    minorK,
    material: pipe.material ?? null,
    hazenWilliamsC: pipe.hazenWilliamsC ?? (pipe.material ? hazenWilliamsCFor(pipe.material) : 130),
    checkValve: Boolean(pipe.checkValve),
  };
}
export function pipeHeadLoss(pipeInput, flow, options = {}) {
  const pipe = normalizePipe(pipeInput);
  requireFinite(flow, "flow");
  const nu = options.kinematicViscosity ?? NU_WATER_20C;
  const density = options.density ?? 998.2;
  const method = options.method ?? "colebrook";
  const area = circleArea(pipe.diameter);
  const velocity = flow / area;
  if (flow === 0) {
    return {
      flow: 0, velocity: 0, reynolds: 0, regime: "no-flow", frictionFactor: 0,
      frictionLoss: 0, minorLoss: 0, headLoss: 0, pressureDropPa: 0,
      velocityHead: 0, hydraulicGradient: 0, wallShearPa: 0,
    };
  }
  const re = reynoldsNumber(velocity, pipe.diameter, nu);
  const f = frictionFactor(re, pipe.relativeRoughness, method);
  const vh = velocityHead(velocity);
  const frictionLoss = f * (pipe.length / pipe.diameter) * vh;
  const minorLoss = pipe.minorK * vh;
  const signedFriction = Math.sign(flow) * frictionLoss;
  const signedMinor = Math.sign(flow) * minorLoss;
  const headLoss = signedFriction + signedMinor;
  return {
    flow,
    velocity,
    reynolds: re,
    regime: flowRegime(re),
    frictionFactor: f,
    frictionLoss: signedFriction,
    minorLoss: signedMinor,
    headLoss,
    pressureDropPa: density * G * headLoss,
    velocityHead: vh,
    hydraulicGradient: pipe.length > 0 ? headLoss / pipe.length : 0,
    wallShearPa: (f / 8) * density * velocity ** 2,
  };
}
export function darcyWeisbachHeadLoss({ length, diameter, velocity, frictionFactor: f }) {
  requireNonNegative(length, "length");
  requirePositive(diameter, "diameter");
  requireFinite(velocity, "velocity");
  requireNonNegative(f, "frictionFactor");
  return Math.sign(velocity) * f * (length / diameter) * velocityHead(velocity);
}
export function hazenWilliamsHeadLoss(pipeInput, flow) {
  const pipe = normalizePipe(pipeInput);
  requireFinite(flow, "flow");
  const c = pipe.hazenWilliamsC;
  const gradient = (10.67 * Math.abs(flow) ** 1.852) / (c ** 1.852 * pipe.diameter ** 4.87);
  return Math.sign(flow) * gradient * pipe.length;
}
export function hazenWilliamsFlow(pipeInput, headLoss) {
  const pipe = normalizePipe(pipeInput);
  requireFinite(headLoss, "headLoss");
  if (pipe.length === 0) throw new HydraulicsError("length required for hazenWilliamsFlow", "VALIDATION");
  const gradient = Math.abs(headLoss) / pipe.length;
  const flow = 0.278 * pipe.hazenWilliamsC * pipe.diameter ** 2.63 * gradient ** 0.54;
  return Math.sign(headLoss) * flow;
}
export function chezyHeadLoss({ length, diameter, velocity, chezyC }) {
  requirePositive(chezyC, "chezyC");
  const hydraulicRadius = diameter / 4;
  return Math.sign(velocity) * (length * velocity ** 2) / (chezyC ** 2 * hydraulicRadius);
}
export function manningPipeHeadLoss(pipeInput, flow, manningN) {
  const pipe = normalizePipe(pipeInput);
  requirePositive(manningN, "manningN");
  const area = circleArea(pipe.diameter);
  const hydraulicRadius = pipe.diameter / 4;
  const gradient = (manningN * Math.abs(flow) / (area * hydraulicRadius ** (2 / 3))) ** 2;
  return Math.sign(flow) * gradient * pipe.length;
}
export function flowForHeadLoss(pipeInput, headLoss, options = {}) {
  const pipe = normalizePipe(pipeInput);
  requireFinite(headLoss, "headLoss");
  if (headLoss === 0) return 0;
  if (pipe.checkValve && headLoss < 0) return 0;
  const target = Math.abs(headLoss);
  const fn = (q) => Math.abs(pipeHeadLoss(pipe, q, options).headLoss) - target;
  let hi = options.maxFlow ?? 10;
  while (fn(hi) < 0 && hi < 1e6) hi *= 2;
  const solved = brent(fn, 0, hi, { tol: 1e-13 });
  return Math.sign(headLoss) * solved.root;
}
export function diameterForFlowAndGradient(flow, gradient, options = {}) {
  requirePositive(Math.abs(flow), "flow");
  requirePositive(gradient, "gradient");
  const roughness = options.roughness ?? ROUGHNESS_M.commercialSteel;
  const length = options.length ?? 1000;
  const target = gradient * length;
  const fn = (d) => Math.abs(pipeHeadLoss({ diameter: d, length, roughness, minorK: options.minorK ?? 0 }, flow, options).headLoss) - target;
  const solved = brent(fn, 0.005, 5, { tol: 1e-12 });
  return solved.root;
}
export function diameterForVelocity(flow, targetVelocity) {
  requirePositive(Math.abs(flow), "flow");
  requirePositive(targetVelocity, "targetVelocity");
  return Math.sqrt((4 * Math.abs(flow)) / (Math.PI * targetVelocity));
}
export function pipeResistanceCoefficient(pipeInput, referenceFlow, options = {}) {
  const loss = pipeHeadLoss(pipeInput, referenceFlow, options).headLoss;
  if (referenceFlow === 0) throw new HydraulicsError("referenceFlow must be non-zero", "VALIDATION");
  return loss / signPow(referenceFlow, 2);
}
export function headLossDerivative(pipeInput, flow, options = {}) {
  const pipe = normalizePipe(pipeInput);
  const eps = Math.max(1e-7, Math.abs(flow) * 1e-6);
  const plus = pipeHeadLoss(pipe, flow + eps, options).headLoss;
  const minus = pipeHeadLoss(pipe, flow - eps, options).headLoss;
  return (plus - minus) / (2 * eps);
}
export const FITTING_K = Object.freeze({
  sharpEntrance: 0.5,
  roundedEntrance: 0.05,
  reentrantEntrance: 0.78,
  exitLoss: 1.0,
  gateValveOpen: 0.15,
  gateValveHalf: 2.1,
  globeValveOpen: 10,
  angleValveOpen: 5,
  swingCheckValve: 2.5,
  ballValveOpen: 0.05,
  butterflyValveOpen: 0.6,
  elbow90Flanged: 0.3,
  elbow90Threaded: 1.5,
  elbow45Flanged: 0.2,
  elbow45Threaded: 0.4,
  teeThrough: 0.6,
  teeBranch: 1.8,
  union: 0.08,
  coupling: 0.04,
  suddenExpansionBase: 0,
  strainerClean: 1.5,
  footValve: 2.5,
  reducerGradual: 0.15,
});
export function fittingK(name) {
  const value = FITTING_K[name];
  if (value === undefined) throw new HydraulicsError(`unknown fitting: ${name}`, "VALIDATION");
  return value;
}
export function totalMinorK(fittings) {
  if (!Array.isArray(fittings)) throw new HydraulicsError("fittings must be an array", "VALIDATION");
  let total = 0;
  for (const item of fittings) {
    if (typeof item === "string") {
      total += fittingK(item);
    } else if (item && typeof item === "object") {
      const count = item.count ?? 1;
      requireNonNegative(count, "fitting.count");
      const k = item.k ?? item.K ?? fittingK(item.type);
      requireNonNegative(k, "fitting.k");
      total += count * k;
    } else {
      throw new HydraulicsError(`invalid fitting entry: ${item}`, "VALIDATION");
    }
  }
  return total;
}
export function suddenExpansionK(diameterIn, diameterOut) {
  requirePositive(diameterIn, "diameterIn");
  requirePositive(diameterOut, "diameterOut");
  const ratio = circleArea(diameterIn) / circleArea(diameterOut);
  return (1 - ratio) ** 2;
}
export function suddenContractionK(diameterIn, diameterOut) {
  requirePositive(diameterIn, "diameterIn");
  requirePositive(diameterOut, "diameterOut");
  const ratio = circleArea(diameterOut) / circleArea(diameterIn);
  if (ratio >= 1) return 0;
  return 0.5 * (1 - ratio);
}
export function gradualExpansionK(diameterIn, diameterOut, angleDegrees) {
  requirePositive(angleDegrees, "angleDegrees");
  const base = suddenExpansionK(diameterIn, diameterOut);
  const factor = angleDegrees <= 7 ? 0.25 : angleDegrees <= 15 ? 0.45 : angleDegrees <= 30 ? 0.7 : 1;
  return base * factor;
}
export function valveKFromOpening(valveType, openingFraction) {
  requireFinite(openingFraction, "openingFraction");
  const open = clamp(openingFraction, 0.01, 1);
  const baseK = {
    gate: 0.15, globe: 10, ball: 0.05, butterfly: 0.6, angle: 5, needle: 2,
  }[valveType];
  if (baseK === undefined) throw new HydraulicsError(`unknown valve type: ${valveType}`, "VALIDATION");
  const exponent = valveType === "butterfly" ? 3.5 : valveType === "gate" ? 4 : 2.5;
  return baseK * open ** -exponent;
}
export function equivalentLength(minorK, diameter, frictionFactorValue) {
  requireNonNegative(minorK, "minorK");
  requirePositive(diameter, "diameter");
  requirePositive(frictionFactorValue, "frictionFactor");
  return (minorK * diameter) / frictionFactorValue;
}
export function seriesPipesHeadLoss(pipes, flow, options = {}) {
  const details = pipes.map((p) => pipeHeadLoss(p, flow, options));
  return {
    flow,
    headLoss: details.reduce((s, d) => s + d.headLoss, 0),
    details,
  };
}
export function parallelPipesFlow(pipes, headLoss, options = {}) {
  const flows = pipes.map((p) => flowForHeadLoss(p, headLoss, options));
  return {
    headLoss,
    totalFlow: flows.reduce((s, q) => s + q, 0),
    flows,
  };
}
export function parallelPipesHeadLoss(pipes, totalFlow, options = {}) {
  requireFinite(totalFlow, "totalFlow");
  if (totalFlow === 0) return { totalFlow: 0, headLoss: 0, flows: pipes.map(() => 0) };
  const fn = (h) => parallelPipesFlow(pipes, h, options).totalFlow - totalFlow;
  let hi = 1;
  while (fn(hi) < 0 && hi < 1e7) hi *= 2;
  const solved = bisect(fn, 0, hi, { tol: 1e-12 });
  const split = parallelPipesFlow(pipes, solved.root, options);
  return { totalFlow, headLoss: solved.root, flows: split.flows };
}
export function equivalentPipeSeries(pipes, referenceFlow, options = {}) {
  const total = seriesPipesHeadLoss(pipes, referenceFlow, options).headLoss;
  const length = pipes.reduce((s, p) => s + normalizePipe(p).length, 0);
  return { length, headLossAtReference: total, resistance: total / signPow(referenceFlow, 2) };
}
export function hydraulicDiameter(area, wettedPerimeter) {
  requirePositive(area, "area");
  requirePositive(wettedPerimeter, "wettedPerimeter");
  return (4 * area) / wettedPerimeter;
}
export function rectangularDuct(width, height) {
  requirePositive(width, "width");
  requirePositive(height, "height");
  const area = width * height;
  const perimeter = 2 * (width + height);
  return { area, wettedPerimeter: perimeter, hydraulicDiameter: hydraulicDiameter(area, perimeter) };
}
export function annulus(innerDiameter, outerDiameter) {
  requirePositive(innerDiameter, "innerDiameter");
  requirePositive(outerDiameter, "outerDiameter");
  if (outerDiameter <= innerDiameter) throw new HydraulicsError("outerDiameter must exceed innerDiameter", "VALIDATION");
  const area = (Math.PI / 4) * (outerDiameter ** 2 - innerDiameter ** 2);
  const perimeter = Math.PI * (outerDiameter + innerDiameter);
  return { area, wettedPerimeter: perimeter, hydraulicDiameter: outerDiameter - innerDiameter };
}
export function nonCircularHeadLoss({ area, wettedPerimeter, length, flow, roughness = 0.000045, nu = NU_WATER_20C }) {
  const dh = hydraulicDiameter(area, wettedPerimeter);
  const velocity = flow / area;
  const re = reynoldsNumber(velocity, dh, nu);
  const f = frictionFactorColebrook(re, roughness / dh);
  return {
    hydraulicDiameter: dh,
    velocity,
    reynolds: re,
    frictionFactor: f,
    headLoss: Math.sign(flow) * f * (length / dh) * velocityHead(velocity),
  };
}
export function laminarHeadLossExact({ length, diameter, flow, nu = NU_WATER_20C, density = 998.2 }) {
  requirePositive(diameter, "diameter");
  const mu = density * nu;
  const pressureDrop = (128 * mu * length * flow) / (Math.PI * diameter ** 4);
  return { pressureDropPa: pressureDrop, headLoss: pressureDrop / (density * G) };
}
export function agedRoughness(initialRoughness, years, growthRatePerYear = 0.000025) {
  requireNonNegative(initialRoughness, "initialRoughness");
  requireNonNegative(years, "years");
  requireNonNegative(growthRatePerYear, "growthRatePerYear");
  return initialRoughness + growthRatePerYear * years;
}
export function hazenWilliamsCAged(initialC, years, decayPerYear = 0.5) {
  requirePositive(initialC, "initialC");
  requireNonNegative(years, "years");
  return Math.max(40, initialC - decayPerYear * years);
}
export function velocityAssessment(velocity, application = "distribution") {
  const limits = {
    distribution: { min: 0.3, max: 2.5 },
    suction: { min: 0.3, max: 1.5 },
    discharge: { min: 0.5, max: 3.5 },
    gravityMain: { min: 0.5, max: 2.0 },
    sewer: { min: 0.6, max: 3.0 },
    fireMain: { min: 0.5, max: 4.0 },
  };
  const limit = limits[application];
  if (!limit) throw new HydraulicsError(`unknown application: ${application}`, "VALIDATION");
  const absV = Math.abs(velocity);
  const warnings = [];
  if (absV < limit.min) warnings.push(`velocity ${absV.toFixed(3)} m/s below self-cleansing minimum ${limit.min}`);
  if (absV > limit.max) warnings.push(`velocity ${absV.toFixed(3)} m/s above recommended maximum ${limit.max}`);
  return { velocity, application, ...limit, ok: warnings.length === 0, warnings };
}
export function pressureClassCheck(pressurePa, pressureClassBar) {
  requireFinite(pressurePa, "pressurePa");
  requirePositive(pressureClassBar, "pressureClassBar");
  const ratingPa = pressureClassBar * 1e5;
  return {
    pressurePa,
    ratingPa,
    utilisation: pressurePa / ratingPa,
    ok: pressurePa <= ratingPa,
    marginPa: ratingPa - pressurePa,
  };
}
export function pipeProfileHeadLoss(pipeInput, flow, profile, options = {}) {
  const pipe = normalizePipe(pipeInput);
  if (!Array.isArray(profile) || profile.length < 2) {
    throw new HydraulicsError("profile needs >=2 {chainage, elevation} points", "VALIDATION");
  }
  const sorted = [...profile].sort((a, b) => a.chainage - b.chainage);
  const totalLength = sorted[sorted.length - 1].chainage - sorted[0].chainage;
  const loss = pipeHeadLoss({ ...pipe, length: totalLength }, flow, options);
  const startHead = options.startHead ?? sorted[0].elevation + 10;
  const points = sorted.map((point) => {
    const fraction = totalLength === 0 ? 0 : (point.chainage - sorted[0].chainage) / totalLength;
    const hgl = startHead - loss.headLoss * fraction;
    return {
      chainage: point.chainage,
      elevation: point.elevation,
      hydraulicGradeLine: hgl,
      pressureHead: hgl - point.elevation,
      pressurePa: (hgl - point.elevation) * (options.density ?? 998.2) * G,
    };
  });
  const minPressure = points.reduce((m, p) => Math.min(m, p.pressureHead), Infinity);
  const maxPressure = points.reduce((m, p) => Math.max(m, p.pressureHead), -Infinity);
  return { points, headLoss: loss.headLoss, minPressureHead: minPressure, maxPressureHead: maxPressure, velocity: loss.velocity };
}
export function siphonAnalysis({ upstreamLevel, crestElevation, downstreamLevel, pipe, flow, options = {} }) {
  const lossToCrest = pipeHeadLoss({ ...normalizePipe(pipe), length: options.lengthToCrest ?? normalizePipe(pipe).length / 2 }, flow, options);
  const velocity = velocityFromFlow(flow, normalizePipe(pipe).diameter);
  const crestPressureHead = upstreamLevel - crestElevation - lossToCrest.headLoss - velocityHead(velocity);
  const density = options.density ?? 998.2;
  const vapourHead = (options.vapourPressurePa ?? 2339) / (density * G);
  const atmosphericHead = 101325 / (density * G);
  return {
    velocity,
    crestPressureHeadGauge: crestPressureHead,
    crestAbsoluteHead: atmosphericHead + crestPressureHead,
    vapourHead,
    cavitationRisk: atmosphericHead + crestPressureHead <= vapourHead + 0.5,
    drivingHead: upstreamLevel - downstreamLevel,
  };
}
export function orificeFlow({ diameter, headDifference, dischargeCoefficient = 0.62 }) {
  requirePositive(diameter, "diameter");
  requireFinite(headDifference, "headDifference");
  requirePositive(dischargeCoefficient, "dischargeCoefficient");
  const area = circleArea(diameter);
  return dischargeCoefficient * area * Math.sign(headDifference) * Math.sqrt(2 * G * Math.abs(headDifference));
}
export function orificeHeadLoss({ diameter, flow, dischargeCoefficient = 0.62 }) {
  requirePositive(diameter, "diameter");
  const area = circleArea(diameter);
  const velocity = flow / (dischargeCoefficient * area);
  return Math.sign(flow) * velocity ** 2 / (2 * G);
}
export function nozzleFlow({ diameter, pressurePa, density = 998.2, dischargeCoefficient = 0.95 }) {
  requirePositive(diameter, "diameter");
  requireNonNegative(pressurePa, "pressurePa");
  return dischargeCoefficient * circleArea(diameter) * Math.sqrt((2 * pressurePa) / density);
}
export function venturiFlow({ inletDiameter, throatDiameter, pressureDropPa, density = 998.2, dischargeCoefficient = 0.98 }) {
  requirePositive(inletDiameter, "inletDiameter");
  requirePositive(throatDiameter, "throatDiameter");
  if (throatDiameter >= inletDiameter) throw new HydraulicsError("throat must be smaller than inlet", "VALIDATION");
  const a1 = circleArea(inletDiameter);
  const a2 = circleArea(throatDiameter);
  const beta = throatDiameter / inletDiameter;
  const ideal = a2 * Math.sqrt((2 * Math.abs(pressureDropPa) / density) / (1 - beta ** 4));
  return dischargeCoefficient * Math.sign(pressureDropPa) * ideal;
}
export function pitotVelocity({ stagnationPressurePa, staticPressurePa, density = 998.2 }) {
  const dp = stagnationPressurePa - staticPressurePa;
  if (dp < 0) throw new HydraulicsError("stagnation pressure below static pressure", "VALIDATION");
  return Math.sqrt((2 * dp) / density);
}
export function pipeSizingCandidates(flow, diameters, options = {}) {
  if (!Array.isArray(diameters) || diameters.length === 0) {
    throw new HydraulicsError("diameters must be a non-empty array", "VALIDATION");
  }
  const length = options.length ?? 1000;
  const roughness = options.roughness ?? ROUGHNESS_M.commercialSteel;
  const maxGradient = options.maxGradient ?? 0.01;
  const maxVelocity = options.maxVelocity ?? 2.5;
  const minVelocity = options.minVelocity ?? 0.3;
  return diameters.map((diameter) => {
    const result = pipeHeadLoss({ diameter, length, roughness, minorK: options.minorK ?? 0 }, flow, options);
    const gradient = Math.abs(result.headLoss) / length;
    const ok = gradient <= maxGradient && Math.abs(result.velocity) <= maxVelocity && Math.abs(result.velocity) >= minVelocity;
    return { diameter, velocity: result.velocity, gradient, headLoss: result.headLoss, reynolds: result.reynolds, ok };
  }).sort((a, b) => a.diameter - b.diameter);
}
export function selectPipeDiameter(flow, diameters, options = {}) {
  const candidates = pipeSizingCandidates(flow, diameters, options);
  const chosen = candidates.find((c) => c.ok) ?? null;
  return { chosen, candidates };
}
export function economicDiameter(flow, options = {}) {
  requirePositive(Math.abs(flow), "flow");
  const coefficient = options.coefficient ?? 1.0;
  return coefficient * Math.abs(flow) ** 0.45;
}
export function energyCostOfHeadLoss({ flow, headLoss, hoursPerYear = 8760, efficiency = 0.75, pricePerKwh = 0.2, density = 998.2 }) {
  requirePositive(efficiency, "efficiency");
  const powerW = (density * G * Math.abs(flow) * Math.abs(headLoss)) / efficiency;
  const energyKwh = (powerW / 1000) * hoursPerYear;
  return { powerW, powerKw: powerW / 1000, energyKwhPerYear: energyKwh, costPerYear: energyKwh * pricePerKwh };
}
