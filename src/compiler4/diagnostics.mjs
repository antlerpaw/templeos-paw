export function makeSpan(start, end, line, col, endLine, endCol) {
  return {
    start,
    end,
    line,
    col,
    endLine: endLine === undefined ? line : endLine,
    endCol: endCol === undefined ? col : endCol,
  };
}
export function spanJoin(a, b) {
  if (!a) {
    return b;
  }
  if (!b) {
    return a;
  }
  return {
    start: a.start,
    end: b.end,
    line: a.line,
    col: a.col,
    endLine: b.endLine,
    endCol: b.endCol,
  };
}
export function dummySpan() {
  return makeSpan(0, 0, 1, 1, 1, 1);
}
export class Diagnostic {
  constructor(severity, code, message, span) {
    this.severity = severity;
    this.code = code;
    this.message = message;
    this.span = span || dummySpan();
    this.labels = [];
    this.notes = [];
    this.help = null;
  }
  label(span, text) {
    this.labels.push({ span: span || this.span, text });
    return this;
  }
  note(text) {
    this.notes.push(text);
    return this;
  }
  withHelp(text) {
    this.help = text;
    return this;
  }
  isError() {
    return this.severity === "error";
  }
  toJSON() {
    return {
      severity: this.severity,
      code: this.code,
      message: this.message,
      span: this.span,
      labels: this.labels,
      notes: this.notes,
      help: this.help,
    };
  }
  format(source) {
    const lines = [];
    const head = this.code
      ? `${this.severity}[${this.code}]: ${this.message}`
      : `${this.severity}: ${this.message}`;
    lines.push(head);
    if (source !== undefined && source !== null) {
      lines.push(...renderSpan(source, this.span, this.labels));
    } else {
      lines.push(`  --> ${this.span.line}:${this.span.col}`);
    }
    for (const note of this.notes) {
      lines.push(`  = note: ${note}`);
    }
    if (this.help) {
      lines.push(`  = help: ${this.help}`);
    }
    return lines.join("\n");
  }
}
export function errorDiag(code, message, span) {
  return new Diagnostic("error", code, message, span);
}
export function warningDiag(code, message, span) {
  return new Diagnostic("warning", code, message, span);
}
export function renderSpan(source, span, labels) {
  const srcLines = String(source).split("\n");
  const out = [];
  const lineNo = Math.max(1, Math.min(span.line, srcLines.length || 1));
  const text = srcLines[lineNo - 1] || "";
  const gutter = String(lineNo).length;
  const pad = " ".repeat(gutter);
  out.push(`${pad} --> ${lineNo}:${span.col}`);
  out.push(`${pad}  |`);
  out.push(`${lineNo} | ${text}`);
  const startCol = Math.max(1, span.col);
  let width = 1;
  if (span.endLine === span.line && span.endCol > span.col) {
    width = span.endCol - span.col;
  }
  width = Math.max(1, Math.min(width, Math.max(1, text.length - startCol + 1)));
  const caretPad = " ".repeat(startCol - 1);
  const carets = "^".repeat(width);
  let labelText = "";
  if (labels && labels.length > 0) {
    labelText = " " + labels[0].text;
  }
  out.push(`${pad}  | ${caretPad}${carets}${labelText}`);
  if (labels && labels.length > 1) {
    for (let i = 1; i < labels.length; i += 1) {
      const lab = labels[i];
      if (lab.span.line === lineNo) {
        const p = " ".repeat(Math.max(0, lab.span.col - 1));
        out.push(`${pad}  | ${p}- ${lab.text}`);
      } else {
        out.push(`${pad}  | (${lab.span.line}:${lab.span.col}) ${lab.text}`);
      }
    }
  }
  return out;
}
export class DiagnosticBag {
  constructor() {
    this.items = [];
  }
  add(diag) {
    this.items.push(diag);
    return diag;
  }
  error(code, message, span) {
    const d = errorDiag(code, message, span);
    this.items.push(d);
    return d;
  }
  warning(code, message, span) {
    const d = warningDiag(code, message, span);
    this.items.push(d);
    return d;
  }
  hasErrors() {
    return this.items.some((d) => d.isError());
  }
  errors() {
    return this.items.filter((d) => d.isError());
  }
  warnings() {
    return this.items.filter((d) => d.severity === "warning");
  }
  get length() {
    return this.items.length;
  }
  merge(other) {
    for (const d of other.items) {
      this.items.push(d);
    }
    return this;
  }
  dedupe() {
    const seen = new Set();
    const kept = [];
    for (const d of this.items) {
      const key = [d.code, d.message, d.span.start, d.span.end].join("|");
      if (!seen.has(key)) {
        seen.add(key);
        kept.push(d);
      }
    }
    this.items = kept;
    return this;
  }
  sorted() {
    return [...this.items].sort((a, b) => {
      if (a.span.start !== b.span.start) {
        return a.span.start - b.span.start;
      }
      return String(a.code).localeCompare(String(b.code));
    });
  }
  formatAll(source) {
    return this.sorted()
      .map((d) => d.format(source))
      .join("\n\n");
  }
  codes() {
    return this.items.map((d) => d.code);
  }
  hasCode(code) {
    return this.items.some((d) => d.code === code);
  }
}
export const Codes = {
  LexUnexpected: "E0001",
  LexUnterminatedString: "E0002",
  LexUnterminatedComment: "E0003",
  LexBadNumber: "E0004",
  ParseExpected: "E0005",
  ParseUnexpected: "E0006",
  UnknownName: "E0425",
  UnknownType: "E0412",
  UnknownField: "E0609",
  UnknownVariant: "E0599",
  UnknownMethod: "E0599",
  TypeMismatch: "E0308",
  ArgCount: "E0061",
  NotCallable: "E0618",
  NotIndexable: "E0608",
  MissingField: "E0063",
  DuplicateDef: "E0428",
  NonExhaustive: "E0004",
  UnreachablePattern: "W0001",
  UseAfterMove: "E0382",
  BorrowConflictMut: "E0502",
  BorrowConflictShared: "E0503",
  AssignWhileBorrowed: "E0506",
  AssignImmutable: "E0384",
  MutateThroughShared: "E0596",
  MoveWhileBorrowed: "E0505",
  DanglingRef: "E0515",
  MissingLifetime: "E0106",
  LifetimeMismatch: "E0623",
  TraitNotImpl: "E0277",
  MissingTraitMethod: "E0046",
  ReturnMismatch: "E0308",
  BreakOutside: "E0268",
  ConditionNotBool: "E0308",
  OccursCheck: "E0308",
  UnusedVar: "W0002",
  UnusedMut: "W0003",
};
export function summarize(bag) {
  const errors = bag.errors().length;
  const warnings = bag.warnings().length;
  return { errors, warnings, ok: errors === 0 };
}
