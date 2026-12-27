import { NotFoundError, ValidationError } from "./errors.mjs";
function edgeTarget(edge, fromId, direction) {
  if (direction === "out") {
    return edge.from === fromId ? edge.to : null;
  }
  if (direction === "in") {
    return edge.to === fromId ? edge.from : null;
  }
  if (edge.from === fromId) {
    return edge.to;
  }
  if (edge.to === fromId) {
    return edge.from;
  }
  return null;
}
export function expandEdges(graph, nodeId, options = {}) {
  const direction = options.direction ?? "out";
  const types = options.types ?? null;
  const ids = [];
  if (direction === "out" || direction === "both") {
    ids.push(...graph.outEdgeIds(nodeId, types));
  }
  if (direction === "in" || direction === "both") {
    for (const id of graph.inEdgeIds(nodeId, types)) {
      if (!ids.includes(id)) {
        ids.push(id);
      }
    }
  }
  const edges = ids.map((id) => graph.findEdge(id)).filter(Boolean);
  if (options.edgeFilter) {
    return edges.filter((edge) => options.edgeFilter(edge));
  }
  return edges;
}
export function weightOf(edge, options = {}) {
  if (options.weightFn) {
    const weight = options.weightFn(edge);
    if (typeof weight !== "number" || !Number.isFinite(weight) || weight < 0) {
      throw new ValidationError("edge weight must be a non-negative number");
    }
    return weight;
  }
  const key = options.weightKey ?? "weight";
  const raw = edge.props[key];
  if (raw === undefined || raw === null) {
    return 1;
  }
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) {
    throw new ValidationError(`edge ${edge.id} has invalid weight`);
  }
  return raw;
}
export function bfs(graph, startId, options = {}) {
  if (!graph.hasNode(startId)) {
    throw new NotFoundError("node", startId);
  }
  const direction = options.direction ?? "out";
  const maxDepth = options.maxDepth ?? Infinity;
  const visited = new Map();
  const order = [];
  const queue = [{ id: String(startId), depth: 0, via: null, parent: null }];
  visited.set(String(startId), { depth: 0, parent: null, via: null });
  let head = 0;
  while (head < queue.length) {
    const current = queue[head];
    head += 1;
    order.push(current);
    if (options.onVisit) {
      options.onVisit(current);
    }
    if (current.depth >= maxDepth) {
      continue;
    }
    for (const edge of expandEdges(graph, current.id, options)) {
      const target = edgeTarget(edge, current.id, direction);
      if (target === null || visited.has(target)) {
        continue;
      }
      if (options.nodeFilter && !options.nodeFilter(graph.findNode(target))) {
        continue;
      }
      const entry = {
        id: target,
        depth: current.depth + 1,
        via: edge.id,
        parent: current.id,
      };
      visited.set(target, entry);
      queue.push(entry);
    }
  }
  return { order, visited, start: String(startId) };
}
export function dfs(graph, startId, options = {}) {
  if (!graph.hasNode(startId)) {
    throw new NotFoundError("node", startId);
  }
  const direction = options.direction ?? "out";
  const maxDepth = options.maxDepth ?? Infinity;
  const visited = new Map();
  const order = [];
  const stack = [{ id: String(startId), depth: 0, via: null, parent: null }];
  while (stack.length > 0) {
    const current = stack.pop();
    if (visited.has(current.id)) {
      continue;
    }
    visited.set(current.id, current);
    order.push(current);
    if (options.onVisit) {
      options.onVisit(current);
    }
    if (current.depth >= maxDepth) {
      continue;
    }
    const edges = expandEdges(graph, current.id, options);
    for (let i = edges.length - 1; i >= 0; i -= 1) {
      const edge = edges[i];
      const target = edgeTarget(edge, current.id, direction);
      if (target === null || visited.has(target)) {
        continue;
      }
      stack.push({
        id: target,
        depth: current.depth + 1,
        via: edge.id,
        parent: current.id,
      });
    }
  }
  return { order, visited, start: String(startId) };
}
export function reachable(graph, startId, options = {}) {
  return new Set(bfs(graph, startId, options).visited.keys());
}
export function isReachable(graph, fromId, toId, options = {}) {
  if (!graph.hasNode(fromId) || !graph.hasNode(toId)) {
    return false;
  }
  return reachable(graph, fromId, options).has(String(toId));
}
export function reconstructPath(visited, targetId) {
  const target = String(targetId);
  if (!visited.has(target)) {
    return null;
  }
  const nodes = [];
  const edges = [];
  let current = target;
  while (current !== null) {
    nodes.push(current);
    const entry = visited.get(current);
    if (entry.via) {
      edges.push(entry.via);
    }
    current = entry.parent;
  }
  nodes.reverse();
  edges.reverse();
  return { nodes, edges, length: edges.length };
}
export function shortestPathUnweighted(graph, fromId, toId, options = {}) {
  const result = bfs(graph, fromId, options);
  return reconstructPath(result.visited, toId);
}
class MinHeap {
  constructor() {
    this.items = [];
  }
  size() {
    return this.items.length;
  }
  push(item) {
    this.items.push(item);
    let index = this.items.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.items[parent].priority <= this.items[index].priority) {
        break;
      }
      [this.items[parent], this.items[index]] = [this.items[index], this.items[parent]];
      index = parent;
    }
  }
  pop() {
    if (this.items.length === 0) {
      return null;
    }
    const top = this.items[0];
    const last = this.items.pop();
    if (this.items.length > 0) {
      this.items[0] = last;
      let index = 0;
      for (;;) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallest = index;
        if (left < this.items.length && this.items[left].priority < this.items[smallest].priority) {
          smallest = left;
        }
        if (right < this.items.length && this.items[right].priority < this.items[smallest].priority) {
          smallest = right;
        }
        if (smallest === index) {
          break;
        }
        [this.items[smallest], this.items[index]] = [this.items[index], this.items[smallest]];
        index = smallest;
      }
    }
    return top;
  }
}
export function dijkstra(graph, startId, options = {}) {
  if (!graph.hasNode(startId)) {
    throw new NotFoundError("node", startId);
  }
  const direction = options.direction ?? "out";
  const distances = new Map();
  const previous = new Map();
  const heap = new MinHeap();
  const start = String(startId);
  distances.set(start, 0);
  heap.push({ id: start, priority: 0 });
  const settled = new Set();
  while (heap.size() > 0) {
    const current = heap.pop();
    if (settled.has(current.id)) {
      continue;
    }
    if (current.priority > (distances.get(current.id) ?? Infinity)) {
      continue;
    }
    settled.add(current.id);
    if (options.targetId && current.id === String(options.targetId)) {
      break;
    }
    for (const edge of expandEdges(graph, current.id, options)) {
      const target = edgeTarget(edge, current.id, direction);
      if (target === null) {
        continue;
      }
      const candidate = current.priority + weightOf(edge, options);
      if (candidate < (distances.get(target) ?? Infinity)) {
        distances.set(target, candidate);
        previous.set(target, { parent: current.id, via: edge.id });
        heap.push({ id: target, priority: candidate });
      }
    }
  }
  return { distances, previous, start };
}
export function weightedPath(graph, fromId, toId, options = {}) {
  const { distances, previous } = dijkstra(graph, fromId, {
    ...options,
    targetId: toId,
  });
  const target = String(toId);
  if (!distances.has(target)) {
    return null;
  }
  const nodes = [target];
  const edges = [];
  let current = target;
  while (current !== String(fromId)) {
    const step = previous.get(current);
    if (!step) {
      return null;
    }
    edges.push(step.via);
    current = step.parent;
    nodes.push(current);
  }
  nodes.reverse();
  edges.reverse();
  return { nodes, edges, length: edges.length, cost: distances.get(target) };
}
export function aStar(graph, fromId, toId, options = {}) {
  if (!graph.hasNode(fromId)) {
    throw new NotFoundError("node", fromId);
  }
  if (!graph.hasNode(toId)) {
    throw new NotFoundError("node", toId);
  }
  const direction = options.direction ?? "out";
  const heuristic = options.heuristic ?? (() => 0);
  const start = String(fromId);
  const goal = String(toId);
  const gScore = new Map([[start, 0]]);
  const previous = new Map();
  const heap = new MinHeap();
  heap.push({ id: start, priority: heuristic(start, goal) });
  const closed = new Set();
  let expanded = 0;
  while (heap.size() > 0) {
    const current = heap.pop();
    if (closed.has(current.id)) {
      continue;
    }
    closed.add(current.id);
    expanded += 1;
    if (current.id === goal) {
      const nodes = [goal];
      const edges = [];
      let cursor = goal;
      while (cursor !== start) {
        const step = previous.get(cursor);
        edges.push(step.via);
        cursor = step.parent;
        nodes.push(cursor);
      }
      nodes.reverse();
      edges.reverse();
      return { nodes, edges, length: edges.length, cost: gScore.get(goal), expanded };
    }
    for (const edge of expandEdges(graph, current.id, options)) {
      const target = edgeTarget(edge, current.id, direction);
      if (target === null) {
        continue;
      }
      const candidate = gScore.get(current.id) + weightOf(edge, options);
      if (candidate < (gScore.get(target) ?? Infinity)) {
        gScore.set(target, candidate);
        previous.set(target, { parent: current.id, via: edge.id });
        heap.push({ id: target, priority: candidate + heuristic(target, goal) });
      }
    }
  }
  return null;
}
export function bidirectionalBfs(graph, fromId, toId, options = {}) {
  const start = String(fromId);
  const goal = String(toId);
  if (!graph.hasNode(start) || !graph.hasNode(goal)) {
    return null;
  }
  if (start === goal) {
    return { nodes: [start], edges: [], length: 0 };
  }
  const direction = options.direction ?? "out";
  const reverseDirection = direction === "out" ? "in" : direction === "in" ? "out" : "both";
  const forward = new Map([[start, { parent: null, via: null, depth: 0 }]]);
  const backward = new Map([[goal, { parent: null, via: null, depth: 0 }]]);
  let frontQueue = [start];
  let backQueue = [goal];
  const buildPath = (meet) => {
    const leftNodes = [];
    const leftEdges = [];
    let cursor = meet;
    while (cursor !== null) {
      leftNodes.push(cursor);
      const entry = forward.get(cursor);
      if (entry.via) {
        leftEdges.push(entry.via);
      }
      cursor = entry.parent;
    }
    leftNodes.reverse();
    leftEdges.reverse();
    const rightNodes = [];
    const rightEdges = [];
    cursor = meet;
    while (cursor !== null) {
      const entry = backward.get(cursor);
      if (entry.parent !== null) {
        rightEdges.push(entry.via);
        rightNodes.push(entry.parent);
      }
      cursor = entry.parent;
    }
    const nodes = [...leftNodes, ...rightNodes];
    const edges = [...leftEdges, ...rightEdges];
    return { nodes, edges, length: edges.length };
  };
  while (frontQueue.length > 0 && backQueue.length > 0) {
    const expandSide = (queue, own, other, dir) => {
      const next = [];
      for (const nodeId of queue) {
        const depth = own.get(nodeId).depth;
        for (const edge of expandEdges(graph, nodeId, { ...options, direction: dir })) {
          const target = edgeTarget(edge, nodeId, dir);
          if (target === null || own.has(target)) {
            continue;
          }
          own.set(target, { parent: nodeId, via: edge.id, depth: depth + 1 });
          if (other.has(target)) {
            return { meet: target, next };
          }
          next.push(target);
        }
      }
      return { meet: null, next };
    };
    let result = expandSide(frontQueue, forward, backward, direction);
    if (result.meet) {
      return buildPath(result.meet);
    }
    frontQueue = result.next;
    result = expandSide(backQueue, backward, forward, reverseDirection);
    if (result.meet) {
      return buildPath(result.meet);
    }
    backQueue = result.next;
  }
  return null;
}
export function allSimplePaths(graph, fromId, toId, options = {}) {
  const maxDepth = options.maxDepth ?? 6;
  const maxPaths = options.maxPaths ?? 100;
  const direction = options.direction ?? "out";
  const results = [];
  const start = String(fromId);
  const goal = String(toId);
  const visit = (nodeId, nodePath, edgePath, seen) => {
    if (results.length >= maxPaths) {
      return;
    }
    if (nodeId === goal && edgePath.length > 0) {
      results.push({
        nodes: [...nodePath],
        edges: [...edgePath],
        length: edgePath.length,
      });
      return;
    }
    if (edgePath.length >= maxDepth) {
      return;
    }
    for (const edge of expandEdges(graph, nodeId, options)) {
      const target = edgeTarget(edge, nodeId, direction);
      if (target === null || seen.has(target)) {
        continue;
      }
      seen.add(target);
      nodePath.push(target);
      edgePath.push(edge.id);
      visit(target, nodePath, edgePath, seen);
      edgePath.pop();
      nodePath.pop();
      seen.delete(target);
      if (results.length >= maxPaths) {
        return;
      }
    }
  };
  if (start === goal) {
    results.push({ nodes: [start], edges: [], length: 0 });
  }
  visit(start, [start], [], new Set([start]));
  results.sort((a, b) => a.length - b.length);
  return results;
}
export function kHopNeighbors(graph, startId, k, options = {}) {
  const result = bfs(graph, startId, { ...options, maxDepth: k });
  const byDepth = new Map();
  for (const entry of result.order) {
    if (!byDepth.has(entry.depth)) {
      byDepth.set(entry.depth, []);
    }
    byDepth.get(entry.depth).push(entry.id);
  }
  return byDepth;
}
export function neighborhood(graph, startId, k, options = {}) {
  const ids = reachable(graph, startId, { ...options, maxDepth: k });
  return graph.subgraph([...ids]);
}
export function topologicalSort(graph, options = {}) {
  const indegree = new Map();
  for (const id of graph.allNodeIds()) {
    indegree.set(id, 0);
  }
  const types = options.types ?? null;
  for (const edge of graph.allEdges()) {
    if (types && !types.includes(edge.type)) {
      continue;
    }
    indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
  }
  const queue = [...indegree.entries()]
    .filter(([, degree]) => degree === 0)
    .map(([id]) => id)
    .sort();
  const order = [];
  while (queue.length > 0) {
    const nodeId = queue.shift();
    order.push(nodeId);
    for (const edge of graph.outEdges(nodeId, types)) {
      const next = indegree.get(edge.to) - 1;
      indegree.set(edge.to, next);
      if (next === 0) {
        queue.push(edge.to);
        queue.sort();
      }
    }
  }
  if (order.length !== graph.nodeCount()) {
    return { order: null, cyclic: true, remaining: graph.allNodeIds().filter((id) => !order.includes(id)) };
  }
  return { order, cyclic: false, remaining: [] };
}
export function hasCycle(graph, options = {}) {
  const direction = options.direction ?? "out";
  const state = new Map();
  const visit = (nodeId) => {
    state.set(nodeId, "visiting");
    for (const edge of expandEdges(graph, nodeId, options)) {
      const target = edgeTarget(edge, nodeId, direction);
      if (target === null) {
        continue;
      }
      if (state.get(target) === "visiting") {
        return true;
      }
      if (!state.has(target) && visit(target)) {
        return true;
      }
    }
    state.set(nodeId, "done");
    return false;
  };
  for (const id of graph.allNodeIds()) {
    if (!state.has(id) && visit(id)) {
      return true;
    }
  }
  return false;
}
export function findCycle(graph, options = {}) {
  const direction = options.direction ?? "out";
  const state = new Map();
  const stack = [];
  const visit = (nodeId) => {
    state.set(nodeId, "visiting");
    stack.push(nodeId);
    for (const edge of expandEdges(graph, nodeId, options)) {
      const target = edgeTarget(edge, nodeId, direction);
      if (target === null) {
        continue;
      }
      if (state.get(target) === "visiting") {
        const start = stack.indexOf(target);
        return [...stack.slice(start), target];
      }
      if (!state.has(target)) {
        const found = visit(target);
        if (found) {
          return found;
        }
      }
    }
    stack.pop();
    state.set(nodeId, "done");
    return null;
  };
  for (const id of graph.allNodeIds()) {
    if (!state.has(id)) {
      const found = visit(id);
      if (found) {
        return found;
      }
    }
  }
  return null;
}
export function stronglyConnectedComponents(graph, options = {}) {
  const index = new Map();
  const lowlink = new Map();
  const onStack = new Set();
  const stack = [];
  const components = [];
  let counter = 0;
  const strongconnect = (nodeId) => {
    index.set(nodeId, counter);
    lowlink.set(nodeId, counter);
    counter += 1;
    stack.push(nodeId);
    onStack.add(nodeId);
    for (const edge of expandEdges(graph, nodeId, { ...options, direction: "out" })) {
      const target = edge.to;
      if (!index.has(target)) {
        strongconnect(target);
        lowlink.set(nodeId, Math.min(lowlink.get(nodeId), lowlink.get(target)));
      } else if (onStack.has(target)) {
        lowlink.set(nodeId, Math.min(lowlink.get(nodeId), index.get(target)));
      }
    }
    if (lowlink.get(nodeId) === index.get(nodeId)) {
      const component = [];
      for (;;) {
        const member = stack.pop();
        onStack.delete(member);
        component.push(member);
        if (member === nodeId) {
          break;
        }
      }
      components.push(component.sort());
    }
  };
  for (const id of graph.allNodeIds()) {
    if (!index.has(id)) {
      strongconnect(id);
    }
  }
  return components;
}
export function weaklyConnectedComponents(graph, options = {}) {
  const seen = new Set();
  const components = [];
  for (const id of graph.allNodeIds()) {
    if (seen.has(id)) {
      continue;
    }
    const component = [...reachable(graph, id, { ...options, direction: "both" })];
    for (const member of component) {
      seen.add(member);
    }
    components.push(component.sort());
  }
  return components;
}
export function eccentricity(graph, nodeId, options = {}) {
  const result = bfs(graph, nodeId, options);
  let max = 0;
  for (const entry of result.visited.values()) {
    max = Math.max(max, entry.depth);
  }
  const unreachable = graph.nodeCount() - result.visited.size;
  return { nodeId: String(nodeId), eccentricity: max, unreachable };
}
export function diameter(graph, options = {}) {
  let best = { length: 0, from: null, to: null };
  for (const id of graph.allNodeIds()) {
    const result = bfs(graph, id, options);
    for (const entry of result.order) {
      if (entry.depth > best.length) {
        best = { length: entry.depth, from: id, to: entry.id };
      }
    }
  }
  return best;
}
export function commonNeighbors(graph, aId, bId, options = {}) {
  const direction = options.direction ?? "both";
  const aSet = new Set(graph.neighborIds(aId, direction, options.types ?? null));
  const bSet = new Set(graph.neighborIds(bId, direction, options.types ?? null));
  return [...aSet].filter((id) => bSet.has(id)).sort();
}
export function jaccardSimilarity(graph, aId, bId, options = {}) {
  const direction = options.direction ?? "both";
  const aSet = new Set(graph.neighborIds(aId, direction, options.types ?? null));
  const bSet = new Set(graph.neighborIds(bId, direction, options.types ?? null));
  const union = new Set([...aSet, ...bSet]);
  if (union.size === 0) {
    return 0;
  }
  const intersection = [...aSet].filter((id) => bSet.has(id)).length;
  return intersection / union.size;
}
export function adamicAdar(graph, aId, bId, options = {}) {
  let score = 0;
  for (const id of commonNeighbors(graph, aId, bId, options)) {
    const degree = graph.degree(id);
    if (degree > 1) {
      score += 1 / Math.log(degree);
    }
  }
  return score;
}
export function randomWalk(graph, startId, steps, options = {}) {
  const random = options.random ?? Math.random;
  const direction = options.direction ?? "out";
  const path = [String(startId)];
  let current = String(startId);
  for (let step = 0; step < steps; step += 1) {
    const edges = expandEdges(graph, current, options);
    if (edges.length === 0) {
      break;
    }
    const edge = edges[Math.floor(random() * edges.length)];
    const target = edgeTarget(edge, current, direction);
    if (target === null) {
      break;
    }
    current = target;
    path.push(current);
  }
  return path;
}
export { MinHeap };
