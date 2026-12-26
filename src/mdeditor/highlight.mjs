import { escapeHtml } from "./util.mjs";
export const LANGUAGE_ALIASES = Object.freeze({
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascript",
  ts: "typescript",
  tsx: "typescript",
  py: "python",
  rb: "ruby",
  rs: "rust",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  yml: "yaml",
  md: "markdown",
  htm: "html",
  cs: "csharp",
  "c++": "cpp",
  hpp: "cpp",
  h: "c",
  kt: "kotlin",
  hs: "haskell",
  ml: "ocaml",
  ex: "elixir",
  erl: "erlang",
  pl: "perl",
  ps1: "powershell",
  dockerfile: "docker",
});
const JS_KEYWORDS = [
  "const", "let", "var", "function", "return", "if", "else", "for", "while",
  "do", "switch", "case", "default", "break", "continue", "new", "class",
  "extends", "super", "this", "typeof", "instanceof", "in", "of", "try",
  "catch", "finally", "throw", "async", "await", "yield", "import", "export",
  "from", "delete", "void", "static", "get", "set", "null", "undefined",
  "true", "false", "NaN", "Infinity",
];
const TS_KEYWORDS = [
  ...JS_KEYWORDS,
  "interface", "type", "enum", "namespace", "implements", "readonly",
  "private", "public", "protected", "abstract", "declare", "keyof", "infer",
  "is", "as", "satisfies", "string", "number", "boolean", "any", "unknown",
  "never", "object", "symbol", "bigint",
];
const PY_KEYWORDS = [
  "and", "as", "assert", "async", "await", "break", "class", "continue",
  "def", "del", "elif", "else", "except", "finally", "for", "from",
  "global", "if", "import", "in", "is", "lambda", "nonlocal", "not", "or",
  "pass", "raise", "return", "try", "while", "with", "yield", "True",
  "False", "None", "print", "len", "range", "self", "cls",
];
const C_KEYWORDS = [
  "auto", "break", "case", "char", "const", "continue", "default", "do",
  "double", "else", "enum", "extern", "float", "for", "goto", "if", "int",
  "long", "register", "return", "short", "signed", "sizeof", "static",
  "struct", "switch", "typedef", "union", "unsigned", "void", "volatile",
  "while", "bool", "true", "false", "NULL", "nullptr", "class", "namespace",
  "template", "typename", "virtual", "public", "private", "protected",
  "new", "delete", "this", "override", "final", "constexpr", "noexcept",
];
const RUST_KEYWORDS = [
  "as", "async", "await", "break", "const", "continue", "crate", "dyn",
  "else", "enum", "extern", "false", "fn", "for", "if", "impl", "in",
  "let", "loop", "match", "mod", "move", "mut", "pub", "ref", "return",
  "self", "Self", "static", "struct", "super", "trait", "true", "type",
  "unsafe", "use", "where", "while", "i8", "i16", "i32", "i64", "i128",
  "u8", "u16", "u32", "u64", "u128", "f32", "f64", "bool", "char", "str",
  "String", "Vec", "Option", "Result", "Some", "None", "Ok", "Err",
];
const GO_KEYWORDS = [
  "break", "case", "chan", "const", "continue", "default", "defer", "else",
  "fallthrough", "for", "func", "go", "goto", "if", "import", "interface",
  "map", "package", "range", "return", "select", "struct", "switch",
  "type", "var", "string", "int", "bool", "byte", "rune", "float64",
  "error", "nil", "true", "false", "make", "new", "len", "cap", "append",
];
const JAVA_KEYWORDS = [
  "abstract", "assert", "boolean", "break", "byte", "case", "catch", "char",
  "class", "const", "continue", "default", "do", "double", "else", "enum",
  "extends", "final", "finally", "float", "for", "if", "implements",
  "import", "instanceof", "int", "interface", "long", "native", "new",
  "package", "private", "protected", "public", "return", "short", "static",
  "strictfp", "super", "switch", "synchronized", "this", "throw", "throws",
  "transient", "try", "void", "volatile", "while", "var", "record",
  "sealed", "permits", "true", "false", "null", "String",
];
const RUBY_KEYWORDS = [
  "alias", "and", "begin", "BEGIN", "break", "case", "class", "def",
  "defined?", "do", "else", "elsif", "end", "END", "ensure", "false",
  "for", "if", "in", "module", "next", "nil", "not", "or", "redo",
  "rescue", "retry", "return", "self", "super", "then", "true", "undef",
  "unless", "until", "when", "while", "yield", "require", "puts", "attr_accessor",
];
const BASH_KEYWORDS = [
  "if", "then", "else", "elif", "fi", "case", "esac", "for", "while",
  "until", "do", "done", "in", "function", "return", "exit", "export",
  "local", "readonly", "declare", "typeset", "echo", "printf", "read",
  "cd", "pwd", "source", "set", "shift", "trap", "test",
];
const SQL_KEYWORDS = [
  "SELECT", "FROM", "WHERE", "INSERT", "INTO", "VALUES", "UPDATE", "SET",
  "DELETE", "CREATE", "TABLE", "DROP", "ALTER", "INDEX", "JOIN", "LEFT",
  "RIGHT", "INNER", "OUTER", "FULL", "ON", "GROUP", "BY", "ORDER",
  "HAVING", "LIMIT", "OFFSET", "UNION", "ALL", "DISTINCT", "AS", "AND",
  "OR", "NOT", "NULL", "IS", "IN", "LIKE", "BETWEEN", "EXISTS", "CASE",
  "WHEN", "THEN", "ELSE", "END", "PRIMARY", "KEY", "REFERENCES", "COUNT",
];
const CSS_KEYWORDS = [
  "important", "inherit", "initial", "unset", "auto", "none", "block",
  "inline", "flex", "grid", "absolute", "relative", "fixed", "sticky",
  "hidden", "visible", "bold", "normal", "center", "left", "right",
  "media", "keyframes", "supports", "import", "font-face", "root", "hover",
  "focus", "active", "before", "after", "first-child", "last-child",
];
export const LANGUAGE_KEYWORDS = Object.freeze({
  javascript: JS_KEYWORDS,
  typescript: TS_KEYWORDS,
  python: PY_KEYWORDS,
  c: C_KEYWORDS,
  cpp: C_KEYWORDS,
  csharp: JAVA_KEYWORDS,
  rust: RUST_KEYWORDS,
  go: GO_KEYWORDS,
  java: JAVA_KEYWORDS,
  kotlin: JAVA_KEYWORDS,
  scala: JAVA_KEYWORDS,
  swift: JAVA_KEYWORDS,
  ruby: RUBY_KEYWORDS,
  bash: BASH_KEYWORDS,
  powershell: BASH_KEYWORDS,
  sql: SQL_KEYWORDS,
  css: CSS_KEYWORDS,
  scss: CSS_KEYWORDS,
  less: CSS_KEYWORDS,
  php: [...JS_KEYWORDS, "echo", "foreach", "fn", "match", "readonly"],
  lua: ["and", "break", "do", "else", "elseif", "end", "false", "for", "function", "goto", "if", "in", "local", "nil", "not", "or", "repeat", "return", "then", "true", "until", "while"],
  haskell: ["case", "class", "data", "default", "deriving", "do", "else", "foreign", "if", "import", "in", "infix", "instance", "let", "module", "newtype", "of", "then", "type", "where"],
  elixir: ["def", "defp", "defmodule", "do", "end", "fn", "if", "else", "unless", "case", "cond", "when", "and", "or", "not", "in", "alias", "import", "require", "use", "true", "false", "nil"],
});
const HASH_COMMENT_LANGS = new Set(["python", "ruby", "bash", "powershell", "yaml", "toml", "perl", "elixir", "docker", "makefile"]);
const DASH_COMMENT_LANGS = new Set(["sql", "lua", "haskell"]);
export function normalizeLanguage(lang) {
  if (!lang) return null;
  const lower = String(lang).trim().toLowerCase();
  return LANGUAGE_ALIASES[lower] ?? lower;
}
export function isKnownLanguage(lang) {
  const normalized = normalizeLanguage(lang);
  if (normalized === null) return false;
  if (normalized in LANGUAGE_KEYWORDS) return true;
  return ["html", "xml", "json", "yaml", "toml", "markdown", "text", "diff", "ini", "docker"].includes(normalized);
}
export function tokenizeCode(code, lang) {
  const language = normalizeLanguage(lang);
  const source = String(code ?? "");
  if (language === "json") return tokenizeJson(source);
  if (language === "html" || language === "xml") return tokenizeMarkup(source);
  if (language === "css" || language === "scss" || language === "less") return tokenizeCss(source);
  if (language === "markdown") return tokenizeMarkdown(source);
  if (language === "diff") return tokenizeDiff(source);
  if (language === "yaml" || language === "toml" || language === "ini") return tokenizeConfig(source);
  return tokenizeGeneric(source, language);
}
function pushToken(tokens, type, value) {
  if (value === "") return;
  const last = tokens[tokens.length - 1];
  if (last && last.type === type) last.value += value;
  else tokens.push({ type, value });
}
export function tokenizeGeneric(source, language) {
  const keywords = new Set(LANGUAGE_KEYWORDS[language] ?? JS_KEYWORDS);
  const tokens = [];
  let index = 0;
  while (index < source.length) {
    const rest = source.slice(index);
    const ch = source[index];
    if (/\s/.test(ch)) {
      const match = /^\s+/.exec(rest);
      pushToken(tokens, "plain", match[0]);
      index += match[0].length;
      continue;
    }
    if (HASH_COMMENT_LANGS.has(language) && ch === "#") {
      const end = rest.indexOf("\n");
      const value = end === -1 ? rest : rest.slice(0, end);
      pushToken(tokens, "comment", value);
      index += value.length;
      continue;
    }
    if (DASH_COMMENT_LANGS.has(language) && rest.startsWith("--")) {
      const end = rest.indexOf("\n");
      const value = end === -1 ? rest : rest.slice(0, end);
      pushToken(tokens, "comment", value);
      index += value.length;
      continue;
    }
    if (rest.startsWith("//")) {
      const end = rest.indexOf("\n");
      const value = end === -1 ? rest : rest.slice(0, end);
      pushToken(tokens, "comment", value);
      index += value.length;
      continue;
    }
    if (rest.startsWith("/*")) {
      const end = rest.indexOf("*/", 2);
      const value = end === -1 ? rest : rest.slice(0, end + 2);
      pushToken(tokens, "comment", value);
      index += value.length;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      const value = readString(source, index, ch);
      pushToken(tokens, "string", value);
      index += value.length;
      continue;
    }
    if (language === "python" && (rest.startsWith('"""') || rest.startsWith("'''"))) {
      const quote = rest.slice(0, 3);
      const end = rest.indexOf(quote, 3);
      const value = end === -1 ? rest : rest.slice(0, end + 3);
      pushToken(tokens, "string", value);
      index += value.length;
      continue;
    }
    const number = /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?[a-zA-Z]*)/.exec(rest);
    if (number && /\d/.test(ch)) {
      pushToken(tokens, "number", number[0]);
      index += number[0].length;
      continue;
    }
    const decorator = /^[@#][A-Za-z_][A-Za-z0-9_]*/.exec(rest);
    if (decorator && (ch === "@" || (ch === "#" && language === "rust"))) {
      pushToken(tokens, "decorator", decorator[0]);
      index += decorator[0].length;
      continue;
    }
    const variable = /^\$[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
    if (variable) {
      pushToken(tokens, "variable", variable[0]);
      index += variable[0].length;
      continue;
    }
    const word = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(rest);
    if (word) {
      const value = word[0];
      const after = source.slice(index + value.length);
      let type = "plain";
      if (keywords.has(value)) type = "keyword";
      else if (/^\s*\(/.test(after)) type = "function";
      else if (/^[A-Z]/.test(value)) type = "type";
      else if (/^\s*:/.test(after) && language !== "python") type = "property";
      pushToken(tokens, type, value);
      index += value.length;
      continue;
    }
    const operator = /^(?:===|!==|==|!=|<=|>=|=>|->|::|\+\+|--|&&|\|\||\*\*|<<|>>|\+=|-=|\*=|\/=|%=|\.\.\.|[+\-*/%=<>!&|^~?:])/.exec(rest);
    if (operator) {
      pushToken(tokens, "operator", operator[0]);
      index += operator[0].length;
      continue;
    }
    pushToken(tokens, "punctuation", ch);
    index += 1;
  }
  return tokens;
}
function readString(source, start, quote) {
  let index = start + 1;
  while (index < source.length) {
    const ch = source[index];
    if (ch === "\\") {
      index += 2;
      continue;
    }
    if (ch === quote) return source.slice(start, index + 1);
    if (ch === "\n" && quote !== "`") return source.slice(start, index);
    index += 1;
  }
  return source.slice(start);
}
export function tokenizeJson(source) {
  const tokens = [];
  let index = 0;
  while (index < source.length) {
    const rest = source.slice(index);
    const ch = source[index];
    if (/\s/.test(ch)) {
      const match = /^\s+/.exec(rest);
      pushToken(tokens, "plain", match[0]);
      index += match[0].length;
      continue;
    }
    if (ch === '"') {
      const value = readString(source, index, '"');
      const after = source.slice(index + value.length);
      pushToken(tokens, /^\s*:/.test(after) ? "property" : "string", value);
      index += value.length;
      continue;
    }
    const number = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(rest);
    if (number) {
      pushToken(tokens, "number", number[0]);
      index += number[0].length;
      continue;
    }
    const word = /^(?:true|false|null)\b/.exec(rest);
    if (word) {
      pushToken(tokens, "keyword", word[0]);
      index += word[0].length;
      continue;
    }
    pushToken(tokens, "punctuation", ch);
    index += 1;
  }
  return tokens;
}
export function tokenizeMarkup(source) {
  const tokens = [];
  let index = 0;
  while (index < source.length) {
    const rest = source.slice(index);
    if (rest.startsWith("<!--")) {
      const end = rest.indexOf("-->", 4);
      const value = end === -1 ? rest : rest.slice(0, end + 3);
      pushToken(tokens, "comment", value);
      index += value.length;
      continue;
    }
    if (source[index] === "<") {
      const tag = /^<\/?[A-Za-z][A-Za-z0-9-]*/.exec(rest);
      if (tag) {
        pushToken(tokens, "tag", tag[0]);
        index += tag[0].length;
        continue;
      }
      pushToken(tokens, "punctuation", "<");
      index += 1;
      continue;
    }
    const attr = /^[A-Za-z_:][A-Za-z0-9_:.-]*(?=\s*=)/.exec(rest);
    if (attr) {
      pushToken(tokens, "attribute", attr[0]);
      index += attr[0].length;
      continue;
    }
    const ch = source[index];
    if (ch === '"' || ch === "'") {
      const value = readString(source, index, ch);
      pushToken(tokens, "string", value);
      index += value.length;
      continue;
    }
    const text = /^[^<]+/.exec(rest);
    if (text) {
      pushToken(tokens, "plain", text[0]);
      index += text[0].length;
      continue;
    }
    pushToken(tokens, "plain", ch);
    index += 1;
  }
  return tokens;
}
export function tokenizeCss(source) {
  const tokens = [];
  let index = 0;
  while (index < source.length) {
    const rest = source.slice(index);
    const ch = source[index];
    if (/\s/.test(ch)) {
      const match = /^\s+/.exec(rest);
      pushToken(tokens, "plain", match[0]);
      index += match[0].length;
      continue;
    }
    if (rest.startsWith("/*")) {
      const end = rest.indexOf("*/", 2);
      const value = end === -1 ? rest : rest.slice(0, end + 2);
      pushToken(tokens, "comment", value);
      index += value.length;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const value = readString(source, index, ch);
      pushToken(tokens, "string", value);
      index += value.length;
      continue;
    }
    const hex = /^#[0-9a-fA-F]{3,8}\b/.exec(rest);
    if (hex) {
      pushToken(tokens, "number", hex[0]);
      index += hex[0].length;
      continue;
    }
    const atRule = /^@[A-Za-z-]+/.exec(rest);
    if (atRule) {
      pushToken(tokens, "keyword", atRule[0]);
      index += atRule[0].length;
      continue;
    }
    const property = /^[A-Za-z-]+(?=\s*:)/.exec(rest);
    if (property) {
      pushToken(tokens, "property", property[0]);
      index += property[0].length;
      continue;
    }
    const number = /^-?\d+(?:\.\d+)?(?:px|em|rem|%|vh|vw|s|ms|deg|fr)?\b/.exec(rest);
    if (number && /[\d-]/.test(ch)) {
      pushToken(tokens, "number", number[0]);
      index += number[0].length;
      continue;
    }
    const word = /^[A-Za-z_-][A-Za-z0-9_-]*/.exec(rest);
    if (word) {
      const value = word[0];
      const after = source.slice(index + value.length);
      let type = "plain";
      if (/^\s*\(/.test(after)) type = "function";
      else if (CSS_KEYWORDS.includes(value)) type = "keyword";
      pushToken(tokens, type, value);
      index += value.length;
      continue;
    }
    pushToken(tokens, "punctuation", ch);
    index += 1;
  }
  return tokens;
}
export function tokenizeMarkdown(source) {
  const tokens = [];
  const lines = String(source).split("\n");
  lines.forEach((line, lineIndex) => {
    if (lineIndex > 0) pushToken(tokens, "plain", "\n");
    if (/^#{1,6}\s/.test(line)) pushToken(tokens, "keyword", line);
    else if (/^```/.test(line) || /^~~~/.test(line)) pushToken(tokens, "string", line);
    else if (/^>/.test(line)) pushToken(tokens, "comment", line);
    else if (/^\s*[-+*]\s/.test(line) || /^\s*\d+[.)]\s/.test(line)) pushToken(tokens, "operator", line);
    else if (line.includes("`")) pushToken(tokens, "string", line);
    else pushToken(tokens, "plain", line);
  });
  return tokens;
}
export function tokenizeDiff(source) {
  const tokens = [];
  const lines = String(source).split("\n");
  lines.forEach((line, lineIndex) => {
    if (lineIndex > 0) pushToken(tokens, "plain", "\n");
    if (line.startsWith("+++") || line.startsWith("---")) pushToken(tokens, "keyword", line);
    else if (line.startsWith("+")) pushToken(tokens, "string", line);
    else if (line.startsWith("-")) pushToken(tokens, "number", line);
    else if (line.startsWith("@@")) pushToken(tokens, "function", line);
    else pushToken(tokens, "plain", line);
  });
  return tokens;
}
export function tokenizeConfig(source) {
  const tokens = [];
  let index = 0;
  while (index < source.length) {
    const rest = source.slice(index);
    const ch = source[index];
    if (ch === "#" || ch === ";") {
      const end = rest.indexOf("\n");
      const value = end === -1 ? rest : rest.slice(0, end);
      pushToken(tokens, "comment", value);
      index += value.length;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const value = readString(source, index, ch);
      pushToken(tokens, "string", value);
      index += value.length;
      continue;
    }
    const key = /^[A-Za-z0-9_.-]+(?=\s*[:=])/.exec(rest);
    if (key) {
      pushToken(tokens, "property", key[0]);
      index += key[0].length;
      continue;
    }
    const word = /^(?:true|false|null|yes|no|on|off)\b/.exec(rest);
    if (word) {
      pushToken(tokens, "keyword", word[0]);
      index += word[0].length;
      continue;
    }
    const number = /^-?\d+(?:\.\d+)?\b/.exec(rest);
    if (number) {
      pushToken(tokens, "number", number[0]);
      index += number[0].length;
      continue;
    }
    pushToken(tokens, "plain", ch);
    index += 1;
  }
  return tokens;
}
export function highlightCode(code, lang) {
  const tokens = tokenizeCode(code, lang);
  let html = "";
  for (const token of tokens) {
    const escaped = escapeHtml(token.value);
    if (token.type === "plain" || token.type === "punctuation") html += escaped;
    else html += `<span class="tok-${token.type}">${escaped}</span>`;
  }
  return html;
}
export function highlightLines(code, lang) {
  return String(code ?? "").split("\n").map((line) => highlightCode(line, lang));
}
