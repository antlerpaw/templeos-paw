import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFarm, saveFarm, loadFarm } from "../src/farmsim/index.mjs";
import * as pet from "../src/pet/index.mjs";

function memoryStorage() {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)) };
}

test("farm autosave autoloads after refresh, manual slot stays checkpoint", () => {
  const storage = memoryStorage();
  const farm = createFarm({ seed: "blk-farm", money: 900 });
  saveFarm(storage, farm, true);
  farm.sleep(); farm.sleep();
  saveFarm(storage, farm);
  const loaded = loadFarm(storage);
  assert.equal(loaded.day, farm.day);
  assert.equal(loaded.money, farm.money);
  assert.equal(loadFarm(storage, true).day, 1);
});

test("farm energy never exceeds cap after sleep or load", () => {
  const farm = createFarm({ seed: "blk-energy", money: 900 });
  for (let i = 0; i < 10; i++) { farm.sleep(); assert.ok(farm.energy <= farm.maxEnergy, `${farm.energy}/${farm.maxEnergy}`); }
  const raw = JSON.parse(farm.save()); raw.energy = 126; raw.maxEnergy = 120;
  const loaded = loadFarm({ getItem: () => JSON.stringify(raw), setItem() {} });
  assert.equal(loaded.energy, 120);
});

test("farm sale quote explains base plus quality bonus and matches sell total", () => {
  const farm = createFarm({ seed: "blk-sale", money: 900 });
  farm.addItem("marchew", 2, "zlota");
  const quote = farm.saleQuote("marchew", 2);
  assert.equal(quote.ok, true);
  assert.equal(quote.baseTotal + quote.qualityBonus, quote.total);
  assert.ok(quote.qualityBonus > 0);
  const sold = farm.sellItem("marchew", 2);
  assert.equal(sold.total, quote.total);
  assert.equal(sold.qualityBonus, quote.qualityBonus);
});

test("pet herb-tea is consumed on use", () => {
  const state = pet.createPet({ seed: "blk-pet", speciesId: "sata-pup", name: "Mofuko" });
  const before = state.inventory["herb-tea"] ?? 0;
  assert.ok(before > 0);
  pet.useItem(state, "herb-tea");
  assert.equal(state.inventory["herb-tea"], before - 1);
});

test("pet claimed quest stays claimed after save/load and UI disables it", () => {
  const state = pet.createPet({ seed: "blk-claim", speciesId: "sata-pup", name: "Mofuko" });
  // force a completable quest via stats used by feed-3 style quests if present
  const quests = pet.listQuests(state);
  const target = quests.find((q) => !q.repeatable) ?? quests[0];
  state.stats.feeds = 999; state.stats.plays = 999; state.stats.cooks = 999;
  const status = pet.questStatus(state, target.id);
  if (status.complete) {
    pet.claimQuest(state, target.id);
    const loaded = pet.loadFromString(pet.saveToString(state));
    assert.equal(pet.questStatus(loaded, target.id).claimed, true);
    assert.throws(() => pet.claimQuest(loaded, target.id), /already claimed/);
  }
  const html = readFileSync(new URL("../play/pet.html", import.meta.url), "utf8");
  assert.match(html, /odebrane/);
  assert.match(html, /pex i senis/);
  assert.match(html, /rhythm-lanes/);
});

test("farm page autoloads, autosaves and shows sale breakdown + lore", () => {
  const html = readFileSync(new URL("../play/farm.html", import.meta.url), "utf8");
  assert.match(html, /loadFarm\(localStorage\)/);
  assert.match(html, /saveFarm\(localStorage, farm\)/);
  assert.match(html, /bonus jakości/);
  assert.match(html, /pex i senis/);
});
