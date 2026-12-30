import { applyAction, createGame, gameSummary, score } from './engine.mjs';
import { checksum, deepClone, requireCondition, stableStringify } from './util.mjs';

export const SAVE_VERSION = 1;
export const SAVE_MAGIC = 'SATA-ANDAGI-CLOUD-KITCHEN';

export function stateChecksum(state) {
  const { actions, log, ledger, ...core } = state;
  return checksum(core);
}

export function serializeGame(state, options = {}) {
  const payload = {
    magic: SAVE_MAGIC,
    version: SAVE_VERSION,
    savedAtTick: state.tick,
    savedDay: state.day,
    state: deepClone(state),
  };
  if (!options.includeActions) payload.state.actions = [];
  payload.checksum = checksum(payload.state);
  payload.summary = gameSummary(state);
  payload.score = score(state);
  return JSON.stringify(payload);
}

export function deserializeGame(text) {
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error('save is not valid JSON');
  }
  requireCondition(payload && typeof payload === 'object', 'bad_save', 'nieprawidłowy zapis');
  requireCondition(payload.magic === SAVE_MAGIC, 'bad_save', 'to nie jest zapis kuchni chmurkowej');
  requireCondition(payload.version === SAVE_VERSION, 'bad_save_version', `nieobsługiwana wersja zapisu: ${payload.version}`);
  const actual = checksum(payload.state);
  requireCondition(actual === payload.checksum, 'checksum_mismatch', 'checksuma zapisu się nie zgadza, chmurka jest smutna');
  validateStateShape(payload.state);
  return payload.state;
}

export function validateStateShape(state) {
  const template = createGame(42);
  function check(value, expected, path) {
    requireCondition(value !== null && value !== undefined, 'bad_state', `brakuje pola stanu: ${path}`);
    if (Array.isArray(expected)) {
      requireCondition(Array.isArray(value), 'bad_state', `nieprawidłowa tablica: ${path}`);
    } else if (typeof expected === 'object') {
      requireCondition(typeof value === 'object' && !Array.isArray(value), 'bad_state', `nieprawidłowy obiekt: ${path}`);
      const expectedValues = Object.values(expected);
      if (expectedValues.length && expectedValues.every((v) => typeof v === 'number')) {
        // Numeric maps (inventory, market multipliers): keys come and go
        // during play — an ingredient used up is deleted from inventory,
        // so requiring every template key would reject our own saves.
        for (const [key, entry] of Object.entries(value)) {
          requireCondition(typeof entry === 'number' && Number.isFinite(entry), 'bad_state', `nieprawidłowa liczba: ${path}.${key}`);
        }
        return;
      }
      for (const key of Object.keys(expected)) check(value[key], expected[key], `${path}.${key}`);
    } else {
      requireCondition(typeof value === typeof expected && (typeof value !== 'number' || Number.isFinite(value)), 'bad_state', `nieprawidłowe pole: ${path}`);
    }
  }
  // Festival is optional; all other initial fields must retain their expected shape.
  for (const [key, expected] of Object.entries(template)) {
    if (key !== 'festival') check(state?.[key], expected, key);
  }
  for (const station of state.stations) check(station, template.stations[0], 'stations');
  for (const key of ['cooking', 'dishes', 'customers', 'batches', 'ledger', 'log', 'actions']) {
    for (const item of state[key]) {
      requireCondition(item && typeof item === 'object' && !Array.isArray(item), 'bad_state', `nieprawidłowy wpis: ${key}`);
    }
  }
  requireCondition(state.day >= 1 && state.level >= 1 && state.tick >= 0 && state.tickInDay >= 0 && state.tickInDay < 600, 'bad_state', 'nieprawidłowy czas lub poziom');
  return true;
}

export function encodeSaveBase64(state) {
  return Buffer.from(serializeGame(state, { includeActions: true }), 'utf8').toString('base64');
}

export function decodeSaveBase64(encoded) {
  const text = Buffer.from(encoded, 'base64').toString('utf8');
  return deserializeGame(text);
}

export function recordReplay(state) {
  return {
    magic: SAVE_MAGIC,
    kind: 'replay',
    version: SAVE_VERSION,
    seed: state.seed,
    actions: deepClone(state.actions),
    finalTick: state.tick,
    finalChecksum: stateChecksum(state),
    summary: gameSummary(state),
    score: score(state),
  };
}

export function serializeReplay(state) {
  const replay = recordReplay(state);
  replay.checksum = checksum({ seed: replay.seed, actions: replay.actions });
  return JSON.stringify(replay);
}

export function parseReplay(text) {
  const replay = JSON.parse(text);
  requireCondition(replay.magic === SAVE_MAGIC && replay.kind === 'replay', 'bad_replay', 'to nie jest replay kuchni');
  const actual = checksum({ seed: replay.seed, actions: replay.actions });
  if (replay.checksum) {
    requireCondition(actual === replay.checksum, 'checksum_mismatch', 'checksuma replaya się nie zgadza');
  }
  return replay;
}

export function replayGame(replayOrText, options = {}) {
  const replay = typeof replayOrText === 'string' ? parseReplay(replayOrText) : replayOrText;
  const state = createGame(replay.seed, options);
  const errors = [];
  for (const action of replay.actions) {
    const { tick, ...rest } = action;
    try {
      applyAction(state, rest);
    } catch (error) {
      errors.push({ tick, action: rest, error: error.message });
      if (!options.tolerateErrors) throw error;
    }
  }
  const finalChecksum = stateChecksum(state);
  return {
    state,
    errors,
    finalChecksum,
    matches: replay.finalChecksum ? finalChecksum === replay.finalChecksum : null,
    summary: gameSummary(state),
    score: score(state),
  };
}

export function verifyReplay(text) {
  const replay = parseReplay(text);
  const result = replayGame(replay, { tolerateErrors: true });
  return {
    ok: result.matches === true && result.errors.length === 0,
    matches: result.matches,
    errors: result.errors,
    expectedChecksum: replay.finalChecksum,
    actualChecksum: result.finalChecksum,
    summary: result.summary,
  };
}

export function diffStates(a, b) {
  const diffs = [];
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (key === 'actions' || key === 'log') continue;
    if (stableStringify(a[key]) !== stableStringify(b[key])) {
      diffs.push({ key, before: a[key], after: b[key] });
    }
  }
  return diffs;
}

export function compressActions(actions) {
  const compressed = [];
  for (const action of actions) {
    const last = compressed[compressed.length - 1];
    if (action.type === 'tick' && last && last.type === 'tick') {
      last.dt = (last.dt ?? 1) + (action.dt ?? 1);
    } else {
      compressed.push({ ...action });
    }
  }
  return compressed;
}

export function actionHistogram(actions) {
  const counts = {};
  for (const action of actions) counts[action.type] = (counts[action.type] ?? 0) + 1;
  return counts;
}
