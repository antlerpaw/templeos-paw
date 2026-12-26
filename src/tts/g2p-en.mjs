// English grapheme-to-phoneme conversion (rule-based subset).
// Exception dictionary first, then suffix rules, vowel teams,
// magic-e, soft c/g, r-controlled vowels and letter fallbacks.
import { isVoiced } from './phonemes.mjs';

export const EN_VOWEL_LETTERS = new Set([...'aeiouy']);

// Common words whose spelling is not predictable from the rules.
export const EN_EXCEPTIONS = Object.freeze({
  the: ['ð', 'ə'], of: ['ʌ', 'v'], to: ['t', 'u'], and: ['æ', 'n', 'd'],
  a: ['ə'], in: ['ɪ', 'n'], is: ['ɪ', 'z'], you: ['j', 'u'],
  that: ['ð', 'æ', 't'], it: ['ɪ', 't'], he: ['h', 'i'], was: ['w', 'ʌ', 'z'],
  for: ['f', 'ɔ', 'ɹ'], on: ['ɑ', 'n'], are: ['ɑ', 'ɹ'], with: ['w', 'ɪ', 'ð'],
  as: ['æ', 'z'], i: ['aɪ'], his: ['h', 'ɪ', 'z'], they: ['ð', 'eɪ'],
  be: ['b', 'i'], at: ['æ', 't'], one: ['w', 'ʌ', 'n'], have: ['h', 'æ', 'v'],
  this: ['ð', 'ɪ', 's'], from: ['f', 'ɹ', 'ʌ', 'm'], or: ['ɔ', 'ɹ'],
  had: ['h', 'æ', 'd'], by: ['b', 'aɪ'], word: ['w', 'ɚ', 'd'],
  but: ['b', 'ʌ', 't'], what: ['w', 'ʌ', 't'], some: ['s', 'ʌ', 'm'],
  we: ['w', 'i'], can: ['k', 'æ', 'n'], out: ['aʊ', 't'], other: ['ʌ', 'ð', 'ɚ'],
  were: ['w', 'ɚ'], all: ['ɔ', 'l'], there: ['ð', 'ɛ', 'ɹ'], when: ['w', 'ɛ', 'n'],
  up: ['ʌ', 'p'], use: ['j', 'u', 'z'], your: ['j', 'ɔ', 'ɹ'], how: ['h', 'aʊ'],
  said: ['s', 'ɛ', 'd'], an: ['æ', 'n'], each: ['i', 'tʃ'], she: ['ʃ', 'i'],
  which: ['w', 'ɪ', 'tʃ'], their: ['ð', 'ɛ', 'ɹ'], if: ['ɪ', 'f'],
  will: ['w', 'ɪ', 'l'], way: ['w', 'eɪ'], about: ['ə', 'b', 'aʊ', 't'],
  many: ['m', 'ɛ', 'n', 'i'], then: ['ð', 'ɛ', 'n'], them: ['ð', 'ɛ', 'm'],
  would: ['w', 'ʊ', 'd'], write: ['ɹ', 'aɪ', 't'], like: ['l', 'aɪ', 'k'],
  so: ['s', 'oʊ'], these: ['ð', 'i', 'z'], her: ['h', 'ɚ'], long: ['l', 'ɔ', 'ŋ'],
  make: ['m', 'eɪ', 'k'], thing: ['θ', 'ɪ', 'ŋ'], see: ['s', 'i'],
  him: ['h', 'ɪ', 'm'], two: ['t', 'u'], more: ['m', 'ɔ', 'ɹ'],
  day: ['d', 'eɪ'], could: ['k', 'ʊ', 'd'], go: ['g', 'oʊ'],
  come: ['k', 'ʌ', 'm'], did: ['d', 'ɪ', 'd'], number: ['n', 'ʌ', 'm', 'b', 'ɚ'],
  sound: ['s', 'aʊ', 'n', 'd'], no: ['n', 'oʊ'], most: ['m', 'oʊ', 's', 't'],
  people: ['p', 'i', 'p', 'ə', 'l'], my: ['m', 'aɪ'], over: ['oʊ', 'v', 'ɚ'],
  know: ['n', 'oʊ'], water: ['w', 'ɔ', 't', 'ɚ'], than: ['ð', 'æ', 'n'],
  call: ['k', 'ɔ', 'l'], first: ['f', 'ɚ', 's', 't'], who: ['h', 'u'],
  may: ['m', 'eɪ'], down: ['d', 'aʊ', 'n'], side: ['s', 'aɪ', 'd'],
  been: ['b', 'ɪ', 'n'], now: ['n', 'aʊ'], find: ['f', 'aɪ', 'n', 'd'],
  any: ['ɛ', 'n', 'i'], new: ['n', 'u'], work: ['w', 'ɚ', 'k'],
  part: ['p', 'ɑ', 'ɹ', 't'], take: ['t', 'eɪ', 'k'], get: ['g', 'ɛ', 't'],
  place: ['p', 'l', 'eɪ', 's'], made: ['m', 'eɪ', 'd'], live: ['l', 'ɪ', 'v'],
  where: ['w', 'ɛ', 'ɹ'], after: ['æ', 'f', 't', 'ɚ'], back: ['b', 'æ', 'k'],
  little: ['l', 'ɪ', 't', 'ə', 'l'], only: ['oʊ', 'n', 'l', 'i'],
  round: ['ɹ', 'aʊ', 'n', 'd'], man: ['m', 'æ', 'n'], year: ['j', 'ɪ', 'ɹ'],
  came: ['k', 'eɪ', 'm'], show: ['ʃ', 'oʊ'], every: ['ɛ', 'v', 'ɹ', 'i'],
  good: ['g', 'ʊ', 'd'], me: ['m', 'i'], give: ['g', 'ɪ', 'v'],
  our: ['aʊ', 'ɚ'], under: ['ʌ', 'n', 'd', 'ɚ'], name: ['n', 'eɪ', 'm'],
  very: ['v', 'ɛ', 'ɹ', 'i'], through: ['θ', 'ɹ', 'u'], just: ['dʒ', 'ʌ', 's', 't'],
  form: ['f', 'ɔ', 'ɹ', 'm'], sentence: ['s', 'ɛ', 'n', 't', 'ə', 'n', 's'],
  great: ['g', 'ɹ', 'eɪ', 't'], think: ['θ', 'ɪ', 'ŋ', 'k'], say: ['s', 'eɪ'],
  help: ['h', 'ɛ', 'l', 'p'], low: ['l', 'oʊ'], line: ['l', 'aɪ', 'n'],
  differ: ['d', 'ɪ', 'f', 'ɚ'], turn: ['t', 'ɚ', 'n'], cause: ['k', 'ɔ', 'z'],
  much: ['m', 'ʌ', 'tʃ'], mean: ['m', 'i', 'n'], before: ['b', 'ɪ', 'f', 'ɔ', 'ɹ'],
  move: ['m', 'u', 'v'], right: ['ɹ', 'aɪ', 't'], boy: ['b', 'ɔɪ'],
  old: ['oʊ', 'l', 'd'], too: ['t', 'u'], same: ['s', 'eɪ', 'm'],
  tell: ['t', 'ɛ', 'l'], does: ['d', 'ʌ', 'z'], set: ['s', 'ɛ', 't'],
  three: ['θ', 'ɹ', 'i'], want: ['w', 'ɑ', 'n', 't'], air: ['ɛ', 'ɹ'],
  well: ['w', 'ɛ', 'l'], also: ['ɔ', 'l', 's', 'oʊ'], play: ['p', 'l', 'eɪ'],
  small: ['s', 'm', 'ɔ', 'l'], end: ['ɛ', 'n', 'd'], put: ['p', 'ʊ', 't'],
  home: ['h', 'oʊ', 'm'], read: ['ɹ', 'i', 'd'], hand: ['h', 'æ', 'n', 'd'],
  large: ['l', 'ɑ', 'ɹ', 'dʒ'], spell: ['s', 'p', 'ɛ', 'l'], add: ['æ', 'd'],
  even: ['i', 'v', 'ə', 'n'], land: ['l', 'æ', 'n', 'd'], here: ['h', 'ɪ', 'ɹ'],
  must: ['m', 'ʌ', 's', 't'], big: ['b', 'ɪ', 'g'], high: ['h', 'aɪ'],
  such: ['s', 'ʌ', 'tʃ'], follow: ['f', 'ɑ', 'l', 'oʊ'], act: ['æ', 'k', 't'],
  why: ['w', 'aɪ'], ask: ['æ', 's', 'k'], men: ['m', 'ɛ', 'n'],
  change: ['tʃ', 'eɪ', 'n', 'dʒ'], went: ['w', 'ɛ', 'n', 't'],
  light: ['l', 'aɪ', 't'], kind: ['k', 'aɪ', 'n', 'd'], off: ['ɔ', 'f'],
  need: ['n', 'i', 'd'], house: ['h', 'aʊ', 's'], picture: ['p', 'ɪ', 'k', 'tʃ', 'ɚ'],
  try: ['t', 'ɹ', 'aɪ'], us: ['ʌ', 's'], again: ['ə', 'g', 'ɛ', 'n'],
  animal: ['æ', 'n', 'ə', 'm', 'ə', 'l'], point: ['p', 'ɔɪ', 'n', 't'],
  mother: ['m', 'ʌ', 'ð', 'ɚ'], world: ['w', 'ɚ', 'l', 'd'],
  near: ['n', 'ɪ', 'ɹ'], build: ['b', 'ɪ', 'l', 'd'], self: ['s', 'ɛ', 'l', 'f'],
  earth: ['ɚ', 'θ'], father: ['f', 'ɑ', 'ð', 'ɚ'], head: ['h', 'ɛ', 'd'],
  stand: ['s', 't', 'æ', 'n', 'd'], own: ['oʊ', 'n'], page: ['p', 'eɪ', 'dʒ'],
  should: ['ʃ', 'ʊ', 'd'], country: ['k', 'ʌ', 'n', 't', 'ɹ', 'i'],
  found: ['f', 'aʊ', 'n', 'd'], answer: ['æ', 'n', 's', 'ɚ'],
  school: ['s', 'k', 'u', 'l'], grow: ['g', 'ɹ', 'oʊ'], study: ['s', 't', 'ʌ', 'd', 'i'],
  still: ['s', 't', 'ɪ', 'l'], learn: ['l', 'ɚ', 'n'], plant: ['p', 'l', 'æ', 'n', 't'],
  cover: ['k', 'ʌ', 'v', 'ɚ'], food: ['f', 'u', 'd'], sun: ['s', 'ʌ', 'n'],
  four: ['f', 'ɔ', 'ɹ'], between: ['b', 'ɪ', 't', 'w', 'i', 'n'],
  state: ['s', 't', 'eɪ', 't'], keep: ['k', 'i', 'p'], eye: ['aɪ'],
  never: ['n', 'ɛ', 'v', 'ɚ'], last: ['l', 'æ', 's', 't'], let: ['l', 'ɛ', 't'],
  thought: ['θ', 'ɔ', 't'], city: ['s', 'ɪ', 't', 'i'], tree: ['t', 'ɹ', 'i'],
  cross: ['k', 'ɹ', 'ɔ', 's'], farm: ['f', 'ɑ', 'ɹ', 'm'], hard: ['h', 'ɑ', 'ɹ', 'd'],
  start: ['s', 't', 'ɑ', 'ɹ', 't'], might: ['m', 'aɪ', 't'],
  story: ['s', 't', 'ɔ', 'ɹ', 'i'], saw: ['s', 'ɔ'], far: ['f', 'ɑ', 'ɹ'],
  sea: ['s', 'i'], draw: ['d', 'ɹ', 'ɔ'], left: ['l', 'ɛ', 'f', 't'],
  late: ['l', 'eɪ', 't'], run: ['ɹ', 'ʌ', 'n'], while: ['w', 'aɪ', 'l'],
  press: ['p', 'ɹ', 'ɛ', 's'], close: ['k', 'l', 'oʊ', 'z'],
  night: ['n', 'aɪ', 't'], real: ['ɹ', 'i', 'ə', 'l'], life: ['l', 'aɪ', 'f'],
  few: ['f', 'j', 'u'], north: ['n', 'ɔ', 'ɹ', 'θ'], open: ['oʊ', 'p', 'ə', 'n'],
  seem: ['s', 'i', 'm'], together: ['t', 'ə', 'g', 'ɛ', 'ð', 'ɚ'],
  next: ['n', 'ɛ', 'k', 's', 't'], white: ['w', 'aɪ', 't'],
  children: ['tʃ', 'ɪ', 'l', 'd', 'ɹ', 'ə', 'n'], begin: ['b', 'ɪ', 'g', 'ɪ', 'n'],
  got: ['g', 'ɑ', 't'], walk: ['w', 'ɔ', 'k'], example: ['ɪ', 'g', 'z', 'æ', 'm', 'p', 'ə', 'l'],
  ease: ['i', 'z'], paper: ['p', 'eɪ', 'p', 'ɚ'], group: ['g', 'ɹ', 'u', 'p'],
  always: ['ɔ', 'l', 'w', 'eɪ', 'z'], music: ['m', 'j', 'u', 'z', 'ɪ', 'k'],
  those: ['ð', 'oʊ', 'z'], both: ['b', 'oʊ', 'θ'], mark: ['m', 'ɑ', 'ɹ', 'k'],
  often: ['ɔ', 'f', 'ə', 'n'], letter: ['l', 'ɛ', 't', 'ɚ'],
  until: ['ə', 'n', 't', 'ɪ', 'l'], mile: ['m', 'aɪ', 'l'],
  river: ['ɹ', 'ɪ', 'v', 'ɚ'], car: ['k', 'ɑ', 'ɹ'], feet: ['f', 'i', 't'],
  care: ['k', 'ɛ', 'ɹ'], second: ['s', 'ɛ', 'k', 'ə', 'n', 'd'],
  book: ['b', 'ʊ', 'k'], carry: ['k', 'æ', 'ɹ', 'i'], took: ['t', 'ʊ', 'k'],
  science: ['s', 'aɪ', 'ə', 'n', 's'], eat: ['i', 't'], room: ['ɹ', 'u', 'm'],
  friend: ['f', 'ɹ', 'ɛ', 'n', 'd'], began: ['b', 'ɪ', 'g', 'æ', 'n'],
  idea: ['aɪ', 'd', 'i', 'ə'], fish: ['f', 'ɪ', 'ʃ'], mountain: ['m', 'aʊ', 'n', 't', 'ə', 'n'],
  stop: ['s', 't', 'ɑ', 'p'], once: ['w', 'ʌ', 'n', 's'], base: ['b', 'eɪ', 's'],
  hear: ['h', 'ɪ', 'ɹ'], horse: ['h', 'ɔ', 'ɹ', 's'], cut: ['k', 'ʌ', 't'],
  sure: ['ʃ', 'ʊ', 'ɹ'], watch: ['w', 'ɑ', 'tʃ'], color: ['k', 'ʌ', 'l', 'ɚ'],
  face: ['f', 'eɪ', 's'], wood: ['w', 'ʊ', 'd'], main: ['m', 'eɪ', 'n'],
  enough: ['ɪ', 'n', 'ʌ', 'f'], plain: ['p', 'l', 'eɪ', 'n'],
  girl: ['g', 'ɚ', 'l'], usual: ['j', 'u', 'ʒ', 'ə', 'w', 'ə', 'l'],
  young: ['j', 'ʌ', 'ŋ'], ready: ['ɹ', 'ɛ', 'd', 'i'], above: ['ə', 'b', 'ʌ', 'v'],
  ever: ['ɛ', 'v', 'ɚ'], red: ['ɹ', 'ɛ', 'd'], list: ['l', 'ɪ', 's', 't'],
  though: ['ð', 'oʊ'], feel: ['f', 'i', 'l'], talk: ['t', 'ɔ', 'k'],
  bird: ['b', 'ɚ', 'd'], soon: ['s', 'u', 'n'], body: ['b', 'ɑ', 'd', 'i'],
  dog: ['d', 'ɔ', 'g'], family: ['f', 'æ', 'm', 'ə', 'l', 'i'],
  direct: ['d', 'ə', 'ɹ', 'ɛ', 'k', 't'], pose: ['p', 'oʊ', 'z'],
  leave: ['l', 'i', 'v'], song: ['s', 'ɔ', 'ŋ'], measure: ['m', 'ɛ', 'ʒ', 'ɚ'],
  door: ['d', 'ɔ', 'ɹ'], product: ['p', 'ɹ', 'ɑ', 'd', 'ə', 'k', 't'],
  black: ['b', 'l', 'æ', 'k'], short: ['ʃ', 'ɔ', 'ɹ', 't'],
  numeral: ['n', 'u', 'm', 'ə', 'ɹ', 'ə', 'l'], class: ['k', 'l', 'æ', 's'],
  wind: ['w', 'ɪ', 'n', 'd'], question: ['k', 'w', 'ɛ', 's', 'tʃ', 'ə', 'n'],
  happen: ['h', 'æ', 'p', 'ə', 'n'], complete: ['k', 'ə', 'm', 'p', 'l', 'i', 't'],
  ship: ['ʃ', 'ɪ', 'p'], area: ['ɛ', 'ɹ', 'i', 'ə'], half: ['h', 'æ', 'f'],
  rock: ['ɹ', 'ɑ', 'k'], order: ['ɔ', 'ɹ', 'd', 'ɚ'], fire: ['f', 'aɪ', 'ɚ'],
  south: ['s', 'aʊ', 'θ'], problem: ['p', 'ɹ', 'ɑ', 'b', 'l', 'ə', 'm'],
  piece: ['p', 'i', 's'], told: ['t', 'oʊ', 'l', 'd'], knew: ['n', 'u'],
  pass: ['p', 'æ', 's'], since: ['s', 'ɪ', 'n', 's'], top: ['t', 'ɑ', 'p'],
  whole: ['h', 'oʊ', 'l'], king: ['k', 'ɪ', 'ŋ'], space: ['s', 'p', 'eɪ', 's'],
  heard: ['h', 'ɚ', 'd'], best: ['b', 'ɛ', 's', 't'], hour: ['aʊ', 'ɚ'],
  better: ['b', 'ɛ', 't', 'ɚ'], true: ['t', 'ɹ', 'u'], during: ['d', 'ʊ', 'ɹ', 'ɪ', 'ŋ'],
  hundred: ['h', 'ʌ', 'n', 'd', 'ɹ', 'ə', 'd'], five: ['f', 'aɪ', 'v'],
  remember: ['ɹ', 'ɪ', 'm', 'ɛ', 'm', 'b', 'ɚ'], step: ['s', 't', 'ɛ', 'p'],
  early: ['ɚ', 'l', 'i'], hold: ['h', 'oʊ', 'l', 'd'], west: ['w', 'ɛ', 's', 't'],
  ground: ['g', 'ɹ', 'aʊ', 'n', 'd'], interest: ['ɪ', 'n', 't', 'ɹ', 'ə', 's', 't'],
  reach: ['ɹ', 'i', 'tʃ'], fast: ['f', 'æ', 's', 't'], verb: ['v', 'ɚ', 'b'],
  sing: ['s', 'ɪ', 'ŋ'], listen: ['l', 'ɪ', 's', 'ə', 'n'], six: ['s', 'ɪ', 'k', 's'],
  table: ['t', 'eɪ', 'b', 'ə', 'l'], travel: ['t', 'ɹ', 'æ', 'v', 'ə', 'l'],
  less: ['l', 'ɛ', 's'], morning: ['m', 'ɔ', 'ɹ', 'n', 'ɪ', 'ŋ'],
  ten: ['t', 'ɛ', 'n'], simple: ['s', 'ɪ', 'm', 'p', 'ə', 'l'],
  several: ['s', 'ɛ', 'v', 'ɹ', 'ə', 'l'], vowel: ['v', 'aʊ', 'ə', 'l'],
  toward: ['t', 'ɔ', 'ɹ', 'd'], war: ['w', 'ɔ', 'ɹ'], lay: ['l', 'eɪ'],
  against: ['ə', 'g', 'ɛ', 'n', 's', 't'], pattern: ['p', 'æ', 't', 'ɚ', 'n'],
  slow: ['s', 'l', 'oʊ'], center: ['s', 'ɛ', 'n', 't', 'ɚ'],
  love: ['l', 'ʌ', 'v'], person: ['p', 'ɚ', 's', 'ə', 'n'],
  money: ['m', 'ʌ', 'n', 'i'], serve: ['s', 'ɚ', 'v'], appear: ['ə', 'p', 'ɪ', 'ɹ'],
  road: ['ɹ', 'oʊ', 'd'], map: ['m', 'æ', 'p'], rain: ['ɹ', 'eɪ', 'n'],
  rule: ['ɹ', 'u', 'l'], govern: ['g', 'ʌ', 'v', 'ɚ', 'n'],
  pull: ['p', 'ʊ', 'l'], cold: ['k', 'oʊ', 'l', 'd'], notice: ['n', 'oʊ', 't', 'ɪ', 's'],
  voice: ['v', 'ɔɪ', 's'], unit: ['j', 'u', 'n', 'ɪ', 't'],
  power: ['p', 'aʊ', 'ɚ'], town: ['t', 'aʊ', 'n'], fine: ['f', 'aɪ', 'n'],
  certain: ['s', 'ɚ', 't', 'ə', 'n'], fly: ['f', 'l', 'aɪ'],
  fall: ['f', 'ɔ', 'l'], lead: ['l', 'i', 'd'], cry: ['k', 'ɹ', 'aɪ'],
  dark: ['d', 'ɑ', 'ɹ', 'k'], machine: ['m', 'ə', 'ʃ', 'i', 'n'],
  note: ['n', 'oʊ', 't'], wait: ['w', 'eɪ', 't'], plan: ['p', 'l', 'æ', 'n'],
  figure: ['f', 'ɪ', 'g', 'j', 'ɚ'], star: ['s', 't', 'ɑ', 'ɹ'],
  box: ['b', 'ɑ', 'k', 's'], noun: ['n', 'aʊ', 'n'], field: ['f', 'i', 'l', 'd'],
  rest: ['ɹ', 'ɛ', 's', 't'], correct: ['k', 'ə', 'ɹ', 'ɛ', 'k', 't'],
  able: ['eɪ', 'b', 'ə', 'l'], pound: ['p', 'aʊ', 'n', 'd'],
  done: ['d', 'ʌ', 'n'], beauty: ['b', 'j', 'u', 't', 'i'],
  drive: ['d', 'ɹ', 'aɪ', 'v'], stood: ['s', 't', 'ʊ', 'd'],
  contain: ['k', 'ə', 'n', 't', 'eɪ', 'n'], front: ['f', 'ɹ', 'ʌ', 'n', 't'],
  teach: ['t', 'i', 'tʃ'], week: ['w', 'i', 'k'], final: ['f', 'aɪ', 'n', 'ə', 'l'],
  gave: ['g', 'eɪ', 'v'], green: ['g', 'ɹ', 'i', 'n'], oh: ['oʊ'],
  quick: ['k', 'w', 'ɪ', 'k'], develop: ['d', 'ɪ', 'v', 'ɛ', 'l', 'ə', 'p'],
  ocean: ['oʊ', 'ʃ', 'ə', 'n'], warm: ['w', 'ɔ', 'ɹ', 'm'],
  free: ['f', 'ɹ', 'i'], minute: ['m', 'ɪ', 'n', 'ɪ', 't'],
  strong: ['s', 't', 'ɹ', 'ɔ', 'ŋ'], special: ['s', 'p', 'ɛ', 'ʃ', 'ə', 'l'],
  mind: ['m', 'aɪ', 'n', 'd'], behind: ['b', 'ɪ', 'h', 'aɪ', 'n', 'd'],
  clear: ['k', 'l', 'ɪ', 'ɹ'], tail: ['t', 'eɪ', 'l'], produce: ['p', 'ɹ', 'ə', 'd', 'u', 's'],
  fact: ['f', 'æ', 'k', 't'], street: ['s', 't', 'ɹ', 'i', 't'],
  inch: ['ɪ', 'n', 'tʃ'], multiply: ['m', 'ʌ', 'l', 't', 'ə', 'p', 'l', 'aɪ'],
  nothing: ['n', 'ʌ', 'θ', 'ɪ', 'ŋ'], course: ['k', 'ɔ', 'ɹ', 's'],
  stay: ['s', 't', 'eɪ'], wheel: ['w', 'i', 'l'], full: ['f', 'ʊ', 'l'],
  force: ['f', 'ɔ', 'ɹ', 's'], blue: ['b', 'l', 'u'], object: ['ɑ', 'b', 'dʒ', 'ɛ', 'k', 't'],
  decide: ['d', 'ɪ', 's', 'aɪ', 'd'], surface: ['s', 'ɚ', 'f', 'ə', 's'],
  deep: ['d', 'i', 'p'], moon: ['m', 'u', 'n'], island: ['aɪ', 'l', 'ə', 'n', 'd'],
  foot: ['f', 'ʊ', 't'], system: ['s', 'ɪ', 's', 't', 'ə', 'm'],
  busy: ['b', 'ɪ', 'z', 'i'], test: ['t', 'ɛ', 's', 't'], record: ['ɹ', 'ɛ', 'k', 'ɚ', 'd'],
  boat: ['b', 'oʊ', 't'], common: ['k', 'ɑ', 'm', 'ə', 'n'],
  gold: ['g', 'oʊ', 'l', 'd'], possible: ['p', 'ɑ', 's', 'ə', 'b', 'ə', 'l'],
  plane: ['p', 'l', 'eɪ', 'n'], stead: ['s', 't', 'ɛ', 'd'], dry: ['d', 'ɹ', 'aɪ'],
  wonder: ['w', 'ʌ', 'n', 'd', 'ɚ'], laugh: ['l', 'æ', 'f'],
  thousand: ['θ', 'aʊ', 'z', 'ə', 'n', 'd'], ago: ['ə', 'g', 'oʊ'],
  ran: ['ɹ', 'æ', 'n'], check: ['tʃ', 'ɛ', 'k'], game: ['g', 'eɪ', 'm'],
  shape: ['ʃ', 'eɪ', 'p'], equate: ['ɪ', 'k', 'w', 'eɪ', 't'],
  hot: ['h', 'ɑ', 't'], miss: ['m', 'ɪ', 's'], brought: ['b', 'ɹ', 'ɔ', 't'],
  heat: ['h', 'i', 't'], snow: ['s', 'n', 'oʊ'], tire: ['t', 'aɪ', 'ɚ'],
  bring: ['b', 'ɹ', 'ɪ', 'ŋ'], yes: ['j', 'ɛ', 's'], distant: ['d', 'ɪ', 's', 't', 'ə', 'n', 't'],
  fill: ['f', 'ɪ', 'l'], east: ['i', 's', 't'], paint: ['p', 'eɪ', 'n', 't'],
  language: ['l', 'æ', 'ŋ', 'g', 'w', 'ɪ', 'dʒ'], among: ['ə', 'm', 'ʌ', 'ŋ'],
  grand: ['g', 'ɹ', 'æ', 'n', 'd'], ball: ['b', 'ɔ', 'l'], yet: ['j', 'ɛ', 't'],
  wave: ['w', 'eɪ', 'v'], drop: ['d', 'ɹ', 'ɑ', 'p'], heart: ['h', 'ɑ', 'ɹ', 't'],
  present: ['p', 'ɹ', 'ɛ', 'z', 'ə', 'n', 't'], heavy: ['h', 'ɛ', 'v', 'i'],
  dance: ['d', 'æ', 'n', 's'], engine: ['ɛ', 'n', 'dʒ', 'ɪ', 'n'],
  position: ['p', 'ə', 'z', 'ɪ', 'ʃ', 'ə', 'n'], arm: ['ɑ', 'ɹ', 'm'],
  wide: ['w', 'aɪ', 'd'], sail: ['s', 'eɪ', 'l'], material: ['m', 'ə', 't', 'ɪ', 'ɹ', 'i', 'ə', 'l'],
  size: ['s', 'aɪ', 'z'], vary: ['v', 'ɛ', 'ɹ', 'i'], settle: ['s', 'ɛ', 't', 'ə', 'l'],
  speak: ['s', 'p', 'i', 'k'], weight: ['w', 'eɪ', 't'], general: ['dʒ', 'ɛ', 'n', 'ɹ', 'ə', 'l'],
  ice: ['aɪ', 's'], matter: ['m', 'æ', 't', 'ɚ'], circle: ['s', 'ɚ', 'k', 'ə', 'l'],
  pair: ['p', 'ɛ', 'ɹ'], include: ['ɪ', 'n', 'k', 'l', 'u', 'd'],
  divide: ['d', 'ɪ', 'v', 'aɪ', 'd'], syllable: ['s', 'ɪ', 'l', 'ə', 'b', 'ə', 'l'],
  felt: ['f', 'ɛ', 'l', 't'], perhaps: ['p', 'ɚ', 'h', 'æ', 'p', 's'],
  pick: ['p', 'ɪ', 'k'], sudden: ['s', 'ʌ', 'd', 'ə', 'n'],
  count: ['k', 'aʊ', 'n', 't'], square: ['s', 'k', 'w', 'ɛ', 'ɹ'],
  reason: ['ɹ', 'i', 'z', 'ə', 'n'], length: ['l', 'ɛ', 'ŋ', 'θ'],
  represent: ['ɹ', 'ɛ', 'p', 'ɹ', 'ɪ', 'z', 'ɛ', 'n', 't'],
  art: ['ɑ', 'ɹ', 't'], subject: ['s', 'ʌ', 'b', 'dʒ', 'ɛ', 'k', 't'],
  region: ['ɹ', 'i', 'dʒ', 'ə', 'n'], energy: ['ɛ', 'n', 'ɚ', 'dʒ', 'i'],
  hunt: ['h', 'ʌ', 'n', 't'], probable: ['p', 'ɹ', 'ɑ', 'b', 'ə', 'b', 'ə', 'l'],
  bed: ['b', 'ɛ', 'd'], brother: ['b', 'ɹ', 'ʌ', 'ð', 'ɚ'],
  egg: ['ɛ', 'g'], ride: ['ɹ', 'aɪ', 'd'], cell: ['s', 'ɛ', 'l'],
  believe: ['b', 'ɪ', 'l', 'i', 'v'], fraction: ['f', 'ɹ', 'æ', 'k', 'ʃ', 'ə', 'n'],
  forest: ['f', 'ɔ', 'ɹ', 'ə', 's', 't'], sit: ['s', 'ɪ', 't'],
  race: ['ɹ', 'eɪ', 's'], window: ['w', 'ɪ', 'n', 'd', 'oʊ'],
  store: ['s', 't', 'ɔ', 'ɹ'], summer: ['s', 'ʌ', 'm', 'ɚ'],
  train: ['t', 'ɹ', 'eɪ', 'n'], sleep: ['s', 'l', 'i', 'p'],
  prove: ['p', 'ɹ', 'u', 'v'], lone: ['l', 'oʊ', 'n'], leg: ['l', 'ɛ', 'g'],
  exercise: ['ɛ', 'k', 's', 'ɚ', 's', 'aɪ', 'z'], wall: ['w', 'ɔ', 'l'],
  catch: ['k', 'æ', 'tʃ'], mount: ['m', 'aʊ', 'n', 't'],
  wish: ['w', 'ɪ', 'ʃ'], sky: ['s', 'k', 'aɪ'], board: ['b', 'ɔ', 'ɹ', 'd'],
  joy: ['dʒ', 'ɔɪ'], winter: ['w', 'ɪ', 'n', 't', 'ɚ'], sat: ['s', 'æ', 't'],
  written: ['ɹ', 'ɪ', 't', 'ə', 'n'], wild: ['w', 'aɪ', 'l', 'd'],
  instrument: ['ɪ', 'n', 's', 't', 'ɹ', 'ə', 'm', 'ə', 'n', 't'],
  kept: ['k', 'ɛ', 'p', 't'], glass: ['g', 'l', 'æ', 's'],
  grass: ['g', 'ɹ', 'æ', 's'], cow: ['k', 'aʊ'], job: ['dʒ', 'ɑ', 'b'],
  edge: ['ɛ', 'dʒ'], sign: ['s', 'aɪ', 'n'], visit: ['v', 'ɪ', 'z', 'ɪ', 't'],
  past: ['p', 'æ', 's', 't'], soft: ['s', 'ɔ', 'f', 't'], fun: ['f', 'ʌ', 'n'],
  bright: ['b', 'ɹ', 'aɪ', 't'], gas: ['g', 'æ', 's'], weather: ['w', 'ɛ', 'ð', 'ɚ'],
  month: ['m', 'ʌ', 'n', 'θ'], million: ['m', 'ɪ', 'l', 'j', 'ə', 'n'],
  bear: ['b', 'ɛ', 'ɹ'], finish: ['f', 'ɪ', 'n', 'ɪ', 'ʃ'],
  happy: ['h', 'æ', 'p', 'i'], hope: ['h', 'oʊ', 'p'], flower: ['f', 'l', 'aʊ', 'ɚ'],
  clothe: ['k', 'l', 'oʊ', 'ð'], strange: ['s', 't', 'ɹ', 'eɪ', 'n', 'dʒ'],
  gone: ['g', 'ɔ', 'n'], jump: ['dʒ', 'ʌ', 'm', 'p'], baby: ['b', 'eɪ', 'b', 'i'],
  eight: ['eɪ', 't'], village: ['v', 'ɪ', 'l', 'ɪ', 'dʒ'],
  meet: ['m', 'i', 't'], root: ['ɹ', 'u', 't'], buy: ['b', 'aɪ'],
  raise: ['ɹ', 'eɪ', 'z'], solve: ['s', 'ɑ', 'l', 'v'],
  metal: ['m', 'ɛ', 't', 'ə', 'l'], whether: ['w', 'ɛ', 'ð', 'ɚ'],
  push: ['p', 'ʊ', 'ʃ'], seven: ['s', 'ɛ', 'v', 'ə', 'n'],
  paragraph: ['p', 'æ', 'ɹ', 'ə', 'g', 'ɹ', 'æ', 'f'],
  third: ['θ', 'ɚ', 'd'], shall: ['ʃ', 'æ', 'l'], held: ['h', 'ɛ', 'l', 'd'],
  hair: ['h', 'ɛ', 'ɹ'], describe: ['d', 'ɪ', 's', 'k', 'ɹ', 'aɪ', 'b'],
  cook: ['k', 'ʊ', 'k'], floor: ['f', 'l', 'ɔ', 'ɹ'],
  either: ['i', 'ð', 'ɚ'], result: ['ɹ', 'ɪ', 'z', 'ʌ', 'l', 't'],
  burn: ['b', 'ɚ', 'n'], hill: ['h', 'ɪ', 'l'], safe: ['s', 'eɪ', 'f'],
  cat: ['k', 'æ', 't'], century: ['s', 'ɛ', 'n', 'tʃ', 'ɚ', 'i'],
  consider: ['k', 'ə', 'n', 's', 'ɪ', 'd', 'ɚ'], type: ['t', 'aɪ', 'p'],
  law: ['l', 'ɔ'], bit: ['b', 'ɪ', 't'], coast: ['k', 'oʊ', 's', 't'],
  copy: ['k', 'ɑ', 'p', 'i'], phrase: ['f', 'ɹ', 'eɪ', 'z'],
  silent: ['s', 'aɪ', 'l', 'ə', 'n', 't'], tall: ['t', 'ɔ', 'l'],
  sand: ['s', 'æ', 'n', 'd'], soil: ['s', 'ɔɪ', 'l'], roll: ['ɹ', 'oʊ', 'l'],
  temperature: ['t', 'ɛ', 'm', 'p', 'ɹ', 'ə', 'tʃ', 'ɚ'],
  finger: ['f', 'ɪ', 'ŋ', 'g', 'ɚ'], industry: ['ɪ', 'n', 'd', 'ə', 's', 't', 'ɹ', 'i'],
  value: ['v', 'æ', 'l', 'j', 'u'], fight: ['f', 'aɪ', 't'],
  lie: ['l', 'aɪ'], beat: ['b', 'i', 't'], excite: ['ɪ', 'k', 's', 'aɪ', 't'],
  natural: ['n', 'æ', 'tʃ', 'ɹ', 'ə', 'l'], view: ['v', 'j', 'u'],
  sense: ['s', 'ɛ', 'n', 's'], ear: ['ɪ', 'ɹ'], else: ['ɛ', 'l', 's'],
  quite: ['k', 'w', 'aɪ', 't'], broke: ['b', 'ɹ', 'oʊ', 'k'],
  case: ['k', 'eɪ', 's'], middle: ['m', 'ɪ', 'd', 'ə', 'l'],
  kill: ['k', 'ɪ', 'l'], son: ['s', 'ʌ', 'n'], lake: ['l', 'eɪ', 'k'],
  moment: ['m', 'oʊ', 'm', 'ə', 'n', 't'], scale: ['s', 'k', 'eɪ', 'l'],
  loud: ['l', 'aʊ', 'd'], spring: ['s', 'p', 'ɹ', 'ɪ', 'ŋ'],
  observe: ['ə', 'b', 'z', 'ɚ', 'v'], child: ['tʃ', 'aɪ', 'l', 'd'],
  straight: ['s', 't', 'ɹ', 'eɪ', 't'], consonant: ['k', 'ɑ', 'n', 's', 'ə', 'n', 'ə', 'n', 't'],
  nation: ['n', 'eɪ', 'ʃ', 'ə', 'n'], dictionary: ['d', 'ɪ', 'k', 'ʃ', 'ə', 'n', 'ɛ', 'ɹ', 'i'],
  milk: ['m', 'ɪ', 'l', 'k'], speed: ['s', 'p', 'i', 'd'],
  method: ['m', 'ɛ', 'θ', 'ə', 'd'], organ: ['ɔ', 'ɹ', 'g', 'ə', 'n'],
  pay: ['p', 'eɪ'], age: ['eɪ', 'dʒ'], section: ['s', 'ɛ', 'k', 'ʃ', 'ə', 'n'],
  dress: ['d', 'ɹ', 'ɛ', 's'], cloud: ['k', 'l', 'aʊ', 'd'],
  surprise: ['s', 'ɚ', 'p', 'ɹ', 'aɪ', 'z'], quiet: ['k', 'w', 'aɪ', 'ə', 't'],
  stone: ['s', 't', 'oʊ', 'n'], tiny: ['t', 'aɪ', 'n', 'i'],
  climb: ['k', 'l', 'aɪ', 'm'], cool: ['k', 'u', 'l'], design: ['d', 'ɪ', 'z', 'aɪ', 'n'],
  poor: ['p', 'ʊ', 'ɹ'], lot: ['l', 'ɑ', 't'], experiment: ['ɪ', 'k', 's', 'p', 'ɛ', 'ɹ', 'ə', 'm', 'ə', 'n', 't'],
  bottom: ['b', 'ɑ', 't', 'ə', 'm'], key: ['k', 'i'], iron: ['aɪ', 'ɚ', 'n'],
  single: ['s', 'ɪ', 'ŋ', 'g', 'ə', 'l'], stick: ['s', 't', 'ɪ', 'k'],
  flat: ['f', 'l', 'æ', 't'], twenty: ['t', 'w', 'ɛ', 'n', 't', 'i'],
  skin: ['s', 'k', 'ɪ', 'n'], smile: ['s', 'm', 'aɪ', 'l'],
  crease: ['k', 'ɹ', 'i', 's'], hole: ['h', 'oʊ', 'l'], trade: ['t', 'ɹ', 'eɪ', 'd'],
  melody: ['m', 'ɛ', 'l', 'ə', 'd', 'i'], trip: ['t', 'ɹ', 'ɪ', 'p'],
  office: ['ɔ', 'f', 'ɪ', 's'], receive: ['ɹ', 'ɪ', 's', 'i', 'v'],
  row: ['ɹ', 'oʊ'], mouth: ['m', 'aʊ', 'θ'], exact: ['ɪ', 'g', 'z', 'æ', 'k', 't'],
  symbol: ['s', 'ɪ', 'm', 'b', 'ə', 'l'], die: ['d', 'aɪ'], least: ['l', 'i', 's', 't'],
  trouble: ['t', 'ɹ', 'ʌ', 'b', 'ə', 'l'], shout: ['ʃ', 'aʊ', 't'],
  except: ['ɪ', 'k', 's', 'ɛ', 'p', 't'], wrote: ['ɹ', 'oʊ', 't'],
  seed: ['s', 'i', 'd'], tone: ['t', 'oʊ', 'n'], join: ['dʒ', 'ɔɪ', 'n'],
  suggest: ['s', 'ə', 'dʒ', 'ɛ', 's', 't'], clean: ['k', 'l', 'i', 'n'],
  break: ['b', 'ɹ', 'eɪ', 'k'], lady: ['l', 'eɪ', 'd', 'i'],
  yard: ['j', 'ɑ', 'ɹ', 'd'], rise: ['ɹ', 'aɪ', 'z'], bad: ['b', 'æ', 'd'],
  blow: ['b', 'l', 'oʊ'], oil: ['ɔɪ', 'l'], blood: ['b', 'l', 'ʌ', 'd'],
  touch: ['t', 'ʌ', 'tʃ'], grew: ['g', 'ɹ', 'u'], cent: ['s', 'ɛ', 'n', 't'],
  mix: ['m', 'ɪ', 'k', 's'], team: ['t', 'i', 'm'], wire: ['w', 'aɪ', 'ɚ'],
  cost: ['k', 'ɔ', 's', 't'], lost: ['l', 'ɔ', 's', 't'], brown: ['b', 'ɹ', 'aʊ', 'n'],
  wear: ['w', 'ɛ', 'ɹ'], garden: ['g', 'ɑ', 'ɹ', 'd', 'ə', 'n'],
  equal: ['i', 'k', 'w', 'ə', 'l'], sent: ['s', 'ɛ', 'n', 't'],
  choose: ['tʃ', 'u', 'z'], fell: ['f', 'ɛ', 'l'], fit: ['f', 'ɪ', 't'],
  flow: ['f', 'l', 'oʊ'], fair: ['f', 'ɛ', 'ɹ'], bank: ['b', 'æ', 'ŋ', 'k'],
  collect: ['k', 'ə', 'l', 'ɛ', 'k', 't'], save: ['s', 'eɪ', 'v'],
  control: ['k', 'ə', 'n', 't', 'ɹ', 'oʊ', 'l'], decimal: ['d', 'ɛ', 's', 'ə', 'm', 'ə', 'l'],
  hello: ['h', 'ə', 'l', 'oʊ'],
  speech: ['s', 'p', 'i', 'tʃ'],
  temple: ['t', 'ɛ', 'm', 'p', 'ə', 'l'], osaka: ['oʊ', 's', 'ɑ', 'k', 'ə'],
  paw: ['p', 'ɔ'],
});

