import { checksum, hashHex, stableStringify } from "./rng.mjs";
import { serializeMenu, deserializeMenu } from "./menu.mjs";
import { serializeInventory, deserializeInventory } from "./inventory.mjs";
import { serializeEconomy, deserializeEconomy } from "./economy.mjs";
import { serializeStaff, deserializeStaff } from "./npc.mjs";
import { serializeQuests, deserializeQuests } from "./quests.mjs";
import { createCafeState } from "./simulation.mjs";
export function createReplay(seed = "osaka-cafe") {
  return { seed: String(seed), events: [], head: hashHex(`genesis:${seed}`), createdDay: 1 };
}
export function appendEvent(replay, type, payload = {}, day = 1) {
  const index = replay.events.length;
  const previous = replay.head;
  const body = { index, day, type, payload, previous };
  const hash = hashHex(stableStringify(body));
  const event = { ...body, hash };
  replay.events.push(event);
  replay.head = hash;
  return event;
}
export function verifyReplay(replay) {
  let previous = hashHex(`genesis:${replay.seed}`);
  const errors = [];
  for (let i = 0; i < replay.events.length; i += 1) {
    const event = replay.events[i];
    if (event.index !== i) errors.push(`index ${i}`);
    if (event.previous !== previous) errors.push(`previous ${i}`);
    const expected = hashHex(stableStringify({ index: event.index, day: event.day, type: event.type, payload: event.payload, previous: event.previous }));
    if (expected !== event.hash) errors.push(`hash ${i}`);
    previous = event.hash;
  }
  if (previous !== replay.head) errors.push("head mismatch");
  return { ok: errors.length === 0, errors, events: replay.events.length, head: replay.head };
}
export function replaySummary(replay) {
  const byType = {};
  for (const event of replay.events) byType[event.type] = (byType[event.type] ?? 0) + 1;
  return { seed: replay.seed, events: replay.events.length, head: replay.head, byType };
}
export function forkReplay(replay, atIndex) {
  const fork = createReplay(replay.seed);
  fork.events = JSON.parse(JSON.stringify(replay.events.slice(0, atIndex)));
  fork.head = fork.events.length ? fork.events[fork.events.length - 1].hash : hashHex(`genesis:${replay.seed}`);
  return fork;
}
export function diffReplays(a, b) {
  const max = Math.max(a.events.length, b.events.length);
  let firstDifference = null;
  for (let i = 0; i < max; i += 1) {
    const left = a.events[i];
    const right = b.events[i];
    if (!left || !right || left.hash !== right.hash) {
      firstDifference = i;
      break;
    }
  }
  return {
    same: firstDifference === null && a.head === b.head,
    firstDifference,
    leftEvents: a.events.length,
    rightEvents: b.events.length,
    leftHead: a.head,
    rightHead: b.head,
  };
}
export function recordDayResult(replay, result) {
  return appendEvent(replay, "day", {
    day: result.day,
    served: result.served,
    lost: result.lost,
    profit: result.profit,
    cash: result.cash,
    reputation: result.reputation,
    festival: result.festival,
    weather: result.weather,
  }, result.day);
}
export function recordBotDecision(replay, decision) {
  return appendEvent(replay, "bot", {
    personality: decision.personality,
    issues: decision.issues,
    actions: decision.actions.map((action) => action.type),
  }, decision.day);
}
export function applyReplayEvents(events, handlers) {
  const applied = [];
  for (const event of events) {
    const handler = handlers[event.type];
    if (handler) {
      handler(event.payload, event);
      applied.push(event.index);
    }
  }
  return applied;
}
export function serializeState(state) {
  const data = {
    version: 1,
    name: state.name,
    seed: state.seed,
    day: state.day,
    minute: state.minute,
    level: state.level,
    xp: state.xp,
    rng: state.rng.snapshot(),
    menu: serializeMenu(state.menu),
    inventory: serializeInventory(state.inventory),
    economy: serializeEconomy(state.economy),
    staff: serializeStaff(state.staff),
    quests: serializeQuests(state.quests),
    decorations: [...state.decorations],
    seats: state.seats.map((seat) => ({ ...seat, occupiedBy: null })),
    stampCards: JSON.parse(JSON.stringify(state.stampCards)),
    reviews: state.reviews.slice(-120),
    events: state.events.slice(-120),
    counters: { ...state.counters },
    salesByRecipe: { ...state.salesByRecipe },
    history: state.history.slice(),
  };
  return data;
}
export function saveGame(state, replay = null, session = null) {
  const data = serializeState(state);
  const payload = { data, replay: replay ? JSON.parse(JSON.stringify(replay)) : null };
  if (session) payload.session = session;
  const sum = checksum(payload);
  return { format: "templeos-paw-cafe-save", version: 1, checksum: sum, payload };
}
export function verifySave(save) {
  if (!save || save.format !== "templeos-paw-cafe-save") return { ok: false, reason: "format" };
  const expected = checksum(save.payload);
  if (expected !== save.checksum) return { ok: false, reason: "checksum", expected, actual: save.checksum };
  if (save.payload.replay) {
    const replayCheck = verifyReplay(save.payload.replay);
    if (!replayCheck.ok) return { ok: false, reason: "replay", errors: replayCheck.errors };
  }
  return { ok: true, checksum: save.checksum };
}
export function loadGame(save) {
  const check = verifySave(save);
  if (!check.ok) throw new Error(`invalid save: ${check.reason}`);
  const data = save.payload.data;
  const state = createCafeState({ seed: data.seed, name: data.name, day: data.day, level: data.level, cash: data.economy.cash });
  state.minute = data.minute;
  state.xp = data.xp;
  const { Rng } = state.rng.constructor ? { Rng: state.rng.constructor } : {};
  if (Rng && Rng.restore) state.rng = Rng.restore(data.rng);
  state.menu = deserializeMenu(data.menu);
  state.inventory = deserializeInventory(data.inventory);
  state.economy = deserializeEconomy(data.economy);
  state.staff = deserializeStaff(data.staff);
  state.quests = deserializeQuests(data.quests);
  state.decorations = [...data.decorations];
  state.seats = data.seats.map((seat) => ({ ...seat, occupiedBy: null }));
  state.stampCards = JSON.parse(JSON.stringify(data.stampCards ?? {}));
  state.reviews = data.reviews ?? [];
  state.events = data.events ?? [];
  state.counters = { ...data.counters };
  state.salesByRecipe = { ...data.salesByRecipe };
  state.history = data.history ?? [];
  state.challenge = state.history.at(-1)?.challenge ?? null;
  state.customers = [];
  state.orders = [];
  state.queue = [];
  return { state, replay: save.payload.replay };
}
export function saveToString(state, replay = null, session = null) {
  return JSON.stringify(saveGame(state, replay, session));
}
export function loadFromString(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("invalid save: json");
  }
  return loadGame(parsed);
}
export function stateFingerprint(state) {
  const data = serializeState(state);
  delete data.reviews;
  delete data.events;
  return checksum(data);
}
export function compareStates(a, b) {
  const left = stateFingerprint(a);
  const right = stateFingerprint(b);
  return {
    same: left === right,
    left,
    right,
    dayDelta: b.day - a.day,
    cashDelta: Math.round((b.economy.cash - a.economy.cash) * 100) / 100,
    servedDelta: b.counters.served - a.counters.served,
  };
}
export function snapshotChain(states) {
  const replay = createReplay(states[0]?.seed ?? "cafe");
  for (const state of states) {
    appendEvent(replay, "snapshot", { day: state.day, fingerprint: stateFingerprint(state), cash: state.economy.cash }, state.day);
  }
  return replay;
}
export function tamperDetectionDemo(save) {
  const copy = JSON.parse(JSON.stringify(save));
  copy.payload.data.economy.cash += 9999;
  return verifySave(copy);
}
export function exportReplay(replay) {
  const text = JSON.stringify(replay);
  return { text, checksum: checksum(replay), events: replay.events.length };
}
export function importReplay(text) {
  const replay = JSON.parse(text);
  const check = verifyReplay(replay);
  if (!check.ok) throw new Error(`invalid replay: ${check.errors.join(",")}`);
  return replay;
}
