import test from "node:test";
import assert from "node:assert/strict";
import {
  SeededRng, Vec2, Easing, rectsOverlap, parseAsciiLevel, parseJsonLevel,
  levelToJson, validateLevel, loadBuiltinLevel, listLevelSummaries, Tile,
  createGame, Game, generateLevel, generateCampaign, analyzeLevel,
  isGoalReachable, repairLevelRows, encodeInput, decodeInput,
  compressFrames, decompressFrames, ReplayRecorder, SpeedrunTimer,
  Camera, buildParallax, parallaxDrawList, ParticleSystem, Enemy,
  ScoreKeeper, GameTimer, MovingPlatform, gradeForRun, themeFor,
} from "../src/platformer/index.mjs";

function makeRows(width, height, placements = {}, groundRows = 1) {
  const grid = Array.from({ length: height }, () => Array.from({ length: width }, () => "."));
  for (let row = height - groundRows; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) grid[row][col] = "#";
  }
  for (const [key, char] of Object.entries(placements)) {
    const [x, y] = key.split(",").map(Number);
    grid[y][x] = char;
  }
  return grid.map((row) => row.join(""));
}
function flatGame(placements = {}, options = {}) {
  const rows = makeRows(34, 12, { "2,10": "P", "31,10": "G", ...placements });
  return createGame({ id: "test-flat", name: "Test Flat", rows }, options);
}
function settle(game, frames = 12) {
  for (let i = 0; i < frames; i += 1) game.step({});
  return game;
}
function step(game, input, frames) {
  for (let i = 0; i < frames; i += 1) game.step(input);
}

test("seeded rng is deterministic and bounded", () => {
  const a = new SeededRng("sata");
  const b = new SeededRng("sata");
  const seqA = Array.from({ length: 20 }, () => a.next());
  const seqB = Array.from({ length: 20 }, () => b.next());
  assert.deepEqual(seqA, seqB);
  assert.ok(seqA.every((value) => value >= 0 && value < 1));
  const rng = new SeededRng(42);
  for (let i = 0; i < 200; i += 1) {
    const value = rng.int(2, 5);
    assert.ok(value >= 2 && value <= 5);
  }
  assert.deepEqual(rng.shuffle([1, 2, 3]).sort(), [1, 2, 3]);
  const snap = rng.snapshot();
  const expected = rng.next();
  rng.restore(snap);
  assert.equal(rng.next(), expected);
});

test("math helpers: vec2, easing, aabb", () => {
  const v = new Vec2(3, 4);
  assert.equal(v.length(), 5);
  assert.deepEqual(v.add(new Vec2(1, 1)).toJSON(), { x: 4, y: 5 });
  assert.ok(Math.abs(v.normalized().length() - 1) < 1e-9);
  assert.equal(Easing.linear(0.5), 0.5);
  assert.ok(Easing.bounceOut(1) > 0.99);
  assert.ok(rectsOverlap({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 }));
  assert.ok(!rectsOverlap({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 10, h: 10 }));
});

test("ascii parser extracts tiles, entities, spawn and goal", () => {
  const rows = makeRows(20, 8, {
    "2,6": "P", "17,6": "G", "5,6": "o", "7,6": "e", "9,5": "=", "11,6": "C", "13,6": "^",
  });
  const level = parseAsciiLevel(rows, { id: "ascii", name: "Ascii" });
  assert.equal(level.spawn.tx, 2);
  assert.equal(level.goal.tx, 17);
  assert.equal(level.map.get(9, 5), Tile.OneWay);
  assert.equal(level.map.get(13, 6), Tile.Spikes);
  assert.ok(level.entities.some((entity) => entity.kind === "sataCoin"));
  assert.ok(level.entities.some((entity) => entity.kind === "patrol"));
  assert.ok(level.entities.some((entity) => entity.kind === "checkpoint"));
  assert.equal(validateLevel(level).ok, true);
});

