import test from "node:test";
import assert from "node:assert/strict";
import * as r from "../src/rhythm2/index.mjs";

function simpleChart() {
  return r.createChart({
    id: "test-cloud",
    title: "Testowa chmurka",
    lanes: 4,
    bpm: 120,
    notes: [
      { beat: 0, lane: 0, type: "tap" },
      { beat: 1, lane: 1, type: "tap" },
      { beat: 2, lane: 2, type: "hold", durationBeats: 2 },
      { beat: 4, lane: 3, type: "flick", direction: "up" },
      { beat: 5, lane: 0, type: "slide", durationBeats: 2, endLane: 2 },
      { beat: 8, lane: 1, type: "tap" },
    ],
  });
}

test("rng is deterministic and gaussian is sane", () => {
  const a = r.createRng(42);
  const b = r.createRng(42);
  assert.deepEqual([a(), a(), a()], [b(), b(), b()]);
  const rng = r.createRng(7);
  const samples = Array.from({ length: 4000 }, () => r.gaussian(rng, 0, 1));
  assert.ok(Math.abs(r.mean(samples)) < 0.08);
  assert.ok(Math.abs(r.stddev(samples) - 1) < 0.08);
});

test("util stats, queue, emitter, colors", () => {
  assert.equal(r.median([3, 1, 2]), 2);
  assert.equal(r.percentile([0, 10], 0.5), 5);
  const queue = new r.PriorityQueue((a, b) => a - b);
  [5, 1, 4, 2].forEach((n) => queue.push(n));
  assert.deepEqual([queue.pop(), queue.pop(), queue.pop()], [1, 2, 4]);
  const emitter = new r.Emitter();
  let seen = 0;
  emitter.once("x", () => { seen += 1; });
  emitter.emit("x");
  emitter.emit("x");
  assert.equal(seen, 1);
  assert.equal(r.lerpColor("#000000", "#ffffff", 0.5), "#808080");
  assert.equal(r.formatScore(123), "0000123");
});

test("bpm map converts beats and time with tempo change", () => {
  const map = new r.BpmMap([{ beat: 0, bpm: 120 }, { beat: 4, bpm: 60 }], 0.5);
  assert.equal(map.beatToTime(0), 0.5);
  assert.equal(map.beatToTime(4), 2.5);
  assert.equal(map.beatToTime(6), 4.5);
  assert.ok(Math.abs(map.timeToBeat(4.5) - 6) < 1e-9);
  assert.equal(map.bpmAtBeat(5), 60);
  assert.equal(r.tempoChangeSummary(map)[0].kind, "slowdown");
});

test("time signatures and metronome", () => {
  const signatures = new r.TimeSignatureMap([{ beat: 0, numerator: 3, denominator: 4 }]);
  assert.equal(signatures.beatsPerMeasureAt(0), 3);
  assert.deepEqual(signatures.measureInfo(7), { measure: 2, beatInMeasure: 1, beatsPerMeasure: 3, measureStartBeat: 6 });
  const metronome = new r.Metronome(new r.BpmMap([{ beat: 0, bpm: 120 }]), signatures);
  const ticks = metronome.ticksBetween(0, 1.5);
  assert.equal(ticks.length, 4);
  assert.equal(ticks[3].accent, true);
});

test("judge windows and grades", () => {
  assert.equal(r.judgeForDelta(0.04), "perfect");
  assert.equal(r.judgeForDelta(-0.08), "great");
  assert.equal(r.judgeForDelta(0.13), "good");
  assert.equal(r.judgeForDelta(0.2), "miss");
  assert.equal(r.judgeForDelta(0.05, r.STRICT_WINDOWS), "great");
  assert.equal(r.gradeForAccuracy(1, true, true), "SS");
  assert.equal(r.gradeForAccuracy(0.96), "A");
  assert.equal(r.timingLabel(-0.05), "early");
});

test("offset calibration rejects outliers", () => {
  const samples = [0.02, 0.021, 0.019, 0.02, 0.022, 0.5, -0.4];
  const result = r.calibrateOffset(samples);
  assert.ok(Math.abs(result.offset - 0.02) < 0.003);
  assert.ok(result.rejected >= 2);
  const calibrator = new r.OffsetCalibrator(0.5);
  calibrator.start(10);
  calibrator.tap(10.03);
  calibrator.tap(10.53);
  calibrator.tap(11.03);
  assert.ok(Math.abs(calibrator.result().offset - 0.03) < 0.001);
});

