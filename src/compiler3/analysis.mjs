import { isVar, Terminator } from "./ir.mjs";

export function successorsOf(fn, label) {
  const block = fn.blockByLabel(label);
  return block ? block.successors().filter((target) => fn.blockByLabel(target)) : [];
}
export function predecessorMap(fn) {
  const preds = new Map(fn.blocks.map((b) => [b.label, []]));
  for (const block of fn.blocks) {
    for (const succ of block.successors()) {
      if (preds.has(succ) && !preds.get(succ).includes(block.label)) preds.get(succ).push(block.label);
    }
  }
  return preds;
}
export function successorMap(fn) {
  return new Map(fn.blocks.map((b) => [b.label, successorsOf(fn, b.label)]));
}
export function reachableBlocks(fn) {
  const seen = new Set();
  if (!fn.entry) return seen;
  const stack = [fn.entry.label];
  while (stack.length) {
    const label = stack.pop();
    if (seen.has(label)) continue;
    seen.add(label);
    for (const succ of successorsOf(fn, label)) stack.push(succ);
  }
  return seen;
}
export function reversePostOrder(fn) {
  const visited = new Set();
  const post = [];
  if (!fn.entry) return [];
  const visit = (label) => {
    if (visited.has(label)) return;
    visited.add(label);
    for (const succ of successorsOf(fn, label)) visit(succ);
    post.push(label);
  };
  visit(fn.entry.label);
  return post.reverse();
}
export function postOrder(fn) {
  return reversePostOrder(fn).reverse();
}
export function computeDominators(fn) {
  const rpo = reversePostOrder(fn);
  const orderIndex = new Map(rpo.map((label, index) => [label, index]));
  const preds = predecessorMap(fn);
  const idom = new Map();
  if (!fn.entry) return { idom, rpo, orderIndex };
  idom.set(fn.entry.label, fn.entry.label);
  const intersect = (a, b) => {
    let finger1 = a;
    let finger2 = b;
    while (finger1 !== finger2) {
      while (orderIndex.get(finger1) > orderIndex.get(finger2)) finger1 = idom.get(finger1);
      while (orderIndex.get(finger2) > orderIndex.get(finger1)) finger2 = idom.get(finger2);
    }
    return finger1;
  };
  let changed = true;
  while (changed) {
    changed = false;
    for (const label of rpo) {
      if (label === fn.entry.label) continue;
      const processedPreds = (preds.get(label) ?? []).filter((p) => idom.has(p));
      if (!processedPreds.length) continue;
      let next = processedPreds[0];
      for (const pred of processedPreds.slice(1)) next = intersect(pred, next);
      if (idom.get(label) !== next) {
        idom.set(label, next);
        changed = true;
      }
    }
  }
  return { idom, rpo, orderIndex };
}
export function dominatorTree(fn) {
  const { idom } = computeDominators(fn);
  const children = new Map(fn.blocks.map((b) => [b.label, []]));
  for (const [label, parent] of idom) {
    if (label !== parent && children.has(parent)) children.get(parent).push(label);
  }
  for (const list of children.values()) list.sort();
  return { idom, children };
}
export function dominates(idom, a, b) {
  if (!idom.has(b)) return false;
  let current = b;
  while (true) {
    if (current === a) return true;
    const parent = idom.get(current);
    if (parent === current || parent === undefined) return false;
    current = parent;
  }
}
export function strictlyDominates(idom, a, b) {
  return a !== b && dominates(idom, a, b);
}
export function dominatorChain(idom, label) {
  const chain = [];
  let current = label;
  while (current !== undefined) {
    chain.push(current);
    const parent = idom.get(current);
    if (parent === current) break;
    current = parent;
  }
  return chain;
}
export function dominanceFrontiers(fn) {
  const { idom } = computeDominators(fn);
  const preds = predecessorMap(fn);
  const frontiers = new Map(fn.blocks.map((b) => [b.label, new Set()]));
  for (const block of fn.blocks) {
    const blockPreds = preds.get(block.label) ?? [];
    if (blockPreds.length < 2) continue;
    for (const pred of blockPreds) {
      let runner = pred;
      while (runner !== undefined && runner !== idom.get(block.label)) {
        frontiers.get(runner)?.add(block.label);
        const parent = idom.get(runner);
        if (parent === runner) break;
        runner = parent;
      }
    }
  }
  return frontiers;
}
export function iteratedDominanceFrontier(fn, definingBlocks) {
  const frontiers = dominanceFrontiers(fn);
  const result = new Set();
  const worklist = [...definingBlocks];
  const queued = new Set(worklist);
  while (worklist.length) {
    const block = worklist.pop();
    for (const frontier of frontiers.get(block) ?? []) {
      if (!result.has(frontier)) {
        result.add(frontier);
        if (!queued.has(frontier)) {
          worklist.push(frontier);
          queued.add(frontier);
        }
      }
    }
  }
  return result;
}
export function findBackEdges(fn) {
  const { idom } = computeDominators(fn);
  const edges = [];
  for (const block of fn.blocks) {
    for (const succ of block.successors()) {
      if (dominates(idom, succ, block.label)) edges.push({ from: block.label, to: succ });
    }
  }
  return edges;
}
export function naturalLoop(fn, backEdge) {
  const preds = predecessorMap(fn);
  const loopBlocks = new Set([backEdge.to]);
  const stack = [backEdge.from];
  while (stack.length) {
    const label = stack.pop();
    if (loopBlocks.has(label)) continue;
    loopBlocks.add(label);
    for (const pred of preds.get(label) ?? []) stack.push(pred);
  }
  return loopBlocks;
}
export function findLoops(fn) {
  const preds = predecessorMap(fn);
  const loopsByHeader = new Map();
  for (const edge of findBackEdges(fn)) {
    const blocks = naturalLoop(fn, edge);
    const existing = loopsByHeader.get(edge.to);
    if (existing) {
      for (const label of blocks) existing.blocks.add(label);
      existing.latches.add(edge.from);
    } else {
      loopsByHeader.set(edge.to, {
        header: edge.to,
        blocks,
        latches: new Set([edge.from]),
        exits: new Set(),
        exitEdges: [],
        preheader: null,
        parent: null,
        depth: 1,
      });
    }
  }
  const loops = [...loopsByHeader.values()];
  for (const loop of loops) {
    for (const label of loop.blocks) {
      for (const succ of successorsOf(fn, label)) {
        if (!loop.blocks.has(succ)) {
          loop.exits.add(succ);
          loop.exitEdges.push({ from: label, to: succ });
        }
      }
    }
    const outsidePreds = (preds.get(loop.header) ?? []).filter((p) => !loop.blocks.has(p));
    loop.preheader = outsidePreds.length === 1 ? outsidePreds[0] : null;
    loop.outsidePreds = outsidePreds;
  }
  loops.sort((a, b) => a.blocks.size - b.blocks.size);
  for (const loop of loops) {
    let best = null;
    for (const candidate of loops) {
      if (candidate === loop) continue;
      if (candidate.blocks.size > loop.blocks.size && [...loop.blocks].every((b) => candidate.blocks.has(b))) {
        if (!best || candidate.blocks.size < best.blocks.size) best = candidate;
      }
    }
    loop.parent = best;
    loop.depth = best ? best.depth + 1 : 1;
  }
  return loops.sort((a, b) => b.depth - a.depth || a.blocks.size - b.blocks.size);
}
export function loopDepthMap(fn) {
  const depths = new Map(fn.blocks.map((b) => [b.label, 0]));
  for (const loop of findLoops(fn)) {
    for (const label of loop.blocks) depths.set(label, (depths.get(label) ?? 0) + 1);
  }
  return depths;
}
export function blockUseDef(block) {
  const use = new Set();
  const def = new Set();
  for (const instruction of block.instructions) {
    if (instruction.op === "phi") {
      if (instruction.dest) def.add(instruction.dest);
      continue;
    }
    for (const name of instruction.usedVarNames()) {
      if (!def.has(name)) use.add(name);
    }
    if (instruction.dest) def.add(instruction.dest);
  }
  if (block.terminator) {
    for (const name of block.terminator.usedVarNames()) {
      if (!def.has(name)) use.add(name);
    }
  }
  return { use, def };
}
export function phiUsesByPredecessor(fn) {
  const result = new Map(fn.blocks.map((b) => [b.label, new Set()]));
  for (const block of fn.blocks) {
    for (const phi of block.phis()) {
      for (const entry of phi.incoming ?? []) {
        if (isVar(entry.value) && result.has(entry.block)) result.get(entry.block).add(entry.value.name);
      }
    }
  }
  return result;
}
export function computeLiveness(fn) {
  const preds = predecessorMap(fn);
  const phiUses = phiUsesByPredecessor(fn);
  const useDef = new Map(fn.blocks.map((b) => [b.label, blockUseDef(b)]));
  const liveIn = new Map(fn.blocks.map((b) => [b.label, new Set()]));
  const liveOut = new Map(fn.blocks.map((b) => [b.label, new Set()]));
  const worklist = [...fn.blocks.map((b) => b.label)].reverse();
  const inQueue = new Set(worklist);
  while (worklist.length) {
    const label = worklist.pop();
    inQueue.delete(label);
    const block = fn.blockByLabel(label);
    const newOut = new Set(phiUses.get(label) ?? []);
    for (const succ of block.successors()) {
      const succBlock = fn.blockByLabel(succ);
      if (!succBlock) continue;
      const succPhiDefs = new Set(succBlock.phis().map((p) => p.dest));
      for (const name of liveIn.get(succ) ?? []) {
        if (!succPhiDefs.has(name)) newOut.add(name);
      }
    }
    const { use, def } = useDef.get(label);
    const newIn = new Set(use);
    for (const name of newOut) {
      if (!def.has(name)) newIn.add(name);
    }
    for (const param of fn.params) {
      if (label === fn.entry?.label && newOut.has(param.name) && !def.has(param.name)) newIn.add(param.name);
    }
    const changed = !setsEqual(newIn, liveIn.get(label)) || !setsEqual(newOut, liveOut.get(label));
    liveIn.set(label, newIn);
    liveOut.set(label, newOut);
    if (changed) {
      for (const pred of preds.get(label) ?? []) {
        if (!inQueue.has(pred)) {
          worklist.push(pred);
          inQueue.add(pred);
        }
      }
    }
  }
  return { liveIn, liveOut, useDef };
}
export function setsEqual(a, b) {
  if (!a || !b || a.size !== b.size) return false;
  for (const value of a) if (!b.has(value)) return false;
  return true;
}
export function instructionLiveRanges(fn) {
  const { liveOut } = computeLiveness(fn);
  const ranges = new Map();
  let position = 0;
  const ensure = (name) => {
    if (!ranges.has(name)) ranges.set(name, { name, start: position, end: position, uses: [], def: null });
    return ranges.get(name);
  };
  for (const param of fn.params) {
    const range = ensure(param.name);
    range.def = { block: fn.entry?.label ?? "entry", position: 0, param: true };
    range.start = 0;
  }
  for (const block of fn.blocks) {
    for (const instruction of block.instructions) {
      position += 2;
      for (const name of instruction.usedVarNames()) {
        const range = ensure(name);
        range.uses.push({ block: block.label, position });
        range.end = Math.max(range.end, position);
      }
      if (instruction.dest) {
        const range = ensure(instruction.dest);
        range.def = { block: block.label, position };
        range.start = Math.min(range.start === 0 && !fn.params.some((p) => p.name === instruction.dest) ? position : range.start, position);
        range.end = Math.max(range.end, position);
      }
    }
    position += 2;
    if (block.terminator) {
      for (const name of block.terminator.usedVarNames()) {
        const range = ensure(name);
        range.uses.push({ block: block.label, position });
        range.end = Math.max(range.end, position);
      }
    }
    for (const name of liveOut.get(block.label) ?? []) {
      const range = ensure(name);
      range.end = Math.max(range.end, position);
    }
  }
  return ranges;
}
export function callGraph(module) {
  const graph = new Map(module.functions.map((f) => [f.name, new Set()]));
  const callers = new Map(module.functions.map((f) => [f.name, new Set()]));
  for (const fn of module.functions) {
    for (const { instruction } of fn.allInstructions()) {
      if (instruction.op === "call" && instruction.callee) {
        graph.get(fn.name)?.add(instruction.callee);
        if (!callers.has(instruction.callee)) callers.set(instruction.callee, new Set());
        callers.get(instruction.callee).add(fn.name);
      }
    }
  }
  return { graph, callers };
}
export function isRecursive(module, name) {
  const { graph } = callGraph(module);
  const seen = new Set();
  const stack = [...(graph.get(name) ?? [])];
  while (stack.length) {
    const current = stack.pop();
    if (current === name) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const next of graph.get(current) ?? []) stack.push(next);
  }
  return false;
}
export function stronglyConnectedComponents(module) {
  const { graph } = callGraph(module);
  let index = 0;
  const indices = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const components = [];
  const visit = (node) => {
    indices.set(node, index);
    low.set(node, index);
    index++;
    stack.push(node);
    onStack.add(node);
    for (const next of graph.get(node) ?? []) {
      if (!graph.has(next)) continue;
      if (!indices.has(next)) {
        visit(next);
        low.set(node, Math.min(low.get(node), low.get(next)));
      } else if (onStack.has(next)) {
        low.set(node, Math.min(low.get(node), indices.get(next)));
      }
    }
    if (low.get(node) === indices.get(node)) {
      const component = [];
      while (true) {
        const member = stack.pop();
        onStack.delete(member);
        component.push(member);
        if (member === node) break;
      }
      components.push(component);
    }
  };
  for (const name of graph.keys()) if (!indices.has(name)) visit(name);
  return components;
}
export function defUseChains(fn) {
  const defs = fn.definitions();
  const uses = new Map();
  const addUse = (name, site) => {
    if (!uses.has(name)) uses.set(name, []);
    uses.get(name).push(site);
  };
  for (const block of fn.blocks) {
    for (const instruction of block.instructions) {
      for (const name of instruction.usedVarNames()) addUse(name, { block, instruction });
    }
    if (block.terminator) {
      for (const name of block.terminator.usedVarNames()) addUse(name, { block, terminator: block.terminator });
    }
  }
  return { defs, uses };
}
export function criticalEdges(fn) {
  const preds = predecessorMap(fn);
  const edges = [];
  for (const block of fn.blocks) {
    const succs = block.successors();
    if (succs.length < 2) continue;
    for (const succ of succs) {
      if ((preds.get(succ) ?? []).length > 1) edges.push({ from: block.label, to: succ });
    }
  }
  return edges;
}
export function splitEdge(fn, fromLabel, toLabel, newLabel) {
  const from = fn.blockByLabel(fromLabel);
  const to = fn.blockByLabel(toLabel);
  if (!from || !to || !from.terminator) throw new Error(`cannot split ${fromLabel} -> ${toLabel}`);
  const label = newLabel ?? fn.freshLabel(`${fromLabel}.to.${toLabel}`);
  const middle = fn.addBlock(label);
  const terminator = from.terminator;
  if (terminator.op === "br" && terminator.target === toLabel) terminator.target = label;
  else if (terminator.op === "condbr") {
    if (terminator.trueTarget === toLabel) terminator.trueTarget = label;
    if (terminator.falseTarget === toLabel) terminator.falseTarget = label;
  } else if (terminator.op === "switch") {
    for (const c of terminator.cases) if (c.target === toLabel) c.target = label;
    if (terminator.defaultTarget === toLabel) terminator.defaultTarget = label;
  } else {
    fn.removeBlock(label);
    throw new Error(`edge ${fromLabel} -> ${toLabel} not found`);
  }
  middle.setTerminator(Terminator.br(toLabel));
  for (const phi of to.phis()) {
    for (const entry of phi.incoming ?? []) {
      if (entry.block === fromLabel) entry.block = label;
    }
  }
  return middle;
}
