import { assertArray, assertFinite, assertNonNegative, assertPositive } from "./constants.mjs";
export function branchPressurePa(resistance, flowM3s) {
  assertNonNegative("resistance", resistance);
  assertFinite("flowM3s", flowM3s);
  return resistance * flowM3s * Math.abs(flowM3s);
}
export function branchResistanceFromDesign(pressurePa, flowM3s) {
  assertNonNegative("pressurePa", pressurePa);
  assertPositive("flowM3s", flowM3s);
  return pressurePa / (flowM3s * flowM3s);
}
export function hardyCrossLoop(branches, maxIterations = 100, tolerance = 1e-9) {
  assertArray("branches", branches, 1);
  const flows = branches.map((b) => b.initialFlowM3s);
  const resistances = branches.map((b) => b.resistance);
  let iterations = 0;
  for (let iter = 0; iter < maxIterations; iter++) {
    iterations++;
    let sumHead = 0;
    let sumDerivative = 0;
    for (let i = 0; i < branches.length; i++) {
      sumHead += resistances[i] * flows[i] * Math.abs(flows[i]);
      sumDerivative += 2 * resistances[i] * Math.abs(flows[i]);
    }
    if (sumDerivative === 0) break;
    const correction = -sumHead / sumDerivative;
    for (let i = 0; i < flows.length; i++) flows[i] += correction;
    if (Math.abs(correction) < tolerance) break;
  }
  const heads = flows.map((q, i) => resistances[i] * q * Math.abs(q));
  return Object.freeze({ flowsM3s: flows, headsPa: heads, loopHeadSumPa: heads.reduce((a, b) => a + b, 0), iterations });
}
export function solveParallelBranches(totalFlowM3s, resistances) {
  assertPositive("totalFlowM3s", totalFlowM3s);
  assertArray("resistances", resistances, 1);
  const conductances = resistances.map((r) => 1 / Math.sqrt(assertPositive("resistance", r)));
  const totalConductance = conductances.reduce((a, b) => a + b, 0);
  const flows = conductances.map((c) => totalFlowM3s * c / totalConductance);
  const pressurePa = resistances[0] * flows[0] ** 2;
  return Object.freeze({ flowsM3s: flows, pressurePa, equivalentResistance: pressurePa / totalFlowM3s ** 2 });
}
export function solveSeriesBranches(flowM3s, resistances) {
  assertFinite("flowM3s", flowM3s);
  assertArray("resistances", resistances, 1);
  const pressures = resistances.map((r) => branchPressurePa(r, flowM3s));
  return Object.freeze({ pressuresPa: pressures, totalPressurePa: pressures.reduce((a, b) => a + b, 0) });
}
export function nodalAnalysis(nodes, branches, referenceNode = 0, iterations = 200) {
  assertArray("nodes", nodes, 2);
  assertArray("branches", branches, 1);
  const pressures = nodes.map((n) => n.initialPressurePa ?? 0);
  pressures[referenceNode] = 0;
  for (let iter = 0; iter < iterations; iter++) {
    const residuals = new Array(nodes.length).fill(0);
    const jacobianDiag = new Array(nodes.length).fill(0);
    for (const branch of branches) {
      const dp = pressures[branch.from] - pressures[branch.to];
      const flow = Math.sign(dp) * Math.sqrt(Math.abs(dp) / branch.resistance);
      const conductance = Math.abs(dp) > 1e-9 ? 0.5 / Math.sqrt(branch.resistance * Math.abs(dp)) : 1;
      residuals[branch.from] -= flow;
      residuals[branch.to] += flow;
      jacobianDiag[branch.from] += conductance;
      jacobianDiag[branch.to] += conductance;
    }
    for (let i = 0; i < nodes.length; i++) residuals[i] += nodes[i].injectionM3s ?? 0;
    let maxCorrection = 0;
    for (let i = 0; i < nodes.length; i++) {
      if (i === referenceNode || jacobianDiag[i] === 0) continue;
      const correction = residuals[i] / jacobianDiag[i];
      pressures[i] += correction;
      maxCorrection = Math.max(maxCorrection, Math.abs(correction));
    }
    if (maxCorrection < 1e-10) break;
  }
  const flows = branches.map((branch) => {
    const dp = pressures[branch.from] - pressures[branch.to];
    return Math.sign(dp) * Math.sqrt(Math.abs(dp) / branch.resistance);
  });
  return Object.freeze({ pressuresPa: pressures, flowsM3s: flows });
}
export function balancingReport(branches, designFlowsM3s, measuredFlowsM3s) {
  assertArray("branches", branches, 1);
  assertArray("designFlowsM3s", designFlowsM3s, branches.length);
  assertArray("measuredFlowsM3s", measuredFlowsM3s, branches.length);
  const rows = branches.map((branch, i) => {
    const ratio = measuredFlowsM3s[i] / designFlowsM3s[i];
    return Object.freeze({
      name: branch.name, designFlowM3s: designFlowsM3s[i],
      measuredFlowM3s: measuredFlowsM3s[i], ratio,
      deviationPct: (ratio - 1) * 100, withinTolerance: Math.abs(ratio - 1) <= 0.1,
    });
  });
  const indexRatio = Math.min(...rows.map((r) => r.ratio));
  return Object.freeze({ rows, indexRatio, allWithinTolerance: rows.every((r) => r.withinTolerance) });
}
export function proportionalBalancingTargets(designFlowsM3s, indexRatio) {
  assertArray("designFlowsM3s", designFlowsM3s, 1);
  assertPositive("indexRatio", indexRatio);
  return designFlowsM3s.map((q) => q * indexRatio);
}
export function damperAngleForK(targetK, maxK = 50) {
  assertNonNegative("targetK", targetK);
  assertPositive("maxK", maxK);
  if (targetK >= maxK) return 85;
  const fraction = Math.sqrt(targetK / maxK);
  return fraction * 85;
}
export function damperKForAngle(angleDeg, maxK = 50) {
  assertFinite("angleDeg", angleDeg);
  const fraction = Math.min(85, Math.max(0, angleDeg)) / 85;
  return maxK * fraction * fraction + 0.19;
}
export function vavBoxFlowM3s(damperPosition, maxFlowM3s, minFlowM3s, inletPressurePa, designPressurePa) {
  assertFinite("damperPosition", damperPosition);
  assertPositive("designPressurePa", designPressurePa);
  const pressureFactor = Math.sqrt(Math.max(0, inletPressurePa) / designPressurePa);
  const flow = (minFlowM3s + damperPosition * (maxFlowM3s - minFlowM3s)) * pressureFactor;
  return Math.max(minFlowM3s * pressureFactor, flow);
}
export function ductStaticPressureProfile(segments, fanPressurePa) {
  assertArray("segments", segments, 1);
  let remaining = fanPressurePa;
  const profile = [{ positionM: 0, staticPressurePa: remaining }];
  let position = 0;
  for (const segment of segments) {
    remaining -= segment.pressureDropPa;
    position += segment.lengthM;
    profile.push(Object.freeze({ positionM: position, staticPressurePa: remaining, name: segment.name }));
  }
  return Object.freeze({ profile, terminalPressurePa: remaining });
}
export function airTerminalSelection(requiredFlowM3s, candidates, maxNoiseDbA = 35, maxPressurePa = 50) {
  assertArray("candidates", candidates, 1);
  const suitable = candidates.filter((c) => c.maxFlowM3s >= requiredFlowM3s && c.noiseDbA <= maxNoiseDbA && c.pressureDropPa <= maxPressurePa);
  suitable.sort((a, b) => a.pressureDropPa - b.pressureDropPa);
  return suitable.length > 0 ? suitable[0] : null;
}
export function grilleFaceVelocityMs(flowM3s, freeAreaM2) {
  assertNonNegative("flowM3s", flowM3s);
  assertPositive("freeAreaM2", freeAreaM2);
  return flowM3s / freeAreaM2;
}
export function roomAirDistributionIndex(throwM, roomLengthM, velocityMs) {
  assertPositive("roomLengthM", roomLengthM);
  const throwRatio = throwM / roomLengthM;
  const velocityScore = Math.max(0, 1 - Math.abs(velocityMs - 0.15) / 0.3);
  return Math.min(1, throwRatio) * 0.6 + velocityScore * 0.4;
}
export function pressurizationFlowM3s(leakageAreaM2, pressureDifferencePa, dischargeCoefficient = 0.65, densityKgM3 = 1.2) {
  assertNonNegative("leakageAreaM2", leakageAreaM2);
  assertFinite("pressureDifferencePa", pressureDifferencePa);
  const velocity = Math.sqrt(2 * Math.abs(pressureDifferencePa) / densityKgM3);
  return Math.sign(pressureDifferencePa) * dischargeCoefficient * leakageAreaM2 * velocity;
}
export function doorOpeningForceN(pressureDifferencePa, doorAreaM2, handleLeverage = 0.5) {
  assertFinite("pressureDifferencePa", pressureDifferencePa);
  assertPositive("doorAreaM2", doorAreaM2);
  return Math.abs(pressureDifferencePa) * doorAreaM2 * handleLeverage;
}
export function smokeExhaustFlowM3s(fireHeatReleaseKw, smokeLayerHeightM, ambientTempC = 20) {
  assertPositive("fireHeatReleaseKw", fireHeatReleaseKw);
  assertPositive("smokeLayerHeightM", smokeLayerHeightM);
  const convectiveKw = 0.7 * fireHeatReleaseKw;
  const massFlow = 0.071 * convectiveKw ** (1 / 3) * smokeLayerHeightM ** (5 / 3) + 0.0018 * convectiveKw;
  const smokeTempC = ambientTempC + convectiveKw / (massFlow * 1.02);
  const density = 101325 / (287 * (smokeTempC + 273.15));
  return Object.freeze({ massFlowKgS: massFlow, volumeFlowM3s: massFlow / density, smokeTempC });
}
export function kitchenHoodExhaustM3s(hoodLengthM, hoodWidthM, captureVelocityMs = 0.4) {
  assertPositive("hoodLengthM", hoodLengthM);
  assertPositive("hoodWidthM", hoodWidthM);
  assertPositive("captureVelocityMs", captureVelocityMs);
  return hoodLengthM * hoodWidthM * captureVelocityMs;
}
export function labFumeHoodFlowM3s(sashWidthM, sashOpeningM, faceVelocityMs = 0.5) {
  assertPositive("sashWidthM", sashWidthM);
  assertPositive("sashOpeningM", sashOpeningM);
  assertPositive("faceVelocityMs", faceVelocityMs);
  return sashWidthM * sashOpeningM * faceVelocityMs;
}
export function cleanroomAirflowM3s(roomVolumeM3, airChangesPerHour) {
  assertPositive("roomVolumeM3", roomVolumeM3);
  assertPositive("airChangesPerHour", airChangesPerHour);
  return roomVolumeM3 * airChangesPerHour / 3600;
}
export function filterFaceVelocityMs(flowM3s, filterAreaM2) {
  return grilleFaceVelocityMs(flowM3s, filterAreaM2);
}
export function filterPressureDropPa(cleanDropPa, dustLoadingFraction) {
  assertNonNegative("cleanDropPa", cleanDropPa);
  assertFinite("dustLoadingFraction", dustLoadingFraction);
  return cleanDropPa * (1 + 2.2 * Math.max(0, dustLoadingFraction) ** 1.4);
}
export function filterEfficiencyByParticleSize(mervRating, particleMicrons) {
  assertPositive("mervRating", mervRating);
  assertPositive("particleMicrons", particleMicrons);
  const base = { 8: 0.35, 11: 0.65, 13: 0.85, 14: 0.9, 16: 0.95 };
  const rated = base[mervRating] ?? Math.min(0.99, mervRating / 17);
  const sizeFactor = particleMicrons >= 3 ? 1 : particleMicrons >= 1 ? 0.8 : 0.55;
  return Math.min(0.999, rated * sizeFactor + (mervRating >= 14 && particleMicrons < 1 ? 0.05 : 0));
}
export function hepaPenetration(mostPenetratingParticleMicrons = 0.3) {
  assertPositive("mostPenetratingParticleMicrons", mostPenetratingParticleMicrons);
  return 0.0003 * Math.exp(-Math.abs(Math.log(mostPenetratingParticleMicrons / 0.3)));
}
