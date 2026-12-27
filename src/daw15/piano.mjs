import {
  assertSampleRate,
  clamp,
  peakOf,
  rmsOf,
} from './util.mjs';
import { KeyboardAction } from './hammer.mjs';
import {
  PedalNoise,
  PedalState,
  SympatheticResonance,
  autoPedalEvents,
} from './pedals.mjs';
import { VoicePool } from './voice.mjs';
import { Soundboard } from './strings.mjs';
import { Mixer } from './mixer.mjs';
import { HallReverb } from './reverb.mjs';
import {
  compileScore,
  parseScoreText,
  scoreStatistics,
} from './score.mjs';
import {
  decodeSMF,
  midiFileSummary,
  notesToSMF,
  smfToNotes,
} from './midi.mjs';
import {
  applyFades,
  encodeWav,
  normalizeStereo,
} from './wav.mjs';
import { analyseBuffer } from './analysis.mjs';
import {
  getPreset,
  mergePreset,
  presetToEngineOptions,
} from './presets.mjs';
import {
  buildKeyboard,
  freqForMidi,
  noteName,
  tuningTable,
} from './temperament.mjs';

export class PianoEngine {
  constructor(options = {}) {
    const presetId = options.preset ?? 'concertGrand';
    const presetValue = options.presetObject
      ?? mergePreset(presetId, options.presetOverrides ?? {});
    this.preset = presetValue;
    this.sampleRate = assertSampleRate(options.sampleRate ?? 44100);
    this.options = {
      ...presetToEngineOptions(presetValue, this.sampleRate),
      ...options,
    };
    delete this.options.preset;
    delete this.options.presetObject;
    delete this.options.presetOverrides;
    this.keyboard = new KeyboardAction();
    this.pedals = new PedalState();
    this.voices = new VoicePool({
      ...this.options,
      sampleRate: this.sampleRate,
      maxVoices: this.options.maxVoices ?? 64,
    });
    this.sympathetic = new SympatheticResonance({
      ...this.options,
      sampleRate: this.sampleRate,
      amount: this.options.sympatheticAmount ?? 0.5,
    });
    this.soundboardL = new Soundboard({
      sampleRate: this.sampleRate,
      amount: 0.05 * (this.options.soundboard ?? 1),
      seed: 111,
    });
    this.soundboardR = new Soundboard({
      sampleRate: this.sampleRate,
      amount: 0.05 * (this.options.soundboard ?? 1),
      seed: 222,
    });
    this.pedalNoise = new PedalNoise({
      sampleRate: this.sampleRate,
      level: this.options.pedalNoiseLevel ?? 0.012,
    });
    this.mixer = new Mixer(this.sampleRate, {
      masterGainDb: this.options.masterGainDb ?? 0,
      masterEqBands: this.options.eqBands ?? null,
      compressor: this.options.compressor,
      useLimiter: options.useLimiter ?? true,
      useMasterCompressor: options.useMasterCompressor ?? true,
    });
    this.reverb = new HallReverb({
      sampleRate: this.sampleRate,
      preset: this.options.hallPreset ?? 'concertHall',
      wet: this.options.reverbWet ?? 0.24,
      dry: 1,
      blockSize: options.reverbBlockSize ?? 1024,
      durationSeconds: options.hallDurationSeconds,
      seed: options.hallSeed ?? 2026,
    });
    this.useReverb = options.useReverb ?? true;
    this.timeSeconds = 0;
    this.samplePosition = 0;
    this.noteHistory = [];
  }

  noteOn(midi, velocity = 80, options = {}) {
    const m = clamp(Math.round(midi), 21, 108);
    const action = this.keyboard.press(m, velocity, this.timeSeconds);
    const softShift = this.pedals.soft;
    const effectiveVelocity = clamp(
      Math.round(action.velocity * (1 - 0.3 * softShift)),
      1,
      127,
    );
    const voice = this.voices.noteOn(m, effectiveVelocity, {
      ...options,
      gain: (options.gain ?? 1) * (1 - 0.22 * softShift),
    });
    this.sympathetic.updateLifts(this.pedals, this.keyboard.held);
    this.sympathetic.exciteFromNote(m, effectiveVelocity);
    this.voices.updateDampers(this.pedals);
    this.noteHistory.push({
      midi: m,
      name: noteName(m),
      velocity: effectiveVelocity,
      time: this.timeSeconds,
    });
    return voice;
  }

