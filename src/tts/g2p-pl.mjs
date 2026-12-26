// Polish grapheme-to-phoneme conversion (rule-based subset).
// Handles digraphs, palatalisation before vowels, nasal vowel
// assimilation, final devoicing and common letter exceptions.
import { devoice, isObstruent, isVoiced } from './phonemes.mjs';

export const PL_VOWEL_LETTERS = new Set([...'aeiouyąęó']);
export const PL_CONSONANT_LETTERS = new Set([...'bcćdfghjklłmnńprsśtwzźż']);

// Two/three-letter graphemes checked before single letters.
export const PL_DIGRAPHS = Object.freeze({
  'dż': ['dʒ'],
  'dź': ['dʑ'],
  dz: ['dz'],
  sz: ['ʃ'],
  cz: ['tʃ'],
  rz: ['ʒ'],
  ch: ['x'],
});

// Palatalised consonant written as C + i before a vowel (cia, sia...).
const PL_PALATAL_BEFORE_VOWEL = {
  c: 'tɕ',
  s: 'ɕ',
  z: 'ʑ',
  n: 'ɲ',
  d: 'dʑ',
};

// Single letters with a fixed phoneme.
export const PL_LETTER_PHONEMES = Object.freeze({
  a: 'a', e: 'ɛ', i: 'i', o: 'ɔ', u: 'u', y: 'ɨ', ó: 'u',
  p: 'p', b: 'b', t: 't', d: 'd', k: 'k', g: 'g',
  f: 'f', w: 'v', s: 's', z: 'z', ż: 'ʒ', ź: 'ʑ',
  ś: 'ɕ', ć: 'tɕ', ń: 'ɲ', h: 'x', m: 'm', n: 'n',
  l: 'l', ł: 'w', r: 'r', j: 'j', c: 'ts',
});

