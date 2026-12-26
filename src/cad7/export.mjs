import { assertFinite, assertPositive } from "./core.mjs";

export function escapeXml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function escapeCsvField(value) {
  if (value === null || value === undefined) {
    return "";
  }
  const text = String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

export function rowsToCsv(rows, columns = null) {
  if (!Array.isArray(rows)) {
    throw new TypeError("rows must be an array");
  }
  if (rows.length === 0) {
    return columns ? `${columns.join(",")}\n` : "";
  }
  const headers = columns ?? Object.keys(rows[0]);
  const lines = [headers.map(escapeCsvField).join(",")];
  for (const row of rows) {
    const fields = headers.map((header) => {
      const value = row[header];
      if (typeof value === "number") {
        return formatNumber(value);
      }
      return escapeCsvField(value);
    });
    lines.push(fields.join(","));
  }
  return `${lines.join("\n")}\n`;
}

export function formatNumber(value, digits = 6) {
  assertFinite(value, "value");
  if (Number.isInteger(value) && Math.abs(value) < 1e15) {
    return String(value);
  }
  return Number(value.toPrecision(digits)).toString();
}

export function rirToCsv(rir, sampleRate) {
  assertPositive(sampleRate, "sampleRate");
  const rows = [];
  for (let i = 0; i < rir.length; i++) {
    rows.push({
      sample: i,
      time_seconds: i / sampleRate,
      amplitude: rir[i],
      energy: rir[i] * rir[i],
    });
  }
  return rowsToCsv(rows);
}

export function echogramToCsv(echogram) {
  return rowsToCsv(
    echogram.map((bin) => ({
      time_seconds: bin.time,
      energy: bin.energy,
      level_db: Number.isFinite(bin.levelDb) ? bin.levelDb : -120,
    })),
  );
}

export function bandsToCsv(bands) {
  return rowsToCsv(
    bands.map((band) => ({
      frequency_hz: band.frequency,
      rt60_seconds: band.rt60 ?? band.t30 ?? "",
      absorption_area_m2: band.absorptionArea ?? "",
      mean_absorption: band.meanAbsorption ?? "",
    })),
  );
}

export function modesToCsv(modes) {
  return rowsToCsv(
    modes.map((mode) => ({
      nx: mode.nx,
      ny: mode.ny,
      nz: mode.nz,
      frequency_hz: mode.frequency,
      type: mode.type,
      wavelength_m: mode.wavelength,
    })),
  );
}

export function reportToJson(report, indent = 2) {
  const replacer = (key, value) => {
    if (value instanceof Float64Array || value instanceof Float32Array) {
      return Array.from(value);
    }
    if (typeof value === "number" && !Number.isFinite(value)) {
      return null;
    }
    if (typeof value === "function") {
      return undefined;
    }
    return value;
  };
  return JSON.stringify(report, replacer, indent);
}

export function niceTicks(minimum, maximum, targetCount = 6) {
  assertFinite(minimum, "minimum");
  assertFinite(maximum, "maximum");
  if (maximum <= minimum) {
    return [minimum];
  }
  const span = maximum - minimum;
  const rawStep = span / targetCount;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const normalised = rawStep / magnitude;
  let step;
  if (normalised < 1.5) {
    step = magnitude;
  } else if (normalised < 3.5) {
    step = 2 * magnitude;
  } else if (normalised < 7.5) {
    step = 5 * magnitude;
  } else {
    step = 10 * magnitude;
  }
  const ticks = [];
  const first = Math.ceil(minimum / step) * step;
  for (let value = first; value <= maximum + step * 1e-9; value += step) {
    ticks.push(Number(value.toPrecision(12)));
  }
  return ticks;
}

export function svgLineChart(series, options = {}) {
  const width = options.width ?? 720;
  const height = options.height ?? 400;
  const margin = { top: 36, right: 24, bottom: 52, left: 64 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const allPoints = series.flatMap((entry) => entry.points);
  if (allPoints.length === 0) {
    throw new RangeError("svgLineChart needs at least one point");
  }
  let xMin = options.xMin ?? Math.min(...allPoints.map((point) => point.x));
  let xMax = options.xMax ?? Math.max(...allPoints.map((point) => point.x));
  let yMin = options.yMin ?? Math.min(...allPoints.map((point) => point.y));
  let yMax = options.yMax ?? Math.max(...allPoints.map((point) => point.y));
  if (xMax === xMin) {
    xMax = xMin + 1;
  }
  if (yMax === yMin) {
    yMax = yMin + 1;
  }
  const scaleX = (value) =>
    margin.left + ((value - xMin) / (xMax - xMin)) * plotWidth;
  const scaleY = (value) =>
    margin.top + plotHeight - ((value - yMin) / (yMax - yMin)) * plotHeight;
  const parts = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
  );
  parts.push(`<rect width="${width}" height="${height}" fill="#ffffff"/>`);
  if (options.title) {
    parts.push(
      `<text x="${width / 2}" y="22" text-anchor="middle" font-family="sans-serif" font-size="15" fill="#222222">${escapeXml(options.title)}</text>`,
    );
  }
  for (const tick of niceTicks(yMin, yMax)) {
    const y = scaleY(tick);
    parts.push(
      `<line x1="${margin.left}" y1="${y.toFixed(2)}" x2="${width - margin.right}" y2="${y.toFixed(2)}" stroke="#e3e3e3"/>`,
    );
    parts.push(
      `<text x="${margin.left - 8}" y="${(y + 4).toFixed(2)}" text-anchor="end" font-family="sans-serif" font-size="11" fill="#555555">${formatNumber(tick, 4)}</text>`,
    );
  }
  for (const tick of niceTicks(xMin, xMax)) {
    const x = scaleX(tick);
    parts.push(
      `<line x1="${x.toFixed(2)}" y1="${margin.top}" x2="${x.toFixed(2)}" y2="${height - margin.bottom}" stroke="#f0f0f0"/>`,
    );
    parts.push(
      `<text x="${x.toFixed(2)}" y="${height - margin.bottom + 18}" text-anchor="middle" font-family="sans-serif" font-size="11" fill="#555555">${formatNumber(tick, 4)}</text>`,
    );
  }
  parts.push(
    `<rect x="${margin.left}" y="${margin.top}" width="${plotWidth}" height="${plotHeight}" fill="none" stroke="#999999"/>`,
  );
  const palette = ["#2b6cb0", "#c53030", "#276749", "#6b46c1", "#b7791f"];
  series.forEach((entry, seriesIndex) => {
    const colour = entry.colour ?? palette[seriesIndex % palette.length];
    const pathData = entry.points
      .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
      .map(
        (point, pointIndex) =>
          `${pointIndex === 0 ? "M" : "L"}${scaleX(point.x).toFixed(2)},${scaleY(point.y).toFixed(2)}`,
      )
      .join(" ");
    parts.push(
      `<path d="${pathData}" fill="none" stroke="${colour}" stroke-width="2"/>`,
    );
    if (entry.label) {
      const legendY = margin.top + 16 + seriesIndex * 18;
      parts.push(
        `<line x1="${margin.left + 10}" y1="${legendY - 4}" x2="${margin.left + 34}" y2="${legendY - 4}" stroke="${colour}" stroke-width="2"/>`,
      );
      parts.push(
        `<text x="${margin.left + 40}" y="${legendY}" font-family="sans-serif" font-size="12" fill="#333333">${escapeXml(entry.label)}</text>`,
      );
    }
  });
  if (options.xLabel) {
    parts.push(
      `<text x="${width / 2}" y="${height - 10}" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#333333">${escapeXml(options.xLabel)}</text>`,
    );
  }
  if (options.yLabel) {
    const labelY = height / 2;
    parts.push(
      `<text x="16" y="${labelY}" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#333333" transform="rotate(-90 16 ${labelY})">${escapeXml(options.yLabel)}</text>`,
    );
  }
  parts.push("</svg>");
  return parts.join("\n");
}

export function svgDecayCurve(curve, options = {}) {
  const points = curve
    .filter((point) => Number.isFinite(point.levelDb) && point.levelDb > -80)
    .map((point) => ({ x: point.time, y: point.levelDb }));
  const decimated = decimatePoints(points, options.maxPoints ?? 600);
  return svgLineChart(
    [{ label: options.label ?? "energy decay", points: decimated }],
    {
      title: options.title ?? "Schroeder energy decay curve",
      xLabel: "time [s]",
      yLabel: "level [dB]",
      yMax: 0,
      width: options.width,
      height: options.height,
    },
  );
}

export function decimatePoints(points, maxPoints) {
  if (!Number.isInteger(maxPoints) || maxPoints < 2) {
    throw new RangeError("maxPoints must be an integer >= 2");
  }
  if (points.length <= maxPoints) {
    return [...points];
  }
  const output = [];
  const stride = (points.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i++) {
    output.push(points[Math.round(i * stride)]);
  }
  return output;
}

export function svgEchogram(echogram, options = {}) {
  const points = echogram.map((bin) => ({
    x: bin.time,
    y: Math.max(bin.levelDb, -90),
  }));
  return svgLineChart([{ label: "echogram", points }], {
    title: options.title ?? "Echogram",
    xLabel: "time [s]",
    yLabel: "energy level [dB]",
    width: options.width,
    height: options.height,
  });
}

export function svgRt60Bands(bands, options = {}) {
  const width = options.width ?? 720;
  const height = options.height ?? 400;
  const margin = { top: 40, right: 24, bottom: 56, left: 64 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const values = bands.map((band) => band.rt60 ?? band.t30 ?? 0);
  const yMax = Math.max(...values, 0.1) * 1.15;
  const barWidth = (plotWidth / bands.length) * 0.62;
  const parts = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
  );
  parts.push(`<rect width="${width}" height="${height}" fill="#ffffff"/>`);
  parts.push(
    `<text x="${width / 2}" y="24" text-anchor="middle" font-family="sans-serif" font-size="15" fill="#222222">${escapeXml(options.title ?? "RT60 by octave band")}</text>`,
  );
  for (const tick of niceTicks(0, yMax)) {
    const y = margin.top + plotHeight - (tick / yMax) * plotHeight;
    parts.push(
      `<line x1="${margin.left}" y1="${y.toFixed(2)}" x2="${width - margin.right}" y2="${y.toFixed(2)}" stroke="#e3e3e3"/>`,
    );
    parts.push(
      `<text x="${margin.left - 8}" y="${(y + 4).toFixed(2)}" text-anchor="end" font-family="sans-serif" font-size="11" fill="#555555">${formatNumber(tick, 3)}</text>`,
    );
  }
  bands.forEach((band, index) => {
    const value = values[index];
    const slotWidth = plotWidth / bands.length;
    const x = margin.left + index * slotWidth + (slotWidth - barWidth) / 2;
    const barHeight = (value / yMax) * plotHeight;
    const y = margin.top + plotHeight - barHeight;
    parts.push(
      `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${barWidth.toFixed(2)}" height="${barHeight.toFixed(2)}" fill="#2b6cb0"/>`,
    );
    parts.push(
      `<text x="${(x + barWidth / 2).toFixed(2)}" y="${(y - 6).toFixed(2)}" text-anchor="middle" font-family="sans-serif" font-size="11" fill="#222222">${value.toFixed(2)}</text>`,
    );
    parts.push(
      `<text x="${(x + barWidth / 2).toFixed(2)}" y="${height - margin.bottom + 18}" text-anchor="middle" font-family="sans-serif" font-size="11" fill="#555555">${band.frequency}</text>`,
    );
  });
  parts.push(
    `<text x="${width / 2}" y="${height - 10}" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#333333">octave band centre [Hz]</text>`,
  );
  parts.push(
    `<text x="16" y="${height / 2}" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#333333" transform="rotate(-90 16 ${height / 2})">RT60 [s]</text>`,
  );
  parts.push("</svg>");
  return parts.join("\n");
}

export function svgPolarPlot(polarPoints, options = {}) {
  const size = options.size ?? 480;
  const centre = size / 2;
  const radius = size / 2 - 48;
  const minDb = options.minDb ?? -40;
  const parts = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`,
  );
  parts.push(`<rect width="${size}" height="${size}" fill="#ffffff"/>`);
  if (options.title) {
    parts.push(
      `<text x="${centre}" y="24" text-anchor="middle" font-family="sans-serif" font-size="15" fill="#222222">${escapeXml(options.title)}</text>`,
    );
  }
  for (const ringDb of [0, -10, -20, -30, minDb]) {
    const ringRadius = radius * (1 - ringDb / minDb) * -1 + radius;
    const normalised = radius * (1 + ringDb / Math.abs(minDb));
    void ringRadius;
    parts.push(
      `<circle cx="${centre}" cy="${centre}" r="${normalised.toFixed(2)}" fill="none" stroke="#dddddd"/>`,
    );
    parts.push(
      `<text x="${centre + 4}" y="${(centre - normalised + 12).toFixed(2)}" font-family="sans-serif" font-size="10" fill="#777777">${ringDb} dB</text>`,
    );
  }
  for (let spoke = 0; spoke < 12; spoke++) {
    const angle = (spoke / 12) * 2 * Math.PI;
    const x2 = centre + radius * Math.sin(angle);
    const y2 = centre - radius * Math.cos(angle);
    parts.push(
      `<line x1="${centre}" y1="${centre}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}" stroke="#eeeeee"/>`,
    );
    const labelX = centre + (radius + 18) * Math.sin(angle);
    const labelY = centre - (radius + 18) * Math.cos(angle) + 4;
    parts.push(
      `<text x="${labelX.toFixed(2)}" y="${labelY.toFixed(2)}" text-anchor="middle" font-family="sans-serif" font-size="10" fill="#777777">${spoke * 30}°</text>`,
    );
  }
  const pathPoints = polarPoints.map((point) => {
    const level = Math.max(point.levelDb, minDb);
    const pointRadius = radius * (1 + level / Math.abs(minDb));
    const x = centre + pointRadius * Math.sin(point.theta);
    const y = centre - pointRadius * Math.cos(point.theta);
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  });
  parts.push(
    `<polygon points="${pathPoints.join(" ")}" fill="rgba(43,108,176,0.18)" stroke="#2b6cb0" stroke-width="2"/>`,
  );
  parts.push("</svg>");
  return parts.join("\n");
}

export function svgRoomPlan(room, source, receiver, options = {}) {
  const width = options.width ?? 720;
  const margin = 48;
  const scale = (width - 2 * margin) / room.length;
  const planHeight = room.width * scale;
  const height = Math.round(planHeight + 2 * margin + 28);
  const toX = (x) => margin + x * scale;
  const toY = (y) => margin + (room.width - y) * scale;
  const parts = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
  );
  parts.push(`<rect width="${width}" height="${height}" fill="#ffffff"/>`);
  parts.push(
    `<text x="${width / 2}" y="26" text-anchor="middle" font-family="sans-serif" font-size="15" fill="#222222">${escapeXml(options.title ?? `Room plan ${room.length} x ${room.width} m`)}</text>`,
  );
  parts.push(
    `<rect x="${margin}" y="${margin}" width="${(room.length * scale).toFixed(2)}" height="${planHeight.toFixed(2)}" fill="#f7fafc" stroke="#2d3748" stroke-width="3"/>`,
  );
  for (let metre = 1; metre < room.length; metre++) {
    parts.push(
      `<line x1="${toX(metre).toFixed(2)}" y1="${margin}" x2="${toX(metre).toFixed(2)}" y2="${(margin + planHeight).toFixed(2)}" stroke="#e2e8f0"/>`,
    );
  }
  for (let metre = 1; metre < room.width; metre++) {
    parts.push(
      `<line x1="${margin}" y1="${toY(metre).toFixed(2)}" x2="${(width - margin).toFixed(2)}" y2="${toY(metre).toFixed(2)}" stroke="#e2e8f0"/>`,
    );
  }
  if (options.reflectionPaths) {
    for (const path of options.reflectionPaths) {
      const points = path.points
        .map((point) => `${toX(point.x).toFixed(2)},${toY(point.y).toFixed(2)}`)
        .join(" ");
      parts.push(
        `<polyline points="${points}" fill="none" stroke="#dd6b20" stroke-width="1.4" stroke-dasharray="5,4"/>`,
      );
    }
  }
  if (source) {
    parts.push(
      `<circle cx="${toX(source.x).toFixed(2)}" cy="${toY(source.y).toFixed(2)}" r="8" fill="#c53030"/>`,
    );
    parts.push(
      `<text x="${(toX(source.x) + 12).toFixed(2)}" y="${(toY(source.y) + 4).toFixed(2)}" font-family="sans-serif" font-size="12" fill="#c53030">source</text>`,
    );
  }
  if (receiver) {
    parts.push(
      `<circle cx="${toX(receiver.x).toFixed(2)}" cy="${toY(receiver.y).toFixed(2)}" r="8" fill="#276749"/>`,
    );
    parts.push(
      `<text x="${(toX(receiver.x) + 12).toFixed(2)}" y="${(toY(receiver.y) + 4).toFixed(2)}" font-family="sans-serif" font-size="12" fill="#276749">receiver</text>`,
    );
  }
  if (source && receiver) {
    parts.push(
      `<line x1="${toX(source.x).toFixed(2)}" y1="${toY(source.y).toFixed(2)}" x2="${toX(receiver.x).toFixed(2)}" y2="${toY(receiver.y).toFixed(2)}" stroke="#2b6cb0" stroke-width="1.6"/>`,
    );
  }
  parts.push(
    `<text x="${width / 2}" y="${height - 10}" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#333333">length [m] →</text>`,
  );
  parts.push("</svg>");
  return parts.join("\n");
}

export function svgModeChart(modes, options = {}) {
  const points = modes.map((mode, index) => ({
    x: mode.frequency,
    y: index + 1,
  }));
  return svgLineChart([{ label: "cumulative modes", points }], {
    title: options.title ?? "Cumulative room modes",
    xLabel: "frequency [Hz]",
    yLabel: "mode count",
    width: options.width,
    height: options.height,
  });
}

export function svgWaveform(signal, sampleRate, options = {}) {
  assertPositive(sampleRate, "sampleRate");
  const points = [];
  for (let i = 0; i < signal.length; i++) {
    points.push({ x: i / sampleRate, y: signal[i] });
  }
  return svgLineChart(
    [{ label: options.label ?? "waveform", points: decimatePoints(points, 900) }],
    {
      title: options.title ?? "Waveform",
      xLabel: "time [s]",
      yLabel: "amplitude",
      width: options.width,
      height: options.height,
    },
  );
}
