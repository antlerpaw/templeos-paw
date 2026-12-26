export class ComponentType {
  constructor(name, factory, options = {}) {
    if (!name || typeof name !== "string") throw new Error("component name required");
    if (typeof factory !== "function") throw new Error(`component ${name} factory required`);
    this.name = name;
    this.factory = factory;
    this.serialize = options.serialize ?? ((data) => structuredCloneSafe(data));
    this.deserialize = options.deserialize ?? ((data) => structuredCloneSafe(data));
    this.onAdd = options.onAdd ?? null;
    this.onRemove = options.onRemove ?? null;
    this.id = -1;
  }
  create(overrides) {
    const base = this.factory();
    if (overrides === undefined) return base;
    if (base && typeof base === "object" && overrides && typeof overrides === "object" && !Array.isArray(base)) {
      return Object.assign(base, overrides);
    }
    return overrides;
  }
}
export function structuredCloneSafe(value) {
  if (value === null || value === undefined) return value;
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(structuredCloneSafe);
  if (value instanceof Map) {
    const out = new Map();
    for (const [k, v] of value) out.set(k, structuredCloneSafe(v));
    return out;
  }
  if (value instanceof Set) return new Set([...value].map(structuredCloneSafe));
  if (typeof value.toJSON === "function" && value.constructor?.name !== "Object") {
    return structuredCloneSafe(value.toJSON());
  }
  const out = {};
  for (const key of Object.keys(value)) {
    const v = value[key];
    if (typeof v === "function") continue;
    out[key] = structuredCloneSafe(v);
  }
  return out;
}
export class Archetype {
  constructor(key, typeIds) {
    this.key = key;
    this.typeIds = [...typeIds].sort((a, b) => a - b);
    this.typeSet = new Set(this.typeIds);
    this.entities = [];
    this.indexOf = new Map();
    this.columns = new Map();
    for (const id of this.typeIds) this.columns.set(id, []);
  }
  has(typeId) { return this.typeSet.has(typeId); }
  hasAll(typeIds) {
    for (const id of typeIds) if (!this.typeSet.has(id)) return false;
    return true;
  }
  hasNone(typeIds) {
    for (const id of typeIds) if (this.typeSet.has(id)) return false;
    return true;
  }
  add(entity, dataByType) {
    const row = this.entities.length;
    this.entities.push(entity);
    this.indexOf.set(entity, row);
    for (const id of this.typeIds) this.columns.get(id).push(dataByType.get(id));
    return row;
  }
  remove(entity) {
    const row = this.indexOf.get(entity);
    if (row === undefined) return null;
    const last = this.entities.length - 1;
    const removed = new Map();
    for (const id of this.typeIds) removed.set(id, this.columns.get(id)[row]);
    if (row !== last) {
      const moved = this.entities[last];
      this.entities[row] = moved;
      this.indexOf.set(moved, row);
      for (const id of this.typeIds) this.columns.get(id)[row] = this.columns.get(id)[last];
    }
    this.entities.pop();
    for (const id of this.typeIds) this.columns.get(id).pop();
    this.indexOf.delete(entity);
    return removed;
  }
  get(entity, typeId) {
    const row = this.indexOf.get(entity);
    if (row === undefined) return undefined;
    return this.columns.get(typeId)?.[row];
  }
  set(entity, typeId, value) {
    const row = this.indexOf.get(entity);
    if (row === undefined) throw new Error(`entity ${entity} not in archetype ${this.key}`);
    this.columns.get(typeId)[row] = value;
  }
  get size() { return this.entities.length; }
}
export class Query {
  constructor(world, spec) {
    this.world = world;
    this.all = spec.all ?? [];
    this.any = spec.any ?? [];
    this.none = spec.none ?? [];
    this.allIds = this.all.map((t) => world.typeId(t));
    this.anyIds = this.any.map((t) => world.typeId(t));
    this.noneIds = this.none.map((t) => world.typeId(t));
    this.cachedVersion = -1;
    this.cachedArchetypes = [];
  }
  matchesArchetype(arch) {
    if (!arch.hasAll(this.allIds)) return false;
    if (!arch.hasNone(this.noneIds)) return false;
    if (this.anyIds.length > 0 && !this.anyIds.some((id) => arch.has(id))) return false;
    return true;
  }
  archetypes() {
    if (this.cachedVersion === this.world.archetypeVersion) return this.cachedArchetypes;
    this.cachedArchetypes = [...this.world.archetypes.values()].filter((a) => this.matchesArchetype(a));
    this.cachedVersion = this.world.archetypeVersion;
    return this.cachedArchetypes;
  }
  entities() {
    const out = [];
    for (const arch of this.archetypes()) out.push(...arch.entities);
    return out;
  }
  count() {
    let n = 0;
    for (const arch of this.archetypes()) n += arch.size;
    return n;
  }
  first() {
    for (const arch of this.archetypes()) if (arch.size > 0) return arch.entities[0];
    return null;
  }
  forEach(callback) {
    for (const arch of this.archetypes()) {
      const cols = this.allIds.map((id) => arch.columns.get(id));
      for (let row = 0; row < arch.entities.length; row++) {
        const comps = cols.map((c) => c[row]);
        callback(arch.entities[row], ...comps);
      }
    }
  }
  map(callback) {
    const out = [];
    this.forEach((e, ...c) => out.push(callback(e, ...c)));
    return out;
  }
  filter(predicate) {
    const out = [];
    this.forEach((e, ...c) => { if (predicate(e, ...c)) out.push(e); });
    return out;
  }
}
export class EventBus {
  constructor() {
    this.handlers = new Map();
    this.queue = [];
    this.onceHandlers = new Map();
  }
  on(type, handler) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type).add(handler);
    return () => this.off(type, handler);
  }
  once(type, handler) {
    if (!this.onceHandlers.has(type)) this.onceHandlers.set(type, new Set());
    this.onceHandlers.get(type).add(handler);
    return () => this.onceHandlers.get(type)?.delete(handler);
  }
  off(type, handler) {
    this.handlers.get(type)?.delete(handler);
    this.onceHandlers.get(type)?.delete(handler);
  }
  emit(type, payload) {
    const event = { type, payload };
    const hs = this.handlers.get(type);
    if (hs) for (const h of [...hs]) h(payload, event);
    const once = this.onceHandlers.get(type);
    if (once && once.size > 0) {
      const list = [...once];
      once.clear();
      for (const h of list) h(payload, event);
    }
    const wild = this.handlers.get("*");
    if (wild && type !== "*") for (const h of [...wild]) h(payload, event);
    return event;
  }
  enqueue(type, payload) {
    this.queue.push({ type, payload });
  }
  flush() {
    const pending = this.queue;
    this.queue = [];
    for (const e of pending) this.emit(e.type, e.payload);
    return pending.length;
  }
  clear() {
    this.handlers.clear();
    this.onceHandlers.clear();
    this.queue = [];
  }
  listenerCount(type) {
    return (this.handlers.get(type)?.size ?? 0) + (this.onceHandlers.get(type)?.size ?? 0);
  }
}
export class CommandBuffer {
  constructor(world) {
    this.world = world;
    this.commands = [];
  }
  spawn(components = []) {
    this.commands.push({ kind: "spawn", components });
    return this;
  }
  despawn(entity) {
    this.commands.push({ kind: "despawn", entity });
    return this;
  }
  add(entity, type, data) {
    this.commands.push({ kind: "add", entity, type, data });
    return this;
  }
  remove(entity, type) {
    this.commands.push({ kind: "remove", entity, type });
    return this;
  }
  set(entity, type, data) {
    this.commands.push({ kind: "set", entity, type, data });
    return this;
  }
  custom(fn) {
    this.commands.push({ kind: "custom", fn });
    return this;
  }
  get size() { return this.commands.length; }
  apply() {
    const spawned = [];
    const cmds = this.commands;
    this.commands = [];
    for (const cmd of cmds) {
      if (cmd.kind === "spawn") spawned.push(this.world.spawn(cmd.components));
      else if (cmd.kind === "despawn") this.world.despawn(cmd.entity);
      else if (cmd.kind === "add") this.world.add(cmd.entity, cmd.type, cmd.data);
      else if (cmd.kind === "remove") this.world.remove(cmd.entity, cmd.type);
      else if (cmd.kind === "set") this.world.set(cmd.entity, cmd.type, cmd.data);
      else if (cmd.kind === "custom") cmd.fn(this.world);
    }
    return spawned;
  }
  clear() { this.commands = []; }
}
export class SystemScheduler {
  constructor(world) {
    this.world = world;
    this.systems = [];
    this.byName = new Map();
  }
  add(name, fn, options = {}) {
    if (this.byName.has(name)) throw new Error(`duplicate system: ${name}`);
    const entry = {
      name,
      fn,
      phase: options.phase ?? "update",
      order: options.order ?? 0,
      enabled: options.enabled ?? true,
      runCount: 0,
      totalMs: 0,
    };
    this.systems.push(entry);
    this.byName.set(name, entry);
    this.systems.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    return entry;
  }
  remove(name) {
    const entry = this.byName.get(name);
    if (!entry) return false;
    this.byName.delete(name);
    this.systems = this.systems.filter((s) => s !== entry);
    return true;
  }
  setEnabled(name, enabled) {
    const entry = this.byName.get(name);
    if (!entry) throw new Error(`unknown system: ${name}`);
    entry.enabled = enabled;
  }
  run(phase, dt, context = {}) {
    let ran = 0;
    for (const entry of this.systems) {
      if (!entry.enabled) continue;
      if (entry.phase !== phase) continue;
      const start = performanceNow();
      entry.fn(this.world, dt, context);
      entry.totalMs += performanceNow() - start;
      entry.runCount += 1;
      ran += 1;
    }
    return ran;
  }
  list() {
    return this.systems.map((s) => ({ name: s.name, phase: s.phase, order: s.order, enabled: s.enabled, runCount: s.runCount }));
  }
}
function performanceNow() {
  if (typeof performance !== "undefined" && performance.now) return performance.now();
  return Date.now();
}
export class World {
  constructor(options = {}) {
    this.types = new Map();
    this.typeList = [];
    this.archetypes = new Map();
    this.entityArchetype = new Map();
    this.entityGeneration = new Map();
    this.freeIds = [];
    this.nextId = 1;
    this.archetypeVersion = 0;
    this.events = new EventBus();
    this.commands = new CommandBuffer(this);
    this.scheduler = new SystemScheduler(this);
    this.resources = new Map();
    this.tags = new Map();
    this.tick = 0;
    this.time = 0;
    this.name = options.name ?? "world";
    this.emptyArchetype = this.getOrCreateArchetype([]);
  }
  register(type) {
    if (this.types.has(type.name)) {
      const existing = this.types.get(type.name);
      if (existing !== type) throw new Error(`component already registered: ${type.name}`);
      return type;
    }
    type.id = this.typeList.length;
    this.types.set(type.name, type);
    this.typeList.push(type);
    return type;
  }
  define(name, factory, options) {
    return this.register(new ComponentType(name, factory, options));
  }
  type(nameOrType) {
    if (nameOrType instanceof ComponentType) {
      if (nameOrType.id < 0) this.register(nameOrType);
      return nameOrType;
    }
    const t = this.types.get(nameOrType);
    if (!t) throw new Error(`unknown component: ${nameOrType}`);
    return t;
  }
  typeId(nameOrType) { return this.type(nameOrType).id; }
  archetypeKey(typeIds) {
    return [...typeIds].sort((a, b) => a - b).join(",");
  }
  getOrCreateArchetype(typeIds) {
    const key = this.archetypeKey(typeIds);
    let arch = this.archetypes.get(key);
    if (!arch) {
      arch = new Archetype(key, typeIds);
      this.archetypes.set(key, arch);
      this.archetypeVersion += 1;
    }
    return arch;
  }
  allocateId() {
    if (this.freeIds.length > 0) return this.freeIds.pop();
    const id = this.nextId;
    this.nextId += 1;
    return id;
  }
  spawn(components = []) {
    const entity = this.allocateId();
    const generation = (this.entityGeneration.get(entity) ?? 0) + 1;
    this.entityGeneration.set(entity, generation);
    const dataByType = new Map();
    for (const entry of components) {
      const [typeRef, overrides] = Array.isArray(entry) ? entry : [entry, undefined];
      const type = this.type(typeRef);
      dataByType.set(type.id, type.create(overrides));
    }
    const arch = this.getOrCreateArchetype([...dataByType.keys()]);
    arch.add(entity, dataByType);
    this.entityArchetype.set(entity, arch);
    for (const [id, data] of dataByType) {
      const type = this.typeList[id];
      if (type.onAdd) type.onAdd(this, entity, data);
    }
    this.events.emit("entity:spawned", { entity, generation });
    return entity;
  }
  isAlive(entity) { return this.entityArchetype.has(entity); }
  generation(entity) { return this.entityGeneration.get(entity) ?? 0; }
  handle(entity) { return { id: entity, generation: this.generation(entity) }; }
  isHandleAlive(handle) {
    return this.isAlive(handle.id) && this.generation(handle.id) === handle.generation;
  }
  despawn(entity) {
    const arch = this.entityArchetype.get(entity);
    if (!arch) return false;
    const removed = arch.remove(entity);
    this.entityArchetype.delete(entity);
    this.tags.delete(entity);
    if (removed) {
      for (const [id, data] of removed) {
        const type = this.typeList[id];
        if (type.onRemove) type.onRemove(this, entity, data);
      }
    }
    this.freeIds.push(entity);
    this.events.emit("entity:despawned", { entity });
    return true;
  }
  clearEntities() {
    const all = [...this.entityArchetype.keys()];
    for (const e of all) this.despawn(e);
    return all.length;
  }
  has(entity, typeRef) {
    const arch = this.entityArchetype.get(entity);
    if (!arch) return false;
    return arch.has(this.typeId(typeRef));
  }
  get(entity, typeRef) {
    const arch = this.entityArchetype.get(entity);
    if (!arch) return undefined;
    return arch.get(entity, this.typeId(typeRef));
  }
  require(entity, typeRef) {
    const value = this.get(entity, typeRef);
    if (value === undefined) throw new Error(`entity ${entity} missing component ${this.type(typeRef).name}`);
    return value;
  }
  set(entity, typeRef, data) {
    const type = this.type(typeRef);
    if (!this.has(entity, type)) {
      this.add(entity, type, data);
      return this.get(entity, type);
    }
    const value = type.create(data);
    this.entityArchetype.get(entity).set(entity, type.id, value);
    return value;
  }
  patch(entity, typeRef, partial) {
    const current = this.require(entity, typeRef);
    Object.assign(current, partial);
    return current;
  }
  add(entity, typeRef, overrides) {
    const type = this.type(typeRef);
    const arch = this.entityArchetype.get(entity);
    if (!arch) throw new Error(`cannot add component to dead entity ${entity}`);
    if (arch.has(type.id)) {
      if (overrides !== undefined) Object.assign(arch.get(entity, type.id), overrides);
      return arch.get(entity, type.id);
    }
    const data = arch.remove(entity);
    const value = type.create(overrides);
    data.set(type.id, value);
    const next = this.getOrCreateArchetype([...data.keys()]);
    next.add(entity, data);
    this.entityArchetype.set(entity, next);
    if (type.onAdd) type.onAdd(this, entity, value);
    this.events.emit("component:added", { entity, component: type.name });
    return value;
  }
  remove(entity, typeRef) {
    const type = this.type(typeRef);
    const arch = this.entityArchetype.get(entity);
    if (!arch || !arch.has(type.id)) return false;
    const data = arch.remove(entity);
    const removedValue = data.get(type.id);
    data.delete(type.id);
    const next = this.getOrCreateArchetype([...data.keys()]);
    next.add(entity, data);
    this.entityArchetype.set(entity, next);
    if (type.onRemove) type.onRemove(this, entity, removedValue);
    this.events.emit("component:removed", { entity, component: type.name });
    return true;
  }
  componentNames(entity) {
    const arch = this.entityArchetype.get(entity);
    if (!arch) return [];
    return arch.typeIds.map((id) => this.typeList[id].name);
  }
  query(spec) {
    if (Array.isArray(spec)) return new Query(this, { all: spec });
    return new Query(this, spec ?? {});
  }
  addTag(entity, tag) {
    if (!this.tags.has(entity)) this.tags.set(entity, new Set());
    this.tags.get(entity).add(tag);
  }
  removeTag(entity, tag) { this.tags.get(entity)?.delete(tag); }
  hasTag(entity, tag) { return this.tags.get(entity)?.has(tag) ?? false; }
  entitiesWithTag(tag) {
    const out = [];
    for (const [entity, set] of this.tags) if (set.has(tag) && this.isAlive(entity)) out.push(entity);
    return out.sort((a, b) => a - b);
  }
  setResource(key, value) { this.resources.set(key, value); return value; }
  getResource(key) { return this.resources.get(key); }
  requireResource(key) {
    if (!this.resources.has(key)) throw new Error(`missing resource: ${key}`);
    return this.resources.get(key);
  }
  removeResource(key) { return this.resources.delete(key); }
  addSystem(name, fn, options) { return this.scheduler.add(name, fn, options); }
  step(dt, context = {}) {
    this.tick += 1;
    this.time += dt;
    this.scheduler.run("preUpdate", dt, context);
    this.scheduler.run("update", dt, context);
    this.commands.apply();
    this.scheduler.run("postUpdate", dt, context);
    this.events.flush();
    return this.tick;
  }
  stats() {
    let entities = 0;
    for (const arch of this.archetypes.values()) entities += arch.size;
    return {
      name: this.name,
      tick: this.tick,
      time: this.time,
      entities,
      archetypes: this.archetypes.size,
      componentTypes: this.typeList.length,
      freeIds: this.freeIds.length,
      nextId: this.nextId,
    };
  }
  serialize() {
    const entities = [];
    const ids = [...this.entityArchetype.keys()].sort((a, b) => a - b);
    for (const entity of ids) {
      const arch = this.entityArchetype.get(entity);
      const components = {};
      for (const id of arch.typeIds) {
        const type = this.typeList[id];
        components[type.name] = type.serialize(arch.get(entity, id));
      }
      entities.push({
        id: entity,
        generation: this.generation(entity),
        tags: [...(this.tags.get(entity) ?? [])].sort(),
        components,
      });
    }
    return {
      version: 1,
      name: this.name,
      tick: this.tick,
      time: this.time,
      nextId: this.nextId,
      freeIds: [...this.freeIds],
      entities,
    };
  }
  deserialize(data, options = {}) {
    if (!data || data.version !== 1) throw new Error("unsupported world save version");
    if (!options.keepExisting) this.clearEntities();
    const idMap = new Map();
    for (const saved of data.entities) {
      const components = [];
      for (const [name, raw] of Object.entries(saved.components)) {
        const type = this.types.get(name);
        if (!type) {
          if (options.strict) throw new Error(`unknown component in save: ${name}`);
          continue;
        }
        components.push([type, type.deserialize(structuredCloneSafe(raw))]);
      }
      const entity = this.spawn(components);
      idMap.set(saved.id, entity);
      for (const tag of saved.tags ?? []) this.addTag(entity, tag);
    }
    this.tick = data.tick ?? this.tick;
    this.time = data.time ?? this.time;
    return idMap;
  }
  cloneEntity(entity, overrides = {}) {
    const arch = this.entityArchetype.get(entity);
    if (!arch) throw new Error(`cannot clone dead entity ${entity}`);
    const components = [];
    for (const id of arch.typeIds) {
      const type = this.typeList[id];
      const data = type.deserialize(type.serialize(arch.get(entity, id)));
      if (overrides[type.name]) Object.assign(data, overrides[type.name]);
      components.push([type, data]);
    }
    const copy = this.spawn(components);
    for (const tag of this.tags.get(entity) ?? []) this.addTag(copy, tag);
    return copy;
  }
}
export function defineComponent(name, factory, options) {
  return new ComponentType(name, factory, options);
}