// Suffix rules applied before the letter scanner: [pattern, phonemes].
export const EN_SUFFIX_RULES = Object.freeze([
  [/tion$/, ['ʃ', 'ə', 'n']],
  [/sion$/, ['ʒ', 'ə', 'n']],
  [/cian$/, ['ʃ', 'ə', 'n']],
  [/ture$/, ['tʃ', 'ɚ']],
  [/sure$/, ['ʒ', 'ɚ']],
  [/ous$/, ['ə', 's']],
  [/ious$/, ['i', 'ə', 's']],
  [/eous$/, ['i', 'ə', 's']],
  [/ness$/, ['n', 'ə', 's']],
  [/ment$/, ['m', 'ə', 'n', 't']],
  [/able$/, ['ə', 'b', 'ə', 'l']],
  [/ible$/, ['ə', 'b', 'ə', 'l']],
  [/ful$/, ['f', 'ə', 'l']],
  [/less$/, ['l', 'ə', 's']],
  [/ing$/, ['ɪ', 'ŋ']],
  [/edly$/, ['ə', 'd', 'l', 'i']],
  [/ly$/, ['l', 'i']],
  [/er$/, ['ɚ']],
  [/est$/, ['ə', 's', 't']],
  [/ish$/, ['ɪ', 'ʃ']],
  [/age$/, ['ɪ', 'dʒ']],
  [/ice$/, ['ɪ', 's']],
  [/ive$/, ['ɪ', 'v']],
  [/ity$/, ['ə', 't', 'i']],
  [/ize$/, ['aɪ', 'z']],
  [/ise$/, ['aɪ', 'z']],
]);

