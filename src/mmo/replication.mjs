import { Inventory, Wallet } from "./economy.mjs";
import { QuestLog } from "./social.mjs";
import { StatBlock } from "./combat.mjs";

function roundTo(value, places) {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}
export function snapshotEntity(ecs, entityId, tick) {
  const position = ecs.getComponent(entityId, "position");
  const velocity = ecs.getComponent(entityId, "velocity");
  const health = ecs.getComponent(entityId, "health");
  const mana = ecs.getComponent(entityId, "mana");
  const identity = ecs.getComponent(entityId, "identity");
  if (!position || !identity) {
    return null;
  }
  return {
    id: entityId,
    tick,
    x: roundTo(position.x, 3),
    y: roundTo(position.y, 3),
    facing: roundTo(position.facing, 3),
    vx: velocity ? roundTo(velocity.vx, 3) : 0,
    vy: velocity ? roundTo(velocity.vy, 3) : 0,
    health: health ? Math.round(health.current) : null,
    maxHealth: health ? health.max : null,
    shield: health ? Math.round(health.shield) : 0,
    mana: mana ? Math.round(mana.current) : null,
    maxMana: mana ? mana.max : null,
    name: identity.name,
    kind: identity.kind,
    faction: identity.faction,
    level: identity.level,
    dead: health ? health.dead : false,
  };
}
export function createSnapshot(ecs, entityIds, tick, center = null, radius = Infinity) {
  const entities = [];
  for (const id of entityIds) {
    const snap = snapshotEntity(ecs, id, tick);
    if (!snap) {
      continue;
    }
    if (center) {
      const dist = Math.hypot(snap.x - center.x, snap.y - center.y);
      if (dist > radius) {
        continue;
      }
      snap.distance = roundTo(dist, 2);
    }
    entities.push(snap);
  }
  entities.sort((a, b) => a.id - b.id);
  return { tick, entities, entityCount: entities.length };
}
export function diffSnapshots(previous, current) {
  const previousById = new Map((previous?.entities || []).map((e) => [e.id, e]));
  const currentById = new Map(current.entities.map((e) => [e.id, e]));
  const spawned = [];
  const despawned = [];
  const updated = [];
  for (const entity of current.entities) {
    const before = previousById.get(entity.id);
    if (!before) {
      spawned.push(entity);
      continue;
    }
    const changes = { id: entity.id };
    let changed = false;
    for (const field of ["x", "y", "facing", "vx", "vy", "health", "maxHealth", "shield", "mana", "level", "dead"]) {
      if (before[field] !== entity[field]) {
        changes[field] = entity[field];
        changed = true;
      }
    }
    if (changed) {
      updated.push(changes);
    }
  }
  for (const entity of previous?.entities || []) {
    if (!currentById.has(entity.id)) {
      despawned.push(entity.id);
    }
  }
  return {
    fromTick: previous ? previous.tick : null,
    toTick: current.tick,
    spawned,
    despawned,
    updated,
    isEmpty: spawned.length === 0 && despawned.length === 0 && updated.length === 0,
  };
}
export function applyDelta(snapshot, delta) {
  const byId = new Map(snapshot.entities.map((e) => [e.id, { ...e }]));
  for (const id of delta.despawned) {
    byId.delete(id);
  }
  for (const entity of delta.spawned) {
    byId.set(entity.id, { ...entity });
  }
  for (const change of delta.updated) {
    const entity = byId.get(change.id);
    if (entity) {
      Object.assign(entity, change);
    }
  }
  const entities = [...byId.values()].sort((a, b) => a.id - b.id);
  return { tick: delta.toTick, entities, entityCount: entities.length };
}
export function estimateDeltaBytes(delta) {
  return JSON.stringify(delta).length;
}
export function estimateSnapshotBytes(snapshot) {
  return JSON.stringify(snapshot).length;
}
export class ClientView {
  constructor(playerId, viewRadius = 48) {
    this.playerId = playerId;
    this.viewRadius = viewRadius;
    this.lastSnapshot = null;
    this.knownEntityIds = new Set();
    this.bytesSent = 0;
    this.snapshotsSent = 0;
    this.deltasSent = 0;
  }
  buildUpdate(ecs, allEntityIds, tick, center) {
    const snapshot = createSnapshot(ecs, allEntityIds, tick, center, this.viewRadius);
    if (!this.lastSnapshot) {
      this.lastSnapshot = snapshot;
      this.knownEntityIds = new Set(snapshot.entities.map((e) => e.id));
      this.bytesSent += estimateSnapshotBytes(snapshot);
      this.snapshotsSent++;
      return { type: "snapshot", snapshot };
    }
    const delta = diffSnapshots(this.lastSnapshot, snapshot);
    this.lastSnapshot = snapshot;
    this.knownEntityIds = new Set(snapshot.entities.map((e) => e.id));
    this.bytesSent += estimateDeltaBytes(delta);
    this.deltasSent++;
    return { type: "delta", delta };
  }
  reset() {
    this.lastSnapshot = null;
    this.knownEntityIds.clear();
  }
  stats() {
    return {
      playerId: this.playerId,
      knownEntities: this.knownEntityIds.size,
      bytesSent: this.bytesSent,
      snapshotsSent: this.snapshotsSent,
      deltasSent: this.deltasSent,
      averageBytesPerUpdate: this.snapshotsSent + this.deltasSent > 0
        ? Math.round(this.bytesSent / (this.snapshotsSent + this.deltasSent))
        : 0,
    };
  }
}
export class InterpolationBuffer {
  constructor(delayTicks = 2) {
    this.delayTicks = delayTicks;
    this.frames = [];
    this.maxFrames = 32;
  }
  push(snapshot) {
    this.frames.push(snapshot);
    this.frames.sort((a, b) => a.tick - b.tick);
    if (this.frames.length > this.maxFrames) {
      this.frames.splice(0, this.frames.length - this.maxFrames);
    }
  }
  sample(renderTick) {
    const targetTick = renderTick - this.delayTicks;
    if (this.frames.length === 0) {
      return null;
    }
    if (this.frames.length === 1 || targetTick <= this.frames[0].tick) {
      return this.frames[0];
    }
    const last = this.frames[this.frames.length - 1];
    if (targetTick >= last.tick) {
      return this.extrapolate(last, targetTick - last.tick);
    }
    let before = this.frames[0];
    let after = last;
    for (let i = 0; i < this.frames.length - 1; i++) {
      if (this.frames[i].tick <= targetTick && this.frames[i + 1].tick >= targetTick) {
        before = this.frames[i];
        after = this.frames[i + 1];
        break;
      }
    }
    const span = after.tick - before.tick;
    const alpha = span === 0 ? 0 : (targetTick - before.tick) / span;
    const afterById = new Map(after.entities.map((e) => [e.id, e]));
    const entities = [];
    for (const entity of before.entities) {
      const next = afterById.get(entity.id);
      if (!next) {
        entities.push({ ...entity });
        continue;
      }
      entities.push({
        ...next,
        x: entity.x + (next.x - entity.x) * alpha,
        y: entity.y + (next.y - entity.y) * alpha,
        facing: entity.facing + (next.facing - entity.facing) * alpha,
      });
    }
    for (const entity of after.entities) {
      if (!before.entities.some((e) => e.id === entity.id)) {
        entities.push({ ...entity });
      }
    }
    return { tick: targetTick, entities, entityCount: entities.length, interpolated: true, alpha };
  }
  extrapolate(snapshot, ticksAhead) {
    const capped = Math.min(ticksAhead, 6);
    const dt = 0.05;
    const entities = snapshot.entities.map((entity) => ({
      ...entity,
      x: entity.x + (entity.vx || 0) * dt * capped,
      y: entity.y + (entity.vy || 0) * dt * capped,
    }));
    return { tick: snapshot.tick + ticksAhead, entities, entityCount: entities.length, extrapolated: true };
  }
}
export class CharacterRecord {
  constructor(data = {}) {
    this.characterId = data.characterId;
    this.accountId = data.accountId;
    this.name = data.name ?? "Hero";
    this.level = data.level ?? 1;
    this.experience = data.experience ?? 0;
    this.position = data.position ?? { x: 0, y: 0, facing: 0 };
    this.health = data.health ?? { current: 100, max: 100 };
    this.mana = data.mana ?? { current: 50, max: 50 };
    this.stats = data.stats instanceof StatBlock ? data.stats : new StatBlock(data.stats || {});
    this.wallet = data.wallet instanceof Wallet ? data.wallet : Wallet.deserialize(data.wallet || { copperTotal: 0 });
    this.inventory = data.inventory instanceof Inventory ? data.inventory : Inventory.deserialize(data.inventory || new Inventory().serialize());
    this.questLog = data.questLog instanceof QuestLog ? data.questLog : QuestLog.deserialize(data.questLog || { playerId: data.characterId, active: [], completed: [] });
    this.knownAbilities = data.knownAbilities ?? ["slash"];
    this.guildId = data.guildId ?? null;
    this.partyId = data.partyId ?? null;
    this.playtimeTicks = data.playtimeTicks ?? 0;
    this.deaths = data.deaths ?? 0;
    this.kills = data.kills ?? 0;
    this.createdTick = data.createdTick ?? 0;
    this.lastSavedTick = data.lastSavedTick ?? 0;
    this.version = data.version ?? 1;
  }
  gainExperience(amount, levelFunction) {
    this.experience += amount;
    const result = levelFunction(this.experience);
    const leveledUp = result.level > this.level;
    if (leveledUp) {
      const levelsGained = result.level - this.level;
      this.level = result.level;
      this.stats.level = result.level;
      this.stats.strength += levelsGained * 2;
      this.stats.agility += levelsGained;
      this.stats.intellect += levelsGained;
      this.stats.stamina += levelsGained * 2;
      this.health.max = this.stats.maxHealthFromStamina();
      this.health.current = this.health.max;
      this.mana.max = this.stats.maxManaFromIntellect();
      this.mana.current = this.mana.max;
    }
    return { experience: this.experience, level: this.level, leveledUp };
  }
  serialize(tick = 0) {
    this.lastSavedTick = tick;
    return {
      characterId: this.characterId,
      accountId: this.accountId,
      name: this.name,
      level: this.level,
      experience: this.experience,
      position: { ...this.position },
      health: { ...this.health },
      mana: { ...this.mana },
      stats: this.stats.serialize(),
      wallet: this.wallet.serialize(),
      inventory: this.inventory.serialize(),
      questLog: this.questLog.serialize(),
      knownAbilities: [...this.knownAbilities],
      guildId: this.guildId,
      partyId: this.partyId,
      playtimeTicks: this.playtimeTicks,
      deaths: this.deaths,
      kills: this.kills,
      createdTick: this.createdTick,
      lastSavedTick: tick,
      version: this.version,
    };
  }
  static deserialize(data) {
    if (data.version !== 1) {
      return CharacterRecord.migrate(data);
    }
    return new CharacterRecord(data);
  }
  static migrate(data) {
    const migrated = { ...data, version: 1 };
    if (!migrated.wallet && typeof migrated.gold === "number") {
      migrated.wallet = { copperTotal: migrated.gold * 10000 };
      delete migrated.gold;
    }
    if (!migrated.knownAbilities) {
      migrated.knownAbilities = ["slash"];
    }
    if (!migrated.questLog) {
      migrated.questLog = { playerId: migrated.characterId, active: [], completed: [] };
    }
    return new CharacterRecord(migrated);
  }
  checksum() {
    const text = JSON.stringify(this.serialize(this.lastSavedTick));
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16);
  }
}
export class CharacterStore {
  constructor() {
    this.records = new Map();
    this.byAccount = new Map();
    this.saveCount = 0;
    this.loadCount = 0;
  }
  save(record, tick) {
    const data = record.serialize(tick);
    this.records.set(record.characterId, JSON.parse(JSON.stringify(data)));
    if (!this.byAccount.has(record.accountId)) {
      this.byAccount.set(record.accountId, new Set());
    }
    this.byAccount.get(record.accountId).add(record.characterId);
    this.saveCount++;
    return { characterId: record.characterId, checksum: record.checksum(), savedTick: tick };
  }
  load(characterId) {
    const data = this.records.get(characterId);
    if (!data) {
      return null;
    }
    this.loadCount++;
    return CharacterRecord.deserialize(JSON.parse(JSON.stringify(data)));
  }
  delete(characterId) {
    const data = this.records.get(characterId);
    if (!data) {
      return false;
    }
    this.byAccount.get(data.accountId)?.delete(characterId);
    this.records.delete(characterId);
    return true;
  }
  listForAccount(accountId) {
    const ids = this.byAccount.get(accountId) || new Set();
    return [...ids].map((id) => {
      const data = this.records.get(id);
      return { characterId: id, name: data.name, level: data.level, lastSavedTick: data.lastSavedTick };
    });
  }
  exportJson() {
    return JSON.stringify([...this.records.values()]);
  }
  importJson(json) {
    const parsed = JSON.parse(json);
    let imported = 0;
    for (const data of parsed) {
      const record = CharacterRecord.deserialize(data);
      this.save(record, data.lastSavedTick || 0);
      imported++;
    }
    return imported;
  }
}
export function encodePacket(type, payload) {
  const body = JSON.stringify(payload);
  return { type, length: body.length, body, checksum: simpleChecksum(body) };
}
export function decodePacket(packet) {
  if (simpleChecksum(packet.body) !== packet.checksum) {
    return { ok: false, reason: "checksum_mismatch" };
  }
  try {
    return { ok: true, type: packet.type, payload: JSON.parse(packet.body) };
  } catch {
    return { ok: false, reason: "invalid_json" };
  }
}
export function simpleChecksum(text) {
  let hash = 5381;
  for (let i = 0; i < text.length; i++) {
    hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
  }
  return hash.toString(16);
}
export class InputBuffer {
  constructor(maxSize = 64) {
    this.maxSize = maxSize;
    this.inputs = [];
    this.lastProcessedSequence = 0;
  }
  push(input) {
    if (input.sequence <= this.lastProcessedSequence) {
      return { ok: false, reason: "stale_input" };
    }
    if (this.inputs.some((existing) => existing.sequence === input.sequence)) {
      return { ok: false, reason: "duplicate_input" };
    }
    this.inputs.push(input);
    this.inputs.sort((a, b) => a.sequence - b.sequence);
    if (this.inputs.length > this.maxSize) {
      this.inputs.splice(0, this.inputs.length - this.maxSize);
    }
    return { ok: true, buffered: this.inputs.length };
  }
  drainForTick(tick) {
    const ready = [];
    const remaining = [];
    for (const input of this.inputs) {
      if (input.tick <= tick) {
        ready.push(input);
        this.lastProcessedSequence = Math.max(this.lastProcessedSequence, input.sequence);
      } else {
        remaining.push(input);
      }
    }
    this.inputs = remaining;
    return ready;
  }
  acknowledge() {
    return this.lastProcessedSequence;
  }
}
