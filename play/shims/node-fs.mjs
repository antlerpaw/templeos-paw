// Browser shim for node:fs / node:fs/promises: in-memory filesystem.
// Engines that persist to disk in node keep working in-page (per session).
import { PawBuffer } from "../_engine.mjs";
const files = new Map(); // path -> PawBuffer
const norm = (p) => String(p).replace(/\\/g, "/").replace(/\/+/g, "/");
const enoent = (p) => Object.assign(new Error(`ENOENT: no such file or directory, open '${p}'`), { code: "ENOENT" });

export const existsSync = (p) => files.has(norm(p));
export function readFileSync(p, enc) {
  const data = files.get(norm(p));
  if (!data) throw enoent(p);
  return enc ? data.toString(typeof enc === "string" ? enc : enc.encoding) : PawBuffer.from(data);
}
export function writeFileSync(p, data, enc) { files.set(norm(p), typeof data === "string" ? PawBuffer.from(data, typeof enc === "string" ? enc : undefined) : PawBuffer.from(data)); }
export function appendFileSync(p, data) { const prev = files.get(norm(p)) ?? new PawBuffer(0); files.set(norm(p), PawBuffer.concat([prev, typeof data === "string" ? PawBuffer.from(data) : PawBuffer.from(data)])); }
export function mkdirSync() {}
export function rmSync(p) { files.delete(norm(p)); }
export function unlinkSync(p) { if (!files.delete(norm(p))) throw enoent(p); }
export function readdirSync(dir = ".") {
  const prefix = norm(dir).replace(/\/$/, "") + "/";
  const names = new Set();
  for (const key of files.keys()) if (key.startsWith(prefix)) names.add(key.slice(prefix.length).split("/")[0]);
  return [...names];
}
export function statSync(p) {
  const data = files.get(norm(p));
  const isDir = !data && readdirSync(p).length > 0;
  if (!data && !isDir) throw enoent(p);
  return { size: data?.length ?? 0, isFile: () => !!data, isDirectory: () => isDir, mtime: new Date(), birthtime: new Date() };
}
export const lstatSync = statSync;
export function renameSync(a, b) { const d = files.get(norm(a)); if (!d) throw enoent(a); files.set(norm(b), d); files.delete(norm(a)); }
export function copyFileSync(a, b) { writeFileSync(b, readFileSync(a)); }
export const createReadStream = () => { throw new Error("node:fs shim: strumienie niedostępne w przeglądarce"); };
export const createWriteStream = createReadStream;
export const constants = { F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1 };
export const promises = {
  readFile: async (p, enc) => readFileSync(p, enc),
  writeFile: async (p, data, enc) => writeFileSync(p, data, enc),
  appendFile: async (p, data) => appendFileSync(p, data),
  mkdir: async () => {},
  rm: async (p) => rmSync(p),
  unlink: async (p) => unlinkSync(p),
  readdir: async (dir) => readdirSync(dir),
  stat: async (p) => statSync(p),
  lstat: async (p) => statSync(p),
  rename: async (a, b) => renameSync(a, b),
  copyFile: async (a, b) => copyFileSync(a, b),
  access: async (p) => { if (!existsSync(p)) throw enoent(p); },
};
export const readFile = (p, enc, cb) => { if (typeof enc === "function") { cb = enc; enc = undefined; } queueMicrotask(() => { try { cb(null, readFileSync(p, enc)); } catch (e) { cb(e); } }); };
export const writeFile = (p, data, cb) => queueMicrotask(() => { try { writeFileSync(p, data); cb?.(null); } catch (e) { cb?.(e); } });
export default { existsSync, readFileSync, writeFileSync, appendFileSync, mkdirSync, rmSync, unlinkSync, readdirSync, statSync, lstatSync, renameSync, copyFileSync, createReadStream, createWriteStream, constants, promises, readFile, writeFile };
