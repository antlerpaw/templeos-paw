import { checkColorIndex } from "./framebuffer.mjs";
import { drawLine, fillCircle } from "./primitives.mjs";
import { seededRandom } from "./raycaster.mjs";
export class Particle {
  constructor() {
    this.reset();
  }
  reset() {
    this.alive = false;
    this.x = 0;
    this.y = 0;
    this.vx = 0;
    this.vy = 0;
    this.ax = 0;
    this.ay = 0;
    this.life = 0;
    this.maxLife = 1;
    this.size = 1;
    this.endSize = 0;
    this.color = 15;
    this.endColor = null;
    this.drag = 0;
    this.gravityScale = 1;
    this.bounce = 0;
    this.shape = "pixel";
    this.rotation = 0;
    this.spin = 0;
    this.wobble = 0;
    this.wobblePhase = 0;
    this.floorY = null;
    this.data = null;
    return this;
  }
  get age() {
    return this.maxLife - this.life;
  }
  get lifeFraction() {
    if (this.maxLife <= 0) return 0;
    return Math.max(0, Math.min(1, this.life / this.maxLife));
  }
  get currentSize() {
    const t = 1 - this.lifeFraction;
    return Math.max(0, this.size + (this.endSize - this.size) * t);
  }
  get currentColor() {
    if (this.endColor === null || this.lifeFraction > 0.5) return this.color;
    return this.endColor;
  }
}
export class ParticleSystem {
  constructor(capacity = 2000, seed = 12345) {
    if (!Number.isInteger(capacity) || capacity <= 0) throw new RangeError("particle capacity must be positive");
    this.capacity = capacity;
    this.pool = [];
    for (let i = 0; i < capacity; i++) this.pool.push(new Particle());
    this.random = seededRandom(seed);
    this.gravityX = 0;
    this.gravityY = 220;
    this.windX = 0;
    this.windY = 0;
    this.attractors = [];
    this.emitters = [];
    this.time = 0;
    this.totalSpawned = 0;
  }
  get aliveCount() {
    let count = 0;
    for (const particle of this.pool) if (particle.alive) count++;
    return count;
  }
  setGravity(x, y) {
    this.gravityX = x;
    this.gravityY = y;
    return this;
  }
  setWind(x, y) {
    this.windX = x;
    this.windY = y;
    return this;
  }
  addAttractor(x, y, strength = 5000, radius = 180) {
    const attractor = { x, y, strength, radius };
    this.attractors.push(attractor);
    return attractor;
  }
  removeAttractor(attractor) {
    const index = this.attractors.indexOf(attractor);
    if (index >= 0) this.attractors.splice(index, 1);
    return index >= 0;
  }
  clearAttractors() {
    this.attractors.length = 0;
  }
  obtain() {
    for (const particle of this.pool) {
      if (!particle.alive) return particle;
    }
    return null;
  }
  spawn(options = {}) {
    const particle = this.obtain();
    if (!particle) return null;
    particle.reset();
    particle.alive = true;
    particle.x = options.x ?? 0;
    particle.y = options.y ?? 0;
    const angle = options.angle ?? this.random() * Math.PI * 2;
    const speed = options.speed ?? 60;
    particle.vx = options.vx ?? Math.cos(angle) * speed;
    particle.vy = options.vy ?? Math.sin(angle) * speed;
    particle.ax = options.ax ?? 0;
    particle.ay = options.ay ?? 0;
    particle.maxLife = options.life ?? 1;
    particle.life = particle.maxLife;
    particle.size = options.size ?? 2;
    particle.endSize = options.endSize ?? 0;
    particle.color = checkColorIndex(options.color ?? 15);
    particle.endColor = options.endColor === undefined || options.endColor === null
      ? null : checkColorIndex(options.endColor);
    particle.drag = options.drag ?? 0;
    particle.gravityScale = options.gravityScale ?? 1;
    particle.bounce = options.bounce ?? 0;
    particle.shape = options.shape ?? "pixel";
    particle.rotation = options.rotation ?? this.random() * Math.PI * 2;
    particle.spin = options.spin ?? 0;
    particle.wobble = options.wobble ?? 0;
    particle.wobblePhase = this.random() * Math.PI * 2;
    particle.floorY = options.floorY ?? null;
    particle.data = options.data ?? null;
    this.totalSpawned++;
    return particle;
  }
  burst(x, y, count, options = {}) {
    let spawned = 0;
    const colors = options.colors || [options.color ?? 15];
    for (let i = 0; i < count; i++) {
      const angleSpread = options.angleSpread ?? Math.PI * 2;
      const baseAngle = options.angle ?? -Math.PI / 2;
      const angle = baseAngle + (this.random() - 0.5) * angleSpread;
      const speedMin = options.speedMin ?? (options.speed ?? 80) * 0.35;
      const speedMax = options.speedMax ?? options.speed ?? 140;
      const speed = speedMin + this.random() * Math.max(0, speedMax - speedMin);
      const lifeMin = options.lifeMin ?? (options.life ?? 1) * 0.6;
      const lifeMax = options.lifeMax ?? options.life ?? 1.4;
      const particle = this.spawn({
        ...options,
        x: x + (this.random() - 0.5) * (options.spreadX ?? 0),
        y: y + (this.random() - 0.5) * (options.spreadY ?? 0),
        angle,
        speed,
        life: lifeMin + this.random() * Math.max(0, lifeMax - lifeMin),
        color: colors[Math.floor(this.random() * colors.length)],
        size: (options.size ?? 2) * (0.6 + this.random() * 0.8),
      });
      if (particle) spawned++;
    }
    return spawned;
  }
  addEmitter(options = {}) {
    const emitter = {
      x: options.x ?? 0,
      y: options.y ?? 0,
      rate: options.rate ?? 30,
      accumulator: 0,
      active: options.active ?? true,
      options: { ...options },
      follow: options.follow ?? null,
    };
    this.emitters.push(emitter);
    return emitter;
  }
  removeEmitter(emitter) {
    const index = this.emitters.indexOf(emitter);
    if (index >= 0) this.emitters.splice(index, 1);
    return index >= 0;
  }
  clearEmitters() {
    this.emitters.length = 0;
  }
  updateEmitters(dt) {
    let spawned = 0;
    for (const emitter of this.emitters) {
      if (!emitter.active) continue;
      if (emitter.follow) {
        emitter.x = emitter.follow.x;
        emitter.y = emitter.follow.y;
      }
      emitter.accumulator += emitter.rate * dt;
      const whole = Math.floor(emitter.accumulator);
      emitter.accumulator -= whole;
      if (whole > 0) spawned += this.burst(emitter.x, emitter.y, whole, emitter.options);
    }
    return spawned;
  }
  update(dt) {
    if (!(dt >= 0)) throw new RangeError("particle dt must not be negative");
    const step = Math.min(dt, 0.05);
    this.time += step;
    this.updateEmitters(step);
    let died = 0;
    for (const particle of this.pool) {
      if (!particle.alive) continue;
      particle.life -= step;
      if (particle.life <= 0) {
        particle.alive = false;
        died++;
        continue;
      }
      let ax = particle.ax + this.gravityX * particle.gravityScale + this.windX;
      let ay = particle.ay + this.gravityY * particle.gravityScale + this.windY;
      for (const attractor of this.attractors) {
        const dx = attractor.x - particle.x;
        const dy = attractor.y - particle.y;
        const distSq = dx * dx + dy * dy;
        const radiusSq = attractor.radius * attractor.radius;
        if (distSq > radiusSq || distSq < 1) continue;
        const dist = Math.sqrt(distSq);
        const force = attractor.strength / Math.max(24, distSq);
        ax += (dx / dist) * force * 60;
        ay += (dy / dist) * force * 60;
      }
      particle.vx += ax * step;
      particle.vy += ay * step;
      if (particle.drag > 0) {
        const dragFactor = Math.max(0, 1 - particle.drag * step);
        particle.vx *= dragFactor;
        particle.vy *= dragFactor;
      }
      if (particle.wobble > 0) {
        particle.wobblePhase += step * 6;
        particle.x += Math.sin(particle.wobblePhase) * particle.wobble * step * 10;
      }
      particle.x += particle.vx * step;
      particle.y += particle.vy * step;
      particle.rotation += particle.spin * step;
      if (particle.floorY !== null && particle.y > particle.floorY) {
        particle.y = particle.floorY;
        if (particle.bounce > 0 && Math.abs(particle.vy) > 12) {
          particle.vy = -particle.vy * particle.bounce;
          particle.vx *= 0.82;
        } else {
          particle.vy = 0;
          particle.vx *= 0.9;
        }
      }
    }
    return died;
  }
  render(fb, camera = null) {
    let drawn = 0;
    for (const particle of this.pool) {
      if (!particle.alive) continue;
      let x = particle.x;
      let y = particle.y;
      if (camera) {
        const screen = camera.worldToScreen(x, y);
        x = screen.x;
        y = screen.y;
      }
      const size = particle.currentSize;
      const color = particle.currentColor;
      if (particle.shape === "circle") {
        drawn += fillCircle(fb, x, y, Math.max(0.5, size), color);
      } else if (particle.shape === "spark") {
        const tailX = x - particle.vx * 0.035;
        const tailY = y - particle.vy * 0.035;
        drawn += drawLine(fb, tailX, tailY, x, y, color);
      } else if (particle.shape === "square") {
        const side = Math.max(1, Math.round(size * 2));
        drawn += fb.fillRect(Math.round(x - size), Math.round(y - size), side, side, color);
      } else if (particle.shape === "plus") {
        const arm = Math.max(1, Math.round(size));
        drawn += fb.hLine(Math.round(x - arm), Math.round(y), arm * 2 + 1, color);
        drawn += fb.vLine(Math.round(x), Math.round(y - arm), arm * 2 + 1, color);
      } else if (particle.shape === "diamond") {
        const arm = Math.max(1, Math.round(size));
        for (let row = -arm; row <= arm; row++) {
          const span = arm - Math.abs(row);
          drawn += fb.hLine(Math.round(x - span), Math.round(y + row), span * 2 + 1, color);
        }
      } else {
        const side = Math.max(1, Math.round(size));
        drawn += fb.fillRect(Math.round(x), Math.round(y), side, side, color);
      }
    }
    return drawn;
  }
  clear() {
    for (const particle of this.pool) particle.alive = false;
  }
  killInRect(x, y, width, height) {
    let killed = 0;
    for (const particle of this.pool) {
      if (!particle.alive) continue;
      if (particle.x >= x && particle.x < x + width && particle.y >= y && particle.y < y + height) {
        particle.alive = false;
        killed++;
      }
    }
    return killed;
  }
  applyImpulse(x, y, radius, strength) {
    let affected = 0;
    for (const particle of this.pool) {
      if (!particle.alive) continue;
      const dx = particle.x - x;
      const dy = particle.y - y;
      const dist = Math.hypot(dx, dy);
      if (dist > radius || dist === 0) continue;
      const falloff = 1 - dist / radius;
      particle.vx += (dx / dist) * strength * falloff;
      particle.vy += (dy / dist) * strength * falloff;
      affected++;
    }
    return affected;
  }
  explosion(x, y, count = 90) {
    return this.burst(x, y, count, {
      colors: [15, 14, 12, 4, 6],
      speedMin: 30,
      speedMax: 260,
      lifeMin: 0.35,
      lifeMax: 1.15,
      size: 3,
      endSize: 0,
      drag: 1.6,
      gravityScale: 0.55,
      shape: "spark",
      endColor: 8,
    });
  }
  sparks(x, y, count = 28, angle = -Math.PI / 2) {
    return this.burst(x, y, count, {
      colors: [14, 15, 12],
      angle,
      angleSpread: 1.1,
      speedMin: 70,
      speedMax: 230,
      lifeMin: 0.2,
      lifeMax: 0.7,
      size: 1.4,
      shape: "spark",
      bounce: 0.45,
    });
  }
  smoke(x, y, count = 24) {
    return this.burst(x, y, count, {
      colors: [8, 7, 15],
      angle: -Math.PI / 2,
      angleSpread: 0.7,
      speedMin: 12,
      speedMax: 44,
      lifeMin: 1.2,
      lifeMax: 2.8,
      size: 4,
      endSize: 10,
      gravityScale: -0.12,
      drag: 0.7,
      shape: "circle",
      spreadX: 10,
      wobble: 0.7,
    });
  }
  fire(x, y, count = 36) {
    return this.burst(x, y, count, {
      colors: [14, 12, 4, 15],
      angle: -Math.PI / 2,
      angleSpread: 0.55,
      speedMin: 42,
      speedMax: 105,
      lifeMin: 0.3,
      lifeMax: 0.85,
      size: 3.4,
      endSize: 0.4,
      gravityScale: -0.35,
      shape: "circle",
      spreadX: 16,
      endColor: 4,
      wobble: 0.5,
    });
  }
  fountain(x, y, count = 60) {
    return this.burst(x, y, count, {
      colors: [11, 3, 9, 15],
      angle: -Math.PI / 2,
      angleSpread: 0.42,
      speedMin: 150,
      speedMax: 260,
      lifeMin: 0.9,
      lifeMax: 1.7,
      size: 1.8,
      shape: "pixel",
      gravityScale: 1,
    });
  }
  rain(x, y, width, count = 80, floorY = 479) {
    let spawned = 0;
    for (let i = 0; i < count; i++) {
      const particle = this.spawn({
        x: x + this.random() * width,
        y: y - this.random() * 80,
        vx: -28,
        vy: 330 + this.random() * 140,
        life: 2.4,
        size: 1,
        color: 11,
        shape: "spark",
        gravityScale: 0,
        floorY,
      });
      if (particle) spawned++;
    }
    return spawned;
  }
  snow(x, y, width, count = 60, floorY = 479) {
    let spawned = 0;
    for (let i = 0; i < count; i++) {
      const particle = this.spawn({
        x: x + this.random() * width,
        y: y - this.random() * 60,
        vx: (this.random() - 0.5) * 24,
        vy: 26 + this.random() * 42,
        life: 9,
        size: 1 + this.random() * 1.8,
        color: 15,
        shape: "circle",
        gravityScale: 0,
        wobble: 1.1,
        floorY,
      });
      if (particle) spawned++;
    }
    return spawned;
  }
  confetti(x, y, count = 80) {
    return this.burst(x, y, count, {
      colors: [12, 14, 10, 11, 13, 9],
      angle: -Math.PI / 2,
      angleSpread: 1.5,
      speedMin: 90,
      speedMax: 240,
      lifeMin: 1.4,
      lifeMax: 2.8,
      size: 2.2,
      shape: "square",
      gravityScale: 0.62,
      drag: 0.9,
      spin: 7,
      wobble: 1.4,
    });
  }
  hearts(x, y, count = 22) {
    return this.burst(x, y, count, {
      colors: [13, 12, 15],
      angle: -Math.PI / 2,
      angleSpread: 0.9,
      speedMin: 24,
      speedMax: 72,
      lifeMin: 1,
      lifeMax: 2.2,
      size: 2.4,
      endSize: 3.4,
      shape: "plus",
      gravityScale: -0.08,
      wobble: 0.8,
    });
  }
  trail(x, y, count = 8, color = 11) {
    return this.burst(x, y, count, {
      colors: [color, 15],
      angleSpread: Math.PI * 2,
      speedMin: 2,
      speedMax: 18,
      lifeMin: 0.25,
      lifeMax: 0.65,
      size: 2.6,
      endSize: 0,
      shape: "circle",
      gravityScale: 0,
      drag: 2,
    });
  }
  stats() {
    let fastest = 0;
    let oldest = 0;
    for (const particle of this.pool) {
      if (!particle.alive) continue;
      fastest = Math.max(fastest, Math.hypot(particle.vx, particle.vy));
      oldest = Math.max(oldest, particle.age);
    }
    return {
      alive: this.aliveCount,
      capacity: this.capacity,
      totalSpawned: this.totalSpawned,
      emitters: this.emitters.length,
      attractors: this.attractors.length,
      fastest,
      oldest,
      time: this.time,
    };
  }
}
