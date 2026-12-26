// AI commander: macro (economy/build order), scouting, waves, defense.
// Emits plain commands; the Game executes them. Difficulty scales reaction,
// economy efficiency, aggression and mistakes — never hidden information
// (it only sees fog-filtered entities the caller passes in).
import { BuildOrderRunner, BUILDING_TYPES, techAvailable, workerAllocation } from './economy.mjs';
import { UNIT_TYPES, composition } from './units.mjs';
import { counterComposition, armyPower, engagementVerdict } from './combat.mjs';
import { researchOptions } from './upgrades.mjs';
export const DIFFICULTIES = {
  easy:   { reactionTime: 3.0, apm: 25,  ecoBonus: 0.85, aggression: 0.35, workerTarget: 14, armyTarget: 14, scoutInterval: 75, mistakeRate: 0.25, retreatRatio: 0.9, expandAt: 420, micro: false, label: 'easy' },
  normal: { reactionTime: 1.6, apm: 60,  ecoBonus: 1.0,  aggression: 0.55, workerTarget: 20, armyTarget: 22, scoutInterval: 50, mistakeRate: 0.1,  retreatRatio: 0.75, expandAt: 300, micro: false, label: 'normal' },
  hard:   { reactionTime: 0.8, apm: 120, ecoBonus: 1.1,  aggression: 0.75, workerTarget: 26, armyTarget: 30, scoutInterval: 35, mistakeRate: 0.03, retreatRatio: 0.6,  expandAt: 210, micro: true,  label: 'hard' },
  insane: { reactionTime: 0.35, apm: 240, ecoBonus: 1.25, aggression: 0.92, workerTarget: 32, armyTarget: 40, scoutInterval: 22, mistakeRate: 0.0,  retreatRatio: 0.45, expandAt: 150, micro: true,  label: 'insane' },
};
export class Commander {
  constructor(playerId, difficulty = 'normal', opts = {}) {
    this.playerId = playerId;
    this.diff = { ...(DIFFICULTIES[difficulty] || DIFFICULTIES.normal), ...(opts.overrides || {}) };
    this.difficulty = difficulty;
    this.buildOrder = new BuildOrderRunner(opts.buildOrder || (difficulty === 'easy' ? 'turtle' : 'boom'));
    this.timer = 0; this.scoutTimer = 10; this.waveNumber = 0;
    this.state = 'buildup'; // buildup | attacking | defending | expanding
    this.lastAttackAt = -999; this.knownEnemyBase = null; this.lastDefendAt = -999;
    this.commandsIssued = 0; this.decisions = [];
    this.rng = opts.rng || null;
  }
  // view: {time, ownUnits, ownBuildings, visibleEnemies, ghosts, economy, grid, fog}
  think(view, dt) {
    this.timer -= dt;
    if (this.timer > 0) return [];
    this.timer = this.diff.reactionTime;
    const cmds = [];
    const push = c => { cmds.push({ player: this.playerId, ...c }); this.commandsIssued++; };
    const workers = view.ownUnits.filter(u => u.type === 'worker' && u.alive);
    const army = view.ownUnits.filter(u => u.type !== 'worker' && u.alive);
    const idleWorkers = workers.filter(u => u.order.kind === 'idle');
    const townHall = view.ownBuildings.find(b => b.type === 'townHall' && b.alive);
    if (!townHall) return cmds;
    // --- economy: assign idle workers by allocation ratio
    const alloc = workerAllocation(workers.length, 0.65);
    const onGold = workers.filter(u => u.order.kind === 'harvest' && u.order.resourceKind === 'gold').length;
    for (const w of idleWorkers) {
      const kind = onGold < alloc.gold ? 'gold' : 'wood';
      push({ kind: 'harvest', unitIds: [w.id], resourceKind: kind });
    }
    // --- build order + production
    const state = {
      supplyUsed: view.economy.supplyUsed,
      hasBuilding: t => view.ownBuildings.some(b => b.type === t && b.alive),
      countUnit: t => view.ownUnits.filter(u => u.type === t).length,
      armySize: army.length,
    };
    const action = this.buildOrder.nextAction(state);
    if (action) this._executeBuildAction(action, view, push, workers, townHall);
    this._macroProduction(view, push, workers, army);
    this._maybeBuild(view, push, workers, townHall);
    this._maybeResearch(view, push, army);
    // --- scouting
    this.scoutTimer -= this.diff.reactionTime;
    if (this.scoutTimer <= 0) {
      this.scoutTimer = this.diff.scoutInterval;
      const scout = army.find(u => u.type === 'scout' && u.order.kind !== 'scout')
        || workers.find(u => u.order.kind === 'harvest');
      if (scout && view.fog && view.rng) {
        const target = this.knownEnemyBase || view.fog.scoutTarget(this.playerId, view.rng);
        push({ kind: 'scout', unitIds: [scout.id], x: target.x, y: target.y });
      }
    }
    // remember enemy buildings seen
    for (const e of view.visibleEnemies) if (e.isBuilding && e.type === 'townHall')
      this.knownEnemyBase = { x: e.cx, y: e.cy };
    if (!this.knownEnemyBase) {
      const ghost = (view.ghosts || []).find(g => g.isBuilding && g.type === 'townHall');
      if (ghost) this.knownEnemyBase = { x: ghost.x, y: ghost.y };
    }
    // --- defense: enemies near base -> pull army home
    const threats = view.visibleEnemies.filter(e => !e.isBuilding &&
      Math.hypot((e.cx ?? e.x) - townHall.cx, (e.cy ?? e.y) - townHall.cy) < 18);
    if (threats.length >= 2) {
      this.state = 'defending';
      if (view.time - this.lastDefendAt < 4) return cmds;
      this.lastDefendAt = view.time;
      const cx = threats.reduce((s, e) => s + (e.cx ?? e.x), 0) / threats.length;
      const cy = threats.reduce((s, e) => s + (e.cy ?? e.y), 0) / threats.length;
      const defenders = army.filter(u => u.order.kind !== 'attackMove' || this.state === 'defending');
      if (defenders.length) push({ kind: 'attackMove', unitIds: defenders.map(u => u.id), x: cx, y: cy, formation: 'box' });
      // workers flee to town hall
      const endangered = workers.filter(w => threats.some(t => Math.hypot(t.x - w.x, t.y - w.y) < 6));
      if (endangered.length) push({ kind: 'move', unitIds: endangered.map(u => u.id), x: townHall.cx, y: townHall.cy + 4 });
      this.decisions.push({ time: view.time, decision: 'defend', threats: threats.length });
      return cmds;
    }
    if (this.state === 'defending') this.state = 'buildup';
    // --- attack waves
    const verdict = engagementVerdict(army, view.visibleEnemies.filter(e => !e.isBuilding));
    const armyReady = army.length >= Math.min(this.diff.armyTarget, 8 + this.waveNumber * 6);
    const cooldownOk = view.time - this.lastAttackAt > 90 / Math.max(0.2, this.diff.aggression);
    const target = this.knownEnemyBase || (view.enemyStart || null);
    if (armyReady && cooldownOk && target && verdict.ratio > this.diff.retreatRatio) {
      this.state = 'attacking'; this.waveNumber++; this.lastAttackAt = view.time;
      const attackers = army.filter(u => u.type !== 'scout');
      push({ kind: 'attackMove', unitIds: attackers.map(u => u.id), x: target.x, y: target.y, formation: 'wedge' });
      this.decisions.push({ time: view.time, decision: 'attack', wave: this.waveNumber, size: attackers.length });
    } else if (this.state === 'attacking' && verdict.verdict === 'retreat' && army.length) {
      this.state = 'buildup';
      push({ kind: 'move', unitIds: army.map(u => u.id), x: townHall.cx + 3, y: townHall.cy + 3 });
      this.decisions.push({ time: view.time, decision: 'retreat', ratio: verdict.ratio });
    }
    // --- expansion
    if (view.time > this.diff.expandAt && view.economy.stock.gold > 450 &&
        view.ownBuildings.filter(b => b.type === 'townHall').length < 2) {
      const exp = this._expansionSpot(view);
      const builder = workers.find(u => u.order.kind === 'harvest');
      if (exp && builder) {
        push({ kind: 'build', unitIds: [builder.id], building: 'townHall', x: exp.x, y: exp.y });
        this.decisions.push({ time: view.time, decision: 'expand', at: exp });
      }
    }
    return cmds;
  }
  _executeBuildAction(action, view, push, workers, townHall) {
    if (action.action === 'train') {
      const producer = view.ownBuildings.find(b => b.complete && b.alive &&
        BUILDING_TYPES[b.type].produces.includes(action.unit) && b.queue.length < 2);
      if (producer && view.economy.canTrain(action.unit)) {
        push({ kind: 'train', buildingId: producer.id, unit: action.unit });
        this.buildOrder.markTrained(action.unit);
      }
    } else if (action.action === 'build') {
      this._orderBuilding(action.building, view, push, workers, townHall);
    } else if (action.action === 'attack') {
      this.lastAttackAt = -999; // force wave check next think
    }
  }
  _orderBuilding(type, view, push, workers, townHall) {
    if (view.ownBuildings.some(b => b.type === type && b.alive && !b.complete)) return false;
    const def = BUILDING_TYPES[type];
    if (!view.economy.canAfford(def.cost)) return false;
    const owned = view.ownBuildings.filter(b => b.complete).map(b => b.type);
    if (!techAvailable(type, owned)) return false;
    const spot = this._placementSpot(view, townHall, def);
    const builder = workers.find(u => u.order.kind === 'harvest') || workers[0];
    if (!spot || !builder) return false;
    push({ kind: 'build', unitIds: [builder.id], building: type, x: spot.x, y: spot.y });
    return true;
  }
  _placementSpot(view, townHall, def) {
    // Ring search: keep clear of resource lines and the town-hall exit so
    // workers never get walled off from their mine.
    let best = null, bestScore = -Infinity;
    for (let r = 4; r <= 13; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const x = Math.floor(townHall.cx) + dx, y = Math.floor(townHall.cy) + dy;
      if (!view.grid.canPlace(x, y, def.w, def.h)) continue;
      const cx = x + def.w / 2, cy = y + def.h / 2;
      const dNode = Math.min(...view.grid.resourceNodes.map(n => Math.hypot(n.x - cx, n.y - cy)), 99);
      if (dNode < 4.5) continue;
      const dTh = Math.hypot(cx - townHall.cx, cy - townHall.cy);
      const score = Math.min(dNode, 10) - Math.abs(dTh - 7) * 0.7;
      if (score > bestScore) { bestScore = score; best = { x, y }; }
    }
    return best || view.grid.findPlacement(Math.floor(townHall.cx) + 4, Math.floor(townHall.cy) + 4, def.w, def.h, 14);
  }
  _maybeBuild(view, push, workers, townHall) {
    const eco = view.economy;
    // supply block prevention
    if (eco.supplyFree() <= 3 && eco.canAfford(BUILDING_TYPES.farm.cost) &&
        !view.ownBuildings.some(b => b.type === 'farm' && !b.complete))
      this._orderBuilding('farm', view, push, workers, townHall);
    // tech progression when rich
    const ladder = ['barracks', 'archery', 'stable', 'workshop', 'temple'];
    for (const b of ladder) {
      if (!view.ownBuildings.some(x => x.type === b && x.alive) && eco.stock.gold > 250) {
        if (this._orderBuilding(b, view, push, workers, townHall)) break;
      }
    }
    if (this.diff.aggression < 0.6 && eco.stock.gold > 300 &&
        view.ownBuildings.filter(b => b.type === 'tower').length < 2)
      this._orderBuilding('tower', view, push, workers, townHall);
  }
  _maybeResearch(view, push, army) {
    if (army.length < 6 || view.economy.stock.gold < 350) return;
    const owned = view.ownBuildings.filter(b => b.complete).map(b => b.type);
    const options = researchOptions(owned, view.economy.upgrades);
    for (const opt of options) {
      if (!view.economy.canAfford(opt.cost)) continue;
      const building = view.ownBuildings.find(b => b.complete && b.alive && !b.research &&
        ['barracks', 'archery', 'stable', 'workshop'].includes(b.type));
      if (building) {
        push({ kind: 'research', buildingId: building.id, upgrade: opt.name });
        this.decisions.push({ time: view.time, decision: 'research', upgrade: opt.name });
        return;
      }
    }
  }
  _macroProduction(view, push, workers, army) {
    const eco = view.economy;
    // workers up to target
    const th = view.ownBuildings.find(b => b.type === 'townHall' && b.complete && b.queue.length === 0);
    if (th && workers.length < this.diff.workerTarget && eco.canTrain('worker') &&
        !(this.rng && this.rng.chance(this.diff.mistakeRate)))
      push({ kind: 'train', buildingId: th.id, unit: 'worker' });
    // army: counter composition of visible enemies
    const enemyComp = composition(view.visibleEnemies.filter(e => !e.isBuilding));
    const mix = counterComposition(enemyComp);
    const ownComp = composition(army);
    const desired = Object.entries(mix).sort((a, b) => {
      const deficit = t => (mix[t] * Math.max(10, army.length + 4)) - (ownComp[t] || 0);
      return deficit(b[0]) - deficit(a[0]);
    }).map(([t]) => t);
    for (const unitType of desired) {
      const producer = view.ownBuildings.find(b => b.complete && b.alive &&
        BUILDING_TYPES[b.type].produces.includes(unitType) && b.queue.length < 2);
      if (producer && eco.canTrain(unitType) && eco.stock.gold > 60) {
        push({ kind: 'train', buildingId: producer.id, unit: unitType });
        break; // one per think tick keeps APM honest
      }
    }
  }
  _expansionSpot(view) {
    let best = null, bd = Infinity;
    const own = view.ownBuildings.filter(b => b.type === 'townHall');
    for (const node of view.grid.resourceNodes) {
      if (node.kind !== 'gold' || node.amount < 800) continue;
      const dOwn = Math.min(...own.map(b => Math.hypot(b.cx - node.x, b.cy - node.y)));
      if (dOwn < 14) continue;
      if (dOwn < bd) { bd = dOwn; best = { x: node.x - 6, y: node.y - 2 }; }
    }
    if (!best) return null;
    return view.grid.findPlacement(Math.floor(best.x), Math.floor(best.y), 4, 4, 8);
  }
  summary() {
    return { player: this.playerId, difficulty: this.difficulty, state: this.state,
      waves: this.waveNumber, commandsIssued: this.commandsIssued,
      buildOrderProgress: this.buildOrder.progress(), decisions: this.decisions.slice(-8) };
  }
}
export function pickBuildOrder(difficulty, rng) {
  const pools = { easy: ['turtle', 'boom'], normal: ['boom', 'rush', 'tech'], hard: ['rush', 'tech', 'boom'], insane: ['rush', 'tech'] };
  const pool = pools[difficulty] || pools.normal;
  return rng ? rng.pick(pool) : pool[0];
}
export { UNIT_TYPES };
