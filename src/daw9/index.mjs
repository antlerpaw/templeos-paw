import { Piano } from "./piano.mjs";
import { Mixer, measureLoudness } from "./mixer.mjs";
import { ConvolutionReverb } from "./reverb.mjs";
import { addPedaling, compileScore, humanize, scoreToEvents } from "./score.mjs";
import { getPreset } from "./presets.mjs";
import { encodeWav } from "./wav.mjs";
import { notesToMidi, parseMidi } from "./midi.mjs";
import { peakOf, rmsOf } from "./util.mjs";
export * from "./util.mjs";
export * from "./temperament.mjs";
export * from "./strings.mjs";
export * from "./piano.mjs";
export * from "./score.mjs";
export * from "./midi.mjs";
export * from "./mixer.mjs";
export * from "./reverb.mjs";
export * from "./wav.mjs";
export * from "./presets.mjs";
export * from "./analysis.mjs";
export function renderNotes(notes, options = {}) {
  const sampleRate = options.sampleRate ?? 44100;
  const preset = getPreset(options.preset ?? "concertGrand", options.presetOverrides ?? {});
  const pianoOptions = { ...preset.piano, ...(options.piano ?? {}), sampleRate };
  const piano = new Piano(pianoOptions);
  const pedalEvents = options.pedalEvents
    ?? (options.autoPedal ? addPedaling(notes, { style: options.autoPedal }) : []);
  const events = scoreToEvents(notes, pedalEvents);
  const lastNoteEnd = notes.length
    ? Math.max(...notes.map((n) => n.start + n.duration)) : 0;
  const tailSec = options.tailSec ?? 2.5;
  const durationSec = options.durationSec ?? lastNoteEnd + tailSec;
  const dry = piano.renderEvents(events, durationSec);
  const mixer = new Mixer(sampleRate, options.mixer ?? {});
  const strip = mixer.addChannel("piano", {
    eqGainsDb: preset.eqGainsDb,
    compressor: preset.compressor,
    gainDb: options.channelGainDb ?? 0,
    width: options.width ?? 1,
  });
  const channelL = Float32Array.from(dry.left);
  const channelR = Float32Array.from(dry.right);
  strip.processBuffer(channelL, channelR);
  let left = channelL;
  let right = channelR;
  let reverbInfo = null;
  const wet = options.wet ?? preset.wet;
  if (wet > 0 && (options.hall ?? preset.hall) !== "none") {
    const reverb = new ConvolutionReverb({
      sampleRate,
      hall: options.hall ?? preset.hall,
      wet,
      seed: options.reverbSeed ?? 1234,
      ...(options.reverb ?? {}),
    });
    const wetResult = reverb.processBuffer(left, right, { wet, tail: false });
    left = wetResult.left;
    right = wetResult.right;
    reverbInfo = { hall: reverb.ir.hall, rt60: reverb.ir.rt60, wet };
  }
  let masterInfo = null;
  if (options.master !== false) {
    masterInfo = mixer.processMaster(left, right);
  }
  return {
    left,
    right,
    sampleRate,
    durationSec,
    preset: preset.id,
    pianoStats: { ...piano.stats },
    reverb: reverbInfo,
    master: masterInfo,
    peak: Math.max(peakOf(left), peakOf(right)),
    rms: Math.sqrt((rmsOf(left) ** 2 + rmsOf(right) ** 2) / 2),
    loudness: measureLoudness(left, right, sampleRate),
    notes,
    pedalEvents,
  };
}
export function renderScore(source, options = {}) {
  const compiled = compileScore(source, options);
  let notes = compiled.notes;
  if (options.humanize !== false) {
    notes = humanize(notes, typeof options.humanize === "object" ? options.humanize : {});
  }
  const pedalEvents = compiled.pedalEvents.length
    ? compiled.pedalEvents
    : (options.autoPedal === false ? [] : addPedaling(notes, { style: options.autoPedal ?? "legato" }));
  const rendered = renderNotes(notes, { ...options, pedalEvents });
  return { ...rendered, compiled, notes, pedalEvents };
}
export function renderMidi(bytes, options = {}) {
  const parsed = parseMidi(bytes);
  let notes = parsed.notes.filter((n) => n.midi >= 21 && n.midi <= 108);
  if (options.humanize) notes = humanize(notes, options.humanize);
  const pedalEvents = parsed.events
    .filter((e) => e.type === "pedal")
    .map((e) => ({ time: e.time, pedal: e.pedal, amount: e.amount }));
  const rendered = renderNotes(notes, { ...options, pedalEvents });
  return { ...rendered, parsed, notes, pedalEvents };
}
export function renderToWav(source, options = {}) {
  const rendered = typeof source === "string"
    ? renderScore(source, options)
    : renderNotes(source, options);
  const wav = encodeWav(rendered.left, rendered.right, {
    sampleRate: rendered.sampleRate,
    bitDepth: options.bitDepth ?? 16,
    dither: options.dither ?? true,
  });
  return { ...rendered, wav };
}
export function scoreToMidi(source, options = {}) {
  const compiled = compileScore(source, options);
  let notes = compiled.notes;
  if (options.humanize) notes = humanize(notes, options.humanize);
  return notesToMidi(notes, compiled.pedalEvents, {
    bpm: options.bpm ?? 100,
    beatsPerBar: options.beatsPerBar ?? 4,
    trackName: options.trackName ?? "daw9 piano",
  });
}
export function analyzeRender(rendered) {
  const { left, right, sampleRate } = rendered;
  let zeroCrossings = 0;
  let prev = 0;
  const mono = new Float32Array(left.length);
  for (let i = 0; i < left.length; i++) {
    mono[i] = (left[i] + right[i]) / 2;
    if ((prev <= 0 && mono[i] > 0) || (prev >= 0 && mono[i] < 0)) zeroCrossings++;
    prev = mono[i];
  }
  let correlationNumerator = 0, energyL = 0, energyR = 0;
  for (let i = 0; i < left.length; i++) {
    correlationNumerator += left[i] * right[i];
    energyL += left[i] * left[i];
    energyR += right[i] * right[i];
  }
  const correlation = energyL > 0 && energyR > 0
    ? correlationNumerator / Math.sqrt(energyL * energyR) : 0;
  const windows = [];
  const windowFrames = Math.floor(sampleRate * 0.25);
  for (let start = 0; start < left.length; start += windowFrames) {
    const slice = mono.subarray(start, Math.min(left.length, start + windowFrames));
    windows.push({ time: start / sampleRate, rms: rmsOf(slice), peak: peakOf(slice) });
  }
  return {
    durationSec: left.length / sampleRate,
    peak: Math.max(peakOf(left), peakOf(right)),
    rms: rmsOf(mono),
    zeroCrossingRate: zeroCrossings / Math.max(1, left.length),
    stereoCorrelation: correlation,
    loudness: measureLoudness(left, right, sampleRate),
    windows,
    silent: peakOf(mono) < 1e-6,
  };
}
export const DAW9_VERSION = "run18-daw9-1.0.0";
