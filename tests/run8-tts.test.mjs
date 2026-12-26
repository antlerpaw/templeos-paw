import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  synthesize, synthesizePhonemes, synthesizeSsml, estimateDurationMs,
  wordToPhonemes, textToPhonemes, detectLang, expandNumbers,
  numberToWordsPl, numberToWordsEn, validateInventory, getPhoneme,
  isVowel, nearestVowel, encodeWav, decodeWav, wavHeaderInfo,
  resolveVoice, listVoices, transposeVoice, ssmlToEvents, stripSsml,
  validateSsml, parseBreakTime, buildProsody, syllabify, renderVowel,
  estimatePitch, rms, peak, chunkText, parsePhonemeString,
  diphonesUsed, lfGlottalPulse, Resonator, goertzelMagnitude,
} from '../src/tts/index.mjs';

test('phoneme inventory is complete and valid', () => {
  const result = validateInventory();
  assert.equal(result.ok, true, result.problems.join('; '));
  assert.ok(result.count >= 55, `only ${result.count} phonemes`);
  for (const symbol of ['a', 'ɛ', 'i', 'ɔ', 'u', 'ɨ', 'ɔ̃', 'ɛ̃',
    'tʃ', 'dʒ', 'tɕ', 'dʑ', 'ʃ', 'ʒ', 'ɕ', 'ʑ', 'ŋ', 'ɲ', 'w', 'j']) {
    const p = getPhoneme(symbol);
    assert.equal(p.f.length, 5);
    assert.ok(p.f[0] < p.f[1] && p.f[1] < p.f[2], `${symbol} formant order`);
  }
});

test('vowel formants match known targets', () => {
  assert.ok(getPhoneme('i').f[0] < 350 && getPhoneme('i').f[1] > 2000);
  assert.ok(getPhoneme('a').f[0] > 650);
  assert.ok(getPhoneme('u').f[0] < 400 && getPhoneme('u').f[1] < 1100);
  assert.equal(nearestVowel(730, 1090).symbol, 'a');
  assert.equal(nearestVowel(270, 2290).symbol, 'i');
});

test('Polish G2P: digraphs and diacritics', () => {
  assert.deepEqual(wordToPhonemes('cześć', 'pl'), ['tʃ', 'ɛ', 'ɕ', 'tɕ']);
  assert.deepEqual(wordToPhonemes('chmura', 'pl'), ['x', 'm', 'u', 'r', 'a']);
  assert.deepEqual(wordToPhonemes('szkoła', 'pl'), ['ʃ', 'k', 'ɔ', 'w', 'a']);
  assert.deepEqual(wordToPhonemes('rzeka', 'pl'), ['ʒ', 'ɛ', 'k', 'a']);
  assert.deepEqual(wordToPhonemes('góra', 'pl'), ['g', 'u', 'r', 'a']);
});

test('Polish G2P: final devoicing and nasal assimilation', () => {
  assert.equal(wordToPhonemes('chleb', 'pl').at(-1), 'p');
  assert.equal(wordToPhonemes('paw', 'pl').at(-1), 'f');
  assert.equal(wordToPhonemes('już', 'pl').at(-1), 'ʃ');
  // ą before k becomes [ɔŋ]
  assert.deepEqual(wordToPhonemes('pociąg', 'pl').slice(3, 5), ['ɔ', 'ŋ']);
  // ę word-finally denasalises
  assert.equal(wordToPhonemes('proszę', 'pl').at(-1), 'ɛ');
});

test('Polish G2P: palatalisation before vowels', () => {
  assert.deepEqual(wordToPhonemes('nie', 'pl'), ['ɲ', 'ɛ']);
  assert.deepEqual(wordToPhonemes('pies', 'pl'), ['p', 'j', 'ɛ', 's']);
  const miasto = wordToPhonemes('miasto', 'pl');
  assert.deepEqual(miasto.slice(0, 3), ['m', 'j', 'a']);
});

test('English G2P: exceptions, digraphs, suffixes', () => {
  assert.deepEqual(wordToPhonemes('hello', 'en'), ['h', 'ə', 'l', 'oʊ']);
  assert.deepEqual(wordToPhonemes('speech', 'en'), ['s', 'p', 'i', 'tʃ']);
  assert.deepEqual(wordToPhonemes('nation', 'en'), ['n', 'eɪ', 'ʃ', 'ə', 'n']);
  assert.deepEqual(wordToPhonemes('the', 'en'), ['ð', 'ə']);
  assert.equal(wordToPhonemes('running', 'en').at(-1), 'ŋ');
});

