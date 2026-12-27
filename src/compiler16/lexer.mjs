import { syntaxError } from "./errors.mjs";

// PawAPL lexer. Accepts APL glyphs and ASCII digraphs:
//   <- assign   <= >= != ==   ** power   i. iota   r. rho   e. member
//   t. transpose  u. union  n. intersect  o. jot/compose  w. omega
//   a. alpha  g. grade-up  G. grade-down  x. times  d. divide
//   l. floor  L. ceiling  s. shape-of? (rho)  q. question/roll
// Negative numbers use the high minus ¯ (ASCII digraph: ~3 is not a
// number; write ¯3 or -3 in strand position is parsed as a function,
// exactly like APL). Comments start with ⍝ or # and run to end of line.
export const DIGRAPHS = new Map([
  ["<-", "←"],
  ["<=", "≤"],
  [">=", "≥"],
  ["!=", "≠"],
  ["==", "="],
  ["**", "*"],
  ["i.", "⍳"],
  ["r.", "⍴"],
  ["e.", "∈"],
  ["t.", "⍉"],
  ["u.", "∪"],
  ["n.", "∩"],
  ["o.", "∘"],
  ["w.", "⍵"],
  ["a.", "⍺"],
  ["g.", "⍋"],
  ["G.", "⍒"],
  ["x.", "×"],
  ["d.", "÷"],
  ["l.", "⌊"],
  ["L.", "⌈"],
  ["q.", "?"],
  ["z.", "⍬"],
  ["|.", "⌽"],
  ["-.", "⊖"],
  ["^.", "∧"],
  ["v.", "∨"],
  ["~.", "∼"],
  [",.", "⍪"],
  ["<.", "⊂"],
  [">.", "⊃"],
  ["=.", "≡"],
  ["#.", "≢"],
  ["$.", "⊣"],
  ["%.", "⊢"],
  ["&.", "¨"],
  ["@.", "⍤"],
  ["_.", "⍣"],
]);

export const GLYPHS = new Set([
  "+", "-", "×", "÷", "*", "⍟", "⌈", "⌊", "|", "!", "○", "?",
  "<", "≤", "=", "≥", ">", "≠", "∧", "∨", "⍲", "⍱",
  "⍳", "⍴", ",", "⍪", "↑", "↓", "⌽", "⊖", "⍉", "⍋", "⍒",
  "∈", "∊", "∪", "∩", "~", "∼", "/", "\\", "⌿", "⍀",
  "¨", "∘", ".", "⍤", "⍣", "⍥", "⍢", "⍨", "⍠",
  "⊂", "⊃", "≡", "≢", "⍎", "⍕", "⌹", "⊥", "⊤", "⊣", "⊢",
  "⌷", "⍸", "⍷", "⊇", "⍁", "⍂", "⍦", "⌸", "⍧", "⍩",
  "⍫", "⍭", "⍮", "⍯", "⍰", "⍶", "⍹", "⍻", "⍽", "⍾", "⍿",
]);

export const OPERATOR_GLYPHS = new Set([
  "/", "\\", "⌿", "⍀", "¨", "⍨", "⍤", "⍣", "⍥", "⍢", "∘", ".",
]);

const CONTROL_WORDS = new Set([
  "if", "elseif", "else", "endif",
  "while", "endwhile",
  "repeat", "until",
  "for", "in", "endfor",
  "select", "case", "endselect",
  "return", "leave", "continue",
  "try", "catch", "endtry",
  "andif", "orif",
]);

function isNameStart(ch) {
  return /[A-Za-z_Δ∆]/.test(ch) || ch.codePointAt(0) > 127 && /\p{L}/u.test(ch);
}

function isNameChar(ch) {
  return /[A-Za-z0-9_Δ∆]/.test(ch) || ch.codePointAt(0) > 127 && /[\p{L}\p{N}]/u.test(ch);
}

function isDigit(ch) {
  return ch >= "0" && ch <= "9";
}

export class Token {
  constructor(type, value, position, text) {
    this.type = type;
    this.value = value;
    this.position = position;
    this.text = text;
  }
  toString() {
    return this.type + "(" + this.text + ")";
  }
}

