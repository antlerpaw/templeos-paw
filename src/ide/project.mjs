export function normalizePath(path) {
  const raw = String(path ?? "").replace(/\\/g, "/");
  const parts = [];
  for (const part of raw.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) throw new Error(`path escapes project root: ${path}`);
      parts.pop();
      continue;
    }
    if (part.includes("\0")) throw new Error(`invalid path: ${path}`);
    parts.push(part);
  }
  return parts.join("/");
}
export function baseName(path) {
  const normalized = normalizePath(path);
  const slash = normalized.lastIndexOf("/");
  return slash === -1 ? normalized : normalized.slice(slash + 1);
}
export function dirName(path) {
  const normalized = normalizePath(path);
  const slash = normalized.lastIndexOf("/");
  return slash === -1 ? "" : normalized.slice(0, slash);
}
export function joinPath(...parts) {
  return normalizePath(parts.filter((p) => p !== "" && p != null).join("/"));
}
export function extensionOf(path) {
  const name = baseName(path);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot + 1).toLowerCase();
}
export function languageOf(path) {
  const ext = extensionOf(path);
  if (ext === "paw") return "pawlang";
  if (ext === "dd" || ext === "doldoc") return "doldoc";
  if (ext === "md" || ext === "txt") return "text";
  if (ext === "json") return "json";
  if (ext === "mjs" || ext === "js") return "javascript";
  return "text";
}
export function isPawFile(path) {
  return languageOf(path) === "pawlang";
}
function assertFilePath(path) {
  const normalized = normalizePath(path);
  if (!normalized) throw new Error("file path must not be empty");
  return normalized;
}
function cloneConfig(value) {
  return JSON.parse(JSON.stringify(value ?? {}));
}
export const DEFAULT_PROJECT_CONFIG = Object.freeze({
  entry: "main.paw",
  engine: "interpreter",
  tabWidth: 2,
  useTabs: false,
  formatOnSave: false,
  maxSteps: 5000000,
  seed: 1,
  breakpoints: [],
  watches: [],
});
export class ProjectFile {
  constructor(path, content = "", options = {}) {
    this.path = assertFilePath(path);
    this.content = String(content ?? "");
    this.savedContent = options.savedContent === undefined ? this.content : String(options.savedContent);
    this.createdAt = options.createdAt ?? 0;
    this.modifiedAt = options.modifiedAt ?? this.createdAt;
    this.savedAt = options.savedAt ?? this.createdAt;
    this.version = options.version ?? 1;
  }
  get name() {
    return baseName(this.path);
  }
  get directory() {
    return dirName(this.path);
  }
  get language() {
    return languageOf(this.path);
  }
  get dirty() {
    return this.content !== this.savedContent;
  }
  get size() {
    return new TextEncoder().encode(this.content).length;
  }
  get lineCount() {
    return this.content === "" ? 0 : this.content.split("\n").length;
  }
  setContent(content, now = 0) {
    const next = String(content ?? "");
    if (next === this.content) return false;
    this.content = next;
    this.modifiedAt = now;
    this.version++;
    return true;
  }
  markSaved(now = 0) {
    const wasDirty = this.dirty;
    this.savedContent = this.content;
    this.savedAt = now;
    return wasDirty;
  }
  revert(now = 0) {
    const wasDirty = this.dirty;
    this.content = this.savedContent;
    this.modifiedAt = now;
    if (wasDirty) this.version++;
    return wasDirty;
  }
  summary() {
    return {
      path: this.path,
      name: this.name,
      directory: this.directory,
      language: this.language,
      dirty: this.dirty,
      size: this.size,
      lineCount: this.lineCount,
      version: this.version,
      modifiedAt: this.modifiedAt,
      savedAt: this.savedAt,
    };
  }
  toJSON() {
    return { path: this.path, content: this.content };
  }
}
export class PawProject {
  constructor(name = "untitled-paw", options = {}) {
    this.name = String(name || "untitled-paw");
    this.files = new Map();
    this.directories = new Set([""]);
    this.config = { ...cloneConfig(DEFAULT_PROJECT_CONFIG), ...cloneConfig(options.config) };
    this.clock = typeof options.clock === "function" ? options.clock : () => Date.now();
    this.listeners = new Set();
    this.recentFiles = [];
    this.openedAt = this.clock();
    for (const file of options.files ?? []) this.addFile(file.path, file.content ?? "", { silent: true });
    if (options.entry) this.config.entry = normalizePath(options.entry);
  }
  static fromJSON(data, options = {}) {
    if (!data || typeof data !== "object") throw new Error("project data must be an object");
    const project = new PawProject(data.name ?? "untitled-paw", {
      ...options,
      config: data.config ?? {},
    });
    for (const dir of data.directories ?? []) project.addDirectory(dir, { silent: true });
    const files = Array.isArray(data.files) ? data.files : Object.entries(data.files ?? {}).map(([path, content]) => ({ path, content }));
    for (const file of files) project.addFile(file.path, file.content ?? "", { silent: true });
    project.recentFiles = [...(data.recentFiles ?? [])].filter((p) => project.hasFile(p));
    return project;
  }
  on(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  emit(kind, detail = {}) {
    const event = { kind, project: this.name, at: this.clock(), ...detail };
    for (const listener of [...this.listeners]) listener(event);
    return event;
  }
  addDirectory(path, options = {}) {
    const normalized = normalizePath(path);
    let current = "";
    for (const part of normalized.split("/").filter(Boolean)) {
      current = current ? `${current}/${part}` : part;
      this.directories.add(current);
    }
    if (!options.silent) this.emit("directory-added", { path: normalized });
    return normalized;
  }
  hasDirectory(path) {
    return this.directories.has(normalizePath(path));
  }
  addFile(path, content = "", options = {}) {
    const normalized = assertFilePath(path);
    if (this.files.has(normalized) && !options.overwrite) throw new Error(`file already exists: ${normalized}`);
    this.addDirectory(dirName(normalized), { silent: true });
    const now = this.clock();
    const file = new ProjectFile(normalized, content, { createdAt: now, modifiedAt: now, savedAt: now });
    this.files.set(normalized, file);
    if (!options.silent) this.emit("file-added", { path: normalized });
    return file;
  }
  ensureFile(path, content = "") {
    const normalized = assertFilePath(path);
    return this.files.get(normalized) ?? this.addFile(normalized, content);
  }
  hasFile(path) {
    return this.files.has(normalizePath(path));
  }
  getFile(path) {
    const file = this.files.get(normalizePath(path));
    if (!file) throw new Error(`no such file in project: ${path}`);
    return file;
  }
  findFile(path) {
    return this.files.get(normalizePath(path)) ?? null;
  }
  readFile(path) {
    return this.getFile(path).content;
  }
  writeFile(path, content, options = {}) {
    const normalized = assertFilePath(path);
    const existing = this.files.get(normalized);
    if (!existing) {
      const file = this.addFile(normalized, content, { silent: true });
      if (options.save) file.markSaved(this.clock());
      this.emit("file-written", { path: normalized, created: true });
      return file;
    }
    existing.setContent(content, this.clock());
    if (options.save) existing.markSaved(this.clock());
    this.emit("file-written", { path: normalized, created: false, dirty: existing.dirty });
    return existing;
  }
  saveFile(path) {
    const file = this.getFile(path);
    const wasDirty = file.markSaved(this.clock());
    this.emit("file-saved", { path: file.path, wasDirty });
    return { path: file.path, content: file.content, wasDirty };
  }
  saveAll() {
    const saved = [];
    for (const file of this.files.values()) {
      if (file.dirty) saved.push(this.saveFile(file.path));
    }
    this.emit("project-saved", { count: saved.length });
    return saved;
  }
  revertFile(path) {
    const file = this.getFile(path);
    const reverted = file.revert(this.clock());
    this.emit("file-reverted", { path: file.path, reverted });
    return file;
  }
  deleteFile(path, options = {}) {
    const normalized = normalizePath(path);
    const file = this.files.get(normalized);
    if (!file) return false;
    if (file.dirty && !options.force) throw new Error(`file has unsaved changes: ${normalized}`);
    this.files.delete(normalized);
    this.recentFiles = this.recentFiles.filter((p) => p !== normalized);
    if (this.config.entry === normalized) this.config.entry = this.pawFiles()[0]?.path ?? "";
    this.emit("file-deleted", { path: normalized });
    return true;
  }
  renameFile(oldPath, newPath) {
    const from = normalizePath(oldPath);
    const to = assertFilePath(newPath);
    if (from === to) return this.getFile(from);
    if (this.files.has(to)) throw new Error(`file already exists: ${to}`);
    const file = this.getFile(from);
    this.files.delete(from);
    file.path = to;
    file.modifiedAt = this.clock();
    file.version++;
    this.addDirectory(dirName(to), { silent: true });
    this.files.set(to, file);
    this.recentFiles = this.recentFiles.map((p) => (p === from ? to : p));
    if (this.config.entry === from) this.config.entry = to;
    this.emit("file-renamed", { from, to });
    return file;
  }
  copyFile(sourcePath, targetPath) {
    const source = this.getFile(sourcePath);
    const copy = this.addFile(targetPath, source.content, { silent: true });
    this.emit("file-copied", { from: source.path, to: copy.path });
    return copy;
  }
  duplicateFile(path) {
    const normalized = normalizePath(path);
    const dir = dirName(normalized);
    const name = baseName(normalized);
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : "";
    for (let n = 1; n < 1000; n++) {
      const candidate = joinPath(dir, n === 1 ? `${stem} copy${ext}` : `${stem} copy ${n}${ext}`);
      if (!this.files.has(candidate)) return this.copyFile(normalized, candidate);
    }
    throw new Error(`cannot find a free copy name for ${normalized}`);
  }
  listFiles(options = {}) {
    let files = [...this.files.values()];
    if (options.language) files = files.filter((f) => f.language === options.language);
    if (options.directory !== undefined) {
      const dir = normalizePath(options.directory);
      files = files.filter((f) => f.directory === dir);
    }
    if (options.dirtyOnly) files = files.filter((f) => f.dirty);
    files.sort((a, b) => a.path.localeCompare(b.path));
    return options.summary ? files.map((f) => f.summary()) : files;
  }
  pawFiles() {
    return this.listFiles({ language: "pawlang" });
  }
  dirtyFiles() {
    return this.listFiles({ dirtyOnly: true });
  }
  get isDirty() {
    return this.dirtyFiles().length > 0;
  }
  entryFile() {
    if (this.config.entry && this.files.has(this.config.entry)) return this.files.get(this.config.entry);
    return this.pawFiles()[0] ?? this.listFiles()[0] ?? null;
  }
  setEntry(path) {
    const file = this.getFile(path);
    this.config.entry = file.path;
    this.emit("entry-changed", { path: file.path });
    return file;
  }
  touchRecent(path, limit = 12) {
    const normalized = normalizePath(path);
    this.recentFiles = [normalized, ...this.recentFiles.filter((p) => p !== normalized)].slice(0, limit);
    return [...this.recentFiles];
  }
  tree() {
    const root = { name: this.name, path: "", type: "directory", children: [] };
    const nodes = new Map([["", root]]);
    const ensureDir = (dirPath) => {
      if (nodes.has(dirPath)) return nodes.get(dirPath);
      const parent = ensureDir(dirName(dirPath));
      const node = { name: baseName(dirPath), path: dirPath, type: "directory", children: [] };
      parent.children.push(node);
      nodes.set(dirPath, node);
      return node;
    };
    for (const dir of [...this.directories].sort()) if (dir) ensureDir(dir);
    for (const file of this.listFiles()) {
      const parent = ensureDir(file.directory);
      parent.children.push({
        name: file.name,
        path: file.path,
        type: "file",
        language: file.language,
        dirty: file.dirty,
        size: file.size,
        lineCount: file.lineCount,
        isEntry: file.path === this.config.entry,
      });
    }
    const sortNode = (node) => {
      node.children.sort((a, b) => {
        if (a.type !== b.type) return a.type === "directory" ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      for (const child of node.children) if (child.type === "directory") sortNode(child);
      return node;
    };
    return sortNode(root);
  }
  flattenTree() {
    const rows = [];
    const walk = (node, depth) => {
      for (const child of node.children) {
        rows.push({ ...child, depth, children: undefined });
        if (child.type === "directory") walk(child, depth + 1);
      }
    };
    walk(this.tree(), 0);
    return rows;
  }
  stats() {
    const files = this.listFiles();
    const byLanguage = {};
    let lines = 0;
    let bytes = 0;
    for (const file of files) {
      byLanguage[file.language] = (byLanguage[file.language] ?? 0) + 1;
      lines += file.lineCount;
      bytes += file.size;
    }
    return {
      name: this.name,
      fileCount: files.length,
      pawFileCount: files.filter((f) => f.language === "pawlang").length,
      directoryCount: this.directories.size - 1,
      dirtyCount: files.filter((f) => f.dirty).length,
      totalLines: lines,
      totalBytes: bytes,
      byLanguage,
      entry: this.config.entry,
    };
  }
  setConfig(patch) {
    Object.assign(this.config, cloneConfig(patch));
    if (patch.entry !== undefined) this.config.entry = normalizePath(patch.entry);
    this.emit("config-changed", { config: cloneConfig(this.config) });
    return cloneConfig(this.config);
  }
  toJSON() {
    return {
      name: this.name,
      config: cloneConfig(this.config),
      directories: [...this.directories].filter(Boolean).sort(),
      files: this.listFiles().map((f) => f.toJSON()),
      recentFiles: [...this.recentFiles],
    };
  }
  serialize() {
    return JSON.stringify(this.toJSON(), null, 2);
  }
  static deserialize(text, options = {}) {
    return PawProject.fromJSON(JSON.parse(String(text)), options);
  }
}
export function createProject(name, options) {
  return new PawProject(name, options);
}
export function sampleProject() {
  return new PawProject("sata-andagi-cloud", {
    config: { entry: "main.paw" },
    files: [
      {
        path: "main.paw",
        content: "fn fib(n) {\n  if n < 2 { return n }\n  return fib(n - 1) + fib(n - 2)\n}\nprint(fib(10))\n",
      },
      {
        path: "lib/cloud.paw",
        content: "fn drift(x) {\n  return x + 1\n}\n",
      },
      { path: "notes.dd", content: "sata andagi cloud notes\n" },
    ],
  });
}
