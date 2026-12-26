import test from "node:test";
import assert from "node:assert/strict";
import {
  Arpeggiator, AutomationLane, BiquadFilter, CommandStack, DelayEffect, LFO,
  META, Mixer, PianoRoll, Project, ReverbEffect, SongArrangement, StepPattern,
  TempoMap, TimeSignatureMap, buildChord, createDemoProject, decodeVLQ,
  decodeWav, detectChord, diatonicChords, encodeVLQ, encodeWav, euclideanRhythm,
  eventsToNotes, exportProjectMidi, exportProjectWav, foldToScale,
  generateDrumPattern, importMidiToProject, invertChord, makeTempoEvent,
  makeTimeSignatureEvent, noteName, notesToEvents, parseNoteName, parseSMF,
  renderNotes, renderProject, snapPitchToScale, writeSMF,
} from "../src/daw2/index.mjs";

test("VLQ encode/decode roundtrip incl. boundaries", () => {
  for (const value of [0, 1, 127, 128, 255, 8192, 0x0fffffff]) {
    const encoded = encodeVLQ(value);
    const decoded = decodeVLQ(encoded, 0);
    assert.equal(decoded.value, value);
    assert.equal(decoded.bytesRead, encoded.length);
  }
  assert.deepEqual([...encodeVLQ(128)], [0x81, 0x00]);
  assert.throws(() => encodeVLQ(-1), RangeError);
});

test("SMF write/parse roundtrip with meta, sysex and running status", () => {
  const notes = [
    { pitch: 60, start: 0, duration: 480, velocity: 100, channel: 0 },
    { pitch: 64, start: 0, duration: 480, velocity: 90, channel: 0 },
    { pitch: 67, start: 480, duration: 240, velocity: 80, channel: 0 },
  ];
  const bytes = writeSMF({
    format: 1, ppq: 480,
    tracks: [
      { name: "conductor", events: [makeTempoEvent(0, 128), makeTimeSignatureEvent(0, 3, 4)] },
      {
        name: "keys",
        events: [
          { tick: 0, type: "sysex", data: new Uint8Array([0x7e, 0x7f, 0x09, 0x01, 0xf7]) },
          { tick: 0, type: "programChange", channel: 0, program: 4 },
          ...notesToEvents(notes),
          { tick: 720, type: "meta", metaType: META.MARKER, text: "end-ish" },
        ],
      },
    ],
  });
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), "MThd");
  const parsed = parseSMF(bytes);
  assert.equal(parsed.format, 1);
  assert.equal(parsed.ppq, 480);
  assert.equal(parsed.tracks[1].name, "keys");
  const tempo = parsed.tracks[0].events.find((e) => e.metaType === META.SET_TEMPO);
  assert.ok(Math.abs(tempo.bpm - 128) < 0.01);
  const sig = parsed.tracks[0].events.find((e) => e.metaType === META.TIME_SIGNATURE);
  assert.equal(sig.numerator, 3);
  assert.equal(sig.denominator, 4);
  const sysex = parsed.tracks[1].events.find((e) => e.type === "sysex");
  assert.deepEqual([...sysex.data], [0x7e, 0x7f, 0x09, 0x01, 0xf7]);
  const restored = eventsToNotes(parsed.tracks[1].events);
  assert.equal(restored.length, 3);
  assert.deepEqual(restored.map((n) => n.pitch), [60, 64, 67]);
  assert.equal(restored[2].duration, 240);
});

test("SMF parser handles noteOn velocity 0 as noteOff and rejects garbage", () => {
  const bytes = writeSMF({
    format: 0, ppq: 96,
    tracks: [{ events: [
      { tick: 0, type: "noteOn", channel: 2, pitch: 50, velocity: 70 },
      { tick: 96, type: "noteOn", channel: 2, pitch: 50, velocity: 0 },
    ] }],
  });
  const parsed = parseSMF(bytes);
  assert.equal(parsed.tracks[0].events.filter((e) => e.type === "noteOff").length, 1);
  assert.throws(() => parseSMF(new Uint8Array([1, 2, 3, 4, 5, 6])), SyntaxError);
});

