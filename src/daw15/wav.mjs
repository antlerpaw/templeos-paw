import {
  assertSampleRate,
  clamp,
  mulberry32,
  peakOf,
} from './util.mjs';

export function interleave(channels) {
  const channelCount = channels.length;
  const frames = channels[0]?.length ?? 0;
  const out = new Float32Array(frames * channelCount);
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < channelCount; channel++) {
      out[frame * channelCount + channel] = channels[channel][frame];
    }
  }
  return out;
}

export function deinterleave(interleaved, channelCount) {
  const frames = Math.floor(interleaved.length / channelCount);
  const channels = [];
  for (let channel = 0; channel < channelCount; channel++) {
    channels.push(new Float32Array(frames));
  }
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < channelCount; channel++) {
      channels[channel][frame] = interleaved[frame * channelCount + channel];
    }
  }
  return channels;
}

export function quantizeSample(value, bitDepth, ditherAmount = 0, rng = null) {
  const maxInt = Math.pow(2, bitDepth - 1) - 1;
  let sample = clamp(value, -1, 1);
  if (ditherAmount > 0 && rng) {
    const lsb = 1 / maxInt;
    const tpdf = (rng() + rng() - 1) * lsb * ditherAmount;
    sample += tpdf;
  }
  return clamp(Math.round(sample * maxInt), -maxInt - 1, maxInt);
}

export function encodeWav(options = {}) {
  const channels = options.channels
    ?? (options.left && options.right
      ? [options.left, options.right]
      : [options.mono ?? new Float32Array(0)]);
  const sampleRate = assertSampleRate(options.sampleRate ?? 44100);
  const bitDepth = options.bitDepth ?? 16;
  if (![8, 16, 24, 32].includes(bitDepth)) {
    throw new RangeError('bitDepth must be 8, 16, 24 or 32');
  }
  const isFloat = options.float ?? bitDepth === 32;
  const channelCount = channels.length;
  const frames = channels[0]?.length ?? 0;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = channelCount * bytesPerSample;
  const dataBytes = frames * blockAlign;
  const headerBytes = 44;
  const buffer = new ArrayBuffer(headerBytes + dataBytes);
  const view = new DataView(buffer);
  const writeAscii = (offset, text) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, isFloat ? 3 : 1, true);
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);
  const rng = options.dither ? mulberry32(options.ditherSeed ?? 99) : null;
  const ditherAmount = options.dither ? (options.ditherAmount ?? 1) : 0;
  let offset = headerBytes;
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < channelCount; channel++) {
      const sample = channels[channel][frame];
      if (isFloat) {
        view.setFloat32(offset, clamp(sample, -1.5, 1.5), true);
      } else if (bitDepth === 8) {
        const quantized = quantizeSample(sample, 8, ditherAmount, rng);
        view.setUint8(offset, quantized + 128);
      } else if (bitDepth === 16) {
        const quantized = quantizeSample(sample, 16, ditherAmount, rng);
        view.setInt16(offset, quantized, true);
      } else if (bitDepth === 24) {
        const quantized = quantizeSample(sample, 24, ditherAmount, rng);
        view.setUint8(offset, quantized & 0xff);
        view.setUint8(offset + 1, (quantized >> 8) & 0xff);
        view.setUint8(offset + 2, (quantized >> 16) & 0xff);
      } else {
        const quantized = quantizeSample(sample, 32, ditherAmount, rng);
        view.setInt32(offset, quantized, true);
      }
      offset += bytesPerSample;
    }
  }
  return new Uint8Array(buffer);
}

