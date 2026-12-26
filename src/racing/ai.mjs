import { Rng, clamp, lerp, wrapAngle } from "./rng.mjs";
import { racingLinePoint, targetSpeedForCurvature } from "./track.mjs";
import { dist } from "./vec.mjs";
export const PERSONALITIES = {
  balanced: {
    id: "balanced", name: "Balanced", skill: 0.82, aggression: 0.45,
    driftiness: 0.55, itemSkill: 0.7, mistakeRate: 0.012,
    preferredOffset: 0, reaction: 0.16, topSpeedFactor: 0.985,
    description: "Steady and sensible. Rarely panics.",
  },
  speedy: {
    id: "speedy", name: "Speedy", skill: 0.9, aggression: 0.75,
    driftiness: 0.7, itemSkill: 0.8, mistakeRate: 0.02,
    preferredOffset: 1.5, reaction: 0.1, topSpeedFactor: 1.015,
    description: "Fast everywhere, brakes late, grins doing it.",
  },
  cautious: {
    id: "cautious", name: "Cautious", skill: 0.78, aggression: 0.2,
    driftiness: 0.3, itemSkill: 0.65, mistakeRate: 0.005,
    preferredOffset: -1, reaction: 0.2, topSpeedFactor: 0.96,
    description: "Clean lines, early braking, almost never spins.",
  },
  drifty: {
    id: "drifty", name: "Drifty", skill: 0.86, aggression: 0.55,
    driftiness: 0.98, itemSkill: 0.6, mistakeRate: 0.018,
    preferredOffset: 2.2, reaction: 0.12, topSpeedFactor: 0.99,
    description: "Sideways is a lifestyle. Mini-boosts constantly.",
  },
  aggressive: {
    id: "aggressive", name: "Aggressive", skill: 0.84, aggression: 0.98,
    driftiness: 0.6, itemSkill: 0.92, mistakeRate: 0.024,
    preferredOffset: 0, reaction: 0.09, topSpeedFactor: 1.0,
    description: "Bumps, comets, and puddles in exactly your line.",
  },
  dreamy: {
    id: "dreamy", name: "Dreamy", skill: 0.7, aggression: 0.15,
    driftiness: 0.65, itemSkill: 0.5, mistakeRate: 0.04,
    preferredOffset: 3.4, reaction: 0.34, topSpeedFactor: 0.95,
    description: "Stares at clouds mid-corner, then somehow finds a shortcut of the heart.",
  },
  sleepy: {
    id: "sleepy", name: "Sleepy", skill: 0.66, aggression: 0.1,
    driftiness: 0.4, itemSkill: 0.45, mistakeRate: 0.05,
    preferredOffset: -2.6, reaction: 0.42, topSpeedFactor: 0.93,
    description: "Half asleep. The other half is surprisingly quick.",
  },
  cheerful: {
    id: "cheerful", name: "Cheerful", skill: 0.8, aggression: 0.4,
    driftiness: 0.75, itemSkill: 0.75, mistakeRate: 0.015,
    preferredOffset: -1.8, reaction: 0.14, topSpeedFactor: 0.98,
    description: "Waves at the crowd, still takes the apex.",
  },
  rival: {
    id: "rival", name: "Rival", skill: 0.97, aggression: 0.85,
    driftiness: 0.85, itemSkill: 0.95, mistakeRate: 0.006,
    preferredOffset: 0, reaction: 0.07, topSpeedFactor: 1.03,
    description: "The one to beat. No free wins here.",
  },
  rookie: {
    id: "rookie", name: "Rookie", skill: 0.55, aggression: 0.3,
    driftiness: 0.25, itemSkill: 0.35, mistakeRate: 0.07,
    preferredOffset: 0, reaction: 0.38, topSpeedFactor: 0.9,
    description: "Learning. Enthusiastic steering, generous braking.",
  },
};
export function getPersonality(id) {
  return PERSONALITIES[id] || PERSONALITIES.balanced;
}
export const DIFFICULTIES = {
  cozy: {
    id: "cozy", name: "Cozy", aiSpeedFactor: 0.9, rubberBand: 0.55,
    mistakeScale: 1.5, itemFrequency: 0.85, description: "A gentle afternoon race.",
  },
  normal: {
    id: "normal", name: "Normal", aiSpeedFactor: 0.97, rubberBand: 0.8,
    mistakeScale: 1.0, itemFrequency: 1.0, description: "Fair and friendly, still a race.",
  },
  spicy: {
    id: "spicy", name: "Spicy", aiSpeedFactor: 1.03, rubberBand: 0.65,
    mistakeScale: 0.65, itemFrequency: 1.1, description: "The rivals mean business.",
  },
  dream: {
    id: "dream", name: "Dream", aiSpeedFactor: 1.08, rubberBand: 0.4,
    mistakeScale: 0.4, itemFrequency: 1.2, description: "Beat the clouds themselves.",
  },
};
export function getDifficulty(id) {
  return DIFFICULTIES[id] || DIFFICULTIES.normal;
}
export function createAIState(kart, seed = 1) {
  const personality = getPersonality(kart.personalityId);
  return {
    personality,
    rng: new Rng(seed),
    steerSmooth: 0,
    throttleSmooth: 0,
    mistakeTimer: 0,
    mistakeSteer: 0,
    wanderPhase: (seed % 628) / 100,
    itemCooldown: 0,
    driftCooldown: 0,
    stuckTimer: 0,
    reverseTimer: 0,
    lastProgress: kart.totalProgress || 0,
    targetOffset: personality.preferredOffset,
    offsetTimer: 0,
    decisions: 0,
  };
}
export function ensureAIState(kart, raceSeed = 1) {
  if (!kart.aiState) {
    let hash = raceSeed >>> 0;
    for (const ch of String(kart.id)) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) >>> 0;
    kart.aiState = createAIState(kart, hash || 7);
  }
  return kart.aiState;
}
export function rubberBandFactor(kart, race, difficulty) {
  const diff = typeof difficulty === "string" ? getDifficulty(difficulty) : difficulty || getDifficulty(race?.difficulty);
  if (!race || race.karts.length < 2) return 1;
  const leader = race.karts.reduce((best, k) => (k.totalProgress > best.totalProgress ? k : best), race.karts[0]);
  const gap = leader.totalProgress - kart.totalProgress;
  const strength = diff.rubberBand;
  let factor = 1;
  if (gap > 25) factor += clamp((gap - 25) / 420, 0, 0.085) * strength;
  if (kart === leader) {
    const second = race.karts
      .filter((k) => k !== leader)
      .reduce((best, k) => Math.max(best, k.totalProgress), -Infinity);
    const leadGap = leader.totalProgress - second;
    if (leadGap > 90) factor -= clamp((leadGap - 90) / 900, 0, 0.035) * strength;
  }
  return clamp(factor, 0.94, 1.1);
}
function avoidHazards(kart, race, desiredOffset, lookahead) {
  let offset = desiredOffset;
  let urgency = 0;
  for (const puddle of race.puddles || []) {
    const dx = puddle.x - kart.x;
    const dy = puddle.y - kart.y;
    const ahead = dx * Math.cos(kart.heading) + dy * Math.sin(kart.heading);
    if (ahead < 2 || ahead > lookahead + 16) continue;
    const side = -dx * Math.sin(kart.heading) + dy * Math.cos(kart.heading);
    if (Math.abs(side) < 7.5) {
      const dodge = side >= 0 ? -8.5 : 8.5;
      offset += dodge * clamp(1 - ahead / (lookahead + 20), 0.25, 1);
      urgency = Math.max(urgency, 1 - ahead / (lookahead + 20));
    }
  }
  for (const other of race.karts) {
    if (other === kart || other.finished) continue;
    const dx = other.x - kart.x;
    const dy = other.y - kart.y;
    const ahead = dx * Math.cos(kart.heading) + dy * Math.sin(kart.heading);
    if (ahead < 1 || ahead > 15) continue;
    const side = -dx * Math.sin(kart.heading) + dy * Math.cos(kart.heading);
    if (Math.abs(side) < 4.6) {
      const personality = getPersonality(kart.personalityId);
      if (personality.aggression > 0.8 && Math.abs(kart.speed) > Math.abs(other.speed) + 4) {
        offset += side * 0.25;
      } else {
        offset += (side >= 0 ? -5.5 : 5.5) * clamp(1 - ahead / 18, 0.2, 1);
      }
      urgency = Math.max(urgency, 0.5);
    }
  }
  const half = race.track.width / 2 - 2.8;
  return { offset: clamp(offset, -half, half), urgency };
}
function shouldUseItem(kart, race, state, dt) {
  if (!kart.item || kart.itemCount <= 0) return false;
  state.itemCooldown = Math.max(0, state.itemCooldown - dt);
  if (state.itemCooldown > 0) return false;
  const p = state.personality;
  const rng = state.rng;
  const track = race.track;
  const curvatureAhead = track.spline.curvatureAhead(kart.s, 55).maxAbs;
  const straight = curvatureAhead < 0.006;
  const racersAhead = race.karts.filter((k) => k !== kart && k.totalProgress > kart.totalProgress && k.totalProgress - kart.totalProgress < 70);
  const racersBehind = race.karts.filter((k) => k !== kart && kart.totalProgress > k.totalProgress && kart.totalProgress - k.totalProgress < 45);
  let want = false;
  switch (kart.item) {
    case "sata-boost":
    case "triple-sata":
    case "cloud-hop":
      want = straight || kart.surfaceId === "cloudfluff" || kart.position > race.karts.length * 0.6;
      if (kart.boostTimer > 0.25) want = false;
      break;
    case "star-sprinkle":
      want = racersAhead.length > 0 || kart.position > 2 || straight;
      if (kart.starTimer > 0) want = false;
      break;
    case "cloud-shield":
      want = kart.shieldCharges === 0 && (racersBehind.length > 0 || rng.chance(0.25 * p.itemSkill));
      break;
    case "sleepy-puddle":
    case "triple-puddle":
      want = racersBehind.length > 0 || curvatureAhead > 0.008 || rng.chance(0.12 * p.aggression);
      break;
    case "sugar-comet":
      want = racersAhead.length > 0 && straight;
      break;
    default:
      want = rng.chance(0.3);
  }
  if (want && rng.chance(clamp(0.25 + p.itemSkill * 0.75, 0, 1))) {
    state.itemCooldown = rng.range(0.7, 1.8) / Math.max(0.2, p.itemSkill);
    return true;
  }
  return false;
}
export function computeAIInput(kart, race, dt) {
  const state = ensureAIState(kart, race.seed);
  const p = state.personality;
  const difficulty = getDifficulty(race.difficulty);
  state.decisions++;
  if (kart.finished) {
    return { steer: 0, throttle: 0.35, brake: 0, drift: false, useItem: false, autopilot: true };
  }
  if (kart.spinTimer > 0 || kart.stunTimer > 0) {
    return { steer: 0, throttle: 0, brake: 0, drift: false, useItem: false };
  }
  state.offsetTimer -= dt;
  if (state.offsetTimer <= 0) {
    state.offsetTimer = state.rng.range(2.2, 5.5);
    const spread = (1 - p.skill) * 7 + Math.abs(p.preferredOffset);
    state.targetOffset = clamp(p.preferredOffset + state.rng.range(-spread, spread) * 0.55, -9, 9);
  }
  state.wanderPhase += dt * (0.5 + (1 - p.skill));
  const wander = Math.sin(state.wanderPhase) * (1 - p.skill) * 3.2;
  const speed = Math.abs(kart.speed);
  const lookahead = clamp(17 + speed * (0.52 + p.skill * 0.24), 18, 58);
  const avoidance = avoidHazards(kart, race, state.targetOffset + wander, lookahead);
  const target = racingLinePoint(race.track, kart.s + lookahead, avoidance.offset);
  const desiredHeading = Math.atan2(target.y - kart.y, target.x - kart.x);
  let headingError = wrapAngle(desiredHeading - kart.heading);
  state.mistakeTimer = Math.max(0, state.mistakeTimer - dt);
  const mistakeChance = p.mistakeRate * difficulty.mistakeScale * dt * 8;
  if (state.mistakeTimer <= 0 && state.rng.chance(mistakeChance)) {
    state.mistakeTimer = state.rng.range(0.25, 0.8);
    state.mistakeSteer = state.rng.range(-0.75, 0.75);
  }
  if (state.mistakeTimer > 0) headingError += state.mistakeSteer * 0.35;
  let steer = clamp(headingError * (2.15 + p.skill * 0.9), -1, 1);
  const reactionBlend = clamp(dt / Math.max(0.03, p.reaction), 0.08, 1);
  state.steerSmooth = lerp(state.steerSmooth, steer, reactionBlend);
  steer = clamp(state.steerSmooth, -1, 1);
  const curveInfo = race.track.spline.curvatureAhead(kart.s + 6, 62);
  const baseTop = kart.stats.topSpeed * difficulty.aiSpeedFactor * p.topSpeedFactor;
  let targetSpeed = targetSpeedForCurvature(curveInfo.maxAbs, baseTop);
  targetSpeed *= lerp(0.86, 1.04, p.skill);
  if (Math.abs(headingError) > 0.85) targetSpeed = Math.min(targetSpeed, 24);
  else if (Math.abs(headingError) > 0.5) targetSpeed = Math.min(targetSpeed, 34);
  if (kart.boostTimer > 0 || kart.starTimer > 0) targetSpeed += 18;
  if (kart.surfaceId === "cloudfluff") targetSpeed = Math.max(targetSpeed, 30);
  let throttle = 0;
  let brake = 0;
  if (kart.speed < targetSpeed - 1.2) throttle = 1;
  else if (kart.speed > targetSpeed + 5.5) brake = clamp((kart.speed - targetSpeed) / 22, 0.25, 1);
  else throttle = 0.55;
  state.throttleSmooth = lerp(state.throttleSmooth, throttle, clamp(dt * 6, 0, 1));
  throttle = state.throttleSmooth;
  state.driftCooldown = Math.max(0, state.driftCooldown - dt);
  let drift = false;
  const turnDirection = Math.sign(curveInfo.signedAtMax) || 1;
  const sharpTurn = curveInfo.maxAbs > 0.011 && speed > 31;
  if (kart.drift.active) {
    const headingAgrees = Math.sign(headingError || kart.drift.direction) === kart.drift.direction
      || Math.abs(headingError) < 0.65;
    drift = kart.drift.charge < 0.62 && kart.drift.time < 1.25 && speed > 20 && headingAgrees;
    if (drift) steer = kart.drift.direction * clamp(Math.abs(steer), 0.48, 0.68);
    if (!drift) state.driftCooldown = state.rng.range(2.5, 5.5);
  } else if (sharpTurn && state.driftCooldown <= 0 && p.driftiness > 0.5) {
    drift = state.rng.chance(clamp(p.driftiness * dt * 4.5, 0, 0.9));
    if (drift) steer = turnDirection * clamp(Math.max(Math.abs(steer), 0.55), 0, 1);
  }
  const progressRate = (kart.totalProgress - state.lastProgress) / Math.max(dt, 0.001);
  state.lastProgress = kart.totalProgress;
  if (race.phase === "racing" && race.time > 4 && progressRate < 1.2 && Math.abs(kart.speed) < 5) {
    state.stuckTimer += dt;
  } else {
    state.stuckTimer = Math.max(0, state.stuckTimer - dt * 2);
  }
  if (state.stuckTimer > 1.15 && state.reverseTimer <= 0) {
    state.reverseTimer = 0.85;
    state.stuckTimer = 0;
  }
  if (state.reverseTimer > 0) {
    state.reverseTimer -= dt;
    return {
      steer: clamp(-steer, -1, 1), throttle: 0, brake: 1,
      drift: false, useItem: false, reversing: true,
    };
  }
  const useItem = race.itemsEnabled ? shouldUseItem(kart, race, state, dt) : false;
  return {
    steer, throttle, brake, drift, useItem,
    targetSpeed, lookahead, headingError,
    targetPoint: { x: target.x, y: target.y },
  };
}
export function aiDebugInfo(kart, race) {
  const state = ensureAIState(kart, race.seed);
  return {
    kartId: kart.id,
    personality: state.personality.id,
    decisions: state.decisions,
    targetOffset: state.targetOffset,
    stuckTimer: state.stuckTimer,
    mistakeTimer: state.mistakeTimer,
    rubberBandFactor: kart.rubberBandFactor,
    nearestRivalDistance: Math.min(
      ...race.karts.filter((k) => k !== kart).map((k) => dist(k, kart)),
      Infinity,
    ),
  };
}
export const DEFAULT_RACER_NAMES = [
  "Osaka", "Chiyo", "Sakaki", "Yomi", "Tomo", "Kagura",
  "Yukari", "Nyamo", "Kaori", "Kimura", "Maya", "Tadahiro",
];
export function defaultRacerLineup(count = 8, options = {}) {
  const personalities = ["dreamy", "cheerful", "cautious", "balanced", "speedy", "drifty", "sleepy", "aggressive", "balanced", "cautious", "rookie", "rival"];
  const bodies = ["sata-cruiser", "cloud-puff", "sleepy-sled", "melon-scooter", "star-wagon", "peach-buggy"];
  const colors = ["#ff6b9d", "#4dabf7", "#ffd43b", "#69db7c", "#b197fc", "#ffa94d", "#63e6be", "#f783ac", "#74c0fc", "#e599f7", "#a9e34b", "#ff8787"];
  const lineup = [];
  for (let i = 0; i < count; i++) {
    lineup.push({
      id: `racer-${i + 1}`,
      name: options.names?.[i] || DEFAULT_RACER_NAMES[i % DEFAULT_RACER_NAMES.length],
      isAI: options.humanIndex === i ? false : true,
      personalityId: options.personalities?.[i] || personalities[i % personalities.length],
      bodyId: bodies[i % bodies.length],
      color: colors[i % colors.length],
    });
  }
  return lineup;
}
