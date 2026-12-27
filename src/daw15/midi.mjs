import { clamp } from './util.mjs';
import { noteName } from './temperament.mjs';

export function encodeVarLen(value) {
  let v = Math.max(0, Math.round(value));
  const bytes = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return bytes;
}

export function decodeVarLen(bytes, offset) {
  let value = 0;
  let pos = offset;
  let count = 0;
  while (pos < bytes.length && count < 5) {
    const byte = bytes[pos++];
    value = (value << 7) | (byte & 0x7f);
    count++;
    if ((byte & 0x80) === 0) {
      return { value, nextOffset: pos };
    }
  }
  throw new RangeError('truncated variable-length quantity');
}

function writeUint32BE(out, value) {
  out.push((value >>> 24) & 0xff);
  out.push((value >>> 16) & 0xff);
  out.push((value >>> 8) & 0xff);
  out.push(value & 0xff);
}

function writeUint16BE(out, value) {
  out.push((value >>> 8) & 0xff);
  out.push(value & 0xff);
}

function readUint32BE(bytes, offset) {
  return ((bytes[offset] << 24)
    | (bytes[offset + 1] << 16)
    | (bytes[offset + 2] << 8)
    | bytes[offset + 3]) >>> 0;
}

function readUint16BE(bytes, offset) {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function asciiBytes(text) {
  const out = [];
  for (let i = 0; i < text.length; i++) {
    out.push(text.charCodeAt(i) & 0x7f);
  }
  return out;
}

function bytesToAscii(bytes, start, length) {
  let text = '';
  for (let i = 0; i < length; i++) {
    text += String.fromCharCode(bytes[start + i]);
  }
  return text;
}

export const META = {
  sequenceNumber: 0x00,
  text: 0x01,
  copyright: 0x02,
  trackName: 0x03,
  instrumentName: 0x04,
  lyric: 0x05,
  marker: 0x06,
  cuePoint: 0x07,
  channelPrefix: 0x20,
  endOfTrack: 0x2f,
  tempo: 0x51,
  smpteOffset: 0x54,
  timeSignature: 0x58,
  keySignature: 0x59,
  sequencerSpecific: 0x7f,
};

function encodeTrackEvent(event) {
  const channel = clamp(event.channel ?? 0, 0, 15);
  switch (event.type) {
    case 'noteOn':
      return [0x90 | channel, clamp(event.midi, 0, 127), clamp(event.velocity ?? 80, 0, 127)];
    case 'noteOff':
      return [0x80 | channel, clamp(event.midi, 0, 127), clamp(event.velocity ?? 64, 0, 127)];
    case 'controlChange':
      return [0xb0 | channel, clamp(event.controller, 0, 127), clamp(event.value, 0, 127)];
    case 'programChange':
      return [0xc0 | channel, clamp(event.program, 0, 127)];
    case 'pitchBend': {
      const value = clamp(Math.round(event.value ?? 8192), 0, 16383);
      return [0xe0 | channel, value & 0x7f, (value >> 7) & 0x7f];
    }
    case 'aftertouch':
      return [0xd0 | channel, clamp(event.value ?? 0, 0, 127)];
    case 'polyAftertouch':
      return [0xa0 | channel, clamp(event.midi, 0, 127), clamp(event.value ?? 0, 0, 127)];
    case 'tempo': {
      const micros = Math.round(60000000 / clamp(event.bpm ?? 120, 20, 400));
      return [0xff, META.tempo, 3, (micros >> 16) & 0xff, (micros >> 8) & 0xff, micros & 0xff];
    }
    case 'timeSignature': {
      const denominatorPower = Math.round(Math.log2(event.denominator ?? 4));
      return [
        0xff,
        META.timeSignature,
        4,
        clamp(event.numerator ?? 4, 1, 32),
        denominatorPower,
        event.clocksPerClick ?? 24,
        event.thirtySecondsPerQuarter ?? 8,
      ];
    }
    case 'keySignature':
      return [
        0xff,
        META.keySignature,
        2,
        clamp(event.sharpsFlats ?? 0, -7, 7) & 0xff,
        event.minor ? 1 : 0,
      ];
    case 'trackName':
    case 'text':
    case 'marker': {
      const metaType = event.type === 'trackName'
        ? META.trackName
        : event.type === 'marker'
          ? META.marker
          : META.text;
      const text = asciiBytes(String(event.text ?? ''));
      return [0xff, metaType, ...encodeVarLen(text.length), ...text];
    }
    case 'endOfTrack':
      return [0xff, META.endOfTrack, 0];
    case 'sysex': {
      const data = Array.from(event.data ?? []);
      return [0xf0, ...encodeVarLen(data.length), ...data];
    }
    default:
      throw new RangeError(`cannot encode MIDI event type ${event.type}`);
  }
}

export function encodeSMF(options = {}) {
  const ppq = options.ppq ?? 480;
  const tracks = options.tracks ?? [];
  const format = options.format ?? (tracks.length > 1 ? 1 : 0);
  const out = [];
  out.push(...asciiBytes('MThd'));
  writeUint32BE(out, 6);
  writeUint16BE(out, format);
  writeUint16BE(out, tracks.length);
  writeUint16BE(out, ppq);
  for (const track of tracks) {
    const events = (track.events ?? track).slice()
      .sort((a, b) => (a.tick ?? 0) - (b.tick ?? 0));
    const trackBytes = [];
    let lastTick = 0;
    let hasEnd = false;
    for (const event of events) {
      const tick = Math.max(lastTick, Math.round(event.tick ?? 0));
      trackBytes.push(...encodeVarLen(tick - lastTick));
      trackBytes.push(...encodeTrackEvent(event));
      lastTick = tick;
      if (event.type === 'endOfTrack') {
        hasEnd = true;
      }
    }
    if (!hasEnd) {
      trackBytes.push(0, 0xff, META.endOfTrack, 0);
    }
    out.push(...asciiBytes('MTrk'));
    writeUint32BE(out, trackBytes.length);
    out.push(...trackBytes);
  }
  return new Uint8Array(out);
}

function decodeTrack(bytes, start, length, trackIndex) {
  const events = [];
  let pos = start;
  const end = start + length;
  let tick = 0;
  let runningStatus = 0;
  while (pos < end) {
    const delta = decodeVarLen(bytes, pos);
    tick += delta.value;
    pos = delta.nextOffset;
    if (pos >= end) {
      break;
    }
    let status = bytes[pos];
    if (status < 0x80) {
      status = runningStatus;
    } else {
      pos++;
      if (status < 0xf0) {
        runningStatus = status;
      }
    }
    if (status === 0xff) {
      const metaType = bytes[pos++];
      const lenInfo = decodeVarLen(bytes, pos);
      pos = lenInfo.nextOffset;
      const dataStart = pos;
      pos += lenInfo.value;
      const event = { tick, track: trackIndex, type: 'meta', metaType };
      if (metaType === META.tempo && lenInfo.value === 3) {
        const micros = (bytes[dataStart] << 16)
          | (bytes[dataStart + 1] << 8)
          | bytes[dataStart + 2];
        event.type = 'tempo';
        event.bpm = 60000000 / micros;
        event.microsecondsPerQuarter = micros;
      } else if (metaType === META.timeSignature && lenInfo.value >= 2) {
        event.type = 'timeSignature';
        event.numerator = bytes[dataStart];
        event.denominator = Math.pow(2, bytes[dataStart + 1]);
      } else if (metaType === META.keySignature && lenInfo.value >= 2) {
        event.type = 'keySignature';
        event.sharpsFlats = bytes[dataStart] > 127
          ? bytes[dataStart] - 256
          : bytes[dataStart];
        event.minor = bytes[dataStart + 1] === 1;
      } else if (metaType === META.endOfTrack) {
        event.type = 'endOfTrack';
      } else if (metaType >= 0x01 && metaType <= 0x07) {
        event.type = metaType === META.trackName ? 'trackName' : 'text';
        event.text = bytesToAscii(bytes, dataStart, lenInfo.value);
      } else {
        event.data = Array.from(bytes.slice(dataStart, dataStart + lenInfo.value));
      }
      events.push(event);
      continue;
    }
    if (status === 0xf0 || status === 0xf7) {
      const lenInfo = decodeVarLen(bytes, pos);
      pos = lenInfo.nextOffset;
      const data = Array.from(bytes.slice(pos, pos + lenInfo.value));
      pos += lenInfo.value;
      events.push({ tick, track: trackIndex, type: 'sysex', data });
      continue;
    }
    const kind = status & 0xf0;
    const channel = status & 0x0f;
    if (kind === 0xc0 || kind === 0xd0) {
      const value = bytes[pos++];
      events.push({
        tick,
        track: trackIndex,
        channel,
        type: kind === 0xc0 ? 'programChange' : 'aftertouch',
        ...(kind === 0xc0 ? { program: value } : { value }),
      });
      continue;
    }
    const data1 = bytes[pos++];
    const data2 = bytes[pos++];
    if (kind === 0x90 && data2 > 0) {
      events.push({
        tick, track: trackIndex, channel, type: 'noteOn', midi: data1, velocity: data2,
      });
    } else if (kind === 0x80 || (kind === 0x90 && data2 === 0)) {
      events.push({
        tick, track: trackIndex, channel, type: 'noteOff', midi: data1, velocity: data2,
      });
    } else if (kind === 0xb0) {
      events.push({
        tick, track: trackIndex, channel, type: 'controlChange',
        controller: data1, value: data2,
      });
    } else if (kind === 0xe0) {
      events.push({
        tick, track: trackIndex, channel, type: 'pitchBend',
        value: data1 | (data2 << 7),
      });
    } else if (kind === 0xa0) {
      events.push({
        tick, track: trackIndex, channel, type: 'polyAftertouch',
        midi: data1, value: data2,
      });
    } else {
      events.push({ tick, track: trackIndex, channel, type: 'unknown', status });
    }
  }
  return events;
}

export function decodeSMF(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (data.length < 14 || bytesToAscii(data, 0, 4) !== 'MThd') {
    throw new RangeError('not a Standard MIDI File');
  }
  const headerLength = readUint32BE(data, 4);
  const format = readUint16BE(data, 8);
  const trackCount = readUint16BE(data, 10);
  const division = readUint16BE(data, 12);
  const isSmpte = (division & 0x8000) !== 0;
  const ppq = isSmpte ? 480 : division;
  let pos = 8 + headerLength;
  const tracks = [];
  while (pos + 8 <= data.length && tracks.length < trackCount) {
    const chunkType = bytesToAscii(data, pos, 4);
    const chunkLength = readUint32BE(data, pos + 4);
    pos += 8;
    if (chunkType === 'MTrk') {
      tracks.push(decodeTrack(data, pos, chunkLength, tracks.length));
    }
    pos += chunkLength;
  }
  return {
    format,
    ppq,
    isSmpte,
    tracks,
    trackCount: tracks.length,
  };
}

export function buildTempoSegments(smf) {
  const tempoEvents = [];
  for (const track of smf.tracks) {
    for (const event of track) {
      if (event.type === 'tempo') {
        tempoEvents.push({ tick: event.tick, bpm: event.bpm });
      }
    }
  }
  tempoEvents.sort((a, b) => a.tick - b.tick);
  if (tempoEvents.length === 0 || tempoEvents[0].tick > 0) {
    tempoEvents.unshift({ tick: 0, bpm: 120 });
  }
  const segments = [];
  let seconds = 0;
  for (let i = 0; i < tempoEvents.length; i++) {
    const current = tempoEvents[i];
    const next = tempoEvents[i + 1];
    segments.push({ tick: current.tick, bpm: current.bpm, seconds });
    if (next) {
      const ticks = next.tick - current.tick;
      seconds += ticks / smf.ppq * 60 / current.bpm;
    }
  }
  return segments;
}

export function tickToSeconds(tick, smf, segments = buildTempoSegments(smf)) {
  let segment = segments[0];
  for (const candidate of segments) {
    if (candidate.tick <= tick) {
      segment = candidate;
    } else {
      break;
    }
  }
  return segment.seconds + (tick - segment.tick) / smf.ppq * 60 / segment.bpm;
}

export function smfToNotes(smf) {
  const segments = buildTempoSegments(smf);
  const notes = [];
  const pedals = [];
  const open = new Map();
  const allEvents = smf.tracks.flat()
    .slice()
    .sort((a, b) => a.tick - b.tick);
  for (const event of allEvents) {
    const time = tickToSeconds(event.tick, smf, segments);
    if (event.type === 'noteOn') {
      const key = `${event.channel}:${event.midi}`;
      if (!open.has(key)) {
        open.set(key, []);
      }
      open.get(key).push({
        midi: event.midi,
        name: noteName(clamp(event.midi, 21, 108)),
        velocity: event.velocity,
        channel: event.channel,
        track: event.track,
        startTick: event.tick,
        time,
      });
    } else if (event.type === 'noteOff') {
      const key = `${event.channel}:${event.midi}`;
      const queue = open.get(key);
      if (queue && queue.length > 0) {
        const note = queue.shift();
        note.endTick = event.tick;
        note.duration = Math.max(0.01, time - note.time);
        note.releaseVelocity = event.velocity;
        notes.push(note);
      }
    } else if (event.type === 'controlChange'
      && [64, 66, 67].includes(event.controller)) {
      const pedal = event.controller === 64
        ? 'sustain'
        : event.controller === 66
          ? 'sostenuto'
          : 'soft';
      pedals.push({
        type: 'pedal',
        pedal,
        value: event.value / 127,
        tick: event.tick,
        time,
      });
    }
  }
  const maxTick = allEvents.reduce((max, event) => Math.max(max, event.tick), 0);
  const endTime = tickToSeconds(maxTick, smf, segments);
  for (const queue of open.values()) {
    for (const note of queue) {
      note.endTick = maxTick;
      note.duration = Math.max(0.01, endTime - note.time);
      notes.push(note);
    }
  }
  notes.sort((a, b) => a.time - b.time || a.midi - b.midi);
  pedals.sort((a, b) => a.time - b.time);
  return { notes, pedals, durationSeconds: endTime, tempoSegments: segments };
}

export function notesToSMF(notes, options = {}) {
  const ppq = options.ppq ?? 480;
  const bpm = options.bpm ?? 96;
  const secondsPerBeat = 60 / bpm;
  const events = [
    { tick: 0, type: 'trackName', text: options.trackName ?? 'daw15 piano2' },
    { tick: 0, type: 'tempo', bpm },
    {
      tick: 0,
      type: 'timeSignature',
      numerator: options.numerator ?? 4,
      denominator: options.denominator ?? 4,
    },
  ];
  for (const note of notes) {
    const startBeat = note.beat ?? (note.time / secondsPerBeat);
    const durationBeats = note.durationBeats
      ?? ((note.duration ?? 0.5) / secondsPerBeat);
    const startTick = Math.round(startBeat * ppq);
    const endTick = Math.max(startTick + 1, Math.round((startBeat + durationBeats) * ppq));
    events.push({
      tick: startTick,
      type: 'noteOn',
      midi: clamp(note.midi, 0, 127),
      velocity: clamp(note.velocity ?? 80, 1, 127),
      channel: note.channel ?? 0,
    });
    events.push({
      tick: endTick,
      type: 'noteOff',
      midi: clamp(note.midi, 0, 127),
      velocity: note.releaseVelocity ?? 64,
      channel: note.channel ?? 0,
    });
  }
  for (const pedal of options.pedals ?? []) {
    const beat = pedal.beat ?? (pedal.time / secondsPerBeat);
    const controller = pedal.pedal === 'sostenuto'
      ? 66
      : pedal.pedal === 'soft'
        ? 67
        : 64;
    events.push({
      tick: Math.round(beat * ppq),
      type: 'controlChange',
      controller,
      value: Math.round(clamp(pedal.value ?? 1, 0, 1) * 127),
      channel: 0,
    });
  }
  return encodeSMF({ ppq, format: 0, tracks: [{ events }] });
}

export function pitchBendToSemitones(value, rangeSemitones = 2) {
  return (clamp(value, 0, 16383) - 8192) / 8192 * rangeSemitones;
}

export function semitonesToPitchBend(semitones, rangeSemitones = 2) {
  return clamp(Math.round(8192 + semitones / rangeSemitones * 8192), 0, 16383);
}

export function midiFileSummary(smf) {
  const { notes, pedals, durationSeconds } = smfToNotes(smf);
  const channels = new Set();
  let eventCount = 0;
  for (const track of smf.tracks) {
    eventCount += track.length;
    for (const event of track) {
      if (event.channel !== undefined) {
        channels.add(event.channel);
      }
    }
  }
  return {
    format: smf.format,
    ppq: smf.ppq,
    trackCount: smf.trackCount,
    eventCount,
    noteCount: notes.length,
    pedalEvents: pedals.length,
    durationSeconds,
    channels: Array.from(channels).sort((a, b) => a - b),
    pitchRange: notes.length > 0
      ? [Math.min(...notes.map((n) => n.midi)), Math.max(...notes.map((n) => n.midi))]
      : null,
  };
}
