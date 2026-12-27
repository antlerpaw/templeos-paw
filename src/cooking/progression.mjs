import { FESTIVALS, QUESTS, UPGRADES, UPGRADE_BY_ID, FESTIVAL_BY_ID, STAMP_SHAPES, recipe } from './data.mjs';
import { addLedger } from './economy.mjs';
import { createStations } from './kitchen.mjs';
import { clamp, requireCondition, seasonForDay } from './util.mjs';

export function xpForLevel(level) {
  return Math.floor(80 * Math.pow(level, 1.55));
}

export function gainXp(state, amount) {
  state.xp += amount;
  const levelUps = [];
  while (state.xp >= xpForLevel(state.level)) {
    state.xp -= xpForLevel(state.level);
    state.level += 1;
    state.seats += state.level % 3 === 0 ? 1 : 0;
    levelUps.push(state.level);
  }
  return levelUps;
}

export function upgradeCost(state, upgradeId) {
  const def = UPGRADE_BY_ID.get(upgradeId);
  requireCondition(def, 'no_upgrade', `nieznane ulepszenie: ${upgradeId}`);
  const level = state.upgrades[upgradeId] ?? 0;
  if (level >= def.maxLevel) return null;
  return Math.round(def.baseCost * Math.pow(1.65, level));
}

export function buyUpgrade(state, upgradeId) {
  const def = UPGRADE_BY_ID.get(upgradeId);
  const cost = upgradeCost(state, upgradeId);
  requireCondition(cost !== null, 'max_upgrade', `${def.name} już na maksymalnym poziomie`);
  requireCondition(state.coins >= cost, 'no_coins', `brakuje monet: potrzeba ${cost}`);
  state.coins -= cost;
  state.upgrades[upgradeId] = (state.upgrades[upgradeId] ?? 0) + 1;
  applyUpgradeEffects(state);
  addLedger(state, 'upgrade', -cost, def.name);
  return { upgradeId, level: state.upgrades[upgradeId], cost };
}

export function applyUpgradeEffects(state) {
  const seatBonus = (state.upgrades.extra_seat ?? 0) * 2;
  state.seats = 6 + seatBonus + Math.floor(state.level / 3);
  const oldTemps = new Map(state.stations.map((s) => [s.id, { temp: s.temp, targetTemp: s.targetTemp, wear: s.wear }]));
  const levelMap = {};
  for (const upgrade of UPGRADES) {
    if (upgrade.effect.startsWith('station:')) {
      levelMap[upgrade.effect] = state.upgrades[upgrade.id] ?? 0;
    }
  }
  state.stations = createStations(levelMap);
  for (const station of state.stations) {
    const old = oldTemps.get(station.id);
    if (old) {
      station.temp = old.temp;
      station.targetTemp = old.targetTemp;
      station.wear = old.wear;
    }
  }
  return state;
}

export function upgradeReport(state) {
  return UPGRADES.map((def) => ({
    id: def.id,
    name: def.name,
    effect: def.effect,
    description: def.description,
    level: state.upgrades[def.id] ?? 0,
    maxLevel: def.maxLevel,
    nextCost: upgradeCost(state, def.id),
    affordable: upgradeCost(state, def.id) !== null && state.coins >= upgradeCost(state, def.id),
  }));
}

export function festivalForDay(day, rng) {
  const season = seasonForDay(day);
  const dayInSeason = ((day - 1) % 7) + 1;
  if (dayInSeason !== 6 && dayInSeason !== 7) return null;
  const candidates = FESTIVALS.filter((f) => f.season === season);
  if (!candidates.length) return null;
  const picked = candidates[(Math.floor((day - 1) / 7) + (rng ? 0 : 0)) % candidates.length];
  return { ...picked, boostTags: [...picked.boostTags], day };
}

export function startFestival(state, festivalId) {
  const def = FESTIVAL_BY_ID.get(festivalId);
  requireCondition(def, 'no_festival', `nieznany festiwal: ${festivalId}`);
  const lanterns = state.upgrades.festival_lanterns ?? 0;
  state.festival = {
    ...def,
    boostTags: [...def.boostTags],
    multiplier: def.multiplier + lanterns * 0.07,
    day: state.day,
    servedDuring: 0,
  };
  return state.festival;
}

export function endFestival(state) {
  const finished = state.festival;
  state.festival = null;
  return finished;
}

