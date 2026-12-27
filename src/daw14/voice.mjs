import { Biquad, clamp, DcBlocker, lerp, OnePole, Resonator, SlewLimiter } from './dsp.mjs';
import { GlottalSource, PitchContour, portamentoFreq } from './glottal.mjs';
import { allocatePhonemeDurations, CONSONANTS, isVowel, phonemeInfo, scaledFormants, VOWELS, vowelForPitch, wordToPhonemes } from './phonetics.mjs';
import { Rng } from './rng.mjs';

export const VOICE_TYPES = {
  soprano: { range: [60, 84], tessitura: [65, 79], formantScale: 1.16, quality: 'resonant', vibratoRate: 5.6, vibratoDepth: 30, breath: 0.05 },
  mezzo: { range: [57, 81], tessitura: [62, 76], formantScale: 1.1, quality: 'modal', vibratoRate: 5.4, vibratoDepth: 32, breath: 0.06 },
  alto: { range: [53, 77], tessitura: [58, 72], formantScale: 1.06, quality: 'modal', vibratoRate: 5.2, vibratoDepth: 34, breath: 0.07 },
  tenor: { range: [48, 72], tessitura: [55, 69], formantScale: 0.98, quality: 'resonant', vibratoRate: 5.5, vibratoDepth: 30, breath: 0.045 },
  baritone: { range: [45, 69], tessitura: [50, 64], formantScale: 0.93, quality: 'modal', vibratoRate: 5.1, vibratoDepth: 32, breath: 0.05 },
  bass: { range: [41, 65], tessitura: [45, 60], formantScale: 0.88, quality: 'pressed', vibratoRate: 4.9, vibratoDepth: 34, breath: 0.04 },
  child: { range: [60, 81], tessitura: [65, 77], formantScale: 1.32, quality: 'breathy', vibratoRate: 6.0, vibratoDepth: 14, breath: 0.12 },
};

export class FormantBank {
  constructor(sampleRate, formantScale = 1) {
    this.sampleRate = sampleRate;
    this.formantScale = formantScale;
    this.resonators = [new Resonator(sampleRate), new Resonator(sampleRate), new Resonator(sampleRate), new Resonator(sampleRate)];
    this.nasalResonator = new Resonator(sampleRate);
    this.antiformant = Biquad.create(sampleRate, 'notch', 1000, 2.5);
    this.currentF = [500, 1400, 2500, 3400];
    this.currentBw = [90, 120, 180, 260];
    this.currentAmp = [1, 0.5, 0.22, 0.08];
    this.targetF = this.currentF.slice();
    this.targetBw = this.currentBw.slice();
    this.targetAmp = this.currentAmp.slice();
    this.smoothing = 1 - Math.exp(-1 / (0.028 * sampleRate));
    this.nasalAmount = 0;
    this.targetNasalAmount = 0;
    this.updateResonators();
  }

  setTarget(symbol, options = {}) {
    const scaled = scaledFormants(symbol, this.formantScale * (options.formantScale ?? 1));
    this.targetF = scaled.f;
    this.targetBw = scaled.bw;
    this.targetAmp = scaled.amp;
    const info = phonemeInfo(symbol);
    this.targetNasalAmount = options.nasalAmount ?? (info && info.nasal ? info.nasal : 0);
    if (options.immediate) {
      this.currentF = this.targetF.slice();
      this.currentBw = this.targetBw.slice();
      this.currentAmp = this.targetAmp.slice();
      this.nasalAmount = this.targetNasalAmount;
      this.updateResonators();
    }
  }

  setTargetFormants(formants, nasalAmount = 0) {
    this.targetF = formants.f.slice();
    this.targetBw = formants.bw.slice();
    this.targetAmp = formants.amp.slice();
    this.targetNasalAmount = nasalAmount;
  }

  updateResonators() {
    for (let i = 0; i < 4; i++) {
      this.resonators[i].set(this.currentF[i], this.currentBw[i], this.currentAmp[i]);
    }
    this.nasalResonator.set(280 * this.formantScale, 90, 0.9);
  }

