export * from "./rng.mjs";
export * from "./catalog.mjs";
export * from "./menu.mjs";
export * from "./inventory.mjs";
export * from "./customers.mjs";
export * from "./npc.mjs";
export * from "./economy.mjs";
export * from "./quests.mjs";
export * from "./simulation.mjs";
export * from "./bot.mjs";
export * from "./replay.mjs";
export * from "./render.mjs";
export * from "./analytics.mjs";
export * from "./minigames.mjs";
export * from "./events.mjs";
import { createCafeState, runDay, runDays, cafeSnapshot } from "./simulation.mjs";
import { createBot, botAct, evaluateBot } from "./bot.mjs";
import { createReplay, recordDayResult, recordBotDecision, saveGame, loadGame, verifySave } from "./replay.mjs";
import { renderAscii, dashboardText, canvasCommands } from "./render.mjs";
import { analyzeCafe } from "./bot.mjs";
export function createCafe(options = {}) {
  const state = createCafeState(options);
  const replay = createReplay(state.seed);
  const bot = options.bot ? createBot(options.bot) : null;
  return {
    state,
    replay,
    bot,
    snapshot() {
      return cafeSnapshot(state);
    },
    analyze() {
      return analyzeCafe(state);
    },
    actBot() {
      if (!bot) throw new Error("bot not enabled");
      const decision = botAct(state, bot);
      recordBotDecision(replay, decision);
      return decision;
    },
    runDay(dayOptions = {}) {
      if (bot && dayOptions.bot !== false) this.actBot();
      const result = runDay(state, dayOptions);
      recordDayResult(replay, result);
      return result;
    },
    runDays(days, dayOptions = {}) {
      const results = [];
      for (let i = 0; i < days; i += 1) results.push(this.runDay(dayOptions));
      return results;
    },
    render() {
      return renderAscii(state);
    },
    dashboard() {
      return dashboardText(state);
    },
    canvas() {
      return canvasCommands(state);
    },
    save() {
      return saveGame(state, replay);
    },
    evaluateBot() {
      return bot ? evaluateBot(bot, state) : null;
    },
  };
}
export function loadCafe(save, options = {}) {
  const check = verifySave(save);
  if (!check.ok) throw new Error(`invalid save: ${check.reason}`);
  const loaded = loadGame(save);
  const cafe = createCafe({ seed: loaded.state.seed, bot: options.bot });
  cafe.state = loaded.state;
  cafe.replay = loaded.replay ?? createReplay(loaded.state.seed);
  const state = cafe.state;
  const replay = cafe.replay;
  const bot = cafe.bot;
  cafe.snapshot = () => cafeSnapshot(state);
  cafe.analyze = () => analyzeCafe(state);
  cafe.actBot = () => {
    if (!bot) throw new Error("bot not enabled");
    const decision = botAct(state, bot);
    recordBotDecision(replay, decision);
    return decision;
  };
  cafe.runDay = (dayOptions = {}) => {
    if (bot && dayOptions.bot !== false) cafe.actBot();
    const result = runDay(state, dayOptions);
    recordDayResult(replay, result);
    return result;
  };
  cafe.runDays = (days, dayOptions = {}) => {
    const results = [];
    for (let i = 0; i < days; i += 1) results.push(cafe.runDay(dayOptions));
    return results;
  };
  cafe.render = () => renderAscii(state);
  cafe.dashboard = () => dashboardText(state);
  cafe.canvas = () => canvasCommands(state);
  cafe.save = () => saveGame(state, replay);
  cafe.evaluateBot = () => (bot ? evaluateBot(bot, state) : null);
  return cafe;
}
export function quickSim(seed = "sata-andagi", days = 7, personality = "cute") {
  const cafe = createCafe({ seed, bot: personality });
  const results = cafe.runDays(days);
  return {
    seed,
    days,
    personality,
    results,
    snapshot: cafe.snapshot(),
    bot: cafe.evaluateBot(),
    replayHead: cafe.replay.head,
    ascii: cafe.render(),
  };
}
export const CAFE_MODULE = {
  name: "cafe",
  theme: "game cafe cute: sata andagi, chmurki, pieczątki, jelonek-gość",
  version: 1,
};
