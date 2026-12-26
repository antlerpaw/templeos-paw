import { clamp } from "./grid.mjs";
export function fieldByName(grid, solver, name) {
  if (name === "pressure") {
    return grid.pressure;
  }
  if (name === "dye" || name === "smoke" || name === "scalar") {
    return grid.dye;
  }
  if (name === "temperature") {
    return grid.temperature;
  }
  if (name === "vorticity") {
    if (solver) {
      solver.computeVorticity();
    }
    return grid.vorticity;
  }
  if (name === "streamfunction") {
    if (solver) {
      solver.computeStreamfunction();
    }
    return grid.streamfunction;
  }
  if (name === "eddyViscosity") {
    return grid.eddyViscosity;
  }
  if (name === "sdf") {
    return grid.sdf;
  }
  if (name === "speed" || name === "u" || name === "v" || name === "divergence") {
    const out = new Float64Array(grid.cellCount);
    for (let j = 0; j < grid.ny; j++) {
      for (let i = 0; i < grid.nx; i++) {
        const idx = grid.cellIndex(i, j);
        if (name === "speed") {
          out[idx] = grid.centerSpeed(i, j);
        } else if (name === "u") {
          out[idx] = grid.centerU(i, j);
        } else if (name === "v") {
          out[idx] = grid.centerV(i, j);
        } else {
          out[idx] = grid.divergenceAt(i, j);
        }
      }
    }
    return out;
  }
  throw new RangeError("unknown field " + name);
}
export function exportCsv(grid, solver = null, options = {}) {
  const fields = options.fields ?? ["u", "v", "pressure", "vorticity", "dye", "temperature"];
  const arrays = fields.map((name) => fieldByName(grid, solver, name));
  const lines = [];
  lines.push(["x", "y", "i", "j", "solid", ...fields].join(","));
  for (let j = 0; j < grid.ny; j++) {
    for (let i = 0; i < grid.nx; i++) {
      const idx = grid.cellIndex(i, j);
      const row = [
        grid.cellCenterX(i).toPrecision(10),
        grid.cellCenterY(j).toPrecision(10),
        String(i),
        String(j),
        String(grid.solid[idx]),
      ];
      for (const array of arrays) {
        row.push(Number(array[idx]).toPrecision(10));
      }
      lines.push(row.join(","));
    }
  }
  return lines.join("\n") + "\n";
}
export function exportProfileCsv(profile, xKey = "y") {
  const lines = [xKey + ",u,v,pressure"];
  for (const point of profile) {
    lines.push([
      point[xKey].toPrecision(10),
      point.u.toPrecision(10),
      point.v.toPrecision(10),
      (point.pressure ?? 0).toPrecision(10),
    ].join(","));
  }
  return lines.join("\n") + "\n";
}
export function exportHistoryCsv(history) {
  const lines = ["time,step,dt,kineticEnergy,maxSpeed,maxAbsDivergence,drag,lift"];
  for (const entry of history) {
    lines.push([
      entry.time.toPrecision(10),
      String(entry.step),
      entry.dt.toPrecision(10),
      entry.kineticEnergy.toPrecision(10),
      entry.maxSpeed.toPrecision(10),
      entry.maxAbsDivergence.toPrecision(10),
      entry.drag.toPrecision(10),
      entry.lift.toPrecision(10),
    ].join(","));
  }
  return lines.join("\n") + "\n";
}
export function colormapJet(t) {
  const x = clamp(t, 0, 1);
  const r = clamp(1.5 - Math.abs(4 * x - 3), 0, 1);
  const g = clamp(1.5 - Math.abs(4 * x - 2), 0, 1);
  const b = clamp(1.5 - Math.abs(4 * x - 1), 0, 1);
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}
export function colormapViridis(t) {
  const x = clamp(t, 0, 1);
  const stops = [
    [68, 1, 84],
    [72, 35, 116],
    [64, 67, 135],
    [49, 104, 142],
    [38, 130, 142],
    [31, 158, 137],
    [53, 183, 121],
    [109, 205, 89],
    [180, 222, 44],
    [253, 231, 37],
  ];
  const scaled = x * (stops.length - 1);
  const index = Math.min(Math.floor(scaled), stops.length - 2);
  const fraction = scaled - index;
  const a = stops[index];
  const b = stops[index + 1];
  return [
    Math.round(a[0] + (b[0] - a[0]) * fraction),
    Math.round(a[1] + (b[1] - a[1]) * fraction),
    Math.round(a[2] + (b[2] - a[2]) * fraction),
  ];
}
export function colormapDiverging(t) {
  const x = clamp(t, 0, 1);
  if (x < 0.5) {
    const s = x * 2;
    return [Math.round(49 + (247 - 49) * s), Math.round(54 + (247 - 54) * s), Math.round(149 + (247 - 149) * s)];
  }
  const s = (x - 0.5) * 2;
  return [Math.round(247 + (165 - 247) * s), Math.round(247 + (0 - 247) * s), Math.round(247 + (38 - 247) * s)];
}
export function colormapGrayscale(t) {
  const value = Math.round(clamp(t, 0, 1) * 255);
  return [value, value, value];
}
export function getColormap(name) {
  if (name === "viridis") {
    return colormapViridis;
  }
  if (name === "diverging" || name === "coolwarm") {
    return colormapDiverging;
  }
  if (name === "grayscale" || name === "gray") {
    return colormapGrayscale;
  }
  return colormapJet;
}
export function fieldRange(grid, field, options = {}) {
  let minimum = Number.POSITIVE_INFINITY;
  let maximum = Number.NEGATIVE_INFINITY;
  for (let k = 0; k < grid.cellCount; k++) {
    if (grid.solid[k] === 0 && Number.isFinite(field[k])) {
      minimum = Math.min(minimum, field[k]);
      maximum = Math.max(maximum, field[k]);
    }
  }
  if (!Number.isFinite(minimum)) {
    minimum = 0;
    maximum = 1;
  }
  if (options.symmetric) {
    const bound = Math.max(Math.abs(minimum), Math.abs(maximum), 1e-12);
    minimum = -bound;
    maximum = bound;
  }
  if (options.min !== undefined) {
    minimum = options.min;
  }
  if (options.max !== undefined) {
    maximum = options.max;
  }
  if (maximum === minimum) {
    maximum = minimum + 1;
  }
  return { min: minimum, max: maximum };
}
export function exportPpm(grid, solver = null, options = {}) {
  const fieldName = options.field ?? "speed";
  const field = fieldByName(grid, solver, fieldName);
  const symmetric = options.symmetric ?? (fieldName === "vorticity" || fieldName === "pressure");
  const range = fieldRange(grid, field, { ...options, symmetric });
  const colormap = getColormap(options.colormap ?? (symmetric ? "diverging" : "viridis"));
  const lines = [];
  lines.push("P3");
  lines.push(grid.nx + " " + grid.ny);
  lines.push("255");
  for (let j = grid.ny - 1; j >= 0; j--) {
    const row = [];
    for (let i = 0; i < grid.nx; i++) {
      const idx = grid.cellIndex(i, j);
      if (grid.solid[idx] === 1) {
        row.push("40 40 40");
        continue;
      }
      const t = (field[idx] - range.min) / (range.max - range.min);
      const rgb = colormap(t);
      row.push(rgb[0] + " " + rgb[1] + " " + rgb[2]);
    }
    lines.push(row.join(" "));
  }
  return lines.join("\n") + "\n";
}
export function exportPgm(grid, solver = null, options = {}) {
  const field = fieldByName(grid, solver, options.field ?? "dye");
  const range = fieldRange(grid, field, options);
  const lines = ["P2", grid.nx + " " + grid.ny, "255"];
  for (let j = grid.ny - 1; j >= 0; j--) {
    const row = [];
    for (let i = 0; i < grid.nx; i++) {
      const idx = grid.cellIndex(i, j);
      if (grid.solid[idx] === 1) {
        row.push("0");
      } else {
        const t = clamp((field[idx] - range.min) / (range.max - range.min), 0, 1);
        row.push(String(Math.round(t * 255)));
      }
    }
    lines.push(row.join(" "));
  }
  return lines.join("\n") + "\n";
}
export function exportVtk(grid, solver = null, options = {}) {
  const title = options.title ?? "TempleOS-paw cad5 CFD";
  const fields = options.fields ?? ["pressure", "vorticity", "dye", "temperature"];
  const lines = [];
  lines.push("# vtk DataFile Version 3.0");
  lines.push(title);
  lines.push("ASCII");
  lines.push("DATASET STRUCTURED_POINTS");
  lines.push("DIMENSIONS " + grid.nx + " " + grid.ny + " 1");
  lines.push("ORIGIN " + grid.dx / 2 + " " + grid.dy / 2 + " 0");
  lines.push("SPACING " + grid.dx + " " + grid.dy + " 1");
  lines.push("POINT_DATA " + grid.cellCount);
  lines.push("VECTORS velocity float");
  for (let j = 0; j < grid.ny; j++) {
    for (let i = 0; i < grid.nx; i++) {
      lines.push(grid.centerU(i, j).toPrecision(8) + " " + grid.centerV(i, j).toPrecision(8) + " 0");
    }
  }
  for (const name of fields) {
    const field = fieldByName(grid, solver, name);
    lines.push("SCALARS " + name + " float 1");
    lines.push("LOOKUP_TABLE default");
    for (let j = 0; j < grid.ny; j++) {
      const row = [];
      for (let i = 0; i < grid.nx; i++) {
        const value = field[grid.cellIndex(i, j)];
        row.push(Number.isFinite(value) ? value.toPrecision(8) : "0");
      }
      lines.push(row.join(" "));
    }
  }
  lines.push("SCALARS solid float 1");
  lines.push("LOOKUP_TABLE default");
  for (let j = 0; j < grid.ny; j++) {
    const row = [];
    for (let i = 0; i < grid.nx; i++) {
      row.push(String(grid.solid[grid.cellIndex(i, j)]));
    }
    lines.push(row.join(" "));
  }
  return lines.join("\n") + "\n";
}
export function exportJson(grid, solver = null, options = {}) {
  const fields = options.fields ?? ["u", "v", "pressure"];
  const data = {
    nx: grid.nx,
    ny: grid.ny,
    lx: grid.lx,
    ly: grid.ly,
    dx: grid.dx,
    dy: grid.dy,
    time: grid.time,
    stepCount: grid.stepCount,
    solid: Array.from(grid.solid),
    fields: {},
  };
  for (const name of fields) {
    data.fields[name] = Array.from(fieldByName(grid, solver, name));
  }
  if (solver && options.diagnostics) {
    data.diagnostics = solver.diagnostics();
  }
  return JSON.stringify(data, null, options.pretty ? 2 : 0);
}
const ASCII_RAMP = " .:-=+*#%@";
export function asciiVisualization(grid, solver = null, options = {}) {
  const fieldName = options.field ?? "speed";
  const field = fieldByName(grid, solver, fieldName);
  const symmetric = options.symmetric ?? fieldName === "vorticity";
  const range = fieldRange(grid, field, { ...options, symmetric });
  const maxColumns = options.columns ?? grid.nx;
  const maxRows = options.rows ?? grid.ny;
  const columnStep = Math.max(1, Math.ceil(grid.nx / maxColumns));
  const rowStep = Math.max(1, Math.ceil(grid.ny / maxRows));
  const lines = [];
  if (options.header !== false) {
    lines.push(fieldName + " t=" + grid.time.toFixed(4) + " range=[" + range.min.toPrecision(4) + ", " + range.max.toPrecision(4) + "]");
  }
  for (let j = grid.ny - 1; j >= 0; j -= rowStep) {
    let line = "";
    for (let i = 0; i < grid.nx; i += columnStep) {
      const idx = grid.cellIndex(i, j);
      if (grid.solid[idx] === 1) {
        line += "#";
        continue;
      }
      const t = clamp((field[idx] - range.min) / (range.max - range.min), 0, 1);
      const rampIndex = Math.min(ASCII_RAMP.length - 1, Math.floor(t * ASCII_RAMP.length));
      line += ASCII_RAMP[rampIndex];
    }
    lines.push(line);
  }
  return lines.join("\n");
}
export function asciiVelocityArrows(grid, options = {}) {
  const columnStep = options.columnStep ?? Math.max(1, Math.floor(grid.nx / 32));
  const rowStep = options.rowStep ?? Math.max(1, Math.floor(grid.ny / 16));
  const lines = [];
  for (let j = grid.ny - 1; j >= 0; j -= rowStep) {
    let line = "";
    for (let i = 0; i < grid.nx; i += columnStep) {
      if (grid.isSolid(i, j)) {
        line += "#";
        continue;
      }
      const u = grid.centerU(i, j);
      const v = grid.centerV(i, j);
      const speed = Math.sqrt(u * u + v * v);
      if (speed < 1e-6) {
        line += ".";
        continue;
      }
      const angle = Math.atan2(v, u);
      const sector = Math.round(angle / (Math.PI / 4));
      const arrows = [">", "/", "^", "\\", "<", "/", "v", "\\"];
      const normalized = ((sector % 8) + 8) % 8;
      line += arrows[normalized];
    }
    lines.push(line);
  }
  return lines.join("\n");
}
export function contourLevels(field, grid, count = 8) {
  const range = fieldRange(grid, field);
  const levels = [];
  for (let k = 1; k < count; k++) {
    levels.push(range.min + (range.max - range.min) * k / count);
  }
  return levels;
}
export function marchingSquaresSegments(grid, field, level) {
  const segments = [];
  function interpolate(x1, y1, v1, x2, y2, v2) {
    const denom = v2 - v1;
    const t = denom === 0 ? 0.5 : (level - v1) / denom;
    return [x1 + (x2 - x1) * clamp(t, 0, 1), y1 + (y2 - y1) * clamp(t, 0, 1)];
  }
  for (let j = 0; j < grid.ny - 1; j++) {
    for (let i = 0; i < grid.nx - 1; i++) {
      const x0 = grid.cellCenterX(i);
      const x1 = grid.cellCenterX(i + 1);
      const y0 = grid.cellCenterY(j);
      const y1 = grid.cellCenterY(j + 1);
      const v00 = field[grid.cellIndex(i, j)];
      const v10 = field[grid.cellIndex(i + 1, j)];
      const v11 = field[grid.cellIndex(i + 1, j + 1)];
      const v01 = field[grid.cellIndex(i, j + 1)];
      const points = [];
      if ((v00 < level) !== (v10 < level)) {
        points.push(interpolate(x0, y0, v00, x1, y0, v10));
      }
      if ((v10 < level) !== (v11 < level)) {
        points.push(interpolate(x1, y0, v10, x1, y1, v11));
      }
      if ((v01 < level) !== (v11 < level)) {
        points.push(interpolate(x0, y1, v01, x1, y1, v11));
      }
      if ((v00 < level) !== (v01 < level)) {
        points.push(interpolate(x0, y0, v00, x0, y1, v01));
      }
      if (points.length === 2) {
        segments.push([points[0], points[1]]);
      } else if (points.length === 4) {
        segments.push([points[0], points[1]]);
        segments.push([points[2], points[3]]);
      }
    }
  }
  return segments;
}
export function exportSvgContours(grid, solver = null, options = {}) {
  const fieldName = options.field ?? "streamfunction";
  const field = fieldByName(grid, solver, fieldName);
  const width = options.width ?? 640;
  const height = options.height ?? Math.round(width * grid.ly / grid.lx);
  const levels = options.levels ?? contourLevels(field, grid, options.levelCount ?? 10);
  const lines = [];
  lines.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + " " + height + '">');
  lines.push('<rect width="100%" height="100%" fill="white"/>');
  for (const level of levels) {
    const segments = marchingSquaresSegments(grid, field, level);
    for (const segment of segments) {
      const x1 = segment[0][0] / grid.lx * width;
      const y1 = height - segment[0][1] / grid.ly * height;
      const x2 = segment[1][0] / grid.lx * width;
      const y2 = height - segment[1][1] / grid.ly * height;
      lines.push('<line x1="' + x1.toFixed(2) + '" y1="' + y1.toFixed(2) + '" x2="' + x2.toFixed(2) + '" y2="' + y2.toFixed(2) + '" stroke="#3366aa" stroke-width="1"/>');
    }
  }
  lines.push("</svg>");
  return lines.join("\n") + "\n";
}
