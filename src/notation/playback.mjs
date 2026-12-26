// Playback scheduling: score -> timed note events (seconds), swing, dynamics.
import { fractionValue, makeFraction, addFractions, humanizeOffset, interpolateTempo } from './rhythm.mjs';
import { dynamicVelocity } from './score.mjs';
import { pitchToFrequency } from './pitch.mjs';
export const ARTICULATION_GATE = Object.freeze({
  staccato: 0.5, staccatissimo: 0.3, tenuto: 1.0, accent: 0.95, marcato: 0.8, fermata: 1.8, normal: 0.92,
});
export function gateForArticulations(articulations = []) {
  let gate = ARTICULATION_GATE.normal;
  for (const a of articulations) if (ARTICULATION_GATE[a] !== undefined) gate = Math.min(gate === ARTICULATION_GATE.normal ? ARTICULATION_GATE[a] : gate, ARTICULATION_GATE[a]);
  if (articulations.includes('fermata')) gate = ARTICULATION_GATE.fermata;
  return gate;
}
export function velocityForEvent(event, currentDynamic = 'mf') {
  let velocity = event.velocity ?? dynamicVelocity(event.dynamic ?? currentDynamic, 80);
  if (event.articulations?.includes('accent')) velocity += 14;
  if (event.articulations?.includes('marcato')) velocity += 20;
  if (event.articulations?.includes('staccato')) velocity += 4;
  return Math.max(1, Math.min(127, velocity));
}
export function buildTempoMap(score) {
  const points = [{ onset: makeFraction(0), bpm: score.tempo, measure: 1 }];
  const staff = score.staves[0];
  if (staff) {
    let onset = makeFraction(0);
    staff.measures.forEach((measure, i) => {
      if (i > 0 && measure.tempo) points.push({ onset, bpm: measure.tempo, measure: measure.number });
      onset = addFractions(onset, (measure.timeSignature ?? staff.timeSignature).measure);
    });
  }
  for (const change of score.tempoMap ?? []) {
    const measureOnset = measureOnsetFraction(score, change.measure);
    points.push({ onset: addFractions(measureOnset, change.beat ?? makeFraction(0)), bpm: change.bpm, measure: change.measure });
  }
  return points.sort((a, b) => fractionValue(a.onset) - fractionValue(b.onset));
}
export function measureOnsetFraction(score, measureNumber) {
  const staff = score.staves[0];
  let onset = makeFraction(0);
  if (!staff) return onset;
  for (let i = 0; i < measureNumber - 1 && i < staff.measures.length; i++) {
    onset = addFractions(onset, (staff.measures[i].timeSignature ?? staff.timeSignature).measure);
  }
  return onset;
}
export function onsetToSeconds(onset, tempoMap, beatUnit = 4) {
  // Integrate piecewise-constant tempo segments.
  const target = fractionValue(onset);
  let seconds = 0;
  for (let i = 0; i < tempoMap.length; i++) {
    const start = fractionValue(tempoMap[i].onset);
    const end = i + 1 < tempoMap.length ? fractionValue(tempoMap[i + 1].onset) : Infinity;
    if (target <= start) break;
    const segment = Math.min(target, end) - start;
    if (segment > 0) seconds += segment * beatUnit * (60 / tempoMap[i].bpm);
    if (target <= end) break;
  }
  return seconds;
}
export function durationToSecondsAt(onset, duration, tempoMap, beatUnit = 4) {
  return onsetToSeconds(addFractions(onset, duration), tempoMap, beatUnit) - onsetToSeconds(onset, tempoMap, beatUnit);
}
export function schedulePlayback(score, options = {}) {
  const tempoMap = buildTempoMap(score);
  const beatUnit = options.beatUnit ?? score.timeSignature.denominator;
  const swing = options.swing ?? 0.5;
  const swingSubdivision = options.swingSubdivision ?? makeFraction(1, 8);
  const humanizeMs = options.humanizeMs ?? 0;
  const seedBase = options.seed ?? 42;
  const transpose = options.transpose ?? 0;
  const startAt = options.startAt ?? 0;
  const measureOrder = options.expandRepeats ? score.expandRepeats() : null;
  const notes = [];
  let noteIndex = 0;
  const dynamicByStaff = new Map();
  const collect = (staff, staffIndex, rows) => {
    const openTies = new Map();
    for (const row of rows) {
      const event = row.event;
      if (event.dynamic) dynamicByStaff.set(staffIndex, event.dynamic);
      if (event.type === 'rest') continue;
      const onsetSecondsRaw = onsetToSeconds(row.onset, tempoMap, beatUnit);
      let swingDelay = 0;
      if (swing !== 0.5) {
        const unit = fractionValue(swingSubdivision);
        const index = Math.round(fractionValue(row.onset) / unit);
        if (index % 2 === 1) swingDelay = (swing - 0.5) * 2 * unit * beatUnit * (60 / interpolateTempo(tempoMap, row.onset));
      }
      const humanize = humanizeMs ? (humanizeOffset(seedBase + noteIndex * 7919, humanizeMs) / 1000) : 0;
      const durationSeconds = durationToSecondsAt(row.onset, event.duration, tempoMap, beatUnit);
      for (const pitch of event.pitches) {
        const midi = pitch.midi + transpose + (options.concertPitch && staff.transposition ? -staff.transposition : 0);
        const key = `${row.voice}:${midi}`;
        if (event.tieStop && openTies.has(key)) {
          const open = openTies.get(key);
          open.duration += durationSeconds;
          open.endTime = open.startTime + open.duration;
          if (!event.tieStart) openTies.delete(key);
          continue;
        }
        const gate = event.grace ? 0.9 : gateForArticulations(event.articulations);
        const note = {
          index: noteIndex++,
          pitch: pitch.name, midi, frequency: pitchToFrequency(midi, options.a4 ?? 440),
          staffIndex, staffName: staff.name, voice: row.voice, measure: row.measure.number,
          onset: row.onset, startTime: startAt + onsetSecondsRaw + swingDelay + humanize,
          duration: durationSeconds, soundingDuration: durationSeconds * gate, gate,
          velocity: velocityForEvent(event, dynamicByStaff.get(staffIndex) ?? 'mf'),
          dynamic: event.dynamic ?? dynamicByStaff.get(staffIndex) ?? null,
          articulations: [...(event.articulations ?? [])], lyric: event.lyric ?? null,
          channel: staff.midiChannel ?? staffIndex, program: staff.midiProgram ?? 0,
        };
        note.endTime = note.startTime + note.soundingDuration;
        notes.push(note);
        if (event.tieStart) openTies.set(key, note);
      }
    }
  };
  score.staves.forEach((staff, staffIndex) => {
    if (!measureOrder) { collect(staff, staffIndex, [...staff.iterateEvents()]); return; }
    const rows = [];
    let onset = makeFraction(0);
    for (const measureIndex of measureOrder) {
      const measure = staff.measures[measureIndex];
      if (!measure) continue;
      const ts = measure.timeSignature ?? staff.timeSignature;
      for (const voice of [...measure.voices.keys()].sort((a, b) => a - b)) {
        let pos = onset;
        for (const event of measure.events(voice)) {
          rows.push({ event, voice, measure, measureIndex, onset: pos, end: addFractions(pos, event.duration) });
          if (!event.grace) pos = addFractions(pos, event.duration);
        }
      }
      onset = addFractions(onset, ts.measure);
    }
    collect(staff, staffIndex, rows.sort((a, b) => fractionValue(a.onset) - fractionValue(b.onset) || a.voice - b.voice));
  });
  notes.sort((a, b) => a.startTime - b.startTime || a.staffIndex - b.staffIndex || a.midi - b.midi);
  notes.forEach((note, i) => { note.index = i; });
  const totalSeconds = notes.length ? Math.max(...notes.map((n) => n.startTime + n.duration)) - startAt : 0;
  return { notes, tempoMap, totalSeconds, beatUnit, swing };
}
export function scheduleMetronome(score, options = {}) {
  const tempoMap = buildTempoMap(score);
  const staff = score.staves[0];
  const clicks = [];
  if (!staff) return clicks;
  let onset = makeFraction(0);
  staff.measures.forEach((measure) => {
    const ts = measure.timeSignature ?? staff.timeSignature;
    const compound = ts.numerator > 3 && ts.numerator % 3 === 0;
    const beats = compound ? ts.numerator / 3 : ts.numerator;
    const beatFraction = compound ? makeFraction(3, ts.denominator) : makeFraction(1, ts.denominator);
    for (let beat = 0; beat < beats; beat++) {
      const clickOnset = addFractions(onset, makeFraction(beatFraction.numerator * beat, beatFraction.denominator));
      clicks.push({
        measure: measure.number, beat, accent: beat === 0,
        onset: clickOnset, startTime: (options.startAt ?? 0) + onsetToSeconds(clickOnset, tempoMap, ts.denominator),
        frequency: beat === 0 ? 1568 : 1046, velocity: beat === 0 ? 110 : 80,
      });
    }
    onset = addFractions(onset, ts.measure);
  });
  return clicks;
}
export function loopSchedule(schedule, loops = 2, gapSeconds = 0) {
  const out = [];
  for (let loop = 0; loop < loops; loop++) {
    const offset = loop * (schedule.totalSeconds + gapSeconds);
    for (const note of schedule.notes) out.push({ ...note, loop, startTime: note.startTime + offset, endTime: note.endTime + offset });
  }
  return { notes: out, totalSeconds: loops * schedule.totalSeconds + Math.max(0, loops - 1) * gapSeconds };
}
export function notesAtTime(schedule, time) {
  return schedule.notes.filter((n) => n.startTime <= time && time < n.endTime);
}
export function nextNoteAfter(schedule, time) {
  return schedule.notes.find((n) => n.startTime > time) ?? null;
}
export function scheduleRange(schedule, fromSeconds, toSeconds) {
  return schedule.notes.filter((n) => n.startTime >= fromSeconds && n.startTime < toSeconds);
}
export function measureStartTimes(score) {
  const tempoMap = buildTempoMap(score);
  const staff = score.staves[0];
  const out = [];
  if (!staff) return out;
  let onset = makeFraction(0);
  staff.measures.forEach((measure) => {
    out.push({ measure: measure.number, onset, startTime: onsetToSeconds(onset, tempoMap, score.timeSignature.denominator), bpm: interpolateTempo(tempoMap, onset) });
    onset = addFractions(onset, (measure.timeSignature ?? staff.timeSignature).measure);
  });
  return out;
}
export function totalPlaybackSeconds(score, options = {}) {
  return schedulePlayback(score, options).totalSeconds;
}
export function webAudioPlan(schedule, options = {}) {
  // Pure-data plan a WebAudio player can execute: oscillator + gain envelope per note.
  return schedule.notes.map((note) => ({
    type: options.waveform ?? 'triangle',
    frequency: note.frequency,
    startTime: note.startTime,
    stopTime: note.startTime + note.soundingDuration + 0.05,
    gain: (note.velocity / 127) * (options.masterGain ?? 0.5),
    attack: 0.005,
    release: Math.min(0.12, note.soundingDuration * 0.3),
    pitch: note.pitch,
  }));
}
export function pianoRollData(schedule) {
  return schedule.notes.map((note) => ({
    x: note.startTime, y: note.midi, width: note.soundingDuration, height: 1,
    velocity: note.velocity, pitch: note.pitch, staffIndex: note.staffIndex,
  }));
}
export function velocityCurve(schedule) {
  return schedule.notes.map((note) => ({ time: note.startTime, velocity: note.velocity, pitch: note.pitch }));
}
export function crescendoVelocities(count, fromDynamic = 'p', toDynamic = 'f') {
  const from = dynamicVelocity(fromDynamic); const to = dynamicVelocity(toDynamic);
  if (count <= 1) return [to];
  return Array.from({ length: count }, (_, i) => Math.round(from + (to - from) * (i / (count - 1))));
}
export function applyDynamicsRamp(score, fromMeasure, toMeasure, fromDynamic, toDynamic) {
  const copy = score.clone();
  const rows = copy.notesFlat().filter((r) => r.measure.number >= fromMeasure && r.measure.number <= toMeasure);
  const velocities = crescendoVelocities(rows.length, fromDynamic, toDynamic);
  rows.forEach((row, i) => { row.event.velocity = velocities[i]; });
  return copy;
}
export function countIn(score, measures = 1) {
  const clicks = scheduleMetronome(score);
  const perMeasure = clicks.filter((c) => c.measure === 1).length || 4;
  const beatSeconds = 60 / score.tempo;
  return Array.from({ length: perMeasure * measures }, (_, i) => ({
    beat: i % perMeasure, accent: i % perMeasure === 0,
    startTime: i * beatSeconds, frequency: i % perMeasure === 0 ? 1568 : 1046,
  }));
}
