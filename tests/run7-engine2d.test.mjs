import test from "node:test";
import assert from "node:assert/strict";
import {
  Vec2, Rect, Mat3, SeededRng, Easing, Color, clamp, lerp,
  World, defineComponent, EventBus, CommandBuffer,
  Transform, TransformHierarchy,
  Sprite, TextureAtlas, AnimationClip, Animator, animatorAddClip, animatorPlay,
  animatorUpdate, animatorQueue, NineSlice, RenderList, Tween, TweenManager,
  Tileset, Tilemap, encodeGid, decodeGid, autotileMask,
  Body, PhysicsWorld, SpatialHash, CollisionLayers, layerMask, layersCollide,
  sweepAABB, rayVsRect, circleVsRect, bodyRect, applyImpulse,
  ParticleSystem, ParticleEmitterConfig, ParticleEmitter, makeExplosion,
  Camera, CameraTransition, SplitScreen, minimapTransform,
  InputManager, defaultPlatformerBindings, VirtualJoystick,
  StateMachine, SceneManager, btSequence, btSelector, btCondition, btAction, BTStatus,
  AssetManifest, AssetLoader, AssetCache, makeMemoryFetcher, inferAssetType,
  FixedTimestepLoop, DeterministicSim, SaveGame, Timer, TimerManager, SnapshotBuffer,
  Engine2D, createEngine,
} from "../src/engine2d/index.mjs";

test("math vec rect mat rng easing color", () => {
  assert.equal(clamp(5, 0, 3), 3);
  assert.equal(lerp(0, 10, 0.25), 2.5);
  const a = new Vec2(3, 4);
  assert.equal(a.length(), 5);
  assert.equal(a.dot(new Vec2(1, 0)), 3);
  assert.ok(a.normalized().length() - 1 < 1e-9);
  assert.equal(a.rotate(Math.PI / 2).x.toFixed(6), "-4.000000");
  const r = new Rect(0, 0, 10, 10);
  assert.ok(r.containsPoint(new Vec2(5, 5)));
  assert.ok(r.intersects(new Rect(9, 9, 4, 4)));
  assert.equal(r.intersection(new Rect(5, 5, 10, 10)).area, 25);
  const m = Mat3.compose(new Vec2(10, 0), 0, new Vec2(2, 2));
  assert.deepEqual(m.transformPoint(new Vec2(1, 1)).toArray(), [12, 2]);
  assert.deepEqual(m.invert().transformPoint(new Vec2(12, 2)).toArray(), [1, 1]);
  const rng1 = new SeededRng(42);
  const rng2 = new SeededRng(42);
  assert.deepEqual([rng1.next(), rng1.int(1, 6)], [rng2.next(), rng2.int(1, 6)]);
  assert.equal(Easing.quadOut(0), 0);
  assert.equal(Easing.quadOut(1), 1);
  assert.equal(Color.fromHex("#ff8000").g, 128);
  assert.equal(new Color(255, 0, 0).lerp(new Color(0, 0, 255), 0.5).r, 128);
});

