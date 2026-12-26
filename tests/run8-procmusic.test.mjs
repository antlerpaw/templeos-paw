import test from "node:test";
import assert from "node:assert/strict";
import {
  createRng, hashSeed, parseNoteName, midiToName, midiToFrequency,
  scalePitchClasses, quantizeToScale, degreeToMidi, modeOf, parentMajor,
  buildChord, chordSymbol, identifyChord, diatonicChords, chordFromRoman,
  voiceLeadingCost, bestVoicing, voiceLeadProgression, optimizeProgression,
  findParallelPerfects, checkVoiceLeading,
  generateProgression, progressionFromTemplate, detectCadence, analyzeProgression,
  MarkovChain, generateMarkovMelody, trainMelodyMarkov, melodyStats,
  euclidean, polyrhythm, swingTime, applySwing, drumEvents, syncopationScore,
  checkTwoVoices, checkVoiceLeadingFull, speciesCounterpoint,
  buildArrangement, tensionCurve, tensionAt, sectionAtBeat, describeArrangement,
  encodeVlq, decodeVlq, writeMidi, eventsToTrack, parseMidiHeader, parseMidi,
  songToMidi, midiToNoteEvents, validateMidi,
  renderChords, renderMelody, renderSong, summarizeEvents,
  generateSong, generateSongMidi, songFingerprint, presetNames, getPreset, compose,
} from "../src/procmusic/index.mjs";

test("seeded rng is deterministic and bounded", () => {
  const a = createRng("paw");
  const b = createRng("paw");
  assert.deepEqual(
    Array.from({ length: 20 }, () => a.next()),
    Array.from({ length: 20 }, () => b.next()));
  assert.notEqual(createRng("paw").next(), createRng("other").next());
  const rng = createRng(42);
  for (let i = 0; i < 100; i++) {
    const value = rng.int(2, 5);
    assert.ok(value >= 2 && value <= 5);
  }
  assert.equal(hashSeed("x"), hashSeed("x"));
});

test("note names, parsing and frequency", () => {
  assert.equal(parseNoteName("C4"), 60);
  assert.equal(parseNoteName("A4"), 69);
  assert.equal(parseNoteName("Bb3"), 58);
  assert.equal(midiToName(60), "C4");
  assert.ok(Math.abs(midiToFrequency(69) - 440) < 1e-9);
  assert.throws(() => parseNoteName("H2"));
});

test("scales and modes", () => {
  assert.deepEqual(scalePitchClasses(0, "major"), [0, 2, 4, 5, 7, 9, 11]);
  assert.deepEqual(scalePitchClasses(9, "minor"), [9, 11, 0, 2, 4, 5, 7]);
  assert.equal(degreeToMidi(60, 7, "major"), 72);
  assert.equal(quantizeToScale(61, 0, "major"), 60);
  assert.equal(modeOf(0, 1).mode, "dorian");
  assert.equal(modeOf(0, 1).rootPc, 2);
  assert.equal(parentMajor(2, "dorian"), 0);
});

test("chords build, symbol, identify, inversions", () => {
  assert.deepEqual(buildChord(60, "major"), [60, 64, 67]);
  assert.deepEqual(buildChord(60, "minor7"), [60, 63, 67, 70]);
  assert.deepEqual(buildChord(60, "major", { inversion: 1 }), [64, 67, 72]);
  assert.equal(chordSymbol(2, "minor7"), "Dm7");
  assert.equal(identifyChord([60, 64, 67]).symbol, "C");
  assert.equal(identifyChord([62, 65, 69, 72]).quality, "minor7");
});

test("diatonic chords and roman numerals", () => {
  const chords = diatonicChords(0, "major", true);
  assert.deepEqual(chords.map((c) => c.symbol),
    ["Cmaj7", "Dm7", "Em7", "Fmaj7", "G7", "Am7", "Bm7b5"]);
  assert.equal(chordFromRoman(0, "major", "V7").symbol, "G7");
  assert.equal(chordFromRoman(0, "major", "ii7").symbol, "Dm7");
});

test("voice leading prefers small movement and avoids parallels", () => {
  const previous = [60, 64, 67];
  const near = bestVoicing(previous, 65, "major", { low: 48, high: 76 });
  assert.ok(voiceLeadingCost(previous, near) < voiceLeadingCost(previous, [53, 57, 60]));
  assert.equal(findParallelPerfects([60, 67], [62, 69]).length, 1);
  assert.equal(findParallelPerfects([60, 67], [59, 67]).length, 0);
});

