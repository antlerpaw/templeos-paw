import {
  ATM_PRESSURE_PA, G, HydraulicsError, brent, clamp, leastSquaresPolynomial,
  linearInterpolate, monotoneCubicInterpolate, polyDerivative, polyEval,
  requireFinite, requireNonNegative, requirePositive, waterVapourPressurePa,
} from "./core.mjs";
import { pipeHeadLoss } from "./pipes.mjs";

export function pumpCurveFromCoeffs(coeffs) {
  if (!Array.isArray(coeffs) || coeffs.length < 2) {
    throw new HydraulicsError("pump coeffs need at least [H0, c1]", "VALIDATION");
  }
  coeffs.forEach((c, i) => requireFinite(c, `coeffs[${i}]`));
  return Object.freeze({
    kind: "polynomial",
    coeffs: [...coeffs],
    shutoffHead: coeffs[0],
    headAt(flow) {
      requireNonNegative(flow, "flow");
      return polyEval(coeffs, flow);
    },
    derivativeAt(flow) {
      return polyEval(polyDerivative(coeffs), flow);
    },
  });
}
export function pumpCurveQuadratic(shutoffHead, coefficient) {
  requirePositive(shutoffHead, "shutoffHead");
  requireNonNegative(coefficient, "coefficient");
  return pumpCurveFromCoeffs([shutoffHead, 0, -coefficient]);
}
export function pumpCurveFromPoints(points, degree = 2) {
  if (!Array.isArray(points) || points.length < degree + 1) {
    throw new HydraulicsError("not enough points to fit pump curve", "VALIDATION");
  }
  const sorted = [...points].sort((a, b) => a.flow - b.flow);
  const fit = leastSquaresPolynomial(sorted.map((p) => p.flow), sorted.map((p) => p.head), degree);
  const curve = pumpCurveFromCoeffs(fit.coeffs);
  return { ...curve, fitRSquared: fit.rSquared, fitRmse: fit.rmse, points: sorted };
}
export function pumpCurveTabulated(points) {
  if (!Array.isArray(points) || points.length < 2) {
    throw new HydraulicsError("tabulated pump curve needs >=2 points", "VALIDATION");
  }
  const sorted = [...points].sort((a, b) => a.flow - b.flow);
  const flows = sorted.map((p) => p.flow);
  const heads = sorted.map((p) => p.head);
  return Object.freeze({
    kind: "tabulated",
    points: sorted,
    shutoffHead: heads[0],
    headAt(flow) {
      requireNonNegative(flow, "flow");
      if (flows.length >= 3) return monotoneCubicInterpolate(flows, heads, flow);
      return linearInterpolate(flows, heads, flow);
    },
    derivativeAt(flow) {
      const h = Math.max(1e-6, flow * 1e-5);
      return (this.headAt(flow + h) - this.headAt(Math.max(0, flow - h))) / (flow + h - Math.max(0, flow - h));
    },
  });
}
export function efficiencyCurveFromPoints(points) {
  if (!Array.isArray(points) || points.length < 2) {
    throw new HydraulicsError("efficiency curve needs >=2 points", "VALIDATION");
  }
  const sorted = [...points].sort((a, b) => a.flow - b.flow);
  sorted.forEach((p) => {
    requireNonNegative(p.flow, "efficiency point flow");
    if (p.efficiency <= 0 || p.efficiency > 1) {
      throw new HydraulicsError(`efficiency ${p.efficiency} outside (0,1]`, "VALIDATION");
    }
  });
  const flows = sorted.map((p) => p.flow);
  const effs = sorted.map((p) => p.efficiency);
  return Object.freeze({
    points: sorted,
    efficiencyAt(flow) {
      return clamp(linearInterpolate(flows, effs, flow), 0.01, 0.99);
    },
    bestEfficiencyPoint() {
      let best = sorted[0];
      for (const p of sorted) if (p.efficiency > best.efficiency) best = p;
      return { flow: best.flow, efficiency: best.efficiency };
    },
  });
}
export function efficiencyParabola(bestFlow, bestEfficiency) {
  requirePositive(bestFlow, "bestFlow");
  if (bestEfficiency <= 0 || bestEfficiency > 1) throw new HydraulicsError("bestEfficiency outside (0,1]", "VALIDATION");
  return Object.freeze({
    bestFlow,
    bestEfficiency,
    efficiencyAt(flow) {
      const ratio = flow / bestFlow;
      const value = bestEfficiency * (2 * ratio - ratio ** 2);
      return clamp(value, 0.01, 0.99);
    },
    bestEfficiencyPoint() {
      return { flow: bestFlow, efficiency: bestEfficiency };
    },
  });
}
export function npshRequiredCurve(points) {
  if (!Array.isArray(points) || points.length < 2) {
    throw new HydraulicsError("NPSHr curve needs >=2 points", "VALIDATION");
  }
  const sorted = [...points].sort((a, b) => a.flow - b.flow);
  const flows = sorted.map((p) => p.flow);
  const values = sorted.map((p) => p.npshr);
  return Object.freeze({
    points: sorted,
    npshrAt(flow) {
      return Math.max(0, linearInterpolate(flows, values, flow));
    },
  });
}
export function npshRequiredQuadratic(base, coefficient) {
  requireNonNegative(base, "base");
  requireNonNegative(coefficient, "coefficient");
  return Object.freeze({
    npshrAt(flow) {
      return base + coefficient * flow ** 2;
    },
  });
}
export function systemCurve(staticHead, resistance) {
  requireFinite(staticHead, "staticHead");
  requireNonNegative(resistance, "resistance");
  return Object.freeze({
    staticHead,
    resistance,
    headAt(flow) {
      return staticHead + resistance * flow * Math.abs(flow);
    },
    derivativeAt(flow) {
      return 2 * resistance * Math.abs(flow);
    },
  });
}
export function systemCurveFromPipe(staticHead, pipe, options = {}) {
  return Object.freeze({
    staticHead,
    pipe,
    headAt(flow) {
      return staticHead + pipeHeadLoss(pipe, flow, options).headLoss;
    },
    derivativeAt(flow) {
      const eps = Math.max(1e-7, Math.abs(flow) * 1e-6);
      return (this.headAt(flow + eps) - this.headAt(flow - eps)) / (2 * eps);
    },
  });
}
export function operatingPoint(pumpCurve, system, options = {}) {
  const maxFlow = options.maxFlow ?? 10;
  const fn = (q) => pumpCurve.headAt(q) - system.headAt(q);
  if (fn(0) <= 0) {
    throw new HydraulicsError("pump shutoff head does not overcome static head", "NO_SOLUTION");
  }
  let hi = maxFlow;
  while (fn(hi) > 0 && hi < 1e5) hi *= 2;
  if (fn(hi) > 0) throw new HydraulicsError("operating point beyond search range", "NO_SOLUTION");
  const solved = brent(fn, 0, hi, { tol: 1e-13 });
  const flow = solved.root;
  const head = pumpCurve.headAt(flow);
  return { flow, head, iterations: solved.iterations, residual: solved.residual };
}
export function pumpPower({ flow, head, efficiency, density = 998.2 }) {
  requireNonNegative(flow, "flow");
  requireFinite(head, "head");
  if (efficiency <= 0 || efficiency > 1) throw new HydraulicsError("efficiency outside (0,1]", "VALIDATION");
  const hydraulicPowerW = density * G * flow * head;
  const shaftPowerW = hydraulicPowerW / efficiency;
  return {
    hydraulicPowerW,
    shaftPowerW,
    shaftPowerKw: shaftPowerW / 1000,
    specificEnergyJPerKg: G * head,
  };
}
export function pumpDuty(pump, system, options = {}) {
  const point = operatingPoint(pump.curve, system, options);
  const efficiency = pump.efficiency ? pump.efficiency.efficiencyAt(point.flow) : (options.efficiency ?? 0.75);
  const power = pumpPower({ flow: point.flow, head: point.head, efficiency, density: options.density });
  const bep = pump.efficiency?.bestEfficiencyPoint?.() ?? null;
  return {
    ...point,
    efficiency,
    ...power,
    bestEfficiencyFlow: bep ? bep.flow : null,
    flowRatioToBep: bep ? point.flow / bep.flow : null,
    withinPreferredRange: bep ? point.flow >= 0.7 * bep.flow && point.flow <= 1.2 * bep.flow : null,
  };
}
export function affinityLaws({ flow, head, powerW, speedRatio, diameterRatio = 1 }) {
  requirePositive(speedRatio, "speedRatio");
  requirePositive(diameterRatio, "diameterRatio");
  const ratio = speedRatio * diameterRatio;
  return {
    flow: flow * ratio,
    head: head * ratio ** 2,
    powerW: powerW === undefined ? undefined : powerW * ratio ** 3,
    speedRatio,
    diameterRatio,
  };
}
export function scalePumpCurve(curve, speedRatio) {
  requirePositive(speedRatio, "speedRatio");
  return Object.freeze({
    kind: "scaled",
    speedRatio,
    shutoffHead: curve.headAt(0) * speedRatio ** 2,
    headAt(flow) {
      return speedRatio ** 2 * curve.headAt(flow / speedRatio);
    },
    derivativeAt(flow) {
      return speedRatio * curve.derivativeAt(flow / speedRatio);
    },
  });
}
export function trimImpellerCurve(curve, diameterRatio) {
  requirePositive(diameterRatio, "diameterRatio");
  if (diameterRatio > 1.1) throw new HydraulicsError("impeller trim ratio implausibly large", "VALIDATION");
  return scalePumpCurve(curve, diameterRatio);
}
export function variableSpeedOperatingPoint(curve, system, targetFlow) {
  requirePositive(targetFlow, "targetFlow");
  const requiredHead = system.headAt(targetFlow);
  const fn = (ratio) => ratio ** 2 * curve.headAt(targetFlow / ratio) - requiredHead;
  const solved = brent(fn, 0.1, 2, { tol: 1e-12 });
  return { speedRatio: solved.root, flow: targetFlow, head: requiredHead };
}
export function pumpsInSeries(curves) {
  if (!Array.isArray(curves) || curves.length === 0) throw new HydraulicsError("curves must be non-empty", "VALIDATION");
  return Object.freeze({
    kind: "series",
    shutoffHead: curves.reduce((s, c) => s + c.headAt(0), 0),
    headAt(flow) {
      return curves.reduce((s, c) => s + c.headAt(flow), 0);
    },
    derivativeAt(flow) {
      return curves.reduce((s, c) => s + c.derivativeAt(flow), 0);
    },
  });
}
export function pumpsInParallel(curves) {
  if (!Array.isArray(curves) || curves.length === 0) throw new HydraulicsError("curves must be non-empty", "VALIDATION");
  const flowAtHead = (curve, head) => {
    if (head >= curve.headAt(0)) return 0;
    const fn = (q) => curve.headAt(q) - head;
    let hi = 1;
    while (fn(hi) > 0 && hi < 1e5) hi *= 2;
    return brent(fn, 0, hi, { tol: 1e-12 }).root;
  };
  return Object.freeze({
    kind: "parallel",
    shutoffHead: Math.min(...curves.map((c) => c.headAt(0))),
    headAt(flow) {
      requireNonNegative(flow, "flow");
      if (flow === 0) return Math.min(...curves.map((c) => c.headAt(0)));
      const totalFlowAt = (head) => curves.reduce((s, c) => s + flowAtHead(c, head), 0);
      const fn = (head) => totalFlowAt(head) - flow;
      const solved = brent(fn, 0, Math.max(...curves.map((c) => c.headAt(0))), { tol: 1e-11 });
      return solved.root;
    },
    derivativeAt(flow) {
      const h = Math.max(1e-6, flow * 1e-5);
      return (this.headAt(flow + h) - this.headAt(Math.max(0, flow - h))) / (flow + h - Math.max(0, flow - h));
    },
    flowSplitAtHead(head) {
      return curves.map((c) => flowAtHead(c, head));
    },
  });
}
export function npshAvailable({
  suctionLevelElevation,
  pumpElevation,
  suctionPipe = null,
  flow = 0,
  atmosphericPressurePa = ATM_PRESSURE_PA,
  temperatureC = 20,
  density = 998.2,
  vapourPressurePa = null,
  options = {},
}) {
  requireFinite(suctionLevelElevation, "suctionLevelElevation");
  requireFinite(pumpElevation, "pumpElevation");
  const vapour = vapourPressurePa ?? waterVapourPressurePa(temperatureC);
  const pressureHead = (atmosphericPressurePa - vapour) / (density * G);
  const staticHead = suctionLevelElevation - pumpElevation;
  let frictionLoss = 0;
  if (suctionPipe && flow !== 0) {
    frictionLoss = Math.abs(pipeHeadLoss(suctionPipe, flow, options).headLoss);
  }
  return {
    npsha: pressureHead + staticHead - frictionLoss,
    pressureHead,
    staticHead,
    frictionLoss,
    vapourPressurePa: vapour,
    floodedSuction: staticHead > 0,
  };
}
export function cavitationCheck({ npsha, npshr, safetyMargin = 0.5, ratioMargin = 1.1 }) {
  requireFinite(npsha, "npsha");
  requireNonNegative(npshr, "npshr");
  const margin = npsha - npshr;
  const ratio = npshr === 0 ? Infinity : npsha / npshr;
  return {
    npsha,
    npshr,
    margin,
    ratio,
    ok: margin >= safetyMargin && ratio >= ratioMargin,
    cavitationRisk: margin < 0 ? "severe" : margin < safetyMargin ? "marginal" : "none",
  };
}
export function maxSuctionLift({ temperatureC = 20, atmosphericPressurePa = ATM_PRESSURE_PA, density = 998.2, npshr = 0, frictionLoss = 0, safetyMargin = 0.5 }) {
  const vapour = waterVapourPressurePa(temperatureC);
  const pressureHead = (atmosphericPressurePa - vapour) / (density * G);
  return {
    maxLift: pressureHead - npshr - frictionLoss - safetyMargin,
    pressureHead,
    vapourPressurePa: vapour,
  };
}
export function atmosphericPressureAtAltitude(altitudeM) {
  requireFinite(altitudeM, "altitudeM");
  return ATM_PRESSURE_PA * (1 - 2.25577e-5 * altitudeM) ** 5.25588;
}
export function specificSpeed({ flow, head, rpm, stages = 1 }) {
  requirePositive(flow, "flow");
  requirePositive(head, "head");
  requirePositive(rpm, "rpm");
  const headPerStage = head / stages;
  const omega = (rpm * 2 * Math.PI) / 60;
  const dimensionless = (omega * Math.sqrt(flow)) / (G * headPerStage) ** 0.75;
  const metric = (rpm * Math.sqrt(flow)) / headPerStage ** 0.75;
  let type = "radial";
  if (dimensionless > 2.2) type = "axial";
  else if (dimensionless > 1.2) type = "mixed-flow";
  else if (dimensionless > 0.6) type = "francis";
  return { dimensionless, metric, type, headPerStage };
}
export function suctionSpecificSpeed({ flow, npshr, rpm }) {
  requirePositive(flow, "flow");
  requirePositive(npshr, "npshr");
  requirePositive(rpm, "rpm");
  const omega = (rpm * 2 * Math.PI) / 60;
  return (omega * Math.sqrt(flow)) / (G * npshr) ** 0.75;
}
export function thomaSigma({ npsha, head }) {
  requirePositive(head, "head");
  return npsha / head;
}
export function viscosityCorrection({ kinematicViscosityCst, flow, head, efficiency }) {
  requirePositive(kinematicViscosityCst, "kinematicViscosityCst");
  if (kinematicViscosityCst <= 1) {
    return { flowFactor: 1, headFactor: 1, efficiencyFactor: 1, correctedFlow: flow, correctedHead: head, correctedEfficiency: efficiency };
  }
  const logNu = Math.log10(kinematicViscosityCst);
  const efficiencyFactor = clamp(1 - 0.12 * logNu, 0.4, 1);
  const headFactor = clamp(1 - 0.05 * logNu, 0.6, 1);
  const flowFactor = clamp(1 - 0.03 * logNu, 0.7, 1);
  return {
    flowFactor,
    headFactor,
    efficiencyFactor,
    correctedFlow: flow * flowFactor,
    correctedHead: head * headFactor,
    correctedEfficiency: efficiency * efficiencyFactor,
  };
}
export function pumpEnergyAnnual({ flow, head, efficiency, hoursPerYear = 4000, pricePerKwh = 0.2, density = 998.2, motorEfficiency = 0.92, driveEfficiency = 0.97 }) {
  const power = pumpPower({ flow, head, efficiency, density });
  const wirePowerKw = power.shaftPowerKw / (motorEfficiency * driveEfficiency);
  const energyKwh = wirePowerKw * hoursPerYear;
  return {
    ...power,
    wirePowerKw,
    energyKwhPerYear: energyKwh,
    costPerYear: energyKwh * pricePerKwh,
    wireToWaterEfficiency: efficiency * motorEfficiency * driveEfficiency,
  };
}
export function throttlingLoss({ pumpCurve, system, targetFlow }) {
  requirePositive(targetFlow, "targetFlow");
  const pumpHead = pumpCurve.headAt(targetFlow);
  const systemHead = system.headAt(targetFlow);
  const excess = pumpHead - systemHead;
  return {
    targetFlow,
    pumpHead,
    systemHead,
    throttledHead: Math.max(0, excess),
    feasible: excess >= 0,
  };
}
export function pumpSelectionScore(candidate, duty) {
  const flowError = Math.abs(candidate.flow - duty.flow) / duty.flow;
  const headError = Math.abs(candidate.head - duty.head) / duty.head;
  const efficiencyPenalty = 1 - candidate.efficiency;
  const bepPenalty = candidate.flowRatioToBep ? Math.abs(candidate.flowRatioToBep - 1) : 0.5;
  return flowError * 2 + headError * 2 + efficiencyPenalty + bepPenalty * 0.5;
}
export function runoutCheck(pump, flow) {
  const bep = pump.efficiency?.bestEfficiencyPoint?.();
  if (!bep) return { ok: null, reason: "no efficiency curve" };
  const ratio = flow / bep.flow;
  return {
    flowRatioToBep: ratio,
    ok: ratio <= 1.3,
    warning: ratio > 1.3 ? "runout: flow beyond 130% BEP, check NPSHr and motor overload" : null,
  };
}
export function minimumFlowCheck(pump, flow, minFractionOfBep = 0.3) {
  const bep = pump.efficiency?.bestEfficiencyPoint?.();
  if (!bep) return { ok: null, reason: "no efficiency curve" };
  const minFlow = minFractionOfBep * bep.flow;
  return { minFlow, ok: flow >= minFlow, warning: flow < minFlow ? "below minimum continuous stable flow" : null };
}
export function motorSizing({ shaftPowerKw, serviceFactor = 1.15, standardSizesKw = [0.37, 0.55, 0.75, 1.1, 1.5, 2.2, 3, 4, 5.5, 7.5, 11, 15, 18.5, 22, 30, 37, 45, 55, 75, 90, 110, 132, 160, 200, 250] }) {
  requirePositive(shaftPowerKw, "shaftPowerKw");
  const required = shaftPowerKw * serviceFactor;
  const selected = standardSizesKw.find((s) => s >= required) ?? null;
  return { requiredKw: required, selectedKw: selected, loading: selected ? shaftPowerKw / selected : null };
}
export function pumpCurveTable(curve, flows, efficiencyCurve = null, npshrCurve = null) {
  return flows.map((flow) => {
    const head = curve.headAt(flow);
    const efficiency = efficiencyCurve ? efficiencyCurve.efficiencyAt(flow) : null;
    const power = efficiency ? pumpPower({ flow, head, efficiency }) : null;
    return {
      flow,
      head,
      efficiency,
      shaftPowerKw: power ? power.shaftPowerKw : null,
      npshr: npshrCurve ? npshrCurve.npshrAt(flow) : null,
    };
  });
}
export function boosterPumpHead({ requiredPressurePa, suctionPressurePa, density = 998.2, lossesHead = 0 }) {
  const differential = (requiredPressurePa - suctionPressurePa) / (density * G);
  return { requiredHead: differential + lossesHead, differentialHead: differential, lossesHead };
}
export function jockeyPumpDuty({ systemVolumeM3, allowableLeakageM3h, pressureHead }) {
  requirePositive(systemVolumeM3, "systemVolumeM3");
  requireNonNegative(allowableLeakageM3h, "allowableLeakageM3h");
  return {
    flowM3h: Math.max(allowableLeakageM3h, systemVolumeM3 * 0.01),
    head: pressureHead,
  };
}
export function pumpStartPressureCheck({ staticHead, pumpCurve, minResidualHead = 5 }) {
  const shutoff = pumpCurve.headAt(0);
  return {
    shutoffHead: shutoff,
    staticHead,
    margin: shutoff - staticHead,
    ok: shutoff - staticHead >= minResidualHead,
  };
}
