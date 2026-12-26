import test from "node:test";
import assert from "node:assert/strict";
import { AdsrEnvelope, Lfo, ModMatrix, ModEnvelope } from "../src/daw3/envelope.mjs";
import { resampleBuffer, pitchShift, timeStretchWsola, sampleCubic, sampleSinc } from "../src/daw3/resample.mjs";
import { encodeWav, parseWav } from "../src/daw3/wav.mjs";
import { ZoneMap, SampleZone } from "../src/daw3/zones.mjs";
import { Voice, VoiceAllocator } from "../src/daw3/voice.mjs";
import { GranularEngine, granularize } from "../src/daw3/granular.mjs";
import { detectTransients, chopBuffer, slicesToZones } from "../src/daw3/slice.mjs";
import { parseSfz, sfzToZones, zonesToSfz, validateSfz } from "../src/daw3/sfz.mjs";
import { SamplerEngine, createSamplerWithPreset } from "../src/daw3/engine.mjs";
import { OfflineRenderer, measureLoudnessApprox } from "../src/daw3/render.mjs";
import { AutomationLane, Mixer } from "../src/daw3/mixer.mjs";
import { StereoDelay, ReverbLite, Chorus } from "../src/daw3/effects.mjs";
import { EditHistory, PatchHistory } from "../src/daw3/history.mjs";
import { synthTone, synthDrum, listPresets } from "../src/daw3/presets.mjs";
import { rms, peak, estimatePitchAutocorrelation, midiToFreq } from "../src/daw3/util.mjs";
import { Biquad, LadderFilter } from "../src/daw3/dsp.mjs";
import { parseMidiMessage, encodeNoteOn, MidiState } from "../src/daw3/midi.mjs";

const SR = 48000;
function sine(freq, seconds, amp = 0.8) {
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return out;
}

test("resample pitch up octave halves length and doubles freq", () => {
  const src = sine(440, 0.5);
  const up = resampleBuffer(src, 2, "cubic");
  assert.ok(Math.abs(up.length - src.length / 2) <= 2);
  const est = estimatePitchAutocorrelation(up.slice(0, 4096), SR, 100, 3000);
  assert.ok(Math.abs(est.freq - 880) < 40, `freq ${est.freq}`);
});

test("resample sinc and cubic interpolation near sine values", () => {
  const src = sine(1000, 0.1);
  for (const pos of [100.5, 500.25, 1000.75]) {
    const expected = 0.8 * Math.sin((2 * Math.PI * 1000 * pos) / SR);
    assert.ok(Math.abs(sampleCubic(src, pos) - expected) < 0.02);
    assert.ok(Math.abs(sampleSinc(src, pos) - expected) < 0.03);
  }
});

test("time-stretch WSOLA doubles duration keeping pitch", () => {
  const src = sine(330, 0.4);
  const stretched = timeStretchWsola(src, 2, { grainSize: 1024 });
  assert.ok(Math.abs(stretched.length - src.length * 2) < 10);
  assert.ok(rms(stretched) > 0.15);
  const est = estimatePitchAutocorrelation(stretched.slice(8000, 14000), SR, 100, 1000);
  assert.ok(Math.abs(est.freq - 330) < 35, `freq ${est.freq}`);
});

test("pitch shift keeps duration", () => {
  const src = sine(440, 0.4);
  const shifted = pitchShift(src, 12, { grainSize: 1024 });
  assert.equal(shifted.length, src.length);
  assert.ok(rms(shifted) > 0.05);
});

test("ADSR envelope shape attack sustain release", () => {
  const env = new AdsrEnvelope({ attack: 0.01, decay: 0.05, sustain: 0.6, release: 0.05 });
  env.trigger(1, 60);
  const during = env.render(0.3, SR, 0.2);
  assert.ok(peak(during) > 0.9);
  const sustainRegion = during.slice(Math.round(0.12 * SR), Math.round(0.18 * SR));
  assert.ok(Math.abs(rms(sustainRegion) - 0.6) < 0.08);
  assert.ok(Math.abs(during[during.length - 1]) < 0.05);
});

