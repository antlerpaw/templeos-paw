import { isVar } from "./ir.mjs";
import { computeLiveness, loopDepthMap } from "./analysis.mjs";

export const DEFAULT_REGISTERS = Object.freeze([
  "r0", "r1", "r2", "r3", "r4", "r5", "r6", "r7",
  "r8", "r9", "r10", "r11", "r12", "r13", "r14", "r15",
]);
export class InterferenceGraph {
  constructor() {
    this.nodes = new Set();
    this.edges = new Map();
    this.movePairs = [];
    this.spillCost = new Map();
    this.types = new Map();
  }
  addNode(name, type = "i32") {
    if (!this.nodes.has(name)) {
      this.nodes.add(name);
      this.edges.set(name, new Set());
      this.spillCost.set(name, 0);
    }
    if (type) this.types.set(name, type);
    return name;
  }
  addEdge(a, b) {
    if (!a || !b || a === b) return false;
    this.addNode(a);
    this.addNode(b);
    if (this.edges.get(a).has(b)) return false;
    this.edges.get(a).add(b);
    this.edges.get(b).add(a);
    return true;
  }
  hasEdge(a, b) {
    return this.edges.get(a)?.has(b) ?? false;
  }
  degree(name) {
    return this.edges.get(name)?.size ?? 0;
  }
  neighbors(name) {
    return [...(this.edges.get(name) ?? [])];
  }
  removeNode(name) {
    for (const neighbor of this.edges.get(name) ?? []) this.edges.get(neighbor)?.delete(name);
    this.edges.delete(name);
    this.nodes.delete(name);
  }
  clone() {
    const graph = new InterferenceGraph();
    for (const node of this.nodes) graph.addNode(node, this.types.get(node));
    for (const [node, neighbors] of this.edges) {
      for (const neighbor of neighbors) graph.addEdge(node, neighbor);
    }
    graph.movePairs = this.movePairs.map((pair) => [...pair]);
    graph.spillCost = new Map(this.spillCost);
    return graph;
  }
  edgeCount() {
    let total = 0;
    for (const neighbors of this.edges.values()) total += neighbors.size;
    return total / 2;
  }
  toJSON() {
    return {
      nodes: [...this.nodes].sort(),
      edges: [...this.edges].map(([node, neighbors]) => [node, [...neighbors].sort()]),
      moves: this.movePairs,
    };
  }
}
export function buildInterferenceGraph(fn) {
  const graph = new InterferenceGraph();
  const depths = loopDepthMap(fn);
  const { liveOut } = computeLiveness(fn);
  for (const param of fn.params) {
    graph.addNode(param.name, param.type);
    graph.spillCost.set(param.name, 10);
  }
  for (const paramA of fn.params) {
    for (const paramB of fn.params) {
      if (paramA.name !== paramB.name) graph.addEdge(paramA.name, paramB.name);
    }
  }
  for (const block of fn.blocks) {
    const weight = 10 ** Math.min(3, depths.get(block.label) ?? 0);
    let live = new Set(liveOut.get(block.label) ?? []);
    if (block.terminator) {
      for (const name of block.terminator.usedVarNames()) {
        graph.addNode(name);
        graph.spillCost.set(name, (graph.spillCost.get(name) ?? 0) + weight);
        live.add(name);
      }
    }
    const phiDefs = new Set(block.phis().map((p) => p.dest));
    for (let index = block.instructions.length - 1; index >= 0; index--) {
      const instruction = block.instructions[index];
      if (instruction.dest) {
        graph.addNode(instruction.dest, instruction.type);
        graph.spillCost.set(instruction.dest, (graph.spillCost.get(instruction.dest) ?? 0) + weight);
        for (const liveName of live) {
          if (liveName === instruction.dest) continue;
          if (instruction.op === "copy" && isVar(instruction.args[0]) && instruction.args[0].name === liveName) continue;
          graph.addEdge(instruction.dest, liveName);
        }
        live.delete(instruction.dest);
      }
      if (instruction.op === "phi") continue;
      for (const name of instruction.usedVarNames()) {
        graph.addNode(name);
        graph.spillCost.set(name, (graph.spillCost.get(name) ?? 0) + weight);
        live.add(name);
      }
      if (instruction.op === "copy" && instruction.dest && isVar(instruction.args[0])) {
        graph.movePairs.push([instruction.dest, instruction.args[0].name]);
      }
      if (instruction.op === "call") {
        for (const liveName of live) {
          if (instruction.dest && liveName !== instruction.dest) {
            graph.spillCost.set(liveName, (graph.spillCost.get(liveName) ?? 0) + weight);
          }
        }
      }
    }
    for (const phi of block.phis()) {
      graph.addNode(phi.dest, phi.type);
      for (const other of phiDefs) {
        if (other !== phi.dest) graph.addEdge(phi.dest, other);
      }
      for (const liveName of live) {
        if (!phiDefs.has(liveName)) graph.addEdge(phi.dest, liveName);
      }
      for (const entry of phi.incoming ?? []) {
        if (isVar(entry.value)) graph.movePairs.push([phi.dest, entry.value.name]);
      }
    }
  }
  return graph;
}
export function coalesceMoves(graph, registerCount) {
  const alias = new Map();
  const find = (name) => {
    let current = name;
    while (alias.has(current)) current = alias.get(current);
    return current;
  };
  let coalesced = 0;
  for (const [a, b] of graph.movePairs) {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA === rootB) continue;
    if (!graph.nodes.has(rootA) || !graph.nodes.has(rootB)) continue;
    if (graph.hasEdge(rootA, rootB)) continue;
    const combinedNeighbors = new Set([...graph.neighbors(rootA), ...graph.neighbors(rootB)]);
    combinedNeighbors.delete(rootA);
    combinedNeighbors.delete(rootB);
    let significant = 0;
    for (const neighbor of combinedNeighbors) {
      if (graph.degree(neighbor) >= registerCount) significant++;
    }
    if (significant >= registerCount) continue;
    alias.set(rootB, rootA);
    for (const neighbor of graph.neighbors(rootB)) {
      graph.addEdge(rootA, neighbor);
    }
    graph.removeNode(rootB);
    coalesced++;
  }
  const resolve = (name) => find(name);
  return { alias, resolve, coalesced };
}
export function colorGraph(graph, registerCount) {
  const work = graph.clone();
  const stack = [];
  const spilledCandidates = [];
  while (work.nodes.size) {
    let chosen = null;
    for (const node of work.nodes) {
      if (work.degree(node) < registerCount) {
        if (!chosen || work.degree(node) > work.degree(chosen)) chosen = node;
      }
    }
    if (!chosen) {
      let bestScore = Infinity;
      for (const node of work.nodes) {
        const cost = graph.spillCost.get(node) ?? 1;
        const score = cost / Math.max(1, graph.degree(node));
        if (score < bestScore) {
          bestScore = score;
          chosen = node;
        }
      }
      spilledCandidates.push(chosen);
    }
    stack.push(chosen);
    work.removeNode(chosen);
  }
  const colors = new Map();
  const spilled = [];
  while (stack.length) {
    const node = stack.pop();
    const used = new Set();
    for (const neighbor of graph.neighbors(node)) {
      if (colors.has(neighbor)) used.add(colors.get(neighbor));
    }
    let color = -1;
    for (let candidate = 0; candidate < registerCount; candidate++) {
      if (!used.has(candidate)) {
        color = candidate;
        break;
      }
    }
    if (color === -1) spilled.push(node);
    else colors.set(node, color);
  }
  return { colors, spilled, spilledCandidates };
}
export function allocateRegisters(fn, options = {}) {
  const registers = options.registers ?? DEFAULT_REGISTERS.slice(0, options.registerCount ?? 8);
  const registerCount = registers.length;
  if (registerCount < 1) throw new Error("need at least one register");
  const graph = buildInterferenceGraph(fn);
  const originalNodes = [...graph.nodes];
  let aliasResolve = (name) => name;
  let coalesced = 0;
  if (options.coalesce !== false) {
    const result = coalesceMoves(graph, registerCount);
    aliasResolve = result.resolve;
    coalesced = result.coalesced;
  }
  const { colors, spilled } = colorGraph(graph, registerCount);
  const assignment = new Map();
  const spillSlots = new Map();
  let nextSpill = 0;
  for (const name of originalNodes) {
    const root = aliasResolve(name);
    if (colors.has(root)) {
      const color = colors.get(root);
      assignment.set(name, { kind: "register", register: registers[color], color });
    } else {
      if (!spillSlots.has(root)) spillSlots.set(root, nextSpill++);
      assignment.set(name, { kind: "spill", slot: spillSlots.get(root), offset: spillSlots.get(root) * 8 });
    }
  }
  for (const name of spilled) {
    if (!spillSlots.has(name)) spillSlots.set(name, nextSpill++);
  }
  const usedRegisters = new Set([...assignment.values()].filter((a) => a.kind === "register").map((a) => a.register));
  return {
    assignment,
    registers,
    graph,
    coalesced,
    spilled: [...spillSlots.keys()],
    spillSlotCount: spillSlots.size,
    frameSize: spillSlots.size * 8,
    usedRegisters: [...usedRegisters].sort(),
    colorOf(name) {
      return assignment.get(name) ?? null;
    },
    registerOf(name) {
      const entry = assignment.get(name);
      return entry?.kind === "register" ? entry.register : null;
    },
  };
}
export function validateAllocation(fn, allocation) {
  const errors = [];
  const graph = buildInterferenceGraph(fn);
  for (const node of graph.nodes) {
    if (!allocation.assignment.has(node)) errors.push(`%${node} has no allocation`);
  }
  for (const [node, neighbors] of graph.edges) {
    const a = allocation.assignment.get(node);
    if (!a || a.kind !== "register") continue;
    for (const neighbor of neighbors) {
      const b = allocation.assignment.get(neighbor);
      if (b?.kind === "register" && a.register === b.register) {
        errors.push(`%${node} and %${neighbor} interfere but share ${a.register}`);
      }
    }
  }
  return { ok: errors.length === 0, errors };
}
export function linearScanAllocate(fn, options = {}) {
  const registers = options.registers ?? DEFAULT_REGISTERS.slice(0, options.registerCount ?? 8);
  const graph = buildInterferenceGraph(fn);
  const order = [];
  const seen = new Set();
  for (const param of fn.params) {
    order.push(param.name);
    seen.add(param.name);
  }
  for (const { instruction } of fn.allInstructions()) {
    if (instruction.dest && !seen.has(instruction.dest)) {
      order.push(instruction.dest);
      seen.add(instruction.dest);
    }
  }
  const assignment = new Map();
  let nextSpill = 0;
  for (const name of order) {
    const used = new Set();
    for (const neighbor of graph.neighbors(name)) {
      const entry = assignment.get(neighbor);
      if (entry?.kind === "register") used.add(entry.register);
    }
    const free = registers.find((register) => !used.has(register));
    if (free) assignment.set(name, { kind: "register", register: free, color: registers.indexOf(free) });
    else assignment.set(name, { kind: "spill", slot: nextSpill, offset: nextSpill++ * 8 });
  }
  return { assignment, registers, graph, spilled: [...assignment].filter(([, v]) => v.kind === "spill").map(([k]) => k) };
}
export function allocationReport(fn, allocation) {
  const lines = [`register allocation for @${fn.name} (${allocation.registers.join(", ")})`];
  const names = [...allocation.assignment.keys()].sort();
  for (const name of names) {
    const entry = allocation.assignment.get(name);
    lines.push(entry.kind === "register" ? `  %${name} -> ${entry.register}` : `  %${name} -> spill [fp-${entry.offset + 8}]`);
  }
  lines.push(`  coalesced moves: ${allocation.coalesced ?? 0}`);
  lines.push(`  spill slots: ${allocation.spillSlotCount ?? allocation.spilled?.length ?? 0}`);
  lines.push(`  frame size: ${allocation.frameSize ?? 0} bytes`);
  return lines.join("\n");
}
export function pressureEstimate(fn) {
  const { liveIn, liveOut } = computeLiveness(fn);
  let maxLive = 0;
  let totalLive = 0;
  let blocks = 0;
  for (const block of fn.blocks) {
    const live = Math.max(liveIn.get(block.label)?.size ?? 0, liveOut.get(block.label)?.size ?? 0);
    maxLive = Math.max(maxLive, live);
    totalLive += live;
    blocks++;
  }
  return { maxLive, averageLive: blocks ? totalLive / blocks : 0, blocks };
}
