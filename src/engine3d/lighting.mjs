import { Vec3, Mat4, clamp, clamp01 } from './math3d.mjs';
import { Color } from './texture.mjs';
export class Material {
  constructor(options = {}) {
    this.name = options.name ?? 'material';
    this.color = options.color ?? new Color(0.8, 0.8, 0.8);
    this.ambient = options.ambient ?? new Color(0.15, 0.15, 0.15);
    this.specular = options.specular ?? new Color(0.5, 0.5, 0.5);
    this.emissive = options.emissive ?? new Color(0, 0, 0);
    this.shininess = options.shininess ?? 32;
    this.opacity = options.opacity ?? 1;
    this.texture = options.texture ?? null;
    this.normalMap = options.normalMap ?? null;
    this.shading = options.shading ?? 'phong';
    this.wireframe = options.wireframe ?? false;
    this.doubleSided = options.doubleSided ?? false;
    this.flatShading = options.flatShading ?? false;
    this.metalness = options.metalness ?? 0;
    this.roughness = options.roughness ?? 0.6;
    this.uvScale = options.uvScale ?? { x: 1, y: 1 };
    this.uvOffset = options.uvOffset ?? { x: 0, y: 0 };
  }
  clone() {
    return new Material({
      name: this.name, color: this.color.clone(), ambient: this.ambient.clone(),
      specular: this.specular.clone(), emissive: this.emissive.clone(),
      shininess: this.shininess, opacity: this.opacity, texture: this.texture,
      normalMap: this.normalMap, shading: this.shading, wireframe: this.wireframe,
      doubleSided: this.doubleSided, flatShading: this.flatShading,
      metalness: this.metalness, roughness: this.roughness,
      uvScale: { ...this.uvScale }, uvOffset: { ...this.uvOffset },
    });
  }
  transformedUV(uv) {
    return { x: uv.x * this.uvScale.x + this.uvOffset.x, y: uv.y * this.uvScale.y + this.uvOffset.y };
  }
  sampleAlbedo(uv, lod = 0) {
    if (!this.texture || !uv) return this.color.clone();
    const t = this.transformedUV(uv);
    const texel = this.texture.sample(t.x, t.y, lod);
    return this.color.mul(texel);
  }
}
export class DirectionalLight {
  constructor(options = {}) {
    this.type = 'directional';
    this.direction = (options.direction ?? new Vec3(-0.5, -1, -0.3)).normalize();
    this.color = options.color ?? Color.white();
    this.intensity = options.intensity ?? 1;
    this.castShadow = options.castShadow ?? false;
    this.shadowMapSize = options.shadowMapSize ?? 256;
    this.shadowCameraSize = options.shadowCameraSize ?? 20;
    this.shadowBias = options.shadowBias ?? 0.005;
  }
  directionToLight() {
    return this.direction.negate();
  }
  attenuation() {
    return 1;
  }
  lightViewProjection(center = Vec3.zero(), distance = 30) {
    const eye = center.sub(this.direction.scale(distance));
    const up = Math.abs(this.direction.y) > 0.99 ? new Vec3(0, 0, 1) : new Vec3(0, 1, 0);
    const view = Mat4.lookAt(eye, center, up);
    const half = this.shadowCameraSize / 2;
    const proj = Mat4.orthographic(-half, half, -half, half, 0.1, distance * 2);
    return proj.multiply(view);
  }
}
export class PointLight {
  constructor(options = {}) {
    this.type = 'point';
    this.position = options.position ? options.position.clone() : new Vec3(0, 3, 0);
    this.color = options.color ?? Color.white();
    this.intensity = options.intensity ?? 1;
    this.range = options.range ?? 20;
    this.decay = options.decay ?? 2;
    this.castShadow = options.castShadow ?? false;
    this.shadowBias = options.shadowBias ?? 0.005;
  }
  directionToLight(fromPoint) {
    return this.position.sub(fromPoint).normalize();
  }
  attenuationAt(point) {
    const distance = this.position.distanceTo(point);
    if (distance >= this.range) return 0;
    const falloff = 1 - distance / this.range;
    const physical = 1 / (1 + Math.pow(distance, this.decay) * 0.1);
    return falloff * falloff * physical + falloff * 0.2;
  }
  distanceTo(point) {
    return this.position.distanceTo(point);
  }
}
export class SpotLight {
  constructor(options = {}) {
    this.type = 'spot';
    this.position = options.position ? options.position.clone() : new Vec3(0, 5, 0);
    this.target = options.target ? options.target.clone() : new Vec3(0, 0, 0);
    this.color = options.color ?? Color.white();
    this.intensity = options.intensity ?? 1;
    this.range = options.range ?? 30;
    this.innerAngle = options.innerAngle ?? 0.4;
    this.outerAngle = options.outerAngle ?? 0.6;
    this.castShadow = options.castShadow ?? false;
    this.shadowBias = options.shadowBias ?? 0.005;
    this.shadowMapSize = options.shadowMapSize ?? 256;
  }
  direction() {
    return this.target.sub(this.position).normalize();
  }
  directionToLight(fromPoint) {
    return this.position.sub(fromPoint).normalize();
  }
  spotFactor(point) {
    const toPoint = point.sub(this.position).normalize();
    const cosAngle = toPoint.dot(this.direction());
    const cosInner = Math.cos(this.innerAngle);
    const cosOuter = Math.cos(this.outerAngle);
    if (cosAngle <= cosOuter) return 0;
    if (cosAngle >= cosInner) return 1;
    return clamp01((cosAngle - cosOuter) / (cosInner - cosOuter));
  }
  attenuationAt(point) {
    const distance = this.position.distanceTo(point);
    if (distance >= this.range) return 0;
    const distanceFalloff = Math.pow(1 - distance / this.range, 1.5);
    return distanceFalloff * this.spotFactor(point);
  }
  lightViewProjection() {
    const view = Mat4.lookAt(this.position, this.target, new Vec3(0, 1, 0));
    const proj = Mat4.perspective(this.outerAngle * 2, 1, 0.1, this.range);
    return proj.multiply(view);
  }
}
export class AmbientLight {
  constructor(options = {}) {
    this.type = 'ambient';
    this.color = options.color ?? new Color(0.3, 0.3, 0.35);
    this.intensity = options.intensity ?? 1;
  }
}
export class HemisphereLight {
  constructor(options = {}) {
    this.type = 'hemisphere';
    this.skyColor = options.skyColor ?? new Color(0.6, 0.75, 1);
    this.groundColor = options.groundColor ?? new Color(0.4, 0.3, 0.2);
    this.intensity = options.intensity ?? 0.6;
  }
  colorForNormal(normal) {
    const t = normal.y * 0.5 + 0.5;
    return this.groundColor.lerp(this.skyColor, t).scale(this.intensity);
  }
}
function lightContribution(light, point, normal, viewDir, material, albedo) {
  let toLight;
  let attenuation = 1;
  if (light.type === 'directional') {
    toLight = light.directionToLight();
  } else if (light.type === 'point') {
    toLight = light.directionToLight(point);
    attenuation = light.attenuationAt(point);
  } else if (light.type === 'spot') {
    toLight = light.directionToLight(point);
    attenuation = light.attenuationAt(point);
  } else {
    return Color.black();
  }
  if (attenuation <= 0) return Color.black();
  const diffuseFactor = Math.max(0, normal.dot(toLight));
  const diffuse = albedo.mul(light.color).scale(diffuseFactor * light.intensity * attenuation);
  const halfVector = toLight.add(viewDir).normalize();
  const specBase = Math.max(0, normal.dot(halfVector));
  const shininess = Math.max(1, material.shininess * (1 - material.roughness * 0.8));
  const specFactor = Math.pow(specBase, shininess) * (diffuseFactor > 0 ? 1 : 0);
  const specularTint = material.specular.lerp(albedo, material.metalness);
  const specular = specularTint.mul(light.color).scale(specFactor * light.intensity * attenuation);
  return diffuse.add(specular);
}
export function shadePhong(point, normal, cameraPosition, material, lights, albedo, shadowFactors = null) {
  const n = normal.normalize();
  const viewDir = cameraPosition.sub(point).normalize();
  let result = material.emissive.clone();
  let ambientTotal = Color.black();
  for (const light of lights) {
    if (light.type === 'ambient') ambientTotal = ambientTotal.add(light.color.scale(light.intensity));
    if (light.type === 'hemisphere') ambientTotal = ambientTotal.add(light.colorForNormal(n));
  }
  result = result.add(albedo.mul(material.ambient).add(albedo.mul(ambientTotal).scale(0.6)));
  lights.forEach((light, i) => {
    if (light.type === 'ambient' || light.type === 'hemisphere') return;
    const shadow = shadowFactors && shadowFactors[i] !== undefined ? shadowFactors[i] : 1;
    if (shadow <= 0) return;
    const contribution = lightContribution(light, point, n, viewDir, material, albedo);
    result = result.add(contribution.scale(shadow));
  });
  result.a = material.opacity;
  return result;
}
export function shadeFlat(faceCenter, faceNormal, cameraPosition, material, lights, albedo) {
  return shadePhong(faceCenter, faceNormal, cameraPosition, material, lights, albedo);
}
export function shadeGouraudVertex(point, normal, cameraPosition, material, lights, albedo) {
  return shadePhong(point, normal, cameraPosition, material, lights, albedo);
}
export function shadeLambert(point, normal, material, lights, albedo) {
  const n = normal.normalize();
  let result = material.emissive.clone();
  result = result.add(albedo.mul(material.ambient));
  for (const light of lights) {
    if (light.type === 'ambient') {
      result = result.add(albedo.mul(light.color).scale(light.intensity * 0.5));
    } else if (light.type === 'hemisphere') {
      result = result.add(albedo.mul(light.colorForNormal(n)).scale(0.5));
    } else {
      const toLight = light.type === 'directional' ? light.directionToLight() : light.directionToLight(point);
      const attenuation = light.type === 'directional' ? 1 : light.attenuationAt(point);
      const factor = Math.max(0, n.dot(toLight)) * light.intensity * attenuation;
      result = result.add(albedo.mul(light.color).scale(factor));
    }
  }
  result.a = material.opacity;
  return result;
}
export function fresnelSchlick(cosTheta, f0) {
  const m = clamp01(1 - cosTheta);
  return f0 + (1 - f0) * Math.pow(m, 5);
}
export function applyNormalMap(normal, tangent, uv, normalMap) {
  if (!normalMap || !tangent) return normal;
  const sample = normalMap.sample(uv.x, uv.y);
  const tangentSpace = new Vec3(sample.r * 2 - 1, sample.g * 2 - 1, sample.b * 2 - 1).normalize();
  const bitangent = normal.cross(tangent).normalize();
  const world = tangent.scale(tangentSpace.x).add(bitangent.scale(tangentSpace.y)).add(normal.scale(tangentSpace.z));
  return world.normalize();
}
export class ShadowMap {
  constructor(size = 256) {
    this.size = size;
    this.depth = new Float32Array(size * size).fill(1);
    this.lightViewProjection = Mat4.identity();
    this.bias = 0.005;
  }
  clear() {
    this.depth.fill(1);
  }
  setDepth(x, y, depth) {
    if (x < 0 || y < 0 || x >= this.size || y >= this.size) return;
    const idx = y * this.size + x;
    if (depth < this.depth[idx]) this.depth[idx] = depth;
  }
  getDepth(x, y) {
    const cx = clamp(Math.floor(x), 0, this.size - 1);
    const cy = clamp(Math.floor(y), 0, this.size - 1);
    return this.depth[cy * this.size + cx];
  }
  projectPoint(worldPoint) {
    const clip = this.lightViewProjection.transformVec4({ x: worldPoint.x, y: worldPoint.y, z: worldPoint.z, w: 1 });
    if (clip.w <= 0) return null;
    const ndcX = clip.x / clip.w;
    const ndcY = clip.y / clip.w;
    const ndcZ = clip.z / clip.w;
    if (ndcX < -1 || ndcX > 1 || ndcY < -1 || ndcY > 1 || ndcZ < -1 || ndcZ > 1) return null;
    return {
      x: (ndcX * 0.5 + 0.5) * this.size,
      y: (1 - (ndcY * 0.5 + 0.5)) * this.size,
      depth: ndcZ * 0.5 + 0.5,
    };
  }
  sampleShadow(worldPoint, biasOverride = null) {
    const projected = this.projectPoint(worldPoint);
    if (!projected) return 1;
    const bias = biasOverride ?? this.bias;
    const stored = this.getDepth(projected.x, projected.y);
    return projected.depth - bias > stored ? 0 : 1;
  }
  sampleShadowPCF(worldPoint, radius = 1, biasOverride = null) {
    const projected = this.projectPoint(worldPoint);
    if (!projected) return 1;
    const bias = biasOverride ?? this.bias;
    let lit = 0;
    let total = 0;
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const stored = this.getDepth(projected.x + dx, projected.y + dy);
        lit += projected.depth - bias > stored ? 0 : 1;
        total++;
      }
    }
    return lit / total;
  }
  renderMeshDepth(mesh, modelMatrix) {
    const mvp = this.lightViewProjection.multiply(modelMatrix);
    for (let t = 0; t < mesh.triangleCount(); t++) {
      const { pa, pb, pc } = mesh.getTriangle(t);
      const verts = [pa, pb, pc].map((p) => {
        const clip = mvp.transformVec4({ x: p.x, y: p.y, z: p.z, w: 1 });
        if (clip.w <= 0) return null;
        return {
          x: (clip.x / clip.w * 0.5 + 0.5) * this.size,
          y: (1 - (clip.y / clip.w * 0.5 + 0.5)) * this.size,
          depth: clip.z / clip.w * 0.5 + 0.5,
        };
      });
      if (verts.some((v) => v === null)) continue;
      this.rasterizeDepthTriangle(verts[0], verts[1], verts[2]);
    }
  }
  rasterizeDepthTriangle(a, b, c) {
    const minX = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x)));
    const maxX = Math.min(this.size - 1, Math.ceil(Math.max(a.x, b.x, c.x)));
    const minY = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y)));
    const maxY = Math.min(this.size - 1, Math.ceil(Math.max(a.y, b.y, c.y)));
    const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (Math.abs(area) < 1e-9) return;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        const w0 = ((b.x - px) * (c.y - py) - (b.y - py) * (c.x - px)) / area;
        const w1 = ((c.x - px) * (a.y - py) - (c.y - py) * (a.x - px)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const depth = w0 * a.depth + w1 * b.depth + w2 * c.depth;
        this.setDepth(x, y, depth);
      }
    }
  }
}
export function fogFactor(distance, fog) {
  if (!fog) return 0;
  if (fog.type === 'linear') {
    return clamp01((distance - fog.near) / Math.max(1e-6, fog.far - fog.near));
  }
  if (fog.type === 'exp') return clamp01(1 - Math.exp(-fog.density * distance));
  if (fog.type === 'exp2') {
    const d = fog.density * distance;
    return clamp01(1 - Math.exp(-d * d));
  }
  return 0;
}
export function applyFog(color, distance, fog) {
  if (!fog) return color;
  const factor = fogFactor(distance, fog);
  return color.lerp(fog.color, factor);
}
