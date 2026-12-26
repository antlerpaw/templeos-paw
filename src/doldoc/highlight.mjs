// PawLang syntax highlighting: a hand-written tokenizer plus renderers to
// styled spans, ANSI, and HTML. Token kinds are stable strings so themes can
// be swapped without re-tokenizing.

import { ANSI_RESET, makeStyle, styleToAnsi } from './colors.mjs';

export const PAWLANG_KEYWORDS = Object.freeze(new Set([
  'fn', 'let', 'mut', 'const', 'static', 'if', 'else', 'elif', 'while', 'for',
  'loop', 'break', 'continue', 'return', 'yield', 'match', 'switch', 'case',
  'default', 'class', 'struct', 'enum', 'trait', 'impl', 'interface', 'extends',
  'new', 'delete', 'this', 'self', 'super', 'public', 'private', 'protected',
  'async', 'await', 'try', 'catch', 'finally', 'throw', 'import', 'export',
  'from', 'as', 'in', 'of', 'is', 'and', 'or', 'not', 'true', 'false', 'null',
  'nil', 'void', 'do', 'then', 'end', 'when', 'where', 'with', 'defer', 'go',
  'chan', 'select', 'sizeof', 'typeof', 'cast', 'goto', 'asm', 'inline',
  'volatile', 'register', 'extern', 'union', 'typedef', 'namespace', 'using',
  'template', 'virtual', 'override', 'final', 'abstract', 'sealed', 'unsafe',
  'move', 'ref', 'out', 'params', 'foreach', 'lock', 'atomic', 'spawn',
]));

export const PAWLANG_TYPES = Object.freeze(new Set([
  'i8', 'i16', 'i32', 'i64', 'u8', 'u16', 'u32', 'u64', 'f32', 'f64',
  'int', 'uint', 'long', 'short', 'char', 'byte', 'bool', 'float', 'double',
  'string', 'str', 'object', 'any', 'never', 'unit', 'usize', 'isize',
  'vec2', 'vec3', 'vec4', 'mat4', 'color', 'sprite', 'texture', 'sound',
  'array', 'list', 'map', 'set', 'dict', 'tuple', 'option', 'result',
  'promise', 'task', 'thread', 'file', 'stream', 'buffer', 'rope',
]));

export const PAWLANG_BUILTINS = Object.freeze(new Set([
  'print', 'println', 'printf', 'input', 'len', 'push', 'pop', 'append',
  'insert', 'remove', 'slice', 'split', 'join', 'trim', 'upper', 'lower',
  'abs', 'min', 'max', 'clamp', 'sqrt', 'pow', 'sin', 'cos', 'tan', 'atan2',
  'floor', 'ceil', 'round', 'random', 'rand', 'seed', 'time', 'sleep',
  'draw', 'blit', 'pixel', 'line', 'rect', 'circle', 'text', 'clear',
  'key', 'mouse', 'beep', 'note', 'play', 'load', 'save', 'open', 'close',
  'read', 'write', 'exit', 'assert', 'panic', 'todo', 'meow', 'purr',
  'sata_andagi', 'osaka', 'cloud', 'dream', 'nap', 'snack',
]));

export const PAWLANG_CONSTANTS = Object.freeze(new Set([
  'PI', 'TAU', 'E', 'INF', 'NAN', 'SCREEN_W', 'SCREEN_H', 'TRUE', 'FALSE',
  'NULL', 'EOF', 'MAX_INT', 'MIN_INT',
]));

/** Default theme: token kind -> DolDoc style partial. */
export const PAWLANG_THEME = Object.freeze({
  keyword: Object.freeze({ fg: 'LTPURPLE', bold: true }),
  type: Object.freeze({ fg: 'LTCYAN' }),
  builtin: Object.freeze({ fg: 'LTBLUE' }),
  constant: Object.freeze({ fg: 'LTRED', bold: true }),
  number: Object.freeze({ fg: 'YELLOW' }),
  string: Object.freeze({ fg: 'LTGREEN' }),
  char: Object.freeze({ fg: 'LTGREEN' }),
  comment: Object.freeze({ fg: 'DKGRAY', italic: true }),
  operator: Object.freeze({ fg: 'WHITE' }),
  punctuation: Object.freeze({ fg: 'LTGRAY' }),
  function: Object.freeze({ fg: 'YELLOW' }),
  property: Object.freeze({ fg: 'CYAN' }),
  variable: Object.freeze({ fg: 'LTGRAY' }),
  preprocessor: Object.freeze({ fg: 'PURPLE', bold: true }),
  plain: Object.freeze({ fg: 'LTGRAY' }),
});

