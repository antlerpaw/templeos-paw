import { normalizePath, basename } from "./paths.mjs";
import { matchGlob } from "./glob.mjs";
export function entryKey(entry) {
  return normalizePath(entry.path ?? `/${entry.name}`);
}
export function indexEntries(entries) {
  const map = new Map();
  for (const entry of entries) {
    map.set(entryKey(entry), entry);
  }
  return map;
}
export function isNewer(a, b, toleranceMs = 2000) {
  const left = a.mtime ? new Date(a.mtime).getTime() : 0;
  const right = b.mtime ? new Date(b.mtime).getTime() : 0;
  return left - right > toleranceMs;
}
export function entriesEqual(a, b, options = {}) {
  if (Boolean(a.isDirectory) !== Boolean(b.isDirectory)) {
    return false;
  }
  if (a.isDirectory) {
    return true;
  }
  if ((a.size ?? 0) !== (b.size ?? 0)) {
    return false;
  }
  if (options.checksum && a.checksum && b.checksum) {
    return a.checksum === b.checksum;
  }
  if (options.ignoreTime) {
    return true;
  }
  if (a.mtime && b.mtime) {
    const diff = Math.abs(new Date(a.mtime).getTime() - new Date(b.mtime).getTime());
    return diff <= (options.toleranceMs ?? 2000);
  }
  return true;
}
export function planSync(sourceEntries, targetEntries, options = {}) {
  const source = indexEntries(sourceEntries);
  const target = indexEntries(targetEntries);
  const actions = [];
  const include = options.include ?? null;
  const exclude = options.exclude ?? [];
  const shouldInclude = (path) => {
    if (include && !matchGlob(include, path) && !matchGlob(include, basename(path))) {
      return false;
    }
    for (const pattern of exclude) {
      if (matchGlob(pattern, path) || matchGlob(pattern, basename(path))) {
        return false;
      }
    }
    return true;
  };
  const sortedSource = [...source.values()].sort((a, b) => entryKey(a).localeCompare(entryKey(b)));
  for (const entry of sortedSource) {
    const path = entryKey(entry);
    if (!shouldInclude(path)) {
      continue;
    }
    const existing = target.get(path);
    if (!existing) {
      actions.push({
        action: entry.isDirectory ? "mkdir" : "copy",
        path,
        reason: "missing on target",
        size: entry.size ?? 0,
        entry,
      });
      continue;
    }
    if (entry.isDirectory && existing.isDirectory) {
      if (options.verbose) {
        actions.push({ action: "skip", path, reason: "directory exists", size: 0, entry });
      }
      continue;
    }
    if (entry.isDirectory !== existing.isDirectory) {
      actions.push({
        action: "conflict",
        path,
        reason: "type mismatch",
        size: entry.size ?? 0,
        entry,
        existing,
      });
      continue;
    }
    if (!entriesEqual(entry, existing, options)) {
      const reason = (entry.size ?? 0) !== (existing.size ?? 0) ? "size differs" : "modification time differs";
      actions.push({
        action: "copy",
        path,
        reason,
        size: entry.size ?? 0,
        entry,
        existing,
      });
    } else if (options.verbose) {
      actions.push({ action: "skip", path, reason: "up to date", size: entry.size ?? 0, entry });
    }
  }
  if (options.deleteExtra) {
    const sortedTarget = [...target.values()].sort((a, b) => entryKey(b).localeCompare(entryKey(a)));
    for (const entry of sortedTarget) {
      const path = entryKey(entry);
      if (!shouldInclude(path)) {
        continue;
      }
      if (!source.has(path)) {
        actions.push({
          action: entry.isDirectory ? "rmdir" : "delete",
          path,
          reason: "extra on target",
          size: entry.size ?? 0,
          entry,
        });
      }
    }
  }
  return actions;
}
export function summarizePlan(actions) {
  const summary = {
    total: actions.length,
    copy: 0,
    mkdir: 0,
    delete: 0,
    rmdir: 0,
    skip: 0,
    conflict: 0,
    bytesToCopy: 0,
  };
  for (const action of actions) {
    if (summary[action.action] !== undefined) {
      summary[action.action] += 1;
    }
    if (action.action === "copy") {
      summary.bytesToCopy += action.size ?? 0;
    }
  }
  return summary;
}
export function formatPlan(actions) {
  const lines = [];
  for (const action of actions) {
    lines.push(`${action.action.padEnd(8)} ${action.path} (${action.reason})`);
  }
  const summary = summarizePlan(actions);
  lines.push(
    `plan: ${summary.copy} copy, ${summary.mkdir} mkdir, ${summary.delete} delete, ${summary.skip} skip, ${summary.conflict} conflict, ${summary.bytesToCopy} bytes`,
  );
  return lines.join("\n");
}
export function localMapEntries(localMap, base = "/") {
  const entries = [];
  const directories = new Set([normalizePath(base)]);
  for (const [path, data] of localMap.entries()) {
    const normalized = normalizePath(path);
    let parent = normalized;
    while (parent !== "/") {
      const index = parent.lastIndexOf("/");
      parent = index <= 0 ? "/" : parent.slice(0, index);
      directories.add(parent);
      if (parent === "/") {
        break;
      }
    }
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    entries.push({
      path: normalized,
      name: basename(normalized),
      isDirectory: false,
      isFile: true,
      size: bytes.length,
      mtime: null,
    });
  }
  for (const directory of directories) {
    if (directory === normalizePath(base)) {
      continue;
    }
    entries.push({
      path: directory,
      name: basename(directory),
      isDirectory: true,
      isFile: false,
      size: 0,
      mtime: null,
    });
  }
  entries.sort((a, b) => a.path.localeCompare(b.path));
  return entries;
}
export function diffEntries(left, right, options = {}) {
  const plan = planSync(left, right, { ...options, deleteExtra: true, verbose: true });
  return {
    onlyLeft: plan.filter((action) => action.reason === "missing on target"),
    onlyRight: plan.filter((action) => action.reason === "extra on target"),
    changed: plan.filter((action) => action.action === "copy" && action.existing),
    same: plan.filter((action) => action.action === "skip"),
    conflicts: plan.filter((action) => action.action === "conflict"),
  };
}
