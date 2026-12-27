import { PawSyntaxError } from "./errors.mjs";
export const KEYWORDS = new Set([
  "alias", "and", "begin", "BEGIN", "break", "case", "class", "def",
  "defined?", "do", "else", "elsif", "end", "END", "ensure", "false",
  "for", "if", "in", "module", "next", "nil", "not", "or", "redo",
  "rescue", "retry", "return", "self", "super", "then", "true",
  "undef", "unless", "until", "when", "while", "yield", "__FILE__",
  "__LINE__", "__method__", "__dir__",
]);
const OPERATORS = [
  "<=>", "===", "**=", "<<=", ">>=", "...", "&&=", "||=", "==", "!=",
  "<=", ">=", "&&", "||", "+=", "-=", "*=", "/=", "%=", "&=", "|=",
  "^=", "**", "<<", ">>", "=~", "!~", "=>", "->", "&.", "::", "..",
];
const SINGLE = new Set("+-*/%<>=!&|^~?:;,.()[]{}|".split(""));
export class Token {
  constructor(type, value, line, column, raw) {
    this.type = type;
    this.value = value;
    this.line = line;
    this.column = column;
    this.raw = raw ?? value;
  }
}
export class Lexer {
  constructor(source, filename = "(pawruby)") {
    this.source = String(source);
    this.filename = filename;
    this.pos = 0;
    this.line = 1;
    this.column = 1;
    this.tokens = [];
    this.heredocs = [];
    this.atLineStart = true;
  }
  error(message, line = this.line, column = this.column) {
    return new PawSyntaxError(message, {
      line,
      column,
      source: this.source,
      filename: this.filename,
    });
  }
  peek(offset = 0) {
    return this.source[this.pos + offset] ?? "";
  }
  startsWith(text) {
    return this.source.startsWith(text, this.pos);
  }
  advance(count = 1) {
    let taken = "";
    for (let i = 0; i < count && this.pos < this.source.length; i += 1) {
      const ch = this.source[this.pos];
      taken += ch;
      this.pos += 1;
      if (ch === "\n") {
        this.line += 1;
        this.column = 1;
        this.atLineStart = true;
      } else {
        this.column += 1;
        if (ch !== " " && ch !== "\t" && ch !== "\r") {
          this.atLineStart = false;
        }
      }
    }
    return taken;
  }
  emit(type, value, line, column, raw) {
    const token = new Token(type, value, line, column, raw);
    this.tokens.push(token);
    return token;
  }
  lastSignificant() {
    for (let i = this.tokens.length - 1; i >= 0; i -= 1) {
      if (this.tokens[i].type !== "nl") {
        return this.tokens[i];
      }
    }
    return null;
  }
  valueCanFollow() {
    const last = this.lastSignificant();
    if (!last) {
      return true;
    }
    if (last.type === "op") {
      return last.value !== ")" && last.value !== "]" && last.value !== "}";
    }
    if (last.type === "keyword") {
      return !["end", "self", "true", "false", "nil", "__FILE__", "__LINE__"].includes(last.value);
    }
    return false;
  }
  tokenize() {
    while (this.pos < this.source.length) {
      this.lexOne();
    }
    this.flushHeredocs();
    this.emit("eof", null, this.line, this.column, "");
    return this.tokens;
  }
  lexOne() {
    const ch = this.peek();
    const line = this.line;
    const column = this.column;
    if (ch === " " || ch === "\t" || ch === "\r") {
      this.advance();
      return;
    }
    if (ch === "\\" && this.peek(1) === "\n") {
      this.advance(2);
      return;
    }
    if (this.atLineStart && this.startsWith("=begin")) {
      this.lexBlockComment();
      return;
    }
    if (this.atLineStart && this.startsWith("__END__")) {
      this.pos = this.source.length;
      return;
    }
    if (ch === "#") {
      while (this.pos < this.source.length && this.peek() !== "\n") {
        this.advance();
      }
      return;
    }
    if (ch === "\n" || ch === ";") {
      this.advance();
      this.flushHeredocs();
      const last = this.tokens[this.tokens.length - 1];
      if (last && last.type !== "nl") {
        this.emit("nl", "\n", line, column, ch);
      }
      return;
    }
    if (/[0-9]/.test(ch)) {
      this.lexNumber();
      return;
    }
    if (ch === '"' || ch === "'") {
      const parts = this.lexQuoted(ch, ch === '"');
      this.emit("string", parts, line, column, ch);
      return;
    }
    if (ch === "`") {
      const parts = this.lexQuoted("`", true);
      this.emit("xstring", parts, line, column, "`");
      return;
    }
    if (ch === "%" && this.valueCanFollow() && this.lexPercentLiteral()) {
      return;
    }
    if (ch === "/" && this.valueCanFollow()) {
      this.lexRegexp();
      return;
    }
    if (ch === ":" && this.tryLexSymbol()) {
      return;
    }
    if (ch === "@") {
      this.lexInstanceVariable();
      return;
    }
    if (ch === "$") {
      this.lexGlobalVariable();
      return;
    }
    if (/[A-Za-z_]/.test(ch)) {
      this.lexWord();
      return;
    }
    if (this.tryLexHeredocStart()) {
      return;
    }
    for (const op of OPERATORS) {
      if (this.startsWith(op)) {
        this.advance(op.length);
        this.emit("op", op, line, column, op);
        return;
      }
    }
    if (SINGLE.has(ch)) {
      this.advance();
      this.emit("op", ch, line, column, ch);
      return;
    }
    throw this.error(`unexpected character ${JSON.stringify(ch)}`, line, column);
  }
  lexBlockComment() {
    while (this.pos < this.source.length) {
      const lineStart = this.pos;
      while (this.pos < this.source.length && this.peek() !== "\n") {
        this.advance();
      }
      const text = this.source.slice(lineStart, this.pos);
      if (this.peek() === "\n") {
        this.advance();
      }
      if (text.startsWith("=end")) {
        break;
      }
    }
  }
  lexNumber() {
    const line = this.line;
    const column = this.column;
    let raw = "";
    let isFloat = false;
    if (this.startsWith("0x") || this.startsWith("0X")) {
      raw += this.advance(2);
      while (/[0-9a-fA-F_]/.test(this.peek())) {
        raw += this.advance();
      }
      const value = parseInt(raw.slice(2).replace(/_/g, ""), 16);
      this.emit("int", value, line, column, raw);
      return;
    }
    if (this.startsWith("0b") || this.startsWith("0B")) {
      raw += this.advance(2);
      while (/[01_]/.test(this.peek())) {
        raw += this.advance();
      }
      const value = parseInt(raw.slice(2).replace(/_/g, ""), 2);
      this.emit("int", value, line, column, raw);
      return;
    }
    if (this.startsWith("0o") || this.startsWith("0O")) {
      raw += this.advance(2);
      while (/[0-7_]/.test(this.peek())) {
        raw += this.advance();
      }
      const value = parseInt(raw.slice(2).replace(/_/g, ""), 8);
      this.emit("int", value, line, column, raw);
      return;
    }
    while (/[0-9_]/.test(this.peek())) {
      raw += this.advance();
    }
    if (this.peek() === "." && /[0-9]/.test(this.peek(1))) {
      isFloat = true;
      raw += this.advance();
      while (/[0-9_]/.test(this.peek())) {
        raw += this.advance();
      }
    }
    if (this.peek() === "e" || this.peek() === "E") {
      const next = this.peek(1);
      const afterSign = this.peek(2);
      if (/[0-9]/.test(next) || ((next === "+" || next === "-") && /[0-9]/.test(afterSign))) {
        isFloat = true;
        raw += this.advance();
        if (this.peek() === "+" || this.peek() === "-") {
          raw += this.advance();
        }
        while (/[0-9_]/.test(this.peek())) {
          raw += this.advance();
        }
      }
    }
    const clean = raw.replace(/_/g, "");
    if (isFloat) {
      this.emit("float", parseFloat(clean), line, column, raw);
    } else {
      this.emit("int", parseInt(clean, 10), line, column, raw);
    }
  }
  readEscape(inDouble) {
    const ch = this.peek();
    if (ch === "") {
      return "\\";
    }
    this.advance();
    switch (ch) {
      case "n": return "\n";
      case "t": return "\t";
      case "r": return "\r";
      case "s": return " ";
      case "0": return "\0";
      case "a": return "\x07";
      case "b": return "\b";
      case "e": return "\x1b";
      case "f": return "\f";
      case "v": return "\v";
      case "\\": return "\\";
      case '"': return '"';
      case "'": return "'";
      case "`": return "`";
      case "#": return "#";
      case "u": return this.readUnicodeEscape();
      case "x": return this.readHexEscape();
      case "\n": return "";
      default:
        if (!inDouble) {
          return "\\" + ch;
        }
        return ch;
    }
  }
  readUnicodeEscape() {
    if (this.peek() === "{") {
      this.advance();
      let hex = "";
      while (this.peek() && this.peek() !== "}") {
        hex += this.advance();
      }
      if (this.peek() === "}") {
        this.advance();
      }
      const points = hex.trim().split(/\s+/).filter(Boolean);
      return points.map((point) => String.fromCodePoint(parseInt(point, 16))).join("");
    }
    let hex = "";
    for (let i = 0; i < 4 && /[0-9a-fA-F]/.test(this.peek()); i += 1) {
      hex += this.advance();
    }
    if (!hex) {
      return "u";
    }
    return String.fromCharCode(parseInt(hex, 16));
  }
  readHexEscape() {
    let hex = "";
    for (let i = 0; i < 2 && /[0-9a-fA-F]/.test(this.peek()); i += 1) {
      hex += this.advance();
    }
    if (!hex) {
      return "x";
    }
    return String.fromCharCode(parseInt(hex, 16));
  }
  readInterpolation() {
    const line = this.line;
    const column = this.column;
    this.advance(2);
    let depth = 1;
    let source = "";
    while (this.pos < this.source.length) {
      const ch = this.peek();
      if (ch === '"' || ch === "'") {
        source += this.readRawQuoted(ch);
        continue;
      }
      if (ch === "{") {
        depth += 1;
        source += this.advance();
        continue;
      }
      if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          this.advance();
          return { kind: "expr", source, line, column };
        }
        source += this.advance();
        continue;
      }
      source += this.advance();
    }
    throw this.error("unterminated interpolation", line, column);
  }
  readRawQuoted(quote) {
    let raw = this.advance();
    while (this.pos < this.source.length) {
      const ch = this.peek();
      raw += this.advance();
      if (ch === "\\" && this.pos < this.source.length) {
        raw += this.advance();
        continue;
      }
      if (quote === '"' && ch === "#" && this.peek() === "{") {
        let depth = 1;
        raw += this.advance();
        while (this.pos < this.source.length && depth > 0) {
          const inner = this.peek();
          raw += this.advance();
          if (inner === "{") depth += 1;
          if (inner === "}") depth -= 1;
        }
        continue;
      }
      if (ch === quote) {
        break;
      }
    }
    return raw;
  }
  lexQuoted(quote, interpolate) {
    const startLine = this.line;
    const startColumn = this.column;
    this.advance();
    const parts = [];
    let text = "";
    const flush = () => {
      if (text.length > 0) {
        parts.push({ kind: "text", value: text });
        text = "";
      }
    };
    while (this.pos < this.source.length) {
      const ch = this.peek();
      if (ch === quote) {
        this.advance();
        flush();
        if (parts.length === 0) {
          parts.push({ kind: "text", value: "" });
        }
        return parts;
      }
      if (interpolate && ch === "#" && this.peek(1) === "{") {
        flush();
        parts.push(this.readInterpolation());
        continue;
      }
      if (interpolate && ch === "#" && (this.peek(1) === "@" || this.peek(1) === "$")) {
        flush();
        const line = this.line;
        const column = this.column;
        this.advance();
        let name = this.advance();
        if (name === "@" && this.peek() === "@") {
          name += this.advance();
        }
        while (/[A-Za-z0-9_]/.test(this.peek())) {
          name += this.advance();
        }
        parts.push({ kind: "expr", source: name, line, column });
        continue;
      }
      if (ch === "\\") {
        this.advance();
        if (!interpolate && this.peek() !== "'" && this.peek() !== "\\") {
          text += "\\";
          continue;
        }
        text += this.readEscape(interpolate);
        continue;
      }
      text += this.advance();
    }
    throw this.error("unterminated string", startLine, startColumn);
  }
  lexRegexp() {
    const line = this.line;
    const column = this.column;
    this.advance();
    const parts = [];
    let text = "";
    let inClass = false;
    const flush = () => {
      if (text.length > 0) {
        parts.push({ kind: "text", value: text });
        text = "";
      }
    };
    while (this.pos < this.source.length) {
      const ch = this.peek();
      if (ch === "/" && !inClass) {
        this.advance();
        flush();
        let flags = "";
        while (/[imxounse]/.test(this.peek())) {
          flags += this.advance();
        }
        this.emit("regexp", { parts, flags }, line, column, "/");
        return;
      }
      if (ch === "\n") {
        throw this.error("unterminated regexp", line, column);
      }
      if (ch === "#" && this.peek(1) === "{") {
        flush();
        parts.push(this.readInterpolation());
        continue;
      }
      if (ch === "\\") {
        text += this.advance();
        if (this.pos < this.source.length) {
          text += this.advance();
        }
        continue;
      }
      if (ch === "[") {
        inClass = true;
      }
      if (ch === "]") {
        inClass = false;
      }
      text += this.advance();
    }
    throw this.error("unterminated regexp", line, column);
  }
  tryLexSymbol() {
    const line = this.line;
    const column = this.column;
    const next = this.peek(1);
    if (next === '"' || next === "'") {
      this.advance();
      const parts = this.lexQuoted(next, next === '"');
      this.emit("symbol", parts, line, column, ":");
      return true;
    }
    if (/[A-Za-z_]/.test(next) || next === "@" || next === "$") {
      const previous = this.lastSignificant();
      if (previous && ["ident", "const", "int", "float", "string", "symbol"].includes(previous.type)) {
        const previousEnd = previous.column + String(previous.raw ?? previous.value).length;
        const spaceBefore = previous.line < line || previousEnd < column;
        if (!spaceBefore) {
          return false;
        }
        if (previous.type === "ident" || previous.type === "const") {
          const afterName = /^:[A-Za-z_]\w*/.exec(this.source.slice(this.pos));
          const following = afterName ? this.source[this.pos + afterName[0].length] : "";
          if (following === ":" && this.source[this.pos + afterName[0].length + 1] !== ":") {
            return false;
          }
        }
      }
      if (previous && previous.type === "op" && [")", "]", "}"].includes(previous.value)) {
        const previousEnd = previous.column + 1;
        if (previous.line === line && previousEnd >= column) {
          return false;
        }
      }
      this.advance();
      let name = "";
      if (this.peek() === "@") {
        name += this.advance();
        if (this.peek() === "@") {
          name += this.advance();
        }
      } else if (this.peek() === "$") {
        name += this.advance();
      }
      while (/[A-Za-z0-9_]/.test(this.peek())) {
        name += this.advance();
      }
      if (this.peek() === "?" || this.peek() === "!") {
        name += this.advance();
      } else if (this.peek() === "=" && this.peek(1) !== "=" && this.peek(1) !== ">" && this.peek(1) !== "~") {
        const after = this.peek(1);
        if (after === "" || /[\s,)\]}]/.test(after)) {
          name += this.advance();
        }
      }
      this.emit("symbol", [{ kind: "text", value: name }], line, column, `:${name}`);
      return true;
    }
    const operators = ["<=>", "===", "==", "!=", "<=", ">=", "**", "<<", ">>", "=~", "[]=", "[]", "+", "-", "*", "/", "%", "<", ">", "!", "~", "&", "|", "^", "`"];
    for (const op of operators) {
      if (this.source.startsWith(op, this.pos + 1)) {
        const after = this.source[this.pos + 1 + op.length] || "";
        if (after === "" || /[\s,)\]}]/.test(after)) {
          this.advance(1 + op.length);
          this.emit("symbol", [{ kind: "text", value: op }], line, column, `:${op}`);
          return true;
        }
      }
    }
    return false;
  }
  lexInstanceVariable() {
    const line = this.line;
    const column = this.column;
    let name = this.advance();
    let kind = "ivar";
    if (this.peek() === "@") {
      name += this.advance();
      kind = "cvar";
    }
    if (!/[A-Za-z_]/.test(this.peek())) {
      throw this.error("invalid instance variable name", line, column);
    }
    while (/[A-Za-z0-9_]/.test(this.peek())) {
      name += this.advance();
    }
    this.emit(kind, name, line, column, name);
  }
  lexGlobalVariable() {
    const line = this.line;
    const column = this.column;
    let name = this.advance();
    const ch = this.peek();
    if (/[A-Za-z_]/.test(ch)) {
      while (/[A-Za-z0-9_]/.test(this.peek())) {
        name += this.advance();
      }
    } else if (/[0-9]/.test(ch)) {
      while (/[0-9]/.test(this.peek())) {
        name += this.advance();
      }
    } else if ("~&`'+!@/\\,;.<>_*$?:\"".includes(ch) && ch !== "") {
      name += this.advance();
    } else {
      throw this.error("invalid global variable name", line, column);
    }
    this.emit("gvar", name, line, column, name);
  }
  lexWord() {
    const line = this.line;
    const column = this.column;
    let name = "";
    while (/[A-Za-z0-9_]/.test(this.peek())) {
      name += this.advance();
    }
    if (name === "defined" && this.peek() === "?") {
      name += this.advance();
      this.emit("keyword", "defined?", line, column, name);
      return;
    }
    const suffix = this.peek();
    const previous = this.lastSignificant();
    const afterDot = previous && previous.type === "op" && (previous.value === "." || previous.value === "&.");
    if ((suffix === "?" || suffix === "!") && (!KEYWORDS.has(name) || afterDot)) {
      const after = this.peek(1);
      if (after !== "=") {
        name += this.advance();
      }
    }
    if (KEYWORDS.has(name)) {
      this.emit("keyword", name, line, column, name);
      return;
    }
    if (/^[A-Z]/.test(name)) {
      this.emit("const", name, line, column, name);
      return;
    }
    this.emit("ident", name, line, column, name);
  }
  lexPercentLiteral() {
    const line = this.line;
    const column = this.column;
    const kind = this.peek(1);
    const openers = { "(": ")", "[": "]", "{": "}", "<": ">" };
    let mode = null;
    let open = null;
    let index = 1;
    if ("wWiIqQr".includes(kind) && openers[this.peek(2)]) {
      mode = kind;
      open = this.peek(2);
      index = 2;
    } else if (openers[kind]) {
      mode = "Q";
      open = kind;
      index = 1;
    } else if ("wWiIqQr".includes(kind) && /[^A-Za-z0-9\s]/.test(this.peek(2))) {
      mode = kind;
      open = this.peek(2);
      index = 2;
    } else {
      return false;
    }
    const close = openers[open] || open;
    this.advance(index + 1);
    const interpolate = mode === "W" || mode === "I" || mode === "Q" || mode === "r";
    const parts = [];
    let text = "";
    let depth = 0;
    const flush = () => {
      if (text.length > 0) {
        parts.push({ kind: "text", value: text });
        text = "";
      }
    };
    while (this.pos < this.source.length) {
      const ch = this.peek();
      if (interpolate && ch === "#" && this.peek(1) === "{") {
        flush();
        parts.push(this.readInterpolation());
        continue;
      }
      if (ch === "\\") {
        this.advance();
        const escaped = this.peek();
        if (escaped === open || escaped === close || escaped === "\\") {
          text += this.advance();
        } else if (interpolate) {
          text += this.readEscape(true);
        } else {
          text += "\\";
        }
        continue;
      }
      if (open !== close && ch === open) {
        depth += 1;
        text += this.advance();
        continue;
      }
      if (ch === close) {
        if (depth === 0) {
          this.advance();
          flush();
          this.emitPercent(mode, parts, line, column);
          return true;
        }
        depth -= 1;
        text += this.advance();
        continue;
      }
      text += this.advance();
    }
    throw this.error("unterminated percent literal", line, column);
  }
  emitPercent(mode, parts, line, column) {
    if (mode === "w" || mode === "W" || mode === "i" || mode === "I") {
      const words = [];
      let current = null;
      for (const part of parts) {
        if (part.kind === "text") {
          const chunks = part.value.split(/(\s+)/);
          for (const chunk of chunks) {
            if (/^\s+$/.test(chunk)) {
              if (current) {
                words.push(current);
                current = null;
              }
            } else if (chunk.length > 0) {
              if (!current) {
                current = [];
              }
              current.push({ kind: "text", value: chunk });
            }
          }
        } else {
          if (!current) {
            current = [];
          }
          current.push(part);
        }
      }
      if (current) {
        words.push(current);
      }
      const tokenType = mode === "i" || mode === "I" ? "symbolArray" : "wordArray";
      this.emit(tokenType, words, line, column, `%${mode}`);
      return;
    }
    if (mode === "r") {
      let flags = "";
      while (/[imxounse]/.test(this.peek())) {
        flags += this.advance();
      }
      this.emit("regexp", { parts, flags }, line, column, "%r");
      return;
    }
    if (parts.length === 0) {
      parts.push({ kind: "text", value: "" });
    }
    this.emit("string", parts, line, column, `%${mode}`);
  }
  tryLexHeredocStart() {
    if (!this.startsWith("<<")) {
      return false;
    }
    if (!this.valueCanFollow()) {
      return false;
    }
    const match = /^<<([~-]?)(['"]?)([A-Za-z_]\w*)\2/.exec(this.source.slice(this.pos));
    if (!match) {
      return false;
    }
    const line = this.line;
    const column = this.column;
    const squiggly = match[1] === "~";
    const dash = match[1] === "-" || squiggly;
    const quote = match[2];
    const marker = match[3];
    this.advance(match[0].length);
    const token = this.emit("string", [{ kind: "text", value: "" }], line, column, `<<${marker}`);
    this.heredocs.push({ token, marker, squiggly, dash, interpolate: quote !== "'" });
    return true;
  }
  flushHeredocs() {
    while (this.heredocs.length > 0) {
      const spec = this.heredocs.shift();
      spec.token.value = this.readHeredocBody(spec);
    }
  }
  readHeredocBody(spec) {
    const rawLines = [];
    while (this.pos < this.source.length) {
      const lineStartColumn = this.column;
      let text = "";
      while (this.pos < this.source.length && this.peek() !== "\n") {
        text += this.advance();
      }
      if (this.peek() === "\n") {
        this.advance();
      }
      const trimmed = spec.dash ? text.trim() : text;
      if (trimmed === spec.marker) {
        return this.heredocParts(rawLines, spec);
      }
      rawLines.push(text);
      void lineStartColumn;
    }
    throw this.error(`unterminated heredoc ${spec.marker}`);
  }
  heredocParts(rawLines, spec) {
    let lines = rawLines;
    if (spec.squiggly) {
      let minimum = Infinity;
      for (const text of lines) {
        if (text.trim().length === 0) {
          continue;
        }
        const indent = /^ */.exec(text)[0].length;
        minimum = Math.min(minimum, indent);
      }
      if (minimum === Infinity) {
        minimum = 0;
      }
      lines = lines.map((text) => text.slice(Math.min(minimum, text.length)));
    }
    const joined = lines.map((text) => `${text}\n`).join("");
    if (!spec.interpolate) {
      return [{ kind: "text", value: joined }];
    }
    return this.splitInterpolationText(joined);
  }
  splitInterpolationText(joined) {
    const parts = [];
    let index = 0;
    let text = "";
    while (index < joined.length) {
      if (joined[index] === "#" && joined[index + 1] === "{") {
        if (text) {
          parts.push({ kind: "text", value: text });
          text = "";
        }
        let depth = 1;
        let cursor = index + 2;
        let source = "";
        while (cursor < joined.length && depth > 0) {
          const ch = joined[cursor];
          if (ch === "{") depth += 1;
          if (ch === "}") {
            depth -= 1;
            if (depth === 0) {
              cursor += 1;
              break;
            }
          }
          source += ch;
          cursor += 1;
        }
        parts.push({ kind: "expr", source, line: this.line, column: 1 });
        index = cursor;
        continue;
      }
      if (joined[index] === "\\" && index + 1 < joined.length) {
        const next = joined[index + 1];
        const escapes = { n: "\n", t: "\t", r: "\r", s: " ", "\\": "\\", "#": "#" };
        if (next in escapes) {
          text += escapes[next];
          index += 2;
          continue;
        }
      }
      text += joined[index];
      index += 1;
    }
    if (text || parts.length === 0) {
      parts.push({ kind: "text", value: text });
    }
    return parts;
  }
}
export function tokenize(source, filename = "(pawruby)") {
  const lexer = new Lexer(source, filename);
  return lexer.tokenize();
}
