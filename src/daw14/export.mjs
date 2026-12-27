import { clamp } from './dsp.mjs';

function writeAscii(view, offset, text) {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

function readAscii(bytes, offset, length) {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

export function encodeWav(options = {}) {
  const sampleRate = options.sampleRate ?? 44100;
  const bitDepth = options.bitDepth ?? 16;
  let channels;
  if (options.channels) {
    channels = options.channels;
  } else if (options.left && options.right) {
    channels = [options.left, options.right];
  } else if (options.mono) {
    channels = [options.mono];
  } else {
    throw new RangeError('encodeWav needs channels, left/right, or mono');
  }
  const channelCount = channels.length;
  const frameCount = Math.max(...channels.map((channel) => channel.length));
  const isFloat = bitDepth === 32;
  const bytesPerSample = bitDepth / 8;
  if (![16, 24, 32].includes(bitDepth)) {
    throw new RangeError(`unsupported WAV bit depth ${bitDepth}`);
  }
  const blockAlign = channelCount * bytesPerSample;
  const dataSize = frameCount * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, isFloat ? 3 : 1, true);
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);
  let offset = 44;
  for (let frame = 0; frame < frameCount; frame++) {
    for (let channel = 0; channel < channelCount; channel++) {
      const sample = clamp(channels[channel][frame] ?? 0, -1, 1);
      if (bitDepth === 16) {
        view.setInt16(offset, Math.round(sample * 32767), true);
        offset += 2;
      } else if (bitDepth === 24) {
        const value = Math.round(sample * 8388607);
        view.setUint8(offset, value & 0xff);
        view.setUint8(offset + 1, (value >> 8) & 0xff);
        view.setUint8(offset + 2, (value >> 16) & 0xff);
        offset += 3;
      } else {
        view.setFloat32(offset, sample, true);
        offset += 4;
      }
    }
  }
  return new Uint8Array(buffer);
}

