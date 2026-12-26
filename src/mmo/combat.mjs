import { clamp, clamp01 } from "./rng.mjs";
import { applyDamageToHealth, applyHealingToHealth, isAlive } from "./ecs.mjs";
import { isInCone } from "./spatial.mjs";

export const DAMAGE_TYPE = Object.freeze({
  PHYSICAL: "physical",
  FIRE: "fire",
  FROST: "frost",
  LIGHTNING: "lightning",
  POISON: "poison",
  HOLY: "holy",
  SHADOW: "shadow",
  ARCANE: "arcane",
});
export const ABILITIES = Object.freeze({
  slash: { id: "slash", name: "Slash", cooldownTicks: 16, manaCost: 0, range: 2.4, baseDamage: 14, scaling: 1.1, damageType: "physical", coneHalfAngle: 0.9, threatMultiplier: 1 },
  heavy_blow: { id: "heavy_blow", name: "Heavy Blow", cooldownTicks: 80, manaCost: 8, range: 2.6, baseDamage: 34, scaling: 1.8, damageType: "physical", coneHalfAngle: 0.7, threatMultiplier: 1.6 },
  whirlwind: { id: "whirlwind", name: "Whirlwind", cooldownTicks: 160, manaCost: 18, range: 3.4, baseDamage: 20, scaling: 1.2, damageType: "physical", aoeRadius: 3.4, threatMultiplier: 1.3 },
  fireball: { id: "fireball", name: "Fireball", cooldownTicks: 50, manaCost: 14, range: 16, baseDamage: 30, scaling: 1.6, damageType: "fire", castTicks: 24, aoeRadius: 2.5, dot: { dps: 4, durationTicks: 100 } },
  frost_nova: { id: "frost_nova", name: "Frost Nova", cooldownTicks: 240, manaCost: 20, range: 5, baseDamage: 16, scaling: 0.9, damageType: "frost", aoeRadius: 5, slow: { factor: 0.45, durationTicks: 80 } },
  lightning_chain: { id: "lightning_chain", name: "Lightning Chain", cooldownTicks: 120, manaCost: 22, range: 14, baseDamage: 24, scaling: 1.4, damageType: "lightning", chainTargets: 3, chainRadius: 6 },
  poison_stab: { id: "poison_stab", name: "Poison Stab", cooldownTicks: 60, manaCost: 10, range: 2.2, baseDamage: 12, scaling: 1, damageType: "poison", dot: { dps: 7, durationTicks: 140 } },
  heal: { id: "heal", name: "Heal", cooldownTicks: 70, manaCost: 16, range: 18, baseHeal: 36, scaling: 1.7, damageType: "holy", castTicks: 30, friendly: true },
  renew: { id: "renew", name: "Renew", cooldownTicks: 100, manaCost: 12, range: 18, baseHeal: 8, scaling: 0.5, damageType: "holy", friendly: true, hot: { hps: 6, durationTicks: 160 } },
  shield_wall: { id: "shield_wall", name: "Shield Wall", cooldownTicks: 400, manaCost: 10, range: 0, selfOnly: true, buff: { stat: "armor", amount: 60, durationTicks: 160 } },
  battle_shout: { id: "battle_shout", name: "Battle Shout", cooldownTicks: 600, manaCost: 0, range: 10, aoeRadius: 10, friendly: true, buff: { stat: "attackPower", amount: 18, durationTicks: 1200 } },
  taunt: { id: "taunt", name: "Taunt", cooldownTicks: 160, manaCost: 0, range: 9, baseDamage: 1, scaling: 0, damageType: "physical", threatMultiplier: 8, tauntTicks: 60 },
  arcane_missiles: { id: "arcane_missiles", name: "Arcane Missiles", cooldownTicks: 90, manaCost: 18, range: 16, baseDamage: 9, scaling: 0.7, damageType: "arcane", hits: 4, castTicks: 40 },
  shadow_bolt: { id: "shadow_bolt", name: "Shadow Bolt", cooldownTicks: 45, manaCost: 12, range: 15, baseDamage: 26, scaling: 1.5, damageType: "shadow", castTicks: 20, debuff: { stat: "armor", amount: -20, durationTicks: 200 } },
  sprint_burst: { id: "sprint_burst", name: "Sprint Burst", cooldownTicks: 300, manaCost: 0, range: 0, selfOnly: true, buff: { stat: "moveSpeed", amount: 0.5, durationTicks: 100 } },
  root: { id: "root", name: "Entangling Root", cooldownTicks: 220, manaCost: 15, range: 13, baseDamage: 6, scaling: 0.4, damageType: "poison", rootTicks: 70 },
});
export function getAbility(id) {
  const ability = ABILITIES[id];
  if (!ability) {
    throw new RangeError(`unknown ability ${id}`);
  }
  return ability;
}
export class StatBlock {
  constructor(base = {}) {
    this.strength = base.strength ?? 10;
    this.agility = base.agility ?? 10;
    this.intellect = base.intellect ?? 10;
    this.stamina = base.stamina ?? 10;
    this.armor = base.armor ?? 20;
    this.resistances = { ...(base.resistances || {}) };
    this.critChance = base.critChance ?? 0.08;
    this.critMultiplier = base.critMultiplier ?? 1.8;
    this.dodgeChance = base.dodgeChance ?? 0.04;
    this.hitChance = base.hitChance ?? 0.94;
    this.level = base.level ?? 1;
  }
  attackPower() {
    return this.strength * 2 + this.agility * 0.7 + this.level * 1.5;
  }
  spellPower() {
    return this.intellect * 2.2 + this.level * 1.8;
  }
  maxHealthFromStamina() {
    return 80 + this.stamina * 9 + this.level * 12;
  }
  maxManaFromIntellect() {
    return 40 + this.intellect * 6 + this.level * 5;
  }
  armorReduction(attackerLevel) {
    const denominator = this.armor + 85 * attackerLevel + 400;
    return clamp01(this.armor / denominator);
  }
  resistanceFor(damageType) {
    return clamp(this.resistances[damageType] ?? 0, -0.5, 0.75);
  }
  clone() {
    return new StatBlock({
      strength: this.strength,
      agility: this.agility,
      intellect: this.intellect,
      stamina: this.stamina,
      armor: this.armor,
      resistances: { ...this.resistances },
      critChance: this.critChance,
      critMultiplier: this.critMultiplier,
      dodgeChance: this.dodgeChance,
      hitChance: this.hitChance,
      level: this.level,
    });
  }
  serialize() {
    return {
      strength: this.strength,
      agility: this.agility,
      intellect: this.intellect,
      stamina: this.stamina,
      armor: this.armor,
      resistances: { ...this.resistances },
      critChance: this.critChance,
      critMultiplier: this.critMultiplier,
      dodgeChance: this.dodgeChance,
      hitChance: this.hitChance,
      level: this.level,
    };
  }
  static deserialize(data) {
    return new StatBlock(data);
  }
}
export class Aura {
  constructor(options) {
    this.id = options.id;
    this.sourceId = options.sourceId;
    this.kind = options.kind;
    this.stat = options.stat ?? null;
    this.amount = options.amount ?? 0;
    this.dps = options.dps ?? 0;
    this.hps = options.hps ?? 0;
    this.damageType = options.damageType ?? "physical";
    this.appliedTick = options.appliedTick;
    this.expiresTick = options.appliedTick + options.durationTicks;
    this.durationTicks = options.durationTicks;
    this.stacks = options.stacks ?? 1;
    this.maxStacks = options.maxStacks ?? 1;
    this.slowFactor = options.slowFactor ?? null;
    this.rooted = options.rooted ?? false;
    this.shieldAmount = options.shieldAmount ?? 0;
    this.lastTickApplied = options.appliedTick;
  }
  remainingTicks(tick) {
    return Math.max(0, this.expiresTick - tick);
  }
  isExpired(tick) {
    return tick >= this.expiresTick;
  }
  refresh(tick, durationTicks) {
    this.expiresTick = tick + (durationTicks ?? this.durationTicks);
    if (this.stacks < this.maxStacks) {
      this.stacks++;
    }
    return this;
  }
  serialize() {
    return {
      id: this.id,
      sourceId: this.sourceId,
      kind: this.kind,
      stat: this.stat,
      amount: this.amount,
      dps: this.dps,
      hps: this.hps,
      damageType: this.damageType,
      appliedTick: this.appliedTick,
      durationTicks: this.durationTicks,
      stacks: this.stacks,
      maxStacks: this.maxStacks,
      slowFactor: this.slowFactor,
      rooted: this.rooted,
    };
  }
}
export class Combatant {
  constructor(entityId, stats, options = {}) {
    this.entityId = entityId;
    this.stats = stats instanceof StatBlock ? stats : new StatBlock(stats);
    this.cooldowns = new Map();
    this.globalCooldownUntil = 0;
    this.auras = [];
    this.threatTable = new Map();
    this.tauntedBy = null;
    this.tauntUntilTick = 0;
    this.casting = null;
    this.knownAbilities = new Set(options.abilities || ["slash"]);
    this.damageDealt = 0;
    this.damageTaken = 0;
    this.healingDone = 0;
    this.kills = 0;
    this.deaths = 0;
  }
  learnAbility(abilityId) {
    getAbility(abilityId);
    this.knownAbilities.add(abilityId);
    return abilityId;
  }
  cooldownRemaining(abilityId, tick) {
    const readyAt = this.cooldowns.get(abilityId) || 0;
    return Math.max(0, readyAt - tick);
  }
  isOnGlobalCooldown(tick) {
    return tick < this.globalCooldownUntil;
  }
  effectiveStats() {
    const stats = this.stats.clone();
    for (const aura of this.auras) {
      if (!aura.stat) {
        continue;
      }
      const amount = aura.amount * aura.stacks;
      if (aura.stat === "armor") {
        stats.armor = Math.max(0, stats.armor + amount);
      } else if (aura.stat === "attackPower") {
        stats.strength += amount / 2;
      } else if (aura.stat === "spellPower") {
        stats.intellect += amount / 2.2;
      } else if (aura.stat === "critChance") {
        stats.critChance = clamp01(stats.critChance + amount);
      } else if (aura.stat === "strength") {
        stats.strength += amount;
      } else if (aura.stat === "agility") {
        stats.agility += amount;
      } else if (aura.stat === "intellect") {
        stats.intellect += amount;
      } else if (aura.stat === "stamina") {
        stats.stamina += amount;
      }
    }
    return stats;
  }
  moveSpeedFactor() {
    let factor = 1;
    for (const aura of this.auras) {
      if (aura.slowFactor !== null) {
        factor = Math.min(factor, aura.slowFactor);
      }
      if (aura.stat === "moveSpeed") {
        factor *= 1 + aura.amount;
      }
      if (aura.rooted) {
        return 0;
      }
    }
    return factor;
  }
  isRooted(tick) {
    return this.auras.some((aura) => aura.rooted && !aura.isExpired(tick));
  }
  addAura(aura, tick) {
    const existing = this.auras.find((a) => a.id === aura.id && a.sourceId === aura.sourceId);
    if (existing) {
      existing.refresh(tick, aura.durationTicks);
      return existing;
    }
    this.auras.push(aura);
    return aura;
  }
  removeAura(auraId, sourceId = null) {
    const before = this.auras.length;
    this.auras = this.auras.filter((a) => !(a.id === auraId && (sourceId === null || a.sourceId === sourceId)));
    return before - this.auras.length;
  }
  dispel(kind, maxRemoved = 1) {
    let removed = 0;
    this.auras = this.auras.filter((aura) => {
      if (removed < maxRemoved && aura.kind === kind) {
        removed++;
        return false;
      }
      return true;
    });
    return removed;
  }
  addThreat(attackerId, amount) {
    const current = this.threatTable.get(attackerId) || 0;
    this.threatTable.set(attackerId, current + amount);
    return this.threatTable.get(attackerId);
  }
  threatOf(attackerId) {
    return this.threatTable.get(attackerId) || 0;
  }
  highestThreatTarget(tick, aliveCheck) {
    if (this.tauntedBy !== null && tick < this.tauntUntilTick) {
      if (!aliveCheck || aliveCheck(this.tauntedBy)) {
        return this.tauntedBy;
      }
    }
    let bestId = null;
    let bestThreat = 0;
    for (const [id, threat] of this.threatTable) {
      if (aliveCheck && !aliveCheck(id)) {
        continue;
      }
      if (threat > bestThreat) {
        bestThreat = threat;
        bestId = id;
      }
    }
    return bestId;
  }
  decayThreat(factor = 0.995) {
    for (const [id, threat] of this.threatTable) {
      const next = threat * factor;
      if (next < 0.01) {
        this.threatTable.delete(id);
      } else {
        this.threatTable.set(id, next);
      }
    }
  }
  clearThreat() {
    this.threatTable.clear();
    this.tauntedBy = null;
    this.tauntUntilTick = 0;
  }
}
export class CombatSystem {
  constructor(ecs, rng, options = {}) {
    this.ecs = ecs;
    this.rng = rng;
    this.combatants = new Map();
    this.ticksPerSecond = options.ticksPerSecond ?? 20;
    this.globalCooldownTicks = options.globalCooldownTicks ?? 20;
    this.combatLog = [];
    this.logLimit = options.logLimit ?? 500;
  }
  register(entityId, stats, options = {}) {
    const combatant = new Combatant(entityId, stats, options);
    this.combatants.set(entityId, combatant);
    return combatant;
  }
  get(entityId) {
    return this.combatants.get(entityId) ?? null;
  }
  unregister(entityId) {
    return this.combatants.delete(entityId);
  }
  log(entry) {
    this.combatLog.push(entry);
    if (this.combatLog.length > this.logLimit) {
      this.combatLog.splice(0, this.combatLog.length - this.logLimit);
    }
  }
  canUseAbility(attackerId, abilityId, tick) {
    const combatant = this.get(attackerId);
    if (!combatant) {
      return { ok: false, reason: "not_combatant" };
    }
    if (!isAlive(this.ecs, attackerId)) {
      return { ok: false, reason: "dead" };
    }
    if (!combatant.knownAbilities.has(abilityId)) {
      return { ok: false, reason: "not_learned" };
    }
    const ability = getAbility(abilityId);
    if (combatant.isOnGlobalCooldown(tick)) {
      return { ok: false, reason: "global_cooldown", remaining: combatant.globalCooldownUntil - tick };
    }
    const remaining = combatant.cooldownRemaining(abilityId, tick);
    if (remaining > 0) {
      return { ok: false, reason: "cooldown", remaining };
    }
    const mana = this.ecs.getComponent(attackerId, "mana");
    if (mana && mana.current < ability.manaCost) {
      return { ok: false, reason: "not_enough_mana", needed: ability.manaCost, have: mana.current };
    }
    if (combatant.casting) {
      return { ok: false, reason: "casting" };
    }
    return { ok: true, ability };
  }
  validateTarget(attackerId, targetId, ability) {
    if (ability.selfOnly) {
      return { ok: true, targetId: attackerId };
    }
    if (targetId === null || targetId === undefined) {
      if (ability.aoeRadius) {
        return { ok: true, targetId: attackerId };
      }
      return { ok: false, reason: "no_target" };
    }
    if (!this.ecs.hasEntity(targetId)) {
      return { ok: false, reason: "target_missing" };
    }
    if (!isAlive(this.ecs, targetId)) {
      return { ok: false, reason: "target_dead" };
    }
    const attackerIdentity = this.ecs.getComponent(attackerId, "identity");
    const targetIdentity = this.ecs.getComponent(targetId, "identity");
    if (attackerIdentity && targetIdentity) {
      const sameFaction = attackerIdentity.faction === targetIdentity.faction;
      if (ability.friendly && !sameFaction && targetId !== attackerId) {
        return { ok: false, reason: "not_friendly" };
      }
      if (!ability.friendly && sameFaction) {
        return { ok: false, reason: "friendly_target" };
      }
    }
    const attackerPos = this.ecs.getComponent(attackerId, "position");
    const targetPos = this.ecs.getComponent(targetId, "position");
    if (attackerPos && targetPos && ability.range > 0) {
      const dist = Math.hypot(attackerPos.x - targetPos.x, attackerPos.y - targetPos.y);
      if (dist > ability.range) {
        return { ok: false, reason: "out_of_range", distance: dist, range: ability.range };
      }
      if (ability.coneHalfAngle && targetId !== attackerId) {
        const inCone = isInCone(attackerPos, attackerPos.facing, targetPos, ability.range, ability.coneHalfAngle);
        if (!inCone) {
          return { ok: false, reason: "not_facing", distance: dist };
        }
      }
    }
    return { ok: true, targetId };
  }
  useAbility(attackerId, abilityId, targetId, tick) {
    const check = this.canUseAbility(attackerId, abilityId, tick);
    if (!check.ok) {
      return check;
    }
    const ability = check.ability;
    const targetCheck = this.validateTarget(attackerId, targetId, ability);
    if (!targetCheck.ok) {
      return targetCheck;
    }
    const combatant = this.get(attackerId);
    if (ability.castTicks) {
      combatant.casting = {
        abilityId,
        targetId: targetCheck.targetId,
        startedTick: tick,
        completesTick: tick + ability.castTicks,
      };
      return { ok: true, casting: true, completesTick: combatant.casting.completesTick };
    }
    return this.resolveAbility(attackerId, ability, targetCheck.targetId, tick);
  }
  resolveAbility(attackerId, ability, targetId, tick) {
    const combatant = this.get(attackerId);
    const mana = this.ecs.getComponent(attackerId, "mana");
    if (mana) {
      mana.current = Math.max(0, mana.current - ability.manaCost);
    }
    combatant.cooldowns.set(ability.id, tick + ability.cooldownTicks);
    combatant.globalCooldownUntil = tick + this.globalCooldownTicks;
    const targets = this.collectTargets(attackerId, ability, targetId);
    const results = [];
    for (const hitTargetId of targets) {
      const result = this.applyAbilityToTarget(attackerId, ability, hitTargetId, tick);
      results.push(result);
    }
    this.log({ tick, type: "ability", attackerId, abilityId: ability.id, targets: targets.length });
    return { ok: true, casting: false, abilityId: ability.id, results };
  }
  collectTargets(attackerId, ability, targetId) {
    if (ability.selfOnly) {
      return [attackerId];
    }
    if (ability.chainTargets) {
      return this.chainTargets(attackerId, targetId, ability);
    }
    if (ability.aoeRadius) {
      const centerId = ability.friendly ? attackerId : targetId;
      const center = this.ecs.getComponent(centerId, "position");
      if (!center) {
        return [targetId];
      }
      const targets = [];
      for (const id of this.ecs.query(["position", "health", "identity"])) {
        if (!isAlive(this.ecs, id)) {
          continue;
        }
        const identity = this.ecs.getComponent(id, "identity");
        const attackerIdentity = this.ecs.getComponent(attackerId, "identity");
        const sameFaction = identity.faction === attackerIdentity?.faction;
        if (ability.friendly && !sameFaction) {
          continue;
        }
        if (!ability.friendly && sameFaction) {
          continue;
        }
        const pos = this.ecs.getComponent(id, "position");
        const dist = Math.hypot(pos.x - center.x, pos.y - center.y);
        if (dist <= ability.aoeRadius) {
          targets.push(id);
        }
      }
      return targets.length > 0 ? targets : [targetId];
    }
    return [targetId];
  }
  chainTargets(attackerId, firstTargetId, ability) {
    const targets = [firstTargetId];
    let currentId = firstTargetId;
    const attackerIdentity = this.ecs.getComponent(attackerId, "identity");
    while (targets.length < ability.chainTargets) {
      const currentPos = this.ecs.getComponent(currentId, "position");
      if (!currentPos) {
        break;
      }
      let bestId = null;
      let bestDist = Infinity;
      for (const id of this.ecs.query(["position", "health", "identity"])) {
        if (targets.includes(id) || id === attackerId) {
          continue;
        }
        if (!isAlive(this.ecs, id)) {
          continue;
        }
        const identity = this.ecs.getComponent(id, "identity");
        if (identity.faction === attackerIdentity?.faction) {
          continue;
        }
        const pos = this.ecs.getComponent(id, "position");
        const dist = Math.hypot(pos.x - currentPos.x, pos.y - currentPos.y);
        if (dist <= ability.chainRadius && dist < bestDist) {
          bestDist = dist;
          bestId = id;
        }
      }
      if (bestId === null) {
        break;
      }
      targets.push(bestId);
      currentId = bestId;
    }
    return targets;
  }
  calculateDamage(attackerId, targetId, ability) {
    const attacker = this.get(attackerId);
    const target = this.get(targetId);
    const attackerStats = attacker ? attacker.effectiveStats() : new StatBlock();
    const targetStats = target ? target.effectiveStats() : new StatBlock();
    const isSpell = ability.damageType !== "physical";
    const power = isSpell ? attackerStats.spellPower() : attackerStats.attackPower();
    let raw = (ability.baseDamage || 0) + power * (ability.scaling || 0) * 0.35;
    raw *= this.rng.range(0.9, 1.1);
    const levelDiff = attackerStats.level - targetStats.level;
    raw *= clamp(1 + levelDiff * 0.04, 0.6, 1.6);
    let mitigation = 0;
    if (ability.damageType === "physical") {
      mitigation = targetStats.armorReduction(attackerStats.level);
    } else {
      mitigation = targetStats.resistanceFor(ability.damageType);
    }
    let amount = raw * (1 - mitigation);
    const crit = this.rng.chance(attackerStats.critChance);
    if (crit) {
      amount *= attackerStats.critMultiplier;
    }
    return { amount: Math.max(1, Math.round(amount)), crit, raw, mitigation };
  }
  applyAbilityToTarget(attackerId, ability, targetId, tick) {
    const attacker = this.get(attackerId);
    const targetCombatant = this.get(targetId);
    const health = this.ecs.getComponent(targetId, "health");
    const result = { targetId, abilityId: ability.id, damage: 0, healing: 0, crit: false, killed: false, missed: false, dodged: false };
    if (!health) {
      result.missed = true;
      return result;
    }
    if (!ability.friendly && !ability.selfOnly) {
      const attackerStats = attacker ? attacker.effectiveStats() : new StatBlock();
      const targetStats = targetCombatant ? targetCombatant.effectiveStats() : new StatBlock();
      if (!this.rng.chance(attackerStats.hitChance)) {
        result.missed = true;
        this.log({ tick, type: "miss", attackerId, targetId, abilityId: ability.id });
        return result;
      }
      if (this.rng.chance(targetStats.dodgeChance)) {
        result.dodged = true;
        this.log({ tick, type: "dodge", attackerId, targetId, abilityId: ability.id });
        return result;
      }
    }
    const hits = ability.hits || 1;
    for (let hit = 0; hit < hits; hit++) {
      if (ability.baseDamage) {
        const damage = this.calculateDamage(attackerId, targetId, ability);
        const applied = applyDamageToHealth(health, damage.amount);
        result.damage += applied.dealt + applied.shieldAbsorbed;
        result.crit = result.crit || damage.crit;
        result.killed = result.killed || applied.killed;
        if (attacker) {
          attacker.damageDealt += result.damage;
        }
        if (targetCombatant) {
          targetCombatant.damageTaken += result.damage;
          const threat = result.damage * (ability.threatMultiplier || 1);
          targetCombatant.addThreat(attackerId, threat);
          if (ability.tauntTicks) {
            targetCombatant.tauntedBy = attackerId;
            targetCombatant.tauntUntilTick = tick + ability.tauntTicks;
            targetCombatant.addThreat(attackerId, 500);
          }
        }
        if (applied.killed) {
          this.handleDeath(attackerId, targetId, tick);
          break;
        }
      }
      if (ability.baseHeal) {
        const attackerStats = attacker ? attacker.effectiveStats() : new StatBlock();
        let healAmount = ability.baseHeal + attackerStats.spellPower() * (ability.scaling || 0) * 0.35;
        healAmount *= this.rng.range(0.92, 1.08);
        const crit = this.rng.chance(attackerStats.critChance);
        if (crit) {
          healAmount *= attackerStats.critMultiplier;
          result.crit = true;
        }
        const applied = applyHealingToHealth(health, Math.round(healAmount));
        result.healing += applied.healed;
        if (attacker) {
          attacker.healingDone += applied.healed;
        }
        if (targetCombatant && attackerId !== targetId) {
          for (const [threatId] of targetCombatant.threatTable) {
            const enemy = this.get(threatId);
            if (enemy) {
              enemy.addThreat(attackerId, applied.healed * 0.4);
            }
          }
        }
      }
    }
    if (targetCombatant && isAlive(this.ecs, targetId)) {
      this.applyAbilityAuras(attackerId, ability, targetCombatant, tick);
    }
    this.log({ tick, type: "hit", attackerId, targetId, abilityId: ability.id, damage: result.damage, healing: result.healing, crit: result.crit });
    return result;
  }
  applyAbilityAuras(attackerId, ability, targetCombatant, tick) {
    if (ability.dot) {
      targetCombatant.addAura(new Aura({
        id: `${ability.id}_dot`,
        sourceId: attackerId,
        kind: "debuff",
        dps: ability.dot.dps,
        damageType: ability.damageType,
        appliedTick: tick,
        durationTicks: ability.dot.durationTicks,
        maxStacks: 3,
      }), tick);
    }
    if (ability.hot) {
      targetCombatant.addAura(new Aura({
        id: `${ability.id}_hot`,
        sourceId: attackerId,
        kind: "buff",
        hps: ability.hot.hps,
        damageType: ability.damageType,
        appliedTick: tick,
        durationTicks: ability.hot.durationTicks,
      }), tick);
    }
    if (ability.slow) {
      targetCombatant.addAura(new Aura({
        id: `${ability.id}_slow`,
        sourceId: attackerId,
        kind: "debuff",
        slowFactor: ability.slow.factor,
        appliedTick: tick,
        durationTicks: ability.slow.durationTicks,
      }), tick);
    }
    if (ability.rootTicks) {
      targetCombatant.addAura(new Aura({
        id: `${ability.id}_root`,
        sourceId: attackerId,
        kind: "debuff",
        rooted: true,
        appliedTick: tick,
        durationTicks: ability.rootTicks,
      }), tick);
    }
    if (ability.buff) {
      targetCombatant.addAura(new Aura({
        id: `${ability.id}_buff`,
        sourceId: attackerId,
        kind: "buff",
        stat: ability.buff.stat,
        amount: ability.buff.amount,
        appliedTick: tick,
        durationTicks: ability.buff.durationTicks,
      }), tick);
    }
    if (ability.debuff) {
      targetCombatant.addAura(new Aura({
        id: `${ability.id}_debuff`,
        sourceId: attackerId,
        kind: "debuff",
        stat: ability.debuff.stat,
        amount: ability.debuff.amount,
        appliedTick: tick,
        durationTicks: ability.debuff.durationTicks,
      }), tick);
    }
  }
  handleDeath(killerId, targetId, tick) {
    const killer = this.get(killerId);
    const target = this.get(targetId);
    if (killer && killerId !== targetId) {
      killer.kills++;
    }
    if (target) {
      target.deaths++;
      target.clearThreat();
      target.casting = null;
    }
    const respawn = this.ecs.getComponent(targetId, "respawn");
    if (respawn) {
      respawn.respawnAtTick = tick + respawn.respawnTicks;
    }
    this.ecs.events.emit("death", { killerId, targetId, tick });
    this.log({ tick, type: "death", killerId, targetId });
  }
  interruptCast(entityId, tick, reason = "interrupted") {
    const combatant = this.get(entityId);
    if (!combatant || !combatant.casting) {
      return false;
    }
    const casting = combatant.casting;
    combatant.casting = null;
    combatant.globalCooldownUntil = Math.max(combatant.globalCooldownUntil, tick + 5);
    this.log({ tick, type: "interrupt", entityId, abilityId: casting.abilityId, reason });
    return true;
  }
  tick(tick) {
    const events = [];
    for (const combatant of this.combatants.values()) {
      if (combatant.casting && tick >= combatant.casting.completesTick) {
        const casting = combatant.casting;
        combatant.casting = null;
        const ability = getAbility(casting.abilityId);
        const targetCheck = this.validateTarget(combatant.entityId, casting.targetId, ability);
        if (targetCheck.ok && isAlive(this.ecs, combatant.entityId)) {
          const result = this.resolveAbility(combatant.entityId, ability, targetCheck.targetId, tick);
          events.push({ type: "cast_complete", entityId: combatant.entityId, result });
        } else {
          events.push({ type: "cast_failed", entityId: combatant.entityId, reason: targetCheck.reason || "dead" });
        }
      }
      const health = this.ecs.getComponent(combatant.entityId, "health");
      const mana = this.ecs.getComponent(combatant.entityId, "mana");
      if (health && !health.dead) {
        if (health.regenPerTick > 0) {
          applyHealingToHealth(health, health.regenPerTick);
        }
        for (const aura of [...combatant.auras]) {
          if (aura.dps > 0) {
            const perTick = (aura.dps * aura.stacks) / this.ticksPerSecond;
            const applied = applyDamageToHealth(health, perTick);
            combatant.damageTaken += applied.dealt;
            const source = this.get(aura.sourceId);
            if (source) {
              source.damageDealt += applied.dealt;
              combatant.addThreat(aura.sourceId, applied.dealt * 0.8);
            }
            if (applied.killed) {
              this.handleDeath(aura.sourceId, combatant.entityId, tick);
              events.push({ type: "dot_kill", entityId: combatant.entityId, sourceId: aura.sourceId });
              break;
            }
          }
          if (aura.hps > 0) {
            const perTick = (aura.hps * aura.stacks) / this.ticksPerSecond;
            applyHealingToHealth(health, perTick);
          }
        }
      }
      if (mana) {
        mana.current = Math.min(mana.max, mana.current + mana.regenPerTick);
      }
      const before = combatant.auras.length;
      combatant.auras = combatant.auras.filter((aura) => !aura.isExpired(tick));
      if (combatant.auras.length !== before) {
        events.push({ type: "auras_expired", entityId: combatant.entityId, count: before - combatant.auras.length });
      }
      combatant.decayThreat();
    }
    return events;
  }
  damageMeter() {
    const rows = [];
    for (const combatant of this.combatants.values()) {
      rows.push({
        entityId: combatant.entityId,
        damageDealt: Math.round(combatant.damageDealt),
        damageTaken: Math.round(combatant.damageTaken),
        healingDone: Math.round(combatant.healingDone),
        kills: combatant.kills,
        deaths: combatant.deaths,
      });
    }
    rows.sort((a, b) => b.damageDealt - a.damageDealt);
    return rows;
  }
}
export function experienceForKill(mobLevel, playerLevel, baseXp) {
  const diff = mobLevel - playerLevel;
  const factor = clamp(1 + diff * 0.12, 0.15, 2.2);
  return Math.max(1, Math.round(baseXp * factor));
}
export function levelFromExperience(totalXp) {
  let level = 1;
  let remaining = totalXp;
  let needed = experienceNeededForLevel(level);
  while (remaining >= needed && level < 60) {
    remaining -= needed;
    level++;
    needed = experienceNeededForLevel(level);
  }
  return { level, xpIntoLevel: remaining, xpForNextLevel: needed };
}
export function experienceNeededForLevel(level) {
  return Math.floor(100 * Math.pow(level, 1.65) + level * 40);
}
