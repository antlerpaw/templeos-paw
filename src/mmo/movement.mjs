import { clamp } from "./rng.mjs";
import { isInCone, resolveCircleCollision } from "./spatial.mjs";

export const MOVE_INPUT = Object.freeze({
  NONE: 0,
  FORWARD: 1,
  BACK: 2,
  LEFT: 4,
  RIGHT: 8,
  SPRINT: 16,
  JUMP: 32,
});
export function inputVector(mask, facing) {
  let forward = 0;
  let strafe = 0;
  if (mask & MOVE_INPUT.FORWARD) {
    forward += 1;
  }
  if (mask & MOVE_INPUT.BACK) {
    forward -= 0.65;
  }
  if (mask & MOVE_INPUT.LEFT) {
    strafe -= 1;
  }
  if (mask & MOVE_INPUT.RIGHT) {
    strafe += 1;
  }
  const length = Math.hypot(forward, strafe);
  if (length === 0) {
    return { x: 0, y: 0, magnitude: 0 };
  }
  const normalizedForward = forward / Math.max(length, 1);
  const normalizedStrafe = strafe / Math.max(length, 1);
  const cos = Math.cos(facing);
  const sin = Math.sin(facing);
  return {
    x: cos * normalizedForward - sin * normalizedStrafe,
    y: sin * normalizedForward + cos * normalizedStrafe,
    magnitude: Math.min(1, length),
  };
}
export class MovementState {
  constructor(options = {}) {
    this.x = options.x ?? 0;
    this.y = options.y ?? 0;
    this.vx = 0;
    this.vy = 0;
    this.facing = options.facing ?? 0;
    this.baseSpeed = options.baseSpeed ?? 6;
    this.radius = options.radius ?? 0.45;
    this.canSwim = options.canSwim ?? false;
    this.stamina = options.stamina ?? 100;
    this.maxStamina = options.maxStamina ?? 100;
    this.rootedUntilTick = 0;
    this.slowFactor = 1;
    this.speedBuffFactor = 1;
    this.lastTick = 0;
  }
  effectiveMaxSpeed(world, sprinting) {
    const terrain = world ? world.speedFactorAt(this.x, this.y) : 1;
    let speed = this.baseSpeed * terrain * this.slowFactor * this.speedBuffFactor;
    if (sprinting && this.stamina > 0) {
      speed *= 1.55;
    }
    return speed;
  }
  step(world, input, dt, tick, obstacles = []) {
    if (tick < this.rootedUntilTick) {
      this.vx = 0;
      this.vy = 0;
      this.lastTick = tick;
      return { x: this.x, y: this.y, moved: 0, rooted: true, blocked: false };
    }
    if (typeof input.facing === "number") {
      this.facing = input.facing;
    }
    const sprinting = Boolean(input.mask & MOVE_INPUT.SPRINT) && input.mask !== MOVE_INPUT.SPRINT;
    const vector = inputVector(input.mask, this.facing);
    const maxSpeed = this.effectiveMaxSpeed(world, sprinting);
    const acceleration = 42;
    const desiredVx = vector.x * maxSpeed;
    const desiredVy = vector.y * maxSpeed;
    this.vx += clamp(desiredVx - this.vx, -acceleration * dt, acceleration * dt);
    this.vy += clamp(desiredVy - this.vy, -acceleration * dt, acceleration * dt);
    if (vector.magnitude === 0) {
      const friction = Math.max(0, 1 - dt * 10);
      this.vx *= friction;
      this.vy *= friction;
      if (Math.abs(this.vx) < 0.01) {
        this.vx = 0;
      }
      if (Math.abs(this.vy) < 0.01) {
        this.vy = 0;
      }
    }
    if (sprinting && vector.magnitude > 0) {
      this.stamina = Math.max(0, this.stamina - dt * 14);
    } else {
      this.stamina = Math.min(this.maxStamina, this.stamina + dt * 9);
    }
    const startX = this.x;
    const startY = this.y;
    const nextX = this.x + this.vx * dt;
    const nextY = this.y + this.vy * dt;
    let blocked = false;
    if (!world || world.isWalkable(nextX, nextY, this.canSwim)) {
      this.x = nextX;
      this.y = nextY;
    } else if (world.isWalkable(nextX, this.y, this.canSwim)) {
      this.x = nextX;
      this.vy = 0;
      blocked = true;
    } else if (world.isWalkable(this.x, nextY, this.canSwim)) {
      this.y = nextY;
      this.vx = 0;
      blocked = true;
    } else {
      this.vx = 0;
      this.vy = 0;
      blocked = true;
    }
    for (const obstacle of obstacles) {
      if (!obstacle.solid) {
        continue;
      }
      const resolved = resolveCircleCollision(
        { x: this.x, y: this.y },
        obstacle,
        this.radius,
        obstacle.radius ?? 0.45,
      );
      if (resolved.collided) {
        if (!world || world.isWalkable(resolved.x, resolved.y, this.canSwim)) {
          this.x = resolved.x;
          this.y = resolved.y;
        }
        blocked = true;
      }
    }
    this.lastTick = tick;
    return {
      x: this.x,
      y: this.y,
      moved: Math.hypot(this.x - startX, this.y - startY),
      rooted: false,
      blocked,
      speed: Math.hypot(this.vx, this.vy),
      stamina: this.stamina,
    };
  }
  teleport(x, y) {
    this.x = x;
    this.y = y;
    this.vx = 0;
    this.vy = 0;
    return { x, y };
  }
  applyKnockback(fromX, fromY, force) {
    const dx = this.x - fromX;
    const dy = this.y - fromY;
    const dist = Math.hypot(dx, dy) || 1;
    this.vx += (dx / dist) * force;
    this.vy += (dy / dist) * force;
    return { vx: this.vx, vy: this.vy };
  }
  snapshot() {
    return {
      x: this.x,
      y: this.y,
      vx: this.vx,
      vy: this.vy,
      facing: this.facing,
      stamina: this.stamina,
    };
  }
}
export function steeringSeek(position, target, maxSpeed) {
  const dx = target.x - position.x;
  const dy = target.y - position.y;
  const dist = Math.hypot(dx, dy);
  if (dist === 0) {
    return { vx: 0, vy: 0, distance: 0 };
  }
  return { vx: (dx / dist) * maxSpeed, vy: (dy / dist) * maxSpeed, distance: dist };
}
export function steeringArrive(position, target, maxSpeed, slowRadius = 3) {
  const dx = target.x - position.x;
  const dy = target.y - position.y;
  const dist = Math.hypot(dx, dy);
  if (dist === 0) {
    return { vx: 0, vy: 0, distance: 0, arrived: true };
  }
  const speed = maxSpeed * clamp(dist / slowRadius, 0.12, 1);
  return {
    vx: (dx / dist) * speed,
    vy: (dy / dist) * speed,
    distance: dist,
    arrived: dist < 0.35,
  };
}
export function steeringFlee(position, threat, maxSpeed, panicRadius = 12) {
  const dx = position.x - threat.x;
  const dy = position.y - threat.y;
  const dist = Math.hypot(dx, dy);
  if (dist > panicRadius) {
    return { vx: 0, vy: 0, distance: dist, fleeing: false };
  }
  if (dist === 0) {
    return { vx: maxSpeed, vy: 0, distance: 0, fleeing: true };
  }
  const urgency = 1 - dist / panicRadius;
  const speed = maxSpeed * (0.55 + urgency * 0.45);
  return { vx: (dx / dist) * speed, vy: (dy / dist) * speed, distance: dist, fleeing: true };
}
export function steeringWander(position, home, wanderRadius, rng, maxSpeed) {
  const angle = rng.next() * Math.PI * 2;
  const radius = Math.sqrt(rng.next()) * wanderRadius;
  const target = { x: home.x + Math.cos(angle) * radius, y: home.y + Math.sin(angle) * radius };
  const arrive = steeringArrive(position, target, maxSpeed * 0.45, 2);
  return { ...arrive, target };
}
export function separationForce(position, neighbors, desiredDistance = 1.1) {
  let fx = 0;
  let fy = 0;
  let count = 0;
  for (const neighbor of neighbors) {
    const dx = position.x - neighbor.x;
    const dy = position.y - neighbor.y;
    const dist = Math.hypot(dx, dy);
    if (dist === 0 || dist > desiredDistance) {
      continue;
    }
    const strength = (desiredDistance - dist) / desiredDistance;
    fx += (dx / dist) * strength;
    fy += (dy / dist) * strength;
    count++;
  }
  return { fx, fy, count };
}
export function followPath(position, path, pathIndex, maxSpeed, arriveRadius = 0.6) {
  if (!path || pathIndex >= path.length) {
    return { vx: 0, vy: 0, pathIndex, done: true };
  }
  const waypoint = path[pathIndex];
  const dist = Math.hypot(waypoint.x - position.x, waypoint.y - position.y);
  if (dist <= arriveRadius) {
    if (pathIndex + 1 >= path.length) {
      return { vx: 0, vy: 0, pathIndex: pathIndex + 1, done: true };
    }
    return followPath(position, path, pathIndex + 1, maxSpeed, arriveRadius);
  }
  const seek = steeringSeek(position, waypoint, maxSpeed);
  return { vx: seek.vx, vy: seek.vy, pathIndex, done: false, waypoint };
}
export class AntiCheatValidator {
  constructor(options = {}) {
    this.maxSpeedTolerance = options.maxSpeedTolerance ?? 1.35;
    this.maxTeleportDistance = options.maxTeleportDistance ?? 24;
    this.maxInputRatePerSecond = options.maxInputRatePerSecond ?? 60;
    this.violationDecayPerTick = options.violationDecayPerTick ?? 0.002;
    this.banThreshold = options.banThreshold ?? 100;
    this.records = new Map();
  }
  recordFor(playerId) {
    if (!this.records.has(playerId)) {
      this.records.set(playerId, {
        lastX: null,
        lastY: null,
        lastTick: null,
        lastFacing: 0,
        score: 0,
        violations: [],
        inputTicks: [],
        corrections: 0,
        banned: false,
      });
    }
    return this.records.get(playerId);
  }
  addViolation(record, tick, kind, severity, detail) {
    record.score += severity;
    record.violations.push({ tick, kind, severity, detail });
    if (record.violations.length > 80) {
      record.violations.splice(0, record.violations.length - 80);
    }
    if (record.score >= this.banThreshold) {
      record.banned = true;
    }
    return { kind, severity, score: record.score, banned: record.banned };
  }
  validateMovement(playerId, claim, serverState, tick, dt, world) {
    const record = this.recordFor(playerId);
    const problems = [];
    if (record.banned) {
      return { ok: false, banned: true, problems: [{ kind: "banned" }], corrected: { x: serverState.x, y: serverState.y } };
    }
    if (!Number.isFinite(claim.x) || !Number.isFinite(claim.y)) {
      problems.push(this.addViolation(record, tick, "non_finite_position", 25, "position not finite"));
      return { ok: false, banned: record.banned, problems, corrected: { x: serverState.x, y: serverState.y } };
    }
    const elapsedTicks = record.lastTick === null ? 1 : Math.max(1, tick - record.lastTick);
    const elapsedSeconds = elapsedTicks * dt;
    const originX = record.lastX ?? serverState.x;
    const originY = record.lastY ?? serverState.y;
    const claimedDistance = Math.hypot(claim.x - originX, claim.y - originY);
    const claimedSpeed = claimedDistance / Math.max(elapsedSeconds, dt);
    const allowedSpeed = serverState.baseSpeed * 1.55 * this.maxSpeedTolerance * (serverState.speedBuffFactor ?? 1);
    if (claimedDistance > this.maxTeleportDistance && !claim.teleportAuthorized) {
      problems.push(this.addViolation(record, tick, "teleport", 30, `moved ${claimedDistance.toFixed(1)} in one step`));
    } else if (claimedSpeed > allowedSpeed && claimedDistance > 0.5) {
      const excess = claimedSpeed / allowedSpeed;
      problems.push(this.addViolation(record, tick, "speed_hack", Math.min(20, 4 * excess), `speed ${claimedSpeed.toFixed(1)} > ${allowedSpeed.toFixed(1)}`));
    }
    if (world && !world.isWalkable(claim.x, claim.y, serverState.canSwim)) {
      problems.push(this.addViolation(record, tick, "noclip", 12, "claimed position inside solid terrain"));
    }
    if (typeof claim.facing === "number") {
      let turn = Math.abs(claim.facing - record.lastFacing) % (Math.PI * 2);
      if (turn > Math.PI) {
        turn = Math.PI * 2 - turn;
      }
      const maxTurn = Math.PI * 2 * elapsedSeconds * 3;
      if (turn > maxTurn && elapsedTicks <= 2) {
        problems.push(this.addViolation(record, tick, "snap_turn", 2, `turned ${turn.toFixed(2)} rad instantly`));
      }
      record.lastFacing = claim.facing;
    }
    const ok = problems.length === 0;
    if (ok) {
      record.lastX = claim.x;
      record.lastY = claim.y;
    } else {
      record.corrections++;
      record.lastX = serverState.x;
      record.lastY = serverState.y;
    }
    record.lastTick = tick;
    return {
      ok,
      banned: record.banned,
      problems,
      corrected: ok ? { x: claim.x, y: claim.y } : { x: serverState.x, y: serverState.y },
      claimedSpeed,
      allowedSpeed,
      score: record.score,
    };
  }
  validateInputRate(playerId, tick, ticksPerSecond) {
    const record = this.recordFor(playerId);
    record.inputTicks.push(tick);
    const windowStart = tick - ticksPerSecond;
    record.inputTicks = record.inputTicks.filter((t) => t > windowStart);
    if (record.inputTicks.length > this.maxInputRatePerSecond) {
      const problem = this.addViolation(record, tick, "input_flood", 6, `${record.inputTicks.length} inputs/sec`);
      return { ok: false, problem, count: record.inputTicks.length };
    }
    return { ok: true, count: record.inputTicks.length };
  }
  validateAttack(playerId, attacker, target, ability, tick) {
    const record = this.recordFor(playerId);
    const problems = [];
    const dist = Math.hypot(attacker.x - target.x, attacker.y - target.y);
    if (dist > ability.range * 1.2 + 0.5) {
      problems.push(this.addViolation(record, tick, "range_hack", 10, `attack at ${dist.toFixed(1)} range ${ability.range}`));
    }
    if (ability.coneHalfAngle && !isInCone(attacker, attacker.facing, target, ability.range * 1.2, ability.coneHalfAngle + 0.35)) {
      problems.push(this.addViolation(record, tick, "angle_hack", 6, "target outside attack cone"));
    }
    return { ok: problems.length === 0, problems, distance: dist, score: record.score };
  }
  decayAll() {
    for (const record of this.records.values()) {
      if (!record.banned) {
        record.score = Math.max(0, record.score - this.violationDecayPerTick);
      }
    }
  }
  scoreOf(playerId) {
    return this.recordFor(playerId).score;
  }
  isBanned(playerId) {
    return this.recordFor(playerId).banned;
  }
  resetPlayer(playerId) {
    this.records.delete(playerId);
  }
  report() {
    const out = [];
    for (const [playerId, record] of this.records) {
      out.push({
        playerId,
        score: record.score,
        banned: record.banned,
        corrections: record.corrections,
        violations: record.violations.length,
        recentKinds: record.violations.slice(-5).map((v) => v.kind),
      });
    }
    out.sort((a, b) => b.score - a.score);
    return out;
  }
}
export function predictPosition(state, input, dt, world) {
  const clone = new MovementState({ x: state.x, y: state.y, facing: state.facing, baseSpeed: state.baseSpeed });
  clone.vx = state.vx;
  clone.vy = state.vy;
  clone.stamina = state.stamina ?? 100;
  clone.step(world, input, dt, 0);
  return clone.snapshot();
}
export function reconcilePrediction(predicted, authoritative, threshold = 1.5) {
  const error = Math.hypot(predicted.x - authoritative.x, predicted.y - authoritative.y);
  if (error <= 0.05) {
    return { action: "accept", position: { ...authoritative }, error };
  }
  if (error <= threshold) {
    return {
      action: "blend",
      position: {
        x: predicted.x + (authoritative.x - predicted.x) * 0.35,
        y: predicted.y + (authoritative.y - predicted.y) * 0.35,
      },
      error,
    };
  }
  return { action: "snap", position: { ...authoritative }, error };
}
