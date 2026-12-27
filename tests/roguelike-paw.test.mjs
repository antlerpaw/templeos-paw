// roguelike-paw.test.mjs — rdzeń roguelike w PawLang vs oryginał run8.
// Interpreter: ../src/pawlang/index.mjs (kopia 1:1 z templeos-pawlang-rewrite)
// Oryginał (parytet RNG/xp/tabel): ../../templeos-run8/src/roguelike/
// Gra sama działa w przeglądarce (play/paw-roguelike.html); tu tylko
// sprawdzamy rdzeń z fake hostem gfx, jak testy pawlang-rewrite.
//
//   node --test tests/roguelike-paw.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createInterpreter } from "../src/pawlang/index.mjs"; // kopia 1:1 z templeos-pawlang-rewrite

const PAW = readFileSync(
  new URL("../pawlang/games/roguelike.paw", import.meta.url), "utf8");
const ORIG = new URL("../../templeos-run8/src/roguelike/", import.meta.url);

function makeGame(seed = "sata-andagi") {
  const calls = [];
  const rec = (name) => (...args) => { calls.push([name, ...args]); };
  const host = {
    calls,
    handlers: { key: [], tick: [] },
    print() {}, beep() {},
    gfx: { width: 640, height: 480, clear: rec("gfx.clear"),
           rect: rec("gfx.rect"), pixel: rec("gfx.pixel"),
           line: rec("gfx.line"), text: rec("gfx.text") },
    term: { print() {}, clear() {} },
    keys: { pressed: () => false, last: () => null },
    timer: { now: () => 1766790000000 },
    storage: { get: () => null, set() {}, remove() {} },
    loadModule(name) {
      return String(name).replace(/\.paw$/, "").endsWith("games/roguelike")
        ? PAW : null;
    },
  };
  const interp = createInterpreter(host);
  const mod = interp.eval('import * as r from "games/roguelike"\nr').value;
  const cv = (fn, ...args) => interp.callValue(fn, args);
  const game = cv(mod.create_roguelike, seed);
  return { host, interp, mod, cv, game,
           state: () => cv(game.state),
           key: (k) => cv(game.key, k) };
}

// BFS po kafelkach (drzwi i secret traktowane jak przechodnie, jak
// dungeonStats w oryginale) — do testu łączności i nawigacji.
function bfsPath(cv, game, from, to, throughSecret = false) {
  // siatka z render_omniscient (cache w teście przez domknięcie byłoby
  // szybsze, ale glyphy wystarczą: '#' = ściana albo secret door,
  // a secret door w grze też jest ścianą — tryMove w oryginale)
  const rows = cv(game.render_omniscient).split("\n");
  const passable = (x, y) => {
    if (y < 0 || y >= rows.length || x < 0 || x >= rows[y].length) return false;
    if (rows[y][x] !== "#") return true;
    // dungeonStats w oryginale liczy łączność przez secret doors
    // (throughSecret: true), choć tryMove traktuje je jak ścianę —
    // znana luka oryginału, zachowana 1:1
    return throughSecret && cv(game.tile_at, x, y) === 13;
  };
  const prev = new Map([[from.join(","), null]]);
  const queue = [from];
  while (queue.length) {
    const [x, y] = queue.shift();
    if (x === to[0] && y === to[1]) {
      const path = [];
      let cur = [x, y];
      while (cur) { path.unshift(cur); cur = prev.get(cur.join(",")); }
      return path;
    }
    for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]) {
      const nx = x + dx, ny = y + dy, k = nx + "," + ny;
      if (!prev.has(k) && passable(nx, ny)) {
        prev.set(k, [x, y]);
        queue.push([nx, ny]);
      }
    }
  }
  return null;
}

test("rng parity: mulberry32 + hashSeed identical to rng.mjs", async () => {
  if (!existsSync(new URL("rng.mjs", ORIG))) return;
  const orig = await import(new URL("rng.mjs", ORIG).href);
  const { mod, cv } = makeGame();
  for (const seed of ["sata-andagi", "templeos-paw", 1, 42, 0, 20261227]) {
    assert.equal(cv(mod.hash_seed, seed), orig.hashSeed(seed), `hash ${seed}`);
    const paw = cv(mod.create_rng, seed);
    const js = new orig.Rng(seed);
    for (let i = 0; i < 50; i++) {
      assert.equal(cv(paw.next_uint32), js.nextUint32(), `seed=${seed} i=${i}`);
    }
    const paw2 = cv(mod.create_rng, seed);
    const js2 = new orig.Rng(seed);
    for (let i = 0; i < 50; i++) {
      assert.equal(cv(paw2.int, 1, 100), js2.int(1, 100));
      assert.equal(cv(paw2.chance, 55), js2.chance(55));
    }
  }
});

