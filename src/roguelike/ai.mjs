import { chebyshev, key, DIRS8 } from "./grid.mjs";
import { canSee } from "./fov.mjs";
import { astar, dijkstraMap, bestNeighborByMap } from "./pathfinding.mjs";
import { areHostile, healthFraction, isAlive } from "./entity.mjs";
import { effectModifiers, effectiveSight, canAct } from "./effects.mjs";
import { moraleCheck } from "./combat.mjs";

export function perceive(monster, world) {
  const sight = effectiveSight(monster);
  const visibleEnemies = [];
  const visibleAllies = [];
  for (const other of world.actors) {
    if (other.id === monster.id || !isAlive(other)) continue;
    if (!canSee(world.grid, monster, other, sight)) continue;
    if (areHostile(monster, other)) visibleEnemies.push(other);
    else visibleAllies.push(other);
  }
  visibleEnemies.sort(
    (a, b) => chebyshev(monster, a) - chebyshev(monster, b),
  );
  return { visibleEnemies, visibleAllies, sight };
}
export function updateMemory(monster, perception, turn) {
  if (perception.visibleEnemies.length > 0) {
    const target = perception.visibleEnemies[0];
    monster.lastSeen = { x: target.x, y: target.y, targetId: target.id, turn };
    monster.alerted = true;
    monster.state = "combat";
  } else if (monster.lastSeen && turn - (monster.lastSeen.turn ?? 0) > 12) {
    monster.lastSeen = null;
    monster.alerted = false;
    if (monster.state === "combat") monster.state = "idle";
  }
  return monster.lastSeen;
}
export function shouldFlee(monster, perception, rng) {
  const mods = effectModifiers(monster);
  if (mods.fleeing) return true;
  const health = healthFraction(monster);
  const fleeThreshold = (100 - monster.morale) / 220;
  if (health > Math.max(0.08, fleeThreshold)) return false;
  if (perception.visibleEnemies.length === 0) return false;
  const check = moraleCheck(monster, rng, {
    outnumbered: perception.visibleEnemies.length > perception.visibleAllies.length + 1,
  });
  return !check.holds;
}
function moveToward(monster, world, goal, options = {}) {
  const blocked = new Set();
  for (const actor of world.actors) {
    if (isAlive(actor) && actor.id !== monster.id) blocked.add(key(actor.x, actor.y));
  }
  const result = astar(world.grid, monster, goal, {
    throughDoors: true,
    blocked,
    maxExpansions: options.maxExpansions ?? 900,
  });
  if (!result || result.path.length < 2) return null;
  const step = result.path[1];
  if (blocked.has(key(step.x, step.y))) return null;
  return { type: "move", x: step.x, y: step.y, dx: step.x - monster.x, dy: step.y - monster.y };
}
function fleeStep(monster, world, threats) {
  const danger = dijkstraMap(world.grid, threats, { throughDoors: true, maxDistance: 24 });
  const blocked = new Set();
  for (const actor of world.actors) {
    if (isAlive(actor) && actor.id !== monster.id) blocked.add(key(actor.x, actor.y));
  }
  const safety = new Map();
  for (const [id, value] of danger.entries()) safety.set(id, value);
  const best = bestNeighborByMap(world.grid, monster.x, monster.y, safety, {
    maximize: true,
    throughDoors: true,
    blocked,
  });
  if (!best) return null;
  return { type: "move", x: best.x, y: best.y, dx: best.x - monster.x, dy: best.y - monster.y, fleeing: true };
}
function wanderStep(monster, world, rng) {
  const options = [];
  for (const dir of DIRS8) {
    const x = monster.x + dir.x;
    const y = monster.y + dir.y;
    if (!world.grid.isWalkable(x, y, { throughDoors: true })) continue;
    const occupied = world.actors.some(
      (actor) => isAlive(actor) && actor.id !== monster.id && actor.x === x && actor.y === y,
    );
    if (occupied) continue;
    let weight = 10;
    if (monster.home) {
      const distHome = chebyshev({ x, y }, monster.home);
      weight = Math.max(1, 14 - distHome * 2);
    }
    if (monster.lastWanderDir && dir.x === -monster.lastWanderDir.x && dir.y === -monster.lastWanderDir.y) {
      weight *= 0.25;
    }
    options.push([{ x, y, dx: dir.x, dy: dir.y }, weight]);
  }
  if (options.length === 0) return { type: "wait" };
  if (rng.chance(22)) return { type: "wait" };
  const chosen = rng.weighted(options);
  monster.lastWanderDir = { x: chosen.dx, y: chosen.dy };
  return { type: "move", ...chosen };
}
function rangedPositioning(monster, world, target, rng) {
  const distance = chebyshev(monster, target);
  const ideal = Math.max(3, (monster.range ?? 6) - 2);
  if (distance < ideal - 1) {
    const step = fleeStep(monster, world, [target]);
    if (step && rng.chance(75)) return step;
  }
  if (distance > (monster.range ?? 6)) {
    return moveToward(monster, world, target);
  }
  return null;
}
export function decideAction(monster, world, rng, options = {}) {
  if (!canAct(monster)) return { type: "wait", reason: "incapacitated" };
  const perception = perceive(monster, world);
  updateMemory(monster, perception, world.turn ?? 0);
  const target = perception.visibleEnemies[0] ?? null;
  const behavior = options.behavior ?? monster.ai ?? "chase";
  if (target && shouldFlee(monster, perception, rng)) {
    monster.state = "fleeing";
    const step = fleeStep(monster, world, perception.visibleEnemies);
    if (step) return { ...step, reason: "flee" };
    return { type: "wait", reason: "cornered" };
  }
  if (!target) {
    if (monster.lastSeen && behavior !== "guard") {
      monster.state = "searching";
      const step = moveToward(monster, world, monster.lastSeen);
      if (step) return { ...step, reason: "investigate" };
      monster.lastSeen = null;
    }
    if (behavior === "guard" && monster.home) {
      if (chebyshev(monster, monster.home) > 1) {
        const step = moveToward(monster, world, monster.home);
        if (step) return { ...step, reason: "return-home" };
      }
      return rng.chance(70) ? { type: "wait", reason: "guarding" } : wanderStep(monster, world, rng);
    }
    if (behavior === "patrol" && monster.patrol?.length) {
      monster.patrolIndex = monster.patrolIndex ?? 0;
      const waypoint = monster.patrol[monster.patrolIndex % monster.patrol.length];
      if (monster.x === waypoint.x && monster.y === waypoint.y) {
        monster.patrolIndex++;
      } else {
        const step = moveToward(monster, world, waypoint);
        if (step) return { ...step, reason: "patrol" };
      }
      return { type: "wait", reason: "patrol-pause" };
    }
    monster.state = "idle";
    return wanderStep(monster, world, rng);
  }
  monster.state = "combat";
  const distance = chebyshev(monster, target);
  if (behavior === "ranged" || (monster.range ?? 1) > 1) {
    if (distance <= (monster.range ?? 6) && distance > 1) {
      const reposition = rangedPositioning(monster, world, target, rng);
      if (reposition && distance < 3) return { ...reposition, reason: "kite" };
      if (monster.caster && monster.mp >= 5 && rng.chance(45)) {
        return { type: "cast", targetId: target.id, spell: rng.pick(["magicMissile", "frostShard", "emberBolt"]), reason: "cast" };
      }
      return { type: "rangedAttack", targetId: target.id, reason: "shoot" };
    }
    if (distance === 1) {
      if (rng.chance(55)) {
        const step = fleeStep(monster, world, [target]);
        if (step) return { ...step, reason: "kite" };
      }
      return { type: "attack", targetId: target.id, reason: "melee" };
    }
    const step = moveToward(monster, world, target);
    return step ? { ...step, reason: "approach" } : { type: "wait", reason: "blocked" };
  }
  if (behavior === "flee") {
    const step = fleeStep(monster, world, [target]);
    return step ? { ...step, reason: "timid" } : { type: "attack", targetId: target.id, reason: "cornered" };
  }
  if (distance <= 1) {
    return { type: "attack", targetId: target.id, reason: "melee" };
  }
  if (behavior === "wander" && rng.chance(35)) {
    return wanderStep(monster, world, rng);
  }
  const step = moveToward(monster, world, target);
  if (step) return { ...step, reason: "chase" };
  return wanderStep(monster, world, rng);
}
export function alertNearby(monster, world, radius = 6) {
  const alerted = [];
  for (const other of world.actors) {
    if (other.id === monster.id || !isAlive(other)) continue;
    if (other.faction !== monster.faction) continue;
    if (chebyshev(monster, other) > radius) continue;
    other.alerted = true;
    if (monster.lastSeen) other.lastSeen = { ...monster.lastSeen };
    alerted.push(other.id);
  }
  return alerted;
}
export function packTarget(monsters, world) {
  const votes = new Map();
  for (const monster of monsters) {
    const perception = perceive(monster, world);
    const target = perception.visibleEnemies[0];
    if (target) votes.set(target.id, (votes.get(target.id) ?? 0) + 1);
  }
  let best = null;
  let bestVotes = 0;
  for (const [id, count] of votes.entries()) {
    if (count > bestVotes) {
      best = id;
      bestVotes = count;
    }
  }
  return best ? world.actors.find((actor) => actor.id === best) ?? null : null;
}
