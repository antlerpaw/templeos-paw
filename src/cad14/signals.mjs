// Traffic signal timing: Webster design, HCM delay, actuated control,
// coordination / green-wave bandwidth and timing optimisation.
import { assertNonNegative, assertPositive, clamp, mean } from "./rng.mjs";
import { laneGroupCapacity, signalizedLos } from "./capacity.mjs";

export class SignalPhase {
  constructor(id, options = {}) {
    this.id = id;
    this.movements = options.movements ?? [];
    this.greenS = options.greenS ?? 20;
    this.yellowS = options.yellowS ?? 3;
    this.allRedS = options.allRedS ?? 1;
    this.minGreenS = options.minGreenS ?? 7;
    this.maxGreenS = options.maxGreenS ?? 60;
    this.pedWalkS = options.pedWalkS ?? 0;
    this.pedClearanceS = options.pedClearanceS ?? 0;
    this.lostTimeS = options.lostTimeS ?? 4; // start-up + clearance loss
    this.demandVehH = options.demandVehH ?? 0;
    this.saturationVehH = options.saturationVehH ?? 1800;
  }
  get displayS() {
    return this.greenS + this.yellowS + this.allRedS;
  }
  get effectiveGreenS() {
    return Math.max(0, this.greenS + this.yellowS - this.lostTimeS);
  }
  get flowRatio() {
    return this.saturationVehH > 0 ? this.demandVehH / this.saturationVehH : 0;
  }
  requiredGreenForPedestrians() {
    return this.pedWalkS + this.pedClearanceS;
  }
  validate() {
    const problems = [];
    if (this.greenS < this.minGreenS) problems.push(`${this.id}: green < min green`);
    if (this.greenS > this.maxGreenS) problems.push(`${this.id}: green > max green`);
    if (this.greenS < this.requiredGreenForPedestrians()) {
      problems.push(`${this.id}: green too short for pedestrians`);
    }
    if (this.yellowS < 3) problems.push(`${this.id}: yellow below 3 s`);
    return problems;
  }
}

export class SignalPlan {
  constructor(id, phases, options = {}) {
    this.id = id;
    this.phases = phases;
    this.offsetS = options.offsetS ?? 0;
    this.coordinatedPhaseId = options.coordinatedPhaseId ?? phases[0]?.id;
  }
  get cycleS() {
    return this.phases.reduce((acc, p) => acc + p.displayS, 0);
  }
  get totalLostTimeS() {
    return this.phases.reduce((acc, p) => acc + p.lostTimeS, 0);
  }
  get totalEffectiveGreenS() {
    return this.phases.reduce((acc, p) => acc + p.effectiveGreenS, 0);
  }
  phase(id) {
    const found = this.phases.find((p) => p.id === id);
    if (!found) throw new Error(`unknown phase ${id}`);
    return found;
  }
  // State of every phase at absolute time t (seconds).
  stateAt(t) {
    const cycle = this.cycleS;
    let local = (t - this.offsetS) % cycle;
    if (local < 0) local += cycle;
    let cursor = 0;
    for (const phase of this.phases) {
      const greenEnd = cursor + phase.greenS;
      const yellowEnd = greenEnd + phase.yellowS;
      const phaseEnd = yellowEnd + phase.allRedS;
      if (local < greenEnd) {
        return { phase: phase.id, aspect: "green", elapsedS: local - cursor, remainingS: greenEnd - local, cyclePositionS: local };
      }
      if (local < yellowEnd) {
        return { phase: phase.id, aspect: "yellow", elapsedS: local - greenEnd, remainingS: yellowEnd - local, cyclePositionS: local };
      }
      if (local < phaseEnd) {
        return { phase: phase.id, aspect: "allred", elapsedS: local - yellowEnd, remainingS: phaseEnd - local, cyclePositionS: local };
      }
      cursor = phaseEnd;
    }
    return { phase: this.phases[0].id, aspect: "green", elapsedS: 0, remainingS: 0, cyclePositionS: 0 };
  }
  isGreen(phaseId, t) {
    const state = this.stateAt(t);
    return state.phase === phaseId && state.aspect === "green";
  }
  // Seconds from t until the given phase next shows green (0 if green now).
  timeToGreen(phaseId, t) {
    if (this.isGreen(phaseId, t)) return 0;
    const cycle = this.cycleS;
    let local = (t - this.offsetS) % cycle;
    if (local < 0) local += cycle;
    let cursor = 0;
    for (const phase of this.phases) {
      if (phase.id === phaseId) {
        let wait = cursor - local;
        if (wait <= 0) wait += cycle;
        return wait;
      }
      cursor += phase.displayS;
    }
    throw new Error(`unknown phase ${phaseId}`);
  }
  validate() {
    const problems = [];
    for (const phase of this.phases) problems.push(...phase.validate());
    if (this.cycleS < 30) problems.push("cycle shorter than 30 s");
    if (this.cycleS > 180) problems.push("cycle longer than 180 s");
    return { ok: problems.length === 0, problems };
  }
  clone() {
    const phases = this.phases.map(
      (p) =>
        new SignalPhase(p.id, {
          movements: p.movements.slice(),
          greenS: p.greenS,
          yellowS: p.yellowS,
          allRedS: p.allRedS,
          minGreenS: p.minGreenS,
          maxGreenS: p.maxGreenS,
          pedWalkS: p.pedWalkS,
          pedClearanceS: p.pedClearanceS,
          lostTimeS: p.lostTimeS,
          demandVehH: p.demandVehH,
          saturationVehH: p.saturationVehH,
        }),
    );
    return new SignalPlan(this.id, phases, {
      offsetS: this.offsetS,
      coordinatedPhaseId: this.coordinatedPhaseId,
    });
  }
}

