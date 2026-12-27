// Static traffic assignment: volume-delay functions, all-or-nothing,
// incremental loading, MSA and Frank-Wolfe for Wardrop user equilibrium,
// plus system-optimum (marginal cost) assignment and tolls.
import { shortestPaths, reconstructPath } from "./network.mjs";
import { assertNonNegative, assertPositive, clamp } from "./rng.mjs";

// --- Volume-delay functions: t(x) in seconds, x = v/c ---

export function bprTimeS(freeFlowS, volumeVehH, capacityVehH, alpha = 0.15, beta = 4) {
  assertPositive("capacityVehH", capacityVehH);
  const ratio = volumeVehH / capacityVehH;
  return freeFlowS * (1 + alpha * Math.pow(ratio, beta));
}

export function bprDerivative(freeFlowS, volumeVehH, capacityVehH, alpha = 0.15, beta = 4) {
  // dt/dv, seconds per (veh/h).
  const ratio = volumeVehH / capacityVehH;
  return (freeFlowS * alpha * beta * Math.pow(ratio, beta - 1)) / capacityVehH;
}

export function davidsonTimeS(freeFlowS, volumeVehH, capacityVehH, j = 0.5) {
  const ratio = volumeVehH / capacityVehH;
  if (ratio >= 1) return freeFlowS * (1 + j * 50); // capped asymptote
  return freeFlowS * (1 + (j * ratio) / (1 - ratio));
}

export function conicalTimeS(freeFlowS, volumeVehH, capacityVehH, alpha = 2, beta = null) {
  // Spiess conical VDF; beta chosen so t(0) = free-flow time exactly.
  const b = beta ?? (2 * alpha - 1) / (2 * alpha - 2);
  const ratio = volumeVehH / capacityVehH;
  const inner = alpha * alpha * (1 - ratio) ** 2 + b * b;
  return freeFlowS * (2 + Math.sqrt(inner) - alpha * (1 - ratio) - b);
}

export function akcelikTimeS(freeFlowS, volumeVehH, capacityVehH, periodH = 1) {
  // Akcelik / HCM-style: overflow delay grows past capacity.
  const ratio = volumeVehH / capacityVehH;
  const overflow =
    900 * periodH *
    (ratio - 1 + Math.sqrt((ratio - 1) ** 2 + (8 * 0.5 * ratio) / (capacityVehH * periodH)));
  return freeFlowS + Math.max(0, overflow);
}

export function linkTravelTimeS(link, volumeVehH, vdf = "bpr") {
  const freeFlowS = link.lengthM / (link.freeFlowKmh / 3.6);
  if (vdf === "bpr") return bprTimeS(freeFlowS, volumeVehH, link.capacityVehH);
  if (vdf === "davidson") return davidsonTimeS(freeFlowS, volumeVehH, link.capacityVehH);
  if (vdf === "conical") return conicalTimeS(freeFlowS, volumeVehH, link.capacityVehH);
  if (vdf === "akcelik") return akcelikTimeS(freeFlowS, volumeVehH, link.capacityVehH);
  throw new Error(`unknown volume-delay function ${vdf}`);
}

export function marginalCostS(link, volumeVehH, vdf = "bpr") {
  // System optimum: t(v) + v * dt/dv (BPR closed form; numeric otherwise).
  const freeFlowS = link.lengthM / (link.freeFlowKmh / 3.6);
  if (vdf === "bpr") {
    const ratio = volumeVehH / link.capacityVehH;
    return freeFlowS * (1 + 0.15 * 5 * Math.pow(ratio, 4));
  }
  const h = Math.max(1, volumeVehH * 0.001);
  const derivative =
    (linkTravelTimeS(link, volumeVehH + h, vdf) -
      linkTravelTimeS(link, Math.max(0, volumeVehH - h), vdf)) /
    (volumeVehH + h - Math.max(0, volumeVehH - h));
  return linkTravelTimeS(link, volumeVehH, vdf) + volumeVehH * derivative;
}

