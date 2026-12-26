import { Rng, clamp, formatTime, mod, seedFrom } from "./rng.mjs";
import {
  generateTrack, nearestOnTrack, surfaceAt, crossedCheckpoint,
  progressDelta, resetItemBoxes, updateItemBoxes, sectorIndexAt,
} from "./track.mjs";
import {
  createKart, placeKartOnGrid, stepKart, collideAllKarts,
  applyBarrier, KART_COLORS,
} from "./physics.mjs";
import { computeAIInput, defaultRacerLineup, ensureAIState, getDifficulty, rubberBandFactor } from "./ai.mjs";
import { itemBoxPickupCheck, updateItemRoulette, updatePuddles, updateProjectiles, useItem } from "./items.mjs";
import { ParticleSystem, emitKartParticles } from "./particles.mjs";
import { GhostRecorder, GhostPlayer } from "./ghost.mjs";
export const RACE_PHASES = ["countdown", "racing", "finished"];
export function createRace(options = {}) {
  const seed = seedFrom(options.seed ?? "sata-race-1");
  const track = options.track || generateTrack({
    presetId: options.presetId || options.trackId || "sata-andagi-loop",
    seed: options.trackSeed ?? seed,
    procedural: options.procedural,
    theme: options.theme,
    width: options.trackWidth,
  });
  resetItemBoxes(track);
  const racerDefs = options.racers || defaultRacerLineup(options.racerCount ?? 8, {
    humanIndex: options.humanIndex ?? -1,
  });
  const karts = racerDefs.map((def, i) => {
    const kart = createKart({
      ...def,
      id: def.id || `racer-${i + 1}`,
      color: def.color || KART_COLORS[i % KART_COLORS.length],
      gridSlot: i,
    });
    const slot = track.startGrid[i % track.startGrid.length];
    placeKartOnGrid(kart, slot);
    kart.position = i + 1;
    kart.checkpointIndex = track.checkpoints.length - 1;
    kart.lapStartTime = 0;
    kart.sectorStartTime = 0;
    return kart;
  });
  const race = {
    kind: "sata-cloud-race",
    version: 1,
    seed,
    rng: new Rng(seed),
    track,
    karts,
    laps: options.laps ?? 3,
    difficulty: getDifficulty(options.difficulty || "normal").id,
    itemsEnabled: options.itemsEnabled ?? true,
    itemOptions: options.itemOptions || {},
    itemBoxRespawn: options.itemBoxRespawn ?? 6,
    phase: options.skipCountdown ? "racing" : "countdown",
    countdown: options.skipCountdown ? 0 : (options.countdown ?? 3.2),
    countdownStep: null,
    time: 0,
    tick: 0,
    fixedDt: options.fixedDt ?? 1 / 60,
    accumulator: 0,
    events: [],
    puddles: [],
    projectiles: [],
    particles: new ParticleSystem({ seed: seed ^ 0x9e37, enabled: options.particles ?? true }),
    particleAccumulators: new Map(),
    results: null,
    winner: null,
    finishOrder: [],
    playerKartId: options.playerKartId || (karts.find((k) => !k.isAI)?.id ?? karts[0]?.id),
    ghostRecorder: options.recordGhost === false ? null : new GhostRecorder({
      kartId: options.playerKartId || karts[0]?.id, trackId: track.id,
    }),
    ghostPlayer: options.ghost ? new GhostPlayer(options.ghost) : null,
    stats: {
      overtakes: 0, itemBoxesTaken: 0, puddleHits: 0, cometHits: 0,
      driftBoosts: 0, bumps: 0, fastestLap: null, fastestLapKartId: null,
    },
    previousPositions: new Map(karts.map((k) => [k.id, k.position])),
  };
  for (const kart of karts) if (kart.isAI) ensureAIState(kart, seed);
  updatePositions(race, true);
  if (race.ghostRecorder) {
    const hero = race.karts.find((k) => k.id === race.playerKartId) || race.karts[0];
    if (hero) race.ghostRecorder.record(0, hero, true);
  }
  return race;
}
export function getKart(race, kartId) {
  return race.karts.find((k) => k.id === kartId) || null;
}
export function leaderOf(race) {
  return race.karts.reduce((best, k) => (k.totalProgress > best.totalProgress ? k : best), race.karts[0]);
}
export function sortedByPosition(race) {
  return race.karts.slice().sort(compareKartsForPosition);
}
export function compareKartsForPosition(a, b) {
  if (a.finished && b.finished) return (a.finishTime ?? 0) - (b.finishTime ?? 0);
  if (a.finished) return -1;
  if (b.finished) return 1;
  return b.totalProgress - a.totalProgress;
}
export function updatePositions(race, silent = false) {
  const sorted = sortedByPosition(race);
  const leader = sorted[0];
  sorted.forEach((kart, i) => {
    const prev = race.previousPositions.get(kart.id);
    kart.position = i + 1;
    kart.gapToLeader = leader ? leader.totalProgress - kart.totalProgress : 0;
    kart.gapAhead = i === 0 ? 0 : sorted[i - 1].totalProgress - kart.totalProgress;
    if (!silent && prev !== undefined && kart.position < prev && race.phase === "racing" && race.time > 2) {
      const gained = prev - kart.position;
      kart.statsRace.overtakes += gained;
      race.stats.overtakes += gained;
      race.events.push({ type: "overtake", kartId: kart.id, from: prev, to: kart.position, time: race.time });
    }
    race.previousPositions.set(kart.id, kart.position);
  });
  return sorted;
}
function updateKartProgress(race, kart, dt) {
  const near = nearestOnTrack(race.track, kart, kart.nearestIndex);
  kart.nearestIndex = near.index;
  const prevS = kart.s;
  const prevTotal = kart.totalProgress;
  const delta = progressDelta(race.track, prevS, near.s);
  const plausible = clamp(delta, -Math.max(4, Math.abs(kart.speed) * dt * 2.4 + 2), Math.max(4, Math.abs(kart.speed) * dt * 2.4 + 2));
  kart.s = near.s;
  kart.lateral = near.lateral;
  if (!kart.finished) kart.totalProgress += plausible;
  kart.wrongWay = plausible < -0.02 && Math.abs(kart.speed) > 7 && kart.totalProgress > 30;
  kart.wrongWayTimer = kart.wrongWay ? kart.wrongWayTimer + dt : 0;
  const crossings = crossedCheckpoint(race.track, prevTotal, kart.totalProgress);
  for (const crossing of crossings) {
    kart.checkpointIndex = crossing.checkpointIndex;
    kart.statsRace.checkpointsHit++;
    race.events.push({
      type: "checkpoint", kartId: kart.id,
      checkpointIndex: crossing.checkpointIndex, time: race.time,
    });
    if (crossing.lapBoundary && kart.totalProgress > 10) {
      completeLap(race, kart);
    }
  }
  const sector = sectorIndexAt(race.track, kart.s);
  if (sector !== kart.currentSector && race.phase === "racing" && kart.totalProgress > 5) {
    const sectorTime = race.time - kart.sectorStartTime;
    if (sectorTime > 1 && sectorTime < 120) kart.sectorTimes.push(sectorTime);
    kart.currentSector = sector;
    kart.sectorStartTime = race.time;
  }
  return near;
}
function completeLap(race, kart) {
  const completedLap = Math.floor(kart.totalProgress / race.track.length);
  const lapTime = race.time - kart.lapStartTime;
  if (completedLap >= 1 && lapTime > 4) {
    kart.lapTimes.push(lapTime);
    if (kart.bestLap === null || lapTime < kart.bestLap) kart.bestLap = lapTime;
    if (race.stats.fastestLap === null || lapTime < race.stats.fastestLap) {
      race.stats.fastestLap = lapTime;
      race.stats.fastestLapKartId = kart.id;
    }
    race.events.push({
      type: "lap-complete", kartId: kart.id, lap: completedLap,
      lapTime, time: race.time, position: kart.position,
    });
    if (race.particles) {
      const hero = kart.id === race.playerKartId;
      if (hero) race.particles.confetti(kart.x, kart.y, completedLap >= race.laps ? 60 : 18);
    }
  }
  kart.lapStartTime = race.time;
  kart.lap = Math.min(race.laps, completedLap + 1);
  if (completedLap >= race.laps && !kart.finished) {
    kart.finished = true;
    kart.finishTime = race.time;
    kart.finishPosition = race.finishOrder.length + 1;
    race.finishOrder.push(kart.id);
    race.events.push({
      type: "finish", kartId: kart.id, position: kart.finishPosition,
      finishTime: race.time, time: race.time,
    });
    if (race.particles) race.particles.confetti(kart.x, kart.y, 50);
  }
}
function handleKartEvents(race, kart, events) {
  for (const event of events) {
    race.events.push({ ...event, time: race.time });
    if (event.type === "drift-boost") race.stats.driftBoosts++;
    if (event.type === "bump") race.stats.bumps++;
    if (event.type === "boost-pad" && race.particles) {
      race.particles.burst("boost-puff", kart.x, kart.y, 8, { color: "#ffe8cc" });
    }
  }
}
export function stepRace(race, inputsById = {}, dt = race.fixedDt) {
  if (dt <= 0) return race;
  const maxStep = 1 / 30;
  if (dt > maxStep) {
    let remaining = dt;
    while (remaining > 0) {
      const chunk = Math.min(maxStep, remaining);
      stepRace(race, inputsById, chunk);
      remaining -= chunk;
    }
    return race;
  }
  race.tick++;
  if (race.phase === "countdown") {
    const before = Math.ceil(race.countdown);
    race.countdown -= dt;
    const after = Math.ceil(Math.max(0, race.countdown));
    if (after !== before && after >= 0) {
      race.events.push({ type: "countdown", value: after, time: race.time });
    }
    if (race.countdown <= 0) {
      race.phase = "racing";
      race.countdown = 0;
      race.events.push({ type: "go", time: race.time });
      for (const kart of race.karts) {
        kart.lapStartTime = race.time;
        kart.sectorStartTime = race.time;
      }
    }
    race.particles.update(dt);
    return race;
  }
  if (race.phase === "finished") {
    race.particles.update(dt);
    return race;
  }
  race.time += dt;
  updateItemBoxes(race.track, dt);
  for (const kart of race.karts) {
    kart.rubberBandFactor = kart.isAI ? rubberBandFactor(kart, race, race.difficulty) : 1;
  }
  const inputs = new Map();
  for (const kart of race.karts) {
    let input;
    if (kart.finished) {
      input = kart.isAI
        ? computeAIInput(kart, race, dt)
        : { steer: 0, throttle: 0.3, brake: 0, drift: false, useItem: false };
    } else if (kart.isAI) {
      input = computeAIInput(kart, race, dt);
    } else {
      input = inputsById[kart.id] || inputsById.player || { steer: 0, throttle: 0, brake: 0, drift: false, useItem: false };
    }
    inputs.set(kart.id, input);
    if (input.useItem && race.itemsEnabled && !kart.finished) {
      const beforeItem = kart.item;
      const used = useItem(kart, race, { backwards: !!input.lookBack });
      if (used && race.particles) {
        if (beforeItem === "cloud-shield") race.particles.shieldPop(kart);
        if (beforeItem === "star-sprinkle") race.particles.burst("star-sparkle", kart.x, kart.y, 18, { color: "#ffd43b" });
      }
    }
  }
  for (const kart of race.karts) {
    const nearBefore = nearestOnTrack(race.track, kart, kart.nearestIndex);
    const surface = surfaceAt(race.track, kart, nearBefore);
    const speedFactor = kart.isAI
      ? getDifficulty(race.difficulty).aiSpeedFactor
        * (kart.aiState ? kart.aiState.personality.topSpeedFactor : 1)
      : 1;
    const events = stepKart(kart, inputs.get(kart.id), dt, { surface, speedFactor });
    handleKartEvents(race, kart, events);
    const nearAfter = updateKartProgress(race, kart, dt);
    if (applyBarrier(kart, race.track, nearAfter)) {
      race.events.push({ type: "barrier", kartId: kart.id, time: race.time });
      const nearFixed = nearestOnTrack(race.track, kart, kart.nearestIndex);
      kart.s = nearFixed.s;
      kart.lateral = nearFixed.lateral;
      kart.nearestIndex = nearFixed.index;
    }
    const granted = updateItemRoulette(kart, dt);
    if (granted) race.events.push({ type: "item-granted", kartId: kart.id, itemId: granted, time: race.time });
    const pickup = itemBoxPickupCheck(race, kart);
    if (pickup) {
      race.stats.itemBoxesTaken++;
      if (race.particles) race.particles.itemPickup(kart.x, kart.y);
    }
    kart.currentLapTime = race.time - kart.lapStartTime;
    const acc = emitKartParticles(race.particles, kart, dt, race.particleAccumulators.get(kart.id) || 0);
    race.particleAccumulators.set(kart.id, acc);
  }
  const collisionEvents = [];
  collideAllKarts(race.karts, collisionEvents);
  handleKartEvents(race, race.karts[0], collisionEvents);
  for (const event of updatePuddles(race, dt)) {
    race.events.push({ ...event, time: race.time });
    if (event.type === "puddle-hit") {
      race.stats.puddleHits++;
      const kart = getKart(race, event.kartId);
      if (kart && race.particles) race.particles.splash(kart.x, kart.y);
    }
  }
  for (const event of updateProjectiles(race, dt)) {
    race.events.push({ ...event, time: race.time });
    if (event.type === "comet-hit") race.stats.cometHits++;
  }
  updatePositions(race);
  if (race.ghostRecorder) {
    const hero = getKart(race, race.playerKartId) || race.karts[0];
    if (hero) race.ghostRecorder.maybeRecord(race.time, hero, dt);
  }
  race.particles.update(dt);
  if (race.karts.every((k) => k.finished)) {
    race.phase = "finished";
    race.results = buildResults(race);
    race.winner = race.results[0] || null;
    race.events.push({ type: "race-finished", time: race.time, winnerId: race.winner?.kartId });
  }
  return race;
}
export function advanceRace(race, inputsById, elapsed) {
  race.accumulator += elapsed;
  const dt = race.fixedDt;
  let steps = 0;
  const maxSteps = 600;
  while (race.accumulator >= dt && steps < maxSteps) {
    stepRace(race, inputsById, dt);
    race.accumulator -= dt;
    steps++;
  }
  if (steps >= maxSteps) race.accumulator = 0;
  return steps;
}
export function buildResults(race) {
  const sorted = sortedByPosition(race);
  const winnerTime = sorted.find((k) => k.finishTime !== null)?.finishTime ?? null;
  return sorted.map((kart, i) => ({
    position: i + 1,
    kartId: kart.id,
    name: kart.name,
    isAI: kart.isAI,
    personalityId: kart.personalityId,
    color: kart.color,
    finished: kart.finished,
    finishTime: kart.finishTime,
    finishTimeText: kart.finishTime !== null ? formatTime(kart.finishTime) : "DNF",
    gapToWinner: kart.finishTime !== null && winnerTime !== null ? kart.finishTime - winnerTime : null,
    bestLap: kart.bestLap,
    bestLapText: kart.bestLap !== null ? formatTime(kart.bestLap) : "--:--.---",
    lapTimes: kart.lapTimes.slice(),
    totalProgress: kart.totalProgress,
    stats: { ...kart.statsRace },
  }));
}
export function raceStandingsText(race) {
  return sortedByPosition(race).map((kart) => {
    const lap = kart.finished ? "FIN" : `L${Math.min(kart.lap, race.laps)}/${race.laps}`;
    return `${kart.position}. ${kart.name} ${lap} ${formatTime(kart.finishTime ?? race.time)}`;
  });
}
export function simulateBotRace(options = {}) {
  const race = createRace({
    ...options,
    skipCountdown: true,
    humanIndex: -1,
    racers: options.racers || defaultRacerLineup(options.racerCount ?? 8),
  });
  const maxTime = options.maxTime ?? 420;
  const dt = options.dt ?? 1 / 60;
  let steps = 0;
  while (race.phase !== "finished" && race.time < maxTime) {
    stepRace(race, {}, dt);
    steps++;
  }
  const results = buildResults(race);
  return {
    race,
    results,
    finished: race.phase === "finished",
    duration: race.time,
    steps,
    winner: results[0] || null,
    allFinished: race.karts.every((k) => k.finished),
    track: { id: race.track.id, name: race.track.name, length: race.track.length },
    stats: { ...race.stats },
  };
}
export function respawnKart(race, kartId) {
  const kart = getKart(race, kartId);
  if (!kart) return null;
  const frame = race.track.spline.frameAtDistance(kart.s, 0);
  kart.x = frame.x;
  kart.y = frame.y;
  kart.heading = frame.angle;
  kart.vx = 0;
  kart.vy = 0;
  kart.speed = 0;
  kart.spinTimer = 0;
  kart.invulnerableTimer = 1.2;
  kart.nearestIndex = frame.index;
  race.events.push({ type: "respawn", kartId: kart.id, time: race.time });
  return kart;
}
export function raceProgressSummary(race) {
  const leader = leaderOf(race);
  return {
    phase: race.phase,
    time: race.time,
    timeText: formatTime(race.time),
    laps: race.laps,
    leaderId: leader?.id,
    leaderLap: leader ? Math.min(leader.lap, race.laps) : 1,
    finishedCount: race.karts.filter((k) => k.finished).length,
    racerCount: race.karts.length,
    trackName: race.track.name,
    events: race.events.length,
  };
}
export function drainEvents(race) {
  const events = race.events;
  race.events = [];
  return events;
}
export function peekEvents(race, type = null) {
  return type ? race.events.filter((e) => e.type === type) : race.events.slice();
}
export { mod };
