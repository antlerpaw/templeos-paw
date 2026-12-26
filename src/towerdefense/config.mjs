export const TICK_SECONDS = 0.1;
export const DEFAULT_CONFIG = {
  width: 20,
  height: 14,
  spawn: { x: 0, y: 7 },
  exit: { x: 19, y: 7 },
  startingGold: 420,
  startingLives: 20,
  interestRate: 0.08,
  interestCap: 60,
  sellRefundRate: 0.7,
  waveClearBase: 18,
  waveClearPerWave: 2,
  bountyMultiplier: 1,
  hpScalePerWave: 0.16,
  speedScalePerWave: 0.004,
  maxWaves: 50,
  obstacles: [
    { x: 5, y: 3 }, { x: 5, y: 4 }, { x: 5, y: 10 }, { x: 5, y: 11 },
    { x: 10, y: 2 }, { x: 10, y: 3 }, { x: 10, y: 11 }, { x: 10, y: 12 },
    { x: 14, y: 5 }, { x: 14, y: 9 }, { x: 8, y: 7 }, { x: 12, y: 7 },
  ],
  highGround: [
    { x: 4, y: 6 }, { x: 4, y: 8 }, { x: 9, y: 6 }, { x: 9, y: 8 },
    { x: 13, y: 6 }, { x: 13, y: 8 }, { x: 16, y: 6 }, { x: 16, y: 8 },
  ],
};
function branch(name, tiers) {
  return { name, tiers };
}
function tier(cost, mods, label) {
  return { cost, mods, label };
}
export const TOWER_TYPES = {
  arrow: {
    name: "Arrow Tower", glyph: "A", cost: 50, range: 3.2, damage: 14,
    fireInterval: 5, projectileSpeed: 14, splash: 0, chain: 0,
    slowFactor: 0, slowTicks: 0, dotDps: 0, dotTicks: 0, stunTicks: 0,
    critChance: 0.1, critMultiplier: 2, pierce: 0, description: "Fast cheap arrows",
    branches: [
      branch("Rapid", [tier(40, { fireIntervalMul: 0.8 }, "Swift strings"), tier(70, { fireIntervalMul: 0.75, damageMul: 1.15 }, "Double nock"), tier(130, { fireIntervalMul: 0.7, critChanceAdd: 0.15 }, "Arrow storm")]),
      branch("Power", [tier(45, { damageMul: 1.4 }, "Heavy heads"), tier(80, { damageMul: 1.5, rangeAdd: 0.3 }, "Longbow"), tier(150, { damageMul: 1.8, pierceAdd: 1 }, "Piercing bolts")]),
      branch("Ranger", [tier(40, { rangeAdd: 0.7 }, "Watch post"), tier(75, { rangeAdd: 0.7, critChanceAdd: 0.1 }, "Eagle eye"), tier(140, { rangeAdd: 0.9, damageMul: 1.3 }, "Sky marksman")]),
    ],
  },
  cannon: {
    name: "Cannon Tower", glyph: "C", cost: 110, range: 3.0, damage: 42,
    fireInterval: 16, projectileSpeed: 9, splash: 1.1, chain: 0,
    slowFactor: 0, slowTicks: 0, dotDps: 0, dotTicks: 0, stunTicks: 0,
    critChance: 0.05, critMultiplier: 1.8, pierce: 0, description: "Splash cannonballs",
    branches: [
      branch("Blast", [tier(80, { splashAdd: 0.4 }, "Bigger shells"), tier(140, { splashAdd: 0.5, damageMul: 1.25 }, "Shrapnel"), tier(240, { splashAdd: 0.7, damageMul: 1.4 }, "Cluster bomb")]),
      branch("Caliber", [tier(85, { damageMul: 1.5 }, "Heavy caliber"), tier(150, { damageMul: 1.6 }, "Siege bore"), tier(260, { damageMul: 1.9, stunTicksAdd: 3 }, "Concussive")]),
      branch("Reload", [tier(75, { fireIntervalMul: 0.78 }, "Drilled crew"), tier(130, { fireIntervalMul: 0.75, rangeAdd: 0.3 }, "Autoloader"), tier(230, { fireIntervalMul: 0.7, damageMul: 1.2 }, "Rapid battery")]),
    ],
  },
  frost: {
    name: "Frost Tower", glyph: "F", cost: 80, range: 2.9, damage: 6,
    fireInterval: 8, projectileSpeed: 11, splash: 0.8, chain: 0,
    slowFactor: 0.45, slowTicks: 30, dotDps: 0, dotTicks: 0, stunTicks: 0,
    critChance: 0, critMultiplier: 1.5, pierce: 0, description: "Slows groups",
    branches: [
      branch("Deep chill", [tier(60, { slowFactorAdd: 0.12, slowTicksAdd: 15 }, "Colder"), tier(110, { slowFactorAdd: 0.13, damageMul: 1.5 }, "Permafrost"), tier(200, { slowFactorAdd: 0.15, stunTicksAdd: 8 }, "Absolute zero")]),
      branch("Blizzard", [tier(65, { splashAdd: 0.6 }, "Wide frost"), tier(115, { splashAdd: 0.7, rangeAdd: 0.3 }, "Snowfield"), tier(210, { splashAdd: 0.9, slowTicksAdd: 25 }, "Whiteout")]),
      branch("Shards", [tier(60, { damageMul: 1.9 }, "Ice shards"), tier(110, { damageMul: 1.9, fireIntervalMul: 0.85 }, "Crystal lance"), tier(205, { damageMul: 2.2, critChanceAdd: 0.2 }, "Shatter")]),
    ],
  },
  lightning: {
    name: "Lightning Tower", glyph: "L", cost: 130, range: 3.4, damage: 26,
    fireInterval: 13, projectileSpeed: 30, splash: 0, chain: 3, chainRange: 2.2, chainFalloff: 0.7,
    slowFactor: 0, slowTicks: 0, dotDps: 0, dotTicks: 0, stunTicks: 2,
    critChance: 0.08, critMultiplier: 1.7, pierce: 0, description: "Chains between foes",
    branches: [
      branch("Fork", [tier(95, { chainAdd: 2 }, "Forked arc"), tier(165, { chainAdd: 2, chainRangeAdd: 0.5 }, "Storm web"), tier(290, { chainAdd: 3, damageMul: 1.3 }, "Tempest")]),
      branch("Voltage", [tier(95, { damageMul: 1.5 }, "High voltage"), tier(170, { damageMul: 1.6, stunTicksAdd: 2 }, "Overcharge"), tier(300, { damageMul: 1.9 }, "Plasma arc")]),
      branch("Tempo", [tier(90, { fireIntervalMul: 0.76 }, "Capacitors"), tier(160, { fireIntervalMul: 0.74, rangeAdd: 0.4 }, "Coil array"), tier(285, { fireIntervalMul: 0.7, chainAdd: 1 }, "Tesla rhythm")]),
    ],
  },
  sniper: {
    name: "Sniper Tower", glyph: "S", cost: 120, range: 6.0, damage: 95,
    fireInterval: 28, projectileSpeed: 40, splash: 0, chain: 0,
    slowFactor: 0, slowTicks: 0, dotDps: 0, dotTicks: 0, stunTicks: 0,
    critChance: 0.25, critMultiplier: 2.5, pierce: 0, description: "Huge range, slow shots",
    branches: [
      branch("Deadeye", [tier(90, { damageMul: 1.5 }, "AP rounds"), tier(160, { damageMul: 1.6, critChanceAdd: 0.1 }, "Headhunter"), tier(290, { damageMul: 2.0, critMultiplierAdd: 0.8 }, "Executioner")]),
      branch("Scope", [tier(85, { rangeAdd: 1.2 }, "Long scope"), tier(150, { rangeAdd: 1.3, damageMul: 1.2 }, "Rangefinder"), tier(270, { rangeAdd: 1.6 }, "Orbital spotter")]),
      branch("Semi-auto", [tier(90, { fireIntervalMul: 0.72 }, "Bolt work"), tier(165, { fireIntervalMul: 0.7, damageMul: 1.15 }, "Semi-auto"), tier(295, { fireIntervalMul: 0.66, pierceAdd: 1 }, "Rail marksman")]),
    ],
  },
  poison: {
    name: "Poison Tower", glyph: "P", cost: 90, range: 3.1, damage: 5,
    fireInterval: 9, projectileSpeed: 12, splash: 0.6, chain: 0,
    slowFactor: 0.1, slowTicks: 20, dotDps: 9, dotTicks: 50, stunTicks: 0,
    critChance: 0, critMultiplier: 1.5, pierce: 0, description: "Stacking venom DoT",
    branches: [
      branch("Venom", [tier(65, { dotDpsMul: 1.6 }, "Stronger venom"), tier(120, { dotDpsMul: 1.7, dotTicksAdd: 30 }, "Neurotoxin"), tier(220, { dotDpsMul: 2.0 }, "Widow kiss")]),
      branch("Cloud", [tier(70, { splashAdd: 0.7 }, "Gas cloud"), tier(125, { splashAdd: 0.8, slowFactorAdd: 0.1 }, "Choking fog"), tier(230, { splashAdd: 1.0, dotTicksAdd: 40 }, "Plague mist")]),
      branch("Acid", [tier(65, { damageMul: 2.0, vulnerabilityAdd: 0.1 }, "Acid vials"), tier(120, { damageMul: 2.0, vulnerabilityAdd: 0.12 }, "Corrosion"), tier(225, { damageMul: 2.4, vulnerabilityAdd: 0.15 }, "Melt armor")]),
    ],
  },
  mortar: {
    name: "Mortar Tower", glyph: "M", cost: 150, range: 5.2, minRange: 1.6, damage: 70,
    fireInterval: 34, projectileSpeed: 7, splash: 1.6, chain: 0,
    slowFactor: 0, slowTicks: 0, dotDps: 0, dotTicks: 0, stunTicks: 0,
    critChance: 0.05, critMultiplier: 1.8, pierce: 0, arcing: true, description: "Arcing area shells, dead zone",
    branches: [
      branch("Payload", [tier(110, { damageMul: 1.5, splashAdd: 0.3 }, "Heavy payload"), tier(195, { damageMul: 1.6, splashAdd: 0.4 }, "Thermobaric"), tier(350, { damageMul: 1.9, splashAdd: 0.6 }, "Doomsday shell")]),
      branch("Barrage", [tier(105, { fireIntervalMul: 0.74 }, "Fast tubes"), tier(190, { fireIntervalMul: 0.72, damageMul: 1.15 }, "Twin mortar"), tier(340, { fireIntervalMul: 0.68 }, "Artillery park")]),
      branch("Fire control", [tier(100, { rangeAdd: 1.0, minRangeMul: 0.7 }, "Spotters"), tier(185, { rangeAdd: 1.1, damageMul: 1.2 }, "Laser guided"), tier(330, { rangeAdd: 1.3, critChanceAdd: 0.15 }, "Precision strike")]),
    ],
  },
  tesla: {
    name: "Tesla Tower", glyph: "T", cost: 170, range: 3.6, damage: 34,
    fireInterval: 18, projectileSpeed: 34, splash: 0, chain: 5, chainRange: 2.6, chainFalloff: 0.82,
    slowFactor: 0.15, slowTicks: 12, dotDps: 0, dotTicks: 0, stunTicks: 4,
    critChance: 0.1, critMultiplier: 1.8, pierce: 0, description: "Long chain, brief stun",
    branches: [
      branch("Coils", [tier(125, { chainAdd: 3 }, "Extra coils"), tier(220, { chainAdd: 3, chainRangeAdd: 0.6 }, "Resonance"), tier(390, { chainAdd: 4, chainFalloffAdd: 0.08 }, "World coil")]),
      branch("Discharge", [tier(125, { damageMul: 1.5 }, "Capacitor bank"), tier(225, { damageMul: 1.6, stunTicksAdd: 3 }, "Arc flash"), tier(400, { damageMul: 1.9, stunTicksAdd: 4 }, "Judgment")]),
      branch("Field", [tier(120, { rangeAdd: 0.7, slowFactorAdd: 0.1 }, "Static field"), tier(215, { rangeAdd: 0.7, slowTicksAdd: 15 }, "Ionized air"), tier(385, { rangeAdd: 0.9, fireIntervalMul: 0.8 }, "Storm anchor")]),
    ],
  },
};
export const ENEMY_TYPES = {
  grunt: { name: "Grunt", glyph: "g", hp: 62, speed: 0.055, bounty: 7, leak: 1, armor: 0, regen: 0, flying: false, shield: 0 },
  runner: { name: "Runner", glyph: "r", hp: 42, speed: 0.105, bounty: 8, leak: 1, armor: 0, regen: 0, flying: false, shield: 0 },
  swarm: { name: "Swarmling", glyph: "s", hp: 24, speed: 0.075, bounty: 4, leak: 1, armor: 0, regen: 0, flying: false, shield: 0 },
  tank: { name: "Tank", glyph: "K", hp: 330, speed: 0.034, bounty: 22, leak: 3, armor: 3, regen: 0, flying: false, shield: 0 },
  armored: { name: "Armored", glyph: "a", hp: 170, speed: 0.045, bounty: 16, leak: 2, armor: 6, regen: 0, flying: false, shield: 0 },
  shielded: { name: "Shielded", glyph: "h", hp: 120, speed: 0.05, bounty: 17, leak: 2, armor: 1, regen: 0, flying: false, shield: 90 },
  regen: { name: "Regenerator", glyph: "e", hp: 150, speed: 0.05, bounty: 18, leak: 2, armor: 1, regen: 2.2, flying: false, shield: 0 },
  flyer: { name: "Flyer", glyph: "v", hp: 85, speed: 0.085, bounty: 14, leak: 1, armor: 0, regen: 0, flying: true, shield: 0 },
  splitter: { name: "Splitter", glyph: "x", hp: 130, speed: 0.052, bounty: 15, leak: 2, armor: 1, regen: 0, flying: false, shield: 0, splitsInto: "swarm", splitCount: 3 },
  healer: { name: "Healer", glyph: "+", hp: 110, speed: 0.05, bounty: 20, leak: 2, armor: 0, regen: 0, flying: false, shield: 0, healAura: 1.6, healRadius: 1.8 },
  brute: { name: "Brute", glyph: "B", hp: 620, speed: 0.03, bounty: 38, leak: 5, armor: 4, regen: 0.5, flying: false, shield: 0 },
  ghost: { name: "Ghost", glyph: "o", hp: 95, speed: 0.07, bounty: 18, leak: 2, armor: 0, regen: 0, flying: false, shield: 40, slowResist: 0.6 },
  miniboss: { name: "Miniboss", glyph: "N", hp: 2400, speed: 0.028, bounty: 220, leak: 10, armor: 5, regen: 1, flying: false, shield: 300, boss: true },
  boss: { name: "Boss", glyph: "Ω", hp: 7200, speed: 0.024, bounty: 650, leak: 20, armor: 8, regen: 2, flying: false, shield: 900, boss: true },
  finalboss: { name: "Final Boss", glyph: "☠", hp: 22000, speed: 0.02, bounty: 2000, leak: 999, armor: 12, regen: 4, flying: false, shield: 2500, boss: true },
};
export const ABILITY_DEFS = {
  meteor: { name: "Meteor", cooldown: 450, radius: 2.4, damage: 420, description: "Area blast at target cell" },
  freeze: { name: "Deep Freeze", cooldown: 700, stunTicks: 45, slowFactor: 0.7, slowTicks: 90, description: "Stun and slow all enemies" },
  goldRush: { name: "Gold Rush", cooldown: 600, duration: 300, bountyMultiplier: 2.5, instantGold: 60, description: "Bonus bounty for a while" },
  overcharge: { name: "Overcharge", cooldown: 650, duration: 200, fireRateMultiplier: 1.8, description: "Towers fire faster" },
};
export const TARGETING_MODES = ["first", "strong", "close", "weak", "last"];
export function mergeConfig(overrides = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...overrides };
  cfg.spawn = { ...DEFAULT_CONFIG.spawn, ...(overrides.spawn || {}) };
  cfg.exit = { ...DEFAULT_CONFIG.exit, ...(overrides.exit || {}) };
  cfg.obstacles = (overrides.obstacles || DEFAULT_CONFIG.obstacles).map((o) => ({ ...o }));
  cfg.highGround = (overrides.highGround || DEFAULT_CONFIG.highGround).map((o) => ({ ...o }));
  return cfg;
}
export function validateConfig(cfg) {
  const errors = [];
  if (cfg.width < 5 || cfg.height < 5) errors.push("grid too small");
  if (cfg.spawn.x === cfg.exit.x && cfg.spawn.y === cfg.exit.y) errors.push("spawn equals exit");
  for (const p of [cfg.spawn, cfg.exit]) {
    if (p.x < 0 || p.y < 0 || p.x >= cfg.width || p.y >= cfg.height) errors.push("endpoint out of bounds");
  }
  if (cfg.startingGold < 0) errors.push("negative gold");
  if (cfg.startingLives <= 0) errors.push("lives must be positive");
  if (cfg.sellRefundRate < 0 || cfg.sellRefundRate > 1) errors.push("refund rate out of range");
  return errors;
}
export function towerCost(type) {
  const def = TOWER_TYPES[type];
  if (!def) throw new Error("unknown tower " + type);
  return def.cost;
}
export function enemyDef(type) {
  const def = ENEMY_TYPES[type];
  if (!def) throw new Error("unknown enemy " + type);
  return def;
}
