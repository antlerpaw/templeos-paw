import { RGBAImage, clamp, clampByte, assertDimension, lerp } from "./image.js";

function cubicWeight(t) {
  const a = -0.5;
  const x = Math.abs(t);
  if (x <= 1) return (a + 2) * x * x * x - (a + 3) * x * x + 1;
  if (x < 2) return a * x * x * x - 5 * a * x * x + 8 * a * x - 4 * a;
  return 0;
}
export function sampleNearest(image, x, y) {
  return image.getPixelClamped(Math.round(x), Math.round(y));
}
export function sampleBicubic(image, x, y) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  let r = 0, g = 0, b = 0, a = 0, wSum = 0;
  for (let j = -1; j <= 2; j++) {
    for (let i = -1; i <= 2; i++) {
      const p = image.getPixelClamped(x0 + i, y0 + j);
      const w = cubicWeight(x - (x0 + i)) * cubicWeight(y - (y0 + j));
      r += p.r * w; g += p.g * w; b += p.b * w; a += p.a * w; wSum += w;
    }
  }
  const div = wSum || 1;
  return { r: clampByte(r / div), g: clampByte(g / div), b: clampByte(b / div), a: clampByte(a / div) };
}
export function resize(image, newWidth, newHeight, method = "bilinear") {
  assertDimension(newWidth, "newWidth");
  assertDimension(newHeight, "newHeight");
  if (newWidth === image.width && newHeight === image.height) return image.clone();
  const out = new RGBAImage(newWidth, newHeight);
  const scaleX = image.width / newWidth;
  const scaleY = image.height / newHeight;
  for (let y = 0; y < newHeight; y++) {
    for (let x = 0; x < newWidth; x++) {
      const srcX = (x + 0.5) * scaleX - 0.5;
      const srcY = (y + 0.5) * scaleY - 0.5;
      let pixel;
      if (method === "nearest") pixel = sampleNearest(image, srcX, srcY);
      else if (method === "bicubic") pixel = sampleBicubic(image, srcX, srcY);
      else if (method === "area" && scaleX > 1 && scaleY > 1) {
        pixel = sampleArea(image, x * scaleX, y * scaleY, scaleX, scaleY);
      } else pixel = image.sampleBilinear(srcX, srcY);
      out.setPixel(x, y, pixel);
    }
  }
  return out;
}
export function sampleArea(image, x0, y0, w, h) {
  let r = 0, g = 0, b = 0, a = 0, total = 0;
  const xStart = Math.floor(x0);
  const yStart = Math.floor(y0);
  const xEnd = Math.ceil(x0 + w);
  const yEnd = Math.ceil(y0 + h);
  for (let y = yStart; y < yEnd; y++) {
    for (let x = xStart; x < xEnd; x++) {
      const overlapX = Math.min(x + 1, x0 + w) - Math.max(x, x0);
      const overlapY = Math.min(y + 1, y0 + h) - Math.max(y, y0);
      const weight = Math.max(0, overlapX) * Math.max(0, overlapY);
      if (weight <= 0) continue;
      const p = image.getPixelClamped(x, y);
      r += p.r * weight; g += p.g * weight; b += p.b * weight; a += p.a * weight;
      total += weight;
    }
  }
  if (total === 0) return { r: 0, g: 0, b: 0, a: 0 };
  return { r: r / total, g: g / total, b: b / total, a: a / total };
}
export function scale(image, factorX, factorY = factorX, method = "bilinear") {
  if (!(factorX > 0) || !(factorY > 0)) throw new RangeError("scale factors > 0");
  return resize(
    image,
    Math.max(1, Math.round(image.width * factorX)),
    Math.max(1, Math.round(image.height * factorY)),
    method,
  );
}
export function fitWithin(image, maxWidth, maxHeight, method = "bilinear", allowUpscale = false) {
  let factor = Math.min(maxWidth / image.width, maxHeight / image.height);
  if (!allowUpscale) factor = Math.min(1, factor);
  return scale(image, factor, factor, method);
}
export function thumbnail(image, size = 128, method = "bilinear") {
  return fitWithin(image, size, size, method, false);
}
export function crop(image, x, y, width, height) {
  assertDimension(width, "crop width");
  assertDimension(height, "crop height");
  const out = new RGBAImage(width, height);
  for (let dy = 0; dy < height; dy++) {
    for (let dx = 0; dx < width; dx++) {
      const sx = Math.floor(x) + dx;
      const sy = Math.floor(y) + dy;
      if (image.inBounds(sx, sy)) out.setPixel(dx, dy, image.getPixel(sx, sy));
    }
  }
  return out;
}
export function cropToContent(image, threshold = 0) {
  const box = image.boundingBoxOfNonTransparent(threshold);
  if (!box) return image.clone();
  return crop(image, box.x, box.y, box.width, box.height);
}
export function pad(image, left, top, right, bottom, fill = { r: 0, g: 0, b: 0, a: 0 }) {
  const out = new RGBAImage(image.width + left + right, image.height + top + bottom, fill);
  out.copyFrom(image, left, top);
  return out;
}
export function flipHorizontal(image) {
  const out = new RGBAImage(image.width, image.height);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      out.setPixel(image.width - 1 - x, y, image.getPixel(x, y));
    }
  }
  return out;
}
export function flipVertical(image) {
  const out = new RGBAImage(image.width, image.height);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      out.setPixel(x, image.height - 1 - y, image.getPixel(x, y));
    }
  }
  return out;
}
export function transpose(image) {
  const out = new RGBAImage(image.height, image.width);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) out.setPixel(y, x, image.getPixel(x, y));
  }
  return out;
}
export function rotate90(image, clockwise = true) {
  const out = new RGBAImage(image.height, image.width);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      if (clockwise) out.setPixel(image.height - 1 - y, x, image.getPixel(x, y));
      else out.setPixel(y, image.width - 1 - x, image.getPixel(x, y));
    }
  }
  return out;
}
export function rotate180(image) {
  return flipHorizontal(flipVertical(image));
}
export function rotate(image, angleDeg, options = {}) {
  const normalized = ((angleDeg % 360) + 360) % 360;
  if (normalized === 0) return image.clone();
  if (normalized === 90) return rotate90(image, true);
  if (normalized === 180) return rotate180(image);
  if (normalized === 270) return rotate90(image, false);
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const expand = options.expand ?? true;
  const method = options.method ?? "bilinear";
  const background = options.background ?? { r: 0, g: 0, b: 0, a: 0 };
  let newWidth = image.width;
  let newHeight = image.height;
  if (expand) {
    newWidth = Math.ceil(Math.abs(image.width * cos) + Math.abs(image.height * sin));
    newHeight = Math.ceil(Math.abs(image.width * sin) + Math.abs(image.height * cos));
  }
  const out = new RGBAImage(newWidth, newHeight, background);
  const cx = image.width / 2;
  const cy = image.height / 2;
  const ncx = newWidth / 2;
  const ncy = newHeight / 2;
  for (let y = 0; y < newHeight; y++) {
    for (let x = 0; x < newWidth; x++) {
      const dx = x - ncx;
      const dy = y - ncy;
      const srcX = cos * dx + sin * dy + cx;
      const srcY = -sin * dx + cos * dy + cy;
      if (srcX < -0.5 || srcY < -0.5 || srcX > image.width - 0.5 || srcY > image.height - 0.5) {
        continue;
      }
      let pixel;
      if (method === "nearest") pixel = sampleNearest(image, srcX, srcY);
      else if (method === "bicubic") pixel = sampleBicubic(image, srcX, srcY);
      else pixel = image.sampleBilinear(srcX, srcY);
      out.setPixel(x, y, pixel);
    }
  }
  return out;
}
export function affineTransform(image, matrix, options = {}) {
  const [a, b, c, d, e, f] = matrix;
  const newWidth = options.width ?? image.width;
  const newHeight = options.height ?? image.height;
  const out = new RGBAImage(newWidth, newHeight, options.background ?? { r: 0, g: 0, b: 0, a: 0 });
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) throw new RangeError("singular affine matrix");
  const invA = d / det;
  const invB = -b / det;
  const invC = -c / det;
  const invD = a / det;
  for (let y = 0; y < newHeight; y++) {
    for (let x = 0; x < newWidth; x++) {
      const dx = x - e;
      const dy = y - f;
      const srcX = invA * dx + invB * dy;
      const srcY = invC * dx + invD * dy;
      if (srcX < 0 || srcY < 0 || srcX >= image.width || srcY >= image.height) continue;
      out.setPixel(x, y, image.sampleBilinear(srcX, srcY));
    }
  }
  return out;
}
export function shear(image, shearX = 0, shearY = 0) {
  const newWidth = Math.ceil(image.width + Math.abs(shearX) * image.height);
  const newHeight = Math.ceil(image.height + Math.abs(shearY) * image.width);
  const offsetX = shearX < 0 ? -shearX * image.height : 0;
  const offsetY = shearY < 0 ? -shearY * image.width : 0;
  return affineTransform(image, [1, shearX, shearY, 1, offsetX, offsetY],
    { width: newWidth, height: newHeight });
}
export function translate(image, dx, dy, wrap = false) {
  const out = new RGBAImage(image.width, image.height);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const tx = x + Math.floor(dx);
      const ty = y + Math.floor(dy);
      if (wrap) {
        const wx = ((tx % image.width) + image.width) % image.width;
        const wy = ((ty % image.height) + image.height) % image.height;
        out.setPixel(wx, wy, image.getPixel(x, y));
      } else if (out.inBounds(tx, ty)) {
        out.setPixel(tx, ty, image.getPixel(x, y));
      }
    }
  }
  return out;
}
export function tile(image, cols, rows) {
  assertDimension(cols, "cols");
  assertDimension(rows, "rows");
  const out = new RGBAImage(image.width * cols, image.height * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) out.copyFrom(image, c * image.width, r * image.height);
  }
  return out;
}
export function mirrorTile(image, cols, rows) {
  const out = new RGBAImage(image.width * cols, image.height * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let tileImg = image;
      if (c % 2 === 1) tileImg = flipHorizontal(tileImg);
      if (r % 2 === 1) tileImg = flipVertical(tileImg);
      out.copyFrom(tileImg, c * image.width, r * image.height);
    }
  }
  return out;
}
export function swirl(image, angleDeg = 90, radius = null) {
  const out = new RGBAImage(image.width, image.height);
  const cx = image.width / 2;
  const cy = image.height / 2;
  const maxR = radius ?? Math.min(cx, cy);
  const angleRad = (angleDeg * Math.PI) / 180;
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > maxR || dist === 0) {
        out.setPixel(x, y, image.getPixel(x, y));
        continue;
      }
      const twist = angleRad * (1 - dist / maxR);
      const cos = Math.cos(twist);
      const sin = Math.sin(twist);
      const srcX = cx + dx * cos - dy * sin;
      const srcY = cy + dx * sin + dy * cos;
      out.setPixel(x, y, image.sampleBilinear(srcX, srcY));
    }
  }
  return out;
}
export function waveDistort(image, amplitude = 4, wavelength = 24, axis = "horizontal") {
  const out = new RGBAImage(image.width, image.height);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      let srcX = x;
      let srcY = y;
      if (axis === "horizontal") srcY = y + Math.sin((x / wavelength) * Math.PI * 2) * amplitude;
      else srcX = x + Math.sin((y / wavelength) * Math.PI * 2) * amplitude;
      out.setPixel(x, y, image.sampleBilinear(
        clamp(srcX, 0, image.width - 1),
        clamp(srcY, 0, image.height - 1),
      ));
    }
  }
  return out;
}
export function fisheye(image, strength = 0.5) {
  const out = new RGBAImage(image.width, image.height);
  const cx = image.width / 2;
  const cy = image.height / 2;
  const maxR = Math.hypot(cx, cy);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const dx = (x - cx) / maxR;
      const dy = (y - cy) / maxR;
      const r = Math.hypot(dx, dy);
      const factor = 1 + strength * r * r;
      const srcX = cx + dx * maxR * factor;
      const srcY = cy + dy * maxR * factor;
      if (srcX < 0 || srcY < 0 || srcX >= image.width || srcY >= image.height) continue;
      out.setPixel(x, y, image.sampleBilinear(srcX, srcY));
    }
  }
  return out;
}
export function lerpImages(a, b, t) {
  if (a.width !== b.width || a.height !== b.height) throw new RangeError("size mismatch");
  const out = new RGBAImage(a.width, a.height);
  for (let i = 0; i < a.data.length; i++) {
    out.data[i] = clampByte(lerp(a.data[i], b.data[i], clamp(t, 0, 1)));
  }
  return out;
}
