import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../src/notation/pitch.mjs';
import * as R from '../src/notation/rhythm.mjs';
import * as S from '../src/notation/scales-chords.mjs';
import * as ScoreM from '../src/notation/score.mjs';
import * as MX from '../src/notation/musicxml.mjs';
import * as ABC from '../src/notation/abc.mjs';
import * as MIDI from '../src/notation/midi-export.mjs';
import * as Layout from '../src/notation/layout.mjs';
import * as TH from '../src/notation/transpose-harmony.mjs';
import * as Play from '../src/notation/playback.mjs';
import * as Orn from '../src/notation/ornaments-counterpoint.mjs';

function demoScore() {
  const score = new ScoreM.Score({ title: 'Cloud Clock', composer: 'Osaka', tempo: 120, timeSignature: '4/4', keyName: 'C' });
  const staff = score.addStaff({ name: 'Melody', clef: 'treble' });
  staff.appendSequence([['C4', 'quarter'], ['E4', 'quarter'], ['G4', 'quarter'], ['C5', 'quarter'],
    ['B4', 'half'], ['A4', 'quarter'], ['G4', 'quarter'],
    ['F4', 'quarter'], ['A4', 'quarter'], ['C5', 'half']]);
  return score;
}

test('pitch parsing, midi, frequency', () => {
  assert.equal(P.parsePitch('C4').midi, 60);
  assert.equal(P.parsePitch('A4').midi, 69);
  assert.equal(P.parsePitch('Bb3').midi, 58);
  assert.equal(P.parsePitch('F#5').name, 'F#5');
  assert.equal(P.parsePitch('Cx4').midi, 62);
  assert.equal(P.midiToName(61, 'flat'), 'Db4');
  assert.equal(P.midiToName(61, 'sharp'), 'C#4');
  assert.ok(Math.abs(P.midiToFrequency(69) - 440) < 1e-9);
  assert.ok(Math.abs(P.frequencyToMidi(880) - 81) < 1e-9);
  assert.equal(P.frequencyToPitch(440).pitch.name, 'A4');
  assert.throws(() => P.parsePitch('H4'));
  assert.equal(P.isBlackKey('C#4'), true);
  assert.equal(P.isPianoKey('A0'), true);
  assert.equal(P.isPianoKey('C9'), false);
});

test('intervals and spelled transposition', () => {
  assert.equal(P.intervalBetween('C4', 'G4').short, 'P5');
  assert.equal(P.intervalBetween('C4', 'Eb4').short, 'm3');
  assert.equal(P.intervalBetween('C4', 'F#4').short, 'A4');
  assert.equal(P.intervalBetween('E4', 'C5').short, 'm6');
  assert.equal(P.transposeByInterval('C4', 'M3').name, 'E4');
  assert.equal(P.transposeByInterval('Bb3', 'P5').name, 'F4');
  assert.equal(P.transposeByInterval('F4', 'A4').name, 'B4');
  assert.equal(P.transposeSemitones('C4', 1, 'flat').name, 'Db4');
  assert.equal(P.transposeSemitones('E4', -1, 'flat').name, 'Eb4');
  assert.ok(P.enharmonicEquivalents('C#4').some((p) => p.name === 'Db4'));
  assert.equal(P.staffPosition('E4', 'treble'), 0);
  assert.equal(P.staffPosition('F5', 'treble'), 8);
  assert.equal(P.ledgerLinesNeeded('C6', 'treble'), 2);
  assert.deepEqual(P.keySignatureFor('G'), { F: 1 });
  assert.equal(P.keyForFifths(-2), 'Bb');
  assert.deepEqual(P.circleOfFifths('C', 4), ['C', 'G', 'D', 'A']);
  assert.deepEqual(P.primeForm([0, 4, 7]), [0, 3, 7]); // Forte prime form
  assert.equal(P.intervalVector([0, 4, 7]).length, 6);
});

