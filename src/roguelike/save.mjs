import { Game } from "./game.mjs";

export const SAVE_VERSION = 1;
export function checksum(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  let second = 0x9e3779b9;
  for (let i = text.length - 1; i >= 0; i--) {
    second ^= text.charCodeAt(i) + i;
    second = Math.imul(second, 0x85ebca6b);
    second ^= second >>> 13;
  }
  const a = (hash >>> 0).toString(16).padStart(8, "0");
  const b = (second >>> 0).toString(16).padStart(8, "0");
  return `${a}${b}`;
}
export function serializeGame(game, options = {}) {
  const payload = game.toJSON();
  const body = JSON.stringify(payload);
  const envelope = {
    format: "templeos-paw-roguelike-save",
    version: SAVE_VERSION,
    savedAt: options.savedAt ?? null,
    checksum: checksum(body),
    payload,
  };
  return JSON.stringify(envelope, null, options.pretty ? 2 : 0);
}
export function parseSave(text) {
  let envelope;
  try {
    envelope = JSON.parse(text);
  } catch (error) {
    return { ok: false, reason: "invalid-json", error: error.message };
  }
  if (!envelope || typeof envelope !== "object") {
    return { ok: false, reason: "invalid-save" };
  }
  if (envelope.format !== "templeos-paw-roguelike-save") {
    if (envelope.version !== undefined && envelope.grid) {
      return { ok: true, payload: envelope, migrated: true, legacy: true };
    }
    return { ok: false, reason: "wrong-format" };
  }
  if (envelope.version > SAVE_VERSION) {
    return { ok: false, reason: "version-too-new", version: envelope.version };
  }
  const body = JSON.stringify(envelope.payload);
  if (envelope.checksum && checksum(body) !== envelope.checksum) {
    return { ok: false, reason: "checksum-mismatch" };
  }
  const migrated = migratePayload(envelope.payload, envelope.version);
  return { ok: true, payload: migrated.payload, migrated: migrated.changed };
}
export function migratePayload(payload, fromVersion = SAVE_VERSION) {
  const copy = JSON.parse(JSON.stringify(payload));
  let changed = false;
  if (fromVersion < 1 || copy.version === undefined) {
    copy.version = 1;
    copy.kills = copy.kills ?? 0;
    copy.goldCollected = copy.goldCollected ?? 0;
    copy.log = copy.log ?? [];
    copy.groundItems = copy.groundItems ?? [];
    changed = true;
  }
  if (!copy.player.equipment) {
    copy.player.equipment = {};
    changed = true;
  }
  if (!copy.player.effects) {
    copy.player.effects = [];
    changed = true;
  }
  if (!copy.player.perks) {
    copy.player.perks = [];
    changed = true;
  }
  for (const actor of copy.actors ?? []) {
    if (!actor.effects) {
      actor.effects = [];
      changed = true;
    }
    if (!actor.equipment) {
      actor.equipment = {};
      changed = true;
    }
  }
  return { payload: copy, changed };
}
export function deserializeGame(text) {
  const parsed = parseSave(text);
  if (!parsed.ok) {
    const error = new Error(`cannot load save: ${parsed.reason}`);
    error.reason = parsed.reason;
    throw error;
  }
  return Game.fromJSON(parsed.payload);
}
export function saveSummary(text) {
  const parsed = parseSave(text);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  const payload = parsed.payload;
  return {
    ok: true,
    version: payload.version,
    seed: payload.seed,
    depth: payload.depth,
    turn: payload.turn,
    playerName: payload.player.name,
    level: payload.player.level,
    hp: payload.player.hp,
    maxHp: payload.player.maxHp,
    kills: payload.kills ?? 0,
    gold: payload.player.gold ?? 0,
    gameOver: payload.gameOver ?? false,
    monsters: (payload.actors ?? []).length,
    bytes: text.length,
  };
}
export function validateSavePayload(payload) {
  const problems = [];
  if (!payload.grid) problems.push("missing grid");
  if (!payload.player) problems.push("missing player");
  if (payload.grid && payload.grid.tiles?.length !== payload.grid.width * payload.grid.height) {
    problems.push("grid tile count mismatch");
  }
  if (payload.player && payload.player.hp > payload.player.maxHp) {
    problems.push("player hp above max");
  }
  if (payload.depth < 1) problems.push("invalid depth");
  if (payload.turn < 0) problems.push("invalid turn");
  const ids = new Set();
  for (const actor of [payload.player, ...(payload.actors ?? [])]) {
    if (!actor) continue;
    if (ids.has(actor.id)) problems.push(`duplicate actor id ${actor.id}`);
    ids.add(actor.id);
    if (payload.grid) {
      if (actor.x < 0 || actor.y < 0 || actor.x >= payload.grid.width || actor.y >= payload.grid.height) {
        problems.push(`actor ${actor.id} out of bounds`);
      }
    }
  }
  return { valid: problems.length === 0, problems };
}