test("json parser and levelToJson roundtrip", () => {
  const rows = makeRows(18, 8, { "1,6": "P", "16,6": "G", "6,6": "o" });
  const level = parseJsonLevel({ id: "json", name: "Json", theme: "mochi-garden", rows });
  const json = levelToJson(level);
  const again = parseJsonLevel(json);
  assert.equal(again.id, "json");
  assert.equal(again.theme, "mochi-garden");
  assert.equal(again.spawn.tx, 1);
  assert.equal(again.goal.tx, 16);
  assert.ok(again.entities.some((entity) => entity.kind === "sataCoin"));
});

test("all builtin levels validate and are reachable", () => {
  const summaries = listLevelSummaries();
  assert.equal(summaries.length, 6);
  for (const summary of summaries) {
    const level = loadBuiltinLevel(summary.id);
    const validation = validateLevel(level);
    assert.equal(validation.ok, true, `${summary.id}: ${validation.problems.join(",")}`);
    assert.equal(isGoalReachable(level), true, `${summary.id} goal unreachable`);
    assert.ok(validation.coins > 0);
  }
});

test("player falls, lands and runs on ground", () => {
  const game = settle(flatGame());
  assert.equal(game.player.body.onGround, true);
  const startX = game.player.body.x;
  step(game, { right: true }, 40);
  assert.ok(game.player.body.x > startX + 60);
  assert.equal(game.player.animState, "run");
});

test("coyote time allows a jump just after leaving a ledge", () => {
  const rows = makeRows(30, 12, { "2,10": "P", "27,10": "G" }, 0);
  const grid = rows.map((row) => row.split(""));
  for (let x = 0; x < 12; x += 1) grid[11][x] = "#";
  for (let x = 20; x < 30; x += 1) grid[11][x] = "#";
  const game = createGame({ id: "coyote", rows: grid.map((row) => row.join("")) });
  settle(game);
  let guard = 0;
  while (game.player.body.onGround && guard < 300) {
    game.step({ right: true });
    guard += 1;
  }
  game.step({ right: true });
  game.step({ right: true, jump: true, jumpPressed: true });
  assert.ok(game.player.body.vy < -200, `vy=${game.player.body.vy}`);
  assert.ok(game.drainEvents().some((event) => event.type === "playerJump" && event.kind === "coyote"));
});

test("jump buffer fires on landing", () => {
  const game = settle(flatGame());
  game.player.body.y -= 46;
  game.player.body.vy = 260;
  game.player.body.onGround = false;
  game.player.jumpsUsed = 2;
  game.step({ jump: true, jumpPressed: true });
  let jumped = false;
  for (let i = 0; i < 20 && !jumped; i += 1) {
    game.step({ jump: true });
    jumped = game.player.body.vy < -200;
  }
  assert.equal(jumped, true);
});

test("variable jump height: releasing jump cuts the rise", () => {
  const held = settle(flatGame());
  const tapped = settle(flatGame());
  held.step({ jump: true, jumpPressed: true });
  tapped.step({ jump: true, jumpPressed: true });
  let heldApex = held.player.body.y;
  let tappedApex = tapped.player.body.y;
  for (let i = 0; i < 50; i += 1) {
    held.step({ jump: true });
    tapped.step({});
    heldApex = Math.min(heldApex, held.player.body.y);
    tappedApex = Math.min(tappedApex, tapped.player.body.y);
  }
  assert.ok(heldApex < tappedApex - 18, `held=${heldApex} tapped=${tappedApex}`);
});

test("double jump works once and not three times", () => {
  const game = settle(flatGame());
  game.step({ jump: true, jumpPressed: true });
  step(game, { jump: true }, 12);
  game.step({ jump: true, jumpPressed: true });
  assert.equal(game.player.stats.doubleJumps, 1);
  assert.ok(game.player.body.vy < -250);
  step(game, { jump: true }, 8);
  const vyBefore = game.player.body.vy;
  game.step({ jump: true, jumpPressed: true });
  assert.equal(game.player.stats.doubleJumps, 1);
  assert.ok(game.player.body.vy > vyBefore - 40);
});

