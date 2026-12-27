import { clamp, clamp01, midiToNoteName } from "./util.mjs";
export const MIDI_PROGRAM_HARP = 46;
export const MIDI_PROGRAM_ORCHESTRAL_HARP = 46;
export function encodeVarLen(value) {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError("variable length value must be a non-negative integer");
  }
  if (value === 0) {
    return [0];
  }
  const bytes = [];
  let remaining = value;
  while (remaining > 0) {
    bytes.unshift(remaining & 0x7f);
    remaining >>= 7;
  }
  for (let i = 0; i < bytes.length - 1; i++) {
    bytes[i] |= 0x80;
  }
  return bytes;
}
export function decodeVarLen(bytes, offset) {
  let value = 0;
  let position = offset;
  let count = 0;
  while (position < bytes.length) {
    const byte = bytes[position++];
    count++;
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) {
      return { value, bytesRead: count, nextOffset: position };
    }
    if (count > 5) {
      throw new RangeError("variable length quantity too long");
    }
  }
  throw new RangeError("unexpected end of MIDI data in variable length quantity");
}
export function writeUint16(value) {
  return [(value >> 8) & 0xff, value & 0xff];
}
export function writeUint32(value) {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}
export function readUint16(bytes, offset) {
  return (bytes[offset] << 8) | bytes[offset + 1];
}
export function readUint32(bytes, offset) {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}
export function asciiBytes(text) {
  const bytes = [];
  for (let i = 0; i < text.length; i++) {
    bytes.push(text.charCodeAt(i) & 0x7f);
  }
  return bytes;
}
export function utf8Bytes(text) {
  return [...new TextEncoder().encode(text)];
}
export function bytesToText(bytes) {
  return new TextDecoder("utf-8", { fatal: false }).decode(Uint8Array.from(bytes));
}
export function metaEvent(type, data) {
  return [0xff, type, ...encodeVarLen(data.length), ...data];
}
export function trackNameEvent(name) {
  return metaEvent(0x03, utf8Bytes(name));
}
export function tempoEvent(bpm) {
  const microseconds = Math.round(60000000 / bpm);
  return metaEvent(0x51, [(microseconds >> 16) & 0xff, (microseconds >> 8) & 0xff, microseconds & 0xff]);
}
export function timeSignatureEvent(numerator = 4, denominator = 4, clocksPerClick = 24, thirtySecondsPerQuarter = 8) {
  const denominatorPower = Math.round(Math.log2(denominator));
  return metaEvent(0x58, [numerator, denominatorPower, clocksPerClick, thirtySecondsPerQuarter]);
}
export function keySignatureEvent(sharpsOrFlats = 0, minor = false) {
  return metaEvent(0x59, [sharpsOrFlats & 0xff, minor ? 1 : 0]);
}
export function endOfTrackEvent() {
  return metaEvent(0x2f, []);
}
export function noteOnEvent(channel, note, velocity) {
  return [0x90 | (channel & 0x0f), clamp(Math.round(note), 0, 127), clamp(Math.round(velocity), 1, 127)];
}
export function noteOffEvent(channel, note, velocity = 64) {
  return [0x80 | (channel & 0x0f), clamp(Math.round(note), 0, 127), clamp(Math.round(velocity), 0, 127)];
}
export function controlChangeEvent(channel, controller, value) {
  return [0xb0 | (channel & 0x0f), clamp(Math.round(controller), 0, 127), clamp(Math.round(value), 0, 127)];
}
export function programChangeEvent(channel, program) {
  return [0xc0 | (channel & 0x0f), clamp(Math.round(program), 0, 127)];
}
export function pitchBendEvent(channel, value) {
  const clamped = clamp(Math.round(value), 0, 16383);
  return [0xe0 | (channel & 0x0f), clamped & 0x7f, (clamped >> 7) & 0x7f];
}
export function channelAftertouchEvent(channel, pressure) {
  return [0xd0 | (channel & 0x0f), clamp(Math.round(pressure), 0, 127)];
}
export function buildTrack(timedEvents) {
  const sorted = timedEvents.slice().sort((a, b) => a.tick - b.tick || (a.priority || 0) - (b.priority || 0));
  const bytes = [];
  let previousTick = 0;
  for (const event of sorted) {
    const delta = Math.max(0, Math.round(event.tick) - previousTick);
    bytes.push(...encodeVarLen(delta));
    bytes.push(...event.data);
    previousTick = Math.round(event.tick);
  }
  bytes.push(...encodeVarLen(0));
  bytes.push(...endOfTrackEvent());
  return Uint8Array.from([...asciiBytes("MTrk"), ...writeUint32(bytes.length), ...bytes]);
}
export function eventsToMidiTrack(events, options = {}) {
  const ppq = options.ppq || 480;
  const bpm = options.bpm || 96;
  const channel = options.channel ?? 0;
  const program = options.program ?? MIDI_PROGRAM_HARP;
  const timed = [];
  timed.push({ tick: 0, priority: 0, data: trackNameEvent(options.trackName || "Harp") });
  timed.push({ tick: 0, priority: 1, data: programChangeEvent(channel, program) });
  if (options.includeTempo !== false) {
    timed.push({ tick: 0, priority: 2, data: tempoEvent(bpm) });
  }
  if (options.timeSignature) {
    timed.push({ tick: 0, priority: 3, data: timeSignatureEvent(options.timeSignature[0], options.timeSignature[1]) });
  }
  if (options.keySignature !== undefined) {
    timed.push({ tick: 0, priority: 4, data: keySignatureEvent(options.keySignature, options.minorKey) });
  }
  for (const event of events) {
    if (event.type === "pedal" || event.type === "pedals") {
      const tick = eventTick(event, ppq, bpm);
      const pedals = event.pedals || {};
      const letters = ["C", "D", "E", "F", "G", "A", "B"];
      letters.forEach((letter, i) => {
        const position = pedals[letter] ?? 0;
        timed.push({ tick, priority: 5, data: controlChangeEvent(channel, 20 + i, (position + 1) * 42) });
      });
      continue;
    }
    if (event.type !== "note" && event.midi === undefined) {
      continue;
    }
    const startTick = eventTick(event, ppq, bpm);
    const durationTicks = eventDurationTicks(event, ppq, bpm);
    const midi = clamp(Math.round(event.soundingMidi ?? event.midi), 0, 127);
    const velocity = clamp(Math.round(clamp01(event.velocity ?? 0.8) * 127), 1, 127);
    timed.push({ tick: startTick, priority: 10, data: noteOnEvent(channel, midi, velocity) });
    timed.push({ tick: startTick + Math.max(1, durationTicks), priority: 9, data: noteOffEvent(channel, midi, 48) });
    if (event.technique === "harmonic") {
      timed.push({ tick: startTick, priority: 8, data: controlChangeEvent(channel, 80, 127) });
      timed.push({ tick: startTick + Math.max(1, durationTicks), priority: 11, data: controlChangeEvent(channel, 80, 0) });
    }
  }
  return buildTrack(timed);
}
export function eventTick(event, ppq, bpm) {
  if (event.startTick !== undefined) {
    return Math.round(event.startTick);
  }
  if (event.startBeat !== undefined) {
    return Math.round(event.startBeat * ppq);
  }
  if (event.startSec !== undefined) {
    return Math.round((event.startSec * bpm * ppq) / 60);
  }
  return 0;
}
export function eventDurationTicks(event, ppq, bpm) {
  if (event.durationTicks !== undefined) {
    return Math.round(event.durationTicks);
  }
  if (event.durationBeats !== undefined) {
    return Math.round(event.durationBeats * ppq);
  }
  if (event.durationSec !== undefined) {
    return Math.round((event.durationSec * bpm * ppq) / 60);
  }
  return ppq;
}
export function writeSMF(events, options = {}) {
  const ppq = options.ppq || 480;
  const bpm = options.bpm || 96;
  const format = options.format ?? 1;
  const tracks = [];
  if (format === 1) {
    const conductor = [];
    conductor.push({ tick: 0, priority: 0, data: trackNameEvent(options.title || "TempleOS-paw Harp") });
    conductor.push({ tick: 0, priority: 1, data: tempoEvent(bpm) });
    if (options.timeSignature) {
      conductor.push({ tick: 0, priority: 2, data: timeSignatureEvent(options.timeSignature[0], options.timeSignature[1]) });
    }
    if (options.keySignature !== undefined) {
      conductor.push({ tick: 0, priority: 3, data: keySignatureEvent(options.keySignature, options.minorKey) });
    }
    if (options.tempoMap) {
      for (const point of options.tempoMap) {
        if (point.beat > 0) {
          conductor.push({ tick: Math.round(point.beat * ppq), priority: 1, data: tempoEvent(point.bpm) });
        }
      }
    }
    if (options.markers) {
      for (const marker of options.markers) {
        conductor.push({ tick: Math.round((marker.beat || 0) * ppq), priority: 4, data: metaEvent(0x06, utf8Bytes(marker.label || "")) });
      }
    }
    tracks.push(buildTrack(conductor));
    tracks.push(eventsToMidiTrack(events, { ...options, includeTempo: false }));
    if (options.extraTracks) {
      for (const extra of options.extraTracks) {
        tracks.push(eventsToMidiTrack(extra.events, { ...options, ...extra, includeTempo: false }));
      }
    }
  } else if (format === 0) {
    tracks.push(eventsToMidiTrack(events, options));
  } else {
    throw new RangeError("only SMF format 0 and 1 are supported for writing");
  }
  const header = Uint8Array.from([
    ...asciiBytes("MThd"),
    ...writeUint32(6),
    ...writeUint16(format),
    ...writeUint16(tracks.length),
    ...writeUint16(ppq),
  ]);
  const totalLength = header.length + tracks.reduce((sum, track) => sum + track.length, 0);
  const out = new Uint8Array(totalLength);
  out.set(header, 0);
  let offset = header.length;
  for (const track of tracks) {
    out.set(track, offset);
    offset += track.length;
  }
  return out;
}
export function compiledScoreToSMF(compiled, options = {}) {
  return writeSMF(compiled.events, {
    bpm: compiled.bpm,
    tempoMap: compiled.tempoMap,
    markers: compiled.markers,
    title: compiled.title,
    ...options,
  });
}
export function parseSMF(bytesInput) {
  const bytes = bytesInput instanceof Uint8Array ? bytesInput : Uint8Array.from(bytesInput);
  if (bytes.length < 14) {
    throw new RangeError("MIDI file too short");
  }
  const magic = bytesToText(bytes.slice(0, 4));
  if (magic !== "MThd") {
    throw new SyntaxError("not a Standard MIDI File: missing MThd");
  }
  const headerLength = readUint32(bytes, 4);
  const format = readUint16(bytes, 8);
  const trackCount = readUint16(bytes, 10);
  const division = readUint16(bytes, 12);
  const smpte = (division & 0x8000) !== 0;
  const ppq = smpte ? null : division;
  let offset = 8 + headerLength;
  const tracks = [];
  for (let trackIndex = 0; trackIndex < trackCount && offset + 8 <= bytes.length; trackIndex++) {
    const chunkType = bytesToText(bytes.slice(offset, offset + 4));
    const chunkLength = readUint32(bytes, offset + 4);
    const chunkStart = offset + 8;
    const chunkEnd = Math.min(bytes.length, chunkStart + chunkLength);
    if (chunkType === "MTrk") {
      tracks.push(parseTrack(bytes.slice(chunkStart, chunkEnd), trackIndex));
    }
    offset = chunkStart + chunkLength;
  }
  const tempoMap = collectTempoMap(tracks, ppq || 480);
  const notes = collectNotes(tracks, ppq || 480, tempoMap);
  return {
    format,
    trackCount,
    division,
    ppq,
    smpte,
    tracks,
    tempoMap,
    notes,
    durationTicks: tracks.reduce((max, track) => Math.max(max, track.durationTicks), 0),
  };
}
export function parseTrack(bytes, trackIndex = 0) {
  const events = [];
  let offset = 0;
  let tick = 0;
  let runningStatus = null;
  let name = "";
  while (offset < bytes.length) {
    const delta = decodeVarLen(bytes, offset);
    offset = delta.nextOffset;
    tick += delta.value;
    if (offset >= bytes.length) {
      break;
    }
    let status = bytes[offset];
    if (status < 0x80) {
      if (runningStatus === null) {
        throw new SyntaxError("running status without previous status at tick " + tick);
      }
      status = runningStatus;
    } else {
      offset++;
      if (status < 0xf0) {
        runningStatus = status;
      } else {
        runningStatus = null;
      }
    }
    if (status === 0xff) {
      const metaType = bytes[offset++];
      const length = decodeVarLen(bytes, offset);
      offset = length.nextOffset;
      const data = bytes.slice(offset, offset + length.value);
      offset += length.value;
      const event = { tick, type: "meta", metaType, data: Uint8Array.from(data), trackIndex };
      if (metaType === 0x03) {
        name = bytesToText(data);
        event.name = name;
      } else if (metaType === 0x51 && data.length === 3) {
        const microseconds = (data[0] << 16) | (data[1] << 8) | data[2];
        event.bpm = 60000000 / microseconds;
        event.microsecondsPerQuarter = microseconds;
      } else if (metaType === 0x58 && data.length >= 2) {
        event.numerator = data[0];
        event.denominator = Math.pow(2, data[1]);
      } else if (metaType === 0x59 && data.length >= 2) {
        event.sharpsOrFlats = data[0] > 127 ? data[0] - 256 : data[0];
        event.minor = data[1] === 1;
      } else if (metaType === 0x06 || metaType === 0x01 || metaType === 0x02) {
        event.text = bytesToText(data);
      }
      events.push(event);
      if (metaType === 0x2f) {
        break;
      }
      continue;
    }
    if (status === 0xf0 || status === 0xf7) {
      const length = decodeVarLen(bytes, offset);
      offset = length.nextOffset;
      const data = bytes.slice(offset, offset + length.value);
      offset += length.value;
      events.push({ tick, type: "sysex", data: Uint8Array.from(data), trackIndex });
      continue;
    }
    const kind = status & 0xf0;
    const channel = status & 0x0f;
    const dataBytesNeeded = kind === 0xc0 || kind === 0xd0 ? 1 : 2;
    const data1 = bytes[offset++];
    const data2 = dataBytesNeeded === 2 ? bytes[offset++] : null;
    if (kind === 0x90 && data2 > 0) {
      events.push({ tick, type: "noteOn", channel, note: data1, velocity: data2, trackIndex });
    } else if (kind === 0x80 || (kind === 0x90 && data2 === 0)) {
      events.push({ tick, type: "noteOff", channel, note: data1, velocity: data2 || 0, trackIndex });
    } else if (kind === 0xb0) {
      events.push({ tick, type: "controlChange", channel, controller: data1, value: data2, trackIndex });
    } else if (kind === 0xc0) {
      events.push({ tick, type: "programChange", channel, program: data1, trackIndex });
    } else if (kind === 0xe0) {
      events.push({ tick, type: "pitchBend", channel, value: data1 | (data2 << 7), trackIndex });
    } else if (kind === 0xa0) {
      events.push({ tick, type: "polyAftertouch", channel, note: data1, pressure: data2, trackIndex });
    } else if (kind === 0xd0) {
      events.push({ tick, type: "channelAftertouch", channel, pressure: data1, trackIndex });
    } else {
      events.push({ tick, type: "channel", status, channel, data1, data2, trackIndex });
    }
  }
  return {
    index: trackIndex,
    name,
    events,
    durationTicks: tick,
    noteCount: events.filter((event) => event.type === "noteOn").length,
  };
}
export function collectTempoMap(tracks, ppq) {
  const points = [{ tick: 0, beat: 0, bpm: 120 }];
  for (const track of tracks) {
    for (const event of track.events) {
      if (event.type === "meta" && event.metaType === 0x51 && event.bpm) {
        const existing = points.find((point) => point.tick === event.tick);
        if (existing) {
          existing.bpm = event.bpm;
        } else {
          points.push({ tick: event.tick, beat: event.tick / ppq, bpm: event.bpm });
        }
      }
    }
  }
  points.sort((a, b) => a.tick - b.tick);
  return points;
}
export function tickToSeconds(tick, ppq, tempoMap) {
  let seconds = 0;
  let previousTick = 0;
  let previousBpm = tempoMap[0]?.bpm || 120;
  for (let i = 1; i < tempoMap.length; i++) {
    const point = tempoMap[i];
    if (tick <= point.tick) {
      break;
    }
    seconds += ((point.tick - previousTick) / ppq) * (60 / previousBpm);
    previousTick = point.tick;
    previousBpm = point.bpm;
  }
  seconds += ((tick - previousTick) / ppq) * (60 / previousBpm);
  return seconds;
}
export function collectNotes(tracks, ppq, tempoMap) {
  const open = new Map();
  const notes = [];
  for (const track of tracks) {
    for (const event of track.events) {
      const key = event.channel + ":" + event.note;
      if (event.type === "noteOn") {
        if (!open.has(key)) {
          open.set(key, []);
        }
        open.get(key).push(event);
      } else if (event.type === "noteOff") {
        const stack = open.get(key);
        if (stack && stack.length) {
          const start = stack.shift();
          notes.push(makeImportedNote(start, event.tick, ppq, tempoMap));
        }
      }
    }
  }
  for (const stack of open.values()) {
    for (const start of stack) {
      notes.push(makeImportedNote(start, start.tick + ppq, ppq, tempoMap));
    }
  }
  notes.sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);
  return notes;
}
export function makeImportedNote(startEvent, endTick, ppq, tempoMap) {
  const startSec = tickToSeconds(startEvent.tick, ppq, tempoMap);
  const endSec = tickToSeconds(endTick, ppq, tempoMap);
  return {
    type: "note",
    midi: startEvent.note,
    name: midiToNoteName(startEvent.note),
    channel: startEvent.channel,
    trackIndex: startEvent.trackIndex,
    startTick: startEvent.tick,
    endTick,
    durationTicks: Math.max(1, endTick - startEvent.tick),
    startBeat: startEvent.tick / ppq,
    durationBeats: Math.max(1, endTick - startEvent.tick) / ppq,
    startSec,
    durationSec: Math.max(0.01, endSec - startSec),
    velocity: startEvent.velocity / 127,
    technique: "pluck",
  };
}
export function importSMFToEvents(bytes, options = {}) {
  const parsed = parseSMF(bytes);
  let notes = parsed.notes;
  if (options.channel !== undefined) {
    notes = notes.filter((note) => note.channel === options.channel);
  }
  if (options.trackIndex !== undefined) {
    notes = notes.filter((note) => note.trackIndex === options.trackIndex);
  }
  if (options.transpose) {
    notes = notes.map((note) => ({ ...note, midi: clamp(note.midi + options.transpose, 0, 127) }));
  }
  return { ...parsed, events: notes };
}
export function midiFileSummary(bytes) {
  const parsed = parseSMF(bytes);
  const programs = [];
  const controllers = new Set();
  for (const track of parsed.tracks) {
    for (const event of track.events) {
      if (event.type === "programChange") {
        programs.push({ channel: event.channel, program: event.program, tick: event.tick });
      }
      if (event.type === "controlChange") {
        controllers.add(event.controller);
      }
    }
  }
  const pitches = parsed.notes.map((note) => note.midi);
  return {
    format: parsed.format,
    ppq: parsed.ppq,
    trackCount: parsed.trackCount,
    noteCount: parsed.notes.length,
    durationTicks: parsed.durationTicks,
    durationSec: parsed.notes.reduce((max, note) => Math.max(max, note.startSec + note.durationSec), 0),
    pitchRange: pitches.length ? { low: Math.min(...pitches), high: Math.max(...pitches) } : null,
    programs,
    controllers: [...controllers].sort((a, b) => a - b),
    tempoMap: parsed.tempoMap,
    trackNames: parsed.tracks.map((track) => track.name),
  };
}
export function quantizeMidiNotes(notes, ppq = 480, grid = 16) {
  const gridTicks = (ppq * 4) / grid;
  return notes.map((note) => {
    const startTick = Math.round(note.startTick / gridTicks) * gridTicks;
    const durationTicks = Math.max(gridTicks, Math.round(note.durationTicks / gridTicks) * gridTicks);
    return { ...note, startTick, durationTicks, startBeat: startTick / ppq, durationBeats: durationTicks / ppq };
  });
}
