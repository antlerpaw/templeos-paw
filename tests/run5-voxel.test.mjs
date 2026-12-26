import assert from "node:assert/strict";
import test from "node:test";
import {
  AABB,
  BLOCK,
  BlockRegistry,
  CHUNK_X,
  CHUNK_Y,
  Chunk,
  Entity,
  Frustum,
  LightingEngine,
  Random,
  TerrainGenerator,
  VoxelWorld,
  base64ToBytes,
  buildGreedyMesh,
  buildNaiveMesh,
  bytesToBase64,
  chunkKey,
  computeChunkLighting,
  countVisibleFaces,
  deltaDecode,
  deltaEncode,
  deserializeChunk,
  directionFromYawPitch,
  downsampleChunk,
  fbm2,
  hash2,
  lineOfSight,
  lodForDistance,
  meshStats,
  mulberry32,
  paletteDecode,
  paletteEncode,
  raycastAll,
  raycastVoxel,
  registry,
  rleDecode,
  rleEncode,
  serializeChunk,
  valueNoise2,
  vertexAO,
  worley2,
  worldToChunkCoord,
  worldToLocal,
} from "../src/voxel/index.mjs";

test("registry has core blocks with sane properties", () => {
  assert.ok(registry.count() >= 60);
  assert.equal(registry.get(BLOCK.AIR).solid, false);
  assert.equal(registry.isOpaque(BLOCK.STONE), true);
  assert.equal(registry.isOpaque(BLOCK.GLASS), false);
  assert.equal(registry.isLiquid(BLOCK.WATER), true);
  assert.equal(registry.lightEmission(BLOCK.GLOWSTONE), 15);
  assert.equal(registry.lightEmission(BLOCK.TORCH), 14);
  assert.equal(registry.getByName("diamond_ore").id, BLOCK.DIAMOND_ORE);
  assert.equal(registry.tileFor(BLOCK.GRASS, 2), "grass_top");
  assert.equal(registry.tileFor(BLOCK.GRASS, 3), "dirt");
  assert.equal(registry.breakTime(BLOCK.BEDROCK), Infinity);
  assert.ok(registry.breakTime(BLOCK.STONE, 2, "pickaxe") < registry.breakTime(BLOCK.STONE, 0, "none"));
});

test("registry custom registration and duplicate guard", () => {
  const reg = new BlockRegistry();
  const custom = reg.register("sata_andagi_block", { hardness: 0.5, color: [0.9, 0.7, 0.4] });
  assert.ok(custom.id > BLOCK.SCAFFOLD);
  assert.equal(reg.getByName("sata_andagi_block").id, custom.id);
  assert.throws(() => reg.register("sata_andagi_block"), /duplicate/);
});

test("face culling rules", () => {
  assert.equal(registry.shouldRenderFace(BLOCK.STONE, BLOCK.STONE), false);
  assert.equal(registry.shouldRenderFace(BLOCK.STONE, BLOCK.AIR), true);
  assert.equal(registry.shouldRenderFace(BLOCK.STONE, BLOCK.GLASS), true);
  assert.equal(registry.shouldRenderFace(BLOCK.GLASS, BLOCK.GLASS), false);
  assert.equal(registry.shouldRenderFace(BLOCK.WATER, BLOCK.WATER), false);
  assert.equal(registry.shouldRenderFace(BLOCK.AIR, BLOCK.AIR), false);
  assert.equal(registry.shouldRenderFace(BLOCK.LEAVES, BLOCK.LEAVES), false);
});

test("chunk get/set, heightmap, sections, histogram", () => {
  const chunk = new Chunk(2, -3);
  assert.equal(chunk.originX, 32);
  assert.equal(chunk.originZ, -48);
  chunk.set(1, 10, 1, BLOCK.STONE);
  chunk.set(1, 20, 1, BLOCK.DIRT);
  assert.equal(chunk.get(1, 10, 1), BLOCK.STONE);
  assert.equal(chunk.heightAt(1, 1), 20);
  chunk.set(1, 20, 1, BLOCK.AIR);
  assert.equal(chunk.heightAt(1, 1), 10);
  assert.equal(chunk.countBlock(BLOCK.STONE), 1);
  assert.equal(chunk.nonAirCount, 1);
  assert.equal(chunk.isSectionEmpty(3), true);
  assert.equal(chunk.get(-1, 0, 0), BLOCK.AIR);
  assert.equal(chunk.set(99, 0, 0, BLOCK.STONE), false);
  const copy = chunk.clone();
  assert.ok(chunk.equals(copy));
  copy.set(2, 2, 2, BLOCK.SAND);
  assert.equal(chunk.equals(copy), false);
});

