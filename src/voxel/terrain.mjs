import { BLOCK } from "./blocks.mjs";
import { CHUNK_X, CHUNK_Y, CHUNK_Z, Chunk } from "./chunk.mjs";
import { NoiseField, Random, clamp, fbm2, fbm3, hash2, hash3, lerp, ridged2, splineSample } from "./noise.mjs";
export const SEA_LEVEL = 22;
export const BIOME = Object.freeze({
  OCEAN: 0,
  BEACH: 1,
  PLAINS: 2,
  FOREST: 3,
  DESERT: 4,
  SNOWY: 5,
  MOUNTAINS: 6,
  SWAMP: 7,
  SAVANNA: 8,
  TAIGA: 9,
  JUNGLE: 10,
  BADLANDS: 11,
});
export const BIOME_NAMES = Object.freeze([
  "ocean",
  "beach",
  "plains",
  "forest",
  "desert",
  "snowy_tundra",
  "mountains",
  "swamp",
  "savanna",
  "taiga",
  "jungle",
  "badlands",
]);
const CONTINENT_SPLINE = [
  [-1, 6],
  [-0.5, 12],
  [-0.2, 18],
  [0, 22],
  [0.3, 27],
  [0.6, 34],
  [1, 44],
];
const EROSION_SPLINE = [
  [-1, 1.4],
  [-0.3, 1.0],
  [0.2, 0.55],
  [0.7, 0.25],
  [1, 0.1],
];
export class TerrainGenerator {
  constructor(seed = 1337, options = {}) {
    this.seed = seed >>> 0;
    this.seaLevel = options.seaLevel ?? SEA_LEVEL;
    this.continent = new NoiseField(this.seed ^ 0x11111111);
    this.erosion = new NoiseField(this.seed ^ 0x22222222);
    this.peaks = new NoiseField(this.seed ^ 0x33333333);
    this.temperature = new NoiseField(this.seed ^ 0x44444444);
    this.humidity = new NoiseField(this.seed ^ 0x55555555);
    this.detail = new NoiseField(this.seed ^ 0x66666666);
    this.caveA = new NoiseField(this.seed ^ 0x77777777);
    this.caveB = new NoiseField(this.seed ^ 0x12345678);
    this.river = new NoiseField(this.seed ^ 0x23456789);
  }
  climateAt(wx, wz) {
    const tempNoise = this.temperature.fbm2(wx * 0.004, wz * 0.004, 3);
    const humidNoise = this.humidity.fbm2(wx * 0.0045 + 100, wz * 0.0045 - 100, 3);
    const altitude = this.heightAt(wx, wz);
    const lapse = Math.max(0, altitude - this.seaLevel) * 0.012;
    const temperature = clamp(0.55 + tempNoise * 0.65 - lapse, -1, 1.5);
    const humidity = clamp(0.5 + humidNoise * 0.7, -0.5, 1.5);
    return { temperature, humidity, altitude };
  }
  rawHeightAt(wx, wz) {
    const continent = this.continent.fbm2(wx * 0.002, wz * 0.002, 4);
    const erosion = this.erosion.fbm2(wx * 0.0022 + 50, wz * 0.0022 - 50, 3);
    const base = splineSample(CONTINENT_SPLINE, continent);
    const amp = splineSample(EROSION_SPLINE, erosion);
    const hills = this.detail.fbm2(wx * 0.012, wz * 0.012, 4) * 5 * amp;
    const ridge = ridged2(this.peaks.seed, wx * 0.004, wz * 0.004, 4);
    const mountainMask = clamp((continent - 0.15) * 2.2, 0, 1) * clamp(1 - erosion, 0, 1);
    const mountains = Math.max(0, ridge) * 22 * mountainMask;
    const riverNoise = Math.abs(this.river.fbm2(wx * 0.003, wz * 0.003, 3));
    let height = base + hills + mountains;
    if (riverNoise < 0.035 && height > this.seaLevel - 2 && height < this.seaLevel + 9) {
      const depth = (0.035 - riverNoise) / 0.035;
      height = lerp(height, this.seaLevel - 2, depth * 0.9);
    }
    return height;
  }
  heightAt(wx, wz) {
    const h = Math.floor(this.rawHeightAt(wx, wz));
    return clamp(h, 2, CHUNK_Y - 6);
  }
  biomeAt(wx, wz) {
    const height = this.heightAt(wx, wz);
    const climate = this.climateAt(wx, wz);
    const t = climate.temperature;
    const hum = climate.humidity;
    if (height < this.seaLevel - 1) {
      return BIOME.OCEAN;
    }
    if (height <= this.seaLevel + 1 && t > 0.1) {
      return BIOME.BEACH;
    }
    if (height > this.seaLevel + 18) {
      return BIOME.MOUNTAINS;
    }
    if (t < 0.05) {
      if (hum > 0.45) {
        return BIOME.TAIGA;
      }
      return BIOME.SNOWY;
    }
    if (t > 0.95) {
      if (hum < 0.25) {
        return BIOME.DESERT;
      }
      if (hum > 0.85) {
        return BIOME.JUNGLE;
      }
      return BIOME.SAVANNA;
    }
    if (t > 0.8 && hum < 0.3) {
      return BIOME.BADLANDS;
    }
    if (hum > 0.85 && height <= this.seaLevel + 3) {
      return BIOME.SWAMP;
    }
    if (hum > 0.55) {
      return BIOME.FOREST;
    }
    if (t > 0.7 && hum < 0.45) {
      return BIOME.SAVANNA;
    }
    return BIOME.PLAINS;
  }
  surfaceBlocks(biome, height, wx, wz) {
    const jitter = hash2(this.seed, wx, wz);
    if (biome === BIOME.DESERT || biome === BIOME.BEACH) {
      return { top: BLOCK.SAND, filler: BLOCK.SAND, fillerDepth: 4, stone: BLOCK.SANDSTONE };
    }
    if (biome === BIOME.OCEAN) {
      if (jitter < 0.3) {
        return { top: BLOCK.GRAVEL, filler: BLOCK.DIRT, fillerDepth: 3, stone: BLOCK.STONE };
      }
      if (jitter < 0.5) {
        return { top: BLOCK.CLAY, filler: BLOCK.CLAY, fillerDepth: 2, stone: BLOCK.STONE };
      }
      return { top: BLOCK.SAND, filler: BLOCK.DIRT, fillerDepth: 3, stone: BLOCK.STONE };
    }
    if (biome === BIOME.SNOWY || biome === BIOME.TAIGA) {
      if (height > this.seaLevel + 12) {
        return { top: BLOCK.SNOW, filler: BLOCK.DIRT, fillerDepth: 2, stone: BLOCK.STONE };
      }
      return { top: BLOCK.GRASS, filler: BLOCK.DIRT, fillerDepth: 3, stone: BLOCK.STONE };
    }
    if (biome === BIOME.MOUNTAINS) {
      if (height > this.seaLevel + 24) {
        return { top: BLOCK.SNOW, filler: BLOCK.STONE, fillerDepth: 1, stone: BLOCK.STONE };
      }
      if (jitter < 0.35) {
        return { top: BLOCK.STONE, filler: BLOCK.STONE, fillerDepth: 1, stone: BLOCK.STONE };
      }
      return { top: BLOCK.GRASS, filler: BLOCK.DIRT, fillerDepth: 2, stone: BLOCK.STONE };
    }
    if (biome === BIOME.BADLANDS) {
      const band = Math.floor(height / 3) % 3;
      const top = band === 0 ? BLOCK.SAND : BLOCK.GRANITE;
      return { top, filler: BLOCK.GRANITE, fillerDepth: 5, stone: BLOCK.STONE };
    }
    if (biome === BIOME.SWAMP) {
      return { top: BLOCK.GRASS, filler: BLOCK.MUD, fillerDepth: 3, stone: BLOCK.STONE };
    }
    return { top: BLOCK.GRASS, filler: BLOCK.DIRT, fillerDepth: 3, stone: BLOCK.STONE };
  }
  stoneVariantAt(wx, wy, wz) {
    if (wy < 10) {
      const deep = fbm3(this.seed ^ 0x9999, wx * 0.05, wy * 0.05, wz * 0.05, 2);
      if (deep > 0.15) {
        return BLOCK.DEEPSLATE;
      }
      if (deep < -0.45) {
        return BLOCK.TUFF;
      }
      return BLOCK.STONE;
    }
    const n = fbm3(this.seed ^ 0x8888, wx * 0.045, wy * 0.045, wz * 0.045, 2);
    if (n > 0.62) {
      return BLOCK.GRANITE;
    }
    if (n > 0.5) {
      return BLOCK.ANDESITE;
    }
    if (n < -0.62) {
      return BLOCK.DIORITE;
    }
    if (n < -0.52) {
      return BLOCK.CALCITE;
    }
    return BLOCK.STONE;
  }
  isCave(wx, wy, wz, surfaceHeight) {
    if (wy < 3 || wy > surfaceHeight - 3) {
      return false;
    }
    const a = this.caveA.fbm3(wx * 0.045, wy * 0.07, wz * 0.045, 2);
    const b = this.caveB.fbm3(wx * 0.045, wy * 0.07, wz * 0.045, 2);
    const spaghetti = a * a + b * b;
    if (spaghetti < 0.012) {
      return true;
    }
    const cheese = fbm3(this.seed ^ 0xabcdef, wx * 0.03, wy * 0.05, wz * 0.03, 2);
    if (cheese > 0.62 && wy < surfaceHeight - 6) {
      return true;
    }
    const entrance = fbm3(this.seed ^ 0x13579, wx * 0.02, wy * 0.04, wz * 0.02, 2);
    if (entrance > 0.55 && wy > surfaceHeight - 9) {
      return true;
    }
    return false;
  }
  oreAt(wx, wy, wz) {
    const r = hash3(this.seed ^ 0x0e0e, wx, wy, wz);
    const vein = fbm3(this.seed ^ 0x0f0f, wx * 0.12, wy * 0.12, wz * 0.12, 2);
    if (wy < 12 && r < 0.0016 && vein > 0.1) {
      return BLOCK.DIAMOND_ORE;
    }
    if (wy < 14 && r >= 0.0016 && r < 0.0024) {
      return BLOCK.EMERALD_ORE;
    }
    if (wy < 18 && r >= 0.0024 && r < 0.005) {
      return BLOCK.GOLD_ORE;
    }
    if (wy < 20 && r >= 0.005 && r < 0.0075) {
      return BLOCK.REDSTONE_ORE;
    }
    if (wy < 24 && r >= 0.0075 && r < 0.0095) {
      return BLOCK.LAPIS_ORE;
    }
    if (wy < 36 && r >= 0.0095 && r < 0.017) {
      return BLOCK.IRON_ORE;
    }
    if (wy < 40 && r >= 0.017 && r < 0.023) {
      return BLOCK.COPPER_ORE;
    }
    if (r >= 0.023 && r < 0.036 && vein > -0.2) {
      return BLOCK.COAL_ORE;
    }
    if (wy < 8 && r >= 0.036 && r < 0.037) {
      return BLOCK.AMETHYST;
    }
    return null;
  }
  generateChunk(cx, cz) {
    const chunk = new Chunk(cx, cz);
    this.fillChunk(chunk);
    return chunk;
  }
  fillChunk(chunk) {
    const ox = chunk.originX;
    const oz = chunk.originZ;
    for (let lz = 0; lz < CHUNK_Z; lz++) {
      for (let lx = 0; lx < CHUNK_X; lx++) {
        const wx = ox + lx;
        const wz = oz + lz;
        const height = this.heightAt(wx, wz);
        const biome = this.biomeAt(wx, wz);
        chunk.biomeMap[lz * CHUNK_X + lx] = biome;
        const surf = this.surfaceBlocks(biome, height, wx, wz);
        for (let y = 0; y < CHUNK_Y; y++) {
          let id = BLOCK.AIR;
          if (y === 0) {
            id = BLOCK.BEDROCK;
          } else if (y === 1 && hash3(this.seed, wx, y, wz) < 0.6) {
            id = BLOCK.BEDROCK;
          } else if (y === 2 && hash3(this.seed, wx, y, wz) < 0.25) {
            id = BLOCK.BEDROCK;
          } else if (y < height - surf.fillerDepth) {
            id = this.stoneVariantAt(wx, y, wz);
            const ore = this.oreAt(wx, y, wz);
            if (ore !== null && id !== BLOCK.BEDROCK) {
              id = ore;
            }
          } else if (y < height) {
            id = surf.filler;
          } else if (y === height) {
            id = surf.top;
            if (height < this.seaLevel && surf.top === BLOCK.GRASS) {
              id = BLOCK.DIRT;
            }
          } else if (y <= this.seaLevel) {
            const climate = this.climateAt(wx, wz);
            if (y === this.seaLevel && climate.temperature < 0.02 && biome !== BIOME.OCEAN) {
              id = BLOCK.ICE;
            } else {
              id = BLOCK.WATER;
            }
          }
          if (id !== BLOCK.AIR && id !== BLOCK.BEDROCK && y <= height) {
            if (this.isCave(wx, y, wz, height)) {
              id = y < 4 ? BLOCK.LAVA : BLOCK.AIR;
            }
          }
          if (id !== BLOCK.AIR) {
            chunk.set(lx, y, lz, id, false);
          }
        }
      }
    }
    chunk.generated = true;
    chunk.modified = false;
    chunk.recomputeHeightmap();
    chunk.recomputeSectionCounts();
    this.decorateChunk(chunk);
    chunk.decorated = true;
    chunk.recomputeHeightmap();
    chunk.recomputeSectionCounts();
    chunk.dirtyMesh = true;
    chunk.dirtyLight = true;
    return chunk;
  }
  decorateChunk(chunk) {
    const rng = new Random((this.seed ^ Math.imul(chunk.cx, 0x9e3779b1) ^ Math.imul(chunk.cz, 0x85ebca6b)) >>> 0);
    for (let lz = 0; lz < CHUNK_Z; lz++) {
      for (let lx = 0; lx < CHUNK_X; lx++) {
        const wx = chunk.originX + lx;
        const wz = chunk.originZ + lz;
        const biome = chunk.biomeMap[lz * CHUNK_X + lx];
        const groundY = this.heightAt(wx, wz);
        if (groundY <= this.seaLevel) {
          continue;
        }
        if (chunk.get(lx, groundY, lz) === BLOCK.AIR) {
          continue;
        }
        const roll = hash2(this.seed ^ 0xd00d, wx, wz);
        const treeChance = this.treeChance(biome);
        if (roll < treeChance && lx >= 2 && lx <= 13 && lz >= 2 && lz <= 13) {
          this.placeTree(chunk, lx, groundY + 1, lz, biome, rng);
          continue;
        }
        if (biome === BIOME.DESERT && roll < 0.012) {
          this.placeCactus(chunk, lx, groundY + 1, lz, rng);
          continue;
        }
        if (roll >= treeChance && roll < treeChance + 0.03) {
          const top = chunk.get(lx, groundY, lz);
          if (top === BLOCK.GRASS && groundY + 1 < CHUNK_Y) {
            const plant = rng.chance(0.35) ? BLOCK.FLOWER : BLOCK.TALL_GRASS;
            chunk.set(lx, groundY + 1, lz, plant, false);
          }
        }
        if (biome === BIOME.SWAMP && roll > 0.97) {
          chunk.set(lx, groundY + 1, lz, BLOCK.FLOWER, false);
        }
        if (biome === BIOME.JUNGLE && roll > 0.9 && roll < 0.93) {
          const h = rng.int(2, 4);
          for (let i = 0; i < h; i++) {
            if (groundY + 1 + i < CHUNK_Y) {
              chunk.set(lx, groundY + 1 + i, lz, BLOCK.BAMBOO, false);
            }
          }
        }
      }
    }
    this.placeBoulders(chunk, rng);
    this.placeLavaPools(chunk, rng);
  }
  treeChance(biome) {
    switch (biome) {
      case BIOME.FOREST:
        return 0.025;
      case BIOME.TAIGA:
        return 0.02;
      case BIOME.JUNGLE:
        return 0.04;
      case BIOME.PLAINS:
        return 0.004;
      case BIOME.SWAMP:
        return 0.012;
      case BIOME.SAVANNA:
        return 0.006;
      case BIOME.SNOWY:
        return 0.002;
      default:
        return 0;
    }
  }
  placeTree(chunk, x, y, z, biome, rng) {
    const isPine = biome === BIOME.TAIGA || biome === BIOME.SNOWY;
    const isJungle = biome === BIOME.JUNGLE;
    const trunk = isPine ? BLOCK.PINE_LOG : BLOCK.LOG;
    const leaves = isPine ? BLOCK.PINE_LEAVES : BLOCK.LEAVES;
    let trunkHeight = rng.int(4, 6);
    if (isPine) {
      trunkHeight = rng.int(6, 9);
    }
    if (isJungle) {
      trunkHeight = rng.int(7, 11);
    }
    if (y + trunkHeight + 2 >= CHUNK_Y) {
      return false;
    }
    const ground = chunk.get(x, y - 1, z);
    if (ground !== BLOCK.GRASS && ground !== BLOCK.DIRT) {
      return false;
    }
    if (isPine) {
      this.placePineCanopy(chunk, x, y, z, trunkHeight, leaves, rng);
    } else {
      this.placeRoundCanopy(chunk, x, y, z, trunkHeight, leaves, rng, isJungle ? 3 : 2);
    }
    for (let i = 0; i < trunkHeight; i++) {
      chunk.set(x, y + i, z, trunk, false);
    }
    chunk.set(x, y - 1, z, BLOCK.DIRT, false);
    return true;
  }
  placeRoundCanopy(chunk, x, y, z, trunkHeight, leaves, rng, radius) {
    const topY = y + trunkHeight;
    for (let dy = -2; dy <= 1; dy++) {
      const r = dy <= -1 ? radius : radius - 1;
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (dx === 0 && dz === 0 && dy < 1) {
            continue;
          }
          const corner = Math.abs(dx) === r && Math.abs(dz) === r;
          if (corner && (dy === 1 || rng.chance(0.6))) {
            continue;
          }
          const px = x + dx;
          const py = topY + dy;
          const pz = z + dz;
          if (chunk.get(px, py, pz) === BLOCK.AIR) {
            chunk.set(px, py, pz, leaves, false);
          }
        }
      }
    }
  }
  placePineCanopy(chunk, x, y, z, trunkHeight, leaves, rng) {
    const topY = y + trunkHeight;
    for (let level = 0; level < trunkHeight - 2; level++) {
      const py = y + 2 + level;
      const distFromTop = topY - py;
      let r = 1;
      if (distFromTop > 4) {
        r = 2;
      }
      if (level % 2 === 1 && r === 2) {
        r = 1;
      }
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (dx === 0 && dz === 0) {
            continue;
          }
          if (Math.abs(dx) === r && Math.abs(dz) === r && rng.chance(0.5)) {
            continue;
          }
          if (chunk.get(x + dx, py, z + dz) === BLOCK.AIR) {
            chunk.set(x + dx, py, z + dz, leaves, false);
          }
        }
      }
    }
    if (chunk.get(x, topY, z) === BLOCK.AIR) {
      chunk.set(x, topY, z, leaves, false);
    }
  }
  placeCactus(chunk, x, y, z, rng) {
    if (chunk.get(x, y - 1, z) !== BLOCK.SAND) {
      return false;
    }
    const h = rng.int(1, 3);
    for (let i = 0; i < h; i++) {
      if (y + i < CHUNK_Y) {
        chunk.set(x, y + i, z, BLOCK.CACTUS, false);
      }
    }
    return true;
  }
  placeBoulders(chunk, rng) {
    if (!rng.chance(0.25)) {
      return;
    }
    const x = rng.int(2, 13);
    const z = rng.int(2, 13);
    const biome = chunk.biomeMap[z * CHUNK_X + x];
    if (biome !== BIOME.TAIGA && biome !== BIOME.MOUNTAINS && biome !== BIOME.PLAINS) {
      return;
    }
    const groundY = this.heightAt(chunk.originX + x, chunk.originZ + z);
    if (groundY <= this.seaLevel || groundY + 2 >= CHUNK_Y) {
      return;
    }
    const size = rng.int(1, 2);
    for (let dx = -size; dx <= size; dx++) {
      for (let dz = -size; dz <= size; dz++) {
        for (let dy = 0; dy <= size; dy++) {
          if (Math.abs(dx) + Math.abs(dz) + dy > size + 1) {
            continue;
          }
          if (rng.chance(0.25)) {
            continue;
          }
          chunk.set(x + dx, groundY + 1 + dy, z + dz, BLOCK.MOSSY_COBBLE, false);
        }
      }
    }
  }
  placeLavaPools(chunk, rng) {
    if (!rng.chance(0.08)) {
      return;
    }
    const x = rng.int(3, 12);
    const z = rng.int(3, 12);
    const groundY = this.heightAt(chunk.originX + x, chunk.originZ + z);
    if (groundY <= this.seaLevel + 2) {
      return;
    }
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        if (dx * dx + dz * dz > 5) {
          continue;
        }
        chunk.set(x + dx, groundY, z + dz, BLOCK.LAVA, false);
        if (chunk.get(x + dx, groundY + 1, z + dz) !== BLOCK.AIR) {
          chunk.set(x + dx, groundY + 1, z + dz, BLOCK.AIR, false);
        }
      }
    }
  }
  spawnHeight(wx, wz) {
    return Math.max(this.heightAt(wx, wz), this.seaLevel) + 1;
  }
}
export function generateChunk(seed, cx, cz) {
  return new TerrainGenerator(seed).generateChunk(cx, cz);
}
