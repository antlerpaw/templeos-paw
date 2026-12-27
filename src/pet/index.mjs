export * from "./data.mjs";
export * from "./rng.mjs";
export * from "./core.mjs";
export * from "./minigames.mjs";
export * from "./world.mjs";
export * from "./sim.mjs";
export * from "./bot.mjs";
export * from "./render.mjs";
export * from "./save.mjs";
import { createPet, snapshot } from "./core.mjs";
import { applyAction } from "./sim.mjs";
import { runBot } from "./bot.mjs";
import { renderAscii, canvasCommands } from "./render.mjs";
import { saveToString, loadFromString, exportReplay, verifyReplay } from "./save.mjs";

export function createPetGame(options = {}) {
  const state = createPet(options);
  return {
    state,
    snapshot: () => snapshot(state),
    act: (action) => applyAction(state, action),
    feed: (recipeId) => applyAction(state, { type: "feed", args: { recipeId } }),
    sleep: (hours) => applyAction(state, { type: "sleep", args: { hours } }),
    clean: () => applyAction(state, { type: "clean", args: {} }),
    play: (kind) => applyAction(state, { type: "play", args: { kind } }),
    train: (skillId) => applyAction(state, { type: "train", args: { skillId } }),
    advance: (minutes) => applyAction(state, { type: "advance", args: { minutes } }),
    bot: (botOptions) => runBot(state, botOptions),
    ascii: () => renderAscii(state),
    canvas: (canvasOptions) => canvasCommands(state, canvasOptions),
    save: () => saveToString(state),
    replay: () => exportReplay(state),
    verifyReplay: () => verifyReplay(exportReplay(state)),
  };
}
export function loadPetGame(text) {
  const state = loadFromString(text);
  const game = createPetGame({ seed: state.seed });
  game.state = state;
  game.snapshot = () => snapshot(state);
  game.act = (action) => applyAction(state, action);
  game.ascii = () => renderAscii(state);
  game.canvas = (canvasOptions) => canvasCommands(state, canvasOptions);
  game.save = () => saveToString(state);
  game.replay = () => exportReplay(state);
  game.verifyReplay = () => verifyReplay(exportReplay(state));
  return game;
}
export const PET_MODULE_INFO = Object.freeze({
  name: "templeos-paw pet",
  version: 1,
  theme: "sata andagi, clouds, pieczątki stamps, jelonek guest",
  minigames: ["cloud-catch", "rhythm-paws", "memory-stamps"],
});