// Multi-letter graphemes, longest first in the scanner.
export const EN_GRAPHEMES = Object.freeze({
  tch: ['tʃ'],
  dge: ['dʒ'],
  igh: ['aɪ'],
  eigh: ['eɪ'],
  augh: ['ɔ'],
  ough: ['ɔ'],
  sh: ['ʃ'],
  ch: ['tʃ'],
  th: ['θ'],
  ph: ['f'],
  wh: ['w'],
  ck: ['k'],
  ng: ['ŋ'],
  qu: ['k', 'w'],
  gh: [],
  kn: ['n'],
  wr: ['ɹ'],
  gn: ['n'],
  mb: ['m'],
  ea: ['i'],
  ee: ['i'],
  ei: ['eɪ'],
  ey: ['eɪ'],
  ai: ['eɪ'],
  ay: ['eɪ'],
  au: ['ɔ'],
  aw: ['ɔ'],
  oa: ['oʊ'],
  oe: ['oʊ'],
  oo: ['u'],
  ou: ['aʊ'],
  ow: ['aʊ'],
  oi: ['ɔɪ'],
  oy: ['ɔɪ'],
  ue: ['u'],
  ui: ['u'],
  ie: ['i'],
  er: ['ɚ'],
  ar: ['ɑ', 'ɹ'],
  or: ['ɔ', 'ɹ'],
  ir: ['ɚ'],
  ur: ['ɚ'],
  air: ['ɛ', 'ɹ'],
  ear: ['ɪ', 'ɹ'],
  eer: ['ɪ', 'ɹ'],
  are: ['ɛ', 'ɹ'],
  ere: ['ɪ', 'ɹ'],
  ire: ['aɪ', 'ɚ'],
  ore: ['ɔ', 'ɹ'],
  ure: ['j', 'ʊ', 'ɹ'],
});

