import { DEFAULT_PPQ, assertChannel, assertPitch, clampInt, concatBytes } from "./util.mjs";
export const META = {
  SEQUENCE_NUMBER: 0x00, TEXT: 0x01, COPYRIGHT: 0x02, TRACK_NAME: 0x03,
  INSTRUMENT_NAME: 0x04, LYRIC: 0x05, MARKER: 0x06, CUE_POINT: 0x07,
  CHANNEL_PREFIX: 0x20, END_OF_TRACK: 0x2f, SET_TEMPO: 0x51,
  SMPTE_OFFSET: 0x54, TIME_SIGNATURE: 0x58, KEY_SIGNATURE: 0x59,
  SEQUENCER_SPECIFIC: 0x7f,
};
export const META_NAMES = Object.fromEntries(Object.entries(META).map(([k, v]) => [v, k.toLowerCase()]));
export function encodeVLQ(value) {
  if (!Number.isInteger(value) || value < 0 || value > 0x0fffffff) {
    throw new RangeError(`encodeVLQ: value must be integer 0..0x0FFFFFFF, got ${value}`);
  }
  if (value === 0) return new Uint8Array([0]);
  const bytes = [];
  let rest = value;
  while (rest > 0) {
    bytes.unshift(rest & 0x7f);
    rest >>= 7;
  }
  for (let i = 0; i < bytes.length - 1; i++) bytes[i] |= 0x80;
  return new Uint8Array(bytes);
}
export function decodeVLQ(bytes, offset = 0) {
  let value = 0;
  let consumed = 0;
  while (true) {
    if (offset + consumed >= bytes.length) throw new RangeError("decodeVLQ: unexpected end of data");
    const byte = bytes[offset + consumed];
    consumed += 1;
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) break;
    if (consumed > 5) throw new RangeError("decodeVLQ: variable length quantity too long");
  }
  return { value, bytesRead: consumed, nextOffset: offset + consumed };
}
export function vlqLength(value) {
  return encodeVLQ(value).length;
}
class ByteReader {
  constructor(bytes) {
    this.bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    this.pos = 0;
  }
  get remaining() {
    return this.bytes.length - this.pos;
  }
  get eof() {
    return this.pos >= this.bytes.length;
  }
  readByte() {
    if (this.eof) throw new RangeError(`unexpected end of MIDI data at ${this.pos}`);
    return this.bytes[this.pos++];
  }
  peekByte() {
    if (this.eof) throw new RangeError(`unexpected end of MIDI data at ${this.pos}`);
    return this.bytes[this.pos];
  }
  readBytes(count) {
    if (this.pos + count > this.bytes.length) throw new RangeError("unexpected end of MIDI data in block");
    const out = this.bytes.slice(this.pos, this.pos + count);
    this.pos += count;
    return out;
  }
  readUint16() {
    const b = this.readBytes(2);
    return (b[0] << 8) | b[1];
  }
  readUint32() {
    const b = this.readBytes(4);
    return ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
  }
  readVLQ() {
    const { value, nextOffset } = decodeVLQ(this.bytes, this.pos);
    this.pos = nextOffset;
    return value;
  }
  readAscii(count) {
    return [...this.readBytes(count)].map((c) => String.fromCharCode(c)).join("");
  }
  skip(count) {
    if (this.pos + count > this.bytes.length) throw new RangeError("skip beyond end of MIDI data");
    this.pos += count;
  }
}
class ByteWriter {
  constructor() {
    this.chunks = [];
    this.length = 0;
  }
  push(bytes) {
    const chunk = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    this.chunks.push(chunk);
    this.length += chunk.length;
    return this;
  }
  byte(value) {
    return this.push([value & 0xff]);
  }
  uint16(value) {
    return this.push([(value >> 8) & 0xff, value & 0xff]);
  }
  uint32(value) {
    return this.push([(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]);
  }
  vlq(value) {
    return this.push(encodeVLQ(value));
  }
  ascii(text) {
    return this.push([...text].map((ch) => ch.charCodeAt(0) & 0x7f));
  }
  utf8(text) {
    return this.push(new TextEncoder().encode(text));
  }
  toBytes() {
    return concatBytes(this.chunks);
  }
}
export function bpmToMicrosecondsPerQuarter(bpm) {
  if (!Number.isFinite(bpm) || bpm <= 0) throw new RangeError(`bpm must be positive, got ${bpm}`);
  return Math.round(60000000 / bpm);
}
export function microsecondsPerQuarterToBpm(mpq) {
  if (!Number.isFinite(mpq) || mpq <= 0) throw new RangeError(`mpq must be positive, got ${mpq}`);
  return 60000000 / mpq;
}
const TEXT_META_TYPES = new Set([META.TEXT, META.COPYRIGHT, META.TRACK_NAME, META.INSTRUMENT_NAME, META.LYRIC, META.MARKER, META.CUE_POINT]);
function decodeMetaData(metaType, data) {
  const event = { type: "meta", metaType, metaName: META_NAMES[metaType] ?? `meta_${metaType}`, data: new Uint8Array(data) };
  if (TEXT_META_TYPES.has(metaType)) {
    event.text = new TextDecoder("utf-8", { fatal: false }).decode(data);
  } else if (metaType === META.SET_TEMPO && data.length === 3) {
    event.microsecondsPerQuarter = (data[0] << 16) | (data[1] << 8) | data[2];
    event.bpm = microsecondsPerQuarterToBpm(event.microsecondsPerQuarter);
  } else if (metaType === META.TIME_SIGNATURE && data.length >= 4) {
    event.numerator = data[0];
    event.denominator = 2 ** data[1];
    event.clocksPerClick = data[2];
    event.thirtySecondsPerQuarter = data[3];
  } else if (metaType === META.KEY_SIGNATURE && data.length >= 2) {
    event.sharpsFlats = data[0] > 127 ? data[0] - 256 : data[0];
    event.minor = data[1] === 1;
  } else if (metaType === META.END_OF_TRACK) {
    event.endOfTrack = true;
  } else if (metaType === META.CHANNEL_PREFIX && data.length >= 1) {
    event.channel = data[0] & 0x0f;
  } else if (metaType === META.SEQUENCE_NUMBER && data.length >= 2) {
    event.sequenceNumber = (data[0] << 8) | data[1];
  } else if (metaType === META.SMPTE_OFFSET && data.length >= 5) {
    event.smpte = { hours: data[0] & 0x1f, minutes: data[1], seconds: data[2], frames: data[3], subFrames: data[4] };
  }
  return event;
}
function encodeMetaData(event) {
  if (event.data !== undefined && event.text === undefined && event.bpm === undefined
    && event.microsecondsPerQuarter === undefined && event.numerator === undefined
    && event.sharpsFlats === undefined && event.sequenceNumber === undefined) {
    return new Uint8Array(event.data);
  }
  switch (event.metaType) {
    case META.SET_TEMPO: {
      const mpq = event.microsecondsPerQuarter ?? bpmToMicrosecondsPerQuarter(event.bpm ?? 120);
      return new Uint8Array([(mpq >> 16) & 0xff, (mpq >> 8) & 0xff, mpq & 0xff]);
    }
    case META.TIME_SIGNATURE: {
      const denomPower = Math.round(Math.log2(event.denominator ?? 4));
      return new Uint8Array([event.numerator ?? 4, denomPower, event.clocksPerClick ?? 24, event.thirtySecondsPerQuarter ?? 8]);
    }
    case META.KEY_SIGNATURE:
      return new Uint8Array([(event.sharpsFlats ?? 0) & 0xff, event.minor ? 1 : 0]);
    case META.END_OF_TRACK:
      return new Uint8Array(0);
    case META.CHANNEL_PREFIX:
      return new Uint8Array([event.channel ?? 0]);
    case META.SEQUENCE_NUMBER: {
      const n = event.sequenceNumber ?? 0;
      return new Uint8Array([(n >> 8) & 0xff, n & 0xff]);
    }
    default:
      if (event.text !== undefined) return new TextEncoder().encode(event.text);
      return new Uint8Array(event.data ?? []);
  }
}
function parseTrackChunk(reader, chunkEnd) {
  const events = [];
  let tick = 0;
  let runningStatus = 0;
  while (reader.pos < chunkEnd) {
    const delta = reader.readVLQ();
    tick += delta;
    let status = reader.peekByte();
    if (status < 0x80) {
      if (runningStatus === 0) throw new SyntaxError(`running status used before any status byte at tick ${tick}`);
      status = runningStatus;
    } else {
      reader.readByte();
      if (status < 0xf0) runningStatus = status;
      else runningStatus = 0;
    }
    if (status === 0xff) {
      const metaType = reader.readByte();
      const length = reader.readVLQ();
      const data = reader.readBytes(length);
      events.push({ tick, delta, ...decodeMetaData(metaType, data) });
      continue;
    }
    if (status === 0xf0 || status === 0xf7) {
      const length = reader.readVLQ();
      const data = reader.readBytes(length);
      events.push({ tick, delta, type: "sysex", escape: status === 0xf7, data: new Uint8Array(data) });
      continue;
    }
    if (status >= 0xf0) throw new SyntaxError(`unsupported system status 0x${status.toString(16)} in SMF track`);
    const kind = status & 0xf0;
    const channel = status & 0x0f;
    const data1 = reader.readByte() & 0x7f;
    const needsTwo = kind !== 0xc0 && kind !== 0xd0;
    const data2 = needsTwo ? reader.readByte() & 0x7f : undefined;
    if (kind === 0x90 && data2 > 0) {
      events.push({ tick, delta, type: "noteOn", channel, pitch: data1, velocity: data2 });
    } else if (kind === 0x80 || (kind === 0x90 && data2 === 0)) {
      events.push({ tick, delta, type: "noteOff", channel, pitch: data1, velocity: data2 ?? 0 });
    } else if (kind === 0xa0) {
      events.push({ tick, delta, type: "polyAftertouch", channel, pitch: data1, pressure: data2 });
    } else if (kind === 0xb0) {
      events.push({ tick, delta, type: "controlChange", channel, controller: data1, value: data2 });
    } else if (kind === 0xc0) {
      events.push({ tick, delta, type: "programChange", channel, program: data1 });
    } else if (kind === 0xd0) {
      events.push({ tick, delta, type: "channelAftertouch", channel, pressure: data1 });
    } else if (kind === 0xe0) {
      events.push({ tick, delta, type: "pitchBend", channel, value: ((data2 << 7) | data1) - 8192, raw: (data2 << 7) | data1 });
    }
  }
  if (reader.pos !== chunkEnd) throw new SyntaxError(`track chunk overrun: pos ${reader.pos}, expected ${chunkEnd}`);
  return events;
}
export function parseSMF(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const reader = new ByteReader(bytes);
  const magic = reader.readAscii(4);
  if (magic !== "MThd") throw new SyntaxError(`parseSMF: expected MThd header, got "${magic}"`);
  const headerLength = reader.readUint32();
  if (headerLength < 6) throw new SyntaxError(`parseSMF: header too short (${headerLength})`);
  const format = reader.readUint16();
  const trackCount = reader.readUint16();
  const division = reader.readUint16();
  if (headerLength > 6) reader.skip(headerLength - 6);
  let ppq = DEFAULT_PPQ;
  let smpte = null;
  if (division & 0x8000) {
    const fps = 256 - ((division >> 8) & 0xff);
    smpte = { framesPerSecond: fps, ticksPerFrame: division & 0xff };
    ppq = smpte.framesPerSecond * smpte.ticksPerFrame;
  } else {
    ppq = division;
  }
  if (ppq <= 0) throw new SyntaxError("parseSMF: division must be positive");
  const tracks = [];
  const unknownChunks = [];
  while (!reader.eof && tracks.length < trackCount) {
    if (reader.remaining < 8) throw new SyntaxError("parseSMF: truncated chunk header");
    const chunkType = reader.readAscii(4);
    const chunkLength = reader.readUint32();
    const chunkEnd = reader.pos + chunkLength;
    if (chunkEnd > bytes.length) throw new SyntaxError(`parseSMF: chunk ${chunkType} extends past end of file`);
    if (chunkType === "MTrk") {
      const events = parseTrackChunk(reader, chunkEnd);
      const nameEvent = events.find((e) => e.type === "meta" && e.metaType === META.TRACK_NAME);
      tracks.push({ name: nameEvent?.text ?? "", events });
    } else {
      unknownChunks.push({ type: chunkType, data: reader.readBytes(chunkLength) });
    }
  }
  if (tracks.length !== trackCount) {
    throw new SyntaxError(`parseSMF: header promised ${trackCount} tracks, found ${tracks.length}`);
  }
  return { format, ppq, smpte, tracks, unknownChunks };
}
const CHANNEL_STATUS = {
  noteOff: 0x80, noteOn: 0x90, polyAftertouch: 0xa0, controlChange: 0xb0,
  programChange: 0xc0, channelAftertouch: 0xd0, pitchBend: 0xe0,
};
function eventSortRank(event) {
  if (event.type === "meta" && event.metaType === META.END_OF_TRACK) return 90;
  if (event.type === "noteOff") return 10;
  if (event.type === "meta") return 20;
  if (event.type === "controlChange" || event.type === "programChange") return 30;
  if (event.type === "noteOn") return 40;
  return 50;
}
export function sortTrackEvents(events) {
  return [...events].sort((a, b) => (a.tick - b.tick) || (eventSortRank(a) - eventSortRank(b)));
}
function writeTrackChunk(events, { useRunningStatus = true } = {}) {
  const sorted = sortTrackEvents(events);
  const writer = new ByteWriter();
  let lastTick = 0;
  let runningStatus = 0;
  let sawEndOfTrack = false;
  for (const event of sorted) {
    const tick = Math.max(lastTick, Math.round(event.tick ?? lastTick));
    writer.vlq(tick - lastTick);
    lastTick = tick;
    if (event.type === "meta") {
      const data = encodeMetaData(event);
      writer.byte(0xff).byte(event.metaType).vlq(data.length).push(data);
      runningStatus = 0;
      if (event.metaType === META.END_OF_TRACK) sawEndOfTrack = true;
      continue;
    }
    if (event.type === "sysex") {
      const data = new Uint8Array(event.data ?? []);
      writer.byte(event.escape ? 0xf7 : 0xf0).vlq(data.length).push(data);
      runningStatus = 0;
      continue;
    }
    const base = CHANNEL_STATUS[event.type];
    if (base === undefined) throw new TypeError(`writeSMF: unknown event type "${event.type}"`);
    const channel = assertChannel(event.channel ?? 0);
    const status = base | channel;
    if (!useRunningStatus || status !== runningStatus) writer.byte(status);
    runningStatus = status;
    if (event.type === "noteOn" || event.type === "noteOff") {
      writer.byte(assertPitch(event.pitch)).byte(clampInt(event.velocity ?? (event.type === "noteOn" ? 100 : 0), 0, 127));
    } else if (event.type === "polyAftertouch") {
      writer.byte(assertPitch(event.pitch)).byte(clampInt(event.pressure ?? 0, 0, 127));
    } else if (event.type === "controlChange") {
      writer.byte(clampInt(event.controller, 0, 127)).byte(clampInt(event.value ?? 0, 0, 127));
    } else if (event.type === "programChange") {
      writer.byte(clampInt(event.program, 0, 127));
    } else if (event.type === "channelAftertouch") {
      writer.byte(clampInt(event.pressure ?? 0, 0, 127));
    } else if (event.type === "pitchBend") {
      const raw = clampInt(event.raw ?? (event.value ?? 0) + 8192, 0, 16383);
      writer.byte(raw & 0x7f).byte((raw >> 7) & 0x7f);
    }
  }
  if (!sawEndOfTrack) {
    writer.vlq(0).byte(0xff).byte(META.END_OF_TRACK).vlq(0);
  }
  return writer.toBytes();
}
export function writeSMF(song, options = {}) {
  const tracks = song.tracks ?? [];
  if (tracks.length === 0) throw new RangeError("writeSMF: at least one track is required");
  const format = song.format ?? (tracks.length > 1 ? 1 : 0);
  const ppq = song.ppq ?? DEFAULT_PPQ;
  if (!Number.isInteger(ppq) || ppq <= 0 || ppq > 0x7fff) throw new RangeError(`writeSMF: ppq must be 1..32767, got ${ppq}`);
  if (format === 0 && tracks.length !== 1) throw new RangeError("writeSMF: format 0 allows exactly one track");
  const writer = new ByteWriter();
  writer.ascii("MThd").uint32(6).uint16(format).uint16(tracks.length).uint16(ppq);
  for (const track of tracks) {
    const events = [...(track.events ?? [])];
    if (track.name && !events.some((e) => e.type === "meta" && e.metaType === META.TRACK_NAME)) {
      events.unshift({ tick: 0, type: "meta", metaType: META.TRACK_NAME, text: track.name });
    }
    const chunk = writeTrackChunk(events, options);
    writer.ascii("MTrk").uint32(chunk.length).push(chunk);
  }
  return writer.toBytes();
}
export function notesToEvents(notes, { channel = 0 } = {}) {
  const events = [];
  for (const note of notes) {
    if (note.muted) continue;
    const ch = note.channel ?? channel;
    events.push({ tick: Math.round(note.start), type: "noteOn", channel: ch, pitch: note.pitch, velocity: clampInt(note.velocity ?? 100, 1, 127) });
    events.push({ tick: Math.round(note.start + note.duration), type: "noteOff", channel: ch, pitch: note.pitch, velocity: 0 });
  }
  return sortTrackEvents(events);
}
export function eventsToNotes(events) {
  const open = new Map();
  const notes = [];
  const keyOf = (channel, pitch) => `${channel}:${pitch}`;
  let lastTick = 0;
  for (const event of sortTrackEvents(events)) {
    lastTick = Math.max(lastTick, event.tick);
    if (event.type === "noteOn" && event.velocity > 0) {
      const key = keyOf(event.channel, event.pitch);
      if (!open.has(key)) open.set(key, []);
      open.get(key).push(event);
    } else if (event.type === "noteOff" || (event.type === "noteOn" && event.velocity === 0)) {
      const key = keyOf(event.channel, event.pitch);
      const stack = open.get(key);
      if (stack && stack.length > 0) {
        const start = stack.shift();
        notes.push({
          pitch: event.pitch, start: start.tick,
          duration: Math.max(1, event.tick - start.tick),
          velocity: start.velocity, channel: event.channel,
        });
      }
    }
  }
  for (const stack of open.values()) {
    for (const start of stack) {
      notes.push({
        pitch: start.pitch, start: start.tick,
        duration: Math.max(1, lastTick - start.tick),
        velocity: start.velocity, channel: start.channel, unterminated: true,
      });
    }
  }
  return notes.sort((a, b) => (a.start - b.start) || (a.pitch - b.pitch));
}
export function extractTempoEvents(song) {
  const out = [];
  for (const track of song.tracks) {
    for (const event of track.events) {
      if (event.type === "meta" && event.metaType === META.SET_TEMPO) {
        out.push({ tick: event.tick, bpm: event.bpm, microsecondsPerQuarter: event.microsecondsPerQuarter });
      }
    }
  }
  return out.sort((a, b) => a.tick - b.tick);
}
export function extractTimeSignatures(song) {
  const out = [];
  for (const track of song.tracks) {
    for (const event of track.events) {
      if (event.type === "meta" && event.metaType === META.TIME_SIGNATURE) {
        out.push({ tick: event.tick, numerator: event.numerator, denominator: event.denominator });
      }
    }
  }
  return out.sort((a, b) => a.tick - b.tick);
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
  for (const track of song.tracks) events.push(...track.events);
  return { format: 0, ppq: song.ppq, tracks: [{ name: song.tracks[0]?.name ?? "", events: sortTrackEvents(events) }] };
}
export function splitByChannel(song) {
  const byChannel = new Map();
  const metaEvents = [];
  for (const track of song.tracks) {
    for (const event of track.events) {
      if (event.channel === undefined) metaEvents.push(event);
      else {
        if (!byChannel.has(event.channel)) byChannel.set(event.channel, []);
        byChannel.get(event.channel).push(event);
      }
    }
  }
  const tracks = [{ name: "meta", events: sortTrackEvents(metaEvents) }];
  for (const channel of [...byChannel.keys()].sort((a, b) => a - b)) {
    tracks.push({ name: `channel ${channel + 1}`, events: sortTrackEvents(byChannel.get(channel)) });
  }
  return { format: 1, ppq: song.ppq, tracks };
}
export function transposeEvents(events, semitones, { channels = null } = {}) {
  return events.map((event) => {
    if (event.pitch === undefined) return { ...event };
    if (channels !== null && !channels.includes(event.channel)) return { ...event };
    const pitch = event.pitch + semitones;
    if (pitch < 0 || pitch > 127) return null;
    return { ...event, pitch };
  }).filter((event) => event !== null);
}
export function scaleEventTicks(events, factor) {
  if (!Number.isFinite(factor) || factor <= 0) throw new RangeError(`scaleEventTicks: factor must be positive, got ${factor}`);
  return events.map((event) => ({ ...event, tick: Math.round(event.tick * factor) }));
}
export function makeMetaText(tick, metaType, text) {
  return { tick, type: "meta", metaType, text };
}
export function makeTempoEvent(tick, bpm) {
  return { tick, type: "meta", metaType: META.SET_TEMPO, bpm, microsecondsPerQuarter: bpmToMicrosecondsPerQuarter(bpm) };
}
export function makeTimeSignatureEvent(tick, numerator, denominator) {
  return { tick, type: "meta", metaType: META.TIME_SIGNATURE, numerator, denominator, clocksPerClick: 24, thirtySecondsPerQuarter: 8 };
}
export function makeKeySignatureEvent(tick, sharpsFlats, minor = false) {
  return { tick, type: "meta", metaType: META.KEY_SIGNATURE, sharpsFlats, minor };
}
export function describeEvent(event) {
  switch (event.type) {
    case "noteOn": return `@${event.tick} noteOn ch${event.channel} pitch=${event.pitch} vel=${event.velocity}`;
    case "noteOff": return `@${event.tick} noteOff ch${event.channel} pitch=${event.pitch}`;
    case "controlChange": return `@${event.tick} cc ch${event.channel} #${event.controller}=${event.value}`;
    case "programChange": return `@${event.tick} program ch${event.channel} #${event.program}`;
    case "pitchBend": return `@${event.tick} bend ch${event.channel} ${event.value}`;
    case "meta": return `@${event.tick} meta ${event.metaName ?? event.metaType}${event.text ? ` "${event.text}"` : ""}${event.bpm ? ` ${event.bpm.toFixed(2)}bpm` : ""}`;
    case "sysex": return `@${event.tick} sysex ${event.data?.length ?? 0} bytes`;
    default: return `@${event.tick} ${event.type}`;
  }
}
