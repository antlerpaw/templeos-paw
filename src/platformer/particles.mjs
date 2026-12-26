import { SeededRng } from "./rng.mjs";
import { clamp, lerp } from "./math.mjs";
export const PARTICLE_PRESETS = Object.freeze({
  sataCrumbs: {
    count: 14, speedMin: 36, speedMax: 128, lifeMin: 0.35, lifeMax: 0.8,
    sizeMin: 2, sizeMax: 4.5, gravity: 320, drag: 1.6,
    colors: ["#f4b860", "#e8893a", "#ffe0ae", "#c96f2e"], shape: "crumb",
  },
  cloudPuff: {
    count: 12, speedMin: 14, speedMax: 62, lifeMin: 0.5, lifeMax: 1.15,
    sizeMin: 5, sizeMax: 13, gravity: -26, drag: 2.1,
    colors: ["#ffffff", "#ffe9f3", "#e6f6ff"], shape: "puff",
  },
  sparkle: {
    count: 16, speedMin: 24, speedMax: 110, lifeMin: 0.3, lifeMax: 0.75,
    sizeMin: 1.6, sizeMax: 3.6, gravity: 36, drag: 1.2,
    colors: ["#ffe27a", "#fff6c9", "#ffd166", "#ffffff"], shape: "star",
  },
  hearts: {
    count: 10, speedMin: 18, speedMax: 66, lifeMin: 0.6, lifeMax: 1.2,
    sizeMin: 3, sizeMax: 6, gravity: -54, drag: 1.4,
    colors: ["#ff8fb3", "#ffb7d5", "#ff6b9d"], shape: "heart",
  },
  landingDust: {
    count: 10, speedMin: 26, speedMax: 86, lifeMin: 0.28, lifeMax: 0.6,
    sizeMin: 3, sizeMax: 7, gravity: 60, drag: 2.6,
    colors: ["#ffffff", "#f7e8d0", "#e8dcc8"], shape: "puff",
  },
  dashGhost: {
    count: 3, speedMin: 4, speedMax: 22, lifeMin: 0.22, lifeMax: 0.4,
    sizeMin: 7, sizeMax: 11, gravity: 0, drag: 3,
    colors: ["#c3a6ff", "#a6e3ff", "#ffffff"], shape: "ghost",
  },
  springBurst: {
    count: 12, speedMin: 48, speedMax: 150, lifeMin: 0.3, lifeMax: 0.7,
    sizeMin: 2, sizeMax: 4, gravity: 260, drag: 1.1,
    colors: ["#b8f1cc", "#ffffff", "#8fe3a8"], shape: "star",
  },
  bossSlam: {
    count: 30, speedMin: 70, speedMax: 240, lifeMin: 0.4, lifeMax: 0.95,
    sizeMin: 3, sizeMax: 8, gravity: 420, drag: 1.3,
    colors: ["#8d93b8", "#d5dcee", "#ffd166", "#ffffff"], shape: "crumb",
  },
  confetti: {
    count: 42, speedMin: 80, speedMax: 260, lifeMin: 0.8, lifeMax: 1.7,
    sizeMin: 2.4, sizeMax: 5, gravity: 300, drag: 0.9,
    colors: ["#ff8fb3", "#ffd166", "#8fe3ff", "#b8f1cc", "#c3a6ff"], shape: "confetti",
  },
  checkpointGlow: {
    count: 20, speedMin: 16, speedMax: 74, lifeMin: 0.6, lifeMax: 1.3,
    sizeMin: 2, sizeMax: 4.4, gravity: -70, drag: 1.5,
    colors: ["#ffffff", "#ffe27a", "#b8f1cc"], shape: "star",
  },
});
export class Particle {
  constructor(options) {
    this.x = options.x;
    this.y = options.y;
    this.vx = options.vx;
    this.vy = options.vy;
    this.life = options.life;
    this.maxLife = options.life;
    this.size = options.size;
    this.color = options.color;
    this.shape = options.shape;
    this.gravity = options.gravity;
    this.drag = options.drag;
    this.rotation = options.rotation ?? 0;
    this.spin = options.spin ?? 0;
    this.alive = true;
  }
  get ageRatio() {
    return this.maxLife <= 0 ? 1 : clamp(1 - this.life / this.maxLife, 0, 1);
  }
  get alpha() {
    const ratio = this.ageRatio;
    if (ratio < 0.15) {
      return ratio / 0.15;
    }
    return 1 - Math.max(0, (ratio - 0.55) / 0.45);
  }
  update(dt) {
    if (!this.alive) {
      return;
    }
    this.life -= dt;
    if (this.life <= 0) {
      this.alive = false;
      return;
    }
    this.vy += this.gravity * dt;
    const dragFactor = Math.max(0, 1 - this.drag * dt);
    this.vx *= dragFactor;
    if (this.gravity < 0) {
      this.vy *= Math.max(0, 1 - this.drag * 0.4 * dt);
    }
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.rotation += this.spin * dt;
  }
  drawCommand(camera) {
    const screen = camera ? camera.worldToScreen(this.x, this.y) : { x: this.x, y: this.y };
    const growth = this.shape === "puff" || this.shape === "ghost" ? 1 + this.ageRatio * 0.9 : 1;
    return {
      type: "particle",
      shape: this.shape,
      x: screen.x,
      y: screen.y,
      size: this.size * growth,
      color: this.color,
      alpha: clamp(this.alpha, 0, 1),
      rotation: this.rotation,
    };
  }
}
export class ParticleSystem {
  constructor(options = {}) {
    this.maxParticles = options.maxParticles ?? 720;
    this.particles = [];
    this.rng = new SeededRng(options.seed ?? "sata-particles");
    this.emitters = [];
    this.totalSpawned = 0;
  }
  get count() {
    return this.particles.length;
  }
  spawn(particle) {
    if (this.particles.length >= this.maxParticles) {
      this.particles.shift();
    }
    this.particles.push(particle);
    this.totalSpawned += 1;
    return particle;
  }
  burst(presetName, x, y, options = {}) {
    const preset = PARTICLE_PRESETS[presetName];
    if (!preset) {
      throw new RangeError(`unknown particle preset: ${presetName}`);
    }
    const count = options.count ?? preset.count;
    const direction = options.direction ?? null;
    const spread = options.spread ?? Math.PI * 2;
    const baseAngle = options.angle ?? -Math.PI / 2;
    const spawned = [];
    for (let index = 0; index < count; index += 1) {
      let angle;
      if (direction !== null) {
        angle = direction > 0 ? 0 : Math.PI;
        angle += this.rng.range(-spread / 2, spread / 2);
      } else if (spread >= Math.PI * 2) {
        angle = this.rng.range(0, Math.PI * 2);
      } else {
        angle = baseAngle + this.rng.range(-spread / 2, spread / 2);
      }
      const speed = this.rng.range(preset.speedMin, preset.speedMax) * (options.speedScale ?? 1);
      const particle = new Particle({
        x: x + this.rng.range(-3, 3),
        y: y + this.rng.range(-3, 3),
        vx: Math.cos(angle) * speed + (options.vx ?? 0),
        vy: Math.sin(angle) * speed + (options.vy ?? 0),
        life: this.rng.range(preset.lifeMin, preset.lifeMax),
        size: this.rng.range(preset.sizeMin, preset.sizeMax),
        color: this.rng.pick(preset.colors),
        shape: preset.shape,
        gravity: preset.gravity,
        drag: preset.drag,
        rotation: this.rng.range(0, Math.PI * 2),
        spin: this.rng.range(-6, 6),
      });
      spawned.push(this.spawn(particle));
    }
    return spawned;
  }
  trail(x, y, vx, vy, presetName = "cloudPuff") {
    return this.burst(presetName, x, y, {
      count: 2,
      vx: -vx * 0.12,
      vy: -vy * 0.08,
      speedScale: 0.45,
    });
  }
  addEmitter(options) {
    const emitter = {
      preset: options.preset ?? "sparkle",
      x: options.x,
      y: options.y,
      rate: options.rate ?? 8,
      accumulator: 0,
      duration: options.duration ?? Infinity,
      age: 0,
      active: true,
    };
    if (!PARTICLE_PRESETS[emitter.preset]) {
      throw new RangeError(`unknown particle preset: ${emitter.preset}`);
    }
    this.emitters.push(emitter);
    return emitter;
  }
  removeEmitter(emitter) {
    const index = this.emitters.indexOf(emitter);
    if (index >= 0) {
      this.emitters.splice(index, 1);
      return true;
    }
    return false;
  }
  update(dt) {
    for (const emitter of this.emitters) {
      if (!emitter.active) {
        continue;
      }
      emitter.age += dt;
      if (emitter.age >= emitter.duration) {
        emitter.active = false;
        continue;
      }
      emitter.accumulator += emitter.rate * dt;
      while (emitter.accumulator >= 1) {
        emitter.accumulator -= 1;
        this.burst(emitter.preset, emitter.x, emitter.y, { count: 1 });
      }
    }
    this.emitters = this.emitters.filter((emitter) => emitter.active);
    for (const particle of this.particles) {
      particle.update(dt);
    }
    this.particles = this.particles.filter((particle) => particle.alive);
  }
  drawList(camera = null) {
    return this.particles.map((particle) => particle.drawCommand(camera));
  }
  clear() {
    this.particles = [];
    this.emitters = [];
  }
  snapshot() {
    return {
      count: this.particles.length,
      totalSpawned: this.totalSpawned,
      rng: this.rng.snapshot(),
    };
  }
  restore(snapshot) {
    this.clear();
    this.totalSpawned = snapshot.totalSpawned ?? 0;
    if (snapshot.rng) {
      this.rng.restore(snapshot.rng);
    }
    return this;
  }
}
export function particlePresetNames() {
  return Object.keys(PARTICLE_PRESETS);
}
export function blendParticleColor(a, b, t) {
  const parse = (hex) => [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
  const left = parse(a);
  const right = parse(b);
  const channels = left.map((value, index) => Math.round(lerp(value, right[index], clamp(t, 0, 1))));
  return `#${channels.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}
