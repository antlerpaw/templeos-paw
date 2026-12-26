import { clamp } from "./util.mjs";
import { Score, Part, Note } from "./score.mjs";
import { getInstrument } from "./instruments.mjs";
export function encodeVlq(value) {
  if (!Number.isInteger(value) || value < 0) throw new RangeError("VLQ value must be a non-negative integer");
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
  let index = offset;
  while (index < bytes.length) {
    const byte = bytes[index++];
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) return { value, nextOffset: index };
    if (index - offset > 5) throw new RangeError("VLQ too long");
  }
  throw new RangeError("truncated VLQ");
}
function writeUint32(bytes, value) {
  bytes.push((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
}
function writeUint16(bytes, value) {
  bytes.push((value >>> 8) & 0xff, value & 0xff);
}
function writeAscii(bytes, text) {
  for (let i = 0; i < text.length; i++) bytes.push(text.charCodeAt(i) & 0x7f);
}
function readUint32(bytes, offset) {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}
function readUint16(bytes, offset) {
  return (bytes[offset] << 8) | bytes[offset + 1];
}
function readAscii(bytes, offset, length) {
  let text = "";
  for (let i = 0; i < length; i++) text += String.fromCharCode(bytes[offset + i]);
  return text;
}
const ARTICULATION_TO_CC = { arco: 0, legato: 1, staccato: 2, spiccato: 3, pizzicato: 4, snapPizzicato: 5, tremolo: 6, marcato: 7, tenuto: 8, harmonic: 9, glissando: 10, portamento: 11, sulPonticello: 12, sulTasto: 13, colLegno: 14 };
const CC_TO_ARTICULATION = Object.fromEntries(Object.entries(ARTICULATION_TO_CC).map(([name, value]) => [value, name]));
export function scoreToMidiEvents(score, { ticksPerBeat = 480 } = {}) {
  const tracks = [];
  const conductor = [];
  conductor.push({ tick: 0, type: "trackName", text: score.title || "Untitled" });
  conductor.push({ tick: 0, type: "timeSignature", numerator: score.timeSignature[0], denominator: score.timeSignature[1] });
  conductor.push({ tick: 0, type: "keySignature", sharpsFlats: score.keySignature || 0, minor: 0 });
  for (const point of score.tempoMap.points) {
    conductor.push({ tick: Math.round(point.beat * ticksPerBeat), type: "tempo", bpm: point.bpm, microsecondsPerBeat: Math.round(60000000 / point.bpm) });
  }
  tracks.push(conductor);
  for (const part of score.parts) {
    const events = [];
    const channel = clamp(part.channel, 0, 15);
    events.push({ tick: 0, type: "trackName", text: part.name });
    events.push({ tick: 0, type: "programChange", channel, program: getInstrument(part.instrument).midiProgram });
    if (part.pan !== null && part.pan !== undefined) {
      events.push({ tick: 0, type: "controlChange", channel, controller: 10, value: Math.round(((part.pan + 1) / 2) * 127) });
    }
    events.push({ tick: 0, type: "controlChange", channel, controller: 7, value: clamp(Math.round(100 + part.gainDb * 4), 0, 127) });
    let lastArticulation = null;
    const sortedNotes = part.notes.slice().sort((a, b) => a.startBeat - b.startBeat);
    for (const note of sortedNotes) {
      const startTick = Math.max(0, Math.round((note.startBeat + (note.timingOffsetBeats || 0)) * ticksPerBeat));
      const durationTicks = Math.max(1, Math.round(note.durationBeats * ticksPerBeat));
      if (note.articulation !== lastArticulation) {
        events.push({ tick: startTick, type: "controlChange", channel, controller: 20, value: ARTICULATION_TO_CC[note.articulation] ?? 0 });
        lastArticulation = note.articulation;
      }
      if (note.endMidi !== null && note.endMidi !== undefined) {
        const bendRange = 12;
        const bend = clamp(Math.round(8192 + ((note.endMidi - note.midi) / bendRange) * 8192), 0, 16383);
        events.push({ tick: startTick + Math.floor(durationTicks * 0.55), type: "pitchBend", channel, value: bend });
        events.push({ tick: startTick + durationTicks, type: "pitchBend", channel, value: 8192 });
      }
      events.push({ tick: startTick, type: "noteOn", channel, note: clamp(Math.round(note.midi), 0, 127), velocity: clamp(note.velocity, 1, 127) });
      events.push({ tick: startTick + durationTicks, type: "noteOff", channel, note: clamp(Math.round(note.midi), 0, 127), velocity: 0 });
    }
    events.sort((a, b) => a.tick - b.tick || eventPriority(a) - eventPriority(b));
    tracks.push(events);
  }
  return tracks;
}
function eventPriority(event) {
  const priorities = { trackName: 0, timeSignature: 1, keySignature: 2, tempo: 3, programChange: 4, controlChange: 5, pitchBend: 6, noteOff: 7, noteOn: 8 };
  return priorities[event.type] ?? 9;
}
function encodeTrack(events) {
  const bytes = [];
  let lastTick = 0;
  for (const event of events) {
    const delta = Math.max(0, event.tick - lastTick);
    lastTick = event.tick;
    bytes.push(...encodeVlq(delta));
    if (event.type === "noteOn") bytes.push(0x90 | event.channel, event.note, event.velocity);
    else if (event.type === "noteOff") bytes.push(0x80 | event.channel, event.note, event.velocity || 0);
    else if (event.type === "controlChange") bytes.push(0xb0 | event.channel, event.controller, event.value);
    else if (event.type === "programChange") bytes.push(0xc0 | event.channel, event.program);
    else if (event.type === "pitchBend") bytes.push(0xe0 | event.channel, event.value & 0x7f, (event.value >> 7) & 0x7f);
    else if (event.type === "tempo") {
      bytes.push(0xff, 0x51, 0x03);
      bytes.push((event.microsecondsPerBeat >> 16) & 0xff, (event.microsecondsPerBeat >> 8) & 0xff, event.microsecondsPerBeat & 0xff);
    } else if (event.type === "timeSignature") {
      const denominatorPower = Math.round(Math.log2(event.denominator));
      bytes.push(0xff, 0x58, 0x04, event.numerator, denominatorPower, 24, 8);
    } else if (event.type === "keySignature") {
      bytes.push(0xff, 0x59, 0x02, event.sharpsFlats & 0xff, event.minor || 0);
    } else if (event.type === "trackName") {
      const textBytes = [...event.text].map((char) => char.charCodeAt(0) & 0x7f);
      bytes.push(0xff, 0x03, ...encodeVlq(textBytes.length), ...textBytes);
    } else {
      throw new RangeError(`cannot encode midi event ${event.type}`);
    }
  }
  bytes.push(...encodeVlq(0), 0xff, 0x2f, 0x00);
  return bytes;
}
export function writeMidi(score, { ticksPerBeat = 480 } = {}) {
  const tracks = scoreToMidiEvents(score, { ticksPerBeat });
  const bytes = [];
  writeAscii(bytes, "MThd");
  writeUint32(bytes, 6);
  writeUint16(bytes, 1);
  writeUint16(bytes, tracks.length);
  writeUint16(bytes, ticksPerBeat);
  for (const track of tracks) {
    const trackBytes = encodeTrack(track);
    writeAscii(bytes, "MTrk");
    writeUint32(bytes, trackBytes.length);
    bytes.push(...trackBytes);
  }
  return new Uint8Array(bytes);
}
export function parseMidi(bytesInput) {
  const bytes = bytesInput instanceof Uint8Array ? bytesInput : new Uint8Array(bytesInput);
  if (bytes.length < 14 || readAscii(bytes, 0, 4) !== "MThd") throw new RangeError("not a Standard MIDI File");
  const headerLength = readUint32(bytes, 4);
  const format = readUint16(bytes, 8);
  const trackCount = readUint16(bytes, 10);
  const division = readUint16(bytes, 12);
  if (division & 0x8000) throw new RangeError("SMPTE division not supported");
  const ticksPerBeat = division;
  let offset = 8 + headerLength;
  const tracks = [];
  for (let trackIndex = 0; trackIndex < trackCount; trackIndex++) {
    if (offset + 8 > bytes.length || readAscii(bytes, offset, 4) !== "MTrk") throw new RangeError(`missing MTrk ${trackIndex}`);
    const length = readUint32(bytes, offset + 4);
    const trackStart = offset + 8;
    const trackEnd = Math.min(bytes.length, trackStart + length);
    const events = parseTrack(bytes, trackStart, trackEnd);
    tracks.push(events);
    offset = trackStart + length;
  }
  return { format, ticksPerBeat, tracks };
}
function parseTrack(bytes, start, end) {
  const events = [];
  let offset = start;
  let tick = 0;
  let runningStatus = 0;
  while (offset < end) {
    const delta = decodeVlq(bytes, offset);
    tick += delta.value;
    offset = delta.nextOffset;
    if (offset >= end) break;
    let status = bytes[offset];
    if (status & 0x80) {
      runningStatus = status;
      offset++;
    } else {
      status = runningStatus;
      if (!status) throw new RangeError("running status without status byte");
    }
    if (status === 0xff) {
      const metaType = bytes[offset++];
      const lengthResult = decodeVlq(bytes, offset);
      offset = lengthResult.nextOffset;
      const data = bytes.subarray(offset, offset + lengthResult.value);
      offset += lengthResult.value;
      events.push(decodeMetaEvent(tick, metaType, data));
      runningStatus = 0;
    } else if (status === 0xf0 || status === 0xf7) {
      const lengthResult = decodeVlq(bytes, offset);
      offset = lengthResult.nextOffset + lengthResult.value;
      events.push({ tick, type: "sysex" });
      runningStatus = 0;
    } else {
      const kind = status & 0xf0;
      const channel = status & 0x0f;
      const data1 = bytes[offset++];
      const needsTwo = kind !== 0xc0 && kind !== 0xd0;
      const data2 = needsTwo ? bytes[offset++] : 0;
      if (kind === 0x90 && data2 > 0) events.push({ tick, type: "noteOn", channel, note: data1, velocity: data2 });
      else if (kind === 0x80 || (kind === 0x90 && data2 === 0)) events.push({ tick, type: "noteOff", channel, note: data1, velocity: data2 });
      else if (kind === 0xb0) events.push({ tick, type: "controlChange", channel, controller: data1, value: data2 });
      else if (kind === 0xc0) events.push({ tick, type: "programChange", channel, program: data1 });
      else if (kind === 0xe0) events.push({ tick, type: "pitchBend", channel, value: data1 | (data2 << 7) });
      else if (kind === 0xa0) events.push({ tick, type: "polyAftertouch", channel, note: data1, value: data2 });
      else if (kind === 0xd0) events.push({ tick, type: "channelAftertouch", channel, value: data1 });
    }
  }
  return events;
}
function decodeMetaEvent(tick, metaType, data) {
  if (metaType === 0x51 && data.length === 3) {
    const microsecondsPerBeat = (data[0] << 16) | (data[1] << 8) | data[2];
    return { tick, type: "tempo", microsecondsPerBeat, bpm: 60000000 / microsecondsPerBeat };
  }
  if (metaType === 0x58 && data.length >= 2) {
    return { tick, type: "timeSignature", numerator: data[0], denominator: Math.pow(2, data[1]) };
  }
  if (metaType === 0x59 && data.length >= 2) {
    const sharpsFlats = data[0] > 127 ? data[0] - 256 : data[0];
    return { tick, type: "keySignature", sharpsFlats, minor: data[1] };
  }
  if (metaType === 0x03) {
    return { tick, type: "trackName", text: readAscii(data, 0, data.length) };
  }
  if (metaType === 0x2f) return { tick, type: "endOfTrack" };
  return { tick, type: "meta", metaType, data: [...data] };
}
const PROGRAM_TO_INSTRUMENT = { 40: "violin", 41: "viola", 42: "cello", 43: "bass", 44: "violin", 45: "cello", 48: "violin", 49: "violin" };
export function midiToScore(bytes, { title = "Imported MIDI" } = {}) {
  const parsed = parseMidi(bytes);
  const score = new Score({ title });
  let tempoPoints = [];
  for (const events of parsed.tracks) {
    for (const event of events) {
      if (event.type === "tempo") tempoPoints.push({ beat: event.tick / parsed.ticksPerBeat, bpm: event.bpm });
      if (event.type === "timeSignature") score.timeSignature = [event.numerator, event.denominator];
      if (event.type === "keySignature") score.keySignature = event.sharpsFlats;
      if (event.type === "trackName" && score.title === title && events === parsed.tracks[0]) score.title = event.text;
    }
  }
  if (tempoPoints.length) {
    tempoPoints.sort((a, b) => a.beat - b.beat);
    if (tempoPoints[0].beat > 0) tempoPoints.unshift({ beat: 0, bpm: tempoPoints[0].bpm });
    const { TempoMap } = score.tempoMap.constructor ? { TempoMap: score.tempoMap.constructor } : {};
    score.tempoMap = new TempoMap(tempoPoints);
  }
  for (const events of parsed.tracks) {
    const noteOns = events.filter((event) => event.type === "noteOn");
    if (!noteOns.length) continue;
    const programEvent = events.find((event) => event.type === "programChange");
    const instrument = programEvent ? (PROGRAM_TO_INSTRUMENT[programEvent.program] || "violin") : "violin";
    const nameEvent = events.find((event) => event.type === "trackName");
    const channel = noteOns[0].channel;
    const panEvent = events.find((event) => event.type === "controlChange" && event.controller === 10);
    const part = new Part({
      instrument,
      name: nameEvent ? nameEvent.text : undefined,
      channel,
      pan: panEvent ? (panEvent.value / 127) * 2 - 1 : null,
    });
    const open = new Map();
    let articulation = "arco";
    const bends = events.filter((event) => event.type === "pitchBend");
    for (const event of events) {
      if (event.type === "controlChange" && event.controller === 20) {
        articulation = CC_TO_ARTICULATION[event.value] || "arco";
      }
      if (event.type === "noteOn") {
        const key = `${event.channel}:${event.note}`;
        if (!open.has(key)) open.set(key, []);
        open.get(key).push({ ...event, articulation });
      }
      if (event.type === "noteOff") {
        const key = `${event.channel}:${event.note}`;
        const stack = open.get(key);
        if (stack && stack.length) {
          const started = stack.shift();
          const bendDuring = bends.find((bend) => bend.tick > started.tick && bend.tick < event.tick && bend.value !== 8192);
          const endMidi = bendDuring ? started.note + ((bendDuring.value - 8192) / 8192) * 12 : null;
          part.addNote(new Note({
            midi: started.note,
            startBeat: started.tick / parsed.ticksPerBeat,
            durationBeats: Math.max(0.01, (event.tick - started.tick) / parsed.ticksPerBeat),
            velocity: started.velocity,
            articulation: endMidi !== null ? "glissando" : started.articulation,
            endMidi: endMidi === null ? null : Math.round(endMidi),
            channel: event.channel,
          }));
        }
      }
    }
    for (const stack of open.values()) {
      for (const started of stack) {
        part.addNote(new Note({
          midi: started.note,
          startBeat: started.tick / parsed.ticksPerBeat,
          durationBeats: 0.5,
          velocity: started.velocity,
          articulation: started.articulation,
        }));
      }
    }
    if (part.notes.length) score.parts.push(part);
  }
  return score;
}
export function midiSummary(bytes) {
  const parsed = parseMidi(bytes);
  let notes = 0;
  let maxTick = 0;
  for (const events of parsed.tracks) {
    for (const event of events) {
      if (event.type === "noteOn") notes++;
      maxTick = Math.max(maxTick, event.tick);
    }
  }
  return {
    format: parsed.format,
    ticksPerBeat: parsed.ticksPerBeat,
    tracks: parsed.tracks.length,
    notes,
    durationBeats: maxTick / parsed.ticksPerBeat,
  };
}
