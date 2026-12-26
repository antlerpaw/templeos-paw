import { clamp } from "./util.mjs";
function readFourCc(view, offset) {
  let s = "";
  for (let i = 0; i < 4; i++) s += String.fromCharCode(view.getUint8(offset + i));
  return s;
}
function writeFourCc(view, offset, text) {
  for (let i = 0; i < 4; i++) view.setUint8(offset + i, text.charCodeAt(i) & 0x7f);
}
export function parseWav(arrayBuffer) {
  const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 44) throw new Error("wav too small");
  const riff = readFourCc(view, 0);
  if (riff !== "RIFF" && riff !== "RIFX") throw new Error(`not a RIFF file: ${riff}`);
  const littleEndian = riff === "RIFF";
  if (readFourCc(view, 8) !== "WAVE") throw new Error("not a WAVE file");
  let fmt = null;
  let dataOffset = -1;
  let dataLength = 0;
  let loopPoints = null;
  let cuePoints = [];
  let metadata = {};
  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const chunkId = readFourCc(view, offset);
    const chunkSize = view.getUint32(offset + 4, littleEndian);
    const chunkStart = offset + 8;
    if (chunkId === "fmt ") {
      const audioFormat = view.getUint16(chunkStart, littleEndian);
      const channels = view.getUint16(chunkStart + 2, littleEndian);
      const sampleRate = view.getUint32(chunkStart + 4, littleEndian);
      const byteRate = view.getUint32(chunkStart + 8, littleEndian);
      const blockAlign = view.getUint16(chunkStart + 12, littleEndian);
      const bitsPerSample = view.getUint16(chunkStart + 14, littleEndian);
      let format = audioFormat;
      let validBits = bitsPerSample;
      if (audioFormat === 0xfffe && chunkSize >= 40) {
        validBits = view.getUint16(chunkStart + 18, littleEndian);
        format = view.getUint16(chunkStart + 24, littleEndian);
      }
      fmt = { audioFormat: format, channels, sampleRate, byteRate, blockAlign, bitsPerSample, validBits };
    } else if (chunkId === "data") {
      dataOffset = chunkStart;
      dataLength = Math.min(chunkSize, bytes.byteLength - chunkStart);
    } else if (chunkId === "smpl" && chunkSize >= 60) {
      const midiNote = view.getUint32(chunkStart + 12, littleEndian);
      const pitchFraction = view.getUint32(chunkStart + 16, littleEndian);
      const numLoops = view.getUint32(chunkStart + 28, littleEndian);
      const loops = [];
      for (let i = 0; i < numLoops; i++) {
        const base = chunkStart + 36 + i * 24;
        if (base + 24 > chunkStart + chunkSize) break;
        loops.push({
          type: view.getUint32(base + 4, littleEndian),
          start: view.getUint32(base + 8, littleEndian),
          end: view.getUint32(base + 12, littleEndian),
          fraction: view.getUint32(base + 16, littleEndian),
          playCount: view.getUint32(base + 20, littleEndian),
        });
      }
      loopPoints = { midiNote, pitchFraction, loops };
    } else if (chunkId === "cue " && chunkSize >= 4) {
      const count = view.getUint32(chunkStart, littleEndian);
      cuePoints = [];
      for (let i = 0; i < count; i++) {
        const base = chunkStart + 4 + i * 24;
        if (base + 24 > chunkStart + chunkSize) break;
        cuePoints.push({
          id: view.getUint32(base, littleEndian),
          position: view.getUint32(base + 4, littleEndian),
          sampleOffset: view.getUint32(base + 20, littleEndian),
        });
      }
    } else if (chunkId === "LIST" && chunkSize >= 4) {
      const listType = readFourCc(view, chunkStart);
      if (listType === "INFO") {
        let sub = chunkStart + 4;
        const subEnd = chunkStart + chunkSize;
        while (sub + 8 <= subEnd) {
          const subId = readFourCc(view, sub);
          const subSize = view.getUint32(sub + 4, littleEndian);
          let text = "";
          for (let i = 0; i < subSize && sub + 8 + i < subEnd; i++) {
            const code = view.getUint8(sub + 8 + i);
            if (code !== 0) text += String.fromCharCode(code);
          }
          metadata[subId] = text;
          sub += 8 + subSize + (subSize % 2);
        }
      }
    }
    offset = chunkStart + chunkSize + (chunkSize % 2);
  }
  if (!fmt) throw new Error("wav missing fmt chunk");
  if (dataOffset < 0) throw new Error("wav missing data chunk");
  const bytesPerSample = Math.ceil(fmt.bitsPerSample / 8);
  const frameSize = bytesPerSample * fmt.channels;
  const frameCount = Math.floor(dataLength / frameSize);
  const channelData = [];
  for (let ch = 0; ch < fmt.channels; ch++) channelData.push(new Float32Array(frameCount));
  for (let frame = 0; frame < frameCount; frame++) {
    for (let ch = 0; ch < fmt.channels; ch++) {
      const pos = dataOffset + frame * frameSize + ch * bytesPerSample;
      channelData[ch][frame] = decodeSample(view, pos, fmt, littleEndian);
    }
  }
  return {
    sampleRate: fmt.sampleRate,
    channels: channelData,
    channelCount: fmt.channels,
    bitsPerSample: fmt.bitsPerSample,
    audioFormat: fmt.audioFormat,
    frameCount,
    durationSeconds: frameCount / fmt.sampleRate,
    loopPoints,
    cuePoints,
    metadata,
  };
}
function decodeSample(view, pos, fmt, littleEndian) {
  if (fmt.audioFormat === 3) {
    if (fmt.bitsPerSample === 32) return view.getFloat32(pos, littleEndian);
    if (fmt.bitsPerSample === 64) return view.getFloat64(pos, littleEndian);
    throw new Error(`unsupported float bits: ${fmt.bitsPerSample}`);
  }
  if (fmt.audioFormat !== 1) throw new Error(`unsupported wav format: ${fmt.audioFormat}`);
  if (fmt.bitsPerSample === 8) return (view.getUint8(pos) - 128) / 128;
  if (fmt.bitsPerSample === 16) return view.getInt16(pos, littleEndian) / 32768;
  if (fmt.bitsPerSample === 24) {
    let value;
    if (littleEndian) value = view.getUint8(pos) | (view.getUint8(pos + 1) << 8) | (view.getUint8(pos + 2) << 16);
    else value = (view.getUint8(pos) << 16) | (view.getUint8(pos + 1) << 8) | view.getUint8(pos + 2);
    if (value & 0x800000) value -= 0x1000000;
    return value / 8388608;
  }
  if (fmt.bitsPerSample === 32) return view.getInt32(pos, littleEndian) / 2147483648;
  throw new Error(`unsupported bits per sample: ${fmt.bitsPerSample}`);
}
function encodeSample(view, pos, value, bitsPerSample, audioFormat) {
  const v = clamp(value, -1, 1);
  if (audioFormat === 3) {
    if (bitsPerSample === 64) view.setFloat64(pos, v, true);
    else view.setFloat32(pos, v, true);
    return;
  }
  if (bitsPerSample === 8) view.setUint8(pos, Math.round(v * 127 + 128));
  else if (bitsPerSample === 16) view.setInt16(pos, Math.round(v * 32767), true);
  else if (bitsPerSample === 24) {
    let intValue = Math.round(v * 8388607);
    if (intValue < 0) intValue += 0x1000000;
    view.setUint8(pos, intValue & 0xff);
    view.setUint8(pos + 1, (intValue >> 8) & 0xff);
    view.setUint8(pos + 2, (intValue >> 16) & 0xff);
  } else if (bitsPerSample === 32) view.setInt32(pos, Math.round(v * 2147483647), true);
  else throw new Error(`unsupported bits per sample: ${bitsPerSample}`);
}
export function encodeWav(channels, sampleRate, opts = {}) {
  const bitsPerSample = opts.bitsPerSample ?? 16;
  const audioFormat = opts.float ? 3 : 1;
  const channelCount = channels.length;
  if (!channelCount) throw new Error("no channels to encode");
  const frameCount = channels[0].length;
  for (const ch of channels) if (ch.length !== frameCount) throw new Error("channel lengths differ");
  const bytesPerSample = Math.ceil(bitsPerSample / 8);
  const blockAlign = channelCount * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = frameCount * blockAlign;
  const includeSmpl = Boolean(opts.loop || opts.midiNote !== undefined);
  const smplSize = includeSmpl ? 60 : 0;
  const totalSize = 44 + dataSize + (includeSmpl ? 8 + smplSize : 0);
  const buffer = new ArrayBuffer(totalSize);
  const view = new DataView(buffer);
  writeFourCc(view, 0, "RIFF");
  view.setUint32(4, totalSize - 8, true);
  writeFourCc(view, 8, "WAVE");
  writeFourCc(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, audioFormat, true);
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  let offset = 36;
  if (includeSmpl) {
    writeFourCc(view, offset, "smpl");
    view.setUint32(offset + 4, smplSize, true);
    const base = offset + 8;
    view.setUint32(base + 12, opts.midiNote ?? 60, true);
    view.setUint32(base + 16, 0, true);
    view.setUint32(base + 28, opts.loop ? 1 : 0, true);
    if (opts.loop) {
      view.setUint32(base + 36, 0, true);
      view.setUint32(base + 40, opts.loop.type ?? 0, true);
      view.setUint32(base + 44, opts.loop.start, true);
      view.setUint32(base + 48, opts.loop.end, true);
      view.setUint32(base + 52, 0, true);
      view.setUint32(base + 56, 0, true);
    }
    offset += 8 + smplSize;
  }
  writeFourCc(view, offset, "data");
  view.setUint32(offset + 4, dataSize, true);
  const dataStart = offset + 8;
  const dither = opts.dither ? makeDither(opts.ditherSeed ?? 42) : null;
  for (let frame = 0; frame < frameCount; frame++) {
    for (let ch = 0; ch < channelCount; ch++) {
      let value = channels[ch][frame];
      if (dither && audioFormat === 1) {
        const lsb = 1 / Math.pow(2, bitsPerSample - 1);
        value += dither() * lsb;
      }
      encodeSample(view, dataStart + frame * blockAlign + ch * bytesPerSample, value, bitsPerSample, audioFormat);
    }
  }
  return new Uint8Array(buffer);
}
function makeDither(seed) {
  let state = seed >>> 0 || 1;
  const rand = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
  return () => rand() + rand() - 1;
}
export function wavInfo(arrayBuffer) {
  const parsed = parseWav(arrayBuffer);
  return {
    sampleRate: parsed.sampleRate,
    channelCount: parsed.channelCount,
    bitsPerSample: parsed.bitsPerSample,
    frameCount: parsed.frameCount,
    durationSeconds: parsed.durationSeconds,
    isFloat: parsed.audioFormat === 3,
    hasLoop: Boolean(parsed.loopPoints?.loops?.length),
    rootNote: parsed.loopPoints?.midiNote ?? null,
  };
}
export function interleaveChannels(channels) {
  const frameCount = channels[0]?.length ?? 0;
  const out = new Float32Array(frameCount * channels.length);
  for (let i = 0; i < frameCount; i++) {
    for (let ch = 0; ch < channels.length; ch++) out[i * channels.length + ch] = channels[ch][i];
  }
  return out;
}
export function deinterleave(interleaved, channelCount) {
  const frameCount = Math.floor(interleaved.length / channelCount);
  const channels = [];
  for (let ch = 0; ch < channelCount; ch++) channels.push(new Float32Array(frameCount));
  for (let i = 0; i < frameCount; i++) {
    for (let ch = 0; ch < channelCount; ch++) channels[ch][i] = interleaved[i * channelCount + ch];
  }
  return channels;
}
export function mixToMono(channels) {
  const frameCount = channels[0]?.length ?? 0;
  const out = new Float32Array(frameCount);
  for (const ch of channels) {
    for (let i = 0; i < frameCount; i++) out[i] += ch[i] / channels.length;
  }
  return out;
}
export function monoToStereo(mono) {
  return [Float32Array.from(mono), Float32Array.from(mono)];
}
