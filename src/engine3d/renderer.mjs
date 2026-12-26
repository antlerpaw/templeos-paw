import { Vec2, Vec3, Vec4, Mat4, clamp01 } from './math3d.mjs';
import { Color } from './texture.mjs';
import { Framebuffer, rasterizeTriangle, projectVertex, clipTriangleNearPlane, drawWireframeTriangle, drawPoint } from './rasterizer.mjs';
import { shadePhong, shadeFlat, shadeLambert, applyFog, ShadowMap, applyNormalMap } from './lighting.mjs';
export class Renderer {
  constructor(width = 640, height = 480) {
    this.width = width;
    this.height = height;
    this.framebuffer = new Framebuffer(width, height);
    this.stats = { trianglesSubmitted: 0, trianglesDrawn: 0, trianglesCulled: 0, pixelsDrawn: 0, drawCalls: 0 };
    this.shadowMaps = new Map();
    this.enableShadows = true;
    this.enableFog = true;
    this.paletteMode = false;
    this.paletteDither = false;
  }
  resize(width, height) {
    this.width = width;
    this.height = height;
    this.framebuffer = new Framebuffer(width, height);
    return this;
  }
  resetStats() {
    this.stats = { trianglesSubmitted: 0, trianglesDrawn: 0, trianglesCulled: 0, pixelsDrawn: 0, drawCalls: 0 };
  }
  prepareShadowMaps(scene, camera) {
    this.shadowMaps.clear();
    if (!this.enableShadows) return;
    const center = camera ? camera.target : Vec3.zero();
    for (const light of scene.lights) {
      if (!light.castShadow) continue;
      if (light.type !== 'directional' && light.type !== 'spot') continue;
      const size = light.shadowMapSize ?? 256;
      const shadowMap = new ShadowMap(size);
      shadowMap.bias = light.shadowBias ?? 0.005;
      shadowMap.lightViewProjection = light.type === 'directional'
        ? light.lightViewProjection(center)
        : light.lightViewProjection();
      for (const node of scene.renderables()) {
        if (!node.castShadow) continue;
        shadowMap.renderMeshDepth(node.mesh, node.worldMatrix());
      }
      this.shadowMaps.set(light, shadowMap);
    }
  }
  shadowFactorFor(light, worldPos, normal) {
    const shadowMap = this.shadowMaps.get(light);
    if (!shadowMap) return 1;
    const offsetPos = worldPos.add(normal.scale(0.02));
    return shadowMap.sampleShadowPCF(offsetPos, 1);
  }
  render(scene, camera) {
    this.resetStats();
    camera.aspect = this.width / this.height;
    this.framebuffer.clear(scene.background);
    this.prepareShadowMaps(scene, camera);
    const frustum = camera.frustum();
    const { opaque, transparent } = scene.partitionOpaqueTransparent();
    const sortedOpaque = [...opaque].sort((a, b) => {
      return a.worldPosition().distanceSqTo(camera.position) - b.worldPosition().distanceSqTo(camera.position);
    });
    const sortedTransparent = [...transparent].sort((a, b) => {
      return b.worldPosition().distanceSqTo(camera.position) - a.worldPosition().distanceSqTo(camera.position);
    });
    for (const node of sortedOpaque) this.renderNode(node, scene, camera, frustum, false);
    for (const node of sortedTransparent) this.renderNode(node, scene, camera, frustum, true);
    if (this.paletteMode) this.framebuffer.quantizeToPalette16(this.paletteDither);
    return this.framebuffer;
  }
  renderNode(node, scene, camera, frustum, transparent) {
    const sphere = node.worldBoundingSphere();
    if (sphere && !frustum.intersectsSphere(sphere.center, sphere.radius)) {
      this.stats.trianglesCulled += node.mesh.triangleCount();
      return;
    }
    this.stats.drawCalls++;
    const model = node.worldMatrix();
    const view = camera.viewMatrix();
    const projection = camera.projectionMatrix();
    const mvp = projection.multiply(view).multiply(model);
    const material = node.material;
    const mesh = node.mesh;
    const worldPositions = mesh.positions.map((p) => model.transformPoint(p));
    const worldNormals = mesh.normals.map((n) => model.transformNormal(n));
    const worldTangents = mesh.tangents && mesh.tangents.length === mesh.vertexCount()
      ? mesh.tangents.map((t) => model.transformDirection(t).normalize())
      : null;
    let vertexColors = null;
    if (material.shading === 'gouraud') {
      vertexColors = mesh.positions.map((_, i) => {
        const albedo = material.sampleAlbedo(mesh.uvs[i]);
        const shadowFactors = scene.lights.map((light) => this.shadowFactorFor(light, worldPositions[i], worldNormals[i]));
        return shadePhong(worldPositions[i], worldNormals[i], camera.position, material, scene.lights, albedo, shadowFactors);
      });
    }
    for (let t = 0; t < mesh.triangleCount(); t++) {
      this.stats.trianglesSubmitted++;
      const { a, b, c } = mesh.getTriangle(t);
      const indices = [a, b, c];
      const clipVerts = indices.map((idx) => ({
        clipPos: mvp.transformVec4(new Vec4(mesh.positions[idx].x, mesh.positions[idx].y, mesh.positions[idx].z, 1)),
        worldPos: worldPositions[idx],
        normal: worldNormals[idx],
        uv: mesh.uvs[idx] ?? new Vec2(0, 0),
        color: vertexColors ? vertexColors[idx] : mesh.colors[idx],
        tangent: worldTangents ? worldTangents[idx] : null,
      }));
      if (!material.doubleSided) {
        const faceNormal = worldPositions[b].sub(worldPositions[a]).cross(worldPositions[c].sub(worldPositions[a]));
        const toCamera = camera.position.sub(worldPositions[a]);
        if (faceNormal.dot(toCamera) <= 0) {
          this.stats.trianglesCulled++;
          continue;
        }
      }
      const clipped = clipTriangleNearPlane(clipVerts);
      if (clipped.length < 3) {
        this.stats.trianglesCulled++;
        continue;
      }
      for (let i = 1; i + 1 < clipped.length; i++) {
        const triVerts = [clipped[0], clipped[i], clipped[i + 1]];
        const screenVerts = triVerts.map((v) => projectVertex(
          v.clipPos, v.worldPos, v.normal, v.uv, v.color, this.width, this.height, v.tangent,
        ));
        if (material.wireframe) {
          const drawn = drawWireframeTriangle(this.framebuffer, screenVerts, material.color);
          this.stats.pixelsDrawn += drawn;
          this.stats.trianglesDrawn++;
          continue;
        }
        const faceCenter = worldPositions[a].add(worldPositions[b]).add(worldPositions[c]).scale(1 / 3);
        const faceNormal = worldPositions[b].sub(worldPositions[a]).cross(worldPositions[c].sub(worldPositions[a])).normalize();
        const shader = (fragment) => this.shadeFragment(fragment, scene, camera, material, faceCenter, faceNormal, node);
        const drawn = rasterizeTriangle(this.framebuffer, screenVerts, shader, {
          depthWrite: !transparent,
          blend: transparent,
        });
        this.stats.pixelsDrawn += drawn;
        if (drawn > 0) this.stats.trianglesDrawn++;
      }
    }
  }
  shadeFragment(fragment, scene, camera, material, faceCenter, faceNormal, node) {
    const distance = fragment.worldPos.distanceTo(camera.position);
    const lod = material.texture ? clamp01(distance / 50) * material.texture.maxMipLevel() : 0;
    let albedo = material.sampleAlbedo(fragment.uv, lod);
    if (fragment.vertexColor && material.shading !== 'gouraud') {
      albedo = albedo.mul(fragment.vertexColor);
    }
    let color;
    if (material.shading === 'flat' || material.flatShading) {
      color = shadeFlat(faceCenter, faceNormal, camera.position, material, scene.lights, albedo);
    } else if (material.shading === 'lambert') {
      color = shadeLambert(fragment.worldPos, fragment.normal, material, scene.lights, albedo);
    } else if (material.shading === 'gouraud' && fragment.vertexColor) {
      color = fragment.vertexColor.clone();
      if (material.texture) color = color.mul(material.texture.sample(fragment.uv.x, fragment.uv.y, lod));
    } else if (material.shading === 'unlit') {
      color = albedo.clone();
      color.a = material.opacity;
    } else {
      let normal = fragment.normal;
      if (material.normalMap) {
        normal = applyNormalMap(normal, fragment.tangent ?? null, fragment.uv, material.normalMap);
      }
      const shadowFactors = scene.lights.map((light) => {
        if (!node.receiveShadow) return 1;
        return this.shadowFactorFor(light, fragment.worldPos, normal);
      });
      color = shadePhong(fragment.worldPos, normal, camera.position, material, scene.lights, albedo, shadowFactors);
    }
    if (this.enableFog && scene.fog) color = applyFog(color, distance, scene.fog);
    color.a = material.opacity * (albedo.a ?? 1);
    return color;
  }
  renderParticles(particleSystem, camera) {
    const viewProjection = camera.viewProjectionMatrix();
    let drawn = 0;
    const particles = particleSystem.aliveParticles()
      .sort((a, b) => b.position.distanceSqTo(camera.position) - a.position.distanceSqTo(camera.position));
    for (const particle of particles) {
      const clip = viewProjection.transformVec4(new Vec4(particle.position.x, particle.position.y, particle.position.z, 1));
      if (clip.w <= 0) continue;
      const ndcX = clip.x / clip.w;
      const ndcY = clip.y / clip.w;
      const ndcZ = clip.z / clip.w;
      if (ndcX < -1 || ndcX > 1 || ndcY < -1 || ndcY > 1 || ndcZ < -1 || ndcZ > 1) continue;
      const screenX = (ndcX * 0.5 + 0.5) * this.width;
      const screenY = (1 - (ndcY * 0.5 + 0.5)) * this.height;
      const depth = ndcZ * 0.5 + 0.5;
      const projectedSize = Math.max(1, Math.round((particle.size / clip.w) * this.height));
      drawn += drawPoint(this.framebuffer, screenX, screenY, projectedSize, particle.color, depth);
    }
    return drawn;
  }
  renderSkybox(cubeTexture, camera) {
    const invViewProjection = camera.viewProjectionMatrix().inverse();
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (this.framebuffer.getDepth(x, y) < 1) continue;
        const ndcX = (x / this.width) * 2 - 1;
        const ndcY = 1 - (y / this.height) * 2;
        const farPoint = invViewProjection.transformPoint(new Vec3(ndcX, ndcY, 1));
        const dir = farPoint.sub(camera.position).normalize();
        this.framebuffer.setPixel(x, y, cubeTexture.sampleDirection(dir));
      }
    }
    return this.framebuffer;
  }
  renderGradientSky(topColor, bottomColor) {
    for (let y = 0; y < this.height; y++) {
      const t = y / Math.max(1, this.height - 1);
      const color = topColor.lerp(bottomColor, t);
      for (let x = 0; x < this.width; x++) {
        if (this.framebuffer.getDepth(x, y) >= 1) this.framebuffer.setPixel(x, y, color);
      }
    }
    return this.framebuffer;
  }
  renderGrid(camera, size = 10, divisions = 10, color = new Color(0.3, 0.3, 0.3)) {
    const viewProjection = camera.viewProjectionMatrix();
    const project = (p) => {
      const clip = viewProjection.transformVec4(new Vec4(p.x, p.y, p.z, 1));
      if (clip.w <= 0) return null;
      return {
        x: (clip.x / clip.w * 0.5 + 0.5) * this.width,
        y: (1 - (clip.y / clip.w * 0.5 + 0.5)) * this.height,
        depth: clip.z / clip.w * 0.5 + 0.5,
      };
    };
    let drawn = 0;
    const half = size / 2;
    const step = size / divisions;
    for (let i = 0; i <= divisions; i++) {
      const offset = -half + i * step;
      const lines = [
        [new Vec3(offset, 0, -half), new Vec3(offset, 0, half)],
        [new Vec3(-half, 0, offset), new Vec3(half, 0, offset)],
      ];
      for (const [a, b] of lines) {
        const pa = project(a);
        const pb = project(b);
        if (!pa || !pb) continue;
        const steps = Math.ceil(Math.max(Math.abs(pb.x - pa.x), Math.abs(pb.y - pa.y)));
        for (let s = 0; s <= steps; s++) {
          const t = steps === 0 ? 0 : s / steps;
          const x = pa.x + (pb.x - pa.x) * t;
          const y = pa.y + (pb.y - pa.y) * t;
          const depth = pa.depth + (pb.depth - pa.depth) * t;
          if (this.framebuffer.testAndSetDepth(x, y, depth, 'lessEqual')) {
            this.framebuffer.setPixel(x, y, color);
            drawn++;
          }
        }
      }
    }
    return drawn;
  }
  renderAxes(camera, origin = Vec3.zero(), length = 2) {
    const axes = [
      { dir: new Vec3(length, 0, 0), color: new Color(1, 0, 0) },
      { dir: new Vec3(0, length, 0), color: new Color(0, 1, 0) },
      { dir: new Vec3(0, 0, length), color: new Color(0, 0, 1) },
    ];
    let drawn = 0;
    for (const axis of axes) {
      const start = camera.projectPoint(origin, this.width, this.height);
      const end = camera.projectPoint(origin.add(axis.dir), this.width, this.height);
      if (!start || !end) continue;
      const steps = Math.ceil(Math.max(Math.abs(end.x - start.x), Math.abs(end.y - start.y)));
      for (let i = 0; i <= steps; i++) {
        const t = steps === 0 ? 0 : i / steps;
        const x = start.x + (end.x - start.x) * t;
        const y = start.y + (end.y - start.y) * t;
        if (this.framebuffer.setPixel(x, y, axis.color)) drawn++;
      }
    }
    return drawn;
  }
}
export function renderSceneToFramebuffer(scene, camera, width = 640, height = 480, options = {}) {
  const renderer = new Renderer(width, height);
  renderer.enableShadows = options.shadows ?? true;
  renderer.paletteMode = options.palette16 ?? false;
  renderer.paletteDither = options.dither ?? false;
  renderer.render(scene, camera);
  return { framebuffer: renderer.framebuffer, stats: renderer.stats, renderer };
}