test("world coordinate mapping handles negatives", () => {
  assert.equal(worldToChunkCoord(0), 0);
  assert.equal(worldToChunkCoord(15), 0);
  assert.equal(worldToChunkCoord(16), 1);
  assert.equal(worldToChunkCoord(-1), -1);
  assert.equal(worldToChunkCoord(-16), -1);
  assert.equal(worldToChunkCoord(-17), -2);
  assert.equal(worldToLocal(-1), 15);
  assert.equal(worldToLocal(-16), 0);
  assert.equal(chunkKey(-2, 3), "-2,3");
});

test("noise is deterministic and bounded", () => {
  assert.equal(hash2(7, 3, 4), hash2(7, 3, 4));
  assert.notEqual(hash2(7, 3, 4), hash2(7, 4, 3));
  for (let i = 0; i < 200; i++) {
    const v = valueNoise2(99, i * 0.37, i * -0.11);
    assert.ok(v >= -1 && v <= 1, `value noise ${v}`);
    const f = fbm2(99, i * 0.05, i * 0.07, 4);
    assert.ok(f >= -1 && f <= 1, `fbm ${f}`);
  }
  const w = worley2(5, 1.3, 2.7);
  assert.ok(w.f2 >= w.f1);
  const rngA = mulberry32(123);
  const rngB = mulberry32(123);
  assert.equal(rngA(), rngB());
  const random = new Random(5);
  for (let i = 0; i < 100; i++) {
    const n = random.int(2, 5);
    assert.ok(n >= 2 && n <= 5);
  }
});

test("terrain generation is deterministic with bedrock, stone, surface", () => {
  const a = new TerrainGenerator(42).generateChunk(0, 0);
  const b = new TerrainGenerator(42).generateChunk(0, 0);
  assert.ok(a.equals(b));
  const other = new TerrainGenerator(43).generateChunk(0, 0);
  assert.equal(a.equals(other), false);
  for (let z = 0; z < CHUNK_X; z++) {
    for (let x = 0; x < CHUNK_X; x++) {
      assert.equal(a.get(x, 0, z), BLOCK.BEDROCK);
      assert.ok(a.heightAt(x, z) >= 2);
      assert.ok(a.heightAt(x, z) < CHUNK_Y);
    }
  }
  assert.ok(a.countBlock(BLOCK.STONE) > 500);
  assert.ok(a.nonAirCount > 2000);
});

test("terrain across area contains water, ores, trees or plants", () => {
  const gen = new TerrainGenerator(1337);
  const totals = new Map();
  for (const seedGen of [gen, new TerrainGenerator(42)]) {
   for (let cz = -4; cz <= 4; cz++) {
    for (let cx = -4; cx <= 4; cx++) {
      const chunk = seedGen.generateChunk(cx, cz);
      for (const [id, n] of chunk.histogram()) {
        totals.set(id, (totals.get(id) ?? 0) + n);
      }
    }
   }
  }
  assert.ok((totals.get(BLOCK.WATER) ?? 0) > 0, "expected water somewhere");
  assert.ok((totals.get(BLOCK.COAL_ORE) ?? 0) > 0, "expected coal");
  assert.ok((totals.get(BLOCK.IRON_ORE) ?? 0) > 0, "expected iron");
  const vegetation = (totals.get(BLOCK.LOG) ?? 0) + (totals.get(BLOCK.PINE_LOG) ?? 0) + (totals.get(BLOCK.TALL_GRASS) ?? 0);
  assert.ok(vegetation > 0, "expected vegetation");
  const heights = [];
  for (let z = -400; z <= 400; z += 40) {
    for (let x = -400; x <= 400; x += 40) {
      heights.push(gen.heightAt(x, z));
    }
  }
  assert.ok(Math.min(...heights) < 22);
  assert.ok(Math.max(...heights) > 26);
});

