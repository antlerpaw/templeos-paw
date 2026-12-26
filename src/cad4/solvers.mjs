// Static, modal, buckling, transient and harmonic solvers.
import {
  CSRMatrix, axpy, choleskyFactor, choleskySolve, conjugateGradient, dot,
  jacobiEigen, jacobiPreconditioner, luFactor, luSolve, matVec, norm,
  orthonormalize, preconditionedCG, scaleVec, solveDense, ssorPreconditioner,
  subVec, zeroMatrix,
} from './linalg.mjs';
import { applyBoundaryConditions, computeReactions } from './assembly.mjs';

// Solve reduced SPD system choosing dense Cholesky or sparse CG by size.
export function solveLinearSystem(matrix, rhs, options = {}) {
  const method = options.method ?? 'auto';
  const n = rhs.length;
  const denseLimit = options.denseLimit ?? 600;
  const useDense = method === 'dense' || method === 'cholesky'
    || (method === 'auto' && n <= denseLimit);
  if (n === 0) return { x: new Float64Array(0), method: 'empty', iterations: 0 };
  if (useDense) {
    const dense = matrix instanceof CSRMatrix ? matrix.toDense() : matrix;
    try {
      const x = choleskySolve(choleskyFactor(dense), rhs);
      return { x, method: 'cholesky', iterations: 0 };
    } catch (err) {
      if (method === 'cholesky') throw err;
      const x = solveDense(dense, rhs);
      return { x, method: 'lu', iterations: 0 };
    }
  }
  const csr = matrix instanceof CSRMatrix ? matrix : CSRMatrix.fromDense(matrix);
  const precondName = options.preconditioner ?? 'jacobi';
  const tol = options.tol ?? 1e-10;
  if (precondName === 'none') {
    const res = conjugateGradient(csr, rhs, { tol, maxIter: options.maxIter });
    return { x: res.x, method: 'cg', iterations: res.iterations, residual: res.residual };
  }
  const precond = precondName === 'ssor'
    ? ssorPreconditioner(csr, options.omega ?? 1.2)
    : jacobiPreconditioner(csr);
  const res = preconditionedCG(csr, rhs, precond, { tol, maxIter: options.maxIter });
  return {
    x: res.x,
    method: `pcg-${precondName}`,
    iterations: res.iterations,
    residual: res.residual,
  };
}
// Full static solve: assemble output + BCs + loads -> displacements/reactions.
export function solveStatic(assembled, force, bcs, options = {}) {
  const { matrix, dofsPerNode, nDof } = assembled;
  const reduced = applyBoundaryConditions(matrix, force, bcs);
  const solved = solveLinearSystem(reduced.kFree, reduced.rhs, options);
  const u = reduced.expand(solved.x);
  const reactions = computeReactions(matrix, u, force, bcs);
  const ku = matrix.matVec(u);
  let freeResidual = 0;
  for (const dof of reduced.free) {
    freeResidual = Math.max(freeResidual, Math.abs(ku[dof] - force[dof]));
  }
  let maxDisp = 0;
  let maxDof = -1;
  for (let i = 0; i < nDof; i++) {
    if (Math.abs(u[i]) > maxDisp) {
      maxDisp = Math.abs(u[i]);
      maxDof = i;
    }
  }
  const strainEnergy = 0.5 * dot(u, ku);
  return {
    u,
    reactions,
    method: solved.method,
    iterations: solved.iterations,
    residual: freeResidual,
    maxDisplacement: maxDisp,
    maxDisplacementDof: maxDof,
    maxDisplacementNode: maxDof >= 0 ? Math.floor(maxDof / dofsPerNode) : -1,
    strainEnergy,
    freeDofs: reduced.free.length,
    constrainedDofs: reduced.constrained.length,
  };
}
// Nodal displacement accessor.
export function nodalDisplacement(u, node, dofsPerNode) {
  const out = [];
  for (let a = 0; a < dofsPerNode; a++) out.push(u[node * dofsPerNode + a]);
  return out;
}
export function displacementMagnitude(u, node, dofsPerNode) {
  const comps = Math.min(dofsPerNode, 3);
  let s = 0;
  for (let a = 0; a < comps; a++) s += u[node * dofsPerNode + a] ** 2;
  return Math.sqrt(s);
}
// Generalized symmetric eigenproblem K phi = lambda M phi, smallest modes,
// by subspace iteration with Rayleigh-Ritz projection.
export function modalAnalysis(stiffness, mass, bcs, options = {}) {
  const nModes = options.nModes ?? 5;
  const nDof = stiffness.nRows;
  const free = bcs ? bcs.freeDofs(nDof) : Array.from({ length: nDof }, (_, i) => i);
  const kFree = stiffness.submatrix(free);
  const mFree = mass.submatrix(free);
  const n = free.length;
  if (n === 0) throw new Error('modal analysis needs free DOFs');
  const p = Math.min(n, Math.max(nModes + 4, Math.ceil(1.5 * nModes)));
  const kDense = kFree.toDense();
  let kFact;
  let shift = 0;
  try {
    kFact = choleskyFactor(kDense);
  } catch {
    // Shift to handle mechanisms / rigid body modes.
    const diag = kFree.diagonal();
    let maxDiag = 0;
    for (const d of diag) maxDiag = Math.max(maxDiag, Math.abs(d));
    shift = maxDiag * 1e-8 + 1e-12;
    const shifted = kFree.toDense();
    for (let i = 0; i < n; i++) shifted[i][i] += shift;
    kFact = choleskyFactor(shifted);
  }
  const solveK = (b) => choleskySolve(kFact, b);
  // Initial subspace: deterministic pseudo-random vectors.
  let seed = options.seed ?? 12345;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648 - 0.5;
  };
  let subspace = [];
  for (let j = 0; j < p; j++) {
    const v = new Float64Array(n);
    for (let i = 0; i < n; i++) v[i] = rand();
    subspace.push(v);
  }
  const tol = options.tol ?? 1e-9;
  const maxIter = options.maxIter ?? 200;
  let values = new Array(p).fill(Infinity);
  let vectors = subspace;
  let iterations = 0;
  for (let iter = 0; iter < maxIter; iter++) {
    iterations = iter + 1;
    // Inverse iteration step: X = K^-1 M Q.
    const next = subspace.map((q) => solveK(mFree.matVec(q)));
    // M-orthonormalize.
    const ortho = [];
    for (const v0 of next) {
      let v = Float64Array.from(v0);
      for (const q of ortho) {
        const coeff = dot(q, mFree.matVec(v));
        v = axpy(-coeff, q, v);
      }
      const mNorm = Math.sqrt(Math.max(0, dot(v, mFree.matVec(v))));
      if (mNorm > 1e-14) ortho.push(scaleVec(1 / mNorm, v));
    }
    subspace = ortho;
    const q = subspace.length;
    // Rayleigh-Ritz: projected K and M.
    const kProj = zeroMatrix(q);
    const mProj = zeroMatrix(q);
    const kq = subspace.map((v) => kFree.matVec(v));
    const mq = subspace.map((v) => mFree.matVec(v));
    for (let i = 0; i < q; i++) {
      for (let j = 0; j < q; j++) {
        kProj[i][j] = dot(subspace[i], kq[j]);
        mProj[i][j] = dot(subspace[i], mq[j]);
      }
    }
    // Solve small generalized problem via M Cholesky transform.
    const small = solveGeneralizedSmall(kProj, mProj);
    const newValues = small.values;
    vectors = small.vectors.map((coeff) => {
      const v = new Float64Array(n);
      for (let j = 0; j < q; j++) {
        for (let i = 0; i < n; i++) v[i] += coeff[j] * subspace[j][i];
      }
      return v;
    });
    let converged = true;
    for (let i = 0; i < Math.min(nModes, q); i++) {
      const denom = Math.max(1, Math.abs(newValues[i]));
      if (Math.abs(newValues[i] - values[i]) / denom > tol) converged = false;
    }
    values = newValues;
    subspace = vectors.slice(0, q);
    if (converged && iter > 1) break;
  }
  const modes = [];
  for (let i = 0; i < Math.min(nModes, values.length); i++) {
    const lambda = Math.max(0, values[i]);
    const omega = Math.sqrt(lambda);
    const full = new Float64Array(nDof);
    for (let a = 0; a < n; a++) full[free[a]] = vectors[i][a];
    // Normalize to unit max component for display, keep mass norm too.
    let maxAbs = 0;
    for (const v of full) maxAbs = Math.max(maxAbs, Math.abs(v));
    const shape = maxAbs > 0 ? scaleVec(1 / maxAbs, full) : full;
    modes.push({
      index: i,
      eigenvalue: lambda,
      omega,
      frequencyHz: omega / (2 * Math.PI),
      period: omega > 0 ? (2 * Math.PI) / omega : Infinity,
      vector: full,
      shape,
    });
  }
  return { modes, iterations, shift, freeDofs: n };
}
function solveGeneralizedSmall(k, m) {
  const n = k.length;
  // M = L L^T; solve standard problem L^-1 K L^-T.
  let l;
  try {
    l = choleskyFactor(m);
  } catch {
    const reg = m.map((row) => Float64Array.from(row));
    for (let i = 0; i < n; i++) reg[i][i] += 1e-12;
    l = choleskyFactor(reg);
  }
  const lInv = invertLower(l);
  const a = matMat3(lInv, matMat3(k, transposeOf(lInv)));
  const sym = a.map((row, i) => row.map((v, j) => 0.5 * (v + a[j][i])));
  const eig = jacobiEigen(sym.map((row) => Float64Array.from(row)));
  const vectors = eig.vectors.map((y) => matVec(transposeOf(lInv), y));
  return { values: eig.values, vectors };
}
function invertLower(l) {
  const n = l.length;
  const inv = zeroMatrix(n);
  for (let col = 0; col < n; col++) {
    const e = new Float64Array(n);
    e[col] = 1;
    for (let i = 0; i < n; i++) {
      let s = e[i];
      for (let k = 0; k < i; k++) s -= l[i][k] * inv[k][col];
      inv[i][col] = s / l[i][i];
    }
  }
  return inv;
}
function transposeOf(a) {
  const out = zeroMatrix(a[0].length, a.length);
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < a[i].length; j++) out[j][i] = a[i][j];
  }
  return out;
}
function matMat3(a, b) {
  const out = zeroMatrix(a.length, b[0].length);
  for (let i = 0; i < a.length; i++) {
    for (let k = 0; k < b.length; k++) {
      const aik = a[i][k];
      if (aik === 0) continue;
      for (let j = 0; j < b[0].length; j++) out[i][j] += aik * b[k][j];
    }
  }
  return out;
}
// Power iteration on M^-1 K for the highest mode (dense, small systems).
export function highestMode(stiffness, mass, bcs, options = {}) {
  const nDof = stiffness.nRows;
  const free = bcs ? bcs.freeDofs(nDof) : Array.from({ length: nDof }, (_, i) => i);
  const kFree = stiffness.submatrix(free);
  const mDense = mass.submatrix(free).toDense();
  const mFact = luFactor(mDense);
  const tol = options.tol ?? 1e-9;
  let x = new Float64Array(free.length);
  for (let i = 0; i < x.length; i++) x[i] = 1 + 0.01 * i;
  x = scaleVec(1 / norm(x), x);
  let lambda = 0;
  for (let iter = 0; iter < (options.maxIter ?? 10000); iter++) {
    const y = luSolve(mFact, kFree.matVec(x));
    const next = dot(x, kFree.matVec(x)) / dot(x, mass.submatrix(free).matVec(x));
    x = scaleVec(1 / norm(y), y);
    if (Math.abs(next - lambda) < tol * Math.max(1, Math.abs(next)) && iter > 0) {
      lambda = next;
      break;
    }
    lambda = next;
  }
  const full = new Float64Array(nDof);
  for (let a = 0; a < free.length; a++) full[free[a]] = x[a];
  return {
    eigenvalue: lambda,
    omega: Math.sqrt(Math.max(0, lambda)),
    frequencyHz: Math.sqrt(Math.max(0, lambda)) / (2 * Math.PI),
    vector: full,
  };
}
// Linear buckling: smallest lambda with (K + lambda Kg) phi = 0, Kg built
// for unit compressive load pattern. Solved as generalized eigenproblem
// K phi = mu (-Kg) phi with mu = lambda via inverse iteration on K.
export function bucklingAnalysis(stiffness, geometric, bcs, options = {}) {
  const nDof = stiffness.nRows;
  const free = bcs ? bcs.freeDofs(nDof) : Array.from({ length: nDof }, (_, i) => i);
  const kFree = stiffness.submatrix(free);
  const gFree = geometric.submatrix(free);
  const n = free.length;
  const kFact = choleskyFactor(kFree.toDense());
  const tol = options.tol ?? 1e-10;
  let x = new Float64Array(n);
  for (let i = 0; i < n; i++) x[i] = Math.sin(((i + 1) * Math.PI) / (n + 1)) + 0.1;
  let lambda = Infinity;
  for (let iter = 0; iter < (options.maxIter ?? 1000); iter++) {
    const gx = gFree.matVec(x);
    const y = choleskySolve(kFact, scaleVec(-1, gx));
    const ky = kFree.matVec(y);
    const gy = gFree.matVec(y);
    const denom = dot(y, gy);
    const next = denom !== 0 ? -dot(y, ky) / denom : Infinity;
    const ny = Math.sqrt(Math.abs(dot(y, ky))) || 1;
    x = scaleVec(1 / ny, y);
    if (Math.abs(next - lambda) < tol * Math.max(1, Math.abs(next)) && iter > 0) {
      lambda = next;
      break;
    }
    lambda = next;
  }
  const full = new Float64Array(nDof);
  for (let a = 0; a < n; a++) full[free[a]] = x[a];
  return { loadFactor: lambda, mode: full };
}
// Rayleigh damping coefficients from two modal damping targets.
export function rayleighDamping(omega1, omega2, zeta1, zeta2 = zeta1) {
  const denom = omega2 * omega2 - omega1 * omega1;
  if (denom === 0) throw new Error('need distinct frequencies for Rayleigh damping');
  const alpha = (2 * omega1 * omega2 * (zeta1 * omega2 - zeta2 * omega1)) / denom;
  const beta = (2 * (zeta2 * omega2 - zeta1 * omega1)) / denom;
  return { alpha, beta };
}
// Newmark-beta transient integration (average acceleration by default).
export function newmarkTransient(stiffness, mass, bcs, options) {
  const dt = options.dt;
  const steps = options.steps;
  if (!(dt > 0) || !(steps > 0)) throw new Error('newmark needs dt>0 and steps>0');
  const beta = options.beta ?? 0.25;
  const gamma = options.gamma ?? 0.5;
  const alphaDamp = options.rayleighAlpha ?? 0;
  const betaDamp = options.rayleighBeta ?? 0;
  const nDof = stiffness.nRows;
  const free = bcs ? bcs.freeDofs(nDof) : Array.from({ length: nDof }, (_, i) => i);
  const kFree = stiffness.submatrix(free);
  const mFree = mass.submatrix(free);
  const n = free.length;
  const a0 = 1 / (beta * dt * dt);
  const a1 = gamma / (beta * dt);
  const a2 = 1 / (beta * dt);
  const a3 = 1 / (2 * beta) - 1;
  const a4 = gamma / beta - 1;
  const a5 = dt * (gamma / (2 * beta) - 1);
  const a6 = dt * (1 - gamma);
  const a7 = gamma * dt;
  const cFree = mFree.scale(alphaDamp).add(kFree.scale(betaDamp));
  const kHat = kFree.add(mFree.scale(a0)).add(cFree.scale(a1));
  const kHatFact = choleskyFactor(kHat.toDense());
  const forceAt = options.forceAt ?? (() => new Float64Array(nDof));
  const restrict = (full) => Float64Array.from(free.map((i) => full[i]));
  const expand = (red) => {
    const full = new Float64Array(nDof);
    for (let i = 0; i < n; i++) full[free[i]] = red[i];
    return full;
  };
  let u = options.u0 ? restrict(options.u0) : new Float64Array(n);
  let v = options.v0 ? restrict(options.v0) : new Float64Array(n);
  // Initial acceleration from equilibrium.
  const f0 = restrict(forceAt(0));
  const rhs0 = subVec(subVec(f0, cFree.matVec(v)), kFree.matVec(u));
  let acc = solveDense(mFree.toDense(), rhs0);
  const history = [{ t: 0, u: expand(u), v: expand(v), a: expand(acc) }];
  const recordEvery = options.recordEvery ?? 1;
  for (let step = 1; step <= steps; step++) {
    const t = step * dt;
    const f = restrict(forceAt(t));
    const mTerm = mFree.matVec(
      axpy(a3, acc, axpy(a2, v, scaleVec(a0, u))));
    const cTerm = cFree.matVec(
      axpy(a5, acc, axpy(a4, v, scaleVec(a1, u))));
    const rhs = axpy(1, cTerm, axpy(1, mTerm, f));
    const uNext = choleskySolve(kHatFact, rhs);
    const accNext = axpy(-a3, acc, axpy(-a2, v, scaleVec(a0, subVec(uNext, u))));
    const vNext = axpy(a7, accNext, axpy(a6, acc, v));
    u = uNext;
    v = vNext;
    acc = accNext;
    if (step % recordEvery === 0 || step === steps) {
      history.push({ t, u: expand(u), v: expand(v), a: expand(acc) });
    }
  }
  return { history, finalU: expand(u), finalV: expand(v), dt, steps };
}
// Modal superposition harmonic response at given frequencies.
export function harmonicResponse(modes, force, frequenciesHz, options = {}) {
  const zeta = options.dampingRatio ?? 0.01;
  const results = [];
  for (const freq of frequenciesHz) {
    const omega = 2 * Math.PI * freq;
    const uReal = new Float64Array(force.length);
    const uImag = new Float64Array(force.length);
    for (const mode of modes) {
      const phi = mode.vector;
      const modalForce = dot(phi, force);
      const denomReal = mode.eigenvalue - omega * omega;
      const denomImag = 2 * zeta * mode.omega * omega;
      const denom = denomReal * denomReal + denomImag * denomImag;
      if (denom === 0) continue;
      const coeffReal = (modalForce * denomReal) / denom;
      const coeffImag = (-modalForce * denomImag) / denom;
      for (let i = 0; i < force.length; i++) {
        uReal[i] += coeffReal * phi[i];
        uImag[i] += coeffImag * phi[i];
      }
    }
    const amplitude = new Float64Array(force.length);
    let maxAmplitude = 0;
    for (let i = 0; i < force.length; i++) {
      amplitude[i] = Math.hypot(uReal[i], uImag[i]);
      maxAmplitude = Math.max(maxAmplitude, amplitude[i]);
    }
    results.push({ frequencyHz: freq, uReal, uImag, amplitude, maxAmplitude });
  }
  return results;
}
// Static condensation of slave DOFs (dense, for substructuring).
export function staticCondensation(matrix, masterDofs) {
  const n = matrix.nRows;
  const master = [...masterDofs].sort((a, b) => a - b);
  const slave = [];
  for (let i = 0; i < n; i++) if (!master.includes(i)) slave.push(i);
  const k = matrix instanceof CSRMatrix ? matrix.toDense() : matrix;
  const sub = (rows, cols) => rows.map((i) => Float64Array.from(cols.map((j) => k[i][j])));
  const kmm = sub(master, master);
  const kms = sub(master, slave);
  const ksm = sub(slave, master);
  const kss = sub(slave, slave);
  const kssFact = luFactor(kss);
  const condensed = kmm.map((row) => Float64Array.from(row));
  for (let col = 0; col < master.length; col++) {
    const rhsCol = ksm.map((row) => row[col]);
    const solved = luSolve(kssFact, rhsCol);
    for (let row = 0; row < master.length; row++) {
      let s = 0;
      for (let j = 0; j < slave.length; j++) s += kms[row][j] * solved[j];
      condensed[row][col] -= s;
    }
  }
  return { condensed, master, slave };
}
export { orthonormalize };
