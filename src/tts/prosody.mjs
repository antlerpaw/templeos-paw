// Prosody model: syllabification, stress, segment durations,
// F0 contour (declination + accent peaks + boundary tones) and energy.
import { getPhoneme, isVowel, isSonorant } from './phonemes.mjs';
import { clamp, lerp, smoothstep } from './dsp.mjs';
import { f0ForPitch } from './voice.mjs';

// Legal onset clusters (sonority rising) for syllabification.
const ONSET_CLUSTERS = new Set([
  'pr', 'br', 'tr', 'dr', 'kr', 'gr', 'fr', 'vr', 'ʃr', 'ʒr', 'xr',
  'pl', 'bl', 'kl', 'gl', 'fl', 'vl', 'sl', 'zl', 'ʃl', 'xl',
  'pj', 'bj', 'tj', 'dj', 'kj', 'gj', 'fj', 'vj', 'mj', 'nj', 'lj',
  'pw', 'bw', 'tw', 'dw', 'kw', 'gw', 'fw', 'sw', 'zw', 'ʃw', 'xw',
  'sp', 'st', 'sk', 'sf', 'ʃp', 'ʃt', 'ʃk', 'zd', 'zb', 'zg',
  'spr', 'str', 'skr', 'spl', 'skl', 'ʃpr', 'ʃtr',
  'tsr', 'tʃr', 'dʒr', 'sm', 'sn', 'ʃm', 'ʃn',
]);

function isLegalOnset(symbols) {
  if (symbols.length <= 1) return true;
  return ONSET_CLUSTERS.has(symbols.join(''));
}

// Split one word's phoneme tokens into syllables (onset maximisation).
export function syllabify(tokens) {
  const vowelIndexes = [];
  tokens.forEach((token, index) => {
    if (isVowel(token.symbol)) vowelIndexes.push(index);
  });
  if (vowelIndexes.length === 0) {
    return tokens.length ? [{ onset: tokens, nucleus: null, coda: [] }] : [];
  }
  const syllables = [];
  let start = 0;
  for (let v = 0; v < vowelIndexes.length; v++) {
    const nucleusIndex = vowelIndexes[v];
    const nextNucleus = vowelIndexes[v + 1];
    let end;
    if (nextNucleus === undefined) {
      end = tokens.length;
    } else {
      // Consonants between nuclei: give the next syllable the longest
      // legal onset, leave the rest as coda of this syllable.
      const between = tokens.slice(nucleusIndex + 1, nextNucleus)
        .map((t) => t.symbol);
      let onsetLength = Math.min(1, between.length);
      for (let len = Math.min(3, between.length); len >= 2; len--) {
        if (isLegalOnset(between.slice(between.length - len))) {
          onsetLength = len;
          break;
        }
      }
      end = nextNucleus - onsetLength;
    }
    syllables.push({
      onset: tokens.slice(start, nucleusIndex),
      nucleus: tokens[nucleusIndex],
      coda: tokens.slice(nucleusIndex + 1, end),
      stressed: tokens[nucleusIndex].stress > 0,
      index: v,
    });
    start = end;
  }
  return syllables;
}

// Duration model factors (Klatt-style): intrinsic duration scaled by
// stress, position in phrase, neighbouring context and speaking rate.
export function segmentDurationMs(token, context = {}) {
  if (token.symbol === 'pau') return token.pauseMs ?? 200;
  const phoneme = getPhoneme(token.symbol);
  let duration = phoneme.durationMs;
  const rate = clamp(context.rate ?? 1, 0.4, 2.5);
  // Stressed vowels lengthen; unstressed vowels reduce.
  if (isVowel(token.symbol)) {
    duration *= token.stress > 0 ? 1.35 : 0.82;
    if (context.emphasis) duration *= 1.3;
  } else if (token.stress > 0) {
    duration *= 1.08;
  }
  // Phrase-final lengthening.
  if (context.phraseFinal) duration *= isVowel(token.symbol) ? 1.45 : 1.2;
  if (context.prePausal) duration *= 1.25;
  if (context.wordFinal && isVowel(token.symbol)) duration *= 1.12;
  if (context.wordInitial && !isVowel(token.symbol)) duration *= 1.06;
  // Vowels shorten before voiceless obstruents, lengthen before voiced.
  if (isVowel(token.symbol) && context.nextSymbol) {
    const next = getPhoneme(context.nextSymbol);
    if (next.kind === 'consonant' && !next.voiced && !next.sonorant) {
      duration *= 0.85;
    } else if (next.kind === 'consonant' && next.voiced) {
      duration *= 1.08;
    }
  }
  // Consonant clusters compress each member.
  if (context.clusterSize >= 3) duration *= 0.85;
  else if (context.clusterSize === 2) duration *= 0.93;
  // Polysyllabic shortening.
  if (context.syllablesInWord >= 4) duration *= 0.92;
  else if (context.syllablesInWord === 3) duration *= 0.96;
  duration /= rate;
  const min = isVowel(token.symbol) ? 35 : 30;
  const max = isVowel(token.symbol) ? 420 : 320;
  return clamp(duration, min, max);
}