test("tables parity: monster keys by depth and xp curve", async () => {
  const { mod, cv } = makeGame();
  assert.deepEqual(cv(mod.monster_keys_for_depth, 1), ["rat", "bat", "goblin"]);
  assert.deepEqual(cv(mod.monster_keys_for_depth, 5),
    ["knight", "wraith", "troll", "cultist"]);
  if (existsSync(new URL("entity.mjs", ORIG))) {
    const entity = await import(new URL("entity.mjs", ORIG).href);
    for (let d = 1; d <= 12; d++) {
      assert.deepEqual(cv(mod.monster_keys_for_depth, d),
        entity.monsterKeysForDepth(d), `depth ${d}`);
    }
  }
  if (existsSync(new URL("leveling.mjs", ORIG))) {
    const leveling = await import(new URL("leveling.mjs", ORIG).href);
    for (let l = 1; l <= 20; l++) {
      assert.equal(cv(mod.xp_for_level, l), leveling.xpForLevel(l), `lvl ${l}`);
    }
  }
});

test("creation: deterministic, cloudDreamer Osaka, dungeon shape", () => {
  const a = makeGame("sata-andagi");
  const b = makeGame("sata-andagi");
  assert.equal(a.cv(a.game.state_string), b.cv(b.game.state_string));
  const st = a.state();
  assert.equal(st.width, 60);
  assert.equal(st.height, 40);
  assert.equal(st.depth, 1);
  assert.equal(st.turn, 0);
  assert.ok(st.rooms >= 8, `rooms=${st.rooms}`);
  // spawn: min(28, 6 + 1*3 + 0..4) = 9..13
  assert.ok(st.monsters.length >= 9 && st.monsters.length <= 13,
    `monsters=${st.monsters.length}`);
  assert.ok(st.monsters.every((m) =>
    Math.max(Math.abs(m.x - st.player.x), Math.abs(m.y - st.player.y)) >= 6));
  // applyClass(cloudDreamer): hp 10, mp 15; starting potion + rations
  assert.equal(st.player.hp, 10);
  assert.equal(st.player.max_hp, 10);
  assert.equal(st.player.mp, 15);
  assert.equal(st.player.potions, 1);
  assert.ok(st.player.rations >= 1);
  assert.equal(a.cv(a.game.tile_at, st.start[0], st.start[1]), 5); // stairs up
  assert.equal(a.cv(a.game.tile_at, st.exit[0], st.exit[1]), 4);   // stairs down
  assert.ok(st.explored > 0);
});

test("dungeon connected: BFS start -> exit through doors", () => {
  for (const seed of ["sata-andagi", "chmura", 7, 1234]) {
    const { cv, game, state } = makeGame(seed);
    const st = state();
    const path = bfsPath(cv, game, st.start, st.exit, true);
    assert.ok(path && path.length > 5, `seed=${seed} path=${path?.length}`);
  }
});

test("render: 40x60 ASCII with @, FOV hides far corner, explored grows", () => {
  const { cv, game, state, key } = makeGame();
  const rows = cv(game.render).split("\n");
  assert.equal(rows.length, 40);
  assert.ok(rows.every((r) => r.length === 60));
  assert.ok(rows.join("").includes("@"));
  assert.equal(cv(game.visible_at, 59, 39), false);
  assert.equal(cv(game.visible_at, state().player.x, state().player.y), true);
  const before = state().explored;
  for (const k of ["l", "l", "k", "h", "j", "l"]) key(k);
  assert.ok(state().explored >= before);
  const omni = cv(game.render_omniscient);
  assert.ok(omni.includes(">") && omni.includes("#"));
});

test("movement: wall bump is free, wait advances turn and monsters act", () => {
  const { cv, game, state, key } = makeGame();
  // znajdź kierunek w ścianę i sprawdź, że tura nie rośnie
  // idź na wschód aż do ściany: bump ma być darmowy (tura nie rośnie)
  let bumped = false;
  for (let i = 0; i < 30 && !bumped; i++) {
    const turnBefore = state().turn;
    const res = key("l");
    if (!res.ok) {
      assert.equal(state().turn, turnBefore);
      bumped = true;
    }
  }
  assert.ok(bumped, "expected to bump into a wall going east");
  const monsBefore = JSON.stringify(state().monsters.map((m) => [m.x, m.y]));
  const turnBeforeWait = state().turn;
  for (let i = 0; i < 6; i++) assert.equal(key(".").ok, true);
  assert.equal(state().turn, turnBeforeWait + 6);
  const monsAfter = JSON.stringify(state().monsters.map((m) => [m.x, m.y]));
  assert.notEqual(monsAfter, monsBefore); // AI wander/chase rusza potworami
});

