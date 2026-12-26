import { TileMap, Camera } from "../graphics/tilemap.mjs";
import { BitmapFont } from "../graphics/font.mjs";
import { fillCircle, fillRect, drawLine, drawRoundedRect, drawStar } from "../graphics/primitives.mjs";
import { GameRng, checksumString, drawBar, drawCloud, drawSataAndagi, drawPaw, drawStamp, SfxBank } from "./core.mjs";
import { FxSystem, drawSkyWithClouds } from "./particles-fx.mjs";

export const TILE = Object.freeze({
  GRASS: 0, PATH: 1, TREE: 2, WATER: 3, WALL: 4, ROOF: 5, FLOWER: 6, STONE: 7,
  SAND: 8, BRIDGE: 9, PORTAL: 10, SIGN: 11, FENCE: 12, CRYSTAL: 13, RUIN: 14,
});
const TILE_FOR_CHAR = {
  ".": TILE.GRASS, ",": TILE.PATH, "#": TILE.TREE, "~": TILE.WATER, H: TILE.WALL,
  R: TILE.ROOF, f: TILE.FLOWER, o: TILE.STONE, s: TILE.SAND, "=": TILE.BRIDGE,
  ">": TILE.PORTAL, "<": TILE.PORTAL, "!": TILE.SIGN, F: TILE.FENCE, C: TILE.CRYSTAL, U: TILE.RUIN,
};
export const SOLID_TILES = Object.freeze([TILE.TREE, TILE.WATER, TILE.WALL, TILE.ROOF, TILE.SIGN, TILE.FENCE, TILE.CRYSTAL, TILE.RUIN]);

export const ITEMS = Object.freeze({
  sata: { name: "Sata Andagi", kind: "food", price: 18, heal: 30, description: "warm, round, perfect" },
  milk: { name: "Warm Milk", kind: "food", price: 24, heal: 45, mana: 10, description: "sleepy cloud flavor" },
  herb: { name: "Paw Herb", kind: "food", price: 12, heal: 18, cure: true, description: "smells like rain" },
  ether: { name: "Star Ether", kind: "food", price: 40, mana: 35, description: "tiny bottled sky" },
  letter: { name: "Sealed Letter", kind: "quest", price: 0, description: "for the baker, probably" },
  crystalShard: { name: "Crystal Shard", kind: "quest", price: 90, description: "hums a small song" },
  slimeGel: { name: "Slime Gel", kind: "material", price: 22, description: "jiggly and proud" },
  woodenSword: { name: "Wooden Sword", kind: "weapon", price: 60, atk: 4, description: "practice makes pawfect" },
  pawBlade: { name: "Paw Blade", kind: "weapon", price: 240, atk: 11, luck: 2, description: "five tiny points of justice" },
  cloudStaff: { name: "Cloud Staff", kind: "weapon", price: 320, atk: 8, mana: 18, description: "forecast: sparkles" },
  clothArmor: { name: "Cloth Armor", kind: "armor", price: 55, def: 3, description: "soft but brave" },
  mochiArmor: { name: "Mochi Armor", kind: "armor", price: 260, def: 9, hp: 20, description: "squish absorbs everything" },
  luckyCharm: { name: "Lucky Paw Charm", kind: "charm", price: 150, luck: 6, spd: 1, description: "always lands on its feet" },
  speedBoots: { name: "Zoomie Boots", kind: "charm", price: 190, spd: 4, description: "for very important zoomies" },
});
export const SKILLS = Object.freeze({
  pawSwipe: { name: "Paw Swipe", mp: 4, power: 1.35, target: "enemy", description: "a polite but firm swipe" },
  sataToss: { name: "Sata Toss", mp: 7, power: 1.8, target: "enemy", description: "too delicious to dodge" },
  cloudHeal: { name: "Cloud Heal", mp: 8, power: 0, target: "self", heal: 42, description: "a nap in miniature" },
  starRain: { name: "Star Rain", mp: 14, power: 1.15, target: "allEnemies", description: "the sky says hello" },
  bubbleShield: { name: "Bubble Shield", mp: 6, power: 0, target: "self", shield: 34, description: "pop-resistant, mostly" },
});
export const ENEMY_KINDS = Object.freeze({
  slime: { name: "Pudding Slime", hp: 34, atk: 8, def: 1, spd: 4, exp: 22, gold: 14, color: 10, loot: "slimeGel", lootChance: [1, 2] },
  lemon: { name: "Sour Lemon", hp: 28, atk: 11, def: 0, spd: 7, exp: 30, gold: 19, color: 14, loot: "herb", lootChance: [1, 3] },
  cloud: { name: "Grumpy Cloud", hp: 52, atk: 13, def: 3, spd: 5, exp: 48, gold: 31, color: 11, loot: "ether", lootChance: [1, 4] },
  crystalGolem: { name: "Crystal Golem", hp: 120, atk: 18, def: 7, spd: 3, exp: 130, gold: 120, color: 13, loot: "crystalShard", lootChance: [1, 1], boss: true },
});
export const QUESTS = Object.freeze({
  sataForElder: {
    name: "Sata for Elder Momo",
    giver: "elder",
    objective: { type: "collect", item: "sata", count: 3 },
    reward: { gold: 70, exp: 35, item: "luckyCharm" },
    intro: "my knees forecast rain... and sata. bring me three?",
    progress: "the sata... can you hear them calling?",
    complete: "warm! round! perfect! take this lucky charm.",
  },
  slimeCleanup: {
    name: "Pudding Problem",
    giver: "guard",
    objective: { type: "defeat", enemy: "slime", count: 3 },
    reward: { gold: 90, exp: 55, item: "pawBlade" },
    intro: "the pudding slimes ate the fence again. three of them!",
    progress: "still jiggling out there...",
    complete: "the fence is safe. this blade has your name on it.",
  },
  letterDelivery: {
    name: "A Letter, Probably",
    giver: "elder",
    objective: { type: "deliver", item: "letter", npc: "baker" },
    reward: { gold: 45, exp: 30, item: "sata" },
    intro: "take this letter to the baker. do not read it. it is boring.",
    progress: "the baker is by the shop, humming.",
    complete: "oh! a recipe for bigger sata. wonderful.",
  },
  crystalSong: {
    name: "The Crystal Song",
    giver: "sage",
    objective: { type: "defeat", enemy: "crystalGolem", count: 1 },
    reward: { gold: 300, exp: 160, item: "cloudStaff" },
    intro: "the golem guards the singing crystal. be gentle, be brave.",
    progress: "the ruins hum beyond the bridge...",
    complete: "the song is free again. the staff chose you.",
  },
});

export const RPG_AREAS = Object.freeze({
  village: {
    name: "Andagi Village",
    rows: [
      "####################",
      "#....ff....,,......#",
      "#.RRRR.....HHH.....#",
      "#.RHHH..f..H!H..f..#",
      "#.....,,,,,,,,,....#",
      "#..f.,...,,...,.f..#",
      "#....,.......,.....#",
      "#.FFF,.......,FFF..#",
      "#....,,,,,,,,,.....#",
      "#..o....f....o.....#",
      "#......~~~~~~......#",
      "#..f...=~~~~=...f..#",
      "#......~~~~~~......#",
      "#....ff....,,....>.#",
      "#.........,,.......#",
      "####################",
    ],
    npcs: [
      { id: "elder", name: "Elder Momo", x: 9, y: 5, color: 13, role: "elder" },
      { id: "baker", name: "Baker Hana", x: 13, y: 4, color: 14, role: "shop" },
      { id: "guard", name: "Guard Piko", x: 5, y: 8, color: 11, role: "guard" },
      { id: "kid", name: "Kid Sora", x: 14, y: 8, color: 10, role: "kid" },
      { id: "innkeeper", name: "Innkeeper Yuki", x: 3, y: 5, color: 15, role: "inn" },
    ],
    enemies: [
      { kind: "slime", x: 16, y: 13 },
      { kind: "slime", x: 3, y: 13 },
    ],
    pickups: [
      { item: "sata", x: 2, y: 1 },
      { item: "sata", x: 17, y: 5 },
      { item: "herb", x: 6, y: 13 },
    ],
    portals: [{ x: 18, y: 13, to: "forest", tx: 1, ty: 13 }],
    spawn: { x: 9, y: 8 },
  },
  forest: {
    name: "Sleepy Forest Ruins",
    rows: [
      "######################",
      "#....#......C....UU..#",
      "#.f..#..f.......U..U.#",
      "#....#.....o....UU...#",
      "#.####.#####.........#",
      "#......#...#..C......#",
      "#..o...#...#####.###.#",
      "#......#.......#...#.#",
      "#.######.#####.#.#.#.#",
      "#......#.....#.#...#.#",
      "#..f...#####.#.#####.#",
      "#......#...#.#.....#.#",
      "#.####.#.#.#.#####.#.#",
      "#<.....#.#...#...#...#",
      "#..f.......f...o.....#",
      "######################",
    ],
    npcs: [
      { id: "sage", name: "Sage Kumo", x: 10, y: 9, color: 5, role: "sage" },
      { id: "wanderer", name: "Wanderer Rin", x: 3, y: 14, color: 12, role: "wanderer" },
    ],
    enemies: [
      { kind: "slime", x: 7, y: 10 },
      { kind: "lemon", x: 15, y: 5 },
      { kind: "cloud", x: 18, y: 9 },
      { kind: "crystalGolem", x: 17, y: 3 },
    ],
    pickups: [
      { item: "sata", x: 2, y: 14 },
      { item: "ether", x: 12, y: 1 },
      { item: "crystalShard", x: 15, y: 1 },
    ],
    portals: [{ x: 1, y: 13, to: "village", tx: 17, ty: 13 }],
    spawn: { x: 2, y: 13 },
  },
});

