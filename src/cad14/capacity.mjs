// HCM-style capacity and level-of-service analysis.
// Formulas follow the Highway Capacity Manual structure (adjustment
// factors multiplying an ideal saturation flow) with metric units:
// flows in veh/h, speeds in km/h, lengths in metres unless stated.
import { assertNonNegative, assertPositive, clamp } from "./rng.mjs";

export const IDEAL_SATURATION_FLOW = 1900; // pc/h/ln, HCM urban default

// Peak-hour factor: PHF = V / (4 * V15).
export function peakHourFactor(hourlyVolume, peak15Volume) {
  assertNonNegative("hourlyVolume", hourlyVolume);
  assertPositive("peak15Volume", peak15Volume);
  const phf = hourlyVolume / (4 * peak15Volume);
  return clamp(phf, 0.25, 1);
}

export function designFlowRate(volumeVehH, phf) {
  assertNonNegative("volumeVehH", volumeVehH);
  if (!(phf > 0 && phf <= 1)) throw new RangeError("phf outside (0,1]");
  return volumeVehH / phf;
}

// K-factor / D-factor design hourly volume from AADT.
export function designHourlyVolume(aadt, kFactor = 0.1, dFactor = 0.55) {
  assertNonNegative("aadt", aadt);
  if (!(kFactor > 0 && kFactor < 1)) throw new RangeError("kFactor outside (0,1)");
  if (!(dFactor > 0 && dFactor < 1)) throw new RangeError("dFactor outside (0,1)");
  return aadt * kFactor * dFactor;
}

// Heavy-vehicle adjustment fHV = 1 / (1 + PT(ET-1) + PR(ER-1)).
export function heavyVehicleFactor(pctTrucks, pctRvs = 0, terrain = "level") {
  const et = { level: 2.0, rolling: 3.0, mountainous: 4.5 }[terrain];
  const er = { level: 1.5, rolling: 2.0, mountainous: 3.0 }[terrain];
  if (et === undefined) throw new Error(`unknown terrain ${terrain}`);
  const pt = clamp(pctTrucks, 0, 1);
  const pr = clamp(pctRvs, 0, 1);
  return 1 / (1 + pt * (et - 1) + pr * (er - 1));
}

export function passengerCarEquivalent(gradePct, lengthKm, pctTrucks) {
  // Simplified HCM grade PCE surface: steeper/longer grades hurt more,
  // and the marginal truck matters less when trucks already dominate.
  const grade = Math.abs(gradePct);
  const base = 1.5 + 0.35 * grade + 0.6 * Math.min(lengthKm, 3);
  const dilution = 1 - 0.4 * clamp(pctTrucks, 0, 1);
  return 1 + (base - 1) * dilution;
}

// --- Saturation flow adjustment factors (HCM signalised chapter) ---

export function laneWidthFactor(widthM) {
  // fw = 1 + (W - 3.6)/9 in feet; metric form below, clamped to HCM range.
  return clamp(1 + (widthM - 3.6) / 2.74, 0.85, 1.05);
}

export function heavyVehicleSignalFactor(pctHeavy) {
  return 100 / (100 + clamp(pctHeavy, 0, 100));
}

export function gradeFactor(gradePct) {
  return clamp(1 - gradePct / 200, 0.9, 1.05);
}

export function parkingFactor(parkingManoeuvresPerHour, lanes) {
  if (parkingManoeuvresPerHour <= 0) return 1;
  const f = (lanes - 0.1 - (18 * parkingManoeuvresPerHour) / 3600) / lanes;
  return clamp(f, 0.05, 1);
}

export function busBlockageFactor(busesPerHour, lanes) {
  if (busesPerHour <= 0) return 1;
  const f = (lanes - (14.4 * busesPerHour) / 3600) / lanes;
  return clamp(f, 0.05, 1);
}

export function areaTypeFactor(cbd) {
  return cbd ? 0.9 : 1.0;
}

export function laneUtilizationFactor(lanes, demandPattern = "balanced") {
  const table = {
    balanced: [1, 0.95, 0.91, 0.88],
    leftHeavy: [1, 0.93, 0.88, 0.85],
    rightHeavy: [1, 0.94, 0.9, 0.87],
  };
  const row = table[demandPattern];
  if (!row) throw new Error(`unknown demand pattern ${demandPattern}`);
  return row[clamp(lanes, 1, 4) - 1];
}