test('rhythm fractions, meter, tuplets', () => {
  assert.equal(R.parseDuration('quarter.').value, 0.375);
  assert.equal(R.parseDuration('eighth').value, 0.125);
  assert.equal(R.durationName(R.makeFraction(3, 8)), 'quarter.');
  assert.equal(R.durationToTicks(R.makeFraction(1, 4)), 480);
  assert.equal(R.isCompoundMeter(R.parseTimeSignature('6/8')), true);
  assert.equal(R.beatsPerMeasure(R.parseTimeSignature('6/8')), 2);
  assert.equal(R.metricAccent(R.parseTimeSignature('4/4'), R.makeFraction(0)), 3);
  assert.equal(R.triplet(R.makeFraction(1, 8)).value, 1 / 12);
  assert.equal(R.measureFill([R.makeFraction(1, 2), R.makeFraction(1, 2)], R.parseTimeSignature('4/4')).complete, true);
  assert.deepEqual(R.decomposeDuration(R.makeFraction(7, 8)).map((f) => f.value), [0.75, 0.125]);
  const parts = R.splitAtBarlines(R.makeFraction(3, 4), R.makeFraction(1, 2), R.parseTimeSignature('4/4'));
  assert.equal(parts.length, 2);
  assert.equal(parts[0].tieStart, true);
  const groups = R.groupBeams(Array.from({ length: 4 }, () => ({ type: 'note', duration: R.makeFraction(1, 8) })), R.parseTimeSignature('4/4'));
  assert.deepEqual(groups, [[0, 1], [2, 3]]);
  assert.equal(R.tempoMarkForBpm(132), 'allegro');
});

test('scales and chords', () => {
  assert.deepEqual(S.buildScale('C4', 'major').map((p) => p.name), ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5']);
  assert.deepEqual(S.buildScale('D4', 'dorian').map((p) => p.name), ['D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5', 'D5']);
  assert.deepEqual(S.buildScale('A4', 'harmonicMinor').map((p) => p.name), ['A4', 'B4', 'C5', 'D5', 'E5', 'F5', 'G#5', 'A5']);
  assert.deepEqual(S.buildChord('C4', 'maj7').map((p) => p.name), ['C4', 'E4', 'G4', 'B4']);
  assert.deepEqual(S.buildChord('G3', '7').map((p) => p.name), ['G3', 'B3', 'D4', 'F4']);
  assert.deepEqual(S.invertChord(S.buildChord('C4', ''), 1).map((p) => p.name), ['E4', 'G4', 'C5']);
  assert.equal(S.identifyChord(['E4', 'G4', 'C5'])[0].symbol, 'C/E');
  assert.equal(S.identifyChord(['D4', 'F4', 'A4', 'C5'])[0].symbol, 'Dm7');
  assert.equal(S.parseChordSymbol('Bb maj7'.replace(' ', '')).rootName, 'Bb');
  assert.deepEqual(S.pitchesForChordSymbol('Am7').map((p) => p.name), ['A4', 'C5', 'E5', 'G5']);
  assert.deepEqual(S.diatonicChords('C4').map((c) => c.roman), ['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°']);
  assert.equal(S.parseRomanNumeral('V7', 'C4').symbol, 'G7');
  assert.equal(S.parseRomanNumeral('ii', 'C4').symbol, 'Dm');
  assert.equal(S.relativeMinor('C4').name, 'A3');
  assert.ok(S.isInScale('F#4', 'G4', 'major'));
  assert.equal(S.snapToScale(['F4'], 'G4', 'major')[0].name, 'F#4');
});

test('score model voices measures validation', () => {
  const score = demoScore();
  assert.equal(score.measureCount(), 3);
  assert.equal(score.validate().ok, true);
  assert.equal(score.notesFlat().length, 10);
  assert.equal(score.statistics().low, 'C4');
  const piano = ScoreM.pianoScore([['C5', 'whole']], [['C3', 'whole']], { title: 'P' });
  assert.equal(piano.staves.length, 2);
  const multi = new ScoreM.Score({ timeSignature: '3/4' });
  const staff = multi.addStaff({});
  const m = staff.addMeasure();
  m.addNote('C5', 'half', { voice: 1 }); m.addRest('quarter', { voice: 1 });
  m.addNote('E4', 'quarter', { voice: 2 }); m.addNote('G4', 'quarter', { voice: 2 }); m.addNote('C4', 'quarter', { voice: 2 });
  assert.equal(m.validate().ok, true);
  assert.equal(staff.eventsFlat().length, 5);
  const json = ScoreM.Score.fromJSON(JSON.parse(JSON.stringify(score.toJSON())));
  assert.equal(json.notesFlat().length, 10);
  assert.equal(json.title, 'Cloud Clock');
  score.setLyrics(['do', 'mi', 'sol']);
  assert.deepEqual(score.lyrics(), ['do', 'mi', 'sol']);
});

test('MusicXML export/import round trip', () => {
  const score = demoScore();
  score.staves[0].measures[0].chordSymbol = 'C';
  const xml = MX.exportMusicXML(score);
  assert.match(xml, /<score-partwise/);
  assert.match(xml, /<work-title>Cloud Clock<\/work-title>/);
  assert.match(xml, /<step>C<\/step>/);
  assert.equal(MX.validateMusicXML(xml).ok, true);
  const imported = MX.importMusicXML(xml);
  assert.equal(imported.title, 'Cloud Clock');
  assert.equal(imported.composer, 'Osaka');
  assert.equal(imported.tempo, 120);
  assert.deepEqual(imported.notesFlat().map((r) => r.event.pitches[0].name),
    score.notesFlat().map((r) => r.event.pitches[0].name));
  assert.equal(imported.staves[0].measures[0].chordSymbol, 'C');
  // chord tones survive
  const chordScore = ScoreM.singleStaffScore([[['C4', 'E4', 'G4'], 'whole']], { title: 'Chord' });
  const reimported = MX.musicXmlRoundTrip(chordScore);
  assert.equal(reimported.notesFlat()[0].event.pitches.length, 3);
  assert.throws(() => MX.importMusicXML('<html/>'));
});

test('ABC parser and exporter', () => {
  const abc = `X:1\nT:Test Tune\nM:4/4\nL:1/4\nQ:1/4=132\nK:G\n"G" G B d g | f2 e2 | (3GGG A2 B2 |\n`;
  const score = ABC.parseABC(abc);
  assert.equal(score.title, 'Test Tune');
  assert.equal(score.tempo, 132);
  assert.equal(score.keyName, 'G');
  assert.equal(score.staves[0].measures[0].chordSymbol, 'G');
  const names = score.notesFlat().map((r) => r.event.pitches[0].name);
  assert.deepEqual(names.slice(0, 4), ['G4', 'B4', 'D5', 'G5']);
  assert.equal(names[4], 'F#5'); // key signature applied
  const exported = ABC.exportABC(demoScore());
  assert.match(exported, /K:C/);
  const round = ABC.parseABC(exported);
  assert.deepEqual(round.notesFlat().map((r) => r.event.pitches[0].name),
    demoScore().notesFlat().map((r) => r.event.pitches[0].name));
  assert.equal(ABC.validateABC(abc).ok, true);
  const broken = ABC.parseABC('X:1\nT:B\nM:2/4\nL:1/8\nK:C\nC>D E2 |\n');
  assert.ok(broken.notesFlat()[0].event.duration.value > broken.notesFlat()[1].event.duration.value);
  const chordAbc = ABC.parseABC('X:1\nT:C\nM:4/4\nL:1/4\nK:C\n[CEG]4 z4 |\n');
  assert.equal(chordAbc.notesFlat()[0].event.pitches.length, 3);
});

test('MIDI export and parse', () => {
  const bytes = MIDI.exportMIDI(demoScore());
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'MThd');
  const parsed = MIDI.parseMIDI(bytes);
  assert.equal(parsed.division, 480);
  const summary = MIDI.midiSummary(bytes);
  assert.equal(summary.noteCount, 10);
  assert.equal(summary.lowNote, 60);
  assert.deepEqual(summary.tempos, [120]);
  assert.deepEqual(MIDI.encodeVLQ(480), [0x83, 0x60]);
  assert.equal(MIDI.decodeVLQ([0x83, 0x60]).value, 480);
  // tied notes merge
  const tied = ScoreM.singleStaffScore([['C4', 'half', { tieStart: true }], ['C4', 'half', { tieStop: true }]], {});
  assert.equal(MIDI.midiSummary(MIDI.exportMIDI(tied)).noteCount, 1);
  assert.equal(MIDI.programForInstrument('violin'), 40);
});

