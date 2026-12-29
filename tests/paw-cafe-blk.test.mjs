import test from "node:test";
import assert from "node:assert/strict";
import * as cafe from "../src/cafe/index.mjs";
import { saveCafeToStorage, loadCafeFromStorage } from "../src/cafe/storage.mjs";

function memoryStorage() {
  const data = new Map();
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)) };
}

test("autosave restores the next morning, helper, fryer and deterministic continuation independently of manual save", () => {
  const storage = memoryStorage();
  assert.equal(loadCafeFromStorage(storage), null);
  const game = cafe.createCafe({ seed: "sata-andagi", bot: "cute" });
  saveCafeToStorage(storage, game, { personality: "off" }, true);
  game.runDays(7);
  cafe.talkTo(game.state.staff[0], game.state.rng, { day: game.state.day });
  cafe.adjustPrice(game.state.menu, "sata-andagi", 0.05);
  cafe.applyMinigameReward(game.state, 90, "Ekipa");
  const fryGame = cafe.createFryingGame(new cafe.Rng("olej"));
  cafe.turnPiece(fryGame, 1, 25);
  const session = { personality: "cute", lastDecision: game.bot.decisions.at(-1), fryGame };
  saveCafeToStorage(storage, game, session);
  const loaded = loadCafeFromStorage(storage);
  assert.deepEqual(loaded.session, session);
  assert.deepEqual(loaded.cafe.snapshot(), game.snapshot());
  assert.equal(cafe.compareStates(loaded.cafe.state, game.state).same, true);
  assert.equal(loaded.cafe.state.stampCards.Ekipa.totalStamps, 3);
  assert.equal(loaded.cafe.state.economy.ledger.at(-1).type, "minigame");
  const decision = cafe.botAct(loaded.cafe.state, cafe.createBot(loaded.session.personality));
  cafe.recordBotDecision(loaded.cafe.replay, decision);
  assert.deepEqual(loaded.cafe.runDay(), game.runDay());
  assert.equal(loaded.cafe.replay.head, game.replay.head);
  const checkpoint = loadCafeFromStorage(storage, true);
  assert.equal(checkpoint.cafe.state.day, 1);
  assert.equal(checkpoint.session.personality, "off");
});

test("autoload accepts a legacy manual save and rejects tampered automatic session data", () => {
  const storage = memoryStorage();
  const game = cafe.createCafe();
  game.runDay();
  storage.setItem("templeos-paw-cafe-save", cafe.saveToString(game.state, game.replay));
  assert.equal(loadCafeFromStorage(storage).cafe.state.day, 2);
  saveCafeToStorage(storage, game, { personality: "off" });
  const key = "templeos-paw-cafe-autosave";
  const save = JSON.parse(storage.getItem(key));
  save.payload.session.personality = "profit";
  storage.setItem(key, JSON.stringify(save));
  assert.throws(() => loadCafeFromStorage(storage), /checksum/);
  assert.equal(loadCafeFromStorage(storage, true).cafe.state.day, 2);
});

test("daily profit accounts for wages, supplies, tips and tax once and excludes loan cash flows", () => {
  const economy = cafe.createEconomy(1000);
  const { loan } = cafe.takeLoan(economy, 300);
  cafe.repayLoan(economy, loan.id, 50);
  cafe.recordSaleEconomy(economy, 400, 12.5);
  cafe.payExpense(economy, "ingredients", 62.25);
  const wages = cafe.staffWageTotal(cafe.createStaff());
  assert.equal(wages, 180);
  const day = cafe.closeDay(economy, { wages });
  assert.equal(day.tax, 33);
  assert.equal(day.income, 412.5);
  assert.equal(day.expenses, -(62.25 + 180 + 85 + 22 + 33));
  assert.equal(day.profit, 30.25);
  assert.equal(day.financing, 250);
  assert.equal(day.cash, 1280.25);
  assert.equal(cafe.outstandingDebt(economy), 251);
  assert.equal(cafe.auditEconomy(economy).ok, true);
});

