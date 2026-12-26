// PawPHP lexer: HTML inline mode, <?php / <?= tags, heredoc/nowdoc,
// single/double quoted strings with interpolation, numbers, operators.
export class LexError extends Error {
  constructor(message, line, col) {
    super(`${message} on line ${line}`);
    this.line = line;
    this.col = col;
  }
}
const OPERATORS = [
  "?->", "===", "!==", "**=", "<<=", ">>=", "??=", "...", "<=>",
  "==", "!=", "<>", "<=", ">=", "**", ".=", "+=", "-=", "*=", "/=",
  "%=", "&=", "|=", "^=", "<<", ">>", "&&", "||", "??", "->", "=>",
  "::", "++", "--",
];
const SINGLE_OPS = new Set("+-*/%.<>=!?:;,()[]{}@&|^~$\\".split(""));
export class Lexer {
  constructor(source, options = {}) {
    this.src = String(source);
    this.pos = 0;
    this.line = 1;
    this.col = 1;
    this.tokens = [];
    this.startInPhp = Boolean(options.startInPhp);
    this.inPhp = this.startInPhp;
  }
  eof() {
    return this.pos >= this.src.length;
  }
  peek(offset = 0) {
    return this.src[this.pos + offset] || "";
  }
  startsWith(text) {
    return this.src.startsWith(text, this.pos);
  }
  advance(count = 1) {
    for (let i = 0; i < count; i++) {
      const ch = this.src[this.pos];
      this.pos += 1;
      if (ch === "\n") {
        this.line += 1;
        this.col = 1;
      } else {
        this.col += 1;
      }
    }
  }
  push(type, value, line, col, extra = {}) {
    this.tokens.push({ type, value, line, col, ...extra });
  }
  error(message) {
    throw new LexError(message, this.line, this.col);
  }
  tokenize() {
    while (!this.eof()) {
      if (!this.inPhp) {
        this.lexHtml();
      } else {
        this.lexPhpToken();
      }
    }
    this.push("eof", null, this.line, this.col);
    return this.tokens;
  }
  lexHtml() {
    const line = this.line;
    const col = this.col;
    const idxPhp = this.src.indexOf("<?php", this.pos);
    const idxEcho = this.src.indexOf("<?=", this.pos);
    let idx = -1;
    let isEcho = false;
    if (idxPhp >= 0 && (idxEcho < 0 || idxPhp <= idxEcho)) {
      idx = idxPhp;
    } else if (idxEcho >= 0) {
      idx = idxEcho;
      isEcho = true;
    }
    if (idx < 0) {
      const text = this.src.slice(this.pos);
      if (text.length > 0) this.push("html", text, line, col);
      this.advance(text.length);
      return;
    }
    if (idx > this.pos) {
      const text = this.src.slice(this.pos, idx);
      this.push("html", text, line, col);
      this.advance(text.length);
      return;
    }
    if (isEcho) {
      this.push("open_echo", "<?=", line, col);
      this.advance(3);
    } else {
      const after = this.src[this.pos + 5] || "";
      if (after !== "" && !/[\s]/.test(after)) {
        this.push("html", "<?php", line, col);
        this.advance(5);
        return;
      }
      this.push("open_tag", "<?php", line, col);
      this.advance(5);
    }
    this.inPhp = true;
  }
  skipWhitespaceAndComments() {
    for (;;) {
      const ch = this.peek();
      if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
        this.advance();
        continue;
      }
      if (this.startsWith("//") || ch === "#") {
        if (this.startsWith("#[")) {
          this.skipAttribute();
          continue;
        }
        while (!this.eof() && this.peek() !== "\n" && !this.startsWith("?>")) {
          this.advance();
        }
        continue;
      }
      if (this.startsWith("/*")) {
        const startLine = this.line;
        this.advance(2);
        let closed = false;
        while (!this.eof()) {
          if (this.startsWith("*/")) {
            this.advance(2);
            closed = true;
            break;
          }
          this.advance();
        }
        if (!closed) throw new LexError("Unterminated comment", startLine, 1);
        continue;
      }
      break;
    }
  }
  skipAttribute() {
    let depth = 0;
    this.advance();
    while (!this.eof()) {
      const ch = this.peek();
      if (ch === "[") depth += 1;
      if (ch === "]") {
        depth -= 1;
        this.advance();
        if (depth <= 0) return;
        continue;
      }
      if (ch === "'" || ch === '"') {
        const quote = ch;
        this.advance();
        while (!this.eof() && this.peek() !== quote) {
          if (this.peek() === "\\") this.advance();
          if (!this.eof()) this.advance();
        }
        if (!this.eof()) this.advance();
        continue;
      }
      this.advance();
    }
  }
  lexPhpToken() {
    this.skipWhitespaceAndComments();
    if (this.eof()) return;
    const line = this.line;
    const col = this.col;
    if (this.startsWith("?>")) {
      this.push("close_tag", "?>", line, col);
      this.advance(2);
      if (this.peek() === "\r" && this.peek(1) === "\n") this.advance(2);
      else if (this.peek() === "\n") this.advance();
      this.inPhp = false;
      return;
    }
    const ch = this.peek();
    if (ch === "$") {
      this.lexVariable(line, col);
      return;
    }
    if (ch === "'") {
      this.lexSingleQuoted(line, col);
      return;
    }
    if (ch === '"') {
      this.lexDoubleQuoted(line, col);
      return;
    }
    if (ch === "`") {
      this.lexBacktick(line, col);
      return;
    }
    if (this.startsWith("<<<")) {
      this.lexHeredoc(line, col);
      return;
    }
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(this.peek(1)))) {
      this.lexNumber(line, col);
      return;
    }
    if (/[A-Za-z_\u0080-\uFFFF]/.test(ch)) {
      this.lexIdentifier(line, col);
      return;
    }
    for (const op of OPERATORS) {
      if (this.startsWith(op)) {
        this.push("op", op, line, col);
        this.advance(op.length);
        return;
      }
    }
    if (SINGLE_OPS.has(ch)) {
      this.push("op", ch, line, col);
      this.advance();
      return;
    }
    this.error(`Unexpected character ${JSON.stringify(ch)}`);
  }
  lexVariable(line, col) {
    let dollars = 0;
    while (this.peek() === "$") {
      dollars += 1;
      this.advance();
    }
    if (this.peek() === "{") {
      this.advance();
      let depth = 1;
      let inner = "";
      while (!this.eof() && depth > 0) {
        const c = this.peek();
        if (c === "{") depth += 1;
        if (c === "}") {
          depth -= 1;
          if (depth === 0) {
            this.advance();
            break;
          }
        }
        inner += c;
        this.advance();
      }
      this.push("var_expr", inner, line, col, { dollars });
      return;
    }
    let name = "";
    while (!this.eof() && /[A-Za-z0-9_\u0080-\uFFFF]/.test(this.peek())) {
      name += this.peek();
      this.advance();
    }
    if (name === "" || /^[0-9]/.test(name)) {
      if (dollars === 1) {
        this.push("op", "$", line, col);
        return;
      }
      this.error("Invalid variable name");
    }
    this.push("var", name, line, col, { dollars });
  }
  lexIdentifier(line, col) {
    let name = "";
    while (!this.eof() && /[A-Za-z0-9_\u0080-\uFFFF]/.test(this.peek())) {
      name += this.peek();
      this.advance();
    }
    this.push("ident", name, line, col);
  }
  lexNumber(line, col) {
    const start = this.pos;
    let isFloat = false;
    if (this.startsWith("0x") || this.startsWith("0X")) {
      this.advance(2);
      let digits = "";
      while (/[0-9a-fA-F_]/.test(this.peek())) {
        digits += this.peek();
        this.advance();
      }
      const value = parseInt(digits.replace(/_/g, ""), 16);
      this.push("number", value, line, col, { raw: this.src.slice(start, this.pos) });
      return;
    }
    if (this.startsWith("0b") || this.startsWith("0B")) {
      this.advance(2);
      let digits = "";
      while (/[01_]/.test(this.peek())) {
        digits += this.peek();
        this.advance();
      }
      const value = parseInt(digits.replace(/_/g, ""), 2);
      this.push("number", value, line, col, { raw: this.src.slice(start, this.pos) });
      return;
    }
    if (this.startsWith("0o") || this.startsWith("0O")) {
      this.advance(2);
      let digits = "";
      while (/[0-7_]/.test(this.peek())) {
        digits += this.peek();
        this.advance();
      }
      const value = parseInt(digits.replace(/_/g, ""), 8);
      this.push("number", value, line, col, { raw: this.src.slice(start, this.pos) });
      return;
    }
    let text = "";
    while (/[0-9_]/.test(this.peek())) {
      text += this.peek();
      this.advance();
    }
    if (this.peek() === "." && this.peek(1) !== ".") {
      const after = this.peek(1);
      if (/[0-9]/.test(after) || text !== "") {
        if (!(after === "" || /[\s;,\])}]/.test(after)) || /[0-9]/.test(after)) {
          isFloat = true;
          text += ".";
          this.advance();
          while (/[0-9_]/.test(this.peek())) {
            text += this.peek();
            this.advance();
          }
        }
      }
    }
    if (this.peek() === "e" || this.peek() === "E") {
      let look = 1;
      if (this.peek(look) === "+" || this.peek(look) === "-") look += 1;
      if (/[0-9]/.test(this.peek(look))) {
        isFloat = true;
        text += this.peek();
        this.advance();
        if (this.peek() === "+" || this.peek() === "-") {
          text += this.peek();
          this.advance();
        }
        while (/[0-9_]/.test(this.peek())) {
          text += this.peek();
          this.advance();
        }
      }
    }
    const cleaned = text.replace(/_/g, "");
    let value;
    if (!isFloat && /^0[0-7]+$/.test(cleaned)) {
      value = parseInt(cleaned, 8);
    } else if (isFloat) {
      value = parseFloat(cleaned);
    } else {
      value = parseInt(cleaned, 10);
    }
    this.push("number", value, line, col, { raw: text, isFloat });
  }
  lexSingleQuoted(line, col) {
    this.advance();
    let out = "";
    while (!this.eof()) {
      const ch = this.peek();
      if (ch === "\\") {
        const next = this.peek(1);
        if (next === "'" || next === "\\") {
          out += next;
          this.advance(2);
        } else {
          out += ch;
          this.advance();
        }
        continue;
      }
      if (ch === "'") {
        this.advance();
        this.push("string", out, line, col);
        return;
      }
      out += ch;
      this.advance();
    }
    throw new LexError("Unterminated single-quoted string", line, col);
  }
  readEscape() {
    const ch = this.peek();
    const simple = {
      n: "\n", r: "\r", t: "\t", v: "\v", e: "\x1b", f: "\f",
      "\\": "\\", $: "$", '"': '"', "`": "`",
    };
    if (Object.prototype.hasOwnProperty.call(simple, ch)) {
      this.advance();
      return simple[ch];
    }
    if (ch === "x") {
      this.advance();
      let hex = "";
      while (hex.length < 2 && /[0-9a-fA-F]/.test(this.peek())) {
        hex += this.peek();
        this.advance();
      }
      if (hex === "") return "\\x";
      return String.fromCharCode(parseInt(hex, 16));
    }
    if (ch === "u" && this.peek(1) === "{") {
      this.advance(2);
      let hex = "";
      while (!this.eof() && this.peek() !== "}") {
        hex += this.peek();
        this.advance();
      }
      if (this.peek() === "}") this.advance();
      const code = parseInt(hex, 16);
      if (Number.isNaN(code)) return "";
      return String.fromCodePoint(code);
    }
    if (/[0-7]/.test(ch)) {
      let oct = "";
      while (oct.length < 3 && /[0-7]/.test(this.peek())) {
        oct += this.peek();
        this.advance();
      }
      return String.fromCharCode(parseInt(oct, 8) & 0xff);
    }
    return "\\" + ch;
  }
  lexDoubleQuoted(line, col) {
    this.advance();
    const parts = this.readInterpolated('"', line);
    this.emitStringParts(parts, line, col);
  }
  lexBacktick(line, col) {
    this.advance();
    const parts = this.readInterpolated("`", line);
    const tokenParts = parts;
    this.push("backtick", tokenParts, line, col);
  }
  emitStringParts(parts, line, col) {
    const hasInterp = parts.some((p) => p.kind !== "lit");
    if (!hasInterp) {
      const text = parts.map((p) => p.value).join("");
      this.push("string", text, line, col);
    } else {
      this.push("interp", parts, line, col);
    }
  }
  readInterpolated(endChar, startLine) {
    const parts = [];
    let lit = "";
    const flush = () => {
      if (lit !== "") {
        parts.push({ kind: "lit", value: lit });
        lit = "";
      }
    };
    while (!this.eof()) {
      const ch = this.peek();
      if (ch === endChar) {
        this.advance();
        flush();
        return parts;
      }
      if (ch === "\\") {
        this.advance();
        if (this.eof()) {
          lit += "\\";
          break;
        }
        const before = this.pos;
        const decoded = this.readEscape();
        if (decoded.startsWith("\\") && decoded.length === 2 && this.pos === before) {
          lit += decoded;
          this.advance();
        } else {
          lit += decoded;
        }
        continue;
      }
      if (ch === "$" && this.peek(1) === "{") {
        flush();
        this.advance(2);
        const inner = this.readBraced();
        parts.push({ kind: "expr", source: "$" + inner });
        continue;
      }
      if (ch === "{" && this.peek(1) === "$") {
        flush();
        this.advance();
        const inner = this.readBraced();
        parts.push({ kind: "expr", source: inner });
        continue;
      }
      if (ch === "$" && /[A-Za-z_\u0080-\uFFFF]/.test(this.peek(1))) {
        flush();
        parts.push(this.readSimpleInterpolation());
        continue;
      }
      lit += ch;
      this.advance();
    }
    throw new LexError("Unterminated string", startLine, 1);
  }
  readBraced() {
    let depth = 1;
    let inner = "";
    while (!this.eof() && depth > 0) {
      const c = this.peek();
      if (c === "'" || c === '"') {
        const quote = c;
        inner += c;
        this.advance();
        while (!this.eof() && this.peek() !== quote) {
          if (this.peek() === "\\") {
            inner += this.peek();
            this.advance();
          }
          if (!this.eof()) {
            inner += this.peek();
            this.advance();
          }
        }
        if (!this.eof()) {
          inner += this.peek();
          this.advance();
        }
        continue;
      }
      if (c === "{") depth += 1;
      if (c === "}") {
        depth -= 1;
        if (depth === 0) {
          this.advance();
          break;
        }
      }
      inner += c;
      this.advance();
    }
    return inner;
  }
  readSimpleInterpolation() {
    this.advance();
    let name = "";
    while (/[A-Za-z0-9_\u0080-\uFFFF]/.test(this.peek())) {
      name += this.peek();
      this.advance();
    }
    let index = null;
    let prop = null;
    if (this.peek() === "[" ) {
      this.advance();
      let keyText = "";
      while (!this.eof() && this.peek() !== "]") {
        keyText += this.peek();
        this.advance();
      }
      if (this.peek() === "]") this.advance();
      keyText = keyText.trim();
      if (/^-?\d+$/.test(keyText)) index = { kind: "lit", value: parseInt(keyText, 10) };
      else if (/^\$/.test(keyText)) index = { kind: "var", name: keyText.slice(1) };
      else index = { kind: "lit", value: keyText.replace(/^['"]|['"]$/g, "") };
    } else if (this.startsWith("->")) {
      this.advance(2);
      let propName = "";
      while (/[A-Za-z0-9_]/.test(this.peek())) {
        propName += this.peek();
        this.advance();
      }
      prop = propName;
    }
    return { kind: "var", name, index, prop };
  }
  lexHeredoc(line, col) {
    this.advance(3);
    while (this.peek() === " " || this.peek() === "\t") this.advance();
    let nowdoc = false;
    let label = "";
    if (this.peek() === "'" || this.peek() === '"') {
      const quote = this.peek();
      nowdoc = quote === "'";
      this.advance();
      while (!this.eof() && this.peek() !== quote) {
        label += this.peek();
        this.advance();
      }
      if (this.peek() === quote) this.advance();
    } else {
      while (/[A-Za-z0-9_]/.test(this.peek())) {
        label += this.peek();
        this.advance();
      }
    }
    if (label === "") this.error("Invalid heredoc label");
    while (!this.eof() && this.peek() !== "\n") {
      if (this.peek() === "\r") {
        this.advance();
        continue;
      }
      this.error("Heredoc label must be followed by newline");
    }
    if (this.peek() === "\n") this.advance();
    const bodyLines = [];
    let indent = null;
    for (;;) {
      if (this.eof()) throw new LexError(`Unterminated heredoc ${label}`, line, col);
      let lineText = "";
      while (!this.eof() && this.peek() !== "\n") {
        lineText += this.peek();
        this.advance();
      }
      const hasNewline = this.peek() === "\n";
      if (hasNewline) this.advance();
      const trimmed = lineText.trim();
      const endMatch = new RegExp(`^${label}(?![A-Za-z0-9_])`).exec(trimmed);
      if (endMatch) {
        const leading = /^[ \t]*/.exec(lineText)[0];
        indent = leading;
        const rest = trimmed.slice(label.length);
        if (rest.startsWith(";")) {
          this.pushHeredocBody(bodyLines, indent, nowdoc, line, col);
          this.push("op", ";", this.line, this.col);
          return;
        }
        if (rest !== "") {
          const restPos = lineText.indexOf(label) + label.length;
          const tail = lineText.slice(restPos);
          this.pushHeredocBody(bodyLines, indent, nowdoc, line, col);
          this.rewindTail(tail);
          return;
        }
        this.pushHeredocBody(bodyLines, indent, nowdoc, line, col);
        return;
      }
      bodyLines.push(lineText);
    }
  }
  rewindTail(tail) {
    for (const ch of tail) {
      this.pos -= 1;
      this.col -= 1;
      void ch;
    }
  }
  pushHeredocBody(bodyLines, indent, nowdoc, line, col) {
    let lines = bodyLines.slice();
    if (indent) {
      lines = lines.map((l) => {
        if (l.startsWith(indent)) return l.slice(indent.length);
        return l.replace(/^[ \t]+/, "");
      });
    }
    const body = lines.join("\n");
    if (nowdoc) {
      this.push("string", body, line, col);
      return;
    }
    const sub = new Lexer('"' + body.replace(/"/g, '\\"') + '"', { startInPhp: true });
    const parts = sub.readInterpolatedBody(body);
    this.emitStringParts(parts, line, col);
  }
}
Lexer.prototype.readInterpolatedBody = function readInterpolatedBody(body) {
  const lexer = new Lexer(body, { startInPhp: true });
  const parts = [];
  let lit = "";
  const flush = () => {
    if (lit !== "") {
      parts.push({ kind: "lit", value: lit });
      lit = "";
    }
  };
  while (!lexer.eof()) {
    const ch = lexer.peek();
    if (ch === "\\") {
      lexer.advance();
      if (lexer.eof()) {
        lit += "\\";
        break;
      }
      const before = lexer.pos;
      const decoded = lexer.readEscape();
      if (decoded.startsWith("\\") && decoded.length === 2 && lexer.pos === before) {
        lit += decoded;
        lexer.advance();
      } else {
        lit += decoded;
      }
      continue;
    }
    if (ch === "$" && lexer.peek(1) === "{") {
      flush();
      lexer.advance(2);
      parts.push({ kind: "expr", source: "$" + lexer.readBraced() });
      continue;
    }
    if (ch === "{" && lexer.peek(1) === "$") {
      flush();
      lexer.advance();
      parts.push({ kind: "expr", source: lexer.readBraced() });
      continue;
    }
    if (ch === "$" && /[A-Za-z_\u0080-\uFFFF]/.test(lexer.peek(1))) {
      flush();
      parts.push(lexer.readSimpleInterpolation());
      continue;
    }
    lit += ch;
    lexer.advance();
  }
  flush();
  return parts;
};
export function tokenize(source, options = {}) {
  const lexer = new Lexer(source, options);
  return lexer.tokenize();
}
export function looksLikePhp(source) {
  const text = String(source);
  return text.includes("<?php") || text.includes("<?=");
}
export function stripOpenTag(source) {
  let text = String(source).trimStart();
  if (text.startsWith("<?php")) text = text.slice(5);
  else if (text.startsWith("<?=")) text = "echo " + text.slice(3);
  if (text.trimEnd().endsWith("?>")) {
    text = text.trimEnd().slice(0, -2);
  }
  return text;
}
