// A* over the tile map with terrain costs, door costs, dynamic obstacles,
// an LRU path cache keyed on the map version, and line-of-sight smoothing.

import { keyOf, manhattan, chebyshev } from './rng.mjs';
import { Tile } from './world.mjs';

export class BinaryHeap {
  constructor(compare = (a, b) => a - b) {
    this.items = [];
    this.compare = compare;
  }

  get size() {
    return this.items.length;
  }

  push(item) {
    const items = this.items;
    items.push(item);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.compare(items[i], items[parent]) >= 0) break;
      [items[i], items[parent]] = [items[parent], items[i]];
      i = parent;
    }
  }

  pop() {
    const items = this.items;
    if (items.length === 0) return undefined;
    const top = items[0];
    const last = items.pop();
    if (items.length > 0) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let smallest = i;
        if (left < items.length && this.compare(items[left], items[smallest]) < 0) {
          smallest = left;
        }
        if (right < items.length && this.compare(items[right], items[smallest]) < 0) {
          smallest = right;
        }
        if (smallest === i) break;
        [items[i], items[smallest]] = [items[smallest], items[i]];
        i = smallest;
      }
    }
    return top;
  }

  peek() {
    return this.items[0];
  }

  clear() {
    this.items.length = 0;
  }
}

export function heuristic(ax, ay, bx, by, diagonal = false) {
  if (!diagonal) return manhattan(ax, ay, bx, by);
  const dx = Math.abs(bx - ax);
  const dy = Math.abs(by - ay);
  const diag = Math.min(dx, dy);
  return diag * Math.SQRT2 + Math.abs(dx - dy);
}

export function stepCost(map, from, to, opts = {}) {
  const base = map.costAt(to.x, to.y, opts);
  if (!Number.isFinite(base)) return Infinity;
  const diagonal = from.x !== to.x && from.y !== to.y;
  let cost = base * (diagonal ? Math.SQRT2 : 1);
  if (opts.doorPenalty && map.get(to.x, to.y) === Tile.DOOR) {
    cost += opts.doorPenalty;
  }
  if (opts.crowd) {
    const crowdCost = opts.crowd.get(keyOf(to.x, to.y));
    if (crowdCost) cost += crowdCost;
  }
  return cost;
}

export function findPath(map, start, goal, opts = {}) {
  const diagonal = opts.diagonal !== false;
  const maxExpansions = opts.maxExpansions ?? map.width * map.height * 2;
  const goalCell = map.isWalkable(goal.x, goal.y, opts)
    ? { x: goal.x, y: goal.y }
    : map.nearestWalkable(goal, opts.goalSnapRadius ?? 3, opts);
  if (!goalCell) return null;
  if (!map.isWalkable(start.x, start.y, opts)) {
    const snapped = map.nearestWalkable(start, 3, opts);
    if (!snapped) return null;
    start = snapped;
  }
  if (start.x === goalCell.x && start.y === goalCell.y) {
    return { cells: [{ x: start.x, y: start.y }], cost: 0, expansions: 0, goal: goalCell };
  }

  const open = new BinaryHeap((a, b) => (a.f - b.f) || (a.h - b.h));
  const gScore = new Map();
  const cameFrom = new Map();
  const closed = new Set();
  const startKey = keyOf(start.x, start.y);
  gScore.set(startKey, 0);
  const startH = heuristic(start.x, start.y, goalCell.x, goalCell.y, diagonal);
  open.push({ x: start.x, y: start.y, g: 0, h: startH, f: startH });
  let expansions = 0;

  while (open.size > 0) {
    const current = open.pop();
    const currentKey = keyOf(current.x, current.y);
    if (closed.has(currentKey)) continue;
    if (current.g > (gScore.get(currentKey) ?? Infinity)) continue;
    closed.add(currentKey);
    expansions += 1;
    if (expansions > maxExpansions) return null;

    if (current.x === goalCell.x && current.y === goalCell.y) {
      const cells = reconstruct(cameFrom, current);
      return { cells, cost: current.g, expansions, goal: goalCell };
    }

    for (const n of map.walkableNeighbors(current.x, current.y, { ...opts, diagonal })) {
      const nKey = keyOf(n.x, n.y);
      if (closed.has(nKey)) continue;
      const tentative = current.g + stepCost(map, current, n, opts);
      if (tentative < (gScore.get(nKey) ?? Infinity)) {
        gScore.set(nKey, tentative);
        cameFrom.set(nKey, { x: current.x, y: current.y });
        const h = heuristic(n.x, n.y, goalCell.x, goalCell.y, diagonal);
        const weight = opts.heuristicWeight ?? 1;
        open.push({ x: n.x, y: n.y, g: tentative, h, f: tentative + h * weight });
      }
    }
  }
  return null;
}

