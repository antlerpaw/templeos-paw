import { Vec3, clamp, lerp } from './vec.mjs';
export const SURFACES = {
  asphalt: { name: 'asphalt', muLong: 1.0, muLat: 1.0, rolling: 0.012, drag: 0, bump: 0.002, spray: 0.1 },
  concrete: { name: 'concrete', muLong: 0.95, muLat: 0.93, rolling: 0.014, drag: 0, bump: 0.004, spray: 0.1 },
  wetAsphalt: { name: 'wetAsphalt', muLong: 0.65, muLat: 0.6, rolling: 0.015, drag: 0.02, bump: 0.002, spray: 0.9 },
  gravel: { name: 'gravel', muLong: 0.6, muLat: 0.55, rolling: 0.04, drag: 0.08, bump: 0.03, spray: 0.5 },
  dirt: { name: 'dirt', muLong: 0.7, muLat: 0.62, rolling: 0.035, drag: 0.05, bump: 0.02, spray: 0.6 },
  grass: { name: 'grass', muLong: 0.5, muLat: 0.45, rolling: 0.06, drag: 0.12, bump: 0.025, spray: 0.3 },
  sand: { name: 'sand', muLong: 0.45, muLat: 0.4, rolling: 0.09, drag: 0.2, bump: 0.015, spray: 0.7 },
  snow: { name: 'snow', muLong: 0.3, muLat: 0.28, rolling: 0.05, drag: 0.1, bump: 0.01, spray: 0.8 },
  ice: { name: 'ice', muLong: 0.15, muLat: 0.12, rolling: 0.006, drag: 0, bump: 0.001, spray: 0.2 },
  kerb: { name: 'kerb', muLong: 0.9, muLat: 0.85, rolling: 0.02, drag: 0, bump: 0.05, spray: 0.1 },
  mud: { name: 'mud', muLong: 0.4, muLat: 0.35, rolling: 0.1, drag: 0.25, bump: 0.03, spray: 1.0 },
  rubbered: { name: 'rubbered', muLong: 1.12, muLat: 1.1, rolling: 0.011, drag: 0, bump: 0.001, spray: 0.05 },
};
export function surfaceByName(name) {
  return SURFACES[name] || SURFACES.asphalt;
}
export function blendSurfaces(a, b, t) {
  return {
    name: t < 0.5 ? a.name : b.name,
    muLong: lerp(a.muLong, b.muLong, t),
    muLat: lerp(a.muLat, b.muLat, t),
    rolling: lerp(a.rolling, b.rolling, t),
    drag: lerp(a.drag, b.drag, t),
    bump: lerp(a.bump, b.bump, t),
    spray: lerp(a.spray, b.spray, t),
  };
}
export class Heightfield {
  constructor(options = {}) {
    this.width = options.width ?? 64;
    this.depth = options.depth ?? 64;
    this.cellSize = options.cellSize ?? 4;
    this.originX = options.originX ?? -this.width * this.cellSize / 2;
    this.originZ = options.originZ ?? -this.depth * this.cellSize / 2;
    this.heights = new Float64Array(this.width * this.depth);
    this.defaultSurface = surfaceByName(options.surface || 'asphalt');
    this.zones = [];
    if (options.heights) this.setHeights(options.heights);
    if (options.heightFn) this.fillFromFunction(options.heightFn);
  }
  index(ix, iz) { return iz * this.width + ix; }
  inBounds(ix, iz) {
    return ix >= 0 && iz >= 0 && ix < this.width && iz < this.depth;
  }
  setHeight(ix, iz, h) {
    if (this.inBounds(ix, iz)) this.heights[this.index(ix, iz)] = h;
  }
  getHeightCell(ix, iz) {
    const cx = clamp(ix, 0, this.width - 1);
    const cz = clamp(iz, 0, this.depth - 1);
    return this.heights[this.index(cx, cz)];
  }
  setHeights(values) {
    const n = Math.min(values.length, this.heights.length);
    for (let i = 0; i < n; i++) this.heights[i] = values[i];
  }
  fillFromFunction(fn) {
    for (let iz = 0; iz < this.depth; iz++) {
      for (let ix = 0; ix < this.width; ix++) {
        const x = this.originX + ix * this.cellSize;
        const z = this.originZ + iz * this.cellSize;
        this.heights[this.index(ix, iz)] = fn(x, z);
      }
    }
  }
  addGaussianBump(centerX, centerZ, radius, height) {
    for (let iz = 0; iz < this.depth; iz++) {
      for (let ix = 0; ix < this.width; ix++) {
        const x = this.originX + ix * this.cellSize;
        const z = this.originZ + iz * this.cellSize;
        const dx = x - centerX;
        const dz = z - centerZ;
        const d2 = dx * dx + dz * dz;
        const falloff = Math.exp(-d2 / (radius * radius));
        this.heights[this.index(ix, iz)] += height * falloff;
      }
    }
  }
  addRamp(x0, z0, x1, z1, height, width) {
    for (let iz = 0; iz < this.depth; iz++) {
      for (let ix = 0; ix < this.width; ix++) {
        const x = this.originX + ix * this.cellSize;
        const z = this.originZ + iz * this.cellSize;
        const ax = x1 - x0;
        const az = z1 - z0;
        const len2 = ax * ax + az * az;
        if (len2 < 1e-9) continue;
        const t = clamp(((x - x0) * ax + (z - z0) * az) / len2, 0, 1);
        const px = x0 + ax * t;
        const pz = z0 + az * t;
        const dist = Math.hypot(x - px, z - pz);
        if (dist < width) {
          const edge = 1 - dist / width;
          this.heights[this.index(ix, iz)] += height * t * edge;
        }
      }
    }
  }
  smooth(iterations = 1) {
    for (let iter = 0; iter < iterations; iter++) {
      const copy = Float64Array.from(this.heights);
      for (let iz = 1; iz < this.depth - 1; iz++) {
        for (let ix = 1; ix < this.width - 1; ix++) {
          const sum = copy[this.index(ix - 1, iz)] + copy[this.index(ix + 1, iz)]
            + copy[this.index(ix, iz - 1)] + copy[this.index(ix, iz + 1)]
            + copy[this.index(ix, iz)] * 4;
          this.heights[this.index(ix, iz)] = sum / 8;
        }
      }
    }
  }
  sampleHeight(x, z) {
    const gx = (x - this.originX) / this.cellSize;
    const gz = (z - this.originZ) / this.cellSize;
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;
    const h00 = this.getHeightCell(ix, iz);
    const h10 = this.getHeightCell(ix + 1, iz);
    const h01 = this.getHeightCell(ix, iz + 1);
    const h11 = this.getHeightCell(ix + 1, iz + 1);
    const top = lerp(h00, h10, fx);
    const bottom = lerp(h01, h11, fx);
    return lerp(top, bottom, fz);
  }
  sampleGradient(x, z) {
    const e = this.cellSize * 0.5;
    const hx1 = this.sampleHeight(x + e, z);
    const hx0 = this.sampleHeight(x - e, z);
    const hz1 = this.sampleHeight(x, z + e);
    const hz0 = this.sampleHeight(x, z - e);
    return { dx: (hx1 - hx0) / (2 * e), dz: (hz1 - hz0) / (2 * e) };
  }
  sampleNormal(x, z) {
    const g = this.sampleGradient(x, z);
    return new Vec3(-g.dx, 1, -g.dz).normalized();
  }
  slopeAngle(x, z) {
    const g = this.sampleGradient(x, z);
    return Math.atan(Math.hypot(g.dx, g.dz));
  }
  addRectZone(minX, minZ, maxX, maxZ, surfaceName, priority = 1) {
    this.zones.push({
      kind: 'rect', minX, minZ, maxX, maxZ,
      surface: surfaceByName(surfaceName), priority,
    });
    this.zones.sort((a, b) => a.priority - b.priority);
  }
  addCircleZone(centerX, centerZ, radius, surfaceName, priority = 1) {
    this.zones.push({
      kind: 'circle', centerX, centerZ, radius,
      surface: surfaceByName(surfaceName), priority,
    });
    this.zones.sort((a, b) => a.priority - b.priority);
  }
  addStripZone(x0, z0, x1, z1, halfWidth, surfaceName, priority = 1) {
    this.zones.push({
      kind: 'strip', x0, z0, x1, z1, halfWidth,
      surface: surfaceByName(surfaceName), priority,
    });
    this.zones.sort((a, b) => a.priority - b.priority);
  }
  zoneContains(zone, x, z) {
    if (zone.kind === 'rect') {
      return x >= zone.minX && x <= zone.maxX && z >= zone.minZ && z <= zone.maxZ;
    }
    if (zone.kind === 'circle') {
      const dx = x - zone.centerX;
      const dz = z - zone.centerZ;
      return dx * dx + dz * dz <= zone.radius * zone.radius;
    }
    if (zone.kind === 'strip') {
      const ax = zone.x1 - zone.x0;
      const az = zone.z1 - zone.z0;
      const len2 = ax * ax + az * az;
      if (len2 < 1e-9) return false;
      const t = clamp(((x - zone.x0) * ax + (z - zone.z0) * az) / len2, 0, 1);
      const px = zone.x0 + ax * t;
      const pz = zone.z0 + az * t;
      return Math.hypot(x - px, z - pz) <= zone.halfWidth;
    }
    return false;
  }
  sampleSurface(x, z) {
    let result = this.defaultSurface;
    for (const zone of this.zones) {
      if (this.zoneContains(zone, x, z)) result = zone.surface;
    }
    return result;
  }
  raycastDown(origin, maxDistance) {
    const groundY = this.sampleHeight(origin.x, origin.z);
    const distance = origin.y - groundY;
    if (distance < 0 || distance > maxDistance) {
      return {
        hit: distance <= maxDistance,
        distance: Math.max(0, distance),
        point: new Vec3(origin.x, groundY, origin.z),
        normal: this.sampleNormal(origin.x, origin.z),
        surface: this.sampleSurface(origin.x, origin.z),
      };
    }
    return {
      hit: true,
      distance,
      point: new Vec3(origin.x, groundY, origin.z),
      normal: this.sampleNormal(origin.x, origin.z),
      surface: this.sampleSurface(origin.x, origin.z),
    };
  }
  raycast(origin, direction, maxDistance, steps = 64) {
    const dir = direction.normalized();
    let prevT = 0;
    let prevAbove = origin.y - this.sampleHeight(origin.x, origin.z);
    for (let i = 1; i <= steps; i++) {
      const t = maxDistance * i / steps;
      const p = origin.addScaled(dir, t);
      const above = p.y - this.sampleHeight(p.x, p.z);
      if (above <= 0 && prevAbove > 0) {
        let lo = prevT;
        let hi = t;
        for (let iter = 0; iter < 24; iter++) {
          const mid = (lo + hi) / 2;
          const mp = origin.addScaled(dir, mid);
          const mAbove = mp.y - this.sampleHeight(mp.x, mp.z);
          if (mAbove > 0) lo = mid; else hi = mid;
        }
        const hitT = (lo + hi) / 2;
        const point = origin.addScaled(dir, hitT);
        point.y = this.sampleHeight(point.x, point.z);
        return {
          hit: true, distance: hitT, point,
          normal: this.sampleNormal(point.x, point.z),
          surface: this.sampleSurface(point.x, point.z),
        };
      }
      prevT = t;
      prevAbove = above;
    }
    return { hit: false, distance: maxDistance, point: null, normal: Vec3.up(), surface: this.defaultSurface };
  }
  isAboveGround(point, margin = 0) {
    return point.y > this.sampleHeight(point.x, point.z) + margin;
  }
  penetration(point) {
    return this.sampleHeight(point.x, point.z) - point.y;
  }
  stats() {
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    for (const h of this.heights) {
      min = Math.min(min, h);
      max = Math.max(max, h);
      sum += h;
    }
    return { min, max, mean: sum / this.heights.length, zones: this.zones.length };
  }
}
export class FlatGround {
  constructor(height = 0, surfaceName = 'asphalt') {
    this.height = height;
    this.defaultSurface = surfaceByName(surfaceName);
    this.zones = [];
  }
  sampleHeight() { return this.height; }
  sampleNormal() { return Vec3.up(); }
  sampleGradient() { return { dx: 0, dz: 0 }; }
  sampleSurface() { return this.defaultSurface; }
  slopeAngle() { return 0; }
  raycastDown(origin, maxDistance) {
    const distance = origin.y - this.height;
    return {
      hit: distance >= 0 && distance <= maxDistance,
      distance: Math.max(0, distance),
      point: new Vec3(origin.x, this.height, origin.z),
      normal: Vec3.up(),
      surface: this.defaultSurface,
    };
  }
  raycast(origin, direction, maxDistance) {
    if (Math.abs(direction.y) < 1e-9) {
      return { hit: false, distance: maxDistance, point: null, normal: Vec3.up(), surface: this.defaultSurface };
    }
    const t = (this.height - origin.y) / direction.y;
    if (t < 0 || t > maxDistance) {
      return { hit: false, distance: maxDistance, point: null, normal: Vec3.up(), surface: this.defaultSurface };
    }
    const point = origin.addScaled(direction.normalized(), t);
    return { hit: true, distance: t, point, normal: Vec3.up(), surface: this.defaultSurface };
  }
  penetration(point) { return this.height - point.y; }
  isAboveGround(point, margin = 0) { return point.y > this.height + margin; }
}
export function makeHillTerrain() {
  const terrain = new Heightfield({ width: 96, depth: 96, cellSize: 4 });
  terrain.addGaussianBump(-40, 30, 35, 6);
  terrain.addGaussianBump(50, -20, 45, 9);
  terrain.addGaussianBump(0, 90, 30, -3);
  terrain.addRectZone(-12, -200, 12, 200, 'asphalt', 2);
  terrain.addCircleZone(60, 60, 25, 'gravel', 1);
  return terrain;
}
export function makeOvalTrackTerrain() {
  const terrain = new Heightfield({ width: 128, depth: 128, cellSize: 4, surface: 'grass' });
  terrain.addStripZone(-80, -60, 80, -60, 9, 'asphalt', 2);
  terrain.addStripZone(-80, 60, 80, 60, 9, 'asphalt', 2);
  terrain.addStripZone(-80, -60, -80, 60, 9, 'asphalt', 2);
  terrain.addStripZone(80, -60, 80, 60, 9, 'asphalt', 2);
  terrain.addStripZone(-80, -60, 80, -60, 10.5, 'kerb', 1);
  return terrain;
}
