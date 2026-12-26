// Tile grid: terrain, movement cost, resources, occupancy, LOS.
import { Rng, clamp } from './rng.mjs';
export const TILE = { GRASS: 0, FOREST: 1, WATER: 2, MOUNTAIN: 3, ROAD: 4, SAND: 5, BRIDGE: 6, CLIFF: 7 };
export const TILE_COST = { 0: 1, 1: 2.2, 2: Infinity, 3: Infinity, 4: 0.6, 5: 1.4, 6: 0.8, 7: Infinity };
export const TILE_HEIGHT = { 0: 0, 1: 0, 2: -1, 3: 3, 4: 0, 5: 0, 6: 0, 7: 2 };
export const TILE_BLOCKS_SIGHT = { 1: true, 3: true, 7: true };
const DIRS8 = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
export class Grid {
  constructor(w = 64, h = 64, fill = TILE.GRASS) {
    this.w = w; this.h = h;
    this.tiles = new Uint8Array(w * h).fill(fill);
    this.occupied = new Int32Array(w * h).fill(-1); // building id or -1
    this.resourceNodes = []; // {id,x,y,kind,amount,maxAmount}
    this._nextNode = 1;
  }
  idx(x, y) { return y * this.w + x; }
  inBounds(x, y) { return x >= 0 && y >= 0 && x < this.w && y < this.h; }
  get(x, y) { return this.inBounds(x, y) ? this.tiles[this.idx(x, y)] : TILE.MOUNTAIN; }
  set(x, y, t) { if (this.inBounds(x, y)) this.tiles[this.idx(x, y)] = t; }
  cost(x, y) { return TILE_COST[this.get(x, y)]; }
  height(x, y) { return TILE_HEIGHT[this.get(x, y)] || 0; }
  passable(x, y, ignoreOccupied = false) {
    if (!this.inBounds(x, y)) return false;
    if (!isFinite(this.cost(x, y))) return false;
    if (!ignoreOccupied && this.occupied[this.idx(x, y)] !== -1) return false;
    return true;
  }
  passableWorld(wx, wy) { return this.passable(Math.floor(wx), Math.floor(wy)); }
  fillRect(x0, y0, x1, y1, t) {
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++)
      for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) this.set(x, y, t);
  }
  fillCircle(cx, cy, r, t) {
    for (let y = Math.floor(cy - r); y <= cy + r; y++)
      for (let x = Math.floor(cx - r); x <= cx + r; x++)
        if (Math.hypot(x - cx, y - cy) <= r) this.set(x, y, t);
  }
  neighbors(x, y, diagonal = true) {
    const out = [];
    const dirs = diagonal ? DIRS8 : DIRS8.slice(0, 4);
    for (const [dx, dy] of dirs) {
      const nx = x + dx, ny = y + dy;
      if (!this.passable(nx, ny)) continue;
      if (dx && dy && (!this.passable(x + dx, y) || !this.passable(x, y + dy))) continue; // no corner cut
      out.push({ x: nx, y: ny, cost: this.cost(nx, ny) * Math.hypot(dx, dy) });
    }
    return out;
  }
  addResource(x, y, kind, amount) {
    const node = { id: this._nextNode++, x, y, kind, amount, maxAmount: amount };
    this.resourceNodes.push(node);
    return node;
  }
  nearestResource(x, y, kind, minAmount = 1) {
    let best = null, bd = Infinity;
    for (const n of this.resourceNodes) {
      if (n.kind !== kind || n.amount < minAmount) continue;
      const d = (n.x - x) ** 2 + (n.y - y) ** 2;
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }
  harvestNode(node, amount) {
    const taken = Math.min(amount, node.amount);
    node.amount -= taken;
    return taken;
  }
  pruneResources() { this.resourceNodes = this.resourceNodes.filter(n => n.amount > 0); }
  occupy(x, y, w, h, id) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++)
      if (this.inBounds(i, j)) this.occupied[this.idx(i, j)] = id;
  }
  vacate(id) { for (let i = 0; i < this.occupied.length; i++) if (this.occupied[i] === id) this.occupied[i] = -1; }
  canPlace(x, y, w, h) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) {
      if (!this.inBounds(i, j)) return false;
      const t = this.get(i, j);
      if (t === TILE.WATER || t === TILE.MOUNTAIN || t === TILE.CLIFF) return false;
      if (this.occupied[this.idx(i, j)] !== -1) return false;
    }
    return true;
  }
  findPlacement(cx, cy, w, h, maxR = 12) {
    if (this.canPlace(cx, cy, w, h)) return { x: cx, y: cy };
    for (let r = 1; r <= maxR; r++)
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        if (this.canPlace(cx + dx, cy + dy, w, h)) return { x: cx + dx, y: cy + dy };
      }
    return null;
  }
  lineOfSight(ax, ay, bx, by) {
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) * 2));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const x = Math.floor(ax + (bx - ax) * t), y = Math.floor(ay + (by - ay) * t);
      if (TILE_BLOCKS_SIGHT[this.get(x, y)]) {
        // endpoints in forest can see out one tile
        if (Math.hypot(x + 0.5 - ax, y + 0.5 - ay) > 1.2) return false;
      }
    }
    return true;
  }
  nearestPassable(x, y, maxR = 16) {
    x = clamp(Math.floor(x), 0, this.w - 1); y = clamp(Math.floor(y), 0, this.h - 1);
    if (this.passable(x, y)) return { x, y };
    for (let r = 1; r <= maxR; r++)
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        if (this.passable(x + dx, y + dy)) return { x: x + dx, y: y + dy };
      }
    return null;
  }
  countTile(t) { let n = 0; for (const v of this.tiles) if (v === t) n++; return n; }
  serialize() {
    return { w: this.w, h: this.h, tiles: [...this.tiles], nodes: this.resourceNodes.map(n => ({ ...n })) };
  }
  static deserialize(o) {
    const g = new Grid(o.w, o.h);
    g.tiles.set(o.tiles);
    g.resourceNodes = o.nodes.map(n => ({ ...n }));
    g._nextNode = g.resourceNodes.reduce((m, n) => Math.max(m, n.id), 0) + 1;
    return g;
  }
  clone() { return Grid.deserialize(this.serialize()); }
  ascii() {
    const ch = ['.', 'T', '~', '^', '=', ':', '#', '/'];
    let s = '';
    for (let y = 0; y < this.h; y++) { for (let x = 0; x < this.w; x++) s += ch[this.get(x, y)]; s += '\n'; }
    return s;
  }
}
// Procedural maps, symmetric for fairness when requested.
export function generateMap(seed = 1, w = 64, h = 64, style = 'plain') {
  const rng = new Rng(seed);
  const g = new Grid(w, h);
  const clear = (cx, cy, r) => g.fillCircle(cx, cy, r, TILE.GRASS);
  if (style === 'river') {
    const mid = Math.floor(w / 2);
    for (let y = 0; y < h; y++) {
      const cx = mid + Math.round(Math.sin(y / 7) * 3);
      g.fillRect(cx - 1, y, cx + 1, y, TILE.WATER);
    }
    for (const by of [Math.floor(h * 0.25), Math.floor(h * 0.5), Math.floor(h * 0.75)])
      g.fillRect(mid - 5, by, mid + 5, by + 1, TILE.BRIDGE);
  }
  if (style === 'choke') {
    const mid = Math.floor(w / 2);
    g.fillRect(mid - 1, 0, mid + 1, h - 1, TILE.MOUNTAIN);
    g.fillRect(mid - 1, Math.floor(h / 2) - 2, mid + 1, Math.floor(h / 2) + 2, TILE.GRASS);
    g.fillRect(mid - 1, 4, mid + 1, 6, TILE.GRASS);
  }
  const forests = style === 'forest' ? 26 : 12;
  for (let i = 0; i < forests; i++) {
    const cx = rng.int(4, w - 5), cy = rng.int(4, h - 5), r = rng.range(2, 5);
    g.fillCircle(cx, cy, r, TILE.FOREST);
    g.fillCircle(w - 1 - cx, h - 1 - cy, r, TILE.FOREST); // rotational symmetry
  }
  for (let i = 0; i < 6; i++) {
    const cx = rng.int(6, w - 7), cy = rng.int(6, h - 7);
    if (Math.abs(cx - w / 2) < 6) continue;
    g.fillCircle(cx, cy, rng.range(1.5, 3), TILE.MOUNTAIN);
    g.fillCircle(w - 1 - cx, h - 1 - cy, 2, TILE.MOUNTAIN);
  }
  const starts = [{ x: 8, y: 8 }, { x: w - 9, y: h - 9 }];
  for (const s of starts) {
    clear(s.x, s.y, 7);
    for (let i = 0; i < 6; i++) g.addResource(s.x + 5, s.y - 3 + i, 'gold', 1500);
    for (let i = 0; i < 8; i++) g.addResource(s.x - 3 + i, s.y + 5, 'wood', 800);
    g.set(s.x - 3, s.y + 5, TILE.FOREST);
  }
  // neutral expansions
  for (const [ex, ey] of [[w - 9, 8], [8, h - 9], [Math.floor(w / 2), 6], [Math.floor(w / 2), h - 7]]) {
    clear(ex, ey, 4);
    for (let i = 0; i < 5; i++) g.addResource(ex + 3, ey - 2 + i, 'gold', 1200);
  }
  g.startPositions = starts;
  return g;
}
export function floodFillReachable(grid, sx, sy) {
  const seen = new Uint8Array(grid.w * grid.h);
  const start = grid.nearestPassable(sx, sy);
  if (!start) return seen;
  const q = [start]; seen[grid.idx(start.x, start.y)] = 1;
  while (q.length) {
    const c = q.pop();
    for (const n of grid.neighbors(c.x, c.y, false)) {
      const i = grid.idx(n.x, n.y);
      if (!seen[i]) { seen[i] = 1; q.push(n); }
    }
  }
  return seen;
}
export function mapFairness(grid) {
  const [a, b] = grid.startPositions || [{ x: 8, y: 8 }, { x: grid.w - 9, y: grid.h - 9 }];
  const goldNear = s => grid.resourceNodes.filter(n => n.kind === 'gold' && Math.hypot(n.x - s.x, n.y - s.y) < 10)
    .reduce((sum, n) => sum + n.amount, 0);
  const reach = floodFillReachable(grid, a.x, a.y);
  return {
    goldA: goldNear(a), goldB: goldNear(b),
    connected: !!reach[grid.idx(b.x, b.y)],
    passableFraction: reach.reduce((s, v) => s + v, 0) / (grid.w * grid.h),
  };
}
