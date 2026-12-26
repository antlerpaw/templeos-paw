import { Color, PALETTE, normalizeColor } from '../gui/framebuffer.mjs';
import { EventType, Key } from '../gui/events.mjs';
import { Rect, clamp } from '../gui/geometry.mjs';
import { Framebuffer as GfxFramebuffer } from '../graphics/framebuffer.mjs';
import {
  drawCircle, drawLine, drawRect as gfxDrawRect, fillCircle, floodFill,
} from '../graphics/primitives.mjs';
import { DesktopApp, SeededRandom, drawButton, drawStatusBar } from './app.mjs';

export const PAINT_TOOLS = Object.freeze([
  'pencil', 'brush', 'line', 'rect', 'fillRect', 'circle', 'fillCircle',
  'fill', 'eraser', 'picker', 'spray',
]);
export const PAINT_WIDTH = 160;
export const PAINT_HEIGHT = 120;

export function encodeRle(pixels) {
  const runs = [];
  let index = 0;
  while (index < pixels.length) {
    const color = pixels[index];
    let count = 1;
    while (index + count < pixels.length && pixels[index + count] === color && count < 65535) count++;
    runs.push([color, count]);
    index += count;
  }
  return runs;
}

export function decodeRle(runs, length) {
  const pixels = new Uint8Array(length);
  let index = 0;
  for (const [color, count] of runs) {
    const n = Math.max(0, Math.floor(count));
    for (let i = 0; i < n && index < length; i++) pixels[index++] = normalizeColor(color);
  }
  return pixels;
}