// Words whose spelling hides the pronunciation (subset).
export const PL_EXCEPTIONS = Object.freeze({
  jest: ['j', 'ɛ', 's', 't'],
  są: ['s', 'ɔ̃'],
  się: ['ɕ', 'ɛ̃'],
  nie: ['ɲ', 'ɛ'],
  tak: ['t', 'a', 'k'],
  jak: ['j', 'a', 'k'],
  już: ['j', 'u', 'ʃ'],
  też: ['t', 'ɛ', 'ʃ'],
  dziś: ['dʑ', 'i', 'ɕ'],
  cześć: ['tʃ', 'ɛ', 'ɕ', 'tɕ'],
  dziękuję: ['dʑ', 'ɛ̃', 'k', 'u', 'j', 'ɛ'],
  proszę: ['p', 'r', 'ɔ', 'ʃ', 'ɛ'],
  dobrze: ['d', 'ɔ', 'b', 'ʒ', 'ɛ'],
  człowiek: ['tʃ', 'w', 'ɔ', 'v', 'j', 'ɛ', 'k'],
  wszystko: ['f', 'ʃ', 'ɨ', 's', 't', 'k', 'ɔ'],
  trzeba: ['tʃ', 'ɛ', 'b', 'a'],
  gdzie: ['g', 'dʑ', 'ɛ'],
  kiedy: ['k', 'j', 'ɛ', 'd', 'ɨ'],
  dlaczego: ['d', 'l', 'a', 'tʃ', 'ɛ', 'g', 'ɔ'],
  bardzo: ['b', 'a', 'r', 'dz', 'ɔ'],
  jeszcze: ['j', 'ɛ', 'ʃ', 'tʃ', 'ɛ'],
  może: ['m', 'ɔ', 'ʒ', 'ɛ'],
  można: ['m', 'ɔ', 'ʒ', 'n', 'a'],
  chodzi: ['x', 'ɔ', 'dʑ', 'i'],
  oczywiście: ['ɔ', 'tʃ', 'ɨ', 'v', 'i', 'ɕ', 'tɕ', 'ɛ'],
  dzień: ['dʑ', 'ɛ', 'ɲ'],
  dobry: ['d', 'ɔ', 'b', 'r', 'ɨ'],
  wieczór: ['v', 'j', 'ɛ', 'tʃ', 'u', 'r'],
  rano: ['r', 'a', 'n', 'ɔ'],
  osaka: ['ɔ', 's', 'a', 'k', 'a'],
  sata: ['s', 'a', 't', 'a'],
  andagi: ['a', 'n', 'd', 'a', 'g', 'i'],
  templeos: ['t', 'ɛ', 'm', 'p', 'l', 'ɛ', 'ɔ', 's'],
  paw: ['p', 'a', 'f'],
  kot: ['k', 'ɔ', 't'],
  pies: ['p', 'j', 'ɛ', 's'],
  chmura: ['x', 'm', 'u', 'r', 'a'],
  księżyc: ['k', 'ɕ', 'ɛ̃', 'ʒ', 'ɨ', 'ts'],
  słońce: ['s', 'w', 'ɔ', 'ɲ', 'ts', 'ɛ'],
  gwiazda: ['g', 'v', 'j', 'a', 'z', 'd', 'a'],
  serce: ['s', 'ɛ', 'r', 'ts', 'ɛ'],
  miłość: ['m', 'i', 'w', 'ɔ', 'ɕ', 'tɕ'],
  muzyka: ['m', 'u', 'z', 'ɨ', 'k', 'a'],
  szkoła: ['ʃ', 'k', 'ɔ', 'w', 'a'],
  książka: ['k', 'ɕ', 'ɔ̃', 'ʃ', 'k', 'a'],
  rzeka: ['ʒ', 'ɛ', 'k', 'a'],
  morze: ['m', 'ɔ', 'ʒ', 'ɛ'],
  góra: ['g', 'u', 'r', 'a'],
  las: ['l', 'a', 's'],
  dom: ['d', 'ɔ', 'm'],
  woda: ['v', 'ɔ', 'd', 'a'],
  ogień: ['ɔ', 'g', 'j', 'ɛ', 'ɲ'],
  ziemia: ['ʑ', 'ɛ', 'm', 'j', 'a'],
  powietrze: ['p', 'ɔ', 'v', 'j', 'ɛ', 't', 'ʃ', 'ɛ'],
  czas: ['tʃ', 'a', 's'],
  życie: ['ʒ', 'ɨ', 'tɕ', 'ɛ'],
  praca: ['p', 'r', 'a', 'ts', 'a'],
  przyjaciel: ['p', 'ʃ', 'ɨ', 'j', 'a', 'tɕ', 'ɛ', 'l'],
  kobieta: ['k', 'ɔ', 'b', 'j', 'ɛ', 't', 'a'],
  mężczyzna: ['m', 'ɛ̃', 'ʃ', 'tʃ', 'ɨ', 'z', 'n', 'a'],
  dziecko: ['dʑ', 'ɛ', 'ts', 'k', 'ɔ'],
  miasto: ['m', 'j', 'a', 's', 't', 'ɔ'],
  wieś: ['v', 'j', 'ɛ', 'ɕ'],
  ulica: ['u', 'l', 'i', 'ts', 'a'],
  droga: ['d', 'r', 'ɔ', 'g', 'a'],
  most: ['m', 'ɔ', 's', 't'],
  pociąg: ['p', 'ɔ', 'tɕ', 'ɔ', 'ŋ', 'k'],
  samolot: ['s', 'a', 'm', 'ɔ', 'l', 'ɔ', 't'],
  rower: ['r', 'ɔ', 'v', 'ɛ', 'r'],
  komputer: ['k', 'ɔ', 'm', 'p', 'u', 't', 'ɛ', 'r'],
  telefon: ['t', 'ɛ', 'l', 'ɛ', 'f', 'ɔ', 'n'],
  język: ['j', 'ɛ̃', 'z', 'ɨ', 'k'],
  słowo: ['s', 'w', 'ɔ', 'v', 'ɔ'],
  głos: ['g', 'w', 'ɔ', 's'],
  dźwięk: ['dʑ', 'v', 'j', 'ɛ', 'ŋ', 'k'],
  cisza: ['tɕ', 'i', 'ʃ', 'a'],
  hałas: ['x', 'a', 'w', 'a', 's'],
  szczęście: ['ʃ', 'tʃ', 'ɛ̃', 'ɕ', 'tɕ', 'ɛ'],
  radość: ['r', 'a', 'd', 'ɔ', 'ɕ', 'tɕ'],
  smutek: ['s', 'm', 'u', 't', 'ɛ', 'k'],
  nadzieja: ['n', 'a', 'dʑ', 'ɛ', 'j', 'a'],
  wiara: ['v', 'j', 'a', 'r', 'a'],
  prawda: ['p', 'r', 'a', 'v', 'd', 'a'],
  piękny: ['p', 'j', 'ɛ', 'ŋ', 'k', 'n', 'ɨ'],
  mały: ['m', 'a', 'w', 'ɨ'],
  duży: ['d', 'u', 'ʒ', 'ɨ'],
  nowy: ['n', 'ɔ', 'v', 'ɨ'],
  stary: ['s', 't', 'a', 'r', 'ɨ'],
  szybki: ['ʃ', 'ɨ', 'p', 'k', 'i'],
  wolny: ['v', 'ɔ', 'l', 'n', 'ɨ'],
  cichy: ['tɕ', 'i', 'x', 'ɨ'],
  głośny: ['g', 'w', 'ɔ', 'ɕ', 'n', 'ɨ'],
});

