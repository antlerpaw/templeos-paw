import test from "node:test";
import assert from "node:assert/strict";
import {
  Organ,
  createOrgan,
  createOrganFromPreset,
  midiToFreq,
  listStops,
  getStop,
  harmonicProfile,
  stopFundamentalFreq,
  mixtureRankRatios,
  compileScore,
  encodeSMF,
  decodeSMF,
  encodeWAV,
  decodeWAV,
  wavHeaderInfo,
  ORGAN_PRESETS,
  listPresets,
  getPreset,
  peakFrequency,
  totalHarmonicDistortion,
  harmonicMagnitudes,
  generateHallIR,
  generateHallPreset,
  convolveFFT,
  convolveDirect,
  applyReverb,
  WindSystem,
  Tremulant,
  SwellBox,
  renderPipeNote,
  renderDrawbarNote,
  validateDrawbars,
  analyzeBuffer,
  daw10Info,
  DEMO_SCORE,
  renderToWav,
  scoreToMidi,
} from "../src/daw10/index.mjs";

const SR = 44100;
function sine(freq, seconds = 1, amp = 0.8) {
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i += 1) {
    out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  }
  return out;
}
function peak(buf) {
  let p = 0;
  for (const v of buf) p = Math.max(p, Math.abs(v));
  return p;
}

test("A4 equal temperament is 440Hz and octave doubles", () => {
  assert.ok(Math.abs(midiToFreq(69) - 440) < 1e-9);
  assert.ok(Math.abs(midiToFreq(81) - 880) < 1e-9);
  assert.ok(Math.abs(midiToFreq(60) - 261.625565) < 0.001);
});

test("historical temperament shifts pitch but keeps A4", () => {
  assert.ok(Math.abs(midiToFreq(69, { temperament: "werckmeister3" }) - 440) < 1e-9);
  const meantoneE = midiToFreq(64, { temperament: "meantone-quarter" });
  const equalE = midiToFreq(64);
  assert.ok(meantoneE < equalE);
  assert.ok(Math.abs(meantoneE - equalE) > 0.5);
});

test("stop catalog has all families and divisions", () => {
  assert.ok(listStops().length >= 40);
  for (const family of ["principal", "flute", "reed", "mixture", "mutation"]) {
    assert.ok(listStops({ family }).length >= 3, family);
  }
  assert.ok(listStops({ division: "pedal" }).length >= 8);
  assert.equal(getStop("principal-8").footage, 8);
});

test("footage and mutation fundamental frequencies", () => {
  assert.ok(Math.abs(stopFundamentalFreq(261.63, "principal-4") - 523.26) < 0.1);
  assert.ok(Math.abs(stopFundamentalFreq(261.63, "principal-16") - 130.815) < 0.1);
  assert.ok(Math.abs(stopFundamentalFreq(100, "nazard-2-23") - 300) < 1e-9);
  assert.ok(Math.abs(stopFundamentalFreq(100, "tierce-1-35") - 500) < 1e-9);
  assert.deepEqual(mixtureRankRatios("cornet-v", 60), [1, 2, 3, 4, 5]);
  assert.ok(mixtureRankRatios("mixture-iv", 60).length === 4);
});

test("harmonic profiles: flute odd-dominant, reed brighter than flute", () => {
  const flute = harmonicProfile("flute-8", 8);
  assert.ok(flute[2].amplitude > flute[1].amplitude, "3rd > 2nd for stopped flute");
  const reed = harmonicProfile("trumpet-8", 12);
  const fluteHigh = flute.slice(4).reduce((s, r) => s + r.amplitude, 0);
  const reedHigh = reed.slice(4, 8).reduce((s, r) => s + r.amplitude, 0);
  assert.ok(reedHigh > fluteHigh);
  assert.ok(flute[0].amplitude > flute[4].amplitude);
});