test("margin uses the discounted selling price and a one-day promotion expires after trading", () => {
  const game = cafe.createCafe();
  const id = "sata-andagi";
  cafe.addSpecial(game.state.menu, id, 1, 0.2);
  const price = cafe.effectivePrice(game.state.menu, id);
  assert.equal(price, 6);
  const margin = cafe.recipeMargin(id, price);
  assert.equal(margin.gross, 4.05);
  assert.equal(margin.ratio, 4.05 / 6);
  game.runDay({ arrivals: 0 });
  assert.equal(cafe.effectivePrice(game.state.menu, id), 7.5);
});

test("reorder plan uses daily demand, counts shipments once and respects the helper budget", () => {
  const state = cafe.createCafeState({ stockScale: 0 });
  const plan = () => cafe.reorderPlan(state.inventory, { "sata-andagi": 100 }, { elapsedDays: 10, days: 3, safety: 0 });
  assert.equal(plan().plan.flour, 70);
  // At 39 zł the 27.60 zł quote fits the budget, but the 29 zł fallback does not.
  const shop = cafe.createCafeState({ cash: 39 });
  const actions = cafe.executeOrders(shop, cafe.createBot("cute"), { plan: { flour: 70 } });
  assert.deepEqual(actions, []);
  assert.equal(shop.economy.cash, 39);
  assert.ok(cafe.placeOrder(state.inventory, "cloud-market", { flour: 120 }).ok);
  assert.equal(plan().plan.flour, undefined);
});

test("helper preview is read-only and matches the opening prices in half-zloty steps for every profile", () => {
  for (const mode of Object.keys(cafe.BOT_PERSONALITIES)) {
    const game = cafe.createCafe({ bot: mode, level: 3 });
    cafe.setPrice(game.state.menu, "sata-andagi", 999);
    cafe.setPrice(game.state.menu, "cloud-latte", 0);
    const before = cafe.stateFingerprint(game.state);
    const prices = cafe.RECIPES.map((r) => cafe.helperPrice(game.state, game.bot, r.id));
    assert.equal(cafe.stateFingerprint(game.state), before);
    const decision = game.actBot();
    cafe.RECIPES.forEach((r, i) => {
      const price = prices[i];
      assert.equal(game.state.menu.items[r.id].price, price);
      assert.ok(Number.isInteger(price * 2));
      assert.ok(price >= r.price * 0.85 && price <= r.price * 1.5);
      assert.ok(price > cafe.recipeIngredientCost(r));
    });
    assert.match(cafe.explainDecision(decision), /zł → .*zł/);
  }
});

test("default cafe remains solvent for three weeks without rescue loans", () => {
  const game = cafe.createCafe({ seed: "sata-andagi", bot: "cute" });
  const days = game.runDays(21);
  assert.ok(days.every((day) => day.cash > 0));
  assert.equal(game.state.economy.loans.length, 0);
  assert.ok(days.at(-1).cash > 1400);
  assert.ok(days.some((day) => day.profit < 0));
  assert.equal(cafe.auditInventory(game.state.inventory).ok, true);
});

test("cafe canvas keeps seats, labels, festival and side decorations apart on small and large screens", () => {
  const state = cafe.createCafeState({ day: 8, seats: 28, name: "chmurka ".repeat(40) });
  for (const [width, height] of [[960, 540], [320, 240], [640, 280]]) {
    const { commands } = cafe.canvasCommands(state, { width, height });
    const deer = commands.find((c) => c.op === "jelonek");
    const festival = commands.find((c) => c.op === "banner");
    const bar = commands.find((c) => c.op === "bar");
    assert.equal(festival.text, "Tydzień Chmurek");
    for (const c of commands) {
      assert.ok(c.x >= 0 && c.y >= 0 && c.x + (c.w ?? 0) <= width && c.y + (c.h ?? 0) <= height);
      if (c.op === "text") assert.ok(c.x + c.maxWidth <= width && c.y < festival.y - festival.size);
      if (c.op !== "seat") continue;
      assert.ok(c.x + c.w < deer.x - 42 * deer.scale);
      assert.ok(c.y > festival.y && c.y + c.h < bar.y);
    }
  }
});