test("caves carve air below surface", () => {
  const gen = new TerrainGenerator(42);
  let caveAir = 0;
  for (let cz = -2; cz <= 2; cz++) {
    for (let cx = -2; cx <= 2; cx++) {
      const chunk = gen.generateChunk(cx, cz);
      for (let z = 0; z < 16; z++) {
        for (let x = 0; x < 16; x++) {
          const h = gen.heightAt(chunk.originX + x, chunk.originZ + z);
          for (let y = 4; y < h - 4; y++) {
            if (chunk.get(x, y, z) === BLOCK.AIR) {
              caveAir += 1;
            }
          }
        }
      }
    }
  }
  assert.ok(caveAir > 20, `cave air cells: ${caveAir}`);
});

test("naive meshing culls interior faces of a solid cube", () => {
  const chunk = new Chunk(0, 0);
  chunk.fillBox(4, 4, 4, 6, 6, 6, BLOCK.STONE);
  const getBlock = (x, y, z) => chunk.get(x, y, z);
  assert.equal(countVisibleFaces(chunk, getBlock), 54);
  const mesh = buildNaiveMesh(chunk, getBlock);
  assert.equal(mesh.opaque.quadCount, 54);
  assert.equal(mesh.opaque.vertexCount, 54 * 4);
  assert.equal(mesh.opaque.triangleCount, 54 * 2);
  assert.equal(mesh.transparent.quadCount, 0);
});

test("greedy meshing merges a flat slab into few quads", () => {
  const chunk = new Chunk(0, 0);
  chunk.fillBox(0, 10, 0, 15, 10, 15, BLOCK.STONE);
  computeChunkLighting(chunk);
  const getBlock = (x, y, z) => chunk.get(x, y, z);
  const naive = buildNaiveMesh(chunk, getBlock, { ambientOcclusion: false });
  const greedy = buildGreedyMesh(chunk, getBlock, { ambientOcclusion: false });
  assert.ok(greedy.opaque.quadCount < naive.opaque.quadCount / 4, `greedy ${greedy.opaque.quadCount} vs naive ${naive.opaque.quadCount}`);
  assert.ok(greedy.opaque.quadCount <= 8);
  const stats = meshStats(greedy);
  assert.equal(stats.totalQuads, greedy.opaque.quadCount + greedy.transparent.quadCount);
});

test("greedy mesh of generated chunk is smaller than naive", () => {
  const world = new VoxelWorld(42);
  const chunk = world.ensureChunk(0, 0);
  const getBlock = (x, y, z) => world.localGetter(chunk, x, y, z);
  const naive = buildNaiveMesh(chunk, getBlock);
  const greedy = buildGreedyMesh(chunk, getBlock);
  assert.ok(greedy.opaque.quadCount > 0);
  assert.ok(greedy.opaque.quadCount < naive.opaque.quadCount);
  assert.equal(greedy.opaque.positions.length, greedy.opaque.vertexCount * 3);
  assert.equal(greedy.opaque.indices.length, greedy.opaque.triangleCount * 3);
  for (const idx of greedy.opaque.indices) {
    assert.ok(idx < greedy.opaque.vertexCount);
  }
});

test("ambient occlusion vertex rule", () => {
  assert.equal(vertexAO(1, 1, 0), 0);
  assert.equal(vertexAO(1, 1, 1), 0);
  assert.equal(vertexAO(0, 0, 0), 3);
  assert.equal(vertexAO(1, 0, 0), 2);
  assert.equal(vertexAO(1, 0, 1), 1);
});

test("sunlight reaches surface and is blocked underground", () => {
  const chunk = new Chunk(0, 0);
  chunk.fillBox(0, 0, 0, 15, 20, 15, BLOCK.STONE);
  computeChunkLighting(chunk);
  assert.equal(chunk.getSunLight(8, 63, 8), 15);
  assert.equal(chunk.getSunLight(8, 21, 8), 15);
  assert.equal(chunk.getSunLight(8, 10, 8), 0);
  assert.equal(chunk.getBlockLight(8, 30, 8), 0);
});

