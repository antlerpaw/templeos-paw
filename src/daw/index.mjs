import { TempoMap, extractNotes, writeMidiFile, parseMidiFile } from "./midi.mjs";
import { PianoRollClip, generateChordProgression, generateMelody, generateBassline } from "./pianoroll.mjs";
import { createSubtractiveSynth, createFmSynth, createWavetableSynth, DrumSynth } from "./synth.mjs";
import { Sampler } from "./sampler.mjs";
import { Mixer } from "./mixer.mjs";
import { PluginHost } from "./plugin.mjs";
import { OfflineRenderer, Transport, encodeWav, Metronome } from "./render.mjs";
import { ConvolverReverb, FeedbackDelay } from "./effects.mjs";
import { sineBuffer } from "./dsp.mjs";
export * from "./midi.mjs";
export * from "./dsp.mjs";
export * from "./synth.mjs";
export * from "./effects.mjs";
export * from "./sampler.mjs";
export * from "./pianoroll.mjs";
export * from "./mixer.mjs";
export * from "./plugin.mjs";
export * from "./render.mjs";
export class DawTrack {
  constructor(options = {}) {
    this.id = options.id ?? "track-" + Math.random().toString(36).slice(2, 8);
    this.name = options.name ?? "Track";
    this.type = options.type ?? "midi";
    this.instrument = options.instrument ?? "subtractive";
    this.clip = options.clip ?? new PianoRollClip({ name: this.name });
    this.volumeDb = options.volumeDb ?? 0;
    this.pan = options.pan ?? 0;
    this.muted = options.muted ?? false;
    this.soloed = options.soloed ?? false;
    this.patch = options.patch ?? {};
    this.audioBuffer = options.audioBuffer ?? null;
    this.channelId = null;
  }
  addNote(note) { return this.clip.addNote(note); }
  notes() { return this.clip.notes; }
  toJSON() {
    return {
      id: this.id, name: this.name, type: this.type, instrument: this.instrument,
      volumeDb: this.volumeDb, pan: this.pan, muted: this.muted, soloed: this.soloed,
      patch: this.patch, clip: this.clip.toJSON(),
    };
  }
  static fromJSON(data) {
    const track = new DawTrack(data);
    track.clip = PianoRollClip.fromJSON(data.clip ?? {});
    return track;
  }
}
export class DawProject {
  constructor(options = {}) {
    this.name = options.name ?? "Untitled";
    this.sampleRate = options.sampleRate ?? 44100;
    this.bpm = options.bpm ?? 120;
    this.beatsPerBar = options.beatsPerBar ?? 4;
    this.ticksPerQuarter = options.ticksPerQuarter ?? 480;
    this.tracks = [];
    this.tempoMap = new TempoMap(this.ticksPerQuarter);
    this.tempoMap.setTempoAtTick(0, this.bpm);
    this.transport = new Transport({ bpm: this.bpm, beatsPerBar: this.beatsPerBar, ticksPerQuarter: this.ticksPerQuarter });
    this.mixer = new Mixer(this.sampleRate);
    this.pluginHost = new PluginHost(this.sampleRate);
    this.lengthBars = options.lengthBars ?? 8;
  }
  addTrack(options = {}) {
    const track = options instanceof DawTrack ? options : new DawTrack(options);
    const channel = this.mixer.addChannel({ name: track.name, volumeDb: track.volumeDb, pan: track.pan });
    track.channelId = channel.id;
    this.tracks.push(track);
    return track;
  }
  removeTrack(id) {
    const track = this.tracks.find((t) => t.id === id);
    if (!track) return false;
    if (track.channelId) this.mixer.removeChannel(track.channelId);
    this.tracks = this.tracks.filter((t) => t.id !== id);
    return true;
  }
  getTrack(id) { return this.tracks.find((t) => t.id === id) ?? null; }
  setBpm(bpm, atTick = 0) {
    if (atTick === 0) this.bpm = bpm;
    this.tempoMap.setTempoAtTick(atTick, bpm);
    this.transport.bpm = this.bpm;
  }
  durationTicks() {
    return this.lengthBars * this.beatsPerBar * this.ticksPerQuarter;
  }
  durationSeconds() {
    return this.tempoMap.tickToSeconds(this.durationTicks());
  }
  samplesPerTick() {
    return (this.sampleRate * 60) / (this.bpm * this.ticksPerQuarter);
  }
  createInstrument(track) {
    if (track.instrument === "subtractive") return createSubtractiveSynth(this.sampleRate, track.patch);
    if (track.instrument === "fm") return createFmSynth(this.sampleRate, track.patch);
    if (track.instrument === "wavetable") return createWavetableSynth(this.sampleRate, track.patch);
    if (track.instrument === "sampler") {
      const sampler = new Sampler(this.sampleRate, track.patch);
      const buffer = track.patch.sampleBuffer ?? sineBuffer(this.sampleRate, 261.63, this.sampleRate, 0.7);
      sampler.addZone({ buffer, rootNote: track.patch.rootNote ?? 60, loopStart: 1000, loopEnd: Math.min(buffer.length - 1000, 20000), loopMode: "forward" });
      return sampler;
    }
    throw new Error("unknown instrument " + track.instrument);
  }
  renderTrack(track, durationSamples) {
    const notes = track.clip.notes.filter((n) => !n.muted);
    const samplesPerTick = this.samplesPerTick();
    if (track.instrument === "drums") {
      const drums = new DrumSynth(this.sampleRate);
      const out = new Float32Array(durationSamples);
      const drumMap = new Map([[36, () => drums.kick()], [38, () => drums.snare()], [42, () => drums.hihat(0.06, false)], [46, () => drums.hihat(0.3, true)], [39, () => drums.clap()]]);
      for (const note of notes) {
        const make = drumMap.get(note.note);
        if (!make) continue;
        const hit = make();
        const start = Math.round(note.startTick * samplesPerTick);
        const velocityGain = (note.velocity ?? 96) / 127;
        for (let i = 0; i < hit.length && start + i < durationSamples; i++) {
          out[start + i] += hit[i] * velocityGain;
        }
      }
      return out;
    }
    const instrument = this.createInstrument(track);
    if (instrument instanceof Sampler) {
      const events = [];
      for (const note of notes) {
        events.push({ sample: Math.round(note.startTick * samplesPerTick), type: "on", note: note.note, velocity: note.velocity });
        events.push({ sample: Math.round(note.endTick * samplesPerTick), type: "off", note: note.note });
      }
      events.sort((a, b) => a.sample - b.sample);
      const out = new Float32Array(durationSamples);
      let eventIndex = 0;
      for (let i = 0; i < durationSamples; i++) {
        while (eventIndex < events.length && events[eventIndex].sample <= i) {
          const event = events[eventIndex++];
          if (event.type === "on") instrument.noteOn(event.note, event.velocity);
          else instrument.noteOff(event.note);
        }
        out[i] = instrument.next();
      }
      return out;
    }
    return instrument.renderNotes(notes, durationSamples, samplesPerTick);
  }
  render(options = {}) {
    const durationSamples = Math.ceil(this.durationSeconds() * this.sampleRate) + Math.round((options.tailSec ?? 0.5) * this.sampleRate);
    const channelBuffers = new Map();
    for (const track of this.tracks) {
      const channel = this.mixer.getChannel(track.channelId);
      if (channel) {
        channel.muted = track.muted;
        channel.soloed = track.soloed;
        channel.setVolumeDb(track.volumeDb);
        channel.setPan(track.pan);
      }
      channelBuffers.set(track.channelId, this.renderTrack(track, durationSamples));
    }
    let mixed = this.mixer.mix(channelBuffers);
    if (options.metronome) {
      const metro = new Metronome(this.sampleRate, { bpm: this.bpm, beatsPerBar: this.beatsPerBar });
      const click = metro.render(this.lengthBars);
      for (let i = 0; i < Math.min(click.length, durationSamples); i++) {
        mixed.left[i] += click[i] * 0.5;
        mixed.right[i] += click[i] * 0.5;
      }
    }
    if (this.pluginHost.chain.length > 0) {
      mixed = this.pluginHost.processBuffer(mixed.left, mixed.right);
    }
    return { left: mixed.left, right: mixed.right, sampleRate: this.sampleRate, durationSec: durationSamples / this.sampleRate };
  }
  exportWav(options = {}) {
    const rendered = this.render(options);
    return encodeWav([rendered.left, rendered.right], this.sampleRate, options);
  }
  exportMidi() {
    const conductorEvents = [
      { tick: 0, type: "meta", name: "trackName", text: this.name },
      ...this.tempoMap.toMetaEvents(),
      { tick: 0, type: "meta", name: "timeSignature", numerator: this.beatsPerBar, denominator: 4 },
    ];
    const tracks = [{ events: conductorEvents }];
    for (const track of this.tracks) {
      const events = [{ tick: 0, type: "meta", name: "trackName", text: track.name }];
      for (const note of track.clip.notes) {
        events.push({ tick: note.startTick, type: "noteOn", channel: note.channel ?? 0, note: note.note, velocity: note.velocity });
        events.push({ tick: note.endTick, type: "noteOff", channel: note.channel ?? 0, note: note.note, velocity: 0 });
      }
      tracks.push({ events });
    }
    return writeMidiFile({
      format: 1,
      division: { type: "ppq", ticksPerQuarter: this.ticksPerQuarter },
      tracks,
    });
  }
  importMidi(bytes) {
    const song = parseMidiFile(bytes);
    const notes = extractNotes(song);
    this.tempoMap = TempoMap.fromSong(song);
    this.bpm = this.tempoMap.bpmAtTick(0);
    const byTrack = new Map();
    for (const note of notes) {
      if (!byTrack.has(note.trackIndex)) byTrack.set(note.trackIndex, []);
      byTrack.get(note.trackIndex).push(note);
    }
    for (const [trackIndex, trackNotes] of byTrack) {
      const track = this.addTrack({ name: "Imported " + trackIndex, instrument: "subtractive" });
      for (const note of trackNotes) {
        track.clip.addNote({
          note: note.note, startTick: note.startTick,
          durationTicks: Math.max(30, note.durationTicks), velocity: note.velocity, channel: note.channel,
        });
      }
    }
    return notes.length;
  }
  addSendEffect(busId, effect, name) {
    const bus = this.mixer.addBus({ id: busId, name: name ?? busId, isReturn: true });
    bus.addEffect(effect);
    return bus;
  }
  setupDefaultSends() {
    const reverb = new ConvolverReverb(this.sampleRate, { mix: 1, durationSec: 1.8, wetGain: 0.8 });
    this.addSendEffect("reverb", reverb, "Reverb");
    const delay = new FeedbackDelay(this.sampleRate, { mix: 1, delaySec: 60 / this.bpm * 0.75, feedback: 0.38 });
    this.addSendEffect("delay", delay, "Delay");
    return { reverb, delay };
  }
  toJSON() {
    return {
      name: this.name, sampleRate: this.sampleRate, bpm: this.bpm,
      beatsPerBar: this.beatsPerBar, ticksPerQuarter: this.ticksPerQuarter,
      lengthBars: this.lengthBars,
      tempoPoints: this.tempoMap.points,
      tracks: this.tracks.map((t) => t.toJSON()),
      mixer: this.mixer.toJSON(),
    };
  }
  static fromJSON(data) {
    const project = new DawProject(data);
    for (const point of data.tempoPoints ?? []) project.tempoMap.setTempoAtTick(point.tick, point.bpm);
    for (const trackData of data.tracks ?? []) {
      project.addTrack(DawTrack.fromJSON(trackData));
    }
    return project;
  }
}
export function createDemoProject(sampleRate = 44100) {
  const project = new DawProject({ name: "Sata Andagi Demo", sampleRate, bpm: 112, lengthBars: 4 });
  const chords = project.addTrack({ name: "Chords", instrument: "wavetable", volumeDb: -8, patch: { kind: "harmonic", position: 0.35 } });
  for (const note of generateChordProgression(60, "major", [0, 5, 3, 4], { ticksPerChord: 1920, voiceLeading: true })) {
    chords.clip.addNote(note);
  }
  const melody = project.addTrack({ name: "Melody", instrument: "fm", volumeDb: -6, patch: { algorithm: "stack" } });
  for (const note of generateMelody({ rootNote: 72, scale: "majorPentatonic", steps: 32, stepTicks: 240, seed: 2026 })) {
    melody.clip.addNote(note);
  }
  const bass = project.addTrack({ name: "Bass", instrument: "subtractive", volumeDb: -7, patch: { cutoffHz: 900, resonance: 0.5 } });
  for (const note of generateBassline(36, "major", [0, 5, 3, 4], { stepTicks: 240, octaveJumps: true })) {
    bass.clip.addNote(note);
  }
  const drums = project.addTrack({ name: "Drums", instrument: "drums", volumeDb: -5 });
  for (let step = 0; step < 32; step++) {
    const tick = step * 240;
    if (step % 4 === 0) drums.clip.addNote({ note: 36, startTick: tick, durationTicks: 120, velocity: 120 });
    if (step % 8 === 4) drums.clip.addNote({ note: 38, startTick: tick, durationTicks: 120, velocity: 110 });
    drums.clip.addNote({ note: step % 8 === 7 ? 46 : 42, startTick: tick, durationTicks: 60, velocity: step % 2 === 0 ? 90 : 60 });
  }
  return project;
}
export function renderDemoWav(sampleRate = 44100) {
  const project = createDemoProject(sampleRate);
  const renderer = new OfflineRenderer(sampleRate);
  void renderer;
  return project.exportWav({ bitDepth: 16, normalize: false });
}
