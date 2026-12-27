import { LAKES_BY_ID, seasonOfDay } from './catalog.mjs';
import { advanceWeather, dayPhase, describeEnvironment, rollWeather } from './environment.mjs';
import { biteWaitTicks, currentSpot, evaluateCast, hookQuality, hookWindowTicks,
  nibbleSchedule } from './casting.mjs';
import { freshnessDecay, generateFish } from './fish.mjs';
import { startFight, stepFight, fightScore } from './fight.mjs';
import { baitCount, consumeBait, equipBait, equipLine, equipRod, syncRodWear,
  repairRod, tackleStats, wearRod } from './tackle.mjs';
import { buyItem, sellAll, sellFish } from './economy.mjs';
import { checkStamps, recordCatch } from './collection.mjs';
import { acceptQuest, claimReadyQuests, noteQuestEvent } from './quests.mjs';
import { acceptTrade, giftFishToNpc, talkToNpc } from './npc.mjs';
import { Rng, clamp, roundTo } from './rng.mjs';
import { depleteOnCatch, initEcology, migrationEvent, recoverEcology, releaseFish as ecologyRelease, stockLake } from './ecology.mjs';
export const GAME_VERSION = 1;
export function createGame(options = {}) {
  const seed = options.seed ?? 'osaka-cloud-pond';
  const rng = new Rng(seed);
  const state = {
    version: GAME_VERSION,
    seed: String(seed),
    rngState: rng.state,
    rngCalls: 0,
    tick: 0,
    day: options.day ?? 1,
    minuteOfDay: options.minuteOfDay ?? 9 * 60,
    weather: { id: 'cloudy', intensity: 0.5, ticksLeft: 30 },
    locationId: options.locationId ?? 'cloud-pond',
    spotId: options.spotId ?? null,
    playerName: options.playerName ?? 'Osaka',
    coins: options.coins ?? 80,
    baitId: 'sata-andagi',
    baitInventory: { 'sata-andagi': 6, crumb: 10, worm: 4, corn: 4 },
    baitWear: {},
    rodId: 'twig',
    lineId: 'thread',
    ownedRods: ['twig'],
    ownedLines: ['thread'],
    rodWear: 0,
    rodWearById: { twig: 0 },
    bag: [],
    bagCapacity: options.bagCapacity ?? 12,
    collection: {},
    stamps: {},
    quests: {},
    npcFriendship: {},
    lastTalkDay: {},
    visitedLakes: {},
    ecology: initEcology(),
    catchHistory: [],
    tournaments: [],
    phase: 'idle',
    cast: null,
    pendingFish: null,
    fight: null,
    waitTicks: 0,
    biteAtTick: null,
    biteWindow: 0,
    nibbles: [],
    fishSerial: 0,
    log: [],
    stats: {
      casts: 0, perfectCasts: 0, bites: 0, hooks: 0, catches: 0,
      escapes: 0, snaps: 0, totalKg: 0, bestRarity: 0, bestCm: 0,
      earned: 0, spent: 0, sold: 0, sataCatches: 0, nightCatches: 0,
      questRewards: 0, fightScore: 0, travels: 0, sleeps: 0,
    },
  };
  const lake = LAKES_BY_ID.get(state.locationId) ?? LAKES_BY_ID.get('cloud-pond');
  state.locationId = lake.id;
  state.spotId = state.spotId ?? lake.spots[0].id;
  state.visitedLakes[lake.id] = 1;
  state.weather = rollWeather(rng, seasonOfDay(state.day).id, 'cloudy', state.minuteOfDay);
  syncRng(state, rng);
  pushLog(state, `witaj nad ${lake.name}; ${describeEnvironment(state)}`);
  return state;
}
export function rngOf(state) {
  return Rng.fromState(state.rngState, state.rngCalls);
}
export function syncRng(state, rng) {
  state.rngState = rng.state >>> 0;
  state.rngCalls = rng.calls;
}
export function pushLog(state, message) {
  state.log.push({ tick: state.tick, day: state.day, minute: state.minuteOfDay, message });
  if (state.log.length > 240) state.log.splice(0, state.log.length - 240);
}
export function advanceTime(state, minutes, rng) {
  state.tick += 1;
  state.minuteOfDay += minutes;
  let newDay = false;
  while (state.minuteOfDay >= 1440) {
    state.minuteOfDay -= 1440;
    state.day += 1;
    newDay = true;
  }
  const weatherEvent = advanceWeather(state, rng);
  if (weatherEvent) pushLog(state, `pogoda zmienia sie: ${weatherEvent.weather}`);
  for (const fish of state.bag) freshnessDecay(fish, minutes / 10);
  if (newDay) pushLog(state, `nowy dzien ${state.day}, ${seasonOfDay(state.day).label}`);
  return { newDay, weatherEvent };
}
export function travel(state, lakeId, spotId = null) {
  const lake = LAKES_BY_ID.get(lakeId);
  if (!lake) return { ok: false, reason: 'unknown-lake' };
  if (state.phase !== 'idle') return { ok: false, reason: 'busy', phase: state.phase };
  if (lakeId === state.locationId && !spotId) return { ok: true, lake, already: true };
  const sameLake = lakeId === state.locationId;
  const fee = sameLake ? 0 : lake.fee;
  if (state.coins < fee) return { ok: false, reason: 'not-enough-coins', fee };
  state.coins -= fee;
  state.stats.spent += fee;
  state.stats.travels += sameLake ? 0 : 1;
  state.locationId = lakeId;
  state.spotId = spotId && lake.spots.some((s) => s.id === spotId)
    ? spotId : lake.spots[0].id;
  state.visitedLakes[lakeId] = (state.visitedLakes[lakeId] ?? 0) + 1;
  const rng = rngOf(state);
  advanceTime(state, sameLake ? 5 : 35, rng);
  syncRng(state, rng);
  pushLog(state, `przychodzisz: ${lake.name} (${currentSpot(state).name})`);
  const claimed = claimReadyQuests(state);
  return { ok: true, lake, spot: currentSpot(state), fee, claimed };
}
export function chooseSpot(state, spotId) {
  return travel(state, state.locationId, spotId);
}
export function castLine(state, input = {}) {
  if (state.phase !== 'idle') return { ok: false, reason: 'busy', phase: state.phase };
  if (state.bag.length >= state.bagCapacity) return { ok: false, reason: 'bag-full' };
  const baitId = input.baitId ?? state.baitId;
  if (baitCount(state, baitId) <= 0) return { ok: false, reason: 'no-bait', baitId };
  state.baitId = baitId;
  const rng = rngOf(state);
  const cast = evaluateCast(state, input);
  const consumed = consumeBait(state, baitId);
  if (!consumed.ok) {
    syncRng(state, rng);
    return consumed;
  }
  const { spot: _spot, ...castData } = cast;
  state.cast = { ...castData, spotId: cast.spotId, baitId };
  state.spotId = cast.spotId;
  state.phase = 'waiting';
  state.waitTicks = 0;
  const wait = biteWaitTicks(state, cast, rng);
  state.biteAtTick = state.tick + wait;
  state.nibbles = nibbleSchedule(wait, rng).map((n) => ({ ...n, at: state.tick + n.at }));
  state.pendingFish = null;
  state.fight = null;
  state.stats.casts += 1;
  if (cast.perfect) state.stats.perfectCasts += 1;
  wearRod(state, 0.4 + cast.power);
  syncRodWear(state);
  advanceTime(state, 2, rng);
  syncRng(state, rng);
  pushLog(state, `rzucasz przynete ${baitId}: ${cast.timingLabel}, ${cast.distance} m`);
  return { ok: true, cast: state.cast, waitTicks: wait, consumed };
}
export function waitTick(state) {
  if (state.phase === 'idle') {
    const rng = rngOf(state);
    advanceTime(state, 10, rng);
    syncRng(state, rng);
    return { ok: true, event: 'idle-wait' };
  }
  if (state.phase === 'fight') return { ok: false, reason: 'in-fight' };
  const rng = rngOf(state);
  state.waitTicks += 1;
  advanceTime(state, 3, rng);
  const nibble = state.nibbles.find((n) => n.at === state.tick);
  if (state.phase === 'waiting' && state.tick >= state.biteAtTick) {
    const spot = currentSpot(state);
    state.fishSerial += 1;
    const fish = generateFish(state, rng, {
      baitId: state.cast.baitId, spot, depth: state.cast.depth,
      castQuality: state.cast.quality, serial: state.fishSerial,
    });
    syncRng(state, rng);
    if (!fish) {
      state.phase = 'idle';
      pushLog(state, 'nic nie bierze; woda tylko mruga');
      return { ok: true, event: 'no-fish' };
    }
    state.pendingFish = fish;
    state.phase = 'bite';
    state.biteWindow = hookWindowTicks(state, fish);
    state.biteStartedTick = state.tick;
    state.stats.bites += 1;
    pushLog(state, 'branie! splawik znika pod woda');
    return { ok: true, event: 'bite', fishHint: fishHint(fish), window: state.biteWindow };
  }
  if (state.phase === 'bite') {
    const elapsed = state.tick - state.biteStartedTick;
    if (elapsed > state.biteWindow) {
      const lost = state.pendingFish;
      state.pendingFish = null;
      state.phase = 'idle';
      state.stats.escapes += 1;
      syncRng(state, rng);
      pushLog(state, 'za pozno, ryba odplynela z sata andagi w myslach');
      return { ok: true, event: 'missed-bite', fish: lost };
    }
    syncRng(state, rng);
    return { ok: true, event: 'bite-waiting', elapsed, window: state.biteWindow };
  }
  syncRng(state, rng);
  if (nibble) pushLog(state, 'splawik drga... tylko probuje');
  return { ok: true, event: nibble ? 'nibble' : 'waiting',
    ticksToBite: Math.max(0, state.biteAtTick - state.tick) };
}
export function fishHint(fish) {
  const size = fish.cm < 15 ? 'mala' : fish.cm < 35 ? 'srednia' : fish.cm < 70 ? 'duza' : 'ogromna';
  const mood = fish.fightProfile.erratic > 5 ? 'nerwowa' : fish.fightProfile.power > 7 ? 'silna' : 'spokojna';
  return { size, mood, rarityHint: fish.rarity >= 4 ? 'cos niezwykłego' : 'zwykly cien' };
}
export function hookFish(state, reactionTicks = 0) {
  if (state.phase !== 'bite' || !state.pendingFish) {
    return { ok: false, reason: 'no-bite', phase: state.phase };
  }
  const hook = hookQuality(reactionTicks, state.biteWindow);
  const rng = rngOf(state);
  const hookChance = clamp(0.35 + hook.quality * 0.62
    + tackleStats(state).sensitivity * 0.012 - state.pendingFish.rarity * 0.025, 0.05, 0.99);
  const hooked = rng.chance(hookChance);
  if (!hooked) {
    const lost = state.pendingFish;
    state.pendingFish = null;
    state.phase = 'idle';
    state.stats.escapes += 1;
    advanceTime(state, 2, rng);
    syncRng(state, rng);
    pushLog(state, `haczyk nie trzyma (${hook.label})`);
    return { ok: true, hooked: false, hook, fish: lost };
  }
  state.stats.hooks += 1;
  state.fight = startFight(state, state.pendingFish, state.cast, hook);
  state.phase = 'fight';
  advanceTime(state, 1, rng);
  syncRng(state, rng);
  pushLog(state, `zaciête! ${hook.label}`);
  return { ok: true, hooked: true, hook, fight: state.fight };
}
export function fightMove(state, move) {
  if (state.phase !== 'fight' || !state.fight || !state.pendingFish) {
    return { ok: false, reason: 'no-fight', phase: state.phase };
  }
  const rng = rngOf(state);
  const result = stepFight(state, state.fight, state.pendingFish, move, rng);
  wearRod(state, move === 'reel' ? 0.8 : 0.3);
  syncRodWear(state);
  advanceTime(state, 1, rng);
  syncRng(state, rng);
  if (result.event === 'fighting') return { ok: true, ...result };
  return finishFight(state, result);
}
function finishFight(state, result) {
  const fish = state.pendingFish;
  const fight = state.fight;
  const score = fightScore(fight);
  state.stats.fightScore += score;
  state.phase = 'idle';
  state.pendingFish = null;
  state.fight = null;
  state.cast = null;
  if (result.event === 'caught') {
    fish.freshness = 100;
    state.bag.push(fish);
    state.stats.catches += 1;
    state.stats.totalKg = roundTo(state.stats.totalKg + fish.kg, 3);
    state.stats.bestRarity = Math.max(state.stats.bestRarity, fish.rarity);
    state.stats.bestCm = Math.max(state.stats.bestCm, fish.cm);
    if (fish.baitId?.includes('sata')) state.stats.sataCatches += 1;
    if (dayPhase(state.minuteOfDay) === 'night') state.stats.nightCatches += 1;
    state.catchHistory = state.catchHistory ?? [];
    const { fightProfile: _fp, ...historyFish } = fish;
    state.catchHistory.push(historyFish);
    if (state.catchHistory.length > 500) state.catchHistory.splice(0, state.catchHistory.length - 500);
    depleteOnCatch(state, fish);
    const record = recordCatch(state, fish);
    noteQuestEvent(state, { type: 'catch', fish });
    const newStamps = checkStamps(state);
    const claimed = claimReadyQuests(state);
    pushLog(state, `zlapana: ${fish.name}, ${fish.cm} cm, ${fish.kg} kg`);
    for (const stamp of newStamps) pushLog(state, `nowa pieczatka: ${stamp.name} [${stamp.icon}]`);
    for (const claim of claimed) pushLog(state, `quest ukonczony: ${claim.quest.title} +${claim.reward}`);
    return { ok: true, event: 'caught', fish, fight, score, record, newStamps, claimed };
  }
  if (result.event === 'snapped') state.stats.snaps += 1;
  else state.stats.escapes += 1;
  pushLog(state, result.event === 'snapped'
    ? 'zylka peka! ryba odplywa z historia' : 'ryba ucieka w chmury pod woda');
  return { ok: true, event: result.event, fish, fight, score };
}
export function reelIn(state) {
  if (state.phase === 'idle') return { ok: false, reason: 'nothing-to-reel' };
  state.phase = 'idle';
  state.cast = null;
  state.pendingFish = null;
  state.fight = null;
  pushLog(state, 'zwijasz wedke i patrzysz na chmury');
  return { ok: true };
}
export function sleep(state, hours = 8) {
  if (state.phase !== 'idle') return { ok: false, reason: 'busy' };
  const rng = rngOf(state);
  const beforeDay = state.day;
  advanceTime(state, Math.round(hours * 60), rng);
  state.weather = rollWeather(rng, seasonOfDay(state.day).id, state.weather.id, state.minuteOfDay);
  state.stats.sleeps += 1;
  recoverEcology(state, Math.max(1, Math.round(hours / 8)));
  const migration = migrationEvent(state, rng);
  if (migration) pushLog(state, migration.message);
  for (const fish of state.bag) freshnessDecay(fish, hours * 2);
  syncRng(state, rng);
  pushLog(state, `sen pod chmurami; budzisz sie: dzien ${state.day}, ${describeEnvironment(state)}`);
  return { ok: true, daysPassed: state.day - beforeDay, day: state.day };
}
export function releaseFromBag(state, uid) {
  const index = state.bag.findIndex((fish) => fish.uid === uid);
  if (index < 0) return { ok: false, reason: 'fish-not-in-bag' };
  const [fish] = state.bag.splice(index, 1);
  const ecology = ecologyRelease(state, fish);
  state.stats.released = (state.stats.released ?? 0) + 1;
  pushLog(state, `wypuszczasz ${fish.name} z powrotem do chmur pod woda`);
  return { ok: true, fish, ecology };
}
export function applyAction(state, action) {
  if (!action || typeof action.type !== 'string') throw new Error('action.type required');
  switch (action.type) {
    case 'cast': return castLine(state, action);
    case 'wait': return waitTick(state);
    case 'hook': return hookFish(state, action.reactionTicks ?? 0);
    case 'fight': return fightMove(state, action.move);
    case 'travel': return travel(state, action.lakeId, action.spotId ?? null);
    case 'spot': return chooseSpot(state, action.spotId);
    case 'sleep': return sleep(state, action.hours ?? 8);
    case 'reel-in': return reelIn(state);
    case 'buy': return buyItem(state, action.kind, action.id, action.amount ?? 1);
    case 'sell': return sellFish(state, action.uid);
    case 'sell-all': return sellAll(state);
    case 'equip-bait': return equipBait(state, action.baitId);
    case 'equip-rod': return equipRod(state, action.rodId);
    case 'equip-line': return equipLine(state, action.lineId);
    case 'accept-quest': return acceptQuest(state, action.questId);
    case 'talk': {
      const rng = rngOf(state);
      const result = talkToNpc(state, action.npcId, rng);
      syncRng(state, rng);
      if (result.ok) pushLog(state, `${result.npc.name}: ${result.line}`);
      return result;
    }
    case 'gift-fish': return giftFishToNpc(state, action.npcId, action.uid);
    case 'trade': return acceptTrade(state, action.npcId);
    case 'release': return releaseFromBag(state, action.uid);
    case 'repair': return repairRod(state);
    case 'stock-lake': return stockLake(state, action.lakeId, action.amount ?? 0.12);
    default: throw new Error(`unknown action ${action.type}`);
  }
}
export function stateSummary(state) {
  const lake = LAKES_BY_ID.get(state.locationId);
  return {
    player: state.playerName,
    day: state.day,
    minuteOfDay: state.minuteOfDay,
    environment: describeEnvironment(state),
    location: lake?.name,
    spot: currentSpot(state)?.name,
    phase: state.phase,
    coins: state.coins,
    bagCount: state.bag.length,
    bagCapacity: state.bagCapacity,
    catches: state.stats.catches,
    speciesFound: Object.keys(state.collection).length,
    stamps: Object.keys(state.stamps).length,
    tackle: tackleStats(state).score,
  };
}
