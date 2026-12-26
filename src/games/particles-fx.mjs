import { ParticleSystem } from "../graphics/particles.mjs";
import { fillCircle, drawCircle, drawLine, fillRect } from "../graphics/primitives.mjs";
import { BitmapFont } from "../graphics/font.mjs";
import { GameRng, clamp01, drawCloud, drawSataAndagi, drawPaw } from "./core.mjs";

export const FX_COLORS = Object.freeze({
  sata: [6, 14, 15, 4],
  confetti: [12, 13, 14, 10, 11, 15],
  cloud: [15, 11, 7],
  fire: [15, 14, 12, 4],
  heal: [10, 15, 14],
  magic: [13, 5, 15, 11],
  water: [11, 3, 9, 15],
  leaf: [10, 2, 14],
});

export class FloatingText {
  constructor(x, y, text, { color = 15, life = 1.2, rise = 34, scale = 1 } = {}) {
    this.x = x;
    this.y = y;
    this.text = String(text);
    this.color = color;
    this.life = life;
    this.maxLife = life;
    this.rise = rise;
    this.scale = scale;
    this.wobblePhase = 0;
  }
  get alive() {
    return this.life > 0;
  }
  get fraction() {
    return clamp01(this.life / this.maxLife);
  }
  update(dt) {
    this.life -= dt;
    this.y -= this.rise * dt;
    this.wobblePhase += dt * 7;
    return this.alive;
  }
  draw(fb, font) {
    const x = this.x + Math.sin(this.wobblePhase) * 2;
    const color = this.fraction < 0.3 ? 8 : this.color;
    let drawn = font.drawText(fb, this.text, x + 1, this.y + 1, { color: 0, scale: this.scale, align: "center" });
    drawn += font.drawText(fb, this.text, x, this.y, { color, scale: this.scale, align: "center" });
    return drawn;
  }
}

export class Shockwave {
  constructor(x, y, { maxRadius = 90, life = 0.55, color = 14, width = 3 } = {}) {
    this.x = x;
    this.y = y;
    this.maxRadius = maxRadius;
    this.life = life;
    this.maxLife = life;
    this.color = color;
    this.width = width;
  }
  get alive() {
    return this.life > 0;
  }
  get progress() {
    return clamp01(1 - this.life / this.maxLife);
  }
  get radius() {
    const t = this.progress;
    return this.maxRadius * (1 - (1 - t) * (1 - t));
  }
  update(dt) {
    this.life -= dt;
    return this.alive;
  }
  draw(fb) {
    if (!this.alive) return 0;
    let drawn = 0;
    const r = this.radius;
    const color = this.progress > 0.7 ? 8 : this.color;
    for (let i = 0; i < this.width; i++) drawn += drawCircle(fb, this.x, this.y, Math.max(1, r - i * 2), color);
    return drawn;
  }
}