test("ecs archetypes queries add remove tags systems commands", () => {
  const world = new World();
  const Pos = world.define("Pos", () => ({ x: 0, y: 0 }));
  const Vel = world.define("Vel", () => ({ x: 0, y: 0 }));
  const Hp = world.define("Hp", () => ({ value: 10 }));
  const e1 = world.spawn([[Pos, { x: 1 }], [Vel, { x: 2 }]]);
  const e2 = world.spawn([[Pos, { x: 5 }]]);
  const e3 = world.spawn([[Pos], [Vel], [Hp]]);
  assert.equal(world.query([Pos, Vel]).count(), 2);
  assert.equal(world.query({ all: [Pos], none: [Vel] }).count(), 1);
  assert.equal(world.query({ any: [Vel, Hp] }).count(), 2);
  let sum = 0;
  world.query([Pos, Vel]).forEach((e, p, v) => { sum += p.x + v.x; });
  assert.equal(sum, 1 + 2 + 0 + 0);
  world.add(e2, Vel, { x: 7 });
  assert.equal(world.query([Pos, Vel]).count(), 3);
  assert.equal(world.get(e2, Vel).x, 7);
  world.remove(e2, Vel);
  assert.equal(world.has(e2, Vel), false);
  world.addTag(e1, "player");
  assert.deepEqual(world.entitiesWithTag("player"), [e1]);
  const handle = world.handle(e1);
  assert.ok(world.isHandleAlive(handle));
  world.addSystem("move", (w, dt) => {
    w.query([Pos, Vel]).forEach((e, p, v) => { p.x += v.x * dt; });
  });
  world.step(0.5);
  assert.equal(world.get(e1, Pos).x, 2);
  const cmd = new CommandBuffer(world);
  cmd.spawn([[Pos, { x: 99 }]]).despawn(e3);
  const spawned = cmd.apply();
  assert.equal(world.get(spawned[0], Pos).x, 99);
  assert.equal(world.isAlive(e3), false);
  const clone = world.cloneEntity(e1);
  assert.equal(world.get(clone, Pos).x, 2);
  assert.ok(world.hasTag(clone, "player"));
  const saved = world.serialize();
  const world2 = new World();
  world2.register(Pos); world2.register(Vel); world2.register(Hp);
  const map = world2.deserialize(JSON.parse(JSON.stringify(saved)));
  assert.equal(world2.query([Pos]).count(), world.query([Pos]).count());
  assert.ok(map.size > 0);
  const bus = new EventBus();
  let seen = 0;
  bus.once("x", () => { seen += 1; });
  bus.emit("x"); bus.emit("x");
  assert.equal(seen, 1);
  bus.enqueue("y", 1);
  let y = 0;
  bus.on("y", (v) => { y = v; });
  bus.flush();
  assert.equal(y, 1);
});

test("transform hierarchy world matrix keepWorld cycle", () => {
  const world = new World();
  world.register(Transform);
  const h = new TransformHierarchy(world);
  const parent = world.spawn([[Transform, { x: 100, y: 50, rotation: Math.PI / 2 }]]);
  const child = world.spawn([[Transform, { x: 10, y: 0 }]]);
  h.setParent(child, parent);
  h.updateAll();
  const pos = h.worldPosition(child);
  assert.ok(Math.abs(pos.x - 100) < 1e-9);
  assert.ok(Math.abs(pos.y - 60) < 1e-9);
  assert.deepEqual(h.ancestors(child), [parent]);
  assert.deepEqual(h.descendants(parent), [child]);
  assert.throws(() => h.setParent(parent, child), /cycle/);
  const before = h.worldPosition(child);
  h.detach(child, true);
  const after = h.worldPosition(child);
  assert.ok(before.distance(after) < 1e-6);
  const local = h.worldToLocal(child, after);
  assert.ok(local.distance(new Vec2(0, 0)) < 1e-6);
});

