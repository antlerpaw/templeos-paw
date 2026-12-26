import { RGBAImage, clamp, clampByte } from "./image.js";
import { luminance } from "./color.js";
import { applyLut, buildLut } from "./adjust.js";

export function histogram(image, channel = "luminance") {
  const bins = new Uint32Array(256);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const p = image.getPixel(x, y);
      let v;
      if (channel === "r" || channel === "red") v = p.r;
      else if (channel === "g" || channel === "green") v = p.g;
      else if (channel === "b" || channel === "blue") v = p.b;
      else if (channel === "a" || channel === "alpha") v = p.a;
      else v = Math.round(luminance(p));
      bins[clampByte(v)]++;
    }
  }
  return bins;
}
export function allHistograms(image) {
  return {
    r: histogram(image, "r"),
    g: histogram(image, "g"),
    b: histogram(image, "b"),
    a: histogram(image, "a"),
    luminance: histogram(image, "luminance"),
  };
}
export function histogramStats(bins) {
  let total = 0;
  let sum = 0;
  let min = 255;
  let max = 0;
  let peakBin = 0;
  let peakCount = 0;
  for (let i = 0; i < 256; i++) {
    total += bins[i];
    sum += i * bins[i];
    if (bins[i] > 0) {
      if (i < min) min = i;
      if (i > max) max = i;
    }
    if (bins[i] > peakCount) {
      peakCount = bins[i];
      peakBin = i;
    }
  }
  const mean = total ? sum / total : 0;
  let variance = 0;
  let cumulative = 0;
  let median = 0;
  let medianFound = false;
  for (let i = 0; i < 256; i++) {
    variance += bins[i] * (i - mean) * (i - mean);
    cumulative += bins[i];
    if (!medianFound && cumulative >= total / 2) {
      median = i;
      medianFound = true;
    }
  }
  variance = total ? variance / total : 0;
  return {
    total, mean, median, min: total ? min : 0, max,
    stdDev: Math.sqrt(variance), variance, peakBin, peakCount,
    range: total ? max - min : 0,
  };
}
export function imageStats(image) {
  const hists = allHistograms(image);
  return {
    width: image.width,
    height: image.height,
    pixels: image.pixelCount,
    r: histogramStats(hists.r),
    g: histogramStats(hists.g),
    b: histogramStats(hists.b),
    a: histogramStats(hists.a),
    luminance: histogramStats(hists.luminance),
    averageColor: image.averageColor(),
  };
}
export function cumulativeHistogram(bins) {
  const cdf = new Float64Array(256);
  let running = 0;
  const total = bins.reduce((a, b) => a + b, 0) || 1;
  for (let i = 0; i < 256; i++) {
    running += bins[i];
    cdf[i] = running / total;
  }
  return cdf;
}
export function equalizeHistogram(image, perChannel = true) {
  const makeEqualizeLut = (bins) => {
    const cdf = cumulativeHistogram(bins);
    let cdfMin = 1;
    for (let i = 0; i < 256; i++) if (cdf[i] > 0 && cdf[i] < cdfMin) cdfMin = cdf[i];
    if (cdfMin >= 1) return buildLut((v) => v);
    return buildLut((v) => ((cdf[v] - cdfMin) / (1 - cdfMin)) * 255);
  };
  if (!perChannel) {
    const lut = makeEqualizeLut(histogram(image, "luminance"));
    return applyLut(image, lut);
  }
  return applyLut(
    image,
    makeEqualizeLut(histogram(image, "r")),
    makeEqualizeLut(histogram(image, "g")),
    makeEqualizeLut(histogram(image, "b")),
  );
}
export function autoLevels(image, clipPercent = 0.5) {
  const clip = clamp(clipPercent, 0, 25) / 100;
  const findBounds = (bins) => {
    const total = bins.reduce((a, b) => a + b, 0);
    const lowCount = total * clip;
    const highCount = total * (1 - clip);
    let cumulative = 0;
    let low = 0;
    let high = 255;
    for (let i = 0; i < 256; i++) {
      cumulative += bins[i];
      if (cumulative >= lowCount) { low = i; break; }
    }
    cumulative = 0;
    for (let i = 0; i < 256; i++) {
      cumulative += bins[i];
      if (cumulative >= highCount) { high = i; break; }
    }
    return [low, Math.max(low + 1, high)];
  };
  const makeLut = (channel) => {
    const [low, high] = findBounds(histogram(image, channel));
    return buildLut((v) => ((v - low) / (high - low)) * 255);
  };
  return applyLut(image, makeLut("r"), makeLut("g"), makeLut("b"));
}
export function autoContrast(image) {
  return autoLevels(image, 0);
}
export function autoWhiteBalance(image) {
  const avg = image.averageColor();
  const gray = (avg.r + avg.g + avg.b) / 3 || 1;
  const scaleR = gray / Math.max(1, avg.r);
  const scaleG = gray / Math.max(1, avg.g);
  const scaleB = gray / Math.max(1, avg.b);
  return applyLut(
    image,
    buildLut((v) => v * scaleR),
    buildLut((v) => v * scaleG),
    buildLut((v) => v * scaleB),
  );
}
export function stretchContrast(image, newMin = 0, newMax = 255) {
  const stats = histogramStats(histogram(image, "luminance"));
  if (stats.max === stats.min) return image.clone();
  const lut = buildLut((v) =>
    newMin + ((v - stats.min) / (stats.max - stats.min)) * (newMax - newMin));
  return applyLut(image, lut);
}
export function otsuThreshold(image) {
  const bins = histogram(image, "luminance");
  const total = image.pixelCount;
  let sumAll = 0;
  for (let i = 0; i < 256; i++) sumAll += i * bins[i];
  let sumBackground = 0;
  let weightBackground = 0;
  let maxVariance = -1;
  let thresholdValue = 0;
  for (let t = 0; t < 256; t++) {
    weightBackground += bins[t];
    if (weightBackground === 0) continue;
    const weightForeground = total - weightBackground;
    if (weightForeground === 0) break;
    sumBackground += t * bins[t];
    const meanBackground = sumBackground / weightBackground;
    const meanForeground = (sumAll - sumBackground) / weightForeground;
    const between = weightBackground * weightForeground *
      (meanBackground - meanForeground) * (meanBackground - meanForeground);
    if (between > maxVariance) {
      maxVariance = between;
      thresholdValue = t;
    }
  }
  return thresholdValue;
}
export function dominantColors(image, count = 5) {
  const buckets = new Map();
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const p = image.getPixel(x, y);
      if (p.a < 16) continue;
      const key = `${p.r >> 4},${p.g >> 4},${p.b >> 4}`;
      const entry = buckets.get(key) ?? { r: 0, g: 0, b: 0, count: 0 };
      entry.r += p.r;
      entry.g += p.g;
      entry.b += p.b;
      entry.count++;
      buckets.set(key, entry);
    }
  }
  return [...buckets.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, count)
    .map((e) => ({
      r: Math.round(e.r / e.count),
      g: Math.round(e.g / e.count),
      b: Math.round(e.b / e.count),
      a: 255,
      count: e.count,
      ratio: e.count / image.pixelCount,
    }));
}
export function uniqueColorCount(image) {
  const seen = new Set();
  for (let i = 0; i < image.data.length; i += 4) {
    seen.add((image.data[i] << 24) | (image.data[i + 1] << 16) |
      (image.data[i + 2] << 8) | image.data[i + 3]);
  }
  return seen.size;
}
export function entropy(image) {
  const bins = histogram(image, "luminance");
  const total = image.pixelCount;
  let result = 0;
  for (let i = 0; i < 256; i++) {
    if (bins[i] === 0) continue;
    const p = bins[i] / total;
    result -= p * Math.log2(p);
  }
  return result;
}
export function histogramImage(image, width = 256, height = 100, channel = "luminance") {
  const bins = histogram(image, channel);
  const maxCount = Math.max(...bins, 1);
  const out = new RGBAImage(width, height, { r: 255, g: 255, b: 255, a: 255 });
  const colors = {
    r: { r: 255, g: 0, b: 0, a: 255 },
    g: { r: 0, g: 180, b: 0, a: 255 },
    b: { r: 0, g: 0, b: 255, a: 255 },
  };
  const color = colors[channel] ?? { r: 40, g: 40, b: 40, a: 255 };
  for (let x = 0; x < width; x++) {
    const bin = Math.floor((x / width) * 256);
    const barHeight = Math.round((bins[bin] / maxCount) * (height - 1));
    for (let y = 0; y < barHeight; y++) out.setPixel(x, height - 1 - y, color);
  }
  return out;
}
export function isMostlyTransparent(image, ratioThreshold = 0.9) {
  let transparent = 0;
  for (let i = 3; i < image.data.length; i += 4) {
    if (image.data[i] === 0) transparent++;
  }
  return transparent / image.pixelCount >= ratioThreshold;
}
export function alphaCoverage(image) {
  let sum = 0;
  for (let i = 3; i < image.data.length; i += 4) sum += image.data[i] / 255;
  return sum / image.pixelCount;
}
