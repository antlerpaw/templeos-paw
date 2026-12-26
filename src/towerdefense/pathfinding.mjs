import { CELL } from "./grid.mjs";
class MinHeap {
  constructor() {
    this.items = [];
    this.prio = [];
  }
  get size() {
    return this.items.length;
  }
  push(item, priority) {
    this.items.push(item);
    this.prio.push(priority);
    let i = this.items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.prio[parent] <= this.prio[i]) break;
      this.swap(i, parent);
      i = parent;
    }
  }
  pop() {
    const top = this.items[0];
    const last = this.items.pop();
    const lastP = this.prio.pop();
    if (this.items.length) {
      this.items[0] = last;
      this.prio[0] = lastP;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let smallest = i;
        if (l < this.items.length && this.prio[l] < this.prio[smallest]) smallest = l;
        if (r < this.items.length && this.prio[r] < this.prio[smallest]) smallest = r;
        if (smallest === i) break;
        this.swap(i, smallest);
        i = smallest;
      }
    }
    return top;
  }
  swap(a, b) {
    const ti = this.items[a]; this.items[a] = this.items[b]; this.items[b] = ti;
    const tp = this.prio[a]; this.prio[a] = this.prio[b]; this.prio[b] = tp;
  }
}
function heuristic(ax, ay, bx, by, diagonal) {
  const dx = Math.abs(bx - ax);
  const dy = Math.abs(by - ay);
  if (diagonal) return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
  return dx + dy;
}
export function findPath(grid, start, goal, options = {}) {
  const diagonal = !!options.diagonal;
  if (!grid.inBounds(start.x, start.y) || !grid.inBounds(goal.x, goal.y)) return null;
  if (!grid.isWalkable(goal.x, goal.y)) return null;
  if (start.x === goal.x && start.y === goal.y) return [{ x: start.x, y: start.y }];
  const w = grid.width;
  const gScore = new Float64Array(w * grid.height).fill(Infinity);
  const cameFrom = new Int32Array(w * grid.height).fill(-1);
  const closed = new Uint8Array(w * grid.height);
  const open = new MinHeap();
  const startIdx = start.y * w + start.x;
  gScore[startIdx] = 0;
  open.push(startIdx, heuristic(start.x, start.y, goal.x, goal.y, diagonal));
  let expansions = 0;
  while (open.size) {
    const cur = open.pop();
    if (closed[cur]) continue;
    closed[cur] = 1;
    expansions++;
    const cx = cur % w;
    const cy = Math.floor(cur / w);
    if (cx === goal.x && cy === goal.y) {
      const path = [];
      let node = cur;
      while (node !== -1) {
        path.push({ x: node % w, y: Math.floor(node / w) });
        node = cameFrom[node];
      }
      path.reverse();
      if (options.stats) options.stats.expansions = expansions;
      return options.smooth ? smoothPath(grid, path) : path;
    }
    for (const n of grid.neighbors(cx, cy, diagonal)) {
      const nIdx = n.y * w + n.x;
      if (closed[nIdx]) continue;
      const tentative = gScore[cur] + n.cost;
      if (tentative < gScore[nIdx]) {
        gScore[nIdx] = tentative;
        cameFrom[nIdx] = cur;
        open.push(nIdx, tentative + heuristic(n.x, n.y, goal.x, goal.y, diagonal));
      }
    }
  }
  if (options.stats) options.stats.expansions = expansions;
  return null;
}
export function hasPath(grid, start, goal) {
  return findPath(grid, start, goal) !== null;
}
export function bfsDistances(grid, goal) {
  const w = grid.width;
  const dist = new Int32Array(w * grid.height).fill(-1);
  const queue = [goal.y * w + goal.x];
  dist[queue[0]] = 0;
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const cx = cur % w;
    const cy = Math.floor(cur / w);
    for (const n of grid.neighbors(cx, cy, false)) {
      const nIdx = n.y * w + n.x;
      if (dist[nIdx] === -1) {
        dist[nIdx] = dist[cur] + 1;
        queue.push(nIdx);
      }
    }
  }
  return dist;
}
export function flowField(grid, goal) {
  const dist = bfsDistances(grid, goal);
  const w = grid.width;
  const dirs = new Array(w * grid.height).fill(null);
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (dist[idx] <= 0) continue;
      let best = null;
      let bestDist = dist[idx];
      for (const n of grid.neighbors(x, y, false)) {
        const d = dist[n.y * w + n.x];
        if (d >= 0 && d < bestDist) {
          bestDist = d;
          best = { x: n.x - x, y: n.y - y };
        }
      }
      dirs[idx] = best;
    }
  }
  return { dist, dirs, width: w, height: grid.height };
}
export function pathFromFlow(field, start, maxSteps = 10000) {
  const path = [{ x: start.x, y: start.y }];
  let cur = { ...start };
  for (let i = 0; i < maxSteps; i++) {
    const dir = field.dirs[cur.y * field.width + cur.x];
    if (!dir) break;
    cur = { x: cur.x + dir.x, y: cur.y + dir.y };
    path.push({ ...cur });
  }
  return path;
}
export function lineOfSight(grid, ax, ay, bx, by) {
  const steps = Math.max(Math.abs(bx - ax), Math.abs(by - ay)) * 2;
  if (steps === 0) return true;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const x = Math.round(ax + (bx - ax) * t);
    const y = Math.round(ay + (by - ay) * t);
    const c = grid.get(x, y);
    if (c === CELL.OBSTACLE || c === CELL.TOWER) return false;
  }
  return true;
}
export function smoothPath(grid, path) {
  if (path.length <= 2) return path.slice();
  const out = [path[0]];
  let anchor = 0;
  for (let i = 2; i < path.length; i++) {
    if (!lineOfSight(grid, path[anchor].x, path[anchor].y, path[i].x, path[i].y)) {
      out.push(path[i - 1]);
      anchor = i - 1;
    }
  }
  out.push(path[path.length - 1]);
  return out;
}
export function wouldBlock(grid, x, y, spawn, exit, extraPoints = []) {
  const prev = grid.get(x, y);
  grid.set(x, y, CELL.TOWER);
  let blocked = !hasPath(grid, spawn, exit);
  if (!blocked) {
    for (const p of extraPoints) {
      if (p.x === x && p.y === y) continue;
      if (!grid.isWalkable(p.x, p.y)) continue;
      if (!hasPath(grid, p, exit)) { blocked = true; break; }
    }
  }
  grid.set(x, y, prev);
  return blocked;
}
export function reachableCells(grid, start) {
  const seen = new Set([start.x + "," + start.y]);
  const queue = [start];
  while (queue.length) {
    const cur = queue.shift();
    for (const n of grid.neighbors(cur.x, cur.y, false)) {
      const k = n.x + "," + n.y;
      if (!seen.has(k)) {
        seen.add(k);
        queue.push({ x: n.x, y: n.y });
      }
    }
  }
  return seen;
}
export function chokePoints(grid, spawn, exit) {
  const base = findPath(grid, spawn, exit);
  if (!base) return [];
  const out = [];
  for (const cell of base) {
    if ((cell.x === spawn.x && cell.y === spawn.y) || (cell.x === exit.x && cell.y === exit.y)) continue;
    const prev = grid.get(cell.x, cell.y);
    grid.set(cell.x, cell.y, CELL.TOWER);
    const alt = findPath(grid, spawn, exit);
    grid.set(cell.x, cell.y, prev);
    out.push({ x: cell.x, y: cell.y, altLength: alt ? alt.length : Infinity, critical: !alt });
  }
  return out.sort((a, b) => b.altLength - a.altLength);
}
export function pathWaypoints(path) {
  return path.map((p) => ({ x: p.x + 0.5, y: p.y + 0.5 }));
}