test("block light BFS spreads and falls off, removal clears it", () => {
  const chunk = new Chunk(0, 0);
  chunk.fillBox(0, 0, 0, 15, 5, 15, BLOCK.STONE);
  chunk.set(8, 10, 8, BLOCK.GLOWSTONE);
  const engine = computeChunkLighting(chunk);
  assert.equal(chunk.getBlockLight(8, 10, 8), 15);
  assert.equal(chunk.getBlockLight(9, 10, 8), 14);
  assert.equal(chunk.getBlockLight(11, 10, 8), 12);
  assert.ok(chunk.getBlockLight(8, 6, 8) > 0);
  chunk.set(8, 10, 8, BLOCK.AIR);
  engine.updateAfterEdit(chunk, 8, 10, 8, BLOCK.GLOWSTONE, BLOCK.AIR);
  assert.equal(chunk.getBlockLight(8, 10, 8), 0);
  assert.equal(chunk.getBlockLight(9, 10, 8), 0);
  assert.equal(chunk.getBlockLight(11, 10, 8), 0);
});

test("light does not pass through opaque walls", () => {
  const chunk = new Chunk(0, 0);
  chunk.fillBox(8, 0, 0, 8, 30, 15, BLOCK.STONE);
  chunk.set(4, 15, 8, BLOCK.GLOWSTONE);
  computeChunkLighting(chunk);
  assert.ok(chunk.getBlockLight(7, 15, 8) > 10);
  assert.equal(chunk.getBlockLight(12, 15, 8), 0);
});

test("raycast DDA hits block with correct normal and place cell", () => {
  const world = new VoxelWorld(1);
  const chunk = new Chunk(0, 0);
  chunk.fillBox(0, 0, 0, 15, 10, 15, BLOCK.STONE);
  world.loadChunk(chunk);
  const hit = world.raycast({ x: 8.5, y: 20, z: 8.5 }, { x: 0, y: -1, z: 0 }, 32);
  assert.equal(hit.hit, true);
  assert.equal(hit.y, 10);
  assert.deepEqual(hit.normal, { x: 0, y: 1, z: 0 });
  assert.equal(hit.placeY, 11);
  assert.ok(Math.abs(hit.distance - 9) < 0.001);
  const side = world.raycast({ x: -5, y: 5.5, z: 8.5 }, { x: 1, y: 0, z: 0 }, 32);
  assert.equal(side.hit, true);
  assert.equal(side.x, 0);
  assert.deepEqual(side.normal, { x: -1, y: 0, z: 0 });
  const miss = world.raycast({ x: 8.5, y: 20, z: 8.5 }, { x: 0, y: 1, z: 0 }, 10);
  assert.equal(miss.hit, false);
});

test("raycastAll and lineOfSight", () => {
  const getBlock = (x, y, z) => {
    if (y === 5 && (x === 3 || x === 6) && z === 0) {
      return BLOCK.STONE;
    }
    return BLOCK.AIR;
  };
  const hits = raycastAll(getBlock, { x: 0.5, y: 5.5, z: 0.5 }, { x: 1, y: 0, z: 0 }, 16);
  assert.deepEqual(hits.map((h) => h.x), [3, 6]);
  assert.equal(lineOfSight(getBlock, { x: 0.5, y: 5.5, z: 0.5 }, { x: 2.5, y: 5.5, z: 0.5 }), true);
  assert.equal(lineOfSight(getBlock, { x: 0.5, y: 5.5, z: 0.5 }, { x: 8.5, y: 5.5, z: 0.5 }), false);
  const dir = directionFromYawPitch(0, 0);
  assert.ok(Math.abs(dir.z - 1) < 1e-9);
  const down = raycastVoxel(getBlock, { x: 3.5, y: 9, z: 0.5 }, { x: 0, y: -1, z: 0 }, 16);
  assert.equal(down.y, 5);
});

test("AABB physics: entity falls, lands, walks into wall", () => {
  const world = new VoxelWorld(1);
  const chunk = new Chunk(0, 0);
  chunk.fillBox(0, 0, 0, 15, 10, 15, BLOCK.STONE);
  chunk.fillBox(12, 11, 0, 12, 14, 15, BLOCK.STONE);
  world.loadChunk(chunk);
  const getBlock = (x, y, z) => world.getBlock(x, y, z);
  const entity = new Entity(8.5, 25, 8.5);
  for (let i = 0; i < 240; i++) {
    entity.update(getBlock, 1 / 60, {});
  }
  assert.equal(entity.onGround, true);
  assert.ok(Math.abs(entity.y - 11) < 0.05, `landed y=${entity.y}`);
  for (let i = 0; i < 240; i++) {
    entity.update(getBlock, 1 / 60, { moveX: 1 });
  }
  assert.ok(entity.x < 12, `wall stop x=${entity.x}`);
  assert.ok(entity.x > 10.5);
  const box = AABB.block(0, 0, 0);
  assert.equal(box.intersects(AABB.block(0, 0, 0)), true);
  assert.equal(box.intersects(AABB.block(2, 0, 0)), false);
});

