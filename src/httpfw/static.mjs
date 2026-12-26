import { etagMatches, weakEtag } from "./crypto.mjs";
import { mimeForPath } from "./response.mjs";
import { formatHttpDate, normalizePath, parseHttpDate, parseRangeHeader, toBytes } from "./utils.mjs";
export function normalizeStaticPath(path, prefix = "/") {
  let target = normalizePath(path || "/");
  const cleanPrefix = prefix === "/" ? "" : normalizePath(prefix).replace(/\/$/, "");
  if (cleanPrefix) {
    if (target === cleanPrefix) target = "/";
    else if (target.startsWith(`${cleanPrefix}/`)) target = target.slice(cleanPrefix.length);
    else return null;
  }
  if (target.includes("\0")) return null;
  const segments = target.split("/").filter(Boolean);
  if (segments.some((segment) => segment === "..")) return null;
  return `/${segments.join("/")}`;
}
export class MemoryFileSystem {
  constructor(files = {}) {
    this.files = new Map();
    for (const [path, value] of Object.entries(files)) this.write(path, value);
  }
  write(path, value, options = {}) {
    const key = normalizePath(path);
    const content = value && typeof value === "object" && !(value instanceof Uint8Array) && "content" in value
      ? value.content
      : value;
    const bytes = toBytes(content ?? "");
    const mtime = options.mtime || (value && value.mtime) || new Date();
    this.files.set(key, {
      path: key,
      content: bytes,
      size: bytes.length,
      mtime: mtime instanceof Date ? mtime : new Date(mtime),
      contentType: options.contentType || (value && value.contentType) || mimeForPath(key),
    });
    return this;
  }
  read(path) {
    return this.files.get(normalizePath(path)) || null;
  }
  exists(path) {
    return this.files.has(normalizePath(path));
  }
  delete(path) {
    return this.files.delete(normalizePath(path));
  }
  list(prefix = "/") {
    const clean = normalizePath(prefix);
    return Array.from(this.files.values()).filter((file) => file.path.startsWith(clean));
  }
  stat(path) {
    const file = this.read(path);
    if (!file) return null;
    return {
      path: file.path,
      size: file.size,
      mtime: file.mtime,
      isFile: true,
      isDirectory: false,
    };
  }
}
function resolveFile(source, path) {
  if (!source) return null;
  if (source instanceof MemoryFileSystem) return source.read(path);
  if (typeof source === "function") {
    const value = source(path);
    if (!value) return null;
    if (value.content !== undefined) {
      const bytes = toBytes(value.content);
      return {
        path,
        content: bytes,
        size: bytes.length,
        mtime: value.mtime ? new Date(value.mtime) : new Date(),
        contentType: value.contentType || mimeForPath(path),
      };
    }
    const bytes = toBytes(value);
    return { path, content: bytes, size: bytes.length, mtime: new Date(), contentType: mimeForPath(path) };
  }
  if (typeof source === "object") {
    const value = source[path] ?? source[path.replace(/^\//, "")];
    if (value === undefined) return null;
    if (value && typeof value === "object" && "content" in value) {
      const bytes = toBytes(value.content);
      return {
        path,
        content: bytes,
        size: bytes.length,
        mtime: value.mtime ? new Date(value.mtime) : new Date(),
        contentType: value.contentType || mimeForPath(path),
      };
    }
    const bytes = toBytes(value);
    return { path, content: bytes, size: bytes.length, mtime: new Date(), contentType: mimeForPath(path) };
  }
  return null;
}
export function isFresh(request, etag, mtime) {
  const ifNoneMatch = request.get("if-none-match");
  if (ifNoneMatch) return etagMatches(ifNoneMatch, etag);
  const ifModifiedSince = request.get("if-modified-since");
  if (ifModifiedSince && mtime) {
    const since = parseHttpDate(ifModifiedSince);
    if (since) return Math.floor(new Date(mtime).getTime() / 1000) <= Math.floor(since.getTime() / 1000);
  }
  return false;
}
export function serveStaticFile(ctx, file, options = {}) {
  const bytes = toBytes(file.content);
  const etag = options.etag === false ? null : file.etag || weakEtag(bytes);
  const mtime = file.mtime ? new Date(file.mtime) : null;
  ctx.res.set("content-type", file.contentType || mimeForPath(file.path || ctx.req.path));
  ctx.res.set("accept-ranges", "bytes");
  if (etag) ctx.res.set("etag", etag);
  if (mtime) ctx.res.set("last-modified", formatHttpDate(mtime));
  if (options.maxAge !== undefined) {
    const seconds = Math.floor(Number(options.maxAge));
    const directives = [`public`, `max-age=${seconds}`];
    if (options.immutable) directives.push("immutable");
    ctx.res.set("cache-control", directives.join(", "));
  } else if (options.cacheControl) {
    ctx.res.set("cache-control", options.cacheControl);
  }
  if (options.headers) {
    for (const [name, value] of Object.entries(options.headers)) ctx.res.set(name, value);
  }
  if ((ctx.req.method === "GET" || ctx.req.method === "HEAD") && isFresh(ctx.req, etag, mtime)) {
    ctx.res.status(304);
    ctx.res.remove("content-length");
    ctx.res.body = new Uint8Array(0);
    ctx.res.finished = true;
    return true;
  }
  const rangeHeader = ctx.req.get("range");
  if (rangeHeader && ctx.req.method === "GET") {
    const ifRange = ctx.req.get("if-range");
    const rangeAllowed = !ifRange || etagMatches(ifRange, etag) || (mtime && parseHttpDate(ifRange)?.getTime() >= Math.floor(mtime.getTime() / 1000) * 1000);
    if (rangeAllowed) {
      const parsed = parseRangeHeader(rangeHeader, bytes.length);
      if (parsed && parsed.unsatisfiable) {
        ctx.res.status(416);
        ctx.res.set("content-range", `bytes */${bytes.length}`);
        ctx.res.text("Range Not Satisfiable");
        return true;
      }
      if (parsed && parsed.ranges.length === 1) {
        const range = parsed.ranges[0];
        const slice = bytes.slice(range.start, range.end + 1);
        ctx.res.status(206);
        ctx.res.set("content-range", `bytes ${range.start}-${range.end}/${bytes.length}`);
        ctx.res.set("content-length", String(slice.length));
        ctx.res.body = slice;
        ctx.res.finished = true;
        return true;
      }
      if (parsed && parsed.ranges.length > 1) {
        const boundary = options.multipartBoundary || "httpfw-range-boundary";
        const chunks = [];
        const contentType = ctx.res.get("content-type");
        for (const range of parsed.ranges) {
          const header = `--${boundary}\r\nContent-Type: ${contentType}\r\nContent-Range: bytes ${range.start}-${range.end}/${bytes.length}\r\n\r\n`;
          chunks.push(toBytes(header));
          chunks.push(bytes.slice(range.start, range.end + 1));
          chunks.push(toBytes("\r\n"));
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
        ctx.res.status(206);
        ctx.res.set("content-type", `multipart/byteranges; boundary=${boundary}`);
        ctx.res.set("content-length", String(body.length));
        ctx.res.body = body;
        ctx.res.finished = true;
        return true;
      }
    }
  }
  ctx.res.status(200);
  ctx.res.set("content-length", String(bytes.length));
  ctx.res.body = ctx.req.method === "HEAD" ? new Uint8Array(0) : bytes;
  ctx.res.finished = true;
  return true;
}
export function staticFiles(source, options = {}) {
  const prefix = options.prefix || "/";
  const index = options.index === undefined ? "index.html" : options.index;
  const fallthrough = options.fallthrough ?? true;
  const dotfiles = options.dotfiles || "ignore";
  return async function staticMiddleware(ctx, next) {
    if (ctx.req.method !== "GET" && ctx.req.method !== "HEAD") {
      if (fallthrough) return next();
      ctx.res.status(405).set("allow", "GET, HEAD").text("Method Not Allowed");
      return undefined;
    }
    let path = normalizeStaticPath(ctx.req.path, prefix);
    if (path === null) {
      if (fallthrough) return next();
      ctx.res.status(404).text("Not Found");
      return undefined;
    }
    const segments = path.split("/").filter(Boolean);
    if (dotfiles !== "allow" && segments.some((segment) => segment.startsWith("."))) {
      if (dotfiles === "deny") {
        ctx.res.status(403).text("Forbidden");
        return undefined;
      }
      if (fallthrough) return next();
      ctx.res.status(404).text("Not Found");
      return undefined;
    }
    let file = resolveFile(source, path);
    if (!file && index && (path === "/" || path.endsWith("/"))) {
      const indexPath = normalizePath(`${path}/${index}`);
      file = resolveFile(source, indexPath);
      if (file) path = indexPath;
    }
    if (!file && index && options.spaFallback) {
      file = resolveFile(source, normalizePath(`/${index}`));
    }
    if (!file) {
      if (fallthrough) return next();
      ctx.res.status(404).text("Not Found");
      return undefined;
    }
    serveStaticFile(ctx, { ...file, path: file.path || path }, options);
    return undefined;
  };
}
export function directoryListing(files, prefix = "/") {
  const entries = files instanceof MemoryFileSystem ? files.list(prefix) : [];
  const items = entries
    .map((file) => `<li><a href="${file.path}">${file.path}</a> (${file.size} bytes)</li>`)
    .join("");
  return `<!doctype html><title>Index of ${prefix}</title><h1>Index of ${prefix}</h1><ul>${items}</ul>`;
}
