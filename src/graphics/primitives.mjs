import { checkColorIndex } from "./framebuffer.mjs";
import { bayerThreshold } from "./palette.mjs";
export function drawPoint(fb, x, y, color) {
  return fb.setPixel(x, y, color) ? 1 : 0;
}
export function drawLine(fb, x0, y0, x1, y1, color) {
  checkColorIndex(color);
  let ax = Math.round(x0);
  let ay = Math.round(y0);
  const bx = Math.round(x1);
  const by = Math.round(y1);
  const dx = Math.abs(bx - ax);
  const sx = ax < bx ? 1 : -1;
  const dy = -Math.abs(by - ay);
  const sy = ay < by ? 1 : -1;
  let err = dx + dy;
  let drawn = 0;
  for (;;) {
    if (fb.setPixel(ax, ay, color)) drawn++;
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
export function drawDashedLine(fb, x0, y0, x1, y1, color, dash = 6, gap = 4, offset = 0) {
  const length = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(length));
  let drawn = 0;
  for (let i = 0; i <= steps; i++) {
    const phase = (i + offset) % (dash + gap);
    if (phase >= dash) continue;
    const t = steps === 0 ? 0 : i / steps;
    if (fb.setPixel(Math.round(x0 + (x1 - x0) * t), Math.round(y0 + (y1 - y0) * t), color)) drawn++;
  }
  return drawn;
}
export function drawThickLine(fb, x0, y0, x1, y1, color, thickness = 3) {
  const radius = Math.max(0, Math.floor(thickness / 2));
  let drawn = 0;
  for (let oy = -radius; oy <= radius; oy++) {
    for (let ox = -radius; ox <= radius; ox++) {
      if (ox * ox + oy * oy > radius * radius + radius) continue;
      drawn += drawLine(fb, x0 + ox, y0 + oy, x1 + ox, y1 + oy, color);
    }
  }
  return drawn;
}
export function drawPolyline(fb, points, color, closed = false) {
  if (!points || points.length < 2) return 0;
  let drawn = 0;
  for (let i = 0; i < points.length - 1; i++) {
    drawn += drawLine(fb, points[i][0], points[i][1], points[i + 1][0], points[i + 1][1], color);
  }
  if (closed) {
    const first = points[0];
    const last = points[points.length - 1];
    drawn += drawLine(fb, last[0], last[1], first[0], first[1], color);
  }
  return drawn;
}
export function drawRect(fb, x, y, width, height, color) {
  if (width <= 0 || height <= 0) return 0;
  let drawn = 0;
  drawn += fb.hLine(x, y, width, color);
  drawn += fb.hLine(x, y + height - 1, width, color);
  drawn += fb.vLine(x, y, height, color);
  drawn += fb.vLine(x + width - 1, y, height, color);
  return drawn;
}
export function fillRect(fb, x, y, width, height, color) {
  return fb.fillRect(x, y, width, height, color);
}
export function drawBeveledRect(fb, x, y, width, height, light, dark, fill = null) {
  let drawn = 0;
  if (fill !== null) drawn += fb.fillRect(x, y, width, height, fill);
  drawn += fb.hLine(x, y, width, light);
  drawn += fb.vLine(x, y, height, light);
  drawn += fb.hLine(x, y + height - 1, width, dark);
  drawn += fb.vLine(x + width - 1, y, height, dark);
  return drawn;
}
export function drawRoundedRect(fb, x, y, width, height, radius, color, fill = null) {
  const r = Math.max(0, Math.min(radius, Math.floor(width / 2), Math.floor(height / 2)));
  let drawn = 0;
  if (fill !== null) {
    drawn += fb.fillRect(x + r, y, width - 2 * r, height, fill);
    drawn += fb.fillRect(x, y + r, width, height - 2 * r, fill);
    for (const [cx, cy] of [[x + r, y + r], [x + width - r - 1, y + r], [x + r, y + height - r - 1], [x + width - r - 1, y + height - r - 1]]) {
      drawn += fillCircle(fb, cx, cy, r, fill);
    }
  }
  drawn += fb.hLine(x + r, y, width - 2 * r, color);
  drawn += fb.hLine(x + r, y + height - 1, width - 2 * r, color);
  drawn += fb.vLine(x, y + r, height - 2 * r, color);
  drawn += fb.vLine(x + width - 1, y + r, height - 2 * r, color);
  drawn += drawArc(fb, x + r, y + r, r, Math.PI, Math.PI * 1.5, color);
  drawn += drawArc(fb, x + width - r - 1, y + r, r, Math.PI * 1.5, Math.PI * 2, color);
  drawn += drawArc(fb, x + width - r - 1, y + height - r - 1, r, 0, Math.PI / 2, color);
  drawn += drawArc(fb, x + r, y + height - r - 1, r, Math.PI / 2, Math.PI, color);
  return drawn;
}
export function drawCircle(fb, cx, cy, radius, color) {
  checkColorIndex(color);
  const r = Math.round(Math.abs(radius));
  let x = r;
  let y = 0;
  let err = 1 - r;
  let drawn = 0;
  const plot8 = (px, py) => {
    const points = [
      [cx + px, cy + py], [cx - px, cy + py], [cx + px, cy - py], [cx - px, cy - py],
      [cx + py, cy + px], [cx - py, cy + px], [cx + py, cy - px], [cx - py, cy - px],
    ];
    for (const [qx, qy] of points) if (fb.setPixel(qx, qy, color)) drawn++;
  };
  while (x >= y) {
    plot8(x, y);
    y++;
    if (err < 0) err += 2 * y + 1;
    else {
      x--;
      err += 2 * (y - x) + 1;
    }
  }
  return drawn;
}
export function fillCircle(fb, cx, cy, radius, color) {
  checkColorIndex(color);
  const r = Math.abs(radius);
  let drawn = 0;
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    const dy = y - cy;
    const span = Math.sqrt(Math.max(0, r * r - dy * dy));
    drawn += fb.hLine(Math.round(cx - span), y, Math.round(span * 2) + 1, color);
  }
  return drawn;
}
export function drawRing(fb, cx, cy, innerRadius, outerRadius, color) {
  let drawn = 0;
  const outer = Math.abs(outerRadius);
  const inner = Math.abs(innerRadius);
  for (let y = Math.floor(cy - outer); y <= Math.ceil(cy + outer); y++) {
    for (let x = Math.floor(cx - outer); x <= Math.ceil(cx + outer); x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d >= inner && d <= outer && fb.setPixel(x, y, color)) drawn++;
    }
  }
  return drawn;
}
export function drawEllipse(fb, cx, cy, rx, ry, color, fill = null) {
  let drawn = 0;
  const steps = Math.max(16, Math.ceil(Math.PI * (Math.abs(rx) + Math.abs(ry))));
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    const x = Math.round(cx + Math.cos(angle) * rx);
    const y = Math.round(cy + Math.sin(angle) * ry);
    if (fb.setPixel(x, y, color)) drawn++;
  }
  if (fill !== null) {
    for (let y = Math.floor(cy - Math.abs(ry)); y <= Math.ceil(cy + Math.abs(ry)); y++) {
      const t = (y - cy) / (ry || 1);
      if (Math.abs(t) > 1) continue;
      const span = Math.abs(rx) * Math.sqrt(1 - t * t);
      drawn += fb.hLine(Math.round(cx - span), y, Math.round(span * 2) + 1, fill);
    }
    drawn += drawEllipse(fb, cx, cy, rx, ry, color, null);
  }
  return drawn;
}
export function drawArc(fb, cx, cy, radius, startAngle, endAngle, color, thickness = 1) {
  let drawn = 0;
  let sweep = endAngle - startAngle;
  while (sweep < 0) sweep += Math.PI * 2;
  const steps = Math.max(4, Math.ceil(Math.abs(radius) * sweep));
  for (let i = 0; i <= steps; i++) {
    const angle = startAngle + (i / steps) * sweep;
    for (let t = 0; t < thickness; t++) {
      const r = radius - t;
      const x = Math.round(cx + Math.cos(angle) * r);
      const y = Math.round(cy + Math.sin(angle) * r);
      if (fb.setPixel(x, y, color)) drawn++;
    }
  }
  return drawn;
}
export function drawPieSlice(fb, cx, cy, radius, startAngle, endAngle, color) {
  let drawn = 0;
  let sweep = endAngle - startAngle;
  while (sweep < 0) sweep += Math.PI * 2;
  for (let y = Math.floor(cy - radius); y <= Math.ceil(cy + radius); y++) {
    for (let x = Math.floor(cx - radius); x <= Math.ceil(cx + radius); x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy > radius * radius) continue;
      let angle = Math.atan2(dy, dx) - startAngle;
      while (angle < 0) angle += Math.PI * 2;
      if (angle <= sweep && fb.setPixel(x, y, color)) drawn++;
    }
  }
  return drawn;
}
function edgeFunction(ax, ay, bx, by, px, py) {
  return (px - ax) * (by - ay) - (py - ay) * (bx - ax);
}
export function fillTriangle(fb, x0, y0, x1, y1, x2, y2, color) {
  checkColorIndex(color);
  const minX = Math.floor(Math.min(x0, x1, x2));
  const maxX = Math.ceil(Math.max(x0, x1, x2));
  const minY = Math.floor(Math.min(y0, y1, y2));
  const maxY = Math.ceil(Math.max(y0, y1, y2));
  const area = edgeFunction(x0, y0, x1, y1, x2, y2);
  if (area === 0) return drawPolyline(fb, [[x0, y0], [x1, y1], [x2, y2]], color, true);
  let drawn = 0;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const w0 = edgeFunction(x1, y1, x2, y2, x, y) / area;
      const w1 = edgeFunction(x2, y2, x0, y0, x, y) / area;
      const w2 = edgeFunction(x0, y0, x1, y1, x, y) / area;
      if (w0 >= -0.001 && w1 >= -0.001 && w2 >= -0.001) {
        if (fb.setPixel(x, y, color)) drawn++;
      }
    }
  }
  return drawn;
}
export function drawTriangle(fb, x0, y0, x1, y1, x2, y2, color) {
  return drawPolyline(fb, [[x0, y0], [x1, y1], [x2, y2]], color, true);
}
export function fillPolygon(fb, points, color) {
  if (!points || points.length < 3) return 0;
  checkColorIndex(color);
  const ys = points.map((p) => p[1]);
  const minY = Math.floor(Math.min(...ys));
  const maxY = Math.ceil(Math.max(...ys));
  let drawn = 0;
  for (let y = minY; y <= maxY; y++) {
    const nodes = [];
    for (let i = 0; i < points.length; i++) {
      const [x1, y1] = points[i];
      const [x2, y2] = points[(i + 1) % points.length];
      if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
        nodes.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
      }
    }
    nodes.sort((a, b) => a - b);
    for (let i = 0; i + 1 < nodes.length; i += 2) {
      const start = Math.round(nodes[i]);
      const end = Math.round(nodes[i + 1]);
      drawn += fb.hLine(start, y, end - start + 1, color);
    }
  }
  return drawn;
}
export function drawPolygon(fb, points, color) {
  return drawPolyline(fb, points, color, true);
}
export function drawStar(fb, cx, cy, outerRadius, innerRadius, points, color, fill = null, rotation = -Math.PI / 2) {
  const vertices = [];
  for (let i = 0; i < points * 2; i++) {
    const radius = i % 2 === 0 ? outerRadius : innerRadius;
    const angle = rotation + (i / (points * 2)) * Math.PI * 2;
    vertices.push([cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius]);
  }
  let drawn = 0;
  if (fill !== null) drawn += fillPolygon(fb, vertices, fill);
  drawn += drawPolygon(fb, vertices, color);
  return drawn;
}
export function drawDiamond(fb, cx, cy, width, height, color, fill = null) {
  const points = [[cx, cy - height / 2], [cx + width / 2, cy], [cx, cy + height / 2], [cx - width / 2, cy]];
  let drawn = 0;
  if (fill !== null) drawn += fillPolygon(fb, points, fill);
  drawn += drawPolygon(fb, points, color);
  return drawn;
}
export function floodFill(fb, startX, startY, color, toleranceColors = null) {
  checkColorIndex(color);
  const sx = Math.floor(startX);
  const sy = Math.floor(startY);
  if (!fb.inBounds(sx, sy)) return 0;
  const target = fb.getPixel(sx, sy);
  if (target === color) return 0;
  const matches = (pixel) => (toleranceColors ? toleranceColors.includes(pixel) : pixel === target);
  if (!matches(target)) return 0;
  const stack = [[sx, sy]];
  const visited = new Uint8Array(fb.width * fb.height);
  let drawn = 0;
  while (stack.length > 0) {
    const [x, y] = stack.pop();
    if (!fb.inBounds(x, y)) continue;
    const idx = fb.index(x, y);
    if (visited[idx]) continue;
    visited[idx] = 1;
    if (!matches(fb.pixels[idx])) continue;
    let left = x;
    while (left > 0 && matches(fb.pixels[fb.index(left - 1, y)]) && !visited[fb.index(left - 1, y)]) left--;
    let right = x;
    while (right < fb.width - 1 && matches(fb.pixels[fb.index(right + 1, y)]) && !visited[fb.index(right + 1, y)]) right++;
    for (let px = left; px <= right; px++) {
      visited[fb.index(px, y)] = 1;
      if (fb.setPixel(px, y, color)) drawn++;
      if (y > 0 && matches(fb.getPixel(px, y - 1)) && !visited[fb.index(px, y - 1)]) stack.push([px, y - 1]);
      if (y < fb.height - 1 && matches(fb.getPixel(px, y + 1)) && !visited[fb.index(px, y + 1)]) stack.push([px, y + 1]);
    }
  }
  return drawn;
}
export function boundaryFill(fb, startX, startY, fillColor, boundaryColor) {
  checkColorIndex(fillColor);
  checkColorIndex(boundaryColor);
  const stack = [[Math.floor(startX), Math.floor(startY)]];
  const visited = new Uint8Array(fb.width * fb.height);
  let drawn = 0;
  while (stack.length > 0) {
    const [x, y] = stack.pop();
    if (!fb.inBounds(x, y)) continue;
    const idx = fb.index(x, y);
    if (visited[idx]) continue;
    visited[idx] = 1;
    const pixel = fb.pixels[idx];
    if (pixel === boundaryColor || pixel === fillColor) continue;
    if (fb.setPixel(x, y, fillColor)) drawn++;
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  return drawn;
}
export function drawQuadraticBezier(fb, x0, y0, cx, cy, x1, y1, color, thickness = 1) {
  const estimate = Math.hypot(cx - x0, cy - y0) + Math.hypot(x1 - cx, y1 - cy);
  const steps = Math.max(8, Math.ceil(estimate));
  let previous = [x0, y0];
  let drawn = 0;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const x = mt * mt * x0 + 2 * mt * t * cx + t * t * x1;
    const y = mt * mt * y0 + 2 * mt * t * cy + t * t * y1;
    drawn += thickness > 1
      ? drawThickLine(fb, previous[0], previous[1], x, y, color, thickness)
      : drawLine(fb, previous[0], previous[1], x, y, color);
    previous = [x, y];
  }
  return drawn;
}
export function drawCubicBezier(fb, x0, y0, c1x, c1y, c2x, c2y, x1, y1, color, thickness = 1) {
  const estimate = Math.hypot(c1x - x0, c1y - y0) + Math.hypot(c2x - c1x, c2y - c1y) + Math.hypot(x1 - c2x, y1 - c2y);
  const steps = Math.max(8, Math.ceil(estimate));
  let previous = [x0, y0];
  let drawn = 0;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const x = mt ** 3 * x0 + 3 * mt * mt * t * c1x + 3 * mt * t * t * c2x + t ** 3 * x1;
    const y = mt ** 3 * y0 + 3 * mt * mt * t * c1y + 3 * mt * t * t * c2y + t ** 3 * y1;
    drawn += thickness > 1
      ? drawThickLine(fb, previous[0], previous[1], x, y, color, thickness)
      : drawLine(fb, previous[0], previous[1], x, y, color);
    previous = [x, y];
  }
  return drawn;
}
export function drawCatmullRom(fb, points, color, closed = false) {
  if (!points || points.length < 3) return drawPolyline(fb, points || [], color, closed);
  const get = (i) => {
    if (closed) return points[((i % points.length) + points.length) % points.length];
    return points[Math.max(0, Math.min(points.length - 1, i))];
  };
  let drawn = 0;
  const segments = closed ? points.length : points.length - 1;
  for (let s = 0; s < segments; s++) {
    const p0 = get(s - 1);
    const p1 = get(s);
    const p2 = get(s + 1);
    const p3 = get(s + 2);
    let previous = p1;
    for (let i = 1; i <= 16; i++) {
      const t = i / 16;
      const t2 = t * t;
      const t3 = t2 * t;
      const x = 0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y = 0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      drawn += drawLine(fb, previous[0], previous[1], x, y, color);
      previous = [x, y];
    }
  }
  return drawn;
}
export function drawGradientRect(fb, x, y, width, height, colors, direction = "vertical", dither = true) {
  if (!colors || colors.length === 0) return 0;
  colors.forEach((c) => checkColorIndex(c));
  let drawn = 0;
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      let t;
      if (direction === "horizontal") t = width <= 1 ? 0 : col / (width - 1);
      else if (direction === "diagonal") t = (col + row) / Math.max(1, width + height - 2);
      else if (direction === "radial") {
        const dx = (col - width / 2) / Math.max(1, width / 2);
        const dy = (row - height / 2) / Math.max(1, height / 2);
        t = Math.min(1, Math.hypot(dx, dy));
      } else t = height <= 1 ? 0 : row / (height - 1);
      const scaled = t * (colors.length - 1);
      const lo = Math.floor(scaled);
      const hi = Math.min(colors.length - 1, lo + 1);
      const frac = scaled - lo;
      let color = colors[lo];
      if (dither && frac > bayerThreshold(x + col, y + row, 4)) color = colors[hi];
      else if (!dither && frac >= 0.5) color = colors[hi];
      if (fb.setPixel(x + col, y + row, color)) drawn++;
    }
  }
  return drawn;
}
export function drawCheckerboard(fb, x, y, width, height, cell, colorA, colorB) {
  let drawn = 0;
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const parity = (Math.floor(col / cell) + Math.floor(row / cell)) % 2;
      if (fb.setPixel(x + col, y + row, parity ? colorB : colorA)) drawn++;
    }
  }
  return drawn;
}
export function drawGrid(fb, x, y, width, height, cellWidth, cellHeight, color) {
  let drawn = 0;
  for (let gx = x; gx < x + width; gx += cellWidth) drawn += fb.vLine(gx, y, height, color);
  for (let gy = y; gy < y + height; gy += cellHeight) drawn += fb.hLine(x, gy, width, color);
  drawn += drawRect(fb, x, y, width, height, color);
  return drawn;
}
export function drawCrosshair(fb, cx, cy, radius, color, gap = 3) {
  let drawn = 0;
  drawn += drawLine(fb, cx - radius, cy, cx - gap, cy, color);
  drawn += drawLine(fb, cx + gap, cy, cx + radius, cy, color);
  drawn += drawLine(fb, cx, cy - radius, cx, cy - gap, color);
  drawn += drawLine(fb, cx, cy + gap, cx, cy + radius, color);
  drawn += drawCircle(fb, cx, cy, Math.max(2, radius - gap), color);
  return drawn;
}
export function drawArrow(fb, x0, y0, x1, y1, color, headLength = 10, headAngle = 0.45) {
  let drawn = drawLine(fb, x0, y0, x1, y1, color);
  const angle = Math.atan2(y1 - y0, x1 - x0);
  for (const sign of [-1, 1]) {
    const hx = x1 - Math.cos(angle + sign * headAngle) * headLength;
    const hy = y1 - Math.sin(angle + sign * headAngle) * headLength;
    drawn += drawLine(fb, x1, y1, hx, hy, color);
  }
  return drawn;
}
export function drawProgressBar(fb, x, y, width, height, fraction, fillColor, backColor, borderColor) {
  const clamped = Math.max(0, Math.min(1, fraction));
  let drawn = fb.fillRect(x, y, width, height, backColor);
  const innerWidth = Math.max(0, width - 2);
  const filled = Math.round(innerWidth * clamped);
  if (filled > 0 && height > 2) drawn += fb.fillRect(x + 1, y + 1, filled, height - 2, fillColor);
  drawn += drawRect(fb, x, y, width, height, borderColor);
  return drawn;
}
export function drawShadowRect(fb, x, y, width, height, color, shadowColor, offset = 4) {
  let drawn = fb.fillRect(x + offset, y + offset, width, height, shadowColor);
  drawn += fb.fillRect(x, y, width, height, color);
  return drawn;
}
