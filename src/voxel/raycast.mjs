import { BLOCK, registry } from "./blocks.mjs";
export function normalizeDir(dir) {
  const len = Math.hypot(dir.x, dir.y, dir.z);
  if (len === 0) {
    return { x: 0, y: 0, z: -1 };
  }
  return { x: dir.x / len, y: dir.y / len, z: dir.z / len };
}
export function raycastVoxel(getBlock, origin, direction, maxDistance = 8, options = {}) {
  const dir = normalizeDir(direction);
  const includeLiquids = options.includeLiquids ?? false;
  const includeNonSolid = options.includeNonSolid ?? false;
  let x = Math.floor(origin.x);
  let y = Math.floor(origin.y);
  let z = Math.floor(origin.z);
  const stepX = dir.x > 0 ? 1 : -1;
  const stepY = dir.y > 0 ? 1 : -1;
  const stepZ = dir.z > 0 ? 1 : -1;
  const tDeltaX = dir.x === 0 ? Infinity : Math.abs(1 / dir.x);
  const tDeltaY = dir.y === 0 ? Infinity : Math.abs(1 / dir.y);
  const tDeltaZ = dir.z === 0 ? Infinity : Math.abs(1 / dir.z);
  let tMaxX = Infinity;
  let tMaxY = Infinity;
  let tMaxZ = Infinity;
  if (dir.x !== 0) {
    const boundary = stepX > 0 ? x + 1 - origin.x : origin.x - x;
    tMaxX = boundary * tDeltaX;
  }
  if (dir.y !== 0) {
    const boundary = stepY > 0 ? y + 1 - origin.y : origin.y - y;
    tMaxY = boundary * tDeltaY;
  }
  if (dir.z !== 0) {
    const boundary = stepZ > 0 ? z + 1 - origin.z : origin.z - z;
    tMaxZ = boundary * tDeltaZ;
  }
  let normal = { x: 0, y: 0, z: 0 };
  let t = 0;
  const maxSteps = Math.ceil(maxDistance * 3) + 10;
  for (let step = 0; step < maxSteps; step++) {
    const id = getBlock(x, y, z);
    if (id !== BLOCK.AIR && step > 0 || (id !== BLOCK.AIR && options.hitOriginCell)) {
      const def = registry.get(id);
      const hitLiquid = def.liquid && includeLiquids;
      const hitSolid = def.solid;
      const hitOther = includeNonSolid && !def.liquid;
      if (hitLiquid || hitSolid || hitOther) {
        return {
          hit: true,
          block: id,
          x,
          y,
          z,
          normal: { ...normal },
          distance: t,
          point: {
            x: origin.x + dir.x * t,
            y: origin.y + dir.y * t,
            z: origin.z + dir.z * t,
          },
          placeX: x + normal.x,
          placeY: y + normal.y,
          placeZ: z + normal.z,
          face: normalToFace(normal),
        };
      }
    }
    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      x += stepX;
      t = tMaxX;
      tMaxX += tDeltaX;
      normal = { x: -stepX, y: 0, z: 0 };
    } else if (tMaxY < tMaxZ) {
      y += stepY;
      t = tMaxY;
      tMaxY += tDeltaY;
      normal = { x: 0, y: -stepY, z: 0 };
    } else {
      z += stepZ;
      t = tMaxZ;
      tMaxZ += tDeltaZ;
      normal = { x: 0, y: 0, z: -stepZ };
    }
    if (t > maxDistance) {
      break;
    }
  }
  return {
    hit: false,
    block: BLOCK.AIR,
    x,
    y,
    z,
    normal: { x: 0, y: 0, z: 0 },
    distance: maxDistance,
    point: {
      x: origin.x + dir.x * maxDistance,
      y: origin.y + dir.y * maxDistance,
      z: origin.z + dir.z * maxDistance,
    },
    placeX: x,
    placeY: y,
    placeZ: z,
    face: -1,
  };
}
export function normalToFace(normal) {
  if (normal.x === 1) {
    return 0;
  }
  if (normal.x === -1) {
    return 1;
  }
  if (normal.y === 1) {
    return 2;
  }
  if (normal.y === -1) {
    return 3;
  }
  if (normal.z === 1) {
    return 4;
  }
  if (normal.z === -1) {
    return 5;
  }
  return -1;
}
export function raycastAll(getBlock, origin, direction, maxDistance = 32) {
  const dir = normalizeDir(direction);
  const hits = [];
  let x = Math.floor(origin.x);
  let y = Math.floor(origin.y);
  let z = Math.floor(origin.z);
  const stepX = dir.x > 0 ? 1 : -1;
  const stepY = dir.y > 0 ? 1 : -1;
  const stepZ = dir.z > 0 ? 1 : -1;
  const tDeltaX = dir.x === 0 ? Infinity : Math.abs(1 / dir.x);
  const tDeltaY = dir.y === 0 ? Infinity : Math.abs(1 / dir.y);
  const tDeltaZ = dir.z === 0 ? Infinity : Math.abs(1 / dir.z);
  let tMaxX = dir.x === 0 ? Infinity : (stepX > 0 ? x + 1 - origin.x : origin.x - x) * tDeltaX;
  let tMaxY = dir.y === 0 ? Infinity : (stepY > 0 ? y + 1 - origin.y : origin.y - y) * tDeltaY;
  let tMaxZ = dir.z === 0 ? Infinity : (stepZ > 0 ? z + 1 - origin.z : origin.z - z) * tDeltaZ;
  let t = 0;
  let normal = { x: 0, y: 0, z: 0 };
  for (let step = 0; step < 512; step++) {
    const id = getBlock(x, y, z);
    if (id !== BLOCK.AIR && step > 0) {
      hits.push({ block: id, x, y, z, distance: t, normal: { ...normal } });
    }
    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      x += stepX;
      t = tMaxX;
      tMaxX += tDeltaX;
      normal = { x: -stepX, y: 0, z: 0 };
    } else if (tMaxY < tMaxZ) {
      y += stepY;
      t = tMaxY;
      tMaxY += tDeltaY;
      normal = { x: 0, y: -stepY, z: 0 };
    } else {
      z += stepZ;
      t = tMaxZ;
      tMaxZ += tDeltaZ;
      normal = { x: 0, y: 0, z: -stepZ };
    }
    if (t > maxDistance) {
      break;
    }
  }
  return hits;
}
export function lineOfSight(getBlock, from, to) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist === 0) {
    return true;
  }
  const hit = raycastVoxel(getBlock, from, { x: dx, y: dy, z: dz }, dist);
  return !hit.hit || hit.distance >= dist - 0.001;
}
export function directionFromYawPitch(yawDeg, pitchDeg) {
  const yaw = (yawDeg * Math.PI) / 180;
  const pitch = (pitchDeg * Math.PI) / 180;
  const cosPitch = Math.cos(pitch);
  return {
    x: -Math.sin(yaw) * cosPitch,
    y: -Math.sin(pitch),
    z: Math.cos(yaw) * cosPitch,
  };
}
