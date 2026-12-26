import { Vec3 } from './vec.mjs';
import { Mat4 } from './mat.mjs';
function escapeXml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
export class Camera {
  constructor(options = {}) {
    this.eye = options.eye ?? new Vec3(6, -8, 5);
    this.target = options.target ?? Vec3.zero();
    this.up = options.up ?? Vec3.unitZ();
    this.fovY = options.fovY ?? Math.PI / 4;
    this.orthographic = options.orthographic ?? false;
    this.orthoSize = options.orthoSize ?? 5;
  }
  static isometric(distance = 12) {
    const d = distance / Math.sqrt(3);
    return new Camera({ eye: new Vec3(d, -d, d), orthographic: true, orthoSize: distance / 2 });
  }
  static front(distance = 12) {
    return new Camera({ eye: new Vec3(0, -distance, 0), orthographic: true });
  }
  static top(distance = 12) {
    return new Camera({ eye: new Vec3(0, 0, distance), up: Vec3.unitY(), orthographic: true });
  }
  static side(distance = 12) {
    return new Camera({ eye: new Vec3(distance, 0, 0), orthographic: true });
  }
  viewMatrix() {
    return Mat4.lookAt(this.eye, this.target, this.up);
  }
  project(point, width, height) {
    const view = this.viewMatrix().transformPoint(point);
    let x;
    let y;
    if (this.orthographic) {
      const aspect = width / height;
      x = view.x / (this.orthoSize * aspect);
      y = view.y / this.orthoSize;
    } else {
      const depth = Math.max(-view.z, 1e-6);
      const f = 1 / Math.tan(this.fovY / 2);
      const aspect = width / height;
      x = (view.x * f) / (aspect * depth);
      y = (view.y * f) / depth;
    }
    return {
      x: ((x + 1) / 2) * width,
      y: ((1 - y) / 2) * height,
      depth: -view.z,
      view,
    };
  }
  forward() {
    return this.target.sub(this.eye).normalize();
  }
}
export function extractEdges(mesh, featureAngleDeg = null) {
  const edgeMap = mesh.edgeMap();
  const edges = [];
  for (const entry of edgeMap.values()) {
    if (featureAngleDeg !== null && entry.faces.length === 2) {
      const n1 = mesh.faceNormal(mesh.faces[entry.faces[0]]);
      const n2 = mesh.faceNormal(mesh.faces[entry.faces[1]]);
      const angle = (n1.angleTo(n2) * 180) / Math.PI;
      if (angle < featureAngleDeg) continue;
    }
    edges.push([entry.a, entry.b]);
  }
  return edges;
}
export function renderWireframeSvg(mesh, options = {}) {
  const width = options.width ?? 800;
  const height = options.height ?? 600;
  const camera = options.camera ?? Camera.isometric();
  const stroke = options.stroke ?? '#1f6feb';
  const background = options.background ?? '#ffffff';
  const strokeWidth = options.strokeWidth ?? 1;
  const edges = extractEdges(mesh, options.featureAngleDeg ?? null);
  const projected = mesh.vertices.map((v) => camera.project(v, width, height));
  const sortedEdges = edges
    .map(([a, b]) => ({ a, b, depth: (projected[a].depth + projected[b].depth) / 2 }))
    .sort((e1, e2) => e2.depth - e1.depth);
  const lines = [];
  lines.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  lines.push(`<rect width="100%" height="100%" fill="${escapeXml(background)}"/>`);
  if (options.title) lines.push(`<title>${escapeXml(options.title)}</title>`);
  for (const edge of sortedEdges) {
    const p1 = projected[edge.a];
    const p2 = projected[edge.b];
    lines.push(
      `<line x1="${p1.x.toFixed(2)}" y1="${p1.y.toFixed(2)}" x2="${p2.x.toFixed(2)}" y2="${p2.y.toFixed(2)}" stroke="${escapeXml(stroke)}" stroke-width="${strokeWidth}"/>`,
    );
  }
  if (options.showVertices) {
    for (const p of projected) {
      lines.push(`<circle cx="${p.x.toFixed(2)}" cy="${p.y.toFixed(2)}" r="2" fill="${escapeXml(stroke)}"/>`);
    }
  }
  lines.push('</svg>');
  return lines.join('\n');
}
export function renderShadedSvg(mesh, options = {}) {
  const width = options.width ?? 800;
  const height = options.height ?? 600;
  const camera = options.camera ?? new Camera();
  const lightDir = (options.lightDir ?? new Vec3(-0.5, -0.4, 1)).normalize();
  const baseColor = options.baseColor ?? [70, 130, 200];
  const background = options.background ?? '#ffffff';
  const projected = mesh.vertices.map((v) => camera.project(v, width, height));
  const faces = mesh.faces.map((face, i) => {
    const depth = face.reduce((s, idx) => s + projected[idx].depth, 0) / 3;
    return { face, depth, index: i };
  });
  faces.sort((a, b) => b.depth - a.depth);
  const lines = [];
  lines.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  lines.push(`<rect width="100%" height="100%" fill="${escapeXml(background)}"/>`);
  if (options.title) lines.push(`<title>${escapeXml(options.title)}</title>`);
  for (const { face } of faces) {
    const normal = mesh.faceNormal(face);
    const diffuse = Math.max(0, normal.dot(lightDir));
    const shade = 0.25 + 0.75 * diffuse;
    const rgb = baseColor.map((c) => Math.round(Math.max(0, Math.min(255, c * shade))));
    const points = face.map((idx) => `${projected[idx].x.toFixed(2)},${projected[idx].y.toFixed(2)}`).join(' ');
    lines.push(`<polygon points="${points}" fill="rgb(${rgb.join(',')})" stroke="rgba(0,0,0,0.15)" stroke-width="0.5"/>`);
  }
  if (options.wireframe) {
    const edges = extractEdges(mesh, options.featureAngleDeg ?? 30);
    for (const [a, b] of edges) {
      const p1 = projected[a];
      const p2 = projected[b];
      lines.push(`<line x1="${p1.x.toFixed(2)}" y1="${p1.y.toFixed(2)}" x2="${p2.x.toFixed(2)}" y2="${p2.y.toFixed(2)}" stroke="#222" stroke-width="0.7"/>`);
    }
  }
  lines.push('</svg>');
  return lines.join('\n');
}
export function renderSectionSvg(segments, plane, options = {}) {
  const width = options.width ?? 600;
  const height = options.height ?? 600;
  const padding = options.padding ?? 40;
  const local = segments.map(([a, b]) => [plane.toLocal(a), plane.toLocal(b)]);
  let minU = Infinity;
  let minV = Infinity;
  let maxU = -Infinity;
  let maxV = -Infinity;
  for (const seg of local) {
    for (const [u, v] of seg) {
      minU = Math.min(minU, u);
      minV = Math.min(minV, v);
      maxU = Math.max(maxU, u);
      maxV = Math.max(maxV, v);
    }
  }
  if (!Number.isFinite(minU)) {
    minU = -1;
    minV = -1;
    maxU = 1;
    maxV = 1;
  }
  const scale = Math.min(
    (width - 2 * padding) / Math.max(maxU - minU, 1e-9),
    (height - 2 * padding) / Math.max(maxV - minV, 1e-9),
  );
  const mapPoint = ([u, v]) => [
    padding + (u - minU) * scale,
    height - padding - (v - minV) * scale,
  ];
  const lines = [];
  lines.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  lines.push('<rect width="100%" height="100%" fill="#ffffff"/>');
  for (const seg of local) {
    const [x1, y1] = mapPoint(seg[0]);
    const [x2, y2] = mapPoint(seg[1]);
    lines.push(`<line x1="${x1.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}" stroke="#c0392b" stroke-width="1.5"/>`);
  }
  lines.push('</svg>');
  return lines.join('\n');
}
export function renderDimensionSvg(mesh, dimensions, options = {}) {
  const width = options.width ?? 800;
  const height = options.height ?? 600;
  const camera = options.camera ?? Camera.isometric();
  const base = renderWireframeSvg(mesh, { ...options, width, height, camera });
  const labels = [];
  for (const dim of dimensions) {
    if (dim.type === 'linear' && dim.a && dim.b) {
      const mid = dim.a.add(dim.b).scale(0.5);
      const p = camera.project(mid, width, height);
      labels.push(`<text x="${p.x.toFixed(1)}" y="${p.y.toFixed(1)}" font-size="13" fill="#c0392b" text-anchor="middle">${escapeXml(dim.label)}</text>`);
      const pa = camera.project(dim.a, width, height);
      const pb = camera.project(dim.b, width, height);
      labels.push(`<line x1="${pa.x.toFixed(1)}" y1="${pa.y.toFixed(1)}" x2="${pb.x.toFixed(1)}" y2="${pb.y.toFixed(1)}" stroke="#c0392b" stroke-dasharray="4 3"/>`);
    } else if (dim.label) {
      labels.push(`<text x="12" y="${20 + labels.length * 18}" font-size="13" fill="#c0392b">${escapeXml(dim.label)}</text>`);
    }
  }
  return base.replace('</svg>', `${labels.join('\n')}\n</svg>`);
}
export function projectMeshPoints(mesh, camera, width, height) {
  return mesh.vertices.map((v) => camera.project(v, width, height));
}
