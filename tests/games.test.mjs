import test from "node:test";
import assert from "node:assert/strict";
import { Framebuffer } from "../src/graphics/framebuffer.mjs";
import {
  RaycasterGame, RpgGame, SnakeLobby, FxSystem, GamesSuite,
  FixedLoop, InputMap, MemoryVfs, HighScores, SaveSlots, SfxBank,
  scriptedInputMatrix, simulateNetworkMatch, lockstepReference, lockstepSessionReference,
  stampForScore, expForLevel,
} from "../src/games/index.mjs";

function step(game, seconds, input = {}) {
  const steps = Math.round(seconds * 60);
  for (let i = 0; i < steps; i++) game.update(1 / 60, input);
}

test("raycaster: player moves and walls collide", () => {
  const game = new RaycasterGame({ seed: 42 });
  const startX = game.player.x;
  step(game, 1, { forward: 1 });
  assert.ok(game.player.x > startX + 2, `moved to ${game.player.x}`);
  game.player.x = 5.5;
  game.player.y = 1.5;
  game.player.angle = 0;
  step(game, 2, { forward: 1 });
  assert.ok(game.player.x < 5.8, `wall stopped player at ${game.player.x}`);
  assert.equal(game.isSolidAt(6.5, 1.5), true);
  assert.equal(game.circleCollides(5.9, 1.5, 0.24), true);
});

test("raycaster: turning and strafing are deterministic", () => {
  const run = () => {
    const game = new RaycasterGame({ seed: 123 });
    for (let i = 0; i < 180; i++) {
      game.update(1 / 60, { forward: i % 3 === 0 ? 1 : 0, strafe: i % 5 === 0 ? 1 : 0, turn: i % 7 === 0 ? 0.6 : 0 });
    }
    return game.checksum();
  };
  assert.equal(run(), run());
});

test("raycaster: enemy AI pathfinds and chases the player", () => {
  const game = new RaycasterGame({ seed: 42 });
  const path = game.findPath(1.5, 1.5, 11.5, 12.5);
  assert.ok(path.length > 10, "path through the level exists");
  assert.ok(path.some((node) => game.doorAt(node.tx, node.ty)), "path routes through a door");
  const enemy = game.enemies[0];
  enemy.x = 5.5;
  enemy.y = 1.5;
  enemy.alerted = true;
  enemy.state = "chase";
  game.player.x = 1.5;
  game.player.y = 1.5;
  const before = Math.hypot(enemy.x - game.player.x, enemy.y - game.player.y);
  step(game, 1, {});
  const after = Math.hypot(enemy.x - game.player.x, enemy.y - game.player.y);
  assert.ok(after < before - 0.8, `enemy closed distance ${before} -> ${after}`);
});

test("raycaster: hitscan shot hits enemy, spends ammo, can kill", () => {
  const game = new RaycasterGame({ seed: 42 });
  const enemy = game.enemies[0];
  enemy.x = 4.5;
  enemy.y = 1.5;
  game.player.x = 1.5;
  game.player.y = 1.5;
  game.player.angle = 0;
  const ammoBefore = game.player.ammo.cells;
  const hpBefore = enemy.hp;
  const result = game.shoot();
  assert.equal(result.fired, true);
  assert.equal(result.hits, 1);
  assert.ok(enemy.hp < hpBefore);
  assert.equal(game.player.ammo.cells, ammoBefore - 1);
  enemy.hp = 5;
  game.player.cooldown = 0;
  const kill = game.shoot();
  assert.equal(kill.kills, 1);
  assert.equal(enemy.alive, false);
  assert.ok(game.score > 0);
  assert.equal(game.stats.kills, 1);
});

test("raycaster: wall blocks shots", () => {
  const game = new RaycasterGame({ seed: 42 });
  const enemy = game.enemies[0];
  enemy.x = 8.5;
  enemy.y = 1.5;
  game.player.x = 1.5;
  game.player.y = 1.5;
  game.player.angle = 0;
  const result = game.shoot();
  assert.equal(result.hits, 0);
  assert.equal(enemy.hp, enemy.maxHp);
  assert.equal(game.hasLineOfSight(1.5, 1.5, 8.5, 1.5), false);
});

