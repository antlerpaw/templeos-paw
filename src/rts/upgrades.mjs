// Research: upgrade queue per building, applying bonuses to existing + future units.
import { UPGRADES, BUILDING_TYPES } from './economy.mjs';
export function researchOptions(ownedBuildings, completedUpgrades) {
  return Object.entries(UPGRADES)
    .filter(([name, def]) => !completedUpgrades.has(name) &&
      def.requires.every(r => ownedBuildings.includes(r)))
    .map(([name, def]) => ({ name, cost: def.cost, time: def.time, effect: def.effect }));
}
export function queueResearch(building, upgradeName, economy, completedUpgrades) {
  const def = UPGRADES[upgradeName];
  if (!def) return { ok: false, reason: 'unknown-upgrade' };
  if (completedUpgrades.has(upgradeName)) return { ok: false, reason: 'already-researched' };
  if (!building.complete || !building.alive) return { ok: false, reason: 'building-incomplete' };
  if (building.research) return { ok: false, reason: 'busy' };
  if (!def.requires.includes(building.type) && !BUILDING_TYPES[building.type].produces.length)
    return { ok: false, reason: 'wrong-building' };
  if (!economy.spend(def.cost)) return { ok: false, reason: 'cannot-afford' };
  building.research = { name: upgradeName, progress: 0, total: def.time };
  return { ok: true };
}
export function tickResearch(building, dt) {
  if (!building.research || !building.alive) return null;
  building.research.progress += dt;
  if (building.research.progress >= building.research.total) {
    const name = building.research.name;
    building.research = null;
    return name;
  }
  return null;
}
export function cancelResearch(building, economy) {
  if (!building.research) return false;
  economy.refund(UPGRADES[building.research.name].cost, 1);
  building.research = null;
  return true;
}
// Apply an upgrade's effect to a single unit (idempotent per unit via _upgrades set).
export function applyUpgradeToUnit(unit, upgradeName) {
  unit._upgrades = unit._upgrades || new Set();
  if (unit._upgrades.has(upgradeName)) return false;
  const effect = UPGRADES[upgradeName]?.effect;
  if (!effect) return false;
  unit._upgrades.add(upgradeName);
  if (effect.damage && unit.damage > 0) unit.damage += effect.damage;
  if (effect.armor) unit.armor += effect.armor;
  if (effect.speed) unit.speed *= (1 + effect.speed);
  if (effect.rangedDamage && unit.range > 2) unit.damage += effect.rangedDamage;
  if (effect.range && unit.range > 2) unit.range += effect.range;
  return true;
}
export function applyUpgradeToBuilding(building, upgradeName) {
  building._upgrades = building._upgrades || new Set();
  if (building._upgrades.has(upgradeName)) return false;
  const effect = UPGRADES[upgradeName]?.effect;
  if (!effect) return false;
  building._upgrades.add(upgradeName);
  if (effect.buildingHp) {
    const bonus = Math.round(building.maxHp * effect.buildingHp);
    building.maxHp += bonus;
    building.hp += bonus;
  }
  if (effect.armor) building.armor += effect.armor;
  return true;
}
export function applyUpgradeToArmy(units, buildings, upgradeName) {
  let count = 0;
  for (const u of units) if (applyUpgradeToUnit(u, upgradeName)) count++;
  for (const b of buildings) if (applyUpgradeToBuilding(b, upgradeName)) count++;
  return count;
}
// Cumulative stat bonuses a fresh unit should spawn with.
export function spawnBonuses(completedUpgrades) {
  const bonus = { damage: 0, armor: 0, speedMult: 1, rangedDamage: 0, range: 0 };
  for (const name of completedUpgrades) {
    const e = UPGRADES[name]?.effect;
    if (!e) continue;
    bonus.damage += e.damage || 0;
    bonus.armor += e.armor || 0;
    bonus.rangedDamage += e.rangedDamage || 0;
    bonus.range += e.range || 0;
    if (e.speed) bonus.speedMult *= (1 + e.speed);
  }
  return bonus;
}
export function applySpawnBonuses(unit, completedUpgrades) {
  for (const name of completedUpgrades) applyUpgradeToUnit(unit, name);
  return unit;
}
export function upgradePath(targetTier) {
  // ordered research plan to reach a tier of upgrades
  const tiers = [
    ['weapons1', 'armor1', 'fletching'],
    ['weapons2', 'armor2', 'husbandry', 'masonry'],
  ];
  return tiers.slice(0, targetTier).flat();
}
export function researchValue(upgradeName, armySize) {
  const e = UPGRADES[upgradeName]?.effect || {};
  const perUnit = (e.damage || 0) * 12 + (e.armor || 0) * 10 + (e.rangedDamage || 0) * 8;
  return perUnit * armySize;
}
