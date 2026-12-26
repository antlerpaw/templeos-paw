import { attentionRollout, clsAttentionMap, normalizeHeatmap, upsampleHeatmap, averageHeads, attentionEntropy } from "./attention.mjs";
import { cloneImage, makeImage, setPixel, getPixel } from "./image.mjs";
import { clamp } from "./rng.mjs";

export function rolloutHeatmap(model, img, opts = {}) {
  const attentions = model.getAttentionMaps(img);
  const rollout = attentionRollout(attentions, { discardRatio: opts.discardRatio ?? 0 });
  const grid = model.gridSize;
  const map = clsAttentionMap(rollout, grid, grid);
  const normalized = normalizeHeatmap(map);
  const upsampled = upsampleHeatmap(normalized, img.h, img.w);
  return { rollout, patchMap: normalized, heatmap: upsampled, attentions };
}
export function lastLayerClsAttention(model, img) {
  const attentions = model.getAttentionMaps(img);
  const last = attentions[attentions.length - 1];
  const avg = averageHeads(last);
  const grid = model.gridSize;
  const map = { data: avg.data.subarray(1, 1 + grid * grid), h: grid, w: grid };
  return normalizeHeatmap({ data: Float64Array.from(map.data), h: grid, w: grid });
}
export function heatmapToAscii(heatmap, chars = " .:-=+*#%@") {
  const lines = [];
  for (let y = 0; y < heatmap.h; y++) {
    let line = "";
    for (let x = 0; x < heatmap.w; x++) {
      const v = clamp(heatmap.data[y * heatmap.w + x], 0, 1);
      line += chars[Math.min(chars.length - 1, Math.floor(v * chars.length))];
    }
    lines.push(line);
  }
  return lines.join("\n");
}
export function colormapJet(t) {
  const v = clamp(t, 0, 1);
  const r = clamp(1.5 - Math.abs(4 * v - 3), 0, 1);
  const g = clamp(1.5 - Math.abs(4 * v - 2), 0, 1);
  const b = clamp(1.5 - Math.abs(4 * v - 1), 0, 1);
  return [r, g, b];
}
export function colormapViridisLite(t) {
  const stops = [
    [0.267, 0.005, 0.329],
    [0.283, 0.141, 0.458],
    [0.254, 0.265, 0.53],
    [0.207, 0.372, 0.553],
    [0.164, 0.471, 0.558],
    [0.128, 0.567, 0.551],
    [0.135, 0.659, 0.518],
    [0.267, 0.749, 0.441],
    [0.478, 0.821, 0.318],
    [0.741, 0.873, 0.15],
    [0.993, 0.906, 0.144],
  ];
  const v = clamp(t, 0, 1) * (stops.length - 1);
  const lo = Math.floor(v);
  const hi = Math.min(stops.length - 1, lo + 1);
  const frac = v - lo;
  return stops[lo].map((c, i) => c + (stops[hi][i] - c) * frac);
}
export function heatmapToRGB(heatmap, colormap = colormapJet) {
  const img = makeImage(heatmap.h, heatmap.w, 3);
  for (let y = 0; y < heatmap.h; y++)
    for (let x = 0; x < heatmap.w; x++) {
      const [r, g, b] = colormap(heatmap.data[y * heatmap.w + x]);
      setPixel(img, y, x, 0, r);
      setPixel(img, y, x, 1, g);
      setPixel(img, y, x, 2, b);
    }
  return img;
}
export function overlayHeatmap(img, heatmap, alpha = 0.5) {
  const heatRGB = heatmapToRGB(heatmap);
  const out = makeImage(img.h, img.w, 3);
  out.label = img.label;
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++)
      for (let ch = 0; ch < 3; ch++) {
        const base = getPixel(img, y, x, Math.min(ch, img.c - 1));
        const heat = getPixel(heatRGB, y, x, ch);
        setPixel(out, y, x, ch, clamp((1 - alpha) * base + alpha * heat, 0, 1));
      }
  return out;
}
export function heatmapToSVG(heatmap, opts = {}) {
  const cell = opts.cellSize ?? 20;
  const width = heatmap.w * cell;
  const height = heatmap.h * cell;
  const rects = [];
  for (let y = 0; y < heatmap.h; y++)
    for (let x = 0; x < heatmap.w; x++) {
      const [r, g, b] = colormapViridisLite(heatmap.data[y * heatmap.w + x]);
      const fill = `rgb(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)})`;
      rects.push(`<rect x="${x * cell}" y="${y * cell}" width="${cell}" height="${cell}" fill="${fill}"/>`);
    }
  const title = opts.title ? `<title>${opts.title}</title>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${title}${rects.join("")}</svg>`;
}
export function attentionMatrixToSVG(weights, rows, cols, opts = {}) {
  return heatmapToSVG(normalizeHeatmap({ data: Float64Array.from(weights), h: rows, w: cols }), opts);
}
export function occlusionSensitivity(model, img, opts = {}) {
  const patchSize = opts.patchSize ?? model.patchSize ?? 4;
  const targetClass = opts.targetClass ?? model.predict(img);
  const baseProb = model.predictProba(img)[targetClass];
  const gridH = Math.ceil(img.h / patchSize);
  const gridW = Math.ceil(img.w / patchSize);
  const map = new Float64Array(gridH * gridW);
  for (let gy = 0; gy < gridH; gy++) {
    for (let gx = 0; gx < gridW; gx++) {
      const occluded = cloneImage(img);
      for (let y = gy * patchSize; y < Math.min(img.h, (gy + 1) * patchSize); y++)
        for (let x = gx * patchSize; x < Math.min(img.w, (gx + 1) * patchSize); x++)
          for (let ch = 0; ch < img.c; ch++) setPixel(occluded, y, x, ch, opts.fill ?? 0);
      const prob = model.predictProba(occluded)[targetClass];
      map[gy * gridW + gx] = baseProb - prob;
    }
  }
  return { data: map, h: gridH, w: gridW, baseProb, targetClass };
}
export function patchImportanceRanking(heatmap) {
  const entries = [];
  for (let y = 0; y < heatmap.h; y++)
    for (let x = 0; x < heatmap.w; x++) {
      entries.push({ y, x, value: heatmap.data[y * heatmap.w + x] });
    }
  entries.sort((a, b) => b.value - a.value);
  return entries;
}
export function attentionSummary(model, img) {
  const attentions = model.getAttentionMaps(img);
  const layers = attentions.map((headWeights, layerIdx) => {
    const avg = averageHeads(headWeights);
    const entropies = attentionEntropy(avg.data, avg.rows, avg.cols);
    const clsEntropy = entropies[0];
    const meanEntropy = entropies.reduce((a, b) => a + b, 0) / entropies.length;
    let clsSelf = avg.data[0];
    let maxClsPatch = 0;
    let maxClsPatchIdx = -1;
    for (let j = 1; j < avg.cols; j++) {
      if (avg.data[j] > maxClsPatch) {
        maxClsPatch = avg.data[j];
        maxClsPatchIdx = j - 1;
      }
    }
    return { layer: layerIdx, clsEntropy, meanEntropy, clsSelf, maxClsPatch, maxClsPatchIdx };
  });
  const { patchMap } = rolloutHeatmap(model, img);
  return { layers, rolloutPatchMap: patchMap, ranking: patchImportanceRanking(patchMap) };
}
export function embeddingPCA2D(embeddings) {
  const n = embeddings.length;
  const dim = embeddings[0].length;
  const mean = new Array(dim).fill(0);
  for (const e of embeddings) for (let j = 0; j < dim; j++) mean[j] += e[j] / n;
  const centered = embeddings.map((e) => e.map((v, j) => v - mean[j]));
  const powerIterate = (deflateVector = null) => {
    let vec = new Array(dim).fill(0).map((_, i) => Math.sin(i + 1));
    for (let iter = 0; iter < 100; iter++) {
      const projected = centered.map((row) => row.reduce((s, v, j) => s + v * vec[j], 0));
      const next = new Array(dim).fill(0);
      for (let i = 0; i < n; i++)
        for (let j = 0; j < dim; j++) next[j] += centered[i][j] * projected[i];
      if (deflateVector) {
        const dot = next.reduce((s, v, j) => s + v * deflateVector[j], 0);
        for (let j = 0; j < dim; j++) next[j] -= dot * deflateVector[j];
      }
      const norm = Math.sqrt(next.reduce((s, v) => s + v * v, 0)) || 1;
      vec = next.map((v) => v / norm);
    }
    return vec;
  };
  const pc1 = powerIterate();
  const pc2 = powerIterate(pc1);
  return centered.map((row) => [
    row.reduce((s, v, j) => s + v * pc1[j], 0),
    row.reduce((s, v, j) => s + v * pc2[j], 0),
  ]);
}
export function lossCurveAscii(history, key = "trainLoss", width = 40, height = 10) {
  const values = history.map((r) => r[key]).filter((v) => v !== undefined);
  if (!values.length) return "";
  const mn = Math.min(...values);
  const mx = Math.max(...values);
  const range = mx - mn || 1;
  const grid = Array.from({ length: height }, () => new Array(width).fill(" "));
  values.forEach((v, i) => {
    const x = values.length === 1 ? 0 : Math.floor((i / (values.length - 1)) * (width - 1));
    const y = height - 1 - Math.floor(((v - mn) / range) * (height - 1));
    grid[y][x] = "*";
  });
  return grid.map((row) => row.join("")).join("\n");
}
export function predictionExplanation(model, img, classNames = null) {
  const probs = model.predictProba(img);
  const ranked = probs
    .map((p, i) => ({ class: i, name: classNames ? classNames[i] : String(i), prob: p }))
    .sort((a, b) => b.prob - a.prob);
  const { patchMap } = rolloutHeatmap(model, img);
  const topPatches = patchImportanceRanking(patchMap).slice(0, 3);
  return {
    prediction: ranked[0].class,
    confidence: ranked[0].prob,
    ranked,
    topPatches,
    heatmapAscii: heatmapToAscii(patchMap),
  };
}
