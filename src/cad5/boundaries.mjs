export const BoundaryType = Object.freeze({
  NO_SLIP: "no-slip",
  SLIP: "slip",
  INFLOW: "inflow",
  OUTFLOW: "outflow",
  PERIODIC: "periodic",
  LID: "lid",
  MOVING_WALL: "moving-wall",
});
export function normalizeBoundary(spec, fallbackType = "no-slip") {
  if (spec === undefined || spec === null) {
    return { type: fallbackType, u: 0, v: 0, profile: "uniform" };
  }
  if (typeof spec === "string") {
    return { type: spec, u: 0, v: 0, profile: "uniform" };
  }
  return {
    type: spec.type ?? fallbackType,
    u: spec.u ?? 0,
    v: spec.v ?? 0,
    profile: spec.profile ?? "uniform",
    amplitude: spec.amplitude,
    temperature: spec.temperature,
    dye: spec.dye,
  };
}
export class BoundaryConditions {
  constructor(options = {}) {
    this.left = normalizeBoundary(options.left, "no-slip");
    this.right = normalizeBoundary(options.right, "no-slip");
    this.bottom = normalizeBoundary(options.bottom, "no-slip");
    this.top = normalizeBoundary(options.top, "no-slip");
    this.validatePeriodicPairs();
  }
  validatePeriodicPairs() {
    const leftPeriodic = this.left.type === "periodic";
    const rightPeriodic = this.right.type === "periodic";
    if (leftPeriodic !== rightPeriodic) {
      throw new RangeError("left and right must both be periodic or both non-periodic");
    }
    const bottomPeriodic = this.bottom.type === "periodic";
    const topPeriodic = this.top.type === "periodic";
    if (bottomPeriodic !== topPeriodic) {
      throw new RangeError("bottom and top must both be periodic or both non-periodic");
    }
  }
  get periodicX() {
    return this.left.type === "periodic";
  }
  get periodicY() {
    return this.bottom.type === "periodic";
  }
  hasDirichletPressure() {
    const sides = [this.left, this.right, this.bottom, this.top];
    return sides.some((side) => side.type === "outflow");
  }
  inflowSpeed(side, coordinate, length) {
    const amplitude = side.amplitude ?? Math.sqrt(side.u * side.u + side.v * side.v);
    if (side.profile === "parabolic") {
      const s = coordinate / length;
      return 6 * amplitude * s * (1 - s);
    }
    if (side.profile === "sine") {
      return amplitude * Math.sin(Math.PI * coordinate / length);
    }
    if (side.profile === "plug-with-boundary-layer") {
      const s = coordinate / length;
      const edge = Math.min(s, 1 - s);
      const factor = Math.min(1, edge / 0.08);
      return amplitude * factor * factor * (3 - 2 * factor);
    }
    return amplitude;
  }
  apply(grid) {
    this.applyLeft(grid);
    this.applyRight(grid);
    this.applyBottom(grid);
    this.applyTop(grid);
    this.syncPeriodic(grid);
    grid.enforceSolidFaces();
  }
  applyLeft(grid) {
    const side = this.left;
    if (side.type === "periodic") {
      return;
    }
    for (let j = 0; j < grid.ny; j++) {
      const idx = grid.uIndex(0, j);
      if (side.type === "inflow") {
        const speed = this.inflowSpeed(side, grid.uFaceY(j), grid.ly);
        const direction = side.u === 0 && side.v === 0 ? 1 : Math.sign(side.u || 1);
        grid.u[idx] = direction * Math.abs(speed);
        if (side.profile === "uniform" && side.u !== 0) {
          grid.u[idx] = side.u;
        }
      } else if (side.type === "outflow") {
        grid.u[idx] = grid.u[grid.uIndex(1, j)];
      } else if (side.type === "moving-wall" || side.type === "lid") {
        grid.u[idx] = 0;
      } else {
        grid.u[idx] = 0;
      }
    }
  }
  applyRight(grid) {
    const side = this.right;
    if (side.type === "periodic") {
      return;
    }
    for (let j = 0; j < grid.ny; j++) {
      const idx = grid.uIndex(grid.nx, j);
      if (side.type === "inflow") {
        const speed = this.inflowSpeed(side, grid.uFaceY(j), grid.ly);
        grid.u[idx] = side.profile === "uniform" && side.u !== 0 ? side.u : -Math.abs(speed);
      } else if (side.type === "outflow") {
        grid.u[idx] = grid.u[grid.uIndex(grid.nx - 1, j)];
      } else {
        grid.u[idx] = 0;
      }
    }
  }
  applyBottom(grid) {
    const side = this.bottom;
    if (side.type === "periodic") {
      return;
    }
    for (let i = 0; i < grid.nx; i++) {
      const idx = grid.vIndex(i, 0);
      if (side.type === "inflow") {
        const speed = this.inflowSpeed(side, grid.vFaceX(i), grid.lx);
        grid.v[idx] = side.profile === "uniform" && side.v !== 0 ? side.v : Math.abs(speed);
      } else if (side.type === "outflow") {
        grid.v[idx] = grid.v[grid.vIndex(i, 1)];
      } else {
        grid.v[idx] = 0;
      }
    }
  }
  applyTop(grid) {
    const side = this.top;
    if (side.type === "periodic") {
      return;
    }
    for (let i = 0; i < grid.nx; i++) {
      const idx = grid.vIndex(i, grid.ny);
      if (side.type === "inflow") {
        const speed = this.inflowSpeed(side, grid.vFaceX(i), grid.lx);
        grid.v[idx] = side.profile === "uniform" && side.v !== 0 ? side.v : -Math.abs(speed);
      } else if (side.type === "outflow") {
        grid.v[idx] = grid.v[grid.vIndex(i, grid.ny - 1)];
      } else {
        grid.v[idx] = 0;
      }
    }
  }
  syncPeriodic(grid) {
    if (this.periodicX) {
      for (let j = 0; j < grid.ny; j++) {
        const value = grid.u[grid.uIndex(0, j)];
        grid.u[grid.uIndex(grid.nx, j)] = value;
      }
    }
    if (this.periodicY) {
      for (let i = 0; i < grid.nx; i++) {
        const value = grid.v[grid.vIndex(i, 0)];
        grid.v[grid.vIndex(i, grid.ny)] = value;
      }
    }
  }
  ghostU(grid, i, j) {
    if (j < 0) {
      if (this.periodicY) {
        return grid.u[grid.uIndex(i, grid.ny - 1)];
      }
      const wallU = this.bottom.type === "moving-wall" || this.bottom.type === "lid" ? this.bottom.u : 0;
      if (this.bottom.type === "slip" || this.bottom.type === "outflow") {
        return grid.u[grid.uIndex(i, 0)];
      }
      return 2 * wallU - grid.u[grid.uIndex(i, 0)];
    }
    if (j >= grid.ny) {
      if (this.periodicY) {
        return grid.u[grid.uIndex(i, 0)];
      }
      const wallU = this.top.type === "lid" || this.top.type === "moving-wall" ? this.top.u : 0;
      if (this.top.type === "slip" || this.top.type === "outflow") {
        return grid.u[grid.uIndex(i, grid.ny - 1)];
      }
      return 2 * wallU - grid.u[grid.uIndex(i, grid.ny - 1)];
    }
    if (i < 0) {
      if (this.periodicX) {
        return grid.u[grid.uIndex(grid.nx - 1, j)];
      }
      return grid.u[grid.uIndex(0, j)];
    }
    if (i > grid.nx) {
      if (this.periodicX) {
        return grid.u[grid.uIndex(1, j)];
      }
      return grid.u[grid.uIndex(grid.nx, j)];
    }
    return grid.u[grid.uIndex(i, j)];
  }
  ghostV(grid, i, j) {
    if (i < 0) {
      if (this.periodicX) {
        return grid.v[grid.vIndex(grid.nx - 1, j)];
      }
      const wallV = this.left.type === "moving-wall" ? this.left.v : 0;
      if (this.left.type === "slip" || this.left.type === "outflow" || this.left.type === "inflow") {
        return grid.v[grid.vIndex(0, j)];
      }
      return 2 * wallV - grid.v[grid.vIndex(0, j)];
    }
    if (i >= grid.nx) {
      if (this.periodicX) {
        return grid.v[grid.vIndex(0, j)];
      }
      const wallV = this.right.type === "moving-wall" ? this.right.v : 0;
      if (this.right.type === "slip" || this.right.type === "outflow" || this.right.type === "inflow") {
        return grid.v[grid.vIndex(grid.nx - 1, j)];
      }
      return 2 * wallV - grid.v[grid.vIndex(grid.nx - 1, j)];
    }
    if (j < 0) {
      if (this.periodicY) {
        return grid.v[grid.vIndex(i, grid.ny - 1)];
      }
      return grid.v[grid.vIndex(i, 0)];
    }
    if (j > grid.ny) {
      if (this.periodicY) {
        return grid.v[grid.vIndex(i, 1)];
      }
      return grid.v[grid.vIndex(i, grid.ny)];
    }
    return grid.v[grid.vIndex(i, j)];
  }
  applyScalarBoundaries(grid, field) {
    if (this.left.type === "inflow" && this.left.dye !== undefined) {
      for (let j = 0; j < grid.ny; j++) {
        field[grid.cellIndex(0, j)] = this.left.dye;
      }
    }
    if (this.right.type === "inflow" && this.right.dye !== undefined) {
      for (let j = 0; j < grid.ny; j++) {
        field[grid.cellIndex(grid.nx - 1, j)] = this.right.dye;
      }
    }
    if (this.bottom.type === "inflow" && this.bottom.dye !== undefined) {
      for (let i = 0; i < grid.nx; i++) {
        field[grid.cellIndex(i, 0)] = this.bottom.dye;
      }
    }
    if (this.top.type === "inflow" && this.top.dye !== undefined) {
      for (let i = 0; i < grid.nx; i++) {
        field[grid.cellIndex(i, grid.ny - 1)] = this.top.dye;
      }
    }
  }
  applyTemperatureBoundaries(grid) {
    const sides = [
      ["left", this.left],
      ["right", this.right],
      ["bottom", this.bottom],
      ["top", this.top],
    ];
    for (const [name, side] of sides) {
      if (side.temperature === undefined) {
        continue;
      }
      if (name === "left") {
        for (let j = 0; j < grid.ny; j++) {
          grid.temperature[grid.cellIndex(0, j)] = side.temperature;
        }
      }
      if (name === "right") {
        for (let j = 0; j < grid.ny; j++) {
          grid.temperature[grid.cellIndex(grid.nx - 1, j)] = side.temperature;
        }
      }
      if (name === "bottom") {
        for (let i = 0; i < grid.nx; i++) {
          grid.temperature[grid.cellIndex(i, 0)] = side.temperature;
        }
      }
      if (name === "top") {
        for (let i = 0; i < grid.nx; i++) {
          grid.temperature[grid.cellIndex(i, grid.ny - 1)] = side.temperature;
        }
      }
    }
  }
  netMassFlux(grid) {
    let flux = 0;
    for (let j = 0; j < grid.ny; j++) {
      flux += grid.u[grid.uIndex(grid.nx, j)] * grid.dy;
      flux -= grid.u[grid.uIndex(0, j)] * grid.dy;
    }
    for (let i = 0; i < grid.nx; i++) {
      flux += grid.v[grid.vIndex(i, grid.ny)] * grid.dx;
      flux -= grid.v[grid.vIndex(i, 0)] * grid.dx;
    }
    return flux;
  }
  inletFlowRate(grid) {
    let rate = 0;
    if (this.left.type === "inflow") {
      for (let j = 0; j < grid.ny; j++) {
        rate += grid.u[grid.uIndex(0, j)] * grid.dy;
      }
    }
    if (this.bottom.type === "inflow") {
      for (let i = 0; i < grid.nx; i++) {
        rate += grid.v[grid.vIndex(i, 0)] * grid.dx;
      }
    }
    return rate;
  }
  outletFlowRate(grid) {
    let rate = 0;
    if (this.right.type === "outflow") {
      for (let j = 0; j < grid.ny; j++) {
        rate += grid.u[grid.uIndex(grid.nx, j)] * grid.dy;
      }
    }
    if (this.top.type === "outflow") {
      for (let i = 0; i < grid.nx; i++) {
        rate += grid.v[grid.vIndex(i, grid.ny)] * grid.dx;
      }
    }
    return rate;
  }
  describe() {
    return {
      left: { ...this.left },
      right: { ...this.right },
      bottom: { ...this.bottom },
      top: { ...this.top },
      periodicX: this.periodicX,
      periodicY: this.periodicY,
    };
  }
}
export function cavityBoundaries(lidSpeed = 1) {
  return new BoundaryConditions({
    left: { type: "no-slip" },
    right: { type: "no-slip" },
    bottom: { type: "no-slip" },
    top: { type: "lid", u: lidSpeed },
  });
}
export function channelBoundaries(inflowSpeed = 1, profile = "parabolic") {
  return new BoundaryConditions({
    left: { type: "inflow", u: inflowSpeed, amplitude: inflowSpeed, profile },
    right: { type: "outflow" },
    bottom: { type: "no-slip" },
    top: { type: "no-slip" },
  });
}
export function periodicChannelBoundaries() {
  return new BoundaryConditions({
    left: { type: "periodic" },
    right: { type: "periodic" },
    bottom: { type: "no-slip" },
    top: { type: "no-slip" },
  });
}
export function windTunnelBoundaries(inflowSpeed = 1) {
  return new BoundaryConditions({
    left: { type: "inflow", u: inflowSpeed, amplitude: inflowSpeed, profile: "uniform" },
    right: { type: "outflow" },
    bottom: { type: "slip" },
    top: { type: "slip" },
  });
}
export function periodicBoundaries() {
  return new BoundaryConditions({
    left: { type: "periodic" },
    right: { type: "periodic" },
    bottom: { type: "periodic" },
    top: { type: "periodic" },
  });
}
export function rayleighBenardBoundaries(hotTemperature = 1, coldTemperature = 0) {
  return new BoundaryConditions({
    left: { type: "periodic" },
    right: { type: "periodic" },
    bottom: { type: "no-slip", temperature: hotTemperature },
    top: { type: "no-slip", temperature: coldTemperature },
  });
}
