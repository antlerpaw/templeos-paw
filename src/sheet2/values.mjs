// Value model for sheet2: scalars, errors, ranges, coercion, criteria,
// Excel-style date serials and number formatting. No dependencies.

export class FormulaError extends Error {
  constructor(message, position = -1) {
    super(message);
    this.name = "FormulaError";
    this.position = position;
  }
}

export class CellError {
  constructor(code) {
    this.code = code;
    this.isCellError = true;
  }
  toString() {
    return this.code;
  }
  toJSON() {
    return { error: this.code };
  }
}

export const ERR = {
  div0: () => new CellError("#DIV/0!"),
  value: () => new CellError("#VALUE!"),
  ref: () => new CellError("#REF!"),
  name: () => new CellError("#NAME?"),
  na: () => new CellError("#N/A"),
  num: () => new CellError("#NUM!"),
  nullErr: () => new CellError("#NULL!"),
  cycle: () => new CellError("#CYCLE!"),
  spill: () => new CellError("#SPILL!"),
  calc: () => new CellError("#CALC!"),
};

export function isError(v) {
  return v instanceof CellError || (v !== null && typeof v === "object" && v.isCellError === true);
}

export function isEmpty(v) {
  return v === null || v === undefined || v === "";
}

// A rectangular block of evaluated cell values. `meta` remembers where the
// block came from (sheet + top-left corner) so implicit intersection and
// OFFSET/INDEX style functions can reason about position.
export class RangeValue {
  constructor(values, meta = {}) {
    this.values = values;
    this.sheet = meta.sheet ?? null;
    this.c1 = meta.c1 ?? 1;
    this.r1 = meta.r1 ?? 1;
    this.isRangeValue = true;
  }
  get rows() {
    return this.values.length;
  }
  get cols() {
    return this.values.length === 0 ? 0 : this.values[0].length;
  }
  get(row, col) {
    if (row < 0 || row >= this.rows) return ERR.ref();
    if (col < 0 || col >= this.cols) return ERR.ref();
    const v = this.values[row][col];
    return v === undefined ? null : v;
  }
  rowValues(row) {
    return this.values[row] ? [...this.values[row]] : [];
  }
  colValues(col) {
    return this.values.map((r) => (r[col] === undefined ? null : r[col]));
  }
  flatten() {
    const out = [];
    for (const row of this.values) {
      for (const v of row) out.push(v === undefined ? null : v);
    }
    return out;
  }
  map(fn) {
    return new RangeValue(
      this.values.map((row, r) => row.map((v, c) => fn(v === undefined ? null : v, r, c))),
      { sheet: this.sheet, c1: this.c1, r1: this.r1 },
    );
  }
  transpose() {
    const out = [];
    for (let c = 0; c < this.cols; c++) {
      const row = [];
      for (let r = 0; r < this.rows; r++) row.push(this.get(r, c));
      out.push(row);
    }
    return new RangeValue(out, { sheet: this.sheet, c1: this.c1, r1: this.r1 });
  }
  slice(r1, c1, r2, c2) {
    const out = [];
    for (let r = r1; r <= r2; r++) {
      const row = [];
      for (let c = c1; c <= c2; c++) row.push(this.get(r, c));
      out.push(row);
    }
    return new RangeValue(out, {
      sheet: this.sheet,
      c1: this.c1 + c1,
      r1: this.r1 + r1,
    });
  }
  toJSON() {
    return this.values;
  }
}

export function isRange(v) {
  return v instanceof RangeValue || (v !== null && typeof v === "object" && v.isRangeValue === true);
}

export function asRange(v) {
  if (isRange(v)) return v;
  return new RangeValue([[v === undefined ? null : v]]);
}

// Reduce a value to a scalar. A 1x1 range unwraps; a wider range uses
// implicit intersection against the formula cell when possible.
export function unwrapScalar(v, ctx = null) {
  if (!isRange(v)) return v === undefined ? null : v;
  if (v.rows === 1 && v.cols === 1) return v.get(0, 0);
  if (ctx && ctx.cell) {
    const { col, row } = ctx.cell;
    const inCols = col >= v.c1 && col < v.c1 + v.cols;
    const inRows = row >= v.r1 && row < v.r1 + v.rows;
    if (v.cols === 1 && inRows) return v.get(row - v.r1, 0);
    if (v.rows === 1 && inCols) return v.get(0, col - v.c1);
    if (inCols && inRows) return v.get(row - v.r1, col - v.c1);
  }
  return ERR.value();
}

