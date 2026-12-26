import { MinHeap } from "./goap-planner.mjs";
export class Grid {
  constructor(width, height, options = {}) {
    if (width <= 0 || height <= 0) throw new TypeError("grid dimensions must be positive");
    this.width = width;
    this.height = height;
    this.blocked = new Set();
    this.costs = new Map();
    this.defaultCost = options.defaultCost ?? 1;
    for (const cell of options.blocked ?? []) this.block(cell.x, cell.y);
    for (const [key, cost] of Object.entries(options.costs ?? {})) this.costs.set(key, cost);
  }
  static fromRows(rows, options = {}) {
    const height = rows.length;
    const width = Math.max(...rows.map((r) => r.length));
    const grid = new Grid(width, height, options);
    const wallChars = new Set(options.wallChars ?? ["#", "X"]);
    const costChars = options.costChars ?? { "~": 3, ",": 2, "^": 5 };
    rows.forEach((row, y) => {
      [...row].forEach((ch, x) => {
        if (wallChars.has(ch)) grid.block(x, y);
        else if (Object.hasOwn(costChars, ch)) grid.setCost(x, y, costChars[ch]);
      });
    });
    return grid;
  }
  key(x, y) { return `${x},${y}`; }
  inBounds(x, y) { return x >= 0 && y >= 0 && x < this.width && y < this.height; }
  block(x, y) { if (this.inBounds(x, y)) this.blocked.add(this.key(x, y)); return this; }
  unblock(x, y) { this.blocked.delete(this.key(x, y)); return this; }
  isBlocked(x, y) { return !this.inBounds(x, y) || this.blocked.has(this.key(x, y)); }
  setCost(x, y, cost) { this.costs.set(this.key(x, y), cost); return this; }
  costAt(x, y) { return this.costs.get(this.key(x, y)) ?? this.defaultCost; }
  neighbors(x, y, diagonal = false) {
    const dirs = diagonal
      ? [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
      : [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const out = [];
    for (const [dx, dy] of dirs) {
      const nx = x + dx;
      const ny = y + dy;
      if (this.isBlocked(nx, ny)) continue;
      if (dx !== 0 && dy !== 0 && (this.isBlocked(x + dx, y) || this.isBlocked(x, y + dy))) continue;
      const step = dx !== 0 && dy !== 0 ? Math.SQRT2 : 1;
      out.push({ x: nx, y: ny, cost: step * this.costAt(nx, ny) });
    }
    return out;
  }
  clone() {
    const copy = new Grid(this.width, this.height, { defaultCost: this.defaultCost });
    copy.blocked = new Set(this.blocked);
    copy.costs = new Map(this.costs);
    return copy;
  }
  toRows(path = []) {
    const pathSet = new Set(path.map((p) => this.key(p.x, p.y)));
    const rows = [];
    for (let y = 0; y < this.height; y++) {
      let row = "";
      for (let x = 0; x < this.width; x++) {
        if (pathSet.has(this.key(x, y))) row += "*";
        else if (this.blocked.has(this.key(x, y))) row += "#";
        else row += this.costAt(x, y) > 1 ? "~" : ".";
      }
      rows.push(row);
    }
    return rows;
  }
}
export function manhattan(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}
export function euclidean(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
export function octile(a, b) {
  const dx = Math.abs(a.x - b.x);
  const dy = Math.abs(a.y - b.y);
  return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
}
export function chebyshev(a, b) {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}
const HEURISTICS = { manhattan, euclidean, octile, chebyshev };
export function findPath(grid, start, goal, options = {}) {
  const diagonal = options.diagonal ?? false;
  const heuristicName = options.heuristic ?? (diagonal ? "octile" : "manhattan");
  const heuristic = typeof heuristicName === "function" ? heuristicName : HEURISTICS[heuristicName];
  if (!heuristic) throw new Error(`unknown heuristic ${heuristicName}`);
  if (grid.isBlocked(start.x, start.y) || grid.isBlocked(goal.x, goal.y)) return null;
  const open = new MinHeap((a, b) => a.f - b.f || a.h - b.h);
  const cameFrom = new Map();
  const gScore = new Map();
  const startKey = grid.key(start.x, start.y);
  gScore.set(startKey, 0);
  const startNode = { x: start.x, y: start.y, g: 0, h: heuristic(start, goal), f: 0 };
  startNode.f = startNode.h;
  open.push(startNode);
  const closed = new Set();
  let expanded = 0;
  while (open.size) {
    const current = open.pop();
    const curKey = grid.key(current.x, current.y);
    if (closed.has(curKey)) continue;
    closed.add(curKey);
    expanded += 1;
    if (current.x === goal.x && current.y === goal.y) {
      const path = reconstructPath(cameFrom, current, grid);
      return { path, cost: current.g, expanded, smoothed: options.smooth ? smoothPath(grid, path) : null };
    }
    for (const neighbor of grid.neighbors(current.x, current.y, diagonal)) {
      const nKey = grid.key(neighbor.x, neighbor.y);
      if (closed.has(nKey)) continue;
      const tentative = current.g + neighbor.cost;
      if (gScore.has(nKey) && gScore.get(nKey) <= tentative) continue;
      gScore.set(nKey, tentative);
      cameFrom.set(nKey, curKey);
      const h = heuristic(neighbor, goal);
      open.push({ x: neighbor.x, y: neighbor.y, g: tentative, h, f: tentative + h });
    }
  }
  return null;
}
function reconstructPath(cameFrom, endNode, grid) {
  const path = [{ x: endNode.x, y: endNode.y }];
  let key = grid.key(endNode.x, endNode.y);
  while (cameFrom.has(key)) {
    key = cameFrom.get(key);
    const [x, y] = key.split(",").map(Number);
    path.unshift({ x, y });
  }
  return path;
}
export function lineOfSight(grid, a, b) {
  let x0 = a.x;
  let y0 = a.y;
  const x1 = b.x;
  const y1 = b.y;
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  for (;;) {
    if (grid.isBlocked(x0, y0)) return false;
    if (x0 === x1 && y0 === y1) return true;
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; x0 += sx; }
    if (e2 < dx) { err += dx; y0 += sy; }
  }
}
export function smoothPath(grid, path) {
  if (!path || path.length <= 2) return path ? [...path] : [];
  const out = [path[0]];
  let anchor = 0;
  for (let i = 2; i < path.length; i++) {
    if (!lineOfSight(grid, path[anchor], path[i])) {
      out.push(path[i - 1]);
      anchor = i - 1;
    }
  }
  out.push(path[path.length - 1]);
  return out;
}
export function pathLength(path) {
  let total = 0;
  for (let i = 1; i < path.length; i++) total += euclidean(path[i - 1], path[i]);
  return total;
}
export function compressPath(path) {
  if (path.length <= 2) return [...path];
  const out = [path[0]];
  for (let i = 1; i < path.length - 1; i++) {
    const prev = path[i - 1];
    const cur = path[i];
    const next = path[i + 1];
    const d1 = [Math.sign(cur.x - prev.x), Math.sign(cur.y - prev.y)];
    const d2 = [Math.sign(next.x - cur.x), Math.sign(next.y - cur.y)];
    if (d1[0] !== d2[0] || d1[1] !== d2[1]) out.push(cur);
  }
  out.push(path[path.length - 1]);
  return out;
}
export function floodFill(grid, start, maxCost = Infinity) {
  const dist = new Map();
  if (grid.isBlocked(start.x, start.y)) return dist;
  const open = new MinHeap((a, b) => a.g - b.g);
  dist.set(grid.key(start.x, start.y), 0);
  open.push({ x: start.x, y: start.y, g: 0 });
  const closed = new Set();
  while (open.size) {
    const cur = open.pop();
    const key = grid.key(cur.x, cur.y);
    if (closed.has(key)) continue;
    closed.add(key);
    for (const n of grid.neighbors(cur.x, cur.y, false)) {
      const g = cur.g + n.cost;
      if (g > maxCost) continue;
      const nKey = grid.key(n.x, n.y);
      if (dist.has(nKey) && dist.get(nKey) <= g) continue;
      dist.set(nKey, g);
      open.push({ x: n.x, y: n.y, g });
    }
  }
  return dist;
}
export function nearestReachable(grid, start, targets) {
  const dist = floodFill(grid, start);
  let best = null;
  for (const t of targets) {
    const d = dist.get(grid.key(t.x, t.y));
    if (d === undefined) continue;
    if (!best || d < best.distance) best = { target: t, distance: d };
  }
  return best;
}
export class PathFollower {
  constructor(path = [], options = {}) {
    this.path = path;
    this.index = 0;
    this.speed = options.speed ?? 1;
    this.position = path.length ? { ...path[0] } : { x: 0, y: 0 };
    this.arrivalRadius = options.arrivalRadius ?? 0.1;
  }
  get done() {
    return this.index >= this.path.length;
  }
  currentTarget() {
    return this.done ? null : this.path[this.index];
  }
  advance(dt = 1) {
    let remaining = this.speed * dt;
    while (remaining > 0 && !this.done) {
      const target = this.path[this.index];
      const dist = euclidean(this.position, target);
      if (dist <= Math.max(this.arrivalRadius, remaining)) {
        this.position = { ...target };
        remaining -= dist;
        this.index += 1;
      } else {
        const ratio = remaining / dist;
        this.position = {
          x: this.position.x + (target.x - this.position.x) * ratio,
          y: this.position.y + (target.y - this.position.y) * ratio,
        };
        remaining = 0;
      }
    }
    return { position: { ...this.position }, done: this.done, target: this.currentTarget() };
  }
  remainingDistance() {
    if (this.done) return 0;
    let total = euclidean(this.position, this.path[this.index]);
    for (let i = this.index + 1; i < this.path.length; i++) total += euclidean(this.path[i - 1], this.path[i]);
    return total;
  }
  reset(path) {
    if (path) this.path = path;
    this.index = 0;
    this.position = this.path.length ? { ...this.path[0] } : { x: 0, y: 0 };
    return this;
  }
}
export class FlowField {
  constructor(grid, goal) {
    this.grid = grid;
    this.goal = goal;
    this.distances = floodFill(grid, goal);
  }
  directionAt(x, y) {
    if (x === this.goal.x && y === this.goal.y) return { x: 0, y: 0 };
    let best = null;
    let bestDist = this.distances.get(this.grid.key(x, y)) ?? Infinity;
    for (const n of this.grid.neighbors(x, y, true)) {
      const d = this.distances.get(this.grid.key(n.x, n.y));
      if (d !== undefined && d < bestDist) { bestDist = d; best = n; }
    }
    if (!best) return null;
    return { x: Math.sign(best.x - x), y: Math.sign(best.y - y), next: { x: best.x, y: best.y } };
  }
  distanceAt(x, y) {
    return this.distances.get(this.grid.key(x, y)) ?? Infinity;
  }
}