test("sprite atlas animation animator nineslice renderlist tween", () => {
  const atlas = new TextureAtlas("hero", 128, 64);
  atlas.addGrid("run", 16, 16, 4, 1);
  assert.equal(atlas.frameNames().length, 4);
  assert.equal(atlas.getFrame("run2").rect.x, 32);
  assert.equal(atlas.uvRect("run1").x, 16 / 128);
  assert.deepEqual(atlas.validate(), []);
  const restored = TextureAtlas.deserialize(atlas.serialize());
  assert.equal(restored.getFrame("run3").rect.x, 48);
  const clip = new AnimationClip("run", ["run0", "run1", "run2", "run3"], { fps: 4, loop: true, events: [{ name: "step", time: 0.25 }] });
  assert.equal(clip.frameAt(0).frame, "run0");
  assert.equal(clip.frameAt(0.3).frame, "run1");
  assert.equal(clip.frameAt(1.1).frame, "run0");
  assert.equal(clip.eventsBetween(0, 0.3).length, 1);
  const world = new World();
  world.register(Sprite); world.register(Animator);
  const e = world.spawn([Sprite, Animator]);
  const animator = world.get(e, Animator);
  animatorAddClip(animator, clip);
  animatorAddClip(animator, new AnimationClip("idle", ["run0"], { loop: false }));
  animatorPlay(animator, "run", { restart: true });
  const events = animatorUpdate(animator, world.get(e, Sprite), 0.3);
  assert.equal(world.get(e, Sprite).frame, "run1");
  assert.equal(events[0].name, "step");
  animatorPlay(animator, "run", { restart: true });
  animatorQueue(animator, "idle");
  animator.clips.run.loop = false;
  animatorUpdate(animator, world.get(e, Sprite), 2);
  assert.equal(animator.current, "idle");
  animatorPlay(animator, "idle", { restart: true });
  animatorUpdate(animator, world.get(e, Sprite), 1);
  assert.equal(animator.finished, true);
  const nine = new NineSlice(atlas.getFrame("run0"), 4, 4, 4, 4);
  assert.equal(nine.slices(32, 32).length, 9);
  const list = new RenderList();
  list.push({ texture: "a", x: 0, y: 10, width: 8, height: 8, layer: 1 });
  list.push({ texture: "a", x: 0, y: 0, width: 8, height: 8, layer: 0 });
  list.sort();
  assert.equal(list.items[0].layer, 0);
  assert.equal(list.batches().length, 2);
  const tm = new TweenManager();
  let value = 0;
  tm.create({ from: 0, to: 10, duration: 1, easing: Easing.linear, onUpdate: (v) => { value = v; } });
  tm.update(0.5);
  assert.equal(value, 5);
  tm.update(0.6);
  assert.equal(tm.size, 0);
  const tw = new Tween({ from: new Vec2(0, 0), to: new Vec2(10, 20), duration: 2 });
  tw.update(1);
  assert.deepEqual(tw.value().toArray(), [5, 10]);
});

test("tilemap layers gid solid path raycast render", () => {
  const tileset = new Tileset("ground", 16, 16, 4, 8, { firstGid: 1 });
  tileset.setTileProperty(0, "solid", true);
  tileset.setTileProperty(1, "solid", true);
  const map = new Tilemap(5, 4, 16, 16);
  map.addTileset(tileset);
  const layer = map.addLayer("main");
  for (let x = 0; x < 5; x++) map.setTile("main", x, 3, 1);
  map.setTile("main", 2, 2, 2, { flipH: true });
  assert.equal(decodeGid(layer.get(2, 2)).flipH, true);
  assert.equal(decodeGid(encodeGid(3, false, true)).gid, 3);
  assert.ok(map.isSolidAt(0, 3));
  assert.ok(!map.isSolidAt(0, 0));
  assert.equal(map.solidRectsInRegion(new Rect(0, 48, 80, 16)).length, 5);
  assert.equal(map.renderCommands(new Rect(0, 0, 80, 64)).length, 6);
  const hit = map.raycastTiles(new Vec2(8, 0), new Vec2(0, 1), 100);
  assert.equal(hit.tileY, 3);
  assert.equal(hit.distance, 48);
  const path = map.findPath({ x: 0, y: 0 }, { x: 4, y: 0 });
  assert.equal(path.length, 5);
  assert.equal(map.findPath({ x: 0, y: 0 }, { x: 0, y: 3 }), null);
  map.addObject({ name: "spawn", type: "player", x: 8, y: 8 });
  assert.equal(map.objectByName("spawn").type, "player");
  assert.equal(autotileMask(map, "main", 1, 3, 1) & 2, 2);
  const restored = Tilemap.deserialize(JSON.parse(JSON.stringify(map.serialize())));
  assert.ok(restored.isSolidAt(4, 3));
  assert.equal(restored.objectByName("spawn").x, 8);
  const ascii = Tilemap.fromAscii(["#.", ".#"], { "#": 1 });
  assert.equal(ascii.getLayer("main").countNonEmpty(), 2);
  const flood = map.addLayer("fill");
  assert.equal(flood.floodFill(0, 0, 1), 20);
});