test("wall slide and wall jump", () => {
  const placements = { "2,10": "P", "30,10": "G" };
  for (let y = 0; y < 11; y += 1) placements[`16,${y}`] = "#";
  const game = createGame({ id: "wall", rows: makeRows(34, 12, placements) });
  settle(game, 4);
  game.player.body.x = 16 * 16 - game.player.body.w - 1;
  game.player.body.y = 30;
  game.player.body.vy = 120;
  game.player.body.onGround = false;
  let sliding = false;
  for (let i = 0; i < 30 && !sliding; i += 1) {
    game.step({ right: true });
    sliding = game.player.wallSliding;
  }
  assert.equal(sliding, true);
  assert.ok(game.player.body.vy <= game.player.config.wallSlideSpeed + 30);
  game.step({ right: true, jump: true, jumpPressed: true });
  assert.equal(game.player.stats.wallJumps, 1);
  assert.ok(game.player.body.vx < 0);
  assert.ok(game.player.body.vy < -200);
});

test("dash bursts forward and is consumed until landing", () => {
  const game = settle(flatGame());
  const startX = game.player.body.x;
  game.step({ right: true, dash: true, dashPressed: true });
  assert.equal(game.player.stats.dashes, 1);
  step(game, { right: true }, 9);
  assert.ok(game.player.body.x - startX > 52, `moved=${game.player.body.x - startX}`);
});

test("one-way platform lands from above and drops through", () => {
  const placements = {};
  for (let x = 4; x < 12; x += 1) placements[`${x},8`] = "=";
  const game = flatGame(placements);
  settle(game, 4);
  game.player.body.x = 6 * 16;
  game.player.body.y = 8 * 16 - 60;
  game.player.body.vy = 40;
  step(game, {}, 40);
  assert.equal(game.player.body.onGround, true);
  assert.ok(Math.abs(game.player.body.y + game.player.body.h - 8 * 16) < 1.5);
  game.step({ down: true, jump: true, jumpPressed: true });
  step(game, {}, 30);
  assert.ok(game.player.body.y + game.player.body.h > 8 * 16 + 8);
});

test("slope surface math and walking up a slope", () => {
  const placements = { "10,10": "/", "11,9": "/", "12,9": "#" };
  const game = flatGame(placements);
  const map = game.level.map;
  assert.equal(map.slopeSurfaceY(10, 10, 10 * 16), 11 * 16);
  assert.equal(map.slopeSurfaceY(10, 10, 11 * 16), 10 * 16);
  settle(game);
  const startY = game.player.body.y;
  let sawSlope = false;
  for (let i = 0; i < 220; i += 1) {
    game.step({ right: true });
    sawSlope = sawSlope || game.player.body.onSlope;
    if (game.player.body.x > 12 * 16) break;
  }
  assert.equal(sawSlope, true);
  assert.ok(game.player.body.y < startY - 8, `y ${startY} -> ${game.player.body.y}`);
});

test("conveyor belt carries an idle player", () => {
  const placements = {};
  for (let x = 0; x < 34; x += 1) placements[`${x},11`] = ">";
  const game = flatGame(placements);
  settle(game);
  const startX = game.player.body.x;
  step(game, {}, 60);
  assert.ok(game.player.body.x > startX + 30, `moved=${game.player.body.x - startX}`);
  assert.ok(game.player.body.conveyorVx > 0);
});

test("spring launches the player", () => {
  const game = flatGame({ "6,10": "S" });
  settle(game, 4);
  game.player.body.x = 6 * 16 + 2;
  game.player.body.y = 10 * 16 - 40;
  game.player.body.vy = 120;
  let launched = false;
  for (let i = 0; i < 40 && !launched; i += 1) {
    game.step({});
    launched = game.player.body.vy < -380;
  }
  assert.equal(launched, true);
  assert.ok(game.player.stats.springs >= 1);
});

