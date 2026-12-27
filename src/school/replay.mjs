import { hashHex, stableStringify, deepClone } from "./rng.mjs";
export const SAVE_VERSION = 1;
export function createReplay(seed = 1) {
  return { seed, events: [], head: genesisHash(seed) };
}
export function genesisHash(seed) {
  return hashHex("cloudbell-genesis:" + seed, 24);
}
export function appendEvent(replay, type, payload = {}, day = 0) {
  const prev = replay.head;
  const index = replay.events.length;
  const body = { index, type, payload: deepClone(payload), day, prev };
  const hash = hashHex(stableStringify(body), 24);
  const event = { ...body, hash };
  replay.events.push(event);
  replay.head = hash;
  return event;
}
export function verifyReplay(replay) {
  let prev = genesisHash(replay.seed);
  for (let i = 0; i < replay.events.length; i++) {
    const e = replay.events[i];
    if (e.index !== i) return { ok: false, at: i, reason: "index mismatch" };
    if (e.prev !== prev) return { ok: false, at: i, reason: "prev hash mismatch" };
    const { hash, ...body } = e;
    const expected = hashHex(stableStringify(body), 24);
    if (expected !== hash) return { ok: false, at: i, reason: "hash mismatch" };
    prev = hash;
  }
  if (replay.head !== prev) return { ok: false, at: replay.events.length, reason: "head mismatch" };
  return { ok: true, events: replay.events.length, head: replay.head };
}
export function replaySummary(replay) {
  const byType = {};
  for (const e of replay.events) byType[e.type] = (byType[e.type] ?? 0) + 1;
  return { seed: replay.seed, events: replay.events.length, head: replay.head, byType, verified: verifyReplay(replay).ok };
}
export function eventsOfType(replay, type) {
  return replay.events.filter((e) => e.type === type);
}
export function replayToActions(replay) {
  return replay.events.filter((e) => e.type === "action").map((e) => ({ day: e.day, ...e.payload }));
}
export function checksumOf(state) {
  return hashHex(stableStringify(state), 32);
}
export function serializeSave(state, replay = null) {
  const payload = { version: SAVE_VERSION, savedAtDay: state.day ?? 0, state: deepClone(state), replay: replay ? deepClone(replay) : null };
  const checksum = checksumOf(payload);
  return JSON.stringify({ ...payload, checksum });
}
export function parseSave(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, reason: "invalid json" };
  }
  if (data.version !== SAVE_VERSION) return { ok: false, reason: "unsupported save version " + data.version };
  const { checksum, ...payload } = data;
  const expected = checksumOf(payload);
  if (expected !== checksum) return { ok: false, reason: "checksum mismatch", expected, got: checksum };
  if (data.replay) {
    const v = verifyReplay(data.replay);
    if (!v.ok) return { ok: false, reason: "replay invalid: " + v.reason, at: v.at };
  }
  return { ok: true, state: data.state, replay: data.replay, savedAtDay: data.savedAtDay };
}
export function saveFingerprint(state) {
  return hashHex("fingerprint:" + stableStringify({ day: state.day, coins: state.wallet?.coins, mastery: state.mastery }), 16);
}
export function diffStates(a, b, path = "") {
  const diffs = [];
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  for (const k of keys) {
    const p = path ? path + "." + k : k;
    const va = a?.[k];
    const vb = b?.[k];
    if (va && vb && typeof va === "object" && typeof vb === "object" && !Array.isArray(va)) {
      diffs.push(...diffStates(va, vb, p));
    } else if (stableStringify(va) !== stableStringify(vb)) {
      diffs.push({ path: p, from: va, to: vb });
    }
    if (diffs.length > 200) break;
  }
  return diffs;
}
export function compactReplay(replay, keepLast = 100) {
  if (replay.events.length <= keepLast) return deepClone(replay);
  const dropped = replay.events.length - keepLast;
  const anchor = replay.events[dropped - 1];
  const events = replay.events.slice(dropped).map((e, i) => ({ ...deepClone(e), index: i }));
  return { seed: replay.seed, events, head: replay.head, compactedFrom: dropped, anchorHash: anchor.hash, note: "chain verification needs full replay; compacted copy is for display" };
}
