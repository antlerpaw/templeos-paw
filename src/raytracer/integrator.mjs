import { Vec3, PI, clamp } from './vec.mjs';
import { Ray, spawnRay } from './ray.mjs';
import { russianRoulette, powerHeuristic } from './sampling.mjs';
export const DEFAULT_INTEGRATOR = {
  maxDepth: 12, minDepthForRR: 3, russianRoulette: true,
  directLightSampling: true, emissiveOnHit: true, backgroundOnMiss: true,
  clampRadiance: 0, epsilon: 0.001,
};
export function estimateDirectLight(scene, hit, rayIn, rng, stats) {
  if (!scene.lights.length || !hit.material || hit.material.isEmissive()) return Vec3.zero();
  const light = scene.lights[rng.int(0, scene.lights.length)];
  const sample = light.sampleSurface ? light.sampleSurface(rng, hit.point) : null;
  if (!sample) return Vec3.zero();
  let direction, pdfSolid, distance;
  if (sample.direction && sample.pdfSolidAngle !== undefined) {
    direction = sample.direction; pdfSolid = sample.pdfSolidAngle; distance = sample.distance;
  } else if (sample.direction && sample.pdf !== undefined && light.constructor.name === 'Sphere') {
    direction = sample.direction; pdfSolid = sample.pdf; distance = sample.distance;
  } else if (sample.point) {
    const to = sample.point.sub(hit.point);
    distance = to.length(); direction = to.normalized();
    const cosLight = Math.abs(direction.neg().dot(sample.normal || hit.normal));
    if (cosLight < 1e-9) return Vec3.zero();
    pdfSolid = distance * distance / (cosLight * (1 / Math.max(sample.pdf, 1e-12)));
  } else return Vec3.zero();
  if (!pdfSolid || pdfSolid <= 0 || !Number.isFinite(pdfSolid)) return Vec3.zero();
  const cosSurface = direction.dot(hit.normal);
  if (cosSurface <= 0) return Vec3.zero();
  const shadowRay = spawnRay(hit.point, hit.normal, direction, rayIn.time);
  if (stats) stats.shadowRays++;
  const occluder = scene.hit(shadowRay, 0.001, distance - 0.01);
  if (occluder && occluder.object !== light) return Vec3.zero();
  const emitted = light.material.emitted(sample.u ?? 0.5, sample.v ?? 0.5, sample.point || hit.point.add(direction.scale(distance)));
  const bsdf = hit.material.evaluate ? hit.material.evaluate(rayIn, hit, direction) : Vec3.zero();
  const bsdfPdf = hit.material.scatteringPdf ? hit.material.scatteringPdf(rayIn, hit, direction) : 0;
  const misWeight = powerHeuristic(1, pdfSolid, 1, bsdfPdf);
  const lightChoicePdf = 1 / scene.lights.length;
  return emitted.mul(bsdf).scale(cosSurface * misWeight / (pdfSolid * lightChoicePdf));
}
export function pathTrace(rayIn, scene, rng, opts = {}, stats = null) {
  const o = { ...DEFAULT_INTEGRATOR, ...opts };
  let ray = rayIn;
  let throughput = Vec3.one();
  let radiance = Vec3.zero();
  let specularBounce = true;
  for (let depth = 0; depth < o.maxDepth; depth++) {
    if (stats) stats.rays++;
    const hit = scene.hit(ray, o.epsilon, Infinity);
    if (!hit) {
      if (o.backgroundOnMiss) radiance = radiance.add(throughput.mul(scene.backgroundColor(ray)));
      break;
    }
    if (stats) { stats.hits++; stats.maxDepthReached = Math.max(stats.maxDepthReached || 0, depth); }
    const material = hit.material;
    if (!material) break;
    if (o.emissiveOnHit && material.isEmissive()) {
      if (specularBounce || !o.directLightSampling || depth === 0) {
        radiance = radiance.add(throughput.mul(material.emitted(hit.u, hit.v, hit.point, hit)));
      } else {
        radiance = radiance.add(throughput.mul(material.emitted(hit.u, hit.v, hit.point, hit)).scale(0.0));
      }
      break;
    }
    if (o.directLightSampling && depth < o.maxDepth - 1) {
      const direct = estimateDirectLight(scene, hit, ray, rng, stats);
      if (direct.lengthSquared() > 0) radiance = radiance.add(throughput.mul(direct));
    }
    const scattered = material.scatter(ray, hit, rng);
    if (!scattered) break;
    if (stats) stats.bounces++;
    throughput = throughput.mul(scattered.attenuation);
    specularBounce = !!scattered.specular;
    if (throughput.maxComponent() < 1e-7) break;
    if (o.russianRoulette && depth >= o.minDepthForRR) {
      const rr = russianRoulette(throughput, rng);
      if (stats) { stats.rrTests++; if (!rr.survive) stats.rrKills++; }
      if (!rr.survive) break;
      throughput = throughput.scale(rr.scale);
    }
    ray = scattered.ray;
  }
  if (o.clampRadiance > 0) radiance = radiance.clampComponents(0, o.clampRadiance);
  if (!radiance.isFinite()) radiance = Vec3.zero();
  return radiance;
}
export function rayColor(ray, scene, depth, rng, opts = {}) {
  return pathTrace(ray, scene, rng, { ...opts, maxDepth: depth });
}
export function traceNormal(ray, scene) {
  const hit = scene.hit(ray, 0.001, Infinity);
  if (!hit) return scene.backgroundColor(ray);
  return hit.normal.addScalar(1).scale(0.5);
}
export function traceDepth(ray, scene, near = 0.1, far = 20) {
  const hit = scene.hit(ray, 0.001, Infinity);
  if (!hit) return Vec3.one();
  const t = clamp((hit.t - near) / (far - near), 0, 1);
  return new Vec3(1 - t, 1 - t, 1 - t);
}
export function traceAlbedo(ray, scene) {
  const hit = scene.hit(ray, 0.001, Infinity);
  if (!hit || !hit.material) return scene.backgroundColor(ray);
  if (hit.material.albedo) return hit.material.albedo.value(hit.u, hit.v, hit.point);
  if (hit.material.isEmissive()) return hit.material.emitted(hit.u, hit.v, hit.point, hit);
  return new Vec3(0.5, 0.5, 0.5);
}
export function ambientOcclusion(ray, scene, rng, samples = 16, maxDistance = 2) {
  const hit = scene.hit(ray, 0.001, Infinity);
  if (!hit) return Vec3.one();
  let occluded = 0;
  for (let i = 0; i < samples; i++) {
    const dir = rng.unitVector();
    const oriented = dir.dot(hit.normal) < 0 ? dir.neg() : dir;
    const probe = spawnRay(hit.point, hit.normal, oriented, ray.time);
    if (scene.occluded(probe, 0.001, maxDistance)) occluded++;
  }
  const ao = 1 - occluded / samples;
  return new Vec3(ao, ao, ao);
}
export function whittedTrace(ray, scene, rng, depth = 5) {
  if (depth <= 0) return Vec3.zero();
  const hit = scene.hit(ray, 0.001, Infinity);
  if (!hit) return scene.backgroundColor(ray);
  if (hit.material.isEmissive()) return hit.material.emitted(hit.u, hit.v, hit.point, hit);
  let color = estimateDirectLight(scene, hit, ray, rng, null);
  const scattered = hit.material.scatter(ray, hit, rng);
  if (scattered && scattered.specular) {
    color = color.add(scattered.attenuation.mul(whittedTrace(scattered.ray, scene, rng, depth - 1)));
  } else if (scattered) {
    color = color.add(scattered.attenuation.mul(scene.backgroundColor(scattered.ray)).scale(0.2));
  }
  return color;
}
export class Integrator {
  constructor(opts = {}) { this.opts = { ...DEFAULT_INTEGRATOR, ...opts }; this.stats = this.freshStats(); }
  freshStats() { return { rays: 0, hits: 0, bounces: 0, shadowRays: 0, rrTests: 0, rrKills: 0, maxDepthReached: 0 }; }
  resetStats() { this.stats = this.freshStats(); }
  li(ray, scene, rng) { return pathTrace(ray, scene, rng, this.opts, this.stats); }
}
