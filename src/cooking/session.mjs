import { applyAction, createGame } from './engine.mjs';
import { deserializeGame, serializeGame } from './replay.mjs';

export const SAVE_KEY = 'templeos-paw-cooking-save';

export function saveSession(storage, state) {
  storage.setItem(SAVE_KEY, serializeGame(state));
}

export function loadSession(storage) {
  try {
    const text = storage.getItem(SAVE_KEY);
    return { state: text ? deserializeGame(text) : createGame(42), corrupt: false, loaded: !!text };
  } catch {
    try { storage.removeItem(SAVE_KEY); } catch { /* storage may be unavailable */ }
    return { state: createGame(42), corrupt: true, loaded: false };
  }
}

export function sessionAction(state, paused, action) {
  if (paused) return null;
  return applyAction(state, action);
}
