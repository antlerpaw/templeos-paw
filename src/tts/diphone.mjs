// Diphone-style coarticulation: formant targets at segment edges are
// pulled toward consonant loci, and parameters glide between targets
// instead of jumping, which is what makes formant speech intelligible.
import { getPhoneme, isVowel, isNasal } from './phonemes.mjs';
import { clamp, lerp, cosineEase } from './dsp.mjs';
import { scaleFormantsForVoice } from './voice.mjs';

// Locus frequencies (F1,F2,F3) that neighbouring vowels move toward
// at the boundary with a consonant of each place of articulation.
export const LOCUS_FREQUENCIES = Object.freeze({
  bilabial: [320, 850, 2300],
  labiodental: [380, 1150, 2400],
  dental: [380, 1450, 2500],
  alveolar: [380, 1700, 2600],
  postalveolar: [400, 1800, 2550],
  alveolopalatal: [360, 2100, 2900],
  palatal: [320, 2250, 3000],
  velar: [400, 1950, 2600],
  labiovelar: [320, 780, 2250],
  velarized: [380, 920, 2400],
  glottal: [500, 1400, 2500],
  front: [400, 1900, 2600],
  central: [500, 1400, 2500],
  back: [450, 850, 2400],
  none: [500, 1400, 2500],
});

// How strongly each manner drags neighbouring vowel formants (0..1).
export const COARTICULATION_STRENGTH = Object.freeze({
  plosive: 0.55,
  affricate: 0.5,
  fricative: 0.35,
  nasal: 0.45,
  liquid: 0.5,
  glide: 0.7,
  vowel: 0.25,
  diphthong: 0.3,
  silence: 0,
});

// Transition duration (ms) for a diphone boundary, by manner pair.
export function transitionDurationMs(fromSymbol, toSymbol) {
  if (fromSymbol === 'pau' || toSymbol === 'pau') return 12;
  const from = getPhoneme(fromSymbol);
  const to = getPhoneme(toSymbol);
  if (isVowel(fromSymbol) && isVowel(toSymbol)) return 55;
  if (isVowel(fromSymbol) || isVowel(toSymbol)) {
    const consonant = isVowel(fromSymbol) ? to : from;
    if (consonant.manner === 'glide') return 60;
    if (consonant.manner === 'liquid') return 50;
    if (consonant.manner === 'nasal') return 42;
    if (consonant.manner === 'fricative') return 35;
    if (consonant.manner === 'affricate') return 38;
    return 40;
  }
  return 28;
}

// Steady-state synthesis parameters for one segment.
export function segmentTargets(segment, voice) {
  const phoneme = getPhoneme(segment.symbol);
  const { f, bw } = scaleFormantsForVoice(voice, phoneme.f, phoneme.bw);
  const end = phoneme.fEnd
    ? scaleFormantsForVoice(voice, phoneme.fEnd, phoneme.bwEnd || phoneme.bw)
    : { f, bw };
  const voicedAmp = phoneme.voiced
    ? segment.amplitude * (1 - voice.breathiness * 0.35)
    : 0;
  return {
    symbol: segment.symbol,
    f,
    bw,
    fEnd: end.f,
    bwEnd: end.bw,
    voicedAmp,
    fricationAmp: phoneme.frication * segment.amplitude
      * voice.fricationGain * 0.85,
    aspirationAmp: (phoneme.aspiration + voice.breathiness * (phoneme.voiced ? 0.22 : 0))
      * segment.amplitude * voice.aspirationGain * 0.5,
    nasalAmp: phoneme.nasal * voice.nasalAmount * segment.amplitude,
    burstAmp: phoneme.burst * segment.amplitude,
    manner: phoneme.manner,
    place: phoneme.place,
    voiced: phoneme.voiced,
  };
}

// Adjust a vowel's edge targets toward an adjacent consonant locus.
// edge: 'start' (previous consonant) or 'end' (next consonant).
export function applyLocus(targets, neighbourSymbol, edge) {
  if (!neighbourSymbol || neighbourSymbol === 'pau') return targets;
  const neighbour = getPhoneme(neighbourSymbol);
  const locus = LOCUS_FREQUENCIES[neighbour.place]
    || LOCUS_FREQUENCIES.none;
  const strength = (COARTICULATION_STRENGTH[neighbour.manner] ?? 0.3)
    * (isVowel(targets.symbol) ? 1 : 0.45);
  const out = {
    ...targets,
    f: [...targets.f],
    fEnd: [...targets.fEnd],
    bw: [...targets.bw],
    bwEnd: [...targets.bwEnd],
  };
  const formants = edge === 'start' ? out.f : out.fEnd;
  for (let i = 0; i < 3; i++) {
    formants[i] = lerp(formants[i], locus[i], strength * (i === 0 ? 0.7 : 1));
  }
  // Nasal neighbours nasalise the vowel edge and widen F1 bandwidth.
  if (isNasal(neighbourSymbol)) {
    out.nasalAmp = Math.max(out.nasalAmp, 0.35);
    const bandwidths = edge === 'start' ? out.bw : out.bwEnd;
    bandwidths[0] *= 1.7;
  }
  return out;
}