test("voice-led progression has no parallel perfects in pop loop", () => {
  const chords = progressionFromTemplate("jazz251", 0, "major", true);
  const voiced = voiceLeadProgression(chords);
  const report = checkVoiceLeading(voiced);
  assert.equal(report.parallels.length, 0);
  assert.ok(voiced.every((chord) => chord.notes.length >= 3));
  const optimized = optimizeProgression(
    progressionFromTemplate("pop", 0, "major", false));
  assert.equal(optimized.length, 4);
  assert.ok(optimized.every((chord) => chord.notes.length === 3));
});

test("functional harmony progression ends on tonic with cadence", () => {
  const chords = generateProgression(createRng("harmony"), { length: 8, sevenths: true });
  assert.equal(chords.length, 8);
  assert.equal(chords[chords.length - 1].degree, 0);
  assert.ok(["perfectAuthentic", "plagal"].includes(detectCadence(chords)));
  const analysis = analyzeProgression(chords);
  assert.equal(analysis.length, 8);
  assert.ok(analysis.averageTension >= 0 && analysis.averageTension <= 1);
});

test("progression templates for genres", () => {
  assert.deepEqual(progressionFromTemplate("pop", 0).map((c) => c.symbol),
    ["C", "G", "Am", "F"]);
  assert.deepEqual(progressionFromTemplate("jazz251", 0, "major", true).map((c) => c.symbol),
    ["Dm7", "G7", "Cmaj7"]);
  assert.deepEqual(progressionFromTemplate("andalusian", 9, "minor").map((c) => c.symbol),
    ["Am", "G", "F", "E"]);
});

test("markov chain training and generation determinism", () => {
  const chain = new MarkovChain(1).train([0, 2, 4, 2, 0, 2, 4]);
  const a = chain.generate(createRng("m"), 12, [0]);
  const b = chain.generate(createRng("m"), 12, [0]);
  assert.deepEqual(a, b);
  assert.equal(a.length, 12);
  assert.ok(trainMelodyMarkov(2).size().states > 5);
});

test("markov melody stays in scale and ends on tonic", () => {
  const notes = generateMarkovMelody(createRng("melody"), { length: 24, rootMidi: 60 });
  assert.equal(notes.length, 24);
  assert.equal(notes[notes.length - 1] % 12, 0);
  for (const note of notes) assert.ok([0, 2, 4, 5, 7, 9, 11].includes(note % 12));
  assert.ok(melodyStats(notes).uniquePitches > 2);
});

test("euclidean rhythms distribute pulses evenly", () => {
  assert.deepEqual(euclidean(3, 8), [1, 0, 0, 1, 0, 0, 1, 0]);
  assert.equal(euclidean(5, 16).filter(Boolean).length, 5);
  assert.equal(euclidean(0, 8).filter(Boolean).length, 0);
  assert.equal(euclidean(8, 8).filter(Boolean).length, 8);
  assert.throws(() => euclidean(9, 8));
});

test("polyrhythm cycle is lcm and swing delays offbeats", () => {
  const poly = polyrhythm([
    { name: "a", pulses: 3, steps: 8 },
    { name: "b", pulses: 2, steps: 6 },
  ]);
  assert.equal(poly.cycle, 24);
  assert.ok(poly.events.length > 0);
  assert.ok(swingTime(0.5, 0.66, 0.5) > 0.5);
  assert.equal(swingTime(0, 0.66, 0.5), 0);
  const swung = applySwing([{ start: 0.5, duration: 0.4, pitch: 60 }], 0.66);
  assert.ok(swung[0].start > 0.5);
});

test("drum events use channel 9 and genre patterns", () => {
  const events = drumEvents("techno", 2);
  assert.ok(events.length > 20);
  assert.ok(events.every((event) => event.channel === 9));
  assert.ok(events.some((event) => event.track === "kick" && event.start === 0));
  assert.ok(syncopationScore([0, 1, 0, 1]) > syncopationScore([1, 0, 1, 0]));
});

test("counterpoint checker flags parallel fifths", () => {
  const bad = checkTwoVoices([48, 50, 52], [55, 57, 59]);
  assert.ok(bad.errors.some((v) => v.rule === "parallel-fifths"));
  assert.equal(bad.ok, false);
  const good = checkTwoVoices([48, 50, 52, 53], [64, 62, 60, 65]);
  assert.ok(good.score > bad.score);
});

test("species counterpoint and full voice check", () => {
  const cantus = [60, 62, 64, 65, 64, 62, 60];
  const counter = speciesCounterpoint(cantus);
  assert.equal(counter.length, cantus.length);
  const voiced = voiceLeadProgression(progressionFromTemplate("jazz251", 0, "major", true));
  const report = checkVoiceLeadingFull(voiced, { keyRootPc: 0 });
  assert.equal(typeof report.score, "number");
  assert.ok(report.score >= 0 && report.score <= 100);
});