// Yellow interval from kinematics: t = tr + v / (2(a + g*G)).
export function yellowIntervalS(speedKmh, gradePct = 0, reactionS = 1, decelMs2 = 3) {
  const v = speedKmh / 3.6;
  const effectiveDecel = decelMs2 + 9.81 * (gradePct / 100);
  return reactionS + v / (2 * Math.max(0.5, effectiveDecel));
}

export function allRedIntervalS(crossingWidthM, vehicleLengthM, speedKmh) {
  assertPositive("speedKmh", speedKmh);
  return (crossingWidthM + vehicleLengthM) / (speedKmh / 3.6);
}

export function pedestrianClearanceS(crossingLengthM, walkSpeedMs = 1.2) {
  assertPositive("walkSpeedMs", walkSpeedMs);
  return crossingLengthM / walkSpeedMs;
}

// Webster optimum cycle: C0 = (1.5L + 5) / (1 - Y).
export function websterOptimumCycle(totalLostTimeS, sumFlowRatios) {
  assertNonNegative("totalLostTimeS", totalLostTimeS);
  if (sumFlowRatios >= 1) return Infinity;
  if (sumFlowRatios < 0) throw new RangeError("sumFlowRatios < 0");
  return (1.5 * totalLostTimeS + 5) / (1 - sumFlowRatios);
}

export function practicalCycle(totalLostTimeS, sumFlowRatios, targetX = 0.9) {
  if (sumFlowRatios >= targetX) return Infinity;
  return totalLostTimeS / (1 - sumFlowRatios / targetX);
}

// Allocate effective greens in proportion to critical flow ratios.
export function allocateGreens(cycleS, phases) {
  const lost = phases.reduce((acc, p) => acc + p.lostTimeS, 0);
  const available = cycleS - lost;
  if (available <= 0) throw new RangeError("cycle too short for lost time");
  const ySum = phases.reduce((acc, p) => acc + p.flowRatio, 0);
  const greens = new Map();
  for (const phase of phases) {
    const share = ySum > 0 ? phase.flowRatio / ySum : 1 / phases.length;
    const effective = available * share;
    const display = effective + phase.lostTimeS - phase.yellowS;
    greens.set(phase.id, {
      effectiveGreenS: effective,
      displayGreenS: Math.max(phase.minGreenS, display),
      gOverC: effective / cycleS,
    });
  }
  return greens;
}

