export * from "./rng.mjs";
export * from "./items.mjs";
export * from "./data-crops.mjs";
export * from "./data-weather.mjs";
export * from "./data-animals.mjs";
export * from "./data-buildings.mjs";
export * from "./data-nature.mjs";
export * from "./data-festivals.mjs";
export * from "./data-npcs.mjs";
export * from "./data-quests.mjs";
export * from "./data-recipes.mjs";
export * from "./farm.mjs";
export * from "./render.mjs";
export * from "./bot.mjs";
export * from "./storage.mjs";
import { Farm, createFarm } from "./farm.mjs";
import { renderAscii, canvasCommands } from "./render.mjs";
import { botPlaySeason } from "./bot.mjs";
export const farmsim = {
  Farm,
  createFarm,
  renderAscii,
  canvasCommands,
  botPlaySeason,
  name: "farma chmurkowa",
  version: "run14-1.0.0",
};
export default farmsim;
