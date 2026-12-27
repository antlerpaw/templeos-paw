// Microscopic simulation: Intelligent Driver Model (IDM) car-following,
// MOBIL lane changing, multi-lane link simulation with signals, detectors,
// trajectory output and speed/acceleration based emission estimates.
import { Rng, clamp, kmhToMs, msToKmh, summarize } from "./rng.mjs";

export const VEHICLE_TYPES = {
  car: { lengthM: 4.4, widthM: 1.8, maxAccelMs2: 2.2, comfortDecelMs2: 2.0, desiredSpeedFactor: 1.0, massKg: 1400 },
  van: { lengthM: 5.2, widthM: 2.0, maxAccelMs2: 1.7, comfortDecelMs2: 1.8, desiredSpeedFactor: 0.95, massKg: 2200 },
  truck: { lengthM: 9.5, widthM: 2.5, maxAccelMs2: 1.0, comfortDecelMs2: 1.5, desiredSpeedFactor: 0.85, massKg: 12000 },
  bus: { lengthM: 12.0, widthM: 2.55, maxAccelMs2: 1.1, comfortDecelMs2: 1.6, desiredSpeedFactor: 0.85, massKg: 11000 },
  motorcycle: { lengthM: 2.2, widthM: 0.8, maxAccelMs2: 3.2, comfortDecelMs2: 2.6, desiredSpeedFactor: 1.05, massKg: 250 },
  bicycle: { lengthM: 1.8, widthM: 0.6, maxAccelMs2: 0.8, comfortDecelMs2: 1.2, desiredSpeedFactor: 0.35, massKg: 90 },
};

export class IdmParameters {
  constructor(options = {}) {
    this.desiredSpeedMs = options.desiredSpeedMs ?? kmhToMs(50);
    this.timeHeadwayS = options.timeHeadwayS ?? 1.4;
    this.minGapM = options.minGapM ?? 2.0;
    this.maxAccelMs2 = options.maxAccelMs2 ?? 2.0;
    this.comfortDecelMs2 = options.comfortDecelMs2 ?? 1.8;
    this.delta = options.delta ?? 4;
    this.jamGapM = options.jamGapM ?? this.minGapM;
  }
  desiredGapM(speedMs, speedDiffMs) {
    const dynamic =
      (speedMs * speedDiffMs) /
      (2 * Math.sqrt(this.maxAccelMs2 * this.comfortDecelMs2));
    return this.minGapM + Math.max(0, speedMs * this.timeHeadwayS + dynamic);
  }
  // IDM acceleration: free-road term minus interaction term.
  accelerationMs2(speedMs, gapM, leaderSpeedMs) {
    const freeTerm = 1 - Math.pow(speedMs / this.desiredSpeedMs, this.delta);
    if (gapM === Infinity || gapM === null || gapM === undefined) {
      return this.maxAccelMs2 * freeTerm;
    }
    const gap = Math.max(gapM, 0.1);
    const desired = this.desiredGapM(speedMs, speedMs - leaderSpeedMs);
    const interaction = (desired / gap) ** 2;
    return this.maxAccelMs2 * (freeTerm - interaction);
  }
  equilibriumGapM(speedMs) {
    // Gap where acceleration is zero behind an equal-speed leader.
    const freeTerm = 1 - Math.pow(speedMs / this.desiredSpeedMs, this.delta);
    if (freeTerm <= 0) return Infinity;
    const desired = this.minGapM + speedMs * this.timeHeadwayS;
    return desired / Math.sqrt(freeTerm);
  }
  equilibriumDensityVehKm(speedMs, vehicleLengthM = 4.4) {
    const spacing = vehicleLengthM + this.equilibriumGapM(speedMs);
    return 1000 / spacing;
  }
  equilibriumFlowVehH(speedMs, vehicleLengthM = 4.4) {
    return this.equilibriumDensityVehKm(speedMs, vehicleLengthM) * msToKmh(speedMs);
  }
  capacityVehH(vehicleLengthM = 4.4) {
    let best = 0;
    let bestSpeed = 0;
    for (let kmh = 5; kmh <= msToKmh(this.desiredSpeedMs); kmh += 1) {
      const flow = this.equilibriumFlowVehH(kmhToMs(kmh), vehicleLengthM);
      if (flow > best) {
        best = flow;
        bestSpeed = kmh;
      }
    }
    return { capacityVehH: best, speedAtCapacityKmh: bestSpeed };
  }
}

