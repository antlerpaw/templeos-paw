import { ZoneMap, SampleZone } from "./zones.mjs";
import { Voice, VoiceAllocator } from "./voice.mjs";
import { AdsrEnvelope, ModEnvelope, Lfo, ModMatrix } from "./envelope.mjs";
import { EffectsChain } from "./effects.mjs";
import { Mixer } from "./mixer.mjs";
import { GranularEngine, GranularVoice } from "./granular.mjs";
import { MidiState, CC, parseMidiMessage, expandNoteEvents } from "./midi.mjs";
import { PresetLibrary, buildPresetZones, getPreset } from "./presets.mjs";
import { EditHistory } from "./history.mjs";
import { clamp, clamp01, dbToGain, rms, peak } from "./util.mjs";
import { encodeWav, parseWav } from "./wav.mjs";
export class SamplerEngine {
  constructor(opts = {}) {
    this.sampleRate = opts.sampleRate ?? 48000;
    this.zoneMap = new ZoneMap();
    this.allocator = new VoiceAllocator(opts.polyphony ?? 32, opts.stealMode ?? "quietest");
    this.polyphony = opts.polyphony ?? 32;
    this.mono = opts.mono ?? false;
    this.legato = opts.legato ?? false;
    this.glideMs = opts.glideMs ?? 60;
    this.ampEnv = new AdsrEnvelope(opts.ampEnv ?? { attack: 0.003, decay: 0.4, sustain: 0.75, release: 0.3 });
    this.filterEnv = new AdsrEnvelope(opts.filterEnv ?? { attack: 0.002, decay: 0.35, sustain: 0.35, release: 0.25 });
    this.modEnv = new ModEnvelope(opts.modEnvPoints ?? undefined, opts.modEnv ?? {});
    this.lfo1 = new Lfo(opts.lfo1 ?? { rateHz: 5, depth: 0 });
    this.lfo2 = new Lfo(opts.lfo2 ?? { rateHz: 0.7, waveform: "triangle", depth: 0 });
    this.modMatrix = new ModMatrix(opts.modRoutes ?? []);
    this.filterKind = opts.filterKind ?? "lowpass";
    this.cutoff = opts.cutoff ?? 15000;
    this.resonance = opts.resonance ?? 0.15;
    this.filterEnvAmount = opts.filterEnvAmount ?? 0.3;
    this.keyTrackCutoff = opts.keyTrackCutoff ?? 0.4;
    this.masterGainDb = opts.masterGainDb ?? -3;
    this.pan = opts.pan ?? 0;
    this.interpolation = opts.interpolation ?? "cubic";
    this.roundRobinMode = opts.roundRobinMode ?? "roundRobin";
    this.sends = { delay: opts.sends?.delay ?? 0.08, reverb: opts.sends?.reverb ?? 0.22 };
    this.effects = new EffectsChain(this.sampleRate, opts.effects ?? {});
    this.mixer = new Mixer(this.sampleRate);
    this.channel = this.mixer.addChannel({ name: opts.name ?? "sampler", gainDb: 0, sends: this.sends });
    this.midiState = new MidiState();
    this.granularEnabled = opts.granularEnabled ?? false;
    this.granularSettings = opts.granular ?? {};
    this.granularVoices = [];
    this.presetLibrary = new PresetLibrary(this.sampleRate);
    this.currentPresetId = null;
    this.history = new EditHistory({ maxEntries: 80 });
    this.name = opts.name ?? "DAW3 Sampler";
    this.lastNote = null;
  }
  addZone(zoneOpts) {
    return this.zoneMap.addZone(zoneOpts instanceof SampleZone ? zoneOpts : new SampleZone(zoneOpts));
  }
  addSample(channels, sampleRate, opts = {}) {
    return this.addZone({ channels, sampleRate, ...opts });
  }
  importWav(arrayBuffer, opts = {}) {
    const parsed = parseWav(arrayBuffer);
    const loop = parsed.loopPoints?.loops?.[0];
    const zone = this.addZone({
      name: opts.name ?? "imported",
      sampleName: opts.sampleName ?? "imported.wav",
      channels: parsed.channels,
      sampleRate: parsed.sampleRate,
      rootNote: opts.rootNote ?? parsed.loopPoints?.midiNote ?? 60,
      keyLow: opts.keyLow ?? 0,
      keyHigh: opts.keyHigh ?? 127,
      loopMode: opts.loopMode ?? (loop ? "forward" : "off"),
      loopStart: loop?.start ?? 0,
      loopEnd: loop?.end ?? null,
      ...opts,
    });
    return zone;
  }
  loadPreset(id) {
    const preset = this.presetLibrary.get(id);
    const before = this.snapshotParameters();
    this.zoneMap.clear();
    this.allSoundOff();
    const zones = buildPresetZones(preset, this.sampleRate);
    for (const zone of zones) this.zoneMap.addZone(new SampleZone(zone));
    this.ampEnv = new AdsrEnvelope(preset.ampEnv);
    this.filterKind = preset.filter?.kind ?? "lowpass";
    this.cutoff = preset.filter?.cutoff ?? 15000;
    this.resonance = preset.filter?.resonance ?? 0.15;
    this.filterEnvAmount = preset.filter?.envAmount ?? 0.3;
    this.sends = { ...(preset.sends ?? { delay: 0, reverb: 0 }) };
    this.channel.sends = { ...this.sends };
    this.polyphony = preset.polyphony ?? 32;
    this.allocator.maxVoices = this.polyphony;
    this.mono = preset.mono ?? false;
    if (preset.lfo1) this.lfo1 = new Lfo(preset.lfo1);
    else this.lfo1 = new Lfo({ rateHz: 5, depth: 0 });
    this.modMatrix = new ModMatrix(preset.modRoutes ?? []);
    this.granularEnabled = Boolean(preset.granular);
    this.granularSettings = preset.granular ?? {};
    this.effects.chorusInsertMix = preset.chorusMix ?? 0;
    this.effects.chorus.mix = preset.chorusMix ?? 0;
    this.currentPresetId = id;
    this.name = preset.name;
    this.history.push(`load preset ${preset.name}`, before, this.snapshotParameters());
    return preset;
  }
  snapshotParameters() {
    return {
      name: this.name,
      presetId: this.currentPresetId,
      ampEnv: this.ampEnv.toJSON(),
      filterKind: this.filterKind,
      cutoff: this.cutoff,
      resonance: this.resonance,
      filterEnvAmount: this.filterEnvAmount,
      masterGainDb: this.masterGainDb,
      pan: this.pan,
      sends: { ...this.sends },
      polyphony: this.polyphony,
      mono: this.mono,
      granularEnabled: this.granularEnabled,
      zones: this.zoneMap.toJSON(),
    };
  }
  applyParameters(params) {
    if (!params) return;
    this.name = params.name ?? this.name;
    this.currentPresetId = params.presetId ?? null;
    if (params.ampEnv) this.ampEnv = AdsrEnvelope.fromJSON(params.ampEnv);
    this.filterKind = params.filterKind ?? this.filterKind;
    this.cutoff = params.cutoff ?? this.cutoff;
    this.resonance = params.resonance ?? this.resonance;
    this.filterEnvAmount = params.filterEnvAmount ?? this.filterEnvAmount;
    this.masterGainDb = params.masterGainDb ?? this.masterGainDb;
    this.pan = params.pan ?? this.pan;
    if (params.sends) {
      this.sends = { ...params.sends };
      this.channel.sends = { ...this.sends };
    }
    this.polyphony = params.polyphony ?? this.polyphony;
    this.allocator.maxVoices = this.polyphony;
    this.mono = params.mono ?? this.mono;
    this.granularEnabled = params.granularEnabled ?? this.granularEnabled;
  }
  setParameter(label, mutatorFn, coalesce = false) {
    const before = this.snapshotParameters();
    mutatorFn(this);
    const after = this.snapshotParameters();
    if (coalesce) this.history.coalesce(label, before, after);
    else this.history.push(label, before, after);
  }
  undo() {
    return this.history.undo((params) => this.applyParameters(params));
  }
  redo() {
    return this.history.redo((params) => this.applyParameters(params));
  }
  noteOn(note, velocity = 100, channel = 0) {
    if (velocity <= 0) return this.noteOff(note, 0, channel);
    this.midiState.noteOn(channel, note, velocity);
    if (this.mono) {
      for (const voice of this.allocator.activeVoices()) voice.release();
      for (const gv of this.granularVoices) if (gv.isActive) gv.release(0.05);
    }
    const selections = this.zoneMap.select(note, velocity, "attack", this.roundRobinMode);
    const created = [];
    const channelGain = this.midiState.effectiveGain(channel);
    for (const { zone, gain } of selections) {
      if (zone.offGroup !== null && zone.offGroup !== undefined) {
        for (const other of this.allocator.activeVoices()) {
          if (other.zone?.group === zone.offGroup) other.release();
        }
      }
      if (this.granularEnabled) {
        const gv = new GranularVoice({
          ...this.granularSettings,
          buffer: zone.channels[0],
          sampleRate: this.sampleRate,
          note,
          rootNote: zone.rootNote,
          velocity,
        });
        this.granularVoices.push(gv);
        created.push(gv);
      } else {
        const voice = new Voice({
          zone,
          note,
          velocity,
          channel,
          sampleRate: this.sampleRate,
          zoneGain: gain,
          ampEnv: zone.envelope ? new AdsrEnvelope(zone.envelope) : this.ampEnv,
          filterEnv: this.filterEnv,
          modEnv: this.modEnv,
          lfo1: this.lfo1,
          lfo2: this.lfo2,
          modMatrix: this.modMatrix,
          filterKind: zone.filter?.type ?? this.filterKind,
          cutoff: zone.filter?.cutoff ?? this.cutoff,
          resonance: zone.filter?.resonance ?? this.resonance,
          filterEnvAmount: this.filterEnvAmount,
          keyTrackCutoff: this.keyTrackCutoff,
          gain: channelGain,
          pan: this.pan,
          interpolation: this.interpolation,
        });
        voice.pitchBendSemitones = this.midiState.pitchBendSemitones(channel);
        voice.modWheel = this.midiState.channelState(channel).modWheel;
        this.allocator.allocate(voice);
        created.push(voice);
      }
    }
    this.lastNote = note;
    return created;
  }
  noteOff(note, velocity = 0, channel = 0) {
    const result = this.midiState.noteOff(channel, note);
    if (!result.releaseNow) {
      for (const voice of this.allocator.voicesForNote(note, channel)) voice.sustained = true;
      return 0;
    }
    return this.releaseVoicesForNote(note, channel);
  }
  releaseVoicesForNote(note, channel = 0) {
    let count = this.allocator.releaseNote(note, channel);
    for (const gv of this.granularVoices) {
      if (gv.isActive && gv.note === note && !gv.released) {
        gv.release(this.ampEnv.release);
        count++;
      }
    }
    const releaseZones = this.zoneMap.select(note, 80, "release", this.roundRobinMode);
    for (const { zone, gain } of releaseZones) {
      const voice = new Voice({
        zone, note, velocity: 70, channel, sampleRate: this.sampleRate, zoneGain: gain * 0.6,
        ampEnv: new AdsrEnvelope({ attack: 0.002, decay: 0.25, sustain: 0, release: 0.1 }),
        filterKind: this.filterKind, cutoff: this.cutoff, resonance: this.resonance,
        gain: 1, pan: this.pan, interpolation: this.interpolation,
      });
      this.allocator.allocate(voice);
    }
    return count;
  }
  setSustainPedal(down, channel = 0) {
    const toRelease = this.midiState.setSustain(channel, down);
    let count = 0;
    for (const note of toRelease) count += this.releaseVoicesForNote(note, channel);
    if (!down) {
      for (const voice of this.allocator.activeVoices()) voice.sustained = false;
    }
    return count;
  }
  controlChange(controller, value, channel = 0) {
    if (controller === CC.SUSTAIN) return this.setSustainPedal(value >= 64, channel);
    const result = this.midiState.applyControlChange(channel, controller, value);
    const state = this.midiState.channelState(channel);
    if (controller === CC.MOD_WHEEL) this.allocator.setModWheel(state.modWheel, channel);
    if (controller === CC.BRIGHTNESS) this.cutoff = 400 * Math.pow(2, (value / 127) * 5);
    if (controller === CC.RESONANCE) this.resonance = clamp01(value / 127);
    if (controller === CC.ATTACK_TIME) this.ampEnv.attack = 0.001 + Math.pow(value / 127, 2) * 2;
    if (controller === CC.RELEASE_TIME) this.ampEnv.release = 0.02 + Math.pow(value / 127, 2) * 3;
    if (controller === CC.ALL_NOTES_OFF) this.allNotesOff(channel);
    if (controller === CC.ALL_SOUND_OFF) this.allSoundOff();
    if (result.allNotesOff) for (const note of result.allNotesOff) this.releaseVoicesForNote(note, channel);
    return result;
  }
  pitchBend(normalized, channel = 0) {
    const state = this.midiState.channelState(channel);
    state.pitchBend = clamp(normalized, -1, 1);
    this.allocator.setPitchBend(this.midiState.pitchBendSemitones(channel), channel);
  }
  aftertouch(value, note = null, channel = 0) {
    this.allocator.setAftertouch(value, note, channel);
  }
  handleMidiBytes(bytes) {
    const message = parseMidiMessage(bytes);
    if (!message) return null;
    if (message.type === "noteOn") this.noteOn(message.note, message.velocity, message.channel);
    else if (message.type === "noteOff") this.noteOff(message.note, message.velocity, message.channel);
    else if (message.type === "controlChange") this.controlChange(message.controller, message.value, message.channel);
    else if (message.type === "pitchBend") this.pitchBend(message.value, message.channel);
    else if (message.type === "channelAftertouch") this.aftertouch(message.value, null, message.channel);
    else if (message.type === "polyAftertouch") this.aftertouch(message.value, message.note, message.channel);
    return message;
  }
  allNotesOff(channel = null) {
    if (channel === null) {
      this.allocator.allNotesOff();
      for (const gv of this.granularVoices) if (gv.isActive) gv.release(this.ampEnv.release);
    } else {
      for (const voice of this.allocator.activeVoices()) if (voice.channel === channel) voice.release();
    }
  }
  allSoundOff() {
    this.allocator.allSoundOff();
    this.granularVoices.length = 0;
    this.effects.clear();
  }
  activeVoiceCount() {
    return this.allocator.activeVoices().length + this.granularVoices.filter((g) => g.isActive).length;
  }
  renderBlock(frames) {
    const dryL = new Float32Array(frames);
    const dryR = new Float32Array(frames);
    for (const voice of this.allocator.voices.slice()) {
      if (voice.isActive) voice.renderBlock(frames, dryL, dryR, 0);
    }
    this.allocator.prune();
    for (const gv of this.granularVoices) {
      if (gv.isActive) gv.renderBlock(frames, dryL, dryR, 0);
    }
    this.granularVoices = this.granularVoices.filter((g) => g.isActive);
    const channelProcessed = this.channel.processBlock(dryL, dryR, 0, false);
    const wet = this.effects.processBlock(channelProcessed.left, channelProcessed.right, this.channel.sendAmountsAt(0));
    const masterGain = dbToGain(this.masterGainDb);
    const outL = new Float32Array(frames);
    const outR = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
      outL[i] = this.mixer.limit(wet.left[i] * masterGain);
      outR[i] = this.mixer.limit(wet.right[i] * masterGain);
    }
    return { left: outL, right: outR };
  }
  renderOffline(events, seconds, opts = {}) {
    const frames = Math.round(seconds * this.sampleRate);
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    const expanded = expandNoteEvents(events.slice().sort((a, b) => a.time - b.time));
    const blockSize = opts.blockSize ?? 256;
    let eventIndex = 0;
    for (let pos = 0; pos < frames; pos += blockSize) {
      const blockEndTime = (pos + blockSize) / this.sampleRate;
      while (eventIndex < expanded.length && expanded[eventIndex].time < blockEndTime) {
        const event = expanded[eventIndex++];
        if (event.type === "noteOn") this.noteOn(event.note, event.velocity ?? 96, event.channel ?? 0);
        else if (event.type === "noteOff") this.noteOff(event.note, event.velocity ?? 0, event.channel ?? 0);
        else if (event.type === "controlChange") this.controlChange(event.controller, event.value, event.channel ?? 0);
        else if (event.type === "pitchBend") this.pitchBend(event.value, event.channel ?? 0);
        else if (event.type === "sustain") this.setSustainPedal(event.down, event.channel ?? 0);
      }
      const block = this.renderBlock(Math.min(blockSize, frames - pos));
      left.set(block.left, pos);
      right.set(block.right, pos);
    }
    return { left, right, sampleRate: this.sampleRate, analysis: this.mixer.analyze(left, right) };
  }
  renderNote(note, velocity = 100, gateSeconds = 1, tailSeconds = 1) {
    return this.renderOffline(
      [{ type: "noteOn", note, velocity, time: 0, duration: gateSeconds }],
      gateSeconds + tailSeconds,
    );
  }
  exportWav(rendered, opts = {}) {
    return encodeWav([rendered.left, rendered.right], this.sampleRate, {
      bitsPerSample: opts.bitsPerSample ?? 24,
      float: opts.float ?? false,
      dither: opts.dither ?? false,
    });
  }
  describe() {
    return {
      name: this.name,
      presetId: this.currentPresetId,
      zones: this.zoneMap.zones.length,
      activeVoices: this.activeVoiceCount(),
      polyphony: this.polyphony,
      granularEnabled: this.granularEnabled,
      coverage: this.zoneMap.coverageReport(),
    };
  }
}
export function createSamplerWithPreset(presetId, opts = {}) {
  const engine = new SamplerEngine(opts);
  engine.loadPreset(presetId);
  engine.history.clear();
  return engine;
}
export { getPreset };
