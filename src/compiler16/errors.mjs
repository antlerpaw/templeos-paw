export class PawError extends Error {
  constructor(
    kind,
    message,
    position = null,
  ) {
    super(
      message,
    );
    this.name =
      "PawError";
    this.kind =
      kind;
    this.position =
      position;
    if (
      position &&
      typeof position.line ===
        "number"
    ) {
      this.line =
        position.line;
      this.column =
        position.column;
      this.offset =
        position.offset;
    }
  }
  describe(
    source = "",
  ) {
    const head =
      this.kind +
      " ERROR: " +
      this.message;
    if (
      !this.position ||
      !source
    ) {
      return head;
    }
    const lines =
      String(
        source,
      ).split(
        "\n",
      );
    const lineNo =
      this.position.line;
    const text =
      lines[
        lineNo - 1
      ] ??
      "";
    const caretPad =
      " ".repeat(
        Math.max(
          0,
          this.position.column -
            1,
        ),
      );
    const where =
      "line " +
      lineNo +
      ", column " +
      this.position.column;
    return [
      head,
      where,
      text,
      caretPad +
        "^",
    ].join(
      "\n",
    );
  }
}
export function syntaxError(
  message,
  position,
) {
  return new PawError(
    "SYNTAX",
    message,
    position,
  );
}
export function domainError(
  message,
  position = null,
) {
  return new PawError(
    "DOMAIN",
    message,
    position,
  );
}
export function lengthError(
  message,
  position = null,
) {
  return new PawError(
    "LENGTH",
    message,
    position,
  );
}
export function rankError(
  message,
  position = null,
) {
  return new PawError(
    "RANK",
    message,
    position,
  );
}
export function indexError(
  message,
  position = null,
) {
  return new PawError(
    "INDEX",
    message,
    position,
  );
}
export function valueError(
  message,
  position = null,
) {
  return new PawError(
    "VALUE",
    message,
    position,
  );
}
export function limitError(
  message,
  position = null,
) {
  return new PawError(
    "LIMIT",
    message,
    position,
  );
}
export function isPawError(
  value,
) {
  return (
    value instanceof
    PawError
  );
}
export function wrapError(
  error,
  position,
) {
  if (
    error instanceof
      PawError &&
    !error.position &&
    position
  ) {
    error.position =
      position;
    error.line =
      position.line;
    error.column =
      position.column;
    error.offset =
      position.offset;
  }
  return error;
}
