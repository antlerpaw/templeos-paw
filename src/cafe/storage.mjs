import { loadCafe, saveToString } from "./index.mjs";

const MANUAL = "templeos-paw-cafe-save";
const AUTO = "templeos-paw-cafe-autosave";

export function saveCafeToStorage(storage, cafe, session, manual = false) {
  storage.setItem(manual ? MANUAL : AUTO, saveToString(cafe.state, cafe.replay, session));
}

export function loadCafeFromStorage(storage, manual = false) {
  // Keep the player's manual checkpoint independent of automatic saves.
  const text = manual ? storage.getItem(MANUAL) : storage.getItem(AUTO) ?? storage.getItem(MANUAL);
  if (!text) return null;
  const save = JSON.parse(text);
  const cafe = loadCafe(save);
  return { cafe, session: save.payload.session ?? {} };
}