// Boundary tone targets (normalized pitch) per sentence type.
export const BOUNDARY_TONES = Object.freeze({
  statement: { start: 0.25, end: -0.75, accentBoost: 0.55 },
  question: { start: 0.3, end: 0.85, accentBoost: 0.65 },
  exclamation: { start: 0.45, end: -0.55, accentBoost: 0.9 },
  continuation: { start: 0.25, end: 0.15, accentBoost: 0.5 },
});

// Normalized pitch at relative phrase position u in [0,1], given the
// accent positions (relative) inside the phrase.
export function pitchAt(u, sentenceType = 'statement', accents = []) {
  const tone = BOUNDARY_TONES[sentenceType] || BOUNDARY_TONES.statement;
  // Declination line from start to end with a late boundary movement.
  const boundaryWeight = smoothstep(clamp((u - 0.72) / 0.28, 0, 1));
  const declination = lerp(tone.start, -0.25, u);
  let pitch = lerp(declination, tone.end, boundaryWeight);
  // Accent peaks: raised-cosine bumps centred on stressed syllables.
  for (const accent of accents) {
    const distance = Math.abs(u - accent.position);
    const width = accent.width ?? 0.16;
    if (distance < width) {
      const bump = 0.5 + 0.5 * Math.cos((Math.PI * distance) / width);
      pitch += tone.accentBoost * (accent.strength ?? 1) * bump;
    }
  }
  return clamp(pitch, -1.25, 1.35);
}

// Split token stream into phrases at pauses.
export function splitPhrases(tokens) {
  const phrases = [];
  let current = [];
  for (const token of tokens) {
    if (token.symbol === 'pau') {
      if (current.length > 0) phrases.push(current);
      phrases.push([token]);
      current = [];
    } else {
      current.push(token);
    }
  }
  if (current.length > 0) phrases.push(current);
  return phrases;
}

function clusterSizeAt(tokens, index) {
  if (isVowel(tokens[index].symbol)) return 0;
  let size = 1;
  for (let i = index - 1; i >= 0 && !isVowel(tokens[i].symbol)
    && tokens[i].symbol !== 'pau'; i--) size++;
  for (let i = index + 1; i < tokens.length && !isVowel(tokens[i].symbol)
    && tokens[i].symbol !== 'pau'; i++) size++;
  return size;
}

function syllablesInWordAt(tokens, index) {
  const wordIndex = tokens[index].wordIndex;
  let count = 0;
  for (const token of tokens) {
    if (token.wordIndex === wordIndex && isVowel(token.symbol)) count++;
  }
  return Math.max(1, count);
}

