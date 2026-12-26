// Flow fields: Dijkstra integration field + vector field, plus A* for singles.
// One field steers hundreds of units to a shared goal (Supreme Commander style).
import { clamp, normalize } from './rng.mjs';
class MinHeap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(key, val) {
    this.k.push(key); this.v.push(val);
    let i = this.k.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (this.k[p] <= this.k[i]) break;
      [this.k[p], this.k[i]] = [this.k[i], this.k[p]]; [this.v[p], this.v[i]] = [this.v[i], this.v[p]]; i = p; }
  }
  pop() {
    const top = this.v[0], lk = this.k.pop(), lv = this.v.pop();
    if (this.k.length) {
      this.k[0] = lk; this.v[0] = lv;
      let i = 0;
      for (;;) {
        let l = 2 * i + 1, r = l + 1, m = i;
        if (l < this.k.length && this.k[l] < this.k[m]) m = l;
        if (r < this.k.length && this.k[r] < this.k[m]) m = r;
        if (m === i) break;
        [this.k[m], this.k[i]] = [this.k[i], this.k[m]]; [this.v[m], this.v[i]] = [this.v[i], this.v[m]]; i = m;
      }
    }
    return top;
  }
}
export { MinHeap };
export class FlowField {
  constructor(grid, targets) {
    this.grid = grid;
    this.targets = targets.map(t => grid.nearestPassable(t.x, t.y) || { x: 0, y: 0 });
    this.dist = new Float64Array(grid.w * grid.h).fill(Infinity);
    this.dirX = new Float64Array(grid.w * grid.h);
    this.dirY = new Float64Array(grid.w * grid.h);
    this.compute();
  }
  compute() {
    const { grid, dist } = this;
    const heap = new MinHeap();
    for (const t of this.targets) {
      const i = grid.idx(t.x, t.y);
      if (dist[i] > 0) { dist[i] = 0; heap.push(0, t); }
    }
    while (heap.size) {
      const c = heap.pop();
      const cd = dist[grid.idx(c.x, c.y)];
      for (const n of grid.neighbors(c.x, c.y, true)) {
        const ni = grid.idx(n.x, n.y);
        const nd = cd + n.cost;
        if (nd < dist[ni] - 1e-9) { dist[ni] = nd; heap.push(nd, n); }
      }
    }
    // vector field: steepest descent on integration field, smoothed
    for (let y = 0; y < grid.h; y++) for (let x = 0; x < grid.w; x++) {
      const i = grid.idx(x, y);
      if (!isFinite(dist[i]) || dist[i] === 0) continue;
      let bx = 0, by = 0, best = dist[i];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy;
        if (!grid.inBounds(nx, ny)) continue;
        const nd = dist[grid.idx(nx, ny)];
        if (nd < best) { best = nd; bx = dx; by = dy; }
      }
      const n = normalize(bx, by);
      this.dirX[i] = n.x; this.dirY[i] = n.y;
    }
    return this;
  }
  distanceAt(wx, wy) {
    const x = clamp(Math.floor(wx), 0, this.grid.w - 1), y = clamp(Math.floor(wy), 0, this.grid.h - 1);
    return this.dist[this.grid.idx(x, y)];
  }
  reachable(wx, wy) { return isFinite(this.distanceAt(wx, wy)); }
  // Bilinear sample of direction for smooth steering.
  sample(wx, wy) {
    const gx = clamp(wx - 0.5, 0, this.grid.w - 1.001), gy = clamp(wy - 0.5, 0, this.grid.h - 1.001);
    const x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0;
    let vx = 0, vy = 0;
    for (const [dx, dy, w] of [[0,0,(1-fx)*(1-fy)],[1,0,fx*(1-fy)],[0,1,(1-fx)*fy],[1,1,fx*fy]]) {
      const i = this.grid.idx(Math.min(x0 + dx, this.grid.w - 1), Math.min(y0 + dy, this.grid.h - 1));
      vx += this.dirX[i] * w; vy += this.dirY[i] * w;
    }
    if (Math.hypot(vx, vy) < 1e-6) {
      const t = this.targets[0];
      return normalize(t.x + 0.5 - wx, t.y + 0.5 - wy);
    }
    return normalize(vx, vy);
  }
  // Walk the field to produce a waypoint path (for debugging / single units).
  tracePath(sx, sy, maxSteps = 1000) {
    const path = [{ x: sx, y: sy }];
    let x = sx, y = sy;
    for (let s = 0; s < maxSteps; s++) {
      if (this.distanceAt(x, y) < 1.0) break;
      const d = this.sample(x, y);
      if (!d.x && !d.y) break;
      x += d.x * 0.7; y += d.y * 0.7;
      if (!this.grid.passableWorld(x, y)) {
        const np = this.grid.nearestPassable(x, y, 3);
        if (!np) break;
        x = np.x + 0.5; y = np.y + 0.5;
      }
      path.push({ x, y });
    }
    path.push({ x: this.targets[0].x + 0.5, y: this.targets[0].y + 0.5 });
    return path;
  }
  stats() {
    let reach = 0, max = 0;
    for (const d of this.dist) if (isFinite(d)) { reach++; if (d > max) max = d; }
    return { reachableCells: reach, fraction: reach / this.dist.length, maxDistance: max };
  }
}
export function computeFlowField(grid, targets) {
  return new FlowField(grid, Array.isArray(targets) ? targets : [targets]);
}
// Cache: fields keyed by goal cell + grid version stamp.
export class FlowFieldCache {
  constructor(grid, maxEntries = 32) { this.grid = grid; this.cache = new Map(); this.max = maxEntries; this.version = 0; this.hits = 0; this.misses = 0; }
  invalidate() { this.version++; this.cache.clear(); }
  get(tx, ty) {
    const key = `${Math.floor(tx)},${Math.floor(ty)}@${this.version}`;
    if (this.cache.has(key)) { this.hits++; const f = this.cache.get(key); this.cache.delete(key); this.cache.set(key, f); return f; }
    this.misses++;
    const f = computeFlowField(this.grid, [{ x: tx, y: ty }]);
    this.cache.set(key, f);
    if (this.cache.size > this.max) this.cache.delete(this.cache.keys().next().value);
    return f;
  }
}
// A* for individual precise paths, octile heuristic, string-pulling smoothing.
export function astar(grid, sx, sy, tx, ty) {
  const start = grid.nearestPassable(sx, sy), goal = grid.nearestPassable(tx, ty);
  if (!start || !goal) return null;
  const open = new MinHeap();
  const gScore = new Map(), came = new Map();
  const key = (x, y) => y * grid.w + x;
  const heur = (x, y) => { const dx = Math.abs(x - goal.x), dy = Math.abs(y - goal.y); return Math.max(dx, dy) + 0.4142 * Math.min(dx, dy); };
  gScore.set(key(start.x, start.y), 0);
  open.push(heur(start.x, start.y), start);
  const closed = new Set();
  while (open.size) {
    const c = open.pop(), ck = key(c.x, c.y);
    if (closed.has(ck)) continue;
    closed.add(ck);
    if (c.x === goal.x && c.y === goal.y) {
      const path = []; let cur = c, k = ck;
      while (cur) { path.push({ x: cur.x + 0.5, y: cur.y + 0.5 }); cur = came.get(k); k = cur ? key(cur.x, cur.y) : -1; }
      return path.reverse();
    }
    for (const n of grid.neighbors(c.x, c.y, true)) {
      const nk = key(n.x, n.y);
      const ng = gScore.get(ck) + n.cost;
      if (ng < (gScore.get(nk) ?? Infinity)) {
        gScore.set(nk, ng); came.set(nk, c);
        open.push(ng + heur(n.x, n.y), n);
      }
    }
  }
  return null;
}
export function smoothPath(grid, path) {
  if (!path || path.length <= 2) return path;
  const out = [path[0]];
  let i = 0;
  while (i < path.length - 1) {
    let j = path.length - 1;
    while (j > i + 1 && !lineWalkable(grid, path[i], path[j])) j--;
    out.push(path[j]); i = j;
  }
  return out;
}
export function lineWalkable(grid, a, b) {
  const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 3));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    if (!grid.passableWorld(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)) return false;
  }
  return true;
}
export function pathLength(path) {
  let s = 0;
  for (let i = 1; i < (path || []).length; i++) s += Math.hypot(path[i].x - path[i-1].x, path[i].y - path[i-1].y);
  return s;
}
