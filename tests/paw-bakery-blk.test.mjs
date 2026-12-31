import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  botNextAction, canvasCommands, createBakery, FESTIVALS, gainXp, gradeMultiplier, hitBoxes, hitTest,
  ingredientCost, levelProgress, RECIPES, replayBakery, suggestedPrice, tipFor, xpForLevel,
} from "../src/bakery/index.mjs";
import { loadSession, saveSession } from "../src/bakery/session.mjs";

test("bakery-BLK balans: S nie mnozy ceny x4 (14 x1.1 = ~21, koszt 9)", () => {
  assert.equal(gradeMultiplier("S"), 1.35);
  assert.equal(gradeMultiplier("A"), 1.2);
  const sata = RECIPES.find((r) => r.id === "sata-andagi");
  const price = suggestedPrice(sata, "S", { priceFactor: 1.1 });
  assert.equal(ingredientCost(sata), 9);
  assert.equal(price, 21);
});

test("bakery-BLK XP: levelProgress ma staly span, neededForNext maleje", () => {
  const b = createBakery({ seed: 1 });
  b.state.xp = 89; b.state.level = 1;
  const p = levelProgress(b.state);
  assert.equal(p.span, 90);
  assert.equal(p.intoLevel, 89);
  assert.equal(p.neededForNext, 1);
});

