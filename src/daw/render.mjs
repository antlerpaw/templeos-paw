import { Biquad, clamp, interpolateCubic, makeRng, normalizeBuffer, bufferPeak, bufferRms, gainToDb } from "./dsp.mjs";
export function encodeWav(channels, sampleRate, options = {}) {
  const bitDepth = options.bitDepth ?? 16;
  const floatFormat = options.float ?? false;
  if (!Array.isArray(channels) || channels.length === 0) throw new Error("channels must be non-empty array");
  const channelCount = channels.length;
  const frameCount = channels[0].length;
  for (const channel of channels) {
    if (channel.length !== frameCount) throw new Error("all channels must have equal length");
  }
  const bytesPerSample = floatFormat ? 4 : bitDepth / 8;
  if (!floatFormat && ![8, 16, 24, 32].includes(bitDepth)) throw new RangeError("unsupported bit depth " + bitDepth);
  const blockAlign = channelCount * bytesPerSample;
  const dataSize = frameCount * blockAlign;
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
  view.setUint16(20, floatFormat ? 3 : 1, true);
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, floatFormat ? 32 : bitDepth, true);
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);
  let offset = 44;
  const rng = makeRng(options.ditherSeed ?? 99);
  const dither = options.dither ?? false;
  for (let frame = 0; frame < frameCount; frame++) {
    for (let channel = 0; channel < channelCount; channel++) {
      let sample = clamp(channels[channel][frame], -1, 1);
      if (dither && !floatFormat) {
        const lsb = 1 / Math.pow(2, bitDepth - 1);
        sample = clamp(sample + (rng() + rng() - 1) * lsb, -1, 1);
      }
      if (floatFormat) {
        view.setFloat32(offset, sample, true);
        offset += 4;
      } else if (bitDepth === 8) {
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
      } else if (bitDepth === 32) {
        view.setInt32(offset, Math.round(sample * 2147483647), true);
        offset += 4;
      }
    }
  }
  return new Uint8Array(buffer);
}
export function decodeWav(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const readAscii = (offset, length) => {
    let out = "";
    for (let i = 0; i < length; i++) out += String.fromCharCode(bytes[offset + i]);
    return out;
  };
  if (bytes.length < 44 || readAscii(0, 4) !== "RIFF" || readAscii(8, 4) !== "WAVE") {
    throw new Error("not a RIFF/WAVE file");
  }
  let offset = 12;
  let format = null;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= bytes.length) {
    const chunkId = readAscii(offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkStart = offset + 8;
    if (chunkId === "fmt ") {
      format = {
        audioFormat: view.getUint16(chunkStart, true),
        channelCount: view.getUint16(chunkStart + 2, true),
        sampleRate: view.getUint32(chunkStart + 4, true),
        bitsPerSample: view.getUint16(chunkStart + 14, true),
      };
    } else if (chunkId === "data") {
      dataOffset = chunkStart;
      dataSize = Math.min(chunkSize, bytes.length - chunkStart);
    }
    offset = chunkStart + chunkSize + (chunkSize % 2);
  }
  if (!format) throw new Error("missing fmt chunk");
  if (dataOffset < 0) throw new Error("missing data chunk");
  const bytesPerSample = format.bitsPerSample / 8;
  const blockAlign = format.channelCount * bytesPerSample;
  const frameCount = Math.floor(dataSize / blockAlign);
  const channels = [];
  for (let c = 0; c < format.channelCount; c++) channels.push(new Float32Array(frameCount));
  let pos = dataOffset;
  for (let frame = 0; frame < frameCount; frame++) {
    for (let channel = 0; channel < format.channelCount; channel++) {
      let sample;
      if (format.audioFormat === 3) {
        sample = view.getFloat32(pos, true);
        pos += 4;
      } else if (format.bitsPerSample === 8) {
        sample = view.getUint8(pos) / 127.5 - 1;
        pos += 1;
      } else if (format.bitsPerSample === 16) {
        sample = view.getInt16(pos, true) / 32767;
        pos += 2;
      } else if (format.bitsPerSample === 24) {
        let value = bytes[pos] | (bytes[pos + 1] << 8) | (bytes[pos + 2] << 16);
        if (value & 0x800000) value -= 0x1000000;
        sample = value / 8388607;
        pos += 3;
      } else if (format.bitsPerSample === 32) {
        sample = view.getInt32(pos, true) / 2147483647;
        pos += 4;
      } else throw new Error("unsupported WAV bit depth " + format.bitsPerSample);
      channels[channel][frame] = sample;
    }
  }
  return { channels, sampleRate: format.sampleRate, bitDepth: format.bitsPerSample, float: format.audioFormat === 3, frameCount };
}
export class Metronome {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.bpm = options.bpm ?? 120;
    this.beatsPerBar = options.beatsPerBar ?? 4;
    this.accentFirstBeat = options.accentFirstBeat ?? true;
    this.volume = options.volume ?? 0.6;
    this.clickFrequency = options.clickFrequency ?? 1800;
    this.accentFrequency = options.accentFrequency ?? 2600;
    this.subdivision = options.subdivision ?? 1;
  }
  samplesPerBeat() {
    return (60 / this.bpm) * this.sampleRate;
  }
  clickBuffer(accent = false) {
    const durationSamples = Math.round(0.045 * this.sampleRate);
    const out = new Float32Array(durationSamples);
    const freq = accent ? this.accentFrequency : this.clickFrequency;
    for (let i = 0; i < durationSamples; i++) {
      const t = i / this.sampleRate;
      out[i] = Math.sin(2 * Math.PI * freq * t) * Math.exp(-t * 90) * this.volume * (accent ? 1 : 0.7);
    }
    return out;
  }
  render(bars, options = {}) {
    const totalBeats = bars * this.beatsPerBar;
    const totalSamples = Math.ceil(totalBeats * this.samplesPerBeat()) + Math.round(0.05 * this.sampleRate);
    const out = new Float32Array(totalSamples);
    const accentClick = this.clickBuffer(true);
    const normalClick = this.clickBuffer(false);
    const subClick = this.clickBuffer(false);
    for (let beat = 0; beat < totalBeats; beat++) {
      const beatStart = Math.round(beat * this.samplesPerBeat());
      const isAccent = this.accentFirstBeat && beat % this.beatsPerBar === 0;
      const click = isAccent ? accentClick : normalClick;
      for (let i = 0; i < click.length && beatStart + i < out.length; i++) out[beatStart + i] += click[i];
      for (let sub = 1; sub < this.subdivision; sub++) {
        const subStart = Math.round(beatStart + (sub / this.subdivision) * this.samplesPerBeat());
        for (let i = 0; i < subClick.length && subStart + i < out.length; i++) {
          out[subStart + i] += subClick[i] * 0.35;
        }
      }
    }
    if (options.countInBars) {
      const countIn = this.render(options.countInBars);
      const combined = new Float32Array(countIn.length + out.length);
      combined.set(countIn, 0);
      combined.set(out, Math.round(options.countInBars * this.beatsPerBar * this.samplesPerBeat()));
      return combined;
    }
    return out;
  }
  beatTimesSeconds(bars) {
    const times = [];
    for (let beat = 0; beat < bars * this.beatsPerBar; beat++) {
      times.push({ beat, bar: Math.floor(beat / this.beatsPerBar), beatInBar: beat % this.beatsPerBar, seconds: (beat * 60) / this.bpm, accent: beat % this.beatsPerBar === 0 });
    }
    return times;
  }
}
export function wsolaTimeStretch(buffer, factor, options = {}) {
  if (!(factor > 0)) throw new RangeError("factor must be positive");
  if (Math.abs(factor - 1) < 1e-6) return new Float32Array(buffer);
  const windowSize = options.windowSize ?? 1024;
  const synthesisHop = options.synthesisHop ?? Math.floor(windowSize / 4);
  const tolerance = options.tolerance ?? Math.floor(windowSize / 2);
  const analysisHop = synthesisHop / factor;
  const outLength = Math.round(buffer.length * factor);
  const out = new Float32Array(outLength + windowSize);
  const windowSum = new Float32Array(outLength + windowSize);
  const window = new Float32Array(windowSize);
  for (let i = 0; i < windowSize; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (windowSize - 1));
  let analysisPos = 0;
  let synthesisPos = 0;
  let previousEnd = null;
  while (synthesisPos < outLength && analysisPos < buffer.length) {
    let bestOffset = 0;
    if (previousEnd !== null && analysisPos > 0) {
      let bestScore = -Infinity;
      const searchStart = Math.max(0, Math.round(analysisPos) - tolerance);
      const searchEnd = Math.min(buffer.length - windowSize, Math.round(analysisPos) + tolerance);
      const overlap = windowSize - synthesisHop;
      for (let candidate = searchStart; candidate <= searchEnd; candidate += 4) {
        let score = 0;
        const compareLength = Math.min(overlap, 256);
        for (let i = 0; i < compareLength; i++) {
          score += buffer[candidate + i] * previousEnd[i];
        }
        if (score > bestScore) { bestScore = score; bestOffset = candidate - Math.round(analysisPos); }
      }
    }
    const grainStart = clamp(Math.round(analysisPos) + bestOffset, 0, Math.max(0, buffer.length - 1));
    for (let i = 0; i < windowSize; i++) {
      const sourceIndex = grainStart + i;
      const targetIndex = synthesisPos + i;
      if (sourceIndex >= buffer.length || targetIndex >= out.length) break;
      out[targetIndex] += buffer[sourceIndex] * window[i];
      windowSum[targetIndex] += window[i];
    }
    previousEnd = buffer.slice(grainStart + synthesisHop, grainStart + synthesisHop + (windowSize - synthesisHop));
    analysisPos += analysisHop;
    synthesisPos += synthesisHop;
  }
  const result = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    result[i] = windowSum[i] > 0.001 ? out[i] / Math.max(1, windowSum[i] * 0.75) : out[i];
  }
  return result;
}
export function resampleToRate(buffer, fromRate, toRate, options = {}) {
  if (fromRate === toRate) return new Float32Array(buffer);
  const ratio = fromRate / toRate;
  const outLength = Math.round(buffer.length / ratio);
  const out = new Float32Array(outLength);
  const needsAntiAlias = toRate < fromRate && options.antiAlias !== false;
  let source = buffer;
  if (needsAntiAlias) {
    const filter = new Biquad(fromRate);
    filter.design("lowpass", toRate * 0.45, 0.707);
    source = filter.processBuffer(buffer);
    const filter2 = new Biquad(fromRate);
    filter2.design("lowpass", toRate * 0.45, 0.707);
    source = filter2.processBuffer(source);
  }
  for (let i = 0; i < outLength; i++) {
    out[i] = interpolateCubic(source, i * ratio);
  }
  return out;
}
export class OfflineRenderer {
  constructor(sampleRate = 44100) {
    this.sampleRate = sampleRate;
    this.tracks = [];
    this.masterEffects = [];
  }
  addTrack(name, renderFn, options = {}) {
    const track = { name, renderFn, gainDb: options.gainDb ?? 0, pan: options.pan ?? 0, muted: options.muted ?? false, startSample: options.startSample ?? 0 };
    this.tracks.push(track);
    return track;
  }
  addMasterEffect(effect) {
    this.masterEffects.push(effect);
    return effect;
  }
  render(durationSamples, options = {}) {
    const left = new Float32Array(durationSamples);
    const right = new Float32Array(durationSamples);
    for (const track of this.tracks) {
      if (track.muted) continue;
      const rendered = track.renderFn(durationSamples, this.sampleRate);
      const gain = Math.pow(10, track.gainDb / 20);
      const angle = ((clamp(track.pan, -1, 1) + 1) * Math.PI) / 4;
      const gainL = gain * Math.cos(angle) * Math.SQRT2;
      const gainR = gain * Math.sin(angle) * Math.SQRT2;
      if (rendered.left && rendered.right) {
        for (let i = 0; i < durationSamples; i++) {
          const sourceIndex = i - track.startSample;
          if (sourceIndex < 0 || sourceIndex >= rendered.left.length) continue;
          left[i] += rendered.left[sourceIndex] * gain;
          right[i] += rendered.right[sourceIndex] * gain;
        }
      } else {
        const mono = rendered instanceof Float32Array ? rendered : rendered.buffer;
        for (let i = 0; i < durationSamples; i++) {
          const sourceIndex = i - track.startSample;
          if (sourceIndex < 0 || sourceIndex >= mono.length) continue;
          left[i] += mono[sourceIndex] * gainL * 0.7071;
          right[i] += mono[sourceIndex] * gainR * 0.7071;
        }
      }
    }
    let resultL = left;
    let resultR = right;
    for (const effect of this.masterEffects) {
      if (typeof effect.processStereoBuffers === "function") {
        const out = effect.processStereoBuffers(resultL, resultR);
        resultL = out.left.slice(0, durationSamples);
        resultR = out.right.slice(0, durationSamples);
      } else if (typeof effect.processBuffer === "function") {
        resultL = effect.processBuffer(resultL);
        resultR = effect.processBuffer(resultR);
      } else if (typeof effect.process === "function") {
        const newL = new Float32Array(durationSamples);
        const newR = new Float32Array(durationSamples);
        for (let i = 0; i < durationSamples; i++) {
          newL[i] = effect.process(resultL[i]);
          newR[i] = effect.process(resultR[i]);
        }
        resultL = newL;
        resultR = newR;
      }
    }
    if (options.normalize) {
      const peak = Math.max(bufferPeak(resultL), bufferPeak(resultR));
      if (peak > 0) {
        const target = options.normalizeTarget ?? 0.95;
        const gain = target / peak;
        for (let i = 0; i < durationSamples; i++) { resultL[i] *= gain; resultR[i] *= gain; }
      }
    }
    if (options.fadeOutSamples) {
      const fade = Math.min(options.fadeOutSamples, durationSamples);
      for (let i = 0; i < fade; i++) {
        const gain = i / fade;
        resultL[durationSamples - 1 - i] *= gain;
        resultR[durationSamples - 1 - i] *= gain;
      }
    }
    return { left: resultL, right: resultR, sampleRate: this.sampleRate, durationSec: durationSamples / this.sampleRate };
  }
  renderToWav(durationSamples, options = {}) {
    const rendered = this.render(durationSamples, options);
    return encodeWav([rendered.left, rendered.right], this.sampleRate, options);
  }
}
export function bounceInPlace(buffer, effects, options = {}) {
  let current = buffer;
  for (const effect of effects) {
    if (typeof effect.processBuffer === "function") current = effect.processBuffer(current);
    else if (typeof effect.process === "function") {
      const out = new Float32Array(current.length);
      for (let i = 0; i < current.length; i++) out[i] = effect.process(current[i]);
      current = out;
    }
  }
  if (options.normalize) current = normalizeBuffer(current, options.targetPeak ?? 0.95);
  return current;
}
export function audioStats(left, right = null) {
  const peak = Math.max(bufferPeak(left), right ? bufferPeak(right) : 0);
  const rms = right ? Math.sqrt((bufferRms(left) ** 2 + bufferRms(right) ** 2) / 2) : bufferRms(left);
  let zeroCrossings = 0;
  for (let i = 1; i < left.length; i++) {
    if ((left[i - 1] < 0 && left[i] >= 0) || (left[i - 1] >= 0 && left[i] < 0)) zeroCrossings++;
  }
  let clippedSamples = 0;
  for (let i = 0; i < left.length; i++) if (Math.abs(left[i]) >= 1) clippedSamples++;
  return {
    peak, peakDb: gainToDb(Math.max(peak, 1e-9)),
    rms, rmsDb: gainToDb(Math.max(rms, 1e-9)),
    crestDb: gainToDb(Math.max(peak, 1e-9)) - gainToDb(Math.max(rms, 1e-9)),
    zeroCrossingRate: left.length > 0 ? zeroCrossings / left.length : 0,
    clippedSamples, lengthSamples: left.length,
  };
}
export function trimToLength(buffer, lengthSamples) {
  if (buffer.length === lengthSamples) return new Float32Array(buffer);
  const out = new Float32Array(lengthSamples);
  out.set(buffer.subarray(0, Math.min(buffer.length, lengthSamples)));
  return out;
}
export function loopBuffer(buffer, totalLength, crossfadeSamples = 0) {
  const out = new Float32Array(totalLength);
  if (buffer.length === 0) return out;
  for (let i = 0; i < totalLength; i++) out[i] = buffer[i % buffer.length];
  if (crossfadeSamples > 0) {
    for (let boundary = buffer.length; boundary < totalLength; boundary += buffer.length) {
      for (let i = 0; i < crossfadeSamples && boundary + i < totalLength; i++) {
        const t = i / crossfadeSamples;
        const tailIndex = boundary - crossfadeSamples + i;
        if (tailIndex >= 0) {
          out[tailIndex] = out[tailIndex] * (1 - t * 0.5) + buffer[i % buffer.length] * t * 0.5;
        }
      }
    }
  }
  return out;
}
export class Transport {
  constructor(options = {}) {
    this.bpm = options.bpm ?? 120;
    this.beatsPerBar = options.beatsPerBar ?? 4;
    this.ticksPerQuarter = options.ticksPerQuarter ?? 480;
    this.positionTicks = 0;
    this.playing = false;
    this.loopEnabled = false;
    this.loopStartTick = 0;
    this.loopEndTick = this.ticksPerQuarter * 16;
    this.metronomeEnabled = false;
  }
  play() { this.playing = true; }
  pause() { this.playing = false; }
  stop() { this.playing = false; this.positionTicks = this.loopEnabled ? this.loopStartTick : 0; }
  setPosition(tick) { this.positionTicks = Math.max(0, tick); }
  setLoop(startTick, endTick, enabled = true) {
    if (endTick <= startTick) throw new RangeError("loop end must be after start");
    this.loopStartTick = startTick;
    this.loopEndTick = endTick;
    this.loopEnabled = enabled;
  }
  advanceSeconds(seconds) {
    if (!this.playing) return this.positionTicks;
    const ticksPerSecond = (this.bpm / 60) * this.ticksPerQuarter;
    this.positionTicks += seconds * ticksPerSecond;
    if (this.loopEnabled && this.positionTicks >= this.loopEndTick) {
      const loopLength = this.loopEndTick - this.loopStartTick;
      this.positionTicks = this.loopStartTick + ((this.positionTicks - this.loopStartTick) % loopLength);
    }
    return this.positionTicks;
  }
  positionBarsBeats() {
    const ticksPerBar = this.ticksPerQuarter * this.beatsPerBar;
    const bar = Math.floor(this.positionTicks / ticksPerBar);
    const beat = Math.floor((this.positionTicks % ticksPerBar) / this.ticksPerQuarter);
    const tick = Math.floor(this.positionTicks % this.ticksPerQuarter);
    return { bar: bar + 1, beat: beat + 1, tick };
  }
  positionSeconds() {
    return (this.positionTicks / this.ticksPerQuarter) * (60 / this.bpm);
  }
  secondsToTicks(seconds) {
    return seconds * (this.bpm / 60) * this.ticksPerQuarter;
  }
  ticksToSeconds(ticks) {
    return (ticks / this.ticksPerQuarter) * (60 / this.bpm);
  }
  samplesPerTick(sampleRate) {
    return (sampleRate * 60) / (this.bpm * this.ticksPerQuarter);
  }
}
