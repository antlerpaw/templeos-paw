export const CELL = { EMPTY: 0, OBSTACLE: 1, TOWER: 2, SPAWN: 3, EXIT: 4, HIGH: 5 };
export class Grid {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.cells = new Uint8Array(width * height);
    this.towerAt = new Map();
  }
  idx(x, y) {
    return y * this.width + x;
  }
  inBounds(x, y) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }
  get(x, y) {
    return this.inBounds(x, y) ? this.cells[this.idx(x, y)] : CELL.OBSTACLE;
  }
  set(x, y, value) {
    if (this.inBounds(x, y)) this.cells[this.idx(x, y)] = value;
  }
  key(x, y) {
    return x + "," + y;
  }
  isWalkable(x, y) {
    const c = this.get(x, y);
    return c === CELL.EMPTY || c === CELL.SPAWN || c === CELL.EXIT || c === CELL.HIGH;
  }
  isBuildable(x, y) {
    const c = this.get(x, y);
    return c === CELL.EMPTY || c === CELL.HIGH;
  }
  isHighGround(x, y) {
    return this.get(x, y) === CELL.HIGH;
  }
  placeTowerCell(x, y, towerId) {
    this.set(x, y, CELL.TOWER);
    this.towerAt.set(this.key(x, y), towerId);
  }
  clearTowerCell(x, y, wasHigh = false) {
    this.set(x, y, wasHigh ? CELL.HIGH : CELL.EMPTY);
    this.towerAt.delete(this.key(x, y));
  }
  neighbors(x, y, diagonal = false) {
    const out = [];
    const dirs = diagonal
      ? [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
      : [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const [dx, dy] of dirs) {
      const nx = x + dx;
      const ny = y + dy;
      if (!this.inBounds(nx, ny)) continue;
      if (dx !== 0 && dy !== 0) {
        if (!this.isWalkable(x + dx, y) || !this.isWalkable(x, y + dy)) continue;
      }
      if (this.isWalkable(nx, ny)) out.push({ x: nx, y: ny, cost: dx !== 0 && dy !== 0 ? Math.SQRT2 : 1 });
    }
    return out;
  }
  allCells() {
    const out = [];
    for (let y = 0; y < this.height; y++) for (let x = 0; x < this.width; x++) out.push({ x, y });
    return out;
  }
  buildableCells() {
    return this.allCells().filter((c) => this.isBuildable(c.x, c.y));
  }
  countByType() {
    const counts = {};
    for (const c of this.cells) counts[c] = (counts[c] || 0) + 1;
    return counts;
  }
  clone() {
    const g = new Grid(this.width, this.height);
    g.cells.set(this.cells);
    g.towerAt = new Map(this.towerAt);
    return g;
  }
  serialize() {
    return { width: this.width, height: this.height, cells: Array.from(this.cells), towerAt: [...this.towerAt.entries()] };
  }
  static deserialize(data) {
    const g = new Grid(data.width, data.height);
    g.cells.set(data.cells);
    g.towerAt = new Map(data.towerAt);
    return g;
  }
}
export function gridFromConfig(cfg) {
  const grid = new Grid(cfg.width, cfg.height);
  for (const o of cfg.obstacles) grid.set(o.x, o.y, CELL.OBSTACLE);
  for (const h of cfg.highGround) {
    if (grid.get(h.x, h.y) === CELL.EMPTY) grid.set(h.x, h.y, CELL.HIGH);
  }
  grid.set(cfg.spawn.x, cfg.spawn.y, CELL.SPAWN);
  grid.set(cfg.exit.x, cfg.exit.y, CELL.EXIT);
  return grid;
}
export function cellCenter(x, y) {
  return { x: x + 0.5, y: y + 0.5 };
}
export function worldToCell(wx, wy) {
  return { x: Math.floor(wx), y: Math.floor(wy) };
}
export function cellsInRadius(cx, cy, radius, width, height) {
  const out = [];
  const r = Math.ceil(radius);
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= radius * radius) out.push({ x, y });
    }
  }
  return out;
}
export function ringCells(cx, cy, radius, width, height) {
  const out = [];
  for (let y = cy - radius; y <= cy + radius; y++) {
    for (let x = cx - radius; x <= cx + radius; x++) {
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) === radius) out.push({ x, y });
    }
  }
  return out;
}
export function lineCells(x0, y0, x1, y1) {
  const out = [];
  let x = x0;
  let y = y0;
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    out.push({ x, y });
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x += sx; }
    if (e2 <= dx) { err += dx; y += sy; }
  }
  return out;
}
export function pathLength(path) {
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    total += Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y);
  }
  return total;
}
export function pathCoverageCells(path, radius) {
  const seen = new Set();
  const out = [];
  for (const p of path) {
    const r = Math.ceil(radius);
    for (let y = p.y - r; y <= p.y + r; y++) {
      for (let x = p.x - r; x <= p.x + r; x++) {
        const k = x + "," + y;
        if (seen.has(k)) continue;
        if (Math.hypot(x - p.x, y - p.y) <= radius) {
          seen.add(k);
          out.push({ x, y });
        }
      }
    }
  }
  return out;
}
