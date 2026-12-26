import test from "node:test";
import assert from "node:assert/strict";
import {
  AdEnvelope,
  AdsrEnvelope,
  Arpeggiator,
  Chorus,
  DadsrEnvelope,
  Delay,
  Distortion,
  EuclideanSequencer,
  LadderFilter,
  Lfo,
  MidiCcMap,
  MidiRouter,
  Mixer,
  Noise,
  PatchBuilder,
  PolySynth,
  Quantizer,
  Reverb,
  SampleHold,
  StateVariableFilter,
  StepSequencer,
  Vca,
  Vco,
  VoiceAllocator,
  Waveshaper,
  analyzeBuffer,
  buildPreset,
  decodeWav,
  encodeWav,
  estimateFrequencyZeroCrossing,
  euclideanPattern,
  makeStep,
  makeSteps,
  midiToFreq,
  parseMidiMessage,
  patchFromJson,
  patchToJson,
  peak,
  presetNames,
  quantizeMidiNote,
  renderOffline,
  rms,
  runModule,
  sineBuffer,
  spectralPeakFrequency,
  totalHarmonicDistortion,
  unisonDetuneCents,
} from "../src/daw5/index.mjs";
const SR = 44100;
function approx(actual, expected, tolerance, message = "") {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message} expected ${expected} got ${actual}`);
}
test("vco sine frequency matches requested pitch", () => {
  const osc = new Vco("osc", { waveform: "sine", freq: 440, amplitude: 0.8 });
  const out = runModule(osc, {}, SR, SR).out;
  approx(estimateFrequencyZeroCrossing(out, SR), 440, 3);
  approx(peak(out), 0.8, 0.02);
});
test("vco voct input doubles frequency per volt", () => {
  const osc = new Vco("osc", { waveform: "sine", freq: 220 });
  const out = runModule(osc, { voct: 1 }, SR, SR).out;
  approx(estimateFrequencyZeroCrossing(out, SR), 440, 4);
});
test("vco saw and square are bounded and periodic", () => {
  for (const waveform of ["saw", "square", "triangle"]) {
    const osc = new Vco("osc", { waveform, freq: 110, amplitude: 0.7 });
    const out = runModule(osc, {}, SR / 2, SR).out;
    assert.ok(peak(out) <= 0.85, waveform);
    assert.ok(rms(out) > 0.2, waveform);
    approx(estimateFrequencyZeroCrossing(out, SR), 110, 4, waveform);
  }
});
test("vco pwm pulse width changes duty cycle mean", () => {
  const narrow = runModule(new Vco("a", { waveform: "pwm", freq: 100, pulseWidth: 0.1, amplitude: 1 }), {}, SR, SR).out;
  const wide = runModule(new Vco("b", { waveform: "pwm", freq: 100, pulseWidth: 0.9, amplitude: 1 }), {}, SR, SR).out;
  const mean = (buf) => buf.reduce((sum, v) => sum + v, 0) / buf.length;
  assert.ok(mean(narrow) < -0.6);
  assert.ok(mean(wide) > 0.6);
});
test("vco sync resets phase on rising edge", () => {
  const osc = new Vco("osc", { waveform: "saw", freq: 1000, amplitude: 1 });
  const sync = new Float32Array(2000);
  sync.fill(1, 1000, 1100);
  const result = runModule(osc, { sync }, 2000, SR);
  assert.ok(result.phaseOut[1000] < 0.01, `sync phase ${result.phaseOut[1000]}`);
  assert.ok(result.out[1002] < -0.8, `sync sample ${result.out[1002]}`);
});
test("vco fm and detune alter output", () => {
  const plain = runModule(new Vco("a", { waveform: "sine", freq: 440 }), {}, 8192, SR).out;
  const detuned = runModule(new Vco("b", { waveform: "sine", freq: 440, detuneCents: 100 }), {}, SR, SR).out;
  approx(estimateFrequencyZeroCrossing(detuned, SR), 466.16, 5);
  const fmSignal = sineBuffer(220, 8192 / SR, SR, 1);
  const fm = runModule(new Vco("c", { waveform: "sine", freq: 440, fmDepth: 1.5 }), { fm: fmSignal }, 8192, SR).out;
  let difference = 0;
  for (let i = 0; i < plain.length; i++) difference += Math.abs(plain[i] - fm[i]);
  assert.ok(difference / plain.length > 0.05);
});
test("ladder filter attenuates highs more than lows", () => {
  const lowIn = sineBuffer(100, 0.5, SR, 0.8);
  const highIn = sineBuffer(6000, 0.5, SR, 0.8);
  const lowOut = runModule(new LadderFilter("f", { cutoff: 400, resonance: 0.1 }), { in: lowIn }, lowIn.length, SR).out;
  const highOut = runModule(new LadderFilter("f", { cutoff: 400, resonance: 0.1 }), { in: highIn }, highIn.length, SR).out;
  assert.ok(rms(lowOut.subarray(10000)) > rms(highOut.subarray(10000)) * 4);
});
test("state variable filter provides low high band and notch", () => {
  const input = sineBuffer(2000, 0.4, SR, 0.8);
  const out = runModule(new StateVariableFilter("svf", { cutoff: 500, resonance: 0.3 }), { in: input }, input.length, SR);
  assert.ok(rms(out.high.subarray(8000)) > rms(out.low.subarray(8000)) * 2);
  assert.ok(rms(out.band) > 0.001);
  assert.ok(Number.isFinite(rms(out.notch)));
});
test("filter key tracking opens cutoff with pitch", () => {
  const input = sineBuffer(3000, 0.4, SR, 0.8);
  const tracked = runModule(
    new LadderFilter("f", { cutoff: 400, resonance: 0.1, keyTracking: 1 }),
    { in: input, voct: 3 },
    input.length,
    SR,
  ).out;
  const untracked = runModule(
    new LadderFilter("f", { cutoff: 400, resonance: 0.1, keyTracking: 0 }),
    { in: input, voct: 3 },
    input.length,
    SR,
  ).out;
  assert.ok(rms(tracked.subarray(8000)) > rms(untracked.subarray(8000)) * 3);
});
test("vca scales by cv and response curve", () => {
  const input = new Float32Array(100).fill(0.8);
  const half = runModule(new Vca("v", { gain: 1 }), { in: input, cv: 0.5 }, 100, SR).out;
  approx(half[0], 0.4, 0.001);
  const exp = runModule(new Vca("v", { gain: 1, response: "exp" }), { in: input, cv: 0.5 }, 100, SR).out;
  approx(exp[0], 0.2, 0.001);
});
test("adsr attack sustain and release timing", () => {
  const env = new AdsrEnvelope("env", { attack: 0.01, decay: 0.02, sustain: 0.6, release: 0.05 });
  const gate = new Float32Array(SR);
  gate.fill(1, 0, SR / 2);
  const out = runModule(env, { gate }, SR, SR).out;
  assert.ok(out[Math.round(0.011 * SR)] > 0.9);
  approx(out[Math.round(0.2 * SR)], 0.6, 0.03);
  assert.ok(out[Math.round(0.56 * SR)] < 0.05);
});
test("ad envelope decays to zero and can loop", () => {
  const gate = new Float32Array(SR);
  gate[0] = 1;
  gate[1] = 1;
  const out = runModule(new AdEnvelope("ad", { attack: 0.002, decay: 0.1 }), { trigger: gate }, SR, SR).out;
  assert.ok(peak(out) > 0.95);
  assert.ok(Math.abs(out[Math.round(0.2 * SR)]) < 0.01);
  const loopGate = new Float32Array(SR);
  loopGate[0] = 1;
  const looped = runModule(
    new AdEnvelope("ad", { attack: 0.001, decay: 0.05, loop: true }),
    { trigger: loopGate },
    SR,
    SR,
  ).out;
  assert.ok(peak(looped.subarray(Math.round(0.5 * SR))) > 0.8);
});
test("dadsr waits during delay stage", () => {
  const env = new DadsrEnvelope("env", { delay: 0.1, attack: 0.01, decay: 0.02, sustain: 0.7, release: 0.05 });
  const gate = new Float32Array(SR).fill(1);
  const out = runModule(env, { gate }, SR, SR).out;
  assert.ok(Math.abs(out[Math.round(0.05 * SR)]) < 0.001);
  assert.ok(out[Math.round(0.13 * SR)] > 0.6);
});
test("lfo rate depth and unipolar mode", () => {
  const bipolar = runModule(new Lfo("lfo", { rate: 2, depth: 0.5 }), {}, SR, SR).out;
  assert.ok(peak(bipolar) <= 0.51);
  assert.ok(Math.min(...bipolar) < -0.45);
  const unipolar = runModule(new Lfo("lfo", { rate: 2, depth: 1, bipolar: false }), {}, SR, SR).out;
  assert.ok(Math.min(...unipolar) >= -0.01);
  assert.ok(peak(unipolar) > 0.95);
});
test("noise is seeded deterministic and bounded", () => {
  const a = runModule(new Noise("n", { seed: 42, amplitude: 0.8 }), {}, 4096, SR).out;
  const b = runModule(new Noise("n", { seed: 42, amplitude: 0.8 }), {}, 4096, SR).out;
  assert.deepEqual([...a.slice(0, 16)], [...b.slice(0, 16)]);
  assert.ok(peak(a) <= 0.8);
  const pink = runModule(new Noise("n", { color: "pink", seed: 42 }), {}, SR, SR).out;
  assert.ok(rms(pink) > 0.01);
  assert.ok(peak(pink) <= 1);
});
test("sample and hold only changes on trigger", () => {
  const input = Float32Array.from({ length: 1000 }, (_, i) => i / 1000);
  const trigger = new Float32Array(1000);
  trigger[100] = 1;
  trigger[600] = 1;
  const out = runModule(new SampleHold("sh", {}), { in: input, trigger }, 1000, SR).out;
  approx(out[500], 0.1, 0.001);
  approx(out[900], 0.6, 0.001);
});
test("quantizer snaps to scale notes", () => {
  assert.equal(quantizeMidiNote(61, "major", 0), 60);
  assert.equal(quantizeMidiNote(63, "minor", 0), 63);
  const out = runModule(new Quantizer("q", { scale: "pentMinor", root: 0 }), { in: 0.09 }, 16, SR);
  const note = out.note[0];
  assert.ok([60, 63, 65, 67, 70, 72].includes(Math.round(note)));
});
test("step sequencer emits notes and gates in order", () => {
  const seq = new StepSequencer("seq", {
    bpm: 120,
    division: 16,
    length: 4,
    steps: makeSteps([60, 64, 67, null]),
  });
  const out = runModule(seq, {}, SR, SR);
  approx(out.voct[10], 0, 0.001);
  assert.equal(out.gate[10], 1);
  const stepSamples = Math.round(SR * 0.125);
  approx(out.voct[stepSamples + 10], 4 / 12, 0.001);
  assert.equal(out.gate[stepSamples * 3 + 10], 0);
});
test("step sequencer supports 64 steps and reverse direction", () => {
  const steps = Array.from({ length: 64 }, (_, i) => makeStep(40 + (i % 24)));
  const seq = new StepSequencer("seq", { bpm: 240, division: 16, length: 64, steps, direction: "reverse" });
  const out = runModule(seq, {}, SR, SR);
  assert.ok(Math.max(...out.stepOut) > 10);
  assert.equal(seq.effectiveLength(), 64);
});
test("sequencer ratchet creates repeated gates and probability can mute", () => {
  const ratchetSeq = new StepSequencer("seq", {
    bpm: 60,
    division: 4,
    length: 1,
    steps: [makeStep(60, { ratchet: 4, length: 0.5 })],
  });
  const ratchetOut = runModule(ratchetSeq, {}, SR, SR).gate;
  let rising = 0;
  for (let i = 1; i < ratchetOut.length; i++) if (ratchetOut[i - 1] < 0.5 && ratchetOut[i] >= 0.5) rising += 1;
  assert.ok(rising >= 3, `ratchet rising edges ${rising}`);
  const muted = new StepSequencer("seq", {
    bpm: 120,
    division: 16,
    length: 4,
    steps: makeSteps([60, 62, 64, 65], { probability: 0 }),
  });
  const mutedOut = runModule(muted, {}, SR / 2, SR).gate;
  assert.equal(peak(mutedOut), 0);
});
test("arpeggiator cycles notes with octaves", () => {
  const arp = new Arpeggiator("arp", { bpm: 120, division: 16, mode: "up", octaves: 2, heldNotes: [60, 64, 67] });
  const out = runModule(arp, {}, SR, SR);
  const stepSamples = Math.round(SR * 0.125);
  const notes = [0, 1, 2, 3, 4, 5].map((i) => Math.round(out.noteOut[i * stepSamples + 5]));
  assert.deepEqual(notes, [60, 64, 67, 72, 76, 79]);
});
test("euclidean pattern and sequencer hit count", () => {
  const pattern = euclideanPattern(5, 16, 0);
  assert.equal(pattern.filter(Boolean).length, 5);
  const seq = new EuclideanSequencer("euclid", { bpm: 120, division: 16, pulses: 5, steps: 16 });
  const out = runModule(seq, {}, SR * 2, SR);
  let rising = 0;
  for (let i = 1; i < out.gate.length; i++) if (out.gate[i - 1] < 0.5 && out.gate[i] >= 0.5) rising += 1;
  assert.ok(rising >= 5);
});
test("graph topological order respects cables", () => {
  const b = new PatchBuilder("order", SR);
  b.add("masterOutput", "master", {});
  b.add("vca", "amp", {});
  b.add("vco", "osc", {});
  b.connect("osc", "out", "amp", "in");
  b.connect("amp", "out", "master", "in");
  b.output("master", "out");
  const graph = b.build();
  const order = graph.topologicalOrder();
  assert.ok(order.indexOf("osc") < order.indexOf("amp"));
  assert.ok(order.indexOf("amp") < order.indexOf("master"));
  assert.equal(graph.hasCycle(), false);
});
test("graph cycle uses feedback delay and stays finite", () => {
  const b = new PatchBuilder("feedback", SR);
  b.add("vco", "osc", { waveform: "sine", freq: 220, amplitude: 0.5 });
  b.add("mixer", "mix", { level1: 0.8, level2: 0.5, master: 0.8 });
  b.add("attenuverter", "fb", { amount: 0.45 });
  b.add("masterOutput", "master", { gain: 0.8 });
  b.connect("osc", "out", "mix", "in1");
  b.connect("mix", "out", "fb", "in");
  b.connect("fb", "out", "mix", "in2");
  b.connect("mix", "out", "master", "in");
  b.output("master", "out");
  const graph = b.build();
  assert.equal(graph.hasCycle(), true);
  assert.ok(graph.findCycles().length >= 1);
  assert.ok(graph.feedbackCableKeys().length >= 1);
  const out = graph.render({ seconds: 0.5, blockSize: 64 });
  assert.ok(out.every(Number.isFinite));
  assert.ok(peak(out) <= 1);
  assert.ok(rms(out) > 0.01);
});
test("graph rejects unknown ports and duplicate modules", () => {
  const b = new PatchBuilder("bad", SR);
  b.add("vco", "osc", {});
  assert.throws(() => b.add("vco", "osc", {}), /duplicate/);
  b.add("vca", "amp", {});
  assert.throws(() => b.connect("osc", "nope", "amp", "in"), /no output/);
  assert.throws(() => b.connect("osc", "out", "amp", "nope"), /no input/);
});
test("mixer pan mute and solo", () => {
  const input = new Float32Array(64).fill(0.5);
  const panned = runModule(new Mixer("mix", { pan1: -1, level1: 1, master: 1 }), { in1: input }, 64, SR);
  assert.ok(Math.abs(panned.outL[0]) > Math.abs(panned.outR[0]) * 5);
  const muted = runModule(new Mixer("mix", { mute1: true }), { in1: input }, 64, SR);
  assert.equal(peak(muted.out), 0);
  const solo = runModule(new Mixer("mix", { solo2: true }), { in1: input, in2: input }, 64, SR);
  approx(solo.out[0], 0.5 * 0.8 * 0.8, 0.01);
});
test("delay produces an echo after the delay time", () => {
  const input = new Float32Array(SR);
  input[0] = 1;
  const out = runModule(new Delay("delay", { time: 0.1, feedback: 0.4, mix: 0.5, damping: 0 }), { in: input }, SR, SR).out;
  const echoRegion = out.subarray(Math.round(0.09 * SR), Math.round(0.12 * SR));
  assert.ok(peak(echoRegion) > 0.1);
});
test("reverb creates a decaying tail", () => {
  const input = new Float32Array(SR);
  input[0] = 1;
  const out = runModule(new Reverb("verb", { mix: 0.6, size: 0.8 }), { in: input }, SR, SR).out;
  assert.ok(rms(out.subarray(Math.round(0.2 * SR), Math.round(0.5 * SR))) > 0.0005);
  assert.ok(out.every(Number.isFinite));
});
test("chorus and waveshaper modify signal while staying bounded", () => {
  const input = sineBuffer(330, 0.5, SR, 0.7);
  const chorusOut = runModule(new Chorus("chorus", { mix: 0.6 }), { in: input }, input.length, SR).out;
  let diff = 0;
  for (let i = 0; i < input.length; i++) diff += Math.abs(input[i] - chorusOut[i]);
  assert.ok(diff / input.length > 0.01);
  const shaped = runModule(new Waveshaper("shape", { type: "tanh", amount: 4 }), { in: input }, input.length, SR).out;
  assert.ok(peak(shaped) <= 1);
  assert.ok(totalHarmonicDistortion(shaped, SR, 330) > totalHarmonicDistortion(input, SR, 330));
});
test("distortion increases harmonic content", () => {
  const input = sineBuffer(220, 0.5, SR, 0.7);
  const out = runModule(new Distortion("dist", { drive: 8, mix: 1, level: 0.8 }), { in: input }, input.length, SR).out;
  assert.ok(totalHarmonicDistortion(out, SR, 220) > 0.08);
  assert.ok(peak(out) <= 1.01);
});
test("midi parsing router priority and cc mapping", () => {
  assert.deepEqual(parseMidiMessage([0x90, 60, 100]), { type: "noteOn", channel: 0, note: 60, velocity: 100 });
  assert.equal(parseMidiMessage([0xb0, 74, 64]).controller, 74);
  const router = new MidiRouter("midi", { priority: "last" });
  router.noteOn(60, 100);
  router.noteOn(67, 90);
  assert.equal(router.activeNote(), 67);
  router.noteOff(67);
  assert.equal(router.activeNote(), 60);
  const graph = buildPreset("acidBass", SR);
  const map = new MidiCcMap().defaultSynthMap("filter", "env", "lfo");
  const applied = map.apply(74, 127, graph);
  assert.ok(applied.value > 1000);
  assert.equal(graph.getModule("filter").params.cutoff, applied.value);
});
test("voice allocator steals oldest and unison is symmetric", () => {
  const allocator = new VoiceAllocator(2, "oldest");
  allocator.allocate(60, 100);
  allocator.allocate(64, 100);
  const stolen = allocator.allocate(67, 100);
  assert.equal(stolen.note, 67);
  assert.deepEqual(allocator.activeNotes().sort(), [64, 67]);
  const detunes = unisonDetuneCents(5, 20);
  approx(detunes[0], -20, 0.001);
  approx(detunes[2], 0, 0.001);
  approx(detunes[4], 20, 0.001);
});
test("poly synth renders chord and releases", () => {
  const poly = new PolySynth("poly", { voices: 4, waveform: "saw", gain: 0.7, release: 0.1, heldNotes: [60, 64, 67] });
  const out = runModule(poly, {}, SR / 2, SR).out;
  assert.ok(rms(out) > 0.005);
  assert.ok(peak(out) <= 1.2);
  poly.allNotesOff();
  const tail = runModule(poly, {}, SR, SR).out;
  assert.ok(rms(tail.subarray(Math.round(0.5 * SR))) < rms(out) * 0.2);
});
test("at least sixteen presets render non-silent without clipping", () => {
  const names = presetNames();
  assert.ok(names.length >= 16, `preset count ${names.length}`);
  for (const name of names) {
    const graph = buildPreset(name, 22050);
    const out = graph.render({ seconds: 0.8, blockSize: 128 });
    const analysis = analyzeBuffer(out, 22050);
    assert.ok(analysis.rms > 0.004, `${name} rms ${analysis.rms}`);
    assert.ok(analysis.peak > 0.04, `${name} peak ${analysis.peak}`);
    assert.ok(analysis.peak <= 1, `${name} peak ${analysis.peak}`);
    assert.equal(analysis.clippedSamples, 0, name);
  }
});
test("wav encode header and decode roundtrip", () => {
  const left = sineBuffer(440, 0.1, SR, 0.5);
  const right = sineBuffer(220, 0.1, SR, 0.25);
  const wav = encodeWav([left, right], SR, { bitsPerSample: 16 });
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), "RIFF");
  assert.equal(String.fromCharCode(...wav.slice(8, 12)), "WAVE");
  assert.equal(String.fromCharCode(...wav.slice(36, 40)), "data");
  const decoded = decodeWav(wav);
  assert.equal(decoded.numChannels, 2);
  assert.equal(decoded.sampleRate, SR);
  assert.equal(decoded.frames, left.length);
  approx(decoded.channels[0][100], left[100], 0.001);
  const wav24 = encodeWav(left, SR, { bitsPerSample: 24 });
  assert.equal(decodeWav(wav24).bitsPerSample, 24);
});
test("fft spectral peak rms peak and thd analysis", () => {
  const sine = sineBuffer(440, 1, SR, 0.8);
  approx(spectralPeakFrequency(sine, SR), 440, 4);
  approx(rms(sine), 0.8 / Math.SQRT2, 0.01);
  approx(peak(sine), 0.8, 0.01);
  assert.ok(totalHarmonicDistortion(sine, SR, 440) < 0.03);
  const square = runModule(new Vco("osc", { waveform: "square", freq: 440, amplitude: 0.8 }), {}, SR, SR).out;
  assert.ok(totalHarmonicDistortion(square, SR, 440) > 0.15);
  const analysis = analyzeBuffer(sine, SR);
  assert.equal(analysis.silent, false);
  approx(analysis.estimatedFrequency, 440, 3);
});
test("patch serialization json roundtrip preserves graph and sound", () => {
  const graph = buildPreset("acidBass", SR);
  const before = graph.render({ seconds: 0.5 });
  const json = patchToJson(graph);
  const restored = patchFromJson(json);
  assert.equal(restored.modules.size, graph.modules.size);
  assert.equal(restored.cables.length, graph.cables.length);
  assert.equal(restored.getModule("filter").params.resonance, graph.getModule("filter").params.resonance);
  assert.equal(restored.getModule("seq").params.steps.length, 16);
  const after = restored.render({ seconds: 0.5 });
  let maxDiff = 0;
  for (let i = 0; i < before.length; i++) maxDiff = Math.max(maxDiff, Math.abs(before[i] - after[i]));
  assert.ok(maxDiff < 1e-5, `roundtrip max diff ${maxDiff}`);
  assert.equal(midiToFreq(69), 440);
});
test("render offline stereo normalize and fade helpers", () => {
  const graph = buildPreset("phaserKeys", SR);
  const stereo = graph.renderStereo({ seconds: 0.4 });
  assert.equal(stereo.left.length, Math.round(0.4 * SR));
  assert.ok(rms(stereo.left) > 0.002);
  const mono = renderOffline(buildPreset("droneCloud", SR), { seconds: 0.3, normalize: 0.9, fade: 0.02 });
  approx(peak(mono), 0.9, 0.02);
  assert.ok(Math.abs(mono[0]) < 0.01);
});
