import { seedFrom } from "./rng.mjs";
import { TRACK_PRESETS } from "./track.mjs";
import { createRace, buildResults, stepRace } from "./race.mjs";
import { defaultRacerLineup } from "./ai.mjs";
export const POINTS_TABLE = [15, 12, 10, 8, 6, 5, 4, 3, 2, 1, 1, 1];
export function pointsForPosition(position, table = POINTS_TABLE) {
  if (position < 1) return 0;
  return table[position - 1] ?? 0;
}
export const CUPS = {
  "sata-cup": {
    id: "sata-cup", name: "Sata Cup", icon: "🍩",
    tracks: ["sata-andagi-loop", "cloud-clock-circuit", "melon-soda-shore", "peach-lantern-drift"],
  },
  "sleepy-cup": {
    id: "sleepy-cup", name: "Sleepy Cup", icon: "💤",
    tracks: ["cloud-clock-circuit", "sleepy-pillow-peaks", "sata-andagi-loop", "grand-sata-skyway"],
  },
  "grand-cloud-cup": {
    id: "grand-cloud-cup", name: "Grand Cloud Cup", icon: "☁️",
    tracks: TRACK_PRESETS.map((p) => p.id),
  },
};
export function getCup(id) {
  return CUPS[id] || CUPS["sata-cup"];
}
export function createChampionship(options = {}) {
  const cup = options.cupId ? getCup(options.cupId) : null;
  const trackIds = options.trackIds || cup?.tracks || ["sata-andagi-loop", "cloud-clock-circuit", "melon-soda-shore"];
  const racers = options.racers || defaultRacerLineup(options.racerCount ?? 8, { humanIndex: options.humanIndex ?? -1 });
  const standings = new Map();
  for (const racer of racers) {
    standings.set(racer.id, {
      kartId: racer.id, name: racer.name, isAI: racer.isAI,
      personalityId: racer.personalityId, color: racer.color,
      points: 0, wins: 0, podiums: 0, races: 0,
      bestPosition: null, totalFinishTime: 0, fastestLaps: 0,
      history: [],
    });
  }
  return {
    kind: "sata-cloud-championship",
    version: 1,
    id: options.id || `championship-${seedFrom(options.seed ?? "cup").toString(16)}`,
    name: options.name || cup?.name || "Cloud Championship",
    cupId: cup?.id || null,
    seed: seedFrom(options.seed ?? "sata-cup-seed"),
    trackIds: trackIds.slice(),
    lapsPerRace: options.lapsPerRace ?? 3,
    difficulty: options.difficulty || "normal",
    racers: racers.map((r) => ({ ...r })),
    standings,
    currentRaceIndex: 0,
    completedRaces: [],
    finished: false,
    champion: null,
    pointsTable: (options.pointsTable || POINTS_TABLE).slice(),
  };
}
export function championshipStandings(champ) {
  return [...champ.standings.values()].sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (b.podiums !== a.podiums) return b.podiums - a.podiums;
    const aBest = a.bestPosition ?? 99;
    const bBest = b.bestPosition ?? 99;
    if (aBest !== bBest) return aBest - bBest;
    return a.totalFinishTime - b.totalFinishTime;
  }).map((entry, i) => ({ ...entry, championshipPosition: i + 1, history: entry.history.slice() }));
}
export function nextRaceConfig(champ) {
  if (champ.finished || champ.currentRaceIndex >= champ.trackIds.length) return null;
  return {
    raceIndex: champ.currentRaceIndex,
    totalRaces: champ.trackIds.length,
    presetId: champ.trackIds[champ.currentRaceIndex],
    laps: champ.lapsPerRace,
    difficulty: champ.difficulty,
    seed: champ.seed + champ.currentRaceIndex * 7919,
    racers: champ.racers.map((r) => ({ ...r })),
  };
}
export function createChampionshipRace(champ, options = {}) {
  const config = nextRaceConfig(champ);
  if (!config) return null;
  return createRace({ ...config, ...options, racers: config.racers });
}
export function recordRaceResult(champ, raceOrResults, meta = {}) {
  const results = Array.isArray(raceOrResults) ? raceOrResults : buildResults(raceOrResults);
  const trackId = meta.trackId || champ.trackIds[champ.currentRaceIndex] || null;
  let fastest = null;
  for (const result of results) {
    if (result.bestLap !== null && result.bestLap !== undefined) {
      if (!fastest || result.bestLap < fastest.bestLap) fastest = result;
    }
  }
  const awarded = [];
  for (const result of results) {
    let entry = champ.standings.get(result.kartId);
    if (!entry) {
      entry = {
        kartId: result.kartId, name: result.name, isAI: result.isAI,
        personalityId: result.personalityId, color: result.color,
        points: 0, wins: 0, podiums: 0, races: 0,
        bestPosition: null, totalFinishTime: 0, fastestLaps: 0, history: [],
      };
      champ.standings.set(result.kartId, entry);
    }
    const points = pointsForPosition(result.position, champ.pointsTable)
      + (fastest && fastest.kartId === result.kartId ? 1 : 0);
    entry.points += points;
    entry.races++;
    if (result.position === 1) entry.wins++;
    if (result.position <= 3) entry.podiums++;
    if (fastest && fastest.kartId === result.kartId) entry.fastestLaps++;
    entry.bestPosition = entry.bestPosition === null ? result.position : Math.min(entry.bestPosition, result.position);
    if (result.finishTime) entry.totalFinishTime += result.finishTime;
    entry.history.push({
      raceIndex: champ.currentRaceIndex, trackId,
      position: result.position, points,
      finishTime: result.finishTime, bestLap: result.bestLap,
    });
    awarded.push({ kartId: result.kartId, position: result.position, points });
  }
  champ.completedRaces.push({
    raceIndex: champ.currentRaceIndex, trackId,
    results: results.map((r) => ({
      position: r.position, kartId: r.kartId, name: r.name,
      finishTime: r.finishTime, bestLap: r.bestLap,
    })),
    fastestLapKartId: fastest?.kartId || null,
  });
  champ.currentRaceIndex++;
  if (champ.currentRaceIndex >= champ.trackIds.length) {
    champ.finished = true;
    champ.champion = championshipStandings(champ)[0] || null;
  }
  return { awarded, standings: championshipStandings(champ), finished: champ.finished, champion: champ.champion };
}
export function simulateChampionship(options = {}) {
  const champ = createChampionship(options);
  const raceSummaries = [];
  while (!champ.finished) {
    const race = createChampionshipRace(champ, { skipCountdown: true });
    if (!race) break;
    const maxTime = options.maxTimePerRace ?? 420;
    while (race.phase !== "finished" && race.time < maxTime) {
      stepRace(race, {}, 1 / 60);
    }
    const record = recordRaceResult(champ, race);
    raceSummaries.push({
      trackId: race.track.id, trackName: race.track.name,
      duration: race.time, allFinished: race.karts.every((k) => k.finished),
      winner: buildResults(race)[0],
      awarded: record.awarded,
    });
  }
  return {
    championship: champ,
    standings: championshipStandings(champ),
    champion: champ.champion,
    races: raceSummaries,
  };
}
export function serializeChampionship(champ) {
  return {
    kind: champ.kind, version: champ.version, id: champ.id, name: champ.name,
    cupId: champ.cupId, seed: champ.seed, trackIds: champ.trackIds.slice(),
    lapsPerRace: champ.lapsPerRace, difficulty: champ.difficulty,
    racers: champ.racers.map((r) => ({ ...r })),
    standings: [...champ.standings.values()].map((e) => ({ ...e, history: e.history.slice() })),
    currentRaceIndex: champ.currentRaceIndex,
    completedRaces: JSON.parse(JSON.stringify(champ.completedRaces)),
    finished: champ.finished,
    pointsTable: champ.pointsTable.slice(),
  };
}
export function deserializeChampionship(data) {
  if (!data || data.kind !== "sata-cloud-championship") throw new TypeError("invalid championship save");
  const champ = createChampionship({
    id: data.id, name: data.name, cupId: data.cupId, seed: data.seed,
    trackIds: data.trackIds, lapsPerRace: data.lapsPerRace,
    difficulty: data.difficulty, racers: data.racers, pointsTable: data.pointsTable,
  });
  champ.standings = new Map((data.standings || []).map((e) => [e.kartId, { ...e, history: (e.history || []).slice() }]));
  champ.currentRaceIndex = data.currentRaceIndex || 0;
  champ.completedRaces = data.completedRaces || [];
  champ.finished = !!data.finished;
  champ.champion = champ.finished ? championshipStandings(champ)[0] || null : null;
  return champ;
}
export function championshipSummary(champ) {
  const standings = championshipStandings(champ);
  return {
    name: champ.name,
    racesCompleted: champ.completedRaces.length,
    racesTotal: champ.trackIds.length,
    finished: champ.finished,
    leader: standings[0] ? { name: standings[0].name, points: standings[0].points } : null,
    champion: champ.champion ? champ.champion.name : null,
    standingsText: standings.map((s) => `${s.championshipPosition}. ${s.name} — ${s.points} pts (${s.wins} wins)`),
  };
}
