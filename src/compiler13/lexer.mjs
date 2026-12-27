// Tokenizer for PawForth source. Parsing words such as S" and ." are
// recognised here so the interpreter never has to rescan raw text, while
// ordinary parsing words (CHAR, ', CREATE, ...) consume the next token.
import { PawForthError, THROW_CODES } from "./errors.mjs";

export const TOKEN_WORD = "word";
export const TOKEN_STRING = "string";
export const TOKEN_DOT_STRING = "dot-string";
export const TOKEN_C_STRING = "c-string";
export const TOKEN_ABORT_STRING = "abort-string";
export const TOKEN_COMMENT = "comment";

const STRING_PREFIXES = [
  ['ABORT"', TOKEN_ABORT_STRING],
  ['S\\"', "escaped-string"],
  ['S"', TOKEN_STRING],
  ['."', TOKEN_DOT_STRING],
  ['C"', TOKEN_C_STRING],
];

function isSpace(ch) {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f" || ch === "\v";
}

function lineColumn(source, index) {
  let line = 1;
  let column = 1;
  for (let i = 0; i < index && i < source.length; i += 1) {
    if (source[i] === "\n") {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  }
  return { line, column };
}

export class Token {
  constructor(type, text, value, start, end, source, line, column) {
    this.type = type;
    this.text = text;
    this.value = value;
    this.start = start;
    this.end = end;
    if (line !== undefined) {
      this.line = line;
      this.column = column;
    } else {
      const pos = lineColumn(source, start);
      this.line = pos.line;
      this.column = pos.column;
    }
  }
  get upper() {
    return this.text.toUpperCase();
  }
  isWord(name) {
    return this.type === TOKEN_WORD && this.upper === name.toUpperCase();
  }
  toJSON() {
    return {
      type: this.type,
      text: this.text,
      value: this.value,
      start: this.start,
      end: this.end,
      line: this.line,
      column: this.column,
    };
  }
}

function unescapeString(raw) {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch !== "\\" || i + 1 >= raw.length) {
      out += ch;
      continue;
    }
    const next = raw[i + 1];
    i += 1;
    switch (next) {
      case "n": out += "\n"; break;
      case "r": out += "\r"; break;
      case "t": out += "\t"; break;
      case "b": out += "\b"; break;
      case "f": out += "\f"; break;
      case "v": out += "\v"; break;
      case "0": out += "\0"; break;
      case "a": out += "\x07"; break;
      case "e": out += "\x1b"; break;
      case '"': out += '"'; break;
      case "\\": out += "\\"; break;
      case "x": {
        const hex = raw.slice(i + 1, i + 3);
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          i += 2;
        } else {
          out += "x";
        }
        break;
      }
      case "u": {
        const hex = raw.slice(i + 1, i + 5);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          i += 4;
        } else {
          out += "u";
        }
        break;
      }
      default: out += next; break;
    }
  }
  return out;
}

export function tokenize(source, options = {}) {
  const text = String(source ?? "");
  const keepComments = options.keepComments === true;
  const tokens = [];
  const lineStarts = [0];
  for (let k = 0; k < text.length; k += 1) {
    if (text[k] === "\n") lineStarts.push(k + 1);
  }
  const makeToken = (type, tokenText, value, start, end) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (lineStarts[mid] <= start) lo = mid;
      else hi = mid - 1;
    }
    return new Token(type, tokenText, value, start, end, text, lo + 1, start - lineStarts[lo] + 1);
  };
  let i = 0;
  while (i < text.length) {
    while (i < text.length && isSpace(text[i])) i += 1;
    if (i >= text.length) break;
    const start = i;
    const restUpper = text.slice(i, i + 8).toUpperCase();
    // Line comment: backslash as a standalone word.
    if (text[i] === "\\" && (i + 1 >= text.length || isSpace(text[i + 1]))) {
      while (i < text.length && text[i] !== "\n") i += 1;
      if (keepComments) {
        tokens.push(makeToken(TOKEN_COMMENT, text.slice(start, i), text.slice(start + 1, i).trim(), start, i));
      }
      continue;
    }
    // Parenthesised comment: '(' as a standalone word.
    if (text[i] === "(" && (i + 1 >= text.length || isSpace(text[i + 1]))) {
      const close = text.indexOf(")", i + 1);
      if (close === -1) {
        const pos = lineColumn(text, start);
        throw new PawForthError(THROW_CODES.PARSED_STRING_OVERFLOW, "unterminated ( comment", pos);
      }
      i = close + 1;
      if (keepComments) {
        tokens.push(makeToken(TOKEN_COMMENT, text.slice(start, i), text.slice(start + 1, close).trim(), start, i));
      }
      continue;
    }
    // String literals. The opening quote may be glued to the prefix,
    // and one optional blank after the quote is the delimiter blank.
    let matchedString = false;
    for (const [prefix, type] of STRING_PREFIXES) {
      if (!restUpper.startsWith(prefix)) continue;
      const after = i + prefix.length;
      // A word merely starting with the prefix, e.g. S"FOO as a name is
      // not valid Forth anyway; S" must be followed by blank or text
      // that is the string itself. Require the prefix to be the whole
      // opening: next char exists (string content or blank).
      if (after > text.length) continue;
      let contentStart = after;
      if (contentStart < text.length && text[contentStart] === " ") contentStart += 1;
      let j = contentStart;
      let raw = "";
      let closed = false;
      while (j < text.length) {
        const ch = text[j];
        if (type === "escaped-string" && ch === "\\" && j + 1 < text.length) {
          raw += ch + text[j + 1];
          j += 2;
          continue;
        }
        if (ch === '"') {
          closed = true;
          break;
        }
        if (ch === "\n" && options.allowMultilineStrings !== true) break;
        raw += ch;
        j += 1;
      }
      if (!closed) {
        const pos = lineColumn(text, start);
        throw new PawForthError(
          THROW_CODES.PARSED_STRING_OVERFLOW,
          `unterminated string starting with ${prefix}`,
          pos,
        );
      }
      const value = type === "escaped-string" ? unescapeString(raw) : raw;
      const tokenType = type === "escaped-string" ? TOKEN_STRING : type;
      i = j + 1;
      tokens.push(makeToken(tokenType, text.slice(start, i), value, start, i));
      matchedString = true;
      break;
    }
    if (matchedString) continue;
    // Ordinary word: up to whitespace.
    while (i < text.length && !isSpace(text[i])) i += 1;
    const word = text.slice(start, i);
    tokens.push(makeToken(TOKEN_WORD, word, word, start, i));
  }
  return tokens;
}

