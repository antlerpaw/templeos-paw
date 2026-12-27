export class PawError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "PawError";
    this.details = details;
  }
}
export class PawSyntaxError extends PawError {
  constructor(message, position = {}) {
    super(message, position);
    this.name = "PawSyntaxError";
    this.line = position.line ?? 1;
    this.column = position.column ?? 1;
    this.offset = position.offset ?? 0;
    this.sourceLine = position.sourceLine ?? "";
  }
  format() {
    const caret = " ".repeat(Math.max(0, this.column - 1)) + "^";
    const lines = [`Syntax error at line ${this.line}, column ${this.column}: ${this.message}`];
    if (this.sourceLine) {
      lines.push(this.sourceLine);
      lines.push(caret);
    }
    return lines.join("\n");
  }
}
export class PrologThrow extends Error {
  constructor(term) {
    super("Prolog throw/1");
    this.name = "PrologThrow";
    this.term = term;
  }
}
export class InferenceLimitError extends PawError {
  constructor(limit) {
    super(`Inference limit of ${limit} exceeded`, { limit });
    this.name = "InferenceLimitError";
    this.limit = limit;
  }
}
export function isPrologThrow(value) {
  return value instanceof PrologThrow;
}
export function errorTerm(kind, culprit, context) {
  const args = [culprit];
  if (context !== undefined) args.push(context);
  return { type: "compound", functor: "error", args: [{ type: "compound", functor: kind, args }, { type: "atom", name: "paw_prolog" }] };
}
export function throwPrologError(kind, culprit, context) {
  throw new PrologThrow(errorTerm(kind, culprit, context));
}
export function instantiationError() {
  throwPrologError("instantiation_error", { type: "atom", name: "unbound_variable" });
}
export function typeError(expected, culprit) {
  throwPrologError("type_error", { type: "atom", name: expected }, culprit);
}
export function domainError(domain, culprit) {
  throwPrologError("domain_error", { type: "atom", name: domain }, culprit);
}
export function existenceError(kind, culprit) {
  throwPrologError("existence_error", { type: "atom", name: kind }, culprit);
}
export function permissionError(operation, kind, culprit) {
  const term = {
    type: "compound",
    functor: "error",
    args: [
      {
        type: "compound",
        functor: "permission_error",
        args: [
          { type: "atom", name: operation },
          { type: "atom", name: kind },
          culprit,
        ],
      },
      { type: "atom", name: "paw_prolog" },
    ],
  };
  throw new PrologThrow(term);
}
export function representationError(flag) {
  throwPrologError("representation_error", { type: "atom", name: flag });
}
export function resourceError(resource) {
  throwPrologError("resource_error", { type: "atom", name: resource });
}
export function evaluationError(kind) {
  throwPrologError("evaluation_error", { type: "atom", name: kind });
}
export function syntaxErrorTerm(message) {
  return errorTerm("syntax_error", { type: "atom", name: String(message) });
}
export function describeThrown(term, formatTerm) {
  if (typeof formatTerm === "function") return formatTerm(term);
  return String(term?.functor ?? term?.name ?? term?.value ?? "unknown");
}
