// Parytet logiki: platformer.paw (przez interpreter src/pawlang)
// vs oryginal src/platformer/*.mjs. Te same wejscia, krok 1/60,
// porownanie pozycji/predkosci/wyniku/stanu co scenariusz.
// Oryginal: $PLATFORMER_JS albo ../../templeos-run10/src/platformer/game.mjs
// (lokalny run). Bez niego testy parytetu sie skipuja, paw-only dzialaja.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createInterpreter } from "../src/pawlang/index.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const pawSrc = fs.readFileSync(
  path.join(here, "../pawlang/games/platformer.paw"), "utf8");
const jsPath = process.env.PLATFORMER_JS ??
  path.join(here, "../../templeos-run10/src/platformer/game.mjs");
const hasJs = fs.existsSync(jsPath);
const js = hasJs ? await import(pathToFileURL(jsPath).href) : null;
const levelsJs = hasJs
  ? await import(pathToFileURL(path.join(path.dirname(jsPath), "levels.mjs")).href)
  : null;

function pawGame(levelOrRows) {
  const interp = createInterpreter({ handlers: { key: [], tick: [] } });
  const { exports } = interp.eval(pawSrc);
  const g = Array.isArray(levelOrRows)
    ? interp.callValue(exports.create_platformer_rows, [levelOrRows])
    : interp.callValue(exports.create_platformer, [levelOrRows]);
  return { interp, exports, g,
    step: (i) => interp.callValue(g.step, [i]),
    snap: () => interp.callValue(g.snapshot, []),
    hud: () => interp.callValue(g.hud, []) };
}
const toJsInput = (i) => ({ left: !!i.left, right: !!i.right, up: !!i.up,
  down: !!i.down, jump: !!i.jump, jumpPressed: !!i.jump_pressed,
  dash: !!i.dash, dashPressed: !!i.dash_pressed });

function compare(t, label, levelOrRows, script) {
  if (!hasJs) { t.skip("brak oryginalu JS (PLATFORMER_JS)"); return; }
  const paw = pawGame(levelOrRows);
  const orig = Array.isArray(levelOrRows)
    ? js.createGame(levelOrRows.join("\n")) : js.createGame(levelOrRows);
  script.forEach((inp, f) => {
    paw.step(inp); orig.step(toJsInput(inp));
    if (f % 60 === 59 || f === script.length - 1) {
      const p = paw.snap(), o = orig.snapshot(), h = paw.hud(), oh = orig.hud();
      const at = `${label} frame ${f + 1}`;
      assert.equal(p.state, o.state, at);
      assert.equal(p.lives, o.lives, at);
      assert.equal(p.deaths, o.deaths, at);
      assert.equal(p.score, oh.score, at);
      assert.equal(p.coins, oh.coins, at);
      assert.equal(p.player.health, oh.health, at);
      assert.equal(p.player.nkeys, oh.keys, at);
      for (const k of ["x", "y", "vx", "vy"]) {
        assert.ok(Math.abs(p.player[k] - o.player[k]) < 1e-6,
          `${at} player.${k}: paw=${p.player[k]} js=${o.player[k]}`);
      }
      assert.equal(p.enemies.length, o.enemies.length, at);
      p.enemies.forEach((e, i) => {
        assert.equal(e.alive, o.enemies[i].alive, at);
        assert.equal(e.hp, o.enemies[i].hp, at);
        assert.ok(Math.abs(e.x - o.enemies[i].x) < 1e-6, `${at} enemy${i}.x`);
        assert.ok(Math.abs(e.y - o.enemies[i].y) < 1e-6, `${at} enemy${i}.y`);
      });
    }
  });
}
const frames = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));

test("poziomy: 6, te same id/nazwy/par/rozmiary co levels.mjs", (t) => {
  const { interp, exports } = pawGame(0);
  const sums = interp.callValue(exports.level_summaries, []);
  assert.equal(sums.length, 6);
  if (!hasJs) { t.skip("brak oryginalu JS"); return; }
  const orig = levelsJs.listLevelSummaries();
  sums.forEach((s, i) => {
    assert.equal(s.id, orig[i].id);
    assert.equal(s.name, orig[i].name);
    assert.equal(s.par_time, orig[i].parTime);
    assert.equal(s.width, orig[i].width);
    assert.equal(s.height, orig[i].height);
    assert.equal(s.require_boss, orig[i].requireBoss);
  });
});

