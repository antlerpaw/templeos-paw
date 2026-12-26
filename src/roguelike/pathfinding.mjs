import { key, parseKey, octile, manhattan, DIRS4, DIRS8 } from "./grid.mjs";

export class BinaryHeap {
  constructor(compare = (a, b) => a.priority - b.priority) {
    this.items = [];
    this.compare = compare;
  }
  get size() {
    return this.items.length;
  }
  push(item) {
    this.items.push(item);
    this.bubbleUp(this.items.length - 1);
    return this;
  }
  pop() {
    if (this.items.length === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop();
    if (this.items.length > 0) {
      this.items[0] = last;
      this.bubbleDown(0);
    }
    return top;
  }
  peek() {
    return this.items[0];
  }
  bubbleUp(index) {
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.compare(this.items[index], this.items[parent]) >= 0) break;
      [this.items[index], this.items[parent]] = [this.items[parent], this.items[index]];
      index = parent;
    }
  }
  bubbleDown(index) {
    const length = this.items.length;
    for (;;) {
      const left = index * 2 + 1;
      const right = left + 1;
      let smallest = index;
      if (left < length && this.compare(this.items[left], this.items[smallest]) < 0) {
        smallest = left;
      }
      if (right < length && this.compare(this.items[right], this.items[smallest]) < 0) {
        smallest = right;
      }
      if (smallest === index) break;
      [this.items[index], this.items[smallest]] = [this.items[smallest], this.items[index]];
      index = smallest;
    }
  }
  clear() {
    this.items.length = 0;
  }
}
function stepCost(grid, from, to, options) {
  const diagonal = from.x !== to.x && from.y !== to.y;
  const base = diagonal ? Math.SQRT2 : 1;
  const tileCost = grid.moveCost(to.x, to.y);
  const cost = base * (Number.isFinite(tileCost) ? tileCost : 1);
  let extra = 0;
  if (options.costMap) extra += options.costMap.get(key(to.x, to.y)) ?? 0;
  if (options.avoid && options.avoid.has(key(to.x, to.y))) extra += options.avoidPenalty ?? 10;
  return cost + extra;
}
export function astar(grid, start, goal, options = {}) {
  if (!grid.inBounds(start.x, start.y) || !grid.inBounds(goal.x, goal.y)) return null;
  const diagonal = options.diagonal !== false;
  const heuristic = diagonal ? octile : manhattan;
  const open = new BinaryHeap();
  const cameFrom = new Map();
  const gScore = new Map([[key(start.x, start.y), 0]]);
  const closed = new Set();
  open.push({ x: start.x, y: start.y, priority: heuristic(start, goal) });
  let expansions = 0;
  const maxExpansions = options.maxExpansions ?? grid.width * grid.height * 2;
  while (open.size > 0) {
    const current = open.pop();
    const currentKey = key(current.x, current.y);
    if (closed.has(currentKey)) continue;
    closed.add(currentKey);
    expansions++;
    if (expansions > maxExpansions) return null;
    if (current.x === goal.x && current.y === goal.y) {
      const path = [];
      let node = { x: current.x, y: current.y };
      while (node) {
        path.push(node);
        node = cameFrom.get(key(node.x, node.y));
      }
      path.reverse();
      return { path, cost: gScore.get(currentKey), expansions };
    }
    const neighbors = grid.walkableNeighbors(current.x, current.y, diagonal, options);
    for (const next of neighbors) {
      if (options.blocked && options.blocked.has(key(next.x, next.y))) {
        if (!(next.x === goal.x && next.y === goal.y)) continue;
      }
      const tentative = gScore.get(currentKey) + stepCost(grid, current, next, options);
      const nextKey = key(next.x, next.y);
      if (tentative < (gScore.get(nextKey) ?? Infinity)) {
        gScore.set(nextKey, tentative);
        cameFrom.set(nextKey, { x: current.x, y: current.y });
        open.push({
          x: next.x,
          y: next.y,
          priority: tentative + heuristic(next, goal) * (options.heuristicWeight ?? 1),
        });
      }
    }
  }
  return null;
}
export function findPath(grid, start, goal, options = {}) {
  const result = astar(grid, start, goal, options);
  return result ? result.path : null;
}
export function nextStepToward(grid, start, goal, options = {}) {
  const path = findPath(grid, start, goal, options);
  if (!path || path.length < 2) return null;
  return path[1];
}
export function dijkstraMap(grid, sources, options = {}) {
  const diagonal = options.diagonal !== false;
  const dist = new Map();
  const heap = new BinaryHeap();
  for (const source of sources) {
    const id = key(source.x, source.y);
    const initial = source.cost ?? 0;
    if (initial < (dist.get(id) ?? Infinity)) {
      dist.set(id, initial);
      heap.push({ x: source.x, y: source.y, priority: initial });
    }
  }
  const maxDistance = options.maxDistance ?? Infinity;
  while (heap.size > 0) {
    const current = heap.pop();
    const currentKey = key(current.x, current.y);
    if (current.priority > (dist.get(currentKey) ?? Infinity)) continue;
    if (current.priority > maxDistance) continue;
    for (const next of grid.walkableNeighbors(current.x, current.y, diagonal, options)) {
      if (options.blocked && options.blocked.has(key(next.x, next.y))) continue;
      const tentative = current.priority + stepCost(grid, current, next, options);
      const nextKey = key(next.x, next.y);
      if (tentative < (dist.get(nextKey) ?? Infinity) && tentative <= maxDistance) {
        dist.set(nextKey, tentative);
        heap.push({ x: next.x, y: next.y, priority: tentative });
      }
    }
  }
  return dist;
}
export function fleeMap(grid, threats, options = {}) {
  const danger = dijkstraMap(grid, threats, options);
  const safety = new Map();
  for (const [id, value] of danger.entries()) {
    safety.set(id, -value * (options.weight ?? 1.2));
  }
  return safety;
}
export function combineDijkstraMaps(maps) {
  const combined = new Map();
  for (const { map, weight = 1 } of maps) {
    for (const [id, value] of map.entries()) {
      combined.set(id, (combined.get(id) ?? 0) + value * weight);
    }
  }
  return combined;
}
export function flowField(grid, goal, options = {}) {
  const dist = dijkstraMap(grid, [goal], options);
  const dirs = options.diagonal === false ? DIRS4 : DIRS8;
  return {
    dist,
    directionAt(x, y) {
      const current = dist.get(key(x, y));
      if (current === undefined || current === 0) return null;
      let best = null;
      let bestValue = current;
      for (const dir of dirs) {
        const nx = x + dir.x;
        const ny = y + dir.y;
        if (!grid.isWalkable(nx, ny, options)) continue;
        const value = dist.get(key(nx, ny));
        if (value !== undefined && value < bestValue) {
          bestValue = value;
          best = { x: nx, y: ny, dx: dir.x, dy: dir.y };
        }
      }
      return best;
    },
    follow(start, maxSteps = 500) {
      const path = [{ x: start.x, y: start.y }];
      let current = { x: start.x, y: start.y };
      for (let i = 0; i < maxSteps; i++) {
        const next = this.directionAt(current.x, current.y);
        if (!next) break;
        current = { x: next.x, y: next.y };
        path.push(current);
        if (current.x === goal.x && current.y === goal.y) break;
      }
      return path;
    },
  };
}
export function bestNeighborByMap(grid, x, y, valueMap, options = {}) {
  const dirs = options.diagonal === false ? DIRS4 : DIRS8;
  const maximize = options.maximize === true;
  let best = null;
  let bestValue = valueMap.get(key(x, y)) ?? (maximize ? -Infinity : Infinity);
  for (const dir of dirs) {
    const nx = x + dir.x;
    const ny = y + dir.y;
    if (!grid.isWalkable(nx, ny, options)) continue;
    if (options.blocked && options.blocked.has(key(nx, ny))) continue;
    const value = valueMap.get(key(nx, ny));
    if (value === undefined) continue;
    if (maximize ? value > bestValue : value < bestValue) {
      bestValue = value;
      best = { x: nx, y: ny, value };
    }
  }
  return best;
}
export function reachableWithin(grid, start, budget, options = {}) {
  const dist = dijkstraMap(grid, [start], { ...options, maxDistance: budget });
  return [...dist.entries()].map(([id, cost]) => ({ ...parseKey(id), cost }));
}
export function pathCost(grid, path, options = {}) {
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    total += stepCost(grid, path[i - 1], path[i], options);
  }
  return total;
}
export function smoothPath(grid, path, losFn) {
  if (!path || path.length <= 2) return path ? [...path] : null;
  const result = [path[0]];
  let anchor = 0;
  for (let i = 2; i < path.length; i++) {
    if (!losFn(grid, path[anchor], path[i])) {
      result.push(path[i - 1]);
      anchor = i - 1;
    }
  }
  result.push(path[path.length - 1]);
  return result;
}
