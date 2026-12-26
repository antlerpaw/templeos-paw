// Chart rendering to standalone SVG strings: bar (grouped/stacked),
// line/area (optional smoothing), pie/doughnut and scatter with an
// optional linear trendline. Includes nice-tick axis scaling, gridlines,
// legends, data labels and XML escaping. No dependencies.
import { escapeXml, generalFormatNumber, interpolateColor } from "./values.mjs";
import { linearRegression } from "./analysis.mjs";

export const CHART_PALETTE = [
  "#4e79a7", "#f28e2b", "#e15759", "#76b7b2", "#59a14f",
  "#edc948", "#b07aa1", "#ff9da7", "#9c755f", "#bab0ac",
];

export const CHART_TYPES = ["bar", "column", "line", "area", "pie", "doughnut", "scatter"];

// "Nice numbers" axis ticks (Heckbert): steps of 1/2/5 x 10^k.
export function niceTicks(min, max, targetCount = 6) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const span = max - min;
  const rawStep = span / Math.max(1, targetCount - 1);
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalized = rawStep / magnitude;
  let step;
  if (normalized <= 1) step = magnitude;
  else if (normalized <= 2) step = 2 * magnitude;
  else if (normalized <= 5) step = 5 * magnitude;
  else step = 10 * magnitude;
  const start = Math.floor(min / step) * step;
  const end = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = start; v <= end + step * 1e-9; v += step) {
    ticks.push(Math.round(v / step) * step);
  }
  return ticks;
}

export function linearScale(domainMin, domainMax, rangeMin, rangeMax) {
  const span = domainMax - domainMin || 1;
  const scale = (value) => rangeMin + ((value - domainMin) / span) * (rangeMax - rangeMin);
  scale.invert = (pixel) => domainMin + ((pixel - rangeMin) / (rangeMax - rangeMin || 1)) * span;
  scale.domain = [domainMin, domainMax];
  scale.range = [rangeMin, rangeMax];
  return scale;
}

export function logScale(domainMin, domainMax, rangeMin, rangeMax) {
  const logMin = Math.log10(Math.max(domainMin, 1e-12));
  const logMax = Math.log10(Math.max(domainMax, domainMin * 10));
  const inner = linearScale(logMin, logMax, rangeMin, rangeMax);
  const scale = (value) => inner(Math.log10(Math.max(value, 1e-12)));
  scale.invert = (pixel) => 10 ** inner.invert(pixel);
  return scale;
}

function fmt(n) {
  return Math.round(n * 100) / 100;
}

function formatTick(value) {
  if (Math.abs(value) >= 10000) return generalFormatNumber(value);
  const rounded = Math.round(value * 1000) / 1000;
  return String(rounded);
}

function normalizeSeries(spec) {
  const series = (spec.series ?? []).map((s, i) => ({
    name: s.name ?? `Series ${i + 1}`,
    values: (s.values ?? []).map((v) => (typeof v === "number" ? v : null)),
    x: s.x ? s.x.map((v) => (typeof v === "number" ? v : null)) : null,
    color: s.color ?? spec.colors?.[i] ?? CHART_PALETTE[i % CHART_PALETTE.length],
  }));
  const categories = spec.categories ??
    series[0]?.values.map((_, i) => String(i + 1)) ?? [];
  return { series, categories };
}

function legendSvg(series, x, y, { maxWidth = 160 } = {}) {
  const parts = [`<g class="legend" font-size="11" fill="#333">`];
  series.forEach((s, i) => {
    const ly = y + i * 18;
    parts.push(`<rect x="${fmt(x)}" y="${fmt(ly)}" width="12" height="12" fill="${s.color}"/>`);
    const label = String(s.name).length > 24 ? String(s.name).slice(0, 23) + "…" : String(s.name);
    parts.push(`<text x="${fmt(x + 17)}" y="${fmt(ly + 10)}">${escapeXml(label)}</text>`);
  });
  parts.push("</g>");
  return { svg: parts.join(""), width: maxWidth, height: series.length * 18 };
}

