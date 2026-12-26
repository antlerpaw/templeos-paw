import { ENEMY_TYPES, TICK_SECONDS } from "./config.mjs";
import { createStatusState, speedMultiplier, vulnerabilityFactor } from "./status.mjs";
import { clamp } from "./rng.mjs";
let fallbackId = 1;
export function hpScaleForWave(wave, cfg) {
  const base = Math.pow(1 + cfg.hpScalePerWave, Math.max(0, wave - 1));
  const late = wave > 25 ? Math.pow(1.05, wave - 25) : 1;
  return base * late;
}
export function speedScaleForWave(wave, cfg) {
  return 1 + cfg.speedScalePerWave * Math.max(0, wave - 1);
}
export function bountyScaleForWave(wave) {
  return 1 + Math.max(0, wave - 1) * 0.045;
}
export function createEnemy(type, wave, cfg, spawnPos, id = null) {
  const def = ENEMY_TYPES[type];
  if (!def) throw new Error("unknown enemy " + type);
  const hpScale = hpScaleForWave(wave, cfg);
  const maxHp = Math.round(def.hp * hpScale);
  const shield = Math.round((def.shield || 0) * Math.sqrt(hpScale));
  return {
    id: id ?? fallbackId++,
    type,
    name: def.name,
    glyph: def.glyph,
    x: spawnPos.x,
    y: spawnPos.y,
    hp: maxHp,
    maxHp,
    shield,
    maxShield: shield,
    speed: def.speed * speedScaleForWave(wave, cfg),
    baseSpeed: def.speed,
    bounty: Math.max(1, Math.round(def.bounty * bountyScaleForWave(wave))),
    leak: def.leak,
    armor: def.armor || 0,
    regen: def.regen || 0,
    flying: !!def.flying,
    boss: !!def.boss,
    slowResist: def.slowResist || 0,
    healAura: def.healAura || 0,
    healRadius: def.healRadius || 0,
    splitsInto: def.splitsInto || null,
    splitCount: def.splitCount || 0,
    wave,
    path: [],
    waypointIndex: 0,
    distanceTravelled: 0,
    progress: 0,
    alive: true,
    leaked: false,
    spawnTick: 0,
    status: createStatusState(),
    lastHitBy: null,
    damageTaken: 0,
  };
}
export function effectiveSpeed(enemy) {
  return enemy.speed * speedMultiplier(enemy);
}
export function applyDamage(enemy, rawDamage, options = {}) {
  if (!enemy.alive || rawDamage <= 0) return { dealt: 0, killed: false, shieldAbsorbed: 0 };
  let dmg = rawDamage * vulnerabilityFactor(enemy);
  if (!options.ignoreArmor && enemy.armor > 0 && !options.isDot) {
    dmg = Math.max(1, dmg - enemy.armor);
  }
  if (options.armorPierce) dmg = Math.max(dmg, rawDamage * options.armorPierce);
  let shieldAbsorbed = 0;
  if (enemy.shield > 0 && !options.bypassShield) {
    shieldAbsorbed = Math.min(enemy.shield, dmg);
    enemy.shield -= shieldAbsorbed;
    dmg -= shieldAbsorbed;
  }
  const dealt = shieldAbsorbed + Math.min(enemy.hp, dmg);
  enemy.hp -= dmg;
  enemy.damageTaken += dealt;
  if (options.sourceId != null) enemy.lastHitBy = options.sourceId;
  let killed = false;
  if (enemy.hp <= 0) {
    enemy.hp = 0;
    enemy.alive = false;
    killed = true;
  }
  return { dealt, killed, shieldAbsorbed };
}
export function healEnemy(enemy, amount) {
  if (!enemy.alive) return 0;
  const before = enemy.hp;
  enemy.hp = clamp(enemy.hp + amount, 0, enemy.maxHp);
  return enemy.hp - before;
}
export function moveEnemy(enemy, dtTicks = 1) {
  if (!enemy.alive || enemy.leaked) return "idle";
  if (!enemy.path.length || enemy.waypointIndex >= enemy.path.length) {
    enemy.leaked = true;
    return "leaked";
  }
  let remaining = effectiveSpeed(enemy) * dtTicks;
  while (remaining > 0 && enemy.waypointIndex < enemy.path.length) {
    const target = enemy.path[enemy.waypointIndex];
    const dx = target.x - enemy.x;
    const dy = target.y - enemy.y;
    const d = Math.hypot(dx, dy);
    if (d <= remaining) {
      enemy.x = target.x;
      enemy.y = target.y;
      enemy.distanceTravelled += d;
      remaining -= d;
      enemy.waypointIndex++;
    } else {
      enemy.x += (dx / d) * remaining;
      enemy.y += (dy / d) * remaining;
      enemy.distanceTravelled += remaining;
      remaining = 0;
    }
  }
  const total = enemy.pathLengthTotal || 1;
  enemy.progress = clamp(enemy.distanceTravelled / total, 0, 1);
  if (enemy.waypointIndex >= enemy.path.length) {
    enemy.leaked = true;
    return "leaked";
  }
  return "moving";
}
export function setEnemyPath(enemy, waypoints) {
  enemy.path = waypoints.map((p) => ({ ...p }));
  enemy.waypointIndex = 0;
  let total = 0;
  let prev = { x: enemy.x, y: enemy.y };
  for (const p of enemy.path) {
    total += Math.hypot(p.x - prev.x, p.y - prev.y);
    prev = p;
  }
  enemy.pathLengthTotal = Math.max(1, total + enemy.distanceTravelled);
  enemy.progress = clamp(enemy.distanceTravelled / enemy.pathLengthTotal, 0, 1);
}
export function tickRegenAndAura(enemy, allies) {
  let healed = 0;
  if (enemy.regen > 0 && enemy.alive) healed += healEnemy(enemy, enemy.regen * TICK_SECONDS);
  if (enemy.healAura > 0 && enemy.alive) {
    for (const ally of allies) {
      if (ally === enemy || !ally.alive) continue;
      if (Math.hypot(ally.x - enemy.x, ally.y - enemy.y) <= enemy.healRadius) {
        healed += healEnemy(ally, enemy.healAura * TICK_SECONDS);
      }
    }
  }
  return healed;
}
export function enemyThreatScore(enemy) {
  const hpFrac = enemy.hp / Math.max(1, enemy.maxHp);
  return enemy.progress * 100 + (enemy.boss ? 50 : 0) + enemy.leak * 4 + hpFrac * 5 + enemy.speed * 40;
}
export function sortByThreat(enemies) {
  return enemies.slice().sort((a, b) => enemyThreatScore(b) - enemyThreatScore(a));
}
export function serializeEnemy(enemy) {
  return {
    id: enemy.id, type: enemy.type, x: enemy.x, y: enemy.y, hp: enemy.hp, maxHp: enemy.maxHp,
    shield: enemy.shield, maxShield: enemy.maxShield, speed: enemy.speed, bounty: enemy.bounty,
    leak: enemy.leak, armor: enemy.armor, regen: enemy.regen, flying: enemy.flying, boss: enemy.boss,
    slowResist: enemy.slowResist, healAura: enemy.healAura, healRadius: enemy.healRadius,
    splitsInto: enemy.splitsInto, splitCount: enemy.splitCount, wave: enemy.wave,
    path: enemy.path, waypointIndex: enemy.waypointIndex, distanceTravelled: enemy.distanceTravelled,
    pathLengthTotal: enemy.pathLengthTotal, progress: enemy.progress, alive: enemy.alive,
    leaked: enemy.leaked, spawnTick: enemy.spawnTick, lastHitBy: enemy.lastHitBy,
    damageTaken: enemy.damageTaken,
    status: { effects: enemy.status.effects.map((e) => ({ ...e })), nextId: enemy.status.nextId },
  };
}
export function deserializeEnemy(data) {
  const enemy = { ...data, name: ENEMY_TYPES[data.type]?.name || data.type, glyph: ENEMY_TYPES[data.type]?.glyph || "?", baseSpeed: ENEMY_TYPES[data.type]?.speed || data.speed };
  enemy.path = (data.path || []).map((p) => ({ ...p }));
  enemy.status = { effects: (data.status?.effects || []).map((e) => ({ ...e })), nextId: data.status?.nextId || 1 };
  return enemy;
}
export function describeEnemy(enemy) {
  const pct = Math.round((enemy.hp / Math.max(1, enemy.maxHp)) * 100);
  return enemy.name + " hp " + Math.ceil(enemy.hp) + "/" + enemy.maxHp + " (" + pct + "%) shield " + Math.ceil(enemy.shield);
}
