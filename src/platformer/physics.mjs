import { Tile, TILE_SIZE, tileDef } from "./tiles.mjs";
import { clamp, rectsOverlap } from "./math.mjs";
export const DEFAULT_GRAVITY = 900;
export const MAX_FALL_SPEED = 520;
export function createBody(x, y, w, h, options = {}) {
  return {
    x,
    y,
    w,
    h,
    vx: options.vx ?? 0,
    vy: options.vy ?? 0,
    onGround: false,
    wasOnGround: false,
    hitLeft: false,
    hitRight: false,
    hitCeiling: false,
    groundTile: Tile.Empty,
    groundTx: -1,
    groundTy: -1,
    groundPlatform: null,
    conveyorVx: 0,
    frictionScale: 1,
    onSlope: false,
    slopeDir: 0,
    dropTimer: 0,
    gravityScale: options.gravityScale ?? 1,
    maxFall: options.maxFall ?? MAX_FALL_SPEED,
    facing: options.facing ?? 1,
  };
}
export function bodyRect(body) {
  return { x: body.x, y: body.y, w: body.w, h: body.h };
}
export function bodyCenter(body) {
  return { x: body.x + body.w / 2, y: body.y + body.h / 2 };
}
export function applyGravity(body, dt, gravity = DEFAULT_GRAVITY) {
  body.vy += gravity * body.gravityScale * dt;
  if (body.vy > body.maxFall) {
    body.vy = body.maxFall;
  }
  return body.vy;
}
export class MovingPlatform {
  constructor(options) {
    this.x = options.x;
    this.y = options.y;
    this.w = options.w ?? TILE_SIZE * 3;
    this.h = options.h ?? 8;
    this.fromX = options.fromX ?? options.x;
    this.fromY = options.fromY ?? options.y;
    this.toX = options.toX ?? options.x;
    this.toY = options.toY ?? options.y;
    this.speed = options.speed ?? 42;
    this.pauseTime = options.pauseTime ?? 0.45;
    this.phase = options.phase ?? 0;
    this.direction = 1;
    this.pauseTimer = 0;
    this.dx = 0;
    this.dy = 0;
    this.vx = 0;
    this.vy = 0;
    this.kind = options.kind ?? "cloudLift";
    this.oneWay = options.oneWay ?? true;
    const spanX = this.toX - this.fromX;
    const spanY = this.toY - this.fromY;
    this.pathLength = Math.hypot(spanX, spanY);
    this.distance = this.phase * this.pathLength;
    this.placeAtDistance();
  }
  placeAtDistance() {
    if (this.pathLength === 0) {
      this.x = this.fromX;
      this.y = this.fromY;
      return;
    }
    const t = clamp(this.distance / this.pathLength, 0, 1);
    this.x = this.fromX + (this.toX - this.fromX) * t;
    this.y = this.fromY + (this.toY - this.fromY) * t;
  }
  update(dt) {
    const previousX = this.x;
    const previousY = this.y;
    if (this.pathLength > 0) {
      if (this.pauseTimer > 0) {
        this.pauseTimer -= dt;
      } else {
        this.distance += this.direction * this.speed * dt;
        if (this.distance >= this.pathLength) {
          this.distance = this.pathLength;
          this.direction = -1;
          this.pauseTimer = this.pauseTime;
        }
        if (this.distance <= 0) {
          this.distance = 0;
          this.direction = 1;
          this.pauseTimer = this.pauseTime;
        }
        this.placeAtDistance();
      }
    }
    this.dx = this.x - previousX;
    this.dy = this.y - previousY;
    this.vx = dt > 0 ? this.dx / dt : 0;
    this.vy = dt > 0 ? this.dy / dt : 0;
    return { dx: this.dx, dy: this.dy };
  }
  rect() {
    return { x: this.x, y: this.y, w: this.w, h: this.h };
  }
  carries(body) {
    const feet = body.y + body.h;
    const horizontal = body.x + body.w > this.x + 1 && body.x < this.x + this.w - 1;
    return horizontal && Math.abs(feet - this.y) <= 2.5 && body.vy >= -1;
  }
  serialize() {
    return {
      x: this.x, y: this.y, w: this.w, h: this.h,
      fromX: this.fromX, fromY: this.fromY, toX: this.toX, toY: this.toY,
      speed: this.speed, pauseTime: this.pauseTime, distance: this.distance,
      direction: this.direction, pauseTimer: this.pauseTimer, kind: this.kind,
    };
  }
  static deserialize(data) {
    const platform = new MovingPlatform(data);
    platform.distance = data.distance ?? 0;
    platform.direction = data.direction ?? 1;
    platform.pauseTimer = data.pauseTimer ?? 0;
    platform.placeAtDistance();
    return platform;
  }
}
export function platformFromEntity(entity, tileSize = TILE_SIZE) {
  const horizontal = entity.kind === "movingH";
  const range = (entity.props?.range ?? 4) * tileSize;
  const speed = entity.props?.speed ?? 44;
  const startX = entity.tx * tileSize - tileSize;
  const startY = entity.ty * tileSize;
  return new MovingPlatform({
    x: startX,
    y: startY,
    w: tileSize * 3,
    h: 8,
    fromX: startX,
    fromY: startY,
    toX: horizontal ? startX + range : startX,
    toY: horizontal ? startY : startY - range,
    speed,
    kind: horizontal ? "cloudFerry" : "cloudLift",
  });
}
function solidTilesOverlapping(body, map) {
  return map.tilesInRect(bodyRect(body)).filter((tile) => tileDef(tile.code).solid);
}
function resolveHorizontal(body, map) {
  body.hitLeft = false;
  body.hitRight = false;
  const tiles = solidTilesOverlapping(body, map);
  for (const tile of tiles) {
    const tileLeft = tile.tx * TILE_SIZE;
    const tileRight = tileLeft + TILE_SIZE;
    const tileTop = tile.ty * TILE_SIZE;
    const tileBottom = tileTop + TILE_SIZE;
    const verticalOverlap = Math.min(body.y + body.h, tileBottom) - Math.max(body.y, tileTop);
    if (verticalOverlap <= 0.01) {
      continue;
    }
    if (body.vx > 0 && body.x + body.w > tileLeft && body.x < tileLeft) {
      body.x = tileLeft - body.w;
      body.hitRight = true;
      body.vx = 0;
    } else if (body.vx < 0 && body.x < tileRight && body.x + body.w > tileRight) {
      body.x = tileRight;
      body.hitLeft = true;
      body.vx = 0;
    } else if (body.vx === 0) {
      const centerDelta = body.x + body.w / 2 - (tileLeft + TILE_SIZE / 2);
      if (centerDelta < 0) {
        body.x = tileLeft - body.w;
        body.hitRight = true;
      } else {
        body.x = tileRight;
        body.hitLeft = true;
      }
    }
  }
}
function landingCandidates(body, map, previousBottom) {
  const candidates = [];
  const startTx = Math.floor(body.x / TILE_SIZE);
  const endTx = Math.floor((body.x + body.w - 0.001) / TILE_SIZE);
  const startTy = Math.floor(body.y / TILE_SIZE);
  const endTy = Math.floor((body.y + body.h - 0.001) / TILE_SIZE);
  for (let ty = startTy; ty <= endTy + 1; ty += 1) {
    for (let tx = startTx; tx <= endTx; tx += 1) {
      const code = map.get(tx, ty);
      const def = tileDef(code);
      const tileTop = ty * TILE_SIZE;
      if (def.solid) {
        candidates.push({ surfaceY: tileTop, tx, ty, code, kind: "solid" });
      } else if (def.oneWay) {
        if (body.dropTimer <= 0 && previousBottom <= tileTop + 4) {
          candidates.push({ surfaceY: tileTop, tx, ty, code, kind: "oneWay" });
        }
      } else if (def.slope) {
        const centerX = body.x + body.w / 2;
        const surfaceY = map.slopeSurfaceY(tx, ty, centerX);
        if (surfaceY !== null && previousBottom <= surfaceY + 12) {
          candidates.push({ surfaceY, tx, ty, code, kind: "slope" });
        }
      } else if (def.bounce) {
        candidates.push({ surfaceY: tileTop + 6, tx, ty, code, kind: "bounce" });
      }
    }
  }
  return candidates;
}
function resolveVertical(body, map, platforms, previousBottom, events) {
  body.hitCeiling = false;
  const wasGrounded = body.wasOnGround;
  body.onGround = false;
  body.onSlope = false;
  body.slopeDir = 0;
  body.groundPlatform = null;
  if (body.vy < 0) {
    const tiles = solidTilesOverlapping(body, map);
    for (const tile of tiles) {
      const tileBottom = (tile.ty + 1) * TILE_SIZE;
      if (body.y < tileBottom && body.y + body.h > tileBottom) {
        body.y = tileBottom;
        body.vy = 0;
        body.hitCeiling = true;
        events.push({ type: "headBump", tx: tile.tx, ty: tile.ty, code: tile.code });
      }
    }
    return;
  }
  const bottom = body.y + body.h;
  let best = null;
  for (const candidate of landingCandidates(body, map, previousBottom)) {
    if (bottom >= candidate.surfaceY - 0.01 && previousBottom <= candidate.surfaceY + 12) {
      if (!best || candidate.surfaceY < best.surfaceY) {
        best = candidate;
      }
    }
  }
  for (const platform of platforms) {
    const horizontal = body.x + body.w > platform.x + 1 && body.x < platform.x + platform.w - 1;
    if (!horizontal) {
      continue;
    }
    if (bottom >= platform.y - 0.01 && previousBottom <= platform.y + 10) {
      if (!best || platform.y < best.surfaceY) {
        best = { surfaceY: platform.y, tx: -1, ty: -1, code: Tile.Empty, kind: "platform", platform };
      }
    }
  }
  if (!best && wasGrounded && body.vy >= 0) {
    const probe = { ...body, y: body.y + 7 };
    for (const candidate of landingCandidates(probe, map, previousBottom)) {
      const gap = candidate.surfaceY - bottom;
      if (gap >= -0.01 && gap <= 7) {
        if (!best || candidate.surfaceY < best.surfaceY) {
          best = candidate;
        }
      }
    }
  }
  if (best) {
    body.y = best.surfaceY - body.h;
    if (best.kind === "bounce") {
      body.vy = -tileDef(best.code).bounce;
      events.push({ type: "bounce", tx: best.tx, ty: best.ty, power: tileDef(best.code).bounce });
    } else {
      body.vy = 0;
      body.onGround = true;
    }
    body.groundTile = best.code;
    body.groundTx = best.tx;
    body.groundTy = best.ty;
    body.groundPlatform = best.platform ?? null;
    body.onSlope = best.kind === "slope";
    if (best.code === Tile.SlopeUp) {
      body.slopeDir = 1;
    }
    if (best.code === Tile.SlopeDown) {
      body.slopeDir = -1;
    }
    body.conveyorVx = tileDef(best.code).conveyor ?? 0;
    body.frictionScale = tileDef(best.code).frictionScale ?? 1;
  } else {
    body.conveyorVx = 0;
    body.frictionScale = 1;
    body.groundTile = Tile.Empty;
  }
}
export function moveBody(body, dt, map, platforms = [], events = []) {
  body.wasOnGround = body.onGround;
  if (body.dropTimer > 0) {
    body.dropTimer = Math.max(0, body.dropTimer - dt);
  }
  if (body.wasOnGround && body.conveyorVx !== 0) {
    body.x += body.conveyorVx * dt;
    resolveHorizontal(body, map);
  }
  body.x += body.vx * dt;
  resolveHorizontal(body, map);
  const previousBottom = body.y + body.h;
  body.y += body.vy * dt;
  resolveVertical(body, map, platforms, previousBottom, events);
  body.x = clamp(body.x, 0, Math.max(0, map.pixelWidth - body.w));
  if (body.x <= 0) {
    body.hitLeft = true;
  }
  if (body.x >= map.pixelWidth - body.w) {
    body.hitRight = true;
  }
  return {
    onGround: body.onGround,
    landed: body.onGround && !body.wasOnGround,
    leftGround: !body.onGround && body.wasOnGround,
    hitLeft: body.hitLeft,
    hitRight: body.hitRight,
    hitCeiling: body.hitCeiling,
    onSlope: body.onSlope,
    conveyorVx: body.conveyorVx,
    groundPlatform: body.groundPlatform,
  };
}
export function carryRiders(platforms, bodies) {
  for (const platform of platforms) {
    for (const body of bodies) {
      if (body.groundPlatform === platform || platform.carries(body)) {
        body.x += platform.dx;
        body.y += platform.dy;
        if (platform.dy > 0) {
          body.y = platform.y - body.h;
        }
      }
    }
  }
}
export function overlappingHazards(body, map) {
  const shrunk = { x: body.x + 2, y: body.y + 2, w: body.w - 4, h: body.h - 3 };
  return map.tilesInRect(shrunk).filter((tile) => tileDef(tile.code).hazard);
}
export function overlappingLadders(body, map) {
  return map.tilesInRect(bodyRect(body)).filter((tile) => tileDef(tile.code).ladder);
}
export function findGroundBelow(map, x, y, maxTiles = 40) {
  const tx = Math.floor(x / TILE_SIZE);
  const startTy = Math.floor(y / TILE_SIZE);
  for (let ty = startTy; ty < Math.min(map.height, startTy + maxTiles); ty += 1) {
    const code = map.get(tx, ty);
    const def = tileDef(code);
    if (def.solid || def.oneWay) {
      return { tx, ty, code, surfaceY: ty * TILE_SIZE };
    }
    if (def.slope) {
      return { tx, ty, code, surfaceY: map.slopeSurfaceY(tx, ty, x) };
    }
  }
  return null;
}
export function raycastTile(map, x1, y1, x2, y2, step = 4) {
  const length = Math.hypot(x2 - x1, y2 - y1);
  const steps = Math.max(1, Math.ceil(length / step));
  for (let index = 0; index <= steps; index += 1) {
    const t = index / steps;
    const x = x1 + (x2 - x1) * t;
    const y = y1 + (y2 - y1) * t;
    const { tx, ty } = map.worldToTile(x, y);
    if (tileDef(map.get(tx, ty)).solid) {
      return { tx, ty, x, y, distance: length * t };
    }
  }
  return null;
}
export function hasLineOfSight(map, x1, y1, x2, y2) {
  return raycastTile(map, x1, y1, x2, y2) === null;
}
export function bodiesOverlap(a, b, shrink = 0) {
  const rectA = { x: a.x + shrink, y: a.y + shrink, w: a.w - shrink * 2, h: a.h - shrink * 2 };
  const rectB = { x: b.x + shrink, y: b.y + shrink, w: b.w - shrink * 2, h: b.h - shrink * 2 };
  return rectsOverlap(rectA, rectB);
}
export function separateBodies(a, b, strength = 1) {
  if (!bodiesOverlap(a, b)) {
    return false;
  }
  const centerA = bodyCenter(a);
  const centerB = bodyCenter(b);
  const direction = centerA.x <= centerB.x ? -1 : 1;
  const overlapX = (a.w + b.w) / 2 - Math.abs(centerA.x - centerB.x);
  a.x += direction * overlapX * 0.5 * strength;
  b.x -= direction * overlapX * 0.5 * strength;
  return true;
}
