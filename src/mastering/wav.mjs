import { clamp, validateChannels } from "./util.mjs";

export const WAV_FORMAT_PCM = 1;
export const WAV_FORMAT_FLOAT = 3;
export const WAV_FORMAT_EXTENSIBLE = 65534;

function writeAscii(view, offset, text) {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
}

function readAscii(view, offset, length) {
  let text = "";
  for (let i = 0; i < length; i++) text += String.fromCharCode(view.getUint8(offset + i));
  return text;
}

export function bytesPerSample(bitDepth, float = false) {
  if (float) {
    if (bitDepth !== 32 && bitDepth !== 64) throw new RangeError("float WAV 32/64");
    return bitDepth / 8;
  }
  if (![8, 16, 24, 32].includes(bitDepth)) throw new RangeError("PCM WAV 8/16/24/32");
  return bitDepth / 8;
}

export function encodeWav(channelData, options = {}) {
  const chans = validateChannels(channelData);
  const sampleRate = options.sampleRate ?? 48000;
  const bitDepth = options.bitDepth ?? 16;
  const float = options.float ?? (bitDepth === 32 && options.format === "float");
  const useFloat = float || options.format === "float";
  const channels = chans.length;
  const frames = chans[0].length;
  const bytes = bytesPerSample(bitDepth, useFloat);
  const blockAlign = channels * bytes;
  const byteRate = sampleRate * blockAlign;
  const dataBytes = frames * blockAlign;
  const metadata = options.metadata ?? {};
  const listChunk = buildListChunk(metadata);
  const factChunkSize = useFloat ? 12 : 0;
  const totalSize = 44 + factChunkSize + listChunk.length + dataBytes;
  const buffer = new ArrayBuffer(totalSize);
  const view = new DataView(buffer);
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, totalSize - 8, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, useFloat ? WAV_FORMAT_FLOAT : WAV_FORMAT_PCM, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  let offset = 36;
  if (useFloat) {
    writeAscii(view, offset, "fact");
    view.setUint32(offset + 4, 4, true);
    view.setUint32(offset + 8, frames, true);
    offset += 12;
  }
  if (listChunk.length > 0) {
    new Uint8Array(buffer).set(listChunk, offset);
    offset += listChunk.length;
  }
  writeAscii(view, offset, "data");
  view.setUint32(offset + 4, dataBytes, true);
  offset += 8;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const sample = clamp(chans[c][i], -1, 1);
      writeSample(view, offset, sample, bitDepth, useFloat);
      offset += bytes;
    }
  }
  return new Uint8Array(buffer);
}

function writeSample(view, offset, sample, bitDepth, float) {
  if (float) {
    if (bitDepth === 32) view.setFloat32(offset, sample, true);
    else view.setFloat64(offset, sample, true);
    return;
  }
  if (bitDepth === 8) {
    view.setUint8(offset, clamp(Math.round((sample + 1) * 127.5), 0, 255));
    return;
  }
  if (bitDepth === 16) {
    view.setInt16(offset, clamp(Math.round(sample * 32768), -32768, 32767), true);
    return;
  }
  if (bitDepth === 24) {
    const value = clamp(Math.round(sample * 8388608), -8388608, 8388607);
    view.setUint8(offset, value & 0xff);
    view.setUint8(offset + 1, (value >> 8) & 0xff);
    view.setUint8(offset + 2, (value >> 16) & 0xff);
    return;
  }
  if (bitDepth === 32) {
    view.setInt32(offset, clamp(Math.round(sample * 2147483648), -2147483648, 2147483647), true);
  }
}

function readSample(view, offset, bitDepth, float) {
  if (float) {
    return bitDepth === 32 ? view.getFloat32(offset, true) : view.getFloat64(offset, true);
  }
  if (bitDepth === 8) return view.getUint8(offset) / 127.5 - 1;
  if (bitDepth === 16) return view.getInt16(offset, true) / 32768;
  if (bitDepth === 24) {
    let value = view.getUint8(offset) | (view.getUint8(offset + 1) << 8) | (view.getUint8(offset + 2) << 16);
    if (value & 0x800000) value -= 0x1000000;
    return value / 8388608;
  }
  if (bitDepth === 32) return view.getInt32(offset, true) / 2147483648;
  throw new RangeError(`unsupported bit depth ${bitDepth}`);
}

export function buildListChunk(metadata) {
  const entries = Object.entries(metadata).filter(([, v]) => v !== undefined && v !== "");
  if (entries.length === 0) return new Uint8Array(0);
  const tagMap = {
    title: "INAM",
    artist: "IART",
    album: "IPRD",
    comment: "ICMT",
    genre: "IGNR",
    date: "ICRD",
    software: "ISFT",
    copyright: "ICOP",
  };
  const chunks = [];
  let payloadSize = 4;
  for (const [key, value] of entries) {
    const tag = tagMap[key] ?? "ICMT";
    const text = String(value);
    const textBytes = new TextEncoder().encode(text);
    const padded = textBytes.length + 1 + ((textBytes.length + 1) % 2);
    chunks.push({ tag, textBytes, padded });
    payloadSize += 8 + padded;
  }
  const buffer = new ArrayBuffer(8 + payloadSize);
  const view = new DataView(buffer);
  writeAscii(view, 0, "LIST");
  view.setUint32(4, payloadSize, true);
  writeAscii(view, 8, "INFO");
  let offset = 12;
  for (const chunk of chunks) {
    writeAscii(view, offset, chunk.tag);
    view.setUint32(offset + 4, chunk.textBytes.length + 1, true);
    new Uint8Array(buffer).set(chunk.textBytes, offset + 8);
    offset += 8 + chunk.padded;
  }
  return new Uint8Array(buffer);
}

