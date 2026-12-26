import { clamp, interleave, deinterleave } from './util.mjs';
export function floatToInt16(sample) {
  const clamped = clamp(sample, -1, 1);
  return clamped < 0
    ? Math.round(clamped * 32768)
    : Math.round(clamped * 32767);
}
export function int16ToFloat(value) {
  const v = clamp(Math.round(value), -32768, 32767);
  return v < 0 ? v / 32768 : v / 32767;
}
function writeAscii(view, offset, text) {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}
function readAscii(view, offset, length) {
  let text = '';
  for (let i = 0; i < length; i++) {
    text += String.fromCharCode(view.getUint8(offset + i));
  }
  return text;
}
export function encodeWavPcm16(channels, sampleRate = 44100) {
  const channelArrays = Array.isArray(channels) ? channels : [channels];
  if (channelArrays.length < 1 || channelArrays.length > 8) {
    throw new RangeError('channel count must be 1..8');
  }
  const frames = channelArrays[0].length;
  for (const ch of channelArrays) {
    if (ch.length !== frames) throw new RangeError('channel lengths differ');
  }
  const numChannels = channelArrays.length;
  const bitsPerSample = 16;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = frames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);
  let offset = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < numChannels; c++) {
      view.setInt16(offset, floatToInt16(channelArrays[c][i]), true);
      offset += 2;
    }
  }
  return new Uint8Array(buffer);
}
export function encodeWavMono(samples, sampleRate = 44100) {
  return encodeWavPcm16([samples], sampleRate);
}
export function encodeWavStereo(left, right, sampleRate = 44100) {
  return encodeWavPcm16([left, right], sampleRate);
}
export function parseWavHeader(bytes) {
  if (bytes.length < 44) throw new RangeError('wav too short');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riff = readAscii(view, 0, 4);
  const wave = readAscii(view, 8, 4);
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new RangeError('not a RIFF/WAVE file');
  }
  let offset = 12;
  let fmt = null;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= bytes.length) {
    const id = readAscii(view, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'fmt ') {
      fmt = {
        audioFormat: view.getUint16(body, true),
        numChannels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        byteRate: view.getUint32(body + 8, true),
        blockAlign: view.getUint16(body + 12, true),
        bitsPerSample: view.getUint16(body + 14, true),
      };
    } else if (id === 'data') {
      dataOffset = body;
      dataSize = Math.min(size, bytes.length - body);
      break;
    }
    offset = body + size + (size % 2);
  }
  if (!fmt) throw new RangeError('missing fmt chunk');
  if (dataOffset < 0) throw new RangeError('missing data chunk');
  return {
    riffSize: view.getUint32(4, true),
    ...fmt,
    dataOffset,
    dataSize,
    frames: fmt.blockAlign > 0
      ? Math.floor(dataSize / fmt.blockAlign) : 0,
    durationSeconds: fmt.sampleRate > 0 && fmt.blockAlign > 0
      ? dataSize / fmt.blockAlign / fmt.sampleRate : 0,
  };
}
export function decodeWavPcm16(bytes) {
  const header = parseWavHeader(bytes);
  if (header.audioFormat !== 1) {
    throw new RangeError(`unsupported wav format ${header.audioFormat}`);
  }
  if (header.bitsPerSample !== 16) {
    throw new RangeError(`unsupported bits ${header.bitsPerSample}`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const channels = [];
  for (let c = 0; c < header.numChannels; c++) {
    channels.push(new Float32Array(header.frames));
  }
  let offset = header.dataOffset;
  for (let i = 0; i < header.frames; i++) {
    for (let c = 0; c < header.numChannels; c++) {
      channels[c][i] = int16ToFloat(view.getInt16(offset, true));
      offset += 2;
    }
  }
  return { header, channels, sampleRate: header.sampleRate };
}
export function verifyWavPcm16(bytes, expected = {}) {
  const errors = [];
  let header;
  try {
    header = parseWavHeader(bytes);
  } catch (err) {
    return { ok: false, errors: [String(err.message ?? err)], header: null };
  }
  if (header.audioFormat !== 1) errors.push('audioFormat is not PCM (1)');
  if (header.bitsPerSample !== 16) errors.push('bitsPerSample is not 16');
  if (header.blockAlign !== header.numChannels * 2) {
    errors.push('blockAlign mismatch');
  }
  if (header.byteRate !== header.sampleRate * header.blockAlign) {
    errors.push('byteRate mismatch');
  }
  if (header.riffSize !== bytes.length - 8) {
    errors.push('riffSize mismatch');
  }
  if (header.dataSize % header.blockAlign !== 0) {
    errors.push('dataSize not frame aligned');
  }
  if (expected.sampleRate !== undefined &&
      header.sampleRate !== expected.sampleRate) {
    errors.push('sampleRate mismatch');
  }
  if (expected.numChannels !== undefined &&
      header.numChannels !== expected.numChannels) {
    errors.push('numChannels mismatch');
  }
  if (expected.frames !== undefined && header.frames !== expected.frames) {
    errors.push('frames mismatch');
  }
  return { ok: errors.length === 0, errors, header };
}
export function wavDurationSeconds(bytes) {
  return parseWavHeader(bytes).durationSeconds;
}
export function samplesToInt16Bytes(samples) {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i++) {
    view.setInt16(i * 2, floatToInt16(samples[i]), true);
  }
  return bytes;
}
export function int16BytesToSamples(bytes) {
  if (bytes.length % 2 !== 0) throw new RangeError('odd byte count');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float32Array(bytes.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = int16ToFloat(view.getInt16(i * 2, true));
  }
  return out;
}
export function ditheredFloatToInt16(sample, rand) {
  const dither = (rand() - rand()) / 32768;
  return floatToInt16(sample + dither);
}
export function encodeWavWithDither(channels, sampleRate, rand) {
  const channelArrays = Array.isArray(channels) ? channels : [channels];
  const dithered = channelArrays.map((ch) => {
    const out = new Float32Array(ch.length);
    for (let i = 0; i < ch.length; i++) {
      out[i] = int16ToFloat(ditheredFloatToInt16(ch[i], rand));
    }
    return out;
  });
  return encodeWavPcm16(dithered, sampleRate);
}
export function interleavedToWav(interleaved, numChannels, sampleRate) {
  const channels = deinterleave(interleaved, numChannels);
  return encodeWavPcm16(channels, sampleRate);
}
export function wavToInterleaved(bytes) {
  const { channels } = decodeWavPcm16(bytes);
  if (channels.length === 1) return channels[0];
  if (channels.length === 2) return interleave(channels[0], channels[1]);
  const frames = channels[0].length;
  const out = new Float32Array(frames * channels.length);
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels.length; c++) {
      out[i * channels.length + c] = channels[c][i];
    }
  }
  return out;
}
