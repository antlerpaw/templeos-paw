import { Vec3, PI, clamp, clamp01 } from './vec.mjs';
import { Ray, spawnRay } from './ray.mjs';
import { asTexture, textureFromJSON } from './texture.mjs';
import { sampleDirectionCosine, schlickApprox, fresnelSchlick, ggxD, ggxG, fresnelDielectric } from './sampling.mjs';
export class Material {
  constructor(name = '') { this.name = name; }
  scatter(rayIn, hit, rng) { return null; }
  emitted(u, v, point, hit) { return Vec3.zero(); }
  isEmissive() { return false; }
  scatteringPdf(rayIn, hit, scatteredDir) { return 0; }
  evaluate(rayIn, hit, outDir) { return Vec3.zero(); }
}
export class Lambertian extends Material {
  constructor(albedo, name = '') { super(name); this.albedo = asTexture(albedo); }
  scatter(rayIn, hit, rng) {
    const { direction, pdf } = sampleDirectionCosine(hit.normal, rng);
    const dir = direction.nearZero() ? hit.normal.clone() : direction;
    return { ray: spawnRay(hit.point, hit.normal, dir, rayIn.time), attenuation: this.albedo.value(hit.u, hit.v, hit.point), pdf, specular: false, material: this };
  }
  scatteringPdf(rayIn, hit, dir) {
    const cos = dir.normalized().dot(hit.normal);
    return cos <= 0 ? 0 : cos / PI;
  }
  evaluate(rayIn, hit, outDir) {
    if (outDir.normalized().dot(hit.normal) <= 0) return Vec3.zero();
    return this.albedo.value(hit.u, hit.v, hit.point).div(PI);
  }
}
export class Metal extends Material {
  constructor(albedo, fuzz = 0, name = '') { super(name); this.albedo = asTexture(albedo); this.fuzz = clamp(fuzz, 0, 1); }
  scatter(rayIn, hit, rng) {
    const reflected = rayIn.direction.normalized().reflect(hit.normal);
    const dir = this.fuzz > 0 ? reflected.add(rng.pointInUnitSphere().scale(this.fuzz)).normalized() : reflected;
    if (dir.dot(hit.normal) <= 0) return null;
    return { ray: spawnRay(hit.point, hit.normal, dir, rayIn.time), attenuation: this.albedo.value(hit.u, hit.v, hit.point), pdf: 0, specular: true, material: this };
  }
  evaluate() { return Vec3.zero(); }
}
export class Dielectric extends Material {
  constructor(refractionIndex = 1.5, tint = [1, 1, 1], name = '') {
    super(name); this.refractionIndex = refractionIndex; this.tint = Vec3.of(tint);
  }
  scatter(rayIn, hit, rng) {
    const ri = hit.frontFace ? 1 / this.refractionIndex : this.refractionIndex;
    const unit = rayIn.direction.normalized();
    const cosTheta = Math.min(unit.neg().dot(hit.normal), 1);
    const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));
    const cannotRefract = ri * sinTheta > 1;
    let dir;
    if (cannotRefract || schlickApprox(cosTheta, ri) > rng.nextFloat()) dir = unit.reflect(hit.normal);
    else dir = unit.refract(hit.normal, ri);
    return { ray: new Ray(hit.point.add(dir.scale(1e-4)), dir, rayIn.time), attenuation: this.tint.clone(), pdf: 0, specular: true, material: this };
  }
}
export class Emissive extends Material {
  constructor(color, intensity = 1, name = '') {
    super(name); this.texture = asTexture(color); this.intensity = intensity;
  }
  emitted(u, v, point) { return this.texture.value(u, v, point).scale(this.intensity); }
  isEmissive() { return true; }
  scatter() { return null; }
}
export class DiffuseLight extends Emissive {}
export class Isotropic extends Material {
  constructor(albedo, name = '') { super(name); this.albedo = asTexture(albedo); }
  scatter(rayIn, hit, rng) {
    const dir = rng.unitVector();
    return { ray: new Ray(hit.point, dir, rayIn.time), attenuation: this.albedo.value(hit.u, hit.v, hit.point), pdf: 1 / (4 * PI), specular: false, material: this };
  }
  scatteringPdf() { return 1 / (4 * PI); }
  evaluate(rayIn, hit) { return this.albedo.value(hit.u, hit.v, hit.point).div(4 * PI); }
}
export class Glossy extends Material {
  constructor(albedo, roughness = 0.3, metallic = 0, name = '') {
    super(name); this.albedo = asTexture(albedo); this.roughness = clamp01(roughness); this.metallic = clamp01(metallic);
  }
  scatter(rayIn, hit, rng) {
    const albedo = this.albedo.value(hit.u, hit.v, hit.point);
    const f0 = new Vec3(0.04, 0.04, 0.04).lerp(albedo, this.metallic);
    const view = rayIn.direction.normalized().neg();
    const fres = fresnelSchlick(Math.max(0, view.dot(hit.normal)), f0);
    const specProb = clamp(fres.average(), 0.02, 0.98);
    if (rng.nextFloat() < specProb) {
      const reflected = rayIn.direction.normalized().reflect(hit.normal);
      const jitter = rng.pointInUnitSphere().scale(this.roughness * this.roughness);
      const dir = reflected.add(jitter).normalized();
      if (dir.dot(hit.normal) <= 0) return null;
      return { ray: spawnRay(hit.point, hit.normal, dir, rayIn.time), attenuation: fres.div(specProb), pdf: 0, specular: true, material: this };
    }
    const { direction, pdf } = sampleDirectionCosine(hit.normal, rng);
    const diffuse = albedo.scale(1 - this.metallic).mul(Vec3.one().sub(fres));
    return { ray: spawnRay(hit.point, hit.normal, direction, rayIn.time), attenuation: diffuse.div(1 - specProb), pdf, specular: false, material: this };
  }
  evaluate(rayIn, hit, outDir) {
    const n = hit.normal, wo = outDir.normalized(), wi = rayIn.direction.normalized().neg();
    const cosI = wi.dot(n), cosO = wo.dot(n);
    if (cosI <= 0 || cosO <= 0) return Vec3.zero();
    const h = wi.add(wo).normalized();
    const cosH = Math.max(0, h.dot(n));
    const alpha = Math.max(0.001, this.roughness * this.roughness);
    const albedo = this.albedo.value(hit.u, hit.v, hit.point);
    const f0 = new Vec3(0.04, 0.04, 0.04).lerp(albedo, this.metallic);
    const F = fresnelSchlick(Math.max(0, wi.dot(h)), f0);
    const spec = F.scale(ggxD(cosH, alpha) * ggxG(cosI, cosO, alpha) / (4 * cosI * cosO));
    const diffuse = albedo.scale((1 - this.metallic) / PI).mul(Vec3.one().sub(F));
    return diffuse.add(spec);
  }
  scatteringPdf(rayIn, hit, dir) {
    const cos = dir.normalized().dot(hit.normal);
    return cos <= 0 ? 0 : cos / PI;
  }
}
export class NormalMaterial extends Material {
  scatter() { return null; }
  emitted(u, v, point, hit) { return hit ? hit.normal.addScalar(1).scale(0.5) : Vec3.zero(); }
  isEmissive() { return true; }
}
export function materialFromJSON(spec, named = {}) {
  if (typeof spec === 'string') {
    if (!named[spec]) throw new Error(`unknown material: ${spec}`);
    return named[spec];
  }
  if (!spec || typeof spec !== 'object') throw new Error('invalid material spec');
  const albedo = spec.albedo !== undefined ? textureFromJSON(spec.albedo) : spec.color !== undefined ? textureFromJSON(spec.color) : undefined;
  switch ((spec.type || 'lambertian').toLowerCase()) {
    case 'lambertian': case 'lambert': case 'diffuse': return new Lambertian(albedo ?? [0.8, 0.8, 0.8], spec.name || '');
    case 'metal': return new Metal(albedo ?? [0.8, 0.8, 0.8], spec.fuzz ?? spec.roughness ?? 0, spec.name || '');
    case 'dielectric': case 'glass': return new Dielectric(spec.refractionIndex ?? spec.ior ?? 1.5, spec.tint ?? [1, 1, 1], spec.name || '');
    case 'emissive': case 'light': case 'diffuselight': return new Emissive(albedo ?? spec.emission ?? [1, 1, 1], spec.intensity ?? 1, spec.name || '');
    case 'glossy': case 'pbr': return new Glossy(albedo ?? [0.8, 0.8, 0.8], spec.roughness ?? 0.3, spec.metallic ?? 0, spec.name || '');
    case 'isotropic': return new Isotropic(albedo ?? [0.8, 0.8, 0.8], spec.name || '');
    case 'normal': return new NormalMaterial(spec.name || '');
    default: throw new Error(`unknown material type: ${spec.type}`);
  }
}
