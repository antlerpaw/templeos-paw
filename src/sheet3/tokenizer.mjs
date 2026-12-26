import { SheetError } from './values.mjs';
export class FormulaSyntaxError extends SheetError {
  constructor(message, position) {
    super('#NAME?', message);
    this.name = 'FormulaSyntaxError';
    this.position = position;
  }
}
const ERROR_LITERALS = ['#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#N/A', '#NUM!', '#NULL!', '#SPILL!', '#CALC!', '#CIRC!'];
export function tokenize(formula) {
  let src = String(formula);
  if (src.startsWith('=')) src = src.slice(1);
  const tokens = [];
  let i = 0;
  const push = (type, value, start, end, extra = {}) => tokens.push({ type, value, start, end, ...extra });
  while (i < src.length) {
    const ch = src[i];
    const start = i;
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue; }
    if (ch === '"') {
      i++;
      let text = '';
      let closed = false;
      while (i < src.length) {
        if (src[i] === '"') {
          if (src[i + 1] === '"') { text += '"'; i += 2; continue; }
          i++;
          closed = true;
          break;
        }
        text += src[i++];
      }
      if (!closed) throw new FormulaSyntaxError('Unterminated string', start);
      push('string', text, start, i);
      continue;
    }
    if (ch === "'") {
      let j = i + 1;
      let name = '';
      let closed = false;
      while (j < src.length) {
        if (src[j] === "'") {
          if (src[j + 1] === "'") { name += "'"; j += 2; continue; }
          closed = true;
          j++;
          break;
        }
        name += src[j++];
      }
      if (!closed) throw new FormulaSyntaxError('Unterminated quoted sheet name', start);
      if (src[j] === '!') {
        const ref = readRefAfterSheet(src, j + 1);
        if (ref) {
          push('ref', ref.text, start, ref.end, { sheet: name, refText: ref.text });
          i = ref.end;
          continue;
        }
        push('sheet', name, start, j + 1);
        i = j + 1;
        continue;
      }
      push('string', name, start, j);
      i = j;
      continue;
    }
    if (ch === '#') {
      const rest = src.slice(i).toUpperCase();
      const lit = ERROR_LITERALS.find((e) => rest.startsWith(e));
      if (lit) {
        push('error', lit, start, i + lit.length);
        i += lit.length;
        continue;
      }
      if (src[i + 1] === '#') { push('op', '##', start, i + 2); i += 2; continue; }
      push('op', '#', start, i + 1);
      i++;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      let j = i;
      let seenDot = false;
      while (j < src.length && /[0-9.]/.test(src[j])) {
        if (src[j] === '.') {
          if (seenDot) break;
          seenDot = true;
        }
        j++;
      }
      if ((src[j] === 'e' || src[j] === 'E') && /[0-9+-]/.test(src[j + 1] || '')) {
        j++;
        if (src[j] === '+' || src[j] === '-') j++;
        while (j < src.length && /[0-9]/.test(src[j])) j++;
      }
      const text = src.slice(i, j);
      const rowRef = maybeRowRange(src, i, j);
      if (rowRef) {
        push('ref', rowRef.text, start, rowRef.end, { refText: rowRef.text });
        i = rowRef.end;
        continue;
      }
      push('number', Number(text), start, j, { text });
      i = j;
      continue;
    }
    if (ch === '$' || /[A-Za-z_\\]/.test(ch)) {
      const word = readWord(src, i);
      if (word) {
        const after = src[word.end];
        if (after === '!') {
          const ref = readRefAfterSheet(src, word.end + 1);
          if (ref) {
            push('ref', ref.text, start, ref.end, { sheet: word.text, refText: ref.text });
            i = ref.end;
            continue;
          }
          push('sheet', word.text, start, word.end + 1);
          i = word.end + 1;
          continue;
        }
        if (after === '(') {
          push('func', word.text.toUpperCase(), start, word.end);
          i = word.end;
          continue;
        }
        if (/^\$?[A-Za-z]{1,3}\$?\d+$/.test(word.text)) {
          push('ref', word.text, start, word.end, { refText: word.text });
          i = word.end;
          continue;
        }
        if (/^\$?[A-Za-z]{1,3}$/.test(word.text) && src[word.end] === ':') {
          const tail = src.slice(word.end + 1).match(/^\$?[A-Za-z]{1,3}(?![A-Za-z0-9_])/);
          if (tail) {
            const text = word.text + ':' + tail[0];
            push('ref', text, start, word.end + 1 + tail[0].length, { refText: text });
            i = word.end + 1 + tail[0].length;
            continue;
          }
        }
        if (/^true$/i.test(word.text)) { push('bool', true, start, word.end); i = word.end; continue; }
        if (/^false$/i.test(word.text)) { push('bool', false, start, word.end); i = word.end; continue; }
        push('name', word.text, start, word.end);
        i = word.end;
        continue;
      }
    }
    const two = src.slice(i, i + 2);
    if (['<>', '<=', '>='].includes(two)) { push('op', two, start, i + 2); i += 2; continue; }
    if ('+-*/^%&(),;:{}<>='.includes(ch)) { push('op', ch, start, i + 1); i++; continue; }
    throw new FormulaSyntaxError(`Unexpected character "${ch}"`, i);
  }
  push('eof', null, src.length, src.length);
  return tokens;
}
function readWord(src, i) {
  let j = i;
  if (src[j] === '$') j++;
  if (!/[A-Za-z_\\]/.test(src[j] || '')) return null;
  while (j < src.length && /[A-Za-z0-9_.]/.test(src[j])) j++;
  if (src[j] === '$' && /[0-9]/.test(src[j + 1] || '')) {
    j++;
    while (j < src.length && /[0-9]/.test(src[j])) j++;
  } else {
    while (j < src.length && /[0-9]/.test(src[j])) j++;
  }
  if (j === i) return null;
  return { text: src.slice(i, j), end: j };
}
function readRefAfterSheet(src, i) {
  const rest = src.slice(i);
  let m = rest.match(/^\$?[A-Za-z]{1,3}\$?\d+/);
  if (m) return { text: m[0], end: i + m[0].length };
  m = rest.match(/^\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}(?![A-Za-z0-9_])/);
  if (m) return { text: m[0], end: i + m[0].length };
  m = rest.match(/^\$?\d+:\$?\d+/);
  if (m) return { text: m[0], end: i + m[0].length };
  m = rest.match(/^[A-Za-z_][A-Za-z0-9_.]*/);
  if (m) return { text: m[0], end: i + m[0].length, isName: true };
  return null;
}
function maybeRowRange(src, i, j) {
  if (src[j] !== ':') return null;
  const tail = src.slice(j + 1).match(/^\$?\d+/);
  if (!tail) return null;
  const beforeOk = i === 0 || /[(,;+\-*/^%&<>=: ]/.test(src[i - 1]);
  if (!beforeOk) return null;
  const text = src.slice(i, j) + ':' + tail[0];
  return { text, end: j + 1 + tail[0].length };
}
export function rewriteRefs(formula, transform) {
  const hasEq = String(formula).startsWith('=');
  const src = hasEq ? String(formula).slice(1) : String(formula);
  let tokens;
  try {
    tokens = tokenize(src);
  } catch {
    return formula;
  }
  let out = '';
  let cursor = 0;
  for (const tok of tokens) {
    if (tok.type !== 'ref') continue;
    const replacement = transform(tok);
    if (replacement === null || replacement === undefined) continue;
    out += src.slice(cursor, tok.start) + replacement;
    cursor = tok.end;
  }
  out += src.slice(cursor);
  return (hasEq ? '=' : '') + out;
}
