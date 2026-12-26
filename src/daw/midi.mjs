export function clamp(v, lo, hi) {
  if (!Number.isFinite(v)) throw new TypeError("value must be finite");
  return Math.min(hi, Math.max(lo, v));
}
export function clampInt(v, lo, hi) {
  return Math.round(clamp(v, lo, hi));
}
export function encodeVlq(value) {
  if (!Number.isInteger(value) || value < 0) throw new RangeError("VLQ value must be a non-negative integer");
  if (value > 0x0fffffff) throw new RangeError("VLQ value exceeds 28 bits");
  if (value === 0) return new Uint8Array([0]);
  const bytes = [];
  let rest = value;
  while (rest > 0) {
    bytes.unshift(rest & 0x7f);
    rest = Math.floor(rest / 128);
  }
  for (let i = 0; i < bytes.length - 1; i++) bytes[i] |= 0x80;
  return new Uint8Array(bytes);
}
export function decodeVlq(bytes, offset = 0) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError("bytes must be Uint8Array");
  let value = 0;
  let pos = offset;
  for (let count = 0; count < 4; count++) {
    if (pos >= bytes.length) throw new RangeError("truncated VLQ");
    const byte = bytes[pos++];
    value = value * 128 + (byte & 0x7f);
    if ((byte & 0x80) === 0) return { value, bytesRead: pos - offset, nextOffset: pos };
  }
  throw new RangeError("VLQ longer than 4 bytes");
}
export const META = Object.freeze({
  SEQUENCE_NUMBER: 0x00, TEXT: 0x01, COPYRIGHT: 0x02, TRACK_NAME: 0x03,
  INSTRUMENT_NAME: 0x04, LYRIC: 0x05, MARKER: 0x06, CUE_POINT: 0x07,
  CHANNEL_PREFIX: 0x20, END_OF_TRACK: 0x2f, SET_TEMPO: 0x51,
  SMPTE_OFFSET: 0x54, TIME_SIGNATURE: 0x58, KEY_SIGNATURE: 0x59,
  SEQUENCER_SPECIFIC: 0x7f,
});
export const CHANNEL_EVENT_NAMES = Object.freeze({
  0x80: "noteOff", 0x90: "noteOn", 0xa0: "polyAftertouch",
  0xb0: "controlChange", 0xc0: "programChange", 0xd0: "channelAftertouch",
  0xe0: "pitchBend",
});
export function midiNoteToFrequency(note, tuningA4 = 440) {
  if (!Number.isFinite(note)) throw new TypeError("note must be finite");
  if (!(tuningA4 > 0)) throw new RangeError("tuning must be positive");
  return tuningA4 * Math.pow(2, (note - 69) / 12);
}
export function frequencyToMidiNote(freq, tuningA4 = 440) {
  if (!(freq > 0)) throw new RangeError("frequency must be positive");
  return 69 + 12 * Math.log2(freq / tuningA4);
}
export function centsBetween(freqA, freqB) {
  if (!(freqA > 0) || !(freqB > 0)) throw new RangeError("frequencies must be positive");
  return 1200 * Math.log2(freqB / freqA);
}
export function pitchBendToSemitones(value, rangeSemitones = 2) {
  const normalized = (clampInt(value, 0, 16383) - 8192) / 8192;
  return normalized * rangeSemitones;
}
export function semitonesToPitchBend(semitones, rangeSemitones = 2) {
  if (!(rangeSemitones > 0)) throw new RangeError("range must be positive");
  const normalized = clamp(semitones / rangeSemitones, -1, 0.9998779296875);
  return clampInt(8192 + normalized * 8192, 0, 16383);
}
function readU32(bytes, offset) {
  return bytes[offset] * 16777216 + bytes[offset + 1] * 65536 + bytes[offset + 2] * 256 + bytes[offset + 3];
}
function readU16(bytes, offset) {
  return bytes[offset] * 256 + bytes[offset + 1];
}
function ascii(bytes, offset, length) {
  let out = "";
  for (let i = 0; i < length; i++) out += String.fromCharCode(bytes[offset + i]);
  return out;
}
function decodeText(data) {
  return new TextDecoder("utf-8", { fatal: false }).decode(data);
}
function encodeText(text) {
  return new TextEncoder().encode(String(text));
}
export function parseMidiFile(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 14) throw new RangeError("MIDI file too short");
  if (ascii(bytes, 0, 4) !== "MThd") throw new Error("missing MThd header");
  const headerLength = readU32(bytes, 4);
  if (headerLength < 6) throw new Error("MThd header too short");
  const format = readU16(bytes, 8);
  const trackCount = readU16(bytes, 10);
  const divisionRaw = readU16(bytes, 12);
  if (format !== 0 && format !== 1 && format !== 2) throw new Error("unsupported SMF format " + format);
  let division;
  if (divisionRaw & 0x8000) {
    const framesPerSecond = 256 - (divisionRaw >> 8);
    const ticksPerFrame = divisionRaw & 0xff;
    division = { type: "smpte", framesPerSecond, ticksPerFrame, raw: divisionRaw };
  } else {
    if (divisionRaw === 0) throw new Error("ticks per quarter must be positive");
    division = { type: "ppq", ticksPerQuarter: divisionRaw, raw: divisionRaw };
  }
  let offset = 8 + headerLength;
  const tracks = [];
  while (offset + 8 <= bytes.length && tracks.length < trackCount) {
    const chunkType = ascii(bytes, offset, 4);
    const chunkLength = readU32(bytes, offset + 4);
    const chunkStart = offset + 8;
    if (chunkStart + chunkLength > bytes.length) throw new RangeError("truncated chunk " + chunkType);
    if (chunkType === "MTrk") {
      tracks.push(parseTrack(bytes.subarray(chunkStart, chunkStart + chunkLength), tracks.length));
    }
    offset = chunkStart + chunkLength;
  }
  if (tracks.length !== trackCount) throw new Error("expected " + trackCount + " tracks, found " + tracks.length);
  return { format, division, tracks };
}
export function parseTrack(bytes, trackIndex = 0) {
  const events = [];
  let pos = 0;
  let tick = 0;
  let runningStatus = null;
  while (pos < bytes.length) {
    const delta = decodeVlq(bytes, pos);
    pos = delta.nextOffset;
    tick += delta.value;
    if (pos >= bytes.length) throw new RangeError("truncated track event");
    let status = bytes[pos];
    if (status < 0x80) {
      if (runningStatus === null) throw new Error("running status without previous status at tick " + tick);
      status = runningStatus;
    } else {
      pos++;
      if (status < 0xf0) runningStatus = status;
      else runningStatus = null;
    }
    if (status === 0xff) {
      if (pos >= bytes.length) throw new RangeError("truncated meta event");
      const metaType = bytes[pos++];
      const len = decodeVlq(bytes, pos);
      pos = len.nextOffset;
      if (pos + len.value > bytes.length) throw new RangeError("truncated meta payload");
      const data = bytes.slice(pos, pos + len.value);
      pos += len.value;
      events.push(decodeMetaEvent(tick, metaType, data));
      if (metaType === META.END_OF_TRACK) break;
    } else if (status === 0xf0 || status === 0xf7) {
      const len = decodeVlq(bytes, pos);
      pos = len.nextOffset;
      if (pos + len.value > bytes.length) throw new RangeError("truncated sysex payload");
      const data = bytes.slice(pos, pos + len.value);
      pos += len.value;
      events.push({ tick, type: status === 0xf0 ? "sysex" : "sysexEscape", data });
    } else if (status >= 0x80 && status <= 0xef) {
      const kind = status & 0xf0;
      const channel = status & 0x0f;
      const dataBytes = kind === 0xc0 || kind === 0xd0 ? 1 : 2;
      if (pos + dataBytes > bytes.length) throw new RangeError("truncated channel event");
      const d1 = bytes[pos];
      const d2 = dataBytes === 2 ? bytes[pos + 1] : null;
      if (d1 >= 0x80 || (d2 !== null && d2 >= 0x80)) throw new Error("channel data byte has high bit set");
      pos += dataBytes;
      events.push(decodeChannelEvent(tick, kind, channel, d1, d2));
    } else {
      throw new Error("unsupported status byte 0x" + status.toString(16));
    }
  }
  return { index: trackIndex, events };
}
function decodeChannelEvent(tick, kind, channel, d1, d2) {
  const type = CHANNEL_EVENT_NAMES[kind];
  if (type === "noteOn" && d2 === 0) return { tick, type: "noteOff", channel, note: d1, velocity: 0 };
  if (type === "noteOn" || type === "noteOff") return { tick, type, channel, note: d1, velocity: d2 };
  if (type === "polyAftertouch") return { tick, type, channel, note: d1, pressure: d2 };
  if (type === "controlChange") return { tick, type, channel, controller: d1, value: d2 };
  if (type === "programChange") return { tick, type, channel, program: d1 };
  if (type === "channelAftertouch") return { tick, type, channel, pressure: d1 };
  if (type === "pitchBend") return { tick, type, channel, value: d1 + d2 * 128 };
  throw new Error("unknown channel event kind");
}
function decodeMetaEvent(tick, metaType, data) {
  const base = { tick, type: "meta", metaType, data };
  if (metaType === META.SET_TEMPO) {
    if (data.length !== 3) throw new Error("setTempo meta must be 3 bytes");
    const microsecondsPerQuarter = data[0] * 65536 + data[1] * 256 + data[2];
    return { ...base, name: "setTempo", microsecondsPerQuarter, bpm: 60000000 / microsecondsPerQuarter };
  }
  if (metaType === META.TIME_SIGNATURE) {
    if (data.length < 4) throw new Error("timeSignature meta must be 4 bytes");
    return { ...base, name: "timeSignature", numerator: data[0], denominator: Math.pow(2, data[1]), clocksPerClick: data[2], thirtySecondsPerQuarter: data[3] };
  }
  if (metaType === META.KEY_SIGNATURE) {
    if (data.length < 2) throw new Error("keySignature meta must be 2 bytes");
    const sharpsFlats = data[0] > 127 ? data[0] - 256 : data[0];
    return { ...base, name: "keySignature", sharpsFlats, minor: data[1] === 1 };
  }
  if (metaType === META.END_OF_TRACK) return { ...base, name: "endOfTrack" };
  const textTypes = new Map([[1, "text"], [2, "copyright"], [3, "trackName"], [4, "instrumentName"], [5, "lyric"], [6, "marker"], [7, "cuePoint"]]);
  if (textTypes.has(metaType)) return { ...base, name: textTypes.get(metaType), text: decodeText(data) };
  if (metaType === META.CHANNEL_PREFIX) return { ...base, name: "channelPrefix", channel: data[0] ?? 0 };
  if (metaType === META.SEQUENCE_NUMBER) return { ...base, name: "sequenceNumber", number: data.length === 2 ? data[0] * 256 + data[1] : 0 };
  if (metaType === META.SMPTE_OFFSET) {
    return { ...base, name: "smpteOffset", hours: data[0] ?? 0, minutes: data[1] ?? 0, seconds: data[2] ?? 0, frames: data[3] ?? 0, subFrames: data[4] ?? 0 };
  }
  return { ...base, name: "unknownMeta" };
}
function pushU32(out, value) {
  out.push((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
}
function pushU16(out, value) {
  out.push((value >> 8) & 0xff, value & 0xff);
}
function pushAscii(out, text) {
  for (let i = 0; i < text.length; i++) out.push(text.charCodeAt(i) & 0x7f);
}
function encodeMetaData(event) {
  if (event.data instanceof Uint8Array && event.name === undefined) return event.data;
  if (event.name === "setTempo") {
    const us = event.microsecondsPerQuarter ?? Math.round(60000000 / event.bpm);
    return new Uint8Array([(us >> 16) & 0xff, (us >> 8) & 0xff, us & 0xff]);
  }
  if (event.name === "timeSignature") {
    const denomPower = Math.round(Math.log2(event.denominator ?? 4));
    return new Uint8Array([event.numerator ?? 4, denomPower, event.clocksPerClick ?? 24, event.thirtySecondsPerQuarter ?? 8]);
  }
  if (event.name === "keySignature") {
    return new Uint8Array([(event.sharpsFlats ?? 0) & 0xff, event.minor ? 1 : 0]);
  }
  if (event.name === "endOfTrack") return new Uint8Array(0);
  if (event.text !== undefined) return encodeText(event.text);
  if (event.name === "channelPrefix") return new Uint8Array([event.channel ?? 0]);
  if (event.name === "sequenceNumber") return new Uint8Array([((event.number ?? 0) >> 8) & 0xff, (event.number ?? 0) & 0xff]);
  if (event.data instanceof Uint8Array) return event.data;
  return new Uint8Array(0);
}
const META_NAME_TO_TYPE = Object.freeze({
  text: 1, copyright: 2, trackName: 3, instrumentName: 4, lyric: 5, marker: 6,
  cuePoint: 7, channelPrefix: 0x20, endOfTrack: 0x2f, setTempo: 0x51,
  smpteOffset: 0x54, timeSignature: 0x58, keySignature: 0x59, sequenceNumber: 0,
});
function encodeChannelEvent(event, out, state) {
  const kindByType = { noteOff: 0x80, noteOn: 0x90, polyAftertouch: 0xa0, controlChange: 0xb0, programChange: 0xc0, channelAftertouch: 0xd0, pitchBend: 0xe0 };
  const kind = kindByType[event.type];
  if (kind === undefined) return false;
  const channel = clampInt(event.channel ?? 0, 0, 15);
  const status = kind | channel;
  if (state.runningStatus !== status) {
    out.push(status);
    state.runningStatus = status;
  }
  if (event.type === "noteOn" || event.type === "noteOff") {
    out.push(clampInt(event.note, 0, 127), clampInt(event.velocity ?? 64, 0, 127));
  } else if (event.type === "polyAftertouch") {
    out.push(clampInt(event.note, 0, 127), clampInt(event.pressure, 0, 127));
  } else if (event.type === "controlChange") {
    out.push(clampInt(event.controller, 0, 127), clampInt(event.value, 0, 127));
  } else if (event.type === "programChange") {
    out.push(clampInt(event.program, 0, 127));
  } else if (event.type === "channelAftertouch") {
    out.push(clampInt(event.pressure, 0, 127));
  } else if (event.type === "pitchBend") {
    const value = clampInt(event.value, 0, 16383);
    out.push(value & 0x7f, (value >> 7) & 0x7f);
  }
  return true;
}
export function writeTrack(events, options = {}) {
  const sorted = [...events].sort((a, b) => a.tick - b.tick);
  const out = [];
  const state = { runningStatus: null };
  let lastTick = 0;
  let sawEnd = false;
  for (const event of sorted) {
    if (!Number.isInteger(event.tick) || event.tick < 0) throw new RangeError("event tick must be a non-negative integer");
    const delta = event.tick - lastTick;
    lastTick = event.tick;
    for (const b of encodeVlq(delta)) out.push(b);
    if (event.type === "meta") {
      const metaType = event.metaType ?? META_NAME_TO_TYPE[event.name];
      if (metaType === undefined) throw new Error("meta event needs metaType or known name");
      const data = encodeMetaData(event);
      out.push(0xff, metaType);
      for (const b of encodeVlq(data.length)) out.push(b);
      for (const b of data) out.push(b);
      state.runningStatus = null;
      if (metaType === META.END_OF_TRACK) sawEnd = true;
    } else if (event.type === "sysex" || event.type === "sysexEscape") {
      const data = event.data instanceof Uint8Array ? event.data : new Uint8Array(event.data ?? []);
      out.push(event.type === "sysex" ? 0xf0 : 0xf7);
      for (const b of encodeVlq(data.length)) out.push(b);
      for (const b of data) out.push(b);
      state.runningStatus = null;
    } else if (!encodeChannelEvent(event, out, state)) {
      throw new Error("cannot encode event type " + event.type);
    }
  }
  if (!sawEnd && options.addEndOfTrack !== false) {
    for (const b of encodeVlq(0)) out.push(b);
    out.push(0xff, META.END_OF_TRACK, 0);
  }
  return new Uint8Array(out);
}
export function writeMidiFile(song) {
  const tracks = song.tracks ?? [];
  const format = song.format ?? (tracks.length > 1 ? 1 : 0);
  if (format === 0 && tracks.length > 1) throw new Error("format 0 allows exactly one track");
  const division = song.division ?? { type: "ppq", ticksPerQuarter: song.ticksPerQuarter ?? 480 };
  let divisionRaw;
  if (division.type === "smpte") {
    divisionRaw = ((256 - division.framesPerSecond) << 8) | division.ticksPerFrame;
  } else {
    divisionRaw = clampInt(division.ticksPerQuarter ?? 480, 1, 32767);
  }
  const out = [];
  pushAscii(out, "MThd");
  pushU32(out, 6);
  pushU16(out, format);
  pushU16(out, tracks.length);
  pushU16(out, divisionRaw);
  for (const track of tracks) {
    const events = Array.isArray(track) ? track : track.events;
    const data = writeTrack(events);
    pushAscii(out, "MTrk");
    pushU32(out, data.length);
    for (const b of data) out.push(b);
  }
  return new Uint8Array(out);
}
export class TempoMap {
  constructor(ticksPerQuarter = 480) {
    if (!(ticksPerQuarter > 0)) throw new RangeError("ticksPerQuarter must be positive");
    this.ticksPerQuarter = ticksPerQuarter;
    this.points = [{ tick: 0, bpm: 120, microsecondsPerQuarter: 500000 }];
  }
  setTempoAtTick(tick, bpm) {
    if (!Number.isInteger(tick) || tick < 0) throw new RangeError("tick must be a non-negative integer");
    if (!(bpm > 0)) throw new RangeError("bpm must be positive");
    const point = { tick, bpm, microsecondsPerQuarter: Math.round(60000000 / bpm) };
    const existing = this.points.findIndex((p) => p.tick === tick);
    if (existing >= 0) this.points[existing] = point;
    else {
      this.points.push(point);
      this.points.sort((a, b) => a.tick - b.tick);
    }
    return point;
  }
  removeTempoAtTick(tick) {
    if (tick === 0) throw new Error("cannot remove initial tempo point");
    const before = this.points.length;
    this.points = this.points.filter((p) => p.tick !== tick);
    return this.points.length !== before;
  }
  bpmAtTick(tick) {
    let current = this.points[0];
    for (const point of this.points) {
      if (point.tick <= tick) current = point;
      else break;
    }
    return current.bpm;
  }
  tickToSeconds(tick) {
    if (tick < 0) throw new RangeError("tick must be non-negative");
    let seconds = 0;
    for (let i = 0; i < this.points.length; i++) {
      const point = this.points[i];
      const nextTick = i + 1 < this.points.length ? this.points[i + 1].tick : Infinity;
      const segmentEnd = Math.min(tick, nextTick);
      if (segmentEnd > point.tick) {
        const ticks = segmentEnd - point.tick;
        seconds += (ticks / this.ticksPerQuarter) * (60 / point.bpm);
      }
      if (tick <= nextTick) break;
    }
    return seconds;
  }
  secondsToTick(seconds) {
    if (seconds < 0) throw new RangeError("seconds must be non-negative");
    let elapsed = 0;
    for (let i = 0; i < this.points.length; i++) {
      const point = this.points[i];
      const nextTick = i + 1 < this.points.length ? this.points[i + 1].tick : Infinity;
      const secondsPerTick = 60 / point.bpm / this.ticksPerQuarter;
      const segmentTicks = nextTick - point.tick;
      const segmentSeconds = segmentTicks === Infinity ? Infinity : segmentTicks * secondsPerTick;
      if (seconds <= elapsed + segmentSeconds) {
        return point.tick + (seconds - elapsed) / secondsPerTick;
      }
      elapsed += segmentSeconds;
    }
    return this.points[this.points.length - 1].tick;
  }
  tickToBeats(tick) {
    return tick / this.ticksPerQuarter;
  }
  beatsToTick(beats) {
    return Math.round(beats * this.ticksPerQuarter);
  }
  durationSeconds(fromTick, toTick) {
    return this.tickToSeconds(toTick) - this.tickToSeconds(fromTick);
  }
  toMetaEvents() {
    return this.points.map((p) => ({ tick: p.tick, type: "meta", name: "setTempo", metaType: META.SET_TEMPO, bpm: p.bpm, microsecondsPerQuarter: p.microsecondsPerQuarter }));
  }
  static fromSong(song) {
    const ppq = song.division?.ticksPerQuarter ?? 480;
    const map = new TempoMap(ppq);
    for (const track of song.tracks) {
      for (const event of track.events) {
        if (event.type === "meta" && event.name === "setTempo") map.setTempoAtTick(event.tick, event.bpm);
      }
    }
    return map;
  }
}
export function extractNotes(song) {
  const notes = [];
  const open = new Map();
  const ppq = song.division?.ticksPerQuarter ?? 480;
  const tempoMap = TempoMap.fromSong(song);
  song.tracks.forEach((track, trackIndex) => {
    for (const event of track.events) {
      const key = trackIndex + ":" + (event.channel ?? 0) + ":" + event.note;
      if (event.type === "noteOn" && event.velocity > 0) {
        if (!open.has(key)) open.set(key, []);
        open.get(key).push({ ...event, trackIndex });
      } else if (event.type === "noteOff" || (event.type === "noteOn" && event.velocity === 0)) {
        const stack = open.get(key);
        if (stack && stack.length > 0) {
          const start = stack.shift();
          notes.push(makeNote(start, event.tick, tempoMap, ppq));
        }
      }
    }
  });
  for (const stack of open.values()) {
    for (const start of stack) notes.push(makeNote(start, start.tick + ppq, tempoMap, ppq));
  }
  notes.sort((a, b) => a.startTick - b.startTick || a.note - b.note);
  return notes;
}
function makeNote(start, endTick, tempoMap, ppq) {
  return {
    note: start.note, velocity: start.velocity, channel: start.channel ?? 0,
    trackIndex: start.trackIndex, startTick: start.tick, endTick,
    durationTicks: Math.max(0, endTick - start.tick),
    startSeconds: tempoMap.tickToSeconds(start.tick),
    endSeconds: tempoMap.tickToSeconds(endTick),
    frequency: midiNoteToFrequency(start.note),
    ppq,
  };
}
export function notesToEvents(notes, channel = 0) {
  const events = [];
  for (const note of notes) {
    events.push({ tick: note.startTick, type: "noteOn", channel: note.channel ?? channel, note: note.note, velocity: note.velocity ?? 96 });
    events.push({ tick: note.endTick ?? note.startTick + (note.durationTicks ?? 480), type: "noteOff", channel: note.channel ?? channel, note: note.note, velocity: 0 });
  }
  events.sort((a, b) => a.tick - b.tick || (a.type === "noteOff" ? -1 : 1));
  return events;
}
export function transposeEvents(events, semitones, options = {}) {
  const min = options.minNote ?? 0;
  const max = options.maxNote ?? 127;
  const out = [];
  for (const event of events) {
    if ((event.type === "noteOn" || event.type === "noteOff" || event.type === "polyAftertouch") && event.note !== undefined) {
      const moved = event.note + semitones;
      if (moved < min || moved > max) {
        if (options.dropOutOfRange) continue;
        out.push({ ...event, note: clampInt(moved, min, max) });
      } else out.push({ ...event, note: moved });
    } else out.push({ ...event });
  }
  return out;
}
export function scaleVelocity(events, factor, offset = 0) {
  return events.map((event) => {
    if (event.type === "noteOn" && event.velocity > 0) {
      return { ...event, velocity: clampInt(event.velocity * factor + offset, 1, 127) };
    }
    return { ...event };
  });
}
export function songDurationTicks(song) {
  let max = 0;
  for (const track of song.tracks) {
    for (const event of track.events) max = Math.max(max, event.tick);
  }
  return max;
}
export function mergeTracks(song) {
  const events = [];
  for (const track of song.tracks) for (const event of track.events) {
    if (!(event.type === "meta" && event.name === "endOfTrack")) events.push({ ...event });
  }
  events.sort((a, b) => a.tick - b.tick);
  return { format: 0, division: song.division, tracks: [{ index: 0, events }] };
}
export function splitByChannel(song) {
  const byChannel = new Map();
  const conductor = [];
  for (const track of song.tracks) {
    for (const event of track.events) {
      if (event.channel === undefined) conductor.push(event);
      else {
        if (!byChannel.has(event.channel)) byChannel.set(event.channel, []);
        byChannel.get(event.channel).push(event);
      }
    }
  }
  const tracks = [{ index: 0, events: conductor }];
  for (const channel of [...byChannel.keys()].sort((a, b) => a - b)) {
    tracks.push({ index: tracks.length, events: byChannel.get(channel), channel });
  }
  return { format: 1, division: song.division, tracks };
}
export const NOTE_NAMES = Object.freeze(["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]);
export function noteName(note) {
  const n = clampInt(note, 0, 127);
  return NOTE_NAMES[n % 12] + (Math.floor(n / 12) - 1);
}
export function parseNoteName(name) {
  const match = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(String(name).trim());
  if (!match) throw new Error("invalid note name " + name);
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[match[1].toUpperCase()];
  const accidental = match[2] === "#" ? 1 : match[2] === "b" ? -1 : 0;
  const octave = Number.parseInt(match[3], 10);
  const note = (octave + 1) * 12 + base + accidental;
  if (note < 0 || note > 127) throw new RangeError("note out of MIDI range");
  return note;
}
export function isBlackKey(note) {
  return [1, 3, 6, 8, 10].includes(((note % 12) + 12) % 12);
}
export class MidiClock {
  constructor(ticksPerQuarter = 480, bpm = 120) {
    this.ticksPerQuarter = ticksPerQuarter;
    this.bpm = bpm;
    this.tick = 0;
    this.playing = false;
  }
  start() { this.playing = true; this.tick = 0; return this.tick; }
  stop() { this.playing = false; return this.tick; }
  continuePlayback() { this.playing = true; return this.tick; }
  advanceSeconds(seconds) {
    if (!this.playing) return this.tick;
    this.tick += seconds * (this.bpm / 60) * this.ticksPerQuarter;
    return this.tick;
  }
  setBpm(bpm) {
    if (!(bpm > 0)) throw new RangeError("bpm must be positive");
    this.bpm = bpm;
  }
  beatPhase() {
    return (this.tick / this.ticksPerQuarter) % 1;
  }
  barBeat(beatsPerBar = 4) {
    const beats = this.tick / this.ticksPerQuarter;
    return { bar: Math.floor(beats / beatsPerBar), beat: Math.floor(beats % beatsPerBar), tickInBeat: this.tick % this.ticksPerQuarter };
  }
}
