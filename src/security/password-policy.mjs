import { serr, assertString, clamp } from "./errors.mjs";
export const DEFAULT_PASSWORD_POLICY = Object.freeze({
  minLength: 10,
  maxLength: 256,
  requireLower: true,
  requireUpper: true,
  requireDigit: true,
  requireSymbol: false,
  minClasses: 3,
  minEntropyBits: 45,
  maxRepeatedRun: 3,
  maxSequenceRun: 4,
  forbidUsername: true,
  forbidCommon: true,
  historySize: 5,
  maxAgeMs: 0,
});
const COMMON_PASSWORDS = new Set([
  "password", "password1", "password123", "123456", "12345678", "123456789",
  "qwerty", "qwerty123", "letmein", "admin", "administrator", "welcome",
  "monkey", "dragon", "football", "baseball", "iloveyou", "sunshine",
  "princess", "superman", "trustno1", "starwars", "whatever", "freedom",
  "templeos", "temple", "pawlang", "sataandagi", "osaka", "azumanga",
  "changeme", "default", "secret", "secret123", "hunter2", "correcthorse",
  "loremipsum", "test1234", "demo1234", "guest123", "root1234", "toor",
  "abcd1234", "aaaa1111", "passw0rd", "p@ssw0rd", "p@ssword", "login123",
]);
const KEYBOARD_ROWS = [
  "1234567890",
  "qwertyuiop",
  "asdfghjkl",
  "zxcvbnm",
  "qwertzuiop",
  "azertyuiop",
];
export function characterClasses(password) {
  const classes = { lower: 0, upper: 0, digit: 0, symbol: 0, space: 0, other: 0 };
  for (const ch of String(password)) {
    if (ch >= "a" && ch <= "z") classes.lower++;
    else if (ch >= "A" && ch <= "Z") classes.upper++;
    else if (ch >= "0" && ch <= "9") classes.digit++;
    else if (ch === " " || ch === "\t") classes.space++;
    else if (ch.codePointAt(0) < 128) classes.symbol++;
    else classes.other++;
  }
  return classes;
}
export function classCount(password) {
  const classes = characterClasses(password);
  let count = 0;
  for (const key of ["lower", "upper", "digit", "symbol", "other"]) {
    if (classes[key] > 0) count++;
  }
  return count;
}
export function poolSize(password) {
  const classes = characterClasses(password);
  let pool = 0;
  if (classes.lower > 0) pool += 26;
  if (classes.upper > 0) pool += 26;
  if (classes.digit > 0) pool += 10;
  if (classes.symbol > 0) pool += 33;
  if (classes.space > 0) pool += 1;
  if (classes.other > 0) pool += 64;
  return pool;
}
export function longestRepeatedRun(password) {
  let best = 0;
  let run = 0;
  let previous = null;
  for (const ch of String(password)) {
    run = ch === previous ? run + 1 : 1;
    previous = ch;
    if (run > best) best = run;
  }
  return best;
}
export function longestSequenceRun(password) {
  const text = String(password).toLowerCase();
  let best = text.length > 0 ? 1 : 0;
  let ascending = 1;
  let descending = 1;
  for (let i = 1; i < text.length; i++) {
    const delta = text.charCodeAt(i) - text.charCodeAt(i - 1);
    ascending = delta === 1 ? ascending + 1 : 1;
    descending = delta === -1 ? descending + 1 : 1;
    best = Math.max(best, ascending, descending);
  }
  return best;
}
export function keyboardWalkLength(password) {
  const text = String(password).toLowerCase();
  let best = 0;
  for (const row of KEYBOARD_ROWS) {
    const reversed = [...row].reverse().join("");
    for (const haystack of [row, reversed]) {
      for (let start = 0; start < haystack.length; start++) {
        for (let end = start + 3; end <= haystack.length; end++) {
          if (text.includes(haystack.slice(start, end))) best = Math.max(best, end - start);
        }
      }
    }
  }
  return best;
}
export function repeatedSubstringRatio(password) {
  const text = String(password);
  if (text.length < 6) return 0;
  for (let size = 2; size <= Math.floor(text.length / 2); size++) {
    const unit = text.slice(0, size);
    const repeated = unit.repeat(Math.ceil(text.length / size)).slice(0, text.length);
    if (repeated === text) return 1;
  }
  const unique = new Set([...text]).size;
  return 1 - unique / text.length;
}
export function estimateEntropyBits(password) {
  const text = String(password);
  if (text.length === 0) return 0;
  const pool = poolSize(text);
  let bits = text.length * Math.log2(Math.max(pool, 2));
  const repeatRun = longestRepeatedRun(text);
  if (repeatRun > 2) bits -= (repeatRun - 2) * 4;
  const sequenceRun = longestSequenceRun(text);
  if (sequenceRun > 3) bits -= (sequenceRun - 3) * 5;
  const walk = keyboardWalkLength(text);
  if (walk > 3) bits -= (walk - 3) * 5;
  bits -= repeatedSubstringRatio(text) * 12;
  if (COMMON_PASSWORDS.has(text.toLowerCase())) bits = Math.min(bits, 12);
  const yearMatch = text.match(/(19|20)\d\d/);
  if (yearMatch) bits -= 4;
  return Math.max(0, Math.round(bits * 10) / 10);
}
export function strengthLabel(bits) {
  if (bits < 28) return "very-weak";
  if (bits < 45) return "weak";
  if (bits < 65) return "fair";
  if (bits < 90) return "strong";
  return "excellent";
}
export function isCommonPassword(password) {
  const lowered = String(password).toLowerCase();
  if (COMMON_PASSWORDS.has(lowered)) return true;
  const stripped = lowered.replace(/[^a-z0-9]/g, "");
  if (COMMON_PASSWORDS.has(stripped)) return true;
  const leet = lowered.replaceAll("@", "a").replaceAll("0", "o").replaceAll("1", "i").replaceAll("$", "s");
  return COMMON_PASSWORDS.has(leet.replace(/[^a-z]/g, ""));
}
export class PasswordPolicy {
  constructor(options = {}) {
    this.config = { ...DEFAULT_PASSWORD_POLICY, ...options };
    if (this.config.minLength < 1) throw serr("EINVAL", "password minLength must be positive");
    if (this.config.maxLength < this.config.minLength) throw serr("EINVAL", "password maxLength below minLength");
    if (this.config.minClasses < 1 || this.config.minClasses > 5) throw serr("EINVAL", "password minClasses out of range");
    if (this.config.historySize < 0) throw serr("EINVAL", "password historySize must not be negative");
  }
  evaluate(password, context = {}) {
    assertString(password, "password", { max: 8192 });
    const cfg = this.config;
    const problems = [];
    const classes = characterClasses(password);
    const entropyBits = estimateEntropyBits(password);
    if (password.length < cfg.minLength) problems.push({ rule: "minLength", message: `at least ${cfg.minLength} characters` });
    if (password.length > cfg.maxLength) problems.push({ rule: "maxLength", message: `at most ${cfg.maxLength} characters` });
    if (cfg.requireLower && classes.lower === 0) problems.push({ rule: "requireLower", message: "needs a lowercase letter" });
    if (cfg.requireUpper && classes.upper === 0) problems.push({ rule: "requireUpper", message: "needs an uppercase letter" });
    if (cfg.requireDigit && classes.digit === 0) problems.push({ rule: "requireDigit", message: "needs a digit" });
    if (cfg.requireSymbol && classes.symbol === 0 && classes.other === 0) {
      problems.push({ rule: "requireSymbol", message: "needs a symbol" });
    }
    const present = classCount(password);
    if (present < cfg.minClasses) {
      problems.push({ rule: "minClasses", message: `needs ${cfg.minClasses} character classes, has ${present}` });
    }
    if (entropyBits < cfg.minEntropyBits) {
      problems.push({ rule: "minEntropyBits", message: `estimated ${entropyBits} bits, needs ${cfg.minEntropyBits}` });
    }
    if (longestRepeatedRun(password) > cfg.maxRepeatedRun) {
      problems.push({ rule: "maxRepeatedRun", message: `no character repeated more than ${cfg.maxRepeatedRun} times in a row` });
    }
    if (longestSequenceRun(password) > cfg.maxSequenceRun) {
      problems.push({ rule: "maxSequenceRun", message: `no ascending/descending run longer than ${cfg.maxSequenceRun}` });
    }
    if (cfg.forbidCommon && isCommonPassword(password)) {
      problems.push({ rule: "forbidCommon", message: "password is on the common-password list" });
    }
    if (cfg.forbidUsername && context.username) {
      const name = String(context.username).toLowerCase();
      if (name.length >= 3 && password.toLowerCase().includes(name)) {
        problems.push({ rule: "forbidUsername", message: "password must not contain the username" });
      }
    }
    if (context.displayName) {
      for (const part of String(context.displayName).toLowerCase().split(/[^a-z0-9]+/)) {
        if (part.length >= 4 && password.toLowerCase().includes(part)) {
          problems.push({ rule: "forbidDisplayName", message: "password must not contain part of the display name" });
          break;
        }
      }
    }
    if (password.trim() !== password) {
      problems.push({ rule: "noEdgeWhitespace", message: "password must not start or end with whitespace" });
    }
    const score = clamp(Math.round((entropyBits / 100) * 4) - problems.length, 0, 4);
    return {
      ok: problems.length === 0,
      problems,
      entropyBits,
      strength: strengthLabel(entropyBits),
      score,
      classes,
      classCount: present,
      length: password.length,
    };
  }
  assertAcceptable(password, context = {}) {
    const result = this.evaluate(password, context);
    if (!result.ok) {
      throw serr("EPOLICY", `password rejected: ${result.problems.map((p) => p.message).join("; ")}`, {
        problems: result.problems,
        entropyBits: result.entropyBits,
      });
    }
    return result;
  }
  isExpired(passwordChangedAt, now) {
    if (!this.config.maxAgeMs) return false;
    if (!passwordChangedAt) return true;
    return now - passwordChangedAt > this.config.maxAgeMs;
  }
  describe() {
    return { ...this.config, commonPasswordCount: COMMON_PASSWORDS.size };
  }
}
export function generatePassphrase({ words = 4, separator = "-", rng = Math.random } = {}) {
  const bank = [
    "cloud", "paw", "temple", "snake", "moon", "river", "pine", "amber",
    "quiet", "velvet", "harbor", "meadow", "cinder", "willow", "orbit",
    "sata", "andagi", "osaka", "sakura", "breeze", "lantern", "pebble",
    "garden", "silver", "copper", "meadow", "thunder", "paper", "stone",
  ];
  if (!Number.isInteger(words) || words < 3 || words > 12) throw serr("EINVAL", "passphrase words must be 3..12");
  const picked = [];
  for (let i = 0; i < words; i++) picked.push(bank[Math.floor(rng() * bank.length) % bank.length]);
  const digit = Math.floor(rng() * 90) + 10;
  return `${picked.join(separator)}${separator}${digit}`;
}
