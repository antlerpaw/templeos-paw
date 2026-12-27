import { QUESTS, QUESTS_BY_ID } from './catalog.mjs';
import { collectionProgress, stampAlbum } from './collection.mjs';
import { roundTo } from './rng.mjs';
export function questState(state, questId) {
  return state.quests[questId] ?? { status: 'available', progress: 0, acceptedDay: null };
}
export function availableQuests(state) {
  return QUESTS.filter((quest) => questState(state, quest.id).status === 'available');
}
export function activeQuests(state) {
  return QUESTS.filter((quest) => questState(state, quest.id).status === 'active')
    .map((quest) => ({ quest, state: questState(state, quest.id) }));
}
export function completedQuests(state) {
  return QUESTS.filter((quest) => questState(state, quest.id).status === 'done');
}
export function acceptQuest(state, questId) {
  const quest = QUESTS_BY_ID.get(questId);
  if (!quest) return { ok: false, reason: 'unknown-quest' };
  const current = questState(state, questId);
  if (current.status !== 'available') return { ok: false, reason: current.status };
  state.quests[questId] = { status: 'active', progress: baselineProgress(state, quest),
    acceptedDay: state.day };
  return { ok: true, quest };
}
export function abandonQuest(state, questId) {
  const current = questState(state, questId);
  if (current.status !== 'active') return { ok: false, reason: current.status };
  state.quests[questId] = { status: 'available', progress: 0, acceptedDay: null };
  return { ok: true };
}
export function baselineProgress(state, quest) {
  switch (quest.kind) {
    case 'catch_count': return state.stats.catches;
    case 'total_weight': return state.stats.totalKg;
    case 'sell_value': return state.stats.earned;
    case 'perfect_casts': return state.stats.perfectCasts;
    case 'visit_lakes': return Object.keys(state.visitedLakes).length;
    case 'stamps': return stampAlbum(state).filter((s) => s.owned).length;
    case 'species_count': return collectionProgress(state).found;
    case 'catch_species': return state.collection[quest.target]?.count ?? 0;
    case 'catch_rarity': return 0;
    default: return 0;
  }
}
export function currentProgress(state, quest) {
  const accepted = questState(state, quest.id);
  const baseline = accepted.progress ?? 0;
  let absolute;
  switch (quest.kind) {
    case 'catch_count': absolute = state.stats.catches; break;
    case 'total_weight': absolute = state.stats.totalKg; break;
    case 'sell_value': absolute = state.stats.earned; break;
    case 'perfect_casts': absolute = state.stats.perfectCasts; break;
    case 'visit_lakes': absolute = Object.keys(state.visitedLakes).length; break;
    case 'stamps': absolute = stampAlbum(state).filter((s) => s.owned).length; break;
    case 'species_count': absolute = collectionProgress(state).found; break;
    case 'catch_species': absolute = state.collection[quest.target]?.count ?? 0; break;
    case 'catch_rarity': absolute = baseline + (accepted.rarityHits ?? 0); break;
    default: absolute = baseline;
  }
  if (quest.kind === 'visit_lakes' || quest.kind === 'stamps' || quest.kind === 'species_count') {
    return absolute;
  }
  return roundTo(Math.max(0, absolute - baseline), 3);
}
export function questProgress(state, questId) {
  const quest = QUESTS_BY_ID.get(questId);
  if (!quest) return null;
  const progress = currentProgress(state, quest);
  return {
    quest, progress, amount: quest.amount,
    ratio: Math.min(1, progress / quest.amount),
    complete: progress >= quest.amount,
    status: questState(state, questId).status,
  };
}
export function noteQuestEvent(state, event) {
  const notes = [];
  for (const { quest } of activeQuests(state)) {
    if (quest.kind === 'catch_rarity' && event.type === 'catch'
      && event.fish.rarity >= quest.target) {
      const entry = state.quests[quest.id];
      entry.rarityHits = (entry.rarityHits ?? 0) + 1;
      notes.push({ questId: quest.id, note: 'rzadka ryba zaliczona' });
    }
  }
  return notes;
}
export function claimReadyQuests(state) {
  const claimed = [];
  for (const quest of QUESTS) {
    const entry = questState(state, quest.id);
    if (entry.status !== 'active') continue;
    const progress = questProgress(state, quest.id);
    if (!progress.complete) continue;
    state.quests[quest.id] = { ...entry, status: 'done', doneDay: state.day };
    state.coins += quest.reward;
    state.stats.questRewards = (state.stats.questRewards ?? 0) + quest.reward;
    if (quest.giver) {
      state.npcFriendship[quest.giver] = Math.min(100,
        (state.npcFriendship[quest.giver] ?? 0) + 12);
    }
    claimed.push({ quest, reward: quest.reward });
  }
  return claimed;
}
export function questLog(state) {
  return QUESTS.map((quest) => {
    const progress = questProgress(state, quest.id);
    return {
      id: quest.id, title: quest.title, giver: quest.giver, text: quest.text,
      reward: quest.reward, status: progress.status,
      progress: progress.progress, amount: quest.amount,
      percent: Math.round(progress.ratio * 100),
    };
  });
}
export function nextQuestSuggestion(state) {
  const active = activeQuests(state)
    .map(({ quest }) => questProgress(state, quest.id))
    .sort((a, b) => b.ratio - a.ratio);
  if (active.length) return { kind: 'finish', ...active[0] };
  const available = availableQuests(state).sort((a, b) => a.reward - b.reward);
  if (available.length) return { kind: 'accept', quest: available[0] };
  return null;
}
