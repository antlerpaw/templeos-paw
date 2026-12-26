import { clamp, peakLevel, SeededRandom } from './util.mjs';
function writeAscii(view, offset, text) {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
}
function readAscii(view, offset, length) {
  let text = '';
  for (let i = 0; i < length; i++) text += String.fromCharCode(view.getUint8(offset + i));
  return text;
}
export function encodeWav(channels, sampleRate = 48000, options = {}) {
  const channelArrays = Array.isArray(channels) ? channels : [channels];
  const numChannels = channelArrays.length;
  const bitDepth = options.bitDepth ?? 16;
  const floatFormat = options.float ?? bitDepth === 32;
  if (![16, 24, 32].includes(bitDepth)) throw new RangeError(`unsupported bit depth: ${bitDepth}`);
  const frames = channelArrays[0].length;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = frames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, floatFormat ? 3 : 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);
  const dither = options.dither ?? false;
  const random = new SeededRandom(options.ditherSeed ?? 1234);
  let offset = 44;
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < numChannels; channel++) {
      let sample = clamp(channelArrays[channel][frame] ?? 0, -1, 1);
      if (floatFormat && bitDepth === 32) {
        view.setFloat32(offset, sample, true);
        offset += 4;
      } else if (bitDepth === 16) {
        if (dither) sample += (random.next() - random.next()) / 32768;
        const value = Math.round(clamp(sample, -1, 1) * 32767);
        view.setInt16(offset, value, true);
        offset += 2;
      } else if (bitDepth === 24) {
        if (dither) sample += (random.next() - random.next()) / 8388608;
        let value = Math.round(clamp(sample, -1, 1) * 8388607);
        if (value < 0) value += 0x1000000;
        view.setUint8(offset, value & 0xff);
        view.setUint8(offset + 1, (value >> 8) & 0xff);
        view.setUint8(offset + 2, (value >> 16) & 0xff);
        offset += 3;
      } else {
        const value = Math.round(sample * 2147483647);
        view.setInt32(offset, value, true);
        offset += 4;
      }
    }
  }
  return new Uint8Array(buffer);
}
export function decodeWav(bytes) {
  const view = bytes instanceof DataView
    ? bytes
    : new DataView(bytes.buffer, bytes.byteOffset ?? 0, bytes.byteLength);
  if (readAscii(view, 0, 4) !== 'RIFF' || readAscii(view, 8, 4) !== 'WAVE') {
    throw new RangeError('not a RIFF/WAVE file');
  }
  let offset = 12;
  let audioFormat = 1;
  let numChannels = 1;
  let sampleRate = 48000;
  let bitDepth = 16;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= view.byteLength) {
    const chunkId = readAscii(view, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === 'fmt ') {
      audioFormat = view.getUint16(offset + 8, true);
      numChannels = view.getUint16(offset + 10, true);
      sampleRate = view.getUint32(offset + 12, true);
      bitDepth = view.getUint16(offset + 22, true);
    } else if (chunkId === 'data') {
      dataOffset = offset + 8;
      dataSize = chunkSize;
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }
  if (dataOffset < 0) throw new RangeError('WAV data chunk not found');
  const bytesPerSample = bitDepth / 8;
  const frames = Math.floor(dataSize / (numChannels * bytesPerSample));
  const channels = [];
  for (let c = 0; c < numChannels; c++) channels.push(new Float32Array(frames));
  let pos = dataOffset;
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < numChannels; channel++) {
      let sample = 0;
      if (audioFormat === 3 && bitDepth === 32) {
        sample = view.getFloat32(pos, true);
        pos += 4;
      } else if (bitDepth === 16) {
        sample = view.getInt16(pos, true) / 32768;
        pos += 2;
      } else if (bitDepth === 24) {
        let value = view.getUint8(pos) | (view.getUint8(pos + 1) << 8) | (view.getUint8(pos + 2) << 16);
        if (value & 0x800000) value -= 0x1000000;
        sample = value / 8388608;
        pos += 3;
      } else if (bitDepth === 32) {
        sample = view.getInt32(pos, true) / 2147483648;
        pos += 4;
      } else if (bitDepth === 8) {
        sample = (view.getUint8(pos) - 128) / 128;
        pos += 1;
      } else {
        throw new RangeError(`unsupported WAV bit depth: ${bitDepth}`);
      }
      channels[channel][frame] = sample;
    }
  }
  return { channels, sampleRate, bitDepth, audioFormat, frames, durationSeconds: frames / sampleRate };
}
export function wavInfo(bytes) {
  const decoded = decodeWav(bytes);
  return {
    sampleRate: decoded.sampleRate,
    channels: decoded.channels.length,
    bitDepth: decoded.bitDepth,
    frames: decoded.frames,
    durationSeconds: decoded.durationSeconds,
    peak: Math.max(...decoded.channels.map((c) => peakLevel(c))),
  };
}
export function normalizeForExport(buffer, targetPeakDb = -0.3) {
  const peak = peakLevel(buffer);
  const target = Math.pow(10, targetPeakDb / 20);
  const out = new Float32Array(buffer.length);
  if (peak === 0) return out;
  const gain = target / peak;
  for (let i = 0; i < buffer.length; i++) out[i] = clamp(buffer[i] * gain, -1, 1);
  return out;
}
export function trimSilence(buffer, threshold = 0.001) {
  let start = 0;
  let end = buffer.length;
  while (start < end && Math.abs(buffer[start]) < threshold) start++;
  while (end > start && Math.abs(buffer[end - 1]) < threshold) end--;
  return buffer.slice(start, end);
}
export function renderOffline(processor, input, options = {}) {
  const tailSeconds = options.tailSeconds ?? 0;
  const sampleRate = options.sampleRate ?? 48000;
  const tailSamples = Math.round(tailSeconds * sampleRate);
  const extended = new Float32Array(input.length + tailSamples);
  extended.set(input);
  const rendered = processor.process(extended);
  if (options.normalize) return normalizeForExport(rendered, options.targetPeakDb ?? -0.3);
  return rendered;
}
export function renderToWavBytes(processor, input, sampleRate = 48000, options = {}) {
  const rendered = renderOffline(processor, input, { ...options, sampleRate });
  const channels = options.stereo
    ? [rendered, rendered]
    : [rendered];
  return encodeWav(channels, sampleRate, options);
}
export function interleavedToChannels(interleaved, numChannels) {
  const frames = Math.floor(interleaved.length / numChannels);
  const channels = [];
  for (let c = 0; c < numChannels; c++) channels.push(new Float32Array(frames));
  for (let frame = 0; frame < frames; frame++) {
    for (let c = 0; c < numChannels; c++) {
      channels[c][frame] = interleaved[frame * numChannels + c];
    }
  }
  return channels;
}
export function channelsToInterleaved(channels) {
  const frames = channels[0]?.length ?? 0;
  const out = new Float32Array(frames * channels.length);
  for (let frame = 0; frame < frames; frame++) {
    for (let c = 0; c < channels.length; c++) {
      out[frame * channels.length + c] = channels[c][frame];
    }
  }
  return out;
}
