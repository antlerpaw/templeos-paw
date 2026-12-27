import {
  assertImage, clamp, clamp255, createImage, idx, makeRng, toGrayscale, toRGB,
  flipHorizontal, flipVertical, rotateImage, translateImage, addGaussianNoise,
  adjustBrightnessContrast, cropImage, resizeBilinear,
} from "./tensor.mjs";

export function blankScene(width, height, background = 0, channels = 1) {
  return createImage(width, height, channels, background);
}
export function drawFilledRect(img, rect, value) {
  const x0 = Math.max(0, Math.round(rect.x));
  const y0 = Math.max(0, Math.round(rect.y));
  const x1 = Math.min(img.width, Math.round(rect.x + rect.width));
  const y1 = Math.min(img.height, Math.round(rect.y + rect.height));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) setValue(img, x, y, value);
  }
  return img;
}
export function drawFilledCircle(img, cx, cy, radius, value) {
  const x0 = Math.max(0, Math.floor(cx - radius));
  const x1 = Math.min(img.width - 1, Math.ceil(cx + radius));
  const y0 = Math.max(0, Math.floor(cy - radius));
  const y1 = Math.min(img.height - 1, Math.ceil(cy + radius));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (Math.hypot(x - cx, y - cy) <= radius) setValue(img, x, y, value);
    }
  }
  return img;
}
export function drawRing(img, cx, cy, radius, thickness, value) {
  const x0 = Math.max(0, Math.floor(cx - radius - thickness));
  const x1 = Math.min(img.width - 1, Math.ceil(cx + radius + thickness));
  const y0 = Math.max(0, Math.floor(cy - radius - thickness));
  const y1 = Math.min(img.height - 1, Math.ceil(cy + radius + thickness));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (Math.abs(Math.hypot(x - cx, y - cy) - radius) <= thickness / 2) setValue(img, x, y, value);
    }
  }
  return img;
}
export function drawPolygon(img, points, value) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  const x0 = Math.max(0, Math.floor(minX));
  const x1 = Math.min(img.width - 1, Math.ceil(maxX));
  const y0 = Math.max(0, Math.floor(minY));
  const y1 = Math.min(img.height - 1, Math.ceil(maxY));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (pointInPolygon(x, y, points)) setValue(img, x, y, value);
    }
  }
  return img;
}
export function pointInPolygon(x, y, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const xi = points[i].x;
    const yi = points[i].y;
    const xj = points[j].x;
    const yj = points[j].y;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}