test("moving platform carries a standing player", () => {
  const platform = new MovingPlatform({
    x: 80, y: 140, w: 48, h: 8, fromX: 80, fromY: 140, toX: 200, toY: 140, speed: 60,
  });
  const game = flatGame({}, { movingPlatforms: [platform] });
  settle(game, 4);
  game.player.body.x = platform.x + 18;
  game.player.body.y = platform.y - game.player.body.h - 2;
  game.player.body.vy = 30;
  step(game, {}, 20);
  const startX = game.player.body.x;
  step(game, {}, 60);
  assert.ok(game.player.body.x > startX + 24, `moved=${game.player.body.x - startX}`);
});

test("patrol, chaser and flyer state machines react to the player", () => {
  const game = settle(flatGame({ "12,10": "e", "20,10": "c", "24,5": "f" }));
  const patrol = game.enemies.find((enemy) => enemy.kind === "patrol");
  const chaser = game.enemies.find((enemy) => enemy.kind === "chaser");
  const flyer = game.enemies.find((enemy) => enemy.kind === "flyer");
  const patrolStart = patrol.body.x;
  step(game, {}, 50);
  assert.ok(Math.abs(patrol.body.x - patrolStart) > 8);
  game.player.body.x = chaser.body.x - 70;
  game.player.body.y = chaser.body.y;
  step(game, {}, 6);
  assert.equal(chaser.state, "chase");
  game.player.body.x = flyer.body.x - 50;
  game.player.body.y = flyer.body.y;
  step(game, {}, 6);
  assert.equal(flyer.state, "chase");
});

test("boss wakes, attacks, becomes vulnerable and enrages", () => {
  const game = flatGame({ "18,10": "B" });
  const boss = game.enemies.find((enemy) => enemy.kind === "boss");
  assert.equal(boss.state, "sleeping");
  settle(game, 4);
  game.player.body.x = boss.body.x - 120;
  game.player.body.y = boss.body.y;
  const states = new Set();
  for (let i = 0; i < 60 * 9; i += 1) {
    game.player.health = 3;
    game.player.invulnerableTimer = 1;
    game.player.body.x = boss.body.x - 110;
    game.step({});
    states.add(boss.state);
    if (boss.state === "stunned") break;
  }
  assert.ok(states.has("chase"), [...states].join(","));
  assert.equal(boss.state, "stunned");
  assert.equal(boss.vulnerable, true);
  boss.hp = 4;
  assert.equal(boss.takeDamage(1, "stomp", []), true);
  assert.equal(boss.phase, 3);
  assert.equal(boss.enraged, true);
});

test("collectibles, checkpoint, combo score and timer", () => {
  const game = flatGame({ "5,10": "o", "7,10": "o", "10,10": "C", "13,10": "h" });
  settle(game);
  game.player.health = 2;
  step(game, { right: true }, 170);
  assert.ok(game.collectibles.collectedCoins >= 2);
  assert.ok(game.score.score > 0);
  assert.ok(game.collectibles.activeCheckpoint !== null);
  assert.ok(game.player.spawnX > 100);
  const keeper = new ScoreKeeper();
  keeper.add(100);
  keeper.add(100);
  keeper.add(100);
  keeper.add(100);
  assert.equal(keeper.multiplier, 2);
  const timer = new GameTimer(10);
  timer.update(4);
  assert.equal(timer.remaining, 6);
  assert.equal(timer.format(), "00:04.00");
});

test("camera lookahead, shake, bounds and parallax layers", () => {
  const camera = new Camera({ viewWidth: 320, viewHeight: 180 });
  camera.setBounds(1600, 400);
  camera.snapTo(200, 200);
  const beforeX = camera.x;
  for (let i = 0; i < 60; i += 1) camera.update(1 / 60, { x: 500, y: 200 }, { x: 170, y: 0 });
  assert.ok(camera.x > beforeX + 80);
  camera.addShake(8, 0.4);
  camera.update(1 / 60, { x: 500, y: 200 }, { x: 0, y: 0 });
  assert.ok(Math.abs(camera.offsetX) > 0 || Math.abs(camera.offsetY) > 0);
  const layers = buildParallax("sata-sky", 7, 1600);
  assert.equal(layers.length, 5);
  const commands = parallaxDrawList(layers, camera, 1.5);
  assert.ok(commands.length > 10);
  assert.ok(commands.some((command) => command.layer === "farClouds"));
  assert.equal(themeFor("nope").skyTop, themeFor("sata-sky").skyTop);
});

