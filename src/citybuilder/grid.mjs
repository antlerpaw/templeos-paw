import { TERRAINS } from "./catalog.mjs";
import { Rng, clamp } from "./rng.mjs";
export const DIRS4 = Object.freeze([
  Object.freeze({ x: 1, y: 0, name: "east" }),
  Object.freeze({ x: -1, y: 0, name: "west" }),
  Object.freeze({ x: 0, y: 1, name: "south" }),
  Object.freeze({ x: 0, y: -1, name: "north" }),
]);
export const DIRS8 = Object.freeze([
  ...DIRS4,
  Object.freeze({ x: 1, y: 1, name: "southeast" }),
  Object.freeze({ x: 1, y: -1, name: "northeast" }),
  Object.freeze({ x: -1, y: 1, name: "southwest" }),
  Object.freeze({ x: -1, y: -1, name: "northwest" }),
]);
export function key(x, y) {
  return `${x},${y}`;
}
export function manhattan(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}
export function euclidean(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
export function chebyshev(a, b) {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}
export function makeTile(x, y, terrain = "land") {
  return {
    x, y, terrain, zone: null, road: false, buildingId: null,
    powered: false, watered: false, pollution: 0, landValue: 20,
    happiness: 50, traffic: 0, damage: 0, floodRisk: 0,
    services: {}, poweredBy: null, wateredBy: null,
  };
}
export class Grid {
  constructor(width, height) {
    if (!Number.isInteger(width) || width < 4 || width > 256) throw new RangeError("width must be 4..256");
    if (!Number.isInteger(height) || height < 4 || height > 256) throw new RangeError("height must be 4..256");
    this.width = width;
    this.height = height;
    this.tiles = [];
    for (let y = 0; y < height; y++) {
      const row = [];
      for (let x = 0; x < width; x++) row.push(makeTile(x, y));
      this.tiles.push(row);
    }
  }
  inBounds(x, y) {
    return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < this.width && y < this.height;
  }
  tile(x, y) {
    return this.inBounds(x, y) ? this.tiles[y][x] : null;
  }
  requireTile(x, y) {
    const tile = this.tile(x, y);
    if (!tile) throw new RangeError(`tile out of bounds: ${x},${y}`);
    return tile;
  }
  index(x, y) {
    return y * this.width + x;
  }
  coords(index) {
    return { x: index % this.width, y: Math.floor(index / this.width) };
  }
  *all() {
    for (const row of this.tiles) yield* row;
  }
  neighbors(x, y, diagonal = false) {
    const out = [];
    for (const dir of diagonal ? DIRS8 : DIRS4) {
      const tile = this.tile(x + dir.x, y + dir.y);
      if (tile) out.push(tile);
    }
    return out;
  }
  rectTiles(x, y, w, h) {
    const out = [];
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        const tile = this.tile(xx, yy);
        if (tile) out.push(tile);
      }
    }
    return out;
  }
  rectInBounds(x, y, w, h) {
    return x >= 0 && y >= 0 && x + w <= this.width && y + h <= this.height;
  }
  ring(cx, cy, radius) {
    const out = [];
    for (let y = cy - radius; y <= cy + radius; y++) {
      for (let x = cx - radius; x <= cx + radius; x++) {
        if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== radius) continue;
        const tile = this.tile(x, y);
        if (tile) out.push(tile);
      }
    }
    return out;
  }
  disc(cx, cy, radius) {
    const out = [];
    const r = Math.ceil(radius);
    for (let y = cy - r; y <= cy + r; y++) {
      for (let x = cx - r; x <= cx + r; x++) {
        if (Math.hypot(x - cx, y - cy) > radius) continue;
        const tile = this.tile(x, y);
        if (tile) out.push(tile);
      }
    }
    return out;
  }
  line(x0, y0, x1, y1) {
    const points = [];
    let x = x0;
    let y = y0;
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      points.push({ x, y });
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x += sx; }
      if (e2 <= dx) { err += dx; y += sy; }
    }
    return points;
  }
  manhattanLine(x0, y0, x1, y1) {
    const points = [];
    let x = x0;
    let y = y0;
    points.push({ x, y });
    while (x !== x1) {
      x += Math.sign(x1 - x);
      points.push({ x, y });
    }
    while (y !== y1) {
      y += Math.sign(y1 - y);
      points.push({ x, y });
    }
    return points;
  }
  flood(startX, startY, predicate, maxTiles = Infinity) {
    const start = this.tile(startX, startY);
    const seen = new Set();
    const out = [];
    if (!start || !predicate(start)) return out;
    const queue = [start];
    seen.add(key(startX, startY));
    let head = 0;
    while (head < queue.length && out.length < maxTiles) {
      const tile = queue[head++];
      out.push(tile);
      for (const next of this.neighbors(tile.x, tile.y)) {
        const k = key(next.x, next.y);
        if (seen.has(k) || !predicate(next)) continue;
        seen.add(k);
        queue.push(next);
      }
    }
    return out;
  }
  countWhere(predicate) {
    let count = 0;
    for (const tile of this.all()) if (predicate(tile)) count++;
    return count;
  }
  findTiles(predicate) {
    const out = [];
    for (const tile of this.all()) if (predicate(tile)) out.push(tile);
    return out;
  }
  nearest(x, y, predicate, maxRadius = Math.max(this.width, this.height)) {
    let best = null;
    let bestDist = Infinity;
    for (const tile of this.all()) {
      if (!predicate(tile)) continue;
      const dist = Math.abs(tile.x - x) + Math.abs(tile.y - y);
      if (dist < bestDist && dist <= maxRadius) {
        best = tile;
        bestDist = dist;
      }
    }
    return best ? { tile: best, distance: bestDist } : null;
  }
  generateTerrain(rng, options = {}) {
    const waterLevel = options.waterLevel ?? 0.16;
    const forestLevel = options.forestLevel ?? 0.62;
    const hillLevel = options.hillLevel ?? 0.9;
    const scale = options.scale ?? 7;
    const noise = new ValueNoise(rng, Math.ceil(this.width / scale) + 2, Math.ceil(this.height / scale) + 2);
    const moisture = new ValueNoise(rng.fork("moisture"), Math.ceil(this.width / scale) + 2, Math.ceil(this.height / scale) + 2);
    for (const tile of this.all()) {
      const elevation = noise.sample(tile.x / scale, tile.y / scale);
      const wet = moisture.sample(tile.x / scale, tile.y / scale);
      if (elevation < waterLevel) tile.terrain = "water";
      else if (elevation < waterLevel + 0.045) tile.terrain = "beach";
      else if (elevation > hillLevel) tile.terrain = "hill";
      else if (wet > forestLevel) tile.terrain = "forest";
      else tile.terrain = "land";
      tile.floodRisk = tile.terrain === "water" ? 1 : tile.terrain === "beach" ? 0.65 : 0;
    }
    this.smoothTerrain();
    this.computeFloodRisk();
    this.ensureBuildableCore(options.coreRadius ?? 5);
    return this.terrainCounts();
  }
  smoothTerrain() {
    const changes = [];
    for (const tile of this.all()) {
      const around = this.neighbors(tile.x, tile.y, true);
      const waterCount = around.filter((t) => t.terrain === "water").length;
      const hillCount = around.filter((t) => t.terrain === "hill").length;
      if (tile.terrain === "water" && waterCount === 0) changes.push([tile, "beach"]);
      if (tile.terrain === "hill" && hillCount === 0) changes.push([tile, "forest"]);
      if (tile.terrain === "land" && waterCount >= 5) changes.push([tile, "beach"]);
    }
    for (const [tile, terrain] of changes) tile.terrain = terrain;
  }
  computeFloodRisk() {
    for (const tile of this.all()) {
      if (tile.terrain === "water") { tile.floodRisk = 1; continue; }
      let risk = tile.terrain === "beach" ? 0.6 : 0;
      for (const near of this.disc(tile.x, tile.y, 3)) {
        if (near.terrain !== "water") continue;
        const dist = Math.hypot(near.x - tile.x, near.y - tile.y);
        risk = Math.max(risk, clamp(0.85 - dist * 0.22, 0, 0.85));
      }
      tile.floodRisk = Math.round(risk * 100) / 100;
    }
  }
  ensureBuildableCore(radius) {
    const cx = Math.floor(this.width / 2);
    const cy = Math.floor(this.height / 2);
    for (const tile of this.disc(cx, cy, radius)) {
      if (tile.terrain === "water" || tile.terrain === "hill") tile.terrain = "land";
      tile.floodRisk = Math.min(tile.floodRisk, 0.2);
    }
  }
  terrainCounts() {
    const counts = {};
    for (const name of Object.keys(TERRAINS)) counts[name] = 0;
    for (const tile of this.all()) counts[tile.terrain] = (counts[tile.terrain] || 0) + 1;
    return counts;
  }
  isBuildable(x, y) {
    const tile = this.tile(x, y);
    return Boolean(tile && TERRAINS[tile.terrain].buildable && !tile.road && tile.buildingId === null);
  }
  isRoadable(x, y) {
    const tile = this.tile(x, y);
    return Boolean(tile && TERRAINS[tile.terrain].roadable && tile.buildingId === null);
  }
  clearTransientFields() {
    for (const tile of this.all()) {
      tile.powered = false;
      tile.watered = false;
      tile.poweredBy = null;
      tile.wateredBy = null;
      tile.traffic = 0;
      tile.services = {};
    }
  }
}
export class ValueNoise {
  constructor(rng, width, height) {
    this.width = Math.max(2, width);
    this.height = Math.max(2, height);
    this.values = [];
    const source = rng instanceof Rng ? rng : new Rng(rng ?? 1);
    for (let i = 0; i < this.width * this.height; i++) this.values.push(source.next());
  }
  at(x, y) {
    const cx = clamp(Math.floor(x), 0, this.width - 1);
    const cy = clamp(Math.floor(y), 0, this.height - 1);
    return this.values[cy * this.width + cx];
  }
  sample(x, y) {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = this.at(x0, y0);
    const b = this.at(x0 + 1, y0);
    const c = this.at(x0, y0 + 1);
    const d = this.at(x0 + 1, y0 + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  }
}
export function rectOverlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}
export function rectContains(rect, x, y) {
  return x >= rect.x && y >= rect.y && x < rect.x + rect.w && y < rect.y + rect.h;
}
export function rectPerimeter(rect) {
  const points = [];
  for (let x = rect.x - 1; x <= rect.x + rect.w; x++) {
    points.push({ x, y: rect.y - 1 });
    points.push({ x, y: rect.y + rect.h });
  }
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    points.push({ x: rect.x - 1, y });
    points.push({ x: rect.x + rect.w, y });
  }
  return points;
}
