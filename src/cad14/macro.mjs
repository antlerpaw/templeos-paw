// Macroscopic traffic flow: fundamental diagrams, LWR conservation law,
// Godunov scheme and Daganzo's cell transmission model (CTM).
import { assertNonNegative, assertPositive, clamp } from "./rng.mjs";

// Triangular fundamental diagram is the workhorse of CTM/LWR practice.
export class TriangularFD {
  constructor(options = {}) {
    this.freeFlowKmh = options.freeFlowKmh ?? 100;
    this.capacityVehH = options.capacityVehH ?? 2000; // per lane group
    this.jamDensityVehKm = options.jamDensityVehKm ?? 140;
    this.waveSpeedKmh =
      options.waveSpeedKmh ??
      this.capacityVehH / (this.jamDensityVehKm - this.criticalDensityVehKm);
  }
  get criticalDensityVehKm() {
    return this.capacityVehH / this.freeFlowKmh;
  }
  flowVehH(densityVehKm) {
    const k = clamp(densityVehKm, 0, this.jamDensityVehKm);
    return Math.min(
      this.freeFlowKmh * k,
      this.capacityVehH,
      this.waveSpeedKmh * (this.jamDensityVehKm - k),
    );
  }
  speedKmh(densityVehKm) {
    if (densityVehKm <= 0) return this.freeFlowKmh;
    return this.flowVehH(densityVehKm) / densityVehKm;
  }
  demandVehH(densityVehKm) {
    // Sending function: flow the cell wants to discharge.
    if (densityVehKm <= this.criticalDensityVehKm) {
      return this.freeFlowKmh * densityVehKm;
    }
    return this.capacityVehH;
  }
  supplyVehH(densityVehKm) {
    // Receiving function: flow the cell can accept.
    if (densityVehKm <= this.criticalDensityVehKm) return this.capacityVehH;
    return this.waveSpeedKmh * (this.jamDensityVehKm - densityVehKm);
  }
  densityForFlowVehH(flowVehH, congested = false) {
    const q = clamp(flowVehH, 0, this.capacityVehH);
    if (!congested) return q / this.freeFlowKmh;
    return this.jamDensityVehKm - q / this.waveSpeedKmh;
  }
  isCongested(densityVehKm) {
    return densityVehKm > this.criticalDensityVehKm;
  }
  sample(points = 21) {
    const rows = [];
    for (let i = 0; i < points; i++) {
      const k = (this.jamDensityVehKm * i) / (points - 1);
      rows.push({ densityVehKm: k, flowVehH: this.flowVehH(k), speedKmh: this.speedKmh(k) });
    }
    return rows;
  }
}

// Single-regime speed-density models.
export function greenshieldsSpeedKmh(density, freeFlowKmh, jamDensity) {
  return freeFlowKmh * Math.max(0, 1 - density / jamDensity);
}

export function greenshieldsCapacity(freeFlowKmh, jamDensity) {
  return (freeFlowKmh * jamDensity) / 4;
}

export function greenbergSpeedKmh(density, optimumSpeedKmh, jamDensity) {
  if (density <= 0) return Infinity;
  return optimumSpeedKmh * Math.log(jamDensity / density);
}

export function underwoodSpeedKmh(density, freeFlowKmh, optimumDensity) {
  return freeFlowKmh * Math.exp(-density / optimumDensity);
}

export function underwoodCapacity(freeFlowKmh, optimumDensity) {
  return (freeFlowKmh * optimumDensity) / Math.E;
}