test("particles burst, update, draw and expire", () => {
  const system = new ParticleSystem({ seed: "test" });
  system.burst("sataCrumbs", 100, 100);
  system.burst("cloudPuff", 100, 100);
  assert.ok(system.count >= 20);
  const commands = system.drawList(null);
  assert.ok(commands.every((command) => command.type === "particle"));
  for (let i = 0; i < 180; i += 1) system.update(1 / 60);
  assert.equal(system.count, 0);
  assert.throws(() => system.burst("nope", 0, 0), RangeError);
});

test("procedural generator is seeded, deterministic and always passable", () => {
  const first = generateLevel("sata-42", { difficulty: 0.6, withMovingPlatform: true });
  const second = generateLevel("sata-42", { difficulty: 0.6, withMovingPlatform: true });
  assert.deepEqual(first.rows, second.rows);
  assert.equal(first.goalReachable, true);
  assert.equal(first.validation.ok, true);
  for (let seed = 1; seed <= 40; seed += 1) {
    for (const difficulty of [0, 0.5, 1]) {
      const generated = generateLevel(`${seed}-${difficulty}`, { difficulty });
      assert.equal(generated.goalReachable, true, `seed ${seed} difficulty ${difficulty}`);
    }
  }
  const analysis = analyzeLevel(first.level);
  assert.ok(analysis.coins > 0);
  assert.ok(analysis.reachableRatio > 0.5);
  const campaign = generateCampaign("nap", 4);
  assert.equal(campaign.length, 4);
  assert.ok(campaign.every((entry) => entry.goalReachable));
});

test("repair bridges an unreachable high goal", () => {
  const rows = makeRows(30, 12, { "2,10": "P", "27,2": "G" });
  const broken = parseAsciiLevel(rows, { id: "broken" });
  assert.equal(isGoalReachable(broken), false);
  const repaired = repairLevelRows(rows, { id: "broken" });
  assert.equal(repaired.repaired, true);
  assert.ok(repaired.bridges > 0);
  assert.equal(isGoalReachable(repaired.level), true);
});

test("input encoding and replay compression roundtrip", () => {
  const input = { left: true, jump: true, jumpPressed: true, dashPressed: true };
  assert.deepEqual(decodeInput(encodeInput(input)), {
    left: true, right: false, up: false, down: false,
    jump: true, jumpPressed: true, dash: false, dashPressed: true,
  });
  const frames = [0, 0, 0, 16, 16, 2, 0];
  assert.deepEqual(decompressFrames(compressFrames(frames)), frames);
  const recorder = new ReplayRecorder({ levelId: "x" });
  frames.forEach((frame) => recorder.record(frame));
  const restored = ReplayRecorder.deserialize(recorder.toJSON());
  assert.deepEqual(restored.frames, frames);
});

test("replay reproduces the exact deterministic state hash", () => {
  const game = createGame(0, { record: true });
  for (let i = 0; i < 360; i += 1) {
    game.step({
      right: i % 90 < 70,
      left: i % 90 >= 80,
      jump: i % 45 < 20,
      jumpPressed: i % 45 === 0,
      dashPressed: i === 150,
      dash: i === 150,
    });
  }
  const replay = Game.replay(0, game.recorder.serialize());
  assert.equal(replay.finalHash, game.stateHash());
  assert.equal(replay.frames, game.frame);
});

test("save and load roundtrip, tampered save is rejected", () => {
  const game = settle(flatGame({ "6,10": "o" }));
  step(game, { right: true }, 80);
  const save = game.save();
  const hashAtSave = game.stateHash();
  step(game, { right: true }, 80);
  assert.notEqual(game.stateHash(), hashAtSave);
  const loaded = Game.fromSave({ id: "test-flat", rows: makeRows(34, 12, { "2,10": "P", "31,10": "G", "6,10": "o" }) }, save);
  assert.equal(loaded.stateHash(), hashAtSave);
  const tampered = JSON.parse(JSON.stringify(save));
  tampered.snapshot.lives = 99;
  assert.throws(() => game.loadSave(tampered), TypeError);
});

