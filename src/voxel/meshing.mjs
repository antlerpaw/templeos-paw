import { BLOCK, FACE, FACE_DIRS, registry } from "./blocks.mjs";
import { CHUNK_X, CHUNK_Y, CHUNK_Z, chunkIndex } from "./chunk.mjs";
export const AO_CURVE = Object.freeze([0.45, 0.65, 0.82, 1.0]);
const FACE_CORNERS = [
  [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]],
  [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]],
  [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]],
  [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
  [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
  [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]],
];
const FACE_UV = [
  [0, 0],
  [0, 1],
  [1, 1],
  [1, 0],
];
const TILE_INDEX = new Map();
export function tileIndex(tileName) {
  if (!TILE_INDEX.has(tileName)) {
    TILE_INDEX.set(tileName, TILE_INDEX.size);
  }
  return TILE_INDEX.get(tileName);
}
export function tileUV(tileName, u, v, atlasCols = 16, atlasRows = 16) {
  const idx = tileIndex(tileName);
  const col = idx % atlasCols;
  const row = Math.floor(idx / atlasCols) % atlasRows;
  const eps = 0.02;
  const uu = (col + eps + u * (1 - eps * 2)) / atlasCols;
  const vv = (row + eps + v * (1 - eps * 2)) / atlasRows;
  return [uu, vv];
}
export class MeshBuilder {
  constructor() {
    this.positions = [];
    this.normals = [];
    this.uvs = [];
    this.colors = [];
    this.lights = [];
    this.indices = [];
    this.quadCount = 0;
  }
  get vertexCount() {
    return this.positions.length / 3;
  }
  addQuad(corners, normal, uvs, colors, lights, flipDiagonal = false) {
    const base = this.vertexCount;
    for (let i = 0; i < 4; i++) {
      this.positions.push(corners[i][0], corners[i][1], corners[i][2]);
      this.normals.push(normal[0], normal[1], normal[2]);
      this.uvs.push(uvs[i][0], uvs[i][1]);
      this.colors.push(colors[i][0], colors[i][1], colors[i][2]);
      this.lights.push(lights[i]);
    }
    if (flipDiagonal) {
      this.indices.push(base, base + 1, base + 3);
      this.indices.push(base + 1, base + 2, base + 3);
    } else {
      this.indices.push(base, base + 1, base + 2);
      this.indices.push(base, base + 2, base + 3);
    }
    this.quadCount += 1;
  }
  build() {
    return {
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      uvs: new Float32Array(this.uvs),
      colors: new Float32Array(this.colors),
      lights: new Float32Array(this.lights),
      indices: new Uint32Array(this.indices),
      quadCount: this.quadCount,
      vertexCount: this.vertexCount,
      triangleCount: this.indices.length / 3,
    };
  }
  isEmpty() {
    return this.quadCount === 0;
  }
}
export function vertexAO(side1, side2, corner) {
  if (side1 && side2) {
    return 0;
  }
  return 3 - (side1 + side2 + corner);
}
function aoForFace(getBlock, x, y, z, face) {
  const dir = FACE_DIRS[face];
  const nx = x + dir.x;
  const ny = y + dir.y;
  const nz = z + dir.z;
  const corners = FACE_CORNERS[face];
  const result = [];
  for (let i = 0; i < 4; i++) {
    const c = corners[i];
    const axes = [0, 1, 2].filter((axis) => {
      const d = [dir.x, dir.y, dir.z][axis];
      return d === 0;
    });
    const offsets = [0, 0, 0];
    const signs = axes.map((axis) => (c[axis] === 1 ? 1 : -1));
    function occludes(da, db) {
      offsets[0] = 0;
      offsets[1] = 0;
      offsets[2] = 0;
      offsets[axes[0]] = da;
      offsets[axes[1]] = db;
      const id = getBlock(nx + offsets[0], ny + offsets[1], nz + offsets[2]);
      return registry.isOpaque(id) ? 1 : 0;
    }
    const side1 = occludes(signs[0], 0);
    const side2 = occludes(0, signs[1]);
    const corner = occludes(signs[0], signs[1]);
    result.push(vertexAO(side1, side2, corner));
  }
  return result;
}
function faceLight(getSun, getBlockLight, x, y, z, face) {
  const dir = FACE_DIRS[face];
  const nx = x + dir.x;
  const ny = y + dir.y;
  const nz = z + dir.z;
  const sun = getSun(nx, ny, nz);
  const block = getBlockLight(nx, ny, nz);
  return Math.max(sun, block) / 15;
}
export function buildNaiveMesh(chunk, getBlock, options = {}) {
  const opaque = new MeshBuilder();
  const transparent = new MeshBuilder();
  const getSun = options.getSun ?? ((x, y, z) => chunk.getSunLight(x, y, z));
  const getBlockLight = options.getBlockLight ?? ((x, y, z) => chunk.getBlockLight(x, y, z));
  const useAO = options.ambientOcclusion ?? true;
  const originX = chunk.originX;
  const originZ = chunk.originZ;
  for (let y = 0; y < CHUNK_Y; y++) {
    for (let z = 0; z < CHUNK_Z; z++) {
      for (let x = 0; x < CHUNK_X; x++) {
        const id = chunk.blocks[chunkIndex(x, y, z)];
        if (id === BLOCK.AIR) {
          continue;
        }
        const def = registry.get(id);
        const target = def.transparent || def.liquid ? transparent : opaque;
        if (id === BLOCK.FLOWER || id === BLOCK.TALL_GRASS || id === BLOCK.TORCH) {
          addCrossQuad(target, x + originX, y, z + originZ, id, getSun, getBlockLight, x, y, z);
          continue;
        }
        for (let face = 0; face < 6; face++) {
          const dir = FACE_DIRS[face];
          const neighbor = getBlock(x + dir.x, y + dir.y, z + dir.z);
          if (!registry.shouldRenderFace(id, neighbor)) {
            continue;
          }
          const corners = FACE_CORNERS[face].map((c) => {
            let cy = y + c[1];
            if (def.liquid && face === FACE.PY) {
              cy = y + 0.875;
            }
            if (def.liquid && c[1] === 1 && face !== FACE.NY) {
              cy = y + 0.875;
            }
            return [x + originX + c[0], cy, z + originZ + c[2]];
          });
          const tile = registry.tileFor(id, face);
          const uvs = FACE_UV.map(([u, v]) => tileUV(tile, u, v));
          const baseColor = registry.colorFor(id, face);
          const aos = useAO ? aoForFace(getBlock, x, y, z, face) : [3, 3, 3, 3];
          const light = faceLight(getSun, getBlockLight, x, y, z, face);
          const colors = aos.map((ao) => {
            const f = AO_CURVE[ao];
            return [baseColor[0] * f, baseColor[1] * f, baseColor[2] * f];
          });
          const lights = aos.map(() => light);
          const flip = aos[0] + aos[2] > aos[1] + aos[3];
          target.addQuad(corners, [dir.x, dir.y, dir.z], uvs, colors, lights, flip);
        }
      }
    }
  }
  return { opaque: opaque.build(), transparent: transparent.build() };
}
function addCrossQuad(builder, wx, y, wz, id, getSun, getBlockLight, lx, ly, lz) {
  const tile = registry.tileFor(id, FACE.PZ);
  const uvs = FACE_UV.map(([u, v]) => tileUV(tile, u, v));
  const color = registry.colorFor(id, FACE.PZ);
  const light = Math.max(getSun(lx, ly, lz), getBlockLight(lx, ly, lz)) / 15;
  const inset = 0.15;
  const quads = [
    [[wx + inset, y, wz + inset], [wx + inset, y + 1, wz + inset], [wx + 1 - inset, y + 1, wz + 1 - inset], [wx + 1 - inset, y, wz + 1 - inset]],
    [[wx + 1 - inset, y, wz + inset], [wx + 1 - inset, y + 1, wz + inset], [wx + inset, y + 1, wz + 1 - inset], [wx + inset, y, wz + 1 - inset]],
  ];
  for (const corners of quads) {
    const colors = corners.map(() => color);
    const lights = corners.map(() => light);
    builder.addQuad(corners, [0, 1, 0], uvs, colors, lights, false);
    const reversed = [...corners].reverse();
    builder.addQuad(reversed, [0, 1, 0], [...uvs].reverse(), colors, lights, false);
  }
}
function greedyKey(id, ao, light) {
  return (id << 8) | (ao << 4) | light;
}
export function buildGreedyMesh(chunk, getBlock, options = {}) {
  const opaque = new MeshBuilder();
  const transparent = new MeshBuilder();
  const getSun = options.getSun ?? ((x, y, z) => chunk.getSunLight(x, y, z));
  const getBlockLight = options.getBlockLight ?? ((x, y, z) => chunk.getBlockLight(x, y, z));
  const useAO = options.ambientOcclusion ?? true;
  const dims = [CHUNK_X, CHUNK_Y, CHUNK_Z];
  for (let face = 0; face < 6; face++) {
    const dir = FACE_DIRS[face];
    const axis = dir.x !== 0 ? 0 : dir.y !== 0 ? 1 : 2;
    const uAxis = (axis + 1) % 3;
    const vAxis = (axis + 2) % 3;
    const dirVec = [dir.x, dir.y, dir.z];
    const sliceCount = dims[axis];
    const uSize = dims[uAxis];
    const vSize = dims[vAxis];
    for (let slice = 0; slice < sliceCount; slice++) {
      const mask = new Int32Array(uSize * vSize);
      const maskId = new Uint8Array(uSize * vSize);
      const maskAO = new Uint8Array(uSize * vSize * 4);
      const maskLight = new Uint8Array(uSize * vSize);
      for (let v = 0; v < vSize; v++) {
        for (let u = 0; u < uSize; u++) {
          const pos = [0, 0, 0];
          pos[axis] = slice;
          pos[uAxis] = u;
          pos[vAxis] = v;
          const [x, y, z] = pos;
          const id = chunk.blocks[chunkIndex(x, y, z)];
          if (id === BLOCK.AIR) {
            continue;
          }
          const def = registry.get(id);
          if (id === BLOCK.FLOWER || id === BLOCK.TALL_GRASS || id === BLOCK.TORCH) {
            continue;
          }
          const neighbor = getBlock(x + dir.x, y + dir.y, z + dir.z);
          if (!registry.shouldRenderFace(id, neighbor)) {
            continue;
          }
          const aos = useAO ? aoForFace(getBlock, x, y, z, face) : [3, 3, 3, 3];
          const aoPacked = aos[0] | (aos[1] << 2) | (aos[2] << 4) | (aos[3] << 6);
          const sun = getSun(x + dir.x, y + dir.y, z + dir.z);
          const block = getBlockLight(x + dir.x, y + dir.y, z + dir.z);
          const light = Math.max(sun, block);
          const idx = v * uSize + u;
          mask[idx] = greedyKey(id, aoPacked, light) + 1;
          maskId[idx] = id;
          maskLight[idx] = light;
          for (let i = 0; i < 4; i++) {
            maskAO[idx * 4 + i] = aos[i];
          }
        }
      }
      for (let v = 0; v < vSize; v++) {
        for (let u = 0; u < uSize; u++) {
          const idx = v * uSize + u;
          if (mask[idx] === 0) {
            continue;
          }
          const key = mask[idx];
          let width = 1;
          while (u + width < uSize && mask[v * uSize + u + width] === key) {
            width += 1;
          }
          let height = 1;
          let done = false;
          while (v + height < vSize && !done) {
            for (let du = 0; du < width; du++) {
              if (mask[(v + height) * uSize + u + du] !== key) {
                done = true;
                break;
              }
            }
            if (!done) {
              height += 1;
            }
          }
          for (let dv = 0; dv < height; dv++) {
            for (let du = 0; du < width; du++) {
              mask[(v + dv) * uSize + u + du] = 0;
            }
          }
          const id = maskId[idx];
          const def = registry.get(id);
          const target = def.transparent || def.liquid ? transparent : opaque;
          emitGreedyQuad(target, chunk, face, axis, uAxis, vAxis, slice, u, v, width, height, id, maskAO, idx, maskLight[idx], dirVec);
        }
      }
    }
  }
  addCrossPlants(chunk, transparent, getSun, getBlockLight);
  return { opaque: opaque.build(), transparent: transparent.build() };
}
function addCrossPlants(chunk, builder, getSun, getBlockLight) {
  for (let y = 0; y < CHUNK_Y; y++) {
    for (let z = 0; z < CHUNK_Z; z++) {
      for (let x = 0; x < CHUNK_X; x++) {
        const id = chunk.blocks[chunkIndex(x, y, z)];
        if (id === BLOCK.FLOWER || id === BLOCK.TALL_GRASS || id === BLOCK.TORCH) {
          addCrossQuad(builder, x + chunk.originX, y, z + chunk.originZ, id, getSun, getBlockLight, x, y, z);
        }
      }
    }
  }
}
function emitGreedyQuad(builder, chunk, face, axis, uAxis, vAxis, slice, u, v, width, height, id, maskAO, maskIdx, light, dirVec) {
  const base = [0, 0, 0];
  base[axis] = slice;
  base[uAxis] = u;
  base[vAxis] = v;
  const faceOffset = dirVec[axis] > 0 ? 1 : 0;
  const corners2d = [
    [0, 0],
    [0, height],
    [width, height],
    [width, 0],
  ];
  const ordered = orderCornersForFace(face, corners2d, width, height);
  const corners = ordered.map(([du, dv]) => {
    const p = [...base];
    p[axis] += faceOffset;
    p[uAxis] += du;
    p[vAxis] += dv;
    return [p[0] + chunk.originX, p[1], p[2] + chunk.originZ];
  });
  const tile = registry.tileFor(id, face);
  const uvs = ordered.map(([du, dv]) => tileUV(tile, du / width, dv / height));
  const baseColor = registry.colorFor(id, face);
  const aos = [maskAO[maskIdx * 4], maskAO[maskIdx * 4 + 1], maskAO[maskIdx * 4 + 2], maskAO[maskIdx * 4 + 3]];
  const colors = aos.map((ao) => {
    const f = AO_CURVE[ao];
    return [baseColor[0] * f, baseColor[1] * f, baseColor[2] * f];
  });
  const lights = aos.map(() => light / 15);
  const flip = aos[0] + aos[2] > aos[1] + aos[3];
  builder.addQuad(corners, dirVec, uvs, colors, lights, flip);
}
function orderCornersForFace(face, corners2d, width, height) {
  const needsFlip = face === FACE.PX || face === FACE.PY || face === FACE.PZ;
  if (!needsFlip) {
    return corners2d;
  }
  return [
    [width, 0],
    [width, height],
    [0, height],
    [0, 0],
  ];
}
export function countVisibleFaces(chunk, getBlock) {
  let count = 0;
  for (let y = 0; y < CHUNK_Y; y++) {
    for (let z = 0; z < CHUNK_Z; z++) {
      for (let x = 0; x < CHUNK_X; x++) {
        const id = chunk.blocks[chunkIndex(x, y, z)];
        if (id === BLOCK.AIR) {
          continue;
        }
        for (const dir of FACE_DIRS) {
          const neighbor = getBlock(x + dir.x, y + dir.y, z + dir.z);
          if (registry.shouldRenderFace(id, neighbor)) {
            count += 1;
          }
        }
      }
    }
  }
  return count;
}
export function meshStats(meshPair) {
  const opaqueQuads = meshPair.opaque.quadCount;
  const transparentQuads = meshPair.transparent.quadCount;
  return {
    opaqueQuads,
    transparentQuads,
    totalQuads: opaqueQuads + transparentQuads,
    totalTriangles: meshPair.opaque.triangleCount + meshPair.transparent.triangleCount,
    totalVertices: meshPair.opaque.vertexCount + meshPair.transparent.vertexCount,
  };
}