test("mod envelope and LFO and matrix", () => {
  const modEnv = new ModEnvelope([{ time: 0, value: 0 }, { time: 0.1, value: 1 }, { time: 0.3, value: 0 }]);
  assert.ok(Math.abs(modEnv.valueAtTime(0.05) - 0.5) < 0.05);
  const lfo = new Lfo({ rateHz: 10, waveform: "sine", depth: 1 });
  lfo.trigger();
  const rendered = lfo.render(0.2, SR);
  assert.ok(peak(rendered) > 0.9);
  const matrix = new ModMatrix([{ source: "lfo1", destination: "cutoff", amount: 0.5 }]);
  assert.equal(matrix.evaluate({ lfo1: 1 }).cutoff, 0.5);
});

test("wav roundtrip 16/24/float", () => {
  const left = sine(440, 0.1, 0.5);
  const right = sine(550, 0.1, 0.4);
  for (const opts of [{ bitsPerSample: 16 }, { bitsPerSample: 24 }, { bitsPerSample: 32, float: true }]) {
    const encoded = encodeWav([left, right], SR, opts);
    const parsed = parseWav(encoded);
    assert.equal(parsed.sampleRate, SR);
    assert.equal(parsed.channelCount, 2);
    assert.equal(parsed.frameCount, left.length);
    let maxErr = 0;
    for (let i = 0; i < left.length; i++) maxErr = Math.max(maxErr, Math.abs(parsed.channels[0][i] - left[i]));
    assert.ok(maxErr < (opts.bitsPerSample === 16 ? 0.001 : 0.0001), `err ${maxErr} ${JSON.stringify(opts)}`);
  }
});

test("wav loop metadata roundtrip", () => {
  const encoded = encodeWav([sine(220, 0.2)], SR, { bitsPerSample: 16, midiNote: 57, loop: { start: 1000, end: 8000 } });
  const parsed = parseWav(encoded);
  assert.equal(parsed.loopPoints.midiNote, 57);
  assert.equal(parsed.loopPoints.loops[0].start, 1000);
  assert.equal(parsed.loopPoints.loops[0].end, 8000);
});

test("zones velocity layers and key ranges", () => {
  const map = new ZoneMap();
  map.addZone(new SampleZone({ name: "soft", channels: [sine(440, 0.1)], rootNote: 60, keyLow: 0, keyHigh: 127, velLow: 1, velHigh: 64 }));
  map.addZone(new SampleZone({ name: "loud", channels: [sine(440, 0.1)], rootNote: 60, keyLow: 0, keyHigh: 127, velLow: 65, velHigh: 127 }));
  assert.equal(map.select(60, 30)[0].zone.name, "soft");
  assert.equal(map.select(60, 110)[0].zone.name, "loud");
});

test("round robin cycles variations", () => {
  const map = new ZoneMap();
  const base = { channels: [sine(440, 0.05)], rootNote: 60, keyLow: 60, keyHigh: 60 };
  map.buildRoundRobin(base, [{ name: "rr1" }, { name: "rr2" }, { name: "rr3" }]);
  const names = [0, 1, 2, 3].map(() => map.select(60, 100)[0].zone.name);
  assert.deepEqual(names, ["rr1", "rr2", "rr3", "rr1"]);
});

test("voice forward loop keeps playing past sample end", () => {
  const data = sine(440, 0.1);
  const zone = new SampleZone({ channels: [data], rootNote: 60, loopMode: "forward", loopStart: 1000, loopEnd: 4000, loopCrossfade: 256 });
  const voice = new Voice({ zone, note: 60, velocity: 100, sampleRate: SR, ampEnv: new AdsrEnvelope({ attack: 0.001, decay: 0.01, sustain: 1, release: 0.05 }) });
  const left = new Float32Array(SR / 2);
  const right = new Float32Array(SR / 2);
  voice.renderBlock(left.length, left, right, 0);
  assert.ok(voice.loopCount > 2, `loops ${voice.loopCount}`);
  assert.ok(rms(left) > 0.05);
});

