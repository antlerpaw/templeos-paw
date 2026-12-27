import { G, approxEqual, fluidProperties } from "./core.mjs";
import {
  colebrookResidual, frictionFactor, frictionFactorColebrook,
  frictionFactorHaaland, laminarHeadLossExact, pipeHeadLoss,
} from "./pipes.mjs";
import { criticalDepth, manningFlow, normalDepth } from "./openchannel.mjs";
import {
  affinityLaws, cavitationCheck, npshAvailable, operatingPoint,
  pumpCurveQuadratic, systemCurve,
} from "./pumps.mjs";
import { joukowskyHeadRise, methodOfCharacteristics, waveSpeed } from "./transient.mjs";
import { cylindricalTank, tankDrainingTime } from "./tanks.mjs";
import { solveNetwork } from "./network.mjs";

function check(name, passed, detail, tolerance = null) {
  return { name, passed: Boolean(passed), detail, tolerance };
}
export function validateLaminarFriction() {
  const re = 1000;
  const f = frictionFactorColebrook(re, 0.001);
  return check("laminar f = 64/Re", approxEqual(f, 64 / re, 1e-12), `f=${f}, expected=${64 / re}`);
}
export function validateColebrookResidual() {
  const cases = [
    [1e5, 0.0001],
    [1e6, 0.001],
    [5000, 0.01],
    [2.5e7, 0.00005],
  ];
  let maxResidual = 0;
  for (const [re, rr] of cases) {
    const f = frictionFactorColebrook(re, rr);
    const residual = Math.abs(colebrookResidual(1 / Math.sqrt(f), re, rr));
    maxResidual = Math.max(maxResidual, residual);
  }
  return check("Colebrook equation residual", maxResidual < 1e-10, `max residual=${maxResidual}`, 1e-10);
}
export function validateHaalandAccuracy() {
  let maxError = 0;
  for (const re of [5000, 1e5, 1e6, 1e7]) {
    for (const rr of [0, 0.0001, 0.001, 0.01]) {
      const exact = frictionFactorColebrook(re, rr);
      const approx = frictionFactorHaaland(re, rr);
      maxError = Math.max(maxError, Math.abs(approx - exact) / exact);
    }
  }
  return check("Haaland within 2% of Colebrook", maxError < 0.02, `max relative error=${maxError}`, 0.02);
}
export function validateFullyRoughLimit() {
  const rr = 0.01;
  const fLow = frictionFactorColebrook(1e6, rr);
  const fHigh = frictionFactorColebrook(1e8, rr);
  return check("fully rough plateau", Math.abs(fLow - fHigh) / fHigh < 0.02, `f(1e6)=${fLow}, f(1e8)=${fHigh}`);
}
export function validateLaminarHeadLoss() {
  const pipe = { diameter: 0.05, length: 100, roughness: 0.000045 };
  const flow = 0.00005;
  const numeric = pipeHeadLoss(pipe, flow);
  const exact = laminarHeadLossExact({ length: 100, diameter: 0.05, flow, nu: 1.004e-6 });
  const relError = Math.abs(numeric.headLoss - exact.headLoss) / exact.headLoss;
  return check("Hagen-Poiseuille laminar head loss", relError < 0.02 && numeric.regime === "laminar",
    `numeric=${numeric.headLoss}, exact=${exact.headLoss}, Re=${numeric.reynolds}`);
}
export function validateHeadLossScaling() {
  const pipe = { diameter: 0.3, length: 1000, roughness: 0.000045 };
  const h1 = pipeHeadLoss(pipe, 0.05).headLoss;
  const h2 = pipeHeadLoss(pipe, 0.1).headLoss;
  const ratio = h2 / h1;
  return check("turbulent head loss ~ Q^2", ratio > 3.4 && ratio < 4.1, `ratio for doubled flow=${ratio}`);
}
export function validateManningInversion() {
  const section = { type: "trapezoidal", bottomWidth: 3, sideSlope: 1.5 };
  const slope = 0.001;
  const n = 0.03;
  const flow = 8;
  const normal = normalDepth(section, flow, slope, n);
  const backFlow = manningFlow(section, normal.depth, slope, n).flow;
  return check("Manning normal-depth inversion", approxEqual(backFlow, flow, 1e-9),
    `depth=${normal.depth}, back-flow=${backFlow}`);
}
export function validateCriticalDepthRectangular() {
  const width = 4;
  const flow = 12;
  const expected = (flow ** 2 / (G * width ** 2)) ** (1 / 3);
  const result = criticalDepth({ type: "rectangular", width }, flow);
  return check("rectangular critical depth formula", approxEqual(result.depth, expected, 1e-12),
    `yc=${result.depth}, expected=${expected}`);
}
export function validatePumpOperatingPoint() {
  const curve = pumpCurveQuadratic(50, 2000);
  const system = systemCurve(20, 1500);
  const point = operatingPoint(curve, system);
  const expectedFlow = Math.sqrt((50 - 20) / (2000 + 1500));
  return check("pump operating point analytic", approxEqual(point.flow, expectedFlow, 1e-10),
    `flow=${point.flow}, expected=${expectedFlow}, head=${point.head}`);
}
export function validateAffinityLaws() {
  const scaled = affinityLaws({ flow: 0.05, head: 40, powerW: 30000, speedRatio: 0.8 });
  const ok = approxEqual(scaled.flow, 0.04, 1e-12)
    && approxEqual(scaled.head, 40 * 0.64, 1e-12)
    && approxEqual(scaled.powerW, 30000 * 0.512, 1e-12);
  return check("affinity laws Q~N, H~N^2, P~N^3", ok, JSON.stringify(scaled));
}
export function validateNpsh() {
  const result = npshAvailable({
    suctionLevelElevation: 2,
    pumpElevation: 0,
    temperatureC: 20,
  });
  const expected = (101325 - 2339) / (998.2 * G) + 2;
  const ok = Math.abs(result.npsha - expected) < 0.15;
  const cavitation = cavitationCheck({ npsha: result.npsha, npshr: 3 });
  return check("NPSHa at flooded suction", ok && cavitation.ok, `NPSHa=${result.npsha}, expected~${expected}`);
}
export function validateJoukowsky() {
  const head = joukowskyHeadRise({ waveSpeed: 1200, velocityChange: 1.5 });
  const expected = (1200 * 1.5) / G;
  return check("Joukowsky head rise", approxEqual(head, expected, 1e-12), `dH=${head} m`);
}
export function validateWaveSpeed() {
  const steel = waveSpeed({ diameter: 0.5, wallThickness: 0.01, material: "steel" });
  const pvc = waveSpeed({ diameter: 0.5, wallThickness: 0.02, material: "pvc" });
  const ok = steel.waveSpeed > 900 && steel.waveSpeed < 1400 && pvc.waveSpeed < steel.waveSpeed;
  return check("wave speed steel vs PVC", ok, `steel=${steel.waveSpeed}, pvc=${pvc.waveSpeed}`);
}
export function validateMocSurge() {
  const a = 1000;
  const diameter = 0.5;
  const area = (Math.PI * diameter ** 2) / 4;
  const velocity = 1.2;
  const flow = velocity * area;
  const result = methodOfCharacteristics({
    length: 1000,
    diameter,
    reservoirHead: 50,
    initialFlow: flow,
    waveSpeed: a,
    duration: 3,
    reaches: 20,
    closureType: "instant",
    closureTime: 0.001,
  });
  const expectedRise = joukowskyHeadRise({ waveSpeed: a, velocityChange: velocity });
  const rise = result.maxHead - result.initialValveHead;
  const relError = Math.abs(rise - expectedRise) / expectedRise;
  return check("MOC instant closure vs Joukowsky", relError < 0.08,
    `MOC rise=${rise}, Joukowsky=${expectedRise}, relError=${relError}`, 0.08);
}
export function validateTankDraining() {
  const tank = cylindricalTank({ diameter: 2, height: 3 });
  const result = tankDrainingTime({ tank, orificeDiameter: 0.05, initialLevel: 2.25, finalLevel: 0 });
  const areaTank = Math.PI;
  const areaOrifice = (Math.PI * 0.05 ** 2) / 4;
  const analytic = (2 * areaTank * Math.sqrt(2.25)) / (0.62 * areaOrifice * Math.sqrt(2 * G));
  const relError = Math.abs(result.drainingTimeSeconds - analytic) / analytic;
  return check("Torricelli draining time", relError < 0.01,
    `numeric=${result.drainingTimeSeconds}, analytic=${analytic}`);
}
export function validateNetworkContinuity() {
  const network = sampleNetwork();
  const result = solveNetwork(network);
  const ok = result.diagnostics.maxContinuityResidual < 1e-9 && result.diagnostics.converged;
  return check("network continuity (gradient method)", ok,
    `residual=${result.diagnostics.maxContinuityResidual}, iterations=${result.diagnostics.iterations}`);
}
export function validateNetworkEnergy() {
  const network = sampleNetwork();
  const result = solveNetwork(network);
  let maxError = 0;
  for (const pipe of result.pipes) {
    const from = result.nodes.find((n) => n.id === pipe.from);
    const to = result.nodes.find((n) => n.id === pipe.to);
    maxError = Math.max(maxError, Math.abs((from.head - to.head) - pipe.headLoss));
  }
  return check("network energy balance per pipe", maxError < 1e-6, `max head error=${maxError} m`);
}
export function validateHardyCrossAgreement() {
  const network = sampleNetwork();
  const gradient = solveNetwork(network, { method: "gradient" });
  const hardyCross = solveNetwork(network, { method: "hardy-cross" });
  let maxDiff = 0;
  for (const pipe of gradient.pipes) {
    const other = hardyCross.pipes.find((p) => p.id === pipe.id);
    maxDiff = Math.max(maxDiff, Math.abs(pipe.flow - other.flow));
  }
  return check("Hardy-Cross agrees with gradient method", maxDiff < 1e-6, `max flow difference=${maxDiff}`);
}
export function validateFluidProperties() {
  const cold = fluidProperties(5);
  const warm = fluidProperties(35);
  const ok = cold.kinematicViscosity > warm.kinematicViscosity
    && warm.vapourPressurePa > cold.vapourPressurePa
    && Math.abs(fluidProperties(20).density - 998.2) < 1;
  return check("water properties vs temperature", ok,
    `nu(5C)=${cold.kinematicViscosity}, nu(35C)=${warm.kinematicViscosity}`);
}
export function validateFrictionMethodsAgreement() {
  const re = 2e5;
  const rr = 0.0005;
  const values = ["colebrook", "haaland", "swamee-jain", "churchill", "serghides"]
    .map((method) => frictionFactor(re, rr, method));
  const spread = (Math.max(...values) - Math.min(...values)) / values[0];
  return check("explicit friction formulas agree", spread < 0.02, `values=${values.join(",")}, spread=${spread}`);
}
export function sampleNetwork() {
  return {
    nodes: [
      { id: "R", elevation: 0, fixedHead: 60, demand: 0, x: 80, y: 300 },
      { id: "A", elevation: 10, demand: 0.03, x: 280, y: 150 },
      { id: "B", elevation: 12, demand: 0.04, x: 280, y: 450 },
      { id: "C", elevation: 15, demand: 0.05, x: 500, y: 300 },
      { id: "D", elevation: 18, demand: 0.02, x: 700, y: 300 },
    ],
    pipes: [
      { id: "P1", from: "R", to: "A", length: 800, diameter: 0.3, roughness: 0.00012 },
      { id: "P2", from: "R", to: "B", length: 900, diameter: 0.3, roughness: 0.00012 },
      { id: "P3", from: "A", to: "C", length: 700, diameter: 0.25, roughness: 0.00012 },
      { id: "P4", from: "B", to: "C", length: 700, diameter: 0.25, roughness: 0.00012 },
      { id: "P5", from: "A", to: "B", length: 600, diameter: 0.2, roughness: 0.00012 },
      { id: "P6", from: "C", to: "D", length: 500, diameter: 0.2, roughness: 0.00012 },
    ],
  };
}
export function runValidationSuite() {
  const checks = [
    validateLaminarFriction(),
    validateColebrookResidual(),
    validateHaalandAccuracy(),
    validateFullyRoughLimit(),
    validateLaminarHeadLoss(),
    validateHeadLossScaling(),
    validateManningInversion(),
    validateCriticalDepthRectangular(),
    validatePumpOperatingPoint(),
    validateAffinityLaws(),
    validateNpsh(),
    validateJoukowsky(),
    validateWaveSpeed(),
    validateMocSurge(),
    validateTankDraining(),
    validateNetworkContinuity(),
    validateNetworkEnergy(),
    validateHardyCrossAgreement(),
    validateFluidProperties(),
    validateFrictionMethodsAgreement(),
  ];
  const passed = checks.filter((c) => c.passed).length;
  return {
    checks,
    passed,
    failed: checks.length - passed,
    total: checks.length,
    allPassed: passed === checks.length,
  };
}
export function validationReportMarkdown(suite = runValidationSuite()) {
  const lines = ["# cad11 hydraulics analytic validation", ""];
  lines.push(`${suite.passed}/${suite.total} checks passed`);
  lines.push("");
  for (const item of suite.checks) {
    lines.push(`- [${item.passed ? "x" : " "}] ${item.name}: ${item.detail}`);
  }
  return `${lines.join("\n")}\n`;
}
