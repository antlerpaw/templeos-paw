import { surfaceSag, surfaceVertexZ, validateSystem } from './surface.mjs';
import { refractiveIndex, abbeNumber, WAVELENGTHS, glassInfo } from './glass.mjs';
import { cardinalPoints } from './paraxial.mjs';
import { traceFan, chiefRay } from './trace.mjs';
export const LENGTH_UNITS = {
  mm: 1,
  um: 0.001,
  µm: 0.001,
  nm: 1e-6,
  cm: 10,
  m: 1000,
  inch: 25.4,
  in: 25.4,
  thou: 0.0254,
  mil: 0.0254,
};
export function convertLength(value, fromUnit, toUnit) {
  const from = LENGTH_UNITS[fromUnit];
  const to = LENGTH_UNITS[toUnit];
  if (from == null || to == null) throw new RangeError(`unknown length unit ${fromUnit} -> ${toUnit}`);
  return (value * from) / to;
}
export function mmTo(value, unit) {
  return convertLength(value, 'mm', unit);
}
export function toMm(value, unit) {
  return convertLength(value, unit, 'mm');
}
export function wavelengthConvert(value, fromUnit, toUnit) {
  const toUm = { um: 1, µm: 1, nm: 0.001, mm: 1000, angstrom: 0.0001, A: 0.0001 };
  if (toUm[fromUnit] == null || toUm[toUnit] == null) throw new RangeError('unknown wavelength unit');
  return (value * toUm[fromUnit]) / toUm[toUnit];
}
export function dioptersToFocalMm(diopters) {
  return 1000 / diopters;
}
export function focalMmToDiopters(focalMm) {
  return 1000 / focalMm;
}
export function serializeSystem(sys) {
  return JSON.stringify(sys, (key, value) => {
    if (value === Infinity) return 'Infinity';
    if (value === -Infinity) return '-Infinity';
    return value;
  }, 2);
}
export function parseSystem(json) {
  const obj = typeof json === 'string' ? JSON.parse(json) : json;
  const revive = (value) => {
    if (value === 'Infinity') return Infinity;
    if (value === '-Infinity') return -Infinity;
    if (Array.isArray(value)) return value.map(revive);
    if (value && typeof value === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(value)) out[k] = revive(v);
      return out;
    }
    return value;
  };
  const sys = revive(obj);
  const check = validateSystem(sys);
  if (!check.ok) throw new RangeError(`invalid lens prescription: ${check.errors.join('; ')}`);
  return sys;
}
export function prescriptionTable(sys, wavelengthUm = WAVELENGTHS.d) {
  const zs = surfaceVertexZ(sys);
  return sys.surfaces.map((surf, i) => {
    let nd = null;
    let vd = null;
    try {
      nd = refractiveIndex(surf.glass ?? 'AIR', wavelengthUm);
      vd = surf.glass && surf.glass !== 'AIR' ? abbeNumber(surf.glass) : null;
    } catch {
      nd = null;
    }
    return {
      index: i,
      name: surf.name ?? '',
      type: surf.type ?? 'refract',
      radiusMm: surf.radius ?? Infinity,
      curvaturePerMm: Number.isFinite(surf.radius) && surf.radius ? 1 / surf.radius : 0,
      thicknessMm: surf.thickness ?? 0,
      glass: typeof surf.glass === 'string' ? surf.glass : surf.glass?.name ?? 'AIR',
      nd,
      vd,
      semiDiameterMm: surf.semiDiameter ?? null,
      conic: surf.conic ?? 0,
      aspheric: surf.aspheric ?? null,
      vertexZMm: zs[i],
      isStop: Boolean(surf.isStop || surf.type === 'stop'),
    };
  });
}
export function exportCSV(sys, wavelengthUm = WAVELENGTHS.d) {
  const rows = prescriptionTable(sys, wavelengthUm);
  const header = 'index,name,type,radius_mm,thickness_mm,glass,nd,vd,semi_diameter_mm,conic,vertex_z_mm,is_stop';
  const lines = rows.map((r) => [
    r.index,
    csvEscape(r.name),
    r.type,
    formatNumber(r.radiusMm),
    formatNumber(r.thicknessMm),
    csvEscape(r.glass),
    formatNumber(r.nd),
    formatNumber(r.vd),
    formatNumber(r.semiDiameterMm),
    formatNumber(r.conic),
    formatNumber(r.vertexZMm),
    r.isStop ? 1 : 0,
  ].join(','));
  return [header, ...lines].join('\n') + '\n';
}
export function csvEscape(value) {
  const s = String(value ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return '"' + s.replaceAll('"', '""') + '"';
  }
  return s;
}
export function formatNumber(value, digits = 6) {
  if (value == null || Number.isNaN(value)) return '';
  if (value === Infinity) return 'Infinity';
  if (value === -Infinity) return '-Infinity';
  return Number(value).toFixed(digits).replace(/\.?0+$/, '');
}
export function exportSpotCSV(points) {
  const lines = ['x_mm,y_mm,z_mm,r_mm'];
  for (const p of points) {
    lines.push([formatNumber(p[0]), formatNumber(p[1]), formatNumber(p[2] ?? 0), formatNumber(Math.hypot(p[0], p[1]))].join(','));
  }
  return lines.join('\n') + '\n';
}
export function exportJSON(sys, opts = {}) {
  const cp = cardinalPoints(sys, opts.wavelengthUm);
  const payload = {
    format: 'templeos-paw/cad6-prescription',
    version: 1,
    units: 'mm',
    wavelengthUm: opts.wavelengthUm ?? sys.wavelengthUm ?? WAVELENGTHS.d,
    system: JSON.parse(serializeSystem(sys)),
    summary: {
      eflMm: cp.efl,
      bflMm: cp.bfl,
      fflMm: cp.ffl,
      powerDiopters: cp.powerDiopters,
    },
    prescription: prescriptionTable(sys, opts.wavelengthUm).map((r) => ({
      ...r,
      radiusMm: r.radiusMm === Infinity ? 'Infinity' : r.radiusMm,
    })),
  };
  return JSON.stringify(payload, null, 2);
}
export function importJSON(json) {
  const obj = typeof json === 'string' ? JSON.parse(json) : json;
  if (obj.format && obj.system) return parseSystem(obj.system);
  return parseSystem(obj);
}
export function exportZemaxLike(sys) {
  const lines = [];
  lines.push(`NAME ${sys.name ?? 'unnamed'}`);
  lines.push('UNITS MM');
  lines.push(`WAVELENGTH ${sys.wavelengthUm ?? WAVELENGTHS.d} UM`);
  if (Number.isFinite(sys.objectDistance)) lines.push(`OBJECT_DISTANCE ${sys.objectDistance}`);
  else lines.push('OBJECT_DISTANCE INF');
  sys.surfaces.forEach((surf, i) => {
    const radius = Number.isFinite(surf.radius) ? surf.radius : 'INF';
    const glass = typeof surf.glass === 'string' ? surf.glass : surf.glass?.name ?? 'AIR';
    lines.push(`SURFACE ${i} TYPE=${surf.type ?? 'refract'} R=${radius} T=${surf.thickness ?? 0} GLASS=${glass} SEMI=${surf.semiDiameter ?? ''} CONIC=${surf.conic ?? 0}${surf.isStop ? ' STOP' : ''} NAME="${surf.name ?? ''}"`);
    if (surf.aspheric && surf.aspheric.some((a) => a)) {
      lines.push(`  ASPHERIC ${surf.aspheric.join(' ')}`);
    }
    if (surf.decenter && (surf.decenter[0] || surf.decenter[1])) {
      lines.push(`  DECENTER ${surf.decenter[0]} ${surf.decenter[1]}`);
    }
    if (surf.tilt && (surf.tilt[0] || surf.tilt[1])) {
      lines.push(`  TILT ${surf.tilt[0]} ${surf.tilt[1]}`);
    }
  });
  return lines.join('\n') + '\n';
}
export function parseZemaxLike(text) {
  const sys = { name: 'imported', objectDistance: Infinity, surfaces: [] };
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('NAME ')) sys.name = line.slice(5);
    else if (line.startsWith('OBJECT_DISTANCE ')) {
      const v = line.slice('OBJECT_DISTANCE '.length);
      sys.objectDistance = v === 'INF' ? Infinity : Number(v);
    } else if (line.startsWith('SURFACE ')) {
      const get = (key) => {
        const m = line.match(new RegExp(`${key}=([^\\s]+)`));
        return m ? m[1] : null;
      };
      const nameMatch = line.match(/NAME="([^"]*)"/);
      sys.surfaces.push({
        name: nameMatch ? nameMatch[1] : '',
        type: get('TYPE') ?? 'refract',
        radius: get('R') === 'INF' || get('R') == null ? Infinity : Number(get('R')),
        thickness: Number(get('T') ?? 0),
        glass: get('GLASS') ?? 'AIR',
        semiDiameter: get('SEMI') ? Number(get('SEMI')) : 10,
        conic: Number(get('CONIC') ?? 0),
        isStop: line.includes(' STOP'),
        decenter: [0, 0],
        tilt: [0, 0],
      });
    } else if (line.startsWith('ASPHERIC ') && sys.surfaces.length) {
      sys.surfaces[sys.surfaces.length - 1].aspheric = line.slice(9).split(/\s+/).map(Number);
    } else if (line.startsWith('DECENTER ') && sys.surfaces.length) {
      sys.surfaces[sys.surfaces.length - 1].decenter = line.slice(9).split(/\s+/).map(Number);
    } else if (line.startsWith('TILT ') && sys.surfaces.length) {
      sys.surfaces[sys.surfaces.length - 1].tilt = line.slice(5).split(/\s+/).map(Number);
    }
  }
  return parseSystem(sys);
}
function escapeXml(s) {
  return String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}
