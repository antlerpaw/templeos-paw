import { inferLiteral, isError, generalNumberText } from './values.mjs';
export function detectDelimiter(text) {
  const firstLine = String(text).split(/\r\n|\r|\n/).find((line) => line.length) || '';
  const candidates = [',', ';', '\t', '|'];
  let best = ',';
  let bestCount = -1;
  for (const delim of candidates) {
    const count = countOutsideQuotes(firstLine, delim);
    if (count > bestCount) { bestCount = count; best = delim; }
  }
  return best;
}
function countOutsideQuotes(line, delim) {
  let count = 0;
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') {
      if (inQuote && line[i + 1] === '"') i++;
      else inQuote = !inQuote;
    } else if (line[i] === delim && !inQuote) count++;
  }
  return count;
}
export function parseDelimited(text, opts = {}) {
  const delimiter = opts.delimiter || detectDelimiter(text);
  const quote = opts.quote === undefined ? '"' : opts.quote;
  const rows = [];
  let row = [];
  let field = '';
  let inQuote = false;
  let fieldQuoted = false;
  const src = String(text).replace(/^\uFEFF/, '');
  let i = 0;
  const endField = () => {
    row.push({ text: field, quoted: fieldQuoted });
    field = '';
    fieldQuoted = false;
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };
  while (i < src.length) {
    const ch = src[i];
    if (inQuote) {
      if (ch === quote) {
        if (src[i + 1] === quote) { field += quote; i += 2; continue; }
        inQuote = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === quote && field === '') {
      inQuote = true;
      fieldQuoted = true;
      i++;
      continue;
    }
    if (ch === delimiter) { endField(); i++; continue; }
    if (ch === '\r') {
      if (src[i + 1] === '\n') i++;
      endRow();
      i++;
      continue;
    }
    if (ch === '\n') { endRow(); i++; continue; }
    field += ch;
    i++;
  }
  if (inQuote && opts.strict) throw new Error('Unterminated quoted field in CSV');
  if (field !== '' || row.length || fieldQuoted) endRow();
  while (rows.length && rows[rows.length - 1].length === 1
    && rows[rows.length - 1][0].text === '' && !rows[rows.length - 1][0].quoted) {
    rows.pop();
  }
  if (opts.raw) return rows.map((r) => r.map((c) => c.text));
  return rows.map((r) => r.map((c) => convertField(c, opts)));
}
function convertField(cell, opts) {
  if (cell.quoted && !opts.inferQuoted) return cell.text;
  if (opts.infer === false) return cell.text;
  if (cell.text.startsWith('=') && opts.formulas !== false) return cell.text;
  return inferLiteral(cell.text);
}
export function parseCSV(text, opts = {}) {
  return parseDelimited(text, { ...opts, delimiter: opts.delimiter || ',' });
}
export function parseTSV(text, opts = {}) {
  return parseDelimited(text, { ...opts, delimiter: '\t' });
}
export function stringifyDelimited(rows, opts = {}) {
  const delimiter = opts.delimiter || ',';
  const quote = opts.quote === undefined ? '"' : opts.quote;
  const eol = opts.eol || '\r\n';
  const lines = rows.map((row) => row.map((value) => escapeField(value, delimiter, quote, opts)).join(delimiter));
  return lines.join(eol) + (opts.trailingEol === false || !lines.length ? '' : eol);
}
function escapeField(value, delimiter, quote, opts) {
  let text;
  if (value === null || value === undefined) text = '';
  else if (isError(value)) text = value.code;
  else if (typeof value === 'boolean') text = value ? 'TRUE' : 'FALSE';
  else if (typeof value === 'number') text = generalNumberText(value);
  else if (value instanceof Date) text = value.toISOString();
  else text = String(value);
  const needsQuote = opts.quoteAll
    || text.includes(delimiter) || text.includes(quote)
    || text.includes('\n') || text.includes('\r')
    || (opts.quoteLeadingSpace && /^\s/.test(text));
  if (!needsQuote) return text;
  return quote + text.split(quote).join(quote + quote) + quote;
}
export function stringifyCSV(rows, opts = {}) {
  return stringifyDelimited(rows, { ...opts, delimiter: opts.delimiter || ',' });
}
export function stringifyTSV(rows, opts = {}) {
  return stringifyDelimited(rows, { ...opts, delimiter: '\t' });
}
export function rowsToObjects(rows, headers = null) {
  if (!rows.length) return [];
  const keys = headers || rows[0].map((h) => String(h));
  const start = headers ? 0 : 1;
  const out = [];
  for (let i = start; i < rows.length; i++) {
    const obj = {};
    keys.forEach((key, c) => { obj[key] = rows[i][c] === undefined ? null : rows[i][c]; });
    out.push(obj);
  }
  return out;
}
export function objectsToRows(objects, headers = null) {
  if (!objects.length) return headers ? [headers.slice()] : [];
  const keys = headers || [...new Set(objects.flatMap((o) => Object.keys(o)))];
  const rows = [keys.slice()];
  for (const obj of objects) rows.push(keys.map((k) => (obj[k] === undefined ? null : obj[k])));
  return rows;
}
export function normalizeRows(rows, fill = null) {
  const width = Math.max(0, ...rows.map((r) => r.length));
  return rows.map((row) => {
    const out = row.slice();
    while (out.length < width) out.push(fill);
    return out;
  });
}
