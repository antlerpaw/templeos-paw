import { BLOCK, FACE_DIRS, registry } from "./blocks.mjs";
import { CHUNK_X, CHUNK_Y, CHUNK_Z, chunkIndex, inChunk } from "./chunk.mjs";
export const MAX_LIGHT = 15;
export function packLight(sun, block) {
  const s = Math.min(15, Math.max(0, sun | 0));
  const b = Math.min(15, Math.max(0, block | 0));
  return (s << 4) | b;
}
export function unpackSun(packed) {
  return (packed >> 4) & 0x0f;
}
export function unpackBlock(packed) {
  return packed & 0x0f;
}
export function combinedLight(sun, block, daylight = 1) {
  const sunScaled = Math.floor(sun * Math.min(1, Math.max(0, daylight)));
  return Math.max(sunScaled, block);
}
export function lightBrightness(level) {
  const t = Math.min(15, Math.max(0, level)) / 15;
  return Math.pow(t, 1.6) * 0.92 + 0.08;
}
class LightQueue {
  constructor() {
    this.items = [];
    this.head = 0;
  }
  push(x, y, z, level) {
    this.items.push(x, y, z, level);
  }
  get size() {
    return (this.items.length - this.head) / 4;
  }
  get empty() {
    return this.head >= this.items.length;
  }
  pop() {
    const x = this.items[this.head];
    const y = this.items[this.head + 1];
    const z = this.items[this.head + 2];
    const level = this.items[this.head + 3];
    this.head += 4;
    if (this.head > 8192 && this.head * 2 > this.items.length) {
      this.items = this.items.slice(this.head);
      this.head = 0;
    }
    return { x, y, z, level };
  }
  clear() {
    this.items.length = 0;
    this.head = 0;
  }
}
export class LightingEngine {
  constructor(getBlock, getSun, setSun, getBlockLight, setBlockLight) {
    this.getBlock = getBlock;
    this.getSun = getSun;
    this.setSun = setSun;
    this.getBlockLight = getBlockLight;
    this.setBlockLight = setBlockLight;
  }
  static forChunk(chunk, neighborGetter = null) {
    const getBlock = neighborGetter ?? ((x, y, z) => chunk.get(x, y, z));
    return new LightingEngine(
      getBlock,
      (x, y, z) => chunk.getSunLight(x, y, z),
      (x, y, z, v) => chunk.setSunLight(x, y, z, v),
      (x, y, z) => chunk.getBlockLight(x, y, z),
      (x, y, z, v) => chunk.setBlockLight(x, y, z, v),
    );
  }
  attenuation(id, isSunDownward = false) {
    if (id === BLOCK.AIR) {
      return 1;
    }
    const opacity = registry.lightOpacity(id);
    if (opacity >= 15) {
      return 15;
    }
    if (isSunDownward && opacity <= 1) {
      return 0;
    }
    return Math.max(1, opacity);
  }
  computeSunColumns(chunk) {
    for (let z = 0; z < CHUNK_Z; z++) {
      for (let x = 0; x < CHUNK_X; x++) {
        let level = MAX_LIGHT;
        for (let y = CHUNK_Y - 1; y >= 0; y--) {
          const id = chunk.blocks[chunkIndex(x, y, z)];
          if (registry.isOpaque(id)) {
            chunk.setSunLight(x, y, z, 0);
            level = 0;
            continue;
          }
          if (level > 0) {
            const opacity = registry.lightOpacity(id);
            if (opacity > 1) {
              level = Math.max(0, level - (opacity - 1));
            }
          }
          chunk.setSunLight(x, y, z, level);
        }
      }
    }
  }
  floodSun(chunk) {
    const queue = new LightQueue();
    for (let y = 0; y < CHUNK_Y; y++) {
      for (let z = 0; z < CHUNK_Z; z++) {
        for (let x = 0; x < CHUNK_X; x++) {
          const level = chunk.getSunLight(x, y, z);
          if (level > 1) {
            queue.push(x, y, z, level);
          }
        }
      }
    }
    this.propagate(queue, "sun", chunk);
  }
  floodBlockLight(chunk) {
    const queue = new LightQueue();
    for (let y = 0; y < CHUNK_Y; y++) {
      for (let z = 0; z < CHUNK_Z; z++) {
        for (let x = 0; x < CHUNK_X; x++) {
          const id = chunk.blocks[chunkIndex(x, y, z)];
          const emission = registry.lightEmission(id);
          if (emission > 0) {
            chunk.setBlockLight(x, y, z, emission);
            queue.push(x, y, z, emission);
          } else {
            chunk.setBlockLight(x, y, z, 0);
          }
        }
      }
    }
    this.propagate(queue, "block", chunk);
  }
  propagate(queue, channel, chunk) {
    const getLevel = channel === "sun" ? this.getSun : this.getBlockLight;
    const setLevel = channel === "sun" ? this.setSun : this.setBlockLight;
    let steps = 0;
    while (!queue.empty) {
      steps += 1;
      if (steps > 400000) {
        break;
      }
      const node = queue.pop();
      const current = getLevel(node.x, node.y, node.z);
      if (current !== node.level && current < node.level) {
        continue;
      }
      for (const dir of FACE_DIRS) {
        const nx = node.x + dir.x;
        const ny = node.y + dir.y;
        const nz = node.z + dir.z;
        if (!inChunk(nx, ny, nz)) {
          continue;
        }
        const neighborId = chunk.blocks[chunkIndex(nx, ny, nz)];
        if (registry.isOpaque(neighborId)) {
          continue;
        }
        const isDown = dir.y === -1 && channel === "sun" && node.level === MAX_LIGHT;
        const att = this.attenuation(neighborId, isDown);
        const next = node.level - att;
        if (next <= 0) {
          continue;
        }
        if (next > getLevel(nx, ny, nz)) {
          setLevel(nx, ny, nz, next);
          queue.push(nx, ny, nz, next);
        }
      }
    }
    return steps;
  }
  computeAll(chunk) {
    chunk.light.fill(0);
    this.computeSunColumns(chunk);
    this.floodSun(chunk);
    this.floodBlockLight(chunk);
    chunk.dirtyLight = false;
    return chunk;
  }
  addBlockLightSource(chunk, x, y, z, level) {
    if (!inChunk(x, y, z)) {
      return 0;
    }
    if (level <= chunk.getBlockLight(x, y, z)) {
      return 0;
    }
    chunk.setBlockLight(x, y, z, level);
    const queue = new LightQueue();
    queue.push(x, y, z, level);
    return this.propagate(queue, "block", chunk);
  }
  removeBlockLight(chunk, x, y, z) {
    if (!inChunk(x, y, z)) {
      return 0;
    }
    const oldLevel = chunk.getBlockLight(x, y, z);
    if (oldLevel === 0) {
      return 0;
    }
    const removal = new LightQueue();
    const refill = new LightQueue();
    chunk.setBlockLight(x, y, z, 0);
    removal.push(x, y, z, oldLevel);
    let steps = 0;
    while (!removal.empty) {
      steps += 1;
      if (steps > 400000) {
        break;
      }
      const node = removal.pop();
      for (const dir of FACE_DIRS) {
        const nx = node.x + dir.x;
        const ny = node.y + dir.y;
        const nz = node.z + dir.z;
        if (!inChunk(nx, ny, nz)) {
          continue;
        }
        const neighborLevel = chunk.getBlockLight(nx, ny, nz);
        if (neighborLevel === 0) {
          continue;
        }
        const neighborId = chunk.blocks[chunkIndex(nx, ny, nz)];
        const emission = registry.lightEmission(neighborId);
        if (emission > 0 && neighborLevel === emission) {
          refill.push(nx, ny, nz, neighborLevel);
          continue;
        }
        if (neighborLevel < node.level) {
          chunk.setBlockLight(nx, ny, nz, 0);
          removal.push(nx, ny, nz, neighborLevel);
        } else {
          refill.push(nx, ny, nz, neighborLevel);
        }
      }
    }
    this.propagate(refill, "block", chunk);
    return steps;
  }
  updateAfterEdit(chunk, x, y, z, oldId, newId) {
    const oldEmission = registry.lightEmission(oldId);
    const newEmission = registry.lightEmission(newId);
    if (oldEmission > 0 && newEmission < oldEmission) {
      this.removeBlockLight(chunk, x, y, z);
    }
    if (newEmission > 0) {
      chunk.setBlockLight(x, y, z, 0);
      this.addBlockLightSource(chunk, x, y, z, newEmission);
    }
    if (registry.isOpaque(oldId) !== registry.isOpaque(newId)) {
      this.computeAll(chunk);
      return "full";
    }
    if (registry.lightOpacity(oldId) !== registry.lightOpacity(newId)) {
      this.computeAll(chunk);
      return "full";
    }
    chunk.dirtyLight = false;
    return "incremental";
  }
  sampleCombined(chunk, x, y, z, daylight = 1) {
    const sun = chunk.getSunLight(x, y, z);
    const block = chunk.getBlockLight(x, y, z);
    return combinedLight(sun, block, daylight);
  }
  averageLight(chunk) {
    let sum = 0;
    let count = 0;
    for (let i = 0; i < chunk.light.length; i++) {
      sum += Math.max(unpackSun(chunk.light[i]), unpackBlock(chunk.light[i]));
      count += 1;
    }
    return count === 0 ? 0 : sum / count;
  }
  countDarkCells(chunk, threshold = 2) {
    let n = 0;
    for (let y = 0; y < CHUNK_Y; y++) {
      for (let z = 0; z < CHUNK_Z; z++) {
        for (let x = 0; x < CHUNK_X; x++) {
          const id = chunk.blocks[chunkIndex(x, y, z)];
          if (registry.isOpaque(id)) {
            continue;
          }
          const level = Math.max(chunk.getSunLight(x, y, z), chunk.getBlockLight(x, y, z));
          if (level <= threshold) {
            n += 1;
          }
        }
      }
    }
    return n;
  }
}
export function computeChunkLighting(chunk) {
  const engine = LightingEngine.forChunk(chunk);
  engine.computeAll(chunk);
  return engine;
}
export function smoothLightAt(getLight, x, y, z) {
  let sum = 0;
  let count = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        sum += getLight(x + dx, y + dy, z + dz);
        count += 1;
      }
    }
  }
  return sum / count;
}
