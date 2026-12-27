import {
  assertNum, assertPositive, assertNonNegative, assertArray, formatNum, peakOf,
} from './core.mjs';
import { scsRunoffMm, scsRunoffSeries, alternatingBlockHyetograph, idfIntensityMmH, rationalPeakM3s } from './hydrology.mjs';
import { hydrographFromExcess, scsTimeToPeakHours, hydrographStats } from './hydrograph.mjs';
import { muskingumRoute, attenuationReport } from './routing.mjs';
import { storageFromAreaCurve, floodRouteReservoir } from './reservoirs.mjs';
import { trapSection, manningDischarge, normalDepth, froudeNumber } from './channels.mjs';
import { doSagCurve, rusleSoilLoss } from './erosion-quality.mjs';
export function toCSV(headers, rows) {
  if (!Array.isArray(headers) || headers.length === 0) throw new TypeError('headers required');
  if (!Array.isArray(rows)) throw new TypeError('rows must be array');
  const escape = (value) => {
    if (value === null || value === undefined) return '';
    const text = typeof value === 'number' ? formatNum(value, 6) : String(value);
    return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const lines = [headers.map(escape).join(',')];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== headers.length) {
      throw new RangeError('each row must match header count');
    }
    lines.push(row.map(escape).join(','));
  }
  return lines.join('\n') + '\n';
}
export function hydrographCSV(timesHours, flowsM3s, extraSeries = {}) {
  assertArray(timesHours, 'timesHours', 1);
  assertArray(flowsM3s, 'flowsM3s', timesHours.length);
  const extraNames = Object.keys(extraSeries);
  for (const name of extraNames) assertArray(extraSeries[name], name, timesHours.length);
  const headers = ['time_h', 'flow_m3s', ...extraNames];
  const rows = timesHours.map((t, i) => [t, flowsM3s[i], ...extraNames.map((name) => extraSeries[name][i])]);
  return toCSV(headers, rows);
}
export function profileCSV(profile) {
  if (!Array.isArray(profile) || profile.length === 0) throw new TypeError('profile required');
  const headers = ['chainage_m', 'water_elevation_m', 'area_m2', 'velocity_ms', 'froude', 'energy_elevation_m'];
  const rows = profile.map((p) => [
    p.chainageM, p.waterElevation, p.areaM2, p.velocityMs, p.froude, p.energyElevation,
  ]);
  return toCSV(headers, rows);
}
export function ratingCurveCSV(elevations, discharges, storages = null) {
  assertArray(elevations, 'elevations', 1);
  assertArray(discharges, 'discharges', elevations.length);
  const headers = storages ? ['elevation_m', 'discharge_m3s', 'storage_m3'] : ['elevation_m', 'discharge_m3s'];
  const rows = elevations.map((e, i) => (storages ? [e, discharges[i], storages[i]] : [e, discharges[i]]));
  return toCSV(headers, rows);
}
export function crossSectionCSV(stations, elevations, waterElevation = null) {
  assertArray(stations, 'stations', 1);
  assertArray(elevations, 'elevations', stations.length);
  const headers = waterElevation === null
    ? ['station_m', 'elevation_m']
    : ['station_m', 'elevation_m', 'depth_m'];
  const rows = stations.map((s, i) => (waterElevation === null
    ? [s, elevations[i]]
    : [s, elevations[i], Math.max(0, waterElevation - elevations[i])]));
  return toCSV(headers, rows);
}
export function parseCSV(text) {
  if (typeof text !== 'string' || text.trim() === '') throw new TypeError('csv text required');
  const lines = text.trim().split(/\r?\n/);
  const headers = splitCSVLine(lines[0]);
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = splitCSVLine(lines[i]);
    const row = {};
    headers.forEach((header, j) => {
      const raw = cells[j] ?? '';
      const num = Number(raw);
      row[header] = raw !== '' && Number.isFinite(num) ? num : raw;
    });
    rows.push(row);
  }
  return { headers, rows };
}
function splitCSVLine(line) {
  const cells = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (ch === '"') inQuotes = false;
      else current += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') {
      cells.push(current);
      current = '';
    } else current += ch;
  }
  cells.push(current);
  return cells;
}
function svgEscape(text) {
  return String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
export function lineChartSVG(series, options = {}) {
  if (!Array.isArray(series) || series.length === 0) throw new TypeError('series required');
  const width = options.width ?? 800;
  const height = options.height ?? 450;
  const margin = { left: 70, right: 20, top: 40, bottom: 55 };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;
  let xMin = Infinity;
  let xMax = -Infinity;
  let yMin = options.yMin ?? Infinity;
  let yMax = -Infinity;
  for (const s of series) {
    assertArray(s.x, 'series.x', 2);
    assertArray(s.y, 'series.y', s.x.length);
    xMin = Math.min(xMin, ...s.x);
    xMax = Math.max(xMax, ...s.x);
    if (options.yMin === undefined) yMin = Math.min(yMin, ...s.y);
    yMax = Math.max(yMax, ...s.y);
  }
  if (yMax === yMin) yMax = yMin + 1;
  if (xMax === xMin) xMax = xMin + 1;
  const yPad = (yMax - yMin) * 0.08;
  yMax += yPad;
  if (options.yMin === undefined) yMin -= yPad;
  const scaleX = (x) => margin.left + (x - xMin) / (xMax - xMin) * plotW;
  const scaleY = (y) => margin.top + plotH - (y - yMin) / (yMax - yMin) * plotH;
  const colours = ['#1565c0', '#c62828', '#2e7d32', '#6a1b9a', '#ef6c00'];
  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  parts.push(`<rect width="${width}" height="${height}" fill="white"/>`);
  if (options.title) {
    parts.push(`<text x="${width / 2}" y="24" text-anchor="middle" font-family="sans-serif" font-size="16">${svgEscape(options.title)}</text>`);
  }
  for (let i = 0; i <= 5; i++) {
    const yVal = yMin + (yMax - yMin) * i / 5;
    const yPix = scaleY(yVal);
    parts.push(`<line x1="${margin.left}" y1="${yPix.toFixed(1)}" x2="${width - margin.right}" y2="${yPix.toFixed(1)}" stroke="#e0e0e0"/>`);
    parts.push(`<text x="${margin.left - 8}" y="${(yPix + 4).toFixed(1)}" text-anchor="end" font-family="sans-serif" font-size="11">${formatNum(yVal, 2)}</text>`);
    const xVal = xMin + (xMax - xMin) * i / 5;
    const xPix = scaleX(xVal);
    parts.push(`<text x="${xPix.toFixed(1)}" y="${height - margin.bottom + 18}" text-anchor="middle" font-family="sans-serif" font-size="11">${formatNum(xVal, 2)}</text>`);
  }
  parts.push(`<line x1="${margin.left}" y1="${margin.top}" x2="${margin.left}" y2="${height - margin.bottom}" stroke="#333"/>`);
  parts.push(`<line x1="${margin.left}" y1="${height - margin.bottom}" x2="${width - margin.right}" y2="${height - margin.bottom}" stroke="#333"/>`);
  series.forEach((s, idx) => {
    const colour = s.colour ?? colours[idx % colours.length];
    const points = s.x.map((x, i) => `${scaleX(x).toFixed(1)},${scaleY(s.y[i]).toFixed(1)}`).join(' ');
    parts.push(`<polyline fill="none" stroke="${colour}" stroke-width="2" points="${points}"/>`);
    if (s.name) {
      const legendY = margin.top + 14 + idx * 18;
      parts.push(`<line x1="${width - margin.right - 150}" y1="${legendY - 4}" x2="${width - margin.right - 125}" y2="${legendY - 4}" stroke="${colour}" stroke-width="2"/>`);
      parts.push(`<text x="${width - margin.right - 118}" y="${legendY}" font-family="sans-serif" font-size="12">${svgEscape(s.name)}</text>`);
    }
  });
  if (options.xLabel) {
    parts.push(`<text x="${width / 2}" y="${height - 8}" text-anchor="middle" font-family="sans-serif" font-size="13">${svgEscape(options.xLabel)}</text>`);
  }
  if (options.yLabel) {
    parts.push(`<text x="18" y="${height / 2}" text-anchor="middle" font-family="sans-serif" font-size="13" transform="rotate(-90 18 ${height / 2})">${svgEscape(options.yLabel)}</text>`);
  }
  parts.push('</svg>');
  return parts.join('\n');
}
export function hydrographSVG(timesHours, inflow, outflow = null, title = 'Hydrograph') {
  const series = [{ x: timesHours, y: inflow, name: 'inflow' }];
  if (outflow) series.push({ x: timesHours, y: outflow, name: 'outflow' });
  return lineChartSVG(series, { title, xLabel: 'time [h]', yLabel: 'flow [m3/s]', yMin: 0 });
}
export function crossSectionSVG(stations, elevations, waterElevation, title = 'Cross section') {
  const series = [{ x: stations, y: elevations, name: 'ground', colour: '#5d4037' }];
  if (waterElevation !== null && waterElevation !== undefined) {
    series.push({
      x: [stations[0], stations[stations.length - 1]],
      y: [waterElevation, waterElevation],
      name: 'water surface',
      colour: '#1565c0',
    });
  }
  return lineChartSVG(series, { title, xLabel: 'station [m]', yLabel: 'elevation [m]' });
}
export function profileSVG(profile, title = 'Water surface profile') {
  const chainages = profile.map((p) => p.chainageM);
  return lineChartSVG([
    { x: chainages, y: profile.map((p) => p.waterElevation), name: 'water surface' },
    { x: chainages, y: profile.map((p) => p.energyElevation), name: 'energy grade' },
  ], { title, xLabel: 'chainage [m]', yLabel: 'elevation [m]' });
}
export function barChartSVG(labels, values, options = {}) {
  assertArray(values, 'values', 1);
  if (!Array.isArray(labels) || labels.length !== values.length) throw new RangeError('labels/values mismatch');
  const width = options.width ?? 800;
  const height = options.height ?? 420;
  const margin = { left: 60, right: 20, top: 40, bottom: 60 };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;
  const maxValue = Math.max(...values, 1e-9);
  const barW = plotW / values.length * 0.7;
  const step = plotW / values.length;
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`];
  parts.push(`<rect width="${width}" height="${height}" fill="white"/>`);
  if (options.title) {
    parts.push(`<text x="${width / 2}" y="24" text-anchor="middle" font-family="sans-serif" font-size="16">${svgEscape(options.title)}</text>`);
  }
  values.forEach((value, i) => {
    const barH = value / maxValue * plotH;
    const x = margin.left + i * step + (step - barW) / 2;
    const y = margin.top + plotH - barH;
    parts.push(`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" fill="#1565c0"/>`);
    parts.push(`<text x="${(x + barW / 2).toFixed(1)}" y="${height - margin.bottom + 18}" text-anchor="middle" font-family="sans-serif" font-size="11">${svgEscape(labels[i])}</text>`);
    parts.push(`<text x="${(x + barW / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="11">${formatNum(value, 2)}</text>`);
  });
  parts.push(`<line x1="${margin.left}" y1="${height - margin.bottom}" x2="${width - margin.right}" y2="${height - margin.bottom}" stroke="#333"/>`);
  parts.push('</svg>');
  return parts.join('\n');
}
export function scenarioJSON(scenario) {
  if (!scenario || typeof scenario !== 'object') throw new TypeError('scenario object required');
  return JSON.stringify(scenario, null, 2);
}
export function parseScenarioJSON(text) {
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object') throw new TypeError('scenario JSON must be object');
  return parsed;
}
export function designStormPipeline(opts) {
  const {
    areaKm2, cn, lagHours, stormDurationMin = 360, dtMin = 30,
    idf, baseflowM3s = 0, reach = null, reservoir = null, channel = null,
  } = opts;
  assertPositive(areaKm2, 'areaKm2');
  assertPositive(lagHours, 'lagHours');
  if (!idf) throw new TypeError('idf coefficients {a,b,c} required');
  const hyetograph = alternatingBlockHyetograph(stormDurationMin, dtMin, idf.a, idf.b, idf.c);
  const rainSeries = hyetograph.map((block) => block.depthMm);
  const totalRainMm = rainSeries.reduce((a, b) => a + b, 0);
  const runoff = scsRunoffSeries(rainSeries, cn);
  const dtHours = dtMin / 60;
  const timeToPeak = scsTimeToPeakHours(dtHours, lagHours);
  const hydrograph = hydrographFromExcess(
    runoff.incrementalRunoffMm, areaKm2, timeToPeak, dtHours, baseflowM3s,
  );
  const result = {
    totalRainMm,
    totalRunoffMm: scsRunoffMm(totalRainMm, cn),
    runoffCoefficient: totalRainMm > 0 ? scsRunoffMm(totalRainMm, cn) / totalRainMm : 0,
    hyetograph,
    excessMm: runoff.incrementalRunoffMm,
    hydrograph,
    stats: hydrographStats(hydrograph.timesHours, hydrograph.flowsM3s),
    rationalPeakM3s: rationalPeakM3s(
      totalRainMm > 0 ? scsRunoffMm(totalRainMm, cn) / totalRainMm : 0,
      idfIntensityMmH(Math.max(stormDurationMin, 5), idf.a, idf.b, idf.c),
      areaKm2 * 100,
    ),
  };
  let currentFlows = hydrograph.flowsM3s;
  if (reach) {
    const routed = muskingumRoute(currentFlows, reach.kHours, reach.x, dtHours);
    result.reachRouting = routed;
    result.reachAttenuation = attenuationReport(currentFlows, routed.outflowM3s, dtHours);
    currentFlows = routed.outflowM3s;
  }
  if (reservoir) {
    const curve = storageFromAreaCurve(reservoir.elevations, reservoir.areas);
    const routed = floodRouteReservoir(
      currentFlows, dtHours, curve, reservoir.outlets, reservoir.initialElevation,
    );
    result.reservoirRouting = routed;
    currentFlows = routed.outflowM3s;
  }
  result.finalFlowsM3s = currentFlows;
  result.finalPeakM3s = peakOf(currentFlows).value;
  if (channel) {
    const depth = normalDepth(channel.spec, result.finalPeakM3s, channel.n, channel.slope);
    const section = channel.spec.type === 'trapezoidal'
      ? trapSection(channel.spec.bottomWidthM, depth, channel.spec.sideSlope)
      : null;
    result.channelCheck = {
      normalDepthM: depth,
      capacityAtBankfullM3s: channel.bankfullDepthM
        ? manningDischarge(
          trapSection(channel.spec.bottomWidthM, channel.bankfullDepthM, channel.spec.sideSlope),
          channel.n, channel.slope,
        )
        : null,
      froude: section ? froudeNumber(result.finalPeakM3s, section) : null,
      velocityMs: section ? result.finalPeakM3s / section.area : null,
    };
  }
  return result;
}
export function waterQualityScenario(opts) {
  const sag = doSagCurve(opts, opts.maxDays ?? 10, opts.steps ?? 50);
  const erosion = opts.erosion ? rusleSoilLoss(opts.erosion) : null;
  return { sag, erosion, minDOMgL: sag.minDOMgL };
}
export function buildReportMarkdown(title, sections) {
  if (!Array.isArray(sections)) throw new TypeError('sections required');
  const lines = [`# ${title}`, ''];
  for (const section of sections) {
    lines.push(`## ${section.heading}`, '');
    if (section.text) lines.push(section.text, '');
    if (section.table) {
      lines.push(`| ${section.table.headers.join(' | ')} |`);
      lines.push(`| ${section.table.headers.map(() => '---').join(' | ')} |`);
      for (const row of section.table.rows) {
        lines.push(`| ${row.map((cell) => (typeof cell === 'number' ? formatNum(cell, 4) : String(cell))).join(' | ')} |`);
      }
      lines.push('');
    }
    if (section.bullets) {
      for (const bullet of section.bullets) lines.push(`- ${bullet}`);
      lines.push('');
    }
  }
  return lines.join('\n');
}
export function summarizePipeline(result) {
  assertNum(result.totalRainMm, 'totalRainMm');
  return {
    rainMm: formatNum(result.totalRainMm, 2),
    runoffMm: formatNum(result.totalRunoffMm, 2),
    runoffCoefficient: formatNum(result.runoffCoefficient, 3),
    hydrographPeakM3s: formatNum(result.hydrograph.peakM3s, 3),
    finalPeakM3s: formatNum(result.finalPeakM3s, 3),
    volumeM3: formatNum(result.hydrograph.volumeM3, 0),
  };
}