test("entity jumps and can step onto a slab-height block", () => {
  const world = new VoxelWorld(1);
  const chunk = new Chunk(0, 0);
  chunk.fillBox(0, 0, 0, 15, 10, 15, BLOCK.STONE);
  world.loadChunk(chunk);
  const getBlock = (x, y, z) => world.getBlock(x, y, z);
  const entity = new Entity(8.5, 11.01, 8.5);
  for (let i = 0; i < 30; i++) {
    entity.update(getBlock, 1 / 60, {});
  }
  assert.equal(entity.onGround, true);
  assert.equal(entity.jump(), true);
  let peak = entity.y;
  for (let i = 0; i < 120; i++) {
    entity.update(getBlock, 1 / 60, {});
    peak = Math.max(peak, entity.y);
  }
  assert.ok(peak > 12.2, `jump peak ${peak}`);
  assert.equal(entity.onGround, true);
});

test("serialization roundtrip, RLE, palette, delta, base64", () => {
  const chunk = new TerrainGenerator(7).generateChunk(-2, 5);
  const bytes = serializeChunk(chunk);
  assert.ok(bytes.length < chunk.blocks.length);
  const back = deserializeChunk(bytes);
  assert.ok(chunk.equals(back));
  assert.equal(back.cx, -2);
  assert.equal(back.cz, 5);
  assert.deepEqual([...back.biomeMap], [...chunk.biomeMap]);
  const corrupted = new Uint8Array(bytes);
  corrupted[10] ^= 0xff;
  assert.throws(() => deserializeChunk(corrupted), /checksum/);
  const data = new Uint8Array([1, 1, 1, 2, 2, 3, 3, 3, 3, 1]);
  assert.deepEqual([...rleDecode(rleEncode(data), data.length)], [...data]);
  const pal = paletteEncode(data);
  assert.deepEqual([...paletteDecode(pal.palette, pal.bits, pal.packed, data.length)], [...data]);
  const edited = chunk.clone();
  edited.set(1, 30, 1, BLOCK.GLOWSTONE);
  edited.set(2, 30, 2, BLOCK.TNT);
  const delta = deltaEncode(chunk, edited);
  const restored = deltaDecode(chunk, delta);
  assert.ok(edited.equals(restored));
  assert.ok(delta.length < 64);
  assert.deepEqual([...base64ToBytes(bytesToBase64(bytes))], [...bytes]);
});

test("world edit, break/place, gravity sand, explosion", () => {
  const world = new VoxelWorld(1);
  const chunk = new Chunk(0, 0);
  chunk.fillBox(0, 0, 0, 15, 10, 15, BLOCK.STONE);
  world.loadChunk(chunk);
  assert.equal(world.placeBlock(8, 11, 8, BLOCK.PLANKS), true);
  assert.equal(world.getBlock(8, 11, 8), BLOCK.PLANKS);
  assert.equal(world.placeBlock(8, 11, 8, BLOCK.DIRT), false);
  const broken = world.breakBlock(8, 11, 8, () => 0);
  assert.equal(broken.broken, true);
  assert.equal(world.getBlock(8, 11, 8), BLOCK.AIR);
  assert.equal(world.breakBlock(8, 0, 8).broken, true);
  world.setBlock(4, 0, 4, BLOCK.BEDROCK, { force: true });
  assert.equal(world.breakBlock(4, 0, 4).broken, false);
  world.setBlock(6, 12, 6, BLOCK.STONE);
  world.setBlock(6, 13, 6, BLOCK.SAND);
  world.setBlock(6, 14, 6, BLOCK.SAND);
  world.setBlock(6, 12, 6, BLOCK.AIR);
  assert.equal(world.getBlock(6, 11, 6), BLOCK.SAND);
  assert.equal(world.getBlock(6, 12, 6), BLOCK.SAND);
  assert.equal(world.getBlock(6, 14, 6), BLOCK.AIR);
  const destroyed = world.explode(8, 10, 8, 2.5);
  assert.ok(destroyed > 0);
  assert.equal(world.getBlock(8, 10, 8), BLOCK.AIR);
});