const OPERATORS = [
  '===', '!==', '<<=', '>>=', '**=', '...', '->', '=>', '==', '!=', '<=',
  '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '/=', '%=', '<<', '>>',
  '**', '?.', '??', '::', '..', '&=', '|=', '^=', '~=', '@=', ':=',
];
const SINGLE_OPERATORS = new Set('+-*/%=<>!&|^~?:@'.split(''));
const PUNCTUATION = new Set('()[]{};,.'.split(''));

/**
 * Tokenize PawLang source. Every character of the input belongs to exactly
 * one token, so joining token texts reproduces the source byte for byte.
 * Token: { kind, text, line, col, offset }
 */
export function tokenizePawLang(source) {
  const text = String(source ?? '');
  const tokens = [];
  let i = 0;
  let line = 1;
  let lineStart = 0;

  const push = (kind, start, end) => {
    if (end <= start) return;
    tokens.push({
      kind, text: text.slice(start, end), line, col: start - lineStart + 1, offset: start,
    });
  };
  const advanceOver = (chunk) => {
    for (const ch of chunk) {
      if (ch === '\n') {
        line++;
        lineStart = i + 1;
      }
      i++;
    }
  };

  while (i < text.length) {
    const start = i;
    const ch = text[i];
    const rest = text.slice(i);

    if (ch === '\n' || ch === ' ' || ch === '\t' || ch === '\r') {
      let j = i;
      while (j < text.length && ' \t\r\n'.includes(text[j])) j++;
      push('plain', start, j);
      advanceOver(text.slice(i, j));
      continue;
    }
    if (rest.startsWith('//') || ch === '#') {
      // '#' is a comment only when it starts a line-ish position; inside an
      // expression PawLang uses it for colour literals, handled below.
      const atLineStart = text.slice(lineStart, i).trim() === '';
      if (rest.startsWith('//') || atLineStart) {
        let j = text.indexOf('\n', i);
        if (j === -1) j = text.length;
        push('comment', start, j);
        advanceOver(text.slice(i, j));
        continue;
      }
    }
    if (rest.startsWith('/*')) {
      let depth = 1;
      let j = i + 2;
      while (j < text.length && depth > 0) {
        if (text.startsWith('/*', j)) {
          depth++;
          j += 2;
        } else if (text.startsWith('*/', j)) {
          depth--;
          j += 2;
        } else {
          j++;
        }
      }
      push('comment', start, j);
      advanceOver(text.slice(i, j));
      continue;
    }
    if (ch === '"' || ch === '`') {
      const quote = ch;
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === '\\') {
          j += 2;
          continue;
        }
        if (text[j] === quote) {
          j++;
          break;
        }
        if (text[j] === '\n' && quote === '"') break;
        j++;
      }
      push('string', start, j);
      advanceOver(text.slice(i, j));
      continue;
    }
    if (ch === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== '\n') {
        if (text[j] === '\\') {
          j += 2;
          continue;
        }
        if (text[j] === "'") {
          j++;
          break;
        }
        j++;
      }
      // A lone apostrophe in prose-like code is punctuation, not a char.
      const kind = j - i >= 3 && text[j - 1] === "'" ? 'char' : 'punctuation';
      push(kind, start, kind === 'char' ? j : i + 1);
      advanceOver(text.slice(i, kind === 'char' ? j : i + 1));
      continue;
    }
    if (ch === '$' && /[A-Za-z]/.test(text[i + 1] ?? '')) {
      // DolDoc command embedded in PawLang (e.g. in a print statement).
      let j = text.indexOf('$', i + 1);
      j = j === -1 ? text.length : j + 1;
      push('preprocessor', start, j);
      advanceOver(text.slice(i, j));
      continue;
    }
    if (ch === '#' && /[0-9a-fA-F]/.test(text[i + 1] ?? '')) {
      const match = rest.match(/^#[0-9a-fA-F]{3,8}\b/);
      if (match) {
        push('constant', start, i + match[0].length);
        advanceOver(match[0]);
        continue;
      }
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(text[i + 1] ?? ''))) {
      const match = rest.match(
        /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*)?\.\d[\d_]*(?:[eE][+-]?\d+)?|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)(?:[uif](?:8|16|32|64))?/,
      );
      const len = match ? match[0].length : 1;
      push('number', start, i + len);
      advanceOver(text.slice(i, i + len));
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const match = rest.match(/^[A-Za-z_$][A-Za-z0-9_$]*/);
      const word = match[0];
      const after = text.slice(i + word.length);
      let kind = 'variable';
      if (PAWLANG_KEYWORDS.has(word)) kind = 'keyword';
      else if (PAWLANG_TYPES.has(word)) kind = 'type';
      else if (PAWLANG_CONSTANTS.has(word)) kind = 'constant';
      else if (PAWLANG_BUILTINS.has(word)) kind = 'builtin';
      else if (/^\s*\(/.test(after)) kind = 'function';
      else if (/^[A-Z]/.test(word)) kind = 'type';
      else if (tokens.length && tokens[tokens.length - 1].text === '.') kind = 'property';
      push(kind, start, i + word.length);
      advanceOver(word);
      continue;
    }
    const op = OPERATORS.find((candidate) => rest.startsWith(candidate));
    if (op) {
      push('operator', start, i + op.length);
      advanceOver(op);
      continue;
    }
    if (SINGLE_OPERATORS.has(ch)) {
      push('operator', start, i + 1);
      advanceOver(ch);
      continue;
    }
    if (PUNCTUATION.has(ch)) {
      push('punctuation', start, i + 1);
      advanceOver(ch);
      continue;
    }
    push('plain', start, i + 1);
    advanceOver(ch);
  }
  return tokens;
}

