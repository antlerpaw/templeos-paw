// Public facade for the cute garden module: re-exports, a Garden class
// and a tiny text-command parser (Polish + English aliases).
import { createGame, dispatch, gameSummary, replayActions,
  verifyReplay, stateDigest } from "./engine.mjs";
import { GardenerBot, simulateBotDay, evaluateGarden } from "./bot.mjs";
import { renderAscii, renderSummaryCard, canvasCommands } from "./render.mjs";
import { encodeSave, loadGame, exportGardenCard } from "./save.mjs";
import { PLANTS, ITEMS, validateCatalog } from "./catalog.mjs";
import { RECIPES } from "./recipes.mjs";

export * from "./rng.mjs";
export * from "./catalog.mjs";
export * from "./weather.mjs";
export * from "./soil.mjs";
export * from "./plants.mjs";
export * from "./pests.mjs";
export * from "./economy.mjs";
export * from "./npc.mjs";
export * from "./recipes.mjs";
export * from "./bot.mjs";
export * from "./engine.mjs";
export * from "./save.mjs";
export * from "./render.mjs";

export class Garden {
  constructor(opts = {}) {
    this.state = createGame(opts);
    this.bot = new GardenerBot(opts.botName || "Mofu-bot", opts.personality);
  }
  get day() { return this.state.day; }
  get coins() { return this.state.wallet.coins; }
  do(action) { return dispatch(this.state, action); }
  sleep() { return dispatch(this.state, { type: "sleep" }); }
  till(x, y) { return this.do({ type: "till", x, y }); }
  plant(x, y, plantId, buySeed = false) {
    return this.do({ type: "plant", x, y, plantId, buySeed });
  }
  water(x, y) { return this.do({ type: "water", x, y }); }
  harvest(x, y) { return this.do({ type: "harvest", x, y }); }
  harvestAll() { return this.do({ type: "harvest-all" }); }
  sellAll() { return this.do({ type: "sell-all" }); }
  cook(recipeId = "sata-andagi") { return this.do({ type: "cook", recipeId }); }
  talk(npcId = "osaka") { return this.do({ type: "talk", npcId }); }
  botDay() {
    const { result, explanation } = simulateBotDay(this.state, dispatch, this.bot);
    return { result, explanation };
  }
  autoDays(n = 7, { bot = true } = {}) {
    const log = [];
    for (let i = 0; i < n; i++) {
      if (bot) this.botDay();
      const day = this.sleep();
      log.push({ day: day.day, weather: day.weather.type,
        events: day.events.length, coins: this.coins });
    }
    return log;
  }
  summary() { return gameSummary(this.state); }
  evaluate() { return evaluateGarden(this.state); }
  ascii(opts) { return renderAscii(this.state, opts); }
  card() { return renderSummaryCard(this.state); }
  shareCard() { return exportGardenCard(this.state); }
  canvas(opts) { return canvasCommands(this.state, opts); }
  save() { return encodeSave(this.state); }
  static load(text) {
    const res = loadGame(text);
    if (!res.ok) return res;
    const garden = Object.create(Garden.prototype);
    garden.state = res.state;
    garden.bot = new GardenerBot();
    return { ok: true, garden, migrated: res.migrated };
  }
  digest() { return stateDigest(this.state); }
  verifyReplay() { return verifyReplay(this.state); }
  command(text) { return runCommand(this, text); }
}

const COMMAND_ALIASES = {
  zaoraj: "till", till: "till", posadz: "plant", "posadź": "plant", plant: "plant",
  podlej: "water", water: "water", zbierz: "harvest", harvest: "harvest",
  sprzedaj: "sell-all", sell: "sell-all", gotuj: "cook", cook: "cook",
  spij: "sleep", "śpij": "sleep", sleep: "sleep", dzien: "sleep",
  rozmawiaj: "talk", talk: "talk", bot: "bot", auto: "bot",
  nawoz: "fertilize", "nawóz": "fertilize", fertilize: "fertilize",
  plew: "weed", weed: "weed", lecz: "treat", treat: "treat",
  kup: "buy", buy: "buy", jedz: "eat", eat: "eat",
  prezent: "gift", gift: "gift", jelonek: "feed-deer", deer: "feed-deer",
  quest: "complete-quest", kontrakt: "fulfill-contract",
  festiwal: "enter-contest", contest: "enter-contest",
  pomoc: "help", help: "help", stan: "status", status: "status",
  sklep: "shop", koszyk: "inventory", inventory: "inventory",
};

