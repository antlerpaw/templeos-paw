export const ACTION_COSTS = Object.freeze({
  move: 100,
  moveDiagonal: 141,
  attack: 100,
  cast: 120,
  useItem: 80,
  pickup: 50,
  drop: 30,
  equip: 60,
  openDoor: 60,
  closeDoor: 60,
  wait: 100,
  descend: 100,
  search: 100,
  talk: 50,
});
export class Scheduler {
  constructor(options = {}) {
    this.actors = new Map();
    this.time = 0;
    this.turn = 0;
    this.threshold = options.threshold ?? 100;
    this.sequence = 0;
  }
  add(actor, options = {}) {
    if (!actor || actor.id === undefined) throw new TypeError("actor needs id");
    const entry = {
      actor,
      energy: options.energy ?? actor.energy ?? 0,
      speed: options.speed ?? actor.speed ?? 100,
      order: this.sequence++,
      asleepUntil: 0,
    };
    actor.energy = entry.energy;
    actor.speed = entry.speed;
    this.actors.set(actor.id, entry);
    return entry;
  }
  remove(actorOrId) {
    const id = typeof actorOrId === "object" ? actorOrId.id : actorOrId;
    return this.actors.delete(id);
  }
  has(actorOrId) {
    const id = typeof actorOrId === "object" ? actorOrId.id : actorOrId;
    return this.actors.has(id);
  }
  get size() {
    return this.actors.size;
  }
  setSpeed(actor, speed) {
    const entry = this.actors.get(actor.id);
    if (!entry) return false;
    entry.speed = Math.max(1, speed);
    actor.speed = entry.speed;
    return true;
  }
  delay(actor, amount) {
    const entry = this.actors.get(actor.id);
    if (!entry) return false;
    entry.energy -= amount;
    actor.energy = entry.energy;
    return true;
  }
  grant(actor, amount) {
    const entry = this.actors.get(actor.id);
    if (!entry) return false;
    entry.energy += amount;
    actor.energy = entry.energy;
    return true;
  }
  sleep(actor, duration) {
    const entry = this.actors.get(actor.id);
    if (!entry) return false;
    entry.asleepUntil = this.time + duration;
    return true;
  }
  wake(actor) {
    const entry = this.actors.get(actor.id);
    if (!entry) return false;
    entry.asleepUntil = 0;
    return true;
  }
  readyActors() {
    return [...this.actors.values()]
      .filter((entry) => entry.energy >= this.threshold && entry.actor.alive !== false)
      .sort((a, b) => b.energy - a.energy || a.order - b.order)
      .map((entry) => entry.actor);
  }
  peekNext() {
    let best = null;
    for (const entry of this.actors.values()) {
      if (entry.actor.alive === false) continue;
      if (!best || entry.energy > best.energy) best = entry;
      else if (entry.energy === best.energy && entry.order < best.order) best = entry;
    }
    return best ? best.actor : null;
  }
  advanceUntilReady(maxTicks = 100000) {
    if (this.actors.size === 0) return null;
    for (let tick = 0; tick < maxTicks; tick++) {
      const ready = this.readyActors();
      if (ready.length > 0) return ready[0];
      let anyAlive = false;
      let minWait = Infinity;
      for (const entry of this.actors.values()) {
        if (entry.actor.alive === false) continue;
        anyAlive = true;
        const effectiveSpeed = Math.max(1, entry.speed);
        const needed = Math.ceil((this.threshold - entry.energy) / effectiveSpeed);
        const sleepWait = Math.max(0, entry.asleepUntil - this.time);
        minWait = Math.min(minWait, Math.max(needed, sleepWait, 1));
      }
      if (!anyAlive) return null;
      const step = Number.isFinite(minWait) ? minWait : 1;
      this.time += step;
      for (const entry of this.actors.values()) {
        if (entry.actor.alive === false) continue;
        if (this.time < entry.asleepUntil) continue;
        entry.energy += entry.speed * step;
        entry.actor.energy = entry.energy;
      }
    }
    return null;
  }
  spend(actor, cost) {
    const entry = this.actors.get(actor.id);
    if (!entry) return false;
    entry.energy -= cost;
    actor.energy = entry.energy;
    this.turn++;
    return true;
  }
  act(actor, actionName = "wait", customCost = null) {
    const cost = customCost ?? ACTION_COSTS[actionName] ?? 100;
    return this.spend(actor, cost);
  }
  nextAndSpend(actionName = "wait") {
    const actor = this.advanceUntilReady();
    if (!actor) return null;
    this.act(actor, actionName);
    return actor;
  }
  runTurns(count, handler) {
    const log = [];
    for (let i = 0; i < count; i++) {
      const actor = this.advanceUntilReady();
      if (!actor) break;
      const result = handler(actor, this);
      const cost = typeof result === "number"
        ? result
        : ACTION_COSTS[result?.action ?? "wait"] ?? 100;
      this.spend(actor, cost);
      log.push({ actorId: actor.id, time: this.time, cost, result });
      if (result?.stop) break;
    }
    return log;
  }
  purgeDead() {
    let removed = 0;
    for (const [id, entry] of this.actors.entries()) {
      if (entry.actor.alive === false || entry.actor.hp <= 0) {
        this.actors.delete(id);
        removed++;
      }
    }
    return removed;
  }
  snapshot() {
    return {
      time: this.time,
      turn: this.turn,
      threshold: this.threshold,
      sequence: this.sequence,
      entries: [...this.actors.values()].map((entry) => ({
        actorId: entry.actor.id,
        energy: entry.energy,
        speed: entry.speed,
        order: entry.order,
        asleepUntil: entry.asleepUntil,
      })),
    };
  }
  restore(snapshot, actorById) {
    this.time = snapshot.time ?? 0;
    this.turn = snapshot.turn ?? 0;
    this.threshold = snapshot.threshold ?? 100;
    this.sequence = snapshot.sequence ?? 0;
    this.actors.clear();
    for (const saved of snapshot.entries ?? []) {
      const actor = actorById.get(saved.actorId);
      if (!actor) continue;
      this.actors.set(actor.id, {
        actor,
        energy: saved.energy,
        speed: saved.speed,
        order: saved.order,
        asleepUntil: saved.asleepUntil ?? 0,
      });
      actor.energy = saved.energy;
      actor.speed = saved.speed;
    }
    return this;
  }
}
export function speedFromDexterity(dexterity, base = 100) {
  return Math.max(40, Math.round(base + (dexterity - 10) * 4));
}
export function simulateSpeeds(specs, turns = 1000) {
  const scheduler = new Scheduler();
  const actors = specs.map((spec, index) => ({
    id: spec.id ?? index,
    name: spec.name ?? `actor-${index}`,
    speed: spec.speed ?? 100,
    energy: 0,
    alive: true,
    actions: 0,
  }));
  for (const actor of actors) scheduler.add(actor);
  scheduler.runTurns(turns, (actor) => {
    actor.actions++;
    return { action: "wait" };
  });
  return actors.map((actor) => ({
    id: actor.id,
    name: actor.name,
    speed: actor.speed,
    actions: actor.actions,
  }));
}