export function decodeWav(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const readAscii = (offset, length) => {
    let text = '';
    for (let i = 0; i < length; i++) {
      text += String.fromCharCode(data[offset + i]);
    }
    return text;
  };
  if (data.length < 44 || readAscii(0, 4) !== 'RIFF' || readAscii(8, 4) !== 'WAVE') {
    throw new RangeError('not a WAV file');
  }
  let pos = 12;
  let format = null;
  let dataStart = -1;
  let dataLength = 0;
  const extraChunks = [];
  while (pos + 8 <= data.length) {
    const chunkId = readAscii(pos, 4);
    const chunkSize = view.getUint32(pos + 4, true);
    const chunkData = pos + 8;
    if (chunkId === 'fmt ') {
      format = {
        audioFormat: view.getUint16(chunkData, true),
        channelCount: view.getUint16(chunkData + 2, true),
        sampleRate: view.getUint32(chunkData + 4, true),
        byteRate: view.getUint32(chunkData + 8, true),
        blockAlign: view.getUint16(chunkData + 12, true),
        bitDepth: view.getUint16(chunkData + 14, true),
      };
    } else if (chunkId === 'data') {
      dataStart = chunkData;
      dataLength = chunkSize;
    } else {
      extraChunks.push({ id: chunkId, size: chunkSize });
    }
    pos = chunkData + chunkSize + (chunkSize % 2);
  }
  if (!format || dataStart < 0) {
    throw new RangeError('WAV missing fmt or data chunk');
  }
  const bytesPerSample = format.bitDepth / 8;
  const frames = Math.floor(dataLength / (bytesPerSample * format.channelCount));
  const channels = [];
  for (let channel = 0; channel < format.channelCount; channel++) {
    channels.push(new Float32Array(frames));
  }
  const isFloat = format.audioFormat === 3;
  let offset = dataStart;
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < format.channelCount; channel++) {
      let sample;
      if (isFloat && format.bitDepth === 32) {
        sample = view.getFloat32(offset, true);
      } else if (format.bitDepth === 8) {
        sample = (data[offset] - 128) / 128;
      } else if (format.bitDepth === 16) {
        sample = view.getInt16(offset, true) / 32767;
      } else if (format.bitDepth === 24) {
        let value = data[offset] | (data[offset + 1] << 8) | (data[offset + 2] << 16);
        if (value & 0x800000) {
          value -= 0x1000000;
        }
        sample = value / 8388607;
      } else if (format.bitDepth === 32) {
        sample = view.getInt32(offset, true) / 2147483647;
      } else {
        throw new RangeError(`unsupported WAV bit depth ${format.bitDepth}`);
      }
      channels[channel][frame] = sample;
      offset += bytesPerSample;
    }
  }
  return {
    channels,
    sampleRate: format.sampleRate,
    bitDepth: format.bitDepth,
    isFloat,
    channelCount: format.channelCount,
    frames,
    durationSeconds: frames / format.sampleRate,
    extraChunks,
  };
}

export function resampleLinear(buffer, fromRate, toRate) {
  assertSampleRate(fromRate);
  assertSampleRate(toRate);
  if (fromRate === toRate) {
    return Float32Array.from(buffer);
  }
  const outLength = Math.round(buffer.length * toRate / fromRate);
  const out = new Float32Array(outLength);
  const step = fromRate / toRate;
  for (let i = 0; i < outLength; i++) {
    const position = i * step;
    const index = Math.floor(position);
    const frac = position - index;
    const a = buffer[Math.min(index, buffer.length - 1)];
    const b = buffer[Math.min(index + 1, buffer.length - 1)];
    out[i] = a + (b - a) * frac;
  }
  return out;
}

// Windowed-sinc resampler with a Blackman window; cutoff tracks the
// lower of the two Nyquist frequencies so downsampling anti-aliases.
export function resampleSinc(buffer, fromRate, toRate, options = {}) {
  assertSampleRate(fromRate);
  assertSampleRate(toRate);
  if (fromRate === toRate) {
    return Float32Array.from(buffer);
  }
  const halfWidth = options.halfWidth ?? 16;
  const cutoff = Math.min(1, toRate / fromRate) * 0.92;
  const outLength = Math.round(buffer.length * toRate / fromRate);
  const out = new Float32Array(outLength);
  const step = fromRate / toRate;
  for (let i = 0; i < outLength; i++) {
    const centre = i * step;
    const start = Math.max(0, Math.ceil(centre - halfWidth / cutoff));
    const end = Math.min(buffer.length - 1, Math.floor(centre + halfWidth / cutoff));
    let sum = 0;
    let weightSum = 0;
    for (let j = start; j <= end; j++) {
      const distance = (j - centre) * cutoff;
      const windowArgument = (j - centre) * cutoff / halfWidth;
      if (Math.abs(windowArgument) >= 1) {
        continue;
      }
      const sinc = Math.abs(distance) < 1e-9
        ? 1
        : Math.sin(Math.PI * distance) / (Math.PI * distance);
      const window = 0.42 - 0.5 * Math.cos(Math.PI * (windowArgument + 1))
        + 0.08 * Math.cos(2 * Math.PI * (windowArgument + 1));
      const weight = sinc * window;
      sum += buffer[j] * weight;
      weightSum += weight;
    }
    out[i] = weightSum !== 0 ? sum / weightSum : 0;
  }
  return out;
}