export function parseCommand(text) {
  const parts = String(text).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { ok: false, reason: "empty" };
  const verb = COMMAND_ALIASES[parts[0].toLowerCase()];
  if (!verb) return { ok: false, reason: `unknown-command:${parts[0]}` };
  const nums = parts.filter((p) => /^-?\d+$/.test(p)).map(Number);
  const words = parts.slice(1).filter((p) => !/^-?\d+$/.test(p));
  switch (verb) {
    case "till": case "water": case "harvest": case "weed":
      if (nums.length < 2) return { ok: false, reason: "need x y" };
      return { ok: true, action: { type: verb, x: nums[0], y: nums[1] } };
    case "plant":
      if (nums.length < 2 || !words.length) return { ok: false, reason: "need x y plantId" };
      return { ok: true, action: { type: "plant", x: nums[0], y: nums[1],
        plantId: words[0], buySeed: words.includes("kup") || words.includes("buy") } };
    case "fertilize": case "treat":
      if (nums.length < 2) return { ok: false, reason: "need x y" };
      return { ok: true, action: { type: verb, x: nums[0], y: nums[1],
        itemId: words[0] || (verb === "treat" ? "neem-spray" : "compost") } };
    case "cook": case "eat":
      return { ok: true, action: { type: verb, recipeId: words[0] || "sata-andagi" } };
    case "talk":
      return { ok: true, action: { type: "talk", npcId: words[0] || "osaka" } };
    case "gift":
      if (words.length < 2) return { ok: false, reason: "need npc item" };
      return { ok: true, action: { type: "gift", npcId: words[0], itemId: words[1] } };
    case "buy":
      if (!words.length) return { ok: false, reason: "need item" };
      return { ok: true, action: { type: "buy", itemId: words[0], qty: nums[0] || 1 } };
    case "sleep": case "sell-all": case "feed-deer":
    case "complete-quest": case "fulfill-contract": case "enter-contest":
      return { ok: true, action: { type: verb } };
    case "bot": return { ok: true, meta: "bot", days: nums[0] || 1 };
    case "help": return { ok: true, meta: "help" };
    case "status": return { ok: true, meta: "status" };
    case "shop": return { ok: true, meta: "shop" };
    case "inventory": return { ok: true, meta: "inventory" };
    default: return { ok: false, reason: "unhandled" };
  }
}

export function helpText() {
  return [
    "komendy ogrodu ☁️",
    "  zaoraj x y · posadz x y roślina · podlej x y · zbierz x y",
    "  nawoz x y [kompost] · plew x y · lecz x y [spray]",
    "  sprzedaj · kup rzecz [ilość] · gotuj [przepis] · jedz [przepis]",
    "  rozmawiaj [osoba] · prezent osoba rzecz · jelonek",
    "  quest · kontrakt · festiwal · spij · bot [dni] · stan · sklep · koszyk",
    `rośliny: ${PLANTS.map((p) => p.id).join(", ")}`,
  ].join("\n");
}

export function runCommand(garden, text) {
  const parsed = parseCommand(text);
  if (!parsed.ok) return { ...parsed, text: `nie rozumiem… (${parsed.reason}) wpisz: pomoc` };
  if (parsed.meta === "help") return { ok: true, text: helpText() };
  if (parsed.meta === "status") return { ok: true, text: garden.card() };
  if (parsed.meta === "shop") {
    return { ok: true, text: garden.state.shop
      .map((s) => `${s.id} ×${s.qty} — ${s.price}`).join("\n") };
  }
  if (parsed.meta === "inventory") {
    return { ok: true, text: Object.entries(garden.state.inventory.items)
      .map(([id, q]) => `${id} ×${q}`).join("\n") || "pusto" };
  }
  if (parsed.meta === "bot") {
    const log = garden.autoDays(parsed.days || 1);
    return { ok: true, log, text: garden.ascii() };
  }
  const res = garden.do(parsed.action);
  return { ...res, text: res.text || (res.ok ? "ok ☁️" : `nie udało się: ${res.reason}`) };
}

export function demoGarden(seed = 7, days = 14) {
  const garden = new Garden({ seed });
  const log = garden.autoDays(days);
  return { garden, log, card: garden.card(), summary: garden.summary(),
    evaluation: garden.evaluate() };
}

export function moduleInfo() {
  return {
    name: "garden", version: 2, plants: PLANTS.length, items: ITEMS.length,
    recipes: RECIPES.length, catalog: validateCatalog(),
    systems: ["grządki", "wzrost", "pory roku", "pogoda", "podlewanie",
      "nawożenie", "szkodniki", "ekonomia", "sklep", "NPC", "questy",
      "festiwale", "pieczątki", "jelonek-gość", "przepisy", "bot ogrodnik",
      "replay hash-chain", "save checksum", "render ASCII/canvas"],
  };
}

export { replayActions };
