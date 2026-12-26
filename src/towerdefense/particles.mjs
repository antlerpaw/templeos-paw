import { Rng, clamp } from "./rng.mjs";
export const PARTICLE_GLYPHS = {
  spark: "*", ember: "'", frost: "❄", poison: "°", arc: "⚡",
  smoke: "~", gold: "$", blood: "x", ring: "o", text: null,
};
export class ParticleSystem {
  constructor(seed = 1, maxParticles = 600) {
    this.rng = new Rng(seed);
    this.particles = [];
    this.texts = [];
    this.maxParticles = maxParticles;
    this.nextId = 1;
  }
  spawn(kind, x, y, options = {}) {
    if (this.particles.length >= this.maxParticles) this.particles.shift();
    const angle = options.angle ?? this.rng.range(0, Math.PI * 2);
    const speed = options.speed ?? this.rng.range(0.02, 0.12);
    const particle = {
      id: this.nextId++, kind, x, y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed * 0.6,
      life: options.life ?? this.rng.int(8, 24),
      maxLife: options.life ?? 24,
      glyph: options.glyph || PARTICLE_GLYPHS[kind] || "*",
      gravity: options.gravity ?? 0,
    };
    particle.maxLife = particle.life;
    this.particles.push(particle);
    return particle;
  }
  burst(kind, x, y, count, options = {}) {
    const out = [];
    for (let i = 0; i < count; i++) out.push(this.spawn(kind, x, y, options));
    return out;
  }
  explosion(x, y, radius = 1) {
    const count = Math.round(10 + radius * 12);
    this.burst("ember", x, y, count, { speed: 0.1 + radius * 0.05 });
    this.burst("smoke", x, y, Math.round(count / 2), { speed: 0.03, life: 30 });
    return count;
  }
  frostNova(x, y, radius = 1) {
    return this.burst("frost", x, y, Math.round(8 + radius * 10), { speed: 0.06 }).length;
  }
  poisonCloud(x, y, radius = 1) {
    return this.burst("poison", x, y, Math.round(6 + radius * 8), { speed: 0.025, life: 36 }).length;
  }
  chainLightning(points) {
    let spawned = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      const segments = Math.max(2, Math.round(Math.hypot(b.x - a.x, b.y - a.y) * 3));
      for (let s = 0; s <= segments; s++) {
        const t = s / segments;
        const jitter = s === 0 || s === segments ? 0 : this.rng.range(-0.18, 0.18);
        this.spawn("arc", a.x + (b.x - a.x) * t + jitter, a.y + (b.y - a.y) * t + jitter, { speed: 0, life: 5 });
        spawned++;
      }
    }
    return spawned;
  }
  muzzleFlash(x, y, angle) {
    return this.burst("spark", x, y, 3, { angle, speed: 0.14, life: 4 }).length;
  }
  deathBurst(x, y, boss = false) {
    const count = boss ? 60 : 12;
    this.burst(boss ? "ember" : "blood", x, y, count, { speed: boss ? 0.16 : 0.08 });
    if (boss) this.burst("gold", x, y, 24, { speed: 0.1, life: 40 });
    return count;
  }
  goldSparkle(x, y, amount) {
    this.burst("gold", x, y, 5, { speed: 0.04, life: 20 });
    this.addText(x, y - 0.5, "+" + amount + "g");
  }
  addText(x, y, text, life = 30) {
    const entry = { id: this.nextId++, x, y, text: String(text), life, maxLife: life };
    this.texts.push(entry);
    if (this.texts.length > 40) this.texts.shift();
    return entry;
  }
  tick() {
    for (const p of this.particles) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += p.gravity;
      p.vx *= 0.94;
      p.vy *= 0.94;
      p.life--;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
    for (const t of this.texts) {
      t.y -= 0.03;
      t.life--;
    }
    this.texts = this.texts.filter((t) => t.life > 0);
  }
  clear() {
    this.particles = [];
    this.texts = [];
  }
  get size() {
    return this.particles.length;
  }
  overlay(width, height) {
    const grid = Array.from({ length: height }, () => new Array(width).fill(null));
    const sorted = this.particles.slice().sort((a, b) => a.life - b.life);
    for (const p of sorted) {
      const x = Math.floor(p.x);
      const y = Math.floor(p.y);
      if (x >= 0 && y >= 0 && x < width && y < height) grid[y][x] = p.glyph;
    }
    return grid;
  }
  renderOverlay(baseRows) {
    const height = baseRows.length;
    const width = Math.max(...baseRows.map((r) => r.length));
    const grid = this.overlay(width, height);
    return baseRows.map((row, y) => {
      const chars = row.split("");
      for (let x = 0; x < chars.length; x++) {
        if (grid[y] && grid[y][x]) chars[x] = grid[y][x];
      }
      return chars.join("");
    });
  }
  alphaOf(particle) {
    return clamp(particle.life / Math.max(1, particle.maxLife), 0, 1);
  }
  stats() {
    const byKind = {};
    for (const p of this.particles) byKind[p.kind] = (byKind[p.kind] || 0) + 1;
    return { particles: this.particles.length, texts: this.texts.length, byKind };
  }
  serialize() {
    return { particles: this.particles.map((p) => ({ ...p })), texts: this.texts.map((t) => ({ ...t })), nextId: this.nextId, rng: this.rng.snapshot() };
  }
  restore(data) {
    this.particles = (data.particles || []).map((p) => ({ ...p }));
    this.texts = (data.texts || []).map((t) => ({ ...t }));
    this.nextId = data.nextId || 1;
    if (data.rng) this.rng.restore(data.rng);
  }
}
export function shakeOffset(intensity, tick, rng) {
  if (intensity <= 0) return { x: 0, y: 0 };
  const decay = Math.max(0, 1 - tick / 20);
  return {
    x: Math.round(rng.range(-intensity, intensity) * decay),
    y: Math.round(rng.range(-intensity, intensity) * decay * 0.5),
  };
}
export function applyShake(rows, offset) {
  if (offset.x === 0 && offset.y === 0) return rows;
  const shifted = rows.map((row) => {
    if (offset.x > 0) return " ".repeat(offset.x) + row;
    if (offset.x < 0) return row.slice(-offset.x);
    return row;
  });
  if (offset.y > 0) return [...Array(offset.y).fill(""), ...shifted];
  if (offset.y < 0) return shifted.slice(-offset.y);
  return shifted;
}