export function rightTurnFactor(exclusiveLane, pctRightTurns, pedestrianVolume = 0) {
  if (exclusiveLane) return 0.85;
  const base = 1 - 0.15 * clamp(pctRightTurns, 0, 1);
  const pedPenalty = pedestrianVolume > 0 ? 0.05 * clamp(pctRightTurns, 0, 1) : 0;
  return clamp(base - pedPenalty, 0.7, 1);
}

export function leftTurnFactor(exclusiveLane, pctLeftTurns, opposingFlowVehH = 0) {
  if (exclusiveLane) return 0.95;
  // Permitted lefts degrade sharply with opposing flow (gap acceptance).
  const gapTerm = Math.exp(-opposingFlowVehH / 900);
  const base = 1 - 0.3 * clamp(pctLeftTurns, 0, 1) * (1 - 0.5 * gapTerm);
  return clamp(base, 0.55, 1);
}

export function saturationFlow(options = {}) {
  const lanes = options.lanes ?? 1;
  const factors = {
    laneWidth: laneWidthFactor(options.laneWidthM ?? 3.6),
    heavyVehicle: heavyVehicleSignalFactor(options.pctHeavy ?? 0),
    grade: gradeFactor(options.gradePct ?? 0),
    parking: parkingFactor(options.parkingPerHour ?? 0, lanes),
    bus: busBlockageFactor(options.busesPerHour ?? 0, lanes),
    area: areaTypeFactor(options.cbd ?? false),
    laneUse: laneUtilizationFactor(lanes, options.demandPattern),
    rightTurn: rightTurnFactor(
      options.exclusiveRight ?? false,
      options.pctRight ?? 0,
      options.pedestrianVolume ?? 0,
    ),
    leftTurn: leftTurnFactor(
      options.exclusiveLeft ?? false,
      options.pctLeft ?? 0,
      options.opposingFlowVehH ?? 0,
    ),
  };
  let product = 1;
  for (const value of Object.values(factors)) product *= value;
  const perLane = (options.idealFlow ?? IDEAL_SATURATION_FLOW) * product;
  return { perLane, total: perLane * lanes, factors };
}

export function laneGroupCapacity(saturationVehH, greenS, cycleS) {
  assertPositive("cycleS", cycleS);
  if (greenS < 0 || greenS > cycleS) throw new RangeError("green outside cycle");
  return saturationVehH * (greenS / cycleS);
}

export function volumeCapacityRatio(volumeVehH, capacityVehH) {
  assertPositive("capacityVehH", capacityVehH);
  return volumeVehH / capacityVehH;
}

// --- Level of service ---

export function signalizedLos(delaySPerVeh) {
  if (delaySPerVeh <= 10) return "A";
  if (delaySPerVeh <= 20) return "B";
  if (delaySPerVeh <= 35) return "C";
  if (delaySPerVeh <= 55) return "D";
  if (delaySPerVeh <= 80) return "E";
  return "F";
}

export function unsignalizedLos(delaySPerVeh) {
  if (delaySPerVeh <= 10) return "A";
  if (delaySPerVeh <= 15) return "B";
  if (delaySPerVeh <= 25) return "C";
  if (delaySPerVeh <= 35) return "D";
  if (delaySPerVeh <= 50) return "E";
  return "F";
}

export function freewayLos(densityPcKmLn) {
  if (densityPcKmLn <= 7) return "A";
  if (densityPcKmLn <= 11) return "B";
  if (densityPcKmLn <= 16) return "C";
  if (densityPcKmLn <= 22) return "D";
  if (densityPcKmLn <= 28) return "E";
  return "F";
}

export function losDescription(los) {
  const text = {
    A: "free flow, negligible delay",
    B: "stable flow, slight delay",
    C: "stable flow, noticeable delay",
    D: "approaching unstable, tolerable delay",
    E: "at capacity, long delay",
    F: "over capacity, breakdown / forced flow",
  };
  return text[los] ?? "unknown";
}

// --- Freeway / multilane ---

