export const HTML_ENTITIES = Object.freeze({
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  copy: "\u00a9",
  reg: "\u00ae",
  trade: "\u2122",
  hellip: "\u2026",
  mdash: "\u2014",
  ndash: "\u2013",
  lsquo: "\u2018",
  rsquo: "\u2019",
  ldquo: "\u201c",
  rdquo: "\u201d",
  laquo: "\u00ab",
  raquo: "\u00bb",
  deg: "\u00b0",
  plusmn: "\u00b1",
  times: "\u00d7",
  divide: "\u00f7",
  frac12: "\u00bd",
  frac14: "\u00bc",
  frac34: "\u00be",
  sup2: "\u00b2",
  sup3: "\u00b3",
  micro: "\u00b5",
  para: "\u00b6",
  sect: "\u00a7",
  middot: "\u00b7",
  bull: "\u2022",
  dagger: "\u2020",
  euro: "\u20ac",
  pound: "\u00a3",
  yen: "\u00a5",
  cent: "\u00a2",
  curren: "\u00a4",
  iexcl: "\u00a1",
  iquest: "\u00bf",
  szlig: "\u00df",
  agrave: "\u00e0",
  aacute: "\u00e1",
  acirc: "\u00e2",
  atilde: "\u00e3",
  auml: "\u00e4",
  aring: "\u00e5",
  aelig: "\u00e6",
  ccedil: "\u00e7",
  egrave: "\u00e8",
  eacute: "\u00e9",
  ecirc: "\u00ea",
  euml: "\u00eb",
  igrave: "\u00ec",
  iacute: "\u00ed",
  icirc: "\u00ee",
  iuml: "\u00ef",
  ntilde: "\u00f1",
  ograve: "\u00f2",
  oacute: "\u00f3",
  ocirc: "\u00f4",
  otilde: "\u00f5",
  ouml: "\u00f6",
  oslash: "\u00f8",
  ugrave: "\u00f9",
  uacute: "\u00fa",
  ucirc: "\u00fb",
  uuml: "\u00fc",
  yacute: "\u00fd",
  yuml: "\u00ff",
  alpha: "\u03b1",
  beta: "\u03b2",
  gamma: "\u03b3",
  delta: "\u03b4",
  epsilon: "\u03b5",
  lambda: "\u03bb",
  mu: "\u03bc",
  pi: "\u03c0",
  sigma: "\u03c3",
  tau: "\u03c4",
  phi: "\u03c6",
  omega: "\u03c9",
  infin: "\u221e",
  ne: "\u2260",
  le: "\u2264",
  ge: "\u2265",
  approx: "\u2248",
  minus: "\u2212",
  radic: "\u221a",
  sum: "\u2211",
  prod: "\u220f",
  int: "\u222b",
  part: "\u2202",
  nabla: "\u2207",
  isin: "\u2208",
  notin: "\u2209",
  and: "\u2227",
  or: "\u2228",
  not: "\u00ac",
  larr: "\u2190",
  uarr: "\u2191",
  rarr: "\u2192",
  darr: "\u2193",
  harr: "\u2194",
  spades: "\u2660",
  clubs: "\u2663",
  hearts: "\u2665",
  diams: "\u2666",
  check: "\u2713",
  cross: "\u2717",
  star: "\u2605",
  starf: "\u2605",
  empty: "\u2205",
  exists: "\u2203",
  forall: "\u2200",
});
export function escapeHtml(value) {
  const text = String(value ?? "");
  let out = "";
  for (const ch of text) {
    if (ch === "&") out += "&amp;";
    else if (ch === "<") out += "&lt;";
    else if (ch === ">") out += "&gt;";
    else if (ch === '"') out += "&quot;";
    else if (ch === "'") out += "&#39;";
    else out += ch;
  }
  return out;
}
export function escapeAttribute(value) {
  return escapeHtml(value).replaceAll("`", "&#96;");
}
export function decodeEntities(value) {
  const text = String(value ?? "");
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/g, (whole, body) => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      const code = Number.parseInt(body.slice(2), 16);
      return validCodePoint(code) ? String.fromCodePoint(code) : whole;
    }
    if (body.startsWith("#")) {
      const code = Number.parseInt(body.slice(1), 10);
      return validCodePoint(code) ? String.fromCodePoint(code) : whole;
    }
    const named = HTML_ENTITIES[body] ?? HTML_ENTITIES[body.toLowerCase()];
    return named === undefined ? whole : named;
  });
}
export function validCodePoint(code) {
  if (!Number.isInteger(code)) return false;
  if (code <= 0) return false;
  if (code > 0x10ffff) return false;
  if (code >= 0xd800 && code <= 0xdfff) return false;
  return true;
}
export function encodeUriComponentSafe(value) {
  try {
    return encodeURIComponent(String(value));
  } catch {
    return String(value).replace(/[^a-zA-Z0-9._~-]/g, (ch) => {
      const bytes = new TextEncoder().encode(ch);
      return [...bytes].map((b) => "%" + b.toString(16).padStart(2, "0").toUpperCase()).join("");
    });
  }
}
const SAFE_PROTOCOLS = new Set(["http:", "https:", "mailto:", "tel:", "ftp:"]);
export function sanitizeUrl(value, options = {}) {
  const raw = String(value ?? "").trim();
  if (raw === "") return "";
  const decoded = decodeEntities(raw).replace(/[\u0000-\u0020\u007f]/g, "");
  if (decoded.startsWith("#")) return decoded;
  if (decoded.startsWith("/") && !decoded.startsWith("//")) return decoded;
  if (decoded.startsWith("./") || decoded.startsWith("../")) return decoded;
  if (decoded.startsWith("?")) return decoded;
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*:)/.exec(decoded);
  if (!schemeMatch) {
    if (options.allowRelative === false) return "";
    return decoded;
  }
  const scheme = schemeMatch[1].toLowerCase();
  if (SAFE_PROTOCOLS.has(scheme)) return decoded;
  if (scheme === "data:" && options.allowDataImage === true) {
    if (/^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);/i.test(decoded)) return decoded;
    return "";
  }
  return "";
}
export function isSafeUrl(value, options = {}) {
  return sanitizeUrl(value, options) !== "";
}
export function slugify(value) {
  const text = decodeEntities(String(value ?? ""));
  const normalized = text.normalize("NFKD");
  const stripped = normalized.replace(/[\u0300-\u036f]/g, "");
  const lower = stripped.toLowerCase();
  const cleaned = lower.replace(/[^a-z0-9\s_-]/g, "");
  const dashed = cleaned.trim().replace(/[\s_]+/g, "-");
  const collapsed = dashed.replace(/-+/g, "-");
  const trimmed = collapsed.replace(/^-+|-+$/g, "");
  return trimmed === "" ? "section" : trimmed;
}
export class Slugger {
  constructor() {
    this.seen = new Map();
  }
  slug(value) {
    const base = slugify(value);
    const count = this.seen.get(base) ?? 0;
    this.seen.set(base, count + 1);
    if (count === 0) return base;
    return `${base}-${count}`;
  }
  reset() {
    this.seen.clear();
  }
  has(value) {
    return this.seen.has(slugify(value));
  }
}
export function normalizeLabel(value) {
  return String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}
