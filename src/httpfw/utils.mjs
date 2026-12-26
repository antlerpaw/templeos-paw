const encoder = new TextEncoder();
const decoder = new TextDecoder();
export function toBytes(value) {
  if (value === null || value === undefined) return new Uint8Array(0);
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (typeof value === "number" || typeof value === "boolean") return encoder.encode(String(value));
  if (typeof value === "object") return encoder.encode(JSON.stringify(value));
  return encoder.encode(String(value));
}
export function toText(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  return decoder.decode(toBytes(value));
}
export function byteLength(value) {
  return toBytes(value).length;
}
export function concatBytes(parts) {
  let total = 0;
  const chunks = parts.map((part) => toBytes(part));
  for (const chunk of chunks) total += chunk.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
export function bytesEqual(a, b) {
  const left = toBytes(a);
  const right = toBytes(b);
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left[i] ^ right[i];
  return diff === 0;
}
export function isPlainObject(value) {
  if (value === null || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
export function cloneValue(value) {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (isPlainObject(value)) {
    const out = {};
    for (const key of Object.keys(value)) out[key] = cloneValue(value[key]);
    return out;
  }
  if (value instanceof Date) return new Date(value.getTime());
  return value;
}
export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
export function unescapeHtml(value) {
  return String(value ?? "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}
export function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
export function safeDecode(value) {
  try {
    return decodeURIComponent(String(value).replace(/\+/g, " "));
  } catch {
    return String(value);
  }
}
export function safeDecodePath(value) {
  try {
    return decodeURIComponent(String(value));
  } catch {
    return String(value);
  }
}
export function normalizePath(path) {
  let result = String(path || "/");
  if (!result.startsWith("/")) result = `/${result}`;
  result = result.replace(/\/{2,}/g, "/");
  const parts = [];
  for (const segment of result.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") parts.pop();
    else parts.push(segment);
  }
  const joined = `/${parts.join("/")}`;
  if (result.length > 1 && result.endsWith("/") && joined !== "/") return `${joined}/`;
  return joined;
}
export function joinPaths(...parts) {
  const joined = parts.filter(Boolean).join("/").replace(/\/{2,}/g, "/");
  return normalizePath(joined || "/");
}
export function stripTrailingSlash(path) {
  if (path.length > 1 && path.endsWith("/")) return path.slice(0, -1);
  return path;
}
function assignQueryValue(target, keys, value) {
  const key = keys[0];
  if (keys.length === 1) {
    if (key === "") {
      if (Array.isArray(target)) target.push(value);
      return;
    }
    if (Object.prototype.hasOwnProperty.call(target, key)) {
      if (Array.isArray(target[key])) target[key].push(value);
      else target[key] = [target[key], value];
    } else {
      target[key] = value;
    }
    return;
  }
  const nextKey = keys[1];
  if (key === "") return;
  if (!Object.prototype.hasOwnProperty.call(target, key)) {
    target[key] = nextKey === "" || /^\d+$/.test(nextKey) ? [] : {};
  }
  if (Array.isArray(target[key]) && nextKey !== "" && !/^\d+$/.test(nextKey)) {
    const child = {};
    target[key].push(child);
    assignQueryValue(child, keys.slice(1), value);
    return;
  }
  assignQueryValue(target[key], keys.slice(1), value);
}
export function parseQuery(input) {
  const out = {};
  const text = String(input || "").replace(/^\?/, "");
  if (!text) return out;
  for (const pair of text.split("&")) {
    if (!pair) continue;
    const eq = pair.indexOf("=");
    const rawKey = eq === -1 ? pair : pair.slice(0, eq);
    const rawValue = eq === -1 ? "" : pair.slice(eq + 1);
    const key = safeDecode(rawKey);
    const value = safeDecode(rawValue);
    const match = key.match(/^([^[\]]+)((?:\[[^\]]*\])*)$/);
    if (!match) {
      assignQueryValue(out, [key], value);
      continue;
    }
    const keys = [match[1]];
    const bracket = /\[([^\]]*)\]/g;
    let part;
    while ((part = bracket.exec(match[2])) !== null) keys.push(part[1]);
    assignQueryValue(out, keys, value);
  }
  return out;
}
export function stringifyQuery(value, prefix = "") {
  const parts = [];
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      const key = prefix ? `${prefix}[]` : String(index);
      if (isPlainObject(item) || Array.isArray(item)) parts.push(stringifyQuery(item, key));
      else parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(item))}`);
    });
    return parts.filter(Boolean).join("&");
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      const full = prefix ? `${prefix}[${key}]` : key;
      const item = value[key];
      if (item === null || item === undefined) continue;
      if (isPlainObject(item) || Array.isArray(item)) parts.push(stringifyQuery(item, full));
      else parts.push(`${encodeURIComponent(full)}=${encodeURIComponent(String(item))}`);
    }
    return parts.filter(Boolean).join("&");
  }
  return `${encodeURIComponent(prefix)}=${encodeURIComponent(String(value))}`;
}
export function parseUrl(input) {
  const raw = String(input || "/");
  let rest = raw;
  let hash = "";
  const hashIndex = rest.indexOf("#");
  if (hashIndex !== -1) {
    hash = rest.slice(hashIndex + 1);
    rest = rest.slice(0, hashIndex);
  }
  let protocol = "";
  let host = "";
  const scheme = rest.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/?]*)(.*)$/);
  if (scheme) {
    protocol = scheme[1].toLowerCase();
    host = scheme[2];
    rest = scheme[3] || "/";
  }
  let queryString = "";
  const queryIndex = rest.indexOf("?");
  if (queryIndex !== -1) {
    queryString = rest.slice(queryIndex + 1);
    rest = rest.slice(0, queryIndex);
  }
  const pathname = normalizePath(safeDecodePath(rest || "/"));
  let hostname = host;
  let port = "";
  const portMatch = host.match(/^(.*):(\d+)$/);
  if (portMatch) {
    hostname = portMatch[1];
    port = portMatch[2];
  }
  return {
    href: raw,
    protocol,
    host,
    hostname,
    port,
    pathname,
    path: pathname,
    queryString,
    query: parseQuery(queryString),
    hash,
  };
}
export function normalizeHeaders(headers) {
  const out = {};
  if (!headers) return out;
  if (typeof headers.forEach === "function" && !Array.isArray(headers) && !isPlainObject(headers)) {
    headers.forEach((value, key) => {
      out[String(key).toLowerCase()] = value;
    });
    return out;
  }
  if (Array.isArray(headers)) {
    for (const entry of headers) {
      if (Array.isArray(entry) && entry.length >= 2) out[String(entry[0]).toLowerCase()] = entry[1];
    }
    return out;
  }
  for (const key of Object.keys(headers)) {
    const value = headers[key];
    if (value !== undefined) out[String(key).toLowerCase()] = value;
  }
  return out;
}
export function getHeader(headers, name) {
  if (!headers) return undefined;
  const lower = String(name).toLowerCase();
  if (Object.prototype.hasOwnProperty.call(headers, lower)) return headers[lower];
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) return headers[key];
  }
  return undefined;
}
export function parseContentType(value) {
  const text = String(value || "");
  const parts = text.split(";");
  const type = parts[0].trim().toLowerCase();
  const params = {};
  for (const part of parts.slice(1)) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim().toLowerCase();
    let val = part.slice(eq + 1).trim();
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
    params[key] = val;
  }
  const slash = type.indexOf("/");
  return {
    type,
    main: slash === -1 ? type : type.slice(0, slash),
    subtype: slash === -1 ? "" : type.slice(slash + 1),
    params,
    charset: params.charset || "",
    boundary: params.boundary || "",
  };
}
export function parseAccept(value) {
  if (!value) return [];
  return String(value)
    .split(",")
    .map((part, index) => {
      const segments = part.trim().split(";");
      const type = segments[0].trim().toLowerCase();
      let quality = 1;
      const params = {};
      for (const segment of segments.slice(1)) {
        const eq = segment.indexOf("=");
        if (eq === -1) continue;
        const key = segment.slice(0, eq).trim().toLowerCase();
        const val = segment.slice(eq + 1).trim();
        if (key === "q") quality = Number.parseFloat(val) || 0;
        else params[key] = val;
      }
      return { type, quality, params, index };
    })
    .filter((entry) => entry.type)
    .sort((a, b) => b.quality - a.quality || a.index - b.index);
}
export function negotiate(acceptValue, available) {
  const accepted = parseAccept(acceptValue);
  if (accepted.length === 0) return available[0] || null;
  for (const entry of accepted) {
    if (entry.quality <= 0) continue;
    for (const candidate of available) {
      const lower = candidate.toLowerCase();
      if (entry.type === "*/*" || entry.type === "*" || entry.type === lower) return candidate;
      if (entry.type.endsWith("/*") && lower.startsWith(entry.type.slice(0, -1))) return candidate;
    }
  }
  return null;
}
export function parseRangeHeader(value, size) {
  if (!value || !String(value).startsWith("bytes=")) return null;
  const spec = String(value).slice(6).trim();
  if (!spec) return null;
  const ranges = [];
  for (const part of spec.split(",")) {
    const trimmed = part.trim();
    const match = trimmed.match(/^(\d*)-(\d*)$/);
    if (!match || (match[1] === "" && match[2] === "")) return { invalid: true, ranges: [] };
    let start;
    let end;
    if (match[1] === "") {
      const suffix = Number.parseInt(match[2], 10);
      if (suffix <= 0) return { invalid: true, ranges: [] };
      start = Math.max(0, size - suffix);
      end = size - 1;
    } else {
      start = Number.parseInt(match[1], 10);
      end = match[2] === "" ? size - 1 : Number.parseInt(match[2], 10);
    }
    if (start >= size || end < start) continue;
    end = Math.min(end, size - 1);
    ranges.push({ start, end, length: end - start + 1 });
  }
  if (ranges.length === 0) return { unsatisfiable: true, ranges: [] };
  return { ranges };
}
export function formatHttpDate(date) {
  return new Date(date).toUTCString();
}
export function parseHttpDate(value) {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time);
}
export function titleCaseHeader(name) {
  return String(name)
    .split("-")
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1).toLowerCase() : part))
    .join("-");
}