test("raycaster: doors open and become passable", () => {
  const game = new RaycasterGame({ seed: 42 });
  const door = game.doors[0];
  game.player.x = door.x - 1;
  game.player.y = door.y;
  game.player.angle = 0;
  assert.equal(game.isSolidTile(door.tx, door.ty), true);
  const used = game.use();
  assert.equal(used.used, true);
  step(game, 1, {});
  assert.equal(door.open, 1);
  assert.equal(game.isSolidTile(door.tx, door.ty), false);
  const beforeX = game.player.x;
  step(game, 1, { forward: 1 });
  assert.ok(game.player.x > beforeX + 1.5, "walked through the doorway");
});

test("raycaster: sata pickup heals, key unlocks exit, level advances", () => {
  const game = new RaycasterGame({ seed: 42 });
  game.player.hp = 40;
  const sata = game.pickups.find((pickup) => pickup.kind === "sata");
  game.player.x = sata.x;
  game.player.y = sata.y;
  game.update(1 / 60, {});
  assert.equal(sata.taken, true);
  assert.ok(game.player.hp > 40);
  assert.ok(game.player.speedBoostTimer > 0);
  game.player.x = game.exit.x - 1;
  game.player.y = game.exit.y;
  assert.equal(game.tryExit(), false);
  const key = game.pickups.find((pickup) => pickup.kind === "key");
  game.player.x = key.x;
  game.player.y = key.y;
  game.update(1 / 60, {});
  assert.equal(game.hasKey, true);
  game.player.x = game.exit.x;
  game.player.y = game.exit.y;
  game.update(1 / 60, {});
  assert.equal(game.state, "levelclear");
  assert.equal(game.nextLevel(), true);
  assert.equal(game.levelIndex, 1);
  assert.equal(game.state, "playing");
});

test("raycaster: renders a frame and save/load round-trips", () => {
  const game = new RaycasterGame({ seed: 9 });
  step(game, 0.5, { forward: 1, turn: 0.2 });
  const fb = new Framebuffer(320, 240);
  game.render(fb);
  const colors = new Set(fb.pixels);
  assert.ok(colors.size > 6, `frame has ${colors.size} colors`);
  const restored = RaycasterGame.deserialize(JSON.parse(JSON.stringify(game.serialize())));
  assert.equal(restored.checksum(), game.checksum());
  assert.equal(restored.score, game.score);
});

test("rpg: dialog starts a quest, shop supplies it, elder rewards it", () => {
  const game = new RpgGame({ seed: 7 });
  game.player.tx = 9;
  game.player.ty = 6;
  const talked = game.talk();
  assert.equal(talked.ok, true);
  assert.match(game.dialog.text, /sata/);
  const chosen = game.chooseDialog(0);
  assert.equal(chosen.effectResult.ok, true);
  assert.equal(game.quests.sataForElder.state, "active");
  const bought = game.buy("sata", 2);
  assert.equal(bought.ok, true);
  assert.ok(game.itemCount("sata") >= 3);
  assert.equal(game.quests.sataForElder.state, "ready");
  game.player.tx = 9;
  game.player.ty = 6;
  const completed = game.talk();
  assert.equal(completed.questCompleted, "sataForElder");
  assert.equal(game.quests.sataForElder.state, "done");
  assert.equal(game.itemCount("luckyCharm"), 1);
  const equipped = game.equip("luckyCharm");
  assert.equal(equipped.ok, true);
  assert.ok(game.derivedStats().luck > 5);
});

