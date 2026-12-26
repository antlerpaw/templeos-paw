import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BEEP_SONGS, Clip, OfflineRenderer, PianoRoll, PresetEditor, ProjectHistory,
  StudioMixer, StudioProject, TrackerEditor, analyzeRender, beepSequenceStats,
  compileBeepSong, createDemoProject, exportProjectWav, getPreset,
  listBeepSongs, listPresetNames, morphPresets, normalizeNote,
  pianoNotesToBeepSong, pitRegisterWrites, renderBeepSong, renderProject,
  waveformPeaks,
} from '../src/studio/index.mjs';
import { peakOf, rmsOf } from '../src/audio/util.mjs';
import { parseWavHeader, decodeWavPcm16 } from '../src/audio/wav.mjs';

test('tracker pattern editing, cursor, effects and text', () => {
  const editor = new TrackerEditor();
  editor.setCursor(0, 0);
  editor.enterNote('C5', { instrument: 0, volume: 52 });
  assert.equal(editor.getCell(0, 0).midi, 72);
  assert.equal(editor.cursorRow, 1);
  editor.setCell(4, 0, { name: 'E5', instrument: 1, volume: 48 });
  editor.setEffect(4, 0, 'arpeggio', 0x47);
  assert.equal(editor.getCell(4, 0).effectParam, 0x47);
  editor.setVolume(4, 0, 64);
  assert.equal(editor.getCell(4, 0).volume, 64);
  editor.enterNoteOff();
  assert.equal(editor.getCell(1, 0).noteOff, true);
  assert.match(editor.toTextWithCursor(), /C-5/);
  assert.equal(editor.noteCount(0), 2);
});

test('tracker copy paste transpose selection and channel', () => {
  const editor = new TrackerEditor();
  editor.fillNoteSequence(0, ['C5', 'E5', 'G5'], 0, 4, { instrument: 0 });
  editor.selectBlock(0, 8, 0, 0);
  const clipboard = editor.copyBlock();
  assert.equal(clipboard.rows, 9);
  editor.pasteBlock(16, 1);
  assert.equal(editor.getCell(16, 1).midi, 72);
  assert.equal(editor.getCell(20, 1).midi, 76);
  editor.selectBlock(16, 24, 1, 1);
  assert.equal(editor.transposeSelection(12), 3);
  assert.equal(editor.getCell(16, 1).midi, 84);
  editor.transposeChannel(0, -12);
  assert.equal(editor.getCell(0, 0).midi, 60);
  editor.selectBlock(0, 8, 0, 0);
  editor.deleteBlock();
  assert.equal(editor.getCell(0, 0).midi, null);
  const notes = editor.toNotes(4, 1);
  assert.equal(notes.length, 3);
  assert.equal(notes[0].startBeat, 4);
});

test('piano roll add quantize transpose velocity and scale snap', () => {
  const roll = new PianoRoll([], { gridBeats: 0.25, rootMidi: 60 });
  roll.addNote({ midi: 61, startBeat: 0.13, durationBeats: 0.4, velocity: 80 });
  roll.addNote({ name: 'E5', startBeat: 0.62, durationBeats: 0.5, velocity: 90 });
  roll.selectAll();
  roll.quantize({ gridBeats: 0.25, strength: 1 });
  assert.equal(roll.notes[0].startBeat, 0.25);
  assert.equal(roll.notes[1].startBeat, 0.5);
  roll.quantizePitchToScale(60, 'major');
  assert.ok([60, 62].includes(roll.notes[0].midi));
  roll.transpose(12);
  assert.equal(roll.notes[1].midi, 88);
  roll.velocityRamp(40, 120);
  assert.equal(roll.notes[0].velocity, 40);
  assert.equal(roll.notes[1].velocity, 120);
  roll.scaleVelocity(0.5);
  assert.equal(roll.notes[1].velocity, 60);
  const clip = roll.copySelection();
  const pasted = roll.paste(clip, 4, -12);
  assert.equal(pasted.length, 2);
  assert.equal(roll.length, 4);
  assert.match(roll.toGridText(0, 1, 0.25), /\|/);
});

test('piano roll chords legato split merge humanize deterministic', () => {
  const roll = new PianoRoll();
  roll.addChord('C4', 'major7', 0, 1);
  assert.deepEqual(roll.chordAt(0), [60, 64, 67, 71]);
  roll.addMelody(['C5', 'D5', 'E5'], 2, 0.5);
  roll.selectRange(2, 4);
  roll.legato(0.02);
  assert.ok(roll.notesInRange(2, 4)[0].durationBeats > 0.45);
  const target = roll.notesInRange(2, 4)[0];
  const right = roll.splitNoteAt(target.id, target.startBeat + 0.2);
  assert.ok(right.durationBeats > 0);
  const a = new PianoRoll([{ midi: 60, startBeat: 0.01, durationBeats: 0.5, velocity: 90 }]);
  const b = new PianoRoll([{ midi: 60, startBeat: 0.01, durationBeats: 0.5, velocity: 90 }]);
  a.humanize({ seed: 42 });
  b.humanize({ seed: 42 });
  assert.equal(a.notes[0].startBeat, b.notes[0].startBeat);
  assert.equal(normalizeNote({ name: 'A4' }).midi, 69);
});

