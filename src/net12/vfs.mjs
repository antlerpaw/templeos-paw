import { normalizePath, dirname, basename, splitPath, validatePath, isDescendant } from "./paths.mjs";
import { toUint8Array, fnv1aHash } from "./text.mjs";
import { matchGlob } from "./glob.mjs";
import {
  vfsNotFound,
  vfsNotDirectory,
  vfsIsDirectory,
  vfsExists,
  vfsNotEmpty,
  vfsQuota,
  vfsInvalidName,
} from "./errors.mjs";
let nodeCounter = 0;
export class VfsNode {
  constructor(path, type, options = {}) {
    nodeCounter += 1;
    this.id = nodeCounter;
    this.path = normalizePath(path);
    this.name = basename(this.path);
    this.type = type;
    this.data = type === "file" ? toUint8Array(options.data ?? new Uint8Array(0)).slice() : null;
    this.mode = options.mode ?? (type === "directory" ? 0o755 : 0o644);
    this.owner = options.owner ?? "ftp";
    this.group = options.group ?? "ftp";
    this.mtime = options.mtime ? new Date(options.mtime) : new Date();
    this.ctime = options.ctime ? new Date(options.ctime) : new Date(this.mtime);
    this.atime = options.atime ? new Date(options.atime) : new Date(this.mtime);
  }
  get isDirectory() {
    return this.type === "directory";
  }
  get isFile() {
    return this.type === "file";
  }
  get size() {
    return this.isFile ? this.data.length : 0;
  }
  touch(date = new Date()) {
    this.mtime = new Date(date);
    this.atime = new Date(date);
  }
  stat() {
    return {
      path: this.path,
      name: this.name,
      type: this.type,
      isDirectory: this.isDirectory,
      isFile: this.isFile,
      size: this.size,
      mode: this.mode,
      owner: this.owner,
      group: this.group,
      mtime: new Date(this.mtime),
      ctime: new Date(this.ctime),
      atime: new Date(this.atime),
      id: this.id,
      unique: `${this.id.toString(16)}-${this.ctime.getTime().toString(16)}`,
    };
  }
  clone() {
    return new VfsNode(this.path, this.type, {
      data: this.data ? this.data.slice() : undefined,
      mode: this.mode,
      owner: this.owner,
      group: this.group,
      mtime: this.mtime,
      ctime: this.ctime,
      atime: this.atime,
    });
  }
}
export class MemoryVfs {
  constructor(options = {}) {
    this.nodes = new Map();
    this.quotaBytes = options.quotaBytes ?? 0;
    this.maxFileSize = options.maxFileSize ?? 0;
    this.nodes.set("/", new VfsNode("/", "directory", { mode: 0o755 }));
    if (options.seed) {
      this.seed(options.seed);
    }
  }
  seed(tree, base = "/") {
    for (const [name, value] of Object.entries(tree)) {
      const path = normalizePath(name, base);
      if (value === null || value === undefined) {
        this.mkdir(path, { recursive: true });
      } else if (typeof value === "object" && !(value instanceof Uint8Array) && !Array.isArray(value) && value.type === undefined && value.data === undefined) {
        this.mkdir(path, { recursive: true });
        this.seed(value, path);
      } else if (typeof value === "object" && value !== null && value.data !== undefined) {
        this.writeFile(path, value.data, value);
      } else {
        this.writeFile(path, value);
      }
    }
    return this;
  }
  resolve(path, cwd = "/") {
    return normalizePath(path ?? "/", cwd);
  }
  checkValid(path) {
    const problem = validatePath(path);
    if (problem) {
      throw vfsInvalidName(path);
    }
  }
  exists(path, cwd = "/") {
    return this.nodes.has(this.resolve(path, cwd));
  }
  getNode(path, cwd = "/") {
    const resolved = this.resolve(path, cwd);
    const node = this.nodes.get(resolved);
    if (!node) {
      throw vfsNotFound(resolved);
    }
    return node;
  }
  tryNode(path, cwd = "/") {
    return this.nodes.get(this.resolve(path, cwd)) ?? null;
  }
  stat(path, cwd = "/") {
    return this.getNode(path, cwd).stat();
  }
  isDirectory(path, cwd = "/") {
    const node = this.tryNode(path, cwd);
    return Boolean(node && node.isDirectory);
  }
  isFile(path, cwd = "/") {
    const node = this.tryNode(path, cwd);
    return Boolean(node && node.isFile);
  }
  totalBytes() {
    let total = 0;
    for (const node of this.nodes.values()) {
      total += node.size;
    }
    return total;
  }
  fileCount() {
    let count = 0;
    for (const node of this.nodes.values()) {
      if (node.isFile) {
        count += 1;
      }
    }
    return count;
  }
  directoryCount() {
    let count = 0;
    for (const node of this.nodes.values()) {
      if (node.isDirectory) {
        count += 1;
      }
    }
    return count;
  }
  checkQuota(additionalBytes, replacingBytes = 0) {
    if (this.maxFileSize > 0 && additionalBytes > this.maxFileSize) {
      throw vfsQuota("/");
    }
    if (this.quotaBytes > 0) {
      const projected = this.totalBytes() - replacingBytes + additionalBytes;
      if (projected > this.quotaBytes) {
        throw vfsQuota("/");
      }
    }
  }
  ensureParent(path) {
    const parentPath = dirname(path);
    const parent = this.nodes.get(parentPath);
    if (!parent) {
      throw vfsNotFound(parentPath);
    }
    if (!parent.isDirectory) {
      throw vfsNotDirectory(parentPath);
    }
    return parent;
  }
  mkdir(path, options = {}) {
    const resolved = this.resolve(path, options.cwd ?? "/");
    this.checkValid(resolved);
    if (resolved === "/") {
      if (options.recursive) {
        return this.stat("/");
      }
      throw vfsExists("/");
    }
    const existing = this.nodes.get(resolved);
    if (existing) {
      if (options.recursive && existing.isDirectory) {
        return existing.stat();
      }
      throw vfsExists(resolved);
    }
    if (options.recursive) {
      const parts = splitPath(resolved);
      let current = "";
      for (const part of parts) {
        current += `/${part}`;
        const node = this.nodes.get(current);
        if (!node) {
          this.nodes.set(current, new VfsNode(current, "directory", options));
        } else if (!node.isDirectory) {
          throw vfsNotDirectory(current);
        }
      }
      return this.stat(resolved);
    }
    this.ensureParent(resolved);
    const node = new VfsNode(resolved, "directory", options);
    this.nodes.set(resolved, node);
    return node.stat();
  }
  writeFile(path, data, options = {}) {
    const resolved = this.resolve(path, options.cwd ?? "/");
    this.checkValid(resolved);
    if (resolved === "/") {
      throw vfsIsDirectory("/");
    }
    const bytes = toUint8Array(data).slice();
    const existing = this.nodes.get(resolved);
    if (existing && existing.isDirectory) {
      throw vfsIsDirectory(resolved);
    }
    if (existing && options.exclusive) {
      throw vfsExists(resolved);
    }
    this.ensureParent(resolved);
    let finalBytes = bytes;
    if (options.append && existing) {
      finalBytes = new Uint8Array(existing.data.length + bytes.length);
      finalBytes.set(existing.data, 0);
      finalBytes.set(bytes, existing.data.length);
    } else if (options.offset !== undefined && options.offset !== null && existing) {
      const offset = Math.max(0, Math.floor(options.offset));
      const length = Math.max(existing.data.length, offset + bytes.length);
      finalBytes = new Uint8Array(length);
      finalBytes.set(existing.data, 0);
      finalBytes.set(bytes, offset);
    } else if (options.offset) {
      const offset = Math.max(0, Math.floor(options.offset));
      finalBytes = new Uint8Array(offset + bytes.length);
      finalBytes.set(bytes, offset);
    }
    this.checkQuota(finalBytes.length, existing ? existing.size : 0);
    if (existing) {
      existing.data = finalBytes;
      existing.touch(options.mtime ?? new Date());
      if (options.mode !== undefined) {
        existing.mode = options.mode;
      }
      return existing.stat();
    }
    const node = new VfsNode(resolved, "file", { ...options, data: finalBytes });
    this.nodes.set(resolved, node);
    return node.stat();
  }
  appendFile(path, data, options = {}) {
    return this.writeFile(path, data, { ...options, append: true });
  }
  readFile(path, options = {}) {
    const node = this.getNode(path, options.cwd ?? "/");
    if (node.isDirectory) {
      throw vfsIsDirectory(node.path);
    }
    node.atime = new Date();
    const offset = Math.max(0, Math.floor(options.offset ?? 0));
    if (offset > node.data.length) {
      return new Uint8Array(0);
    }
    if (options.length !== undefined) {
      return node.data.slice(offset, offset + options.length);
    }
    return node.data.slice(offset);
  }
  truncate(path, length = 0, options = {}) {
    const node = this.getNode(path, options.cwd ?? "/");
    if (node.isDirectory) {
      throw vfsIsDirectory(node.path);
    }
    const size = Math.max(0, Math.floor(length));
    const next = new Uint8Array(size);
    next.set(node.data.slice(0, size), 0);
    node.data = next;
    node.touch();
    return node.stat();
  }
  list(path = "/", options = {}) {
    const resolved = this.resolve(path, options.cwd ?? "/");
    const node = this.getNode(resolved);
    if (node.isFile) {
      return [node.stat()];
    }
    const entries = [];
    for (const candidate of this.nodes.values()) {
      if (candidate.path === resolved) {
        continue;
      }
      if (dirname(candidate.path) === resolved) {
        entries.push(candidate.stat());
      }
    }
    entries.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) {
        return a.isDirectory ? -1 : 1;
      }
      return a.name.localeCompare(b.name);
    });
    if (!options.includeHidden) {
      return entries;
    }
    return entries;
  }
  readdir(path = "/", options = {}) {
    return this.list(path, options).map((entry) => entry.name);
  }
  walk(path = "/", options = {}) {
    const resolved = this.resolve(path, options.cwd ?? "/");
    const root = this.getNode(resolved);
    const results = [];
    const visit = (node, depth) => {
      if (options.maxDepth !== undefined && depth > options.maxDepth) {
        return;
      }
      if (!(options.excludeRoot && node.path === resolved)) {
        results.push(node.stat());
      }
      if (node.isDirectory) {
        for (const child of this.list(node.path)) {
          visit(this.getNode(child.path), depth + 1);
        }
      }
    };
    visit(root, 0);
    return results;
  }
  glob(pattern, options = {}) {
    const cwd = options.cwd ?? "/";
    const all = this.walk("/", { excludeRoot: true });
    const results = [];
    for (const entry of all) {
      if (matchGlob(pattern, entry.path) || matchGlob(pattern, entry.name)) {
        results.push(entry);
      }
    }
    if (cwd !== "/") {
      return results.filter((entry) => entry.path.startsWith(cwd));
    }
    return results;
  }
  find(predicate, path = "/") {
    return this.walk(path).filter(predicate);
  }
  searchByName(fragment, path = "/") {
    const needle = String(fragment).toLowerCase();
    return this.walk(path, { excludeRoot: true }).filter((entry) => entry.name.toLowerCase().includes(needle));
  }
  deleteFile(path, options = {}) {
    const resolved = this.resolve(path, options.cwd ?? "/");
    const node = this.getNode(resolved);
    if (node.isDirectory) {
      throw vfsIsDirectory(resolved);
    }
    this.nodes.delete(resolved);
    return true;
  }
  rmdir(path, options = {}) {
    const resolved = this.resolve(path, options.cwd ?? "/");
    if (resolved === "/") {
      throw vfsPermission("/");
    }
    const node = this.getNode(resolved);
    if (!node.isDirectory) {
      throw vfsNotDirectory(resolved);
    }
    const children = this.list(resolved);
    if (children.length > 0 && !options.recursive) {
      throw vfsNotEmpty(resolved);
    }
    if (options.recursive) {
      for (const entry of this.walk(resolved).reverse()) {
        this.nodes.delete(entry.path);
      }
      return true;
    }
    this.nodes.delete(resolved);
    return true;
  }
  remove(path, options = {}) {
    const node = this.getNode(path, options.cwd ?? "/");
    if (node.isDirectory) {
      return this.rmdir(node.path, options);
    }
    return this.deleteFile(node.path);
  }
  rename(from, to, options = {}) {
    const source = this.resolve(from, options.cwd ?? "/");
    const target = this.resolve(to, options.cwd ?? "/");
    this.checkValid(target);
    if (source === "/") {
      throw vfsPermission("/");
    }
    if (source === target) {
      return this.stat(source);
    }
    const node = this.getNode(source);
    if (node.isDirectory && isDescendant(target, source)) {
      throw vfsInvalidName(target);
    }
    this.ensureParent(target);
    const existingTarget = this.nodes.get(target);
    if (existingTarget) {
      if (existingTarget.isDirectory && this.list(target).length > 0) {
        throw vfsNotEmpty(target);
      }
      if (node.isFile && existingTarget.isDirectory) {
        throw vfsIsDirectory(target);
      }
      this.nodes.delete(target);
    }
    const moving = this.walk(source);
    const snapshots = moving.map((entry) => this.getNode(entry.path).clone());
    for (const entry of [...moving].reverse()) {
      this.nodes.delete(entry.path);
    }
    for (const snapshot of snapshots) {
      const suffix = snapshot.path === source ? "" : snapshot.path.slice(source.length);
      snapshot.path = normalizePath(target + suffix);
      snapshot.name = basename(snapshot.path);
      snapshot.touch();
      this.nodes.set(snapshot.path, snapshot);
    }
    return this.stat(target);
  }
  copy(from, to, options = {}) {
    const source = this.resolve(from, options.cwd ?? "/");
    const target = this.resolve(to, options.cwd ?? "/");
    const node = this.getNode(source);
    if (node.isFile) {
      return this.writeFile(target, node.data.slice(), { mode: node.mode });
    }
    this.mkdir(target, { recursive: true });
    for (const child of this.list(source)) {
      this.copy(child.path, normalizePath(child.name, target), options);
    }
    return this.stat(target);
  }
  chmod(path, mode, options = {}) {
    const node = this.getNode(path, options.cwd ?? "/");
    node.mode = mode & 0o7777;
    node.touch();
    return node.stat();
  }
  utimes(path, mtime, options = {}) {
    const node = this.getNode(path, options.cwd ?? "/");
    node.mtime = new Date(mtime);
    node.atime = new Date(mtime);
    return node.stat();
  }
  checksum(path, options = {}) {
    return fnv1aHash(this.readFile(path, options));
  }
  snapshot() {
    const entries = [];
    for (const node of this.nodes.values()) {
      entries.push({
        path: node.path,
        type: node.type,
        data: node.data ? [...node.data] : null,
        mode: node.mode,
        owner: node.owner,
        group: node.group,
        mtime: node.mtime.toISOString(),
      });
    }
    return { version: 1, entries };
  }
  restore(snapshot) {
    this.nodes.clear();
    for (const entry of snapshot.entries) {
      const node = new VfsNode(entry.path, entry.type, {
        data: entry.data ? Uint8Array.from(entry.data) : undefined,
        mode: entry.mode,
        owner: entry.owner,
        group: entry.group,
        mtime: entry.mtime,
      });
      this.nodes.set(entry.path, node);
    }
    if (!this.nodes.has("/")) {
      this.nodes.set("/", new VfsNode("/", "directory"));
    }
    return this;
  }
  clear() {
    this.nodes.clear();
    this.nodes.set("/", new VfsNode("/", "directory"));
  }
  usage() {
    return {
      files: this.fileCount(),
      directories: this.directoryCount(),
      bytes: this.totalBytes(),
      quotaBytes: this.quotaBytes,
      freeBytes: this.quotaBytes > 0 ? Math.max(0, this.quotaBytes - this.totalBytes()) : null,
    };
  }
  toTree(path = "/") {
    const node = this.getNode(path);
    if (node.isFile) {
      return { name: node.name, type: "file", size: node.size };
    }
    return {
      name: node.name || "/",
      type: "directory",
      children: this.list(node.path).map((child) => this.toTree(child.path)),
    };
  }
}
export function createVfs(options = {}) {
  return new MemoryVfs(options);
}