  advance() {
    const k = this.smoothing;
    for (let i = 0; i < 4; i++) {
      const logCurrent = Math.log(this.currentF[i]);
      const logTarget = Math.log(this.targetF[i]);
      this.currentF[i] = Math.exp(logCurrent + (logTarget - logCurrent) * k);
      this.currentBw[i] += (this.targetBw[i] - this.currentBw[i]) * k;
      this.currentAmp[i] += (this.targetAmp[i] - this.currentAmp[i]) * k;
    }
    this.nasalAmount += (this.targetNasalAmount - this.nasalAmount) * k;
    this.updateResonators();
  }

  process(input) {
    this.advance();
    let cascade = input;
    for (let i = 0; i < 4; i++) {
      cascade = this.resonators[i].process(cascade);
    }
    if (this.nasalAmount > 0.01) {
      const nasal = this.nasalResonator.process(input);
      const oralAttenuated = this.antiformant.process(cascade);
      cascade = oralAttenuated * (1 - this.nasalAmount * 0.55) + nasal * this.nasalAmount * 0.045;
    }
    return cascade;
  }

  reset() {
    this.resonators.forEach((resonator) => resonator.reset());
    this.nasalResonator.reset();
    this.antiformant.reset();
  }
}

export class FricationBranch {
  constructor(sampleRate, seed = 5) {
    this.sampleRate = sampleRate;
    this.rng = new Rng(seed);
    this.bandpassA = Biquad.create(sampleRate, 'bandpassPeak', 5000, 1.2);
    this.bandpassB = Biquad.create(sampleRate, 'bandpassPeak', 7000, 1.8);
    this.highpass = Biquad.create(sampleRate, 'highpass', 1800, 0.7);
    this.targetFreq = 5000;
    this.targetQ = 1.2;
    this.gainSlew = new SlewLimiter(sampleRate, 8);
    this.currentGain = 0;
  }

  setTarget(frequency, q, gain) {
    this.targetFreq = clamp(frequency, 400, this.sampleRate * 0.46);
    this.targetQ = q;
    this.targetGain = gain;
    this.bandpassA.design('bandpassPeak', this.targetFreq, q);
    this.bandpassB.design('bandpassPeak', Math.min(this.targetFreq * 1.45, this.sampleRate * 0.46), q * 1.4);
    this.highpass.design('highpass', Math.max(600, this.targetFreq * 0.32), 0.7);
  }

  process(gainScale = 1) {
    const white = this.rng.next() * 2 - 1;
    const shaped = this.bandpassA.process(white) * 0.85 + this.bandpassB.process(white) * 0.4;
    const bright = this.highpass.process(shaped);
    const gain = this.gainSlew.process((this.targetGain ?? 0) * gainScale);
    this.currentGain = gain;
    return bright * gain;
  }

  burst(frequency, gain) {
    this.setTarget(frequency, 1.6, gain);
    return this.process(1.6);
  }

  reset() {
    this.bandpassA.reset();
    this.bandpassB.reset();
    this.highpass.reset();
  }
}

const VOWEL_GAIN_COMP = {
  a: 1, e: 1.3, i: 1.15, o: 1.12, u: 2.6, y: 1.35, 'ę': 1.25, 'ą': 1.2,
  ae: 1, eh: 1.3, ih: 1.2, aa: 1, ao: 1.12, uh: 1.15, uw: 2.6, er: 1.25,
  ax: 1.35, ay: 1, aw: 1, oy: 1.1, ey: 1.25, ow: 1.15,
};

export function vowelGainComp(symbol) {
  return VOWEL_GAIN_COMP[symbol] ?? 1;
}