export function normalizeStereo(left, right, targetPeak = 0.95) {
  const peak = Math.max(peakOf(left), peakOf(right));
  if (peak <= 1e-12) {
    return { gain: 1, peakBefore: peak };
  }
  const gain = targetPeak / peak;
  for (let i = 0; i < left.length; i++) {
    left[i] *= gain;
  }
  for (let i = 0; i < right.length; i++) {
    right[i] *= gain;
  }
  return { gain, peakBefore: peak };
}

export function applyFades(left, right, sampleRate, fadeInMs = 5, fadeOutMs = 40) {
  const fadeIn = Math.min(left.length, Math.round(fadeInMs / 1000 * sampleRate));
  const fadeOut = Math.min(left.length, Math.round(fadeOutMs / 1000 * sampleRate));
  for (let i = 0; i < fadeIn; i++) {
    const gain = i / fadeIn;
    left[i] *= gain;
    right[i] *= gain;
  }
  for (let i = 0; i < fadeOut; i++) {
    const gain = i / fadeOut;
    const index = left.length - 1 - i;
    left[index] *= gain;
    right[index] *= gain;
  }
  return { left, right };
}

export function trimSilence(channels, thresholdDb = -60) {
  const threshold = Math.pow(10, thresholdDb / 20);
  const frames = channels[0]?.length ?? 0;
  let start = 0;
  let end = frames - 1;
  const framePeak = (frame) => Math.max(
    ...channels.map((channel) => Math.abs(channel[frame])),
  );
  while (start < frames && framePeak(start) < threshold) {
    start++;
  }
  while (end > start && framePeak(end) < threshold) {
    end--;
  }
  return {
    channels: channels.map((channel) => channel.slice(start, end + 1)),
    startFrame: start,
    endFrame: end,
    trimmedFrames: frames - (end - start + 1),
  };
}

export function mixBuffers(buffers, gains = null) {
  const length = Math.max(...buffers.map((buffer) => buffer.length), 0);
  const out = new Float32Array(length);
  buffers.forEach((buffer, index) => {
    const gain = gains?.[index] ?? 1;
    for (let i = 0; i < buffer.length; i++) {
      out[i] += buffer[i] * gain;
    }
  });
  return out;
}

export function concatBuffers(buffers, crossfadeSamples = 0) {
  if (buffers.length === 0) {
    return new Float32Array(0);
  }
  let total = buffers.reduce((sum, buffer) => sum + buffer.length, 0);
  total -= crossfadeSamples * (buffers.length - 1);
  const out = new Float32Array(Math.max(0, total));
  let position = 0;
  buffers.forEach((buffer, bufferIndex) => {
    for (let i = 0; i < buffer.length; i++) {
      const target = position + i;
      if (target >= out.length) {
        break;
      }
      if (bufferIndex > 0 && i < crossfadeSamples) {
        const t = i / crossfadeSamples;
        out[target] = out[target] * (1 - t) + buffer[i] * t;
      } else {
        out[target] += buffer[i];
      }
    }
    position += buffer.length - crossfadeSamples;
  });
  return out;
}

export function wavInfo(bytes) {
  const decoded = decodeWav(bytes);
  return {
    sampleRate: decoded.sampleRate,
    bitDepth: decoded.bitDepth,
    channelCount: decoded.channelCount,
    frames: decoded.frames,
    durationSeconds: decoded.durationSeconds,
    peak: Math.max(...decoded.channels.map((channel) => peakOf(channel))),
    isFloat: decoded.isFloat,
  };
}
