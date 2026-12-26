// WAV (RIFF) writer and reader: PCM 16/24-bit and IEEE float32.
import { clamp, quantizePcm16 } from './dsp.mjs';

function writeAscii(view, offset, text) {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

function readAscii(view, offset, length) {
  let out = '';
  for (let i = 0; i < length; i++) out += String.fromCharCode(view.getUint8(offset + i));
  return out;
}

export const WAV_FORMATS = Object.freeze({
  pcm16: { audioFormat: 1, bitsPerSample: 16 },
  pcm24: { audioFormat: 1, bitsPerSample: 24 },
  float32: { audioFormat: 3, bitsPerSample: 32 },
});

// Encode mono (or interleaved multi-channel) Float32 samples as WAV.
export function encodeWav(samples, options = {}) {
  const sampleRate = options.sampleRate ?? 22050;
  const channels = options.channels ?? 1;
  const formatName = options.format ?? 'pcm16';
  const format = WAV_FORMATS[formatName];
  if (!format) throw new RangeError(`unknown WAV format: ${formatName}`);
  if (!(sampleRate >= 4000 && sampleRate <= 192000)) {
    throw new RangeError(`sample rate out of range: ${sampleRate}`);
  }
  if (!(channels >= 1 && channels <= 8)) {
    throw new RangeError(`channel count out of range: ${channels}`);
  }
  const bytesPerSample = format.bitsPerSample / 8;
  const blockAlign = channels * bytesPerSample;
  const dataBytes = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, format.audioFormat, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, format.bitsPerSample, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataBytes, true);
  if (formatName === 'pcm16') {
    const pcm = options.dither === false
      ? Int16Array.from(samples, (v) => Math.round(clamp(v, -1, 1) * 32767))
      : quantizePcm16(samples, options.seed ?? 987654);
    for (let i = 0; i < pcm.length; i++) view.setInt16(44 + i * 2, pcm[i], true);
  } else if (formatName === 'pcm24') {
    for (let i = 0; i < samples.length; i++) {
      const value = Math.round(clamp(samples[i], -1, 1) * 8388607);
      const offset = 44 + i * 3;
      view.setUint8(offset, value & 0xff);
      view.setUint8(offset + 1, (value >> 8) & 0xff);
      view.setUint8(offset + 2, (value >> 16) & 0xff);
    }
  } else {
    for (let i = 0; i < samples.length; i++) {
      view.setFloat32(44 + i * 4, clamp(samples[i], -1, 1), true);
    }
  }
  return new Uint8Array(buffer);
}

// Parse a WAV file (Uint8Array / ArrayBuffer) back to float samples.
export function decodeWav(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 44) throw new RangeError('WAV too short');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (readAscii(view, 0, 4) !== 'RIFF' || readAscii(view, 8, 4) !== 'WAVE') {
    throw new RangeError('not a RIFF/WAVE file');
  }
  let offset = 12;
  let fmt = null;
  let dataOffset = -1;
  let dataBytes = 0;
  while (offset + 8 <= bytes.length) {
    const chunkId = readAscii(view, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkStart = offset + 8;
    if (chunkId === 'fmt ') {
      fmt = {
        audioFormat: view.getUint16(chunkStart, true),
        channels: view.getUint16(chunkStart + 2, true),
        sampleRate: view.getUint32(chunkStart + 4, true),
        byteRate: view.getUint32(chunkStart + 8, true),
        blockAlign: view.getUint16(chunkStart + 12, true),
        bitsPerSample: view.getUint16(chunkStart + 14, true),
      };
    } else if (chunkId === 'data') {
      dataOffset = chunkStart;
      dataBytes = Math.min(chunkSize, bytes.length - chunkStart);
      break;
    }
    offset = chunkStart + chunkSize + (chunkSize % 2);
  }
  if (!fmt) throw new RangeError('WAV missing fmt chunk');
  if (dataOffset < 0) throw new RangeError('WAV missing data chunk');
  const bytesPerSample = fmt.bitsPerSample / 8;
  const frameCount = Math.floor(dataBytes / (bytesPerSample * fmt.channels));
  const samples = new Float32Array(frameCount * fmt.channels);
  for (let i = 0; i < samples.length; i++) {
    const at = dataOffset + i * bytesPerSample;
    if (fmt.audioFormat === 3 && fmt.bitsPerSample === 32) {
      samples[i] = view.getFloat32(at, true);
    } else if (fmt.bitsPerSample === 16) {
      samples[i] = view.getInt16(at, true) / 32768;
    } else if (fmt.bitsPerSample === 24) {
      let value = view.getUint8(at)
        | (view.getUint8(at + 1) << 8)
        | (view.getUint8(at + 2) << 16);
      if (value & 0x800000) value -= 0x1000000;
      samples[i] = value / 8388608;
    } else if (fmt.bitsPerSample === 8) {
      samples[i] = (view.getUint8(at) - 128) / 128;
    } else {
      throw new RangeError(`unsupported WAV bits per sample: ${fmt.bitsPerSample}`);
    }
  }
  return {
    ...fmt,
    samples,
    frameCount,
    durationMs: (frameCount / fmt.sampleRate) * 1000,
  };
}

export function wavHeaderInfo(input) {
  const decoded = decodeWav(input);
  return {
    audioFormat: decoded.audioFormat,
    channels: decoded.channels,
    sampleRate: decoded.sampleRate,
    bitsPerSample: decoded.bitsPerSample,
    frameCount: decoded.frameCount,
    durationMs: decoded.durationMs,
    byteLength: input.length ?? input.byteLength,
  };
}

// Downmix interleaved channels to mono.
export function toMono(samples, channels) {
  if (channels <= 1) return Float32Array.from(samples);
  const frames = Math.floor(samples.length / channels);
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) sum += samples[i * channels + c];
    out[i] = sum / channels;
  }
  return out;
}
