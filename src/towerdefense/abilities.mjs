import { ABILITY_DEFS } from "./config.mjs";
import { applyDamage } from "./enemies.mjs";
import { applyStatus } from "./status.mjs";
import { dist } from "./rng.mjs";
export class AbilitySystem {
  constructor() {
    this.cooldowns = {};
    this.active = {};
    for (const name of Object.keys(ABILITY_DEFS)) {
      this.cooldowns[name] = 0;
      this.active[name] = 0;
    }
    this.uses = {};
  }
  isReady(name) {
    return (this.cooldowns[name] || 0) <= 0;
  }
  cooldownLeft(name) {
    return Math.max(0, this.cooldowns[name] || 0);
  }
  isActive(name) {
    return (this.active[name] || 0) > 0;
  }
  tick() {
    for (const name of Object.keys(this.cooldowns)) {
      if (this.cooldowns[name] > 0) this.cooldowns[name]--;
      if (this.active[name] > 0) this.active[name]--;
    }
  }
  startCooldown(name) {
    this.cooldowns[name] = ABILITY_DEFS[name].cooldown;
    this.uses[name] = (this.uses[name] || 0) + 1;
  }
  bountyMultiplier() {
    return this.isActive("goldRush") ? ABILITY_DEFS.goldRush.bountyMultiplier : 1;
  }
  fireRateMultiplier() {
    return this.isActive("overcharge") ? ABILITY_DEFS.overcharge.fireRateMultiplier : 1;
  }
  castMeteor(enemies, targetX, targetY, wave = 1) {
    if (!this.isReady("meteor")) return { ok: false, reason: "cooldown", cooldownLeft: this.cooldownLeft("meteor") };
    const def = ABILITY_DEFS.meteor;
    const damage = def.damage * (1 + wave * 0.12);
    const events = [];
    let kills = 0;
    for (const e of enemies) {
      if (!e.alive) continue;
      const d = dist(targetX, targetY, e.x, e.y);
      if (d > def.radius) continue;
      const scale = Math.max(0.4, 1 - (d / def.radius) * 0.5);
      const result = applyDamage(e, damage * scale, { sourceId: "meteor" });
      if (result.killed) kills++;
      events.push({ type: "meteorHit", enemyId: e.id, dealt: result.dealt, killed: result.killed });
    }
    this.startCooldown("meteor");
    return { ok: true, ability: "meteor", hits: events.length, kills, events };
  }
  castFreeze(enemies) {
    if (!this.isReady("freeze")) return { ok: false, reason: "cooldown", cooldownLeft: this.cooldownLeft("freeze") };
    const def = ABILITY_DEFS.freeze;
    let affected = 0;
    for (const e of enemies) {
      if (!e.alive) continue;
      const stun = e.boss ? Math.min(12, def.stunTicks) : def.stunTicks;
      applyStatus(e, { kind: "stun", ticks: stun, sourceId: "freeze" });
      applyStatus(e, { kind: "slow", factor: def.slowFactor, ticks: def.slowTicks, sourceId: "freeze" });
      affected++;
    }
    this.startCooldown("freeze");
    return { ok: true, ability: "freeze", affected };
  }
  castGoldRush(economy, tick) {
    if (!this.isReady("goldRush")) return { ok: false, reason: "cooldown", cooldownLeft: this.cooldownLeft("goldRush") };
    const def = ABILITY_DEFS.goldRush;
    this.active.goldRush = def.duration;
    const gained = economy.earn(def.instantGold, tick, "goldRush");
    this.startCooldown("goldRush");
    return { ok: true, ability: "goldRush", gained, duration: def.duration };
  }
  castOvercharge() {
    if (!this.isReady("overcharge")) return { ok: false, reason: "cooldown", cooldownLeft: this.cooldownLeft("overcharge") };
    this.active.overcharge = ABILITY_DEFS.overcharge.duration;
    this.startCooldown("overcharge");
    return { ok: true, ability: "overcharge", duration: ABILITY_DEFS.overcharge.duration };
  }
  cast(name, context) {
    if (name === "meteor") return this.castMeteor(context.enemies, context.x, context.y, context.wave);
    if (name === "freeze") return this.castFreeze(context.enemies);
    if (name === "goldRush") return this.castGoldRush(context.economy, context.tick);
    if (name === "overcharge") return this.castOvercharge();
    return { ok: false, reason: "unknown ability" };
  }
  status() {
    const out = {};
    for (const name of Object.keys(ABILITY_DEFS)) {
      out[name] = {
        ready: this.isReady(name), cooldownLeft: this.cooldownLeft(name),
        activeLeft: this.active[name], uses: this.uses[name] || 0,
        cooldown: ABILITY_DEFS[name].cooldown,
      };
    }
    return out;
  }
  serialize() {
    return { cooldowns: { ...this.cooldowns }, active: { ...this.active }, uses: { ...this.uses } };
  }
  restore(data) {
    this.cooldowns = { ...data.cooldowns };
    this.active = { ...data.active };
    this.uses = { ...data.uses };
  }
}
export function bestMeteorTarget(enemies, radius = ABILITY_DEFS.meteor.radius) {
  let best = null;
  let bestScore = -1;
  for (const e of enemies) {
    if (!e.alive) continue;
    let score = 0;
    for (const other of enemies) {
      if (!other.alive) continue;
      if (dist(e.x, e.y, other.x, other.y) <= radius) score += other.boss ? 10 : 1 + other.progress;
    }
    if (score > bestScore) { bestScore = score; best = { x: e.x, y: e.y, score }; }
  }
  return best;
}
