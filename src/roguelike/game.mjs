import { Rng } from "./rng.mjs";
import { Grid, TILE, key, chebyshev } from "./grid.mjs";
import { generateDungeon, roomAt } from "./dungeon.mjs";
import { VisibilityMap } from "./fov.mjs";
import { Scheduler, ACTION_COSTS } from "./scheduler.mjs";
import {
  createPlayer, createMonster, monsterKeysForDepth, isAlive,
  actorAt, occupiedSet, serializeActor, deserializeActor,
} from "./entity.mjs";
import { meleeAttack, rangedAttack } from "./combat.mjs";
import { Inventory, equipItem, unequipItem, emptyEquipment } from "./inventory.mjs";
import { generateItem, rollLoot, lootTableForMonster, useConsumable, ITEM_DEFS } from "./items.mjs";
import { applyClass, gainXp, xpAwardForKill, CLASS_DEFS } from "./leveling.mjs";
import { decideAction, alertNearby } from "./ai.mjs";
import { tickEffects, canAct, effectiveSight } from "./effects.mjs";
import { castSpell, knownSpellsForClass } from "./spells.mjs";
import { areaAttack } from "./combat.mjs";

export class Game {
  constructor(options = {}) {
    this.seed = options.seed ?? "sata-andagi";
    this.rng = new Rng(this.seed);
    this.width = options.width ?? 60;
    this.height = options.height ?? 40;
    this.depth = options.depth ?? 1;
    this.turn = 0;
    this.log = [];
    this.actors = [];
    this.groundItems = [];
    this.scheduler = new Scheduler();
    this.player = createPlayer({ name: options.playerName ?? "Osaka" });
    applyClass(this.player, options.classId ?? "cloudDreamer");
    this.player.equipment = emptyEquipment();
    this.inventory = new Inventory({ capacity: 28, maxWeight: 130 });
    this.inventories = new Map([[this.player.id, this.inventory]]);
    this.visibility = new VisibilityMap(this.width, this.height);
    this.dungeonKind = options.dungeonKind ?? null;
    this.grid = null;
    this.rooms = [];
    this.start = null;
    this.exit = null;
    this.gameOver = false;
    this.victory = false;
    this.kills = 0;
    this.goldCollected = 0;
    this.generateLevel(this.depth, { first: true });
    this.giveStartingKit();
  }
  giveStartingKit() {
    const def = CLASS_DEFS[this.player.classId];
    for (const defId of def?.startingItems ?? []) {
      const item = generateItem(this.rng, { defId, depth: 1, rarity: "common", qty: defId === "arrow" ? 24 : 1 });
      if (item.slot && ITEM_DEFS[defId].slot) {
        this.inventory.add(item);
        equipItem(this.player, this.inventory, item.id);
      } else {
        this.inventory.add(item);
      }
    }
    this.inventory.add(generateItem(this.rng, { defId: "ration", qty: 2 }));
    this.inventory.add(generateItem(this.rng, { defId: "torch", qty: 1 }));
  }
  generateLevel(depth, options = {}) {
    this.depth = depth;
    const dungeonRng = this.rng.fork(`level-${depth}`);
    const dungeon = generateDungeon(dungeonRng, {
      width: this.width,
      height: this.height,
      depth,
      kind: this.dungeonKind ?? undefined,
    });
    this.grid = dungeon.grid;
    this.rooms = dungeon.rooms;
    this.doors = dungeon.doors;
    this.start = dungeon.start;
    this.exit = dungeon.exit;
    this.dungeonKindUsed = dungeon.kind;
    this.player.x = this.start.x;
    this.player.y = this.start.y;
    this.actors = [this.player];
    this.groundItems = [];
    this.scheduler = new Scheduler();
    this.scheduler.add(this.player);
    this.visibility = new VisibilityMap(this.width, this.height);
    this.spawnMonsters(depth);
    this.spawnGroundLoot(depth);
    this.updateVisibility();
    if (!options.first) this.addLog(`descended to depth ${depth} (${dungeon.kind})`);
    return dungeon;
  }
  spawnMonsters(depth) {
    const occupied = occupiedSet(this.actors);
    const count = Math.min(28, 6 + depth * 3 + this.rng.int(0, 4));
    const keys = monsterKeysForDepth(depth);
    let spawned = 0;
    let guard = 0;
    while (spawned < count && guard++ < 900) {
      const room = this.rng.pick(this.rooms.slice(1).length ? this.rooms.slice(1) : this.rooms);
      let x;
      let y;
      if (room && this.rooms.length > 1 && this.rng.chance(70)) {
        x = this.rng.int(room.x, room.x + room.w - 1);
        y = this.rng.int(room.y, room.y + room.h - 1);
      } else {
        const point = this.grid.randomWalkable(
          this.rng,
          (px, py) => chebyshev({ x: px, y: py }, this.player) >= 6 && !occupied.has(key(px, py)),
        );
        if (!point) break;
        x = point.x;
        y = point.y;
      }
      if (!this.grid.isWalkable(x, y)) continue;
      if (occupied.has(key(x, y))) continue;
      if (chebyshev({ x, y }, this.player) < 6) continue;
      const defId = this.rng.pick(keys);
      const monster = createMonster(defId, this.rng, { x, y, depth });
      if (room?.kind === "nest") monster.state = "idle";
      if (room?.kind === "crypt" && this.rooms.length > 1 && !monster.undead && guard < 400) continue;
      this.actors.push(monster);
      this.scheduler.add(monster);
      occupied.add(key(x, y));
      spawned++;
    }
    if (depth % 5 === 0) {
      const bossRoom = this.rooms[this.rooms.length - 1];
      const boss = createMonster(depth >= 10 ? "dragonWhelp" : "troll", this.rng, {
        x: this.exit.x, y: Math.max(1, this.exit.y - 1), depth: depth + 2,
      });
      boss.name = `guardian of depth ${depth}`;
      boss.maxHp = Math.round(boss.maxHp * 1.8);
      boss.hp = boss.maxHp;
      if (this.grid.isWalkable(boss.x, boss.y) && !actorAt(this.actors, boss.x, boss.y)) {
        this.actors.push(boss);
        this.scheduler.add(boss);
      }
      void bossRoom;
    }
    return spawned;
  }
  spawnGroundLoot(depth) {
    const occupied = new Set(this.groundItems.map((item) => key(item.x, item.y)));
    for (const room of this.rooms) {
      const rolls = room.kind === "treasure" ? 3 : room.kind === "armory" ? 2 : this.rng.chance(42) ? 1 : 0;
      for (let i = 0; i < rolls; i++) {
        const items = rollLoot(this.rng, room.kind === "treasure" ? "chest" : "humanoid", {
          depth, rolls: 1,
        });
        for (const item of items) {
          const point = this.randomFloorInRoom(room, occupied);
          if (!point) continue;
          item.x = point.x;
          item.y = point.y;
          this.groundItems.push(item);
          occupied.add(key(point.x, point.y));
        }
      }
    }
    let scatterGuard = 0;
    while (this.groundItems.length < 5 && scatterGuard++ < 12) {
      const point = this.grid.randomWalkable(
        this.rng,
        (px, py) => !occupied.has(key(px, py)) && chebyshev({ x: px, y: py }, this.player) >= 3,
      );
      if (!point) break;
      const items = rollLoot(this.rng, "humanoid", { depth, rolls: 1 });
      for (const item of items) {
        item.x = point.x;
        item.y = point.y;
        this.groundItems.push(item);
        occupied.add(key(point.x, point.y));
      }
    }
    return this.groundItems.length;
  }
  randomFloorInRoom(room, occupied = new Set()) {
    for (let attempt = 0; attempt < 40; attempt++) {
      const x = this.rng.int(room.x, room.x + room.w - 1);
      const y = this.rng.int(room.y, room.y + room.h - 1);
      if (this.grid.isWalkable(x, y) && !occupied.has(key(x, y))) return { x, y };
    }
    return null;
  }
  addLog(message) {
    this.log.push({ turn: this.turn, depth: this.depth, message });
    if (this.log.length > 400) this.log.splice(0, this.log.length - 400);
    return message;
  }
  updateVisibility() {
    const result = this.visibility.update(this.grid, this.player, effectiveSight(this.player));
    const room = roomAt(this.rooms, this.player.x, this.player.y);
    if (room && !room.visited) {
      room.visited = true;
      if (room.kind !== "normal" && room.kind !== "entrance") {
        this.addLog(`entered a ${room.kind}`);
      }
    }
    return result;
  }
  worldView() {
    return { grid: this.grid, actors: this.actors, turn: this.turn, depth: this.depth };
  }
  actorById(id) {
    return this.actors.find((actor) => actor.id === id) ?? null;
  }
  livingMonsters() {
    return this.actors.filter((actor) => actor.kind === "monster" && isAlive(actor));
  }
  tryMove(actor, dx, dy) {
    const x = actor.x + dx;
    const y = actor.y + dy;
    if (!this.grid.inBounds(x, y)) return { ok: false, reason: "out-of-bounds" };
    const tile = this.grid.get(x, y);
    if (tile === TILE.DOOR_CLOSED) {
      this.grid.set(x, y, TILE.DOOR_OPEN);
      return { ok: true, openedDoor: true, x: actor.x, y: actor.y, cost: ACTION_COSTS.openDoor };
    }
    if (tile === TILE.SECRET_DOOR) {
      return { ok: false, reason: "wall", bumped: true };
    }
    const target = actorAt(this.actors, x, y);
    if (target && target.id !== actor.id) {
      return { ok: false, reason: "occupied", target };
    }
    if (!this.grid.isWalkable(x, y)) return { ok: false, reason: "blocked" };
    if (dx !== 0 && dy !== 0) {
      const sideA = this.grid.isWalkable(actor.x + dx, actor.y);
      const sideB = this.grid.isWalkable(actor.x, actor.y + dy);
      if (!sideA && !sideB) return { ok: false, reason: "corner" };
    }
    actor.x = x;
    actor.y = y;
    const diagonal = dx !== 0 && dy !== 0;
    const hazard = this.applyTileHazard(actor);
    return {
      ok: true, x, y, hazard,
      cost: diagonal ? ACTION_COSTS.moveDiagonal : ACTION_COSTS.move,
    };
  }
  applyTileHazard(actor) {
    const tile = this.grid.get(actor.x, actor.y);
    if (tile === TILE.LAVA) {
      const damage = this.rng.int(4, 10);
      actor.hp -= damage;
      if (actor.hp <= 0) {
        actor.hp = 0;
        actor.alive = false;
      }
      return { type: "lava", damage };
    }
    if (tile === TILE.TRAP && this.rng.chance(72)) {
      const damage = this.rng.int(2, 8);
      actor.hp -= damage;
      if (actor.hp <= 0) {
        actor.hp = 0;
        actor.alive = false;
      }
      this.grid.set(actor.x, actor.y, TILE.FLOOR);
      return { type: "trap", damage };
    }
    return null;
  }
  handleKill(killer, victim) {
    if (isAlive(victim)) return null;
    this.scheduler.remove(victim.id);
    const events = [];
    if (killer && killer.kind === "player") {
      this.kills++;
      const award = xpAwardForKill(killer, victim);
      const result = gainXp(killer, award, this.rng);
      events.push({ type: "xp", amount: award, ...result });
      for (const event of result.events) {
        this.addLog(`${killer.name} reached level ${event.level}!`);
      }
      const loot = rollLoot(this.rng, lootTableForMonster(victim), {
        depth: this.depth,
        rolls: this.rng.chance(55) ? 1 : 2,
      });
      for (const item of loot) {
        item.x = victim.x;
        item.y = victim.y;
        this.groundItems.push(item);
      }
      if (loot.length) events.push({ type: "loot", items: loot.map((item) => item.name) });
    }
    if (victim.kind === "player") {
      this.gameOver = true;
      this.addLog(`${victim.name} has fallen on depth ${this.depth}`);
    } else {
      this.addLog(`${victim.name} dies`);
    }
    return events;
  }
  playerAction(action) {
    if (this.gameOver) return { ok: false, reason: "game-over" };
    if (!canAct(this.player)) {
      return this.advanceWorld(ACTION_COSTS.wait, "incapacitated");
    }
    let cost = ACTION_COSTS.wait;
    let result = { ok: true };
    if (action.type === "move") {
      const target = actorAt(this.actors, this.player.x + action.dx, this.player.y + action.dy);
      if (target && target.kind === "monster") {
        result = meleeAttack(this.player, target, this.rng);
        this.addLog(result.log);
        cost = ACTION_COSTS.attack;
        if (result.killed) this.handleKill(this.player, target);
        else alertNearby(target, this.worldView());
      } else {
        const moved = this.tryMove(this.player, action.dx, action.dy);
        if (!moved.ok) return { ok: false, reason: moved.reason, free: true };
        cost = moved.cost;
        result = moved;
        if (moved.openedDoor) this.addLog("opened a door");
        if (moved.hazard) this.addLog(`${this.player.name} takes ${moved.hazard.damage} ${moved.hazard.type} damage`);
        if (!isAlive(this.player)) this.handleKill(null, this.player);
      }
    } else if (action.type === "wait") {
      cost = ACTION_COSTS.wait;
      result = { ok: true, waited: true };
    } else if (action.type === "pickup") {
      result = this.pickupAtPlayer();
      if (!result.ok) return { ...result, free: true };
      cost = ACTION_COSTS.pickup;
    } else if (action.type === "descend") {
      if (this.grid.get(this.player.x, this.player.y) !== TILE.STAIRS_DOWN) {
        return { ok: false, reason: "no-stairs", free: true };
      }
      this.generateLevel(this.depth + 1);
      cost = ACTION_COSTS.descend;
      result = { ok: true, descended: true, depth: this.depth };
    } else if (action.type === "useItem") {
      result = this.useItem(action.itemId, action);
      if (!result.ok) return { ...result, free: true };
      cost = ACTION_COSTS.useItem;
    } else if (action.type === "equip") {
      result = equipItem(this.player, this.inventory, action.itemId);
      if (!result.ok) return { ...result, free: true };
      cost = ACTION_COSTS.equip;
    } else if (action.type === "unequip") {
      result = unequipItem(this.player, this.inventory, action.slot);
      if (!result.ok) return { ...result, free: true };
      cost = ACTION_COSTS.equip;
    } else if (action.type === "cast") {
      const target = action.targetId ? this.actorById(action.targetId) : null;
      result = castSpell(this.player, action.spell, this.worldView(), this.rng, {
        target, center: action.center,
      });
      if (!result.ok) return { ...result, free: true };
      this.addLog(result.log);
      cost = ACTION_COSTS.cast;
      if (target && result.killed) this.handleKill(this.player, target);
      for (const hit of result.results ?? []) {
        if (hit.killed) {
          const victim = this.actorById(hit.actorId);
          if (victim) this.handleKill(this.player, victim);
        }
      }
    } else if (action.type === "rangedAttack") {
      const target = this.actorById(action.targetId);
      if (!target) return { ok: false, reason: "no-target", free: true };
      result = rangedAttack(this.player, target, this.rng, this.grid, {
        range: this.player.equipment.weapon?.range ?? 7,
      });
      this.addLog(result.log);
      cost = ACTION_COSTS.attack;
      if (result.killed) this.handleKill(this.player, target);
    } else {
      return { ok: false, reason: "unknown-action", free: true };
    }
    const worldEvents = this.advanceWorld(cost, action.type);
    return { ok: true, result, worldEvents, turn: this.turn, gameOver: this.gameOver };
  }
  pickupAtPlayer() {
    const here = this.groundItems.filter(
      (item) => item.x === this.player.x && item.y === this.player.y,
    );
    if (here.length === 0) return { ok: false, reason: "nothing-here" };
    const picked = [];
    for (const item of here) {
      if (item.defId === "gold") {
        this.player.gold += item.qty ?? 1;
        this.goldCollected += item.qty ?? 1;
        picked.push(item);
        continue;
      }
      const added = this.inventory.add(item);
      if (added.added) picked.push(item);
      else this.addLog(`cannot carry ${item.name}: ${added.reason}`);
    }
    this.groundItems = this.groundItems.filter((item) => !picked.includes(item));
    if (picked.length) {
      this.addLog(`picked up ${picked.map((item) => item.name).join(", ")}`);
    }
    return { ok: picked.length > 0, picked: picked.map((item) => item.name) };
  }
  useItem(itemId, action = {}) {
    const item = this.inventory.getById(itemId);
    if (!item) return { ok: false, reason: "not-found" };
    const result = useConsumable(this.player, item, { inventory: this.inventory });
    if (!result.ok) return result;
    this.inventory.consume(itemId);
    this.addLog(result.log);
    if (result.teleport) {
      const point = this.grid.randomWalkable(this.rng, (x, y) => !actorAt(this.actors, x, y));
      if (point) {
        this.player.x = point.x;
        this.player.y = point.y;
      }
    }
    if (result.fireball) {
      const center = action.center ?? { x: this.player.x + 3, y: this.player.y };
      const hits = areaAttack(center, 2, this.actors, this.rng, {
        minDamage: 8, maxDamage: result.power ?? 16,
        damageType: "fire", excludeId: this.player.id,
      });
      for (const hit of hits) {
        if (hit.killed) {
          const victim = this.actorById(hit.actorId);
          if (victim) this.handleKill(this.player, victim);
        }
      }
      result.hits = hits;
    }
    return result;
  }
  monsterAct(monster) {
    const effectEvents = tickEffects(monster, this.rng);
    if (!isAlive(monster)) {
      this.handleKill(this.player, monster);
      return { action: { type: "die" }, effectEvents };
    }
    const action = decideAction(monster, this.worldView(), this.rng);
    let result = null;
    if (action.type === "move") {
      const moved = this.tryMove(monster, action.dx, action.dy);
      result = moved;
      if (moved.hazard && !isAlive(monster)) this.handleKill(null, monster);
    } else if (action.type === "attack") {
      const target = this.actorById(action.targetId);
      if (target) {
        result = meleeAttack(monster, target, this.rng);
        if (this.visibility.isVisible(monster.x, monster.y)) this.addLog(result.log);
        if (result.killed) this.handleKill(monster, target);
      }
    } else if (action.type === "rangedAttack") {
      const target = this.actorById(action.targetId);
      if (target) {
        result = rangedAttack(monster, target, this.rng, this.grid, {
          range: monster.range ?? 6,
        });
        if (this.visibility.isVisible(monster.x, monster.y)) this.addLog(result.log);
        if (result.killed) this.handleKill(monster, target);
      }
    } else if (action.type === "cast") {
      const target = this.actorById(action.targetId);
      result = castSpell(monster, action.spell, this.worldView(), this.rng, { target });
      if (result.log && this.visibility.isVisible(monster.x, monster.y)) this.addLog(result.log);
      if (target && result.killed) this.handleKill(monster, target);
    }
    return { action, result, effectEvents };
  }
  advanceWorld(playerCost, reason = "wait") {
    const events = [];
    this.turn++;
    const playerEffects = tickEffects(this.player, this.rng);
    events.push(...playerEffects.map((event) => ({ ...event, actorId: this.player.id })));
    if (!isAlive(this.player)) {
      this.handleKill(null, this.player);
      return events;
    }
    if (this.player.mp < this.player.maxMp && this.turn % 4 === 0) this.player.mp++;
    if (this.player.hp < this.player.maxHp && this.turn % 18 === 0) this.player.hp++;
    this.scheduler.spend(this.player, playerCost);
    let guard = 0;
    while (guard++ < 300) {
      const next = this.scheduler.advanceUntilReady();
      if (!next) break;
      if (next.id === this.player.id) break;
      if (!isAlive(next)) {
        this.scheduler.remove(next.id);
        continue;
      }
      const outcome = this.monsterAct(next);
      events.push({ actorId: next.id, ...outcome });
      const cost = outcome.action.type === "move" && outcome.action.dx && outcome.action.dy
        ? ACTION_COSTS.moveDiagonal
        : outcome.action.type === "cast"
          ? ACTION_COSTS.cast
          : ACTION_COSTS[outcome.action.type] ?? ACTION_COSTS.wait;
      this.scheduler.spend(next, cost);
      if (this.gameOver) break;
    }
    this.scheduler.purgeDead();
    this.actors = this.actors.filter((actor) => actor.kind === "player" || isAlive(actor));
    this.updateVisibility();
    void reason;
    return events;
  }
  knownSpells() {
    return knownSpellsForClass(this.player.classId, this.player.level);
  }
  render(options = {}) {
    const overlay = new Map();
    for (const item of this.groundItems) {
      if (this.visibility.isVisible(item.x, item.y)) overlay.set(key(item.x, item.y), "*");
    }
    for (const actor of this.livingMonsters()) {
      if (options.omniscient || this.visibility.isVisible(actor.x, actor.y)) {
        overlay.set(key(actor.x, actor.y), actor.glyph);
      }
    }
    overlay.set(key(this.player.x, this.player.y), "@");
    if (options.omniscient) return this.grid.toAscii(overlay);
    const rows = [];
    for (let y = 0; y < this.grid.height; y++) {
      let row = "";
      for (let x = 0; x < this.grid.width; x++) {
        if (this.visibility.isVisible(x, y)) {
          row += overlay.get(key(x, y)) ?? this.grid.info(x, y).glyph;
        } else if (this.visibility.isExplored(x, y)) {
          const seen = this.visibility.lastSeenTiles.get(key(x, y));
          row += seen === TILE.WALL ? "#" : ".";
        } else {
          row += " ";
        }
      }
      rows.push(row);
    }
    return rows.join("\n");
  }
  stats() {
    return {
      seed: this.seed,
      depth: this.depth,
      turn: this.turn,
      kills: this.kills,
      gold: this.player.gold,
      level: this.player.level,
      hp: this.player.hp,
      maxHp: this.player.maxHp,
      monstersAlive: this.livingMonsters().length,
      explored: this.visibility.explored.size,
      gameOver: this.gameOver,
    };
  }
  toJSON() {
    return {
      version: 1,
      seed: this.seed,
      rng: this.rng.snapshot(),
      width: this.width,
      height: this.height,
      depth: this.depth,
      turn: this.turn,
      kills: this.kills,
      goldCollected: this.goldCollected,
      gameOver: this.gameOver,
      grid: this.grid.toJSON(),
      rooms: this.rooms,
      start: this.start,
      exit: this.exit,
      dungeonKind: this.dungeonKind,
      dungeonKindUsed: this.dungeonKindUsed,
      player: serializeActor(this.player),
      actors: this.actors.filter((a) => a.kind !== "player").map(serializeActor),
      inventory: this.inventory.toJSON(),
      groundItems: JSON.parse(JSON.stringify(this.groundItems)),
      visibility: this.visibility.toJSON(),
      scheduler: this.scheduler.snapshot(),
      log: this.log.slice(-80),
    };
  }
  static fromJSON(data) {
    const game = Object.create(Game.prototype);
    game.seed = data.seed;
    game.rng = Rng.fromSnapshot(data.rng);
    game.width = data.width;
    game.height = data.height;
    game.depth = data.depth;
    game.turn = data.turn;
    game.kills = data.kills ?? 0;
    game.goldCollected = data.goldCollected ?? 0;
    game.gameOver = data.gameOver ?? false;
    game.victory = false;
    game.log = data.log ?? [];
    game.grid = Grid.fromJSON(data.grid);
    game.rooms = data.rooms ?? [];
    game.start = data.start;
    game.exit = data.exit;
    game.dungeonKind = data.dungeonKind ?? null;
    game.dungeonKindUsed = data.dungeonKindUsed ?? null;
    game.player = deserializeActor(data.player);
    game.actors = [game.player, ...(data.actors ?? []).map(deserializeActor)];
    game.inventory = Inventory.fromJSON(data.inventory);
    game.inventories = new Map([[game.player.id, game.inventory]]);
    game.groundItems = data.groundItems ?? [];
    game.visibility = VisibilityMap.fromJSON(data.visibility);
    game.scheduler = new Scheduler();
    const byId = new Map(game.actors.map((actor) => [actor.id, actor]));
    game.scheduler.restore(data.scheduler, byId);
    for (const actor of game.actors) {
      if (!game.scheduler.has(actor.id) && isAlive(actor)) game.scheduler.add(actor);
    }
    return game;
  }
}
