import { Raycaster, makeTextureSet } from "../graphics/raycaster.mjs";
import { Sprite } from "../graphics/sprite.mjs";
import { BitmapFont } from "../graphics/font.mjs";
import { fillCircle, fillRect, drawLine, drawCrosshair, drawStar } from "../graphics/primitives.mjs";
import { GameRng, clamp, clamp01, dist, wrapAngle, angleDiff, turnToward, checksumString, drawHearts, drawBar, drawStamp, drawSataAndagi, SfxBank } from "./core.mjs";
import { FxSystem } from "./particles-fx.mjs";

export const WEAPONS = Object.freeze({
  blaster: { name: "PAW BLASTER", damage: 34, cooldown: 0.22, pellets: 1, spread: 0.004, ammoType: "cells", range: 30, kick: 0.006 },
  scatter: { name: "CONFETTI SCATTER", damage: 13, cooldown: 0.78, pellets: 7, spread: 0.075, ammoType: "shells", range: 16, kick: 0.03 },
  sataCannon: { name: "SATA CANNON", damage: 70, cooldown: 0.95, pellets: 1, spread: 0.002, ammoType: "sata", range: 34, kick: 0.045, projectileSpeed: 13, splash: 1.7 },
});
export const ENEMY_TYPES = Object.freeze({
  chaser: { name: "Grumpy Cloud", hp: 70, speed: 1.55, radius: 0.34, damage: 12, attackRange: 0.95, attackCooldown: 0.85, score: 150, sight: 11, color: 11 },
  spitter: { name: "Sour Lemon", hp: 55, speed: 1.15, radius: 0.32, damage: 10, attackRange: 7.5, attackCooldown: 1.7, score: 220, sight: 13, color: 14, ranged: true, keepDistance: 4.2 },
  dasher: { name: "Zoomie Paw", hp: 48, speed: 2.15, radius: 0.3, damage: 16, attackRange: 1.0, attackCooldown: 1.1, score: 260, sight: 12, color: 13, dashSpeed: 5.2 },
  tank: { name: "Big Mochi", hp: 240, speed: 0.82, radius: 0.48, damage: 24, attackRange: 1.25, attackCooldown: 1.25, score: 600, sight: 12, color: 15 },
});
export const PICKUP_TYPES = Object.freeze({
  sata: { name: "Sata Andagi", score: 100, color: 6 },
  health: { name: "Warm Milk", score: 25, color: 15 },
  armor: { name: "Cloud Armor", score: 50, color: 11 },
  cells: { name: "Paw Cells", score: 25, color: 10 },
  shells: { name: "Confetti Shells", score: 25, color: 12 },
  sataAmmo: { name: "Sata Crate", score: 75, color: 14 },
  key: { name: "Golden Paw Key", score: 500, color: 14 },
  star: { name: "Lucky Star", score: 300, color: 14 },
});

export const RAY_LEVELS = Object.freeze([
  {
    name: "Cloud Bakery",
    parTime: 90,
    ceiling: 9,
    floor: 6,
    rows: [
      "################",
      "#P....#....s...#",
      "#.##..#..####..#",
      "#..#..D....#E..#",
      "#..#..####.#.#.#",
      "#.....#....#.#.#",
      "#.#####.##...#.#",
      "#.....#..#####.#",
      "#.c...#......#.#",
      "#.#####.####.#.#",
      "#....E....#..#X#",
      "#.a....h..D..#.#",
      "#....s....#k...#",
      "################",
    ],
  },
  {
    name: "Mochi Library",
    parTime: 130,
    ceiling: 1,
    floor: 6,
    rows: [
      "####################",
      "#P...#......#..s...#",
      "#.##.#.####.#.####.#",
      "#..#....#...#....#.#",
      "#..####.#.#####..#.#",
      "#.....#.#.....#..#.#",
      "#.###.#.#####.#.##.#",
      "#.#...#.....#.#....#",
      "#.#.#######.#.####.#",
      "#.#.......#...#..E.#",
      "#.#######.#####.##.#",
      "#....R......D....#.#",
      "#.c..####.#####..#.#",
      "#....#..E...#..k.#X#",
      "#.s..#..h...#....#.#",
      "####################",
    ],
  },
  {
    name: "Sata Sky Temple",
    parTime: 170,
    ceiling: 5,
    floor: 8,
    rows: [
      "######################",
      "#P.....#.....s...#...#",
      "#.####.#.#####.#.#.#.#",
      "#....#...#...#.#.#.#.#",
      "#.##.#####.#.#...#...#",
      "#..#.....#.#.#####.###",
      "#..#####.#.#.....#...#",
      "#......#.#.#####.###.#",
      "#.####.#.#.....#...#.#",
      "#.#..#.#.#####.#.#.#.#",
      "#.#..#...#...#.#.#.#.#",
      "#.#.######.#.#.#.#.#.#",
      "#.#......#.#...#...#.#",
      "#.######.#.#######...#",
      "#....Z...D...T...k...#",
      "#.a...c..#..s....###.#",
      "#....h...#...*.....#X#",
      "######################",
    ],
  },
]);

const TILE_FOR_CHAR = { "#": 1, B: 2, W: 3, D: 4, M: 5, G: 6, L: 7, X: 8 };
const ENEMY_FOR_CHAR = { E: "chaser", R: "spitter", Z: "dasher", T: "tank" };
const PICKUP_FOR_CHAR = { s: "sata", h: "health", a: "armor", c: "cells", o: "shells", k: "key", "*": "star" };

function makeEnemySprite(color, dark) {
  const rows = [
    "................",
    ".....KK..KK.....",
    "....KCCKKCCK....",
    "...CCCCCCCCCC...",
    "..CCCCCCCCCCCC..",
    "..CCKKCCCCKKCC..",
    "..CCKKCCCCKKCC..",
    "..CCCCDDDDCCCC..",
    "...CCCCCCCCCC...",
    "....CCDDDDCC....",
    "...CCCCCCCCCC...",
    "..CCC.CCCC.CCC..",
    "..CC...CC...CC..",
    "................",
  ];
  return Sprite.fromRows(rows, { ".": 0, C: color, K: 0, D: dark }, 0);
}
function makePickupSprite(kind) {
  if (kind === "sata" || kind === "sataAmmo") {
    return Sprite.fromRows([
      "................",
      ".....GGGG.......",
      "...GGYYYYGG.....",
      "..GYYWWYYYYG....",
      "..GYWYYYYYYG....",
      "..GYYYYDDYYG....",
      "...GYYDDYYG.....",
      "....GGGGGG......",
      "................",
    ], { ".": 0, G: 6, Y: 14, W: 15, D: 4 }, 0);
  }
  if (kind === "key") {
    return Sprite.fromRows([
      "................",
      "...YYYY.........",
      "..Y....Y........",
      "..Y....YYYYYYY..",
      "...YYYY....Y....",
      "...........Y....",
      "................",
    ], { ".": 0, Y: 14 }, 0);
  }
  if (kind === "health") {
    return Sprite.fromRows([
      "................",
      "......RR........",
      "......RR........",
      "....RRRRRR......",
      "....RRRRRR......",
      "......RR........",
      "......RR........",
      "................",
    ], { ".": 0, R: 12 }, 0);
  }
  if (kind === "star") {
    return Sprite.fromRows([
      ".......Y........",
      ".......Y........",
      "......YYY.......",
      ".YYYYYYYYYYYY...",
      "..YYYYYYYYYY....",
      "...YYYYYYYY.....",
      "..YYY....YYY....",
      ".YY........YY...",
    ], { ".": 0, Y: 14 }, 0);
  }
  const color = PICKUP_TYPES[kind] ? PICKUP_TYPES[kind].color : 15;
  return Sprite.fromRows([
    "................",
    "....KKKKKK......",
    "...KCCCCCCK.....",
    "...KCWCCCCK.....",
    "...KCCCCCCK.....",
    "...KCCCCCCK.....",
    "....KKKKKK......",
    "................",
  ], { ".": 0, K: 0, C: color, W: 15 }, 0);
}