test("tempo map ticks<->seconds across a tempo change", () => {
  const map = new TempoMap({ ppq: 480, bpm: 120 });
  assert.equal(map.ticksToSeconds(480), 0.5);
  map.setTempoAt(1920, 60);
  assert.equal(map.ticksToSeconds(1920), 2);
  assert.equal(map.ticksToSeconds(2400), 3);
  assert.ok(Math.abs(map.secondsToTicks(3) - 2400) < 1e-9);
  assert.equal(map.bpmAtTick(100), 120);
  assert.equal(map.bpmAtTick(5000), 60);
  map.rampTempo(3840, 5760, 60, 120, 8);
  assert.ok(map.ticksToSeconds(5760) > map.ticksToSeconds(3840));
  const restored = TempoMap.fromJSON(map.toJSON());
  assert.ok(Math.abs(restored.ticksToSeconds(2400) - 3) < 1e-9);
});

test("time signature map bars, beats and position", () => {
  const map = new TimeSignatureMap({ ppq: 480, numerator: 4, denominator: 4 });
  assert.equal(map.ticksPerBarAt(0), 1920);
  assert.equal(map.tickAtBar(2), 3840);
  map.setAt(3840, 3, 4);
  assert.equal(map.ticksPerBarAt(3840), 1440);
  assert.equal(map.tickAtBar(3), 3840 + 1440);
  const pos = map.positionAt(3840 + 480);
  assert.equal(pos.bar, 2);
  assert.equal(pos.beat, 1);
  assert.deepEqual(map.accentPatternAt(0), [1, 0.5, 0.75, 0.5]);
});

test("piano roll CRUD, quantize, transpose, duplicate", () => {
  const roll = new PianoRoll({ ppq: 480 });
  const a = roll.addNote({ pitch: 60, start: 130, duration: 200, velocity: 90 });
  roll.addNote({ pitch: 64, start: 500, duration: 200, velocity: 80 });
  assert.equal(roll.size, 2);
  roll.quantize({ division: "1/16" });
  assert.equal(roll.getNote(a.id).start, 120);
  roll.transpose(12);
  assert.deepEqual(roll.notes.map((n) => n.pitch), [72, 76]);
  const copies = roll.duplicateNotes([a.id], { deltaTick: 1920 });
  assert.equal(copies.length, 1);
  assert.equal(roll.size, 3);
  assert.equal(roll.removeNote(copies[0].id), true);
  assert.equal(roll.notesAtTick(150).length, 1);
  assert.equal(roll.statistics().count, 2);
});

test("velocity curves, legato and staccato", () => {
  const roll = new PianoRoll({ notes: [
    { pitch: 60, start: 0, duration: 100, velocity: 40 },
    { pitch: 62, start: 480, duration: 100, velocity: 40 },
    { pitch: 64, start: 960, duration: 100, velocity: 40 },
  ] });
  roll.velocityRamp(0, 960, 30, 120, { curve: "linear" });
  assert.deepEqual(roll.notes.map((n) => n.velocity), [30, 75, 120]);
  roll.legato({ gap: 10 });
  assert.equal(roll.notes[0].duration, 470);
  assert.equal(roll.notes[1].duration, 470);
  roll.staccato({ ratio: 0.5, minDuration: 20 });
  assert.equal(roll.notes[0].duration, 235);
});

test("chord detection, inversion, build and diatonic chords", () => {
  assert.equal(detectChord([60, 64, 67]).name, "C");
  const firstInversion = detectChord([64, 67, 72]);
  assert.equal(firstInversion.name, "C/E");
  assert.equal(firstInversion.inversion, 1);
  assert.equal(detectChord([57, 60, 64]).name, "Am");
  assert.deepEqual(buildChord(60, "maj7"), [60, 64, 67, 71]);
  assert.deepEqual(invertChord([60, 64, 67], 1), [64, 67, 72]);
  const diatonic = diatonicChords(60, "major");
  assert.deepEqual(diatonic.map((c) => c.name), ["C", "Dm", "Em", "F", "G", "Am", "Bdim"]);
});

