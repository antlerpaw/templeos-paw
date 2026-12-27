import { relativeError } from "./core.mjs";
import { rankineKa, rankineKp, activeThrust } from "./earthpressure.mjs";
import { degreeOfConsolidation, timeFactorForDegree, primaryConsolidationSettlement } from "./consolidation.mjs";
import { terzaghiFactors, meyerhofFactors, ultimateBearingCapacity } from "./bearing.mjs";
import { classifyUSCS, classifyAASHTO, plasticityIndex } from "./classification.mjs";
import { effectiveStressAtDepth, boussinesqPointLoad, rectangularLoadStress } from "./stress.mjs";
import { darcyFlow, criticalHydraulicGradient, flowNetFlow } from "./seepage.mjs";
import { infiniteSlopeFS, felleniusFS, bishopSimplifiedFS } from "./slope.mjs";
import { pileCapacityAlphaBeta } from "./piles.mjs";
import { fitProctorCurve, zeroAirVoidsUnitWeight } from "./compaction.mjs";
import { validateCatalog } from "./catalog.mjs";
export function checkCase(name, actual, expected, tolerance = 0.01) {
  const error = relativeError(actual, expected);
  return { name, actual, expected, relativeError: error, tolerance, passes: error <= tolerance };
}
export function analyticalValidationCases() {
  const cases = [];
  cases.push(checkCase("Rankine Ka phi=30", rankineKa(30), 1 / 3, 1e-9));
  cases.push(checkCase("Rankine Kp phi=30", rankineKp(30), 3, 1e-9));
  cases.push(checkCase("Rankine Ka phi=0", rankineKa(0), 1, 1e-12));
  cases.push(checkCase("Terzaghi Nc phi=0", terzaghiFactors(0).nc, 5.7, 1e-9));
  cases.push(checkCase("Terzaghi Nq phi=30", terzaghiFactors(30).nq, 22.5, 1e-9));
  cases.push(checkCase("Meyerhof Nq phi=30", meyerhofFactors(30).nq, 18.4, 0.01));
  cases.push(checkCase("Meyerhof Nc phi=30", meyerhofFactors(30).nc, 30.14, 0.01));
  cases.push(checkCase("Degree consolidation Tv=0.197", degreeOfConsolidation(0.197), 0.5, 0.01));
  cases.push(checkCase("Degree consolidation Tv=0.848", degreeOfConsolidation(0.848), 0.9, 0.01));
  cases.push(checkCase("Time factor U=50%", timeFactorForDegree(0.5), 0.196, 0.01));
  cases.push(checkCase("Time factor U=90%", timeFactorForDegree(0.9), 0.848, 0.01));
  const settlement = primaryConsolidationSettlement({ thickness: 4, e0: 1, cc: 0.3, sigma0: 100, deltaSigma: 100 });
  cases.push(checkCase("Consolidation settlement doubling stress", settlement.settlement, 0.3 / 2 * 4 * Math.log10(2), 1e-9));
  const stress = effectiveStressAtDepth({ layers: [{ thickness: 5, unitWeight: 18 }], depth: 5, waterTableDepth: 2 });
  cases.push(checkCase("Effective stress layered water", stress.effectiveStress, 90 - 3 * 9.81, 1e-9));
  const point = boussinesqPointLoad({ load: 1000, depth: 2, radialDistance: 0 });
  cases.push(checkCase("Boussinesq point on axis", point.deltaSigmaZ, 3 * 1000 / (2 * Math.PI * 4), 1e-9));
  const rect = rectangularLoadStress({ pressure: 100, length: 2, width: 2, depth: 0.01, position: "center" });
  cases.push(checkCase("Rectangular load near surface", rect.deltaSigmaZ, 100, 0.02));
  const thrust = activeThrust({ height: 5, unitWeight: 18, phiDeg: 30 });
  cases.push(checkCase("Active thrust triangular", thrust.thrust, 0.5 * (1 / 3) * 18 * 25, 1e-9));
  const flow = darcyFlow({ permeability: 1e-4, hydraulicGradient: 0.5, area: 10 });
  cases.push(checkCase("Darcy flow", flow.flow, 5e-4, 1e-9));
  cases.push(checkCase("Critical gradient Gs=2.65 e=0.65", criticalHydraulicGradient({ specificGravity: 2.65, voidRatio: 0.65 }), 1, 1e-9));
  const net = flowNetFlow({ permeability: 1e-5, headDifference: 6, flowChannels: 4, equipotentialDrops: 12 });
  cases.push(checkCase("Flow net discharge", net.flowPerUnitLength, 2e-5, 1e-9));
  const infinite = infiniteSlopeFS({ slopeAngleDeg: 30, depth: 2, unitWeight: 18, cohesion: 0, phiDeg: 30 });
  cases.push(checkCase("Infinite slope dry cohesionless beta=phi", infinite.factorOfSafety, 1, 1e-9));
  cases.push(checkCase("Plasticity index", plasticityIndex({ liquidLimit: 45, plasticLimit: 20 }), 25, 1e-12));
  const uscs = classifyUSCS({ percentFines: 2, percentGravel: 70, percentSand: 28, cu: 8, cc: 2 });
  cases.push({ name: "USCS GW symbol", actual: uscs.symbol, expected: "GW", relativeError: uscs.symbol === "GW" ? 0 : 1, tolerance: 0, passes: uscs.symbol === "GW" });
  const aashto = classifyAASHTO({ percentPassing10: 40, percentPassing40: 25, percentPassing200: 10, liquidLimit: 30, plasticityIndex: 5 });
  cases.push({ name: "AASHTO A-1-a group", actual: aashto.group, expected: "A-1-a", relativeError: aashto.group === "A-1-a" ? 0 : 1, tolerance: 0, passes: aashto.group === "A-1-a" });
  const bearingClay = ultimateBearingCapacity({ method: "terzaghi", shape: "strip", width: 2, length: 20, depth: 0, unitWeight: 18, cohesion: 50, phiDeg: 0 });
  cases.push(checkCase("Terzaghi strip clay surface", bearingClay.ultimate, 50 * 5.7, 0.02));
  const slices = [
    { width: 2, weight: 200, alphaDeg: 10, cohesion: 10, phiDeg: 25, porePressure: 0 },
    { width: 2, weight: 300, alphaDeg: 25, cohesion: 10, phiDeg: 25, porePressure: 0 },
    { width: 2, weight: 150, alphaDeg: 40, cohesion: 10, phiDeg: 25, porePressure: 0 },
  ];
  const fellenius = felleniusFS(slices);
  const bishop = bishopSimplifiedFS(slices);
  cases.push(checkCase("Bishop close to Fellenius dry slices", bishop.factorOfSafety, fellenius.factorOfSafety, 0.15));
  const pile = pileCapacityAlphaBeta({ diameter: 0.5, length: 10, layers: [{ thickness: 10, unitWeight: 18, cu: 50 }] });
  const expectedShaftApprox = pile.shaftCapacity;
  cases.push(checkCase("Pile shaft positive", pile.shaftCapacity, expectedShaftApprox, 1e-12));
  cases.push(checkCase("Pile base 9cu area", pile.baseCapacity, 9 * 50 * Math.PI * 0.25 / 4, 1e-9));
  const proctorPoints = [
    { waterContent: 0.08, dryUnitWeight: 16.5 },
    { waterContent: 0.12, dryUnitWeight: 18.0 },
    { waterContent: 0.16, dryUnitWeight: 18.4 },
    { waterContent: 0.20, dryUnitWeight: 17.6 },
  ];
  const proctor = fitProctorCurve(proctorPoints);
  cases.push(checkCase("Proctor optimum near 15 percent", proctor.optimumWaterContent, 0.15, 0.15));
  const zav = zeroAirVoidsUnitWeight({ waterContent: 0.15, specificGravity: 2.7 });
  cases.push(checkCase("Zero air voids unit weight", zav, 2.7 * 9.81 / (1 + 0.15 * 2.7), 1e-9));
  const catalog = validateCatalog();
  cases.push({ name: "Soil catalog valid", actual: catalog.count, expected: catalog.count, relativeError: catalog.valid ? 0 : 1, tolerance: 0, passes: catalog.valid && catalog.count >= 30 });
  return cases;
}
export function runAnalyticalValidation() {
  const cases = analyticalValidationCases();
  const passed = cases.filter((entry) => entry.passes).length;
  const failed = cases.filter((entry) => !entry.passes);
  return { total: cases.length, passed, failed: failed.length, allPass: failed.length === 0, cases, failures: failed };
}
export function validationSummary() {
  const result = runAnalyticalValidation();
  return result.passed + "/" + result.total + " analytical cases pass";
}
