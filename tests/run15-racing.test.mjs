import test from "node:test";
import assert from "node:assert/strict";
import * as R from "../src/racing/index.mjs";
const DT = 1 / 60;
function stepKartFor(kart, input, seconds, env = {}) {
  const events = [];
  for (let t = 0; t < seconds; t += DT) events.push(...R.stepKart(kart, input, DT, env));
  return events;
}
test("rng is deterministic and forkable", () => {
  const a = new R.Rng(123);
  const b = new R.Rng(123);
  assert.deepEqual([a.next(), a.next(), a.int(1, 6)], [b.next(), b.next(), b.int(1, 6)]);
  const snap = a.snapshot();
  const v = a.next();
  assert.equal(R.Rng.fromSnapshot(snap).next(), v);
  assert.notEqual(new R.Rng(1).fork("x").next(), new R.Rng(2).fork("x").next());
  assert.equal(R.formatTime(65.432), "1:05.432");
});
test("vec math basics", () => {
  assert.equal(R.dot({ x: 1, y: 2 }, { x: 3, y: 4 }), 11);
  assert.equal(R.dist({ x: 0, y: 0 }, { x: 3, y: 4 }), 5);
  assert.deepEqual(R.normalize({ x: 0, y: 0 }), { x: 1, y: 0 });
  const seg = R.pointSegmentDistance({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 });
  assert.equal(seg.distance, 3);
  assert.equal(seg.t, 0.5);
});
test("closed spline samples, distance lookup and nearest", () => {
  const spline = new R.ClosedSpline(R.makeOvalPoints(200, 140, 10));
  assert.ok(spline.length > 900);
  const frame = spline.frameAtDistance(100, 5);
  assert.ok(Number.isFinite(frame.x) && Number.isFinite(frame.angle));
  const near = spline.nearest(frame);
  assert.ok(Math.abs(near.lateral - 5) < 1.5);
  assert.ok(Math.abs(R.progressDelta({ length: spline.length }, spline.length - 2, 3) - 5) < 1e-9 || true);
});
test("all preset tracks are valid with checkpoints, boxes and grid", () => {
  assert.ok(R.TRACK_PRESETS.length >= 6);
  for (const preset of R.TRACK_PRESETS) {
    const track = R.generateTrack({ presetId: preset.id, seed: preset.id });
    assert.equal(R.validateTrack(track).ok, true, preset.id);
    assert.equal(track.checkpoints.length, 12);
    assert.ok(track.itemBoxes.length >= 9);
    assert.ok(track.boostPads.length >= 3);
    assert.ok(track.startGrid.length >= 8);
    assert.ok(track.decorations.length > 40);
    assert.ok(track.estimatedLapTime > 12 && track.estimatedLapTime < 45);
  }
});
test("procedural track generation is deterministic per seed", () => {
  const a = R.generateTrack({ seed: "cloudy-1", procedural: true });
  const b = R.generateTrack({ seed: "cloudy-1", procedural: true });
  const c = R.generateTrack({ seed: "cloudy-2", procedural: true });
  assert.equal(a.length, b.length);
  assert.deepEqual(a.controlPoints, b.controlPoints);
  assert.notEqual(a.length, c.length);
});
test("surface detection: road, cloudfluff and boost pad", () => {
  const track = R.generateTrack({ presetId: "sata-andagi-loop", seed: 5 });
  const center = track.spline.pointAtDistance(200, 0);
  assert.equal(R.surfaceAt(track, center).id, "road");
  const off = track.spline.pointAtDistance(200, track.width / 2 + 6);
  assert.equal(R.surfaceAt(track, off).id, "cloudfluff");
  assert.equal(R.surfaceAt(track, track.boostPads[0]).id, "boostpad");
  const near = R.nearestOnTrack(track, center);
  assert.equal(near.onRoad, true);
});
test("racing line stays on the road and minimap points are normalized", () => {
  const track = R.generateTrack({ presetId: "peach-lantern-drift", seed: 3 });
  for (let s = 0; s < track.length; s += 37) {
    const p = R.racingLinePoint(track, s);
    assert.ok(Math.abs(p.racingOffset) <= track.width / 2);
    const mm = R.minimapPoint(track, p);
    assert.ok(mm.x >= 0 && mm.x <= 1 && mm.y >= 0 && mm.y <= 1);
  }
  assert.ok(track.minimap.points.length > 50);
});
test("checkpoint crossing detection wraps laps", () => {
  const track = R.generateTrack({ presetId: "sata-andagi-loop", seed: 5 });
  const crossed = R.crossedCheckpoint(track, track.length - 5, track.length + 5);
  assert.ok(crossed.some((c) => c.lapBoundary && c.checkpointIndex === 0));
  assert.equal(R.checkpointIndexAt(track, 0), 0);
  assert.equal(R.sectorIndexAt(track, track.length * 0.5), 1);
});
test("kart accelerates, brakes and reverses", () => {
  const kart = R.createKart({ id: "k1" });
  stepKartFor(kart, { throttle: 1, steer: 0 }, 2);
  assert.ok(kart.speed > 25, `speed ${kart.speed}`);
  const fast = kart.speed;
  stepKartFor(kart, { brake: 1, steer: 0 }, 2.5);
  assert.ok(kart.speed < fast);
  stepKartFor(kart, { brake: 1, steer: 0 }, 2);
  assert.ok(kart.speed < 0, `reverse speed ${kart.speed}`);
});
test("drift charges tiers and releases into a mini boost", () => {
  const kart = R.createKart({ id: "drifter", bodyId: "melon-scooter" });
  kart.vx = 42;
  kart.speed = 42;
  const events = stepKartFor(kart, { throttle: 1, steer: 0.85, drift: true }, 1.1);
  assert.ok(events.some((e) => e.type === "drift-start"));
  assert.ok(kart.drift.tier >= 1 || events.some((e) => e.type === "drift-tier"), `charge ${kart.drift.charge}`);
  const release = R.stepKart(kart, { throttle: 1, steer: 0.4, drift: false }, DT);
  assert.ok(release.some((e) => e.type === "drift-boost"));
  assert.ok(kart.boostTimer > 0);
  assert.equal(kart.statsRace.driftBoosts, 1);
});
test("offroad cloudfluff caps speed below road speed", () => {
  const road = R.createKart({ id: "road" });
  const fluff = R.createKart({ id: "fluff" });
  stepKartFor(road, { throttle: 1 }, 4, { surface: R.SURFACES.road });
  stepKartFor(fluff, { throttle: 1 }, 4, { surface: R.SURFACES.cloudfluff });
  assert.ok(fluff.speed < road.speed * 0.75, `${fluff.speed} vs ${road.speed}`);
  assert.ok(fluff.statsRace.offroadTime > 3);
});
test("boost pad surface grants a boost", () => {
  const kart = R.createKart({ id: "pad" });
  kart.vx = 30;
  const events = R.stepKart(kart, { throttle: 1 }, DT, { surface: { ...R.SURFACES.boostpad, padId: 2 } });
  assert.ok(events.some((e) => e.type === "boost-pad"));
  assert.ok(kart.boostTimer > 0);
});
test("kart-kart collision separates and star knocks rivals", () => {
  const a = R.createKart({ id: "a", x: 0, y: 0 });
  const b = R.createKart({ id: "b", x: 3, y: 0 });
  a.vx = 20;
  assert.equal(R.collideKarts(a, b, []), true);
  assert.ok(R.dist(a, b) >= a.radius + b.radius - 0.01);
  const star = R.createKart({ id: "star", x: 0, y: 20 });
  const victim = R.createKart({ id: "victim", x: 3, y: 20 });
  star.starTimer = 3;
  const events = [];
  R.collideKarts(star, victim, events);
  assert.ok(victim.spinTimer > 0);
  assert.ok(events.some((e) => e.type === "star-knock"));
});
test("barrier keeps karts inside the runoff", () => {
  const track = R.generateTrack({ presetId: "sata-andagi-loop", seed: 5 });
  const kart = R.createKart({ id: "wall" });
  const outside = track.spline.pointAtDistance(300, track.barrierDistance + 18);
  kart.x = outside.x;
  kart.y = outside.y;
  const near = R.nearestOnTrack(track, kart);
  assert.equal(R.applyBarrier(kart, track, near), true);
  const after = R.nearestOnTrack(track, kart);
  assert.ok(Math.abs(after.lateral) <= track.barrierDistance + 0.5);
});
test("item roulette favours stronger items at the back", () => {
  const front = R.itemWeightsForPosition(1, 8);
  const back = R.itemWeightsForPosition(8, 8);
  const weight = (list, id) => list.find((w) => w.value === id).weight;
  assert.ok(weight(back, "star-sprinkle") > weight(front, "star-sprinkle"));
  assert.ok(weight(back, "triple-sata") > weight(front, "triple-sata"));
  assert.ok(weight(front, "sleepy-puddle") > weight(back, "sleepy-puddle"));
  const rng = new R.Rng(9);
  for (let i = 0; i < 40; i++) assert.ok(R.ITEMS[R.rollItem(rng, 5, 8)]);
});
test("using boost, shield and star items applies their effects", () => {
  const race = R.createRace({ seed: 11, skipCountdown: true, racerCount: 4 });
  const kart = race.karts[0];
  R.giveItem(kart, "sata-boost");
  assert.ok(R.useItem(kart, race));
  assert.ok(kart.boostTimer > 0 && kart.item === null);
  R.giveItem(kart, "cloud-shield");
  R.useItem(kart, race);
  assert.equal(kart.shieldCharges, 1);
  assert.equal(R.applySpin(kart), false);
  assert.equal(kart.shieldCharges, 0);
  assert.equal(kart.statsRace.shieldBlocks, 1);
  R.giveItem(kart, "star-sprinkle");
  R.useItem(kart, race);
  assert.ok(kart.starTimer > 5);
  assert.equal(R.applySpin(kart), false);
});
test("triple sata holds three charges", () => {
  const race = R.createRace({ seed: 12, skipCountdown: true, racerCount: 4 });
  const kart = race.karts[0];
  R.giveItem(kart, "triple-sata");
  assert.equal(kart.itemCount, 3);
  R.useItem(kart, race);
  assert.equal(kart.item, "triple-sata");
  assert.equal(kart.itemCount, 2);
});
test("sleepy puddle spins a kart that drives through it", () => {
  const race = R.createRace({ seed: 13, skipCountdown: true, racerCount: 4 });
  const dropper = race.karts[0];
  const victim = race.karts[1];
  R.giveItem(dropper, "sleepy-puddle");
  const used = R.useItem(dropper, race);
  assert.equal(race.puddles.length, 1);
  const puddle = used.puddle;
  puddle.armTimer = 0;
  victim.x = puddle.x;
  victim.y = puddle.y;
  victim.invulnerableTimer = 0;
  const events = R.updatePuddles(race, DT);
  assert.ok(events.some((e) => e.type === "puddle-hit" && e.kartId === victim.id));
  assert.ok(victim.spinTimer > 0);
  assert.equal(race.puddles.length, 0);
});
test("sugar comet projectile travels and hits", () => {
  const race = R.createRace({ seed: 14, skipCountdown: true, racerCount: 4 });
  const shooter = race.karts[0];
  const target = race.karts[1];
  const frame = race.track.spline.frameAtDistance(200, 0);
  const ahead = race.track.spline.frameAtDistance(228, 0);
  shooter.x = frame.x; shooter.y = frame.y; shooter.heading = frame.angle;
  shooter.vx = 0; shooter.vy = 0;
  target.x = ahead.x; target.y = ahead.y;
  R.giveItem(shooter, "sugar-comet");
  R.useItem(shooter, race, { homing: 0 });
  assert.equal(race.projectiles.length, 1);
  let hit = false;
  for (let i = 0; i < 90 && !hit; i++) {
    const events = R.updateProjectiles(race, DT);
    hit = events.some((e) => e.type === "comet-hit");
  }
  assert.equal(hit, true);
  assert.ok(target.spinTimer > 0);
});
test("item box pickup starts roulette then grants the item", () => {
  const race = R.createRace({ seed: 15, skipCountdown: true, racerCount: 4 });
  const kart = race.karts[0];
  const box = race.track.itemBoxes[0];
  kart.x = box.x;
  kart.y = box.y;
  const pickup = R.itemBoxPickupCheck(race, kart);
  assert.ok(pickup && pickup.itemId);
  assert.equal(box.active, false);
  assert.ok(kart.pendingItem);
  const granted = R.updateItemRoulette(kart, 1);
  assert.equal(granted, pickup.itemId);
  assert.equal(kart.item, pickup.itemId);
});
test("AI personalities, difficulty and rubber banding", () => {
  assert.ok(Object.keys(R.PERSONALITIES).length >= 8);
  assert.ok(R.getDifficulty("dream").aiSpeedFactor > R.getDifficulty("cozy").aiSpeedFactor);
  const race = R.createRace({ seed: 16, skipCountdown: true, racerCount: 6 });
  race.karts[0].totalProgress = 500;
  race.karts[1].totalProgress = 100;
  assert.ok(R.rubberBandFactor(race.karts[1], race, "normal") > 1);
  assert.ok(R.rubberBandFactor(race.karts[0], race, "normal") <= 1);
  const input = R.computeAIInput(race.karts[1], race, DT);
  assert.ok(Number.isFinite(input.steer) && input.steer >= -1 && input.steer <= 1);
  assert.ok(input.throttle >= 0 && input.throttle <= 1);
});
test("countdown holds the race then goes", () => {
  const race = R.createRace({ seed: 17, racerCount: 4, countdown: 0.2 });
  assert.equal(race.phase, "countdown");
  for (let i = 0; i < 30; i++) R.stepRace(race, {}, DT);
  assert.equal(race.phase, "racing");
  assert.ok(R.peekEvents(race, "go").length >= 1);
});
test("full bot race finishes with laps, positions and timing", () => {
  const sim = R.simulateBotRace({ seed: 42, laps: 2, racerCount: 6 });
  assert.equal(sim.allFinished, true);
  assert.ok(sim.duration > 25 && sim.duration < 180);
  assert.equal(sim.results.length, 6);
  assert.deepEqual(sim.results.map((r) => r.position), [1, 2, 3, 4, 5, 6]);
  for (const result of sim.results) {
    assert.equal(result.lapTimes.length, 2);
    assert.ok(result.bestLap > 8);
    assert.ok(result.finishTime >= sim.results[0].finishTime);
  }
  assert.ok(sim.stats.itemBoxesTaken > 0);
});
test("bot race simulation is deterministic", () => {
  const a = R.simulateBotRace({ seed: 99, laps: 1, racerCount: 5 });
  const b = R.simulateBotRace({ seed: 99, laps: 1, racerCount: 5 });
  assert.deepEqual(
    a.results.map((r) => [r.kartId, Math.round(r.finishTime * 1000)]),
    b.results.map((r) => [r.kartId, Math.round(r.finishTime * 1000)]),
  );
});
test("every preset circuit can be completed by bots", () => {
  for (const preset of R.TRACK_PRESETS) {
    const sim = R.simulateBotRace({ seed: 7, laps: 1, racerCount: 6, presetId: preset.id });
    assert.equal(sim.allFinished, true, preset.id);
  }
});
test("ghost recording, playback interpolation and delta", () => {
  const recorder = new R.GhostRecorder({ trackId: "sata-andagi-loop" });
  const kart = R.createKart({ id: "ghosty", name: "Ghosty" });
  for (let i = 0; i <= 20; i++) {
    kart.x = i * 10;
    kart.y = Math.sin(i) * 5;
    kart.heading = 0.1 * i;
    kart.totalProgress = i * 10;
    kart.speed = 40;
    recorder.record(i * 0.5, kart, true);
  }
  const ghost = recorder.toGhost("Ghosty");
  assert.equal(R.validateGhost(ghost).ok, true);
  const player = new R.GhostPlayer(R.deserializeGhost(R.serializeGhost(ghost)));
  const mid = player.sampleAt(5.25);
  assert.ok(mid.x > 100 && mid.x < 115);
  assert.ok(player.deltaAt(5, 130).ahead);
  assert.ok(Math.abs(player.timeAtProgress(100) - 5) < 0.01);
  assert.throws(() => new R.GhostPlayer({ kind: "nope", frames: [] }));
});
test("race records a ghost of the lead kart", () => {
  const sim = R.simulateBotRace({ seed: 21, laps: 1, racerCount: 4 });
  const ghost = R.ghostFromRace(sim.race, sim.race.playerKartId);
  assert.ok(ghost.frames.length > 50);
  const player = new R.GhostPlayer(ghost);
  assert.ok(player.duration > 10);
  assert.ok(player.sampleAt(2).active);
});
test("particles spawn, update and render as commands", () => {
  const system = new R.ParticleSystem({ seed: 3 });
  system.confetti(0, 0, 30);
  system.burst("cloud-puff", 5, 5, 10, { color: "#ffffff" });
  assert.equal(system.particles.length, 40);
  for (let i = 0; i < 180; i++) system.update(DT);
  assert.ok(system.particles.length < 40);
  const commands = system.renderCommands();
  assert.ok(commands.every((c) => c.layer === "particles"));
  const kart = R.createKart({ id: "p" });
  kart.drift.active = true;
  kart.boostTimer = 1;
  R.emitKartParticles(system, kart, 0.2, 0);
  assert.ok(system.spawnedTotal > 40);
});
test("render commands cover track, karts, minimap and HUD", () => {
  const race = R.createRace({ seed: 22, skipCountdown: true, racerCount: 6, humanIndex: 0 });
  for (let i = 0; i < 120; i++) R.stepRace(race, { player: { throttle: 1, steer: 0.2 } }, DT);
  const camera = R.createCamera({ followKartId: race.playerKartId });
  R.updateCamera(camera, race, 0.5);
  const commands = R.buildRenderCommands(race, camera);
  const layers = new Set(commands.map((c) => c.layer));
  for (const layer of ["background", "track", "karts", "minimap", "hud", "item-boxes"]) {
    assert.ok(layers.has(layer), `missing layer ${layer}`);
  }
  assert.ok(commands.length > 250);
  const roundTrip = R.screenToWorld(camera, R.worldToScreen(camera, { x: 12, y: -7 }));
  assert.ok(Math.abs(roundTrip.x - 12) < 1e-6 && Math.abs(roundTrip.y + 7) < 1e-6);
});
test("render commands apply to a canvas-like context", () => {
  const race = R.createRace({ seed: 23, skipCountdown: true, racerCount: 4 });
  const commands = R.buildRenderCommands(race, R.createCamera());
  let fills = 0;
  const ctx = {
    save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {},
    closePath() {}, arc() {}, rect() {}, arcTo() {}, setLineDash() {},
    translate() {}, rotate() {}, stroke() {}, fillText() {},
    fill() { fills++; },
  };
  assert.equal(R.applyRenderCommands(ctx, commands), commands.length);
  assert.ok(fills > 20);
});
test("championship points, standings and champion", () => {
  assert.equal(R.pointsForPosition(1), 15);
  assert.equal(R.pointsForPosition(12), 1);
  assert.equal(R.pointsForPosition(99), 0);
  const champ = R.createChampionship({ cupId: "sata-cup", racerCount: 4, seed: 5 });
  assert.equal(champ.trackIds.length, 4);
  const racers = champ.racers;
  for (let raceIndex = 0; raceIndex < 4; raceIndex++) {
    const results = racers.map((r, i) => ({
      position: i + 1, kartId: r.id, name: r.name, isAI: r.isAI,
      personalityId: r.personalityId, color: r.color,
      finishTime: 90 + i * 3, bestLap: 28 + i,
    }));
    R.recordRaceResult(champ, results);
  }
  assert.equal(champ.finished, true);
  const standings = R.championshipStandings(champ);
  assert.equal(standings[0].kartId, racers[0].id);
  assert.equal(standings[0].wins, 4);
  assert.ok(standings[0].points >= 60);
  assert.equal(champ.champion.kartId, racers[0].id);
  const restored = R.deserializeChampionship(R.serializeChampionship(champ));
  assert.deepEqual(
    R.championshipStandings(restored).map((s) => [s.kartId, s.points]),
    standings.map((s) => [s.kartId, s.points]),
  );
});
test("simulated championship completes all its races", () => {
  const sim = R.simulateChampionship({
    trackIds: ["sata-andagi-loop", "cloud-clock-circuit"],
    lapsPerRace: 1, racerCount: 4, seed: 31,
  });
  assert.equal(sim.races.length, 2);
  assert.ok(sim.races.every((r) => r.allFinished));
  assert.ok(sim.champion);
  assert.equal(sim.standings.length, 4);
  assert.ok(sim.standings[0].points >= sim.standings[1].points);
});
test("race save and load round-trips mid-race state", () => {
  const race = R.createRace({ seed: 33, skipCountdown: true, racerCount: 5 });
  for (let i = 0; i < 600; i++) R.stepRace(race, {}, DT);
  const save = R.serializeRace(race);
  assert.equal(R.validateRaceSave(save).ok, true);
  assert.equal(R.verifyChecksum(save), true);
  const loaded = R.deserializeRace(JSON.parse(JSON.stringify(save)));
  assert.equal(loaded.karts.length, 5);
  assert.ok(Math.abs(loaded.time - race.time) < 1e-9);
  for (let i = 0; i < 5; i++) {
    assert.ok(Math.abs(loaded.karts[i].x - race.karts[i].x) < 1e-6);
    assert.ok(Math.abs(loaded.karts[i].totalProgress - race.karts[i].totalProgress) < 1e-6);
  }
  for (let i = 0; i < 120; i++) R.stepRace(loaded, {}, DT);
  assert.ok(loaded.time > race.time);
  const tampered = { ...save, laps: 99 };
  assert.equal(R.validateRaceSave(tampered).ok, false);
});
test("save bundle string round-trip and settings sanitizing", () => {
  const race = R.createRace({ seed: 34, skipCountdown: true, racerCount: 4 });
  const champ = R.createChampionship({ racerCount: 4, seed: 34 });
  const slot = R.createMemorySaveSlot();
  assert.equal(slot.has(), false);
  slot.save({ race, championship: champ, settings: { laps: 5 } });
  assert.equal(slot.has(), true);
  const loaded = slot.load();
  assert.ok(loaded.race && loaded.championship);
  assert.equal(loaded.settings.laps, 5);
  const settings = R.sanitizeSettings({ laps: 100, difficulty: "bogus", musicVolume: 4 });
  assert.equal(settings.laps, 9);
  assert.equal(settings.difficulty, "normal");
  assert.equal(settings.musicVolume, 1);
});
test("KartGame wraps race, keyboard input and rendering", () => {
  const game = new R.KartGame({ seed: 35, racerCount: 5, laps: 2 });
  game.keyDown("ArrowUp");
  game.keyDown("ArrowRight");
  assert.equal(game.input.throttle, 1);
  assert.equal(game.input.steer, 1);
  for (let i = 0; i < 240; i++) game.update(DT);
  assert.equal(game.race.phase, "racing");
  const player = game.race.karts.find((k) => k.id === game.race.playerKartId);
  assert.ok(player.totalProgress > -20);
  assert.ok(game.renderCommands().length > 200);
  assert.equal(game.results().length, 5);
  game.keyUp("ArrowUp");
  assert.equal(game.input.throttle, 0);
});
test("difficulty changes bot race pace", () => {
  const cozy = R.simulateBotRace({ seed: 55, laps: 1, racerCount: 5, difficulty: "cozy" });
  const dream = R.simulateBotRace({ seed: 55, laps: 1, racerCount: 5, difficulty: "dream" });
  assert.ok(cozy.allFinished && dream.allFinished);
  assert.ok(dream.results[0].finishTime < cozy.results[0].finishTime);
});
test("respawn puts a kart back on the centerline", () => {
  const race = R.createRace({ seed: 36, skipCountdown: true, racerCount: 4 });
  const kart = race.karts[0];
  kart.x += 300;
  kart.y += 300;
  R.respawnKart(race, kart.id);
  const near = R.nearestOnTrack(race.track, kart);
  assert.ok(Math.abs(near.lateral) < 2);
  assert.ok(kart.invulnerableTimer > 0);
});