test("chart validation catches overlaps and bad lanes", () => {
  const chart = simpleChart();
  assert.equal(r.validateChart(chart).valid, true);
  const bad = r.createChart({ lanes: 4, bpm: 120, notes: [{ beat: 0, lane: 9, type: "tap" }] });
  assert.equal(r.validateChart(bad).valid, false);
  const overlap = r.createChart({
    lanes: 4,
    bpm: 120,
    notes: [
      { beat: 0, lane: 0, type: "hold", durationBeats: 2 },
      { beat: 1, lane: 0, type: "tap" },
    ],
  });
  assert.ok(r.validateChart(overlap).errors.some((e) => e.includes("inside hold")));
});

test("chart text roundtrip preserves notes and bpm", () => {
  const chart = simpleChart();
  chart.bpmMap.addSegment(4, 150);
  const text = r.serializeChartText(chart);
  const parsed = r.parseChartText(text);
  assert.equal(parsed.title, chart.title);
  assert.equal(parsed.notes.length, chart.notes.length);
  assert.equal(parsed.bpmMap.bpmAtBeat(5), 150);
  assert.equal(parsed.notes.find((n) => n.type === "slide").endLane, 2);
  assert.equal(parsed.notes.find((n) => n.type === "flick").direction, "up");
});

test("chart json roundtrip and hash stability", () => {
  const chart = simpleChart();
  const parsed = r.parseChartJson(r.serializeChartJson(chart));
  assert.equal(r.chartHash(parsed), r.chartHash(chart));
  const mirrored = r.mirrorChart(chart);
  assert.notEqual(r.chartHash(mirrored), r.chartHash(chart));
  assert.equal(mirrored.notes[0].lane, 3);
});

test("chart stats, difficulty and patterns", () => {
  const chart = r.generatePatternChart({ seed: 42, bars: 12, lanes: 6, density: 0.7 });
  const stats = r.chartStats(chart);
  assert.ok(stats.totalNotes > 30);
  assert.equal(stats.laneCounts.length, 6);
  const difficulty = r.estimateDifficulty(chart);
  assert.ok(difficulty.level >= 1 && difficulty.level <= 15);
  const patterns = r.detectPatterns(chart);
  assert.ok(patterns.holds >= 0);
  assert.ok(r.hardestSection(chart, 16));
});

test("pattern generator supports 4/6/8 lanes deterministically", () => {
  for (const lanes of [4, 6, 8]) {
    const a = r.generatePatternChart({ seed: 9, lanes, bars: 8 });
    const b = r.generatePatternChart({ seed: 9, lanes, bars: 8 });
    assert.equal(r.chartHash(a), r.chartHash(b));
    assert.equal(r.validateChart(a).valid, true);
    assert.ok(a.notes.every((note) => note.lane < lanes));
  }
});

test("perfect play gives SS full combo", () => {
  const chart = simpleChart();
  const { results } = r.playInputs(chart, r.perfectInputsForChart(chart));
  assert.equal(results.grade, "SS");
  assert.equal(results.fullCombo, true);
  assert.equal(results.allPerfect, true);
  assert.equal(results.counts.perfect, chart.notes.length);
  assert.equal(results.ghostTaps, 0);
});

test("misses break combo and health drops", () => {
  const chart = simpleChart();
  const { results } = r.playInputs(chart, []);
  assert.equal(results.counts.miss, chart.notes.length);
  assert.equal(results.maxCombo, 0);
  assert.ok(results.health < 70);
  assert.equal(results.cleared, false);
});

test("early/late timing is recorded", () => {
  const chart = r.createChart({ lanes: 4, bpm: 120, notes: [{ beat: 2, lane: 0, type: "tap" }, { beat: 4, lane: 1, type: "tap" }] });
  const inputs = [
    { kind: "down", lane: 0, time: 0.94 },
    { kind: "down", lane: 1, time: 2.07 },
  ];
  const { results } = r.playInputs(chart, inputs);
  assert.equal(results.timing.early, 1);
  assert.equal(results.timing.late, 1);
  assert.equal(results.counts.great, 2);
});

