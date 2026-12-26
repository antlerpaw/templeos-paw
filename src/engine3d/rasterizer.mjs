import { Vec2, Vec3, Vec4, clamp, clamp01, lerp } from './math3d.mjs';
import { Color, PALETTE16, nearestPaletteIndex } from './texture.mjs';
export class Framebuffer {
  constructor(width = 640, height = 480) {
    this.width = width;
    this.height = height;
    this.color = new Uint8ClampedArray(width * height * 4);
    this.depth = new Float32Array(width * height).fill(1);
    this.palette = new Uint8Array(width * height);
    this.stencil = new Uint8Array(width * height);
  }
  clear(color = Color.black(), depth = 1) {
    const [r, g, b, a] = color.toBytes();
    for (let i = 0; i < this.color.length; i += 4) {
      this.color[i] = r;
      this.color[i + 1] = g;
      this.color[i + 2] = b;
      this.color[i + 3] = a;
    }
    this.depth.fill(depth);
    this.stencil.fill(0);
    return this;
  }
  clearDepth(depth = 1) {
    this.depth.fill(depth);
    return this;
  }
  inBounds(x, y) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }
  index(x, y) {
    return y * this.width + x;
  }
  setPixel(x, y, color) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (!this.inBounds(ix, iy)) return false;
    const i = this.index(ix, iy) * 4;
    const [r, g, b, a] = color.toBytes();
    this.color[i] = r;
    this.color[i + 1] = g;
    this.color[i + 2] = b;
    this.color[i + 3] = a;
    return true;
  }
  getPixel(x, y) {
    const ix = clamp(Math.floor(x), 0, this.width - 1);
    const iy = clamp(Math.floor(y), 0, this.height - 1);
    const i = this.index(ix, iy) * 4;
    return Color.fromBytes(this.color[i], this.color[i + 1], this.color[i + 2], this.color[i + 3]);
  }
  blendPixel(x, y, color) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (!this.inBounds(ix, iy)) return false;
    const dst = this.getPixel(ix, iy);
    return this.setPixel(ix, iy, color.alphaOver(dst));
  }
  testAndSetDepth(x, y, depth, depthFunc = 'less') {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (!this.inBounds(ix, iy)) return false;
    const idx = this.index(ix, iy);
    const stored = this.depth[idx];
    let pass = false;
    if (depthFunc === 'less') pass = depth < stored;
    else if (depthFunc === 'lessEqual') pass = depth <= stored;
    else if (depthFunc === 'greater') pass = depth > stored;
    else if (depthFunc === 'always') pass = true;
    else if (depthFunc === 'equal') pass = Math.abs(depth - stored) < 1e-6;
    if (pass) this.depth[idx] = depth;
    return pass;
  }
  getDepth(x, y) {
    const ix = clamp(Math.floor(x), 0, this.width - 1);
    const iy = clamp(Math.floor(y), 0, this.height - 1);
    return this.depth[this.index(ix, iy)];
  }
  quantizeToPalette16(dither = false) {
    const bayer = [
      [0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5],
    ];
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        let color = this.getPixel(x, y);
        if (dither) {
          const threshold = (bayer[y % 4][x % 4] / 16 - 0.5) * 0.12;
          color = new Color(color.r + threshold, color.g + threshold, color.b + threshold, color.a);
        }
        const idx = nearestPaletteIndex(color.clamp01());
        this.palette[this.index(x, y)] = idx;
        this.setPixel(x, y, PALETTE16[idx]);
      }
    }
    return this;
  }
  paletteHistogram() {
    const hist = new Array(16).fill(0);
    for (const idx of this.palette) hist[idx]++;
    return hist;
  }
  countNonBackground(background) {
    let count = 0;
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (!this.getPixel(x, y).equals(background, 0.01)) count++;
      }
    }
    return count;
  }
  toPPM() {
    const header = `P6\n${this.width} ${this.height}\n255\n`;
    const bytes = new Uint8Array(header.length + this.width * this.height * 3);
    for (let i = 0; i < header.length; i++) bytes[i] = header.charCodeAt(i);
    let offset = header.length;
    for (let i = 0; i < this.color.length; i += 4) {
      bytes[offset++] = this.color[i];
      bytes[offset++] = this.color[i + 1];
      bytes[offset++] = this.color[i + 2];
    }
    return bytes;
  }
  blitTo(target, destX = 0, destY = 0) {
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        target.setPixel(destX + x, destY + y, this.getPixel(x, y));
      }
    }
    return target;
  }
  downscale(factor) {
    const outW = Math.floor(this.width / factor);
    const outH = Math.floor(this.height / factor);
    const out = new Framebuffer(outW, outH);
    for (let y = 0; y < outH; y++) {
      for (let x = 0; x < outW; x++) {
        let sum = Color.black();
        let count = 0;
        for (let dy = 0; dy < factor; dy++) {
          for (let dx = 0; dx < factor; dx++) {
            sum = sum.add(this.getPixel(x * factor + dx, y * factor + dy));
            count++;
          }
        }
        out.setPixel(x, y, sum.scale(1 / count));
      }
    }
    return out;
  }
}
export function edgeFunction(a, b, p) {
  return (p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x);
}
export function barycentric2D(p, a, b, c) {
  const area = edgeFunction(a, b, c);
  if (Math.abs(area) < 1e-12) return null;
  const w0 = edgeFunction(b, c, p) / area;
  const w1 = edgeFunction(c, a, p) / area;
  const w2 = edgeFunction(a, b, p) / area;
  return { w0, w1, w2 };
}
export function clipPolygonAgainstPlane(vertices, plane) {
  if (vertices.length === 0) return [];
  const output = [];
  const distance = (v) => plane.normal.dot(v.worldPos) + plane.constant;
  let prev = vertices[vertices.length - 1];
  let prevDist = distance(prev);
  for (const current of vertices) {
    const currDist = distance(current);
    if (currDist >= 0) {
      if (prevDist < 0) {
        const t = prevDist / (prevDist - currDist);
        output.push(interpolateVertex(prev, current, t));
      }
      output.push(current);
    } else if (prevDist >= 0) {
      const t = prevDist / (prevDist - currDist);
      output.push(interpolateVertex(prev, current, t));
    }
    prev = current;
    prevDist = currDist;
  }
  return output;
}
export function interpolateVertex(a, b, t) {
  return {
    clipPos: a.clipPos.lerp(b.clipPos, t),
    worldPos: a.worldPos.lerp(b.worldPos, t),
    normal: a.normal.lerp(b.normal, t).normalize(),
    uv: a.uv ? a.uv.lerp(b.uv, t) : new Vec2(0, 0),
    color: a.color && b.color ? a.color.lerp(b.color, t) : null,
    tangent: a.tangent && b.tangent ? a.tangent.lerp(b.tangent, t).normalize() : null,
  };
}
export function clipTriangleNearPlane(vertices) {
  const output = [];
  const inside = (v) => v.clipPos.w + v.clipPos.z >= 0 && v.clipPos.w > 0;
  const intersect = (a, b) => {
    const da = a.clipPos.w + a.clipPos.z;
    const db = b.clipPos.w + b.clipPos.z;
    const t = da / (da - db);
    return interpolateVertex(a, b, clamp01(t));
  };
  let prev = vertices[vertices.length - 1];
  for (const current of vertices) {
    if (inside(current)) {
      if (!inside(prev)) output.push(intersect(prev, current));
      output.push(current);
    } else if (inside(prev)) {
      output.push(intersect(prev, current));
    }
    prev = current;
  }
  return output;
}
export function drawLine(framebuffer, x0, y0, x1, y1, color, depth = 0) {
  let ax = Math.round(x0);
  let ay = Math.round(y0);
  const bx = Math.round(x1);
  const by = Math.round(y1);
  const dx = Math.abs(bx - ax);
  const dy = -Math.abs(by - ay);
  const sx = ax < bx ? 1 : -1;
  const sy = ay < by ? 1 : -1;
  let err = dx + dy;
  let drawn = 0;
  while (true) {
    if (framebuffer.testAndSetDepth(ax, ay, depth, 'lessEqual')) {
      framebuffer.setPixel(ax, ay, color);
      drawn++;
    }
    if (ax === bx && ay === by) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      ax += sx;
    }
    if (e2 <= dx) {
      err += dx;
      ay += sy;
    }
  }
  return drawn;
}
export function drawLine3D(framebuffer, a, b, color) {
  const steps = Math.ceil(Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)));
  if (steps === 0) {
    if (framebuffer.testAndSetDepth(a.x, a.y, a.depth, 'lessEqual')) framebuffer.setPixel(a.x, a.y, color);
    return 1;
  }
  let drawn = 0;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = lerp(a.x, b.x, t);
    const y = lerp(a.y, b.y, t);
    const depth = lerp(a.depth, b.depth, t);
    if (framebuffer.testAndSetDepth(x, y, depth, 'lessEqual')) {
      framebuffer.setPixel(x, y, color);
      drawn++;
    }
  }
  return drawn;
}
export function drawPoint(framebuffer, x, y, size, color, depth = 0) {
  const half = Math.floor(size / 2);
  let drawn = 0;
  for (let dy = -half; dy <= half; dy++) {
    for (let dx = -half; dx <= half; dx++) {
      if (dx * dx + dy * dy > half * half + half) continue;
      if (framebuffer.testAndSetDepth(x + dx, y + dy, depth, 'lessEqual')) {
        framebuffer.setPixel(x + dx, y + dy, color);
        drawn++;
      }
    }
  }
  return drawn;
}
export function rasterizeTriangle(framebuffer, verts, fragmentShader, options = {}) {
  const [v0, v1, v2] = verts;
  const area = edgeFunction(v0.screen, v1.screen, v2.screen);
  if (Math.abs(area) < 1e-9) return 0;
  if (options.cullBackFaces && area < 0) return 0;
  if (options.cullFrontFaces && area > 0) return 0;
  const minX = Math.max(0, Math.floor(Math.min(v0.screen.x, v1.screen.x, v2.screen.x)));
  const maxX = Math.min(framebuffer.width - 1, Math.ceil(Math.max(v0.screen.x, v1.screen.x, v2.screen.x)));
  const minY = Math.max(0, Math.floor(Math.min(v0.screen.y, v1.screen.y, v2.screen.y)));
  const maxY = Math.min(framebuffer.height - 1, Math.ceil(Math.max(v0.screen.y, v1.screen.y, v2.screen.y)));
  const depthFunc = options.depthFunc ?? 'less';
  const depthWrite = options.depthWrite ?? true;
  const blend = options.blend ?? false;
  let drawn = 0;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const p = { x: x + 0.5, y: y + 0.5 };
      const bary = barycentric2D(p, v0.screen, v1.screen, v2.screen);
      if (!bary) continue;
      if (bary.w0 < -1e-9 || bary.w1 < -1e-9 || bary.w2 < -1e-9) continue;
      const invW = bary.w0 * v0.invW + bary.w1 * v1.invW + bary.w2 * v2.invW;
      if (invW <= 0) continue;
      const depth = bary.w0 * v0.depth + bary.w1 * v1.depth + bary.w2 * v2.depth;
      if (depth < 0 || depth > 1) continue;
      const idx = framebuffer.index(x, y);
      const stored = framebuffer.depth[idx];
      let pass = false;
      if (depthFunc === 'less') pass = depth < stored;
      else if (depthFunc === 'lessEqual') pass = depth <= stored;
      else if (depthFunc === 'always') pass = true;
      if (!pass) continue;
      const pw0 = (bary.w0 * v0.invW) / invW;
      const pw1 = (bary.w1 * v1.invW) / invW;
      const pw2 = (bary.w2 * v2.invW) / invW;
      const worldPos = new Vec3(
        pw0 * v0.worldPos.x + pw1 * v1.worldPos.x + pw2 * v2.worldPos.x,
        pw0 * v0.worldPos.y + pw1 * v1.worldPos.y + pw2 * v2.worldPos.y,
        pw0 * v0.worldPos.z + pw1 * v1.worldPos.z + pw2 * v2.worldPos.z,
      );
      const normal = new Vec3(
        pw0 * v0.normal.x + pw1 * v1.normal.x + pw2 * v2.normal.x,
        pw0 * v0.normal.y + pw1 * v1.normal.y + pw2 * v2.normal.y,
        pw0 * v0.normal.z + pw1 * v1.normal.z + pw2 * v2.normal.z,
      ).normalize();
      const uv = new Vec2(
        pw0 * v0.uv.x + pw1 * v1.uv.x + pw2 * v2.uv.x,
        pw0 * v0.uv.y + pw1 * v1.uv.y + pw2 * v2.uv.y,
      );
      let vertexColor = null;
      if (v0.color && v1.color && v2.color) {
        vertexColor = new Color(
          pw0 * v0.color.r + pw1 * v1.color.r + pw2 * v2.color.r,
          pw0 * v0.color.g + pw1 * v1.color.g + pw2 * v2.color.g,
          pw0 * v0.color.b + pw1 * v1.color.b + pw2 * v2.color.b,
          pw0 * v0.color.a + pw1 * v1.color.a + pw2 * v2.color.a,
        );
      }
      const fragment = { x, y, depth, worldPos, normal, uv, vertexColor, bary, pw: [pw0, pw1, pw2], invW };
      const color = fragmentShader(fragment);
      if (!color) continue;
      if (depthWrite) framebuffer.depth[idx] = depth;
      if (blend || color.a < 1) framebuffer.blendPixel(x, y, color);
      else framebuffer.setPixel(x, y, color);
      drawn++;
    }
  }
  return drawn;
}
export function projectVertex(clipPos, worldPos, normal, uv, color, width, height, tangent = null) {
  const invW = clipPos.w !== 0 ? 1 / clipPos.w : 0;
  const ndcX = clipPos.x * invW;
  const ndcY = clipPos.y * invW;
  const ndcZ = clipPos.z * invW;
  return {
    screen: { x: (ndcX * 0.5 + 0.5) * width, y: (1 - (ndcY * 0.5 + 0.5)) * height },
    depth: ndcZ * 0.5 + 0.5,
    invW,
    clipPos,
    worldPos,
    normal,
    uv: uv ?? new Vec2(0, 0),
    color,
    tangent,
  };
}
export function drawWireframeTriangle(framebuffer, verts, color) {
  let drawn = 0;
  const pairs = [[0, 1], [1, 2], [2, 0]];
  for (const [i, j] of pairs) {
    const a = { x: verts[i].screen.x, y: verts[i].screen.y, depth: verts[i].depth };
    const b = { x: verts[j].screen.x, y: verts[j].screen.y, depth: verts[j].depth };
    drawn += drawLine3D(framebuffer, a, b, color);
  }
  return drawn;
}
export function fillRect(framebuffer, x, y, w, h, color) {
  let drawn = 0;
  for (let py = Math.floor(y); py < y + h; py++) {
    for (let px = Math.floor(x); px < x + w; px++) {
      if (framebuffer.setPixel(px, py, color)) drawn++;
    }
  }
  return drawn;
}
export function drawRectOutline(framebuffer, x, y, w, h, color) {
  let drawn = 0;
  drawn += drawLine(framebuffer, x, y, x + w, y, color, 0);
  drawn += drawLine(framebuffer, x + w, y, x + w, y + h, color, 0);
  drawn += drawLine(framebuffer, x + w, y + h, x, y + h, color, 0);
  drawn += drawLine(framebuffer, x, y + h, x, y, color, 0);
  return drawn;
}
export function applyTonemapReinhard(framebuffer, exposure = 1) {
  for (let y = 0; y < framebuffer.height; y++) {
    for (let x = 0; x < framebuffer.width; x++) {
      const c = framebuffer.getPixel(x, y).scale(exposure);
      const mapped = new Color(c.r / (1 + c.r), c.g / (1 + c.g), c.b / (1 + c.b), c.a);
      framebuffer.setPixel(x, y, mapped);
    }
  }
  return framebuffer;
}
export function applyTonemapACES(framebuffer, exposure = 1) {
  const aces = (v) => clamp01((v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14));
  for (let y = 0; y < framebuffer.height; y++) {
    for (let x = 0; x < framebuffer.width; x++) {
      const c = framebuffer.getPixel(x, y).scale(exposure);
      framebuffer.setPixel(x, y, new Color(aces(c.r), aces(c.g), aces(c.b), c.a));
    }
  }
  return framebuffer;
}
export function applyGamma(framebuffer, gamma = 2.2) {
  for (let y = 0; y < framebuffer.height; y++) {
    for (let x = 0; x < framebuffer.width; x++) {
      framebuffer.setPixel(x, y, framebuffer.getPixel(x, y).gammaCorrect(gamma));
    }
  }
  return framebuffer;
}
export function applyVignette(framebuffer, strength = 0.4, radius = 0.75) {
  const cx = framebuffer.width / 2;
  const cy = framebuffer.height / 2;
  const maxDist = Math.hypot(cx, cy);
  for (let y = 0; y < framebuffer.height; y++) {
    for (let x = 0; x < framebuffer.width; x++) {
      const dist = Math.hypot(x - cx, y - cy) / maxDist;
      const factor = 1 - strength * Math.pow(clamp01((dist - radius * 0.5) / (1 - radius * 0.5)), 2);
      const c = framebuffer.getPixel(x, y);
      framebuffer.setPixel(x, y, new Color(c.r * factor, c.g * factor, c.b * factor, c.a));
    }
  }
  return framebuffer;
}
export function applyBoxBlur(framebuffer, radius = 1) {
  const src = new Framebuffer(framebuffer.width, framebuffer.height);
  src.color.set(framebuffer.color);
  for (let y = 0; y < framebuffer.height; y++) {
    for (let x = 0; x < framebuffer.width; x++) {
      let sum = Color.black();
      let count = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          sum = sum.add(src.getPixel(x + dx, y + dy));
          count++;
        }
      }
      framebuffer.setPixel(x, y, sum.scale(1 / count));
    }
  }
  return framebuffer;
}
export function applySharpen(framebuffer, amount = 1) {
  const src = new Framebuffer(framebuffer.width, framebuffer.height);
  src.color.set(framebuffer.color);
  for (let y = 0; y < framebuffer.height; y++) {
    for (let x = 0; x < framebuffer.width; x++) {
      const center = src.getPixel(x, y);
      const neighbors = src.getPixel(x - 1, y).add(src.getPixel(x + 1, y)).add(src.getPixel(x, y - 1)).add(src.getPixel(x, y + 1));
      const sharpened = center.scale(1 + 4 * amount).sub(neighbors.scale(amount));
      framebuffer.setPixel(x, y, sharpened.clamp01());
    }
  }
  return framebuffer;
}
export function applyGrayscale(framebuffer, amount = 1) {
  for (let y = 0; y < framebuffer.height; y++) {
    for (let x = 0; x < framebuffer.width; x++) {
      const c = framebuffer.getPixel(x, y);
      framebuffer.setPixel(x, y, c.lerp(c.grayscale(), amount));
    }
  }
  return framebuffer;
}
export function applyDepthVisualization(framebuffer, near = 0.1, far = 100) {
  for (let y = 0; y < framebuffer.height; y++) {
    for (let x = 0; x < framebuffer.width; x++) {
      const depth = framebuffer.getDepth(x, y);
      const linear = (2 * near) / (far + near - depth * 2 * (far - near) + (far - near));
      const shade = clamp01(1 - linear);
      framebuffer.setPixel(x, y, new Color(shade, shade, shade));
    }
  }
  return framebuffer;
}
export function applyScanlines(framebuffer, strength = 0.2, period = 2) {
  for (let y = 0; y < framebuffer.height; y++) {
    if (y % period !== 0) continue;
    for (let x = 0; x < framebuffer.width; x++) {
      const c = framebuffer.getPixel(x, y);
      framebuffer.setPixel(x, y, c.scale(1 - strength));
    }
  }
  return framebuffer;
}
export function applyChromaticAberration(framebuffer, offset = 2) {
  const src = new Framebuffer(framebuffer.width, framebuffer.height);
  src.color.set(framebuffer.color);
  for (let y = 0; y < framebuffer.height; y++) {
    for (let x = 0; x < framebuffer.width; x++) {
      const r = src.getPixel(x + offset, y).r;
      const g = src.getPixel(x, y).g;
      const b = src.getPixel(x - offset, y).b;
      framebuffer.setPixel(x, y, new Color(r, g, b));
    }
  }
  return framebuffer;
}
export function applyPosterize(framebuffer, levels = 4) {
  const steps = Math.max(2, levels);
  for (let y = 0; y < framebuffer.height; y++) {
    for (let x = 0; x < framebuffer.width; x++) {
      const c = framebuffer.getPixel(x, y);
      const q = (v) => Math.round(v * (steps - 1)) / (steps - 1);
      framebuffer.setPixel(x, y, new Color(q(c.r), q(c.g), q(c.b), c.a));
    }
  }
  return framebuffer;
}
