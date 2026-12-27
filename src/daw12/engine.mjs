import { Rng, clamp, clamp01, dbToLin, lerp, midiToFreq, peak } from './dsp.mjs';
import { PhysicalString } from './strings.mjs';
import { Section, articulationEnvelope, createOrchestra, getInstrument } from './sections.mjs';
import { Mixer, panGains } from './mixer.mjs';
import { HallReverb } from './hall.mjs';
import { encodeWav } from './wav.mjs';
import { scoreToMidi } from './midi.mjs';
export class Voice {
  constructor(event, player, section, options) {
    this.event = event;
    this.player = player;
    this.section = section;
    this.sampleRate = options.sampleRate;
    const instrument = getInstrument(event.instrument);
    const detuneRatio = Math.pow(2, (player.detuneCents * (section.humanize ?? 1)) / 1200);
    this.string = new PhysicalString({
      sampleRate: options.sampleRate,
      kind: instrument.body,
      model: options.model || 'karplus',
      midi: event.midi,
      brightness: clamp01((options.brightness ?? event.brightness ?? instrument.brightness) + player.brightnessOffset),
      damping: options.damping ?? instrument.damping,
      stiffness: options.stiffness ?? instrument.stiffness,
      vibratoRate: (options.vibratoRate ?? instrument.vibratoRate) * player.vibratoRateScale,
      vibratoDepthCents: (options.vibratoDepthCents ?? instrument.vibratoDepthCents) * event.vibratoScale * section.vibratoScale,
      bodyMix: options.bodyMix ?? 0.8,
      seed: options.seedBase + player.index * 131 + event.midi * 17,
      gain: 1,
    });
    this.string.baseFrequency = midiToFreq(event.midi) * detuneRatio;
    this.string.string.setFrequency(this.string.baseFrequency);
    if (event.harmonicNode > 1) this.string.setHarmonic(event.harmonicNode);
    if (event.glideFromMidi !== undefined && event.glideSeconds > 0) {
      this.string.baseFrequency = midiToFreq(event.glideFromMidi) * detuneRatio;
      this.string.string.setFrequency(this.string.baseFrequency);
      this.string.setNote(event.midi, event.glideSeconds);
      this.string.baseFrequency = midiToFreq(event.glideFromMidi) * detuneRatio;
    }
    this.startSample = Math.round((event.startSeconds + (player.timingOffsetMs / 1000) * (section.humanize ?? 1)) * options.sampleRate);
    this.durationSamples = Math.max(64, Math.round((event.durationSeconds + event.release) * options.sampleRate));
    this.envelope = articulationEnvelope(event.articulation, this.durationSamples / options.sampleRate, options.sampleRate);
    this.velocity = clamp01(event.velocity * player.gainScale);
    this.pan = clamp(section.pan + player.panOffset, -1, 1);
    this.started = false;
    this.position = 0;
    this.tremoloPhase = player.vibratoPhase;
  }
  start() {
    const event = this.event;
    if (event.plucked) {
      if (event.articulation === 'colLegno') this.string.colLegno(this.velocity);
      else this.string.pizz(this.velocity);
    } else {
      const pressure = clamp01(event.bowPressure * this.player.bowPressureScale);
      this.string.bow(pressure, event.bowSpeed, event.bowPosition);
    }
    this.started = true;
  }
  renderInto(left, right, send) {
    if (!this.started) this.start();
    const gains = panGains(this.pan);
    const sectionGain = this.section.ensembleGain();
    const voiceGain = sectionGain * (0.35 + this.velocity * 0.9);
    const releaseStart = Math.round(this.event.durationSeconds * this.sampleRate);
    for (let i = 0; i < this.durationSamples; i++) {
      const idx = this.startSample + i;
      if (idx < 0) {
        this.string.processSample();
        continue;
      }
      if (idx >= left.length) break;
      if (i === releaseStart && this.event.bowed) this.string.release();
      let sample = this.string.processSample();
      let env = this.envelope[Math.min(i, this.envelope.length - 1)];
      if (this.event.tremoloRate > 0) {
        const trem = 0.5 + 0.5 * Math.sin(2 * Math.PI * (this.event.tremoloRate * i) / this.sampleRate + this.tremoloPhase);
        env *= 1 - this.event.tremoloDepth * 0.35 * trem;
      }
      if (this.event.muted) sample *= 0.72;
      if (this.event.snap && i < 90) sample += (i % 2 === 0 ? 1 : -1) * this.velocity * Math.exp(-i / 18) * 0.22;
      const value = sample * env * voiceGain;
      left[idx] += value * gains.left;
      right[idx] += value * gains.right;
      if (send) send[idx] += value * 0.5;
      this.position++;
    }
    return this;
  }
}
export class StringsEngine {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate || 48000;
    this.options = options;
    this.sections = options.sections || createOrchestra(options.orchestra);
    this.mixer = new Mixer(this.sampleRate, {
      masterGainDb: options.masterGainDb ?? 0,
      ceilingDb: options.ceilingDb ?? -0.4,
      masterCompression: options.masterCompression,
      softClipDrive: options.softClipDrive ?? 0,
    });
    this.hall = options.hall === false ? null : new HallReverb(this.sampleRate, {
      preset: options.hallPreset || 'concertHall',
      wet: options.hallWet ?? 0.28,
      duration: options.hallDuration,
      seed: options.hallSeed ?? 4242,
    });
    this.seedBase = options.seed ?? 1000;
    this.maxPlayersPerNote = options.maxPlayersPerNote ?? 16;
  }
  sectionForEvent(event) {
    if (this.sections[event.track]) return this.sections[event.track];
    for (const section of Object.values(this.sections)) {
      if (section.instrument.name === event.instrument) return section;
    }
    const created = new Section(event.instrument, { name: event.track, seed: 77 });
    this.sections[event.track] = created;
    return created;
  }
  renderCompiled(compiled, options = {}) {
    const tailSeconds = options.tailSeconds ?? (this.hall ? Math.min(3, this.hall.ir.duration) : 0.4);
    const totalSeconds = compiled.durationSeconds + tailSeconds;
    const length = Math.max(1, Math.ceil(totalSeconds * this.sampleRate));
    const dryLeft = new Float32Array(length);
    const dryRight = new Float32Array(length);
    const send = new Float32Array(length);
    let voiceCount = 0;
    for (const event of compiled.events) {
      const section = this.sectionForEvent(event);
      let players = section.playersForNote(event.chordIndex, event.chordSize);
      if (players.length > this.maxPlayersPerNote) players = players.slice(0, this.maxPlayersPerNote);
      for (const player of players) {
        const voice = new Voice(event, player, section, {
          sampleRate: this.sampleRate,
          model: options.model || this.options.model,
          brightness: options.brightness ?? this.options.brightness,
          damping: options.damping ?? this.options.damping,
          stiffness: options.stiffness ?? this.options.stiffness,
          vibratoRate: options.vibratoRate ?? this.options.vibratoRate,
          vibratoDepthCents: options.vibratoDepthCents ?? this.options.vibratoDepthCents,
          bodyMix: options.bodyMix ?? this.options.bodyMix,
          seedBase: this.seedBase + voiceCount * 977,
        });
        voice.renderInto(dryLeft, dryRight, send);
        voiceCount++;
      }
    }
    let left = dryLeft;
    let right = dryRight;
    if (this.hall && options.hall !== false) {
      const wet = this.hall.processSend(send, dryLeft, dryRight);
      left = wet.left;
      right = wet.right;
    }
    const mastered = this.mixer.master(left, right);
    left = mastered.left;
    right = mastered.right;
    if (options.normalize) {
      const p = Math.max(peak(left), peak(right));
      if (p > 0) {
        const gain = (options.normalizePeak ?? 0.92) / p;
        for (let i = 0; i < left.length; i++) {
          left[i] *= gain;
          right[i] *= gain;
        }
      }
    }
    return {
      left,
      right,
      sampleRate: this.sampleRate,
      durationSeconds: left.length / this.sampleRate,
      voiceCount,
      eventCount: compiled.events.length,
      meters: this.mixer.meters(left, right),
    };
  }
  renderScore(score, options = {}) {
    const compiled = score.compile(options);
    return { ...this.renderCompiled(compiled, options), compiled };
  }
  renderNote(options = {}) {
    const midi = options.midi ?? 69;
    const duration = options.durationSeconds ?? 1;
    const event = {
      track: options.track || 'solo',
      instrument: options.instrument || 'violin',
      midi,
      startSeconds: 0,
      durationSeconds: duration,
      velocity: options.velocity ?? 0.75,
      articulation: options.articulation || 'legato',
      bowed: options.articulation !== 'pizzicato' && options.articulation !== 'colLegno',
      plucked: options.articulation === 'pizzicato' || options.articulation === 'colLegno' || options.articulation === 'bartokPizz',
      bowPressure: options.bowPressure ?? 0.55,
      bowSpeed: options.bowSpeed ?? 0.58,
      bowPosition: options.bowPosition ?? 0.13,
      brightness: options.brightness ?? 0.6,
      attack: 0.03,
      release: options.release ?? 0.18,
      vibratoScale: options.vibratoScale ?? 1,
      harmonicNode: options.harmonicNode || 0,
      glideSeconds: 0,
      tremoloRate: options.tremoloRate || 0,
      tremoloDepth: options.tremoloDepth || 0,
      muted: false,
      snap: options.articulation === 'bartokPizz',
      chordIndex: 0,
      chordSize: 1,
    };
    const section = options.section || new Section(event.instrument, { players: options.players ?? 1, pan: options.pan ?? 0, gainDb: options.gainDb ?? -2, seed: 3 });
    const length = Math.ceil((duration + event.release + 0.05) * this.sampleRate);
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    const send = new Float32Array(length);
    for (const player of section.players) {
      const voice = new Voice(event, player, section, { sampleRate: this.sampleRate, model: options.model, seedBase: this.seedBase });
      voice.renderInto(left, right, send);
    }
    return { left, right, sampleRate: this.sampleRate, durationSeconds: length / this.sampleRate };
  }
  bounceWav(score, options = {}) {
    const rendered = this.renderScore(score, options);
    const wav = encodeWav([rendered.left, rendered.right], this.sampleRate, {
      bitsPerSample: options.bitsPerSample || 16,
      float: options.float,
    });
    return { wav, rendered };
  }
  exportMidi(score, options = {}) {
    const compiled = score.compile(options);
    return scoreToMidi(compiled, options);
  }
}
export function renderScoreQuick(score, options = {}) {
  const engine = new StringsEngine({ sampleRate: options.sampleRate || 22050, hallPreset: 'chamber', hallWet: 0.2, ...options });
  return engine.renderScore(score, options);
}
export function estimateRenderCost(compiled, sections) {
  let voices = 0;
  let voiceSeconds = 0;
  for (const event of compiled.events) {
    const section = sections[event.track];
    const players = section ? Math.ceil(section.playerCount / Math.max(1, event.chordSize)) : 8;
    voices += players;
    voiceSeconds += players * (event.durationSeconds + event.release);
  }
  return { voices, voiceSeconds, events: compiled.events.length };
}
export function applyPresetToEngine(engine, preset) {
  engine.options = { ...engine.options, model: preset.model, brightness: preset.brightness, damping: preset.damping };
  if (engine.hall) engine.hall.setPreset(preset.hallPreset).setWet(preset.hallWet);
  const section = engine.sectionForEvent({ track: preset.instrument, instrument: preset.instrument });
  section.setPlayerCount(preset.players);
  section.pan = preset.pan;
  section.gainDb = preset.gainDb;
  section.divisiGroups = preset.divisi;
  return engine;
}
export function crossfadeBuffers(a, b, fadeSamples) {
  const length = Math.max(a.length, b.length);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const t = clamp01(i / Math.max(1, fadeSamples));
    out[i] = lerp(a[i] || 0, b[i] || 0, t);
  }
  return out;
}
export function gainStageReport(rendered) {
  const p = Math.max(peak(rendered.left), peak(rendered.right));
  return {
    peak: p,
    headroomDb: p > 0 ? -20 * Math.log10(p) : Infinity,
    clipped: p >= 0.999,
    suggestedGainDb: p > 0 ? 20 * Math.log10(0.92 / p) : 0,
    gainLinearForTarget: p > 0 ? 0.92 / p : 1,
    dbToLinCheck: dbToLin(-6),
  };
}
export function humanizeEvents(events, amount = 1, seed = 12) {
  const rng = new Rng(seed);
  return events.map((event) => ({
    ...event,
    startSeconds: Math.max(0, event.startSeconds + rng.gaussian(0, 0.006) * amount),
    velocity: clamp01(event.velocity + rng.gaussian(0, 0.03) * amount),
  }));
}