test("hold released early is a miss, held hold completes", () => {
  const chart = r.createChart({ lanes: 4, bpm: 120, notes: [{ beat: 0, lane: 0, type: "hold", durationBeats: 4 }] });
  const dropped = r.playInputs(chart, [{ kind: "down", lane: 0, time: 0 }, { kind: "up", lane: 0, time: 0.5 }]);
  assert.equal(dropped.results.counts.miss, 1);
  const held = r.playInputs(chart, [{ kind: "down", lane: 0, time: 0 }, { kind: "up", lane: 0, time: 2 }]);
  assert.equal(held.results.counts.perfect, 1);
  assert.ok(held.results.score > 300);
});

test("flick direction matters", () => {
  const chart = r.createChart({ lanes: 4, bpm: 120, notes: [{ beat: 0, lane: 0, type: "flick", direction: "left" }] });
  const wrong = r.playInputs(chart, [{ kind: "flick", lane: 0, direction: "right", time: 0 }]);
  assert.equal(wrong.results.counts.good, 1);
  const right = r.playInputs(chart, [{ kind: "flick", lane: 0, direction: "left", time: 0 }]);
  assert.equal(right.results.counts.perfect, 1);
});

test("slide must be followed to end lane", () => {
  const chart = r.createChart({ lanes: 4, bpm: 120, notes: [{ beat: 0, lane: 0, type: "slide", durationBeats: 4, endLane: 3 }] });
  const followed = r.playInputs(chart, [
    { kind: "down", lane: 0, time: 0 },
    { kind: "slide", lane: 3, time: 1 },
    { kind: "up", lane: 3, time: 2 },
  ]);
  assert.equal(followed.results.counts.perfect, 1);
  const ignored = r.playInputs(chart, [{ kind: "down", lane: 0, time: 0 }]);
  assert.equal(ignored.results.counts.miss, 1);
});

test("game pause/resume and fever activation", () => {
  const chart = r.generatePatternChart({ seed: 3, bars: 16, lanes: 4, density: 0.8 });
  const game = new r.RhythmGame(chart);
  game.start(0);
  assert.equal(game.pause(1), true);
  assert.equal(game.resume(3), true);
  assert.equal(game.totalPausedSeconds, 2);
  const { results } = r.playInputs(chart, r.perfectInputsForChart(chart));
  assert.ok(results.feverActivations >= 1);
});

test("synth song and onset detection find the beat", () => {
  const song = r.generateSynthSong({ bpm: 128, bars: 4, seed: 11 });
  assert.ok(song.signal.length > 0);
  const analysis = r.analyzeSignal(song.signal, song.sampleRate);
  assert.ok(analysis.peak > 0.5);
  const onsets = r.detectOnsets(song.signal, song.sampleRate);
  assert.ok(onsets.length >= 12);
  const estimate = r.estimateBpmFromOnsets(onsets);
  assert.ok(Math.abs(estimate.bpm - 128) <= 4, `estimated ${estimate.bpm}`);
  const expected = [...new Set(song.events.filter((e) => e.kind === "kick").map((e) => e.time))];
  const accuracy = r.onsetAccuracy(onsets, expected, 0.08);
  assert.ok(accuracy.recall >= 0.7, `recall ${accuracy.recall}`);
});

test("audio-lite chart generation produces valid chart", () => {
  const song = r.generateSynthSong({ bpm: 120, bars: 6, seed: 4 });
  const { chart, onsets } = r.generateChartFromAudio(song.signal, song.sampleRate, { bpm: 120, lanes: 6 });
  assert.ok(onsets.length > 0);
  assert.ok(chart.notes.length > 8);
  assert.equal(r.validateChart(chart).valid, true);
  assert.equal(chart.lanes, 6);
});

test("goertzel detects dominant frequency band", () => {
  const signal = r.sineWave(1000, 0.2, 8000, 0.8);
  const frame = signal.slice(0, 256);
  const at1000 = r.goertzelPower(frame, 1000, 8000);
  const at250 = r.goertzelPower(frame, 250, 8000);
  assert.ok(at1000 > at250 * 5);
});

