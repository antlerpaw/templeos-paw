import { Vec3, degreesToRadians, clamp } from './vec.mjs';
import { Ray } from './ray.mjs';
import { concentricDisk } from './sampling.mjs';
export class Camera {
  constructor(opts = {}) {
    this.lookFrom = Vec3.of(opts.lookFrom ?? opts.position ?? [0, 0, 0]);
    this.lookAt = Vec3.of(opts.lookAt ?? opts.target ?? [0, 0, -1]);
    this.vup = Vec3.of(opts.vup ?? opts.up ?? [0, 1, 0]);
    this.vfov = opts.vfov ?? opts.fov ?? 40;
    this.aspectRatio = opts.aspectRatio ?? 16 / 9;
    this.aperture = opts.aperture ?? 0;
    this.focusDistance = opts.focusDistance ?? opts.focusDist ?? this.lookFrom.distanceTo(this.lookAt);
    this.time0 = opts.time0 ?? 0; this.time1 = opts.time1 ?? 0;
    this.lensRadius = this.aperture / 2;
    this.initialize();
  }
  initialize() {
    const theta = degreesToRadians(this.vfov);
    const h = Math.tan(theta / 2);
    this.viewportHeight = 2 * h;
    this.viewportWidth = this.aspectRatio * this.viewportHeight;
    this.w = this.lookFrom.sub(this.lookAt).normalized();
    this.u = this.vup.cross(this.w).normalized();
    this.v = this.w.cross(this.u);
    this.horizontal = this.u.scale(this.viewportWidth * this.focusDistance);
    this.vertical = this.v.scale(this.viewportHeight * this.focusDistance);
    this.lowerLeft = this.lookFrom.sub(this.horizontal.scale(0.5)).sub(this.vertical.scale(0.5)).sub(this.w.scale(this.focusDistance));
  }
  getRay(s, t, rng = null) {
    let offset = Vec3.zero();
    if (this.lensRadius > 0 && rng) {
      const d = concentricDisk(rng.nextFloat(), rng.nextFloat());
      offset = this.u.scale(d.x * this.lensRadius).add(this.v.scale(d.y * this.lensRadius));
    }
    const origin = this.lookFrom.add(offset);
    const direction = this.lowerLeft.add(this.horizontal.scale(s)).add(this.vertical.scale(t)).sub(origin);
    const time = rng && this.time1 > this.time0 ? rng.range(this.time0, this.time1) : this.time0;
    return new Ray(origin, direction, time);
  }
  getRayForPixel(x, y, width, height, rng) {
    const jitterX = rng ? rng.nextFloat() : 0.5;
    const jitterY = rng ? rng.nextFloat() : 0.5;
    const s = (x + jitterX) / width;
    const t = 1 - (y + jitterY) / height;
    return this.getRay(s, t, rng);
  }
  project(point) {
    const rel = point.sub(this.lookFrom);
    const z = -rel.dot(this.w);
    if (z <= 0) return null;
    const xCam = rel.dot(this.u), yCam = rel.dot(this.v);
    const s = 0.5 + (xCam / z) / this.viewportWidth;
    const t = 0.5 + (yCam / z) / this.viewportHeight;
    return { s, t, depth: z, inFrame: s >= 0 && s <= 1 && t >= 0 && t <= 1 };
  }
  focalLengthPixels(imageHeight) {
    return imageHeight / (2 * Math.tan(degreesToRadians(this.vfov) / 2));
  }
  horizontalFov() {
    return 2 * Math.atan(Math.tan(degreesToRadians(this.vfov) / 2) * this.aspectRatio) * 180 / Math.PI;
  }
  setAspectRatio(ar) { this.aspectRatio = ar; this.initialize(); return this; }
  moveTo(position, target = null) {
    this.lookFrom = Vec3.of(position);
    if (target) this.lookAt = Vec3.of(target);
    this.initialize(); return this;
  }
  orbit(azimuthDeg, elevationDeg, distance = null) {
    const dist = distance ?? this.lookFrom.distanceTo(this.lookAt);
    const az = degreesToRadians(azimuthDeg), el = degreesToRadians(clamp(elevationDeg, -89, 89));
    this.lookFrom = this.lookAt.add(new Vec3(dist * Math.cos(el) * Math.sin(az), dist * Math.sin(el), dist * Math.cos(el) * Math.cos(az)));
    this.initialize(); return this;
  }
  toJSON() {
    return { lookFrom: this.lookFrom.toArray(), lookAt: this.lookAt.toArray(), vup: this.vup.toArray(), vfov: this.vfov, aspectRatio: this.aspectRatio, aperture: this.aperture, focusDistance: this.focusDistance };
  }
  static fromJSON(spec, aspectRatio) {
    return new Camera({ ...spec, aspectRatio: aspectRatio ?? spec.aspectRatio });
  }
}
export class OrthographicCamera {
  constructor(opts = {}) {
    this.lookFrom = Vec3.of(opts.lookFrom ?? [0, 0, 5]);
    this.lookAt = Vec3.of(opts.lookAt ?? [0, 0, 0]);
    this.vup = Vec3.of(opts.vup ?? [0, 1, 0]);
    this.viewWidth = opts.viewWidth ?? 4;
    this.aspectRatio = opts.aspectRatio ?? 16 / 9;
    this.w = this.lookFrom.sub(this.lookAt).normalized();
    this.u = this.vup.cross(this.w).normalized();
    this.v = this.w.cross(this.u);
    this.viewHeight = this.viewWidth / this.aspectRatio;
  }
  getRay(s, t) {
    const origin = this.lookFrom.add(this.u.scale((s - 0.5) * this.viewWidth)).add(this.v.scale((t - 0.5) * this.viewHeight));
    return new Ray(origin, this.w.neg());
  }
  getRayForPixel(x, y, width, height, rng) {
    const jx = rng ? rng.nextFloat() : 0.5, jy = rng ? rng.nextFloat() : 0.5;
    return this.getRay((x + jx) / width, 1 - (y + jy) / height);
  }
}
