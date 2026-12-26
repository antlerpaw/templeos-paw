import { flattenOutline, polygonBounds } from "./bezier.mjs";

export const FILL_NONZERO = "nonzero";
export const FILL_EVEN_ODD = "evenodd";
export function normalizeFillRule(rule) {
  if (rule === "even-odd" || rule === "evenodd" || rule === "evenOdd") {
    return FILL_EVEN_ODD;
  }
  return FILL_NONZERO;
}
function buildEdges(polygons) {
  const edges = [];
  for (const polygon of polygons) {
    if (!polygon || polygon.length < 2) {
      continue;
    }
    for (let index = 0; index < polygon.length; index += 1) {
      const start = polygon[index];
      const end = polygon[(index + 1) % polygon.length];
      if (start.y === end.y) {
        continue;
      }
      const direction = end.y > start.y ? 1 : -1;
      edges.push({
        x0: start.x,
        y0: start.y,
        x1: end.x,
        y1: end.y,
        minY: Math.min(start.y, end.y),
        maxY: Math.max(start.y, end.y),
        direction,
        slope: (end.x - start.x) / (end.y - start.y),
      });
    }
  }
  edges.sort((a, b) => a.minY - b.minY);
  return edges;
}
function intersectionsAtY(edges, y) {
  const result = [];
  for (const edge of edges) {
    if (y < edge.minY || y >= edge.maxY) {
      continue;
    }
    const x = edge.x0 + (y - edge.y0) * edge.slope;
    result.push({ x, direction: edge.direction });
  }
  result.sort((a, b) => a.x - b.x);
  return result;
}
function spansFromIntersections(intersections, fillRule) {
  const spans = [];
  if (fillRule === FILL_EVEN_ODD) {
    for (let index = 0; index + 1 < intersections.length; index += 2) {
      const start = intersections[index].x;
      const end = intersections[index + 1].x;
      if (end > start) {
        spans.push({ start, end });
      }
    }
    return spans;
  }
  let winding = 0;
  let spanStart = null;
  for (let index = 0; index < intersections.length; index += 1) {
    const intersection = intersections[index];
    const before = winding;
    winding += intersection.direction;
    if (before === 0 && winding !== 0) {
      spanStart = intersection.x;
    } else if (before !== 0 && winding === 0 && spanStart !== null) {
      if (intersection.x > spanStart) {
        spans.push({ start: spanStart, end: intersection.x });
      }
      spanStart = null;
    }
  }
  return spans;
}
function addSpanCoverage(row, width, start, end, weight) {
  const clippedStart = Math.max(0, start);
  const clippedEnd = Math.min(width, end);
  if (clippedEnd <= clippedStart) {
    return;
  }
  const firstPixel = Math.floor(clippedStart);
  const lastPixel = Math.min(width - 1, Math.ceil(clippedEnd) - 1);
  for (let pixel = firstPixel; pixel <= lastPixel; pixel += 1) {
    const pixelStart = Math.max(clippedStart, pixel);
    const pixelEnd = Math.min(clippedEnd, pixel + 1);
    const coverage = Math.max(0, pixelEnd - pixelStart);
    row[pixel] += coverage * weight;
  }
}
export function rasterizePolygons(polygons, width, height, options = {}) {
  const safeWidth = Math.max(0, Math.floor(width));
  const safeHeight = Math.max(0, Math.floor(height));
  const alpha = new Uint8Array(safeWidth * safeHeight);
  if (safeWidth === 0 || safeHeight === 0) {
    return alpha;
  }
  const fillRule = normalizeFillRule(options.fillRule || FILL_NONZERO);
  const supersample = Math.max(1, Math.min(32, Math.floor(options.supersample || 8)));
  const gamma = options.gamma || 1;
  const edges = buildEdges(polygons);
  const coverage = new Float32Array(safeWidth * safeHeight);
  const row = new Float32Array(safeWidth);
  for (let pixelY = 0; pixelY < safeHeight; pixelY += 1) {
    row.fill(0);
    for (let sample = 0; sample < supersample; sample += 1) {
      const y = pixelY + (sample + 0.5) / supersample;
      const intersections = intersectionsAtY(edges, y);
      const spans = spansFromIntersections(intersections, fillRule);
      for (const span of spans) {
        addSpanCoverage(row, safeWidth, span.start, span.end, 1 / supersample);
      }
    }
    for (let pixelX = 0; pixelX < safeWidth; pixelX += 1) {
      let value = Math.max(0, Math.min(1, row[pixelX]));
      if (gamma !== 1) {
        value = Math.pow(value, gamma);
      }
      coverage[pixelY * safeWidth + pixelX] = value;
      alpha[pixelY * safeWidth + pixelX] = Math.round(value * 255);
    }
  }
  if (options.returnCoverage) {
    return coverage;
  }
  return alpha;
}
export function rasterizeOutline(outline, options = {}) {
  const scaleX = options.scaleX ?? options.scale ?? 1;
  const scaleY = options.scaleY ?? options.scale ?? 1;
  const offsetX = options.offsetX || 0;
  const offsetY = options.offsetY || 0;
  const flipY = options.flipY !== false;
  const tolerance = options.tolerance ?? 0.2;
  const transformed = {
    contours: (outline.contours || []).map((contour) =>
      contour.map((item) => ({
        x: item.x * scaleX + offsetX,
        y: (flipY ? -item.y : item.y) * Math.abs(scaleY) + offsetY,
        onCurve: item.onCurve !== false,
      })),
    ),
  };
  const polygons = flattenOutline(transformed, tolerance);
  const bounds = polygonBounds(polygons);
  const width =
    options.width ?? Math.max(0, Math.ceil(bounds.maxX) - Math.floor(bounds.minX));
  const height =
    options.height ?? Math.max(0, Math.ceil(bounds.maxY) - Math.floor(bounds.minY));
  const shiftX = options.width === undefined ? -Math.floor(bounds.minX) : 0;
  const shiftY = options.height === undefined ? -Math.floor(bounds.minY) : 0;
  const shifted =
    shiftX === 0 && shiftY === 0
      ? polygons
      : polygons.map((polygon) =>
          polygon.map((item) => ({ x: item.x + shiftX, y: item.y + shiftY })),
        );
  const alpha = rasterizePolygons(shifted, width, height, options);
  return {
    alpha,
    width,
    height,
    left: Math.floor(bounds.minX),
    top: Math.floor(bounds.minY),
    bounds,
    polygons: shifted,
  };
}
export function alphaBounds(alpha, width, height, threshold = 1) {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (alpha[y * width + x] >= threshold) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
  }
  if (maxX < 0) {
    return { minX: 0, minY: 0, maxX: -1, maxY: -1, width: 0, height: 0, empty: true };
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
    empty: false,
  };
}
export function cropAlpha(alpha, width, height, bounds) {
  if (bounds.empty || bounds.width === 0 || bounds.height === 0) {
    return { alpha: new Uint8Array(0), width: 0, height: 0 };
  }
  const result = new Uint8Array(bounds.width * bounds.height);
  for (let y = 0; y < bounds.height; y += 1) {
    for (let x = 0; x < bounds.width; x += 1) {
      result[y * bounds.width + x] =
        alpha[(bounds.minY + y) * width + bounds.minX + x];
    }
  }
  return { alpha: result, width: bounds.width, height: bounds.height };
}
export function alphaCoverageSum(alpha) {
  let sum = 0;
  for (const value of alpha) {
    sum += value / 255;
  }
  return sum;
}
export function alphaCentroid(alpha, width, height) {
  let sum = 0;
  let sumX = 0;
  let sumY = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const value = alpha[y * width + x] / 255;
      sum += value;
      sumX += value * (x + 0.5);
      sumY += value * (y + 0.5);
    }
  }
  if (sum === 0) {
    return { x: 0, y: 0, mass: 0 };
  }
  return { x: sumX / sum, y: sumY / sum, mass: sum };
}
export function invertAlpha(alpha) {
  const result = new Uint8Array(alpha.length);
  for (let index = 0; index < alpha.length; index += 1) {
    result[index] = 255 - alpha[index];
  }
  return result;
}
export function thresholdAlpha(alpha, threshold = 128) {
  const result = new Uint8Array(alpha.length);
  for (let index = 0; index < alpha.length; index += 1) {
    result[index] = alpha[index] >= threshold ? 255 : 0;
  }
  return result;
}
export function dilateAlpha(alpha, width, height, radius = 1) {
  const result = new Uint8Array(alpha.length);
  const safeRadius = Math.max(0, Math.floor(radius));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let best = 0;
      for (let dy = -safeRadius; dy <= safeRadius; dy += 1) {
        for (let dx = -safeRadius; dx <= safeRadius; dx += 1) {
          const sourceX = x + dx;
          const sourceY = y + dy;
          if (sourceX < 0 || sourceX >= width || sourceY < 0 || sourceY >= height) {
            continue;
          }
          best = Math.max(best, alpha[sourceY * width + sourceX]);
        }
      }
      result[y * width + x] = best;
    }
  }
  return result;
}
export function erodeAlpha(alpha, width, height, radius = 1) {
  const inverted = invertAlpha(alpha);
  const dilated = dilateAlpha(inverted, width, height, radius);
  return invertAlpha(dilated);
}
export function boxBlurAlpha(alpha, width, height, radius = 1) {
  const safeRadius = Math.max(0, Math.floor(radius));
  if (safeRadius === 0) {
    return Uint8Array.from(alpha);
  }
  const horizontal = new Float32Array(alpha.length);
  const result = new Uint8Array(alpha.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      let count = 0;
      for (let dx = -safeRadius; dx <= safeRadius; dx += 1) {
        const sourceX = x + dx;
        if (sourceX < 0 || sourceX >= width) {
          continue;
        }
        sum += alpha[y * width + sourceX];
        count += 1;
      }
      horizontal[y * width + x] = sum / count;
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      let count = 0;
      for (let dy = -safeRadius; dy <= safeRadius; dy += 1) {
        const sourceY = y + dy;
        if (sourceY < 0 || sourceY >= height) {
          continue;
        }
        sum += horizontal[sourceY * width + x];
        count += 1;
      }
      result[y * width + x] = Math.round(sum / count);
    }
  }
  return result;
}
export function outlineToSvgPath(outline, scale = 1, flipY = true) {
  const parts = [];
  for (const contour of outline.contours || []) {
    const polygons = flattenOutline({ contours: [contour] }, 0.5);
    for (const polygon of polygons) {
      polygon.forEach((item, index) => {
        const x = (item.x * scale).toFixed(3);
        const y = ((flipY ? -item.y : item.y) * scale).toFixed(3);
        parts.push(`${index === 0 ? "M" : "L"}${x} ${y}`);
      });
      parts.push("Z");
    }
  }
  return parts.join(" ");
}