export function normalizeNewlines(value) {
  return String(value ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}
export function expandTabs(value, tabWidth = 4) {
  const width = Math.max(1, Math.floor(tabWidth) || 4);
  const lines = normalizeNewlines(value).split("\n");
  const out = [];
  for (const line of lines) {
    let column = 0;
    let built = "";
    for (const ch of line) {
      if (ch === "\t") {
        const spaces = width - (column % width);
        built += " ".repeat(spaces);
        column += spaces;
      } else {
        built += ch;
        column += 1;
      }
    }
    out.push(built);
  }
  return out.join("\n");
}
export function countLeadingSpaces(line) {
  let count = 0;
  while (count < line.length && line[count] === " ") count += 1;
  return count;
}
export function isBlank(line) {
  return /^\s*$/.test(String(line ?? ""));
}
export function trimTrailingBlankLines(lines) {
  const copy = [...lines];
  while (copy.length > 0 && isBlank(copy[copy.length - 1])) copy.pop();
  return copy;
}
export function clamp(value, min, max) {
  const number = Number(value);
  if (Number.isNaN(number)) return min;
  if (number < min) return min;
  if (number > max) return max;
  return number;
}
export function clampInt(value, min, max) {
  return Math.floor(clamp(value, min, max));
}
export function splitWords(value) {
  const text = String(value ?? "");
  const matches = text.match(/[\p{L}\p{N}]+(?:['\u2019-][\p{L}\p{N}]+)*/gu);
  return matches ?? [];
}
export function splitSentences(value) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (text === "") return [];
  const parts = text.match(/[^.!?]+(?:[.!?]+["')\]]*|$)/g) ?? [];
  return parts.map((part) => part.trim()).filter((part) => part !== "");
}
export function countSyllables(word) {
  let text = String(word ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (text === "") return 0;
  if (text.length <= 3) return 1;
  text = text.replace(/(?:[^laeiouy]e|ed|es)$/, "");
  text = text.replace(/^y/, "");
  const groups = text.match(/[aeiouy]+/g);
  const count = groups ? groups.length : 0;
  return Math.max(1, count);
}
export function wrapText(value, width = 80) {
  const limit = Math.max(10, Math.floor(width) || 80);
  const paragraphs = normalizeNewlines(value).split(/\n{2,}/);
  const wrapped = [];
  for (const paragraph of paragraphs) {
    const words = paragraph.replace(/\n/g, " ").split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      wrapped.push("");
      continue;
    }
    let line = words[0];
    for (let i = 1; i < words.length; i += 1) {
      const word = words[i];
      if (line.length + 1 + word.length > limit) {
        wrapped.push(line);
        line = word;
      } else {
        line += " " + word;
      }
    }
    wrapped.push(line);
    wrapped.push("");
  }
  while (wrapped.length > 0 && wrapped[wrapped.length - 1] === "") wrapped.pop();
  return wrapped.join("\n");
}
export function indentLines(value, prefix) {
  return normalizeNewlines(value).split("\n").map((line) => (line === "" ? line : prefix + line)).join("\n");
}
export function dedentLines(value) {
  const lines = normalizeNewlines(value).split("\n");
  let min = Infinity;
  for (const line of lines) {
    if (isBlank(line)) continue;
    min = Math.min(min, countLeadingSpaces(line));
  }
  if (!Number.isFinite(min) || min === 0) return lines.join("\n");
  return lines.map((line) => line.slice(min)).join("\n");
}
export function repeatString(value, count) {
  return String(value).repeat(Math.max(0, Math.floor(count) || 0));
}
export function padRight(value, width) {
  const text = String(value ?? "");
  if (text.length >= width) return text;
  return text + " ".repeat(width - text.length);
}
export function padLeft(value, width) {
  const text = String(value ?? "");
  if (text.length >= width) return text;
  return " ".repeat(width - text.length) + text;
}
export function centerText(value, width) {
  const text = String(value ?? "");
  if (text.length >= width) return text;
  const total = width - text.length;
  const left = Math.floor(total / 2);
  const right = total - left;
  return " ".repeat(left) + text + " ".repeat(right);
}
export function stripMarkdownInline(value) {
  let text = String(value ?? "");
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  text = text.replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1");
  text = text.replace(/`{1,3}([^`]*)`{1,3}/g, "$1");
  text = text.replace(/(\*\*|__)(.*?)\1/g, "$2");
  text = text.replace(/(\*|_)(.*?)\1/g, "$2");
  text = text.replace(/~~(.*?)~~/g, "$1");
  text = text.replace(/==(.*?)==/g, "$1");
  text = text.replace(/<[^>]+>/g, "");
  return decodeEntities(text);
}
export function titleCase(value) {
  return String(value ?? "").toLowerCase().replace(/\b[\p{L}]/gu, (ch) => ch.toUpperCase());
}
export function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
export function unique(values) {
  const seen = new Set();
  const out = [];
  for (const value of values) {
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}
export function groupBy(values, keyFn) {
  const groups = new Map();
  for (const value of values) {
    const key = keyFn(value);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(value);
  }
  return groups;
}
export function sum(values) {
  let total = 0;
  for (const value of values) total += Number(value) || 0;
  return total;
}
export function average(values) {
  if (values.length === 0) return 0;
  return sum(values) / values.length;
}
export function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}
export function roundTo(value, places = 2) {
  const factor = 10 ** places;
  return Math.round(Number(value) * factor) / factor;
}
export function formatDurationMinutes(minutes) {
  const total = Math.max(0, Math.round(minutes));
  if (total < 1) return "less than a minute";
  if (total === 1) return "1 minute";
  if (total < 60) return `${total} minutes`;
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  const hourText = hours === 1 ? "1 hour" : `${hours} hours`;
  if (rest === 0) return hourText;
  const minuteText = rest === 1 ? "1 minute" : `${rest} minutes`;
  return `${hourText} ${minuteText}`;
}
export function detectLineEnding(value) {
  const text = String(value ?? "");
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lfOnly = (text.match(/(?<!\r)\n/g) ?? []).length;
  const crOnly = (text.match(/\r(?!\n)/g) ?? []).length;
  if (crlf === 0 && lfOnly === 0 && crOnly === 0) return "\n";
  if (crlf >= lfOnly && crlf >= crOnly) return "\r\n";
  if (crOnly > lfOnly) return "\r";
  return "\n";
}
export function applyLineEnding(value, ending) {
  const normalized = normalizeNewlines(value);
  if (ending === "\n") return normalized;
  return normalized.replace(/\n/g, ending);
}
export function hashString(value) {
  const text = String(value ?? "");
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
export function levenshtein(a, b) {
  const left = String(a ?? "");
  const right = String(b ?? "");
  const rows = left.length + 1;
  const cols = right.length + 1;
  const table = Array.from({ length: rows }, () => new Array(cols).fill(0));
  for (let i = 0; i < rows; i += 1) table[i][0] = i;
  for (let j = 0; j < cols; j += 1) table[0][j] = j;
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      table[i][j] = Math.min(table[i - 1][j] + 1, table[i][j - 1] + 1, table[i - 1][j - 1] + cost);
    }
  }
  return table[left.length][right.length];
}
export function commonPrefixLength(a, b) {
  const left = String(a ?? "");
  const right = String(b ?? "");
  const limit = Math.min(left.length, right.length);
  let index = 0;
  while (index < limit && left[index] === right[index]) index += 1;
  return index;
}
export function commonSuffixLength(a, b, max = Infinity) {
  const left = String(a ?? "");
  const right = String(b ?? "");
  const limit = Math.min(left.length, right.length, max);
  let index = 0;
  while (index < limit && left[left.length - 1 - index] === right[right.length - 1 - index]) index += 1;
  return index;
}
