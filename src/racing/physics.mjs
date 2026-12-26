import { clamp, lerp, wrapAngle } from "./rng.mjs";
import { dist } from "./vec.mjs";
export const KART_COLORS = [
  "#ff6b9d", "#4dabf7", "#ffd43b", "#69db7c",
  "#b197fc", "#ffa94d", "#63e6be", "#f783ac",
  "#74c0fc", "#e599f7", "#a9e34b", "#ff8787",
];
export const KART_BODIES = [
  { id: "sata-cruiser", name: "Sata Cruiser", topSpeed: 64, accel: 34, handling: 1.0, weight: 1.0, drift: 1.0, miniBoost: 1.0 },
  { id: "cloud-puff", name: "Cloud Puff", topSpeed: 61, accel: 38, handling: 1.14, weight: 0.82, drift: 1.12, miniBoost: 0.95 },
  { id: "sleepy-sled", name: "Sleepy Sled", topSpeed: 66, accel: 30, handling: 0.9, weight: 1.18, drift: 0.92, miniBoost: 1.1 },
  { id: "melon-scooter", name: "Melon Scooter", topSpeed: 63, accel: 36, handling: 1.06, weight: 0.92, drift: 1.2, miniBoost: 1.05 },
  { id: "star-wagon", name: "Star Wagon", topSpeed: 65, accel: 32, handling: 0.96, weight: 1.08, drift: 0.98, miniBoost: 1.15 },
  { id: "peach-buggy", name: "Peach Buggy", topSpeed: 62, accel: 35, handling: 1.1, weight: 0.9, drift: 1.08, miniBoost: 1.0 },
];
export function getKartBody(id) {
  return KART_BODIES.find((b) => b.id === id) || KART_BODIES[0];
}
let nextKartSerial = 1;
export function createKart(options = {}) {
  const body = typeof options.body === "object" && options.body ? options.body : getKartBody(options.bodyId);
  const stats = {
    topSpeed: options.topSpeed ?? body.topSpeed,
    accel: options.accel ?? body.accel,
    handling: options.handling ?? body.handling,
    weight: options.weight ?? body.weight,
    drift: options.driftStat ?? body.drift,
    miniBoost: options.miniBoost ?? body.miniBoost,
    brake: options.brake ?? 46,
    reverseSpeed: options.reverseSpeed ?? 14,
  };
  return {
    id: options.id ?? `kart-${nextKartSerial++}`,
    name: options.name || "Racer",
    isAI: options.isAI ?? true,
    personalityId: options.personalityId || "balanced",
    color: options.color || KART_COLORS[0],
    accentColor: options.accentColor || "#ffffff",
    bodyId: body.id,
    bodyName: body.name,
    stats,
    radius: options.radius ?? 2.6,
    x: options.x ?? 0,
    y: options.y ?? 0,
    heading: options.heading ?? 0,
    vx: 0,
    vy: 0,
    speed: 0,
    lateralSpeed: 0,
    steerVisual: 0,
    drift: { active: false, direction: 0, charge: 0, tier: 0, time: 0 },
    boostTimer: 0,
    boostPower: 0,
    boostSource: null,
    starTimer: 0,
    shieldCharges: 0,
    shieldTimer: 0,
    spinTimer: 0,
    spinDirection: 1,
    slipTimer: 0,
    stunTimer: 0,
    invulnerableTimer: 0,
    offroadTimer: 0,
    surfaceId: "road",
    item: null,
    itemCount: 0,
    itemRouletteTimer: 0,
    pendingItem: null,
    // race progress, filled by race.mjs
    gridSlot: options.gridSlot ?? 0,
    s: 0,
    lateral: 0,
    nearestIndex: -1,
    totalProgress: 0,
    lap: 1,
    checkpointIndex: 0,
    position: 1,
    finished: false,
    finishTime: null,
    finishPosition: null,
    lapStartTime: 0,
    currentLapTime: 0,
    lapTimes: [],
    sectorTimes: [],
    sectorStartTime: 0,
    currentSector: 0,
    bestLap: null,
    gapToLeader: 0,
    gapAhead: 0,
    rubberBandFactor: 1,
    wrongWay: false,
    wrongWayTimer: 0,
    respawnTimer: 0,
    statsRace: freshRaceStats(),
    aiState: null,
    lastInput: { steer: 0, throttle: 0, brake: 0, drift: false, useItem: false },
    visual: { bobPhase: Math.random ? 0 : 0, wheelSpin: 0, squash: 0, tilt: 0 },
  };
}
export function freshRaceStats() {
  return {
    topSpeedSeen: 0, driftTime: 0, driftBoosts: 0, boostsUsed: 0,
    itemsUsed: 0, itemsHit: 0, timesSpun: 0, bumps: 0,
    offroadTime: 0, overtakes: 0, checkpointsHit: 0,
    distanceTravelled: 0, starTime: 0, shieldBlocks: 0,
    puddlesDropped: 0, puddlesHit: 0, boostPadsHit: 0,
  };
}
export function placeKartOnGrid(kart, slot) {
  kart.x = slot.x;
  kart.y = slot.y;
  kart.heading = slot.heading;
  kart.vx = 0;
  kart.vy = 0;
  kart.speed = 0;
  kart.lateralSpeed = 0;
  kart.s = slot.s;
  kart.lateral = slot.offset;
  kart.totalProgress = -slot.backDistance;
  kart.gridSlot = slot.slot;
  kart.lap = 1;
  kart.finished = false;
  kart.finishTime = null;
  return kart;
}
export function forwardVector(kart) {
  return { x: Math.cos(kart.heading), y: Math.sin(kart.heading) };
}
export function rightVector(kart) {
  return { x: Math.cos(kart.heading + Math.PI / 2), y: Math.sin(kart.heading + Math.PI / 2) };
}
export function applyBoost(kart, duration, power = 1, source = "item") {
  kart.boostTimer = Math.max(kart.boostTimer, duration);
  kart.boostPower = Math.max(kart.boostPower, power);
  kart.boostSource = source;
  kart.statsRace.boostsUsed++;
  return kart;
}
export function applySpin(kart, duration = 1.15, direction = 1) {
  if (kart.starTimer > 0) return false;
  if (kart.shieldCharges > 0) {
    kart.shieldCharges--;
    kart.invulnerableTimer = Math.max(kart.invulnerableTimer, 0.8);
    kart.statsRace.shieldBlocks++;
    return false;
  }
  if (kart.invulnerableTimer > 0) return false;
  kart.spinTimer = Math.max(kart.spinTimer, duration);
  kart.spinDirection = direction >= 0 ? 1 : -1;
  kart.drift.active = false;
  kart.drift.charge = 0;
  kart.drift.tier = 0;
  kart.statsRace.timesSpun++;
  return true;
}
export function effectiveTopSpeed(kart, env = {}) {
  let top = kart.stats.topSpeed * (env.speedFactor ?? 1) * (kart.rubberBandFactor ?? 1);
  if (env.surface) top *= env.surface.maxSpeedFactor ?? 1;
  if (kart.boostTimer > 0) top += 17 * kart.boostPower;
  if (kart.starTimer > 0) top += 11;
  if (kart.spinTimer > 0) top = Math.min(top, 9);
  return top;
}
function decayTimers(kart, dt) {
  kart.boostTimer = Math.max(0, kart.boostTimer - dt);
  if (kart.boostTimer === 0) { kart.boostPower = 0; kart.boostSource = null; }
  kart.starTimer = Math.max(0, kart.starTimer - dt);
  if (kart.starTimer > 0) kart.statsRace.starTime += dt;
  kart.shieldTimer = Math.max(0, kart.shieldTimer - dt);
  if (kart.shieldTimer === 0 && kart.shieldCharges > 0 && kart.shieldTimerExpired !== true) {
    // shield charges persist until used or timer set explicitly; only expire when timer was armed
  }
  kart.spinTimer = Math.max(0, kart.spinTimer - dt);
  kart.slipTimer = Math.max(0, kart.slipTimer - dt);
  kart.stunTimer = Math.max(0, kart.stunTimer - dt);
  kart.invulnerableTimer = Math.max(0, kart.invulnerableTimer - dt);
  kart.itemRouletteTimer = Math.max(0, kart.itemRouletteTimer - dt);
}
export function normalizeInput(input = {}) {
  return {
    steer: clamp(input.steer ?? 0, -1, 1),
    throttle: clamp(input.throttle ?? 0, 0, 1),
    brake: clamp(input.brake ?? 0, 0, 1),
    drift: !!input.drift,
    useItem: !!input.useItem,
    lookBack: !!input.lookBack,
  };
}
export function stepKart(kart, rawInput, dt, env = {}) {
  const input = normalizeInput(rawInput);
  kart.lastInput = input;
  const events = [];
  if (dt <= 0) return events;
  decayTimers(kart, dt);
  const surface = env.surface || { grip: 1, drag: 0, maxSpeedFactor: 1, rumble: 0 };
  kart.surfaceId = surface.id || "road";
  if (surface.id === "cloudfluff" || surface.id === "barrier") {
    kart.offroadTimer += dt;
    kart.statsRace.offroadTime += dt;
  } else {
    kart.offroadTimer = Math.max(0, kart.offroadTimer - dt * 2);
  }
  const fwd = forwardVector(kart);
  const right = rightVector(kart);
  let forwardSpeed = kart.vx * fwd.x + kart.vy * fwd.y;
  let lateralSpeed = kart.vx * right.x + kart.vy * right.y;
  const spinning = kart.spinTimer > 0;
  const stunned = kart.stunTimer > 0;
  const controllable = !spinning && !stunned && !env.frozen;
  const topSpeed = effectiveTopSpeed(kart, env);
  const speedRatio = clamp(Math.abs(forwardSpeed) / Math.max(1, kart.stats.topSpeed), 0, 1.4);
  // --- steering ---
  let turnRate = 0;
  if (spinning) {
    turnRate = kart.spinDirection * 9.5 * clamp(kart.spinTimer, 0.25, 1);
  } else if (controllable) {
    const steerAuthority = clamp(Math.abs(forwardSpeed) / 16, 0, 1);
    const highSpeedTrim = 1 - 0.34 * clamp((Math.abs(forwardSpeed) - 38) / 40, 0, 1);
    let baseTurn = 2.05 * kart.stats.handling * steerAuthority * highSpeedTrim;
    if (forwardSpeed < -0.5) baseTurn = -baseTurn * 0.7;
    turnRate = input.steer * baseTurn;
    if (kart.drift.active) {
      turnRate += kart.drift.direction * 0.52 * kart.stats.drift * steerAuthority;
      turnRate += input.steer * 0.55 * steerAuthority;
    }
    if (surface.slippery || kart.slipTimer > 0) turnRate *= 0.55;
  }
  kart.heading = wrapAngle(kart.heading + turnRate * dt);
  kart.steerVisual = lerp(kart.steerVisual, input.steer, clamp(dt * 10, 0, 1));
  // --- drift state machine ---
  const wantsDrift = controllable && input.drift && Math.abs(input.steer) > 0.28 && forwardSpeed > 21;
  if (wantsDrift && !kart.drift.active) {
    kart.drift.active = true;
    kart.drift.direction = Math.sign(input.steer) || 1;
    kart.drift.charge = 0;
    kart.drift.tier = 0;
    kart.drift.time = 0;
    events.push({ type: "drift-start", kartId: kart.id, direction: kart.drift.direction });
  }
  if (kart.drift.active) {
    const stillDrifting = controllable && input.drift && forwardSpeed > 15
      && Math.sign(input.steer || kart.drift.direction) === kart.drift.direction;
    if (stillDrifting) {
      kart.drift.time += dt;
      kart.statsRace.driftTime += dt;
      const chargeRate = (0.9 + Math.abs(input.steer) * 0.55) * kart.stats.drift;
      kart.drift.charge = clamp(kart.drift.charge + chargeRate * dt, 0, 2.2);
      const newTier = kart.drift.charge >= 1.25 ? 2 : kart.drift.charge >= 0.52 ? 1 : 0;
      if (newTier > kart.drift.tier) {
        kart.drift.tier = newTier;
        events.push({ type: "drift-tier", kartId: kart.id, tier: newTier });
      }
    } else {
      const tier = kart.drift.tier;
      kart.drift.active = false;
      kart.drift.charge = 0;
      kart.drift.tier = 0;
      kart.drift.time = 0;
      if (tier > 0 && controllable) {
        const duration = (tier === 2 ? 1.35 : 0.75) * kart.stats.miniBoost;
        applyBoost(kart, duration, tier === 2 ? 0.95 : 0.7, "drift");
        kart.statsRace.driftBoosts++;
        events.push({ type: "drift-boost", kartId: kart.id, tier, duration });
      } else {
        events.push({ type: "drift-end", kartId: kart.id, tier: 0 });
      }
    }
  }
  // --- longitudinal forces ---
  let accel = 0;
  if (controllable) {
    if (input.throttle > 0) {
      const headroom = clamp(1 - forwardSpeed / Math.max(1, topSpeed), 0, 1);
      accel += kart.stats.accel * input.throttle * (0.35 + 0.65 * headroom);
      if (kart.boostTimer > 0) accel += 30 * kart.boostPower;
      if (kart.starTimer > 0) accel += 14;
    }
    if (input.brake > 0) {
      if (forwardSpeed > 1.5) accel -= kart.stats.brake * input.brake;
      else accel -= kart.stats.accel * 0.55 * input.brake;
    }
  }
  if (env.countdownHold) accel = 0;
  forwardSpeed += accel * dt;
  const dragBase = 0.32 + (surface.drag || 0) * 1.5 + speedRatio * 0.22;
  const dragFactor = Math.exp(-dragBase * dt * (input.throttle > 0 && controllable ? 0.45 : 1));
  if (!(kart.boostTimer > 0 && forwardSpeed < topSpeed)) forwardSpeed *= dragFactor;
  if (spinning) forwardSpeed *= Math.exp(-2.4 * dt);
  const maxForward = topSpeed + (kart.boostTimer > 0 ? 6 : 0);
  if (forwardSpeed > maxForward) forwardSpeed = lerp(forwardSpeed, maxForward, clamp(dt * 2.2, 0, 1));
  forwardSpeed = clamp(forwardSpeed, -kart.stats.reverseSpeed, maxForward + 14);
  // --- lateral grip ---
  let grip = 9.5 * (surface.grip ?? 1);
  if (kart.drift.active) grip = 2.1 / kart.stats.drift;
  if (kart.slipTimer > 0 || surface.slippery) grip = Math.min(grip, 1.6);
  if (spinning) grip = 3.2;
  lateralSpeed *= Math.exp(-grip * dt);
  if (kart.drift.active && controllable) {
    lateralSpeed += kart.drift.direction * 9 * dt * clamp(forwardSpeed / 45, 0, 1);
  }
  const newFwd = forwardVector(kart);
  const newRight = rightVector(kart);
  kart.vx = newFwd.x * forwardSpeed + newRight.x * lateralSpeed;
  kart.vy = newFwd.y * forwardSpeed + newRight.y * lateralSpeed;
  if (env.frozen || env.countdownHold) { kart.vx = 0; kart.vy = 0; forwardSpeed = 0; lateralSpeed = 0; }
  const prevX = kart.x;
  const prevY = kart.y;
  kart.x += kart.vx * dt;
  kart.y += kart.vy * dt;
  kart.speed = forwardSpeed;
  kart.lateralSpeed = lateralSpeed;
  kart.statsRace.distanceTravelled += Math.hypot(kart.x - prevX, kart.y - prevY);
  kart.statsRace.topSpeedSeen = Math.max(kart.statsRace.topSpeedSeen, Math.abs(forwardSpeed));
  kart.visual.wheelSpin += forwardSpeed * dt * 0.55;
  kart.visual.tilt = lerp(kart.visual.tilt, kart.drift.active ? kart.drift.direction * 0.24 : input.steer * speedRatio * 0.1, clamp(dt * 7, 0, 1));
  kart.visual.squash = Math.max(0, kart.visual.squash - dt * 4);
  if (surface.boost && controllable && kart.boostSource !== "pad") {
    applyBoost(kart, 0.95, 0.9, "pad");
    kart.statsRace.boostPadsHit++;
    events.push({ type: "boost-pad", kartId: kart.id, padId: surface.padId });
  }
  return events;
}
export function collideKarts(a, b, events = []) {
  const d = dist(a, b);
  const minDist = a.radius + b.radius;
  if (d >= minDist || d < 1e-9) {
    if (d < 1e-9 && minDist > 0) {
      a.x -= minDist / 2; b.x += minDist / 2;
      return true;
    }
    return false;
  }
  const nx = (b.x - a.x) / d;
  const ny = (b.y - a.y) / d;
  const penetration = minDist - d;
  const totalWeight = a.stats.weight + b.stats.weight;
  const aShare = b.stats.weight / totalWeight;
  const bShare = a.stats.weight / totalWeight;
  a.x -= nx * penetration * aShare;
  a.y -= ny * penetration * aShare;
  b.x += nx * penetration * bShare;
  b.y += ny * penetration * bShare;
  const rvx = b.vx - a.vx;
  const rvy = b.vy - a.vy;
  const velAlongNormal = rvx * nx + rvy * ny;
  const aStar = a.starTimer > 0;
  const bStar = b.starTimer > 0;
  if (aStar && !bStar) {
    if (applySpin(b, 1.0, nx >= 0 ? 1 : -1)) events.push({ type: "star-knock", kartId: b.id, byId: a.id });
    b.vx += nx * 22; b.vy += ny * 22;
    a.statsRace.itemsHit++;
  } else if (bStar && !aStar) {
    if (applySpin(a, 1.0, nx >= 0 ? -1 : 1)) events.push({ type: "star-knock", kartId: a.id, byId: b.id });
    a.vx -= nx * 22; a.vy -= ny * 22;
    b.statsRace.itemsHit++;
  } else if (velAlongNormal < 0) {
    const restitution = 0.42;
    const impulse = (-(1 + restitution) * velAlongNormal) / (1 / a.stats.weight + 1 / b.stats.weight);
    a.vx -= (impulse / a.stats.weight) * nx;
    a.vy -= (impulse / a.stats.weight) * ny;
    b.vx += (impulse / b.stats.weight) * nx;
    b.vy += (impulse / b.stats.weight) * ny;
    if (Math.abs(velAlongNormal) > 9) {
      a.statsRace.bumps++;
      b.statsRace.bumps++;
      a.visual.squash = 0.5;
      b.visual.squash = 0.5;
      events.push({ type: "bump", kartId: a.id, otherId: b.id, strength: Math.abs(velAlongNormal) });
    }
  }
  return true;
}
export function collideAllKarts(karts, events = []) {
  let collisions = 0;
  for (let i = 0; i < karts.length; i++) {
    for (let j = i + 1; j < karts.length; j++) {
      if (collideKarts(karts[i], karts[j], events)) collisions++;
    }
  }
  return collisions;
}
export function applyBarrier(kart, track, near) {
  const limit = track.barrierDistance;
  if (Math.abs(near.lateral) <= limit) return false;
  const side = Math.sign(near.lateral) || 1;
  const frame = near.frame;
  kart.x = frame.x + frame.nx * limit * side;
  kart.y = frame.y + frame.ny * limit * side;
  const outward = kart.vx * frame.nx * side + kart.vy * frame.ny * side;
  if (outward > 0) {
    kart.vx -= frame.nx * side * outward * 1.35;
    kart.vy -= frame.ny * side * outward * 1.35;
    kart.vx *= 0.82;
    kart.vy *= 0.82;
    kart.visual.squash = Math.max(kart.visual.squash, clamp(outward / 30, 0, 0.8));
  }
  return true;
}
export function kartSnapshot(kart) {
  return {
    id: kart.id, name: kart.name, isAI: kart.isAI,
    personalityId: kart.personalityId, color: kart.color,
    accentColor: kart.accentColor, bodyId: kart.bodyId,
    x: kart.x, y: kart.y, heading: kart.heading, vx: kart.vx, vy: kart.vy,
    speed: kart.speed, gridSlot: kart.gridSlot,
    totalProgress: kart.totalProgress, lap: kart.lap,
    position: kart.position, finished: kart.finished,
    finishTime: kart.finishTime, lapTimes: kart.lapTimes.slice(),
    bestLap: kart.bestLap, item: kart.item, itemCount: kart.itemCount,
    boostTimer: kart.boostTimer, starTimer: kart.starTimer,
    shieldCharges: kart.shieldCharges, spinTimer: kart.spinTimer,
    statsRace: { ...kart.statsRace },
  };
}
export function restoreKartSnapshot(kart, snap) {
  Object.assign(kart, {
    x: snap.x, y: snap.y, heading: snap.heading, vx: snap.vx, vy: snap.vy,
    speed: snap.speed, totalProgress: snap.totalProgress, lap: snap.lap,
    position: snap.position, finished: snap.finished, finishTime: snap.finishTime,
    lapTimes: (snap.lapTimes || []).slice(), bestLap: snap.bestLap,
    item: snap.item, itemCount: snap.itemCount || 0,
    boostTimer: snap.boostTimer || 0, starTimer: snap.starTimer || 0,
    shieldCharges: snap.shieldCharges || 0, spinTimer: snap.spinTimer || 0,
  });
  if (snap.statsRace) kart.statsRace = { ...freshRaceStats(), ...snap.statsRace };
  kart.nearestIndex = -1;
  return kart;
}
