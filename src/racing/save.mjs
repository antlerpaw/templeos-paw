import { checksumOf } from "./rng.mjs";
import { serializeTrackRef, deserializeTrackRef, resetItemBoxes } from "./track.mjs";
import { kartSnapshot, restoreKartSnapshot, createKart } from "./physics.mjs";
import { createRace, updatePositions, buildResults } from "./race.mjs";
import { serializeChampionship, deserializeChampionship } from "./championship.mjs";
import { validateGhost } from "./ghost.mjs";
export const SAVE_VERSION = 1;
function withChecksum(payload) {
  const body = JSON.stringify(payload);
  return { ...payload, checksum: checksumOf(body) };
}
export function verifyChecksum(save) {
  if (!save || typeof save !== "object" || !save.checksum) return false;
  const { checksum, ...rest } = save;
  return checksumOf(JSON.stringify(rest)) === checksum;
}
export function serializeRace(race) {
  const payload = {
    kind: "sata-cloud-race-save",
    version: SAVE_VERSION,
    seed: race.seed,
    rng: race.rng.snapshot(),
    track: serializeTrackRef(race.track),
    laps: race.laps,
    difficulty: race.difficulty,
    itemsEnabled: race.itemsEnabled,
    phase: race.phase,
    countdown: race.countdown,
    time: race.time,
    tick: race.tick,
    playerKartId: race.playerKartId,
    finishOrder: race.finishOrder.slice(),
    karts: race.karts.map(kartSnapshot),
    puddles: race.puddles.map((p) => ({ ...p })),
    projectiles: race.projectiles.map((p) => ({ ...p })),
    itemBoxes: race.track.itemBoxes.map((b) => ({ id: b.id, active: b.active, respawnTimer: b.respawnTimer })),
    stats: { ...race.stats },
    ghost: race.ghostRecorder ? race.ghostRecorder.toGhost() : null,
  };
  return withChecksum(payload);
}
export function validateRaceSave(save) {
  const problems = [];
  if (!save || typeof save !== "object") problems.push("save is not an object");
  else {
    if (save.kind !== "sata-cloud-race-save") problems.push("unknown save kind");
    if (save.version !== SAVE_VERSION) problems.push(`unsupported save version ${save.version}`);
    if (!save.track || !Array.isArray(save.track.controlPoints)) problems.push("missing track");
    if (!Array.isArray(save.karts) || save.karts.length === 0) problems.push("missing karts");
    if (save.checksum && !verifyChecksum(save)) problems.push("checksum mismatch");
  }
  return { ok: problems.length === 0, problems };
}
export function deserializeRace(save) {
  const check = validateRaceSave(save);
  if (!check.ok) throw new TypeError(`invalid race save: ${check.problems.join(", ")}`);
  const track = deserializeTrackRef(save.track);
  resetItemBoxes(track);
  if (Array.isArray(save.itemBoxes)) {
    for (const savedBox of save.itemBoxes) {
      const box = track.itemBoxes.find((b) => b.id === savedBox.id);
      if (box) {
        box.active = savedBox.active;
        box.respawnTimer = savedBox.respawnTimer || 0;
      }
    }
  }
  const racers = save.karts.map((snap) => ({
    id: snap.id, name: snap.name, isAI: snap.isAI,
    personalityId: snap.personalityId, color: snap.color,
    accentColor: snap.accentColor, bodyId: snap.bodyId,
  }));
  const race = createRace({
    track,
    seed: save.seed,
    laps: save.laps,
    difficulty: save.difficulty,
    itemsEnabled: save.itemsEnabled,
    racers,
    skipCountdown: true,
    playerKartId: save.playerKartId,
  });
  race.phase = save.phase === "finished" ? "finished" : "racing";
  race.countdown = save.countdown || 0;
  race.time = save.time || 0;
  race.tick = save.tick || 0;
  race.finishOrder = (save.finishOrder || []).slice();
  race.puddles = (save.puddles || []).map((p) => ({ ...p }));
  race.projectiles = (save.projectiles || []).map((p) => ({ ...p }));
  race.stats = { ...race.stats, ...(save.stats || {}) };
  if (save.rng) race.rng.restore(save.rng);
  for (const snap of save.karts) {
    const kart = race.karts.find((k) => k.id === snap.id);
    if (kart) {
      restoreKartSnapshot(kart, snap);
      kart.lapStartTime = race.time - (snap.currentLapTime || 0);
      const near = track.spline.nearest(kart, -1, 0);
      kart.s = near.s;
      kart.lateral = near.lateral;
      kart.nearestIndex = near.index;
    }
  }
  if (save.ghost && validateGhost(save.ghost).ok && race.ghostRecorder) {
    race.ghostRecorder.frames = save.ghost.frames.map((f) => ({ ...f }));
    race.ghostRecorder.kartId = save.ghost.kartId;
    race.ghostRecorder.trackId = save.ghost.trackId;
  }
  updatePositions(race, true);
  if (race.phase === "finished") race.results = buildResults(race);
  return race;
}
export function serializeSaveBundle(bundle) {
  const payload = {
    kind: "sata-cloud-save-bundle",
    version: SAVE_VERSION,
    savedAtTick: bundle.race ? bundle.race.tick : null,
    race: bundle.race ? serializeRace(bundle.race) : null,
    championship: bundle.championship ? serializeChampionship(bundle.championship) : null,
    ghost: bundle.ghost || null,
    settings: bundle.settings || {},
  };
  return withChecksum(payload);
}
export function deserializeSaveBundle(save) {
  if (!save || save.kind !== "sata-cloud-save-bundle") throw new TypeError("invalid save bundle");
  if (save.checksum && !verifyChecksum(save)) throw new TypeError("save bundle checksum mismatch");
  return {
    race: save.race ? deserializeRace(save.race) : null,
    championship: save.championship ? deserializeChampionship(save.championship) : null,
    ghost: save.ghost || null,
    settings: save.settings || {},
  };
}
export function saveToString(save) {
  return JSON.stringify(save);
}
export function loadFromString(text) {
  if (typeof text !== "string" || text.trim().length === 0) throw new TypeError("empty save string");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new TypeError(`save is not valid JSON: ${err.message}`);
  }
  if (parsed.kind === "sata-cloud-save-bundle") return deserializeSaveBundle(parsed);
  if (parsed.kind === "sata-cloud-race-save") return { race: deserializeRace(parsed), championship: null, ghost: null, settings: {} };
  if (parsed.kind === "sata-cloud-championship") return { race: null, championship: deserializeChampionship(parsed), ghost: null, settings: {} };
  throw new TypeError(`unknown save kind: ${parsed.kind}`);
}
export function createMemorySaveSlot() {
  let stored = null;
  return {
    save(bundle) {
      stored = saveToString(serializeSaveBundle(bundle));
      return stored.length;
    },
    load() {
      if (!stored) return null;
      return loadFromString(stored);
    },
    has() { return stored !== null; },
    clear() { stored = null; },
    raw() { return stored; },
  };
}
export function defaultSettings() {
  return {
    difficulty: "normal",
    laps: 3,
    racerCount: 8,
    itemsEnabled: true,
    particles: true,
    minimap: true,
    cameraZoom: 3.2,
    musicVolume: 0.7,
    sfxVolume: 0.8,
  };
}
export function sanitizeSettings(raw = {}) {
  const defaults = defaultSettings();
  const out = { ...defaults };
  if (["cozy", "normal", "spicy", "dream"].includes(raw.difficulty)) out.difficulty = raw.difficulty;
  if (Number.isFinite(raw.laps)) out.laps = Math.min(9, Math.max(1, Math.round(raw.laps)));
  if (Number.isFinite(raw.racerCount)) out.racerCount = Math.min(12, Math.max(2, Math.round(raw.racerCount)));
  for (const key of ["itemsEnabled", "particles", "minimap"]) {
    if (typeof raw[key] === "boolean") out[key] = raw[key];
  }
  for (const key of ["musicVolume", "sfxVolume"]) {
    if (Number.isFinite(raw[key])) out[key] = Math.min(1, Math.max(0, raw[key]));
  }
  if (Number.isFinite(raw.cameraZoom)) out.cameraZoom = Math.min(5, Math.max(1.8, raw.cameraZoom));
  return out;
}
export { createKart };