test("scale fold snaps pitches into the scale", () => {
  assert.equal(snapPitchToScale(61, 0, "major"), 60);
  assert.equal(snapPitchToScale(66, 0, "major"), 65);
  const folded = foldToScale(
    [{ pitch: 61, start: 0, duration: 10 }, { pitch: 63, start: 0, duration: 10 }],
    0, "major",
  );
  assert.deepEqual(folded.map((n) => n.pitch), [60, 62]);
  assert.equal(noteName(69), "A4");
  assert.equal(parseNoteName("C#4"), 61);
  assert.equal(parseNoteName("Bb2"), 46);
});

test("euclidean rhythm and step pattern rendering with ratchet", () => {
  const rhythm = euclideanRhythm(3, 8);
  assert.equal(rhythm.reduce((s, v) => s + v, 0), 3);
  assert.equal(rhythm[0], 1);
  assert.deepEqual(euclideanRhythm(4, 16).filter(Boolean).length, 4);
  const pattern = new StepPattern({ steps: 16, division: "1/16", ppq: 480 });
  pattern.fillEvery(36, 4, { velocity: 120 });
  pattern.setStep(42, 15, { velocity: 80, ratchet: 3 });
  const notes = pattern.toNotes();
  assert.equal(notes.filter((n) => n.pitch === 36).length, 4);
  assert.equal(notes.filter((n) => n.pitch === 42).length, 3);
  assert.equal(notes[0].start, 0);
  const restored = StepPattern.fromJSON(pattern.toJSON());
  assert.equal(restored.activeStepCount(), pattern.activeStepCount());
});

test("song arrangement places patterns and renders notes", () => {
  const song = new SongArrangement({ ppq: 480 });
  const a = new StepPattern({ name: "a", steps: 16, ppq: 480 });
  a.fillEvery(60, 4);
  const b = new StepPattern({ name: "b", steps: 16, ppq: 480 });
  b.fillEvery(65, 4);
  song.addPattern(a);
  song.addPattern(b);
  song.placeSequentially([a.id, b.id, a.id]);
  assert.equal(song.durationTicks(), 1920 * 3);
  const notes = song.toNotes();
  assert.equal(notes.length, 12);
  assert.ok(notes.some((n) => n.pitch === 65 && n.start >= 1920));
  const restored = SongArrangement.fromJSON(song.toJSON());
  assert.equal(restored.toNotes().length, 12);
  const drums = generateDrumPattern({ style: "fourFloor" });
  assert.ok(drums.toNotes().some((n) => n.pitch === 36 && n.channel === 9));
});

test("automation interpolation: linear, step, exp, smooth", () => {
  const lane = new AutomationLane({ target: "cutoff", min: 0, max: 1, defaultValue: 0.2 });
  assert.equal(lane.valueAt(0), 0.2);
  lane.addPoint(0, 0, { curve: "linear" });
  lane.addPoint(480, 1, { curve: "step" });
  lane.addPoint(960, 0.25);
  assert.equal(lane.valueAt(240), 0.5);
  assert.equal(lane.valueAt(700), 1);
  assert.equal(lane.valueAt(2000), 0.25);
  const expLane = new AutomationLane({ target: "gain", min: 0.001, max: 1 });
  expLane.addPoint(0, 0.01, { curve: "exp" });
  expLane.addPoint(100, 1);
  assert.ok(Math.abs(expLane.valueAt(50) - 0.1) < 1e-9);
  const restored = AutomationLane.fromJSON(lane.toJSON());
  assert.equal(restored.valueAt(240), 0.5);
});