export class Vehicle {
  constructor(id, options = {}) {
    const type = VEHICLE_TYPES[options.type ?? "car"];
    if (!type) throw new Error(`unknown vehicle type ${options.type}`);
    this.id = id;
    this.type = options.type ?? "car";
    this.lengthM = options.lengthM ?? type.lengthM;
    this.lane = options.lane ?? 0;
    this.positionM = options.positionM ?? 0; // front bumper
    this.speedMs = options.speedMs ?? 0;
    this.accelMs2 = 0;
    this.route = options.route ?? [];
    this.enteredAtS = options.enteredAtS ?? 0;
    this.distanceM = 0;
    this.delayS = 0;
    this.stops = 0;
    this.wasStopped = false;
    this.laneChanges = 0;
    this.targetLane = this.lane;
    this.laneChangeProgress = 1;
    const desiredKmh = (options.desiredSpeedKmh ?? 50) * type.desiredSpeedFactor;
    this.idm = new IdmParameters({
      desiredSpeedMs: kmhToMs(desiredKmh),
      maxAccelMs2: type.maxAccelMs2,
      comfortDecelMs2: type.comfortDecelMs2,
      timeHeadwayS: options.timeHeadwayS ?? 1.4,
      minGapM: options.minGapM ?? 2.0,
    });
  }
  get rearM() {
    return this.positionM - this.lengthM;
  }
  get speedKmh() {
    return msToKmh(this.speedMs);
  }
}

// MOBIL lane-change decision.
export function mobilDecision(options) {
  const politeness = options.politeness ?? 0.3;
  const threshold = options.thresholdMs2 ?? 0.2;
  const safeDecel = options.safeDecelMs2 ?? 4;
  const { egoAccelBefore, egoAccelAfter, followerAccelBefore, followerAccelAfter } = options;
  const newFollowerBefore = options.newFollowerAccelBefore ?? 0;
  const newFollowerAfter = options.newFollowerAccelAfter ?? 0;
  if (newFollowerAfter < -safeDecel) {
    return { change: false, reason: "unsafe for new follower", incentive: -Infinity };
  }
  const incentive =
    egoAccelAfter -
    egoAccelBefore +
    politeness *
      (followerAccelAfter - followerAccelBefore + (newFollowerAfter - newFollowerBefore));
  return {
    change: incentive > threshold,
    reason: incentive > threshold ? "incentive exceeds threshold" : "no incentive",
    incentive,
  };
}

// Single directed multi-lane link microsimulation with an optional
// signal at the downstream end and Poisson / platoon demand.
export class MicroSimulation {
  constructor(options = {}) {
    this.lengthM = options.lengthM ?? 600;
    this.lanes = options.lanes ?? 2;
    this.speedLimitKmh = options.speedLimitKmh ?? 50;
    this.dtS = options.dtS ?? 0.1;
    this.rng = new Rng(options.seed ?? 42);
    this.vehicles = [];
    this.nextId = 1;
    this.timeS = 0;
    this.demandVehH = options.demandVehH ?? 1200;
    this.truckShare = options.truckShare ?? 0.08;
    this.signal = options.signal ?? null; // {cycleS, greenS, offsetS}
    this.detectors = (options.detectorPositionsM ?? []).map((positionM) => ({
      positionM,
      count: 0,
      speedSumKmh: 0,
      occupancyTimeS: 0,
    }));
    this.completed = [];
    this.trajectories = new Map();
    this.recordTrajectories = options.recordTrajectories ?? false;
    this.spawnQueueVeh = 0;
    this.totalSpawned = 0;
    this.emissions = { co2Kg: 0, noxG: 0, fuelL: 0 };
    this.laneChangeCooldownS = options.laneChangeCooldownS ?? 3;
  }

  signalIsGreen(t = this.timeS) {
    if (!this.signal) return true;
    const local = ((t - (this.signal.offsetS ?? 0)) % this.signal.cycleS + this.signal.cycleS) % this.signal.cycleS;
    return local < this.signal.greenS;
  }

  vehiclesInLane(lane) {
    return this.vehicles
      .filter((v) => v.lane === lane)
      .sort((a, b) => b.positionM - a.positionM);
  }

