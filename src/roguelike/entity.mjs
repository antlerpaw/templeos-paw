import { clamp } from "./grid.mjs";

let nextEntityId = 1;
export function resetEntityIds(start = 1) {
  nextEntityId = start;
}
export function allocateId(prefix = "e") {
  return `${prefix}${nextEntityId++}`;
}
export const STAT_NAMES = Object.freeze(["str", "dex", "int", "vit", "wis", "cha"]);
export function baseStats(overrides = {}) {
  return {
    str: 10, dex: 10, int: 10, vit: 10, wis: 10, cha: 10,
    ...overrides,
  };
}
export function statModifier(value) {
  return Math.floor((value - 10) / 2);
}
export function deriveMaxHp(stats, level, classHp = 8) {
  return Math.max(1, classHp + statModifier(stats.vit) * 2 + (level - 1) * Math.max(2, Math.floor(classHp / 2)));
}
export function deriveMaxMp(stats, level, classMp = 4) {
  return Math.max(0, classMp + Math.max(0, statModifier(stats.int)) * 2 + (level - 1) * 2);
}
export const MONSTER_DEFS = Object.freeze({
  rat: { name: "cave rat", glyph: "r", hp: 6, speed: 110, str: 6, dex: 14, vit: 8, armor: 0, damage: [1, 3], xp: 12, sight: 6, ai: "wander", faction: "beast", morale: 35 },
  bat: { name: "gloom bat", glyph: "b", hp: 5, speed: 140, str: 5, dex: 16, vit: 7, armor: 0, damage: [1, 2], xp: 14, sight: 8, ai: "wander", faction: "beast", morale: 25, flying: true },
  goblin: { name: "goblin sneak", glyph: "g", hp: 12, speed: 105, str: 9, dex: 13, vit: 9, armor: 1, damage: [1, 6], xp: 30, sight: 8, ai: "chase", faction: "goblin", morale: 45 },
  goblinArcher: { name: "goblin archer", glyph: "g", hp: 10, speed: 100, str: 8, dex: 15, vit: 8, armor: 1, damage: [1, 6], xp: 38, sight: 10, ai: "ranged", faction: "goblin", morale: 40, range: 7 },
  orc: { name: "orc brute", glyph: "o", hp: 24, speed: 90, str: 15, dex: 9, vit: 14, armor: 2, damage: [2, 7], xp: 65, sight: 7, ai: "chase", faction: "orc", morale: 70 },
  skeleton: { name: "skeleton", glyph: "s", hp: 16, speed: 95, str: 12, dex: 11, vit: 10, armor: 2, damage: [1, 8], xp: 55, sight: 8, ai: "chase", faction: "undead", morale: 100, undead: true },
  zombie: { name: "zombie", glyph: "z", hp: 30, speed: 65, str: 14, dex: 6, vit: 15, armor: 1, damage: [2, 6], xp: 60, sight: 6, ai: "chase", faction: "undead", morale: 100, undead: true },
  spider: { name: "venom spider", glyph: "x", hp: 14, speed: 125, str: 10, dex: 16, vit: 9, armor: 1, damage: [1, 5], xp: 50, sight: 7, ai: "chase", faction: "beast", morale: 55, venom: 0.35 },
  slime: { name: "green slime", glyph: "j", hp: 20, speed: 70, str: 11, dex: 7, vit: 13, armor: 0, damage: [1, 6], xp: 45, sight: 5, ai: "wander", faction: "ooze", morale: 80, acid: 0.3 },
  cultist: { name: "paw cultist", glyph: "c", hp: 18, speed: 100, str: 10, dex: 12, vit: 10, armor: 1, damage: [1, 6], xp: 80, sight: 9, ai: "ranged", faction: "cult", morale: 65, range: 6, caster: true },
  knight: { name: "fallen knight", glyph: "k", hp: 42, speed: 95, str: 16, dex: 11, vit: 15, armor: 5, damage: [3, 10], xp: 160, sight: 8, ai: "chase", faction: "undead", morale: 90, undead: true },
  troll: { name: "cave troll", glyph: "T", hp: 65, speed: 85, str: 19, dex: 8, vit: 18, armor: 3, damage: [4, 12], xp: 280, sight: 7, ai: "chase", faction: "troll", morale: 75, regen: 2 },
  wraith: { name: "wraith", glyph: "W", hp: 34, speed: 120, str: 13, dex: 17, vit: 11, armor: 2, damage: [2, 9], xp: 240, sight: 10, ai: "chase", faction: "undead", morale: 100, undead: true, flying: true },
  dragonWhelp: { name: "dragon whelp", glyph: "d", hp: 55, speed: 110, str: 17, dex: 13, vit: 16, armor: 4, damage: [3, 11], xp: 420, sight: 11, ai: "ranged", faction: "dragon", morale: 85, range: 5, flying: true },
  mimic: { name: "mimic", glyph: "m", hp: 28, speed: 80, str: 14, dex: 10, vit: 13, armor: 3, damage: [2, 9], xp: 130, sight: 6, ai: "guard", faction: "ooze", morale: 90 },
  shaman: { name: "goblin shaman", glyph: "g", hp: 16, speed: 100, str: 8, dex: 12, vit: 10, armor: 1, damage: [1, 5], xp: 95, sight: 9, ai: "ranged", faction: "goblin", morale: 55, range: 6, caster: true },
});
export function monsterKeysForDepth(depth) {
  const table = [
    [1, ["rat", "bat", "goblin"]],
    [2, ["goblin", "goblinArcher", "spider", "slime"]],
    [3, ["orc", "skeleton", "spider", "shaman"]],
    [4, ["zombie", "cultist", "mimic", "orc"]],
    [5, ["knight", "wraith", "troll", "cultist"]],
    [7, ["dragonWhelp", "troll", "wraith", "knight"]],
  ];
  let chosen = table[0][1];
  for (const [minDepth, keys] of table) {
    if (depth >= minDepth) chosen = keys;
  }
  return [...chosen];
}
export function createActor(options = {}) {
  const level = options.level ?? 1;
  const stats = baseStats(options.stats);
  const maxHp = options.maxHp ?? deriveMaxHp(stats, level, options.classHp ?? 10);
  const maxMp = options.maxMp ?? deriveMaxMp(stats, level, options.classMp ?? 5);
  return {
    id: options.id ?? allocateId(options.kind === "player" ? "player" : "e"),
    kind: options.kind ?? "monster",
    defId: options.defId ?? null,
    name: options.name ?? "nameless",
    glyph: options.glyph ?? "?",
    x: options.x ?? 0,
    y: options.y ?? 0,
    level,
    xp: options.xp ?? 0,
    xpValue: options.xpValue ?? 0,
    hp: options.hp ?? maxHp,
    maxHp,
    mp: options.mp ?? maxMp,
    maxMp,
    stats,
    baseArmor: options.baseArmor ?? options.armor ?? 0,
    damageRange: options.damageRange ?? [1, 4],
    speed: options.speed ?? 100,
    energy: options.energy ?? 0,
    faction: options.faction ?? "neutral",
    ai: options.ai ?? "wander",
    sight: options.sight ?? 8,
    range: options.range ?? 1,
    morale: options.morale ?? 60,
    alive: options.alive ?? true,
    effects: options.effects ?? [],
    resistances: options.resistances ?? {},
    vulnerabilities: options.vulnerabilities ?? {},
    equipment: options.equipment ?? {},
    gold: options.gold ?? 0,
    lastSeen: options.lastSeen ?? null,
    home: options.home ?? null,
    state: options.state ?? "idle",
    alerted: options.alerted ?? false,
    flying: options.flying ?? false,
    undead: options.undead ?? false,
    venom: options.venom ?? 0,
    regen: options.regen ?? 0,
    caster: options.caster ?? false,
    perks: options.perks ?? [],
    classId: options.classId ?? null,
  };
}
export function createPlayer(options = {}) {
  return createActor({
    kind: "player",
    id: options.id ?? "player",
    name: options.name ?? "Osaka",
    glyph: "@",
    faction: "player",
    ai: "player",
    sight: 9,
    stats: { str: 12, dex: 13, int: 12, vit: 12, wis: 11, cha: 10, ...(options.stats ?? {}) },
    classHp: 12,
    classMp: 6,
    ...options,
  });
}
export function createMonster(defId, rng, options = {}) {
  const def = MONSTER_DEFS[defId];
  if (!def) throw new RangeError(`unknown monster: ${defId}`);
  const depth = options.depth ?? 1;
  const scale = 1 + Math.max(0, depth - 1) * 0.12;
  const hp = Math.max(1, Math.round(def.hp * scale * rng.float(0.85, 1.2)));
  return createActor({
    kind: "monster",
    defId,
    name: def.name,
    glyph: def.glyph,
    x: options.x ?? 0,
    y: options.y ?? 0,
    level: Math.max(1, depth + rng.int(-1, 1)),
    xpValue: Math.round(def.xp * scale),
    maxHp: hp,
    hp,
    maxMp: def.caster ? 12 + depth * 3 : 0,
    stats: {
      str: def.str, dex: def.dex, int: def.caster ? 14 : 8,
      vit: def.vit, wis: 10, cha: 8,
    },
    baseArmor: def.armor,
    damageRange: [...def.damage],
    speed: def.speed + rng.int(-5, 5),
    faction: def.faction,
    ai: def.ai,
    sight: def.sight,
    range: def.range ?? 1,
    morale: def.morale,
    flying: def.flying ?? false,
    undead: def.undead ?? false,
    venom: def.venom ?? 0,
    regen: def.regen ?? 0,
    caster: def.caster ?? false,
    home: options.x !== undefined ? { x: options.x, y: options.y } : null,
    resistances: def.undead ? { poison: 1, necrotic: 0.5 } : {},
    vulnerabilities: def.undead ? { holy: 0.5 } : {},
  });
}
export function isAlive(actor) {
  return actor.alive !== false && actor.hp > 0;
}
export function healthFraction(actor) {
  return actor.maxHp > 0 ? clamp(actor.hp / actor.maxHp, 0, 1) : 0;
}
export function heal(actor, amount) {
  if (!isAlive(actor) || amount <= 0) return 0;
  const before = actor.hp;
  actor.hp = Math.min(actor.maxHp, actor.hp + Math.floor(amount));
  return actor.hp - before;
}
export function restoreMp(actor, amount) {
  const before = actor.mp;
  actor.mp = Math.min(actor.maxMp, actor.mp + Math.floor(amount));
  return actor.mp - before;
}
export function spendMp(actor, amount) {
  if (actor.mp < amount) return false;
  actor.mp -= amount;
  return true;
}
export function applyRawDamage(actor, amount) {
  const dealt = Math.max(0, Math.floor(amount));
  actor.hp -= dealt;
  if (actor.hp <= 0) {
    actor.hp = 0;
    actor.alive = false;
    actor.state = "dead";
  }
  return dealt;
}
export function factionRelation(a, b) {
  if (a === b) return "ally";
  if (a === "player" && b !== "player") return "hostile";
  if (b === "player" && a !== "player") return "hostile";
  const hostilePairs = [
    ["goblin", "orc"], ["cult", "undead"], ["beast", "goblin"],
    ["dragon", "troll"], ["orc", "undead"],
  ];
  for (const [left, right] of hostilePairs) {
    if ((a === left && b === right) || (a === right && b === left)) return "hostile";
  }
  if (a === "neutral" || b === "neutral") return "neutral";
  return "neutral";
}
export function areHostile(a, b) {
  const factionA = typeof a === "string" ? a : a.faction;
  const factionB = typeof b === "string" ? b : b.faction;
  return factionRelation(factionA, factionB) === "hostile";
}
export function actorAt(actors, x, y) {
  return actors.find((actor) => isAlive(actor) && actor.x === x && actor.y === y) ?? null;
}
export function occupiedSet(actors, exceptId = null) {
  const occupied = new Set();
  for (const actor of actors) {
    if (isAlive(actor) && actor.id !== exceptId) occupied.add(`${actor.x},${actor.y}`);
  }
  return occupied;
}
export function moveActor(actor, x, y) {
  actor.x = x;
  actor.y = y;
  return actor;
}
export function describeActor(actor) {
  const health = healthFraction(actor);
  const label = health > 0.75 ? "unhurt" : health > 0.5 ? "wounded" : health > 0.25 ? "badly wounded" : "near death";
  return `${actor.name} (lvl ${actor.level}, ${label}, ${actor.hp}/${actor.maxHp} hp)`;
}
export function serializeActor(actor) {
  return JSON.parse(JSON.stringify(actor));
}
export function deserializeActor(data) {
  const actor = createActor({ ...data, stats: { ...data.stats } });
  Object.assign(actor, data);
  actor.stats = { ...baseStats(), ...data.stats };
  actor.effects = data.effects ?? [];
  actor.equipment = data.equipment ?? {};
  return actor;
}
