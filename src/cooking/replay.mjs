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
  requireCondition(payload.magic === SAVE_MAGIC, 'bad_save', 'to nie jest zapis kuchni chmurkowej');
  requireCondition(payload.version === SAVE_VERSION, 'bad_save_version', `nieobsługiwana wersja zapisu: ${payload.version}`);
  const actual = checksum(payload.state);
  requireCondition(actual === payload.checksum, 'checksum_mismatch', 'checksuma zapisu się nie zgadza, chmurka jest smutna');
  validateStateShape(payload.state);
  return payload.state;
}

export function validateStateShape(state) {
  const required = ['seed', 'tick', 'day', 'coins', 'level', 'inventory', 'stations', 'cooking', 'dishes', 'customers', 'stats', 'stamps'];
  for (const key of required) {
    requireCondition(key in state, 'bad_state', `brakuje pola stanu: ${key}`);
  }
  requireCondition(Array.isArray(state.stations), 'bad_state', 'stations musi być tablicą');
  requireCondition(Array.isArray(state.customers), 'bad_state', 'customers musi być tablicą');
  requireCondition(typeof state.coins === 'number', 'bad_state', 'coins musi być liczbą');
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