// Build a chart from a 2-D grid (e.g. a sheet range). First row = series
// names when `headerRow`, first column = categories when `categoryColumn`.
export function chartSpecFromGrid(grid, {
  type = "bar", title = "", headerRow = true, categoryColumn = true,
  seriesInRows = false, ...rest
} = {}) {
  let rows = grid.map((row) => [...row]);
  let names = null;
  if (seriesInRows) {
    rows = transposeGrid(rows);
  }
  if (headerRow && rows.length > 0) {
    names = rows[0].map((v) => (v === null || v === undefined ? "" : String(v)));
    rows = rows.slice(1);
  }
  let categories = rows.map((_, i) => String(i + 1));
  if (categoryColumn && rows.length > 0 && rows[0].length > 1) {
    categories = rows.map((row) => (row[0] === null || row[0] === undefined ? "" : String(row[0])));
    rows = rows.map((row) => row.slice(1));
    if (names) names = names.slice(1);
  }
  const colCount = Math.max(0, ...rows.map((r) => r.length));
  const series = [];
  for (let c = 0; c < colCount; c++) {
    series.push({
      name: names?.[c] || `Series ${c + 1}`,
      values: rows.map((row) => (typeof row[c] === "number" ? row[c] : null)),
    });
  }
  return { type, title, categories, series, ...rest };
}

function transposeGrid(grid) {
  const cols = Math.max(0, ...grid.map((r) => r.length));
  return Array.from({ length: cols }, (_, c) => grid.map((row) => row[c] ?? null));
}

export function renderChart(spec) {
  const type = spec.type ?? "bar";
  if (!CHART_TYPES.includes(type)) throw new Error(`Unknown chart type: ${type}`);
  if (type === "pie" || type === "doughnut") return renderPie(spec, type === "doughnut");
  if (type === "scatter") return renderScatter(spec);
  return renderCartesian(spec, type);
}

function chartFrame(spec, plotRight) {
  const width = spec.width ?? 640;
  const height = spec.height ?? 400;
  const title = spec.title ?? "";
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" ` +
    `viewBox="0 0 ${width} ${height}" role="img">`,
    `<rect x="0" y="0" width="${width}" height="${height}" fill="${spec.background ?? "#ffffff"}"/>`,
  ];
  if (title) {
    parts.push(
      `<text x="${fmt(width / 2)}" y="24" text-anchor="middle" font-size="16" ` +
      `font-weight="bold" fill="#222">${escapeXml(title)}</text>`,
    );
  }
  return { parts, width, height, plotRight };
}