test("replay is deterministic and verifiable", () => {
  const chart = simpleChart();
  const inputs = r.perfectInputsForChart(chart);
  const replay = r.createReplay(chart, inputs, { playerName: "test" });
  const verification = r.verifyReplay(chart, replay);
  assert.equal(verification.valid, true);
  const again = r.runReplay(chart, r.parseReplay(r.serializeReplay(replay)));
  assert.equal(again.hash, replay.resultHash);
  const tampered = { ...replay, inputs: replay.inputs.slice(1) };
  assert.equal(r.verifyReplay(chart, tampered).valid, false);
});

test("replay delta encoding roundtrips", () => {
  const chart = simpleChart();
  const inputs = r.perfectInputsForChart(chart);
  const decoded = r.decodeInputsDelta(r.encodeInputsDelta(inputs));
  assert.equal(decoded.length, inputs.length);
  assert.equal(decoded[0].kind, inputs[0].kind);
  assert.ok(Math.abs(decoded.at(-1).time - inputs.at(-1).time) < 0.001);
  assert.equal(r.findFirstDivergence({ inputs }, { inputs: decoded.slice(1) }).index, 0);
});

test("bot profiles: master beats sleepy cloud on average", () => {
  const chart = r.chartForStage("sata-snack");
  const master = r.simulateBotMany(chart, "stampMaster", 16, 5);
  const sleepy = r.simulateBotMany(chart, "sleepyCloud", 16, 5);
  assert.ok(master.meanAccuracy > sleepy.meanAccuracy + 0.1);
  assert.ok(master.clearRate >= sleepy.clearRate);
});

test("bot error distribution matches profile roughly", () => {
  const chart = r.generatePatternChart({ seed: 8, bars: 24, lanes: 4 });
  const bot = r.createBot("afternoonFriend", 99);
  const { errors } = bot.inputsForChart(chart);
  const analysis = r.analyzeErrors(errors);
  assert.ok(analysis.count > 40);
  assert.ok(analysis.stddev > 0.015 && analysis.stddev < 0.07);
  assert.ok(analysis.withinPerfectRate > 0.6);
});

test("bot learning improves skill factor", () => {
  const bot = r.createBot("sataDreamer", 1);
  const before = bot.skillFactor();
  bot.train(5, 0.9);
  assert.ok(bot.skillFactor() < before);
  assert.equal(bot.describe().name, "sataDreamer");
});

test("campaign unlocks, stamps, stars and coins", () => {
  const progress = new r.PlayerProgress();
  assert.equal(progress.isUnlocked("cloud-morning"), true);
  assert.equal(progress.isUnlocked("sata-snack"), false);
  const chart = r.chartForStage("cloud-morning");
  const { results } = r.playInputs(chart, r.perfectInputsForChart(chart));
  const record = progress.recordResult("cloud-morning", results);
  assert.equal(record.firstClear, true);
  assert.equal(record.stars, 3);
  assert.equal(record.stampEarned, "cloud");
  assert.ok(record.newlyUnlocked.includes("sata-snack"));
  assert.ok(progress.coins > 0);
  assert.ok(progress.achievements.has("first-clear"));
  assert.equal(progress.nextStage(), "sata-snack");
});

test("shop buy and equip with coins", () => {
  const progress = new r.PlayerProgress({ coins: 500 });
  const bought = progress.buyItem("sata-note-skin");
  assert.equal(bought.ok, true);
  assert.equal(progress.buyItem("sata-note-skin").ok, false);
  assert.equal(progress.equipItem("sata-note-skin").ok, true);
  assert.equal(progress.equipped.noteSkin, "sata-note-skin");
  const poor = new r.PlayerProgress({ coins: 10 });
  assert.equal(poor.buyItem("teacup-mascot").reason, "not-enough-coins");
});

test("progress serialization roundtrip", () => {
  const progress = new r.PlayerProgress({ coins: 123 });
  progress.stamps.sata = 2;
  const restored = r.PlayerProgress.fromJSON(JSON.stringify(progress.toJSON()));
  assert.equal(restored.coins, 123);
  assert.equal(restored.totalStamps(), 2);
});