const EN_SHORT_VOWELS = { a: 'æ', e: 'ɛ', i: 'ɪ', o: 'ɑ', u: 'ʌ' };
const EN_LONG_VOWELS = { a: 'eɪ', e: 'i', i: 'aɪ', o: 'oʊ', u: 'j' };
const EN_CONSONANTS = {
  b: 'b', d: 'd', f: 'f', h: 'h', j: 'dʒ', k: 'k', l: 'l',
  m: 'm', n: 'n', p: 'p', r: 'ɹ', t: 't', v: 'v', w: 'w',
  y: 'j', z: 'z',
};

function isVowelLetter(ch) {
  return ch !== undefined && 'aeiou'.includes(ch);
}

// Past-tense -ed: [t] after voiceless, [d] after voiced, [ɪd] after t/d.
function edPhonemes(stemPhonemes) {
  const last = stemPhonemes[stemPhonemes.length - 1];
  if (last === 't' || last === 'd') return ['ɪ', 'd'];
  if (last && !isVoiced(last)) return ['t'];
  return ['d'];
}

// Plural / third-person -s: [s], [z] or [ɪz] after sibilants.
function sPhonemes(stemPhonemes) {
  const last = stemPhonemes[stemPhonemes.length - 1];
  if (['s', 'z', 'ʃ', 'ʒ', 'tʃ', 'dʒ'].includes(last)) return ['ɪ', 'z'];
  if (last && !isVoiced(last)) return ['s'];
  return ['z'];
}

