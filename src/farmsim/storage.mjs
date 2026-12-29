import { Farm } from "./farm.mjs";

// Keep the original manual slot as a checkpoint while the player continues.
const MANUAL = "templeos-farm-save";
const AUTO = "templeos-farm-autosave";

export function saveFarm(storage, farm, manual = false) {
  const raw = farm.save();
  if (manual) storage.setItem(MANUAL, raw);
  storage.setItem(AUTO, raw);
}

export function loadFarm(storage, manual = false) {
  const raw = (manual ? null : storage.getItem(AUTO)) ?? storage.getItem(MANUAL);
  if (raw === null) return null;
  const farm = Farm.load(raw);
  if (farm.tiles?.length !== farm.width * farm.height || !farm.weatherDef || !farm.seasonDef) {
    throw new Error("niepełny zapis farmy");
  }
  return farm;
}