function isVowelLetter(ch) {
  return ch !== undefined && PL_VOWEL_LETTERS.has(ch);
}

// Nasal vowel realisation depends on the following consonant:
// ą/ę before stops become oral vowel + homorganic nasal, before
// fricatives and word-finally they stay (partly) nasalised vowels.
function nasalVowelPhonemes(letter, nextLetters) {
  const base = letter === 'ą' ? 'ɔ' : 'ɛ';
  const nasal = letter === 'ą' ? 'ɔ̃' : 'ɛ̃';
  const next = nextLetters.slice(0, 2);
  if (!next) {
    // Word-final ę is usually plain [ɛ]; final ą keeps nasality.
    return letter === 'ą' ? [nasal] : [base];
  }
  if (/^(p|b)/.test(next)) return [base, 'm'];
  if (/^(t|d|c|dz|cz|dż)/.test(next) && !/^(ci|dzi)/.test(next)) return [base, 'n'];
  if (/^(k|g)/.test(next)) return [base, 'ŋ'];
  if (/^(ci|dzi|ć|dź)/.test(next)) return [base, 'ɲ'];
  if (/^(f|w|s|z|sz|ż|ś|ź|ch|h|rz)/.test(next)) return [nasal];
  if (/^(l|ł)/.test(next)) return [base];
  return [nasal];
}