test("voice pingpong loop reverses direction", () => {
  const zone = new SampleZone({ channels: [sine(440, 0.1)], rootNote: 60, loopMode: "pingpong", loopStart: 500, loopEnd: 3000 });
  const voice = new Voice({ zone, note: 60, velocity: 100, sampleRate: SR, ampEnv: new AdsrEnvelope({ sustain: 1, attack: 0.001, decay: 0.01 }) });
  const left = new Float32Array(20000);
  const right = new Float32Array(20000);
  voice.renderBlock(20000, left, right, 0);
  assert.ok(voice.loopCount >= 2);
  assert.ok(rms(left) > 0.03);
});

test("voice stealing picks quietest/released", () => {
  const allocator = new VoiceAllocator(2, "releasedFirst");
  const makeVoice = (note) => new Voice({
    zone: new SampleZone({ channels: [sine(440, 0.5)], rootNote: 60, loopMode: "forward", loopStart: 0, loopEnd: 20000 }),
    note, velocity: 100, sampleRate: SR,
  });
  const v1 = allocator.allocate(makeVoice(60));
  const v2 = allocator.allocate(makeVoice(62));
  v1.release();
  const v3 = allocator.allocate(makeVoice(64));
  assert.ok(v1.stolen);
  assert.ok(!v2.stolen);
  assert.ok(v3.isActive);
});

test("slice detection on synthetic drum-like signal", () => {
  const buffer = new Float32Array(SR);
  const hitTimes = [0.05, 0.3, 0.55, 0.8];
  for (const t of hitTimes) {
    const hit = synthDrum("kick", { sampleRate: SR, seconds: 0.2 });
    const start = Math.round(t * SR);
    for (let i = 0; i < hit.length && start + i < buffer.length; i++) buffer[start + i] += hit[i];
  }
  const transients = detectTransients(buffer, SR, { sensitivity: 0.7, minDistanceMs: 80 });
  assert.ok(transients.length >= 3, `found ${transients.length}: ${transients.map((x) => x.timeSeconds)}`);
  for (const t of hitTimes.slice(0, 3)) {
    assert.ok(transients.some((x) => Math.abs(x.timeSeconds - t) < 0.06), `missing hit at ${t}`);
  }
  const slices = chopBuffer(buffer, SR, { sensitivity: 0.7 });
  assert.ok(slices.length >= 3);
  const zones = slicesToZones(slices, { baseNote: 36, sampleRate: SR });
  assert.equal(zones[0].rootNote, 36);
});

test("granular render produces audible stereo texture", () => {
  const source = synthTone({ note: 60, sampleRate: SR, seconds: 3, decay: 4 });
  const engine = new GranularEngine({ buffer: source, sampleRate: SR, density: 30, grainSizeMs: 120, seed: 42 });
  const rendered = engine.render(0.6);
  assert.ok(rendered.grainsSpawned > 5);
  assert.ok(rms(rendered.left) > 0.01, `rms ${rms(rendered.left)}`);
  const viaHelper = granularize(source, SR, 0.3, { preset: "cloud", seed: 7 });
  assert.ok(rms(viaHelper.right) > 0.005);
});

test("SFZ parse, zones and export roundtrip", () => {
  const text = `<global>\nampeg_attack=0.01\n<group>\nlovel=1 hivel=80\n<region>\nsample=piano_c4.wav lokey=48 hikey=71 pitch_keycenter=60 loop_mode=loop_continuous loop_start=100 loop_end=9000\n<region>\nsample=piano_c5.wav lokey=72 hikey=96 pitch_keycenter=72 lovel=81 hivel=127`;
  const parsed = parseSfz(text);
  assert.equal(parsed.regions.length, 2);
  assert.equal(parsed.regions[0].pitch_keycenter, 60);
  assert.equal(validateSfz(text).valid, true);
  const zones = sfzToZones(text, () => ({ channels: [sine(440, 0.2)], sampleRate: SR }));
  assert.equal(zones[0].loopMode, "forward");
  assert.equal(zones[1].velLow, 81);
  const exported = zonesToSfz(zones);
  assert.ok(exported.includes("<region>"));
  assert.equal(parseSfz(exported).regions.length, 2);
});

