import { joinPath, basename } from "../kernel/vfs.mjs";
import { checksumHex } from "../kernel/checksum.mjs";
export function shortenHome(path, home) {
  if (path === home) return "~";
  if (home !== "/" && path.startsWith(`${home}/`)) return `~${path.slice(home.length)}`;
  return path;
}
export function findRepoRoot(vfs, cwd) {
  let current = cwd;
  for (;;) {
    if (vfs.lexists(joinPath(current, ".pawgit"))) return current;
    if (vfs.lexists(joinPath(current, ".git"))) return current;
    if (current === "/") return null;
    const slash = current.lastIndexOf("/");
    current = slash === 0 ? "/" : current.slice(0, slash);
  }
}
export function readRepoState(vfs, root) {
  const gitDir = vfs.lexists(joinPath(root, ".pawgit"))
    ? joinPath(root, ".pawgit") : joinPath(root, ".git");
  let branch = "main";
  let detached = false;
  try {
    const headPath = joinPath(gitDir, "HEAD");
    if (vfs.exists(headPath)) {
      const head = vfs.readText(headPath).trim();
      const ref = head.match(/^ref:\s*refs\/heads\/(.+)$/);
      if (ref) branch = ref[1];
      else if (head !== "") {
        branch = head.slice(0, 7);
        detached = true;
      }
    }
  } catch { void 0; }
  let dirty = false;
  let untracked = 0;
  let staged = 0;
  try {
    const statusPath = joinPath(gitDir, "status.json");
    if (vfs.exists(statusPath)) {
      const status = JSON.parse(vfs.readText(statusPath));
      dirty = Boolean(status.dirty);
      untracked = Number(status.untracked ?? 0);
      staged = Number(status.staged ?? 0);
      if (status.branch) branch = status.branch;
    } else {
      const snapshotPath = joinPath(gitDir, "snapshot.json");
      if (vfs.exists(snapshotPath)) {
        const snapshot = JSON.parse(vfs.readText(snapshotPath));
        for (const [relative, expected] of Object.entries(snapshot.files ?? {})) {
          const path = joinPath(root, relative);
          if (!vfs.exists(path) || checksumHex(vfs.readText(path)) !== expected) dirty = true;
        }
        const tracked = new Set(Object.keys(snapshot.files ?? {}));
        for (const entry of vfs.walk(root)) {
          if (entry.type !== "file") continue;
          if (entry.path.startsWith(`${gitDir}/`)) continue;
          const relative = entry.path.slice(root === "/" ? 1 : root.length + 1);
          if (!tracked.has(relative)) untracked++;
        }
      }
    }
  } catch { void 0; }
  return { root, branch, detached, dirty: dirty || untracked > 0, untracked, staged };
}
export function gitStatusSegment(vfs, cwd) {
  const root = findRepoRoot(vfs, cwd);
  if (!root) return "";
  const state = readRepoState(vfs, root);
  let segment = ` (${state.branch}`;
  if (state.detached) segment += " detached";
  if (state.dirty) segment += " *";
  if (state.staged > 0) segment += ` +${state.staged}`;
  if (state.untracked > 0) segment += ` ?${state.untracked}`;
  segment += ")";
  return segment;
}
export function renderPrompt(shell, template = null) {
  const format = template ?? shell.env.PS1 ?? "\\u@\\h:\\w\\g\\$ ";
  const cwdDisplay = shortenHome(shell.cwd, shell.env.HOME ?? "/");
  const replacements = {
    "\\u": shell.env.USER ?? "osaka",
    "\\h": shell.hostname,
    "\\H": shell.hostname,
    "\\w": cwdDisplay,
    "\\W": shell.cwd === "/" ? "/" : basename(shell.cwd),
    "\\g": gitStatusSegment(shell.vfs, shell.cwd),
    "\\$": (shell.env.USER === "root" ? "#" : "$"),
    "\\j": String(shell.jobs.activeCount()),
    "\\?": String(shell.lastExitCode),
    "\\n": "\n",
    "\\t": String(shell.scheduler.tickCount),
    "\\\\": "\\",
  };
  let out = "";
  for (let i = 0; i < format.length; i++) {
    const pair = format.slice(i, i + 2);
    if (Object.hasOwn(replacements, pair)) {
      out += replacements[pair];
      i++;
    } else out += format[i];
  }
  return out;
}
export function initRepo(vfs, root, branch = "main") {
  const gitDir = joinPath(root, ".pawgit");
  if (!vfs.exists(gitDir)) vfs.mkdirp(gitDir);
  vfs.writeFile(joinPath(gitDir, "HEAD"), `ref: refs/heads/${branch}\n`);
  const files = {};
  for (const entry of vfs.walk(root)) {
    if (entry.type !== "file") continue;
    if (entry.path.startsWith(`${gitDir}/`)) continue;
    const relative = entry.path.slice(root === "/" ? 1 : root.length + 1);
    files[relative] = checksumHex(vfs.readText(entry.path));
  }
  vfs.writeFile(joinPath(gitDir, "snapshot.json"), `${JSON.stringify({ branch, files }, null, 2)}\n`);
  return { root, branch, tracked: Object.keys(files).length };
}
