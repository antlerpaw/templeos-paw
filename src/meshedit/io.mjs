// io.mjs - OBJ / STL (ascii + binary) / PLY import & export.
// No dependencies; binary STL uses DataView over ArrayBuffer.
import { Mesh, meshFromTriangles } from './mesh.mjs';
import { triangulate } from './ops.mjs';

function fmt(n, precision = 6) {
  // Avoid "-0.000000" noise.
  const s = n.toFixed(precision);
  return s === '-0.000000' ? '0.000000' : s;
}

// ---- OBJ ----
export function exportOBJ(mesh, { name = mesh.name, precision = 6, includeNormals = true } = {}) {
  const lines = [`# TempleOS-paw mesh editor`, `o ${name}`];
  for (const p of mesh.positions) {
    lines.push(`v ${fmt(p[0], precision)} ${fmt(p[1], precision)} ${fmt(p[2], precision)}`);
  }
  // UVs: OBJ indexes them separately; emit per-corner unique list.
  const uvIndex = new Map();
  const uvList = [];
  const cornerUV = mesh.faceUVs ? mesh.faces.map((f, fi) => f.map((_, ci) => {
    const uv = mesh.faceUVs[fi][ci];
    const key = `${uv[0].toFixed(precision)},${uv[1].toFixed(precision)}`;
    if (!uvIndex.has(key)) { uvIndex.set(key, uvList.length + 1); uvList.push(uv); }
    return uvIndex.get(key);
  })) : null;
  for (const uv of uvList) lines.push(`vt ${fmt(uv[0], precision)} ${fmt(uv[1], precision)}`);
  let normals = null;
  if (includeNormals) {
    normals = mesh.vertexNormals();
    for (const n of normals) {
      lines.push(`vn ${fmt(n[0], precision)} ${fmt(n[1], precision)} ${fmt(n[2], precision)}`);
    }
  }
  let currentGroup = null;
  mesh.faces.forEach((f, fi) => {
    const group = mesh.groups ? mesh.groups[fi] : null;
    if (group && group !== currentGroup) {
      lines.push(`g ${group}`);
      currentGroup = group;
    }
    const corners = f.map((v, ci) => {
      const parts = [String(v + 1)];
      if (cornerUV || normals) parts.push(cornerUV ? String(cornerUV[fi][ci]) : '');
      if (normals) parts.push(String(v + 1));
      return parts.join('/');
    });
    lines.push(`f ${corners.join(' ')}`);
  });
  return lines.join('\n') + '\n';
}
export function importOBJ(text, { name = 'obj' } = {}) {
  const positions = [], uvs = [], normals = [];
  const faces = [], faceUVs = [], groups = [];
  let currentGroup = 'default';
  let hasUV = false;
  const resolve = (idx, count) => (idx < 0 ? count + idx : idx - 1);
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const [head, ...rest] = parts;
    if (head === 'v') {
      positions.push([parseFloat(rest[0]), parseFloat(rest[1]), parseFloat(rest[2])]);
    } else if (head === 'vt') {
      uvs.push([parseFloat(rest[0]), parseFloat(rest[1])]);
    } else if (head === 'vn') {
      normals.push([parseFloat(rest[0]), parseFloat(rest[1]), parseFloat(rest[2])]);
    } else if (head === 'g' || head === 'usemtl') {
      currentGroup = rest.join(' ') || 'default';
    } else if (head === 'o') {
      name = rest.join(' ') || name;
    } else if (head === 'f') {
      const face = [], faceUV = [];
      for (const token of rest) {
        const [vStr, vtStr] = token.split('/');
        face.push(resolve(parseInt(vStr, 10), positions.length));
        if (vtStr) {
          hasUV = true;
          faceUV.push(uvs[resolve(parseInt(vtStr, 10), uvs.length)] || [0, 0]);
        } else {
          faceUV.push([0, 0]);
        }
      }
      if (face.length >= 3) {
        faces.push(face);
        faceUVs.push(faceUV);
        groups.push(currentGroup);
      }
    }
  }
  void normals;
  return new Mesh(positions, faces, {
    faceUVs: hasUV ? faceUVs : null,
    groups: groups.some((g) => g !== 'default') ? groups : null,
    name,
  });
}

