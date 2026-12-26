export function poissonCoefficients(grid) {
  return {
    ax: 1 / (grid.dx * grid.dx),
    ay: 1 / (grid.dy * grid.dy),
  };
}
export function neighbourKind(grid, bc, i, j, di, dj, mode) {
  const ni = i + di;
  const nj = j + dj;
  if (ni >= 0 && ni < grid.nx && nj >= 0 && nj < grid.ny) {
    if (grid.solid[grid.cellIndex(ni, nj)] === 1) {
      return { kind: "neumann", i: ni, j: nj };
    }
    return { kind: "fluid", i: ni, j: nj };
  }
  if (mode === "dirichlet") {
    return { kind: "dirichlet", i: ni, j: nj };
  }
  if (di < 0) {
    if (bc && bc.periodicX) {
      const wi = grid.nx - 1;
      return grid.solid[grid.cellIndex(wi, j)] ? { kind: "neumann", i: wi, j } : { kind: "fluid", i: wi, j };
    }
    if (bc && bc.left.type === "outflow") {
      return { kind: "dirichlet", i: ni, j: nj };
    }
    return { kind: "neumann", i: ni, j: nj };
  }
  if (di > 0) {
    if (bc && bc.periodicX) {
      const wi = 0;
      return grid.solid[grid.cellIndex(wi, j)] ? { kind: "neumann", i: wi, j } : { kind: "fluid", i: wi, j };
    }
    if (bc && bc.right.type === "outflow") {
      return { kind: "dirichlet", i: ni, j: nj };
    }
    return { kind: "neumann", i: ni, j: nj };
  }
  if (dj < 0) {
    if (bc && bc.periodicY) {
      const wj = grid.ny - 1;
      return grid.solid[grid.cellIndex(i, wj)] ? { kind: "neumann", i, j: wj } : { kind: "fluid", i, j: wj };
    }
    if (bc && bc.bottom.type === "outflow") {
      return { kind: "dirichlet", i: ni, j: nj };
    }
    return { kind: "neumann", i: ni, j: nj };
  }
  if (bc && bc.periodicY) {
    const wj = 0;
    return grid.solid[grid.cellIndex(i, wj)] ? { kind: "neumann", i, j: wj } : { kind: "fluid", i, j: wj };
  }
  if (bc && bc.top.type === "outflow") {
    return { kind: "dirichlet", i: ni, j: nj };
  }
  return { kind: "neumann", i: ni, j: nj };
}
export function hasDirichletBoundary(bc, mode) {
  if (mode === "dirichlet") {
    return true;
  }
  if (!bc) {
    return false;
  }
  return bc.hasDirichletPressure();
}
function boundaryFlags(bc, mode) {
  return {
    periodicX: Boolean(bc && bc.periodicX),
    periodicY: Boolean(bc && bc.periodicY),
    dirichletLeft: mode === "dirichlet" || Boolean(bc && bc.left.type === "outflow"),
    dirichletRight: mode === "dirichlet" || Boolean(bc && bc.right.type === "outflow"),
    dirichletBottom: mode === "dirichlet" || Boolean(bc && bc.bottom.type === "outflow"),
    dirichletTop: mode === "dirichlet" || Boolean(bc && bc.top.type === "outflow"),
  };
}
export function applyNegativeLaplacian(grid, bc, x, out, mode = "auto") {
  const ax = 1 / (grid.dx * grid.dx);
  const ay = 1 / (grid.dy * grid.dy);
  const flags = boundaryFlags(bc, mode);
  const nx = grid.nx;
  const ny = grid.ny;
  const solid = grid.solid;
  out.fill(0);
  for (let j = 0; j < ny; j++) {
    const row = j * nx;
    for (let i = 0; i < nx; i++) {
      const idx = row + i;
      if (solid[idx] === 1) {
        out[idx] = x[idx];
        continue;
      }
      let diag = 0;
      let sum = 0;
      if (i > 0) {
        if (solid[idx - 1] === 0) {
          diag += ax;
          sum += ax * x[idx - 1];
        }
      } else if (flags.periodicX) {
        if (solid[row + nx - 1] === 0) {
          diag += ax;
          sum += ax * x[row + nx - 1];
        }
      } else if (flags.dirichletLeft) {
        diag += 2 * ax;
      }
      if (i < nx - 1) {
        if (solid[idx + 1] === 0) {
          diag += ax;
          sum += ax * x[idx + 1];
        }
      } else if (flags.periodicX) {
        if (solid[row] === 0) {
          diag += ax;
          sum += ax * x[row];
        }
      } else if (flags.dirichletRight) {
        diag += 2 * ax;
      }
      if (j > 0) {
        if (solid[idx - nx] === 0) {
          diag += ay;
          sum += ay * x[idx - nx];
        }
      } else if (flags.periodicY) {
        const wrapped = (ny - 1) * nx + i;
        if (solid[wrapped] === 0) {
          diag += ay;
          sum += ay * x[wrapped];
        }
      } else if (flags.dirichletBottom) {
        diag += 2 * ay;
      }
      if (j < ny - 1) {
        if (solid[idx + nx] === 0) {
          diag += ay;
          sum += ay * x[idx + nx];
        }
      } else if (flags.periodicY) {
        if (solid[i] === 0) {
          diag += ay;
          sum += ay * x[i];
        }
      } else if (flags.dirichletTop) {
        diag += 2 * ay;
      }
      out[idx] = diag * x[idx] - sum;
    }
  }
  return out;
}
export function diagonalOfOperator(grid, bc, mode = "auto") {
  const ax = 1 / (grid.dx * grid.dx);
  const ay = 1 / (grid.dy * grid.dy);
  const flags = boundaryFlags(bc, mode);
  const diag = new Float64Array(grid.cellCount);
  for (let j = 0; j < grid.ny; j++) {
    for (let i = 0; i < grid.nx; i++) {
      const idx = grid.cellIndex(i, j);
      if (grid.solid[idx] === 1) {
        diag[idx] = 1;
        continue;
      }
      let value = 0;
      if (i > 0) {
        if (grid.solid[idx - 1] === 0) value += ax;
      } else if (flags.periodicX) {
        if (grid.solid[j * grid.nx + grid.nx - 1] === 0) value += ax;
      } else if (flags.dirichletLeft) {
        value += 2 * ax;
      }
      if (i < grid.nx - 1) {
        if (grid.solid[idx + 1] === 0) value += ax;
      } else if (flags.periodicX) {
        if (grid.solid[j * grid.nx] === 0) value += ax;
      } else if (flags.dirichletRight) {
        value += 2 * ax;
      }
      if (j > 0) {
        if (grid.solid[idx - grid.nx] === 0) value += ay;
      } else if (flags.periodicY) {
        if (grid.solid[(grid.ny - 1) * grid.nx + i] === 0) value += ay;
      } else if (flags.dirichletBottom) {
        value += 2 * ay;
      }
      if (j < grid.ny - 1) {
        if (grid.solid[idx + grid.nx] === 0) value += ay;
      } else if (flags.periodicY) {
        if (grid.solid[i] === 0) value += ay;
      } else if (flags.dirichletTop) {
        value += 2 * ay;
      }
      diag[idx] = value === 0 ? 1 : value;
    }
  }
  return diag;
}
export function dotProduct(a, b, solid) {
  let sum = 0;
  for (let k = 0; k < a.length; k++) {
    if (!solid || solid[k] === 0) {
      sum += a[k] * b[k];
    }
  }
  return sum;
}
export function vectorNorm(a, solid) {
  return Math.sqrt(dotProduct(a, a, solid));
}
export function subtractMean(grid, field) {
  let sum = 0;
  let count = 0;
  for (let k = 0; k < grid.cellCount; k++) {
    if (grid.solid[k] === 0) {
      sum += field[k];
      count++;
    }
  }
  if (count === 0) {
    return 0;
  }
  const mean = sum / count;
  for (let k = 0; k < grid.cellCount; k++) {
    if (grid.solid[k] === 0) {
      field[k] -= mean;
    }
  }
  return mean;
}
export function residualNorm(grid, bc, x, b, mode = "auto", scratch) {
  const axOut = scratch ?? new Float64Array(grid.cellCount);
  applyNegativeLaplacian(grid, bc, x, axOut, mode);
  let sum = 0;
  for (let k = 0; k < grid.cellCount; k++) {
    if (grid.solid[k] === 0) {
      const r = b[k] - axOut[k];
      sum += r * r;
    }
  }
  return Math.sqrt(sum);
}
function prepareRightHandSide(grid, bc, rhsLaplacian, mode) {
  const b = new Float64Array(grid.cellCount);
  for (let k = 0; k < grid.cellCount; k++) {
    b[k] = grid.solid[k] === 1 ? 0 : -rhsLaplacian[k];
  }
  if (!hasDirichletBoundary(bc, mode)) {
    subtractMean(grid, b);
  }
  return b;
}
function sweep(grid, bc, x, b, mode, omega, redBlackPass) {
  const ax = 1 / (grid.dx * grid.dx);
  const ay = 1 / (grid.dy * grid.dy);
  const flags = boundaryFlags(bc, mode);
  const nx = grid.nx;
  const ny = grid.ny;
  const solid = grid.solid;
  const source = redBlackPass === -1 ? Float64Array.from(x) : x;
  let maxChange = 0;
  for (let j = 0; j < ny; j++) {
    const row = j * nx;
    for (let i = 0; i < nx; i++) {
      if (redBlackPass >= 0 && ((i + j) % 2) !== redBlackPass) {
        continue;
      }
      const idx = row + i;
      if (solid[idx] === 1) {
        x[idx] = 0;
        continue;
      }
      let diag = 0;
      let sum = 0;
      if (i > 0) {
        if (solid[idx - 1] === 0) {
          diag += ax;
          sum += ax * source[idx - 1];
        }
      } else if (flags.periodicX) {
        if (solid[row + nx - 1] === 0) {
          diag += ax;
          sum += ax * source[row + nx - 1];
        }
      } else if (flags.dirichletLeft) {
        diag += 2 * ax;
      }
      if (i < nx - 1) {
        if (solid[idx + 1] === 0) {
          diag += ax;
          sum += ax * source[idx + 1];
        }
      } else if (flags.periodicX) {
        if (solid[row] === 0) {
          diag += ax;
          sum += ax * source[row];
        }
      } else if (flags.dirichletRight) {
        diag += 2 * ax;
      }
      if (j > 0) {
        if (solid[idx - nx] === 0) {
          diag += ay;
          sum += ay * source[idx - nx];
        }
      } else if (flags.periodicY) {
        const wrapped = (ny - 1) * nx + i;
        if (solid[wrapped] === 0) {
          diag += ay;
          sum += ay * source[wrapped];
        }
      } else if (flags.dirichletBottom) {
        diag += 2 * ay;
      }
      if (j < ny - 1) {
        if (solid[idx + nx] === 0) {
          diag += ay;
          sum += ay * source[idx + nx];
        }
      } else if (flags.periodicY) {
        if (solid[i] === 0) {
          diag += ay;
          sum += ay * source[i];
        }
      } else if (flags.dirichletTop) {
        diag += 2 * ay;
      }
      if (diag === 0) {
        continue;
      }
      const target = (b[idx] + sum) / diag;
      const updated = x[idx] + omega * (target - x[idx]);
      const change = Math.abs(updated - x[idx]);
      if (change > maxChange) {
        maxChange = change;
      }
      x[idx] = updated;
    }
  }
  return maxChange;
}
export function solveJacobi(grid, bc, rhsLaplacian, options = {}) {
  const x = options.out ?? grid.pressure;
  const mode = options.mode ?? "auto";
  const tolerance = options.tolerance ?? 1e-8;
  const maxIterations = options.maxIterations ?? 2000;
  const omega = options.omega ?? 0.8;
  const b = prepareRightHandSide(grid, bc, rhsLaplacian, mode);
  const bNorm = Math.max(vectorNorm(b, grid.solid), 1e-300);
  let iterations = 0;
  let residual = residualNorm(grid, bc, x, b, mode);
  while (iterations < maxIterations && residual / bNorm > tolerance) {
    sweep(grid, bc, x, b, mode, omega, -1);
    iterations++;
    if (iterations % 10 === 0 || iterations === maxIterations) {
      residual = residualNorm(grid, bc, x, b, mode);
    }
  }
  residual = residualNorm(grid, bc, x, b, mode);
  if (!hasDirichletBoundary(bc, mode)) {
    subtractMean(grid, x);
  }
  return { method: "jacobi", iterations, residual, relativeResidual: residual / bNorm, converged: residual / bNorm <= tolerance };
}
export function solveGaussSeidel(grid, bc, rhsLaplacian, options = {}) {
  const x = options.out ?? grid.pressure;
  const mode = options.mode ?? "auto";
  const tolerance = options.tolerance ?? 1e-8;
  const maxIterations = options.maxIterations ?? 2000;
  const omega = options.omega ?? 1;
  const redBlack = options.redBlack ?? true;
  const b = prepareRightHandSide(grid, bc, rhsLaplacian, mode);
  const bNorm = Math.max(vectorNorm(b, grid.solid), 1e-300);
  let iterations = 0;
  let residual = residualNorm(grid, bc, x, b, mode);
  while (iterations < maxIterations && residual / bNorm > tolerance) {
    if (redBlack) {
      sweep(grid, bc, x, b, mode, omega, 0);
      sweep(grid, bc, x, b, mode, omega, 1);
    } else {
      sweep(grid, bc, x, b, mode, omega, -2);
    }
    iterations++;
    if (iterations % 5 === 0 || iterations === maxIterations) {
      residual = residualNorm(grid, bc, x, b, mode);
    }
  }
  residual = residualNorm(grid, bc, x, b, mode);
  if (!hasDirichletBoundary(bc, mode)) {
    subtractMean(grid, x);
  }
  const name = omega !== 1 ? "sor" : "gauss-seidel";
  return { method: name, iterations, residual, relativeResidual: residual / bNorm, converged: residual / bNorm <= tolerance };
}
export function optimalSorOmega(nx, ny) {
  const rho = 0.5 * (Math.cos(Math.PI / (nx + 1)) + Math.cos(Math.PI / (ny + 1)));
  const omega = 2 / (1 + Math.sqrt(Math.max(0, 1 - rho * rho)));
  return Math.min(1.95, Math.max(1, omega));
}
export function solveSor(grid, bc, rhsLaplacian, options = {}) {
  const omega = options.omega ?? optimalSorOmega(grid.nx, grid.ny);
  return solveGaussSeidel(grid, bc, rhsLaplacian, { ...options, omega, redBlack: true });
}
export function solveConjugateGradient(grid, bc, rhsLaplacian, options = {}) {
  const x = options.out ?? grid.pressure;
  const mode = options.mode ?? "auto";
  const tolerance = options.tolerance ?? 1e-10;
  const maxIterations = options.maxIterations ?? 1000;
  const usePreconditioner = options.preconditioner !== "none";
  const b = prepareRightHandSide(grid, bc, rhsLaplacian, mode);
  const bNorm = Math.max(vectorNorm(b, grid.solid), 1e-300);
  const diag = diagonalOfOperator(grid, bc, mode);
  const r = new Float64Array(grid.cellCount);
  const z = new Float64Array(grid.cellCount);
  const p = new Float64Array(grid.cellCount);
  const ap = new Float64Array(grid.cellCount);
  applyNegativeLaplacian(grid, bc, x, ap, mode);
  for (let k = 0; k < grid.cellCount; k++) {
    r[k] = grid.solid[k] === 1 ? 0 : b[k] - ap[k];
    z[k] = usePreconditioner ? r[k] / diag[k] : r[k];
    p[k] = z[k];
  }
  let rz = dotProduct(r, z, grid.solid);
  let residual = vectorNorm(r, grid.solid);
  let iterations = 0;
  while (iterations < maxIterations && residual / bNorm > tolerance) {
    applyNegativeLaplacian(grid, bc, p, ap, mode);
    const pAp = dotProduct(p, ap, grid.solid);
    if (pAp <= 0 || !Number.isFinite(pAp)) {
      break;
    }
    const alpha = rz / pAp;
    for (let k = 0; k < grid.cellCount; k++) {
      if (grid.solid[k] === 0) {
        x[k] += alpha * p[k];
        r[k] -= alpha * ap[k];
      }
    }
    residual = vectorNorm(r, grid.solid);
    iterations++;
    if (residual / bNorm <= tolerance) {
      break;
    }
    for (let k = 0; k < grid.cellCount; k++) {
      z[k] = usePreconditioner && grid.solid[k] === 0 ? r[k] / diag[k] : r[k];
    }
    const rzNext = dotProduct(r, z, grid.solid);
    const beta = rz === 0 ? 0 : rzNext / rz;
    for (let k = 0; k < grid.cellCount; k++) {
      p[k] = grid.solid[k] === 1 ? 0 : z[k] + beta * p[k];
    }
    rz = rzNext;
  }
  if (!hasDirichletBoundary(bc, mode)) {
    subtractMean(grid, x);
  }
  residual = residualNorm(grid, bc, x, b, mode);
  return {
    method: usePreconditioner ? "pcg-jacobi" : "cg",
    iterations,
    residual,
    relativeResidual: residual / bNorm,
    converged: residual / bNorm <= Math.max(tolerance, 1e-12),
  };
}
class MultigridLevel {
  constructor(nx, ny, lx, ly, solid) {
    this.nx = nx;
    this.ny = ny;
    this.lx = lx;
    this.ly = ly;
    this.dx = lx / nx;
    this.dy = ly / ny;
    this.cellCount = nx * ny;
    this.solid = solid;
    this.x = new Float64Array(this.cellCount);
    this.b = new Float64Array(this.cellCount);
    this.r = new Float64Array(this.cellCount);
  }
  cellIndex(i, j) {
    return i + j * this.nx;
  }
}
function buildMultigridLevels(grid) {
  const levels = [new MultigridLevel(grid.nx, grid.ny, grid.lx, grid.ly, grid.solid)];
  while (true) {
    const fine = levels[levels.length - 1];
    if (fine.nx < 8 || fine.ny < 8 || fine.nx % 2 !== 0 || fine.ny % 2 !== 0) {
      break;
    }
    const cnx = fine.nx / 2;
    const cny = fine.ny / 2;
    const solid = new Uint8Array(cnx * cny);
    for (let j = 0; j < cny; j++) {
      for (let i = 0; i < cnx; i++) {
        let solidCount = 0;
        for (let dj = 0; dj < 2; dj++) {
          for (let di = 0; di < 2; di++) {
            solidCount += fine.solid[fine.cellIndex(2 * i + di, 2 * j + dj)];
          }
        }
        solid[i + j * cnx] = solidCount >= 3 ? 1 : 0;
      }
    }
    levels.push(new MultigridLevel(cnx, cny, grid.lx, grid.ly, solid));
  }
  return levels;
}
function levelNeighbour(level, bc, i, j, di, dj, mode) {
  const ni = i + di;
  const nj = j + dj;
  if (ni >= 0 && ni < level.nx && nj >= 0 && nj < level.ny) {
    return level.solid[level.cellIndex(ni, nj)] ? { kind: "neumann", i: ni, j: nj } : { kind: "fluid", i: ni, j: nj };
  }
  if (mode === "dirichlet") {
    return { kind: "dirichlet", i: ni, j: nj };
  }
  if (di !== 0 && bc && bc.periodicX) {
    const wi = di < 0 ? level.nx - 1 : 0;
    return level.solid[level.cellIndex(wi, j)] ? { kind: "neumann", i: wi, j } : { kind: "fluid", i: wi, j };
  }
  if (dj !== 0 && bc && bc.periodicY) {
    const wj = dj < 0 ? level.ny - 1 : 0;
    return level.solid[level.cellIndex(i, wj)] ? { kind: "neumann", i, j: wj } : { kind: "fluid", i, j: wj };
  }
  if (di < 0 && bc && bc.left.type === "outflow") {
    return { kind: "dirichlet", i: ni, j: nj };
  }
  if (di > 0 && bc && bc.right.type === "outflow") {
    return { kind: "dirichlet", i: ni, j: nj };
  }
  if (dj < 0 && bc && bc.bottom.type === "outflow") {
    return { kind: "dirichlet", i: ni, j: nj };
  }
  if (dj > 0 && bc && bc.top.type === "outflow") {
    return { kind: "dirichlet", i: ni, j: nj };
  }
  return { kind: "neumann", i: ni, j: nj };
}
function smoothLevel(level, bc, mode, sweeps) {
  const ax = 1 / (level.dx * level.dx);
  const ay = 1 / (level.dy * level.dy);
  for (let sweepIndex = 0; sweepIndex < sweeps; sweepIndex++) {
    for (let pass = 0; pass < 2; pass++) {
      for (let j = 0; j < level.ny; j++) {
        for (let i = 0; i < level.nx; i++) {
          if ((i + j) % 2 !== pass) {
            continue;
          }
          const idx = level.cellIndex(i, j);
          if (level.solid[idx] === 1) {
            level.x[idx] = 0;
            continue;
          }
          let diag = 0;
          let sum = 0;
          const directions = [[-1, 0, ax], [1, 0, ax], [0, -1, ay], [0, 1, ay]];
          for (const [di, dj, coeff] of directions) {
            const neighbour = levelNeighbour(level, bc, i, j, di, dj, mode);
            if (neighbour.kind === "fluid") {
              diag += coeff;
              sum += coeff * level.x[level.cellIndex(neighbour.i, neighbour.j)];
            } else if (neighbour.kind === "dirichlet") {
              diag += 2 * coeff;
            }
          }
          if (diag > 0) {
            level.x[idx] = (level.b[idx] + sum) / diag;
          }
        }
      }
    }
  }
}
function computeLevelResidual(level, bc, mode) {
  const ax = 1 / (level.dx * level.dx);
  const ay = 1 / (level.dy * level.dy);
  let sumSquares = 0;
  for (let j = 0; j < level.ny; j++) {
    for (let i = 0; i < level.nx; i++) {
      const idx = level.cellIndex(i, j);
      if (level.solid[idx] === 1) {
        level.r[idx] = 0;
        continue;
      }
      let diag = 0;
      let sum = 0;
      const directions = [[-1, 0, ax], [1, 0, ax], [0, -1, ay], [0, 1, ay]];
      for (const [di, dj, coeff] of directions) {
        const neighbour = levelNeighbour(level, bc, i, j, di, dj, mode);
        if (neighbour.kind === "fluid") {
          diag += coeff;
          sum += coeff * level.x[level.cellIndex(neighbour.i, neighbour.j)];
        } else if (neighbour.kind === "dirichlet") {
          diag += 2 * coeff;
        }
      }
      level.r[idx] = level.b[idx] - (diag * level.x[idx] - sum);
      sumSquares += level.r[idx] * level.r[idx];
    }
  }
  return Math.sqrt(sumSquares);
}
function restrictResidual(fine, coarse) {
  coarse.b.fill(0);
  coarse.x.fill(0);
  for (let j = 0; j < coarse.ny; j++) {
    for (let i = 0; i < coarse.nx; i++) {
      const cidx = coarse.cellIndex(i, j);
      if (coarse.solid[cidx] === 1) {
        continue;
      }
      let sum = 0;
      let count = 0;
      for (let dj = 0; dj < 2; dj++) {
        for (let di = 0; di < 2; di++) {
          const fidx = fine.cellIndex(2 * i + di, 2 * j + dj);
          if (fine.solid[fidx] === 0) {
            sum += fine.r[fidx];
            count++;
          }
        }
      }
      coarse.b[cidx] = count === 0 ? 0 : sum / count;
    }
  }
}
function prolongCorrection(coarse, fine) {
  for (let j = 0; j < fine.ny; j++) {
    for (let i = 0; i < fine.nx; i++) {
      const fidx = fine.cellIndex(i, j);
      if (fine.solid[fidx] === 1) {
        continue;
      }
      const gx = (i + 0.5) / 2 - 0.5;
      const gy = (j + 0.5) / 2 - 0.5;
      const i0 = Math.floor(gx);
      const j0 = Math.floor(gy);
      const tx = gx - i0;
      const ty = gy - j0;
      let value = 0;
      let weightSum = 0;
      for (let dj = 0; dj <= 1; dj++) {
        for (let di = 0; di <= 1; di++) {
          const ci = i0 + di;
          const cj = j0 + dj;
          const weight = (di === 0 ? 1 - tx : tx) * (dj === 0 ? 1 - ty : ty);
          if (ci >= 0 && ci < coarse.nx && cj >= 0 && cj < coarse.ny) {
            const cidx = coarse.cellIndex(ci, cj);
            if (coarse.solid[cidx] === 0) {
              value += weight * coarse.x[cidx];
              weightSum += weight;
            }
          }
        }
      }
      if (weightSum > 0) {
        fine.x[fidx] += value / weightSum;
      }
    }
  }
}
function vCycle(levels, levelIndex, bc, mode) {
  const level = levels[levelIndex];
  if (levelIndex === levels.length - 1) {
    smoothLevel(level, bc, mode, 60);
    return;
  }
  smoothLevel(level, bc, mode, 2);
  computeLevelResidual(level, bc, mode);
  const coarse = levels[levelIndex + 1];
  restrictResidual(level, coarse);
  vCycle(levels, levelIndex + 1, bc, mode);
  prolongCorrection(coarse, level);
  smoothLevel(level, bc, mode, 2);
}
export function solveMultigrid(grid, bc, rhsLaplacian, options = {}) {
  const x = options.out ?? grid.pressure;
  const mode = options.mode ?? "auto";
  const tolerance = options.tolerance ?? 1e-8;
  const maxCycles = options.maxIterations ?? 100;
  const b = prepareRightHandSide(grid, bc, rhsLaplacian, mode);
  const bNorm = Math.max(vectorNorm(b, grid.solid), 1e-300);
  const levels = buildMultigridLevels(grid);
  levels[0].x.set(x);
  levels[0].b.set(b);
  let cycles = 0;
  let residual = computeLevelResidual(levels[0], bc, mode);
  while (cycles < maxCycles && residual / bNorm > tolerance) {
    vCycle(levels, 0, bc, mode);
    cycles++;
    residual = computeLevelResidual(levels[0], bc, mode);
  }
  x.set(levels[0].x);
  if (!hasDirichletBoundary(bc, mode)) {
    subtractMean(grid, x);
  }
  residual = residualNorm(grid, bc, x, b, mode);
  return {
    method: "multigrid",
    iterations: cycles,
    levels: levels.length,
    residual,
    relativeResidual: residual / bNorm,
    converged: residual / bNorm <= tolerance,
  };
}
export function solvePoisson(grid, bc, rhsLaplacian, options = {}) {
  const method = options.method ?? "cg";
  if (method === "jacobi") {
    return solveJacobi(grid, bc, rhsLaplacian, options);
  }
  if (method === "gauss-seidel" || method === "gs") {
    return solveGaussSeidel(grid, bc, rhsLaplacian, options);
  }
  if (method === "sor") {
    return solveSor(grid, bc, rhsLaplacian, options);
  }
  if (method === "multigrid" || method === "mg") {
    return solveMultigrid(grid, bc, rhsLaplacian, options);
  }
  if (method === "cg" || method === "pcg") {
    return solveConjugateGradient(grid, bc, rhsLaplacian, options);
  }
  throw new RangeError("unknown Poisson method " + method);
}
export function manufacturedPoissonRhs(grid, mode = "dirichlet") {
  const rhs = new Float64Array(grid.cellCount);
  const exact = new Float64Array(grid.cellCount);
  const kx = Math.PI / grid.lx;
  const ky = Math.PI / grid.ly;
  for (let j = 0; j < grid.ny; j++) {
    for (let i = 0; i < grid.nx; i++) {
      const x = grid.cellCenterX(i);
      const y = grid.cellCenterY(j);
      const idx = grid.cellIndex(i, j);
      exact[idx] = Math.sin(kx * x) * Math.sin(ky * y);
      rhs[idx] = -(kx * kx + ky * ky) * exact[idx];
    }
  }
  return { rhs, exact, mode };
}
export function poissonError(grid, computed, exact) {
  let sum = 0;
  let maximum = 0;
  let count = 0;
  for (let k = 0; k < grid.cellCount; k++) {
    if (grid.solid[k] === 0) {
      const error = computed[k] - exact[k];
      sum += error * error;
      maximum = Math.max(maximum, Math.abs(error));
      count++;
    }
  }
  return {
    rms: count === 0 ? 0 : Math.sqrt(sum / count),
    max: maximum,
    count,
  };
}