export function wordToPhonemesEn(word) {
  const w = String(word).toLowerCase().replace(/'s$/, '').replace(/'$/, '');
  if (EN_EXCEPTIONS[w]) return [...EN_EXCEPTIONS[w]];
  if (!w) return [];

  // Handle -ed / -es / -s inflection by recursing on the stem.
  if (w.length > 3 && w.endsWith('ied')) {
    return [...wordToPhonemesEn(`${w.slice(0, -3)}y`), 'd'];
  }
  if (w.length > 3 && w.endsWith('ed') && !EN_EXCEPTIONS[w]) {
    const stem = w.endsWith('eed') ? w.slice(0, -1) : w.slice(0, -2);
    const stemPhonemes = wordToPhonemesEn(stem);
    if (stemPhonemes.length > 0) return [...stemPhonemes, ...edPhonemes(stemPhonemes)];
  }
  if (w.length > 3 && w.endsWith('ies')) {
    return [...wordToPhonemesEn(`${w.slice(0, -3)}y`), 'z'];
  }
  if (w.length > 3 && w.endsWith('es') && /(s|x|z|ch|sh)es$/.test(w)) {
    const stemPhonemes = wordToPhonemesEn(w.slice(0, -2));
    return [...stemPhonemes, 'ɪ', 'z'];
  }
  if (w.length > 2 && w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us')) {
    const stemPhonemes = wordToPhonemesEn(w.slice(0, -1));
    if (stemPhonemes.length > 0) return [...stemPhonemes, ...sPhonemes(stemPhonemes)];
  }

  // Suffix rules: convert stem, append suffix phonemes.
  for (const [pattern, phonemes] of EN_SUFFIX_RULES) {
    const match = w.match(pattern);
    if (match && w.length - match[0].length >= 2) {
      const stem = w.slice(0, w.length - match[0].length);
      // -ing/-er on a stem that needs its silent e back is approximate.
      const stemPhonemes = wordToPhonemesEn(stem);
      if (stemPhonemes.length > 0) return [...stemPhonemes, ...phonemes];
    }
  }

  const out = [];
  let i = 0;
  while (i < w.length) {
    const rest = w.slice(i);
    const ch = w[i];
    const next = w[i + 1];

    // Longest grapheme match first (4, 3, then 2 letters).
    let matched = false;
    for (const len of [4, 3, 2]) {
      const gram = rest.slice(0, len);
      if (gram.length === len
        && Object.prototype.hasOwnProperty.call(EN_GRAPHEMES, gram)) {
        // "th" between vowels is usually voiced: mother, weather.
        if (gram === 'th' && i > 0 && isVowelLetter(w[i - 1])
          && isVowelLetter(w[i + 2])) {
          out.push('ð');
        } else if (gram === 'ow' && i + 2 === w.length) {
          out.push('oʊ');
        } else if (gram === 'ea' && ['bread', 'head', 'dead'].includes(w)) {
          out.push('ɛ');
        } else {
          out.push(...EN_GRAPHEMES[gram]);
        }
        i += len;
        matched = true;
        break;
      }
    }
    if (matched) continue;

    // Magic e: vowel + consonant + final e lengthens the vowel.
    if (EN_SHORT_VOWELS[ch] && next && !isVowelLetter(next)
      && w[i + 2] === 'e' && i + 3 === w.length) {
      if (ch === 'u') out.push('j', 'u');
      else out.push(EN_LONG_VOWELS[ch]);
      i += 1;
      continue;
    }
    // Final silent e.
    if (ch === 'e' && i === w.length - 1 && out.length > 0) {
      i += 1;
      continue;
    }
    // Soft c / g before e, i, y.
    if (ch === 'c') {
      out.push(next && 'eiy'.includes(next) ? 's' : 'k');
      i += 1;
      continue;
    }
    if (ch === 'g') {
      out.push(next && 'eiy'.includes(next) && w.length > 3 ? 'dʒ' : 'g');
      i += 1;
      continue;
    }
    if (ch === 'x') {
      const prevVowel = i > 0 && isVowelLetter(w[i - 1]);
      out.push(...(prevVowel && isVowelLetter(next) ? ['g', 'z'] : ['k', 's']));
      i += 1;
      continue;
    }
    if (EN_SHORT_VOWELS[ch]) {
      // Word-final o/a are long / schwa-ish.
      if (ch === 'o' && i === w.length - 1) out.push('oʊ');
      else if (ch === 'a' && i === w.length - 1) out.push('ə');
      else if (ch === 'e' && i === w.length - 1) out.push('i');
      // Unstressed initial a- in longer words reduces.
      else if (ch === 'a' && i === 0 && w.length > 4) out.push('ə');
      else out.push(EN_SHORT_VOWELS[ch]);
      i += 1;
      continue;
    }
    if (ch === 'y') {
      if (i === 0) out.push('j');
      else if (i === w.length - 1) out.push(w.length <= 3 ? 'aɪ' : 'i');
      else out.push('ɪ');
      i += 1;
      continue;
    }
    if (ch === 's') {
      // Intervocalic s often voices: music, reason (exceptions cover many).
      const prev = w[i - 1];
      out.push(prev && isVowelLetter(prev) && isVowelLetter(next) ? 'z' : 's');
      i += 1;
      continue;
    }
    if (EN_CONSONANTS[ch]) {
      // Doubled consonants collapse to one.
      if (!(i > 0 && w[i - 1] === ch)) out.push(EN_CONSONANTS[ch]);
      i += 1;
      continue;
    }
    i += 1;
  }
  return out;
}

export function countSyllablesEn(phonemes) {
  const vowels = new Set([
    'æ', 'ɛ', 'ɪ', 'ɑ', 'ʌ', 'ə', 'i', 'u', 'ɔ', 'ʊ', 'ɚ',
    'aɪ', 'aʊ', 'ɔɪ', 'eɪ', 'oʊ',
  ]);
  let count = 0;
  for (const p of phonemes) if (vowels.has(p)) count++;
  return Math.max(1, count);
}

// English stress heuristic: first syllable for most short words,
// penultimate-ish for longer Latinate words, suffix-driven shifts.
export function stressSyllableEn(word, phonemes) {
  const w = String(word).toLowerCase();
  const syllables = countSyllablesEn(phonemes);
  if (syllables <= 1) return 0;
  if (/(tion|sion|cian|ic|ical|ity|ium|ious|eous)$/.test(w)) {
    return Math.max(0, syllables - 2);
  }
  if (/^(a|be|de|re|pre|pro|con|com|per|sub|sur|for|fore)/.test(w)
    && syllables >= 3) {
    return 1;
  }
  if (syllables >= 4) return Math.max(0, syllables - 3);
  return 0;
}