test('layout engraving', () => {
  const score = demoScore();
  const layout = Layout.layoutScore(score);
  assert.ok(layout.systems.length >= 1);
  const elements = layout.systems[0].staves[0].elements;
  const notes = elements.filter((e) => e.noteheads);
  assert.ok(notes.length >= 4);
  assert.ok(notes.every((n) => Number.isFinite(n.x) && n.noteheads.every((h) => Number.isFinite(h.y))));
  assert.equal(Layout.stemDirection([P.parsePitch('C5')], 'treble'), 'down');
  assert.equal(Layout.stemDirection([P.parsePitch('C4')], 'treble'), 'up');
  assert.ok(Layout.pitchToY('C5', 'treble', 60) < Layout.pitchToY('C4', 'treble', 60));
  assert.equal(Layout.ledgerLineYs(P.parsePitch('C6'), 'treble', 60).length, 2);
  const svg = Layout.renderScoreSVG(score);
  assert.match(svg, /<svg/);
  assert.match(svg, /Cloud Clock/);
  assert.ok(Layout.noteSpacing(R.makeFraction(1, 2)) > Layout.noteSpacing(R.makeFraction(1, 16)));
  const acc = Layout.accidentalPlacements([P.parsePitch('C#4'), P.parsePitch('D#4')], 'treble', 60, {});
  assert.equal(acc.length, 2);
});