const DIALOGS = {
  kid: [
    { text: "i counted the clouds today. there were... many.", choices: [{ label: "how many?", next: 1 }, { label: "bye", end: true }] },
    { text: "i lost count at sata. that is a number, probably.", choices: [{ label: "it is now", end: true, effect: "kidLaugh" }] },
  ],
  wanderer: [
    { text: "the forest dreams in green. step softly.", choices: [{ label: "any advice?", next: 1 }, { label: "bye", end: true }] },
    { text: "lemons fear kindness. slimes fear fences. golems fear songs.", choices: [{ label: "noted", end: true }] },
  ],
  innkeeper: [
    { text: "a bed, warm milk, and no alarm clocks. 20 gold?", choices: [{ label: "rest (20g)", end: true, effect: "rest" }, { label: "not yet", end: true }] },
  ],
  baker: [
    { text: "fresh sata! still warm from the cloud oven.", choices: [{ label: "shop", end: true, effect: "shop" }, { label: "just smelling", end: true }] },
  ],
};

export function expForLevel(level) {
  return Math.floor(40 * Math.pow(level, 1.55)) + level * 25;
}
export function statsForLevel(level) {
  return {
    maxHp: 72 + (level - 1) * 16,
    maxMp: 26 + (level - 1) * 6,
    atk: 11 + (level - 1) * 3,
    def: 4 + (level - 1) * 2,
    spd: 7 + Math.floor((level - 1) / 2),
    luck: 5 + Math.floor((level - 1) / 3),
  };
}

