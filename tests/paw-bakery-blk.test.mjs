import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createBakery, gradeMultiplier, levelProgress, suggestedPrice, RECIPES } from "../src/bakery/index.mjs";

test("bakery-BLK balans: S nie mnozy ceny x4 (14 x1.1 = ~21, koszt 9)", () => {
  assert.equal(gradeMultiplier("S"), 1.35);
  assert.equal(gradeMultiplier("A"), 1.2);
  const sata = RECIPES.find((r) => r.id === "sata-andagi");
  const price = suggestedPrice(sata, "S", { priceFactor: 1.1 });
  assert.ok(price >= 19 && price <= 23, `cena S ${price}`);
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
  assert.match(html, /ui: \{ selected, playing, speed \}/);
  assert.match(html, /wczytano autosave/);
  assert.match(html, /function setHTML\(id, html, bind\)/);
  assert.match(html, /Koniec dnia\?/);
  assert.match(html, /ingName\(id\)/);
  assert.match(html, /levelProgress\.span/);
  assert.match(html, /pex i senis/);
});
