import { ChoirVoice } from './formant.mjs';
import { humanizeEvents, intonationAdjust } from './humanize.mjs';
import { Mixer, analyzeLevels, applyFade, stereoWidth } from './mixer.mjs';
import { resolvePreset } from './presets.mjs';
import { applyReverb, generateHallIR } from './reverb.mjs';
import { SATB, balanceGains, createSATB, getSection } from './sections.mjs';
import { clamp, clamp01, dbToGain, equalPowerPan, normalizeBuffer } from './util.mjs';
export function expandEventToSingers(event, section, options = {}) {
  const divisiCount = event.divisiCount || 1;
  const groups = section.divisiGroups(divisiCount);
  const singers = groups[event.divisiIndex || 0] || section.singers;
  return singers.map((singer) => ({
    event,
    singer,
    detuneCents: (event.detuneCents ?? 0) + singer.detuneCents,
    start: Math.max(0, event.start + singer.timingOffsetSec * (options.timingSpread ?? 1)),
    gain: singer.gain / Math.sqrt(Math.max(1, section.singerCount)),
    pan: clamp(section.pan + singer.panOffset, -1, 1),
  }));
}
export function renderSectionStem(events, section, options = {}) {
  const sampleRate = options.sampleRate ?? 44100;
  const preset = resolvePreset(options.preset);
  const duration = options.duration ?? events.reduce((max, e) => Math.max(max, e.start + e.duration), 0) + 0.35;
  const length = Math.ceil(duration * sampleRate);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const sectionEvents = events.filter((event) => event.section === section.id);
  const sorted = sectionEvents.slice().sort((a, b) => a.start - b.start);
  let previousMidiByDivisi = new Map();
  for (const event of sorted) {
    const expanded = expandEventToSingers(event, section, options);
    const glideKey = event.divisiIndex || 0;
    const previousMidi = previousMidiByDivisi.get(glideKey);
    for (const assignment of expanded) {
      const singer = assignment.singer;
      const voiceOptions = singer.voiceOptions(sampleRate);
      voiceOptions.breathiness = clamp01(preset.breathiness * (0.7 + singer.breathiness));
      voiceOptions.brightness = clamp(singer.brightness + preset.brightness, -1, 1);
      if (preset.formantScaleFactor) voiceOptions.formantScale *= preset.formantScaleFactor;
      voiceOptions.vibrato.depthCents = preset.vibratoDepthCents * (singer.vibratoDepth / Math.max(1, getSection(section.id).vibratoDepth));
      voiceOptions.vibrato.rateHz = preset.vibratoRateHz * (singer.vibratoRate / getSection(section.id).vibratoRate);
      const voice = new ChoirVoice(voiceOptions);
      const legatoGlide = event.articulation === 'legato' && previousMidi !== undefined && previousMidi !== event.midi;
      const rendered = voice.renderNote({
        ...event,
        detuneCents: assignment.detuneCents,
        glideFromMidi: legatoGlide ? previousMidi : undefined,
        glideSec: legatoGlide ? clamp(Math.abs(event.midi - previousMidi) * 0.018, 0.05, 0.16) : undefined,
      });
      const startSample = Math.round(assignment.start * sampleRate);
      const panGains = equalPowerPan(assignment.pan);
      const gain = assignment.gain * (options.sectionGain ?? 1);
      for (let i = 0; i < rendered.length && startSample + i < length; i++) {
        left[startSample + i] += rendered[i] * gain * panGains.left;
        right[startSample + i] += rendered[i] * gain * panGains.right;
      }
    }
    previousMidiByDivisi.set(glideKey, event.midi);
  }
  return { sampleRate, channels: [left, right], section: section.id };
}
export function renderChoir(events, options = {}) {
  const sampleRate = options.sampleRate ?? 44100;
  const preset = resolvePreset(options.preset);
  let prepared = events;
  if (options.humanize !== false) {
    prepared = humanizeEvents(prepared, {
      seed: options.seed ?? 42,
      timingMs: options.humanizeTimingMs ?? preset.humanizeTimingMs,
      pitchCents: options.humanizePitchCents ?? preset.humanizePitchCents,
      velocity: options.humanizeVelocity ?? 0.055,
    });
  }
  if (options.justIntonation) prepared = intonationAdjust(prepared, { amount: options.justIntonationAmount ?? 0.5, tonicPc: options.tonicPc ?? 0 });
  const choir = options.choir || createSATB({
    singersPerSection: options.singersPerSection ?? preset.singersPerSection,
    singers: options.singers,
    seed: options.seed ?? 5,
    breathiness: preset.breathiness,
  });
  const gains = balanceGains(choir);
  const eventDuration = prepared.reduce((max, e) => Math.max(max, e.start + e.duration), 0);
  const duration = options.duration ?? eventDuration + (options.tailSec ?? 0.4);
  const stems = {};
  const stemBuffers = {};
  for (const sectionId of Object.keys(choir)) {
    const stem = renderSectionStem(prepared, choir[sectionId], {
      sampleRate,
      preset,
      duration,
      sectionGain: gains[sectionId] ?? 1,
    });
    stemBuffers[sectionId] = stem;
    stems[sectionId] = stem.channels[0].map((value, index) => (value + stem.channels[1][index]) * 0.5);
  }
  let buffer;
  if (options.useMixer === false) {
    const left = new Float32Array(Math.ceil(duration * sampleRate));
    const right = new Float32Array(Math.ceil(duration * sampleRate));
    for (const stem of Object.values(stemBuffers)) {
      for (let i = 0; i < left.length; i++) {
        left[i] += stem.channels[0][i] || 0;
        right[i] += stem.channels[1][i] || 0;
      }
    }
    buffer = { sampleRate, channels: [left, right] };
  } else {
    const mixer = new Mixer({
      sampleRate,
      masterGainDb: options.masterGainDb ?? preset.masterGainDb,
      compressor: { thresholdDb: -19, ratio: preset.compressionRatio, makeupDb: 1.2 },
      limiter: { ceiling: 0.94 },
    });
    for (const sectionId of SATB) {
      if (choir[sectionId]) mixer.addChannel(sectionId, { pan: choir[sectionId].pan, gainDb: choir[sectionId].gainDb });
    }
    for (const sectionId of Object.keys(choir)) {
      if (!SATB.includes(sectionId)) mixer.addChannel(sectionId, { pan: choir[sectionId].pan, gainDb: choir[sectionId].gainDb });
    }
    buffer = mixer.mix(stems).buffer;
    const stemLeft = new Float32Array(buffer.channels[0].length);
    const stemRight = new Float32Array(buffer.channels[1].length);
    for (const stem of Object.values(stemBuffers)) {
      for (let i = 0; i < stemLeft.length; i++) {
        stemLeft[i] += (stem.channels[0][i] || 0) * 0.42;
        stemRight[i] += (stem.channels[1][i] || 0) * 0.42;
      }
    }
    for (let i = 0; i < stemLeft.length; i++) {
      buffer.channels[0][i] = buffer.channels[0][i] * 0.58 + stemLeft[i] * dbToGain(preset.masterGainDb);
      buffer.channels[1][i] = buffer.channels[1][i] * 0.58 + stemRight[i] * dbToGain(preset.masterGainDb);
    }
  }
  buffer = stereoWidth(buffer, options.width ?? preset.width);
  let ir = null;
  if (options.reverb !== false) {
    ir = generateHallIR({
      hall: options.hall ?? preset.hall,
      sampleRate,
      seed: options.reverbSeed ?? 23,
      duration: options.reverbDuration,
    });
    const reverberated = applyReverb(buffer, { ir, wet: options.wet ?? preset.wet, tail: options.reverbTail ?? true });
    buffer = { sampleRate, channels: reverberated.channels };
  }
  buffer = applyFade(buffer, options.fadeInSec ?? 0.012, options.fadeOutSec ?? 0.08);
  if (options.normalize !== false) normalizeBuffer(buffer, options.targetPeak ?? 0.89);
  return {
    buffer,
    stems: stemBuffers,
    events: prepared,
    choir,
    preset,
    ir,
    levels: analyzeLevels(buffer),
    duration: buffer.channels[0].length / sampleRate,
  };
}
export function renderScore(compiled, options = {}) {
  return renderChoir(compiled.events, options);
}
export function renderChord(midis, options = {}) {
  const duration = options.duration ?? 2.4;
  const sections = options.sections || SATB.slice(0, midis.length);
  const events = midis.map((midi, index) => ({
    section: sections[index] || 'soprano',
    midi,
    start: 0,
    duration,
    velocity: options.velocity ?? 0.72,
    articulation: options.articulation || 'legato',
    syllable: options.syllable || options.vowel || 'a',
    lang: options.lang || 'pl',
    divisiIndex: 0,
    divisiCount: 1,
    phraseId: 0,
  }));
  return renderChoir(events, options);
}
export function renderUnison(midi, options = {}) {
  const sections = options.sections || SATB;
  const events = sections.map((section) => ({
    section,
    midi: midi + (section === 'tenor' || section === 'bass' ? -12 : 0),
    start: 0,
    duration: options.duration ?? 2,
    velocity: options.velocity ?? 0.66,
    articulation: 'legato',
    syllable: options.syllable || 'o',
    lang: options.lang || 'pl',
    divisiIndex: 0,
    divisiCount: 1,
    phraseId: 0,
  }));
  return renderChoir(events, options);
}
export function estimateRenderCost(events, options = {}) {
  const preset = resolvePreset(options.preset);
  const singers = options.singersPerSection ?? preset.singersPerSection;
  const totalNoteSeconds = events.reduce((sum, event) => sum + event.duration, 0);
  const singerNoteSeconds = totalNoteSeconds * singers;
  return {
    events: events.length,
    singersPerSection: singers,
    totalNoteSeconds,
    singerNoteSeconds,
    estimatedSamples: Math.round(singerNoteSeconds * (options.sampleRate ?? 44100)),
  };
}
