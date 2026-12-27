// Browser shim for node:path (posix flavour).
export const sep = "/";
export const delimiter = ":";
const normParts = (p, absolute) => {
  const out = [];
  for (const part of String(p).split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") { if (out.length && out[out.length - 1] !== "..") out.pop(); else if (!absolute) out.push(".."); }
    else out.push(part);
  }
  return out;
};
export function normalize(p) { const abs = String(p).startsWith("/"); const parts = normParts(p, abs); return (abs ? "/" : "") + (parts.join("/") || (abs ? "" : ".")); }
export function join(...parts) { return normalize(parts.filter(Boolean).join("/")); }
export function resolve(...parts) { let out = ""; for (const p of parts) { if (String(p).startsWith("/")) out = String(p); else out = out ? out + "/" + p : String(p); } return normalize(out.startsWith("/") ? out : "/" + out); }
export function dirname(p) { const n = normalize(p); const i = n.lastIndexOf("/"); return i <= 0 ? (n.startsWith("/") ? "/" : ".") : n.slice(0, i); }
export function basename(p, ext) { let b = normalize(p).split("/").pop() ?? ""; if (ext && b.endsWith(ext)) b = b.slice(0, -ext.length); return b; }
export function extname(p) { const b = basename(p); const i = b.lastIndexOf("."); return i > 0 ? b.slice(i) : ""; }
export function relative(from, to) {
  const a = normParts(resolve(from), true), b = normParts(resolve(to), true);
  let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return [...Array(a.length - i).fill(".."), ...b.slice(i)].join("/") || ".";
}
export const isAbsolute = (p) => String(p).startsWith("/");
export function parse(p) { const dir = dirname(p), base = basename(p), ext = extname(p); return { root: isAbsolute(p) ? "/" : "", dir, base, ext, name: base.slice(0, base.length - ext.length) }; }
export function format(o) { return join(o.dir ?? o.root ?? "", o.base ?? ((o.name ?? "") + (o.ext ?? ""))); }
export const posix = { sep, delimiter, normalize, join, resolve, dirname, basename, extname, relative, isAbsolute, parse, format };
export const win32 = posix;
export default posix;
