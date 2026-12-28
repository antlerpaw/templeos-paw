import { BAITS_BY_ID, LAKES_BY_ID, NPCS, NPCS_BY_ID, SPECIES_BY_ID } from './catalog.mjs';
import { candidateSpecies } from './fish.mjs';
import { dayPhase } from './environment.mjs';
import { clamp, hashString } from './rng.mjs';
export function npcLocationAt(npc, state) {
  const hour = state.minuteOfDay / 60;
  if (hour < 6 || hour >= 22) return 'home-asleep';
  if (npc.id === 'pani-popoldnie' && hour >= 14 && hour < 18) return 'afternoon-lake';
  if (npc.id === 'sprzedawczyni-sata' && hour >= 8 && hour < 12) return 'sata-garden';
  if (npc.id === 'kapitan-księżyca' && hour >= 18) return 'moon-harbor';
  if (npc.id === 'jelonek' && hour >= 7 && hour < 10) return 'ribbon-stream';
  return npc.home;
}
export function npcsHere(state) {
  return NPCS.filter((npc) => npcLocationAt(npc, state) === state.locationId);
}
export function friendshipLevel(points) {
  if (points >= 80) return 'najlepszy przyjaciel';
  if (points >= 55) return 'przyjaciel';
  if (points >= 30) return 'dobry znajomy';
  if (points >= 12) return 'znajomy';
  return 'nieznajomy';
}
export function friendship(state, npcId) {
  const points = state.npcFriendship[npcId] ?? 0;
  return { points, level: friendshipLevel(points) };
}
export function addFriendship(state, npcId, amount) {
  const next = clamp((state.npcFriendship[npcId] ?? 0) + amount, 0, 100);
  state.npcFriendship[npcId] = next;
  return friendship(state, npcId);
}
export function talkToNpc(state, npcId, rng) {
  const npc = NPCS_BY_ID.get(npcId);
  if (!npc) return { ok: false, reason: 'unknown-npc' };
  const here = npcLocationAt(npc, state) === state.locationId;
  if (!here) {
    return { ok: false, reason: 'not-here',
      where: npcLocationAt(npc, state),
      message: `${npc.name} jest teraz gdzie indziej` };
  }
  const phase = dayPhase(state.minuteOfDay);
  const special = specialLine(state, npc, phase);
  const line = special ?? npc.lines[rng.int(0, npc.lines.length - 1)];
  const gained = state.lastTalkDay?.[npcId] === state.day ? 1 : 4;
  state.lastTalkDay = state.lastTalkDay ?? {};
  state.lastTalkDay[npcId] = state.day;
  const friend = addFriendship(state, npcId, gained);
  return { ok: true, npc, line, friendship: friend, tip: npcTip(state, npc) };
}
function specialLine(state, npc, phase) {
  if (state.weather.id === 'golden' && npc.id === 'pani-popoldnie') {
    return 'złote popołudnie! herbata i sata andagi, w tej kolejności albo odwrotnie';
  }
  if (state.weather.id === 'rain' && npc.id === 'mała-mzawa') {
    return 'deszcz gra na wodzie, ryby tańczą pod spodem';
  }
  if (phase === 'night' && npc.id === 'kapitan-księżyca') {
    return 'księżyca świeci, żyłka śpiewa, ryba słucha';
  }
  if (state.bag.some((fish) => npc.giftFish.includes(fish.speciesId))) {
    return `o! masz w koszyku coś, co bardzo lubię`;
  }
  return null;
}
export function npcTip(state, npc) {
  const candidates = candidateSpecies(state, { baitId: state.baitId });
  const top = candidates[0]?.species;
  if (!top) return 'dziś woda milczy, spróbuj innego miejsca';
  const friend = friendship(state, npc.id).points;
  if (friend < 12) return 'łów powoli i patrz na chmury';
  return `podobno ${top.name} lubi przynętę ${top.baitTags.join('/')} `
    + `i porę ${top.hours[0]}-${top.hours[1]}`;
}
export function giftFishToNpc(state, npcId, uid) {
  const npc = NPCS_BY_ID.get(npcId);
  if (!npc) return { ok: false, reason: 'unknown-npc' };
  if (npcLocationAt(npc, state) !== state.locationId) return { ok: false, reason: 'not-here' };
  const index = state.bag.findIndex((fish) => fish.uid === uid);
  if (index < 0) return { ok: false, reason: 'fish-not-in-bag' };
  const [fish] = state.bag.splice(index, 1);
  const species = SPECIES_BY_ID.get(fish.speciesId);
  let points = 5 + fish.rarity * 3;
  if (npc.giftFish.includes(fish.speciesId)) points += 18;
  else if (species.baitTags.some((tag) => npc.likes.includes(tag))) points += 7;
  const friend = addFriendship(state, npcId, points);
  const giftBack = friend.points >= 55 && hashString(`${state.day}:${npcId}`) % 3 === 0
    ? 'sata-andagi' : null;
  if (giftBack) state.baitInventory[giftBack] = (state.baitInventory[giftBack] ?? 0) + 2;
  return { ok: true, fish, points, friendship: friend, giftBack,
    message: giftBack ? `${npc.name} daje ci dwa sata andagi w zamian`
      : `${npc.name} dziękuję za ${fish.name}` };
}
export function giftBaitToNpc(state, npcId, baitId) {
  const npc = NPCS_BY_ID.get(npcId);
  const bait = BAITS_BY_ID.get(baitId);
  if (!npc || !bait) return { ok: false, reason: 'unknown' };
  if ((state.baitInventory[baitId] ?? 0) <= 0) return { ok: false, reason: 'no-bait' };
  state.baitInventory[baitId] -= 1;
  const liked = bait.tags.some((tag) => npc.likes.includes(tag));
  const points = liked ? 9 : 3;
  return { ok: true, points, friendship: addFriendship(state, npcId, points),
    message: liked ? `${npc.name} bardzo lubi ${bait.name}` : `${npc.name} dziękuję uprzejmie` };
}
export function npcDirectory(state) {
  return NPCS.map((npc) => ({
    id: npc.id, name: npc.name, role: npc.role,
    location: npcLocationAt(npc, state),
    locationName: LAKES_BY_ID.get(npcLocationAt(npc, state))?.name ?? 'dom (śpi)',
    here: npcLocationAt(npc, state) === state.locationId,
    friendship: friendship(state, npc.id),
  }));
}
export function tradeOffer(state, npcId) {
  const npc = NPCS_BY_ID.get(npcId);
  if (!npc) return null;
  const friend = friendship(state, npcId).points;
  const seed = hashString(`${state.day}:${npcId}:trade`);
  const baitIds = ['sata-andagi', 'worm', 'corn', 'glow-pellet', 'honey-dough'];
  const baitId = baitIds[seed % baitIds.length];
  const amount = 2 + (seed % 4) + Math.floor(friend / 30);
  const price = Math.max(1, Math.round(BAITS_BY_ID.get(baitId).price * amount * 0.75));
  return { npcId, baitId, baitName: BAITS_BY_ID.get(baitId).name, amount, price };
}
export function acceptTrade(state, npcId) {
  const offer = tradeOffer(state, npcId);
  if (!offer) return { ok: false, reason: 'unknown-npc' };
  if (npcLocationAt(NPCS_BY_ID.get(npcId), state) !== state.locationId) {
    return { ok: false, reason: 'not-here' };
  }
  if (state.coins < offer.price) return { ok: false, reason: 'not-enough-coins', offer };
  state.coins -= offer.price;
  state.baitInventory[offer.baitId] = (state.baitInventory[offer.baitId] ?? 0) + offer.amount;
  addFriendship(state, npcId, 2);
  return { ok: true, offer, coins: state.coins };
}