// Beckmann objective: sum over links of integral_0^v t(x) dx.
export function beckmannObjective(network, volumes, vdf = "bpr") {
  let total = 0;
  for (const link of network.links.values()) {
    const v = volumes.get(link.id) ?? 0;
    const freeFlowS = link.lengthM / (link.freeFlowKmh / 3.6);
    if (vdf === "bpr") {
      const ratio = v / link.capacityVehH;
      total += freeFlowS * v * (1 + (0.15 / 5) * Math.pow(ratio, 4));
    } else {
      // Simpson integration for non-BPR functions.
      const steps = 20;
      let acc = 0;
      for (let i = 0; i <= steps; i++) {
        const x = (v * i) / steps;
        const weight = i === 0 || i === steps ? 1 : i % 2 ? 4 : 2;
        acc += weight * linkTravelTimeS(link, x, vdf);
      }
      total += (acc * v) / (3 * steps);
    }
  }
  return total;
}

// --- Demand ---

export class OdMatrix {
  constructor() {
    this.entries = new Map(); // "origin>destination" -> veh/h
    this.origins = new Set();
    this.destinations = new Set();
  }
  static key(origin, destination) {
    return `${origin}>${destination}`;
  }
  set(origin, destination, vehH) {
    assertNonNegative("demand", vehH);
    this.entries.set(OdMatrix.key(origin, destination), vehH);
    this.origins.add(origin);
    this.destinations.add(destination);
    return this;
  }
  add(origin, destination, vehH) {
    return this.set(origin, destination, this.get(origin, destination) + vehH);
  }
  get(origin, destination) {
    return this.entries.get(OdMatrix.key(origin, destination)) ?? 0;
  }
  totalDemand() {
    let total = 0;
    for (const v of this.entries.values()) total += v;
    return total;
  }
  byOrigin() {
    const grouped = new Map();
    for (const [key, vehH] of this.entries) {
      const [origin, destination] = key.split(">");
      if (!grouped.has(origin)) grouped.set(origin, []);
      grouped.get(origin).push({ destination, vehH });
    }
    return grouped;
  }
  scale(factor) {
    const copy = new OdMatrix();
    for (const [key, vehH] of this.entries) {
      const [origin, destination] = key.split(">");
      copy.set(origin, destination, vehH * factor);
    }
    return copy;
  }
  // Gravity model distribution given productions, attractions, deterrence.
  static gravity(productions, attractions, costMatrix, beta = 0.1) {
    const od = new OdMatrix();
    const origins = Object.keys(productions);
    const destinations = Object.keys(attractions);
    for (const origin of origins) {
      let denominator = 0;
      const weights = new Map();
      for (const destination of destinations) {
        const cost = costMatrix[origin]?.[destination] ?? 30;
        const weight = attractions[destination] * Math.exp(-beta * cost);
        weights.set(destination, weight);
        denominator += weight;
      }
      for (const destination of destinations) {
        const share = denominator > 0 ? weights.get(destination) / denominator : 0;
        od.set(origin, destination, productions[origin] * share);
      }
    }
    return od;
  }
  // Furness / IPF balancing to row and column targets.
  furness(rowTargets, colTargets, iterations = 50) {
    const origins = Object.keys(rowTargets);
    const destinations = Object.keys(colTargets);
    for (let iter = 0; iter < iterations; iter++) {
      for (const origin of origins) {
        let rowSum = 0;
        for (const dest of destinations) rowSum += this.get(origin, dest);
        if (rowSum > 0) {
          const factor = rowTargets[origin] / rowSum;
          for (const dest of destinations) {
            this.set(origin, dest, this.get(origin, dest) * factor);
          }
        }
      }
      for (const dest of destinations) {
        let colSum = 0;
        for (const origin of origins) colSum += this.get(origin, dest);
        if (colSum > 0) {
          const factor = colTargets[dest] / colSum;
          for (const origin of origins) {
            this.set(origin, dest, this.get(origin, dest) * factor);
          }
        }
      }
    }
    return this;
  }
}

// --- Assignment algorithms ---

function emptyVolumes(network) {
  const volumes = new Map();
  for (const id of network.links.keys()) volumes.set(id, 0);
  return volumes;
}

function linkCosts(network, volumes, options) {
  const costs = new Map();
  for (const link of network.links.values()) {
    const volume = volumes.get(link.id) ?? 0;
    let cost = options.systemOptimum
      ? marginalCostS(link, volume, options.vdf)
      : linkTravelTimeS(link, volume, options.vdf);
    if (options.tolls) {
      const toll = options.tolls.get(link.id) ?? link.toll ?? 0;
      cost += toll * (options.valueOfTimeSPerUnit ?? 60);
    }
    costs.set(link.id, cost);
  }
  return costs;
}

