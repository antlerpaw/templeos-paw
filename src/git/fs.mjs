import { toBuffer } from './hash.mjs';

export function normalizePath(input) {
  if (typeof input !== 'string' || input.length === 0) throw new TypeError('path must be a non-empty string');
  const replaced = input.replaceAll('\\', '/');
  const absolute = replaced.startsWith('/');
  const parts = [];
  for (const part of replaced.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (parts.length > 0 && parts[parts.length - 1] !== '..') parts.pop();
      else if (!absolute) parts.push('..');
      continue;
    }
    parts.push(part);
  }
  const joined = parts.join('/');
  if (absolute) return joined === '' ? '/' : `/${joined}`;
  return joined === '' ? '.' : joined;
}

export function joinPath(...segments) {
  const cleaned = segments.filter((segment) => segment !== '' && segment !== null && segment !== undefined);
  if (cleaned.length === 0) return '.';
  return normalizePath(cleaned.join('/'));
}

export function dirname(path) {
  const normalized = normalizePath(path);
  if (normalized === '/' || normalized === '.') return normalized;
  const slash = normalized.lastIndexOf('/');
  if (slash < 0) return '.';
  if (slash === 0) return '/';
  return normalized.slice(0, slash);
}

export function basename(path) {
  const normalized = normalizePath(path);
  if (normalized === '/' || normalized === '.') return normalized;
  const slash = normalized.lastIndexOf('/');
  return slash < 0 ? normalized : normalized.slice(slash + 1);
}

export function relativePath(from, to) {
  const fromParts = normalizePath(from).split('/').filter((part) => part !== '' && part !== '.');
  const toParts = normalizePath(to).split('/').filter((part) => part !== '' && part !== '.');
  let common = 0;
  while (common < fromParts.length && common < toParts.length && fromParts[common] === toParts[common]) common += 1;
  const ups = Array.from({ length: fromParts.length - common }, () => '..');
  const result = [...ups, ...toParts.slice(common)].join('/');
  return result === '' ? '.' : result;
}

export function isPathInside(parent, child) {
  const normalizedParent = normalizePath(parent);
  const normalizedChild = normalizePath(child);
  if (normalizedParent === '/') return normalizedChild.startsWith('/');
  return normalizedChild === normalizedParent || normalizedChild.startsWith(`${normalizedParent}/`);
}

export function assertSafeRelativePath(path) {
  const normalized = normalizePath(path);
  if (normalized.startsWith('/') || normalized === '..' || normalized.startsWith('../') || normalized === '.') {
    throw new Error(`unsafe repository path: ${path}`);
  }
  if (normalized.split('/').includes('.git')) throw new Error(`path may not contain .git: ${path}`);
  return normalized;
}

let inodeCounter = 1000;

export class MemoryFS {
  constructor(seed = {}) {
    this.files = new Map();
    this.directories = new Set(['/']);
    this.modes = new Map();
    this.mtimes = new Map();
    this.inodes = new Map();
    for (const [path, content] of Object.entries(seed)) this.writeFile(path, content);
  }