const NUMERIC_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

export function parseNumberString(text) {
  if (typeof text !== "string") return null;
  let s = text.trim();
  if (s === "") return null;
  let scale = 1;
  if (s.endsWith("%")) {
    scale = 0.01;
    s = s.slice(0, -1).trim();
  }
  let negative = false;
  if (s.startsWith("(") && s.endsWith(")")) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  s = s.replace(/[$€£¥\s]/g, "").replace(/,(?=\d{3}(\D|$))/g, "");
  if (!NUMERIC_RE.test(s)) return null;
  const n = Number(s) * scale;
  return negative ? -n : n;
}

// Coerce to number following spreadsheet rules. Returns number or CellError.
export function toNumber(v, ctx = null) {
  const s = unwrapScalar(v, ctx);
  if (isError(s)) return s;
  if (s === null || s === undefined) return 0;
  if (typeof s === "number") return s;
  if (typeof s === "boolean") return s ? 1 : 0;
  if (s instanceof Date) return dateToSerial(s);
  if (typeof s === "string") {
    const trimmed = s.trim();
    if (trimmed === "") return ERR.value();
    const upper = trimmed.toUpperCase();
    if (upper === "TRUE") return 1;
    if (upper === "FALSE") return 0;
    const n = parseNumberString(trimmed);
    if (n !== null) return n;
    const serial = parseDateString(trimmed);
    if (serial !== null) return serial;
    return ERR.value();
  }
  return ERR.value();
}

export function toBoolean(v, ctx = null) {
  const s = unwrapScalar(v, ctx);
  if (isError(s)) return s;
  if (s === null || s === undefined) return false;
  if (typeof s === "boolean") return s;
  if (typeof s === "number") return s !== 0;
  if (typeof s === "string") {
    const upper = s.trim().toUpperCase();
    if (upper === "TRUE") return true;
    if (upper === "FALSE") return false;
    const n = parseNumberString(s);
    if (n !== null) return n !== 0;
    return ERR.value();
  }
  return ERR.value();
}

export function generalFormatNumber(n) {
  if (Object.is(n, -0)) n = 0;
  if (!Number.isFinite(n)) return String(n);
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  const abs = Math.abs(n);
  if (abs !== 0 && (abs >= 1e11 || abs < 1e-4)) {
    return n.toExponential(6).replace(/\.?0+e/, "e").replace("e", "E");
  }
  let s = n.toPrecision(11);
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  return s;
}

export function toText(v, ctx = null) {
  const s = unwrapScalar(v, ctx);
  if (isError(s)) return s;
  if (s === null || s === undefined) return "";
  if (typeof s === "boolean") return s ? "TRUE" : "FALSE";
  if (typeof s === "number") return generalFormatNumber(s);
  if (s instanceof Date) return formatSerialAsDate(dateToSerial(s), "yyyy-mm-dd");
  return String(s);
}

// Excel comparison ordering: numbers < text < logicals. Text compares
// case-insensitively. Empty adopts the type of the other side.
export function compareValues(a, b, ctx = null) {
  let x = unwrapScalar(a, ctx);
  let y = unwrapScalar(b, ctx);
  if (isError(x) || isError(y)) return null;
  if (x === null || x === undefined) x = typeof y === "string" ? "" : typeof y === "boolean" ? false : 0;
  if (y === null || y === undefined) y = typeof x === "string" ? "" : typeof x === "boolean" ? false : 0;
  const rank = (v) => (typeof v === "number" ? 0 : typeof v === "string" ? 1 : 2);
  const rx = rank(x);
  const ry = rank(y);
  if (rx !== ry) return rx < ry ? -1 : 1;
  if (typeof x === "number") return x < y ? -1 : x > y ? 1 : 0;
  if (typeof x === "boolean") return x === y ? 0 : x ? 1 : -1;
  const sx = x.toLowerCase();
  const sy = y.toLowerCase();
  return sx < sy ? -1 : sx > sy ? 1 : 0;
}

export function valuesEqual(a, b, ctx = null) {
  return compareValues(a, b, ctx) === 0;
}

export function wildcardToRegExp(pattern) {
  let out = "^";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "~" && i + 1 < pattern.length && "*?~".includes(pattern[i + 1])) {
      out += escapeRegExpChar(pattern[++i]);
    } else if (ch === "*") {
      out += ".*";
    } else if (ch === "?") {
      out += ".";
    } else {
      out += escapeRegExpChar(ch);
    }
  }
  return new RegExp(out + "$", "is");
}

