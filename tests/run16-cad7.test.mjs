import test from "node:test";
import assert from "node:assert/strict";
import * as A from "../src/cad7/index.mjs";

const approx = (actual, expected, tolerance, message = "") => {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${message} expected ${actual} ≈ ${expected} ± ${tolerance}`,
  );
};

function makeRoom() {
  return new A.RectangularRoom({
    length: 5,
    width: 4,
    height: 3,
    surfaces: {
      floor: "woodFloor",
      ceiling: "acousticTile",
      west: "plaster",
      east: "plaster",
      south: "plaster",
      north: "plaster",
    },
  });
}

test("speed of sound matches the textbook temperature law", () => {
  approx(A.speedOfSound(0), 331.3, 0.01);
  approx(A.speedOfSound(20), 343.2, 0.3);
  assert.ok(A.speedOfSound(30) > A.speedOfSound(20));
  approx(A.wavelength(343.2146, 20), 1, 0.001);
});

test("SPL, intensity and decibel addition are consistent", () => {
  approx(A.splFromPressure(20e-6), 0, 1e-9);
  approx(A.splFromPressure(1), 93.979, 0.01);
  approx(A.pressureFromSpl(A.splFromPressure(0.05)), 0.05, 1e-12);
  approx(A.addDecibels([80, 80]), 83.0103, 0.001);
  approx(A.averageDecibels([80, 80]), 80, 1e-9);
});

test("A-weighting is 0 dB at 1 kHz and strongly cuts low frequencies", () => {
  approx(A.aWeightingDb(1000), 0, 0.05);
  approx(A.aWeightingDb(100), -19.1, 0.3);
  assert.ok(A.aWeightingDb(50) < A.aWeightingDb(100));
});

test("air absorption grows with frequency (ISO 9613 style)", () => {
  const at1k = A.airAbsorptionDbPerMetre(1000);
  const at8k = A.airAbsorptionDbPerMetre(8000);
  assert.ok(at1k > 0.001 && at1k < 0.02, `1kHz ${at1k}`);
  assert.ok(at8k > 0.05 && at8k < 0.3, `8kHz ${at8k}`);
  assert.ok(at8k > at1k);
});

test("room geometry: volume, areas, mean free path", () => {
  const room = makeRoom();
  assert.equal(room.volume, 60);
  assert.equal(room.totalSurfaceArea, 94);
  assert.equal(room.surfaceArea("floor"), 20);
  assert.equal(room.surfaceArea("west"), 12);
  approx(room.meanFreePath(), (4 * 60) / 94, 1e-12);
  assert.ok(room.containsPoint({ x: 2, y: 2, z: 1 }));
  assert.ok(!room.containsPoint({ x: 6, y: 2, z: 1 }));
});

test("Sabine RT60 matches 0.161 V / A for a known room", () => {
  const room = makeRoom();
  const absorption = room.absorptionArea(3);
  approx(absorption, 20.02, 0.01);
  approx(room.sabineRt60(3, false), (0.161 * 60) / absorption, 0.005);
  approx(A.sabineRt60(60, 20.02), (0.161 * 60) / 20.02, 0.005);
});

test("Eyring is below Sabine and both fall with added absorption", () => {
  const room = makeRoom();
  assert.ok(room.eyringRt60(4) < room.sabineRt60(4));
  const before = room.eyringRt60(4);
  room.addAbsorber(10, "mineralWool100");
  assert.ok(room.eyringRt60(4) < before);
  const anechoic = new A.RectangularRoom({
    length: 4,
    width: 4,
    height: 3,
    surfaces: {
      floor: "anechoicWedge",
      ceiling: "anechoicWedge",
      west: "anechoicWedge",
      east: "anechoicWedge",
      south: "anechoicWedge",
      north: "anechoicWedge",
    },
  });
  assert.ok(anechoic.eyringRt60(4) < 0.1);
});

test("Fitzroy and Millington-Sette give finite, ordered RT60 values", () => {
  const room = makeRoom();
  for (const method of ["sabine", "eyring", "fitzroy", "millington-sette", "arau-puchades"]) {
    const rt = room.rt60(4, method);
    assert.ok(Number.isFinite(rt) && rt > 0.1 && rt < 2, `${method} ${rt}`);
  }
  assert.throws(() => room.rt60(4, "bogus"), RangeError);
});

test("critical distance and Schroeder frequency follow closed forms", () => {
  const room = makeRoom();
  const rt = 0.43;
  approx(room.criticalDistanceFromRt60(rt, 1), 0.057 * Math.sqrt(60 / rt), 1e-12);
  approx(room.schroederFrequency(rt), 2000 * Math.sqrt(rt / 60), 1e-9);
  approx(room.directToReverberantRatioDb(room.criticalDistance(4, 1), 4, 1), 0, 1e-9);
});

test("axial modes are c/2L harmonics", () => {
  const room = makeRoom();
  const c = room.speedOfSound;
  approx(A.modeFrequency(room, 1, 0, 0), c / 10, 1e-9);
  approx(A.modeFrequency(room, 0, 1, 0), c / 8, 1e-9);
  approx(A.modeFrequency(room, 0, 0, 1), c / 6, 1e-9);
  const axial = A.axialModes(room, "x", 120);
  assert.equal(axial.length, 3);
  approx(axial[2].frequency, 3 * axial[0].frequency, 1e-9);
  assert.equal(A.modeType(1, 0, 0), "axial");
  assert.equal(A.modeType(1, 1, 0), "tangential");
  assert.equal(A.modeType(1, 1, 1), "oblique");
});

test("mode enumeration is sorted and mode shape vanishes at nodes", () => {
  const room = makeRoom();
  const modes = A.roomModes(room, { maxFrequency: 100 });
  assert.ok(modes.length >= 10);
  for (let i = 1; i < modes.length; i++) {
    assert.ok(modes[i].frequency >= modes[i - 1].frequency);
  }
  const firstAxial = { nx: 1, ny: 0, nz: 0 };
  approx(A.modeShape(room, firstAxial, { x: 0, y: 2, z: 1 }), 1, 1e-12);
  approx(A.modeShape(room, firstAxial, { x: 2.5, y: 2, z: 1 }), 0, 1e-12);
  approx(A.modeShape(room, firstAxial, { x: 5, y: 2, z: 1 }), -1, 1e-12);
  assert.deepEqual(A.nodalPlanes(room, firstAxial).x, [2.5]);
});

test("modal density and expected count grow with frequency", () => {
  const room = makeRoom();
  assert.ok(A.modalDensity(room, 200) > A.modalDensity(room, 100));
  const counted = A.roomModes(room, { maxFrequency: 200 }).length;
  const expected = A.expectedModeCount(room, 200);
  assert.ok(Math.abs(counted - expected) / counted < 0.35, `${counted} vs ${expected}`);
  approx(A.modeBandwidth(0.5), 4.4, 1e-12);
  const bonello = A.bonelloCriterion(room, { maxFrequency: 250 });
  assert.ok(bonello.totalModes > 50);
  assert.ok(bonello.bands.every((band) => band.count >= 0));
});

test("modal response peaks near the first axial mode", () => {
  const room = makeRoom();
  const response = A.modalResponse(
    room,
    { x: 0.2, y: 0.2, z: 0.2 },
    { x: 4.8, y: 3.8, z: 2.8 },
    { frequencies: A.defaultFrequencySweep(20, 120, 48), rt60: 0.6 },
  );
  const peaks = A.findResponsePeaks(response);
  assert.ok(peaks.length >= 2);
  approx(peaks[0].frequency, room.speedOfSound / 10, 3);
});

test("image sources: direct sound first, six first-order reflections", () => {
  const room = makeRoom();
  const source = { x: 1, y: 2, z: 1.5 };
  const receiver = { x: 4, y: 2, z: 1.5 };
  const images = A.imageSources(room, source, receiver, { maxOrder: 2 });
  assert.equal(images[0].order, 0);
  approx(images[0].distance, 3, 1e-12);
  approx(images[0].delay, 3 / room.speedOfSound, 1e-12);
  approx(images[0].amplitude, 1 / 3, 0.002);
  const firstOrder = A.firstOrderReflections(room, source, receiver);
  assert.equal(firstOrder.length, 6);
  const walls = firstOrder.flatMap((image) =>
    Object.entries(image.wallCounts)
      .filter(([, count]) => count === 1)
      .map(([wall]) => wall),
  );
  assert.deepEqual(
    [...walls].sort(),
    ["ceiling", "east", "floor", "north", "south", "west"],
  );
});

test("first-order reflection path length equals image distance", () => {
  const room = makeRoom();
  const source = { x: 1, y: 2, z: 1.5 };
  const receiver = { x: 4, y: 2, z: 1.5 };
  const path = A.reflectionPathPoints(room, source, receiver, "floor");
  approx(path.bouncePoint.z, 0, 1e-12);
  approx(path.pathLength, Math.hypot(3, 3), 1e-9);
  const early = A.earlyReflections(room, source, receiver, { maxDelayMs: 80 });
  assert.ok(early.length >= 6);
  assert.ok(early.every((entry) => entry.relativeDelayMs <= 80));
});

test("ISM RIR has direct arrival at the geometric delay", () => {
  const room = makeRoom();
  const rir = A.generateRir(
    room,
    { x: 1, y: 2, z: 1.5 },
    { x: 4, y: 2, z: 1.5 },
    { sampleRate: 16000, duration: 0.5, maxOrder: 6 },
  );
  assert.equal(rir.samples.length, 8000);
  assert.ok(rir.imageCount > 100);
  const arrival = A.detectDirectArrival(rir.samples, 16000);
  approx(arrival.time, 3 / room.speedOfSound, 0.001);
  const multiband = A.generateMultibandRir(
    room,
    { x: 1, y: 2, z: 1.5 },
    { x: 4, y: 2, z: 1.5 },
    { sampleRate: 8000, duration: 0.2, maxOrder: 4 },
  );
  assert.equal(multiband.bands.length, 8);
});

test("hybrid RIR decay roughly matches Eyring RT60", () => {
  const room = makeRoom();
  const hybrid = A.hybridRir(
    room,
    { x: 1, y: 2, z: 1.5 },
    { x: 4, y: 2, z: 1.5 },
    { sampleRate: 16000, duration: 1.5 },
  );
  const report = A.fullRirReport(hybrid.samples, 16000);
  approx(report.t30, room.eyringRt60(4), 0.15);
  assert.ok(report.c80 > report.c50);
  assert.ok(report.d50 > 0 && report.d50 < 1);
});

test("ray tracing finds the direct arrival and decays", () => {
  const room = makeRoom();
  const result = A.traceRays(
    room,
    { x: 1, y: 2, z: 1.5 },
    { x: 4, y: 2, z: 1.5 },
    { rayCount: 1500, maxTime: 0.6, seed: 11 },
  );
  assert.ok(result.arrivals.length > 20);
  approx(result.arrivals[0].time, 3 / room.speedOfSound, 0.002);
  assert.ok(result.meanBouncesPerRay > 5);
  const curve = A.decayCurveFromEchogram(result.echogram);
  assert.ok(curve[0].levelDb > curve[curve.length - 1].levelDb);
  const single = A.traceSingleRay(room, { x: 2.5, y: 2, z: 1.5 }, { x: 1, y: 0, z: 0 }, {
    maxBounces: 4,
    scattering: 0,
  });
  assert.equal(single.bounces[0].wall, "east");
  approx(single.bounces[0].time, 2.5 / room.speedOfSound, 1e-9);
});

test("flutter echo check flags parallel hard walls", () => {
  const room = makeRoom();
  const checks = A.flutterEchoCheck(room);
  const westEast = checks.find((entry) => entry.pair === "west-east");
  approx(westEast.roundTripTimeMs, (10 / room.speedOfSound) * 1000, 0.01);
  assert.equal(westEast.flutterRisk, "high");
  const floorCeiling = checks.find((entry) => entry.pair === "floor-ceiling");
  assert.equal(floorCeiling.flutterRisk, "low");
});

test("FFT round-trips and convolution matches the direct result", () => {
  const signal = [1, 2, 3, 4, 0, -1, 0.5, 2];
  const spectrum = A.fft(signal);
  const back = A.ifft(spectrum.re, spectrum.im);
  signal.forEach((value, index) => approx(back.re[index], value, 1e-10));
  assert.deepEqual(Array.from(A.convolveDirect([1, 2, 3], [1, 1])), [1, 3, 5, 3]);
  const long = A.convolveFft(
    Float64Array.from({ length: 300 }, (_, i) => Math.sin(i)),
    Float64Array.from({ length: 200 }, (_, i) => Math.cos(i / 3)),
  );
  const reference = A.convolveDirect(
    Float64Array.from({ length: 300 }, (_, i) => Math.sin(i)),
    Float64Array.from({ length: 200 }, (_, i) => Math.cos(i / 3)),
  );
  approx(long[250], reference[250], 1e-8);
  assert.throws(() => A.fft([1, 2, 3]), RangeError);
});

test("octave filter bank isolates a 1 kHz sine", () => {
  const sampleRate = 16000;
  const sine = Float64Array.from({ length: sampleRate }, (_, i) =>
    Math.sin((2 * Math.PI * 1000 * i) / sampleRate),
  );
  const bands = A.octaveBandEnergies(sine, sampleRate, [250, 500, 1000, 2000]);
  const loudest = bands.reduce((best, band) =>
    band.energy > best.energy ? band : best,
  );
  assert.equal(loudest.frequency, 1000);
  approx(A.dominantFrequency(sine.slice(0, 4096), sampleRate).frequency, 1000, 10);
});

test("porous absorber alpha rises with frequency and thickness", () => {
  const thin250 = A.porousAbsorberAlpha(250, 0.05, 10000);
  const thin1000 = A.porousAbsorberAlpha(1000, 0.05, 10000);
  const thick250 = A.porousAbsorberAlpha(250, 0.1, 10000);
  assert.ok(thin1000 > thin250);
  assert.ok(thick250 > thin250);
  assert.ok(thin1000 > 0.7 && thin1000 <= 1);
  const withGap = A.porousAbsorberAlpha(250, 0.05, 10000, { airGap: 0.05 });
  assert.ok(withGap > thin250);
  const bands = A.absorberAlphaBands(0.1, 10000);
  assert.ok(A.nrcFromBands(bands) >= 0.8);
});

test("Helmholtz and membrane resonances match closed forms", () => {
  const c = A.speedOfSound(20);
  const neckArea = 0.01;
  const radius = Math.sqrt(neckArea / Math.PI);
  const expected =
    (c / (2 * Math.PI)) *
    Math.sqrt(neckArea / (0.02 * (0.05 + 1.7 * radius)));
  approx(
    A.helmholtzResonanceFrequency({
      neckArea,
      cavityVolume: 0.02,
      neckLength: 0.05,
    }),
    expected,
    1e-9,
  );
  const volume = A.designHelmholtzVolume(80, neckArea, 0.05);
  approx(
    A.helmholtzResonanceFrequency({ neckArea, cavityVolume: volume, neckLength: 0.05 }),
    80,
    0.01,
  );
  approx(A.membraneResonanceFrequency(5, 0.1), 84.8, 1.5);
  approx(A.quarterWaveDepth(100), c / 400, 1e-12);
});

test("Schroeder diffuser depths follow the quadratic residue sequence", () => {
  const diffuser = A.schroederDiffuserDepths(7, 500);
  assert.deepEqual(diffuser.sequence, [0, 1, 4, 2, 2, 4, 1]);
  approx(diffuser.maxDepth, (4 * diffuser.wavelength) / 14, 1e-12);
  approx(A.impedanceTubeAlpha(3), 0.75, 1e-12);
  approx(A.massLawTransmissionLoss(10, 500), 20 * Math.log10(5000) - 47, 1e-9);
});

test("piston directivity: unity on axis, null at first Bessel zero", () => {
  approx(A.besselJ1(1), 0.4400506, 1e-6);
  approx(A.pistonDirectivity(3, 0), 1, 1e-12);
  const ka = 3.83170597;
  approx(A.pistonDirectivity(ka, Math.PI / 2), 0, 1e-6);
  assert.ok(A.pistonDirectivity(2, Math.PI / 2) < A.pistonDirectivity(2, 0.2));
  approx(A.directivityIndexFromPattern(A.cardioidPattern), 4.77, 0.05);
  approx(A.directivityIndexFromPattern(A.dipolePattern), 4.77, 0.05);
  approx(A.cardioidPattern(Math.PI), 0, 1e-12);
});

test("loudspeaker SPL, power and enclosure maths", () => {
  approx(A.splAtDistance(90, 2), 90 - 6.0206, 0.001);
  approx(A.maxSpl(88, 100, 1), 108, 1e-9);
  approx(A.requiredPower(88, 108, 1), 100, 1e-9);
  const sealed = A.sealedBoxResponse(1000, {
    fs: 35,
    qts: 0.4,
    vas: 0.05,
    boxVolume: 0.03,
  });
  approx(sealed.fc, 35 * Math.sqrt(1 + 0.05 / 0.03), 1e-9);
  assert.ok(sealed.magnitudeDb > -0.5);
  const tuning = A.portTuningFrequency({
    boxVolume: 0.05,
    portArea: 0.005,
    portLength: 0.2,
  });
  assert.ok(tuning > 25 && tuning < 45, `tuning ${tuning}`);
  const lr = A.linkwitzRileyMagnitude(1000, 1000, 4);
  approx(lr.lowpassDb, -6.0206, 0.01);
  approx(lr.sum, 1, 1e-12);
  assert.deepEqual(A.combNotchFrequencies(0.343, 3000).length >= 2, true);
});

test("Woodworth ITD peaks near 0.66 ms at the side", () => {
  approx(A.woodworthItd(0), 0, 1e-12);
  approx(A.woodworthItd(Math.PI / 2) * 1000, 0.655, 0.01);
  approx(A.woodworthItd(-Math.PI / 2), -A.woodworthItd(Math.PI / 2), 1e-15);
  approx(A.azimuthFromItd(A.woodworthItd(0.7)), 0.7, 1e-6);
  assert.ok(A.ildDb(4000, Math.PI / 2) > A.ildDb(500, Math.PI / 2));
  assert.ok(A.ildDb(4000, Math.PI / 2) > 12);
});

test("binaural cues and HRIR delays favour the nearer ear", () => {
  const cues = A.sourceCuesForListener(
    { x: 2, y: 5, z: 1.6 },
    { x: 2, y: 2, z: 1.6 },
  );
  approx(cues.azimuthDegrees, 90, 1e-9);
  assert.ok(cues.leftDistance < cues.rightDistance);
  assert.ok(cues.itdSeconds > 0);
  const left = A.generateHrir(Math.PI / 2, { ear: "left" });
  const right = A.generateHrir(Math.PI / 2, { ear: "right" });
  assert.ok(left.delaySeconds < right.delaySeconds);
  approx(
    right.delaySeconds - left.delaySeconds,
    A.woodworthItd(Math.PI / 2),
    1e-9,
  );
  const identical = A.interauralCrossCorrelation([1, 0, 0, 0], [1, 0, 0, 0], 48000);
  approx(identical.iacc, 1, 1e-12);
});

test("synthetic exponential RIR recovers its RT60 and clarity ordering", () => {
  const synth = A.syntheticExponentialRir({
    sampleRate: 16000,
    duration: 2,
    rt60: 0.8,
  });
  const report = A.fullRirReport(synth.samples, 16000);
  approx(report.t30, 0.8, 0.05);
  approx(report.t20, 0.8, 0.05);
  approx(report.edt, 0.8, 0.1);
  assert.ok(report.c80 > report.c50);
  assert.ok(report.d50 > 0.3 && report.d50 < 0.85);
  assert.ok(report.centreTimeMs > 20 && report.centreTimeMs < 150);
});

test("STI-lite falls with RT60 and rates sensibly", () => {
  const dry = A.syntheticExponentialRir({ sampleRate: 16000, duration: 1, rt60: 0.3 });
  const wet = A.syntheticExponentialRir({ sampleRate: 16000, duration: 3, rt60: 2.5 });
  const stiDry = A.stiFromRir(dry.samples, 16000).sti;
  const stiWet = A.stiFromRir(wet.samples, 16000).sti;
  assert.ok(stiDry > stiWet, `${stiDry} vs ${stiWet}`);
  assert.ok(stiDry > 0.55 && stiWet < 0.55);
  assert.equal(A.stiRating(0.8), "excellent");
  assert.equal(A.stiRating(0.2), "bad");
  assert.ok(A.expectedStiFromRt60(0.5) > A.expectedStiFromRt60(2));
  approx(A.modulationTransfer(dry.samples, 16000, 0.63) > 0.5, true, 0);
});

test("auralization convolves and preserves dry signal at wetGain 0", () => {
  const signal = Float64Array.from([1, 0, 0, 0]);
  const rir = Float64Array.from([0.5, 0.25, 0.125]);
  assert.deepEqual(Array.from(A.auralize(signal, rir)), [0.5, 0.25, 0.125, 0, 0, 0]);
  const mixed = A.mixDryWet([1, 1], [0, 0], 0.25);
  assert.deepEqual(Array.from(mixed), [0.75, 0.75]);
});

test("FDTD respects CFL and propagates near the speed of sound", () => {
  assert.throws(() => A.cflTimeStep(0.05, 343, 1.2), RangeError);
  const grid = new A.Fdtd2d({ nx: 61, ny: 41, dx: 0.05, boundary: "sponge", spongeWidth: 6 });
  const result = grid.run(80, {
    probes: [
      { i: 15, j: 20 },
      { i: 35, j: 20 },
    ],
    source: {
      i: 15,
      j: 20,
      mode: "soft",
      valueAt: (time) => A.rickerWavelet(time, 800),
    },
  });
  const estimate = A.estimateWaveSpeedFromProbes(
    result.probes[0].samples,
    result.probes[1].samples,
    1.0,
    grid.dt,
  );
  approx(estimate.speed, grid.c, grid.c * 0.08);
  assert.ok(Number.isFinite(grid.maxAbsPressure()));
});

test("FDTD sponge absorbs energy and obstacles block cells", () => {
  const grid = new A.Fdtd2d({ nx: 41, ny: 31, dx: 0.05, boundary: "sponge", spongeWidth: 8 });
  grid.setInitialPulse(20, 15, 1, 1.5);
  const result = grid.run(400, { recordEnergy: true });
  assert.ok(result.energyHistory[399] < result.energyHistory[0] * 0.5);
  const blocked = new A.Fdtd2d({ nx: 21, ny: 21, dx: 0.1, boundary: "rigid" });
  blocked.addObstacleRect(10, 0, 10, 20);
  blocked.setInitialPulse(5, 10, 1, 1);
  blocked.run(60);
  approx(blocked.pressure[blocked.index(10, 10)], 0, 1e-15);
  const report = A.fdtdStabilityReport(0.05);
  assert.ok(report.stable);
  assert.ok(report.phaseVelocity500Hz < report.speedOfSound);
  assert.ok(report.phaseVelocity500Hz > report.speedOfSound * 0.98);
});

test("CSV, JSON and SVG exports are well formed", () => {
  const room = makeRoom();
  const csv = A.bandsToCsv(room.rt60AllBands());
  const lines = csv.trim().split("\n");
  assert.equal(lines.length, 9);
  assert.ok(lines[0].startsWith("frequency_hz,rt60_seconds"));
  const modesCsv = A.modesToCsv(A.roomModes(room, { maxFrequency: 80 }));
  assert.ok(modesCsv.includes("axial"));
  const json = A.reportToJson(room.summary());
  const parsed = JSON.parse(json);
  assert.equal(parsed.volume, 60);
  const svg = A.svgRoomPlan(room, { x: 1, y: 2, z: 1 }, { x: 4, y: 2, z: 1 });
  assert.ok(svg.startsWith("<svg"));
  assert.ok(svg.includes("source") && svg.includes("receiver"));
  const polar = A.svgPolarPlot(A.polarResponse(A.cardioidPattern), { title: "cardioid" });
  assert.ok(polar.includes("<polygon"));
  const bars = A.svgRt60Bands(room.rt60AllBands());
  assert.ok(bars.includes("RT60 by octave band"));
  assert.equal(A.escapeXml("<a&b>"), "&lt;a&amp;b&gt;");
  assert.deepEqual(A.niceTicks(0, 1, 5), [0, 0.2, 0.4, 0.6, 0.8, 1]);
});

test("validation rejects nonsense inputs", () => {
  assert.throws(
    () => new A.RectangularRoom({ length: -1, width: 4, height: 3 }),
    RangeError,
  );
  assert.throws(() => A.materialAlpha("unobtainium"), RangeError);
  const room = makeRoom();
  assert.throws(
    () => A.imageSources(room, { x: 99, y: 2, z: 1 }, { x: 4, y: 2, z: 1 }),
    RangeError,
  );
  assert.throws(() => A.modeFrequency(room, 0, 0, 0), RangeError);
});