export class RpgGame {
  constructor({ seed = 777, fx = null, sfx = null } = {}) {
    this.seed = seed >>> 0 || 1;
    this.rng = new GameRng(this.seed);
    this.fx = fx || new FxSystem({ seed: this.seed ^ 0x77aa });
    this.sfx = sfx || new SfxBank();
    this.font = new BitmapFont();
    this.tileSize = 24;
    this.day = 1;
    this.steps = 0;
    this.timeOfDay = 0.32;
    this.gold = 85;
    this.areaId = "village";
    this.areas = {};
    for (const [id, definition] of Object.entries(RPG_AREAS)) this.areas[id] = this.buildArea(id, definition);
    const spawn = RPG_AREAS.village.spawn;
    this.player = {
      name: "Osaka",
      tx: spawn.x,
      ty: spawn.y,
      px: spawn.x * this.tileSize,
      py: spawn.y * this.tileSize,
      facing: "down",
      level: 1,
      exp: 0,
      hp: statsForLevel(1).maxHp,
      mp: statsForLevel(1).maxMp,
      shield: 0,
      poisonTurns: 0,
      inventory: { sata: 2, herb: 1, woodenSword: 1, clothArmor: 1 },
      equipment: { weapon: "woodenSword", armor: "clothArmor", charm: null },
      skills: ["pawSwipe", "cloudHeal"],
    };
    this.companion = { name: "Mochi", hp: 46, maxHp: 46, atk: 8, def: 3, spd: 9, alive: true };
    this.quests = {};
    for (const id of Object.keys(QUESTS)) this.quests[id] = { state: "available", progress: 0 };
    this.shopStock = { sata: 12, milk: 6, herb: 8, ether: 4, woodenSword: 2, clothArmor: 2, pawBlade: 1, mochiArmor: 1, luckyCharm: 1, speedBoots: 1, cloudStaff: 1 };
    this.dialog = null;
    this.battle = null;
    this.shopOpen = false;
    this.log = ["welcome to Andagi Village..."];
    this.defeatedCounts = {};
    this.visitedAreas = new Set(["village"]);
    this.flags = {};
  }
  buildArea(id, definition) {
    const map = TileMap.fromRows(definition.rows, TILE_FOR_CHAR, this.tileSize);
    map.markSolid(SOLID_TILES);
    map.name = definition.name;
    return {
      id,
      name: definition.name,
      map,
      npcs: definition.npcs.map((npc) => ({ ...npc, homeX: npc.x, homeY: npc.y, wanderTimer: this.rng.rangeFloat(1, 4) })),
      enemies: definition.enemies.map((enemy, index) => ({
        id: `${id}-enemy-${index}`,
        kind: enemy.kind,
        tx: enemy.x,
        ty: enemy.y,
        homeX: enemy.x,
        homeY: enemy.y,
        alive: true,
        wanderTimer: this.rng.rangeFloat(0.6, 2.4),
        respawnSteps: 0,
      })),
      pickups: definition.pickups.map((pickup, index) => ({ id: `${id}-pickup-${index}`, ...pickup, taken: false })),
      portals: definition.portals.map((portal) => ({ ...portal })),
    };
  }
  get area() {
    return this.areas[this.areaId];
  }
  say(text) {
    this.log.push(String(text));
    if (this.log.length > 30) this.log.shift();
    return text;
  }
  derivedStats() {
    const base = statsForLevel(this.player.level);
    const result = { ...base };
    for (const slot of ["weapon", "armor", "charm"]) {
      const itemId = this.player.equipment[slot];
      if (!itemId) continue;
      const item = ITEMS[itemId];
      result.maxHp += item.hp || 0;
      result.maxMp += item.mana || 0;
      result.atk += item.atk || 0;
      result.def += item.def || 0;
      result.spd += item.spd || 0;
      result.luck += item.luck || 0;
    }
    return result;
  }
  itemCount(itemId) {
    return this.player.inventory[itemId] || 0;
  }
  addItem(itemId, count = 1) {
    if (!ITEMS[itemId]) throw new RangeError(`unknown item: ${itemId}`);
    this.player.inventory[itemId] = this.itemCount(itemId) + count;
    this.refreshQuestProgress();
    return this.player.inventory[itemId];
  }
  removeItem(itemId, count = 1) {
    if (this.itemCount(itemId) < count) return false;
    this.player.inventory[itemId] -= count;
    if (this.player.inventory[itemId] <= 0) delete this.player.inventory[itemId];
    return true;
  }
  inventoryList() {
    return Object.entries(this.player.inventory)
      .filter(([, count]) => count > 0)
      .map(([id, count]) => ({ id, count, ...ITEMS[id], equipped: Object.values(this.player.equipment).includes(id) }))
      .sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
  }
  equip(itemId) {
    const item = ITEMS[itemId];
    if (!item || this.itemCount(itemId) <= 0) return { ok: false, reason: "not owned" };
    if (!["weapon", "armor", "charm"].includes(item.kind)) return { ok: false, reason: "not equipment" };
    const before = this.derivedStats();
    this.player.equipment[item.kind] = itemId;
    const after = this.derivedStats();
    this.player.hp = Math.min(after.maxHp, this.player.hp + Math.max(0, after.maxHp - before.maxHp));
    this.player.mp = Math.min(after.maxMp, this.player.mp + Math.max(0, after.maxMp - before.maxMp));
    this.say(`equipped ${item.name}.`);
    this.sfx.schedule("select");
    return { ok: true, slot: item.kind, stats: after };
  }
  useItem(itemId, target = "player") {
    const item = ITEMS[itemId];
    if (!item || this.itemCount(itemId) <= 0) return { ok: false, reason: "not owned" };
    if (["weapon", "armor", "charm"].includes(item.kind)) return this.equip(itemId);
    if (item.kind !== "food") return { ok: false, reason: "cannot use that here" };
    const stats = this.derivedStats();
    if (target === "companion") {
      if (!this.companion.alive && !(item.heal > 0)) return { ok: false, reason: "Mochi is napping" };
      const healed = Math.min(this.companion.maxHp - this.companion.hp, item.heal || 0);
      this.companion.hp += healed;
      if (this.companion.hp > 0) this.companion.alive = true;
      this.removeItem(itemId);
      this.say(`Mochi ate ${item.name}. +${healed} hp.`);
      return { ok: true, healed };
    }
    const healed = Math.min(stats.maxHp - this.player.hp, item.heal || 0);
    const mana = Math.min(stats.maxMp - this.player.mp, item.mana || 0);
    if (healed <= 0 && mana <= 0 && !item.cure) return { ok: false, reason: "already full" };
    this.player.hp += healed;
    this.player.mp += mana;
    if (item.cure) this.player.poisonTurns = 0;
    this.removeItem(itemId);
    this.fx.healRise(this.player.px + 12, this.player.py, 22);
    this.sfx.schedule(itemId === "sata" ? "sata" : "pickup");
    this.say(`ate ${item.name}. +${healed} hp${mana ? `, +${mana} mp` : ""}.`);
    this.refreshQuestProgress();
    return { ok: true, healed, mana };
  }
  gainExp(amount) {
    const events = [];
    this.player.exp += amount;
    while (this.player.exp >= expForLevel(this.player.level)) {
      this.player.exp -= expForLevel(this.player.level);
      this.player.level++;
      const stats = this.derivedStats();
      this.player.hp = stats.maxHp;
      this.player.mp = stats.maxMp;
      if (this.player.level === 2 && !this.player.skills.includes("sataToss")) this.player.skills.push("sataToss");
      if (this.player.level === 3 && !this.player.skills.includes("bubbleShield")) this.player.skills.push("bubbleShield");
      if (this.player.level === 4 && !this.player.skills.includes("starRain")) this.player.skills.push("starRain");
      this.companion.maxHp += 8;
      this.companion.hp = this.companion.maxHp;
      this.companion.atk += 2;
      events.push({ type: "levelUp", level: this.player.level });
      this.say(`level up! Osaka is level ${this.player.level}.`);
      this.fx.levelUp(this.player.px + 12, this.player.py);
      this.sfx.schedule("levelup");
    }
    return events;
  }
  healFully() {
    const stats = this.derivedStats();
    this.player.hp = stats.maxHp;
    this.player.mp = stats.maxMp;
    this.player.poisonTurns = 0;
    this.player.shield = 0;
    this.companion.hp = this.companion.maxHp;
    this.companion.alive = true;
  }
  rest() {
    if (this.gold < 20) {
      this.say("not enough gold for the inn...");
      this.sfx.schedule("denied");
      return { ok: false, reason: "gold" };
    }
    this.gold -= 20;
    this.day++;
    this.timeOfDay = 0.3;
    this.healFully();
    for (const itemId of Object.keys(this.shopStock)) this.shopStock[itemId] = Math.min(15, this.shopStock[itemId] + 2);
    for (const area of Object.values(this.areas)) {
      for (const enemy of area.enemies) {
        if (!enemy.alive && !ENEMY_KINDS[enemy.kind].boss) {
          enemy.alive = true;
          enemy.tx = enemy.homeX;
          enemy.ty = enemy.homeY;
        }
      }
    }
    this.say(`day ${this.day}. the clouds look freshly fluffed.`);
    this.sfx.schedule("quest");
    return { ok: true, day: this.day };
  }
  tileAt(tx, ty) {
    return this.area.map.getTile(tx, ty, 0);
  }
  entityAt(tx, ty) {
    const npc = this.area.npcs.find((entry) => entry.x === tx && entry.y === ty);
    if (npc) return { type: "npc", npc };
    const enemy = this.area.enemies.find((entry) => entry.alive && entry.tx === tx && entry.ty === ty);
    if (enemy) return { type: "enemy", enemy };
    return null;
  }
  canWalk(tx, ty, ignoreEnemyId = null) {
    const map = this.area.map;
    if (!map.inBounds(tx, ty)) return false;
    if (map.isSolidTile(map.getTile(tx, ty, 0))) return false;
    if (this.area.npcs.some((npc) => npc.x === tx && npc.y === ty)) return false;
    if (this.area.enemies.some((enemy) => enemy.alive && enemy.id !== ignoreEnemyId && enemy.tx === tx && enemy.ty === ty)) return false;
    return true;
  }
  move(direction) {
    if (this.battle || this.dialog || this.shopOpen) return { moved: false, reason: "busy" };
    const deltas = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
    const delta = deltas[direction];
    if (!delta) throw new RangeError(`unknown direction: ${direction}`);
    this.player.facing = direction;
    const nx = this.player.tx + delta[0];
    const ny = this.player.ty + delta[1];
    const entity = this.entityAt(nx, ny);
    if (entity && entity.type === "enemy") {
      this.startBattle([entity.enemy]);
      return { moved: false, reason: "battle", enemy: entity.enemy.kind };
    }
    if (!this.canWalk(nx, ny)) {
      this.sfx.schedule("denied");
      return { moved: false, reason: entity ? entity.type : "solid", tx: nx, ty: ny };
    }
    this.player.tx = nx;
    this.player.ty = ny;
    this.steps++;
    this.timeOfDay = (this.timeOfDay + 0.004) % 1;
    this.fx.footstepDust(this.player.px + 12, this.player.py + 22, delta[0] || 1);
    const pickup = this.area.pickups.find((entry) => !entry.taken && entry.x === nx && entry.y === ny);
    if (pickup) {
      pickup.taken = true;
      this.addItem(pickup.item);
      this.say(`found ${ITEMS[pickup.item].name}!`);
      this.fx.sparkle(nx * this.tileSize + 12, ny * this.tileSize + 12, 26);
      this.sfx.schedule(pickup.item === "sata" ? "sata" : "pickup");
    }
    const portal = this.area.portals.find((entry) => entry.x === nx && entry.y === ny);
    if (portal) this.travel(portal);
    this.wanderNpcs();
    this.wanderEnemies();
    const adjacent = this.area.enemies.find((enemy) => enemy.alive
      && Math.abs(enemy.tx - this.player.tx) + Math.abs(enemy.ty - this.player.ty) === 1
      && this.rng.chance(1, 5));
    if (adjacent) {
      this.startBattle([adjacent]);
      return { moved: true, reason: "ambush", enemy: adjacent.kind };
    }
    return { moved: true, tx: this.player.tx, ty: this.player.ty, area: this.areaId };
  }
  travel(portal) {
    this.areaId = portal.to;
    this.player.tx = portal.tx;
    this.player.ty = portal.ty;
    this.player.px = portal.tx * this.tileSize;
    this.player.py = portal.ty * this.tileSize;
    const firstVisit = !this.visitedAreas.has(portal.to);
    this.visitedAreas.add(portal.to);
    this.say(`entered ${this.area.name}.`);
    if (firstVisit) this.gainExp(12);
    this.fx.cloudPuff(this.player.px + 12, this.player.py + 12, 30, 1);
    this.sfx.schedule("door");
    return { area: this.areaId, firstVisit };
  }
  wanderNpcs() {
    for (const npc of this.area.npcs) {
      if (npc.role === "shop" || npc.role === "inn" || npc.role === "elder") continue;
      if (!this.rng.chance(1, 6)) continue;
      const [dx, dy] = this.rng.pick([[1, 0], [-1, 0], [0, 1], [0, -1]]);
      const nx = npc.x + dx;
      const ny = npc.y + dy;
      if (Math.abs(nx - npc.homeX) > 3 || Math.abs(ny - npc.homeY) > 3) continue;
      if (nx === this.player.tx && ny === this.player.ty) continue;
      const map = this.area.map;
      if (!map.inBounds(nx, ny) || map.isSolidTile(map.getTile(nx, ny, 0))) continue;
      if (this.area.npcs.some((other) => other !== npc && other.x === nx && other.y === ny)) continue;
      npc.x = nx;
      npc.y = ny;
    }
  }
  wanderEnemies() {
    for (const enemy of this.area.enemies) {
      if (!enemy.alive) {
        enemy.respawnSteps++;
        if (enemy.respawnSteps > 90 && !ENEMY_KINDS[enemy.kind].boss) {
          enemy.alive = true;
          enemy.tx = enemy.homeX;
          enemy.ty = enemy.homeY;
          enemy.respawnSteps = 0;
        }
        continue;
      }
      if (ENEMY_KINDS[enemy.kind].boss) continue;
      const distance = Math.abs(enemy.tx - this.player.tx) + Math.abs(enemy.ty - this.player.ty);
      let dx = 0;
      let dy = 0;
      if (distance <= 4 && this.rng.chance(3, 5)) {
        if (Math.abs(this.player.tx - enemy.tx) >= Math.abs(this.player.ty - enemy.ty)) dx = Math.sign(this.player.tx - enemy.tx);
        else dy = Math.sign(this.player.ty - enemy.ty);
      } else if (this.rng.chance(1, 4)) {
        [dx, dy] = this.rng.pick([[1, 0], [-1, 0], [0, 1], [0, -1]]);
      }
      if (dx === 0 && dy === 0) continue;
      const nx = enemy.tx + dx;
      const ny = enemy.ty + dy;
      if (nx === this.player.tx && ny === this.player.ty) continue;
      if (this.canWalk(nx, ny, enemy.id)) {
        enemy.tx = nx;
        enemy.ty = ny;
      }
    }
  }
  facingTile() {
    const deltas = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
    const [dx, dy] = deltas[this.player.facing];
    return { tx: this.player.tx + dx, ty: this.player.ty + dy };
  }
  nearestNpc(maxDistance = 1) {
    let best = null;
    let bestDistance = Infinity;
    for (const npc of this.area.npcs) {
      const distance = Math.abs(npc.x - this.player.tx) + Math.abs(npc.y - this.player.ty);
      if (distance <= maxDistance && distance < bestDistance) {
        best = npc;
        bestDistance = distance;
      }
    }
    return best;
  }
  questState(questId) {
    return this.quests[questId];
  }
  questObjectiveMet(questId) {
    const quest = QUESTS[questId];
    const state = this.quests[questId];
    const objective = quest.objective;
    if (objective.type === "collect") return this.itemCount(objective.item) >= objective.count;
    if (objective.type === "defeat") return state.progress >= objective.count;
    if (objective.type === "deliver") return this.itemCount(objective.item) > 0;
    if (objective.type === "visit") return this.visitedAreas.has(objective.area);
    return false;
  }
  refreshQuestProgress() {
    for (const [questId, state] of Object.entries(this.quests)) {
      if (state.state !== "active") continue;
      if (this.questObjectiveMet(questId)) state.state = "ready";
    }
  }
  startQuest(questId) {
    const state = this.quests[questId];
    if (!state || state.state !== "available") return { ok: false, reason: state ? state.state : "unknown" };
    state.state = "active";
    state.progress = 0;
    if (questId === "letterDelivery") this.addItem("letter");
    this.say(`quest started: ${QUESTS[questId].name}`);
    this.sfx.schedule("quest");
    this.refreshQuestProgress();
    return { ok: true, quest: questId, state: state.state };
  }
  completeQuest(questId) {
    const quest = QUESTS[questId];
    const state = this.quests[questId];
    if (!quest || !state) return { ok: false, reason: "unknown" };
    this.refreshQuestProgress();
    if (state.state !== "ready") return { ok: false, reason: state.state };
    if (quest.objective.type === "collect") this.removeItem(quest.objective.item, quest.objective.count);
    if (quest.objective.type === "deliver") this.removeItem(quest.objective.item, 1);
    state.state = "done";
    this.gold += quest.reward.gold || 0;
    if (quest.reward.item) this.addItem(quest.reward.item);
    const levelEvents = this.gainExp(quest.reward.exp || 0);
    this.say(`quest complete: ${quest.name}! +${quest.reward.gold}g`);
    this.fx.sataConfetti(this.player.px + 12, this.player.py, 70);
    this.sfx.schedule("win");
    return { ok: true, reward: quest.reward, levelEvents };
  }
  questLog() {
    return Object.entries(QUESTS).map(([id, quest]) => {
      const state = this.quests[id];
      const objective = quest.objective;
      let progressText = "";
      if (objective.type === "collect") progressText = `${Math.min(this.itemCount(objective.item), objective.count)}/${objective.count} ${ITEMS[objective.item].name}`;
      else if (objective.type === "defeat") progressText = `${Math.min(state.progress, objective.count)}/${objective.count} ${ENEMY_KINDS[objective.enemy].name}`;
      else if (objective.type === "deliver") progressText = `deliver to ${objective.npc}`;
      return { id, name: quest.name, state: state.state, progress: state.progress, progressText, reward: quest.reward };
    });
  }
  talk(npcId = null) {
    const npc = npcId
      ? Object.values(this.areas).flatMap((area) => area.npcs).find((entry) => entry.id === npcId)
      : this.nearestNpc(1);
    if (!npc) return { ok: false, reason: "no npc nearby" };
    this.sfx.schedule("dialog");
    for (const [questId, quest] of Object.entries(QUESTS)) {
      const state = this.quests[questId];
      if (quest.objective.type === "deliver" && quest.objective.npc === npc.id && state.state === "ready") {
        const result = this.completeQuest(questId);
        return { ok: true, npc: npc.id, text: quest.complete, questCompleted: questId, result };
      }
      if (quest.giver !== npc.id) continue;
      if (state.state === "ready") {
        const result = this.completeQuest(questId);
        return { ok: true, npc: npc.id, text: quest.complete, questCompleted: questId, result };
      }
      if (state.state === "active") {
        return { ok: true, npc: npc.id, text: quest.progress, quest: questId };
      }
      if (state.state === "available") {
        this.dialog = {
          npcId: npc.id,
          name: npc.name,
          text: quest.intro,
          choices: [
            { label: "i will help", effect: `quest:${questId}`, end: true },
            { label: "maybe later", end: true },
          ],
        };
        return { ok: true, npc: npc.id, dialog: this.dialog };
      }
    }
    const script = DIALOGS[npc.id];
    if (script) {
      this.dialog = { npcId: npc.id, name: npc.name, node: 0, text: script[0].text, choices: script[0].choices };
      return { ok: true, npc: npc.id, dialog: this.dialog };
    }
    const lines = {
      elder: "the clouds are soft today. a good omen.",
      guard: "all quiet. the fence stands proud.",
      sage: "listen... the crystals remember every song.",
      baker: "sata waits for no one. well, it waits a little.",
    };
    return { ok: true, npc: npc.id, text: lines[npc.id] || "hello, traveler." };
  }
  chooseDialog(index) {
    if (!this.dialog) return { ok: false, reason: "no dialog" };
    const choice = this.dialog.choices[index];
    if (!choice) return { ok: false, reason: "bad choice" };
    const npcId = this.dialog.npcId;
    let effectResult = null;
    if (choice.effect && choice.effect.startsWith("quest:")) {
      effectResult = this.startQuest(choice.effect.slice(6));
    } else if (choice.effect === "shop") {
      this.shopOpen = true;
      effectResult = { shop: true };
    } else if (choice.effect === "rest") {
      effectResult = this.rest();
    } else if (choice.effect === "kidLaugh") {
      this.flags.kidLaughed = true;
      this.gainExp(5);
      effectResult = { exp: 5 };
    }
    if (choice.next !== undefined) {
      const script = DIALOGS[npcId];
      const node = script[choice.next];
      this.dialog = { npcId, name: this.dialog.name, node: choice.next, text: node.text, choices: node.choices };
      return { ok: true, dialog: this.dialog, effectResult };
    }
    this.dialog = null;
    return { ok: true, ended: true, effectResult };
  }
  closeDialog() {
    const wasOpen = Boolean(this.dialog);
    this.dialog = null;
    return wasOpen;
  }
  shopList() {
    return Object.entries(this.shopStock).map(([id, stock]) => ({
      id,
      stock,
      ...ITEMS[id],
      sellPrice: Math.max(1, Math.floor(ITEMS[id].price * 0.55)),
      owned: this.itemCount(id),
    }));
  }
  buy(itemId, count = 1) {
    const item = ITEMS[itemId];
    if (!item || !(itemId in this.shopStock)) return { ok: false, reason: "not sold here" };
    if (this.shopStock[itemId] < count) return { ok: false, reason: "out of stock" };
    const total = item.price * count;
    if (this.gold < total) return { ok: false, reason: "gold", needed: total };
    this.gold -= total;
    this.shopStock[itemId] -= count;
    this.addItem(itemId, count);
    this.say(`bought ${count} x ${item.name} for ${total}g.`);
    this.sfx.schedule("coin");
    return { ok: true, item: itemId, count, total, gold: this.gold };
  }
  sell(itemId, count = 1) {
    const item = ITEMS[itemId];
    if (!item || this.itemCount(itemId) < count) return { ok: false, reason: "not owned" };
    if (item.kind === "quest") return { ok: false, reason: "quest item" };
    if (Object.values(this.player.equipment).includes(itemId) && this.itemCount(itemId) <= count) {
      return { ok: false, reason: "equipped" };
    }
    const total = Math.max(1, Math.floor(item.price * 0.55)) * count;
    this.removeItem(itemId, count);
    this.gold += total;
    if (itemId in this.shopStock) this.shopStock[itemId] += count;
    this.say(`sold ${count} x ${item.name} for ${total}g.`);
    this.sfx.schedule("coin");
    return { ok: true, item: itemId, count, total, gold: this.gold };
  }
  closeShop() {
    this.shopOpen = false;
    return true;
  }
  startBattle(mapEnemies) {
    if (this.battle) return this.battle;
    const foes = mapEnemies.map((mapEnemy, index) => {
      const spec = ENEMY_KINDS[mapEnemy.kind];
      const scale = 1 + Math.max(0, this.player.level - 1) * 0.06;
      return {
        battleId: index,
        mapId: mapEnemy.id,
        kind: mapEnemy.kind,
        name: spec.name,
        hp: Math.round(spec.hp * scale),
        maxHp: Math.round(spec.hp * scale),
        atk: Math.round(spec.atk * scale),
        def: spec.def,
        spd: spec.spd,
        exp: spec.exp,
        gold: spec.gold,
        color: spec.color,
        alive: true,
        shield: 0,
        stunTurns: 0,
        poisonTurns: 0,
        defending: false,
      };
    });
    this.battle = {
      foes,
      turn: 0,
      phase: "command",
      log: [`a wild ${foes.map((f) => f.name).join(" and ")} appeared!`],
      defending: false,
      fled: false,
      result: null,
    };
    this.sfx.schedule("hit");
    this.say(this.battle.log[0]);
    return this.battle;
  }
  battleLog(text) {
    if (this.battle) this.battle.log.push(text);
    this.say(text);
    return text;
  }
  damageFoe(foe, rawAmount, sourceName) {
    if (!foe.alive) return { dealt: 0, killed: false };
    let amount = Math.max(1, Math.round(rawAmount - foe.def * 0.6));
    if (foe.defending) amount = Math.max(1, Math.floor(amount / 2));
    if (foe.shield > 0) {
      const absorbed = Math.min(foe.shield, amount);
      foe.shield -= absorbed;
      amount -= absorbed;
    }
    foe.hp = Math.max(0, foe.hp - amount);
    this.battleLog(`${sourceName} hits ${foe.name} for ${amount}.`);
    this.fx.damageNumber(360, 150 + foe.battleId * 70, amount, amount >= 30);
    if (foe.hp <= 0) {
      foe.alive = false;
      this.battleLog(`${foe.name} became a happy cloud.`);
      this.fx.cloudPuff(360, 170 + foe.battleId * 70, 30, 1);
      return { dealt: amount, killed: true };
    }
    return { dealt: amount, killed: false };
  }
  damageHero(rawAmount, sourceName) {
    const stats = this.derivedStats();
    let amount = Math.max(1, Math.round(rawAmount - stats.def * 0.55));
    if (this.battle && this.battle.defending) amount = Math.max(1, Math.floor(amount / 2));
    if (this.player.shield > 0) {
      const absorbed = Math.min(this.player.shield, amount);
      this.player.shield -= absorbed;
      amount -= absorbed;
      this.battleLog(`the bubble shield absorbed ${absorbed}.`);
    }
    this.player.hp = Math.max(0, this.player.hp - amount);
    this.battleLog(`${sourceName} hits Osaka for ${amount}.`);
    this.fx.addShake(3);
    this.sfx.schedule("hurt");
    return amount;
  }
  heroAttack(targetIndex = 0, skillId = null) {
    const stats = this.derivedStats();
    const foes = this.battle.foes.filter((foe) => foe.alive);
    if (!foes.length) return { ok: false, reason: "no foes" };
    if (!skillId) {
      const foe = this.battle.foes[targetIndex] && this.battle.foes[targetIndex].alive
        ? this.battle.foes[targetIndex] : foes[0];
      const variance = this.rng.rangeFloat(0.88, 1.14);
      const critical = this.rng.chance(stats.luck, 100);
      const amount = stats.atk * variance * (critical ? 1.7 : 1);
      if (critical) this.battleLog("critical paw!");
      return { ok: true, ...this.damageFoe(foe, amount, "Osaka") };
    }
    const skill = SKILLS[skillId];
    if (!skill || !this.player.skills.includes(skillId)) return { ok: false, reason: "skill locked" };
    if (this.player.mp < skill.mp) return { ok: false, reason: "mp" };
    this.player.mp -= skill.mp;
    this.battleLog(`Osaka uses ${skill.name}!`);
    this.sfx.schedule(skillId === "cloudHeal" ? "pickup" : "quest");
    if (skill.target === "self" && skill.heal) {
      const healed = Math.min(stats.maxHp - this.player.hp, skill.heal + this.player.level * 3);
      this.player.hp += healed;
      this.battleLog(`warm clouds restore ${healed} hp.`);
      this.fx.healRise(180, 250, 30);
      return { ok: true, healed };
    }
    if (skill.target === "self" && skill.shield) {
      this.player.shield += skill.shield;
      this.battleLog(`a bubble shield forms (${this.player.shield}).`);
      return { ok: true, shield: this.player.shield };
    }
    if (skill.target === "allEnemies") {
      let kills = 0;
      for (const foe of foes) {
        const result = this.damageFoe(foe, stats.atk * skill.power * this.rng.rangeFloat(0.9, 1.1), skill.name);
        if (result.killed) kills++;
      }
      this.fx.sparkle(380, 180, 60, [14, 15, 13]);
      return { ok: true, kills };
    }
    const foe = this.battle.foes[targetIndex] && this.battle.foes[targetIndex].alive
      ? this.battle.foes[targetIndex] : foes[0];
    const result = this.damageFoe(foe, stats.atk * skill.power * this.rng.rangeFloat(0.9, 1.15), skill.name);
    if (skillId === "sataToss" && foe.alive && this.rng.chance(1, 3)) {
      foe.stunTurns = Math.max(foe.stunTurns, 1);
      this.battleLog(`${foe.name} is distracted by deliciousness.`);
    }
    return { ok: true, ...result };
  }
  companionTurn() {
    if (!this.companion.alive || !this.battle) return null;
    const foes = this.battle.foes.filter((foe) => foe.alive);
    if (!foes.length) return null;
    if (this.player.hp < this.derivedStats().maxHp * 0.3 && this.rng.chance(1, 2)) {
      const healed = Math.min(this.derivedStats().maxHp - this.player.hp, 16);
      this.player.hp += healed;
      this.battleLog(`Mochi brings a tiny sata. +${healed} hp.`);
      return { action: "heal", healed };
    }
    const foe = foes.reduce((weakest, entry) => (entry.hp < weakest.hp ? entry : weakest), foes[0]);
    const result = this.damageFoe(foe, this.companion.atk * this.rng.rangeFloat(0.85, 1.2), "Mochi");
    return { action: "attack", ...result };
  }
  foeTurn(foe) {
    if (!foe.alive) return null;
    foe.defending = false;
    if (foe.poisonTurns > 0) {
      foe.poisonTurns--;
      foe.hp = Math.max(0, foe.hp - 6);
      this.battleLog(`${foe.name} takes 6 poison damage.`);
      if (foe.hp <= 0) {
        foe.alive = false;
        this.battleLog(`${foe.name} melted into sparkles.`);
        return { action: "poisonDeath" };
      }
    }
    if (foe.stunTurns > 0) {
      foe.stunTurns--;
      this.battleLog(`${foe.name} is still thinking about sata...`);
      return { action: "stunned" };
    }
    const roll = this.rng.float();
    if (foe.hp < foe.maxHp * 0.25 && roll < 0.22) {
      foe.defending = true;
      this.battleLog(`${foe.name} braces itself.`);
      return { action: "defend" };
    }
    if (foe.kind === "cloud" && roll < 0.35) {
      const amount = this.damageHero(foe.atk * 1.25, "rainy grump");
      if (this.rng.chance(1, 4)) {
        this.player.poisonTurns = 3;
        this.battleLog("Osaka feels soggy and poisoned...");
      }
      return { action: "rain", amount };
    }
    if (foe.kind === "crystalGolem" && roll < 0.3) {
      foe.shield += 26;
      this.battleLog("the golem grows a crystal shield.");
      return { action: "shield" };
    }
    if (this.companion.alive && this.rng.chance(1, 5)) {
      const amount = Math.max(1, Math.round(foe.atk * this.rng.rangeFloat(0.8, 1.1) - this.companion.def * 0.5));
      this.companion.hp = Math.max(0, this.companion.hp - amount);
      this.battleLog(`${foe.name} bonks Mochi for ${amount}.`);
      if (this.companion.hp <= 0) {
        this.companion.alive = false;
        this.battleLog("Mochi needs a nap...");
      }
      return { action: "attackCompanion", amount };
    }
    const amount = this.damageHero(foe.atk * this.rng.rangeFloat(0.85, 1.15), foe.name);
    return { action: "attack", amount };
  }
  endBattle(result) {
    const battle = this.battle;
    if (!battle) return null;
    let rewards = null;
    if (result === "victory") {
      let exp = 0;
      let gold = 0;
      const loot = [];
      for (const foe of battle.foes) {
        exp += foe.exp;
        gold += foe.gold + this.rng.range(0, 8);
        this.defeatedCounts[foe.kind] = (this.defeatedCounts[foe.kind] || 0) + 1;
        const spec = ENEMY_KINDS[foe.kind];
        if (spec.loot && this.rng.chance(spec.lootChance[0], spec.lootChance[1])) {
          this.addItem(spec.loot);
          loot.push(spec.loot);
        }
        for (const [questId, quest] of Object.entries(QUESTS)) {
          const state = this.quests[questId];
          if (state.state === "active" && quest.objective.type === "defeat" && quest.objective.enemy === foe.kind) {
            state.progress++;
          }
        }
        for (const area of Object.values(this.areas)) {
          const mapEnemy = area.enemies.find((entry) => entry.id === foe.mapId);
          if (mapEnemy) {
            mapEnemy.alive = false;
            mapEnemy.respawnSteps = 0;
          }
        }
      }
      this.gold += gold;
      const levelEvents = this.gainExp(exp);
      rewards = { exp, gold, loot, levelEvents };
      this.battleLog(`victory! +${exp} exp, +${gold} gold.`);
      if (loot.length) this.battleLog(`found: ${loot.map((id) => ITEMS[id].name).join(", ")}`);
      this.fx.sataConfetti(320, 200, 80);
      this.sfx.schedule("win");
      this.refreshQuestProgress();
    } else if (result === "defeat") {
      const lost = Math.floor(this.gold / 2);
      this.gold -= lost;
      this.areaId = "village";
      this.player.tx = RPG_AREAS.village.spawn.x;
      this.player.ty = RPG_AREAS.village.spawn.y;
      this.player.px = this.player.tx * this.tileSize;
      this.player.py = this.player.ty * this.tileSize;
      this.healFully();
      this.day++;
      rewards = { goldLost: lost };
      this.say(`Osaka woke up at the inn. lost ${lost} gold...`);
      this.sfx.schedule("gameover");
    } else if (result === "fled") {
      this.battleLog("ran away safely, like a cloud on wind.");
    }
    battle.result = result;
    battle.phase = "done";
    const finished = { result, rewards, log: [...battle.log], turns: battle.turn };
    this.battle = null;
    this.player.shield = 0;
    return finished;
  }
  battleAction(action) {
    if (!this.battle) return { ok: false, reason: "no battle" };
    const battle = this.battle;
    battle.turn++;
    battle.defending = false;
    if (this.player.poisonTurns > 0) {
      this.player.poisonTurns--;
      this.player.hp = Math.max(1, this.player.hp - 5);
      this.battleLog("poison nibbles Osaka for 5.");
    }
    let heroResult = null;
    if (action.type === "attack") heroResult = this.heroAttack(action.target || 0);
    else if (action.type === "skill") heroResult = this.heroAttack(action.target || 0, action.skill);
    else if (action.type === "item") {
      heroResult = this.useItem(action.item, action.targetName || "player");
      if (heroResult.ok) this.battleLog(`used ${ITEMS[action.item].name}.`);
    } else if (action.type === "defend") {
      battle.defending = true;
      this.player.mp = Math.min(this.derivedStats().maxMp, this.player.mp + 4);
      this.battleLog("Osaka defends and breathes slowly.");
      heroResult = { ok: true, defending: true };
    } else if (action.type === "flee") {
      const bossPresent = battle.foes.some((foe) => foe.alive && ENEMY_KINDS[foe.kind].boss);
      const chance = bossPresent ? 0 : 0.65 + this.derivedStats().spd * 0.02;
      if (this.rng.float() < chance) {
        const finished = this.endBattle("fled");
        return { ok: true, fled: true, finished };
      }
      this.battleLog("could not run away!");
      heroResult = { ok: true, fled: false };
    } else {
      return { ok: false, reason: `unknown battle action ${action.type}` };
    }
    if (heroResult && heroResult.ok === false) {
      battle.turn--;
      return heroResult;
    }
    if (battle.foes.every((foe) => !foe.alive)) {
      const finished = this.endBattle("victory");
      return { ok: true, heroResult, finished };
    }
    const companionResult = this.companionTurn();
    if (battle.foes.every((foe) => !foe.alive)) {
      const finished = this.endBattle("victory");
      return { ok: true, heroResult, companionResult, finished };
    }
    const foeResults = [];
    const orderedFoes = battle.foes.filter((foe) => foe.alive).sort((a, b) => b.spd - a.spd);
    for (const foe of orderedFoes) {
      foeResults.push(this.foeTurn(foe));
      if (this.player.hp <= 0) {
        const finished = this.endBattle("defeat");
        return { ok: true, heroResult, companionResult, foeResults, finished };
      }
    }
    if (battle.foes.every((foe) => !foe.alive)) {
      const finished = this.endBattle("victory");
      return { ok: true, heroResult, companionResult, foeResults, finished };
    }
    return {
      ok: true,
      heroResult,
      companionResult,
      foeResults,
      playerHp: this.player.hp,
      playerMp: this.player.mp,
      foes: battle.foes.map((foe) => ({ name: foe.name, hp: foe.hp, maxHp: foe.maxHp, alive: foe.alive })),
    };
  }
  update(dt) {
    const step = Math.min(Math.max(0, dt), 0.05);
    const targetX = this.player.tx * this.tileSize;
    const targetY = this.player.ty * this.tileSize;
    const speed = 150 * step;
    if (Math.abs(targetX - this.player.px) <= speed) this.player.px = targetX;
    else this.player.px += Math.sign(targetX - this.player.px) * speed;
    if (Math.abs(targetY - this.player.py) <= speed) this.player.py = targetY;
    else this.player.py += Math.sign(targetY - this.player.py) * speed;
    this.fx.update(step);
    this.sfx.update(step);
    return { px: this.player.px, py: this.player.py };
  }
  summary() {
    const stats = this.derivedStats();
    return {
      area: this.areaId,
      areaName: this.area.name,
      day: this.day,
      steps: this.steps,
      gold: this.gold,
      level: this.player.level,
      exp: this.player.exp,
      expNext: expForLevel(this.player.level),
      hp: this.player.hp,
      maxHp: stats.maxHp,
      mp: this.player.mp,
      maxMp: stats.maxMp,
      stats,
      position: { tx: this.player.tx, ty: this.player.ty },
      quests: this.questLog(),
      inBattle: Boolean(this.battle),
      defeated: { ...this.defeatedCounts },
    };
  }
  serialize() {
    const areas = {};
    for (const [id, area] of Object.entries(this.areas)) {
      areas[id] = {
        npcs: area.npcs.map((npc) => ({ id: npc.id, x: npc.x, y: npc.y })),
        enemies: area.enemies.map((enemy) => ({ id: enemy.id, tx: enemy.tx, ty: enemy.ty, alive: enemy.alive })),
        pickupsTaken: area.pickups.filter((pickup) => pickup.taken).map((pickup) => pickup.id),
      };
    }
    return {
      version: 1,
      seed: this.seed,
      rng: this.rng.snapshot(),
      day: this.day,
      steps: this.steps,
      timeOfDay: this.timeOfDay,
      gold: this.gold,
      areaId: this.areaId,
      player: JSON.parse(JSON.stringify(this.player)),
      companion: { ...this.companion },
      quests: JSON.parse(JSON.stringify(this.quests)),
      shopStock: { ...this.shopStock },
      defeatedCounts: { ...this.defeatedCounts },
      visitedAreas: [...this.visitedAreas],
      flags: { ...this.flags },
      areas,
    };
  }
  static deserialize(data, options = {}) {
    const game = new RpgGame({ seed: data.seed, ...options });
    game.rng.restore(data.rng);
    game.day = data.day;
    game.steps = data.steps;
    game.timeOfDay = data.timeOfDay;
    game.gold = data.gold;
    game.areaId = data.areaId;
    game.player = JSON.parse(JSON.stringify(data.player));
    game.companion = { ...data.companion };
    game.quests = JSON.parse(JSON.stringify(data.quests));
    game.shopStock = { ...data.shopStock };
    game.defeatedCounts = { ...data.defeatedCounts };
    game.visitedAreas = new Set(data.visitedAreas);
    game.flags = { ...data.flags };
    for (const [id, saved] of Object.entries(data.areas)) {
      const area = game.areas[id];
      if (!area) continue;
      for (const npc of saved.npcs) {
        const target = area.npcs.find((entry) => entry.id === npc.id);
        if (target) Object.assign(target, { x: npc.x, y: npc.y });
      }
      for (const enemy of saved.enemies) {
        const target = area.enemies.find((entry) => entry.id === enemy.id);
        if (target) Object.assign(target, enemy);
      }
      const taken = new Set(saved.pickupsTaken);
      for (const pickup of area.pickups) pickup.taken = taken.has(pickup.id);
    }
    return game;
  }
  checksum() {
    const data = this.serialize();
    delete data.rng;
    return checksumString(JSON.stringify(data));
  }
  render(fb) {
    if (this.battle) return this.renderBattle(fb);
    let drawn = this.renderWorld(fb);
    drawn += this.renderHud(fb);
    if (this.shopOpen) drawn += this.renderShop(fb);
    else if (this.dialog) drawn += this.renderDialog(fb);
    return drawn;
  }
  renderWorld(fb) {
    const map = this.area.map;
    const camera = new Camera(0, 0, fb.width, fb.height - 52);
    camera.setBounds(map.pixelWidth, map.pixelHeight);
    camera.centerOn(this.player.px + 12, this.player.py + 12);
    camera.clampToBounds();
    let drawn = 0;
    const startTx = Math.max(0, Math.floor(camera.x / this.tileSize));
    const startTy = Math.max(0, Math.floor(camera.y / this.tileSize));
    const endTx = Math.min(map.width - 1, Math.ceil((camera.x + fb.width) / this.tileSize));
    const endTy = Math.min(map.height - 1, Math.ceil((camera.y + fb.height) / this.tileSize));
    for (let ty = startTy; ty <= endTy; ty++) {
      for (let tx = startTx; tx <= endTx; tx++) {
        const sx = Math.round(tx * this.tileSize - camera.x);
        const sy = Math.round(ty * this.tileSize - camera.y);
        drawn += this.drawTile(fb, map.getTile(tx, ty, 0), sx, sy, tx, ty);
      }
    }
    for (const pickup of this.area.pickups) {
      if (pickup.taken) continue;
      const sx = pickup.x * this.tileSize - camera.x + 12;
      const sy = pickup.y * this.tileSize - camera.y + 12 + Math.sin(this.steps * 0.4 + pickup.x) * 2;
      if (pickup.item === "sata") drawn += drawSataAndagi(fb, sx, sy, 8);
      else drawn += drawStar(fb, sx, sy, 9, 4, 5, 14, 15);
    }
    for (const npc of this.area.npcs) {
      const sx = npc.x * this.tileSize - camera.x + 12;
      const sy = npc.y * this.tileSize - camera.y + 12;
      drawn += this.drawCharacter(fb, sx, sy, npc.color, 6, npc.name[0]);
      const quest = Object.entries(QUESTS).find(([id, q]) => q.giver === npc.id && ["available", "ready"].includes(this.quests[id].state));
      if (quest) drawn += this.font.drawText(fb, "!", sx, sy - 26, { color: 14, scale: 2, align: "center" });
    }
    for (const enemy of this.area.enemies) {
      if (!enemy.alive) continue;
      const sx = enemy.tx * this.tileSize - camera.x + 12;
      const sy = enemy.ty * this.tileSize - camera.y + 13;
      drawn += this.drawEnemyShape(fb, sx, sy, enemy.kind, 1);
    }
    const px = this.player.px - camera.x + 12;
    const py = this.player.py - camera.y + 12;
    drawn += this.drawCharacter(fb, px, py, 13, 0, "O");
    drawn += drawPaw(fb, px + 16, py + 10, 0.55, 15);
    if (this.timeOfDay > 0.78 || this.timeOfDay < 0.18) {
      for (let y = 0; y < fb.height - 52; y += 3) {
        for (let x = (y / 3) % 2; x < fb.width; x += 3) {
          if (fb.setPixel(x, y, 1)) drawn++;
        }
      }
    }
    return drawn;
  }
  drawTile(fb, tile, x, y, tx, ty) {
    const size = this.tileSize;
    let drawn = 0;
    const checker = (tx + ty) % 2 === 0;
    if (tile === TILE.GRASS || tile === TILE.FLOWER) {
      drawn += fillRect(fb, x, y, size, size, checker ? 2 : 10);
      if (tile === TILE.FLOWER) {
        drawn += fillCircle(fb, x + 7, y + 8, 3, 13);
        drawn += fillCircle(fb, x + 16, y + 15, 3, 14);
        drawn += fillCircle(fb, x + 12, y + 11, 2, 15);
      } else if ((tx * 7 + ty * 13) % 5 === 0) {
        drawn += drawLine(fb, x + 6, y + 18, x + 8, y + 12, 10);
        drawn += drawLine(fb, x + 16, y + 19, x + 15, y + 13, 10);
      }
    } else if (tile === TILE.PATH || tile === TILE.SAND) {
      drawn += fillRect(fb, x, y, size, size, tile === TILE.PATH ? 6 : 14);
      drawn += fillCircle(fb, x + 6 + (tx % 3) * 5, y + 8 + (ty % 3) * 4, 2, 7);
    } else if (tile === TILE.TREE) {
      drawn += fillRect(fb, x, y, size, size, 2);
      drawn += fillRect(fb, x + 10, y + 14, 5, 9, 6);
      drawn += fillCircle(fb, x + 12, y + 10, 10, 2);
      drawn += fillCircle(fb, x + 8, y + 7, 6, 10);
      drawn += fillCircle(fb, x + 16, y + 8, 5, 10);
    } else if (tile === TILE.WATER) {
      drawn += fillRect(fb, x, y, size, size, 1);
      drawn += drawLine(fb, x + 3, y + 8 + (tx % 2) * 4, x + 12, y + 8 + (tx % 2) * 4, 11);
      drawn += drawLine(fb, x + 11, y + 16 - (ty % 2) * 3, x + 21, y + 16 - (ty % 2) * 3, 9);
    } else if (tile === TILE.WALL) {
      drawn += fillRect(fb, x, y, size, size, 15);
      drawn += fillRect(fb, x + 5, y + 6, 6, 7, 11);
      drawn += fillRect(fb, x + 14, y + 6, 6, 7, 11);
      drawn += fb.hLine(x, y + size - 2, size, 6);
    } else if (tile === TILE.ROOF) {
      drawn += fillRect(fb, x, y, size, size, 4);
      drawn += drawLine(fb, x, y + size - 3, x + size, y + 3, 12);
      drawn += drawLine(fb, x, y + 8, x + size, y + 8, 6);
    } else if (tile === TILE.STONE || tile === TILE.RUIN) {
      drawn += fillRect(fb, x, y, size, size, tile === TILE.RUIN ? 8 : 2);
      drawn += fillCircle(fb, x + 12, y + 14, 8, 7);
      drawn += fillCircle(fb, x + 9, y + 11, 4, 15);
    } else if (tile === TILE.BRIDGE) {
      drawn += fillRect(fb, x, y, size, size, 1);
      drawn += fillRect(fb, x, y + 4, size, 16, 6);
      for (let i = 0; i < 4; i++) drawn += fb.vLine(x + 3 + i * 6, y + 4, 16, 4);
    } else if (tile === TILE.PORTAL) {
      drawn += fillRect(fb, x, y, size, size, 2);
      drawn += drawCloud(fb, x + 2, y + 8, 0.55, 15, 11);
      drawn += drawStar(fb, x + 12, y + 10, 7, 3, 5, 14, 15);
    } else if (tile === TILE.SIGN) {
      drawn += fillRect(fb, x, y, size, size, 2);
      drawn += fillRect(fb, x + 10, y + 10, 4, 12, 6);
      drawn += fillRect(fb, x + 3, y + 3, 18, 10, 6);
      drawn += this.font.drawText(fb, "!", x + 12, y + 4, { color: 15, align: "center" });
    } else if (tile === TILE.FENCE) {
      drawn += fillRect(fb, x, y, size, size, 2);
      for (let i = 0; i < 3; i++) drawn += fillRect(fb, x + 3 + i * 8, y + 5, 4, 15, 6);
      drawn += fb.hLine(x, y + 9, size, 14);
      drawn += fb.hLine(x, y + 16, size, 14);
    } else if (tile === TILE.CRYSTAL) {
      drawn += fillRect(fb, x, y, size, size, 8);
      drawn += drawLine(fb, x + 12, y + 2, x + 6, y + 20, 13);
      drawn += drawLine(fb, x + 12, y + 2, x + 18, y + 20, 11);
      drawn += drawLine(fb, x + 6, y + 20, x + 18, y + 20, 15);
      drawn += fillCircle(fb, x + 12, y + 9, 3, 15);
    } else {
      drawn += fillRect(fb, x, y, size, size, 8);
    }
    return drawn;
  }
  drawCharacter(fb, x, y, bodyColor, hairColor, initial = "") {
    let drawn = 0;
    drawn += fillCircle(fb, x, y + 13, 8, 0);
    drawn += fillRect(fb, x - 7, y + 2, 14, 13, bodyColor);
    drawn += fillCircle(fb, x, y - 5, 8, 14);
    drawn += fillCircle(fb, x - 5, y - 11, 5, hairColor);
    drawn += fillCircle(fb, x + 5, y - 11, 5, hairColor);
    drawn += fillRect(fb, x - 8, y - 13, 16, 6, hairColor);
    drawn += fillCircle(fb, x - 3, y - 5, 1, 0);
    drawn += fillCircle(fb, x + 3, y - 5, 1, 0);
    drawn += fillCircle(fb, x - 6, y - 2, 2, 13);
    drawn += fillCircle(fb, x + 6, y - 2, 2, 13);
    if (initial) drawn += this.font.drawText(fb, initial, x, y + 5, { color: 15, align: "center" });
    return drawn;
  }
  drawEnemyShape(fb, x, y, kind, scale = 1) {
    const spec = ENEMY_KINDS[kind];
    let drawn = 0;
    if (kind === "slime") {
      drawn += fillCircle(fb, x, y + 3 * scale, 11 * scale, spec.color);
      drawn += fillRect(fb, x - 11 * scale, y + 3 * scale, 22 * scale, 8 * scale, spec.color);
      drawn += fillCircle(fb, x - 4 * scale, y, 2, 0);
      drawn += fillCircle(fb, x + 4 * scale, y, 2, 0);
      drawn += fillCircle(fb, x - 5 * scale, y - 4 * scale, 3 * scale, 15);
    } else if (kind === "lemon") {
      drawn += fillCircle(fb, x, y, 11 * scale, 14);
      drawn += fillCircle(fb, x + 8 * scale, y - 8 * scale, 5 * scale, 10);
      drawn += drawLine(fb, x - 6 * scale, y - 3 * scale, x - 1 * scale, y - 1 * scale, 0);
      drawn += drawLine(fb, x + 6 * scale, y - 3 * scale, x + 1 * scale, y - 1 * scale, 0);
      drawn += drawLine(fb, x - 4 * scale, y + 6 * scale, x + 4 * scale, y + 6 * scale, 0);
    } else if (kind === "cloud") {
      drawn += drawCloud(fb, x - 18 * scale, y - 4 * scale, 1.15 * scale, 11, 8);
      drawn += drawLine(fb, x - 7 * scale, y - 2 * scale, x - 2 * scale, y, 0);
      drawn += drawLine(fb, x + 7 * scale, y - 2 * scale, x + 2 * scale, y, 0);
      drawn += drawLine(fb, x - 4 * scale, y + 7 * scale, x + 4 * scale, y + 7 * scale, 0);
    } else {
      drawn += fillRect(fb, x - 13 * scale, y - 8 * scale, 26 * scale, 24 * scale, 8);
      drawn += drawLine(fb, x, y - 24 * scale, x - 10 * scale, y - 6 * scale, 13);
      drawn += drawLine(fb, x, y - 24 * scale, x + 10 * scale, y - 6 * scale, 11);
      drawn += fillCircle(fb, x - 5 * scale, y + 2 * scale, 3, 13);
      drawn += fillCircle(fb, x + 5 * scale, y + 2 * scale, 3, 13);
      drawn += fillRect(fb, x - 6 * scale, y + 10 * scale, 12 * scale, 3, 15);
    }
    return drawn;
  }
  renderHud(fb) {
    const stats = this.derivedStats();
    let drawn = fillRect(fb, 0, fb.height - 52, fb.width, 52, 0);
    drawn += fb.hLine(0, fb.height - 52, fb.width, 13);
    drawn += this.font.drawText(fb, `OSAKA LV${this.player.level}`, 10, fb.height - 48, { color: 15 });
    drawn += drawBar(fb, 10, fb.height - 36, 150, 10, this.player.hp / stats.maxHp, 10, 8, 15);
    drawn += this.font.drawText(fb, `HP ${Math.ceil(this.player.hp)}/${stats.maxHp}`, 166, fb.height - 37, { color: 15 });
    drawn += drawBar(fb, 10, fb.height - 22, 150, 10, this.player.mp / stats.maxMp, 11, 8, 15);
    drawn += this.font.drawText(fb, `MP ${Math.ceil(this.player.mp)}/${stats.maxMp}`, 166, fb.height - 23, { color: 11 });
    drawn += this.font.drawText(fb, `${this.area.name}  DAY ${this.day}`, fb.width - 12, fb.height - 48, { color: 14, align: "right" });
    drawn += this.font.drawText(fb, `GOLD ${this.gold}  SATA ${this.itemCount("sata")}`, fb.width - 12, fb.height - 34, { color: 15, align: "right" });
    drawn += this.font.drawText(fb, `EXP ${this.player.exp}/${expForLevel(this.player.level)}`, fb.width - 12, fb.height - 20, { color: 13, align: "right" });
    const active = this.questLog().find((quest) => quest.state === "active" || quest.state === "ready");
    if (active) {
      drawn += fillRect(fb, 8, 8, 250, 28, 0);
      drawn += drawRoundedRect(fb, 8, 8, 250, 28, 5, 14, null);
      drawn += this.font.drawText(fb, active.name.toUpperCase(), 16, 12, { color: 14 });
      drawn += this.font.drawText(fb, `${active.progressText}${active.state === "ready" ? "  RETURN!" : ""}`, 16, 24, { color: 15 });
    }
    return drawn;
  }
  renderDialog(fb) {
    const dialog = this.dialog;
    const width = Math.min(560, fb.width - 40);
    const x = Math.floor((fb.width - width) / 2);
    const y = fb.height - 168;
    let drawn = fillRect(fb, x, y, width, 104, 0);
    drawn += drawRoundedRect(fb, x, y, width, 104, 8, 15, null);
    drawn += drawRoundedRect(fb, x + 3, y + 3, width - 6, 98, 6, 13, null);
    drawn += this.font.drawText(fb, dialog.name.toUpperCase(), x + 16, y + 12, { color: 14, scale: 2 });
    const lines = this.font.wrapText(dialog.text, width - 32, 1);
    lines.slice(0, 3).forEach((line, i) => {
      drawn += this.font.drawText(fb, line, x + 16, y + 34 + i * 11, { color: 15 });
    });
    dialog.choices.forEach((choice, i) => {
      const cy = y + 72 + i * 0;
      const cx = x + 16 + i * 190;
      drawn += this.font.drawText(fb, `${i + 1}. ${choice.label}`, cx, cy, { color: 10 });
    });
    drawn += drawSataAndagi(fb, x + width - 28, y + 26, 11);
    return drawn;
  }
  renderShop(fb) {
    const width = Math.min(560, fb.width - 40);
    const x = Math.floor((fb.width - width) / 2);
    const y = 42;
    const height = Math.min(360, fb.height - 110);
    let drawn = fillRect(fb, x, y, width, height, 0);
    drawn += drawRoundedRect(fb, x, y, width, height, 8, 14, null);
    drawn += this.font.drawText(fb, "BAKER HANA'S SHOP", x + width / 2, y + 12, { color: 14, scale: 2, align: "center" });
    drawn += this.font.drawText(fb, `GOLD ${this.gold}`, x + width / 2, y + 32, { color: 15, align: "center" });
    this.shopList().slice(0, 11).forEach((entry, i) => {
      const rowY = y + 52 + i * 24;
      const affordable = this.gold >= entry.price && entry.stock > 0;
      drawn += this.font.drawText(fb, entry.name, x + 22, rowY, { color: affordable ? 15 : 8 });
      drawn += this.font.drawText(fb, `${entry.price}g`, x + width - 150, rowY, { color: 14 });
      drawn += this.font.drawText(fb, `x${entry.stock} own ${entry.owned}`, x + width - 92, rowY, { color: 11 });
      drawn += this.font.drawText(fb, entry.description, x + 22, rowY + 10, { color: 7 });
    });
    drawn += drawSataAndagi(fb, x + 30, y + 24, 10);
    drawn += drawSataAndagi(fb, x + width - 30, y + 24, 10);
    return drawn;
  }
  renderBattle(fb) {
    let drawn = drawSkyWithClouds(fb, this.steps * 0.1);
    drawn += fillRect(fb, 0, fb.height - 190, fb.width, 190, 2);
    for (let i = 0; i < 24; i++) {
      const x = (i * 53) % fb.width;
      drawn += drawLine(fb, x, fb.height - 120, x + 4, fb.height - 138, 10);
    }
    const stats = this.derivedStats();
    drawn += this.drawCharacter(fb, 130, fb.height - 230, 13, 0, "O");
    drawn += fillCircle(fb, 190, fb.height - 205, 16, 15);
    drawn += fillCircle(fb, 180, fb.height - 222, 7, 15);
    drawn += fillCircle(fb, 200, fb.height - 222, 7, 15);
    drawn += this.font.drawText(fb, "MOCHI", 190, fb.height - 184, { color: 15, align: "center" });
    this.battle.foes.forEach((foe, i) => {
      const x = fb.width - 170;
      const y = 130 + i * 105;
      if (foe.alive) drawn += this.drawEnemyShape(fb, x, y, foe.kind, foe.kind === "crystalGolem" ? 1.7 : 1.35);
      else drawn += drawCloud(fb, x - 24, y, 0.9, 15, 11);
      drawn += this.font.drawText(fb, foe.name.toUpperCase(), x, y - 52, { color: 15, align: "center" });
      drawn += drawBar(fb, x - 62, y - 40, 124, 10, foe.hp / foe.maxHp, 12, 8, 15);
      drawn += this.font.drawText(fb, `${Math.ceil(foe.hp)}/${foe.maxHp}`, x, y - 27, { color: 15, align: "center" });
      if (foe.shield > 0) drawn += this.font.drawText(fb, `SHIELD ${foe.shield}`, x, y + 34, { color: 11, align: "center" });
    });
    drawn += fillRect(fb, 0, fb.height - 118, fb.width, 118, 0);
    drawn += fb.hLine(0, fb.height - 118, fb.width, 13);
    drawn += this.font.drawText(fb, `OSAKA LV${this.player.level}`, 14, fb.height - 110, { color: 15 });
    drawn += drawBar(fb, 14, fb.height - 94, 170, 11, this.player.hp / stats.maxHp, 10, 8, 15);
    drawn += this.font.drawText(fb, `HP ${Math.ceil(this.player.hp)}/${stats.maxHp}`, 190, fb.height - 95, { color: 15 });
    drawn += drawBar(fb, 14, fb.height - 78, 170, 11, this.player.mp / stats.maxMp, 11, 8, 15);
    drawn += this.font.drawText(fb, `MP ${Math.ceil(this.player.mp)}/${stats.maxMp}`, 190, fb.height - 79, { color: 11 });
    drawn += drawBar(fb, 14, fb.height - 62, 170, 11, this.companion.hp / this.companion.maxHp, 13, 8, 15);
    drawn += this.font.drawText(fb, `MOCHI ${Math.ceil(this.companion.hp)}/${this.companion.maxHp}`, 190, fb.height - 63, { color: 13 });
    const commands = ["1 ATTACK", "2 SKILL", "3 ITEM", "4 DEFEND", "5 FLEE"];
    commands.forEach((command, i) => {
      drawn += this.font.drawText(fb, command, 14 + i * 92, fb.height - 34, { color: 14 });
    });
    const logLines = this.battle.log.slice(-4);
    logLines.forEach((line, i) => {
      drawn += this.font.drawText(fb, line.slice(0, 58), fb.width - 14, fb.height - 110 + i * 13, { color: 15, align: "right" });
    });
    drawn += this.fx.render(fb);
    return drawn;
  }
  renderQuestLog(fb) {
    let drawn = fillRect(fb, 30, 30, fb.width - 60, fb.height - 60, 0);
    drawn += drawRoundedRect(fb, 30, 30, fb.width - 60, fb.height - 60, 10, 13, null);
    drawn += this.font.drawText(fb, "QUEST LOG", fb.width / 2, 46, { color: 14, scale: 2, align: "center" });
    this.questLog().forEach((quest, i) => {
      const y = 84 + i * 62;
      const color = quest.state === "done" ? 10 : quest.state === "ready" ? 14 : quest.state === "active" ? 15 : 8;
      drawn += drawPaw(fb, 66, y + 10, 0.8, color);
      drawn += this.font.drawText(fb, quest.name.toUpperCase(), 92, y, { color });
      drawn += this.font.drawText(fb, `${quest.state.toUpperCase()}  ${quest.progressText}`, 92, y + 14, { color: 11 });
      drawn += this.font.drawText(fb, `REWARD ${quest.reward.gold}G  ${quest.reward.exp} EXP`, 92, y + 28, { color: 7 });
      if (quest.state === "done") drawn += drawStamp(fb, fb.width - 130, y + 16, "DONE", { color: 10, scale: 1 });
    });
    return drawn;
  }
}
export function createRpgGame(options = {}) {
  return new RpgGame(options);
}