export function vanAerdeSpeedKmh(density, options) {
  // Van Aerde single-regime model calibrated from vf, vc, kc, kj.
  const { freeFlowKmh, capacitySpeedKmh, criticalDensity, jamDensity } = options;
  const m = (2 * capacitySpeedKmh) / freeFlowKmh - 1;
  const c2 = (freeFlowKmh / jamDensity) * (m / (1 - m));
  const c1 = (freeFlowKmh * c2) / (jamDensity * m);
  const c3 =
    1 / criticalDensity - freeFlowKmh / (capacitySpeedKmh * jamDensity) - c1 / capacitySpeedKmh;
  if (density <= 0) return freeFlowKmh;
  const headwayKm = 1 / density;
  // Solve c1/(vf-v) + c3 + c2*v = headway for v by bisection.
  let lo = 0.01;
  let hi = freeFlowKmh - 0.01;
  for (let iter = 0; iter < 60; iter++) {
    const mid = (lo + hi) / 2;
    const h = c1 / (freeFlowKmh - mid) + c3 + c2 * mid;
    if (h > headwayKm) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export function fitGreenshields(observations) {
  // Linear regression speed = vf - (vf/kj) k.
  const n = observations.length;
  if (n < 2) throw new RangeError("need at least two observations");
  let sumK = 0;
  let sumV = 0;
  let sumKK = 0;
  let sumKV = 0;
  for (const obs of observations) {
    sumK += obs.densityVehKm;
    sumV += obs.speedKmh;
    sumKK += obs.densityVehKm ** 2;
    sumKV += obs.densityVehKm * obs.speedKmh;
  }
  const slope = (n * sumKV - sumK * sumV) / (n * sumKK - sumK * sumK);
  const intercept = (sumV - slope * sumK) / n;
  return {
    freeFlowKmh: intercept,
    jamDensityVehKm: slope < 0 ? -intercept / slope : Infinity,
    capacityVehH: greenshieldsCapacity(intercept, -intercept / slope),
  };
}

// Cell Transmission Model on a single corridor of equal cells.
// Cell length = vf * dt so a vehicle crosses at most one cell per step.
export class CellTransmissionModel {
  constructor(options = {}) {
    this.fd = options.fd ?? new TriangularFD(options);
    this.cellLengthKm = options.cellLengthKm ?? 0.25;
    this.cells = options.cells ?? 20;
    this.dtH = this.cellLengthKm / this.fd.freeFlowKmh;
    this.occupancy = new Float64Array(this.cells); // vehicles per cell
    if (options.initialDensityVehKm) {
      const perCell = options.initialDensityVehKm * this.cellLengthKm;
      this.occupancy.fill(perCell);
    }
    this.timeH = 0;
    this.cumulativeInVeh = 0;
    this.cumulativeOutVeh = 0;
    this.bottleneckCapacityVehH = options.bottleneckCapacityVehH ?? Infinity;
    this.bottleneckCell = options.bottleneckCell ?? this.cells - 1;
    this.rampFlows = new Map(); // cell -> veh/h on-ramp demand
    this.offRampRatios = new Map(); // cell -> fraction leaving
    this.history = [];
  }
  get jamOccupancyVeh() {
    return this.fd.jamDensityVehKm * this.cellLengthKm;
  }
  get capacityPerStepVeh() {
    return this.fd.capacityVehH * this.dtH;
  }
  densityVehKm(cell) {
    return this.occupancy[cell] / this.cellLengthKm;
  }
  densities() {
    return [...this.occupancy].map((n) => n / this.cellLengthKm);
  }
  totalVehicles() {
    let total = 0;
    for (const n of this.occupancy) total += n;
    return total;
  }
  addOnRamp(cell, flowVehH) {
    this.rampFlows.set(cell, flowVehH);
  }
  addOffRamp(cell, ratio) {
    this.offRampRatios.set(cell, clamp(ratio, 0, 1));
  }
  sendingVeh(cell) {
    const density = this.densityVehKm(cell);
    return Math.min(this.occupancy[cell], this.fd.demandVehH(density) * this.dtH);
  }
  receivingVeh(cell) {
    const density = this.densityVehKm(cell);
    const supply = this.fd.supplyVehH(density) * this.dtH;
    const space = this.jamOccupancyVeh - this.occupancy[cell];
    return Math.max(0, Math.min(supply, space));
  }
  step(inflowDemandVehH = 0) {
    const flows = new Float64Array(this.cells + 1); // boundary flows
    flows[0] = Math.min(inflowDemandVehH * this.dtH, this.receivingVeh(0));
    for (let cell = 0; cell < this.cells - 1; cell++) {
      let flow = Math.min(this.sendingVeh(cell), this.receivingVeh(cell + 1));
      if (cell === this.bottleneckCell) {
        flow = Math.min(flow, this.bottleneckCapacityVehH * this.dtH);
      }
      flows[cell + 1] = flow;
    }
    let exitFlow = this.sendingVeh(this.cells - 1);
    if (this.bottleneckCell === this.cells - 1) {
      exitFlow = Math.min(exitFlow, this.bottleneckCapacityVehH * this.dtH);
    }
    flows[this.cells] = exitFlow;
    const next = new Float64Array(this.cells);
    for (let cell = 0; cell < this.cells; cell++) {
      let n = this.occupancy[cell] + flows[cell] - flows[cell + 1];
      const rampDemand = (this.rampFlows.get(cell) ?? 0) * this.dtH;
      if (rampDemand > 0) {
        const space = this.jamOccupancyVeh - n;
        n += Math.min(rampDemand, Math.max(0, space));
      }
      const offRatio = this.offRampRatios.get(cell) ?? 0;
      if (offRatio > 0) n -= Math.min(n, flows[cell + 1] * offRatio / Math.max(1e-9, 1 - offRatio));
      next[cell] = clamp(n, 0, this.jamOccupancyVeh);
    }
    this.occupancy = next;
    this.timeH += this.dtH;
    this.cumulativeInVeh += flows[0];
    this.cumulativeOutVeh += flows[this.cells];
    const snapshot = {
      timeH: this.timeH,
      totalVehicles: this.totalVehicles(),
      inflowVehH: flows[0] / this.dtH,
      outflowVehH: flows[this.cells] / this.dtH,
      meanDensityVehKm: this.totalVehicles() / (this.cells * this.cellLengthKm),
      maxDensityVehKm: Math.max(...this.densities()),
    };
    this.history.push(snapshot);
    return { flows: [...flows], ...snapshot };
  }
  run(durationH, inflowFn) {
    const steps = Math.round(durationH / this.dtH);
    const results = [];
    for (let i = 0; i < steps; i++) {
      const demand = typeof inflowFn === "function" ? inflowFn(this.timeH) : inflowFn;
      results.push(this.step(demand));
    }
    return results;
  }
  totalTravelTimeVehH() {
    // Sum of vehicles present * dt over history (accumulation integral).
    let total = 0;
    for (const snap of this.history) total += snap.totalVehicles * this.dtH;
    return total;
  }
  totalDistanceTravelledVehKm() {
    let total = 0;
    for (const snap of this.history) {
      total += snap.totalVehicles * this.fd.speedKmh(snap.meanDensityVehKm) * this.dtH;
    }
    return total;
  }
  massBalanceError(initialVehicles) {
    const expected = initialVehicles + this.cumulativeInVeh - this.cumulativeOutVeh;
    return this.totalVehicles() - expected;
  }
}

// Godunov scheme for LWR on a non-uniform grid with a triangular FD.
// Equivalent to CTM when dx = vf*dt; kept separate for CFL checking.
export function godunovStep(densities, dxKm, dtH, fd, boundary = {}) {
  const n = densities.length;
  const cfl = (fd.freeFlowKmh * dtH) / dxKm;
  if (cfl > 1) throw new RangeError(`CFL violated: ${cfl} > 1`);
  const flux = new Float64Array(n + 1);
  const upstreamDensity = boundary.upstreamDensity ?? densities[0];
  const downstreamDensity = boundary.downstreamDensity ?? densities[n - 1];
  flux[0] = Math.min(fd.demandVehH(upstreamDensity), fd.supplyVehH(densities[0]));
  if (boundary.inflowVehH !== undefined) {
    flux[0] = Math.min(boundary.inflowVehH, fd.supplyVehH(densities[0]));
  }
  for (let i = 0; i < n - 1; i++) {
    flux[i + 1] = Math.min(fd.demandVehH(densities[i]), fd.supplyVehH(densities[i + 1]));
  }
  flux[n] = Math.min(fd.demandVehH(densities[n - 1]), fd.supplyVehH(downstreamDensity));
  const next = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    next[i] = densities[i] - (dtH / dxKm) * (flux[i + 1] - flux[i]);
    next[i] = clamp(next[i], 0, fd.jamDensityVehKm);
  }
  return { densities: next, fluxesVehH: [...flux] };
}

export function simulateLwr(options) {
  const fd = options.fd ?? new TriangularFD(options);
  const dxKm = options.dxKm ?? 0.2;
  const dtH = options.dtH ?? (0.9 * dxKm) / fd.freeFlowKmh;
  let densities = Float64Array.from(options.initialDensities);
  const steps = Math.round((options.durationH ?? 1) / dtH);
  const snapshots = [];
  let cumulativeIn = 0;
  let cumulativeOut = 0;
  for (let step = 0; step < steps; step++) {
    const t = step * dtH;
    const inflow =
      typeof options.inflowVehH === "function" ? options.inflowVehH(t) : options.inflowVehH;
    const result = godunovStep(densities, dxKm, dtH, fd, {
      inflowVehH: inflow,
      downstreamDensity: options.downstreamDensity,
    });
    densities = result.densities;
    cumulativeIn += result.fluxesVehH[0] * dtH;
    cumulativeOut += result.fluxesVehH[result.fluxesVehH.length - 1] * dtH;
    if (step % (options.snapshotEvery ?? 20) === 0) {
      snapshots.push({ timeH: t + dtH, densities: [...densities] });
    }
  }
  const totalVehicles = [...densities].reduce((a, b) => a + b, 0) * dxKm;
  return { densities: [...densities], snapshots, cumulativeIn, cumulativeOut, totalVehicles, dtH };
}

// Macroscopic fundamental diagram (network level): production vs accumulation.
export class MacroscopicFD {
  constructor(options = {}) {
    this.criticalAccumulationVeh = options.criticalAccumulationVeh ?? 3000;
    this.maxProductionVehKmH = options.maxProductionVehKmH ?? 60000;
    this.jamAccumulationVeh = options.jamAccumulationVeh ?? 12000;
    this.tripLengthKm = options.tripLengthKm ?? 6;
  }
  productionVehKmH(accumulationVeh) {
    const n = clamp(accumulationVeh, 0, this.jamAccumulationVeh);
    if (n <= this.criticalAccumulationVeh) {
      const ratio = n / this.criticalAccumulationVeh;
      return this.maxProductionVehKmH * (2 * ratio - ratio * ratio);
    }
    const ratio =
      (n - this.criticalAccumulationVeh) /
      (this.jamAccumulationVeh - this.criticalAccumulationVeh);
    return this.maxProductionVehKmH * (1 - ratio * ratio);
  }
  outflowVehH(accumulationVeh) {
    return this.productionVehKmH(accumulationVeh) / this.tripLengthKm;
  }
  speedKmh(accumulationVeh) {
    if (accumulationVeh <= 0) return 50;
    return this.productionVehKmH(accumulationVeh) / accumulationVeh;
  }
  // Perimeter control: meter inflow to hold accumulation near critical.
  perimeterInflowVehH(accumulationVeh, demandVehH, gain = 0.5) {
    const error = this.criticalAccumulationVeh - accumulationVeh;
    const outflow = this.outflowVehH(accumulationVeh);
    return clamp(outflow + gain * error, 0, demandVehH);
  }
  simulate(options) {
    const dtH = options.dtH ?? 0.01;
    const steps = Math.round((options.durationH ?? 4) / dtH);
    let accumulation = options.initialAccumulationVeh ?? 0;
    const series = [];
    for (let i = 0; i < steps; i++) {
      const t = i * dtH;
      const demand =
        typeof options.demandVehH === "function" ? options.demandVehH(t) : options.demandVehH;
      const inflow = options.perimeterControl
        ? this.perimeterInflowVehH(accumulation, demand)
        : demand;
      const outflow = this.outflowVehH(accumulation);
      accumulation = Math.max(0, accumulation + (inflow - outflow) * dtH);
      series.push({
        timeH: t + dtH,
        accumulationVeh: accumulation,
        inflowVehH: inflow,
        outflowVehH: outflow,
        speedKmh: this.speedKmh(accumulation),
      });
    }
    return series;
  }
}

// Bottleneck capacity drop and queue discharge.
export function capacityDrop(dischargeCapacityVehH, dropFraction = 0.1) {
  assertPositive("dischargeCapacityVehH", dischargeCapacityVehH);
  const dropped = dischargeCapacityVehH * (1 - clamp(dropFraction, 0, 0.5));
  return {
    preBreakdownVehH: dischargeCapacityVehH,
    dischargeVehH: dropped,
    lostVehH: dischargeCapacityVehH - dropped,
  };
}

export function bottleneckDelay(options) {
  // Deterministic bottleneck with time-varying demand (veh/h per step).
  const capacity = options.capacityVehH;
  const dtH = options.dtH ?? 0.25;
  let queue = 0;
  let delayVehH = 0;
  let maxQueue = 0;
  const series = [];
  options.demandVehH.forEach((demand, index) => {
    const served = Math.min(queue / dtH + demand, capacity);
    queue = Math.max(0, queue + (demand - served) * dtH);
    delayVehH += queue * dtH;
    maxQueue = Math.max(maxQueue, queue);
    series.push({ step: index, demandVehH: demand, queueVeh: queue, servedVehH: served });
  });
  return { maxQueueVeh: maxQueue, totalDelayVehH: delayVehH, finalQueueVeh: queue, series };
}

export function shockwaveBetween(fd, densityA, densityB) {
  const qA = fd.flowVehH(densityA);
  const qB = fd.flowVehH(densityB);
  if (Math.abs(densityB - densityA) < 1e-9) return fd.freeFlowKmh;
  return (qB - qA) / (densityB - densityA);
}

export function rarefactionFanSpeeds(fd, densityA, densityB) {
  // Characteristic speeds df/dk at the two states (triangular FD).
  const charSpeed = (k) => (k <= fd.criticalDensityVehKm ? fd.freeFlowKmh : -fd.waveSpeedKmh);
  return { headKmh: charSpeed(densityA), tailKmh: charSpeed(densityB) };
}

export function edieDefinitions(trajectories, region) {
  // Edie's generalised definitions over a time-space region.
  const area = region.lengthKm * region.durationH;
  let totalTimeH = 0;
  let totalDistanceKm = 0;
  for (const traj of trajectories) {
    totalTimeH += traj.timeInRegionH;
    totalDistanceKm += traj.distanceInRegionKm;
  }
  return {
    flowVehH: totalDistanceKm / area,
    densityVehKm: totalTimeH / area,
    speedKmh: totalTimeH > 0 ? totalDistanceKm / totalTimeH : 0,
  };
}

export function occupancyToDensity(occupancyPct, meanVehicleLengthM = 5) {
  assertNonNegative("occupancyPct", occupancyPct);
  return (occupancyPct / 100) * (1000 / meanVehicleLengthM);
}

export function densityToOccupancy(densityVehKm, meanVehicleLengthM = 5) {
  return densityVehKm * (meanVehicleLengthM / 1000) * 100;
}
