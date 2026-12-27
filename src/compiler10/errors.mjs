export class PawRubyError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = options.name || "PawRubyError";
    this.line = options.line ?? null;
    this.column = options.column ?? null;
    this.filename = options.filename || "(pawruby)";
    this.source = options.source || null;
    this.rubyClass = options.rubyClass || null;
    this.rubyObject = options.rubyObject || null;
    this.output = options.output ?? null;
    this.backtrace = options.backtrace || [];
  }
  location() {
    if (this.line == null) {
      return this.filename;
    }
    if (this.column == null) {
      return `${this.filename}:${this.line}`;
    }
    return `${this.filename}:${this.line}:${this.column}`;
  }
  excerpt() {
    if (!this.source || this.line == null) {
      return "";
    }
    const lines = String(this.source).split("\n");
    const text = lines[this.line - 1];
    if (text === undefined) {
      return "";
    }
    const caretColumn = Math.max(1, this.column || 1);
    const caret = " ".repeat(caretColumn - 1) + "^";
    return `${text}\n${caret}`;
  }
  format() {
    const head = `${this.location()}: ${this.message} (${this.name})`;
    const body = this.excerpt();
    if (!body) {
      return head;
    }
    return `${head}\n${body}`;
  }
  toString() {
    return this.format();
  }
}
export class PawSyntaxError extends PawRubyError {
  constructor(message, options = {}) {
    super(message, { ...options, name: "SyntaxError", rubyClass: "SyntaxError" });
  }
}
export class PawRuntimeError extends PawRubyError {
  constructor(message, options = {}) {
    super(message, { ...options, name: options.name || "RuntimeError" });
  }
}
export function syntaxError(message, token, source, filename) {
  const line = token ? token.line : null;
  const column = token ? token.column : null;
  return new PawSyntaxError(message, { line, column, source, filename });
}
export function nodeError(message, node, source, filename, rubyClass) {
  const line = node ? node.line : null;
  const column = node ? node.column : null;
  return new PawRuntimeError(message, {
    line,
    column,
    source,
    filename,
    rubyClass,
    name: rubyClass || "RuntimeError",
  });
}
export function attachLocation(error, node, source, filename) {
  if (error instanceof PawRubyError) {
    if (error.line == null && node) {
      error.line = node.line;
      error.column = node.column;
    }
    if (!error.source && source) {
      error.source = source;
    }
    if (filename && error.filename === "(pawruby)") {
      error.filename = filename;
    }
    if (node) {
      const where = `${filename || error.filename}:${node.line}`;
      if (!error.backtrace.includes(where)) {
        error.backtrace.push(where);
      }
    }
  }
  return error;
}
export function describeToken(token) {
  if (!token) {
    return "end of input";
  }
  if (token.type === "eof") {
    return "end of input";
  }
  if (token.type === "nl") {
    return "newline";
  }
  const shown = token.raw ?? token.value;
  return `${token.type} ${JSON.stringify(String(shown))}`;
}