export function freeFlowSpeed(baseFfsKmh, adjustments = {}) {
  const laneWidthAdj = adjustments.laneWidthAdj ?? 0;
  const lateralAdj = adjustments.lateralClearanceAdj ?? 0;
  const lanesAdj = adjustments.lanesAdj ?? 0;
  const interchangeAdj = adjustments.interchangeDensityAdj ?? 0;
  return baseFfsKmh - laneWidthAdj - lateralAdj - lanesAdj - interchangeAdj;
}

export function laneWidthAdjustmentFreeway(widthM) {
  if (widthM >= 3.6) return 0;
  if (widthM >= 3.3) return 3.1;
  if (widthM >= 3.0) return 10.6;
  return 16;
}

export function numberOfLanesAdjustment(lanes) {
  if (lanes >= 5) return 0;
  if (lanes === 4) return 2.4;
  if (lanes === 3) return 4.8;
  return 7.3;
}

export function freewayCapacityPerLane(ffsKmh) {
  // HCM: capacity rises with FFS, capped near 2400 pc/h/ln.
  return clamp(1800 + 5 * (ffsKmh - 90), 1700, 2400);
}

export function freewaySpeedFlow(flowPcHLn, ffsKmh) {
  const capacity = freewayCapacityPerLane(ffsKmh);
  // Breakpoint flow falls as FFS rises (HCM speed-flow curves).
  const bp = clamp(1400 - 5 * (ffsKmh - 90), 800, 1400);
  if (flowPcHLn <= bp) return ffsKmh;
  if (flowPcHLn >= capacity) return capacity / 28; // density at capacity
  const ratio = (flowPcHLn - bp) / (capacity - bp);
  const speedAtCapacity = capacity / 28;
  return ffsKmh - (ffsKmh - speedAtCapacity) * ratio * ratio;
}

export function densityPcKmLn(flowPcHLn, speedKmh) {
  assertPositive("speedKmh", speedKmh);
  return flowPcHLn / speedKmh;
}

export function analyseFreewaySegment(options) {
  const lanes = options.lanes ?? 3;
  const phf = options.phf ?? 0.92;
  const fhv = heavyVehicleFactor(options.pctTrucks ?? 0.05, 0, options.terrain);
  const fp = options.driverPopulationFactor ?? 1;
  const flowRate = options.volumeVehH / (phf * lanes * fhv * fp);
  const ffs = freeFlowSpeed(options.baseFfsKmh ?? 110, {
    laneWidthAdj: laneWidthAdjustmentFreeway(options.laneWidthM ?? 3.6),
    lanesAdj: numberOfLanesAdjustment(lanes),
  });
  const speed = freewaySpeedFlow(flowRate, ffs);
  const density = densityPcKmLn(flowRate, speed);
  const capacity = freewayCapacityPerLane(ffs) * lanes * fhv * phf;
  return {
    flowRatePcHLn: flowRate,
    freeFlowSpeedKmh: ffs,
    speedKmh: speed,
    densityPcKmLn: density,
    los: freewayLos(density),
    capacityVehH: capacity,
    vcRatio: options.volumeVehH / capacity,
  };
}

// Merge / diverge influence-area density (HCM ramp junction, simplified).
export function mergeDensity(options) {
  const vF = options.freewayFlowPcH;
  const vR = options.rampFlowPcH;
  const lanes = options.lanes ?? 3;
  const accelLaneM = options.accelLaneM ?? 250;
  const density =
    3.402 + 0.00456 * vR + 0.0048 * (vF / lanes) - 0.00128 * accelLaneM;
  return Math.max(0, density);
}

export function weavingCapacity(options) {
  const lanes = options.lanes ?? 4;
  const lengthM = options.lengthM ?? 400;
  const weavingRatio = clamp(options.weavingRatio ?? 0.3, 0, 1);
  const base = 2400 * lanes;
  const lengthFactor = clamp(0.75 + lengthM / 2000, 0.75, 1);
  const ratioFactor = 1 - 0.35 * weavingRatio;
  return base * lengthFactor * ratioFactor;
}

// --- Two-lane highway ---

