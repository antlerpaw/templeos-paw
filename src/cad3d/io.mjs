import { Vec3 } from './vec.mjs';
import { Mesh } from './mesh.mjs';
function fmt(n) {
  if (Object.is(n, -0)) n = 0;
  return Number(n.toPrecision(9)).toString();
}
export function exportStlAscii(mesh, name = mesh.name || 'cad3d') {
  const lines = [`solid ${name.replace(/\s+/g, '_')}`];
  for (const f of mesh.faces) {
    const n = mesh.faceNormal(f);
    lines.push(`  facet normal ${fmt(n.x)} ${fmt(n.y)} ${fmt(n.z)}`);
    lines.push('    outer loop');
    for (const idx of f) {
      const v = mesh.vertices[idx];
      lines.push(`      vertex ${fmt(v.x)} ${fmt(v.y)} ${fmt(v.z)}`);
    }
    lines.push('    endloop');
    lines.push('  endfacet');
  }
  lines.push(`endsolid ${name.replace(/\s+/g, '_')}`);
  return lines.join('\n') + '\n';
}
export function importStlAscii(text) {
  const verts = [];
  const faces = [];
  let current = [];
  let name = 'stl';
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith('solid ')) name = line.slice(6).trim() || name;
    if (line.startsWith('vertex ')) {
      const parts = line.split(/\s+/).slice(1).map(Number);
      if (parts.length !== 3 || parts.some((v) => !Number.isFinite(v))) {
        throw new Error(`invalid STL vertex line: ${line}`);
      }
      current.push(verts.length);
      verts.push(new Vec3(parts[0], parts[1], parts[2]));
      if (current.length === 3) {
        faces.push(current);
        current = [];
      }
    }
  }
  if (faces.length === 0) throw new Error('no triangles in ASCII STL');
  return new Mesh(verts, faces, name).weld(1e-9);
}
export function exportStlBinary(mesh) {
  const faceCount = mesh.faces.length;
  const buffer = new ArrayBuffer(84 + faceCount * 50);
  const view = new DataView(buffer);
  const header = 'TempleOS-paw CAD3D binary STL';
  for (let i = 0; i < Math.min(header.length, 80); i++) {
    view.setUint8(i, header.charCodeAt(i));
  }
  view.setUint32(80, faceCount, true);
  let offset = 84;
  for (const f of mesh.faces) {
    const n = mesh.faceNormal(f);
    view.setFloat32(offset, n.x, true);
    view.setFloat32(offset + 4, n.y, true);
    view.setFloat32(offset + 8, n.z, true);
    offset += 12;
    for (const idx of f) {
      const v = mesh.vertices[idx];
      view.setFloat32(offset, v.x, true);
      view.setFloat32(offset + 4, v.y, true);
      view.setFloat32(offset + 8, v.z, true);
      offset += 12;
    }
    view.setUint16(offset, 0, true);
    offset += 2;
  }
  return new Uint8Array(buffer);
}
export function importStlBinary(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length < 84) throw new Error('binary STL too short');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const faceCount = view.getUint32(80, true);
  const expected = 84 + faceCount * 50;
  if (bytes.length < expected) throw new Error('binary STL truncated');
  const verts = [];
  const faces = [];
  let offset = 84;
  for (let i = 0; i < faceCount; i++) {
    offset += 12;
    const face = [];
    for (let j = 0; j < 3; j++) {
      const x = view.getFloat32(offset, true);
      const y = view.getFloat32(offset + 4, true);
      const z = view.getFloat32(offset + 8, true);
      face.push(verts.length);
      verts.push(new Vec3(x, y, z));
      offset += 12;
    }
    offset += 2;
    faces.push(face);
  }
  return new Mesh(verts, faces, 'stl-binary').weld(1e-9);
}
export function isBinaryStl(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length < 84) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const faceCount = view.getUint32(80, true);
  return bytes.length === 84 + faceCount * 50;
}
export function importStl(data) {
  if (typeof data === 'string') return importStlAscii(data);
  if (isBinaryStl(data)) return importStlBinary(data);
  const text = new TextDecoder().decode(data);
  return importStlAscii(text);
}
export function exportObj(mesh, options = {}) {
  const lines = [`# TempleOS-paw CAD3D OBJ`, `o ${mesh.name || 'cad3d'}`];
  for (const v of mesh.vertices) {
    lines.push(`v ${fmt(v.x)} ${fmt(v.y)} ${fmt(v.z)}`);
  }
  if (options.normals !== false) {
    for (const n of mesh.vertexNormals()) {
      lines.push(`vn ${fmt(n.x)} ${fmt(n.y)} ${fmt(n.z)}`);
    }
    for (const f of mesh.faces) {
      lines.push(`f ${f[0] + 1}//${f[0] + 1} ${f[1] + 1}//${f[1] + 1} ${f[2] + 1}//${f[2] + 1}`);
    }
  } else {
    for (const f of mesh.faces) {
      lines.push(`f ${f[0] + 1} ${f[1] + 1} ${f[2] + 1}`);
    }
  }
  return lines.join('\n') + '\n';
}
export function importObj(text) {
  const verts = [];
  const faces = [];
  let name = 'obj';
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith('o ')) name = line.slice(2).trim() || name;
    else if (line.startsWith('v ')) {
      const parts = line.split(/\s+/).slice(1, 4).map(Number);
      verts.push(new Vec3(parts[0], parts[1], parts[2]));
    } else if (line.startsWith('f ')) {
      const tokens = line.split(/\s+/).slice(1);
      const indices = tokens.map((tok) => {
        const raw = Number(tok.split('/')[0]);
        return raw < 0 ? verts.length + raw : raw - 1;
      });
      for (let i = 1; i + 1 < indices.length; i++) {
        faces.push([indices[0], indices[i], indices[i + 1]]);
      }
    }
  }
  if (verts.length === 0 || faces.length === 0) throw new Error('no geometry in OBJ');
  return new Mesh(verts, faces, name);
}
export function exportPlyAscii(mesh) {
  const lines = [
    'ply',
    'format ascii 1.0',
    `element vertex ${mesh.vertices.length}`,
    'property float x',
    'property float y',
    'property float z',
    `element face ${mesh.faces.length}`,
    'property list uchar int vertex_indices',
    'end_header',
  ];
  for (const v of mesh.vertices) lines.push(`${fmt(v.x)} ${fmt(v.y)} ${fmt(v.z)}`);
  for (const f of mesh.faces) lines.push(`3 ${f[0]} ${f[1]} ${f[2]}`);
  return lines.join('\n') + '\n';
}
export function importPlyAscii(text) {
  const lines = text.split(/\r?\n/);
  let vertexCount = 0;
  let faceCount = 0;
  let headerEnd = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('element vertex')) vertexCount = Number(lines[i].split(/\s+/)[2]);
    if (lines[i].startsWith('element face')) faceCount = Number(lines[i].split(/\s+/)[2]);
    if (lines[i].trim() === 'end_header') {
      headerEnd = i;
      break;
    }
  }
  if (headerEnd < 0) throw new Error('PLY header missing');
  const verts = [];
  for (let i = 0; i < vertexCount; i++) {
    const parts = lines[headerEnd + 1 + i].trim().split(/\s+/).map(Number);
    verts.push(new Vec3(parts[0], parts[1], parts[2]));
  }
  const faces = [];
  for (let i = 0; i < faceCount; i++) {
    const parts = lines[headerEnd + 1 + vertexCount + i].trim().split(/\s+/).map(Number);
    faces.push([parts[1], parts[2], parts[3]]);
  }
  return new Mesh(verts, faces, 'ply');
}
export function meshToJson(mesh) {
  return JSON.stringify(mesh.toJSON());
}
export function meshFromJson(text) {
  return Mesh.fromJSON(JSON.parse(text));
}
