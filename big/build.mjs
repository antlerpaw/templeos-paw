import { mkdir, writeFile, readdir, stat } from "node:fs/promises";
import { join, relative } from "node:path";
const root = new URL(".", import.meta.url).pathname;
async function walk(dir, out = []) {
  for (const name of await readdir(dir)) {
    const p = join(dir, name);
    const s = await stat(p);
    if (s.isDirectory()) await walk(p, out);
    else out.push({ path: relative(root, p), bytes: s.size });
  }
  return out;
}
const files = await walk(join(root, "src"));
const paw = await walk(join(root, "pawlang"));
const manifest = {
  name: "templeos-paw big",
  builtAt: new Date().toISOString(),
  jsFiles: files.length,
  pawFiles: paw.length,
  totalBytes: [...files, ...paw].reduce((a, f) => a + f.bytes, 0),
  files: [...files, ...paw].sort((a, b) => a.path.localeCompare(b.path)),
};
await mkdir("dist", { recursive: true });
await writeFile("dist/manifest.json", JSON.stringify(manifest, null, 2));
await writeFile("dist/index.html", `<!doctype html><meta charset="utf-8"><title>templeos-paw</title><body style="background:#0000aa;color:#fff;font-family:monospace"><h1>templeos-paw</h1><p>${manifest.jsFiles} js modules, ${manifest.pawFiles} pawlang files, ${manifest.totalBytes} bytes</p><p><a style="color:#ffff55" href="../play/">play</a></p>`);
console.log("build ok", manifest.jsFiles, manifest.pawFiles, manifest.totalBytes);
