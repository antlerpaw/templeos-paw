import {
  u32, clamp, clampByte, packRGBA, unpackRGBA,
  rgba5551ToRGBA, rgbaTo5551, edgeFunction, lerp,
} from "./util.mjs";
export const TEX_FMT_RGBA = 0;
export const TEX_FMT_YUV = 1;
export const TEX_FMT_CI = 2;
export const TEX_FMT_IA = 3;
export const TEX_FMT_I = 4;
export const TEX_SIZE_4 = 0;
export const TEX_SIZE_8 = 1;
export const TEX_SIZE_16 = 2;
export const TEX_SIZE_32 = 3;
export const BLEND_NONE = 0;
export const BLEND_ALPHA = 1;
export const BLEND_ADD = 2;
export const BLEND_SUB = 3;
export const BLEND_MULTIPLY = 4;
export const BLEND_SCREEN = 5;
export const CYCLE_1 = 0;
export const CYCLE_2 = 1;
export const CYCLE_COPY = 2;
export const CYCLE_FILL = 3;
export class Texture {
  constructor(width, height, format = TEX_FMT_RGBA, size = TEX_SIZE_32) {
    this.width = width;
    this.height = height;
    this.format = format;
    this.size = size;
    this.data = new Uint8Array(width * height * 4);
    this.palette = new Uint16Array(256);
    this.wrapS = true;
    this.wrapT = true;
    this.mirrorS = false;
    this.mirrorT = false;
    this.maskS = 0;
    this.maskT = 0;
    this.shiftS = 0;
    this.shiftT = 0;
  }
  static fromRGBA(width, height, pixels) {
    const tex = new Texture(width, height, TEX_FMT_RGBA, TEX_SIZE_32);
    for (let i = 0; i < width * height; i += 1) {
      const c = unpackRGBA(pixels[i]);
      tex.data[i * 4] = c.r;
      tex.data[i * 4 + 1] = c.g;
      tex.data[i * 4 + 2] = c.b;
      tex.data[i * 4 + 3] = c.a;
    }
    return tex;
  }
  static checkerboard(width, height, cell, colorA, colorB) {
    const tex = new Texture(width, height);
    const a = unpackRGBA(colorA);
    const b = unpackRGBA(colorB);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const useA = ((Math.floor(x / cell) + Math.floor(y / cell)) & 1) === 0;
        const c = useA ? a : b;
        const i = (y * width + x) * 4;
        tex.data[i] = c.r;
        tex.data[i + 1] = c.g;
        tex.data[i + 2] = c.b;
        tex.data[i + 3] = c.a;
      }
    }
    return tex;
  }
  static gradient(width, height) {
    const tex = new Texture(width, height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        tex.data[i] = Math.round((x / Math.max(1, width - 1)) * 255);
        tex.data[i + 1] = Math.round((y / Math.max(1, height - 1)) * 255);
        tex.data[i + 2] = 128;
        tex.data[i + 3] = 255;
      }
    }
    return tex;
  }
  setPixel(x, y, pixel) {
    const c = unpackRGBA(pixel);
    const i = (y * this.width + x) * 4;
    this.data[i] = c.r;
    this.data[i + 1] = c.g;
    this.data[i + 2] = c.b;
    this.data[i + 3] = c.a;
  }
  loadRaw(bytes, format, size) {
    this.format = format;
    this.size = size;
    const count = this.width * this.height;
    for (let i = 0; i < count; i += 1) {
      const pixel = decodeTexel(bytes, i, format, size, this.palette);
      const c = unpackRGBA(pixel);
      this.data[i * 4] = c.r;
      this.data[i * 4 + 1] = c.g;
      this.data[i * 4 + 2] = c.b;
      this.data[i * 4 + 3] = c.a;
    }
  }
  wrapCoordinate(value, size, wrap, mirror) {
    if (wrap) {
      let v = value % size;
      if (v < 0) {
        v += size;
      }
      if (mirror) {
        const period = size * 2;
        let m = value % period;
        if (m < 0) {
          m += period;
        }
        if (m >= size) {
          m = period - 1 - m;
        }
        return m;
      }
      return v;
    }
    return clamp(value, 0, size - 1);
  }
  texelAt(x, y) {
    const wx = this.wrapCoordinate(x, this.width, this.wrapS, this.mirrorS);
    const wy = this.wrapCoordinate(y, this.height, this.wrapT, this.mirrorT);
    const i = (wy * this.width + wx) * 4;
    return packRGBA(
      this.data[i], this.data[i + 1], this.data[i + 2], this.data[i + 3],
    );
  }
  sampleNearest(u, v) {
    const x = Math.floor(u * this.width);
    const y = Math.floor(v * this.height);
    return this.texelAt(x, y);
  }
  sampleBilinear(u, v) {
    const fx = u * this.width - 0.5;
    const fy = v * this.height - 0.5;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const c00 = unpackRGBA(this.texelAt(x0, y0));
    const c10 = unpackRGBA(this.texelAt(x0 + 1, y0));
    const c01 = unpackRGBA(this.texelAt(x0, y0 + 1));
    const c11 = unpackRGBA(this.texelAt(x0 + 1, y0 + 1));
    const r = lerp(lerp(c00.r, c10.r, tx), lerp(c01.r, c11.r, tx), ty);
    const g = lerp(lerp(c00.g, c10.g, tx), lerp(c01.g, c11.g, tx), ty);
    const b = lerp(lerp(c00.b, c10.b, tx), lerp(c01.b, c11.b, tx), ty);
    const a = lerp(lerp(c00.a, c10.a, tx), lerp(c01.a, c11.a, tx), ty);
    return packRGBA(r, g, b, a);
  }
  sample(u, v, bilinear) {
    if (bilinear) {
      return this.sampleBilinear(u, v);
    }
    return this.sampleNearest(u, v);
  }
}
export function decodeTexel(bytes, index, format, size, palette) {
  if (format === TEX_FMT_RGBA && size === TEX_SIZE_32) {
    const i = index * 4;
    return packRGBA(bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]);
  }
  if (format === TEX_FMT_RGBA && size === TEX_SIZE_16) {
    const i = index * 2;
    const value = (bytes[i] << 8) | bytes[i + 1];
    return rgba5551ToRGBA(value);
  }
  if (format === TEX_FMT_IA && size === TEX_SIZE_16) {
    const i = index * 2;
    return packRGBA(bytes[i], bytes[i], bytes[i], bytes[i + 1]);
  }
  if (format === TEX_FMT_IA && size === TEX_SIZE_8) {
    const byte = bytes[index];
    const intensity = (byte >>> 4) & 0xf;
    const alpha = byte & 0xf;
    const i8 = (intensity << 4) | intensity;
    const a8 = (alpha << 4) | alpha;
    return packRGBA(i8, i8, i8, a8);
  }
  if (format === TEX_FMT_IA && size === TEX_SIZE_4) {
    const byte = bytes[index >>> 1];
    const nibble = (index & 1) ? byte & 0xf : byte >>> 4;
    const intensity = (nibble >>> 1) & 7;
    const alpha = nibble & 1;
    const i8 = (intensity << 5) | (intensity << 2) | (intensity >>> 1);
    return packRGBA(i8, i8, i8, alpha ? 255 : 0);
  }
  if (format === TEX_FMT_I && size === TEX_SIZE_8) {
    const value = bytes[index];
    return packRGBA(value, value, value, 255);
  }
  if (format === TEX_FMT_I && size === TEX_SIZE_4) {
    const byte = bytes[index >>> 1];
    const nibble = (index & 1) ? byte & 0xf : byte >>> 4;
    const value = (nibble << 4) | nibble;
    return packRGBA(value, value, value, 255);
  }
  if (format === TEX_FMT_CI && size === TEX_SIZE_8) {
    const entry = palette ? palette[bytes[index]] : 0;
    return rgba5551ToRGBA(entry);
  }
  if (format === TEX_FMT_CI && size === TEX_SIZE_4) {
    const byte = bytes[index >>> 1];
    const nibble = (index & 1) ? byte & 0xf : byte >>> 4;
    const entry = palette ? palette[nibble] : 0;
    return rgba5551ToRGBA(entry);
  }
  if (format === TEX_FMT_YUV && size === TEX_SIZE_16) {
    const i = index * 2;
    const y = bytes[i];
    const u = bytes[i + 1] - 128;
    const v = 0;
    const r = clampByte(y + 1.402 * v);
    const g = clampByte(y - 0.344 * u - 0.714 * v);
    const b = clampByte(y + 1.772 * u);
    return packRGBA(r, g, b, 255);
  }
  return packRGBA(255, 0, 255, 255);
}
export function blendPixels(src, dst, mode) {
  const s = unpackRGBA(src);
  const d = unpackRGBA(dst);
  if (mode === BLEND_NONE) {
    return src;
  }
  if (mode === BLEND_ALPHA) {
    const t = s.a / 255;
    return packRGBA(
      lerp(d.r, s.r, t),
      lerp(d.g, s.g, t),
      lerp(d.b, s.b, t),
      clampByte(s.a + d.a * (1 - t)),
    );
  }
  if (mode === BLEND_ADD) {
    const t = s.a / 255;
    return packRGBA(
      clampByte(d.r + s.r * t),
      clampByte(d.g + s.g * t),
      clampByte(d.b + s.b * t),
      d.a,
    );
  }
  if (mode === BLEND_SUB) {
    const t = s.a / 255;
    return packRGBA(
      clampByte(d.r - s.r * t),
      clampByte(d.g - s.g * t),
      clampByte(d.b - s.b * t),
      d.a,
    );
  }
  if (mode === BLEND_MULTIPLY) {
    return packRGBA(
      (s.r * d.r) / 255,
      (s.g * d.g) / 255,
      (s.b * d.b) / 255,
      d.a,
    );
  }
  if (mode === BLEND_SCREEN) {
    return packRGBA(
      255 - ((255 - s.r) * (255 - d.r)) / 255,
      255 - ((255 - s.g) * (255 - d.g)) / 255,
      255 - ((255 - s.b) * (255 - d.b)) / 255,
      d.a,
    );
  }
  return src;
}
export function modulateColor(a, b) {
  const ca = unpackRGBA(a);
  const cb = unpackRGBA(b);
  return packRGBA(
    (ca.r * cb.r) / 255,
    (ca.g * cb.g) / 255,
    (ca.b * cb.b) / 255,
    (ca.a * cb.a) / 255,
  );
}
export function combineColors(a, b, c, d) {
  const ca = unpackRGBA(a);
  const cb = unpackRGBA(b);
  const cc = unpackRGBA(c);
  const cd = unpackRGBA(d);
  const channel = (x, y, z, w) => clampByte(((x - y) * z) / 255 + w);
  return packRGBA(
    channel(ca.r, cb.r, cc.r, cd.r),
    channel(ca.g, cb.g, cc.g, cd.g),
    channel(ca.b, cb.b, cc.b, cd.b),
    channel(ca.a, cb.a, cc.a, cd.a),
  );
}
export class Vertex {
  constructor(x, y, z = 0, u = 0, v = 0, color = 0xffffffff, w = 1) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.u = u;
    this.v = v;
    this.color = u32(color);
    this.w = w;
  }
  static fromObject(obj) {
    return new Vertex(
      obj.x, obj.y, obj.z || 0, obj.u || 0, obj.v || 0,
      obj.color ?? 0xffffffff, obj.w ?? 1,
    );
  }
}
export class Rdp {
  constructor(width = 320, height = 240) {
    this.width = width;
    this.height = height;
    this.framebuffer = new Uint32Array(width * height);
    this.zbuffer = new Float32Array(width * height);
    this.texture = null;
    this.tmem = new Uint8Array(4096);
    this.palette = new Uint16Array(256);
    this.fillColor = 0;
    this.primColor = 0xffffffff;
    this.envColor = 0x000000ff;
    this.blendColor = 0x000000ff;
    this.fogColor = 0x000000ff;
    this.scissor = { x0: 0, y0: 0, x1: width, y1: height };
    this.cycleType = CYCLE_1;
    this.blendMode = BLEND_NONE;
    this.zCompare = true;
    this.zUpdate = true;
    this.alphaCompare = false;
    this.alphaThreshold = 0;
    this.bilinear = false;
    this.perspective = true;
    this.cullBackface = false;
    this.combiner = null;
    this.commandsExecuted = 0;
    this.pixelsDrawn = 0;
    this.trianglesDrawn = 0;
    this.clear(0x000000ff);
  }
  resize(width, height) {
    this.width = width;
    this.height = height;
    this.framebuffer = new Uint32Array(width * height);
    this.zbuffer = new Float32Array(width * height);
    this.scissor = { x0: 0, y0: 0, x1: width, y1: height };
    this.clear(0x000000ff);
  }
  clear(color = 0x000000ff, depth = 1) {
    this.framebuffer.fill(u32(color));
    this.zbuffer.fill(depth);
  }
  clearDepth(depth = 1) {
    this.zbuffer.fill(depth);
  }
  setScissor(x0, y0, x1, y1) {
    this.scissor.x0 = clamp(Math.floor(x0), 0, this.width);
    this.scissor.y0 = clamp(Math.floor(y0), 0, this.height);
    this.scissor.x1 = clamp(Math.ceil(x1), 0, this.width);
    this.scissor.y1 = clamp(Math.ceil(y1), 0, this.height);
  }
  inScissor(x, y) {
    return (
      x >= this.scissor.x0 && x < this.scissor.x1 &&
      y >= this.scissor.y0 && y < this.scissor.y1
    );
  }
  getPixel(x, y) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) {
      return 0;
    }
    return this.framebuffer[y * this.width + x];
  }
  getDepth(x, y) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) {
      return 1;
    }
    return this.zbuffer[y * this.width + x];
  }
  plotPixel(x, y, color, depth) {
    if (!this.inScissor(x, y)) {
      return false;
    }
    const index = y * this.width + x;
    if (this.zCompare && depth !== undefined) {
      if (depth > this.zbuffer[index]) {
        return false;
      }
    }
    const alpha = color & 0xff;
    if (this.alphaCompare && alpha < this.alphaThreshold) {
      return false;
    }
    let finalColor = color;
    if (this.blendMode !== BLEND_NONE) {
      finalColor = blendPixels(color, this.framebuffer[index], this.blendMode);
    }
    this.framebuffer[index] = u32(finalColor);
    if (this.zUpdate && depth !== undefined) {
      this.zbuffer[index] = depth;
    }
    this.pixelsDrawn += 1;
    return true;
  }
  fillRect(x0, y0, x1, y1, color) {
    const left = Math.max(this.scissor.x0, Math.floor(Math.min(x0, x1)));
    const right = Math.min(this.scissor.x1, Math.ceil(Math.max(x0, x1)));
    const top = Math.max(this.scissor.y0, Math.floor(Math.min(y0, y1)));
    const bottom = Math.min(this.scissor.y1, Math.ceil(Math.max(y0, y1)));
    let drawn = 0;
    for (let y = top; y < bottom; y += 1) {
      for (let x = left; x < right; x += 1) {
        if (this.plotPixel(x, y, color, undefined)) {
          drawn += 1;
        }
      }
    }
    return drawn;
  }
  drawLine(x0, y0, x1, y1, color) {
    let x = Math.round(x0);
    let y = Math.round(y0);
    const endX = Math.round(x1);
    const endY = Math.round(y1);
    const dx = Math.abs(endX - x);
    const dy = -Math.abs(endY - y);
    const stepX = x < endX ? 1 : -1;
    const stepY = y < endY ? 1 : -1;
    let error = dx + dy;
    let drawn = 0;
    while (true) {
      if (this.plotPixel(x, y, color, undefined)) {
        drawn += 1;
      }
      if (x === endX && y === endY) {
        break;
      }
      const e2 = 2 * error;
      if (e2 >= dy) {
        error += dy;
        x += stepX;
      }
      if (e2 <= dx) {
        error += dx;
        y += stepY;
      }
    }
    return drawn;
  }
  shadeColor(vertexColor, texel) {
    if (this.combiner) {
      return this.combiner({
        texel,
        shade: vertexColor,
        prim: this.primColor,
        env: this.envColor,
        blend: this.blendColor,
        fog: this.fogColor,
      });
    }
    if (texel === null || texel === undefined) {
      return vertexColor;
    }
    return modulateColor(texel, vertexColor);
  }
  rasterizeTriangle(v0in, v1in, v2in, options = {}) {
    const v0 = Vertex.fromObject(v0in);
    const v1 = Vertex.fromObject(v1in);
    const v2 = Vertex.fromObject(v2in);
    const area = edgeFunction(v0.x, v0.y, v1.x, v1.y, v2.x, v2.y);
    if (area === 0) {
      return 0;
    }
    if (this.cullBackface && area < 0) {
      return 0;
    }
    const minX = Math.max(this.scissor.x0, Math.floor(Math.min(v0.x, v1.x, v2.x)));
    const maxX = Math.min(this.scissor.x1 - 1, Math.ceil(Math.max(v0.x, v1.x, v2.x)));
    const minY = Math.max(this.scissor.y0, Math.floor(Math.min(v0.y, v1.y, v2.y)));
    const maxY = Math.min(this.scissor.y1 - 1, Math.ceil(Math.max(v0.y, v1.y, v2.y)));
    const c0 = unpackRGBA(v0.color);
    const c1 = unpackRGBA(v1.color);
    const c2 = unpackRGBA(v2.color);
    const useTexture = options.textured !== false && this.texture !== null;
    let drawn = 0;
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        const px = x + 0.5;
        const py = y + 0.5;
        const w0 = edgeFunction(v1.x, v1.y, v2.x, v2.y, px, py) / area;
        const w1 = edgeFunction(v2.x, v2.y, v0.x, v0.y, px, py) / area;
        const w2 = edgeFunction(v0.x, v0.y, v1.x, v1.y, px, py) / area;
        if (w0 < 0 || w1 < 0 || w2 < 0) {
          continue;
        }
        const depth = w0 * v0.z + w1 * v1.z + w2 * v2.z;
        const r = w0 * c0.r + w1 * c1.r + w2 * c2.r;
        const g = w0 * c0.g + w1 * c1.g + w2 * c2.g;
        const b = w0 * c0.b + w1 * c1.b + w2 * c2.b;
        const a = w0 * c0.a + w1 * c1.a + w2 * c2.a;
        const shade = packRGBA(r, g, b, a);
        let texel = null;
        if (useTexture) {
          let u;
          let v;
          if (this.perspective && v0.w !== 0 && v1.w !== 0 && v2.w !== 0) {
            const iw = w0 / v0.w + w1 / v1.w + w2 / v2.w;
            u = (w0 * v0.u / v0.w + w1 * v1.u / v1.w + w2 * v2.u / v2.w) / iw;
            v = (w0 * v0.v / v0.w + w1 * v1.v / v1.w + w2 * v2.v / v2.w) / iw;
          } else {
            u = w0 * v0.u + w1 * v1.u + w2 * v2.u;
            v = w0 * v0.v + w1 * v1.v + w2 * v2.v;
          }
          texel = this.texture.sample(u, v, this.bilinear);
        }
        const color = this.shadeColor(shade, texel);
        if (this.plotPixel(x, y, color, depth)) {
          drawn += 1;
        }
      }
    }
    this.trianglesDrawn += 1;
    return drawn;
  }
  rasterizeQuad(a, b, c, d, options = {}) {
    const first = this.rasterizeTriangle(a, b, c, options);
    const second = this.rasterizeTriangle(a, c, d, options);
    return first + second;
  }
  textureRect(x0, y0, x1, y1, u0, v0, u1, v1) {
    const a = new Vertex(x0, y0, 0, u0, v0, 0xffffffff);
    const b = new Vertex(x1, y0, 0, u1, v0, 0xffffffff);
    const c = new Vertex(x1, y1, 0, u1, v1, 0xffffffff);
    const d = new Vertex(x0, y1, 0, u0, v1, 0xffffffff);
    return this.rasterizeQuad(a, b, c, d, { textured: true });
  }
  loadTextureToTmem(bytes, offset = 0) {
    const length = Math.min(bytes.length, this.tmem.length - offset);
    this.tmem.set(bytes.subarray(0, length), offset);
    return length;
  }
  textureFromTmem(width, height, format, size, offset = 0) {
    const tex = new Texture(width, height, format, size);
    tex.palette.set(this.palette);
    const bytes = this.tmem.subarray(offset);
    tex.loadRaw(bytes, format, size);
    this.texture = tex;
    return tex;
  }
  loadPalette(entries, start = 0) {
    for (let i = 0; i < entries.length; i += 1) {
      this.palette[(start + i) & 255] = entries[i] & 0xffff;
    }
  }
  exportFramebuffer16() {
    const out = new Uint16Array(this.framebuffer.length);
    for (let i = 0; i < this.framebuffer.length; i += 1) {
      out[i] = rgbaTo5551(this.framebuffer[i]);
    }
    return out;
  }
  importFramebuffer16(data) {
    for (let i = 0; i < Math.min(data.length, this.framebuffer.length); i += 1) {
      this.framebuffer[i] = rgba5551ToRGBA(data[i]);
    }
  }
  writeToRdram(bus, address) {
    for (let i = 0; i < this.framebuffer.length; i += 1) {
      bus.write32(address + i * 4, this.framebuffer[i]);
    }
    return this.framebuffer.length * 4;
  }
  readFromRdram(bus, address) {
    for (let i = 0; i < this.framebuffer.length; i += 1) {
      this.framebuffer[i] = bus.read32(address + i * 4);
    }
    return this.framebuffer.length;
  }
  executeCommand(command) {
    this.commandsExecuted += 1;
    switch (command.type) {
      case "fillRect":
        return this.fillRect(
          command.x0, command.y0, command.x1, command.y1,
          command.color ?? this.fillColor,
        );
      case "triangle":
        return this.rasterizeTriangle(
          command.v0, command.v1, command.v2, command.options || {},
        );
      case "quad":
        return this.rasterizeQuad(
          command.a, command.b, command.c, command.d, command.options || {},
        );
      case "texRect":
        return this.textureRect(
          command.x0, command.y0, command.x1, command.y1,
          command.u0 || 0, command.v0 || 0,
          command.u1 ?? 1, command.v1 ?? 1,
        );
      case "line":
        return this.drawLine(
          command.x0, command.y0, command.x1, command.y1,
          command.color ?? this.primColor,
        );
      case "setFillColor":
        this.fillColor = u32(command.color);
        return 0;
      case "setPrimColor":
        this.primColor = u32(command.color);
        return 0;
      case "setEnvColor":
        this.envColor = u32(command.color);
        return 0;
      case "setBlendMode":
        this.blendMode = command.mode;
        return 0;
      case "setScissor":
        this.setScissor(command.x0, command.y0, command.x1, command.y1);
        return 0;
      case "setTexture":
        this.texture = command.texture;
        return 0;
      case "clear":
        this.clear(command.color ?? 0x000000ff, command.depth ?? 1);
        return 0;
      case "sync":
        return 0;
      default:
        throw new Error("unknown RDP command: " + command.type);
    }
  }
  executeDisplayList(commands) {
    let total = 0;
    for (const command of commands) {
      total += this.executeCommand(command);
    }
    return total;
  }
  snapshot() {
    return {
      width: this.width,
      height: this.height,
      framebuffer: Array.from(this.framebuffer),
      zbuffer: Array.from(this.zbuffer),
      fillColor: this.fillColor,
      primColor: this.primColor,
      envColor: this.envColor,
      blendMode: this.blendMode,
      scissor: { ...this.scissor },
      trianglesDrawn: this.trianglesDrawn,
      pixelsDrawn: this.pixelsDrawn,
    };
  }
  restore(data) {
    this.width = data.width;
    this.height = data.height;
    this.framebuffer = Uint32Array.from(data.framebuffer);
    this.zbuffer = Float32Array.from(data.zbuffer);
    this.fillColor = data.fillColor;
    this.primColor = data.primColor;
    this.envColor = data.envColor;
    this.blendMode = data.blendMode;
    this.scissor = { ...data.scissor };
    this.trianglesDrawn = data.trianglesDrawn || 0;
    this.pixelsDrawn = data.pixelsDrawn || 0;
  }
}