export function twoLaneAnalysis(options) {
  const volume = options.volumeVehH; // two-way
  const phf = options.phf ?? 0.9;
  const fhv = heavyVehicleFactor(options.pctTrucks ?? 0.05, 0, options.terrain);
  const directionalSplit = options.directionalSplit ?? 0.5;
  const demandFlow = volume / (phf * fhv);
  const capacity = 3200 * fhv * phf; // both directions, ideal 1700/dir
  const vc = volume / capacity;
  const pctNoPassing = options.pctNoPassing ?? 50;
  const baseFfs = options.baseFfsKmh ?? 90;
  const ffs = baseFfs - 0.05 * pctNoPassing * 0.1;
  const avgSpeed = ffs * Math.exp(-0.0006 * demandFlow);
  const percentTimeSpentFollowing = clamp(
    100 * (1 - Math.exp(-0.00035 * demandFlow * (1 + pctNoPassing / 100))),
    0,
    100,
  );
  let los = "A";
  if (percentTimeSpentFollowing > 80 || vc > 1) los = "F";
  else if (percentTimeSpentFollowing > 65) los = "E";
  else if (percentTimeSpentFollowing > 50) los = "D";
  else if (percentTimeSpentFollowing > 35) los = "C";
  else if (percentTimeSpentFollowing > 20) los = "B";
  return {
    demandFlowPcH: demandFlow,
    directionalFlow: demandFlow * directionalSplit,
    capacityVehH: capacity,
    vcRatio: vc,
    freeFlowSpeedKmh: ffs,
    avgTravelSpeedKmh: avgSpeed,
    percentTimeSpentFollowing,
    los,
  };
}

// --- Gap acceptance: TWSC and roundabouts ---

// Potential capacity of a minor movement against conflicting flow vc:
// cp = vc * exp(-vc*tc/3600) / (1 - exp(-vc*tf/3600)).
export function gapAcceptanceCapacity(conflictingFlowVehH, criticalGapS, followUpS) {
  assertNonNegative("conflictingFlowVehH", conflictingFlowVehH);
  assertPositive("criticalGapS", criticalGapS);
  assertPositive("followUpS", followUpS);
  if (conflictingFlowVehH === 0) return 3600 / followUpS;
  const vc = conflictingFlowVehH;
  const numerator = vc * Math.exp((-vc * criticalGapS) / 3600);
  const denominator = 1 - Math.exp((-vc * followUpS) / 3600);
  return numerator / denominator;
}

export function criticalGap(movement, heavyShare = 0) {
  const base = {
    "minor-left": 7.1,
    "minor-through": 6.5,
    "minor-right": 6.2,
    "major-left": 4.1,
    "u-turn": 6.5,
  }[movement];
  if (base === undefined) throw new Error(`unknown movement ${movement}`);
  return base + 1.0 * clamp(heavyShare, 0, 1);
}

export function followUpTime(movement, heavyShare = 0) {
  const base = {
    "minor-left": 3.5,
    "minor-through": 4.0,
    "minor-right": 3.3,
    "major-left": 2.2,
    "u-turn": 3.5,
  }[movement];
  if (base === undefined) throw new Error(`unknown movement ${movement}`);
  return base + 0.9 * clamp(heavyShare, 0, 1);
}

// HCM TWSC control delay for a movement with capacity c and flow v.
export function twscDelay(volumeVehH, capacityVehH, analysisPeriodH = 0.25) {
  assertPositive("capacityVehH", capacityVehH);
  const x = volumeVehH / capacityVehH;
  const t = analysisPeriodH;
  const term =
    3600 / capacityVehH +
    900 * t * (x - 1 + Math.sqrt((x - 1) ** 2 + ((3600 / capacityVehH) * x) / (450 * t)));
  return term + 5;
}

export function twscQueue95(volumeVehH, capacityVehH, analysisPeriodH = 0.25) {
  const x = volumeVehH / capacityVehH;
  const t = analysisPeriodH;
  const q =
    900 * t * (x - 1 + Math.sqrt((x - 1) ** 2 + ((3600 / capacityVehH) * x) / (150 * t)));
  return Math.max(0, (capacityVehH / 3600) * q);
}

// Roundabout entry capacity (HCM exponential model, single lane).
export function roundaboutEntryCapacity(circulatingFlowVehH, lanes = 1) {
  assertNonNegative("circulatingFlowVehH", circulatingFlowVehH);
  if (lanes === 1) return 1130 * Math.exp(-0.001 * circulatingFlowVehH);
  if (lanes === 2) return 1130 * Math.exp(-0.0007 * circulatingFlowVehH) * 1.7;
  return 1130 * Math.exp(-0.0005 * circulatingFlowVehH) * 2.3;
}

