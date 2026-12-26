// Formula lexer. Produces tokens for numbers, strings, words (refs, names,
// function names), quoted sheet names and operators.
import { FormulaError } from "./values.mjs";

const TWO_CHAR_OPS = ["<=", ">=", "<>"];
const ONE_CHAR_OPS = "+-*/^&=<>(),;:{}!%";

function isDigit(ch) {
  return ch >= "0" && ch <= "9";
}

function isWordStart(ch) {
  return /[A-Za-z_$\\]/.test(ch);
}

function isWordChar(ch) {
  return /[A-Za-z0-9_$.\\]/.test(ch);
}

export function tokenize(input) {
  const source = String(input);
  const tokens = [];
  let i = 0;
  const push = (type, value, pos, extra = {}) => tokens.push({ type, value, pos, ...extra });
  while (i < source.length) {
    const ch = source[i];
    const start = i;
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i++;
      continue;
    }
    if (ch === '"') {
      i++;
      let text = "";
      let closed = false;
      while (i < source.length) {
        if (source[i] === '"') {
          if (source[i + 1] === '"') {
            text += '"';
            i += 2;
            continue;
          }
          closed = true;
          i++;
          break;
        }
        text += source[i++];
      }
      if (!closed) throw new FormulaError("Unterminated string literal", start);
      push("string", text, start);
      continue;
    }
    if (ch === "'") {
      // Quoted sheet name: 'My Sheet'!A1 ('' escapes a quote).
      i++;
      let name = "";
      let closed = false;
      while (i < source.length) {
        if (source[i] === "'") {
          if (source[i + 1] === "'") {
            name += "'";
            i += 2;
            continue;
          }
          closed = true;
          i++;
          break;
        }
        name += source[i++];
      }
      if (!closed) throw new FormulaError("Unterminated quoted sheet name", start);
      push("sheet", name, start);
      continue;
    }
    if (isDigit(ch) || (ch === "." && isDigit(source[i + 1] ?? ""))) {
      let text = "";
      let seenDot = false;
      while (i < source.length && (isDigit(source[i]) || source[i] === ".")) {
        if (source[i] === ".") {
          if (seenDot) break;
          seenDot = true;
        }
        text += source[i++];
      }
      if (source[i] === "e" || source[i] === "E") {
        let j = i + 1;
        if (source[j] === "+" || source[j] === "-") j++;
        if (isDigit(source[j] ?? "")) {
          text += source[i++];
          if (source[i] === "+" || source[i] === "-") text += source[i++];
          while (i < source.length && isDigit(source[i])) text += source[i++];
        }
      }
      push("number", Number(text), start, { raw: text });
      continue;
    }
    if (ch === "#") {
      // Error literal such as #DIV/0! or #N/A inside a formula.
      const m = /^#(DIV\/0!|VALUE!|REF!|NAME\?|N\/A|NUM!|NULL!|CYCLE!|SPILL!|CALC!)/.exec(source.slice(i));
      if (m) {
        push("error", "#" + m[1], start);
        i += m[0].length;
        continue;
      }
      throw new FormulaError(`Unexpected character: ${ch}`, start);
    }
    if (isWordStart(ch)) {
      let word = "";
      while (i < source.length && isWordChar(source[i])) word += source[i++];
      push("word", word, start);
      continue;
    }
    const two = source.slice(i, i + 2);
    if (TWO_CHAR_OPS.includes(two)) {
      push("op", two, start);
      i += 2;
      continue;
    }
    if (ONE_CHAR_OPS.includes(ch)) {
      push("op", ch, start);
      i++;
      continue;
    }
    throw new FormulaError(`Unexpected character: ${ch}`, start);
  }
  push("eof", null, source.length);
  return tokens;
}

export function describeToken(token) {
  if (!token || token.type === "eof") return "end of formula";
  return `${token.type} '${token.value}'`;
}