// ---- STL ----
export function exportSTLAscii(mesh, { name = mesh.name, precision = 6 } = {}) {
  const tri = triangulate(mesh);
  const lines = [`solid ${name}`];
  tri.faces.forEach((f, fi) => {
    const n = tri.faceNormal(fi);
    lines.push(`  facet normal ${fmt(n[0], precision)} ${fmt(n[1], precision)} ${fmt(n[2], precision)}`);
    lines.push('    outer loop');
    for (const v of f) {
      const p = tri.positions[v];
      lines.push(`      vertex ${fmt(p[0], precision)} ${fmt(p[1], precision)} ${fmt(p[2], precision)}`);
    }
    lines.push('    endloop');
    lines.push('  endfacet');
  });
  lines.push(`endsolid ${name}`);
  return lines.join('\n') + '\n';
}
export function exportSTLBinary(mesh) {
  const tri = triangulate(mesh);
  const count = tri.faceCount;
  const buffer = new ArrayBuffer(84 + count * 50);
  const view = new DataView(buffer);
  const header = 'TempleOS-paw mesh editor';
  for (let i = 0; i < Math.min(80, header.length); i++) {
    view.setUint8(i, header.charCodeAt(i));
  }
  view.setUint32(80, count, true);
  let offset = 84;
  tri.faces.forEach((f, fi) => {
    const n = tri.faceNormal(fi);
    view.setFloat32(offset, n[0], true);
    view.setFloat32(offset + 4, n[1], true);
    view.setFloat32(offset + 8, n[2], true);
    offset += 12;
    for (const v of f) {
      const p = tri.positions[v];
      view.setFloat32(offset, p[0], true);
      view.setFloat32(offset + 4, p[1], true);
      view.setFloat32(offset + 8, p[2], true);
      offset += 12;
    }
    view.setUint16(offset, 0, true);
    offset += 2;
  });
  return buffer;
}
export function importSTL(data, { name = 'stl' } = {}) {
  // Accept string (ascii), ArrayBuffer or Uint8Array (binary or ascii).
  let buffer = null, text = null;
  if (typeof data === 'string') text = data;
  else if (data instanceof ArrayBuffer) buffer = data;
  else if (ArrayBuffer.isView(data)) {
    buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  } else {
    throw new Error('importSTL expects string, ArrayBuffer or typed array');
  }
  if (buffer) {
    // Binary STL size check; ascii STLs start with "solid" and
    // usually fail the size equation.
    const view = new DataView(buffer);
    if (buffer.byteLength >= 84) {
      const count = view.getUint32(80, true);
      if (84 + count * 50 === buffer.byteLength) {
        const triangles = [];
        let offset = 84;
        for (let i = 0; i < count; i++) {
          offset += 12; // normal
          const tri = [];
          for (let k = 0; k < 3; k++) {
            tri.push([
              view.getFloat32(offset, true),
              view.getFloat32(offset + 4, true),
              view.getFloat32(offset + 8, true),
            ]);
            offset += 12;
          }
          offset += 2;
          triangles.push(tri);
        }
        return meshFromTriangles(triangles, name);
      }
    }
    text = new TextDecoder().decode(buffer);
  }
  const triangles = [];
  let current = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith('vertex ')) {
      const parts = trimmed.split(/\s+/);
      current.push([parseFloat(parts[1]), parseFloat(parts[2]), parseFloat(parts[3])]);
      if (current.length === 3) { triangles.push(current); current = []; }
    }
  }
  if (!triangles.length) throw new Error('no triangles found in STL data');
  return meshFromTriangles(triangles, name);
}

