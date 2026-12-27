import { assertBuffer, bufferFromChannels, clamp } from "./util.mjs";
export function writeAscii(view, offset, text) {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}
export function readAscii(view, offset, length) {
  let text = "";
  for (let i = 0; i < length; i++) {
    text += String.fromCharCode(view.getUint8(offset + i));
  }
  return text;
}
export function encodeWav(buffer, options = {}) {
  assertBuffer(buffer);
  const bitDepth = options.bitDepth || 16;
  const floatFormat = bitDepth === 32 && options.float !== false;
  if (![8, 16, 24, 32].includes(bitDepth)) {
    throw new RangeError("bitDepth must be 8, 16, 24 or 32");
  }
  const channelCount = buffer.channels.length;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = channelCount * bytesPerSample;
  const dataSize = buffer.length * blockAlign;
  const metadata = options.metadata || {};
  const listChunk = buildListChunk(metadata);
  const fmtSize = 16;
  const riffSize = 4 + (8 + fmtSize) + listChunk.length + (8 + dataSize) + (dataSize % 2);
  const totalSize = 8 + riffSize;
  const arrayBuffer = new ArrayBuffer(totalSize);
  const view = new DataView(arrayBuffer);
  let offset = 0;
  writeAscii(view, offset, "RIFF");
  offset += 4;
  view.setUint32(offset, riffSize, true);
  offset += 4;
  writeAscii(view, offset, "WAVE");
  offset += 4;
  writeAscii(view, offset, "fmt ");
  offset += 4;
  view.setUint32(offset, fmtSize, true);
  offset += 4;
  view.setUint16(offset, floatFormat ? 3 : 1, true);
  offset += 2;
  view.setUint16(offset, channelCount, true);
  offset += 2;
  view.setUint32(offset, buffer.sampleRate, true);
  offset += 4;
  view.setUint32(offset, buffer.sampleRate * blockAlign, true);
  offset += 4;
  view.setUint16(offset, blockAlign, true);
  offset += 2;
  view.setUint16(offset, bitDepth, true);
  offset += 2;
  for (const byte of listChunk) {
    view.setUint8(offset++, byte);
  }
  writeAscii(view, offset, "data");
  offset += 4;
  view.setUint32(offset, dataSize, true);
  offset += 4;
  for (let i = 0; i < buffer.length; i++) {
    for (let c = 0; c < channelCount; c++) {
      const sample = clamp(buffer.channels[c][i], -1, 1);
      if (bitDepth === 8) {
        view.setUint8(offset, Math.round((sample + 1) * 127.5));
        offset += 1;
      } else if (bitDepth === 16) {
        view.setInt16(offset, Math.round(sample * 32767), true);
        offset += 2;
      } else if (bitDepth === 24) {
        const value = Math.round(sample * 8388607);
        view.setUint8(offset, value & 0xff);
        view.setUint8(offset + 1, (value >> 8) & 0xff);
        view.setUint8(offset + 2, (value >> 16) & 0xff);
        offset += 3;
      } else if (floatFormat) {
        view.setFloat32(offset, sample, true);
        offset += 4;
      } else {
        view.setInt32(offset, Math.round(sample * 2147483647), true);
        offset += 4;
      }
    }
  }
  return new Uint8Array(arrayBuffer);
}
export function buildListChunk(metadata) {
  const entries = [];
  const mapping = {
    title: "INAM",
    artist: "IART",
    album: "IPRD",
    comment: "ICMT",
    copyright: "ICOP",
    software: "ISFT",
    genre: "IGNR",
    date: "ICRD",
  };
  for (const [key, code] of Object.entries(mapping)) {
    if (metadata[key]) {
      const textBytes = [...new TextEncoder().encode(String(metadata[key]))];
      textBytes.push(0);
      if (textBytes.length % 2 === 1) {
        textBytes.push(0);
      }
      const chunk = [];
      for (const ch of code) {
        chunk.push(ch.charCodeAt(0));
      }
      chunk.push(textBytes.length & 0xff, (textBytes.length >> 8) & 0xff, (textBytes.length >> 16) & 0xff, (textBytes.length >> 24) & 0xff);
      chunk.push(...textBytes);
      entries.push(...chunk);
    }
  }
  if (!entries.length) {
    return [];
  }
  const listData = [];
  for (const ch of "INFO") {
    listData.push(ch.charCodeAt(0));
  }
  listData.push(...entries);
  const out = [];
  for (const ch of "LIST") {
    out.push(ch.charCodeAt(0));
  }
  out.push(listData.length & 0xff, (listData.length >> 8) & 0xff, (listData.length >> 16) & 0xff, (listData.length >> 24) & 0xff);
  out.push(...listData);
  if (out.length % 2 === 1) {
    out.push(0);
  }
  return out;
}
export function decodeWav(bytesInput) {
  const bytes = bytesInput instanceof Uint8Array ? bytesInput : Uint8Array.from(bytesInput);
  if (bytes.length < 44) {
    throw new RangeError("WAV file too short");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (readAscii(view, 0, 4) !== "RIFF" || readAscii(view, 8, 4) !== "WAVE") {
    throw new SyntaxError("not a RIFF/WAVE file");
  }
  let offset = 12;
  let format = null;
  let dataOffset = -1;
  let dataSize = 0;
  const metadata = {};
  const chunks = [];
  while (offset + 8 <= bytes.length) {
    const chunkId = readAscii(view, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkStart = offset + 8;
    chunks.push({ id: chunkId, size: chunkSize, offset: chunkStart });
    if (chunkId === "fmt ") {
      format = {
        audioFormat: view.getUint16(chunkStart, true),
        channelCount: view.getUint16(chunkStart + 2, true),
        sampleRate: view.getUint32(chunkStart + 4, true),
        byteRate: view.getUint32(chunkStart + 8, true),
        blockAlign: view.getUint16(chunkStart + 12, true),
        bitDepth: view.getUint16(chunkStart + 14, true),
      };
    } else if (chunkId === "data") {
      dataOffset = chunkStart;
      dataSize = Math.min(chunkSize, bytes.length - chunkStart);
    } else if (chunkId === "LIST" && chunkSize >= 4 && readAscii(view, chunkStart, 4) === "INFO") {
      parseInfoChunk(view, chunkStart + 4, chunkStart + chunkSize, metadata);
    } else if (chunkId === "fact" && chunkSize >= 4) {
      metadata.sampleCount = view.getUint32(chunkStart, true);
    }
    offset = chunkStart + chunkSize + (chunkSize % 2);
  }
  if (!format) {
    throw new SyntaxError("WAV file missing fmt chunk");
  }
  if (dataOffset < 0) {
    throw new SyntaxError("WAV file missing data chunk");
  }
  const bytesPerSample = Math.ceil(format.bitDepth / 8);
  const frameCount = Math.floor(dataSize / (bytesPerSample * format.channelCount));
  const channels = [];
  for (let c = 0; c < format.channelCount; c++) {
    channels.push(new Float32Array(frameCount));
  }
  let position = dataOffset;
  for (let i = 0; i < frameCount; i++) {
    for (let c = 0; c < format.channelCount; c++) {
      let sample = 0;
      if (format.audioFormat === 3 && format.bitDepth === 32) {
        sample = view.getFloat32(position, true);
        position += 4;
      } else if (format.bitDepth === 8) {
        sample = view.getUint8(position) / 127.5 - 1;
        position += 1;
      } else if (format.bitDepth === 16) {
        sample = view.getInt16(position, true) / 32768;
        position += 2;
      } else if (format.bitDepth === 24) {
        let value = view.getUint8(position) | (view.getUint8(position + 1) << 8) | (view.getUint8(position + 2) << 16);
        if (value & 0x800000) {
          value -= 0x1000000;
        }
        sample = value / 8388608;
        position += 3;
      } else if (format.bitDepth === 32) {
        sample = view.getInt32(position, true) / 2147483648;
        position += 4;
      } else {
        throw new RangeError("unsupported WAV bit depth: " + format.bitDepth);
      }
      channels[c][i] = clamp(sample, -1, 1);
    }
  }
  const buffer = bufferFromChannels(format.sampleRate, channels);
  buffer.bitDepth = format.bitDepth;
  buffer.audioFormat = format.audioFormat;
  buffer.metadata = metadata;
  buffer.chunks = chunks;
  return buffer;
}
export function parseInfoChunk(view, start, end, metadata) {
  const reverseMapping = {
    INAM: "title", IART: "artist", IPRD: "album", ICMT: "comment",
    ICOP: "copyright", ISFT: "software", IGNR: "genre", ICRD: "date",
  };
  let offset = start;
  while (offset + 8 <= end) {
    const code = readAscii(view, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    const raw = new Uint8Array(view.buffer, view.byteOffset + dataStart, Math.min(size, end - dataStart));
    const text = new TextDecoder().decode(raw).replace(/\0+$/g, "");
    if (reverseMapping[code]) {
      metadata[reverseMapping[code]] = text;
    } else {
      metadata[code] = text;
    }
    offset = dataStart + size + (size % 2);
  }
  return metadata;
}
export function wavInfo(bytes) {
  const buffer = decodeWav(bytes);
  return {
    sampleRate: buffer.sampleRate,
    channelCount: buffer.channels.length,
    bitDepth: buffer.bitDepth,
    audioFormat: buffer.audioFormat,
    frames: buffer.length,
    durationSec: buffer.duration,
    metadata: buffer.metadata,
    chunks: buffer.chunks,
    fileSizeBytes: bytes.length,
  };
}
export function isWavBytes(bytes) {
  if (!bytes || bytes.length < 12) {
    return false;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return readAscii(view, 0, 4) === "RIFF" && readAscii(view, 8, 4) === "WAVE";
}
export function interleave(buffer) {
  const channelCount = buffer.channels.length;
  const out = new Float32Array(buffer.length * channelCount);
  for (let i = 0; i < buffer.length; i++) {
    for (let c = 0; c < channelCount; c++) {
      out[i * channelCount + c] = buffer.channels[c][i];
    }
  }
  return out;
}
export function deinterleave(samples, channelCount, sampleRate) {
  const frameCount = Math.floor(samples.length / channelCount);
  const channels = [];
  for (let c = 0; c < channelCount; c++) {
    const channel = new Float32Array(frameCount);
    for (let i = 0; i < frameCount; i++) {
      channel[i] = samples[i * channelCount + c];
    }
    channels.push(channel);
  }
  return bufferFromChannels(sampleRate, channels);
}
export function floatToPcm16(samples) {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    out[i] = Math.round(clamp(samples[i], -1, 1) * 32767);
  }
  return out;
}
export function pcm16ToFloat(samples) {
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    out[i] = samples[i] / 32768;
  }
  return out;
}
export function estimateWavSize(buffer, bitDepth = 16) {
  return 44 + buffer.length * buffer.channels.length * (bitDepth / 8);
}
