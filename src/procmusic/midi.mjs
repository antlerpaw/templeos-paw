export const DEFAULT_TICKS_PER_BEAT = 480;
export const GM_PROGRAMS = {
  acousticGrand: 0, brightPiano: 1, electricPiano: 4, harpsichord: 6,
  musicBox: 10, vibraphone: 11, marimba: 12, organ: 19, guitar: 24,
  electricGuitar: 27, bass: 33, synthBass: 38, violin: 40, strings: 48,
  choir: 52, trumpet: 56, sax: 65, flute: 73, leadSquare: 80,
  leadSaw: 81, padWarm: 89, padPoly: 90, fxCrystal: 98,
};
export function encodeVlq(value) {
  if (!Number.isInteger(value) || value < 0) throw new RangeError("VLQ needs non-negative integer");
  if (value === 0) return [0];
  const bytes = [];
  let remaining = value;
  while (remaining > 0) {
    bytes.unshift(remaining & 0x7f);
    remaining >>= 7;
  }
  for (let i = 0; i < bytes.length - 1; i++) bytes[i] |= 0x80;
  return bytes;
}
export function decodeVlq(bytes, offset = 0) {
  let value = 0;
  let position = offset;
  while (position < bytes.length) {
    const byte = bytes[position++];
    value = (value << 7) | (byte & 0x7f);
    if (!(byte & 0x80)) return { value, bytesRead: position - offset, nextOffset: position };
    if (position - offset > 4) throw new RangeError("VLQ too long");
  }
  throw new RangeError("truncated VLQ");
}
export function uint16(value) {
  return [(value >> 8) & 0xff, value & 0xff];
}
export function uint32(value) {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}
export function asciiBytes(text) {
  return [...String(text)].map((char) => char.charCodeAt(0) & 0x7f);
}
export function metaEvent(type, data) {
  return [0xff, type, ...encodeVlq(data.length), ...data];
}
export function trackNameEvent(name) {
  return metaEvent(0x03, asciiBytes(name));
}
export function tempoEvent(bpm) {
  const microseconds = Math.round(60000000 / bpm);
  return metaEvent(0x51, [(microseconds >> 16) & 0xff, (microseconds >> 8) & 0xff, microseconds & 0xff]);
}
export function timeSignatureEvent(numerator = 4, denominator = 4) {
  const power = Math.round(Math.log2(denominator));
  return metaEvent(0x58, [numerator, power, 24, 8]);
}
export function keySignatureEvent(accidentals = 0, minor = false) {
  return metaEvent(0x59, [accidentals & 0xff, minor ? 1 : 0]);
}
export function endOfTrackEvent() {
  return metaEvent(0x2f, []);
}
export function programChangeEvent(channel, program) {
  return [0xc0 | (channel & 0x0f), program & 0x7f];
}
export function controlChangeEvent(channel, controller, value) {
  return [0xb0 | (channel & 0x0f), controller & 0x7f, value & 0x7f];
}
export function noteOnEvent(channel, pitch, velocity = 90) {
  return [0x90 | (channel & 0x0f), pitch & 0x7f, Math.max(1, Math.min(127, velocity)) & 0x7f];
}
export function noteOffEvent(channel, pitch, velocity = 0) {
  return [0x80 | (channel & 0x0f), pitch & 0x7f, velocity & 0x7f];
}
export function pitchBendEvent(channel, value = 8192) {
  const clamped = Math.max(0, Math.min(16383, value));
  return [0xe0 | (channel & 0x0f), clamped & 0x7f, (clamped >> 7) & 0x7f];
}
export class MidiTrack {
  constructor(name = "track", channel = 0) {
    this.name = name;
    this.channel = channel;
    this.events = [];
  }
  add(tick, bytes, sortPriority = 1) {
    this.events.push({ tick: Math.max(0, Math.round(tick)), bytes, sortPriority });
    return this;
  }
  note(startTick, durationTicks, pitch, velocity = 90, channel = this.channel) {
    this.add(startTick, noteOnEvent(channel, pitch, velocity), 2);
    this.add(startTick + Math.max(1, durationTicks), noteOffEvent(channel, pitch), 0);
    return this;
  }
  program(tick, program, channel = this.channel) {
    return this.add(tick, programChangeEvent(channel, program), 0);
  }
  control(tick, controller, value, channel = this.channel) {
    return this.add(tick, controlChangeEvent(channel, controller, value), 1);
  }
  toBytes() {
    const sorted = [...this.events].sort((a, b) =>
      a.tick - b.tick || a.sortPriority - b.sortPriority);
    const body = [];
    let previousTick = 0;
    body.push(...encodeVlq(0), ...trackNameEvent(this.name));
    for (const event of sorted) {
      body.push(...encodeVlq(event.tick - previousTick), ...event.bytes);
      previousTick = event.tick;
    }
    body.push(...encodeVlq(0), ...endOfTrackEvent());
    return [...asciiBytes("MTrk"), ...uint32(body.length), ...body];
  }
}
export function eventsToTrack(events, options = {}) {
  const { name = "track", channel = 0, ticksPerBeat = DEFAULT_TICKS_PER_BEAT, program = null } = options;
  const track = new MidiTrack(name, channel);
  if (program !== null) track.program(0, program, channel);
  for (const event of events) {
    const startTick = Math.round(event.start * ticksPerBeat);
    const durationTicks = Math.max(1, Math.round((event.duration ?? 0.25) * ticksPerBeat));
    track.note(startTick, durationTicks, event.pitch, event.velocity ?? 90, event.channel ?? channel);
  }
  return track;
}
export function writeMidi(tracks, options = {}) {
  const {
    ticksPerBeat = DEFAULT_TICKS_PER_BEAT, bpm = 120,
    numerator = 4, denominator = 4, format = 1,
  } = options;
  const conductor = new MidiTrack("conductor", 0);
  conductor.add(0, tempoEvent(bpm), 0);
  conductor.add(0, timeSignatureEvent(numerator, denominator), 0);
  if (options.keySignature !== undefined) {
    conductor.add(0, keySignatureEvent(options.keySignature, options.minorKey), 0);
  }
  const allTracks = [conductor, ...tracks];
  const header = [
    ...asciiBytes("MThd"), ...uint32(6), ...uint16(format),
    ...uint16(allTracks.length), ...uint16(ticksPerBeat),
  ];
  return new Uint8Array([...header, ...allTracks.flatMap((track) => track.toBytes())]);
}
export function songToMidi(song, options = {}) {
  const ticksPerBeat = options.ticksPerBeat ?? DEFAULT_TICKS_PER_BEAT;
  const byTrack = new Map();
  for (const event of song.events ?? []) {
    const name = event.track ?? "melody";
    if (!byTrack.has(name)) byTrack.set(name, []);
    byTrack.get(name).push(event);
  }
  const programs = song.programs ?? {};
  const tracks = [...byTrack.entries()].map(([name, events]) => {
    const channel = events[0]?.channel ?? 0;
    return eventsToTrack(events, {
      name, channel, ticksPerBeat,
      program: channel === 9 ? null : programs[name] ?? null,
    });
  });
  return writeMidi(tracks, {
    ticksPerBeat, bpm: song.bpm ?? options.bpm ?? 120,
    numerator: song.timeSignature?.[0] ?? 4,
    denominator: song.timeSignature?.[1] ?? 4,
    keySignature: options.keySignature,
  });
}
export function parseMidiHeader(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (data.length < 14) throw new RangeError("MIDI too short");
  const magic = String.fromCharCode(...data.slice(0, 4));
  if (magic !== "MThd") throw new RangeError("missing MThd header");
  const read32 = (offset) => (data[offset] << 24) | (data[offset + 1] << 16) |
    (data[offset + 2] << 8) | data[offset + 3];
  const read16 = (offset) => (data[offset] << 8) | data[offset + 1];
  return {
    magic, headerLength: read32(4), format: read16(8),
    trackCount: read16(10), ticksPerBeat: read16(12),
  };
}
export function parseMidi(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const header = parseMidiHeader(data);
  let offset = 8 + header.headerLength;
  const tracks = [];
  while (offset + 8 <= data.length) {
    const magic = String.fromCharCode(...data.slice(offset, offset + 4));
    const length = (data[offset + 4] << 24) | (data[offset + 5] << 16) |
      (data[offset + 6] << 8) | data[offset + 7];
    if (magic !== "MTrk") break;
    const trackData = data.slice(offset + 8, offset + 8 + length);
    tracks.push({ magic, length, events: parseTrackEvents(trackData) });
    offset += 8 + length;
  }
  return { ...header, tracks };
}
export function parseTrackEvents(data) {
  const events = [];
  let offset = 0;
  let tick = 0;
  let runningStatus = null;
  while (offset < data.length) {
    const delta = decodeVlq(data, offset);
    tick += delta.value;
    offset = delta.nextOffset;
    let status = data[offset];
    if (status & 0x80) {
      runningStatus = status;
      offset++;
    } else {
      status = runningStatus;
    }
    if (status === 0xff) {
      const type = data[offset++];
      const length = decodeVlq(data, offset);
      offset = length.nextOffset;
      const payload = [...data.slice(offset, offset + length.value)];
      offset += length.value;
      events.push({ tick, type: "meta", metaType: type, data: payload });
    } else if (status === 0xf0 || status === 0xf7) {
      const length = decodeVlq(data, offset);
      offset = length.nextOffset + length.value;
      events.push({ tick, type: "sysex" });
    } else {
      const kind = status & 0xf0;
      const channel = status & 0x0f;
      const dataBytes = [0xc0, 0xd0].includes(kind) ? 1 : 2;
      const values = [...data.slice(offset, offset + dataBytes)];
      offset += dataBytes;
      const type = kind === 0x90 && values[1] > 0 ? "noteOn" :
        kind === 0x80 || kind === 0x90 ? "noteOff" :
        kind === 0xc0 ? "programChange" : kind === 0xb0 ? "controlChange" : "channel";
      events.push({ tick, type, channel, data: values,
        pitch: values[0], velocity: values[1] });
    }
  }
  return events;
}
export function midiToNoteEvents(bytes) {
  const parsed = parseMidi(bytes);
  const notes = [];
  const active = new Map();
  parsed.tracks.forEach((track, trackIndex) => {
    for (const event of track.events) {
      const key = `${event.channel}:${event.pitch}`;
      if (event.type === "noteOn") {
        active.set(key, { ...event, trackIndex });
      } else if (event.type === "noteOff" && active.has(key)) {
        const start = active.get(key);
        notes.push({
          start: start.tick / parsed.ticksPerBeat,
          duration: (event.tick - start.tick) / parsed.ticksPerBeat,
          pitch: event.pitch, velocity: start.velocity,
          channel: event.channel, track: `track${trackIndex}`,
        });
        active.delete(key);
      }
    }
  });
  return notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}
export function midiDurationBeats(bytes) {
  const notes = midiToNoteEvents(bytes);
  return notes.reduce((max, note) => Math.max(max, note.start + note.duration), 0);
}
export function validateMidi(bytes) {
  try {
    const parsed = parseMidi(bytes);
    return {
      ok: parsed.tracks.length === parsed.trackCount,
      format: parsed.format, trackCount: parsed.trackCount,
      ticksPerBeat: parsed.ticksPerBeat,
      noteCount: midiToNoteEvents(bytes).length,
    };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}
export function bytesToHex(bytes) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
export function bytesToBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return typeof btoa === "function" ? btoa(binary) : Buffer.from(bytes).toString("base64");
}