export function allOrNothing(network, od, costs) {
  const volumes = emptyVolumes(network);
  const paths = [];
  let unassigned = 0;
  for (const [origin, destinations] of od.byOrigin()) {
    const result = shortestPaths(network, origin, (link) => costs.get(link.id));
    for (const { destination, vehH } of destinations) {
      if (vehH === 0) continue;
      if (origin === destination) continue;
      const path = reconstructPath(result, destination);
      if (!path) {
        unassigned += vehH;
        continue;
      }
      for (const linkId of path.links) {
        volumes.set(linkId, volumes.get(linkId) + vehH);
      }
      paths.push({ origin, destination, vehH, links: path.links, costS: path.cost });
    }
  }
  return { volumes, paths, unassignedVehH: unassigned };
}

export function incrementalAssignment(network, od, options = {}) {
  const fractions = options.fractions ?? [0.4, 0.3, 0.2, 0.1];
  const volumes = emptyVolumes(network);
  let lastPaths = [];
  for (const fraction of fractions) {
    const costs = linkCosts(network, volumes, options);
    const partial = od.scale(fraction);
    const { volumes: added, paths } = allOrNothing(network, partial, costs);
    for (const [id, v] of added) volumes.set(id, volumes.get(id) + v);
    lastPaths = paths;
  }
  return summariseAssignment(network, od, volumes, options, {
    method: "incremental",
    iterations: fractions.length,
    paths: lastPaths,
  });
}

export function msaAssignment(network, od, options = {}) {
  const maxIterations = options.maxIterations ?? 100;
  const tolerance = options.tolerance ?? 1e-4;
  let volumes = emptyVolumes(network);
  const history = [];
  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    const costs = linkCosts(network, volumes, options);
    const { volumes: aon } = allOrNothing(network, od, costs);
    const step = 1 / iteration;
    for (const [id, v] of volumes) {
      volumes.set(id, v + step * (aon.get(id) - v));
    }
    const gap = relativeGap(network, od, volumes, options);
    history.push({ iteration, relativeGap: gap });
    if (gap < tolerance && iteration > 2) break;
  }
  return summariseAssignment(network, od, volumes, options, {
    method: options.systemOptimum ? "msa-system-optimum" : "msa",
    iterations: history.length,
    history,
  });
}

export function frankWolfeAssignment(network, od, options = {}) {
  const maxIterations = options.maxIterations ?? 100;
  const tolerance = options.tolerance ?? 1e-6;
  // Start from all-or-nothing at free flow.
  let volumes = allOrNothing(
    network,
    od,
    linkCosts(network, emptyVolumes(network), options),
  ).volumes;
  const history = [];
  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    const costs = linkCosts(network, volumes, options);
    const { volumes: direction } = allOrNothing(network, od, costs);
    const gap = relativeGap(network, od, volumes, options);
    history.push({ iteration, relativeGap: gap, objective: beckmannObjective(network, volumes, options.vdf) });
    if (gap < tolerance) break;
    const step = lineSearch(network, volumes, direction, options);
    for (const [id, v] of volumes) {
      volumes.set(id, v + step * (direction.get(id) - v));
    }
  }
  return summariseAssignment(network, od, volumes, options, {
    method: options.systemOptimum ? "frank-wolfe-so" : "frank-wolfe",
    iterations: history.length,
    history,
  });
}

