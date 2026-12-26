import { Vec3 } from './vec.mjs';
import { Mat4 } from './mat.mjs';
import { boxMesh, cylinderMesh, sphereMesh, coneMesh, torusMesh } from './primitives.mjs';
import { Profile2D, extrudeProfile, revolveProfile } from './profile.mjs';
import { sdfBox, sdfSphere, sdfCylinder, sdfUnion, sdfSubtract, sdfIntersect, sdfSmoothUnion } from './sdf.mjs';
import { marchingCubes } from './marching.mjs';
export class Parameter {
  constructor(name, value, options = {}) {
    this.name = name;
    this.value = value;
    this.min = options.min ?? -Infinity;
    this.max = options.max ?? Infinity;
    this.unit = options.unit ?? 'mm';
    this.description = options.description ?? '';
  }
  set(value) {
    if (!Number.isFinite(value)) throw new RangeError(`parameter ${this.name} must be finite`);
    this.value = Math.max(this.min, Math.min(this.max, value));
    return this.value;
  }
}
export class Feature {
  constructor(id, kind, options = {}) {
    this.id = id;
    this.kind = kind;
    this.params = options.params ?? {};
    this.dependsOn = options.dependsOn ?? [];
    this.compute = options.compute ?? null;
    this.suppressed = options.suppressed ?? false;
    this.result = null;
    this.dirty = true;
    this.computeCount = 0;
    this.lastError = null;
  }
}
export class FeatureTree {
  constructor(name = 'part') {
    this.name = name;
    this.parameters = new Map();
    this.features = [];
    this.featureById = new Map();
    this.recomputeCount = 0;
  }
  addParameter(name, value, options = {}) {
    const param = new Parameter(name, value, options);
    this.parameters.set(name, param);
    this.markAllDirty();
    return param;
  }
  getParameter(name) {
    const param = this.parameters.get(name);
    if (!param) throw new Error(`unknown parameter ${name}`);
    return param.value;
  }
  setParameter(name, value) {
    const param = this.parameters.get(name);
    if (!param) throw new Error(`unknown parameter ${name}`);
    const old = param.value;
    param.set(value);
    if (param.value !== old) this.markAllDirty();
    return param.value;
  }
  addFeature(feature) {
    if (this.featureById.has(feature.id)) throw new Error(`duplicate feature ${feature.id}`);
    this.features.push(feature);
    this.featureById.set(feature.id, feature);
    return feature;
  }
  addBox(id, sizeParams, positionParams = null) {
    return this.addFeature(new Feature(id, 'box', {
      params: { size: sizeParams, position: positionParams },
      compute: (ctx) => {
        const sx = ctx.resolve(sizeParams[0]);
        const sy = ctx.resolve(sizeParams[1]);
        const sz = ctx.resolve(sizeParams[2]);
        let mesh = boxMesh(sx, sy, sz, id);
        if (positionParams) {
          mesh = mesh.translated(
            ctx.resolve(positionParams[0]),
            ctx.resolve(positionParams[1]),
            ctx.resolve(positionParams[2]),
          );
        }
        const center = positionParams
          ? new Vec3(ctx.resolve(positionParams[0]), ctx.resolve(positionParams[1]), ctx.resolve(positionParams[2]))
          : Vec3.zero();
        return { mesh, sdf: sdfBox(center, new Vec3(sx / 2, sy / 2, sz / 2)) };
      },
    }));
  }
  addCylinder(id, radiusParam, heightParam, positionParams = null) {
    return this.addFeature(new Feature(id, 'cylinder', {
      compute: (ctx) => {
        const radius = ctx.resolve(radiusParam);
        const height = ctx.resolve(heightParam);
        let mesh = cylinderMesh(radius, height, 64, true, id);
        const center = positionParams
          ? new Vec3(ctx.resolve(positionParams[0]), ctx.resolve(positionParams[1]), ctx.resolve(positionParams[2]))
          : Vec3.zero();
        if (positionParams) mesh = mesh.translated(center.x, center.y, center.z);
        return { mesh, sdf: sdfCylinder(center, radius, height / 2) };
      },
    }));
  }
  addSphere(id, radiusParam, positionParams = null) {
    return this.addFeature(new Feature(id, 'sphere', {
      compute: (ctx) => {
        const radius = ctx.resolve(radiusParam);
        let mesh = sphereMesh(radius, 48, 32, id);
        const center = positionParams
          ? new Vec3(ctx.resolve(positionParams[0]), ctx.resolve(positionParams[1]), ctx.resolve(positionParams[2]))
          : Vec3.zero();
        if (positionParams) mesh = mesh.translated(center.x, center.y, center.z);
        return { mesh, sdf: sdfSphere(center, radius) };
      },
    }));
  }
  addExtrude(id, widthParam, heightParam, depthParam) {
    return this.addFeature(new Feature(id, 'extrude', {
      compute: (ctx) => {
        const profile = Profile2D.rectangle(ctx.resolve(widthParam), ctx.resolve(heightParam));
        const mesh = extrudeProfile(profile, ctx.resolve(depthParam), { name: id });
        return { mesh, sdf: null };
      },
    }));
  }
  addCsg(id, op, leftId, rightId, options = {}) {
    return this.addFeature(new Feature(id, `csg-${op}`, {
      dependsOn: [leftId, rightId],
      compute: (ctx) => {
        const left = ctx.featureResult(leftId);
        const right = ctx.featureResult(rightId);
        if (!left.sdf || !right.sdf) throw new Error(`CSG ${id} needs SDF inputs`);
        let sdf;
        if (op === 'union') sdf = sdfUnion(left.sdf, right.sdf);
        else if (op === 'subtract') sdf = sdfSubtract(left.sdf, right.sdf);
        else if (op === 'intersect') sdf = sdfIntersect(left.sdf, right.sdf);
        else if (op === 'smoothUnion') sdf = sdfSmoothUnion(left.sdf, right.sdf, options.k ?? 0.3);
        else throw new Error(`unknown CSG op ${op}`);
        const bounds = options.bounds ?? { min: new Vec3(-4, -4, -4), max: new Vec3(4, 4, 4) };
        const mesh = marchingCubes(sdf, bounds.min, bounds.max, options.resolution ?? 56, id);
        return { mesh, sdf };
      },
    }));
  }
  addTransform(id, sourceId, matrixFn) {
    return this.addFeature(new Feature(id, 'transform', {
      dependsOn: [sourceId],
      compute: (ctx) => {
        const source = ctx.featureResult(sourceId);
        const matrix = matrixFn(ctx);
        return { mesh: source.mesh.transformed(matrix), sdf: null };
      },
    }));
  }
  addCustom(id, compute, dependsOn = []) {
    return this.addFeature(new Feature(id, 'custom', { compute, dependsOn }));
  }
  suppress(id, suppressed = true) {
    const feature = this.featureById.get(id);
    if (!feature) throw new Error(`unknown feature ${id}`);
    feature.suppressed = suppressed;
    this.markDownstreamDirty(id);
  }
  markAllDirty() {
    for (const f of this.features) f.dirty = true;
  }
  markDownstreamDirty(id) {
    const queue = [id];
    const seen = new Set();
    while (queue.length > 0) {
      const current = queue.shift();
      if (seen.has(current)) continue;
      seen.add(current);
      const feature = this.featureById.get(current);
      if (feature) feature.dirty = true;
      for (const f of this.features) {
        if (f.dependsOn.includes(current)) queue.push(f.id);
      }
    }
  }
  topologicalOrder() {
    const order = [];
    const state = new Map();
    const visit = (feature) => {
      const s = state.get(feature.id) ?? 0;
      if (s === 2) return;
      if (s === 1) throw new Error(`feature cycle at ${feature.id}`);
      state.set(feature.id, 1);
      for (const dep of feature.dependsOn) {
        const depFeature = this.featureById.get(dep);
        if (!depFeature) throw new Error(`feature ${feature.id} depends on missing ${dep}`);
        visit(depFeature);
      }
      state.set(feature.id, 2);
      order.push(feature);
    };
    for (const f of this.features) visit(f);
    return order;
  }
  recompute() {
    this.recomputeCount++;
    const ctx = {
      resolve: (value) => {
        if (typeof value === 'number') return value;
        if (typeof value === 'string') return this.getParameter(value);
        if (typeof value === 'function') return value((name) => this.getParameter(name));
        throw new Error(`cannot resolve parameter value ${String(value)}`);
      },
      param: (name) => this.getParameter(name),
      featureResult: (id) => {
        const f = this.featureById.get(id);
        if (!f || !f.result) throw new Error(`feature ${id} has no result`);
        return f.result;
      },
    };
    let computed = 0;
    for (const feature of this.topologicalOrder()) {
      if (feature.suppressed) {
        feature.result = null;
        feature.dirty = false;
        continue;
      }
      const depDirty = feature.dependsOn.some((d) => this.featureById.get(d)?.dirty);
      if (!feature.dirty && feature.result && !depDirty) continue;
      try {
        feature.result = feature.compute(ctx);
        feature.lastError = null;
      } catch (err) {
        feature.lastError = err;
        throw err;
      }
      feature.computeCount++;
      feature.dirty = false;
      computed++;
    }
    return { computed, total: this.features.length };
  }
  finalFeature() {
    for (let i = this.features.length - 1; i >= 0; i--) {
      if (!this.features[i].suppressed) return this.features[i];
    }
    return null;
  }
  finalMesh() {
    this.recompute();
    const feature = this.finalFeature();
    if (!feature) throw new Error('feature tree has no active feature');
    return feature.result.mesh;
  }
  volume() {
    return this.finalMesh().volume();
  }
  describe() {
    return {
      name: this.name,
      parameters: [...this.parameters.values()].map((p) => ({ name: p.name, value: p.value, unit: p.unit })),
      features: this.features.map((f) => ({
        id: f.id,
        kind: f.kind,
        suppressed: f.suppressed,
        computeCount: f.computeCount,
      })),
      recomputeCount: this.recomputeCount,
    };
  }
}
export function bracketPart() {
  const tree = new FeatureTree('bracket');
  tree.addParameter('width', 4, { min: 0.5 });
  tree.addParameter('depth', 3, { min: 0.5 });
  tree.addParameter('thickness', 0.6, { min: 0.1 });
  tree.addParameter('holeRadius', 0.45, { min: 0.05 });
  tree.addBox('plate', ['width', 'depth', 'thickness']);
  tree.addCylinder('hole', 'holeRadius', 2);
  tree.addCsg('plateWithHole', 'subtract', 'plate', 'hole', {
    bounds: { min: new Vec3(-2.4, -2, -1), max: new Vec3(2.4, 2, 1) },
    resolution: 64,
  });
  return tree;
}
export function revolvedVase() {
  const tree = new FeatureTree('vase');
  tree.addParameter('height', 4);
  tree.addParameter('radius', 1.2);
  tree.addCustom('body', (ctx) => {
    const h = ctx.param('height');
    const r = ctx.param('radius');
    const profile = [
      [0.01, 0], [r * 0.7, 0], [r, h * 0.35], [r * 0.55, h * 0.75], [r * 0.7, h], [0.01, h],
    ];
    const mesh = revolveProfile(profile, 64, Math.PI * 2, { name: 'vase', closedProfile: true });
    return { mesh, sdf: null };
  });
  return tree;
}
export { Mat4, coneMesh, torusMesh };
