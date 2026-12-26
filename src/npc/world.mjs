// Tile world: terrain, buildings, beds, workstations, points of interest.
// All names and layouts are original to TempleOS-paw.

import { Rng, clamp, distance, keyOf, parseKey } from './rng.mjs';

export const Tile = Object.freeze({
  GRASS: 0,
  PATH: 1,
  PLAZA: 2,
  FLOOR: 3,
  WALL: 4,
  DOOR: 5,
  WATER: 6,
  SAND: 7,
  FIELD: 8,
  FOREST: 9,
  ROCK: 10,
  BRIDGE: 11,
  MUD: 12,
  SNOW: 13,
  STALL: 14,
  FENCE: 15,
});

export const TILE_DEFS = Object.freeze({
  [Tile.GRASS]: { name: 'grass', walkable: true, cost: 1.4, opaque: false, soft: true },
  [Tile.PATH]: { name: 'path', walkable: true, cost: 1.0, opaque: false, soft: false },
  [Tile.PLAZA]: { name: 'plaza', walkable: true, cost: 1.0, opaque: false, soft: false },
  [Tile.FLOOR]: { name: 'floor', walkable: true, cost: 1.0, opaque: false, soft: false },
  [Tile.WALL]: { name: 'wall', walkable: false, cost: Infinity, opaque: true, soft: false },
  [Tile.DOOR]: { name: 'door', walkable: true, cost: 1.6, opaque: false, soft: false },
  [Tile.WATER]: { name: 'water', walkable: false, cost: Infinity, opaque: false, soft: false },
  [Tile.SAND]: { name: 'sand', walkable: true, cost: 1.8, opaque: false, soft: true },
  [Tile.FIELD]: { name: 'field', walkable: true, cost: 1.7, opaque: false, soft: true },
  [Tile.FOREST]: { name: 'forest', walkable: true, cost: 2.6, opaque: true, soft: true },
  [Tile.ROCK]: { name: 'rock', walkable: false, cost: Infinity, opaque: true, soft: false },
  [Tile.BRIDGE]: { name: 'bridge', walkable: true, cost: 1.1, opaque: false, soft: false },
  [Tile.MUD]: { name: 'mud', walkable: true, cost: 2.9, opaque: false, soft: true },
  [Tile.SNOW]: { name: 'snow', walkable: true, cost: 2.2, opaque: false, soft: true },
  [Tile.STALL]: { name: 'stall', walkable: false, cost: Infinity, opaque: false, soft: false },
  [Tile.FENCE]: { name: 'fence', walkable: false, cost: Infinity, opaque: false, soft: false },
});

export const WORKSTATION_KINDS = Object.freeze([
  'field-plot', 'forge', 'lectern', 'bell-shrine', 'market-stall',
  'herb-bench', 'stone-bench', 'loom', 'dock', 'stable', 'oven', 'millstone',
]);

export class TileMap {
  constructor(width, height, fill = Tile.GRASS) {
    if (width < 4 || height < 4) throw new Error('map too small');
    this.width = width;
    this.height = height;
    this.tiles = new Uint8Array(width * height).fill(fill);
    this.buildings = [];
    this.beds = [];
    this.workstations = [];
    this.pois = [];
    this.dynamicObstacles = new Map();
    this.version = 0;
    this.buildingSeq = 0;
    this.poiSeq = 0;
  }

  index(x, y) {
    return y * this.width + x;
  }

  inBounds(x, y) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  get(x, y) {
    if (!this.inBounds(x, y)) return Tile.WALL;
    return this.tiles[this.index(x, y)];
  }

  set(x, y, tile) {
    if (!this.inBounds(x, y)) return false;
    const idx = this.index(x, y);
    if (this.tiles[idx] === tile) return false;
    this.tiles[idx] = tile;
    this.version += 1;
    return true;
  }

  fillRect(x, y, w, h, tile) {
    let changed = 0;
    for (let yy = y; yy < y + h; yy += 1) {
      for (let xx = x; xx < x + w; xx += 1) {
        if (this.set(xx, yy, tile)) changed += 1;
      }
    }
    return changed;
  }

