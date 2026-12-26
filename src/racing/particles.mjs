import { Rng, clamp } from "./rng.mjs";
export const PARTICLE_KINDS = {
  "drift-spark": { life: [0.25, 0.55], speed: [8, 26], size: [0.7, 1.6], gravity: 0, drag: 2.2, shape: "spark" },
  "boost-puff": { life: [0.4, 0.9], speed: [4, 14], size: [1.6, 3.6], gravity: -3, drag: 1.6, shape: "circle" },
  "cloud-puff": { life: [0.7, 1.6], speed: [2, 9], size: [2.2, 5.2], gravity: -2, drag: 1.1, shape: "cloud" },
  confetti: { life: [0.9, 2.0], speed: [14, 42], size: [0.8, 1.8], gravity: 26, drag: 0.7, shape: "rect" },
  splash: { life: [0.3, 0.7], speed: [10, 30], size: [0.7, 1.7], gravity: 30, drag: 0.8, shape: "circle" },
  "star-sparkle": { life: [0.35, 0.8], speed: [5, 18], size: [0.8, 2.0], gravity: -5, drag: 1.4, shape: "star" },
  "sleepy-z": { life: [1.0, 2.2], speed: [2, 6], size: [1.4, 2.6], gravity: -7, drag: 0.6, shape: "text", text: "z" },
  "sata-crumb": { life: [0.4, 1.0], speed: [8, 24], size: [0.6, 1.4], gravity: 22, drag: 0.9, shape: "circle" },
  "shield-bubble": { life: [0.5, 1.0], speed: [3, 10], size: [1.2, 2.4], gravity: -4, drag: 1.2, shape: "circle" },
};
export class ParticleSystem {
  constructor(options = {}) {
    this.maxParticles = options.maxParticles ?? 900;
    this.rng = new Rng(options.seed ?? 4242);
    this.particles = [];
    this.enabled = options.enabled ?? true;
    this.spawnedTotal = 0;
  }
  clear() {
    this.particles = [];
  }
  spawn(kind, x, y, options = {}) {
    if (!this.enabled) return null;
    const def = PARTICLE_KINDS[kind] || PARTICLE_KINDS["cloud-puff"];
    const angle = options.angle ?? this.rng.range(0, Math.PI * 2);
    const speed = options.speed ?? this.rng.range(def.speed[0], def.speed[1]);
    const life = options.life ?? this.rng.range(def.life[0], def.life[1]);
    const particle = {
      kind,
      x, y,
      vx: Math.cos(angle) * speed + (options.vx ?? 0),
      vy: Math.sin(angle) * speed + (options.vy ?? 0),
      life,
      maxLife: life,
      size: options.size ?? this.rng.range(def.size[0], def.size[1]),
      color: options.color || "#ffffff",
      gravity: options.gravity ?? def.gravity,
      drag: options.drag ?? def.drag,
      shape: options.shape || def.shape,
      text: options.text || def.text || null,
      rotation: this.rng.range(0, Math.PI * 2),
      spin: this.rng.range(-5, 5),
      alpha: options.alpha ?? 1,
    };
    if (this.particles.length >= this.maxParticles) this.particles.shift();
    this.particles.push(particle);
    this.spawnedTotal++;
    return particle;
  }
  burst(kind, x, y, count, options = {}) {
    const made = [];
    for (let i = 0; i < count; i++) {
      const p = this.spawn(kind, x, y, options);
      if (p) made.push(p);
    }
    return made;
  }
  driftSparks(kart, tier) {
    const colors = tier >= 2 ? ["#ff922b", "#ffd43b", "#ff6b9d"] : tier === 1 ? ["#4dabf7", "#74c0fc", "#e7f5ff"] : ["#ced4da", "#f1f3f5"];
    const back = kart.heading + Math.PI;
    for (let i = 0; i < 2; i++) {
      this.spawn("drift-spark", kart.x - Math.cos(kart.heading) * 2.4, kart.y - Math.sin(kart.heading) * 2.4, {
        angle: back + this.rng.range(-0.7, 0.7),
        color: this.rng.pick(colors),
        vx: kart.vx * 0.25, vy: kart.vy * 0.25,
      });
    }
  }
  boostTrail(kart) {
    const backX = kart.x - Math.cos(kart.heading) * 3.2;
    const backY = kart.y - Math.sin(kart.heading) * 3.2;
    this.spawn("boost-puff", backX, backY, {
      angle: kart.heading + Math.PI + this.rng.range(-0.35, 0.35),
      color: this.rng.pick(["#ffd8a8", "#fff3bf", "#ffffff", "#ffc9c9"]),
      vx: kart.vx * 0.18, vy: kart.vy * 0.18,
    });
    if (this.rng.chance(0.4)) {
      this.spawn("sata-crumb", backX, backY, { color: "#e8a04c" });
    }
  }
  offroadPuffs(kart) {
    this.spawn("cloud-puff", kart.x, kart.y, {
      color: "#ffffff", vx: kart.vx * 0.12, vy: kart.vy * 0.12,
    });
  }
  starTrail(kart) {
    this.spawn("star-sparkle", kart.x + this.rng.range(-2.5, 2.5), kart.y + this.rng.range(-2.5, 2.5), {
      color: this.rng.pick(["#ffd43b", "#fff3bf", "#ffe066"]),
    });
  }
  sleepy(kart) {
    this.spawn("sleepy-z", kart.x, kart.y - 2, { color: "#9775fa", angle: -Math.PI / 2 });
  }
  splash(x, y, color = "#b197fc") {
    this.burst("splash", x, y, 14, { color });
  }
  confetti(x, y, count = 42) {
    const colors = ["#ff6b9d", "#ffd43b", "#69db7c", "#4dabf7", "#b197fc", "#ffa94d"];
    for (let i = 0; i < count; i++) {
      this.spawn("confetti", x, y, { color: this.rng.pick(colors), angle: this.rng.range(-Math.PI, 0) });
    }
  }
  shieldPop(kart) {
    this.burst("shield-bubble", kart.x, kart.y, 12, { color: "#d0ebff" });
  }
  itemPickup(x, y) {
    this.burst("star-sparkle", x, y, 10, { color: "#fff3bf" });
  }
  update(dt) {
    const survivors = [];
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) continue;
      const dragFactor = Math.exp(-p.drag * dt);
      p.vx *= dragFactor;
      p.vy = p.vy * dragFactor + p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rotation += p.spin * dt;
      survivors.push(p);
    }
    this.particles = survivors;
    return this.particles.length;
  }
  renderCommands(transform = null) {
    const commands = [];
    for (const p of this.particles) {
      const lifeRatio = clamp(p.life / Math.max(0.001, p.maxLife), 0, 1);
      const pos = transform ? transform(p) : p;
      const scaleFactor = transform && transform.scale ? transform.scale : 1;
      commands.push({
        type: p.shape === "text" ? "text" : p.shape === "rect" ? "rect" : p.shape === "star" ? "star" : "circle",
        layer: "particles",
        x: pos.x, y: pos.y,
        radius: p.size * scaleFactor * (p.kind === "cloud-puff" ? 1.6 - lifeRatio * 0.5 : 1),
        width: p.size * 2 * scaleFactor,
        height: p.size * 1.3 * scaleFactor,
        color: p.color,
        alpha: p.alpha * clamp(lifeRatio * 1.6, 0, 1),
        rotation: p.rotation,
        text: p.text,
        kind: p.kind,
      });
    }
    return commands;
  }
  snapshot() {
    return {
      spawnedTotal: this.spawnedTotal,
      particles: this.particles.map((p) => ({ ...p })),
      rng: this.rng.snapshot(),
    };
  }
  restore(snap) {
    if (!snap) return this;
    this.particles = (snap.particles || []).map((p) => ({ ...p }));
    this.spawnedTotal = snap.spawnedTotal || 0;
    if (snap.rng) this.rng.restore(snap.rng);
    return this;
  }
}
export function emitKartParticles(system, kart, dt, accumulator) {
  if (!system || !system.enabled) return accumulator || 0;
  let acc = (accumulator || 0) + dt;
  const interval = 1 / 42;
  while (acc >= interval) {
    acc -= interval;
    if (kart.drift.active) system.driftSparks(kart, kart.drift.tier);
    if (kart.boostTimer > 0) system.boostTrail(kart);
    if (kart.starTimer > 0) system.starTrail(kart);
    if (kart.surfaceId === "cloudfluff" && Math.abs(kart.speed) > 8) system.offroadPuffs(kart);
    if (kart.spinTimer > 0 && system.rng.chance(0.35)) system.sleepy(kart);
  }
  return acc;
}