export function designWebsterPlan(id, phaseSpecs, options = {}) {
  const phases = phaseSpecs.map((spec) => new SignalPhase(spec.id, spec));
  const lost = phases.reduce((acc, p) => acc + p.lostTimeS, 0);
  const ySum = phases.reduce((acc, p) => acc + p.flowRatio, 0);
  const minCycle = options.minCycleS ?? 40;
  const maxCycle = options.maxCycleS ?? 150;
  let cycle = websterOptimumCycle(lost, ySum);
  if (!Number.isFinite(cycle)) cycle = maxCycle;
  cycle = clamp(Math.round(cycle), minCycle, maxCycle);
  // Respect pedestrian minima: grow the cycle until every phase fits.
  for (let guard = 0; guard < 40; guard++) {
    const greens = allocateGreens(cycle, phases);
    let ok = true;
    for (const phase of phases) {
      const need = Math.max(phase.minGreenS, phase.requiredGreenForPedestrians());
      if (greens.get(phase.id).displayGreenS < need) ok = false;
    }
    if (ok || cycle >= maxCycle) break;
    cycle += 5;
  }
  const greens = allocateGreens(cycle, phases);
  for (const phase of phases) {
    const need = Math.max(phase.minGreenS, phase.requiredGreenForPedestrians());
    phase.greenS = Math.round(Math.max(need, greens.get(phase.id).displayGreenS));
  }
  const plan = new SignalPlan(id, phases, options);
  return { plan, designCycleS: cycle, sumFlowRatios: ySum, totalLostTimeS: lost, oversaturated: ySum >= 1 };
}

// HCM signalised delay: d = d1*PF + d2 + d3.
export function uniformDelayS(cycleS, greenS, vcRatio) {
  assertPositive("cycleS", cycleS);
  const lambda = clamp(greenS / cycleS, 0, 1);
  const x = Math.min(vcRatio, 1);
  const numerator = 0.5 * cycleS * (1 - lambda) ** 2;
  const denominator = 1 - Math.min(1, x) * lambda;
  return numerator / Math.max(1e-9, denominator);
}

export function incrementalDelayS(vcRatio, capacityVehH, options = {}) {
  const k = options.k ?? 0.5; // actuated control factor
  const i = options.i ?? 1.0; // upstream filtering
  const t = options.analysisPeriodH ?? 0.25;
  assertPositive("capacityVehH", capacityVehH);
  const x = vcRatio;
  const inside = (x - 1) ** 2 + (8 * k * i * x) / (capacityVehH * t);
  return 900 * t * (x - 1 + Math.sqrt(Math.max(0, inside)));
}

export function initialQueueDelayS(initialQueueVeh, volumeVehH, capacityVehH, periodH = 0.25) {
  if (initialQueueVeh <= 0) return 0;
  const excess = Math.max(0, volumeVehH - capacityVehH);
  const queueAtEnd = initialQueueVeh + excess * periodH;
  const avgQueue = (initialQueueVeh + queueAtEnd) / 2;
  const vehicles = Math.max(1, volumeVehH * periodH);
  return (avgQueue * periodH * 3600) / vehicles;
}

export function progressionFactor(arrivalType = 3, greenRatio = 0.5, vcRatio = 0.8) {
  // HCM platoon ratio Rp by arrival type; PF = (1-P)/(1-g/C) * ...
  const platoonRatio = { 1: 0.33, 2: 0.67, 3: 1.0, 4: 1.33, 5: 1.67, 6: 2.0 }[arrivalType];
  if (platoonRatio === undefined) throw new Error(`arrival type ${arrivalType}`);
  const proportionArrivingOnGreen = Math.min(1, platoonRatio * greenRatio);
  const fPa = 1; // supplemental adjustment, neutral
  const pf =
    ((1 - proportionArrivingOnGreen) * fPa) /
    Math.max(1e-9, 1 - greenRatio) /
    (vcRatio > 1 ? vcRatio : 1);
  return clamp(pf, 0.1, 2);
}

