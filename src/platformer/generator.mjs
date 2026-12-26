import { SeededRng, makeSeedLabel } from "./rng.mjs";
import { parseAsciiLevel, Tile, TILE_SIZE, validateLevel } from "./tiles.mjs";
const NAME_HEADS = ["Sata", "Cloud", "Mochi", "Sorbet", "Pudding", "Marshmallow", "Custard", "Bubble"];
const NAME_TAILS = ["Meadow", "Bakery", "Garden", "Picnic", "Terrace", "Lagoon", "Observatory", "Nap Hill"];
const THEME_NAMES = ["sata-sky", "cloud-picnic", "bakery-wind", "sorbet-dusk", "mochi-garden", "night-snack"];
export const JUMP_LIMITS = Object.freeze({
  maxGapTiles: 4,
  maxRiseTiles: 3,
  maxFallTiles: 8,
  doubleJumpRiseTiles: 5,
  dashGapTiles: 7,
});
function emptyGrid(width, height) {
  return Array.from({ length: height }, () => Array.from({ length: width }, () => "."));
}
function gridToRows(grid) {
  return grid.map((row) => row.join(""));
}
function placePlatform(grid, x, y, length, char = "=") {
  let placed = 0;
  for (let index = 0; index < length; index += 1) {
    const tx = x + index;
    if (tx >= 0 && tx < grid[0].length && y >= 0 && y < grid.length) {
      if (grid[y][tx] === "." || grid[y][tx] === "^" || grid[y][tx] === "~") {
        grid[y][tx] = char;
        placed += 1;
      }
    }
  }
  return placed;
}
function clearAbove(grid, x, y, length, clearance = 3) {
  for (let dy = 1; dy <= clearance; dy += 1) {
    for (let index = 0; index < length; index += 1) {
      const tx = x + index;
      const ty = y - dy;
      if (ty >= 0 && tx >= 0 && tx < grid[0].length) {
        if (grid[ty][tx] === "#" || grid[ty][tx] === "=") {
          grid[ty][tx] = ".";
        }
      }
    }
  }
}
export function standableCells(map) {
  const cells = [];
  for (let ty = 0; ty < map.height; ty += 1) {
    for (let tx = 0; tx < map.width; tx += 1) {
      if (map.isStandableAt(tx, ty)) {
        cells.push({ tx, ty });
      }
    }
  }
  return cells;
}
function hasClearance(map, tx, ty) {
  const above = map.getOrEmpty(tx, ty - 1);
  return above !== Tile.Solid && above !== Tile.CloudSolid && above !== Tile.Door;
}
export function computeReachable(map, spawn, limits = JUMP_LIMITS) {
  const startTx = spawn.tx;
  let startTy = spawn.ty;
  if (!map.isStandableAt(startTx, startTy)) {
    for (let ty = spawn.ty; ty < map.height; ty += 1) {
      if (map.isStandableAt(startTx, ty)) {
        startTy = ty;
        break;
      }
    }
  }
  const standable = new Set(standableCells(map).map((cell) => `${cell.tx},${cell.ty}`));
  const visited = new Set();
  const queue = [{ tx: startTx, ty: startTy }];
  visited.add(`${startTx},${startTy}`);
  while (queue.length > 0) {
    const current = queue.shift();
    for (let dx = -limits.dashGapTiles; dx <= limits.dashGapTiles; dx += 1) {
      for (let dy = -limits.doubleJumpRiseTiles; dy <= limits.maxFallTiles; dy += 1) {
        if (dx === 0 && dy === 0) {
          continue;
        }
        const tx = current.tx + dx;
        const ty = current.ty + dy;
        const key = `${tx},${ty}`;
        if (visited.has(key) || !standable.has(key)) {
          continue;
        }
        const horizontal = Math.abs(dx);
        const rise = -dy;
        const walkStep = horizontal === 1 && Math.abs(dy) <= 1;
        const normalJump = horizontal <= limits.maxGapTiles + 1 && rise <= limits.maxRiseTiles;
        const doubleJump = horizontal <= limits.maxGapTiles + 2 && rise <= limits.doubleJumpRiseTiles;
        const falling = dy > 0 && horizontal <= limits.dashGapTiles;
        if (!walkStep && !normalJump && !doubleJump && !falling) {
          continue;
        }
        if (rise > limits.maxRiseTiles && horizontal > 2) {
          continue;
        }
        if (!hasClearance(map, tx, ty)) {
          continue;
        }
        visited.add(key);
        queue.push({ tx, ty });
      }
    }
  }
  return visited;
}
export function isGoalReachable(level, limits = JUMP_LIMITS) {
  if (!level.goal || !level.spawn) {
    return false;
  }
  const reachable = computeReachable(level.map, level.spawn, limits);
  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      if (reachable.has(`${level.goal.tx + dx},${level.goal.ty + dy}`)) {
        return true;
      }
    }
  }
  return reachable.has(`${level.goal.tx},${level.goal.ty}`);
}
export function repairLevelRows(rows, meta = {}) {
  let level = parseAsciiLevel(rows, meta);
  if (isGoalReachable(level)) {
    return { rows: level.rows, repaired: false, bridges: 0, level };
  }
  const grid = level.rows.map((row) => row.split(""));
  const spawn = level.spawn;
  const goal = level.goal ?? { tx: level.width - 3, ty: level.height - 3 };
  let bridges = 0;
  const steps = Math.max(
    2,
    Math.ceil(Math.abs(goal.tx - spawn.tx) / 4),
    Math.ceil(Math.abs(goal.ty - spawn.ty) / 2),
  );
  for (let step = 1; step < steps; step += 1) {
    const t = step / steps;
    const tx = Math.round(spawn.tx + (goal.tx - spawn.tx) * t);
    const ty = Math.round(spawn.ty + (goal.ty - spawn.ty) * t) + 1;
    const safeTy = Math.max(3, Math.min(grid.length - 2, ty));
    placePlatform(grid, tx - 2, safeTy, 5, "=");
    clearAbove(grid, tx - 2, safeTy, 5, 3);
    bridges += 1;
  }
  placePlatform(grid, goal.tx - 2, Math.min(grid.length - 1, goal.ty + 1), 5, "=");
  placePlatform(grid, spawn.tx - 2, Math.min(grid.length - 1, spawn.ty + 1), 5, "=");
  grid[spawn.ty][spawn.tx] = "P";
  grid[goal.ty][goal.tx] = "G";
  const repairedRows = gridToRows(grid);
  level = parseAsciiLevel(repairedRows, meta);
  return { rows: repairedRows, repaired: true, bridges, level };
}
export function generateLevel(seed = 1, options = {}) {
  const rng = new SeededRng(seed);
  const difficulty = Math.max(0, Math.min(1, options.difficulty ?? 0.35));
  const width = options.width ?? Math.round(56 + difficulty * 36);
  const height = options.height ?? 18;
  const grid = emptyGrid(width, height);
  const floorY = height - 2;
  for (let tx = 0; tx < width; tx += 1) {
    grid[floorY][tx] = "#";
    grid[floorY + 1][tx] = "#";
  }
  const gapCount = Math.round(2 + difficulty * 5);
  for (let index = 0; index < gapCount; index += 1) {
    const gapX = rng.int(12, width - 14);
    const gapWidth = rng.int(2, 3 + Math.round(difficulty * 2));
    for (let offset = 0; offset < gapWidth; offset += 1) {
      grid[floorY][gapX + offset] = "^";
    }
  }
  const path = [];
  let cursorX = 1;
  let cursorY = floorY - 1;
  const startLength = 8;
  placePlatform(grid, cursorX, floorY, startLength, "#");
  path.push({ x: cursorX, y: floorY, length: startLength });
  cursorX += startLength;
  const maxGap = Math.round(2 + difficulty * 2);
  while (cursorX < width - 12) {
    const gap = rng.int(2, maxGap);
    const rise = rng.int(-2, 2);
    const nextY = Math.max(4, Math.min(floorY, cursorY + 1 + rise));
    const length = rng.int(4, 7);
    const platformX = cursorX + gap;
    const char = rng.chance(0.55) ? "=" : "#";
    placePlatform(grid, platformX, nextY, length, char);
    if (char === "#") {
      placePlatform(grid, platformX, nextY + 1, length, "#");
    }
    clearAbove(grid, platformX, nextY, length, 3);
    path.push({ x: platformX, y: nextY, length });
    cursorX = platformX + length;
    cursorY = nextY - 1;
  }
  const goalPlatform = path[path.length - 1];
  const goalX = Math.min(width - 3, goalPlatform.x + goalPlatform.length - 1);
  const goalY = goalPlatform.y - 1;
  grid[floorY - 1][2] = "P";
  grid[goalY][goalX] = "G";
  const midpoint = path[Math.floor(path.length / 2)];
  if (midpoint) {
    grid[midpoint.y - 1][midpoint.x + 1] = "C";
  }
  for (let index = 1; index < path.length; index += 1) {
    const platform = path[index];
    const coinCount = rng.int(1, 4);
    for (let coin = 0; coin < coinCount; coin += 1) {
      const tx = platform.x + rng.int(0, Math.max(0, platform.length - 1));
      const ty = platform.y - rng.int(2, 3);
      if (ty > 0 && grid[ty][tx] === ".") {
        grid[ty][tx] = rng.chance(0.12) ? "O" : "o";
      }
    }
    if (index > 1 && rng.chance(0.16 + difficulty * 0.3)) {
      const tx = platform.x + Math.floor(platform.length / 2);
      const ty = platform.y - 1;
      if (grid[ty][tx] === ".") {
        grid[ty][tx] = rng.pick(["e", "e", "c"]);
      }
    }
    if (rng.chance(0.14)) {
      const tx = platform.x + rng.int(0, platform.length - 1);
      const ty = platform.y - 4;
      if (ty > 1 && grid[ty][tx] === ".") {
        grid[ty][tx] = rng.pick(["s", "g", "h"]);
      }
    }
  }
  const flyerCount = Math.round(1 + difficulty * 3);
  for (let index = 0; index < flyerCount; index += 1) {
    const tx = rng.int(10, width - 10);
    const ty = rng.int(3, Math.max(4, height - 9));
    if (grid[ty][tx] === ".") {
      grid[ty][tx] = "f";
    }
  }
  if (options.withSpring !== false) {
    const springPlatform = path[Math.max(1, Math.floor(path.length / 3))];
    if (springPlatform && grid[springPlatform.y - 1][springPlatform.x] === ".") {
      grid[springPlatform.y - 1][springPlatform.x] = "S";
    }
  }
  if (options.withMovingPlatform) {
    const tx = Math.floor(width * 0.62);
    const ty = Math.max(4, floorY - 6);
    if (grid[ty][tx] === ".") {
      grid[ty][tx] = rng.chance(0.5) ? "m" : "n";
    }
  }
  const name = options.name ?? `${rng.pick(NAME_HEADS)} ${rng.pick(NAME_TAILS)}`;
  const theme = options.theme ?? rng.pick(THEME_NAMES);
  const meta = {
    id: options.id ?? makeSeedLabel("generated", seed),
    name,
    theme,
    parTime: options.parTime ?? Math.round(width * 1.15),
    seed: String(seed),
  };
  let rows = gridToRows(grid);
  const repair = repairLevelRows(rows, meta);
  rows = repair.rows;
  const level = parseAsciiLevel(rows, meta);
  const reachable = isGoalReachable(level);
  return {
    ...meta,
    rows,
    level,
    path,
    repaired: repair.repaired,
    bridges: repair.bridges,
    goalReachable: reachable,
    difficulty,
    validation: validateLevel(level),
  };
}
export function analyzeLevel(level) {
  const counts = {};
  for (const entity of level.entities) {
    counts[entity.kind] = (counts[entity.kind] ?? 0) + 1;
  }
  let solidTiles = 0;
  let oneWayTiles = 0;
  let hazardTiles = 0;
  let slopeTiles = 0;
  for (let ty = 0; ty < level.map.height; ty += 1) {
    for (let tx = 0; tx < level.map.width; tx += 1) {
      const code = level.map.get(tx, ty);
      if (code === Tile.Solid || code === Tile.CloudSolid) {
        solidTiles += 1;
      }
      if (code === Tile.OneWay) {
        oneWayTiles += 1;
      }
      if (code === Tile.Spikes || code === Tile.Water) {
        hazardTiles += 1;
      }
      if (code === Tile.SlopeUp || code === Tile.SlopeDown) {
        slopeTiles += 1;
      }
    }
  }
  const enemies = (counts.patrol ?? 0) + (counts.chaser ?? 0) + (counts.flyer ?? 0) + (counts.boss ?? 0);
  const coins = (counts.sataCoin ?? 0) + (counts.bigSata ?? 0);
  const reachable = computeReachable(level.map, level.spawn);
  const standable = standableCells(level.map).length;
  const difficultyScore = Math.round(
    enemies * 9 + hazardTiles * 1.6 + level.map.width * 0.35 + (counts.boss ? 60 : 0),
  );
  return {
    width: level.map.width,
    height: level.map.height,
    pixelWidth: level.map.width * TILE_SIZE,
    pixelHeight: level.map.height * TILE_SIZE,
    counts,
    solidTiles,
    oneWayTiles,
    hazardTiles,
    slopeTiles,
    enemies,
    coins,
    reachableCells: reachable.size,
    standableCells: standable,
    reachableRatio: standable === 0 ? 0 : reachable.size / standable,
    goalReachable: isGoalReachable(level),
    difficultyScore,
    estimatedParTime: Math.round(level.map.width * 1.1 + enemies * 2),
  };
}
export function generateCampaign(seed = 1, count = 5) {
  const campaign = [];
  for (let index = 0; index < count; index += 1) {
    const difficulty = count <= 1 ? 0.3 : 0.15 + (index / (count - 1)) * 0.75;
    campaign.push(generateLevel(`${seed}-stage-${index + 1}`, {
      difficulty,
      withMovingPlatform: index >= 2,
      name: undefined,
    }));
  }
  return campaign;
}