function escapeRegExpChar(ch) {
  return /[.*+?^${}()|[\]\\]/.test(ch) ? "\\" + ch : ch;
}

const CRITERIA_OPS = [">=", "<=", "<>", ">", "<", "="];

// COUNTIF-style criteria: ">=10", "<>x", "a*", plain values, booleans.
export function criteriaMatch(value, criteria) {
  if (isError(criteria)) return false;
  if (isError(value)) return false;
  if (typeof criteria === "number" || typeof criteria === "boolean") {
    return valuesEqual(value, criteria);
  }
  if (criteria === null || criteria === undefined) return isEmpty(value);
  const text = String(criteria);
  for (const op of CRITERIA_OPS) {
    if (text.startsWith(op)) {
      const rest = text.slice(op.length);
      return matchWithOperator(value, op, rest);
    }
  }
  return matchWithOperator(value, "=", text);
}

function matchWithOperator(value, op, rest) {
  const trimmed = rest.trim();
  if (trimmed === "") {
    if (op === "=") return isEmpty(value);
    if (op === "<>") return !isEmpty(value);
    return false;
  }
  const asNumber = parseNumberString(trimmed);
  const upper = trimmed.toUpperCase();
  let target;
  if (asNumber !== null) target = asNumber;
  else if (upper === "TRUE") target = true;
  else if (upper === "FALSE") target = false;
  else {
    const serial = parseDateString(trimmed);
    target = serial !== null && typeof value === "number" ? serial : trimmed;
  }
  if (op === "=" || op === "<>") {
    let equal;
    if (typeof target === "string" && (target.includes("*") || target.includes("?"))) {
      equal = typeof value === "string" && wildcardToRegExp(target).test(value);
    } else if (typeof target === "string" && typeof value === "string") {
      equal = value.toLowerCase() === target.toLowerCase();
    } else {
      equal = valuesEqual(value, target);
    }
    return op === "=" ? equal : !equal;
  }
  const cmp = compareValues(value, target);
  if (cmp === null) return false;
  if (op === ">") return cmp > 0;
  if (op === ">=") return cmp >= 0;
  if (op === "<") return cmp < 0;
  return cmp <= 0;
}

// ---- Date serials (Excel 1900 system, epoch 1899-12-30, no leap bug) ----
const EPOCH_MS = Date.UTC(1899, 11, 30);
const DAY_MS = 86400000;

export function dateToSerial(date) {
  const ms = Date.UTC(
    date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(),
    date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(),
    date.getUTCMilliseconds(),
  );
  return (ms - EPOCH_MS) / DAY_MS;
}

export function serialFromParts(year, month, day, hour = 0, minute = 0, second = 0) {
  // Out-of-range months/days roll over, like DATE(2024,13,32).
  const ms = Date.UTC(year, month - 1, day, hour, minute, second);
  return (ms - EPOCH_MS) / DAY_MS;
}

export function serialToParts(serial) {
  const d = new Date(EPOCH_MS + Math.round(serial * DAY_MS));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
    weekday: d.getUTCDay(), // 0 = Sunday
  };
}

export function serialToDate(serial) {
  return new Date(EPOCH_MS + Math.round(serial * DAY_MS));
}

const ISO_DATE_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
const SLASH_DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const TIME_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i;

