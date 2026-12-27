export function normalizePath(input, cwd = "/") {
  let raw = input === undefined || input === null ? "" : String(input);
  raw = raw.replace(/\\/g, "/");
  if (raw === "") {
    raw = cwd || "/";
  }
  let combined;
  if (raw.startsWith("/")) {
    combined = raw;
  } else {
    const base = cwd && cwd.startsWith("/") ? cwd : "/";
    combined = base.endsWith("/") ? base + raw : `${base}/${raw}`;
  }
  const parts = [];
  for (const segment of combined.split("/")) {
    if (segment === "" || segment === ".") {
      continue;
    }
    if (segment === "..") {
      parts.pop();
      continue;
    }
    parts.push(segment);
  }
  return `/${parts.join("/")}`;
}
export function joinPath(base, ...rest) {
  let result = normalizePath(base || "/");
  for (const part of rest) {
    if (part === undefined || part === null || part === "") {
      continue;
    }
    result = normalizePath(String(part), result);
  }
  return result;
}
export function dirname(path) {
  const normalized = normalizePath(path);
  if (normalized === "/") {
    return "/";
  }
  const index = normalized.lastIndexOf("/");
  if (index <= 0) {
    return "/";
  }
  return normalized.slice(0, index);
}
export function basename(path) {
  const normalized = normalizePath(path);
  if (normalized === "/") {
    return "";
  }
  const index = normalized.lastIndexOf("/");
  return normalized.slice(index + 1);
}
export function extname(path) {
  const name = basename(path);
  const index = name.lastIndexOf(".");
  if (index <= 0) {
    return "";
  }
  return name.slice(index);
}
export function splitPath(path) {
  const normalized = normalizePath(path);
  if (normalized === "/") {
    return [];
  }
  return normalized.slice(1).split("/");
}
export function isAbsolute(path) {
  return typeof path === "string" && path.startsWith("/");
}
export function isRoot(path) {
  return normalizePath(path) === "/";
}
export function isDescendant(path, ancestor) {
  const child = normalizePath(path);
  const parent = normalizePath(ancestor);
  if (parent === "/") {
    return child !== "/";
  }
  return child.startsWith(`${parent}/`);
}
export function isSameOrDescendant(path, ancestor) {
  return normalizePath(path) === normalizePath(ancestor) || isDescendant(path, ancestor);
}
export function relativePath(from, to) {
  const fromParts = splitPath(from);
  const toParts = splitPath(to);
  let common = 0;
  while (
    common < fromParts.length &&
    common < toParts.length &&
    fromParts[common] === toParts[common]
  ) {
    common += 1;
  }
  const ups = [];
  for (let i = common; i < fromParts.length; i += 1) {
    ups.push("..");
  }
  const downs = toParts.slice(common);
  const joined = [...ups, ...downs].join("/");
  return joined === "" ? "." : joined;
}
export function validateName(name) {
  if (typeof name !== "string" || name.length === 0) {
    return "empty name";
  }
  if (name.includes("\0")) {
    return "NUL byte in name";
  }
  if (name.includes("\r") || name.includes("\n")) {
    return "newline in name";
  }
  if (name === "." || name === "..") {
    return null;
  }
  if (name.length > 255) {
    return "name too long";
  }
  return null;
}
export function validatePath(path) {
  const normalized = normalizePath(path);
  for (const segment of splitPath(normalized)) {
    const problem = validateName(segment);
    if (problem) {
      return problem;
    }
  }
  if (normalized.length > 4096) {
    return "path too long";
  }
  return null;
}
export function quotePathForReply(path) {
  return `"${String(path).replace(/"/g, '""')}"`;
}
export function unquotePathFromReply(text) {
  const match = String(text).match(/"((?:[^"]|"")*)"/);
  if (!match) {
    return null;
  }
  return match[1].replace(/""/g, '"');
}
export function stripTrailingSlash(path) {
  const normalized = normalizePath(path);
  return normalized;
}
export function ensureTrailingSlash(path) {
  const normalized = normalizePath(path);
  if (normalized === "/") {
    return "/";
  }
  return `${normalized}/`;
}
export function comparePaths(a, b) {
  const left = normalizePath(a);
  const right = normalizePath(b);
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}
export function sortPaths(paths) {
  return [...paths].sort(comparePaths);
}
export function ancestorsOf(path) {
  const parts = splitPath(path);
  const result = ["/"];
  let current = "";
  for (let i = 0; i < parts.length - 1; i += 1) {
    current += `/${parts[i]}`;
    result.push(current);
  }
  return result;
}
export function depthOf(path) {
  return splitPath(path).length;
}
export function commonAncestor(a, b) {
  const left = splitPath(a);
  const right = splitPath(b);
  const common = [];
  for (let i = 0; i < Math.min(left.length, right.length); i += 1) {
    if (left[i] !== right[i]) {
      break;
    }
    common.push(left[i]);
  }
  return `/${common.join("/")}`;
}