test('English G2P: inflection voicing', () => {
  assert.equal(wordToPhonemes('cats', 'en').at(-1), 's');
  assert.equal(wordToPhonemes('dogs', 'en').at(-1), 'z');
  assert.equal(wordToPhonemes('walked', 'en').at(-1), 't');
  assert.equal(wordToPhonemes('played', 'en').at(-1), 'd');
});

test('language detection', () => {
  assert.equal(detectLang('Cześć, jak się masz?'), 'pl');
  assert.equal(detectLang('The quick brown fox and the dog'), 'en');
});

test('number expansion PL and EN', () => {
  assert.equal(numberToWordsPl(0), 'zero');
  assert.equal(numberToWordsPl(21), 'dwadzieścia jeden');
  assert.equal(numberToWordsPl(123), 'sto dwadzieścia trzy');
  assert.equal(numberToWordsPl(2000), 'dwa tysiące');
  assert.equal(numberToWordsEn(42), 'forty-two');
  assert.equal(numberToWordsEn(2026), 'two thousand twenty-six');
  assert.match(expandNumbers('mam 3 koty', 'pl'), /trzy/);
  assert.match(expandNumbers('50%', 'en'), /fifty percent/);
});

test('textToPhonemes adds pauses and stress', () => {
  const { tokens, lang } = textToPhonemes('Cześć, Osaka!', { lang: 'pl' });
  assert.equal(lang, 'pl');
  const pauses = tokens.filter((t) => t.symbol === 'pau');
  assert.equal(pauses.length, 2);
  assert.ok(pauses[0].pauseMs >= 150);
  assert.ok(tokens.some((t) => isVowel(t.symbol) && t.stress === 1));
});

test('synthesized PCM is not silence and not clipped square', () => {
  const result = synthesize('Cześć! Jestem Osaka i lubię sata andagi.', {
    lang: 'pl', voice: 'osaka',
  });
  assert.ok(result.samples.length > 22050);
  assert.ok(result.stats.rms > 0.05, `rms ${result.stats.rms}`);
  assert.ok(result.stats.peak > 0.5 && result.stats.peak <= 0.95);
  const clipped = result.samples.filter((v) => Math.abs(v) > 0.99).length;
  assert.equal(clipped, 0);
  assert.ok(Math.abs(result.stats.dcOffset) < 0.01);
});

test('duration scales with text length and rate', () => {
  const short = synthesize('Kot.', { lang: 'pl' });
  const long = synthesize('Kot śpi na ciepłej chmurze i śni o sata andagi.', {
    lang: 'pl',
  });
  assert.ok(long.durationMs > short.durationMs * 2);
  const fast = estimateDurationMs('Cześć Osaka, jak się masz?', {
    lang: 'pl', rate: 1.6,
  });
  const slow = estimateDurationMs('Cześć Osaka, jak się masz?', {
    lang: 'pl', rate: 0.7,
  });
  assert.ok(fast < slow * 0.75, `${fast} vs ${slow}`);
  const estimated = estimateDurationMs('Cześć Osaka.', { lang: 'pl' });
  const rendered = synthesize('Cześć Osaka.', { lang: 'pl' });
  assert.ok(Math.abs(estimated - rendered.durationMs) < 120);
});

test('WAV header and round-trip', () => {
  const result = synthesize('Osaka', { lang: 'pl' });
  const wav = result.wav;
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...wav.slice(8, 12)), 'WAVE');
  assert.equal(String.fromCharCode(...wav.slice(36, 40)), 'data');
  const info = wavHeaderInfo(wav);
  assert.equal(info.sampleRate, 22050);
  assert.equal(info.channels, 1);
  assert.equal(info.bitsPerSample, 16);
  assert.equal(info.frameCount, result.samples.length);
  const decoded = decodeWav(wav);
  assert.ok(Math.abs(decoded.durationMs - result.durationMs) < 1);
  assert.ok(rms(decoded.samples) > 0.03);
});

test('WAV float32 and pcm24 formats round-trip', () => {
  const samples = new Float32Array([0, 0.5, -0.5, 0.25, -0.25]);
  for (const format of ['float32', 'pcm24', 'pcm16']) {
    const wav = encodeWav(samples, { sampleRate: 16000, format });
    const decoded = decodeWav(wav);
    assert.equal(decoded.sampleRate, 16000);
    assert.equal(decoded.samples.length, samples.length);
    assert.ok(Math.abs(decoded.samples[1] - 0.5) < 0.01, format);
    assert.ok(Math.abs(decoded.samples[2] + 0.5) < 0.01, format);
  }
  assert.throws(() => decodeWav(new Uint8Array(50)), /RIFF/);
});

