import { Rng } from "./rng.mjs";
import { World } from "./world.mjs";
import { WorldEcs, isAlive } from "./ecs.mjs";
import { SpatialHash } from "./spatial.mjs";
import { MovementState, MOVE_INPUT, AntiCheatValidator, steeringArrive, steeringFlee, separationForce } from "./movement.mjs";
import { CombatSystem, StatBlock, experienceForKill, levelFromExperience } from "./combat.mjs";
import { Inventory, Wallet, Shop, AuctionHouse, CraftingSystem, rollLoot } from "./economy.mjs";
import { QuestLog, PartyManager, Guild, ChatSystem } from "./social.mjs";
import { ClientView, CharacterRecord, CharacterStore, createSnapshot } from "./replication.mjs";

const MOB_TEMPLATES = Object.freeze({
  meadow_boar: { name: "Meadow Boar", health: 70, strength: 8, agility: 5, intellect: 1, stamina: 8, armor: 10, xp: 45, goldMin: 5, goldMax: 40, speed: 3.6, aggroRadius: 7 },
  field_wolf: { name: "Field Wolf", health: 60, strength: 11, agility: 13, intellect: 2, stamina: 6, armor: 8, xp: 55, goldMin: 0, goldMax: 25, speed: 5.2, aggroRadius: 11 },
  bandit_scout: { name: "Bandit Scout", health: 110, strength: 13, agility: 12, intellect: 6, stamina: 10, armor: 24, xp: 95, goldMin: 80, goldMax: 260, speed: 4.6, aggroRadius: 13 },
  moss_goblin: { name: "Moss Goblin", health: 75, strength: 10, agility: 14, intellect: 5, stamina: 7, armor: 12, xp: 70, goldMin: 20, goldMax: 120, speed: 4.8, aggroRadius: 10 },
  dire_wolf: { name: "Dire Wolf", health: 140, strength: 16, agility: 15, intellect: 2, stamina: 12, armor: 14, xp: 130, goldMin: 0, goldMax: 40, speed: 5.6, aggroRadius: 13 },
  thorn_sprite: { name: "Thorn Sprite", health: 55, strength: 5, agility: 16, intellect: 15, stamina: 5, armor: 6, xp: 85, goldMin: 30, goldMax: 90, speed: 4.2, aggroRadius: 12 },
  stone_goat: { name: "Stone Goat", health: 120, strength: 14, agility: 8, intellect: 1, stamina: 13, armor: 30, xp: 90, goldMin: 0, goldMax: 30, speed: 4, aggroRadius: 6 },
  hill_ogre: { name: "Hill Ogre", health: 320, strength: 24, agility: 5, intellect: 3, stamina: 24, armor: 28, xp: 260, goldMin: 150, goldMax: 500, speed: 3.4, aggroRadius: 12 },
  cave_troll: { name: "Cave Troll", health: 520, strength: 30, agility: 6, intellect: 4, stamina: 34, armor: 42, xp: 520, goldMin: 400, goldMax: 1200, speed: 3.8, aggroRadius: 14 },
  frost_wolf: { name: "Frost Wolf", health: 150, strength: 17, agility: 16, intellect: 6, stamina: 13, armor: 16, xp: 170, goldMin: 10, goldMax: 80, speed: 5.8, aggroRadius: 14 },
  bog_witch: { name: "Bog Witch", health: 130, strength: 6, agility: 9, intellect: 24, stamina: 10, armor: 12, xp: 210, goldMin: 120, goldMax: 420, speed: 4, aggroRadius: 15 },
  dune_scorpion: { name: "Dune Scorpion", health: 160, strength: 19, agility: 11, intellect: 1, stamina: 15, armor: 36, xp: 190, goldMin: 20, goldMax: 110, speed: 4.4, aggroRadius: 11 },
  ember_imp: { name: "Ember Imp", health: 95, strength: 8, agility: 15, intellect: 20, stamina: 8, armor: 10, xp: 180, goldMin: 60, goldMax: 240, speed: 5, aggroRadius: 13 },
  reef_crab: { name: "Reef Crab", health: 85, strength: 12, agility: 6, intellect: 1, stamina: 11, armor: 34, xp: 65, goldMin: 10, goldMax: 70, speed: 2.8, aggroRadius: 6 },
});
export function mobTemplate(kind) {
  return MOB_TEMPLATES[kind] || MOB_TEMPLATES.meadow_boar;
}
export class MmoSimulation {
  constructor(options = {}) {
    this.seed = options.seed ?? 4242;
    this.rng = new Rng(this.seed);
    this.world = new World({ seed: options.worldSeed ?? this.seed, chunkSize: options.chunkSize ?? 32 });
    this.ecs = new WorldEcs();
    this.spatial = new SpatialHash(8);
    this.combat = new CombatSystem(this.ecs, this.rng.fork("combat"));
    this.antiCheat = new AntiCheatValidator();
    this.shop = new Shop("Sata Andagi General Store", {
      health_potion: { quantity: 200 },
      mana_potion: { quantity: 200 },
      bread: { quantity: 500 },
      copper_sword: { quantity: 20 },
      iron_sword: { quantity: 10 },
      leather_armor: { quantity: 15 },
    });
    this.auctionHouse = new AuctionHouse();
    this.crafting = new CraftingSystem(this.rng.fork("crafting"));
    this.parties = new PartyManager();
    this.guilds = new Map();
    this.chat = new ChatSystem();
    this.characterStore = new CharacterStore();
    this.players = new Map();
    this.bots = new Map();
    this.movements = new Map();
    this.inventories = new Map();
    this.wallets = new Map();
    this.questLogs = new Map();
    this.clientViews = new Map();
    this.tickCount = 0;
    this.ticksPerSecond = options.ticksPerSecond ?? 20;
    this.dt = 1 / this.ticksPerSecond;
    this.nextCharacterId = 1;
    this.nextGuildId = 1;
    this.eventLog = [];
    this.world.loadAround(0, 0, 2);
    this.ecs.events.on("death", (event) => this.onDeath(event));
  }
  logEvent(type, data) {
    this.eventLog.push({ tick: this.tickCount, type, ...data });
    if (this.eventLog.length > 1000) {
      this.eventLog.splice(0, this.eventLog.length - 1000);
    }
  }
  findSpawnPosition(preferredX = 0, preferredY = 0) {
    const walkable = this.world.nearestWalkable(preferredX, preferredY, 64);
    if (walkable) {
      return walkable;
    }
    return { x: preferredX, y: preferredY };
  }
  createPlayer(name, options = {}) {
    const characterId = options.characterId ?? this.nextCharacterId++;
    const accountId = options.accountId ?? `account-${characterId}`;
    const spawn = this.findSpawnPosition(options.x ?? 0, options.y ?? 0);
    const level = options.level ?? 1;
    const stats = new StatBlock({
      strength: options.strength ?? 14,
      agility: options.agility ?? 12,
      intellect: options.intellect ?? 12,
      stamina: options.stamina ?? 14,
      armor: options.armor ?? 30,
      level,
    });
    const maxHealth = stats.maxHealthFromStamina();
    const maxMana = stats.maxManaFromIntellect();
    const entityId = this.ecs.createEntity({
      position: { x: spawn.x, y: spawn.y, facing: 0 },
      velocity: { maxSpeed: 6 },
      health: { current: maxHealth, max: maxHealth, regenPerTick: 0.08 },
      mana: { current: maxMana, max: maxMana, regenPerTick: 0.35 },
      identity: { name, kind: "player", faction: options.faction ?? "heroes", level },
      collider: { radius: 0.45, solid: true, canSwim: true },
      player: { accountId, characterId, connected: true },
      respawn: { spawnX: spawn.x, spawnY: spawn.y, respawnTicks: 200 },
    }, ["player"]);
    const abilities = options.abilities || ["slash", "heavy_blow", "fireball", "heal", "whirlwind", "taunt", "shield_wall", "battle_shout", "frost_nova", "poison_stab", "renew"];
    this.combat.register(entityId, stats, { abilities });
    const movement = new MovementState({ x: spawn.x, y: spawn.y, baseSpeed: 6, canSwim: true });
    this.movements.set(entityId, movement);
    const inventory = new Inventory(40);
    inventory.add("health_potion", 3);
    inventory.add("bread", 5);
    inventory.add("copper_sword", 1);
    inventory.equip(inventory.slots.findIndex((slot) => slot && slot.itemId === "copper_sword"));
    this.inventories.set(entityId, inventory);
    this.wallets.set(entityId, new Wallet(2, 50, 0));
    this.questLogs.set(entityId, new QuestLog(characterId));
    this.clientViews.set(entityId, new ClientView(entityId));
    const player = {
      entityId,
      characterId,
      accountId,
      name,
      level,
      experience: options.experience ?? 0,
      isBot: Boolean(options.isBot),
      botState: options.isBot ? { mode: "explore", targetId: null, goalX: spawn.x, goalY: spawn.y, nextDecisionTick: 0, rng: this.rng.fork(`bot-${characterId}`) } : null,
    };
    this.players.set(entityId, player);
    if (player.isBot) {
      this.bots.set(entityId, player);
    }
    this.spatial.insert(entityId, spawn.x, spawn.y, 0.45);
    this.logEvent("player_created", { entityId, name });
    return player;
  }
  spawnMob(kind, x, y, level = 1) {
    const template = mobTemplate(kind);
    const spawn = this.findSpawnPosition(x, y);
    const levelScale = 1 + (level - 1) * 0.22;
    const maxHealth = Math.round(template.health * levelScale);
    const stats = new StatBlock({
      strength: Math.round(template.strength * levelScale),
      agility: template.agility,
      intellect: template.intellect,
      stamina: Math.round(template.stamina * levelScale),
      armor: template.armor,
      level,
    });
    const entityId = this.ecs.createEntity({
      position: { x: spawn.x, y: spawn.y, facing: this.rng.range(0, Math.PI * 2) },
      velocity: { maxSpeed: template.speed },
      health: { current: maxHealth, max: maxHealth, regenPerTick: 0.02 },
      mana: { current: 40, max: 40, regenPerTick: 0.2 },
      identity: { name: template.name, kind, faction: "monsters", level },
      collider: { radius: 0.5, solid: true },
      ai: {
        state: "idle",
        homeX: spawn.x,
        homeY: spawn.y,
        aggroRadius: template.aggroRadius,
        leashRadius: 30,
        wanderSeed: this.rng.int(1, 1000000),
      },
      loot: { tableId: kind, goldMin: template.goldMin, goldMax: template.goldMax, xp: Math.round(template.xp * levelScale) },
      respawn: { spawnX: spawn.x, spawnY: spawn.y, respawnTicks: 400 },
    }, ["mob"]);
    const abilities = template.intellect > 14 ? ["slash", "fireball", "shadow_bolt"] : ["slash", "heavy_blow"];
    this.combat.register(entityId, stats, { abilities });
    this.movements.set(entityId, new MovementState({ x: spawn.x, y: spawn.y, baseSpeed: template.speed }));
    this.spatial.insert(entityId, spawn.x, spawn.y, 0.5);
    return entityId;
  }
  populateMobsAround(x, y, count, radius = 40) {
    const spawnPoints = this.world.spawnPointsNear(x, y, radius);
    const spawned = [];
    for (let i = 0; i < count; i++) {
      if (spawnPoints.length > 0 && i < spawnPoints.length) {
        const point = spawnPoints[i];
        const level = this.rng.int(point.levelBand.min, point.levelBand.max);
        spawned.push(this.spawnMob(point.mobKind, point.x, point.y, level));
      } else {
        const angle = this.rng.range(0, Math.PI * 2);
        const dist = this.rng.range(8, radius);
        spawned.push(this.spawnMob("meadow_boar", x + Math.cos(angle) * dist, y + Math.sin(angle) * dist, 1));
      }
    }
    return spawned;
  }
  syncEntityFromMovement(entityId) {
    const movement = this.movements.get(entityId);
    const position = this.ecs.getComponent(entityId, "position");
    const velocity = this.ecs.getComponent(entityId, "velocity");
    if (!movement || !position) {
      return;
    }
    position.x = movement.x;
    position.y = movement.y;
    position.facing = movement.facing;
    if (velocity) {
      velocity.vx = movement.vx;
      velocity.vy = movement.vy;
    }
    this.spatial.move(entityId, movement.x, movement.y);
  }
  obstaclesNear(entityId, radius = 3) {
    const position = this.ecs.getComponent(entityId, "position");
    if (!position) {
      return [];
    }
    const nearby = this.spatial.queryRadius(position.x, position.y, radius);
    const obstacles = [];
    for (const entry of nearby) {
      if (entry.id === entityId) {
        continue;
      }
      const collider = this.ecs.getComponent(entry.id, "collider");
      if (collider && collider.solid && isAlive(this.ecs, entry.id)) {
        obstacles.push({ x: entry.x, y: entry.y, radius: collider.radius, solid: true });
      }
    }
    return obstacles;
  }
  applyPlayerInput(entityId, input) {
    const player = this.players.get(entityId);
    const movement = this.movements.get(entityId);
    if (!player || !movement || !isAlive(this.ecs, entityId)) {
      return { ok: false, reason: "invalid_player" };
    }
    const combatant = this.combat.get(entityId);
    if (combatant) {
      movement.slowFactor = combatant.moveSpeedFactor();
      if (combatant.isRooted(this.tickCount)) {
        movement.rootedUntilTick = this.tickCount + 1;
      }
    }
    if (input.claimedPosition) {
      const validation = this.antiCheat.validateMovement(entityId, input.claimedPosition, movement, this.tickCount, this.dt, this.world);
      if (!validation.ok) {
        this.logEvent("anticheat_correction", { entityId, problems: validation.problems.map((p) => p.kind) });
        return { ok: false, reason: "anticheat", validation };
      }
    }
    const result = movement.step(this.world, { mask: input.mask || 0, facing: input.facing }, this.dt, this.tickCount, this.obstaclesNear(entityId));
    this.syncEntityFromMovement(entityId);
    if (input.abilityId) {
      const abilityResult = this.combat.useAbility(entityId, input.abilityId, input.targetId ?? null, this.tickCount);
      return { ok: true, movement: result, ability: abilityResult };
    }
    return { ok: true, movement: result };
  }
  moveEntityToward(entityId, targetX, targetY, speedFactor = 1) {
    const movement = this.movements.get(entityId);
    const position = this.ecs.getComponent(entityId, "position");
    if (!movement || !position) {
      return { moved: 0 };
    }
    const combatant = this.combat.get(entityId);
    movement.slowFactor = combatant ? combatant.moveSpeedFactor() : 1;
    if (combatant && combatant.isRooted(this.tickCount)) {
      movement.rootedUntilTick = this.tickCount + 1;
    }
    const arrive = steeringArrive(position, { x: targetX, y: targetY }, movement.baseSpeed * speedFactor, 2.5);
    const neighbors = this.spatial.queryRadius(position.x, position.y, 1.4)
      .filter((entry) => entry.id !== entityId)
      .map((entry) => ({ x: entry.x, y: entry.y }));
    const separation = separationForce(position, neighbors, 1.15);
    const desiredVx = arrive.vx + separation.fx * 2.2;
    const desiredVy = arrive.vy + separation.fy * 2.2;
    const desiredSpeed = Math.hypot(desiredVx, desiredVy);
    if (desiredSpeed < 0.05) {
      const result = movement.step(this.world, { mask: 0, facing: movement.facing }, this.dt, this.tickCount, []);
      this.syncEntityFromMovement(entityId);
      return result;
    }
    movement.facing = Math.atan2(desiredVy, desiredVx);
    const result = movement.step(
      this.world,
      { mask: MOVE_INPUT.FORWARD, facing: movement.facing },
      this.dt,
      this.tickCount,
      this.obstaclesNear(entityId),
    );
    this.syncEntityFromMovement(entityId);
    return result;
  }
  nearestHostile(entityId, radius) {
    const identity = this.ecs.getComponent(entityId, "identity");
    const position = this.ecs.getComponent(entityId, "position");
    if (!identity || !position) {
      return null;
    }
    const candidates = this.spatial.queryRadius(position.x, position.y, radius);
    for (const candidate of candidates) {
      if (candidate.id === entityId) {
        continue;
      }
      if (!isAlive(this.ecs, candidate.id)) {
        continue;
      }
      const otherIdentity = this.ecs.getComponent(candidate.id, "identity");
      if (otherIdentity && otherIdentity.faction !== identity.faction) {
        return candidate;
      }
    }
    return null;
  }
  nearestAllyNeedingHeal(entityId, radius) {
    const identity = this.ecs.getComponent(entityId, "identity");
    const position = this.ecs.getComponent(entityId, "position");
    const candidates = this.spatial.queryRadius(position.x, position.y, radius);
    let best = null;
    let lowestRatio = 0.75;
    for (const candidate of candidates) {
      const otherIdentity = this.ecs.getComponent(candidate.id, "identity");
      const health = this.ecs.getComponent(candidate.id, "health");
      if (!otherIdentity || !health || health.dead) {
        continue;
      }
      if (otherIdentity.faction !== identity.faction) {
        continue;
      }
      const ratio = health.current / health.max;
      if (ratio < lowestRatio) {
        lowestRatio = ratio;
        best = candidate;
      }
    }
    return best;
  }
  tickMobAi(entityId) {
    const ai = this.ecs.getComponent(entityId, "ai");
    const position = this.ecs.getComponent(entityId, "position");
    const health = this.ecs.getComponent(entityId, "health");
    if (!ai || !position || !health || health.dead) {
      return;
    }
    const combatant = this.combat.get(entityId);
    const threatTarget = combatant ? combatant.highestThreatTarget(this.tickCount, (id) => isAlive(this.ecs, id)) : null;
    if (threatTarget !== null) {
      ai.targetId = threatTarget;
      ai.state = "chase";
    }
    const distanceFromHome = Math.hypot(position.x - ai.homeX, position.y - ai.homeY);
    if (distanceFromHome > ai.leashRadius) {
      ai.state = "return";
      ai.targetId = null;
      if (combatant) {
        combatant.clearThreat();
      }
      health.current = Math.min(health.max, health.current + health.max * 0.05);
    }
    if (ai.state === "return") {
      this.moveEntityToward(entityId, ai.homeX, ai.homeY, 1.1);
      if (distanceFromHome < 1.2) {
        ai.state = "idle";
      }
      return;
    }
    if (ai.state === "idle" || ai.state === "wander") {
      const hostile = this.nearestHostile(entityId, ai.aggroRadius);
      if (hostile) {
        ai.targetId = hostile.id;
        ai.state = "chase";
      } else if (this.tickCount >= ai.nextThinkTick) {
        ai.nextThinkTick = this.tickCount + this.rng.int(40, 140);
        const angle = this.rng.range(0, Math.PI * 2);
        const dist = this.rng.range(0, 7);
        ai.wanderX = ai.homeX + Math.cos(angle) * dist;
        ai.wanderY = ai.homeY + Math.sin(angle) * dist;
        ai.state = "wander";
      } else if (ai.wanderX !== undefined) {
        this.moveEntityToward(entityId, ai.wanderX, ai.wanderY, 0.35);
      }
      return;
    }
    if (ai.state === "chase") {
      const targetId = ai.targetId;
      if (targetId === null || !isAlive(this.ecs, targetId)) {
        ai.state = "return";
        ai.targetId = null;
        return;
      }
      const targetPos = this.ecs.getComponent(targetId, "position");
      const dist = Math.hypot(targetPos.x - position.x, targetPos.y - position.y);
      const movement = this.movements.get(entityId);
      if (movement) {
        movement.facing = Math.atan2(targetPos.y - position.y, targetPos.x - position.x);
        this.syncEntityFromMovement(entityId);
      }
      if (health.current / health.max < 0.15 && this.rng.chance(0.01)) {
        ai.state = "flee";
        return;
      }
      if (dist > 2.1) {
        this.moveEntityToward(entityId, targetPos.x, targetPos.y, 1);
      } else {
        const abilityId = combatant && combatant.knownAbilities.has("heavy_blow") && this.rng.chance(0.25)
          ? "heavy_blow"
          : "slash";
        this.combat.useAbility(entityId, abilityId, targetId, this.tickCount);
      }
      return;
    }
    if (ai.state === "flee") {
      const hostile = this.nearestHostile(entityId, 16);
      if (!hostile) {
        ai.state = "return";
        return;
      }
      const flee = steeringFlee(position, hostile, 5, 16);
      this.moveEntityToward(entityId, position.x + flee.vx * 2, position.y + flee.vy * 2, 1.1);
    }
  }
  tickBot(bot) {
    const entityId = bot.entityId;
    if (!isAlive(this.ecs, entityId)) {
      return;
    }
    const state = bot.botState;
    const position = this.ecs.getComponent(entityId, "position");
    const health = this.ecs.getComponent(entityId, "health");
    const questLog = this.questLogs.get(entityId);
    if (questLog && questLog.active.size === 0) {
      const available = questLog.availableQuests(bot.level, this.tickCount);
      if (available.length > 0) {
        questLog.accept(available[0], bot.level, this.tickCount);
      }
    }
    const healTarget = this.nearestAllyNeedingHeal(entityId, 16);
    if (healTarget && this.combat.get(entityId)?.knownAbilities.has("heal")) {
      const result = this.combat.useAbility(entityId, "heal", healTarget.id, this.tickCount);
      if (result.ok) {
        return;
      }
    }
    if (health.current / health.max < 0.3) {
      const inventory = this.inventories.get(entityId);
      if (inventory && inventory.has("health_potion")) {
        inventory.useConsumable("health_potion", health, this.ecs.getComponent(entityId, "mana"));
      }
    }
    if (state.targetId !== null && !isAlive(this.ecs, state.targetId)) {
      state.targetId = null;
      state.mode = "explore";
    }
    if (state.targetId === null) {
      const hostile = this.nearestHostile(entityId, 26);
      if (hostile) {
        state.targetId = hostile.id;
        state.mode = "fight";
      }
    }
    if (state.mode === "fight" && state.targetId !== null) {
      const targetPos = this.ecs.getComponent(state.targetId, "position");
      if (!targetPos) {
        state.targetId = null;
        return;
      }
      const dist = Math.hypot(targetPos.x - position.x, targetPos.y - position.y);
      const movement = this.movements.get(entityId);
      movement.facing = Math.atan2(targetPos.y - position.y, targetPos.x - position.x);
      this.syncEntityFromMovement(entityId);
      if (dist > 2.2) {
        this.moveEntityToward(entityId, targetPos.x, targetPos.y, 1);
        if (dist < 14 && dist > 7 && this.rng.chance(0.08)) {
          this.combat.useAbility(entityId, "fireball", state.targetId, this.tickCount);
        }
      } else {
        const abilityPool = ["slash", "slash", "heavy_blow", "poison_stab", "whirlwind"];
        const abilityId = abilityPool[Math.floor(state.rng.next() * abilityPool.length)];
        const result = this.combat.useAbility(entityId, abilityId, state.targetId, this.tickCount);
        if (!result.ok && result.reason !== "cooldown" && result.reason !== "global_cooldown") {
          this.combat.useAbility(entityId, "slash", state.targetId, this.tickCount);
        }
      }
      return;
    }
    if (this.tickCount >= state.nextDecisionTick) {
      state.nextDecisionTick = this.tickCount + state.rng.int(80, 240);
      const resources = this.world.resourcesNear(position.x, position.y, 36);
      if (resources.length > 0 && state.rng.chance(0.55)) {
        const resource = resources[0];
        state.goalX = resource.x;
        state.goalY = resource.y;
        state.mode = "gather";
        state.resourceId = resource.id;
        state.resourceChunkKey = resource.chunkKey;
      } else {
        const angle = state.rng.range(0, Math.PI * 2);
        const dist = state.rng.range(10, 42);
        state.goalX = position.x + Math.cos(angle) * dist;
        state.goalY = position.y + Math.sin(angle) * dist;
        state.mode = "explore";
      }
    }
    const distToGoal = Math.hypot(state.goalX - position.x, state.goalY - position.y);
    if (distToGoal > 1.2) {
      this.moveEntityToward(entityId, state.goalX, state.goalY, 0.9);
    } else if (state.mode === "gather" && state.resourceId) {
      const chunk = this.world.chunks.get(state.resourceChunkKey);
      if (chunk) {
        const harvested = chunk.harvestResource(state.resourceId, this.world.tickCount);
        if (harvested.ok) {
          const inventory = this.inventories.get(entityId);
          const itemId = harvested.kind;
          try {
            inventory.add(itemId, 1);
          } catch {
            inventory.add("herb", 1);
          }
          const questUpdates = questLog ? questLog.recordEvent("collect", itemId, 1) : [];
          if (questUpdates.length > 0) {
            this.logEvent("quest_progress", { entityId, updates: questUpdates });
          }
        }
      }
      state.mode = "explore";
      state.resourceId = null;
      state.nextDecisionTick = this.tickCount + 20;
    }
    if (questLog) {
      for (const questId of [...questLog.active.keys()]) {
        if (questLog.isComplete(questId)) {
          const turnedIn = questLog.turnIn(questId, this.tickCount, this.inventories.get(entityId), this.wallets.get(entityId));
          if (turnedIn.ok) {
            this.grantExperience(entityId, turnedIn.rewards.xp);
            this.logEvent("quest_completed", { entityId, questId });
          }
        }
      }
    }
  }
  grantExperience(entityId, amount) {
    const player = this.players.get(entityId);
    if (!player) {
      return null;
    }
    const party = this.parties.partyOf(entityId);
    if (party && party.members.length > 1) {
      const levels = new Map(party.members.map((id) => [id, this.players.get(id)?.level || 1]));
      const shares = party.splitExperience(amount, levels);
      const results = [];
      for (const [memberId, share] of shares) {
        results.push(this.grantExperienceDirect(memberId, share));
      }
      return results;
    }
    return this.grantExperienceDirect(entityId, amount);
  }
  grantExperienceDirect(entityId, amount) {
    const player = this.players.get(entityId);
    player.experience += amount;
    const levelResult = levelFromExperience(player.experience);
    let leveledUp = false;
    if (levelResult.level > player.level) {
      leveledUp = true;
      player.level = levelResult.level;
      const identity = this.ecs.getComponent(entityId, "identity");
      identity.level = player.level;
      const combatant = this.combat.get(entityId);
      if (combatant) {
        combatant.stats.level = player.level;
        combatant.stats.strength += 2;
        combatant.stats.stamina += 2;
        const health = this.ecs.getComponent(entityId, "health");
        health.max = combatant.stats.maxHealthFromStamina();
        health.current = health.max;
        const mana = this.ecs.getComponent(entityId, "mana");
        mana.max = combatant.stats.maxManaFromIntellect();
        mana.current = mana.max;
      }
      this.logEvent("level_up", { entityId, level: player.level });
    }
    return { entityId, gained: amount, experience: player.experience, level: player.level, leveledUp };
  }
  onDeath(event) {
    const { killerId, targetId } = event;
    const targetIdentity = this.ecs.getComponent(targetId, "identity");
    const lootComponent = this.ecs.getComponent(targetId, "loot");
    this.logEvent("death", { killerId, targetId, kind: targetIdentity?.kind });
    const killerPlayer = this.players.get(killerId);
    if (killerPlayer && targetIdentity) {
      const questLog = this.questLogs.get(killerId);
      if (questLog) {
        questLog.recordEvent("kill", targetIdentity.kind, 1);
      }
      if (lootComponent) {
        const xp = experienceForKill(targetIdentity.level, killerPlayer.level, lootComponent.xp);
        this.grantExperience(killerId, xp);
        const loot = rollLoot(lootComponent.tableId, this.rng, {
          goldMin: lootComponent.goldMin,
          goldMax: lootComponent.goldMax,
        });
        const party = this.parties.partyOf(killerId);
        if (party && party.members.length > 1) {
          const goldShares = party.splitGold(loot.goldCopper);
          for (const [memberId, share] of goldShares) {
            this.wallets.get(memberId)?.add(share);
          }
          const recipient = party.nextLootRecipient();
          const recipientInventory = this.inventories.get(recipient);
          for (const drop of loot.drops) {
            recipientInventory?.add(drop.itemId, drop.count);
            this.questLogs.get(recipient)?.recordEvent("collect", drop.itemId, drop.count);
          }
        } else {
          this.wallets.get(killerId)?.add(loot.goldCopper);
          const inventory = this.inventories.get(killerId);
          for (const drop of loot.drops) {
            inventory?.add(drop.itemId, drop.count);
            questLog?.recordEvent("collect", drop.itemId, drop.count);
          }
        }
        this.logEvent("loot", { killerId, targetId, gold: loot.goldCopper, drops: loot.drops });
      }
    }
    const targetPlayer = this.players.get(targetId);
    if (targetPlayer) {
      const wallet = this.wallets.get(targetId);
      const penalty = Math.floor(wallet.copperTotal * 0.05);
      wallet.spend(penalty);
      this.logEvent("player_death_penalty", { entityId: targetId, penalty });
    }
  }
  processRespawns() {
    let respawned = 0;
    for (const entityId of this.ecs.query(["health", "respawn", "position"])) {
      const health = this.ecs.getComponent(entityId, "health");
      const respawn = this.ecs.getComponent(entityId, "respawn");
      if (!health.dead || this.tickCount < respawn.respawnAtTick || respawn.respawnAtTick === 0) {
        continue;
      }
      health.dead = false;
      health.current = health.max;
      health.shield = 0;
      const mana = this.ecs.getComponent(entityId, "mana");
      if (mana) {
        mana.current = mana.max;
      }
      const movement = this.movements.get(entityId);
      if (movement) {
        movement.teleport(respawn.spawnX, respawn.spawnY);
        this.syncEntityFromMovement(entityId);
      }
      const combatant = this.combat.get(entityId);
      if (combatant) {
        combatant.auras = [];
        combatant.clearThreat();
        combatant.casting = null;
      }
      const ai = this.ecs.getComponent(entityId, "ai");
      if (ai) {
        ai.state = "idle";
        ai.targetId = null;
      }
      respawn.respawnAtTick = 0;
      respawned++;
      this.logEvent("respawn", { entityId });
    }
    return respawned;
  }
  createGuild(name, founderEntityId) {
    const id = this.nextGuildId++;
    const guild = new Guild(id, name, founderEntityId);
    this.guilds.set(id, guild);
    return guild;
  }
  savePlayer(entityId) {
    const player = this.players.get(entityId);
    if (!player) {
      return null;
    }
    const position = this.ecs.getComponent(entityId, "position");
    const health = this.ecs.getComponent(entityId, "health");
    const mana = this.ecs.getComponent(entityId, "mana");
    const combatant = this.combat.get(entityId);
    const record = new CharacterRecord({
      characterId: player.characterId,
      accountId: player.accountId,
      name: player.name,
      level: player.level,
      experience: player.experience,
      position: { x: position.x, y: position.y, facing: position.facing },
      health: { current: health.current, max: health.max },
      mana: { current: mana.current, max: mana.max },
      stats: combatant.stats,
      wallet: this.wallets.get(entityId),
      inventory: this.inventories.get(entityId),
      questLog: this.questLogs.get(entityId),
      knownAbilities: [...combatant.knownAbilities],
      deaths: combatant.deaths,
      kills: combatant.kills,
    });
    return this.characterStore.save(record, this.tickCount);
  }
  saveAllPlayers() {
    const results = [];
    for (const entityId of this.players.keys()) {
      results.push(this.savePlayer(entityId));
    }
    return results;
  }
  clientUpdate(entityId) {
    const view = this.clientViews.get(entityId);
    const position = this.ecs.getComponent(entityId, "position");
    const allIds = this.ecs.query(["position", "identity"]);
    return view.buildUpdate(this.ecs, allIds, this.tickCount, position);
  }
  fullSnapshot() {
    return createSnapshot(this.ecs, this.ecs.query(["position", "identity"]), this.tickCount);
  }
  tick() {
    this.tickCount++;
    this.ecs.tickCount = this.tickCount;
    this.world.tick();
    for (const entityId of this.ecs.query(["ai"])) {
      this.tickMobAi(entityId);
    }
    for (const bot of this.bots.values()) {
      this.tickBot(bot);
    }
    const combatEvents = this.combat.tick(this.tickCount);
    const respawned = this.processRespawns();
    this.auctionHouse.processExpirations(this.tickCount);
    this.antiCheat.decayAll();
    if (this.tickCount % 100 === 0) {
      for (const player of this.players.values()) {
        const position = this.ecs.getComponent(player.entityId, "position");
        if (position) {
          this.world.loadAround(position.x, position.y, 2);
        }
      }
    }
    return { tick: this.tickCount, combatEvents, respawned };
  }
  runTicks(count) {
    const results = [];
    for (let i = 0; i < count; i++) {
      results.push(this.tick());
    }
    return results;
  }
  stateChecksum() {
    let hash = 2166136261;
    const ids = this.ecs.query(["position", "health"]).sort((a, b) => a - b);
    for (const id of ids) {
      const position = this.ecs.getComponent(id, "position");
      const health = this.ecs.getComponent(id, "health");
      const values = [id, Math.round(position.x * 1000), Math.round(position.y * 1000), Math.round(health.current * 10)];
      for (const value of values) {
        hash ^= value;
        hash = Math.imul(hash, 16777619);
      }
    }
    hash ^= this.tickCount;
    hash = Math.imul(hash, 16777619);
    return (hash >>> 0).toString(16);
  }
  stats() {
    const playersAlive = [...this.players.keys()].filter((id) => isAlive(this.ecs, id)).length;
    const mobsAlive = this.ecs.entitiesWithTag("mob").filter((id) => isAlive(this.ecs, id)).length;
    return {
      tick: this.tickCount,
      seed: this.seed,
      entities: this.ecs.count(),
      players: this.players.size,
      playersAlive,
      bots: this.bots.size,
      mobsAlive,
      world: this.world.stats(),
      spatial: this.spatial.stats(),
      damageMeter: this.combat.damageMeter().slice(0, 10),
      checksum: this.stateChecksum(),
      events: this.eventLog.length,
    };
  }
}
export function runDeterministicScenario(seed = 99, botCount = 6, mobCount = 24, ticks = 400) {
  const sim = new MmoSimulation({ seed });
  const bots = [];
  for (let i = 0; i < botCount; i++) {
    bots.push(sim.createPlayer(`Bot-${i}`, { isBot: true, x: i * 3 - 6, y: i * 2 - 4, level: 3 }));
  }
  sim.populateMobsAround(0, 0, mobCount, 42);
  if (bots.length >= 2) {
    const partyResult = sim.parties.createParty(bots[0].entityId);
    if (partyResult.ok) {
      for (let i = 1; i < Math.min(bots.length, 4); i++) {
        sim.parties.invite(bots[0].entityId, bots[i].entityId, 0);
        sim.parties.acceptInvite(bots[i].entityId, partyResult.party.id, 0);
      }
    }
  }
  sim.runTicks(ticks);
  return { sim, stats: sim.stats(), checksum: sim.stateChecksum() };
}