  outlineRect(x, y, w, h, tile) {
    let changed = 0;
    for (let xx = x; xx < x + w; xx += 1) {
      if (this.set(xx, y, tile)) changed += 1;
      if (this.set(xx, y + h - 1, tile)) changed += 1;
    }
    for (let yy = y; yy < y + h; yy += 1) {
      if (this.set(x, yy, tile)) changed += 1;
      if (this.set(x + w - 1, yy, tile)) changed += 1;
    }
    return changed;
  }

  isWalkable(x, y, opts = {}) {
    if (!this.inBounds(x, y)) return false;
    const def = TILE_DEFS[this.get(x, y)];
    if (!def.walkable) return false;
    const obstacle = this.dynamicObstacles.get(keyOf(x, y));
    if (obstacle && obstacle.blocking && obstacle.ownerId !== opts.ignoreOwner) {
      return false;
    }
    return true;
  }

  costAt(x, y, opts = {}) {
    if (!this.isWalkable(x, y, opts)) return Infinity;
    let cost = TILE_DEFS[this.get(x, y)].cost;
    const obstacle = this.dynamicObstacles.get(keyOf(x, y));
    if (obstacle && !obstacle.blocking) cost += obstacle.extraCost ?? 0;
    if (opts.avoidDoors && this.get(x, y) === Tile.DOOR) cost += 4;
    if (opts.preferPaths && this.get(x, y) === Tile.GRASS) cost += 0.35;
    return cost;
  }

  isOpaque(x, y) {
    if (!this.inBounds(x, y)) return true;
    return TILE_DEFS[this.get(x, y)].opaque;
  }

