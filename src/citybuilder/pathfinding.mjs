import { DIRS4, key, manhattan } from "./grid.mjs";
export class MinHeap {
  constructor() {
    this.items = [];
    this.priorities = [];
  }
  get size() {
    return this.items.length;
  }
  push(item, priority) {
    this.items.push(item);
    this.priorities.push(priority);
    let i = this.items.length - 1;
    while (i > 0) {
      const parent = Math.floor((i - 1) / 2);
      if (this.priorities[parent] <= this.priorities[i]) break;
      this.swap(i, parent);
      i = parent;
    }
  }
  pop() {
    if (this.items.length === 0) return undefined;
    const top = this.items[0];
    const lastItem = this.items.pop();
    const lastPriority = this.priorities.pop();
    if (this.items.length > 0) {
      this.items[0] = lastItem;
      this.priorities[0] = lastPriority;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let smallest = i;
        if (left < this.items.length && this.priorities[left] < this.priorities[smallest]) smallest = left;
        if (right < this.items.length && this.priorities[right] < this.priorities[smallest]) smallest = right;
        if (smallest === i) break;
        this.swap(i, smallest);
        i = smallest;
      }
    }
    return top;
  }
  swap(a, b) {
    const item = this.items[a];
    this.items[a] = this.items[b];
    this.items[b] = item;
    const priority = this.priorities[a];
    this.priorities[a] = this.priorities[b];
    this.priorities[b] = priority;
  }
  clear() {
    this.items.length = 0;
    this.priorities.length = 0;
  }
}
export function reconstructPath(cameFrom, endKey) {
  const path = [];
  let current = endKey;
  while (current) {
    const [x, y] = current.split(",").map(Number);
    path.push({ x, y });
    current = cameFrom.get(current);
  }
  path.reverse();
  return path;
}
export function astar(grid, start, goal, passable, costFn = () => 1) {
  const startTile = grid.tile(start.x, start.y);
  const goalTile = grid.tile(goal.x, goal.y);
  if (!startTile || !goalTile) return null;
  if (!passable(startTile) || !passable(goalTile)) return null;
  const open = new MinHeap();
  const cameFrom = new Map();
  const gScore = new Map();
  const closed = new Set();
  const startKey = key(start.x, start.y);
  const goalKey = key(goal.x, goal.y);
  gScore.set(startKey, 0);
  open.push(startTile, manhattan(start, goal));
  let explored = 0;
  while (open.size > 0) {
    const current = open.pop();
    const currentKey = key(current.x, current.y);
    if (closed.has(currentKey)) continue;
    closed.add(currentKey);
    explored++;
    if (currentKey === goalKey) {
      const path = reconstructPath(cameFrom, goalKey);
      return { path, cost: gScore.get(goalKey), length: path.length - 1, explored };
    }
    for (const dir of DIRS4) {
      const next = grid.tile(current.x + dir.x, current.y + dir.y);
      if (!next || !passable(next)) continue;
      const nextKey = key(next.x, next.y);
      if (closed.has(nextKey)) continue;
      const step = costFn(next, current);
      if (!Number.isFinite(step) || step <= 0) continue;
      const tentative = gScore.get(currentKey) + step;
      if (tentative >= (gScore.get(nextKey) ?? Infinity)) continue;
      cameFrom.set(nextKey, currentKey);
      gScore.set(nextKey, tentative);
      open.push(next, tentative + manhattan(next, goal));
    }
  }
  return null;
}
export function dijkstraField(grid, sources, passable, costFn = () => 1) {
  const dist = new Map();
  const cameFrom = new Map();
  const sourceOf = new Map();
  const open = new MinHeap();
  for (const source of sources) {
    const tile = grid.tile(source.x, source.y);
    if (!tile || !passable(tile)) continue;
    const k = key(tile.x, tile.y);
    if ((dist.get(k) ?? Infinity) <= 0) continue;
    dist.set(k, 0);
    sourceOf.set(k, source.id ?? k);
    open.push(tile, 0);
  }
  const closed = new Set();
  while (open.size > 0) {
    const current = open.pop();
    const currentKey = key(current.x, current.y);
    if (closed.has(currentKey)) continue;
    closed.add(currentKey);
    const currentDist = dist.get(currentKey);
    for (const dir of DIRS4) {
      const next = grid.tile(current.x + dir.x, current.y + dir.y);
      if (!next || !passable(next)) continue;
      const nextKey = key(next.x, next.y);
      const tentative = currentDist + costFn(next, current);
      if (tentative >= (dist.get(nextKey) ?? Infinity)) continue;
      dist.set(nextKey, tentative);
      cameFrom.set(nextKey, currentKey);
      sourceOf.set(nextKey, sourceOf.get(currentKey));
      open.push(next, tentative);
    }
  }
  return { dist, cameFrom, sourceOf };
}
export function pathFromField(field, x, y) {
  const startKey = key(x, y);
  if (!field.dist.has(startKey)) return null;
  return reconstructPath(field.cameFrom, startKey);
}
export function reachableSet(grid, start, passable) {
  const seen = new Set();
  const startTile = grid.tile(start.x, start.y);
  if (!startTile || !passable(startTile)) return seen;
  const queue = [startTile];
  seen.add(key(start.x, start.y));
  let head = 0;
  while (head < queue.length) {
    const tile = queue[head++];
    for (const next of grid.neighbors(tile.x, tile.y)) {
      const k = key(next.x, next.y);
      if (seen.has(k) || !passable(next)) continue;
      seen.add(k);
      queue.push(next);
    }
  }
  return seen;
}
export function connectedComponents(grid, passable) {
  const visited = new Set();
  const components = [];
  for (const tile of grid.all()) {
    const k = key(tile.x, tile.y);
    if (visited.has(k) || !passable(tile)) continue;
    const component = [];
    const queue = [tile];
    visited.add(k);
    let head = 0;
    while (head < queue.length) {
      const current = queue[head++];
      component.push(current);
      for (const next of grid.neighbors(current.x, current.y)) {
        const nk = key(next.x, next.y);
        if (visited.has(nk) || !passable(next)) continue;
        visited.add(nk);
        queue.push(next);
      }
    }
    components.push(component);
  }
  components.sort((a, b) => b.length - a.length);
  return components;
}
export function roadPassable(tile) {
  return tile.road;
}
export function findRoadPath(grid, start, goal) {
  return astar(grid, start, goal, roadPassable, (tile) => 1 + Math.min(2, tile.traffic / 40));
}
export function nearestRoadTile(grid, x, y, maxRadius = 3) {
  let best = null;
  let bestDist = Infinity;
  for (let dy = -maxRadius; dy <= maxRadius; dy++) {
    for (let dx = -maxRadius; dx <= maxRadius; dx++) {
      const tile = grid.tile(x + dx, y + dy);
      if (!tile || !tile.road) continue;
      const dist = Math.abs(dx) + Math.abs(dy);
      if (dist < bestDist) {
        best = tile;
        bestDist = dist;
      }
    }
  }
  return best;
}
export function hasRoadAccess(grid, building) {
  for (let y = building.y; y < building.y + building.h; y++) {
    for (let x = building.x; x < building.x + building.w; x++) {
      for (const near of grid.neighbors(x, y)) if (near.road) return true;
    }
  }
  return false;
}
export function roadAccessPoints(grid, building) {
  const points = [];
  const seen = new Set();
  for (let y = building.y; y < building.y + building.h; y++) {
    for (let x = building.x; x < building.x + building.w; x++) {
      for (const near of grid.neighbors(x, y)) {
        if (!near.road) continue;
        const k = key(near.x, near.y);
        if (seen.has(k)) continue;
        seen.add(k);
        points.push({ x: near.x, y: near.y });
      }
    }
  }
  return points;
}
export function commuteField(grid, jobBuildings) {
  const sources = [];
  for (const building of jobBuildings) {
    for (const point of roadAccessPoints(grid, building)) {
      sources.push({ ...point, id: building.id });
    }
  }
  return dijkstraField(grid, sources, roadPassable, (tile) => 1 + Math.min(2, tile.traffic / 50));
}
export function traceTraffic(grid, field, homes) {
  let connected = 0;
  let totalDistance = 0;
  let unreachable = 0;
  for (const home of homes) {
    const access = roadAccessPoints(grid, home);
    let best = null;
    let bestDist = Infinity;
    for (const point of access) {
      const dist = field.dist.get(key(point.x, point.y));
      if (dist !== undefined && dist < bestDist) {
        best = point;
        bestDist = dist;
      }
    }
    if (!best) {
      unreachable++;
      home.commute = Infinity;
      continue;
    }
    connected++;
    totalDistance += bestDist;
    home.commute = bestDist;
    const path = pathFromField(field, best.x, best.y) || [];
    const weight = Math.max(1, Math.round((home.occupancy || 0) / 6));
    for (const point of path) {
      const tile = grid.tile(point.x, point.y);
      if (tile) tile.traffic += weight;
    }
  }
  return {
    connected,
    unreachable,
    averageCommute: connected ? totalDistance / connected : 0,
  };
}