test("daily challenge is deterministic", () => {
  const a = r.dailyChallenge("2026-12-27");
  const b = r.dailyChallenge("2026-12-27");
  assert.equal(a.seed, b.seed);
  assert.equal(r.chartHash(a.chart), r.chartHash(b.chart));
  assert.ok(a.chart.notes.length > 0);
  assert.equal(r.weeklyChallenge("2026-W52").days.length, 7);
});

test("render commands cover lanes notes hud", () => {
  const chart = simpleChart();
  const game = new r.RhythmGame(chart);
  game.start(0);
  game.inputDown(0, 0);
  const { commands, layout } = r.buildRenderCommands(game, 0.4);
  assert.equal(layout.laneCenters.length, 4);
  assert.deepEqual(r.validateCommands(commands), []);
  const byLayer = r.countCommandsByLayer(commands);
  assert.ok(byLayer.lanes > 0);
  assert.ok(byLayer.hud > 0);
  assert.ok(commands.some((c) => c.type === "text" && c.text.includes("PERFECT")));
});

test("particles and results/menu commands", () => {
  const particles = new r.ParticleSystem();
  particles.burst(100, 100, { count: 20, seed: 1 });
  assert.equal(particles.commands().length, 20);
  particles.update(2);
  assert.equal(particles.commands().length, 0);
  const chart = simpleChart();
  const { results } = r.playInputs(chart, r.perfectInputsForChart(chart));
  const resultsCommands = r.resultsCommands(results);
  assert.ok(resultsCommands.some((c) => c.text === "SS"));
  const progress = new r.PlayerProgress();
  const menu = r.menuCommands(progress.summary(), r.campaignMap(progress));
  assert.ok(menu.some((c) => c.stageId === "cloud-morning"));
});

test("party simulation ranks players", () => {
  const chart = r.chartForStage("afternoon-tea");
  const party = r.simulateParty(chart, [
    { name: "senna", profile: "sleepyCloud", seed: 1 },
    { name: "mistrzyni", profile: "stampMaster", seed: 2 },
  ]);
  assert.equal(party.ranking.length, 2);
  assert.equal(party.ranking[0].rank, 1);
  assert.ok(party.meanAccuracy > 0);
});

test("tournament and campaign run end to end", () => {
  const charts = [r.chartForStage("cloud-morning"), r.chartForStage("sata-snack")];
  const tournament = r.simulateTournament(charts, [
    { name: "a", profile: "stampMaster", seed: 1 },
    { name: "b", profile: "sleepyCloud", seed: 2 },
  ]);
  assert.equal(tournament.rounds.length, 2);
  assert.ok(tournament.champion);
  const progress = new r.PlayerProgress();
  const run = r.simulateCampaignRun(progress, "stampMaster", 7);
  assert.ok(run.played.length >= 3);
  assert.ok(run.summary.totalStamps >= 3);
});

test("balance report and end-to-end demo", () => {
  const chart = r.chartForStage("cloud-morning");
  const report = r.balanceReport(chart, 8);
  assert.ok(report.byProfile.stampMaster.meanAccuracy > report.byProfile.sleepyCloud.meanAccuracy);
  const demo = r.endToEndDemo({ stageId: "cloud-morning", seed: 3 });
  assert.equal(demo.perfectResults.grade, "SS");
  assert.equal(demo.verification.valid, true);
});

test("createRhythm2 facade", () => {
  const app = r.createRhythm2({ stageId: "cloud-morning" });
  app.start(0);
  const rendered = app.render(0.5);
  assert.ok(rendered.commands.length > 10);
  assert.equal(app.results().chartId, "cloud-morning");
  assert.equal(r.RHYTHM2_VERSION, "1.0.0");
});

test("thin/densify/scale chart transforms stay valid", () => {
  const chart = r.generatePatternChart({ seed: 12, bars: 8, lanes: 4 });
  assert.ok(r.thinChart(chart, 0.3, 1).notes.length <= chart.notes.length);
  assert.ok(r.densifyChart(chart, 2, 1).notes.length >= chart.notes.length);
  const faster = r.scaleChartTempo(chart, 1.5);
  assert.ok(r.chartDurationSeconds(faster) < r.chartDurationSeconds(chart));
});