  noteOff(midi, releaseVelocity = 64) {
    const m = clamp(Math.round(midi), 21, 108);
    this.keyboard.release(m, this.timeSeconds, releaseVelocity);
    const released = this.voices.noteOff(m);
    this.voices.updateDampers(this.pedals);
    this.sympathetic.updateLifts(this.pedals, this.keyboard.held);
    return released;
  }

  setPedal(name, value) {
    const previous = this.pedals[name];
    const applied = this.pedals.setPedal(
      name,
      value,
      Array.from(this.keyboard.held),
      this.timeSeconds,
    );
    if (name === 'sustain') {
      if (previous < 0.5 && applied >= 0.5) {
        this.pedalNoise.trigger('down', applied);
      } else if (previous >= 0.5 && applied < 0.5) {
        this.pedalNoise.trigger('up', 1 - applied);
      }
    }
    this.voices.updateDampers(this.pedals);
    this.sympathetic.updateLifts(this.pedals, this.keyboard.held);
    return applied;
  }

  setPedalFromCc(cc, value127) {
    const applied = this.pedals.setFromCc(
      cc,
      value127,
      Array.from(this.keyboard.held),
      this.timeSeconds,
    );
    this.voices.updateDampers(this.pedals);
    this.sympathetic.updateLifts(this.pedals, this.keyboard.held);
    return applied;
  }

  allNotesOff() {
    this.keyboard.releaseAll(this.timeSeconds);
    this.voices.allNotesOff();
    this.voices.updateDampers(this.pedals);
  }

  panic() {
    this.allNotesOff();
    this.pedals.reset();
    this.voices.allSoundOff();
    this.sympathetic.clear();
    this.reverb.reset();
  }

  processBlock(frames = 1024) {
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    this.processInto(left, right, frames);
    return { left, right };
  }

  processInto(left, right, frames) {
    this.voices.processStereo(left, right, 0, frames);
    this.sympathetic.processStereo(left, right, 0, frames, 0.9);
    this.soundboardL.process(left, 0, frames);
    this.soundboardR.process(right, 0, frames);
    this.pedalNoise.process(left, 0, frames);
    this.pedalNoise.process(right, 0, frames);
    if (this.useReverb) {
      this.reverb.processStereo(left, right, 0, frames);
    }
    const meters = this.mixer.processMaster(left, right, 0, frames);
    this.samplePosition += frames;
    this.timeSeconds = this.samplePosition / this.sampleRate;
    return meters;
  }

  renderEvents(events, durationSeconds, options = {}) {
    const tailSeconds = options.tailSeconds ?? 1.6;
    const totalSeconds = durationSeconds + tailSeconds;
    const totalFrames = Math.round(totalSeconds * this.sampleRate);
    const left = new Float32Array(totalFrames);
    const right = new Float32Array(totalFrames);
    const scheduled = [];
    for (const event of events) {
      if (event.type === 'note') {
        scheduled.push({ time: event.time, kind: 'on', event });
        scheduled.push({
          time: event.time + (event.duration ?? 0.5),
          kind: 'off',
          event,
        });
      } else if (event.type === 'pedal') {
        scheduled.push({ time: event.time, kind: 'pedal', event });
      }
    }
    if (options.autoPedal) {
      const notes = events.filter((event) => event.type === 'note');
      for (const pedalEvent of autoPedalEvents(notes)) {
        scheduled.push({ time: pedalEvent.time, kind: 'pedal', event: pedalEvent });
      }
    }
    scheduled.sort((a, b) => a.time - b.time
      || (a.kind === 'pedal' ? -1 : 1));
    const blockSize = options.blockSize ?? 512;
    let cursor = 0;
    let eventIndex = 0;
    while (cursor < totalFrames) {
      const blockEndTime = (cursor + blockSize) / this.sampleRate;
      let segmentStart = cursor;
      while (eventIndex < scheduled.length
        && scheduled[eventIndex].time < blockEndTime) {
        const item = scheduled[eventIndex++];
        const eventFrame = clamp(
          Math.round(item.time * this.sampleRate),
          segmentStart,
          cursor + blockSize,
        );
        if (eventFrame > segmentStart) {
          const segmentL = left.subarray(segmentStart, eventFrame);
          const segmentR = right.subarray(segmentStart, eventFrame);
          this.processInto(segmentL, segmentR, eventFrame - segmentStart);
          segmentStart = eventFrame;
        }
        if (item.kind === 'on') {
          this.noteOn(item.event.midi, item.event.velocity ?? 80);
        } else if (item.kind === 'off') {
          this.noteOff(item.event.midi, item.event.releaseVelocity ?? 64);
        } else if (item.kind === 'pedal') {
          this.setPedal(item.event.pedal ?? 'sustain', item.event.value ?? 1);
        }
      }
      const blockEnd = Math.min(totalFrames, cursor + blockSize);
      if (blockEnd > segmentStart) {
        const segmentL = left.subarray(segmentStart, blockEnd);
        const segmentR = right.subarray(segmentStart, blockEnd);
        this.processInto(segmentL, segmentR, blockEnd - segmentStart);
      }
      cursor += blockSize;
    }
    return {
      left,
      right,
      sampleRate: this.sampleRate,
      durationSeconds: totalSeconds,
      peak: Math.max(peakOf(left), peakOf(right)),
      rms: Math.max(rmsOf(left), rmsOf(right)),
    };
  }

