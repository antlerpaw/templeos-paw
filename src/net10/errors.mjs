export class GraphQLError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = "GraphQLError";
    this.locations = options.locations ?? null;
    this.path = options.path ?? null;
    this.extensions = options.extensions ?? {};
    this.nodes = options.nodes ?? null;
    this.originalError = options.originalError ?? null;
    if (options.code !== undefined) {
      this.extensions = { ...this.extensions, code: options.code };
    }
    if (this.locations === null && this.nodes) {
      const nodes = Array.isArray(this.nodes) ? this.nodes : [this.nodes];
      const locations = [];
      for (const node of nodes) {
        if (node && node.loc) {
          locations.push({ line: node.loc.line, column: node.loc.column });
        }
      }
      if (locations.length > 0) {
        this.locations = locations;
      }
    }
    Object.setPrototypeOf(this, GraphQLError.prototype);
  }
  get code() {
    return this.extensions ? this.extensions.code : undefined;
  }
  toJSON() {
    return formatError(this);
  }
  toString() {
    let out = this.message;
    if (this.locations) {
      for (const loc of this.locations) {
        out += "\n" + loc.line + ":" + loc.column;
      }
    }
    if (this.path) {
      out += "\nPath: " + this.path.join(".");
    }
    return out;
  }
}
export class GraphQLSyntaxError extends GraphQLError {
  constructor(message, location, source) {
    super(message, {
      locations: location ? [location] : null,
      extensions: { code: "GRAPHQL_PARSE_FAILED" },
    });
    this.name = "GraphQLSyntaxError";
    this.source = source ?? null;
    Object.setPrototypeOf(this, GraphQLSyntaxError.prototype);
  }
}
export function formatError(error) {
  if (error instanceof GraphQLError) {
    const formatted = { message: error.message };
    if (error.locations) {
      formatted.locations = error.locations.map((loc) => {
        return { line: loc.line, column: loc.column };
      });
    }
    if (error.path) {
      formatted.path = [...error.path];
    }
    if (error.extensions && Object.keys(error.extensions).length > 0) {
      formatted.extensions = { ...error.extensions };
    }
    return formatted;
  }
  if (error instanceof Error) {
    return {
      message: error.message,
      extensions: { code: "INTERNAL_SERVER_ERROR" },
    };
  }
  return {
    message: String(error),
    extensions: { code: "INTERNAL_SERVER_ERROR" },
  };
}
export function formatErrors(errors) {
  const out = [];
  for (const error of errors) {
    out.push(formatError(error));
  }
  return out;
}
export function locatedError(originalError, nodes, path) {
  if (originalError instanceof GraphQLError) {
    if (originalError.path === null && path !== undefined) {
      originalError.path = path;
    }
    if (originalError.locations === null && nodes) {
      const list = Array.isArray(nodes) ? nodes : [nodes];
      const locations = [];
      for (const node of list) {
        if (node && node.loc) {
          locations.push({ line: node.loc.line, column: node.loc.column });
        }
      }
      if (locations.length > 0) {
        originalError.locations = locations;
      }
    }
    return originalError;
  }
  const message =
    originalError instanceof Error
      ? originalError.message
      : String(originalError);
  return new GraphQLError(message, {
    nodes,
    path,
    originalError: originalError instanceof Error ? originalError : null,
    extensions: {
      code:
        originalError && originalError.code
          ? String(originalError.code)
          : "INTERNAL_SERVER_ERROR",
    },
  });
}
export function syntaxError(source, line, column, description) {
  const lines = String(source).split(/\r\n|[\n\r]/);
  const lineText = lines[line - 1] ?? "";
  const pointer = " ".repeat(Math.max(0, column - 1)) + "^";
  const context =
    "Syntax Error: " +
    description +
    "\n\nGraphQL request:" +
    line +
    ":" +
    column +
    "\n" +
    lineText +
    "\n" +
    pointer;
  return new GraphQLSyntaxError(context, { line, column }, source);
}
export function didYouMean(suggestions) {
  if (!suggestions || suggestions.length === 0) {
    return "";
  }
  if (suggestions.length === 1) {
    return ' Did you mean "' + suggestions[0] + '"?';
  }
  const quoted = suggestions.map((s) => '"' + s + '"');
  const last = quoted.pop();
  return " Did you mean " + quoted.join(", ") + ", or " + last + "?";
}
export function suggestionList(input, candidates) {
  const scored = [];
  for (const candidate of candidates) {
    const distance = levenshtein(input, candidate);
    const threshold = Math.max(2, Math.floor(candidate.length / 2));
    if (distance <= threshold) {
      scored.push({ candidate, distance });
    }
  }
  scored.sort((a, b) => {
    if (a.distance !== b.distance) {
      return a.distance - b.distance;
    }
    return a.candidate.localeCompare(b.candidate);
  });
  const out = [];
  for (const entry of scored.slice(0, 5)) {
    out.push(entry.candidate);
  }
  return out;
}
export function levenshtein(a, b) {
  const aLen = a.length;
  const bLen = b.length;
  if (aLen === 0) {
    return bLen;
  }
  if (bLen === 0) {
    return aLen;
  }
  let previous = [];
  for (let j = 0; j <= bLen; j++) {
    previous.push(j);
  }
  for (let i = 1; i <= aLen; i++) {
    const current = [i];
    for (let j = 1; j <= bLen; j++) {
      const substitutionCost = a[i - 1] === b[j - 1] ? 0 : 1;
      const deletion = previous[j] + 1;
      const insertion = current[j - 1] + 1;
      const substitution = previous[j - 1] + substitutionCost;
      current.push(Math.min(deletion, insertion, substitution));
    }
    previous = current;
  }
  return previous[bLen];
}
export function inspectValue(value) {
  if (value === null) {
    return "null";
  }
  if (value === undefined) {
    return "undefined";
  }
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (typeof value === "bigint") {
    return String(value) + "n";
  }
  if (typeof value === "function") {
    return "[function " + (value.name || "anonymous") + "]";
  }
  if (value instanceof Error) {
    return "[" + value.name + ": " + value.message + "]";
  }
  if (Array.isArray(value)) {
    const items = value.slice(0, 5).map((item) => inspectValue(item));
    if (value.length > 5) {
      items.push("...");
    }
    return "[" + items.join(", ") + "]";
  }
  if (typeof value === "object") {
    const keys = Object.keys(value).slice(0, 8);
    const parts = [];
    for (const key of keys) {
      parts.push(key + ": " + inspectValue(value[key]));
    }
    if (Object.keys(value).length > 8) {
      parts.push("...");
    }
    return "{ " + parts.join(", ") + " }";
  }
  return String(value);
}
export const ErrorCodes = Object.freeze({
  PARSE_FAILED: "GRAPHQL_PARSE_FAILED",
  VALIDATION_FAILED: "GRAPHQL_VALIDATION_FAILED",
  BAD_USER_INPUT: "BAD_USER_INPUT",
  BAD_REQUEST: "BAD_REQUEST",
  INTERNAL: "INTERNAL_SERVER_ERROR",
  PERSISTED_QUERY_NOT_FOUND: "PERSISTED_QUERY_NOT_FOUND",
  PERSISTED_QUERY_NOT_SUPPORTED: "PERSISTED_QUERY_NOT_SUPPORTED",
  COMPLEXITY_EXCEEDED: "QUERY_COMPLEXITY_EXCEEDED",
  DEPTH_EXCEEDED: "QUERY_DEPTH_EXCEEDED",
  VARIABLE_COERCION_FAILED: "VARIABLE_COERCION_FAILED",
  OPERATION_NOT_FOUND: "OPERATION_NOT_FOUND",
  METHOD_NOT_ALLOWED: "METHOD_NOT_ALLOWED",
});