test("LFO shapes and baking into a lane", () => {
  const lfo = new LFO({ shape: "sine", rateHz: 1 });
  assert.ok(Math.abs(lfo.valueAtSeconds(0.25) - 1) < 1e-9);
  assert.ok(Math.abs(lfo.valueAtSeconds(0.75) + 1) < 1e-9);
  const square = new LFO({ shape: "square", rateHz: 2 });
  assert.equal(square.valueAtSeconds(0.1), 1);
  assert.equal(square.valueAtSeconds(0.4), -1);
  const lane = new AutomationLane({ target: "pan", min: -1, max: 1 });
  lfo.bakeToLane(lane, { fromTick: 0, toTick: 1920, stepTicks: 120, bpm: 120, ppq: 480 });
  assert.ok(lane.points.length >= 16);
  assert.ok(Math.abs(lane.valueAt(480)) < 0.01);
});

test("mixer gain/pan/mute/solo, sends and metering", () => {
  const mixer = new Mixer();
  const a = mixer.addChannel({ name: "a" });
  const b = mixer.addChannel({ name: "b" });
  const bus = mixer.addBus("verb");
  a.setSend(bus.id, -6);
  const input = new Float32Array(1000).fill(0.5);
  const buffers = new Map([
    [a.id, { left: input, right: input }],
    [b.id, { left: input, right: input }],
  ]);
  let out = mixer.mixdown(buffers);
  assert.ok(out.peak > 0.5);
  assert.ok(out.buses[bus.id].left.some((v) => v !== 0));
  assert.ok(a.meterReading().left.holdPeak > 0);
  b.solo = true;
  out = mixer.mixdown(buffers);
  const soloPeak = out.peak;
  b.muted = true;
  out = mixer.mixdown(buffers);
  assert.equal(out.peak, 0);
  assert.ok(soloPeak > 0);
  const panned = mixer.addChannel({ name: "panned", pan: -1 });
  const stereo = panned.processMono(new Float32Array([1, 1]));
  assert.ok(stereo.left[0] > stereo.right[0]);
  const restored = Mixer.fromJSON(mixer.toJSON());
  assert.equal(restored.getChannel(a.id).sends.size, 1);
});

test("offline effects: delay echoes, reverb tail, filter attenuation", () => {
  const impulse = new Float32Array(64);
  impulse[0] = 1;
  const delay = new DelayEffect({ sampleRate: 1000, delaySeconds: 0.01, feedback: 0.5, mix: 0.5, damping: 0 });
  const delayed = delay.processMono(impulse);
  assert.ok(delayed instanceof Float32Array);
  assert.ok(delayed[10] > 0.4);
  assert.ok(delayed[20] > 0.1 && delayed[20] < delayed[10]);
  const reverb = new ReverbEffect({ sampleRate: 22050, roomSize: 0.6, mix: 0.4 });
  const wet = reverb.processMono(impulse);
  assert.ok(wet.length > impulse.length);
  assert.ok(wet.slice(1000).some((v) => Math.abs(v) > 0.0001));
  const filter = new BiquadFilter({ type: "lowpass", frequency: 500, sampleRate: 44100 });
  assert.ok(filter.magnitudeAt(100) > filter.magnitudeAt(10000));
});

test("renderNotes produces stereo Float32Array audio", () => {
  const tempo = new TempoMap({ ppq: 480, bpm: 120 });
  const rendered = renderNotes(
    [{ pitch: 69, start: 0, duration: 480, velocity: 110 }],
    tempo,
    { sampleRate: 22050, waveform: "sine" },
  );
  assert.ok(rendered.left instanceof Float32Array);
  assert.ok(rendered.left.some((v) => Math.abs(v) > 0.05));
  assert.ok(Math.abs(rendered.left[100] - rendered.right[100]) < 1e-6);
});

