import { Vec2, Vec3 } from './math3d.mjs';
import { Mesh } from './mesh.mjs';
import { Color } from './texture.mjs';
export class ObjMaterial {
  constructor(name = 'default') {
    this.name = name;
    this.diffuse = new Color(0.8, 0.8, 0.8);
    this.ambient = new Color(0.1, 0.1, 0.1);
    this.specular = new Color(0.2, 0.2, 0.2);
    this.emissive = new Color(0, 0, 0);
    this.shininess = 32;
    this.opacity = 1;
    this.diffuseMap = null;
    this.normalMap = null;
    this.specularMap = null;
  }
}
export function parseMTL(text) {
  const materials = new Map();
  let current = null;
  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const keyword = parts[0];
    const args = parts.slice(1);
    if (keyword === 'newmtl') {
      current = new ObjMaterial(args.join(' ') || 'unnamed');
      materials.set(current.name, current);
      continue;
    }
    if (!current) continue;
    if (keyword === 'Kd') current.diffuse = new Color(+args[0], +args[1], +args[2]);
    else if (keyword === 'Ka') current.ambient = new Color(+args[0], +args[1], +args[2]);
    else if (keyword === 'Ks') current.specular = new Color(+args[0], +args[1], +args[2]);
    else if (keyword === 'Ke') current.emissive = new Color(+args[0], +args[1], +args[2]);
    else if (keyword === 'Ns') current.shininess = parseFloat(args[0]);
    else if (keyword === 'd') current.opacity = parseFloat(args[0]);
    else if (keyword === 'Tr') current.opacity = 1 - parseFloat(args[0]);
    else if (keyword === 'map_Kd') current.diffuseMap = args[args.length - 1];
    else if (keyword === 'map_Bump' || keyword === 'bump') current.normalMap = args[args.length - 1];
    else if (keyword === 'map_Ks') current.specularMap = args[args.length - 1];
  }
  return materials;
}
function resolveIndex(value, count) {
  const n = parseInt(value, 10);
  if (Number.isNaN(n) || n === 0) return -1;
  return n > 0 ? n - 1 : count + n;
}
export function parseOBJ(text, options = {}) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const groups = [];
  let currentGroup = null;
  let currentMaterial = null;
  let materialLib = null;
  const ensureGroup = (name) => {
    if (!currentGroup || currentGroup.name !== name || currentGroup.materialName !== currentMaterial) {
      currentGroup = { name, materialName: currentMaterial, mesh: new Mesh(name), vertexCache: new Map() };
      groups.push(currentGroup);
    }
    return currentGroup;
  };
  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const keyword = parts[0];
    const args = parts.slice(1);
    if (keyword === 'v') {
      positions.push(new Vec3(parseFloat(args[0]), parseFloat(args[1]), parseFloat(args[2])));
    } else if (keyword === 'vn') {
      normals.push(new Vec3(parseFloat(args[0]), parseFloat(args[1]), parseFloat(args[2])).normalize());
    } else if (keyword === 'vt') {
      const u = parseFloat(args[0]);
      const v = parseFloat(args[1] || '0');
      uvs.push(new Vec2(u, options.flipV ? 1 - v : v));
    } else if (keyword === 'mtllib') {
      materialLib = args.join(' ');
    } else if (keyword === 'usemtl') {
      currentMaterial = args.join(' ');
      if (currentGroup) currentGroup = null;
    } else if (keyword === 'o' || keyword === 'g') {
      currentGroup = null;
      ensureGroup(args.join(' ') || 'default');
    } else if (keyword === 'f') {
      const group = ensureGroup(currentGroup ? currentGroup.name : 'default');
      const faceIndices = [];
      for (const token of args) {
        if (group.vertexCache.has(token)) {
          faceIndices.push(group.vertexCache.get(token));
          continue;
        }
        const split = token.split('/');
        const posIdx = resolveIndex(split[0], positions.length);
        const uvIdx = split[1] ? resolveIndex(split[1], uvs.length) : -1;
        const normIdx = split[2] ? resolveIndex(split[2], normals.length) : -1;
        if (posIdx < 0 || posIdx >= positions.length) throw new Error(`OBJ face references missing vertex: ${token}`);
        const position = positions[posIdx];
        const normal = normIdx >= 0 && normals[normIdx] ? normals[normIdx] : new Vec3(0, 1, 0);
        const uv = uvIdx >= 0 && uvs[uvIdx] ? uvs[uvIdx] : new Vec2(0, 0);
        const idx = group.mesh.addVertex(position, normal, uv);
        group.vertexCache.set(token, idx);
        faceIndices.push(idx);
      }
      for (let i = 1; i + 1 < faceIndices.length; i++) {
        group.mesh.addTriangle(faceIndices[0], faceIndices[i], faceIndices[i + 1]);
      }
    }
  }
  const nonEmpty = groups.filter((g) => g.mesh.triangleCount() > 0);
  for (const group of nonEmpty) {
    if (normals.length === 0) group.mesh.computeVertexNormals();
    delete group.vertexCache;
  }
  return { groups: nonEmpty, materialLib, vertexCount: positions.length };
}
export function parseOBJToMesh(text, options = {}) {
  const { groups } = parseOBJ(text, options);
  if (groups.length === 0) return new Mesh('empty');
  if (groups.length === 1) return groups[0].mesh;
  return Mesh.merge(groups.map((g) => g.mesh), 'obj-merged');
}
export function exportOBJ(mesh, name = 'mesh') {
  const lines = [`# exported by engine3d`, `o ${name}`];
  for (const p of mesh.positions) lines.push(`v ${p.x.toFixed(6)} ${p.y.toFixed(6)} ${p.z.toFixed(6)}`);
  for (const uv of mesh.uvs) lines.push(`vt ${uv.x.toFixed(6)} ${uv.y.toFixed(6)}`);
  for (const n of mesh.normals) lines.push(`vn ${n.x.toFixed(6)} ${n.y.toFixed(6)} ${n.z.toFixed(6)}`);
  for (let t = 0; t < mesh.triangleCount(); t++) {
    const { a, b, c } = mesh.getTriangle(t);
    const fmt = (i) => `${i + 1}/${i + 1}/${i + 1}`;
    lines.push(`f ${fmt(a)} ${fmt(b)} ${fmt(c)}`);
  }
  return lines.join('\n') + '\n';
}
export function exportMTL(material) {
  const lines = [`newmtl ${material.name}`];
  const fmtColor = (keyword, c) => `${keyword} ${c.r.toFixed(4)} ${c.g.toFixed(4)} ${c.b.toFixed(4)}`;
  lines.push(fmtColor('Ka', material.ambient));
  lines.push(fmtColor('Kd', material.diffuse));
  lines.push(fmtColor('Ks', material.specular));
  lines.push(fmtColor('Ke', material.emissive));
  lines.push(`Ns ${material.shininess.toFixed(2)}`);
  lines.push(`d ${material.opacity.toFixed(4)}`);
  if (material.diffuseMap) lines.push(`map_Kd ${material.diffuseMap}`);
  if (material.normalMap) lines.push(`map_Bump ${material.normalMap}`);
  return lines.join('\n') + '\n';
}
export const SAMPLE_CUBE_OBJ = [
  'o cube',
  'v -0.5 -0.5 0.5', 'v 0.5 -0.5 0.5', 'v 0.5 0.5 0.5', 'v -0.5 0.5 0.5',
  'v -0.5 -0.5 -0.5', 'v 0.5 -0.5 -0.5', 'v 0.5 0.5 -0.5', 'v -0.5 0.5 -0.5',
  'vt 0 0', 'vt 1 0', 'vt 1 1', 'vt 0 1',
  'vn 0 0 1', 'vn 0 0 -1', 'vn 1 0 0', 'vn -1 0 0', 'vn 0 1 0', 'vn 0 -1 0',
  'f 1/1/1 2/2/1 3/3/1 4/4/1',
  'f 6/1/2 5/2/2 8/3/2 7/4/2',
  'f 2/1/3 6/2/3 7/3/3 3/4/3',
  'f 5/1/4 1/2/4 4/3/4 8/4/4',
  'f 4/1/5 3/2/5 7/3/5 8/4/5',
  'f 5/1/6 6/2/6 2/3/6 1/4/6',
].join('\n');
