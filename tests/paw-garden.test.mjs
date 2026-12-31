// paw-garden.test.mjs -- rdzen garden.paw przez interpreter PawLang.
//   node --test tests/paw-garden.test.mjs
// Porownanie katalogu z oryginalem (templeos-run24), jesli jest w drzewie.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createInterpreter } from "../src/pawlang/index.mjs";

const SRC = readFileSync(new URL("../pawlang/games/garden.paw", import.meta.url), "utf8");

function makeGarden(seed = 11) {
  const calls = [];
  const rec = (name) => (...args) => calls.push([name, ...args]);
  const interp = createInterpreter({
    handlers: { key: [], tick: [] },
    gfx: { width: 640, height: 560, clear: rec("clear"), rect: rec("rect"),
      pixel: rec("pixel"), line: rec("line"), text: rec("text") },
  });
  interp.eval(SRC);
  const ex = interp.exports();
  const garden = interp.callValue(ex.create_garden, [seed]);
  const cv = (fn, ...a) => interp.callValue(fn, a);
  return { interp, ex, garden, cv, calls };
}

test("catalog: 24 plants / items / 16 recipes / 6 npcs, numbers match original", async () => {
  const { ex } = makeGarden();
  assert.equal(ex.PLANTS.length, 24);
  assert.equal(ex.RECIPES.length, 16);
  assert.equal(ex.NPCS.length, 6);
  assert.ok(ex.ITEMS.length >= 20);
  const carrot = ex.PLANTS.find((p) => p.id === "carrot");
  assert.deepEqual(
    [carrot.grow, carrot.seed, carrot.sell, carrot.seasons],
    [6, 7, 15, ["spring", "autumn"]]);
  const url = new URL("../../templeos-run24/src/garden/index.mjs", import.meta.url);
  if (existsSync(url)) {
    const G = await import(url.href);
    assert.equal(ex.PLANTS.length, G.PLANTS.length);
    for (const p of G.PLANTS) {
      const q = ex.PLANTS.find((x) => x.id === p.id);
      assert.ok(q, p.id);
      assert.equal(q.grow, p.growDays, p.id);
      assert.equal(q.seed, p.seedPrice, p.id);
      assert.equal(q.sell, p.sellPrice, p.id);
      assert.equal(q.name, p.name, p.id);
      assert.deepEqual(q.seasons, [...p.seasons], p.id);
    }
    assert.deepEqual(ex.ACTION_COSTS.till, G.ACTION_COSTS.till);
    assert.deepEqual(ex.ACTION_COSTS.cook, G.ACTION_COSTS.cook);
  }
});

test("seasons and stages match original rules", () => {
  const { interp, ex } = makeGarden();
  const season = (d) => interp.callValue(ex.season_for_day, [d]);
  assert.equal(season(0), "spring");
  assert.equal(season(28), "summer");
  assert.equal(season(112), "spring");
  const stage = (p, h) => interp.callValue(ex.stage_for_progress, [p, h]);
  assert.equal(stage(0), "seed");
  assert.equal(stage(0.5), "growing");
  assert.equal(stage(1), "mature");
  assert.equal(stage(0.5, 0), "withered");
});

test("start state matches createGame: 250 coins, 6x5, starter inventory", () => {
  const { garden, cv } = makeGarden(20261227);
  const s = cv(garden.summary);
  assert.equal(s.day, 0);
  assert.equal(s.coins, 250);
  assert.equal(s.energy, 100);
  assert.equal(s.plots, 30);
  assert.equal(s.season, "spring");
  assert.equal(cv(garden.count_item, "seed:sata-wheat"), 6);
  assert.equal(cv(garden.count_item, "seed:carrot"), 4);
  assert.equal(cv(garden.count_item, "flour"), 4);
  assert.ok(cv(garden.shop).length >= 8);
});

test("core loop: till -> plant -> water -> sleep -> harvest -> sell", () => {
  const { garden, cv } = makeGarden(11);
  assert.equal(cv(garden.plant, 0, 0, "carrot", false).reason, "untilled");
  assert.equal(cv(garden.till, 0, 0).ok, true);
  assert.equal(cv(garden.plant, 0, 0, "star-fruit", false).reason, "no-seeds");
  assert.equal(cv(garden.plant, 0, 0, "carrot", false).ok, true);
  assert.equal(cv(garden.count_item, "seed:carrot"), 3);
  let ready = false;
  for (let i = 0; i < 16 && !ready; i++) {
    cv(garden.water, 0, 0);
    const day = cv(garden.sleep);
    assert.equal(day.ok, true);
    ready = cv(garden.plots)[0].progress >= 1;
  }
  assert.equal(ready, true, "carrot matured");
  const coinsBefore = cv(garden.summary).coins;
  const harv = cv(garden.harvest, 0, 0);
  assert.equal(harv.ok, true);
  assert.ok(harv.qty >= 1);
  assert.ok(["S", "A", "B", "C", "D"].includes(harv.grade));
  assert.ok(cv(garden.count_item, "crop:carrot") >= 1);
  const sold = cv(garden.sell_all);
  assert.equal(sold.ok, true);
  assert.ok(sold.total_net > 0);
  assert.ok(cv(garden.summary).coins > coinsBefore);
});