export class FxSystem {
  constructor({ capacity = 2400, seed = 4242, gravityY = 260 } = {}) {
    this.particles = new ParticleSystem(capacity, seed);
    this.particles.setGravity(0, gravityY);
    this.rng = new GameRng(seed);
    this.texts = [];
    this.waves = [];
    this.trails = [];
    this.shakeAmount = 0;
    this.shakeTime = 0;
    this.flashColor = null;
    this.flashTime = 0;
    this.flashMax = 0;
    this.time = 0;
    this.font = new BitmapFont();
    this.spawnedTotal = 0;
    this.emitters = [];
  }
  get aliveCount() {
    return this.particles.aliveCount;
  }
  get activeEffects() {
    return this.aliveCount + this.texts.length + this.waves.length;
  }
  track(count) {
    this.spawnedTotal += count;
    return count;
  }
  spawnParticle(options) {
    const particle = this.particles.spawn(options);
    if (particle) this.spawnedTotal++;
    return particle;
  }
  explosion(x, y, { count = 90, power = 1 } = {}) {
    let spawned = this.particles.explosion(x, y, count);
    spawned += this.particles.smoke(x, y - 6, Math.round(18 * power));
    this.waves.push(new Shockwave(x, y, { maxRadius: 80 * power, life: 0.5, color: 14 }));
    this.addShake(5 * power);
    this.flash(14, 0.08);
    return this.track(spawned);
  }
  hitSparks(x, y, angle = -Math.PI / 2, count = 26) {
    return this.track(this.particles.sparks(x, y, count, angle));
  }
  muzzleFlash(x, y, angle) {
    let spawned = 0;
    for (let i = 0; i < 10; i++) {
      const spread = (this.rng.float() - 0.5) * 0.5;
      const speed = this.rng.rangeFloat(90, 240);
      const p = this.spawnParticle({
        x, y,
        vx: Math.cos(angle + spread) * speed,
        vy: Math.sin(angle + spread) * speed,
        life: this.rng.rangeFloat(0.06, 0.16),
        size: this.rng.rangeFloat(1.4, 3),
        endSize: 0,
        color: this.rng.pick([15, 14, 12]),
        shape: "spark",
        gravityScale: 0,
        drag: 4,
      });
      if (p) spawned++;
    }
    return spawned;
  }
  sataConfetti(x, y, count = 70) {
    let spawned = 0;
    for (let i = 0; i < count; i++) {
      const angle = -Math.PI / 2 + (this.rng.float() - 0.5) * 1.7;
      const speed = this.rng.rangeFloat(120, 330);
      const p = this.spawnParticle({
        x: x + (this.rng.float() - 0.5) * 24,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: this.rng.rangeFloat(1.1, 2.4),
        size: this.rng.rangeFloat(2.2, 4.2),
        endSize: 1.6,
        color: this.rng.pick(FX_COLORS.confetti),
        endColor: 6,
        shape: this.rng.pick(["circle", "square", "diamond"]),
        gravityScale: 0.55,
        drag: 0.9,
        spin: this.rng.rangeFloat(-7, 7),
        wobble: this.rng.rangeFloat(0.4, 1.1),
        bounce: 0.35,
      });
      if (p) spawned++;
    }
    for (let i = 0; i < Math.round(count / 5); i++) {
      const p = this.spawnParticle({
        x: x + (this.rng.float() - 0.5) * 40,
        y: y - 8,
        vx: (this.rng.float() - 0.5) * 160,
        vy: this.rng.rangeFloat(-300, -180),
        life: this.rng.rangeFloat(1.4, 2.6),
        size: this.rng.rangeFloat(3.5, 5.5),
        endSize: 3,
        color: 6,
        endColor: 14,
        shape: "circle",
        gravityScale: 0.6,
        drag: 0.7,
        wobble: 0.8,
        bounce: 0.45,
        data: { kind: "sata" },
      });
      if (p) spawned++;
    }
    return spawned;
  }
  cloudPuff(x, y, count = 26, scale = 1) {
    let spawned = 0;
    for (let i = 0; i < count; i++) {
      const angle = this.rng.angle();
      const speed = this.rng.rangeFloat(8, 52) * scale;
      const p = this.spawnParticle({
        x: x + (this.rng.float() - 0.5) * 30 * scale,
        y: y + (this.rng.float() - 0.5) * 12 * scale,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed * 0.5 - 14,
        life: this.rng.rangeFloat(0.9, 2.1),
        size: this.rng.rangeFloat(4, 9) * scale,
        endSize: this.rng.rangeFloat(9, 15) * scale,
        color: this.rng.pick(FX_COLORS.cloud),
        endColor: 11,
        shape: "circle",
        gravityScale: -0.06,
        drag: 1.1,
        wobble: 0.5,
      });
      if (p) spawned++;
    }
    return spawned;
  }
  sparkle(x, y, count = 24, colors = FX_COLORS.magic) {
    let spawned = 0;
    for (let i = 0; i < count; i++) {
      const angle = this.rng.angle();
      const radius = this.rng.rangeFloat(2, 26);
      const p = this.spawnParticle({
        x: x + Math.cos(angle) * radius,
        y: y + Math.sin(angle) * radius * 0.7,
        vx: (this.rng.float() - 0.5) * 26,
        vy: this.rng.rangeFloat(-46, -12),
        life: this.rng.rangeFloat(0.5, 1.3),
        size: this.rng.rangeFloat(1.2, 2.6),
        endSize: 0,
        color: this.rng.pick(colors),
        shape: "plus",
        gravityScale: -0.08,
        drag: 0.6,
        wobble: 0.7,
      });
      if (p) spawned++;
    }
    return spawned;
  }
  healRise(x, y, count = 30) {
    let spawned = 0;
    for (let i = 0; i < count; i++) {
      const p = this.spawnParticle({
        x: x + (this.rng.float() - 0.5) * 34,
        y: y + this.rng.rangeFloat(0, 16),
        vx: (this.rng.float() - 0.5) * 18,
        vy: this.rng.rangeFloat(-88, -44),
        life: this.rng.rangeFloat(0.8, 1.6),
        size: this.rng.rangeFloat(1.6, 3),
        endSize: 0.6,
        color: this.rng.pick(FX_COLORS.heal),
        shape: "plus",
        gravityScale: -0.12,
        drag: 0.4,
        wobble: 0.9,
      });
      if (p) spawned++;
    }
    this.text(x, y - 26, "+HP", { color: 10 });
    return spawned;
  }
  levelUp(x, y) {
    let spawned = this.sparkle(x, y, 46, [14, 15, 13]);
    spawned += this.cloudPuff(x, y + 14, 18, 0.8);
    this.waves.push(new Shockwave(x, y, { maxRadius: 70, life: 0.7, color: 14 }));
    this.waves.push(new Shockwave(x, y, { maxRadius: 46, life: 0.55, color: 13 }));
    this.text(x, y - 44, "LEVEL UP!", { color: 14, scale: 2, life: 1.8 });
    return spawned;
  }
  footstepDust(x, y, facing = 1) {
    let spawned = 0;
    for (let i = 0; i < 6; i++) {
      const p = this.spawnParticle({
        x: x + (this.rng.float() - 0.5) * 8,
        y,
        vx: -facing * this.rng.rangeFloat(8, 34),
        vy: this.rng.rangeFloat(-26, -6),
        life: this.rng.rangeFloat(0.3, 0.7),
        size: this.rng.rangeFloat(2, 4),
        endSize: 6,
        color: this.rng.pick([7, 15, 11]),
        shape: "circle",
        gravityScale: -0.04,
        drag: 1.6,
      });
      if (p) spawned++;
    }
    return spawned;
  }
  splash(x, y, count = 34) {
    return this.track(this.particles.fountain(x, y, count));
  }
  fireBurst(x, y, count = 36) {
    return this.track(this.particles.fire(x, y, count));
  }
  rainAndagi(width, floorY, count = 40) {
    let spawned = 0;
    for (let i = 0; i < count; i++) {
      const p = this.spawnParticle({
        x: this.rng.float() * width,
        y: -this.rng.rangeFloat(0, 140),
        vx: this.rng.rangeFloat(-24, 24),
        vy: this.rng.rangeFloat(70, 150),
        life: this.rng.rangeFloat(2.5, 4.5),
        size: this.rng.rangeFloat(3, 5.5),
        endSize: 3,
        color: 6,
        endColor: 14,
        shape: "circle",
        gravityScale: 0.25,
        drag: 0.25,
        wobble: 1,
        floorY,
        bounce: 0.4,
        data: { kind: "sata" },
      });
      if (p) spawned++;
    }
    return spawned;
  }
  fallingLeaves(x, y, width, count = 30, floorY = 479) {
    let spawned = 0;
    for (let i = 0; i < count; i++) {
      const p = this.spawnParticle({
        x: x + this.rng.float() * width,
        y: y - this.rng.rangeFloat(0, 90),
        vx: this.rng.rangeFloat(-34, -8),
        vy: this.rng.rangeFloat(24, 58),
        life: this.rng.rangeFloat(2.4, 4.2),
        size: this.rng.rangeFloat(1.8, 3.2),
        endSize: 1.4,
        color: this.rng.pick(FX_COLORS.leaf),
        shape: "diamond",
        gravityScale: 0.16,
        drag: 0.5,
        spin: this.rng.rangeFloat(-4, 4),
        wobble: 1.4,
        floorY,
      });
      if (p) spawned++;
    }
    return spawned;
  }
  trailPoint(x, y, color = 13, size = 3) {
    const p = this.spawnParticle({
      x, y, vx: 0, vy: -8,
      life: 0.42,
      size,
      endSize: 0,
      color,
      shape: "circle",
      gravityScale: 0,
      drag: 1,
    });
    return p ? 1 : 0;
  }
  addTrailEmitter(follow, { color = 13, rate = 40, size = 3 } = {}) {
    const emitter = { follow, color, rate, size, accumulator: 0, active: true };
    this.emitters.push(emitter);
    return emitter;
  }
  removeEmitter(emitter) {
    const index = this.emitters.indexOf(emitter);
    if (index >= 0) this.emitters.splice(index, 1);
    return index >= 0;
  }
  text(x, y, value, options = {}) {
    const entry = new FloatingText(x, y, value, options);
    this.texts.push(entry);
    return entry;
  }
  damageNumber(x, y, amount, critical = false) {
    return this.text(x + (this.rng.float() - 0.5) * 16, y, critical ? `${amount}!` : `${amount}`, {
      color: critical ? 14 : 15,
      scale: critical ? 2 : 1,
      life: critical ? 1.5 : 1.05,
      rise: critical ? 46 : 34,
    });
  }
  addShake(amount) {
    this.shakeAmount = Math.min(18, this.shakeAmount + amount);
    this.shakeTime = Math.max(this.shakeTime, 0.28);
    return this.shakeAmount;
  }
  shakeOffset() {
    if (this.shakeTime <= 0 || this.shakeAmount <= 0) return { x: 0, y: 0 };
    const decay = clamp01(this.shakeTime / 0.28);
    const magnitude = this.shakeAmount * decay;
    return {
      x: Math.round((this.rng.float() * 2 - 1) * magnitude),
      y: Math.round((this.rng.float() * 2 - 1) * magnitude * 0.7),
    };
  }
  flash(color, seconds = 0.1) {
    this.flashColor = color;
    this.flashTime = seconds;
    this.flashMax = seconds;
    return this;
  }
  update(dt) {
    if (!(dt >= 0)) throw new RangeError("fx dt must not be negative");
    this.time += dt;
    for (const emitter of this.emitters) {
      if (!emitter.active || !emitter.follow) continue;
      emitter.accumulator += emitter.rate * dt;
      while (emitter.accumulator >= 1) {
        emitter.accumulator -= 1;
        this.trailPoint(emitter.follow.x, emitter.follow.y, emitter.color, emitter.size);
      }
    }
    let remaining = dt;
    let died = 0;
    while (remaining > 0) {
      const step = Math.min(remaining, 0.05);
      died += this.particles.update(step);
      remaining -= step;
    }
    this.texts = this.texts.filter((entry) => entry.update(dt));
    this.waves = this.waves.filter((wave) => wave.update(dt));
    if (this.shakeTime > 0) {
      this.shakeTime -= dt;
      if (this.shakeTime <= 0) this.shakeAmount = 0;
    }
    if (this.flashTime > 0) this.flashTime -= dt;
    return { died, alive: this.aliveCount, texts: this.texts.length, waves: this.waves.length };
  }
  render(fb, camera = null) {
    let drawn = 0;
    for (const wave of this.waves) drawn += wave.draw(fb);
    drawn += this.particles.render(fb, camera);
    for (const entry of this.texts) drawn += entry.draw(fb, this.font);
    if (this.flashTime > 0 && this.flashColor !== null) {
      const strength = clamp01(this.flashTime / Math.max(0.001, this.flashMax));
      const step = strength > 0.6 ? 2 : 4;
      for (let y = 0; y < fb.height; y += step) {
        for (let x = (y / step) % 2; x < fb.width; x += step) {
          if (fb.setPixel(x, y, this.flashColor)) drawn++;
        }
      }
    }
    return drawn;
  }
  renderSataParticles(fb) {
    let drawn = 0;
    for (const particle of this.particles.pool) {
      if (!particle.alive || !particle.data || particle.data.kind !== "sata") continue;
      drawn += drawSataAndagi(fb, particle.x, particle.y, Math.max(2, particle.currentSize * 1.7));
    }
    return drawn;
  }
  clear() {
    this.particles.clear();
    this.texts.length = 0;
    this.waves.length = 0;
    this.emitters.length = 0;
    this.shakeAmount = 0;
    this.shakeTime = 0;
    this.flashTime = 0;
    return this;
  }
  stats() {
    return {
      alive: this.aliveCount,
      texts: this.texts.length,
      waves: this.waves.length,
      emitters: this.emitters.length,
      spawnedTotal: this.spawnedTotal,
      time: this.time,
    };
  }
}

