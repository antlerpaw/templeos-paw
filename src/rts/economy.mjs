// Economy: stockpiles, harvesting cycle, supply, tech tree, build orders.
import { UNIT_TYPES } from './units.mjs';
export const RESOURCES = ['gold', 'wood', 'food'];
export const BUILDING_TYPES = {
  townHall: { hp: 1500, w: 4, h: 4, cost: { gold: 400, wood: 200 }, buildTime: 60, sight: 11, supply: 10, armorClass: 'fortified', armor: 5, produces: ['worker'], dropoff: true, tier: 1 },
  farm:     { hp: 350, w: 2, h: 2, cost: { wood: 80 }, buildTime: 18, sight: 5, supply: 8, armorClass: 'light', armor: 0, produces: [], tier: 1 },
  barracks: { hp: 800, w: 3, h: 3, cost: { gold: 150, wood: 120 }, buildTime: 35, sight: 8, supply: 0, armorClass: 'fortified', armor: 3, produces: ['infantry', 'scout'], requires: [], tier: 1 },
  archery:  { hp: 650, w: 3, h: 3, cost: { gold: 140, wood: 140 }, buildTime: 35, sight: 8, supply: 0, armorClass: 'fortified', armor: 2, produces: ['archer'], requires: ['barracks'], tier: 1 },
  stable:   { hp: 750, w: 3, h: 3, cost: { gold: 180, wood: 120 }, buildTime: 40, sight: 8, supply: 0, armorClass: 'fortified', armor: 2, produces: ['cavalry'], requires: ['barracks'], tier: 2 },
  workshop: { hp: 700, w: 3, h: 3, cost: { gold: 200, wood: 160 }, buildTime: 45, sight: 8, supply: 0, armorClass: 'fortified', armor: 3, produces: ['siege'], requires: ['archery'], tier: 2 },
  temple:   { hp: 600, w: 3, h: 3, cost: { gold: 220, wood: 80 }, buildTime: 45, sight: 9, supply: 0, armorClass: 'fortified', armor: 2, produces: ['medic', 'mage'], requires: ['archery'], tier: 2 },
  tower:    { hp: 550, w: 2, h: 2, cost: { gold: 110, wood: 60 }, buildTime: 28, sight: 12, supply: 0, armorClass: 'fortified', armor: 5, produces: [], damage: 16, range: 7.5, cooldown: 1.3, tier: 1 },
  wall:     { hp: 900, w: 1, h: 1, cost: { wood: 20 }, buildTime: 6, sight: 3, supply: 0, armorClass: 'fortified', armor: 6, produces: [], tier: 1 },
  lumberMill:{ hp: 500, w: 3, h: 2, cost: { gold: 80, wood: 100 }, buildTime: 25, sight: 7, supply: 0, armorClass: 'fortified', armor: 1, produces: [], dropoff: true, requires: [], tier: 1 },
};
export const UPGRADES = {
  weapons1: { cost: { gold: 150, wood: 75 }, time: 40, requires: ['barracks'], effect: { damage: 1 } },
  armor1:   { cost: { gold: 150, wood: 75 }, time: 40, requires: ['barracks'], effect: { armor: 1 } },
  weapons2: { cost: { gold: 250, wood: 125 }, time: 55, requires: ['stable'], effect: { damage: 1 } },
  armor2:   { cost: { gold: 250, wood: 125 }, time: 55, requires: ['stable'], effect: { armor: 1 } },
  husbandry:{ cost: { gold: 120 }, time: 30, requires: ['stable'], effect: { speed: 0.08 } },
  fletching:{ cost: { gold: 140, wood: 60 }, time: 35, requires: ['archery'], effect: { rangedDamage: 1, range: 0.5 } },
  masonry:  { cost: { gold: 180, wood: 100 }, time: 45, requires: ['workshop'], effect: { buildingHp: 0.25 } },
};
let _nextBuilding = 100000;
export function resetBuildingIds(n = 100000) { _nextBuilding = n; }
export function createBuilding(type, owner, x, y, opts = {}) {
  const def = BUILDING_TYPES[type];
  if (!def) throw new Error(`unknown building ${type}`);
  return {
    id: opts.id ?? _nextBuilding++, type, owner, x, y, w: def.w, h: def.h,
    cx: x + def.w / 2, cy: y + def.h / 2,
    hp: opts.complete ? def.hp : Math.max(1, def.hp * 0.1), maxHp: def.hp,
    complete: !!opts.complete, buildProgress: opts.complete ? 1 : 0,
    buildTime: def.buildTime, sight: def.sight, armor: def.armor,
    armorClass: def.armorClass, radius: Math.max(def.w, def.h) / 2,
    queue: [], rally: opts.rally || { x: x + def.w / 2, y: y + def.h + 2 },
    cooldownLeft: 0, alive: true, isBuilding: true,
    damage: def.damage || 0, range: def.range || 0, cooldown: def.cooldown || 1,
  };
}
export class Economy {
  constructor(start = {}) {
    this.stock = { gold: start.gold ?? 500, wood: start.wood ?? 300, food: start.food ?? 0 };
    this.gathered = { gold: 0, wood: 0 };
    this.spent = { gold: 0, wood: 0 };
    this.supplyUsed = 0; this.supplyCap = 0;
    this.upgrades = new Set();
    this.incomeRate = { gold: 0, wood: 0 }; // per minute, EMA
    this._incomeWindow = [];
  }
  canAfford(cost) { return Object.entries(cost || {}).every(([k, v]) => (this.stock[k] ?? 0) >= v); }
  missing(cost) {
    const out = {};
    for (const [k, v] of Object.entries(cost || {})) if ((this.stock[k] ?? 0) < v) out[k] = v - (this.stock[k] ?? 0);
    return out;
  }
  spend(cost) {
    if (!this.canAfford(cost)) return false;
    for (const [k, v] of Object.entries(cost || {})) { this.stock[k] -= v; if (this.spent[k] !== undefined) this.spent[k] += v; }
    return true;
  }
  refund(cost, fraction = 1) {
    for (const [k, v] of Object.entries(cost || {})) this.stock[k] = (this.stock[k] ?? 0) + Math.floor(v * fraction);
  }
  deposit(kind, amount, time = 0) {
    this.stock[kind] = (this.stock[kind] ?? 0) + amount;
    if (this.gathered[kind] !== undefined) this.gathered[kind] += amount;
    this._incomeWindow.push({ kind, amount, time });
    this._incomeWindow = this._incomeWindow.filter(e => time - e.time <= 60);
    for (const k of ['gold', 'wood'])
      this.incomeRate[k] = this._incomeWindow.filter(e => e.kind === k).reduce((s, e) => s + e.amount, 0);
  }
  supplyFree() { return this.supplyCap - this.supplyUsed; }
  canTrain(unitType) {
    const def = UNIT_TYPES[unitType];
    return !!def && this.canAfford(def.cost) && this.supplyFree() >= def.supply;
  }
  timeToAfford(cost) {
    let t = 0;
    for (const [k, v] of Object.entries(cost || {})) {
      const need = v - (this.stock[k] ?? 0);
      if (need > 0) {
        const rate = (this.incomeRate[k] || 0) / 60;
        if (rate <= 0) return Infinity;
        t = Math.max(t, need / rate);
      }
    }
    return t;
  }
  serialize() {
    return { stock: { ...this.stock }, gathered: { ...this.gathered }, spent: { ...this.spent },
      supplyUsed: this.supplyUsed, supplyCap: this.supplyCap, upgrades: [...this.upgrades] };
  }
}
// Harvest cycle state machine for a worker.
export const CARRY_CAPACITY = 10;
export const HARVEST_TIME = 2.0;
export function harvestStep(worker, node, dropoff, dt, economy, time = 0) {
  // returns event string or null; mutates worker order phase
  const o = worker.order;
  if (!o.phase) o.phase = 'toNode';
  if (o.phase === 'toNode') {
    if (!node || node.amount <= 0) return 'nodeDepleted';
    if (Math.hypot(worker.x - (node.x + 0.5), worker.y - (node.y + 0.5)) < 1.3) { o.phase = 'mining'; worker.harvestTimer = 0; return 'arrivedNode'; }
    return null;
  }
  if (o.phase === 'mining') {
    worker.harvestTimer += dt;
    if (worker.harvestTimer >= HARVEST_TIME) {
      const taken = Math.min(CARRY_CAPACITY, node ? node.amount : 0);
      if (node) node.amount -= taken;
      worker.carry = { kind: node ? node.kind : 'gold', amount: taken };
      o.phase = taken > 0 ? 'toDropoff' : 'toNode';
      return taken > 0 ? 'mined' : 'nodeDepleted';
    }
    return null;
  }
  if (o.phase === 'toDropoff') {
    if (!dropoff) return 'noDropoff';
    if (Math.hypot(worker.x - dropoff.cx, worker.y - dropoff.cy) < dropoff.radius + 1.2) {
      economy.deposit(worker.carry.kind, worker.carry.amount, time);
      const amt = worker.carry.amount;
      worker.carry = { kind: null, amount: 0 };
      o.phase = 'toNode';
      return `deposited:${amt}`;
    }
    return null;
  }
  return null;
}
export function harvestTarget(worker, grid, buildings) {
  const o = worker.order;
  if (o.phase === 'toDropoff') {
    const d = nearestDropoff(worker, buildings);
    return d ? { x: d.cx, y: d.cy } : null;
  }
  const node = grid.resourceNodes.find(n => n.id === o.nodeId && n.amount > 0)
    || grid.nearestResource(worker.x, worker.y, o.resourceKind || 'gold');
  if (node) o.nodeId = node.id;
  return node ? { x: node.x + 0.5, y: node.y + 0.5 } : null;
}
export function nearestDropoff(unit, buildings) {
  let best = null, bd = Infinity;
  for (const b of buildings) {
    if (!b.alive || !b.complete || b.owner !== unit.owner) continue;
    if (!BUILDING_TYPES[b.type].dropoff) continue;
    const d = (b.cx - unit.x) ** 2 + (b.cy - unit.y) ** 2;
    if (d < bd) { bd = d; best = b; }
  }
  return best;
}
// Ideal worker split given desired income ratio.
export function workerAllocation(totalWorkers, goldRatio = 0.65) {
  const gold = Math.round(totalWorkers * goldRatio);
  return { gold, wood: totalWorkers - gold };
}
export function saturation(nodeCount, workersOnKind) {
  // ~2.5 workers per node before diminishing returns
  const ideal = nodeCount * 2.5;
  return ideal ? Math.min(1.5, workersOnKind / ideal) : 0;
}
// Build order: ordered steps with supply/time triggers.
export const BUILD_ORDERS = {
  rush: [
    { atSupply: 8, action: 'train', unit: 'worker', count: 4 },
    { atSupply: 12, action: 'build', building: 'barracks' },
    { atSupply: 14, action: 'train', unit: 'infantry', count: 6 },
    { atSupply: 20, action: 'build', building: 'farm' },
    { atSupply: 22, action: 'attack', armySize: 6 },
  ],
  boom: [
    { atSupply: 8, action: 'train', unit: 'worker', count: 8 },
    { atSupply: 16, action: 'build', building: 'farm' },
    { atSupply: 18, action: 'build', building: 'barracks' },
    { atSupply: 20, action: 'expand' },
    { atSupply: 26, action: 'build', building: 'archery' },
    { atSupply: 30, action: 'build', building: 'stable' },
    { atSupply: 40, action: 'attack', armySize: 18 },
  ],
  turtle: [
    { atSupply: 8, action: 'train', unit: 'worker', count: 6 },
    { atSupply: 14, action: 'build', building: 'barracks' },
    { atSupply: 16, action: 'build', building: 'tower' },
    { atSupply: 18, action: 'build', building: 'archery' },
    { atSupply: 22, action: 'build', building: 'tower' },
    { atSupply: 28, action: 'build', building: 'workshop' },
    { atSupply: 44, action: 'attack', armySize: 24 },
  ],
  tech: [
    { atSupply: 8, action: 'train', unit: 'worker', count: 6 },
    { atSupply: 14, action: 'build', building: 'barracks' },
    { atSupply: 16, action: 'build', building: 'archery' },
    { atSupply: 20, action: 'build', building: 'temple' },
    { atSupply: 24, action: 'build', building: 'stable' },
    { atSupply: 30, action: 'build', building: 'workshop' },
    { atSupply: 38, action: 'attack', armySize: 16 },
  ],
};
export class BuildOrderRunner {
  constructor(name = 'boom') {
    this.name = name;
    this.steps = (BUILD_ORDERS[name] || BUILD_ORDERS.boom).map(s => ({ ...s, done: 0, completed: false }));
    this.index = 0;
  }
  current() { return this.steps[this.index] || null; }
  // state: {supplyUsed, hasBuilding(type), countUnit(type), armySize}
  nextAction(state) {
    while (this.index < this.steps.length) {
      const s = this.steps[this.index];
      if (state.supplyUsed < (s.atSupply ?? 0) && s.action !== 'attack') {
        // still allow training workers to reach supply trigger
        if (!(s.action === 'train' && s.unit === 'worker')) return null;
      }
      if (s.action === 'build' && state.hasBuilding(s.building)) { s.completed = true; this.index++; continue; }
      if (s.action === 'train' && s.done >= (s.count || 1)) { s.completed = true; this.index++; continue; }
      if (s.action === 'attack') {
        if (state.armySize >= (s.armySize || 10)) { s.completed = true; this.index++; return { action: 'attack' }; }
        return null;
      }
      if (s.action === 'expand') { s.completed = true; this.index++; return { action: 'expand' }; }
      return s;
    }
    return null;
  }
  markTrained(unit) {
    const s = this.current();
    if (s && s.action === 'train' && s.unit === unit) s.done++;
  }
  progress() { return this.steps.length ? this.index / this.steps.length : 1; }
}
export function techAvailable(buildingType, ownedBuildings) {
  const def = BUILDING_TYPES[buildingType];
  if (!def) return false;
  return (def.requires || []).every(r => ownedBuildings.includes(r));
}
export function productionOptions(buildings) {
  const out = new Set();
  for (const b of buildings) if (b.complete && b.alive)
    for (const u of BUILDING_TYPES[b.type].produces) out.add(u);
  return [...out];
}
export function queueProduction(building, unitType, economy) {
  const def = UNIT_TYPES[unitType];
  if (!def || !building.complete) return { ok: false, reason: 'invalid' };
  if (!BUILDING_TYPES[building.type].produces.includes(unitType)) return { ok: false, reason: 'cannot-produce' };
  if (building.queue.length >= 5) return { ok: false, reason: 'queue-full' };
  if (economy.supplyFree() < def.supply) return { ok: false, reason: 'supply-blocked' };
  if (!economy.spend(def.cost)) return { ok: false, reason: 'cannot-afford' };
  economy.supplyUsed += def.supply;
  building.queue.push({ unit: unitType, progress: 0, total: def.trainTime });
  return { ok: true };
}
export function cancelProduction(building, index, economy) {
  const item = building.queue[index];
  if (!item) return false;
  economy.refund(UNIT_TYPES[item.unit].cost, 1);
  economy.supplyUsed -= UNIT_TYPES[item.unit].supply;
  building.queue.splice(index, 1);
  return true;
}
export function tickProduction(building, dt) {
  if (!building.complete || !building.queue.length) return null;
  const item = building.queue[0];
  item.progress += dt;
  if (item.progress >= item.total) { building.queue.shift(); return item.unit; }
  return null;
}