  leaderOf(vehicle) {
    let leader = null;
    for (const other of this.vehicles) {
      if (other === vehicle || other.lane !== vehicle.lane) continue;
      if (other.positionM > vehicle.positionM) {
        if (!leader || other.positionM < leader.positionM) leader = other;
      }
    }
    return leader;
  }

  followerOf(vehicle, lane) {
    let follower = null;
    for (const other of this.vehicles) {
      if (other === vehicle || other.lane !== lane) continue;
      if (other.positionM < vehicle.positionM) {
        if (!follower || other.positionM > follower.positionM) follower = other;
      }
    }
    return follower;
  }

  neighbourInLane(vehicle, lane, ahead) {
    let best = null;
    for (const other of this.vehicles) {
      if (other === vehicle || other.lane !== lane) continue;
      const isAhead = other.positionM > vehicle.positionM;
      if (isAhead !== ahead) continue;
      if (!best) best = other;
      else if (ahead && other.positionM < best.positionM) best = other;
      else if (!ahead && other.positionM > best.positionM) best = other;
    }
    return best;
  }

  entryClear(lane, vehicleLengthM) {
    for (const other of this.vehicles) {
      if (other.lane !== lane) continue;
      if (other.rearM < vehicleLengthM + 2) return false;
    }
    return true;
  }

  spawnVehicle() {
    const isTruck = this.rng.bernoulli(this.truckShare);
    const type = isTruck ? "truck" : "car";
    const lengthM = VEHICLE_TYPES[type].lengthM;
    const laneOrder = this.rng.shuffle([...Array(this.lanes).keys()]);
    for (const lane of laneOrder) {
      if (!this.entryClear(lane, lengthM)) continue;
      const desired = this.speedLimitKmh * this.rng.range(0.85, 1.1);
      const vehicle = new Vehicle(this.nextId++, {
        type,
        lane,
        positionM: lengthM,
        speedMs: kmhToMs(Math.min(desired, this.speedLimitKmh)),
        desiredSpeedKmh: desired,
        enteredAtS: this.timeS,
        timeHeadwayS: this.rng.range(1.1, 1.8),
      });
      vehicle.lastLaneChangeS = -Infinity;
      this.vehicles.push(vehicle);
      this.totalSpawned += 1;
      if (this.recordTrajectories) this.trajectories.set(vehicle.id, []);
      return vehicle;
    }
    return null;
  }

  accelerationFor(vehicle, lane, positionM, speedMs) {
    const leader = this.neighbourInLane(
      { ...vehicle, positionM, lane },
      lane,
      true,
    );
    let gap = Infinity;
    let leaderSpeed = speedMs;
    if (leader) {
      gap = leader.rearM - positionM;
      leaderSpeed = leader.speedMs;
    }
    // Virtual stopped leader at a red signal stop line.
    if (!this.signalIsGreen() && positionM < this.lengthM) {
      const signalGap = this.lengthM - positionM;
      if (signalGap < gap) {
        gap = signalGap;
        leaderSpeed = 0;
      }
    }
    return vehicle.idm.accelerationMs2(speedMs, gap, leaderSpeed);
  }

  considerLaneChange(vehicle) {
    if (this.lanes < 2) return;
    if (this.timeS - (vehicle.lastLaneChangeS ?? -Infinity) < this.laneChangeCooldownS) return;
    for (const delta of [-1, 1]) {
      const targetLane = vehicle.lane + delta;
      if (targetLane < 0 || targetLane >= this.lanes) continue;
      const newLeader = this.neighbourInLane(vehicle, targetLane, true);
      const newFollower = this.neighbourInLane(vehicle, targetLane, false);
      if (newLeader && newLeader.rearM - vehicle.positionM < 1) continue;
      if (newFollower && vehicle.rearM - newFollower.positionM < 1) continue;
      const egoBefore = this.accelerationFor(vehicle, vehicle.lane, vehicle.positionM, vehicle.speedMs);
      const egoAfter = vehicle.idm.accelerationMs2(
        vehicle.speedMs,
        newLeader ? newLeader.rearM - vehicle.positionM : Infinity,
        newLeader ? newLeader.speedMs : vehicle.speedMs,
      );
      const oldFollower = this.followerOf(vehicle, vehicle.lane);
      const followerBefore = oldFollower
        ? oldFollower.idm.accelerationMs2(
            oldFollower.speedMs,
            vehicle.rearM - oldFollower.positionM,
            vehicle.speedMs,
          )
        : 0;
      const followerAfter = oldFollower
        ? this.accelerationFor(oldFollower, oldFollower.lane, oldFollower.positionM, oldFollower.speedMs)
        : 0;
      const newFollowerBefore = newFollower
        ? this.accelerationFor(newFollower, targetLane, newFollower.positionM, newFollower.speedMs)
        : 0;
      const newFollowerAfter = newFollower
        ? newFollower.idm.accelerationMs2(
            newFollower.speedMs,
            vehicle.rearM - newFollower.positionM,
            vehicle.speedMs,
          )
        : 0;
      const decision = mobilDecision({
        egoAccelBefore: egoBefore,
        egoAccelAfter: egoAfter,
        followerAccelBefore: followerBefore,
        followerAccelAfter: followerAfter,
        newFollowerAccelBefore: newFollowerBefore,
        newFollowerAccelAfter: newFollowerAfter,
      });
      if (decision.change) {
        vehicle.lane = targetLane;
        vehicle.laneChanges += 1;
        vehicle.lastLaneChangeS = this.timeS;
        return;
      }
    }
  }

