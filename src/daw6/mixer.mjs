import { Biquad, clamp, dbToGain, gainToDb, panLaw, peak, rms, softClip } from "./util.mjs";
export class Eq3Band {
  constructor(sampleRate, { lowDb = 0, midDb = 0, highDb = 0, lowFreq = 180, midFreq = 1100, highFreq = 5200 } = {}) {
    this.sampleRate = sampleRate;
    this.low = new Biquad(sampleRate);
    this.mid = new Biquad(sampleRate);
    this.high = new Biquad(sampleRate);
    this.set({ lowDb, midDb, highDb, lowFreq, midFreq, highFreq });
  }
  set({ lowDb = 0, midDb = 0, highDb = 0, lowFreq = 180, midFreq = 1100, highFreq = 5200 } = {}) {
    this.low.lowshelf(lowFreq, 0.7, clamp(lowDb, -15, 15));
    this.mid.peaking(midFreq, 0.9, clamp(midDb, -15, 15));
    this.high.highshelf(highFreq, 0.7, clamp(highDb, -15, 15));
    this.settings = { lowDb, midDb, highDb, lowFreq, midFreq, highFreq };
    return this;
  }
  process(x) {
    return this.high.process(this.mid.process(this.low.process(x)));
  }
  processBlock(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.process(buffer[i]);
    return out;
  }
  reset() {
    this.low.reset();
    this.mid.reset();
    this.high.reset();
  }
}
export class Compressor {
  constructor({ sampleRate = 44100, thresholdDb = -16, ratio = 3, attackMs = 8, releaseMs = 140, makeupDb = 0, kneeDb = 6 } = {}) {
    this.sampleRate = sampleRate;
    this.thresholdDb = thresholdDb;
    this.ratio = Math.max(1, ratio);
    this.attackCoefficient = Math.exp(-1 / ((attackMs / 1000) * sampleRate));
    this.releaseCoefficient = Math.exp(-1 / ((releaseMs / 1000) * sampleRate));
    this.makeupDb = makeupDb;
    this.kneeDb = kneeDb;
    this.envelope = 0;
    this.gainReductionDb = 0;
  }
  process(x) {
    const level = Math.abs(x);
    const coefficient = level > this.envelope ? this.attackCoefficient : this.releaseCoefficient;
    this.envelope = coefficient * this.envelope + (1 - coefficient) * level;
    const levelDb = gainToDb(Math.max(this.envelope, 1e-9));
    let reduction = 0;
    const over = levelDb - this.thresholdDb;
    if (over > this.kneeDb / 2) {
      reduction = over * (1 - 1 / this.ratio);
    } else if (over > -this.kneeDb / 2) {
      const t = (over + this.kneeDb / 2) / this.kneeDb;
      reduction = t * t * (this.kneeDb / 2) * (1 - 1 / this.ratio);
    }
    this.gainReductionDb = reduction;
    return x * dbToGain(this.makeupDb - reduction);
  }
  processStereo(left, right) {
    const outLeft = new Float32Array(left.length);
    const outRight = new Float32Array(right.length);
    for (let i = 0; i < left.length; i++) {
      const linked = Math.max(Math.abs(left[i]), Math.abs(right[i]));
      const coefficient = linked > this.envelope ? this.attackCoefficient : this.releaseCoefficient;
      this.envelope = coefficient * this.envelope + (1 - coefficient) * linked;
      const levelDb = gainToDb(Math.max(this.envelope, 1e-9));
      const over = levelDb - this.thresholdDb;
      const reduction = over > 0 ? over * (1 - 1 / this.ratio) : 0;
      this.gainReductionDb = reduction;
      const gain = dbToGain(this.makeupDb - reduction);
      outLeft[i] = left[i] * gain;
      outRight[i] = right[i] * gain;
    }
    return { left: outLeft, right: outRight };
  }
  reset() {
    this.envelope = 0;
    this.gainReductionDb = 0;
  }
}
export class Limiter {
  constructor({ ceilingDb = -0.8, lookaheadSamples = 64 } = {}) {
    this.ceiling = dbToGain(ceilingDb);
    this.lookaheadSamples = lookaheadSamples;
  }
  processStereo(left, right) {
    const outLeft = new Float32Array(left.length);
    const outRight = new Float32Array(right.length);
    let gain = 1;
    for (let i = 0; i < left.length; i++) {
      let futurePeak = 0;
      const end = Math.min(left.length, i + this.lookaheadSamples);
      for (let j = i; j < end; j++) {
        futurePeak = Math.max(futurePeak, Math.abs(left[j]), Math.abs(right[j]));
      }
      const targetGain = futurePeak > this.ceiling ? this.ceiling / futurePeak : 1;
      gain = targetGain < gain ? targetGain : Math.min(1, gain + 0.0008);
      outLeft[i] = clamp(left[i] * gain, -this.ceiling, this.ceiling);
      outRight[i] = clamp(right[i] * gain, -this.ceiling, this.ceiling);
    }
    return { left: outLeft, right: outRight };
  }
}
export class MixerChannel {
  constructor({ name = "Channel", sampleRate = 44100, gainDb = 0, pan = 0, depth = 0.3, muted = false, solo = false, eq = {}, reverbSend = 0.25 } = {}) {
    this.name = name;
    this.sampleRate = sampleRate;
    this.gainDb = gainDb;
    this.pan = clamp(pan, -1, 1);
    this.depth = clamp(depth, 0, 1);
    this.muted = muted;
    this.solo = solo;
    this.eq = new Eq3Band(sampleRate, eq);
    this.reverbSend = clamp(reverbSend, 0, 1);
    this.meterPeak = 0;
    this.meterRms = 0;
  }
  renderMonoToStereo(buffer, destinationLeft, destinationRight, offsetSamples = 0, anySolo = false) {
    if (this.muted || (anySolo && !this.solo)) return { left: destinationLeft, right: destinationRight };
    const gain = dbToGain(this.gainDb) * (1 - this.depth * 0.28);
    const { left: panLeft, right: panRight } = panLaw(this.pan);
    const depthDelay = Math.round(this.depth * this.sampleRate * 0.012);
    this.eq.reset();
    let sumSquares = 0;
    let peakValue = 0;
    for (let i = 0; i < buffer.length; i++) {
      const processed = this.eq.process(buffer[i]) * gain;
      sumSquares += processed * processed;
      peakValue = Math.max(peakValue, Math.abs(processed));
      const index = offsetSamples + i + depthDelay;
      if (index >= 0 && index < destinationLeft.length) {
        destinationLeft[index] += processed * panLeft;
        destinationRight[index] += processed * panRight;
      }
    }
    this.meterPeak = peakValue;
    this.meterRms = buffer.length ? Math.sqrt(sumSquares / buffer.length) : 0;
    return { left: destinationLeft, right: destinationRight };
  }
  setGainDb(gainDb) {
    this.gainDb = clamp(gainDb, -60, 18);
    return this;
  }
  setPan(pan) {
    this.pan = clamp(pan, -1, 1);
    return this;
  }
}
export class Mixer {
  constructor({ sampleRate = 44100, masterGainDb = 0 } = {}) {
    this.sampleRate = sampleRate;
    this.channels = [];
    this.masterGainDb = masterGainDb;
    this.compressor = new Compressor({ sampleRate, thresholdDb: -15, ratio: 2.4, makeupDb: 1.2 });
    this.limiter = new Limiter({ ceilingDb: -0.7 });
  }
  addChannel(options = {}) {
    const channel = new MixerChannel({ sampleRate: this.sampleRate, ...options });
    this.channels.push(channel);
    return channel;
  }
  anySolo() {
    return this.channels.some((channel) => channel.solo);
  }
  mix(buffers, { lengthSamples = null, applyMaster = true } = {}) {
    const length = lengthSamples === null
      ? Math.max(0, ...buffers.map((entry) => (entry.offsetSamples || 0) + entry.buffer.length))
      : lengthSamples;
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    const solo = this.anySolo();
    buffers.forEach((entry, index) => {
      const channel = entry.channel || this.channels[index] || this.addChannel({ name: entry.name || `Channel ${index + 1}` });
      channel.renderMonoToStereo(entry.buffer, left, right, entry.offsetSamples || 0, solo);
    });
    if (!applyMaster) return { left, right, sampleRate: this.sampleRate };
    const masterGain = dbToGain(this.masterGainDb);
    for (let i = 0; i < length; i++) {
      left[i] *= masterGain;
      right[i] *= masterGain;
    }
    const compressed = this.compressor.processStereo(left, right);
    const limited = this.limiter.processStereo(compressed.left, compressed.right);
    return { left: limited.left, right: limited.right, sampleRate: this.sampleRate };
  }
  meters() {
    return this.channels.map((channel) => ({
      name: channel.name,
      peakDb: gainToDb(channel.meterPeak),
      rmsDb: gainToDb(channel.meterRms),
      pan: channel.pan,
      gainDb: channel.gainDb,
      muted: channel.muted,
      solo: channel.solo,
    }));
  }
}
export function stereoPlacement({ pan = 0, depth = 0.3, sampleRate = 44100 } = {}) {
  const gains = panLaw(pan);
  const distanceMeters = 2 + depth * 14;
  const delayMs = (distanceMeters / 343) * 1000;
  const attenuationDb = -20 * Math.log10(distanceMeters / 2);
  const airAbsorptionHz = 16000 * Math.exp(-depth * 1.15);
  return {
    panLeft: gains.left,
    panRight: gains.right,
    distanceMeters,
    delaySamples: Math.round((delayMs / 1000) * sampleRate),
    delayMs,
    gain: dbToGain(attenuationDb * 0.55),
    attenuationDb,
    airAbsorptionHz,
    reverbSend: clamp(0.12 + depth * 0.55, 0, 0.85),
    directToReverbRatio: clamp(1 - depth * 0.72, 0.18, 1),
  };
}
export function encodeWav({ left, right = null, sampleRate = 44100, bitDepth = 16 } = {}) {
  const channels = right ? 2 : 1;
  const frames = left.length;
  const bytesPerSample = bitDepth === 32 ? 4 : bitDepth === 24 ? 3 : 2;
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
  for (let i = 0; i < frames; i++) {
    const samples = right ? [left[i], right[i]] : [left[i]];
    for (const sample of samples) {
      const clipped = clamp(sample, -1, 1);
      if (bitDepth === 16) {
        view.setInt16(offset, Math.round(clipped * 32767), true);
        offset += 2;
      } else if (bitDepth === 24) {
        const value = Math.round(clipped * 8388607);
        view.setUint8(offset, value & 0xff);
        view.setUint8(offset + 1, (value >> 8) & 0xff);
        view.setUint8(offset + 2, (value >> 16) & 0xff);
        offset += 3;
      } else if (bitDepth === 32) {
        view.setFloat32(offset, clipped, true);
        offset += 4;
      } else {
        throw new RangeError(`unsupported bit depth ${bitDepth}`);
      }
    }
  }
  return new Uint8Array(buffer);
}
export function decodeWav(bytesInput) {
  const bytes = bytesInput instanceof Uint8Array ? bytesInput : new Uint8Array(bytesInput);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (offset, length) => {
    let text = "";
    for (let i = 0; i < length; i++) text += String.fromCharCode(bytes[offset + i]);
    return text;
  };
  if (ascii(0, 4) !== "RIFF" || ascii(8, 4) !== "WAVE") throw new RangeError("not a WAV file");
  let offset = 12;
  let format = null;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= bytes.length) {
    const chunkId = ascii(offset, 4);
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
      dataSize = chunkSize;
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }
  if (!format || dataOffset < 0) throw new RangeError("missing WAV fmt/data chunk");
  const bytesPerSample = format.bitsPerSample / 8;
  const frames = Math.floor(dataSize / (format.channels * bytesPerSample));
  const channelData = [];
  for (let channel = 0; channel < format.channels; channel++) channelData.push(new Float32Array(frames));
  let cursor = dataOffset;
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < format.channels; channel++) {
      let sample = 0;
      if (format.audioFormat === 3 && format.bitsPerSample === 32) sample = view.getFloat32(cursor, true);
      else if (format.bitsPerSample === 16) sample = view.getInt16(cursor, true) / 32768;
      else if (format.bitsPerSample === 24) {
        let value = bytes[cursor] | (bytes[cursor + 1] << 8) | (bytes[cursor + 2] << 16);
        if (value & 0x800000) value -= 0x1000000;
        sample = value / 8388608;
      } else if (format.bitsPerSample === 8) sample = (bytes[cursor] - 128) / 128;
      else throw new RangeError(`unsupported WAV format ${format.audioFormat}/${format.bitsPerSample}`);
      channelData[channel][frame] = sample;
      cursor += bytesPerSample;
    }
  }
  return {
    left: channelData[0],
    right: format.channels > 1 ? channelData[1] : null,
    channels: channelData,
    sampleRate: format.sampleRate,
    bitDepth: format.bitsPerSample,
    durationSeconds: frames / format.sampleRate,
  };
}
export function masterChain(left, right, { sampleRate = 44100, targetPeakDb = -0.8, drive = 1.05 } = {}) {
  const outLeft = new Float32Array(left.length);
  const outRight = new Float32Array(right.length);
  for (let i = 0; i < left.length; i++) {
    outLeft[i] = softClip(left[i], drive);
    outRight[i] = softClip(right[i], drive);
  }
  const currentPeak = Math.max(peak(outLeft), peak(outRight));
  const target = dbToGain(targetPeakDb);
  if (currentPeak > target) {
    const gain = target / currentPeak;
    for (let i = 0; i < outLeft.length; i++) {
      outLeft[i] *= gain;
      outRight[i] *= gain;
    }
  }
  return {
    left: outLeft,
    right: outRight,
    sampleRate,
    peakDb: gainToDb(Math.max(peak(outLeft), peak(outRight))),
    rmsDb: gainToDb((rms(outLeft) + rms(outRight)) / 2),
  };
}
