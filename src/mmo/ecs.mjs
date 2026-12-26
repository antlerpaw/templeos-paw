export class EventBus {
  constructor() {
    this.handlers = new Map();
    this.onceHandlers = new Map();
    this.history = [];
    this.historyLimit = 200;
    this.emitted = 0;
  }
  on(event, handler) {
    if (typeof handler !== "function") {
      throw new TypeError("handler must be a function");
    }
    if (!this.handlers.has(event)) {
      this.handlers.set(event, new Set());
    }
    this.handlers.get(event).add(handler);
    return () => this.off(event, handler);
  }
  once(event, handler) {
    if (!this.onceHandlers.has(event)) {
      this.onceHandlers.set(event, new Set());
    }
    this.onceHandlers.get(event).add(handler);
    return () => this.onceHandlers.get(event)?.delete(handler);
  }
  off(event, handler) {
    const set = this.handlers.get(event);
    if (set) {
      set.delete(handler);
      if (set.size === 0) {
        this.handlers.delete(event);
      }
    }
  }
  emit(event, payload) {
    this.emitted++;
    this.history.push({ event, payload, sequence: this.emitted });
    if (this.history.length > this.historyLimit) {
      this.history.splice(0, this.history.length - this.historyLimit);
    }
    let delivered = 0;
    const set = this.handlers.get(event);
    if (set) {
      for (const handler of [...set]) {
        handler(payload, event);
        delivered++;
      }
    }
    const onceSet = this.onceHandlers.get(event);
    if (onceSet) {
      for (const handler of [...onceSet]) {
        handler(payload, event);
        delivered++;
      }
      this.onceHandlers.delete(event);
    }
    const wildcard = this.handlers.get("*");
    if (wildcard && event !== "*") {
      for (const handler of [...wildcard]) {
        handler(payload, event);
        delivered++;
      }
    }
    return delivered;
  }
  clear(event) {
    if (event === undefined) {
      this.handlers.clear();
      this.onceHandlers.clear();
      return;
    }
    this.handlers.delete(event);
    this.onceHandlers.delete(event);
  }
  listenerCount(event) {
    return (this.handlers.get(event)?.size || 0) + (this.onceHandlers.get(event)?.size || 0);
  }
}
const COMPONENT_FACTORIES = {
  position: (data = {}) => ({ x: data.x ?? 0, y: data.y ?? 0, facing: data.facing ?? 0 }),
  velocity: (data = {}) => ({ vx: data.vx ?? 0, vy: data.vy ?? 0, maxSpeed: data.maxSpeed ?? 6 }),
  health: (data = {}) => ({
    current: data.current ?? data.max ?? 100,
    max: data.max ?? 100,
    regenPerTick: data.regenPerTick ?? 0,
    shield: data.shield ?? 0,
    dead: data.dead ?? false,
  }),
  mana: (data = {}) => ({
    current: data.current ?? data.max ?? 50,
    max: data.max ?? 50,
    regenPerTick: data.regenPerTick ?? 0.2,
  }),
  identity: (data = {}) => ({
    name: data.name ?? "unnamed",
    kind: data.kind ?? "npc",
    faction: data.faction ?? "neutral",
    level: data.level ?? 1,
  }),
  collider: (data = {}) => ({
    radius: data.radius ?? 0.45,
    solid: data.solid ?? true,
    canSwim: data.canSwim ?? false,
  }),
  ai: (data = {}) => ({
    state: data.state ?? "idle",
    targetId: data.targetId ?? null,
    homeX: data.homeX ?? 0,
    homeY: data.homeY ?? 0,
    aggroRadius: data.aggroRadius ?? 10,
    leashRadius: data.leashRadius ?? 28,
    wanderSeed: data.wanderSeed ?? 1,
    nextThinkTick: data.nextThinkTick ?? 0,
  }),
  player: (data = {}) => ({
    accountId: data.accountId ?? null,
    characterId: data.characterId ?? null,
    connected: data.connected ?? true,
    lastInputTick: data.lastInputTick ?? 0,
    cheatScore: data.cheatScore ?? 0,
  }),
  inventoryRef: (data = {}) => ({ inventoryId: data.inventoryId ?? null }),
  questRef: (data = {}) => ({ questLogId: data.questLogId ?? null }),
  partyRef: (data = {}) => ({ partyId: data.partyId ?? null }),
  guildRef: (data = {}) => ({ guildId: data.guildId ?? null, rank: data.rank ?? "member" }),
  loot: (data = {}) => ({
    tableId: data.tableId ?? "default",
    goldMin: data.goldMin ?? 0,
    goldMax: data.goldMax ?? 5,
    xp: data.xp ?? 10,
  }),
  respawn: (data = {}) => ({
    spawnX: data.spawnX ?? 0,
    spawnY: data.spawnY ?? 0,
    respawnTicks: data.respawnTicks ?? 200,
    respawnAtTick: data.respawnAtTick ?? 0,
  }),
};
export function knownComponents() {
  return Object.keys(COMPONENT_FACTORIES);
}
export function createComponent(name, data = {}) {
  const factory = COMPONENT_FACTORIES[name];
  if (!factory) {
    throw new RangeError(`unknown component ${name}`);
  }
  return factory(data);
}
export class WorldEcs {
  constructor() {
    this.nextId = 1;
    this.entities = new Map();
    this.componentStores = new Map();
    this.tags = new Map();
    this.events = new EventBus();
    this.systems = [];
    this.tickCount = 0;
    this.freeIds = [];
    this.queryCache = new Map();
    this.version = 0;
  }
  createEntity(components = {}, tags = []) {
    const id = this.freeIds.length > 0 ? this.freeIds.pop() : this.nextId++;
    const entity = { id, createdTick: this.tickCount, tags: new Set(tags) };
    this.entities.set(id, entity);
    for (const tag of tags) {
      this.addTag(id, tag);
    }
    for (const [name, data] of Object.entries(components)) {
      this.addComponent(id, name, data);
    }
    this.version++;
    this.events.emit("entity_created", { id });
    return id;
  }
  hasEntity(id) {
    return this.entities.has(id);
  }
  destroyEntity(id) {
    if (!this.entities.has(id)) {
      return false;
    }
    for (const store of this.componentStores.values()) {
      store.delete(id);
    }
    for (const set of this.tags.values()) {
      set.delete(id);
    }
    this.entities.delete(id);
    this.freeIds.push(id);
    this.version++;
    this.events.emit("entity_destroyed", { id });
    return true;
  }
  addComponent(id, name, data = {}) {
    if (!this.entities.has(id)) {
      throw new RangeError(`no entity ${id}`);
    }
    if (!this.componentStores.has(name)) {
      this.componentStores.set(name, new Map());
    }
    const component = COMPONENT_FACTORIES[name] ? createComponent(name, data) : { ...data };
    this.componentStores.get(name).set(id, component);
    this.version++;
    return component;
  }
  getComponent(id, name) {
    return this.componentStores.get(name)?.get(id) ?? null;
  }
  hasComponent(id, name) {
    return this.componentStores.get(name)?.has(id) ?? false;
  }
  removeComponent(id, name) {
    const store = this.componentStores.get(name);
    if (!store) {
      return false;
    }
    const removed = store.delete(id);
    if (removed) {
      this.version++;
    }
    return removed;
  }
  componentsOf(id) {
    const out = {};
    for (const [name, store] of this.componentStores) {
      if (store.has(id)) {
        out[name] = store.get(id);
      }
    }
    return out;
  }
  addTag(id, tag) {
    if (!this.tags.has(tag)) {
      this.tags.set(tag, new Set());
    }
    this.tags.get(tag).add(id);
    this.entities.get(id)?.tags.add(tag);
  }
  removeTag(id, tag) {
    this.tags.get(tag)?.delete(id);
    this.entities.get(id)?.tags.delete(tag);
  }
  hasTag(id, tag) {
    return this.tags.get(tag)?.has(id) ?? false;
  }
  entitiesWithTag(tag) {
    return [...(this.tags.get(tag) || [])].filter((id) => this.entities.has(id));
  }
  query(componentNames = [], options = {}) {
    const cacheKey = `${componentNames.join("+")}|${options.tag || ""}|${this.version}`;
    if (this.queryCache.has(cacheKey)) {
      return [...this.queryCache.get(cacheKey)];
    }
    let candidates = null;
    if (componentNames.length === 0) {
      candidates = [...this.entities.keys()];
    } else {
      let smallest = null;
      for (const name of componentNames) {
        const store = this.componentStores.get(name);
        if (!store) {
          candidates = [];
          smallest = null;
          break;
        }
        if (smallest === null || store.size < smallest.size) {
          smallest = store;
        }
      }
      if (candidates === null) {
        candidates = [...smallest.keys()];
        for (const name of componentNames) {
          const store = this.componentStores.get(name);
          candidates = candidates.filter((id) => store.has(id));
        }
      }
    }
    candidates = candidates.filter((id) => this.entities.has(id));
    if (options.tag) {
      candidates = candidates.filter((id) => this.hasTag(id, options.tag));
    }
    if (options.where) {
      candidates = candidates.filter((id) => options.where(id, this));
    }
    candidates.sort((a, b) => a - b);
    if (this.queryCache.size > 128) {
      this.queryCache.clear();
    }
    this.queryCache.set(cacheKey, candidates);
    return [...candidates];
  }
  each(componentNames, callback) {
    const ids = this.query(componentNames);
    let count = 0;
    for (const id of ids) {
      const components = componentNames.map((name) => this.getComponent(id, name));
      callback(id, ...components);
      count++;
    }
    return count;
  }
  registerSystem(name, phase, fn) {
    if (typeof fn !== "function") {
      throw new TypeError("system must be a function");
    }
    if (this.systems.some((s) => s.name === name)) {
      throw new RangeError(`duplicate system ${name}`);
    }
    const system = { name, phase, fn, runs: 0, totalMs: 0, enabled: true };
    this.systems.push(system);
    this.systems.sort((a, b) => a.phase - b.phase);
    return system;
  }
  setSystemEnabled(name, enabled) {
    const system = this.systems.find((s) => s.name === name);
    if (!system) {
      return false;
    }
    system.enabled = enabled;
    return true;
  }
  runSystems(context = {}, dt = 0.05) {
    const results = [];
    for (const system of this.systems) {
      if (!system.enabled) {
        continue;
      }
      const started = performance.now();
      const result = system.fn(this, context, dt, this.tickCount);
      system.runs++;
      system.totalMs += performance.now() - started;
      results.push({ name: system.name, result });
    }
    return results;
  }
  tick(context = {}, dt = 0.05) {
    this.tickCount++;
    const results = this.runSystems(context, dt);
    this.events.emit("tick", { tick: this.tickCount });
    return results;
  }
  count() {
    return this.entities.size;
  }
  serializeEntity(id) {
    if (!this.entities.has(id)) {
      return null;
    }
    const components = {};
    for (const [name, component] of Object.entries(this.componentsOf(id))) {
      components[name] = JSON.parse(JSON.stringify(component));
    }
    return { id, tags: [...this.entities.get(id).tags], components };
  }
  deserializeEntity(data, preserveId = false) {
    let id;
    if (preserveId && !this.entities.has(data.id)) {
      id = data.id;
      this.entities.set(id, { id, createdTick: this.tickCount, tags: new Set(data.tags || []) });
      if (id >= this.nextId) {
        this.nextId = id + 1;
      }
      for (const tag of data.tags || []) {
        this.addTag(id, tag);
      }
      for (const [name, component] of Object.entries(data.components || {})) {
        this.addComponent(id, name, component);
      }
      this.version++;
    } else {
      id = this.createEntity(data.components || {}, data.tags || []);
    }
    return id;
  }
  serialize() {
    return {
      nextId: this.nextId,
      tickCount: this.tickCount,
      entities: [...this.entities.keys()].map((id) => this.serializeEntity(id)),
    };
  }
  static deserialize(data) {
    const ecs = new WorldEcs();
    ecs.tickCount = data.tickCount || 0;
    for (const entityData of data.entities || []) {
      ecs.deserializeEntity(entityData, true);
    }
    ecs.nextId = Math.max(ecs.nextId, data.nextId || 1);
    return ecs;
  }
  stats() {
    const componentCounts = {};
    for (const [name, store] of this.componentStores) {
      componentCounts[name] = store.size;
    }
    const tagCounts = {};
    for (const [tag, set] of this.tags) {
      tagCounts[tag] = set.size;
    }
    return {
      entities: this.entities.size,
      nextId: this.nextId,
      tick: this.tickCount,
      componentCounts,
      tagCounts,
      systems: this.systems.map((s) => ({ name: s.name, phase: s.phase, runs: s.runs, enabled: s.enabled })),
    };
  }
}
export function distanceBetween(ecs, aId, bId) {
  const a = ecs.getComponent(aId, "position");
  const b = ecs.getComponent(bId, "position");
  if (!a || !b) {
    return Infinity;
  }
  return Math.hypot(a.x - b.x, a.y - b.y);
}
export function isAlive(ecs, id) {
  const health = ecs.getComponent(id, "health");
  if (!health) {
    return ecs.hasEntity(id);
  }
  return !health.dead && health.current > 0;
}
export function applyDamageToHealth(health, amount) {
  if (health.dead) {
    return { dealt: 0, shieldAbsorbed: 0, killed: false, alreadyDead: true };
  }
  let remaining = Math.max(0, amount);
  let shieldAbsorbed = 0;
  if (health.shield > 0) {
    shieldAbsorbed = Math.min(health.shield, remaining);
    health.shield -= shieldAbsorbed;
    remaining -= shieldAbsorbed;
  }
  health.current = Math.max(0, health.current - remaining);
  const killed = health.current <= 0;
  if (killed) {
    health.dead = true;
  }
  return { dealt: remaining, shieldAbsorbed, killed, alreadyDead: false };
}
export function applyHealingToHealth(health, amount) {
  if (health.dead) {
    return { healed: 0, overheal: amount };
  }
  const before = health.current;
  health.current = Math.min(health.max, health.current + Math.max(0, amount));
  const healed = health.current - before;
  return { healed, overheal: Math.max(0, amount - healed) };
}
