import { Vec2, Rect, clamp } from "./math.mjs";
import { defineComponent } from "./ecs.mjs";
export const CollisionLayers = {
  DEFAULT: 1 << 0,
  PLAYER: 1 << 1,
  ENEMY: 1 << 2,
  PROJECTILE: 1 << 3,
  PICKUP: 1 << 4,
  WORLD: 1 << 5,
  TRIGGER: 1 << 6,
  UI: 1 << 7,
};
export function layerMask(...layers) {
  let mask = 0;
  for (const l of layers) mask |= l;
  return mask >>> 0;
}
export function layersCollide(aLayer, aMask, bLayer, bMask) {
  return (aMask & bLayer) !== 0 && (bMask & aLayer) !== 0;
}
export const Body = defineComponent("Body", () => ({
  x: 0, y: 0, w: 16, h: 16,
  offsetX: 0, offsetY: 0,
  vx: 0, vy: 0,
  ax: 0, ay: 0,
  gravityScale: 1,
  mass: 1,
  restitution: 0,
  friction: 0,
  drag: 0,
  maxSpeedX: Infinity,
  maxSpeedY: Infinity,
  isStatic: false,
  isTrigger: false,
  layer: CollisionLayers.DEFAULT,
  mask: 0xffffffff,
  grounded: false,
  touchingLeft: false,
  touchingRight: false,
  touchingCeiling: false,
  oneWay: false,
  enabled: true,
}), {
  serialize: (b) => ({
    x: b.x, y: b.y, w: b.w, h: b.h, offsetX: b.offsetX, offsetY: b.offsetY,
    vx: b.vx, vy: b.vy, gravityScale: b.gravityScale, mass: b.mass,
    restitution: b.restitution, friction: b.friction, drag: b.drag,
    isStatic: b.isStatic, isTrigger: b.isTrigger, layer: b.layer, mask: b.mask,
    oneWay: b.oneWay, enabled: b.enabled,
    maxSpeedX: Number.isFinite(b.maxSpeedX) ? b.maxSpeedX : null,
    maxSpeedY: Number.isFinite(b.maxSpeedY) ? b.maxSpeedY : null,
  }),
  deserialize: (raw) => {
    const b = Body.create(raw);
    b.maxSpeedX = raw.maxSpeedX ?? Infinity;
    b.maxSpeedY = raw.maxSpeedY ?? Infinity;
    b.ax = 0; b.ay = 0; b.grounded = false;
    return b;
  },
});
export function bodyRect(body) {
  return new Rect(body.x + body.offsetX, body.y + body.offsetY, body.w, body.h);
}
export function setBodyRect(body, rect) {
  body.x = rect.x - body.offsetX;
  body.y = rect.y - body.offsetY;
}
export class SpatialHash {
  constructor(cellSize = 64) {
    this.cellSize = cellSize;
    this.cells = new Map();
    this.entries = new Map();
  }
  cellKey(cx, cy) { return `${cx},${cy}`; }
  cellsForRect(rect) {
    const x0 = Math.floor(rect.x / this.cellSize);
    const y0 = Math.floor(rect.y / this.cellSize);
    const x1 = Math.floor((rect.right - 1e-9) / this.cellSize);
    const y1 = Math.floor((rect.bottom - 1e-9) / this.cellSize);
    const keys = [];
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) keys.push(this.cellKey(cx, cy));
    }
    return keys;
  }
  insert(id, rect) {
    this.remove(id);
    const keys = this.cellsForRect(rect);
    this.entries.set(id, { rect: rect.clone(), keys });
    for (const key of keys) {
      if (!this.cells.has(key)) this.cells.set(key, new Set());
      this.cells.get(key).add(id);
    }
  }
  remove(id) {
    const entry = this.entries.get(id);
    if (!entry) return false;
    for (const key of entry.keys) {
      const set = this.cells.get(key);
      if (set) {
        set.delete(id);
        if (set.size === 0) this.cells.delete(key);
      }
    }
    this.entries.delete(id);
    return true;
  }
  update(id, rect) { this.insert(id, rect); }
  query(rect) {
    const found = new Set();
    for (const key of this.cellsForRect(rect)) {
      const set = this.cells.get(key);
      if (!set) continue;
      for (const id of set) {
        const entry = this.entries.get(id);
        if (entry && entry.rect.intersects(rect)) found.add(id);
      }
    }
    return [...found].sort((a, b) => a - b);
  }
  queryPoint(point) {
    const key = this.cellKey(Math.floor(point.x / this.cellSize), Math.floor(point.y / this.cellSize));
    const set = this.cells.get(key);
    if (!set) return [];
    return [...set].filter((id) => this.entries.get(id).rect.containsPoint(point)).sort((a, b) => a - b);
  }
  clear() {
    this.cells.clear();
    this.entries.clear();
  }
  get size() { return this.entries.size; }
}
export function aabbOverlap(a, b) {
  return a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y;
}
export function aabbPenetration(a, b) {
  const dx1 = b.right - a.x;
  const dx2 = a.right - b.x;
  const dy1 = b.bottom - a.y;
  const dy2 = a.bottom - b.y;
  if (dx1 <= 0 || dx2 <= 0 || dy1 <= 0 || dy2 <= 0) return null;
  const minX = Math.min(dx1, dx2);
  const minY = Math.min(dy1, dy2);
  if (minX < minY) {
    return { axis: "x", depth: minX, normal: new Vec2(dx1 < dx2 ? 1 : -1, 0) };
  }
  return { axis: "y", depth: minY, normal: new Vec2(0, dy1 < dy2 ? 1 : -1) };
}
export function sweepAABB(moving, velocity, target, dt) {
  const dx = velocity.x * dt;
  const dy = velocity.y * dt;
  if (dx === 0 && dy === 0) {
    if (aabbOverlap(moving, target)) return { time: 0, normal: new Vec2(0, -1), point: moving.center };
    return null;
  }
  const expanded = new Rect(
    target.x - moving.w, target.y - moving.h,
    target.w + moving.w, target.h + moving.h,
  );
  const origin = new Vec2(moving.x, moving.y);
  const hit = rayVsRect(origin, new Vec2(dx, dy), expanded);
  if (!hit || hit.time < 0 || hit.time > 1) return null;
  return {
    time: hit.time,
    normal: hit.normal,
    point: new Vec2(moving.centerX + dx * hit.time, moving.centerY + dy * hit.time),
  };
}
export function rayVsRect(origin, direction, rect) {
  let tMin = -Infinity;
  let tMax = Infinity;
  let normal = new Vec2(0, 0);
  if (direction.x === 0) {
    if (origin.x < rect.x || origin.x > rect.right) return null;
  } else {
    const inv = 1 / direction.x;
    let t1 = (rect.x - origin.x) * inv;
    let t2 = (rect.right - origin.x) * inv;
    let n = new Vec2(-1, 0);
    if (t1 > t2) {
      const tmp = t1; t1 = t2; t2 = tmp;
      n = new Vec2(1, 0);
    }
    if (t1 > tMin) { tMin = t1; normal = n; }
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }
  if (direction.y === 0) {
    if (origin.y < rect.y || origin.y > rect.bottom) return null;
  } else {
    const inv = 1 / direction.y;
    let t1 = (rect.y - origin.y) * inv;
    let t2 = (rect.bottom - origin.y) * inv;
    let n = new Vec2(0, -1);
    if (t1 > t2) {
      const tmp = t1; t1 = t2; t2 = tmp;
      n = new Vec2(0, 1);
    }
    if (t1 > tMin) { tMin = t1; normal = n; }
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }
  if (tMax < 0) return null;
  const time = tMin >= 0 ? tMin : 0;
  return { time, normal, point: origin.add(direction.scale(time)) };
}
export function circleVsRect(center, radius, rect) {
  const closest = rect.clampPoint(center);
  const delta = center.sub(closest);
  const distSq = delta.lengthSq();
  if (distSq > radius * radius) return null;
  if (distSq === 0) {
    const left = center.x - rect.x;
    const right = rect.right - center.x;
    const top = center.y - rect.y;
    const bottom = rect.bottom - center.y;
    const min = Math.min(left, right, top, bottom);
    if (min === left) return { normal: new Vec2(-1, 0), depth: radius + left, point: closest };
    if (min === right) return { normal: new Vec2(1, 0), depth: radius + right, point: closest };
    if (min === top) return { normal: new Vec2(0, -1), depth: radius + top, point: closest };
    return { normal: new Vec2(0, 1), depth: radius + bottom, point: closest };
  }
  const dist = Math.sqrt(distSq);
  return { normal: delta.scale(1 / dist), depth: radius - dist, point: closest };
}
export class PhysicsWorld {
  constructor(options = {}) {
    this.gravity = options.gravity ?? new Vec2(0, 980);
    this.cellSize = options.cellSize ?? 64;
    this.hash = new SpatialHash(this.cellSize);
    this.staticRects = [];
    this.nextStaticId = -1;
    this.contacts = [];
    this.previousPairs = new Set();
    this.substeps = options.substeps ?? 1;
    this.tilemap = options.tilemap ?? null;
    this.tileLayers = options.tileLayers ?? null;
  }
  addStatic(rect, options = {}) {
    const id = this.nextStaticId;
    this.nextStaticId -= 1;
    const entry = {
      id,
      rect: rect.clone(),
      layer: options.layer ?? CollisionLayers.WORLD,
      mask: options.mask ?? 0xffffffff,
      isTrigger: options.isTrigger ?? false,
      oneWay: options.oneWay ?? false,
      restitution: options.restitution ?? 0,
      friction: options.friction ?? 0,
      userData: options.userData ?? null,
    };
    this.staticRects.push(entry);
    return entry;
  }
  removeStatic(id) {
    const before = this.staticRects.length;
    this.staticRects = this.staticRects.filter((s) => s.id !== id);
    return this.staticRects.length !== before;
  }
  clearStatics() { this.staticRects = []; }
  collidersForRect(rect, selfEntity, body) {
    const out = [];
    for (const s of this.staticRects) {
      if (!layersCollide(body.layer, body.mask, s.layer, s.mask)) continue;
      if (s.rect.intersects(rect.expand(2))) out.push({ kind: "static", entity: s.id, rect: s.rect, ...s });
    }
    if (this.tilemap) {
      for (const tile of this.tilemap.solidRectsInRegion(rect.expand(2), this.tileLayers)) {
        out.push({
          kind: "tile", entity: null, rect: tile.rect, layer: CollisionLayers.WORLD,
          mask: 0xffffffff, isTrigger: false, oneWay: tile.properties.oneWay === true,
          restitution: 0, friction: tile.properties.friction ?? 0, tile,
        });
      }
    }
    return out;
  }
  step(world, BodyType, dt, context = {}) {
    const subDt = dt / this.substeps;
    const allContacts = [];
    for (let s = 0; s < this.substeps; s++) {
      allContacts.push(...this.substep(world, BodyType, subDt));
    }
    this.contacts = allContacts;
    const currentPairs = new Set(allContacts.map((c) => `${c.a}:${c.b}:${c.kind}`));
    for (const contact of allContacts) {
      const key = `${contact.a}:${contact.b}:${contact.kind}`;
      contact.phase = this.previousPairs.has(key) ? "stay" : "enter";
      world.events.emit(contact.isTrigger ? "trigger" : "collision", contact);
    }
    for (const key of this.previousPairs) {
      if (!currentPairs.has(key)) {
        const [a, b, kind] = key.split(":");
        world.events.emit("collision:exit", { a: Number(a), b: b === "null" ? null : Number(b), kind });
      }
    }
    this.previousPairs = currentPairs;
    if (context.contacts) context.contacts.push(...allContacts);
    return allContacts;
  }
  substep(world, BodyType, dt) {
    const contacts = [];
    const entities = world.query([BodyType]).entities().sort((a, b) => a - b);
    this.hash.clear();
    for (const entity of entities) {
      const body = world.get(entity, BodyType);
      if (body.enabled) this.hash.insert(entity, bodyRect(body));
    }
    for (const entity of entities) {
      const body = world.get(entity, BodyType);
      if (!body.enabled || body.isStatic) continue;
      body.grounded = false;
      body.touchingLeft = false;
      body.touchingRight = false;
      body.touchingCeiling = false;
      body.vx += (this.gravity.x * body.gravityScale + body.ax) * dt;
      body.vy += (this.gravity.y * body.gravityScale + body.ay) * dt;
      if (body.drag > 0) {
        const factor = Math.max(0, 1 - body.drag * dt);
        body.vx *= factor;
        body.vy *= factor;
      }
      body.vx = clamp(body.vx, -body.maxSpeedX, body.maxSpeedX);
      body.vy = clamp(body.vy, -body.maxSpeedY, body.maxSpeedY);
      body.ax = 0;
      body.ay = 0;
      this.moveAxis(world, BodyType, entity, body, body.vx * dt, 0, contacts);
      this.moveAxis(world, BodyType, entity, body, 0, body.vy * dt, contacts);
      this.hash.update(entity, bodyRect(body));
    }
    this.resolveDynamicPairs(world, BodyType, entities, contacts);
    return contacts;
  }
  moveAxis(world, BodyType, entity, body, dx, dy, contacts) {
    if (dx === 0 && dy === 0) return;
    const previousBottom = bodyRect(body).bottom;
    body.x += dx;
    body.y += dy;
    let rect = bodyRect(body);
    const colliders = this.collidersForRect(rect, entity, body);
    const dynamicIds = this.hash.query(rect);
    for (const otherId of dynamicIds) {
      if (otherId === entity) continue;
      const other = world.get(otherId, BodyType);
      if (!other || !other.enabled) continue;
      if (!layersCollide(body.layer, body.mask, other.layer, other.mask)) continue;
      colliders.push({
        kind: "body", entity: otherId, rect: bodyRect(other),
        isTrigger: other.isTrigger, oneWay: other.oneWay,
        restitution: other.restitution, friction: other.friction, body: other,
      });
    }
    for (const collider of colliders) {
      rect = bodyRect(body);
      if (!aabbOverlap(rect, collider.rect)) continue;
      const isTrigger = body.isTrigger || collider.isTrigger;
      if (collider.oneWay) {
        if (dy <= 0) continue;
        if (previousBottom > collider.rect.y + 0.01) continue;
      }
      const pen = aabbPenetration(rect, collider.rect);
      if (!pen) continue;
      const contact = {
        a: entity,
        b: collider.entity,
        kind: collider.kind,
        normal: pen.normal.clone(),
        depth: pen.depth,
        isTrigger,
        point: rect.intersection(collider.rect)?.center ?? rect.center,
        tile: collider.tile ?? null,
      };
      contacts.push(contact);
      if (isTrigger) continue;
      if (collider.kind === "body" && collider.body && !collider.body.isStatic) continue;
      if (dx !== 0) {
        if (dx > 0) {
          body.x = collider.rect.x - body.w - body.offsetX;
          body.touchingRight = true;
        } else {
          body.x = collider.rect.right - body.offsetX;
          body.touchingLeft = true;
        }
        if (body.restitution > 0 || collider.restitution > 0) {
          body.vx = -body.vx * Math.max(body.restitution, collider.restitution);
        } else {
          body.vx = 0;
        }
      }
      if (dy !== 0) {
        if (dy > 0) {
          body.y = collider.rect.y - body.h - body.offsetY;
          body.grounded = true;
        } else {
          body.y = collider.rect.bottom - body.offsetY;
          body.touchingCeiling = true;
        }
        const friction = Math.max(body.friction, collider.friction ?? 0);
        if (friction > 0 && dy > 0) body.vx *= Math.max(0, 1 - friction);
        if (body.restitution > 0 || collider.restitution > 0) {
          body.vy = -body.vy * Math.max(body.restitution, collider.restitution);
          if (Math.abs(body.vy) < 1) body.vy = 0;
        } else {
          body.vy = 0;
        }
      }
    }
  }
  resolveDynamicPairs(world, BodyType, entities, contacts) {
    const seen = new Set();
    for (const entity of entities) {
      const body = world.get(entity, BodyType);
      if (!body.enabled) continue;
      const rect = bodyRect(body);
      for (const otherId of this.hash.query(rect)) {
        if (otherId <= entity) continue;
        const key = `${entity}:${otherId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const other = world.get(otherId, BodyType);
        if (!other || !other.enabled) continue;
        if (!layersCollide(body.layer, body.mask, other.layer, other.mask)) continue;
        const otherRect = bodyRect(other);
        const pen = aabbPenetration(rect, otherRect);
        if (!pen) continue;
        const isTrigger = body.isTrigger || other.isTrigger;
        contacts.push({
          a: entity, b: otherId, kind: "body", normal: pen.normal.clone(),
          depth: pen.depth, isTrigger, point: rect.intersection(otherRect)?.center ?? rect.center, tile: null,
        });
        if (isTrigger) continue;
        if (body.isStatic && other.isStatic) continue;
        const totalInverse = (body.isStatic ? 0 : 1 / body.mass) + (other.isStatic ? 0 : 1 / other.mass);
        if (totalInverse === 0) continue;
        const push = pen.normal.scale(pen.depth);
        if (!body.isStatic) {
          const share = (1 / body.mass) / totalInverse;
          body.x -= push.x * share;
          body.y -= push.y * share;
          if (pen.axis === "x") body.vx = 0;
          if (pen.axis === "y") {
            if (pen.normal.y < 0) body.grounded = true;
            body.vy = 0;
          }
        }
        if (!other.isStatic) {
          const share = (1 / other.mass) / totalInverse;
          other.x += push.x * share;
          other.y += push.y * share;
          if (pen.axis === "x") other.vx = 0;
          if (pen.axis === "y") {
            if (pen.normal.y > 0) other.grounded = true;
            other.vy = 0;
          }
        }
      }
    }
  }
  raycast(world, BodyType, origin, direction, maxDistance, mask = 0xffffffff) {
    const dir = direction.normalized();
    if (dir.isZero()) return null;
    const scaled = dir.scale(maxDistance);
    let best = null;
    const consider = (rect, entity, kind) => {
      const hit = rayVsRect(origin, scaled, rect);
      if (!hit || hit.time < 0 || hit.time > 1) return;
      const distance = hit.time * maxDistance;
      if (!best || distance < best.distance) {
        best = { entity, kind, distance, point: hit.point, normal: hit.normal };
      }
    };
    for (const s of this.staticRects) {
      if ((mask & s.layer) === 0) continue;
      consider(s.rect, s.id, "static");
    }
    if (world && BodyType) {
      world.query([BodyType]).forEach((entity, body) => {
        if (!body.enabled || (mask & body.layer) === 0) return;
        consider(bodyRect(body), entity, "body");
      });
    }
    if (this.tilemap) {
      const tileHit = this.tilemap.raycastTiles(origin, dir, maxDistance, this.tileLayers);
      if (tileHit && (!best || tileHit.distance < best.distance)) {
        best = { entity: null, kind: "tile", ...tileHit };
      }
    }
    return best;
  }
  overlapRect(world, BodyType, rect, mask = 0xffffffff) {
    const out = [];
    for (const s of this.staticRects) {
      if ((mask & s.layer) !== 0 && s.rect.intersects(rect)) out.push({ entity: s.id, kind: "static", rect: s.rect });
    }
    if (world && BodyType) {
      world.query([BodyType]).forEach((entity, body) => {
        if (body.enabled && (mask & body.layer) !== 0 && bodyRect(body).intersects(rect)) {
          out.push({ entity, kind: "body", rect: bodyRect(body) });
        }
      });
    }
    return out;
  }
  overlapCircle(world, BodyType, center, radius, mask = 0xffffffff) {
    const bounds = new Rect(center.x - radius, center.y - radius, radius * 2, radius * 2);
    return this.overlapRect(world, BodyType, bounds, mask)
      .filter((entry) => circleVsRect(center, radius, entry.rect) !== null);
  }
}
export function physicsSystem(physics) {
  return (world, dt, context) => physics.step(world, Body, dt, context);
}
export function applyImpulse(body, ix, iy) {
  if (body.isStatic) return body;
  body.vx += ix / body.mass;
  body.vy += iy / body.mass;
  return body;
}
export function applyForce(body, fx, fy) {
  if (body.isStatic) return body;
  body.ax += fx / body.mass;
  body.ay += fy / body.mass;
  return body;
}