export function parseListChunk(view, offset, size) {
  const metadata = {};
  if (size < 4 || readAscii(view, offset, 4) !== "INFO") return metadata;
  const tagMap = {
    INAM: "title",
    IART: "artist",
    IPRD: "album",
    ICMT: "comment",
    IGNR: "genre",
    ICRD: "date",
    ISFT: "software",
    ICOP: "copyright",
  };
  let cursor = offset + 4;
  const end = offset + size;
  while (cursor + 8 <= end) {
    const tag = readAscii(view, cursor, 4);
    const chunkSize = view.getUint32(cursor + 4, true);
    const textStart = cursor + 8;
    const textEnd = Math.min(textStart + chunkSize, end);
    const bytes = new Uint8Array(view.buffer, view.byteOffset + textStart, textEnd - textStart);
    const text = new TextDecoder().decode(bytes).replace(/\0+$/, "");
    metadata[tagMap[tag] ?? tag] = text;
    cursor = textStart + chunkSize + (chunkSize % 2);
  }
  return metadata;
}

export function decodeWav(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 44) throw new RangeError("WAV too small");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (readAscii(view, 0, 4) !== "RIFF" || readAscii(view, 8, 4) !== "WAVE") {
    throw new RangeError("not a RIFF/WAVE file");
  }
  let offset = 12;
  let fmt = null;
  let dataOffset = -1;
  let dataSize = 0;
  let metadata = {};
  const chunks = [];
  while (offset + 8 <= bytes.length) {
    const id = readAscii(view, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const payload = offset + 8;
    chunks.push({ id, size, offset });
    if (id === "fmt ") {
      const audioFormat = view.getUint16(payload, true);
      const channels = view.getUint16(payload + 2, true);
      const sampleRate = view.getUint32(payload + 4, true);
      const byteRate = view.getUint32(payload + 8, true);
      const blockAlign = view.getUint16(payload + 12, true);
      const bitDepth = view.getUint16(payload + 14, true);
      let effectiveFormat = audioFormat;
      if (audioFormat === WAV_FORMAT_EXTENSIBLE && size >= 40) {
        effectiveFormat = view.getUint16(payload + 24, true);
      }
      fmt = { audioFormat: effectiveFormat, channels, sampleRate, byteRate, blockAlign, bitDepth };
    } else if (id === "data") {
      dataOffset = payload;
      dataSize = Math.min(size, bytes.length - payload);
    } else if (id === "LIST") {
      metadata = { ...metadata, ...parseListChunk(view, payload, size) };
    }
    offset = payload + size + (size % 2);
  }
  if (!fmt) throw new RangeError("WAV missing fmt chunk");
  if (dataOffset < 0) throw new RangeError("WAV missing data chunk");
  const float = fmt.audioFormat === WAV_FORMAT_FLOAT;
  if (!float && fmt.audioFormat !== WAV_FORMAT_PCM) {
    throw new RangeError(`unsupported WAV format ${fmt.audioFormat}`);
  }
  const bytesPer = bytesPerSample(fmt.bitDepth, float);
  const frameBytes = bytesPer * fmt.channels;
  const frames = Math.floor(dataSize / frameBytes);
  const channelData = [];
  for (let c = 0; c < fmt.channels; c++) channelData.push(new Float32Array(frames));
  let cursor = dataOffset;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < fmt.channels; c++) {
      channelData[c][i] = readSample(view, cursor, fmt.bitDepth, float);
      cursor += bytesPer;
    }
  }
  return {
    channels: channelData,
    sampleRate: fmt.sampleRate,
    bitDepth: fmt.bitDepth,
    float,
    frames,
    durationSeconds: frames / fmt.sampleRate,
    metadata,
    chunks,
  };
}

export function wavInfo(input) {
  const decoded = decodeWav(input);
  return {
    sampleRate: decoded.sampleRate,
    bitDepth: decoded.bitDepth,
    float: decoded.float,
    channels: decoded.channels.length,
    frames: decoded.frames,
    durationSeconds: decoded.durationSeconds,
    metadata: decoded.metadata,
    chunks: decoded.chunks.map((c) => c.id),
  };
}

export function encodeWav16(channelData, sampleRate = 48000, metadata = {}) {
  return encodeWav(channelData, { sampleRate, bitDepth: 16, metadata });
}

export function encodeWav24(channelData, sampleRate = 48000, metadata = {}) {
  return encodeWav(channelData, { sampleRate, bitDepth: 24, metadata });
}

export function encodeWavFloat(channelData, sampleRate = 48000, metadata = {}) {
  return encodeWav(channelData, { sampleRate, bitDepth: 32, format: "float", metadata });
}

export function isWav(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 12) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return readAscii(view, 0, 4) === "RIFF" && readAscii(view, 8, 4) === "WAVE";
}
