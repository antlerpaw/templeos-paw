import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Timeline, createTimeline, clipEnd, sourceTimeAt,
  formatTimecode, parseTimecode, parseDuration, formatDuration, snapToFrame,
  mergeRanges, invertRanges, beatTimes, quantizeToBeat, parseClock, formatClock,
  ColorGrade, parseHex, toHex, rgbToHsl, hslToRgb, buildLUT, applyLUT,
  serializeCubeLUT, histogram, exposureStats, chromaKeyAlpha,
  KeyframeTrack, applyEasing, cubicBezier, createEffect, evaluateEffectStack,
  kenBurnsEffect, fadeEffect, createTransition, evaluateTransition, transitionWindow,
  effectPreset, shakeEffect,
  dbToGain, gainToDb, panLaw, fadeGain, crossfadeGains, DuckingProcessor,
  duckingEnvelope, envelopeGainAt, AudioMixer, analyzePeaks, normalizeGainDb,
  mixBuffers, detectSilence, speechSegments, compressorGainReductionDb,
  biquadCoefficients, applyBiquad, generateTone, integratedLoudnessDb,
  parseSRT, serializeSRT, parseVTT, serializeVTT, serializeASS, SubtitleTrack,
  cuesFromTranscript, wordTimings, karaokeCues, balanceLines, detectSubtitleFormat,
  evaluateTimelineAt, PlaybackEngine, activeTransitionAt, findGapsInVideo, posterFrameTime,
  buildExportPlan, buildFFmpegArgs, buildSegments, chunkPlan, fitDimensions,
  cropToAspect, estimateFileSizeBytes, deliveryChecklist, recommendedBitrateKbps,
  Project, createProject, CommandStack, SnapshotHistory, migrateProject,
  duplicateProject, projectSummary,
} from '../src/videoedit/index.js';

