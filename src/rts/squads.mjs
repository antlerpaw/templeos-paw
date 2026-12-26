// Squads: control groups with roles, cohesion checks, regroup/retreat logic.
import { formationCenter, cohesion, formationSlots } from './formation.mjs';
import { armyPower, engagementVerdict } from './combat.mjs';
import { hpFraction, composition } from './units.mjs';
let _nextSquad = 1;
export class Squad {
  constructor(owner, units = [], opts = {}) {
    this.id = opts.id ?? _nextSquad++;
    this.owner = owner;
    this.unitIds = new Set(units.map(u => u.id ?? u));
    this.formation = opts.formation || 'box';
    this.role = opts.role || 'main'; // main | harass | defense | siege | scout
    this.rallyPoint = opts.rallyPoint || null;
    this.state = 'idle'; // idle | moving | fighting | retreating | regrouping
    this.createdAt = opts.time || 0;
  }
  add(unit) { this.unitIds.add(unit.id ?? unit); }
  remove(unit) { this.unitIds.delete(unit.id ?? unit); }
  members(unitsById) {
    return [...this.unitIds].map(id => unitsById.get(id)).filter(u => u && u.alive);
  }
  prune(unitsById) {
    for (const id of [...this.unitIds]) {
      const u = unitsById.get(id);
      if (!u || !u.alive) this.unitIds.delete(id);
    }
    return this.unitIds.size;
  }
  center(unitsById) { return formationCenter(this.members(unitsById)); }
  power(unitsById) { return armyPower(this.members(unitsById)); }
  averageHp(unitsById) {
    const m = this.members(unitsById);
    return m.length ? m.reduce((s, u) => s + hpFraction(u), 0) / m.length : 0;
  }
  composition(unitsById) { return composition(this.members(unitsById)); }
  cohesionScore(unitsById) {
    const m = this.members(unitsById);
    if (m.length < 2) return 1;
    const slots = formationSlots(this.formation, m.length, formationCenter(m), 0);
    return cohesion(m, slots);
  }
  spread(unitsById) {
    const m = this.members(unitsById);
    if (!m.length) return 0;
    const c = formationCenter(m);
    return Math.max(...m.map(u => Math.hypot(u.x - c.x, u.y - c.y)));
  }
  needsRegroup(unitsById) { return this.spread(unitsById) > 9 || this.cohesionScore(unitsById) < 0.18; }
  shouldRetreat(unitsById, enemies, opts = {}) {
    const verdict = engagementVerdict(this.members(unitsById), enemies);
    const hp = this.averageHp(unitsById);
    if (hp < (opts.hpThreshold ?? 0.3) && verdict.ratio < 1.2) return true;
    return verdict.verdict === 'retreat';
  }
  moveCommand(x, y, kind = 'attackMove') {
    this.state = kind === 'attackMove' ? 'fighting' : 'moving';
    return { player: this.owner, kind, unitIds: [...this.unitIds], x, y, formation: this.formation };
  }
  retreatCommand(rally) {
    this.state = 'retreating';
    const target = rally || this.rallyPoint;
    if (!target) return null;
    return { player: this.owner, kind: 'move', unitIds: [...this.unitIds], x: target.x, y: target.y, formation: 'column' };
  }
  regroupCommand(unitsById) {
    this.state = 'regrouping';
    const c = this.center(unitsById);
    return { player: this.owner, kind: 'move', unitIds: [...this.unitIds], x: c.x, y: c.y, formation: this.formation };
  }
  summary(unitsById) {
    return { id: this.id, role: this.role, state: this.state, size: this.members(unitsById).length,
      power: Math.round(this.power(unitsById)), avgHp: +this.averageHp(unitsById).toFixed(2),
      composition: this.composition(unitsById) };
  }
}
export class SquadManager {
  constructor(owner) { this.owner = owner; this.squads = new Map(); this.controlGroups = new Map(); }
  create(units, opts = {}) {
    const squad = new Squad(this.owner, units, opts);
    this.squads.set(squad.id, squad);
    return squad;
  }
  assignControlGroup(number, units) {
    const squad = this.create(units, { role: `group${number}` });
    this.controlGroups.set(number, squad.id);
    return squad;
  }
  controlGroup(number) {
    const id = this.controlGroups.get(number);
    return id ? this.squads.get(id) : null;
  }
  // Split army into main + harass + defense by composition.
  autoSplit(units, opts = {}) {
    const army = units.filter(u => u.alive && u.type !== 'worker');
    const harass = army.filter(u => u.type === 'cavalry' || u.type === 'scout');
    const siege = army.filter(u => u.type === 'siege');
    const main = army.filter(u => !harass.includes(u) && !siege.includes(u));
    const squads = [];
    if (main.length) squads.push(this.create(main, { role: 'main', formation: 'box' }));
    if (harass.length >= 3) squads.push(this.create(harass, { role: 'harass', formation: 'wedge' }));
    else if (harass.length && squads.length) harass.forEach(u => squads[0].add(u));
    if (siege.length) squads.push(this.create(siege, { role: 'siege', formation: 'line' }));
    return squads;
  }
  pruneAll(unitsById) {
    for (const [id, squad] of this.squads) if (squad.prune(unitsById) === 0) this.squads.delete(id);
  }
  totalPower(unitsById) {
    return [...this.squads.values()].reduce((s, sq) => s + sq.power(unitsById), 0);
  }
  // Per-tick squad orders: regroup scattered, retreat losing squads.
  think(unitsById, enemies, rallyPoint) {
    const cmds = [];
    this.pruneAll(unitsById);
    for (const squad of this.squads.values()) {
      const center = squad.center(unitsById);
      const nearbyFoes = enemies.filter(e => Math.hypot((e.cx ?? e.x) - center.x, (e.cy ?? e.y) - center.y) < 14);
      if (nearbyFoes.length && squad.shouldRetreat(unitsById, nearbyFoes)) {
        const cmd = squad.retreatCommand(rallyPoint);
        if (cmd) cmds.push(cmd);
      } else if (!nearbyFoes.length && squad.needsRegroup(unitsById) && squad.state !== 'regrouping') {
        cmds.push(squad.regroupCommand(unitsById));
      }
    }
    return cmds;
  }
}
export function splitEvenly(units, groups) {
  const out = Array.from({ length: groups }, () => []);
  units.forEach((u, i) => out[i % groups].push(u));
  return out.filter(g => g.length);
}
