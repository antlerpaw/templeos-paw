// Klatt-like cascade/parallel formant synthesizer.
// Voiced excitation passes through five cascade resonators; frication
// and aspiration are added through a parallel branch; a nasal pole
// resonator plus antiresonator model the nasal side branch.
import {
  Resonator, Antiresonator, DcBlocker, Biquad, clamp, applyFades,
} from './dsp.mjs';
import {
  GlottalSource, FricativeSource, AspirationSource,
  burstEnvelope, closureVoicingGain, fricationEnvelope,
} from './source.mjs';
import { coarticulatedTargets, parametersAt } from './diphone.mjs';
import { f0At } from './prosody.mjs';
import { getPhoneme } from './phonemes.mjs';

export const DEFAULT_SAMPLE_RATE = 22050;
export const CONTROL_PERIOD_MS = 5;

export class KlattSynthesizer {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate ?? DEFAULT_SAMPLE_RATE;
    this.voice = options.voice;
    if (!this.voice) throw new TypeError('KlattSynthesizer requires a voice');
    this.seed = options.seed ?? 20261226;
    this.cascade = Array.from(
      { length: 5 }, () => new Resonator(this.sampleRate),
    );
    this.parallel = Array.from(
      { length: 3 }, () => new Resonator(this.sampleRate),
    );
    this.nasalPole = new Resonator(this.sampleRate);
    this.nasalZero = new Antiresonator(this.sampleRate);
    this.dcBlocker = new DcBlocker(this.sampleRate);
    this.radiation = new Biquad(this.sampleRate);
    this.radiation.highpass(90, 0.7071);
    this.glottal = new GlottalSource(this.sampleRate, this.voice);
    this.fricative = new FricativeSource(this.sampleRate, this.seed);
    this.aspiration = new AspirationSource(this.sampleRate, this.seed + 1);
    this.controlSamples = Math.max(
      8, Math.round((CONTROL_PERIOD_MS / 1000) * this.sampleRate),
    );
  }

  reset() {
    for (const r of this.cascade) r.reset();
    for (const r of this.parallel) r.reset();
    this.nasalPole.reset();
    this.nasalZero.reset();
    this.dcBlocker.reset();
    this.radiation.reset();
    this.glottal.reset();
    this.fricative.reset();
    this.aspiration.reset();
  }

  _setResonators(params) {
    for (let i = 0; i < 5; i++) {
      this.cascade[i].set(params.f[i], params.bw[i]);
    }
    // Parallel branch emphasises F2/F3 region for frication.
    this.parallel[0].set(params.f[1], params.bw[1] * 1.6);
    this.parallel[1].set(params.f[2], params.bw[2] * 1.6);
    this.parallel[2].set(params.f[3], params.bw[3] * 1.8);
    const nasalFreq = 270 * this.voice.formantScale;
    this.nasalPole.set(nasalFreq, 110);
    this.nasalZero.set(950 * this.voice.formantScale, 260);
  }

  // Render timed prosody segments to mono Float32 PCM in [-1, 1].
  render(segments) {
    this.reset();
    const sr = this.sampleRate;
    const totalMs = segments.reduce((a, s) => a + s.durationMs, 0);
    const totalSamples = Math.max(1, Math.round((totalMs / 1000) * sr));
    const out = new Float32Array(totalSamples);
    const allTargets = segments.map(
      (_, index) => coarticulatedTargets(segments, index, this.voice),
    );
    let samplePos = 0;
    segments.forEach((segment, index) => {
      const segmentSamples = Math.max(
        1, Math.round((segment.durationMs / 1000) * sr),
      );
      const phoneme = getPhoneme(segment.symbol);
      let params = parametersAt(segments, allTargets, index, 0);
      this._setResonators(params);
      for (let n = 0; n < segmentSamples && samplePos < totalSamples; n++) {
        const localT = n / segmentSamples;
        if (n % this.controlSamples === 0) {
          params = parametersAt(segments, allTargets, index, localT);
          this._setResonators(params);
        }
        if (segment.symbol === 'pau') {
          // Let resonators ring down naturally into the pause.
          let ring = 0;
          for (const resonator of this.cascade) ring = resonator.process(ring);
          out[samplePos++] = this.dcBlocker.process(ring * 0.4);
          continue;
        }
        const f0 = f0At(segment, localT);
        const vibrato = this.voice.vibratoDepthSemitones > 0
          ? Math.pow(
            2,
            (this.voice.vibratoDepthSemitones / 12)
              * Math.sin(
                2 * Math.PI * this.voice.vibratoRateHz
                  * (samplePos / sr),
              ),
          )
          : 1;
        const closureGain = closureVoicingGain(
          phoneme.manner, localT, phoneme.voiced,
        );
        const whisperMode = this.voice.breathiness >= 0.95;
        const voicedExcitation = whisperMode
          ? 0
          : this.glottal.next(f0 * vibrato) * params.voicedAmp * closureGain;
        const aspiration = this.aspiration.next()
          * (params.aspirationAmp + (whisperMode ? segment.amplitude * 0.55 : 0));
        // Cascade path: glottal + aspiration through all formants.
        let cascadeSample = voicedExcitation + aspiration * 0.6;
        for (const resonator of this.cascade) {
          cascadeSample = resonator.process(cascadeSample);
        }
        if (params.nasalAmp > 0.02) {
          const nasalSample = this.nasalPole.process(
            voicedExcitation * params.nasalAmp,
          );
          cascadeSample = this.nasalZero.process(cascadeSample)
            + nasalSample * 0.8;
        }
        // Parallel path: frication noise and plosive burst.
        const fricEnv = fricationEnvelope(phoneme.manner, localT);
        let frication = this.fricative.next(params.place)
          * params.fricationAmp * fricEnv;
        if (phoneme.manner === 'plosive' || phoneme.manner === 'affricate') {
          const releaseMs = segment.durationMs * 0.55;
          const sinceReleaseMs = localT * segment.durationMs - releaseMs;
          frication += this.fricative.next(params.place)
            * params.burstAmp
            * burstEnvelope(sinceReleaseMs, params.place)
            * 0.9;
        }
        let parallelSample = 0;
        parallelSample += this.parallel[0].process(frication) * 0.35;
        parallelSample += this.parallel[1].process(frication) * 0.3;
        parallelSample += this.parallel[2].process(frication) * 0.22;
        parallelSample += frication * 0.55;
        let sample = cascadeSample * 0.42 + parallelSample * 0.30;
        sample = this.radiation.process(sample);
        sample = this.dcBlocker.process(sample);
        out[samplePos++] = clamp(sample, -1.4, 1.4);
      }
    });
    applyFades(out, sr, 4, 10);
    return out;
  }
}

// Convenience one-shot renderer.
export function renderSegments(segments, voice, options = {}) {
  const synth = new KlattSynthesizer({ voice, ...options });
  return synth.render(segments);
}

// Render a single steady vowel, handy for formant verification.
export function renderVowel(symbol, voice, options = {}) {
  const durationMs = options.durationMs ?? 400;
  const f0 = options.f0 ?? voice.baseF0;
  const segments = [{
    symbol,
    startMs: 0,
    durationMs,
    endMs: durationMs,
    f0Start: f0,
    f0End: f0,
    amplitude: 1,
    stress: 1,
    word: symbol,
    wordIndex: 0,
    syllableIndex: 0,
    phraseIndex: 0,
  }];
  return renderSegments(segments, voice, options);
}