// Convert one Polish word (letters only, lower-case) to phoneme symbols.
export function wordToPhonemesPl(word) {
  const w = String(word).toLowerCase();
  if (PL_EXCEPTIONS[w]) return [...PL_EXCEPTIONS[w]];
  const out = [];
  let i = 0;
  while (i < w.length) {
    const rest = w.slice(i);
    const ch = w[i];
    const next = w[i + 1];
    const afterNext = w[i + 2];

    // dz + i + vowel -> dʑ (dziecko pattern handled by exception,
    // but productive forms like "działo" need the rule).
    if (rest.startsWith('dzi') && isVowelLetter(afterNext)) {
      out.push('dʑ');
      i += 2; // consume d,z; the i is palatalisation marker
      continue;
    }
    // Palatal C + i + vowel: cia, sia, zia, nia.
    if (PL_PALATAL_BEFORE_VOWEL[ch] && next === 'i' && isVowelLetter(afterNext)) {
      out.push(PL_PALATAL_BEFORE_VOWEL[ch]);
      i += 2;
      continue;
    }
    // Digraphs.
    const digraph = rest.slice(0, 2);
    if (PL_DIGRAPHS[digraph]) {
      // "rz" after a voiceless obstruent devoices to [ʃ]: trzeba, przy.
      if (digraph === 'rz' && out.length > 0
        && isObstruent(out[out.length - 1]) && !isVoiced(out[out.length - 1])) {
        out.push('ʃ');
      } else {
        out.push(...PL_DIGRAPHS[digraph]);
      }
      i += 2;
      continue;
    }
    // Nasal vowels with contextual assimilation.
    if (ch === 'ą' || ch === 'ę') {
      out.push(...nasalVowelPhonemes(ch, w.slice(i + 1)));
      i += 1;
      continue;
    }
    // i after a consonant before a vowel is a glide/palataliser:
    // "pies" -> p j ɛ s, "miasto" -> m j a s t ɔ.
    if (ch === 'i' && out.length > 0 && isVowelLetter(next)
      && !['ɕ', 'ʑ', 'tɕ', 'dʑ', 'ɲ', 'j'].includes(out[out.length - 1])) {
      out.push('j');
      i += 1;
      continue;
    }
    // Foreign letters.
    if (ch === 'x') { out.push('k', 's'); i += 1; continue; }
    if (ch === 'q') { out.push('k'); i += 1; continue; }
    if (ch === 'v') { out.push('v'); i += 1; continue; }
    if (ch === 'é' || ch === 'è') { out.push('ɛ'); i += 1; continue; }
    if (ch === 'ü') { out.push('i'); i += 1; continue; }
    if (ch === 'ö') { out.push('ɛ'); i += 1; continue; }
    if (ch === 'ä') { out.push('ɛ'); i += 1; continue; }

    const phoneme = PL_LETTER_PHONEMES[ch];
    if (phoneme) {
      // Doubled consonant letters are usually a single long sound;
      // keep one token (duration model lengthens via grapheme info).
      out.push(phoneme);
      i += 1;
      continue;
    }
    // Unknown character: skip it rather than crash synthesis.
    i += 1;
  }
  return applyPolishPhonology(out);
}

// Post-lexical Polish phonology: regressive voicing assimilation in
// obstruent clusters and word-final devoicing.
export function applyPolishPhonology(phonemes) {
  const out = [...phonemes];
  for (let i = 0; i < out.length - 1; i++) {
    const cur = out[i];
    const next = out[i + 1];
    if (isObstruent(cur) && isObstruent(next)) {
      if (!isVoiced(next) && isVoiced(cur)) out[i] = devoice(cur);
      // /v/ and /ʒ/ from rz do not voice a preceding obstruent in
      // standard Polish, so only voice before true voiced obstruents
      // other than v/z-like sonorant-behaving ones handled above.
      else if (isVoiced(next) && !isVoiced(cur) && next !== 'v') {
        const voicedPair = { p: 'b', t: 'd', k: 'g', f: 'v', s: 'z', 'ʃ': 'ʒ', 'ɕ': 'ʑ', ts: 'dz', 'tʃ': 'dʒ', 'tɕ': 'dʑ' };
        if (voicedPair[cur]) out[i] = voicedPair[cur];
      }
    }
  }
  // Final devoicing: chleb -> [xlɛp], paw -> [paf].
  if (out.length > 0) {
    const last = out[out.length - 1];
    if (isObstruent(last) && isVoiced(last)) out[out.length - 1] = devoice(last);
    // A final voiced obstruent before a final sonorant also devoices
    // in clusters like "wiatr" is fine, but "dobr-" stems keep voicing;
    // only the absolute-final rule above is applied.
  }
  return out;
}

// Syllable count estimate = vowel nuclei (nasal vowels count once).
export function countSyllablesPl(phonemes) {
  let count = 0;
  for (const p of phonemes) {
    if (['a', 'ɛ', 'e', 'i', 'ɔ', 'o', 'u', 'ɨ', 'ɔ̃', 'ɛ̃'].includes(p)) count++;
  }
  return Math.max(1, count);
}

// Polish stress is penultimate by default; a few words are antepenultimate.
export const PL_ANTEPENULTIMATE = new Set([
  'muzyka', 'fizyka', 'matematyka', 'gramatyka', 'polityka',
  'uniwersytet', 'okolica', 'tajemnica', 'ulica',
]);

export function stressSyllablePl(word, phonemes) {
  const syllables = countSyllablesPl(phonemes);
  if (syllables <= 1) return 0;
  if (PL_ANTEPENULTIMATE.has(String(word).toLowerCase()) && syllables >= 3) {
    return syllables - 3;
  }
  return syllables - 2;
}
