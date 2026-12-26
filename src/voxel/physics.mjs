import { BLOCK, registry } from "./blocks.mjs";
export class AABB {
  constructor(minX, minY, minZ, maxX, maxY, maxZ) {
    this.minX = minX;
    this.minY = minY;
    this.minZ = minZ;
    this.maxX = maxX;
    this.maxY = maxY;
    this.maxZ = maxZ;
  }
  static fromCenterSize(cx, cy, cz, width, height, depth = width) {
    const hw = width / 2;
    const hd = depth / 2;
    return new AABB(cx - hw, cy, cz - hd, cx + hw, cy + height, cz + hd);
  }
  static block(x, y, z) {
    return new AABB(x, y, z, x + 1, y + 1, z + 1);
  }
  get width() {
    return this.maxX - this.minX;
  }
  get height() {
    return this.maxY - this.minY;
  }
  get depth() {
    return this.maxZ - this.minZ;
  }
  get centerX() {
    return (this.minX + this.maxX) / 2;
  }
  get centerY() {
    return (this.minY + this.maxY) / 2;
  }
  get centerZ() {
    return (this.minZ + this.maxZ) / 2;
  }
  clone() {
    return new AABB(this.minX, this.minY, this.minZ, this.maxX, this.maxY, this.maxZ);
  }
  offset(dx, dy, dz) {
    return new AABB(
      this.minX + dx,
      this.minY + dy,
      this.minZ + dz,
      this.maxX + dx,
      this.maxY + dy,
      this.maxZ + dz,
    );
  }
  expand(amount) {
    return new AABB(
      this.minX - amount,
      this.minY - amount,
      this.minZ - amount,
      this.maxX + amount,
      this.maxY + amount,
      this.maxZ + amount,
    );
  }
  intersects(other) {
    return (
      this.minX < other.maxX &&
      this.maxX > other.minX &&
      this.minY < other.maxY &&
      this.maxY > other.minY &&
      this.minZ < other.maxZ &&
      this.maxZ > other.minZ
    );
  }
  containsPoint(x, y, z) {
    return x >= this.minX && x < this.maxX && y >= this.minY && y < this.maxY && z >= this.minZ && z < this.maxZ;
  }
  volume() {
    return this.width * this.height * this.depth;
  }
}
export function aabbIntersectsVoxels(getBlock, box) {
  const x0 = Math.floor(box.minX);
  const x1 = Math.floor(box.maxX - 1e-7);
  const y0 = Math.floor(box.minY);
  const y1 = Math.floor(box.maxY - 1e-7);
  const z0 = Math.floor(box.minZ);
  const z1 = Math.floor(box.maxZ - 1e-7);
  for (let y = y0; y <= y1; y++) {
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        if (registry.isSolid(getBlock(x, y, z))) {
          return true;
        }
      }
    }
  }
  return false;
}
export function collidingBlocks(getBlock, box) {
  const out = [];
  const x0 = Math.floor(box.minX);
  const x1 = Math.floor(box.maxX - 1e-7);
  const y0 = Math.floor(box.minY);
  const y1 = Math.floor(box.maxY - 1e-7);
  const z0 = Math.floor(box.minZ);
  const z1 = Math.floor(box.maxZ - 1e-7);
  for (let y = y0; y <= y1; y++) {
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const id = getBlock(x, y, z);
        if (registry.isSolid(id)) {
          out.push({ x, y, z, id });
        }
      }
    }
  }
  return out;
}
function moveAxis(getBlock, box, axis, amount) {
  if (amount === 0) {
    return { moved: 0, collided: false };
  }
  const EPS = 0.001;
  let target = amount;
  const swept = box.clone();
  if (axis === "x") {
    if (amount > 0) {
      swept.maxX += amount;
    } else {
      swept.minX += amount;
    }
  }
  if (axis === "y") {
    if (amount > 0) {
      swept.maxY += amount;
    } else {
      swept.minY += amount;
    }
  }
  if (axis === "z") {
    if (amount > 0) {
      swept.maxZ += amount;
    } else {
      swept.minZ += amount;
    }
  }
  const blocks = collidingBlocks(getBlock, swept);
  for (const b of blocks) {
    const blockBox = AABB.block(b.x, b.y, b.z);
    if (!box.offset(axis === "x" ? amount : 0, axis === "y" ? amount : 0, axis === "z" ? amount : 0).intersects(blockBox)) {
      if (!swept.intersects(blockBox)) {
        continue;
      }
    }
    if (axis === "x") {
      if (amount > 0 && box.maxX <= blockBox.minX + EPS) {
        target = Math.min(target, blockBox.minX - box.maxX - EPS);
      }
      if (amount < 0 && box.minX >= blockBox.maxX - EPS) {
        target = Math.max(target, blockBox.maxX - box.minX + EPS);
      }
    }
    if (axis === "y") {
      if (amount > 0 && box.maxY <= blockBox.minY + EPS) {
        target = Math.min(target, blockBox.minY - box.maxY - EPS);
      }
      if (amount < 0 && box.minY >= blockBox.maxY - EPS) {
        target = Math.max(target, blockBox.maxY - box.minY + EPS);
      }
    }
    if (axis === "z") {
      if (amount > 0 && box.maxZ <= blockBox.minZ + EPS) {
        target = Math.min(target, blockBox.minZ - box.maxZ - EPS);
      }
      if (amount < 0 && box.minZ >= blockBox.maxZ - EPS) {
        target = Math.max(target, blockBox.maxZ - box.minZ + EPS);
      }
    }
  }
  if (amount > 0) {
    target = Math.max(0, Math.min(amount, target));
  } else {
    target = Math.min(0, Math.max(amount, target));
  }
  if (axis === "x") {
    box.minX += target;
    box.maxX += target;
  }
  if (axis === "y") {
    box.minY += target;
    box.maxY += target;
  }
  if (axis === "z") {
    box.minZ += target;
    box.maxZ += target;
  }
  return { moved: target, collided: Math.abs(target - amount) > 1e-6 };
}
export class Entity {
  constructor(x, y, z, options = {}) {
    this.width = options.width ?? 0.6;
    this.height = options.height ?? 1.8;
    this.box = AABB.fromCenterSize(x, y, z, this.width, this.height);
    this.velocity = { x: 0, y: 0, z: 0 };
    this.onGround = false;
    this.inWater = false;
    this.inLava = false;
    this.flying = options.flying ?? false;
    this.gravity = options.gravity ?? 28;
    this.jumpVelocity = options.jumpVelocity ?? 9;
    this.stepHeight = options.stepHeight ?? 0.6;
    this.eyeHeight = options.eyeHeight ?? 1.62;
    this.fallDistance = 0;
    this.health = options.health ?? 20;
  }
  get x() {
    return this.box.centerX;
  }
  get y() {
    return this.box.minY;
  }
  get z() {
    return this.box.centerZ;
  }
  get eyePosition() {
    return { x: this.x, y: this.y + this.eyeHeight, z: this.z };
  }
  teleport(x, y, z) {
    this.box = AABB.fromCenterSize(x, y, z, this.width, this.height);
    this.velocity = { x: 0, y: 0, z: 0 };
    this.fallDistance = 0;
  }
  jump() {
    if (this.onGround) {
      this.velocity.y = this.jumpVelocity;
      this.onGround = false;
      return true;
    }
    if (this.inWater || this.inLava) {
      this.velocity.y = 4;
      return true;
    }
    return false;
  }
  sampleEnvironment(getBlock) {
    const feet = getBlock(Math.floor(this.x), Math.floor(this.y + 0.2), Math.floor(this.z));
    const waist = getBlock(Math.floor(this.x), Math.floor(this.y + 0.9), Math.floor(this.z));
    const head = getBlock(Math.floor(this.x), Math.floor(this.y + this.eyeHeight), Math.floor(this.z));
    this.inWater = feet === BLOCK.WATER || waist === BLOCK.WATER;
    this.inLava = feet === BLOCK.LAVA || waist === BLOCK.LAVA;
    this.headInWater = head === BLOCK.WATER;
    const below = getBlock(Math.floor(this.x), Math.floor(this.y - 0.1), Math.floor(this.z));
    this.groundBlock = below;
    return { feet, waist, head, below };
  }
  update(getBlock, dt, input = {}) {
    const step = Math.min(dt, 0.05);
    this.sampleEnvironment(getBlock);
    const speed = input.speed ?? 4.3;
    const wishX = (input.moveX ?? 0) * speed;
    const wishZ = (input.moveZ ?? 0) * speed;
    const accel = this.onGround ? 14 : this.inWater ? 6 : 3.5;
    const blend = Math.min(1, accel * step);
    this.velocity.x += (wishX - this.velocity.x) * blend;
    this.velocity.z += (wishZ - this.velocity.z) * blend;
    if (input.jump) {
      this.jump();
    }
    if (this.flying) {
      const vertical = (input.flyUp ? speed : 0) + (input.flyDown ? -speed : 0);
      this.velocity.y += (vertical - this.velocity.y) * Math.min(1, 10 * step);
    } else if (this.inWater) {
      this.velocity.y -= this.gravity * 0.18 * step;
      this.velocity.y *= Math.pow(0.12, step);
      if (input.jump) {
        this.velocity.y = Math.min(this.velocity.y + 18 * step, 3.5);
      }
      this.velocity.y = Math.max(this.velocity.y, -3.5);
      this.fallDistance = 0;
    } else if (this.inLava) {
      this.velocity.y -= this.gravity * 0.12 * step;
      this.velocity.y *= Math.pow(0.05, step);
      this.velocity.y = Math.max(this.velocity.y, -2);
      this.health -= 4 * step;
    } else {
      this.velocity.y -= this.gravity * step;
      this.velocity.y = Math.max(this.velocity.y, -55);
    }
    const beforeY = this.box.minY;
    const wasGround = this.onGround;
    const resultY = moveAxis(getBlock, this.box, "y", this.velocity.y * step);
    this.onGround = this.velocity.y <= 0 && resultY.collided;
    if (resultY.collided) {
      if (this.velocity.y < 0 && !wasGround) {
        const landed = this.fallDistance;
        if (landed > 3.5) {
          this.health -= Math.floor(landed - 3);
        }
        const below = this.groundBlock;
        const bouncy = registry.get(below).bouncy;
        if (bouncy > 0 && Math.abs(this.velocity.y) > 4) {
          this.velocity.y = Math.abs(this.velocity.y) * bouncy;
          this.onGround = false;
        } else {
          this.velocity.y = 0;
        }
        this.fallDistance = 0;
      } else if (this.velocity.y > 0) {
        this.velocity.y = 0;
      }
    } else if (this.velocity.y < 0) {
      this.fallDistance += beforeY - this.box.minY;
    }
    let resultX = moveAxis(getBlock, this.box, "x", this.velocity.x * step);
    if (resultX.collided && this.onGround && this.stepHeight > 0) {
      const saved = this.box.clone();
      const savedVelX = this.velocity.x;
      moveAxis(getBlock, this.box, "y", this.stepHeight);
      const retry = moveAxis(getBlock, this.box, "x", savedVelX * step);
      if (retry.collided && Math.abs(retry.moved) < 0.001) {
        this.box = saved;
      } else {
        moveAxis(getBlock, this.box, "y", -this.stepHeight);
        resultX = retry;
      }
    }
    if (resultX.collided) {
      this.velocity.x = 0;
    }
    let resultZ = moveAxis(getBlock, this.box, "z", this.velocity.z * step);
    if (resultZ.collided && this.onGround && this.stepHeight > 0) {
      const saved = this.box.clone();
      const savedVelZ = this.velocity.z;
      moveAxis(getBlock, this.box, "y", this.stepHeight);
      const retry = moveAxis(getBlock, this.box, "z", savedVelZ * step);
      if (retry.collided && Math.abs(retry.moved) < 0.001) {
        this.box = saved;
      } else {
        moveAxis(getBlock, this.box, "y", -this.stepHeight);
        resultZ = retry;
      }
    }
    if (resultZ.collided) {
      this.velocity.z = 0;
    }
    if (this.onGround && !input.moveX && !input.moveZ) {
      const friction = registry.get(this.groundBlock).friction;
      const decay = Math.pow(Math.max(0, 1 - friction), step * 4);
      this.velocity.x *= decay;
      this.velocity.z *= decay;
    }
    return {
      onGround: this.onGround,
      collidedX: resultX.collided,
      collidedY: resultY.collided,
      collidedZ: resultZ.collided,
      inWater: this.inWater,
      position: { x: this.x, y: this.y, z: this.z },
    };
  }
}
export function moveAABB(getBlock, box, dx, dy, dz) {
  const ry = moveAxis(getBlock, box, "y", dy);
  const rx = moveAxis(getBlock, box, "x", dx);
  const rz = moveAxis(getBlock, box, "z", dz);
  return {
    movedX: rx.moved,
    movedY: ry.moved,
    movedZ: rz.moved,
    collidedX: rx.collided,
    collidedY: ry.collided,
    collidedZ: rz.collided,
    onGround: dy < 0 && ry.collided,
  };
}
export function findSpawnY(getBlock, x, z, maxY = 63) {
  for (let y = maxY; y >= 0; y--) {
    const id = getBlock(Math.floor(x), y, Math.floor(z));
    if (registry.isSolid(id)) {
      return y + 1;
    }
  }
  return maxY;
}
export function isBoxFree(getBlock, box) {
  return !aabbIntersectsVoxels(getBlock, box);
}
