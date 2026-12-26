import { formatNumber, escapePdfString, encodeWinAnsi, name, serializeValue } from './objects.mjs';
import { fillOperator, strokeOperator, parseColor } from './colors.mjs';
import { Matrix, approximateCircle } from './geometry.mjs';
import { measureText, wrapText, alignOffset, justifyLine } from './fonts.mjs';
const n = formatNumber;
export class ContentStream {
  constructor() {
    this.ops = [];
    this.fonts = new Map();
    this.images = new Map();
    this.extGStates = new Map();
    this.currentFont = null;
    this.currentFontSize = 12;
  }
  raw(line) { this.ops.push(String(line)); return this; }
  save() { return this.raw('q'); }
  restore() { return this.raw('Q'); }
  transform(matrix) {
    const m = matrix instanceof Matrix ? matrix : Matrix.fromArray(matrix);
    return this.raw(`${m.toArray().map(n).join(' ')} cm`);
  }
  translate(tx, ty) { return this.transform(Matrix.translate(tx, ty)); }
  scale(sx, sy = sx) { return this.transform(Matrix.scale(sx, sy)); }
  rotate(degrees, cx = 0, cy = 0) {
    if (cx || cy) this.translate(cx, cy);
    this.transform(Matrix.rotate(degrees));
    if (cx || cy) this.translate(-cx, -cy);
    return this;
  }
  setFillColor(color) { return this.raw(fillOperator(color)); }
  setStrokeColor(color) { return this.raw(strokeOperator(color)); }
  setGrayFill(g) { return this.raw(`${n(g)} g`); }
  setGrayStroke(g) { return this.raw(`${n(g)} G`); }
  setRgbFill(r, g, b) { return this.raw(`${n(r)} ${n(g)} ${n(b)} rg`); }
  setRgbStroke(r, g, b) { return this.raw(`${n(r)} ${n(g)} ${n(b)} RG`); }
  setCmykFill(c, m, y, k) { return this.raw(`${n(c)} ${n(m)} ${n(y)} ${n(k)} k`); }
  setCmykStroke(c, m, y, k) { return this.raw(`${n(c)} ${n(m)} ${n(y)} ${n(k)} K`); }
  setLineWidth(w) { return this.raw(`${n(w)} w`); }
  setLineCap(cap) {
    const codes = { butt: 0, round: 1, square: 2 };
    return this.raw(`${typeof cap === 'number' ? cap : codes[cap]} J`);
  }
  setLineJoin(join) {
    const codes = { miter: 0, round: 1, bevel: 2 };
    return this.raw(`${typeof join === 'number' ? join : codes[join]} j`);
  }
  setMiterLimit(limit) { return this.raw(`${n(limit)} M`); }
  setDash(pattern = [], phase = 0) {
    return this.raw(`[${pattern.map(n).join(' ')}] ${n(phase)} d`);
  }
  setFlatness(v) { return this.raw(`${n(v)} i`); }
  setAlpha(alpha, resourceName) {
    this.extGStates.set(resourceName, { ca: alpha, CA: alpha });
    return this.raw(`/${resourceName} gs`);
  }
  moveTo(x, y) { return this.raw(`${n(x)} ${n(y)} m`); }
  lineTo(x, y) { return this.raw(`${n(x)} ${n(y)} l`); }
  curveTo(x1, y1, x2, y2, x3, y3) {
    return this.raw(`${n(x1)} ${n(y1)} ${n(x2)} ${n(y2)} ${n(x3)} ${n(y3)} c`);
  }
  curveToV(x2, y2, x3, y3) { return this.raw(`${n(x2)} ${n(y2)} ${n(x3)} ${n(y3)} v`); }
  curveToY(x1, y1, x3, y3) { return this.raw(`${n(x1)} ${n(y1)} ${n(x3)} ${n(y3)} y`); }
  closePath() { return this.raw('h'); }
  rect(x, y, w, h) { return this.raw(`${n(x)} ${n(y)} ${n(w)} ${n(h)} re`); }
  stroke() { return this.raw('S'); }
  closeAndStroke() { return this.raw('s'); }
  fill() { return this.raw('f'); }
  fillEvenOdd() { return this.raw('f*'); }
  fillAndStroke() { return this.raw('B'); }
  fillAndStrokeEvenOdd() { return this.raw('B*'); }
  closeFillAndStroke() { return this.raw('b'); }
  endPath() { return this.raw('n'); }
  clip() { return this.raw('W n'); }
  clipEvenOdd() { return this.raw('W* n'); }
  line(x1, y1, x2, y2) { return this.moveTo(x1, y1).lineTo(x2, y2).stroke(); }
  polyline(points, close = false) {
    if (!points.length) return this;
    this.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) this.lineTo(points[i].x, points[i].y);
    if (close) this.closePath();
    return this;
  }
  polygon(points, mode = 'fillAndStroke') {
    this.polyline(points, true);
    return this.paint(mode);
  }
  paint(mode) {
    const map = {
      stroke: 'S', fill: 'f', fillEvenOdd: 'f*', fillAndStroke: 'B',
      fillAndStrokeEvenOdd: 'B*', closeFillAndStroke: 'b', none: 'n',
    };
    return this.raw(map[mode] || 'S');
  }
  drawRect(x, y, w, h, mode = 'stroke') { this.rect(x, y, w, h); return this.paint(mode); }
  roundedRect(x, y, w, h, r, mode = 'stroke') {
    const radius = Math.min(r, w / 2, h / 2);
    this.moveTo(x + radius, y);
    this.lineTo(x + w - radius, y);
    this.curveTo(x + w - radius * 0.45, y, x + w, y + radius * 0.45, x + w, y + radius);
    this.lineTo(x + w, y + h - radius);
    this.curveTo(x + w, y + h - radius * 0.45, x + w - radius * 0.45, y + h, x + w - radius, y + h);
    this.lineTo(x + radius, y + h);
    this.curveTo(x + radius * 0.45, y + h, x, y + h - radius * 0.45, x, y + h - radius);
    this.lineTo(x, y + radius);
    this.curveTo(x, y + radius * 0.45, x + radius * 0.45, y, x + radius, y);
    this.closePath();
    return this.paint(mode);
  }
  circle(cx, cy, radius, mode = 'stroke') {
    this.moveTo(cx + radius, cy);
    for (const seg of approximateCircle(cx, cy, radius)) {
      this.curveTo(seg.c1.x, seg.c1.y, seg.c2.x, seg.c2.y, seg.end.x, seg.end.y);
    }
    this.closePath();
    return this.paint(mode);
  }
  ellipse(cx, cy, rx, ry, mode = 'stroke') {
    const k = 0.5522847498307936;
    this.moveTo(cx + rx, cy);
    this.curveTo(cx + rx, cy + k * ry, cx + k * rx, cy + ry, cx, cy + ry);
    this.curveTo(cx - k * rx, cy + ry, cx - rx, cy + k * ry, cx - rx, cy);
    this.curveTo(cx - rx, cy - k * ry, cx - k * rx, cy - ry, cx, cy - ry);
    this.curveTo(cx + k * rx, cy - ry, cx + rx, cy - k * ry, cx + rx, cy);
    this.closePath();
    return this.paint(mode);
  }
  arc(cx, cy, radius, startDeg, endDeg) {
    const steps = Math.max(2, Math.ceil(Math.abs(endDeg - startDeg) / 10));
    for (let i = 0; i <= steps; i++) {
      const deg = startDeg + ((endDeg - startDeg) * i) / steps;
      const rad = (deg * Math.PI) / 180;
      const x = cx + radius * Math.cos(rad);
      const y = cy + radius * Math.sin(rad);
      if (i === 0) this.moveTo(x, y); else this.lineTo(x, y);
    }
    return this;
  }
  beginText() { return this.raw('BT'); }
  endText() { return this.raw('ET'); }
  setFont(resourceName, size, baseFont) {
    this.currentFont = baseFont || this.currentFont;
    this.currentFontSize = size;
    if (baseFont) this.fonts.set(resourceName, baseFont);
    return this.raw(`/${resourceName} ${n(size)} Tf`);
  }
  setCharSpace(v) { return this.raw(`${n(v)} Tc`); }
  setWordSpace(v) { return this.raw(`${n(v)} Tw`); }
  setHorizontalScale(v) { return this.raw(`${n(v)} Tz`); }
  setLeading(v) { return this.raw(`${n(v)} TL`); }
  setTextRise(v) { return this.raw(`${n(v)} Ts`); }
  setTextRenderMode(mode) { return this.raw(`${mode} Tr`); }
  textMove(tx, ty) { return this.raw(`${n(tx)} ${n(ty)} Td`); }
  textMoveSetLeading(tx, ty) { return this.raw(`${n(tx)} ${n(ty)} TD`); }
  setTextMatrix(matrix) {
    const m = matrix instanceof Matrix ? matrix : Matrix.fromArray(matrix);
    return this.raw(`${m.toArray().map(n).join(' ')} Tm`);
  }
  nextLine() { return this.raw('T*'); }
  showText(text) {
    return this.raw(`(${escapePdfString(encodeWinAnsi(text))}) Tj`);
  }
  showTextAdjusted(parts) {
    const inner = parts.map((p) => {
      if (typeof p === 'number') return n(p);
      return `(${escapePdfString(encodeWinAnsi(p))})`;
    }).join(' ');
    return this.raw(`[${inner}] TJ`);
  }
  showTextNextLine(text) {
    return this.raw(`(${escapePdfString(encodeWinAnsi(text))}) '`);
  }
  showTextNextLineSpaced(wordSpace, charSpace, text) {
    return this.raw(`${n(wordSpace)} ${n(charSpace)} (${escapePdfString(encodeWinAnsi(text))}) "`);
  }
  drawText(text, x, y, options = {}) {
    const font = options.font || 'Helvetica';
    const size = options.size || 12;
    const resource = options.resourceName || 'F1';
    let drawX = x;
    if (options.align && options.maxWidth) {
      drawX = x + alignOffset(text, font, size, options.maxWidth, options.align);
    }
    if (options.color) this.setFillColor(options.color);
    this.beginText();
    this.setFont(resource, size, font);
    if (options.charSpace) this.setCharSpace(options.charSpace);
    if (options.wordSpace) this.setWordSpace(options.wordSpace);
    if (options.renderMode !== undefined) this.setTextRenderMode(options.renderMode);
    this.setTextMatrix(Matrix.translate(drawX, y));
    if (options.kerning) this.showTextAdjusted(kerningParts(text, font, size));
    else this.showText(text);
    this.endText();
    if (options.underline) {
      const w = measureText(text, font, size);
      const prev = options.color;
      if (prev) this.setStrokeColor(prev);
      this.setLineWidth(Math.max(0.5, size / 14));
      this.line(drawX, y - size * 0.12, drawX + w, y - size * 0.12);
    }
    return this;
  }
  drawTextBlock(text, x, y, options = {}) {
    const font = options.font || 'Helvetica';
    const size = options.size || 12;
    const maxWidth = options.maxWidth || 400;
    const leading = options.leading || size * 1.25;
    const lines = wrapText(text, font, size, maxWidth);
    let cursorY = y;
    lines.forEach((line, idx) => {
      let wordSpace = 0;
      if (options.align === 'justify' && idx < lines.length - 1 && line.trim()) {
        wordSpace = justifyLine(line, font, size, maxWidth).wordSpace;
      }
      this.drawText(line, x, cursorY, {
        ...options, font, size, maxWidth,
        align: options.align === 'justify' ? 'left' : options.align,
        wordSpace,
      });
      cursorY -= leading;
    });
    return { lines, height: lines.length * leading, endY: cursorY + leading };
  }
  drawImage(resourceName, x, y, width, height) {
    this.save();
    this.transform(new Matrix(width, 0, 0, height, x, y));
    this.raw(`/${resourceName} Do`);
    this.restore();
    return this;
  }
  markedContent(tag, properties) {
    if (properties) return this.raw(`/${tag} ${serializeValue(properties)} BDC`);
    return this.raw(`/${tag} BMC`);
  }
  endMarkedContent() { return this.raw('EMC'); }
  beginOptionalContent(resourceName) { return this.raw(`/OC /${resourceName} BDC`); }
  toString() { return this.ops.join('\n') + (this.ops.length ? '\n' : ''); }
  toBuffer() { return Buffer.from(this.toString(), 'latin1'); }
  get length() { return this.ops.length; }
}
const KERN_PAIRS = new Map([
  ['AV', -70], ['VA', -70], ['AW', -60], ['WA', -60], ['AY', -70], ['YA', -70],
  ['To', -60], ['Te', -40], ['Ta', -40], ['Pa', -40], ['Yo', -50], ['Ye', -50],
  ['Ly', -40], ['r.', -40], ['r,', -40], ['F.', -50], ['P.', -50],
]);
export function kerningParts(text) {
  const parts = [];
  let buffer = '';
  const s = String(text);
  for (let i = 0; i < s.length; i++) {
    buffer += s[i];
    const pair = s.slice(i, i + 2);
    if (KERN_PAIRS.has(pair)) {
      parts.push(buffer);
      parts.push(KERN_PAIRS.get(pair));
      buffer = '';
    }
  }
  if (buffer) parts.push(buffer);
  return parts;
}
export function escapeTextForShow(text) {
  return escapePdfString(encodeWinAnsi(text));
}
export function textWidthHint(text, font, size) { return measureText(text, font, size); }
export function shadingOperator(resourceName) { return `/${resourceName} sh`; }
