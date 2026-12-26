import { Rng } from "./rng.mjs";
import { gridFromConfig } from "./grid.mjs";
import { findPath, chokePoints } from "./pathfinding.mjs";
import { mergeConfig } from "./config.mjs";
function cells(list) {
  return list.map(([x, y]) => ({ x, y }));
}
export const MAPS = {
  meadow: {
    name: "Meadow Crossing",
    description: "Open field, gentle rocks, good for learning mazing",
    width: 20, height: 14, spawn: { x: 0, y: 7 }, exit: { x: 19, y: 7 },
    obstacles: cells([[5, 3], [5, 4], [5, 10], [5, 11], [10, 2], [10, 3], [10, 11], [10, 12], [14, 5], [14, 9], [8, 7], [12, 7]]),
    highGround: cells([[4, 6], [4, 8], [9, 6], [9, 8], [13, 6], [13, 8], [16, 6], [16, 8]]),
    startingGold: 420, startingLives: 20,
  },
  canyon: {
    name: "Twin Canyon",
    description: "Rock walls funnel enemies through two passes",
    width: 22, height: 15, spawn: { x: 0, y: 7 }, exit: { x: 21, y: 7 },
    obstacles: cells([
      [6, 0], [6, 1], [6, 2], [6, 3], [6, 4], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14],
      [11, 0], [11, 1], [11, 2], [11, 12], [11, 13], [11, 14],
      [16, 0], [16, 1], [16, 2], [16, 3], [16, 11], [16, 12], [16, 13], [16, 14],
      [8, 7], [13, 7], [18, 7],
    ]),
    highGround: cells([[5, 6], [5, 8], [10, 6], [10, 8], [15, 6], [15, 8], [19, 6], [19, 8]]),
    startingGold: 460, startingLives: 20,
  },
  spiral: {
    name: "Spiral Garden",
    description: "Pre-built spiral walls reward long-range towers",
    width: 21, height: 15, spawn: { x: 0, y: 0 }, exit: { x: 20, y: 14 },
    obstacles: cells([
      [3, 2], [4, 2], [5, 2], [6, 2], [7, 2], [8, 2], [9, 2], [10, 2], [11, 2], [12, 2],
      [13, 2], [14, 2], [15, 2], [16, 2], [17, 2], [17, 3], [17, 4], [17, 5], [17, 6],
      [17, 7], [17, 8], [17, 9], [17, 10], [17, 11], [16, 11], [15, 11], [14, 11],
      [13, 11], [12, 11], [11, 11], [10, 11], [9, 11], [8, 11], [7, 11], [6, 11],
      [5, 11], [5, 10], [5, 9], [5, 8], [5, 7], [5, 6], [5, 5],
    ]),
    highGround: cells([[10, 6], [10, 7], [9, 7], [11, 7], [2, 7], [19, 7]]),
    startingGold: 500, startingLives: 25,
  },
  crossroads: {
    name: "Crossroads",
    description: "Diagonal route with contested center",
    width: 20, height: 16, spawn: { x: 0, y: 0 }, exit: { x: 19, y: 15 },
    obstacles: cells([
      [4, 4], [5, 4], [4, 5], [14, 10], [15, 10], [15, 11],
      [9, 2], [10, 2], [9, 13], [10, 13], [2, 9], [17, 6],
      [7, 8], [12, 7], [7, 12], [12, 3],
    ]),
    highGround: cells([[9, 7], [10, 8], [9, 8], [10, 7], [5, 10], [14, 5]]),
    startingGold: 440, startingLives: 20,
  },
  fortress: {
    name: "Last Fortress",
    description: "Short map, rich start, brutal leaks",
    width: 16, height: 12, spawn: { x: 0, y: 6 }, exit: { x: 15, y: 6 },
    obstacles: cells([[4, 2], [4, 3], [4, 8], [4, 9], [8, 1], [8, 10], [11, 3], [11, 8], [7, 6]]),
    highGround: cells([[6, 5], [6, 7], [9, 5], [9, 7], [13, 5], [13, 7]]),
    startingGold: 650, startingLives: 12,
  },
  archipelago: {
    name: "Archipelago",
    description: "Scattered islets, many build pockets",
    width: 24, height: 16, spawn: { x: 0, y: 8 }, exit: { x: 23, y: 8 },
    obstacles: cells([
      [3, 3], [4, 3], [3, 4], [7, 11], [8, 11], [8, 12], [11, 4], [12, 4], [12, 5],
      [15, 11], [16, 11], [16, 12], [19, 3], [20, 3], [20, 4], [6, 7], [17, 8],
      [10, 8], [13, 8], [5, 13], [21, 12],
    ]),
    highGround: cells([[5, 7], [5, 9], [9, 7], [9, 9], [14, 7], [14, 9], [18, 7], [18, 9], [21, 7], [21, 9]]),
    startingGold: 480, startingLives: 20,
  },
};
export function mapNames() {
  return Object.keys(MAPS);
}
export function getMap(name) {
  const map = MAPS[name];
  if (!map) throw new Error("unknown map " + name);
  return JSON.parse(JSON.stringify(map));
}
export function configForMap(name, overrides = {}) {
  const map = getMap(name);
  return mergeConfig({ ...map, ...overrides });
}
export function validateMap(map) {
  const cfg = mergeConfig(map);
  const grid = gridFromConfig(cfg);
  const path = findPath(grid, cfg.spawn, cfg.exit);
  const errors = [];
  if (!path) errors.push("no path spawn to exit");
  const seen = new Set();
  for (const o of map.obstacles) {
    const key = o.x + "," + o.y;
    if (seen.has(key)) errors.push("duplicate obstacle " + key);
    seen.add(key);
    if (o.x < 0 || o.y < 0 || o.x >= map.width || o.y >= map.height) errors.push("obstacle out of bounds " + key);
    if ((o.x === map.spawn.x && o.y === map.spawn.y) || (o.x === map.exit.x && o.y === map.exit.y)) {
      errors.push("obstacle on endpoint " + key);
    }
  }
  return { ok: errors.length === 0, errors, pathLength: path ? path.length : 0, path };
}
export function analyzeMap(name) {
  const map = getMap(name);
  const validation = validateMap(map);
  const cfg = mergeConfig(map);
  const grid = gridFromConfig(cfg);
  const buildable = grid.buildableCells().length;
  const chokes = validation.path ? chokePoints(grid, cfg.spawn, cfg.exit).slice(0, 5) : [];
  return {
    name: map.name, width: map.width, height: map.height,
    pathLength: validation.pathLength, buildable,
    obstacleCount: map.obstacles.length, highGroundCount: map.highGround.length,
    chokePoints: chokes, valid: validation.ok,
  };
}
export function generateMap(seed, width = 20, height = 14, obstacleDensity = 0.08) {
  const rng = new Rng(seed);
  const spawn = { x: 0, y: Math.floor(height / 2) };
  const exit = { x: width - 1, y: Math.floor(height / 2) };
  for (let attempt = 0; attempt < 200; attempt++) {
    const obstacles = [];
    const highGround = [];
    for (let y = 0; y < height; y++) {
      for (let x = 1; x < width - 1; x++) {
        const roll = rng.next();
        if (roll < obstacleDensity) obstacles.push({ x, y });
        else if (roll < obstacleDensity + 0.03) highGround.push({ x, y });
      }
    }
    const map = {
      name: "Generated " + seed, description: "Procedural map",
      width, height, spawn, exit, obstacles, highGround,
      startingGold: 420, startingLives: 20,
    };
    const validation = validateMap(map);
    if (validation.ok && validation.pathLength >= width) return map;
  }
  return getMap("meadow");
}
export const SCENARIOS = {
  tutorial: { name: "Tutorial", map: "meadow", seed: 7, targetWaves: 5, startingGold: 600, startingLives: 30, description: "Learn the ropes" },
  standard: { name: "Standard", map: "meadow", seed: 42, targetWaves: 20, description: "Classic defense" },
  canyonRun: { name: "Canyon Run", map: "canyon", seed: 99, targetWaves: 15, description: "Hold the passes" },
  spiralMaster: { name: "Spiral Master", map: "spiral", seed: 123, targetWaves: 20, description: "Range is king" },
  lastStand: { name: "Last Stand", map: "fortress", seed: 666, targetWaves: 12, description: "Short map, no mercy" },
  endless: { name: "Endless", map: "archipelago", seed: 2026, targetWaves: 50, description: "Survive everything" },
};
export function scenarioConfig(name) {
  const scenario = SCENARIOS[name];
  if (!scenario) throw new Error("unknown scenario " + name);
  const overrides = {};
  if (scenario.startingGold) overrides.startingGold = scenario.startingGold;
  if (scenario.startingLives) overrides.startingLives = scenario.startingLives;
  return { scenario, seed: scenario.seed, cfg: configForMap(scenario.map, overrides) };
}