  neighbors(x, y, diagonal = false) {
    const dirs = diagonal
      ? [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
      : [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const out = [];
    for (const [dx, dy] of dirs) {
      const nx = x + dx;
      const ny = y + dy;
      if (this.inBounds(nx, ny)) out.push({ x: nx, y: ny, dx, dy });
    }
    return out;
  }

  walkableNeighbors(x, y, opts = {}) {
    return this.neighbors(x, y, opts.diagonal)
      .filter((n) => this.isWalkable(n.x, n.y, opts))
      .filter((n) => {
        if (n.dx === 0 || n.dy === 0) return true;
        // No cutting corners through two walls.
        return this.isWalkable(x + n.dx, y, opts) || this.isWalkable(x, y + n.dy, opts);
      });
  }

  addDynamicObstacle(x, y, opts = {}) {
    const obstacle = {
      x, y,
      blocking: opts.blocking !== false,
      extraCost: opts.extraCost ?? 0,
      ownerId: opts.ownerId ?? null,
      kind: opts.kind ?? 'crate',
      expiresTick: opts.expiresTick ?? null,
    };
    this.dynamicObstacles.set(keyOf(x, y), obstacle);
    this.version += 1;
    return obstacle;
  }

  removeDynamicObstacle(x, y) {
    const removed = this.dynamicObstacles.delete(keyOf(x, y));
    if (removed) this.version += 1;
    return removed;
  }

  expireObstacles(tick) {
    let removed = 0;
    for (const [key, obstacle] of this.dynamicObstacles) {
      if (obstacle.expiresTick !== null && tick >= obstacle.expiresTick) {
        this.dynamicObstacles.delete(key);
        removed += 1;
      }
    }
    if (removed) this.version += 1;
    return removed;
  }

  addBuilding(spec) {
    const { x, y, w, h, name, kind = 'house', doorSide = 'south' } = spec;
    for (const other of this.buildings) {
      const overlaps = x < other.x + other.w && x + w > other.x
        && y < other.y + other.h && y + h > other.y;
      if (overlaps) throw new Error(`building ${name} overlaps ${other.name}`);
    }
    this.buildingSeq += 1;
    const building = {
      id: `building-${this.buildingSeq}`,
      name, kind, x, y, w, h,
      door: null,
      interior: [],
    };
    this.fillRect(x, y, w, h, Tile.FLOOR);
    this.outlineRect(x, y, w, h, Tile.WALL);
    const door = this.doorPosition(x, y, w, h, doorSide);
    building.door = door;
    this.set(door.x, door.y, Tile.DOOR);
    for (let yy = y + 1; yy < y + h - 1; yy += 1) {
      for (let xx = x + 1; xx < x + w - 1; xx += 1) {
        building.interior.push({ x: xx, y: yy });
      }
    }
    this.buildings.push(building);
    this.addPoi({ name, kind: `building:${kind}`, x: door.x, y: door.y, buildingId: building.id });
    return building;
  }

  doorPosition(x, y, w, h, side) {
    const midX = x + Math.floor(w / 2);
    const midY = y + Math.floor(h / 2);
    if (side === 'north') return { x: midX, y };
    if (side === 'west') return { x, y: midY };
    if (side === 'east') return { x: x + w - 1, y: midY };
    return { x: midX, y: y + h - 1 };
  }

  buildingAt(x, y) {
    return this.buildings.find(
      (b) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h,
    ) ?? null;
  }

  addBed(x, y, buildingId = null) {
    const bed = { id: `bed-${this.beds.length + 1}`, x, y, buildingId, claimedBy: null };
    this.beds.push(bed);
    return bed;
  }

  claimBed(npcId, near = null) {
    const existing = this.beds.find((bed) => bed.claimedBy === npcId);
    if (existing) return existing;
    const free = this.beds.filter((bed) => bed.claimedBy === null);
    if (free.length === 0) return null;
    free.sort((a, b) => {
      if (!near) return 0;
      return distance(a.x, a.y, near.x, near.y) - distance(b.x, b.y, near.x, near.y);
    });
    free[0].claimedBy = npcId;
    return free[0];
  }

  releaseBed(npcId) {
    const bed = this.beds.find((b) => b.claimedBy === npcId);
    if (bed) bed.claimedBy = null;
    return bed ?? null;
  }

  addWorkstation(kind, x, y, buildingId = null) {
    const station = {
      id: `station-${this.workstations.length + 1}`,
      kind, x, y, buildingId, claimedBy: null, uses: 0,
    };
    this.workstations.push(station);
    this.addPoi({ name: kind, kind: `workstation:${kind}`, x, y });
    return station;
  }

  claimWorkstation(kind, npcId, near = null) {
    const existing = this.workstations.find(
      (s) => s.claimedBy === npcId && s.kind === kind,
    );
    if (existing) return existing;
    const candidates = this.workstations.filter(
      (s) => s.kind === kind && (s.claimedBy === null || s.claimedBy === npcId),
    );
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => {
      if (!near) return 0;
      return distance(a.x, a.y, near.x, near.y) - distance(b.x, b.y, near.x, near.y);
    });
    candidates[0].claimedBy = npcId;
    return candidates[0];
  }

  freeWorkstation(kind) {
    return this.workstations.find((s) => s.kind === kind && s.claimedBy === null) ?? null;
  }

  addPoi(spec) {
    this.poiSeq += 1;
    const poi = {
      id: `poi-${this.poiSeq}`,
      name: spec.name,
      kind: spec.kind,
      x: spec.x,
      y: spec.y,
      buildingId: spec.buildingId ?? null,
      tags: spec.tags ?? [],
    };
    this.pois.push(poi);
    return poi;
  }

  poisOfKind(kind) {
    return this.pois.filter((poi) => poi.kind === kind || poi.kind.startsWith(`${kind}:`));
  }

  nearestPoi(from, predicate) {
    let best = null;
    let bestDist = Infinity;
    for (const poi of this.pois) {
      if (predicate && !predicate(poi)) continue;
      const d = distance(from.x, from.y, poi.x, poi.y);
      if (d < bestDist) {
        bestDist = d;
        best = poi;
      }
    }
    return best;
  }

  lineOfSight(ax, ay, bx, by) {
    // Bresenham; endpoints themselves never block their own sight line.
    let x = ax;
    let y = ay;
    const dx = Math.abs(bx - ax);
    const dy = Math.abs(by - ay);
    const stepX = ax < bx ? 1 : -1;
    const stepY = ay < by ? 1 : -1;
    let err = dx - dy;
    for (let guard = 0; guard < this.width + this.height + 2; guard += 1) {
      if (x === bx && y === by) return true;
      if (!(x === ax && y === ay) && this.isOpaque(x, y)) return false;
      const twice = 2 * err;
      if (twice > -dy) {
        err -= dy;
        x += stepX;
      }
      if (twice < dx) {
        err += dx;
        y += stepY;
      }
    }
    return false;
  }

  visibleTiles(from, radius) {
    const out = [];
    const r = Math.ceil(radius);
    for (let y = from.y - r; y <= from.y + r; y += 1) {
      for (let x = from.x - r; x <= from.x + r; x += 1) {
        if (!this.inBounds(x, y)) continue;
        if (distance(from.x, from.y, x, y) > radius) continue;
        if (this.lineOfSight(from.x, from.y, x, y)) out.push({ x, y });
      }
    }
    return out;
  }

  floodReachable(start, maxCost = Infinity, opts = {}) {
    // Dijkstra flood: every tile reachable within a movement budget.
    const dist = new Map();
    if (!this.isWalkable(start.x, start.y, opts)) return dist;
    dist.set(keyOf(start.x, start.y), 0);
    const frontier = [{ x: start.x, y: start.y, cost: 0 }];
    while (frontier.length > 0) {
      let bestIdx = 0;
      for (let i = 1; i < frontier.length; i += 1) {
        if (frontier[i].cost < frontier[bestIdx].cost) bestIdx = i;
      }
      const current = frontier.splice(bestIdx, 1)[0];
      if (current.cost > (dist.get(keyOf(current.x, current.y)) ?? Infinity)) continue;
      for (const n of this.walkableNeighbors(current.x, current.y, opts)) {
        const step = this.costAt(n.x, n.y, opts) * (n.dx !== 0 && n.dy !== 0 ? Math.SQRT2 : 1);
        const nextCost = current.cost + step;
        if (nextCost > maxCost) continue;
        const key = keyOf(n.x, n.y);
        if (nextCost < (dist.get(key) ?? Infinity)) {
          dist.set(key, nextCost);
          frontier.push({ x: n.x, y: n.y, cost: nextCost });
        }
      }
    }
    return dist;
  }

  nearestWalkable(target, maxRadius = 6, opts = {}) {
    if (this.isWalkable(target.x, target.y, opts)) return { x: target.x, y: target.y };
    for (let r = 1; r <= maxRadius; r += 1) {
      const ring = [];
      for (let dy = -r; dy <= r; dy += 1) {
        for (let dx = -r; dx <= r; dx += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          ring.push({ x: target.x + dx, y: target.y + dy });
        }
      }
      ring.sort((a, b) => distance(a.x, a.y, target.x, target.y)
        - distance(b.x, b.y, target.x, target.y));
      for (const cell of ring) {
        if (this.isWalkable(cell.x, cell.y, opts)) return cell;
      }
    }
    return null;
  }

  randomWalkable(rng, near = null, radius = Infinity) {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const x = near && radius !== Infinity
        ? clamp(near.x + rng.int(-radius, radius), 0, this.width - 1)
        : rng.int(0, this.width - 1);
      const y = near && radius !== Infinity
        ? clamp(near.y + rng.int(-radius, radius), 0, this.height - 1)
        : rng.int(0, this.height - 1);
      if (this.isWalkable(x, y)) return { x, y };
    }
    return null;
  }