function renderCartesian(spec, type) {
  const { series, categories } = normalizeSeries(spec);
  const width = spec.width ?? 640;
  const height = spec.height ?? 400;
  const showLegend = spec.legend !== false && series.length > 1;
  const margin = {
    top: spec.title ? 44 : 20,
    right: showLegend ? 170 : 24,
    bottom: spec.xAxisTitle ? 64 : 44,
    left: spec.yAxisTitle ? 72 : 56,
  };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;
  const horizontal = type === "bar" && spec.horizontal === true;
  const stacked = spec.stacked === true && (type === "bar" || type === "column" || type === "area");

  // Value domain.
  let dataMin = 0;
  let dataMax = 0;
  const pointCount = Math.max(categories.length, ...series.map((s) => s.values.length), 0);
  if (stacked) {
    for (let i = 0; i < pointCount; i++) {
      let pos = 0;
      let neg = 0;
      for (const s of series) {
        const v = s.values[i];
        if (typeof v !== "number") continue;
        if (v >= 0) pos += v;
        else neg += v;
      }
      dataMax = Math.max(dataMax, pos);
      dataMin = Math.min(dataMin, neg);
    }
  } else {
    for (const s of series) {
      for (const v of s.values) {
        if (typeof v !== "number") continue;
        dataMin = Math.min(dataMin, v);
        dataMax = Math.max(dataMax, v);
      }
    }
  }
  if (spec.yMin !== undefined) dataMin = spec.yMin;
  if (spec.yMax !== undefined) dataMax = spec.yMax;
  if (dataMin === dataMax) dataMax = dataMin + 1;
  const ticks = spec.logScale && dataMin > 0
    ? logTicks(dataMin, dataMax)
    : niceTicks(dataMin, dataMax, spec.tickCount ?? 6);
  const domainMin = Math.min(ticks[0], dataMin);
  const domainMax = Math.max(ticks[ticks.length - 1], dataMax);
  const valueScale = spec.logScale && domainMin > 0
    ? logScale(domainMin, domainMax, horizontal ? 0 : plotH, horizontal ? plotW : 0)
    : linearScale(domainMin, domainMax, horizontal ? 0 : plotH, horizontal ? plotW : 0);
  const zeroPos = valueScale(Math.max(domainMin, Math.min(0, domainMax)));

  const { parts } = chartFrame(spec);
  parts.push(`<g transform="translate(${margin.left},${margin.top})">`);

  // Gridlines + value axis labels.
  for (const tick of ticks) {
    const pos = valueScale(tick);
    if (horizontal) {
      parts.push(`<line x1="${fmt(pos)}" y1="0" x2="${fmt(pos)}" y2="${plotH}" stroke="#e5e5e5"/>`);
      parts.push(`<text x="${fmt(pos)}" y="${plotH + 16}" text-anchor="middle" font-size="11" fill="#555">${escapeXml(formatTick(tick))}</text>`);
    } else {
      parts.push(`<line x1="0" y1="${fmt(pos)}" x2="${plotW}" y2="${fmt(pos)}" stroke="#e5e5e5"/>`);
      parts.push(`<text x="-8" y="${fmt(pos + 4)}" text-anchor="end" font-size="11" fill="#555">${escapeXml(formatTick(tick))}</text>`);
    }
  }
  // Axes + zero line.
  if (horizontal) {
    parts.push(`<line x1="${fmt(zeroPos)}" y1="0" x2="${fmt(zeroPos)}" y2="${plotH}" stroke="#999"/>`);
    parts.push(`<line x1="0" y1="${plotH}" x2="${plotW}" y2="${plotH}" stroke="#999"/>`);
  } else {
    parts.push(`<line x1="0" y1="0" x2="0" y2="${plotH}" stroke="#999"/>`);
    parts.push(`<line x1="0" y1="${fmt(zeroPos)}" x2="${plotW}" y2="${fmt(zeroPos)}" stroke="#999"/>`);
  }

  const band = pointCount > 0 ? (horizontal ? plotH : plotW) / pointCount : 0;
  // Category labels.
  categories.forEach((label, i) => {
    const center = band * (i + 0.5);
    if (horizontal) {
      parts.push(`<text x="-8" y="${fmt(center + 4)}" text-anchor="end" font-size="11" fill="#333">${escapeXml(truncateLabel(label))}</text>`);
    } else {
      const rotate = categories.length > 10 || String(label).length > 8;
      if (rotate) {
        parts.push(`<text x="${fmt(center)}" y="${plotH + 14}" text-anchor="end" font-size="11" fill="#333" transform="rotate(-35 ${fmt(center)} ${plotH + 14})">${escapeXml(truncateLabel(label))}</text>`);
      } else {
        parts.push(`<text x="${fmt(center)}" y="${plotH + 16}" text-anchor="middle" font-size="11" fill="#333">${escapeXml(truncateLabel(label))}</text>`);
      }
    }
  });

  if (type === "bar" || type === "column") {
    parts.push(renderBars(series, {
      pointCount, band, valueScale, zeroPos, horizontal, stacked,
      dataLabels: spec.dataLabels === true, plotW, plotH,
    }));
  } else {
    parts.push(renderLines(series, {
      pointCount, band, valueScale, zeroPos, horizontal: false,
      area: type === "area", stacked,
      smooth: spec.smooth === true, markers: spec.markers !== false,
      dataLabels: spec.dataLabels === true,
    }));
  }
  parts.push("</g>");

  if (spec.xAxisTitle) {
    parts.push(`<text x="${fmt(margin.left + plotW / 2)}" y="${height - 8}" text-anchor="middle" font-size="12" fill="#333">${escapeXml(spec.xAxisTitle)}</text>`);
  }
  if (spec.yAxisTitle) {
    const cy = margin.top + plotH / 2;
    parts.push(`<text x="16" y="${fmt(cy)}" text-anchor="middle" font-size="12" fill="#333" transform="rotate(-90 16 ${fmt(cy)})">${escapeXml(spec.yAxisTitle)}</text>`);
  }
  if (showLegend) {
    parts.push(legendSvg(series, width - margin.right + 14, margin.top).svg);
  }
  parts.push("</svg>");
  return parts.join("");
}

