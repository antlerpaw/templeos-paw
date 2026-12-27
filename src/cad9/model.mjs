// Structural model, assembly, static/modal/buckling/P-delta/dynamic solvers.
import {
  SparseMatrix,
  pcgSolve,
  solveDense,
  generalizedEigen,
  cholesky,
  inverse,
  matMat,
  matVec,
  transpose,
  jacobiEigen,
  zeros,
  dot,
} from "./linalg.mjs";
import {
  frame2dStiffness,
  frame2dEquivalentLoads,
  frame2dGeometricStiffness,
  frame2dConsistentMass,
  frame2dLumpedMass,
  frame3dStiffness,
  frame3dEquivalentLoads,
  frame3dGeometricStiffness,
  frame3dConsistentMass,
  frame3dLumpedMass,
  truss2dStiffness,
  truss3dStiffness,
  condenseReleases,
  recoverReleased,
  elementDeflection2d,
} from "./elements.mjs";

export const DOF_NAMES = {
  frame2d: ["ux", "uy", "rz"],
  truss2d: ["ux", "uy"],
  frame3d: ["ux", "uy", "uz", "rx", "ry", "rz"],
  truss3d: ["ux", "uy", "uz"],
};
export class LoadCase {
  constructor(name) {
    this.name = name;
    this.nodalLoads = new Map();
    this.elementLoads = new Map();
  }
  addNodal(nodeId, forces) {
    const cur = this.nodalLoads.get(nodeId) ?? {};
    for (const [k, v] of Object.entries(forces)) cur[k] = (cur[k] ?? 0) + v;
    this.nodalLoads.set(nodeId, cur);
    return this;
  }
  addElement(elementId, load) {
    const cur = this.elementLoads.get(elementId) ?? {};
    for (const [k, v] of Object.entries(load)) {
      if (k === "a") cur.a = v;
      else cur[k] = (cur[k] ?? 0) + v;
    }
    this.elementLoads.set(elementId, cur);
    return this;
  }
}
export class StructuralModel {
  constructor(opts = {}) {
    this.kind = opts.kind ?? "frame2d";
    if (!DOF_NAMES[this.kind]) throw new Error(`unknown model kind ${this.kind}`);
    this.dimension = this.kind.endsWith("3d") ? 3 : 2;
    this.dofNames = DOF_NAMES[this.kind];
    this.dofPerNode = this.dofNames.length;
    this.nodes = new Map();
    this.elements = new Map();
    this.supports = new Map();
    this.springs = [];
    this.loadCases = new Map();
    this.nodalMasses = new Map();
    this.name = opts.name ?? "model";
  }
  addNode(id, x, y, z = 0) {
    if (this.nodes.has(id)) throw new Error(`duplicate node ${id}`);
    this.nodes.set(id, { id, x, y, z });
    return this;
  }
  addElement(el) {
    if (this.elements.has(el.id)) throw new Error(`duplicate element ${el.id}`);
    if (!this.nodes.has(el.n1) || !this.nodes.has(el.n2))
      throw new Error(`element ${el.id} references unknown node`);
    const type = el.type ?? (this.kind.startsWith("truss") ? "truss" : "frame");
    this.elements.set(el.id, { ...el, type });
    return this;
  }
  // spec: 'fixed' | 'pinned' | array of dof names | {dofName: prescribedValue}
  addSupport(nodeId, spec = "fixed") {
    if (!this.nodes.has(nodeId)) throw new Error(`support on unknown node ${nodeId}`);
    const fixed = new Map();
    if (spec === "fixed") {
      for (const d of this.dofNames) fixed.set(d, 0);
    } else if (spec === "pinned") {
      for (const d of this.dofNames)
        if (d.startsWith("u")) fixed.set(d, 0);
    } else if (spec === "rollerX") {
      fixed.set("uy", 0);
      if (this.dimension === 3) fixed.set("uz", 0);
    } else if (spec === "rollerY") {
      fixed.set("ux", 0);
      if (this.dimension === 3) fixed.set("uz", 0);
    } else if (Array.isArray(spec)) {
      for (const d of spec) fixed.set(d, 0);
    } else {
      for (const [d, v] of Object.entries(spec)) fixed.set(d, v);
    }
    const existing = this.supports.get(nodeId) ?? new Map();
    for (const [d, v] of fixed) existing.set(d, v);
    this.supports.set(nodeId, existing);
    return this;
  }
  addSpring(nodeId, stiffness) {
    this.springs.push({ nodeId, stiffness });
    return this;
  }
  addNodalMass(nodeId, mass, rotaryInertia = null) {
    this.nodalMasses.set(nodeId, { mass, rotaryInertia });
    return this;
  }
  loadCase(name) {
    if (!this.loadCases.has(name)) this.loadCases.set(name, new LoadCase(name));
    return this.loadCases.get(name);
  }
  nodeIndex() {
    const ids = [...this.nodes.keys()];
    return new Map(ids.map((id, i) => [id, i]));
  }
  totalDofs() {
    return this.nodes.size * this.dofPerNode;
  }
  dofIndex(nodeIdx, dofName) {
    return nodeIdx * this.dofPerNode + this.dofNames.indexOf(dofName);
  }
  elementGeometry(el) {
    const a = this.nodes.get(el.n1);
    const b = this.nodes.get(el.n2);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const L = Math.hypot(dx, dy, dz);
    if (L === 0) throw new Error(`element ${el.id} has zero length`);
    return { a, b, dx, dy, dz, L };
  }
  // Local stiffness, transform and global DOF list for one element.
  elementMatrices(el, axialForce = null) {
    const geo = this.elementGeometry(el);
    const idx = this.nodeIndexCache ?? this.nodeIndex();
    const i1 = idx.get(el.n1);
    const i2 = idx.get(el.n2);
    const dofs = [];
    for (let d = 0; d < this.dofPerNode; d++) dofs.push(i1 * this.dofPerNode + d);
    for (let d = 0; d < this.dofPerNode; d++) dofs.push(i2 * this.dofPerNode + d);
    if (el.type === "truss") {
      if (this.kind === "truss2d") {
        const r = truss2dStiffness(el.props, geo.dx, geo.dy);
        return { ...r, kLocal: null, transform: null, dofs, geo };
      }
      if (this.kind === "truss3d") {
        const r = truss3dStiffness(el.props, [geo.dx, geo.dy, geo.dz]);
        return { ...r, kLocal: null, transform: null, dofs, geo };
      }
      // Truss inside a frame model: translational stiffness only.
      const sub =
        this.dimension === 2
          ? truss2dStiffness(el.props, geo.dx, geo.dy)
          : truss3dStiffness(el.props, [geo.dx, geo.dy, geo.dz]);
      const trans = this.dimension === 2 ? [0, 1, 3, 4] : [0, 1, 2, 6, 7, 8];
      const n = this.dofPerNode * 2;
      const kGlobal = zeros(n);
      trans.forEach((gi, i) =>
        trans.forEach((gj, j) => {
          kGlobal[gi][gj] = sub.kGlobal[i][j];
        }),
      );
      return { kGlobal, kLocal: null, transform: null, L: geo.L, dofs, geo, trans };
    }
    if (this.dimension === 2) {
      const r = frame2dStiffness(el.props, geo.dx, geo.dy);
      let kLocal = r.kLocal;
      if (axialForce !== null) {
        const kg = frame2dGeometricStiffness(axialForce, geo.L);
        kLocal = kLocal.map((row, i) => row.map((v, j) => v + kg[i][j]));
      }
      const condensed = condenseReleases(kLocal, new Array(6).fill(0), el.releases ?? [], el.releaseSprings ?? {});
      const kGlobal = matMat(transpose(r.transform), matMat(condensed.k, r.transform));
      return { kLocal, kGlobal, transform: r.transform, L: geo.L, dofs, geo, condensed };
    }
    const r = frame3dStiffness(el.props, [geo.dx, geo.dy, geo.dz], el.refVector ?? null);
    let kLocal = r.kLocal;
    if (axialForce !== null) {
      const kg = frame3dGeometricStiffness(axialForce, geo.L);
      kLocal = kLocal.map((row, i) => row.map((v, j) => v + kg[i][j]));
    }
    const condensed = condenseReleases(kLocal, new Array(12).fill(0), el.releases ?? [], el.releaseSprings ?? {});
    const kGlobal = matMat(transpose(r.transform), matMat(condensed.k, r.transform));
    return { kLocal, kGlobal, transform: r.transform, L: geo.L, dofs, geo, condensed, axes: r.axes };
  }
  assembleStiffness(axialForces = null) {
    this.nodeIndexCache = this.nodeIndex();
    const triplets = [];
    for (const el of this.elements.values()) {
      const n = axialForces ? (axialForces.get(el.id) ?? 0) : null;
      const { kGlobal, dofs } = this.elementMatrices(el, n);
      for (let i = 0; i < dofs.length; i++)
        for (let j = 0; j < dofs.length; j++)
          if (kGlobal[i][j] !== 0) triplets.push([dofs[i], dofs[j], kGlobal[i][j]]);
    }
    const idx = this.nodeIndexCache;
    for (const spring of this.springs) {
      const base = idx.get(spring.nodeId) * this.dofPerNode;
      for (const [dof, k] of Object.entries(spring.stiffness)) {
        const d = this.dofNames.indexOf(dof);
        if (d >= 0) triplets.push([base + d, base + d, k]);
      }
    }
    const n = this.totalDofs();
    return SparseMatrix.fromTriplets(n, n, triplets);
  }
  assembleGeometric(axialForces) {
    this.nodeIndexCache = this.nodeIndex();
    const triplets = [];
    for (const el of this.elements.values()) {
      if (el.type !== "frame") continue;
      const geo = this.elementGeometry(el);
      const N = axialForces.get(el.id) ?? 0;
      let kgLocal;
      let transform;
      if (this.dimension === 2) {
        kgLocal = frame2dGeometricStiffness(N, geo.L);
        transform = this.elementMatrices(el).transform;
      } else {
        kgLocal = frame3dGeometricStiffness(N, geo.L);
        transform = this.elementMatrices(el).transform;
      }
      const kgGlobal = matMat(transpose(transform), matMat(kgLocal, transform));
      const { dofs } = this.elementMatrices(el);
      for (let i = 0; i < dofs.length; i++)
        for (let j = 0; j < dofs.length; j++)
          if (kgGlobal[i][j] !== 0) triplets.push([dofs[i], dofs[j], kgGlobal[i][j]]);
    }
    const n = this.totalDofs();
    return SparseMatrix.fromTriplets(n, n, triplets);
  }
  assembleMass(massType = "consistent") {
    this.nodeIndexCache = this.nodeIndex();
    const triplets = [];
    for (const el of this.elements.values()) {
      const geo = this.elementGeometry(el);
      const { dofs, transform } = this.elementMatrices(el);
      let mLocal;
      if (el.type === "truss") {
        const m = (el.props.density ?? 0) * el.props.A * geo.L;
        const n = dofs.length;
        mLocal = zeros(n);
        const transCount = this.dimension;
        for (let d = 0; d < transCount; d++) {
          mLocal[d][d] = m / 2;
          mLocal[d + this.dofPerNode][d + this.dofPerNode] = m / 2;
        }
        for (let i = 0; i < n; i++)
          for (let j = 0; j < n; j++)
            if (mLocal[i][j] !== 0) triplets.push([dofs[i], dofs[j], mLocal[i][j]]);
        continue;
      }
      if (this.dimension === 2)
        mLocal =
          massType === "lumped"
            ? frame2dLumpedMass(el.props, geo.L)
            : frame2dConsistentMass(el.props, geo.L);
      else
        mLocal =
          massType === "lumped"
            ? frame3dLumpedMass(el.props, geo.L)
            : frame3dConsistentMass(el.props, geo.L);
      const mGlobal = matMat(transpose(transform), matMat(mLocal, transform));
      for (let i = 0; i < dofs.length; i++)
        for (let j = 0; j < dofs.length; j++)
          if (mGlobal[i][j] !== 0) triplets.push([dofs[i], dofs[j], mGlobal[i][j]]);
    }
    const idx = this.nodeIndexCache;
    for (const [nodeId, nm] of this.nodalMasses) {
      const base = idx.get(nodeId) * this.dofPerNode;
      for (let d = 0; d < this.dofNames.length; d++) {
        const name = this.dofNames[d];
        if (name.startsWith("u")) triplets.push([base + d, base + d, nm.mass]);
        else if (nm.rotaryInertia) triplets.push([base + d, base + d, nm.rotaryInertia]);
      }
    }
    const n = this.totalDofs();
    return SparseMatrix.fromTriplets(n, n, triplets);
  }
  // Global load vector for a load case, plus per-element local load vectors.
  assembleLoads(loadCase) {
    this.nodeIndexCache = this.nodeIndex();
    const idx = this.nodeIndexCache;
    const F = new Array(this.totalDofs()).fill(0);
    const elementLocalLoads = new Map();
    for (const [nodeId, forces] of loadCase.nodalLoads) {
      const base = idx.get(nodeId) * this.dofPerNode;
      for (const [dof, v] of Object.entries(forces)) {
        const d = this.dofNames.indexOf(dof);
        if (d < 0) throw new Error(`unknown dof ${dof} for ${this.kind}`);
        F[base + d] += v;
      }
    }
    for (const [elementId, load] of loadCase.elementLoads) {
      const el = this.elements.get(elementId);
      if (!el) throw new Error(`load on unknown element ${elementId}`);
      if (el.type !== "frame") throw new Error(`distributed load on truss ${elementId}`);
      const geo = this.elementGeometry(el);
      const resolved = { ...load };
      if (load.selfWeight) {
        const w = (el.props.density ?? 0) * el.props.A * (load.g ?? 9.81);
        if (this.dimension === 2) {
          const c = geo.dx / geo.L;
          const s = geo.dy / geo.L;
          resolved.wx = (resolved.wx ?? 0) + -w * s;
          resolved.wy = (resolved.wy ?? 0) + -w * c;
        } else {
          const { axes } = this.elementMatrices(el);
          const gVec = [0, 0, -w];
          resolved.wx = (resolved.wx ?? 0) + dot(gVec, axes.ex);
          resolved.wy = (resolved.wy ?? 0) + dot(gVec, axes.ey);
          resolved.wz = (resolved.wz ?? 0) + dot(gVec, axes.ez);
        }
        delete resolved.selfWeight;
        delete resolved.g;
      }
      let pLocal;
      if (this.dimension === 2) pLocal = frame2dEquivalentLoads(geo.L, resolved);
      else pLocal = frame3dEquivalentLoads(geo.L, resolved);
      if (resolved.deltaT || resolved.initialStrain) {
        const eps0 =
          (el.props.alphaT ?? 0) * (resolved.deltaT ?? 0) +
          (resolved.initialStrain ?? 0);
        const force = el.props.E * el.props.A * eps0;
        pLocal[0] -= force;
        pLocal[this.dofPerNode] += force;
      }
      if (resolved.tempGradient && this.dimension === 2) {
        const h = el.props.section?.h ?? 0.3;
        const kappa = ((el.props.alphaT ?? 0) * resolved.tempGradient) / h;
        const moment = el.props.E * el.props.I * kappa;
        pLocal[2] += moment;
        pLocal[5] -= moment;
      }
      const { transform, dofs, condensed } = this.elementMatrices(el);
      let pForAssembly = pLocal;
      if (el.releases?.length) {
        const cond = condenseReleases(
          this.elementMatrices(el).kLocal,
          pLocal,
          el.releases,
          el.releaseSprings ?? {},
        );
        pForAssembly = cond.p;
        void condensed;
      }
      const pGlobal = matVec(transpose(transform), pForAssembly);
      dofs.forEach((g, i) => {
        F[g] += pGlobal[i];
      });
      elementLocalLoads.set(elementId, { pLocal, resolved });
    }
    return { F, elementLocalLoads };
  }
  constrainedDofs() {
    const idx = this.nodeIndex();
    const constrained = new Map();
    for (const [nodeId, fixed] of this.supports) {
      const base = idx.get(nodeId) * this.dofPerNode;
      for (const [dof, value] of fixed) {
        const d = this.dofNames.indexOf(dof);
        if (d >= 0) constrained.set(base + d, value);
      }
    }
    return constrained;
  }
  freeDofs() {
    const constrained = this.constrainedDofs();
    const free = [];
    for (let i = 0; i < this.totalDofs(); i++)
      if (!constrained.has(i)) free.push(i);
    return free;
  }
  solve(loadCaseOrName, opts = {}) {
    const loadCase =
      typeof loadCaseOrName === "string"
        ? this.loadCases.get(loadCaseOrName)
        : loadCaseOrName;
    if (!loadCase) throw new Error(`unknown load case ${loadCaseOrName}`);
    if (opts.pDelta) return this.solvePDelta(loadCase, opts);
    return this.solveLinear(loadCase, opts, null);
  }
  solveLinear(loadCase, opts = {}, axialForces = null) {
    const K = this.assembleStiffness(axialForces);
    const { F, elementLocalLoads } = this.assembleLoads(loadCase);
    const constrained = this.constrainedDofs();
    const free = this.freeDofs();
    const n = this.totalDofs();
    const u = new Array(n).fill(0);
    for (const [dof, value] of constrained) u[dof] = value;
    const kFF = K.submatrix(free);
    const rhs = free.map((i) => F[i]);
    if ([...constrained.values()].some((v) => v !== 0)) {
      const kFull = K.toDense();
      free.forEach((gi, i) => {
        for (const [gj, value] of constrained) rhs[i] -= kFull[gi][gj] * value;
      });
    }
    const diag = kFF.diagonal();
    const zeroDofs = free.filter((_, i) => diag[i] === 0);
    if (zeroDofs.length && opts.allowMechanism !== true) {
      const names = zeroDofs.map((d) => this.dofLabel(d));
      throw new Error(`mechanism: zero stiffness at ${names.join(", ")}`);
    }
    let uFree;
    let solverInfo = { method: opts.solver ?? "dense" };
    if (free.length === 0) {
      uFree = [];
    } else if ((opts.solver ?? "dense") === "pcg") {
      const res = pcgSolve(kFF, rhs, { tol: opts.tol ?? 1e-11 });
      uFree = res.x;
      solverInfo = { method: "pcg", iterations: res.iterations, residual: res.residual };
      if (!res.converged) throw new Error("PCG did not converge (unstable structure?)");
    } else {
      try {
        uFree = solveDense(kFF.toDense(), rhs);
      } catch (err) {
        throw new Error(`singular stiffness matrix (mechanism or missing support): ${err.message}`);
      }
    }
    free.forEach((g, i) => {
      u[g] = uFree[i];
    });
    const Ku = K.matVec(u);
    const reactions = new Map();
    const idx = this.nodeIndex();
    for (const [nodeId] of this.supports) {
      const base = idx.get(nodeId) * this.dofPerNode;
      const r = {};
      this.dofNames.forEach((dof, d) => {
        if (constrained.has(base + d)) r[dof] = Ku[base + d] - F[base + d];
      });
      reactions.set(nodeId, r);
    }
    const displacements = new Map();
    for (const nodeId of this.nodes.keys()) {
      const base = idx.get(nodeId) * this.dofPerNode;
      const disp = {};
      this.dofNames.forEach((dof, d) => {
        disp[dof] = u[base + d];
      });
      displacements.set(nodeId, disp);
    }
    const elementResults = new Map();
    for (const el of this.elements.values()) {
      elementResults.set(el.id, this.elementResult(el, u, elementLocalLoads.get(el.id)));
    }
    const equilibrium = this.equilibriumCheck(loadCase, reactions, elementLocalLoads);
    return {
      loadCase: loadCase.name,
      u,
      displacements,
      reactions,
      elementResults,
      equilibrium,
      solverInfo,
      freeDofCount: free.length,
      model: this,
    };
  }
  dofLabel(dof) {
    const ids = [...this.nodes.keys()];
    const node = ids[Math.floor(dof / this.dofPerNode)];
    return `${node}.${this.dofNames[dof % this.dofPerNode]}`;
  }
  elementResult(el, u, localLoad) {
    const mats = this.elementMatrices(el);
    const { dofs, L, geo } = mats;
    const uGlobal = dofs.map((g) => u[g]);
    if (el.type === "truss") {
      const dir =
        this.dimension === 2
          ? [geo.dx / L, geo.dy / L]
          : [geo.dx / L, geo.dy / L, geo.dz / L];
      const trans = this.dimension;
      let elongation = 0;
      for (let d = 0; d < trans; d++) {
        const u1 = uGlobal[d];
        const u2 = uGlobal[d + this.dofPerNode];
        elongation += (u2 - u1) * dir[d];
      }
      const N = ((el.props.E * el.props.A) / L) * elongation;
      return {
        id: el.id,
        type: "truss",
        L,
        N,
        elongation,
        stress: N / el.props.A,
        endForcesLocal: [-N, 0, N, 0].slice(0, this.dimension === 2 ? 4 : 6),
        sample: (count = 2) =>
          Array.from({ length: count }, (_, i) => ({
            x: (L * i) / Math.max(1, count - 1),
            N,
            V: 0,
            M: 0,
          })),
      };
    }
    let uLocal = matVec(mats.transform, uGlobal);
    const pLocal = localLoad?.pLocal ?? new Array(uLocal.length).fill(0);
    if (el.releases?.length)
      uLocal = recoverReleased(mats.condensed, uLocal, pLocal);
    const kU = matVec(mats.kLocal, uLocal);
    const endForces = kU.map((v, i) => v - pLocal[i]);
    const resolved = localLoad?.resolved ?? {};
    const result = {
      id: el.id,
      type: "frame",
      L,
      uLocal,
      endForcesLocal: endForces,
      N: -endForces[0],
      props: el.props,
    };
    if (this.dimension === 2) {
      result.sample = (count = 21) => {
        const pts = [];
        for (let i = 0; i < count; i++) {
          const x = (L * i) / (count - 1);
          let N = -endForces[0] - (resolved.wx ?? 0) * x;
          let V = endForces[1] + (resolved.wy ?? 0) * x;
          let M =
            -endForces[2] +
            endForces[1] * x +
            ((resolved.wy ?? 0) * x * x) / 2;
          if (resolved.wy1 || resolved.wy2) {
            const w1 = resolved.wy1 ?? 0;
            const w2 = resolved.wy2 ?? 0;
            const wAt = (t) => w1 + ((w2 - w1) * t) / L;
            V = endForces[1] + w1 * x + ((w2 - w1) * x * x) / (2 * L);
            M =
              -endForces[2] +
              endForces[1] * x +
              (w1 * x * x) / 2 +
              ((w2 - w1) * Math.pow(x, 3)) / (6 * L);
            void wAt;
          }
          if (resolved.py && x > (resolved.a ?? L / 2)) {
            const a = resolved.a ?? L / 2;
            V += resolved.py;
            M += resolved.py * (x - a);
          }
          if (resolved.px && x > (resolved.a ?? L / 2)) N -= resolved.px;
          pts.push({ x, N, V, M });
        }
        return pts;
      };
      result.deflection = (count = 21) =>
        elementDeflection2d(uLocal, L, count, resolved, el.props);
      const samples = result.sample(41);
      result.maxAbsM = Math.max(...samples.map((p) => Math.abs(p.M)));
      result.maxAbsV = Math.max(...samples.map((p) => Math.abs(p.V)));
      result.maxAbsN = Math.max(...samples.map((p) => Math.abs(p.N)));
    } else {
      result.sample = (count = 21) => {
        const pts = [];
        for (let i = 0; i < count; i++) {
          const x = (L * i) / (count - 1);
          pts.push({
            x,
            N: -endForces[0] - (resolved.wx ?? 0) * x,
            Vy: endForces[1] + (resolved.wy ?? 0) * x,
            Vz: endForces[2] + (resolved.wz ?? 0) * x,
            T: -endForces[3],
            My: endForces[4] - endForces[2] * x - ((resolved.wz ?? 0) * x * x) / 2,
            Mz:
              -endForces[5] +
              endForces[1] * x +
              ((resolved.wy ?? 0) * x * x) / 2,
          });
        }
        return pts;
      };
      const samples = result.sample(41);
      result.maxAbsMy = Math.max(...samples.map((p) => Math.abs(p.My)));
      result.maxAbsMz = Math.max(...samples.map((p) => Math.abs(p.Mz)));
      result.maxAbsN = Math.max(...samples.map((p) => Math.abs(p.N)));
    }
    return result;
  }
  equilibriumCheck(loadCase, reactions, elementLocalLoads) {
    let fx = 0;
    let fy = 0;
    let fz = 0;
    let mz = 0;
    for (const [nodeId, forces] of loadCase.nodalLoads) {
      const node = this.nodes.get(nodeId);
      fx += forces.ux ?? 0;
      fy += forces.uy ?? 0;
      fz += forces.uz ?? 0;
      mz += (forces.rz ?? 0) + node.x * (forces.uy ?? 0) - node.y * (forces.ux ?? 0);
    }
    for (const [elementId, { resolved }] of elementLocalLoads) {
      const el = this.elements.get(elementId);
      const geo = this.elementGeometry(el);
      if (this.dimension === 2) {
        const c = geo.dx / geo.L;
        const s = geo.dy / geo.L;
        const localFx = (resolved.wx ?? 0) * geo.L + (resolved.px ?? 0);
        const localFy =
          ((resolved.wy ?? 0) + ((resolved.wy1 ?? 0) + (resolved.wy2 ?? 0)) / 2) *
            geo.L +
          (resolved.py ?? 0);
        const gx = c * localFx - s * localFy;
        const gy = s * localFx + c * localFy;
        fx += gx;
        fy += gy;
        const mx = (geo.a.x + geo.b.x) / 2;
        const my = (geo.a.y + geo.b.y) / 2;
        mz += mx * gy - my * gx + (resolved.mz ?? 0);
      }
    }
    let rx = 0;
    let ry = 0;
    let rzSum = 0;
    let rmz = 0;
    for (const [nodeId, r] of reactions) {
      const node = this.nodes.get(nodeId);
      rx += r.ux ?? 0;
      ry += r.uy ?? 0;
      rzSum += r.uz ?? 0;
      rmz += (r.rz ?? 0) + node.x * (r.uy ?? 0) - node.y * (r.ux ?? 0);
    }
    return {
      applied: { fx, fy, fz, mz },
      reactions: { fx: rx, fy: ry, fz: rzSum, mz: rmz },
      residual: { fx: fx + rx, fy: fy + ry, fz: fz + rzSum, mz: mz + rmz },
    };
  }
  axialForces(result) {
    const map = new Map();
    for (const [id, r] of result.elementResults) map.set(id, r.N);
    return map;
  }
  solvePDelta(loadCase, opts = {}) {
    const maxIter = opts.maxIter ?? 50;
    const tol = opts.tol ?? 1e-8;
    let result = this.solveLinear(loadCase, opts, null);
    let prevU = result.u;
    for (let iter = 1; iter <= maxIter; iter++) {
      const axial = this.axialForces(result);
      let next;
      try {
        next = this.solveLinear(loadCase, opts, axial);
      } catch (err) {
        throw new Error(`P-delta instability at iteration ${iter}: ${err.message}`);
      }
      let diff = 0;
      let scale = 1;
      for (let i = 0; i < next.u.length; i++) {
        diff = Math.max(diff, Math.abs(next.u[i] - prevU[i]));
        scale = Math.max(scale, Math.abs(next.u[i]));
      }
      next.pDelta = { iterations: iter, converged: diff / scale <= tol };
      result = next;
      prevU = next.u;
      if (diff / scale <= tol) return result;
    }
    result.pDelta = { iterations: maxIter, converged: false };
    return result;
  }
  modalAnalysis(opts = {}) {
    const massType = opts.massType ?? "consistent";
    const K = this.assembleStiffness();
    const M = this.assembleMass(massType);
    const free = this.freeDofs();
    const kFF = K.submatrix(free).toDense();
    const mFF = M.submatrix(free).toDense();
    for (let i = 0; i < free.length; i++) {
      if (mFF[i][i] === 0) mFF[i][i] = 1e-9;
    }
    const eig = generalizedEigen(kFF, mFF);
    const modes = [];
    const count = Math.min(opts.modes ?? free.length, free.length);
    const idx = this.nodeIndex();
    for (let m = 0; m < count; m++) {
      const lambda = eig.values[m];
      const omega = Math.sqrt(Math.max(lambda, 0));
      const phiFree = eig.vectors[m];
      const u = new Array(this.totalDofs()).fill(0);
      free.forEach((g, i) => {
        u[g] = phiFree[i];
      });
      const displacements = new Map();
      for (const nodeId of this.nodes.keys()) {
        const base = idx.get(nodeId) * this.dofPerNode;
        const disp = {};
        this.dofNames.forEach((dof, d) => {
          disp[dof] = u[base + d];
        });
        displacements.set(nodeId, disp);
      }
      modes.push({
        mode: m + 1,
        lambda,
        omega,
        frequencyHz: omega / (2 * Math.PI),
        period: omega > 0 ? (2 * Math.PI) / omega : Infinity,
        vector: u,
        displacements,
      });
    }
    return { modes, freeDofs: free, massMatrix: M, stiffnessMatrix: K };
  }
  participationFactors(modal, direction = "ux") {
    const free = modal.freeDofs;
    const M = modal.massMatrix.submatrix(free).toDense();
    const r = free.map((g) => (this.dofNames[g % this.dofPerNode] === direction ? 1 : 0));
    const Mr = matVec(M, r);
    const totalMass = dot(r, Mr);
    return modal.modes.map((mode) => {
      const phi = free.map((g) => mode.vector[g]);
      const gamma = dot(phi, Mr);
      const effMass = gamma * gamma;
      return {
        mode: mode.mode,
        gamma,
        effectiveMass: effMass,
        massRatio: totalMass > 0 ? effMass / totalMass : 0,
        totalMass,
      };
    });
  }
  bucklingAnalysis(loadCaseOrName, opts = {}) {
    const reference = this.solve(loadCaseOrName, opts);
    const axial = this.axialForces(reference);
    const K = this.assembleStiffness();
    const Kg = this.assembleGeometric(axial);
    const free = this.freeDofs();
    const kFF = K.submatrix(free).toDense();
    const kgFF = Kg.submatrix(free).toDense();
    const negKg = kgFF.map((row) => row.map((v) => -v));
    const l = cholesky(kFF);
    const lInv = inverse(l);
    const reduced = matMat(matMat(lInv, negKg), transpose(lInv));
    const eig = jacobiEigen(reduced);
    const lInvT = transpose(lInv);
    const modes = [];
    const pairs = eig.values.map((mu, i) => ({ mu, vec: eig.vectors[i] }));
    pairs.sort((a, b) => b.mu - a.mu);
    for (const { mu, vec } of pairs) {
      if (mu <= 1e-12) continue;
      const phiFree = matVec(lInvT, vec);
      const u = new Array(this.totalDofs()).fill(0);
      free.forEach((g, i) => {
        u[g] = phiFree[i];
      });
      const maxAbs = Math.max(...u.map(Math.abs), 1e-300);
      modes.push({
        lambda: 1 / mu,
        vector: u.map((v) => v / maxAbs),
      });
      if (modes.length >= (opts.modes ?? 5)) break;
    }
    return { reference, modes, criticalFactor: modes[0]?.lambda ?? Infinity, axialForces: axial };
  }
  // Response-spectrum analysis, CQC or SRSS combination of modal maxima.
  spectralAnalysis(opts = {}) {
    const direction = opts.direction ?? "ux";
    const spectrum = opts.spectrum;
    if (!spectrum) throw new Error("spectrum function Sa(T) required");
    const modal = this.modalAnalysis({ modes: opts.modes ?? 10, massType: opts.massType });
    const participation = this.participationFactors(modal, direction);
    const zeta = opts.damping ?? 0.05;
    const modalResponses = modal.modes.map((mode, i) => {
      const sa = spectrum(mode.period);
      const qMax = mode.omega > 0 ? (participation[i].gamma * sa) / (mode.omega * mode.omega) : 0;
      return { mode, sa, qMax, u: mode.vector.map((v) => v * qMax) };
    });
    const n = this.totalDofs();
    const combined = new Array(n).fill(0);
    const method = opts.combination ?? "CQC";
    for (let d = 0; d < n; d++) {
      if (method === "SRSS") {
        let s = 0;
        for (const r of modalResponses) s += r.u[d] * r.u[d];
        combined[d] = Math.sqrt(s);
      } else {
        let s = 0;
        for (let i = 0; i < modalResponses.length; i++) {
          for (let j = 0; j < modalResponses.length; j++) {
            const wi = modalResponses[i].mode.omega;
            const wj = modalResponses[j].mode.omega;
            const beta = wj / wi;
            const rho =
              (8 * zeta * zeta * (1 + beta) * Math.pow(beta, 1.5)) /
              (Math.pow(1 - beta * beta, 2) +
                4 * zeta * zeta * beta * Math.pow(1 + beta, 2));
            s += rho * modalResponses[i].u[d] * modalResponses[j].u[d];
          }
        }
        combined[d] = Math.sqrt(Math.max(s, 0));
      }
    }
    const idx = this.nodeIndex();
    const displacements = new Map();
    for (const nodeId of this.nodes.keys()) {
      const base = idx.get(nodeId) * this.dofPerNode;
      const disp = {};
      this.dofNames.forEach((dof, d) => {
        disp[dof] = combined[base + d];
      });
      displacements.set(nodeId, disp);
    }
    const baseShear = modalResponses.reduce((sum, r, i) => {
      const eff = participation[i].effectiveMass;
      return sum + eff * r.sa;
    }, 0);
    return { modal, participation, modalResponses, displacements, combined, baseShearSRSS: Math.sqrt(modalResponses.reduce((s, r, i) => s + Math.pow(participation[i].effectiveMass * r.sa, 2), 0)), baseShearSum: baseShear };
  }
  // Newmark average-acceleration time integration on free DOFs.
  timeHistory(opts = {}) {
    const dt = opts.dt ?? 0.01;
    const steps = opts.steps ?? 100;
    const loadFn = opts.loadFn;
    if (!loadFn) throw new Error("loadFn(t) returning Map nodeId->{dof:value} required");
    const K = this.assembleStiffness().submatrix(this.freeDofs()).toDense();
    const M = this.assembleMass(opts.massType ?? "lumped").submatrix(this.freeDofs()).toDense();
    const free = this.freeDofs();
    const n = free.length;
    for (let i = 0; i < n; i++) if (M[i][i] === 0) M[i][i] = 1e-9;
    const alpha = opts.rayleighAlpha ?? 0;
    const beta = opts.rayleighBeta ?? 0;
    const C = zeros(n);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) C[i][j] = alpha * M[i][j] + beta * K[i][j];
    const idx = this.nodeIndex();
    const loadVector = (t) => {
      const F = new Array(this.totalDofs()).fill(0);
      const loads = loadFn(t);
      for (const [nodeId, forces] of loads) {
        const base = idx.get(nodeId) * this.dofPerNode;
        for (const [dof, v] of Object.entries(forces)) {
          const d = this.dofNames.indexOf(dof);
          if (d >= 0) F[base + d] += v;
        }
      }
      return free.map((g) => F[g]);
    };
    const gamma = 0.5;
    const betaN = 0.25;
    const a0 = 1 / (betaN * dt * dt);
    const a1 = gamma / (betaN * dt);
    const a2 = 1 / (betaN * dt);
    const a3 = 1 / (2 * betaN) - 1;
    const a4 = gamma / betaN - 1;
    const a5 = dt * (gamma / (2 * betaN) - 1);
    const kHat = zeros(n);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++)
        kHat[i][j] = K[i][j] + a0 * M[i][j] + a1 * C[i][j];
    let u = new Array(n).fill(0);
    let v = new Array(n).fill(0);
    let acc = solveDense(M, loadVector(0));
    const history = [{ t: 0, u: u.slice(), v: v.slice(), a: acc.slice() }];
    for (let step = 1; step <= steps; step++) {
      const t = step * dt;
      const F = loadVector(t);
      const mTerm = matVec(
        M,
        u.map((ui, i) => a0 * ui + a2 * v[i] + a3 * acc[i]),
      );
      const cTerm = matVec(
        C,
        u.map((ui, i) => a1 * ui + a4 * v[i] + a5 * acc[i]),
      );
      const fHat = F.map((f, i) => f + mTerm[i] + cTerm[i]);
      const uNext = solveDense(kHat, fHat);
      const accNext = uNext.map(
        (ui, i) => a0 * (ui - u[i]) - a2 * v[i] - a3 * acc[i],
      );
      const vNext = v.map(
        (vi, i) => vi + dt * ((1 - gamma) * acc[i] + gamma * accNext[i]),
      );
      u = uNext;
      v = vNext;
      acc = accNext;
      history.push({ t, u: u.slice(), v: v.slice(), a: acc.slice() });
    }
    return { history, freeDofs: free, dt };
  }
  summary() {
    return {
      name: this.name,
      kind: this.kind,
      nodes: this.nodes.size,
      elements: this.elements.size,
      supports: this.supports.size,
      dofs: this.totalDofs(),
      freeDofs: this.freeDofs().length,
      loadCases: [...this.loadCases.keys()],
    };
  }
}
// Linear superposition of solved load cases with combination factors.
export function combineResults(terms) {
  if (!terms.length) throw new Error("empty combination");
  const model = terms[0].result.model;
  const n = model.totalDofs();
  const u = new Array(n).fill(0);
  for (const { result, factor } of terms)
    for (let i = 0; i < n; i++) u[i] += factor * result.u[i];
  const idx = model.nodeIndex();
  const displacements = new Map();
  for (const nodeId of model.nodes.keys()) {
    const base = idx.get(nodeId) * model.dofPerNode;
    const disp = {};
    model.dofNames.forEach((dof, d) => {
      disp[dof] = u[base + d];
    });
    displacements.set(nodeId, disp);
  }
  const reactions = new Map();
  for (const { result, factor } of terms) {
    for (const [nodeId, r] of result.reactions) {
      const cur = reactions.get(nodeId) ?? {};
      for (const [dof, v] of Object.entries(r)) cur[dof] = (cur[dof] ?? 0) + factor * v;
      reactions.set(nodeId, cur);
    }
  }
  const elementResults = new Map();
  for (const el of model.elements.values()) {
    let N = 0;
    let maxAbsM = 0;
    const sampleSets = terms.map(({ result, factor }) => ({
      factor,
      samples: result.elementResults.get(el.id).sample(21),
    }));
    for (const { result, factor } of terms)
      N += factor * result.elementResults.get(el.id).N;
    const sample = (count = 21) => {
      const sets = terms.map(({ result, factor }) => ({
        factor,
        samples: result.elementResults.get(el.id).sample(count),
      }));
      const out = [];
      for (let i = 0; i < count; i++) {
        const pt = { x: sets[0].samples[i].x, N: 0, V: 0, M: 0 };
        for (const { factor, samples } of sets) {
          pt.N += factor * (samples[i].N ?? 0);
          pt.V += factor * (samples[i].V ?? samples[i].Vy ?? 0);
          pt.M += factor * (samples[i].M ?? samples[i].Mz ?? 0);
        }
        out.push(pt);
      }
      return out;
    };
    void sampleSets;
    const samples = sample(41);
    maxAbsM = Math.max(...samples.map((p) => Math.abs(p.M)));
    elementResults.set(el.id, {
      id: el.id,
      type: el.type,
      N,
      maxAbsM,
      maxAbsV: Math.max(...samples.map((p) => Math.abs(p.V))),
      sample,
    });
  }
  return { u, displacements, reactions, elementResults, model, combination: terms.map((t) => ({ case: t.result.loadCase, factor: t.factor })) };
}
// Envelope (min/max) over several results, per element and per node.
export function envelopeResults(results) {
  if (!results.length) throw new Error("empty envelope");
  const model = results[0].model;
  const elementEnvelope = new Map();
  for (const el of model.elements.values()) {
    let nMin = Infinity;
    let nMax = -Infinity;
    let mMin = Infinity;
    let mMax = -Infinity;
    let vMaxAbs = 0;
    for (const result of results) {
      const er = result.elementResults.get(el.id);
      for (const pt of er.sample(41)) {
        nMin = Math.min(nMin, pt.N);
        nMax = Math.max(nMax, pt.N);
        const m = pt.M ?? pt.Mz ?? 0;
        mMin = Math.min(mMin, m);
        mMax = Math.max(mMax, m);
        vMaxAbs = Math.max(vMaxAbs, Math.abs(pt.V ?? pt.Vy ?? 0));
      }
    }
    elementEnvelope.set(el.id, { id: el.id, nMin, nMax, mMin, mMax, vMaxAbs });
  }
  const nodeEnvelope = new Map();
  for (const nodeId of model.nodes.keys()) {
    const env = {};
    for (const dof of model.dofNames) {
      let lo = Infinity;
      let hi = -Infinity;
      for (const result of results) {
        const v = result.displacements.get(nodeId)[dof];
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
      env[dof] = { min: lo, max: hi };
    }
    nodeEnvelope.set(nodeId, env);
  }
  return { elementEnvelope, nodeEnvelope, count: results.length };
}
// Second-order amplification estimate theta = P*Delta / (V*h) per storey.
export function storeyTheta(P, delta, V, h) {
  if (V === 0 || h === 0) return Infinity;
  return (P * delta) / (V * h);
}
export function amplificationFactor(theta) {
  if (theta >= 1) return Infinity;
  return 1 / (1 - theta);
}
