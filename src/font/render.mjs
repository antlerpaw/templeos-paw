import { embeddedBitmapFont } from "./bitmap.mjs";
import { layoutText } from "./layout.mjs";
import { renderSDFScaled } from "./sdf.mjs";

export function parseColor(color) {
  if (Array.isArray(color)) {
    return [
      color[0] ?? 0,
      color[1] ?? 0,
      color[2] ?? 0,
      color[3] ?? 255,
    ].map((value) => Math.max(0, Math.min(255, Math.round(value))));
  }
  if (typeof color === "number") {
    return [
      (color >> 16) & 0xff,
      (color >> 8) & 0xff,
      color & 0xff,
      255,
    ];
  }
  if (typeof color === "string") {
    const named = {
      black: [0, 0, 0, 255],
      white: [255, 255, 255, 255],
      red: [255, 0, 0, 255],
      green: [0, 180, 0, 255],
      blue: [0, 0, 255, 255],
      transparent: [0, 0, 0, 0],
    };
    if (named[color.toLowerCase()]) {
      return named[color.toLowerCase()].slice();
    }
    const hex = color.replace(/^#/, "");
    if (/^[0-9a-fA-F]{3}$/.test(hex)) {
      return [
        parseInt(hex[0] + hex[0], 16),
        parseInt(hex[1] + hex[1], 16),
        parseInt(hex[2] + hex[2], 16),
        255,
      ];
    }
    if (/^[0-9a-fA-F]{6}$/.test(hex)) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
        255,
      ];
    }
    if (/^[0-9a-fA-F]{8}$/.test(hex)) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
        parseInt(hex.slice(6, 8), 16),
      ];
    }
  }
  if (color && typeof color === "object") {
    return parseColor([color.r || 0, color.g || 0, color.b || 0, color.a ?? 255]);
  }
  return [255, 255, 255, 255];
}
export function blendChannel(source, destination, alpha) {
  return Math.round(source * alpha + destination * (1 - alpha));
}
export class FrameBuffer {
  constructor(width, height, options = {}) {
    this.width = Math.max(0, Math.floor(width));
    this.height = Math.max(0, Math.floor(height));
    this.format = options.format || "rgba";
    this.channels = this.format === "gray" ? 1 : 4;
    this.data = new Uint8ClampedArray(this.width * this.height * this.channels);
    this.clip = options.clip || null;
    if (options.clear) {
      this.clear(options.clear);
    }
  }
  index(x, y) {
    return (y * this.width + x) * this.channels;
  }
  inside(x, y) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) {
      return false;
    }
    if (this.clip) {
      if (
        x < this.clip.x ||
        y < this.clip.y ||
        x >= this.clip.x + this.clip.width ||
        y >= this.clip.y + this.clip.height
      ) {
        return false;
      }
    }
    return true;
  }
  setClip(clip) {
    this.clip = clip;
    return this;
  }
  clear(color = [0, 0, 0, 0]) {
    const parsed = parseColor(color);
    for (let y = 0; y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) {
        const offset = this.index(x, y);
        if (this.channels === 1) {
          this.data[offset] = parsed[0];
        } else {
          this.data[offset] = parsed[0];
          this.data[offset + 1] = parsed[1];
          this.data[offset + 2] = parsed[2];
          this.data[offset + 3] = parsed[3];
        }
      }
    }
    return this;
  }
  fillRect(x, y, width, height, color) {
    const parsed = parseColor(color);
    const startX = Math.max(0, Math.floor(x));
    const startY = Math.max(0, Math.floor(y));
    const endX = Math.min(this.width, Math.ceil(x + width));
    const endY = Math.min(this.height, Math.ceil(y + height));
    for (let pixelY = startY; pixelY < endY; pixelY += 1) {
      for (let pixelX = startX; pixelX < endX; pixelX += 1) {
        this.blendPixel(pixelX, pixelY, parsed, 1, "source-over");
      }
    }
    return this;
  }
  getPixel(x, y) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) {
      return [0, 0, 0, 0];
    }
    const offset = this.index(x, y);
    if (this.channels === 1) {
      const value = this.data[offset];
      return [value, value, value, 255];
    }
    return [
      this.data[offset],
      this.data[offset + 1],
      this.data[offset + 2],
      this.data[offset + 3],
    ];
  }
  setPixel(x, y, color) {
    if (!this.inside(x, y)) {
      return this;
    }
    const parsed = parseColor(color);
    const offset = this.index(x, y);
    if (this.channels === 1) {
      this.data[offset] = parsed[0];
    } else {
      this.data[offset] = parsed[0];
      this.data[offset + 1] = parsed[1];
      this.data[offset + 2] = parsed[2];
      this.data[offset + 3] = parsed[3];
    }
    return this;
  }
  blendPixel(x, y, color, coverage = 1, blend = "source-over") {
    if (!this.inside(x, y)) {
      return this;
    }
    const parsed = Array.isArray(color) ? color : parseColor(color);
    const sourceAlpha = (parsed[3] / 255) * Math.max(0, Math.min(1, coverage));
    if (sourceAlpha <= 0) {
      return this;
    }
    const offset = this.index(x, y);
    if (this.channels === 1) {
      const destination = this.data[offset];
      if (blend === "add") {
        this.data[offset] = Math.min(255, destination + parsed[0] * sourceAlpha);
      } else if (blend === "multiply") {
        const mixed = (destination * parsed[0]) / 255;
        this.data[offset] = blendChannel(mixed, destination, sourceAlpha);
      } else {
        this.data[offset] = blendChannel(parsed[0], destination, sourceAlpha);
      }
      return this;
    }
    const destinationAlpha = this.data[offset + 3] / 255;
    if (blend === "add") {
      for (let channel = 0; channel < 3; channel += 1) {
        this.data[offset + channel] = Math.min(
          255,
          this.data[offset + channel] + parsed[channel] * sourceAlpha,
        );
      }
      this.data[offset + 3] = Math.min(255, this.data[offset + 3] + sourceAlpha * 255);
      return this;
    }
    if (blend === "multiply") {
      for (let channel = 0; channel < 3; channel += 1) {
        const mixed = (this.data[offset + channel] * parsed[channel]) / 255;
        this.data[offset + channel] = blendChannel(
          mixed,
          this.data[offset + channel],
          sourceAlpha,
        );
      }
      return this;
    }
    if (blend === "screen") {
      for (let channel = 0; channel < 3; channel += 1) {
        const destination = this.data[offset + channel] / 255;
        const source = parsed[channel] / 255;
        const screened = (1 - (1 - source) * (1 - destination)) * 255;
        this.data[offset + channel] = blendChannel(
          screened,
          this.data[offset + channel],
          sourceAlpha,
        );
      }
      return this;
    }
    const outputAlpha = sourceAlpha + destinationAlpha * (1 - sourceAlpha);
    for (let channel = 0; channel < 3; channel += 1) {
      if (outputAlpha > 0) {
        this.data[offset + channel] = Math.round(
          (parsed[channel] * sourceAlpha +
            this.data[offset + channel] * destinationAlpha * (1 - sourceAlpha)) /
            outputAlpha,
        );
      }
    }
    this.data[offset + 3] = Math.round(outputAlpha * 255);
    return this;
  }
  drawAlpha(alpha, width, height, x, y, color = [255, 255, 255, 255], blend = "source-over") {
    const parsed = parseColor(color);
    const originX = Math.round(x);
    const originY = Math.round(y);
    for (let row = 0; row < height; row += 1) {
      for (let column = 0; column < width; column += 1) {
        const coverage = alpha[row * width + column] / 255;
        if (coverage <= 0) {
          continue;
        }
        this.blendPixel(originX + column, originY + row, parsed, coverage, blend);
      }
    }
    return this;
  }
  drawGlyph(font, glyphId, x, y, options = {}) {
    const size = options.size ?? 16;
    const glyph = options.cache
      ? options.cache.glyph(glyphId, size, options)
      : font.rasterizeGlyph(glyphId, size, options);
    this.drawAlpha(
      glyph.alpha,
      glyph.width,
      glyph.height,
      x + glyph.left,
      y + glyph.top,
      options.color || [255, 255, 255, 255],
      options.blend,
    );
    return glyph;
  }
  drawText(font, text, x, y, options = {}) {
    if (!font) {
      return this.drawBitmapText(text, x, y, options);
    }
    const size = options.size ?? options.fontSize ?? 16;
    const layout = layoutText(font, text, {
      ...options,
      size,
      maxWidth: options.maxWidth,
    });
    const color = options.color || [255, 255, 255, 255];
    for (const line of layout.lines) {
      for (const glyph of line.glyphs) {
        if (glyph.character === " " || glyph.character === "\t") {
          continue;
        }
        const rendered = options.cache
          ? options.cache.glyph(glyph.glyphId, size, options)
          : font.rasterizeGlyph(glyph.glyphId, size, options);
        this.drawAlpha(
          rendered.alpha,
          rendered.width,
          rendered.height,
          x + glyph.x + rendered.left,
          y + glyph.y + rendered.top,
          color,
          options.blend,
        );
      }
      if (options.underline) {
        const underlineY = y + line.baseline + Math.max(1, size * 0.08);
        this.fillRect(x + line.x, underlineY, line.width, Math.max(1, size * 0.05), color);
      }
      if (options.strikethrough) {
        const strikeY = y + line.baseline - size * 0.28;
        this.fillRect(x + line.x, strikeY, line.width, Math.max(1, size * 0.05), color);
      }
    }
    return {
      width: layout.width,
      height: layout.height,
      lines: layout.lines.length,
      layout,
      x: x + layout.width,
      y: y + layout.height,
    };
  }
  drawBitmapText(text, x, y, options = {}) {
    const font = options.bitmapFont || embeddedBitmapFont;
    const size = options.size ?? 16;
    const result = font.drawInto(this, text, x, y, {
      ...options,
      size,
      color: options.color || [255, 255, 255, 255],
    });
    const measured = font.measure(text, size);
    return {
      width: measured.width,
      height: measured.height,
      lines: measured.lines,
      x: result.x,
      y: result.y,
    };
  }
  drawSDFGlyph(sdfGlyph, x, y, targetWidth, targetHeight, options = {}) {
    const alpha = renderSDFScaled(
      sdfGlyph.sdf || sdfGlyph.alpha,
      sdfGlyph.width,
      sdfGlyph.height,
      targetWidth,
      targetHeight,
      options,
    );
    this.drawAlpha(
      alpha,
      targetWidth,
      targetHeight,
      x,
      y,
      options.color || [255, 255, 255, 255],
      options.blend,
    );
    return { alpha, width: targetWidth, height: targetHeight };
  }
  toRGBA() {
    if (this.channels === 4) {
      return Uint8ClampedArray.from(this.data);
    }
    const result = new Uint8ClampedArray(this.width * this.height * 4);
    for (let index = 0; index < this.width * this.height; index += 1) {
      const value = this.data[index];
      result[index * 4] = value;
      result[index * 4 + 1] = value;
      result[index * 4 + 2] = value;
      result[index * 4 + 3] = 255;
    }
    return result;
  }
  toGray() {
    if (this.channels === 1) {
      return Uint8Array.from(this.data);
    }
    const result = new Uint8Array(this.width * this.height);
    for (let index = 0; index < result.length; index += 1) {
      const offset = index * 4;
      result[index] = Math.round(
        this.data[offset] * 0.2126 +
          this.data[offset + 1] * 0.7152 +
          this.data[offset + 2] * 0.0722,
      );
    }
    return result;
  }
  nonEmptyPixels(threshold = 1) {
    let count = 0;
    for (let y = 0; y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) {
        const pixel = this.getPixel(x, y);
        if (pixel[3] >= threshold && (pixel[0] > 0 || pixel[1] > 0 || pixel[2] > 0)) {
          count += 1;
        }
      }
    }
    return count;
  }
  toPPM() {
    const header = `P6\n${this.width} ${this.height}\n255\n`;
    const headerBytes = new TextEncoder().encode(header);
    const body = new Uint8Array(this.width * this.height * 3);
    for (let index = 0; index < this.width * this.height; index += 1) {
      const pixel = this.getPixel(index % this.width, Math.floor(index / this.width));
      body[index * 3] = pixel[0];
      body[index * 3 + 1] = pixel[1];
      body[index * 3 + 2] = pixel[2];
    }
    const result = new Uint8Array(headerBytes.length + body.length);
    result.set(headerBytes, 0);
    result.set(body, headerBytes.length);
    return result;
  }
  toAscii(threshold = 32) {
    const ramp = " .:-=+*#%@";
    const lines = [];
    for (let y = 0; y < this.height; y += 1) {
      let line = "";
      for (let x = 0; x < this.width; x += 1) {
        const pixel = this.getPixel(x, y);
        const luminance =
          (pixel[0] * 0.2126 + pixel[1] * 0.7152 + pixel[2] * 0.0722) *
          (pixel[3] / 255);
        if (luminance < threshold) {
          line += " ";
        } else {
          const index = Math.min(
            ramp.length - 1,
            Math.floor((luminance / 256) * ramp.length),
          );
          line += ramp[index];
        }
      }
      lines.push(line.replace(/\s+$/, ""));
    }
    return lines.join("\n");
  }
}
export function createFrameBuffer(width, height, options = {}) {
  return new FrameBuffer(width, height, options);
}
export function renderTextToBuffer(font, text, options = {}) {
  const size = options.size ?? 16;
  const padding = options.padding ?? 4;
  let measured;
  if (font) {
    const layout = layoutText(font, text, { ...options, size });
    measured = { width: layout.width, height: layout.height };
  } else {
    measured = embeddedBitmapFont.measure(text, size);
  }
  const width = options.width ?? Math.ceil(measured.width + padding * 2);
  const height = options.height ?? Math.ceil(measured.height + padding * 2);
  const buffer = new FrameBuffer(width, height, {
    format: options.format,
    clear: options.background || [0, 0, 0, 255],
  });
  buffer.drawText(font, text, padding, padding, options);
  return buffer;
}