function logTicks(min, max) {
  const ticks = [];
  const start = Math.floor(Math.log10(Math.max(min, 1e-12)));
  const end = Math.ceil(Math.log10(Math.max(max, min * 10)));
  for (let power = start; power <= end; power++) ticks.push(10 ** power);
  return ticks;
}

function truncateLabel(label) {
  const text = String(label);
  return text.length > 18 ? text.slice(0, 17) + "…" : text;
}

function renderBars(series, opts) {
  const { pointCount, band, valueScale, zeroPos, horizontal, stacked, dataLabels } = opts;
  const parts = [];
  const groupWidth = band * 0.72;
  const barWidth = stacked ? groupWidth : groupWidth / Math.max(1, series.length);
  const stackBase = new Array(pointCount).fill(0);
  series.forEach((s, seriesIndex) => {
    for (let i = 0; i < pointCount; i++) {
      const value = s.values[i];
      if (typeof value !== "number") continue;
      let from;
      let to;
      if (stacked) {
        from = stackBase[i];
        to = from + value;
        stackBase[i] = to;
      } else {
        from = 0;
        to = value;
      }
      const posFrom = valueScale(from);
      const posTo = valueScale(to);
      const bandStart = band * i + (band - groupWidth) / 2 +
        (stacked ? 0 : seriesIndex * barWidth);
      const size = Math.max(0, Math.abs(posTo - posFrom));
      const start = Math.min(posFrom, posTo);
      if (horizontal) {
        parts.push(`<rect x="${fmt(start)}" y="${fmt(bandStart)}" width="${fmt(size)}" height="${fmt(Math.max(1, barWidth - 1))}" fill="${s.color}"><title>${escapeXml(s.name)}: ${escapeXml(formatTick(value))}</title></rect>`);
        if (dataLabels) {
          parts.push(`<text x="${fmt(posTo + (value >= 0 ? 4 : -4))}" y="${fmt(bandStart + barWidth / 2 + 4)}" text-anchor="${value >= 0 ? "start" : "end"}" font-size="10" fill="#333">${escapeXml(formatTick(value))}</text>`);
        }
      } else {
        parts.push(`<rect x="${fmt(bandStart)}" y="${fmt(start)}" width="${fmt(Math.max(1, barWidth - 1))}" height="${fmt(size)}" fill="${s.color}"><title>${escapeXml(s.name)}: ${escapeXml(formatTick(value))}</title></rect>`);
        if (dataLabels) {
          parts.push(`<text x="${fmt(bandStart + barWidth / 2)}" y="${fmt(posTo + (value >= 0 ? -4 : 12))}" text-anchor="middle" font-size="10" fill="#333">${escapeXml(formatTick(value))}</text>`);
        }
      }
    }
  });
  return parts.join("");
}

function smoothPath(points) {
  if (points.length < 3) {
    return points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${fmt(x)},${fmt(y)}`).join(" ");
  }
  let d = `M${fmt(points[0][0])},${fmt(points[0][1])}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C${fmt(c1x)},${fmt(c1y)} ${fmt(c2x)},${fmt(c2y)} ${fmt(p2[0])},${fmt(p2[1])}`;
  }
  return d;
}

function renderLines(series, opts) {
  const { pointCount, band, valueScale, zeroPos, area, stacked, smooth, markers, dataLabels } = opts;
  const parts = [];
  const stackBase = new Array(pointCount).fill(0);
  series.forEach((s) => {
    // Split into contiguous runs so gaps (nulls) break the line.
    const runs = [];
    let current = [];
    for (let i = 0; i < pointCount; i++) {
      const raw = s.values[i];
      if (typeof raw !== "number") {
        if (current.length) runs.push(current);
        current = [];
        continue;
      }
      const value = stacked ? stackBase[i] + raw : raw;
      if (stacked) stackBase[i] = value;
      current.push([band * (i + 0.5), valueScale(value), raw]);
    }
    if (current.length) runs.push(current);
    for (const run of runs) {
      const points = run.map(([x, y]) => [x, y]);
      const linePath = smooth
        ? smoothPath(points)
        : points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${fmt(x)},${fmt(y)}`).join(" ");
      if (area && points.length > 1) {
        const areaPath = linePath +
          ` L${fmt(points[points.length - 1][0])},${fmt(zeroPos)}` +
          ` L${fmt(points[0][0])},${fmt(zeroPos)} Z`;
        parts.push(`<path d="${areaPath}" fill="${s.color}" fill-opacity="0.35" stroke="none"/>`);
      }
      parts.push(`<path d="${linePath}" fill="none" stroke="${s.color}" stroke-width="2.5" stroke-linejoin="round"/>`);
      if (markers) {
        for (const [x, y, raw] of run) {
          parts.push(`<circle cx="${fmt(x)}" cy="${fmt(y)}" r="3.5" fill="${s.color}"><title>${escapeXml(s.name)}: ${escapeXml(formatTick(raw))}</title></circle>`);
          if (dataLabels) {
            parts.push(`<text x="${fmt(x)}" y="${fmt(y - 8)}" text-anchor="middle" font-size="10" fill="#333">${escapeXml(formatTick(raw))}</text>`);
          }
        }
      }
    }
  });
  return parts.join("");
}

