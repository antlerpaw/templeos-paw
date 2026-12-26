// CSV/TSV parsing and serialization with delimiter detection, quoting,
// embedded newlines and typed import helpers.
import { inferValue, isError, toText, generalFormatNumber } from "./values.mjs";

export function detectDelimiter(text) {
  const sample = String(text).split(/\r?\n/).slice(0, 10).join("\n");
  const candidates = [",", ";", "\t", "|"];
  let best = ",";
  let bestScore = -1;
  for (const delimiter of candidates) {
    let count = 0;
    let inQuotes = false;
    for (const ch of sample) {
      if (ch === '"') inQuotes = !inQuotes;
      else if (ch === delimiter && !inQuotes) count++;
    }
    // Prefer delimiters that appear consistently across lines.
    const lines = sample.split(/\r?\n/).filter((l) => l.length > 0);
    const perLine = lines.map((line) => line.split(delimiter).length - 1);
    const consistent = perLine.length > 1 && perLine.every((n) => n === perLine[0] && n > 0);
    const score = count + (consistent ? 1000 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = delimiter;
    }
  }
  return best;
}

// RFC-4180-ish parser: quoted fields, doubled quotes, CRLF or LF endings,
// embedded delimiters/newlines inside quotes.
export function parseCSV(text, { delimiter = null, trimFields = false } = {}) {
  const source = String(text).replace(/^\uFEFF/, "");
  const delim = delimiter ?? detectDelimiter(source);
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let fieldQuoted = false;
  let i = 0;
  const endField = () => {
    row.push(trimFields && !fieldQuoted ? field.trim() : field);
    field = "";
    fieldQuoted = false;
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };
  while (i < source.length) {
    const ch = source[i];
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field === "") {
      inQuotes = true;
      fieldQuoted = true;
      i++;
      continue;
    }
    if (ch === delim) {
      endField();
      i++;
      continue;
    }
    if (ch === "\r") {
      if (source[i + 1] === "\n") i++;
      endRow();
      i++;
      continue;
    }
    if (ch === "\n") {
      endRow();
      i++;
      continue;
    }
    field += ch;
    i++;
  }
  if (inQuotes) throw new Error("Unterminated quoted field in CSV input");
  if (field !== "" || row.length > 0) endRow();
  // Drop a single trailing empty row produced by a final newline.
  if (rows.length > 0) {
    const last = rows[rows.length - 1];
    if (last.length === 1 && last[0] === "" && source.endsWith("\n")) rows.pop();
  }
  return rows;
}

export function parseCSVWithHeader(text, options = {}) {
  const rows = parseCSV(text, options);
  if (rows.length === 0) return { headers: [], records: [] };
  const headers = rows[0].map((h, idx) => (h === "" ? `Column${idx + 1}` : h));
  const records = rows.slice(1).map((row) => {
    const record = {};
    headers.forEach((header, idx) => {
      record[header] = row[idx] ?? "";
    });
    return record;
  });
  return { headers, records };
}

function needsQuoting(text, delimiter) {
  return text.includes(delimiter) || text.includes('"') ||
    text.includes("\n") || text.includes("\r") ||
    text.startsWith(" ") || text.endsWith(" ");
}

export function stringifyCSV(rows, { delimiter = ",", quoteAll = false, eol = "\r\n" } = {}) {
  const lines = rows.map((row) => row.map((value) => {
    let text;
    if (value === null || value === undefined) text = "";
    else if (isError(value)) text = value.code;
    else if (typeof value === "number") text = generalFormatNumber(value);
    else if (typeof value === "boolean") text = value ? "TRUE" : "FALSE";
    else text = String(value);
    if (quoteAll || needsQuoting(text, delimiter)) {
      return '"' + text.replace(/"/g, '""') + '"';
    }
    return text;
  }).join(delimiter));
  return lines.join(eol) + (lines.length ? eol : "");
}

export function recordsToCSV(records, headers = null, options = {}) {
  const cols = headers ?? [...new Set(records.flatMap((r) => Object.keys(r)))];
  const rows = [cols, ...records.map((r) => cols.map((c) => r[c] ?? ""))];
  return stringifyCSV(rows, options);
}

// Convert parsed CSV text rows into typed cell inputs. Formulas (leading =)
// are preserved when `keepFormulas` is set, otherwise kept as text.
export function typedRows(rows, { keepFormulas = true } = {}) {
  return rows.map((row) => row.map((field) => {
    if (keepFormulas && typeof field === "string" && field.startsWith("=") && field.length > 1) {
      return { value: field, kind: "formula", format: null };
    }
    return inferValue(field);
  }));
}

export function rowsToDisplayText(rows, options = {}) {
  return stringifyCSV(rows.map((row) => row.map((v) => {
    const text = toText(v);
    return isError(text) ? text.code : text;
  })), options);
}