  renderScore(score, options = {}) {
    const compiled = compileScore(score, options);
    const rendered = this.renderEvents(
      compiled.events,
      compiled.durationSeconds,
      options,
    );
    return {
      ...rendered,
      compiled,
      statistics: scoreStatistics(compiled),
    };
  }

  renderScoreText(text, options = {}) {
    const score = parseScoreText(text, options);
    return this.renderScore(score, options);
  }

  renderMidi(bytes, options = {}) {
    const smf = decodeSMF(bytes);
    const { notes, pedals, durationSeconds } = smfToNotes(smf);
    const events = [
      ...notes.map((note) => ({ type: 'note', ...note })),
      ...pedals,
    ].sort((a, b) => a.time - b.time);
    const rendered = this.renderEvents(events, durationSeconds, options);
    return {
      ...rendered,
      summary: midiFileSummary(smf),
      notes,
      pedals,
    };
  }

  exportWav(rendered, options = {}) {
    const left = Float32Array.from(rendered.left);
    const right = Float32Array.from(rendered.right);
    if (options.normalize) {
      normalizeStereo(left, right, options.targetPeak ?? 0.95);
    }
    applyFades(
      left,
      right,
      this.sampleRate,
      options.fadeInMs ?? 4,
      options.fadeOutMs ?? 60,
    );
    return encodeWav({
      channels: [left, right],
      sampleRate: this.sampleRate,
      bitDepth: options.bitDepth ?? 16,
      dither: options.dither ?? true,
      float: options.float ?? false,
    });
  }

  exportMidi(notes, options = {}) {
    return notesToSMF(notes, options);
  }

  analyse(rendered, options = {}) {
    const mono = new Float32Array(rendered.left.length);
    for (let i = 0; i < mono.length; i++) {
      mono[i] = (rendered.left[i] + rendered.right[i]) / 2;
    }
    return analyseBuffer(mono, this.sampleRate, options);
  }

  tuning() {
    return tuningTable(this.options);
  }

  keyboardLayout() {
    return buildKeyboard().map((key) => ({
      ...key,
      freq: freqForMidi(key.midi, this.options),
    }));
  }

  state() {
    return {
      preset: this.preset.name,
      sampleRate: this.sampleRate,
      timeSeconds: this.timeSeconds,
      heldNotes: this.keyboard.heldNotes(),
      pedals: this.pedals.snapshot(),
      voices: this.voices.stats(),
      sympatheticRinging: this.sympathetic.ringingNotes().slice(0, 12),
      meters: this.mixer.meters(),
    };
  }
}

export function createPiano(options = {}) {
  return new PianoEngine(options);
}

export function renderDemo(options = {}) {
  const engine = new PianoEngine({
    sampleRate: options.sampleRate ?? 22050,
    preset: options.preset ?? 'concertGrand',
    hallDurationSeconds: options.hallDurationSeconds ?? 1.4,
  });
  const score = parseScoreText(
    '@mf ped:down [C3,G3,C4,E4]:h [F3,A3,C4,F4]:h '
    + '[G3,B3,D4,G4]:h [C3,G3,C4,E4]:w ped:up',
    { tempo: 84 },
  );
  const rendered = engine.renderScore(score, { tailSeconds: 1.2 });
  return {
    ...rendered,
    wav: engine.exportWav(rendered, { bitDepth: 16 }),
    analysis: engine.analyse(rendered),
    preset: getPreset(options.preset ?? 'concertGrand').name,
  };
}

export { getPreset };
