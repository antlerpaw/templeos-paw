import { clamp } from './dsp.mjs';
export function encodeVlq(value) {
  let v = Math.max(0, Math.floor(value));
  const bytes = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return bytes;
}
export function decodeVlq(bytes, offset) {
  let value = 0;
  let pos = offset;
  let count = 0;
  while (pos < bytes.length && count < 5) {
    const byte = bytes[pos++];
    count++;
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) return { value, nextOffset: pos, length: count };
  }
  throw new Error('invalid variable length quantity');
}
export function encodeStringBytes(text) {
  const encoder = new TextEncoder();
  return [...encoder.encode(String(text))];
}
export function decodeStringBytes(bytes) {
  return new TextDecoder().decode(new Uint8Array(bytes));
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
  setTempo: 0x51,
  smpteOffset: 0x54,
  timeSignature: 0x58,
  keySignature: 0x59,
  sequencerSpecific: 0x7f,
};
export const CC = {
  bankSelect: 0,
  modulation: 1,
  breath: 2,
  volume: 7,
  pan: 10,
  expression: 11,
  sustain: 64,
  portamento: 65,
  sostenuto: 66,
  softPedal: 67,
  reverbSend: 91,
  chorusSend: 93,
  allSoundOff: 120,
  resetControllers: 121,
  allNotesOff: 123,
};
export const PROGRAMS = {
  violin: 40,
  viola: 41,
  cello: 42,
  bass: 43,
  tremoloStrings: 44,
  pizzicatoStrings: 45,
  orchestralHarp: 46,
  timpani: 47,
  stringEnsemble1: 48,
  stringEnsemble2: 49,
  synthStrings1: 50,
  synthStrings2: 51,
};
export function bpmToMicrosecondsPerQuarter(bpm) {
  return Math.round(60000000 / bpm);
}
export function microsecondsPerQuarterToBpm(us) {
  return 60000000 / us;
}
export class MidiTrackWriter {
  constructor(name = '') {
    this.name = name;
    this.events = [];
    if (name) this.meta(0, META.trackName, encodeStringBytes(name));
  }
  push(tick, bytes, priority = 0) {
    this.events.push({ tick: Math.max(0, Math.round(tick)), bytes, priority, order: this.events.length });
    return this;
  }
  meta(tick, type, data) {
    return this.push(tick, [0xff, type, ...encodeVlq(data.length), ...data], -2);
  }
  text(tick, text) {
    return this.meta(tick, META.text, encodeStringBytes(text));
  }
  marker(tick, text) {
    return this.meta(tick, META.marker, encodeStringBytes(text));
  }
  tempo(tick, bpm) {
    const us = bpmToMicrosecondsPerQuarter(bpm);
    return this.meta(tick, META.setTempo, [(us >> 16) & 0xff, (us >> 8) & 0xff, us & 0xff]);
  }
  timeSignature(tick, numerator, denominator) {
    const denomPower = Math.round(Math.log2(denominator));
    return this.meta(tick, META.timeSignature, [numerator, denomPower, 24, 8]);
  }
  keySignature(tick, sharpsFlats, minor = false) {
    return this.meta(tick, META.keySignature, [sharpsFlats & 0xff, minor ? 1 : 0]);
  }
  programChange(tick, channel, program) {
    return this.push(tick, [0xc0 | (channel & 0x0f), clamp(program, 0, 127)], -1);
  }
  controlChange(tick, channel, controller, value) {
    return this.push(tick, [0xb0 | (channel & 0x0f), clamp(controller, 0, 127), clamp(Math.round(value), 0, 127)]);
  }
  pitchBend(tick, channel, value) {
    const v = clamp(Math.round(value), 0, 16383);
    return this.push(tick, [0xe0 | (channel & 0x0f), v & 0x7f, (v >> 7) & 0x7f]);
  }
  pitchBendSemitones(tick, channel, semitones, range = 2) {
    const normalized = clamp(semitones / range, -1, 1);
    return this.pitchBend(tick, channel, 8192 + normalized * 8191);
  }
  noteOn(tick, channel, midi, velocity) {
    return this.push(tick, [0x90 | (channel & 0x0f), clamp(midi, 0, 127), clamp(Math.round(velocity), 1, 127)], 1);
  }
  noteOff(tick, channel, midi, velocity = 64) {
    return this.push(tick, [0x80 | (channel & 0x0f), clamp(midi, 0, 127), clamp(Math.round(velocity), 0, 127)], 0);
  }
  note(tick, durationTicks, channel, midi, velocity) {
    this.noteOn(tick, channel, midi, velocity);
    this.noteOff(tick + Math.max(1, durationTicks), channel, midi);
    return this;
  }
  aftertouch(tick, channel, midi, pressure) {
    return this.push(tick, [0xa0 | (channel & 0x0f), clamp(midi, 0, 127), clamp(Math.round(pressure), 0, 127)]);
  }
  channelPressure(tick, channel, pressure) {
    return this.push(tick, [0xd0 | (channel & 0x0f), clamp(Math.round(pressure), 0, 127)]);
  }
  sysex(tick, data) {
    return this.push(tick, [0xf0, ...encodeVlq(data.length), ...data]);
  }
  build(endTick) {
    const sorted = this.events.slice().sort((a, b) => a.tick - b.tick || a.priority - b.priority || a.order - b.order);
    const bytes = [];
    let lastTick = 0;
    for (const event of sorted) {
      bytes.push(...encodeVlq(event.tick - lastTick));
      bytes.push(...event.bytes);
      lastTick = event.tick;
    }
    const finalTick = Math.max(lastTick, endTick || lastTick);
    bytes.push(...encodeVlq(finalTick - lastTick));
    bytes.push(0xff, META.endOfTrack, 0x00);
    return new Uint8Array(bytes);
  }
}
export function buildSmf(tracks, options = {}) {
  const ppq = options.ppq || 480;
  const format = options.format ?? (tracks.length > 1 ? 1 : 0);
  const header = [
    ...encodeStringBytes('MThd'),
    ...u32be(6),
    ...u16be(format),
    ...u16be(tracks.length),
    ...u16be(ppq),
  ];
  const chunks = [new Uint8Array(header)];
  let total = header.length;
  for (const track of tracks) {
    const data = track instanceof MidiTrackWriter ? track.build(options.endTick) : track;
    const chunkHeader = new Uint8Array([...encodeStringBytes('MTrk'), ...u32be(data.length)]);
    chunks.push(chunkHeader);
    chunks.push(data);
    total += chunkHeader.length + data.length;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
export function scoreToMidi(compiled, options = {}) {
  const ppq = options.ppq || compiled.ppq || 480;
  const conductor = new MidiTrackWriter(options.title || compiled.title || 'Strings');
  conductor.timeSignature(0, compiled.timeSignature?.numerator || 4, compiled.timeSignature?.denominator || 4);
  const tempoPoints = compiled.tempoMap?.points || [{ beat: 0, bpm: options.bpm || 120 }];
  for (const point of tempoPoints) conductor.tempo(Math.round(point.beat * ppq), point.bpm);
  const trackNames = [...new Set(compiled.events.map((e) => e.track))];
  const writers = [conductor];
  for (const trackName of trackNames) {
    const events = compiled.events.filter((e) => e.track === trackName);
    const channel = events[0]?.channel ?? writers.length - 1;
    const instrument = events[0]?.instrument || 'violin';
    const writer = new MidiTrackWriter(trackName);
    writer.programChange(0, channel, PROGRAMS[instrument] ?? 48);
    writer.controlChange(0, channel, CC.volume, options.volume ?? 100);
    writer.controlChange(0, channel, CC.pan, options.pan ?? 64);
    writer.controlChange(0, channel, CC.reverbSend, options.reverbSend ?? 64);
    for (const event of events) {
      const startTick = Math.round(event.startBeat * ppq);
      const durationTicks = Math.max(1, Math.round(event.durationBeats * ppq * (event.articulation === 'staccato' ? 0.45 : 0.95)));
      if (event.glideFromMidi !== undefined && event.glideFromMidi !== event.midi) {
        writer.pitchBendSemitones(startTick, channel, event.glideFromMidi - event.midi, 12);
        writer.pitchBend(startTick + Math.round(durationTicks * 0.4), channel, 8192);
      }
      if (event.articulation === 'pizzicato') {
        writer.programChange(startTick, channel, PROGRAMS.pizzicatoStrings);
        writer.programChange(startTick + durationTicks, channel, PROGRAMS[instrument] ?? 48);
      }
      writer.controlChange(startTick, channel, CC.expression, Math.round(event.velocity * 127));
      writer.note(startTick, durationTicks, channel, event.midi, event.velocity127 || Math.round(event.velocity * 127));
    }
    writers.push(writer);
  }
  return buildSmf(writers, { ppq, format: 1 });
}
export function parseSmf(bytesInput) {
  const bytes = bytesInput instanceof Uint8Array ? bytesInput : new Uint8Array(bytesInput);
  if (bytes.length < 14) throw new Error('MIDI file too short');
  const magic = decodeStringBytes(bytes.slice(0, 4));
  if (magic !== 'MThd') throw new Error('not a Standard MIDI File');
  const headerLength = readU32be(bytes, 4);
  const format = readU16be(bytes, 8);
  const trackCount = readU16be(bytes, 10);
  const division = readU16be(bytes, 12);
  const ppq = division & 0x8000 ? null : division;
  const smpte = division & 0x8000 ? { fps: 256 - ((division >> 8) & 0xff), ticksPerFrame: division & 0xff } : null;
  let offset = 8 + headerLength;
  const tracks = [];
  for (let t = 0; t < trackCount && offset + 8 <= bytes.length; t++) {
    const chunkType = decodeStringBytes(bytes.slice(offset, offset + 4));
    const chunkLength = readU32be(bytes, offset + 4);
    offset += 8;
    if (chunkType !== 'MTrk') {
      offset += chunkLength;
      continue;
    }
    const trackEnd = Math.min(bytes.length, offset + chunkLength);
    const events = [];
    let tick = 0;
    let runningStatus = null;
    let name = '';
    while (offset < trackEnd) {
      const delta = decodeVlq(bytes, offset);
      tick += delta.value;
      offset = delta.nextOffset;
      if (offset >= trackEnd) break;
      let status = bytes[offset];
      if (status < 0x80) {
        if (runningStatus === null) throw new Error('running status without prior status');
        status = runningStatus;
      } else {
        offset++;
        if (status < 0xf0) runningStatus = status;
        else runningStatus = null;
      }
      if (status === 0xff) {
        const metaType = bytes[offset++];
        const len = decodeVlq(bytes, offset);
        offset = len.nextOffset;
        const data = [...bytes.slice(offset, offset + len.value)];
        offset += len.value;
        const event = { tick, type: 'meta', metaType, data };
        if (metaType === META.trackName) {
          name = decodeStringBytes(data);
          event.text = name;
        }
        if (metaType === META.text || metaType === META.marker || metaType === META.lyric) {
          event.text = decodeStringBytes(data);
        }
        if (metaType === META.setTempo && data.length === 3) {
          event.microsecondsPerQuarter = (data[0] << 16) | (data[1] << 8) | data[2];
          event.bpm = microsecondsPerQuarterToBpm(event.microsecondsPerQuarter);
        }
        if (metaType === META.timeSignature && data.length >= 2) {
          event.numerator = data[0];
          event.denominator = Math.pow(2, data[1]);
        }
        if (metaType === META.keySignature && data.length >= 2) {
          event.sharpsFlats = data[0] > 127 ? data[0] - 256 : data[0];
          event.minor = data[1] === 1;
        }
        events.push(event);
        if (metaType === META.endOfTrack) break;
      } else if (status === 0xf0 || status === 0xf7) {
        const len = decodeVlq(bytes, offset);
        offset = len.nextOffset;
        const data = [...bytes.slice(offset, offset + len.value)];
        offset += len.value;
        events.push({ tick, type: 'sysex', data });
      } else {
        const kind = status & 0xf0;
        const channel = status & 0x0f;
        const dataBytes = kind === 0xc0 || kind === 0xd0 ? 1 : 2;
        const d1 = bytes[offset++];
        const d2 = dataBytes > 1 ? bytes[offset++] : 0;
        if (kind === 0x90 && d2 > 0) events.push({ tick, type: 'noteOn', channel, midi: d1, velocity: d2 });
        else if (kind === 0x80 || (kind === 0x90 && d2 === 0)) events.push({ tick, type: 'noteOff', channel, midi: d1, velocity: d2 });
        else if (kind === 0xb0) events.push({ tick, type: 'controlChange', channel, controller: d1, value: d2 });
        else if (kind === 0xc0) events.push({ tick, type: 'programChange', channel, program: d1 });
        else if (kind === 0xe0) events.push({ tick, type: 'pitchBend', channel, value: d1 | (d2 << 7) });
        else if (kind === 0xa0) events.push({ tick, type: 'aftertouch', channel, midi: d1, pressure: d2 });
        else if (kind === 0xd0) events.push({ tick, type: 'channelPressure', channel, pressure: d1 });
        else events.push({ tick, type: 'unknown', status, channel, data: [d1, d2] });
      }
    }
    offset = trackEnd;
    tracks.push({ name, events });
  }
  return { format, ppq, smpte, tracks };
}
export function midiToNotes(parsed) {
  const ppq = parsed.ppq || 480;
  const notes = [];
  const tempoEvents = [];
  for (const track of parsed.tracks) {
    for (const event of track.events) {
      if (event.type === 'meta' && event.bpm) tempoEvents.push({ tick: event.tick, bpm: event.bpm });
    }
  }
  tempoEvents.sort((a, b) => a.tick - b.tick);
  if (tempoEvents.length === 0) tempoEvents.push({ tick: 0, bpm: 120 });
  function tickToSeconds(tick) {
    let seconds = 0;
    let prevTick = 0;
    let prevBpm = tempoEvents[0].bpm;
    for (const point of tempoEvents) {
      if (point.tick >= tick) break;
      if (point.tick > prevTick) {
        seconds += ((point.tick - prevTick) / ppq) * (60 / prevBpm);
        prevTick = point.tick;
      }
      prevBpm = point.bpm;
    }
    seconds += ((tick - prevTick) / ppq) * (60 / prevBpm);
    return seconds;
  }
  parsed.tracks.forEach((track, trackIndex) => {
    const open = new Map();
    let program = null;
    for (const event of track.events) {
      if (event.type === 'programChange') program = event.program;
      if (event.type === 'noteOn') {
        const key = `${event.channel}:${event.midi}`;
        if (!open.has(key)) open.set(key, []);
        open.get(key).push({ ...event, program, trackName: track.name, trackIndex });
      }
      if (event.type === 'noteOff') {
        const key = `${event.channel}:${event.midi}`;
        const stack = open.get(key);
        if (stack && stack.length > 0) {
          const start = stack.shift();
          notes.push({
            track: start.trackName || `track${trackIndex}`,
            trackIndex,
            channel: start.channel,
            midi: start.midi,
            velocity: start.velocity / 127,
            velocity127: start.velocity,
            startTick: start.tick,
            endTick: event.tick,
            startBeat: start.tick / ppq,
            durationBeats: Math.max(0, (event.tick - start.tick) / ppq),
            startSeconds: tickToSeconds(start.tick),
            durationSeconds: tickToSeconds(event.tick) - tickToSeconds(start.tick),
            program: start.program,
          });
        }
      }
    }
  });
  notes.sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);
  return { notes, tempoEvents, ppq };
}
export function instrumentForProgram(program) {
  for (const [name, value] of Object.entries(PROGRAMS)) {
    if (value === program) return name;
  }
  if (program >= 40 && program <= 51) return 'stringEnsemble1';
  return 'unknown';
}
export function articulationForProgram(program) {
  if (program === PROGRAMS.pizzicatoStrings) return 'pizzicato';
  if (program === PROGRAMS.tremoloStrings) return 'tremolo';
  return 'legato';
}
