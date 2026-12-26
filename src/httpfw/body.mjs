import { BadRequestError, PayloadTooLargeError, UnsupportedMediaTypeError } from "./errors.mjs";
import { parseContentType, parseQuery, toBytes, toText } from "./utils.mjs";
export function parseSizeLimit(value, fallback = 1024 * 1024) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === "number") return value;
  const match = String(value).trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/);
  if (!match) return fallback;
  const amount = Number.parseFloat(match[1]);
  const unit = match[2] || "b";
  const multipliers = { b: 1, kb: 1024, mb: 1024 * 1024, gb: 1024 * 1024 * 1024 };
  return Math.floor(amount * multipliers[unit]);
}
export function assertBodySize(bytes, limit) {
  const size = toBytes(bytes).length;
  const max = parseSizeLimit(limit);
  if (size > max) throw new PayloadTooLargeError(`Request body exceeds ${max} bytes`);
  return size;
}
export function parseJsonBody(input, options = {}) {
  const bytes = toBytes(input);
  assertBodySize(bytes, options.limit);
  const text = toText(bytes).trim();
  if (!text) return options.allowEmpty === false ? (() => { throw new BadRequestError("Empty JSON body"); })() : null;
  try {
    const value = JSON.parse(text);
    if (options.strict && (value === null || typeof value !== "object")) {
      throw new BadRequestError("JSON body must be an object or array");
    }
    return value;
  } catch (error) {
    if (error instanceof BadRequestError) throw error;
    throw new BadRequestError(`Invalid JSON: ${error.message}`, { cause: error });
  }
}
export function parseFormBody(input, options = {}) {
  const bytes = toBytes(input);
  assertBodySize(bytes, options.limit);
  return parseQuery(toText(bytes));
}
export function parseTextBody(input, options = {}) {
  const bytes = toBytes(input);
  assertBodySize(bytes, options.limit);
  return toText(bytes);
}
export function parseRawBody(input, options = {}) {
  const bytes = toBytes(input);
  assertBodySize(bytes, options.limit);
  return bytes;
}
function parseDisposition(value) {
  const result = { type: "", params: {} };
  if (!value) return result;
  const parts = String(value).split(";");
  result.type = parts[0].trim().toLowerCase();
  for (const part of parts.slice(1)) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim().toLowerCase();
    let val = part.slice(eq + 1).trim();
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1).replace(/\\"/g, '"');
    result.params[key] = val;
  }
  return result;
}
function parsePartHeaders(text) {
  const headers = {};
  for (const line of text.split(/\r\n|\n/)) {
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    headers[name] = value;
  }
  return headers;
}
function findBytes(haystack, needle, from = 0) {
  outer: for (let i = from; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}
export class UploadedFile {
  constructor(options) {
    this.fieldName = options.fieldName;
    this.filename = options.filename;
    this.contentType = options.contentType || "application/octet-stream";
    this.data = toBytes(options.data);
    this.size = this.data.length;
    this.headers = options.headers || {};
  }
  text() {
    return toText(this.data);
  }
  json() {
    return JSON.parse(this.text());
  }
  get extension() {
    const dot = String(this.filename || "").lastIndexOf(".");
    return dot === -1 ? "" : this.filename.slice(dot + 1).toLowerCase();
  }
  toJSON() {
    return {
      fieldName: this.fieldName,
      filename: this.filename,
      contentType: this.contentType,
      size: this.size,
    };
  }
}
export function parseMultipartBody(input, contentTypeHeader, options = {}) {
  const bytes = toBytes(input);
  assertBodySize(bytes, options.limit || "10mb");
  const parsedType = typeof contentTypeHeader === "string" ? parseContentType(contentTypeHeader) : contentTypeHeader;
  const boundary = options.boundary || (parsedType && parsedType.boundary);
  if (!boundary) throw new BadRequestError("Missing multipart boundary");
  const delimiter = toBytes(`--${boundary}`);
  const fields = {};
  const files = {};
  const parts = [];
  let cursor = findBytes(bytes, delimiter, 0);
  if (cursor === -1) throw new BadRequestError("Multipart boundary not found");
  cursor += delimiter.length;
  while (cursor < bytes.length) {
    if (bytes[cursor] === 45 && bytes[cursor + 1] === 45) break;
    if (bytes[cursor] === 13 && bytes[cursor + 1] === 10) cursor += 2;
    else if (bytes[cursor] === 10) cursor += 1;
    const headerEndCrLf = findBytes(bytes, toBytes("\r\n\r\n"), cursor);
    const headerEndLf = findBytes(bytes, toBytes("\n\n"), cursor);
    let headerEnd = -1;
    let headerSeparatorLength = 0;
    if (headerEndCrLf !== -1 && (headerEndLf === -1 || headerEndCrLf <= headerEndLf)) {
      headerEnd = headerEndCrLf;
      headerSeparatorLength = 4;
    } else if (headerEndLf !== -1) {
      headerEnd = headerEndLf;
      headerSeparatorLength = 2;
    }
    if (headerEnd === -1) throw new BadRequestError("Malformed multipart part headers");
    const headers = parsePartHeaders(toText(bytes.slice(cursor, headerEnd)));
    const bodyStart = headerEnd + headerSeparatorLength;
    const nextDelimiter = findBytes(bytes, delimiter, bodyStart);
    if (nextDelimiter === -1) throw new BadRequestError("Unterminated multipart part");
    let bodyEnd = nextDelimiter;
    if (bodyEnd >= 2 && bytes[bodyEnd - 2] === 13 && bytes[bodyEnd - 1] === 10) bodyEnd -= 2;
    else if (bodyEnd >= 1 && bytes[bodyEnd - 1] === 10) bodyEnd -= 1;
    const data = bytes.slice(bodyStart, bodyEnd);
    const disposition = parseDisposition(headers["content-disposition"]);
    const name = disposition.params.name || "";
    const filename = disposition.params.filename;
    const partContentType = headers["content-type"] || "text/plain";
    if (filename !== undefined && filename !== "") {
      const file = new UploadedFile({
        fieldName: name,
        filename,
        contentType: partContentType,
        data,
        headers,
      });
      parts.push({ name, filename, file, headers });
      if (Object.prototype.hasOwnProperty.call(files, name)) {
        if (Array.isArray(files[name])) files[name].push(file);
        else files[name] = [files[name], file];
      } else {
        files[name] = file;
      }
    } else if (filename === "" && options.keepEmptyFiles) {
      const file = new UploadedFile({ fieldName: name, filename: "", contentType: partContentType, data, headers });
      parts.push({ name, filename, file, headers });
      files[name] = file;
    } else {
      const value = toText(data);
      parts.push({ name, value, headers });
      if (Object.prototype.hasOwnProperty.call(fields, name)) {
        if (Array.isArray(fields[name])) fields[name].push(value);
        else fields[name] = [fields[name], value];
      } else {
        fields[name] = value;
      }
    }
    cursor = nextDelimiter + delimiter.length;
  }
  return { fields, files, parts };
}
export function buildMultipartBody(fields = {}, files = {}, boundary = "----httpfw-boundary") {
  const chunks = [];
  for (const [name, value] of Object.entries(fields)) {
    const values = Array.isArray(value) ? value : [value];
    for (const item of values) {
      chunks.push(toBytes(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${item}\r\n`));
    }
  }
  for (const [name, value] of Object.entries(files)) {
    const items = Array.isArray(value) ? value : [value];
    for (const item of items) {
      const filename = item.filename || "file.bin";
      const contentType = item.contentType || "application/octet-stream";
      const data = item.data !== undefined ? item.data : item;
      chunks.push(toBytes(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`));
      chunks.push(toBytes(data));
      chunks.push(toBytes("\r\n"));
    }
  }
  chunks.push(toBytes(`--${boundary}--\r\n`));
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.length;
  }
  return {
    body,
    contentType: `multipart/form-data; boundary=${boundary}`,
    boundary,
  };
}
export function parseBody(request, options = {}) {
  const bytes = request.rawBody || toBytes(request.body || "");
  if (!bytes.length) return null;
  const contentType = request.contentType || parseContentType(request.get ? request.get("content-type") : "");
  const type = contentType.type;
  if (type === "application/json" || type.endsWith("+json")) {
    return parseJsonBody(bytes, options.json || options);
  }
  if (type === "application/x-www-form-urlencoded") {
    return parseFormBody(bytes, options.form || options);
  }
  if (type.startsWith("multipart/")) {
    const result = parseMultipartBody(bytes, contentType, options.multipart || options);
    request.files = result.files;
    return result.fields;
  }
  if (type.startsWith("text/") || type === "application/xml" || type.endsWith("+xml")) {
    return parseTextBody(bytes, options.text || options);
  }
  if (options.allowRaw) return parseRawBody(bytes, options);
  if (options.strict) throw new UnsupportedMediaTypeError(`Unsupported content type: ${type || "unknown"}`);
  return parseTextBody(bytes, options);
}
export function bodyParser(options = {}) {
  return async function bodyParserMiddleware(ctx, next) {
    if (ctx.req.rawBody.length > 0 && ctx.req.body === undefined) {
      ctx.req.body = parseBody(ctx.req, options);
      ctx.requestBody = ctx.req.body;
      ctx.files = ctx.req.files || {};
    }
    await next();
  };
}
export function jsonParser(options = {}) {
  return async function jsonParserMiddleware(ctx, next) {
    if (ctx.req.is("json") && ctx.req.rawBody.length > 0) {
      ctx.req.body = parseJsonBody(ctx.req.rawBody, options);
      ctx.requestBody = ctx.req.body;
    }
    await next();
  };
}
export function formParser(options = {}) {
  return async function formParserMiddleware(ctx, next) {
    if (ctx.req.is("form") && ctx.req.rawBody.length > 0) {
      ctx.req.body = parseFormBody(ctx.req.rawBody, options);
      ctx.requestBody = ctx.req.body;
    }
    await next();
  };
}
export function multipartParser(options = {}) {
  return async function multipartParserMiddleware(ctx, next) {
    if (ctx.req.is("multipart") && ctx.req.rawBody.length > 0) {
      const result = parseMultipartBody(ctx.req.rawBody, ctx.req.contentType, options);
      ctx.req.body = result.fields;
      ctx.req.files = result.files;
      ctx.requestBody = result.fields;
      ctx.files = result.files;
    }
    await next();
  };
}
