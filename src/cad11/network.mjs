import {
  G, HydraulicsError, requireFinite, requireNonNegative, requirePositive,
  solveLinearSystem,
} from "./core.mjs";
import { headLossDerivative, normalizePipe, pipeHeadLoss } from "./pipes.mjs";

export function validateNetwork(network) {
  if (!network || typeof network !== "object") throw new HydraulicsError("network must be an object", "VALIDATION");
  if (!Array.isArray(network.nodes) || network.nodes.length === 0) {
    throw new HydraulicsError("network.nodes must be a non-empty array", "VALIDATION");
  }
  if (!Array.isArray(network.pipes) || network.pipes.length === 0) {
    throw new HydraulicsError("network.pipes must be a non-empty array", "VALIDATION");
  }
  const nodeIds = new Set();
  for (const node of network.nodes) {
    if (node.id === undefined) throw new HydraulicsError("every node needs an id", "VALIDATION");
    if (nodeIds.has(node.id)) throw new HydraulicsError(`duplicate node id: ${node.id}`, "VALIDATION");
    nodeIds.add(node.id);
    requireFinite(node.elevation ?? 0, `node ${node.id} elevation`);
    requireFinite(node.demand ?? 0, `node ${node.id} demand`);
    if (node.fixedHead !== undefined) requireFinite(node.fixedHead, `node ${node.id} fixedHead`);
  }
  const pipeIds = new Set();
  for (const pipe of network.pipes) {
    if (pipe.id === undefined) throw new HydraulicsError("every pipe needs an id", "VALIDATION");
    if (pipeIds.has(pipe.id)) throw new HydraulicsError(`duplicate pipe id: ${pipe.id}`, "VALIDATION");
    pipeIds.add(pipe.id);
    if (!nodeIds.has(pipe.from)) throw new HydraulicsError(`pipe ${pipe.id} from unknown node ${pipe.from}`, "VALIDATION");
    if (!nodeIds.has(pipe.to)) throw new HydraulicsError(`pipe ${pipe.id} to unknown node ${pipe.to}`, "VALIDATION");
    if (pipe.from === pipe.to) throw new HydraulicsError(`pipe ${pipe.id} is a self-loop`, "VALIDATION");
    normalizePipe(pipe);
  }
  const fixed = network.nodes.filter((n) => n.fixedHead !== undefined);
  if (fixed.length === 0) throw new HydraulicsError("network needs at least one fixed-head (reservoir) node", "VALIDATION");
  return { nodeCount: network.nodes.length, pipeCount: network.pipes.length, fixedHeadCount: fixed.length };
}
export function nodeMap(network) {
  return new Map(network.nodes.map((n) => [n.id, n]));
}
export function adjacencyList(network) {
  const adjacency = new Map(network.nodes.map((n) => [n.id, []]));
  for (const pipe of network.pipes) {
    adjacency.get(pipe.from).push({ pipeId: pipe.id, neighbour: pipe.to, direction: 1 });
    adjacency.get(pipe.to).push({ pipeId: pipe.id, neighbour: pipe.from, direction: -1 });
  }
  return adjacency;
}
export function connectedComponents(network) {
  const adjacency = adjacencyList(network);
  const visited = new Set();
  const components = [];
  for (const node of network.nodes) {
    if (visited.has(node.id)) continue;
    const component = [];
    const stack = [node.id];
    visited.add(node.id);
    while (stack.length) {
      const current = stack.pop();
      component.push(current);
      for (const edge of adjacency.get(current)) {
        if (!visited.has(edge.neighbour)) {
          visited.add(edge.neighbour);
          stack.push(edge.neighbour);
        }
      }
    }
    components.push(component);
  }
  return components;
}
export function spanningTree(network) {
  const adjacency = adjacencyList(network);
  const pipeById = new Map(network.pipes.map((p) => [p.id, p]));
  const visited = new Set();
  const treePipeIds = [];
  const parent = new Map();
  for (const startNode of network.nodes) {
    if (visited.has(startNode.id)) continue;
    visited.add(startNode.id);
    parent.set(startNode.id, null);
    const queue = [startNode.id];
    while (queue.length) {
      const current = queue.shift();
      for (const edge of adjacency.get(current)) {
        if (!visited.has(edge.neighbour)) {
          visited.add(edge.neighbour);
          treePipeIds.push(edge.pipeId);
          parent.set(edge.neighbour, { node: current, pipeId: edge.pipeId });
          queue.push(edge.neighbour);
        }
      }
    }
  }
  const treeSet = new Set(treePipeIds);
  const chordPipeIds = network.pipes.filter((p) => !treeSet.has(p.id)).map((p) => p.id);
  return { treePipeIds, chordPipeIds, parent, pipeById };
}
export function fundamentalLoops(network) {
  const { treePipeIds, chordPipeIds } = spanningTree(network);
  const pipeById = new Map(network.pipes.map((p) => [p.id, p]));
  const treeAdjacency = new Map(network.nodes.map((n) => [n.id, []]));
  for (const pipeId of treePipeIds) {
    const pipe = pipeById.get(pipeId);
    treeAdjacency.get(pipe.from).push({ pipeId, neighbour: pipe.to });
    treeAdjacency.get(pipe.to).push({ pipeId, neighbour: pipe.from });
  }
  const treePath = (start, goal) => {
    const previous = new Map([[start, null]]);
    const queue = [start];
    while (queue.length) {
      const current = queue.shift();
      if (current === goal) break;
      for (const edge of treeAdjacency.get(current)) {
        if (!previous.has(edge.neighbour)) {
          previous.set(edge.neighbour, { node: current, pipeId: edge.pipeId });
          queue.push(edge.neighbour);
        }
      }
    }
    if (!previous.has(goal)) return null;
    const segments = [];
    let cursor = goal;
    while (cursor !== start) {
      const step = previous.get(cursor);
      segments.push({ pipeId: step.pipeId, fromNode: step.node, toNode: cursor });
      cursor = step.node;
    }
    return segments.reverse();
  };
  const loops = [];
  for (const chordId of chordPipeIds) {
    const chord = pipeById.get(chordId);
    const backPath = treePath(chord.to, chord.from);
    if (!backPath) continue;
    const loop = [{ pipeId: chordId, sign: 1 }];
    for (const segment of backPath) {
      const pipe = pipeById.get(segment.pipeId);
      loop.push({ pipeId: segment.pipeId, sign: pipe.from === segment.fromNode ? 1 : -1 });
    }
    loops.push(loop);
  }
  return loops;
}
export function initialFlowsFromDemands(network) {
  const { treePipeIds, chordPipeIds, parent } = spanningTree(network);
  const nodes = nodeMap(network);
  const flows = new Map(network.pipes.map((p) => [p.id, 0]));
  const subtreeDemand = new Map(network.nodes.map((n) => [n.id, n.demand ?? 0]));
  const order = [];
  const children = new Map(network.nodes.map((n) => [n.id, []]));
  for (const [nodeId, par] of parent.entries()) {
    if (par) children.get(par.node).push(nodeId);
  }
  const stack = network.nodes.filter((n) => !parent.get(n.id)).map((n) => n.id);
  while (stack.length) {
    const current = stack.pop();
    order.push(current);
    for (const child of children.get(current)) stack.push(child);
  }
  for (const nodeId of order.reverse()) {
    const par = parent.get(nodeId);
    if (!par) continue;
    const pipe = network.pipes.find((p) => p.id === par.pipeId);
    const demand = subtreeDemand.get(nodeId);
    const flow = pipe.from === par.node && pipe.to === nodeId ? demand : -demand;
    flows.set(par.pipeId, flow);
    subtreeDemand.set(par.node, subtreeDemand.get(par.node) + demand);
  }
  void treePipeIds;
  void chordPipeIds;
  void nodes;
  return flows;
}
export function continuityResiduals(network, flows) {
  const residuals = new Map(network.nodes.map((n) => [n.id, -(n.demand ?? 0)]));
  for (const pipe of network.pipes) {
    const q = flows.get(pipe.id) ?? 0;
    residuals.set(pipe.from, residuals.get(pipe.from) - q);
    residuals.set(pipe.to, residuals.get(pipe.to) + q);
  }
  return residuals;
}
export function pipeOptions(options = {}) {
  return { ...options, method: options.frictionMethod ?? "colebrook" };
}
export function pipeHeadLossWithPump(pipe, flow, options = {}) {
  let loss = pipeHeadLoss(pipe, flow, pipeOptions(options)).headLoss;
  if (pipe.pumpCurve) {
    const gain = flow >= 0 ? pipe.pumpCurve.headAt(flow) : pipe.pumpCurve.headAt(0);
    loss -= gain;
  }
  if (pipe.checkValve && flow < 0) loss = 1e6 * Math.abs(flow);
  return loss;
}
export function pipeDerivativeWithPump(pipe, flow, options = {}) {
  const eps = Math.max(1e-7, Math.abs(flow) * 1e-6);
  const plus = pipeHeadLossWithPump(pipe, flow + eps, options);
  const minus = pipeHeadLossWithPump(pipe, flow - eps, options);
  return Math.max(1e-9, (plus - minus) / (2 * eps));
}
export function solveNetworkGradient(network, options = {}) {
  validateNetwork(network);
  const maxIter = options.maxIter ?? 100;
  const tolerance = options.tolerance ?? 1e-10;
  const nodes = network.nodes;
  const pipes = network.pipes;
  const unknownNodes = nodes.filter((n) => n.fixedHead === undefined);
  const unknownIndex = new Map(unknownNodes.map((n, i) => [n.id, i]));
  const heads = new Map(nodes.map((n) => [n.id, n.fixedHead ?? (n.elevation ?? 0) + 30]));
  let flows = options.initialFlows ?? initialFlowsFromDemands(network);
  for (const pipe of pipes) {
    if (!flows.has(pipe.id) || flows.get(pipe.id) === 0) {
      flows.set(pipe.id, flows.get(pipe.id) || 0.01);
    }
  }
  let iterations = 0;
  let maxFlowChange = Infinity;
  let maxHeadChange = Infinity;
  for (let iter = 1; iter <= maxIter; iter++) {
    iterations = iter;
    const nPipes = pipes.length;
    const nUnknown = unknownNodes.length;
    const size = nPipes + nUnknown;
    const matrix = Array.from({ length: size }, () => new Array(size).fill(0));
    const rhs = new Array(size).fill(0);
    pipes.forEach((pipe, i) => {
      const q = flows.get(pipe.id);
      const derivative = pipeDerivativeWithPump(pipe, q, options);
      const loss = pipeHeadLossWithPump(pipe, q, options);
      matrix[i][i] = derivative;
      if (unknownIndex.has(pipe.from)) matrix[i][nPipes + unknownIndex.get(pipe.from)] = -1;
      if (unknownIndex.has(pipe.to)) matrix[i][nPipes + unknownIndex.get(pipe.to)] = 1;
      const headFrom = heads.get(pipe.from);
      const headTo = heads.get(pipe.to);
      rhs[i] = derivative * q - loss
        + (unknownIndex.has(pipe.from) ? 0 : headFrom)
        - (unknownIndex.has(pipe.to) ? 0 : headTo);
    });
    unknownNodes.forEach((node, j) => {
      const row = nPipes + j;
      rhs[row] = node.demand ?? 0;
      pipes.forEach((pipe, i) => {
        if (pipe.to === node.id) matrix[row][i] = 1;
        if (pipe.from === node.id) matrix[row][i] = -1;
      });
    });
    const solution = solveLinearSystem(matrix, rhs);
    maxFlowChange = 0;
    pipes.forEach((pipe, i) => {
      const newFlow = solution[i];
      maxFlowChange = Math.max(maxFlowChange, Math.abs(newFlow - flows.get(pipe.id)));
      flows.set(pipe.id, newFlow);
    });
    maxHeadChange = 0;
    unknownNodes.forEach((node, j) => {
      const newHead = solution[nPipes + j];
      maxHeadChange = Math.max(maxHeadChange, Math.abs(newHead - heads.get(node.id)));
      heads.set(node.id, newHead);
    });
    if (maxFlowChange < tolerance && maxHeadChange < tolerance * 100) break;
  }
  return buildNetworkResult(network, flows, heads, {
    method: "gradient",
    iterations,
    converged: maxFlowChange < tolerance * 10,
    maxFlowChange,
    maxHeadChange,
  }, options);
}
export function solveNetworkHardyCross(network, options = {}) {
  validateNetwork(network);
  const maxIter = options.maxIter ?? 200;
  const tolerance = options.tolerance ?? 1e-10;
  const loops = options.loops ?? fundamentalLoops(network);
  let flows = options.initialFlows ?? initialFlowsFromDemands(network);
  const pipeById = new Map(network.pipes.map((p) => [p.id, p]));
  let iterations = 0;
  let maxCorrection = Infinity;
  for (let iter = 1; iter <= maxIter; iter++) {
    iterations = iter;
    maxCorrection = 0;
    for (const loop of loops) {
      let sumLoss = 0;
      let sumDerivative = 0;
      for (const segment of loop) {
        const pipe = pipeById.get(segment.pipeId);
        const q = flows.get(segment.pipeId);
        sumLoss += segment.sign * pipeHeadLossWithPump(pipe, q, options);
        sumDerivative += Math.abs(pipeDerivativeWithPump(pipe, q, options));
      }
      if (sumDerivative === 0) continue;
      const correction = -sumLoss / sumDerivative;
      maxCorrection = Math.max(maxCorrection, Math.abs(correction));
      for (const segment of loop) {
        flows.set(segment.pipeId, flows.get(segment.pipeId) + segment.sign * correction);
      }
    }
    if (maxCorrection < tolerance) break;
  }
  const heads = computeHeadsFromFlows(network, flows, options);
  return buildNetworkResult(network, flows, heads, {
    method: "hardy-cross",
    iterations,
    converged: maxCorrection < tolerance * 10,
    maxCorrection,
    loopCount: loops.length,
  }, options);
}
export function computeHeadsFromFlows(network, flows, options = {}) {
  const heads = new Map();
  const adjacency = adjacencyList(network);
  const pipeById = new Map(network.pipes.map((p) => [p.id, p]));
  for (const node of network.nodes) {
    if (node.fixedHead !== undefined) heads.set(node.id, node.fixedHead);
  }
  let progress = true;
  let guard = 0;
  while (heads.size < network.nodes.length && progress && guard++ < 1000) {
    progress = false;
    for (const node of network.nodes) {
      if (!heads.has(node.id)) continue;
      for (const edge of adjacency.get(node.id)) {
        if (heads.has(edge.neighbour)) continue;
        const pipe = pipeById.get(edge.pipeId);
        const loss = pipeHeadLossWithPump(pipe, flows.get(edge.pipeId) ?? 0, options);
        const neighbourHead = edge.direction === 1 ? heads.get(node.id) - loss : heads.get(node.id) + loss;
        heads.set(edge.neighbour, neighbourHead);
        progress = true;
      }
    }
  }
  for (const node of network.nodes) {
    if (!heads.has(node.id)) heads.set(node.id, (node.elevation ?? 0) + 30);
  }
  return heads;
}
export function buildNetworkResult(network, flows, heads, diagnostics, options = {}) {
  const density = options.density ?? 998.2;
  const nodeResults = network.nodes.map((node) => {
    const head = heads.get(node.id);
    const elevation = node.elevation ?? 0;
    const pressureHead = head - elevation;
    return {
      id: node.id,
      elevation,
      demand: node.demand ?? 0,
      head,
      pressureHead,
      pressurePa: pressureHead * density * G,
      fixedHead: node.fixedHead ?? null,
      negativePressure: pressureHead < 0,
    };
  });
  const pipeResults = network.pipes.map((pipe) => {
    const flow = flows.get(pipe.id) ?? 0;
    const detail = pipeHeadLoss(pipe, flow, pipeOptions(options));
    return {
      id: pipe.id,
      from: pipe.from,
      to: pipe.to,
      flow,
      velocity: detail.velocity,
      headLoss: pipeHeadLossWithPump(pipe, flow, options),
      frictionLoss: detail.frictionLoss,
      minorLoss: detail.minorLoss,
      reynolds: detail.reynolds,
      regime: detail.regime,
      frictionFactor: detail.frictionFactor,
      hydraulicGradient: detail.hydraulicGradient,
      pumpGain: pipe.pumpCurve && flow >= 0 ? pipe.pumpCurve.headAt(flow) : 0,
    };
  });
  const residuals = continuityResiduals(network, flows);
  const maxContinuityResidual = Math.max(
    ...network.nodes.filter((n) => n.fixedHead === undefined).map((n) => Math.abs(residuals.get(n.id))),
    0,
  );
  const warnings = [];
  for (const node of nodeResults) {
    if (node.negativePressure) warnings.push(`node ${node.id} has negative pressure head ${node.pressureHead.toFixed(2)} m`);
    if (node.fixedHead === null && node.pressureHead < (options.minPressureHead ?? 0)) {
      warnings.push(`node ${node.id} pressure head below minimum`);
    }
  }
  for (const pipe of pipeResults) {
    if (Math.abs(pipe.velocity) > 3) warnings.push(`pipe ${pipe.id} velocity ${pipe.velocity.toFixed(2)} m/s is high`);
    if (Math.abs(pipe.hydraulicGradient) > 0.02) warnings.push(`pipe ${pipe.id} hydraulic gradient is steep`);
  }
  return {
    nodes: nodeResults,
    pipes: pipeResults,
    flows: Object.fromEntries(flows),
    heads: Object.fromEntries(heads),
    diagnostics: { ...diagnostics, maxContinuityResidual },
    warnings,
  };
}
export function solveNetwork(network, options = {}) {
  const method = options.method ?? "gradient";
  if (method === "gradient") return solveNetworkGradient(network, options);
  if (method === "hardy-cross") return solveNetworkHardyCross(network, options);
  throw new HydraulicsError(`unknown network method: ${method}`, "VALIDATION");
}
export function totalDemand(network) {
  return network.nodes.reduce((s, n) => s + Math.max(0, n.demand ?? 0), 0);
}
export function demandPatternMultiplier(hour, pattern = "residential") {
  const patterns = {
    residential: [0.4, 0.3, 0.25, 0.25, 0.35, 0.6, 1.1, 1.6, 1.4, 1.1, 0.9, 0.85, 0.9, 0.85, 0.8, 0.85, 0.95, 1.2, 1.5, 1.6, 1.4, 1.1, 0.8, 0.55],
    commercial: [0.2, 0.15, 0.1, 0.1, 0.15, 0.3, 0.6, 1.0, 1.4, 1.6, 1.7, 1.6, 1.3, 1.5, 1.6, 1.5, 1.3, 1.0, 0.7, 0.5, 0.4, 0.3, 0.25, 0.2],
    industrial: [0.8, 0.8, 0.8, 0.8, 0.9, 1.0, 1.1, 1.2, 1.2, 1.2, 1.2, 1.1, 1.0, 1.2, 1.2, 1.2, 1.1, 1.0, 0.9, 0.9, 0.85, 0.85, 0.8, 0.8],
    flat: new Array(24).fill(1),
  };
  const values = patterns[pattern];
  if (!values) throw new HydraulicsError(`unknown demand pattern: ${pattern}`, "VALIDATION");
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  return values[h];
}
export function extendedPeriodSimulation(network, options = {}) {
  const hours = options.hours ?? 24;
  const pattern = options.pattern ?? "residential";
  const tankNodeId = options.tankNodeId ?? null;
  const tankArea = options.tankArea ?? 100;
  let tankHead = tankNodeId
    ? network.nodes.find((n) => n.id === tankNodeId)?.fixedHead ?? 50
    : null;
  const snapshots = [];
  for (let hour = 0; hour < hours; hour++) {
    const multiplier = demandPatternMultiplier(hour, pattern);
    const scaled = {
      nodes: network.nodes.map((node) => ({
        ...node,
        demand: (node.demand ?? 0) * multiplier,
        fixedHead: node.id === tankNodeId ? tankHead : node.fixedHead,
      })),
      pipes: network.pipes,
    };
    const result = solveNetwork(scaled, options);
    let tankFlow = 0;
    if (tankNodeId) {
      for (const pipe of result.pipes) {
        if (pipe.to === tankNodeId) tankFlow += pipe.flow;
        if (pipe.from === tankNodeId) tankFlow -= pipe.flow;
      }
      tankHead += (tankFlow * 3600) / tankArea;
    }
    snapshots.push({ hour, multiplier, tankHead, tankFlow, result });
  }
  return snapshots;
}
export function fireFlowAnalysis(network, nodeId, options = {}) {
  const requiredPressureHead = options.requiredPressureHead ?? 14;
  const base = solveNetwork(network, options);
  const baseNode = base.nodes.find((n) => n.id === nodeId);
  if (!baseNode) throw new HydraulicsError(`unknown node: ${nodeId}`, "VALIDATION");
  const available = (extraFlow) => {
    const modified = {
      nodes: network.nodes.map((n) => (n.id === nodeId ? { ...n, demand: (n.demand ?? 0) + extraFlow } : n)),
      pipes: network.pipes,
    };
    const result = solveNetwork(modified, options);
    return result.nodes.find((n) => n.id === nodeId).pressureHead;
  };
  let lo = 0;
  let hi = options.maxFireFlow ?? 0.5;
  if (available(hi) >= requiredPressureHead) {
    return { nodeId, fireFlow: hi, residualPressureHead: available(hi), capped: true, basePressureHead: baseNode.pressureHead };
  }
  for (let i = 0; i < 40; i++) {
    const mid = 0.5 * (lo + hi);
    if (available(mid) >= requiredPressureHead) lo = mid;
    else hi = mid;
  }
  return { nodeId, fireFlow: lo, residualPressureHead: available(lo), capped: false, basePressureHead: baseNode.pressureHead };
}
export function pipeCriticality(network, options = {}) {
  const base = solveNetwork(network, options);
  const baseMinPressure = Math.min(...base.nodes.filter((n) => n.fixedHead === null).map((n) => n.pressureHead));
  const results = [];
  for (const pipe of network.pipes) {
    const reduced = { nodes: network.nodes, pipes: network.pipes.filter((p) => p.id !== pipe.id) };
    const components = connectedComponents(reduced);
    const disconnected = components.length > 1;
    let minPressure = null;
    let pressureDrop = null;
    if (!disconnected) {
      try {
        const result = solveNetwork(reduced, options);
        minPressure = Math.min(...result.nodes.filter((n) => n.fixedHead === null).map((n) => n.pressureHead));
        pressureDrop = baseMinPressure - minPressure;
      } catch {
        minPressure = null;
      }
    }
    results.push({ pipeId: pipe.id, disconnected, minPressureWithout: minPressure, pressureDrop });
  }
  return results.sort((a, b) => (b.pressureDrop ?? 1e9) - (a.pressureDrop ?? 1e9));
}
export function leakageEstimate(networkResult, options = {}) {
  const emitterCoefficient = options.emitterCoefficient ?? 0;
  const exponent = options.exponent ?? 0.5;
  requireNonNegative(emitterCoefficient, "emitterCoefficient");
  let total = 0;
  const perNode = networkResult.nodes.map((node) => {
    const leak = emitterCoefficient * Math.max(0, node.pressureHead) ** exponent;
    total += leak;
    return { nodeId: node.id, pressureHead: node.pressureHead, leakage: leak };
  });
  return { totalLeakage: total, perNode };
}
export function waterAgeProxy(network, result) {
  const pipeById = new Map(network.pipes.map((p) => [p.id, p]));
  const travelTimes = result.pipes.map((pipe) => {
    const length = pipeById.get(pipe.id).length ?? 0;
    const velocity = Math.abs(pipe.velocity);
    return { pipeId: pipe.id, travelTimeHours: velocity > 0 ? length / velocity / 3600 : Infinity };
  });
  const finite = travelTimes.filter((t) => Number.isFinite(t.travelTimeHours));
  return {
    pipes: travelTimes,
    maxTravelTimeHours: finite.length ? Math.max(...finite.map((t) => t.travelTimeHours)) : 0,
  };
}
export function headLossSensitivity(network, pipeId, options = {}) {
  const base = solveNetwork(network, options);
  const factor = options.factor ?? 1.1;
  const modified = {
    nodes: network.nodes,
    pipes: network.pipes.map((p) => (p.id === pipeId ? { ...p, roughness: (p.roughness ?? 0.000045) * factor } : p)),
  };
  const changed = solveNetwork(modified, options);
  return {
    pipeId,
    baseMinPressure: Math.min(...base.nodes.map((n) => n.pressureHead)),
    changedMinPressure: Math.min(...changed.nodes.map((n) => n.pressureHead)),
  };
}
export function branchedNetworkDesign({ sourceHead, branches }) {
  requireFinite(sourceHead, "sourceHead");
  if (!Array.isArray(branches) || branches.length === 0) throw new HydraulicsError("branches required", "VALIDATION");
  return branches.map((branch) => {
    const detail = pipeHeadLoss(branch.pipe, branch.flow);
    const endHead = sourceHead - detail.headLoss - (branch.elevationRise ?? 0);
    return {
      name: branch.name ?? null,
      flow: branch.flow,
      headLoss: detail.headLoss,
      velocity: detail.velocity,
      endHead,
      residualPressureHead: endHead - (branch.endElevation ?? 0),
    };
  });
}
export function loopClosureCheck(network, flows, options = {}) {
  const loops = fundamentalLoops(network);
  const pipeById = new Map(network.pipes.map((p) => [p.id, p]));
  return loops.map((loop, index) => {
    let sum = 0;
    for (const segment of loop) {
      sum += segment.sign * pipeHeadLossWithPump(pipeById.get(segment.pipeId), flows[segment.pipeId] ?? flows.get?.(segment.pipeId) ?? 0, options);
    }
    return { loop: index, pipes: loop.map((s) => s.pipeId), closureError: sum };
  });
}
export function networkSummary(network, result) {
  const demands = totalDemand(network);
  const velocities = result.pipes.map((p) => Math.abs(p.velocity));
  const pressures = result.nodes.filter((n) => n.fixedHead === null).map((n) => n.pressureHead);
  return {
    nodeCount: network.nodes.length,
    pipeCount: network.pipes.length,
    totalDemand: demands,
    maxVelocity: Math.max(...velocities, 0),
    meanVelocity: velocities.length ? velocities.reduce((s, v) => s + v, 0) / velocities.length : 0,
    minPressureHead: pressures.length ? Math.min(...pressures) : null,
    maxPressureHead: pressures.length ? Math.max(...pressures) : null,
    warningCount: result.warnings.length,
  };
}
