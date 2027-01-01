import { hashHex } from "./rng.mjs";
import { canonical } from "./replay.mjs";
import { deepClone } from "./util.mjs";
export const SAVE_VERSION = 2;
export function checksumOf(data) {
  return hashHex(canonical(data));
}
export function wrapSave(state, meta = {}) {
  const payload = {
    version: SAVE_VERSION,
    savedAtMinute: meta.savedAtMinute ?? state.minute ?? 0,
    label: meta.label ?? "mofumofu save",
    state: deepClone(state),
  };
  payload.checksum = checksumOf({ version: payload.version, state: payload.state });
  return payload;
}
export function verifySave(save) {
  if (!save || typeof save !== "object" || Array.isArray(save)) {
    return { ok: false, reason: "not an object" };
  }
  if (!Number.isInteger(save.version) || save.version < 1) {
    return { ok: false, reason: "invalid version" };
  }
  if (save.version > SAVE_VERSION) {
    return { ok: false, reason: `save version ${save.version} is newer than supported ${SAVE_VERSION}` };
  }
  if (!save.state) {
    return { ok: false, reason: "missing state" };
  }
  if (save.version >= SAVE_VERSION && (!Number.isFinite(save.savedAtMinute) || save.savedAtMinute < 0)) {
    return { ok: false, reason: "invalid savedAtMinute" };
  }
  if (save.version >= SAVE_VERSION && typeof save.label !== "string") {
    return { ok: false, reason: "invalid label" };
  }
  if (!save.checksum) {
    return { ok: false, reason: "missing checksum" };
  }
  let expected;
  try {
    expected = checksumOf({ version: save.version, state: save.state });
  } catch {
    return { ok: false, reason: "state is not serializable" };
  }
  if (expected !== save.checksum) {
    return { ok: false, reason: "checksum mismatch" };
  }
  return { ok: true, version: save.version };
}
export function migrateSave(save) {
  const migrated = deepClone(save);
  if (migrated.version === 1) {
    migrated.state.day = migrated.state.day ?? 1;
    migrated.state.decorations = migrated.state.decorations ?? { items: [], counter: 0 };
    migrated.state.quests = migrated.state.quests ?? { quests: [], counter: 0, completedCount: 0, failedCount: 0 };
    migrated.version = 2;
    migrated.savedAtMinute ??= migrated.state.minute ?? 0;
    migrated.label ??= "mofumofu save";
    migrated.checksum = checksumOf({ version: migrated.version, state: migrated.state });
    migrated.migratedFrom = 1;
  }
  return migrated;
}
export function unwrapSave(save) {
  const check = verifySave(save);
  if (!check.ok && save?.version !== 1) {
    throw new Error(`invalid save: ${check.reason}`);
  }
  const migrated = migrateSave(save);
  const recheck = verifySave(migrated);
  if (!recheck.ok) {
    throw new Error(`invalid save after migration: ${recheck.reason}`);
  }
  return deepClone(migrated.state);
}
export function encodeSave(save) {
  return JSON.stringify(save);
}
export function decodeSave(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("save is not valid JSON");
  }
  return parsed;
}
export class SaveSlots {
  constructor(capacity = 5) {
    this.capacity = capacity;
    this.slots = new Map();
  }
  put(slotId, save) {
    const check = verifySave(save);
    if (!check.ok) {
      throw new Error(`refusing to store invalid save: ${check.reason}`);
    }
    if (!this.slots.has(slotId) && this.slots.size >= this.capacity) {
      throw new Error("save slots full");
    }
    this.slots.set(slotId, deepClone(save));
    return slotId;
  }
  get(slotId) {
    const save = this.slots.get(slotId);
    if (!save) {
      throw new Error(`no save in slot ${slotId}`);
    }
    return deepClone(save);
  }
  list() {
    return [...this.slots.entries()].map(([slotId, save]) => ({
      slotId,
      label: save.label,
      savedAtMinute: save.savedAtMinute,
      version: save.version,
      checksumPrefix: save.checksum.slice(0, 8),
    }));
  }
  remove(slotId) {
    return this.slots.delete(slotId);
  }
  autosaveDue(minute, lastAutosaveMinute, interval = 240) {
    return minute - lastAutosaveMinute >= interval;
  }
}
export function validateStateShape(state) {
  const problems = [];
  if (!state || typeof state !== "object" || Array.isArray(state)) return ["state is not an object"];
  const required = ["minute", "day", "network", "trains", "economy"];
  for (const key of required) {
    if (!(key in (state || {}))) {
      problems.push(`missing ${key}`);
    }
  }
  if (state && !Number.isFinite(state.minute)) {
    problems.push("minute is not finite");
  }
  if (state && (!Number.isInteger(state.day) || state.day < 1)) {
    problems.push("day is not a positive integer");
  }
  if (state && (!state.network || typeof state.network !== "object" || Array.isArray(state.network))) {
    problems.push("network is not an object");
  }
  if (state && !Array.isArray(state.trains)) {
    problems.push("trains is not an array");
  }
  if (state && (!state.economy || typeof state.economy !== "object" || Array.isArray(state.economy))) {
    problems.push("economy is not an object");
  }
  return problems;
}
