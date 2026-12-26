import { Vec3, Mat4, Plane, Ray, clamp, degToRad, lerp } from './math3d.mjs';
export class Frustum {
  constructor(planes = []) {
    this.planes = planes;
  }
  static fromViewProjection(m) {
    const e = m.e;
    const row = (r) => [e[r], e[4 + r], e[8 + r], e[12 + r]];
    const r0 = row(0);
    const r1 = row(1);
    const r2 = row(2);
    const r3 = row(3);
    const make = (a, b, sign) => {
      const x = a[0] + sign * b[0];
      const y = a[1] + sign * b[1];
      const z = a[2] + sign * b[2];
      const w = a[3] + sign * b[3];
      const len = Math.hypot(x, y, z) || 1;
      return new Plane(new Vec3(x / len, y / len, z / len), w / len);
    };
    return new Frustum([
      make(r3, r0, 1), make(r3, r0, -1),
      make(r3, r1, 1), make(r3, r1, -1),
      make(r3, r2, 1), make(r3, r2, -1),
    ]);
  }
  containsPoint(p) {
    for (const plane of this.planes) {
      if (plane.distanceToPoint(p) < 0) return false;
    }
    return true;
  }
  intersectsSphere(center, radius) {
    for (const plane of this.planes) {
      if (plane.distanceToPoint(center) < -radius) return false;
    }
    return true;
  }
  intersectsAABB(box) {
    for (const plane of this.planes) {
      if (!plane.isAABBInFront(box)) return false;
    }
    return true;
  }
  classifySphere(center, radius) {
    let inside = true;
    for (const plane of this.planes) {
      const d = plane.distanceToPoint(center);
      if (d < -radius) return 'outside';
      if (d < radius) inside = false;
    }
    return inside ? 'inside' : 'intersecting';
  }
  corners(invViewProjection) {
    const ndc = [
      [-1, -1, -1], [1, -1, -1], [-1, 1, -1], [1, 1, -1],
      [-1, -1, 1], [1, -1, 1], [-1, 1, 1], [1, 1, 1],
    ];
    return ndc.map(([x, y, z]) => invViewProjection.transformPoint(new Vec3(x, y, z)));
  }
}
export class Camera {
  constructor(options = {}) {
    this.position = options.position ? options.position.clone() : new Vec3(0, 0, 5);
    this.target = options.target ? options.target.clone() : new Vec3(0, 0, 0);
    this.up = options.up ? options.up.clone() : new Vec3(0, 1, 0);
    this.fovY = options.fovY ?? degToRad(60);
    this.aspect = options.aspect ?? 640 / 480;
    this.near = options.near ?? 0.1;
    this.far = options.far ?? 100;
    this.orthographic = options.orthographic ?? false;
    this.orthoSize = options.orthoSize ?? 5;
    this.yaw = 0;
    this.pitch = 0;
    this.syncAnglesFromTarget();
  }
  syncAnglesFromTarget() {
    const dir = this.target.sub(this.position).normalize();
    this.yaw = Math.atan2(-dir.x, -dir.z);
    this.pitch = Math.asin(clamp(dir.y, -1, 1));
  }
  forward() {
    const cp = Math.cos(this.pitch);
    return new Vec3(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp).normalize();
  }
  right() {
    return this.forward().cross(this.up).normalize();
  }
  trueUp() {
    return this.right().cross(this.forward());
  }
  lookAt(target) {
    this.target = target.clone();
    this.syncAnglesFromTarget();
    return this;
  }
  setPosition(p) {
    this.position = p.clone();
    return this;
  }
  viewMatrix() {
    const target = this.position.add(this.forward());
    return Mat4.lookAt(this.position, target, this.up);
  }
  projectionMatrix() {
    if (this.orthographic) {
      const halfH = this.orthoSize / 2;
      const halfW = halfH * this.aspect;
      return Mat4.orthographic(-halfW, halfW, -halfH, halfH, this.near, this.far);
    }
    return Mat4.perspective(this.fovY, this.aspect, this.near, this.far);
  }
  viewProjectionMatrix() {
    return this.projectionMatrix().multiply(this.viewMatrix());
  }
  frustum() {
    return Frustum.fromViewProjection(this.viewProjectionMatrix());
  }
  isSphereVisible(center, radius) {
    return this.frustum().intersectsSphere(center, radius);
  }
  isBoxVisible(box) {
    return this.frustum().intersectsAABB(box);
  }
  projectPoint(world, width, height) {
    const clip = this.viewProjectionMatrix().transformVec4({ x: world.x, y: world.y, z: world.z, w: 1 });
    if (clip.w <= 0) return null;
    const ndcX = clip.x / clip.w;
    const ndcY = clip.y / clip.w;
    const ndcZ = clip.z / clip.w;
    return {
      x: (ndcX * 0.5 + 0.5) * width,
      y: (1 - (ndcY * 0.5 + 0.5)) * height,
      depth: ndcZ * 0.5 + 0.5,
      ndc: new Vec3(ndcX, ndcY, ndcZ),
      behind: false,
    };
  }
  unprojectPoint(screenX, screenY, depth, width, height) {
    const ndcX = (screenX / width) * 2 - 1;
    const ndcY = 1 - (screenY / height) * 2;
    const ndcZ = depth * 2 - 1;
    const inv = this.viewProjectionMatrix().inverse();
    return inv.transformPoint(new Vec3(ndcX, ndcY, ndcZ));
  }
  screenRay(screenX, screenY, width, height) {
    const nearPoint = this.unprojectPoint(screenX, screenY, 0, width, height);
    const farPoint = this.unprojectPoint(screenX, screenY, 1, width, height);
    const direction = farPoint.sub(nearPoint).normalize();
    return new Ray(this.orthographic ? nearPoint : this.position.clone(), direction);
  }
  rotate(deltaYaw, deltaPitch) {
    this.yaw += deltaYaw;
    this.pitch = clamp(this.pitch + deltaPitch, -Math.PI / 2 + 0.01, Math.PI / 2 - 0.01);
    return this;
  }
  moveForward(distance) {
    this.position = this.position.add(this.forward().scale(distance));
    return this;
  }
  moveRight(distance) {
    this.position = this.position.add(this.right().scale(distance));
    return this;
  }
  moveUp(distance) {
    this.position = this.position.add(new Vec3(0, distance, 0));
    return this;
  }
  moveLocal(x, y, z) {
    this.moveRight(x);
    this.moveUp(y);
    this.moveForward(z);
    return this;
  }
  orbitAround(center, deltaYaw, deltaPitch, distance) {
    this.yaw += deltaYaw;
    this.pitch = clamp(this.pitch + deltaPitch, -Math.PI / 2 + 0.01, Math.PI / 2 - 0.01);
    const offset = this.forward().scale(-distance);
    this.position = center.add(offset);
    this.target = center.clone();
    return this;
  }
  dolly(distance, center) {
    const dir = this.position.sub(center).normalize();
    const current = this.position.distanceTo(center);
    const next = Math.max(0.1, current - distance);
    this.position = center.add(dir.scale(next));
    return this;
  }
  pan(deltaX, deltaY) {
    this.position = this.position.add(this.right().scale(deltaX));
    this.position = this.position.add(this.trueUp().scale(deltaY));
    return this;
  }
  frameBox(box, margin = 1.2) {
    const center = box.center();
    const radius = box.extents().length();
    const distance = (radius * margin) / Math.tan(this.fovY / 2);
    const dir = this.forward();
    this.position = center.sub(dir.scale(distance));
    this.target = center;
    this.near = Math.max(0.01, distance - radius * 2);
    this.far = distance + radius * 4;
    return this;
  }
  lerpTo(other, t) {
    const out = new Camera();
    out.position = this.position.lerp(other.position, t);
    out.yaw = lerp(this.yaw, other.yaw, t);
    out.pitch = lerp(this.pitch, other.pitch, t);
    out.fovY = lerp(this.fovY, other.fovY, t);
    out.aspect = this.aspect;
    out.near = lerp(this.near, other.near, t);
    out.far = lerp(this.far, other.far, t);
    return out;
  }
  horizontalFov() {
    return 2 * Math.atan(Math.tan(this.fovY / 2) * this.aspect);
  }
  clone() {
    const cam = new Camera({
      position: this.position, target: this.target, up: this.up,
      fovY: this.fovY, aspect: this.aspect, near: this.near, far: this.far,
      orthographic: this.orthographic, orthoSize: this.orthoSize,
    });
    cam.yaw = this.yaw;
    cam.pitch = this.pitch;
    return cam;
  }
}
export class OrbitControls {
  constructor(camera, target = new Vec3(0, 0, 0)) {
    this.camera = camera;
    this.target = target.clone();
    this.distance = camera.position.distanceTo(target) || 5;
    this.minDistance = 0.5;
    this.maxDistance = 100;
    this.rotateSpeed = 0.005;
    this.zoomSpeed = 0.1;
    this.panSpeed = 0.01;
    this.damping = 0.1;
    this.velocityYaw = 0;
    this.velocityPitch = 0;
    this.autoRotateSpeed = 0;
    this.update();
  }
  rotate(deltaX, deltaY) {
    this.velocityYaw -= deltaX * this.rotateSpeed;
    this.velocityPitch -= deltaY * this.rotateSpeed;
    return this;
  }
  zoom(delta) {
    this.distance = clamp(this.distance * (1 + delta * this.zoomSpeed), this.minDistance, this.maxDistance);
    return this;
  }
  panCamera(deltaX, deltaY) {
    const right = this.camera.right();
    const up = this.camera.trueUp();
    this.target = this.target.add(right.scale(-deltaX * this.panSpeed * this.distance * 0.1));
    this.target = this.target.add(up.scale(deltaY * this.panSpeed * this.distance * 0.1));
    return this;
  }
  update(dt = 1 / 60) {
    if (this.autoRotateSpeed !== 0) this.velocityYaw += this.autoRotateSpeed * dt;
    this.camera.yaw += this.velocityYaw;
    this.camera.pitch = clamp(this.camera.pitch + this.velocityPitch, -Math.PI / 2 + 0.01, Math.PI / 2 - 0.01);
    const keep = 1 - this.damping;
    this.velocityYaw *= keep;
    this.velocityPitch *= keep;
    const offset = this.camera.forward().scale(-this.distance);
    this.camera.position = this.target.add(offset);
    this.camera.target = this.target.clone();
    return this;
  }
}
export class FlyControls {
  constructor(camera) {
    this.camera = camera;
    this.speed = 5;
    this.sprintMultiplier = 3;
    this.mouseSensitivity = 0.003;
    this.keys = new Set();
  }
  keyDown(code) {
    this.keys.add(code);
  }
  keyUp(code) {
    this.keys.delete(code);
  }
  mouseMove(deltaX, deltaY) {
    this.camera.rotate(-deltaX * this.mouseSensitivity, -deltaY * this.mouseSensitivity);
  }
  update(dt) {
    const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const speed = this.speed * (sprint ? this.sprintMultiplier : 1) * dt;
    if (this.keys.has('KeyW')) this.camera.moveForward(speed);
    if (this.keys.has('KeyS')) this.camera.moveForward(-speed);
    if (this.keys.has('KeyA')) this.camera.moveRight(-speed);
    if (this.keys.has('KeyD')) this.camera.moveRight(speed);
    if (this.keys.has('KeyE') || this.keys.has('Space')) this.camera.moveUp(speed);
    if (this.keys.has('KeyQ')) this.camera.moveUp(-speed);
    return this.camera.position;
  }
}
