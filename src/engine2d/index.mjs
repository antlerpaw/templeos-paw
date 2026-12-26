import { Vec2, Rect, SeededRng } from "./math.mjs";
import { World } from "./ecs.mjs";
import { Transform, TransformHierarchy } from "./transform.mjs";
import { Sprite, Animator, animationSystem, buildRenderList, TweenManager } from "./sprite.mjs";
import { Body, PhysicsWorld, physicsSystem } from "./physics.mjs";
import { ParticleEmitter, particleSystem } from "./particles.mjs";
import { Camera } from "./camera.mjs";
import { InputManager, defaultPlatformerBindings } from "./input.mjs";
import { SceneManager } from "./scene.mjs";
import { AssetLoader, AssetManifest } from "./assets.mjs";
import { FixedTimestepLoop, SaveGame, TimerManager } from "./loop.mjs";
export * from "./math.mjs";
export * from "./ecs.mjs";
export * from "./transform.mjs";
export * from "./sprite.mjs";
export * from "./tilemap.mjs";
export * from "./physics.mjs";
export * from "./particles.mjs";
export * from "./camera.mjs";
export * from "./input.mjs";
export * from "./scene.mjs";
export * from "./assets.mjs";
export * from "./loop.mjs";
export class Engine2D {
  constructor(options = {}) {
    this.rng = new SeededRng(options.seed ?? 1);
    this.world = new World({ name: options.name ?? "engine2d" });
    this.world.register(Transform);
    this.world.register(Sprite);
    this.world.register(Animator);
    this.world.register(Body);
    this.world.register(ParticleEmitter);
    this.hierarchy = new TransformHierarchy(this.world);
    this.physics = new PhysicsWorld({
      gravity: options.gravity ?? new Vec2(0, 980),
      cellSize: options.cellSize ?? 64,
      substeps: options.substeps ?? 1,
      tilemap: options.tilemap ?? null,
    });
    this.camera = new Camera(options.camera ?? {});
    this.input = new InputManager(options.input ?? {});
    if (options.defaultBindings !== false) defaultPlatformerBindings(this.input);
    this.assets = new AssetLoader({ manifest: options.manifest ?? new AssetManifest() });
    this.scenes = new SceneManager({ engine: this });
    this.tweens = new TweenManager();
    this.timers = new TimerManager();
    this.saveGame = new SaveGame(options.save ?? {});
    this.tilemap = options.tilemap ?? null;
    this.loop = new FixedTimestepLoop({
      stepHz: options.stepHz ?? 60,
      maxFrameTime: options.maxFrameTime ?? 0.25,
      maxStepsPerFrame: options.maxStepsPerFrame ?? 5,
      onStep: (dt, tick) => this.fixedStep(dt, tick),
      onRender: (alpha, frameDt) => this.render(alpha, frameDt),
    });
    this.renderCommands = [];
    this.contacts = [];
    this.animationEvents = [];
    this.world.addSystem("physics", physicsSystem(this.physics), { phase: "update", order: 10 });
    this.world.addSystem("animation", (world, dt, context) => animationSystem(world, dt, context), { phase: "update", order: 20 });
    this.world.addSystem("particles", particleSystem(this.world, Transform), { phase: "update", order: 30 });
    this.world.addSystem("transforms", () => this.hierarchy.updateAll(), { phase: "postUpdate", order: 10 });
    this.world.setResource("engine", this);
    this.world.setResource("rng", this.rng);
    this.world.setResource("camera", this.camera);
    this.world.setResource("input", this.input);
  }
  spawnEntity(options = {}) {
    const components = [[Transform, {
      x: options.x ?? 0,
      y: options.y ?? 0,
      rotation: options.rotation ?? 0,
      scaleX: options.scaleX ?? 1,
      scaleY: options.scaleY ?? 1,
    }]];
    if (options.sprite) components.push([Sprite, options.sprite]);
    if (options.body) {
      components.push([Body, {
        x: options.x ?? 0,
        y: options.y ?? 0,
        ...options.body,
      }]);
    }
    if (options.animator) components.push([Animator, options.animator]);
    const entity = this.world.spawn(components);
    if (options.parent !== undefined && options.parent !== null) {
      this.hierarchy.setParent(entity, options.parent);
    } else {
      this.hierarchy.roots.add(entity);
    }
    if (options.tags) for (const tag of options.tags) this.world.addTag(entity, tag);
    this.hierarchy.updateSubtree(entity);
    return entity;
  }
  syncBodiesToTransforms() {
    this.world.query([Transform, Body]).forEach((entity, transform, body) => {
      if (transform.parent !== null && transform.parent !== undefined) return;
      transform.x = body.x + body.w / 2;
      transform.y = body.y + body.h / 2;
      this.hierarchy.markDirty(entity);
    });
  }
  syncTransformsToBodies() {
    this.world.query([Transform, Body]).forEach((entity, transform, body) => {
      body.x = transform.worldX - body.w / 2;
      body.y = transform.worldY - body.h / 2;
    });
  }
  fixedStep(dt, tick) {
    this.contacts = [];
    this.animationEvents = [];
    const context = {
      engine: this,
      tick,
      rng: this.rng,
      input: this.input,
      camera: this.camera,
      contacts: this.contacts,
      events: this.animationEvents,
    };
    this.scenes.fixedUpdate(dt);
    if (this.scenes.stack.length === 0) this.world.step(dt, context);
    this.syncBodiesToTransforms();
    this.hierarchy.updateAll();
    this.tweens.update(dt);
    this.timers.update(dt);
    this.camera.update(dt);
    this.input.update(dt);
    return tick;
  }
  advance(frameDt) {
    return this.loop.advance(frameDt);
  }
  runTicks(count) {
    return this.loop.runTicks(count);
  }
  render(alpha = 0, frameDt = 0) {
    this.hierarchy.updateAll();
    const view = this.camera.viewRect();
    const list = buildRenderList(this.world, Transform, view.expand(64));
    this.renderCommands = list.items;
    const sceneResults = this.scenes.render();
    return {
      alpha,
      frameDt,
      view,
      sprites: this.renderCommands,
      batches: list.batches(),
      tileCommands: this.tilemap ? this.tilemap.renderCommands(view) : [],
      particles: this.collectParticles(),
      scenes: sceneResults,
    };
  }
  collectParticles() {
    const out = [];
    this.world.query([ParticleEmitter]).forEach((entity, emitter) => {
      for (const item of emitter.system.renderItems()) out.push({ entity, ...item });
    });
    return out.sort((a, b) => a.layer - b.layer);
  }
  setTilemap(tilemap) {
    this.tilemap = tilemap;
    this.physics.tilemap = tilemap;
    if (tilemap) {
      this.camera.bounds = new Rect(0, 0, tilemap.pixelWidth, tilemap.pixelHeight);
    }
  }
  serialize() {
    return {
      version: 1,
      rng: this.rng.serialize(),
      loop: this.loop.serialize(),
      world: this.world.serialize(),
      camera: this.camera.serialize(),
      inputBindings: this.input.serializeBindings(),
      tilemap: this.tilemap ? this.tilemap.serialize() : null,
      scenes: this.scenes.serialize(),
    };
  }
  deserialize(data) {
    if (!data || data.version !== 1) throw new Error("unsupported engine save version");
    this.rng = SeededRng.deserialize(data.rng);
    this.world.setResource("rng", this.rng);
    this.loop.restore(data.loop ?? {});
    const idMap = this.world.deserialize(data.world);
    this.remapHierarchyParents(idMap);
    this.hierarchy.rebuildFromParents();
    if (data.camera) {
      const restored = Camera.deserialize(data.camera);
      Object.assign(this.camera, restored);
    }
    if (data.inputBindings) this.input.loadBindings(data.inputBindings);
    return idMap;
  }
  remapHierarchyParents(idMap) {
    this.world.query([Transform]).forEach((entity, transform) => {
      if (transform.parent !== null && transform.parent !== undefined) {
        transform.parent = idMap.get(transform.parent) ?? null;
      }
    });
  }
  saveToSlot(slot, meta = {}) {
    return this.saveGame.saveToSlot(slot, this.serialize(), { ...meta, tick: this.loop.tick });
  }
  loadFromSlot(slot) {
    const payload = this.saveGame.loadFromSlot(slot);
    if (!payload) return null;
    return this.deserialize(payload.state);
  }
  checksum() {
    const stats = this.world.stats();
    const parts = [stats.tick, stats.entities, this.loop.tick, this.rng.state];
    this.world.query([Transform]).forEach((entity, t) => {
      parts.push(entity, t.worldX, t.worldY, t.worldRotation);
    });
    this.world.query([Body]).forEach((entity, b) => {
      parts.push(entity, b.x, b.y, b.vx, b.vy);
    });
    let hash = 2166136261;
    for (const value of parts) {
      const v = Math.round(value * 1000) | 0;
      hash ^= v & 0xff;
      hash = Math.imul(hash, 16777619);
      hash ^= (v >> 8) & 0xff;
      hash = Math.imul(hash, 16777619);
      hash ^= (v >> 16) & 0xff;
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
  }
  stats() {
    return {
      world: this.world.stats(),
      tick: this.loop.tick,
      time: this.loop.time,
      contacts: this.contacts.length,
      renderCommands: this.renderCommands.length,
      scenes: this.scenes.stackNames(),
      assets: this.assets.cache.stats(),
    };
  }
}
export function createEngine(options = {}) {
  return new Engine2D(options);
}