const approx = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} !~= ${b}`);

function sampleTimeline() {
  const tl = createTimeline({ fps: 25 });
  const [v1, a1] = tl.tracks;
  const c1 = tl.addClip(v1.id, { name: 'intro', sourceId: 's1', start: 0, duration: 4, inPoint: 2, sourceDuration: 20 });
  const c2 = tl.addClip(v1.id, { name: 'main', sourceId: 's2', start: 4, duration: 6, sourceDuration: 30 });
  const music = tl.addClip(a1.id, { name: 'music', sourceId: 'm1', start: 0, duration: 10, volumeDb: -12, fadeIn: 1, fadeOut: 2 });
  return { tl, v1, a1, c1, c2, music };
}

test('timecode round trip and frame snapping', () => {
  assert.equal(formatTimecode(3661.48, 25), '01:01:01:12');
  approx(parseTimecode('01:01:01:12', 25), 3661.48);
  assert.equal(formatTimecode(0, 30), '00:00:00:00');
  assert.throws(() => parseTimecode('00:00:00:25', 25));
  approx(snapToFrame(1.03, 25), 1.04);
  assert.equal(formatClock(61.5), '00:01:01.500');
  approx(parseClock('00:01:01,500'), 61.5);
});

test('duration parsing and ranges', () => {
  approx(parseDuration('1h 2m 3.5s'), 3723.5);
  approx(parseDuration('90s'), 90);
  approx(parseDuration(42), 42);
  assert.equal(formatDuration(3723), '1h 2m 3s');
  const merged = mergeRanges([{ start: 0, duration: 2 }, { start: 1, duration: 3 }, { start: 10, duration: 1 }]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].duration, 4);
  const gaps = invertRanges([{ start: 1, duration: 2 }], { start: 0, duration: 5 });
  assert.deepEqual(gaps.map((g) => [g.start, g.duration]), [[0, 1], [3, 2]]);
});

test('beat grid quantize', () => {
  assert.deepEqual(beatTimes(120, 2), [0, 0.5, 1, 1.5, 2]);
  approx(quantizeToBeat(0.62, 120), 0.5);
  approx(quantizeToBeat(0.62, 120, 0, 1, 0.5), 0.56);
});

test('color conversions and grade', () => {
  assert.deepEqual(parseHex('#ff8000').map((v) => Math.round(v * 255)), [255, 128, 0]);
  assert.equal(toHex([1, 0.5, 0]), '#ff8000');
  const hsl = rgbToHsl([1, 0, 0]);
  approx(hsl[0], 0); approx(hsl[1], 1); approx(hsl[2], 0.5);
  const back = hslToRgb([120, 1, 0.25]);
  approx(back[1], 0.5, 1e-9);
  const bw = ColorGrade.preset('bw').applyToPixel([1, 0, 0]);
  approx(bw[0], bw[1], 1e-9); approx(bw[1], bw[2], 1e-9);
  const bright = new ColorGrade({ exposure: 1 }).applyToPixel([0.25, 0.25, 0.25]);
  approx(bright[0], 0.5, 0.02);
  const mid = ColorGrade.interpolate(ColorGrade.preset('neutral'), new ColorGrade({ saturation: -1 }), 1);
  const gray = mid.applyToPixel([0.2, 0.6, 0.9]);
  approx(gray[0], gray[2], 1e-9);
  assert.match(ColorGrade.preset('warm').toCssFilter(), /saturate/);
  assert.deepEqual(new ColorGrade().validate(), []);
});

test('LUT build/apply/cube and scopes', () => {
  const grade = ColorGrade.preset('tealOrange');
  const lut = buildLUT(grade, 9);
  const direct = grade.applyToPixel([0.3, 0.5, 0.7]);
  const viaLut = applyLUT(lut, [0.3, 0.5, 0.7]);
  for (let i = 0; i < 3; i += 1) approx(viaLut[i], direct[i], 0.03);
  const cube = serializeCubeLUT(lut, 'test');
  assert.match(cube, /LUT_3D_SIZE 9/);
  assert.equal(cube.trim().split('\n').length, 2 + 729);
  const hist = histogram([[1, 0, 0], [0, 1, 0]], 4);
  assert.equal(hist.count, 2);
  assert.equal(hist.r[3], 1);
  const stats = exposureStats([[0, 0, 0], [1, 1, 1]]);
  approx(stats.mean, 0.5);
  approx(chromaKeyAlpha([0, 1, 0], [0, 1, 0]), 0);
  approx(chromaKeyAlpha([1, 0, 0], [0, 1, 0]), 1);
});

test('easings and cubic bezier', () => {
  approx(applyEasing('linear', 0.3), 0.3);
  approx(applyEasing('easeInQuad', 0.5), 0.25);
  approx(applyEasing('easeOutBounce', 1), 1, 1e-9);
  const ease = cubicBezier(0.42, 0, 0.58, 1);
  approx(ease(0), 0, 1e-6); approx(ease(1), 1, 1e-6); approx(ease(0.5), 0.5, 1e-4);
  assert.throws(() => applyEasing('nope', 0.5));
});

test('keyframe track interpolation, hold, trim, scale', () => {
  const track = new KeyframeTrack();
  track.add(0, 0, { easing: 'linear' });
  track.add(2, 100, { easing: 'linear' });
  track.add(4, 100);
  approx(track.valueAt(1), 50);
  approx(track.valueAt(-5), 0);
  approx(track.valueAt(99), 100);
  const vec = new KeyframeTrack([{ time: 0, value: [0, 10], easing: 'linear' }, { time: 1, value: [10, 20] }]);
  assert.deepEqual(vec.valueAt(0.5), [5, 15]);
  const hold = new KeyframeTrack([{ time: 0, value: 'a', interpolation: 'hold' }, { time: 1, value: 'b' }]);
  assert.equal(hold.valueAt(0.9), 'a');
  const trimmed = track.trimToRange(1, 3);
  approx(trimmed.valueAt(0), 50);
  approx(trimmed.valueAt(2), 100);
  track.scale(2);
  approx(track.valueAt(2), 50);
  assert.equal(track.sample(3, 0, 8).length, 3);
});

test('effects stack, presets, ken burns, fade', () => {
  const kb = kenBurnsEffect(4, { fromScale: 1, toScale: 1.2 });
  const stack = evaluateEffectStack([kb, createEffect('blur', { radius: 4 }), fadeEffect(4, 1, 1)], 2);
  approx(stack.transform.scale, 1.1, 0.02);
  assert.match(stack.cssFilter, /blur\(4px\)/);
  approx(stack.opacity, 1, 1e-9);
  const fading = evaluateEffectStack([fadeEffect(4, 1, 1)], 0.5);
  assert.ok(fading.opacity > 0 && fading.opacity < 1);
  assert.ok(effectPreset('cinematic', 5).length >= 3);
  const shake = shakeEffect(1, 8, 10, 42);
  assert.ok(shake.keyframes.x.length >= 10);
  assert.throws(() => createEffect('nope'));
});

test('transitions evaluate', () => {
  const fade = createTransition('crossfade', 1);
  const mid = evaluateTransition(fade, 0.5);
  approx(mid.outgoing.opacity, 0.5, 0.01);
  approx(mid.incoming.opacity, 0.5, 0.01);
  const dip = evaluateTransition(createTransition('dipBlack', 1, { easing: 'linear' }), 0.5);
  approx(dip.outgoing.dipAmount, 1);
  const wipe = evaluateTransition(createTransition('wipeLeft', 1, { easing: 'linear' }), 0.25);
  assert.equal(wipe.incoming.clip.direction, 'left');
  approx(wipe.incoming.clip.amount, 0.25);
  const slide = evaluateTransition(createTransition('slideLeft', 1, { easing: 'linear' }), 1);
  approx(slide.incoming.x, 0);
  assert.deepEqual(transitionWindow(10, fade), { start: 9.5, end: 10.5, duration: 1 });
  assert.equal(createTransition('cut', 2).duration, 0);
});

test('timeline add, overlap guard, clipsAt, duration', () => {
  const { tl, v1, c1 } = sampleTimeline();
  assert.equal(tl.duration(), 10);
  assert.equal(tl.clipsAt(2, 'video')[0].clip.id, c1.id);
  assert.equal(tl.clipsAt(5, 'video')[0].clip.name, 'main');
  assert.throws(() => tl.addClip(v1.id, { start: 2, duration: 1 }));
  approx(sourceTimeAt(c1, 1), 3);
  assert.equal(clipEnd(c1), 4);
  assert.deepEqual(tl.validate(), []);
  assert.equal(tl.stats().clips, 3);
});

test('trim, split, ripple delete, insert ripple', () => {
  const { tl, v1, c1, c2 } = sampleTimeline();
  tl.trimClip(c1.id, 'start', 1);
  assert.equal(c1.start, 1);
  assert.equal(c1.inPoint, 3);
  assert.equal(c1.duration, 3);
  tl.trimClip(c1.id, 'start', 0);
  const [left, right] = tl.splitClip(c2.id, 7);
  assert.equal(left.duration, 3);
  assert.equal(right.start, 7);
  assert.equal(right.duration, 3);
  assert.equal(right.inPoint, 3);
  tl.rippleDelete(left.id);
  assert.equal(right.start, 4);
  const inserted = tl.insertClipRipple(v1.id, { name: 'insert', duration: 2 }, 4);
  assert.equal(inserted.start, 4);
  assert.equal(right.start, 6);
  assert.deepEqual(tl.validate(), []);
});

test('ripple trim shifts following clips', () => {
  const { tl, c1, c2 } = sampleTimeline();
  tl.trimClip(c1.id, 'end', 3, { ripple: true });
  assert.equal(c1.duration, 3);
  assert.equal(c2.start, 3);
  tl.trimClip(c1.id, 'end', 5, { ripple: true });
  assert.equal(c2.start, 5);
});

test('roll, slip, slide edits', () => {
  const { tl, c1, c2 } = sampleTimeline();
  const rolled = tl.rollEdit(c1.id, 1);
  assert.equal(rolled.cut, 5);
  assert.equal(c1.duration, 5);
  assert.equal(c2.start, 5);
  assert.equal(c2.inPoint, 1);
  tl.slipClip(c2.id, 2);
  assert.equal(c2.inPoint, 3);
  assert.equal(c2.start, 5);
  assert.throws(() => tl.slipClip(c1.id, -100));
});

test('move, group link, speed, duplicate, gaps, compact', () => {
  const { tl, v1, a1, c1, c2, music } = sampleTimeline();
  tl.linkClips([c1.id, music.id]);
  tl.moveClip(c1.id, 0); // no-op group move keeps alignment
  assert.equal(music.start, 0);
  tl.unlinkClips([c1.id, music.id]);
  tl.setClipSpeed(c2.id, 2);
  assert.equal(c2.duration, 3);
  assert.equal(c2.speed, 2);
  const copy = tl.duplicateClip(c2.id, 20);
  assert.equal(copy.start, 20);
  assert.ok(tl.gaps(v1.id).some((g) => g.start === 7));
  tl.removeClip(copy.id);
  tl.compactTrack(v1.id);
  assert.equal(c2.start, 4);
  const v2 = tl.addTrack('video', 'V2');
  tl.moveClipToTrack(c2.id, v2.id, 0);
  assert.equal(c2.trackId, v2.id);
  assert.equal(tl.tracksOfKind('audio')[0].id, a1.id);
});

test('markers, edit points, snap, selection', () => {
  const { tl, c1 } = sampleTimeline();
  const marker = tl.addMarker(4, 'cut point');
  assert.equal(tl.nextEditPoint(0), 4);
  assert.equal(tl.prevEditPoint(10), 4);
  assert.equal(tl.nearestMarker(3.8).id, marker.id);
  const snapped = tl.snapTime(4.1, 0.25);
  assert.equal(snapped.snapped, true);
  assert.equal(snapped.time, 4);
  tl.select([c1.id]);
  assert.equal(tl.selectedClips().length, 1);
  tl.selectInRange(0, 5, 'video');
  assert.equal(tl.selectedClips().length, 2);
  tl.clearSelection();
  assert.equal(tl.selectedClips().length, 0);
});

test('locked track and validation issues', () => {
  const { tl, v1 } = sampleTimeline();
  tl.setTrackProps(v1.id, { locked: true });
  assert.throws(() => tl.addClip(v1.id, { start: 20, duration: 1 }), /locked/);
  tl.setTrackProps(v1.id, { locked: false });
  const bad = tl.addClip(v1.id, { start: 20, duration: 5, inPoint: 18, sourceDuration: 20 });
  assert.ok(tl.validate().some((i) => i.clipId === bad.id));
});

test('audio math: db, pan, fades, compressor', () => {
  approx(dbToGain(0), 1);
  approx(dbToGain(-6), 0.501, 0.001);
  approx(gainToDb(0.5), -6.02, 0.01);
  const center = panLaw(0);
  approx(center.left, center.right, 1e-9);
  approx(center.left, Math.SQRT1_2, 1e-9);
  approx(panLaw(-1).right, 0, 1e-9);
  approx(fadeGain(0.5, 4, 1, 1, 'linear'), 0.5);
  approx(fadeGain(2, 4, 1, 1), 1);
  const xf = crossfadeGains(0.5);
  approx(xf.outgoing ** 2 + xf.incoming ** 2, 1, 1e-9);
  assert.ok(compressorGainReductionDb(-6, { thresholdDb: -18, ratio: 4 }) < -5);
  approx(compressorGainReductionDb(-40, { thresholdDb: -18 }), 0);
});

test('ducking processor and envelope', () => {
  const proc = new DuckingProcessor({ amountDb: -12, attackSeconds: 0.05, releaseSeconds: 0.2 });
  let gain = 0;
  for (let i = 0; i < 40; i += 1) gain = proc.process(-14, 0.05);
  assert.ok(gain < -6, `ducked gain ${gain}`);
  for (let i = 0; i < 80; i += 1) gain = proc.process(-80, 0.05);
  approx(gain, 0, 0.1);
  const envelope = duckingEnvelope(
    [{ start: 1, duration: 2 }],
    { start: 0, duration: 5 },
    { amountDb: -10 },
  );
  assert.ok(envelopeGainAt(envelope, 2) < -4);
  approx(envelopeGainAt(envelope, 0), 0, 0.5);
});

test('mixer mute/solo and buffer mixing', () => {
  const { tl, a1, music } = sampleTimeline();
  const mixer = new AudioMixer().syncFromTimeline(tl);
  const eff = mixer.effectiveGain(a1.id, music.volumeDb, 0);
  approx(eff.gainDb, -12);
  mixer.setChannel(a1.id, { muted: true });
  assert.equal(mixer.effectiveGain(a1.id, 0, 0).gain, 0);
  mixer.setChannel(a1.id, { muted: false, solo: true });
  assert.ok(mixer.isAudible(a1.id));
  const mixed = mixBuffers([
    { samples: new Float32Array([1, 1]), gainDb: 0, pan: -1 },
    { samples: new Float32Array([1, 1]), gainDb: 0, pan: 1 },
  ]);
  approx(mixed.left[0], 1, 1e-6);
  approx(mixed.right[0], 1, 1e-6);
});

test('peaks, normalize, silence, loudness, biquad', () => {
  const tone = generateTone(440, 0.5, 8000, 0.5);
  const peaks = analyzePeaks(tone, 10);
  assert.equal(peaks.length, 10);
  assert.ok(Math.max(...peaks.map((p) => p.max)) > 0.45);
  approx(normalizeGainDb(new Float32Array([0.5, -0.5]), -1), 5.02, 0.05);
  const withSilence = new Float32Array(8000);
  withSilence.fill(0.5, 2000, 6000);
  const silences = detectSilence(withSilence, 8000, { minDuration: 0.1 });
  assert.equal(silences.length, 2);
  const speech = speechSegments(withSilence, 8000, { minDuration: 0.1 });
  assert.equal(speech.length, 1);
  approx(speech[0].start, 0.25, 0.01);
  assert.ok(Number.isFinite(integratedLoudnessDb(tone)));
  const coeffs = biquadCoefficients('lowpass', 1000, 8000);
  const filtered = applyBiquad(tone, coeffs);
  assert.equal(filtered.length, tone.length);
  assert.ok(filtered.every((v) => Number.isFinite(v)));
});

test('subtitle parse/serialize round trips', () => {
  const srt = '1\n00:00:01,000 --> 00:00:03,500\nHello world\n\n2\n00:00:04,000 --> 00:00:06,000\nSecond line\n';
  const cues = parseSRT(srt);
  assert.equal(cues.length, 2);
  approx(cues[0].end, 3.5);
  assert.equal(detectSubtitleFormat(srt), 'srt');
  const round = parseSRT(serializeSRT(cues));
  assert.equal(round[1].text, 'Second line');
  const vtt = serializeVTT(cues);
  assert.match(vtt, /^WEBVTT/);
  assert.equal(parseVTT(vtt).length, 2);
  assert.equal(detectSubtitleFormat(vtt), 'vtt');
  const ass = serializeASS(cues);
  assert.match(ass, /Dialogue: 0,0:00:01\.00/);
});

test('subtitle track editing and validation', () => {
  const track = new SubtitleTrack(parseSRT(
    '1\n00:00:00,000 --> 00:00:02,000\none two three four\n\n2\n00:00:01,500 --> 00:00:03,000\noverlap\n',
  ));
  assert.ok(track.validate().some((i) => i.problem.includes('overlaps')));
  track.fixOverlaps(0.1);
  assert.ok(track.cues[0].end <= track.cues[1].start - 0.09);
  const [left, right] = track.splitCue(track.cues[1].id, 2.25);
  assert.ok(left.end === 2.25 && right.start === 2.25);
  track.shiftAll(10);
  assert.ok(track.cues[0].start >= 10);
  track.scaleTiming(2, 10);
  assert.ok(track.cues[0].duration > 1);
  assert.equal(track.cuesAt(track.cues[0].start + 0.1).length, 1);
  assert.equal(balanceLines('a very long subtitle line that should wrap nicely here', 30).split('\n').length, 2);
});

test('transcript cues, word timings, karaoke', () => {
  const words = [
    { word: 'hello', start: 0, end: 0.4 },
    { word: 'there', start: 0.45, end: 0.8 },
    { word: 'friend', start: 2.5, end: 3 },
  ];
  const cues = cuesFromTranscript(words);
  assert.equal(cues.length, 2);
  const timings = wordTimings(cues[0]);
  assert.equal(timings.length, 2);
  approx(timings[0].start, 0);
  const karaoke = karaokeCues(cues[0]);
  assert.match(karaoke[0].text, /<b>hello<\/b>/);
});

test('playback evaluation with effects, fades, audio, subtitles', () => {
  const { tl, c1 } = sampleTimeline();
  tl.addEffect(c1.id, kenBurnsEffect(4));
  tl.addTransition(c1.id, 'in', 'crossfade', 1);
  const subs = new SubtitleTrack([{ start: 0, end: 2, text: 'hi' }].map((c) => ({ ...c, id: 'x1' })));
  const frame = evaluateTimelineAt(tl, 0.5, { subtitleTrack: subs });
  assert.equal(frame.video.length, 1);
  assert.ok(frame.video[0].opacity < 1);
  approx(frame.video[0].sourceTime, 2.5);
  assert.equal(frame.subtitleCues.length, 1);
  const musicFrame = frame.audio.find((a) => a.name === 'music');
  assert.ok(musicFrame.gain > 0 && musicFrame.fade < 1);
  const gapFrame = evaluateTimelineAt(tl, 50);
  assert.equal(gapFrame.isGap, true);
  assert.equal(findGapsInVideo(tl).length, 0);
  assert.ok(posterFrameTime(tl) > 0);
});

test('playback engine transport, loop, shuttle, edit points', () => {
  const { tl } = sampleTimeline();
  const engine = new PlaybackEngine(tl);
  engine.play(1);
  engine.advance(2);
  approx(engine.time, 2);
  engine.pause();
  engine.advance(2);
  approx(engine.time, 2);
  engine.seek(0);
  assert.equal(engine.nextEdit(), 4);
  assert.equal(engine.prevEdit(), 0);
  engine.setLoopRange(0, 4);
  engine.seek(3.9);
  engine.play(1);
  engine.advance(0.5);
  approx(engine.time, 0.4, 1e-9);
  engine.clearLoop();
  engine.seek(9.9);
  engine.play(1);
  engine.advance(1);
  assert.equal(engine.playing, false);
  approx(engine.time, 10);
  assert.equal(engine.timecode(), '00:00:10:00');
  const rate = engine.shuttle(1);
  assert.ok(rate > 0);
});

test('active transition detection', () => {
  const { tl, c1, c2 } = sampleTimeline();
  tl.addTransition(c1.id, 'out', 'crossfade', 1);
  const active = activeTransitionAt(tl, 4);
  assert.equal(active.length, 1);
  assert.equal(active[0].outgoingId, c1.id);
  assert.equal(active[0].incomingId, c2.id);
  assert.equal(activeTransitionAt(tl, 8).length, 0);
});

test('export plan, segments, chunks, ffmpeg args', () => {
  const { tl } = sampleTimeline();
  const plan = buildExportPlan(tl, 'youtube1080');
  assert.equal(plan.duration, 10);
  assert.equal(plan.totalFrames, 300);
  assert.ok(plan.estimatedSizeBytes > 0);
  assert.equal(plan.segments.length, 2);
  assert.ok(deliveryChecklist(plan).every((c) => c.pass));
  const args = buildFFmpegArgs(plan, { inputs: { s1: 'intro.mp4' }, output: 'out.mp4' });
  assert.ok(args.includes('libx264'));
  assert.ok(args.includes('+faststart'));
  assert.equal(args[args.length - 1], 'out.mp4');
  const vertical = buildExportPlan(tl, 'verticalShorts', { subtitleMode: 'burn' });
  assert.equal(vertical.settings.width, 1080);
  assert.equal(vertical.settings.height, 1920);
  const audioOnly = buildExportPlan(tl, 'podcastAudio');
  assert.equal(audioOnly.totalFrames, 0);
  assert.ok(buildFFmpegArgs(audioOnly).includes('-vn'));
  assert.equal(chunkPlan(65, 30).length, 3);
  assert.deepEqual(fitDimensions(1920, 1080, 1280, 720), { width: 1280, height: 720, scale: 1280 / 1920 });
  assert.equal(cropToAspect(1920, 1080, 9, 16).height, 1080);
  assert.ok(recommendedBitrateKbps(1920, 1080, 30, 'high') > recommendedBitrateKbps(1920, 1080, 30, 'low'));
  assert.equal(estimateFileSizeBytes(8, 8000, 0), 8_000_000);
  assert.equal(buildSegments(tl).reduce((s, seg) => s + seg.duration, 0), 10);
});

test('project serialize/deserialize with assets and subtitles', () => {
  const project = createProject({ name: 'Demo' });
  const asset = project.addAsset({ name: 'clip.mp4', path: '/media/clip.mp4', duration: 20, kind: 'video' });
  const videoTrack = project.timeline.tracksOfKind('video')[0];
  project.addClipFromAsset(videoTrack.id, asset.id, { start: 0, duration: 5 });
  project.subtitles.addCue({ start: 0, end: 2, text: 'hello' });
  project.addAsset({ name: 'unused.png', kind: 'image' });
  assert.equal(project.unusedAssets().length, 1);
  assert.throws(() => project.removeAsset(asset.id), /used/);
  const text = project.serialize();
  const restored = Project.deserialize(text);
  assert.equal(restored.name, 'Demo');
  assert.equal(restored.timeline.duration(), 5);
  assert.equal(restored.subtitles.cues.length, 1);
  assert.equal(restored.assets.size, 2);
  assert.equal(projectSummary(restored).valid, true);
  const tampered = text.replace('Demo', 'Haxx');
  assert.throws(() => Project.deserialize(tampered), /checksum/);
  const copy = duplicateProject(project, 'Demo 2');
  assert.equal(copy.name, 'Demo 2');
});

test('project migration from v1', () => {
  const v1 = {
    version: 1,
    name: 'Old',
    fps: 30,
    media: [{ id: 'a1', name: 'old.mp4', duration: 10 }],
    tracks: [{
      id: 't1', kind: 'video', name: 'V1',
      clips: [{ id: 'c1', trackId: 't1', sourceId: 'a1', name: 'old', start: 0, duration: 5 }],
    }],
    cues: [],
  };
  const migrated = migrateProject(v1);
  assert.equal(migrated.version, 3);
  const project = Project.fromJSON(v1);
  assert.equal(project.timeline.fps, 30);
  assert.equal(project.timeline.duration(), 5);
  assert.equal(project.assets.size, 1);
  assert.throws(() => migrateProject({ version: 99 }));
});

test('undo/redo command stack with transaction', () => {
  const stack = new CommandStack();
  let value = 0;
  stack.execute('inc', () => { value += 1; }, () => { value -= 1; });
  stack.execute('inc again', () => { value += 1; }, () => { value -= 1; });
  assert.equal(value, 2);
  assert.equal(stack.undoLabel(), 'inc again');
  stack.undo();
  assert.equal(value, 1);
  stack.redo();
  assert.equal(value, 2);
  stack.beginTransaction('batch');
  stack.execute('a', () => { value += 10; }, () => { value -= 10; });
  stack.execute('b', () => { value += 100; }, () => { value -= 100; });
  stack.commitTransaction();
  assert.equal(value, 112);
  stack.undo();
  assert.equal(value, 2);
  assert.equal(stack.canRedo(), true);
});

test('snapshot history over timeline edits', () => {
  const { tl, v1 } = sampleTimeline();
  let current = tl;
  const history = new SnapshotHistory(
    () => current.toJSON(),
    (state) => { current = Timeline.fromJSON(state); },
  );
  history.checkpoint('add clip', () => {
    current.addClip(v1.id, { name: 'extra', start: 10, duration: 2 });
  });
  assert.equal(current.duration(), 12);
  history.undo();
  assert.equal(current.duration(), 10);
  history.redo();
  assert.equal(current.duration(), 12);
  const project = createProject({ name: 'Hist' });
  const projectHistory = project.historyForTimeline();
  const track = project.timeline.tracksOfKind('video')[0];
  projectHistory.checkpoint('add', () => {
    project.timeline.addClip(track.id, { start: 0, duration: 3 });
  });
  assert.equal(project.timeline.duration(), 3);
  projectHistory.undo();
  assert.equal(project.timeline.duration(), 0);
});

test('timeline JSON round trip preserves effects and transitions', () => {
  const { tl, c1 } = sampleTimeline();
  tl.addEffect(c1.id, fadeEffect(4));
  tl.addTransition(c1.id, 'out', 'dipBlack', 0.5);
  tl.addMarker(2, 'note');
  const restored = Timeline.fromJSON(JSON.parse(JSON.stringify(tl.toJSON())));
  assert.equal(restored.duration(), 10);
  assert.equal(restored.getClip(c1.id).effects.length, 1);
  assert.equal(restored.getClip(c1.id).transitionOut.type, 'dipBlack');
  assert.equal(restored.markers.length, 1);
  const cloned = tl.clone();
  cloned.removeClip(c1.id);
  assert.ok(tl.findClip(c1.id));
});