test("rpg: movement, collision, pickups and portals", () => {
  const game = new RpgGame({ seed: 7 });
  const start = { tx: game.player.tx, ty: game.player.ty };
  const moved = game.move("up");
  assert.equal(moved.moved, true);
  assert.equal(game.player.ty, start.ty - 1);
  game.player.tx = 1;
  game.player.ty = 1;
  const blocked = game.move("up");
  assert.equal(blocked.moved, false);
  assert.equal(game.player.ty, 1);
  for (const enemy of game.area.enemies) enemy.alive = false;
  const herbsBefore = game.itemCount("herb");
  game.player.tx = 5;
  game.player.ty = 13;
  game.move("right");
  assert.equal(game.itemCount("herb"), herbsBefore + 1);
  game.player.tx = 17;
  game.player.ty = 13;
  const portalMove = game.move("right");
  assert.equal(portalMove.moved, true);
  assert.equal(game.areaId, "forest");
  assert.ok(game.visitedAreas.has("forest"));
});

test("rpg: turn battle deals damage, rewards exp/gold/loot", () => {
  const game = new RpgGame({ seed: 7 });
  const goldBefore = game.gold;
  const slime = game.area.enemies.find((enemy) => enemy.kind === "slime");
  game.startBattle([slime]);
  assert.ok(game.battle);
  let result = null;
  for (let i = 0; i < 12 && game.battle; i++) result = game.battleAction({ type: "attack" });
  assert.equal(game.battle, null);
  assert.equal(result.finished.result, "victory");
  assert.ok(result.finished.rewards.exp > 0);
  assert.ok(game.gold > goldBefore);
  assert.equal(game.defeatedCounts.slime, 1);
  assert.equal(slime.alive, false);
});

test("rpg: skills, items, defend and flee rules", () => {
  const game = new RpgGame({ seed: 11 });
  const slime = game.area.enemies[0];
  game.startBattle([slime]);
  game.player.hp = 30;
  const healed = game.battleAction({ type: "skill", skill: "cloudHeal" });
  assert.equal(healed.ok, true);
  assert.ok(game.player.hp > 20);
  const defended = game.battleAction({ type: "defend" });
  assert.equal(defended.ok, true);
  const sataBefore = game.itemCount("sata");
  const used = game.battleAction({ type: "item", item: "sata" });
  assert.equal(used.ok, true);
  assert.equal(game.itemCount("sata"), sataBefore - 1);
  const locked = game.battleAction({ type: "skill", skill: "starRain" });
  assert.equal(locked.ok, false);
});

test("rpg: shop buy/sell, inn rest, exp levels", () => {
  const game = new RpgGame({ seed: 3 });
  const gold = game.gold;
  assert.equal(game.buy("milk", 1).ok, true);
  assert.ok(game.gold < gold);
  assert.equal(game.sell("milk", 1).ok, true);
  assert.equal(game.buy("pawBlade", 1).ok, false);
  game.player.hp = 10;
  const day = game.day;
  assert.equal(game.rest().ok, true);
  assert.equal(game.day, day + 1);
  assert.equal(game.player.hp, game.derivedStats().maxHp);
  const events = game.gainExp(expForLevel(1) + 5);
  assert.equal(game.player.level, 2);
  assert.ok(events.some((event) => event.type === "levelUp"));
  assert.ok(game.player.skills.includes("sataToss"));
});

test("rpg: letter quest delivery and save/load round-trip", () => {
  const game = new RpgGame({ seed: 5 });
  assert.equal(game.startQuest("letterDelivery").ok, true);
  assert.equal(game.itemCount("letter"), 1);
  game.player.tx = 13;
  game.player.ty = 5;
  const delivered = game.talk("baker");
  assert.equal(delivered.questCompleted, "letterDelivery");
  assert.equal(game.itemCount("letter"), 0);
  game.gold += 37;
  const restored = RpgGame.deserialize(JSON.parse(JSON.stringify(game.serialize())));
  assert.equal(restored.checksum(), game.checksum());
  assert.equal(restored.gold, game.gold);
  assert.equal(restored.quests.letterDelivery.state, "done");
  const fb = new Framebuffer(640, 480);
  game.render(fb);
  assert.ok(new Set(fb.pixels).size > 6);
  game.renderQuestLog(fb);
});