export function laneGroupDelay(options) {
  const cycleS = options.cycleS;
  const greenS = options.effectiveGreenS;
  const saturation = options.saturationVehH;
  const volume = options.volumeVehH;
  const capacity = laneGroupCapacity(saturation, greenS, cycleS);
  const x = capacity > 0 ? volume / capacity : Infinity;
  const d1 = uniformDelayS(cycleS, greenS, x);
  const pf = progressionFactor(options.arrivalType ?? 3, greenS / cycleS, x);
  const d2 = incrementalDelayS(x, capacity, options);
  const d3 = initialQueueDelayS(options.initialQueueVeh ?? 0, volume, capacity);
  const delay = d1 * pf + d2 + d3;
  return {
    capacityVehH: capacity,
    vcRatio: x,
    uniformDelayS: d1,
    progressionFactor: pf,
    incrementalDelayS: d2,
    initialQueueDelayS: d3,
    delayS: delay,
    los: signalizedLos(delay),
  };
}

// Back-of-queue: uniform term + random/overflow term (HCM Q1 + Q2).
export function backOfQueueVeh(options) {
  const cycleS = options.cycleS;
  const greenS = options.effectiveGreenS;
  const volume = options.volumeVehH;
  const capacity = laneGroupCapacity(options.saturationVehH, greenS, cycleS);
  const x = volume / capacity;
  const lambda = greenS / cycleS;
  const pf2 = options.queueProgressionFactor ?? 1;
  const q1 = ((volume / 3600) * cycleS * (1 - lambda) * pf2) /
    Math.max(1e-9, 1 - Math.min(1, x) * lambda);
  const t = options.analysisPeriodH ?? 0.25;
  const kb = options.kb ?? 0.12;
  const i = options.i ?? 1;
  const q2 =
    0.25 * capacity * t *
    (x - 1 + Math.sqrt((x - 1) ** 2 + (8 * kb * i * x) / (capacity * t)));
  const percentileFactor = { 50: 0.67, 70: 0.85, 85: 1.0, 90: 1.08, 95: 1.18, 98: 1.3 }[
    options.percentile ?? 95
  ];
  if (percentileFactor === undefined) throw new Error("unsupported percentile");
  const average = q1 + Math.max(0, q2);
  return {
    uniformQueueVeh: q1,
    overflowQueueVeh: Math.max(0, q2),
    averageQueueVeh: average,
    percentileQueueVeh: average * percentileFactor,
    storageLengthM: average * percentileFactor * (options.vehicleSpacingM ?? 7),
  };
}

export function evaluatePlan(plan, demands = {}) {
  const cycle = plan.cycleS;
  const groups = [];
  let weightedDelay = 0;
  let totalVolume = 0;
  let worstVc = 0;
  for (const phase of plan.phases) {
    const demand = demands[phase.id] ?? {
      volumeVehH: phase.demandVehH,
      saturationVehH: phase.saturationVehH,
    };
    const result = laneGroupDelay({
      cycleS: cycle,
      effectiveGreenS: phase.effectiveGreenS,
      saturationVehH: demand.saturationVehH,
      volumeVehH: demand.volumeVehH,
      arrivalType: demand.arrivalType ?? 3,
    });
    const queue = backOfQueueVeh({
      cycleS: cycle,
      effectiveGreenS: phase.effectiveGreenS,
      saturationVehH: demand.saturationVehH,
      volumeVehH: demand.volumeVehH,
    });
    groups.push({ phase: phase.id, volumeVehH: demand.volumeVehH, ...result, queue });
    weightedDelay += result.delayS * demand.volumeVehH;
    totalVolume += demand.volumeVehH;
    worstVc = Math.max(worstVc, result.vcRatio);
  }
  const avgDelay = totalVolume > 0 ? weightedDelay / totalVolume : 0;
  return {
    cycleS: cycle,
    groups,
    avgDelayS: avgDelay,
    los: signalizedLos(avgDelay),
    worstVcRatio: worstVc,
    totalVolumeVehH: totalVolume,
    totalDelayVehH: (weightedDelay / 3600),
    stopsPerVeh: mean(groups.map((g) => stopRate(g.vcRatio, plan.phase(g.phase).effectiveGreenS / cycle))),
  };
}

