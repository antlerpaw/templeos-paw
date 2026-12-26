import { encodeWav } from "./analysis.mjs";
import { scoreToMidi } from "./midi.mjs";
import { Mixer, fadeStereo, meterLevels } from "./mixer.mjs";
import { createFanfare } from "./score.mjs";
import { BrassSection } from "./section.mjs";
export * from "./theory.mjs";
export * from "./waveguide.mjs";
export * from "./instruments.mjs";
export * from "./section.mjs";
export * from "./score.mjs";
export * from "./midi.mjs";
export * from "./mixer.mjs";
export * from "./analysis.mjs";
export const DAW7_VERSION = "1.0.0";
export const DAW7_NAME = "daw7 brass orchestra";
export function renderScore(score, options = {}) {
  const sampleRate = options.sampleRate ?? 44100;
  const grouped = score.eventsByPart();
  const mixer = new Mixer({
    sampleRate,
    hallSeconds: options.hallSeconds ?? 2.2,
    hallWet: options.hallWet ?? 0.3,
    masterGainDb: options.masterGainDb ?? -2,
  });
  const buffers = {};
  const sectionInfo = [];
  for (const part of score.parts) {
    const events = grouped.get(part.label) || [];
    if (!events.length) continue;
    const section = new BrassSection(part.instrumentId, {
      players: part.players,
      sampleRate,
      seed: (options.seed ?? 2026) + part.channel * 10007,
      humanize: options.humanize ?? true,
    });
    const notes = events.map((event) => ({
      midi: event.midi,
      start: event.start,
      duration: event.duration,
      velocity: event.velocity,
      articulation: event.articulation,
      mute: event.mute,
      growl: event.growl,
      flutter: event.flutter,
      bend: event.bend,
      fromMidi: event.fromMidi,
      glissandoSec: event.glissandoSec,
      vibratoDepthCents: event.vibratoDepthCents,
    }));
    buffers[part.label] = section.renderNotes(notes, {
      divisi: part.divisi,
      tailSec: 0.3,
      staggerBreathing: options.staggerBreathing ?? false,
    });
    mixer.addChannel(part.label, {
      pan: part.def.defaultPan * 0.4,
      hallSend: options.hallSend ?? 0.38,
      gainDb: options.channelGainDb ?? 0,
    });
    sectionInfo.push({
      label: part.label,
      instrument: part.instrumentId,
      players: part.players,
      notes: events.length,
    });
  }
  const mixed = mixer.mix(buffers, {
    hall: options.hall ?? true,
    compress: options.compress ?? true,
    limit: true,
    normalize: options.normalize ?? false,
  });
  const faded = fadeStereo(mixed.left, mixed.right, sampleRate, 0.008, 0.12);
  return {
    left: faded.left,
    right: faded.right,
    sampleRate,
    duration: faded.left.length / sampleRate,
    sections: sectionInfo,
    levels: meterLevels(faded.left, faded.right),
    summary: score.summary(),
  };
}
export function renderScoreToWav(score, options = {}) {
  const rendered = renderScore(score, options);
  const wav = encodeWav([rendered.left, rendered.right], rendered.sampleRate, {
    bitDepth: options.bitDepth ?? 16,
  });
  return { wav, ...rendered };
}
export function exportScoreBundle(score, options = {}) {
  const rendered = renderScoreToWav(score, options);
  const midi = scoreToMidi(score, { ppq: options.ppq ?? 480 });
  return {
    title: score.title,
    wav: rendered.wav,
    midi,
    duration: rendered.duration,
    sampleRate: rendered.sampleRate,
    sections: rendered.sections,
    levels: rendered.levels,
    summary: rendered.summary,
    validation: score.validate(),
  };
}
export function renderFanfare(options = {}) {
  const score = createFanfare(options);
  return exportScoreBundle(score, options);
}
export function describeOrchestra(score) {
  const summary = score.summary();
  const lines = [];
  lines.push(summary.title + " by " + summary.composer);
  lines.push(
    summary.measures + " measures, " + summary.durationSeconds.toFixed(2) + "s, " +
      summary.timeSignature.join("/") + " in " + summary.keySignature,
  );
  for (const part of summary.parts) {
    lines.push(part.label + ": " + part.instrument + " x" + part.players + ", " + part.notes + " notes");
  }
  return lines.join("\n");
}