test("energy costs and tired refusal (till=10 like original)", () => {
  const { garden, cv } = makeGarden(2);
  cv(garden.till, 0, 0);
  assert.equal(cv(garden.summary).energy, 90);
  // spal energie oraniem; kolejna akcja ponad limit = tired, bez pobrania
  for (let i = 1; i < 10; i++) cv(garden.till, i % 6, Math.floor(i / 6));
  const e = cv(garden.summary).energy;
  const res = cv(garden.dispatch, { type: "cook", recipe_id: "sata-andagi" });
  if (e < 12) {
    assert.equal(res.reason, "tired");
    assert.equal(cv(garden.summary).energy, e);
  }
  cv(garden.sleep);
  assert.ok(cv(garden.summary).energy >= 100);
});

test("cook sata andagi + eat + talk + feed deer", () => {
  const { garden, cv } = makeGarden(9);
  const cooked = cv(garden.cook, "sata-andagi");
  assert.equal(cooked.ok, true);
  assert.ok(cooked.qty >= 2);
  assert.ok(cv(garden.count_item, "dish:sata-andagi") >= 1);
  assert.equal(cv(garden.count_item, "flour"), 2); // 4 - 2 z przepisu
  assert.equal(cv(garden.eat, "sata-andagi").ok, true);
  const talk = cv(garden.talk, "osaka");
  assert.equal(talk.ok, true);
  assert.equal(talk.gained, 6); // pierwszy raz w dniu, jak npc.mjs
  assert.equal(cv(garden.talk, "osaka").gained, 1);
  assert.equal(cv(garden.feed_deer).ok, true);
  assert.equal(cv(garden.summary).deer_trust, 12);
});

test("buy seed on plant, shop buy, command parser PL", () => {
  const { garden, cv } = makeGarden(1);
  cv(garden.till, 0, 0);
  const before = cv(garden.summary).coins;
  assert.equal(cv(garden.plant, 0, 0, "star-fruit", true).ok, true);
  assert.ok(cv(garden.summary).coins < before);
  assert.equal(cv(garden.command, "pomoc").ok, true);
  assert.equal(cv(garden.command, "zaoraj 1 1").ok, true);
  assert.equal(cv(garden.command, "posadz 1 1 carrot").ok, true);
  assert.equal(cv(garden.command, "podlej 1 1").ok, true);
  assert.equal(cv(garden.command, "bleble").ok, false);
});

test("determinism: same seed + same actions = same state_string", () => {
  const run = () => {
    const { garden, cv } = makeGarden(44);
    cv(garden.till, 0, 0);
    cv(garden.plant, 0, 0, "sata-wheat", false);
    for (let i = 0; i < 10; i++) { cv(garden.water, 0, 0); cv(garden.sleep); }
    return cv(garden.state_string) + "|" + cv(garden.ascii);
  };
  assert.equal(run(), run());
});

test("long run: 112 days stays sane, season cycles back to spring", () => {
  const { garden, cv } = makeGarden(99);
  cv(garden.till, 0, 0);
  cv(garden.plant, 0, 0, "carrot", false);
  for (let i = 0; i < 112; i++) cv(garden.sleep);
  const s = cv(garden.summary);
  assert.equal(s.day, 112);
  assert.equal(s.season, "spring");
  assert.ok(s.coins >= 0);
  assert.ok(cv(garden.shop).length > 0);
});

test("draw goes through gfx host (visible canvas, not headless logic)", () => {
  const { garden, cv, calls } = makeGarden(6);
  cv(garden.till, 0, 0);
  cv(garden.plant, 0, 0, "honey-flower", false);
  cv(garden.draw, 96, 32, 64);
  assert.ok(calls.some(([n]) => n === "clear"));
  assert.ok(calls.filter(([n]) => n === "rect").length >= 30);
  assert.ok(calls.some(([n]) => n === "text"));
});

test("page is a visible browser host wired to garden.paw + interpreter", () => {
  const html = readFileSync(new URL("../play/paw-garden.html", import.meta.url), "utf8");
  assert.match(html, /<canvas id="cv"/);
  assert.match(html, /fetch\("\.\.\/pawlang\/games\/garden\.paw"\)/);
  assert.match(html, /from "\.\.\/src\/pawlang\/index\.mjs"/);
  assert.match(html, /create_garden/);
  assert.match(html, /śpij/);
  assert.match(html, /pointerdown/);
});

test("garden pages: repeated row buttons name their row (aria-label)", () => {
  const paw = readFileSync(new URL("../play/paw-garden.html", import.meta.url), "utf8");
  const garden = readFileSync(new URL("../play/garden.html", import.meta.url), "utf8");
  assert.match(paw, /function row\(html, btn, fn, ariaName\)/);
  assert.match(garden, /function itemRow\(html, btnLabel, fn, ariaName\)/);
  for (const page of [paw, garden])
    assert.match(page, /if \(ariaName\) b\.setAttribute\("aria-label", `\$\{(?:btn|btnLabel)\}: \$\{ariaName\}`\)/);
  for (const named of [/\), e\.id\)\);/, /\), r\.name\)\);/, /\), n\.name\)\);/])
    assert.match(paw, named);
  for (const named of [/\), e\.name\)\);/, /\), displayName\(s\.id\)\)\);/, /\), r\.name\)\);/,
    /\), n\.name\)\);/, /\), q\.title\)\);/, /kontrakt: \$\{displayName\(c\.cropId\)\} dla \$\{c\.buyer\}/])
    assert.match(garden, named);
});