  #key(path) {
    const normalized = normalizePath(path);
    return normalized.startsWith('/') ? normalized : `/${normalized}`;
  }

  #touch(key) {
    if (!this.inodes.has(key)) {
      inodeCounter += 1;
      this.inodes.set(key, inodeCounter);
    }
    this.mtimes.set(key, Date.now());
  }

  mkdirp(path) {
    const key = this.#key(path);
    const parts = key.split('/').filter(Boolean);
    let current = '';
    for (const part of parts) {
      current += `/${part}`;
      if (this.files.has(current)) throw new Error(`not a directory: ${current}`);
      this.directories.add(current);
      this.#touch(current);
    }
    return key;
  }

  exists(path) {
    const key = this.#key(path);
    return this.files.has(key) || this.directories.has(key);
  }

  isFile(path) {
    return this.files.has(this.#key(path));
  }

  isDirectory(path) {
    return this.directories.has(this.#key(path));
  }

  writeFile(path, content, options = {}) {
    const key = this.#key(path);
    if (this.directories.has(key)) throw new Error(`is a directory: ${path}`);
    this.mkdirp(dirname(key));
    this.files.set(key, Buffer.from(toBuffer(content)));
    this.modes.set(key, options.mode ?? this.modes.get(key) ?? 0o100644);
    this.#touch(key);
    if (options.mtimeMs !== undefined) this.mtimes.set(key, options.mtimeMs);
    return key;
  }

  appendFile(path, content) {
    const key = this.#key(path);
    const previous = this.files.get(key) ?? Buffer.alloc(0);
    return this.writeFile(key, Buffer.concat([previous, toBuffer(content)]));
  }

  readFile(path) {
    const key = this.#key(path);
    if (!this.files.has(key)) throw new Error(`ENOENT: no such file: ${path}`);
    return Buffer.from(this.files.get(key));
  }

  readText(path, encoding = 'utf8') {
    return this.readFile(path).toString(encoding);
  }

  readdir(path) {
    const key = this.#key(path);
    if (!this.directories.has(key)) throw new Error(`ENOENT: no such directory: ${path}`);
    const prefix = key === '/' ? '/' : `${key}/`;
    const names = new Set();
    for (const candidate of [...this.directories, ...this.files.keys()]) {
      if (candidate === key || !candidate.startsWith(prefix)) continue;
      const rest = candidate.slice(prefix.length);
      if (rest.length > 0) names.add(rest.split('/')[0]);
    }
    return [...names].sort();
  }

  stat(path) {
    const key = this.#key(path);
    const isFile = this.files.has(key);
    const isDirectory = this.directories.has(key);
    if (!isFile && !isDirectory) throw new Error(`ENOENT: no such path: ${path}`);
    const size = isFile ? this.files.get(key).length : 0;
    const mtimeMs = this.mtimes.get(key) ?? 0;
    return {
      path: key,
      size,
      mode: this.modes.get(key) ?? (isDirectory ? 0o040000 : 0o100644),
      mtimeMs,
      ctimeMs: mtimeMs,
      ino: this.inodes.get(key) ?? 0,
      dev: 1,
      uid: 1000,
      gid: 1000,
      isFile: () => isFile,
      isDirectory: () => isDirectory,
      isSymbolicLink: () => false,
    };
  }

  chmod(path, mode) {
    const key = this.#key(path);
    if (!this.exists(key)) throw new Error(`ENOENT: no such path: ${path}`);
    this.modes.set(key, mode);
    this.#touch(key);
  }

  unlink(path) {
    const key = this.#key(path);
    if (!this.files.has(key)) throw new Error(`ENOENT: no such file: ${path}`);
    this.files.delete(key);
    this.modes.delete(key);
    this.mtimes.delete(key);
    this.inodes.delete(key);
  }

  rm(path, options = {}) {
    const key = this.#key(path);
    if (!this.exists(key)) {
      if (options.force) return;
      throw new Error(`ENOENT: no such path: ${path}`);
    }
    if (this.files.has(key)) {
      this.unlink(key);
      return;
    }
    const children = this.readdir(key);
    if (children.length > 0 && !options.recursive) throw new Error(`directory not empty: ${path}`);
    for (const child of children) this.rm(joinPath(key, child), { recursive: true, force: true });
    if (key !== '/') this.directories.delete(key);
    this.modes.delete(key);
    this.mtimes.delete(key);
    this.inodes.delete(key);
  }

  rename(from, to) {
    const source = this.#key(from);
    const target = this.#key(to);
    if (!this.exists(source)) throw new Error(`ENOENT: no such path: ${from}`);
    if (this.files.has(source)) {
      const content = this.files.get(source);
      const mode = this.modes.get(source);
      const mtime = this.mtimes.get(source);
      this.unlink(source);
      this.writeFile(target, content, { mode, mtimeMs: mtime });
      return;
    }
    const prefix = `${source}/`;
    const fileMoves = [...this.files.entries()].filter(([key]) => key.startsWith(prefix));
    const dirMoves = [...this.directories].filter((key) => key === source || key.startsWith(prefix));
    for (const dir of dirMoves) this.directories.delete(dir);
    for (const [key] of fileMoves) this.files.delete(key);
    this.mkdirp(target);
    for (const dir of dirMoves) this.mkdirp(target + dir.slice(source.length));
    for (const [key, content] of fileMoves) this.writeFile(target + key.slice(source.length), content);
  }

  copyFile(from, to) {
    const source = this.#key(from);
    this.writeFile(to, this.readFile(source), { mode: this.modes.get(source) });
  }

  walk(root = '/', options = {}) {
    const start = this.#key(root);
    const results = [];
    const visit = (dir, depth) => {
      if (options.maxDepth !== undefined && depth > options.maxDepth) return;
      for (const name of this.readdir(dir)) {
        const full = joinPath(dir, name);
        if (options.exclude && options.exclude(full, name)) continue;
        const stat = this.stat(full);
        results.push({ path: full, name, isDirectory: stat.isDirectory(), isFile: stat.isFile(), size: stat.size, mode: stat.mode });
        if (stat.isDirectory()) visit(full, depth + 1);
      }
    };
    if (this.isFile(start)) {
      const stat = this.stat(start);
      return [{ path: start, name: basename(start), isDirectory: false, isFile: true, size: stat.size, mode: stat.mode }];
    }
    visit(start, 0);
    return results;
  }

  listFiles(root = '/') {
    return this.walk(root).filter((entry) => entry.isFile).map((entry) => entry.path);
  }

  snapshot() {
    const out = {};
    for (const [path, content] of [...this.files.entries()].sort()) out[path] = content.toString('base64');
    return out;
  }

  static fromSnapshot(snapshot) {
    const fs = new MemoryFS();
    for (const [path, base64] of Object.entries(snapshot)) fs.writeFile(path, Buffer.from(base64, 'base64'));
    return fs;
  }

  clone() {
    const copy = new MemoryFS();
    copy.directories = new Set(this.directories);
    copy.files = new Map([...this.files.entries()].map(([key, value]) => [key, Buffer.from(value)]));
    copy.modes = new Map(this.modes);
    copy.mtimes = new Map(this.mtimes);
    copy.inodes = new Map(this.inodes);
    return copy;
  }
}

export function createNodeFSAdapter(nodeFs, nodePath) {
  if (!nodeFs || typeof nodeFs.readFileSync !== 'function') throw new TypeError('createNodeFSAdapter requires an injected node:fs module');
  const joinNative = (...parts) => (nodePath ? nodePath.join(...parts) : joinPath(...parts));
  return {
    exists: (path) => nodeFs.existsSync(path),
    isFile: (path) => nodeFs.existsSync(path) && nodeFs.statSync(path).isFile(),
    isDirectory: (path) => nodeFs.existsSync(path) && nodeFs.statSync(path).isDirectory(),
    mkdirp: (path) => nodeFs.mkdirSync(path, { recursive: true }),
    writeFile: (path, content, options = {}) => {
      nodeFs.mkdirSync(dirname(path), { recursive: true });
      nodeFs.writeFileSync(path, toBuffer(content));
      if (options.mode !== undefined && nodeFs.chmodSync) nodeFs.chmodSync(path, options.mode & 0o777);
    },
    appendFile: (path, content) => nodeFs.appendFileSync(path, toBuffer(content)),
    readFile: (path) => nodeFs.readFileSync(path),
    readText: (path, encoding = 'utf8') => nodeFs.readFileSync(path, encoding),
    readdir: (path) => nodeFs.readdirSync(path).sort(),
    stat: (path) => {
      const stat = nodeFs.statSync(path);
      return {
        path,
        size: stat.size,
        mode: stat.mode,
        mtimeMs: stat.mtimeMs,
        ctimeMs: stat.ctimeMs,
        ino: stat.ino,
        dev: stat.dev,
        uid: stat.uid,
        gid: stat.gid,
        isFile: () => stat.isFile(),
        isDirectory: () => stat.isDirectory(),
        isSymbolicLink: () => stat.isSymbolicLink(),
      };
    },
    chmod: (path, mode) => nodeFs.chmodSync(path, mode & 0o777),
    unlink: (path) => nodeFs.unlinkSync(path),
    rm: (path, options = {}) => nodeFs.rmSync(path, { recursive: Boolean(options.recursive), force: Boolean(options.force) }),
    rename: (from, to) => nodeFs.renameSync(from, to),
    copyFile: (from, to) => nodeFs.copyFileSync(from, to),
    walk(root = '.') {
      const results = [];
      const visit = (dir) => {
        for (const name of this.readdir(dir)) {
          const full = joinNative(dir, name);
          const stat = this.stat(full);
          results.push({ path: full, name, isDirectory: stat.isDirectory(), isFile: stat.isFile(), size: stat.size, mode: stat.mode });
          if (stat.isDirectory()) visit(full);
        }
      };
      visit(root);
      return results;
    },
    listFiles(root = '.') {
      return this.walk(root).filter((entry) => entry.isFile).map((entry) => entry.path);
    },
  };
}

export function ensureDirectory(fs, path) {
  if (!fs.exists(path)) fs.mkdirp(path);
  else if (!fs.isDirectory(path)) throw new Error(`not a directory: ${path}`);
  return path;
}

export function readTextIfExists(fs, path) {
  return fs.exists(path) && fs.isFile(path) ? fs.readText(path) : null;
}

export function writeText(fs, path, text) {
  fs.writeFile(path, Buffer.from(text, 'utf8'));
}