export function decodeWav(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (data.length < 44 || readAscii(data, 0, 4) !== 'RIFF' || readAscii(data, 8, 4) !== 'WAVE') {
    throw new RangeError('not a RIFF/WAVE file');
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let offset = 12;
  let format = null;
  let audioData = null;
  while (offset + 8 <= data.length) {
    const chunkId = readAscii(data, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkStart = offset + 8;
    if (chunkId === 'fmt ') {
      format = {
        audioFormat: view.getUint16(chunkStart, true),
        channelCount: view.getUint16(chunkStart + 2, true),
        sampleRate: view.getUint32(chunkStart + 4, true),
        byteRate: view.getUint32(chunkStart + 8, true),
        blockAlign: view.getUint16(chunkStart + 12, true),
        bitDepth: view.getUint16(chunkStart + 14, true),
      };
    } else if (chunkId === 'data') {
      audioData = { start: chunkStart, size: Math.min(chunkSize, data.length - chunkStart) };
    }
    offset = chunkStart + chunkSize + (chunkSize % 2);
  }
  if (!format || !audioData) {
    throw new RangeError('WAV missing fmt or data chunk');
  }
  const bytesPerSample = format.bitDepth / 8;
  const frameCount = Math.floor(audioData.size / format.blockAlign);
  const channels = Array.from({ length: format.channelCount }, () => new Float32Array(frameCount));
  let cursor = audioData.start;
  for (let frame = 0; frame < frameCount; frame++) {
    for (let channel = 0; channel < format.channelCount; channel++) {
      let sample = 0;
      if (format.bitDepth === 16) {
        sample = view.getInt16(cursor, true) / 32768;
      } else if (format.bitDepth === 24) {
        let value = data[cursor] | (data[cursor + 1] << 8) | (data[cursor + 2] << 16);
        if (value & 0x800000) {
          value -= 0x1000000;
        }
        sample = value / 8388608;
      } else if (format.bitDepth === 32 && format.audioFormat === 3) {
        sample = view.getFloat32(cursor, true);
      } else if (format.bitDepth === 8) {
        sample = (data[cursor] - 128) / 128;
      } else {
        throw new RangeError(`unsupported WAV format ${format.audioFormat}/${format.bitDepth}`);
      }
      channels[channel][frame] = sample;
      cursor += bytesPerSample;
    }
  }
  return {
    sampleRate: format.sampleRate,
    channelCount: format.channelCount,
    bitDepth: format.bitDepth,
    frameCount,
    durationSec: frameCount / format.sampleRate,
    channels,
    left: channels[0],
    right: channels[1] || channels[0],
  };
}

export function encodeVariableLengthQuantity(value) {
  let remaining = Math.max(0, Math.floor(value));
  const bytes = [remaining & 0x7f];
  remaining >>= 7;
  while (remaining > 0) {
    bytes.unshift((remaining & 0x7f) | 0x80);
    remaining >>= 7;
  }
  return bytes;
}

export function decodeVariableLengthQuantity(bytes, offset) {
  let value = 0;
  let cursor = offset;
  let byte;
  do {
    if (cursor >= bytes.length) {
      throw new RangeError('truncated variable length quantity');
    }
    byte = bytes[cursor++];
    value = (value << 7) | (byte & 0x7f);
  } while (byte & 0x80);
  return { value, nextOffset: cursor };
}

function textBytes(text) {
  return [...new TextEncoder().encode(String(text))];
}

function metaEvent(delta, type, dataBytes) {
  return [
    ...encodeVariableLengthQuantity(delta),
    0xff,
    type,
    ...encodeVariableLengthQuantity(dataBytes.length),
    ...dataBytes,
  ];
}

function buildTrack(events, ppq) {
  const sorted = events.slice().sort((a, b) => a.tick - b.tick || a.order - b.order);
  const bytes = [];
  let lastTick = 0;
  for (const event of sorted) {
    const delta = Math.max(0, event.tick - lastTick);
    lastTick = event.tick;
    if (event.kind === 'meta') {
      bytes.push(...metaEvent(delta, event.type, event.data));
    } else {
      bytes.push(...encodeVariableLengthQuantity(delta), ...event.data);
    }
  }
  bytes.push(...metaEvent(0, 0x2f, []));
  return bytes;
}

export function writeMidi(options = {}) {
  const ppq = options.ppq ?? 480;
  const tempoMap = options.tempoMap ?? null;
  const bpm = options.bpm ?? 72;
  const tracksInput = options.tracks ?? [];
  const trackChunks = [];
  const conductorEvents = [];
  if (options.title) {
    conductorEvents.push({ tick: 0, order: 0, kind: 'meta', type: 0x03, data: textBytes(options.title) });
  }
  conductorEvents.push({
    tick: 0,
    order: 1,
    kind: 'meta',
    type: 0x58,
    data: [options.timeSignature?.[0] ?? 4, Math.log2(options.timeSignature?.[1] ?? 4), 24, 8],
  });
  if (tempoMap && tempoMap.points) {
    tempoMap.points.forEach((point, index) => {
      const microsPerQuarter = Math.round(60000000 / point.bpm);
      conductorEvents.push({
        tick: Math.round(point.beat * ppq),
        order: 2 + index,
        kind: 'meta',
        type: 0x51,
        data: [(microsPerQuarter >> 16) & 0xff, (microsPerQuarter >> 8) & 0xff, microsPerQuarter & 0xff],
      });
    });
  } else {
    const microsPerQuarter = Math.round(60000000 / bpm);
    conductorEvents.push({
      tick: 0,
      order: 2,
      kind: 'meta',
      type: 0x51,
      data: [(microsPerQuarter >> 16) & 0xff, (microsPerQuarter >> 8) & 0xff, microsPerQuarter & 0xff],
    });
  }
  trackChunks.push(buildTrack(conductorEvents, ppq));
  tracksInput.forEach((track, trackIndex) => {
    const channel = track.channel ?? Math.min(trackIndex, 15);
    const events = [];
    events.push({ tick: 0, order: 0, kind: 'meta', type: 0x03, data: textBytes(track.name ?? `track ${trackIndex}`) });
    if (track.program !== undefined) {
      events.push({ tick: 0, order: 1, kind: 'midi', data: [0xc0 | channel, track.program & 0x7f] });
    }
    const notes = track.notes ?? [];
    notes.forEach((note, noteIndex) => {
      const startTick = Math.round((note.beat ?? note.startBeat ?? 0) * ppq);
      const durationTicks = Math.max(1, Math.round((note.durationBeats ?? note.dur ?? 1) * ppq));
      const midi = clamp(Math.round(note.midi), 0, 127);
      const velocity = clamp(Math.round(note.velocity ?? 82), 1, 127);
      if (note.lyric) {
        events.push({ tick: startTick, order: 10 + noteIndex * 2, kind: 'meta', type: 0x05, data: textBytes(note.lyric) });
      }
      events.push({
        tick: startTick,
        order: 20 + noteIndex * 2,
        kind: 'midi',
        data: [0x90 | channel, midi, velocity],
      });
      events.push({
        tick: startTick + durationTicks,
        order: 15 + noteIndex * 2,
        kind: 'midi',
        data: [0x80 | channel, midi, 0],
      });
    });
    trackChunks.push(buildTrack(events, ppq));
  });
  const header = [
    0x4d, 0x54, 0x68, 0x64,
    0, 0, 0, 6,
    0, 1,
    (trackChunks.length >> 8) & 0xff, trackChunks.length & 0xff,
    (ppq >> 8) & 0xff, ppq & 0xff,
  ];
  const out = [...header];
  for (const chunk of trackChunks) {
    out.push(0x4d, 0x54, 0x72, 0x6b);
    out.push((chunk.length >> 24) & 0xff, (chunk.length >> 16) & 0xff, (chunk.length >> 8) & 0xff, chunk.length & 0xff);
    out.push(...chunk);
  }
  return new Uint8Array(out);
}

export function midiFromCompiled(compiled, options = {}) {
  const tracks = Object.entries(compiled.parts).map(([name, events], index) => ({
    name,
    channel: index,
    program: options.program ?? 52,
    notes: events.map((event) => ({
      beat: event.beat,
      durationBeats: event.durationBeats,
      midi: event.midi,
      velocity: event.velocity,
      lyric: event.lyric,
    })),
  }));
  return writeMidi({
    title: compiled.title,
    tempoMap: compiled.tempoMap,
    tracks,
    ppq: options.ppq,
    timeSignature: options.timeSignature,
  });
}

export function parseMidi(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (readAscii(data, 0, 4) !== 'MThd') {
    throw new RangeError('not a Standard MIDI File');
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const headerLength = view.getUint32(4, false);
  const format = view.getUint16(8, false);
  const trackCount = view.getUint16(10, false);
  const ppq = view.getUint16(12, false);
  let offset = 8 + headerLength;
  const tracks = [];
  const tempos = [];
  for (let trackIndex = 0; trackIndex < trackCount && offset + 8 <= data.length; trackIndex++) {
    const chunkId = readAscii(data, offset, 4);
    const chunkLength = view.getUint32(offset + 4, false);
    const chunkStart = offset + 8;
    const chunkEnd = Math.min(chunkStart + chunkLength, data.length);
    if (chunkId !== 'MTrk') {
      offset = chunkEnd;
      continue;
    }
    let cursor = chunkStart;
    let tick = 0;
    let runningStatus = null;
    const notes = [];
    const active = new Map();
    let trackName = null;
    const lyrics = [];
    while (cursor < chunkEnd) {
      const delta = decodeVariableLengthQuantity(data, cursor);
      tick += delta.value;
      cursor = delta.nextOffset;
      let status = data[cursor];
      if (status < 0x80) {
        if (runningStatus === null) {
          throw new RangeError('MIDI running status without prior status');
        }
        status = runningStatus;
      } else {
        cursor++;
        if (status < 0xf0) {
          runningStatus = status;
        }
      }
      if (status === 0xff) {
        const type = data[cursor++];
        const lengthResult = decodeVariableLengthQuantity(data, cursor);
        cursor = lengthResult.nextOffset;
        const payload = data.slice(cursor, cursor + lengthResult.value);
        if (type === 0x03) {
          trackName = new TextDecoder().decode(payload);
        } else if (type === 0x05) {
          lyrics.push({ tick, text: new TextDecoder().decode(payload) });
        } else if (type === 0x51 && payload.length === 3) {
          const micros = (payload[0] << 16) | (payload[1] << 8) | payload[2];
          tempos.push({ tick, beat: tick / ppq, bpm: 60000000 / micros, microsPerQuarter: micros });
        }
        cursor += lengthResult.value;
        if (type === 0x2f) {
          break;
        }
        continue;
      }
      if (status === 0xf0 || status === 0xf7) {
        const lengthResult = decodeVariableLengthQuantity(data, cursor);
        cursor = lengthResult.nextOffset + lengthResult.value;
        continue;
      }
      const high = status & 0xf0;
      const channel = status & 0x0f;
      const dataBytesNeeded = high === 0xc0 || high === 0xd0 ? 1 : 2;
      const d1 = data[cursor];
      const d2 = dataBytesNeeded > 1 ? data[cursor + 1] : 0;
      cursor += dataBytesNeeded;
      if (high === 0x90 && d2 > 0) {
        active.set(`${channel}:${d1}`, { midi: d1, channel, startTick: tick, velocity: d2 });
      } else if (high === 0x80 || (high === 0x90 && d2 === 0)) {
        const key = `${channel}:${d1}`;
        const started = active.get(key);
        if (started) {
          notes.push({
            ...started,
            endTick: tick,
            beat: started.startTick / ppq,
            durationBeats: (tick - started.startTick) / ppq,
          });
          active.delete(key);
        }
      }
    }
    tracks.push({ name: trackName, notes, lyrics });
    offset = chunkEnd;
  }
  return { format, ppq, trackCount, tracks, tempos };
}
