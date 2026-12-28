import { tackleStats } from './tackle.mjs';
import { clamp, roundTo } from './rng.mjs';
export const FIGHT_MOVES = ['reel', 'hold', 'give', 'left', 'right', 'lift'];
export function startFight(state, fish, cast, hook) {
  const stats = tackleStats(state);
  const profile = fish.fightProfile;
  return {
    fishUid: fish.uid,
    distance: roundTo(clamp(cast.distance * 0.75, 4, 42), 2),
    maxDistance: roundTo(stats.castRange + 14, 2),
    tension: roundTo(clamp(9 + profile.power * 1.8 - hook.quality * 6, 3, 55), 2),
    stamina: roundTo(profile.stamina * 10, 2),
    maxStamina: roundTo(profile.stamina * 10, 2),
    direction: 0,
    directionTicks: 0,
    tick: 0,
    hookQuality: hook.quality,
    hookGrade: hook.grade,
    dangerTicks: 0,
    slackTicks: 0,
    jumps: 0,
    dives: 0,
    perfectSteers: 0,
    log: [`ryba bierze! ${fish.name}, napięcie rośnie`],
    status: 'fighting',
  };
}
export function tensionZone(tension, lineStrength) {
  const ratio = tension / Math.max(1, lineStrength);
  if (ratio < 0.3) return 'slack';
  if (ratio < 0.62) return 'safe';
  if (ratio < 0.85) return 'tense';
  if (ratio < 1) return 'danger';
  return 'snap';
}
export function fightAdvice(fight, stats) {
  const zone = tensionZone(fight.tension, stats.lineStrength);
  if (zone === 'danger') return 'give';
  if (zone === 'slack') return 'reel';
  if (fight.direction === -1) return 'right';
  if (fight.direction === 1) return 'left';
  if (fight.stamina / fight.maxStamina < 0.3) return 'reel';
  return fight.tension > stats.lineStrength * 0.68 ? 'hold' : 'reel';
}
function chooseDirection(fight, profile, rng) {
  fight.directionTicks -= 1;
  if (fight.directionTicks > 0) return;
  const erratic = profile.erratic / 10;
  const roll = rng.next();
  if (roll < 0.28 + erratic * 0.18) fight.direction = -1;
  else if (roll < 0.56 + erratic * 0.18) fight.direction = 1;
  else fight.direction = 0;
  fight.directionTicks = rng.int(2, Math.max(3, 7 - Math.floor(profile.erratic / 2)));
}
export function stepFight(state, fight, fish, move, rng) {
  if (fight.status !== 'fighting') return { fight, event: fight.status };
  if (!FIGHT_MOVES.includes(move)) throw new Error(`unknown fight move ${move}`);
  const stats = tackleStats(state);
  const profile = fish.fightProfile;
  fight.tick += 1;
  chooseDirection(fight, profile, rng);
  const staminaRatio = fight.stamina / Math.max(1, fight.maxStamina);
  const fishPull = profile.power * (0.35 + staminaRatio * 0.85)
    * (0.8 + profile.speed * 0.045);
  const events = [];
  let tensionDelta = fishPull * 0.34;
  let distanceDelta = fishPull * 0.045;
  let staminaDelta = -profile.power * 0.22;
  if (move === 'reel') {
    const reelPower = stats.power * (0.55 + stats.control * 0.07);
    distanceDelta -= reelPower * (staminaRatio > 0.75 ? 0.55 : 1);
    tensionDelta += 1.1 + profile.power * 0.28 - stats.control * 0.16;
    staminaDelta -= reelPower * 1.05;
  } else if (move === 'hold') {
    tensionDelta += 0.1 - stats.control * 0.14;
    distanceDelta -= stats.power * 0.06;
    staminaDelta -= 1.1;
  } else if (move === 'give') {
    tensionDelta -= 8 + stats.stretch * 7;
    distanceDelta += 0.65 + profile.speed * 0.045;
    staminaDelta += 0.35;
  } else if (move === 'left' || move === 'right') {
    const wanted = fight.direction === -1 ? 'right' : fight.direction === 1 ? 'left' : null;
    if (wanted === move) {
      tensionDelta -= 4.5 + stats.control * 0.4;
      distanceDelta -= stats.power * 0.12;
      staminaDelta -= 2;
      fight.perfectSteers += 1;
      events.push('dobre prowadzenie wędki');
    } else if (wanted) {
      tensionDelta += 4.5;
      events.push('ryba ciągnie w druga stronę!');
    } else {
      tensionDelta -= 1.5;
    }
  } else if (move === 'lift') {
    if (staminaRatio < 0.35) {
      distanceDelta -= stats.power * 0.3;
      tensionDelta += 5;
      events.push('podnosisz rybę ku powierzchni');
    } else {
      tensionDelta += 10;
      events.push('za wcześnie na podnoszenie!');
    }
    staminaDelta -= 1.1;
  }
  if (rng.chance(profile.jumpChance * staminaRatio)) {
    fight.jumps += 1;
    tensionDelta += rng.range(-4, 6);
    events.push('ryba wyskakuje jak jelonek!');
  }
  if (rng.chance(profile.diveChance * staminaRatio)) {
    fight.dives += 1;
    distanceDelta += rng.range(0.3, 0.9);
    tensionDelta += rng.range(1, 4);
    events.push('ryba nurkuje w głębina');
  }
  const stretchAbsorb = stats.stretch * clamp(tensionDelta, 0, 20) * 0.22;
  fight.tension = roundTo(clamp(fight.tension + tensionDelta - stretchAbsorb, 0, 160), 2);
  fight.distance = roundTo(clamp(fight.distance + distanceDelta, 0, fight.maxDistance + 20), 2);
  fight.stamina = roundTo(clamp(fight.stamina + staminaDelta, 0, fight.maxStamina), 2);
  const zone = tensionZone(fight.tension, stats.lineStrength);
  if (zone === 'danger' || zone === 'snap') fight.dangerTicks += 1;
  else fight.dangerTicks = Math.max(0, fight.dangerTicks - 1);
  if (zone === 'slack') fight.slackTicks += 1;
  else fight.slackTicks = 0;
  let status = 'fighting';
  if (fight.tension >= stats.lineStrength * 1.25
    || (fight.tension >= stats.lineStrength && fight.dangerTicks >= 3
      && rng.chance(0.3 + fight.dangerTicks * 0.12))) {
    status = 'snapped';
  } else if (fight.distance >= fight.maxDistance) {
    status = 'escaped';
  } else if (fight.slackTicks >= 5 && rng.chance(0.4)) {
    status = 'shook-off';
  } else if (fight.distance <= 0.6 || (fight.stamina <= 0 && fight.distance <= 3.2)) {
    status = 'caught';
  } else if (fight.tick > 240) {
    status = 'escaped';
    events.push('ryba zmęczyła wędkarza, nie odwrotnie');
  }
  fight.status = status;
  const line = describeFightTick(fight, move, zone, events);
  fight.log.push(line);
  if (fight.log.length > 80) fight.log.splice(0, fight.log.length - 80);
  return { fight, event: status, zone, events, line };
}
export function describeFightTick(fight, move, zone, events = []) {
  const dir = fight.direction === -1 ? '<-' : fight.direction === 1 ? '->' : '--';
  const base = `t${fight.tick} ${move} ${dir} dystans ${fight.distance} m, `
    + `napięcie ${Math.round(fight.tension)} (${zone}), `
    + `siły ryby ${Math.round((fight.stamina / fight.maxStamina) * 100)}%`;
  return events.length ? `${base}; ${events.join('; ')}` : base;
}
export function fightScore(fight) {
  if (!fight) return 0;
  const speedBonus = Math.max(0, 60 - fight.tick);
  const steerBonus = fight.perfectSteers * 8;
  const dangerPenalty = fight.dangerTicks * 4;
  const caughtBonus = fight.status === 'caught' ? 100 : 0;
  return Math.max(0, Math.round(caughtBonus + speedBonus + steerBonus - dangerPenalty));
}
export function simulateFight(state, fish, cast, hook, moves, rng) {
  const fight = startFight(state, fish, cast, hook);
  let i = 0;
  while (fight.status === 'fighting' && i < 300) {
    const move = typeof moves === 'function'
      ? moves(fight, tackleStats(state))
      : moves[i % moves.length];
    stepFight(state, fight, fish, move, rng);
    i += 1;
  }
  return fight;
}
export function optimalMove(fight, stats) {
  return fightAdvice(fight, stats);
}