  tileCounts() {
    const counts = {};
    for (const tile of this.tiles) {
      const name = TILE_DEFS[tile].name;
      counts[name] = (counts[name] ?? 0) + 1;
    }
    return counts;
  }

  serialize() {
    return {
      width: this.width,
      height: this.height,
      tiles: [...this.tiles],
      buildings: this.buildings,
      beds: this.beds,
      workstations: this.workstations,
      pois: this.pois,
      obstacles: [...this.dynamicObstacles.values()],
      version: this.version,
    };
  }

  static deserialize(data) {
    const map = new TileMap(data.width, data.height);
    map.tiles = Uint8Array.from(data.tiles);
    map.buildings = data.buildings;
    map.beds = data.beds;
    map.workstations = data.workstations;
    map.pois = data.pois;
    map.version = data.version ?? 0;
    for (const obstacle of data.obstacles ?? []) {
      map.dynamicObstacles.set(keyOf(obstacle.x, obstacle.y), obstacle);
    }
    map.buildingSeq = map.buildings.length;
    map.poiSeq = map.pois.length;
    return map;
  }
}

function carvePath(map, from, to) {
  // L-shaped path, horizontal leg first; never overwrites buildings/water.
  let { x, y } = from;
  const paint = (px, py) => {
    const tile = map.get(px, py);
    if (tile === Tile.GRASS || tile === Tile.FIELD || tile === Tile.SAND) {
      map.set(px, py, Tile.PATH);
    }
  };
  while (x !== to.x) {
    paint(x, y);
    x += Math.sign(to.x - x);
  }
  while (y !== to.y) {
    paint(x, y);
    y += Math.sign(to.y - y);
  }
  paint(x, y);
}

