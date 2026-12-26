import { name, makeStream } from './objects.mjs';
export const COLOR_SPACES = ['DeviceRGB', 'DeviceGray', 'DeviceCMYK'];
export function componentsFor(colorSpace) {
  if (colorSpace === 'DeviceRGB') return 3;
  if (colorSpace === 'DeviceGray') return 1;
  if (colorSpace === 'DeviceCMYK') return 4;
  throw new RangeError(`unsupported color space ${colorSpace}`);
}
export function expectedRawLength(width, height, colorSpace, bitsPerComponent = 8) {
  const comps = componentsFor(colorSpace);
  const bitsPerRow = width * comps * bitsPerComponent;
  return Math.ceil(bitsPerRow / 8) * height;
}
export function createImageXObject(options) {
  const {
    width, height, data,
    colorSpace = 'DeviceRGB', bitsPerComponent = 8,
    compress = true, interpolate = false, mask = null,
    decode = null, intent = null,
  } = options;
  if (!Number.isInteger(width) || width <= 0) throw new TypeError('image width must be positive');
  if (!Number.isInteger(height) || height <= 0) throw new TypeError('image height must be positive');
  if (![1, 2, 4, 8, 16].includes(bitsPerComponent)) {
    throw new RangeError(`bad BitsPerComponent ${bitsPerComponent}`);
  }
  const raw = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const expected = expectedRawLength(width, height, colorSpace, bitsPerComponent);
  if (raw.length !== expected) {
    throw new RangeError(
      `image data length ${raw.length} != expected ${expected} ` +
      `(${width}x${height} ${colorSpace} ${bitsPerComponent}bpc)`);
  }
  const dictEntries = {
    Type: name('XObject'),
    Subtype: name('Image'),
    Width: width,
    Height: height,
    ColorSpace: name(colorSpace),
    BitsPerComponent: bitsPerComponent,
  };
  if (interpolate) dictEntries.Interpolate = true;
  if (mask) dictEntries.Mask = mask;
  if (decode) dictEntries.Decode = decode;
  if (intent) dictEntries.Intent = name(intent);
  return makeStream(raw, dictEntries, { compress });
}
export function createJpegXObject(jpegData, width, height, colorSpace = 'DeviceRGB') {
  const raw = Buffer.isBuffer(jpegData) ? jpegData : Buffer.from(jpegData);
  if (raw.length < 2 || raw[0] !== 0xff || raw[1] !== 0xd8) {
    throw new TypeError('not a JPEG stream (missing FFD8)');
  }
  const dictEntries = {
    Type: name('XObject'),
    Subtype: name('Image'),
    Width: width,
    Height: height,
    ColorSpace: name(colorSpace),
    BitsPerComponent: 8,
    Filter: name('DCTDecode'),
    Length: raw.length,
  };
  const stream = makeStream(raw, dictEntries, { compress: false });
  stream.rawData = raw;
  stream.data = raw;
  return stream;
}
export function parsePpm(buffer) {
  const textHead = buffer.subarray(0, Math.min(buffer.length, 4096)).toString('latin1');
  const headerMatch = /^(P[36])\s+(?:#[^\n]*\n\s*)*(\d+)\s+(\d+)\s+(\d+)\s/.exec(textHead);
  if (!headerMatch) throw new TypeError('not a PPM (P3/P6) file');
  const [, magic, w, h, maxVal] = headerMatch;
  const width = parseInt(w, 10);
  const height = parseInt(h, 10);
  const max = parseInt(maxVal, 10);
  if (magic === 'P6') {
    const headerLen = headerMatch[0].length;
    const data = buffer.subarray(headerLen, headerLen + width * height * 3);
    if (data.length < width * height * 3) throw new RangeError('truncated PPM data');
    const scaled = max === 255 ? Buffer.from(data) : scaleSamples(data, max);
    return { width, height, colorSpace: 'DeviceRGB', data: scaled };
  }
  const rest = buffer.subarray(headerMatch[0].length).toString('latin1');
  const numbers = rest.split(/\s+/).filter(Boolean).map(Number);
  const data = Buffer.alloc(width * height * 3);
  for (let i = 0; i < data.length; i++) {
    data[i] = Math.round(((numbers[i] || 0) / max) * 255);
  }
  return { width, height, colorSpace: 'DeviceRGB', data };
}
export function parsePgm(buffer) {
  const textHead = buffer.subarray(0, Math.min(buffer.length, 4096)).toString('latin1');
  const headerMatch = /^(P[25])\s+(?:#[^\n]*\n\s*)*(\d+)\s+(\d+)\s+(\d+)\s/.exec(textHead);
  if (!headerMatch) throw new TypeError('not a PGM (P2/P5) file');
  const [, magic, w, h, maxVal] = headerMatch;
  const width = parseInt(w, 10);
  const height = parseInt(h, 10);
  const max = parseInt(maxVal, 10);
  if (magic === 'P5') {
    const headerLen = headerMatch[0].length;
    const data = buffer.subarray(headerLen, headerLen + width * height);
    return { width, height, colorSpace: 'DeviceGray', data: scaleSamples(Buffer.from(data), max) };
  }
  const numbers = buffer.subarray(headerMatch[0].length).toString('latin1')
    .split(/\s+/).filter(Boolean).map(Number);
  const data = Buffer.alloc(width * height);
  for (let i = 0; i < data.length; i++) data[i] = Math.round(((numbers[i] || 0) / max) * 255);
  return { width, height, colorSpace: 'DeviceGray', data };
}
function scaleSamples(data, max) {
  if (max === 255) return Buffer.from(data);
  const out = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i++) out[i] = Math.round((data[i] / max) * 255);
  return out;
}
export function solidColorImage(width, height, rgbTriple) {
  const data = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    data[i * 3] = rgbTriple[0];
    data[i * 3 + 1] = rgbTriple[1];
    data[i * 3 + 2] = rgbTriple[2];
  }
  return { width, height, colorSpace: 'DeviceRGB', data };
}
export function gradientImage(width, height, fromRgb, toRgb, vertical = false) {
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = vertical ? y / Math.max(1, height - 1) : x / Math.max(1, width - 1);
      const idx = (y * width + x) * 3;
      for (let c = 0; c < 3; c++) {
        data[idx + c] = Math.round(fromRgb[c] + (toRgb[c] - fromRgb[c]) * t);
      }
    }
  }
  return { width, height, colorSpace: 'DeviceRGB', data };
}
export function checkerboardImage(width, height, cell, colorA, colorB) {
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const on = (Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0;
      const col = on ? colorA : colorB;
      const idx = (y * width + x) * 3;
      data[idx] = col[0]; data[idx + 1] = col[1]; data[idx + 2] = col[2];
    }
  }
  return { width, height, colorSpace: 'DeviceRGB', data };
}
export function rgbToGrayData(rgbData) {
  const pixels = Math.floor(rgbData.length / 3);
  const out = Buffer.alloc(pixels);
  for (let i = 0; i < pixels; i++) {
    out[i] = Math.round(0.299 * rgbData[i * 3] + 0.587 * rgbData[i * 3 + 1] + 0.114 * rgbData[i * 3 + 2]);
  }
  return out;
}
export function flipImageVertically(data, width, height, components) {
  const rowBytes = width * components;
  const out = Buffer.alloc(data.length);
  for (let y = 0; y < height; y++) {
    data.copy(out, (height - 1 - y) * rowBytes, y * rowBytes, (y + 1) * rowBytes);
  }
  return out;
}
export function describeImage(stream) {
  const d = stream.dict;
  return {
    width: d.get('Width'),
    height: d.get('Height'),
    colorSpace: d.get('ColorSpace') ? d.get('ColorSpace').value : undefined,
    bitsPerComponent: d.get('BitsPerComponent'),
    filter: d.get('Filter') ? (d.get('Filter').value || d.get('Filter')) : undefined,
    rawLength: stream.rawData.length,
  };
}
export function inlineImageOperators(image, widthPt, heightPt) {
  const cs = image.colorSpace === 'DeviceGray' ? '/G' : image.colorSpace === 'DeviceCMYK' ? '/CMYK' : '/RGB';
  const header = `q ${widthPt} 0 0 ${heightPt} 0 0 cm BI /W ${image.width} /H ${image.height} ` +
    `/CS ${cs} /BPC 8 ID\n`;
  return Buffer.concat([
    Buffer.from(header, 'latin1'),
    image.data,
    Buffer.from('\nEI Q\n', 'latin1'),
  ]);
}
