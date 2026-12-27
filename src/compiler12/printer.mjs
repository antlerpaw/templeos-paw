import { NIL, Pair, Sym, Keyword, LispChar, Rational, LispVector, HashTable, Procedure, Builtin, Macro, Values, PawLispError, toNumber } from "./values.mjs";
export function escapeString(s) {
  let out = '"';
  for (const ch of String(s)) {
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\t") out += "\\t";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\b") out += "\\b";
    else if (ch === "\f") out += "\\f";
    else if (ch === "\0") out += "\\0";
    else out += ch;
  }
  out += '"';
  return out;
}
export function printValue(v, options = {}) {
  const display = options.display ?? false;
  const seen = options.seen ?? new Set();
  const maxDepth = options.maxDepth ?? 100;
  const depth = options.depth ?? 0;
  if (depth > maxDepth) return "#<deep>";
  if (v === NIL) return "()";
  if (v === true) return "#t";
  if (v === false) return "#f";
  if (v === null || v === undefined) return "()";
  if (typeof v === "number") {
    if (Number.isNaN(v)) return "+nan.0";
    if (v === Infinity) return "+inf.0";
    if (v === -Infinity) return "-inf.0";
    if (Object.is(v, -0)) return "-0";
    return String(v);
  }
  if (v instanceof Rational) return v.toString();
  if (typeof v === "string") return display ? v : escapeString(v);
  if (v instanceof Sym) return v.name;
  if (v instanceof Keyword) return `:${v.name}`;
  if (v instanceof LispChar) {
    if (display) return v.ch;
    if (v.ch === " ") return "#\\space";
    if (v.ch === "\n") return "#\\newline";
    if (v.ch === "\t") return "#\\tab";
    return `#\\${v.ch}`;
  }
  if (v instanceof Pair) {
    if (seen.has(v)) return "#<circular>";
    const quoteNames = { quote: "'", quasiquote: "`", unquote: ",", "unquote-splicing": ",@" };
    if (v.car instanceof Sym && quoteNames[v.car.name] && v.cdr instanceof Pair && v.cdr.cdr === NIL && !options.noSugar) {
      return quoteNames[v.car.name] + printValue(v.cdr.car, { ...options, seen, depth: depth + 1 });
    }
    seen.add(v);
    const parts = [];
    let cur = v;
    while (cur instanceof Pair) {
      if (cur !== v && seen.has(cur)) {
        parts.push(".", "#<circular>");
        cur = NIL;
        break;
      }
      parts.push(printValue(cur.car, { ...options, seen, depth: depth + 1 }));
      cur = cur.cdr;
    }
    if (cur !== NIL) {
      parts.push(".", printValue(cur, { ...options, seen, depth: depth + 1 }));
    }
    seen.delete(v);
    return `(${parts.join(" ")})`;
  }
  if (v instanceof LispVector) {
    return `#(${v.items.map((x) => printValue(x, { ...options, seen, depth: depth + 1 })).join(" ")})`;
  }
  if (v instanceof HashTable) {
    const parts = v.entries().map((e) => `${printValue(e.key, options)} => ${printValue(e.value, options)}`);
    return `#<hash-table ${parts.join(", ")}>`;
  }
  if (v instanceof Procedure) return `#<procedure ${v.name ?? "lambda"}>`;
  if (v instanceof Builtin) return `#<builtin ${v.name}>`;
  if (v instanceof Macro) return `#<macro ${v.name ?? "anonymous"}>`;
  if (v instanceof Values) return v.items.map((x) => printValue(x, options)).join("\n");
  if (v && v.kind === "class") return `#<class ${v.name}>`;
  if (v && v.kind === "generic") return `#<generic ${v.name} (${v.methods.length} methods)>`;
  if (v && v.kind === "instance") {
    const slots = [...v.slots.entries()].map(([k, val]) => `${k}=${printValue(val, { ...options, depth: depth + 1 })}`);
    return `#<${v.cls.name} ${slots.join(" ")}>`;
  }
  if (v && v.kind === "condition") return `#<condition ${v.type}: ${v.message}>`;
  return String(v);
}
export function displayValue(v) {
  return printValue(v, { display: true });
}
export function writeValue(v) {
  return printValue(v, { display: false });
}
export function prettyPrint(v, options = {}) {
  const width = options.width ?? 72;
  const indent = options.indent ?? 0;
  const flat = printValue(v, options);
  if (flat.length + indent <= width || !(v instanceof Pair)) return flat;
  const head = v.car instanceof Sym ? v.car.name : null;
  const specialHeads = new Set(["define", "defun", "lambda", "let", "let*", "letrec", "cond", "case", "if", "begin", "progn", "defclass", "defmethod", "defmacro", "while", "handler-case"]);
  const items = [];
  let cur = v;
  while (cur instanceof Pair) {
    items.push(cur.car);
    cur = cur.cdr;
  }
  if (cur !== NIL) return flat;
  const pad = " ".repeat(indent);
  const innerPad = " ".repeat(indent + 2);
  if (head && specialHeads.has(head) && items.length >= 2) {
    const firstLine = `(${items.slice(0, Math.min(3, items.length)).map((x) => printValue(x, options)).join(" ")}`;
    const rest = items.slice(Math.min(3, items.length));
    if (rest.length === 0) return flat;
    const lines = rest.map((x) => innerPad + prettyPrint(x, { ...options, indent: indent + 2 }));
    return `${firstLine}\n${lines.join("\n")})`;
  }
  const lines = items.map((x, i) => {
    const rendered = prettyPrint(x, { ...options, indent: indent + 2 });
    return i === 0 ? `(${rendered}` : `${innerPad}${rendered}`;
  });
  return `${lines.join("\n")})`;
}
export function formatSource(source, readAllFn) {
  const forms = readAllFn(source);
  return forms.map((form) => prettyPrint(form)).join("\n\n") + (forms.length ? "\n" : "");
}
function formatArgText(value, directive, params) {
  const upper = directive.toUpperCase();
  if (upper === "A") return displayValue(value);
  if (upper === "S") return writeValue(value);
  if (upper === "C") {
    if (value instanceof LispChar) return value.ch;
    return String(value);
  }
  if (upper === "D") {
    const n = Math.trunc(toNumber(value, "format ~D"));
    const width = params[0] ?? 0;
    const padChar = params[1] ? String.fromCharCode(params[1]) : " ";
    let text = String(n);
    if (params[2]) text = text.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    while (text.length < width) text = padChar + text;
    return text;
  }
  if (upper === "X" || upper === "O" || upper === "B") {
    const radix = upper === "X" ? 16 : upper === "O" ? 8 : 2;
    const n = Math.trunc(toNumber(value, "format radix"));
    let text = n.toString(radix);
    if (directive === upper) text = text.toUpperCase();
    const width = params[0] ?? 0;
    while (text.length < width) text = "0" + text;
    return text;
  }
  if (upper === "F") {
    const n = toNumber(value, "format ~F");
    const digits = params[1] ?? params[0] ?? 2;
    return n.toFixed(digits);
  }
  if (upper === "E") {
    const n = toNumber(value, "format ~E");
    const digits = params[1] ?? 6;
    return n.toExponential(digits);
  }
  if (upper === "G") {
    const n = toNumber(value, "format ~G");
    return String(n);
  }
  if (upper === "R") {
    const n = Math.trunc(toNumber(value, "format ~R"));
    const words = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
    if (n >= 0 && n < words.length) return words[n];
    return String(n);
  }
  if (upper === "P") {
    const n = toNumber(value, "format ~P");
    return n === 1 ? "" : "s";
  }
  throw new PawLispError(`format: unknown directive ~${directive}`, { type: "format-error" });
}
export function formatLisp(formatString, args = []) {
  const fmt = String(formatString);
  let out = "";
  let argIndex = 0;
  let i = 0;
  const nextArg = () => {
    if (argIndex >= args.length) throw new PawLispError("format: not enough arguments", { type: "format-error" });
    return args[argIndex++];
  };
  while (i < fmt.length) {
    const ch = fmt[i];
    if (ch !== "~") {
      out += ch;
      i++;
      continue;
    }
    i++;
    if (i >= fmt.length) {
      out += "~";
      break;
    }
    const params = [];
    let colon = false;
    let atSign = false;
    while (i < fmt.length && /[0-9,:'@vV#+-]/.test(fmt[i])) {
      if (fmt[i] === ":") colon = true;
      else if (fmt[i] === "@") atSign = true;
      else if (fmt[i] === ",") {
        // separator
      } else if (/[0-9+-]/.test(fmt[i])) {
        let numText = "";
        while (i < fmt.length && /[0-9+-]/.test(fmt[i])) numText += fmt[i++];
        params.push(parseInt(numText, 10));
        continue;
      } else if (fmt[i] === "'") {
        i++;
        if (i < fmt.length) params.push(fmt.charCodeAt(i));
      } else if (fmt[i] === "v" || fmt[i] === "V") {
        params.push(toNumber(nextArg(), "format param"));
      } else if (fmt[i] === "#") {
        params.push(args.length - argIndex);
      }
      i++;
    }
    if (i >= fmt.length) break;
    const directive = fmt[i++];
    const upper = directive.toUpperCase();
    if (directive === "%") {
      const count = params[0] ?? 1;
      out += "\n".repeat(Math.max(0, count));
    } else if (directive === "&") {
      if (out.length > 0 && !out.endsWith("\n")) out += "\n";
    } else if (directive === "~") {
      out += "~".repeat(params[0] ?? 1);
    } else if (directive === "T") {
      const column = params[0] ?? 8;
      const lineStart = out.lastIndexOf("\n") + 1;
      const current = out.length - lineStart;
      if (current < column) out += " ".repeat(column - current);
    } else if (directive === "_") {
      out += " ";
    } else if (upper === "{") {
      const end = findFormatEnd(fmt, i, "{", "}");
      const inner = fmt.slice(i, end.index);
      i = end.after;
      const collection = atSign ? args.slice(argIndex) : nextArg();
      if (atSign) argIndex = args.length;
      const items = collectionToArray(collection);
      const separator = extractIterationSeparator(inner);
      const body = separator.body;
      const rendered = [];
      for (let idx = 0; idx < items.length; idx++) {
        rendered.push(formatLisp(body, [items[idx]]));
        if (separator.sep !== null && idx < items.length - 1) rendered.push(separator.sep);
      }
      out += rendered.join("");
      void colon;
    } else if (upper === "[") {
      const end = findFormatEnd(fmt, i, "[", "]");
      const inner = fmt.slice(i, end.index);
      i = end.after;
      const clauses = inner.split("~;");
      const selector = nextArg();
      if (colon) {
        const clause = selector === false || selector === NIL ? clauses[0] : clauses[1] ?? "";
        out += formatLisp(clause, args.slice(argIndex));
        argIndex = args.length;
      } else {
        const idx = Math.trunc(toNumber(selector, "format ~["));
        const clause = clauses[idx] ?? clauses[clauses.length - 1] ?? "";
        out += formatLisp(clause, args.slice(argIndex));
        argIndex = args.length;
      }
    } else if (upper === "(") {
      const end = findFormatEnd(fmt, i, "(", ")");
      const inner = fmt.slice(i, end.index);
      i = end.after;
      const rendered = formatLisp(inner, args.slice(argIndex));
      argIndex = args.length;
      out += colon ? rendered.toUpperCase() : rendered.toLowerCase();
    } else if (upper === "*") {
      const skip = params[0] ?? 1;
      argIndex += skip;
    } else if (upper === "A" || upper === "S" || upper === "D" || upper === "X" || upper === "O" || upper === "B" || upper === "F" || upper === "E" || upper === "G" || upper === "C" || upper === "R" || upper === "P") {
      let value;
      if (upper === "P" && colon) value = args[argIndex - 1];
      else value = nextArg();
      let text = formatArgText(value, directive, params);
      if (upper === "A" || upper === "S") {
        const width = params[0] ?? 0;
        while (text.length < width) text = atSign ? " " + text : text + " ";
      }
      out += text;
    } else {
      throw new PawLispError(`format: unknown directive ~${directive}`, { type: "format-error" });
    }
  }
  return out;
}
function collectionToArray(collection) {
  if (Array.isArray(collection)) return collection;
  if (collection === NIL) return [];
  if (collection instanceof Pair) {
    const out = [];
    let cur = collection;
    while (cur instanceof Pair) {
      out.push(cur.car);
      cur = cur.cdr;
    }
    return out;
  }
  if (collection instanceof LispVector) return [...collection.items];
  if (typeof collection === "string") return [...collection];
  return [collection];
}
function extractIterationSeparator(inner) {
  const marker = inner.indexOf("~^");
  if (marker === -1) return { body: inner, sep: null };
  const after = inner.slice(marker + 2);
  const sepMatch = /^([^~]*)(~.*)?$/.exec(after);
  if (sepMatch && !after.startsWith("~")) {
    return { body: inner.slice(0, marker) + (sepMatch[2] ?? ""), sep: sepMatch[1] };
  }
  return { body: inner.replace("~^", ""), sep: "" };
}
function findFormatEnd(fmt, start, open, close) {
  let depth = 1;
  let i = start;
  while (i < fmt.length) {
    if (fmt[i] === "~" && i + 1 < fmt.length) {
      const next = fmt[i + 1];
      if (next === open) depth++;
      else if (next === close) {
        depth--;
        if (depth === 0) return { index: i, after: i + 2 };
      }
      i += 2;
      continue;
    }
    i++;
  }
  throw new PawLispError(`format: unterminated ~${open}`, { type: "format-error" });
}
export function indentLines(text, spaces) {
  const pad = " ".repeat(spaces);
  return String(text).split("\n").map((line) => (line ? pad + line : line)).join("\n");
}
export function truncatePrint(v, maxLength = 200) {
  const text = printValue(v);
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength - 3) + "...";
}
