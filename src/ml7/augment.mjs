import { RNG, clamp } from "./rng.mjs";
import {
  cloneImage,
  flipHorizontal,
  flipVertical,
  cropImage,
  padReflect,
  rotateImage,
  translateImage,
  scaleImage,
  shearImage,
  resizeBilinear,
  makeImage,
  setPixel,
  getPixel,
  toGrayscale,
  blendImages,
} from "./image.mjs";

export function randomHorizontalFlip(img, rng, p = 0.5) {
  return rng.random() < p ? flipHorizontal(img) : cloneImage(img);
}
export function randomVerticalFlip(img, rng, p = 0.5) {
  return rng.random() < p ? flipVertical(img) : cloneImage(img);
}
export function randomCrop(img, rng, padding = 2) {
  if (padding === 0) return cloneImage(img);
  const padded = padReflect(img, padding);
  const top = rng.randint(0, 2 * padding + 1);
  const left = rng.randint(0, 2 * padding + 1);
  const out = cropImage(padded, top, left, img.h, img.w);
  out.label = img.label;
  return out;
}
export function randomResizedCrop(img, rng, opts = {}) {
  const minScale = opts.minScale ?? 0.7;
  const scale = rng.uniform(minScale, 1);
  const cropH = Math.max(2, Math.floor(img.h * scale));
  const cropW = Math.max(2, Math.floor(img.w * scale));
  const top = rng.randint(0, img.h - cropH + 1);
  const left = rng.randint(0, img.w - cropW + 1);
  const cropped = cropImage(img, top, left, cropH, cropW);
  const out = resizeBilinear(cropped, img.h, img.w);
  out.label = img.label;
  return out;
}
export function randomRotate(img, rng, maxDegrees = 15) {
  return rotateImage(img, rng.uniform(-maxDegrees, maxDegrees));
}
export function randomTranslate(img, rng, maxShift = 2) {
  return translateImage(img, rng.uniform(-maxShift, maxShift), rng.uniform(-maxShift, maxShift));
}
export function randomScale(img, rng, minScale = 0.85, maxScale = 1.15) {
  return scaleImage(img, rng.uniform(minScale, maxScale));
}
export function randomShear(img, rng, maxShear = 0.15) {
  return shearImage(img, rng.uniform(-maxShear, maxShear), rng.uniform(-maxShear, maxShear));
}
export function adjustBrightness(img, factor) {
  const out = cloneImage(img);
  for (let i = 0; i < out.data.length; i++) out.data[i] = clamp(out.data[i] * factor, 0, 1);
  return out;
}
export function adjustContrast(img, factor) {
  let mean = 0;
  for (const v of img.data) mean += v;
  mean /= img.data.length;
  const out = cloneImage(img);
  for (let i = 0; i < out.data.length; i++) {
    out.data[i] = clamp((out.data[i] - mean) * factor + mean, 0, 1);
  }
  return out;
}
export function adjustSaturation(img, factor) {
  if (img.c < 3) return adjustContrast(img, factor);
  const gray = toGrayscale(img);
  const out = cloneImage(img);
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) {
      const g = getPixel(gray, y, x, 0);
      for (let ch = 0; ch < img.c; ch++) {
        const v = getPixel(img, y, x, ch);
        setPixel(out, y, x, ch, clamp(g + (v - g) * factor, 0, 1));
      }
    }
  return out;
}
export function adjustHueLite(img, shift) {
  if (img.c < 3) return cloneImage(img);
  const out = cloneImage(img);
  const cosA = Math.cos(shift);
  const sinA = Math.sin(shift);
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) {
      const r = getPixel(img, y, x, 0);
      const g = getPixel(img, y, x, 1);
      const b = getPixel(img, y, x, 2);
      const gray = 0.299 * r + 0.587 * g + 0.114 * b;
      const nr = gray + (r - gray) * cosA + (g - b) * sinA * 0.5;
      const ng = gray + (g - gray) * cosA + (b - r) * sinA * 0.5;
      const nb = gray + (b - gray) * cosA + (r - g) * sinA * 0.5;
      setPixel(out, y, x, 0, clamp(nr, 0, 1));
      setPixel(out, y, x, 1, clamp(ng, 0, 1));
      setPixel(out, y, x, 2, clamp(nb, 0, 1));
    }
  return out;
}
export function colorJitter(img, rng, opts = {}) {
  let out = cloneImage(img);
  const brightness = opts.brightness ?? 0.2;
  const contrast = opts.contrast ?? 0.2;
  const saturation = opts.saturation ?? 0.2;
  const order = rng.shuffle(["brightness", "contrast", "saturation"]);
  for (const op of order) {
    if (op === "brightness" && brightness > 0) {
      out = adjustBrightness(out, rng.uniform(1 - brightness, 1 + brightness));
    } else if (op === "contrast" && contrast > 0) {
      out = adjustContrast(out, rng.uniform(1 - contrast, 1 + contrast));
    } else if (op === "saturation" && saturation > 0) {
      out = adjustSaturation(out, rng.uniform(1 - saturation, 1 + saturation));
    }
  }
  out.label = img.label;
  return out;
}
export function gaussianNoise(img, rng, std = 0.05) {
  const out = cloneImage(img);
  for (let i = 0; i < out.data.length; i++) {
    out.data[i] = clamp(out.data[i] + rng.gauss(0, std), 0, 1);
  }
  return out;
}
export function saltPepperNoise(img, rng, p = 0.02) {
  const out = cloneImage(img);
  for (let i = 0; i < out.data.length; i++) {
    const r = rng.random();
    if (r < p / 2) out.data[i] = 0;
    else if (r < p) out.data[i] = 1;
  }
  return out;
}
export function randomErasing(img, rng, opts = {}) {
  const p = opts.p ?? 0.5;
  if (rng.random() >= p) return cloneImage(img);
  const areaFrac = rng.uniform(opts.minArea ?? 0.02, opts.maxArea ?? 0.2);
  const area = areaFrac * img.h * img.w;
  const aspect = rng.uniform(0.3, 3.3);
  const eh = Math.max(1, Math.round(Math.sqrt(area * aspect)));
  const ew = Math.max(1, Math.round(Math.sqrt(area / aspect)));
  if (eh >= img.h || ew >= img.w) return cloneImage(img);
  const top = rng.randint(0, img.h - eh + 1);
  const left = rng.randint(0, img.w - ew + 1);
  const out = cloneImage(img);
  const fillMode = opts.fill || "random";
  for (let y = top; y < top + eh; y++)
    for (let x = left; x < left + ew; x++)
      for (let ch = 0; ch < img.c; ch++) {
        const v = fillMode === "random" ? rng.random() : fillMode === "mean" ? 0.5 : 0;
        setPixel(out, y, x, ch, v);
      }
  return out;
}
export function cutout(img, rng, size = 4) {
  const out = cloneImage(img);
  const top = rng.randint(0, Math.max(1, img.h - size + 1));
  const left = rng.randint(0, Math.max(1, img.w - size + 1));
  for (let y = top; y < Math.min(img.h, top + size); y++)
    for (let x = left; x < Math.min(img.w, left + size); x++)
      for (let ch = 0; ch < img.c; ch++) setPixel(out, y, x, ch, 0);
  return out;
}
export function solarize(img, threshold = 0.5) {
  const out = cloneImage(img);
  for (let i = 0; i < out.data.length; i++) {
    if (out.data[i] >= threshold) out.data[i] = 1 - out.data[i];
  }
  return out;
}
export function posterize(img, bits = 4) {
  const levels = Math.pow(2, bits);
  const out = cloneImage(img);
  for (let i = 0; i < out.data.length; i++) {
    out.data[i] = Math.floor(clamp(out.data[i], 0, 0.999999) * levels) / (levels - 1);
  }
  return out;
}
export function equalizeLite(img) {
  const bins = 256;
  const hist = new Array(bins).fill(0);
  for (const v of img.data) hist[Math.floor(clamp(v, 0, 0.999999) * bins)]++;
  const cdf = new Array(bins).fill(0);
  let running = 0;
  for (let i = 0; i < bins; i++) {
    running += hist[i];
    cdf[i] = running / img.data.length;
  }
  const out = cloneImage(img);
  for (let i = 0; i < out.data.length; i++) {
    out.data[i] = cdf[Math.floor(clamp(out.data[i], 0, 0.999999) * bins)];
  }
  return out;
}
export function autoContrast(img) {
  let mn = Infinity;
  let mx = -Infinity;
  for (const v of img.data) {
    mn = Math.min(mn, v);
    mx = Math.max(mx, v);
  }
  const range = mx - mn || 1;
  const out = cloneImage(img);
  for (let i = 0; i < out.data.length; i++) out.data[i] = (out.data[i] - mn) / range;
  return out;
}

