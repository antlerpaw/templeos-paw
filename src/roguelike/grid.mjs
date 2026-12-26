export const TILE = Object.freeze({
  WALL: 0,
  FLOOR: 1,
  DOOR_CLOSED: 2,
  DOOR_OPEN: 3,
  STAIRS_DOWN: 4,
  STAIRS_UP: 5,
  WATER: 6,
  LAVA: 7,
  RUBBLE: 8,
  TRAP: 9,
  GRASS: 10,
  ICE: 11,
  BRIDGE: 12,
  SECRET_DOOR: 13,
});
export const TILE_INFO = Object.freeze({
  [TILE.WALL]: { glyph: "#", walkable: false, opaque: true, cost: Infinity, name: "wall" },
  [TILE.FLOOR]: { glyph: ".", walkable: true, opaque: false, cost: 1, name: "floor" },
  [TILE.DOOR_CLOSED]: { glyph: "+", walkable: false, opaque: true, cost: 2, name: "closed door" },
  [TILE.DOOR_OPEN]: { glyph: "'", walkable: true, opaque: false, cost: 1, name: "open door" },
  [TILE.STAIRS_DOWN]: { glyph: ">", walkable: true, opaque: false, cost: 1, name: "stairs down" },
  [TILE.STAIRS_UP]: { glyph: "<", walkable: true, opaque: false, cost: 1, name: "stairs up" },
  [TILE.WATER]: { glyph: "~", walkable: true, opaque: false, cost: 3, name: "water" },
  [TILE.LAVA]: { glyph: "^", walkable: true, opaque: false, cost: 8, name: "lava" },
  [TILE.RUBBLE]: { glyph: ":", walkable: true, opaque: false, cost: 2, name: "rubble" },
  [TILE.TRAP]: { glyph: "^", walkable: true, opaque: false, cost: 1, name: "trap" },
  [TILE.GRASS]: { glyph: '"', walkable: true, opaque: false, cost: 1, name: "grass" },
  [TILE.ICE]: { glyph: "=", walkable: true, opaque: false, cost: 1, name: "ice" },
  [TILE.BRIDGE]: { glyph: "=", walkable: true, opaque: false, cost: 1, name: "bridge" },
  [TILE.SECRET_DOOR]: { glyph: "#", walkable: false, opaque: true, cost: 4, name: "secret door" },
});
export const DIRS4 = Object.freeze([
  { x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 },
]);
export const DIRS8 = Object.freeze([
  { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }, { x: -1, y: 1 },
  { x: -1, y: 0 }, { x: -1, y: -1 }, { x: 0, y: -1 }, { x: 1, y: -1 },
]);
export function key(x, y) {
  return `${x},${y}`;
}
export function parseKey(text) {
  const [x, y] = text.split(",").map(Number);
  return { x, y };
}
export function manhattan(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}
export function chebyshev(a, b) {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}
export function euclidean(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}
export function distanceSquared(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}
export function octile(a, b) {
  const dx = Math.abs(a.x - b.x);
  const dy = Math.abs(a.y - b.y);
  return Math.max(dx, dy) + 0.41421356 * Math.min(dx, dy);
}
export function sign(value) {
  return value > 0 ? 1 : value < 0 ? -1 : 0;
}
export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
export function linePoints(x0, y0, x1, y1) {
  const points = [];
  let dx = Math.abs(x1 - x0);
  let dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  let x = x0;
  let y = y0;
  for (;;) {
    points.push({ x, y });
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x += sx;
    }
    if (e2 < dx) {
      err += dx;
      y += sy;
    }
  }
  return points;
}
export function circlePoints(cx, cy, radius, filled = true) {
  const points = [];
  for (let y = cy - radius; y <= cy + radius; y++) {
    for (let x = cx - radius; x <= cx + radius; x++) {
      const dist = Math.hypot(x - cx, y - cy);
      if (filled ? dist <= radius + 0.5 : Math.abs(dist - radius) < 0.6) {
        points.push({ x, y });
      }
    }
  }
  return points;
}
export function rectPoints(rect) {
  const points = [];
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    for (let x = rect.x; x < rect.x + rect.w; x++) points.push({ x, y });
  }
  return points;
}
export function rectCenter(rect) {
  return {
    x: Math.floor(rect.x + rect.w / 2),
    y: Math.floor(rect.y + rect.h / 2),
  };
}
export function rectsOverlap(a, b, padding = 0) {
  return (
    a.x - padding < b.x + b.w &&
    a.x + a.w + padding > b.x &&
    a.y - padding < b.y + b.h &&
    a.y + a.h + padding > b.y
  );
}
export function rectContains(rect, x, y) {
  return x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;
}
export class Grid {
  constructor(width, height, fill = TILE.WALL) {
    if (width < 1 || height < 1) throw new RangeError("grid size must be positive");
    this.width = width;
    this.height = height;
    this.tiles = new Uint8Array(width * height).fill(fill);
  }
  index(x, y) {
    return y * this.width + x;
  }
  inBounds(x, y) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }
  get(x, y) {
    if (!this.inBounds(x, y)) return TILE.WALL;
    return this.tiles[this.index(x, y)];
  }
  set(x, y, tile) {
    if (!this.inBounds(x, y)) return false;
    this.tiles[this.index(x, y)] = tile;
    return true;
  }
  info(x, y) {
    return TILE_INFO[this.get(x, y)] ?? TILE_INFO[TILE.WALL];
  }
  isWalkable(x, y, options = {}) {
    if (!this.inBounds(x, y)) return false;
    const tile = this.get(x, y);
    if (options.throughDoors && tile === TILE.DOOR_CLOSED) return true;
    if (options.throughSecret && tile === TILE.SECRET_DOOR) return true;
    if (options.avoidHazards && (tile === TILE.LAVA || tile === TILE.TRAP)) return false;
    return TILE_INFO[tile]?.walkable === true;
  }
  isOpaque(x, y) {
    if (!this.inBounds(x, y)) return true;
    return TILE_INFO[this.get(x, y)]?.opaque === true;
  }
  moveCost(x, y) {
    if (!this.inBounds(x, y)) return Infinity;
    return TILE_INFO[this.get(x, y)]?.cost ?? Infinity;
  }
  fill(tile) {
    this.tiles.fill(tile);
    return this;
  }
  fillRect(rect, tile) {
    for (let y = rect.y; y < rect.y + rect.h; y++) {
      for (let x = rect.x; x < rect.x + rect.w; x++) this.set(x, y, tile);
    }
    return this;
  }
  borderRect(rect, tile) {
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      this.set(x, rect.y, tile);
      this.set(x, rect.y + rect.h - 1, tile);
    }
    for (let y = rect.y; y < rect.y + rect.h; y++) {
      this.set(rect.x, y, tile);
      this.set(rect.x + rect.w - 1, y, tile);
    }
    return this;
  }
  carveRoom(rect, tile = TILE.FLOOR) {
    return this.fillRect(rect, tile);
  }
  carveHCorridor(x1, x2, y, tile = TILE.FLOOR) {
    const start = Math.min(x1, x2);
    const end = Math.max(x1, x2);
    for (let x = start; x <= end; x++) this.set(x, y, tile);
    return this;
  }
  carveVCorridor(y1, y2, x, tile = TILE.FLOOR) {
    const start = Math.min(y1, y2);
    const end = Math.max(y1, y2);
    for (let y = start; y <= end; y++) this.set(x, y, tile);
    return this;
  }
  carveLCorridor(a, b, horizontalFirst = true, tile = TILE.FLOOR) {
    if (horizontalFirst) {
      this.carveHCorridor(a.x, b.x, a.y, tile);
      this.carveVCorridor(a.y, b.y, b.x, tile);
    } else {
      this.carveVCorridor(a.y, b.y, a.x, tile);
      this.carveHCorridor(a.x, b.x, b.y, tile);
    }
    return this;
  }
  neighbors(x, y, diagonal = false) {
    const dirs = diagonal ? DIRS8 : DIRS4;
    const result = [];
    for (const dir of dirs) {
      const nx = x + dir.x;
      const ny = y + dir.y;
      if (this.inBounds(nx, ny)) result.push({ x: nx, y: ny, tile: this.get(nx, ny) });
    }
    return result;
  }
  walkableNeighbors(x, y, diagonal = false, options = {}) {
    return this.neighbors(x, y, diagonal).filter((point) => {
      if (!this.isWalkable(point.x, point.y, options)) return false;
      if (diagonal && point.x !== x && point.y !== y && !options.cornerCutting) {
        const sideA = this.isWalkable(point.x, y, options);
        const sideB = this.isWalkable(x, point.y, options);
        if (!sideA && !sideB) return false;
      }
      return true;
    });
  }
  countTile(tile) {
    let count = 0;
    for (const value of this.tiles) if (value === tile) count++;
    return count;
  }
  countWalkable() {
    let count = 0;
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) if (this.isWalkable(x, y)) count++;
    }
    return count;
  }
  findTiles(tile) {
    const points = [];
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (this.get(x, y) === tile) points.push({ x, y });
      }
    }
    return points;
  }
  randomWalkable(rng, predicate = null) {
    const candidates = [];
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (this.isWalkable(x, y) && (!predicate || predicate(x, y))) {
          candidates.push({ x, y });
        }
      }
    }
    return candidates.length ? rng.pick(candidates) : null;
  }
  floodFill(start, options = {}) {
    const visited = new Set();
    if (!this.isWalkable(start.x, start.y, options)) return visited;
    const queue = [{ x: start.x, y: start.y }];
    visited.add(key(start.x, start.y));
    let head = 0;
    while (head < queue.length) {
      const current = queue[head++];
      for (const next of this.walkableNeighbors(current.x, current.y, options.diagonal, options)) {
        const id = key(next.x, next.y);
        if (!visited.has(id)) {
          visited.add(id);
          queue.push(next);
        }
      }
    }
    return visited;
  }
  regions(options = {}) {
    const seen = new Set();
    const regions = [];
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (!this.isWalkable(x, y, options) || seen.has(key(x, y))) continue;
        const region = this.floodFill({ x, y }, options);
        for (const id of region) seen.add(id);
        regions.push(region);
      }
    }
    regions.sort((a, b) => b.size - a.size);
    return regions;
  }
  isConnected(options = {}) {
    const regions = this.regions(options);
    return regions.length <= 1;
  }
  reachableRatio(start, options = {}) {
    const total = this.countWalkable();
    if (total === 0) return 0;
    return this.floodFill(start, options).size / total;
  }
  wallNeighbors(x, y, diagonal = true) {
    return this.neighbors(x, y, diagonal).filter((p) => this.get(p.x, p.y) === TILE.WALL).length;
  }
  clone() {
    const copy = new Grid(this.width, this.height);
    copy.tiles.set(this.tiles);
    return copy;
  }
  equals(other) {
    if (this.width !== other.width || this.height !== other.height) return false;
    for (let i = 0; i < this.tiles.length; i++) {
      if (this.tiles[i] !== other.tiles[i]) return false;
    }
    return true;
  }
  toAscii(overlay = new Map()) {
    const rows = [];
    for (let y = 0; y < this.height; y++) {
      let row = "";
      for (let x = 0; x < this.width; x++) {
        row += overlay.get(key(x, y)) ?? TILE_INFO[this.get(x, y)].glyph;
      }
      rows.push(row);
    }
    return rows.join("\n");
  }
  static fromAscii(text) {
    const rows = text.trim().split("\n");
    const height = rows.length;
    const width = Math.max(...rows.map((row) => row.length));
    const glyphToTile = new Map();
    for (const [tile, info] of Object.entries(TILE_INFO)) {
      if (!glyphToTile.has(info.glyph)) glyphToTile.set(info.glyph, Number(tile));
    }
    const grid = new Grid(width, height);
    rows.forEach((row, y) => {
      [...row].forEach((glyph, x) => {
        grid.set(x, y, glyphToTile.get(glyph) ?? TILE.WALL);
      });
    });
    return grid;
  }
  toJSON() {
    return { width: this.width, height: this.height, tiles: [...this.tiles] };
  }
  static fromJSON(data) {
    const grid = new Grid(data.width, data.height);
    grid.tiles.set(data.tiles);
    return grid;
  }
}