function polar(cx, cy, radius, angleDeg) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return [cx + radius * Math.cos(rad), cy + radius * Math.sin(rad)];
}

function renderPie(spec, doughnut) {
  const { series, categories } = normalizeSeries(spec);
  const width = spec.width ?? 640;
  const height = spec.height ?? 400;
  const values = (series[0]?.values ?? []).map((v) => (typeof v === "number" && v > 0 ? v : 0));
  const total = values.reduce((a, b) => a + b, 0);
  const { parts } = chartFrame(spec);
  const showLegend = spec.legend !== false;
  const cx = showLegend ? (width - 180) / 2 : width / 2;
  const cy = height / 2 + (spec.title ? 16 : 0);
  const radius = Math.min(cx, height / 2) - 36;
  if (total <= 0) {
    parts.push(`<text x="${fmt(cx)}" y="${fmt(cy)}" text-anchor="middle" font-size="13" fill="#888">No positive data</text>`);
    parts.push("</svg>");
    return parts.join("");
  }
  let angle = spec.startAngle ?? 0;
  const legendItems = [];
  values.forEach((value, i) => {
    const sweep = (value / total) * 360;
    const color = spec.colors?.[i] ?? CHART_PALETTE[i % CHART_PALETTE.length];
    const label = categories[i] ?? `Slice ${i + 1}`;
    legendItems.push({ name: label, color });
    if (value > 0) {
      const [x1, y1] = polar(cx, cy, radius, angle);
      const [x2, y2] = polar(cx, cy, radius, angle + sweep);
      const largeArc = sweep > 180 ? 1 : 0;
      let d;
      if (sweep >= 359.999) {
        d = `M${fmt(cx - radius)},${fmt(cy)} a${fmt(radius)},${fmt(radius)} 0 1,0 ${fmt(radius * 2)},0 a${fmt(radius)},${fmt(radius)} 0 1,0 ${fmt(-radius * 2)},0`;
      } else if (doughnut) {
        const inner = radius * 0.55;
        const [ix1, iy1] = polar(cx, cy, inner, angle + sweep);
        const [ix2, iy2] = polar(cx, cy, inner, angle);
        d = `M${fmt(x1)},${fmt(y1)} A${fmt(radius)},${fmt(radius)} 0 ${largeArc} 1 ${fmt(x2)},${fmt(y2)} ` +
          `L${fmt(ix1)},${fmt(iy1)} A${fmt(inner)},${fmt(inner)} 0 ${largeArc} 0 ${fmt(ix2)},${fmt(iy2)} Z`;
      } else {
        d = `M${fmt(cx)},${fmt(cy)} L${fmt(x1)},${fmt(y1)} A${fmt(radius)},${fmt(radius)} 0 ${largeArc} 1 ${fmt(x2)},${fmt(y2)} Z`;
      }
      const percent = ((value / total) * 100).toFixed(1) + "%";
      parts.push(`<path d="${d}" fill="${color}" stroke="#ffffff" stroke-width="1.5"><title>${escapeXml(label)}: ${escapeXml(formatTick(value))} (${percent})</title></path>`);
      if (spec.dataLabels !== false && sweep > 8) {
        const midAngle = angle + sweep / 2;
        const labelRadius = doughnut ? radius * 0.78 : radius * 0.65;
        const [lx, ly] = polar(cx, cy, labelRadius, midAngle);
        parts.push(`<text x="${fmt(lx)}" y="${fmt(ly + 4)}" text-anchor="middle" font-size="11" fill="#ffffff" font-weight="bold">${percent}</text>`);
      }
    }
    angle += sweep;
  });
  if (doughnut && spec.centerLabel) {
    parts.push(`<text x="${fmt(cx)}" y="${fmt(cy + 5)}" text-anchor="middle" font-size="14" font-weight="bold" fill="#333">${escapeXml(spec.centerLabel)}</text>`);
  }
  if (showLegend) {
    parts.push(legendSvg(legendItems, width - 170, spec.title ? 56 : 32).svg);
  }
  parts.push("</svg>");
  return parts.join("");
}