test("frustum culling and LOD selection", () => {
  assert.equal(lodForDistance(0), 0);
  assert.equal(lodForDistance(4), 1);
  assert.equal(lodForDistance(8), 2);
  assert.equal(lodForDistance(20), 3);
  const world = new VoxelWorld(3);
  world.generateArea(0, 0, 3);
  const camera = { position: { x: 8, y: 40, z: 8 }, yaw: 0, pitch: 0, fov: 75, aspect: 16 / 9, near: 0.1, far: 512 };
  const visible = world.visibleChunks(camera, 6);
  assert.ok(visible.length > 0);
  assert.ok(visible.length < world.chunkCount());
  for (const entry of visible) {
    assert.ok(entry.chunk.cz >= -1, "chunk behind camera should be culled");
  }
  const frustum = Frustum.fromCamera(camera);
  assert.equal(frustum.containsPoint(8, 40, 100), true);
  assert.equal(frustum.containsPoint(8, 40, -100), false);
  const chunk = world.ensureChunk(0, 0);
  const coarse = downsampleChunk(chunk, 4);
  assert.ok(coarse.nonAirCount > 0);
  assert.ok(meshStats(buildGreedyMesh(coarse, (x, y, z) => coarse.get(x, y, z))).totalQuads < meshStats(buildGreedyMesh(chunk, (x, y, z) => chunk.get(x, y, z))).totalQuads);
  const lodMesh = world.buildMesh(0, 0, { lod: 2 });
  assert.ok(lodMesh.opaque.quadCount > 0);
});

test("world area generation, pruning, stats, save/load modified", () => {
  const world = new VoxelWorld(11);
  const generated = world.generateArea(0, 0, 2);
  assert.ok(generated.length >= 9);
  assert.equal(world.chunkCount(), generated.length);
  world.setBlock(8, 50, 8, BLOCK.GLOWSTONE);
  const saved = world.serializeAll();
  assert.equal(saved.size, 1);
  const world2 = new VoxelWorld(11);
  world2.generateArea(0, 0, 2);
  assert.equal(world2.loadSerialized(saved), 1);
  assert.equal(world2.getBlock(8, 50, 8), BLOCK.GLOWSTONE);
  const removed = world.pruneFarChunks(10, 10, 2);
  assert.ok(removed > 0);
  const stats = world.stats();
  assert.equal(stats.seed, 11);
  assert.ok(stats.nonAirBlocks >= 0);
  const tick = world.tick(1 / 20);
  assert.equal(tick.tick, 1);
});

test("lighting engine class direct use", () => {
  const chunk = new Chunk(0, 0);
  chunk.fillBox(0, 0, 0, 15, 3, 15, BLOCK.STONE);
  const engine = LightingEngine.forChunk(chunk);
  engine.computeAll(chunk);
  assert.equal(chunk.dirtyLight, false);
  assert.ok(engine.averageLight(chunk) > 0);
  assert.ok(engine.countDarkCells(chunk, 2) >= 0);
});

test("mesh winding is counter-clockwise viewed from outside", () => {
  const chunk = new Chunk(0, 0);
  chunk.fillBox(4, 4, 4, 6, 6, 6, BLOCK.STONE);
  computeChunkLighting(chunk);
  const getBlock = (x, y, z) => chunk.get(x, y, z);
  for (const mesh of [buildNaiveMesh(chunk, getBlock), buildGreedyMesh(chunk, getBlock, { ambientOcclusion: false })]) {
    const p = mesh.opaque.positions;
    const n = mesh.opaque.normals;
    assert.ok(mesh.opaque.quadCount > 0);
    for (let q = 0; q < mesh.opaque.quadCount; q++) {
      const i = q * 4;
      const a = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
      const b = [p[(i + 1) * 3], p[(i + 1) * 3 + 1], p[(i + 1) * 3 + 2]];
      const c = [p[(i + 2) * 3], p[(i + 2) * 3 + 1], p[(i + 2) * 3 + 2]];
      const u = b.map((v, k) => v - a[k]);
      const v = c.map((value, k) => value - a[k]);
      const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const dot = cross[0] * n[i * 3] + cross[1] * n[i * 3 + 1] + cross[2] * n[i * 3 + 2];
      assert.ok(dot > 0, `quad ${q} winding dot ${dot}`);
    }
  }
});