export class PaintCanvas {
  constructor(width = PAINT_WIDTH, height = PAINT_HEIGHT, fill = Color.white) {
    this.width = clamp(Math.floor(width), 8, 640);
    this.height = clamp(Math.floor(height), 8, 480);
    this.fb = new GfxFramebuffer(this.width, this.height, fill);
    this.background = normalizeColor(fill);
    this.undoStack = [];
    this.redoStack = [];
    this.historyLimit = 40;
    this.strokeCount = 0;
  }
  get pixels() {
    return this.fb.pixels;
  }
  getPixel(x, y) {
    return this.fb.getPixel(Math.floor(x), Math.floor(y), -1);
  }
  snapshotPixels() {
    return Uint8Array.from(this.fb.pixels);
  }
  pushHistory() {
    this.undoStack.push(this.snapshotPixels());
    if (this.undoStack.length > this.historyLimit) this.undoStack.shift();
    this.redoStack = [];
  }
  undo() {
    if (!this.undoStack.length) return false;
    this.redoStack.push(this.snapshotPixels());
    this.fb.pixels.set(this.undoStack.pop());
    return true;
  }
  redo() {
    if (!this.redoStack.length) return false;
    this.undoStack.push(this.snapshotPixels());
    this.fb.pixels.set(this.redoStack.pop());
    return true;
  }
  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }
  clear(color = this.background) {
    this.pushHistory();
    this.fb.clear(normalizeColor(color));
    this.strokeCount++;
    return true;
  }
  stamp(x, y, color, size = 1) {
    const radius = Math.max(0, Math.floor((size - 1) / 2));
    let drawn = 0;
    for (let oy = -radius; oy <= radius; oy++) {
      for (let ox = -radius; ox <= radius; ox++) {
        if (radius > 1 && ox * ox + oy * oy > radius * radius + radius) continue;
        if (this.fb.setPixel(Math.floor(x) + ox, Math.floor(y) + oy, normalizeColor(color))) drawn++;
      }
    }
    return drawn;
  }
  strokeLine(x0, y0, x1, y1, color, size = 1) {
    if (size <= 1) return drawLine(this.fb, x0, y0, x1, y1, normalizeColor(color));
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    let drawn = 0;
    for (let i = 0; i <= steps; i++) {
      const x = x0 + ((x1 - x0) * i) / steps;
      const y = y0 + ((y1 - y0) * i) / steps;
      drawn += this.stamp(x, y, color, size);
    }
    return drawn;
  }
  shape(tool, x0, y0, x1, y1, color, size = 1) {
    const c = normalizeColor(color);
    const left = Math.min(x0, x1);
    const top = Math.min(y0, y1);
    const width = Math.abs(x1 - x0) + 1;
    const height = Math.abs(y1 - y0) + 1;
    if (tool === 'line') return this.strokeLine(x0, y0, x1, y1, c, size);
    if (tool === 'rect') {
      let drawn = 0;
      for (let i = 0; i < Math.max(1, size); i++) {
        drawn += gfxDrawRect(this.fb, left + i, top + i,
          Math.max(1, width - i * 2), Math.max(1, height - i * 2), c);
      }
      return drawn;
    }
    if (tool === 'fillRect') return this.fb.fillRect(left, top, width, height, c);
    if (tool === 'circle' || tool === 'fillCircle') {
      const cx = Math.floor((x0 + x1) / 2);
      const cy = Math.floor((y0 + y1) / 2);
      const radius = Math.max(1, Math.floor(Math.max(width, height) / 2));
      return tool === 'circle' ? drawCircle(this.fb, cx, cy, radius, c) : fillCircle(this.fb, cx, cy, radius, c);
    }
    return 0;
  }
  fillAt(x, y, color) {
    return floodFill(this.fb, Math.floor(x), Math.floor(y), normalizeColor(color));
  }
  spray(x, y, color, radius = 6, density = 24, rng = Math.random) {
    let drawn = 0;
    for (let i = 0; i < density; i++) {
      const angle = rng() * Math.PI * 2;
      const distance = Math.sqrt(rng()) * radius;
      const px = Math.round(x + Math.cos(angle) * distance);
      const py = Math.round(y + Math.sin(angle) * distance);
      if (this.fb.setPixel(px, py, normalizeColor(color))) drawn++;
    }
    return drawn;
  }
  histogram() {
    const counts = new Array(16).fill(0);
    for (const pixel of this.fb.pixels) counts[pixel & 15]++;
    return counts;
  }
  dominantColor() {
    const counts = this.histogram();
    let best = 0;
    for (let i = 1; i < 16; i++) if (counts[i] > counts[best]) best = i;
    return best;
  }
  countColor(color) {
    return this.histogram()[normalizeColor(color)];
  }
  isBlank() {
    return this.countColor(this.background) === this.width * this.height;
  }
  toPPM() {
    const lines = ['P3', `${this.width} ${this.height}`, '255'];
    for (let y = 0; y < this.height; y++) {
      const row = [];
      for (let x = 0; x < this.width; x++) {
        const rgb = PALETTE[this.getPixel(x, y) & 15].rgb;
        row.push(rgb.join(' '));
      }
      lines.push(row.join(' '));
    }
    return `${lines.join('\n')}\n`;
  }
  serialize() {
    return {
      width: this.width,
      height: this.height,
      background: this.background,
      strokeCount: this.strokeCount,
      rle: encodeRle(this.fb.pixels),
    };
  }
  restore(data) {
    if (!data) return this;
    const width = clamp(Math.floor(data.width ?? this.width), 8, 640);
    const height = clamp(Math.floor(data.height ?? this.height), 8, 480);
    if (width !== this.width || height !== this.height) {
      this.width = width;
      this.height = height;
      this.fb = new GfxFramebuffer(width, height, data.background ?? Color.white);
    }
    this.background = normalizeColor(data.background ?? Color.white);
    this.strokeCount = Math.max(0, Math.floor(data.strokeCount ?? 0));
    if (Array.isArray(data.rle)) {
      this.fb.pixels.set(decodeRle(data.rle, this.width * this.height));
    }
    this.undoStack = [];
    this.redoStack = [];
    return this;
  }
}

const TOOL_LABELS = Object.freeze({
  pencil: 'Pen', brush: 'Brush', line: 'Line', rect: 'Rect', fillRect: 'Box',
  circle: 'Circ', fillCircle: 'Disc', fill: 'Fill', eraser: 'Erase',
  picker: 'Pick', spray: 'Spray',
});

