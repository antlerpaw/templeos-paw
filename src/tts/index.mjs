// TempleOS-paw run8: formant speech synthesis (TTS).
// Public entry point re-exporting the subsystem modules.
export {
  PHONEMES, VOWEL_SYMBOLS, CONSONANT_SYMBOLS, VOICING_PAIRS,
  getPhoneme, hasPhoneme, isVowel, isConsonant, isSilence, isVoiced,
  isFricative, isPlosive, isAffricate, isNasal, isLiquid, isGlide,
  isSonorant, isObstruent, isDiphthong, devoice, voice, listPhonemes,
  formantTargets, nearestVowel, phonemeDistance, validateInventory,
} from './phonemes.mjs';
export {
  wordToPhonemesPl, applyPolishPhonology, countSyllablesPl,
  stressSyllablePl, PL_EXCEPTIONS, PL_DIGRAPHS, PL_LETTER_PHONEMES,
} from './g2p-pl.mjs';
export {
  wordToPhonemesEn, countSyllablesEn, stressSyllableEn,
  EN_EXCEPTIONS, EN_SUFFIX_RULES, EN_GRAPHEMES,
} from './g2p-en.mjs';
export {
  SUPPORTED_LANGS, normalizeLang, detectLang, normalizeText, spellOut,
  wordToPhonemes, wordStress, countSyllables, tokenizeText, PAUSE_MS,
  sentenceTypeOf, textToPhonemes, phonemesToString, parsePhonemeString,
} from './g2p.mjs';
export {
  numberToWordsPl, numberToWordsEn, numberToWords, digitsToWords,
  expandNumbers,
} from './numbers.mjs';
export {
  syllabify, segmentDurationMs, BOUNDARY_TONES, pitchAt, splitPhrases,
  buildProsody, f0At, summarizeProsody,
} from './prosody.mjs';
export {
  SSML_TAGS, isSsml, decodeEntities, encodeEntities, tokenizeSsml,
  parseSsmlTree, parseBreakTime, parseProsodyRate, parseProsodyPitch,
  parseProsodyVolume, ssmlToEvents, stripSsml, validateSsml,
} from './ssml.mjs';
export {
  clamp, lerp, smoothstep, cosineEase, dbToGain, gainToDb, midiToHz,
  hzToMidi, semitonesToRatio, mulberry32, NoiseGenerator, Resonator,
  Antiresonator, Biquad, OnePole, DcBlocker, envelopeAt, applyFades,
  peak, rms, zeroCrossingRate, normalizePeak, normalizeRms, softClip,
  applyGainDb, mixInto, concatSamples, resample, goertzelMagnitude,
  estimatePitch, quantizePcm16, analyzeSamples,
} from './dsp.mjs';
export {
  lfGlottalPulse, GlottalSource, FRICATION_SHAPES, FricativeSource,
  AspirationSource, burstEnvelope, closureVoicingGain, fricationEnvelope,
} from './source.mjs';
export {
  LOCUS_FREQUENCIES, COARTICULATION_STRENGTH, transitionDurationMs,
  segmentTargets, applyLocus, coarticulatedTargets, interpolateTargets,
  parametersAt, diphonesUsed,
} from './diphone.mjs';
export {
  VOICE_PARAM_RANGES, VOICES, listVoices, getVoice, resolveVoice,
  validateVoice, f0ForPitch, scaleFormantsForVoice, transposeVoice,
  withRate, describeVoice,
} from './voice.mjs';
export {
  DEFAULT_SAMPLE_RATE, CONTROL_PERIOD_MS, KlattSynthesizer,
  renderSegments, renderVowel,
} from './klatt.mjs';
export {
  WAV_FORMATS, encodeWav, decodeWav, wavHeaderInfo, toMono,
} from './wav.mjs';
export {
  synthesize, synthesizePhonemes, synthesizeSsml, estimateDurationMs,
  chunkText,
} from './synth.mjs';
