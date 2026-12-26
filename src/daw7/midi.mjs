import { getInstrument } from "./instruments.mjs";
import { clamp } from "./theory.mjs";
export function encodeVarLen(value) {
  let v = Math.max(0, Math.floor(value));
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
  while (pos < bytes.length) {
    const byte = bytes[pos++];
    value = (value << 7) | (byte & 0x7f);
    if (!(byte & 0x80)) break;
  }
  return { value, nextOffset: pos };
}
function asciiBytes(text) {
  const out = [];
  for (let i = 0; i < text.length; i++) out.push(text.charCodeAt(i) & 0x7f);
  return out;
}
function u32be(value) {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}
function u16be(value) {
  return [(value >> 8) & 0xff, value & 0xff];
}
function readU32be(bytes, offset) {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}
function readU16be(bytes, offset) {
  return (bytes[offset] << 8) | bytes[offset + 1];
}
export function metaEvent(type, data) {
  return [0xff, type, ...encodeVarLen(data.length), ...data];
}
export function trackNameEvent(name) {
  return metaEvent(0x03, asciiBytes(name));
}
export function tempoEvent(bpm) {
  const micros = Math.round(60000000 / bpm);
  return metaEvent(0x51, [(micros >> 16) & 0xff, (micros >> 8) & 0xff, micros & 0xff]);
}
export function timeSignatureEvent(numerator, denominator) {
  const denomPower = Math.round(Math.log2(denominator));
  return metaEvent(0x58, [numerator, denomPower, 24, 8]);
}
export function keySignatureEvent(sharpsFlats, minor = false) {
  return metaEvent(0x59, [sharpsFlats & 0xff, minor ? 1 : 0]);
}
export function endOfTrackEvent() {
  return metaEvent(0x2f, []);
}
export function buildTrack(timedEvents) {
  const sorted = [...timedEvents].sort((a, b) => a.tick - b.tick || a.order - b.order);
  const bytes = [];
  let lastTick = 0;
  for (const event of sorted) {
    const delta = Math.max(0, event.tick - lastTick);
    bytes.push(...encodeVarLen(delta));
    bytes.push(...event.bytes);
    lastTick = event.tick;
  }
  bytes.push(...encodeVarLen(0));
  bytes.push(...endOfTrackEvent());
  return new Uint8Array([...asciiBytes("MTrk"), ...u32be(bytes.length), ...bytes]);
}
export function eventsToMidiTrack(events, options = {}) {
  const ppq = options.ppq ?? 480;
  const channel = clamp(options.channel ?? 0, 0, 15);
  const program = options.program ?? 56;
  const timed = [];
  let order = 0;
  timed.push({ tick: 0, order: order++, bytes: trackNameEvent(options.name ?? "Brass") });
  timed.push({ tick: 0, order: order++, bytes: [0xc0 | channel, program & 0x7f] });
  if (options.volume !== undefined) {
    timed.push({ tick: 0, order: order++, bytes: [0xb0 | channel, 7, clamp(options.volume, 0, 127)] });
  }
  if (options.pan !== undefined) {
    const panValue = Math.round(((clamp(options.pan, -1, 1) + 1) / 2) * 127);
    timed.push({ tick: 0, order: order++, bytes: [0xb0 | channel, 10, panValue] });
  }
  for (const event of events) {
    const startTick = Math.round((event.beat ?? 0) * ppq);
    const durationTicks = Math.max(1, Math.round((event.beats ?? 1) * ppq));
    const note = clamp(Math.round(event.midi), 0, 127);
    const velocity = clamp(Math.round(event.velocity ?? 88), 1, 127);
    if (event.growl) {
      timed.push({ tick: startTick, order: order++, bytes: [0xb0 | channel, 1, Math.round(event.growl * 127)] });
    }
    if (event.fromMidi !== undefined && event.fromMidi !== event.midi) {
      const bendSemitones = clamp(event.midi - event.fromMidi, -2, 2);
      const bendValue = Math.round(8192 + (bendSemitones / 2) * 8191);
      timed.push({
        tick: startTick,
        order: order++,
        bytes: [0xe0 | channel, bendValue & 0x7f, (bendValue >> 7) & 0x7f],
      });
      timed.push({
        tick: startTick + Math.round(durationTicks * 0.6),
        order: order++,
        bytes: [0xe0 | channel, 0, 64],
      });
    }
    timed.push({ tick: startTick, order: order++, bytes: [0x90 | channel, note, velocity] });
    timed.push({
      tick: startTick + durationTicks,
      order: order++,
      bytes: [0x80 | channel, note, 64],
    });
  }
  return buildTrack(timed);
}
export function writeMidi(tracks, options = {}) {
  const ppq = options.ppq ?? 480;
  const conductor = [];
  let order = 0;
  conductor.push({ tick: 0, order: order++, bytes: trackNameEvent(options.title ?? "Brass Orchestra") });
  const tempoPoints = options.tempoPoints ?? [{ beat: 0, bpm: options.bpm ?? 120 }];
  for (const point of tempoPoints) {
    conductor.push({ tick: Math.round(point.beat * ppq), order: order++, bytes: tempoEvent(point.bpm) });
  }
  if (options.timeSignature) {
    conductor.push({
      tick: 0,
      order: order++,
      bytes: timeSignatureEvent(options.timeSignature[0], options.timeSignature[1]),
    });
  }
  if (options.keySignatureValue !== undefined) {
    conductor.push({ tick: 0, order: order++, bytes: keySignatureEvent(options.keySignatureValue) });
  }
  const trackChunks = [buildTrack(conductor)];
  for (const track of tracks) {
    trackChunks.push(eventsToMidiTrack(track.events, { ...track, ppq }));
  }
  const header = new Uint8Array([
    ...asciiBytes("MThd"),
    ...u32be(6),
    ...u16be(1),
    ...u16be(trackChunks.length),
    ...u16be(ppq),
  ]);
  const total = header.length + trackChunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  out.set(header, 0);
  let offset = header.length;
  for (const chunk of trackChunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
export function scoreToMidi(score, options = {}) {
  const grouped = score.eventsByPart();
  const tracks = [];
  for (const part of score.parts) {
    const events = grouped.get(part.label) || [];
    tracks.push({
      name: part.label,
      channel: part.channel % 16,
      program: part.def.gmProgram,
      pan: part.def.defaultPan,
      events: events.map((event) => ({
        beat: event.beat,
        beats: event.beats,
        midi: event.midi,
        velocity: event.velocity,
        growl: event.growl,
        fromMidi: event.fromMidi,
      })),
    });
  }
  return writeMidi(tracks, {
    ppq: options.ppq ?? 480,
    title: score.title,
    tempoPoints: score.tempoMap.points,
    timeSignature: score.timeSignature,
  });
}
export function parseMidi(bytes) {
  if (bytes.length < 14) throw new SyntaxError("MIDI file too short");
  const headerId = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (headerId !== "MThd") throw new SyntaxError("missing MThd header");
  const headerLength = readU32be(bytes, 4);
  const format = readU16be(bytes, 8);
  const trackCount = readU16be(bytes, 10);
  const division = readU16be(bytes, 12);
  const ppq = division & 0x8000 ? 480 : division;
  let offset = 8 + headerLength;
  const tracks = [];
  const tempoPoints = [];
  let timeSignature = null;
  let title = "";
  for (let trackIndex = 0; trackIndex < trackCount && offset + 8 <= bytes.length; trackIndex++) {
    const chunkId = String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
    const chunkLength = readU32be(bytes, offset + 4);
    const chunkStart = offset + 8;
    const chunkEnd = Math.min(bytes.length, chunkStart + chunkLength);
    if (chunkId !== "MTrk") {
      offset = chunkEnd;
      continue;
    }
    const track = {
      name: "",
      channel: null,
      program: null,
      notes: [],
      controllers: [],
      pitchBends: [],
    };
    let pos = chunkStart;
    let tick = 0;
    let runningStatus = 0;
    const active = new Map();
    while (pos < chunkEnd) {
      const delta = decodeVarLen(bytes, pos);
      tick += delta.value;
      pos = delta.nextOffset;
      if (pos >= chunkEnd) break;
      let status = bytes[pos];
      if (status & 0x80) {
        runningStatus = status;
        pos++;
      } else {
        status = runningStatus;
      }
      if (status === 0xff) {
        const type = bytes[pos++];
        const lengthInfo = decodeVarLen(bytes, pos);
        pos = lengthInfo.nextOffset;
        const data = bytes.subarray(pos, pos + lengthInfo.value);
        if (type === 0x03) {
          track.name = String.fromCharCode(...data);
          if (!title) title = track.name;
        }
        if (type === 0x51 && data.length === 3) {
          const micros = (data[0] << 16) | (data[1] << 8) | data[2];
          tempoPoints.push({ beat: tick / ppq, bpm: 60000000 / micros, tick });
        }
        if (type === 0x58 && data.length >= 2) {
          timeSignature = [data[0], Math.pow(2, data[1])];
        }
        pos += lengthInfo.value;
        continue;
      }
      if (status === 0xf0 || status === 0xf7) {
        const lengthInfo = decodeVarLen(bytes, pos);
        pos = lengthInfo.nextOffset + lengthInfo.value;
        continue;
      }
      const kind = status & 0xf0;
      const channel = status & 0x0f;
      track.channel = channel;
      const dataBytes = kind === 0xc0 || kind === 0xd0 ? 1 : 2;
      const d1 = bytes[pos] ?? 0;
      const d2 = dataBytes > 1 ? bytes[pos + 1] ?? 0 : 0;
      pos += dataBytes;
      if (kind === 0xc0) track.program = d1;
      if (kind === 0xb0) track.controllers.push({ tick, beat: tick / ppq, controller: d1, value: d2 });
      if (kind === 0xe0) {
        track.pitchBends.push({ tick, beat: tick / ppq, value: (d2 << 7) | d1 });
      }
      if (kind === 0x90 && d2 > 0) {
        const key = channel + ":" + d1;
        if (!active.has(key)) active.set(key, []);
        active.get(key).push({ tick, velocity: d2, channel });
      }
      if (kind === 0x80 || (kind === 0x90 && d2 === 0)) {
        const key = channel + ":" + d1;
        const stack = active.get(key);
        if (stack && stack.length) {
          const started = stack.shift();
          track.notes.push({
            midi: d1,
            beat: started.tick / ppq,
            beats: Math.max(1, tick - started.tick) / ppq,
            startTick: started.tick,
            endTick: tick,
            velocity: started.velocity,
            channel: started.channel,
          });
        }
      }
    }
    track.notes.sort((a, b) => a.beat - b.beat || b.midi - a.midi);
    tracks.push(track);
    offset = chunkEnd;
  }
  return { format, ppq, title, tempoPoints, timeSignature, tracks };
}
export function midiToEvents(parsed, options = {}) {
  const bpm = parsed.tempoPoints[0]?.bpm ?? options.bpm ?? 120;
  const events = [];
  for (const track of parsed.tracks) {
    for (const note of track.notes) {
      events.push({
        midi: note.midi,
        beat: note.beat,
        beats: note.beats,
        start: (note.beat * 60) / bpm,
        duration: (note.beats * 60) / bpm,
        velocity: note.velocity,
        channel: note.channel,
        trackName: track.name,
        program: track.program,
        articulation: note.beats < 0.4 ? "staccato" : "normal",
      });
    }
  }
  return events.sort((a, b) => a.start - b.start || b.midi - a.midi);
}
export function guessInstrumentForProgram(program) {
  if (program === 56) return "trumpet";
  if (program === 57) return "trombone";
  if (program === 58) return "tuba";
  if (program === 59) return "trumpet";
  if (program === 60) return "horn";
  if (program === 61) return "trumpet";
  return "trumpet";
}
export function importMidiToScoreParts(parsed) {
  const parts = [];
  for (const track of parsed.tracks) {
    if (!track.notes.length) continue;
    const instrumentId = guessInstrumentForProgram(track.program ?? 56);
    parts.push({
      instrumentId,
      label: track.name || getInstrument(instrumentId).name,
      channel: track.channel ?? parts.length,
      notes: track.notes.map((note) => ({
        midi: note.midi,
        beat: note.beat,
        beats: note.beats,
        velocity: note.velocity,
      })),
    });
  }
  return parts;
}
export function midiFileSummary(bytes) {
  const parsed = parseMidi(bytes);
  let noteCount = 0;
  let maxBeat = 0;
  for (const track of parsed.tracks) {
    noteCount += track.notes.length;
    for (const note of track.notes) maxBeat = Math.max(maxBeat, note.beat + note.beats);
  }
  return {
    format: parsed.format,
    ppq: parsed.ppq,
    title: parsed.title,
    trackCount: parsed.tracks.length,
    noteCount,
    maxBeat,
    tempoPoints: parsed.tempoPoints,
    timeSignature: parsed.timeSignature,
    bytes: bytes.length,
  };
}
