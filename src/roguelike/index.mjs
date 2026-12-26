export * from "./rng.mjs";
export * from "./grid.mjs";
export * from "./dungeon.mjs";
export * from "./fov.mjs";
export * from "./pathfinding.mjs";
export * from "./scheduler.mjs";
export * from "./entity.mjs";
export * from "./effects.mjs";
export * from "./inventory.mjs";
export * from "./combat.mjs";
export * from "./items.mjs";
export * from "./leveling.mjs";
export * from "./ai.mjs";
export * from "./spells.mjs";
export * from "./game.mjs";
export * from "./save.mjs";
import { Game } from "./game.mjs";
export function createGame(options = {}) {
  return new Game(options);
}
export const ROGUELIKE_VERSION = "run8-1.0.0";