export function parseRayLevel(definition, rng) {
  const rows = definition.rows;
  const height = rows.length;
  const width = Math.max(...rows.map((row) => row.length));
  const grid = [];
  const doors = [];
  const enemies = [];
  const pickups = [];
  let playerStart = { x: 1.5, y: 1.5, angle: 0 };
  let exit = null;
  let enemyId = 1;
  let pickupId = 1;
  for (let y = 0; y < height; y++) {
    const gridRow = [];
    for (let x = 0; x < width; x++) {
      const ch = rows[y][x] || "#";
      if (ch in TILE_FOR_CHAR) gridRow.push(TILE_FOR_CHAR[ch]);
      else gridRow.push(0);
      if (ch === "P") playerStart = { x: x + 0.5, y: y + 0.5, angle: 0 };
      if (ch === "X") exit = { tx: x, ty: y, x: x + 0.5, y: y + 0.5 };
      if (ch === "D") doors.push({ tx: x, ty: y, x: x + 0.5, y: y + 0.5, open: 0, state: "closed", timer: 0, locked: false });
      if (ch in ENEMY_FOR_CHAR) {
        const type = ENEMY_FOR_CHAR[ch];
        const spec = ENEMY_TYPES[type];
        enemies.push({
          id: enemyId++,
          type,
          x: x + 0.5,
          y: y + 0.5,
          homeX: x + 0.5,
          homeY: y + 0.5,
          angle: rng.angle(),
          hp: spec.hp,
          maxHp: spec.hp,
          state: "idle",
          path: [],
          pathIndex: 0,
          repathTimer: rng.rangeFloat(0, 0.4),
          attackTimer: 0,
          stunTimer: 0,
          dashTimer: rng.rangeFloat(1.2, 2.4),
          dashing: 0,
          flashTimer: 0,
          wanderTimer: rng.rangeFloat(0.5, 2),
          wanderAngle: rng.angle(),
          alive: true,
          alerted: false,
        });
      }
      if (ch in PICKUP_FOR_CHAR) {
        pickups.push({
          id: pickupId++,
          kind: PICKUP_FOR_CHAR[ch],
          x: x + 0.5,
          y: y + 0.5,
          taken: false,
          bobPhase: rng.angle(),
          respawnTimer: 0,
        });
      }
    }
    grid.push(gridRow);
  }
  if (!exit) throw new RangeError(`level ${definition.name} has no exit`);
  return { width, height, grid, doors, enemies, pickups, playerStart, exit };
}