test("grade_for_run = gradeForRun", (t) => {
  const { interp, exports } = pawGame(0);
  for (const args of [[30, 45, 11, 11, 0], [80, 45, 5, 11, 1],
    [200, 45, 0, 11, 5], [45, 45, 0, 0, 2]]) {
    const g = interp.callValue(exports.grade_for_run, args);
    if (hasJs) {
      const o = levelsJs.gradeForRun({ timeSeconds: args[0], parTime: args[1],
        coins: args[2], totalCoins: args[3], deaths: args[4] });
      assert.deepEqual({ grade: g.grade, points: g.points },
        { grade: o.grade, points: o.points });
    }
  }
  if (!hasJs) t.skip("brak oryginalu JS");
});

for (let lvl = 0; lvl < 6; lvl++) {
  test(`parytet poziom ${lvl}: bieg+skok+podwojny+dash 600 klatek`, (t) => {
    compare(t, `lvl${lvl}`, lvl, frames(600, (i) => ({
      right: i % 240 < 180, left: i % 240 >= 210,
      jump: (i % 90) < 30, jump_pressed: i % 90 === 0 || i % 90 === 24,
      dash: i % 150 === 100, dash_pressed: i % 150 === 100,
      down: i % 300 === 299,
    })));
  });
}

test("parytet custom: monety, checkpoint, klucz, drzwi, sprezyna, cel", (t) => {
  const rows = [
    "..............................",
    "..............................",
    "..P..o.o..C..K..D..S....o..G..",
    "##############################",
    "##############################",
  ];
  compare(t, "custom-goal", rows, frames(900, (i) => ({
    right: true, jump: i % 70 < 25, jump_pressed: i % 70 === 0 })));
});

test("parytet custom: hazard, patrol, stomp z gory", (t) => {
  const rows = [
    "........................",
    ".....P..................",
    "........................",
    "..........e.....^^......",
    "########################",
  ];
  compare(t, "custom-hazard", rows, frames(600, (i) => ({
    right: i > 30, jump: i % 80 < 20, jump_pressed: i % 80 === 40 })));
});

test("parytet custom: conveyor, oneway drop, slope, bouncy, drabina", (t) => {
  const rows = [
    "................................",
    "..P..........H..................",
    "....====.....H..../##\\....b...G.",
    "##########>>>>>>>>##############",
    "################################",
  ];
  compare(t, "custom-tiles", rows, frames(900, (i) => ({
    right: i % 200 < 170, up: i % 200 >= 170,
    jump: i % 60 < 20, jump_pressed: i % 60 === 0,
    down: i === 120 })));
});

test("paw-only: draw przez gfx hosta nie rzuca, hud kompletny", () => {
  const calls = [];
  const host = { handlers: { key: [], tick: [] },
    gfx: { width: 640, height: 480,
      clear: (c) => calls.push(["clear", c]),
      rect: (...a) => calls.push(["rect", ...a]),
      line: (...a) => calls.push(["line", ...a]),
      text: (...a) => calls.push(["text", ...a]),
      pixel: (...a) => calls.push(["pixel", ...a]) } };
  const interp = createInterpreter(host);
  const { exports } = interp.eval(pawSrc);
  for (let lvl = 0; lvl < 6; lvl++) {
    const g = interp.callValue(exports.create_platformer, [lvl]);
    for (let i = 0; i < 120; i++) {
      interp.callValue(g.step, [{ right: true, jump_pressed: i === 30, jump: i >= 30 && i < 50 }]);
    }
    interp.callValue(g.draw, []);
    const h = interp.callValue(g.hud, []);
    assert.ok(h.level_name && h.formatted_time.includes(":"));
  }
  assert.ok(calls.filter((c) => c[0] === "rect").length > 100);
  assert.ok(calls.some((c) => c[0] === "text"));
});

test("parytet custom: boss arena + flyer + chaser 1800 klatek", (t) => {
  const rows = [
    "........................................",
    "........................................",
    "....f...................................",
    "..P......c..........B...............G...",
    "########################################",
    "########################################",
  ];
  compare(t, "custom-boss", rows, frames(1800, (i) => ({
    right: i % 300 < 200, left: i % 300 >= 260,
    jump: i % 55 < 22, jump_pressed: i % 55 === 0 || i % 55 === 20,
    dash_pressed: i % 200 === 150, dash: i % 200 === 150 })));
});