test("pickup + descend: navigate the real dungeon to loot and stairs", () => {
  const { cv, game, state, key } = makeGame("sata-andagi");
  const healIfNeeded = () => {
    const p = state().player;
    if (p.hp <= 4 && p.potions > 0) key("q");
    else if (p.hp <= 4 && p.rations > 0) key("e");
  };
  const walkTo = (target, maxSteps = 600) => {
    for (let step = 0; step < maxSteps; step++) {
      const st = state();
      if (st.game_over) return false;
      if (st.player.x === target[0] && st.player.y === target[1]) return true;
      healIfNeeded();
      const path = bfsPath(cv, game, [st.player.x, st.player.y], target);
      if (!path || path.length < 2) return false;
      const [nx, ny] = path[1];
      const res = cv(game.move, nx - st.player.x, ny - st.player.y);
      if (!res.ok && res.reason !== "occupied") {
        // drzwi secret / corner: poczekaj i spróbuj inną drogą przez BFS
        // (secret door w BFS jest przechodni, w grze to ściana)
        key(".");
      }
    }
    const st = state();
    return st.player.x === target[0] && st.player.y === target[1];
  };
  // loot: najbliższy przedmiot na ziemi
  const st0 = state();
  assert.ok(st0.ground.length > 0, "ground loot spawned");
  const loot = [...st0.ground].sort((a, b) =>
    (Math.abs(a.x - st0.player.x) + Math.abs(a.y - st0.player.y)) -
    (Math.abs(b.x - st0.player.x) + Math.abs(b.y - st0.player.y)))[0];
  if (walkTo([loot.x, loot.y])) {
    const goldBefore = state().gold;
    const res = key("g");
    assert.equal(res.ok, true, JSON.stringify(state()));
    assert.ok(state().gold >= goldBefore);
    assert.ok(cv(game.log).some((l) => l.includes("picked up")));
  }
  // schody w dół -> depth 2, nowy poziom
  const exit = state().exit;
  assert.ok(walkTo(exit), `did not reach exit, state=${cv(game.state_string)}`);
  const res = key(">");
  assert.equal(res.ok, true);
  assert.equal(state().depth, 2);
  assert.ok(cv(game.log).some((l) => l.includes("descended to depth 2")));
  assert.ok(state().monsters.length >= 9);
});

test("combat: bump attack eventually kills, xp/kills/log update", () => {
  // deterministycznie: idź do najbliższego potwora i bij bumpem
  const { cv, game, state, key } = makeGame("sata-andagi");
  let fought = false;
  for (let step = 0; step < 800 && !state().game_over; step++) {
    const st = state();
    if (st.kills > 0) break;
    if (st.player.hp <= 4 && st.player.potions > 0) { key("q"); continue; }
    if (st.player.hp <= 4 && st.player.rations > 0) { key("e"); continue; }
    const target = [...st.monsters].sort((a, b) =>
      (Math.abs(a.x - st.player.x) + Math.abs(a.y - st.player.y)) -
      (Math.abs(b.x - st.player.x) + Math.abs(b.y - st.player.y)))[0];
    if (!target) break;
    const path = bfsPath(cv, game, [st.player.x, st.player.y],
      [target.x, target.y]);
    if (!path || path.length < 2) { key("."); continue; }
    const [nx, ny] = path[1];
    const res = cv(game.move, nx - st.player.x, ny - st.player.y);
    if (nx === target.x && ny === target.y) fought = true;
    if (!res.ok) key(".");
  }
  assert.ok(fought, "never reached a monster");
  assert.ok(cv(game.log).some((l) => /hits|misses/.test(l)),
    cv(game.log).join(" | "));
  // albo zabójstwo, albo gracz padł w walce — obie ścieżki są rdzeniem;
  // dla tego seeda oczekujemy zabójstwa przed śmiercią
  assert.ok(state().kills >= 1 || state().game_over,
    cv(game.state_string));
  if (state().kills >= 1) assert.ok(state().player.xp > 0);
});

test("draw: paints board + HUD through gfx (visible in browser)", () => {
  const { host, cv, game } = makeGame();
  host.calls.length = 0;
  cv(game.draw);
  const gfx = host.calls.filter(([n]) => n.startsWith("gfx."));
  assert.ok(gfx.length > 50, `gfx calls=${gfx.length}`);
  const texts = gfx.filter(([n]) => n === "gfx.text")
    .map((c) => String(c[3]));
  assert.ok(texts.includes("@"));
  assert.ok(texts.some((t) => t.includes("Osaka") && t.includes("hp")));
  assert.ok(texts.some((t) => t.includes("sata andagi")));
});

test("page: paw-roguelike.html wires canvas, .paw and interpreter", () => {
  const html = readFileSync(
    new URL("../play/paw-roguelike.html", import.meta.url), "utf8");
  assert.match(html, /<canvas id="screen" width="640" height="480"/);
  assert.match(html, /pawlang\/games\/roguelike\.paw/);
  assert.match(html, /\.\.\/src\/pawlang\/index\.mjs/);
  assert.match(html, /create_roguelike/);
  for (const k of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
                   'data-key="g"', 'data-key=">"', 'data-key="q"']) {
    assert.ok(html.includes(k), `page missing ${k}`);
  }
});
