import { Tokenizer, normalizeTerm, splitSentences } from './tokenizer.js';
export function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
export function findHighlights(text, terms, tokenizer = new Tokenizer()) {
  const wanted = new Set((terms ?? []).map((t) => normalizeTerm(
    typeof t === 'string' ? t : t.term,
  )).filter(Boolean));
  if (!wanted.size || !text) return [];
  const tokens = tokenizer.tokenize(text, { keepStopwords: true });
  const highlights = [];
  for (const token of tokens) {
    const stemmed = tokenizer.processTerm(token.raw);
    if (wanted.has(token.normalized) || (stemmed && wanted.has(stemmed))) {
      highlights.push({
        start: token.start,
        end: token.end,
        term: stemmed ?? token.normalized,
        raw: token.raw,
      });
    }
  }
  return highlights;
}
export function highlightText(text, terms, options = {}) {
  const open = options.openTag ?? '<mark>';
  const close = options.closeTag ?? '</mark>';
  const tokenizer = options.tokenizer ?? new Tokenizer();
  const highlights = findHighlights(text, terms, tokenizer);
  if (!highlights.length) return escapeHtml(text);
  let out = '';
  let cursor = 0;
  const str = String(text);
  for (const highlight of highlights) {
    out += escapeHtml(str.slice(cursor, highlight.start));
    out += open + escapeHtml(str.slice(highlight.start, highlight.end)) + close;
    cursor = highlight.end;
  }
  out += escapeHtml(str.slice(cursor));
  return out;
}
function scoreWindow(highlights, start, end, termWeights) {
  let score = 0;
  const seen = new Set();
  for (const highlight of highlights) {
    if (highlight.start >= start && highlight.end <= end) {
      score += termWeights.get(highlight.term) ?? 1;
      if (!seen.has(highlight.term)) {
        score += 2;
        seen.add(highlight.term);
      }
    }
  }
  return score;
}
export function bestWindow(text, highlights, maxLength) {
  const str = String(text);
  if (str.length <= maxLength) return { start: 0, end: str.length };
  if (!highlights.length) return { start: 0, end: maxLength };
  const termWeights = new Map();
  for (const highlight of highlights) {
    termWeights.set(highlight.term, (termWeights.get(highlight.term) ?? 0) + 1);
  }
  let best = { start: 0, end: maxLength, score: -1 };
  const candidateStarts = new Set([0]);
  for (const highlight of highlights) {
    candidateStarts.add(Math.max(0, highlight.start - Math.floor(maxLength / 3)));
    candidateStarts.add(Math.max(0, highlight.end - maxLength));
  }
  for (const start of candidateStarts) {
    const end = Math.min(str.length, start + maxLength);
    const score = scoreWindow(highlights, start, end, termWeights);
    if (score > best.score) best = { start, end, score };
  }
  return { start: best.start, end: best.end };
}
function snapToWordBoundary(text, start, end) {
  let snappedStart = start;
  let snappedEnd = end;
  if (snappedStart > 0) {
    const space = text.indexOf(' ', snappedStart);
    if (space !== -1 && space < snappedStart + 20) snappedStart = space + 1;
  }
  if (snappedEnd < text.length) {
    const space = text.lastIndexOf(' ', snappedEnd);
    if (space > snappedEnd - 20 && space > snappedStart) snappedEnd = space;
  }
  return { start: snappedStart, end: snappedEnd };
}
export function generateSnippet(text, terms, options = {}) {
  const str = String(text ?? '');
  const maxLength = options.maxLength ?? 200;
  const tokenizer = options.tokenizer ?? new Tokenizer();
  if (!str) return { text: '', highlighted: '', highlights: [], truncatedStart: false, truncatedEnd: false };
  const allHighlights = findHighlights(str, terms, tokenizer);
  const window = bestWindow(str, allHighlights, maxLength);
  const snapped = snapToWordBoundary(str, window.start, window.end);
  const snippetText = str.slice(snapped.start, snapped.end).trim();
  const offset = snapped.start + (str.slice(snapped.start, snapped.end).length
    - str.slice(snapped.start, snapped.end).trimStart().length);
  const localHighlights = allHighlights
    .filter((h) => h.start >= snapped.start && h.end <= snapped.end)
    .map((h) => ({ ...h, start: h.start - offset, end: h.end - offset }));
  const prefix = snapped.start > 0 ? '…' : '';
  const suffix = snapped.end < str.length ? '…' : '';
  const highlighted = prefix
    + highlightText(snippetText, terms, { ...options, tokenizer }) + suffix;
  return {
    text: prefix + snippetText + suffix,
    highlighted,
    highlights: localHighlights,
    truncatedStart: snapped.start > 0,
    truncatedEnd: snapped.end < str.length,
  };
}
export function sentenceSnippets(text, terms, options = {}) {
  const sentences = splitSentences(text);
  const limit = options.limit ?? 3;
  const tokenizer = options.tokenizer ?? new Tokenizer();
  const wanted = new Set((terms ?? []).map((t) => normalizeTerm(
    typeof t === 'string' ? t : t.term,
  )));
  const scored = sentences.map((sentence, index) => {
    const highlights = findHighlights(sentence, [...wanted], tokenizer);
    const uniqueTerms = new Set(highlights.map((h) => h.term)).size;
    return {
      sentence,
      index,
      score: highlights.length + uniqueTerms * 2,
      highlighted: highlightText(sentence, [...wanted], { tokenizer }),
      highlights,
    };
  });
  return scored
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .sort((a, b) => a.index - b.index);
}
export function generateFieldSnippets(doc, terms, options = {}) {
  const fields = options.fields ?? ['title', 'body', 'description'];
  const snippets = {};
  for (const field of fields) {
    const value = doc?.[field];
    if (value === undefined || value === null) continue;
    const text = Array.isArray(value) ? value.join(', ') : String(value);
    if (!text) continue;
    snippets[field] = generateSnippet(text, terms, {
      ...options,
      maxLength: field === 'title' ? 120 : (options.maxLength ?? 200),
    });
  }
  return snippets;
}
export function pickBestSnippet(doc, terms, options = {}) {
  const fieldSnippets = generateFieldSnippets(doc, terms, options);
  const order = options.fields ?? ['body', 'description', 'title'];
  for (const field of order) {
    const snippet = fieldSnippets[field];
    if (snippet && snippet.highlights.length) return { field, ...snippet };
  }
  for (const field of order) {
    if (fieldSnippets[field]) return { field, ...fieldSnippets[field] };
  }
  return { field: null, text: '', highlighted: '', highlights: [] };
}
export function truncateText(text, maxLength = 200, ellipsis = '…') {
  const str = String(text ?? '');
  if (str.length <= maxLength) return str;
  const cut = str.slice(0, maxLength);
  const lastSpace = cut.lastIndexOf(' ');
  const base = lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut;
  return base.trimEnd() + ellipsis;
}
export function stripHtml(html) {
  return String(html ?? '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}
export function highlightPhrase(text, phrase, options = {}) {
  const open = options.openTag ?? '<mark>';
  const close = options.closeTag ?? '</mark>';
  const str = String(text ?? '');
  const needle = String(phrase ?? '').trim();
  if (!needle) return escapeHtml(str);
  const lower = str.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  let out = '';
  let cursor = 0;
  while (true) {
    const found = lower.indexOf(lowerNeedle, cursor);
    if (found === -1) break;
    out += escapeHtml(str.slice(cursor, found));
    out += open + escapeHtml(str.slice(found, found + needle.length)) + close;
    cursor = found + needle.length;
  }
  out += escapeHtml(str.slice(cursor));
  return out;
}
export class SnippetGenerator {
  constructor(options = {}) {
    this.maxLength = options.maxLength ?? 200;
    this.tokenizer = options.tokenizer ?? new Tokenizer();
    this.fields = options.fields ?? ['title', 'body', 'description'];
  }
  forDocument(doc, terms) {
    return pickBestSnippet(doc, terms, {
      maxLength: this.maxLength,
      tokenizer: this.tokenizer,
      fields: ['body', 'description', 'title'],
    });
  }
  forFields(doc, terms) {
    return generateFieldSnippets(doc, terms, {
      maxLength: this.maxLength,
      tokenizer: this.tokenizer,
      fields: this.fields,
    });
  }
}
