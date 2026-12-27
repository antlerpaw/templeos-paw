import { clamp } from "./util.mjs";
export function encodeVlq(value) {
  if (value < 0) throw new Error("VLQ cannot be negative");
  const bytes = [value & 0x7f];
  let v = Math.floor(value / 128);
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  return bytes;
}
export function decodeVlq(bytes, offset) {
  let value = 0;
  let pos = offset;
  for (let i = 0; i < 5; i++) {
    if (pos >= bytes.length) throw new Error("truncated VLQ");
    const b = bytes[pos++];
    value = (value << 7) | (b & 0x7f);
    if (!(b & 0x80)) return { value, nextOffset: pos };
  }
  throw new Error("VLQ too long");
}
function u32be(v) {
  return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
}
function u16be(v) {
  return [(v >>> 8) & 255, v & 255];
}
function asciiBytes(s) {
  return [...String(s)].map((c) => c.charCodeAt(0) & 0x7f);
}
export const PEDAL_CC = { sustain: 64, sostenuto: 66, soft: 67 };
export const CC_PEDAL = { 64: "sustain", 66: "sostenuto", 67: "soft" };
export function writeMidi(events, options = {}) {
  const ppq = options.ppq ?? 480;
  const bpm = options.bpm ?? 100;
  const trackName = options.trackName ?? "daw9 piano";
  const channel = clamp(options.channel ?? 0, 0, 15);
  const tempoChanges = options.tempoChanges ?? [{ tick: 0, bpm }];
  const secToTick = (sec) => Math.round(sec * bpm / 60 * ppq);
  const conductor = [];
  let lastTick = 0;
  const conductorEvents = [];
  for (const tc of tempoChanges) {
    conductorEvents.push({ tick: tc.tick ?? secToTick(tc.time ?? 0), kind: "tempo", bpm: tc.bpm });
  }
  conductorEvents.push({
    tick: 0, kind: "timeSignature",
    numerator: options.beatsPerBar ?? 4, denominator: options.beatUnit ?? 4,
  });
  conductorEvents.push({ tick: 0, kind: "keySignature", sharps: options.keySharps ?? 0, minor: options.minor ?? false });
  conductorEvents.sort((a, b) => a.tick - b.tick);
  for (const ev of conductorEvents) {
    conductor.push(...encodeVlq(Math.max(0, ev.tick - lastTick)));
    lastTick = ev.tick;
    if (ev.kind === "tempo") {
      const mpqn = Math.round(60000000 / ev.bpm);
      conductor.push(0xff, 0x51, 0x03, (mpqn >> 16) & 255, (mpqn >> 8) & 255, mpqn & 255);
    } else if (ev.kind === "timeSignature") {
      const dd = Math.round(Math.log2(ev.denominator));
      conductor.push(0xff, 0x58, 0x04, ev.numerator, dd, 24, 8);
    } else if (ev.kind === "keySignature") {
      conductor.push(0xff, 0x59, 0x02, ev.sharps & 255, ev.minor ? 1 : 0);
    }
  }
  conductor.push(0x00, 0xff, 0x2f, 0x00);
  const timed = [];
  for (const ev of events) {
    const tick = ev.tick ?? secToTick(ev.time ?? ev.start ?? 0);
    if (ev.type === "noteOn") {
      timed.push({ tick, order: 2, bytes: [0x90 | channel, clamp(ev.midi, 0, 127), clamp(ev.velocity ?? 80, 1, 127)] });
      if (ev.duration !== undefined) {
        timed.push({
          tick: tick + Math.max(1, secToTick(ev.duration)), order: 0,
          bytes: [0x80 | channel, clamp(ev.midi, 0, 127), clamp(ev.releaseVelocity ?? 64, 0, 127)],
        });
      }
    } else if (ev.type === "noteOff") {
      timed.push({ tick, order: 0, bytes: [0x80 | channel, clamp(ev.midi, 0, 127), clamp(ev.releaseVelocity ?? 64, 0, 127)] });
    } else if (ev.type === "pedal") {
      const cc = PEDAL_CC[ev.pedal];
      if (cc === undefined) throw new Error(`unknown pedal for MIDI: ${ev.pedal}`);
      timed.push({ tick, order: 1, bytes: [0xb0 | channel, cc, clamp(Math.round((ev.amount ?? 1) * 127), 0, 127)] });
    } else if (ev.type === "controlChange") {
      timed.push({ tick, order: 1, bytes: [0xb0 | channel, clamp(ev.controller, 0, 127), clamp(ev.value, 0, 127)] });
    } else if (ev.type === "pitchBend") {
      const value = clamp(Math.round(((ev.amount ?? 0) + 1) / 2 * 16383), 0, 16383);
      timed.push({ tick, order: 1, bytes: [0xe0 | channel, value & 0x7f, (value >> 7) & 0x7f] });
    } else if (ev.type === "programChange") {
      timed.push({ tick, order: 1, bytes: [0xc0 | channel, clamp(ev.program, 0, 127)] });
    }
  }
  timed.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const track = [];
  const nameBytes = asciiBytes(trackName);
  track.push(0x00, 0xff, 0x03, ...encodeVlq(nameBytes.length), ...nameBytes);
  track.push(0x00, 0xc0 | channel, clamp(options.program ?? 0, 0, 127));
  lastTick = 0;
  for (const ev of timed) {
    track.push(...encodeVlq(Math.max(0, ev.tick - lastTick)));
    lastTick = ev.tick;
    track.push(...ev.bytes);
  }
  track.push(0x00, 0xff, 0x2f, 0x00);
  const header = [
    ...asciiBytes("MThd"), ...u32be(6), ...u16be(1), ...u16be(2), ...u16be(ppq),
  ];
  const conductorChunk = [...asciiBytes("MTrk"), ...u32be(conductor.length), ...conductor];
  const trackChunk = [...asciiBytes("MTrk"), ...u32be(track.length), ...track];
  return new Uint8Array([...header, ...conductorChunk, ...trackChunk]);
}
export function parseMidi(bytesInput) {
  const bytes = bytesInput instanceof Uint8Array ? bytesInput : new Uint8Array(bytesInput);
  const readAscii = (off, len) => String.fromCharCode(...bytes.subarray(off, off + len));
  if (readAscii(0, 4) !== "MThd") throw new Error("not a Standard MIDI File (missing MThd)");
  const headerLen = (bytes[4] << 24) | (bytes[5] << 16) | (bytes[6] << 8) | bytes[7];
  const format = (bytes[8] << 8) | bytes[9];
  const trackCount = (bytes[10] << 8) | bytes[11];
  const division = (bytes[12] << 8) | bytes[13];
  const smpte = division & 0x8000;
  const ppq = smpte ? null : division;
  let pos = 8 + headerLen;
  const tracks = [];
  const tempoEvents = [];
  let timeSignature = null;
  let keySignature = null;
  for (let t = 0; t < trackCount && pos < bytes.length; t++) {
    if (readAscii(pos, 4) !== "MTrk") throw new Error(`expected MTrk at ${pos}`);
    const len = (bytes[pos + 4] << 24) | (bytes[pos + 5] << 16) | (bytes[pos + 6] << 8) | bytes[pos + 7];
    const end = pos + 8 + len;
    pos += 8;
    let tick = 0;
    let runningStatus = 0;
    const events = [];
    let trackName = null;
    while (pos < end) {
      const delta = decodeVlq(bytes, pos);
      tick += delta.value;
      pos = delta.nextOffset;
      let status = bytes[pos];
      if (status & 0x80) pos++;
      else status = runningStatus;
      if (status === 0xff) {
        const metaType = bytes[pos++];
        const metaLen = decodeVlq(bytes, pos);
        pos = metaLen.nextOffset;
        const data = bytes.subarray(pos, pos + metaLen.value);
        if (metaType === 0x51 && data.length === 3) {
          const mpqn = (data[0] << 16) | (data[1] << 8) | data[2];
          tempoEvents.push({ tick, bpm: 60000000 / mpqn, mpqn });
          events.push({ type: "tempo", tick, bpm: 60000000 / mpqn });
        } else if (metaType === 0x58 && data.length >= 2) {
          timeSignature = { numerator: data[0], denominator: 2 ** data[1] };
          events.push({ type: "timeSignature", tick, ...timeSignature });
        } else if (metaType === 0x59 && data.length >= 2) {
          keySignature = { sharps: data[0] > 127 ? data[0] - 256 : data[0], minor: data[1] === 1 };
          events.push({ type: "keySignature", tick, ...keySignature });
        } else if (metaType === 0x03) {
          trackName = String.fromCharCode(...data);
        } else if (metaType === 0x2f) {
          events.push({ type: "endOfTrack", tick });
        } else {
          events.push({ type: "meta", tick, metaType, data: [...data] });
        }
        pos += metaLen.value;
        runningStatus = 0;
      } else if (status === 0xf0 || status === 0xf7) {
        const sysexLen = decodeVlq(bytes, pos);
        pos = sysexLen.nextOffset + sysexLen.value;
        runningStatus = 0;
      } else {
        runningStatus = status;
        const kind = status & 0xf0;
        const channel = status & 0x0f;
        const dataBytes = kind === 0xc0 || kind === 0xd0 ? 1 : 2;
        const d1 = bytes[pos];
        const d2 = dataBytes > 1 ? bytes[pos + 1] : 0;
        pos += dataBytes;
        if (kind === 0x90 && d2 > 0) {
          events.push({ type: "noteOn", tick, channel, midi: d1, velocity: d2 });
        } else if (kind === 0x80 || (kind === 0x90 && d2 === 0)) {
          events.push({ type: "noteOff", tick, channel, midi: d1, releaseVelocity: d2 });
        } else if (kind === 0xb0) {
          const pedal = CC_PEDAL[d1];
          if (pedal) events.push({ type: "pedal", tick, channel, pedal, amount: d2 / 127, value: d2 });
          else events.push({ type: "controlChange", tick, channel, controller: d1, value: d2 });
        } else if (kind === 0xe0) {
          events.push({ type: "pitchBend", tick, channel, amount: ((d2 << 7) | d1) / 8192 - 1 });
        } else if (kind === 0xc0) {
          events.push({ type: "programChange", tick, channel, program: d1 });
        } else if (kind === 0xa0) {
          events.push({ type: "polyAftertouch", tick, channel, midi: d1, pressure: d2 });
        } else if (kind === 0xd0) {
          events.push({ type: "channelAftertouch", tick, channel, pressure: d1 });
        }
      }
    }
    tracks.push({ name: trackName, events });
    pos = end;
  }
  if (!tempoEvents.length) tempoEvents.push({ tick: 0, bpm: 120, mpqn: 500000 });
  tempoEvents.sort((a, b) => a.tick - b.tick);
  const tickToSec = (tick) => {
    if (!ppq) return tick / 1000;
    let sec = 0;
    for (let i = 0; i < tempoEvents.length; i++) {
      const start = tempoEvents[i].tick;
      const endTick = i + 1 < tempoEvents.length ? tempoEvents[i + 1].tick : Infinity;
      if (tick <= start) break;
      const span = Math.min(tick, endTick) - start;
      sec += span / ppq * 60 / tempoEvents[i].bpm;
      if (tick <= endTick) break;
    }
    return sec;
  };
  const allEvents = [];
  for (const track of tracks) {
    for (const ev of track.events) {
      allEvents.push({ ...ev, time: tickToSec(ev.tick) });
    }
  }
  allEvents.sort((a, b) => a.tick - b.tick);
  const notes = pairNotes(allEvents);
  return {
    format, ppq, trackCount, tracks, tempoEvents, timeSignature, keySignature,
    events: allEvents, notes, tickToSec,
    durationSec: allEvents.length ? Math.max(...allEvents.map((e) => e.time)) : 0,
  };
}
export function pairNotes(events) {
  const open = new Map();
  const notes = [];
  for (const ev of events) {
    const key = `${ev.channel ?? 0}:${ev.midi}`;
    if (ev.type === "noteOn") {
      if (!open.has(key)) open.set(key, []);
      open.get(key).push(ev);
    } else if (ev.type === "noteOff") {
      const queue = open.get(key);
      if (queue && queue.length) {
        const start = queue.shift();
        notes.push({
          midi: ev.midi,
          channel: ev.channel ?? 0,
          velocity: start.velocity,
          releaseVelocity: ev.releaseVelocity ?? 64,
          start: start.time,
          duration: Math.max(0.01, ev.time - start.time),
          startTick: start.tick,
          endTick: ev.tick,
        });
      }
    }
  }
  for (const queue of open.values()) {
    for (const start of queue) {
      notes.push({
        midi: start.midi, channel: start.channel ?? 0, velocity: start.velocity,
        releaseVelocity: 64, start: start.time, duration: 0.5,
        startTick: start.tick, endTick: start.tick, unclosed: true,
      });
    }
  }
  return notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
}
export function notesToMidi(notes, pedalEvents = [], options = {}) {
  const events = [];
  for (const p of pedalEvents) events.push({ type: "pedal", time: p.time, pedal: p.pedal, amount: p.amount });
  for (const n of notes) {
    events.push({ type: "noteOn", time: n.start, midi: n.midi, velocity: n.velocity, duration: n.duration });
  }
  return writeMidi(events, options);
}
