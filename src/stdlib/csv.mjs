export function parseCsv(text, { delimiter = ',', quote = '"', skipEmptyLines = true } = {}) {
  const source = String(text).replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let fieldStarted = false;
  const pushField = () => { row.push(field); field = ''; fieldStarted = false; };
  const pushRow = () => {
    pushField();
    if (!(skipEmptyLines && row.length === 1 && row[0] === '')) rows.push(row);
    row = [];
  };
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (inQuotes) {
      if (ch === quote) {
        if (source[i + 1] === quote) { field += quote; i++; }
        else inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === quote && !fieldStarted && field === '') {
      inQuotes = true;
      fieldStarted = true;
    } else if (ch === delimiter) {
      pushField();
    } else if (ch === '\r') {
      if (source[i + 1] === '\n') i++;
      pushRow();
    } else if (ch === '\n') {
      pushRow();
    } else {
      field += ch;
      fieldStarted = true;
    }
  }
  if (inQuotes) throw new SyntaxError('unterminated quoted CSV field');
  if (field !== '' || row.length || fieldStarted) pushRow();
  return rows;
}
export function stringifyCsv(rows, { delimiter = ',', quote = '"', newline = '\r\n', quoteAll = false } = {}) {
  const escapeField = (value) => {
    if (value == null) return '';
    const text = value instanceof Date ? value.toISOString() : String(value);
    const needsQuote = quoteAll || text.includes(delimiter) || text.includes(quote) ||
      text.includes('\n') || text.includes('\r') || /^\s|\s$/.test(text);
    return needsQuote ? quote + text.split(quote).join(quote + quote) + quote : text;
  };
  return rows.map((row) => row.map(escapeField).join(delimiter)).join(newline) +
    (rows.length ? newline : '');
}
export function inferCsvValue(text) {
  const s = String(text).trim();
  if (s === '') return null;
  if (/^(true|false)$/i.test(s)) return s.toLowerCase() === 'true';
  if (/^[+-]?\d+$/.test(s)) {
    const n = Number(s);
    if (Number.isSafeInteger(n)) return n;
    return s;
  }
  if (/^[+-]?(\d+\.\d*|\.\d+|\d+)([eE][+-]?\d+)?$/.test(s)) return Number(s);
  if (/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?)?$/.test(s)) {
    const date = new Date(s.replace(' ', 'T'));
    if (!Number.isNaN(date.getTime())) return date;
  }
  return text;
}
export function csvToObjects(text, { delimiter = ',', inferTypes = false, headers = null } = {}) {
  const rows = parseCsv(text, { delimiter });
  if (!rows.length) return [];
  const headerRow = headers ?? rows[0];
  const dataRows = headers ? rows : rows.slice(1);
  return dataRows.map((row) => {
    const object = {};
    headerRow.forEach((header, i) => {
      const raw = row[i] ?? '';
      object[header] = inferTypes ? inferCsvValue(raw) : raw;
    });
    return object;
  });
}
export function objectsToCsv(objects, { headers = null, delimiter = ',' } = {}) {
  const rows = [...objects];
  const cols = headers ?? [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const matrix = [cols, ...rows.map((row) => cols.map((col) => row[col] ?? ''))];
  return stringifyCsv(matrix, { delimiter });
}
export function detectDelimiter(text, candidates = [',', ';', '\t', '|']) {
  const sample = String(text).split(/\r?\n/).slice(0, 10).filter(Boolean);
  let best = candidates[0];
  let bestScore = -1;
  for (const delimiter of candidates) {
    let counts;
    try {
      counts = sample.map((line) => parseCsv(line, { delimiter })[0]?.length ?? 1);
    } catch {
      continue;
    }
    const first = counts[0] ?? 1;
    if (first < 2) continue;
    const consistent = counts.filter((c) => c === first).length;
    const score = consistent * 100 + first;
    if (score > bestScore) { bestScore = score; best = delimiter; }
  }
  return best;
}
export function parseTsv(text, options = {}) {
  return parseCsv(text, { ...options, delimiter: '\t' });
}
export function transposeRows(rows) {
  if (!rows.length) return [];
  const width = Math.max(...rows.map((row) => row.length));
  return Array.from({ length: width }, (_, c) => rows.map((row) => row[c] ?? ''));
}
export function columnStats(objects, column) {
  const values = objects.map((row) => Number(row[column])).filter(Number.isFinite);
  if (!values.length) return { count: 0, sum: 0, mean: NaN, min: NaN, max: NaN };
  const sorted = [...values].sort((a, b) => a - b);
  const sum = values.reduce((a, b) => a + b, 0);
  return {
    count: values.length,
    sum,
    mean: sum / values.length,
    median: sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2,
    min: sorted[0],
    max: sorted.at(-1),
  };
}
export function groupCsvBy(objects, column) {
  const groups = new Map();
  for (const row of objects) {
    const key = row[column];
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return groups;
}
export class CsvWriter {
  #rows = [];
  #delimiter;
  constructor({ delimiter = ',' } = {}) { this.#delimiter = delimiter; }
  writeRow(row) { this.#rows.push([...row]); return this; }
  writeObject(object, headers) {
    return this.writeRow(headers.map((header) => object[header] ?? ''));
  }
  toString() { return stringifyCsv(this.#rows, { delimiter: this.#delimiter }); }
  get rowCount() { return this.#rows.length; }
  clear() { this.#rows = []; }
}
export function* iterateCsvRows(text, options = {}) {
  yield* parseCsv(text, options);
}
