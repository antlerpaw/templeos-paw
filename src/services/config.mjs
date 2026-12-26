export class ConfigError extends Error {
  constructor(message, line = null) {
    super(line === null ? message : `line ${line}: ${message}`);
    this.name = "ConfigError";
    this.line = line;
    this.code = "ECONFIG";
  }
}
function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function deepClone(value) {
  if (Array.isArray(value)) return value.map((item) => deepClone(item));
  if (isPlainObject(value)) {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = deepClone(item);
    return out;
  }
  return value;
}
export function deepMerge(base, overlay) {
  const out = deepClone(base ?? {});
  for (const [key, value] of Object.entries(overlay ?? {})) {
    if (isPlainObject(value) && isPlainObject(out[key])) {
      out[key] = deepMerge(out[key], value);
    } else {
      out[key] = deepClone(value);
    }
  }
  return out;
}
export function getPath(object, path, fallback = undefined) {
  const parts = Array.isArray(path) ? path : String(path).split(".");
  let current = object;
  for (const part of parts) {
    if (!isPlainObject(current) && !Array.isArray(current)) return fallback;
    if (!(part in current)) return fallback;
    current = current[part];
  }
  return current;
}
export function setPath(object, path, value) {
  const parts = Array.isArray(path) ? path : String(path).split(".");
  if (parts.length === 0 || parts.some((part) => part === "")) {
    throw new ConfigError("empty key path");
  }
  let current = object;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const part = parts[i];
    if (!isPlainObject(current[part]) && !Array.isArray(current[part])) current[part] = {};
    current = current[part];
  }
  current[parts[parts.length - 1]] = value;
  return object;
}
export function deletePath(object, path) {
  const parts = Array.isArray(path) ? path : String(path).split(".");
  let current = object;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (!isPlainObject(current[parts[i]])) return false;
    current = current[parts[i]];
  }
  const last = parts[parts.length - 1];
  if (!(last in current)) return false;
  delete current[last];
  return true;
}
export function flattenConfig(object, prefix = "") {
  const out = {};
  for (const [key, value] of Object.entries(object ?? {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (isPlainObject(value) && Object.keys(value).length > 0) {
      Object.assign(out, flattenConfig(value, path));
    } else {
      out[path] = value;
    }
  }
  return out;
}
function stripComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle && line[i - 1] !== "\\") inDouble = !inDouble;
    else if ((ch === "#" || ch === ";") && !inSingle && !inDouble) {
      if (i === 0 || /\s/.test(line[i - 1])) return line.slice(0, i);
    }
  }
  return line;
}
export function parseScalar(raw, line = null) {
  const text = String(raw).trim();
  if (text === "") return "";
  if (
    (text.startsWith('"') && text.endsWith('"') && text.length >= 2) ||
    (text.startsWith("'") && text.endsWith("'") && text.length >= 2)
  ) {
    const quote = text[0];
    const inner = text.slice(1, -1);
    if (quote === "'") return inner;
    return inner
      .replace(/\\n/g, "\n")
      .replace(/\\t/g, "\t")
      .replace(/\\r/g, "\r")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");
  }
  const lower = text.toLowerCase();
  if (lower === "true" || lower === "yes" || lower === "on") return true;
  if (lower === "false" || lower === "no" || lower === "off") return false;
  if (lower === "null" || lower === "none" || lower === "~") return null;
  if (/^[+-]?\d+$/.test(text)) return Number.parseInt(text, 10);
  if (/^[+-]?0x[0-9a-fA-F]+$/.test(text)) return Number.parseInt(text, 16);
  if (/^[+-]?(\d+\.\d*|\.\d+|\d+)([eE][+-]?\d+)?$/.test(text) && /[.eE]/.test(text)) {
    return Number.parseFloat(text);
  }
  if (text.startsWith("[") && text.endsWith("]")) {
    const inner = text.slice(1, -1).trim();
    if (inner === "") return [];
    return splitTopLevel(inner, line).map((part) => parseScalar(part, line));
  }
  if (text.startsWith("{") && text.endsWith("}")) {
    const inner = text.slice(1, -1).trim();
    const out = {};
    if (inner === "") return out;
    for (const part of splitTopLevel(inner, line)) {
      const eq = part.indexOf("=");
      if (eq < 0) throw new ConfigError(`bad inline table entry: ${part}`, line);
      const key = part.slice(0, eq).trim().replace(/^["']|["']$/g, "");
      out[key] = parseScalar(part.slice(eq + 1), line);
    }
    return out;
  }
  return text;
}
function splitTopLevel(text, line = null) {
  const parts = [];
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle && text[i - 1] !== "\\") inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === "[" || ch === "{") depth += 1;
      else if (ch === "]" || ch === "}") depth -= 1;
      else if (ch === "," && depth === 0) {
        parts.push(text.slice(start, i).trim());
        start = i + 1;
      }
    }
  }
  if (depth !== 0 || inSingle || inDouble) {
    throw new ConfigError("unbalanced brackets or quotes", line);
  }
  const tail = text.slice(start).trim();
  if (tail !== "") parts.push(tail);
  return parts;
}
function parseKeyPath(rawKey, line) {
  const parts = rawKey.split(".").map((part) => part.trim().replace(/^["']|["']$/g, ""));
  if (parts.some((part) => part === "")) {
    throw new ConfigError(`bad key: ${rawKey}`, line);
  }
  for (const part of parts) {
    if (!/^[A-Za-z0-9_-]+$/.test(part)) {
      throw new ConfigError(`bad key segment: ${part}`, line);
    }
  }
  return parts;
}
export function parseIni(text, options = {}) {
  if (typeof text !== "string") throw new ConfigError("config text must be a string");
  const root = {};
  let section = root;
  let sectionPath = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    const raw = stripComment(lines[i]).trim();
    if (raw === "") continue;
    if (raw.startsWith("[") && raw.endsWith("]") && !raw.startsWith("[[")) {
      const name = raw.slice(1, -1).trim();
      if (name === "") throw new ConfigError("empty section name", lineNo);
      sectionPath = parseKeyPath(name, lineNo);
      const existing = getPath(root, sectionPath);
      if (existing !== undefined && !isPlainObject(existing)) {
        throw new ConfigError(`section conflicts with value: ${name}`, lineNo);
      }
      if (existing === undefined) setPath(root, sectionPath, {});
      section = getPath(root, sectionPath);
      continue;
    }
    const eq = raw.indexOf("=");
    const colon = raw.indexOf(":");
    let sep = eq;
    if (sep < 0 || (colon >= 0 && colon < sep && options.allowColon !== false)) {
      if (colon >= 0 && eq < 0) sep = colon;
    }
    if (sep < 0) {
      if (options.allowBareKeys) {
        section[raw] = true;
        continue;
      }
      throw new ConfigError(`expected key=value: ${raw}`, lineNo);
    }
    const keyRaw = raw.slice(0, sep).trim();
    const valueRaw = raw.slice(sep + 1).trim();
    const keyParts = parseKeyPath(keyRaw, lineNo);
    const value = parseScalar(valueRaw, lineNo);
    const fullPath = [...sectionPath, ...keyParts];
    const previous = getPath(root, fullPath);
    if (previous !== undefined && options.duplicate === "error") {
      throw new ConfigError(`duplicate key: ${fullPath.join(".")}`, lineNo);
    }
    if (previous !== undefined && options.duplicate === "list") {
      const list = Array.isArray(previous) ? previous : [previous];
      list.push(value);
      setPath(root, fullPath, list);
    } else {
      setPath(root, fullPath, value);
    }
  }
  return root;
}
export function parseTomlLike(text) {
  if (typeof text !== "string") throw new ConfigError("config text must be a string");
  const root = {};
  let currentPath = [];
  const lines = text.split(/\r?\n/);
  let pending = null;
  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    let raw = stripComment(lines[i]).trim();
    if (pending !== null) {
      pending.text += ` ${raw}`;
      const opens = (pending.text.match(/\[/g) ?? []).length;
      const closes = (pending.text.match(/\]/g) ?? []).length;
      if (opens > closes) continue;
      raw = pending.text;
      pending = null;
    } else if (raw.includes("=[") || raw.includes("= [")) {
      const opens = (raw.match(/\[/g) ?? []).length;
      const closes = (raw.match(/\]/g) ?? []).length;
      if (opens > closes) {
        pending = { text: raw, line: lineNo };
        continue;
      }
    }
    if (raw === "") continue;
    if (raw.startsWith("[[") && raw.endsWith("]]")) {
      const name = raw.slice(2, -2).trim();
      const path = parseKeyPath(name, lineNo);
      let list = getPath(root, path);
      if (list === undefined) {
        list = [];
        setPath(root, path, list);
      }
      if (!Array.isArray(list)) {
        throw new ConfigError(`array table conflicts with value: ${name}`, lineNo);
      }
      list.push({});
      currentPath = [...path, String(list.length - 1)];
      continue;
    }
    if (raw.startsWith("[") && raw.endsWith("]")) {
      const name = raw.slice(1, -1).trim();
      currentPath = parseKeyPath(name, lineNo);
      if (getPath(root, currentPath) === undefined) setPath(root, currentPath, {});
      continue;
    }
    const eq = raw.indexOf("=");
    if (eq < 0) throw new ConfigError(`expected key = value: ${raw}`, lineNo);
    const keyParts = parseKeyPath(raw.slice(0, eq).trim(), lineNo);
    const value = parseScalar(raw.slice(eq + 1), lineNo);
    setPath(root, [...currentPath, ...keyParts], value);
  }
  if (pending !== null) throw new ConfigError("unterminated array", pending.line);
  return root;
}
export function interpolateEnv(value, env = {}) {
  if (typeof value === "string") {
    return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}|\$([A-Za-z_][A-Za-z0-9_]*)/g,
      (match, braced, fallback, bare) => {
        const name = braced ?? bare;
        if (name in env) return String(env[name]);
        if (fallback !== undefined) return fallback;
        return match;
      });
  }
  if (Array.isArray(value)) return value.map((item) => interpolateEnv(item, env));
  if (isPlainObject(value)) {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = interpolateEnv(item, env);
    return out;
  }
  return value;
}
function formatScalar(value) {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) return `[${value.map((item) => formatScalar(item)).join(", ")}]`;
  if (isPlainObject(value)) {
    const inner = Object.entries(value)
      .map(([key, item]) => `${key} = ${formatScalar(item)}`)
      .join(", ");
    return `{ ${inner} }`;
  }
  const text = String(value);
  if (/^[A-Za-z0-9_./:@-]+$/.test(text) && text !== "") return text;
  return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;
}
export function stringifyIni(object) {
  const lines = [];
  const rootEntries = Object.entries(object ?? {}).filter(([, v]) => !isPlainObject(v));
  for (const [key, value] of rootEntries) lines.push(`${key} = ${formatScalar(value)}`);
  const walk = (node, path) => {
    const scalars = Object.entries(node).filter(([, v]) => !isPlainObject(v));
    const tables = Object.entries(node).filter(([, v]) => isPlainObject(v));
    if (path.length > 0 && (scalars.length > 0 || tables.length === 0)) {
      if (lines.length > 0) lines.push("");
      lines.push(`[${path.join(".")}]`);
      for (const [key, value] of scalars) lines.push(`${key} = ${formatScalar(value)}`);
    }
    for (const [key, value] of tables) walk(value, [...path, key]);
  };
  for (const [key, value] of Object.entries(object ?? {})) {
    if (isPlainObject(value)) walk(value, [key]);
  }
  return lines.join("\n") + (lines.length ? "\n" : "");
}
const SCHEMA_TYPES = new Set(["string", "number", "integer", "boolean", "array", "object", "any"]);
export function validateConfig(object, schema) {
  const errors = [];
  for (const [path, rule] of Object.entries(schema ?? {})) {
    const type = typeof rule === "string" ? rule : rule.type ?? "any";
    if (!SCHEMA_TYPES.has(type)) {
      errors.push({ path, message: `unknown schema type ${type}` });
      continue;
    }
    const value = getPath(object, path);
    const required = typeof rule === "object" && rule.required === true;
    if (value === undefined) {
      if (required) errors.push({ path, message: "is required" });
      continue;
    }
    const typeOk =
      type === "any" ||
      (type === "integer" && Number.isInteger(value)) ||
      (type === "array" && Array.isArray(value)) ||
      (type === "object" && isPlainObject(value)) ||
      (type !== "integer" && type !== "array" && type !== "object" && typeof value === type);
    if (!typeOk) {
      errors.push({ path, message: `expected ${type}, got ${Array.isArray(value) ? "array" : typeof value}` });
      continue;
    }
    if (typeof rule === "object") {
      if (rule.enum && !rule.enum.includes(value)) {
        errors.push({ path, message: `must be one of ${rule.enum.join(", ")}` });
      }
      if (typeof value === "number") {
        if (rule.min !== undefined && value < rule.min) errors.push({ path, message: `must be >= ${rule.min}` });
        if (rule.max !== undefined && value > rule.max) errors.push({ path, message: `must be <= ${rule.max}` });
      }
      if (typeof value === "string" && rule.pattern) {
        if (!new RegExp(rule.pattern).test(value)) errors.push({ path, message: `must match ${rule.pattern}` });
      }
      if (Array.isArray(value) && rule.minItems !== undefined && value.length < rule.minItems) {
        errors.push({ path, message: `needs at least ${rule.minItems} items` });
      }
    }
  }
  return { ok: errors.length === 0, errors };
}
export function applyDefaults(object, defaults) {
  return deepMerge(defaults ?? {}, object ?? {});
}
export class ConfigStore {
  #data;
  #watchers = new Map();
  #history = [];
  constructor(initial = {}) {
    this.#data = deepClone(initial);
  }
  get(path, fallback = undefined) {
    if (path === undefined) return deepClone(this.#data);
    const value = getPath(this.#data, path);
    return value === undefined ? fallback : deepClone(value);
  }
  has(path) {
    return getPath(this.#data, path) !== undefined;
  }
  set(path, value, source = "api") {
    const previous = getPath(this.#data, path);
    setPath(this.#data, path, deepClone(value));
    this.#history.push({ path, previous: deepClone(previous), value: deepClone(value), source });
    this.#notify(path, value, previous);
    return previous;
  }
  unset(path, source = "api") {
    const previous = getPath(this.#data, path);
    if (!deletePath(this.#data, path)) return false;
    this.#history.push({ path, previous: deepClone(previous), value: undefined, source });
    this.#notify(path, undefined, previous);
    return true;
  }
  merge(overlay, source = "merge") {
    const before = flattenConfig(this.#data);
    this.#data = deepMerge(this.#data, overlay);
    const after = flattenConfig(this.#data);
    const changed = [];
    for (const path of Object.keys(after)) {
      if (JSON.stringify(before[path]) !== JSON.stringify(after[path])) {
        changed.push(path);
        this.#notify(path, after[path], before[path]);
      }
    }
    this.#history.push({ path: "*", previous: before, value: after, source });
    return changed;
  }
  loadIni(text, source = "ini") {
    return this.merge(parseIni(text), source);
  }
  loadToml(text, source = "toml") {
    return this.merge(parseTomlLike(text), source);
  }
  watch(path, listener) {
    if (typeof listener !== "function") throw new ConfigError("watcher must be a function");
    if (!this.#watchers.has(path)) this.#watchers.set(path, new Set());
    this.#watchers.get(path).add(listener);
    return () => this.#watchers.get(path)?.delete(listener);
  }
  #notify(path, value, previous) {
    for (const [watched, listeners] of this.#watchers.entries()) {
      if (watched === "*" || watched === path || path.startsWith(`${watched}.`)) {
        for (const listener of [...listeners]) {
          listener({ path, value: deepClone(value), previous: deepClone(previous) });
        }
      }
    }
  }
  history() {
    return deepClone(this.#history);
  }
  validate(schema) {
    return validateConfig(this.#data, schema);
  }
  requireValid(schema) {
    const result = this.validate(schema);
    if (!result.ok) {
      const detail = result.errors.map((e) => `${e.path}: ${e.message}`).join("; ");
      throw new ConfigError(`invalid config: ${detail}`);
    }
    return true;
  }
  toIni() {
    return stringifyIni(this.#data);
  }
  snapshot() {
    return deepClone(this.#data);
  }
  diff(other) {
    const mine = flattenConfig(this.#data);
    const theirs = flattenConfig(other ?? {});
    const added = {};
    const removed = {};
    const changed = {};
    for (const [path, value] of Object.entries(theirs)) {
      if (!(path in mine)) added[path] = value;
      else if (JSON.stringify(mine[path]) !== JSON.stringify(value)) {
        changed[path] = { from: mine[path], to: value };
      }
    }
    for (const [path, value] of Object.entries(mine)) {
      if (!(path in theirs)) removed[path] = value;
    }
    return { added, removed, changed };
  }
}
export function parseKeyValueArgs(args) {
  const out = {};
  for (const arg of args ?? []) {
    const eq = String(arg).indexOf("=");
    if (eq <= 0) throw new ConfigError(`expected KEY=VALUE: ${arg}`);
    out[String(arg).slice(0, eq)] = String(arg).slice(eq + 1);
  }
  return out;
}
export function coerceValue(value, type) {
  if (type === "string") return String(value);
  if (type === "number" || type === "integer") {
    const num = Number(value);
    if (!Number.isFinite(num)) throw new ConfigError(`not a number: ${value}`);
    return type === "integer" ? Math.trunc(num) : num;
  }
  if (type === "boolean") {
    if (typeof value === "boolean") return value;
    const lower = String(value).toLowerCase();
    if (["true", "yes", "on", "1"].includes(lower)) return true;
    if (["false", "no", "off", "0"].includes(lower)) return false;
    throw new ConfigError(`not a boolean: ${value}`);
  }
  if (type === "list") {
    if (Array.isArray(value)) return [...value];
    return String(value).split(",").map((part) => part.trim()).filter(Boolean);
  }
  throw new ConfigError(`unknown coercion type: ${type}`);
}
