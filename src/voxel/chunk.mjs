import { BLOCK, registry } from "./blocks.mjs";
export const CHUNK_X = 16;
export const CHUNK_Y = 64;
export const CHUNK_Z = 16;
export const SECTION_Y = 16;
export const SECTION_COUNT = CHUNK_Y / SECTION_Y;
export const CHUNK_VOLUME = CHUNK_X * CHUNK_Y * CHUNK_Z;
export function chunkIndex(x, y, z) {
  return (y * CHUNK_Z + z) * CHUNK_X + x;
}
export function inChunk(x, y, z) {
  return x >= 0 && x < CHUNK_X && y >= 0 && y < CHUNK_Y && z >= 0 && z < CHUNK_Z;
}
export function worldToChunkCoord(w) {
  return Math.floor(w / CHUNK_X);
}
export function worldToLocal(w) {
  const m = w % CHUNK_X;
  return m < 0 ? m + CHUNK_X : m + 0;
}
export function chunkKey(cx, cz) {
  return `${cx},${cz}`;
}
export function parseChunkKey(key) {
  const parts = key.split(",");
  return { cx: Number(parts[0]), cz: Number(parts[1]) };
}
export class Chunk {
  constructor(cx, cz) {
    this.cx = cx;
    this.cz = cz;
    this.blocks = new Uint8Array(CHUNK_VOLUME);
    this.light = new Uint8Array(CHUNK_VOLUME);
    this.heightmap = new Int16Array(CHUNK_X * CHUNK_Z);
    this.heightmap.fill(-1);
    this.dirtyMesh = true;
    this.dirtyLight = true;
    this.generated = false;
    this.decorated = false;
    this.modified = false;
    this.sectionSolid = new Int32Array(SECTION_COUNT);
    this.sectionOpaque = new Int32Array(SECTION_COUNT);
    this.nonAirCount = 0;
    this.version = 0;
    this.biomeMap = new Uint8Array(CHUNK_X * CHUNK_Z);
  }
  get originX() {
    return this.cx * CHUNK_X;
  }
  get originZ() {
    return this.cz * CHUNK_Z;
  }
  index(x, y, z) {
    return chunkIndex(x, y, z);
  }
  get(x, y, z) {
    if (!inChunk(x, y, z)) {
      return BLOCK.AIR;
    }
    return this.blocks[chunkIndex(x, y, z)];
  }
  getWorld(wx, wy, wz) {
    return this.get(wx - this.originX, wy, wz - this.originZ);
  }
  set(x, y, z, id, markModified = true) {
    if (!inChunk(x, y, z)) {
      return false;
    }
    const idx = chunkIndex(x, y, z);
    const old = this.blocks[idx];
    if (old === id) {
      return false;
    }
    this.blocks[idx] = id;
    const section = Math.floor(y / SECTION_Y);
    if (registry.isSolid(old) && !registry.isSolid(id)) {
      this.sectionSolid[section] -= 1;
    }
    if (!registry.isSolid(old) && registry.isSolid(id)) {
      this.sectionSolid[section] += 1;
    }
    if (registry.isOpaque(old) && !registry.isOpaque(id)) {
      this.sectionOpaque[section] -= 1;
    }
    if (!registry.isOpaque(old) && registry.isOpaque(id)) {
      this.sectionOpaque[section] += 1;
    }
    if (old === BLOCK.AIR && id !== BLOCK.AIR) {
      this.nonAirCount += 1;
    }
    if (old !== BLOCK.AIR && id === BLOCK.AIR) {
      this.nonAirCount -= 1;
    }
    this.updateHeightAt(x, z, y, id);
    this.dirtyMesh = true;
    this.dirtyLight = true;
    if (markModified) {
      this.modified = true;
    }
    this.version += 1;
    return true;
  }
  setWorld(wx, wy, wz, id) {
    return this.set(wx - this.originX, wy, wz - this.originZ, id);
  }
  updateHeightAt(x, z, y, id) {
    const col = z * CHUNK_X + x;
    const current = this.heightmap[col];
    if (id !== BLOCK.AIR && y > current) {
      this.heightmap[col] = y;
      return;
    }
    if (id === BLOCK.AIR && y === current) {
      let ny = y - 1;
      while (ny >= 0 && this.blocks[chunkIndex(x, ny, z)] === BLOCK.AIR) {
        ny -= 1;
      }
      this.heightmap[col] = ny;
    }
  }
  recomputeHeightmap() {
    for (let z = 0; z < CHUNK_Z; z++) {
      for (let x = 0; x < CHUNK_X; x++) {
        let top = -1;
        for (let y = CHUNK_Y - 1; y >= 0; y--) {
          if (this.blocks[chunkIndex(x, y, z)] !== BLOCK.AIR) {
            top = y;
            break;
          }
        }
        this.heightmap[z * CHUNK_X + x] = top;
      }
    }
  }
  recomputeSectionCounts() {
    this.sectionSolid.fill(0);
    this.sectionOpaque.fill(0);
    this.nonAirCount = 0;
    for (let y = 0; y < CHUNK_Y; y++) {
      const section = Math.floor(y / SECTION_Y);
      for (let z = 0; z < CHUNK_Z; z++) {
        for (let x = 0; x < CHUNK_X; x++) {
          const id = this.blocks[chunkIndex(x, y, z)];
          if (id !== BLOCK.AIR) {
            this.nonAirCount += 1;
          }
          if (registry.isSolid(id)) {
            this.sectionSolid[section] += 1;
          }
          if (registry.isOpaque(id)) {
            this.sectionOpaque[section] += 1;
          }
        }
      }
    }
  }
  heightAt(x, z) {
    if (x < 0 || x >= CHUNK_X || z < 0 || z >= CHUNK_Z) {
      return -1;
    }
    return this.heightmap[z * CHUNK_X + x];
  }
  surfaceBlockAt(x, z) {
    const h = this.heightAt(x, z);
    if (h < 0) {
      return BLOCK.AIR;
    }
    return this.get(x, h, z);
  }
  isSectionEmpty(section) {
    return this.sectionSolid[section] === 0;
  }
  isSectionFullOpaque(section) {
    return this.sectionOpaque[section] === CHUNK_X * SECTION_Y * CHUNK_Z;
  }
  fill(id) {
    this.blocks.fill(id);
    this.recomputeHeightmap();
    this.recomputeSectionCounts();
    this.dirtyMesh = true;
    this.dirtyLight = true;
    this.version += 1;
  }
  fillBox(x0, y0, z0, x1, y1, z1, id) {
    let changed = 0;
    const xa = Math.max(0, Math.min(x0, x1));
    const xb = Math.min(CHUNK_X - 1, Math.max(x0, x1));
    const ya = Math.max(0, Math.min(y0, y1));
    const yb = Math.min(CHUNK_Y - 1, Math.max(y0, y1));
    const za = Math.max(0, Math.min(z0, z1));
    const zb = Math.min(CHUNK_Z - 1, Math.max(z0, z1));
    for (let y = ya; y <= yb; y++) {
      for (let z = za; z <= zb; z++) {
        for (let x = xa; x <= xb; x++) {
          if (this.set(x, y, z, id)) {
            changed += 1;
          }
        }
      }
    }
    return changed;
  }
  countBlock(id) {
    let n = 0;
    for (let i = 0; i < this.blocks.length; i++) {
      if (this.blocks[i] === id) {
        n += 1;
      }
    }
    return n;
  }
  histogram() {
    const map = new Map();
    for (let i = 0; i < this.blocks.length; i++) {
      const id = this.blocks[i];
      map.set(id, (map.get(id) ?? 0) + 1);
    }
    return map;
  }
  forEachBlock(callback) {
    for (let y = 0; y < CHUNK_Y; y++) {
      for (let z = 0; z < CHUNK_Z; z++) {
        for (let x = 0; x < CHUNK_X; x++) {
          const id = this.blocks[chunkIndex(x, y, z)];
          if (id !== BLOCK.AIR) {
            callback(x, y, z, id);
          }
        }
      }
    }
  }
  getSunLight(x, y, z) {
    if (!inChunk(x, y, z)) {
      return 15;
    }
    return (this.light[chunkIndex(x, y, z)] >> 4) & 0x0f;
  }
  getBlockLight(x, y, z) {
    if (!inChunk(x, y, z)) {
      return 0;
    }
    return this.light[chunkIndex(x, y, z)] & 0x0f;
  }
  setLight(x, y, z, sun, block) {
    if (!inChunk(x, y, z)) {
      return;
    }
    const s = Math.min(15, Math.max(0, sun | 0));
    const b = Math.min(15, Math.max(0, block | 0));
    this.light[chunkIndex(x, y, z)] = (s << 4) | b;
  }
  setSunLight(x, y, z, value) {
    if (!inChunk(x, y, z)) {
      return;
    }
    const idx = chunkIndex(x, y, z);
    const block = this.light[idx] & 0x0f;
    const s = Math.min(15, Math.max(0, value | 0));
    this.light[idx] = (s << 4) | block;
  }
  setBlockLight(x, y, z, value) {
    if (!inChunk(x, y, z)) {
      return;
    }
    const idx = chunkIndex(x, y, z);
    const sun = this.light[idx] & 0xf0;
    const b = Math.min(15, Math.max(0, value | 0));
    this.light[idx] = sun | b;
  }
  clone() {
    const copy = new Chunk(this.cx, this.cz);
    copy.blocks.set(this.blocks);
    copy.light.set(this.light);
    copy.heightmap.set(this.heightmap);
    copy.biomeMap.set(this.biomeMap);
    copy.generated = this.generated;
    copy.decorated = this.decorated;
    copy.modified = this.modified;
    copy.recomputeSectionCounts();
    return copy;
  }
  equals(other) {
    if (other.cx !== this.cx || other.cz !== this.cz) {
      return false;
    }
    for (let i = 0; i < this.blocks.length; i++) {
      if (this.blocks[i] !== other.blocks[i]) {
        return false;
      }
    }
    return true;
  }
  bounds() {
    return {
      minX: this.originX,
      minY: 0,
      minZ: this.originZ,
      maxX: this.originX + CHUNK_X,
      maxY: CHUNK_Y,
      maxZ: this.originZ + CHUNK_Z,
    };
  }
  center() {
    return {
      x: this.originX + CHUNK_X / 2,
      y: CHUNK_Y / 2,
      z: this.originZ + CHUNK_Z / 2,
    };
  }
  distanceSqTo(px, pz) {
    const c = this.center();
    const dx = c.x - px;
    const dz = c.z - pz;
    return dx * dx + dz * dz;
  }
}
export function makeNeighborGetter(chunk, neighbors) {
  return function getBlock(x, y, z) {
    if (y < 0 || y >= CHUNK_Y) {
      return BLOCK.AIR;
    }
    if (x >= 0 && x < CHUNK_X && z >= 0 && z < CHUNK_Z) {
      return chunk.blocks[chunkIndex(x, y, z)];
    }
    const ncx = chunk.cx + Math.floor(x / CHUNK_X);
    const ncz = chunk.cz + Math.floor(z / CHUNK_Z);
    const neighbor = neighbors.get(chunkKey(ncx, ncz));
    if (!neighbor) {
      return BLOCK.AIR;
    }
    const lx = worldToLocal(x + chunk.originX);
    const lz = worldToLocal(z + chunk.originZ);
    return neighbor.blocks[chunkIndex(lx, y, lz)];
  };
}