test("arpeggiator modes, octaves and progression", () => {
  const upDown = new Arpeggiator({ mode: "upDown", division: "1/16", ppq: 480 });
  const notes = upDown.generate([60, 64, 67], { steps: 6 });
  assert.deepEqual(notes.map((n) => n.pitch), [60, 64, 67, 64, 60, 64]);
  assert.equal(notes[1].start, 120);
  const wide = new Arpeggiator({ mode: "up", octaves: 2 });
  assert.deepEqual(wide.generate([60, 64], { steps: 4 }).map((n) => n.pitch), [60, 64, 72, 76]);
  const randomA = new Arpeggiator({ mode: "random", seed: 5 }).generate([60, 64, 67], { steps: 16 });
  const randomB = new Arpeggiator({ mode: "random", seed: 5 }).generate([60, 64, 67], { steps: 16 });
  assert.deepEqual(randomA.map((n) => n.pitch), randomB.map((n) => n.pitch));
  const progression = upDown.generateProgression(
    [{ root: 60, type: "maj" }, { root: 57, type: "min" }],
    { stepsPerChord: 8 },
  );
  assert.equal(progression.length, 16);
});

test("undo/redo command stack with transactions", () => {
  const stack = new CommandStack();
  let value = 0;
  stack.do("inc", () => { value += 1; }, () => { value -= 1; });
  stack.do("inc", () => { value += 1; }, () => { value -= 1; });
  assert.equal(value, 2);
  assert.equal(stack.undo(), "inc");
  assert.equal(value, 1);
  assert.equal(stack.redo(), "inc");
  assert.equal(value, 2);
  stack.transact("double inc", () => {
    stack.do("inc", () => { value += 1; }, () => { value -= 1; });
    stack.do("inc", () => { value += 1; }, () => { value -= 1; });
  });
  assert.equal(value, 4);
  stack.undo();
  assert.equal(value, 2);
  assert.equal(stack.canRedo, true);
});

test("project JSON serialize/deserialize and undoable edit", () => {
  const project = createDemoProject();
  const stats = project.statistics();
  assert.equal(stats.trackCount, 3);
  assert.ok(stats.noteCount > 50);
  assert.equal(project.validate().valid, true);
  const restored = Project.deserialize(project.serialize());
  assert.equal(restored.statistics().noteCount, stats.noteCount);
  assert.equal(restored.markers.length, 2);
  assert.equal(restored.tempoMap.bpmAtTick(0), 112);
  const before = project.tracks.length;
  project.edit("add track", (p) => p.addTrack({ name: "extra" }));
  assert.equal(project.tracks.length, before + 1);
  project.undo();
  assert.equal(project.tracks.length, before);
  project.redo();
  assert.equal(project.tracks.length, before + 1);
});

test("export MIDI and import it back preserving notes", () => {
  const project = createDemoProject();
  const bytes = exportProjectMidi(project);
  const parsed = parseSMF(bytes);
  assert.equal(parsed.tracks.length, 4);
  const imported = importMidiToProject(bytes);
  assert.equal(imported.tracks.length, 3);
  assert.equal(imported.allNotes().length, project.allNotes().length);
  assert.ok(Math.abs(imported.tempoMap.bpmAtTick(0) - 112) < 0.01);
});

test("WAV encode/decode roundtrip at 16 and 24 bit", () => {
  const left = new Float32Array([0, 0.5, -0.5, 1, -1]);
  const right = new Float32Array([0.25, -0.25, 0.75, -0.75, 0]);
  for (const bitDepth of [16, 24]) {
    const decoded = decodeWav(encodeWav({ left, right, sampleRate: 48000, bitDepth }));
    assert.equal(decoded.sampleRate, 48000);
    assert.equal(decoded.channels, 2);
    assert.equal(decoded.frames, 5);
    assert.ok(Math.abs(decoded.left[1] - 0.5) < 0.001);
    assert.ok(Math.abs(decoded.right[2] - 0.75) < 0.001);
  }
});

test("render project to audio and export WAV bytes", () => {
  const project = createDemoProject();
  const rendered = renderProject(project, { sampleRate: 22050 });
  assert.ok(rendered.left instanceof Float32Array);
  assert.ok(rendered.peak > 0.1 && rendered.peak <= 1);
  assert.ok(rendered.durationSeconds > 5);
  const wav = exportProjectWav(project, { sampleRate: 22050 });
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), "RIFF");
  const decoded = decodeWav(wav);
  assert.equal(decoded.channels, 2);
  assert.ok(decoded.frames > 100000);
});
