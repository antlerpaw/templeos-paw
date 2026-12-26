import { deflateSync, inflateSync } from "node:zlib";
import { RGBAImage, clampByte } from "./image.js";

function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (Array.isArray(input)) return Uint8Array.from(input);
  throw new TypeError("expected Uint8Array/ArrayBuffer");
}
export function encodePPM(image, binary = true) {
  if (!binary) {
    let text = `P3\n${image.width} ${image.height}\n255\n`;
    for (let y = 0; y < image.height; y++) {
      const row = [];
      for (let x = 0; x < image.width; x++) {
        const p = image.getPixel(x, y);
        row.push(`${p.r} ${p.g} ${p.b}`);
      }
      text += row.join("  ") + "\n";
    }
    return new TextEncoder().encode(text);
  }
  const header = new TextEncoder().encode(`P6\n${image.width} ${image.height}\n255\n`);
  const out = new Uint8Array(header.length + image.pixelCount * 3);
  out.set(header, 0);
  let offset = header.length;
  for (let i = 0; i < image.data.length; i += 4) {
    out[offset++] = image.data[i];
    out[offset++] = image.data[i + 1];
    out[offset++] = image.data[i + 2];
  }
  return out;
}
export function decodePPM(input) {
  const bytes = toBytes(input);
  let pos = 0;
  const readToken = () => {
    while (pos < bytes.length) {
      const ch = bytes[pos];
      if (ch === 35) {
        while (pos < bytes.length && bytes[pos] !== 10) pos++;
      } else if (ch === 32 || ch === 9 || ch === 10 || ch === 13) pos++;
      else break;
    }
    const start = pos;
    while (pos < bytes.length && ![32, 9, 10, 13].includes(bytes[pos])) pos++;
    return new TextDecoder().decode(bytes.slice(start, pos));
  };
  const magic = readToken();
  if (!["P6", "P3", "P5", "P2"].includes(magic)) throw new RangeError(`bad PPM magic ${magic}`);
  const width = parseInt(readToken(), 10);
  const height = parseInt(readToken(), 10);
  const maxVal = parseInt(readToken(), 10);
  if (!(width > 0 && height > 0 && maxVal > 0)) throw new RangeError("bad PPM header");
  const scale = (v) => clampByte((v / maxVal) * 255);
  const img = new RGBAImage(width, height);
  const gray = magic === "P5" || magic === "P2";
  if (magic === "P6" || magic === "P5") {
    pos++;
    const channels = gray ? 1 : 3;
    const bytesPerSample = maxVal > 255 ? 2 : 1;
    const expected = width * height * channels * bytesPerSample;
    if (bytes.length - pos < expected) throw new RangeError("truncated PPM data");
    let offset = pos;
    const readSample = () => {
      if (bytesPerSample === 2) {
        const v = (bytes[offset] << 8) | bytes[offset + 1];
        offset += 2;
        return scale(v);
      }
      return scale(bytes[offset++]);
    };
    for (let p = 0; p < width * height; p++) {
      if (gray) {
        const v = readSample();
        img.data[p * 4] = v; img.data[p * 4 + 1] = v; img.data[p * 4 + 2] = v;
      } else {
        img.data[p * 4] = readSample();
        img.data[p * 4 + 1] = readSample();
        img.data[p * 4 + 2] = readSample();
      }
      img.data[p * 4 + 3] = 255;
    }
    return img;
  }
  const text = new TextDecoder().decode(bytes.slice(pos));
  const numbers = text.trim().split(/\s+/).filter(Boolean).map(Number);
  const channels = gray ? 1 : 3;
  if (numbers.length < width * height * channels) throw new RangeError("truncated ASCII PPM");
  let idx = 0;
  for (let p = 0; p < width * height; p++) {
    if (gray) {
      const v = scale(numbers[idx++]);
      img.data[p * 4] = v; img.data[p * 4 + 1] = v; img.data[p * 4 + 2] = v;
    } else {
      img.data[p * 4] = scale(numbers[idx++]);
      img.data[p * 4 + 1] = scale(numbers[idx++]);
      img.data[p * 4 + 2] = scale(numbers[idx++]);
    }
    img.data[p * 4 + 3] = 255;
  }
  return img;
}
export function encodeBMP(image, bitsPerPixel = 32) {
  if (![24, 32].includes(bitsPerPixel)) throw new RangeError("BMP bpp must be 24 or 32");
  const bytesPerPixel = bitsPerPixel / 8;
  const rowSize = Math.ceil((bitsPerPixel * image.width) / 32) * 4;
  const pixelDataSize = rowSize * image.height;
  const fileSize = 54 + pixelDataSize;
  const out = new Uint8Array(fileSize);
  const view = new DataView(out.buffer);
  out[0] = 0x42;
  out[1] = 0x4d;
  view.setUint32(2, fileSize, true);
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, image.width, true);
  view.setInt32(22, image.height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, bitsPerPixel, true);
  view.setUint32(30, 0, true);
  view.setUint32(34, pixelDataSize, true);
  view.setInt32(38, 2835, true);
  view.setInt32(42, 2835, true);
  for (let y = 0; y < image.height; y++) {
    const srcY = image.height - 1 - y;
    let offset = 54 + y * rowSize;
    for (let x = 0; x < image.width; x++) {
      const p = image.getPixel(x, srcY);
      out[offset++] = p.b;
      out[offset++] = p.g;
      out[offset++] = p.r;
      if (bytesPerPixel === 4) out[offset++] = p.a;
    }
  }
  return out;
}
export function decodeBMP(input) {
  const bytes = toBytes(input);
  if (bytes.length < 54 || bytes[0] !== 0x42 || bytes[1] !== 0x4d) {
    throw new RangeError("not a BMP file");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dataOffset = view.getUint32(10, true);
  const headerSize = view.getUint32(14, true);
  if (headerSize < 40) throw new RangeError("unsupported BMP header");
  const width = view.getInt32(18, true);
  const rawHeight = view.getInt32(22, true);
  const bpp = view.getUint16(28, true);
  const compression = view.getUint32(30, true);
  if (compression !== 0) throw new RangeError("compressed BMP unsupported");
  if (![24, 32, 8].includes(bpp)) throw new RangeError(`unsupported BMP bpp ${bpp}`);
  const topDown = rawHeight < 0;
  const height = Math.abs(rawHeight);
  const img = new RGBAImage(width, height);
  const rowSize = Math.ceil((bpp * width) / 32) * 4;
  let palette = null;
  if (bpp === 8) {
    palette = [];
    const paletteStart = 14 + headerSize;
    for (let i = 0; i < 256; i++) {
      const off = paletteStart + i * 4;
      palette.push({ b: bytes[off], g: bytes[off + 1], r: bytes[off + 2], a: 255 });
    }
  }
  for (let y = 0; y < height; y++) {
    const srcRow = topDown ? y : height - 1 - y;
    let offset = dataOffset + srcRow * rowSize;
    for (let x = 0; x < width; x++) {
      if (bpp === 8) {
        img.setPixel(x, y, palette[bytes[offset++]]);
      } else {
        const b = bytes[offset++];
        const g = bytes[offset++];
        const r = bytes[offset++];
        const a = bpp === 32 ? bytes[offset++] : 255;
        img.setPixel(x, y, { r, g, b, a });
      }
    }
  }
  return img;
}
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const typeBytes = new TextEncoder().encode(type);
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  out.set(typeBytes, 4);
  out.set(data, 8);
  const crcInput = new Uint8Array(4 + data.length);
  crcInput.set(typeBytes, 0);
  crcInput.set(data, 4);
  view.setUint32(8 + data.length, crc32(crcInput), false);
  return out;
}
function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}
export function encodePNG(image, options = {}) {
  const colorType = options.alpha === false ? 2 : 6;
  const channels = colorType === 6 ? 4 : 3;
  const raw = new Uint8Array(image.height * (1 + image.width * channels));
  let offset = 0;
  let prevRow = null;
  for (let y = 0; y < image.height; y++) {
    const rowStart = offset + 1;
    for (let x = 0; x < image.width; x++) {
      const p = image.getPixel(x, y);
      raw[rowStart + x * channels] = p.r;
      raw[rowStart + x * channels + 1] = p.g;
      raw[rowStart + x * channels + 2] = p.b;
      if (channels === 4) raw[rowStart + x * channels + 3] = p.a;
    }
    const filterType = options.filter ?? 1;
    const row = raw.slice(rowStart, rowStart + image.width * channels);
    raw[offset] = filterType;
    for (let i = 0; i < row.length; i++) {
      const left = i >= channels ? row[i - channels] : 0;
      const up = prevRow ? prevRow[i] : 0;
      const upLeft = prevRow && i >= channels ? prevRow[i - channels] : 0;
      let predictor = 0;
      if (filterType === 1) predictor = left;
      else if (filterType === 2) predictor = up;
      else if (filterType === 3) predictor = Math.floor((left + up) / 2);
      else if (filterType === 4) predictor = paeth(left, up, upLeft);
      raw[rowStart + i] = (row[i] - predictor) & 0xff;
    }
    prevRow = row;
    offset += 1 + image.width * channels;
  }
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, image.width, false);
  ihdrView.setUint32(4, image.height, false);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const compressed = deflateSync(raw, { level: options.level ?? 6 });
  const signature = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunks = [
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", new Uint8Array(compressed)),
    pngChunk("IEND", new Uint8Array(0)),
  ];
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}
export function decodePNG(input) {
  const bytes = toBytes(input);
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== signature[i]) throw new RangeError("not a PNG file");
  }
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 6;
  let interlace = 0;
  let palette = null;
  let transparency = null;
  const idatParts = [];
  while (pos < bytes.length) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + pos, 8);
    const length = view.getUint32(0, false);
    const type = new TextDecoder().decode(bytes.slice(pos + 4, pos + 8));
    const data = bytes.slice(pos + 8, pos + 8 + length);
    if (type === "IHDR") {
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      width = dv.getUint32(0, false);
      height = dv.getUint32(4, false);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === "PLTE") {
      palette = [];
      for (let i = 0; i < data.length; i += 3) {
        palette.push({ r: data[i], g: data[i + 1], b: data[i + 2], a: 255 });
      }
    } else if (type === "tRNS") {
      transparency = data;
    } else if (type === "IDAT") {
      idatParts.push(data);
    } else if (type === "IEND") {
      break;
    }
    pos += 12 + length;
  }
  if (!width || !height) throw new RangeError("PNG missing IHDR");
  if (interlace !== 0) throw new RangeError("interlaced PNG unsupported");
  if (![8, 16].includes(bitDepth)) throw new RangeError(`unsupported PNG bitDepth ${bitDepth}`);
  const channelsMap = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const channels = channelsMap[colorType];
  if (!channels) throw new RangeError(`unsupported PNG colorType ${colorType}`);
  const bytesPerSample = bitDepth / 8;
  const bytesPerPixel = channels * bytesPerSample;
  const rowBytes = width * bytesPerPixel;
  const compressed = Buffer.concat(idatParts.map((p) => Buffer.from(p)));
  const raw = inflateSync(compressed);
  if (raw.length < height * (1 + rowBytes)) throw new RangeError("truncated PNG data");
  const unfiltered = new Uint8Array(height * rowBytes);
  for (let y = 0; y < height; y++) {
    const filterType = raw[y * (1 + rowBytes)];
    const rowOffset = y * (1 + rowBytes) + 1;
    const outOffset = y * rowBytes;
    for (let i = 0; i < rowBytes; i++) {
      const left = i >= bytesPerPixel ? unfiltered[outOffset + i - bytesPerPixel] : 0;
      const up = y > 0 ? unfiltered[outOffset - rowBytes + i] : 0;
      const upLeft = y > 0 && i >= bytesPerPixel
        ? unfiltered[outOffset - rowBytes + i - bytesPerPixel] : 0;
      let predictor = 0;
      if (filterType === 1) predictor = left;
      else if (filterType === 2) predictor = up;
      else if (filterType === 3) predictor = Math.floor((left + up) / 2);
      else if (filterType === 4) predictor = paeth(left, up, upLeft);
      else if (filterType !== 0) throw new RangeError(`bad PNG filter ${filterType}`);
      unfiltered[outOffset + i] = (raw[rowOffset + i] + predictor) & 0xff;
    }
  }
  const img = new RGBAImage(width, height);
  const sample = (pixelIndex, channel) => {
    const off = pixelIndex * bytesPerPixel + channel * bytesPerSample;
    return unfiltered[off];
  };
  for (let p = 0; p < width * height; p++) {
    let r, g, b, a = 255;
    if (colorType === 0) {
      r = g = b = sample(p, 0);
    } else if (colorType === 2) {
      r = sample(p, 0); g = sample(p, 1); b = sample(p, 2);
    } else if (colorType === 3) {
      const idx = sample(p, 0);
      const entry = palette?.[idx] ?? { r: 0, g: 0, b: 0, a: 255 };
      r = entry.r; g = entry.g; b = entry.b;
      a = transparency && idx < transparency.length ? transparency[idx] : 255;
    } else if (colorType === 4) {
      r = g = b = sample(p, 0);
      a = sample(p, 1);
    } else {
      r = sample(p, 0); g = sample(p, 1); b = sample(p, 2); a = sample(p, 3);
    }
    img.data[p * 4] = r;
    img.data[p * 4 + 1] = g;
    img.data[p * 4 + 2] = b;
    img.data[p * 4 + 3] = a;
  }
  return img;
}
export function encodeTGA(image) {
  const out = new Uint8Array(18 + image.pixelCount * 4);
  out[2] = 2;
  const view = new DataView(out.buffer);
  view.setUint16(12, image.width, true);
  view.setUint16(14, image.height, true);
  out[16] = 32;
  out[17] = 0x28;
  let offset = 18;
  for (let i = 0; i < image.data.length; i += 4) {
    out[offset++] = image.data[i + 2];
    out[offset++] = image.data[i + 1];
    out[offset++] = image.data[i];
    out[offset++] = image.data[i + 3];
  }
  return out;
}
export function decodeTGA(input) {
  const bytes = toBytes(input);
  if (bytes.length < 18) throw new RangeError("not a TGA file");
  const idLength = bytes[0];
  const imageType = bytes[2];
  if (![2, 3].includes(imageType)) throw new RangeError(`unsupported TGA type ${imageType}`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint16(12, true);
  const height = view.getUint16(14, true);
  const bpp = bytes[16];
  const descriptor = bytes[17];
  const topOrigin = (descriptor & 0x20) !== 0;
  const img = new RGBAImage(width, height);
  let offset = 18 + idLength;
  const bytesPerPixel = bpp / 8;
  for (let row = 0; row < height; row++) {
    const y = topOrigin ? row : height - 1 - row;
    for (let x = 0; x < width; x++) {
      if (imageType === 3) {
        const v = bytes[offset++];
        img.setPixel(x, y, { r: v, g: v, b: v, a: 255 });
      } else {
        const b = bytes[offset++];
        const g = bytes[offset++];
        const r = bytes[offset++];
        const a = bytesPerPixel === 4 ? bytes[offset++] : 255;
        img.setPixel(x, y, { r, g, b, a });
      }
    }
  }
  return img;
}
export function detectFormat(input) {
  const bytes = toBytes(input);
  if (bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) return "png";
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return "bmp";
  if (bytes[0] === 0x50 && [0x32, 0x33, 0x35, 0x36].includes(bytes[1])) return "ppm";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "jpeg";
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return "gif";
  return "unknown";
}
export function decodeImage(input) {
  const format = detectFormat(input);
  if (format === "png") return decodePNG(input);
  if (format === "bmp") return decodeBMP(input);
  if (format === "ppm") return decodePPM(input);
  throw new RangeError(`unsupported image format: ${format}`);
}
export function encodeImage(image, format = "png", options = {}) {
  if (format === "png") return encodePNG(image, options);
  if (format === "bmp") return encodeBMP(image, options.bitsPerPixel ?? 32);
  if (format === "ppm") return encodePPM(image, options.binary ?? true);
  if (format === "tga") return encodeTGA(image);
  throw new RangeError(`unsupported encode format: ${format}`);
}
