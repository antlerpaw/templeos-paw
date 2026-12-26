import { polygonBounds } from "./bezier.mjs";

export function snapToGrid(value, grid = 1) {
  if (!grid) {
    return value;
  }
  return Math.round(value / grid) * grid;
}
export function snapWithThreshold(value, threshold = 0.18, grid = 1) {
  const snapped = snapToGrid(value, grid);
  if (Math.abs(snapped - value) <= threshold * grid) {
    return snapped;
  }
  return value;
}
export function snapStemWidth(width, ppem) {
  if (width <= 0) {
    return width;
  }
  if (ppem <= 12) {
    return Math.max(1, Math.round(width));
  }
  if (ppem <= 24) {
    return Math.max(1, Math.round(width * 2) / 2);
  }
  return width;
}
export function blueZones(font, ppem) {
  const unitsPerEm = font && font.unitsPerEm ? font.unitsPerEm : 1000;
  const scale = ppem / unitsPerEm;
  const os2 = font && font.os2 ? font.os2 : null;
  const capHeight = os2 && os2.capHeight ? os2.capHeight : unitsPerEm * 0.7;
  const xHeight = os2 && os2.xHeight ? os2.xHeight : unitsPerEm * 0.5;
  const ascender = font && font.hhea ? font.hhea.ascender : unitsPerEm * 0.8;
  const descender = font && font.hhea ? font.hhea.descender : -unitsPerEm * 0.2;
  const zones = [
    { name: "baseline", value: 0, overshoot: -Math.max(0.03, ppem * 0.006) },
    { name: "xHeight", value: xHeight * scale, overshoot: Math.max(0.03, ppem * 0.006) },
    { name: "capHeight", value: capHeight * scale, overshoot: Math.max(0.03, ppem * 0.006) },
    { name: "ascender", value: ascender * scale, overshoot: 0.05 },
    { name: "descender", value: descender * scale, overshoot: -0.05 },
  ];
  for (const zone of zones) {
    zone.snapped = Math.round(zone.value);
    zone.radius = ppem <= 16 ? 0.28 : ppem <= 32 ? 0.2 : 0.12;
  }
  return zones;
}
export function findBlueZone(value, zones) {
  let best = null;
  let bestDistance = Infinity;
  for (const zone of zones) {
    const currentDistance = Math.abs(value - zone.value);
    if (currentDistance < bestDistance) {
      bestDistance = currentDistance;
      best = zone;
    }
  }
  if (best && bestDistance <= best.radius) {
    return best;
  }
  return null;
}
export function detectStems(outline, scale) {
  const vertical = [];
  const horizontal = [];
  for (const contour of outline.contours || []) {
    for (let index = 0; index < contour.length; index += 1) {
      const current = contour[index];
      const next = contour[(index + 1) % contour.length];
      const dx = Math.abs(next.x - current.x) * scale;
      const dy = Math.abs(next.y - current.y) * scale;
      if (dx < 0.05 && dy > 0.5) {
        vertical.push({
          position: current.x * scale,
          length: dy,
          from: current,
          to: next,
        });
      }
      if (dy < 0.05 && dx > 0.5) {
        horizontal.push({
          position: current.y * scale,
          length: dx,
          from: current,
          to: next,
        });
      }
    }
  }
  vertical.sort((a, b) => a.position - b.position);
  horizontal.sort((a, b) => a.position - b.position);
  return { vertical, horizontal };
}
function clusterPositions(positions, tolerance) {
  const clusters = [];
  for (const position of positions) {
    const existing = clusters.find(
      (cluster) => Math.abs(cluster.mean - position) <= tolerance,
    );
    if (existing) {
      existing.values.push(position);
      existing.mean =
        existing.values.reduce((sum, value) => sum + value, 0) /
        existing.values.length;
    } else {
      clusters.push({ mean: position, values: [position] });
    }
  }
  return clusters;
}
export function standardStemWidths(outline, scale, ppem) {
  const stems = detectStems(outline, scale);
  const widths = [];
  for (let index = 0; index + 1 < stems.vertical.length; index += 1) {
    const width = stems.vertical[index + 1].position - stems.vertical[index].position;
    if (width > 0.2 && width < ppem * 0.35) {
      widths.push(width);
    }
  }
  for (let index = 0; index + 1 < stems.horizontal.length; index += 1) {
    const width =
      stems.horizontal[index + 1].position - stems.horizontal[index].position;
    if (width > 0.2 && width < ppem * 0.35) {
      widths.push(width);
    }
  }
  if (widths.length === 0) {
    return [];
  }
  const clusters = clusterPositions(widths, 0.25);
  clusters.sort((a, b) => b.values.length - a.values.length);
  return clusters.map((cluster) => ({
    width: cluster.mean,
    snapped: snapStemWidth(cluster.mean, ppem),
    count: cluster.values.length,
  }));
}
export class Hinter {
  constructor(font, options = {}) {
    this.font = font || null;
    this.unitsPerEm = font && font.unitsPerEm ? font.unitsPerEm : 1000;
    this.strength = options.strength ?? 1;
    this.snapX = options.snapX !== false;
    this.snapY = options.snapY !== false;
    this.useBlueZones = options.blueZones !== false;
    this.useStemSnapping = options.stemSnapping !== false;
  }
  scaleFor(ppem) {
    return ppem / this.unitsPerEm;
  }
  hintAdvance(advanceUnits, ppem) {
    const pixels = advanceUnits * this.scaleFor(ppem);
    if (ppem <= 20) {
      return Math.round(pixels);
    }
    return Math.round(pixels * 4) / 4;
  }
  hintOutline(outline, ppem, options = {}) {
    const scale = this.scaleFor(ppem);
    const strength = options.strength ?? this.strength;
    if (strength <= 0 || ppem >= 96) {
      return {
        contours: (outline.contours || []).map((contour) =>
          contour.map((item) => ({
            x: item.x * scale,
            y: item.y * scale,
            onCurve: item.onCurve !== false,
          })),
        ),
        scale,
        ppem,
        hinted: false,
        zones: [],
      };
    }
    const zones = this.useBlueZones ? blueZones(this.font, ppem) : [];
    const stemWidths = this.useStemSnapping
      ? standardStemWidths(outline, scale, ppem)
      : [];
    const xClusters = clusterPositions(
      (outline.contours || []).flatMap((contour) =>
        contour.map((item) => item.x * scale),
      ),
      0.12,
    );
    const xSnapMap = new Map();
    for (const cluster of xClusters) {
      const snapped = snapWithThreshold(cluster.mean, ppem <= 16 ? 0.32 : 0.2);
      xSnapMap.set(cluster.mean, snapped);
    }
    const contours = (outline.contours || []).map((contour) =>
      contour.map((item) => {
        let x = item.x * scale;
        let y = item.y * scale;
        const originalX = x;
        const originalY = y;
        if (this.snapX && item.onCurve !== false) {
          let bestCluster = null;
          let bestDistance = Infinity;
          for (const cluster of xClusters) {
            const currentDistance = Math.abs(cluster.mean - x);
            if (currentDistance < bestDistance) {
              bestDistance = currentDistance;
              bestCluster = cluster;
            }
          }
          if (bestCluster && bestDistance <= 0.13) {
            x = xSnapMap.get(bestCluster.mean);
          } else {
            x = snapWithThreshold(x, ppem <= 16 ? 0.25 : 0.14);
          }
        }
        if (this.snapY && item.onCurve !== false) {
          const zone = findBlueZone(y, zones);
          if (zone) {
            const overshootSign = y > zone.value ? 1 : y < zone.value ? -1 : 0;
            const target =
              zone.snapped +
              (Math.abs(y - zone.value) > 0.04 ? overshootSign * Math.abs(zone.overshoot) : 0);
            y = target;
          } else {
            y = snapWithThreshold(y, ppem <= 16 ? 0.28 : 0.16);
          }
        }
        if (item.onCurve === false) {
          x = originalX + (x - originalX) * 0.45;
          y = originalY + (y - originalY) * 0.45;
        }
        return {
          x: originalX + (x - originalX) * strength,
          y: originalY + (y - originalY) * strength,
          onCurve: item.onCurve !== false,
        };
      }),
    );
    return {
      contours,
      scale: 1,
      fontScale: scale,
      ppem,
      hinted: true,
      zones,
      stemWidths,
      bbox: polygonBounds(contours),
    };
  }
  hintGlyph(font, glyphId, ppem, options = {}) {
    const outline = font.glyphOutline(glyphId);
    const hinted = this.hintOutline(outline, ppem, options);
    const advance = this.hintAdvance(font.advanceWidth(glyphId), ppem);
    return { outline: hinted, advance, glyphId, ppem };
  }
}
export function hintOutlineLite(outline, font, ppem, options = {}) {
  const hinter = new Hinter(font, options);
  return hinter.hintOutline(outline, ppem, options);
}
export function ppemForSize(size, dpi = 96) {
  return (size * dpi) / 72;
}
export function sizeForPpem(ppem, dpi = 96) {
  return (ppem * 72) / dpi;
}
export function contrastAdjustment(ppem) {
  if (ppem <= 10) {
    return 1.18;
  }
  if (ppem <= 14) {
    return 1.1;
  }
  if (ppem <= 20) {
    return 1.05;
  }
  if (ppem <= 32) {
    return 1.02;
  }
  return 1;
}
export function applyGammaToAlpha(alpha, gamma) {
  const result = new Uint8Array(alpha.length);
  for (let index = 0; index < alpha.length; index += 1) {
    const value = alpha[index] / 255;
    result[index] = Math.round(Math.pow(value, gamma) * 255);
  }
  return result;
}
export function lcdSubpixelAlpha(alpha, width, height, order = "rgb") {
  const result = new Uint8Array(width * height * 3);
  const offsets = order === "bgr" ? [1, 0, -1] : [-1, 0, 1];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      for (let channel = 0; channel < 3; channel += 1) {
        const sourceX = Math.max(0, Math.min(width - 1, x + offsets[channel]));
        const center = alpha[y * width + x];
        const neighbor = alpha[y * width + sourceX];
        result[(y * width + x) * 3 + channel] = Math.round(
          center * 0.72 + neighbor * 0.28,
        );
      }
    }
  }
  return result;
}
