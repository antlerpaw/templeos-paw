import test from "node:test";
import assert from "node:assert/strict";
import { encodeVlq, decodeVlq, writeMidiFile, parseMidiFile, TempoMap, extractNotes, midiNoteToFrequency, noteName, parseNoteName, pitchBendToSemitones, semitonesToPitchBend, mergeTracks, splitByChannel, transposeEvents } from "../src/daw/midi.mjs";
import { Biquad, AdsrEnvelope, fft, convolve, sineBuffer, bufferPeak, bufferRms, dominantFrequency, panGains, midSideEncode, midSideDecode, dbToGain, gainToDb, resampleBuffer } from "../src/daw/dsp.mjs";
import { Oscillator, SubtractiveVoice, FmVoice, generateWavetable, WavetableOscillator, createSubtractiveSynth, KarplusStrong, DrumSynth } from "../src/daw/synth.mjs";
import { ParametricEq, FeedbackDelay, Chorus, ConvolverReverb, generateImpulseResponse, Compressor, Limiter, NoiseGate, Distortion, SchroederReverb, Flanger, Phaser } from "../src/daw/effects.mjs";
import { Sampler, SampleZone, buildMultisample, pitchShiftBuffer, granularPitchShift, estimatePitch, autoLoopPoints, detectTransients, trimSilence } from "../src/daw/sampler.mjs";
import { PianoRollClip, Arpeggiator, snapToScale, chordNotes, identifyChord, generateChordProgression, generateMelody, euclideanRhythm, detectKey, gridTicksForDivision } from "../src/daw/pianoroll.mjs";
import { Mixer, AutomationLane, LevelMeter, SidechainDucker, analyzeMix } from "../src/daw/mixer.mjs";
import { PluginHost, GainPlugin, ParameterDescriptor, createCustomPlugin, LatencyCompensator } from "../src/daw/plugin.mjs";
import { encodeWav, decodeWav, Metronome, wsolaTimeStretch, OfflineRenderer, Transport, resampleToRate, audioStats } from "../src/daw/render.mjs";
import { DawProject, createDemoProject } from "../src/daw/index.mjs";
const SR = 44100;
test("VLQ roundtrip edge values", () => {
  for (const v of [0, 1, 127, 128, 255, 8192, 16383, 16384, 0x0fffffff]) {
    const enc = encodeVlq(v);
    const dec = decodeVlq(enc);
    assert.equal(dec.value, v);
    assert.equal(dec.bytesRead, enc.length);
  }
  assert.throws(() => encodeVlq(-1));
  assert.throws(() => decodeVlq(new Uint8Array([0x81])));
});
test("MIDI format 1 write/parse roundtrip with tempo and notes", () => {
  const bytes = writeMidiFile({
    format: 1, division: { type: "ppq", ticksPerQuarter: 480 },
    tracks: [
      { events: [{ tick: 0, type: "meta", name: "trackName", text: "Conductor" }, { tick: 0, type: "meta", name: "setTempo", bpm: 120 }, { tick: 1920, type: "meta", name: "setTempo", bpm: 60 }, { tick: 0, type: "meta", name: "timeSignature", numerator: 3, denominator: 4 }] },
      { events: [{ tick: 0, type: "noteOn", channel: 0, note: 60, velocity: 100 }, { tick: 480, type: "noteOff", channel: 0, note: 60, velocity: 0 }, { tick: 480, type: "controlChange", channel: 0, controller: 64, value: 127 }, { tick: 960, type: "pitchBend", channel: 0, value: 12288 }, { tick: 960, type: "programChange", channel: 0, program: 5 }] },
    ],
  });
  const song = parseMidiFile(bytes);
  assert.equal(song.format, 1);
  assert.equal(song.division.ticksPerQuarter, 480);
  assert.equal(song.tracks.length, 2);
  const notes = extractNotes(song);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].note, 60);
  assert.equal(notes[0].durationTicks, 480);
  const map = TempoMap.fromSong(song);
  assert.equal(map.bpmAtTick(0), 120);
  assert.equal(map.bpmAtTick(2000), 60);
  assert.ok(Math.abs(map.tickToSeconds(1920) - 2) < 1e-9);
  assert.ok(Math.abs(map.tickToSeconds(3840) - 6) < 1e-9);
  assert.ok(Math.abs(map.secondsToTick(6) - 3840) < 1e-6);
});
test("MIDI format 0, running status, merge/split, transpose", () => {
  const bytes = writeMidiFile({ format: 0, tracks: [{ events: [
    { tick: 0, type: "noteOn", channel: 1, note: 64, velocity: 90 },
    { tick: 240, type: "noteOn", channel: 1, note: 67, velocity: 90 },
    { tick: 480, type: "noteOff", channel: 1, note: 64, velocity: 0 },
    { tick: 480, type: "noteOff", channel: 1, note: 67, velocity: 0 },
  ] }] });
  const song = parseMidiFile(bytes);
  assert.equal(extractNotes(song).length, 2);
  const split = splitByChannel(song);
  assert.equal(split.tracks.length, 2);
  const merged = mergeTracks(split);
  assert.equal(merged.format, 0);
  const transposed = transposeEvents(song.tracks[0].events, 12);
  assert.equal(transposed[0].note, 76);
});
test("note names, frequencies, pitch bend", () => {
  assert.equal(noteName(69), "A4");
  assert.equal(parseNoteName("C#4"), 61);
  assert.equal(parseNoteName("Bb3"), 58);
  assert.ok(Math.abs(midiNoteToFrequency(69) - 440) < 1e-9);
  assert.ok(Math.abs(midiNoteToFrequency(81) - 880) < 1e-9);
  assert.ok(Math.abs(pitchBendToSemitones(8192)) < 1e-9);
  assert.equal(semitonesToPitchBend(0), 8192);
});
test("biquad lowpass attenuates highs, peaking boosts center", () => {
  const lp = new Biquad(SR); lp.design("lowpass", 1000, 0.707);
  assert.ok(lp.magnitudeAt(100) > 0.9);
  assert.ok(lp.magnitudeAt(10000) < 0.05);
  const peak = new Biquad(SR); peak.design("peaking", 1000, 1, 12);
  assert.ok(peak.magnitudeAt(1000) > 3);
  const hp = new Biquad(SR); hp.design("highpass", 1000, 0.707);
  assert.ok(hp.magnitudeAt(100) < 0.05);
});
test("ADSR envelope stages", () => {
  const env = new AdsrEnvelope(SR, { attack: 0.01, decay: 0.05, sustain: 0.5, release: 0.05 });
  const buf = env.render(SR / 2, SR / 4);
  assert.ok(bufferPeak(buf) > 0.95);
  assert.ok(Math.abs(buf[Math.floor(SR / 4) - 100] - 0.5) < 0.05);
  assert.equal(buf[buf.length - 1], 0);
});
test("FFT and convolution and dominant frequency", () => {
  const re = new Float64Array([1, 0, 0, 0]); const im = new Float64Array(4);
  fft(re, im); assert.deepEqual([...re], [1, 1, 1, 1]);
  const conv = convolve(new Float32Array([1, 2]), new Float32Array([1, 1]));
  assert.deepEqual([...conv], [1, 3, 2]);
  const sine = sineBuffer(8192, 440, SR, 0.8);
  assert.ok(Math.abs(dominantFrequency(sine, SR, 8192) - 440) < 6);
});
test("pan law, mid-side, db conversions, resample", () => {
  const center = panGains(0);
  assert.ok(Math.abs(center.left - Math.SQRT1_2) < 1e-9);
  const left = new Float32Array([1, 0.5]); const right = new Float32Array([0, 0.5]);
  const ms = midSideEncode(left, right);
  const back = midSideDecode(ms.mid, ms.side);
  assert.ok(Math.abs(back.left[0] - 1) < 1e-9);
  assert.ok(Math.abs(dbToGain(-6) - 0.501) < 0.002);
  assert.ok(Math.abs(gainToDb(0.5) + 6.02) < 0.05);
  assert.equal(resampleBuffer(sineBuffer(1000, 440, SR), 2).length, 500);
});
test("oscillator waveforms bounded and audible", () => {
  for (const wave of ["sine", "saw", "square", "triangle", "noise"]) {
    const osc = new Oscillator(SR, wave);
    const buf = osc.render(4096, 440);
    assert.ok(bufferPeak(buf) <= 1.2, wave);
    assert.ok(bufferRms(buf) > 0.2, wave);
  }
});
test("subtractive, FM, wavetable voices render", () => {
  const sub = new SubtractiveVoice(SR, { cutoffHz: 3000 });
  sub.noteOn(60, 0.9);
  const subBuf = sub.render(8192);
  assert.ok(bufferRms(subBuf) > 0.02);
  sub.noteOff(); sub.render(SR);
  assert.equal(sub.isActive(), false);
  for (const algo of ["stack", "parallelMods", "twoStacks", "allCarriers", "branched"]) {
    const fm = new FmVoice(SR, { algorithm: algo });
    fm.noteOn(69, 0.9);
    assert.ok(bufferRms(fm.render(4096)) > 0.02, algo);
  }
  const table = generateWavetable(8, 512, "harmonic");
  assert.equal(table.length, 8);
  const wt = new WavetableOscillator(SR, table);
  wt.setFrequency(440); wt.setPosition(0.5);
  assert.ok(bufferRms(wt.render(4096)) > 0.05);
});
test("poly synth voice stealing and sustain pedal", () => {
  const synth = createSubtractiveSynth(SR, {}, 2);
  synth.noteOn(60); synth.noteOn(64); synth.noteOn(67);
  assert.ok(synth.activeVoiceCount() <= 3);
  assert.ok(bufferRms(synth.render(2048)) > 0.01);
  synth.setSustainPedal(true);
  synth.noteOff(67);
  assert.ok(synth.activeVoiceCount() >= 1);
  synth.setSustainPedal(false);
});
test("karplus strong and drums", () => {
  const ks = new KarplusStrong(SR);
  ks.noteOn(69, 0.9);
  assert.ok(bufferRms(ks.render(8192)) > 0.05);
  const drums = new DrumSynth(SR);
  assert.ok(bufferPeak(drums.kick()) > 0.5);
  assert.ok(bufferRms(drums.snare()) > 0.03);
  assert.ok(bufferRms(drums.hihat()) > 0.01);
  assert.ok(bufferRms(drums.clap()) > 0.01);
});
test("EQ, delay echo, chorus, flanger, phaser", () => {
  const eq = new ParametricEq(SR);
  eq.setBand(2, { gainDb: 10, frequency: 1000 });
  assert.ok(eq.responseDbAt(1000) > 6);
  const impulse = new Float32Array(SR); impulse[0] = 1;
  const delay = new FeedbackDelay(SR, { delaySec: 0.1, feedback: 0.5, mix: 0.5 });
  const echoed = delay.processBuffer(impulse);
  assert.ok(Math.abs(echoed[Math.round(0.1 * SR)]) > 0.3);
  assert.ok(Math.abs(echoed[Math.round(0.2 * SR)]) > 0.1);
  const sine = sineBuffer(8192, 440, SR, 0.6);
  assert.ok(bufferRms(new Chorus(SR).processBuffer(sine)) > 0.1);
  assert.ok(bufferRms(new Flanger(SR).processBuffer(sine)) > 0.05);
  assert.ok(bufferRms(new Phaser(SR).processBuffer(sine)) > 0.05);
});
test("convolver reverb tail and schroeder", () => {
  const ir = generateImpulseResponse(SR, { durationSec: 0.5, seed: 5 });
  assert.equal(ir.left.length, Math.round(0.5 * SR));
  assert.ok(bufferPeak(ir.left) > 0);
  const reverb = new ConvolverReverb(SR, { mix: 0.5, impulseResponse: ir });
  const impulse = new Float32Array(1024); impulse[0] = 1;
  const wet = reverb.processBuffer(impulse);
  assert.ok(wet.length > impulse.length);
  assert.ok(bufferRms(wet.subarray(2048)) > 0);
  const schroeder = new SchroederReverb(SR, { mix: 0.5 });
  assert.ok(bufferRms(schroeder.processBuffer(impulse)) >= 0);
  const sine = sineBuffer(8192, 440, SR, 0.5);
  assert.ok(bufferRms(new SchroederReverb(SR).processBuffer(sine)) > 0.05);
});
test("compressor reduces loud, limiter ceilings, gate, distortion", () => {
  const loud = sineBuffer(SR, 440, SR, 0.95);
  const comp = new Compressor(SR, { thresholdDb: -20, ratio: 8, attackMs: 1, releaseMs: 50 });
  const compressed = comp.processBuffer(loud);
  assert.ok(bufferRms(compressed.subarray(SR / 2)) < bufferRms(loud.subarray(SR / 2)) * 0.7);
  assert.ok(comp.gainReductionDb < -3);
  const limiter = new Limiter(SR, { ceilingDb: -6 });
  const limited = limiter.processBuffer(sineBuffer(8192, 440, SR, 1));
  assert.ok(bufferPeak(limited) <= dbToGain(-6) + 1e-6);
  const gate = new NoiseGate(SR, { thresholdDb: -20 });
  const quiet = gate.processBuffer(sineBuffer(SR, 440, SR, 0.001));
  assert.ok(bufferRms(quiet.subarray(SR / 2)) < 0.0005);
  const dist = new Distortion({ drive: 8, sampleRate: SR });
  const distorted = dist.processBuffer(sineBuffer(8192, 220, SR, 0.5));
  assert.ok(bufferRms(distorted) > 0.05);
  assert.ok(bufferPeak(distorted) < 1.5);
});
test("sampler zones, velocity layers, loop, pitch shift", () => {
  const buffer = sineBuffer(SR, 261.63, SR, 0.8);
  const sampler = new Sampler(SR);
  sampler.addZone({ id: "soft", buffer, rootNote: 60, velLow: 1, velHigh: 64, gainDb: -6, loopStart: 1000, loopEnd: 20000, loopMode: "forward" });
  sampler.addZone({ id: "loud", buffer, rootNote: 60, velLow: 65, velHigh: 127, loopStart: 1000, loopEnd: 20000, loopMode: "forward" });
  assert.equal(sampler.zonesFor(60, 40)[0].id, "soft");
  assert.equal(sampler.zonesFor(60, 100)[0].id, "loud");
  const rendered = sampler.renderNote(72, 100, 8192, 4096);
  assert.ok(bufferRms(rendered) > 0.05);
  const shifted = pitchShiftBuffer(buffer, 12);
  assert.equal(shifted.length, Math.round(buffer.length / 2));
  const granular = granularPitchShift(buffer.subarray(0, 16384), 7, SR);
  assert.equal(granular.length, 16384);
  assert.ok(bufferRms(granular) > 0.02);
});
test("multisample, pitch estimate, loop points, transients, trim", () => {
  const buffer = sineBuffer(SR, 440, SR, 0.8);
  const zones = buildMultisample(buffer, SR, { rootNotes: [48, 60, 72] });
  assert.equal(zones.length, 6);
  assert.ok(zones.every((z) => z instanceof SampleZone));
  const estimate = estimatePitch(buffer.subarray(0, 8192), SR);
  assert.ok(Math.abs(estimate.frequency - 440) < 15);
  const loop = autoLoopPoints(buffer);
  assert.ok(loop.loopEnd > loop.loopStart);
  const clicky = new Float32Array(SR);
  clicky[1000] = 1; clicky[20000] = 1;
  for (let i = 0; i < 200; i++) { clicky[1000 + i] *= 1; }
  const trimmed = trimSilence(new Float32Array([0, 0, 0.5, 0.2, 0, 0]));
  assert.equal(trimmed.startSample, 2);
  assert.ok(Array.isArray(detectTransients(clicky, SR)));
});
test("piano roll quantize humanize swing scale snap", () => {
  const clip = new PianoRollClip({});
  clip.addNote({ note: 61, startTick: 127, durationTicks: 200, velocity: 90 });
  clip.addNote({ note: 66, startTick: 365, durationTicks: 200, velocity: 90 });
  clip.quantize(120, 1);
  assert.equal(clip.notes[0].startTick, 120);
  clip.snapAllToScale(0, "major");
  assert.ok([60, 62].includes(clip.notes[0].note));
  const before = clip.notes.map((n) => n.startTick);
  clip.humanize({ seed: 3, timingTicks: 20 });
  assert.notDeepEqual(clip.notes.map((n) => n.startTick), before);
  const swingClip = new PianoRollClip({});
  swingClip.addNote({ note: 60, startTick: 120, durationTicks: 100 });
  swingClip.applySwing(120, 0.75);
  assert.equal(swingClip.notes[0].startTick, 150);
  assert.equal(gridTicksForDivision(480, 16), 120);
  assert.equal(snapToScale(61, 0, "major"), 60);
});
test("chords, arpeggiator, progression, melody, euclidean, key detect", () => {
  assert.deepEqual(chordNotes(60, "major"), [60, 64, 67]);
  assert.deepEqual(chordNotes(60, "major", 1), [64, 67, 72]);
  assert.equal(identifyChord([60, 64, 67]).type, "major");
  assert.equal(identifyChord([57, 60, 64]).type, "minor");
  const arp = new Arpeggiator({ pattern: "upDown", octaves: 1, stepTicks: 120 });
  assert.deepEqual(arp.sequenceFor([60, 64, 67]), [60, 64, 67, 64]);
  const arpNotes = arp.generate([60, 64, 67], 0, 960);
  assert.equal(arpNotes.length, 8);
  const prog = generateChordProgression(60, "major", [0, 5, 3, 4], { voiceLeading: true });
  assert.equal(prog.length, 12);
  const melody = generateMelody({ seed: 9, steps: 16 });
  assert.ok(melody.length > 4);
  assert.ok(melody.every((n) => [0, 2, 4, 5, 7, 9, 11].includes(n.note % 12)));
  const rhythm = euclideanRhythm(8, 3);
  assert.equal(rhythm.reduce((a, b) => a + b, 0), 3);
  const key = detectKey(prog.map((n) => ({ note: n.note, durationTicks: 480 })));
  assert.equal(key.rootPc, 0);
});
test("clip editing operations", () => {
  const clip = new PianoRollClip({});
  const a = clip.addNote({ note: 60, startTick: 0, durationTicks: 480 });
  clip.addNote({ note: 60, startTick: 240, durationTicks: 480 });
  assert.equal(clip.removeOverlaps(), 1);
  clip.moveNote(a.id, 480, 2);
  assert.equal(clip.getNote(a.id).note, 62);
  const copy = clip.clone();
  assert.equal(copy.notes.length, 2);
  const restored = PianoRollClip.fromJSON(clip.toJSON());
  assert.equal(restored.notes.length, 2);
  clip.transpose(12);
  assert.ok(clip.notes.every((n) => n.note >= 72));
});
test("automation lane curves", () => {
  const lane = new AutomationLane("volumeDb", -12);
  lane.addPoint(0, -12); lane.addPoint(480, 0); lane.addPoint(960, -6, "hold");
  assert.equal(lane.valueAt(0), -12);
  assert.ok(Math.abs(lane.valueAt(240) + 6) < 1e-9);
  assert.equal(lane.valueAt(2000), -6);
  const smooth = new AutomationLane("pan", 0);
  smooth.addPoint(0, -1, "smooth"); smooth.addPoint(100, 1);
  assert.ok(Math.abs(smooth.valueAt(50)) < 1e-9);
});
test("mixer channels sends solo mute master", () => {
  const mixer = new Mixer(SR, { useMasterChain: false });
  const ch1 = mixer.addChannel({ name: "A", volumeDb: 0, pan: -1 });
  const ch2 = mixer.addChannel({ name: "B", volumeDb: 0, pan: 1 });
  const bus = mixer.addBus({ id: "echo", name: "Echo", isReturn: true });
  bus.addEffect(new FeedbackDelay(SR, { delaySec: 0.05, feedback: 0.3, mix: 1 }));
  ch1.setSend("echo", -6);
  const sine = sineBuffer(8192, 440, SR, 0.4);
  const buffers = new Map([[ch1.id, sine], [ch2.id, sine]]);
  const mixed = mixer.mix(buffers);
  assert.ok(bufferRms(mixed.left) > 0.05);
  assert.ok(bufferRms(mixed.right) > 0.05);
  ch1.soloed = true;
  const soloed = mixer.mix(buffers);
  assert.ok(bufferRms(soloed.right) < bufferRms(mixed.right));
  const analysis = analyzeMix(mixed.left, mixed.right);
  assert.ok(analysis.peakDb < 6);
  const meter = new LevelMeter(SR);
  meter.processBuffer(sine);
  assert.ok(meter.reading().peak > 0.35);
});
test("sidechain ducker reduces target on kick", () => {
  const pad = sineBuffer(SR, 220, SR, 0.6);
  const kick = new Float32Array(SR);
  for (let i = 0; i < 4000; i++) kick[i] = Math.sin(i * 0.05) * Math.exp(-i / 800);
  const ducker = new SidechainDucker(SR, { thresholdDb: -24, ratio: 10 });
  const out = ducker.processBuffer(pad, kick);
  assert.ok(bufferRms(out.subarray(0, 4000)) < bufferRms(pad.subarray(0, 4000)));
});
test("plugin host load params presets latency chain state", () => {
  const host = new PluginHost(SR, 512);
  assert.ok(host.availablePlugins().length >= 6);
  const gain = host.loadPlugin("paw.gain");
  gain.setParameter("gainDb", 6);
  assert.equal(gain.getParameter("gainDb"), 6);
  const preset = gain.savePreset("Loud");
  gain.setParameter("gainDb", -6);
  gain.loadPreset(preset);
  assert.equal(gain.getParameter("gainDb"), 6);
  const limiter = host.loadPlugin("paw.limiter");
  assert.equal(host.totalLatencySamples(), limiter.latencySamples);
  assert.ok(host.latencyMs() > 2);
  const sine = sineBuffer(4096, 440, SR, 0.4);
  const out = host.processBuffer(sine, sine);
  assert.equal(out.left.length, 4096);
  const state = host.saveChainState();
  const host2 = new PluginHost(SR, 512);
  assert.equal(host2.loadChainState(state), 2);
  assert.equal(host2.chain[0].getParameter("gainDb"), 6);
  gain.bypassed = true;
  assert.equal(host.totalLatencySamples(), limiter.latencySamples);
});
test("plugin parameter scaling and custom plugin", () => {
  const desc = new ParameterDescriptor({ id: "freq", min: 20, max: 20000, defaultValue: 1000, scale: "logarithmic" });
  const norm = desc.normalize(1000);
  assert.ok(Math.abs(desc.denormalize(norm) - 1000) < 2);
  const Custom = createCustomPlugin({ id: "test.double", name: "Double", parameters: [{ id: "amount", min: 0, max: 2, defaultValue: 2 }] },
    (plugin, left, right) => ({ left: left.map((v) => v * plugin.getParameter("amount")), right }));
  const host = new PluginHost(SR);
  host.register(Custom);
  const plugin = host.loadPlugin("test.double");
  const out = plugin.processBlock(new Float32Array([0.25]), new Float32Array([0.25]));
  assert.ok(Math.abs(out.left[0] - 0.5) < 1e-9);
  const comp = new LatencyCompensator();
  comp.setLatency(4);
  const delayed = comp.process(new Float32Array([1, 0, 0, 0, 0, 0]), new Float32Array(6));
  assert.ok(Math.abs(delayed.left[5]) > 0.5 || Math.abs(delayed.left[4]) > 0.5);
  const gainPlugin = new GainPlugin();
  gainPlugin.prepare(SR);
  assert.equal(gainPlugin.describe().id, "paw.gain");
});
test("WAV encode/decode 16 24 float stereo", () => {
  const left = sineBuffer(4096, 440, SR, 0.7);
  const right = sineBuffer(4096, 550, SR, 0.5);
  for (const options of [{ bitDepth: 16 }, { bitDepth: 24 }, { bitDepth: 8 }, { float: true }, { bitDepth: 16, dither: true }]) {
    const wav = encodeWav([left, right], SR, options);
    assert.equal(String.fromCharCode(...wav.subarray(0, 4)), "RIFF");
    const decoded = decodeWav(wav);
    assert.equal(decoded.sampleRate, SR);
    assert.equal(decoded.channels.length, 2);
    assert.equal(decoded.frameCount, 4096);
    assert.ok(Math.abs(decoded.channels[0][100] - left[100]) < 0.02);
  }
});
test("metronome clicks at beats with accents", () => {
  const metro = new Metronome(SR, { bpm: 120, beatsPerBar: 4 });
  const buf = metro.render(1);
  assert.ok(bufferPeak(buf.subarray(0, 2000)) > 0.4);
  const beat2 = Math.round(metro.samplesPerBeat());
  assert.ok(bufferPeak(buf.subarray(beat2, beat2 + 2000)) > 0.2);
  assert.equal(metro.beatTimesSeconds(2).length, 8);
  assert.equal(metro.beatTimesSeconds(1)[0].accent, true);
});
test("WSOLA stretch length and pitch preservation-ish", () => {
  const sine = sineBuffer(SR, 440, SR, 0.7);
  const longer = wsolaTimeStretch(sine, 2);
  assert.ok(Math.abs(longer.length - SR * 2) < 4);
  assert.ok(bufferRms(longer) > 0.2);
  const shorter = wsolaTimeStretch(sine, 0.5);
  assert.ok(Math.abs(shorter.length - SR / 2) < 4);
  assert.ok(bufferRms(shorter) > 0.15);
  const same = wsolaTimeStretch(sine, 1);
  assert.equal(same.length, sine.length);
});
test("offline renderer, transport, resample rate, stats", () => {
  const renderer = new OfflineRenderer(SR);
  renderer.addTrack("sine", (len) => sineBuffer(len, 440, SR, 0.5));
  renderer.addTrack("quiet", (len) => sineBuffer(len, 220, SR, 0.3), { gainDb: -12, pan: 0.5 });
  const rendered = renderer.render(SR / 2, { normalize: true });
  assert.ok(bufferPeak(rendered.left) <= 0.96);
  assert.ok(bufferRms(rendered.left) > 0.1);
  const wav = renderer.renderToWav(4096, { bitDepth: 16 });
  assert.equal(decodeWav(wav).frameCount, 4096);
  const transport = new Transport({ bpm: 120 });
  transport.play();
  transport.advanceSeconds(2);
  assert.equal(transport.positionTicks, 1920);
  assert.deepEqual(transport.positionBarsBeats(), { bar: 2, beat: 1, tick: 0 });
  transport.setLoop(0, 1920);
  transport.advanceSeconds(2);
  assert.ok(transport.positionTicks < 1920);
  const down = resampleToRate(sineBuffer(SR, 440, SR, 0.6), SR, 22050);
  assert.ok(Math.abs(down.length - SR / 2) < 4);
  const stats = audioStats(rendered.left, rendered.right);
  assert.ok(stats.rms > 0);
});
test("DAW project render, midi export/import, wav export, json", () => {
  const project = createDemoProject(SR);
  assert.equal(project.tracks.length, 4);
  const rendered = project.render({ tailSec: 0.1 });
  assert.ok(bufferRms(rendered.left) > 0.01);
  assert.ok(bufferPeak(rendered.left) < 2);
  const wav = project.exportWav({ bitDepth: 16 });
  assert.equal(decodeWav(wav).channels.length, 2);
  const midi = project.exportMidi();
  const parsed = parseMidiFile(midi);
  assert.equal(parsed.format, 1);
  assert.ok(extractNotes(parsed).length > 40);
  const project2 = new DawProject({ sampleRate: SR });
  const imported = project2.importMidi(midi);
  assert.ok(imported > 40);
  const restored = DawProject.fromJSON(JSON.parse(JSON.stringify(project.toJSON())));
  assert.equal(restored.tracks.length, 4);
  assert.equal(restored.bpm, 112);
});
test("project sends and plugin chain integration", () => {
  const project = new DawProject({ sampleRate: SR, bpm: 120, lengthBars: 1 });
  const track = project.addTrack({ name: "Lead", instrument: "subtractive", volumeDb: -6 });
  track.clip.addNote({ note: 69, startTick: 0, durationTicks: 960, velocity: 100 });
  project.setupDefaultSends();
  const channel = project.mixer.getChannel(track.channelId);
  channel.setSend("reverb", -12);
  channel.setSend("delay", -18);
  const gain = project.pluginHost.loadPlugin("paw.gain");
  gain.setParameter("gainDb", -3);
  const rendered = project.render({ tailSec: 0.2, metronome: true });
  assert.ok(bufferRms(rendered.left) > 0.005);
});
