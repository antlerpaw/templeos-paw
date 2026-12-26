// Search & replace over plain text and over a DolDoc AST.
// Plain-text search supports literal or regex queries, case sensitivity and
// whole-word matching; replacement supports $1..$9, $&, $$ in regex mode.

import { documentText, walk } from './parser.mjs';

export function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Build the RegExp for a query.
 * options: { regex=false, caseSensitive=false, wholeWord=false, multiline=true }
 * Throws SyntaxError for an invalid user regex (callers surface it in the UI).
 */
export function buildSearchRegex(query, options = {}) {
  const source = options.regex ? String(query) : escapeRegExp(query);
  const wrapped = options.wholeWord ? `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])` : source;
  let flags = 'gu';
  if (!options.caseSensitive) flags += 'i';
  if (options.multiline !== false) flags += 'm';
  if (options.dotAll) flags += 's';
  return new RegExp(wrapped, flags);
}

function positionOf(text, offset) {
  let line = 0;
  let lineStart = 0;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text[i] === '\n') {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, col: offset - lineStart };
}

/**
 * All matches: [{ start, end, text, groups, line, col }]
 * Empty matches (e.g. regex `x*`) are reported once per position, never loop.
 */
export function findAll(text, query, options = {}) {
  const haystack = String(text ?? '');
  if (query === '' || query === null || query === undefined) return [];
  const regex = buildSearchRegex(query, options);
  const matches = [];
  let match;
  while ((match = regex.exec(haystack)) !== null) {
    const { line, col } = positionOf(haystack, match.index);
    matches.push({
      start: match.index,
      end: match.index + match[0].length,
      text: match[0],
      groups: match.slice(1),
      named: match.groups ? { ...match.groups } : null,
      line,
      col,
    });
    if (match[0].length === 0) regex.lastIndex++;
    if (options.limit && matches.length >= options.limit) break;
  }
  return matches;
}

export function findNext(text, query, from = 0, options = {}) {
  const matches = findAll(text, query, options);
  if (!matches.length) return null;
  const after = matches.find((m) => m.start >= from);
  if (after) return { ...after, wrapped: false };
  if (options.wrap === false) return null;
  return { ...matches[0], wrapped: true };
}

export function findPrevious(text, query, from = 0, options = {}) {
  const matches = findAll(text, query, options);
  if (!matches.length) return null;
  const before = [...matches].reverse().find((m) => m.start < from);
  if (before) return { ...before, wrapped: false };
  if (options.wrap === false) return null;
  return { ...matches[matches.length - 1], wrapped: true };
}

export function countMatches(text, query, options = {}) {
  return findAll(text, query, options).length;
}

function expandReplacement(template, match) {
  return String(template).replace(/\$(\$|&|\d{1,2}|<[^>]+>)/g, (whole, token) => {
    if (token === '$') return '$';
    if (token === '&') return match.text;
    if (token.startsWith('<')) {
      const name = token.slice(1, -1);
      return match.named?.[name] ?? '';
    }
    const index = Number(token);
    if (index >= 1 && index <= match.groups.length) return match.groups[index - 1] ?? '';
    // $12 with only one group means group 1 followed by a literal 2.
    if (token.length === 2) {
      const first = Number(token[0]);
      if (first >= 1 && first <= match.groups.length) {
        return (match.groups[first - 1] ?? '') + token[1];
      }
    }
    return whole;
  });
}

/**
 * Replace every match. Returns { text, count, matches } where matches are
 * the pre-replacement positions. In literal mode the replacement is verbatim.
 */
export function replaceAll(text, query, replacement, options = {}) {
  const haystack = String(text ?? '');
  const matches = findAll(haystack, query, options);
  if (!matches.length) return { text: haystack, count: 0, matches };
  let out = '';
  let cursor = 0;
  for (const match of matches) {
    out += haystack.slice(cursor, match.start);
    out += options.regex ? expandReplacement(replacement, match) : String(replacement);
    cursor = match.end;
  }
  out += haystack.slice(cursor);
  return { text: out, count: matches.length, matches };
}

/** Replace only the first match at or after `from`. */
export function replaceNext(text, query, replacement, from = 0, options = {}) {
  const haystack = String(text ?? '');
  const match = findNext(haystack, query, from, { ...options, wrap: options.wrap !== false });
  if (!match) return { text: haystack, count: 0, match: null };
  const inserted = options.regex ? expandReplacement(replacement, match) : String(replacement);
  return {
    text: haystack.slice(0, match.start) + inserted + haystack.slice(match.end),
    count: 1,
    match,
    insertedLength: inserted.length,
  };
}

/** Incremental search session: type a query, jump match to match. */
export class SearchSession {
  constructor(text = '', options = {}) {
    this.text = String(text);
    this.options = { ...options };
    this.query = '';
    this.matches = [];
    this.index = -1;
    this.error = null;
  }