export function tokenize(source) {
  const tokens = [];
  const text = String(source);
  let i = 0;
  let line = 1;
  let column = 1;
  const pos = () => ({ offset: i, line, column });
  const advance = (n = 1) => {
    for (let k = 0; k < n; k++) {
      if (text[i] === "\n") {
        line += 1;
        column = 1;
      } else {
        column += 1;
      }
      i += 1;
    }
  };
  const peek = (n = 0) => text[i + n] ?? "";

  while (i < text.length) {
    const ch = peek();
    const start = pos();
    if (ch === " " || ch === "\t" || ch === "\r") {
      advance();
      continue;
    }
    if (ch === "⍝" || ch === "#") {
      while (i < text.length && peek() !== "\n") advance();
      continue;
    }
    if (ch === "\n" || ch === "⋄") {
      tokens.push(new Token("diamond", "⋄", start, ch));
      advance();
      continue;
    }
    if (ch === ";") {
      tokens.push(new Token("semicolon", ";", start, ch));
      advance();
      continue;
    }
    if (ch === "(") {
      tokens.push(new Token("lparen", ch, start, ch));
      advance();
      continue;
    }
    if (ch === ")") {
      tokens.push(new Token("rparen", ch, start, ch));
      advance();
      continue;
    }
    if (ch === "[") {
      tokens.push(new Token("lbracket", ch, start, ch));
      advance();
      continue;
    }
    if (ch === "]") {
      tokens.push(new Token("rbracket", ch, start, ch));
      advance();
      continue;
    }
    if (ch === "{") {
      tokens.push(new Token("lbrace", ch, start, ch));
      advance();
      continue;
    }
    if (ch === "}") {
      tokens.push(new Token("rbrace", ch, start, ch));
      advance();
      continue;
    }
    if (ch === "←") {
      tokens.push(new Token("assign", ch, start, ch));
      advance();
      continue;
    }
    if (ch === "→") {
      tokens.push(new Token("goto", ch, start, ch));
      advance();
      continue;
    }
    if (ch === "⍬") {
      tokens.push(new Token("zilde", ch, start, ch));
      advance();
      continue;
    }
    if (ch === "⍺" || ch === "⍵") {
      // ⍺⍺ / ⍵⍵ are operator operands in a dop.
      if (peek(1) === ch) {
        tokens.push(new Token("name", ch + ch, start, ch + ch));
        advance(2);
      } else {
        tokens.push(new Token("name", ch, start, ch));
        advance();
      }
      continue;
    }
    if (ch === "∇") {
      tokens.push(new Token("nabla", ch, start, ch));
      advance();
      continue;
    }
    if (ch === "⎕" || ch === "⍞") {
      // System name: ⎕IO, ⎕PP, bare ⎕, or ⍞ (character input/output).
      let name = ch;
      advance();
      while (isNameChar(peek()) && peek() !== "") {
        name += peek();
        advance();
      }
      tokens.push(new Token("sysname", name, start, name));
      continue;
    }
    if (ch === ":") {
      // :If / :Else / ... control words, or a bare guard/label colon.
      let word = "";
      let j = 1;
      while (/[A-Za-z]/.test(peek(j))) {
        word += peek(j);
        j += 1;
      }
      if (word && CONTROL_WORDS.has(word.toLowerCase())) {
        tokens.push(new Token("control", word.toLowerCase(), start, ":" + word));
        advance(1 + word.length);
      } else if (word) {
        throw syntaxError("unknown control word :" + word, start);
      } else {
        tokens.push(new Token("colon", ":", start, ":"));
        advance();
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      advance();
      let value = "";
      let closed = false;
      while (i < text.length) {
        const c = peek();
        if (c === quote) {
          if (peek(1) === quote) {
            value += quote;
            advance(2);
            continue;
          }
          advance();
          closed = true;
          break;
        }
        if (c === "\n") break;
        if (quote === '"' && c === "\\") {
          const esc = peek(1);
          const escapes = { n: "\n", t: "\t", r: "\r", "\\": "\\", '"': '"', "0": "\0" };
          if (esc in escapes) {
            value += escapes[esc];
            advance(2);
            continue;
          }
          if (esc === "u") {
            const hex = text.slice(i + 2, i + 6);
            if (/^[0-9a-fA-F]{4}$/.test(hex)) {
              value += String.fromCharCode(parseInt(hex, 16));
              advance(6);
              continue;
            }
          }
        }
        value += c;
        advance();
      }
      if (!closed) throw syntaxError("unterminated character literal", start);
      tokens.push(new Token("string", value, start, quote + value + quote));
      continue;
    }
    // Numbers: ¯3, 3.14, .5, 1e¯3, 1E3, ∞, ¯∞
    const startsNumber =
      isDigit(ch) ||
      (ch === "¯" && (isDigit(peek(1)) || peek(1) === "." || peek(1) === "∞")) ||
      (ch === "." && isDigit(peek(1))) ||
      ch === "∞";
    if (startsNumber) {
      let raw = "";
      if (ch === "¯") {
        raw += "-";
        advance();
      }
      if (peek() === "∞") {
        raw += "Infinity";
        advance();
        tokens.push(new Token("number", Number(raw), start, raw));
        continue;
      }
      while (isDigit(peek())) {
        raw += peek();
        advance();
      }
      if (peek() === "." && isDigit(peek(1))) {
        raw += ".";
        advance();
        while (isDigit(peek())) {
          raw += peek();
          advance();
        }
      }
      if (peek() === "e" || peek() === "E") {
        const sign = peek(1);
        const after = sign === "¯" || sign === "-" || sign === "+" ? peek(2) : peek(1);
        if (isDigit(after)) {
          raw += "e";
          advance();
          if (peek() === "¯" || peek() === "-") {
            raw += "-";
            advance();
          } else if (peek() === "+") {
            advance();
          }
          while (isDigit(peek())) {
            raw += peek();
            advance();
          }
        }
      }
      const value = Number(raw);
      if (Number.isNaN(value)) throw syntaxError("bad number " + raw, start);
      tokens.push(new Token("number", value, start, raw));
      continue;
    }
    // ASCII digraphs (two characters) before single glyphs / names.
    const two = ch + peek(1);
    if (DIGRAPHS.has(two)) {
      const glyph = DIGRAPHS.get(two);
      if (glyph === "←") {
        tokens.push(new Token("assign", glyph, start, two));
      } else if (glyph === "⍬") {
        tokens.push(new Token("zilde", glyph, start, two));
      } else if (glyph === "⍺" || glyph === "⍵") {
        tokens.push(new Token("name", glyph, start, two));
      } else {
        tokens.push(new Token("glyph", glyph, start, two));
      }
      advance(2);
      continue;
    }
    if (GLYPHS.has(ch)) {
      tokens.push(new Token("glyph", ch, start, ch));
      advance();
      continue;
    }
    if (isNameStart(ch)) {
      let name = "";
      while (i < text.length && isNameChar(peek())) {
        name += peek();
        advance();
      }
      tokens.push(new Token("name", name, start, name));
      continue;
    }
    throw syntaxError("unexpected character " + JSON.stringify(ch), start);
  }
  tokens.push(new Token("eof", null, pos(), ""));
  return tokens;
}

export function describeToken(token) {
  if (!token || token.type === "eof") return "end of input";
  return JSON.stringify(token.text);
}