test('question intonation rises, statement falls', () => {
  const statement = synthesize('To jest chmura.', { lang: 'pl' });
  const question = synthesize('To jest chmura?', { lang: 'pl' });
  const lastVoiced = (r) => [...r.segments].reverse()
    .find((s) => s.f0End > 0);
  assert.ok(lastVoiced(question).f0End > lastVoiced(statement).f0End * 1.15,
    `${lastVoiced(question).f0End} vs ${lastVoiced(statement).f0End}`);
});

test('prosody segments are contiguous and timed', () => {
  const { tokens } = textToPhonemes('Sata andagi są pyszne.', { lang: 'pl' });
  const voice = resolveVoice('osaka');
  const { segments, totalDurationMs } = buildProsody(tokens, { voice });
  assert.ok(segments.length >= 10);
  for (let i = 1; i < segments.length; i++) {
    assert.ok(Math.abs(segments[i].startMs - segments[i - 1].endMs) < 0.01);
  }
  assert.ok(Math.abs(segments.at(-1).endMs - totalDurationMs) < 0.01);
  const stressed = segments.filter((s) => isVowel(s.symbol) && s.stress > 0);
  const unstressed = segments.filter((s) => isVowel(s.symbol) && s.stress === 0);
  const mean = (xs) => xs.reduce((a, s) => a + s.durationMs, 0) / xs.length;
  assert.ok(mean(stressed) > mean(unstressed));
});

test('syllabification finds nuclei and onsets', () => {
  const { tokens } = textToPhonemes('chmura', { lang: 'pl' });
  const syllables = syllabify(tokens.filter((t) => t.symbol !== 'pau'));
  assert.equal(syllables.length, 2);
  assert.equal(syllables[0].nucleus.symbol, 'u');
  assert.equal(syllables[1].nucleus.symbol, 'a');
});

test('SSML-lite parsing: prosody, break, emphasis', () => {
  const events = ssmlToEvents(
    '<speak>Cześć <break time="300ms"/>'
    + '<prosody rate="slow" pitch="high">Osaka</prosody>'
    + '<emphasis level="strong">sata</emphasis></speak>',
  );
  assert.equal(events[0].type, 'text');
  const brk = events.find((e) => e.type === 'break');
  assert.equal(brk.durationMs, 300);
  const slow = events.find((e) => e.text === 'Osaka');
  assert.ok(slow.context.rate < 1);
  assert.ok(slow.context.pitchOffset > 0);
  const strong = events.find((e) => e.text === 'sata');
  assert.equal(strong.context.emphasis, 2);
  assert.equal(parseBreakTime({ time: '1.5s' }), 1500);
  assert.equal(parseBreakTime({ strength: 'strong' }), 800);
});

test('SSML synthesis honours breaks and phoneme tags', () => {
  const withBreak = synthesizeSsml(
    '<speak>Osaka <break time="600ms"/> Osaka</speak>', { lang: 'pl' },
  );
  const without = synthesizeSsml(
    '<speak>Osaka Osaka</speak>', { lang: 'pl' },
  );
  assert.ok(withBreak.durationMs > without.durationMs + 450);
  assert.ok(withBreak.stats.rms > 0.03);
  const phonemeTag = synthesizeSsml(
    '<speak><phoneme ph="k ɔ t">kot</phoneme></speak>', { lang: 'pl' },
  );
  assert.deepEqual(phonemeTag.phonemes, ['k', 'ɔ', 't']);
  assert.match(stripSsml('<speak>cześć <break/> Osaka</speak>'), /cześć/);
  assert.equal(validateSsml('<speak>ok</speak>').ok, true);
  assert.equal(validateSsml('<speak>oops').ok, false);
});

test('voice presets differ and validate', () => {
  const voices = listVoices();
  assert.ok(voices.length >= 8);
  const osaka = resolveVoice('osaka');
  const male = resolveVoice('male');
  assert.ok(osaka.baseF0 > male.baseF0);
  assert.ok(osaka.formantScale > male.formantScale);
  const clamped = resolveVoice({ baseF0: 9999, rate: 99 });
  assert.ok(clamped.baseF0 <= 450 && clamped.rate <= 2.5);
  assert.ok(clamped.problems.length >= 2);
  const higher = transposeVoice('neutral', 12);
  assert.ok(higher.pitchScale > 1.5);
  assert.throws(() => resolveVoice('nope'), /unknown voice/);
});

