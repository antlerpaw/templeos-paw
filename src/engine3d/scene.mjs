import { Vec3, Mat4, Quat, AABB, clamp, lerp, seededRandom } from './math3d.mjs';
import { Color } from './texture.mjs';
import { Material } from './lighting.mjs';
let nextNodeId = 1;
export class SceneNode {
  constructor(name = 'node') {
    this.id = nextNodeId++;
    this.name = name;
    this.position = Vec3.zero();
    this.rotation = Quat.identity();
    this.scale = Vec3.one();
    this.children = [];
    this.parent = null;
    this.mesh = null;
    this.material = null;
    this.visible = true;
    this.castShadow = true;
    this.receiveShadow = true;
    this.userData = {};
    this._worldMatrix = Mat4.identity();
    this._worldDirty = true;
  }
  addChild(child) {
    if (child.parent) child.parent.removeChild(child);
    child.parent = this;
    this.children.push(child);
    child.markWorldDirty();
    return child;
  }
  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.parent = null;
      child.markWorldDirty();
    }
    return child;
  }
  removeFromParent() {
    if (this.parent) this.parent.removeChild(this);
    return this;
  }
  markWorldDirty() {
    this._worldDirty = true;
    for (const child of this.children) child.markWorldDirty();
  }
  setPosition(p) {
    this.position = p.clone();
    this.markWorldDirty();
    return this;
  }
  setRotation(q) {
    this.rotation = q.clone();
    this.markWorldDirty();
    return this;
  }
  setEuler(pitch, yaw, roll) {
    this.rotation = Quat.fromEuler(pitch, yaw, roll);
    this.markWorldDirty();
    return this;
  }
  setScale(s) {
    this.scale = typeof s === 'number' ? new Vec3(s, s, s) : s.clone();
    this.markWorldDirty();
    return this;
  }
  localMatrix() {
    return Mat4.compose(this.position, this.rotation, this.scale);
  }
  worldMatrix() {
    if (this._worldDirty) {
      const local = this.localMatrix();
      this._worldMatrix = this.parent ? this.parent.worldMatrix().multiply(local) : local;
      this._worldDirty = false;
    }
    return this._worldMatrix;
  }
  worldPosition() {
    return this.worldMatrix().getTranslation();
  }
  worldBounds() {
    if (!this.mesh) return null;
    return this.mesh.bounds().transformed(this.worldMatrix());
  }
  worldBoundingSphere() {
    if (!this.mesh) return null;
    const sphere = this.mesh.boundingSphere();
    const center = this.worldMatrix().transformPoint(sphere.center);
    const scale = this.worldMatrix().getScale();
    const maxScale = Math.max(scale.x, scale.y, scale.z);
    return { center, radius: sphere.radius * maxScale };
  }
  lookAt(target, up = new Vec3(0, 1, 0)) {
    const worldPos = this.worldPosition();
    const forward = target.sub(worldPos).normalize();
    this.rotation = Quat.lookRotation(forward, up);
    this.markWorldDirty();
    return this;
  }
  rotateAxis(axis, angle) {
    const delta = Quat.fromAxisAngle(axis, angle);
    this.rotation = delta.multiply(this.rotation).normalize();
    this.markWorldDirty();
    return this;
  }
  translate(offset, local = false) {
    if (local) {
      const rotated = this.rotation.rotateVec3(offset);
      this.position = this.position.add(rotated);
    } else {
      this.position = this.position.add(offset);
    }
    this.markWorldDirty();
    return this;
  }
  traverse(callback) {
    callback(this);
    for (const child of this.children) child.traverse(callback);
  }
  findByName(name) {
    if (this.name === name) return this;
    for (const child of this.children) {
      const found = child.findByName(name);
      if (found) return found;
    }
    return null;
  }
  findAll(predicate, results = []) {
    if (predicate(this)) results.push(this);
    for (const child of this.children) child.findAll(predicate, results);
    return results;
  }
  collectRenderables(results = []) {
    if (!this.visible) return results;
    if (this.mesh && this.material) results.push(this);
    for (const child of this.children) child.collectRenderables(results);
    return results;
  }
  depth() {
    let d = 0;
    let node = this.parent;
    while (node) {
      d++;
      node = node.parent;
    }
    return d;
  }
  clone(deep = true) {
    const copy = new SceneNode(this.name);
    copy.position = this.position.clone();
    copy.rotation = this.rotation.clone();
    copy.scale = this.scale.clone();
    copy.mesh = this.mesh;
    copy.material = this.material ? this.material.clone() : null;
    copy.visible = this.visible;
    copy.castShadow = this.castShadow;
    copy.receiveShadow = this.receiveShadow;
    copy.userData = { ...this.userData };
    if (deep) {
      for (const child of this.children) copy.addChild(child.clone(true));
    }
    return copy;
  }
}
export class Scene {
  constructor() {
    this.root = new SceneNode('root');
    this.lights = [];
    this.background = new Color(0.1, 0.12, 0.2);
    this.fog = null;
    this.ambient = null;
  }
  add(node) {
    this.root.addChild(node);
    return node;
  }
  remove(node) {
    this.root.removeChild(node);
    return node;
  }
  addLight(light) {
    this.lights.push(light);
    return light;
  }
  removeLight(light) {
    const idx = this.lights.indexOf(light);
    if (idx >= 0) this.lights.splice(idx, 1);
  }
  findByName(name) {
    return this.root.findByName(name);
  }
  renderables() {
    return this.root.collectRenderables([]);
  }
  totalTriangles() {
    return this.renderables().reduce((sum, node) => sum + node.mesh.triangleCount(), 0);
  }
  bounds() {
    const box = new AABB();
    let hasAny = false;
    for (const node of this.renderables()) {
      const nodeBounds = node.worldBounds();
      if (nodeBounds && !nodeBounds.isEmpty()) {
        box.expandByBox(nodeBounds);
        hasAny = true;
      }
    }
    return hasAny ? box : new AABB(new Vec3(-1, -1, -1), new Vec3(1, 1, 1));
  }
  sortByDistance(cameraPosition) {
    const nodes = this.renderables();
    return nodes.sort((a, b) => {
      const da = a.worldPosition().distanceSqTo(cameraPosition);
      const db = b.worldPosition().distanceSqTo(cameraPosition);
      return da - db;
    });
  }
  partitionOpaqueTransparent() {
    const opaque = [];
    const transparent = [];
    for (const node of this.renderables()) {
      if (node.material.opacity < 1) transparent.push(node);
      else opaque.push(node);
    }
    return { opaque, transparent };
  }
}
export class Keyframe {
  constructor(time, value) {
    this.time = time;
    this.value = value;
  }
}
export class AnimationTrack {
  constructor(target, property, keyframes) {
    this.target = target;
    this.property = property;
    this.keyframes = [...keyframes].sort((a, b) => a.time - b.time);
  }
  duration() {
    if (this.keyframes.length === 0) return 0;
    return this.keyframes[this.keyframes.length - 1].time;
  }
  sample(time) {
    if (this.keyframes.length === 0) return null;
    if (time <= this.keyframes[0].time) return this.keyframes[0].value;
    const last = this.keyframes[this.keyframes.length - 1];
    if (time >= last.time) return last.value;
    for (let i = 1; i < this.keyframes.length; i++) {
      if (time <= this.keyframes[i].time) {
        const prev = this.keyframes[i - 1];
        const next = this.keyframes[i];
        const t = (time - prev.time) / (next.time - prev.time);
        return this.interpolate(prev.value, next.value, t);
      }
    }
    return last.value;
  }
  interpolate(a, b, t) {
    if (typeof a === 'number') return lerp(a, b, t);
    if (a instanceof Vec3) return a.lerp(b, t);
    if (a instanceof Quat) return a.slerp(b, t);
    if (a instanceof Color) return a.lerp(b, t);
    return t < 0.5 ? a : b;
  }
  apply(time) {
    const value = this.sample(time);
    if (value === null) return;
    if (this.property === 'position') this.target.setPosition(value);
    else if (this.property === 'rotation') this.target.setRotation(value);
    else if (this.property === 'scale') this.target.setScale(value);
    else this.target[this.property] = value;
  }
}
export class AnimationClip {
  constructor(name, tracks = [], duration = null) {
    this.name = name;
    this.tracks = tracks;
    this.duration = duration ?? Math.max(0, ...tracks.map((t) => t.duration()));
    this.loop = true;
  }
  sample(time) {
    let t = time;
    if (this.loop && this.duration > 0) t = ((time % this.duration) + this.duration) % this.duration;
    else t = clamp(time, 0, this.duration);
    for (const track of this.tracks) track.apply(t);
    return t;
  }
  addTrack(track) {
    this.tracks.push(track);
    this.duration = Math.max(this.duration, track.duration());
    return this;
  }
}
export class AnimationPlayer {
  constructor() {
    this.clips = new Map();
    this.current = null;
    this.time = 0;
    this.playing = false;
    this.speed = 1;
    this.blendFrom = null;
    this.blendTime = 0;
    this.blendDuration = 0;
  }
  addClip(clip) {
    this.clips.set(clip.name, clip);
    return clip;
  }
  play(name, blendDuration = 0) {
    const clip = this.clips.get(name);
    if (!clip) throw new Error(`unknown animation clip: ${name}`);
    if (blendDuration > 0 && this.current) {
      this.blendFrom = this.current;
      this.blendTime = 0;
      this.blendDuration = blendDuration;
    }
    this.current = clip;
    this.time = 0;
    this.playing = true;
    return clip;
  }
  stop() {
    this.playing = false;
  }
  update(dt) {
    if (!this.playing || !this.current) return;
    this.time += dt * this.speed;
    if (this.blendFrom && this.blendTime < this.blendDuration) {
      this.blendTime += dt;
      this.blendFrom.sample(this.time);
    }
    this.current.sample(this.time);
    if (!this.current.loop && this.time >= this.current.duration) this.playing = false;
  }
}
export class Bone {
  constructor(name, position = Vec3.zero()) {
    this.name = name;
    this.position = position.clone();
    this.rotation = Quat.identity();
    this.children = [];
    this.parent = null;
    this.bindWorldMatrix = Mat4.identity();
    this.inverseBindMatrix = Mat4.identity();
  }
  addChild(bone) {
    bone.parent = this;
    this.children.push(bone);
    return bone;
  }
  localMatrix() {
    return Mat4.compose(this.position, this.rotation, Vec3.one());
  }
  worldMatrix() {
    const local = this.localMatrix();
    return this.parent ? this.parent.worldMatrix().multiply(local) : local;
  }
  computeBindPose() {
    this.bindWorldMatrix = this.worldMatrix();
    this.inverseBindMatrix = this.bindWorldMatrix.inverse();
    for (const child of this.children) child.computeBindPose();
  }
  skinMatrix() {
    return this.worldMatrix().multiply(this.inverseBindMatrix);
  }
  findByName(name) {
    if (this.name === name) return this;
    for (const child of this.children) {
      const found = child.findByName(name);
      if (found) return found;
    }
    return null;
  }
  flatten(results = []) {
    results.push(this);
    for (const child of this.children) child.flatten(results);
    return results;
  }
}
export class Skeleton {
  constructor(rootBone) {
    this.root = rootBone;
    this.bones = rootBone.flatten([]);
    this.root.computeBindPose();
    this.boneIndex = new Map(this.bones.map((bone, i) => [bone.name, i]));
  }
  skinMatrices() {
    return this.bones.map((bone) => bone.skinMatrix());
  }
  getBone(name) {
    return this.root.findByName(name);
  }
  poseBone(name, rotation) {
    const bone = this.getBone(name);
    if (bone) bone.rotation = rotation.clone();
    return bone;
  }
  resetPose() {
    for (const bone of this.bones) bone.rotation = Quat.identity();
  }
}
export function skinMesh(mesh, skeleton) {
  const matrices = skeleton.skinMatrices();
  const out = mesh.clone();
  for (let i = 0; i < mesh.vertexCount(); i++) {
    const indices = mesh.skinIndices[i] || [0];
    const weights = mesh.skinWeights[i] || [1];
    let position = Vec3.zero();
    let normal = Vec3.zero();
    let totalWeight = 0;
    for (let k = 0; k < indices.length; k++) {
      const matrix = matrices[indices[k]] || Mat4.identity();
      const weight = weights[k] || 0;
      position = position.add(matrix.transformPoint(mesh.positions[i]).scale(weight));
      normal = normal.add(matrix.transformDirection(mesh.normals[i]).scale(weight));
      totalWeight += weight;
    }
    if (totalWeight > 0) {
      out.positions[i] = position.scale(1 / totalWeight);
      out.normals[i] = normal.normalize();
    }
  }
  return out;
}
export function assignSkinByHeight(mesh, boneCount, minY, maxY) {
  for (let i = 0; i < mesh.vertexCount(); i++) {
    const t = clamp((mesh.positions[i].y - minY) / Math.max(1e-6, maxY - minY), 0, 1);
    const scaled = t * (boneCount - 1);
    const lower = Math.floor(scaled);
    const upper = Math.min(boneCount - 1, lower + 1);
    const frac = scaled - lower;
    mesh.skinIndices[i] = [lower, upper];
    mesh.skinWeights[i] = [1 - frac, frac];
  }
  return mesh;
}
export class Particle {
  constructor() {
    this.position = Vec3.zero();
    this.velocity = Vec3.zero();
    this.acceleration = Vec3.zero();
    this.color = Color.white();
    this.size = 0.1;
    this.age = 0;
    this.lifetime = 1;
    this.alive = false;
    this.rotation = 0;
    this.angularVelocity = 0;
  }
  lifeRatio() {
    return clamp(this.age / Math.max(1e-6, this.lifetime), 0, 1);
  }
}
export class ParticleSystem {
  constructor(options = {}) {
    this.maxParticles = options.maxParticles ?? 1000;
    this.particles = Array.from({ length: this.maxParticles }, () => new Particle());
    this.emitterPosition = options.position ? options.position.clone() : Vec3.zero();
    this.emissionRate = options.emissionRate ?? 50;
    this.emitAccumulator = 0;
    this.gravity = options.gravity ?? new Vec3(0, -9.8, 0);
    this.drag = options.drag ?? 0.1;
    this.lifetimeRange = options.lifetimeRange ?? [1, 2];
    this.speedRange = options.speedRange ?? [1, 3];
    this.direction = options.direction ?? new Vec3(0, 1, 0);
    this.spread = options.spread ?? 0.5;
    this.sizeRange = options.sizeRange ?? [0.05, 0.15];
    this.colorStart = options.colorStart ?? new Color(1, 0.8, 0.3);
    this.colorEnd = options.colorEnd ?? new Color(1, 0.2, 0, 0);
    this.random = seededRandom(options.seed ?? 42);
    this.emitting = true;
  }
  aliveCount() {
    return this.particles.filter((p) => p.alive).length;
  }
  spawnOne() {
    const particle = this.particles.find((p) => !p.alive);
    if (!particle) return null;
    const rand = this.random;
    const theta = rand() * Math.PI * 2;
    const spreadAmount = rand() * this.spread;
    const dir = this.direction.clone();
    dir.x += Math.cos(theta) * spreadAmount;
    dir.z += Math.sin(theta) * spreadAmount;
    dir.y += (rand() - 0.5) * this.spread;
    dir.normalize();
    const speed = lerp(this.speedRange[0], this.speedRange[1], rand());
    particle.position = this.emitterPosition.clone();
    particle.velocity = dir.scale(speed);
    particle.acceleration = Vec3.zero();
    particle.age = 0;
    particle.lifetime = lerp(this.lifetimeRange[0], this.lifetimeRange[1], rand());
    particle.size = lerp(this.sizeRange[0], this.sizeRange[1], rand());
    particle.color = this.colorStart.clone();
    particle.rotation = rand() * Math.PI * 2;
    particle.angularVelocity = (rand() - 0.5) * 4;
    particle.alive = true;
    return particle;
  }
  burst(count) {
    let spawned = 0;
    for (let i = 0; i < count; i++) {
      if (this.spawnOne()) spawned++;
    }
    return spawned;
  }
  update(dt) {
    if (this.emitting) {
      this.emitAccumulator += this.emissionRate * dt;
      while (this.emitAccumulator >= 1) {
        this.spawnOne();
        this.emitAccumulator -= 1;
      }
    }
    for (const particle of this.particles) {
      if (!particle.alive) continue;
      particle.age += dt;
      if (particle.age >= particle.lifetime) {
        particle.alive = false;
        continue;
      }
      particle.velocity = particle.velocity.add(this.gravity.scale(dt));
      particle.velocity = particle.velocity.scale(Math.max(0, 1 - this.drag * dt));
      particle.position = particle.position.add(particle.velocity.scale(dt));
      particle.rotation += particle.angularVelocity * dt;
      const t = particle.lifeRatio();
      particle.color = this.colorStart.lerp(this.colorEnd, t);
    }
  }
  aliveParticles() {
    return this.particles.filter((p) => p.alive);
  }
  clear() {
    for (const particle of this.particles) particle.alive = false;
  }
}
export function createMeshNode(name, mesh, material = new Material()) {
  const node = new SceneNode(name);
  node.mesh = mesh;
  node.material = material;
  return node;
}