test('synth presets edit params morph randomize preview', () => {
  assert.ok(listPresetNames().includes('sataAndagiLead'));
  const editor = PresetEditor.fromName('sataAndagiLead');
  editor.setParam('cutoff', 999999);
  assert.equal(editor.getParam('cutoff'), 18000);
  editor.setNormalized('cutoff', 0.5);
  assert.ok(editor.getParam('cutoff') > 500 && editor.getParam('cutoff') < 3000);
  editor.setParam('envelope.attack', 0.02);
  editor.setParam('waveform', 'triangle');
  assert.equal(editor.preset.waveform, 'triangle');
  assert.equal(editor.envelopeCurvePoints(0.5, 16).length, 16);
  assert.ok(editor.filterResponseAt(100).magnitude > editor.filterResponseAt(12000).magnitude);
  const morphed = morphPresets('chipArp', 'cloudPad', 0.5);
  assert.ok(morphed.cutoff > 0);
  const r1 = PresetEditor.fromName('softKeys').randomize(7, 0.6);
  const r2 = PresetEditor.fromName('softKeys').randomize(7, 0.6);
  assert.equal(r1.cutoff, r2.cutoff);
  const preview = PresetEditor.fromName('templeBell').renderPreview(72, 0.3, 22050);
  assert.ok(peakOf(preview) > 0.01);
  assert.equal(getPreset('pawBass').waveform, 'sawtooth');
});

test('project tracks clips tempo markers loop validation', () => {
  const project = new StudioProject({ bpm: 120, title: 'test song' });
  const track = project.addTrack({ name: 'lead', kind: 'piano' });
  const clip = track.addClip(new Clip({
    kind: 'piano', name: 'a', startBeat: 0, lengthBeats: 4,
    notes: [{ midi: 72, startBeat: 0, durationBeats: 1, velocity: 100 }],
  }));
  const right = track.splitClip(clip.id, 2);
  assert.equal(clip.lengthBeats, 2);
  assert.equal(right.startBeat, 2);
  track.duplicateClip(right.id, 4);
  assert.equal(track.clips.length, 3);
  project.setBpm(60, 4);
  assert.equal(project.bpmAtBeat(5), 60);
  assert.ok(Math.abs(project.beatToSeconds(4) - 2) < 1e-9);
  assert.ok(Math.abs(project.secondsToBeat(2) - 4) < 1e-9);
  project.addMarker(0, 'start');
  project.setLoop(0, 4);
  assert.equal(project.wrapBeatIntoLoop(5), 1);
  assert.equal(project.validate().ok, true);
  assert.equal(project.summary().tracks, 1);
});

test('offline render gives nonzero PCM of expected length', () => {
  const project = createDemoProject({ sampleRate: 22050 });
  const rendered = renderProject(project, { tailSeconds: 0.25 });
  const expected = Math.ceil((4 + 0.25) * 22050);
  assert.equal(rendered.left.length, expected);
  assert.equal(rendered.right.length, expected);
  assert.ok(peakOf(rendered.left) > 0.05);
  assert.ok(rmsOf(rendered.left) > 0.005);
  const analysis = analyzeRender(rendered);
  assert.ok(analysis.peak > 0.05);
  assert.ok(analysis.rms > 0);
  assert.ok(analysis.dominantFrequency > 40);
  assert.ok(analysis.spectrumBins > 100);
  assert.equal(waveformPeaks(rendered.left, 32).length, 32);
});

test('WAV export header and decode roundtrip', () => {
  const project = createDemoProject({ sampleRate: 22050 });
  const { bytes, header } = exportProjectWav(project, { tailSeconds: 0.1 });
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...bytes.slice(8, 12)), 'WAVE');
  assert.equal(header.sampleRate, 22050);
  assert.equal(header.numChannels, 2);
  assert.equal(header.bitsPerSample, 16);
  const parsed = parseWavHeader(bytes);
  assert.equal(parsed.dataSize, bytes.length - 44);
  const decoded = decodeWavPcm16(bytes);
  assert.ok(decoded.channels[0].length > 80000);
  assert.ok(peakOf(decoded.channels[0]) > 0.03);
});

