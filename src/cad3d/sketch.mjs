import { Vec2 } from './vec.mjs';
export class Sketch {
  constructor(name = 'sketch') {
    this.name = name;
    this.points = [];
    this.pointNames = [];
    this.constraints = [];
    this.fixed = new Set();
  }
  addPoint(x, y, name = '') {
    this.points.push(new Vec2(x, y));
    this.pointNames.push(name || `p${this.points.length - 1}`);
    return this.points.length - 1;
  }
  fixPoint(index) {
    this.fixed.add(index);
    return this;
  }
  addConstraint(constraint) {
    this.constraints.push(constraint);
    return this.constraints.length - 1;
  }
  coincident(a, b) {
    return this.addConstraint({ type: 'coincident', a, b });
  }
  distance(a, b, value) {
    return this.addConstraint({ type: 'distance', a, b, value });
  }
  horizontal(a, b) {
    return this.addConstraint({ type: 'horizontal', a, b });
  }
  vertical(a, b) {
    return this.addConstraint({ type: 'vertical', a, b });
  }
  angle(a, b, c, valueRad) {
    return this.addConstraint({ type: 'angle', a, b, c, value: valueRad });
  }
  angleBetween(a, b, c, d, valueRad) {
    return this.addConstraint({ type: 'angleBetween', a, b, c, d, value: valueRad });
  }
  pointOnLine(p, a, b) {
    return this.addConstraint({ type: 'pointOnLine', p, a, b });
  }
  equalLength(a, b, c, d) {
    return this.addConstraint({ type: 'equalLength', a, b, c, d });
  }
  parallel(a, b, c, d) {
    return this.addConstraint({ type: 'parallel', a, b, c, d });
  }
  perpendicular(a, b, c, d) {
    return this.addConstraint({ type: 'perpendicular', a, b, c, d });
  }
  midpoint(m, a, b) {
    return this.addConstraint({ type: 'midpoint', m, a, b });
  }
  distanceX(a, b, value) {
    return this.addConstraint({ type: 'distanceX', a, b, value });
  }
  distanceY(a, b, value) {
    return this.addConstraint({ type: 'distanceY', a, b, value });
  }
  radiusFromCenter(center, p, value) {
    return this.distance(center, p, value);
  }
  residualsFor(points) {
    const residuals = [];
    const P = (i) => points[i];
    for (const c of this.constraints) {
      switch (c.type) {
        case 'coincident':
          residuals.push(P(c.a).x - P(c.b).x, P(c.a).y - P(c.b).y);
          break;
        case 'distance':
          residuals.push(P(c.a).distanceTo(P(c.b)) - c.value);
          break;
        case 'horizontal':
          residuals.push(P(c.a).y - P(c.b).y);
          break;
        case 'vertical':
          residuals.push(P(c.a).x - P(c.b).x);
          break;
        case 'angle': {
          const v1 = P(c.a).sub(P(c.b));
          const v2 = P(c.c).sub(P(c.b));
          residuals.push(v1.angleTo(v2) - c.value);
          break;
        }
        case 'angleBetween': {
          const v1 = P(c.b).sub(P(c.a));
          const v2 = P(c.d).sub(P(c.c));
          residuals.push(v1.angleTo(v2) - c.value);
          break;
        }
        case 'pointOnLine': {
          const ab = P(c.b).sub(P(c.a));
          const len = Math.max(ab.length(), 1e-12);
          residuals.push(ab.cross(P(c.p).sub(P(c.a))) / len);
          break;
        }
        case 'equalLength':
          residuals.push(P(c.a).distanceTo(P(c.b)) - P(c.c).distanceTo(P(c.d)));
          break;
        case 'parallel': {
          const v1 = P(c.b).sub(P(c.a)).normalize();
          const v2 = P(c.d).sub(P(c.c)).normalize();
          residuals.push(v1.cross(v2));
          break;
        }
        case 'perpendicular': {
          const v1 = P(c.b).sub(P(c.a)).normalize();
          const v2 = P(c.d).sub(P(c.c)).normalize();
          residuals.push(v1.dot(v2));
          break;
        }
        case 'midpoint':
          residuals.push(
            P(c.m).x - (P(c.a).x + P(c.b).x) / 2,
            P(c.m).y - (P(c.a).y + P(c.b).y) / 2,
          );
          break;
        case 'distanceX':
          residuals.push(P(c.b).x - P(c.a).x - c.value);
          break;
        case 'distanceY':
          residuals.push(P(c.b).y - P(c.a).y - c.value);
          break;
        default:
          throw new Error(`unknown constraint ${c.type}`);
      }
    }
    return residuals;
  }
  residualNorm(points = this.points) {
    const r = this.residualsFor(points);
    return Math.sqrt(r.reduce((s, v) => s + v * v, 0));
  }
  degreesOfFreedom() {
    const vars = (this.points.length - this.fixed.size) * 2;
    const equations = this.residualsFor(this.points).length;
    return vars - equations;
  }
  solve(options = {}) {
    const maxIterations = options.maxIterations ?? 200;
    const tolerance = options.tolerance ?? 1e-10;
    const freeIndices = [];
    for (let i = 0; i < this.points.length; i++) {
      if (!this.fixed.has(i)) freeIndices.push(i);
    }
    const unpack = (vec) => {
      const pts = this.points.map((p) => p.clone());
      freeIndices.forEach((pointIdx, k) => {
        pts[pointIdx] = new Vec2(vec[k * 2], vec[k * 2 + 1]);
      });
      return pts;
    };
    let x = [];
    for (const i of freeIndices) x.push(this.points[i].x, this.points[i].y);
    let lambda = 1e-3;
    let residuals = this.residualsFor(unpack(x));
    let cost = residuals.reduce((s, v) => s + v * v, 0);
    let iterations = 0;
    for (; iterations < maxIterations; iterations++) {
      if (Math.sqrt(cost) < tolerance) break;
      const m = residuals.length;
      const n = x.length;
      if (n === 0 || m === 0) break;
      const jac = [];
      const eps = 1e-6;
      for (let row = 0; row < m; row++) jac.push(new Array(n).fill(0));
      for (let col = 0; col < n; col++) {
        const xp = [...x];
        xp[col] += eps;
        const rp = this.residualsFor(unpack(xp));
        for (let row = 0; row < m; row++) jac[row][col] = (rp[row] - residuals[row]) / eps;
      }
      const jtj = Array.from({ length: n }, () => new Array(n).fill(0));
      const jtr = new Array(n).fill(0);
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          let sum = 0;
          for (let row = 0; row < m; row++) sum += jac[row][i] * jac[row][j];
          jtj[i][j] = sum;
        }
        let sum = 0;
        for (let row = 0; row < m; row++) sum += jac[row][i] * residuals[row];
        jtr[i] = sum;
      }
      let accepted = false;
      for (let attempt = 0; attempt < 30; attempt++) {
        const damped = jtj.map((row, i) => row.map((v, j) => v + (i === j ? lambda * (jtj[i][i] + 1e-9) : 0)));
        const delta = solveLinearSystem(damped, jtr.map((v) => -v));
        if (!delta) {
          lambda *= 10;
          continue;
        }
        const candidate = x.map((v, i) => v + delta[i]);
        const candResiduals = this.residualsFor(unpack(candidate));
        const candCost = candResiduals.reduce((s, v) => s + v * v, 0);
        if (candCost < cost) {
          x = candidate;
          residuals = candResiduals;
          cost = candCost;
          lambda = Math.max(lambda / 3, 1e-12);
          accepted = true;
          break;
        }
        lambda *= 10;
        if (lambda > 1e12) break;
      }
      if (!accepted) break;
    }
    this.points = unpack(x);
    const finalNorm = Math.sqrt(cost);
    return {
      converged: finalNorm < Math.max(tolerance * 100, 1e-8),
      residual: finalNorm,
      iterations,
      points: this.points.map((p) => p.clone()),
    };
  }
  profileFrom(indices) {
    return indices.map((i) => this.points[i].clone());
  }
}
export function solveLinearSystem(matrix, rhs) {
  const n = rhs.length;
  const aug = matrix.map((row, i) => [...row, rhs[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(aug[r][col]) > Math.abs(aug[pivot][col])) pivot = r;
    }
    if (Math.abs(aug[pivot][col]) < 1e-14) return null;
    if (pivot !== col) [aug[col], aug[pivot]] = [aug[pivot], aug[col]];
    const div = aug[col][col];
    for (let j = col; j <= n; j++) aug[col][j] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = aug[r][col];
      for (let j = col; j <= n; j++) aug[r][j] -= factor * aug[col][j];
    }
  }
  return aug.map((row) => row[n]);
}
export function rectangleSketch(width, height) {
  const sketch = new Sketch('rectangle');
  const a = sketch.addPoint(0, 0, 'a');
  const b = sketch.addPoint(width * 0.8, 0.2, 'b');
  const c = sketch.addPoint(width * 1.1, height * 0.9, 'c');
  const d = sketch.addPoint(-0.2, height * 1.05, 'd');
  sketch.fixPoint(a);
  sketch.horizontal(a, b);
  sketch.vertical(b, c);
  sketch.horizontal(d, c);
  sketch.vertical(a, d);
  sketch.distance(a, b, width);
  sketch.distance(b, c, height);
  return sketch;
}
export function triangleSketch(sideA, sideB, sideC) {
  const sketch = new Sketch('triangle');
  const a = sketch.addPoint(0, 0, 'a');
  const b = sketch.addPoint(sideC * 0.9, 0.1, 'b');
  const c = sketch.addPoint(sideC * 0.4, sideA * 0.7, 'c');
  sketch.fixPoint(a);
  sketch.horizontal(a, b);
  sketch.distance(a, b, sideC);
  sketch.distance(b, c, sideA);
  sketch.distance(a, c, sideB);
  return sketch;
}
