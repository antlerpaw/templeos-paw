import { Vec3, clamp } from './vec.mjs';
export function sdfSphere(center, radius) {
  return (p) => p.distanceTo(center) - radius;
}
export function sdfBox(center, halfExtents) {
  return (p) => {
    const d = new Vec3(
      Math.abs(p.x - center.x) - halfExtents.x,
      Math.abs(p.y - center.y) - halfExtents.y,
      Math.abs(p.z - center.z) - halfExtents.z,
    );
    const outside = new Vec3(Math.max(d.x, 0), Math.max(d.y, 0), Math.max(d.z, 0)).length();
    const inside = Math.min(Math.max(d.x, Math.max(d.y, d.z)), 0);
    return outside + inside;
  };
}
export function sdfRoundedBox(center, halfExtents, radius) {
  const inner = new Vec3(
    Math.max(halfExtents.x - radius, 0),
    Math.max(halfExtents.y - radius, 0),
    Math.max(halfExtents.z - radius, 0),
  );
  const base = sdfBox(center, inner);
  return (p) => base(p) - radius;
}
export function sdfCylinder(center, radius, halfHeight) {
  return (p) => {
    const dx = Math.hypot(p.x - center.x, p.y - center.y) - radius;
    const dz = Math.abs(p.z - center.z) - halfHeight;
    const outside = Math.hypot(Math.max(dx, 0), Math.max(dz, 0));
    const inside = Math.min(Math.max(dx, dz), 0);
    return outside + inside;
  };
}
export function sdfCone(center, radius, height) {
  return (p) => {
    const qx = Math.hypot(p.x - center.x, p.y - center.y);
    const qz = p.z - (center.z - height / 2);
    const slope = radius / height;
    const dSide = (qx + slope * (qz - height)) / Math.sqrt(1 + slope * slope);
    const dBase = -qz;
    const dTop = qz - height;
    if (qz >= 0 && qz <= height && qx <= radius * (1 - qz / height)) {
      return -Math.min(-dSide, qz, height - qz + qx);
    }
    const rAt = qz < 0 ? radius : qz > height ? 0 : radius * (1 - qz / height);
    const dr = Math.max(qx - rAt, 0);
    const dz = qz < 0 ? -qz : qz > height ? qz - height : 0;
    if (dr === 0 && dz === 0) return Math.max(dSide, dBase);
    return Math.hypot(dr, dz) + Math.max(0, dSide) * 0;
  };
}
export function sdfTorus(center, majorRadius, minorRadius) {
  return (p) => {
    const qx = Math.hypot(p.x - center.x, p.y - center.y) - majorRadius;
    const qz = p.z - center.z;
    return Math.hypot(qx, qz) - minorRadius;
  };
}
export function sdfPlane(point, normal) {
  const n = normal.normalize();
  return (p) => p.sub(point).dot(n);
}
export function sdfCapsule(a, b, radius) {
  return (p) => {
    const pa = p.sub(a);
    const ba = b.sub(a);
    const h = clamp(pa.dot(ba) / Math.max(ba.lengthSq(), 1e-12), 0, 1);
    return pa.sub(ba.scale(h)).length() - radius;
  };
}
export function sdfPrism(center, sides, radius, halfHeight) {
  return (p) => {
    let d2 = -Infinity;
    for (let i = 0; i < sides; i++) {
      const a = ((i + 0.5) / sides) * Math.PI * 2;
      const nx = Math.cos(a);
      const ny = Math.sin(a);
      const apothem = radius * Math.cos(Math.PI / sides);
      const dist = (p.x - center.x) * nx + (p.y - center.y) * ny - apothem;
      d2 = Math.max(d2, dist);
    }
    const dz = Math.abs(p.z - center.z) - halfHeight;
    const outside = Math.hypot(Math.max(d2, 0), Math.max(dz, 0));
    const inside = Math.min(Math.max(d2, dz), 0);
    return outside + inside;
  };
}
export function sdfUnion(a, b) {
  return (p) => Math.min(a(p), b(p));
}
export function sdfIntersect(a, b) {
  return (p) => Math.max(a(p), b(p));
}
export function sdfSubtract(a, b) {
  return (p) => Math.max(a(p), -b(p));
}
export function sdfUnionAll(list) {
  if (list.length === 0) return () => Infinity;
  return (p) => Math.min(...list.map((f) => f(p)));
}
export function sdfIntersectAll(list) {
  if (list.length === 0) return () => -Infinity;
  return (p) => Math.max(...list.map((f) => f(p)));
}
export function sdfSmoothUnion(a, b, k) {
  return (p) => {
    const da = a(p);
    const db = b(p);
    const h = clamp(0.5 + (0.5 * (db - da)) / k, 0, 1);
    return db * (1 - h) + da * h - k * h * (1 - h);
  };
}
export function sdfSmoothSubtract(a, b, k) {
  return (p) => {
    const da = a(p);
    const db = -b(p);
    const h = clamp(0.5 - (0.5 * (da - db)) / k, 0, 1);
    return da * (1 - h) + db * h + k * h * (1 - h);
  };
}
export function sdfSmoothIntersect(a, b, k) {
  return (p) => {
    const da = a(p);
    const db = b(p);
    const h = clamp(0.5 - (0.5 * (db - da)) / k, 0, 1);
    return db * (1 - h) + da * h + k * h * (1 - h);
  };
}
export function sdfFillet(a, b, radius) {
  return sdfSmoothUnion(a, b, Math.max(radius, 1e-6));
}
export function sdfChamferUnion(a, b, size) {
  return (p) => {
    const da = a(p);
    const db = b(p);
    const chamfer = (da + db - size) / Math.SQRT2;
    return Math.min(Math.min(da, db), chamfer);
  };
}
export function sdfChamferSubtract(a, b, size) {
  return (p) => {
    const da = a(p);
    const db = -b(p);
    const chamfer = (da + db + size) / Math.SQRT2;
    return Math.max(Math.max(da, db), chamfer);
  };
}
export function sdfOffset(sdf, amount) {
  return (p) => sdf(p) - amount;
}
export function sdfShell(sdf, thickness) {
  return (p) => Math.abs(sdf(p)) - thickness / 2;
}
export function sdfTransform(sdf, matrix) {
  const inv = matrix.inverse();
  return (p) => sdf(inv.transformPoint(p));
}
export function sdfTranslate(sdf, offset) {
  return (p) => sdf(p.sub(offset));
}
export function sdfScale(sdf, factor) {
  return (p) => sdf(p.scale(1 / factor)) * factor;
}
export function sdfRepeat(sdf, spacing) {
  return (p) => {
    const q = new Vec3(
      ((p.x % spacing.x) + spacing.x * 1.5) % spacing.x - spacing.x / 2,
      ((p.y % spacing.y) + spacing.y * 1.5) % spacing.y - spacing.y / 2,
      ((p.z % spacing.z) + spacing.z * 1.5) % spacing.z - spacing.z / 2,
    );
    return sdf(q);
  };
}
export function sdfGradient(sdf, p, eps = 1e-4) {
  const dx = sdf(new Vec3(p.x + eps, p.y, p.z)) - sdf(new Vec3(p.x - eps, p.y, p.z));
  const dy = sdf(new Vec3(p.x, p.y + eps, p.z)) - sdf(new Vec3(p.x, p.y - eps, p.z));
  const dz = sdf(new Vec3(p.x, p.y, p.z + eps)) - sdf(new Vec3(p.x, p.y, p.z - eps));
  return new Vec3(dx, dy, dz).scale(1 / (2 * eps)).normalize();
}
export function sdfRaymarch(sdf, origin, dir, maxDist = 100, maxSteps = 256) {
  let t = 0;
  for (let i = 0; i < maxSteps; i++) {
    const p = origin.add(dir.scale(t));
    const d = sdf(p);
    if (d < 1e-5) return { t, point: p, normal: sdfGradient(sdf, p), steps: i };
    t += Math.max(d, 1e-4);
    if (t > maxDist) return null;
  }
  return null;
}
export class VoxelGrid {
  constructor(origin, voxelSize, dims) {
    this.origin = origin;
    this.voxelSize = voxelSize;
    this.dims = dims;
    this.data = new Float32Array(dims[0] * dims[1] * dims[2]);
  }
  index(i, j, k) {
    return (k * this.dims[1] + j) * this.dims[0] + i;
  }
  inBounds(i, j, k) {
    return i >= 0 && j >= 0 && k >= 0 && i < this.dims[0] && j < this.dims[1] && k < this.dims[2];
  }
  get(i, j, k) {
    if (!this.inBounds(i, j, k)) return Infinity;
    return this.data[this.index(i, j, k)];
  }
  set(i, j, k, value) {
    if (this.inBounds(i, j, k)) this.data[this.index(i, j, k)] = value;
  }
  pointAt(i, j, k) {
    return new Vec3(
      this.origin.x + i * this.voxelSize,
      this.origin.y + j * this.voxelSize,
      this.origin.z + k * this.voxelSize,
    );
  }
  sampleTrilinear(p) {
    const fx = (p.x - this.origin.x) / this.voxelSize;
    const fy = (p.y - this.origin.y) / this.voxelSize;
    const fz = (p.z - this.origin.z) / this.voxelSize;
    const i0 = Math.floor(fx);
    const j0 = Math.floor(fy);
    const k0 = Math.floor(fz);
    const tx = fx - i0;
    const ty = fy - j0;
    const tz = fz - k0;
    let result = 0;
    for (let dk = 0; dk <= 1; dk++) {
      for (let dj = 0; dj <= 1; dj++) {
        for (let di = 0; di <= 1; di++) {
          const w = (di ? tx : 1 - tx) * (dj ? ty : 1 - ty) * (dk ? tz : 1 - tz);
          result += w * this.get(i0 + di, j0 + dj, k0 + dk);
        }
      }
    }
    return result;
  }
  occupiedCount(iso = 0) {
    let count = 0;
    for (const v of this.data) if (v < iso) count++;
    return count;
  }
  volumeEstimate(iso = 0) {
    return this.occupiedCount(iso) * this.voxelSize ** 3;
  }
  surfaceVoxelCount(iso = 0) {
    let count = 0;
    const [nx, ny, nz] = this.dims;
    for (let k = 0; k < nz; k++) {
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          if (this.get(i, j, k) >= iso) continue;
          const exposed =
            this.get(i + 1, j, k) >= iso || this.get(i - 1, j, k) >= iso ||
            this.get(i, j + 1, k) >= iso || this.get(i, j - 1, k) >= iso ||
            this.get(i, j, k + 1) >= iso || this.get(i, j, k - 1) >= iso;
          if (exposed) count++;
        }
      }
    }
    return count;
  }
  centroidEstimate(iso = 0) {
    let count = 0;
    let sum = Vec3.zero();
    const [nx, ny, nz] = this.dims;
    for (let k = 0; k < nz; k++) {
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          if (this.get(i, j, k) < iso) {
            sum = sum.add(this.pointAt(i, j, k));
            count++;
          }
        }
      }
    }
    if (count === 0) return Vec3.zero();
    return sum.scale(1 / count);
  }
}
export function voxelizeSdf(sdf, min, max, resolution) {
  const size = max.sub(min);
  const longest = Math.max(size.x, size.y, size.z);
  const voxelSize = longest / resolution;
  const dims = [
    Math.max(2, Math.ceil(size.x / voxelSize) + 1),
    Math.max(2, Math.ceil(size.y / voxelSize) + 1),
    Math.max(2, Math.ceil(size.z / voxelSize) + 1),
  ];
  const grid = new VoxelGrid(min.clone(), voxelSize, dims);
  for (let k = 0; k < dims[2]; k++) {
    for (let j = 0; j < dims[1]; j++) {
      for (let i = 0; i < dims[0]; i++) {
        grid.set(i, j, k, sdf(grid.pointAt(i, j, k)));
      }
    }
  }
  return grid;
}
export function sdfVolumeEstimate(sdf, min, max, resolution = 64) {
  return voxelizeSdf(sdf, min, max, resolution).volumeEstimate(0);
}
export class CsgNode {
  constructor(op, children = [], sdf = null, name = '') {
    this.op = op;
    this.children = children;
    this.sdf = sdf;
    this.name = name;
  }
  static leaf(sdf, name = '') {
    return new CsgNode('leaf', [], sdf, name);
  }
  static union(a, b) {
    return new CsgNode('union', [a, b]);
  }
  static subtract(a, b) {
    return new CsgNode('subtract', [a, b]);
  }
  static intersect(a, b) {
    return new CsgNode('intersect', [a, b]);
  }
  evaluate(p) {
    switch (this.op) {
      case 'leaf':
        return this.sdf(p);
      case 'union':
        return Math.min(this.children[0].evaluate(p), this.children[1].evaluate(p));
      case 'subtract':
        return Math.max(this.children[0].evaluate(p), -this.children[1].evaluate(p));
      case 'intersect':
        return Math.max(this.children[0].evaluate(p), this.children[1].evaluate(p));
      case 'smoothUnion': {
        const k = this.params?.k ?? 0.2;
        const da = this.children[0].evaluate(p);
        const db = this.children[1].evaluate(p);
        const h = clamp(0.5 + (0.5 * (db - da)) / k, 0, 1);
        return db * (1 - h) + da * h - k * h * (1 - h);
      }
      default:
        throw new Error(`unknown CSG op ${this.op}`);
    }
  }
  toSdf() {
    return (p) => this.evaluate(p);
  }
  nodeCount() {
    return 1 + this.children.reduce((s, c) => s + c.nodeCount(), 0);
  }
}
