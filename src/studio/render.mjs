import {
  clamp, dcOffset, fadeIn, fadeOut, gainToDb, mixInto,
  peakOf, rmsOf, stereoToMono, zeroCrossingRate,
} from '../audio/util.mjs';
import { analyzeBuffer, magnitudeSpectrum, nextPowerOfTwo } from '../audio/fft.mjs';
import { encodeWavMono, encodeWavStereo, parseWavHeader } from '../audio/wav.mjs';
import { DrumSynth } from '../audio/synth.mjs';
import { TrackerSong, DEFAULT_INSTRUMENTS } from '../audio/tracker.mjs';
import { Clip, StudioProject, Track } from './project.mjs';
import { PianoRoll } from './pianoroll.mjs';
import { TrackerEditor } from './tracker.mjs';
import { PresetEditor, getPreset } from './synthpresets.mjs';
import { StudioMixer } from './mixer.mjs';
import { compileBeepSong, renderCompiledBeepSong } from './beepsongs.mjs';
export function swingOffsetBeats(beat, swing, gridBeats = 0.5) {
  if (!swing) return 0;
  const unit = Math.round(beat / gridBeats);
  if (Math.abs(beat - unit * gridBeats) > 1e-6) return 0;
  return unit % 2 === 1 ? gridBeats * clamp(swing, 0, 0.75) * 0.5 : 0;
}
export function collectPianoEvents(project, track, range) {
  const events = [];
  for (const clip of track.clips) {
    if (clip.muted || clip.kind !== 'piano') continue;
    const repeats = clip.loop
      ? Math.max(1, Math.ceil(clip.lengthBeats / Math.max(0.25, clipContentBeats(clip))))
      : 1;
    const contentBeats = clipContentBeats(clip);
    for (let repeat = 0; repeat < repeats; repeat++) {
      for (const note of clip.notes) {
        if (note.muted) continue;
        const localStart = note.startBeat - clip.offsetBeats + repeat * contentBeats;
        if (localStart < 0 || localStart >= clip.lengthBeats) continue;
        const startBeat = clip.startBeat + localStart;
        const endBeat = Math.min(
          clip.endBeat, startBeat + note.durationBeats,
        );
        if (endBeat <= range.startBeat || startBeat >= range.endBeat) continue;
        events.push({
          midi: note.midi,
          velocity: note.velocity,
          channel: note.channel ?? 0,
          startBeat: startBeat + swingOffsetBeats(startBeat, project.swing),
          endBeat,
          clipId: clip.id,
          gain: clip.gain,
        });
      }
    }
  }
  events.sort((a, b) => a.startBeat - b.startBeat || a.midi - b.midi);
  return events;
}
export function clipContentBeats(clip) {
  let end = 0;
  for (const note of clip.notes ?? []) {
    end = Math.max(end, note.startBeat + note.durationBeats);
  }
  return end > 0 ? end : clip.lengthBeats;
}
export function renderPianoTrack(project, track, range, totalSamples) {
  const out = new Float32Array(totalSamples);
  const events = collectPianoEvents(project, track, range);
  if (events.length === 0) return out;
  const preset = new PresetEditor(getPreset(track.preset));
  const synth = preset.createSynth(project.sampleRate);
  const scheduled = events.map((event) => ({
    ...event,
    startSample: Math.max(0, project.beatToSample(event.startBeat - range.startBeat)),
    endSample: Math.max(0, project.beatToSample(event.endBeat - range.startBeat)),
  })).sort((a, b) => a.startSample - b.startSample);
  const noteOffs = scheduled.map((event) => ({
    sample: event.endSample,
    midi: event.midi,
  })).sort((a, b) => a.sample - b.sample);
  let eventIndex = 0;
  let offIndex = 0;
  for (let i = 0; i < totalSamples; i++) {
    while (eventIndex < scheduled.length && scheduled[eventIndex].startSample <= i) {
      const event = scheduled[eventIndex];
      eventIndex += 1;
      synth.noteOn(event.midi, event.velocity, { duty: preset.preset.duty });
    }
    while (offIndex < noteOffs.length && noteOffs[offIndex].sample <= i) {
      synth.noteOff(noteOffs[offIndex].midi);
      offIndex += 1;
    }
    let sum = 0;
    for (const voice of synth.voices) {
      if (voice.isSounding) sum += voice.nextSample();
    }
    out[i] = sum * (preset.preset.masterGain ?? 0.8);
  }
  return out;
}
export function renderDrumClip(project, clip, range, totalSamples, out) {
  const drums = new DrumSynth({ sampleRate: project.sampleRate });
  const steps = clip.steps ?? {};
  const stepBeats = steps.stepBeats ?? 0.25;
  const lanes = {
    kick: () => drums.kick(),
    snare: () => drums.snare(),
    hat: () => drums.hat(),
    openHat: () => drums.hat({ open: true }),
    clap: () => drums.clap(),
    tom: () => drums.tom(120),
  };
  for (const [lane, pattern] of Object.entries(steps)) {
    if (lane === 'stepBeats' || !Array.isArray(pattern)) continue;
    const make = lanes[lane];
    if (!make) continue;
    const patternBeats = pattern.length * stepBeats;
    const repeats = clip.loop
      ? Math.max(1, Math.ceil(clip.lengthBeats / patternBeats))
      : 1;
    for (let repeat = 0; repeat < repeats; repeat++) {
      pattern.forEach((velocity, index) => {
        if (!velocity) return;
        const localBeat = repeat * patternBeats + index * stepBeats
          - clip.offsetBeats;
        if (localBeat < 0 || localBeat >= clip.lengthBeats) return;
        const beat = clip.startBeat + localBeat
          + swingOffsetBeats(clip.startBeat + localBeat, project.swing, stepBeats * 2);
        if (beat < range.startBeat || beat >= range.endBeat) return;
        const sample = project.beatToSample(beat - range.startBeat);
        const gain = (typeof velocity === 'number' && velocity > 1
          ? velocity / 127
          : velocity) * clip.gain;
        mixInto(out, make(), gain, sample);
      });
    }
  }
  return out;
}
export function renderTrackerClip(project, clip, range, totalSamples, out) {
  if (!clip.pattern) return out;
  const editor = TrackerEditor.fromJSON(clip.pattern);
  const rowsPerBeat = clip.pattern.rowsPerBeat ?? 4;
  const bpm = project.bpmAtBeat(clip.startBeat);
  const song = new TrackerSong({
    sampleRate: project.sampleRate,
    bpm,
    rowsPerBeat,
    patterns: [editor.pattern],
    order: [0],
    instruments: DEFAULT_INSTRUMENTS,
    channels: editor.pattern.channels,
    masterGain: 0.8,
  });
  const rendered = song.render({ tailSeconds: 0.25 });
  const offset = project.beatToSample(clip.startBeat - range.startBeat);
  mixInto(out, rendered, clip.gain, Math.max(0, offset));
  return out;
}
export function renderBeepClip(project, clip, range, totalSamples, out) {
  if (!clip.melody) return out;
  const bpm = project.bpmAtBeat(clip.startBeat);
  const compiled = compileBeepSong(clip.melody, { bpm });
  const rendered = renderCompiledBeepSong(compiled, {
    sampleRate: project.sampleRate,
    volume: 0.3,
  });
  const offset = project.beatToSample(clip.startBeat - range.startBeat);
  mixInto(out, rendered, clip.gain, Math.max(0, offset));
  return out;
}
export function renderTrackBuffer(project, track, range, totalSamples) {
  if (track.kind === 'piano') {
    return renderPianoTrack(project, track, range, totalSamples);
  }
  const out = new Float32Array(totalSamples);
  for (const clip of track.clips) {
    if (clip.muted) continue;
    if (clip.endBeat <= range.startBeat || clip.startBeat >= range.endBeat) continue;
    if (clip.kind === 'drums') renderDrumClip(project, clip, range, totalSamples, out);
    else if (clip.kind === 'tracker') renderTrackerClip(project, clip, range, totalSamples, out);
    else if (clip.kind === 'beep') renderBeepClip(project, clip, range, totalSamples, out);
    else if (clip.kind === 'piano') {
      const pianoTrack = new Track({
        id: track.id, name: track.name, kind: 'piano',
        preset: track.preset, clips: [clip],
      });
      const buffer = renderPianoTrack(project, pianoTrack, range, totalSamples);
      mixInto(out, buffer, 1, 0);
    }
  }
  return out;
}
export function metronomeEvents(project, range) {
  const events = [];
  const beatsPerBar = project.beatsPerBar;
  const firstBeat = Math.ceil(range.startBeat);
  for (let beat = firstBeat; beat < range.endBeat; beat++) {
    const beatInBar = ((beat % beatsPerBar) + beatsPerBar) % beatsPerBar;
    events.push({
      beat,
      accent: Math.abs(beatInBar) < 1e-9,
      bar: Math.floor(beat / beatsPerBar),
    });
  }
  return events;
}
export function renderMetronome(project, range, totalSamples, opts = {}) {
  const out = new Float32Array(totalSamples);
  const volume = clamp(opts.volume ?? 0.35, 0, 1);
  const accentFreq = opts.accentFreq ?? 1568;
  const beatFreq = opts.beatFreq ?? 1046;
  const clickSeconds = opts.clickSeconds ?? 0.045;
  const clickSamples = Math.round(clickSeconds * project.sampleRate);
  for (const event of metronomeEvents(project, range)) {
    const start = project.beatToSample(event.beat - range.startBeat);
    const freq = event.accent ? accentFreq : beatFreq;
    const gain = volume * (event.accent ? 1 : 0.7);
    for (let i = 0; i < clickSamples; i++) {
      const index = start + i;
      if (index < 0 || index >= out.length) continue;
      const envelope = Math.exp(-i / (clickSamples * 0.35));
      out[index] += Math.sin(2 * Math.PI * freq * i / project.sampleRate)
        * gain * envelope;
    }
  }
  return out;
}
export function resolveRenderRange(project, opts = {}) {
  const startBeat = opts.startBeat ?? 0;
  let endBeat = opts.endBeat ?? project.lengthBeats;
  if (opts.loopOnly && project.loop) {
    return { startBeat: project.loop.startBeat, endBeat: project.loop.endBeat };
  }
  if (opts.bars) endBeat = startBeat + opts.bars * project.beatsPerBar;
  if (!(endBeat > startBeat)) throw new RangeError('render range is empty');
  return { startBeat, endBeat };
}
export class OfflineRenderer {
  constructor(project, opts = {}) {
    this.project = project;
    this.mixer = new StudioMixer(project, opts);
    this.tailSeconds = opts.tailSeconds ?? 0.6;
  }
  renderRange(opts = {}) {
    const project = this.project;
    const range = resolveRenderRange(project, opts);
    const rangeSeconds = project.beatToSeconds(range.endBeat)
      - project.beatToSeconds(range.startBeat);
    const totalSamples = Math.ceil(
      (rangeSeconds + (opts.tailSeconds ?? this.tailSeconds)) * project.sampleRate,
    );
    const trackBuffers = new Map();
    for (const track of project.tracks) {
      if (opts.onlyTrack && track.id !== opts.onlyTrack && track.name !== opts.onlyTrack) {
        continue;
      }
      trackBuffers.set(track.id, renderTrackBuffer(project, track, range, totalSamples));
    }
    if (opts.metronome) {
      const clickTrack = new Track({
        id: 'metronome', name: 'metronome', kind: 'audio',
        volumeDb: opts.metronomeVolumeDb ?? -10, pan: 0,
      });
      project.tracks.push(clickTrack);
      try {
        trackBuffers.set(
          'metronome',
          renderMetronome(project, range, totalSamples, opts),
        );
        return this.finishMix(trackBuffers, range, totalSamples, opts);
      } finally {
        project.tracks = project.tracks.filter((t) => t.id !== 'metronome');
      }
    }
    return this.finishMix(trackBuffers, range, totalSamples, opts);
  }
  finishMix(trackBuffers, range, totalSamples, opts) {
    const mixed = this.mixer.mixTrackBuffers(trackBuffers, {
      project: this.project,
      startBeat: range.startBeat,
      compress: opts.compress ?? false,
    });
    let { left, right } = mixed;
    if (opts.fadeInSeconds) {
      const samples = Math.round(opts.fadeInSeconds * this.project.sampleRate);
      fadeIn(left, samples);
      fadeIn(right, samples);
    }
    if (opts.fadeOutSeconds) {
      const samples = Math.round(opts.fadeOutSeconds * this.project.sampleRate);
      fadeOut(left, samples);
      fadeOut(right, samples);
    }
    if (opts.normalize) {
      const peak = Math.max(peakOf(left), peakOf(right));
      if (peak > 0) {
        const gain = clamp(opts.normalizeTarget ?? 0.95, 0.1, 1) / peak;
        for (let i = 0; i < left.length; i++) {
          left[i] *= gain;
          right[i] *= gain;
        }
      }
    }
    return {
      left,
      right,
      sampleRate: this.project.sampleRate,
      range,
      durationSeconds: totalSamples / this.project.sampleRate,
      trackBuffers,
      report: mixed.report,
    };
  }
  render(opts = {}) {
    return this.renderRange(opts);
  }
  renderLoop(repeats = 1, opts = {}) {
    if (!this.project.loop) throw new RangeError('project has no loop region');
    const single = this.renderRange({ ...opts, loopOnly: true, tailSeconds: 0 });
    if (repeats === 1) return single;
    const length = single.left.length * repeats;
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    for (let i = 0; i < repeats; i++) {
      left.set(single.left, i * single.left.length);
      right.set(single.right, i * single.right.length);
    }
    return {
      ...single,
      left,
      right,
      durationSeconds: length / this.project.sampleRate,
    };
  }
  renderStems(opts = {}) {
    const range = resolveRenderRange(this.project, opts);
    const rangeSeconds = this.project.beatToSeconds(range.endBeat)
      - this.project.beatToSeconds(range.startBeat);
    const totalSamples = Math.ceil(
      (rangeSeconds + (opts.tailSeconds ?? this.tailSeconds)) * this.project.sampleRate,
    );
    const stems = new Map();
    for (const track of this.project.tracks) {
      const buffer = renderTrackBuffer(this.project, track, range, totalSamples);
      stems.set(track.id, {
        trackId: track.id,
        name: track.name,
        buffer,
        peak: peakOf(buffer),
        rms: rmsOf(buffer),
      });
    }
    return stems;
  }
  exportWav(opts = {}) {
    const rendered = this.renderRange(opts);
    const bytes = encodeWavStereo(rendered.left, rendered.right, rendered.sampleRate);
    return { bytes, header: parseWavHeader(bytes), rendered };
  }
  exportMonoWav(opts = {}) {
    const rendered = this.renderRange(opts);
    const mono = stereoToMono(rendered.left, rendered.right);
    const bytes = encodeWavMono(mono, rendered.sampleRate);
    return { bytes, header: parseWavHeader(bytes), rendered, mono };
  }
  exportStemWavs(opts = {}) {
    const stems = this.renderStems(opts);
    const out = new Map();
    for (const [id, stem] of stems) {
      out.set(id, {
        name: stem.name,
        bytes: encodeWavMono(stem.buffer, this.project.sampleRate),
      });
    }
    return out;
  }
}
export function renderProject(project, opts = {}) {
  return new OfflineRenderer(project, opts).render(opts);
}
export function exportProjectWav(project, opts = {}) {
  return new OfflineRenderer(project, opts).exportWav(opts);
}
export function analyzeRender(rendered, opts = {}) {
  const left = rendered.left ?? rendered;
  const right = rendered.right ?? rendered.left ?? rendered;
  const sampleRate = rendered.sampleRate ?? opts.sampleRate ?? 44100;
  const mono = left === right ? left : stereoToMono(left, right);
  const peak = Math.max(peakOf(left), peakOf(right));
  const rms = rmsOf(mono);
  const segmentLength = Math.min(
    mono.length,
    opts.fftSize ?? 8192,
  );
  const segmentStart = Math.max(0, Math.floor((mono.length - segmentLength) / 2));
  const segment = mono.slice(segmentStart, segmentStart + segmentLength);
  const fftSize = nextPowerOfTwo(Math.max(256, segment.length));
  const analysis = analyzeBuffer(segment, sampleRate, { size: fftSize });
  const magnitudes = magnitudeSpectrum(segment, { size: fftSize });
  let silentSamples = 0;
  for (let i = 0; i < mono.length; i++) {
    if (Math.abs(mono[i]) < 0.0005) silentSamples += 1;
  }
  return {
    sampleRate,
    frames: mono.length,
    durationSeconds: mono.length / sampleRate,
    peak,
    peakDb: gainToDb(peak),
    rms,
    rmsDb: gainToDb(rms),
    crestFactorDb: gainToDb(peak) - gainToDb(rms),
    dcOffset: dcOffset(mono),
    zeroCrossingRate: zeroCrossingRate(mono),
    silenceRatio: mono.length ? silentSamples / mono.length : 0,
    clipping: peak >= 1,
    dominantFrequency: analysis.dominantFrequency,
    spectralCentroid: analysis.centroid,
    spectralRolloff: analysis.rolloff,
    spectralFlatness: analysis.flatness,
    bassEnergy: analysis.bassEnergy,
    midEnergy: analysis.midEnergy,
    trebleEnergy: analysis.trebleEnergy,
    peaks: analysis.peaks,
    spectrumBins: magnitudes.length,
    fftSize,
  };
}
export function waveformPeaks(buffer, buckets = 128) {
  if (!Number.isInteger(buckets) || buckets < 1) {
    throw new RangeError('buckets must be a positive integer');
  }
  const out = [];
  const perBucket = Math.max(1, Math.floor(buffer.length / buckets));
  for (let bucket = 0; bucket < buckets; bucket++) {
    const start = bucket * perBucket;
    const end = bucket === buckets - 1 ? buffer.length : start + perBucket;
    let min = 0;
    let max = 0;
    let sumSquares = 0;
    for (let i = start; i < end; i++) {
      min = Math.min(min, buffer[i]);
      max = Math.max(max, buffer[i]);
      sumSquares += buffer[i] * buffer[i];
    }
    out.push({
      min,
      max,
      peak: Math.max(Math.abs(min), Math.abs(max)),
      rms: end > start ? Math.sqrt(sumSquares / (end - start)) : 0,
    });
  }
  return out;
}
export function loudnessEstimateDb(buffer) {
  const rms = rmsOf(buffer);
  if (rms <= 0) return -Infinity;
  return 20 * Math.log10(rms) - 3;
}
export function normalizeStereo(left, right, targetPeak = 0.95) {
  const peak = Math.max(peakOf(left), peakOf(right));
  if (peak === 0) return { left, right, gain: 1 };
  const gain = clamp(targetPeak, 0.1, 1) / peak;
  const outLeft = new Float32Array(left.length);
  const outRight = new Float32Array(right.length);
  for (let i = 0; i < left.length; i++) outLeft[i] = left[i] * gain;
  for (let i = 0; i < right.length; i++) outRight[i] = right[i] * gain;
  return { left: outLeft, right: outRight, gain };
}
export function trimSilence(buffer, threshold = 0.0005) {
  let start = 0;
  let end = buffer.length;
  while (start < end && Math.abs(buffer[start]) < threshold) start += 1;
  while (end > start && Math.abs(buffer[end - 1]) < threshold) end -= 1;
  return buffer.slice(start, end);
}
export function createDemoProject(opts = {}) {
  const project = new StudioProject({
    title: opts.title ?? 'sata andagi cloud clock studio demo',
    bpm: opts.bpm ?? 120,
    sampleRate: opts.sampleRate ?? 44100,
    timeSignature: { numerator: 4, denominator: 4 },
    keyRoot: 60,
    scaleName: 'majorPentatonic',
  });
  const leadRoll = new PianoRoll([], { rootMidi: 60, scaleName: 'majorPentatonic' });
  leadRoll.addMelody(
    ['C5', 'E5', 'G5', 'E5', 'A5', 'G5', 'E5', 'D5',
      'C5', 'D5', 'E5', 'G5', 'E5', null, 'C5', null],
    0, 0.5, { velocity: 104 },
  );
  const lead = project.addTrack({
    name: 'lead', kind: 'piano', preset: 'sataAndagiLead',
    volumeDb: -7, pan: -0.1, sends: { reverb: 0.35, delay: 0.22, chorus: 0 },
  });
  lead.addClip(new Clip({
    kind: 'piano', name: 'cloud melody', startBeat: 0, lengthBeats: 8,
    notes: leadRoll.toJSON(),
  }));
  const bassRoll = new PianoRoll();
  bassRoll.addMelody(['C3', null, 'G2', null, 'A2', null, 'F2', null], 0, 1, {
    velocity: 98, durationBeats: 0.9,
  });
  const bass = project.addTrack({
    name: 'bass', kind: 'piano', preset: 'pawBassStudio',
    volumeDb: -8, pan: 0,
  });
  bass.addClip(new Clip({
    kind: 'piano', name: 'paw bass', startBeat: 0, lengthBeats: 8,
    notes: bassRoll.toJSON(),
  }));
  const drums = project.addTrack({
    name: 'drums', kind: 'drums', preset: 'noiseHat', volumeDb: -9,
  });
  drums.addClip(new Clip({
    kind: 'drums', name: 'cute kit', startBeat: 0, lengthBeats: 8, loop: true,
    steps: {
      stepBeats: 0.25,
      kick: [110, 0, 0, 0, 0, 0, 0, 0, 110, 0, 0, 0, 0, 0, 0, 0],
      snare: [0, 0, 0, 0, 100, 0, 0, 0, 0, 0, 0, 0, 100, 0, 0, 0],
      hat: [70, 0, 55, 0, 70, 0, 55, 0, 70, 0, 55, 0, 70, 0, 55, 60],
    },
  }));
  const speaker = project.addTrack({
    name: 'speaker', kind: 'beep', preset: 'chipSquare',
    volumeDb: -16, pan: 0.25, muted: true,
  });
  speaker.addClip(new Clip({
    kind: 'beep', name: 'beep answer', startBeat: 0, lengthBeats: 8,
    melody: 'sataAndagiMorning',
  }));
  const tracker = project.addTrack({
    name: 'tracker arp', kind: 'tracker', preset: 'chipArp',
    volumeDb: -15, pan: 0.3, muted: true,
  });
  const editor = new TrackerEditor();
  editor.fillNoteSequence(0, ['C5', 'E5', 'G5', 'C6', 'G5', 'E5'], 0, 4, {
    instrument: 0, volume: 44,
  });
  tracker.addClip(new Clip({
    kind: 'tracker', name: 'arp pattern', startBeat: 0, lengthBeats: 8,
    pattern: { ...editor.toJSON(), rowsPerBeat: 4 },
  }));
  project.addMarker(0, 'intro');
  project.addMarker(4, 'answer');
  project.setLoop(0, 8, true);
  return project;
}
export function demoRenderAnalysis(opts = {}) {
  const project = createDemoProject(opts);
  const rendered = renderProject(project, { tailSeconds: 0.4 });
  return { project, rendered, analysis: analyzeRender(rendered) };
}