test("engine preset render note RMS and release tail", () => {
  const engine = createSamplerWithPreset("cloud-piano", { sampleRate: SR });
  const rendered = engine.renderNote(60, 110, 0.5, 0.5);
  assert.ok(rms(rendered.left) > 0.01, `rms ${rms(rendered.left)}`);
  assert.ok(peak(rendered.left) <= 1.0);
  assert.equal(engine.describe().zones > 5, true);
});

test("engine sustain pedal holds notes until pedal up", () => {
  const engine = createSamplerWithPreset("sata-andagi-pad", { sampleRate: SR });
  engine.noteOn(60, 100);
  engine.setSustainPedal(true);
  engine.noteOff(60);
  const voices = engine.allocator.activeVoices();
  assert.ok(voices.length >= 1);
  assert.ok(voices.every((v) => !v.released));
  engine.setSustainPedal(false);
  assert.ok(engine.allocator.activeVoices().every((v) => v.released));
});

test("engine polyphony stealing caps voices", () => {
  const engine = createSamplerWithPreset("cloud-piano", { sampleRate: SR });
  engine.allocator.maxVoices = 4;
  engine.polyphony = 4;
  for (const note of [48, 52, 55, 59, 62, 65]) engine.noteOn(note, 100);
  const notStolen = engine.allocator.activeVoices().filter((v) => !v.stolen);
  assert.ok(notStolen.length <= 5);
  assert.ok(engine.allocator.voices.some((v) => v.stolen));
});

test("mixdown offline renderer RMS and analysis", () => {
  const renderer = new OfflineRenderer(SR);
  const piano = createSamplerWithPreset("cloud-piano", { sampleRate: SR });
  const bass = createSamplerWithPreset("sub-bass", { sampleRate: SR });
  renderer.addTrack("piano", piano, { gainDb: -2, sends: { delay: 0.1, reverb: 0.3 } });
  renderer.addTrack("bass", bass, { gainDb: -4, sends: { delay: 0, reverb: 0.05 } });
  renderer.addEvents("piano", [
    { type: "noteOn", note: 60, velocity: 105, time: 0, duration: 0.8 },
    { type: "noteOn", note: 64, velocity: 95, time: 0.25, duration: 0.8 },
    { type: "noteOn", note: 67, velocity: 100, time: 0.5, duration: 0.9 },
  ]);
  renderer.addEvents("bass", [{ type: "noteOn", note: 36, velocity: 115, time: 0, duration: 1.2 }]);
  const mix = renderer.renderMixdown(1.8, { normalizeDb: -1 });
  assert.ok(rms(mix.left) > 0.01, `rms ${rms(mix.left)}`);
  assert.ok(mix.analysis.peakDb <= -0.5);
  const loudness = measureLoudnessApprox(mix.left, mix.right, SR);
  assert.ok(Number.isFinite(loudness.integratedLufs));
});

test("effects delay reverb chorus produce wet signal", () => {
  const impulseL = new Float32Array(SR / 2);
  impulseL[0] = 1;
  const impulseR = Float32Array.from(impulseL);
  const delay = new StereoDelay(SR, { timeMsLeft: 100, timeMsRight: 100, feedback: 0.4, mix: 0.5 });
  const delayed = delay.processBlock(impulseL, impulseR);
  assert.ok(peak(delayed.left.slice(Math.round(0.09 * SR), Math.round(0.11 * SR))) > 0.1);
  const reverb = new ReverbLite(SR, { mix: 0.6, roomSize: 0.8 });
  const reverbed = reverb.processBlock(impulseL, impulseR);
  assert.ok(rms(reverbed.left.slice(Math.round(0.05 * SR))) > 0.0005);
  const chorus = new Chorus(SR, { mix: 0.5 });
  const chorused = chorus.processBlock(sine(440, 0.3), sine(440, 0.3));
  assert.ok(rms(chorused.left) > 0.1);
});

