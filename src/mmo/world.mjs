import { Rng, fbm2D, hashCoords, hashToUnit, ridgedNoise2D, voronoi2D, clamp, clamp01 } from "./rng.mjs";

export const TILE = Object.freeze({
  DEEP_WATER: 0,
  WATER: 1,
  SAND: 2,
  GRASS: 3,
  FOREST: 4,
  ROCK: 5,
  MOUNTAIN: 6,
  SNOW: 7,
  SWAMP: 8,
  DESERT: 9,
  LAVA: 10,
  ROAD: 11,
  TOWN: 12,
});
export const TILE_INFO = Object.freeze({
  [TILE.DEEP_WATER]: { name: "deep_water", walkable: false, swim: true, speedFactor: 0.45, danger: 2 },
  [TILE.WATER]: { name: "water", walkable: false, swim: true, speedFactor: 0.6, danger: 1 },
  [TILE.SAND]: { name: "sand", walkable: true, swim: false, speedFactor: 0.85, danger: 0 },
  [TILE.GRASS]: { name: "grass", walkable: true, swim: false, speedFactor: 1, danger: 0 },
  [TILE.FOREST]: { name: "forest", walkable: true, swim: false, speedFactor: 0.8, danger: 1 },
  [TILE.ROCK]: { name: "rock", walkable: true, swim: false, speedFactor: 0.7, danger: 1 },
  [TILE.MOUNTAIN]: { name: "mountain", walkable: false, swim: false, speedFactor: 0.3, danger: 3 },
  [TILE.SNOW]: { name: "snow", walkable: true, swim: false, speedFactor: 0.75, danger: 2 },
  [TILE.SWAMP]: { name: "swamp", walkable: true, swim: false, speedFactor: 0.55, danger: 2 },
  [TILE.DESERT]: { name: "desert", walkable: true, swim: false, speedFactor: 0.8, danger: 1 },
  [TILE.LAVA]: { name: "lava", walkable: false, swim: false, speedFactor: 0.2, danger: 9 },
  [TILE.ROAD]: { name: "road", walkable: true, swim: false, speedFactor: 1.25, danger: 0 },
  [TILE.TOWN]: { name: "town", walkable: true, swim: false, speedFactor: 1.1, danger: 0 },
});
export const BIOME = Object.freeze({
  OCEAN: "ocean",
  COAST: "coast",
  PLAINS: "plains",
  FOREST: "forest",
  HIGHLANDS: "highlands",
  MOUNTAINS: "mountains",
  TUNDRA: "tundra",
  SWAMP: "swamp",
  DESERT: "desert",
  VOLCANIC: "volcanic",
});
const BIOME_MOB_TABLES = Object.freeze({
  [BIOME.OCEAN]: ["tide_serpent", "reef_crab", "drowned_sailor"],
  [BIOME.COAST]: ["reef_crab", "gull_harpy", "sand_lurker"],
  [BIOME.PLAINS]: ["meadow_boar", "field_wolf", "bandit_scout"],
  [BIOME.FOREST]: ["moss_goblin", "dire_wolf", "thorn_sprite"],
  [BIOME.HIGHLANDS]: ["stone_goat", "hill_ogre", "wind_hawk"],
  [BIOME.MOUNTAINS]: ["frost_yeti", "cave_troll", "peak_wyvern"],
  [BIOME.TUNDRA]: ["frost_wolf", "ice_wraith", "mammoth_calf"],
  [BIOME.SWAMP]: ["bog_witch", "mire_leech", "swamp_hag"],
  [BIOME.DESERT]: ["dune_scorpion", "mirage_djinn", "bone_vulture"],
  [BIOME.VOLCANIC]: ["ember_imp", "magma_golem", "ash_phoenix"],
});
const BIOME_RESOURCES = Object.freeze({
  [BIOME.OCEAN]: ["pearl", "kelp", "salt"],
  [BIOME.COAST]: ["driftwood", "shell", "salt"],
  [BIOME.PLAINS]: ["wheat", "herb", "copper_ore"],
  [BIOME.FOREST]: ["oak_log", "herb", "mushroom"],
  [BIOME.HIGHLANDS]: ["iron_ore", "stone", "herb"],
  [BIOME.MOUNTAINS]: ["mithril_ore", "crystal", "stone"],
  [BIOME.TUNDRA]: ["frost_herb", "ice_crystal", "fur"],
  [BIOME.SWAMP]: ["bog_herb", "mushroom", "peat"],
  [BIOME.DESERT]: ["sandstone", "cactus_fruit", "gold_ore"],
  [BIOME.VOLCANIC]: ["obsidian", "sulfur", "ember_crystal"],
});
export function chunkKey(cx, cy) {
  return `${cx},${cy}`;
}
export function parseChunkKey(key) {
  const parts = String(key).split(",");
  if (parts.length !== 2) {
    throw new TypeError(`invalid chunk key ${key}`);
  }
  const cx = Number(parts[0]);
  const cy = Number(parts[1]);
  if (!Number.isInteger(cx) || !Number.isInteger(cy)) {
    throw new TypeError(`invalid chunk key ${key}`);
  }
  return { cx, cy };
}
export function worldToChunk(x, y, chunkSize) {
  return { cx: Math.floor(x / chunkSize), cy: Math.floor(y / chunkSize) };
}
export function chunkOrigin(cx, cy, chunkSize) {
  return { x: cx * chunkSize, y: cy * chunkSize };
}
export function classifyBiome(elevation, moisture, temperature, volcanic) {
  if (volcanic > 0.86 && elevation > 0.55) {
    return BIOME.VOLCANIC;
  }
  if (elevation < 0.34) {
    return BIOME.OCEAN;
  }
  if (elevation < 0.42) {
    return BIOME.COAST;
  }
  if (elevation > 0.82) {
    return temperature < 0.35 ? BIOME.TUNDRA : BIOME.MOUNTAINS;
  }
  if (elevation > 0.68) {
    return BIOME.HIGHLANDS;
  }
  if (temperature < 0.28) {
    return BIOME.TUNDRA;
  }
  if (temperature > 0.72 && moisture < 0.32) {
    return BIOME.DESERT;
  }
  if (moisture > 0.72 && elevation < 0.52) {
    return BIOME.SWAMP;
  }
  if (moisture > 0.52) {
    return BIOME.FOREST;
  }
  return BIOME.PLAINS;
}
export function tileForSample(sample) {
  const { elevation, moisture, temperature, volcanic, road, town } = sample;
  if (town > 0.93 && elevation >= 0.42 && elevation < 0.68) {
    return TILE.TOWN;
  }
  if (road > 0.965 && elevation >= 0.42 && elevation < 0.75) {
    return TILE.ROAD;
  }
  if (volcanic > 0.9 && elevation > 0.58) {
    return TILE.LAVA;
  }
  if (elevation < 0.3) {
    return TILE.DEEP_WATER;
  }
  if (elevation < 0.4) {
    return TILE.WATER;
  }
  if (elevation < 0.44) {
    return TILE.SAND;
  }
  if (elevation > 0.86) {
    return temperature < 0.4 ? TILE.SNOW : TILE.MOUNTAIN;
  }
  if (elevation > 0.74) {
    return TILE.ROCK;
  }
  if (temperature < 0.26) {
    return TILE.SNOW;
  }
  if (temperature > 0.72 && moisture < 0.32) {
    return TILE.DESERT;
  }
  if (moisture > 0.74 && elevation < 0.54) {
    return TILE.SWAMP;
  }
  if (moisture > 0.55) {
    return TILE.FOREST;
  }
  return TILE.GRASS;
}
export class Chunk {
  constructor(cx, cy, size, seed) {
    this.cx = cx;
    this.cy = cy;
    this.size = size;
    this.seed = seed;
    this.key = chunkKey(cx, cy);
    this.tiles = new Uint8Array(size * size);
    this.elevation = new Float32Array(size * size);
    this.moisture = new Float32Array(size * size);
    this.temperature = new Float32Array(size * size);
    this.resources = [];
    this.spawnPoints = [];
    this.biomeCounts = new Map();
    this.dominantBiome = BIOME.PLAINS;
    this.lod = 0;
    this.loadedAtTick = 0;
    this.lastTouchedTick = 0;
    this.dirty = false;
    this.modifications = new Map();
    this.generate();
  }
  index(localX, localY) {
    return localY * this.size + localX;
  }
  inBounds(localX, localY) {
    return localX >= 0 && localY >= 0 && localX < this.size && localY < this.size;
  }
  sampleAt(worldX, worldY) {
    const scale = 0.012;
    const elevationNoise = fbm2D(this.seed, worldX * scale, worldY * scale, { octaves: 5, salt: 1 });
    const ridge = ridgedNoise2D(this.seed, worldX * scale * 0.7, worldY * scale * 0.7, { octaves: 3, salt: 9 });
    const elevation = clamp01(elevationNoise * 0.78 + ridge * 0.32 - 0.05);
    const moisture = fbm2D(this.seed, worldX * scale * 0.8 + 500, worldY * scale * 0.8 - 500, { octaves: 4, salt: 21 });
    const latitude = clamp01(0.5 + worldY * 0.0006);
    const tempNoise = fbm2D(this.seed, worldX * scale * 0.5 - 900, worldY * scale * 0.5 + 900, { octaves: 3, salt: 33 });
    const temperature = clamp01(tempNoise * 0.65 + latitude * 0.45 - elevation * 0.35);
    const volcanic = fbm2D(this.seed, worldX * scale * 0.35 + 2000, worldY * scale * 0.35, { octaves: 3, salt: 55 });
    const vor = voronoi2D(this.seed, worldX * 0.004, worldY * 0.004, 71);
    const road = vor.edgeDistance < 0.015 ? 0.99 : 0;
    const townNoise = hashToUnit(this.seed, vor.cellX, vor.cellY, 99);
    const town = vor.distance < 0.08 && townNoise > 0.55 ? 0.97 : 0;
    return { elevation, moisture, temperature, volcanic, road, town };
  }
  generate() {
    const origin = chunkOrigin(this.cx, this.cy, this.size);
    const rng = new Rng(hashCoords(this.seed, this.cx, this.cy, 1234));
    for (let ly = 0; ly < this.size; ly++) {
      for (let lx = 0; lx < this.size; lx++) {
        const wx = origin.x + lx;
        const wy = origin.y + ly;
        const sample = this.sampleAt(wx, wy);
        const idx = this.index(lx, ly);
        this.tiles[idx] = tileForSample(sample);
        this.elevation[idx] = sample.elevation;
        this.moisture[idx] = sample.moisture;
        this.temperature[idx] = sample.temperature;
        const biome = classifyBiome(sample.elevation, sample.moisture, sample.temperature, sample.volcanic);
        this.biomeCounts.set(biome, (this.biomeCounts.get(biome) || 0) + 1);
      }
    }
    let bestBiome = BIOME.PLAINS;
    let bestCount = -1;
    for (const [biome, count] of this.biomeCounts) {
      if (count > bestCount) {
        bestCount = count;
        bestBiome = biome;
      }
    }
    this.dominantBiome = bestBiome;
    this.generateResources(rng, origin);
    this.generateSpawnPoints(rng, origin);
    return this;
  }
  generateResources(rng, origin) {
    const resourceKinds = BIOME_RESOURCES[this.dominantBiome] || BIOME_RESOURCES[BIOME.PLAINS];
    const attempts = Math.floor(this.size * this.size * 0.08);
    for (let i = 0; i < attempts; i++) {
      const lx = rng.int(0, this.size - 1);
      const ly = rng.int(0, this.size - 1);
      const tile = this.tiles[this.index(lx, ly)];
      const info = TILE_INFO[tile];
      if (!info.walkable) {
        continue;
      }
      if (!rng.chance(0.32)) {
        continue;
      }
      const kind = rng.pick(resourceKinds);
      const richness = 1 + Math.floor(rng.gaussian(2, 1.2));
      this.resources.push({
        id: `${this.key}:res:${this.resources.length}`,
        kind,
        x: origin.x + lx + rng.next(),
        y: origin.y + ly + rng.next(),
        amount: clamp(richness, 1, 8),
        maxAmount: clamp(richness, 1, 8),
        respawnTicks: rng.int(200, 900),
        depletedUntilTick: 0,
      });
    }
    return this.resources;
  }
  generateSpawnPoints(rng, origin) {
    const mobs = BIOME_MOB_TABLES[this.dominantBiome] || BIOME_MOB_TABLES[BIOME.PLAINS];
    const count = rng.int(2, 6);
    for (let i = 0; i < count; i++) {
      let placed = false;
      for (let attempt = 0; attempt < 24 && !placed; attempt++) {
        const lx = rng.int(0, this.size - 1);
        const ly = rng.int(0, this.size - 1);
        const tile = this.tiles[this.index(lx, ly)];
        if (!TILE_INFO[tile].walkable) {
          continue;
        }
        if (tile === TILE.TOWN) {
          continue;
        }
        this.spawnPoints.push({
          id: `${this.key}:spawn:${i}`,
          mobKind: rng.pick(mobs),
          x: origin.x + lx + 0.5,
          y: origin.y + ly + 0.5,
          radius: rng.range(3, 9),
          maxAlive: rng.int(1, 4),
          respawnTicks: rng.int(120, 600),
          levelBand: this.levelBand(),
        });
        placed = true;
      }
    }
    return this.spawnPoints;
  }
  levelBand() {
    const distance = Math.hypot(this.cx, this.cy);
    const base = 1 + Math.floor(distance * 2.5);
    return { min: base, max: base + 4 };
  }
  tileAtLocal(lx, ly) {
    if (!this.inBounds(lx, ly)) {
      return null;
    }
    return this.tiles[this.index(lx, ly)];
  }
  setTileLocal(lx, ly, tile) {
    if (!this.inBounds(lx, ly)) {
      throw new RangeError("tile outside chunk");
    }
    if (!TILE_INFO[tile]) {
      throw new RangeError(`unknown tile ${tile}`);
    }
    const idx = this.index(lx, ly);
    this.tiles[idx] = tile;
    this.modifications.set(idx, tile);
    this.dirty = true;
    return tile;
  }
  walkableLocal(lx, ly, canSwim = false) {
    const tile = this.tileAtLocal(lx, ly);
    if (tile === null) {
      return false;
    }
    const info = TILE_INFO[tile];
    return info.walkable || (canSwim && info.swim);
  }
  speedFactorLocal(lx, ly) {
    const tile = this.tileAtLocal(lx, ly);
    if (tile === null) {
      return 0;
    }
    return TILE_INFO[tile].speedFactor;
  }
  harvestResource(resourceId, tick) {
    const resource = this.resources.find((r) => r.id === resourceId);
    if (!resource) {
      return { ok: false, reason: "not_found" };
    }
    if (resource.amount <= 0) {
      return { ok: false, reason: "depleted", respawnAt: resource.depletedUntilTick };
    }
    resource.amount -= 1;
    if (resource.amount === 0) {
      resource.depletedUntilTick = tick + resource.respawnTicks;
    }
    this.dirty = true;
    return { ok: true, kind: resource.kind, remaining: resource.amount };
  }
  tickResources(tick) {
    let respawned = 0;
    for (const resource of this.resources) {
      if (resource.amount === 0 && tick >= resource.depletedUntilTick) {
        resource.amount = resource.maxAmount;
        respawned++;
      }
    }
    return respawned;
  }
  checksum() {
    let hash = 2166136261;
    for (let i = 0; i < this.tiles.length; i++) {
      hash ^= this.tiles[i] + i;
      hash = Math.imul(hash, 16777619);
    }
    for (const resource of this.resources) {
      hash ^= resource.amount * 31 + resource.kind.length;
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }
  serialize() {
    return {
      cx: this.cx,
      cy: this.cy,
      size: this.size,
      seed: this.seed,
      dominantBiome: this.dominantBiome,
      modifications: [...this.modifications.entries()],
      resources: this.resources.map((r) => ({ ...r })),
      checksum: this.checksum(),
    };
  }
  static deserialize(data) {
    const chunk = new Chunk(data.cx, data.cy, data.size, data.seed);
    for (const [idx, tile] of data.modifications || []) {
      chunk.tiles[idx] = tile;
      chunk.modifications.set(idx, tile);
    }
    if (Array.isArray(data.resources)) {
      chunk.resources = data.resources.map((r) => ({ ...r }));
    }
    chunk.dirty = false;
    return chunk;
  }
  lodSummary() {
    if (this.lod === 0) {
      return { key: this.key, lod: 0, tiles: this.tiles.length, resources: this.resources.length, spawns: this.spawnPoints.length };
    }
    if (this.lod === 1) {
      return { key: this.key, lod: 1, dominantBiome: this.dominantBiome, resources: this.resources.length, spawns: this.spawnPoints.length };
    }
    return { key: this.key, lod: 2, dominantBiome: this.dominantBiome };
  }
}
export class World {
  constructor(options = {}) {
    this.seed = options.seed ?? 1337;
    this.chunkSize = options.chunkSize ?? 32;
    this.viewRadius = options.viewRadius ?? 2;
    this.maxLoadedChunks = options.maxLoadedChunks ?? 256;
    this.chunks = new Map();
    this.tickCount = 0;
    this.loadCount = 0;
    this.unloadCount = 0;
    this.savedChunks = new Map();
  }
  ensureChunk(cx, cy) {
    const key = chunkKey(cx, cy);
    const existing = this.chunks.get(key);
    if (existing) {
      existing.lastTouchedTick = this.tickCount;
      return existing;
    }
    let chunk;
    const saved = this.savedChunks.get(key);
    if (saved) {
      chunk = Chunk.deserialize(saved);
    } else {
      chunk = new Chunk(cx, cy, this.chunkSize, this.seed);
    }
    chunk.loadedAtTick = this.tickCount;
    chunk.lastTouchedTick = this.tickCount;
    this.chunks.set(key, chunk);
    this.loadCount++;
    this.evictIfNeeded();
    return chunk;
  }
  evictIfNeeded() {
    while (this.chunks.size > this.maxLoadedChunks) {
      let oldestKey = null;
      let oldestTick = Infinity;
      for (const [key, chunk] of this.chunks) {
        if (chunk.lastTouchedTick < oldestTick) {
          oldestTick = chunk.lastTouchedTick;
          oldestKey = key;
        }
      }
      if (oldestKey === null) {
        break;
      }
      this.unloadChunkByKey(oldestKey);
    }
  }
  unloadChunk(cx, cy) {
    return this.unloadChunkByKey(chunkKey(cx, cy));
  }
  unloadChunkByKey(key) {
    const chunk = this.chunks.get(key);
    if (!chunk) {
      return false;
    }
    if (chunk.dirty || chunk.modifications.size > 0) {
      this.savedChunks.set(key, chunk.serialize());
    }
    this.chunks.delete(key);
    this.unloadCount++;
    return true;
  }
  chunkAtWorld(x, y) {
    const { cx, cy } = worldToChunk(x, y, this.chunkSize);
    return this.ensureChunk(cx, cy);
  }
  tileAtWorld(x, y) {
    const chunk = this.chunkAtWorld(x, y);
    const origin = chunkOrigin(chunk.cx, chunk.cy, this.chunkSize);
    const lx = Math.floor(x - origin.x);
    const ly = Math.floor(y - origin.y);
    return chunk.tileAtLocal(lx, ly);
  }
  tileInfoAtWorld(x, y) {
    const tile = this.tileAtWorld(x, y);
    return TILE_INFO[tile];
  }
  isWalkable(x, y, canSwim = false) {
    const chunk = this.chunkAtWorld(x, y);
    const origin = chunkOrigin(chunk.cx, chunk.cy, this.chunkSize);
    return chunk.walkableLocal(Math.floor(x - origin.x), Math.floor(y - origin.y), canSwim);
  }
  speedFactorAt(x, y) {
    const chunk = this.chunkAtWorld(x, y);
    const origin = chunkOrigin(chunk.cx, chunk.cy, this.chunkSize);
    return chunk.speedFactorLocal(Math.floor(x - origin.x), Math.floor(y - origin.y));
  }
  setTileAtWorld(x, y, tile) {
    const chunk = this.chunkAtWorld(x, y);
    const origin = chunkOrigin(chunk.cx, chunk.cy, this.chunkSize);
    return chunk.setTileLocal(Math.floor(x - origin.x), Math.floor(y - origin.y), tile);
  }
  loadAround(x, y, radius = this.viewRadius) {
    const center = worldToChunk(x, y, this.chunkSize);
    const loaded = [];
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const chunk = this.ensureChunk(center.cx + dx, center.cy + dy);
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        chunk.lod = dist <= 1 ? 0 : dist <= 3 ? 1 : 2;
        loaded.push(chunk);
      }
    }
    return loaded;
  }
  unloadFarFrom(x, y, keepRadius = this.viewRadius + 1) {
    const center = worldToChunk(x, y, this.chunkSize);
    let unloaded = 0;
    for (const chunk of [...this.chunks.values()]) {
      const dist = Math.max(Math.abs(chunk.cx - center.cx), Math.abs(chunk.cy - center.cy));
      if (dist > keepRadius) {
        this.unloadChunk(chunk.cx, chunk.cy);
        unloaded++;
      }
    }
    return unloaded;
  }
  updateLod(x, y) {
    const center = worldToChunk(x, y, this.chunkSize);
    for (const chunk of this.chunks.values()) {
      const dist = Math.max(Math.abs(chunk.cx - center.cx), Math.abs(chunk.cy - center.cy));
      chunk.lod = dist <= 1 ? 0 : dist <= 3 ? 1 : 2;
    }
  }
  nearestWalkable(x, y, maxRadius = 24) {
    if (this.isWalkable(x, y)) {
      return { x, y };
    }
    for (let radius = 1; radius <= maxRadius; radius++) {
      for (let angleStep = 0; angleStep < radius * 8; angleStep++) {
        const angle = (angleStep / (radius * 8)) * Math.PI * 2;
        const nx = x + Math.cos(angle) * radius;
        const ny = y + Math.sin(angle) * radius;
        if (this.isWalkable(nx, ny)) {
          return { x: nx, y: ny };
        }
      }
    }
    return null;
  }
  findPath(startX, startY, goalX, goalY, maxSteps = 4000) {
    const start = { x: Math.floor(startX), y: Math.floor(startY) };
    const goal = { x: Math.floor(goalX), y: Math.floor(goalY) };
    if (!this.isWalkable(goal.x + 0.5, goal.y + 0.5)) {
      return null;
    }
    const open = [{ ...start, g: 0, f: 0, parent: null }];
    const visited = new Map();
    const keyOf = (p) => `${p.x},${p.y}`;
    visited.set(keyOf(start), open[0]);
    const directions = [
      { x: 1, y: 0, cost: 1 },
      { x: -1, y: 0, cost: 1 },
      { x: 0, y: 1, cost: 1 },
      { x: 0, y: -1, cost: 1 },
      { x: 1, y: 1, cost: Math.SQRT2 },
      { x: 1, y: -1, cost: Math.SQRT2 },
      { x: -1, y: 1, cost: Math.SQRT2 },
      { x: -1, y: -1, cost: Math.SQRT2 },
    ];
    let steps = 0;
    while (open.length > 0 && steps < maxSteps) {
      steps++;
      let bestIndex = 0;
      for (let i = 1; i < open.length; i++) {
        if (open[i].f < open[bestIndex].f) {
          bestIndex = i;
        }
      }
      const current = open.splice(bestIndex, 1)[0];
      if (current.x === goal.x && current.y === goal.y) {
        const path = [];
        let node = current;
        while (node) {
          path.push({ x: node.x + 0.5, y: node.y + 0.5 });
          node = node.parent;
        }
        return path.reverse();
      }
      for (const dir of directions) {
        const nx = current.x + dir.x;
        const ny = current.y + dir.y;
        if (!this.isWalkable(nx + 0.5, ny + 0.5)) {
          continue;
        }
        if (dir.x !== 0 && dir.y !== 0) {
          const sideA = this.isWalkable(current.x + dir.x + 0.5, current.y + 0.5);
          const sideB = this.isWalkable(current.x + 0.5, current.y + dir.y + 0.5);
          if (!sideA && !sideB) {
            continue;
          }
        }
        const speed = this.speedFactorAt(nx + 0.5, ny + 0.5);
        const g = current.g + dir.cost / Math.max(speed, 0.1);
        const key = `${nx},${ny}`;
        const previous = visited.get(key);
        if (previous && previous.g <= g) {
          continue;
        }
        const heuristic = Math.hypot(goal.x - nx, goal.y - ny);
        const node = { x: nx, y: ny, g, f: g + heuristic, parent: current };
        visited.set(key, node);
        open.push(node);
      }
    }
    return null;
  }
  resourcesNear(x, y, radius) {
    const chunks = this.loadAround(x, y, Math.ceil(radius / this.chunkSize) + 1);
    const out = [];
    for (const chunk of chunks) {
      for (const resource of chunk.resources) {
        const dist = Math.hypot(resource.x - x, resource.y - y);
        if (dist <= radius && resource.amount > 0) {
          out.push({ ...resource, distance: dist, chunkKey: chunk.key });
        }
      }
    }
    out.sort((a, b) => a.distance - b.distance);
    return out;
  }
  spawnPointsNear(x, y, radius) {
    const chunks = this.loadAround(x, y, Math.ceil(radius / this.chunkSize) + 1);
    const out = [];
    for (const chunk of chunks) {
      for (const spawn of chunk.spawnPoints) {
        const dist = Math.hypot(spawn.x - x, spawn.y - y);
        if (dist <= radius) {
          out.push({ ...spawn, distance: dist, chunkKey: chunk.key });
        }
      }
    }
    out.sort((a, b) => a.distance - b.distance);
    return out;
  }
  tick() {
    this.tickCount++;
    let respawned = 0;
    for (const chunk of this.chunks.values()) {
      if (chunk.lod === 0) {
        respawned += chunk.tickResources(this.tickCount);
      }
    }
    return { tick: this.tickCount, respawned, loadedChunks: this.chunks.size };
  }
  stats() {
    const biomeHistogram = {};
    let resources = 0;
    let spawns = 0;
    for (const chunk of this.chunks.values()) {
      biomeHistogram[chunk.dominantBiome] = (biomeHistogram[chunk.dominantBiome] || 0) + 1;
      resources += chunk.resources.length;
      spawns += chunk.spawnPoints.length;
    }
    return {
      seed: this.seed,
      loadedChunks: this.chunks.size,
      savedChunks: this.savedChunks.size,
      loadCount: this.loadCount,
      unloadCount: this.unloadCount,
      resources,
      spawns,
      biomeHistogram,
      tick: this.tickCount,
    };
  }
}
export function mobKindsForBiome(biome) {
  return [...(BIOME_MOB_TABLES[biome] || [])];
}
export function resourcesForBiome(biome) {
  return [...(BIOME_RESOURCES[biome] || [])];
}