export class PaintApp extends DesktopApp {
  constructor(options = {}) {
    super('paint', 'Paint', {
      width: 470, height: 380, minWidth: 380, minHeight: 300,
      iconLabel: 'Paint', iconColor: Color.brightMagenta, singleton: false,
    });
    this.canvas = new PaintCanvas(options.width ?? PAINT_WIDTH, options.height ?? PAINT_HEIGHT);
    this.tool = 'pencil';
    this.color = Color.black;
    this.secondaryColor = Color.white;
    this.brushSize = 1;
    this.path = options.path ?? '/home/osaka/picture.pawpaint';
    this.dirty = false;
    this.dragging = false;
    this.dragStart = null;
    this.dragLast = null;
    this.preview = null;
    this.rng = new SeededRandom(options.seed ?? 0x9a17);
    this.setStatus('pick a color, draw something small');
  }
  setTool(tool) {
    if (!PAINT_TOOLS.includes(tool)) return false;
    this.tool = tool;
    this.setStatus(`tool: ${TOOL_LABELS[tool]}`);
    return true;
  }
  setColor(color, secondary = false) {
    if (secondary) this.secondaryColor = normalizeColor(color);
    else this.color = normalizeColor(color);
    this.setStatus(`color ${PALETTE[this.color].name}`);
    return this.color;
  }
  setBrushSize(size) {
    this.brushSize = clamp(Math.floor(size), 1, 9);
    return this.brushSize;
  }
  layout(rect) {
    const toolbar = new Rect(rect.x + 6, rect.y + 6, 76, rect.height - 58);
    const palette = new Rect(rect.x + 88, rect.bottom - 44, 16 * 18, 18);
    const canvasArea = new Rect(rect.x + 88, rect.y + 6, rect.width - 96, rect.height - 58);
    const scale = Math.max(1, Math.floor(Math.min(
      canvasArea.width / this.canvas.width,
      canvasArea.height / this.canvas.height,
    )));
    const canvasRect = new Rect(
      canvasArea.x + Math.floor((canvasArea.width - this.canvas.width * scale) / 2),
      canvasArea.y + Math.floor((canvasArea.height - this.canvas.height * scale) / 2),
      this.canvas.width * scale,
      this.canvas.height * scale,
    );
    const toolButtons = PAINT_TOOLS.map((tool, index) => ({
      tool,
      rect: new Rect(toolbar.x, toolbar.y + index * 24, 72, 20),
    }));
    return { toolbar, palette, canvasArea, canvasRect, scale, toolButtons };
  }
  toCanvas(point, layout) {
    if (!layout.canvasRect.contains(point.x, point.y)) return null;
    return {
      x: clamp(Math.floor((point.x - layout.canvasRect.x) / layout.scale), 0, this.canvas.width - 1),
      y: clamp(Math.floor((point.y - layout.canvasRect.y) / layout.scale), 0, this.canvas.height - 1),
    };
  }
  paletteColorAt(point, layout) {
    if (!layout.palette.contains(point.x, point.y)) return -1;
    return clamp(Math.floor((point.x - layout.palette.x) / 18), 0, 15);
  }
  beginStroke(cell, button = 0) {
    const color = button === 2 ? this.secondaryColor : this.color;
    if (this.tool === 'picker') {
      this.setColor(this.canvas.getPixel(cell.x, cell.y), button === 2);
      return true;
    }
    this.canvas.pushHistory();
    this.dragging = true;
    this.dragStart = cell;
    this.dragLast = cell;
    this.preview = null;
    if (this.tool === 'fill') {
      const changed = this.canvas.fillAt(cell.x, cell.y, color);
      this.dragging = false;
      this.dirty = true;
      this.canvas.strokeCount++;
      this.setStatus(`filled ${changed} pixels with ${PALETTE[color].name}`);
      return true;
    }
    if (this.tool === 'pencil' || this.tool === 'brush' || this.tool === 'eraser') {
      const paint = this.tool === 'eraser' ? this.canvas.background : color;
      const size = this.tool === 'pencil' ? 1 : Math.max(3, this.brushSize);
      this.canvas.stamp(cell.x, cell.y, paint, size);
      this.dirty = true;
    }
    if (this.tool === 'spray') {
      this.canvas.spray(cell.x, cell.y, color, 4 + this.brushSize, 28, () => this.rng.next());
      this.dirty = true;
    }
    return true;
  }
  moveStroke(cell, button = 0) {
    if (!this.dragging || !this.dragLast) return false;
    const color = button === 2 ? this.secondaryColor : this.color;
    if (this.tool === 'pencil' || this.tool === 'brush' || this.tool === 'eraser') {
      const paint = this.tool === 'eraser' ? this.canvas.background : color;
      const size = this.tool === 'pencil' ? 1 : Math.max(3, this.brushSize);
      this.canvas.strokeLine(this.dragLast.x, this.dragLast.y, cell.x, cell.y, paint, size);
      this.dirty = true;
    } else if (this.tool === 'spray') {
      this.canvas.spray(cell.x, cell.y, color, 4 + this.brushSize, 18, () => this.rng.next());
      this.dirty = true;
    } else {
      this.preview = { tool: this.tool, x0: this.dragStart.x, y0: this.dragStart.y, x1: cell.x, y1: cell.y, color };
    }
    this.dragLast = cell;
    return true;
  }
  endStroke(cell, button = 0) {
    if (!this.dragging) return false;
    const color = button === 2 ? this.secondaryColor : this.color;
    if (['line', 'rect', 'fillRect', 'circle', 'fillCircle'].includes(this.tool) && cell) {
      this.canvas.shape(this.tool, this.dragStart.x, this.dragStart.y, cell.x, cell.y, color, this.brushSize);
      this.dirty = true;
    }
    this.dragging = false;
    this.dragStart = null;
    this.dragLast = null;
    this.preview = null;
    this.canvas.strokeCount++;
    this.setStatus(`${TOOL_LABELS[this.tool]} - ${this.canvas.strokeCount} strokes`);
    return true;
  }
  drawAt(canvasX, canvasY, color = this.color) {
    this.canvas.pushHistory();
    const drawn = this.canvas.stamp(canvasX, canvasY, color, this.brushSize);
    this.canvas.strokeCount++;
    this.dirty = true;
    return drawn;
  }
  undo() {
    const ok = this.canvas.undo();
    if (ok) this.dirty = true;
    this.setStatus(ok ? 'undid one stroke' : 'nothing to undo');
    return ok;
  }
  redo() {
    const ok = this.canvas.redo();
    if (ok) this.dirty = true;
    this.setStatus(ok ? 'redid one stroke' : 'nothing to redo');
    return ok;
  }
  clearCanvas(color = Color.white) {
    this.canvas.clear(color);
    this.dirty = true;
    this.setStatus('fresh white page');
    return true;
  }
  save(path = this.path) {
    if (!this.ctx?.vfs) throw new Error('paint has no filesystem');
    const data = JSON.stringify(this.canvas.serialize());
    this.ctx.vfs.mkdirp(path.slice(0, path.lastIndexOf('/')) || '/');
    this.ctx.vfs.writeFile(path, data);
    this.path = path;
    this.dirty = false;
    this.setStatus(`saved ${path}`);
    return { path, bytes: data.length };
  }
  load(path = this.path) {
    if (!this.ctx?.vfs) throw new Error('paint has no filesystem');
    const text = this.ctx.vfs.readText(path);
    this.canvas.restore(JSON.parse(text));
    this.path = path;
    this.dirty = false;
    this.setStatus(`opened ${path}`);
    return true;
  }
  exportPPM(path = '/home/osaka/picture.ppm') {
    if (!this.ctx?.vfs) throw new Error('paint has no filesystem');
    const ppm = this.canvas.toPPM();
    this.ctx.vfs.mkdirp(path.slice(0, path.lastIndexOf('/')) || '/');
    this.ctx.vfs.writeFile(path, ppm);
    this.setStatus(`exported ${path}`);
    return { path, bytes: ppm.length };
  }
  handleKey(event) {
    if (event.type !== EventType.KeyDown) return false;
    const lower = event.key.toLowerCase();
    if (event.ctrlKey && lower === 'z') return event.shiftKey ? this.redo() : this.undo();
    if (event.ctrlKey && lower === 'y') return this.redo();
    if (event.ctrlKey && lower === 's') {
      try { this.save(); } catch (error) { this.setStatus(error.message); }
      return true;
    }
    const toolKeys = { p: 'pencil', b: 'brush', l: 'line', r: 'rect', c: 'circle', f: 'fill', e: 'eraser', i: 'picker', s: 'spray' };
    if (toolKeys[lower] && !event.ctrlKey) return this.setTool(toolKeys[lower]);
    if (event.key === '[') {
      this.setBrushSize(this.brushSize - 1);
      return true;
    }
    if (event.key === ']') {
      this.setBrushSize(this.brushSize + 1);
      return true;
    }
    if (event.key === Key.Delete) {
      this.clearCanvas();
      return true;
    }
    return false;
  }
  handleMouse(event, local, rect) {
    const layout = this.layout(rect);
    const point = { x: rect.x + local.x, y: rect.y + local.y };
    if (event.type === EventType.MouseDown) {
      const paletteColor = this.paletteColorAt(point, layout);
      if (paletteColor >= 0) {
        this.setColor(paletteColor, event.button === 2);
        return true;
      }
      for (const button of layout.toolButtons) {
        if (button.rect.contains(point.x, point.y)) return this.setTool(button.tool);
      }
      const cell = this.toCanvas(point, layout);
      if (cell) return this.beginStroke(cell, event.button);
      return false;
    }
    if (event.type === EventType.MouseMove && this.dragging) {
      const cell = this.toCanvas(point, layout) ?? {
        x: clamp(Math.floor((point.x - layout.canvasRect.x) / layout.scale), 0, this.canvas.width - 1),
        y: clamp(Math.floor((point.y - layout.canvasRect.y) / layout.scale), 0, this.canvas.height - 1),
      };
      return this.moveStroke(cell, event.button);
    }
    if (event.type === EventType.MouseUp && this.dragging) {
      const cell = {
        x: clamp(Math.floor((point.x - layout.canvasRect.x) / layout.scale), 0, this.canvas.width - 1),
        y: clamp(Math.floor((point.y - layout.canvasRect.y) / layout.scale), 0, this.canvas.height - 1),
      };
      return this.endStroke(cell, event.button);
    }
    return false;
  }
  drawPreview(fb, layout) {
    if (!this.preview) return;
    const p = this.preview;
    const x0 = layout.canvasRect.x + p.x0 * layout.scale;
    const y0 = layout.canvasRect.y + p.y0 * layout.scale;
    const x1 = layout.canvasRect.x + p.x1 * layout.scale;
    const y1 = layout.canvasRect.y + p.y1 * layout.scale;
    const left = Math.min(x0, x1);
    const top = Math.min(y0, y1);
    const width = Math.abs(x1 - x0) + layout.scale;
    const height = Math.abs(y1 - y0) + layout.scale;
    if (p.tool === 'line') fb.line(x0, y0, x1, y1, p.color);
    else if (p.tool === 'fillRect') fb.fillRect(left, top, width, height, p.color);
    else if (p.tool === 'circle' || p.tool === 'fillCircle') {
      const radius = Math.max(2, Math.floor(Math.max(width, height) / 2));
      if (p.tool === 'circle') fb.circle(left + Math.floor(width / 2), top + Math.floor(height / 2), radius, p.color);
      else fb.fillCircle(left + Math.floor(width / 2), top + Math.floor(height / 2), radius, p.color);
    } else fb.rect(left, top, width, height, p.color);
  }
  draw(fb, rect, colors) {
    this.beginDraw();
    const layout = this.layout(rect);
    fb.fillRect(rect.x, rect.y, rect.width, rect.height, colors.windowBg);
    for (const button of layout.toolButtons) {
      drawButton(fb, button.rect.x, button.rect.y, button.rect.width, button.rect.height,
        TOOL_LABELS[button.tool], colors, { pressed: this.tool === button.tool });
      this.addRegion(`tool:${button.tool}`, button.rect, { tool: button.tool });
    }
    fb.fillRect(layout.canvasRect.x - 2, layout.canvasRect.y - 2,
      layout.canvasRect.width + 4, layout.canvasRect.height + 4, colors.border);
    for (let y = 0; y < this.canvas.height; y++) {
      for (let x = 0; x < this.canvas.width; x++) {
        const color = this.canvas.getPixel(x, y);
        const dx = layout.canvasRect.x + x * layout.scale;
        const dy = layout.canvasRect.y + y * layout.scale;
        if (layout.scale === 1) fb.setPixel(dx, dy, color);
        else fb.fillRect(dx, dy, layout.scale, layout.scale, color);
      }
    }
    this.drawPreview(fb, layout);
    for (let i = 0; i < 16; i++) {
      const x = layout.palette.x + i * 18;
      fb.fillRect(x, layout.palette.y, 17, 17, i);
      fb.rect(x, layout.palette.y, 17, 17, i === this.color ? colors.focus : colors.border);
      if (i === this.secondaryColor) fb.setPixel(x + 8, layout.palette.y + 8, i === Color.white ? Color.black : Color.white);
      this.addRegion(`color:${i}`, new Rect(x, layout.palette.y, 17, 17), { color: i });
    }
    const infoX = layout.palette.right + 8;
    if (infoX + 60 < rect.right) {
      fb.drawText(infoX, layout.palette.y + 5, `${PALETTE[this.color].name} ${this.brushSize}px`, colors.windowText);
    }
    drawStatusBar(fb, rect, `${this.path}${this.dirty ? ' *' : ''} - ${this.statusText()}`,
      colors, `${this.canvas.width}x${this.canvas.height}`);
  }
  serialize() {
    return {
      canvas: this.canvas.serialize(), tool: this.tool, color: this.color,
      secondaryColor: this.secondaryColor, brushSize: this.brushSize,
      path: this.path, dirty: this.dirty,
    };
  }
  restore(data) {
    if (!data) return this;
    this.canvas.restore(data.canvas);
    if (PAINT_TOOLS.includes(data.tool)) this.tool = data.tool;
    this.color = normalizeColor(data.color ?? Color.black);
    this.secondaryColor = normalizeColor(data.secondaryColor ?? Color.white);
    this.brushSize = clamp(Math.floor(data.brushSize ?? 1), 1, 9);
    this.path = String(data.path ?? this.path);
    this.dirty = !!data.dirty;
    return this;
  }
}
