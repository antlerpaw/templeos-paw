// High-level synthesis pipeline: text / SSML / phonemes -> PCM + WAV.
import { textToPhonemes, parsePhonemeString, normalizeLang, detectLang } from './g2p.mjs';
import { buildProsody, summarizeProsody } from './prosody.mjs';
import { resolveVoice } from './voice.mjs';
import { renderSegments, DEFAULT_SAMPLE_RATE } from './klatt.mjs';
import { encodeWav } from './wav.mjs';
import { ssmlToEvents, isSsml } from './ssml.mjs';
import { diphonesUsed } from './diphone.mjs';
import {
  analyzeSamples, normalizePeak, normalizeRms, applyGainDb, clamp, concatSamples,
} from './dsp.mjs';
import { isVowel } from './phonemes.mjs';

function tokensFromPhonemeList(phonemes, stressEvery = 0) {
  let syllable = -1;
  return phonemes.map((symbol, index) => {
    if (isVowel(symbol)) syllable++;
    return {
      symbol,
      stress: isVowel(symbol) && (syllable === 0 || syllable % 3 === 0) ? 1 : 0,
      word: '',
      wordIndex: 0,
      syllableIndex: Math.max(0, syllable),
      phonemeIndexInWord: index,
      isWordStart: index === 0,
      isWordEnd: index === phonemes.length - 1,
    };
  });
}

function pauseToken(durationMs, sentenceType = 'statement') {
  return {
    symbol: 'pau',
    stress: 0,
    word: '',
    wordIndex: -1,
    syllableIndex: -1,
    pauseMs: durationMs,
    sentenceType,
  };
}

// Shared tail of the pipeline once tokens + voice are known.
function renderTokens(tokens, voice, options) {
  const sampleRate = options.sampleRate ?? DEFAULT_SAMPLE_RATE;
  const { segments, totalDurationMs } = buildProsody(tokens, {
    voice,
    rate: options.rate ?? 1,
    pitchOffset: options.pitchOffset ?? 0,
    emphasisWords: options.emphasisWords,
    sentenceType: options.sentenceType,
  });
  let samples = renderSegments(segments, voice, {
    sampleRate,
    seed: options.seed,
  });
  if (voice.volumeDb !== 0) applyGainDb(samples, voice.volumeDb);
  if (options.volumeDb) applyGainDb(samples, options.volumeDb);
  const normalize = options.normalize ?? 'peak';
  if (normalize === 'peak') normalizePeak(samples, options.targetPeak ?? 0.89);
  else if (normalize === 'rms') normalizeRms(samples, options.targetRms ?? 0.18);
  else if (normalize === 'none') {
    for (let i = 0; i < samples.length; i++) samples[i] = clamp(samples[i], -1, 1);
  }
  const wav = options.wav === false
    ? null
    : encodeWav(samples, {
      sampleRate,
      format: options.wavFormat ?? 'pcm16',
    });
  return {
    samples,
    sampleRate,
    segments,
    durationMs: (samples.length / sampleRate) * 1000,
    plannedDurationMs: totalDurationMs,
    wav,
    stats: analyzeSamples(samples, sampleRate),
    prosody: summarizeProsody(segments),
    diphones: diphonesUsed(segments),
  };
}

// Synthesize plain text. options: {lang, voice, rate, pitchOffset,
// sampleRate, seed, normalize, wav, wavFormat, volumeDb}
export function synthesize(text, options = {}) {
  if (isSsml(text)) return synthesizeSsml(text, options);
  const lang = options.lang ? normalizeLang(options.lang) : detectLang(text);
  const voice = resolveVoice(options.voice ?? 'neutral', options.voiceOverrides);
  const { tokens, normalized, sentenceType } = textToPhonemes(text, { lang });
  const result = renderTokens(tokens, voice, { ...options, sentenceType });
  return {
    ...result,
    text: String(text),
    normalizedText: normalized,
    lang,
    voice: voice.name,
    phonemes: tokens.map((t) => t.symbol),
    tokens,
  };
}

// Synthesize an explicit phoneme sequence (array or IPA-ish string).
export function synthesizePhonemes(phonemes, options = {}) {
  const list = Array.isArray(phonemes)
    ? phonemes
    : parsePhonemeString(phonemes);
  const voice = resolveVoice(options.voice ?? 'neutral', options.voiceOverrides);
  const tokens = tokensFromPhonemeList(list);
  const result = renderTokens(tokens, voice, options);
  return {
    ...result,
    lang: options.lang ?? voice.lang,
    voice: voice.name,
    phonemes: list,
    tokens,
  };
}

