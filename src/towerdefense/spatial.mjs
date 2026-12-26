export class SpatialHash {
  constructor(cellSize = 2) {
    this.cellSize = cellSize;
    this.buckets = new Map();
    this.positions = new Map();
  }
  keyFor(x, y) {
    return Math.floor(x / this.cellSize) + "," + Math.floor(y / this.cellSize);
  }
  insert(id, x, y) {
    this.remove(id);
    const key = this.keyFor(x, y);
    if (!this.buckets.has(key)) this.buckets.set(key, new Set());
    this.buckets.get(key).add(id);
    this.positions.set(id, { x, y, key });
  }
  remove(id) {
    const pos = this.positions.get(id);
    if (!pos) return false;
    const bucket = this.buckets.get(pos.key);
    if (bucket) {
      bucket.delete(id);
      if (!bucket.size) this.buckets.delete(pos.key);
    }
    this.positions.delete(id);
    return true;
  }
  move(id, x, y) {
    const pos = this.positions.get(id);
    if (!pos) { this.insert(id, x, y); return; }
    const key = this.keyFor(x, y);
    if (key !== pos.key) {
      this.remove(id);
      this.insert(id, x, y);
    } else {
      pos.x = x;
      pos.y = y;
    }
  }
  clear() {
    this.buckets.clear();
    this.positions.clear();
  }
  rebuild(entities) {
    this.clear();
    for (const e of entities) this.insert(e.id, e.x, e.y);
  }
  get size() {
    return this.positions.size;
  }
  queryRadius(x, y, radius) {
    const out = [];
    const minCx = Math.floor((x - radius) / this.cellSize);
    const maxCx = Math.floor((x + radius) / this.cellSize);
    const minCy = Math.floor((y - radius) / this.cellSize);
    const maxCy = Math.floor((y + radius) / this.cellSize);
    const r2 = radius * radius;
    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const bucket = this.buckets.get(cx + "," + cy);
        if (!bucket) continue;
        for (const id of bucket) {
          const pos = this.positions.get(id);
          const dx = pos.x - x;
          const dy = pos.y - y;
          if (dx * dx + dy * dy <= r2) out.push(id);
        }
      }
    }
    return out;
  }
  queryRect(x0, y0, x1, y1) {
    const out = [];
    const minCx = Math.floor(x0 / this.cellSize);
    const maxCx = Math.floor(x1 / this.cellSize);
    const minCy = Math.floor(y0 / this.cellSize);
    const maxCy = Math.floor(y1 / this.cellSize);
    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const bucket = this.buckets.get(cx + "," + cy);
        if (!bucket) continue;
        for (const id of bucket) {
          const pos = this.positions.get(id);
          if (pos.x >= x0 && pos.x <= x1 && pos.y >= y0 && pos.y <= y1) out.push(id);
        }
      }
    }
    return out;
  }
  nearest(x, y, maxRadius, filter = null, lookup = null) {
    let bestId = null;
    let bestD2 = maxRadius * maxRadius;
    for (const id of this.queryRadius(x, y, maxRadius)) {
      if (filter && lookup && !filter(lookup(id))) continue;
      const pos = this.positions.get(id);
      const dx = pos.x - x;
      const dy = pos.y - y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) { bestD2 = d2; bestId = id; }
    }
    return bestId;
  }
  pairsWithin(radius) {
    const out = [];
    const ids = [...this.positions.keys()];
    for (let i = 0; i < ids.length; i++) {
      const a = this.positions.get(ids[i]);
      for (const other of this.queryRadius(a.x, a.y, radius)) {
        if (other > ids[i]) out.push([ids[i], other]);
      }
    }
    return out;
  }
  stats() {
    let maxBucket = 0;
    for (const b of this.buckets.values()) maxBucket = Math.max(maxBucket, b.size);
    return { entities: this.size, buckets: this.buckets.size, maxBucket, cellSize: this.cellSize };
  }
}
export function bruteForceRadius(entities, x, y, radius) {
  return entities.filter((e) => Math.hypot(e.x - x, e.y - y) <= radius).map((e) => e.id);
}