export function generateVillageMap(seed = 'paw-village', opts = {}) {
  const rng = new Rng(seed).fork('map');
  const width = opts.width ?? 52;
  const height = opts.height ?? 38;
  const map = new TileMap(width, height, Tile.GRASS);
  const cx = Math.floor(width / 2);
  const cy = Math.floor(height / 2);

  // River along the east edge with one bridge, pond in the south-west.
  const riverX = width - 5;
  for (let y = 0; y < height; y += 1) {
    const wobble = Math.round(Math.sin(y / 5) * 1.2);
    map.set(riverX + wobble, y, Tile.WATER);
    map.set(riverX + wobble + 1, y, Tile.WATER);
    map.set(riverX + wobble - 1, y, Tile.SAND);
  }
  const bridgeY = cy + rng.int(-3, 3);
  for (let x = riverX - 2; x < width - 1; x += 1) map.set(x, bridgeY, Tile.BRIDGE);
  map.addPoi({ name: 'old bridge', kind: 'landmark', x: riverX, y: bridgeY, tags: ['river'] });
  map.addWorkstation('dock', riverX - 2, bridgeY + 2);
  for (let y = height - 7; y < height - 2; y += 1) {
    for (let x = 2; x < 8; x += 1) {
      if (distance(x, y, 4.5, height - 4.5) < 2.6) map.set(x, y, Tile.WATER);
    }
  }

  // Forest fringe and scattered rocks, kept away from the centre.
  for (let i = 0; i < width * height * 0.06; i += 1) {
    const x = rng.int(0, width - 1);
    const y = rng.int(0, height - 1);
    if (distance(x, y, cx, cy) < 11) continue;
    if (map.get(x, y) === Tile.GRASS) map.set(x, y, Tile.FOREST);
  }
  for (let i = 0; i < 14; i += 1) {
    const x = rng.int(0, width - 1);
    const y = rng.int(0, height - 1);
    if (distance(x, y, cx, cy) > 9 && map.get(x, y) === Tile.GRASS) {
      map.set(x, y, Tile.ROCK);
    }
  }

  // Central plaza with a well POI and market stalls around it.
  map.fillRect(cx - 4, cy - 3, 9, 7, Tile.PLAZA);
  map.addPoi({ name: 'paw plaza', kind: 'plaza', x: cx, y: cy, tags: ['social'] });
  map.addPoi({ name: 'stone well', kind: 'landmark', x: cx + 2, y: cy - 1, tags: ['water'] });
  const stallSpots = [
    { x: cx - 4, y: cy - 3 }, { x: cx + 4, y: cy - 3 },
    { x: cx - 4, y: cy + 3 }, { x: cx + 4, y: cy + 3 },
  ];
  for (const spot of stallSpots) {
    map.set(spot.x, spot.y, Tile.STALL);
    map.addWorkstation('market-stall', spot.x, spot.y + (spot.y < cy ? 1 : -1));
  }

  // Buildings ring the plaza; each gets beds and its workstations inside.
  const blueprints = [
    { name: 'forge house', kind: 'forge', dx: -13, dy: -9, stations: ['forge'] },
    { name: 'page hall', kind: 'library', dx: 7, dy: -10, stations: ['lectern'] },
    { name: 'bell shrine', kind: 'shrine', dx: -4, dy: -13, stations: ['bell-shrine'] },
    { name: 'herb cottage', kind: 'herb', dx: -15, dy: 2, stations: ['herb-bench'] },
    { name: 'stone yard house', kind: 'mason', dx: 9, dy: 1, stations: ['stone-bench'] },
    { name: 'loom house', kind: 'weaver', dx: -12, dy: 9, stations: ['loom'] },
    { name: 'oven house', kind: 'bakery', dx: 6, dy: 9, stations: ['oven'] },
    { name: 'mill house', kind: 'mill', dx: -1, dy: 12, stations: ['millstone'] },
  ];
  for (const bp of blueprints) {
    const bx = clamp(cx + bp.dx, 1, width - 9);
    const by = clamp(cy + bp.dy, 1, height - 8);
    const building = map.addBuilding({
      x: bx, y: by, w: 7, h: 6, name: bp.name, kind: bp.kind,
      doorSide: by < cy ? 'south' : 'north',
    });
    map.addBed(bx + 1, by + 1, building.id);
    map.addBed(bx + 5, by + 1, building.id);
    bp.stations.forEach((kind, i) => {
      map.addWorkstation(kind, bx + 2 + i * 2, by + 3, building.id);
    });
    carvePath(map, building.door, { x: cx, y: cy });
  }

  // Extra cottages purely for sleeping.
  const cottageSpots = [
    { dx: -19, dy: -6 }, { dx: 14, dy: -6 }, { dx: -19, dy: 9 }, { dx: -20, dy: -13 },
  ];
  cottageSpots.forEach((spot, i) => {
    const bx = clamp(cx + spot.dx, 1, width - 7);
    const by = clamp(cy + spot.dy, 1, height - 6);
    const building = map.addBuilding({
      x: bx, y: by, w: 6, h: 5, name: `cottage ${i + 1}`, kind: 'cottage',
      doorSide: by < cy ? 'south' : 'north',
    });
    map.addBed(bx + 1, by + 1, building.id);
    map.addBed(bx + 4, by + 1, building.id);
    map.addBed(bx + 1, by + 3, building.id);
    carvePath(map, building.door, { x: cx, y: cy });
  });

  // Fields west, stable south-east, paths to bridge and fields.
  map.fillRect(2, cy - 6, 8, 10, Tile.FIELD);
  for (let i = 0; i < 4; i += 1) {
    map.addWorkstation('field-plot', 3 + i * 2, cy - 3 + (i % 2) * 4);
  }
  map.addPoi({ name: 'wheat fields', kind: 'fields', x: 5, y: cy, tags: ['work'] });
  const stable = map.addBuilding({
    x: width - 13, y: height - 8, w: 7, h: 6, name: 'stable', kind: 'stable',
    doorSide: 'north',
  });
  map.addWorkstation('stable', stable.x + 3, stable.y + 3, stable.id);
  map.addBed(stable.x + 1, stable.y + 1, stable.id);
  carvePath(map, { x: cx, y: cy }, { x: riverX - 2, y: bridgeY });
  carvePath(map, { x: cx, y: cy }, { x: 6, y: cy });
  carvePath(map, stable.door, { x: cx, y: cy });
  return map;
}

export function describeTile(map, x, y) {
  const tile = map.get(x, y);
  const def = TILE_DEFS[tile];
  const building = map.buildingAt(x, y);
  return {
    x, y,
    tile: def.name,
    walkable: map.isWalkable(x, y),
    cost: map.costAt(x, y),
    building: building ? building.name : null,
    obstacle: map.dynamicObstacles.get(keyOf(x, y))?.kind ?? null,
  };
}

export { parseKey };