test('mixer mute solo pan sends and automation affect mix', () => {
  const project = createDemoProject({ sampleRate: 22050 });
  const renderer = new OfflineRenderer(project);
  const stems = renderer.renderStems({ tailSeconds: 0.1 });
  const mixer = new StudioMixer(project);
  const buffers = new Map([...stems.entries()].map(([id, s]) => [id, s.buffer]));
  const full = mixer.mixTrackBuffers(buffers);
  assert.ok(peakOf(full.left) > 0.03);
  mixer.setTrackMute('lead', true);
  mixer.setTrackMute('bass', true);
  mixer.setTrackMute('drums', true);
  const muted = mixer.mixTrackBuffers(buffers);
  assert.ok(peakOf(muted.left) < peakOf(full.left) * 0.2);
  mixer.unmuteAll();
  mixer.setTrackSolo('bass', true, true);
  const solo = mixer.mixTrackBuffers(buffers);
  assert.ok(peakOf(solo.left) > 0.01);
  assert.equal(mixer.channelStates().find((c) => c.name === 'bass').audible, true);
  assert.equal(mixer.channelStates().find((c) => c.name === 'lead').audible, false);
  mixer.clearSolos();
  mixer.setTrackPan('lead', -1);
  mixer.setSend('lead', 'reverb', 0.5);
  const panned = mixer.mixTrackBuffers(buffers);
  assert.ok(rmsOf(panned.left) !== rmsOf(panned.right));
  const lead = project.getTrack('lead');
  lead.addAutomationPoint('volumeDb', 0, -30);
  lead.addAutomationPoint('volumeDb', 8, -6);
  assert.ok(lead.volumeDbAt(4) > -30 && lead.volumeDbAt(4) < -6);
});

test('beep songs compile to PIT frequencies and render', () => {
  assert.ok(listBeepSongs().length >= 5);
  assert.ok(BEEP_SONGS.sataAndagiMorning.notes.length > 8);
  const compiled = compileBeepSong('sataAndagiMorning');
  const stats = beepSequenceStats(compiled);
  assert.ok(stats.noteCount > 8);
  assert.ok(stats.maxCentsError < 5);
  const first = compiled.sequence.find((e) => e.type === 'note');
  assert.ok(first.pitDivisor > 100 && first.pitDivisor < 10000);
  assert.ok(Math.abs(first.quantizedFreq - first.freq) < 2);
  const writes = pitRegisterWrites(compiled);
  assert.ok(writes.some((w) => w.port === 0x42));
  assert.ok(writes.some((w) => w.port === 0x61));
  const pcm = renderBeepSong('pawSteps', { sampleRate: 22050 });
  assert.ok(pcm.length > 10000);
  assert.ok(peakOf(pcm) > 0.1);
  const fromText = compileBeepSong('C5:0.5 E5:0.5 R:0.5 G5:1', { bpm: 120 });
  assert.equal(fromText.sequence.length, 4);
  assert.equal(fromText.sequence[2].type, 'rest');
  const song = pianoNotesToBeepSong([
    { midi: 72, startBeat: 0, durationBeats: 0.5 },
    { midi: 76, startBeat: 1, durationBeats: 0.5 },
  ]);
  assert.equal(song.notes[1][0], 'R');
});

test('metronome and loop render', () => {
  const project = createDemoProject({ sampleRate: 22050 });
  const renderer = new OfflineRenderer(project);
  const withClick = renderer.render({ tailSeconds: 0, metronome: true, endBeat: 4 });
  assert.ok(peakOf(withClick.left) > 0.05);
  const looped = renderer.renderLoop(2, { tailSeconds: 0 });
  const single = renderer.renderLoop(1, { tailSeconds: 0 });
  assert.equal(looped.left.length, single.left.length * 2);
});

test('undo redo edits and transactions', () => {
  const project = createDemoProject({ sampleRate: 22050 });
  const history = new ProjectHistory(project);
  const originalBpm = project.bpm;
  history.edit('tempo up', (p) => p.setBpm(150));
  assert.equal(project.bpm, 150);
  assert.equal(history.undo(), 'tempo up');
  assert.equal(project.bpm, originalBpm);
  assert.equal(history.redo(), 'tempo up');
  assert.equal(project.bpm, 150);
  history.transact('rename and mute', (p) => {
    p.title = 'renamed';
    p.getTrack('lead').muted = true;
  });
  assert.equal(project.title, 'renamed');
  history.undo();
  assert.notEqual(project.title, 'renamed');
  assert.equal(project.getTrack('lead').muted, false);
  assert.throws(() => history.transact('bad edit', () => {
    project.title = 'broken';
    throw new Error('nope');
  }));
  assert.notEqual(project.title, 'broken');
});

test('project JSON save load roundtrip preserves music', () => {
  const project = createDemoProject({ sampleRate: 22050 });
  const json = project.serialize();
  const loaded = StudioProject.deserialize(json);
  assert.equal(loaded.title, project.title);
  assert.equal(loaded.tracks.length, project.tracks.length);
  assert.equal(loaded.summary().notes, project.summary().notes);
  assert.equal(loaded.getTrack('lead').clips[0].notes.length,
    project.getTrack('lead').clips[0].notes.length);
  assert.equal(loaded.loop.endBeat, 8);
  const rendered = renderProject(loaded, { tailSeconds: 0.1, endBeat: 4 });
  assert.ok(peakOf(rendered.left) > 0.03);
  assert.throws(() => StudioProject.fromJSON({ format: 'other', version: 1 }));
});
