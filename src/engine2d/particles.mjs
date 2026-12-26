import { Vec2, Color, SeededRng, clamp, clamp01, lerp } from "./math.mjs";
import { defineComponent } from "./ecs.mjs";
export class Particle {
  constructor() {
    this.reset();
  }
  reset() {
    this.alive = false;
    this.x = 0; this.y = 0;
    this.vx = 0; this.vy = 0;
    this.ax = 0; this.ay = 0;
    this.age = 0;
    this.life = 1;
    this.size = 4;
    this.endSize = 4;
    this.rotation = 0;
    this.angularVelocity = 0;
    this.color = new Color(255, 255, 255, 255);
    this.endColor = new Color(255, 255, 255, 0);
    this.drag = 0;
    this.texture = null;
    this.frame = null;
    this.layer = 0;
    return this;
  }
  get t() { return this.life <= 0 ? 1 : clamp01(this.age / this.life); }
  currentSize() { return lerp(this.size, this.endSize, this.t); }
  currentColor() { return this.color.lerp(this.endColor, this.t); }
}
export class ParticleEmitterConfig {
  constructor(options = {}) {
    this.maxParticles = options.maxParticles ?? 512;
    this.rate = options.rate ?? 20;
    this.burstCount = options.burstCount ?? 0;
    this.lifetime = options.lifetime ?? [0.5, 1];
    this.speed = options.speed ?? [20, 80];
    this.angle = options.angle ?? [-Math.PI, Math.PI];
    this.spread = options.spread ?? null;
    this.direction = options.direction ?? null;
    this.gravity = options.gravity ?? new Vec2(0, 0);
    this.drag = options.drag ?? 0;
    this.size = options.size ?? [2, 6];
    this.endSize = options.endSize ?? null;
    this.color = options.color ?? new Color(255, 255, 255, 255);
    this.endColor = options.endColor ?? new Color(255, 255, 255, 0);
    this.shape = options.shape ?? "point";
    this.shapeWidth = options.shapeWidth ?? 0;
    this.shapeHeight = options.shapeHeight ?? 0;
    this.shapeRadius = options.shapeRadius ?? 0;
    this.angularVelocity = options.angularVelocity ?? [0, 0];
    this.texture = options.texture ?? null;
    this.frame = options.frame ?? null;
    this.layer = options.layer ?? 0;
    this.duration = options.duration ?? Infinity;
    this.loop = options.loop ?? true;
  }
  serialize() {
    return {
      maxParticles: this.maxParticles, rate: this.rate, burstCount: this.burstCount,
      lifetime: [...this.lifetime], speed: [...this.speed], angle: [...this.angle],
      gravity: this.gravity.toJSON(), drag: this.drag, size: [...this.size],
      endSize: this.endSize ? [...this.endSize] : null,
      color: this.color.toJSON(), endColor: this.endColor.toJSON(),
      shape: this.shape, shapeWidth: this.shapeWidth, shapeHeight: this.shapeHeight,
      shapeRadius: this.shapeRadius, angularVelocity: [...this.angularVelocity],
      texture: this.texture, frame: this.frame, layer: this.layer,
      duration: Number.isFinite(this.duration) ? this.duration : null, loop: this.loop,
    };
  }
  static deserialize(data) {
    const cfg = new ParticleEmitterConfig({
      ...data,
      gravity: Vec2.fromJSON(data.gravity),
      color: Color.fromJSON(data.color),
      endColor: Color.fromJSON(data.endColor),
      duration: data.duration ?? Infinity,
    });
    return cfg;
  }
}
export class ParticleSystem {
  constructor(config = new ParticleEmitterConfig(), rng = new SeededRng(1)) {
    this.config = config;
    this.rng = rng;
    this.pool = [];
    for (let i = 0; i < config.maxParticles; i++) this.pool.push(new Particle());
    this.x = 0;
    this.y = 0;
    this.emitting = true;
    this.elapsed = 0;
    this.accumulator = 0;
    this.totalSpawned = 0;
  }
  aliveCount() {
    let n = 0;
    for (const p of this.pool) if (p.alive) n += 1;
    return n;
  }
  spawnOne(overrides = {}) {
    const p = this.pool.find((candidate) => !candidate.alive);
    if (!p) return null;
    const cfg = this.config;
    p.reset();
    p.alive = true;
    let ox = 0;
    let oy = 0;
    if (cfg.shape === "rect") {
      ox = this.rng.range(-cfg.shapeWidth / 2, cfg.shapeWidth / 2);
      oy = this.rng.range(-cfg.shapeHeight / 2, cfg.shapeHeight / 2);
    } else if (cfg.shape === "circle") {
      const a = this.rng.range(0, Math.PI * 2);
      const r = cfg.shapeRadius * Math.sqrt(this.rng.next());
      ox = Math.cos(a) * r;
      oy = Math.sin(a) * r;
    } else if (cfg.shape === "line") {
      ox = this.rng.range(-cfg.shapeWidth / 2, cfg.shapeWidth / 2);
    }
    p.x = overrides.x ?? (this.x + ox);
    p.y = overrides.y ?? (this.y + oy);
    let angle;
    if (cfg.direction !== null && cfg.direction !== undefined) {
      const spread = cfg.spread ?? 0;
      angle = cfg.direction + this.rng.range(-spread / 2, spread / 2);
    } else {
      angle = this.rng.range(cfg.angle[0], cfg.angle[1]);
    }
    const speed = overrides.speed ?? this.rng.range(cfg.speed[0], cfg.speed[1]);
    p.vx = overrides.vx ?? Math.cos(angle) * speed;
    p.vy = overrides.vy ?? Math.sin(angle) * speed;
    p.ax = cfg.gravity.x;
    p.ay = cfg.gravity.y;
    p.life = overrides.life ?? this.rng.range(cfg.lifetime[0], cfg.lifetime[1]);
    p.size = this.rng.range(cfg.size[0], cfg.size[1]);
    p.endSize = cfg.endSize ? this.rng.range(cfg.endSize[0], cfg.endSize[1]) : p.size;
    p.color = cfg.color.clone();
    p.endColor = cfg.endColor.clone();
    p.drag = cfg.drag;
    p.rotation = this.rng.range(0, Math.PI * 2);
    p.angularVelocity = this.rng.range(cfg.angularVelocity[0], cfg.angularVelocity[1]);
    p.texture = cfg.texture;
    p.frame = cfg.frame;
    p.layer = cfg.layer;
    this.totalSpawned += 1;
    return p;
  }
  burst(count = this.config.burstCount, overrides = {}) {
    let spawned = 0;
    for (let i = 0; i < count; i++) {
      if (this.spawnOne(overrides)) spawned += 1;
    }
    return spawned;
  }
  update(dt) {
    if (dt < 0) throw new Error("particle dt must be non-negative");
    this.elapsed += dt;
    const durationDone = this.elapsed >= this.config.duration;
    if (this.emitting && (!durationDone || this.config.loop)) {
      if (durationDone && this.config.loop) this.elapsed = 0;
      this.accumulator += this.config.rate * dt;
      while (this.accumulator >= 1) {
        this.accumulator -= 1;
        this.spawnOne();
      }
    }
    for (const p of this.pool) {
      if (!p.alive) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.alive = false;
        continue;
      }
      p.vx += p.ax * dt;
      p.vy += p.ay * dt;
      if (p.drag > 0) {
        const factor = Math.max(0, 1 - p.drag * dt);
        p.vx *= factor;
        p.vy *= factor;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rotation += p.angularVelocity * dt;
    }
    return this.aliveCount();
  }
  clear() {
    for (const p of this.pool) p.alive = false;
    this.accumulator = 0;
  }
  isFinished() {
    return !this.config.loop && this.elapsed >= this.config.duration && this.aliveCount() === 0;
  }
  renderItems() {
    const out = [];
    for (const p of this.pool) {
      if (!p.alive) continue;
      const color = p.currentColor();
      out.push({
        x: p.x, y: p.y, size: p.currentSize(), rotation: p.rotation,
        color, opacity: color.a / 255, texture: p.texture, frame: p.frame,
        layer: p.layer, t: p.t,
      });
    }
    return out.sort((a, b) => a.layer - b.layer);
  }
  applyForceField(fn, dt) {
    for (const p of this.pool) {
      if (!p.alive) continue;
      const force = fn(p);
      p.vx += force.x * dt;
      p.vy += force.y * dt;
    }
  }
  applyAttractor(point, strength, dt, minDistance = 8) {
    this.applyForceField((p) => {
      const dx = point.x - p.x;
      const dy = point.y - p.y;
      const dist = Math.max(minDistance, Math.hypot(dx, dy));
      return new Vec2((dx / dist) * strength, (dy / dist) * strength);
    }, dt);
  }
  applyVortex(center, strength, dt) {
    this.applyForceField((p) => {
      const dx = p.x - center.x;
      const dy = p.y - center.y;
      const dist = Math.max(1, Math.hypot(dx, dy));
      return new Vec2((-dy / dist) * strength, (dx / dist) * strength);
    }, dt);
  }
  serialize() {
    return {
      config: this.config.serialize(),
      x: this.x, y: this.y, emitting: this.emitting,
      elapsed: this.elapsed, accumulator: this.accumulator,
      totalSpawned: this.totalSpawned,
      rng: this.rng.serialize(),
      particles: this.pool.filter((p) => p.alive).map((p) => ({
        x: p.x, y: p.y, vx: p.vx, vy: p.vy, ax: p.ax, ay: p.ay,
        age: p.age, life: p.life, size: p.size, endSize: p.endSize,
        rotation: p.rotation, angularVelocity: p.angularVelocity,
        color: p.color.toJSON(), endColor: p.endColor.toJSON(), drag: p.drag,
      })),
    };
  }
  static deserialize(data) {
    const system = new ParticleSystem(
      ParticleEmitterConfig.deserialize(data.config),
      SeededRng.deserialize(data.rng),
    );
    system.x = data.x; system.y = data.y;
    system.emitting = data.emitting;
    system.elapsed = data.elapsed;
    system.accumulator = data.accumulator;
    system.totalSpawned = data.totalSpawned;
    for (const raw of data.particles ?? []) {
      const p = system.pool.find((c) => !c.alive);
      if (!p) break;
      Object.assign(p, raw);
      p.alive = true;
      p.color = Color.fromJSON(raw.color);
      p.endColor = Color.fromJSON(raw.endColor);
      p.texture = system.config.texture;
      p.frame = system.config.frame;
      p.layer = system.config.layer;
    }
    return system;
  }
}
export const ParticleEmitter = defineComponent("ParticleEmitter", () => ({
  system: new ParticleSystem(),
  followTransform: true,
  offsetX: 0,
  offsetY: 0,
}), {
  serialize: (e) => ({
    system: e.system.serialize(), followTransform: e.followTransform,
    offsetX: e.offsetX, offsetY: e.offsetY,
  }),
  deserialize: (raw) => ({
    system: ParticleSystem.deserialize(raw.system),
    followTransform: raw.followTransform ?? true,
    offsetX: raw.offsetX ?? 0,
    offsetY: raw.offsetY ?? 0,
  }),
});
export function particleSystem(world, TransformType) {
  return (w, dt) => {
    w.query([ParticleEmitter]).forEach((entity, emitter) => {
      if (emitter.followTransform && TransformType && w.has(entity, TransformType)) {
        const t = w.get(entity, TransformType);
        emitter.system.x = t.worldX + emitter.offsetX;
        emitter.system.y = t.worldY + emitter.offsetY;
      }
      emitter.system.update(dt);
    });
  };
}
export function makeExplosion(rng, options = {}) {
  return new ParticleSystem(new ParticleEmitterConfig({
    maxParticles: options.maxParticles ?? 256,
    rate: 0,
    burstCount: options.count ?? 64,
    lifetime: options.lifetime ?? [0.3, 0.9],
    speed: options.speed ?? [40, 260],
    angle: [0, Math.PI * 2],
    gravity: options.gravity ?? new Vec2(0, 300),
    drag: options.drag ?? 1.2,
    size: options.size ?? [2, 7],
    endSize: [0, 1],
    color: options.color ?? new Color(255, 200, 80, 255),
    endColor: options.endColor ?? new Color(255, 60, 30, 0),
  }), rng);
}
export function makeTrail(rng, options = {}) {
  return new ParticleSystem(new ParticleEmitterConfig({
    maxParticles: options.maxParticles ?? 256,
    rate: options.rate ?? 60,
    lifetime: options.lifetime ?? [0.25, 0.6],
    speed: options.speed ?? [2, 18],
    angle: [0, Math.PI * 2],
    size: options.size ?? [3, 7],
    endSize: [0, 1],
    color: options.color ?? new Color(180, 220, 255, 200),
    endColor: new Color(180, 220, 255, 0),
    shape: "circle",
    shapeRadius: options.radius ?? 4,
  }), rng);
}
export function makeRain(rng, width, options = {}) {
  return new ParticleSystem(new ParticleEmitterConfig({
    maxParticles: options.maxParticles ?? 800,
    rate: options.rate ?? 240,
    lifetime: [1.2, 1.8],
    speed: [420, 560],
    direction: Math.PI / 2 + (options.slant ?? 0.08),
    spread: 0.02,
    size: [1, 2],
    endSize: [1, 2],
    color: new Color(170, 200, 255, 160),
    endColor: new Color(170, 200, 255, 160),
    shape: "line",
    shapeWidth: width,
  }), rng);
}
export function makeSnow(rng, width, options = {}) {
  return new ParticleSystem(new ParticleEmitterConfig({
    maxParticles: options.maxParticles ?? 500,
    rate: options.rate ?? 70,
    lifetime: [4, 8],
    speed: [18, 46],
    direction: Math.PI / 2,
    spread: 0.7,
    size: [1.5, 4],
    endSize: [1.5, 4],
    color: new Color(255, 255, 255, 230),
    endColor: new Color(255, 255, 255, 180),
    shape: "line",
    shapeWidth: width,
    angularVelocity: [-1, 1],
  }), rng);
}
export function clampParticleCount(count, max) {
  return clamp(Math.floor(count), 0, max);
}