test("pipe render fundamental frequency matches note", () => {
  const buf = renderPipeNote({
    stop: "principal-8",
    midi: 69,
    baseFreq: 440,
    sampleRate: SR,
    durationSeconds: 1,
    gateSeconds: 0.9,
    chiff: false,
  });
  const info = peakFrequency(buf.slice(10000, 34000), SR, { minFreq: 100, maxFreq: 2000 });
  assert.ok(Math.abs(info.freq - 440) < 3, String(info.freq));
  assert.ok(peak(buf) > 0.05);
});

test("pipe harmonics present and decaying for principal", () => {
  const buf = renderPipeNote({
    stop: "principal-8",
    midi: 60,
    baseFreq: midiToFreq(60),
    sampleRate: SR,
    durationSeconds: 1.2,
    gateSeconds: 1.1,
    chiff: false,
  });
  const rows = harmonicMagnitudes(buf.slice(8000, 44000), SR, midiToFreq(60), 6);
  assert.ok(rows[0].magnitude > rows[1].magnitude);
  assert.ok(rows[1].magnitude > 0.01 * rows[0].magnitude);
  assert.ok(rows[2].magnitude > 0.005 * rows[0].magnitude);
});

test("chiff adds transient energy at attack", () => {
  const base = {
    stop: "principal-8",
    midi: 72,
    baseFreq: midiToFreq(72),
    sampleRate: SR,
    durationSeconds: 0.5,
    gateSeconds: 0.45,
    seed: 5,
  };
  const withChiff = renderPipeNote({ ...base, chiff: true });
  const without = renderPipeNote({ ...base, chiff: false });
  let diff = 0;
  for (let i = 0; i < 4000; i += 1) diff += Math.abs(withChiff[i] - without[i]);
  assert.ok(diff > 0.5, String(diff));
});

test("wind sag lowers pressure and pitch under load", () => {
  const wind = new WindSystem();
  wind.setActivePipes(0);
  wind.advance(1);
  const idle = wind.pressure;
  wind.setActivePipes(120);
  wind.advance(1);
  assert.ok(wind.pressure < idle - 0.1);
  assert.ok(wind.pitchCentsOffset() < 0);
  assert.ok(wind.amplitudeScale() < 1);
});

test("tremulant and swell box modulate gain", () => {
  const trem = new Tremulant({ enabled: true, rateHz: 5, depth: 1 });
  const values = [0, 0.05, 0.1, 0.15].map((t) => trem.valueAt(t));
  assert.ok(Math.max(...values) - Math.min(...values) > 0.15);
  const swell = new SwellBox({ openness: 0 });
  const closedGain = swell.gain();
  const closedCutoff = swell.cutoffHz();
  swell.setImmediate(1);
  assert.ok(swell.gain() > closedGain * 3);
  assert.ok(swell.cutoffHz() > closedCutoff * 4);
});

test("drawbars validate and render fundamental", () => {
  assert.deepEqual(validateDrawbars([8, 8, 8, 0, 0, 0, 0, 0, 99]), [8, 8, 8, 0, 0, 0, 0, 0, 8]);
  assert.throws(() => validateDrawbars([8, 8]));
  const buf = renderDrawbarNote({
    baseFreq: 440,
    drawbars: [0, 0, 8, 0, 0, 0, 0, 0, 0],
    sampleRate: SR,
    durationSeconds: 1,
    gateSeconds: 0.9,
    leakage: 0,
  });
  const info = peakFrequency(buf.slice(5000, 40000), SR, { minFreq: 100, maxFreq: 2000 });
  assert.ok(Math.abs(info.freq - 440) < 3);
  const silent = renderDrawbarNote({
    baseFreq: 440,
    drawbars: [0, 0, 0, 0, 0, 0, 0, 0, 0],
    sampleRate: SR,
    durationSeconds: 0.2,
    leakage: 0,
  });
  assert.ok(peak(silent) < 1e-6);
});