  step() {
    const dt = this.dtS;
    // Demand: Poisson arrivals accumulate in a virtual entry queue.
    const expected = (this.demandVehH / 3600) * dt;
    this.spawnQueueVeh += this.rng.poisson(expected * 10) / 10;
    while (this.spawnQueueVeh >= 1) {
      const spawned = this.spawnVehicle();
      if (!spawned) break;
      this.spawnQueueVeh -= 1;
    }
    // Lane changes first (uses current positions), then longitudinal.
    for (const vehicle of this.vehicles) this.considerLaneChange(vehicle);
    const accelerations = new Map();
    for (const vehicle of this.vehicles) {
      const accel = this.accelerationFor(
        vehicle,
        vehicle.lane,
        vehicle.positionM,
        vehicle.speedMs,
      );
      accelerations.set(vehicle.id, clamp(accel, -8, vehicle.idm.maxAccelMs2));
    }
    const freeFlowMs = kmhToMs(this.speedLimitKmh);
    for (const vehicle of this.vehicles) {
      const accel = accelerations.get(vehicle.id);
      vehicle.accelMs2 = accel;
      const previousPosition = vehicle.positionM;
      vehicle.speedMs = Math.max(0, vehicle.speedMs + accel * dt);
      vehicle.positionM += vehicle.speedMs * dt;
      vehicle.distanceM += vehicle.speedMs * dt;
      if (vehicle.speedMs < freeFlowMs) {
        vehicle.delayS += (1 - vehicle.speedMs / freeFlowMs) * dt;
      }
      const stopped = vehicle.speedMs < 0.5;
      if (stopped && !vehicle.wasStopped) vehicle.stops += 1;
      vehicle.wasStopped = stopped;
      this.updateDetectors(vehicle, previousPosition, dt);
      this.updateEmissions(vehicle, dt);
      if (this.recordTrajectories && Math.round(this.timeS / dt) % 5 === 0) {
        this.trajectories.get(vehicle.id)?.push({
          tS: this.timeS,
          positionM: vehicle.positionM,
          lane: vehicle.lane,
          speedKmh: vehicle.speedKmh,
        });
      }
    }
    // Collision guard: enforce minimum gap per lane (numerical safety).
    for (let lane = 0; lane < this.lanes; lane++) {
      const ordered = this.vehiclesInLane(lane);
      for (let i = 1; i < ordered.length; i++) {
        const leader = ordered[i - 1];
        const follower = ordered[i];
        const maxPosition = leader.rearM - 0.5;
        if (follower.positionM > maxPosition) {
          follower.positionM = maxPosition;
          follower.speedMs = Math.min(follower.speedMs, leader.speedMs);
        }
      }
    }
    const exiting = this.vehicles.filter((v) => v.positionM >= this.lengthM + v.lengthM);
    for (const vehicle of exiting) {
      this.completed.push({
        id: vehicle.id,
        type: vehicle.type,
        travelTimeS: this.timeS - vehicle.enteredAtS,
        delayS: vehicle.delayS,
        stops: vehicle.stops,
        laneChanges: vehicle.laneChanges,
        avgSpeedKmh: (this.lengthM / Math.max(1, this.timeS - vehicle.enteredAtS)) * 3.6,
      });
    }
    this.vehicles = this.vehicles.filter((v) => v.positionM < this.lengthM + v.lengthM);
    this.timeS += dt;
    return { timeS: this.timeS, activeVehicles: this.vehicles.length, completed: this.completed.length };
  }