test("speedrun splits track deltas against a personal best", () => {
  const pb = new SpeedrunTimer(["checkpoint", "goal"]);
  pb.start();
  pb.update(10);
  pb.split("checkpoint");
  pb.update(12);
  pb.finish("goal");
  const run = new SpeedrunTimer(["checkpoint", "goal"]);
  run.start(pb.summary() && { splits: pb.splits, finalTime: pb.finalTime });
  run.update(9);
  const split = run.split("checkpoint");
  assert.equal(split.delta, -1);
  run.update(11);
  run.finish("goal");
  assert.equal(run.isPersonalBest(), true);
  assert.equal(run.summary().splits.length, 2);
  assert.ok(run.summary().formatted.startsWith("00:20"));
});

test("reaching the goal wins with bonus and grade", () => {
  const rows = makeRows(16, 10, { "2,8": "P", "8,8": "G", "5,8": "o" });
  const game = createGame({ id: "win", name: "Win", parTime: 30, rows });
  settle(game);
  for (let i = 0; i < 240 && game.state === "playing"; i += 1) game.step({ right: true });
  assert.equal(game.state, "won");
  assert.ok(game.winBonus > 0);
  assert.ok(["S", "A", "B", "C", "D"].includes(game.grade.grade));
  assert.equal(gradeForRun({ timeSeconds: 10, parTime: 30, coins: 5, totalCoins: 5, deaths: 0 }).grade, "S");
});

test("key opens a mochi door", () => {
  const placements = { "6,10": "K", "12,10": "D", "12,9": "#" };
  const game = flatGame(placements);
  settle(game);
  step(game, { right: true }, 260);
  assert.equal(game.level.map.get(12, 10), Tile.Empty);
  assert.ok(game.player.body.x > 12 * 16);
  assert.ok(game.drainEvents().some((event) => event.type === "doorOpened"));
});

test("stomping defeats an enemy and bounces the player", () => {
  const game = flatGame({ "10,10": "e" });
  settle(game, 4);
  const enemy = game.enemies[0];
  game.player.body.x = enemy.body.x;
  game.player.body.y = enemy.body.y - 34;
  game.player.body.vy = 240;
  let stomped = false;
  for (let i = 0; i < 40 && !stomped; i += 1) {
    game.step({ jump: true });
    stomped = !enemy.alive;
  }
  assert.equal(stomped, true);
  assert.ok(game.player.stats.stomps >= 1);
  assert.ok(game.score.enemiesDefeated >= 1);
});

test("hazard damage, respawn, lives and game over", () => {
  const game = flatGame({ "8,11": "^" }, { lives: 0 });
  settle(game);
  game.player.health = 1;
  game.player.body.x = 8 * 16 + 2;
  game.player.body.y = 10 * 16;
  game.player.invulnerableTimer = 0;
  for (let i = 0; i < 90 && game.state === "playing"; i += 1) game.step({});
  assert.equal(game.state, "gameOver");
  assert.equal(game.deaths, 1);
  const retry = flatGame({}, { lives: 2 });
  settle(retry);
  retry.player.kill("test", []);
  retry.step({});
  assert.equal(retry.state, "playing");
  assert.equal(retry.lives, 1);
  assert.equal(retry.player.dead, false);
});

test("render list and hud expose a cute complete frame", () => {
  const game = createGame(0);
  step(game, { right: true }, 30);
  const commands = game.renderList();
  assert.ok(commands.some((command) => command.type === "sky"));
  assert.ok(commands.some((command) => command.type === "tile" && command.cute));
  assert.ok(commands.some((command) => command.type === "player"));
  assert.ok(commands.some((command) => command.type === "hud"));
  const hud = game.hud();
  assert.equal(hud.levelId, "sata-meadow-1");
  assert.ok(hud.totalCoins > 0);
  const enemy = new Enemy("flyer", 100, 80);
  assert.equal(enemy.def.label, "cloud bat");
});