test("organ couplers expand events and swell affects level", () => {
  const organ = createOrganFromPreset("baroque-plenum");
  organ.setCoupler("swell-to-great", true);
  const expanded = organ.expandEvent({ midi: 60, division: "great" });
  assert.ok(expanded.some((row) => row.division === "swell"));
  const closed = createOrganFromPreset("flute-choir");
  closed.setSwell(0);
  const open = createOrganFromPreset("flute-choir");
  open.setSwell(1);
  const ev = { midi: 69, division: "swell", velocity: 0.9 };
  const a = closed.renderNote(ev, { durationSeconds: 0.6, gateSeconds: 0.55, mono: true });
  const b = open.renderNote(ev, { durationSeconds: 0.6, gateSeconds: 0.55, mono: true });
  assert.ok(peak(b) > peak(a) * 1.8);
});

test("score compiler parses chords, rests, divisions, durations", () => {
  const compiled = compileScore("@bpm 120\ngreat: C4+E4+G4:2 r:1\npedal: C2:2\nswell: E5:q", {});
  assert.equal(compiled.bpm, 120);
  assert.equal(compiled.events.length, 5);
  const chord = compiled.events.filter((e) => e.startSeconds === 0);
  assert.deepEqual(chord.map((e) => e.midi).sort((x, y) => x - y), [60, 64, 67]);
  assert.ok(compiled.events.some((e) => e.division === "pedal" && e.midi === 36));
  assert.ok(Math.abs(chord[0].durationSeconds - 0.96) < 0.01);
  const demo = compileScore(DEMO_SCORE);
  assert.ok(demo.events.length >= 8);
});

test("MIDI SMF roundtrip preserves notes, tempo, division", () => {
  const events = [
    { midi: 60, startSeconds: 0, durationSeconds: 0.5, division: "great", velocity: 0.8 },
    { midi: 64, startSeconds: 0, durationSeconds: 0.5, division: "great", velocity: 0.8 },
    { midi: 36, startSeconds: 0.5, durationSeconds: 1, division: "pedal", velocity: 1 },
    { midi: 76, startSeconds: 1, durationSeconds: 0.25, division: "swell", velocity: 0.5 },
  ];
  const bytes = encodeSMF(events, { bpm: 120, ppq: 480 });
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), "MThd");
  const decoded = decodeSMF(bytes);
  assert.equal(decoded.ppq, 480);
  assert.ok(Math.abs(decoded.bpm - 120) < 0.1);
  assert.equal(decoded.events.length, 4);
  assert.deepEqual(decoded.events.map((e) => e.midi), [60, 64, 36, 76]);
  assert.equal(decoded.events[2].division, "pedal");
  assert.ok(Math.abs(decoded.events[2].durationSeconds - 1) < 0.01);
  const fromScore = decodeSMF(scoreToMidi("C4:1 E4:1", { bpm: 60 }));
  assert.equal(fromScore.events.length, 2);
  assert.ok(Math.abs(fromScore.events[1].startSeconds - 1) < 0.01);
});

test("WAV header and roundtrip 16/24 bit", () => {
  const left = sine(440, 0.25, 0.5);
  const right = sine(880, 0.25, 0.25);
  for (const bitDepth of [16, 24]) {
    const wav = encodeWAV({ channels: [left, right], sampleRate: SR, bitDepth });
    assert.equal(String.fromCharCode(...wav.slice(0, 4)), "RIFF");
    assert.equal(String.fromCharCode(...wav.slice(8, 12)), "WAVE");
    const info = wavHeaderInfo(wav);
    assert.equal(info.sampleRate, SR);
    assert.equal(info.numChannels, 2);
    assert.equal(info.bitDepth, bitDepth);
    assert.equal(info.numFrames, left.length);
    const decoded = decodeWAV(wav);
    assert.ok(Math.abs(decoded.channels[0][100] - left[100]) < 0.001);
    assert.ok(Math.abs(decoded.durationSeconds - 0.25) < 0.001);
  }
});