  updateDetectors(vehicle, previousPosition, dt) {
    for (const detector of this.detectors) {
      if (previousPosition < detector.positionM && vehicle.positionM >= detector.positionM) {
        detector.count += 1;
        detector.speedSumKmh += vehicle.speedKmh;
      }
      if (vehicle.rearM <= detector.positionM && vehicle.positionM >= detector.positionM) {
        detector.occupancyTimeS += dt;
      }
    }
  }

  updateEmissions(vehicle, dt) {
    const estimate = instantaneousEmissions(vehicle.speedKmh, vehicle.accelMs2, vehicle.type);
    this.emissions.co2Kg += (estimate.co2GPerS * dt) / 1000;
    this.emissions.noxG += estimate.noxMgPerS * dt / 1000;
    this.emissions.fuelL += estimate.fuelMlPerS * dt / 1000;
  }

  run(durationS) {
    const steps = Math.round(durationS / this.dtS);
    for (let i = 0; i < steps; i++) this.step();
    return this.results();
  }

  queueLengthM() {
    let maxQueue = 0;
    for (let lane = 0; lane < this.lanes; lane++) {
      const queued = this.vehiclesInLane(lane).filter((v) => v.speedMs < 1);
      if (!queued.length) continue;
      const back = Math.min(...queued.map((v) => v.rearM));
      maxQueue = Math.max(maxQueue, this.lengthM - back);
    }
    return maxQueue;
  }

  densityVehKm() {
    return this.vehicles.length / (this.lengthM / 1000) / this.lanes;
  }

  spaceMeanSpeedKmh() {
    if (!this.vehicles.length) return this.speedLimitKmh;
    const harmonic = this.vehicles.reduce(
      (acc, v) => acc + 1 / Math.max(0.5, v.speedKmh),
      0,
    );
    return this.vehicles.length / harmonic;
  }

  results() {
    const travelTimes = this.completed.map((c) => c.travelTimeS);
    const delays = this.completed.map((c) => c.delayS);
    const freeFlowS = this.lengthM / kmhToMs(this.speedLimitKmh);
    return {
      simulatedS: this.timeS,
      spawnedVeh: this.totalSpawned,
      completedVeh: this.completed.length,
      activeVeh: this.vehicles.length,
      throughputVehH: this.timeS > 0 ? (this.completed.length / this.timeS) * 3600 : 0,
      freeFlowTimeS: freeFlowS,
      travelTime: summarize(travelTimes),
      delay: summarize(delays),
      avgStopsPerVeh:
        this.completed.length > 0
          ? this.completed.reduce((a, c) => a + c.stops, 0) / this.completed.length
          : 0,
      totalLaneChanges: this.completed.reduce((a, c) => a + c.laneChanges, 0),
      queueLengthM: this.queueLengthM(),
      densityVehKmLn: this.densityVehKm(),
      spaceMeanSpeedKmh: this.spaceMeanSpeedKmh(),
      detectors: this.detectors.map((d) => ({
        positionM: d.positionM,
        count: d.count,
        flowVehH: this.timeS > 0 ? (d.count / this.timeS) * 3600 : 0,
        meanSpeedKmh: d.count > 0 ? d.speedSumKmh / d.count : 0,
        occupancyPct: this.timeS > 0 ? (d.occupancyTimeS / this.timeS) * 100 : 0,
      })),
      emissions: { ...this.emissions },
    };
  }
}

// Instantaneous emission model (HBEFA-flavoured polynomial in v and a).
export function instantaneousEmissions(speedKmh, accelMs2, type = "car") {
  const v = Math.max(0, speedKmh);
  const a = accelMs2;
  const typeFactor = { car: 1, van: 1.4, truck: 3.2, bus: 3.0, motorcycle: 0.6, bicycle: 0 }[type] ?? 1;
  const idle = 0.55;
  const rolling = 0.045 * v;
  const aero = 0.00035 * v * v;
  const accelTerm = Math.max(0, a) * (1.6 + 0.05 * v);
  const co2GPerS = typeFactor * (idle + rolling + aero + accelTerm);
  const noxMgPerS = typeFactor * (2 + 0.12 * v + Math.max(0, a) * 14);
  const fuelMlPerS = co2GPerS / 2.31; // ~2.31 kg CO2 per litre petrol
  const noiseDb = noiseLevelDb(v, a, type);
  return { co2GPerS, noxMgPerS, fuelMlPerS, noiseDb };
}

