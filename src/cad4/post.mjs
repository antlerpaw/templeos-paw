// Stress recovery, von Mises, error estimation and VTK/JSON/CSV export.
import { dot, jacobiEigen, matVec, norm, zeroMatrix } from './linalg.mjs';
import {
  beam2dForces, beam3dForces, cstStress, elementMaterial, hexStressAt,
  quadStressAt, tetStress, trussStress,
} from './elements.mjs';
import { elementDofs } from './assembly.mjs';
import { boundaryEdges, elementMeasure } from './mesh.mjs';

// Principal stresses for plane stress state [sxx, syy, txy].
export function principalStresses2d(stress) {
  const [sxx, syy, txy] = stress;
  const avg = 0.5 * (sxx + syy);
  const radius = Math.hypot(0.5 * (sxx - syy), txy);
  return {
    s1: avg + radius,
    s2: avg - radius,
    angle: 0.5 * Math.atan2(2 * txy, sxx - syy),
    maxShear: radius,
  };
}
// Principal stresses for 3D Voigt state [xx,yy,zz,xy,yz,zx].
export function principalStresses3d(stress) {
  const m = zeroMatrix(3);
  m[0][0] = stress[0];
  m[1][1] = stress[1];
  m[2][2] = stress[2];
  m[0][1] = stress[3];
  m[1][0] = stress[3];
  m[1][2] = stress[4];
  m[2][1] = stress[4];
  m[0][2] = stress[5];
  m[2][0] = stress[5];
  const eig = jacobiEigen(m);
  const sorted = [...eig.values].sort((a, b) => b - a);
  return { s1: sorted[0], s2: sorted[1], s3: sorted[2] };
}
export function vonMises2d(stress) {
  const [sxx, syy, txy] = stress;
  return Math.sqrt(sxx * sxx - sxx * syy + syy * syy + 3 * txy * txy);
}
export function vonMises3d(stress) {
  const [sxx, syy, szz, txy, tyz, tzx] = stress;
  const a = (sxx - syy) ** 2 + (syy - szz) ** 2 + (szz - sxx) ** 2;
  const b = 6 * (txy * txy + tyz * tyz + tzx * tzx);
  return Math.sqrt(0.5 * (a + b));
}
export function tresca2d(stress) {
  const p = principalStresses2d(stress);
  return Math.max(Math.abs(p.s1 - p.s2), Math.abs(p.s1), Math.abs(p.s2));
}
export function strainEnergyDensity(stress, strain) {
  return 0.5 * dot(stress, strain);
}
// Element stress recovery for every supported type.
export function elementStress(mesh, el, u, options = {}) {
  const material = elementMaterial(el, options.material);
  const dofsPerNode = options.dofsPerNode;
  const p = mesh.elementCoords(el);
  const ue = Float64Array.from(elementDofs(el, dofsPerNode).map((d) => u[d]));
  switch (el.type) {
    case 'tri3': {
      const { stress, strain } = cstStress(p, ue, material, options.model);
      return {
        stress, strain, vonMises: vonMises2d(stress),
        principal: principalStresses2d(stress),
      };
    }
    case 'quad4': {
      const { stress, strain } = quadStressAt(p, ue, material, 0, 0, options.model);
      return {
        stress, strain, vonMises: vonMises2d(stress),
        principal: principalStresses2d(stress),
      };
    }
    case 'tet4': {
      const { stress, strain } = tetStress(p, ue, material);
      return {
        stress, strain, vonMises: vonMises3d(stress),
        principal: principalStresses3d(stress),
      };
    }
    case 'hex8': {
      const { stress, strain } = hexStressAt(p, ue, material);
      return {
        stress, strain, vonMises: vonMises3d(stress),
        principal: principalStresses3d(stress),
      };
    }
    case 'truss2d':
    case 'truss3d': {
      const r = trussStress(p, ue, material);
      return {
        stress: Float64Array.from([r.stress]),
        strain: Float64Array.from([r.strain]),
        vonMises: Math.abs(r.stress),
        axialForce: r.stress * (el.area ?? options.section?.area ?? 0),
      };
    }
    case 'beam2d': {
      const section = el.section ?? options.section;
      const r = beam2dForces(p, ue, material, section);
      return {
        stress: Float64Array.from([r.maxStress]),
        strain: Float64Array.from([r.maxStress / material.E]),
        vonMises: r.maxStress,
        beam: r,
      };
    }
    case 'beam3d': {
      const section = el.section ?? options.section;
      const r = beam3dForces(p, ue, material, section, el.upHint);
      return {
        stress: Float64Array.from([r.maxStress]),
        strain: Float64Array.from([r.maxStress / material.E]),
        vonMises: r.maxStress,
        beam: r,
      };
    }
    default:
      throw new Error(`no stress recovery for ${el.type}`);
  }
}
export function recoverElementStresses(mesh, u, options = {}) {
  return mesh.elements.map((el) => ({
    elementId: el.id,
    type: el.type,
    ...elementStress(mesh, el, u, options),
  }));
}
export function stressSummary(elementResults, material = null) {
  let maxVm = 0;
  let maxElement = -1;
  let sum = 0;
  for (const r of elementResults) {
    sum += r.vonMises;
    if (r.vonMises > maxVm) {
      maxVm = r.vonMises;
      maxElement = r.elementId;
    }
  }
  const summary = {
    maxVonMises: maxVm,
    maxElement,
    meanVonMises: elementResults.length ? sum / elementResults.length : 0,
  };
  if (material) {
    summary.safetyFactor = material.safetyFactor(maxVm);
    summary.utilization = material.utilization(maxVm);
  }
  return summary;
}
// Area/volume-weighted nodal averaging of element von Mises stress.
export function nodalAveragedVonMises(mesh, elementResults) {
  const sums = new Float64Array(mesh.nodes.length);
  const weights = new Float64Array(mesh.nodes.length);
  for (const el of mesh.elements) {
    const measure = elementMeasure(mesh, el);
    const vm = elementResults[el.id].vonMises;
    for (const node of el.nodes) {
      sums[node] += vm * measure;
      weights[node] += measure;
    }
  }
  const out = new Float64Array(mesh.nodes.length);
  for (let i = 0; i < out.length; i++) {
    out[i] = weights[i] > 0 ? sums[i] / weights[i] : 0;
  }
  return out;
}
// Nodal averaging of full stress tensor components.
export function nodalAveragedStress(mesh, elementResults) {
  const nComp = elementResults[0]?.stress.length ?? 0;
  const sums = Array.from({ length: mesh.nodes.length }, () => new Float64Array(nComp));
  const weights = new Float64Array(mesh.nodes.length);
  for (const el of mesh.elements) {
    const measure = elementMeasure(mesh, el);
    const stress = elementResults[el.id].stress;
    for (const node of el.nodes) {
      for (let c = 0; c < nComp; c++) sums[node][c] += stress[c] * measure;
      weights[node] += measure;
    }
  }
  return sums.map((s, i) => {
    const out = new Float64Array(nComp);
    for (let c = 0; c < nComp; c++) out[c] = weights[i] > 0 ? s[c] / weights[i] : 0;
    return out;
  });
}
// Zienkiewicz-Zhu style error indicator: difference between element stress
// and nodal-averaged (recovered) stress, integrated per element.
export function zzErrorIndicators(mesh, elementResults) {
  const recovered = nodalAveragedStress(mesh, elementResults);
  const indicators = new Float64Array(mesh.elements.length);
  let total = 0;
  for (const el of mesh.elements) {
    const stress = elementResults[el.id].stress;
    const avg = new Float64Array(stress.length);
    for (const node of el.nodes) {
      for (let c = 0; c < stress.length; c++) avg[c] += recovered[node][c] / el.nodes.length;
    }
    let diff2 = 0;
    for (let c = 0; c < stress.length; c++) diff2 += (stress[c] - avg[c]) ** 2;
    const measure = elementMeasure(mesh, el);
    indicators[el.id] = Math.sqrt(diff2 * measure);
    total += indicators[el.id] ** 2;
  }
  return { indicators, totalError: Math.sqrt(total) };
}
// Relative energy-norm error estimate against recovered stress field.
export function relativeErrorEstimate(mesh, elementResults, material) {
  const { totalError } = zzErrorIndicators(mesh, elementResults);
  let energy = 0;
  for (const el of mesh.elements) {
    const r = elementResults[el.id];
    energy += strainEnergyDensity(r.stress, r.strain) * elementMeasure(mesh, el)
      * (el.thickness ?? 1);
  }
  const scale = Math.sqrt(Math.max(energy, 0)) * Math.sqrt(material.E);
  return {
    absolute: totalError,
    relative: scale > 0 ? totalError / scale : 0,
    strainEnergy: energy,
  };
}
// Deformed node coordinates for visualization.
export function deformedCoords(mesh, u, dofsPerNode, scaleFactor = 1) {
  return mesh.nodes.map((n) => {
    const dx = dofsPerNode >= 1 ? u[n.id * dofsPerNode] : 0;
    const dy = dofsPerNode >= 2 ? u[n.id * dofsPerNode + 1] : 0;
    const dz = dofsPerNode >= 3 && mesh.elements[0]?.type !== 'beam2d'
      ? u[n.id * dofsPerNode + 2]
      : 0;
    return [n.x + scaleFactor * dx, n.y + scaleFactor * dy, n.z + scaleFactor * dz];
  });
}
export function autoDeformationScale(mesh, u, dofsPerNode, fraction = 0.1) {
  const bbox = mesh.boundingBox();
  const size = Math.max(...bbox.size, 1e-12);
  let maxDisp = 0;
  for (let i = 0; i < mesh.nodes.length; i++) {
    let s = 0;
    for (let a = 0; a < Math.min(dofsPerNode, 3); a++) {
      s += u[i * dofsPerNode + a] ** 2;
    }
    maxDisp = Math.max(maxDisp, Math.sqrt(s));
  }
  if (maxDisp === 0) return 1;
  return (fraction * size) / maxDisp;
}
// ---------- export ----------
const VTK_CELL_TYPE = {
  truss2d: 3, truss3d: 3, beam2d: 3, beam3d: 3, rod: 3,
  tri3: 5, quad4: 9, tet4: 10, hex8: 12,
};
export function exportVTK(mesh, options = {}) {
  const lines = [];
  lines.push('# vtk DataFile Version 3.0');
  lines.push(options.title ?? `CAD4 ${mesh.name}`);
  lines.push('ASCII');
  lines.push('DATASET UNSTRUCTURED_GRID');
  lines.push(`POINTS ${mesh.nodes.length} double`);
  const coords = options.deformedCoords
    ?? mesh.nodes.map((n) => [n.x, n.y, n.z]);
  for (const c of coords) lines.push(`${c[0]} ${c[1]} ${c[2]}`);
  let cellSize = 0;
  for (const el of mesh.elements) cellSize += el.nodes.length + 1;
  lines.push(`CELLS ${mesh.elements.length} ${cellSize}`);
  for (const el of mesh.elements) {
    lines.push(`${el.nodes.length} ${el.nodes.join(' ')}`);
  }
  lines.push(`CELL_TYPES ${mesh.elements.length}`);
  for (const el of mesh.elements) lines.push(String(VTK_CELL_TYPE[el.type]));
  const pointData = options.pointData ?? {};
  const pointKeys = Object.keys(pointData);
  if (pointKeys.length) {
    lines.push(`POINT_DATA ${mesh.nodes.length}`);
    for (const key of pointKeys) {
      const data = pointData[key];
      if (Array.isArray(data[0]) || data[0] instanceof Float64Array) {
        lines.push(`VECTORS ${key} double`);
        for (const v of data) lines.push(`${v[0] ?? 0} ${v[1] ?? 0} ${v[2] ?? 0}`);
      } else {
        lines.push(`SCALARS ${key} double`);
        lines.push('LOOKUP_TABLE default');
        for (const v of data) lines.push(String(v));
      }
    }
  }
  const cellData = options.cellData ?? {};
  const cellKeys = Object.keys(cellData);
  if (cellKeys.length) {
    lines.push(`CELL_DATA ${mesh.elements.length}`);
    for (const key of cellKeys) {
      lines.push(`SCALARS ${key} double`);
      lines.push('LOOKUP_TABLE default');
      for (const v of cellData[key]) lines.push(String(v));
    }
  }
  return lines.join('\n') + '\n';
}
export function exportJSON(mesh, options = {}) {
  const obj = {
    format: 'cad4-json-1',
    mesh: mesh.toJSON(),
    results: {},
  };
  if (options.displacements) {
    obj.results.displacements = Array.from(options.displacements);
    obj.results.dofsPerNode = options.dofsPerNode;
  }
  if (options.temperatures) {
    obj.results.temperatures = Array.from(options.temperatures);
  }
  if (options.elementResults) {
    obj.results.elements = options.elementResults.map((r) => ({
      elementId: r.elementId,
      type: r.type,
      stress: Array.from(r.stress),
      strain: Array.from(r.strain),
      vonMises: r.vonMises,
    }));
  }
  if (options.summary) obj.results.summary = options.summary;
  return JSON.stringify(obj, null, options.indent ?? 2);
}
export function exportNodesCSV(mesh, options = {}) {
  const rows = ['id,x,y,z'];
  for (const n of mesh.nodes) rows.push(`${n.id},${n.x},${n.y},${n.z}`);
  if (options.displacements) {
    const dpn = options.dofsPerNode;
    rows[0] = 'id,x,y,z,ux,uy,uz';
    for (let i = 1; i < rows.length; i++) {
      const node = i - 1;
      const ux = options.displacements[node * dpn] ?? 0;
      const uy = dpn > 1 ? options.displacements[node * dpn + 1] : 0;
      const uz = dpn > 2 ? options.displacements[node * dpn + 2] : 0;
      rows[i] += `,${ux},${uy},${uz}`;
    }
  }
  return rows.join('\n') + '\n';
}
export function exportElementsCSV(mesh, elementResults = null) {
  const header = elementResults
    ? 'id,type,nodes,vonMises'
    : 'id,type,nodes';
  const rows = [header];
  for (const el of mesh.elements) {
    let row = `${el.id},${el.type},"${el.nodes.join(' ')}"`;
    if (elementResults) row += `,${elementResults[el.id].vonMises}`;
    rows.push(row);
  }
  return rows.join('\n') + '\n';
}
// SVG contour-ish plot of a 2D mesh colored by nodal scalar (blue->red).
export function exportSVG(mesh, nodalValues, options = {}) {
  const width = options.width ?? 800;
  const height = options.height ?? 600;
  const bbox = mesh.boundingBox();
  const sx = bbox.size[0] || 1;
  const sy = bbox.size[1] || 1;
  const scale = Math.min((width - 40) / sx, (height - 40) / sy);
  const px = (x) => 20 + (x - bbox.min[0]) * scale;
  const py = (y) => height - 20 - (y - bbox.min[1]) * scale;
  let vMin = Infinity;
  let vMax = -Infinity;
  for (const v of nodalValues) {
    vMin = Math.min(vMin, v);
    vMax = Math.max(vMax, v);
  }
  const color = (v) => {
    const t = vMax > vMin ? (v - vMin) / (vMax - vMin) : 0;
    const r = Math.round(255 * t);
    const b = Math.round(255 * (1 - t));
    return `rgb(${r},60,${b})`;
  };
  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">`);
  parts.push(`<rect width="100%" height="100%" fill="white"/>`);
  for (const el of mesh.elements) {
    if (el.type !== 'tri3' && el.type !== 'quad4') continue;
    const pts = el.nodes
      .map((id) => `${px(mesh.nodes[id].x)},${py(mesh.nodes[id].y)}`)
      .join(' ');
    const avg = el.nodes.reduce((s, id) => s + nodalValues[id], 0) / el.nodes.length;
    parts.push(`<polygon points="${pts}" fill="${color(avg)}" stroke="#333" stroke-width="0.3"/>`);
  }
  for (const edge of boundaryEdges(mesh)) {
    const a = mesh.nodes[edge.a];
    const b = mesh.nodes[edge.b];
    parts.push(`<line x1="${px(a.x)}" y1="${py(a.y)}" x2="${px(b.x)}" y2="${py(b.y)}" stroke="black" stroke-width="1"/>`);
  }
  parts.push(`<text x="20" y="18" font-family="monospace" font-size="12">`
    + `${options.title ?? mesh.name} min=${vMin.toExponential(3)} max=${vMax.toExponential(3)}</text>`);
  parts.push('</svg>');
  return parts.join('\n');
}
// Probe displacement/stress at nearest node to a point.
export function probeNode(mesh, u, dofsPerNode, point) {
  const node = mesh.nearestNode(point[0], point[1] ?? 0, point[2] ?? 0);
  const values = [];
  for (let a = 0; a < dofsPerNode; a++) values.push(u[node * dofsPerNode + a]);
  return { node, coords: mesh.coords(node), values };
}
// Line plot data along nodes sorted by x (for beam deflection curves).
export function deflectionCurve(mesh, u, dofsPerNode, component = 1) {
  const pts = mesh.nodes.map((n) => ({
    x: n.x,
    y: n.y,
    value: u[n.id * dofsPerNode + component],
  }));
  pts.sort((a, b) => a.x - b.x || a.y - b.y);
  return pts;
}
export { matVec, norm };
