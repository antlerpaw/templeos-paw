import { BLOCK, registry } from "./blocks.mjs";
import { CHUNK_X, CHUNK_Y, CHUNK_Z, Chunk, chunkKey, worldToChunkCoord, worldToLocal } from "./chunk.mjs";
import { LightingEngine } from "./lighting.mjs";
import { buildGreedyMesh, buildNaiveMesh } from "./meshing.mjs";
import { raycastVoxel } from "./raycast.mjs";
import { deserializeChunk, serializeChunk } from "./serialize.mjs";
import { TerrainGenerator } from "./terrain.mjs";
export function lodForDistance(distanceChunks) {
  if (distanceChunks <= 2) {
    return 0;
  }
  if (distanceChunks <= 5) {
    return 1;
  }
  if (distanceChunks <= 9) {
    return 2;
  }
  return 3;
}
export function lodMeshStep(lod) {
  if (lod <= 0) {
    return 1;
  }
  if (lod === 1) {
    return 2;
  }
  if (lod === 2) {
    return 4;
  }
  return 8;
}
export function downsampleChunk(chunk, step) {
  if (step <= 1) {
    return chunk;
  }
  const out = new Chunk(chunk.cx, chunk.cz);
  for (let y = 0; y < CHUNK_Y; y += step) {
    for (let z = 0; z < CHUNK_Z; z += step) {
      for (let x = 0; x < CHUNK_X; x += step) {
        const sample = dominantBlock(chunk, x, y, z, step);
        if (sample === BLOCK.AIR) {
          continue;
        }
        for (let dy = 0; dy < step && y + dy < CHUNK_Y; dy++) {
          for (let dz = 0; dz < step && z + dz < CHUNK_Z; dz++) {
            for (let dx = 0; dx < step && x + dx < CHUNK_X; dx++) {
              out.set(x + dx, y + dy, z + dz, sample, false);
            }
          }
        }
      }
    }
  }
  out.generated = true;
  out.recomputeHeightmap();
  out.recomputeSectionCounts();
  return out;
}
function dominantBlock(chunk, x0, y0, z0, step) {
  const counts = new Map();
  let best = BLOCK.AIR;
  let bestCount = 0;
  for (let dy = 0; dy < step; dy++) {
    for (let dz = 0; dz < step; dz++) {
      for (let dx = 0; dx < step; dx++) {
        const id = chunk.get(x0 + dx, y0 + dy, z0 + dz);
        if (id === BLOCK.AIR) {
          continue;
        }
        const n = (counts.get(id) ?? 0) + 1;
        counts.set(id, n);
        if (n > bestCount) {
          bestCount = n;
          best = id;
        }
      }
    }
  }
  const volume = step * step * step;
  if (bestCount < volume * 0.2) {
    return BLOCK.AIR;
  }
  return best;
}
export class Frustum {
  constructor(planes) {
    this.planes = planes;
  }
  static fromViewProjection(m) {
    const rows = [
      [m[0], m[4], m[8], m[12]],
      [m[1], m[5], m[9], m[13]],
      [m[2], m[6], m[10], m[14]],
      [m[3], m[7], m[11], m[15]],
    ];
    const combos = [
      [rows[3], rows[0], 1],
      [rows[3], rows[0], -1],
      [rows[3], rows[1], 1],
      [rows[3], rows[1], -1],
      [rows[3], rows[2], 1],
      [rows[3], rows[2], -1],
    ];
    const planes = combos.map(([a, b, sign]) => {
      const plane = {
        a: a[0] + sign * b[0],
        b: a[1] + sign * b[1],
        c: a[2] + sign * b[2],
        d: a[3] + sign * b[3],
      };
      const len = Math.hypot(plane.a, plane.b, plane.c) || 1;
      plane.a /= len;
      plane.b /= len;
      plane.c /= len;
      plane.d /= len;
      return plane;
    });
    return new Frustum(planes);
  }
  static fromCamera(camera) {
    const fovRad = ((camera.fov ?? 75) * Math.PI) / 180;
    const aspect = camera.aspect ?? 16 / 9;
    const near = camera.near ?? 0.1;
    const far = camera.far ?? 512;
    const yaw = ((camera.yaw ?? 0) * Math.PI) / 180;
    const pitch = ((camera.pitch ?? 0) * Math.PI) / 180;
    const forward = {
      x: -Math.sin(yaw) * Math.cos(pitch),
      y: -Math.sin(pitch),
      z: Math.cos(yaw) * Math.cos(pitch),
    };
    const right = normalize3(cross3(forward, { x: 0, y: 1, z: 0 }));
    const up = cross3(right, forward);
    const halfV = Math.tan(fovRad / 2);
    const halfH = halfV * aspect;
    const pos = camera.position;
    function planeFrom(normal, point) {
      const n = normalize3(normal);
      return { a: n.x, b: n.y, c: n.z, d: -(n.x * point.x + n.y * point.y + n.z * point.z) };
    }
    const nearCenter = addScaled(pos, forward, near);
    const farCenter = addScaled(pos, forward, far);
    const planes = [
      planeFrom(forward, nearCenter),
      planeFrom(scale3(forward, -1), farCenter),
      planeFrom(cross3(addScaled(forward, right, -halfH), up), pos),
      planeFrom(cross3(up, addScaled(forward, right, halfH)), pos),
      planeFrom(cross3(addScaled(forward, up, halfV), right), pos),
      planeFrom(cross3(right, addScaled(forward, up, -halfV)), pos),
    ];
    return new Frustum(planes);
  }
  containsPoint(x, y, z) {
    for (const plane of this.planes) {
      if (plane.a * x + plane.b * y + plane.c * z + plane.d < 0) {
        return false;
      }
    }
    return true;
  }
  intersectsAABB(box) {
    for (const plane of this.planes) {
      const px = plane.a >= 0 ? box.maxX : box.minX;
      const py = plane.b >= 0 ? box.maxY : box.minY;
      const pz = plane.c >= 0 ? box.maxZ : box.minZ;
      if (plane.a * px + plane.b * py + plane.c * pz + plane.d < 0) {
        return false;
      }
    }
    return true;
  }
  intersectsChunk(chunk) {
    return this.intersectsAABB(chunk.bounds());
  }
}
function cross3(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}
function normalize3(v) {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len === 0) {
    return { x: 0, y: 0, z: 0 };
  }
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}
function addScaled(p, dir, scale) {
  return { x: p.x + dir.x * scale, y: p.y + dir.y * scale, z: p.z + dir.z * scale };
}
function scale3(v, s) {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}
export class VoxelWorld {
  constructor(seed = 1337, options = {}) {
    this.seed = seed >>> 0;
    this.generator = new TerrainGenerator(this.seed, options);
    this.chunks = new Map();
    this.meshes = new Map();
    this.renderDistance = options.renderDistance ?? 6;
    this.daylight = options.daylight ?? 1;
    this.tickCount = 0;
  }
  getChunk(cx, cz) {
    return this.chunks.get(chunkKey(cx, cz)) ?? null;
  }
  hasChunk(cx, cz) {
    return this.chunks.has(chunkKey(cx, cz));
  }
  ensureChunk(cx, cz) {
    const key = chunkKey(cx, cz);
    let chunk = this.chunks.get(key);
    if (chunk) {
      return chunk;
    }
    chunk = this.generator.generateChunk(cx, cz);
    this.chunks.set(key, chunk);
    this.relightChunk(chunk);
    this.markNeighborsDirty(cx, cz);
    return chunk;
  }
  loadChunk(chunk) {
    this.chunks.set(chunkKey(chunk.cx, chunk.cz), chunk);
    this.relightChunk(chunk);
    this.markNeighborsDirty(chunk.cx, chunk.cz);
    return chunk;
  }
  unloadChunk(cx, cz) {
    const key = chunkKey(cx, cz);
    const existed = this.chunks.delete(key);
    this.meshes.delete(key);
    return existed;
  }
  chunkCount() {
    return this.chunks.size;
  }
  getBlock(wx, wy, wz) {
    if (wy < 0 || wy >= CHUNK_Y) {
      return BLOCK.AIR;
    }
    const cx = worldToChunkCoord(wx);
    const cz = worldToChunkCoord(wz);
    const chunk = this.getChunk(cx, cz);
    if (!chunk) {
      return BLOCK.AIR;
    }
    return chunk.get(worldToLocal(wx), wy, worldToLocal(wz));
  }
  getBlockOrGenerate(wx, wy, wz) {
    if (wy < 0 || wy >= CHUNK_Y) {
      return BLOCK.AIR;
    }
    const cx = worldToChunkCoord(wx);
    const cz = worldToChunkCoord(wz);
    const chunk = this.ensureChunk(cx, cz);
    return chunk.get(worldToLocal(wx), wy, worldToLocal(wz));
  }
  setBlock(wx, wy, wz, id, options = {}) {
    if (wy < 0 || wy >= CHUNK_Y) {
      return false;
    }
    const cx = worldToChunkCoord(wx);
    const cz = worldToChunkCoord(wz);
    const chunk = options.generate ? this.ensureChunk(cx, cz) : this.getChunk(cx, cz);
    if (!chunk) {
      return false;
    }
    const lx = worldToLocal(wx);
    const lz = worldToLocal(wz);
    const old = chunk.get(lx, wy, lz);
    if (old === id) {
      return false;
    }
    if (!options.force && registry.get(old).hardness < 0) {
      return false;
    }
    chunk.set(lx, wy, lz, id);
    this.applyGravityAbove(wx, wy, wz);
    const engine = LightingEngine.forChunk(chunk, (x, y, z) => this.localGetter(chunk, x, y, z));
    engine.updateAfterEdit(chunk, lx, wy, lz, old, id);
    this.markNeighborsDirty(cx, cz);
    if (lx === 0 || lx === CHUNK_X - 1 || lz === 0 || lz === CHUNK_Z - 1) {
      for (const [dcx, dcz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const neighbor = this.getChunk(cx + dcx, cz + dcz);
        if (neighbor) {
          neighbor.dirtyMesh = true;
        }
      }
    }
    return true;
  }
  applyGravityAbove(wx, wy, wz) {
    let changed = true;
    let guard = 0;
    while (changed && guard < CHUNK_Y) {
      changed = false;
      guard += 1;
      for (let y = wy + 1; y < CHUNK_Y; y++) {
        const id = this.getBlock(wx, y, wz);
        if (!registry.get(id).gravityAffected) {
          continue;
        }
        if (!registry.isReplaceable(this.getBlock(wx, y - 1, wz))) {
          continue;
        }
        let landing = y - 1;
        while (landing > 0 && registry.isReplaceable(this.getBlock(wx, landing, wz))) {
          landing -= 1;
        }
        const targetY = landing + 1;
        if (targetY === y) {
          continue;
        }
        const cx = worldToChunkCoord(wx);
        const cz = worldToChunkCoord(wz);
        const chunk = this.getChunk(cx, cz);
        if (!chunk) {
          return;
        }
        chunk.set(worldToLocal(wx), y, worldToLocal(wz), BLOCK.AIR);
        chunk.set(worldToLocal(wx), targetY, worldToLocal(wz), id);
        changed = true;
      }
    }
  }
  localGetter(chunk, x, y, z) {
    return this.getBlock(chunk.originX + x, y, chunk.originZ + z);
  }
  relightChunk(chunk) {
    const engine = LightingEngine.forChunk(chunk, (x, y, z) => this.localGetter(chunk, x, y, z));
    engine.computeAll(chunk);
    return chunk;
  }
  markNeighborsDirty(cx, cz) {
    for (const [dcx, dcz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const chunk = this.getChunk(cx + dcx, cz + dcz);
      if (chunk) {
        chunk.dirtyMesh = true;
      }
    }
  }
  generateArea(centerCx, centerCz, radius) {
    const generated = [];
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dz * dz > (radius + 0.5) * (radius + 0.5)) {
          continue;
        }
        generated.push(this.ensureChunk(centerCx + dx, centerCz + dz));
      }
    }
    return generated;
  }
  pruneFarChunks(centerCx, centerCz, radius) {
    let removed = 0;
    for (const chunk of [...this.chunks.values()]) {
      const dx = chunk.cx - centerCx;
      const dz = chunk.cz - centerCz;
      if (dx * dx + dz * dz > (radius + 1) * (radius + 1)) {
        this.unloadChunk(chunk.cx, chunk.cz);
        removed += 1;
      }
    }
    return removed;
  }
  buildMesh(cx, cz, options = {}) {
    const chunk = this.ensureChunk(cx, cz);
    const lod = options.lod ?? 0;
    const source = lod > 0 ? downsampleChunk(chunk, lodMeshStep(lod)) : chunk;
    const getBlock = (x, y, z) => {
      if (lod > 0) {
        return source.get(x, y, z);
      }
      return this.localGetter(chunk, x, y, z);
    };
    const meshOptions = {
      ambientOcclusion: options.ambientOcclusion ?? lod === 0,
      getSun: (x, y, z) => chunk.getSunLight(Math.min(15, Math.max(0, x)), Math.min(63, Math.max(0, y)), Math.min(15, Math.max(0, z))),
      getBlockLight: (x, y, z) => chunk.getBlockLight(Math.min(15, Math.max(0, x)), Math.min(63, Math.max(0, y)), Math.min(15, Math.max(0, z))),
    };
    const mesh = options.greedy === false
      ? buildNaiveMesh(source, getBlock, meshOptions)
      : buildGreedyMesh(source, getBlock, meshOptions);
    this.meshes.set(chunkKey(cx, cz), mesh);
    chunk.dirtyMesh = false;
    return mesh;
  }
  rebuildDirtyMeshes(limit = Infinity) {
    let rebuilt = 0;
    for (const chunk of this.chunks.values()) {
      if (rebuilt >= limit) {
        break;
      }
      if (chunk.dirtyMesh) {
        this.buildMesh(chunk.cx, chunk.cz);
        rebuilt += 1;
      }
    }
    return rebuilt;
  }
  visibleChunks(camera, renderDistance = this.renderDistance) {
    const frustum = Frustum.fromCamera(camera);
    const centerCx = worldToChunkCoord(Math.floor(camera.position.x));
    const centerCz = worldToChunkCoord(Math.floor(camera.position.z));
    const visible = [];
    for (const chunk of this.chunks.values()) {
      const dx = chunk.cx - centerCx;
      const dz = chunk.cz - centerCz;
      const distChunks = Math.sqrt(dx * dx + dz * dz);
      if (distChunks > renderDistance) {
        continue;
      }
      if (!frustum.intersectsChunk(chunk)) {
        continue;
      }
      visible.push({ chunk, lod: lodForDistance(distChunks), distanceChunks: distChunks });
    }
    visible.sort((a, b) => a.distanceChunks - b.distanceChunks);
    return visible;
  }
  raycast(origin, direction, maxDistance = 8, options = {}) {
    return raycastVoxel((x, y, z) => this.getBlock(x, y, z), origin, direction, maxDistance, options);
  }
  breakBlock(wx, wy, wz, rng = Math.random, fortune = 0) {
    const id = this.getBlock(wx, wy, wz);
    if (id === BLOCK.AIR) {
      return { broken: false, drops: [] };
    }
    if (registry.get(id).hardness < 0) {
      return { broken: false, drops: [], reason: "unbreakable" };
    }
    const drops = registry.rollDrops(id, rng, fortune);
    this.setBlock(wx, wy, wz, BLOCK.AIR);
    return { broken: true, block: id, drops };
  }
  placeBlock(wx, wy, wz, id, options = {}) {
    const existing = this.getBlock(wx, wy, wz);
    if (!registry.isReplaceable(existing) && !options.replace) {
      return false;
    }
    return this.setBlock(wx, wy, wz, id, options);
  }
  explode(wx, wy, wz, radius = 3) {
    let destroyed = 0;
    const r = Math.ceil(radius);
    for (let dy = -r; dy <= r; dy++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dist > radius) {
            continue;
          }
          const x = wx + dx;
          const y = wy + dy;
          const z = wz + dz;
          const id = this.getBlock(x, y, z);
          if (id === BLOCK.AIR) {
            continue;
          }
          const resistance = registry.get(id).blastResistance;
          const power = radius * (1 - dist / (radius + 1)) * 8;
          if (power > resistance) {
            if (this.setBlock(x, y, z, BLOCK.AIR)) {
              destroyed += 1;
            }
          }
        }
      }
    }
    return destroyed;
  }
  heightAt(wx, wz) {
    const chunk = this.getChunk(worldToChunkCoord(wx), worldToChunkCoord(wz));
    if (chunk) {
      return chunk.heightAt(worldToLocal(wx), worldToLocal(wz));
    }
    return this.generator.heightAt(wx, wz);
  }
  biomeAt(wx, wz) {
    return this.generator.biomeAt(wx, wz);
  }
  serializeAll() {
    const out = new Map();
    for (const chunk of this.chunks.values()) {
      if (chunk.modified) {
        out.set(chunkKey(chunk.cx, chunk.cz), serializeChunk(chunk));
      }
    }
    return out;
  }
  loadSerialized(map) {
    let loaded = 0;
    for (const bytes of map.values()) {
      const chunk = deserializeChunk(bytes);
      this.loadChunk(chunk);
      loaded += 1;
    }
    return loaded;
  }
  tick(dt) {
    this.tickCount += 1;
    const rebuilt = this.rebuildDirtyMeshes(4);
    return { tick: this.tickCount, rebuiltMeshes: rebuilt, dt };
  }
  stats() {
    let nonAir = 0;
    let dirty = 0;
    let modified = 0;
    for (const chunk of this.chunks.values()) {
      nonAir += chunk.nonAirCount;
      if (chunk.dirtyMesh) {
        dirty += 1;
      }
      if (chunk.modified) {
        modified += 1;
      }
    }
    return {
      seed: this.seed,
      chunks: this.chunks.size,
      meshes: this.meshes.size,
      nonAirBlocks: nonAir,
      dirtyMeshes: dirty,
      modifiedChunks: modified,
      tickCount: this.tickCount,
    };
  }
}
