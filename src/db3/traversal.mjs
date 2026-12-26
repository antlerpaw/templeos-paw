import { NotFoundError, ValidationError } from "./errors.mjs";
import { MinHeap } from "./util.mjs";
function edgeWeight(edge, weightProp) {
  if (typeof weightProp === "function") {
    const value = weightProp(edge);
    return typeof value === "number" && Number.isFinite(value) ? value : 1;
  }
  if (!weightProp) {
    return 1;
  }
  const value = edge.props ? edge.props[weightProp] : undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return 1;
  }
  return value;
}
function expand(store, nodeId, options = {}) {
  const direction = options.direction || "out";
  const types = options.types || null;
  const out = [];
  const pushOut = () => {
    for (const edgeId of store.outAdj.get(nodeId) || []) {
      const edge = store.edges.get(edgeId);
      if (types && !types.includes(edge.type)) {
        continue;
      }
      if (options.edgeFilter && !options.edgeFilter(edge)) {
        continue;
      }
      out.push({ edge, next: edge.to });
    }
  };
  const pushIn = () => {
    for (const edgeId of store.inAdj.get(nodeId) || []) {
      const edge = store.edges.get(edgeId);
      if (types && !types.includes(edge.type)) {
        continue;
      }
      if (options.edgeFilter && !options.edgeFilter(edge)) {
        continue;
      }
      out.push({ edge, next: edge.from });
    }
  };
  if (direction === "out" || direction === "both") {
    pushOut();
  }
  if (direction === "in" || direction === "both") {
    pushIn();
  }
  return out;
}
function requireStart(store, id) {
  const nodeId = String(id);
  if (!store.hasNode(nodeId)) {
    throw new NotFoundError("node", id);
  }
  return nodeId;
}
export function bfs(store, startId, options = {}) {
  const start = requireStart(store, startId);
  const maxDepth = options.maxDepth ?? Infinity;
  const visited = new Map();
  const order = [];
  const queue = [{ id: start, depth: 0, parent: null, via: null }];
  visited.set(start, { depth: 0, parent: null, via: null });
  let head = 0;
  while (head < queue.length) {
    const current = queue[head++];
    order.push({ id: current.id, depth: current.depth, parent: current.parent, via: current.via });
    if (options.onVisit) {
      const stop = options.onVisit(current.id, current.depth);
      if (stop === false) {
        break;
      }
    }
    if (current.depth >= maxDepth) {
      continue;
    }
    for (const { edge, next } of expand(store, current.id, options)) {
      if (!visited.has(next)) {
        visited.set(next, { depth: current.depth + 1, parent: current.id, via: edge.id });
        queue.push({ id: next, depth: current.depth + 1, parent: current.id, via: edge.id });
      }
    }
    if (options.limit && order.length >= options.limit) {
      break;
    }
  }
  return { order, visited, start };
}
export function dfs(store, startId, options = {}) {
  const start = requireStart(store, startId);
  const maxDepth = options.maxDepth ?? Infinity;
  const visited = new Set();
  const order = [];
  const stack = [{ id: start, depth: 0, parent: null, via: null }];
  while (stack.length > 0) {
    const current = stack.pop();
    if (visited.has(current.id)) {
      continue;
    }
    visited.add(current.id);
    order.push(current);
    if (options.onVisit) {
      const stop = options.onVisit(current.id, current.depth);
      if (stop === false) {
        break;
      }
    }
    if (current.depth >= maxDepth) {
      continue;
    }
    const next = expand(store, current.id, options);
    for (let i = next.length - 1; i >= 0; i--) {
      if (!visited.has(next[i].next)) {
        stack.push({
          id: next[i].next,
          depth: current.depth + 1,
          parent: current.id,
          via: next[i].edge.id,
        });
      }
    }
    if (options.limit && order.length >= options.limit) {
      break;
    }
  }
  return { order, visited, start };
}
export function reachable(store, startId, options = {}) {
  const result = bfs(store, startId, options);
  return new Set(result.order.map((entry) => entry.id));
}
export function reconstructPath(previous, target) {
  if (!previous.has(target)) {
    return null;
  }
  const nodes = [];
  const edges = [];
  let cursor = target;
  while (cursor !== null && cursor !== undefined) {
    nodes.push(cursor);
    const step = previous.get(cursor);
    if (!step || step.parent === null) {
      break;
    }
    edges.push(step.via);
    cursor = step.parent;
  }
  nodes.reverse();
  edges.reverse();
  return { nodes, edges, length: edges.length };
}
export function shortestPathBfs(store, fromId, toId, options = {}) {
  const from = requireStart(store, fromId);
  const to = requireStart(store, toId);
  if (from === to) {
    return { nodes: [from], edges: [], length: 0, cost: 0 };
  }
  const previous = new Map();
  previous.set(from, { parent: null, via: null, depth: 0 });
  const queue = [from];
  let head = 0;
  while (head < queue.length) {
    const current = queue[head++];
    const depth = previous.get(current).depth;
    if (options.maxDepth !== undefined && depth >= options.maxDepth) {
      continue;
    }
    for (const { edge, next } of expand(store, current, options)) {
      if (previous.has(next)) {
        continue;
      }
      previous.set(next, { parent: current, via: edge.id, depth: depth + 1 });
      if (next === to) {
        const path = reconstructPath(previous, to);
        return { ...path, cost: path.length };
      }
      queue.push(next);
    }
  }
  return null;
}
export function dijkstra(store, fromId, options = {}) {
  const from = requireStart(store, fromId);
  const target = options.to !== undefined ? String(options.to) : null;
  if (target !== null && !store.hasNode(target)) {
    throw new NotFoundError("node", options.to);
  }
  const dist = new Map();
  const previous = new Map();
  const settled = new Set();
  const heap = new MinHeap();
  dist.set(from, 0);
  previous.set(from, { parent: null, via: null });
  heap.push({ id: from, priority: 0 });
  while (heap.size > 0) {
    const { id: current, priority } = heap.pop();
    if (settled.has(current)) {
      continue;
    }
    if (priority > (dist.get(current) ?? Infinity)) {
      continue;
    }
    settled.add(current);
    if (target !== null && current === target) {
      break;
    }
    for (const { edge, next } of expand(store, current, options)) {
      const weight = edgeWeight(edge, options.weightProp ?? options.weight);
      if (weight < 0) {
        throw new ValidationError(`negative edge weight on ${edge.id}: ${weight}`);
      }
      const candidate = priority + weight;
      if (candidate < (dist.get(next) ?? Infinity)) {
        dist.set(next, candidate);
        previous.set(next, { parent: current, via: edge.id });
        heap.push({ id: next, priority: candidate });
      }
    }
  }
  const result = { from, dist, previous, settled };
  if (target !== null) {
    if (!dist.has(target)) {
      result.path = null;
    } else {
      const path = reconstructPath(previous, target);
      result.path = { ...path, cost: dist.get(target) };
    }
  }
  return result;
}
export function shortestPath(store, fromId, toId, options = {}) {
  if (options.weightProp || options.weight) {
    return dijkstra(store, fromId, { ...options, to: toId }).path;
  }
  return shortestPathBfs(store, fromId, toId, options);
}
function heuristicValue(store, nodeId, targetId, options) {
  if (typeof options.heuristic === "function") {
    const value = options.heuristic(store.getNode(nodeId), store.getNode(targetId));
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
  }
  const node = store.getNodeRaw(nodeId);
  const target = store.getNodeRaw(targetId);
  const xProp = options.xProp || "x";
  const yProp = options.yProp || "y";
  if (node && target && typeof node.props[xProp] === "number" && typeof target.props[xProp] === "number") {
    const dx = node.props[xProp] - target.props[xProp];
    const dy = (node.props[yProp] || 0) - (target.props[yProp] || 0);
    return Math.sqrt(dx * dx + dy * dy);
  }
  return 0;
}
export function aStar(store, fromId, toId, options = {}) {
  const from = requireStart(store, fromId);
  const to = requireStart(store, toId);
  const gScore = new Map([[from, 0]]);
  const previous = new Map([[from, { parent: null, via: null }]]);
  const closed = new Set();
  const heap = new MinHeap();
  heap.push({ id: from, priority: heuristicValue(store, from, to, options) });
  let expanded = 0;
  while (heap.size > 0) {
    const { id: current } = heap.pop();
    if (closed.has(current)) {
      continue;
    }
    closed.add(current);
    expanded++;
    if (current === to) {
      const path = reconstructPath(previous, to);
      return { ...path, cost: gScore.get(to), expanded };
    }
    for (const { edge, next } of expand(store, current, options)) {
      const weight = edgeWeight(edge, options.weightProp ?? options.weight);
      if (weight < 0) {
        throw new ValidationError(`negative edge weight on ${edge.id}: ${weight}`);
      }
      const candidate = gScore.get(current) + weight;
      if (candidate < (gScore.get(next) ?? Infinity)) {
        gScore.set(next, candidate);
        previous.set(next, { parent: current, via: edge.id });
        const f = candidate + heuristicValue(store, next, to, options);
        heap.push({ id: next, priority: f });
      }
    }
  }
  return null;
}
export function bidirectionalBfs(store, fromId, toId, options = {}) {
  const from = requireStart(store, fromId);
  const to = requireStart(store, toId);
  if (from === to) {
    return { nodes: [from], edges: [], length: 0, cost: 0 };
  }
  const forwardPrev = new Map([[from, { parent: null, via: null }]]);
  const backwardPrev = new Map([[to, { parent: null, via: null }]]);
  let forwardFront = [from];
  let backwardFront = [to];
  const reverseOptions = {
    ...options,
    direction: options.direction === "in" ? "out" : options.direction === "both" ? "both" : "in",
  };
  const stitch = (meeting) => {
    const left = reconstructPath(forwardPrev, meeting);
    const rightNodes = [];
    const rightEdges = [];
    let cursor = meeting;
    while (cursor !== to) {
      const step = backwardPrev.get(cursor);
      if (!step || step.parent === null) {
        break;
      }
      rightEdges.push(step.via);
      cursor = step.parent;
      rightNodes.push(cursor);
    }
    const nodes = [...left.nodes, ...rightNodes];
    const edges = [...left.edges, ...rightEdges];
    return { nodes, edges, length: edges.length, cost: edges.length };
  };
  while (forwardFront.length > 0 && backwardFront.length > 0) {
    const expandLevel = (front, ownPrev, otherPrev, opts, isForward) => {
      const nextFront = [];
      for (const current of front) {
        for (const { edge, next } of expand(store, current, opts)) {
          if (ownPrev.has(next)) {
            continue;
          }
          ownPrev.set(next, { parent: current, via: edge.id });
          if (otherPrev.has(next)) {
            return { meeting: next, nextFront };
          }
          nextFront.push(next);
        }
      }
      return { meeting: null, nextFront };
    };
    let step = expandLevel(forwardFront, forwardPrev, backwardPrev, options, true);
    forwardFront = step.nextFront;
    if (step.meeting) {
      return stitch(step.meeting);
    }
    step = expandLevel(backwardFront, backwardPrev, forwardPrev, reverseOptions, false);
    backwardFront = step.nextFront;
    if (step.meeting) {
      return stitch(step.meeting);
    }
  }
  return null;
}
export function variableLengthPaths(store, startId, options = {}) {
  const start = requireStart(store, startId);
  const minDepth = options.minDepth ?? 1;
  const maxDepth = options.maxDepth ?? 3;
  if (minDepth < 0 || maxDepth < minDepth) {
    throw new ValidationError("invalid variable-length bounds");
  }
  const limit = options.limit ?? 1000;
  const results = [];
  const walk = (current, nodes, edges, usedEdges) => {
    if (results.length >= limit) {
      return;
    }
    if (edges.length >= minDepth) {
      if (!options.to || String(options.to) === current) {
        results.push({ nodes: [...nodes], edges: [...edges], length: edges.length });
      }
    }
    if (edges.length >= maxDepth) {
      return;
    }
    for (const { edge, next } of expand(store, current, options)) {
      if (usedEdges.has(edge.id)) {
        continue;
      }
      if (options.uniqueNodes && nodes.includes(next)) {
        continue;
      }
      usedEdges.add(edge.id);
      nodes.push(next);
      edges.push(edge.id);
      walk(next, nodes, edges, usedEdges);
      edges.pop();
      nodes.pop();
      usedEdges.delete(edge.id);
      if (results.length >= limit) {
        return;
      }
    }
  };
  walk(start, [start], [], new Set());
  return results;
}
export function allSimplePaths(store, fromId, toId, options = {}) {
  const from = requireStart(store, fromId);
  const to = requireStart(store, toId);
  const maxDepth = options.maxDepth ?? 6;
  const limit = options.limit ?? 100;
  const results = [];
  const walk = (current, nodes, edges, seen) => {
    if (results.length >= limit) {
      return;
    }
    if (current === to && edges.length > 0) {
      results.push({ nodes: [...nodes], edges: [...edges], length: edges.length });
      return;
    }
    if (edges.length >= maxDepth) {
      return;
    }
    for (const { edge, next } of expand(store, current, options)) {
      if (seen.has(next)) {
        continue;
      }
      seen.add(next);
      nodes.push(next);
      edges.push(edge.id);
      walk(next, nodes, edges, seen);
      edges.pop();
      nodes.pop();
      seen.delete(next);
    }
  };
  if (from === to) {
    return [{ nodes: [from], edges: [], length: 0 }];
  }
  walk(from, [from], [], new Set([from]));
  return results;
}
export function topologicalSort(store, options = {}) {
  const indegree = new Map();
  for (const id of store.nodes.keys()) {
    indegree.set(id, 0);
  }
  for (const edge of store.edges.values()) {
    if (options.types && !options.types.includes(edge.type)) {
      continue;
    }
    indegree.set(edge.to, (indegree.get(edge.to) || 0) + 1);
  }
  const queue = [];
  for (const [id, degree] of indegree) {
    if (degree === 0) {
      queue.push(id);
    }
  }
  queue.sort();
  const order = [];
  let head = 0;
  while (head < queue.length) {
    const current = queue[head++];
    order.push(current);
    const nextIds = expand(store, current, { ...options, direction: "out" }).map((x) => x.next).sort();
    for (const next of nextIds) {
      indegree.set(next, indegree.get(next) - 1);
      if (indegree.get(next) === 0) {
        queue.push(next);
      }
    }
  }
  if (order.length !== store.nodeCount) {
    return { order: null, cyclic: true, remaining: [...indegree].filter(([, d]) => d > 0).map(([id]) => id) };
  }
  return { order, cyclic: false, remaining: [] };
}
export function hasCycle(store, options = {}) {
  if ((options.direction || "out") === "both") {
    const visited = new Set();
    const visit = (id, parentEdge) => {
      visited.add(id);
      for (const { edge, next } of expand(store, id, { ...options, direction: "both" })) {
        if (edge.id === parentEdge) {
          continue;
        }
        if (visited.has(next)) {
          return true;
        }
        if (visit(next, edge.id)) {
          return true;
        }
      }
      return false;
    };
    for (const id of store.nodes.keys()) {
      if (!visited.has(id) && visit(id, null)) {
        return true;
      }
    }
    return false;
  }
  return topologicalSort(store, options).cyclic;
}
export function kHopNeighbors(store, startId, k, options = {}) {
  const result = bfs(store, startId, { ...options, maxDepth: k });
  return result.order.filter((entry) => entry.depth > 0 && entry.depth <= k);
}
export function commonNeighbors(store, aId, bId, options = {}) {
  const a = new Set(reachable(store, aId, { ...options, maxDepth: 1 }));
  const b = new Set(reachable(store, bId, { ...options, maxDepth: 1 }));
  a.delete(String(aId));
  b.delete(String(bId));
  return [...a].filter((id) => b.has(id)).sort();
}