test("filter biquad and ladder attenuate highs", () => {
  const high = sine(12000, 0.2);
  const biquad = new Biquad(SR).set("lowpass", 800, 0.8);
  const filtered = biquad.processBlock(high);
  assert.ok(rms(filtered.slice(4000)) < rms(high.slice(4000)) * 0.25);
  const ladder = new LadderFilter(SR).set(700, 0.3, "lowpass24");
  const ladderOut = ladder.processBlock(high);
  assert.ok(rms(ladderOut.slice(4000)) < rms(high.slice(4000)) * 0.4);
});

test("automation lane interpolation and mixer channel", () => {
  const lane = new AutomationLane("gainDb", 0);
  lane.addPoint(0, -12);
  lane.addPoint(1, 0);
  lane.addPoint(2, -6, "hold");
  assert.ok(Math.abs(lane.valueAt(0.5) - -6) < 0.01);
  const mixer = new Mixer(SR);
  const channel = mixer.addChannel({ name: "keys", gainDb: 0, pan: -0.5 });
  channel.automationLane("gainDb", 0).addPoint(0, -20);
  channel.automationLane("gainDb", 0).addPoint(1, 0);
  const quiet = channel.processBlock(sine(440, 0.05), sine(440, 0.05), 0);
  const loudChannel = mixer.addChannel({ name: "loud", gainDb: 0 });
  const loud = loudChannel.processBlock(sine(440, 0.05), sine(440, 0.05), 0);
  assert.ok(rms(quiet.left) < rms(loud.left));
});

test("undo history engine parameter and patch history", () => {
  const engine = createSamplerWithPreset("cloud-piano", { sampleRate: SR });
  const originalCutoff = engine.cutoff;
  engine.setParameter("cutoff down", (e) => { e.cutoff = 2000; });
  assert.equal(engine.cutoff, 2000);
  engine.undo();
  assert.equal(engine.cutoff, originalCutoff);
  engine.redo();
  assert.equal(engine.cutoff, 2000);
  const history = new EditHistory();
  history.beginTransaction("multi");
  history.push("a", { v: 1 }, { v: 2 });
  history.push("b", { v: 2 }, { v: 3 });
  history.commitTransaction();
  let state = { v: 3 };
  history.undo((s) => { state = s; });
  assert.equal(state.v, 1);
  const patch = new PatchHistory({ filter: { cutoff: 1000 }, gain: 0 });
  patch.mutate("cutoff", (draft) => { draft.filter.cutoff = 4000; });
  assert.equal(patch.current.filter.cutoff, 4000);
  patch.undo();
  assert.equal(patch.current.filter.cutoff, 1000);
});

test("midi parse, state sustain and preset library", () => {
  const message = parseMidiMessage(encodeNoteOn(2, 64, 99));
  assert.deepEqual(message, { type: "noteOn", channel: 2, note: 64, velocity: 99 });
  const state = new MidiState();
  state.noteOn(0, 60, 100);
  state.setSustain(0, true);
  assert.equal(state.noteOff(0, 60).releaseNow, false);
  assert.deepEqual(state.setSustain(0, false), [60]);
  assert.ok(listPresets().length >= 8);
  assert.ok(Math.abs(midiToFreq(69) - 440) < 0.001);
});

test("granular preset engine renders", () => {
  const engine = createSamplerWithPreset("granular-cloud", { sampleRate: SR });
  assert.equal(engine.granularEnabled, true);
  const rendered = engine.renderNote(60, 100, 0.5, 0.4);
  assert.ok(rms(rendered.left) > 0.003, `rms ${rms(rendered.left)}`);
});

test("drum kit preset zones one-shot", () => {
  const engine = createSamplerWithPreset("drum-kit-808", { sampleRate: SR });
  const rendered = engine.renderOffline([
    { type: "noteOn", note: 36, velocity: 127, time: 0, duration: 0.1 },
    { type: "noteOn", note: 38, velocity: 110, time: 0.25, duration: 0.1 },
    { type: "noteOn", note: 42, velocity: 90, time: 0.5, duration: 0.05 },
  ], 1);
  assert.ok(rms(rendered.left) > 0.01);
});
