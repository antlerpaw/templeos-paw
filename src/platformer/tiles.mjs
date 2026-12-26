export const TILE_SIZE = 16;
export const Tile = Object.freeze({
  Empty: 0,
  Solid: 1,
  CloudSolid: 2,
  OneWay: 3,
  SlopeUp: 4,
  SlopeDown: 5,
  ConveyorLeft: 6,
  ConveyorRight: 7,
  Spikes: 8,
  Water: 9,
  Door: 10,
  Crate: 11,
  Ice: 12,
  BouncyCloud: 13,
  Ladder: 14,
  HiddenBlock: 15,
});
export const TILE_DEFS = Object.freeze({
  [Tile.Empty]: { name: "empty", char: ".", solid: false, cute: "open sky" },
  [Tile.Solid]: { name: "solid", char: "#", solid: true, cute: "sata andagi brick" },
  [Tile.CloudSolid]: { name: "cloudSolid", char: "@", solid: true, cute: "firm cloud" },
  [Tile.OneWay]: { name: "oneWay", char: "=", solid: false, oneWay: true, cute: "cloud shelf" },
  [Tile.SlopeUp]: { name: "slopeUp", char: "/", solid: false, slope: "up", cute: "cloud ramp up" },
  [Tile.SlopeDown]: { name: "slopeDown", char: "\\", solid: false, slope: "down", cute: "cloud ramp down" },
  [Tile.ConveyorLeft]: { name: "conveyorLeft", char: "<", solid: true, conveyor: -72, cute: "wind belt left" },
  [Tile.ConveyorRight]: { name: "conveyorRight", char: ">", solid: true, conveyor: 72, cute: "wind belt right" },
  [Tile.Spikes]: { name: "spikes", char: "^", solid: false, hazard: 1, cute: "prickly star thorns" },
  [Tile.Water]: { name: "water", char: "~", solid: false, hazard: 1, cute: "sleepy pond" },
  [Tile.Door]: { name: "door", char: "D", solid: true, door: true, cute: "mochi door" },
  [Tile.Crate]: { name: "crate", char: "X", solid: true, breakable: true, cute: "snack crate" },
  [Tile.Ice]: { name: "ice", char: "I", solid: true, frictionScale: 0.12, cute: "frosting ice" },
  [Tile.BouncyCloud]: { name: "bouncyCloud", char: "b", solid: false, bounce: 430, cute: "bouncy cloud" },
  [Tile.Ladder]: { name: "ladder", char: "H", solid: false, ladder: true, cute: "ribbon ladder" },
  [Tile.HiddenBlock]: { name: "hiddenBlock", char: "?", solid: true, hidden: true, cute: "secret snack block" },
});
export const ENTITY_CHARS = Object.freeze({
  P: "playerSpawn",
  G: "goal",
  o: "sataCoin",
  O: "bigSata",
  s: "star",
  g: "gem",
  h: "heart",
  C: "checkpoint",
  K: "key",
  S: "spring",
  e: "patrol",
  c: "chaser",
  f: "flyer",
  B: "boss",
  m: "movingH",
  n: "movingV",
  t: "sign",
  a: "extraLife",
  d: "dashOrb",
  w: "doubleJumpOrb",
});
const CHAR_TO_TILE = new Map(Object.values(TILE_DEFS).map((def) => [def.char, def]));
const TILE_BY_CHAR = new Map();
for (const [code, def] of Object.entries(TILE_DEFS)) {
  TILE_BY_CHAR.set(def.char, Number(code));
}
export function tileDef(code) {
  return TILE_DEFS[code] ?? TILE_DEFS[Tile.Empty];
}
export function isSolidCode(code) {
  return Boolean(tileDef(code).solid);
}
export function isHazardCode(code) {
  return Boolean(tileDef(code).hazard);
}
export class TileMap {
  constructor(width, height, fill = Tile.Empty) {
    if (!Number.isInteger(width) || width <= 0) {
      throw new RangeError("tilemap width must be a positive integer");
    }
    if (!Number.isInteger(height) || height <= 0) {
      throw new RangeError("tilemap height must be a positive integer");
    }
    this.width = width;
    this.height = height;
    this.tiles = new Uint8Array(width * height);
    if (fill !== Tile.Empty) {
      this.tiles.fill(fill);
    }
    this.tileSize = TILE_SIZE;
  }
  get pixelWidth() {
    return this.width * this.tileSize;
  }
  get pixelHeight() {
    return this.height * this.tileSize;
  }
  inBounds(tx, ty) {
    return tx >= 0 && ty >= 0 && tx < this.width && ty < this.height;
  }
  index(tx, ty) {
    return ty * this.width + tx;
  }
  get(tx, ty) {
    if (!this.inBounds(tx, ty)) {
      return Tile.Solid;
    }
    return this.tiles[this.index(tx, ty)];
  }
  getOrEmpty(tx, ty) {
    if (!this.inBounds(tx, ty)) {
      return Tile.Empty;
    }
    return this.tiles[this.index(tx, ty)];
  }
  set(tx, ty, code) {
    if (!this.inBounds(tx, ty)) {
      return false;
    }
    this.tiles[this.index(tx, ty)] = code;
    return true;
  }
  fillRect(tx, ty, w, h, code) {
    let changed = 0;
    for (let y = ty; y < ty + h; y += 1) {
      for (let x = tx; x < tx + w; x += 1) {
        if (this.set(x, y, code)) {
          changed += 1;
        }
      }
    }
    return changed;
  }
  worldToTile(x, y) {
    return { tx: Math.floor(x / this.tileSize), ty: Math.floor(y / this.tileSize) };
  }
  tileToWorld(tx, ty) {
    return { x: tx * this.tileSize, y: ty * this.tileSize };
  }
  tileCenter(tx, ty) {
    return { x: tx * this.tileSize + this.tileSize / 2, y: ty * this.tileSize + this.tileSize / 2 };
  }
  tileAtWorld(x, y) {
    const { tx, ty } = this.worldToTile(x, y);
    return this.get(tx, ty);
  }
  isSolidAt(tx, ty) {
    return isSolidCode(this.get(tx, ty));
  }
  isOneWayAt(tx, ty) {
    return Boolean(tileDef(this.get(tx, ty)).oneWay);
  }
  isSlopeAt(tx, ty) {
    return Boolean(tileDef(this.get(tx, ty)).slope);
  }
  isHazardAt(tx, ty) {
    return isHazardCode(this.get(tx, ty));
  }
  isStandableAt(tx, ty) {
    const below = this.get(tx, ty + 1);
    const here = this.get(tx, ty);
    if (isSolidCode(here) || isHazardCode(here)) {
      return false;
    }
    if (isSolidCode(below) || tileDef(below).oneWay || tileDef(below).slope) {
      return true;
    }
    return Boolean(tileDef(here).slope);
  }
  conveyorSpeedAt(tx, ty) {
    return tileDef(this.get(tx, ty)).conveyor ?? 0;
  }
  slopeSurfaceY(tx, ty, worldX) {
    const code = this.get(tx, ty);
    const left = tx * this.tileSize;
    const top = ty * this.tileSize;
    const frac = Math.max(0, Math.min(1, (worldX - left) / this.tileSize));
    if (code === Tile.SlopeUp) {
      return top + this.tileSize - frac * this.tileSize;
    }
    if (code === Tile.SlopeDown) {
      return top + frac * this.tileSize;
    }
    return null;
  }
  tilesInRect(rect) {
    const startX = Math.floor(rect.x / this.tileSize);
    const startY = Math.floor(rect.y / this.tileSize);
    const endX = Math.floor((rect.x + rect.w - 0.001) / this.tileSize);
    const endY = Math.floor((rect.y + rect.h - 0.001) / this.tileSize);
    const found = [];
    for (let ty = startY; ty <= endY; ty += 1) {
      for (let tx = startX; tx <= endX; tx += 1) {
        found.push({ tx, ty, code: this.get(tx, ty) });
      }
    }
    return found;
  }
  findTiles(code) {
    const found = [];
    for (let ty = 0; ty < this.height; ty += 1) {
      for (let tx = 0; tx < this.width; tx += 1) {
        if (this.tiles[this.index(tx, ty)] === code) {
          found.push({ tx, ty });
        }
      }
    }
    return found;
  }
  countTiles(code) {
    let total = 0;
    for (const tile of this.tiles) {
      if (tile === code) {
        total += 1;
      }
    }
    return total;
  }
  autotileMask(tx, ty) {
    const center = this.get(tx, ty);
    if (!isSolidCode(center)) {
      return 0;
    }
    let mask = 0;
    if (isSolidCode(this.get(tx, ty - 1))) {
      mask |= 1;
    }
    if (isSolidCode(this.get(tx + 1, ty))) {
      mask |= 2;
    }
    if (isSolidCode(this.get(tx, ty + 1))) {
      mask |= 4;
    }
    if (isSolidCode(this.get(tx - 1, ty))) {
      mask |= 8;
    }
    if (isSolidCode(this.get(tx + 1, ty - 1))) {
      mask |= 16;
    }
    if (isSolidCode(this.get(tx + 1, ty + 1))) {
      mask |= 32;
    }
    if (isSolidCode(this.get(tx - 1, ty + 1))) {
      mask |= 64;
    }
    if (isSolidCode(this.get(tx - 1, ty - 1))) {
      mask |= 128;
    }
    return mask;
  }
  exposedEdges(tx, ty) {
    return {
      top: !isSolidCode(this.get(tx, ty - 1)),
      right: !isSolidCode(this.get(tx + 1, ty)),
      bottom: !isSolidCode(this.get(tx, ty + 1)),
      left: !isSolidCode(this.get(tx - 1, ty)),
    };
  }
  clone() {
    const copy = new TileMap(this.width, this.height);
    copy.tiles.set(this.tiles);
    return copy;
  }
  toRows(entityOverlay = null) {
    const rows = [];
    for (let ty = 0; ty < this.height; ty += 1) {
      let row = "";
      for (let tx = 0; tx < this.width; tx += 1) {
        const overlay = entityOverlay?.get(`${tx},${ty}`);
        row += overlay ?? tileDef(this.tiles[this.index(tx, ty)]).char;
      }
      rows.push(row);
    }
    return rows;
  }
  serialize() {
    return { width: this.width, height: this.height, rows: this.toRows() };
  }
  static deserialize(data) {
    if (!data || !Array.isArray(data.rows)) {
      throw new TypeError("tilemap data requires rows");
    }
    const height = data.rows.length;
    const width = Math.max(...data.rows.map((row) => row.length));
    const map = new TileMap(width, height);
    data.rows.forEach((row, ty) => {
      for (let tx = 0; tx < row.length; tx += 1) {
        const code = TILE_BY_CHAR.get(row[tx]);
        if (code !== undefined) {
          map.set(tx, ty, code);
        }
      }
    });
    return map;
  }
}
export function normalizeRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new TypeError("level rows must be a non-empty array of strings");
  }
  const width = Math.max(...rows.map((row) => String(row).length));
  return rows.map((row) => String(row).padEnd(width, "."));
}
export function parseAsciiLevel(rows, meta = {}) {
  const normalized = normalizeRows(rows);
  const height = normalized.length;
  const width = normalized[0].length;
  const map = new TileMap(width, height);
  const entities = [];
  let spawn = null;
  let goal = null;
  const warnings = [];
  normalized.forEach((row, ty) => {
    for (let tx = 0; tx < width; tx += 1) {
      const char = row[tx];
      const tileCode = TILE_BY_CHAR.get(char);
      if (tileCode !== undefined && char !== ".") {
        map.set(tx, ty, tileCode);
        continue;
      }
      const kind = ENTITY_CHARS[char];
      if (kind) {
        const center = map.tileCenter(tx, ty);
        const entity = { kind, tx, ty, x: center.x, y: center.y, char };
        entities.push(entity);
        if (kind === "playerSpawn") {
          if (spawn) {
            warnings.push("multiple player spawns, keeping the first");
          } else {
            spawn = entity;
          }
        }
        if (kind === "goal") {
          goal = entity;
        }
        continue;
      }
      if (char !== "." && char !== " ") {
        warnings.push(`unknown level character '${char}' at ${tx},${ty}`);
      }
    }
  });
  if (!spawn) {
    warnings.push("level has no player spawn, using top-left free cell");
    spawn = { kind: "playerSpawn", tx: 1, ty: 1, x: 24, y: 24, char: "P" };
  }
  if (!goal) {
    warnings.push("level has no goal");
  }
  return {
    id: meta.id ?? "unnamed-level",
    name: meta.name ?? "Untitled Cloud",
    theme: meta.theme ?? "sata-sky",
    parTime: meta.parTime ?? 90,
    timeLimit: meta.timeLimit ?? null,
    requireBoss: Boolean(meta.requireBoss),
    seed: meta.seed ?? null,
    map,
    entities,
    spawn,
    goal,
    warnings,
    rows: normalized,
    width,
    height,
  };
}
export function parseJsonLevel(data) {
  if (!data || typeof data !== "object") {
    throw new TypeError("JSON level must be an object");
  }
  const rows = data.rows ?? data.tiles ?? data.map;
  if (!Array.isArray(rows)) {
    throw new TypeError("JSON level requires a rows array");
  }
  const level = parseAsciiLevel(rows, data);
  if (Array.isArray(data.entities)) {
    for (const raw of data.entities) {
      if (!raw || typeof raw.kind !== "string") {
        continue;
      }
      const tx = raw.tx ?? Math.floor((raw.x ?? 0) / TILE_SIZE);
      const ty = raw.ty ?? Math.floor((raw.y ?? 0) / TILE_SIZE);
      const center = level.map.tileCenter(tx, ty);
      level.entities.push({
        kind: raw.kind,
        tx,
        ty,
        x: raw.x ?? center.x,
        y: raw.y ?? center.y,
        char: raw.char ?? "?",
        props: raw.props ?? {},
      });
    }
  }
  if (Array.isArray(data.movingPlatforms)) {
    level.movingPlatformSpecs = data.movingPlatforms.map((spec) => ({ ...spec }));
  }
  if (data.spawn && typeof data.spawn.x === "number") {
    level.spawn = { kind: "playerSpawn", x: data.spawn.x, y: data.spawn.y, tx: 0, ty: 0, char: "P" };
  }
  return level;
}
export function levelToJson(level) {
  const overlay = new Map();
  for (const entity of level.entities) {
    if (entity.char && entity.char !== "?") {
      overlay.set(`${entity.tx},${entity.ty}`, entity.char);
    }
  }
  return {
    id: level.id,
    name: level.name,
    theme: level.theme,
    parTime: level.parTime,
    timeLimit: level.timeLimit,
    requireBoss: level.requireBoss,
    seed: level.seed,
    rows: level.map.toRows(overlay),
    entities: level.entities.map((entity) => ({
      kind: entity.kind,
      tx: entity.tx,
      ty: entity.ty,
      x: entity.x,
      y: entity.y,
      props: entity.props ?? {},
    })),
  };
}
export function validateLevel(level) {
  const problems = [];
  const warnings = [...(level.warnings ?? [])];
  if (!level.spawn) {
    problems.push("missing player spawn");
  }
  if (!level.goal) {
    problems.push("missing goal");
  }
  if (level.map.width < 8 || level.map.height < 6) {
    problems.push("level is too small to play");
  }
  const solids = level.map.countTiles(Tile.Solid) + level.map.countTiles(Tile.CloudSolid);
  if (solids === 0) {
    problems.push("level has no solid ground");
  }
  const coins = level.entities.filter((entity) => entity.kind === "sataCoin").length;
  if (coins === 0) {
    warnings.push("level has no sata andagi coins");
  }
  const checkpoints = level.entities.filter((entity) => entity.kind === "checkpoint").length;
  if (level.map.width > 60 && checkpoints === 0) {
    warnings.push("long level without a checkpoint may feel harsh");
  }
  const bosses = level.entities.filter((entity) => entity.kind === "boss").length;
  if (bosses > 1) {
    warnings.push("more than one boss is present");
  }
  if (level.requireBoss && bosses === 0) {
    problems.push("level requires a boss but none is placed");
  }
  return { ok: problems.length === 0, problems, warnings, solids, coins, checkpoints, bosses };
}
export function knownLevelChars() {
  return [...CHAR_TO_TILE.keys(), ...Object.keys(ENTITY_CHARS)].sort();
}