function reconstruct(cameFrom, end) {
  const cells = [{ x: end.x, y: end.y }];
  let cursor = end;
  for (;;) {
    const prev = cameFrom.get(keyOf(cursor.x, cursor.y));
    if (!prev) break;
    cells.push({ x: prev.x, y: prev.y });
    cursor = prev;
  }
  cells.reverse();
  return cells;
}

export function pathCost(map, cells, opts = {}) {
  let total = 0;
  for (let i = 1; i < cells.length; i += 1) {
    total += stepCost(map, cells[i - 1], cells[i], opts);
  }
  return total;
}

export function validatePath(map, cells, opts = {}) {
  if (!cells || cells.length === 0) return { ok: false, reason: 'empty' };
  for (let i = 0; i < cells.length; i += 1) {
    const cell = cells[i];
    if (!map.isWalkable(cell.x, cell.y, opts)) {
      return { ok: false, reason: 'blocked', index: i };
    }
    if (i > 0) {
      const prev = cells[i - 1];
      if (chebyshev(prev.x, prev.y, cell.x, cell.y) > 1) {
        return { ok: false, reason: 'gap', index: i };
      }
    }
  }
  return { ok: true, reason: null };
}

export function simplifyCollinear(cells) {
  if (cells.length <= 2) return [...cells];
  const out = [cells[0]];
  for (let i = 1; i < cells.length - 1; i += 1) {
    const prev = out[out.length - 1];
    const current = cells[i];
    const next = cells[i + 1];
    const d1x = Math.sign(current.x - prev.x);
    const d1y = Math.sign(current.y - prev.y);
    const d2x = Math.sign(next.x - current.x);
    const d2y = Math.sign(next.y - current.y);
    if (d1x !== d2x || d1y !== d2y) out.push(current);
  }
  out.push(cells[cells.length - 1]);
  return out;
}

export function smoothPath(map, cells, opts = {}) {
  // Greedy string-pulling: from each anchor jump to the furthest cell
  // reachable by a straight walkable line (sampled densely).
  if (!cells || cells.length <= 2) return cells ? [...cells] : [];
  const out = [cells[0]];
  let anchor = 0;
  while (anchor < cells.length - 1) {
    let furthest = anchor + 1;
    for (let probe = cells.length - 1; probe > anchor + 1; probe -= 1) {
      if (straightWalkable(map, cells[anchor], cells[probe], opts)) {
        furthest = probe;
        break;
      }
    }
    out.push(cells[furthest]);
    anchor = furthest;
  }
  return out;
}

export function straightWalkable(map, a, b, opts = {}) {
  const steps = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) * 4;
  if (steps === 0) return map.isWalkable(a.x, a.y, opts);
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const x = Math.round(a.x + (b.x - a.x) * t);
    const y = Math.round(a.y + (b.y - a.y) * t);
    if (!map.isWalkable(x, y, opts)) return false;
  }
  return true;
}

export function expandWaypoints(waypoints) {
  // Turn smoothed waypoints back into unit steps for tile movement.
  if (waypoints.length === 0) return [];
  const cells = [{ ...waypoints[0] }];
  for (let i = 1; i < waypoints.length; i += 1) {
    let { x, y } = waypoints[i - 1];
    const target = waypoints[i];
    let guard = 0;
    while ((x !== target.x || y !== target.y) && guard < 10000) {
      x += Math.sign(target.x - x);
      y += Math.sign(target.y - y);
      cells.push({ x, y });
      guard += 1;
    }
  }
  return cells;
}

export class PathCache {
  constructor(capacity = 256) {
    this.capacity = capacity;
    this.entries = new Map();
    this.hits = 0;
    this.misses = 0;
    this.invalidations = 0;
  }