// Synthesize SSML-lite; each event keeps its own prosody context and
// the pieces are concatenated with their breaks.
export function synthesizeSsml(ssml, options = {}) {
  const events = ssmlToEvents(ssml, {
    lang: options.lang ? normalizeLang(options.lang) : 'pl',
    voice: typeof options.voice === 'string' ? options.voice : null,
  });
  const sampleRate = options.sampleRate ?? DEFAULT_SAMPLE_RATE;
  const chunks = [];
  const allSegments = [];
  const allPhonemes = [];
  let offsetMs = 0;
  for (const event of events) {
    const context = event.context;
    if (event.type === 'break') {
      const silence = new Float32Array(
        Math.round((event.durationMs / 1000) * sampleRate),
      );
      chunks.push(silence);
      allSegments.push({
        symbol: 'pau',
        startMs: offsetMs,
        durationMs: event.durationMs,
        endMs: offsetMs + event.durationMs,
        f0Start: 0,
        f0End: 0,
        amplitude: 0,
        stress: 0,
        word: '',
      });
      offsetMs += event.durationMs;
      continue;
    }
    const voice = resolveVoice(
      context.voice || options.voice || 'neutral',
      options.voiceOverrides,
    );
    let tokens;
    if (event.type === 'phonemes') {
      tokens = tokensFromPhonemeList(event.phonemes);
    } else {
      tokens = textToPhonemes(event.text, { lang: context.lang }).tokens;
    }
    if (tokens.length === 0) continue;
    const emphasisWords = context.emphasis > 0
      ? new Set(tokens.map((t) => t.wordIndex))
      : undefined;
    const part = renderTokens(tokens, voice, {
      ...options,
      sampleRate,
      rate: (options.rate ?? 1) * context.rate,
      pitchOffset: (options.pitchOffset ?? 0) + context.pitchOffset,
      volumeDb: (options.volumeDb ?? 0) + context.volumeDb,
      emphasisWords,
      normalize: 'none',
      wav: false,
    });
    chunks.push(part.samples);
    for (const segment of part.segments) {
      allSegments.push({
        ...segment,
        startMs: segment.startMs + offsetMs,
        endMs: segment.endMs + offsetMs,
      });
    }
    allPhonemes.push(...tokens.map((t) => t.symbol));
    offsetMs += part.durationMs;
  }
  let samples = concatSamples(chunks);
  const normalize = options.normalize ?? 'peak';
  if (normalize === 'peak') normalizePeak(samples, options.targetPeak ?? 0.89);
  else if (normalize === 'rms') normalizeRms(samples, options.targetRms ?? 0.18);
  const wav = options.wav === false
    ? null
    : encodeWav(samples, { sampleRate, format: options.wavFormat ?? 'pcm16' });
  return {
    samples,
    sampleRate,
    segments: allSegments,
    durationMs: (samples.length / sampleRate) * 1000,
    plannedDurationMs: offsetMs,
    wav,
    stats: analyzeSamples(samples, sampleRate),
    prosody: summarizeProsody(allSegments),
    diphones: diphonesUsed(allSegments),
    text: String(ssml),
    lang: options.lang ?? 'pl',
    voice: typeof options.voice === 'string' ? options.voice : 'neutral',
    phonemes: allPhonemes,
    events,
  };
}

// Estimate spoken duration without rendering audio.
export function estimateDurationMs(text, options = {}) {
  const lang = options.lang ? normalizeLang(options.lang) : detectLang(text);
  const voice = resolveVoice(options.voice ?? 'neutral', options.voiceOverrides);
  const { tokens } = textToPhonemes(text, { lang });
  const { totalDurationMs } = buildProsody(tokens, {
    voice,
    rate: options.rate ?? 1,
  });
  return totalDurationMs;
}

// Split long text into sentence chunks for streaming synthesis.
export function chunkText(text, maxChars = 220) {
  const sentences = String(text).match(/[^.!?…]+[.!?…]*\s*/g) || [String(text)];
  const chunks = [];
  let current = '';
  for (const sentence of sentences) {
    if ((current + sentence).length > maxChars && current.trim()) {
      chunks.push(current.trim());
      current = sentence;
    } else {
      current += sentence;
    }
    while (current.length > maxChars) {
      const cut = current.lastIndexOf(' ', maxChars);
      const at = cut > 40 ? cut : maxChars;
      chunks.push(current.slice(0, at).trim());
      current = current.slice(at).trim();
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks.filter(Boolean);
}

export { pauseToken };
