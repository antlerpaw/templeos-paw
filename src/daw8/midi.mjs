import { SATB } from './sections.mjs';
import { clamp, clamp01, midiToNoteName } from './util.mjs';
export function encodeVlq(value) {
  if (value < 0) throw new Error('VLQ cannot encode negative value');
  if (value === 0) return [0];
  const bytes = [];
  let remaining = Math.floor(value);
  while (remaining > 0) {
    bytes.unshift(remaining & 0x7f);
    remaining >>= 7;
  }
  for (let i = 0; i < bytes.length - 1; i++) bytes[i] |= 0x80;
  return bytes;
}
export function decodeVlq(buffer, offset) {
  let value = 0;
  let cursor = offset;
  while (cursor < buffer.length) {
    const byte = buffer[cursor];
    cursor += 1;
    value = (value << 7) | (byte & 0x7f);
    if (!(byte & 0x80)) break;
  }
  return { value, nextOffset: cursor };
}
function textMeta(type, text) {
  const bytes = Buffer.from(String(text), 'utf8');
  return [0xff, type, ...encodeVlq(bytes.length), ...bytes];
}
function trackChunk(eventBytes) {
  const header = Buffer.alloc(8);
  header.write('MTrk', 0, 'ascii');
  header.writeUInt32BE(eventBytes.length, 4);
  return Buffer.concat([header, Buffer.from(eventBytes)]);
}
const SECTION_CHANNELS = { soprano: 0, alto: 1, tenor: 2, bass: 3, mezzo: 4, baritone: 5, countertenor: 6, boy: 7 };
export function channelForSection(sectionId) {
  return SECTION_CHANNELS[sectionId] ?? 0;
}
export function exportMidi(events, options = {}) {
  const ppq = options.ppq ?? 480;
  const bpm = options.bpm ?? options.tempo ?? 84;
  const trackPerSection = options.trackPerSection ?? true;
  const includeLyrics = options.lyrics ?? true;
  const header = Buffer.alloc(14);
  header.write('MThd', 0, 'ascii');
  header.writeUInt32BE(6, 4);
  header.writeUInt16BE(1, 8);
  const sectionsPresent = [...new Set(events.map((e) => e.section))];
  const orderedSections = SATB.filter((id) => sectionsPresent.includes(id))
    .concat(sectionsPresent.filter((id) => !SATB.includes(id)));
  const trackCount = 1 + (trackPerSection ? Math.max(1, orderedSections.length) : 1);
  header.writeUInt16BE(trackCount, 10);
  header.writeUInt16BE(ppq, 12);
  const microsecondsPerBeat = Math.round(60000000 / bpm);
  const conductor = [];
  conductor.push(0, ...textMeta(0x03, options.title || 'TempleOS-paw choir'));
  conductor.push(0, 0xff, 0x51, 0x03, (microsecondsPerBeat >> 16) & 0xff, (microsecondsPerBeat >> 8) & 0xff, microsecondsPerBeat & 0xff);
  conductor.push(0, 0xff, 0x58, 0x04, options.timeSignature?.[0] ?? 4, Math.log2(options.timeSignature?.[1] ?? 4), 24, 8);
  conductor.push(0, 0xff, 0x59, 0x02, (options.keySignature ?? 0) & 0xff, options.minor ? 1 : 0);
  const maxBeat = events.reduce((max, e) => Math.max(max, (e.beat ?? e.start * bpm / 60) + (e.beats ?? e.duration * bpm / 60)), 0);
  conductor.push(...encodeVlq(Math.round(maxBeat * ppq)), 0xff, 0x2f, 0x00);
  const chunks = [header, trackChunk(conductor)];
  const groups = trackPerSection
    ? orderedSections.map((sectionId) => ({ sectionId, events: events.filter((e) => e.section === sectionId) }))
    : [{ sectionId: 'choir', events }];
  if (!groups.length) groups.push({ sectionId: 'soprano', events: [] });
  for (const group of groups) {
    const channel = channelForSection(group.sectionId);
    const messages = [];
    messages.push({ tick: 0, bytes: textMeta(0x03, group.sectionId) });
    messages.push({ tick: 0, bytes: [0xc0 | channel, options.program ?? 52] });
    messages.push({ tick: 0, bytes: [0xb0 | channel, 7, Math.round(clamp01(options.volume ?? 0.85) * 127)] });
    messages.push({ tick: 0, bytes: [0xb0 | channel, 10, Math.round(((options.pan?.[group.sectionId] ?? 0) + 1) / 2 * 127)] });
    messages.push({ tick: 0, bytes: [0xb0 | channel, 91, Math.round(clamp01(options.reverbSend ?? 0.4) * 127)] });
    for (const event of group.events) {
      const startBeat = event.beat ?? (event.start * bpm) / 60;
      const beats = event.beats ?? (event.duration * bpm) / 60;
      const startTick = Math.max(0, Math.round(startBeat * ppq));
      const endTick = Math.max(startTick + 1, Math.round((startBeat + beats) * ppq));
      const velocity = clamp(Math.round((event.velocity ?? 0.7) * 127), 1, 127);
      const midi = clamp(Math.round(event.midi), 0, 127);
      if (includeLyrics && event.syllable) {
        messages.push({ tick: startTick, bytes: textMeta(0x05, event.syllable), priority: 0 });
      }
      if (event.detuneCents) {
        const bend = clamp(Math.round(8192 + (event.detuneCents / 200) * 8192), 0, 16383);
        messages.push({ tick: startTick, bytes: [0xe0 | channel, bend & 0x7f, (bend >> 7) & 0x7f], priority: 1 });
      }
      messages.push({ tick: startTick, bytes: [0x90 | channel, midi, velocity], priority: 2 });
      messages.push({ tick: endTick, bytes: [0x80 | channel, midi, 0], priority: 1 });
      if (event.detuneCents) {
        messages.push({ tick: endTick, bytes: [0xe0 | channel, 0, 64], priority: 3 });
      }
    }
    messages.sort((a, b) => a.tick - b.tick || (a.priority ?? 0) - (b.priority ?? 0));
    const bytes = [];
    let lastTick = 0;
    for (const message of messages) {
      bytes.push(...encodeVlq(Math.max(0, message.tick - lastTick)));
      bytes.push(...message.bytes);
      lastTick = message.tick;
    }
    bytes.push(0, 0xff, 0x2f, 0x00);
    chunks.push(trackChunk(bytes));
  }
  return Buffer.concat(chunks);
}
export function importMidi(buffer) {
  if (!Buffer.isBuffer(buffer)) buffer = Buffer.from(buffer);
  if (buffer.length < 14 || buffer.toString('ascii', 0, 4) !== 'MThd') throw new Error('not a Standard MIDI File');
  const headerLength = buffer.readUInt32BE(4);
  const format = buffer.readUInt16BE(8);
  const trackCount = buffer.readUInt16BE(10);
  const division = buffer.readUInt16BE(12);
  const ppq = division & 0x8000 ? 480 : division;
  let offset = 8 + headerLength;
  const tracks = [];
  const events = [];
  let bpm = 120;
  let title = null;
  const channelSections = Object.fromEntries(Object.entries(SECTION_CHANNELS).map(([section, channel]) => [channel, section]));
  for (let trackIndex = 0; trackIndex < trackCount && offset + 8 <= buffer.length; trackIndex++) {
    const chunkId = buffer.toString('ascii', offset, offset + 4);
    const chunkLength = buffer.readUInt32BE(offset + 4);
    const trackStart = offset + 8;
    const trackEnd = Math.min(buffer.length, trackStart + chunkLength);
    offset = trackStart + chunkLength;
    if (chunkId !== 'MTrk') continue;
    let cursor = trackStart;
    let tick = 0;
    let runningStatus = 0;
    let trackName = null;
    const activeNotes = new Map();
    const lyrics = [];
    let pitchBendCents = 0;
    while (cursor < trackEnd) {
      const delta = decodeVlq(buffer, cursor);
      tick += delta.value;
      cursor = delta.nextOffset;
      if (cursor >= trackEnd) break;
      let status = buffer[cursor];
      if (status & 0x80) {
        cursor += 1;
        if (status < 0xf0) runningStatus = status;
      } else {
        status = runningStatus;
      }
      if (status === 0xff) {
        const metaType = buffer[cursor];
        cursor += 1;
        const lengthInfo = decodeVlq(buffer, cursor);
        cursor = lengthInfo.nextOffset;
        const data = buffer.subarray(cursor, cursor + lengthInfo.value);
        if (metaType === 0x51 && data.length === 3) {
          const microseconds = (data[0] << 16) | (data[1] << 8) | data[2];
          bpm = 60000000 / microseconds;
        }
        if (metaType === 0x03) {
          trackName = data.toString('utf8');
          if (trackIndex === 0) title = trackName;
        }
        if (metaType === 0x05) lyrics.push({ tick, text: data.toString('utf8') });
        cursor += lengthInfo.value;
        if (metaType === 0x2f) break;
      } else if (status === 0xf0 || status === 0xf7) {
        const lengthInfo = decodeVlq(buffer, cursor);
        cursor = lengthInfo.nextOffset + lengthInfo.value;
      } else {
        const type = status & 0xf0;
        const channel = status & 0x0f;
        const dataBytes = type === 0xc0 || type === 0xd0 ? 1 : 2;
        const data1 = buffer[cursor];
        const data2 = dataBytes > 1 ? buffer[cursor + 1] : 0;
        cursor += dataBytes;
        if (type === 0x90 && data2 > 0) {
          const key = channel + ':' + data1;
          if (!activeNotes.has(key)) activeNotes.set(key, []);
          activeNotes.get(key).push({ tick, velocity: data2 / 127, channel, midi: data1, detuneCents: pitchBendCents });
        } else if (type === 0x80 || (type === 0x90 && data2 === 0)) {
          const key = channel + ':' + data1;
          const stack = activeNotes.get(key);
          if (stack && stack.length) {
            const started = stack.shift();
            const startBeat = started.tick / ppq;
            const beats = Math.max(0.01, (tick - started.tick) / ppq);
            const lyric = lyrics.filter((item) => item.tick <= started.tick).pop();
            events.push({
              section: channelSections[channel] || trackName || 'soprano',
              track: trackIndex,
              trackName,
              channel,
              midi: data1,
              noteName: midiToNoteName(data1),
              beat: startBeat,
              beats,
              start: (startBeat * 60) / bpm,
              duration: (beats * 60) / bpm,
              velocity: started.velocity,
              syllable: lyric ? lyric.text : 'a',
              detuneCents: started.detuneCents,
              articulation: 'legato',
            });
          }
        } else if (type === 0xe0) {
          const bend = (data2 << 7) | data1;
          pitchBendCents = ((bend - 8192) / 8192) * 200;
        }
      }
    }
    tracks.push({ index: trackIndex, name: trackName, lyrics });
  }
  events.sort((a, b) => a.start - b.start || b.midi - a.midi);
  return { format, ppq, bpm, title, tracks, events };
}
export function midiRoundTripSummary(events, options = {}) {
  const exported = exportMidi(events, options);
  const imported = importMidi(exported);
  return {
    bytes: exported.length,
    originalNotes: events.length,
    importedNotes: imported.events.length,
    bpm: imported.bpm,
    ppq: imported.ppq,
    tracks: imported.tracks.length,
  };
}