  cacheKey(map, start, goal, opts) {
    const flags = [
      opts.diagonal === false ? '4' : '8',
      opts.avoidDoors ? 'ad' : '',
      opts.preferPaths ? 'pp' : '',
      opts.doorPenalty ?? 0,
    ].join('|');
    return `${map.version}:${start.x},${start.y}->${goal.x},${goal.y}:${flags}`;
  }

  find(map, start, goal, opts = {}) {
    const key = this.cacheKey(map, start, goal, opts);
    const cached = this.entries.get(key);
    if (cached !== undefined) {
      this.hits += 1;
      this.entries.delete(key);
      this.entries.set(key, cached);
      return cached === null ? null : cloneResult(cached);
    }
    this.misses += 1;
    const result = findPath(map, start, goal, opts);
    this.entries.set(key, result === null ? null : cloneResult(result));
    while (this.entries.size > this.capacity) {
      const oldest = this.entries.keys().next().value;
      this.entries.delete(oldest);
    }
    return result;
  }

  invalidate() {
    this.invalidations += 1;
    this.entries.clear();
  }

  stats() {
    const total = this.hits + this.misses;
    return {
      size: this.entries.size,
      hits: this.hits,
      misses: this.misses,
      invalidations: this.invalidations,
      hitRate: total === 0 ? 0 : this.hits / total,
    };
  }
}

function cloneResult(result) {
  return {
    cells: result.cells.map((cell) => ({ ...cell })),
    cost: result.cost,
    expansions: result.expansions,
    goal: { ...result.goal },
  };
}

export class PathFollower {
  constructor(cells = []) {
    this.setPath(cells);
    this.progress = 0;
  }

  setPath(cells) {
    this.cells = cells ? cells.map((cell) => ({ ...cell })) : [];
    this.index = this.cells.length > 1 ? 1 : 0;
    this.progress = 0;
  }

  get done() {
    return this.index >= this.cells.length;
  }

  get target() {
    return this.done ? null : this.cells[this.index];
  }

  get remaining() {
    return Math.max(0, this.cells.length - this.index);
  }

  advance(map, position, speed, opts = {}) {
    // Moves `position` (mutated) up to `speed` tiles; returns tiles moved.
    // If the next cell became blocked, stops and flags replanning.
    let budget = speed;
    let moved = 0;
    this.blocked = false;
    while (budget > 0 && !this.done) {
      const target = this.cells[this.index];
      if (!map.isWalkable(target.x, target.y, opts)) {
        this.blocked = true;
        break;
      }
      const dx = target.x - position.x;
      const dy = target.y - position.y;
      const dist = Math.hypot(dx, dy);
      if (dist <= budget) {
        position.x = target.x;
        position.y = target.y;
        budget -= dist;
        moved += dist;
        this.index += 1;
      } else {
        position.x += (dx / dist) * budget;
        position.y += (dy / dist) * budget;
        moved += budget;
        budget = 0;
      }
    }
    return moved;
  }

  needsReplan(map, opts = {}) {
    if (this.done) return false;
    const target = this.cells[this.index];
    return !map.isWalkable(target.x, target.y, opts);
  }

  remainingCost(map, opts = {}) {
    if (this.done) return 0;
    return pathCost(map, this.cells.slice(Math.max(0, this.index - 1)), opts);
  }
}

export function findPathToNearest(map, start, targets, opts = {}) {
  let best = null;
  for (const target of targets) {
    const result = findPath(map, start, target, opts);
    if (result && (!best || result.cost < best.cost)) {
      best = { ...result, target };
    }
  }
  return best;
}

export function crowdMap(positions, radius = 1) {
  const crowd = new Map();
  for (const pos of positions) {
    for (let dy = -radius; dy <= radius; dy += 1) {
      for (let dx = -radius; dx <= radius; dx += 1) {
        const key = keyOf(Math.round(pos.x) + dx, Math.round(pos.y) + dy);
        const weight = dx === 0 && dy === 0 ? 1.2 : 0.35;
        crowd.set(key, (crowd.get(key) ?? 0) + weight);
      }
    }
  }
  return crowd;
}
