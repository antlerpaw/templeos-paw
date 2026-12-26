import { RGBAImage, clamp, clampByte } from "./image.js";

export function normalizeKernel(kernel) {
  if (!Array.isArray(kernel) || kernel.length === 0) throw new TypeError("kernel required");
  const size = kernel.length;
  if (size % 2 === 0) throw new RangeError("kernel size must be odd");
  for (const row of kernel) {
    if (!Array.isArray(row) || row.length !== size) throw new RangeError("kernel must be square");
    for (const v of row) if (!Number.isFinite(v)) throw new TypeError("kernel values must be finite");
  }
  return kernel;
}
export function kernelSum(kernel) {
  return kernel.flat().reduce((a, b) => a + b, 0);
}
export function convolve(image, kernel, options = {}) {
  normalizeKernel(kernel);
  const size = kernel.length;
  const half = Math.floor(size / 2);
  const divisor = options.divisor ?? (kernelSum(kernel) || 1);
  const offset = options.offset ?? 0;
  const edge = options.edge ?? "clamp";
  const preserveAlpha = options.preserveAlpha ?? true;
  const out = new RGBAImage(image.width, image.height);
  const sample = (x, y) => {
    if (edge === "wrap") return image.getPixelWrapped(x, y);
    if (edge === "zero") return image.getPixel(x, y);
    if (edge === "mirror") {
      const mx = x < 0 ? -x : x >= image.width ? 2 * image.width - 2 - x : x;
      const my = y < 0 ? -y : y >= image.height ? 2 * image.height - 2 - y : y;
      return image.getPixelClamped(mx, my);
    }
    return image.getPixelClamped(x, y);
  };
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let ky = 0; ky < size; ky++) {
        for (let kx = 0; kx < size; kx++) {
          const weight = kernel[ky][kx];
          if (weight === 0) continue;
          const p = sample(x + kx - half, y + ky - half);
          r += p.r * weight;
          g += p.g * weight;
          b += p.b * weight;
          a += p.a * weight;
        }
      }
      const orig = image.getPixel(x, y);
      out.setPixel(x, y, {
        r: clampByte(r / divisor + offset),
        g: clampByte(g / divisor + offset),
        b: clampByte(b / divisor + offset),
        a: preserveAlpha ? orig.a : clampByte(a / divisor + offset),
      });
    }
  }
  return out;
}
export function boxBlurKernel(radius) {
  const size = radius * 2 + 1;
  const v = 1 / (size * size);
  return Array.from({ length: size }, () => Array(size).fill(v));
}
export function gaussianKernel(radius, sigma = null) {
  const s = sigma ?? Math.max(0.5, radius / 2);
  const size = radius * 2 + 1;
  const kernel = [];
  let sum = 0;
  for (let y = -radius; y <= radius; y++) {
    const row = [];
    for (let x = -radius; x <= radius; x++) {
      const v = Math.exp(-(x * x + y * y) / (2 * s * s));
      row.push(v);
      sum += v;
    }
    kernel.push(row);
  }
  return kernel.map((row) => row.map((v) => v / sum));
}
export function boxBlur(image, radius = 1, options = {}) {
  if (!Number.isInteger(radius) || radius < 0) throw new RangeError("radius >= 0");
  if (radius === 0) return image.clone();
  return convolve(image, boxBlurKernel(radius), options);
}
export function gaussianBlur(image, radius = 2, sigma = null, options = {}) {
  if (radius === 0) return image.clone();
  return convolve(image, gaussianKernel(radius, sigma), options);
}
export function separableBlur(image, radius = 2) {
  if (radius === 0) return image.clone();
  const size = radius * 2 + 1;
  const tmp = new RGBAImage(image.width, image.height);
  const out = new RGBAImage(image.width, image.height);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = -radius; k <= radius; k++) {
        const p = image.getPixelClamped(x + k, y);
        r += p.r; g += p.g; b += p.b; a += p.a;
      }
      tmp.setPixel(x, y, { r: r / size, g: g / size, b: b / size, a: a / size });
    }
  }
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = -radius; k <= radius; k++) {
        const p = tmp.getPixelClamped(x, y + k);
        r += p.r; g += p.g; b += p.b; a += p.a;
      }
      out.setPixel(x, y, { r: r / size, g: g / size, b: b / size, a: a / size });
    }
  }
  return out;
}
export const KERNELS = Object.freeze({
  identity: [[0, 0, 0], [0, 1, 0], [0, 0, 0]],
  sharpen: [[0, -1, 0], [-1, 5, -1], [0, -1, 0]],
  sharpenStrong: [[-1, -1, -1], [-1, 9, -1], [-1, -1, -1]],
  edgeDetect: [[-1, -1, -1], [-1, 8, -1], [-1, -1, -1]],
  edgeHorizontal: [[-1, -2, -1], [0, 0, 0], [1, 2, 1]],
  edgeVertical: [[-1, 0, 1], [-2, 0, 2], [-1, 0, 1]],
  sobelX: [[-1, 0, 1], [-2, 0, 2], [-1, 0, 1]],
  sobelY: [[-1, -2, -1], [0, 0, 0], [1, 2, 1]],
  prewittX: [[-1, 0, 1], [-1, 0, 1], [-1, 0, 1]],
  prewittY: [[-1, -1, -1], [0, 0, 0], [1, 1, 1]],
  laplacian: [[0, 1, 0], [1, -4, 1], [0, 1, 0]],
  emboss: [[-2, -1, 0], [-1, 1, 1], [0, 1, 2]],
  motionBlur: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  unsharpMask: [[-1, -1, -1], [-1, 9, -1], [-1, -1, -1]],
});
export function sharpen(image, amount = 1) {
  const a = clamp(amount, 0, 4);
  const kernel = [
    [0, -a, 0],
    [-a, 1 + 4 * a, -a],
    [0, -a, 0],
  ];
  return convolve(image, kernel, { divisor: 1 });
}
export function edgeDetect(image, mode = "laplacian") {
  if (mode === "sobel" || mode === "prewitt") {
    const kx = mode === "sobel" ? KERNELS.sobelX : KERNELS.prewittX;
    const ky = mode === "sobel" ? KERNELS.sobelY : KERNELS.prewittY;
    const gradient = (kernel, x, y, channel) => {
      let sum = 0;
      for (let j = 0; j < 3; j++) {
        for (let i = 0; i < 3; i++) {
          sum += kernel[j][i] * image.getPixelClamped(x + i - 1, y + j - 1)[channel];
        }
      }
      return sum;
    };
    const out = new RGBAImage(image.width, image.height);
    for (let y = 0; y < image.height; y++) {
      for (let x = 0; x < image.width; x++) {
        const mag = (channel) => clampByte(Math.hypot(
          gradient(kx, x, y, channel),
          gradient(ky, x, y, channel),
        ) / 4);
        out.setPixel(x, y, {
          r: mag("r"),
          g: mag("g"),
          b: mag("b"),
          a: image.getPixel(x, y).a,
        });
      }
    }
    return out;
  }
  const kernel = KERNELS[mode] ?? KERNELS.edgeDetect;
  return convolve(image, kernel, { divisor: 1 });
}
export function emboss(image) {
  return convolve(image, KERNELS.emboss, { divisor: 1, offset: 128 });
}
export function unsharpMask(image, radius = 2, amount = 1, threshold = 0) {
  const blurred = gaussianBlur(image, radius);
  const out = new RGBAImage(image.width, image.height);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const orig = image.getPixel(x, y);
      const blur = blurred.getPixel(x, y);
      const apply = (o, bl) => {
        const diff = o - bl;
        return Math.abs(diff) <= threshold ? o : clampByte(o + diff * amount);
      };
      out.setPixel(x, y, {
        r: apply(orig.r, blur.r),
        g: apply(orig.g, blur.g),
        b: apply(orig.b, blur.b),
        a: orig.a,
      });
    }
  }
  return out;
}
export function medianFilter(image, radius = 1) {
  const out = new RGBAImage(image.width, image.height);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const rs = [], gs = [], bs = [];
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const p = image.getPixelClamped(x + dx, y + dy);
          rs.push(p.r); gs.push(p.g); bs.push(p.b);
        }
      }
      const mid = (arr) => arr.sort((a, b) => a - b)[Math.floor(arr.length / 2)];
      out.setPixel(x, y, { r: mid(rs), g: mid(gs), b: mid(bs), a: image.getPixel(x, y).a });
    }
  }
  return out;
}
export function minFilter(image, radius = 1) {
  return rankFilter(image, radius, Math.min);
}
export function maxFilter(image, radius = 1) {
  return rankFilter(image, radius, Math.max);
}
function rankFilter(image, radius, fn) {
  const out = new RGBAImage(image.width, image.height);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      let r = fn === Math.min ? 255 : 0;
      let g = r, b = r;
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const p = image.getPixelClamped(x + dx, y + dy);
          r = fn(r, p.r); g = fn(g, p.g); b = fn(b, p.b);
        }
      }
      out.setPixel(x, y, { r, g, b, a: image.getPixel(x, y).a });
    }
  }
  return out;
}
export function dilate(image, radius = 1) { return maxFilter(image, radius); }
export function erode(image, radius = 1) { return minFilter(image, radius); }
export function morphologicalGradient(image, radius = 1) {
  const d = dilate(image, radius);
  const e = erode(image, radius);
  const out = new RGBAImage(image.width, image.height);
  for (let i = 0; i < out.data.length; i += 4) {
    out.data[i] = clampByte(d.data[i] - e.data[i]);
    out.data[i + 1] = clampByte(d.data[i + 1] - e.data[i + 1]);
    out.data[i + 2] = clampByte(d.data[i + 2] - e.data[i + 2]);
    out.data[i + 3] = image.data[i + 3];
  }
  return out;
}
export function bilateralFilter(image, radius = 2, sigmaSpace = 2, sigmaColor = 30) {
  const out = new RGBAImage(image.width, image.height);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const center = image.getPixel(x, y);
      let r = 0, g = 0, b = 0, wSum = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const p = image.getPixelClamped(x + dx, y + dy);
          const spatial = Math.exp(-(dx * dx + dy * dy) / (2 * sigmaSpace * sigmaSpace));
          const dr = p.r - center.r, dg = p.g - center.g, db = p.b - center.b;
          const colorDist = dr * dr + dg * dg + db * db;
          const range = Math.exp(-colorDist / (2 * sigmaColor * sigmaColor));
          const w = spatial * range;
          r += p.r * w; g += p.g * w; b += p.b * w; wSum += w;
        }
      }
      out.setPixel(x, y, { r: r / wSum, g: g / wSum, b: b / wSum, a: center.a });
    }
  }
  return out;
}
export function motionBlur(image, length = 5, angleDeg = 0) {
  const rad = (angleDeg * Math.PI) / 180;
  const out = new RGBAImage(image.width, image.height);
  const half = Math.floor(length / 2);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      let r = 0, g = 0, b = 0;
      let count = 0;
      for (let i = -half; i <= half; i++) {
        const p = image.getPixelClamped(
          Math.round(x + Math.cos(rad) * i),
          Math.round(y + Math.sin(rad) * i),
        );
        r += p.r; g += p.g; b += p.b; count++;
      }
      out.setPixel(x, y, { r: r / count, g: g / count, b: b / count, a: image.getPixel(x, y).a });
    }
  }
  return out;
}
export function pixelate(image, blockSize = 4) {
  if (!Number.isInteger(blockSize) || blockSize < 1) throw new RangeError("blockSize >= 1");
  const out = new RGBAImage(image.width, image.height);
  for (let by = 0; by < image.height; by += blockSize) {
    for (let bx = 0; bx < image.width; bx += blockSize) {
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let y = by; y < Math.min(image.height, by + blockSize); y++) {
        for (let x = bx; x < Math.min(image.width, bx + blockSize); x++) {
          const p = image.getPixel(x, y);
          r += p.r; g += p.g; b += p.b; a += p.a; n++;
        }
      }
      const avg = { r: r / n, g: g / n, b: b / n, a: a / n };
      for (let y = by; y < Math.min(image.height, by + blockSize); y++) {
        for (let x = bx; x < Math.min(image.width, bx + blockSize); x++) out.setPixel(x, y, avg);
      }
    }
  }
  return out;
}