test("physics gravity landing layers triggers raycast spatial hash", () => {
  const world = new World();
  world.register(Body);
  const physics = new PhysicsWorld({ gravity: new Vec2(0, 1000) });
  physics.addStatic(new Rect(0, 100, 200, 20));
  const e = world.spawn([[Body, { x: 10, y: 0, w: 16, h: 16, layer: CollisionLayers.PLAYER, mask: layerMask(CollisionLayers.WORLD) }]]);
  for (let i = 0; i < 120; i++) physics.step(world, Body, 1 / 60);
  const body = world.get(e, Body);
  assert.equal(body.y, 84);
  assert.equal(body.grounded, true);
  assert.ok(layersCollide(CollisionLayers.PLAYER, layerMask(CollisionLayers.WORLD), CollisionLayers.WORLD, 0xffffffff));
  assert.ok(!layersCollide(CollisionLayers.PLAYER, layerMask(CollisionLayers.ENEMY), CollisionLayers.WORLD, 0xffffffff));
  const hash = new SpatialHash(32);
  hash.insert(1, new Rect(0, 0, 10, 10));
  hash.insert(2, new Rect(100, 100, 10, 10));
  assert.deepEqual(hash.query(new Rect(0, 0, 20, 20)), [1]);
  assert.deepEqual(hash.queryPoint(new Vec2(5, 5)), [1]);
  const sweep = sweepAABB(new Rect(0, 0, 10, 10), new Vec2(100, 0), new Rect(50, 0, 10, 10), 1);
  assert.ok(Math.abs(sweep.time - 0.4) < 1e-9);
  assert.equal(sweep.normal.x, -1);
  const ray = rayVsRect(new Vec2(0, 5), new Vec2(100, 0), new Rect(50, 0, 10, 10));
  assert.equal(ray.time, 0.5);
  assert.ok(circleVsRect(new Vec2(0, 5), 6, new Rect(5, 0, 10, 10)));
  const hit = physics.raycast(world, Body, new Vec2(18, 0), new Vec2(0, 1), 200);
  assert.equal(hit.entity, e);
  applyImpulse(body, 0, -500);
  assert.equal(body.vy, -500);
  const triggerWorld = new World();
  triggerWorld.register(Body);
  const p2 = new PhysicsWorld({ gravity: new Vec2(0, 0) });
  const a = triggerWorld.spawn([[Body, { x: 0, y: 0, w: 10, h: 10 }]]);
  triggerWorld.spawn([[Body, { x: 5, y: 0, w: 10, h: 10, isStatic: true, isTrigger: true }]]);
  const contacts = p2.step(triggerWorld, Body, 1 / 60);
  assert.ok(contacts.some((c) => c.isTrigger && c.a === a));
  assert.equal(bodyRect(world.get(e, Body)).w, 16);
});

test("particles deterministic burst update serialize", () => {
  const make = () => {
    const s = new ParticleSystem(new ParticleEmitterConfig({
      maxParticles: 100, rate: 0, lifetime: [1, 1], speed: [10, 10],
      angle: [0, 0], size: [2, 2], endSize: [0, 0],
    }), new SeededRng(9));
    s.burst(10);
    return s;
  };
  const s1 = make();
  const s2 = make();
  s1.update(0.5); s2.update(0.5);
  assert.equal(s1.aliveCount(), 10);
  assert.deepEqual(s1.renderItems().map((p) => p.x), s2.renderItems().map((p) => p.x));
  assert.ok(Math.abs(s1.renderItems()[0].x - 5) < 1e-9);
  s1.update(0.6);
  assert.equal(s1.aliveCount(), 0);
  const boom = makeExplosion(new SeededRng(3), { count: 20 });
  boom.burst();
  assert.equal(boom.aliveCount(), 20);
  const restored = ParticleSystem.deserialize(JSON.parse(JSON.stringify(boom.serialize())));
  assert.equal(restored.aliveCount(), 20);
  const world = new World();
  world.register(ParticleEmitter);
  const e = world.spawn([ParticleEmitter]);
  assert.ok(world.get(e, ParticleEmitter).system instanceof ParticleSystem);
});