test('transposition and harmony analysis', () => {
  const score = demoScore();
  const up = TH.transposeScoreSemitones(score, 2);
  assert.equal(up.keyName, 'D');
  assert.equal(up.notesFlat()[0].event.pitches[0].name, 'D4');
  const toF = TH.transposeToKey(score, 'F');
  assert.equal(toF.keyName, 'F');
  assert.equal(TH.transposeChordSymbol('Dm7', 2), 'Em7');
  assert.equal(TH.writtenPitch('C4', 'clarinetBb').name, 'D4');
  assert.equal(TH.concertPitch('D4', 'clarinetBb').name, 'C4');
  const analysis = TH.analyzeHarmony(score);
  assert.equal(analysis[0].chord, 'C');
  assert.equal(analysis[0].roman, 'I');
  assert.equal(analysis[0].function, 'tonic');
  const prog = ScoreM.singleStaffScore([[['C4', 'E4', 'G4'], 'whole'], [['G3', 'B3', 'D4', 'F4'], 'whole'], [['C4', 'E4', 'G4'], 'whole']], {});
  const cadences = TH.detectCadences(TH.analyzeHarmony(prog));
  assert.ok(cadences.some((c) => c.type.includes('authentic')));
  assert.equal(TH.estimateKey(score)[0].keyName, 'C');
  assert.ok(Array.isArray(TH.checkVoiceLeading(score)));
});

test('playback scheduling', () => {
  const score = demoScore();
  const schedule = Play.schedulePlayback(score);
  assert.equal(schedule.notes.length, 10);
  assert.equal(schedule.notes[0].startTime, 0);
  assert.equal(schedule.notes[1].startTime, 0.5); // quarter at 120bpm
  assert.ok(Math.abs(schedule.totalSeconds - 6) < 1e-9); // 3 measures 4/4
  assert.ok(schedule.notes[0].frequency > 261 && schedule.notes[0].frequency < 262);
  const clicks = Play.scheduleMetronome(score);
  assert.equal(clicks.length, 12);
  assert.equal(clicks[0].accent, true);
  const swung = Play.schedulePlayback(ScoreM.singleStaffScore([['C4', 'eighth'], ['D4', 'eighth'], ['E4', 'half'], ['F4', 'quarter']], {}), { swing: 0.67 });
  assert.ok(swung.notes[1].startTime > 0.25);
  const looped = Play.loopSchedule(schedule, 2);
  assert.equal(looped.notes.length, 20);
  assert.equal(Play.notesAtTime(schedule, 0.1).length, 1);
  const plan = Play.webAudioPlan(schedule);
  assert.equal(plan.length, 10);
  assert.ok(plan[0].gain > 0);
  const ramp = Play.crescendoVelocities(5, 'p', 'f');
  assert.ok(ramp[4] > ramp[0]);
  // tempo change stretches later notes
  const tempoScore = demoScore();
  tempoScore.staves[0].measures[1].tempo = 60;
  const slow = Play.schedulePlayback(tempoScore);
  assert.ok(slow.totalSeconds > schedule.totalSeconds);
});

test('ornaments, figured bass, counterpoint', () => {
  const trill = Orn.realizeTrill('D5', R.makeFraction(1, 4));
  assert.ok(trill.length >= 6);
  assert.ok(Math.abs(Orn.totalOrnamentDuration(trill) - 0.25) < 1e-9);
  assert.equal(Orn.realizeMordent('C5', R.makeFraction(1, 4)).length, 3);
  assert.equal(Orn.realizeTurn('C5', R.makeFraction(1, 4)).length, 4);
  const fb = Orn.realizeFiguredBass('E3', '6');
  assert.deepEqual(fb.pitches.map((p) => p.name), ['E3', 'G3', 'C4']);
  assert.equal(Orn.figuredBassForChord('C4', '7', 3), '42');
  const contour = Orn.melodicContour(['C4', 'E4', 'G4', 'E4']);
  assert.equal(contour.contour, 'UUD');
  assert.deepEqual(Orn.findMotif(['C4', 'D4', 'E4', 'G4', 'A4', 'B4'], [2, 2]), [0, 3]);
  const cp = Orn.checkSpeciesCounterpoint(['C4', 'D4', 'E4', 'D4', 'C4'], ['G4', 'F4', 'G4', 'F4', 'E4']);
  assert.ok(Array.isArray(cp.problems));
  const harmonized = Orn.harmonizeMelody(['C4', 'G4'], 'C');
  assert.equal(harmonized[0].chord, 'C');
  assert.equal(Orn.walkingBass(['C', 'G']).length, 8);
});