export class RaycasterGame {
  constructor({ seed = 1234, levelIndex = 0, fx = null, sfx = null } = {}) {
    this.seed = seed >>> 0 || 1;
    this.rng = new GameRng(this.seed);
    this.fx = fx || new FxSystem({ seed: this.seed ^ 0x51ab });
    this.sfx = sfx || new SfxBank();
    this.font = new BitmapFont();
    this.textures = makeTextureSet(64);
    this.score = 0;
    this.combo = 0;
    this.comboTimer = 0;
    this.bestCombo = 0;
    this.stats = { shots: 0, hits: 0, kills: 0, pickups: 0, damageTaken: 0, doorsOpened: 0, levelsCleared: 0, timePlayed: 0 };
    this.messages = [];
    this.state = "playing";
    this.levelIndex = 0;
    this.player = null;
    this.loadLevel(levelIndex, true);
  }
  loadLevel(levelIndex, freshPlayer = false) {
    if (levelIndex < 0 || levelIndex >= RAY_LEVELS.length) throw new RangeError(`level index out of range: ${levelIndex}`);
    this.levelIndex = levelIndex;
    this.definition = RAY_LEVELS[levelIndex];
    const parsed = parseRayLevel(this.definition, this.rng.fork(`level-${levelIndex}`));
    this.width = parsed.width;
    this.height = parsed.height;
    this.doors = parsed.doors;
    this.enemies = parsed.enemies;
    this.pickups = parsed.pickups;
    this.exit = parsed.exit;
    this.raycaster = new Raycaster(parsed.grid, {
      textures: this.textures,
      ceilingColor: this.definition.ceiling,
      floorColor: this.definition.floor,
    });
    this.levelTime = 0;
    this.hasKey = false;
    this.projectiles = [];
    this.tracers = [];
    this.state = "playing";
    this.stateTimer = 0;
    const previous = this.player;
    this.player = {
      x: parsed.playerStart.x,
      y: parsed.playerStart.y,
      angle: parsed.playerStart.angle,
      pitch: 0,
      radius: 0.24,
      hp: freshPlayer || !previous ? 100 : Math.max(35, previous.hp),
      maxHp: 100,
      armor: freshPlayer || !previous ? 0 : previous.armor,
      maxArmor: 100,
      weapon: freshPlayer || !previous ? "blaster" : previous.weapon,
      unlocked: freshPlayer || !previous ? { blaster: true, scatter: false, sataCannon: false } : { ...previous.unlocked },
      ammo: freshPlayer || !previous ? { cells: 80, shells: 0, sata: 0 } : { ...previous.ammo },
      cooldown: 0,
      bobPhase: 0,
      bobAmount: 0,
      hurtTimer: 0,
      invulnTimer: 0,
      muzzleTimer: 0,
      recoil: 0,
      speedBoostTimer: 0,
    };
    if (levelIndex >= 1) this.player.unlocked.scatter = true;
    if (levelIndex >= 2) this.player.unlocked.sataCannon = true;
    this.message(`${this.definition.name} - find the golden paw key!`, 14, 3.2);
    return this;
  }
  message(text, color = 15, seconds = 2.2) {
    this.messages.push({ text: String(text), color, timer: seconds });
    if (this.messages.length > 4) this.messages.shift();
    return text;
  }
  doorAt(tx, ty) {
    return this.doors.find((door) => door.tx === tx && door.ty === ty) || null;
  }
  isSolidTile(tx, ty) {
    if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) return true;
    const door = this.doorAt(tx, ty);
    if (door) return door.open < 0.72;
    if (tx === this.exit.tx && ty === this.exit.ty) return !this.hasKey;
    return this.raycaster.tileAt(tx, ty) > 0;
  }
  isSolidAt(x, y) {
    return this.isSolidTile(Math.floor(x), Math.floor(y));
  }
  circleCollides(x, y, radius) {
    const minTx = Math.floor(x - radius);
    const maxTx = Math.floor(x + radius);
    const minTy = Math.floor(y - radius);
    const maxTy = Math.floor(y + radius);
    for (let ty = minTy; ty <= maxTy; ty++) {
      for (let tx = minTx; tx <= maxTx; tx++) {
        if (!this.isSolidTile(tx, ty)) continue;
        const nearestX = clamp(x, tx, tx + 1);
        const nearestY = clamp(y, ty, ty + 1);
        if (dist(x, y, nearestX, nearestY) < radius) return true;
      }
    }
    return false;
  }
  moveCircle(entity, dx, dy, radius) {
    let hitX = false;
    let hitY = false;
    if (dx !== 0) {
      if (!this.circleCollides(entity.x + dx, entity.y, radius)) entity.x += dx;
      else hitX = true;
    }
    if (dy !== 0) {
      if (!this.circleCollides(entity.x, entity.y + dy, radius)) entity.y += dy;
      else hitY = true;
    }
    return { hitX, hitY, moved: Math.hypot(dx, dy) };
  }
  hasLineOfSight(ax, ay, bx, by) {
    const distance = dist(ax, ay, bx, by);
    if (distance < 0.001) return true;
    const angle = Math.atan2(by - ay, bx - ax);
    const hit = this.castWallRay(ax, ay, angle);
    return !hit.hit || hit.distance >= distance - 0.05;
  }
  castWallRay(x, y, angle) {
    const step = 0.04;
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);
    let travelled = 0;
    while (travelled < 40) {
      travelled += step;
      const px = x + dirX * travelled;
      const py = y + dirY * travelled;
      const tx = Math.floor(px);
      const ty = Math.floor(py);
      if (this.isSolidTile(tx, ty)) {
        const door = this.doorAt(tx, ty);
        return {
          hit: true,
          distance: travelled,
          hitX: px,
          hitY: py,
          mapX: tx,
          mapY: ty,
          tile: door ? 4 : this.raycaster.tileAt(tx, ty),
          door,
        };
      }
    }
    return { hit: false, distance: travelled, hitX: x + dirX * travelled, hitY: y + dirY * travelled, mapX: -1, mapY: -1, tile: 0, door: null };
  }
  findPath(startX, startY, goalX, goalY) {
    const startTx = Math.floor(startX);
    const startTy = Math.floor(startY);
    const goalTx = Math.floor(goalX);
    const goalTy = Math.floor(goalY);
    const passable = (tx, ty) => {
      if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) return false;
      if (this.doorAt(tx, ty)) return true;
      if (tx === this.exit.tx && ty === this.exit.ty) return false;
      return this.raycaster.tileAt(tx, ty) === 0;
    };
    if (!passable(goalTx, goalTy) && !(goalTx === startTx && goalTy === startTy)) return [];
    const key = (x, y) => y * this.width + x;
    const open = [{ tx: startTx, ty: startTy, g: 0, f: dist(startTx, startTy, goalTx, goalTy) }];
    const cameFrom = new Map([[key(startTx, startTy), null]]);
    const gScore = new Map([[key(startTx, startTy), 0]]);
    const directions = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.42], [1, -1, 1.42], [-1, 1, 1.42], [-1, -1, 1.42]];
    let guard = 0;
    while (open.length && guard++ < 4000) {
      let bestIndex = 0;
      for (let i = 1; i < open.length; i++) if (open[i].f < open[bestIndex].f) bestIndex = i;
      const current = open.splice(bestIndex, 1)[0];
      if (current.tx === goalTx && current.ty === goalTy) {
        const path = [];
        let node = current;
        while (node) {
          path.push({ tx: node.tx, ty: node.ty, x: node.tx + 0.5, y: node.ty + 0.5 });
          node = cameFrom.get(key(node.tx, node.ty));
        }
        path.reverse();
        return path.slice(1);
      }
      for (const [dx, dy, cost] of directions) {
        const nx = current.tx + dx;
        const ny = current.ty + dy;
        if (!passable(nx, ny)) continue;
        if (dx !== 0 && dy !== 0 && (!passable(current.tx + dx, current.ty) || !passable(current.tx, current.ty + dy))) continue;
        const tentative = current.g + cost + (this.doorAt(nx, ny) && this.doorAt(nx, ny).open < 0.72 ? 2.5 : 0);
        if (tentative >= (gScore.get(key(nx, ny)) ?? Infinity)) continue;
        gScore.set(key(nx, ny), tentative);
        cameFrom.set(key(nx, ny), current);
        open.push({ tx: nx, ty: ny, g: tentative, f: tentative + dist(nx, ny, goalTx, goalTy) });
      }
    }
    return [];
  }
  switchWeapon(name) {
    if (!WEAPONS[name]) return false;
    if (!this.player.unlocked[name]) {
      this.message(`${WEAPONS[name].name} is still locked...`, 12, 1.4);
      this.sfx.schedule("denied");
      return false;
    }
    if (this.player.weapon !== name) {
      this.player.weapon = name;
      this.player.cooldown = Math.max(this.player.cooldown, 0.18);
      this.message(WEAPONS[name].name, 15, 1.1);
      this.sfx.schedule("select");
    }
    return true;
  }
  addScore(amount, reason = "") {
    this.combo = Math.min(99, this.combo + 1);
    this.comboTimer = 4;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const multiplier = 1 + Math.min(2, Math.floor(this.combo / 8) * 0.25);
    const gained = Math.round(amount * multiplier);
    this.score += gained;
    if (reason) this.message(`+${gained} ${reason}`, 14, 1.5);
    return gained;
  }
  damagePlayer(amount, source = "enemy") {
    const player = this.player;
    if (this.state !== "playing" || player.invulnTimer > 0 || player.hp <= 0) return 0;
    let remaining = amount;
    if (player.armor > 0) {
      const absorbed = Math.min(player.armor, Math.ceil(amount * 0.55));
      player.armor -= absorbed;
      remaining -= absorbed;
    }
    player.hp = Math.max(0, player.hp - remaining);
    player.hurtTimer = 0.45;
    player.invulnTimer = 0.28;
    this.combo = 0;
    this.stats.damageTaken += remaining;
    this.fx.addShake(4);
    this.fx.flash(12, 0.12);
    this.sfx.schedule("hurt");
    if (player.hp <= 0) {
      this.state = "gameover";
      this.stateTimer = 0;
      this.sfx.schedule("gameover");
      this.fx.cloudPuff(player.x * 32, player.y * 32, 40, 1.4);
      this.message("the cloud got sleepy...", 12, 4);
    }
    return remaining;
  }
  damageEnemy(enemy, amount, angle, critical = false) {
    if (!enemy.alive) return { killed: false, dealt: 0 };
    const dealt = Math.round(amount * (critical ? 1.8 : 1));
    enemy.hp -= dealt;
    enemy.flashTimer = 0.12;
    enemy.alerted = true;
    enemy.state = "chase";
    enemy.repathTimer = 0;
    const knock = enemy.type === "tank" ? 0.04 : 0.13;
    this.moveCircle(enemy, Math.cos(angle) * knock, Math.sin(angle) * knock, ENEMY_TYPES[enemy.type].radius);
    this.fx.hitSparks(enemy.x * 32, enemy.y * 32, angle + Math.PI, critical ? 34 : 20);
    this.fx.damageNumber(enemy.x * 32, enemy.y * 32 - 24, dealt, critical);
    this.sfx.schedule("hit");
    if (enemy.hp <= 0) {
      enemy.alive = false;
      enemy.state = "dead";
      this.stats.kills++;
      const spec = ENEMY_TYPES[enemy.type];
      this.addScore(spec.score, spec.name);
      this.fx.cloudPuff(enemy.x * 32, enemy.y * 32, 34, 1.1);
      this.fx.sataConfetti(enemy.x * 32, enemy.y * 32, enemy.type === "tank" ? 90 : 36);
      if (this.rng.chance(1, 3)) {
        this.pickups.push({
          id: 1000 + this.stats.kills,
          kind: this.rng.pick(["sata", "health", "cells", "shells"]),
          x: enemy.x,
          y: enemy.y,
          taken: false,
          bobPhase: this.rng.angle(),
          respawnTimer: 0,
          dropped: true,
        });
      }
      return { killed: true, dealt };
    }
    if (critical && enemy.type !== "tank") enemy.stunTimer = Math.max(enemy.stunTimer, 0.35);
    return { killed: false, dealt };
  }
  shoot() {
    const player = this.player;
    const weapon = WEAPONS[player.weapon];
    if (this.state !== "playing" || player.cooldown > 0) return { fired: false, reason: "cooldown" };
    if (player.ammo[weapon.ammoType] <= 0) {
      player.cooldown = 0.3;
      this.message(`no ${weapon.ammoType}! find a pickup`, 12, 1.6);
      this.sfx.schedule("denied");
      return { fired: false, reason: "ammo" };
    }
    player.ammo[weapon.ammoType]--;
    player.cooldown = weapon.cooldown;
    player.muzzleTimer = 0.07;
    player.recoil = Math.min(1, player.recoil + weapon.kick * 14);
    this.stats.shots += weapon.pellets;
    this.sfx.schedule(player.weapon === "sataCannon" ? "explosion" : "shoot");
    if (weapon.projectileSpeed) {
      this.projectiles.push({
        x: player.x + Math.cos(player.angle) * 0.35,
        y: player.y + Math.sin(player.angle) * 0.35,
        vx: Math.cos(player.angle) * weapon.projectileSpeed,
        vy: Math.sin(player.angle) * weapon.projectileSpeed,
        radius: 0.16,
        damage: weapon.damage,
        splash: weapon.splash,
        fromPlayer: true,
        kind: "sata",
        life: 3,
      });
      return { fired: true, projectile: true, hits: 0 };
    }
    let hits = 0;
    let kills = 0;
    for (let pellet = 0; pellet < weapon.pellets; pellet++) {
      const spread = (this.rng.float() * 2 - 1) * weapon.spread;
      const angle = player.angle + spread;
      const wall = this.castWallRay(player.x, player.y, angle);
      const wallDistance = Math.min(wall.distance, weapon.range);
      let bestEnemy = null;
      let bestDistance = Infinity;
      let bestPerpendicular = Infinity;
      for (const enemy of this.enemies) {
        if (!enemy.alive) continue;
        const dx = enemy.x - player.x;
        const dy = enemy.y - player.y;
        const along = dx * Math.cos(angle) + dy * Math.sin(angle);
        if (along <= 0.1 || along > wallDistance || along > weapon.range) continue;
        const perpendicular = Math.abs(-dx * Math.sin(angle) + dy * Math.cos(angle));
        const radius = ENEMY_TYPES[enemy.type].radius + 0.06;
        if (perpendicular <= radius && along < bestDistance) {
          bestEnemy = enemy;
          bestDistance = along;
          bestPerpendicular = perpendicular;
        }
      }
      const endDistance = bestEnemy ? bestDistance : wallDistance;
      this.tracers.push({
        x0: player.x,
        y0: player.y,
        x1: player.x + Math.cos(angle) * endDistance,
        y1: player.y + Math.sin(angle) * endDistance,
        timer: 0.09,
        color: player.weapon === "scatter" ? 13 : 14,
      });
      if (bestEnemy) {
        const falloff = clamp(1 - bestDistance / (weapon.range * 1.6), 0.35, 1);
        const critical = bestPerpendicular < 0.11 && bestDistance > 1.2;
        const result = this.damageEnemy(bestEnemy, weapon.damage * falloff, angle, critical);
        hits++;
        this.stats.hits++;
        if (result.killed) kills++;
      } else if (wall.hit && wall.distance <= weapon.range) {
        this.fx.hitSparks(wall.hitX * 32, wall.hitY * 32, angle + Math.PI, 10);
        if (wall.door) this.openDoor(wall.door);
      }
    }
    for (const enemy of this.enemies) {
      if (enemy.alive && dist(enemy.x, enemy.y, player.x, player.y) < 9) {
        enemy.alerted = true;
        if (enemy.state === "idle") enemy.state = "chase";
      }
    }
    return { fired: true, hits, kills, pellets: weapon.pellets };
  }
  openDoor(door) {
    if (door.state === "open" || door.state === "opening") return false;
    door.state = "opening";
    door.timer = 3.2;
    this.stats.doorsOpened++;
    this.sfx.schedule("door");
    return true;
  }
  use() {
    const player = this.player;
    const aheadX = player.x + Math.cos(player.angle) * 0.9;
    const aheadY = player.y + Math.sin(player.angle) * 0.9;
    const door = this.doorAt(Math.floor(aheadX), Math.floor(aheadY));
    if (door) {
      this.openDoor(door);
      return { used: true, target: "door" };
    }
    for (const nearby of this.doors) {
      if (dist(nearby.x, nearby.y, player.x, player.y) < 1.35) {
        this.openDoor(nearby);
        return { used: true, target: "door" };
      }
    }
    if (dist(this.exit.x, this.exit.y, player.x, player.y) < 1.6) {
      return { used: this.tryExit(), target: "exit" };
    }
    this.message("nothing here but a tiny cloud...", 11, 1.2);
    return { used: false, target: null };
  }
  applyPickup(pickup) {
    const player = this.player;
    const spec = PICKUP_TYPES[pickup.kind];
    let accepted = true;
    if (pickup.kind === "sata") {
      player.hp = Math.min(player.maxHp, player.hp + 18);
      player.speedBoostTimer = Math.max(player.speedBoostTimer, 4);
      this.fx.sataConfetti(player.x * 32, player.y * 32, 44);
      this.sfx.schedule("sata");
    } else if (pickup.kind === "health") {
      if (player.hp >= player.maxHp) accepted = false;
      else player.hp = Math.min(player.maxHp, player.hp + 35);
      this.fx.healRise(player.x * 32, player.y * 32, 26);
      this.sfx.schedule("pickup");
    } else if (pickup.kind === "armor") {
      if (player.armor >= player.maxArmor) accepted = false;
      else player.armor = Math.min(player.maxArmor, player.armor + 50);
      this.sfx.schedule("pickup");
    } else if (pickup.kind === "cells") {
      player.ammo.cells += 40;
      this.sfx.schedule("pickup");
    } else if (pickup.kind === "shells") {
      player.ammo.shells += 12;
      player.unlocked.scatter = true;
      this.sfx.schedule("pickup");
    } else if (pickup.kind === "sataAmmo") {
      player.ammo.sata += 6;
      player.unlocked.sataCannon = true;
      this.sfx.schedule("sata");
    } else if (pickup.kind === "key") {
      this.hasKey = true;
      this.message("got the golden paw key! to the exit!", 14, 3);
      this.fx.sparkle(player.x * 32, player.y * 32, 50, [14, 15]);
      this.sfx.schedule("quest");
    } else if (pickup.kind === "star") {
      player.invulnTimer = Math.max(player.invulnTimer, 5);
      this.fx.sparkle(player.x * 32, player.y * 32, 60);
      this.sfx.schedule("levelup");
    }
    if (!accepted) return false;
    pickup.taken = true;
    this.stats.pickups++;
    this.addScore(spec.score, spec.name);
    return true;
  }
  tryExit() {
    if (!this.hasKey) {
      this.message("locked... the paw key is somewhere here", 12, 2);
      this.sfx.schedule("denied");
      return false;
    }
    const timeBonus = Math.max(0, Math.round((this.definition.parTime - this.levelTime) * 10));
    const clearBonus = 1000 + this.levelIndex * 500;
    this.score += clearBonus + timeBonus;
    this.stats.levelsCleared++;
    this.sfx.schedule("win");
    this.fx.sataConfetti(this.player.x * 32, this.player.y * 32, 120);
    if (this.levelIndex + 1 >= RAY_LEVELS.length) {
      this.state = "won";
      this.stateTimer = 0;
      this.message("all temples cleared! sata party!", 14, 5);
    } else {
      this.state = "levelclear";
      this.stateTimer = 0;
      this.message(`level clear! bonus ${clearBonus + timeBonus}`, 14, 3.5);
    }
    return true;
  }
  nextLevel() {
    if (this.state !== "levelclear") return false;
    this.loadLevel(this.levelIndex + 1, false);
    return true;
  }
  updatePlayer(dt, input) {
    const player = this.player;
    const turn = clamp(input.turn || 0, -1, 1);
    player.angle = wrapAngle(player.angle + turn * 2.45 * dt);
    if (input.pitch !== undefined) player.pitch = clamp(input.pitch, -0.45, 0.45);
    const forward = clamp(input.forward || 0, -1, 1);
    const strafe = clamp(input.strafe || 0, -1, 1);
    const runMultiplier = input.run ? 1.45 : 1;
    const boost = player.speedBoostTimer > 0 ? 1.22 : 1;
    const speed = 3.25 * runMultiplier * boost;
    const cos = Math.cos(player.angle);
    const sin = Math.sin(player.angle);
    let dx = (cos * forward - sin * strafe) * speed * dt;
    let dy = (sin * forward + cos * strafe) * speed * dt;
    const inputMagnitude = Math.hypot(forward, strafe);
    if (inputMagnitude > 1) {
      dx /= inputMagnitude;
      dy /= inputMagnitude;
    }
    const beforeX = player.x;
    const beforeY = player.y;
    this.moveCircle(player, dx, dy, player.radius);
    const moved = dist(beforeX, beforeY, player.x, player.y);
    if (moved > 0.001) {
      player.bobPhase += dt * (input.run ? 11 : 8);
      player.bobAmount = Math.min(1, player.bobAmount + dt * 5);
    } else {
      player.bobAmount = Math.max(0, player.bobAmount - dt * 4);
    }
    player.cooldown = Math.max(0, player.cooldown - dt);
    player.hurtTimer = Math.max(0, player.hurtTimer - dt);
    player.invulnTimer = Math.max(0, player.invulnTimer - dt);
    player.muzzleTimer = Math.max(0, player.muzzleTimer - dt);
    player.speedBoostTimer = Math.max(0, player.speedBoostTimer - dt);
    player.recoil = Math.max(0, player.recoil - dt * 5);
    if (input.weapon) this.switchWeapon(input.weapon);
    if (input.fire) this.shoot();
    if (input.use) this.use();
    for (const pickup of this.pickups) {
      if (pickup.taken) continue;
      if (dist(pickup.x, pickup.y, player.x, player.y) < 0.52) this.applyPickup(pickup);
    }
    if (this.hasKey && dist(this.exit.x, this.exit.y, player.x, player.y) < 0.62) this.tryExit();
  }
  updateDoors(dt) {
    for (const door of this.doors) {
      if (door.state === "opening") {
        door.open = Math.min(1, door.open + dt * 1.7);
        if (door.open >= 1) {
          door.state = "open";
          this.raycaster.setTile(door.tx, door.ty, 0);
        }
      } else if (door.state === "open") {
        door.timer -= dt;
        const playerNear = dist(door.x, door.y, this.player.x, this.player.y) < 1.15;
        const enemyNear = this.enemies.some((e) => e.alive && dist(e.x, e.y, door.x, door.y) < 1.0);
        if (door.timer <= 0 && !playerNear && !enemyNear) door.state = "closing";
        if (playerNear || enemyNear) door.timer = Math.max(door.timer, 1.4);
      } else if (door.state === "closing") {
        this.raycaster.setTile(door.tx, door.ty, 4);
        door.open = Math.max(0, door.open - dt * 1.4);
        if (door.open <= 0) door.state = "closed";
      }
    }
  }
  updateEnemy(enemy, dt) {
    if (!enemy.alive) return;
    const spec = ENEMY_TYPES[enemy.type];
    const player = this.player;
    enemy.attackTimer = Math.max(0, enemy.attackTimer - dt);
    enemy.flashTimer = Math.max(0, enemy.flashTimer - dt);
    if (enemy.stunTimer > 0) {
      enemy.stunTimer -= dt;
      return;
    }
    const distance = dist(enemy.x, enemy.y, player.x, player.y);
    const canSee = distance <= spec.sight && this.hasLineOfSight(enemy.x, enemy.y, player.x, player.y);
    if (canSee) {
      enemy.alerted = true;
      enemy.state = distance <= spec.attackRange ? "attack" : "chase";
      enemy.lastSeenX = player.x;
      enemy.lastSeenY = player.y;
    } else if (enemy.alerted && enemy.state !== "attack") {
      enemy.state = "chase";
    }
    let moveAngle = null;
    let moveSpeed = spec.speed;
    if (enemy.state === "idle") {
      enemy.wanderTimer -= dt;
      if (enemy.wanderTimer <= 0) {
        enemy.wanderTimer = this.rng.rangeFloat(1.2, 3);
        enemy.wanderAngle = this.rng.angle();
      }
      if (dist(enemy.x, enemy.y, enemy.homeX, enemy.homeY) > 1.6) {
        moveAngle = Math.atan2(enemy.homeY - enemy.y, enemy.homeX - enemy.x);
      } else {
        moveAngle = enemy.wanderAngle;
        moveSpeed *= 0.32;
      }
    } else if (enemy.state === "chase" || enemy.state === "attack") {
      const goalX = canSee ? player.x : (enemy.lastSeenX ?? player.x);
      const goalY = canSee ? player.y : (enemy.lastSeenY ?? player.y);
      enemy.repathTimer -= dt;
      if (enemy.repathTimer <= 0 || enemy.path.length === 0) {
        enemy.path = this.findPath(enemy.x, enemy.y, goalX, goalY);
        enemy.pathIndex = 0;
        enemy.repathTimer = 0.45;
      }
      while (enemy.pathIndex < enemy.path.length
        && dist(enemy.x, enemy.y, enemy.path[enemy.pathIndex].x, enemy.path[enemy.pathIndex].y) < 0.22) {
        enemy.pathIndex++;
      }
      if (canSee && distance < 2.2) {
        moveAngle = Math.atan2(player.y - enemy.y, player.x - enemy.x);
      } else if (enemy.pathIndex < enemy.path.length) {
        const node = enemy.path[enemy.pathIndex];
        moveAngle = Math.atan2(node.y - enemy.y, node.x - enemy.x);
      } else {
        moveAngle = Math.atan2(goalY - enemy.y, goalX - enemy.x);
      }
      if (spec.ranged && canSee && distance < spec.keepDistance) {
        moveAngle = Math.atan2(enemy.y - player.y, enemy.x - player.x);
        moveSpeed *= 0.85;
      }
      if (enemy.type === "dasher" && canSee) {
        enemy.dashTimer -= dt;
        if (enemy.dashing > 0) {
          enemy.dashing -= dt;
          moveSpeed = spec.dashSpeed;
          moveAngle = enemy.dashAngle;
          this.fx.trailPoint(enemy.x * 32, enemy.y * 32, 13, 3);
        } else if (enemy.dashTimer <= 0 && distance > 1.4 && distance < 5) {
          enemy.dashing = 0.42;
          enemy.dashAngle = Math.atan2(player.y - enemy.y, player.x - enemy.x);
          enemy.dashTimer = this.rng.rangeFloat(1.6, 2.8);
          this.fx.cloudPuff(enemy.x * 32, enemy.y * 32, 10, 0.7);
        }
      }
      if (canSee && distance <= spec.attackRange && enemy.attackTimer <= 0) {
        enemy.attackTimer = spec.attackCooldown;
        if (spec.ranged) {
          const angle = Math.atan2(player.y - enemy.y, player.x - enemy.x);
          this.projectiles.push({
            x: enemy.x + Math.cos(angle) * 0.4,
            y: enemy.y + Math.sin(angle) * 0.4,
            vx: Math.cos(angle) * 5.4,
            vy: Math.sin(angle) * 5.4,
            radius: 0.14,
            damage: spec.damage,
            splash: 0,
            fromPlayer: false,
            kind: "lemon",
            life: 3,
          });
          this.sfx.schedule("shoot");
        } else {
          this.damagePlayer(spec.damage, enemy.type);
          this.fx.hitSparks(player.x * 32, player.y * 32, enemy.angle, 16);
        }
      }
    }
    if (moveAngle !== null && !(spec.ranged && canSee && distance <= spec.attackRange && distance >= spec.keepDistance)) {
      enemy.angle = turnToward(enemy.angle, moveAngle, 5.5 * dt);
      const stepX = Math.cos(moveAngle) * moveSpeed * dt;
      const stepY = Math.sin(moveAngle) * moveSpeed * dt;
      const beforeX = enemy.x;
      const beforeY = enemy.y;
      this.moveCircle(enemy, stepX, stepY, spec.radius);
      if (dist(beforeX, beforeY, enemy.x, enemy.y) < moveSpeed * dt * 0.2) {
        const door = this.doors.find((d) => dist(d.x, d.y, enemy.x, enemy.y) < 1.25 && d.open < 0.72);
        if (door) this.openDoor(door);
        enemy.repathTimer = Math.min(enemy.repathTimer, 0.08);
      }
    }
    for (const other of this.enemies) {
      if (other === enemy || !other.alive) continue;
      const separation = dist(enemy.x, enemy.y, other.x, other.y);
      const minDistance = spec.radius + ENEMY_TYPES[other.type].radius + 0.04;
      if (separation > 0.001 && separation < minDistance) {
        const push = (minDistance - separation) * 0.5;
        const angle = Math.atan2(enemy.y - other.y, enemy.x - other.x);
        this.moveCircle(enemy, Math.cos(angle) * push, Math.sin(angle) * push, spec.radius);
      }
    }
  }
  updateProjectiles(dt) {
    const survivors = [];
    for (const projectile of this.projectiles) {
      projectile.life -= dt;
      let exploded = false;
      const steps = Math.max(1, Math.ceil(Math.hypot(projectile.vx, projectile.vy) * dt / 0.08));
      for (let i = 0; i < steps && !exploded; i++) {
        projectile.x += (projectile.vx * dt) / steps;
        projectile.y += (projectile.vy * dt) / steps;
        if (this.isSolidAt(projectile.x, projectile.y)) exploded = true;
        if (projectile.fromPlayer) {
          for (const enemy of this.enemies) {
            if (!enemy.alive) continue;
            if (dist(projectile.x, projectile.y, enemy.x, enemy.y) < ENEMY_TYPES[enemy.type].radius + projectile.radius) {
              exploded = true;
              break;
            }
          }
        } else if (dist(projectile.x, projectile.y, this.player.x, this.player.y) < this.player.radius + projectile.radius) {
          this.damagePlayer(projectile.damage, projectile.kind);
          exploded = true;
        }
      }
      if (exploded && projectile.fromPlayer && projectile.splash > 0) {
        this.fx.explosion(projectile.x * 32, projectile.y * 32, { count: 70, power: 1.15 });
        this.sfx.schedule("explosion");
        for (const enemy of this.enemies) {
          if (!enemy.alive) continue;
          const distance = dist(projectile.x, projectile.y, enemy.x, enemy.y);
          if (distance <= projectile.splash + ENEMY_TYPES[enemy.type].radius) {
            const falloff = clamp(1 - distance / (projectile.splash * 1.5), 0.25, 1);
            const angle = Math.atan2(enemy.y - projectile.y, enemy.x - projectile.x);
            const result = this.damageEnemy(enemy, projectile.damage * falloff, angle, distance < 0.45);
            this.stats.hits++;
            if (result.killed) this.comboTimer = 4;
          }
        }
        const playerDistance = dist(projectile.x, projectile.y, this.player.x, this.player.y);
        if (playerDistance < projectile.splash * 0.65) this.damagePlayer(12, "own sata");
      } else if (exploded) {
        this.fx.hitSparks(projectile.x * 32, projectile.y * 32, Math.atan2(-projectile.vy, -projectile.vx), 14);
      }
      if (!exploded && projectile.life > 0) {
        survivors.push(projectile);
        if (projectile.kind === "sata") this.fx.trailPoint(projectile.x * 32, projectile.y * 32, 14, 2.4);
      }
    }
    this.projectiles = survivors;
  }
  update(dt, input = {}) {
    if (!(dt >= 0)) throw new RangeError("dt must not be negative");
    const step = Math.min(dt, 0.05);
    this.stateTimer += step;
    this.stats.timePlayed += step;
    this.messages = this.messages.filter((m) => (m.timer -= step) > 0);
    this.tracers = this.tracers.filter((t) => (t.timer -= step) > 0);
    if (this.comboTimer > 0) {
      this.comboTimer -= step;
      if (this.comboTimer <= 0) this.combo = 0;
    }
    this.fx.update(step);
    this.sfx.update(step);
    if (this.state === "levelclear") {
      if (input.use || input.fire || this.stateTimer > 2.4) this.nextLevel();
      return this.state;
    }
    if (this.state !== "playing") return this.state;
    this.levelTime += step;
    this.updatePlayer(step, input);
    this.updateDoors(step);
    for (const enemy of this.enemies) this.updateEnemy(enemy, step);
    this.updateProjectiles(step);
    for (const pickup of this.pickups) pickup.bobPhase += step * 3.2;
    return this.state;
  }
  enemiesAlive() {
    return this.enemies.filter((enemy) => enemy.alive).length;
  }
  accuracy() {
    return this.stats.shots === 0 ? 1 : this.stats.hits / this.stats.shots;
  }
  summary() {
    return {
      state: this.state,
      level: this.levelIndex + 1,
      levelName: this.definition.name,
      score: this.score,
      hp: this.player.hp,
      armor: this.player.armor,
      weapon: this.player.weapon,
      ammo: { ...this.player.ammo },
      hasKey: this.hasKey,
      enemiesAlive: this.enemiesAlive(),
      enemiesTotal: this.enemies.length,
      levelTime: this.levelTime,
      combo: this.combo,
      bestCombo: this.bestCombo,
      accuracy: this.accuracy(),
      stats: { ...this.stats },
    };
  }
  serialize() {
    return {
      version: 1,
      seed: this.seed,
      rng: this.rng.snapshot(),
      levelIndex: this.levelIndex,
      score: this.score,
      combo: this.combo,
      bestCombo: this.bestCombo,
      hasKey: this.hasKey,
      levelTime: this.levelTime,
      stats: { ...this.stats },
      player: {
        x: this.player.x, y: this.player.y, angle: this.player.angle,
        hp: this.player.hp, armor: this.player.armor,
        weapon: this.player.weapon, unlocked: { ...this.player.unlocked }, ammo: { ...this.player.ammo },
      },
      enemies: this.enemies.map((e) => ({ id: e.id, x: e.x, y: e.y, hp: e.hp, alive: e.alive, alerted: e.alerted })),
      pickupsTaken: this.pickups.filter((p) => p.taken).map((p) => p.id),
      doors: this.doors.map((d) => ({ tx: d.tx, ty: d.ty, open: d.open, state: d.state })),
    };
  }
  static deserialize(data, options = {}) {
    const game = new RaycasterGame({ seed: data.seed, levelIndex: data.levelIndex, ...options });
    game.rng.restore(data.rng);
    game.score = data.score;
    game.combo = data.combo;
    game.bestCombo = data.bestCombo;
    game.hasKey = data.hasKey;
    game.levelTime = data.levelTime;
    game.stats = { ...data.stats };
    Object.assign(game.player, data.player);
    for (const saved of data.enemies) {
      const enemy = game.enemies.find((e) => e.id === saved.id);
      if (enemy) Object.assign(enemy, saved, { state: saved.alive ? (saved.alerted ? "chase" : "idle") : "dead" });
    }
    const taken = new Set(data.pickupsTaken);
    for (const pickup of game.pickups) pickup.taken = taken.has(pickup.id);
    for (const saved of data.doors) {
      const door = game.doorAt(saved.tx, saved.ty);
      if (door) {
        door.open = saved.open;
        door.state = saved.state;
        if (door.open >= 1) game.raycaster.setTile(door.tx, door.ty, 0);
      }
    }
    return game;
  }
  checksum() {
    const parts = [
      this.levelIndex, this.score, Math.round(this.player.x * 1000), Math.round(this.player.y * 1000),
      Math.round(this.player.angle * 1000), this.player.hp, this.hasKey ? 1 : 0,
    ];
    for (const enemy of this.enemies) parts.push(enemy.id, Math.round(enemy.x * 100), Math.round(enemy.y * 100), Math.ceil(enemy.hp), enemy.alive ? 1 : 0);
    return checksumString(parts.join(","));
  }
  buildSprites() {
    const sprites = [];
    for (const pickup of this.pickups) {
      if (pickup.taken) continue;
      sprites.push({
        x: pickup.x,
        y: pickup.y,
        sprite: makePickupSprite(pickup.kind),
        scale: pickup.kind === "key" ? 0.62 : 0.52,
        yOffset: Math.sin(pickup.bobPhase) * 5 + 12,
      });
    }
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      const spec = ENEMY_TYPES[enemy.type];
      sprites.push({
        x: enemy.x,
        y: enemy.y,
        sprite: makeEnemySprite(enemy.flashTimer > 0 ? 15 : spec.color, enemy.type === "tank" ? 13 : 5),
        scale: enemy.type === "tank" ? 1.25 : 0.92,
        yOffset: 0,
      });
    }
    for (const projectile of this.projectiles) {
      sprites.push({
        x: projectile.x,
        y: projectile.y,
        sprite: makePickupSprite(projectile.kind === "sata" ? "sata" : "star"),
        scale: 0.34,
        yOffset: -4,
      });
    }
    return sprites;
  }
  render(fb) {
    const player = this.player;
    const bob = Math.sin(player.bobPhase) * 4 * player.bobAmount;
    const horizon = Math.floor(fb.height / 2 + player.pitch * fb.height * 0.5 + bob);
    const depth = this.raycaster.render(fb, { x: player.x, y: player.y, angle: player.angle }, {
      fov: Math.PI / 3,
      horizon,
      ceilingColor: this.definition.ceiling,
      floorColor: this.definition.floor,
      floorTexture: "checker",
      ceilingTexture: "cloud",
      fogDistance: 20,
      sprites: this.buildSprites(),
    });
    this.renderWeapon(fb);
    this.renderHud(fb);
    if (player.hurtTimer > 0) this.renderVignette(fb, 12, player.hurtTimer / 0.45);
    if (player.invulnTimer > 2) this.renderVignette(fb, 14, 0.35);
    if (this.state === "gameover") {
      drawStamp(fb, fb.width / 2, fb.height / 2, "GAME OVER", { color: 12, scale: 3, subtext: `SCORE ${this.score}` });
    } else if (this.state === "levelclear") {
      drawStamp(fb, fb.width / 2, fb.height / 2, "LEVEL CLEAR!", { color: 10, scale: 3, subtext: this.definition.name });
    } else if (this.state === "won") {
      drawStamp(fb, fb.width / 2, fb.height / 2, "SATA CHAMPION", { color: 14, scale: 3, subtext: `SCORE ${this.score}` });
    }
    return depth;
  }
  renderWeapon(fb) {
    const player = this.player;
    const cx = Math.floor(fb.width / 2);
    const baseY = fb.height - 54 + Math.round(Math.abs(Math.sin(player.bobPhase)) * 5 * player.bobAmount + player.recoil * 14);
    let drawn = 0;
    if (player.weapon === "sataCannon") {
      drawn += fillRect(fb, cx - 13, baseY, 26, 58, 6);
      drawn += fillRect(fb, cx - 8, baseY - 16, 16, 20, 4);
      drawn += drawSataAndagi(fb, cx, baseY - 24, 13);
    } else if (player.weapon === "scatter") {
      drawn += fillRect(fb, cx - 20, baseY + 8, 40, 50, 5);
      drawn += fillRect(fb, cx - 24, baseY - 8, 14, 26, 8);
      drawn += fillRect(fb, cx + 10, baseY - 8, 14, 26, 8);
      drawn += fillCircle(fb, cx - 17, baseY - 10, 6, 0);
      drawn += fillCircle(fb, cx + 17, baseY - 10, 6, 0);
    } else {
      drawn += fillRect(fb, cx - 9, baseY, 18, 56, 13);
      drawn += fillRect(fb, cx - 5, baseY - 22, 10, 26, 8);
      drawn += fillCircle(fb, cx, baseY - 26, 6, 11);
      drawn += fillCircle(fb, cx, baseY - 26, 3, 15);
    }
    if (player.muzzleTimer > 0) {
      const flashY = player.weapon === "sataCannon" ? baseY - 44 : baseY - 38;
      drawn += drawStar(fb, cx, flashY, 20, 7, 6, 14, 15);
      drawn += fillCircle(fb, cx, flashY, 6, 15);
    }
    drawn += drawCrosshair(fb, cx, Math.floor(fb.height / 2), 9, 15, 4);
    return drawn;
  }
  renderVignette(fb, color, strength) {
    let drawn = 0;
    const band = Math.max(4, Math.round(26 * clamp01(strength)));
    for (let i = 0; i < band; i += 2) {
      drawn += fb.hLine(0, i, fb.width, color);
      drawn += fb.hLine(0, fb.height - 1 - i, fb.width, color);
      drawn += fb.vLine(i, 0, fb.height, color);
      drawn += fb.vLine(fb.width - 1 - i, 0, fb.height, color);
    }
    return drawn;
  }
  renderHud(fb) {
    const player = this.player;
    let drawn = 0;
    drawn += fillRect(fb, 0, fb.height - 46, fb.width, 46, 0);
    drawn += fb.hLine(0, fb.height - 46, fb.width, 13);
    drawn += drawHearts(fb, 10, fb.height - 40, player.hp, player.maxHp);
    drawn += this.font.drawText(fb, `HP ${Math.ceil(player.hp)}`, 78, fb.height - 38, { color: 15 });
    drawn += drawBar(fb, 10, fb.height - 20, 120, 9, player.armor / player.maxArmor, 11, 8, 15);
    drawn += this.font.drawText(fb, `ARMOR ${Math.ceil(player.armor)}`, 136, fb.height - 21, { color: 11 });
    const weapon = WEAPONS[player.weapon];
    drawn += this.font.drawText(fb, weapon.name, fb.width - 210, fb.height - 40, { color: 14 });
    drawn += this.font.drawText(fb, `${weapon.ammoType.toUpperCase()} ${player.ammo[weapon.ammoType]}`, fb.width - 210, fb.height - 24, { color: 15, scale: 2 });
    drawn += this.font.drawText(fb, `SCORE ${this.score}`, 10, 8, { color: 15, scale: 2 });
    if (this.combo >= 3) {
      drawn += this.font.drawText(fb, `COMBO x${this.combo}`, 10, 28, { color: 14 });
      drawn += drawBar(fb, 10, 40, 90, 6, this.comboTimer / 4, 14, 8, 15);
    }
    drawn += this.font.drawText(fb, `${this.definition.name}  ${this.enemiesAlive()} clouds left`, fb.width / 2, 8, { color: 15, align: "center" });
    if (this.hasKey) drawn += this.font.drawText(fb, "KEY: YES -> EXIT!", fb.width / 2, 20, { color: 14, align: "center" });
    this.messages.forEach((entry, i) => {
      drawn += this.font.drawText(fb, entry.text, fb.width / 2, 44 + i * 12, { color: entry.color, align: "center" });
    });
    drawn += this.renderMinimap(fb, fb.width - 118, 34, 5);
    drawn += this.renderCompass(fb);
    if (player.speedBoostTimer > 0) {
      drawn += drawSataAndagi(fb, 24, 64, 9);
      drawn += this.font.drawText(fb, "SATA SPEED!", 38, 60, { color: 14 });
    }
    return drawn;
  }
  renderMinimap(fb, x, y, cell) {
    let drawn = 0;
    drawn += fillRect(fb, x - 3, y - 3, this.width * cell + 6, this.height * cell + 6, 0);
    for (let ty = 0; ty < this.height; ty++) {
      for (let tx = 0; tx < this.width; tx++) {
        let color = 8;
        if (this.isSolidTile(tx, ty)) color = 7;
        if (tx === this.exit.tx && ty === this.exit.ty) color = this.hasKey ? 10 : 12;
        const door = this.doorAt(tx, ty);
        if (door) color = door.open > 0.72 ? 10 : 6;
        drawn += fb.fillRect(x + tx * cell, y + ty * cell, cell - 1, cell - 1, color);
      }
    }
    for (const pickup of this.pickups) {
      if (pickup.taken) continue;
      drawn += fb.fillRect(x + pickup.x * cell - 1, y + pickup.y * cell - 1, 3, 3, pickup.kind === "key" ? 14 : 13);
    }
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      drawn += fb.fillRect(x + enemy.x * cell - 1, y + enemy.y * cell - 1, 3, 3, 12);
    }
    const px = x + this.player.x * cell;
    const py = y + this.player.y * cell;
    drawn += fillCircle(fb, px, py, 3, 15);
    drawn += drawLine(fb, px, py, px + Math.cos(this.player.angle) * 11, py + Math.sin(this.player.angle) * 11, 14);
    return drawn;
  }
  renderCompass(fb) {
    const cx = Math.floor(fb.width / 2);
    let drawn = fillRect(fb, cx - 90, fb.height - 62, 180, 12, 0);
    const directions = [["N", -Math.PI / 2], ["E", 0], ["S", Math.PI / 2], ["W", Math.PI]];
    for (const [label, angle] of directions) {
      const diff = angleDiff(this.player.angle, angle);
      if (Math.abs(diff) > 1.1) continue;
      const x = cx + diff * 78;
      drawn += this.font.drawText(fb, label, x, fb.height - 60, { color: label === "N" ? 12 : 15, align: "center" });
    }
    const exitAngle = Math.atan2(this.exit.y - this.player.y, this.exit.x - this.player.x);
    const exitDiff = angleDiff(this.player.angle, exitAngle);
    if (Math.abs(exitDiff) <= 1.1) {
      drawn += fillCircle(fb, cx + exitDiff * 78, fb.height - 56, 3, this.hasKey ? 10 : 14);
    }
    drawn += drawLine(fb, cx, fb.height - 62, cx, fb.height - 51, 14);
    return drawn;
  }
}
export function createRaycasterGame(options = {}) {
  return new RaycasterGame(options);
}