export function mixupPair(a, b, alpha, rng, numClasses) {
  const lambda = alpha > 0 ? rng.beta(alpha, alpha) : 1;
  const mixed = blendImages(a, b, lambda);
  const target = new Array(numClasses).fill(0);
  target[a.label] += lambda;
  target[b.label] += 1 - lambda;
  return { image: mixed, target, lambda };
}
export function mixupBatch(batch, alpha, rng, numClasses) {
  const perm = rng.permutation(batch.length);
  return batch.map((item, i) => mixupPair(item, batch[perm[i]], alpha, rng, numClasses));
}

export function cutmixPair(a, b, alpha, rng, numClasses) {
  const lambda = alpha > 0 ? rng.beta(alpha, alpha) : 1;
  const cutRatio = Math.sqrt(1 - lambda);
  const cutW = Math.floor(a.w * cutRatio);
  const cutH = Math.floor(a.h * cutRatio);
  const cx = rng.randint(0, a.w);
  const cy = rng.randint(0, a.h);
  const x1 = clamp(cx - Math.floor(cutW / 2), 0, a.w);
  const x2 = clamp(cx + Math.floor(cutW / 2), 0, a.w);
  const y1 = clamp(cy - Math.floor(cutH / 2), 0, a.h);
  const y2 = clamp(cy + Math.floor(cutH / 2), 0, a.h);
  const out = cloneImage(a);
  for (let y = y1; y < y2; y++)
    for (let x = x1; x < x2; x++)
      for (let ch = 0; ch < a.c; ch++) setPixel(out, y, x, ch, getPixel(b, y, x, ch));
  const actualLambda = 1 - ((x2 - x1) * (y2 - y1)) / (a.h * a.w);
  const target = new Array(numClasses).fill(0);
  target[a.label] += actualLambda;
  target[b.label] += 1 - actualLambda;
  return { image: out, target, lambda: actualLambda, box: { x1, y1, x2, y2 } };
}
export function cutmixBatch(batch, alpha, rng, numClasses) {
  const perm = rng.permutation(batch.length);
  return batch.map((item, i) => cutmixPair(item, batch[perm[i]], alpha, rng, numClasses));
}

