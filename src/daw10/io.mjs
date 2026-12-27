import { clamp } from "./util.mjs";
export function encodeWAV(options) {
  const channels = options.channels;
  if (!Array.isArray(channels) || channels.length === 0) {
    throw new Error("encodeWAV requires at least one channel");
  }
  const sampleRate = options.sampleRate ?? 44100;
  const bitDepth = options.bitDepth ?? 16;
  if (![16, 24, 32].includes(bitDepth)) {
    throw new Error("unsupported WAV bit depth: " + bitDepth);
  }
  const floatFormat = options.float === true && bitDepth === 32;
  const numChannels = channels.length;
  const numFrames = Math.min(...channels.map((channel) => channel.length));
  const bytesPerSample = bitDepth / 8;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataBytes = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, floatFormat ? 3 : 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, dataBytes, true);
  let offset = 44;
  for (let frame = 0; frame < numFrames; frame += 1) {
    for (let ch = 0; ch < numChannels; ch += 1) {
      const sample = clamp(channels[ch][frame], -1, 1);
      if (floatFormat) {
        view.setFloat32(offset, sample, true);
        offset += 4;
      } else if (bitDepth === 16) {
        const value = sample < 0 ? Math.round(sample * 32768) : Math.round(sample * 32767);
        view.setInt16(offset, clamp(value, -32768, 32767), true);
        offset += 2;
      } else if (bitDepth === 24) {
        const value = Math.round(sample * 8388607);
        const clamped = clamp(value, -8388608, 8388607);
        const unsigned = clamped < 0 ? clamped + 16777216 : clamped;
        view.setUint8(offset, unsigned & 0xff);
        view.setUint8(offset + 1, (unsigned >> 8) & 0xff);
        view.setUint8(offset + 2, (unsigned >> 16) & 0xff);
        offset += 3;
      } else {
        const value = sample < 0 ? Math.round(sample * 2147483648) : Math.round(sample * 2147483647);
        view.setInt32(offset, value, true);
        offset += 4;
      }
    }
  }
  return new Uint8Array(buffer);
}
function writeAscii(view, offset, text) {
  for (let i = 0; i < text.length; i += 1) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}
