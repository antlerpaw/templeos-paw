import { clamp, distance, formatClock } from "./math.mjs";
export const COLLECTIBLE_DEFS = Object.freeze({
  sataCoin: { label: "sata andagi", score: 100, radius: 9, magnet: true, color: "#f4b860" },
  bigSata: { label: "big sata andagi", score: 500, radius: 12, magnet: false, color: "#e8893a" },
  star: { label: "sleepy star", score: 300, radius: 10, magnet: true, color: "#ffe27a" },
  gem: { label: "cloud gem", score: 750, radius: 10, magnet: false, color: "#8fe3ff" },
  heart: { label: "heart mochi", score: 150, radius: 10, magnet: false, heal: 1, color: "#ff8fb3" },
  key: { label: "mochi key", score: 250, radius: 10, magnet: false, key: true, color: "#ffd166" },
  extraLife: { label: "extra nap life", score: 1000, radius: 11, magnet: false, life: 1, color: "#b8f1cc" },
  dashOrb: { label: "dash orb", score: 200, radius: 10, magnet: false, ability: "dash", color: "#c3a6ff" },
  doubleJumpOrb: { label: "double jump orb", score: 200, radius: 10, magnet: false, ability: "doubleJump", color: "#a6e3ff" },
  checkpoint: { label: "cloud checkpoint", score: 100, radius: 14, magnet: false, checkpoint: true, color: "#ffffff" },
});
export class Collectible {
  constructor(kind, x, y, options = {}) {
    const def = COLLECTIBLE_DEFS[kind];
    if (!def) {
      throw new RangeError(`unknown collectible kind: ${kind}`);
    }
    this.kind = kind;
    this.def = def;
    this.x = x;
    this.y = y;
    this.homeX = x;
    this.homeY = y;
    this.vx = 0;
    this.vy = 0;
    this.collected = false;
    this.activated = false;
    this.bobPhase = options.bobPhase ?? (x * 0.13 + y * 0.07) % (Math.PI * 2);
    this.id = options.id ?? `${kind}-${Math.round(x)}-${Math.round(y)}`;
  }
  get radius() {
    return this.def.radius;
  }
  displayY(time) {
    return this.y + Math.sin(time * 2.6 + this.bobPhase) * 2.2;
  }
  snapshot() {
    return {
      id: this.id, kind: this.kind, x: this.x, y: this.y,
      collected: this.collected, activated: this.activated,
    };
  }
  static restore(snapshot) {
    const item = new Collectible(snapshot.kind, snapshot.x, snapshot.y, { id: snapshot.id });
    item.collected = Boolean(snapshot.collected);
    item.activated = Boolean(snapshot.activated);
    return item;
  }
}
export class ScoreKeeper {
  constructor() {
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.comboTimer = 0;
    this.comboWindow = 2.4;
    this.coins = 0;
    this.totalCoins = 0;
    this.enemiesDefeated = 0;
    this.secrets = 0;
  }
  get multiplier() {
    if (this.combo >= 12) {
      return 4;
    }
    if (this.combo >= 8) {
      return 3;
    }
    if (this.combo >= 4) {
      return 2;
    }
    return 1;
  }
  add(basePoints, options = {}) {
    if (options.combo !== false) {
      this.combo += 1;
      this.bestCombo = Math.max(this.bestCombo, this.combo);
      this.comboTimer = this.comboWindow;
    }
    const awarded = Math.round(basePoints * this.multiplier);
    this.score += awarded;
    return awarded;
  }
  addFlat(points) {
    this.score += Math.round(points);
    return Math.round(points);
  }
  breakCombo() {
    const lost = this.combo;
    this.combo = 0;
    this.comboTimer = 0;
    return lost;
  }
  update(dt) {
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) {
        this.combo = 0;
      }
    }
  }
  snapshot() {
    return {
      score: this.score, combo: this.combo, bestCombo: this.bestCombo,
      coins: this.coins, totalCoins: this.totalCoins,
      enemiesDefeated: this.enemiesDefeated, secrets: this.secrets,
    };
  }
  restore(snapshot) {
    this.score = snapshot.score ?? 0;
    this.combo = snapshot.combo ?? 0;
    this.bestCombo = snapshot.bestCombo ?? 0;
    this.coins = snapshot.coins ?? 0;
    this.totalCoins = snapshot.totalCoins ?? 0;
    this.enemiesDefeated = snapshot.enemiesDefeated ?? 0;
    this.secrets = snapshot.secrets ?? 0;
    return this;
  }
}
export class GameTimer {
  constructor(timeLimit = null) {
    this.elapsed = 0;
    this.timeLimit = timeLimit;
    this.running = true;
    this.expired = false;
  }
  update(dt) {
    if (!this.running || this.expired) {
      return false;
    }
    this.elapsed += dt;
    if (this.timeLimit !== null && this.elapsed >= this.timeLimit) {
      this.elapsed = this.timeLimit;
      this.expired = true;
      return true;
    }
    return false;
  }
  get remaining() {
    if (this.timeLimit === null) {
      return null;
    }
    return Math.max(0, this.timeLimit - this.elapsed);
  }
  addTime(seconds) {
    if (this.timeLimit !== null) {
      this.timeLimit += seconds;
      if (this.elapsed < this.timeLimit) {
        this.expired = false;
      }
    }
    return this.remaining;
  }
  format() {
    return formatClock(this.elapsed, { centis: true });
  }
  formatRemaining() {
    return this.remaining === null ? "--:--" : formatClock(this.remaining, { centis: true });
  }
  snapshot() {
    return { elapsed: this.elapsed, timeLimit: this.timeLimit, expired: this.expired };
  }
  restore(snapshot) {
    this.elapsed = snapshot.elapsed ?? 0;
    this.timeLimit = snapshot.timeLimit ?? null;
    this.expired = Boolean(snapshot.expired);
    return this;
  }
}
export class CollectibleManager {
  constructor(entities = []) {
    this.items = [];
    this.checkpoints = [];
    let index = 0;
    for (const entity of entities) {
      if (COLLECTIBLE_DEFS[entity.kind]) {
        const item = new Collectible(entity.kind, entity.x, entity.y, {
          id: `${entity.kind}-${index}`,
        });
        index += 1;
        this.items.push(item);
        if (entity.kind === "checkpoint") {
          this.checkpoints.push(item);
        }
      }
    }
    this.activeCheckpoint = null;
    this.time = 0;
  }
  get totalCoins() {
    return this.items.filter((item) => item.kind === "sataCoin" || item.kind === "bigSata").length;
  }
  get collectedCoins() {
    return this.items.filter(
      (item) => (item.kind === "sataCoin" || item.kind === "bigSata") && item.collected,
    ).length;
  }
  get remaining() {
    return this.items.filter((item) => !item.collected && item.kind !== "checkpoint").length;
  }
  update(dt, player, hooks = {}) {
    const events = hooks.events ?? [];
    this.time += dt;
    if (!player || player.dead) {
      return events;
    }
    const center = player.center;
    for (const item of this.items) {
      if (item.collected) {
        continue;
      }
      const dist = distance(item.x, item.y, center.x, center.y);
      if (item.def.magnet && dist < 46 && dist > 1) {
        const pull = (1 - dist / 46) * 340 * dt;
        item.x += ((center.x - item.x) / dist) * pull;
        item.y += ((center.y - item.y) / dist) * pull;
      }
      const pickupRange = item.radius + 8;
      if (dist <= pickupRange) {
        this.collect(item, player, hooks, events);
      }
    }
    return events;
  }
  collect(item, player, hooks, events) {
    if (item.kind === "checkpoint") {
      if (!item.activated) {
        for (const checkpoint of this.checkpoints) {
          checkpoint.activated = checkpoint === item;
        }
        item.activated = true;
        this.activeCheckpoint = item;
        player.setSpawn(item.x - player.body.w / 2, item.y - player.body.h);
        const awarded = hooks.score ? hooks.score.add(item.def.score) : item.def.score;
        events.push({
          type: "checkpoint", id: item.id, x: item.x, y: item.y, awarded,
        });
      }
      return true;
    }
    item.collected = true;
    const awarded = hooks.score ? hooks.score.add(item.def.score) : item.def.score;
    if (item.kind === "sataCoin" || item.kind === "bigSata") {
      if (hooks.score) {
        hooks.score.coins += item.kind === "bigSata" ? 5 : 1;
      }
    }
    if (item.def.heal) {
      player.heal(item.def.heal);
    }
    if (item.def.key) {
      player.keys += 1;
    }
    if (item.def.life && hooks.addLife) {
      hooks.addLife(item.def.life);
    }
    if (item.def.ability === "dash") {
      player.canDash = true;
      player.dashAvailable = true;
    }
    if (item.def.ability === "doubleJump") {
      player.canDoubleJump = true;
    }
    events.push({
      type: "collect", id: item.id, kind: item.kind, label: item.def.label,
      x: item.x, y: item.y, awarded,
    });
    return true;
  }
  resetUncollectedPositions() {
    for (const item of this.items) {
      if (!item.collected) {
        item.x = item.homeX;
        item.y = item.homeY;
      }
    }
  }
  snapshot() {
    return {
      items: this.items.map((item) => item.snapshot()),
      activeCheckpointId: this.activeCheckpoint?.id ?? null,
      time: this.time,
    };
  }
  restore(snapshot) {
    this.items = (snapshot.items ?? []).map((entry) => Collectible.restore(entry));
    this.checkpoints = this.items.filter((item) => item.kind === "checkpoint");
    this.activeCheckpoint = this.items.find((item) => item.id === snapshot.activeCheckpointId) ?? null;
    this.time = snapshot.time ?? 0;
    return this;
  }
}
export const ACHIEVEMENTS = Object.freeze([
  { id: "first-sata", label: "First Sata Andagi", test: (stats) => stats.coins >= 1 },
  { id: "sata-ten", label: "Ten Warm Sata", test: (stats) => stats.coins >= 10 },
  { id: "sata-fifty", label: "Sata Andagi Mountain", test: (stats) => stats.coins >= 50 },
  { id: "cloud-dancer", label: "Cloud Dancer", test: (stats) => stats.doubleJumps >= 25 },
  { id: "wall-hugger", label: "Wall Hugger", test: (stats) => stats.wallJumps >= 10 },
  { id: "dash-snack", label: "Dash Snack", test: (stats) => stats.dashes >= 20 },
  { id: "gentle-stomper", label: "Gentle Stomper", test: (stats) => stats.stomps >= 15 },
  { id: "boss-nap", label: "Boss Nap Time", test: (stats) => stats.bossesDefeated >= 1 },
  { id: "speedy-nap", label: "Speedy Nap", test: (stats) => stats.bestTime !== null && stats.bestTime < 60 },
  { id: "combo-cloud", label: "Combo Cloud", test: (stats) => stats.bestCombo >= 8 },
]);
export class AchievementTracker {
  constructor(unlocked = []) {
    this.unlocked = new Set(unlocked);
  }
  check(stats, events = []) {
    const newly = [];
    for (const achievement of ACHIEVEMENTS) {
      if (this.unlocked.has(achievement.id)) {
        continue;
      }
      if (achievement.test(stats)) {
        this.unlocked.add(achievement.id);
        newly.push(achievement.id);
        events.push({ type: "achievement", id: achievement.id, label: achievement.label });
      }
    }
    return newly;
  }
  has(id) {
    return this.unlocked.has(id);
  }
  list() {
    return ACHIEVEMENTS.map((achievement) => ({
      id: achievement.id,
      label: achievement.label,
      unlocked: this.unlocked.has(achievement.id),
    }));
  }
  snapshot() {
    return [...this.unlocked];
  }
}
export function livesLabel(lives) {
  const safe = clamp(Math.floor(lives), 0, 99);
  return `x${safe}`;
}
