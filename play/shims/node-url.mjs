// Browser shim for node:url.
export const pathToFileURL = (p) => new URL("file://" + (String(p).startsWith("/") ? p : "/" + p));
export const fileURLToPath = (u) => decodeURIComponent(new URL(u).pathname);
export const URL = globalThis.URL;
export const URLSearchParams = globalThis.URLSearchParams;
export default { pathToFileURL, fileURLToPath, URL, URLSearchParams };