export function noiseLevelDb(speedKmh, accelMs2 = 0, type = "car") {
  const base = { car: 30, van: 32, truck: 36, bus: 35, motorcycle: 34, bicycle: 0 }[type] ?? 30;
  if (speedKmh < 1) return base + 8; // idling
  const rollingNoise = 30 * Math.log10(Math.max(10, speedKmh) / 50);
  const accelNoise = Math.max(0, accelMs2) * 2.5;
  return 68 + (base - 30) + rollingNoise + accelNoise;
}

export function aggregateNoiseDb(levelsDb) {
  if (!levelsDb.length) return 0;
  const energy = levelsDb.reduce((acc, l) => acc + Math.pow(10, l / 10), 0);
  return 10 * Math.log10(energy);
}

export function co2PerKm(speedKmh, type = "car") {
  if (speedKmh <= 0) return Infinity;
  const perSecond = instantaneousEmissions(speedKmh, 0, type).co2GPerS;
  return (perSecond * 3600) / speedKmh;
}

// Gipps model, for comparison with IDM in validation tests.
export function gippsSpeedMs(options) {
  const { speedMs, desiredSpeedMs, gapM, leaderSpeedMs, dtS } = options;
  const accel = options.maxAccelMs2 ?? 2;
  const decel = options.decelMs2 ?? 2.5;
  const freeSpeed =
    speedMs + 2.5 * accel * dtS * (1 - speedMs / desiredSpeedMs) *
    Math.sqrt(0.025 + speedMs / desiredSpeedMs);
  const brakingDistance = Math.max(0, gapM - (options.minGapM ?? 2));
  const safeSpeed =
    -decel * dtS +
    Math.sqrt(
      decel * decel * dtS * dtS +
        leaderSpeedMs * leaderSpeedMs +
        2 * decel * brakingDistance,
    );
  return Math.max(0, Math.min(freeSpeed, safeSpeed));
}

// Wiedemann psycho-physical thresholds (simplified regime classifier).
export function wiedemannRegime(gapM, speedDiffMs, speedMs) {
  const ax = 2 + 0.1 * speedMs; // standstill distance scale
  const abx = ax + Math.max(0, speedMs * 0.8);
  const sdx = abx + Math.abs(speedDiffMs) * 6;
  if (gapM < ax) return "emergency-braking";
  if (gapM < abx) return "closing-in";
  if (gapM < sdx && Math.abs(speedDiffMs) < 0.5) return "following";
  if (speedDiffMs > 0.5) return "approaching";
  return "free-driving";
}

export function platoonStability(idm, speedMs, vehicles = 10, perturbationMs = -2) {
  // Simulate a platoon, perturb the leader, measure amplification.
  const dt = 0.1;
  const positions = [];
  const speeds = [];
  const gap = idm.equilibriumGapM(speedMs) + 4.4;
  for (let i = 0; i < vehicles; i++) {
    positions.push(-i * gap);
    speeds.push(speedMs);
  }
  let maxDeviation = new Array(vehicles).fill(0);
  for (let step = 0; step < 600; step++) {
    const t = step * dt;
    const leaderSpeed = t > 2 && t < 5 ? speedMs + perturbationMs : speedMs;
    speeds[0] = leaderSpeed;
    positions[0] += speeds[0] * dt;
    for (let i = 1; i < vehicles; i++) {
      const gapNow = positions[i - 1] - 4.4 - positions[i];
      const accel = idm.accelerationMs2(speeds[i], gapNow, speeds[i - 1]);
      speeds[i] = Math.max(0, speeds[i] + accel * dt);
      positions[i] += speeds[i] * dt;
    }
    for (let i = 0; i < vehicles; i++) {
      maxDeviation[i] = Math.max(maxDeviation[i], Math.abs(speeds[i] - speedMs));
    }
  }
  return {
    maxDeviationMs: maxDeviation,
    amplification: maxDeviation[vehicles - 1] / Math.abs(perturbationMs),
    stringStable: maxDeviation[vehicles - 1] <= Math.abs(perturbationMs),
  };
}
