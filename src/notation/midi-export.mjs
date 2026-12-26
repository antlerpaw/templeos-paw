// Standard MIDI File export from a score, plus a parser for verification.
import { fractionValue } from './rhythm.mjs';
import { dynamicVelocity } from './score.mjs';
export const MIDI_PPQ = 480;
export function encodeVLQ(value) {
  if (!Number.isInteger(value) || value < 0) throw new RangeError('VLQ needs a non-negative integer');
  if (value === 0) return [0];
  const bytes = [];
  let remaining = value;
  while (remaining > 0) { bytes.unshift(remaining & 0x7f); remaining >>= 7; }
  for (let i = 0; i < bytes.length - 1; i++) bytes[i] |= 0x80;
  return bytes;
}
export function decodeVLQ(bytes, offset = 0) {
  let value = 0; let i = offset;
  while (i < bytes.length) {
    const byte = bytes[i++];
    value = (value << 7) | (byte & 0x7f);
    if (!(byte & 0x80)) break;
  }
  return { value, nextOffset: i };
}
function u16(value) { return [(value >> 8) & 0xff, value & 0xff]; }
function u32(value) { return [(value >> 24) & 0xff, (value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff]; }
function ascii(text) { return [...String(text)].map((c) => c.charCodeAt(0) & 0x7f); }
export function metaEvent(delta, type, data) { return [...encodeVLQ(delta), 0xff, type, ...encodeVLQ(data.length), ...data]; }
export function tempoMeta(delta, bpm) {
  const micros = Math.round(60000000 / bpm);
  return metaEvent(delta, 0x51, [(micros >> 16) & 0xff, (micros >> 8) & 0xff, micros & 0xff]);
}
export function timeSignatureMeta(delta, ts) {
  const denominatorPower = Math.round(Math.log2(ts.denominator));
  return metaEvent(delta, 0x58, [ts.numerator, denominatorPower, 24, 8]);
}
export function keySignatureMeta(delta, fifths, minor = false) {
  return metaEvent(delta, 0x59, [fifths & 0xff, minor ? 1 : 0]);
}
export function trackNameMeta(delta, name) { return metaEvent(delta, 0x03, ascii(name)); }
export function endOfTrack(delta = 0) { return metaEvent(delta, 0x2f, []); }
export function programChange(delta, channel, program) { return [...encodeVLQ(delta), 0xc0 | (channel & 0x0f), program & 0x7f]; }
export function controlChange(delta, channel, controller, value) { return [...encodeVLQ(delta), 0xb0 | (channel & 0x0f), controller & 0x7f, value & 0x7f]; }
export function noteOn(delta, channel, note, velocity) { return [...encodeVLQ(delta), 0x90 | (channel & 0x0f), note & 0x7f, Math.max(1, Math.min(127, velocity)) & 0x7f]; }
export function noteOff(delta, channel, note, velocity = 64) { return [...encodeVLQ(delta), 0x80 | (channel & 0x0f), note & 0x7f, velocity & 0x7f]; }
export function pitchBend(delta, channel, value) {
  const v = Math.max(0, Math.min(16383, value));
  return [...encodeVLQ(delta), 0xe0 | (channel & 0x0f), v & 0x7f, (v >> 7) & 0x7f];
}
export function durationToMidiTicks(duration, ppq = MIDI_PPQ) { return Math.round(fractionValue(duration) * 4 * ppq); }
export function scoreNoteEvents(score, options = {}) {
  const ppq = options.ppq ?? MIDI_PPQ;
  const expand = options.expandRepeats ?? false;
  const events = [];
  const measureOrder = expand ? score.expandRepeats() : null;
  score.staves.forEach((staff, staffIndex) => {
    const channel = (staff.midiChannel ?? staffIndex) & 0x0f;
    const rows = [];
    if (measureOrder) {
      let onsetTicks = 0;
      for (const measureIndex of measureOrder) {
        const measure = staff.measures[measureIndex];
        if (!measure) continue;
        const ts = measure.timeSignature ?? staff.timeSignature;
        for (const voice of [...measure.voices.keys()].sort((a, b) => a - b)) {
          let pos = onsetTicks;
          for (const event of measure.events(voice)) {
            rows.push({ event, voice, measure, measureIndex, onsetTicks: pos, durationTicks: durationToMidiTicks(event.duration, ppq) });
            if (!event.grace) pos += durationToMidiTicks(event.duration, ppq);
          }
        }
        onsetTicks += durationToMidiTicks(ts.measure, ppq);
      }
    } else {
      for (const row of staff.iterateEvents()) {
        rows.push({ ...row, onsetTicks: Math.round(fractionValue(row.onset) * 4 * ppq), durationTicks: durationToMidiTicks(row.event.duration, ppq) });
      }
    }
    // Merge tied notes into single sounding events.
    const openTies = new Map();
    for (const row of rows.sort((a, b) => a.onsetTicks - b.onsetTicks || a.voice - b.voice)) {
      if (row.event.type === 'rest' || row.event.grace) continue;
      for (const pitch of row.event.pitches) {
        const key = `${row.voice}:${pitch.midi}`;
        if (row.event.tieStop && openTies.has(key)) {
          const open = openTies.get(key);
          open.durationTicks += row.durationTicks;
          if (!row.event.tieStart) openTies.delete(key);
          continue;
        }
        const velocity = row.event.velocity ?? dynamicVelocity(row.event.dynamic, options.defaultVelocity ?? 80);
        const note = {
          staffIndex, channel, voice: row.voice, pitch, midi: pitch.midi,
          onsetTicks: row.onsetTicks, durationTicks: row.durationTicks,
          velocity, measure: row.measure.number,
          articulation: row.event.articulations?.[0] ?? null,
        };
        events.push(note);
        if (row.event.tieStart) openTies.set(key, note);
      }
    }
  });
  return events.sort((a, b) => a.onsetTicks - b.onsetTicks || a.staffIndex - b.staffIndex || a.midi - b.midi);
}
export function buildTrackBytes(messages) {
  // messages: [{tick, bytesWithoutDelta, order}] sorted, converted to delta form.
  const sorted = [...messages].sort((a, b) => a.tick - b.tick || (a.order ?? 0) - (b.order ?? 0));
  const out = [];
  let lastTick = 0;
  for (const message of sorted) {
    out.push(...encodeVLQ(Math.max(0, message.tick - lastTick)), ...message.data);
    lastTick = message.tick;
  }
  out.push(...endOfTrack(0));
  return out;
}
function rawNoteOn(channel, note, velocity) { return [0x90 | (channel & 0x0f), note & 0x7f, Math.max(1, Math.min(127, velocity))]; }
function rawNoteOff(channel, note) { return [0x80 | (channel & 0x0f), note & 0x7f, 64]; }
function rawMeta(type, data) { return [0xff, type, ...encodeVLQ(data.length), ...data]; }
export function exportMIDI(score, options = {}) {
  const ppq = options.ppq ?? MIDI_PPQ;
  const format = score.staves.length > 1 ? 1 : 0;
  const tracks = [];
  const notes = scoreNoteEvents(score, options);
  score.staves.forEach((staff, staffIndex) => {
    const channel = (staff.midiChannel ?? staffIndex) & 0x0f;
    const messages = [];
    messages.push({ tick: 0, order: 0, data: rawMeta(0x03, ascii(staff.name)) });
    if (staffIndex === 0) {
      const micros = Math.round(60000000 / score.tempo);
      messages.push({ tick: 0, order: 1, data: rawMeta(0x51, [(micros >> 16) & 0xff, (micros >> 8) & 0xff, micros & 0xff]) });
      const ts = staff.timeSignature;
      messages.push({ tick: 0, order: 2, data: rawMeta(0x58, [ts.numerator, Math.round(Math.log2(ts.denominator)), 24, 8]) });
      let tick = 0;
      staff.measures.forEach((measure, i) => {
        if (i > 0 && measure.tempo) {
          const m = Math.round(60000000 / measure.tempo);
          messages.push({ tick, order: 1, data: rawMeta(0x51, [(m >> 16) & 0xff, (m >> 8) & 0xff, m & 0xff]) });
        }
        tick += durationToMidiTicks((measure.timeSignature ?? staff.timeSignature).measure, ppq);
      });
    }
    messages.push({ tick: 0, order: 3, data: [0xc0 | channel, (staff.midiProgram ?? 0) & 0x7f] });
    messages.push({ tick: 0, order: 4, data: [0xb0 | channel, 7, options.volume ?? 100] });
    for (const note of notes.filter((n) => n.staffIndex === staffIndex)) {
      const gate = note.articulation === 'staccato' ? Math.max(1, Math.round(note.durationTicks * 0.5))
        : note.articulation === 'tenuto' ? note.durationTicks
        : Math.max(1, note.durationTicks - (options.gapTicks ?? 2));
      messages.push({ tick: note.onsetTicks, order: 10, data: rawNoteOn(channel, note.midi, note.velocity) });
      messages.push({ tick: note.onsetTicks + gate, order: 5, data: rawNoteOff(channel, note.midi) });
    }
    tracks.push(buildTrackBytes(messages));
  });
  if (!tracks.length) tracks.push(buildTrackBytes([{ tick: 0, order: 0, data: rawMeta(0x03, ascii(score.title)) }]));
  const header = [...ascii('MThd'), ...u32(6), ...u16(format), ...u16(tracks.length), ...u16(ppq)];
  const body = tracks.flatMap((track) => [...ascii('MTrk'), ...u32(track.length), ...track]);
  return new Uint8Array([...header, ...body]);
}
export function midiToBase64(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
}
export function parseMIDI(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const text = (start, len) => String.fromCharCode(...data.slice(start, start + len));
  if (text(0, 4) !== 'MThd') throw new SyntaxError('not a MIDI file (missing MThd)');
  const headerLength = (data[4] << 24) | (data[5] << 16) | (data[6] << 8) | data[7];
  const format = (data[8] << 8) | data[9];
  const trackCount = (data[10] << 8) | data[11];
  const division = (data[12] << 8) | data[13];
  let offset = 8 + headerLength;
  const tracks = [];
  for (let t = 0; t < trackCount && offset < data.length; t++) {
    if (text(offset, 4) !== 'MTrk') throw new SyntaxError(`expected MTrk at ${offset}`);
    const length = (data[offset + 4] << 24) | (data[offset + 5] << 16) | (data[offset + 6] << 8) | data[offset + 7];
    const trackEnd = offset + 8 + length;
    let pos = offset + 8;
    let tick = 0;
    let runningStatus = null;
    const events = [];
    const notes = [];
    const open = new Map();
    while (pos < trackEnd) {
      const delta = decodeVLQ(data, pos);
      tick += delta.value;
      pos = delta.nextOffset;
      let status = data[pos];
      if (status & 0x80) { runningStatus = status; pos++; } else status = runningStatus;
      if (status === 0xff) {
        const type = data[pos++];
        const len = decodeVLQ(data, pos);
        pos = len.nextOffset;
        const payload = [...data.slice(pos, pos + len.value)];
        pos += len.value;
        events.push({ tick, type: 'meta', metaType: type, data: payload });
        if (type === 0x51 && payload.length === 3) events[events.length - 1].bpm = 60000000 / ((payload[0] << 16) | (payload[1] << 8) | payload[2]);
        if (type === 0x03) events[events.length - 1].name = String.fromCharCode(...payload);
        runningStatus = null;
      } else if (status === 0xf0 || status === 0xf7) {
        const len = decodeVLQ(data, pos);
        pos = len.nextOffset + len.value;
        events.push({ tick, type: 'sysex' });
        runningStatus = null;
      } else {
        const kind = status & 0xf0;
        const channel = status & 0x0f;
        const dataBytes = kind === 0xc0 || kind === 0xd0 ? 1 : 2;
        const d1 = data[pos]; const d2 = dataBytes > 1 ? data[pos + 1] : null;
        pos += dataBytes;
        if (kind === 0x90 && d2 > 0) {
          events.push({ tick, type: 'noteOn', channel, note: d1, velocity: d2 });
          open.set(`${channel}:${d1}`, { tick, channel, note: d1, velocity: d2 });
        } else if (kind === 0x80 || (kind === 0x90 && d2 === 0)) {
          events.push({ tick, type: 'noteOff', channel, note: d1, velocity: d2 });
          const started = open.get(`${channel}:${d1}`);
          if (started) { notes.push({ ...started, endTick: tick, durationTicks: tick - started.tick }); open.delete(`${channel}:${d1}`); }
        } else if (kind === 0xc0) events.push({ tick, type: 'programChange', channel, program: d1 });
        else if (kind === 0xb0) events.push({ tick, type: 'controlChange', channel, controller: d1, value: d2 });
        else events.push({ tick, type: 'channel', status, channel, data: [d1, d2] });
      }
    }
    tracks.push({ events, notes });
    offset = trackEnd;
  }
  return { format, trackCount, division, ppq: division, tracks };
}
export function midiSummary(bytes) {
  const parsed = parseMIDI(bytes);
  const notes = parsed.tracks.flatMap((t) => t.notes);
  return {
    format: parsed.format, tracks: parsed.trackCount, ppq: parsed.ppq,
    noteCount: notes.length,
    lowNote: notes.length ? Math.min(...notes.map((n) => n.note)) : null,
    highNote: notes.length ? Math.max(...notes.map((n) => n.note)) : null,
    durationTicks: notes.length ? Math.max(...notes.map((n) => n.endTick)) : 0,
    tempos: parsed.tracks.flatMap((t) => t.events.filter((e) => e.bpm).map((e) => Math.round(e.bpm))),
  };
}
export const GM_PROGRAMS = Object.freeze({ piano: 0, harpsichord: 6, organ: 19, guitar: 24, bass: 33, violin: 40, viola: 41, cello: 42, harp: 46, trumpet: 56, horn: 60, saxophone: 66, oboe: 68, clarinet: 71, flute: 73, synth: 80 });
export function programForInstrument(name) {
  const key = String(name).toLowerCase();
  for (const [instrument, program] of Object.entries(GM_PROGRAMS)) if (key.includes(instrument)) return program;
  return 0;
}
