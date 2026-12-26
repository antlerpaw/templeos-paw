import { randomIntBelow, shuffleArray } from "./bytes.mjs";
export const LOWERCASE = "abcdefghijklmnopqrstuvwxyz";
export const UPPERCASE = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const DIGITS = "0123456789";
export const SYMBOLS = "!@#$%^&*()-_=+[]{};:,.<>?";
export const AMBIGUOUS = "Il1O0|`'\"";
export const PASSPHRASE_WORDS = [
  "apple",
  "river",
  "cloud",
  "meadow",
  "lantern",
  "velvet",
  "harbor",
  "willow",
  "copper",
  "silver",
  "golden",
  "marble",
  "crimson",
  "azure",
  "ivory",
  "amber",
  "coral",
  "pearl",
  "ruby",
  "sapphire",
  "emerald",
  "topaz",
  "opal",
  "quartz",
  "jasper",
  "onyx",
  "garnet",
  "beryl",
  "citrine",
  "agate",
  "flint",
  "slate",
  "granite",
  "basalt",
  "obsidian",
  "bamboo",
  "cedar",
  "maple",
  "birch",
  "aspen",
  "juniper",
  "magnolia",
  "orchid",
  "tulip",
  "daisy",
  "violet",
  "iris",
  "lotus",
  "jasmine",
  "lavender",
  "rosemary",
  "basil",
  "mint",
  "sage",
  "thyme",
  "fennel",
  "ginger",
  "saffron",
  "vanilla",
  "cinnamon",
  "nutmeg",
  "paprika",
  "falcon",
  "heron",
  "sparrow",
  "robin",
  "finch",
  "wren",
  "osprey",
  "kestrel",
  "merlin",
  "harrier",
  "badger",
  "otter",
  "beaver",
  "marten",
  "lynx",
  "ocelot",
  "caracal",
  "serval",
  "margay",
  "oncilla",
  "tundra",
  "steppe",
  "savanna",
  "prairie",
  "canyon",
  "gorge",
  "ravine",
  "cliff",
  "summit",
  "ridge",
  "valley",
  "basin",
  "delta",
  "lagoon",
  "atoll",
  "fjord",
  "inlet",
  "strait",
  "channel",
  "current",
  "tidepool",
  "breaker",
  "undertow",
  "monsoon",
  "zephyr",
  "sirocco",
  "mistral",
  "chinook",
  "breeze",
  "gale",
  "tempest",
  "cyclone",
  "vortex",
  "aurora",
  "eclipse",
  "solstice",
  "equinox",
  "zenith",
  "nadir",
  "meridian",
  "horizon",
  "twilight",
  "daybreak",
  "moonrise",
  "starlight",
  "comet",
  "meteor",
  "nebula",
  "quasar",
  "pulsar",
  "orbit",
  "lunar",
  "solar",
  "stellar",
  "cosmic",
  "velour",
  "satin",
  "linen",
  "canvas",
  "denim",
  "tweed",
  "flannel",
  "muslin",
  "organza",
  "chiffon",
  "anchor",
  "compass",
  "sextant",
  "beacon",
  "lighthouse",
  "harbour",
  "dockyard",
  "shipyard",
  "sailcloth",
  "rigging",
  "mooring",
  "ballast",
  "keel",
  "rudder",
  "tiller",
  "prow",
  "stern",
  "mast",
  "boom",
  "yardarm",
  "sata",
  "andagi",
  "mochi",
  "sakura",
  "momiji",
  "yukari",
  "azumanga",
  "osaka",
  "chiyo",
  "tomo",
  "yomi",
  "kagura",
  "kaorin",
  "kimura",
  "nyamo",
  "chihiro",
  "mihama",
  "kasuga",
  "takino",
  "mizuhara",
  "tanizaki",
  "kagura2",
  "pawprint",
  "antler",
  "whisker",
  "tailtip",
  "earflop",
  "toebeans",
  "purrbox",
  "napcloud",
  "sunbeam",
  "rainboot",
  "teacup",
  "muffin",
  "pancake",
  "waffle",
  "bagel",
  "pretzel",
  "biscuit",
  "cracker",
  "noodle",
  "dumpling",
  "pierogi",
  "kopytka",
  "zurek",
  "bigos",
  "oscypek",
  "krowka",
  "ptasie",
  "mleczko",
  "chalwa",
  "makowiec",
];
export const COMMON_PASSWORDS = [
  "password",
  "123456",
  "123456789",
  "12345678",
  "12345",
  "1234567",
  "qwerty",
  "abc123",
  "football",
  "monkey",
  "letmein",
  "dragon",
  "master",
  "sunshine",
  "princess",
  "welcome",
  "shadow",
  "superman",
  "michael",
  "ninja",
  "mustang",
  "password1",
  "1234567890",
  "iloveyou",
  "adobe123",
  "admin",
  "login",
  "starwars",
  "charlie",
  "aa123456",
  "donald",
  "freedom",
  "whatever",
  "qazwsx",
  "trustno1",
  "baseball",
  "jordan",
  "harley",
  "ranger",
  "buster",
  "soccer",
  "hockey",
  "killer",
  "george",
  "computer",
  "michelle",
  "jessica",
  "pepper",
  "111111",
  "zxcvbn",
  "555555",
  "11111111",
  "131313",
  "666666",
  "7777777",
  "123123",
  "654321",
  "987654321",
  "qwertyuiop",
  "mynoob",
  "123321",
  "666123",
  "1qaz2wsx",
  "777777",
  "qwerty123",
  "1q2w3e4r",
  "000000",
  "password123",
  "admin123",
  "root",
  "toor",
  "passw0rd",
  "p@ssw0rd",
  "secret",
  "godzilla",
  "pokemon",
  "naruto",
  "lol123",
  "password1234",
  "123qwe",
  "zxcvbnm",
  "asdfgh",
  "asdfghjkl",
  "1qazxsw2",
  "qaz123",
  "1234qwer",
  "a123456",
  "abcd1234",
  "111222",
  "777888",
  "123654",
  "112233",
  "121212",
  "12344321",
  "11223344",
  "123456a",
  "a1234567",
  "123456789a",
  "koty123",
  "polska",
  "warszawa",
  "krakow",
  "gdansk",
  "poznan",
  "wroclaw",
  "lodz",
  "szczecin",
  "bydgoszcz",
  "lublin",
  "katowice",
  "bialystok",
  "gdynia",
  "czestochowa",
  "radom",
  "sosnowiec",
  "torun",
  "kielce",
  "rzeszow",
  "gliwice",
  "zabrze",
  "olsztyn",
  "bielsko",
  "rybnik",
  "ruda",
  "tychy",
  "dabrowa",
  "plock",
  "elblag",
  "opole",
  "gorzow",
];
export function buildCharset(options) {
  const opts = options || {};
  let charset = "";
  if (opts.lowercase !== false) {
    charset += LOWERCASE;
  }
  if (opts.uppercase !== false) {
    charset += UPPERCASE;
  }
  if (opts.digits !== false) {
    charset += DIGITS;
  }
  if (opts.symbols) {
    charset += typeof opts.symbols === "string" ? opts.symbols : SYMBOLS;
  }
  if (opts.custom) {
    charset += opts.custom;
  }
  if (opts.excludeAmbiguous) {
    let filtered = "";
    for (const ch of charset) {
      if (!AMBIGUOUS.includes(ch)) {
        filtered += ch;
      }
    }
    charset = filtered;
  }
  if (opts.exclude) {
    let filtered = "";
    for (const ch of charset) {
      if (!opts.exclude.includes(ch)) {
        filtered += ch;
      }
    }
    charset = filtered;
  }
  let unique = "";
  for (const ch of charset) {
    if (!unique.includes(ch)) {
      unique += ch;
    }
  }
  return unique;
}
export function generatePassword(options) {
  const opts = options || {};
  const length = opts.length === undefined ? 20 : opts.length;
  if (!Number.isInteger(length) || length < 4 || length > 256) {
    throw new Error("password length must be 4..256");
  }
  const charset = buildCharset(opts);
  if (charset.length < 2) {
    throw new Error("charset too small");
  }
  const requiredGroups = [];
  if (opts.lowercase !== false) {
    requiredGroups.push(LOWERCASE);
  }
  if (opts.uppercase !== false) {
    requiredGroups.push(UPPERCASE);
  }
  if (opts.digits !== false) {
    requiredGroups.push(DIGITS);
  }
  if (opts.symbols) {
    requiredGroups.push(typeof opts.symbols === "string" ? opts.symbols : SYMBOLS);
  }
  const chars = [];
  if (opts.requireEachClass !== false) {
    for (const group of requiredGroups) {
      let usable = "";
      for (const ch of group) {
        if (charset.includes(ch)) {
          usable += ch;
        }
      }
      if (usable.length > 0 && chars.length < length) {
        chars.push(usable[randomIntBelow(usable.length, opts.rng)]);
      }
    }
  }
  while (chars.length < length) {
    chars.push(charset[randomIntBelow(charset.length, opts.rng)]);
  }
  const shuffled = shuffleArray(chars, opts.rng);
  return shuffled.join("");
}
export function generatePassphrase(options) {
  const opts = options || {};
  const words = opts.words === undefined ? 5 : opts.words;
  const separator = opts.separator === undefined ? "-" : opts.separator;
  const wordlist = opts.wordlist || PASSPHRASE_WORDS;
  if (!Number.isInteger(words) || words < 2 || words > 32) {
    throw new Error("passphrase words must be 2..32");
  }
  const picked = [];
  for (let i = 0; i < words; i++) {
    let word = wordlist[randomIntBelow(wordlist.length, opts.rng)];
    if (opts.capitalize) {
      word = word.charAt(0).toUpperCase() + word.slice(1);
    }
    picked.push(word);
  }
  let phrase = picked.join(separator);
  if (opts.addDigit) {
    phrase += separator + String(randomIntBelow(100, opts.rng));
  }
  if (opts.addSymbol) {
    phrase += SYMBOLS[randomIntBelow(SYMBOLS.length, opts.rng)];
  }
  return phrase;
}
export function generatePin(options) {
  const opts = options || {};
  const length = opts.length === undefined ? 6 : opts.length;
  if (!Number.isInteger(length) || length < 4 || length > 12) {
    throw new Error("pin length must be 4..12");
  }
  let pin = "";
  for (let i = 0; i < length; i++) {
    pin += DIGITS[randomIntBelow(10, opts.rng)];
  }
  return pin;
}
export function generatePronounceable(options) {
  const opts = options || {};
  const syllables = opts.syllables === undefined ? 4 : opts.syllables;
  const consonants = "bcdfghjklmnpqrstvwxz";
  const vowels = "aeiouy";
  let out = "";
  for (let i = 0; i < syllables; i++) {
    out += consonants[randomIntBelow(consonants.length, opts.rng)];
    out += vowels[randomIntBelow(vowels.length, opts.rng)];
    if (randomIntBelow(3, opts.rng) === 0) {
      out += consonants[randomIntBelow(consonants.length, opts.rng)];
    }
  }
  if (opts.capitalize !== false) {
    out = out.charAt(0).toUpperCase() + out.slice(1);
  }
  if (opts.addDigit !== false) {
    out += String(randomIntBelow(100, opts.rng));
  }
  return out;
}
export function charsetEntropyBits(password) {
  let pool = 0;
  if (/[a-z]/.test(password)) {
    pool += 26;
  }
  if (/[A-Z]/.test(password)) {
    pool += 26;
  }
  if (/[0-9]/.test(password)) {
    pool += 10;
  }
  if (/[^A-Za-z0-9]/.test(password)) {
    pool += 33;
  }
  if (pool === 0) {
    return 0;
  }
  return password.length * Math.log2(pool);
}
const L33T_MAP = { "4": "a", "@": "a", "8": "b", "3": "e", "6": "g", "1": "i", "!": "i", "0": "o", "$": "s", "5": "s", "7": "t", "+": "t", "2": "z" };
export function unl33t(text) {
  let out = "";
  for (const ch of text.toLowerCase()) {
    out += L33T_MAP[ch] || ch;
  }
  return out;
}
export function findDictionaryMatches(password) {
  const lowered = password.toLowerCase();
  const plain = unl33t(password);
  const matches = [];
  for (const word of COMMON_PASSWORDS) {
    if (word.length < 4) {
      continue;
    }
    const index = plain.indexOf(word);
    if (index >= 0) {
      matches.push({ pattern: "dictionary", token: password.slice(index, index + word.length), word, index, guesses: 1000 });
    }
  }
  for (const word of PASSPHRASE_WORDS) {
    if (word.length < 5) {
      continue;
    }
    const index = lowered.indexOf(word);
    if (index >= 0) {
      matches.push({ pattern: "dictionary", token: word, word, index, guesses: 5000 });
    }
  }
  return matches;
}
export function findSequenceMatches(password) {
  const sequences = ["abcdefghijklmnopqrstuvwxyz", "0123456789", "qwertyuiop", "asdfghjkl", "zxcvbnm"];
  const matches = [];
  const lowered = password.toLowerCase();
  for (const sequence of sequences) {
    for (let start = 0; start < sequence.length; start++) {
      for (let length = 3; length <= sequence.length - start; length++) {
        const token = sequence.slice(start, start + length);
        const index = lowered.indexOf(token);
        if (index >= 0) {
          matches.push({ pattern: "sequence", token, index, guesses: 100 * length });
        }
        const reversed = token.split("").reverse().join("");
        const revIndex = lowered.indexOf(reversed);
        if (revIndex >= 0) {
          matches.push({ pattern: "sequence", token: reversed, index: revIndex, guesses: 200 * length });
        }
      }
    }
  }
  return matches;
}
export function findRepeatMatches(password) {
  const matches = [];
  const repeatedChar = password.match(/(.)\1{2,}/g);
  if (repeatedChar) {
    for (const token of repeatedChar) {
      matches.push({ pattern: "repeat", token, index: password.indexOf(token), guesses: 50 * token.length });
    }
  }
  for (let size = 2; size <= Math.floor(password.length / 2); size++) {
    for (let start = 0; start + size * 2 <= password.length; start++) {
      const chunk = password.slice(start, start + size);
      const next = password.slice(start + size, start + size * 2);
      if (chunk === next) {
        matches.push({ pattern: "repeat", token: chunk + next, index: start, guesses: 200 * size });
      }
    }
  }
  return matches;
}
export function findDateMatches(password) {
  const matches = [];
  const yearPattern = /(19|20)\d{2}/g;
  let match = yearPattern.exec(password);
  while (match !== null) {
    matches.push({ pattern: "date", token: match[0], index: match.index, guesses: 365 * 100 });
    match = yearPattern.exec(password);
  }
  const compact = password.match(/\b\d{6,8}\b/g);
  if (compact) {
    for (const token of compact) {
      matches.push({ pattern: "date", token, index: password.indexOf(token), guesses: 365 * 50 });
    }
  }
  return matches;
}
export function findSpatialMatches(password) {
  const rows = ["`1234567890-=", "qwertyuiop[]", "asdfghjkl;'", "zxcvbnm,./"];
  const matches = [];
  const lowered = password.toLowerCase();
  for (const row of rows) {
    for (let i = 0; i + 3 <= lowered.length; i++) {
      const token = lowered.slice(i, i + 4);
      if (token.length === 4 && row.includes(token)) {
        matches.push({ pattern: "spatial", token, index: i, guesses: 500 });
      }
    }
  }
  return matches;
}
export function estimateStrength(password, userInputs) {
  if (typeof password !== "string") {
    throw new TypeError("password must be a string");
  }
  const feedback = { warning: "", suggestions: [] };
  if (password.length === 0) {
    return { score: 0, entropyBits: 0, guesses: 0, guessesLog10: 0, crackTimesSeconds: {}, feedback: { warning: "empty password", suggestions: ["use a long passphrase"] }, matches: [] };
  }
  const matches = [];
  matches.push(...findDictionaryMatches(password));
  matches.push(...findSequenceMatches(password));
  matches.push(...findRepeatMatches(password));
  matches.push(...findDateMatches(password));
  matches.push(...findSpatialMatches(password));
  if (Array.isArray(userInputs)) {
    for (const input of userInputs) {
      if (input && password.toLowerCase().includes(String(input).toLowerCase())) {
        matches.push({ pattern: "user_input", token: String(input), index: 0, guesses: 10 });
        feedback.warning = "contains personal information";
      }
    }
  }
  let entropy = charsetEntropyBits(password);
  const commonIndex = COMMON_PASSWORDS.indexOf(password.toLowerCase());
  if (commonIndex >= 0) {
    entropy = Math.min(entropy, Math.log2(commonIndex + 10));
    feedback.warning = "this is a very common password";
  }
  let penalty = 0;
  const seenPatterns = new Set();
  for (const match of matches) {
    const key = match.pattern + ":" + match.token;
    if (seenPatterns.has(key)) {
      continue;
    }
    seenPatterns.add(key);
    if (match.pattern === "dictionary") {
      penalty += Math.min(18, match.token.length * 2);
    } else if (match.pattern === "sequence") {
      penalty += Math.min(14, match.token.length * 2);
    } else if (match.pattern === "repeat") {
      penalty += Math.min(12, match.token.length);
    } else if (match.pattern === "date") {
      penalty += 8;
    } else if (match.pattern === "spatial") {
      penalty += 6;
    } else if (match.pattern === "user_input") {
      penalty += 20;
    }
  }
  const effectiveEntropy = Math.max(0, entropy - penalty);
  const guesses = Math.pow(2, effectiveEntropy);
  let score = 0;
  if (effectiveEntropy >= 80) {
    score = 4;
  } else if (effectiveEntropy >= 60) {
    score = 3;
  } else if (effectiveEntropy >= 40) {
    score = 2;
  } else if (effectiveEntropy >= 25) {
    score = 1;
  } else {
    score = 0;
  }
  if (password.length < 12) {
    feedback.suggestions.push("use at least 12 characters");
  }
  if (!/[A-Z]/.test(password)) {
    feedback.suggestions.push("add uppercase letters");
  }
  if (!/[0-9]/.test(password)) {
    feedback.suggestions.push("add digits");
  }
  if (!/[^A-Za-z0-9]/.test(password)) {
    feedback.suggestions.push("add symbols or use more words");
  }
  if (matches.some((m) => m.pattern === "sequence")) {
    feedback.suggestions.push("avoid keyboard and alphabet sequences");
  }
  if (matches.some((m) => m.pattern === "repeat")) {
    feedback.suggestions.push("avoid repeated characters and chunks");
  }
  if (!feedback.warning && score <= 1) {
    feedback.warning = "too guessable";
  }
  const crackTimesSeconds = {
    onlineThrottled100PerHour: guesses / (100 / 3600),
    onlineUnthrottled10PerSecond: guesses / 10,
    offlineSlowHashing1e4PerSecond: guesses / 10000,
    offlineFastHashing1e10PerSecond: guesses / 1e10,
  };
  return {
    score,
    entropyBits: Math.round(effectiveEntropy * 10) / 10,
    rawEntropyBits: Math.round(entropy * 10) / 10,
    penaltyBits: Math.round(penalty * 10) / 10,
    guesses,
    guessesLog10: Math.log10(Math.max(1, guesses)),
    crackTimesSeconds,
    feedback,
    matches,
  };
}
export function humanizeCrackTime(seconds) {
  if (!Number.isFinite(seconds)) {
    return "centuries";
  }
  if (seconds < 1) {
    return "less than a second";
  }
  if (seconds < 60) {
    return Math.round(seconds) + " seconds";
  }
  if (seconds < 3600) {
    return Math.round(seconds / 60) + " minutes";
  }
  if (seconds < 86400) {
    return Math.round(seconds / 3600) + " hours";
  }
  if (seconds < 86400 * 30) {
    return Math.round(seconds / 86400) + " days";
  }
  if (seconds < 86400 * 365) {
    return Math.round(seconds / (86400 * 30)) + " months";
  }
  const years = seconds / (86400 * 365);
  if (years < 1000) {
    return Math.round(years) + " years";
  }
  if (years < 1000000) {
    return Math.round(years / 1000) + " thousand years";
  }
  return "centuries";
}
export function passwordPolicyCheck(password, policy) {
  const rules = policy || {};
  const failures = [];
  const minLength = rules.minLength === undefined ? 12 : rules.minLength;
  if (password.length < minLength) {
    failures.push("too short");
  }
  if (rules.requireUppercase && !/[A-Z]/.test(password)) {
    failures.push("missing uppercase");
  }
  if (rules.requireLowercase && !/[a-z]/.test(password)) {
    failures.push("missing lowercase");
  }
  if (rules.requireDigit && !/[0-9]/.test(password)) {
    failures.push("missing digit");
  }
  if (rules.requireSymbol && !/[^A-Za-z0-9]/.test(password)) {
    failures.push("missing symbol");
  }
  if (rules.forbidCommon && COMMON_PASSWORDS.includes(password.toLowerCase())) {
    failures.push("common password");
  }
  const strength = estimateStrength(password, rules.userInputs);
  if (rules.minScore !== undefined && strength.score < rules.minScore) {
    failures.push("strength score below " + rules.minScore);
  }
  return { ok: failures.length === 0, failures, strength };
}
