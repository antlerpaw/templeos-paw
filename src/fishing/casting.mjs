import { LAKES_BY_ID, WEATHER_BY_ID } from './catalog.mjs';
import { biteMultiplier } from './environment.mjs';
import { expectedValueOfCast } from './fish.mjs';
import { tackleStats } from './tackle.mjs';
import { clamp, roundTo } from './rng.mjs';
export function timingQuality(timing) {
  const t = clamp(timing, 0, 1);
  const distance = Math.abs(t - 0.72);
  if (distance <= 0.035) return { grade: 'perfect', quality: 1, label: 'idealny jak chmura' };
  if (distance <= 0.09) return { grade: 'great', quality: 0.88, label: 'bardzo dobry' };
  if (distance <= 0.18) return { grade: 'good', quality: 0.7, label: 'dobry' };
  if (distance <= 0.3) return { grade: 'ok', quality: 0.48, label: 'jakos poszło' };
  return { grade: 'poor', quality: 0.25, label: 'plusk! ryby sie obudziły' };
}
export function powerQuality(power, target = 0.65) {
  const distance = Math.abs(clamp(power, 0, 1) - target);
  return clamp(1 - distance * 1.7, 0.1, 1);
}
export function currentSpot(state) {
  const lake = LAKES_BY_ID.get(state.locationId);
  if (!lake) return null;
  return lake.spots.find((spot) => spot.id === state.spotId) ?? lake.spots[0];
}
export function evaluateCast(state, input = {}) {
  const lake = LAKES_BY_ID.get(state.locationId);
  const spot = input.spot
    ?? lake.spots.find((s) => s.id === (input.spotId ?? state.spotId))
    ?? lake.spots[0];
  const stats = tackleStats(state);
  const weather = WEATHER_BY_ID.get(state.weather.id);
  const timing = timingQuality(input.timing ?? 0.72);
  const power = clamp(input.power ?? 0.65, 0, 1);
  const windPenalty = state.weather.id === 'windy' ? state.weather.intensity * 0.18
    : state.weather.id === 'storm' ? 0.3 : 0;
  const range = stats.castRange * power * (weather?.castMul ?? 1)
    * (0.55 + timing.quality * 0.55);
  const distance = roundTo(clamp(range, 1.5, stats.castRange), 2);
  const depth = roundTo(clamp(spot.depth * (0.45 + power * 0.85)
    * (0.7 + timing.quality * 0.45), 0.15, lake.depthMax), 2);
  const splash = roundTo(clamp((1 - timing.quality) * 0.7 + power * 0.25
    + windPenalty, 0, 1), 3);
  const accuracy = roundTo(clamp(timing.quality * 0.65
    + powerQuality(power) * 0.35 - windPenalty, 0.05, 1), 3);
  const quality = roundTo(clamp(accuracy * (1 - splash * 0.35)
    * (0.85 + stats.sensitivity / 60), 0.05, 1), 3);
  return {
    spot, spotId: spot.id, timing: input.timing ?? 0.72, power,
    timingGrade: timing.grade, timingLabel: timing.label,
    distance, depth, splash, accuracy, quality,
    perfect: timing.grade === 'perfect' && accuracy > 0.9,
  };
}
export function biteWaitTicks(state, cast, rng) {
  const stats = tackleStats(state);
  const base = 14;
  const attract = stats.attract;
  const env = biteMultiplier(state);
  const spotBonus = cast.spot?.bonus ?? 1;
  const expected = base / Math.max(0.15, env * attract * spotBonus
    * (0.55 + cast.quality * 0.7) * (1 - cast.splash * 0.45));
  const jitter = rng.range(0.55, 1.7);
  return clamp(Math.round(expected * jitter), 2, 70);
}
export function nibbleSchedule(waitTicks, rng) {
  const nibbles = [];
  let at = rng.int(2, 5);
  while (at < waitTicks - 1) {
    nibbles.push({ at, strength: roundTo(rng.range(0.15, 0.75), 2) });
    at += rng.int(2, 7);
  }
  return nibbles;
}
export function hookWindowTicks(state, fish) {
  const stats = tackleStats(state);
  const base = 3 + Math.floor(stats.sensitivity / 3);
  const rarityPenalty = fish ? Math.max(0, fish.rarity - 2) : 0;
  return clamp(base - rarityPenalty, 2, 7);
}
export function hookQuality(reactionTicks, windowTicks) {
  if (reactionTicks < 0) return { grade: 'early', quality: 0.18, label: 'za wcześnie!' };
  if (reactionTicks > windowTicks) return { grade: 'late', quality: 0.1, label: 'ryba już odpłynęła' };
  const ratio = reactionTicks / Math.max(1, windowTicks);
  if (ratio <= 0.34) return { grade: 'perfect', quality: 1, label: 'haczyk jak pieczątka!' };
  if (ratio <= 0.67) return { grade: 'good', quality: 0.78, label: 'dobrze zaciête' };
  return { grade: 'weak', quality: 0.52, label: 'ledwo trzyma' };
}
export function spotAdvice(state) {
  const lake = LAKES_BY_ID.get(state.locationId);
  return lake.spots.map((spot) => {
    const cast = evaluateCast(state, { spot, power: 0.65, timing: 0.72 });
    const ev = expectedValueOfCast(state, {
      baitId: state.baitId, spot, depth: cast.depth,
    });
    return { spot, cast, ...ev };
  }).sort((a, b) => b.expectedCoins - a.expectedCoins);
}
export function bestSpot(state) {
  return spotAdvice(state)[0] ?? null;
}
export function castAnimationFrames(cast, frames = 8) {
  const out = [];
  for (let i = 0; i < frames; i++) {
    const t = frames === 1 ? 1 : i / (frames - 1);
    const x = t * cast.distance;
    const y = Math.sin(t * Math.PI) * (2 + cast.power * 4);
    out.push({ t: roundTo(t, 3), x: roundTo(x, 2), y: roundTo(y, 2),
      splash: t === 1 ? cast.splash : 0 });
  }
  return out;
}
export function describeCast(cast) {
  return `rzut: ${cast.timingLabel}, ${cast.distance} m, głębokość ${cast.depth} m, `
    + `plusk ${Math.round(cast.splash * 100)}%, jakość ${Math.round(cast.quality * 100)}%`;
}