/** Tokens grouped by source line (line breaks stay inside 'plain' tokens). */
export function highlightLines(source, theme = PAWLANG_THEME) {
  const tokens = tokenizePawLang(source);
  const lines = [[]];
  for (const token of tokens) {
    const parts = token.text.split('\n');
    parts.forEach((part, idx) => {
      if (idx > 0) lines.push([]);
      if (part) {
        lines[lines.length - 1].push({
          text: part, kind: token.kind, style: makeStyle(theme[token.kind] ?? theme.plain),
        });
      }
    });
  }
  return lines;
}

/** Flat styled spans: [{text, kind, style}] covering the whole source. */
export function highlightSpans(source, theme = PAWLANG_THEME) {
  return tokenizePawLang(source).map((token) => ({
    text: token.text,
    kind: token.kind,
    style: makeStyle(theme[token.kind] ?? theme.plain),
  }));
}

export function highlightToAnsi(source, theme = PAWLANG_THEME) {
  let out = '';
  let lastKey = null;
  for (const span of highlightSpans(source, theme)) {
    const key = `${span.style.fg}|${span.style.bold}|${span.style.italic}`;
    if (key !== lastKey) {
      out += styleToAnsi(span.style);
      lastKey = key;
    }
    out += span.text;
  }
  return out + ANSI_RESET;
}

export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function highlightToHtml(source, theme = PAWLANG_THEME) {
  void theme;
  return tokenizePawLang(source)
    .map((token) => (token.kind === 'plain'
      ? escapeHtml(token.text)
      : `<span class="tok-${token.kind}">${escapeHtml(token.text)}</span>`))
    .join('');
}

/** CSS for the tok-* classes produced by highlightToHtml. */
export function highlightCss(prefix = '.doldoc') {
  const lines = [];
  for (const [kind, partial] of Object.entries(PAWLANG_THEME)) {
    const style = makeStyle(partial);
    const decls = [];
    if (style.fg) decls.push(`color:var(--fg-${style.fg.toLowerCase()}, inherit)`);
    if (style.bold) decls.push('font-weight:bold');
    if (style.italic) decls.push('font-style:italic');
    if (decls.length) lines.push(`${prefix} .tok-${kind}{${decls.join(';')}}`);
  }
  return lines.join('\n');
}

/** Very small generic highlighter for non-PawLang code (strings/comments/numbers). */
export function tokenizeGeneric(source) {
  const tokens = [];
  const pattern = /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\b(\d+(?:\.\d+)?)\b/g;
  let last = 0;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    if (match.index > last) tokens.push({ kind: 'plain', text: source.slice(last, match.index) });
    const kind = match[1] ? 'comment' : match[2] ? 'string' : 'number';
    tokens.push({ kind, text: match[0] });
    last = match.index + match[0].length;
  }
  if (last < source.length) tokens.push({ kind: 'plain', text: source.slice(last) });
  return tokens;
}

export function highlightCode(source, lang = 'pawlang') {
  const normalized = String(lang).toLowerCase();
  if (['pawlang', 'paw', 'holyc', 'c', 'js', 'javascript', 'ts', 'typescript', 'rust', 'go'].includes(normalized)) {
    return highlightSpans(source);
  }
  return tokenizeGeneric(source).map((token) => ({
    text: token.text,
    kind: token.kind,
    style: makeStyle(PAWLANG_THEME[token.kind] ?? PAWLANG_THEME.plain),
  }));
}

export function isPawLang(lang) {
  return ['pawlang', 'paw', ''].includes(String(lang ?? '').toLowerCase());
}