export class AugmentPipeline {
  constructor(opts = {}) {
    this.rng = opts.rng || new RNG(opts.seed ?? 99);
    this.hflipP = opts.hflipP ?? 0;
    this.vflipP = opts.vflipP ?? 0;
    this.cropPadding = opts.cropPadding ?? 0;
    this.maxRotate = opts.maxRotate ?? 0;
    this.maxTranslate = opts.maxTranslate ?? 0;
    this.colorJitterAmount = opts.colorJitter ?? 0;
    this.noiseStd = opts.noiseStd ?? 0;
    this.erasingP = opts.erasingP ?? 0;
    this.randAugmentN = opts.randAugmentN ?? 0;
    this.randAugmentM = opts.randAugmentM ?? 0.3;
  }
  apply(img) {
    let out = cloneImage(img);
    if (this.hflipP > 0) out = randomHorizontalFlip(out, this.rng, this.hflipP);
    if (this.vflipP > 0) out = randomVerticalFlip(out, this.rng, this.vflipP);
    if (this.cropPadding > 0) out = randomCrop(out, this.rng, this.cropPadding);
    if (this.maxRotate > 0) out = randomRotate(out, this.rng, this.maxRotate);
    if (this.maxTranslate > 0) out = randomTranslate(out, this.rng, this.maxTranslate);
    if (this.colorJitterAmount > 0) {
      const a = this.colorJitterAmount;
      out = colorJitter(out, this.rng, { brightness: a, contrast: a, saturation: a });
    }
    if (this.noiseStd > 0) out = gaussianNoise(out, this.rng, this.noiseStd);
    if (this.erasingP > 0) out = randomErasing(out, this.rng, { p: this.erasingP });
    if (this.randAugmentN > 0) out = this._randAugment(out);
    out.label = img.label;
    return out;
  }
  _randAugment(img) {
    const ops = [
      (im, m) => adjustBrightness(im, 1 + (this.rng.random() * 2 - 1) * m),
      (im, m) => adjustContrast(im, 1 + (this.rng.random() * 2 - 1) * m),
      (im, m) => rotateImage(im, (this.rng.random() * 2 - 1) * m * 30),
      (im, m) => translateImage(im, (this.rng.random() * 2 - 1) * m * 3, 0),
      (im, m) => translateImage(im, 0, (this.rng.random() * 2 - 1) * m * 3),
      (im, m) => shearImage(im, (this.rng.random() * 2 - 1) * m * 0.3, 0),
      (im) => solarize(im, 0.5),
      (im) => posterize(im, 4),
      (im) => equalizeLite(im),
      (im) => autoContrast(im),
    ];
    let out = img;
    for (let i = 0; i < this.randAugmentN; i++) {
      out = this.rng.choice(ops)(out, this.randAugmentM);
    }
    return out;
  }
  applyBatch(batch) {
    return batch.map((img) => this.apply(img));
  }
}

export function testTimeAugment(model, img, opts = {}) {
  const variants = [cloneImage(img), flipHorizontal(img)];
  if (opts.vertical) variants.push(flipVertical(img));
  if (opts.crops) {
    const rng = new RNG(0);
    for (let i = 0; i < opts.crops; i++) variants.push(randomCrop(img, rng, 1));
  }
  const probs = variants.map((v) => model.predictProba(v));
  const avg = new Array(probs[0].length).fill(0);
  for (const p of probs) for (let i = 0; i < avg.length; i++) avg[i] += p[i] / probs.length;
  return avg;
}