// Exact line search on the Beckmann objective along the FW direction
// by bisection on its derivative (monotone for convex VDFs).
export function lineSearch(network, volumes, direction, options = {}) {
  const derivativeAt = (step) => {
    let derivative = 0;
    for (const link of network.links.values()) {
      const v = volumes.get(link.id) ?? 0;
      const d = (direction.get(link.id) ?? 0) - v;
      if (d === 0) continue;
      const at = v + step * d;
      const cost = options.systemOptimum
        ? marginalCostS(link, at, options.vdf)
        : linkTravelTimeS(link, at, options.vdf);
      derivative += d * cost;
    }
    return derivative;
  };
  if (derivativeAt(0) >= 0) return 0;
  if (derivativeAt(1) <= 0) return 1;
  let lo = 0;
  let hi = 1;
  for (let iter = 0; iter < 50; iter++) {
    const mid = (lo + hi) / 2;
    if (derivativeAt(mid) < 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

// Relative gap: (TSTT - shortest-path total) / TSTT. Zero at Wardrop UE.
export function relativeGap(network, od, volumes, options = {}) {
  const costs = linkCosts(network, volumes, options);
  let totalSystemTravelTime = 0;
  for (const link of network.links.values()) {
    totalSystemTravelTime += (volumes.get(link.id) ?? 0) * costs.get(link.id);
  }
  const { volumes: aon } = allOrNothing(network, od, costs);
  let shortestTotal = 0;
  for (const link of network.links.values()) {
    shortestTotal += (aon.get(link.id) ?? 0) * costs.get(link.id);
  }
  if (totalSystemTravelTime <= 0) return 0;
  return Math.max(0, (totalSystemTravelTime - shortestTotal) / totalSystemTravelTime);
}

export function summariseAssignment(network, od, volumes, options = {}, extra = {}) {
  const linkResults = [];
  let totalTravelTimeVehS = 0;
  let totalDistanceVehKm = 0;
  let maxVc = 0;
  for (const link of network.links.values()) {
    const volume = volumes.get(link.id) ?? 0;
    const timeS = linkTravelTimeS(link, volume, options.vdf);
    const vc = volume / link.capacityVehH;
    maxVc = Math.max(maxVc, vc);
    totalTravelTimeVehS += volume * timeS;
    totalDistanceVehKm += (volume * link.lengthM) / 1000;
    linkResults.push({
      link: link.id,
      from: link.from,
      to: link.to,
      volumeVehH: volume,
      capacityVehH: link.capacityVehH,
      vcRatio: vc,
      travelTimeS: timeS,
      freeFlowTimeS: link.lengthM / (link.freeFlowKmh / 3.6),
      speedKmh: timeS > 0 ? (link.lengthM / timeS) * 3.6 : link.freeFlowKmh,
    });
  }
  const demand = od.totalDemand();
  return {
    volumes,
    linkResults,
    totalDemandVehH: demand,
    totalTravelTimeVehH: totalTravelTimeVehS / 3600,
    totalDistanceVehKm,
    avgTripTimeS: demand > 0 ? totalTravelTimeVehS / demand : 0,
    avgSpeedKmh:
      totalTravelTimeVehS > 0 ? totalDistanceVehKm / (totalTravelTimeVehS / 3600) : 0,
    maxVcRatio: maxVc,
    relativeGap: relativeGap(network, od, volumes, options),
    beckmannObjective: beckmannObjective(network, volumes, options.vdf),
    ...extra,
  };
}

// Wardrop check on explicit routes: used routes should share the
// minimum cost for their OD pair.
export function wardropCheck(routes) {
  const byOd = new Map();
  for (const route of routes) {
    const key = `${route.origin}>${route.destination}`;
    if (!byOd.has(key)) byOd.set(key, []);
    byOd.get(key).push(route);
  }
  const report = [];
  let maxExcessS = 0;
  for (const [key, odRoutes] of byOd) {
    const minCost = Math.min(...odRoutes.map((r) => r.costS));
    for (const route of odRoutes) {
      const excess = route.flowVehH > 0 ? route.costS - minCost : 0;
      maxExcessS = Math.max(maxExcessS, excess);
      report.push({ od: key, ...route, excessCostS: excess });
    }
  }
  return { routes: report, maxExcessS, atEquilibrium: maxExcessS < 1e-6 };
}

// Two parallel routes analytic equilibrium (bisection on cost equality).
export function twoRouteEquilibrium(demandVehH, routeA, routeB) {
  const costA = (v) => bprTimeS(routeA.freeFlowS, v, routeA.capacityVehH);
  const costB = (v) => bprTimeS(routeB.freeFlowS, v, routeB.capacityVehH);
  if (costA(demandVehH) <= costB(0)) {
    return { flowA: demandVehH, flowB: 0, costS: costA(demandVehH) };
  }
  if (costB(demandVehH) <= costA(0)) {
    return { flowA: 0, flowB: demandVehH, costS: costB(demandVehH) };
  }
  let lo = 0;
  let hi = demandVehH;
  for (let iter = 0; iter < 80; iter++) {
    const mid = (lo + hi) / 2;
    if (costA(mid) < costB(demandVehH - mid)) lo = mid;
    else hi = mid;
  }
  const flowA = (lo + hi) / 2;
  return { flowA, flowB: demandVehH - flowA, costS: costA(flowA) };
}

// Braess paradox detector: compare UE cost with and without a link.
export function braessCheck(network, od, linkId, options = {}) {
  const withLink = frankWolfeAssignment(network, od, options);
  const saved = network.links.get(linkId);
  network.links.delete(linkId);
  const outList = network.outgoing.get(saved.from);
  const inList = network.incoming.get(saved.to);
  outList.splice(outList.indexOf(linkId), 1);
  inList.splice(inList.indexOf(linkId), 1);
  const withoutLink = frankWolfeAssignment(network, od, options);
  network.links.set(linkId, saved);
  outList.push(linkId);
  inList.push(linkId);
  return {
    withLinkAvgS: withLink.avgTripTimeS,
    withoutLinkAvgS: withoutLink.avgTripTimeS,
    paradox: withLink.avgTripTimeS > withoutLink.avgTripTimeS + 1e-9,
  };
}

// Optimal congestion toll = marginal external cost, in time units.
export function congestionTollS(link, volumeVehH) {
  return marginalCostS(link, volumeVehH) - linkTravelTimeS(link, volumeVehH);
}

export function priceOfAnarchy(userEquilibrium, systemOptimum) {
  if (systemOptimum.totalTravelTimeVehH <= 0) return 1;
  return userEquilibrium.totalTravelTimeVehH / systemOptimum.totalTravelTimeVehH;
}

export function logitRouteChoice(routes, theta = 0.05) {
  // routes: [{costS, ...}] -> choice probabilities (multinomial logit).
  assertPositive("theta", theta);
  const minCost = Math.min(...routes.map((r) => r.costS));
  const weights = routes.map((r) => Math.exp(-theta * (r.costS - minCost)));
  const total = weights.reduce((a, b) => a + b, 0);
  return routes.map((route, i) => ({ ...route, probability: weights[i] / total }));
}

export function stochasticAssignment(network, od, options = {}) {
  // Dial-style approximation: MSA with logit-flavoured cost perturbation
  // is replaced by repeated AoN on perturbed costs, averaged.
  const iterations = options.iterations ?? 30;
  const rng = options.rng;
  if (!rng) throw new Error("stochasticAssignment needs a seeded rng");
  const volumes = emptyVolumes(network);
  const theta = options.theta ?? 0.02;
  for (let iteration = 0; iteration < iterations; iteration++) {
    const baseCosts = linkCosts(network, volumes, options);
    const perturbed = new Map();
    for (const [id, cost] of baseCosts) {
      perturbed.set(id, cost + rng.normal(0, 1 / Math.max(theta, 1e-9) * 0.1));
    }
    const { volumes: aon } = allOrNothing(network, od, perturbed);
    for (const [id, v] of volumes) {
      volumes.set(id, v + (aon.get(id) - v) / (iteration + 1));
    }
  }
  return summariseAssignment(network, od, volumes, options, {
    method: "stochastic-msa",
    iterations,
  });
}

export function skimMatrix(network, volumes, options = {}) {
  const costs = linkCosts(network, volumes, options);
  const skim = {};
  for (const origin of network.nodes.keys()) {
    const result = shortestPaths(network, origin, (link) => costs.get(link.id));
    skim[origin] = {};
    for (const destination of network.nodes.keys()) {
      skim[origin][destination] = result.dist.get(destination) ?? Infinity;
    }
  }
  return skim;
}

export function selectLinkAnalysis(network, od, volumes, linkId, options = {}) {
  // Share of each OD pair's flow using a link, via AoN at current costs.
  const costs = linkCosts(network, volumes, options);
  const { paths } = allOrNothing(network, od, costs);
  const users = paths.filter((p) => p.links.includes(linkId));
  return {
    link: linkId,
    totalVehH: users.reduce((acc, p) => acc + p.vehH, 0),
    odPairs: users.map((p) => ({
      origin: p.origin,
      destination: p.destination,
      vehH: p.vehH,
    })),
  };
}

export function clampVolumeToCapacity(volumes, network, maxVc = 1.2) {
  const out = new Map();
  for (const [id, v] of volumes) {
    const link = network.links.get(id);
    out.set(id, link ? clamp(v, 0, link.capacityVehH * maxVc) : v);
  }
  return out;
}