test("camera transforms follow shake bounds split minimap", () => {
  const cam = new Camera({ x: 100, y: 100, zoom: 2, viewportWidth: 800, viewportHeight: 600 });
  assert.deepEqual(cam.worldToScreen(new Vec2(100, 100)).toArray(), [400, 300]);
  assert.deepEqual(cam.screenToWorld(new Vec2(400, 300)).toArray(), [100, 100]);
  const p = new Vec2(123, 45);
  assert.ok(cam.screenToWorld(cam.worldToScreen(p)).distance(p) < 1e-9);
  cam.bounds = new Rect(0, 0, 1000, 1000);
  cam.centerOn(new Vec2(-500, -500));
  assert.equal(cam.x, 200);
  assert.equal(cam.y, 150);
  cam.smoothing = 10;
  cam.follow(new Vec2(500, 500), null, 1);
  assert.ok(cam.x > 400);
  cam.shake(10, 0.5);
  cam.update(0.1);
  assert.ok(cam.shakeOffset.length() > 0 || cam.shakeTime > 0);
  cam.update(1);
  assert.deepEqual(cam.shakeOffset.toArray(), [0, 0]);
  const transition = CameraTransition.to(cam, { x: 0, y: 0, zoom: 1 }, 1);
  transition.update(1);
  assert.equal(transition.done, true);
  const split = new SplitScreen([new Camera(), new Camera()], "vertical");
  const viewports = split.viewports(800, 600);
  assert.equal(viewports[1].x, 400);
  const mini = minimapTransform(new Rect(0, 0, 1000, 1000), new Rect(0, 0, 100, 100));
  assert.deepEqual(mini.worldToMinimap(new Vec2(500, 500)).toArray(), [50, 50]);
  const restored = Camera.deserialize(cam.serialize());
  assert.equal(restored.zoom, cam.zoom);
});

test("input actions axis buffer rebind joystick gestures", () => {
  const input = defaultPlatformerBindings(new InputManager());
  input.keyDown("ArrowRight");
  input.keyDown("Space");
  input.update(1 / 60);
  assert.equal(input.axis("horizontal"), 1);
  assert.ok(input.isPressed("jump"));
  assert.ok(input.justPressed("jump"));
  assert.ok(input.consumeBuffered("jump"));
  assert.ok(!input.consumeBuffered("jump"));
  input.keyUp("Space");
  input.update(1 / 60);
  assert.ok(input.justReleased("jump"));
  assert.deepEqual(input.vector("left", "right", "up", "down").toArray(), [1, 0]);
  input.startRebind("jump");
  input.keyDown("KeyJ");
  assert.deepEqual(input.bindingsFor("jump"), ["key:KeyJ"]);
  const saved = input.serializeBindings();
  const input2 = new InputManager();
  input2.loadBindings(saved);
  assert.deepEqual(input2.bindingsFor("jump"), ["key:KeyJ"]);
  input.mouseMove(10, 20);
  input.mouseDown(0);
  assert.ok(input.isMouseDown(0));
  input.touchStart(1, 0, 0);
  input.touchMove(1, 100, 0);
  assert.equal(input.touchEnd(1).gesture, "swipeRight");
  input.setGamepad([0.05, -1], [1]);
  assert.equal(input.gamepadAxis(0), 0);
  assert.ok(input.gamepadAxis(1) < -0.9);
  const joy = new VirtualJoystick(new Vec2(0, 0), 50);
  joy.start(1, new Vec2(50, 0));
  assert.deepEqual(joy.value().toArray(), [1, 0]);
  joy.end();
  assert.deepEqual(joy.value().toArray(), [0, 0]);
});

