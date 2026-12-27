import { clamp, peakOf } from "./util.mjs";
export function encodeWav(left, right, options = {}) {
  const sampleRate = options.sampleRate ?? 44100;
  const bitDepth = options.bitDepth ?? 16;
  const channels = right ? 2 : 1;
  const frames = left.length;
  const bytesPerSample = bitDepth === 32 ? 4 : bitDepth / 8;
  const blockAlign = channels * bytesPerSample;
  const dataSize = frames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeAscii = (offset, text) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, bitDepth === 32 ? 3 : 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);
  let offset = 44;
  const dither = options.dither ?? false;
  let rngState = (options.seed ?? 99) >>> 0;
  const nextRandom = () => {
    rngState ^= rngState << 13; rngState >>>= 0;
    rngState ^= rngState >> 17;
    rngState ^= rngState << 5; rngState >>>= 0;
    return rngState / 4294967296;
  };
  for (let i = 0; i < frames; i++) {
    const samples = channels === 2 ? [left[i], right[i]] : [left[i]];
    for (const raw of samples) {
      let sample = clamp(raw, -1, 1);
      if (dither && bitDepth < 32) {
        const lsb = 1 / Math.pow(2, bitDepth - 1);
        sample += (nextRandom() + nextRandom() - 1) * lsb;
        sample = clamp(sample, -1, 1);
      }
      if (bitDepth === 16) {
        view.setInt16(offset, Math.round(sample * 32767), true);
        offset += 2;
      } else if (bitDepth === 24) {
        const value = Math.round(sample * 8388607);
        view.setUint8(offset, value & 255);
        view.setUint8(offset + 1, (value >> 8) & 255);
        view.setUint8(offset + 2, (value >> 16) & 255);
        offset += 3;
      } else if (bitDepth === 32) {
        view.setFloat32(offset, sample, true);
        offset += 4;
      } else if (bitDepth === 8) {
        view.setUint8(offset, Math.round((sample + 1) * 127.5));
        offset += 1;
      } else {
        throw new Error(`unsupported WAV bit depth: ${bitDepth}`);
      }
    }
  }
  return new Uint8Array(buffer);
}
export function decodeWav(bytesInput) {
  const bytes = bytesInput instanceof Uint8Array ? bytesInput : new Uint8Array(bytesInput);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const readAscii = (offset, len) => String.fromCharCode(...bytes.subarray(offset, offset + len));
  if (readAscii(0, 4) !== "RIFF" || readAscii(8, 4) !== "WAVE") {
    throw new Error("not a WAV file");
  }
  let pos = 12;
  let format = null;
  let dataOffset = -1;
  let dataSize = 0;
  while (pos + 8 <= bytes.length) {
    const chunkId = readAscii(pos, 4);
    const chunkSize = view.getUint32(pos + 4, true);
    if (chunkId === "fmt ") {
      format = {
        audioFormat: view.getUint16(pos + 8, true),
        channels: view.getUint16(pos + 10, true),
        sampleRate: view.getUint32(pos + 12, true),
        bitDepth: view.getUint16(pos + 22, true),
      };
    } else if (chunkId === "data") {
      dataOffset = pos + 8;
      dataSize = chunkSize;
      break;
    }
    pos += 8 + chunkSize + (chunkSize % 2);
  }
  if (!format || dataOffset < 0) throw new Error("WAV missing fmt or data chunk");
  const bytesPerSample = format.bitDepth / 8;
  const frames = Math.floor(dataSize / (format.channels * bytesPerSample));
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  let offset = dataOffset;
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < format.channels; ch++) {
      let sample;
      if (format.bitDepth === 16) {
        sample = view.getInt16(offset, true) / 32767;
        offset += 2;
      } else if (format.bitDepth === 24) {
        let value = bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
        if (value & 0x800000) value -= 0x1000000;
        sample = value / 8388607;
        offset += 3;
      } else if (format.bitDepth === 32 && format.audioFormat === 3) {
        sample = view.getFloat32(offset, true);
        offset += 4;
      } else if (format.bitDepth === 32) {
        sample = view.getInt32(offset, true) / 2147483647;
        offset += 4;
      } else if (format.bitDepth === 8) {
        sample = bytes[offset] / 127.5 - 1;
        offset += 1;
      } else {
        throw new Error(`unsupported WAV bit depth: ${format.bitDepth}`);
      }
      if (ch === 0) left[i] = sample;
      if (ch === 1) right[i] = sample;
    }
    if (format.channels === 1) right[i] = left[i];
  }
  return {
    left, right, frames,
    sampleRate: format.sampleRate,
    channels: format.channels,
    bitDepth: format.bitDepth,
    durationSec: frames / format.sampleRate,
    peak: Math.max(peakOf(left), peakOf(right)),
  };
}
export function wavInfo(bytes) {
  const decoded = decodeWav(bytes);
  return {
    sampleRate: decoded.sampleRate,
    channels: decoded.channels,
    bitDepth: decoded.bitDepth,
    frames: decoded.frames,
    durationSec: decoded.durationSec,
    peak: decoded.peak,
    fileBytes: bytes.length,
  };
}