// Build timed segments with F0 and amplitude from phoneme tokens.
// options: {voice, rate, pitchShiftSemitones, emphasisWords:Set, sentenceType}
export function buildProsody(tokens, options = {}) {
  const voice = options.voice;
  if (!voice) throw new TypeError('buildProsody requires a voice');
  const rate = (options.rate ?? 1) * voice.rate;
  const segments = [];
  let timeMs = 0;
  const phrases = splitPhrases(tokens);
  let phraseIndex = 0;
  for (const phrase of phrases) {
    if (phrase.length === 1 && phrase[0].symbol === 'pau') {
      const pause = phrase[0];
      const durationMs = (pause.pauseMs ?? 200) / Math.sqrt(rate);
      segments.push({
        symbol: 'pau',
        startMs: timeMs,
        durationMs,
        endMs: timeMs + durationMs,
        f0Start: 0,
        f0End: 0,
        amplitude: 0,
        stress: 0,
        word: '',
        phraseIndex,
        sentenceType: pause.sentenceType || 'statement',
      });
      timeMs += durationMs;
      phraseIndex++;
      continue;
    }
    const sentenceType = options.sentenceType
      || phrase[phrase.length - 1].sentenceType
      || 'statement';
    // First pass: durations, so accent positions can be relative.
    const durations = phrase.map((token, index) => segmentDurationMs(token, {
      rate,
      phraseFinal: index >= phrase.length - 2,
      prePausal: index === phrase.length - 1,
      wordFinal: token.isWordEnd,
      wordInitial: token.isWordStart,
      nextSymbol: phrase[index + 1]?.symbol,
      clusterSize: clusterSizeAt(phrase, index),
      syllablesInWord: syllablesInWordAt(phrase, index),
      emphasis: options.emphasisWords?.has(token.wordIndex),
    }));
    const phraseDuration = durations.reduce((a, b) => a + b, 0) || 1;
    const accents = [];
    let cursor = 0;
    phrase.forEach((token, index) => {
      if (isVowel(token.symbol) && token.stress > 0) {
        accents.push({
          position: (cursor + durations[index] / 2) / phraseDuration,
          strength: options.emphasisWords?.has(token.wordIndex) ? 1.5 : 1,
          width: clamp(180 / phraseDuration, 0.08, 0.3),
        });
      }
      cursor += durations[index];
    });
    // Last accent carries nuclear stress in statements/questions.
    if (accents.length > 0) accents[accents.length - 1].strength *= 1.25;
    cursor = 0;
    phrase.forEach((token, index) => {
      const durationMs = durations[index];
      const uStart = cursor / phraseDuration;
      const uEnd = (cursor + durationMs) / phraseDuration;
      const pitchStart = pitchAt(uStart, sentenceType, accents)
        + (options.pitchOffset ?? 0);
      const pitchEnd = pitchAt(uEnd, sentenceType, accents)
        + (options.pitchOffset ?? 0);
      const phoneme = getPhoneme(token.symbol);
      let amplitude = phoneme.amplitude;
      if (isVowel(token.symbol)) amplitude *= token.stress > 0 ? 1 : 0.78;
      if (options.emphasisWords?.has(token.wordIndex)) amplitude *= 1.18;
      // Gentle phrase-level energy decay.
      amplitude *= 1 - 0.12 * uStart;
      segments.push({
        symbol: token.symbol,
        startMs: timeMs + cursor,
        durationMs,
        endMs: timeMs + cursor + durationMs,
        f0Start: f0ForPitch(voice, pitchStart),
        f0End: f0ForPitch(voice, pitchEnd),
        pitchStart,
        pitchEnd,
        amplitude: clamp(amplitude, 0, 1.2),
        stress: token.stress,
        word: token.word,
        wordIndex: token.wordIndex,
        syllableIndex: token.syllableIndex,
        phraseIndex,
        sentenceType,
        isSonorant: isSonorant(token.symbol),
      });
      cursor += durationMs;
    });
    timeMs += phraseDuration;
    phraseIndex++;
  }
  return {
    segments,
    totalDurationMs: timeMs,
    phraseCount: phraseIndex,
  };
}

// Interpolate F0 (Hz) inside a segment at local position t in [0,1],
// in log domain so pitch glides sound natural.
export function f0At(segment, t) {
  if (!segment.f0Start || !segment.f0End) return 0;
  const logF0 = lerp(Math.log(segment.f0Start), Math.log(segment.f0End), clamp(t, 0, 1));
  return Math.exp(logF0);
}

export function summarizeProsody(segments) {
  const voiced = segments.filter((s) => s.f0Start > 0);
  const totalMs = segments.reduce((a, s) => a + s.durationMs, 0);
  const speechMs = segments
    .filter((s) => s.symbol !== 'pau')
    .reduce((a, s) => a + s.durationMs, 0);
  const vowels = segments.filter((s) => isVowel(s.symbol));
  return {
    segmentCount: segments.length,
    totalDurationMs: totalMs,
    speechDurationMs: speechMs,
    pauseDurationMs: totalMs - speechMs,
    vowelCount: vowels.length,
    meanF0: voiced.length
      ? voiced.reduce((a, s) => a + (s.f0Start + s.f0End) / 2, 0) / voiced.length
      : 0,
    minF0: voiced.length ? Math.min(...voiced.map((s) => Math.min(s.f0Start, s.f0End))) : 0,
    maxF0: voiced.length ? Math.max(...voiced.map((s) => Math.max(s.f0Start, s.f0End))) : 0,
    phonemesPerSecond: speechMs > 0
      ? segments.filter((s) => s.symbol !== 'pau').length / (speechMs / 1000)
      : 0,
  };
}
