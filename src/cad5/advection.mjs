import { clamp } from "./grid.mjs";
export function traceBack(grid, bc, x, y, dt, method = "rk2") {
  const periodicX = bc ? bc.periodicX : false;
  const periodicY = bc ? bc.periodicY : false;
  if (method === "euler") {
    const velocity = grid.sampleVelocity(x, y, periodicX, periodicY);
    return [x - dt * velocity[0], y - dt * velocity[1]];
  }
  if (method === "rk4") {
    const k1 = grid.sampleVelocity(x, y, periodicX, periodicY);
    const k2 = grid.sampleVelocity(x - 0.5 * dt * k1[0], y - 0.5 * dt * k1[1], periodicX, periodicY);
    const k3 = grid.sampleVelocity(x - 0.5 * dt * k2[0], y - 0.5 * dt * k2[1], periodicX, periodicY);
    const k4 = grid.sampleVelocity(x - dt * k3[0], y - dt * k3[1], periodicX, periodicY);
    const vx = (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]) / 6;
    const vy = (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]) / 6;
    return [x - dt * vx, y - dt * vy];
  }
  const first = grid.sampleVelocity(x, y, periodicX, periodicY);
  const midX = x - 0.5 * dt * first[0];
  const midY = y - 0.5 * dt * first[1];
  const second = grid.sampleVelocity(midX, midY, periodicX, periodicY);
  return [x - dt * second[0], y - dt * second[1]];
}
export function advectVelocitySemiLagrangian(grid, bc, dt, options = {}) {
  const traceMethod = options.traceMethod ?? "rk2";
  const periodicX = bc ? bc.periodicX : false;
  const periodicY = bc ? bc.periodicY : false;
  for (let j = 0; j < grid.ny; j++) {
    for (let i = 0; i <= grid.nx; i++) {
      const x = grid.uFaceX(i);
      const y = grid.uFaceY(j);
      const origin = traceBack(grid, bc, x, y, dt, traceMethod);
      grid.uNext[grid.uIndex(i, j)] = grid.sampleU(origin[0], origin[1], periodicX, periodicY);
    }
  }
  for (let j = 0; j <= grid.ny; j++) {
    for (let i = 0; i < grid.nx; i++) {
      const x = grid.vFaceX(i);
      const y = grid.vFaceY(j);
      const origin = traceBack(grid, bc, x, y, dt, traceMethod);
      grid.vNext[grid.vIndex(i, j)] = grid.sampleV(origin[0], origin[1], periodicX, periodicY);
    }
  }
  grid.swapVelocityBuffers();
  if (bc) {
    bc.apply(grid);
  }
}
function sampleUFromField(grid, field, x, y, periodicX, periodicY) {
  let px = x;
  let py = y;
  if (periodicX) {
    px = ((x % grid.lx) + grid.lx) % grid.lx;
  }
  if (periodicY) {
    py = ((y % grid.ly) + grid.ly) % grid.ly;
  }
  const gx = clamp(px / grid.dx, 0, grid.nx);
  const gy = clamp(py / grid.dy - 0.5, 0, grid.ny - 1);
  const i0 = Math.min(Math.floor(gx), grid.nx - 1);
  const j0 = Math.min(Math.floor(gy), Math.max(grid.ny - 2, 0));
  const tx = clamp(gx - i0, 0, 1);
  const ty = clamp(gy - j0, 0, 1);
  const a = field[grid.uIndex(i0, j0)];
  const b = field[grid.uIndex(i0 + 1, j0)];
  const c = field[grid.uIndex(i0, Math.min(j0 + 1, grid.ny - 1))];
  const d = field[grid.uIndex(i0 + 1, Math.min(j0 + 1, grid.ny - 1))];
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}
function sampleVFromField(grid, field, x, y, periodicX, periodicY) {
  let px = x;
  let py = y;
  if (periodicX) {
    px = ((x % grid.lx) + grid.lx) % grid.lx;
  }
  if (periodicY) {
    py = ((y % grid.ly) + grid.ly) % grid.ly;
  }
  const gx = clamp(px / grid.dx - 0.5, 0, grid.nx - 1);
  const gy = clamp(py / grid.dy, 0, grid.ny);
  const i0 = Math.min(Math.floor(gx), Math.max(grid.nx - 2, 0));
  const j0 = Math.min(Math.floor(gy), grid.ny - 1);
  const tx = clamp(gx - i0, 0, 1);
  const ty = clamp(gy - j0, 0, 1);
  const a = field[grid.vIndex(i0, j0)];
  const b = field[grid.vIndex(Math.min(i0 + 1, grid.nx - 1), j0)];
  const c = field[grid.vIndex(i0, j0 + 1)];
  const d = field[grid.vIndex(Math.min(i0 + 1, grid.nx - 1), j0 + 1)];
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}
export function advectVelocityMacCormack(grid, bc, dt, options = {}) {
  const traceMethod = options.traceMethod ?? "rk2";
  const periodicX = bc ? bc.periodicX : false;
  const periodicY = bc ? bc.periodicY : false;
  const uOld = Float64Array.from(grid.u);
  const vOld = Float64Array.from(grid.v);
  const uForward = new Float64Array(grid.uCount);
  const vForward = new Float64Array(grid.vCount);
  for (let j = 0; j < grid.ny; j++) {
    for (let i = 0; i <= grid.nx; i++) {
      const x = grid.uFaceX(i);
      const y = grid.uFaceY(j);
      const origin = traceBack(grid, bc, x, y, dt, traceMethod);
      uForward[grid.uIndex(i, j)] = sampleUFromField(grid, uOld, origin[0], origin[1], periodicX, periodicY);
    }
  }
  for (let j = 0; j <= grid.ny; j++) {
    for (let i = 0; i < grid.nx; i++) {
      const x = grid.vFaceX(i);
      const y = grid.vFaceY(j);
      const origin = traceBack(grid, bc, x, y, dt, traceMethod);
      vForward[grid.vIndex(i, j)] = sampleVFromField(grid, vOld, origin[0], origin[1], periodicX, periodicY);
    }
  }
  grid.u.set(uForward);
  grid.v.set(vForward);
  if (bc) {
    bc.apply(grid);
  }
  const uBackward = new Float64Array(grid.uCount);
  const vBackward = new Float64Array(grid.vCount);
  for (let j = 0; j < grid.ny; j++) {
    for (let i = 0; i <= grid.nx; i++) {
      const x = grid.uFaceX(i);
      const y = grid.uFaceY(j);
      const destination = traceBack(grid, bc, x, y, -dt, traceMethod);
      uBackward[grid.uIndex(i, j)] = sampleUFromField(grid, uForward, destination[0], destination[1], periodicX, periodicY);
    }
  }
  for (let j = 0; j <= grid.ny; j++) {
    for (let i = 0; i < grid.nx; i++) {
      const x = grid.vFaceX(i);
      const y = grid.vFaceY(j);
      const destination = traceBack(grid, bc, x, y, -dt, traceMethod);
      vBackward[grid.vIndex(i, j)] = sampleVFromField(grid, vForward, destination[0], destination[1], periodicX, periodicY);
    }
  }
  for (let j = 0; j < grid.ny; j++) {
    for (let i = 0; i <= grid.nx; i++) {
      const idx = grid.uIndex(i, j);
      const corrected = uForward[idx] + 0.5 * (uOld[idx] - uBackward[idx]);
      const origin = traceBack(grid, bc, grid.uFaceX(i), grid.uFaceY(j), dt, traceMethod);
      const lo = Math.min(
        sampleUFromField(grid, uOld, origin[0], origin[1], periodicX, periodicY),
        uOld[idx],
      );
      const hi = Math.max(
        sampleUFromField(grid, uOld, origin[0], origin[1], periodicX, periodicY),
        uOld[idx],
      );
      const globalLo = Math.min(lo, hi);
      const globalHi = Math.max(lo, hi);
      const limiterMargin = Math.abs(globalHi - globalLo) + 1e-12;
      grid.u[idx] = clamp(corrected, globalLo - limiterMargin, globalHi + limiterMargin);
    }
  }
  for (let j = 0; j <= grid.ny; j++) {
    for (let i = 0; i < grid.nx; i++) {
      const idx = grid.vIndex(i, j);
      const corrected = vForward[idx] + 0.5 * (vOld[idx] - vBackward[idx]);
      grid.v[idx] = corrected;
    }
  }
  if (bc) {
    bc.apply(grid);
  }
}
export function advectScalarSemiLagrangian(grid, bc, field, nextField, dt, options = {}) {
  const traceMethod = options.traceMethod ?? "rk2";
  for (let j = 0; j < grid.ny; j++) {
    for (let i = 0; i < grid.nx; i++) {
      const idx = grid.cellIndex(i, j);
      if (grid.solid[idx] === 1) {
        nextField[idx] = 0;
        continue;
      }
      const x = grid.cellCenterX(i);
      const y = grid.cellCenterY(j);
      const origin = traceBack(grid, bc, x, y, dt, traceMethod);
      nextField[idx] = grid.sampleCellField(field, origin[0], origin[1]);
    }
  }
}
export function advectScalarMacCormack(grid, bc, field, nextField, dt, options = {}) {
  const traceMethod = options.traceMethod ?? "rk2";
  const forward = new Float64Array(grid.cellCount);
  const backward = new Float64Array(grid.cellCount);
  advectScalarSemiLagrangian(grid, bc, field, forward, dt, { traceMethod });
  for (let j = 0; j < grid.ny; j++) {
    for (let i = 0; i < grid.nx; i++) {
      const idx = grid.cellIndex(i, j);
      if (grid.solid[idx] === 1) {
        backward[idx] = 0;
        continue;
      }
      const x = grid.cellCenterX(i);
      const y = grid.cellCenterY(j);
      const destination = traceBack(grid, bc, x, y, -dt, traceMethod);
      backward[idx] = grid.sampleCellField(forward, destination[0], destination[1]);
    }
  }
  let fieldMin = Number.POSITIVE_INFINITY;
  let fieldMax = Number.NEGATIVE_INFINITY;
  for (let k = 0; k < grid.cellCount; k++) {
    if (grid.solid[k] === 0) {
      fieldMin = Math.min(fieldMin, field[k]);
      fieldMax = Math.max(fieldMax, field[k]);
    }
  }
  for (let k = 0; k < grid.cellCount; k++) {
    if (grid.solid[k] === 1) {
      nextField[k] = 0;
    } else {
      const corrected = forward[k] + 0.5 * (field[k] - backward[k]);
      nextField[k] = clamp(corrected, fieldMin, fieldMax);
    }
  }
}
export function diffuseVelocity(grid, bc, dt, viscosity, eddyViscosityField = null) {
  if (viscosity === 0 && !eddyViscosityField) {
    return;
  }
  const uOld = Float64Array.from(grid.u);
  const vOld = Float64Array.from(grid.v);
  const invDx2 = 1 / (grid.dx * grid.dx);
  const invDy2 = 1 / (grid.dy * grid.dy);
  for (let j = 0; j < grid.ny; j++) {
    for (let i = 0; i <= grid.nx; i++) {
      const idx = grid.uIndex(i, j);
      const centre = uOld[idx];
      const left = i > 0 ? uOld[grid.uIndex(i - 1, j)] : (bc ? bc.ghostU(grid, -1, j) : centre);
      const right = i < grid.nx ? uOld[grid.uIndex(i + 1, j)] : (bc ? bc.ghostU(grid, grid.nx + 1, j) : centre);
      let bottom;
      let top;
      if (j > 0) {
        bottom = uOld[grid.uIndex(i, j - 1)];
      } else if (bc) {
        const saved = grid.u[idx];
        grid.u[idx] = centre;
        bottom = bc.ghostU(grid, i, -1);
        grid.u[idx] = saved;
      } else {
        bottom = centre;
      }
      if (j < grid.ny - 1) {
        top = uOld[grid.uIndex(i, j + 1)];
      } else if (bc) {
        const saved = grid.u[idx];
        grid.u[idx] = centre;
        top = bc.ghostU(grid, i, grid.ny);
        grid.u[idx] = saved;
      } else {
        top = centre;
      }
      let nu = viscosity;
      if (eddyViscosityField) {
        const ci = clamp(i, 0, grid.nx - 1);
        const leftCell = clamp(i - 1, 0, grid.nx - 1);
        nu += 0.5 * (eddyViscosityField[grid.cellIndex(ci, j)] + eddyViscosityField[grid.cellIndex(leftCell, j)]);
      }
      const laplacian = (left - 2 * centre + right) * invDx2 + (bottom - 2 * centre + top) * invDy2;
      grid.u[idx] = centre + dt * nu * laplacian;
    }
  }
  for (let j = 0; j <= grid.ny; j++) {
    for (let i = 0; i < grid.nx; i++) {
      const idx = grid.vIndex(i, j);
      const centre = vOld[idx];
      const bottom = j > 0 ? vOld[grid.vIndex(i, j - 1)] : (bc ? bc.ghostV(grid, i, -1) : centre);
      const top = j < grid.ny ? vOld[grid.vIndex(i, j + 1)] : (bc ? bc.ghostV(grid, i, grid.ny + 1) : centre);
      let left;
      let right;
      if (i > 0) {
        left = vOld[grid.vIndex(i - 1, j)];
      } else if (bc) {
        const saved = grid.v[idx];
        grid.v[idx] = centre;
        left = bc.ghostV(grid, -1, j);
        grid.v[idx] = saved;
      } else {
        left = centre;
      }
      if (i < grid.nx - 1) {
        right = vOld[grid.vIndex(i + 1, j)];
      } else if (bc) {
        const saved = grid.v[idx];
        grid.v[idx] = centre;
        right = bc.ghostV(grid, grid.nx, j);
        grid.v[idx] = saved;
      } else {
        right = centre;
      }
      let nu = viscosity;
      if (eddyViscosityField) {
        const cj = clamp(j, 0, grid.ny - 1);
        const bottomCell = clamp(j - 1, 0, grid.ny - 1);
        nu += 0.5 * (eddyViscosityField[grid.cellIndex(i, cj)] + eddyViscosityField[grid.cellIndex(i, bottomCell)]);
      }
      const laplacian = (left - 2 * centre + right) * invDx2 + (bottom - 2 * centre + top) * invDy2;
      grid.v[idx] = centre + dt * nu * laplacian;
    }
  }
  if (bc) {
    bc.apply(grid);
  }
}
export function diffuseScalar(grid, bc, field, nextField, dt, diffusivity) {
  if (diffusivity === 0) {
    nextField.set(field);
    return;
  }
  const invDx2 = 1 / (grid.dx * grid.dx);
  const invDy2 = 1 / (grid.dy * grid.dy);
  for (let j = 0; j < grid.ny; j++) {
    for (let i = 0; i < grid.nx; i++) {
      const idx = grid.cellIndex(i, j);
      if (grid.solid[idx] === 1) {
        nextField[idx] = 0;
        continue;
      }
      const centre = field[idx];
      let left = centre;
      let right = centre;
      let bottom = centre;
      let top = centre;
      if (i > 0 && grid.solid[grid.cellIndex(i - 1, j)] === 0) {
        left = field[grid.cellIndex(i - 1, j)];
      } else if (i === 0 && bc && bc.periodicX) {
        left = field[grid.cellIndex(grid.nx - 1, j)];
      }
      if (i < grid.nx - 1 && grid.solid[grid.cellIndex(i + 1, j)] === 0) {
        right = field[grid.cellIndex(i + 1, j)];
      } else if (i === grid.nx - 1 && bc && bc.periodicX) {
        right = field[grid.cellIndex(0, j)];
      }
      if (j > 0 && grid.solid[grid.cellIndex(i, j - 1)] === 0) {
        bottom = field[grid.cellIndex(i, j - 1)];
      } else if (j === 0 && bc && bc.periodicY) {
        bottom = field[grid.cellIndex(i, grid.ny - 1)];
      }
      if (j < grid.ny - 1 && grid.solid[grid.cellIndex(i, j + 1)] === 0) {
        top = field[grid.cellIndex(i, j + 1)];
      } else if (j === grid.ny - 1 && bc && bc.periodicY) {
        top = field[grid.cellIndex(i, 0)];
      }
      const laplacian = (left - 2 * centre + right) * invDx2 + (bottom - 2 * centre + top) * invDy2;
      nextField[idx] = centre + dt * diffusivity * laplacian;
    }
  }
}
export function scalarGradient(grid, field, i, j) {
  const leftI = Math.max(i - 1, 0);
  const rightI = Math.min(i + 1, grid.nx - 1);
  const bottomJ = Math.max(j - 1, 0);
  const topJ = Math.min(j + 1, grid.ny - 1);
  const gx = (field[grid.cellIndex(rightI, j)] - field[grid.cellIndex(leftI, j)]) / ((rightI - leftI) * grid.dx);
  const gy = (field[grid.cellIndex(i, topJ)] - field[grid.cellIndex(i, bottomJ)]) / ((topJ - bottomJ) * grid.dy);
  return [gx, gy];
}
export function decayScalar(grid, field, dt, rate) {
  const factor = Math.exp(-rate * dt);
  for (let k = 0; k < grid.cellCount; k++) {
    field[k] *= factor;
  }
  return factor;
}
export function clampScalar(grid, field, lo, hi) {
  for (let k = 0; k < grid.cellCount; k++) {
    field[k] = grid.solid[k] === 1 ? 0 : clamp(field[k], lo, hi);
  }
}
export function addScalarSource(grid, field, cx, cy, radius, rate, dt) {
  for (let j = 0; j < grid.ny; j++) {
    for (let i = 0; i < grid.nx; i++) {
      const idx = grid.cellIndex(i, j);
      if (grid.solid[idx] === 1) {
        continue;
      }
      const dx = grid.cellCenterX(i) - cx;
      const dy = grid.cellCenterY(j) - cy;
      const weight = Math.exp(-(dx * dx + dy * dy) / (radius * radius));
      field[idx] += rate * dt * weight;
    }
  }
}