test("presets at least 12, all valid stops, renderable", () => {
  assert.ok(ORGAN_PRESETS.length >= 12);
  assert.equal(listPresets().length, ORGAN_PRESETS.length);
  for (const preset of ORGAN_PRESETS) {
    const organ = new Organ();
    organ.applyPreset(preset);
    const summary = organ.registrationSummary();
    assert.ok(summary.totalStops >= 3, preset.id);
  }
  assert.equal(getPreset("sata-andagi-cloud").name, "Sata Andagi Cloud");
  assert.throws(() => getPreset("nope"));
});

test("FFT convolution matches direct convolution", () => {
  const signal = Float32Array.from([1, 0.5, -0.25, 0.125, 0, 0.3]);
  const impulse = Float32Array.from([0.8, 0.4, 0.2]);
  const fast = convolveFFT(signal, impulse);
  const slow = convolveDirect(signal, impulse);
  assert.equal(fast.length, slow.length);
  for (let i = 0; i < fast.length; i += 1) {
    assert.ok(Math.abs(fast[i] - slow[i]) < 1e-5, String(i));
  }
});

test("hall IR decays, stereo decorrelated, reverb adds tail", () => {
  const ir = generateHallPreset("cathedral", { sampleRate: SR, seed: 3 });
  assert.equal(ir.channels.length, 2);
  const early = peak(ir.channels[0].slice(0, SR / 2));
  const late = peak(ir.channels[0].slice(-SR / 2));
  assert.ok(late < early);
  let diff = 0;
  for (let i = 0; i < 5000; i += 1) diff += Math.abs(ir.channels[0][i] - ir.channels[1][i]);
  assert.ok(diff > 0.01);
  const dry = [sine(440, 0.3, 0.6), sine(440, 0.3, 0.6)];
  const wet = applyReverb(dry, generateHallIR({ sampleRate: SR, durationSeconds: 1, seed: 1 }), { wet: 0.4 });
  assert.ok(wet[0].length > dry[0].length);
  assert.ok(peak(wet[0].slice(dry[0].length)) > 0.001);
});

test("THD: pure sine low, square-like organ reed higher", () => {
  const pure = totalHarmonicDistortion(sine(440, 1, 0.8), SR, 440);
  assert.ok(pure.thdPercent < 1, String(pure.thdPercent));
  const reed = renderPipeNote({
    stop: "trumpet-8",
    midi: 69,
    baseFreq: 440,
    sampleRate: SR,
    durationSeconds: 1.2,
    gateSeconds: 1.1,
    chiff: false,
  });
  const reedThd = totalHarmonicDistortion(reed.slice(8000, 50000), SR, 440);
  assert.ok(reedThd.thdPercent > pure.thdPercent + 5, String(reedThd.thdPercent));
  const analysis = analyzeBuffer(sine(440, 1, 0.5), SR);
  assert.ok(Math.abs(analysis.peakFrequency - 440) < 3);
  assert.ok(Math.abs(analysis.peak - 0.5) < 0.01);
});

test("full render score + reverb + WAV export pipeline", () => {
  const result = renderToWav("sata-andagi-cloud", DEMO_SCORE, { bpm: 92 });
  assert.ok(result.wav.length > 100000);
  assert.equal(String.fromCharCode(...result.wav.slice(0, 4)), "RIFF");
  assert.ok(result.rendered.channels[0].length > SR);
  assert.ok(peak(result.rendered.channels[0]) > 0.05);
  assert.ok(peak(result.rendered.channels[0]) <= 1.0);
});

test("organ rejects invalid stops and divisions", () => {
  const organ = createOrgan();
  assert.throws(() => organ.addStop("great", "subbass-16"));
  assert.throws(() => organ.addStop("nope", "principal-8"));
  assert.throws(() => organ.addStop("great", "no-such-stop"));
  organ.addStop("great", "principal-8");
  organ.toggleStop("great", "principal-8");
  assert.equal(organ.stops.great.length, 0);
});

test("daw10 info lists features", () => {
  const info = daw10Info();
  assert.ok(info.presets >= 12);
  assert.ok(info.features.length >= 10);
  assert.deepEqual(info.divisions, ["great", "swell", "choir", "pedal"]);
});