export class Singer {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.voiceType = options.voiceType ?? 'alto';
    const typeDefaults = VOICE_TYPES[this.voiceType] || VOICE_TYPES.alto;
    this.formantScale = (options.formantScale ?? typeDefaults.formantScale) * (options.formantVariation ?? 1);
    this.seed = options.seed ?? 1000;
    this.rng = new Rng(this.seed);
    this.detuneCents = options.detuneCents ?? this.rng.gaussianClamped(0, 5);
    this.timingOffsetSec = options.timingOffsetSec ?? this.rng.gaussianClamped(0, 0.008);
    this.gainVariation = options.gainVariation ?? this.rng.range(0.88, 1.08);
    this.vibratoRate = options.vibratoRate ?? typeDefaults.vibratoRate * this.rng.range(0.94, 1.06);
    this.vibratoDepth = options.vibratoDepth ?? typeDefaults.vibratoDepth * this.rng.range(0.8, 1.2);
    this.glottal = new GlottalSource(sampleRate, {
      quality: options.quality ?? typeDefaults.quality,
      seed: this.rng.fork('glottal').state,
      breath: options.breath ?? typeDefaults.breath,
      vibrato: {
        rateHz: this.vibratoRate,
        depthCents: this.vibratoDepth,
        delaySec: options.vibratoDelaySec ?? this.rng.range(0.08, 0.28),
        rampSec: options.vibratoRampSec ?? this.rng.range(0.25, 0.55),
        phase: this.rng.next() * Math.PI * 2,
      },
    });
    this.formants = new FormantBank(sampleRate, this.formantScale);
    this.frication = new FricationBranch(sampleRate, this.rng.fork('frication').state);
    this.dcBlocker = new DcBlocker(sampleRate, 18);
    this.outputLowpass = new OnePole(sampleRate, Math.min(9500, sampleRate * 0.45), 'lowpass');
    this.previousF0 = null;
  }

  preparePhoneme(symbol, f0) {
    const info = phonemeInfo(symbol);
    if (!info) {
      return { kind: 'silence' };
    }
    if (info.kind === 'vowel') {
      const adjusted = vowelForPitch(symbol, f0);
      this.formants.setTarget(adjusted);
      this.frication.setTarget(5200, 1.0, 0);
      return { kind: 'vowel', symbol: adjusted, glideTo: VOWELS[adjusted] ? VOWELS[adjusted].glideTo : null };
    }
    if (info.type === 'nasal') {
      this.formants.setTarget('ax', { nasalAmount: 0.85 });
      this.formants.nasalResonator.set((info.nasalFreq || 290) * this.formantScale, 85, 0.95);
      this.formants.antiformant.design('notch', (info.antiformant || 1100) * this.formantScale, 3);
      this.frication.setTarget(4000, 1, 0);
      return { kind: 'nasal', symbol };
    }
    if (info.type === 'liquid' || info.type === 'glide') {
      this.formants.setTarget(symbol);
      this.frication.setTarget(4500, 1, 0);
      return { kind: info.type, symbol, trillHz: info.trillHz || 0 };
    }
    if (info.type === 'fricative') {
      this.frication.setTarget(info.noiseFreq || 5000, info.noiseQ || 1, info.noiseGain || 0.5);
      if (info.voiced) {
        this.formants.setTarget('ax');
      }
      return { kind: 'fricative', symbol, voiced: info.voiced };
    }
    if (info.type === 'plosive') {
      this.frication.setTarget(info.burstFreq || 2500, 1.6, 0);
      return { kind: 'plosive', symbol, voiced: info.voiced, burstFreq: info.burstFreq, aspiration: info.aspiration };
    }
    if (info.type === 'affricate') {
      this.frication.setTarget(info.noiseFreq || 4500, info.noiseQ || 1.2, info.noiseGain || 0.6);
      return { kind: 'affricate', symbol, voiced: info.voiced };
    }
    return { kind: 'silence', symbol };
  }

  renderEvents(events, totalDurationSec, options = {}) {
    const sr = this.sampleRate;
    const length = Math.max(1, Math.ceil(totalDurationSec * sr));
    const out = new Float32Array(length);
    const sorted = events.slice().sort((a, b) => a.startSec - b.startSec);
    let previousEndF0 = null;
    let previousNoteEndSec = -Infinity;
    for (const event of sorted) {
      const phonemes = event.phonemes && event.phonemes.length ? event.phonemes : ['a'];
      const durations = allocatePhonemeDurations(phonemes, event.durationSec, { singing: true });
      const noteGain = (event.gain ?? 0.7) * this.gainVariation;
      const effort = clamp(event.effort ?? noteGain, 0.05, 1);
      const legato = event.legato && event.startSec - previousNoteEndSec < 0.06;
      const glideSec = legato ? clamp(event.glideSec ?? 0.07, 0.01, 0.25) : 0;
      const contour = event.contour instanceof PitchContour ? event.contour : null;
      let phonemeStartSec = event.startSec;
      phonemes.forEach((symbol, phonemeIndex) => {
        const durationSec = durations[phonemeIndex];
        const startSample = Math.max(0, Math.floor((phonemeStartSec + this.timingOffsetSec) * sr));
        const sampleCount = Math.max(1, Math.round(durationSec * sr));
        const prepared = this.preparePhoneme(symbol, event.f0);
        const isFirstPhoneme = phonemeIndex === 0;
        const isLastPhoneme = phonemeIndex === phonemes.length - 1;
        for (let n = 0; n < sampleCount; n++) {
          const index = startSample + n;
          if (index >= length) {
            break;
          }
          const localSec = n / sr;
          const noteLocalSec = phonemeStartSec - event.startSec + localSec;
          const progress = sampleCount > 1 ? n / (sampleCount - 1) : 0;
          let f0 = event.f0;
          if (event.f0End) {
            const t = clamp(noteLocalSec / Math.max(event.durationSec, 0.01), 0, 1);
            f0 = Math.exp(lerp(Math.log(event.f0), Math.log(event.f0End), t));
          }
          if (legato && previousEndF0 && noteLocalSec < glideSec) {
            f0 = portamentoFreq(previousEndF0, f0, noteLocalSec, glideSec);
          }
          if (contour) {
            f0 *= Math.pow(2, contour.centsAt(noteLocalSec) / 1200);
          }
          let envelope = 1;
          const attackSec = isFirstPhoneme && !legato ? clamp(event.attackSec ?? 0.035, 0.004, 0.2) : 0.008;
          const releaseSec = isLastPhoneme ? clamp(event.releaseSec ?? 0.055, 0.008, 0.3) : 0.006;
          if (noteLocalSec < attackSec) {
            const t = noteLocalSec / attackSec;
            envelope *= t * t * (3 - 2 * t);
          }
          const remaining = event.durationSec - noteLocalSec;
          if (remaining < releaseSec) {
            const t = clamp(remaining / releaseSec, 0, 1);
            envelope *= t * t * (3 - 2 * t);
          }
          let sample = 0;
          if (prepared.kind === 'vowel' || prepared.kind === 'nasal' || prepared.kind === 'liquid' || prepared.kind === 'glide') {
            if (prepared.glideTo && progress > 0.45) {
              const glideT = (progress - 0.45) / 0.55;
              const from = scaledFormants(prepared.symbol, this.formantScale);
              const to = scaledFormants(prepared.glideTo, this.formantScale);
              const blended = { f: [], bw: [], amp: [] };
              for (let fi = 0; fi < 4; fi++) {
                blended.f.push(Math.exp(lerp(Math.log(from.f[fi]), Math.log(to.f[fi]), glideT)));
                blended.bw.push(lerp(from.bw[fi], to.bw[fi], glideT));
                blended.amp.push(lerp(from.amp[fi], to.amp[fi], glideT));
              }
              this.formants.setTargetFormants(blended, this.formants.targetNasalAmount);
            }
            const excitation = this.glottal.nextSample(f0, {
              effort,
              detuneCents: this.detuneCents + (event.detuneCents ?? 0),
              vibrato: event.vibrato !== false,
            });
            sample = this.formants.process(excitation * 15) * vowelGainComp(prepared.symbol);
            if (prepared.trillHz) {
              const trill = 0.55 + 0.45 * Math.sin(2 * Math.PI * prepared.trillHz * localSec);
              sample *= trill;
            }
            if (prepared.kind === 'nasal') {
              sample *= 0.72;
            }
            if (prepared.kind === 'liquid' || prepared.kind === 'glide') {
              sample *= 2.4;
            }
          } else if (prepared.kind === 'fricative') {
            const noise = this.frication.process(1);
            sample = noise * 0.3;
            if (prepared.voiced) {
              const excitation = this.glottal.nextSample(f0, { effort: effort * 0.6, detuneCents: this.detuneCents });
              sample += this.formants.process(excitation * 8) * 0.45;
            }
          } else if (prepared.kind === 'plosive') {
            const closureEnd = 0.55;
            const burstEnd = 0.72;
            if (progress < closureEnd) {
              if (prepared.voiced) {
                const excitation = this.glottal.nextSample(f0, { effort: 0.25, detuneCents: this.detuneCents, vibrato: false });
                sample = this.formants.process(excitation * 6) * 0.16;
              } else {
                sample = 0;
              }
            } else if (progress < burstEnd) {
              const burstProgress = (progress - closureEnd) / (burstEnd - closureEnd);
              this.frication.setTarget(prepared.burstFreq || 2500, 1.7, 0.85 * (1 - burstProgress));
              sample = this.frication.process(1.5) * 0.3;
            } else {
              const aspirationProgress = (progress - burstEnd) / (1 - burstEnd);
              this.frication.setTarget(4200, 0.8, (prepared.aspiration || 0.4) * 0.35 * (1 - aspirationProgress));
              sample = this.frication.process(1) * 0.24;
              const excitation = this.glottal.nextSample(f0, { effort: effort * 0.5, detuneCents: this.detuneCents });
              sample += this.formants.process(excitation * 8) * aspirationProgress * 0.5;
            }
          } else if (prepared.kind === 'affricate') {
            const burstPhase = progress < 0.22;
            const noiseGain = burstPhase ? 1.25 : 0.9;
            sample = this.frication.process(noiseGain) * 0.32;
            if (prepared.voiced) {
              const excitation = this.glottal.nextSample(f0, { effort: effort * 0.55, detuneCents: this.detuneCents });
              sample += this.formants.process(excitation * 8) * 0.4;
            }
          }
          out[index] += sample * envelope * noteGain;
        }
        phonemeStartSec += durationSec;
      });
      previousEndF0 = event.f0End || event.f0;
      previousNoteEndSec = event.startSec + event.durationSec;
    }
    for (let i = 0; i < length; i++) {
      out[i] = this.outputLowpass.process(this.dcBlocker.process(out[i]));
    }
    if (options.normalizePeak) {
      let peak = 0;
      for (let i = 0; i < length; i++) {
        peak = Math.max(peak, Math.abs(out[i]));
      }
      if (peak > 0) {
        const gain = options.normalizePeak / peak;
        for (let i = 0; i < length; i++) {
          out[i] *= gain;
        }
      }
    }
    return out;
  }

  renderNote(f0, durationSec, phonemes = ['a'], options = {}) {
    return this.renderEvents(
      [{ startSec: 0, durationSec, f0, phonemes, gain: options.gain ?? 0.75, effort: options.effort }],
      durationSec + (options.tailSec ?? 0.02),
      options,
    );
  }

  renderWord(word, f0, durationSec, language = 'pl', options = {}) {
    const phonemes = wordToPhonemes(word, language);
    return this.renderNote(f0, durationSec, phonemes.length ? phonemes : ['a'], options);
  }
}

export function singerVariation(seed, index, voiceType) {
  const rng = new Rng(`${seed}:${voiceType}:${index}`);
  return {
    seed: rng.fork('singer').state,
    detuneCents: rng.gaussianClamped(0, 6),
    timingOffsetSec: rng.gaussianClamped(0, 0.009),
    gainVariation: rng.range(0.86, 1.1),
    formantVariation: rng.range(0.96, 1.045),
    vibratoRate: (VOICE_TYPES[voiceType]?.vibratoRate ?? 5.3) * rng.range(0.93, 1.07),
    vibratoDepth: (VOICE_TYPES[voiceType]?.vibratoDepth ?? 30) * rng.range(0.75, 1.25),
  };
}
