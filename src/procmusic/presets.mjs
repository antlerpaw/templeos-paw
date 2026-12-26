import { createRng, deriveSeed } from "./rng.mjs";
import { buildArrangement, describeArrangement, sectionTensionCurve } from "./arrangement.mjs";
import { generateProgression, progressionFromTemplate, analyzeProgression, reharmonize } from "./harmony.mjs";
import { generateMelody } from "./melody.mjs";
import { renderSong, summarizeEvents } from "./render.mjs";
import { songToMidi, GM_PROGRAMS } from "./midi.mjs";
import { rootToPc } from "./scales.mjs";
import { NOTE_NAMES } from "./theory.mjs";
export const GENRE_PRESETS = {
  chiptune: {
    bpm: 150, scaleName: "major", form: "chiptune", progression: "chiptune",
    swing: 0.5, chordStyle: "arp", bassPattern: "octave", drumGenre: "chiptune",
    melodyMethod: "markov", temperature: 0.85, sevenths: false, humanize: 0,
    programs: { melody: GM_PROGRAMS.leadSquare, chords: GM_PROGRAMS.leadSquare,
      bass: GM_PROGRAMS.leadSquare, arp: GM_PROGRAMS.musicBox },
    description: "Square-wave arpeggios, octave bass, bright major melody",
  },
  lofi: {
    bpm: 76, scaleName: "major", form: "lofi", progression: "lofi",
    swing: 0.62, chordStyle: "comping", bassPattern: "rootFifth", drumGenre: "lofi",
    melodyMethod: "stepwise", temperature: 1.1, sevenths: true, humanize: 0.012,
    programs: { melody: GM_PROGRAMS.electricPiano, chords: GM_PROGRAMS.electricPiano,
      bass: GM_PROGRAMS.bass, arp: GM_PROGRAMS.vibraphone },
    description: "Dusty swung seventh chords and laid-back melody",
  },
  techno: {
    bpm: 132, scaleName: "minor", form: "techno", progression: "techno",
    swing: 0.5, chordStyle: "stabs", bassPattern: "octave", drumGenre: "techno",
    melodyMethod: "stepwise", temperature: 0.7, sevenths: false, humanize: 0,
    programs: { melody: GM_PROGRAMS.leadSaw, chords: GM_PROGRAMS.padPoly,
      bass: GM_PROGRAMS.synthBass, arp: GM_PROGRAMS.leadSaw },
    description: "Four-on-the-floor minor loop with stab chords",
  },
  jazz: {
    bpm: 118, scaleName: "major", form: "jazz", progression: "jazzTurnaround",
    swing: 0.64, chordStyle: "comping", bassPattern: "walking", drumGenre: "jazz",
    melodyMethod: "markov", temperature: 1.15, sevenths: true, humanize: 0.008,
    programs: { melody: GM_PROGRAMS.sax, chords: GM_PROGRAMS.acousticGrand,
      bass: GM_PROGRAMS.bass, arp: GM_PROGRAMS.vibraphone },
    description: "ii-V-I harmony, walking bass, swung ride pattern",
  },
  pop: {
    bpm: 112, scaleName: "major", form: "pop", progression: "pop",
    swing: 0.5, chordStyle: "block", bassPattern: "rootFifth", drumGenre: "house",
    melodyMethod: "phrase", temperature: 0.95, sevenths: false, humanize: 0.004,
    programs: { melody: GM_PROGRAMS.brightPiano, chords: GM_PROGRAMS.padWarm,
      bass: GM_PROGRAMS.bass, arp: GM_PROGRAMS.musicBox },
    description: "Verse-chorus pop form over I-V-vi-IV",
  },
  ambient: {
    bpm: 64, scaleName: "lydian", form: "simple", progression: "dreamy",
    swing: 0.5, chordStyle: "pad", bassPattern: "root", drumGenre: "jazz",
    melodyMethod: "stepwise", temperature: 1.2, sevenths: true, humanize: 0.015,
    programs: { melody: GM_PROGRAMS.flute, chords: GM_PROGRAMS.padWarm,
      bass: GM_PROGRAMS.bass, arp: GM_PROGRAMS.fxCrystal },
    description: "Slow lydian pads and sparse floating melody",
  },
  funk: {
    bpm: 104, scaleName: "dorian", form: "simple", progression: "funk",
    swing: 0.56, chordStyle: "stabs", bassPattern: "syncopated", drumGenre: "breakbeat",
    melodyMethod: "stepwise", temperature: 0.9, sevenths: true, humanize: 0.006,
    programs: { melody: GM_PROGRAMS.electricGuitar, chords: GM_PROGRAMS.electricPiano,
      bass: GM_PROGRAMS.bass, arp: GM_PROGRAMS.organ },
    description: "Dorian one-chord funk with syncopated bass",
  },
  epic: {
    bpm: 96, scaleName: "minor", form: "classical", progression: "epic",
    swing: 0.5, chordStyle: "block", bassPattern: "rootFifth", drumGenre: "breakbeat",
    melodyMethod: "phrase", temperature: 0.8, sevenths: false, humanize: 0.003,
    programs: { melody: GM_PROGRAMS.strings, chords: GM_PROGRAMS.strings,
      bass: GM_PROGRAMS.bass, arp: GM_PROGRAMS.harpsichord },
    description: "Minor epic progression with string blocks",
  },
};
export function presetNames() {
  return Object.keys(GENRE_PRESETS);
}
export function getPreset(name = "pop") {
  const preset = GENRE_PRESETS[name];
  if (!preset) throw new RangeError(`unknown genre preset ${name}`);
  return { name, ...preset, programs: { ...preset.programs } };
}
export function chordsForSection(rng, preset, keyRoot, section, options = {}) {
  const chordCount = Math.max(1, Math.round(section.bars / (options.barsPerChord ?? 1)));
  if (options.randomHarmony) {
    return generateProgression(rng, {
      length: chordCount, keyRoot, scaleName: preset.scaleName,
      sevenths: preset.sevenths, endOnTonic: section.type === "outro",
    });
  }
  const template = progressionFromTemplate(
    preset.progression, keyRoot, preset.scaleName, preset.sevenths);
  let chords = Array.from({ length: chordCount }, (_, i) => ({ ...template[i % template.length] }));
  if (section.type === "bridge" && preset.name === "jazz") {
    chords = reharmonize(rng, chords, "jazz");
  }
  if (section.type === "outro" && chords.length) {
    chords[chords.length - 1] = { ...template[0] };
  }
  return chords;
}
export function melodyForSection(rng, preset, keyRoot, section, chords, options = {}) {
  const notesPerBar = options.notesPerBar ?? (preset.name === "chiptune" ? 8 : 8);
  const length = section.bars * notesPerBar;
  const rootMidi = 60 + rootToPc(keyRoot);
  const adjustedRoot = rootMidi > 66 ? rootMidi - 12 : rootMidi;
  return generateMelody(rng, {
    method: preset.melodyMethod, length, rootMidi: adjustedRoot + 12,
    scaleName: preset.scaleName, temperature: preset.temperature,
    chords, notesPerChord: Math.max(1, Math.floor(length / Math.max(1, chords.length))),
    ornaments: preset.name === "jazz" && section.type === "solo",
    range: [62, 88], maxLeap: preset.name === "jazz" ? 12 : 9,
  });
}
export function generateSong(options = {}) {
  const {
    genre = "pop", seed = "templeos-paw", keyRoot = 0,
    bpm = null, form = null, scaleBars = 1, title = null,
  } = options;
  const preset = getPreset(genre);
  const rng = createRng(deriveSeed(seed, genre, keyRoot));
  const sections = buildArrangement(form ?? preset.form, { scaleBars });
  const sectionsData = sections.map((section) => {
    const sectionRng = rng.fork(section.type + section.index);
    const chords = chordsForSection(sectionRng, preset, keyRoot, section, options);
    const melody = melodyForSection(sectionRng, preset, keyRoot, section, chords, options);
    return { section, chords, melody };
  });
  const events = renderSong(sectionsData, rng, {
    genre: preset.drumGenre, swing: preset.swing,
    chordStyle: preset.chordStyle, bassPattern: preset.bassPattern,
    humanize: preset.humanize,
  });
  const allChords = sectionsData.flatMap((data) => data.chords);
  const song = {
    title: title ?? `${genre} seed ${seed}`,
    genre, seed, keyRoot: rootToPc(keyRoot),
    keyName: NOTE_NAMES[rootToPc(keyRoot)],
    scaleName: preset.scaleName,
    bpm: bpm ?? preset.bpm,
    timeSignature: [4, 4],
    swing: preset.swing,
    sections, sectionsData, events,
    chords: allChords,
    programs: preset.programs,
    arrangement: describeArrangement(sections),
    harmony: analyzeProgression(allChords),
    tensionCurve: sectionTensionCurve(sections),
    summary: summarizeEvents(events, bpm ?? preset.bpm),
  };
  return song;
}
export function generateSongMidi(options = {}) {
  const song = generateSong(options);
  return { song, midi: songToMidi(song) };
}
export function generateLoop(options = {}) {
  return generateSong({ ...options, form: ["verse", "chorus"], scaleBars: 0.5 });
}
export function compareGenres(seed = "templeos-paw", keyRoot = 0) {
  return presetNames().map((genre) => {
    const song = generateSong({ genre, seed, keyRoot, scaleBars: 0.5 });
    return {
      genre, bpm: song.bpm, scaleName: song.scaleName,
      events: song.events.length, bars: song.arrangement.totalBars,
      durationSeconds: song.summary.durationSeconds,
      chords: [...new Set(song.chords.map((chord) => chord.symbol))],
    };
  });
}
export function mutateSong(song, rng, options = {}) {
  const genre = options.genre ?? song.genre;
  return generateSong({
    genre, seed: deriveSeed(song.seed, "mutate", rng.nextUint32()),
    keyRoot: options.keyRoot ?? song.keyRoot,
    bpm: options.bpm ?? song.bpm,
  });
}
export function songFingerprint(song) {
  const text = song.events.map((event) =>
    `${event.start.toFixed(3)}:${event.pitch}:${event.duration.toFixed(3)}:${event.track}`).join("|");
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
export function describeSong(song) {
  return [
    `${song.title} (${song.genre})`,
    `key ${song.keyName} ${song.scaleName}, ${song.bpm} bpm, swing ${song.swing}`,
    `form ${song.arrangement.form}`,
    `${song.arrangement.totalBars} bars, ${song.events.length} events, ` +
      `${song.summary.durationSeconds.toFixed(1)}s`,
    `chords ${[...new Set(song.chords.map((c) => c.symbol))].join(" ")}`,
    `fingerprint ${songFingerprint(song)}`,
  ].join("\n");
}
export function presetForMood(mood) {
  const map = {
    happy: "chiptune", chill: "lofi", dance: "techno", smooth: "jazz",
    dreamy: "ambient", groovy: "funk", dramatic: "epic", catchy: "pop",
  };
  return map[mood] ?? "pop";
}
export function randomPreset(rng) {
  return getPreset(rng.pick(presetNames()));
}