export function exportSVG(sys, opts = {}) {
  const width = opts.width ?? 900;
  const height = opts.height ?? 520;
  const margin = opts.margin ?? 50;
  const zs = surfaceVertexZ(sys);
  const zMin = Math.min(0, ...zs) - (opts.objectMarginMm ?? 15);
  const zMax = Math.max(...zs) + 5;
  let yMax = 10;
  for (const s of sys.surfaces) {
    if (s.type !== 'image' && s.semiDiameter) yMax = Math.max(yMax, s.semiDiameter * 1.15);
  }
  const sx = (z) => margin + ((z - zMin) / (zMax - zMin)) * (width - 2 * margin);
  const sy = (y) => height / 2 - (y / yMax) * (height / 2 - margin);
  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  parts.push('<rect width="100%" height="100%" fill="white"/>');
  parts.push(`<text x="${margin}" y="28" font-family="sans-serif" font-size="16">${escapeXml(sys.name ?? 'Lens layout')}</text>`);
  const cp = cardinalPoints(sys, opts.wavelengthUm);
  parts.push(`<text x="${margin}" y="48" font-family="sans-serif" font-size="12" fill="#444">EFL ${cp.efl.toFixed(2)} mm, BFL ${cp.bfl.toFixed(2)} mm</text>`);
  parts.push(`<line x1="${sx(zMin)}" y1="${sy(0)}" x2="${sx(zMax)}" y2="${sy(0)}" stroke="#999" stroke-dasharray="6 4"/>`);
  sys.surfaces.forEach((surf, i) => {
    const semi = surf.semiDiameter ?? yMax;
    const drawSemi = Math.min(semi, yMax);
    if (surf.type === 'image') {
      parts.push(`<line x1="${sx(zs[i])}" y1="${sy(-drawSemi)}" x2="${sx(zs[i])}" y2="${sy(drawSemi)}" stroke="#c00" stroke-width="2"/>`);
      parts.push(`<text x="${sx(zs[i]) + 4}" y="${sy(drawSemi)}" font-size="11" font-family="sans-serif" fill="#c00">IMAGE</text>`);
      return;
    }
    if (surf.type === 'stop') {
      parts.push(`<line x1="${sx(zs[i])}" y1="${sy(-yMax)}" x2="${sx(zs[i])}" y2="${sy(-drawSemi)}" stroke="#333" stroke-width="3"/>`);
      parts.push(`<line x1="${sx(zs[i])}" y1="${sy(drawSemi)}" x2="${sx(zs[i])}" y2="${sy(yMax)}" stroke="#333" stroke-width="3"/>`);
      parts.push(`<text x="${sx(zs[i]) + 4}" y="${sy(yMax) + 12}" font-size="11" font-family="sans-serif">STOP</text>`);
      return;
    }
    const pts = [];
    const steps = 41;
    for (let k = 0; k < steps; k++) {
      const y = -drawSemi + (2 * drawSemi * k) / (steps - 1);
      const sag = surfaceSag(surf, 0, y);
      if (!Number.isFinite(sag)) continue;
      pts.push(`${sx(zs[i] + sag).toFixed(2)},${sy(y).toFixed(2)}`);
    }
    const stroke = surf.type === 'reflect' ? '#06c' : '#222';
    parts.push(`<polyline points="${pts.join(' ')}" fill="none" stroke="${stroke}" stroke-width="2"/>`);
    if (surf.glass && surf.glass !== 'AIR' && i + 1 < sys.surfaces.length) {
      const next = sys.surfaces[i + 1];
      if (next.type !== 'image') {
        const topPts = [];
        for (let k = 0; k < steps; k++) {
          const y = -drawSemi + (2 * drawSemi * k) / (steps - 1);
          const sag = surfaceSag(surf, 0, y);
          if (Number.isFinite(sag)) topPts.push([zs[i] + sag, y]);
        }
        const backPts = [];
        for (let k = steps - 1; k >= 0; k--) {
          const y = -drawSemi + (2 * drawSemi * k) / (steps - 1);
          const sag = surfaceSag(next, 0, y);
          if (Number.isFinite(sag)) backPts.push([zs[i + 1] + sag, y]);
        }
        const poly = [...topPts, ...backPts].map(([z, y]) => `${sx(z).toFixed(2)},${sy(y).toFixed(2)}`).join(' ');
        parts.push(`<polygon points="${poly}" fill="rgba(120,180,255,0.18)" stroke="none"/>`);
      }
    }
    parts.push(`<text x="${sx(zs[i])}" y="${height - 18}" font-size="10" font-family="sans-serif" text-anchor="middle">${i}</text>`);
  });
  const fields = opts.fieldsDeg ?? [0];
  const colors = ['#d62728', '#2ca02c', '#1f77b4', '#9467bd', '#ff7f0e'];
  fields.forEach((fieldDeg, fi) => {
    const traces = traceFan(sys, { fieldDeg, count: opts.raysPerField ?? 7, axis: 'y', wavelengthUm: opts.wavelengthUm });
    for (const tr of traces) {
      if (!tr.hits.length) continue;
      const startZ = zs[0] - (opts.objectMarginMm ?? 15);
      const first = tr.hits[0];
      const dir = first.dirBefore;
      let startY = first.point[1];
      if (Math.abs(dir[2]) > 1e-12) {
        const t = (startZ - first.point[2]) / dir[2];
        startY = first.point[1] + t * dir[1];
      }
      const pts = [`${sx(startZ).toFixed(2)},${sy(startY).toFixed(2)}`];
      for (const hit of tr.hits) pts.push(`${sx(hit.point[2]).toFixed(2)},${sy(hit.point[1]).toFixed(2)}`);
      parts.push(`<polyline points="${pts.join(' ')}" fill="none" stroke="${colors[fi % colors.length]}" stroke-width="1" opacity="0.75"/>`);
    }
    const chief = chiefRay(sys, { fieldDeg, wavelengthUm: opts.wavelengthUm });
    void chief;
  });
  const focalX = sx(cp.backFocalZ);
  if (focalX > margin && focalX < width - margin) {
    parts.push(`<circle cx="${focalX}" cy="${sy(0)}" r="3" fill="#c00"/>`);
    parts.push(`<text x="${focalX + 5}" y="${sy(0) - 6}" font-size="11" font-family="sans-serif" fill="#c00">F'</text>`);
  }
  parts.push('</svg>');
  return parts.join('\n');
}
export function exportSpotSVG(points, opts = {}) {
  const size = opts.size ?? 420;
  const margin = 40;
  const maxR = Math.max(0.001, ...points.map((p) => Math.hypot(p[0], p[1]))) * 1.15;
  const cx = points.length ? points.reduce((s, p) => s + p[0], 0) / points.length : 0;
  const cy = points.length ? points.reduce((s, p) => s + p[1], 0) / points.length : 0;
  const sx = (x) => size / 2 + ((x - cx) / maxR) * (size / 2 - margin);
  const sy = (y) => size / 2 - ((y - cy) / maxR) * (size / 2 - margin);
  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`);
  parts.push('<rect width="100%" height="100%" fill="white"/>');
  parts.push(`<text x="${margin}" y="24" font-family="sans-serif" font-size="14">${escapeXml(opts.title ?? 'Spot diagram')}</text>`);
  parts.push(`<line x1="${margin}" y1="${size / 2}" x2="${size - margin}" y2="${size / 2}" stroke="#ccc"/>`);
  parts.push(`<line x1="${size / 2}" y1="${margin}" x2="${size / 2}" y2="${size - margin}" stroke="#ccc"/>`);
  if (opts.airyRadiusMm) {
    const rPx = (opts.airyRadiusMm / maxR) * (size / 2 - margin);
    parts.push(`<circle cx="${size / 2}" cy="${size / 2}" r="${rPx.toFixed(2)}" fill="none" stroke="#c00" stroke-dasharray="4 3"/>`);
  }
  for (const p of points) {
    parts.push(`<circle cx="${sx(p[0]).toFixed(2)}" cy="${sy(p[1]).toFixed(2)}" r="2" fill="#1f77b4" opacity="0.8"/>`);
  }
  parts.push(`<text x="${margin}" y="${size - 14}" font-family="sans-serif" font-size="11">scale radius ${(maxR * 1000).toFixed(1)} um</text>`);
  parts.push('</svg>');
  return parts.join('\n');
}
export function glassSummaryCSV() {
  const names = ['BK7', 'F2', 'SF10', 'SF11', 'BaK4', 'SK16', 'FUSED_SILICA', 'CaF2', 'PMMA'];
  const lines = ['glass,nd,vd,nF,nC,code'];
  for (const name of names) {
    const info = glassInfo(name);
    lines.push([name, formatNumber(info.nd), formatNumber(info.vd), formatNumber(info.nF), formatNumber(info.nC), info.code].join(','));
  }
  return lines.join('\n') + '\n';
}
export function reportText(sys, opts = {}) {
  const cp = cardinalPoints(sys, opts.wavelengthUm);
  const lines = [];
  lines.push(`Lens: ${sys.name ?? 'unnamed'}`);
  lines.push(`EFL ${cp.efl.toFixed(3)} mm  BFL ${cp.bfl.toFixed(3)} mm  FFL ${cp.ffl.toFixed(3)} mm  power ${cp.powerDiopters.toFixed(3)} D`);
  lines.push(`Principal planes z: front ${cp.frontPrincipalZ.toFixed(3)}  back ${cp.backPrincipalZ.toFixed(3)}`);
  lines.push(`Focal points z: front ${cp.frontFocalZ.toFixed(3)}  back ${cp.backFocalZ.toFixed(3)}  image ${cp.imageZ.toFixed(3)}`);
  lines.push('');
  lines.push(exportCSV(sys, opts.wavelengthUm).trimEnd());
  return lines.join('\n') + '\n';
}
