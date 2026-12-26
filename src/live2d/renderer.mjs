import { Affine, Vec2, boundingBox, clamp01 } from "./math.mjs";
export const BlendModes = Object.freeze({
  normal: "source-over",
  additive: "lighter",
  multiply: "multiply",
  screen: "screen",
  overlay: "overlay",
});
export function canvasBlendMode(name) {
  return BlendModes[name] || "source-over";
}
export function parseColor(color) {
  if (typeof color !== "string") return { r: 255, g: 255, b: 255, a: 1 };
  const hex = color.trim();
  const short = /^#([0-9a-f]{3})$/i.exec(hex);
  if (short) {
    const [r, g, b] = short[1].split("").map((ch) => parseInt(ch + ch, 16));
    return { r, g, b, a: 1 };
  }
  const long = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(hex);
  if (long) {
    const value = parseInt(long[1], 16);
    return {
      r: (value >> 16) & 255,
      g: (value >> 8) & 255,
      b: value & 255,
      a: long[2] ? parseInt(long[2], 16) / 255 : 1,
    };
  }
  const rgba = /^rgba?\(([^)]+)\)$/i.exec(hex);
  if (rgba) {
    const parts = rgba[1].split(",").map((part) => Number(part.trim()));
    return { r: parts[0] || 0, g: parts[1] || 0, b: parts[2] || 0, a: parts[3] ?? 1 };
  }
  return { r: 255, g: 255, b: 255, a: 1 };
}
export function colorToCss(color, opacity = 1) {
  const parsed = typeof color === "string" ? parseColor(color) : color;
  return `rgba(${parsed.r}, ${parsed.g}, ${parsed.b}, ${clamp01(parsed.a * opacity)})`;
}
export function multiplyColor(color, factor) {
  const parsed = parseColor(color);
  return {
    r: Math.round(parsed.r * factor.r),
    g: Math.round(parsed.g * factor.g),
    b: Math.round(parsed.b * factor.b),
    a: parsed.a * factor.a,
  };
}
export class RenderCommand {
  constructor(type, payload = {}) {
    this.type = type;
    Object.assign(this, payload);
  }
}
export function buildDrawList(model, transformedDrawables, options = {}) {
  const partOpacity = new Map();
  for (const part of model.parts || []) partOpacity.set(part.id, part.opacity ?? 1);
  const items = [];
  for (const drawable of transformedDrawables) {
    if (drawable.visible === false) continue;
    const opacity = clamp01((drawable.opacity ?? 1) * (partOpacity.get(drawable.partId) ?? 1));
    if (opacity <= 0.001 && !options.includeInvisible) continue;
    items.push({
      drawableId: drawable.id,
      mesh: drawable.mesh,
      positions: drawable.positions,
      opacity,
      renderOrder: drawable.renderOrder ?? drawable.mesh?.renderOrder ?? 0,
      textureIndex: drawable.textureIndex ?? drawable.mesh?.textureIndex ?? 0,
      blendMode: drawable.blendMode || drawable.mesh?.blendMode || "normal",
      color: drawable.color || drawable.mesh?.color || "#ffffff",
      masks: drawable.masks || drawable.mesh?.masks || [],
      invertedMask: Boolean(drawable.invertedMask ?? drawable.mesh?.invertedMask),
      bounds: boundingBox(drawable.positions),
    });
  }
  items.sort((a, b) => a.renderOrder - b.renderOrder || a.drawableId.localeCompare(b.drawableId));
  return items;
}
export function drawListToCommands(drawList, options = {}) {
  const commands = [];
  const byId = new Map(drawList.map((item) => [item.drawableId, item]));
  commands.push(new RenderCommand("clear", { width: options.width || 0, height: options.height || 0 }));
  if (options.background) commands.push(new RenderCommand("background", { color: options.background }));
  commands.push(new RenderCommand("save"));
  if (options.transform) commands.push(new RenderCommand("transform", { matrix: options.transform }));
  for (const item of drawList) {
    commands.push(new RenderCommand("save"));
    if (item.masks.length) {
      commands.push(
        new RenderCommand("beginClip", {
          masks: item.masks.map((id) => byId.get(id)).filter(Boolean),
          inverted: item.invertedMask,
        }),
      );
    }
    commands.push(
      new RenderCommand("setBlend", { blendMode: item.blendMode, canvasMode: canvasBlendMode(item.blendMode) }),
    );
    commands.push(new RenderCommand("setOpacity", { opacity: item.opacity }));
    if (options.textured && item.mesh) {
      for (let t = 0; t < item.mesh.triangleCount; t += 1) {
        const indices = [
          item.mesh.indices[t * 3],
          item.mesh.indices[t * 3 + 1],
          item.mesh.indices[t * 3 + 2],
        ];
        commands.push(
          new RenderCommand("drawTexturedTriangle", {
            drawableId: item.drawableId,
            textureIndex: item.textureIndex,
            positions: indices.map((index) => item.positions[index]),
            uvs: indices.map((index) => item.mesh.uvs[index]),
            color: item.color,
            opacity: item.opacity,
          }),
        );
      }
    } else {
      commands.push(
        new RenderCommand("drawMesh", {
          drawableId: item.drawableId,
          positions: item.positions,
          indices: item.mesh ? [...item.mesh.indices] : [],
          color: item.color,
          opacity: item.opacity,
          textureIndex: item.textureIndex,
        }),
      );
    }
    if (item.masks.length) commands.push(new RenderCommand("endClip"));
    commands.push(new RenderCommand("restore"));
  }
  commands.push(new RenderCommand("restore"));
  if (options.debug) {
    for (const item of drawList) {
      commands.push(new RenderCommand("debugBounds", { drawableId: item.drawableId, bounds: item.bounds }));
    }
  }
  return commands;
}
export function textureTriangleTransform(positions, uvs, textureWidth, textureHeight) {
  const [p0, p1, p2] = positions;
  const [uv0, uv1, uv2] = uvs;
  const sx0 = uv0.x * textureWidth;
  const sy0 = uv0.y * textureHeight;
  const sx1 = uv1.x * textureWidth;
  const sy1 = uv1.y * textureHeight;
  const sx2 = uv2.x * textureWidth;
  const sy2 = uv2.y * textureHeight;
  const denominator = (sy1 - sy2) * (sx0 - sx2) + (sx2 - sx1) * (sy0 - sy2);
  if (Math.abs(denominator) < 1e-12) return null;
  const a = ((sy1 - sy2) * (p0.x - p2.x) + (sx2 - sx1) * (p0.y - p2.y)) / denominator;
  const b = ((sy2 - sy0) * (p0.x - p2.x) + (sx0 - sx2) * (p0.y - p2.y)) / denominator;
  const c = ((sy1 - sy2) * (p1.x - p2.x) + (sx2 - sx1) * (p1.y - p2.y)) / denominator;
  const d = ((sy2 - sy0) * (p1.x - p2.x) + (sx0 - sx2) * (p1.y - p2.y)) / denominator;
  const e = p2.x - a * sx2 - c * sy2;
  const f = p2.y - b * sx2 - d * sy2;
  return new Affine(a, b, c, d, e, f);
}
export class CanvasRenderer {
  constructor(options = {}) {
    this.textures = options.textures || [];
    this.background = options.background || null;
    this.debug = Boolean(options.debug);
    this.lastCommands = [];
    this.lastDrawList = [];
  }
  setTexture(index, image) {
    this.textures[index] = image;
    return this;
  }
  render(ctx, model, transformedDrawables, options = {}) {
    const drawList = buildDrawList(model, transformedDrawables, options);
    const commands = drawListToCommands(drawList, {
      width: options.width || ctx.canvas?.width || 0,
      height: options.height || ctx.canvas?.height || 0,
      background: options.background ?? this.background,
      transform: options.transform,
      textured: options.textured ?? this.textures.some(Boolean),
      debug: options.debug ?? this.debug,
    });
    this.lastDrawList = drawList;
    this.lastCommands = commands;
    this.execute(ctx, commands, options);
    return commands;
  }
  execute(ctx, commands, options = {}) {
    for (const command of commands) {
      if (command.type === "clear") {
        if (typeof ctx.clearRect === "function") ctx.clearRect(0, 0, command.width, command.height);
      } else if (command.type === "background") {
        ctx.save();
        ctx.fillStyle = command.color;
        ctx.fillRect(0, 0, options.width || ctx.canvas?.width || 0, options.height || ctx.canvas?.height || 0);
        ctx.restore();
      } else if (command.type === "save") {
        ctx.save();
      } else if (command.type === "restore") {
        ctx.restore();
      } else if (command.type === "transform") {
        const m = command.matrix;
        ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
      } else if (command.type === "setBlend") {
        ctx.globalCompositeOperation = command.canvasMode;
      } else if (command.type === "setOpacity") {
        ctx.globalAlpha = command.opacity;
      } else if (command.type === "beginClip") {
        this.clipToMasks(ctx, command.masks, command.inverted, options);
      } else if (command.type === "endClip") {
        ctx.restore();
        ctx.save();
      } else if (command.type === "drawMesh") {
        this.drawMesh(ctx, command);
      } else if (command.type === "drawTexturedTriangle") {
        this.drawTexturedTriangle(ctx, command);
      } else if (command.type === "debugBounds") {
        ctx.save();
        ctx.strokeStyle = "rgba(255,0,128,0.8)";
        ctx.lineWidth = 1;
        const b = command.bounds;
        ctx.strokeRect(b.minX, b.minY, b.width, b.height);
        ctx.restore();
      }
    }
    return commands;
  }
  clipToMasks(ctx, masks, inverted, options = {}) {
    ctx.save();
    ctx.beginPath();
    if (inverted) {
      const width = options.width || ctx.canvas?.width || 10000;
      const height = options.height || ctx.canvas?.height || 10000;
      ctx.rect(-width, -height, width * 3, height * 3);
    }
    for (const mask of masks) {
      const indices = mask.mesh?.indices || [];
      for (let i = 0; i < indices.length; i += 3) {
        const a = mask.positions[indices[i]];
        const b = mask.positions[indices[i + 1]];
        const c = mask.positions[indices[i + 2]];
        if (!a || !b || !c) continue;
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.lineTo(c.x, c.y);
        ctx.closePath();
      }
    }
    if (typeof ctx.clip === "function") ctx.clip(inverted ? "evenodd" : "nonzero");
    return this;
  }
  drawMesh(ctx, command) {
    ctx.save();
    ctx.fillStyle = colorToCss(command.color, 1);
    const indices = command.indices.length ? command.indices : command.positions.map((_, i) => i);
    for (let i = 0; i < indices.length; i += 3) {
      const a = command.positions[indices[i]];
      const b = command.positions[indices[i + 1]];
      const c = command.positions[indices[i + 2]];
      if (!a || !b || !c) continue;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineTo(c.x, c.y);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    return this;
  }
  drawTexturedTriangle(ctx, command) {
    const texture = this.textures[command.textureIndex];
    const [a, b, c] = command.positions;
    if (!texture) {
      return this.drawMesh(ctx, {
        positions: command.positions,
        indices: [0, 1, 2],
        color: command.color,
      });
    }
    const width = texture.width || texture.naturalWidth || 1;
    const height = texture.height || texture.naturalHeight || 1;
    const matrix = textureTriangleTransform(command.positions, command.uvs, width, height);
    if (!matrix) return this;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(c.x, c.y);
    ctx.closePath();
    ctx.clip();
    ctx.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
    ctx.drawImage(texture, 0, 0);
    ctx.restore();
    return this;
  }
}
export function modelViewTransform(canvasWidth, canvasHeight, modelWidth, modelHeight, scale = 1, offset = new Vec2()) {
  const fit = Math.min(canvasWidth / Math.max(1e-9, modelWidth), canvasHeight / Math.max(1e-9, modelHeight));
  const finalScale = fit * scale;
  return new Affine(
    finalScale,
    0,
    0,
    -finalScale,
    canvasWidth / 2 + offset.x,
    canvasHeight / 2 + offset.y,
  );
}
export function countCommands(commands) {
  const counts = {};
  for (const command of commands) counts[command.type] = (counts[command.type] || 0) + 1;
  return counts;
}
