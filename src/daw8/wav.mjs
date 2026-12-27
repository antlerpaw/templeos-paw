import { clamp } from './util.mjs';
function writeAscii(buffer, offset, text) {
  for (let i = 0; i < text.length; i++) buffer[offset + i] = text.charCodeAt(i);
}
function readAscii(buffer, offset, length) {
  let text = '';
  for (let i = 0; i < length; i++) text += String.fromCharCode(buffer[offset + i]);
  return text;
}
export function encodeWav(audio, options = {}) {
  const bitDepth = options.bitDepth ?? 16;
  const floatFormat = bitDepth === 32 || options.format === 'float';
  const channels = audio.channels;
  const channelCount = channels.length;
  const sampleRate = audio.sampleRate;
  const frameCount = channels[0]?.length || 0;
  const bytesPerSample = floatFormat ? 4 : bitDepth / 8;
  if (![16, 24, 32].includes(bitDepth)) throw new Error('unsupported WAV bit depth: ' + bitDepth);
  const blockAlign = channelCount * bytesPerSample;
  const dataBytes = frameCount * blockAlign;
  const metadata = options.metadata || {};
  const listEntries = [];
  if (metadata.title) listEntries.push(['INAM', metadata.title]);
  if (metadata.artist) listEntries.push(['IART', metadata.artist]);
  if (metadata.comment) listEntries.push(['ICMT', metadata.comment]);
  let listBytes = 0;
  if (listEntries.length) {
    listBytes = 4;
    for (const [, value] of listEntries) {
      const valueBytes = Buffer.byteLength(String(value), 'utf8') + 1;
      listBytes += 8 + valueBytes + (valueBytes % 2);
    }
  }
  const headerBytes = 44;
  const totalBytes = headerBytes + dataBytes + (listEntries.length ? 8 + listBytes : 0);
  const buffer = Buffer.alloc(totalBytes);
  writeAscii(buffer, 0, 'RIFF');
  buffer.writeUInt32LE(totalBytes - 8, 4);
  writeAscii(buffer, 8, 'WAVE');
  writeAscii(buffer, 12, 'fmt ');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(floatFormat ? 3 : 1, 20);
  buffer.writeUInt16LE(channelCount, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * blockAlign, 28);
  buffer.writeUInt16LE(blockAlign, 32);
  buffer.writeUInt16LE(floatFormat ? 32 : bitDepth, 34);
  writeAscii(buffer, 36, 'data');
  buffer.writeUInt32LE(dataBytes, 40);
  let offset = headerBytes;
  for (let frame = 0; frame < frameCount; frame++) {
    for (let channel = 0; channel < channelCount; channel++) {
      const sample = clamp(channels[channel][frame], -1, 1);
      if (floatFormat) {
        buffer.writeFloatLE(sample, offset);
        offset += 4;
      } else if (bitDepth === 16) {
        buffer.writeInt16LE(Math.round(sample * 32767), offset);
        offset += 2;
      } else if (bitDepth === 24) {
        const value = Math.round(sample * 8388607);
        buffer[offset] = value & 0xff;
        buffer[offset + 1] = (value >> 8) & 0xff;
        buffer[offset + 2] = (value >> 16) & 0xff;
        offset += 3;
      }
    }
  }
  if (listEntries.length) {
    writeAscii(buffer, offset, 'LIST');
    buffer.writeUInt32LE(listBytes, offset + 4);
    writeAscii(buffer, offset + 8, 'INFO');
    let cursor = offset + 12;
    for (const [tag, value] of listEntries) {
      const valueBuffer = Buffer.from(String(value) + '\0', 'utf8');
      writeAscii(buffer, cursor, tag);
      buffer.writeUInt32LE(valueBuffer.length, cursor + 4);
      valueBuffer.copy(buffer, cursor + 8);
      cursor += 8 + valueBuffer.length + (valueBuffer.length % 2);
    }
  }
  return buffer;
}
export function decodeWav(buffer) {
  if (!Buffer.isBuffer(buffer)) buffer = Buffer.from(buffer);
  if (buffer.length < 44) throw new Error('WAV buffer too small');
  if (readAscii(buffer, 0, 4) !== 'RIFF' || readAscii(buffer, 8, 4) !== 'WAVE') {
    throw new Error('not a RIFF/WAVE file');
  }
  let offset = 12;
  let format = null;
  let dataStart = -1;
  let dataBytes = 0;
  const metadata = {};
  while (offset + 8 <= buffer.length) {
    const chunkId = readAscii(buffer, offset, 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const chunkStart = offset + 8;
    if (chunkId === 'fmt ') {
      format = {
        audioFormat: buffer.readUInt16LE(chunkStart),
        channelCount: buffer.readUInt16LE(chunkStart + 2),
        sampleRate: buffer.readUInt32LE(chunkStart + 4),
        byteRate: buffer.readUInt32LE(chunkStart + 8),
        blockAlign: buffer.readUInt16LE(chunkStart + 12),
        bitDepth: buffer.readUInt16LE(chunkStart + 14),
      };
    } else if (chunkId === 'data') {
      dataStart = chunkStart;
      dataBytes = Math.min(chunkSize, buffer.length - chunkStart);
    } else if (chunkId === 'LIST' && readAscii(buffer, chunkStart, 4) === 'INFO') {
      let cursor = chunkStart + 4;
      const end = chunkStart + chunkSize;
      while (cursor + 8 <= end) {
        const tag = readAscii(buffer, cursor, 4);
        const size = buffer.readUInt32LE(cursor + 4);
        const value = buffer.toString('utf8', cursor + 8, cursor + 8 + size).replace(/\0.*$/, '');
        if (tag === 'INAM') metadata.title = value;
        if (tag === 'IART') metadata.artist = value;
        if (tag === 'ICMT') metadata.comment = value;
        cursor += 8 + size + (size % 2);
      }
    }
    offset = chunkStart + chunkSize + (chunkSize % 2);
    if (chunkId === 'data' && format) {
      offset = chunkStart + chunkSize + (chunkSize % 2);
    }
  }
  if (!format) throw new Error('WAV fmt chunk missing');
  if (dataStart < 0) throw new Error('WAV data chunk missing');
  const bytesPerSample = Math.ceil(format.bitDepth / 8);
  const frameCount = Math.floor(dataBytes / (bytesPerSample * format.channelCount));
  const channels = Array.from({ length: format.channelCount }, () => new Float32Array(frameCount));
  let cursor = dataStart;
  for (let frame = 0; frame < frameCount; frame++) {
    for (let channel = 0; channel < format.channelCount; channel++) {
      let sample = 0;
      if (format.audioFormat === 3 && format.bitDepth === 32) {
        sample = buffer.readFloatLE(cursor);
      } else if (format.bitDepth === 16) {
        sample = buffer.readInt16LE(cursor) / 32768;
      } else if (format.bitDepth === 24) {
        let value = buffer[cursor] | (buffer[cursor + 1] << 8) | (buffer[cursor + 2] << 16);
        if (value & 0x800000) value -= 0x1000000;
        sample = value / 8388608;
      } else if (format.bitDepth === 8) {
        sample = (buffer[cursor] - 128) / 128;
      } else if (format.bitDepth === 32) {
        sample = buffer.readInt32LE(cursor) / 2147483648;
      } else {
        throw new Error('unsupported WAV bit depth: ' + format.bitDepth);
      }
      channels[channel][frame] = sample;
      cursor += bytesPerSample;
    }
  }
  return {
    sampleRate: format.sampleRate,
    channels,
    bitDepth: format.bitDepth,
    audioFormat: format.audioFormat,
    frameCount,
    duration: frameCount / format.sampleRate,
    metadata,
  };
}
export function wavInfo(buffer) {
  const decoded = decodeWav(buffer);
  return {
    sampleRate: decoded.sampleRate,
    channelCount: decoded.channels.length,
    bitDepth: decoded.bitDepth,
    frameCount: decoded.frameCount,
    duration: decoded.duration,
    metadata: decoded.metadata,
    byteLength: buffer.length,
  };
}
export function estimateWavBytes(durationSec, sampleRate, channelCount, bitDepth = 16) {
  return 44 + Math.round(durationSec * sampleRate) * channelCount * (bitDepth / 8);
}
