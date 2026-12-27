import { LAKES } from './catalog.mjs';
import { bestSpot } from './casting.mjs';
import { expectedValueOfCast } from './fish.mjs';
import { fightAdvice } from './fight.mjs';
import { applyAction } from './session.mjs';
import { baitCount, tackleStats, totalBait } from './tackle.mjs';
import { dayPhase } from './environment.mjs';
export function botChooseBait(state) {
  const preference = ['royal-sata', 'afternoon-tea-boilie', 'sata-andagi',
    'glow-pellet', 'honey-dough', 'worm', 'corn', 'crumb'];
  for (const baitId of preference) {
    if (baitCount(state, baitId) > 0) return baitId;
  }
  const any = Object.entries(state.baitInventory).find(([, count]) => count > 0);
  return any?.[0] ?? null;
}
export function botEvaluateLake(state, lake) {
  const savedLocation = state.locationId;
  const savedSpot = state.spotId;
  state.locationId = lake.id;
  state.spotId = lake.spots[0].id;
  const best = bestSpot(state);
  const baitId = botChooseBait(state) ?? state.baitId;
  const ev = best ? expectedValueOfCast(state, {
    baitId, spot: best.spot, depth: best.cast.depth,
  }) : { expectedCoins: 0 };
  state.locationId = savedLocation;
  state.spotId = savedSpot;
  const travelCost = lake.id === savedLocation ? 0 : lake.fee;
  return { lake, spot: best?.spot ?? lake.spots[0],
    expectedCoins: ev.expectedCoins, score: ev.expectedCoins - travelCost / 3 };
}
export function botChooseLake(state) {
  return LAKES.map((lake) => botEvaluateLake(state, lake))
    .sort((a, b) => b.score - a.score)[0];
}
export function botDecide(state) {
  if (state.phase === 'bite') return { type: 'hook', reactionTicks: 0 };
  if (state.phase === 'fight') {
    return { type: 'fight', move: fightAdvice(state.fight, tackleStats(state)) };
  }
  if (state.phase === 'waiting') return { type: 'wait' };
  if (state.bag.length >= state.bagCapacity) return { type: 'sell-all' };
  if (totalBait(state) <= 2) {
    if (state.coins >= 35) return { type: 'buy', kind: 'bait', id: 'sata-andagi', amount: 5 };
    if (state.bag.length) return { type: 'sell-all' };
    if (state.coins >= 10) return { type: 'buy', kind: 'bait', id: 'crumb', amount: 5 };
  }
  const phase = dayPhase(state.minuteOfDay);
  if (phase === 'night' && state.stats.catches > 0 && state.minuteOfDay > 1320) {
    return { type: 'sleep', hours: 7 };
  }
  const baitId = botChooseBait(state);
  if (!baitId) return { type: 'sleep', hours: 4 };
  const choice = botChooseLake(state);
  if (choice && choice.lake.id !== state.locationId && choice.score > 6
    && (state.stats.catches >= 5 || choice.lake.fee <= 10)
    && state.coins >= choice.lake.fee + 20) {
    return { type: 'travel', lakeId: choice.lake.id, spotId: choice.spot.id };
  }
  const best = bestSpot(state);
  if (best && best.spot.id !== state.spotId) {
    return { type: 'spot', spotId: best.spot.id };
  }
  return { type: 'cast', baitId, power: 0.68, timing: 0.72 };
}
export function runBot(state, maxSteps = 400, options = {}) {
  const actions = [];
  const events = [];
  let catchesBefore = state.stats.catches;
  for (let step = 0; step < maxSteps; step++) {
    const action = botDecide(state);
    const result = applyAction(state, action);
    actions.push(action);
    if (result?.event) events.push(result.event);
    if (options.onStep) options.onStep({ step, action, result, state });
    if (options.stopAfterCatches && state.stats.catches - catchesBefore >= options.stopAfterCatches) {
      break;
    }
    if (action.type === 'cast' && !result.ok && result.reason === 'no-bait') break;
  }
  return {
    steps: actions.length,
    actions,
    events,
    catches: state.stats.catches - catchesBefore,
    coins: state.coins,
    bagCount: state.bag.length,
    day: state.day,
    phase: state.phase,
  };
}
export function botReport(state, run) {
  return [
    `bot: ${run.steps} krokow, ${run.catches} ryb, monety ${run.coins}`,
    `dzien ${run.day}, koszyk ${run.bagCount}/${state.bagCapacity}`,
    `gatunki ${Object.keys(state.collection).length}, pieczatki ${Object.keys(state.stamps).length}`,
    `najlepsza rzadkosc ${state.stats.bestRarity}, najdluzsza ${state.stats.bestCm} cm`,
  ].join('\n');
}