test("bakery-BLK UI: autosave+autoload z przepisem/pauza, stabilne kliki, warn konca dnia, PL skladniki", () => {
  const html = readFileSync(new URL("../play/bakery.html", import.meta.url), "utf8");
  assert.match(html, /function autosave\(\)/);
  assert.match(html, /saveSession\(localStorage/);
  assert.match(html, /wczytano autosave/);
  assert.match(html, /function setHTML\(id, html, bind\)/);
  assert.match(html, /Koniec dnia\?/);
  assert.match(html, /ingName\(id\)/);
  assert.match(html, /levelProgress\.span/);
  assert.match(html, /pex i senis/);
  // Row buttons repeat "obsłuż"/"wyjmij"; their aria-label names the row.
  assert.match(html, /const ariaLabel = `\$\{caption\}: \$\{label\}`/);
  assert.match(html, /button\.setAttribute\("aria-label", ariaLabel\)/);
});

test("day-one S price and tip are per item, earnings include partial orders exactly once", () => {
  const b = createBakery({ seed: 7 });
  b.setPrice("sata-andagi", 1.1);
  const quote = b.unitPrice("sata-andagi", "S");
  assert.equal(quote, 28); // 14 × 1.35 × (1.1 + 0.4 festival)
  b.bake("sata-andagi", 2);
  b.tick(12);
  assert.equal(b.finishReady()[0].quality.grade, "S");
  const guest = b.spawnCustomer("osaka");
  Object.assign(guest.order, { recipeId: "sata-andagi", qty: 2, maxPrice: 50 });
  const before = b.state.coins;
  for (const sold of [1, 2]) {
    const sale = b.serve(guest.id);
    assert.equal(sale.price, quote);
    assert.equal(sale.tip, 3);
    assert.equal(sale.total, 31);
    assert.equal(b.state.coins - before, 31 * sold);
    assert.equal(b.state.ledger.dayRevenue, 31 * sold);
    assert.equal(b.state.stats.earned, 31 * sold);
    assert.equal(b.state.dayStats.earned, 31 * sold);
    assert.equal(b.state.dayStats.served, sold === 2 ? 1 : 0);
  }
  assert.equal(b.endDay().summary.earned, 62);
});

test("even the highest markup, festival and combo cannot quadruple a unit sale", () => {
  const b = createBakery();
  for (const recipe of RECIPES) {
    b.setPrice(recipe.id, 100);
    for (const festival of FESTIVALS) {
      b.state.festival = festival;
      const price = b.unitPrice(recipe.id, "S");
      const tip = tipFor({ tipFactor: 1.5 }, { price, recipeId: recipe.id }, { total: 100, grade: "S" }, { combo: 50 });
      assert.ok(price + tip < 4 * recipe.price, recipe.id);
    }
  }
});

test("XP resets the numerator at level-up and stops advertising another level at the cap", () => {
  const b = createBakery();
  gainXp(b.state, 90);
  const levelTwo = b.snapshot().levelProgress;
  assert.equal(levelTwo.intoLevel, 0);
  assert.equal(levelTwo.span, 145);
  gainXp(b.state, 100);
  const p = b.snapshot().levelProgress;
  assert.equal(p.span, 145);
  assert.equal(p.intoLevel, 100);
  assert.equal(p.neededForNext, 45);
  assert.equal(p.ratio, 100 / 145);
  gainXp(b.state, xpForLevel(13));
  const cap = b.snapshot().levelProgress;
  assert.equal(cap.maxed, true);
  assert.equal(cap.neededForNext, 0);
  assert.equal(cap.ratio, 1);
});

function memoryStorage() {
  const slots = new Map();
  return { setItem: (k, v) => slots.set(k, v), getItem: (k) => slots.get(k) ?? null };
}

test("autosave round-trip on day two preserves the game, controls and separate manual checkpoint", () => {
  const storage = memoryStorage();
  assert.equal(loadSession(storage), null);
  const bakery = createBakery({ seed: 77 });
  const ui = { selected: "cloud-bun", playing: false, speed: 4, temp: 181, qty: 3 };
  saveSession(storage, { bakery, ui }, true);
  bakery.endDay();
  bakery.bake(ui.selected, ui.qty, { temp: ui.temp });
  bakery.tick(8);
  saveSession(storage, { bakery, ui });
  const restored = loadSession(storage);
  assert.equal(restored.bakery.state.day, 2);
  assert.equal(restored.bakery.stateHash(), bakery.stateHash());
  assert.deepEqual(restored.ui, ui);
  restored.bakery.tick(4);
  bakery.tick(4);
  assert.equal(restored.bakery.stateHash(), bakery.stateHash());
  saveSession(storage, { bakery, ui: { ...ui, playing: true, selected: "honey-toast" } });
  const checkpoint = loadSession(storage, true);
  assert.equal(checkpoint.bakery.state.day, 1);
  assert.deepEqual(checkpoint.ui, ui);
});

test("legacy saves load, locked recipes and invalid speeds fall back safely", () => {
  const storage = memoryStorage();
  const bakery = createBakery();
  bakery.endDay();
  storage.setItem("templeos-bakery-save", bakery.serialize());
  assert.equal(loadSession(storage).bakery.state.day, 2);
  const ui = { selected: "cloud-bun", playing: false, speed: 4 };
  storage.setItem("templeos-bakery-save", JSON.stringify({ bakery: bakery.serialize(), ui }));
  assert.deepEqual(loadSession(storage).ui, { ...ui, qty: 3, temp: 180 });
  saveSession(storage, { bakery, ui: { selected: "cloud-cake", speed: 99, playing: false } });
  assert.deepEqual(loadSession(storage).ui, { selected: "sata-andagi", speed: 1, playing: false, temp: 170, qty: 3 });
});

test("closing preview is read-only, exact even for F, and preserves both shelves and replay", () => {
  const b = createBakery({ seed: 42 });
  b.bake("sata-andagi", 2);
  b.tick(12);
  b.finishReady();
  b.bake("cloud-bun", 1);
  b.tick(5);
  b.spawnCustomer("student");
  const before = structuredClone(b.state);
  const preview = b.previewEndDay();
  assert.deepEqual(b.state, before);
  assert.equal(preview.rating, "F");
  assert.equal(preview.leftAtClose, before.customers.length);
  const { summary } = b.endDay();
  for (const [key, value] of Object.entries(preview)) assert.equal(summary[key], value);
  assert.equal(summary.batchesKept, 1);
  assert.equal(summary.counterKept, 2);
  assert.equal(summary.counterSpoiled, 0);
  assert.equal(summary.abandonedBatches, 0);
  assert.deepEqual(b.state.oven, before.oven);
  assert.deepEqual(b.state.counter, before.counter);
  assert.equal(b.state.stats.wasted, 0);
  assert.equal(b.state.coins, before.coins - summary.rent);
  b.tick(13);
  assert.ok(b.state.counter[0].freshness < before.counter[0].freshness);
  assert.equal(b.finishReady()[0].quality.grade, "S");
  assert.equal(replayBakery(b.initOptions, b.state.replay).stateHash, b.stateHash());
});

test("empty oven is ready for a normal morning bake", () => {
  const b = createBakery();
  b.endDay();
  b.bake("sata-andagi");
  b.tick(12);
  assert.equal(b.finishReady()[0].quality.grade, "S");
});

test("a picky guest cannot block other guests or the bot, and orders stay unlocked", () => {
  const b = createBakery();
  b.bake("sata-andagi");
  b.tick(10);
  b.finish(1);
  b.state.customers = [];
  const first = b.spawnCustomer("artist");
  const next = b.spawnCustomer("student");
  for (const guest of [first, next]) Object.assign(guest.order, { recipeId: "sata-andagi", qty: 1 });
  first.patienceLeft = 1;
  assert.equal(b.serve(first.id).reason, "za-niska-jakosc");
  assert.equal(botNextAction(b.state).customerId, next.id);
  assert.equal(b.serveAll()[0].customer.id, next.id);
  assert.equal(b.state.customers[0].id, first.id);
  for (let i = 0; i < 100; i++) {
    const guest = b.spawnCustomer();
    assert.equal(RECIPES.find((r) => r.id === guest.order.recipeId).level, 1);
  }
});

test("canvas covers the upgraded queue and separates the bounded HUD, sign and festival", () => {
  const b = createBakery({ name: "chmurka ".repeat(25) });
  for (let i = 0; i < 8; i++) b.spawnCustomer("student");
  const commands = canvasCommands(b.state);
  const boxes = hitBoxes(b.state);
  const guests = commands.filter((cmd) => cmd.text === "🎒" && cmd.size === 36);
  assert.equal(guests.length, 8);
  guests.forEach(({ x, y }, i) => assert.equal(hitTest(boxes, x, y), "customer:" + b.state.customers[i].id));
  const labels = commands.filter((cmd) => cmd.maxWidth);
  assert.equal(new Set(labels.map((cmd) => cmd.y)).size, 3);
  for (const label of labels) assert.ok(label.maxWidth <= 480);
});