export function drawTriangle(img, cx, cy, size, value, rotation = 0) {
  const points = [];
  for (let i = 0; i < 3; i++) {
    const angle = rotation - Math.PI / 2 + (i * 2 * Math.PI) / 3;
    points.push({ x: cx + size * Math.cos(angle), y: cy + size * Math.sin(angle) });
  }
  return drawPolygon(img, points, value);
}
export function drawStar(img, cx, cy, outerRadius, innerRadius, value, pointsCount = 5) {
  const points = [];
  for (let i = 0; i < pointsCount * 2; i++) {
    const radius = i % 2 === 0 ? outerRadius : innerRadius;
    const angle = -Math.PI / 2 + (i * Math.PI) / pointsCount;
    points.push({ x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) });
  }
  return drawPolygon(img, points, value);
}
export function drawCross(img, cx, cy, size, thickness, value) {
  drawFilledRect(img, { x: cx - size, y: cy - thickness / 2, width: size * 2, height: thickness }, value);
  drawFilledRect(img, { x: cx - thickness / 2, y: cy - size, width: thickness, height: size * 2 }, value);
  return img;
}
export function drawCheckerboard(width, height, cellSize, valueA = 0, valueB = 255) {
  const img = createImage(width, height, 1);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cell = Math.floor(x / cellSize) + Math.floor(y / cellSize);
      img.data[y * width + x] = cell % 2 === 0 ? valueA : valueB;
    }
  }
  return img;
}
export function drawGradient(width, height, direction = "horizontal") {
  const img = createImage(width, height, 1);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let t;
      if (direction === "vertical") t = y / Math.max(1, height - 1);
      else if (direction === "diagonal") t = (x + y) / Math.max(1, width + height - 2);
      else if (direction === "radial") {
        const dx = x - width / 2;
        const dy = y - height / 2;
        t = Math.hypot(dx, dy) / Math.hypot(width / 2, height / 2);
      } else t = x / Math.max(1, width - 1);
      img.data[y * width + x] = clamp255(t * 255);
    }
  }
  return img;
}
export function drawSinePattern(width, height, frequency = 0.2, angle = 0) {
  const img = createImage(width, height, 1);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const phase = (x * cos + y * sin) * frequency * 2 * Math.PI;
      img.data[y * width + x] = 127.5 + 127.5 * Math.sin(phase);
    }
  }
  return img;
}
function setValue(img, x, y, value) {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  const values = Array.isArray(value) ? value : [value, value, value, value];
  for (let c = 0; c < img.channels; c++) img.data[idx(img, x, y, c)] = values[c] ?? values[0];
}
export const SHAPE_CLASSES = ["circle", "square", "triangle", "cross", "ring", "star"];
export function generateShapeImage(label, options = {}) {
  const size = options.size ?? 28;
  const rng = makeRng(options.seed ?? 1);
  const background = options.background ?? rng.int(0, 40);
  const foreground = options.foreground ?? rng.int(180, 255);
  const jitter = options.jitter ?? 3;
  const cx = size / 2 + rng.range(-jitter, jitter);
  const cy = size / 2 + rng.range(-jitter, jitter);
  const scale = options.scale ?? rng.range(0.55, 0.85);
  const r = (size / 2) * scale;
  const img = createImage(size, size, 1, background);
  const name = typeof label === "number" ? SHAPE_CLASSES[label] : label;
  if (name === "circle") drawFilledCircle(img, cx, cy, r, foreground);
  else if (name === "square") drawFilledRect(img, { x: cx - r * 0.85, y: cy - r * 0.85, width: r * 1.7, height: r * 1.7 }, foreground);
  else if (name === "triangle") drawTriangle(img, cx, cy, r * 1.1, foreground, rng.range(-0.15, 0.15));
  else if (name === "cross") drawCross(img, cx, cy, r, Math.max(3, r * 0.45), foreground);
  else if (name === "ring") drawRing(img, cx, cy, r * 0.8, Math.max(3, r * 0.35), foreground);
  else if (name === "star") drawStar(img, cx, cy, r, r * 0.45, foreground);
  else throw new RangeError(`unknown shape ${name}`);
  let out = img;
  if (options.noiseStd) out = addGaussianNoise(out, options.noiseStd, (options.seed ?? 1) + 999);
  return out;
}
export function generateShapeDataset(options = {}) {
  const perClass = options.perClass ?? 50;
  const size = options.size ?? 28;
  const seed = options.seed ?? 11;
  const classes = options.classes ?? SHAPE_CLASSES;
  const rng = makeRng(seed);
  const samples = [];
  classes.forEach((name, label) => {
    for (let i = 0; i < perClass; i++) {
      const sampleSeed = Math.floor(rng.next() * 1e9);
      const image = generateShapeImage(name, {
        size, seed: sampleSeed, noiseStd: options.noiseStd ?? 8, jitter: options.jitter ?? 3,
      });
      samples.push({ image, label, labelName: name });
    }
  });
  const shuffled = rng.shuffle(samples);
  const splitRatio = options.splitRatio ?? 0.8;
  const splitAt = Math.floor(shuffled.length * splitRatio);
  return {
    train: shuffled.slice(0, splitAt),
    test: shuffled.slice(splitAt),
    classes,
    size,
  };
}
export function generateScene(options = {}) {
  const width = options.width ?? 128;
  const height = options.height ?? 96;
  const seed = options.seed ?? 1;
  const objectCount = options.objectCount ?? 5;
  const rng = makeRng(seed);
  const background = options.background ?? [rng.int(20, 60), rng.int(20, 60), rng.int(20, 60)];
  const img = createImage(width, height, 3);
  for (let i = 0; i < width * height; i++) {
    img.data[i * 3] = background[0];
    img.data[i * 3 + 1] = background[1];
    img.data[i * 3 + 2] = background[2];
  }
  const objects = [];
  const palette = [
    [230, 60, 60], [60, 200, 90], [70, 120, 240], [240, 200, 50],
    [200, 80, 220], [50, 220, 220], [245, 140, 40],
  ];
  for (let i = 0; i < objectCount; i++) {
    const type = rng.choice(["rect", "circle", "triangle", "ring"]);
    const color = palette[i % palette.length];
    const w = rng.int(14, 36);
    const h = rng.int(14, 36);
    const x = rng.int(2, Math.max(3, width - w - 2));
    const y = rng.int(2, Math.max(3, height - h - 2));
    if (type === "rect") drawFilledRect(img, { x, y, width: w, height: h }, color);
    else if (type === "circle") drawFilledCircle(img, x + w / 2, y + h / 2, Math.min(w, h) / 2, color);
    else if (type === "triangle") drawTriangle(img, x + w / 2, y + h / 2, Math.min(w, h) / 2, color);
    else drawRing(img, x + w / 2, y + h / 2, Math.min(w, h) / 2.4, 4, color);
    objects.push({ label: i % palette.length, type, x, y, width: w, height: h, color, score: 1 });
  }
  let out = img;
  if (options.noiseStd) out = addGaussianNoise(out, options.noiseStd, seed + 77);
  const mask = createImage(width, height, 1);
  for (const obj of objects) {
    const value = obj.label + 1;
    if (obj.type === "rect") drawFilledRect(mask, obj, value);
    else if (obj.type === "circle") drawFilledCircle(mask, obj.x + obj.width / 2, obj.y + obj.height / 2, Math.min(obj.width, obj.height) / 2, value);
    else if (obj.type === "triangle") drawTriangle(mask, obj.x + obj.width / 2, obj.y + obj.height / 2, Math.min(obj.width, obj.height) / 2, value);
    else drawRing(mask, obj.x + obj.width / 2, obj.y + obj.height / 2, Math.min(obj.width, obj.height) / 2.4, 4, value);
  }
  return { image: out, objects, mask, seed };
}
export function generateEdgeScene(options = {}) {
  const width = options.width ?? 64;
  const height = options.height ?? 64;
  const edgeX = options.edgeX ?? Math.floor(width / 2);
  const img = createImage(width, height, 1);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      img.data[y * width + x] = x < edgeX ? (options.dark ?? 30) : (options.bright ?? 220);
    }
  }
  return img;
}
export function generateCornerScene(options = {}) {
  const width = options.width ?? 64;
  const height = options.height ?? 64;
  const cx = options.cx ?? Math.floor(width / 2);
  const cy = options.cy ?? Math.floor(height / 2);
  const img = createImage(width, height, 1, options.dark ?? 20);
  drawFilledRect(img, { x: cx, y: cy, width: width - cx, height: height - cy }, options.bright ?? 230);
  return img;
}
export function generateLineScene(options = {}) {
  const width = options.width ?? 96;
  const height = options.height ?? 96;
  const img = createImage(width, height, 1, 0);
  const rho = options.rho ?? 40;
  const theta = options.theta ?? Math.PI / 4;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dist = Math.abs(x * Math.cos(theta) + y * Math.sin(theta) - rho);
      if (dist <= 1) img.data[y * width + x] = 255;
    }
  }
  return img;
}
export function generateCircleScene(options = {}) {
  const width = options.width ?? 96;
  const height = options.height ?? 96;
  const img = createImage(width, height, 1, options.background ?? 20);
  drawRing(img, options.cx ?? width / 2, options.cy ?? height / 2, options.radius ?? 24, 2, options.foreground ?? 240);
  return img;
}
export function augmentImage(img, options = {}) {
  const rng = makeRng(options.seed ?? 1);
  let out = img;
  if (options.flipHorizontal ?? rng.next() < 0.5) {
    if (rng.next() < 0.5) out = flipHorizontal(out);
  }
  if (options.flipVertical && rng.next() < 0.5) out = flipVertical(out);
  const maxShift = options.maxShift ?? 3;
  if (maxShift > 0) {
    out = translateImage(out, rng.range(-maxShift, maxShift), rng.range(-maxShift, maxShift), 0);
  }
  const maxAngle = options.maxAngle ?? 12;
  if (maxAngle > 0) out = rotateImage(out, rng.range(-maxAngle, maxAngle), 0);
  if (options.brightness) out = adjustBrightnessContrast(out, rng.range(-options.brightness, options.brightness), rng.range(0.85, 1.15));
  if (options.noiseStd) out = addGaussianNoise(out, options.noiseStd, Math.floor(rng.next() * 1e9));
  if (options.cutout) out = randomCutout(out, options.cutout, Math.floor(rng.next() * 1e9));
  return out;
}
export function randomCutout(img, size, seed = 1) {
  const rng = makeRng(seed);
  const out = createImage(img.width, img.height, img.channels);
  out.data.set(img.data);
  const x0 = rng.int(0, Math.max(0, img.width - size));
  const y0 = rng.int(0, Math.max(0, img.height - size));
  drawFilledRect(out, { x: x0, y: y0, width: size, height: size }, 0);
  return out;
}
export function randomCropResize(img, cropSize, outSize, seed = 1) {
  const rng = makeRng(seed);
  const x0 = rng.int(0, Math.max(0, img.width - cropSize));
  const y0 = rng.int(0, Math.max(0, img.height - cropSize));
  const cropped = cropImage(img, x0, y0, cropSize, cropSize);
  return resizeBilinear(cropped, outSize, outSize);
}
export function elasticDistortion(img, alpha = 8, seed = 1) {
  const rng = makeRng(seed);
  const gray = toGrayscale(img);
  const dxField = createImage(gray.width, gray.height, 1);
  const dyField = createImage(gray.width, gray.height, 1);
  for (let i = 0; i < dxField.data.length; i++) {
    dxField.data[i] = rng.range(-1, 1);
    dyField.data[i] = rng.range(-1, 1);
  }
  const smooth = (field) => {
    const out = createImage(field.width, field.height, 1);
    for (let y = 0; y < field.height; y++) {
      for (let x = 0; x < field.width; x++) {
        let sum = 0;
        let n = 0;
        for (let dy = -3; dy <= 3; dy++) {
          for (let dx = -3; dx <= 3; dx++) {
            const sx = clamp(x + dx, 0, field.width - 1);
            const sy = clamp(y + dy, 0, field.height - 1);
            sum += field.data[sy * field.width + sx];
            n++;
          }
        }
        out.data[y * field.width + x] = (sum / n) * alpha;
      }
    }
    return out;
  };
  const sdx = smooth(dxField);
  const sdy = smooth(dyField);
  const out = createImage(gray.width, gray.height, 1);
  for (let y = 0; y < gray.height; y++) {
    for (let x = 0; x < gray.width; x++) {
      const sx = clamp(x + sdx.data[y * gray.width + x], 0, gray.width - 1);
      const sy = clamp(y + sdy.data[y * gray.width + x], 0, gray.height - 1);
      out.data[y * gray.width + x] = gray.data[Math.round(sy) * gray.width + Math.round(sx)];
    }
  }
  return out;
}
export function mixupImages(a, b, alpha = 0.5) {
  assertImage(a);
  assertImage(b);
  const out = createImage(a.width, a.height, a.channels);
  for (let i = 0; i < a.data.length; i++) out.data[i] = a.data[i] * alpha + b.data[i] * (1 - alpha);
  return out;
}
export function cutmixImages(a, b, seed = 1) {
  const rng = makeRng(seed);
  const out = createImage(a.width, a.height, a.channels);
  out.data.set(a.data);
  const w = Math.floor(a.width * rng.range(0.3, 0.6));
  const h = Math.floor(a.height * rng.range(0.3, 0.6));
  const x0 = rng.int(0, a.width - w);
  const y0 = rng.int(0, a.height - h);
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      for (let c = 0; c < a.channels; c++) out.data[idx(out, x, y, c)] = b.data[idx(b, x, y, c)];
    }
  }
  const lambda = 1 - (w * h) / (a.width * a.height);
  return { image: out, lambda, box: { x: x0, y: y0, width: w, height: h } };
}
export function imageToPPM(img, binary = false) {
  const rgb = toRGB(img);
  if (!binary) {
    let text = `P3\n${rgb.width} ${rgb.height}\n255\n`;
    for (let y = 0; y < rgb.height; y++) {
      const row = [];
      for (let x = 0; x < rgb.width; x++) {
        for (let c = 0; c < 3; c++) row.push(Math.round(clamp255(rgb.data[idx(rgb, x, y, c)])));
      }
      text += `${row.join(" ")}\n`;
    }
    return text;
  }
  const header = new TextEncoder().encode(`P6\n${rgb.width} ${rgb.height}\n255\n`);
  const body = new Uint8Array(rgb.width * rgb.height * 3);
  for (let i = 0; i < body.length; i++) body[i] = Math.round(clamp255(rgb.data[i]));
  const out = new Uint8Array(header.length + body.length);
  out.set(header, 0);
  out.set(body, header.length);
  return out;
}
export function imageToPGM(img, binary = false) {
  const gray = toGrayscale(img);
  if (!binary) {
    let text = `P2\n${gray.width} ${gray.height}\n255\n`;
    for (let y = 0; y < gray.height; y++) {
      const row = [];
      for (let x = 0; x < gray.width; x++) row.push(Math.round(clamp255(gray.data[y * gray.width + x])));
      text += `${row.join(" ")}\n`;
    }
    return text;
  }
  const header = new TextEncoder().encode(`P5\n${gray.width} ${gray.height}\n255\n`);
  const body = new Uint8Array(gray.width * gray.height);
  for (let i = 0; i < body.length; i++) body[i] = Math.round(clamp255(gray.data[i]));
  const out = new Uint8Array(header.length + body.length);
  out.set(header, 0);
  out.set(body, header.length);
  return out;
}
export function parsePPM(data) {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const text = new TextDecoder().decode(bytes);
  const tokens = [];
  let i = 0;
  const readToken = () => {
    while (i < text.length && /\s/.test(text[i])) i++;
    if (text[i] === "#") {
      while (i < text.length && text[i] !== "\n") i++;
      return readToken();
    }
    let token = "";
    while (i < text.length && !/\s/.test(text[i])) token += text[i++];
    return token;
  };
  const magic = readToken();
  if (magic !== "P3" && magic !== "P6" && magic !== "P2" && magic !== "P5") {
    throw new RangeError(`unsupported PPM magic ${magic}`);
  }
  const width = parseInt(readToken(), 10);
  const height = parseInt(readToken(), 10);
  const maxVal = parseInt(readToken(), 10);
  const channels = magic === "P3" || magic === "P6" ? 3 : 1;
  const img = createImage(width, height, channels);
  if (magic === "P3" || magic === "P2") {
    for (let j = 0; j < width * height * channels; j++) {
      img.data[j] = (parseInt(readToken(), 10) / maxVal) * 255;
    }
  } else {
    i++;
    for (let j = 0; j < width * height * channels; j++) {
      img.data[j] = (bytes[i + j] / maxVal) * 255;
    }
  }
  return img;
}
export function imageToSVG(img, options = {}) {
  const scale = options.scale ?? 4;
  const rgb = toRGB(img);
  const w = rgb.width * scale;
  const h = rgb.height * scale;
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">\n`;
  svg += `<rect width="${w}" height="${h}" fill="black"/>\n`;
  for (let y = 0; y < rgb.height; y++) {
    for (let x = 0; x < rgb.width; x++) {
      const r = Math.round(clamp255(rgb.data[idx(rgb, x, y, 0)]));
      const g = Math.round(clamp255(rgb.data[idx(rgb, x, y, 1)]));
      const b = Math.round(clamp255(rgb.data[idx(rgb, x, y, 2)]));
      if (r === 0 && g === 0 && b === 0) continue;
      svg += `<rect x="${x * scale}" y="${y * scale}" width="${scale}" height="${scale}" fill="rgb(${r},${g},${b})"/>\n`;
    }
  }
  if (options.boxes) {
    for (const box of options.boxes) {
      svg += `<rect x="${box.x * scale}" y="${box.y * scale}" width="${box.width * scale}" height="${box.height * scale}" fill="none" stroke="red" stroke-width="2"/>\n`;
      if (box.label !== undefined) {
        svg += `<text x="${box.x * scale + 2}" y="${box.y * scale + 12}" fill="red" font-size="11">${box.label}</text>\n`;
      }
    }
  }
  if (options.circles) {
    for (const circle of options.circles) {
      svg += `<circle cx="${circle.x * scale}" cy="${circle.y * scale}" r="${circle.radius * scale}" fill="none" stroke="lime" stroke-width="2"/>\n`;
    }
  }
  if (options.points) {
    for (const point of options.points) {
      svg += `<circle cx="${point.x * scale}" cy="${point.y * scale}" r="3" fill="yellow"/>\n`;
    }
  }
  if (options.lines) {
    for (const line of options.lines) {
      svg += `<line x1="${line.x1 * scale}" y1="${line.y1 * scale}" x2="${line.x2 * scale}" y2="${line.y2 * scale}" stroke="cyan" stroke-width="2"/>\n`;
    }
  }
  svg += "</svg>\n";
  return svg;
}
export function serializeImage(img) {
  assertImage(img);
  return {
    width: img.width,
    height: img.height,
    channels: img.channels,
    data: Array.from(img.data, (v) => Math.round(v * 1000) / 1000),
  };
}
export function deserializeImage(obj) {
  const img = createImage(obj.width, obj.height, obj.channels);
  for (let i = 0; i < obj.data.length; i++) img.data[i] = obj.data[i];
  return img;
}
export function checkpointToJSON(checkpoint) {
  return JSON.stringify(checkpoint);
}
export function checkpointFromJSON(text) {
  return JSON.parse(text);
}
