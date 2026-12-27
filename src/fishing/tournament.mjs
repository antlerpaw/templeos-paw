import { NPCS, SPECIES } from './catalog.mjs';
import { Rng, roundTo } from './rng.mjs';
export const TOURNAMENT_KINDS = [
  { id: 'biggest', label: 'najwieksza ryba', metric: 'cm' },
  { id: 'heaviest', label: 'najciezsza ryba', metric: 'kg' },
  { id: 'rarest', label: 'najrzadsza ryba', metric: 'rarityScore' },
  { id: 'basket', label: 'najlepszy koszyk', metric: 'value' },
  { id: 'sata-cup', label: 'puchar sata andagi', metric: 'sataScore' },
];
export function tournamentKindForDay(day) {
  return TOURNAMENT_KINDS[Math.abs(day) % TOURNAMENT_KINDS.length];
}
export function fishTournamentScore(fish, kindId) {
  switch (kindId) {
    case 'biggest': return fish.cm;
    case 'heaviest': return fish.kg * 20;
    case 'rarest': return fish.rarity * 100 + fish.cm;
    case 'basket': return fish.value;
    case 'sata-cup': return (fish.baitId?.includes('sata') ? 120 : 0)
      + fish.value * 0.5 + fish.rarity * 15;
    default: return fish.value;
  }
}
export function createTournament(state, kindId = null) {
  const kind = TOURNAMENT_KINDS.find((item) => item.id === kindId)
    ?? tournamentKindForDay(state.day);
  const rng = new Rng(`tournament-${state.seed}-${state.day}-${kind.id}`);
  const entries = NPCS.map((npc) => {
    const species = rng.pick(SPECIES);
    const cm = roundTo(rng.range(species.minCm, species.maxCm), 1);
    const fish = {
      speciesId: species.id, name: species.name, rarity: species.rarity,
      cm, kg: roundTo(species.weightCoeff * cm ** 3 / 1000, 3),
      value: Math.round(species.baseValue * rng.range(0.8, 2.4)),
      baitId: rng.chance(0.4) ? 'sata-andagi' : 'worm',
    };
    return { entrant: npc.name, npcId: npc.id, fish,
      score: roundTo(fishTournamentScore(fish, kind.id), 2), isPlayer: false };
  });
  return {
    id: `tournament-${state.day}-${kind.id}`,
    day: state.day, kind: kind.id, label: kind.label,
    entryFee: 25, prizePool: 25 * (entries.length + 1) + 120,
    entries, playerEntry: null, finished: false,
  };
}
export function enterTournament(state, tournament) {
  if (tournament.finished) return { ok: false, reason: 'finished' };
  if (tournament.playerEntry) return { ok: false, reason: 'already-entered' };
  if (state.coins < tournament.entryFee) {
    return { ok: false, reason: 'not-enough-coins', fee: tournament.entryFee };
  }
  state.coins -= tournament.entryFee;
  state.stats.spent += tournament.entryFee;
  tournament.playerEntry = { entrant: state.playerName, fish: null, score: 0, isPlayer: true };
  return { ok: true, tournament };
}
export function submitTournamentFish(state, tournament, uid) {
  if (!tournament.playerEntry) return { ok: false, reason: 'not-entered' };
  const fish = state.bag.find((item) => item.uid === uid);
  if (!fish) return { ok: false, reason: 'fish-not-in-bag' };
  const score = roundTo(fishTournamentScore(fish, tournament.kind), 2);
  if (score <= tournament.playerEntry.score) {
    return { ok: true, improved: false, score, best: tournament.playerEntry.score };
  }
  tournament.playerEntry = { entrant: state.playerName, fish: { ...fish }, score, isPlayer: true };
  return { ok: true, improved: true, score, standings: tournamentStandings(tournament) };
}
export function submitBestTournamentFish(state, tournament) {
  let best = null;
  for (const fish of state.bag) {
    const score = fishTournamentScore(fish, tournament.kind);
    if (!best || score > best.score) best = { fish, score };
  }
  if (!best) return { ok: false, reason: 'bag-empty' };
  return submitTournamentFish(state, tournament, best.fish.uid);
}
export function tournamentStandings(tournament) {
  const all = [...tournament.entries];
  if (tournament.playerEntry) all.push(tournament.playerEntry);
  return all
    .sort((a, b) => b.score - a.score)
    .map((entry, index) => ({ place: index + 1, ...entry }));
}
export function tournamentPrize(place, prizePool) {
  if (place === 1) return Math.round(prizePool * 0.55);
  if (place === 2) return Math.round(prizePool * 0.25);
  if (place === 3) return Math.round(prizePool * 0.12);
  return 0;
}
export function finishTournament(state, tournament) {
  if (tournament.finished) return { ok: false, reason: 'finished' };
  tournament.finished = true;
  const standings = tournamentStandings(tournament);
  const player = standings.find((entry) => entry.isPlayer);
  const prize = player ? tournamentPrize(player.place, tournament.prizePool) : 0;
  if (prize > 0) {
    state.coins += prize;
    state.stats.earned += prize;
  }
  state.tournaments = state.tournaments ?? [];
  state.tournaments.push({ id: tournament.id, day: tournament.day,
    kind: tournament.kind, place: player?.place ?? null, prize });
  return { ok: true, standings, playerPlace: player?.place ?? null, prize,
    winner: standings[0] };
}
export function renderTournament(tournament) {
  const lines = [`turniej: ${tournament.label} (dzien ${tournament.day}), pula ${tournament.prizePool}`];
  for (const entry of tournamentStandings(tournament)) {
    const fishText = entry.fish ? `${entry.fish.name} ${entry.fish.cm} cm` : 'brak ryby';
    lines.push(`${entry.place}. ${entry.entrant}: ${entry.score} pkt (${fishText})`);
  }
  return lines.join('\n');
}