test("arrangement sections and tension curve", () => {
  const sections = buildArrangement("pop");
  assert.equal(sections[0].type, "intro");
  assert.ok(sections.some((section) => section.type === "chorus"));
  assert.equal(sectionAtBeat(sections, 0).type, "intro");
  const description = describeArrangement(sections);
  assert.ok(description.totalBars > 30);
  assert.equal(tensionAt(0), 0);
  assert.ok(tensionAt(0.5) > 0.99);
  const curve = tensionCurve(17);
  assert.equal(curve.length, 17);
  assert.ok(curve[8] > curve[0]);
});

test("VLQ encoding round-trips", () => {
  for (const value of [0, 1, 127, 128, 480, 8192, 100000]) {
    const encoded = encodeVlq(value);
    assert.equal(decodeVlq(new Uint8Array(encoded)).value, value);
  }
  assert.deepEqual(encodeVlq(128), [0x81, 0x00]);
});

test("MIDI writer produces valid SMF header and tracks", () => {
  const track = eventsToTrack(
    [{ start: 0, duration: 1, pitch: 60, velocity: 90, channel: 0 },
     { start: 1, duration: 1, pitch: 64, velocity: 90, channel: 0 }],
    { name: "melody", program: 0 });
  const midi = writeMidi([track], { bpm: 120 });
  assert.equal(String.fromCharCode(...midi.slice(0, 4)), "MThd");
  const header = parseMidiHeader(midi);
  assert.equal(header.format, 1);
  assert.equal(header.trackCount, 2);
  assert.equal(header.ticksPerBeat, 480);
  const parsed = parseMidi(midi);
  assert.equal(parsed.tracks.length, 2);
  assert.equal(validateMidi(midi).ok, true);
  assert.equal(midiToNoteEvents(midi).length, 2);
});

test("render chords, melody and song events", () => {
  const chords = progressionFromTemplate("pop", 0);
  const chordEvents = renderChords(chords, { beatsPerChord: 4 });
  assert.ok(chordEvents.length >= 12);
  const melodyEvents = renderMelody([60, null, 64, 67], { stepBeats: 0.5 });
  assert.equal(melodyEvents.length, 3);
  assert.equal(melodyEvents[1].start, 1);
  assert.ok(summarizeEvents(chordEvents).durationBeats > 15.5);
});

test("genre presets exist with distinct parameters", () => {
  for (const genre of ["chiptune", "lofi", "techno", "jazz"]) {
    assert.ok(presetNames().includes(genre));
    const preset = getPreset(genre);
    assert.ok(preset.bpm > 50 && preset.bpm < 180);
    assert.ok(preset.description.length > 5);
  }
  assert.ok(getPreset("chiptune").bpm > getPreset("lofi").bpm);
  assert.ok(getPreset("jazz").swing > getPreset("techno").swing);
});

test("generateSong is seeded-deterministic per genre", () => {
  for (const genre of ["chiptune", "lofi", "techno", "jazz"]) {
    const a = generateSong({ genre, seed: "deterministic" });
    const b = generateSong({ genre, seed: "deterministic" });
    assert.equal(songFingerprint(a), songFingerprint(b));
    assert.deepEqual(a.events, b.events);
    assert.ok(a.events.length > 300);
    assert.ok(a.sections.some((section) => section.type === "intro"));
  }
  const different = generateSong({ genre: "jazz", seed: "another-seed" });
  const original = generateSong({ genre: "jazz", seed: "deterministic" });
  assert.notEqual(songFingerprint(different), songFingerprint(original));
});

test("song MIDI round-trips note count closely", () => {
  const { song, midi } = generateSongMidi({ genre: "chiptune", seed: "midi-test" });
  const validation = validateMidi(midi);
  assert.equal(validation.ok, true);
  assert.ok(validation.trackCount >= 4);
  const notes = midiToNoteEvents(midi);
  assert.ok(notes.length >= song.events.length * 0.95);
  assert.ok(notes.every((note) => note.pitch >= 0 && note.pitch <= 127));
});

test("compose returns song, events and midi together", () => {
  const result = compose({ genre: "lofi", seed: "compose", keyRoot: 5 });
  assert.equal(result.song.keyName, "F");
  assert.equal(result.events, result.song.events);
  assert.equal(validateMidi(result.midi).ok, true);
  assert.ok(result.song.tensionCurve.length > 10);
  assert.ok(result.song.summary.durationSeconds > 30);
});

test("events are sorted, in range, with sane velocities", () => {
  const song = generateSong({ genre: "techno", seed: "ranges" });
  for (let i = 1; i < song.events.length; i++) {
    assert.ok(song.events[i].start >= song.events[i - 1].start - 0.05);
  }
  for (const event of song.events) {
    assert.ok(event.pitch >= 0 && event.pitch <= 127);
    assert.ok(event.velocity >= 1 && event.velocity <= 127);
    assert.ok(event.duration > 0);
    assert.ok(event.start >= -0.05);
  }
});
