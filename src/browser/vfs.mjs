// localStorage-backed virtual filesystem: a TempleOS-flavoured tree
// of directories and files persisted as one versioned, checksummed
// JSON document. Storage is an injected adapter (real localStorage
// in the browser, in-memory in Node), with quota accounting,
// migrations from older schema versions and corruption detection.

export const VFS_SCHEMA_VERSION = 3;
export const DEFAULT_STORAGE_KEY = 'templeos-paw.vfs';
export const DEFAULT_QUOTA_BYTES = 4 * 1024 * 1024;

export class VfsError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'VfsError';
    this.code = code;
  }
}

export function crc32(text) {
  let crc = 0xffffffff;
  for (let i = 0; i < text.length; i += 1) {
    crc ^= text.charCodeAt(i) & 0xff;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    const high = text.charCodeAt(i) >> 8;
    if (high !== 0) {
      crc ^= high;
      for (let bit = 0; bit < 8; bit += 1) {
        crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
      }
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function checksumHex(text) {
  return crc32(text).toString(16).padStart(8, '0');
}

export function byteLength(text) {
  let bytes = 0;
  for (const ch of String(text)) {
    const code = ch.codePointAt(0);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code < 0x10000) bytes += 3;
    else bytes += 4;
  }
  return bytes;
}

// Path handling: POSIX-ish, always absolute inside the VFS, '.' and
// '..' resolved lexically, duplicate slashes collapsed, backslashes
// treated as separators so Windows-flavoured input still works.
export function normalizePath(path, cwd = '/') {
  let raw = String(path ?? '').replace(/\\/g, '/');
  if (raw === '') raw = '.';
  const joined = raw.startsWith('/') ? raw : `${cwd.replace(/\/$/, '')}/${raw}`;
  const parts = [];
  for (const part of joined.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return `/${parts.join('/')}`;
}

export function parentPath(path) {
  const normalized = normalizePath(path);
  if (normalized === '/') return '/';
  const cut = normalized.lastIndexOf('/');
  return cut === 0 ? '/' : normalized.slice(0, cut);
}

export function baseName(path) {
  const normalized = normalizePath(path);
  if (normalized === '/') return '/';
  return normalized.slice(normalized.lastIndexOf('/') + 1);
}

export function joinPath(...parts) {
  return normalizePath(parts.join('/'));
}

export function extensionOf(path) {
  const name = baseName(path);
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase();
}

export function isValidName(name) {
  return typeof name === 'string'
    && name.length > 0
    && name.length <= 64
    && !/[\\/:*?"<>|\0]/.test(name)
    && name !== '.'
    && name !== '..';
}

// Glob matching for find(): '*' any run, '?' single char, '**' is
// treated like '*' within one path segment list the caller supplies.
export function globMatch(pattern, name) {
  const escaped = String(pattern)
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i').test(name);
}

export function createMemoryStorage() {
  const map = new Map();
  return {
    kind: 'memory',
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    keys() {
      return [...map.keys()];
    },
    clear() {
      map.clear();
    },
  };
}

export function createLocalStorageAdapter(storage, key = DEFAULT_STORAGE_KEY) {
  if (!storage || typeof storage.getItem !== 'function') {
    throw new TypeError('localStorage adapter needs a Storage-like object');
  }
  return {
    kind: 'localStorage',
    key,
    getItem(k) {
      try {
        return storage.getItem(k);
      } catch {
        return null;
      }
    },
    setItem(k, value) {
      storage.setItem(k, value);
    },
    removeItem(k) {
      try {
        storage.removeItem(k);
      } catch {
        // Storage may be unavailable (private mode); removal is
        // best-effort because the in-memory tree is authoritative.
      }
    },
  };
}

export function detectStorage() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      const probe = '__templeos_paw_probe__';
      globalThis.localStorage.setItem(probe, '1');
      globalThis.localStorage.removeItem(probe);
      return createLocalStorageAdapter(globalThis.localStorage);
    }
  } catch {
    // Fall through to memory storage.
  }
  return createMemoryStorage();
}

function makeDir(name, now) {
  return {
    type: 'dir', name, children: {},
    createdAt: now, modifiedAt: now,
  };
}

function makeFile(name, content, now) {
  return {
    type: 'file', name, content: String(content ?? ''),
    createdAt: now, modifiedAt: now,
  };
}

export function defaultTree(now = 0) {
  const root = makeDir('', now);
  const add = (parent, node) => {
    parent.children[node.name] = node;
    return node;
  };
  const home = add(root, makeDir('Home', now));
  add(home, makeFile('Welcome.TXT', [
    'Welcome to TempleOS-paw in your browser.',
    '',
    'This little computer lives in localStorage.',
    'Open Terminal and type HELP, or double-click',
    'an icon on the desktop.',
    '',
    'God said 640x480, 16 colours. We listened.',
  ].join('\n'), now));
  add(home, makeFile('Notes.TXT', 'sata andagi shopping list:\n- flour\n- sugar\n- eggs\n- clouds\n', now));
  const docs = add(root, makeDir('Doc', now));
  add(docs, makeFile('Keys.TXT', [
    'F1 help        Alt+Tab switch window',
    'Esc close menu Ctrl+S save in Notepad',
    'Drag title bars. Drag corners to resize.',
  ].join('\n'), now));
  const apps = add(root, makeDir('Apps', now));
  add(apps, makeFile('About.TXT', 'TempleOS-paw browser runtime.\nCanvas + WebAudio + localStorage VFS.\n', now));
  const tmp = add(root, makeDir('Tmp', now));
  add(tmp, makeFile('.keep', '', now));
  add(root, makeDir('System', now));
  return root;
}

// Schema migrations. v1 stored a flat { path: content } map, v2 a
// tree without timestamps, v3 (current) adds timestamps + checksum
// at the document level. Each step is a pure function so old saves
// from earlier runs keep loading.
export function migrateV1toV2(doc) {
  const root = makeDir('', 0);
  const files = doc.files || {};
  for (const [path, content] of Object.entries(files)) {
    const parts = normalizePath(path).split('/').filter(Boolean);
    let node = root;
    for (let i = 0; i < parts.length - 1; i += 1) {
      if (!node.children[parts[i]]) node.children[parts[i]] = makeDir(parts[i], 0);
      node = node.children[parts[i]];
    }
    const name = parts[parts.length - 1];
    if (name) node.children[name] = { type: 'file', name, content: String(content) };
  }
  return { version: 2, root };
}

export function migrateV2toV3(doc, now = 0) {
  const stamp = (node) => {
    node.createdAt = node.createdAt ?? now;
    node.modifiedAt = node.modifiedAt ?? now;
    if (node.type === 'dir') {
      node.children = node.children || {};
      for (const child of Object.values(node.children)) stamp(child);
    } else {
      node.content = String(node.content ?? '');
    }
    return node;
  };
  return { version: 3, root: stamp(doc.root || makeDir('', now)) };
}

export function migrateDocument(doc, now = 0) {
  if (!doc || typeof doc !== 'object') {
    throw new VfsError('corrupt', 'stored VFS document is not an object');
  }
  let current = doc;
  if (current.version === 1) current = migrateV1toV2(current);
  if (current.version === 2) current = migrateV2toV3(current, now);
  if (current.version !== VFS_SCHEMA_VERSION) {
    throw new VfsError('version', `unsupported VFS schema version ${doc.version}`);
  }
  if (!current.root || current.root.type !== 'dir') {
    throw new VfsError('corrupt', 'stored VFS document has no root directory');
  }
  return current;
}

export class VirtualFileSystem {
  constructor(options = {}) {
    this.storage = options.storage || detectStorage();
    this.key = options.key || DEFAULT_STORAGE_KEY;
    this.quotaBytes = options.quotaBytes ?? DEFAULT_QUOTA_BYTES;
    this.now = options.now || (() => Date.now());
    this.autoSave = options.autoSave !== false;
    this.cwd = '/Home';
    this.root = defaultTree(this.now());
    this.dirty = false;
    this.lastSaveError = null;
    this.listeners = new Set();
    if (options.load !== false) this.load();
  }

  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emitChange(kind, path) {
    for (const listener of this.listeners) listener({ kind, path, vfs: this });
  }

  // ---- persistence -------------------------------------------------

  serialize() {
    const payload = JSON.stringify({
      version: VFS_SCHEMA_VERSION,
      savedAt: this.now(),
      cwd: this.cwd,
      root: this.root,
    });
    return JSON.stringify({
      version: VFS_SCHEMA_VERSION,
      checksum: checksumHex(payload),
      payload,
    });
  }

  deserialize(text) {
    let outer;
    try {
      outer = JSON.parse(text);
    } catch {
      throw new VfsError('corrupt', 'stored VFS is not valid JSON');
    }
    if (outer && typeof outer.payload === 'string') {
      if (outer.checksum !== checksumHex(outer.payload)) {
        throw new VfsError('checksum', 'stored VFS checksum mismatch');
      }
      const inner = JSON.parse(outer.payload);
      const migrated = migrateDocument(inner, this.now());
      return { root: migrated.root, cwd: inner.cwd || '/Home' };
    }
    // Very old saves were the bare document with no checksum wrapper.
    const migrated = migrateDocument(outer, this.now());
    return { root: migrated.root, cwd: '/Home' };
  }

  load() {
    const raw = this.storage.getItem(this.key);
    if (raw === null || raw === undefined || raw === '') {
      this.dirty = true;
      if (this.autoSave) this.save();
      return { loaded: false, reason: 'empty' };
    }
    try {
      const { root, cwd } = this.deserialize(raw);
      this.root = root;
      this.cwd = this.isDirectory(cwd) ? cwd : '/';
      this.dirty = false;
      return { loaded: true };
    } catch (error) {
      // Keep a forensic copy of the corrupt blob, then boot fresh
      // instead of crashing the whole OS on one bad save.
      try {
        this.storage.setItem(`${this.key}.corrupt`, raw);
      } catch {
        // Quota may be why it corrupted; nothing more we can do.
      }
      this.root = defaultTree(this.now());
      this.cwd = '/Home';
      this.lastSaveError = error;
      if (this.autoSave) this.save();
      return { loaded: false, reason: error.code || 'corrupt', error };
    }
  }

  save() {
    const text = this.serialize();
    const bytes = byteLength(text);
    if (bytes > this.quotaBytes) {
      const error = new VfsError(
        'quota',
        `VFS document is ${bytes} bytes, quota is ${this.quotaBytes}`,
      );
      this.lastSaveError = error;
      throw error;
    }
    try {
      this.storage.setItem(this.key, text);
    } catch (cause) {
      const error = new VfsError('quota', `storage rejected VFS save: ${cause.message}`);
      this.lastSaveError = error;
      throw error;
    }
    this.dirty = false;
    this.lastSaveError = null;
    return bytes;
  }

  maybeSave() {
    this.dirty = true;
    if (!this.autoSave) return 0;
    return this.save();
  }

  usage() {
    let files = 0;
    let dirs = 0;
    let contentBytes = 0;
    const walk = (node) => {
      if (node.type === 'dir') {
        dirs += 1;
        for (const child of Object.values(node.children)) walk(child);
      } else {
        files += 1;
        contentBytes += byteLength(node.content);
      }
    };
    walk(this.root);
    const documentBytes = byteLength(this.serialize());
    return {
      files, dirs, contentBytes, documentBytes,
      quotaBytes: this.quotaBytes,
      freeBytes: Math.max(0, this.quotaBytes - documentBytes),
      percentUsed: this.quotaBytes === 0
        ? 100
        : Math.round((documentBytes / this.quotaBytes) * 1000) / 10,
    };
  }

  snapshot() {
    return this.serialize();
  }

  restore(text) {
    const { root, cwd } = this.deserialize(text);
    this.root = root;
    this.cwd = this.isDirectory(cwd) ? cwd : '/';
    this.maybeSave();
    this.emitChange('restore', '/');
  }

  reset() {
    this.root = defaultTree(this.now());
    this.cwd = '/Home';
    this.maybeSave();
    this.emitChange('reset', '/');
  }

  // ---- lookup ------------------------------------------------------

  resolve(path) {
    const normalized = normalizePath(path, this.cwd);
    if (normalized === '/') return { node: this.root, path: '/', parent: null };
    const parts = normalized.split('/').filter(Boolean);
    let node = this.root;
    let parent = null;
    for (const part of parts) {
      if (!node || node.type !== 'dir') return { node: null, path: normalized, parent };
      parent = node;
      node = node.children[part] || null;
    }
    return { node, path: normalized, parent };
  }

  exists(path) {
    return this.resolve(path).node !== null;
  }

  isDirectory(path) {
    const { node } = this.resolve(path);
    return node !== null && node.type === 'dir';
  }

  isFile(path) {
    const { node } = this.resolve(path);
    return node !== null && node.type === 'file';
  }

  stat(path) {
    const { node, path: normalized } = this.resolve(path);
    if (!node) return null;
    return {
      path: normalized,
      name: normalized === '/' ? '/' : node.name,
      type: node.type,
      size: node.type === 'file' ? byteLength(node.content) : 0,
      children: node.type === 'dir' ? Object.keys(node.children).length : 0,
      createdAt: node.createdAt ?? 0,
      modifiedAt: node.modifiedAt ?? 0,
      extension: extensionOf(normalized),
    };
  }

  list(path = this.cwd, options = {}) {
    const { node, path: normalized } = this.resolve(path);
    if (!node) throw new VfsError('enoent', `no such directory: ${normalized}`);
    if (node.type !== 'dir') throw new VfsError('enotdir', `not a directory: ${normalized}`);
    let entries = Object.values(node.children).map((child) => ({
      name: child.name,
      path: joinPath(normalized, child.name),
      type: child.type,
      size: child.type === 'file' ? byteLength(child.content) : 0,
      modifiedAt: child.modifiedAt ?? 0,
    }));
    if (!options.showHidden) {
      entries = entries.filter((entry) => !entry.name.startsWith('.'));
    }
    entries.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return entries;
  }

  // ---- mutation ----------------------------------------------------

  mkdir(path, options = {}) {
    const normalized = normalizePath(path, this.cwd);
    if (normalized === '/') return '/';
    const parts = normalized.split('/').filter(Boolean);
    let node = this.root;
    let walked = '';
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      if (!isValidName(part)) throw new VfsError('einval', `invalid name: ${part}`);
      walked += `/${part}`;
      const existing = node.children[part];
      if (existing) {
        if (existing.type !== 'dir') {
          throw new VfsError('enotdir', `${walked} is a file`);
        }
        node = existing;
      } else {
        if (i < parts.length - 1 && !options.recursive) {
          throw new VfsError('enoent', `parent does not exist: ${walked}`);
        }
        const created = makeDir(part, this.now());
        node.children[part] = created;
        node.modifiedAt = this.now();
        node = created;
      }
    }
    this.maybeSave();
    this.emitChange('mkdir', normalized);
    return normalized;
  }

  writeFile(path, content, options = {}) {
    const normalized = normalizePath(path, this.cwd);
    const name = baseName(normalized);
    if (!isValidName(name)) throw new VfsError('einval', `invalid file name: ${name}`);
    const parent = this.resolve(parentPath(normalized)).node;
    if (!parent) {
      if (!options.createParents) {
        throw new VfsError('enoent', `parent does not exist for ${normalized}`);
      }
      this.mkdir(parentPath(normalized), { recursive: true });
      return this.writeFile(normalized, content, options);
    }
    if (parent.type !== 'dir') throw new VfsError('enotdir', `parent of ${normalized} is a file`);
    const existing = parent.children[name];
    if (existing && existing.type === 'dir') {
      throw new VfsError('eisdir', `${normalized} is a directory`);
    }
    const text = String(content ?? '');
    if (options.append && existing) {
      existing.content += text;
      existing.modifiedAt = this.now();
    } else if (existing) {
      existing.content = text;
      existing.modifiedAt = this.now();
    } else {
      parent.children[name] = makeFile(name, text, this.now());
    }
    parent.modifiedAt = this.now();
    this.maybeSave();
    this.emitChange('write', normalized);
    return normalized;
  }

  appendFile(path, content) {
    return this.writeFile(path, content, { append: true });
  }

  readFile(path) {
    const { node, path: normalized } = this.resolve(path);
    if (!node) throw new VfsError('enoent', `no such file: ${normalized}`);
    if (node.type === 'dir') throw new VfsError('eisdir', `${normalized} is a directory`);
    return node.content;
  }

  readFileOr(path, fallback = '') {
    try {
      return this.readFile(path);
    } catch {
      return fallback;
    }
  }

  touch(path) {
    const { node, path: normalized } = this.resolve(path);
    if (node) {
      node.modifiedAt = this.now();
      this.maybeSave();
      return normalized;
    }
    return this.writeFile(normalized, '');
  }

  remove(path, options = {}) {
    const normalized = normalizePath(path, this.cwd);
    if (normalized === '/') throw new VfsError('eperm', 'cannot remove the root directory');
    const { node, parent } = this.resolve(normalized);
    if (!node) {
      if (options.force) return false;
      throw new VfsError('enoent', `no such path: ${normalized}`);
    }
    if (node.type === 'dir'
      && Object.keys(node.children).length > 0
      && !options.recursive) {
      throw new VfsError('enotempty', `directory not empty: ${normalized}`);
    }
    delete parent.children[node.name];
    parent.modifiedAt = this.now();
    if (this.cwd === normalized || this.cwd.startsWith(`${normalized}/`)) {
      this.cwd = parentPath(normalized);
    }
    this.maybeSave();
    this.emitChange('remove', normalized);
    return true;
  }

  rename(from, to) {
    const source = normalizePath(from, this.cwd);
    const target = normalizePath(to, this.cwd);
    if (source === '/') throw new VfsError('eperm', 'cannot rename the root directory');
    if (target.startsWith(`${source}/`)) {
      throw new VfsError('einval', 'cannot move a directory into itself');
    }
    const { node, parent } = this.resolve(source);
    if (!node) throw new VfsError('enoent', `no such path: ${source}`);
    const targetParent = this.resolve(parentPath(target)).node;
    if (!targetParent || targetParent.type !== 'dir') {
      throw new VfsError('enoent', `target parent does not exist: ${parentPath(target)}`);
    }
    const targetName = baseName(target);
    if (!isValidName(targetName)) throw new VfsError('einval', `invalid name: ${targetName}`);
    if (targetParent.children[targetName]) {
      throw new VfsError('eexist', `target already exists: ${target}`);
    }
    delete parent.children[node.name];
    node.name = targetName;
    node.modifiedAt = this.now();
    targetParent.children[targetName] = node;
    if (this.cwd === source || this.cwd.startsWith(`${source}/`)) {
      this.cwd = target + this.cwd.slice(source.length);
    }
    this.maybeSave();
    this.emitChange('rename', target);
    return target;
  }

  copy(from, to) {
    const source = normalizePath(from, this.cwd);
    const target = normalizePath(to, this.cwd);
    const { node } = this.resolve(source);
    if (!node) throw new VfsError('enoent', `no such path: ${source}`);
    const clone = JSON.parse(JSON.stringify(node));
    clone.name = baseName(target);
    clone.modifiedAt = this.now();
    const targetParent = this.resolve(parentPath(target)).node;
    if (!targetParent || targetParent.type !== 'dir') {
      throw new VfsError('enoent', `target parent does not exist: ${parentPath(target)}`);
    }
    if (targetParent.children[clone.name]) {
      throw new VfsError('eexist', `target already exists: ${target}`);
    }
    targetParent.children[clone.name] = clone;
    this.maybeSave();
    this.emitChange('copy', target);
    return target;
  }

  chdir(path) {
    const normalized = normalizePath(path, this.cwd);
    if (!this.isDirectory(normalized)) {
      throw new VfsError('enotdir', `not a directory: ${normalized}`);
    }
    this.cwd = normalized;
    this.dirty = true;
    return this.cwd;
  }

  // ---- search & reporting ------------------------------------------

  walk(startPath = '/', visitor) {
    const start = this.resolve(startPath);
    if (!start.node) throw new VfsError('enoent', `no such path: ${startPath}`);
    const recurse = (node, path, depth) => {
      const keepGoing = visitor({
        path, name: node.name, type: node.type, depth,
        size: node.type === 'file' ? byteLength(node.content) : 0,
      });
      if (keepGoing === false) return;
      if (node.type === 'dir') {
        const children = Object.values(node.children)
          .sort((a, b) => a.name.localeCompare(b.name));
        for (const child of children) {
          recurse(child, joinPath(path, child.name), depth + 1);
        }
      }
    };
    recurse(start.node, start.path, 0);
  }

  find(pattern, startPath = '/') {
    const matches = [];
    this.walk(startPath, (entry) => {
      if (globMatch(pattern, entry.name)) matches.push(entry);
    });
    return matches;
  }

  grep(needle, startPath = '/', options = {}) {
    const results = [];
    const wanted = options.caseSensitive ? String(needle) : String(needle).toLowerCase();
    this.walk(startPath, (entry) => {
      if (entry.type !== 'file') return;
      const content = this.readFile(entry.path);
      const lines = content.split('\n');
      lines.forEach((line, index) => {
        const haystack = options.caseSensitive ? line : line.toLowerCase();
        if (haystack.includes(wanted)) {
          results.push({ path: entry.path, line: index + 1, text: line });
        }
      });
    });
    return results;
  }

  tree(startPath = '/', maxDepth = 8) {
    const lines = [];
    this.walk(startPath, (entry) => {
      if (entry.depth > maxDepth) return false;
      const indent = '  '.repeat(entry.depth);
      const label = entry.depth === 0 ? entry.path : entry.name;
      const suffix = entry.type === 'dir' ? '/' : ` (${entry.size}b)`;
      lines.push(`${indent}${label}${suffix}`);
      return true;
    });
    return lines.join('\n');
  }

  // Run several mutations and persist once at the end; on error the
  // in-memory tree rolls back to the pre-transaction snapshot.
  transaction(fn) {
    const backup = JSON.stringify(this.root);
    const backupCwd = this.cwd;
    const wasAutoSave = this.autoSave;
    this.autoSave = false;
    try {
      const result = fn(this);
      this.autoSave = wasAutoSave;
      this.maybeSave();
      return result;
    } catch (error) {
      this.root = JSON.parse(backup);
      this.cwd = backupCwd;
      this.autoSave = wasAutoSave;
      throw error;
    }
  }
}
