import { Framebuffer, checkColorIndex } from "./framebuffer.mjs";
import { bayerThreshold, luminance } from "./palette.mjs";
function regionOf(fb, options = {}) {
  const x = Math.max(0, Math.floor(options.x ?? 0));
  const y = Math.max(0, Math.floor(options.y ?? 0));
  const width = Math.min(fb.width - x, Math.floor(options.width ?? fb.width - x));
  const height = Math.min(fb.height - y, Math.floor(options.height ?? fb.height - y));
  return { x, y, width: Math.max(0, width), height: Math.max(0, height) };
}
function snapshotRgb(fb, palette = fb.palette) {
  const data = new Float32Array(fb.width * fb.height * 3);
  for (let i = 0; i < fb.pixels.length; i++) {
    const [r, g, b] = palette.colors[fb.pixels[i]];
    data[i * 3] = r;
    data[i * 3 + 1] = g;
    data[i * 3 + 2] = b;
  }
  return data;
}
function writeRgb(fb, data, palette = fb.palette, allowed = null) {
  let changed = 0;
  for (let i = 0; i < fb.pixels.length; i++) {
    const next = palette.nearest([data[i * 3], data[i * 3 + 1], data[i * 3 + 2]], allowed);
    if (next !== fb.pixels[i]) changed++;
    fb.pixels[i] = next;
  }
  fb.dirty = { x: 0, y: 0, width: fb.width, height: fb.height };
  return changed;
}
export function invert(fb, options = {}) {
  const region = regionOf(fb, options);
  let changed = 0;
  for (let y = region.y; y < region.y + region.height; y++) {
    for (let x = region.x; x < region.x + region.width; x++) {
      const idx = fb.index(x, y);
      fb.pixels[idx] = 15 - fb.pixels[idx];
      changed++;
    }
  }
  fb.markDirty(region.x, region.y, region.width, region.height);
  return changed;
}
export function grayscale(fb, options = {}) {
  const palette = options.palette ?? fb.palette;
  const grayPalette = palette.grayscaled();
  const data = snapshotRgb(fb, palette);
  for (let i = 0; i < fb.pixels.length; i++) {
    const value = luminance([data[i * 3], data[i * 3 + 1], data[i * 3 + 2]]);
    data[i * 3] = value;
    data[i * 3 + 1] = value;
    data[i * 3 + 2] = value;
  }
  return writeRgb(fb, data, grayPalette);
}
export function threshold(fb, level = 128, dark = 0, light = 15, options = {}) {
  checkColorIndex(dark);
  checkColorIndex(light);
  const palette = options.palette ?? fb.palette;
  const region = regionOf(fb, options);
  let changed = 0;
  for (let y = region.y; y < region.y + region.height; y++) {
    for (let x = region.x; x < region.x + region.width; x++) {
      const idx = fb.index(x, y);
      const value = luminance(palette.colors[fb.pixels[idx]]);
      const next = value >= level ? light : dark;
      if (next !== fb.pixels[idx]) changed++;
      fb.pixels[idx] = next;
    }
  }
  fb.markDirty(region.x, region.y, region.width, region.height);
  return changed;
}
export function posterize(fb, levels = 4, options = {}) {
  if (!Number.isInteger(levels) || levels < 2) throw new RangeError("posterize levels must be at least 2");
  const palette = options.palette ?? fb.palette;
  const sorted = palette.sortedByLuminance();
  const chosen = [];
  for (let i = 0; i < levels; i++) {
    chosen.push(sorted[Math.round((i / (levels - 1)) * (sorted.length - 1))]);
  }
  const data = snapshotRgb(fb, palette);
  return writeRgb(fb, data, palette, [...new Set(chosen)]);
}
export function orderedDither(fb, options = {}) {
  const palette = options.palette ?? fb.palette;
  const matrixSize = options.matrixSize ?? 4;
  const strength = options.strength ?? 64;
  const region = regionOf(fb, options);
  const source = new Uint8Array(fb.pixels);
  let changed = 0;
  for (let y = region.y; y < region.y + region.height; y++) {
    for (let x = region.x; x < region.x + region.width; x++) {
      const idx = fb.index(x, y);
      const [r, g, b] = palette.colors[source[idx]];
      const offset = (bayerThreshold(x, y, matrixSize) - 0.5) * strength;
      const next = palette.nearest([r + offset, g + offset, b + offset], options.allowed ?? null);
      if (next !== fb.pixels[idx]) changed++;
      fb.pixels[idx] = next;
    }
  }
  fb.markDirty(region.x, region.y, region.width, region.height);
  return changed;
}
export function ditherToTwoColors(fb, dark = 0, light = 15, options = {}) {
  checkColorIndex(dark);
  checkColorIndex(light);
  const palette = options.palette ?? fb.palette;
  const matrixSize = options.matrixSize ?? 4;
  const region = regionOf(fb, options);
  const source = new Uint8Array(fb.pixels);
  let changed = 0;
  for (let y = region.y; y < region.y + region.height; y++) {
    for (let x = region.x; x < region.x + region.width; x++) {
      const idx = fb.index(x, y);
      const value = luminance(palette.colors[source[idx]]) / 255;
      const next = value > bayerThreshold(x, y, matrixSize) ? light : dark;
      if (next !== fb.pixels[idx]) changed++;
      fb.pixels[idx] = next;
    }
  }
  fb.markDirty(region.x, region.y, region.width, region.height);
  return changed;
}
export function floydSteinberg(fb, options = {}) {
  const palette = options.palette ?? fb.palette;
  const allowed = options.allowed ?? null;
  const data = snapshotRgb(fb, palette);
  const width = fb.width;
  const height = fb.height;
  const distribute = (x, y, errR, errG, errB, factor) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const idx = (y * width + x) * 3;
    data[idx] += errR * factor;
    data[idx + 1] += errG * factor;
    data[idx + 2] += errB * factor;
  };
  let changed = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixelIndex = y * width + x;
      const offset = pixelIndex * 3;
      const oldR = data[offset];
      const oldG = data[offset + 1];
      const oldB = data[offset + 2];
      const next = palette.nearest([oldR, oldG, oldB], allowed);
      if (next !== fb.pixels[pixelIndex]) changed++;
      fb.pixels[pixelIndex] = next;
      const [newR, newG, newB] = palette.colors[next];
      const errR = oldR - newR;
      const errG = oldG - newG;
      const errB = oldB - newB;
      distribute(x + 1, y, errR, errG, errB, 7 / 16);
      distribute(x - 1, y + 1, errR, errG, errB, 3 / 16);
      distribute(x, y + 1, errR, errG, errB, 5 / 16);
      distribute(x + 1, y + 1, errR, errG, errB, 1 / 16);
    }
  }
  fb.dirty = { x: 0, y: 0, width: fb.width, height: fb.height };
  return changed;
}
export function atkinsonDither(fb, options = {}) {
  const palette = options.palette ?? fb.palette;
  const data = snapshotRgb(fb, palette);
  const width = fb.width;
  const height = fb.height;
  const offsets = [[1, 0], [2, 0], [-1, 1], [0, 1], [1, 1], [0, 2]];
  let changed = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixelIndex = y * width + x;
      const offset = pixelIndex * 3;
      const next = palette.nearest([data[offset], data[offset + 1], data[offset + 2]], options.allowed ?? null);
      if (next !== fb.pixels[pixelIndex]) changed++;
      fb.pixels[pixelIndex] = next;
      const [newR, newG, newB] = palette.colors[next];
      const err = [(data[offset] - newR) / 8, (data[offset + 1] - newG) / 8, (data[offset + 2] - newB) / 8];
      for (const [ox, oy] of offsets) {
        const nx = x + ox;
        const ny = y + oy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const target = (ny * width + nx) * 3;
        data[target] += err[0];
        data[target + 1] += err[1];
        data[target + 2] += err[2];
      }
    }
  }
  fb.dirty = { x: 0, y: 0, width: fb.width, height: fb.height };
  return changed;
}
export function convolution(fb, kernel, options = {}) {
  const size = Math.sqrt(kernel.length);
  if (!Number.isInteger(size) || size % 2 === 0) throw new RangeError("kernel must be an odd square");
  const palette = options.palette ?? fb.palette;
  const source = snapshotRgb(fb, palette);
  const output = new Float32Array(source.length);
  const radius = Math.floor(size / 2);
  const divisor = options.divisor ?? kernel.reduce((sum, v) => sum + v, 0) ?? 1;
  const safeDivisor = divisor === 0 ? 1 : divisor;
  const bias = options.bias ?? 0;
  for (let y = 0; y < fb.height; y++) {
    for (let x = 0; x < fb.width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let ky = -radius; ky <= radius; ky++) {
        for (let kx = -radius; kx <= radius; kx++) {
          const sx = Math.max(0, Math.min(fb.width - 1, x + kx));
          const sy = Math.max(0, Math.min(fb.height - 1, y + ky));
          const weight = kernel[(ky + radius) * size + (kx + radius)];
          const offset = (sy * fb.width + sx) * 3;
          r += source[offset] * weight;
          g += source[offset + 1] * weight;
          b += source[offset + 2] * weight;
        }
      }
      const target = (y * fb.width + x) * 3;
      output[target] = r / safeDivisor + bias;
      output[target + 1] = g / safeDivisor + bias;
      output[target + 2] = b / safeDivisor + bias;
    }
  }
  return writeRgb(fb, output, palette, options.allowed ?? null);
}
export function boxBlur(fb, radius = 1, options = {}) {
  const r = Math.max(1, Math.floor(radius));
  const size = r * 2 + 1;
  const kernel = new Array(size * size).fill(1);
  return convolution(fb, kernel, { ...options, divisor: size * size });
}
export function gaussianBlur(fb, options = {}) {
  return convolution(fb, [1, 2, 1, 2, 4, 2, 1, 2, 1], { ...options, divisor: 16 });
}
export function sharpen(fb, amount = 1, options = {}) {
  const center = 1 + 4 * amount;
  return convolution(fb, [0, -amount, 0, -amount, center, -amount, 0, -amount, 0], { ...options, divisor: 1 });
}
export function emboss(fb, options = {}) {
  return convolution(fb, [-2, -1, 0, -1, 1, 1, 0, 1, 2], { ...options, divisor: 1, bias: 128 });
}
export function edgeDetect(fb, options = {}) {
  const palette = options.palette ?? fb.palette;
  const edgeColor = checkColorIndex(options.edgeColor ?? 15);
  const background = checkColorIndex(options.background ?? 0);
  const thresholdValue = options.threshold ?? 90;
  const source = snapshotRgb(fb, palette);
  const gray = new Float32Array(fb.width * fb.height);
  for (let i = 0; i < gray.length; i++) {
    gray[i] = luminance([source[i * 3], source[i * 3 + 1], source[i * 3 + 2]]);
  }
  const sobelX = [-1, 0, 1, -2, 0, 2, -1, 0, 1];
  const sobelY = [-1, -2, -1, 0, 0, 0, 1, 2, 1];
  let edges = 0;
  for (let y = 0; y < fb.height; y++) {
    for (let x = 0; x < fb.width; x++) {
      let gx = 0;
      let gy = 0;
      for (let ky = -1; ky <= 1; ky++) {
        for (let kx = -1; kx <= 1; kx++) {
          const sx = Math.max(0, Math.min(fb.width - 1, x + kx));
          const sy = Math.max(0, Math.min(fb.height - 1, y + ky));
          const value = gray[sy * fb.width + sx];
          const kernelIndex = (ky + 1) * 3 + (kx + 1);
          gx += value * sobelX[kernelIndex];
          gy += value * sobelY[kernelIndex];
        }
      }
      const magnitude = Math.hypot(gx, gy);
      const isEdge = magnitude >= thresholdValue;
      fb.pixels[fb.index(x, y)] = isEdge ? edgeColor : background;
      if (isEdge) edges++;
    }
  }
  fb.dirty = { x: 0, y: 0, width: fb.width, height: fb.height };
  return edges;
}
export function outlineEdges(fb, edgeColor = 0, thresholdValue = 120, options = {}) {
  const copy = fb.copy();
  const edges = edgeDetect(copy, { ...options, edgeColor: 15, background: 0, threshold: thresholdValue });
  let drawn = 0;
  for (let i = 0; i < fb.pixels.length; i++) {
    if (copy.pixels[i] === 15) {
      fb.pixels[i] = checkColorIndex(edgeColor);
      drawn++;
    }
  }
  fb.dirty = { x: 0, y: 0, width: fb.width, height: fb.height };
  return { edges, drawn };
}
export function pixelate(fb, blockSize = 4, options = {}) {
  const block = Math.max(1, Math.floor(blockSize));
  const region = regionOf(fb, options);
  const source = new Uint8Array(fb.pixels);
  let changed = 0;
  for (let by = region.y; by < region.y + region.height; by += block) {
    for (let bx = region.x; bx < region.x + region.width; bx += block) {
      const counts = new Array(16).fill(0);
      for (let y = by; y < Math.min(fb.height, by + block); y++) {
        for (let x = bx; x < Math.min(fb.width, bx + block); x++) counts[source[fb.index(x, y)]]++;
      }
      let dominant = 0;
      for (let i = 1; i < 16; i++) if (counts[i] > counts[dominant]) dominant = i;
      for (let y = by; y < Math.min(fb.height, by + block); y++) {
        for (let x = bx; x < Math.min(fb.width, bx + block); x++) {
          const idx = fb.index(x, y);
          if (fb.pixels[idx] !== dominant) changed++;
          fb.pixels[idx] = dominant;
        }
      }
    }
  }
  fb.markDirty(region.x, region.y, region.width, region.height);
  return changed;
}
export function scanlines(fb, darkColor = 0, every = 2, offset = 0) {
  checkColorIndex(darkColor);
  let changed = 0;
  for (let y = 0; y < fb.height; y++) {
    if ((y + offset) % every !== every - 1) continue;
    changed += fb.hLine(0, y, fb.width, darkColor);
  }
  return changed;
}
export function vignette(fb, options = {}) {
  const palette = options.palette ?? fb.palette;
  const strength = options.strength ?? 0.75;
  const data = snapshotRgb(fb, palette);
  const centerX = fb.width / 2;
  const centerY = fb.height / 2;
  const maxDist = Math.hypot(centerX, centerY);
  for (let y = 0; y < fb.height; y++) {
    for (let x = 0; x < fb.width; x++) {
      const dist = Math.hypot(x - centerX, y - centerY) / maxDist;
      const factor = Math.max(0, 1 - strength * dist * dist);
      const offset = (y * fb.width + x) * 3;
      data[offset] *= factor;
      data[offset + 1] *= factor;
      data[offset + 2] *= factor;
    }
  }
  return writeRgb(fb, data, palette);
}
export function brightnessContrast(fb, brightness = 0, contrast = 1, options = {}) {
  const palette = options.palette ?? fb.palette;
  const data = snapshotRgb(fb, palette);
  for (let i = 0; i < data.length; i++) {
    data[i] = (data[i] - 128) * contrast + 128 + brightness;
  }
  return writeRgb(fb, data, palette);
}
export function hueRotate(fb, degrees, options = {}) {
  const palette = options.palette ?? fb.palette;
  const rotated = palette.hueShifted(degrees);
  const table = palette.remapTableTo(rotated);
  return fb.mapColors(table);
}
export function channelShift(fb, dx = 2, dy = 0) {
  const source = new Uint8Array(fb.pixels);
  let changed = 0;
  for (let y = 0; y < fb.height; y++) {
    for (let x = 0; x < fb.width; x++) {
      const sx = Math.max(0, Math.min(fb.width - 1, x - dx));
      const sy = Math.max(0, Math.min(fb.height - 1, y - dy));
      const shifted = source[sy * fb.width + sx];
      const current = fb.pixels[fb.index(x, y)];
      const mixed = fb.palette.nearest([
        fb.palette.colors[shifted][0],
        fb.palette.colors[current][1],
        fb.palette.colors[current][2],
      ]);
      if (mixed !== current) changed++;
      fb.pixels[fb.index(x, y)] = mixed;
    }
  }
  fb.dirty = { x: 0, y: 0, width: fb.width, height: fb.height };
  return changed;
}
export function waveDistort(fb, amplitude = 4, wavelength = 48, phase = 0) {
  const source = new Uint8Array(fb.pixels);
  for (let y = 0; y < fb.height; y++) {
    const shift = Math.round(Math.sin((y / wavelength) * Math.PI * 2 + phase) * amplitude);
    for (let x = 0; x < fb.width; x++) {
      const sx = ((x - shift) % fb.width + fb.width) % fb.width;
      fb.pixels[fb.index(x, y)] = source[y * fb.width + sx];
    }
  }
  fb.dirty = { x: 0, y: 0, width: fb.width, height: fb.height };
  return fb;
}
export function kaleidoscope(fb) {
  const halfWidth = Math.floor(fb.width / 2);
  const halfHeight = Math.floor(fb.height / 2);
  for (let y = 0; y < halfHeight; y++) {
    for (let x = 0; x < halfWidth; x++) {
      const color = fb.pixels[fb.index(x, y)];
      fb.pixels[fb.index(fb.width - 1 - x, y)] = color;
      fb.pixels[fb.index(x, fb.height - 1 - y)] = color;
      fb.pixels[fb.index(fb.width - 1 - x, fb.height - 1 - y)] = color;
    }
  }
  fb.dirty = { x: 0, y: 0, width: fb.width, height: fb.height };
  return fb;
}
export function addNoise(fb, amount = 0.08, random = Math.random, colors = [0, 15]) {
  let changed = 0;
  for (let i = 0; i < fb.pixels.length; i++) {
    if (random() < amount) {
      fb.pixels[i] = checkColorIndex(colors[Math.floor(random() * colors.length)]);
      changed++;
    }
  }
  fb.dirty = { x: 0, y: 0, width: fb.width, height: fb.height };
  return changed;
}
export function paletteCycleEffect(fb, palette, start, end, steps = 1) {
  palette.cycle(start, end, steps);
  fb.palette = palette;
  fb.dirty = { x: 0, y: 0, width: fb.width, height: fb.height };
  return palette;
}
export function applyPalette(fb, palette) {
  const table = fb.palette.remapTableTo(palette);
  fb.palette = palette.clone();
  return fb.mapColors(table);
}
export function blendFramebuffers(a, b, t, palette = a.palette) {
  if (a.width !== b.width || a.height !== b.height) throw new RangeError("framebuffer sizes must match to blend");
  const result = new Framebuffer(a.width, a.height);
  result.palette = palette.clone();
  const clamped = Math.max(0, Math.min(1, t));
  for (let i = 0; i < a.pixels.length; i++) {
    const ca = palette.colors[a.pixels[i]];
    const cb = palette.colors[b.pixels[i]];
    result.pixels[i] = palette.nearest([
      ca[0] + (cb[0] - ca[0]) * clamped,
      ca[1] + (cb[1] - ca[1]) * clamped,
      ca[2] + (cb[2] - ca[2]) * clamped,
    ]);
  }
  return result;
}
export function checkerWipe(a, b, progress, cellSize = 16) {
  if (a.width !== b.width || a.height !== b.height) throw new RangeError("framebuffer sizes must match for wipe");
  const result = a.copy();
  const clamped = Math.max(0, Math.min(1, progress));
  const cellsX = Math.ceil(a.width / cellSize);
  const cellsY = Math.ceil(a.height / cellSize);
  for (let cy = 0; cy < cellsY; cy++) {
    for (let cx = 0; cx < cellsX; cx++) {
      const order = ((cx + cy * 3) % 8) / 8;
      if (clamped < order) continue;
      for (let y = cy * cellSize; y < Math.min(a.height, (cy + 1) * cellSize); y++) {
        for (let x = cx * cellSize; x < Math.min(a.width, (cx + 1) * cellSize); x++) {
          result.pixels[result.index(x, y)] = b.pixels[b.index(x, y)];
        }
      }
    }
  }
  return result;
}
export const FILTERS = Object.freeze({
  invert,
  grayscale,
  threshold,
  posterize,
  orderedDither,
  ditherToTwoColors,
  floydSteinberg,
  atkinsonDither,
  boxBlur,
  gaussianBlur,
  sharpen,
  emboss,
  edgeDetect,
  pixelate,
  scanlines,
  vignette,
});
export function applyFilter(fb, name, options = {}) {
  const filter = FILTERS[name];
  if (!filter) throw new RangeError(`unknown filter: ${name}`);
  return filter(fb, options);
}
