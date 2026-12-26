import { Vec3 } from './vec.mjs';
import { HDRImage, imageToPPM } from './image.mjs';
import { Integrator, traceNormal, traceDepth, traceAlbedo, ambientOcclusion } from './integrator.mjs';
import { RNG, pixelRNG } from './rng.mjs';
import { stratifiedGrid } from './sampling.mjs';
export const DEFAULT_RENDER = {
  width: 320, height: 180, samplesPerPixel: 16, maxDepth: 12, seed: 1337,
  stratified: false, adaptive: false, adaptiveThreshold: 0.01, minSamples: 4,
  mode: 'path', tileSize: 32, progress: null, directLightSampling: true,
  russianRoulette: true, clampRadiance: 0,
};
export function render(scene, camera, opts = {}) {
  const o = { ...DEFAULT_RENDER, ...(scene.settings || {}), ...opts };
  const width = o.width, height = o.height;
  if (camera.setAspectRatio) camera.setAspectRatio(width / height);
  const image = new HDRImage(width, height);
  const integrator = new Integrator({
    maxDepth: o.maxDepth, directLightSampling: o.directLightSampling,
    russianRoulette: o.russianRoulette, clampRadiance: o.clampRadiance,
  });
  const start = performance.now();
  const tiles = [];
  for (let ty = 0; ty < height; ty += o.tileSize) for (let tx = 0; tx < width; tx += o.tileSize) {
    tiles.push({ x: tx, y: ty, w: Math.min(o.tileSize, width - tx), h: Math.min(o.tileSize, height - ty) });
  }
  let tilesDone = 0;
  for (const tile of tiles) {
    for (let y = tile.y; y < tile.y + tile.h; y++) {
      for (let x = tile.x; x < tile.x + tile.w; x++) {
        const color = renderPixel(scene, camera, integrator, x, y, width, height, o);
        image.set(x, y, color);
        image.samples[y * width + x] = o.samplesPerPixel;
      }
    }
    tilesDone++;
    if (o.progress) o.progress({ tilesDone, tilesTotal: tiles.length, fraction: tilesDone / tiles.length, elapsedMs: performance.now() - start });
  }
  const elapsedMs = performance.now() - start;
  return {
    image, width, height, elapsedMs,
    stats: { ...integrator.stats, raysPerSecond: integrator.stats.rays / Math.max(elapsedMs / 1000, 1e-9), samplesPerPixel: o.samplesPerPixel },
    integrator,
  };
}
export function renderPixel(scene, camera, integrator, x, y, width, height, o) {
  const spp = o.samplesPerPixel;
  let sum = Vec3.zero(), sumSq = 0, taken = 0;
  const strata = o.stratified ? stratifiedGrid(Math.ceil(Math.sqrt(spp)), Math.ceil(Math.sqrt(spp)), pixelRNG(x, y, 999, o.seed)) : null;
  for (let s = 0; s < spp; s++) {
    const rng = pixelRNG(x, y, s, o.seed);
    let ray;
    if (strata && s < strata.length) {
      ray = camera.getRay((x + strata[s].x) / width, 1 - (y + strata[s].y) / height, rng);
    } else {
      ray = camera.getRayForPixel(x, y, width, height, rng);
    }
    let sample;
    switch (o.mode) {
      case 'normal': sample = traceNormal(ray, scene); break;
      case 'depth': sample = traceDepth(ray, scene, o.depthNear ?? 0.1, o.depthFar ?? 20); break;
      case 'albedo': sample = traceAlbedo(ray, scene); break;
      case 'ao': sample = ambientOcclusion(ray, scene, rng, o.aoSamples ?? 16); break;
      default: sample = integrator.li(ray, scene, rng);
    }
    sum = sum.add(sample);
    sumSq += sample.luminance() ** 2;
    taken++;
    if (o.adaptive && taken >= o.minSamples && taken < spp) {
      const mean = sum.luminance() / taken;
      const variance = Math.max(0, sumSq / taken - mean * mean);
      const stdErr = Math.sqrt(variance / taken);
      if (stdErr < o.adaptiveThreshold * Math.max(mean, 0.01)) break;
    }
  }
  return sum.div(taken);
}
export function renderToPPM(scene, camera, opts = {}) {
  const result = render(scene, camera, opts);
  const ppm = imageToPPM(result.image, { operator: opts.toneMapper || 'aces', exposure: opts.exposure ?? 1, binary: opts.binaryPPM ?? false });
  return { ...result, ppm };
}
export function progressiveRender(scene, camera, opts = {}, onFrame = null) {
  const passes = opts.passes || [1, 4, 16, 64];
  let last = null;
  for (const spp of passes) {
    last = render(scene, camera, { ...opts, samplesPerPixel: spp });
    if (onFrame) onFrame({ spp, image: last.image, stats: last.stats, elapsedMs: last.elapsedMs });
  }
  return last;
}
export function renderRegion(scene, camera, region, opts = {}) {
  const o = { ...DEFAULT_RENDER, ...opts };
  const integrator = new Integrator({ maxDepth: o.maxDepth });
  const image = new HDRImage(region.width, region.height);
  for (let y = 0; y < region.height; y++) for (let x = 0; x < region.width; x++) {
    image.set(x, y, renderPixel(scene, camera, integrator, region.x + x, region.y + y, o.width, o.height, o));
  }
  return { image, stats: integrator.stats };
}
export function estimateRenderCost(width, height, spp, maxDepth) {
  const rays = width * height * spp;
  return { primaryRays: rays, estimatedTotalRays: rays * Math.min(maxDepth, 6), pixels: width * height };
}
export function convergenceSeries(scene, camera, opts = {}) {
  const sppList = opts.sppList || [1, 2, 4, 8, 16, 32];
  const reference = render(scene, camera, { ...opts, samplesPerPixel: Math.max(...sppList) * 4 });
  const rows = [];
  for (const spp of sppList) {
    const result = render(scene, camera, { ...opts, samplesPerPixel: spp });
    let mse = 0;
    const n = result.image.data.length;
    for (let i = 0; i < n; i++) { const d = result.image.data[i] - reference.image.data[i]; mse += d * d; }
    mse /= n;
    rows.push({ spp, mse, rmse: Math.sqrt(mse), elapsedMs: result.elapsedMs, rays: result.stats.rays });
  }
  return { referenceSpp: Math.max(...sppList) * 4, rows };
}
export function benchmarkRender(scene, camera, opts = {}, runs = 3) {
  const times = [];
  let last = null;
  for (let i = 0; i < runs; i++) {
    last = render(scene, camera, opts);
    times.push(last.elapsedMs);
  }
  times.sort((a, b) => a - b);
  return {
    runs, medianMs: times[Math.floor(times.length / 2)],
    minMs: times[0], maxMs: times[times.length - 1],
    meanMs: times.reduce((a, b) => a + b, 0) / times.length,
    raysPerSecond: last.stats.raysPerSecond, image: last.image,
  };
}
export function pixelVarianceMap(scene, camera, opts = {}) {
  const o = { ...DEFAULT_RENDER, ...opts };
  const integrator = new Integrator({ maxDepth: o.maxDepth });
  const image = new HDRImage(o.width, o.height);
  for (let y = 0; y < o.height; y++) for (let x = 0; x < o.width; x++) {
    const samples = [];
    for (let s = 0; s < o.samplesPerPixel; s++) {
      const rng = pixelRNG(x, y, s, o.seed);
      const ray = camera.getRayForPixel(x, y, o.width, o.height, rng);
      samples.push(integrator.li(ray, scene, rng).luminance());
    }
    const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
    const variance = samples.reduce((a, b) => a + (b - mean) ** 2, 0) / samples.length;
    image.set(x, y, new Vec3(variance, variance, variance));
  }
  return image;
}
