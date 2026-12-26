import { clamp } from "./util.mjs";
import {
  META, eventsToNotes, extractTempoEvents,
  makeTempoEvent, makeTimeSignatureEvent, notesToEvents, parseSMF, writeSMF,
} from "./midi.mjs";
import { TempoMap } from "./tempo.mjs";
import { Project } from "./project.mjs";
import { applyEffectChain, renderNotes } from "./effects.mjs";
import { bufferPeak, interleaveStereo, normalizeBuffer } from "./mixer.mjs";
export function projectToSMF(project) {
  const conductorEvents = [];
  for (const entry of project.tempoMap.entries) {
    conductorEvents.push(makeTempoEvent(entry.tick, entry.bpm));
  }
  for (const entry of project.signatureMap.entries) {
    conductorEvents.push(makeTimeSignatureEvent(entry.tick, entry.numerator, entry.denominator));
  }
  for (const marker of project.markers) {
    conductorEvents.push({ tick: marker.tick, type: "meta", metaType: META.MARKER, text: marker.label });
  }
  conductorEvents.push({ tick: 0, type: "meta", metaType: META.TRACK_NAME, text: project.name });
  const tracks = [{ name: project.name, events: conductorEvents }];
  for (const track of project.tracks) {
    const events = [];
    events.push({ tick: 0, type: "programChange", channel: track.channel, program: track.program });
    const channelState = project.mixer.getChannel(track.id);
    if (channelState) {
      const volume = Math.round(clamp((channelState.gainDb + 60) / 72, 0, 1) * 127);
      events.push({ tick: 0, type: "controlChange", channel: track.channel, controller: 7, value: volume });
      const panValue = Math.round(((channelState.pan + 1) / 2) * 127);
      events.push({ tick: 0, type: "controlChange", channel: track.channel, controller: 10, value: panValue });
    }
    for (const lane of track.automation.lanes.values()) {
      const controllerByTarget = { volume: 7, pan: 10, cutoff: 74, resonance: 71, expression: 11, modulation: 1 };
      const controller = controllerByTarget[lane.target];
      if (controller === undefined) continue;
      for (const point of lane.points) {
        events.push({
          tick: point.tick, type: "controlChange", channel: track.channel,
          controller, value: Math.round(lane.normalizedAt(point.tick) * 127),
        });
      }
    }
    events.push(...notesToEvents(track.allNotes(), { channel: track.channel }));
    tracks.push({ name: track.name, events });
  }
  return { format: 1, ppq: project.ppq, tracks };
}
export function exportProjectMidi(project, options = {}) {
  return writeSMF(projectToSMF(project), options);
}
export function importMidiToProject(bytes, { name = "imported midi" } = {}) {
  const song = parseSMF(bytes);
  const project = new Project({ name, ppq: song.ppq });
  project.tempoMap = TempoMap.fromTempoEvents(extractTempoEvents(song), song.ppq);
  for (const trackData of song.tracks) {
    for (const event of trackData.events) {
      if (event.type === "meta" && event.metaType === META.TIME_SIGNATURE) {
        project.signatureMap.setAt(event.tick, event.numerator, event.denominator);
      }
      if (event.type === "meta" && event.metaType === META.MARKER && event.text) {
        project.addMarker(event.tick, event.text);
      }
    }
  }
  let trackIndex = 0;
  for (const trackData of song.tracks) {
    const notes = eventsToNotes(trackData.events);
    if (notes.length === 0) continue;
    const channel = notes[0].channel ?? 0;
    const programEvent = trackData.events.find((event) => event.type === "programChange");
    const track = project.addTrack({
      name: trackData.name || `track ${trackIndex + 1}`,
      kind: channel === 9 ? "drums" : "midi",
      channel,
      program: programEvent?.program ?? 0,
    });
    const endTick = notes.reduce((max, note) => Math.max(max, note.start + note.duration), 0);
    track.addClip({ name: track.name, startTick: 0, lengthTicks: Math.max(song.ppq * 4, endTick), notes });
    trackIndex += 1;
  }
  return project;
}
export function encodeWav({ left, right = null, sampleRate = 44100, bitDepth = 16 }) {
  const channels = right ? 2 : 1;
  const frames = left.length;
  const bytesPerSample = bitDepth / 8;
  if (![8, 16, 24, 32].includes(bitDepth)) throw new RangeError(`encodeWav: unsupported bit depth ${bitDepth}`);
  const dataSize = frames * channels * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeAscii = (offset, text) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, bitDepth === 32 ? 3 : 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * bytesPerSample, true);
  view.setUint16(32, channels * bytesPerSample, true);
  view.setUint16(34, bitDepth, true);
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);
  let offset = 44;
  for (let frame = 0; frame < frames; frame++) {
    const samples = right ? [left[frame], right[frame]] : [left[frame]];
    for (const sample of samples) {
      const clamped = clamp(sample, -1, 1);
      if (bitDepth === 8) {
        view.setUint8(offset, Math.round((clamped + 1) * 127.5));
        offset += 1;
      } else if (bitDepth === 16) {
        view.setInt16(offset, Math.round(clamped * 32767), true);
        offset += 2;
      } else if (bitDepth === 24) {
        const value = Math.round(clamped * 8388607);
        view.setUint8(offset, value & 0xff);
        view.setUint8(offset + 1, (value >> 8) & 0xff);
        view.setUint8(offset + 2, (value >> 16) & 0xff);
        offset += 3;
      } else {
        view.setFloat32(offset, clamped, true);
        offset += 4;
      }
    }
  }
  return new Uint8Array(buffer);
}
export function decodeWav(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const readAscii = (offset, length) => {
    let text = "";
    for (let i = 0; i < length; i++) text += String.fromCharCode(view.getUint8(offset + i));
    return text;
  };
  if (readAscii(0, 4) !== "RIFF" || readAscii(8, 4) !== "WAVE") {
    throw new SyntaxError("decodeWav: not a RIFF/WAVE file");
  }
  let offset = 12;
  let format = null;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= bytes.length) {
    const chunkId = readAscii(offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === "fmt ") {
      format = {
        audioFormat: view.getUint16(offset + 8, true),
        channels: view.getUint16(offset + 10, true),
        sampleRate: view.getUint32(offset + 12, true),
        bitsPerSample: view.getUint16(offset + 22, true),
      };
    } else if (chunkId === "data") {
      dataOffset = offset + 8;
      dataSize = chunkSize;
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }
  if (!format || dataOffset < 0) throw new SyntaxError("decodeWav: missing fmt or data chunk");
  const bytesPerSample = format.bitsPerSample / 8;
  const frames = Math.floor(dataSize / (bytesPerSample * format.channels));
  const channelData = Array.from({ length: format.channels }, () => new Float32Array(frames));
  let cursor = dataOffset;
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < format.channels; channel++) {
      let value;
      if (format.bitsPerSample === 8) {
        value = view.getUint8(cursor) / 127.5 - 1;
        cursor += 1;
      } else if (format.bitsPerSample === 16) {
        value = view.getInt16(cursor, true) / 32767;
        cursor += 2;
      } else if (format.bitsPerSample === 24) {
        let raw = view.getUint8(cursor) | (view.getUint8(cursor + 1) << 8) | (view.getUint8(cursor + 2) << 16);
        if (raw & 0x800000) raw -= 0x1000000;
        value = raw / 8388607;
        cursor += 3;
      } else if (format.bitsPerSample === 32 && format.audioFormat === 3) {
        value = view.getFloat32(cursor, true);
        cursor += 4;
      } else if (format.bitsPerSample === 32) {
        value = view.getInt32(cursor, true) / 2147483647;
        cursor += 4;
      } else {
        throw new RangeError(`decodeWav: unsupported bit depth ${format.bitsPerSample}`);
      }
      channelData[channel][frame] = value;
    }
  }
  return {
    sampleRate: format.sampleRate,
    channels: format.channels,
    bitDepth: format.bitsPerSample,
    frames,
    durationSeconds: frames / format.sampleRate,
    left: channelData[0],
    right: channelData[1] ?? null,
  };
}
export function renderProject(project, { sampleRate = 44100, effectChain = [], normalize = true, tailSeconds = 1.2 } = {}) {
  const channelBuffers = new Map();
  for (const track of project.tracks) {
    const notes = track.allNotes();
    const rendered = renderNotes(notes, project.tempoMap, {
      sampleRate,
      waveform: track.instrument.waveform,
      attack: track.instrument.attack,
      decay: track.instrument.decay,
      sustain: track.instrument.sustain,
      release: track.instrument.release,
      cutoff: track.instrument.cutoff,
      tailSeconds,
    });
    const inserts = project.mixer.getChannel(track.id)?.inserts ?? [];
    const activeInserts = inserts.filter((insert) => !insert.bypassed);
    const processed = activeInserts.length
      ? applyEffectChain(rendered.left, rendered.right, activeInserts, { sampleRate })
      : rendered;
    channelBuffers.set(track.id, { left: processed.left, right: processed.right });
  }
  let { left, right } = project.mixer.mixdown(channelBuffers);
  if (effectChain.length) {
    const processed = applyEffectChain(left, right, effectChain, { sampleRate });
    left = processed.left;
    right = processed.right;
  }
  const limited = project.mixer.applyMasterLimiter(left, right, 0.99);
  left = limited.left;
  right = limited.right;
  if (normalize) {
    const peak = Math.max(bufferPeak(left), bufferPeak(right));
    if (peak > 0 && peak < 0.99) {
      left = normalizeBuffer(left, 0.99);
      right = normalizeBuffer(right, 0.99);
    }
  }
  return {
    left, right, sampleRate,
    durationSeconds: left.length / sampleRate,
    peak: Math.max(bufferPeak(left), bufferPeak(right)),
    gainReductionDb: limited.gainReductionDb,
  };
}
export function exportProjectWav(project, options = {}) {
  const rendered = renderProject(project, options);
  return encodeWav({
    left: rendered.left, right: rendered.right,
    sampleRate: rendered.sampleRate, bitDepth: options.bitDepth ?? 16,
  });
}
export function renderTrackStem(project, trackId, options = {}) {
  const track = project.getTrack(trackId);
  if (!track) throw new RangeError(`renderTrackStem: unknown track ${trackId}`);
  const sampleRate = options.sampleRate ?? 44100;
  const rendered = renderNotes(track.allNotes(), project.tempoMap, {
    sampleRate,
    waveform: track.instrument.waveform,
    cutoff: track.instrument.cutoff,
    tailSeconds: options.tailSeconds ?? 0.8,
  });
  return { ...rendered, trackId, trackName: track.name };
}
export function analyzeRender(left, right) {
  const peakLeft = bufferPeak(left);
  const peakRight = bufferPeak(right);
  let sumSquares = 0;
  let zeroCrossings = 0;
  for (let i = 0; i < left.length; i++) {
    sumSquares += left[i] * left[i] + right[i] * right[i];
    if (i > 0 && Math.sign(left[i]) !== Math.sign(left[i - 1])) zeroCrossings += 1;
  }
  const rms = Math.sqrt(sumSquares / Math.max(1, left.length * 2));
  const peak = Math.max(peakLeft, peakRight);
  return {
    peak, peakLeft, peakRight, rms,
    crestFactorDb: rms > 0 ? 20 * Math.log10(peak / rms) : 0,
    zeroCrossings,
    stereoWidth: peak > 0 ? Math.abs(peakLeft - peakRight) / peak : 0,
    interleavedLength: interleaveStereo(left, right).length,
  };
}
