import { clamp, checksumBytes } from "./memory.mjs";
export const PVR_WIDTH = 640;
export const PVR_HEIGHT = 480;
export const TILE_SIZE = 32;
export const LIST_OPAQUE = 0;
export const LIST_OPAQUE_MODIFIER = 1;
export const LIST_TRANSLUCENT = 2;
export const LIST_TRANSLUCENT_MODIFIER = 3;
export const LIST_PUNCH_THROUGH = 4;
export const BLEND_ZERO = 0;
export const BLEND_ONE = 1;
export const BLEND_SRC_COLOR = 2;
export const BLEND_INV_SRC_COLOR = 3;
export const BLEND_SRC_ALPHA = 4;
export const BLEND_INV_SRC_ALPHA = 5;
export const BLEND_DST_ALPHA = 6;
export const BLEND_INV_DST_ALPHA = 7;
export const DEPTH_NEVER = 0;
export const DEPTH_LESS = 1;
export const DEPTH_EQUAL = 2;
export const DEPTH_LEQUAL = 3;
export const DEPTH_GREATER = 4;
export const DEPTH_NOTEQUAL = 5;
export const DEPTH_GEQUAL = 6;
export const DEPTH_ALWAYS = 7;
export const TEX_RGB565 = 0;
export const TEX_ARGB1555 = 1;
export const TEX_ARGB4444 = 2;
export const TEX_ARGB8888 = 3;
export const TEX_PALETTE4 = 4;
export const TEX_PALETTE8 = 5;
export const TEX_YUV422 = 6;
export function packRGBA(r, g, b, a = 255) {
  return ((clamp(a, 0, 255) << 24) | (clamp(r, 0, 255) << 16) | (clamp(g, 0, 255) << 8) | clamp(b, 0, 255)) >>> 0;
}
export function unpackRGBA(color) {
  return {
    a: (color >>> 24) & 0xff,
    r: (color >> 16) & 0xff,
    g: (color >> 8) & 0xff,
    b: color & 0xff,
  };
}
export function decodeRGB565(value) {
  const r5 = (value >> 11) & 31;
  const g6 = (value >> 5) & 63;
  const b5 = value & 31;
  return packRGBA((r5 << 3) | (r5 >> 2), (g6 << 2) | (g6 >> 4), (b5 << 3) | (b5 >> 2), 255);
}
export function decodeARGB1555(value) {
  const a = (value & 0x8000) ? 255 : 0;
  const r5 = (value >> 10) & 31;
  const g5 = (value >> 5) & 31;
  const b5 = value & 31;
  return packRGBA((r5 << 3) | (r5 >> 2), (g5 << 3) | (g5 >> 2), (b5 << 3) | (b5 >> 2), a);
}
export function decodeARGB4444(value) {
  const a4 = (value >> 12) & 15;
  const r4 = (value >> 8) & 15;
  const g4 = (value >> 4) & 15;
  const b4 = value & 15;
  return packRGBA((r4 << 4) | r4, (g4 << 4) | g4, (b4 << 4) | b4, (a4 << 4) | a4);
}
export function encodeRGB565(color) {
  const c = unpackRGBA(color);
  return ((c.r >> 3) << 11) | ((c.g >> 2) << 5) | (c.b >> 3);
}
export function encodeARGB4444(color) {
  const c = unpackRGBA(color);
  return ((c.a >> 4) << 12) | ((c.r >> 4) << 8) | ((c.g >> 4) << 4) | (c.b >> 4);
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function lerpColor(c1, c2, t) {
  const a = unpackRGBA(c1);
  const b = unpackRGBA(c2);
  return packRGBA(lerp(a.r, b.r, t), lerp(a.g, b.g, t), lerp(a.b, b.b, t), lerp(a.a, b.a, t));
}
export function modulateColor(c1, c2) {
  const a = unpackRGBA(c1);
  const b = unpackRGBA(c2);
  return packRGBA(a.r * b.r / 255, a.g * b.g / 255, a.b * b.b / 255, a.a * b.a / 255);
}
export function identityMatrix() {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}
export function multiplyMatrix(a, b) {
  const out = new Float32Array(16);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        sum += a[k * 4 + row] * b[col * 4 + k];
      }
      out[col * 4 + row] = sum;
    }
  }
  return out;
}
export function transformPoint(matrix, x, y, z, w = 1) {
  const ox = matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12] * w;
  const oy = matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13] * w;
  const oz = matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14] * w;
  const ow = matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15] * w;
  return { x: ox, y: oy, z: oz, w: ow };
}
export function perspectiveMatrix(fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2);
  const out = new Float32Array(16);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) / (near - far);
  out[11] = -1;
  out[14] = (2 * far * near) / (near - far);
  return out;
}
export function orthographicMatrix(left, right, bottom, top, near, far) {
  const out = identityMatrix();
  out[0] = 2 / (right - left);
  out[5] = 2 / (top - bottom);
  out[10] = -2 / (far - near);
  out[12] = -(right + left) / (right - left);
  out[13] = -(top + bottom) / (top - bottom);
  out[14] = -(far + near) / (far - near);
  return out;
}
export function translationMatrix(x, y, z) {
  const out = identityMatrix();
  out[12] = x;
  out[13] = y;
  out[14] = z;
  return out;
}
export function scaleMatrix(x, y, z) {
  const out = identityMatrix();
  out[0] = x;
  out[5] = y;
  out[10] = z;
  return out;
}
export function rotationXMatrix(angle) {
  const out = identityMatrix();
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  out[5] = c;
  out[6] = s;
  out[9] = -s;
  out[10] = c;
  return out;
}
export function rotationYMatrix(angle) {
  const out = identityMatrix();
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  out[0] = c;
  out[2] = -s;
  out[8] = s;
  out[10] = c;
  return out;
}
export function rotationZMatrix(angle) {
  const out = identityMatrix();
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  out[0] = c;
  out[1] = s;
  out[4] = -s;
  out[5] = c;
  return out;
}
export function lookAtMatrix(eye, center, up) {
  const zx = eye.x - center.x;
  const zy = eye.y - center.y;
  const zz = eye.z - center.z;
  const zl = Math.hypot(zx, zy, zz) || 1;
  const z = { x: zx / zl, y: zy / zl, z: zz / zl };
  const xx = up.y * z.z - up.z * z.y;
  const xy = up.z * z.x - up.x * z.z;
  const xz = up.x * z.y - up.y * z.x;
  const xl = Math.hypot(xx, xy, xz) || 1;
  const x = { x: xx / xl, y: xy / xl, z: xz / xl };
  const y = {
    x: z.y * x.z - z.z * x.y,
    y: z.z * x.x - z.x * x.z,
    z: z.x * x.y - z.y * x.x,
  };
  const out = identityMatrix();
  out[0] = x.x;
  out[4] = x.y;
  out[8] = x.z;
  out[1] = y.x;
  out[5] = y.y;
  out[9] = y.z;
  out[2] = z.x;
  out[6] = z.y;
  out[10] = z.z;
  out[12] = -(x.x * eye.x + x.y * eye.y + x.z * eye.z);
  out[13] = -(y.x * eye.x + y.y * eye.y + y.z * eye.z);
  out[14] = -(z.x * eye.x + z.y * eye.y + z.z * eye.z);
  return out;
}
export class Texture {
  constructor(width, height, format = TEX_ARGB8888, data = null) {
    this.width = width;
    this.height = height;
    this.format = format;
    this.data = data || new Uint8Array(width * height * 4);
    this.palette = new Uint32Array(256);
    this.wrapU = "repeat";
    this.wrapV = "repeat";
    this.filter = "nearest";
    this.twiddled = false;
  }
  static fromPixels(width, height, pixels) {
    const tex = new Texture(width, height, TEX_ARGB8888);
    for (let i = 0; i < pixels.length; i++) {
      const c = unpackRGBA(pixels[i]);
      tex.data[i * 4] = c.r;
      tex.data[i * 4 + 1] = c.g;
      tex.data[i * 4 + 2] = c.b;
      tex.data[i * 4 + 3] = c.a;
    }
    return tex;
  }
  static checker(width, height, c1, c2, cell = 8) {
    const pixels = [];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const on = ((Math.floor(x / cell) + Math.floor(y / cell)) % 2) === 0;
        pixels.push(on ? c1 : c2);
      }
    }
    return Texture.fromPixels(width, height, pixels);
  }
  setPixel(x, y, color) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const c = unpackRGBA(color);
    const i = (y * this.width + x) * 4;
    this.data[i] = c.r;
    this.data[i + 1] = c.g;
    this.data[i + 2] = c.b;
    this.data[i + 3] = c.a;
  }
  getPixel(x, y) {
    const xx = clamp(x, 0, this.width - 1);
    const yy = clamp(y, 0, this.height - 1);
    if (this.format === TEX_RGB565) {
      const i = (yy * this.width + xx) * 2;
      return decodeRGB565(this.data[i] | (this.data[i + 1] << 8));
    }
    if (this.format === TEX_ARGB4444) {
      const i = (yy * this.width + xx) * 2;
      return decodeARGB4444(this.data[i] | (this.data[i + 1] << 8));
    }
    if (this.format === TEX_ARGB1555) {
      const i = (yy * this.width + xx) * 2;
      return decodeARGB1555(this.data[i] | (this.data[i + 1] << 8));
    }
    if (this.format === TEX_PALETTE8) {
      return this.palette[this.data[yy * this.width + xx]] >>> 0;
    }
    if (this.format === TEX_PALETTE4) {
      const byte = this.data[Math.floor((yy * this.width + xx) / 2)];
      const idx = ((yy * this.width + xx) % 2) ? (byte >> 4) : (byte & 15);
      return this.palette[idx] >>> 0;
    }
    const i = (yy * this.width + xx) * 4;
    return packRGBA(this.data[i], this.data[i + 1], this.data[i + 2], this.data[i + 3]);
  }
  wrapCoordinate(value, mode) {
    if (mode === "clamp") return clamp(value, 0, 1);
    if (mode === "mirror") {
      const t = Math.abs(value) % 2;
      return t > 1 ? 2 - t : t;
    }
    return value - Math.floor(value);
  }
  sample(u, v) {
    const uu = this.wrapCoordinate(u, this.wrapU);
    const vv = this.wrapCoordinate(v, this.wrapV);
    if (this.filter === "bilinear") {
      const x = uu * (this.width - 1);
      const y = vv * (this.height - 1);
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const x1 = Math.min(this.width - 1, x0 + 1);
      const y1 = Math.min(this.height - 1, y0 + 1);
      const fx = x - x0;
      const fy = y - y0;
      const top = lerpColor(this.getPixel(x0, y0), this.getPixel(x1, y0), fx);
      const bottom = lerpColor(this.getPixel(x0, y1), this.getPixel(x1, y1), fx);
      return lerpColor(top, bottom, fy);
    }
    const x = Math.min(this.width - 1, Math.floor(uu * this.width));
    const y = Math.min(this.height - 1, Math.floor(vv * this.height));
    return this.getPixel(x, y);
  }
  generateMipmaps() {
    const levels = [this];
    let current = this;
    while (current.width > 1 || current.height > 1) {
      const w = Math.max(1, Math.floor(current.width / 2));
      const h = Math.max(1, Math.floor(current.height / 2));
      const next = new Texture(w, h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const c = current.getPixel(x * 2, y * 2);
          next.setPixel(x, y, c);
        }
      }
      levels.push(next);
      current = next;
    }
    this.mipmaps = levels;
    return levels;
  }
}
export function twiddleIndex(x, y) {
  let index = 0;
  for (let bit = 0; bit < 10; bit++) {
    index |= ((x >> bit) & 1) << (bit * 2);
    index |= ((y >> bit) & 1) << (bit * 2 + 1);
  }
  return index;
}
export function untwiddle(data, width, height, bytesPerPixel = 2) {
  const out = new Uint8Array(width * height * bytesPerPixel);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const src = twiddleIndex(x, y) * bytesPerPixel;
      const dst = (y * width + x) * bytesPerPixel;
      for (let b = 0; b < bytesPerPixel; b++) out[dst + b] = data[src + b] || 0;
    }
  }
  return out;
}
export class PowerVR {
  constructor(options = {}) {
    this.width = options.width || PVR_WIDTH;
    this.height = options.height || PVR_HEIGHT;
    this.framebuffer = new Uint32Array(this.width * this.height);
    this.zbuffer = new Float32Array(this.width * this.height);
    this.textures = new Map();
    this.nextTextureId = 1;
    this.lists = [[], [], [], [], []];
    this.currentList = LIST_OPAQUE;
    this.registers = new Uint32Array(0x200);
    this.clearColor = packRGBA(0, 0, 32, 255);
    this.clearDepth = 1;
    this.scissor = { x: 0, y: 0, width: this.width, height: this.height };
    this.viewport = { x: 0, y: 0, width: this.width, height: this.height };
    this.fogEnabled = false;
    this.fogColor = packRGBA(128, 128, 128, 255);
    this.fogDensity = 0.01;
    this.alphaTestEnabled = false;
    this.alphaThreshold = 0;
    this.frameCount = 0;
    this.vblank = false;
    this.scanline = 0;
    this.trianglesDrawn = 0;
    this.pixelsDrawn = 0;
    this.culledTriangles = 0;
    this.modelView = identityMatrix();
    this.projection = identityMatrix();
    this.textureMatrix = identityMatrix();
    this.clear();
  }
  clear(color = this.clearColor, depth = this.clearDepth) {
    this.framebuffer.fill(color >>> 0);
    this.zbuffer.fill(depth);
  }
  createTexture(width, height, format, data) {
    const id = this.nextTextureId++;
    const tex = new Texture(width, height, format, data);
    this.textures.set(id, tex);
    return id;
  }
  uploadTexture(id, texture) {
    this.textures.set(id, texture);
    if (id >= this.nextTextureId) this.nextTextureId = id + 1;
    return id;
  }
  getTexture(id) {
    return this.textures.get(id) || null;
  }
  deleteTexture(id) {
    return this.textures.delete(id);
  }
  setScissor(x, y, width, height) {
    this.scissor = { x, y, width, height };
  }
  setViewport(x, y, width, height) {
    this.viewport = { x, y, width, height };
  }
  beginList(list) {
    this.currentList = list;
  }
  submitTriangle(vertices, options = {}) {
    const tri = {
      vertices: vertices.map((v) => ({ ...v })),
      textureId: options.textureId || 0,
      blendSrc: options.blendSrc !== undefined ? options.blendSrc : BLEND_SRC_ALPHA,
      blendDst: options.blendDst !== undefined ? options.blendDst : BLEND_INV_SRC_ALPHA,
      depthFunc: options.depthFunc !== undefined ? options.depthFunc : DEPTH_LEQUAL,
      depthWrite: options.depthWrite !== false,
      cull: options.cull || "none",
      shade: options.shade || "gouraud",
      list: options.list !== undefined ? options.list : this.currentList,
    };
    this.lists[tri.list].push(tri);
    return tri;
  }
  submitQuad(a, b, c, d, options = {}) {
    this.submitTriangle([a, b, c], options);
    this.submitTriangle([a, c, d], options);
    return 2;
  }
  submitStrip(vertices, options = {}) {
    let count = 0;
    for (let i = 2; i < vertices.length; i++) {
      if (i % 2 === 0) this.submitTriangle([vertices[i - 2], vertices[i - 1], vertices[i]], options);
      else this.submitTriangle([vertices[i - 1], vertices[i - 2], vertices[i]], options);
      count++;
    }
    return count;
  }
  submitFan(vertices, options = {}) {
    let count = 0;
    for (let i = 2; i < vertices.length; i++) {
      this.submitTriangle([vertices[0], vertices[i - 1], vertices[i]], options);
      count++;
    }
    return count;
  }
  transformVertex(vertex) {
    if (vertex.screen === true) {
      return {
        x: vertex.x,
        y: vertex.y,
        z: vertex.z !== undefined ? vertex.z : 0.5,
        w: 1,
        u: vertex.u || 0,
        v: vertex.v || 0,
        color: vertex.color !== undefined ? vertex.color : 0xffffffff,
        offsetColor: vertex.offsetColor || 0,
      };
    }
    const mvp = multiplyMatrix(this.projection, this.modelView);
    const clip = transformPoint(mvp, vertex.x, vertex.y, vertex.z || 0, vertex.w || 1);
    const invW = clip.w !== 0 ? 1 / clip.w : 1;
    const ndcX = clip.x * invW;
    const ndcY = clip.y * invW;
    const ndcZ = clip.z * invW;
    return {
      x: this.viewport.x + (ndcX + 1) * 0.5 * this.viewport.width,
      y: this.viewport.y + (1 - ndcY) * 0.5 * this.viewport.height,
      z: ndcZ * 0.5 + 0.5,
      w: invW,
      u: vertex.u || 0,
      v: vertex.v || 0,
      color: vertex.color !== undefined ? vertex.color : 0xffffffff,
      offsetColor: vertex.offsetColor || 0,
    };
  }
  depthPass(func, incoming, stored) {
    if (func === DEPTH_NEVER) return false;
    if (func === DEPTH_LESS) return incoming < stored;
    if (func === DEPTH_EQUAL) return incoming === stored;
    if (func === DEPTH_LEQUAL) return incoming <= stored;
    if (func === DEPTH_GREATER) return incoming > stored;
    if (func === DEPTH_NOTEQUAL) return incoming !== stored;
    if (func === DEPTH_GEQUAL) return incoming >= stored;
    return true;
  }
  blendFactor(factor, src, dst) {
    if (factor === BLEND_ZERO) return { r: 0, g: 0, b: 0, a: 0 };
    if (factor === BLEND_ONE) return { r: 1, g: 1, b: 1, a: 1 };
    if (factor === BLEND_SRC_COLOR) return { r: src.r / 255, g: src.g / 255, b: src.b / 255, a: src.a / 255 };
    if (factor === BLEND_INV_SRC_COLOR) return { r: 1 - src.r / 255, g: 1 - src.g / 255, b: 1 - src.b / 255, a: 1 - src.a / 255 };
    if (factor === BLEND_SRC_ALPHA) return { r: src.a / 255, g: src.a / 255, b: src.a / 255, a: src.a / 255 };
    if (factor === BLEND_INV_SRC_ALPHA) return { r: 1 - src.a / 255, g: 1 - src.a / 255, b: 1 - src.a / 255, a: 1 - src.a / 255 };
    if (factor === BLEND_DST_ALPHA) return { r: dst.a / 255, g: dst.a / 255, b: dst.a / 255, a: dst.a / 255 };
    return { r: 1 - dst.a / 255, g: 1 - dst.a / 255, b: 1 - dst.a / 255, a: 1 - dst.a / 255 };
  }
  blendColors(srcColor, dstColor, srcFactor, dstFactor) {
    const src = unpackRGBA(srcColor);
    const dst = unpackRGBA(dstColor);
    const sf = this.blendFactor(srcFactor, src, dst);
    const df = this.blendFactor(dstFactor, src, dst);
    return packRGBA(
      src.r * sf.r + dst.r * df.r,
      src.g * sf.g + dst.g * df.g,
      src.b * sf.b + dst.b * df.b,
      src.a * sf.a + dst.a * df.a
    );
  }
  applyFog(color, depth) {
    if (!this.fogEnabled) return color;
    const factor = clamp(1 - Math.exp(-this.fogDensity * depth * 100), 0, 1);
    return lerpColor(color, this.fogColor, factor);
  }
  rasterizeTriangle(tri) {
    const verts = tri.vertices.map((v) => this.transformVertex(v));
    const [a, b, c] = verts;
    const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (area === 0) {
      this.culledTriangles++;
      return 0;
    }
    if (tri.cull === "back" && area < 0) {
      this.culledTriangles++;
      return 0;
    }
    if (tri.cull === "front" && area > 0) {
      this.culledTriangles++;
      return 0;
    }
    const minX = Math.max(this.scissor.x, Math.floor(Math.min(a.x, b.x, c.x)));
    const maxX = Math.min(this.scissor.x + this.scissor.width - 1, Math.ceil(Math.max(a.x, b.x, c.x)));
    const minY = Math.max(this.scissor.y, Math.floor(Math.min(a.y, b.y, c.y)));
    const maxY = Math.min(this.scissor.y + this.scissor.height - 1, Math.ceil(Math.max(a.y, b.y, c.y)));
    const texture = tri.textureId ? this.getTexture(tri.textureId) : null;
    let drawn = 0;
    for (let y = minY; y <= maxY; y++) {
      if (y < 0 || y >= this.height) continue;
      for (let x = minX; x <= maxX; x++) {
        if (x < 0 || x >= this.width) continue;
        const px = x + 0.5;
        const py = y + 0.5;
        const w0 = ((b.x - px) * (c.y - py) - (b.y - py) * (c.x - px)) / area;
        const w1 = ((c.x - px) * (a.y - py) - (c.y - py) * (a.x - px)) / area;
        const w2 = 1 - w0 - w1;
        const inside = area > 0
          ? (w0 >= -0.001 && w1 >= -0.001 && w2 >= -0.001)
          : (w0 <= 0.001 && w1 <= 0.001 && w2 <= 0.001);
        const bary = area > 0 ? [w0, w1, w2] : [-w0, -w1, -w2];
        const sum = bary[0] + bary[1] + bary[2];
        if (sum === 0) continue;
        const ba = bary[0] / sum;
        const bb = bary[1] / sum;
        const bc = bary[2] / sum;
        if (ba < -0.01 || bb < -0.01 || bc < -0.01) continue;
        if (!inside && (ba < 0 || bb < 0 || bc < 0)) continue;
        const depth = a.z * ba + b.z * bb + c.z * bc;
        const index = y * this.width + x;
        if (!this.depthPass(tri.depthFunc, depth, this.zbuffer[index])) continue;
        const invW = a.w * ba + b.w * bb + c.w * bc;
        const persp = invW !== 0 ? 1 / invW : 1;
        const u = (a.u * a.w * ba + b.u * b.w * bb + c.u * c.w * bc) * persp;
        const v = (a.v * a.w * ba + b.v * b.w * bb + c.v * c.w * bc) * persp;
        let color;
        if (tri.shade === "flat") {
          color = a.color;
        } else {
          const ca = unpackRGBA(a.color);
          const cb = unpackRGBA(b.color);
          const cc = unpackRGBA(c.color);
          color = packRGBA(
            ca.r * ba + cb.r * bb + cc.r * bc,
            ca.g * ba + cb.g * bb + cc.g * bc,
            ca.b * ba + cb.b * bb + cc.b * bc,
            ca.a * ba + cb.a * bb + cc.a * bc
          );
        }
        if (texture) {
          const texel = texture.sample(u, v);
          color = modulateColor(color, texel);
        }
        const offset = a.offsetColor || b.offsetColor || c.offsetColor;
        if (offset) {
          const oc = unpackRGBA(offset);
          const cc2 = unpackRGBA(color);
          color = packRGBA(cc2.r + oc.r, cc2.g + oc.g, cc2.b + oc.b, cc2.a);
        }
        if (this.alphaTestEnabled && unpackRGBA(color).a <= this.alphaThreshold) continue;
        if (tri.list === LIST_PUNCH_THROUGH && unpackRGBA(color).a < 128) continue;
        color = this.applyFog(color, depth);
        if (tri.list === LIST_TRANSLUCENT || tri.list === LIST_TRANSLUCENT_MODIFIER) {
          color = this.blendColors(color, this.framebuffer[index], tri.blendSrc, tri.blendDst);
        } else if (unpackRGBA(color).a < 255 && tri.blendSrc !== BLEND_ONE) {
          color = this.blendColors(color, this.framebuffer[index], tri.blendSrc, tri.blendDst);
        }
        this.framebuffer[index] = color >>> 0;
        if (tri.depthWrite) this.zbuffer[index] = depth;
        drawn++;
        this.pixelsDrawn++;
      }
    }
    this.trianglesDrawn++;
    return drawn;
  }
  tileBins() {
    const tilesX = Math.ceil(this.width / TILE_SIZE);
    const tilesY = Math.ceil(this.height / TILE_SIZE);
    const bins = new Array(tilesX * tilesY);
    for (let i = 0; i < bins.length; i++) bins[i] = [];
    for (const list of this.lists) {
      for (const tri of list) {
        const verts = tri.vertices.map((v) => this.transformVertex(v));
        const minX = Math.min(verts[0].x, verts[1].x, verts[2].x);
        const maxX = Math.max(verts[0].x, verts[1].x, verts[2].x);
        const minY = Math.min(verts[0].y, verts[1].y, verts[2].y);
        const maxY = Math.max(verts[0].y, verts[1].y, verts[2].y);
        const tx0 = clamp(Math.floor(minX / TILE_SIZE), 0, tilesX - 1);
        const tx1 = clamp(Math.floor(maxX / TILE_SIZE), 0, tilesX - 1);
        const ty0 = clamp(Math.floor(minY / TILE_SIZE), 0, tilesY - 1);
        const ty1 = clamp(Math.floor(maxY / TILE_SIZE), 0, tilesY - 1);
        for (let ty = ty0; ty <= ty1; ty++) {
          for (let tx = tx0; tx <= tx1; tx++) {
            bins[ty * tilesX + tx].push(tri);
          }
        }
      }
    }
    return { bins, tilesX, tilesY };
  }
  render() {
    this.clear();
    const order = [LIST_OPAQUE, LIST_PUNCH_THROUGH, LIST_OPAQUE_MODIFIER, LIST_TRANSLUCENT, LIST_TRANSLUCENT_MODIFIER];
    for (const listIndex of order) {
      const list = this.lists[listIndex].slice();
      if (listIndex === LIST_TRANSLUCENT) {
        list.sort((t1, t2) => {
          const z1 = t1.vertices.reduce((s, v) => s + (v.z || 0), 0);
          const z2 = t2.vertices.reduce((s, v) => s + (v.z || 0), 0);
          return z2 - z1;
        });
      }
      for (const tri of list) this.rasterizeTriangle(tri);
    }
    for (let i = 0; i < this.lists.length; i++) this.lists[i].length = 0;
    this.frameCount++;
    this.vblank = true;
    this.scanline = this.height;
    return this.frameCount;
  }
  drawTriangleImmediate(vertices, options = {}) {
    const tri = {
      vertices,
      textureId: options.textureId || 0,
      blendSrc: options.blendSrc !== undefined ? options.blendSrc : BLEND_SRC_ALPHA,
      blendDst: options.blendDst !== undefined ? options.blendDst : BLEND_INV_SRC_ALPHA,
      depthFunc: options.depthFunc !== undefined ? options.depthFunc : DEPTH_LEQUAL,
      depthWrite: options.depthWrite !== false,
      cull: options.cull || "none",
      shade: options.shade || "gouraud",
      list: options.list !== undefined ? options.list : LIST_OPAQUE,
    };
    return this.rasterizeTriangle(tri);
  }
  getPixel(x, y) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return 0;
    return this.framebuffer[y * this.width + x] >>> 0;
  }
  setPixel(x, y, color) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    this.framebuffer[y * this.width + x] = color >>> 0;
  }
  fillRect(x, y, width, height, color) {
    let count = 0;
    for (let yy = y; yy < y + height; yy++) {
      for (let xx = x; xx < x + width; xx++) {
        this.setPixel(xx, yy, color);
        count++;
      }
    }
    return count;
  }
  drawLine(x0, y0, x1, y1, color) {
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    let x = x0;
    let y = y0;
    let count = 0;
    while (true) {
      this.setPixel(x, y, color);
      count++;
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x += sx; }
      if (e2 <= dx) { err += dx; y += sy; }
    }
    return count;
  }
  writeRegister(offset, value) {
    const index = (offset >> 2) & 0x1ff;
    this.registers[index] = value >>> 0;
    if (offset === 0x44) this.clearColor = value >>> 0;
    if (offset === 0x80 && (value & 1)) this.render();
    if (offset === 0x14) this.vblank = false;
  }
  readRegister(offset) {
    const index = (offset >> 2) & 0x1ff;
    if (offset === 0x10) return this.scanline;
    if (offset === 0x14) return this.vblank ? 1 : 0;
    return this.registers[index] >>> 0;
  }
  stepScanline() {
    this.scanline++;
    if (this.scanline >= this.height + 45) {
      this.scanline = 0;
      this.vblank = false;
    } else if (this.scanline >= this.height) {
      this.vblank = true;
    }
    return this.scanline;
  }
  toPPM() {
    const header = "P6\n" + this.width + " " + this.height + "\n255\n";
    const bytes = new Uint8Array(header.length + this.width * this.height * 3);
    for (let i = 0; i < header.length; i++) bytes[i] = header.charCodeAt(i);
    let offset = header.length;
    for (let i = 0; i < this.framebuffer.length; i++) {
      const c = unpackRGBA(this.framebuffer[i]);
      bytes[offset++] = c.r;
      bytes[offset++] = c.g;
      bytes[offset++] = c.b;
    }
    return bytes;
  }
  checksum() {
    const bytes = new Uint8Array(this.framebuffer.buffer.slice(0));
    return checksumBytes(bytes);
  }
  snapshot() {
    return {
      width: this.width,
      height: this.height,
      framebuffer: Array.from(this.framebuffer),
      zbuffer: Array.from(this.zbuffer),
      clearColor: this.clearColor,
      frameCount: this.frameCount,
      registers: Array.from(this.registers),
      trianglesDrawn: this.trianglesDrawn,
      pixelsDrawn: this.pixelsDrawn,
    };
  }
  restore(state) {
    if (!state) return;
    this.framebuffer.set(state.framebuffer || []);
    this.zbuffer.set(state.zbuffer || []);
    this.clearColor = state.clearColor >>> 0;
    this.frameCount = state.frameCount || 0;
    this.registers.set(state.registers || []);
    this.trianglesDrawn = state.trianglesDrawn || 0;
    this.pixelsDrawn = state.pixelsDrawn || 0;
  }
}
export function createGPU(options) {
  return new PowerVR(options);
}
