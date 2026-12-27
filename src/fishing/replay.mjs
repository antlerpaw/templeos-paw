import { GAME_VERSION, applyAction, createGame } from './session.mjs';
import { checksum, stableStringify } from './rng.mjs';
export function stateChecksum(state) {
  const { log, ...rest } = state;
  return checksum(stableStringify(rest));
}
export function cloneState(state) {
  return JSON.parse(JSON.stringify(state));
}
export function recordSession(options, actions) {
  const state = createGame(options);
  const frames = [];
  for (const action of actions) {
    const result = applyAction(state, action);
    frames.push({
      action: JSON.parse(JSON.stringify(action)),
      ok: result?.ok ?? true,
      event: result?.event ?? null,
      checksum: stateChecksum(state),
      tick: state.tick,
    });
  }
  return {
    version: GAME_VERSION,
    options: { seed: options.seed ?? 'osaka-cloud-pond',
      playerName: options.playerName ?? 'Osaka',
      day: options.day ?? 1, minuteOfDay: options.minuteOfDay ?? 540,
      locationId: options.locationId ?? 'cloud-pond',
      coins: options.coins ?? 80, bagCapacity: options.bagCapacity ?? 12 },
    frames,
    finalChecksum: stateChecksum(state),
    summary: { catches: state.stats.catches, coins: state.coins, day: state.day },
  };
}
export function replaySession(recording) {
  const state = createGame(recording.options);
  const mismatches = [];
  recording.frames.forEach((frame, index) => {
    const result = applyAction(state, frame.action);
    const actual = stateChecksum(state);
    if (actual !== frame.checksum) {
      mismatches.push({ index, action: frame.action, expected: frame.checksum, actual,
        event: result?.event ?? null });
    }
  });
  return {
    ok: mismatches.length === 0 && stateChecksum(state) === recording.finalChecksum,
    mismatches,
    state,
    finalChecksum: stateChecksum(state),
  };
}
export function serializeGame(state) {
  const payload = cloneState(state);
  return JSON.stringify({
    format: 'templeos-paw-fishing-save',
    version: GAME_VERSION,
    checksum: stateChecksum(payload),
    state: payload,
  });
}
export function deserializeGame(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('save is not valid JSON');
  }
  if (parsed.format !== 'templeos-paw-fishing-save') throw new Error('unknown save format');
  if (parsed.version !== GAME_VERSION) throw new Error(`unsupported save version ${parsed.version}`);
  const state = parsed.state;
  validateStateShape(state);
  if (stateChecksum(state) !== parsed.checksum) throw new Error('save checksum mismatch');
  return state;
}
export function validateStateShape(state) {
  const required = ['version', 'seed', 'rngState', 'tick', 'day', 'minuteOfDay',
    'weather', 'locationId', 'coins', 'baitInventory', 'bag', 'collection',
    'stamps', 'quests', 'stats', 'phase'];
  for (const key of required) {
    if (!(key in state)) throw new Error(`save missing ${key}`);
  }
  if (!Array.isArray(state.bag)) throw new Error('save bag must be array');
  if (typeof state.coins !== 'number') throw new Error('save coins must be number');
  if (!['idle', 'waiting', 'bite', 'fight'].includes(state.phase)) {
    throw new Error(`save phase invalid: ${state.phase}`);
  }
  return true;
}
export function saveToObject(state) {
  return JSON.parse(serializeGame(state));
}
export function loadFromObject(object) {
  return deserializeGame(JSON.stringify(object));
}
export function diffStates(a, b) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const diffs = [];
  for (const key of keys) {
    if (stableStringify(a[key]) !== stableStringify(b[key])) diffs.push(key);
  }
  return diffs;
}
