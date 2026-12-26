export * from "./rng.mjs";
export * from "./theory.mjs";
export * from "./scales.mjs";
export * from "./chords.mjs";
export * from "./voiceLeading.mjs";
export * from "./harmony.mjs";
export * from "./melody.mjs";
export * from "./rhythm.mjs";
export * from "./counterpoint.mjs";
export * from "./arrangement.mjs";
export * from "./midi.mjs";
export * from "./render.mjs";
export * from "./presets.mjs";
import { generateSong } from "./presets.mjs";
import { songToMidi } from "./midi.mjs";
export function compose(options = {}) {
  const song = generateSong(options);
  return { song, midi: songToMidi(song), events: song.events };
}
export const PROCMUSIC_VERSION = "run8-1.0.0";
export const PROCMUSIC_FEATURES = [
  "scales", "modes", "chords", "voice-leading", "functional-harmony",
  "markov-melody", "euclidean-rhythm", "polyrhythm", "swing",
  "counterpoint", "arrangement", "tension-curve", "midi-smf",
  "seeded-determinism", "genre-presets",
];