function readAscii(view, offset, length) {
  let text = "";
  for (let i = 0; i < length; i += 1) {
    text += String.fromCharCode(view.getUint8(offset + i));
  }
  return text;
}
export function decodeWAV(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length < 44) {
    throw new Error("WAV data too short");
  }
  if (readAscii(view, 0, 4) !== "RIFF" || readAscii(view, 8, 4) !== "WAVE") {
    throw new Error("not a RIFF/WAVE file");
  }
  let offset = 12;
  let format = null;
  let dataOffset = -1;
  let dataLength = 0;
  while (offset + 8 <= data.length) {
    const chunkId = readAscii(view, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkStart = offset + 8;
    if (chunkId === "fmt ") {
      format = {
        audioFormat: view.getUint16(chunkStart, true),
        numChannels: view.getUint16(chunkStart + 2, true),
        sampleRate: view.getUint32(chunkStart + 4, true),
        byteRate: view.getUint32(chunkStart + 8, true),
        blockAlign: view.getUint16(chunkStart + 12, true),
        bitDepth: view.getUint16(chunkStart + 14, true),
      };
    }
    if (chunkId === "data") {
      dataOffset = chunkStart;
      dataLength = Math.min(chunkSize, data.length - chunkStart);
    }
    offset = chunkStart + chunkSize + (chunkSize % 2);
  }
  if (!format) {
    throw new Error("WAV missing fmt chunk");
  }
  if (dataOffset < 0) {
    throw new Error("WAV missing data chunk");
  }
  const bytesPerSample = format.bitDepth / 8;
  const numFrames = Math.floor(dataLength / (bytesPerSample * format.numChannels));
  const channels = [];
  for (let ch = 0; ch < format.numChannels; ch += 1) {
    channels.push(new Float32Array(numFrames));
  }
  let position = dataOffset;
  for (let frame = 0; frame < numFrames; frame += 1) {
    for (let ch = 0; ch < format.numChannels; ch += 1) {
      let sample = 0;
      if (format.audioFormat === 3 && format.bitDepth === 32) {
        sample = view.getFloat32(position, true);
        position += 4;
      } else if (format.bitDepth === 16) {
        sample = view.getInt16(position, true) / 32768;
        position += 2;
      } else if (format.bitDepth === 24) {
        let value = view.getUint8(position) | (view.getUint8(position + 1) << 8) | (view.getUint8(position + 2) << 16);
        if (value & 0x800000) {
          value -= 16777216;
        }
        sample = value / 8388608;
        position += 3;
      } else if (format.bitDepth === 32) {
        sample = view.getInt32(position, true) / 2147483648;
        position += 4;
      } else if (format.bitDepth === 8) {
        sample = (view.getUint8(position) - 128) / 128;
        position += 1;
      } else {
        throw new Error("unsupported WAV bit depth: " + format.bitDepth);
      }
      channels[ch][frame] = sample;
    }
  }
  return {
    sampleRate: format.sampleRate,
    numChannels: format.numChannels,
    bitDepth: format.bitDepth,
    audioFormat: format.audioFormat,
    numFrames,
    durationSeconds: numFrames / format.sampleRate,
    channels,
  };
}
export function wavHeaderInfo(bytes) {
  const decoded = decodeWAV(bytes);
  return {
    sampleRate: decoded.sampleRate,
    numChannels: decoded.numChannels,
    bitDepth: decoded.bitDepth,
    numFrames: decoded.numFrames,
    durationSeconds: decoded.durationSeconds,
    riff: readAscii(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), 0, 4),
    wave: readAscii(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), 8, 4),
  };
}
export function encodeVLQ(value) {
  let remaining = Math.max(0, Math.round(value));
  const bytes = [remaining & 0x7f];
  remaining >>= 7;
  while (remaining > 0) {
    bytes.unshift((remaining & 0x7f) | 0x80);
    remaining >>= 7;
  }
  return bytes;
}
export function decodeVLQ(bytes, offset) {
  let value = 0;
  let position = offset;
  while (position < bytes.length) {
    const byte = bytes[position];
    position += 1;
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) {
      break;
    }
  }
  return {
    value,
    nextOffset: position,
  };
}
const DIVISION_CHANNELS = {
  great: 0,
  swell: 1,
  choir: 2,
  pedal: 3,
};
export function divisionToMidiChannel(division) {
  if (division in DIVISION_CHANNELS) {
    return DIVISION_CHANNELS[division];
  }
  return 0;
}
export function midiChannelToDivision(channel) {
  for (const [division, ch] of Object.entries(DIVISION_CHANNELS)) {
    if (ch === channel) {
      return division;
    }
  }
  return "great";
}
export function encodeSMF(events, options = {}) {
  const ppq = options.ppq ?? 480;
  const bpm = options.bpm ?? 120;
  const trackName = options.trackName ?? "TempleOS-paw Organ";
  const secondsPerBeat = 60 / bpm;
  const midiEvents = [];
  for (const event of events) {
    const channel = event.channel ?? divisionToMidiChannel(event.division ?? "great");
    const startTick = Math.round(((event.startSeconds ?? event.start ?? 0) / secondsPerBeat) * ppq);
    const durationTicks = Math.max(1, Math.round(((event.durationSeconds ?? event.duration ?? 0.5) / secondsPerBeat) * ppq));
    const velocity = clamp(Math.round((event.velocity ?? 0.85) * 127), 1, 127);
    midiEvents.push({
      tick: startTick,
      type: "noteOn",
      channel,
      midi: clamp(Math.round(event.midi), 0, 127),
      velocity,
    });
    midiEvents.push({
      tick: startTick + durationTicks,
      type: "noteOff",
      channel,
      midi: clamp(Math.round(event.midi), 0, 127),
      velocity: 0,
    });
  }
  midiEvents.sort((a, b) => {
    if (a.tick !== b.tick) {
      return a.tick - b.tick;
    }
    if (a.type !== b.type) {
      return a.type === "noteOff" ? -1 : 1;
    }
    return a.midi - b.midi;
  });
  const trackBytes = [];
  const pushBytes = (...bytes) => {
    for (const byte of bytes) {
      trackBytes.push(byte & 0xff);
    }
  };
  const pushVLQ = (value) => {
    for (const byte of encodeVLQ(value)) {
      trackBytes.push(byte);
    }
  };
  pushVLQ(0);
  pushBytes(0xff, 0x03);
  pushVLQ(trackName.length);
  for (let i = 0; i < trackName.length; i += 1) {
    pushBytes(trackName.charCodeAt(i));
  }
  const microsecondsPerBeat = Math.round(60000000 / bpm);
  pushVLQ(0);
  pushBytes(0xff, 0x51, 0x03);
  pushBytes((microsecondsPerBeat >> 16) & 0xff);
  pushBytes((microsecondsPerBeat >> 8) & 0xff);
  pushBytes(microsecondsPerBeat & 0xff);
  if (options.timeSignature) {
    const numerator = options.timeSignature[0] ?? 4;
    const denominatorPower = Math.log2(options.timeSignature[1] ?? 4);
    pushVLQ(0);
    pushBytes(0xff, 0x58, 0x04, numerator, denominatorPower, 24, 8);
  }
  let lastTick = 0;
  for (const event of midiEvents) {
    pushVLQ(event.tick - lastTick);
    lastTick = event.tick;
    if (event.type === "noteOn") {
      pushBytes(0x90 | event.channel, event.midi, event.velocity);
    } else {
      pushBytes(0x80 | event.channel, event.midi, 0);
    }
  }
  pushVLQ(0);
  pushBytes(0xff, 0x2f, 0x00);
  const header = new Uint8Array(14);
  const headerView = new DataView(header.buffer);
  writeAscii(headerView, 0, "MThd");
  headerView.setUint32(4, 6, false);
  headerView.setUint16(8, 0, false);
  headerView.setUint16(10, 1, false);
  headerView.setUint16(12, ppq, false);
  const trackHeader = new Uint8Array(8);
  const trackView = new DataView(trackHeader.buffer);
  writeAscii(trackView, 0, "MTrk");
  trackView.setUint32(4, trackBytes.length, false);
  const out = new Uint8Array(header.length + trackHeader.length + trackBytes.length);
  out.set(header, 0);
  out.set(trackHeader, header.length);
  out.set(trackBytes, header.length + trackHeader.length);
  return out;
}
export function decodeSMF(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length < 14 || readAscii(view, 0, 4) !== "MThd") {
    throw new Error("not a Standard MIDI File");
  }
  const headerLength = view.getUint32(4, false);
  const format = view.getUint16(8, false);
  const numTracks = view.getUint16(10, false);
  const division = view.getUint16(12, false);
  const ppq = division & 0x8000 ? 480 : division;
  let offset = 8 + headerLength;
  let bpm = 120;
  let trackName = "";
  const rawEvents = [];
  for (let track = 0; track < numTracks && offset + 8 <= data.length; track += 1) {
    const chunkId = readAscii(view, offset, 4);
    const chunkLength = view.getUint32(offset + 4, false);
    const chunkStart = offset + 8;
    const chunkEnd = Math.min(chunkStart + chunkLength, data.length);
    if (chunkId !== "MTrk") {
      offset = chunkEnd;
      continue;
    }
    let position = chunkStart;
    let tick = 0;
    let runningStatus = 0;
    while (position < chunkEnd) {
      const delta = decodeVLQ(data, position);
      tick += delta.value;
      position = delta.nextOffset;
      if (position >= chunkEnd) {
        break;
      }
      let status = data[position];
      if (status & 0x80) {
        position += 1;
        if (status < 0xf0) {
          runningStatus = status;
        }
      } else {
        status = runningStatus;
      }
      if (status === 0xff) {
        const metaType = data[position];
        position += 1;
        const lengthInfo = decodeVLQ(data, position);
        position = lengthInfo.nextOffset;
        if (metaType === 0x51 && lengthInfo.value === 3) {
          const mpb = (data[position] << 16) | (data[position + 1] << 8) | data[position + 2];
          bpm = 60000000 / mpb;
        }
        if (metaType === 0x03) {
          trackName = readAscii(view, position, lengthInfo.value);
        }
        position += lengthInfo.value;
        continue;
      }
      if (status === 0xf0 || status === 0xf7) {
        const lengthInfo = decodeVLQ(data, position);
        position = lengthInfo.nextOffset + lengthInfo.value;
        continue;
      }
      const highNibble = status & 0xf0;
      const channel = status & 0x0f;
      const dataBytes = highNibble === 0xc0 || highNibble === 0xd0 ? 1 : 2;
      const data1 = data[position];
      const data2 = dataBytes > 1 ? data[position + 1] : 0;
      position += dataBytes;
      if (highNibble === 0x90 && data2 > 0) {
        rawEvents.push({
          tick,
          type: "noteOn",
          channel,
          midi: data1,
          velocity: data2 / 127,
        });
      } else if (highNibble === 0x80 || (highNibble === 0x90 && data2 === 0)) {
        rawEvents.push({
          tick,
          type: "noteOff",
          channel,
          midi: data1,
          velocity: 0,
        });
      } else if (highNibble === 0xb0) {
        rawEvents.push({
          tick,
          type: "controlChange",
          channel,
          controller: data1,
          value: data2,
        });
      } else if (highNibble === 0xc0) {
        rawEvents.push({
          tick,
          type: "programChange",
          channel,
          program: data1,
        });
      }
    }
    offset = chunkEnd;
  }
  const secondsPerBeat = 60 / bpm;
  const active = new Map();
  const events = [];
  rawEvents.sort((a, b) => a.tick - b.tick);
  for (const raw of rawEvents) {
    const key = raw.channel + ":" + raw.midi;
    if (raw.type === "noteOn") {
      if (!active.has(key)) {
        active.set(key, []);
      }
      active.get(key).push(raw);
    }
    if (raw.type === "noteOff") {
      const stack = active.get(key);
      if (stack && stack.length > 0) {
        const start = stack.shift();
        events.push({
          midi: raw.midi,
          channel: raw.channel,
          division: midiChannelToDivision(raw.channel),
          velocity: start.velocity,
          startTick: start.tick,
          endTick: raw.tick,
          startSeconds: (start.tick / ppq) * secondsPerBeat,
          durationSeconds: Math.max(((raw.tick - start.tick) / ppq) * secondsPerBeat, 0.01),
        });
      }
    }
  }
  events.sort((a, b) => a.startSeconds - b.startSeconds || a.midi - b.midi);
  return {
    format,
    numTracks,
    ppq,
    bpm,
    trackName,
    events,
    rawEvents,
  };
}
export function smfHeaderInfo(bytes) {
  const decoded = decodeSMF(bytes);
  return {
    format: decoded.format,
    numTracks: decoded.numTracks,
    ppq: decoded.ppq,
    bpm: decoded.bpm,
    trackName: decoded.trackName,
    noteCount: decoded.events.length,
  };
}
