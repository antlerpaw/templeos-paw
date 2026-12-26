import { key, linePoints, parseKey } from "./grid.mjs";

const OCTANTS = [
  [1, 0, 0, 1], [0, 1, 1, 0], [0, -1, 1, 0], [-1, 0, 0, 1],
  [-1, 0, 0, -1], [0, -1, -1, 0], [0, 1, -1, 0], [1, 0, 0, -1],
];
function castLight(grid, origin, radius, row, startSlope, endSlope, transform, visible) {
  if (startSlope < endSlope) return;
  const [xx, xy, yx, yy] = transform;
  let newStart = startSlope;
  for (let distance = row; distance <= radius; distance++) {
    let blocked = false;
    const dy = -distance;
    for (let dx = -distance; dx <= 0; dx++) {
      const x = origin.x + dx * xx + dy * xy;
      const y = origin.y + dx * yx + dy * yy;
      const leftSlope = (dx - 0.5) / (dy + 0.5);
      const rightSlope = (dx + 0.5) / (dy - 0.5);
      if (startSlope < rightSlope) continue;
      if (endSlope > leftSlope) break;
      if (dx * dx + dy * dy <= radius * radius) {
        visible.add(key(x, y));
      }
      const opaque = grid.isOpaque(x, y);
      if (blocked) {
        if (opaque) {
          newStart = rightSlope;
          continue;
        }
        blocked = false;
        startSlope = newStart;
      } else if (opaque && distance < radius) {
        blocked = true;
        castLight(grid, origin, radius, distance + 1, startSlope, leftSlope, transform, visible);
        newStart = rightSlope;
      }
    }
    if (blocked) break;
  }
}
export function computeFov(grid, origin, radius = 8) {
  const visible = new Set();
  if (!grid.inBounds(origin.x, origin.y)) return visible;
  visible.add(key(origin.x, origin.y));
  for (const transform of OCTANTS) {
    castLight(grid, origin, radius, 1, 1.0, 0.0, transform, visible);
  }
  return visible;
}
export function fovGrid(grid, origin, radius = 8) {
  const visible = computeFov(grid, origin, radius);
  const rows = [];
  for (let y = 0; y < grid.height; y++) {
    const row = new Uint8Array(grid.width);
    for (let x = 0; x < grid.width; x++) {
      row[x] = visible.has(key(x, y)) ? 1 : 0;
    }
    rows.push(row);
  }
  return rows;
}
export function hasLineOfSight(grid, from, to, options = {}) {
  const points = linePoints(from.x, from.y, to.x, to.y);
  for (let i = 1; i < points.length - 1; i++) {
    const point = points[i];
    if (grid.isOpaque(point.x, point.y)) {
      if (options.ignoreDoors && grid.get(point.x, point.y) === 2) continue;
      return false;
    }
  }
  if (options.maxDistance !== undefined) {
    const dist = Math.hypot(to.x - from.x, to.y - from.y);
    if (dist > options.maxDistance) return false;
  }
  return true;
}
export function canSee(grid, observer, target, radius, options = {}) {
  const dist = Math.hypot(target.x - observer.x, target.y - observer.y);
  if (dist > radius) return false;
  if (options.facing !== undefined && dist > 1.5) {
    const angleTo = Math.atan2(target.y - observer.y, target.x - observer.x);
    let diff = Math.abs(angleTo - options.facing);
    while (diff > Math.PI) diff = Math.abs(diff - Math.PI * 2);
    const halfFov = (options.fovAngle ?? Math.PI * 0.75) / 2;
    if (diff > halfFov) return false;
  }
  return hasLineOfSight(grid, observer, target, options);
}
export function visibleActors(grid, observer, actors, radius) {
  return actors.filter(
    (actor) => actor.alive !== false && canSee(grid, observer, actor, radius),
  );
}
export class VisibilityMap {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.visible = new Set();
    this.explored = new Set();
    this.lastSeenTiles = new Map();
  }
  update(grid, origin, radius = 8) {
    this.visible = computeFov(grid, origin, radius);
    const newlyExplored = [];
    for (const id of this.visible) {
      if (!this.explored.has(id)) newlyExplored.push(parseKey(id));
      this.explored.add(id);
      const point = parseKey(id);
      this.lastSeenTiles.set(id, grid.get(point.x, point.y));
    }
    return { visible: this.visible, newlyExplored };
  }
  isVisible(x, y) {
    return this.visible.has(key(x, y));
  }
  isExplored(x, y) {
    return this.explored.has(key(x, y));
  }
  exploredRatio(totalWalkable) {
    if (!totalWalkable) return 0;
    return Math.min(1, this.explored.size / totalWalkable);
  }
  forget() {
    this.visible.clear();
    this.explored.clear();
    this.lastSeenTiles.clear();
  }
  toJSON() {
    return {
      width: this.width,
      height: this.height,
      explored: [...this.explored],
      lastSeenTiles: [...this.lastSeenTiles.entries()],
    };
  }
  static fromJSON(data) {
    const map = new VisibilityMap(data.width, data.height);
    map.explored = new Set(data.explored ?? []);
    map.lastSeenTiles = new Map(data.lastSeenTiles ?? []);
    return map;
  }
}
export function lightLevelAt(grid, sources, x, y) {
  let level = 0;
  for (const source of sources) {
    const dist = Math.hypot(x - source.x, y - source.y);
    const radius = source.radius ?? 6;
    if (dist > radius) continue;
    if (!hasLineOfSight(grid, source, { x, y })) continue;
    const falloff = 1 - dist / (radius + 1);
    level = Math.max(level, (source.intensity ?? 1) * falloff);
  }
  return Math.min(1, level);
}
export function computeLighting(grid, sources) {
  const levels = new Map();
  for (const source of sources) {
    const radius = source.radius ?? 6;
    const visible = computeFov(grid, source, radius);
    for (const id of visible) {
      const point = parseKey(id);
      const dist = Math.hypot(point.x - source.x, point.y - source.y);
      const value = (source.intensity ?? 1) * (1 - dist / (radius + 1));
      if (value > (levels.get(id) ?? 0)) levels.set(id, value);
    }
  }
  return levels;
}