test("scene state machine behavior tree", async () => {
  const sm = new StateMachine({ context: { hp: 10 } });
  const log = [];
  sm.addState("idle", { enter: () => log.push("idle"), update: () => "tick" });
  sm.addState("dead", { enter: () => log.push("dead") });
  sm.addTransition("idle", "dead", (ctx) => ctx.hp <= 0);
  sm.start("idle");
  assert.equal(sm.update(0.1), "tick");
  sm.context.hp = 0;
  sm.update(0.1);
  assert.equal(sm.current, "dead");
  assert.deepEqual(log, ["idle", "dead"]);
  const manager = new SceneManager({});
  manager.create("menu", {});
  manager.create("game", {});
  manager.create("pause", {});
  await manager.switchTo("menu");
  await manager.switchTo("game");
  await manager.push("pause");
  assert.deepEqual(manager.stackNames(), ["game", "pause"]);
  assert.equal(manager.scenes.get("game").paused, true);
  await manager.pop();
  assert.equal(manager.currentName, "game");
  assert.equal(manager.scenes.get("game").paused, false);
  const tree = btSelector("root", [
    btSequence("attack", [btCondition("near", (c) => c.near), btAction("hit", () => BTStatus.SUCCESS)]),
    btAction("idle", () => BTStatus.SUCCESS),
  ]);
  assert.equal(tree.tick({ near: false }, 0.1), BTStatus.SUCCESS);
  assert.equal(tree.tick({ near: true }, 0.1), BTStatus.SUCCESS);
});

test("assets manifest loader cache dependencies progress", async () => {
  assert.equal(inferAssetType("hero.png"), "image");
  assert.equal(inferAssetType("data.json?v=1"), "json");
  const manifest = new AssetManifest([
    { key: "config", url: "config.json" },
    { key: "level", url: "level.json", dependencies: ["config"], group: "game" },
    { key: "hero", url: "hero.png", group: "game", size: 100 },
  ]);
  assert.deepEqual(manifest.validate(), []);
  assert.deepEqual(manifest.resolveOrder(["level"]).map((e) => e.key), ["config", "level"]);
  assert.equal(manifest.totalSize().total, 100);
  const loader = new AssetLoader({ manifest, concurrency: 2 });
  const fetcher = makeMemoryFetcher({
    "config.json": "{\"a\":1}",
    "level.json": "{\"tiles\":[]}",
    "hero.png": "PNGDATA",
  });
  const progress = [];
  const results = await loader.loadGroup("game", fetcher, (p) => progress.push(p.ratio));
  assert.equal(results.get("hero"), "PNGDATA");
  assert.deepEqual(loader.get("config"), { a: 1 });
  assert.equal(progress[progress.length - 1], 1);
  assert.equal(loader.progress(), 1);
  const cache = new AssetCache({ maxEntries: 2 });
  cache.set("a", 1); cache.set("b", 2); cache.get("a"); cache.set("c", 3);
  assert.equal(cache.has("b"), false);
  assert.ok(cache.stats().hits >= 1);
  const badManifest = new AssetManifest([{ key: "x", url: "x.json", dependencies: ["missing"] }]);
  assert.ok(badManifest.validate().length > 0);
  let attempts = 0;
  const retryLoader = new AssetLoader({
    manifest: new AssetManifest([{ key: "flaky", url: "flaky.json" }]),
    retries: 2,
  });
  const value = await retryLoader.loadOne("flaky", async () => {
    attempts += 1;
    if (attempts < 3) throw new Error("nope");
    return "{\"ok\":true}";
  });
  assert.deepEqual(value, { ok: true });
  assert.equal(attempts, 3);
});