function renderScatter(spec) {
  const { series } = normalizeSeries(spec);
  const width = spec.width ?? 640;
  const height = spec.height ?? 400;
  const showLegend = spec.legend !== false && series.length > 1;
  const margin = {
    top: spec.title ? 44 : 20,
    right: showLegend ? 170 : 24,
    bottom: spec.xAxisTitle ? 64 : 44,
    left: spec.yAxisTitle ? 72 : 56,
  };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;
  const pointsOf = (s) => s.values.map((y, i) => {
    const x = s.x ? s.x[i] : i + 1;
    return typeof x === "number" && typeof y === "number" ? [x, y] : null;
  }).filter(Boolean);
  const allPoints = series.flatMap(pointsOf);
  let xMin = spec.xMin ?? Math.min(...allPoints.map(([x]) => x), 0);
  let xMax = spec.xMax ?? Math.max(...allPoints.map(([x]) => x), 1);
  let yMin = spec.yMin ?? Math.min(...allPoints.map(([, y]) => y), 0);
  let yMax = spec.yMax ?? Math.max(...allPoints.map(([, y]) => y), 1);
  if (xMin === xMax) xMax = xMin + 1;
  if (yMin === yMax) yMax = yMin + 1;
  const xTicks = niceTicks(xMin, xMax, spec.tickCount ?? 6);
  const yTicks = niceTicks(yMin, yMax, spec.tickCount ?? 6);
  xMin = Math.min(xMin, xTicks[0]);
  xMax = Math.max(xMax, xTicks[xTicks.length - 1]);
  yMin = Math.min(yMin, yTicks[0]);
  yMax = Math.max(yMax, yTicks[yTicks.length - 1]);
  const xScale = linearScale(xMin, xMax, 0, plotW);
  const yScale = linearScale(yMin, yMax, plotH, 0);
  const { parts } = chartFrame(spec);
  parts.push(`<g transform="translate(${margin.left},${margin.top})">`);
  for (const tick of yTicks) {
    const y = yScale(tick);
    parts.push(`<line x1="0" y1="${fmt(y)}" x2="${plotW}" y2="${fmt(y)}" stroke="#e5e5e5"/>`);
    parts.push(`<text x="-8" y="${fmt(y + 4)}" text-anchor="end" font-size="11" fill="#555">${escapeXml(formatTick(tick))}</text>`);
  }
  for (const tick of xTicks) {
    const x = xScale(tick);
    parts.push(`<line x1="${fmt(x)}" y1="0" x2="${fmt(x)}" y2="${plotH}" stroke="#f0f0f0"/>`);
    parts.push(`<text x="${fmt(x)}" y="${plotH + 16}" text-anchor="middle" font-size="11" fill="#555">${escapeXml(formatTick(tick))}</text>`);
  }
  parts.push(`<line x1="0" y1="0" x2="0" y2="${plotH}" stroke="#999"/>`);
  parts.push(`<line x1="0" y1="${plotH}" x2="${plotW}" y2="${plotH}" stroke="#999"/>`);
  series.forEach((s) => {
    const points = pointsOf(s);
    if (spec.connectPoints) {
      const sorted = [...points].sort((a, b) => a[0] - b[0]);
      const d = sorted.map(([x, y], i) =>
        `${i === 0 ? "M" : "L"}${fmt(xScale(x))},${fmt(yScale(y))}`).join(" ");
      parts.push(`<path d="${d}" fill="none" stroke="${s.color}" stroke-width="1.5" stroke-opacity="0.6"/>`);
    }
    if (spec.trendline && points.length >= 2) {
      const fit = linearRegression(points.map(([x]) => x), points.map(([, y]) => y));
      if (fit) {
        const y1 = fit.predict(xMin);
        const y2 = fit.predict(xMax);
        parts.push(`<line x1="0" y1="${fmt(yScale(y1))}" x2="${plotW}" y2="${fmt(yScale(y2))}" stroke="${s.color}" stroke-width="2" stroke-dasharray="6,4"/>`);
        if (spec.trendlineLabel !== false) {
          parts.push(`<text x="${fmt(plotW - 6)}" y="${fmt(yScale(y2) - 6)}" text-anchor="end" font-size="11" fill="${s.color}">y = ${formatTick(fit.slope)}x + ${formatTick(fit.intercept)} (R²=${fit.r2.toFixed(3)})</text>`);
        }
      }
    }
    for (const [x, y] of points) {
      parts.push(`<circle cx="${fmt(xScale(x))}" cy="${fmt(yScale(y))}" r="${spec.pointRadius ?? 4}" fill="${s.color}" fill-opacity="0.8"><title>${escapeXml(s.name)}: (${escapeXml(formatTick(x))}, ${escapeXml(formatTick(y))})</title></circle>`);
    }
  });
  parts.push("</g>");
  if (spec.xAxisTitle) {
    parts.push(`<text x="${fmt(margin.left + plotW / 2)}" y="${height - 8}" text-anchor="middle" font-size="12" fill="#333">${escapeXml(spec.xAxisTitle)}</text>`);
  }
  if (spec.yAxisTitle) {
    const cy = margin.top + plotH / 2;
    parts.push(`<text x="16" y="${fmt(cy)}" text-anchor="middle" font-size="12" fill="#333" transform="rotate(-90 16 ${fmt(cy)})">${escapeXml(spec.yAxisTitle)}</text>`);
  }
  if (showLegend) parts.push(legendSvg(series, width - margin.right + 14, margin.top).svg);
  parts.push("</svg>");
  return parts.join("");
}

