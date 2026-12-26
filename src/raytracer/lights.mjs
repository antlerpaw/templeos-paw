import { Vec3, PI, clamp, clamp01, degreesToRadians } from './vec.mjs';
import { spawnRay } from './ray.mjs';
export class PointLight {
  constructor(position, color = [1, 1, 1], intensity = 1, opts = {}) {
    this.position = Vec3.of(position); this.color = Vec3.of(color); this.intensity = intensity;
    this.decay = opts.decay ?? 2; this.radius = opts.radius ?? 0; this.name = opts.name || 'point';
  }
  sample(point, rng = null) {
    let target = this.position;
    if (this.radius > 0 && rng) target = target.add(rng.pointInUnitSphere().scale(this.radius));
    const to = target.sub(point);
    const distance = to.length();
    const direction = to.normalized();
    const attenuation = this.intensity / Math.pow(Math.max(distance, 1e-4), this.decay);
    return { direction, distance, radiance: this.color.scale(attenuation), pdf: 1, delta: this.radius === 0 };
  }
}
export class DirectionalLight {
  constructor(direction, color = [1, 1, 1], intensity = 1, opts = {}) {
    this.direction = Vec3.of(direction).normalized(); this.color = Vec3.of(color); this.intensity = intensity;
    this.angularRadius = opts.angularRadius ?? 0; this.name = opts.name || 'directional';
  }
  sample(point, rng = null) {
    let dir = this.direction.neg();
    if (this.angularRadius > 0 && rng) {
      const basis = dir.orthonormalBasis();
      const jitter = basis.u.scale(rng.gaussian(0, this.angularRadius)).add(basis.v.scale(rng.gaussian(0, this.angularRadius)));
      dir = dir.add(jitter).normalized();
    }
    return { direction: dir, distance: Infinity, radiance: this.color.scale(this.intensity), pdf: 1, delta: this.angularRadius === 0 };
  }
}
export class SpotLight {
  constructor(position, target, opts = {}) {
    this.position = Vec3.of(position); this.target = Vec3.of(target);
    this.direction = this.target.sub(this.position).normalized();
    this.color = Vec3.of(opts.color || [1, 1, 1]); this.intensity = opts.intensity ?? 1;
    this.innerAngle = degreesToRadians(opts.innerAngle ?? 20);
    this.outerAngle = degreesToRadians(opts.outerAngle ?? 35);
    this.decay = opts.decay ?? 2; this.name = opts.name || 'spot';
  }
  falloff(directionToLight) {
    const cosAngle = directionToLight.neg().dot(this.direction);
    const cosInner = Math.cos(this.innerAngle), cosOuter = Math.cos(this.outerAngle);
    if (cosAngle <= cosOuter) return 0;
    if (cosAngle >= cosInner) return 1;
    const t = (cosAngle - cosOuter) / (cosInner - cosOuter);
    return t * t * (3 - 2 * t);
  }
  sample(point) {
    const to = this.position.sub(point);
    const distance = to.length(), direction = to.normalized();
    const f = this.falloff(direction);
    const attenuation = this.intensity * f / Math.pow(Math.max(distance, 1e-4), this.decay);
    return { direction, distance, radiance: this.color.scale(attenuation), pdf: 1, delta: true };
  }
}
export class RectAreaLight {
  constructor(center, u, v, color = [1, 1, 1], intensity = 1, opts = {}) {
    this.center = Vec3.of(center); this.u = Vec3.of(u); this.v = Vec3.of(v);
    this.color = Vec3.of(color); this.intensity = intensity;
    this.normal = this.u.cross(this.v).normalized();
    this.area = this.u.cross(this.v).length();
    this.name = opts.name || 'rect-area';
    this.doubleSided = opts.doubleSided ?? false;
  }
  corner() { return this.center.sub(this.u.scale(0.5)).sub(this.v.scale(0.5)); }
  sample(point, rng) {
    const target = this.corner().add(this.u.scale(rng.nextFloat())).add(this.v.scale(rng.nextFloat()));
    const to = target.sub(point);
    const distance = to.length(), direction = to.normalized();
    const cosLight = direction.neg().dot(this.normal);
    if (!this.doubleSided && cosLight <= 0) return { direction, distance, radiance: Vec3.zero(), pdf: 0, delta: false };
    const pdf = distance * distance / (Math.abs(cosLight) * this.area);
    return { direction, distance, radiance: this.color.scale(this.intensity), pdf, delta: false, point: target, normal: this.normal.clone() };
  }
  totalPower() { return this.color.scale(this.intensity * this.area * PI); }
}
export class SphereAreaLight {
  constructor(center, radius, color = [1, 1, 1], intensity = 1) {
    this.center = Vec3.of(center); this.radius = radius;
    this.color = Vec3.of(color); this.intensity = intensity; this.name = 'sphere-area';
  }
  sample(point, rng) {
    const toCenter = this.center.sub(point);
    const distSq = toCenter.lengthSquared(), distance = Math.sqrt(distSq);
    if (distance <= this.radius) {
      const dir = rng.unitVector();
      return { direction: dir, distance: this.radius, radiance: this.color.scale(this.intensity), pdf: 1 / (4 * PI), delta: false };
    }
    const cosMax = Math.sqrt(Math.max(0, 1 - this.radius * this.radius / distSq));
    const cosTheta = 1 - rng.nextFloat() * (1 - cosMax);
    const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));
    const phi = rng.range(0, Math.PI * 2);
    const basis = toCenter.normalized().orthonormalBasis();
    const direction = basis.u.scale(sinTheta * Math.cos(phi)).add(basis.v.scale(sinTheta * Math.sin(phi))).add(basis.w.scale(cosTheta)).normalized();
    const pdf = 1 / (2 * PI * (1 - cosMax));
    return { direction, distance, radiance: this.color.scale(this.intensity), pdf, delta: false };
  }
}
export function estimateAnalyticDirect(scene, hit, rayIn, lights, rng) {
  let total = Vec3.zero();
  if (!hit.material || hit.material.isEmissive()) return total;
  for (const light of lights) {
    const sample = light.sample(hit.point, rng);
    if (!sample || sample.radiance.lengthSquared() === 0) continue;
    const cosSurface = sample.direction.dot(hit.normal);
    if (cosSurface <= 0) continue;
    const shadowRay = spawnRay(hit.point, hit.normal, sample.direction, rayIn.time);
    const maxDist = sample.distance === Infinity ? Infinity : sample.distance - 0.01;
    if (scene.occluded(shadowRay, 0.001, maxDist)) continue;
    const bsdf = hit.material.evaluate(rayIn, hit, sample.direction);
    const pdfFactor = sample.delta ? 1 : 1 / Math.max(sample.pdf, 1e-9);
    total = total.add(sample.radiance.mul(bsdf).scale(cosSurface * pdfFactor));
  }
  return total;
}
export function lightFromJSON(spec) {
  switch ((spec.type || 'point').toLowerCase()) {
    case 'point': return new PointLight(spec.position, spec.color, spec.intensity ?? 1, spec);
    case 'directional': case 'sun': return new DirectionalLight(spec.direction, spec.color, spec.intensity ?? 1, spec);
    case 'spot': return new SpotLight(spec.position, spec.target, spec);
    case 'rect': case 'area': return new RectAreaLight(spec.center, spec.u, spec.v, spec.color, spec.intensity ?? 1, spec);
    case 'sphere': return new SphereAreaLight(spec.center, spec.radius, spec.color, spec.intensity ?? 1);
    default: throw new Error(`unknown light type: ${spec.type}`);
  }
}
