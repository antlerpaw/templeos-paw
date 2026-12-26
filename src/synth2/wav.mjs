import { clamp, peakOf, rmsOf, zeroCrossingRate, normalizeBuffer } from "./core.mjs";
import { PolySynth } from "./synth.mjs";
export function encodeWav(left, right, sampleRate = 44100, bitDepth = 16) {
  const channels = right ? 2 : 1;
  const frames = left.length;
  const bytesPerSample = bitDepth === 32 ? 4 : bitDepth === 24 ? 3 : 2;
  const blockAlign = channels * bytesPerSample;
  const dataBytes = frames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const writeAscii = (offset, text) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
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
  view.setUint32(40, dataBytes, true);
  let offset = 44;
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < channels; ch++) {
      const sample = clamp(ch === 0 ? left[i] : right[i], -1, 1);
      if (bitDepth === 32) {
        view.setFloat32(offset, sample, true);
        offset += 4;
      } else if (bitDepth === 24) {
        const value = Math.round(sample * 8388607);
        view.setUint8(offset, value & 0xff);
        view.setUint8(offset + 1, (value >> 8) & 0xff);
        view.setUint8(offset + 2, (value >> 16) & 0xff);
        offset += 3;
      } else if (bitDepth === 16) {
        view.setInt16(offset, Math.round(sample * 32767), true);
        offset += 2;
      } else if (bitDepth === 8) {
        view.setUint8(offset, Math.round((sample + 1) * 127.5));
        offset += 1;
      } else {
        throw new RangeError("unsupported bit depth " + bitDepth);
      }
    }
  }
  return new Uint8Array(buffer);
}
export function decodeWav(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const readAscii = (offset, length) => {
    let text = "";
    for (let i = 0; i < length; i++) text += String.fromCharCode(view.getUint8(offset + i));
    return text;
  };
  if (readAscii(0, 4) !== "RIFF" || readAscii(8, 4) !== "WAVE") throw new RangeError("not a WAV file");
  let offset = 12;
  let format = null;
  let dataOffset = -1;
  let dataLength = 0;
  while (offset + 8 <= bytes.length) {
    const chunkId = readAscii(offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === "fmt ") {
      format = {
        audioFormat: view.getUint16(offset + 8, true),
        channels: view.getUint16(offset + 10, true),
        sampleRate: view.getUint32(offset + 12, true),
        bitsPerSample: view.getUint16(offset + 22, true),
      };
    } else if (chunkId === "data") {
      dataOffset = offset + 8;
      dataLength = chunkSize;
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }
  if (!format || dataOffset < 0) throw new RangeError("missing fmt or data chunk");
  const bytesPerSample = format.bitsPerSample / 8;
  const frames = Math.floor(dataLength / (bytesPerSample * format.channels));
  const left = new Float32Array(frames);
  const right = format.channels > 1 ? new Float32Array(frames) : null;
  let pos = dataOffset;
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < format.channels; ch++) {
      let sample = 0;
      if (format.audioFormat === 3 && format.bitsPerSample === 32) sample = view.getFloat32(pos, true);
      else if (format.bitsPerSample === 16) sample = view.getInt16(pos, true) / 32767;
      else if (format.bitsPerSample === 24) {
        let value = view.getUint8(pos) | (view.getUint8(pos + 1) << 8) | (view.getUint8(pos + 2) << 16);
        if (value & 0x800000) value -= 0x1000000;
        sample = value / 8388607;
      } else if (format.bitsPerSample === 8) sample = view.getUint8(pos) / 127.5 - 1;
      else if (format.bitsPerSample === 32) sample = view.getInt32(pos, true) / 2147483647;
      pos += bytesPerSample;
      if (ch === 0) left[i] = sample;
      else if (ch === 1 && right) right[i] = sample;
    }
  }
  return { left, right, sampleRate: format.sampleRate, channels: format.channels, bitsPerSample: format.bitsPerSample, frames };
}
export function analyzeBuffer(buf, sampleRate = 44100) {
  const peak = peakOf(buf);
  const rms = rmsOf(buf);
  let peakIndex = 0;
  for (let i = 0; i < buf.length; i++) if (Math.abs(buf[i]) === peak) { peakIndex = i; break; }
  return {
    frames: buf.length,
    seconds: buf.length / sampleRate,
    peak,
    peakDb: peak > 0 ? 20 * Math.log10(peak) : -Infinity,
    rms,
    rmsDb: rms > 0 ? 20 * Math.log10(rms) : -Infinity,
    crestFactorDb: rms > 0 && peak > 0 ? 20 * Math.log10(peak / rms) : 0,
    zeroCrossingRate: zeroCrossingRate(buf),
    peakTimeSeconds: peakIndex / sampleRate,
    dcOffset: buf.length ? buf.reduce((a, b) => a + b, 0) / buf.length : 0,
  };
}
export function dominantFrequency(buf, sampleRate = 44100, minHz = 30, maxHz = 8000) {
  const windowed = new Float32Array(buf.length);
  for (let i = 0; i < buf.length; i++) {
    const window = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / Math.max(1, buf.length - 1));
    windowed[i] = buf[i] * window;
  }
  let bestFreq = minHz;
  let bestMag = -1;
  const step = Math.max(1, Math.floor(sampleRate / buf.length));
  for (let freq = minHz; freq <= maxHz; freq += step) {
    let re = 0;
    let im = 0;
    const angleStep = 2 * Math.PI * freq / sampleRate;
    for (let i = 0; i < windowed.length; i++) {
      re += windowed[i] * Math.cos(angleStep * i);
      im -= windowed[i] * Math.sin(angleStep * i);
    }
    const mag = re * re + im * im;
    if (mag > bestMag) { bestMag = mag; bestFreq = freq; }
  }
  return bestFreq;
}
export function renderEventsOffline(patch, events, seconds, sampleRate = 44100, options = {}) {
  const synth = new PolySynth(sampleRate, { patch, maxVoices: options.maxVoices ?? 16 });
  const total = Math.round(seconds * sampleRate);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  const scheduled = [];
  for (const event of events) {
    const start = Math.round((event.timeSeconds ?? 0) * sampleRate);
    const gate = Math.round((event.gateSeconds ?? event.durationSeconds ?? 0.4) * sampleRate);
    for (const note of event.notes ?? []) {
      scheduled.push({ sample: start, type: "on", note, velocity: event.velocity ?? 96 });
      scheduled.push({ sample: start + gate, type: "off", note });
    }
  }
  scheduled.sort((a, b) => a.sample - b.sample || (a.type === "off" ? -1 : 1));
  let cursor = 0;
  for (let i = 0; i < total; i++) {
    while (cursor < scheduled.length && scheduled[cursor].sample <= i) {
      const item = scheduled[cursor++];
      if (item.type === "on") synth.noteOn(item.note, item.velocity);
      else synth.noteOff(item.note);
    }
    const frame = synth.process();
    left[i] = frame.left;
    right[i] = frame.right;
  }
  if (options.normalize) {
    return { left: normalizeBuffer(left, 0.95), right: normalizeBuffer(right, 0.95), sampleRate };
  }
  return { left, right, sampleRate };
}
export function mixToMono(left, right) {
  const out = new Float32Array(left.length);
  for (let i = 0; i < left.length; i++) out[i] = (left[i] + (right ? right[i] : left[i])) / 2;
  return out;
}
export function trimSilence(buf, threshold = 0.001) {
  let start = 0;
  let end = buf.length;
  while (start < end && Math.abs(buf[start]) < threshold) start++;
  while (end > start && Math.abs(buf[end - 1]) < threshold) end--;
  return buf.slice(start, end);
}