  setText(text) {
    this.text = String(text);
    return this.refresh();
  }

  setQuery(query, options = {}) {
    this.query = String(query);
    this.options = { ...this.options, ...options };
    return this.refresh();
  }

  refresh() {
    this.error = null;
    try {
      this.matches = this.query ? findAll(this.text, this.query, this.options) : [];
    } catch (error) {
      this.error = error;
      this.matches = [];
    }
    this.index = this.matches.length ? 0 : -1;
    return this.current();
  }

  current() {
    return this.index >= 0 ? this.matches[this.index] : null;
  }

  get count() {
    return this.matches.length;
  }

  next() {
    if (!this.matches.length) return null;
    this.index = (this.index + 1) % this.matches.length;
    return this.current();
  }

  previous() {
    if (!this.matches.length) return null;
    this.index = (this.index - 1 + this.matches.length) % this.matches.length;
    return this.current();
  }

  /** Jump to the first match at/after offset (wrapping). */
  seek(offset) {
    if (!this.matches.length) return null;
    const idx = this.matches.findIndex((m) => m.start >= offset);
    this.index = idx === -1 ? 0 : idx;
    return this.current();
  }

  status() {
    if (this.error) return `bad regex: ${this.error.message}`;
    if (!this.query) return '';
    if (!this.matches.length) return 'no matches';
    return `${this.index + 1}/${this.matches.length}`;
  }
}

/** Search the visible text of a parsed document, reporting block context. */
export function searchDocument(doc, query, options = {}) {
  const results = [];
  const visitBlock = (block, path) => {
    const text = block.type === 'code' ? block.text : null;
    const inlines = block.children?.filter((c) => c.type === 'text' || c.type === 'link' || c.type === 'code');
    if (text !== null) {
      for (const match of findAll(text, query, options)) {
        results.push({ ...match, block, path, snippet: snippet(text, match) });
      }
    } else if (inlines?.length) {
      const joined = inlines.map((c) => c.text).join('');
      for (const match of findAll(joined, query, options)) {
        results.push({ ...match, block, path, snippet: snippet(joined, match) });
      }
    }
    if (Array.isArray(block.children)) {
      block.children.forEach((child, i) => {
        if (child.type !== 'text' && child.type !== 'link' && child.type !== 'code') {
          visitBlock(child, [...path, i]);
        }
      });
    }
    if (block.type === 'list') {
      block.items.forEach((item, i) => visitBlock(
        { type: 'paragraph', children: item.children.filter((c) => c.type !== 'list') },
        [...path, i],
      ));
      block.items.forEach((item, i) => {
        item.children.filter((c) => c.type === 'list')
          .forEach((nested) => visitBlock(nested, [...path, i]));
      });
    }
    if (block.type === 'table') {
      const cells = [block.header, ...block.rows];
      cells.forEach((row, r) => row.forEach((cell, c) => {
        const joined = cell.map((n) => n.text ?? '').join('');
        for (const match of findAll(joined, query, options)) {
          results.push({
            ...match, block, path: [...path, r, c], snippet: snippet(joined, match),
          });
        }
      }));
    }
  };
  doc.children.forEach((block, i) => visitBlock(block, [i]));
  return results;
}

export function snippet(text, match, radius = 24) {
  const from = Math.max(0, match.start - radius);
  const to = Math.min(text.length, match.end + radius);
  const prefix = from > 0 ? '…' : '';
  const suffix = to < text.length ? '…' : '';
  return prefix + text.slice(from, to).replace(/\n/g, ' ') + suffix;
}

/** Highlight matches inside styled spans by flagging the matched pieces. */
export function markMatchesInSpans(spans, query, options = {}) {
  const joined = spans.map((s) => s.text).join('');
  const matches = findAll(joined, query, options);
  if (!matches.length) return spans.map((s) => ({ ...s, match: false }));
  const out = [];
  let offset = 0;
  let matchIdx = 0;
  for (const span of spans) {
    let pos = 0;
    while (pos < span.text.length) {
      const global = offset + pos;
      while (matchIdx < matches.length && matches[matchIdx].end <= global) matchIdx++;
      const match = matches[matchIdx];
      if (!match || match.start >= offset + span.text.length) {
        out.push({ ...span, text: span.text.slice(pos), match: false });
        pos = span.text.length;
      } else if (global < match.start) {
        const take = Math.min(match.start - global, span.text.length - pos);
        out.push({ ...span, text: span.text.slice(pos, pos + take), match: false });
        pos += take;
      } else {
        const take = Math.min(match.end - global, span.text.length - pos);
        out.push({ ...span, text: span.text.slice(pos, pos + take), match: true });
        pos += take;
      }
    }
    offset += span.text.length;
  }
  return out.filter((s) => s.text !== '');
}

export function documentMatches(doc, query, options = {}) {
  return countMatches(documentText(doc), query, options);
}

export { walk };