export function questProgressValue(state, quest) {
  switch (quest.kind) {
    case 'serve_recipe': return state.stats.servedByRecipe[quest.target] ?? 0;
    case 'serve_tag': return state.stats.servedByTag[quest.target] ?? 0;
    case 'serve_archetype': return state.stats.servedByArchetype[quest.target] ?? 0;
    case 'perfect': return state.stats.perfect;
    case 'festival_serve': return state.stats.festivalServed;
    case 'stamps': return state.stamps.total;
    case 'earn_day': return state.stats.bestDayEarnings;
    case 'days_no_spoil': return state.stats.daysNoSpoil;
    case 'serve_customers': return state.stats.served;
    case 'level': return state.level;
    default: return 0;
  }
}

export function questReport(state) {
  return QUESTS.map((quest) => {
    const progress = questProgressValue(state, quest);
    return {
      id: quest.id,
      name: quest.name,
      kind: quest.kind,
      target: quest.target,
      goal: quest.goal,
      progress: Math.min(progress, quest.goal),
      done: progress >= quest.goal,
      claimed: Boolean(state.questsClaimed[quest.id]),
      rewardCoins: quest.rewardCoins,
      rewardStamps: quest.rewardStamps,
    };
  });
}

export function claimQuest(state, questId) {
  const report = questReport(state).find((q) => q.id === questId);
  requireCondition(report, 'no_quest', `nieznany quest: ${questId}`);
  requireCondition(report.done, 'quest_not_done', `quest ${report.name} jeszcze nieukończony`);
  requireCondition(!report.claimed, 'quest_claimed', `quest ${report.name} już odebrany`);
  state.questsClaimed[questId] = true;
  state.coins += report.rewardCoins;
  awardStamps(state, report.rewardStamps, 'quest');
  addLedger(state, 'quest', report.rewardCoins, report.name);
  return report;
}

export function claimAllQuests(state) {
  const claimed = [];
  for (const report of questReport(state)) {
    if (report.done && !report.claimed) claimed.push(claimQuest(state, report.id));
  }
  return claimed;
}

export function awardStamps(state, count, shape = 'cloud') {
  const bookBonus = state.upgrades.stamp_book ?? 0;
  const total = count + (count >= 3 ? bookBonus : 0);
  state.stamps.total += total;
  const key = STAMP_SHAPES[shape] ? shape : 'cloud';
  state.stamps.byShape[key] = (state.stamps.byShape[key] ?? 0) + total;
  state.stamps.album.push({ day: state.day, tick: state.tick, shape: key, count: total });
  if (state.stamps.album.length > 200) state.stamps.album.splice(0, state.stamps.album.length - 200);
  return total;
}

export function stampAlbumPage(state, pageSize = 20) {
  const shapes = Object.entries(state.stamps.byShape).map(([shape, count]) => ({
    shape,
    glyph: STAMP_SHAPES[shape] ?? shape,
    count,
  }));
  return {
    total: state.stamps.total,
    shapes,
    recent: state.stamps.album.slice(-pageSize),
    nextRewardAt: Math.ceil((state.stamps.total + 1) / 10) * 10,
    progressToReward: (state.stamps.total % 10) / 10,
  };
}

export function recordServeStats(state, result) {
  const def = recipe(result.dish.recipeId);
  state.stats.servedByRecipe[def.id] = (state.stats.servedByRecipe[def.id] ?? 0) + 1;
  for (const tag of def.tags) {
    state.stats.servedByTag[tag] = (state.stats.servedByTag[tag] ?? 0) + 1;
  }
  const archId = result.customer.archetypeId;
  state.stats.servedByArchetype[archId] = (state.stats.servedByArchetype[archId] ?? 0) + 1;
  if (state.festival) {
    state.stats.festivalServed += 1;
    state.festival.servedDuring += 1;
  }
  const xp = 6 + result.evaluation.stars * 3 + (result.dish.grade === 'S' ? 10 : 0);
  return gainXp(state, xp);
}

export function reputationTitle(reputation) {
  if (reputation >= 90) return 'legendarna chmurkowa kuchnia';
  if (reputation >= 75) return 'ukochane miejsce jelonka';
  if (reputation >= 60) return 'przytulna kawiarnia';
  if (reputation >= 45) return 'spokojny zakątek';
  if (reputation >= 30) return 'trochę senna kuchnia';
  return 'kuchnia w budowie marzeń';
}

export function unlockedRecipesCount(level) {
  return clamp(level, 1, 12);
}