test('different voices produce different audio', () => {
  const a = synthesize('Osaka lubi chmury.', { lang: 'pl', voice: 'osaka' });
  const b = synthesize('Osaka lubi chmury.', { lang: 'pl', voice: 'male' });
  assert.notEqual(a.durationMs.toFixed(0), b.durationMs.toFixed(0));
  let diff = 0;
  const n = Math.min(a.samples.length, b.samples.length);
  for (let i = 0; i < n; i++) diff += Math.abs(a.samples[i] - b.samples[i]);
  assert.ok(diff / n > 0.01);
});

test('steady vowel has pitch and formant energy', () => {
  const voice = resolveVoice('neutral');
  const samples = renderVowel('a', voice, { durationMs: 500, f0: 120 });
  const mid = samples.slice(4000, 10000);
  assert.ok(rms(mid) > 0.05);
  const pitch = estimatePitch(mid, 22050);
  assert.ok(Math.abs(pitch - 120) < 12, `pitch ${pitch}`);
  // F1 of /a/ (scaled ~788 Hz) carries more energy than a far band.
  const f1 = goertzelMagnitude(mid, 22050, 720)
    + goertzelMagnitude(mid, 22050, 840);
  const far = goertzelMagnitude(mid, 22050, 3600);
  assert.ok(f1 > far, `${f1} vs ${far}`);
});

test('fricative is noisy and high-frequency', () => {
  const voice = resolveVoice('neutral');
  const s = renderVowel('s', voice, { durationMs: 400, f0: 120 });
  const mid = s.slice(3000, 6000);
  assert.ok(rms(mid) > 0.03);
  assert.equal(estimatePitch(mid, 22050), 0);
  const high = goertzelMagnitude(mid, 22050, 6000);
  const low = goertzelMagnitude(mid, 22050, 300);
  assert.ok(high > low, `${high} vs ${low}`);
});

test('glottal pulse and resonator behave', () => {
  assert.ok(Math.abs(lfGlottalPulse(0)) < 0.05);
  let maxAbs = 0;
  for (let phase = 0; phase < 1; phase += 0.01) {
    maxAbs = Math.max(maxAbs, Math.abs(lfGlottalPulse(phase)));
  }
  assert.ok(maxAbs > 0.4 && maxAbs < 1.3);
  const resonator = new Resonator(22050);
  resonator.set(800, 80);
  let energy = 0;
  for (let i = 0; i < 4000; i++) {
    const y = resonator.process(i === 0 ? 1 : 0);
    energy += y * y;
    assert.ok(Number.isFinite(y));
  }
  assert.ok(energy > 0);
});

test('synthesizePhonemes and phoneme-string parsing', () => {
  assert.deepEqual(parsePhonemeString('k ɔ t'), ['k', 'ɔ', 't']);
  assert.deepEqual(parsePhonemeString('tʃɛɕtɕ'), ['tʃ', 'ɛ', 'ɕ', 'tɕ']);
  const result = synthesizePhonemes(['s', 'a', 't', 'a'], { voice: 'osaka' });
  assert.ok(result.durationMs > 250);
  assert.ok(result.stats.rms > 0.03);
  assert.ok(diphonesUsed(result.segments).length >= 3);
});

test('English synthesis end to end', () => {
  const result = synthesize('Hello world, this is formant speech.', {
    lang: 'en', voice: 'narrator',
  });
  assert.ok(result.phonemes.includes('h'));
  assert.ok(result.phonemes.includes('tʃ'));
  assert.ok(result.stats.rms > 0.04);
  assert.ok(result.durationMs > 1200);
});

test('chunkText splits long input', () => {
  const text = 'Zdanie pierwsze jest tutaj. '.repeat(30);
  const chunks = chunkText(text, 120);
  assert.ok(chunks.length > 3);
  assert.ok(chunks.every((c) => c.length <= 160));
});

test('empty and punctuation-only input do not crash', () => {
  const empty = synthesize('', { lang: 'pl' });
  assert.ok(empty.samples.length >= 1);
  const punct = synthesize('...', { lang: 'pl' });
  assert.ok(punct.durationMs > 300);
  assert.ok(peak(punct.samples) < 0.2);
});

test('deterministic output for same seed', () => {
  const a = synthesize('Osaka śpi.', { lang: 'pl', seed: 7 });
  const b = synthesize('Osaka śpi.', { lang: 'pl', seed: 7 });
  assert.deepEqual([...a.samples.slice(0, 500)], [...b.samples.slice(0, 500)]);
});
