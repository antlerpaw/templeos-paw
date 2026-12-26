import { isError, generalNumberText } from './values.mjs';
export const CHART_COLORS = ['#4e79a7', '#f28e2b', '#e15759', '#76b7b2', '#59a14f',
  '#edc948', '#b07aa1', '#ff9da7', '#9c755f', '#bab0ac'];
export function buildChartData(grid, opts = {}) {
  if (!Array.isArray(grid) || !grid.length) return { categories: [], series: [] };
  const hasHeaderRow = opts.hasHeaderRow !== false;
  const hasCategoryCol = opts.hasCategoryCol !== false;
  const seriesInRows = !!opts.seriesInRows;
  if (seriesInRows) {
    const categories = (hasHeaderRow ? grid[0].slice(hasCategoryCol ? 1 : 0) : grid[0].map((_, i) => i + 1))
      .map((v) => String(v ?? ''));
    const series = [];
    const startRow = hasHeaderRow ? 1 : 0;
    for (let r = startRow; r < grid.length; r++) {
      series.push({
        name: hasCategoryCol ? String(grid[r][0] ?? `Series ${r}`) : `Series ${r + 1}`,
        values: grid[r].slice(hasCategoryCol ? 1 : 0).map(toChartNumber),
      });
    }
    return { categories, series };
  }
  const categories = [];
  const startRow = hasHeaderRow ? 1 : 0;
  const startCol = hasCategoryCol ? 1 : 0;
  const colCount = Math.max(...grid.map((r) => r.length));
  const series = [];
  for (let c = startCol; c < colCount; c++) {
    series.push({
      name: hasHeaderRow ? String(grid[0][c] ?? `Series ${c}`) : `Series ${c + 1}`,
      values: [],
    });
  }
  for (let r = startRow; r < grid.length; r++) {
    categories.push(hasCategoryCol ? String(grid[r][0] ?? '') : String(r - startRow + 1));
    for (let c = startCol; c < colCount; c++) {
      series[c - startCol].values.push(toChartNumber(grid[r][c]));
    }
  }
  return { categories, series };
}
function toChartNumber(v) {
  if (typeof v === 'number' && !isError(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) return Number(v);
  return null;
}
export function niceTicks(min, max, count = 5) {
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  const rawStep = span / Math.max(1, count);
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalized = rawStep / magnitude;
  let step;
  if (normalized <= 1) step = magnitude;
  else if (normalized <= 2) step = 2 * magnitude;
  else if (normalized <= 2.5) step = 2.5 * magnitude;
  else if (normalized <= 5) step = 5 * magnitude;
  else step = 10 * magnitude;
  const start = Math.floor(min / step) * step;
  const end = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = start; v <= end + step * 1e-9; v += step) {
    ticks.push(Number(v.toPrecision(12)));
  }
  return { ticks, min: start, max: end, step };
}
export function createChart(spec = {}) {
  return {
    type: spec.type || 'bar',
    title: spec.title || '',
    categories: spec.categories || [],
    series: (spec.series || []).map((s, i) => ({
      name: s.name || `Series ${i + 1}`,
      values: s.values || [],
      color: s.color || CHART_COLORS[i % CHART_COLORS.length],
    })),
    width: spec.width || 640,
    height: spec.height || 400,
    xLabel: spec.xLabel || '',
    yLabel: spec.yLabel || '',
    legend: spec.legend !== false,
    gridlines: spec.gridlines !== false,
    dataLabels: !!spec.dataLabels,
    stacked: !!spec.stacked,
    min: spec.min,
    max: spec.max,
  };
}
export function chartFromGrid(grid, spec = {}) {
  const data = buildChartData(grid, spec);
  return createChart({ ...spec, categories: data.categories, series: data.series });
}
export function renderChartSVG(chartInput) {
  const chart = createChart(chartInput);
  if (chart.type === 'pie' || chart.type === 'doughnut') return renderPie(chart);
  if (chart.type === 'scatter') return renderScatter(chart);
  return renderCartesian(chart);
}
function escapeXml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function svgOpen(chart) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${chart.width}" height="${chart.height}" viewBox="0 0 ${chart.width} ${chart.height}" role="img">`
    + `<rect width="${chart.width}" height="${chart.height}" fill="#ffffff"/>`;
}
function titleSvg(chart) {
  if (!chart.title) return '';
  return `<text x="${chart.width / 2}" y="24" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="bold" fill="#222">${escapeXml(chart.title)}</text>`;
}
function legendSvg(chart, x, y) {
  if (!chart.legend || chart.series.length < 2) return '';
  let out = '';
  let offset = 0;
  for (const s of chart.series) {
    out += `<rect x="${x + offset}" y="${y}" width="12" height="12" fill="${s.color}"/>`;
    out += `<text x="${x + offset + 16}" y="${y + 11}" font-family="sans-serif" font-size="12" fill="#333">${escapeXml(s.name)}</text>`;
    offset += 24 + s.name.length * 7;
  }
  return out;
}
function valueExtent(chart) {
  let min = chart.min === undefined ? Infinity : chart.min;
  let max = chart.max === undefined ? -Infinity : chart.max;
  if (chart.stacked && (chart.type === 'bar' || chart.type === 'column' || chart.type === 'area')) {
    const len = Math.max(0, ...chart.series.map((s) => s.values.length));
    for (let i = 0; i < len; i++) {
      let pos = 0;
      let neg = 0;
      for (const s of chart.series) {
        const v = s.values[i];
        if (typeof v !== 'number') continue;
        if (v >= 0) pos += v;
        else neg += v;
      }
      if (chart.max === undefined) max = Math.max(max, pos);
      if (chart.min === undefined) min = Math.min(min, neg);
    }
  } else {
    for (const s of chart.series) {
      for (const v of s.values) {
        if (typeof v !== 'number') continue;
        if (chart.min === undefined) min = Math.min(min, v);
        if (chart.max === undefined) max = Math.max(max, v);
      }
    }
  }
  if (!Number.isFinite(min)) min = 0;
  if (!Number.isFinite(max)) max = 1;
  if (chart.type === 'bar' || chart.type === 'column') {
    if (min > 0) min = 0;
    if (max < 0) max = 0;
  }
  return { min, max };
}
function renderCartesian(chart) {
  const margin = { top: chart.title ? 44 : 20, right: 20, bottom: 56, left: 64 };
  const plotW = chart.width - margin.left - margin.right;
  const plotH = chart.height - margin.top - margin.bottom;
  const extent = valueExtent(chart);
  const scale = niceTicks(extent.min, extent.max, 5);
  const y = (v) => margin.top + plotH - (v - scale.min) / (scale.max - scale.min) * plotH;
  let out = svgOpen(chart) + titleSvg(chart);
  for (const tick of scale.ticks) {
    const ty = y(tick);
    if (chart.gridlines) {
      out += `<line x1="${margin.left}" y1="${ty}" x2="${margin.left + plotW}" y2="${ty}" stroke="#e0e0e0" stroke-width="1"/>`;
    }
    out += `<text x="${margin.left - 8}" y="${ty + 4}" text-anchor="end" font-family="sans-serif" font-size="11" fill="#555">${escapeXml(generalNumberText(tick))}</text>`;
  }
  out += `<line x1="${margin.left}" y1="${margin.top}" x2="${margin.left}" y2="${margin.top + plotH}" stroke="#999"/>`;
  out += `<line x1="${margin.left}" y1="${y(0) >= margin.top && y(0) <= margin.top + plotH ? y(0) : margin.top + plotH}" x2="${margin.left + plotW}" y2="${y(0) >= margin.top && y(0) <= margin.top + plotH ? y(0) : margin.top + plotH}" stroke="#999"/>`;
  const count = Math.max(chart.categories.length, ...chart.series.map((s) => s.values.length), 1);
  const band = plotW / count;
  if (chart.type === 'bar' || chart.type === 'column') {
    out += renderBars(chart, margin, plotW, plotH, y, count, band);
  } else if (chart.type === 'area') {
    out += renderAreas(chart, margin, plotH, y, count, band);
  } else {
    out += renderLines(chart, margin, y, count, band);
  }
  for (let i = 0; i < count; i++) {
    const label = chart.categories[i] === undefined ? String(i + 1) : chart.categories[i];
    const x = margin.left + band * i + band / 2;
    out += `<text x="${x}" y="${margin.top + plotH + 18}" text-anchor="middle" font-family="sans-serif" font-size="11" fill="#333">${escapeXml(label)}</text>`;
  }
  if (chart.xLabel) {
    out += `<text x="${margin.left + plotW / 2}" y="${chart.height - 8}" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#333">${escapeXml(chart.xLabel)}</text>`;
  }
  if (chart.yLabel) {
    const cy = margin.top + plotH / 2;
    out += `<text x="16" y="${cy}" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#333" transform="rotate(-90 16 ${cy})">${escapeXml(chart.yLabel)}</text>`;
  }
  out += legendSvg(chart, margin.left, chart.height - 34);
  out += '</svg>';
  return out;
}
function renderBars(chart, margin, plotW, plotH, y, count, band) {
  let out = '';
  const zeroY = y(0);
  if (chart.stacked) {
    const barW = Math.min(48, band * 0.62);
    for (let i = 0; i < count; i++) {
      let posBase = 0;
      let negBase = 0;
      const x = margin.left + band * i + (band - barW) / 2;
      for (const s of chart.series) {
        const v = s.values[i];
        if (typeof v !== 'number' || v === 0) continue;
        const base = v >= 0 ? posBase : negBase;
        const top = y(base + v);
        const bottom = y(base);
        out += `<rect x="${x.toFixed(2)}" y="${Math.min(top, bottom).toFixed(2)}" width="${barW.toFixed(2)}" height="${Math.abs(bottom - top).toFixed(2)}" fill="${s.color}"><title>${escapeXml(s.name)}: ${v}</title></rect>`;
        if (v >= 0) posBase += v;
        else negBase += v;
      }
    }
    return out;
  }
  const groupW = band * 0.72;
  const barW = groupW / Math.max(1, chart.series.length);
  chart.series.forEach((s) => {
    s.values.forEach((v, i) => {
      if (typeof v !== 'number') return;
      const seriesIndex = chart.series.indexOf(s);
      const x = margin.left + band * i + (band - groupW) / 2 + seriesIndex * barW;
      const top = y(Math.max(0, v));
      const bottom = y(Math.min(0, v));
      out += `<rect x="${x.toFixed(2)}" y="${top.toFixed(2)}" width="${Math.max(1, barW - 2).toFixed(2)}" height="${Math.max(0, bottom - top).toFixed(2)}" fill="${s.color}"><title>${escapeXml(s.name)}: ${v}</title></rect>`;
      if (chart.dataLabels) {
        out += `<text x="${(x + barW / 2).toFixed(2)}" y="${(v >= 0 ? top - 4 : bottom + 14).toFixed(2)}" text-anchor="middle" font-family="sans-serif" font-size="10" fill="#333">${escapeXml(generalNumberText(v))}</text>`;
      }
    });
  });
  void plotW;
  void plotH;
  void zeroY;
  return out;
}
function linePoints(s, margin, y, band) {
  const points = [];
  s.values.forEach((v, i) => {
    if (typeof v !== 'number') return;
    points.push({ x: margin.left + band * i + band / 2, y: y(v), v, i });
  });
  return points;
}
function renderLines(chart, margin, y, count, band) {
  let out = '';
  void count;
  for (const s of chart.series) {
    const points = linePoints(s, margin, y, band);
    if (points.length > 1) {
      const d = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
      out += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2.5"/>`;
    }
    for (const p of points) {
      out += `<circle cx="${p.x.toFixed(2)}" cy="${p.y.toFixed(2)}" r="3.5" fill="${s.color}"><title>${escapeXml(s.name)}: ${p.v}</title></circle>`;
      if (chart.dataLabels) {
        out += `<text x="${p.x.toFixed(2)}" y="${(p.y - 8).toFixed(2)}" text-anchor="middle" font-family="sans-serif" font-size="10" fill="#333">${escapeXml(generalNumberText(p.v))}</text>`;
      }
    }
  }
  return out;
}
function renderAreas(chart, margin, plotH, y, count, band) {
  let out = '';
  const baseY = y(0) >= margin.top && y(0) <= margin.top + plotH ? y(0) : margin.top + plotH;
  void count;
  for (const s of chart.series) {
    const points = linePoints(s, margin, y, band);
    if (!points.length) continue;
    const d = `M${points[0].x.toFixed(2)},${baseY.toFixed(2)} `
      + points.map((p) => `L${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ')
      + ` L${points[points.length - 1].x.toFixed(2)},${baseY.toFixed(2)} Z`;
    out += `<path d="${d}" fill="${s.color}" fill-opacity="0.45" stroke="${s.color}" stroke-width="2"/>`;
  }
  return out;
}
function renderScatter(chart) {
  const margin = { top: chart.title ? 44 : 20, right: 20, bottom: 56, left: 64 };
  const plotW = chart.width - margin.left - margin.right;
  const plotH = chart.height - margin.top - margin.bottom;
  const points = [];
  for (const s of chart.series) {
    const xs = s.xValues || s.values.map((_, i) => i + 1);
    s.values.forEach((v, i) => {
      if (typeof v === 'number' && typeof xs[i] === 'number') points.push({ x: xs[i], y: v, color: s.color, name: s.name });
    });
  }
  const xScale = niceTicks(Math.min(...points.map((p) => p.x), 0), Math.max(...points.map((p) => p.x), 1));
  const yScale = niceTicks(Math.min(...points.map((p) => p.y), 0), Math.max(...points.map((p) => p.y), 1));
  const px = (v) => margin.left + (v - xScale.min) / (xScale.max - xScale.min) * plotW;
  const py = (v) => margin.top + plotH - (v - yScale.min) / (yScale.max - yScale.min) * plotH;
  let out = svgOpen(chart) + titleSvg(chart);
  for (const tick of yScale.ticks) {
    out += `<line x1="${margin.left}" y1="${py(tick)}" x2="${margin.left + plotW}" y2="${py(tick)}" stroke="#e0e0e0"/>`;
    out += `<text x="${margin.left - 8}" y="${py(tick) + 4}" text-anchor="end" font-family="sans-serif" font-size="11" fill="#555">${escapeXml(generalNumberText(tick))}</text>`;
  }
  for (const tick of xScale.ticks) {
    out += `<text x="${px(tick)}" y="${margin.top + plotH + 18}" text-anchor="middle" font-family="sans-serif" font-size="11" fill="#333">${escapeXml(generalNumberText(tick))}</text>`;
  }
  out += `<line x1="${margin.left}" y1="${margin.top + plotH}" x2="${margin.left + plotW}" y2="${margin.top + plotH}" stroke="#999"/>`;
  out += `<line x1="${margin.left}" y1="${margin.top}" x2="${margin.left}" y2="${margin.top + plotH}" stroke="#999"/>`;
  for (const p of points) {
    out += `<circle cx="${px(p.x).toFixed(2)}" cy="${py(p.y).toFixed(2)}" r="4" fill="${p.color}"><title>${escapeXml(p.name)}: (${p.x}, ${p.y})</title></circle>`;
  }
  out += legendSvg(chart, margin.left, chart.height - 34);
  out += '</svg>';
  return out;
}
function renderPie(chart) {
  const series = chart.series[0] || { values: [] };
  const values = series.values.map((v) => (typeof v === 'number' && v > 0 ? v : 0));
  const total = values.reduce((a, b) => a + b, 0);
  const cx = chart.width / 2 - 60;
  const cy = chart.height / 2 + 10;
  const radius = Math.min(chart.width, chart.height) / 2 - 60;
  let out = svgOpen(chart) + titleSvg(chart);
  if (total <= 0) {
    out += `<text x="${cx}" y="${cy}" text-anchor="middle" font-family="sans-serif" fill="#666">No data</text></svg>`;
    return out;
  }
  let angle = -Math.PI / 2;
  values.forEach((v, i) => {
    if (v <= 0) return;
    const sweep = v / total * Math.PI * 2;
    const color = CHART_COLORS[i % CHART_COLORS.length];
    const label = chart.categories[i] || `Slice ${i + 1}`;
    const pct = (v / total * 100).toFixed(1) + '%';
    if (values.filter((x) => x > 0).length === 1) {
      out += `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="${color}"><title>${escapeXml(label)}: ${v} (${pct})</title></circle>`;
    } else {
      const x1 = cx + radius * Math.cos(angle);
      const y1 = cy + radius * Math.sin(angle);
      const x2 = cx + radius * Math.cos(angle + sweep);
      const y2 = cy + radius * Math.sin(angle + sweep);
      const large = sweep > Math.PI ? 1 : 0;
      out += `<path d="M${cx},${cy} L${x1.toFixed(2)},${y1.toFixed(2)} A${radius},${radius} 0 ${large} 1 ${x2.toFixed(2)},${y2.toFixed(2)} Z" fill="${color}" stroke="#ffffff" stroke-width="2"><title>${escapeXml(label)}: ${v} (${pct})</title></path>`;
    }
    const mid = angle + sweep / 2;
    const lx = cx + radius * 0.68 * Math.cos(mid);
    const ly = cy + radius * 0.68 * Math.sin(mid);
    out += `<text x="${lx.toFixed(2)}" y="${ly.toFixed(2)}" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#ffffff">${pct}</text>`;
    angle += sweep;
  });
  if (chart.type === 'doughnut') {
    out += `<circle cx="${cx}" cy="${cy}" r="${radius * 0.55}" fill="#ffffff"/>`;
  }
  let ly = marginTop(chart);
  values.forEach((v, i) => {
    if (v <= 0) return;
    const label = chart.categories[i] || `Slice ${i + 1}`;
    out += `<rect x="${chart.width - 170}" y="${ly}" width="12" height="12" fill="${CHART_COLORS[i % CHART_COLORS.length]}"/>`;
    out += `<text x="${chart.width - 152}" y="${ly + 11}" font-family="sans-serif" font-size="12" fill="#333">${escapeXml(label)}</text>`;
    ly += 20;
  });
  out += '</svg>';
  return out;
}
function marginTop(chart) { return chart.title ? 52 : 32; }
export function chartDataTable(chartInput) {
  const chart = createChart(chartInput);
  const header = ['Category', ...chart.series.map((s) => s.name)];
  const rows = chart.categories.map((cat, i) => [cat, ...chart.series.map((s) => s.values[i] ?? null)]);
  return [header, ...rows];
}