test("snake: lobby join, ready, bots, chat packets, countdown", () => {
  const lobby = new SnakeLobby({ hostName: "Osaka", maxPlayers: 4 });
  assert.equal(lobby.join("Mochi").ok, true);
  assert.equal(lobby.join("Mochi").ok, false);
  lobby.setReady("Mochi", true);
  assert.equal(lobby.fillBots(4), 2);
  assert.equal(lobby.players.length, 4);
  assert.equal(lobby.allReady, true);
  const packet = lobby.chatPacket("Mochi", "sata when?");
  const received = lobby.receiveChatPacket(packet);
  assert.equal(received.from, "Mochi");
  assert.match(received.text, /sata/);
  assert.equal(lobby.startCountdown(0.05).ok, true);
  assert.equal(lobby.update(0.1).started, true);
  assert.equal(lobby.state, "inMatch");
});

test("snake: rollback with latency equals lockstep and is deterministic", () => {
  const matrix = scriptedInputMatrix({ frames: 240, playerCount: 4, seed: 99, inputDelay: 2 });
  const config = { width: 32, height: 24, seed: 99, wrapWalls: true, respawnFrames: 40 };
  const first = simulateNetworkMatch({ config, inputMatrix: matrix, inputDelay: 2, latencyFrames: 6 });
  const second = simulateNetworkMatch({ config, inputMatrix: matrix, inputDelay: 2, latencyFrames: 6 });
  assert.equal(first.frames, 240);
  assert.equal(first.equalToLockstep, true);
  assert.equal(first.finalChecksum, first.lockstepChecksum);
  assert.equal(first.finalChecksum, second.finalChecksum);
  assert.ok(first.rollbackStats.rollbacks > 0, "prediction misses forced rollbacks");
  assert.equal(first.confirmedFrame, 240);
  assert.equal(first.replayOk, true);
  assert.equal(first.replayChecksum, first.finalChecksum);
  const reference = lockstepReference({ ...config, playerCount: 4, maxFrames: 240 }, matrix);
  assert.equal(reference.finalChecksum, first.finalChecksum);
  const session = lockstepSessionReference({ ...config, playerCount: 4, maxFrames: 240 }, matrix, { inputDelay: 2 });
  assert.equal(session.finalChecksum, first.finalChecksum);
  assert.equal(session.desyncs.length, 0);
});

test("snake: live match advances, scoreboard, replay and elo on finish", () => {
  const lobby = new SnakeLobby({ hostName: "Osaka", maxPlayers: 4, seed: 314 });
  lobby.configure({ maxFrames: 90, respawnFrames: 20, wrapWalls: true, latencyFrames: 4, inputDelay: 2 });
  lobby.fillBots(4);
  const match = lobby.createMatch();
  match.runFrames(200);
  assert.equal(match.finished, true);
  assert.ok(match.finishedResult);
  assert.equal(match.finishedResult.scoreboard.length, 4);
  assert.equal(match.finishedResult.replay.ok, true);
  assert.equal(match.finishedResult.replay.finalChecksum, match.session.currentChecksum());
  assert.equal(match.finishedResult.standings.length, 4);
  assert.ok(match.session.stats.rollbacks > 0);
  const fb = new Framebuffer(640, 480);
  match.render(fb);
  assert.ok(new Set(fb.pixels).size > 5);
  const packet = match.localInputPacketBytes();
  assert.ok(packet.length > 10);
});

test("particles: effects live, render and die", () => {
  const fx = new FxSystem({ seed: 1 });
  const spawned = fx.sataConfetti(120, 120, 60);
  assert.ok(spawned >= 60);
  fx.explosion(80, 80);
  fx.cloudPuff(160, 90, 20);
  fx.healRise(200, 160, 16);
  fx.levelUp(240, 180);
  assert.ok(fx.aliveCount > 80);
  const fb = new Framebuffer(320, 240);
  const drawn = fx.render(fb);
  assert.ok(drawn > 0);
  assert.ok(fx.renderSataParticles(fb) > 0);
  for (let i = 0; i < 240; i++) fx.update(0.05);
  assert.equal(fx.aliveCount, 0);
  assert.equal(fx.texts.length, 0);
  assert.equal(fx.waves.length, 0);
  assert.ok(fx.stats().spawnedTotal > 100);
});

