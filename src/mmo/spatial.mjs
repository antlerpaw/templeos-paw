export class SpatialHash {
  constructor(cellSize = 8) {
    if (!(cellSize > 0)) {
      throw new RangeError("cellSize must be positive");
    }
    this.cellSize = cellSize;
    this.cells = new Map();
    this.positions = new Map();
    this.radii = new Map();
  }
  cellCoords(x, y) {
    return { cx: Math.floor(x / this.cellSize), cy: Math.floor(y / this.cellSize) };
  }
  cellKey(cx, cy) {
    return `${cx},${cy}`;
  }
  insert(id, x, y, radius = 0.45) {
    if (this.positions.has(id)) {
      this.remove(id);
    }
    const { cx, cy } = this.cellCoords(x, y);
    const key = this.cellKey(cx, cy);
    if (!this.cells.has(key)) {
      this.cells.set(key, new Set());
    }
    this.cells.get(key).add(id);
    this.positions.set(id, { x, y, cx, cy });
    this.radii.set(id, radius);
    return id;
  }
  remove(id) {
    const pos = this.positions.get(id);
    if (!pos) {
      return false;
    }
    const key = this.cellKey(pos.cx, pos.cy);
    const cell = this.cells.get(key);
    if (cell) {
      cell.delete(id);
      if (cell.size === 0) {
        this.cells.delete(key);
      }
    }
    this.positions.delete(id);
    this.radii.delete(id);
    return true;
  }
  move(id, x, y) {
    const pos = this.positions.get(id);
    if (!pos) {
      return this.insert(id, x, y, this.radii.get(id) ?? 0.45);
    }
    const { cx, cy } = this.cellCoords(x, y);
    if (cx !== pos.cx || cy !== pos.cy) {
      const radius = this.radii.get(id) ?? 0.45;
      this.remove(id);
      return this.insert(id, x, y, radius);
    }
    pos.x = x;
    pos.y = y;
    return id;
  }
  has(id) {
    return this.positions.has(id);
  }
  positionOf(id) {
    const pos = this.positions.get(id);
    return pos ? { x: pos.x, y: pos.y } : null;
  }
  queryRadius(x, y, radius) {
    const min = this.cellCoords(x - radius, y - radius);
    const max = this.cellCoords(x + radius, y + radius);
    const out = [];
    for (let cy = min.cy; cy <= max.cy; cy++) {
      for (let cx = min.cx; cx <= max.cx; cx++) {
        const cell = this.cells.get(this.cellKey(cx, cy));
        if (!cell) {
          continue;
        }
        for (const id of cell) {
          const pos = this.positions.get(id);
          const dist = Math.hypot(pos.x - x, pos.y - y);
          if (dist <= radius) {
            out.push({ id, x: pos.x, y: pos.y, distance: dist });
          }
        }
      }
    }
    out.sort((a, b) => a.distance - b.distance || a.id - b.id);
    return out;
  }
  queryRect(minX, minY, maxX, maxY) {
    const min = this.cellCoords(minX, minY);
    const max = this.cellCoords(maxX, maxY);
    const out = [];
    for (let cy = min.cy; cy <= max.cy; cy++) {
      for (let cx = min.cx; cx <= max.cx; cx++) {
        const cell = this.cells.get(this.cellKey(cx, cy));
        if (!cell) {
          continue;
        }
        for (const id of cell) {
          const pos = this.positions.get(id);
          if (pos.x >= minX && pos.x <= maxX && pos.y >= minY && pos.y <= maxY) {
            out.push({ id, x: pos.x, y: pos.y });
          }
        }
      }
    }
    out.sort((a, b) => a.id - b.id);
    return out;
  }
  nearest(x, y, options = {}) {
    const maxRadius = options.maxRadius ?? 64;
    const exclude = options.exclude ?? null;
    const filter = options.filter ?? null;
    let searchRadius = this.cellSize;
    while (searchRadius <= maxRadius) {
      const candidates = this.queryRadius(x, y, searchRadius);
      for (const candidate of candidates) {
        if (candidate.id === exclude) {
          continue;
        }
        if (filter && !filter(candidate.id)) {
          continue;
        }
        return candidate;
      }
      searchRadius *= 2;
    }
    return null;
  }
  kNearest(x, y, k, options = {}) {
    const radius = options.maxRadius ?? 128;
    const exclude = options.exclude ?? null;
    const filter = options.filter ?? null;
    const candidates = this.queryRadius(x, y, radius);
    const out = [];
    for (const candidate of candidates) {
      if (candidate.id === exclude) {
        continue;
      }
      if (filter && !filter(candidate.id)) {
        continue;
      }
      out.push(candidate);
      if (out.length >= k) {
        break;
      }
    }
    return out;
  }
  pairsWithin(radius) {
    const pairs = [];
    const seen = new Set();
    for (const [id, pos] of this.positions) {
      const neighbors = this.queryRadius(pos.x, pos.y, radius);
      for (const neighbor of neighbors) {
        if (neighbor.id === id) {
          continue;
        }
        const a = Math.min(id, neighbor.id);
        const b = Math.max(id, neighbor.id);
        const key = `${a}:${b}`;
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        pairs.push({ a, b, distance: neighbor.distance });
      }
    }
    pairs.sort((p, q) => p.distance - q.distance);
    return pairs;
  }
  clear() {
    this.cells.clear();
    this.positions.clear();
    this.radii.clear();
  }
  rebuild(entries) {
    this.clear();
    for (const entry of entries) {
      this.insert(entry.id, entry.x, entry.y, entry.radius ?? 0.45);
    }
    return this.positions.size;
  }
  stats() {
    let maxCellOccupancy = 0;
    for (const cell of this.cells.values()) {
      maxCellOccupancy = Math.max(maxCellOccupancy, cell.size);
    }
    return {
      entities: this.positions.size,
      cells: this.cells.size,
      cellSize: this.cellSize,
      maxCellOccupancy,
      averageOccupancy: this.cells.size ? this.positions.size / this.cells.size : 0,
    };
  }
}
export function circlesOverlap(a, b) {
  const dist = Math.hypot(a.x - b.x, a.y - b.y);
  return dist < a.radius + b.radius;
}
export function circleOverlapDepth(a, b) {
  const dist = Math.hypot(a.x - b.x, a.y - b.y);
  const depth = a.radius + b.radius - dist;
  return Math.max(0, depth);
}
export function aabbOverlap(a, b) {
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
}
export function pointInAabb(point, box) {
  return point.x >= box.minX && point.x <= box.maxX && point.y >= box.minY && point.y <= box.maxY;
}
export function pointInCircle(point, circle) {
  return Math.hypot(point.x - circle.x, point.y - circle.y) <= circle.radius;
}
export function closestPointOnSegment(point, a, b) {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lengthSq = abx * abx + aby * aby;
  if (lengthSq === 0) {
    return { x: a.x, y: a.y, t: 0 };
  }
  let t = ((point.x - a.x) * abx + (point.y - a.y) * aby) / lengthSq;
  t = Math.max(0, Math.min(1, t));
  return { x: a.x + abx * t, y: a.y + aby * t, t };
}
export function segmentCircleIntersection(a, b, circle) {
  const closest = closestPointOnSegment(circle, a, b);
  const dist = Math.hypot(circle.x - closest.x, circle.y - closest.y);
  return { hit: dist <= circle.radius, distance: dist, closest };
}
export function rayCircle(origin, direction, circle, maxDistance = Infinity) {
  const length = Math.hypot(direction.x, direction.y);
  if (length === 0) {
    return null;
  }
  const dx = direction.x / length;
  const dy = direction.y / length;
  const ox = circle.x - origin.x;
  const oy = circle.y - origin.y;
  const projection = ox * dx + oy * dy;
  if (projection < 0) {
    return null;
  }
  const perpendicularSq = ox * ox + oy * oy - projection * projection;
  const radiusSq = circle.radius * circle.radius;
  if (perpendicularSq > radiusSq) {
    return null;
  }
  const halfChord = Math.sqrt(radiusSq - perpendicularSq);
  const distance = projection - halfChord;
  if (distance > maxDistance) {
    return null;
  }
  return {
    distance: Math.max(0, distance),
    point: { x: origin.x + dx * distance, y: origin.y + dy * distance },
  };
}
export function angleDifference(a, b) {
  let diff = (b - a) % (Math.PI * 2);
  if (diff > Math.PI) {
    diff -= Math.PI * 2;
  }
  if (diff < -Math.PI) {
    diff += Math.PI * 2;
  }
  return diff;
}
export function isInCone(origin, facing, target, range, halfAngle) {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const dist = Math.hypot(dx, dy);
  if (dist > range) {
    return false;
  }
  if (dist === 0) {
    return true;
  }
  const targetAngle = Math.atan2(dy, dx);
  return Math.abs(angleDifference(facing, targetAngle)) <= halfAngle;
}
export function resolveCircleCollision(mover, obstacle, moverRadius, obstacleRadius) {
  const dx = mover.x - obstacle.x;
  const dy = mover.y - obstacle.y;
  const dist = Math.hypot(dx, dy);
  const minDist = moverRadius + obstacleRadius;
  if (dist >= minDist) {
    return { x: mover.x, y: mover.y, collided: false, push: 0 };
  }
  if (dist === 0) {
    return { x: mover.x + minDist, y: mover.y, collided: true, push: minDist };
  }
  const push = minDist - dist;
  return {
    x: mover.x + (dx / dist) * push,
    y: mover.y + (dy / dist) * push,
    collided: true,
    push,
  };
}
export function separateOverlappingPairs(positions, radii, iterations = 3) {
  let totalPushes = 0;
  for (let iteration = 0; iteration < iterations; iteration++) {
    const ids = [...positions.keys()].sort((a, b) => a - b);
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = positions.get(ids[i]);
        const b = positions.get(ids[j]);
        const ra = radii.get(ids[i]) ?? 0.45;
        const rb = radii.get(ids[j]) ?? 0.45;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        const minDist = ra + rb;
        if (dist >= minDist || dist === 0) {
          continue;
        }
        const overlap = (minDist - dist) / 2;
        const nx = dx / dist;
        const ny = dy / dist;
        a.x -= nx * overlap;
        a.y -= ny * overlap;
        b.x += nx * overlap;
        b.y += ny * overlap;
        totalPushes++;
      }
    }
  }
  return totalPushes;
}
