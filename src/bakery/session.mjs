// Keep the original slot readable as a manual checkpoint, including pre-UI saves.
import { Bakery } from "./engine.mjs";
import { RECIPES } from "./catalog.mjs";

const MANUAL = "templeos-bakery-save";
const AUTO = "templeos-bakery-autosave";

export function saveSession(storage, { bakery, ui }, manual = false) {
  const raw = JSON.stringify({ bakery: bakery.serialize(), ui });
  storage.setItem(manual ? MANUAL : AUTO, raw);
}

export function loadSession(storage, manual = false) {
  const raw = storage.getItem(manual ? MANUAL : AUTO) ?? storage.getItem(manual ? AUTO : MANUAL);
  if (raw === null) return null;
  const parsed = JSON.parse(raw);
  const bakery = Bakery.deserialize(parsed?.bakery ?? parsed);
  const ui = parsed?.ui ?? {};
  const recipe = RECIPES.find((r) => r.id === ui.selected && r.level <= bakery.state.level) ?? RECIPES[0];
  return {
    bakery,
    ui: {
      selected: recipe.id,
      playing: typeof ui.playing === "boolean" ? ui.playing : true,
      speed: ui.speed === 4 ? 4 : 1,
      qty: [1, 3, 5, 8].includes(ui.qty) ? ui.qty : 3,
      temp: Number.isInteger(ui.temp) && ui.temp >= 110 && ui.temp <= 240 ? ui.temp : recipe.temp,
    },
  };
}
