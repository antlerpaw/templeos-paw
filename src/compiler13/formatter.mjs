// Source formatter and a small structural linter for PawForth code.
import { tokenize } from "./lexer.mjs";

const OPENERS = new Set([
  "IF", "ELSE", "BEGIN", "DO", "?DO", "CASE", "OF", "WHILE", "[:",
]);
const CLOSERS = new Set([
  "THEN", "UNTIL", "AGAIN", "REPEAT", "LOOP", "+LOOP", "ENDOF", "ENDCASE", ";", ";]",
]);
const MID = new Set(["ELSE", "WHILE", "OF", "ENDOF"]);

export function formatTokens(tokens, options = {}) {
  const indentSize = options.indent ?? 2;
  const width = options.width ?? 72;
  const uppercase = options.uppercase !== false;
  const lines = [];
  let indent = 0;
  let current = "";
  const render = (token) => {
    if (token.type === "word" && uppercase) return token.text.toUpperCase();
    return token.text;
  };
  const flush = () => {
    if (current.trim().length > 0) lines.push(current.trimEnd());
    current = "";
  };
  const startLine = () => {
    current = " ".repeat(Math.max(0, indent) * indentSize);
  };
  const append = (text) => {
    if (current === "") startLine();
    if (current.trim().length > 0 && current.length + text.length + 1 > width) {
      flush();
      startLine();
    }
    current += (current.trim().length > 0 ? " " : "") + text;
  };
  startLine();
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i];
    const upper = token.type === "word" ? token.text.toUpperCase() : "";
    if (token.type === "comment") {
      flush();
      lines.push(`${" ".repeat(Math.max(0, indent) * indentSize)}${token.text}`);
      startLine();
      i += 1;
      continue;
    }
    if (upper === ":" || upper === ":NONAME") {
      flush();
      indent = 0;
      startLine();
      append(render(token));
      if (tokens[i + 1] && upper === ":") {
        append(render(tokens[i + 1]));
        i += 1;
      }
      flush();
      indent = 1;
      startLine();
      i += 1;
      continue;
    }
    if (CLOSERS.has(upper) || MID.has(upper)) {
      flush();
      indent = Math.max(upper === ";" || upper === ";]" ? 0 : 1, indent - 1);
      if (upper === ";" || upper === ";]") indent = 0;
      startLine();
      append(render(token));
      flush();
      if (MID.has(upper)) indent += 1;
      startLine();
      i += 1;
      continue;
    }
    if (OPENERS.has(upper)) {
      append(render(token));
      flush();
      indent += 1;
      startLine();
      i += 1;
      continue;
    }
    append(render(token));
    i += 1;
  }
  flush();
  return lines.join("\n");
}

export function formatForth(source, options = {}) {
  const tokens = tokenize(source, { keepComments: options.keepComments !== false });
  const formatted = formatTokens(tokens, options);
  return formatted.length > 0 ? `${formatted}\n` : "";
}

export function minifyForth(source) {
  const tokens = tokenize(source);
  return tokens.map((token) => token.text).join(" ");
}

export function lintForth(source) {
  const issues = [];
  let tokens;
  try {
    tokens = tokenize(source, { keepComments: true });
  } catch (error) {
    return [{ severity: "error", message: error.message, line: error.line ?? null }];
  }
  const stack = [];
  const pairs = {
    THEN: ["IF", "ELSE", "AHEAD"],
    ELSE: ["IF"],
    UNTIL: ["BEGIN"],
    AGAIN: ["BEGIN"],
    REPEAT: ["WHILE"],
    LOOP: ["DO", "?DO"],
    "+LOOP": ["DO", "?DO"],
    ENDOF: ["OF"],
    ENDCASE: ["CASE"],
    ";": [":", ":NONAME"],
    ";]": ["[:"],
  };
  const openers = new Set([":", ":NONAME", "[:", "IF", "ELSE", "BEGIN", "WHILE", "DO", "?DO", "CASE", "OF", "AHEAD"]);
  let inDefinition = false;
  for (const token of tokens) {
    if (token.type !== "word") continue;
    const upper = token.text.toUpperCase();
    if (upper === ":" || upper === ":NONAME") {
      if (inDefinition) {
        issues.push({ severity: "error", message: "nested colon definition", line: token.line });
      }
      inDefinition = true;
      stack.push({ word: upper, line: token.line });
      continue;
    }
    if (openers.has(upper)) {
      if (upper === "ELSE") {
        const top = stack.pop();
        if (!top || top.word !== "IF") {
          issues.push({ severity: "error", message: "ELSE without IF", line: token.line });
        }
        stack.push({ word: "ELSE", line: token.line });
      } else if (upper === "WHILE") {
        const top = stack.pop();
        if (!top || top.word !== "BEGIN") {
          issues.push({ severity: "error", message: "WHILE without BEGIN", line: token.line });
        }
        stack.push({ word: "WHILE", line: token.line });
      } else if (upper === "OF") {
        stack.push({ word: "OF", line: token.line });
      } else {
        stack.push({ word: upper, line: token.line });
      }
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(pairs, upper)) {
      const top = stack.pop();
      if (!top || !pairs[upper].includes(top.word)) {
        issues.push({
          severity: "error",
          message: `${upper} does not close ${top ? top.word : "anything"}`,
          line: token.line,
        });
      }
      if (upper === ";") inDefinition = false;
      continue;
    }
    if (upper.length > 64) {
      issues.push({ severity: "warning", message: `very long word ${upper}`, line: token.line });
    }
  }
  for (const open of stack) {
    issues.push({
      severity: "error",
      message: `unclosed ${open.word} from line ${open.line}`,
      line: open.line,
    });
  }
  return issues;
}

export function countDefinitions(source) {
  const tokens = tokenize(source);
  let count = 0;
  for (const token of tokens) {
    if (token.type === "word" && (token.text === ":" || token.text.toUpperCase() === ":NONAME")) {
      count += 1;
    }
  }
  return count;
}

export function definitionNames(source) {
  const tokens = tokenize(source);
  const names = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i].type === "word" && tokens[i].text === ":" && tokens[i + 1]) {
      names.push(tokens[i + 1].text.toUpperCase());
    }
  }
  return names;
}