export function drawSkyWithClouds(fb, time = 0, { topColor = 9, horizonColor = 11, cloudCount = 7 } = {}) {
  let drawn = 0;
  const horizon = Math.floor(fb.height * 0.62);
  for (let y = 0; y < horizon; y++) {
    const t = y / Math.max(1, horizon);
    const color = t < 0.45 ? topColor : t < 0.8 ? 3 : horizonColor;
    drawn += fb.hLine(0, y, fb.width, color);
  }
  drawn += fillCircle(fb, fb.width - 70, 58, 24, 14);
  drawn += fillCircle(fb, fb.width - 70, 58, 18, 15);
  for (let i = 0; i < cloudCount; i++) {
    const speed = 6 + (i % 3) * 4;
    const span = fb.width + 180;
    const x = ((i * 137 + time * speed) % span) - 90;
    const y = 34 + (i * 53) % Math.max(60, horizon - 90);
    const scale = 0.7 + (i % 4) * 0.22;
    drawn += drawCloud(fb, x, y, scale, 15, 11);
  }
  return drawn;
}
export function drawGroundBand(fb, y, height, baseColor = 2, accentColor = 10, seed = 7) {
  let drawn = fillRect(fb, 0, y, fb.width, height, baseColor);
  const rng = new GameRng(seed);
  for (let i = 0; i < fb.width / 3; i++) {
    const x = rng.int(fb.width);
    const gy = y + rng.int(Math.max(1, height));
    drawn += drawLine(fb, x, gy, x + rng.range(-2, 2), gy - rng.range(3, 7), accentColor);
  }
  for (let i = 0; i < 14; i++) {
    const x = rng.int(fb.width);
    const gy = y + 6 + rng.int(Math.max(1, height - 10));
    drawn += fillCircle(fb, x, gy, 2, rng.pick([13, 14, 15]));
    drawn += fillCircle(fb, x, gy, 1, 14);
  }
  return drawn;
}
export function drawCelebration(fb, fx, score) {
  let drawn = drawSkyWithClouds(fb, fx.time);
  drawn += drawGroundBand(fb, fb.height - 70, 70, 2, 10, 99);
  drawn += drawPaw(fb, fb.width / 2, fb.height - 110, 2.2, 13);
  drawn += fx.render(fb);
  drawn += fx.renderSataParticles(fb);
  if (score !== undefined) {
    drawn += fx.font.drawText(fb, `SCORE ${score}`, fb.width / 2, 26, { color: 15, scale: 2, align: "center" });
  }
  return drawn;
}
