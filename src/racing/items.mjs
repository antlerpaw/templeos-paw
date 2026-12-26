import { clamp } from "./rng.mjs";
import { applyBoost, applySpin, forwardVector } from "./physics.mjs";
import { dist } from "./vec.mjs";
export const ITEMS = {
  "sata-boost": {
    id: "sata-boost", name: "Sata Boost", icon: "🍩", kind: "boost",
    description: "A warm sata andagi burst of speed.",
    duration: 1.5, power: 1.0, count: 1, color: "#ffb84d",
  },
  "triple-sata": {
    id: "triple-sata", name: "Triple Sata", icon: "🍩🍩🍩", kind: "boost",
    description: "Three sata boosts, use them one by one.",
    duration: 1.4, power: 1.0, count: 3, color: "#ff922b",
  },
  "cloud-shield": {
    id: "cloud-shield", name: "Cloud Shield", icon: "☁️", kind: "shield",
    description: "A fluffy cloud bubble that blocks one hit.",
    charges: 1, count: 1, color: "#e7f5ff",
  },
  "sleepy-puddle": {
    id: "sleepy-puddle", name: "Sleepy Puddle", icon: "💤", kind: "drop",
    description: "Drop a drowsy puddle. Whoever slips spins out, sleepily.",
    count: 1, color: "#b197fc",
  },
  "triple-puddle": {
    id: "triple-puddle", name: "Triple Puddles", icon: "💤💤💤", kind: "drop",
    description: "Three sleepy puddles to leave behind.",
    count: 3, color: "#9775fa",
  },
  "star-sprinkle": {
    id: "star-sprinkle", name: "Star Sprinkle", icon: "⭐", kind: "star",
    description: "Sparkly invincibility and extra speed for a while.",
    duration: 6.5, count: 1, color: "#ffd43b",
  },
  "sugar-comet": {
    id: "sugar-comet", name: "Sugar Comet", icon: "☄️", kind: "projectile",
    description: "A fizzy comet that bonks the kart ahead.",
    count: 1, color: "#ff6b9d", speed: 95,
  },
  "cloud-hop": {
    id: "cloud-hop", name: "Cloud Hop", icon: "🪽", kind: "boost",
    description: "A bouncy hop forward over the fluff, briefly ignoring slow ground.",
    duration: 1.1, power: 0.85, count: 1, color: "#a5d8ff",
  },
};
export function getItem(id) {
  return ITEMS[id] || null;
}
export function itemWeightsForPosition(position, racerCount) {
  const backness = racerCount <= 1 ? 0 : clamp((position - 1) / (racerCount - 1), 0, 1);
  const frontness = 1 - backness;
  return [
    { value: "sata-boost", weight: 22 + backness * 10 },
    { value: "triple-sata", weight: 3 + backness * 16 },
    { value: "cloud-shield", weight: 20 * frontness + 7 },
    { value: "sleepy-puddle", weight: 18 * frontness + 8 },
    { value: "triple-puddle", weight: 2 + backness * 7 + frontness * 4 },
    { value: "star-sprinkle", weight: backness * backness * 15 },
    { value: "sugar-comet", weight: 7 + backness * 10 },
    { value: "cloud-hop", weight: 8 + backness * 6 },
  ];
}
export function rollItem(rng, position, racerCount, options = {}) {
  if (options.fixedItem && ITEMS[options.fixedItem]) return options.fixedItem;
  let weights = itemWeightsForPosition(position, racerCount);
  if (options.banned) weights = weights.filter((w) => !options.banned.includes(w.value));
  if (options.only) weights = weights.filter((w) => options.only.includes(w.value));
  return rng.weightedPick(weights);
}
export function giveItem(kart, itemId) {
  const def = getItem(itemId);
  if (!def) return false;
  kart.item = itemId;
  kart.itemCount = def.count || 1;
  kart.pendingItem = null;
  kart.itemRouletteTimer = 0;
  return true;
}
export function startItemRoulette(kart, itemId, duration = 0.85) {
  kart.pendingItem = itemId;
  kart.itemRouletteTimer = duration;
}
export function updateItemRoulette(kart, dt) {
  if (!kart.pendingItem) return null;
  kart.itemRouletteTimer -= dt;
  if (kart.itemRouletteTimer > 0) return null;
  const itemId = kart.pendingItem;
  giveItem(kart, itemId);
  return itemId;
}
export function rouletteDisplayItem(kart, time, rngLike = null) {
  if (!kart.pendingItem) return kart.item;
  const ids = Object.keys(ITEMS);
  const idx = Math.floor(time * 14 + (rngLike ? rngLike.next() * 0 : 0)) % ids.length;
  return ids[idx];
}
let nextEntityId = 1;
export function useItem(kart, race, options = {}) {
  if (!kart.item || kart.itemCount <= 0) return null;
  if (kart.spinTimer > 0 || kart.stunTimer > 0) return null;
  const def = getItem(kart.item);
  if (!def) { kart.item = null; kart.itemCount = 0; return null; }
  const itemId = kart.item;
  kart.itemCount--;
  if (kart.itemCount <= 0) kart.item = null;
  kart.statsRace.itemsUsed++;
  const event = { type: "item-use", kartId: kart.id, itemId, time: race ? race.time : 0 };
  const fwd = forwardVector(kart);
  if (def.kind === "boost") {
    applyBoost(kart, def.duration, def.power, itemId);
    if (itemId === "cloud-hop") kart.invulnerableTimer = Math.max(kart.invulnerableTimer, 0.7);
    event.effect = "boost";
  } else if (def.kind === "shield") {
    kart.shieldCharges = Math.min(2, kart.shieldCharges + (def.charges || 1));
    event.effect = "shield";
  } else if (def.kind === "star") {
    kart.starTimer = Math.max(kart.starTimer, def.duration);
    event.effect = "star";
  } else if (def.kind === "drop") {
    const puddle = {
      id: `puddle-${nextEntityId++}`,
      kind: "sleepy-puddle",
      x: kart.x - fwd.x * 5.2,
      y: kart.y - fwd.y * 5.2,
      radius: 3.1,
      ownerId: kart.id,
      age: 0,
      lifetime: options.puddleLifetime ?? 26,
      armTimer: 0.55,
      wobblePhase: (nextEntityId % 17) * 0.37,
    };
    if (race) race.puddles.push(puddle);
    kart.statsRace.puddlesDropped++;
    event.effect = "puddle";
    event.puddle = puddle;
  } else if (def.kind === "projectile") {
    const backwards = !!options.backwards;
    const dir = backwards ? -1 : 1;
    const projectile = {
      id: `comet-${nextEntityId++}`,
      kind: "sugar-comet",
      x: kart.x + fwd.x * 4.4 * dir,
      y: kart.y + fwd.y * 4.4 * dir,
      vx: fwd.x * def.speed * dir + kart.vx * 0.35,
      vy: fwd.y * def.speed * dir + kart.vy * 0.35,
      heading: kart.heading + (backwards ? Math.PI : 0),
      radius: 2.3,
      ownerId: kart.id,
      age: 0,
      lifetime: 4.2,
      bounces: 3,
      homing: options.homing ?? 0.55,
      targetId: options.targetId || null,
    };
    if (race) race.projectiles.push(projectile);
    event.effect = "projectile";
    event.projectile = projectile;
  }
  if (race) race.events.push(event);
  return event;
}
export function updatePuddles(race, dt) {
  const events = [];
  const survivors = [];
  for (const puddle of race.puddles) {
    puddle.age += dt;
    puddle.armTimer = Math.max(0, puddle.armTimer - dt);
    if (puddle.age >= puddle.lifetime) {
      events.push({ type: "puddle-expire", puddleId: puddle.id });
      continue;
    }
    let consumed = false;
    if (puddle.armTimer <= 0) {
      for (const kart of race.karts) {
        if (kart.finished) continue;
        if (dist(kart, puddle) <= puddle.radius + kart.radius * 0.72) {
          if (kart.starTimer > 0) {
            consumed = true;
            events.push({ type: "puddle-splashed-by-star", kartId: kart.id, puddleId: puddle.id });
            break;
          }
          const spun = applySpin(kart, 1.2, kart.id.length % 2 === 0 ? 1 : -1);
          if (spun) {
            kart.slipTimer = 0.9;
            kart.statsRace.puddlesHit++;
            const owner = race.karts.find((k) => k.id === puddle.ownerId);
            if (owner && owner.id !== kart.id) owner.statsRace.itemsHit++;
            events.push({ type: "puddle-hit", kartId: kart.id, ownerId: puddle.ownerId, puddleId: puddle.id });
            consumed = true;
            break;
          }
          if (kart.shieldCharges >= 0 && kart.invulnerableTimer > 0) {
            events.push({ type: "puddle-blocked", kartId: kart.id, puddleId: puddle.id });
            consumed = true;
            break;
          }
        }
      }
    }
    if (!consumed) survivors.push(puddle);
  }
  race.puddles = survivors;
  return events;
}
export function updateProjectiles(race, dt) {
  const events = [];
  const survivors = [];
  for (const proj of race.projectiles) {
    proj.age += dt;
    if (proj.age >= proj.lifetime) {
      events.push({ type: "comet-expire", projectileId: proj.id });
      continue;
    }
    if (proj.homing > 0) {
      let target = proj.targetId ? race.karts.find((k) => k.id === proj.targetId) : null;
      if (!target || target.finished) {
        let bestScore = Infinity;
        for (const kart of race.karts) {
          if (kart.id === proj.ownerId || kart.finished) continue;
          const dx = kart.x - proj.x;
          const dy = kart.y - proj.y;
          const d = Math.hypot(dx, dy);
          if (d > 130) continue;
          const headingDot = (dx * proj.vx + dy * proj.vy) / Math.max(1, d * Math.hypot(proj.vx, proj.vy));
          if (headingDot < 0.35) continue;
          const score = d - headingDot * 40;
          if (score < bestScore) { bestScore = score; target = kart; }
        }
        proj.targetId = target ? target.id : null;
      }
      if (target) {
        const speed = Math.hypot(proj.vx, proj.vy) || 90;
        const desired = Math.atan2(target.y - proj.y, target.x - proj.x);
        const current = Math.atan2(proj.vy, proj.vx);
        let diff = desired - current;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const turn = clamp(diff, -proj.homing * 2.4 * dt, proj.homing * 2.4 * dt);
        const angle = current + turn;
        proj.vx = Math.cos(angle) * speed;
        proj.vy = Math.sin(angle) * speed;
        proj.heading = angle;
      }
    }
    proj.x += proj.vx * dt;
    proj.y += proj.vy * dt;
    if (race.track) {
      const near = race.track.spline.nearest(proj, proj.nearestIndex ?? -1, 72);
      proj.nearestIndex = near.index;
      if (Math.abs(near.lateral) > race.track.barrierDistance && proj.bounces > 0) {
        const side = Math.sign(near.lateral) || 1;
        const frame = near.frame;
        proj.x = frame.x + frame.nx * race.track.barrierDistance * side;
        proj.y = frame.y + frame.ny * race.track.barrierDistance * side;
        const outward = proj.vx * frame.nx * side + proj.vy * frame.ny * side;
        if (outward > 0) {
          proj.vx -= frame.nx * side * outward * 1.8;
          proj.vy -= frame.ny * side * outward * 1.8;
          proj.heading = Math.atan2(proj.vy, proj.vx);
          proj.bounces--;
          events.push({ type: "comet-bounce", projectileId: proj.id, bouncesLeft: proj.bounces });
        }
      }
    }
    let consumed = false;
    for (const kart of race.karts) {
      if (kart.finished) continue;
      if (kart.id === proj.ownerId && proj.age < 0.45) continue;
      if (dist(kart, proj) <= proj.radius + kart.radius) {
        if (kart.starTimer > 0) {
          events.push({ type: "comet-blocked-star", kartId: kart.id, projectileId: proj.id });
          consumed = true;
          break;
        }
        const spun = applySpin(kart, 1.25, proj.vx >= 0 ? 1 : -1);
        if (spun) {
          const owner = race.karts.find((k) => k.id === proj.ownerId);
          if (owner && owner.id !== kart.id) owner.statsRace.itemsHit++;
          events.push({ type: "comet-hit", kartId: kart.id, ownerId: proj.ownerId, projectileId: proj.id });
        } else {
          events.push({ type: "comet-blocked", kartId: kart.id, projectileId: proj.id });
        }
        consumed = true;
        break;
      }
    }
    if (!consumed) survivors.push(proj);
  }
  race.projectiles = survivors;
  return events;
}
export function clearTransientEntities(race) {
  race.puddles = [];
  race.projectiles = [];
}
export function itemBoxPickupCheck(race, kart) {
  if (!race.itemsEnabled) return null;
  if (kart.item || kart.pendingItem || kart.finished) return null;
  for (const box of race.track.itemBoxes) {
    if (!box.active) continue;
    if (dist(kart, box) <= box.radius + kart.radius) {
      box.active = false;
      box.respawnTimer = race.itemBoxRespawn ?? 6;
      const itemId = rollItem(race.rng, kart.position, race.karts.length, race.itemOptions || {});
      startItemRoulette(kart, itemId, 0.8);
      const event = { type: "item-box", kartId: kart.id, boxId: box.id, itemId, time: race.time };
      race.events.push(event);
      return event;
    }
  }
  return null;
}
export function describeItem(itemId) {
  const def = getItem(itemId);
  if (!def) return "No item";
  return `${def.icon} ${def.name} — ${def.description}`;
}
