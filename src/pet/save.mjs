import { createPet, verifyHashChain, snapshot } from "./core.mjs";
import { applyAction } from "./sim.mjs";
import { checksumOf, stableStringify } from "./rng.mjs";

export const SAVE_FORMAT = "templeos-paw-pet";
export const SAVE_VERSION = 1;
export function serializePet(state) {
  const payload = JSON.parse(JSON.stringify(state));
  return {
    format: SAVE_FORMAT,
    version: SAVE_VERSION,
    savedAtTick: state.tick,
    day: state.day,
    hash: state.hash,
    checksum: checksumOf(payload),
    payload,
  };
}
export function saveToString(state) {
  return JSON.stringify(serializePet(state));
}
export function validateSave(save) {
  const problems = [];
  if (!save || typeof save !== "object") problems.push("save is not an object");
  else {
    if (save.format !== SAVE_FORMAT) problems.push(`bad format ${save.format}`);
    if (save.version !== SAVE_VERSION) problems.push(`unsupported version ${save.version}`);
    if (!save.payload) problems.push("missing payload");
    else {
      if (checksumOf(save.payload) !== save.checksum) problems.push("checksum mismatch");
      if (save.payload.hash !== save.hash) problems.push("hash mismatch");
      if (!verifyHashChain(save.payload)) problems.push("hash chain broken");
      if (!save.payload.pet) problems.push("missing pet");
      if (!save.payload.pet?.needs) problems.push("missing needs");
    }
  }
  return { ok: problems.length === 0, problems };
}
export function deserializePet(save) {
  const parsed = typeof save === "string" ? JSON.parse(save) : save;
  const validation = validateSave(parsed);
  if (!validation.ok) throw new Error(`invalid save: ${validation.problems.join("; ")}`);
  return JSON.parse(JSON.stringify(parsed.payload));
}
export function loadFromString(text) {
  return deserializePet(text);
}
export function exportReplay(state) {
  return {
    format: "templeos-paw-pet-replay",
    version: SAVE_VERSION,
    seed: state.seed,
    name: initialName(state),
    speciesId: state.pet.speciesId,
    personalityId: state.pet.personalityId,
    actions: state.log.map((entry) => ({ type: entry.type, args: entry.args })),
    finalHash: state.hash,
    finalDay: state.day,
    finalTick: state.tick,
  };
}
function initialName(state) {
  const rename = state.log.find((entry) => entry.type === "rename");
  if (!rename) return state.pet.name;
  return state.pet.name;
}
export function replayActions(replay) {
  const state = createPet({
    seed: replay.seed,
    name: replay.name,
    speciesId: replay.speciesId,
    personalityId: replay.personalityId,
  });
  for (const action of replay.actions) applyAction(state, action);
  return state;
}
export function verifyReplay(replay) {
  const state = replayActions(replay);
  return {
    ok: state.hash === replay.finalHash,
    expectedHash: replay.finalHash,
    actualHash: state.hash,
    day: state.day,
    tick: state.tick,
    snapshot: snapshot(state),
  };
}
export function replayFromState(state) {
  const replay = exportReplay(state);
  return verifyReplay(replay);
}
export function diffStates(a, b) {
  const differences = [];
  const keys = ["day", "tick", "coins", "hash", "weatherId", "minuteOfDay"];
  for (const key of keys) {
    if (a[key] !== b[key]) differences.push({ key, a: a[key], b: b[key] });
  }
  if (stableStringify(a.pet.needs) !== stableStringify(b.pet.needs)) {
    differences.push({ key: "pet.needs", a: a.pet.needs, b: b.pet.needs });
  }
  if (a.pet.level !== b.pet.level) {
    differences.push({ key: "pet.level", a: a.pet.level, b: b.pet.level });
  }
  if (stableStringify(a.inventory) !== stableStringify(b.inventory)) {
    differences.push({ key: "inventory", a: a.inventory, b: b.inventory });
  }
  if (stableStringify(a.stamps) !== stableStringify(b.stamps)) {
    differences.push({ key: "stamps", a: a.stamps, b: b.stamps });
  }
  return differences;
}