export function parseDateString(text) {
  if (typeof text !== "string") return null;
  const s = text.trim();
  let m = ISO_DATE_RE.exec(s);
  if (m) {
    return serialFromParts(+m[1], +m[2], +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  }
  m = SLASH_DATE_RE.exec(s);
  if (m) return serialFromParts(+m[3], +m[1], +m[2]);
  m = TIME_RE.exec(s);
  if (m) {
    let hour = +m[1];
    const ampm = m[4]?.toUpperCase();
    if (ampm === "PM" && hour < 12) hour += 12;
    if (ampm === "AM" && hour === 12) hour = 0;
    return (hour * 3600 + +m[2] * 60 + +(m[3] ?? 0)) / 86400;
  }
  return null;
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function formatSerialAsDate(serial, pattern) {
  const p = serialToParts(serial);
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  let hour12 = p.hour % 12;
  if (hour12 === 0) hour12 = 12;
  const tokens = [
    ["yyyy", String(p.year)],
    ["yy", pad(p.year % 100)],
    ["mmmm", MONTH_NAMES[p.month - 1]],
    ["mmm", MONTH_NAMES[p.month - 1].slice(0, 3)],
    ["mm", pad(p.month)],
    ["m", String(p.month)],
    ["dddd", DAY_NAMES[p.weekday]],
    ["ddd", DAY_NAMES[p.weekday].slice(0, 3)],
    ["dd", pad(p.day)],
    ["d", String(p.day)],
    ["hh", pad(p.hour)],
    ["h", String(p.hour)],
    ["nn", pad(p.minute)],
    ["ss", pad(p.second)],
    ["s", String(p.second)],
    ["AM/PM", p.hour < 12 ? "AM" : "PM"],
  ];
  // Minutes reuse "m" in Excel when next to hours; we accept "nn" plus a
  // post-pass: "h:mm" means minutes. Handle by placeholder protection.
  let pat = pattern.replace(/([hH]{1,2}):mm/g, "$1:nn").replace(/mm:ss/g, "nn:ss");
  let out = "";
  let i = 0;
  while (i < pat.length) {
    if (pat[i] === '"') {
      const end = pat.indexOf('"', i + 1);
      if (end === -1) { out += pat.slice(i + 1); break; }
      out += pat.slice(i + 1, end);
      i = end + 1;
      continue;
    }
    let matched = false;
    for (const [token, replacement] of tokens) {
      if (pat.slice(i, i + token.length).toLowerCase() === token.toLowerCase()) {
        // Single m/d/h must not swallow a longer run already handled above.
        out += token === "AM/PM" ? replacement : replacement;
        i += token.length;
        matched = true;
        break;
      }
    }
    if (!matched) out += pat[i++];
  }
  return out;
}

function isDatePattern(pattern) {
  const stripped = pattern.replace(/"[^"]*"/g, "");
  return /[ymdhs]/i.test(stripped) && !/[0#]/.test(stripped.replace(/[ymdhs]/gi, ""));
}

// TEXT()-style formatting: sections positive;negative;zero;text.
export function formatNumber(value, pattern) {
  if (isError(value)) return value;
  const num = typeof value === "number" ? value : toNumber(value);
  if (isError(num)) {
    if (typeof value === "string") return value;
    return num;
  }
  if (!pattern || pattern === "General") return generalFormatNumber(num);
  const sections = splitFormatSections(pattern);
  let section;
  let magnitude = num;
  if (num > 0 || sections.length === 1) section = sections[0];
  else if (num < 0) {
    section = sections[1] ?? sections[0];
    magnitude = sections[1] ? Math.abs(num) : num;
  } else section = sections[2] ?? sections[0];
  if (isDatePattern(section)) return formatSerialAsDate(num, section);
  return formatNumericSection(magnitude, section);
}

function splitFormatSections(pattern) {
  const sections = [];
  let current = "";
  let inQuote = false;
  for (const ch of pattern) {
    if (ch === '"') inQuote = !inQuote;
    if (ch === ";" && !inQuote) {
      sections.push(current);
      current = "";
    } else current += ch;
  }
  sections.push(current);
  return sections;
}

function formatNumericSection(num, section) {
  if (/^general$/i.test(section.trim())) return generalFormatNumber(num);
  const literals = [];
  let skeleton = "";
  for (let i = 0; i < section.length; i++) {
    const ch = section[i];
    if (ch === '"') {
      const end = section.indexOf('"', i + 1);
      const text = end === -1 ? section.slice(i + 1) : section.slice(i + 1, end);
      literals.push(text);
      skeleton += "\u0001" + (literals.length - 1) + "\u0002";
      i = end === -1 ? section.length : end;
    } else if (ch === "\\" && i + 1 < section.length) {
      literals.push(section[++i]);
      skeleton += "\u0001" + (literals.length - 1) + "\u0002";
    } else {
      skeleton += ch;
    }
  }
  const percent = skeleton.includes("%");
  let scaled = percent ? num * 100 : num;
  const trailingCommas = (skeleton.match(/0(,+)(?![0#])/)?.[1].length) ?? 0;
  if (trailingCommas) scaled /= 1000 ** trailingCommas;
  const sciMatch = /([0#]+(?:\.[0#]+)?)[eE]([+-])([0]+)/.exec(skeleton);
  let rendered;
  if (sciMatch) {
    const decimals = (sciMatch[1].split(".")[1] ?? "").length;
    rendered = scaled.toExponential(decimals).replace("e", "E");
    const [mantissa, exp] = rendered.split("E");
    const expNum = Number(exp);
    const sign = expNum < 0 ? "-" : sciMatch[2] === "+" ? "+" : "";
    rendered = mantissa + "E" + sign + String(Math.abs(expNum)).padStart(sciMatch[3].length, "0");
    skeleton = skeleton.replace(sciMatch[0], "\u0003");
  } else {
    const coreMatch = /[#0][#0,]*(?:\.[0#]+)?/.exec(skeleton);
    if (!coreMatch) {
      return restoreLiterals(skeleton, literals).replace(/%/g, "%");
    }
    const core = coreMatch[0].replace(/,+$/, "");
    const [intPattern, fracPattern = ""] = core.split(".");
    const grouping = intPattern.includes(",");
    const minIntDigits = (intPattern.match(/0/g) ?? []).length;
    const fixedDecimals = (fracPattern.match(/0/g) ?? []).length;
    const maxDecimals = fracPattern.length;
    const negative = scaled < 0;
    const abs = Math.abs(scaled);
    let fixed = abs.toFixed(maxDecimals);
    let [intPart, fracPart = ""] = fixed.split(".");
    while (fracPart.length > fixedDecimals && fracPart.endsWith("0")) {
      fracPart = fracPart.slice(0, -1);
    }
    if (intPart === "0" && minIntDigits === 0 && abs < 1) intPart = "";
    intPart = intPart.padStart(minIntDigits, "0");
    if (grouping) intPart = groupThousands(intPart);
    rendered = (negative ? "-" : "") + intPart + (fracPart ? "." + fracPart : "");
    skeleton = skeleton.replace(coreMatch[0], "\u0003");
  }
  const withNumber = skeleton.replace("\u0003", rendered);
  return restoreLiterals(withNumber, literals);
}

function restoreLiterals(text, literals) {
  return text.replace(/\u0001(\d+)\u0002/g, (_, idx) => literals[Number(idx)] ?? "");
}

function groupThousands(intPart) {
  let out = "";
  let rest = intPart;
  while (rest.length > 3) {
    out = "," + rest.slice(-3) + out;
    rest = rest.slice(0, -3);
  }
  return rest + out;
}

export const NUMBER_FORMATS = {
  general: "General",
  number: "#,##0.00",
  integer: "#,##0",
  percent: "0.00%",
  percent0: "0%",
  currency: '"$"#,##0.00',
  accounting: '_("$"* #,##0.00_);_("$"* (#,##0.00);_("$"* "-"??_);_(@_)',
  date: "yyyy-mm-dd",
  dateTime: "yyyy-mm-dd hh:nn:ss",
  time: "hh:nn:ss",
  scientific: "0.00E+00",
};

// Infer a typed value from user/CSV text. Returns {value, kind, format}.
export function inferValue(text) {
  if (typeof text !== "string") return { value: text, kind: typeof text, format: null };
  const trimmed = text.trim();
  if (trimmed === "") return { value: null, kind: "empty", format: null };
  const upper = trimmed.toUpperCase();
  if (upper === "TRUE") return { value: true, kind: "boolean", format: null };
  if (upper === "FALSE") return { value: false, kind: "boolean", format: null };
  if (/^[+-]?(\d+\.?\d*|\.\d+)%$/.test(trimmed)) {
    return { value: parseNumberString(trimmed), kind: "percent", format: NUMBER_FORMATS.percent };
  }
  if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(trimmed)) {
    return { value: Number(trimmed), kind: "number", format: null };
  }
  if (ISO_DATE_RE.test(trimmed)) {
    const hasTime = /[ T]\d/.test(trimmed);
    return {
      value: parseDateString(trimmed),
      kind: "date",
      format: hasTime ? NUMBER_FORMATS.dateTime : NUMBER_FORMATS.date,
    };
  }
  if (TIME_RE.test(trimmed)) {
    return { value: parseDateString(trimmed), kind: "time", format: NUMBER_FORMATS.time };
  }
  return { value: text, kind: "text", format: null };
}

export function escapeXml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function interpolateColor(colorA, colorB, t) {
  const a = parseHexColor(colorA);
  const b = parseHexColor(colorB);
  const clamped = Math.min(1, Math.max(0, t));
  const channel = (x, y) => Math.round(x + (y - x) * clamped);
  const toHex = (n) => n.toString(16).padStart(2, "0");
  return "#" + toHex(channel(a[0], b[0])) + toHex(channel(a[1], b[1])) + toHex(channel(a[2], b[2]));
}

export function parseHexColor(color) {
  let hex = String(color).replace(/^#/, "");
  if (hex.length === 3) hex = hex.split("").map((c) => c + c).join("");
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return [0, 0, 0];
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
}