// Proportion of vehicles stopped (HCM-style approximation).
export function stopRate(vcRatio, greenRatio) {
  const lambda = clamp(greenRatio, 0, 1);
  const uniform = (1 - lambda) / Math.max(1e-9, 1 - Math.min(1, vcRatio) * lambda);
  const overflow = vcRatio > 1 ? Math.min(0.5, (vcRatio - 1) * 0.5) : 0;
  return clamp(uniform + overflow, 0, 1.5);
}

// --- Coordination / green wave ---

export function idealOffsetS(distanceM, speedKmh, cycleS) {
  const travelS = distanceM / (speedKmh / 3.6);
  return ((travelS % cycleS) + cycleS) % cycleS;
}

export function twoWayOffsetErrorS(distanceM, speedKmh, cycleS) {
  // Perfect two-way progression needs travel time = k*C/2.
  const travelS = distanceM / (speedKmh / 3.6);
  const half = cycleS / 2;
  const remainder = travelS % half;
  return Math.min(remainder, half - remainder);
}

// Bandwidth of a platoon through coordinated signals: intersection of
// green windows shifted by travel time from the first junction.
export function greenWaveBandwidth(junctions, cycleS, direction = "forward") {
  if (!junctions.length) return { bandwidthS: 0, efficiency: 0 };
  let windowStart = 0;
  let windowEnd = cycleS;
  const ordered = direction === "forward" ? junctions : junctions.slice().reverse();
  const origin = ordered[0];
  for (const junction of ordered) {
    const travelS = Math.abs(junction.distanceM - origin.distanceM) / (junction.speedKmh / 3.6);
    let start = junction.offsetS + junction.greenStartS - travelS;
    let end = start + junction.greenS;
    // Shift the window into the cycle containing the running window.
    while (end <= windowStart - cycleS) { start += cycleS; end += cycleS; }
    while (start >= windowEnd + cycleS) { start -= cycleS; end -= cycleS; }
    // Try the copy nearest the current window centre.
    const centre = (windowStart + windowEnd) / 2;
    while (end < centre - cycleS / 2) { start += cycleS; end += cycleS; }
    while (start > centre + cycleS / 2) { start -= cycleS; end -= cycleS; }
    windowStart = Math.max(windowStart, start);
    windowEnd = Math.min(windowEnd, end);
    if (windowEnd <= windowStart) {
      return { bandwidthS: 0, efficiency: 0, attainability: 0 };
    }
  }
  const bandwidth = windowEnd - windowStart;
  const maxGreen = Math.min(...junctions.map((j) => j.greenS));
  return {
    bandwidthS: bandwidth,
    efficiency: bandwidth / cycleS,
    attainability: maxGreen > 0 ? bandwidth / maxGreen : 0,
    windowStartS: ((windowStart % cycleS) + cycleS) % cycleS,
  };
}

export function coordinateCorridor(junctions, cycleS, speedKmh) {
  // offsets[i] = travel time from junction 0 modulo cycle.
  return junctions.map((junction, index) => {
    const distance = junction.distanceM - junctions[0].distanceM;
    return {
      id: junction.id ?? index,
      offsetS: idealOffsetS(distance, speedKmh, cycleS),
      travelTimeS: distance / (speedKmh / 3.6),
    };
  });
}

// --- Actuated control ---

export class ActuatedController {
  constructor(plan, options = {}) {
    this.plan = plan;
    this.passageTimeS = options.passageTimeS ?? 3;
    this.minGapS = options.minGapS ?? 2.5;
    this.currentPhaseIndex = 0;
    this.phaseElapsedS = 0;
    this.lastActuationS = 0;
    this.timeS = 0;
    this.log = [];
  }
  get currentPhase() {
    return this.plan.phases[this.currentPhaseIndex];
  }
  actuate() {
    this.lastActuationS = this.timeS;
  }
  // Advance dt; detectorCall says a vehicle is on the current approach,
  // opposingCall says another phase is demanding service.
  step(dt, detectorCall, opposingCall) {
    this.timeS += dt;
    this.phaseElapsedS += dt;
    if (detectorCall) this.actuate();
    const phase = this.currentPhase;
    const gap = this.timeS - this.lastActuationS;
    let reason = null;
    if (this.phaseElapsedS >= phase.maxGreenS && opposingCall) reason = "max-out";
    else if (
      this.phaseElapsedS >= phase.minGreenS &&
      opposingCall &&
      gap >= this.passageTimeS
    ) {
      reason = "gap-out";
    } else if (this.phaseElapsedS >= phase.maxGreenS && !opposingCall) {
      reason = "rest";
    }
    if (reason === "gap-out" || reason === "max-out") {
      this.log.push({ t: this.timeS, phase: phase.id, greenS: this.phaseElapsedS, reason });
      this.currentPhaseIndex = (this.currentPhaseIndex + 1) % this.plan.phases.length;
      this.phaseElapsedS = 0;
      this.lastActuationS = this.timeS;
      return { switched: true, reason, phase: this.currentPhase.id };
    }
    return { switched: false, reason, phase: phase.id };
  }
}

