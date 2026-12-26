export class PawSyntaxError extends Error {
  constructor(message, line = null, col = null, sourceName = null) {
    super(formatPosition(message, line, col, sourceName));
    this.name = "PawSyntaxError";
    this.rawMessage = message;
    this.line = line;
    this.col = col;
    this.sourceName = sourceName;
  }
  toJSON() {
    return {
      name: this.name,
      message: this.rawMessage,
      line: this.line,
      col: this.col,
      sourceName: this.sourceName,
    };
  }
}
export class PawTypeError extends Error {
  constructor(message, line = null, col = null, sourceName = null) {
    super(formatPosition(message, line, col, sourceName));
    this.name = "PawTypeError";
    this.rawMessage = message;
    this.line = line;
    this.col = col;
    this.sourceName = sourceName;
  }
  toJSON() {
    return {
      name: this.name,
      message: this.rawMessage,
      line: this.line,
      col: this.col,
      sourceName: this.sourceName,
    };
  }
}
export class PawRuntimeError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = options.name ?? "PawRuntimeError";
    this.rawMessage = message;
    this.value = options.value ?? null;
    this.pawStack = options.pawStack ?? [];
    this.line = this.pawStack.length > 0 ? this.pawStack[0].line : null;
    this.col = this.pawStack.length > 0 ? this.pawStack[0].col : null;
    this.sourceName = options.sourceName ?? null;
  }
  formatStack() {
    const lines = [`${this.name}: ${this.rawMessage}`];
    for (const frame of this.pawStack) {
      lines.push(`  at ${frame.fn} (${formatFrameLocation(frame)})`);
    }
    return lines.join("\n");
  }
  toJSON() {
    return {
      name: this.name,
      message: this.rawMessage,
      line: this.line,
      col: this.col,
      sourceName: this.sourceName,
      pawStack: this.pawStack.map((frame) => ({ ...frame })),
    };
  }
}
export class PawThrown {
  constructor(value, pawStack = []) {
    this.value = value;
    this.pawStack = pawStack;
  }
}
export function formatPosition(message, line, col, sourceName) {
  if (line === null || line === undefined) {
    return message;
  }
  const where = sourceName ? `${sourceName}:` : "";
  const column = col === null || col === undefined ? "" : `:${col}`;
  return `${where}${line}${column}: ${message}`;
}
export function formatFrameLocation(frame) {
  const source = frame.sourceName ? `${frame.sourceName}:` : "";
  const col = frame.col === null || frame.col === undefined ? "" : `:${frame.col}`;
  return `${source}${frame.line}${col}`;
}
export function describeThrownValue(value) {
  if (value === null || value === undefined) {
    return String(value);
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (value instanceof Error) {
    return value.message;
  }
  if (typeof value === "object") {
    if (typeof value.message === "string") {
      return value.message;
    }
    if (value.fields instanceof Map && typeof value.fields.get("message") === "string") {
      return value.fields.get("message");
    }
    if (value.klass && typeof value.klass.name === "string") {
      return `instance of ${value.klass.name}`;
    }
    try {
      return JSON.stringify(value);
    } catch {
      return "[object]";
    }
  }
  return String(value);
}
export function thrownToRuntimeError(thrown, sourceName = null) {
  if (thrown instanceof PawRuntimeError) {
    return thrown;
  }
  if (thrown instanceof PawThrown) {
    return new PawRuntimeError(describeThrownValue(thrown.value), {
      value: thrown.value,
      pawStack: thrown.pawStack,
      sourceName,
    });
  }
  if (thrown instanceof Error) {
    return new PawRuntimeError(thrown.message, {
      name: thrown.name,
      value: thrown,
      pawStack: thrown.pawStack ?? [],
      sourceName,
    });
  }
  return new PawRuntimeError(describeThrownValue(thrown), {
    value: thrown,
    sourceName,
  });
}
export function makeDiagnostic(severity, message, line, col, sourceName = null) {
  return {
    severity,
    message,
    line: line ?? null,
    col: col ?? null,
    sourceName,
    toString() {
      return formatPosition(`${severity}: ${message}`, line, col, sourceName);
    },
  };
}
export function collectDiagnostics(errors) {
  const diagnostics = [];
  for (const error of errors) {
    if (error instanceof PawTypeError || error instanceof PawSyntaxError) {
      diagnostics.push(
        makeDiagnostic("error", error.rawMessage, error.line, error.col, error.sourceName),
      );
    } else if (error && typeof error === "object" && "message" in error) {
      diagnostics.push(
        makeDiagnostic("error", error.message, error.line, error.col, error.sourceName),
      );
    } else {
      diagnostics.push(makeDiagnostic("error", String(error), null, null));
    }
  }
  diagnostics.sort((a, b) => {
    const lineA = a.line ?? Number.MAX_SAFE_INTEGER;
    const lineB = b.line ?? Number.MAX_SAFE_INTEGER;
    if (lineA !== lineB) {
      return lineA - lineB;
    }
    return (a.col ?? 0) - (b.col ?? 0);
  });
  return diagnostics;
}