// ---- PLY (ascii) ----
export function exportPLY(mesh) {
  const lines = [
    'ply', 'format ascii 1.0', `comment TempleOS-paw mesh editor`,
    `element vertex ${mesh.vertexCount}`,
    'property float x', 'property float y', 'property float z',
  ];
  if (mesh.faceUVs) {
    // PLY per-vertex UVs: average corners (lossy at seams).
    lines.push('property float u', 'property float v');
  }
  lines.push(`element face ${mesh.faceCount}`,
    'property list uchar int vertex_indices', 'end_header');
  const avgUV = mesh.positions.map(() => [0, 0, 0]);
  if (mesh.faceUVs) {
    mesh.faces.forEach((f, fi) => f.forEach((v, ci) => {
      avgUV[v][0] += mesh.faceUVs[fi][ci][0];
      avgUV[v][1] += mesh.faceUVs[fi][ci][1];
      avgUV[v][2]++;
    }));
  }
  mesh.positions.forEach((p, i) => {
    let line = `${fmt(p[0])} ${fmt(p[1])} ${fmt(p[2])}`;
    if (mesh.faceUVs) {
      const c = avgUV[i][2] || 1;
      line += ` ${fmt(avgUV[i][0] / c)} ${fmt(avgUV[i][1] / c)}`;
    }
    lines.push(line);
  });
  for (const f of mesh.faces) lines.push(`${f.length} ${f.join(' ')}`);
  return lines.join('\n') + '\n';
}
export function importPLY(text, { name = 'ply' } = {}) {
  const lines = text.split(/\r?\n/);
  let vertexCount = 0, faceCount = 0, headerEnd = -1;
  const vertexProps = [];
  let inVertex = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.startsWith('element vertex')) { vertexCount = parseInt(line.split(/\s+/)[2], 10); inVertex = true; }
    else if (line.startsWith('element face')) { faceCount = parseInt(line.split(/\s+/)[2], 10); inVertex = false; }
    else if (line.startsWith('property') && inVertex) vertexProps.push(line.split(/\s+/).pop());
    else if (line === 'end_header') { headerEnd = i; break; }
  }
  if (headerEnd === -1) throw new Error('PLY header not found');
  const xi = vertexProps.indexOf('x'), yi = vertexProps.indexOf('y'), zi = vertexProps.indexOf('z');
  const ui = vertexProps.indexOf('u'), vi = vertexProps.indexOf('v');
  const positions = [], vertexUVs = [];
  let cursor = headerEnd + 1;
  for (let i = 0; i < vertexCount; i++, cursor++) {
    const parts = lines[cursor].trim().split(/\s+/).map(Number);
    positions.push([parts[xi], parts[yi], parts[zi]]);
    if (ui >= 0 && vi >= 0) vertexUVs.push([parts[ui], parts[vi]]);
  }
  const faces = [], faceUVs = vertexUVs.length ? [] : null;
  for (let i = 0; i < faceCount; i++, cursor++) {
    const parts = lines[cursor].trim().split(/\s+/).map(Number);
    const count = parts[0];
    const face = parts.slice(1, 1 + count);
    faces.push(face);
    if (faceUVs) faceUVs.push(face.map((v) => vertexUVs[v] || [0, 0]));
  }
  return new Mesh(positions, faces, { faceUVs, name });
}

// ---- JSON (editor native save) ----
export function exportJSON(mesh) {
  return JSON.stringify({
    format: 'templeos-paw-mesh', version: 1, name: mesh.name,
    positions: mesh.positions, faces: mesh.faces,
    faceUVs: mesh.faceUVs, groups: mesh.groups,
  });
}
export function importJSON(text) {
  const data = typeof text === 'string' ? JSON.parse(text) : text;
  if (data.format !== 'templeos-paw-mesh') throw new Error('not a templeos-paw mesh file');
  return new Mesh(data.positions, data.faces, {
    faceUVs: data.faceUVs, groups: data.groups, name: data.name,
  });
}
export function detectFormat(filename = '', data = null) {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.obj')) return 'obj';
  if (lower.endsWith('.stl')) return 'stl';
  if (lower.endsWith('.ply')) return 'ply';
  if (lower.endsWith('.json')) return 'json';
  if (typeof data === 'string') {
    if (data.trimStart().startsWith('solid')) return 'stl';
    if (data.trimStart().startsWith('ply')) return 'ply';
    if (data.includes('\nv ') || data.startsWith('v ')) return 'obj';
  }
  return null;
}
export function importMesh(data, filename = '') {
  const format = detectFormat(filename, data);
  if (format === 'obj') return importOBJ(typeof data === 'string' ? data : new TextDecoder().decode(data));
  if (format === 'stl') return importSTL(data);
  if (format === 'ply') return importPLY(typeof data === 'string' ? data : new TextDecoder().decode(data));
  if (format === 'json') return importJSON(typeof data === 'string' ? data : new TextDecoder().decode(data));
  throw new Error(`cannot detect mesh format for ${filename || 'data'}`);
}
export function exportMesh(mesh, format) {
  if (format === 'obj') return exportOBJ(mesh);
  if (format === 'stl') return exportSTLAscii(mesh);
  if (format === 'stl-binary') return exportSTLBinary(mesh);
  if (format === 'ply') return exportPLY(mesh);
  if (format === 'json') return exportJSON(mesh);
  throw new Error(`unknown export format: ${format}`);
}