export function parseNumberToken(text, base = 10) {
  if (typeof text !== "string" || text.length === 0) return null;
  let body = text;
  let sign = 1;
  if (body.startsWith("+") && body.length > 1 && /[0-9]/.test(body[1])) {
    body = body.slice(1);
  } else if (body.startsWith("-") && body.length > 1 && /[0-9.$%#]/.test(body[1])) {
    sign = -1;
    body = body.slice(1);
  }
  // Character literal 'A'
  if (/^'.'$/.test(text)) {
    return { kind: "int", value: text.codePointAt(1), base: 10 };
  }
  if (/^'\\.'$/.test(text)) {
    const escapes = { n: 10, r: 13, t: 9, "0": 0, "\\": 92, "'": 39 };
    const ch = text[2];
    return { kind: "int", value: escapes[ch] ?? ch.codePointAt(0), base: 10 };
  }
  // Explicit bases: $hex, %binary, #decimal, 0x, 0b, 0o.
  const prefixes = [
    [/^\$([0-9a-fA-F]+)$/, 16],
    [/^%([01]+)$/, 2],
    [/^#([0-9]+)$/, 10],
    [/^0[xX]([0-9a-fA-F]+)$/, 16],
    [/^0[bB]([01]+)$/, 2],
    [/^0[oO]([0-7]+)$/, 8],
  ];
  for (const [pattern, radix] of prefixes) {
    const match = body.match(pattern);
    if (match) {
      return { kind: "int", value: sign * parseInt(match[1], radix), base: radix };
    }
  }
  // Floating point: must contain '.' or an exponent, digits on some side.
  if (/^(?:[0-9]+\.[0-9]*|\.[0-9]+|[0-9]+)(?:[eEdD][+-]?[0-9]+)?$/.test(body)
      && (/[.]/.test(body) || /[eEdD]/.test(body))) {
    const value = Number(body.replace(/[dD]/, "e"));
    if (Number.isFinite(value) || value === Infinity) {
      return { kind: "float", value: sign * value, base: 10 };
    }
    return null;
  }
  // Plain integer in the current BASE, allowing digit separators '_'.
  const cleaned = body.replace(/_/g, "");
  if (cleaned.length === 0) return null;
  const digits = "0123456789abcdefghijklmnopqrstuvwxyz";
  const allowed = digits.slice(0, Math.min(Math.max(base, 2), 36));
  const lower = cleaned.toLowerCase();
  for (const ch of lower) {
    if (!allowed.includes(ch)) return null;
  }
  // In decimal base a lone sign was already stripped; require a digit.
  if (!/[0-9a-z]/i.test(lower)) return null;
  const value = parseInt(lower, base);
  if (Number.isNaN(value)) return null;
  return { kind: "int", value: sign * value, base };
}

export function isNumberToken(text, base = 10) {
  return parseNumberToken(text, base) !== null;
}

export function formatInteger(value, base = 10, width = 0, padChar = " ") {
  const negative = value < 0;
  const digits = Math.abs(Math.trunc(value)).toString(base).toUpperCase();
  let rendered = (negative ? "-" : "") + digits;
  if (rendered.length < width) {
    if (padChar === "0" && negative) {
      rendered = "-" + "0".repeat(width - rendered.length) + digits;
    } else {
      rendered = padChar.repeat(width - rendered.length) + rendered;
    }
  }
  return rendered;
}

export function formatUnsigned(value, base = 10, width = 0) {
  const digits = (value >>> 0).toString(base).toUpperCase();
  return digits.length < width ? " ".repeat(width - digits.length) + digits : digits;
}

export function formatFloat(value, options = {}) {
  const precision = options.precision ?? 6;
  if (Number.isNaN(value)) return "NaN";
  if (value === Infinity) return "Infinity";
  if (value === -Infinity) return "-Infinity";
  if (options.style === "scientific") {
    return value.toExponential(precision).toUpperCase();
  }
  if (options.style === "engineering") {
    if (value === 0) return (0).toExponential(precision).toUpperCase();
    const exponent = Math.floor(Math.log10(Math.abs(value)));
    const engineeringExponent = Math.floor(exponent / 3) * 3;
    const mantissa = value / 10 ** engineeringExponent;
    const sign = engineeringExponent < 0 ? "-" : "+";
    const expText = String(Math.abs(engineeringExponent)).padStart(2, "0");
    return `${mantissa.toFixed(precision)}E${sign}${expText}`;
  }
  let rendered = value.toFixed(precision);
  if (options.trimZeros !== false && rendered.includes(".")) {
    rendered = rendered.replace(/0+$/, "").replace(/\.$/, ".0");
  }
  return rendered;
}

export function escapeForthString(value) {
  return String(value)
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t");
}

export function quoteForthString(value) {
  return `S\\" ${escapeForthString(value)}"`;
}