// Color-scale helper for heatmap-style charts.
export function heatmapColor(value, min, max, lowColor = "#f8696b", highColor = "#63be7b") {
  const t = max === min ? 0.5 : (value - min) / (max - min);
  return interpolateColor(lowColor, highColor, t);
}

export function renderSparkline(values, { width = 120, height = 32, color = "#4e79a7", type = "line" } = {}) {
  const nums = values.map((v) => (typeof v === "number" ? v : null));
  const present = nums.filter((v) => v !== null);
  if (present.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"></svg>`;
  }
  const min = Math.min(...present);
  const max = Math.max(...present);
  const yScale = linearScale(min, max === min ? min + 1 : max, height - 3, 3);
  const stepX = nums.length > 1 ? (width - 6) / (nums.length - 1) : 0;
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`];
  if (type === "bar") {
    const barW = Math.max(1, (width - 4) / nums.length - 1);
    nums.forEach((v, i) => {
      if (v === null) return;
      const y = yScale(Math.max(v, min));
      parts.push(`<rect x="${fmt(2 + i * (barW + 1))}" y="${fmt(y)}" width="${fmt(barW)}" height="${fmt(height - 3 - y)}" fill="${color}"/>`);
    });
  } else {
    const points = nums.map((v, i) => (v === null ? null : [3 + i * stepX, yScale(v)])).filter(Boolean);
    const d = points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${fmt(x)},${fmt(y)}`).join(" ");
    if (type === "area" && points.length > 1) {
      parts.push(`<path d="${d} L${fmt(points[points.length - 1][0])},${height - 2} L${fmt(points[0][0])},${height - 2} Z" fill="${color}" fill-opacity="0.3"/>`);
    }
    parts.push(`<path d="${d}" fill="none" stroke="${color}" stroke-width="1.8"/>`);
    const [lastX, lastY] = points[points.length - 1];
    parts.push(`<circle cx="${fmt(lastX)}" cy="${fmt(lastY)}" r="2.5" fill="${color}"/>`);
  }
  parts.push("</svg>");
  return parts.join("");
}