test("fixed timestep deterministic save load timers snapshots", () => {
  let steps = 0;
  const loop = new FixedTimestepLoop({ stepHz: 60, onStep: () => { steps += 1; } });
  const result = loop.advance(1 / 30);
  assert.equal(result.steps, 2);
  assert.equal(steps, 2);
  loop.pause();
  assert.equal(loop.advance(1).steps, 0);
  loop.resume();
  const capped = loop.advance(10);
  assert.ok(capped.steps <= 5);
  assert.ok(loop.droppedTime > 0);
  const runSim = () => {
    let x = 0;
    const sim = new DeterministicSim({
      seed: 5,
      stepHz: 60,
      stepFn: (dt, tick, input, rng) => { x += (input ?? 0) + rng.next(); },
      checksumFn: () => x.toFixed(6),
    });
    sim.runTicks(30, (tick) => tick % 3);
    return sim;
  };
  const sim1 = runSim();
  const sim2 = runSim();
  assert.equal(sim1.checksumAt(30), sim2.checksumAt(30));
  assert.deepEqual(sim1.verifyChecksums(sim2.exportReplay().checksums), []);
  const saves = new SaveGame({ version: 2 });
  saves.registerMigration(1, (p) => ({ ...p, version: 2, state: { ...p.state, migrated: true } }));
  const old = { version: 1, state: { hp: 3 } };
  old.checksum = saves.computeChecksum(old);
  saves.importSlot("old", JSON.stringify(old));
  assert.equal(saves.loadFromSlot("old").state.migrated, true);
  saves.saveToSlot("main", { hp: 7 }, { tick: 12 });
  assert.equal(saves.loadFromSlot("main").state.hp, 7);
  const raw = JSON.parse(saves.exportSlot("main"));
  raw.state.hp = 999;
  assert.throws(() => saves.importSlot("bad", JSON.stringify(raw)), /checksum/);
  let fired = 0;
  const timers = new TimerManager();
  timers.after("boom", 0.5, () => { fired += 1; });
  timers.every("tick", 0.25, () => { fired += 10; });
  timers.update(0.5);
  assert.equal(fired, 11);
  const timer = new Timer(1);
  timer.update(0.25);
  assert.equal(timer.progress, 0.25);
  const snapshots = new SnapshotBuffer(4);
  snapshots.push(0, 0);
  snapshots.push(10, 100);
  assert.equal(snapshots.interpolateAt(5, (a, b, t) => a + (b - a) * t), 50);
});

test("engine integration deterministic save load render", () => {
  const makeEngine = () => {
    const engine = createEngine({ seed: 77, gravity: new Vec2(0, 1000) });
    engine.physics.addStatic(new Rect(-100, 100, 400, 20));
    const player = engine.spawnEntity({
      x: 0, y: 0,
      sprite: { texture: "hero", frame: "idle", width: 16, height: 16 },
      body: { w: 16, h: 16, layer: CollisionLayers.PLAYER },
      tags: ["player"],
    });
    const child = engine.spawnEntity({ x: 20, y: 0, sprite: { width: 8, height: 8 }, parent: player });
    return { engine, player, child };
  };
  const a = makeEngine();
  const b = makeEngine();
  a.engine.runTicks(120);
  b.engine.runTicks(120);
  assert.equal(a.engine.checksum(), b.engine.checksum());
  assert.equal(a.engine.world.get(a.player, Body).y, 84);
  assert.equal(a.engine.world.get(a.player, Body).grounded, true);
  const frame = a.engine.render();
  assert.equal(frame.sprites.length, 2);
  assert.ok(a.engine.hierarchy.worldPosition(a.child).x > 0);
  a.engine.saveToSlot("slot1");
  const checksumBefore = a.engine.checksum();
  a.engine.runTicks(30);
  a.engine.loadFromSlot("slot1");
  assert.equal(a.engine.loop.tick, 120);
  assert.ok(a.engine.world.query([Transform]).count() >= 2);
  assert.ok(checksumBefore.length === 8);
  const tilemap = new Tilemap(4, 4, 16, 16);
  const ts = new Tileset("t", 16, 16, 2, 2);
  ts.setTileProperty(0, "solid", true);
  tilemap.addTileset(ts);
  tilemap.addLayer("main");
  tilemap.setTile("main", 0, 3, 1);
  a.engine.setTilemap(tilemap);
  assert.equal(a.engine.render().tileCommands.length, 1);
  assert.ok(a.engine.stats().world.entities >= 2);
  assert.ok(a.engine instanceof Engine2D);
});