export function roundaboutDelay(volumeVehH, capacityVehH, analysisPeriodH = 0.25) {
  const x = volumeVehH / capacityVehH;
  const t = analysisPeriodH;
  const delay =
    3600 / capacityVehH +
    900 * t * (x - 1 + Math.sqrt((x - 1) ** 2 + ((3600 / capacityVehH) * x) / (450 * t)));
  return delay + 5 * Math.min(x, 1);
}

// --- Pedestrian / bicycle capacity ---

export function pedestrianSpace(flowPedPerMinPerM) {
  // HCM walkway: speed falls with density; space = 1/density.
  const density = flowPedPerMinPerM / 78; // ped/m^2 at free speed ~78 m/min
  if (density <= 0) return Infinity;
  return 1 / density;
}

export function pedestrianLos(spaceM2PerPed) {
  if (spaceM2PerPed > 5.6) return "A";
  if (spaceM2PerPed > 3.7) return "B";
  if (spaceM2PerPed > 2.2) return "C";
  if (spaceM2PerPed > 1.4) return "D";
  if (spaceM2PerPed > 0.75) return "E";
  return "F";
}

export function walkwayCapacity(widthM, los = "C") {
  const unitFlow = { A: 16, B: 23, C: 33, D: 49, E: 66, F: 82 }[los];
  if (unitFlow === undefined) throw new Error(`unknown LOS ${los}`);
  return unitFlow * widthM; // ped/min
}

export function bicycleLaneCapacity(widthM, conflictPointsPerKm = 0) {
  // Base ~2000 bikes/h for a 2 m lane, degraded by width and conflicts.
  const widthFactor = clamp(widthM / 2, 0.5, 1.4);
  const conflictFactor = Math.exp(-0.02 * conflictPointsPerKm);
  return 2000 * widthFactor * conflictFactor;
}

export function sharedPathLos(eventsPerHour) {
  // HCM shared-use path LOS by events (passes + meetings) per hour.
  if (eventsPerHour <= 40) return "A";
  if (eventsPerHour <= 60) return "B";
  if (eventsPerHour <= 100) return "C";
  if (eventsPerHour <= 150) return "D";
  if (eventsPerHour <= 195) return "E";
  return "F";
}

// --- Urban street segment ---

export function urbanStreetAnalysis(options) {
  const lengthM = options.lengthM ?? 400;
  const runningSpeedKmh = options.runningSpeedKmh ?? 45;
  const throughDelayS = options.throughDelayS ?? 20;
  const runningTimeS = lengthM / (runningSpeedKmh / 3.6);
  const travelTimeS = runningTimeS + throughDelayS;
  const travelSpeedKmh = lengthM / travelTimeS * 3.6;
  const freeFlowKmh = options.freeFlowKmh ?? 55;
  const ratio = travelSpeedKmh / freeFlowKmh;
  let los = "F";
  if (ratio > 0.85) los = "A";
  else if (ratio > 0.67) los = "B";
  else if (ratio > 0.5) los = "C";
  else if (ratio > 0.4) los = "D";
  else if (ratio > 0.3) los = "E";
  return { runningTimeS, travelTimeS, travelSpeedKmh, speedRatio: ratio, los };
}

export function accessPointDensityFactor(accessesPerKm) {
  return clamp(1 - 0.004 * accessesPerKm, 0.7, 1);
}

export function requiredLanes(volumeVehH, capacityPerLaneVehH, targetVc = 0.9) {
  assertPositive("capacityPerLaneVehH", capacityPerLaneVehH);
  if (!(targetVc > 0)) throw new RangeError("targetVc must be > 0");
  return Math.max(1, Math.ceil(volumeVehH / (capacityPerLaneVehH * targetVc)));
}

export function serviceVolume(lanes, capacityPerLane, vcForLos) {
  return lanes * capacityPerLane * vcForLos;
}

export function vcForLos(los) {
  const table = { A: 0.35, B: 0.55, C: 0.75, D: 0.9, E: 1.0, F: 1.0 };
  const value = table[los];
  if (value === undefined) throw new Error(`unknown LOS ${los}`);
  return value;
}
