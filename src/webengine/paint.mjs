import {
  parseColor, splitTopLevel, splitValueTokens, parseLength,
  transformMatrix, applyMatrix,
} from "./css.mjs";
export const GLYPHS = {
  " ": ["     ", "     ", "     ", "     ", "     ", "     ", "     "],
  "!": ["  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "     ", "  #  "],
  '"': [" # # ", " # # ", " # # ", "     ", "     ", "     ", "     "],
  "#": [" # # ", " # # ", "#####", " # # ", "#####", " # # ", " # # "],
  "$": ["  #  ", " ####", "# #  ", " ### ", "  # #", "#### ", "  #  "],
  "%": ["##   #", "##  # ", "    # ", "   #  ", "  #   ", " #  ##", "#   ##"],
  "&": [" ##  ", "#  # ", "# #  ", " #   ", "# # #", "#  # ", " ## #"],
  "'": ["  #  ", "  #  ", " #   ", "     ", "     ", "     ", "     "],
  "(": ["    #", "   # ", "  #  ", "  #  ", "  #  ", "   # ", "    #"],
  ")": ["#    ", " #   ", "  #  ", "  #  ", "  #  ", " #   ", "#    "],
  "*": ["     ", " # # ", "  #  ", "#####", "  #  ", " # # ", "     "],
  "+": ["     ", "  #  ", "  #  ", "#####", "  #  ", "  #  ", "     "],
  ",": ["     ", "     ", "     ", "     ", "     ", "  #  ", " #   "],
  "-": ["     ", "     ", "     ", "#####", "     ", "     ", "     "],
  ".": ["     ", "     ", "     ", "     ", "     ", "     ", "  #  "],
  "/": ["    #", "    #", "   # ", "  #  ", " #   ", "#    ", "#    "],
  "0": [" ### ", "#  ##", "# # #", "##  #", "#   #", "#   #", " ### "],
  "1": ["  #  ", " ##  ", "# #  ", "  #  ", "  #  ", "  #  ", "#####"],
  "2": [" ### ", "#   #", "    #", "   # ", "  #  ", " #   ", "#####"],
  "3": ["#####", "   # ", "  #  ", "   # ", "    #", "#   #", " ### "],
  "4": ["   # ", "  ## ", " # # ", "#  # ", "#####", "   # ", "   # "],
  "5": ["#####", "#    ", "#### ", "    #", "    #", "#   #", " ### "],
  "6": ["  #  ", " #   ", "#    ", "#### ", "#   #", "#   #", " ### "],
  "7": ["#####", "    #", "   # ", "  #  ", " #   ", " #   ", " #   "],
  "8": [" ### ", "#   #", "#   #", " ### ", "#   #", "#   #", " ### "],
  "9": [" ### ", "#   #", "#   #", " ####", "    #", "   # ", "  #  "],
  ":": ["     ", "  #  ", "     ", "     ", "     ", "  #  ", "     "],
  ";": ["     ", "  #  ", "     ", "     ", "     ", "  #  ", " #   "],
  "<": ["    #", "   # ", "  #  ", " #   ", "  #  ", "   # ", "    #"],
  "=": ["     ", "     ", "#####", "     ", "#####", "     ", "     "],
  ">": ["#    ", " #   ", "  #  ", "   # ", "  #  ", " #   ", "#    "],
  "?": [" ### ", "#   #", "    #", "   # ", "  #  ", "     ", "  #  "],
  "@": [" ### ", "#   #", "# ###", "# # #", "# ###", "#    ", " ### "],
  A: [" ### ", "#   #", "#   #", "#####", "#   #", "#   #", "#   #"],
  B: ["#### ", "#   #", "#   #", "#### ", "#   #", "#   #", "#### "],
  C: [" ### ", "#   #", "#    ", "#    ", "#    ", "#   #", " ### "],
  D: ["#### ", "#   #", "#   #", "#   #", "#   #", "#   #", "#### "],
  E: ["#####", "#    ", "#    ", "#### ", "#    ", "#    ", "#####"],
  F: ["#####", "#    ", "#    ", "#### ", "#    ", "#    ", "#    "],
  G: [" ### ", "#   #", "#    ", "#  ##", "#   #", "#   #", " ### "],
  H: ["#   #", "#   #", "#   #", "#####", "#   #", "#   #", "#   #"],
  I: ["#####", "  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "#####"],
  J: ["#####", "    #", "    #", "    #", "    #", "#   #", " ### "],
  K: ["#   #", "#  # ", "# #  ", "##   ", "# #  ", "#  # ", "#   #"],
  L: ["#    ", "#    ", "#    ", "#    ", "#    ", "#    ", "#####"],
  M: ["#   #", "## ##", "# # #", "# # #", "#   #", "#   #", "#   #"],
  N: ["#   #", "##  #", "# # #", "#  ##", "#   #", "#   #", "#   #"],
  O: [" ### ", "#   #", "#   #", "#   #", "#   #", "#   #", " ### "],
  P: ["#### ", "#   #", "#   #", "#### ", "#    ", "#    ", "#    "],
  Q: [" ### ", "#   #", "#   #", "#   #", "# # #", "#  # ", " ## #"],
  R: ["#### ", "#   #", "#   #", "#### ", "# #  ", "#  # ", "#   #"],
  S: [" ####", "#    ", "#    ", " ### ", "    #", "    #", "#### "],
  T: ["#####", "  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "  #  "],
  U: ["#   #", "#   #", "#   #", "#   #", "#   #", "#   #", " ### "],
  V: ["#   #", "#   #", "#   #", "#   #", "#   #", " # # ", "  #  "],
  W: ["#   #", "#   #", "#   #", "# # #", "# # #", "## ##", "#   #"],
  X: ["#   #", " # # ", "  #  ", "  #  ", "  #  ", " # # ", "#   #"],
  Y: ["#   #", "#   #", " # # ", "  #  ", "  #  ", "  #  ", "  #  "],
  Z: ["#####", "    #", "   # ", "  #  ", " #   ", "#    ", "#####"],
  "[": ["  ###", "  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "  ###"],
  "\\": ["#    ", "#    ", " #   ", "  #  ", "   # ", "    #", "    #"],
  "]": ["###  ", "  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "###  "],
  "^": ["  #  ", " # # ", "     ", "     ", "     ", "     ", "     "],
  _: ["     ", "     ", "     ", "     ", "     ", "     ", "#####"],
  "`": ["  #  ", "  #  ", "   # ", "     ", "     ", "     ", "     "],
  a: ["     ", "     ", " ####", "    #", " ####", "#   #", " ####"],
  b: ["#    ", "#    ", "#### ", "#   #", "#   #", "#   #", "#### "],
  c: ["     ", "     ", " ### ", "#    ", "#    ", "#    ", " ### "],
  d: ["    #", "    #", " ####", "#   #", "#   #", "#   #", " ####"],
  e: ["     ", "     ", " ### ", "#   #", "#####", "#    ", " ### "],
  f: ["  ## ", " #   ", "#### ", " #   ", " #   ", " #   ", " #   "],
  g: ["     ", " ####", "#   #", "#   #", " ####", "    #", " ### "],
  h: ["#    ", "#    ", "#### ", "#   #", "#   #", "#   #", "#   #"],
  i: ["  #  ", "     ", " ##  ", "  #  ", "  #  ", "  #  ", "#####"],
  j: ["    #", "     ", "   ##", "    #", "    #", "    #", " ### "],
  k: ["#    ", "#    ", "#  # ", "# #  ", "##   ", "# #  ", "#  # "],
  l: ["##   ", " #   ", " #   ", " #   ", " #   ", " #   ", "###  "],
  m: ["     ", "     ", "## # ", "# # #", "# # #", "# # #", "# # #"],
  n: ["     ", "     ", "#### ", "#   #", "#   #", "#   #", "#   #"],
  o: ["     ", "     ", " ### ", "#   #", "#   #", "#   #", " ### "],
  p: ["     ", "     ", "#### ", "#   #", "#   #", "#### ", "#    "],
  q: ["     ", "     ", " ####", "#   #", "#   #", " ####", "    #"],
  r: ["     ", "     ", "# ## ", "##  #", "#    ", "#    ", "#    "],
  s: ["     ", "     ", " ####", "#    ", " ### ", "    #", "#### "],
  t: [" #   ", " #   ", "#### ", " #   ", " #   ", " #  #", "  #  "],
  u: ["     ", "     ", "#   #", "#   #", "#   #", "#  ##", " ## #"],
  v: ["     ", "     ", "#   #", "#   #", "#   #", " # # ", "  #  "],
  w: ["     ", "     ", "#   #", "# # #", "# # #", "# # #", " # # "],
  x: ["     ", "     ", "#   #", " # # ", "  #  ", " # # ", "#   #"],
  y: ["     ", "     ", "#   #", "#   #", "#   #", " ####", "    #"],
  z: ["     ", "     ", "#####", "   # ", "  #  ", " #   ", "#####"],
  "{": ["   ##", "  #  ", "  #  ", " #   ", "  #  ", "  #  ", "   ##"],
  "|": ["  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "  #  "],
  "}": ["##   ", "  #  ", "  #  ", "   # ", "  #  ", "  #  ", "##   "],
  "~": ["     ", "     ", " ##  #", "#  ## ", "     ", "     ", "     "],
};
const GLYPH_FALLBACK = ["#####", "#   #", "    #", "   # ", "  #  ",
  "     ", "  #  "];
export function glyphFor(ch) {
  if (GLYPHS[ch]) return GLYPHS[ch];
  const base = ch.normalize("NFD")[0];
  if (GLYPHS[base]) return GLYPHS[base];
  if (ch.codePointAt(0) > 0x2E7F) {
    return ["#####", "#   #", "# # #", "#   #", "# # #", "#   #", "#####"];
  }
  return GLYPH_FALLBACK;
}
export class Framebuffer {
  constructor(width, height) {
    this.width = Math.max(1, Math.round(width));
    this.height = Math.max(1, Math.round(height));
    this.data = new Uint8ClampedArray(this.width * this.height * 4);
    this.clear({ r: 255, g: 255, b: 255, a: 1 });
  }
  clear(color) {
    for (let i = 0; i < this.data.length; i += 4) {
      this.data[i] = color.r;
      this.data[i + 1] = color.g;
      this.data[i + 2] = color.b;
      this.data[i + 3] = Math.round((color.a ?? 1) * 255);
    }
  }
  getPixel(x, y) {
    const px = Math.floor(x);
    const py = Math.floor(y);
    if (px < 0 || py < 0 || px >= this.width || py >= this.height) return null;
    const i = (py * this.width + px) * 4;
    return { r: this.data[i], g: this.data[i + 1], b: this.data[i + 2],
      a: this.data[i + 3] / 255 };
  }
  setPixel(x, y, color) {
    const px = Math.floor(x);
    const py = Math.floor(y);
    if (px < 0 || py < 0 || px >= this.width || py >= this.height) return;
    const i = (py * this.width + px) * 4;
    const a = color.a ?? 1;
    if (a >= 1) {
      this.data[i] = color.r;
      this.data[i + 1] = color.g;
      this.data[i + 2] = color.b;
      this.data[i + 3] = 255;
    } else if (a > 0) {
      this.data[i] = Math.round(color.r * a + this.data[i] * (1 - a));
      this.data[i + 1] = Math.round(color.g * a + this.data[i + 1] * (1 - a));
      this.data[i + 2] = Math.round(color.b * a + this.data[i + 2] * (1 - a));
      this.data[i + 3] = Math.max(this.data[i + 3], Math.round(a * 255));
    }
  }
  fillRect(x, y, width, height, color, clip = null) {
    const x0 = Math.max(0, Math.floor(x), clip ? Math.floor(clip.x) : 0);
    const y0 = Math.max(0, Math.floor(y), clip ? Math.floor(clip.y) : 0);
    const x1 = Math.min(this.width, Math.ceil(x + width),
      clip ? Math.ceil(clip.x + clip.width) : this.width);
    const y1 = Math.min(this.height, Math.ceil(y + height),
      clip ? Math.ceil(clip.y + clip.height) : this.height);
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) this.setPixel(px, py, color);
    }
  }
  fillRoundedRect(x, y, width, height, radius, color, clip = null) {
    const r = Math.min(radius, width / 2, height / 2);
    if (r <= 0) {
      this.fillRect(x, y, width, height, color, clip);
      return;
    }
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.width, Math.ceil(x + width));
    const y1 = Math.min(this.height, Math.ceil(y + height));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        if (clip && (px < clip.x || px >= clip.x + clip.width ||
            py < clip.y || py >= clip.y + clip.height)) continue;
        const cx = px < x + r ? x + r : px > x + width - r - 1 ?
          x + width - r - 1 : px;
        const cy = py < y + r ? y + r : py > y + height - r - 1 ?
          y + height - r - 1 : py;
        const dx = px - cx;
        const dy = py - cy;
        if (dx * dx + dy * dy <= r * r) this.setPixel(px, py, color);
      }
    }
  }
  strokeRect(x, y, width, height, lineWidth, color, clip = null) {
    this.fillRect(x, y, width, lineWidth, color, clip);
    this.fillRect(x, y + height - lineWidth, width, lineWidth, color, clip);
    this.fillRect(x, y, lineWidth, height, color, clip);
    this.fillRect(x + width - lineWidth, y, lineWidth, height, color, clip);
  }
  drawLine(x1, y1, x2, y2, color, lineWidth = 1, clip = null) {
    const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1)));
    for (let i = 0; i <= steps; i++) {
      const x = x1 + (x2 - x1) * i / steps;
      const y = y1 + (y2 - y1) * i / steps;
      this.fillRect(x, y, lineWidth, lineWidth, color, clip);
    }
  }
  fillCircle(cx, cy, radius, color, clip = null) {
    const x0 = Math.floor(cx - radius);
    const x1 = Math.ceil(cx + radius);
    const y0 = Math.floor(cy - radius);
    const y1 = Math.ceil(cy + radius);
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        if ((px - cx) ** 2 + (py - cy) ** 2 <= radius * radius) {
          if (clip && (px < clip.x || px >= clip.x + clip.width ||
              py < clip.y || py >= clip.y + clip.height)) continue;
          this.setPixel(px, py, color);
        }
      }
    }
  }
  drawText(text, x, y, fontSize, color, clip = null, bold = false) {
    const scaleX = fontSize * 0.6 / 6;
    const scaleY = fontSize / 7;
    let cursorX = x;
    for (const ch of String(text)) {
      const glyph = glyphFor(ch);
      const advance = ch === " " ? fontSize * 0.28 :
        fontSize * 0.6;
      for (let row = 0; row < 7; row++) {
        for (let col = 0; col < 5; col++) {
          if (glyph[row][col] !== "#") continue;
          const px = cursorX + col * scaleX;
          const py = y + row * scaleY;
          this.fillRect(px, py, Math.max(1, scaleX), Math.max(1, scaleY),
            color, clip);
          if (bold) {
            this.fillRect(px + Math.max(1, scaleX * 0.5), py,
              Math.max(1, scaleX), Math.max(1, scaleY), color, clip);
          }
        }
      }
      cursorX += advance;
    }
    return cursorX - x;
  }
  toPPM() {
    const header = `P6\n${this.width} ${this.height}\n255\n`;
    const bytes = new Uint8Array(header.length + this.width * this.height * 3);
    for (let i = 0; i < header.length; i++) bytes[i] = header.charCodeAt(i);
    let out = header.length;
    for (let i = 0; i < this.data.length; i += 4) {
      bytes[out++] = this.data[i];
      bytes[out++] = this.data[i + 1];
      bytes[out++] = this.data[i + 2];
    }
    return bytes;
  }
  checksum() {
    let hash = 2166136261;
    for (let i = 0; i < this.data.length; i++) {
      hash ^= this.data[i];
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
  }
  countColor(color) {
    let count = 0;
    for (let i = 0; i < this.data.length; i += 4) {
      if (this.data[i] === color.r && this.data[i + 1] === color.g &&
          this.data[i + 2] === color.b) count++;
    }
    return count;
  }
}
export class DisplayItem {
  constructor(type, data = {}) {
    this.type = type;
    Object.assign(this, data);
  }
}
export function parseGradient(value) {
  const s = String(value).trim();
  const linear = /^linear-gradient\(([\s\S]+)\)$/.exec(s);
  const radial = /^radial-gradient\(([\s\S]+)\)$/.exec(s);
  if (!linear && !radial) return null;
  const body = (linear || radial)[1];
  const parts = splitTopLevel(body).map((p) => p.trim());
  let angle = 180;
  let shape = "ellipse";
  let start = 0;
  if (linear && parts[0]) {
    const deg = /^(-?[0-9.]+)deg$/.exec(parts[0]);
    const to = /^to\s+(.+)$/.exec(parts[0]);
    if (deg) {
      angle = parseFloat(deg[1]);
      start = 1;
    } else if (to) {
      const dirs = { top: 0, right: 90, bottom: 180, left: 270,
        "top right": 45, "right top": 45, "bottom right": 135,
        "right bottom": 135, "bottom left": 225, "left bottom": 225,
        "top left": 315, "left top": 315 };
      angle = dirs[to[1].trim()] ?? 180;
      start = 1;
    }
  }
  if (radial && parts[0] && /circle|ellipse|at\s/.test(parts[0])) {
    shape = parts[0].includes("circle") ? "circle" : "ellipse";
    start = 1;
  }
  const stops = [];
  const stopParts = parts.slice(start);
  stopParts.forEach((part, idx) => {
    const tokens = splitValueTokens(part);
    let color = null;
    let position = null;
    for (const token of tokens) {
      if (token.endsWith("%")) position = parseFloat(token) / 100;
      else if (!color) color = parseColor(token);
    }
    if (color) {
      stops.push({ color, position: position ??
        (stopParts.length === 1 ? 0 : idx / (stopParts.length - 1)) });
    }
  });
  if (!stops.length) return null;
  stops.sort((a, b) => a.position - b.position);
  return { kind: linear ? "linear" : "radial", angle, shape, stops };
}
export function gradientColorAt(gradient, t) {
  const stops = gradient.stops;
  if (t <= stops[0].position) return stops[0].color;
  if (t >= stops.at(-1).position) return stops.at(-1).color;
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i].position) {
      const prev = stops[i - 1];
      const span = stops[i].position - prev.position || 1;
      const local = (t - prev.position) / span;
      const mix = (a, b) => Math.round(a + (b - a) * local);
      return { r: mix(prev.color.r, stops[i].color.r),
        g: mix(prev.color.g, stops[i].color.g),
        b: mix(prev.color.b, stops[i].color.b),
        a: prev.color.a + (stops[i].color.a - prev.color.a) * local };
    }
  }
  return stops.at(-1).color;
}
export function parseBoxShadow(value, style) {
  const s = String(value || "").trim();
  if (!s || s === "none") return [];
  return splitTopLevel(s).map((part) => {
    const tokens = splitValueTokens(part.trim());
    const lengths = [];
    let color = null;
    let inset = false;
    for (const token of tokens) {
      if (token === "inset") inset = true;
      else if (parseColor(token)) color = parseColor(token);
      else {
        const len = parseLength(token, { fontSize: style?.fontSizePx || 16 });
        if (len !== null) lengths.push(len);
      }
    }
    return { inset, offsetX: lengths[0] || 0, offsetY: lengths[1] || 0,
      blur: lengths[2] || 0, spread: lengths[3] || 0,
      color: color || { r: 0, g: 0, b: 0, a: 0.5 } };
  });
}
export class Painter {
  constructor(options = {}) {
    this.viewportWidth = options.width ?? 1024;
    this.viewportHeight = options.height ?? 768;
    this.scrollX = options.scrollX || 0;
    this.scrollY = options.scrollY || 0;
  }
  buildDisplayList(rootBox) {
    const items = [];
    if (!rootBox) return items;
    const htmlBox = rootBox;
    const bodyBox = rootBox.children.find((c) =>
      c.element?.localName === "body");
    const canvasColor = this.canvasBackground(htmlBox, bodyBox);
    items.push(new DisplayItem("rect", { x: 0, y: 0,
      width: this.viewportWidth, height: this.viewportHeight,
      color: canvasColor, element: null }));
    this.paintBox(rootBox, items, { opacity: 1, clip: null,
      transform: null });
    return items;
  }
  canvasBackground(htmlBox, bodyBox) {
    for (const box of [htmlBox, bodyBox]) {
      const color = box?.style?.color("background-color");
      if (color && color.a > 0) return color;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  }
  stackingChildren(box) {
    const negative = [];
    const normal = [];
    const positionedAuto = [];
    const positive = [];
    for (const child of box.children) {
      const style = child.style;
      if (!style || style.keyword("display") === "none") continue;
      if (style.keyword("visibility") === "hidden") {
        normal.push(child);
        continue;
      }
      const position = style.keyword("position");
      const zRaw = style.getPropertyValue("z-index").trim().toLowerCase();
      const z = zRaw === "auto" ? null : parseInt(zRaw, 10);
      const createsStacking = position !== "static" && z !== null ||
        parseFloat(style.getPropertyValue("opacity")) < 1 ||
        style.keyword("transform") !== "none";
      if (createsStacking && z !== null && z < 0) negative.push([z, child]);
      else if (createsStacking && z !== null && z > 0) positive.push([z, child]);
      else if (position !== "static" || createsStacking) {
        positionedAuto.push(child);
      } else normal.push(child);
    }
    negative.sort((a, b) => a[0] - b[0]);
    positive.sort((a, b) => a[0] - b[0]);
    return { negative: negative.map(([, c]) => c), normal,
      positionedAuto, positive: positive.map(([, c]) => c) };
  }
  paintBox(box, items, context) {
    const style = box.style;
    if (!style || style.keyword("display") === "none") return;
    const opacity = context.opacity *
      Math.max(0, Math.min(1, parseFloat(style.getPropertyValue("opacity")) || 0
        || (style.getPropertyValue("opacity").trim() === "0" ? 0 : 1)));
    const ownOpacity = parseFloat(style.getPropertyValue("opacity"));
    const effectiveOpacity = context.opacity *
      (Number.isNaN(ownOpacity) ? 1 : Math.max(0, Math.min(1, ownOpacity)));
    void opacity;
    if (effectiveOpacity <= 0) return;
    let transform = context.transform;
    const transformValue = style.getPropertyValue("transform");
    if (transformValue && transformValue.trim() !== "none") {
      const origin = this.transformOrigin(box, style);
      const matrix = transformMatrix(transformValue, {
        fontSize: style.fontSizePx, percentBase: box.width });
      const shifted = [matrix[0], matrix[1], matrix[2], matrix[3],
        matrix[4] + origin.x - (matrix[0] * origin.x + matrix[2] * origin.y),
        matrix[5] + origin.y - (matrix[1] * origin.x + matrix[3] * origin.y)];
      transform = shifted;
    }
    const ctx = { opacity: effectiveOpacity, clip: context.clip, transform };
    const visible = style.keyword("visibility") !== "hidden" &&
      style.keyword("visibility") !== "collapse";
    if (visible) {
      this.paintShadows(box, style, items, ctx);
      this.paintBackground(box, style, items, ctx);
      this.paintBorders(box, style, items, ctx);
      this.paintReplaced(box, style, items, ctx);
      this.paintMarker(box, style, items, ctx);
    }
    let childClip = context.clip;
    const overflowX = style.keyword("overflow-x");
    const overflowY = style.keyword("overflow-y");
    if (["hidden", "scroll", "auto", "clip"].includes(overflowX) ||
        ["hidden", "scroll", "auto", "clip"].includes(overflowY)) {
      const pad = box.paddingBox;
      childClip = intersectClip(context.clip,
        { x: pad.x, y: pad.y, width: pad.width, height: pad.height });
    }
    const childCtx = { ...ctx, clip: childClip };
    const groups = this.stackingChildren(box);
    for (const child of groups.negative) this.paintBox(child, items, childCtx);
    for (const child of groups.normal) {
      if (child.style?.keyword("float") !== "none" &&
          child.style?.keyword("float")) {
        this.paintBox(child, items, childCtx);
      }
    }
    if (visible) this.paintLines(box, style, items, childCtx);
    for (const child of groups.normal) {
      if (!child.style || child.style.keyword("float") === "none") {
        this.paintBox(child, items, childCtx);
      }
    }
    for (const child of groups.positionedAuto) {
      this.paintBox(child, items, childCtx);
    }
    for (const child of groups.positive) this.paintBox(child, items, childCtx);
    if (visible) this.paintOutline(box, style, items, ctx);
  }
  transformOrigin(box, style) {
    const raw = style.getPropertyValue("transform-origin") || "50% 50%";
    const parts = raw.trim().split(/\s+/);
    const resolve = (value, size, start) => {
      if (value === "left" || value === "top") return start;
      if (value === "center") return start + size / 2;
      if (value === "right" || value === "bottom") return start + size;
      const len = parseLength(value, { fontSize: style.fontSizePx,
        percentBase: size });
      return start + (len ?? size / 2);
    };
    return { x: resolve(parts[0] || "50%", box.width, box.x),
      y: resolve(parts[1] || "50%", box.height, box.y) };
  }
  withOpacity(color, opacity) {
    if (!color) return null;
    return { ...color, a: (color.a ?? 1) * opacity };
  }
  paintShadows(box, style, items, ctx) {
    const shadows = parseBoxShadow(style.getPropertyValue("box-shadow"), style);
    for (const shadow of shadows) {
      if (shadow.inset) continue;
      items.push(new DisplayItem("shadow", {
        x: box.x + shadow.offsetX - shadow.spread,
        y: box.y + shadow.offsetY - shadow.spread,
        width: box.width + shadow.spread * 2,
        height: box.height + shadow.spread * 2,
        blur: shadow.blur, radius: this.borderRadius(box, style),
        color: this.withOpacity(shadow.color, ctx.opacity),
        clip: ctx.clip, transform: ctx.transform, element: box.element,
      }));
    }
  }
  borderRadius(box, style) {
    const raw = style.getPropertyValue("border-top-left-radius");
    const value = parseLength(raw, { fontSize: style.fontSizePx,
      percentBase: box.width });
    return value === null ? 0 : value;
  }
  paintBackground(box, style, items, ctx) {
    const color = style.color("background-color");
    const radius = this.borderRadius(box, style);
    if (color && color.a > 0) {
      items.push(new DisplayItem(radius > 0 ? "roundedRect" : "rect", {
        x: box.x, y: box.y, width: box.width, height: box.height,
        radius, color: this.withOpacity(color, ctx.opacity),
        clip: ctx.clip, transform: ctx.transform, element: box.element,
      }));
    }
    const image = style.getPropertyValue("background-image").trim();
    if (image && image !== "none") {
      const gradient = parseGradient(image);
      if (gradient) {
        items.push(new DisplayItem("gradient", {
          x: box.x, y: box.y, width: box.width, height: box.height,
          gradient, opacity: ctx.opacity, clip: ctx.clip,
          transform: ctx.transform, element: box.element,
        }));
      } else if (/^url\(/.test(image)) {
        items.push(new DisplayItem("image", {
          x: box.x, y: box.y, width: box.width, height: box.height,
          src: image.slice(4, -1).replace(/^["']|["']$/g, ""),
          opacity: ctx.opacity, clip: ctx.clip, transform: ctx.transform,
          element: box.element,
        }));
      }
    }
  }
  paintBorders(box, style, items, ctx) {
    const sides = [
      { name: "top", x: box.x, y: box.y, width: box.width,
        height: box.border.top },
      { name: "bottom", x: box.x, y: box.y + box.height - box.border.bottom,
        width: box.width, height: box.border.bottom },
      { name: "left", x: box.x, y: box.y, width: box.border.left,
        height: box.height },
      { name: "right", x: box.x + box.width - box.border.right, y: box.y,
        width: box.border.right, height: box.height },
    ];
    for (const side of sides) {
      if (side.width <= 0 || side.height <= 0) continue;
      const borderStyle = style.keyword(`border-${side.name}-style`);
      if (borderStyle === "none" || borderStyle === "hidden") continue;
      let color = style.color(`border-${side.name}-color`);
      if (!color) color = style.color("color");
      if (borderStyle === "groove" || borderStyle === "inset") {
        color = shadeColor(color, side.name === "top" || side.name === "left" ?
          0.6 : 1.3);
      }
      if (borderStyle === "ridge" || borderStyle === "outset") {
        color = shadeColor(color, side.name === "top" || side.name === "left" ?
          1.3 : 0.6);
      }
      const dashed = borderStyle === "dashed" || borderStyle === "dotted";
      items.push(new DisplayItem(dashed ? "dashedRect" : "rect", {
        x: side.x, y: side.y, width: side.width, height: side.height,
        color: this.withOpacity(color, ctx.opacity),
        dash: borderStyle === "dotted" ? 2 : 6,
        clip: ctx.clip, transform: ctx.transform, element: box.element,
      }));
      if (borderStyle === "double") {
        const inset = Math.max(1, (side.name === "top" ||
          side.name === "bottom" ? side.height : side.width) / 3);
        items.push(new DisplayItem("rect", {
          x: side.name === "left" ? side.x + inset : side.x,
          y: side.name === "top" ? side.y + inset : side.y,
          width: side.name === "left" || side.name === "right" ?
            Math.max(1, side.width - inset * 2) : side.width,
          height: side.name === "top" || side.name === "bottom" ?
            Math.max(1, side.height - inset * 2) : side.height,
          color: this.withOpacity(style.color("background-color") ||
            { r: 255, g: 255, b: 255, a: 1 }, ctx.opacity),
          clip: ctx.clip, transform: ctx.transform, element: box.element,
        }));
      }
    }
  }
  paintOutline(box, style, items, ctx) {
    const outlineStyle = style.keyword("outline-style");
    if (!outlineStyle || outlineStyle === "none") return;
    const width = parseLength(style.getPropertyValue("outline-width"),
      { fontSize: style.fontSizePx }) ?? 1;
    const offset = parseLength(style.getPropertyValue("outline-offset"),
      { fontSize: style.fontSizePx }) ?? 0;
    const color = style.color("outline-color") || style.color("color");
    items.push(new DisplayItem("strokeRect", {
      x: box.x - offset - width, y: box.y - offset - width,
      width: box.width + (offset + width) * 2,
      height: box.height + (offset + width) * 2, lineWidth: width,
      color: this.withOpacity(color, ctx.opacity), clip: ctx.clip,
      transform: ctx.transform, element: box.element,
    }));
  }
  paintMarker(box, style, items, ctx) {
    if (!box.marker || !box.marker.text) return;
    const color = style.color("color");
    const fontSize = style.fontSizePx;
    const textWidth = box.marker.text.length * fontSize * 0.6;
    items.push(new DisplayItem("text", {
      text: box.marker.text,
      x: box.contentX - textWidth - 8,
      y: box.contentY, fontSize, color: this.withOpacity(color, ctx.opacity),
      bold: parseInt(style.getPropertyValue("font-weight")) >= 700,
      clip: ctx.clip, transform: ctx.transform, element: box.element,
    }));
  }
  paintReplaced(box, style, items, ctx) {
    const el = box.element;
    if (!el) return;
    const tag = el.localName;
    if (tag === "img") {
      items.push(new DisplayItem("image", {
        x: box.contentX, y: box.contentY, width: box.contentWidth,
        height: box.contentHeight, src: el.getAttribute("src") || "",
        alt: el.getAttribute("alt") || "", opacity: ctx.opacity,
        clip: ctx.clip, transform: ctx.transform, element: el,
      }));
    } else if (tag === "hr") {
      items.push(new DisplayItem("rect", {
        x: box.contentX, y: box.contentY, width: box.contentWidth,
        height: Math.max(1, box.contentHeight),
        color: this.withOpacity({ r: 128, g: 128, b: 128, a: 1 }, ctx.opacity),
        clip: ctx.clip, transform: ctx.transform, element: el,
      }));
    } else if (tag === "input") {
      this.paintInput(box, style, items, ctx);
    } else if (tag === "select") {
      const value = el.value;
      const option = el.querySelectorAll("option")
        .find((o) => (o.getAttribute("value") ?? o.textContent.trim()) === value);
      const label = option ? option.textContent.trim() : value;
      items.push(new DisplayItem("text", {
        text: label, x: box.contentX + 2, y: box.contentY + 2,
        fontSize: style.fontSizePx,
        color: this.withOpacity(style.color("color"), ctx.opacity),
        clip: ctx.clip, transform: ctx.transform, element: el,
      }));
      items.push(new DisplayItem("text", {
        text: "v", x: box.x + box.width - 16, y: box.contentY + 2,
        fontSize: style.fontSizePx,
        color: this.withOpacity(style.color("color"), ctx.opacity),
        clip: ctx.clip, transform: ctx.transform, element: el,
      }));
    } else if (tag === "progress" || tag === "meter") {
      const max = parseFloat(el.getAttribute("max")) || 1;
      const value = parseFloat(el.getAttribute("value")) || 0;
      const fraction = Math.max(0, Math.min(1, value / max));
      items.push(new DisplayItem("rect", {
        x: box.contentX, y: box.contentY,
        width: box.contentWidth * fraction, height: box.contentHeight,
        color: this.withOpacity({ r: 0, g: 120, b: 215, a: 1 }, ctx.opacity),
        clip: ctx.clip, transform: ctx.transform, element: el,
      }));
    } else if (tag === "canvas" || tag === "video" || tag === "iframe") {
      items.push(new DisplayItem("image", {
        x: box.contentX, y: box.contentY, width: box.contentWidth,
        height: box.contentHeight, src: el.getAttribute("src") || "",
        alt: tag, opacity: ctx.opacity, clip: ctx.clip,
        transform: ctx.transform, element: el,
      }));
    }
  }
  paintInput(box, style, items, ctx) {
    const el = box.element;
    const type = el.type;
    const color = this.withOpacity(style.color("color"), ctx.opacity);
    if (type === "checkbox" || type === "radio") {
      if (el.checked) {
        if (type === "radio") {
          items.push(new DisplayItem("circle", {
            x: box.x + box.width / 2, y: box.y + box.height / 2,
            radius: Math.min(box.width, box.height) / 4,
            color, clip: ctx.clip, transform: ctx.transform, element: el,
          }));
        } else {
          items.push(new DisplayItem("line", {
            x1: box.x + 2, y1: box.y + box.height / 2,
            x2: box.x + box.width / 2, y2: box.y + box.height - 3,
            color, lineWidth: 2, clip: ctx.clip,
            transform: ctx.transform, element: el,
          }));
          items.push(new DisplayItem("line", {
            x1: box.x + box.width / 2, y1: box.y + box.height - 3,
            x2: box.x + box.width - 2, y2: box.y + 2,
            color, lineWidth: 2, clip: ctx.clip,
            transform: ctx.transform, element: el,
          }));
        }
      }
      return;
    }
    if (type === "range") {
      const min = parseFloat(el.getAttribute("min")) || 0;
      const max = parseFloat(el.getAttribute("max")) || 100;
      const value = parseFloat(el.value) || min;
      const fraction = (value - min) / (max - min || 1);
      items.push(new DisplayItem("rect", {
        x: box.contentX, y: box.contentY + box.contentHeight / 2 - 1,
        width: box.contentWidth, height: 2,
        color: this.withOpacity({ r: 128, g: 128, b: 128, a: 1 }, ctx.opacity),
        clip: ctx.clip, transform: ctx.transform, element: el,
      }));
      items.push(new DisplayItem("circle", {
        x: box.contentX + box.contentWidth * fraction,
        y: box.contentY + box.contentHeight / 2, radius: 6,
        color, clip: ctx.clip, transform: ctx.transform, element: el,
      }));
      return;
    }
    if (type === "color") {
      const parsed = parseColor(el.value) || { r: 0, g: 0, b: 0, a: 1 };
      items.push(new DisplayItem("rect", {
        x: box.contentX + 2, y: box.contentY + 2,
        width: Math.max(0, box.contentWidth - 4),
        height: Math.max(0, box.contentHeight - 4),
        color: this.withOpacity(parsed, ctx.opacity), clip: ctx.clip,
        transform: ctx.transform, element: el,
      }));
      return;
    }
    let displayValue = el.value;
    if (type === "password") displayValue = "•".repeat(displayValue.length);
    if (type === "submit" || type === "button" || type === "reset") {
      displayValue = el.getAttribute("value") ||
        (type === "submit" ? "Submit" : type === "reset" ? "Reset" : "");
    }
    const placeholder = el.getAttribute("placeholder");
    const isPlaceholder = !displayValue && placeholder;
    const text = isPlaceholder ? placeholder : displayValue;
    if (text) {
      items.push(new DisplayItem("text", {
        text, x: box.contentX + 2,
        y: box.contentY + Math.max(0,
          (box.contentHeight - style.fontSizePx) / 2),
        fontSize: style.fontSizePx,
        color: isPlaceholder ?
          this.withOpacity({ r: 117, g: 117, b: 117, a: 1 }, ctx.opacity) :
          color,
        clip: intersectClip(ctx.clip, { x: box.contentX, y: box.contentY,
          width: box.contentWidth, height: box.contentHeight }),
        transform: ctx.transform, element: el,
      }));
    }
  }
  paintLines(box, style, items, ctx) {
    for (const line of box.lines) {
      for (const frag of line.fragments) {
        if (frag.kind !== "text") continue;
        const runStyle = frag.run.style || style;
        if (runStyle.keyword("visibility") === "hidden") continue;
        const color = runStyle.color("color");
        const bg = runStyle.color("background-color");
        if (bg && bg.a > 0 && frag.element !== box.element) {
          items.push(new DisplayItem("rect", {
            x: frag.x, y: line.y, width: frag.width, height: line.height,
            color: this.withOpacity(bg, ctx.opacity), clip: ctx.clip,
            transform: ctx.transform, element: frag.element || box.element,
          }));
        }
        items.push(new DisplayItem("text", {
          text: frag.text, x: frag.x, y: frag.y,
          fontSize: frag.run.fontSize,
          color: this.withOpacity(color, ctx.opacity),
          bold: parseInt(runStyle.getPropertyValue("font-weight")) >= 700,
          italic: runStyle.keyword("font-style") === "italic",
          letterSpacing: frag.run.letterSpacing,
          clip: ctx.clip, transform: ctx.transform,
          element: frag.element || box.element,
        }));
        const decoration = runStyle.getPropertyValue("text-decoration-line") ||
          runStyle.getPropertyValue("text-decoration");
        if (decoration.includes("underline")) {
          items.push(new DisplayItem("rect", {
            x: frag.x, y: frag.y + frag.run.fontSize + 1,
            width: frag.width, height: Math.max(1, frag.run.fontSize / 12),
            color: this.withOpacity(color, ctx.opacity), clip: ctx.clip,
            transform: ctx.transform, element: frag.element || box.element,
          }));
        }
        if (decoration.includes("line-through")) {
          items.push(new DisplayItem("rect", {
            x: frag.x, y: frag.y + frag.run.fontSize * 0.55,
            width: frag.width, height: Math.max(1, frag.run.fontSize / 12),
            color: this.withOpacity(color, ctx.opacity), clip: ctx.clip,
            transform: ctx.transform, element: frag.element || box.element,
          }));
        }
        if (decoration.includes("overline")) {
          items.push(new DisplayItem("rect", {
            x: frag.x, y: frag.y - 1, width: frag.width,
            height: Math.max(1, frag.run.fontSize / 12),
            color: this.withOpacity(color, ctx.opacity), clip: ctx.clip,
            transform: ctx.transform, element: frag.element || box.element,
          }));
        }
      }
    }
  }
  rasterize(items, framebuffer) {
    const fb = framebuffer ||
      new Framebuffer(this.viewportWidth, this.viewportHeight);
    for (const item of items) this.rasterItem(fb, item);
    return fb;
  }
  rasterItem(fb, item) {
    const sx = this.scrollX;
    const sy = this.scrollY;
    const clip = item.clip ? { x: item.clip.x - sx, y: item.clip.y - sy,
      width: item.clip.width, height: item.clip.height } : null;
    const point = (x, y) => {
      let px = x - sx;
      let py = y - sy;
      if (item.transform) {
        const transformed = applyMatrix(item.transform, x, y);
        px = transformed.x - sx;
        py = transformed.y - sy;
      }
      return { x: px, y: py };
    };
    if (item.type === "rect") {
      const p = point(item.x, item.y);
      const scaleX = item.transform ? Math.hypot(item.transform[0],
        item.transform[1]) : 1;
      const scaleY = item.transform ? Math.hypot(item.transform[2],
        item.transform[3]) : 1;
      fb.fillRect(p.x, p.y, item.width * scaleX, item.height * scaleY,
        item.color, clip);
    } else if (item.type === "roundedRect") {
      const p = point(item.x, item.y);
      fb.fillRoundedRect(p.x, p.y, item.width, item.height, item.radius,
        item.color, clip);
    } else if (item.type === "strokeRect") {
      const p = point(item.x, item.y);
      fb.strokeRect(p.x, p.y, item.width, item.height, item.lineWidth,
        item.color, clip);
    } else if (item.type === "dashedRect") {
      const p = point(item.x, item.y);
      const horizontal = item.width >= item.height;
      const length = horizontal ? item.width : item.height;
      for (let offset = 0; offset < length; offset += item.dash * 2) {
        if (horizontal) {
          fb.fillRect(p.x + offset, p.y,
            Math.min(item.dash, length - offset), item.height,
            item.color, clip);
        } else {
          fb.fillRect(p.x, p.y + offset, item.width,
            Math.min(item.dash, length - offset), item.color, clip);
        }
      }
    } else if (item.type === "shadow") {
      const layers = Math.max(1, Math.round(item.blur / 2));
      for (let i = layers; i >= 1; i--) {
        const spread = i * 2;
        const alpha = (item.color.a ?? 1) / layers;
        const p = point(item.x - spread / 2, item.y - spread / 2);
        fb.fillRoundedRect(p.x, p.y, item.width + spread,
          item.height + spread, item.radius + spread / 2,
          { ...item.color, a: alpha }, clip);
      }
      const p = point(item.x, item.y);
      fb.fillRoundedRect(p.x, p.y, item.width, item.height, item.radius,
        item.color, clip);
    } else if (item.type === "gradient") {
      this.rasterGradient(fb, item, point, clip);
    } else if (item.type === "text") {
      const p = point(item.x, item.y);
      fb.drawText(item.text, p.x, p.y, item.fontSize, item.color, clip,
        item.bold);
    } else if (item.type === "line") {
      const a = point(item.x1, item.y1);
      const b = point(item.x2, item.y2);
      fb.drawLine(a.x, a.y, b.x, b.y, item.color, item.lineWidth, clip);
    } else if (item.type === "circle") {
      const p = point(item.x, item.y);
      fb.fillCircle(p.x, p.y, item.radius, item.color, clip);
    } else if (item.type === "image") {
      this.rasterImagePlaceholder(fb, item, point, clip);
    }
  }
  rasterGradient(fb, item, point, clip) {
    const p = point(item.x, item.y);
    const gradient = item.gradient;
    const angleRad = (gradient.angle - 90) * Math.PI / 180;
    const dirX = Math.cos(angleRad);
    const dirY = Math.sin(angleRad);
    const diagonal = Math.abs(item.width * dirX) +
      Math.abs(item.height * dirY) || 1;
    const x0 = Math.max(0, Math.floor(p.x));
    const y0 = Math.max(0, Math.floor(p.y));
    const x1 = Math.min(fb.width, Math.ceil(p.x + item.width));
    const y1 = Math.min(fb.height, Math.ceil(p.y + item.height));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        if (clip && (px < clip.x || px >= clip.x + clip.width ||
            py < clip.y || py >= clip.y + clip.height)) continue;
        let t;
        if (gradient.kind === "radial") {
          const cx = p.x + item.width / 2;
          const cy = p.y + item.height / 2;
          const rx = item.width / 2 || 1;
          const ry = gradient.shape === "circle" ? rx : item.height / 2 || 1;
          t = Math.hypot((px - cx) / rx, (py - cy) / ry);
        } else {
          const relX = px - p.x - item.width / 2;
          const relY = py - p.y - item.height / 2;
          t = (relX * dirX + relY * dirY) / diagonal + 0.5;
        }
        const color = gradientColorAt(gradient,
          Math.max(0, Math.min(1, t)));
        fb.setPixel(px, py, { ...color, a: color.a * item.opacity });
      }
    }
  }
  rasterImagePlaceholder(fb, item, point, clip) {
    const p = point(item.x, item.y);
    const light = { r: 238, g: 238, b: 238, a: item.opacity };
    const dark = { r: 204, g: 204, b: 204, a: item.opacity };
    const cell = 8;
    for (let py = 0; py < item.height; py += cell) {
      for (let px = 0; px < item.width; px += cell) {
        const checker = (Math.floor(px / cell) + Math.floor(py / cell)) % 2;
        fb.fillRect(p.x + px, p.y + py,
          Math.min(cell, item.width - px), Math.min(cell, item.height - py),
          checker ? dark : light, clip);
      }
    }
    fb.strokeRect(p.x, p.y, item.width, item.height, 1,
      { r: 150, g: 150, b: 150, a: item.opacity }, clip);
    if (item.alt) {
      fb.drawText(item.alt.slice(0, 24), p.x + 4, p.y + 4, 12,
        { r: 90, g: 90, b: 90, a: item.opacity }, clip);
    }
  }
  paint(rootBox) {
    const items = this.buildDisplayList(rootBox);
    const framebuffer = this.rasterize(items);
    return { displayList: items, framebuffer };
  }
}
export function intersectClip(a, b) {
  if (!a) return b;
  if (!b) return a;
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return { x, y, width: Math.max(0, right - x),
    height: Math.max(0, bottom - y) };
}
export function shadeColor(color, factor) {
  if (!color) return { r: 0, g: 0, b: 0, a: 1 };
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v * factor)));
  return { r: clamp(color.r), g: clamp(color.g), b: clamp(color.b),
    a: color.a };
}
