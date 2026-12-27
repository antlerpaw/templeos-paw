import {
  G, NU_WATER_20C, assertNum, assertPositive, assertNonNegative, assertRange,
  assertArray, bisect, clamp,
} from './core.mjs';
import { pipeMaterial, minorLossK, nextStandardDiameterMm } from './catalogs.mjs';
export function pipeAreaM2(diameterM) {
  assertPositive(diameterM, 'diameterM');
  return Math.PI * diameterM ** 2 / 4;
}
export function pipeVelocityMs(flowM3s, diameterM) {
  assertNonNegative(flowM3s, 'flowM3s');
  return flowM3s / pipeAreaM2(diameterM);
}
export function reynoldsNumber(velocityMs, diameterM, nu = NU_WATER_20C) {
  assertNonNegative(velocityMs, 'velocityMs');
  assertPositive(diameterM, 'diameterM');
  assertPositive(nu, 'nu');
  return velocityMs * diameterM / nu;
}
export function flowRegimePipe(reynolds) {
  assertNonNegative(reynolds, 'reynolds');
  if (reynolds < 2300) return 'laminar';
  if (reynolds < 4000) return 'transitional';
  return 'turbulent';
}
export function colebrookFrictionFactor(reynolds, roughnessM, diameterM) {
  assertPositive(reynolds, 'reynolds');
  assertNonNegative(roughnessM, 'roughnessM');
  assertPositive(diameterM, 'diameterM');
  if (reynolds < 2300) return 64 / reynolds;
  const relRough = roughnessM / diameterM;
  let f = 0.02;
  for (let i = 0; i < 100; i++) {
    const rhs = -2 * Math.log10(relRough / 3.7 + 2.51 / (reynolds * Math.sqrt(f)));
    const next = 1 / rhs ** 2;
    if (Math.abs(next - f) < 1e-12) return next;
    f = next;
  }
  return f;
}
export function haalandFrictionFactor(reynolds, roughnessM, diameterM) {
  assertPositive(reynolds, 'reynolds');
  assertNonNegative(roughnessM, 'roughnessM');
  assertPositive(diameterM, 'diameterM');
  if (reynolds < 2300) return 64 / reynolds;
  const term = (roughnessM / diameterM / 3.7) ** 1.11 + 6.9 / reynolds;
  return (-1.8 * Math.log10(term)) ** -2;
}
export function swameeJainFrictionFactor(reynolds, roughnessM, diameterM) {
  assertPositive(reynolds, 'reynolds');
  const term = roughnessM / (3.7 * diameterM) + 5.74 / reynolds ** 0.9;
  return 0.25 / Math.log10(term) ** 2;
}
export function darcyHeadLossM(flowM3s, diameterM, lengthM, roughnessM, nu = NU_WATER_20C) {
  assertNonNegative(flowM3s, 'flowM3s');
  assertPositive(lengthM, 'lengthM');
  assertNonNegative(roughnessM, 'roughnessM');
  if (flowM3s === 0) return { headLossM: 0, velocityMs: 0, reynolds: 0, frictionFactor: 0, regime: 'laminar' };
  const velocity = pipeVelocityMs(flowM3s, diameterM);
  const re = reynoldsNumber(velocity, diameterM, nu);
  const f = colebrookFrictionFactor(re, roughnessM, diameterM);
  const headLoss = f * (lengthM / diameterM) * velocity ** 2 / (2 * G);
  return { headLossM: headLoss, velocityMs: velocity, reynolds: re, frictionFactor: f, regime: flowRegimePipe(re) };
}
export function hazenWilliamsHeadLossM(flowM3s, diameterM, lengthM, coeffC) {
  assertNonNegative(flowM3s, 'flowM3s');
  assertPositive(diameterM, 'diameterM');
  assertPositive(lengthM, 'lengthM');
  assertPositive(coeffC, 'coeffC');
  if (flowM3s === 0) return 0;
  return 10.67 * lengthM * flowM3s ** 1.852 / (coeffC ** 1.852 * diameterM ** 4.87);
}
export function hazenWilliamsFlowM3s(headLossM, diameterM, lengthM, coeffC) {
  assertNonNegative(headLossM, 'headLossM');
  assertPositive(diameterM, 'diameterM');
  assertPositive(lengthM, 'lengthM');
  assertPositive(coeffC, 'coeffC');
  return (headLossM * coeffC ** 1.852 * diameterM ** 4.87 / (10.67 * lengthM)) ** (1 / 1.852);
}
export function minorHeadLossM(flowM3s, diameterM, totalK) {
  assertNonNegative(flowM3s, 'flowM3s');
  assertNonNegative(totalK, 'totalK');
  const velocity = pipeVelocityMs(flowM3s, diameterM);
  return totalK * velocity ** 2 / (2 * G);
}
export function fittingsK(fittings) {
  if (!Array.isArray(fittings)) throw new TypeError('fittings must be array');
  let total = 0;
  for (const fitting of fittings) {
    const count = fitting.count ?? 1;
    if (!Number.isInteger(count) || count < 0) throw new RangeError('fitting count >= 0');
    total += count * minorLossK(fitting.type);
  }
  return total;
}
export function pipeHeadLossTotal(opts) {
  const {
    flowM3s, diameterM, lengthM, material = null, roughnessM = null,
    fittings = [], extraK = 0, nu = NU_WATER_20C,
  } = opts;
  let rough = roughnessM;
  let coeffC = null;
  if (material !== null) {
    const mat = pipeMaterial(material);
    if (rough === null) rough = mat.roughnessMm / 1000;
    coeffC = mat.hazenWilliamsC;
  }
  if (rough === null) throw new TypeError('roughnessM or material required');
  const darcy = darcyHeadLossM(flowM3s, diameterM, lengthM, rough, nu);
  const kTotal = fittingsK(fittings) + extraK;
  const minor = minorHeadLossM(flowM3s, diameterM, kTotal);
  return {
    frictionLossM: darcy.headLossM,
    minorLossM: minor,
    totalLossM: darcy.headLossM + minor,
    velocityMs: darcy.velocityMs,
    reynolds: darcy.reynolds,
    frictionFactor: darcy.frictionFactor,
    regime: darcy.regime,
    totalK: kTotal,
    hazenWilliamsLossM: coeffC === null ? null : hazenWilliamsHeadLossM(flowM3s, diameterM, lengthM, coeffC),
  };
}
export function equivalentLengthM(diameterM, frictionFactor, totalK) {
  assertPositive(diameterM, 'diameterM');
  assertPositive(frictionFactor, 'frictionFactor');
  assertNonNegative(totalK, 'totalK');
  return totalK * diameterM / frictionFactor;
}
export function solvePipeFlow(availableHeadM, diameterM, lengthM, roughnessM, totalK = 0) {
  assertNonNegative(availableHeadM, 'availableHeadM');
  if (availableHeadM === 0) return 0;
  const lossAt = (q) => darcyHeadLossM(q, diameterM, lengthM, roughnessM).headLossM
    + minorHeadLossM(q, diameterM, totalK);
  let hi = 0.001;
  while (lossAt(hi) < availableHeadM && hi < 1e6) hi *= 2;
  return bisect((q) => lossAt(q) - availableHeadM, 0, hi, 1e-12);
}
export function solvePipeDiameter(flowM3s, allowableLossM, lengthM, roughnessM, totalK = 0) {
  assertPositive(flowM3s, 'flowM3s');
  assertPositive(allowableLossM, 'allowableLossM');
  const lossAt = (d) => darcyHeadLossM(flowM3s, d, lengthM, roughnessM).headLossM
    + minorHeadLossM(flowM3s, d, totalK);
  const diameter = bisect((d) => lossAt(d) - allowableLossM, 0.005, 5, 1e-10);
  return {
    diameterM: diameter,
    standardDiameterMm: nextStandardDiameterMm(diameter * 1000),
    velocityAtStandardMs: pipeVelocityMs(flowM3s, nextStandardDiameterMm(diameter * 1000) / 1000),
  };
}
export function seriesPipesHeadLoss(flowM3s, pipes) {
  if (!Array.isArray(pipes) || pipes.length === 0) throw new TypeError('pipes required');
  let total = 0;
  const details = pipes.map((pipe) => {
    const result = pipeHeadLossTotal({ flowM3s, ...pipe });
    total += result.totalLossM;
    return { ...result, diameterM: pipe.diameterM, lengthM: pipe.lengthM };
  });
  return { totalLossM: total, details };
}
export function parallelPipesFlowSplit(totalFlowM3s, pipes) {
  assertPositive(totalFlowM3s, 'totalFlowM3s');
  if (!Array.isArray(pipes) || pipes.length < 2) throw new TypeError('at least two parallel pipes');
  const lossOf = (pipe, q) => pipeHeadLossTotal({ flowM3s: Math.max(q, 1e-12), ...pipe }).totalLossM;
  const flowForHead = (head) => pipes.reduce((sumQ, pipe) => {
    if (head <= 0) return sumQ;
    let hi = totalFlowM3s;
    while (lossOf(pipe, hi) < head && hi < 1e6) hi *= 2;
    return sumQ + bisect((q) => lossOf(pipe, q) - head, 0, hi, 1e-12);
  }, 0);
  let hiHead = 0.001;
  while (flowForHead(hiHead) < totalFlowM3s && hiHead < 1e7) hiHead *= 2;
  const head = bisect((h) => flowForHead(h) - totalFlowM3s, 0, hiHead, 1e-10);
  const flows = pipes.map((pipe) => {
    let hi = totalFlowM3s;
    while (lossOf(pipe, hi) < head && hi < 1e6) hi *= 2;
    return bisect((q) => lossOf(pipe, q) - head, 0, hi, 1e-12);
  });
  return { headLossM: head, flowsM3s: flows, totalFlowM3s: flows.reduce((a, b) => a + b, 0) };
}
export function threeReservoirProblem(opts) {
  const { elevations, pipes } = opts;
  if (!Array.isArray(elevations) || elevations.length !== 3) throw new TypeError('three elevations required');
  if (!Array.isArray(pipes) || pipes.length !== 3) throw new TypeError('three pipes required');
  const flowToJunction = (junctionHead, i) => {
    const dh = elevations[i] - junctionHead;
    if (Math.abs(dh) < 1e-12) return 0;
    const magnitude = solvePipeFlow(Math.abs(dh), pipes[i].diameterM, pipes[i].lengthM, pipes[i].roughnessM, pipes[i].totalK ?? 0);
    return Math.sign(dh) * magnitude;
  };
  const net = (h) => flowToJunction(h, 0) + flowToJunction(h, 1) + flowToJunction(h, 2);
  const lo = Math.min(...elevations) - 10;
  const hi = Math.max(...elevations) + 10;
  const junctionHead = bisect(net, lo, hi, 1e-10);
  const flows = [0, 1, 2].map((i) => flowToJunction(junctionHead, i));
  return { junctionHeadM: junctionHead, flowsM3s: flows, netFlowM3s: flows.reduce((a, b) => a + b, 0) };
}
export function hardyCrossLoop(loops, pipesById, iterations = 50, tolerance = 1e-9) {
  if (!Array.isArray(loops) || loops.length === 0) throw new TypeError('loops required');
  const flows = {};
  for (const [id, pipe] of Object.entries(pipesById)) {
    assertNum(pipe.flowM3s, `pipe ${id} flow`);
    flows[id] = pipe.flowM3s;
  }
  const resistance = (pipe) => {
    const rough = pipe.roughnessM ?? pipeMaterial(pipe.material).roughnessMm / 1000;
    const velocity = Math.max(Math.abs(pipe.flowM3s), 1e-6) / pipeAreaM2(pipe.diameterM);
    const re = reynoldsNumber(velocity, pipe.diameterM);
    const f = colebrookFrictionFactor(Math.max(re, 4000), rough, pipe.diameterM);
    return f * pipe.lengthM / pipe.diameterM / (2 * G * pipeAreaM2(pipe.diameterM) ** 2);
  };
  const resistances = {};
  for (const [id, pipe] of Object.entries(pipesById)) resistances[id] = resistance(pipe);
  let maxCorrection = Infinity;
  for (let iter = 0; iter < iterations && maxCorrection > tolerance; iter++) {
    maxCorrection = 0;
    for (const loop of loops) {
      let numerator = 0;
      let denominator = 0;
      for (const member of loop) {
        const sign = member.sign ?? 1;
        const q = flows[member.pipeId] * sign;
        const r = resistances[member.pipeId];
        numerator += r * q * Math.abs(q);
        denominator += 2 * r * Math.abs(q);
      }
      if (denominator === 0) continue;
      const correction = -numerator / denominator;
      maxCorrection = Math.max(maxCorrection, Math.abs(correction));
      for (const member of loop) flows[member.pipeId] += correction * (member.sign ?? 1);
    }
  }
  const headLosses = {};
  for (const [id, q] of Object.entries(flows)) headLosses[id] = resistances[id] * q * Math.abs(q);
  return { flowsM3s: flows, headLossesM: headLosses, maxCorrection, resistances };
}
export function waterHammerJoukowsky(velocityChangeMs, waveSpeedMs = 1200, density = 998.2) {
  assertNum(velocityChangeMs, 'velocityChangeMs');
  assertPositive(waveSpeedMs, 'waveSpeedMs');
  const headRise = waveSpeedMs * Math.abs(velocityChangeMs) / G;
  return {
    headRiseM: headRise,
    pressureRisePa: density * waveSpeedMs * Math.abs(velocityChangeMs),
    pressureRiseBar: density * waveSpeedMs * Math.abs(velocityChangeMs) / 1e5,
  };
}
export function waveSpeedMs(diameterM, wallThicknessM, pipeModulusPa = 200e9, waterBulkModulusPa = 2.2e9) {
  assertPositive(diameterM, 'diameterM');
  assertPositive(wallThicknessM, 'wallThicknessM');
  const rigidSpeed = Math.sqrt(waterBulkModulusPa / 998.2);
  const factor = 1 + (waterBulkModulusPa / pipeModulusPa) * (diameterM / wallThicknessM);
  return rigidSpeed / Math.sqrt(factor);
}
export function criticalClosureTimeS(lengthM, waveSpeed) {
  assertPositive(lengthM, 'lengthM');
  assertPositive(waveSpeed, 'waveSpeed');
  return 2 * lengthM / waveSpeed;
}
export function slowClosureHeadRiseM(lengthM, velocityMs, closureTimeS) {
  assertPositive(lengthM, 'lengthM');
  assertNonNegative(velocityMs, 'velocityMs');
  assertPositive(closureTimeS, 'closureTimeS');
  return 2 * lengthM * velocityMs / (G * closureTimeS);
}
export function pressureHeadToPa(headM, density = 998.2) {
  assertNum(headM, 'headM');
  return density * G * headM;
}
export function pressurePaToHead(pressurePa, density = 998.2) {
  assertNum(pressurePa, 'pressurePa');
  return pressurePa / (density * G);
}
export function hydraulicGradeLine(startHeadM, segments) {
  assertNum(startHeadM, 'startHeadM');
  if (!Array.isArray(segments)) throw new TypeError('segments required');
  let head = startHeadM;
  const points = [{ distanceM: 0, headM: head }];
  let distance = 0;
  for (const segment of segments) {
    const result = pipeHeadLossTotal(segment);
    head -= result.totalLossM;
    distance += segment.lengthM;
    points.push({ distanceM: distance, headM: head, lossM: result.totalLossM, velocityMs: result.velocityMs });
  }
  return points;
}
export function checkVelocityLimits(flowM3s, diameterM, minMs = 0.3, maxMs = 3) {
  const velocity = pipeVelocityMs(flowM3s, diameterM);
  return {
    velocityMs: velocity,
    ok: velocity >= minMs && velocity <= maxMs,
    tooLow: velocity < minMs,
    tooHigh: velocity > maxMs,
  };
}
export function selfCleansingCheck(flowM3s, diameterM, minVelocityMs = 0.75) {
  const velocity = pipeVelocityMs(flowM3s, diameterM);
  return { velocityMs: velocity, selfCleansing: velocity >= minVelocityMs };
}
export function pipeAgeingRoughness(initialRoughnessMm, growthMmPerYear, years) {
  assertNonNegative(initialRoughnessMm, 'initialRoughnessMm');
  assertNonNegative(growthMmPerYear, 'growthMmPerYear');
  assertNonNegative(years, 'years');
  return initialRoughnessMm + growthMmPerYear * years;
}
export function leakageEstimateM3Day(lengthKm, pressureM, coeff = 0.5) {
  assertPositive(lengthKm, 'lengthKm');
  assertPositive(pressureM, 'pressureM');
  return coeff * lengthKm * pressureM ** 1.15;
}
export function demandPatternPeakFactor(population) {
  assertPositive(population, 'population');
  if (population < 1000) return 3.0;
  if (population < 10000) return 2.5;
  if (population < 100000) return 2.0;
  if (population < 1000000) return 1.7;
  return 1.5;
}
export function designDemandM3s(population, perCapitaLitresDay, peakFactor = null, lossesFraction = 0.15) {
  assertPositive(population, 'population');
  assertPositive(perCapitaLitresDay, 'perCapitaLitresDay');
  assertRange(lossesFraction, 0, 0.9, 'lossesFraction');
  const pf = peakFactor ?? demandPatternPeakFactor(population);
  const average = population * perCapitaLitresDay / 1000 / 86400;
  return { averageM3s: average, peakM3s: average * pf / (1 - lossesFraction), peakFactor: pf };
}