test("core: fixed loop, input mapping, sfx rendering", () => {
  const loop = new FixedLoop({ tickHz: 60, maxSteps: 5 });
  let ticks = 0;
  const result = loop.advance(50, () => ticks++);
  assert.equal(result.steps, 3);
  assert.equal(ticks, 3);
  loop.pause();
  assert.equal(loop.advance(100, () => ticks++).steps, 0);
  loop.resume();
  const capped = loop.advance(1000, () => ticks++);
  assert.equal(capped.steps, 5);
  assert.ok(loop.droppedMs > 0);
  const input = new InputMap();
  input.press("KeyW");
  input.press("KeyD");
  assert.equal(input.isDown("up"), true);
  assert.equal(input.justPressed("right"), true);
  const vector = input.vector();
  assert.ok(Math.abs(Math.hypot(vector.x, vector.y) - 1) < 0.001);
  input.endFrame();
  assert.equal(input.justPressed("up"), false);
  input.remap("fire", "KeyF");
  input.press("KeyF");
  assert.equal(input.isDown("fire"), true);
  const sfx = new SfxBank();
  const rendered = sfx.renderCue("sata", 11025);
  assert.ok(rendered.samples.length > 1000);
  assert.ok(rendered.peak > 0.01);
  sfx.schedule("levelup");
  assert.ok(sfx.update(10).length >= 6);
});

test("core: high scores persist through the vfs and stamps rank", () => {
  const vfs = new MemoryVfs();
  const scores = new HighScores(vfs);
  assert.equal(scores.add("snake", { name: "OSAKA", score: 1200 }).rank, 1);
  assert.equal(scores.add("snake", { name: "MOCHI", score: 5400 }).rank, 1);
  assert.equal(scores.add("snake", { name: "PIKO", score: 300 }).rank, 3);
  assert.equal(scores.best("snake").name, "MOCHI");
  assert.equal(scores.qualifies("snake", 10), true);
  const reloaded = new HighScores(vfs);
  assert.deepEqual(reloaded.top("snake").map((entry) => entry.name), ["MOCHI", "OSAKA", "PIKO"]);
  assert.equal(stampForScore(60000).stamp, "LEGENDARY ANDAGI");
  assert.equal(stampForScore(10).stamp, "GAME OVER");
  const slots = new SaveSlots(vfs);
  slots.save("rpg", "1", { gold: 42, nested: { ok: true } }, { label: "village" });
  assert.equal(slots.load("rpg", "1").state.gold, 42);
  assert.equal(slots.list("rpg").length, 1);
  vfs.write("/games/saves/rpg/1.json", "{broken");
  assert.throws(() => slots.load("rpg", "1"));
});

test("suite: menu renders and each game starts", () => {
  const suite = new GamesSuite({ seed: 2026 });
  const fb = suite.render(new Framebuffer(640, 480));
  assert.ok(new Set(fb.pixels).size > 6);
  assert.equal(suite.catalog().length, 3);
  suite.select(0);
  const ray = suite.startSelected();
  assert.ok(ray instanceof RaycasterGame);
  suite.render(new Framebuffer(320, 240));
  suite.backToMenu();
  suite.select(1);
  const rpg = suite.startSelected();
  assert.ok(rpg instanceof RpgGame);
  const saved = suite.saveGame("rpg", "1");
  assert.ok(saved.bytes > 0);
  rpg.gold = 1;
  const loaded = suite.loadGame("rpg", "1");
  assert.notEqual(loaded.gold, 1);
  suite.select(2);
  const lobby = suite.startSelected({ players: 4 });
  assert.ok(lobby instanceof SnakeLobby);
  suite.render(new Framebuffer(640, 480));
  const started = suite.startSnakeMatch();
  assert.equal(started.ok, true);
  suite.update(0.5, {});
  assert.ok(suite.snake.frame > 0);
  suite.render(new Framebuffer(640, 480));
  const record = suite.recordScore("snake", "OSAKA", 7777, "test");
  assert.equal(record.rank, 1);
  suite.renderHighScores(new Framebuffer(640, 480), "snake");
});