// --- Optimisation: grid + coordinate descent over cycle and splits ---

export function optimiseSignalTiming(phaseSpecs, options = {}) {
  const minCycle = options.minCycleS ?? 40;
  const maxCycle = options.maxCycleS ?? 160;
  const cycleStep = options.cycleStepS ?? 5;
  let best = null;
  for (let cycle = minCycle; cycle <= maxCycle; cycle += cycleStep) {
    const phases = phaseSpecs.map((spec) => new SignalPhase(spec.id, spec));
    const lost = phases.reduce((acc, p) => acc + p.lostTimeS, 0);
    if (cycle - lost < phases.length * 5) continue;
    const greens = allocateGreens(cycle, phases);
    for (const phase of phases) {
      const need = Math.max(phase.minGreenS, phase.requiredGreenForPedestrians());
      phase.greenS = Math.max(need, Math.round(greens.get(phase.id).displayGreenS));
    }
    const plan = new SignalPlan("candidate", phases);
    const evaluation = evaluatePlan(plan);
    const objective =
      evaluation.totalDelayVehH +
      (options.stopPenaltyVehH ?? 0) * evaluation.stopsPerVeh * evaluation.totalVolumeVehH / 3600;
    if (!best || objective < best.objective) {
      best = { plan, evaluation, objective, cycleS: plan.cycleS };
    }
  }
  if (!best) throw new Error("no feasible signal timing found");
  // Coordinate descent: nudge each green +-2 s, keep improvements.
  let improved = true;
  let rounds = 0;
  while (improved && rounds < 12) {
    improved = false;
    rounds += 1;
    for (let i = 0; i < best.plan.phases.length; i++) {
      for (const delta of [-2, 2]) {
        const candidate = best.plan.clone();
        const phase = candidate.phases[i];
        const need = Math.max(phase.minGreenS, phase.requiredGreenForPedestrians());
        phase.greenS = clamp(phase.greenS + delta, need, phase.maxGreenS);
        if (candidate.cycleS > maxCycle + 10) continue;
        const evaluation = evaluatePlan(candidate);
        if (evaluation.totalDelayVehH < best.evaluation.totalDelayVehH - 1e-9) {
          best = { plan: candidate, evaluation, objective: evaluation.totalDelayVehH, cycleS: candidate.cycleS };
          improved = true;
        }
      }
    }
  }
  return { ...best, rounds };
}

// Time-of-day plan selection by demand level.
export function selectPlanByDemand(plans, demandVehH) {
  const sorted = plans.slice().sort((a, b) => a.maxDemandVehH - b.maxDemandVehH);
  for (const entry of sorted) {
    if (demandVehH <= entry.maxDemandVehH) return entry;
  }
  return sorted[sorted.length - 1];
}

export function criticalLaneGroup(phases) {
  let worst = null;
  for (const phase of phases) {
    if (!worst || phase.flowRatio > worst.flowRatio) worst = phase;
  }
  return worst;
}

export function degreeOfSaturation(demandVehH, saturationVehH, greenS, cycleS) {
  const capacity = laneGroupCapacity(saturationVehH, greenS, cycleS);
  return capacity > 0 ? demandVehH / capacity : Infinity;
}

export function reserveCapacityPct(demandVehH, saturationVehH, greenS, cycleS) {
  const x = degreeOfSaturation(demandVehH, saturationVehH, greenS, cycleS);
  return (1 - x) * 100;
}