// Full target set for segment i with coarticulation from neighbours.
export function coarticulatedTargets(segments, index, voice) {
  let targets = segmentTargets(segments[index], voice);
  const prev = segments[index - 1];
  const next = segments[index + 1];
  if (prev) targets = applyLocus(targets, prev.symbol, 'start');
  if (next) targets = applyLocus(targets, next.symbol, 'end');
  return targets;
}

function lerpArray(a, b, t) {
  return a.map((value, i) => lerp(value, b[i], t));
}

// Interpolate two parameter sets; formants move in log domain.
export function interpolateTargets(a, b, t) {
  const u = cosineEase(clamp(t, 0, 1));
  const logLerpArray = (x, y) => x.map(
    (value, i) => Math.exp(lerp(Math.log(value), Math.log(y[i]), u)),
  );
  return {
    symbol: u < 0.5 ? a.symbol : b.symbol,
    f: logLerpArray(a.f, b.f),
    bw: lerpArray(a.bw, b.bw, u),
    fEnd: logLerpArray(a.fEnd, b.fEnd),
    bwEnd: lerpArray(a.bwEnd, b.bwEnd, u),
    voicedAmp: lerp(a.voicedAmp, b.voicedAmp, u),
    fricationAmp: lerp(a.fricationAmp, b.fricationAmp, u),
    aspirationAmp: lerp(a.aspirationAmp, b.aspirationAmp, u),
    nasalAmp: lerp(a.nasalAmp, b.nasalAmp, u),
    burstAmp: 0,
    manner: u < 0.5 ? a.manner : b.manner,
    place: u < 0.5 ? a.place : b.place,
    voiced: u < 0.5 ? a.voiced : b.voiced,
  };
}

// Parameters at a point inside segment i: diphthong glide plus
// boundary transitions centred on segment edges (diphone halves).
export function parametersAt(segments, allTargets, index, localT) {
  const segment = segments[index];
  const targets = allTargets[index];
  // Internal glide (diphthongs and locus-shaped vowel edges).
  const glide = {
    ...targets,
    f: targets.f.map(
      (value, i) => Math.exp(lerp(Math.log(value), Math.log(targets.fEnd[i]), localT)),
    ),
    bw: lerpArray(targets.bw, targets.bwEnd, localT),
  };
  const durationMs = segment.durationMs;
  const fromStartMs = localT * durationMs;
  const toEndMs = (1 - localT) * durationMs;
  const prev = segments[index - 1];
  const next = segments[index + 1];
  if (prev && prev.symbol !== 'pau' && segment.symbol !== 'pau') {
    const transition = transitionDurationMs(prev.symbol, segment.symbol) / 2;
    if (fromStartMs < transition) {
      const prevTargets = {
        ...allTargets[index - 1],
        f: allTargets[index - 1].fEnd,
        bw: allTargets[index - 1].bwEnd,
      };
      const u = 0.5 + (fromStartMs / Math.max(1, transition)) * 0.5;
      return interpolateTargets(prevTargets, glide, u);
    }
  }
  if (next && next.symbol !== 'pau' && segment.symbol !== 'pau') {
    const transition = transitionDurationMs(segment.symbol, next.symbol) / 2;
    if (toEndMs < transition) {
      const u = (1 - toEndMs / Math.max(1, transition)) * 0.5;
      return interpolateTargets(glide, allTargets[index + 1], u);
    }
  }
  return glide;
}

// Inventory of diphone units actually used by a segment sequence.
export function diphonesUsed(segments) {
  const units = new Map();
  for (let i = 0; i < segments.length - 1; i++) {
    const key = `${segments[i].symbol}-${segments[i + 1].symbol}`;
    units.set(key, (units.get(key) || 0) + 1);
  }
  return [...units.entries()]
    .map(([unit, count]) => ({ unit, count }))
    .sort((a, b) => b.count - a.count);
}
