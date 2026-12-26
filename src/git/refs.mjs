import { ZERO_OID, assertOid, isOid } from './hash.mjs';
import { dirname, joinPath } from './fs.mjs';
import { formatIdent } from './objects.mjs';

export function validateRefName(name) {
  if (typeof name !== 'string' || name.length === 0) throw new TypeError('ref name must be non-empty');
  if (name === 'HEAD') return name;
  if (!name.startsWith('refs/')) throw new TypeError(`ref must start with refs/: ${name}`);
  if (name.endsWith('/') || name.endsWith('.lock') || name.includes('..') || name.includes('//')) throw new TypeError(`invalid ref name: ${name}`);
  if (/[\s~^:?*[\\\x00-\x1f\x7f]/.test(name)) throw new TypeError(`invalid ref name: ${name}`);
  for (const component of name.split('/')) {
    if (component === '' || component.startsWith('.') || component.endsWith('.lock')) throw new TypeError(`invalid ref component: ${component}`);
  }
  if (name.includes('@{') || name === '@') throw new TypeError(`invalid ref name: ${name}`);
  return name;
}

export function validateBranchName(name) {
  if (typeof name !== 'string' || name.length === 0) throw new TypeError('branch name must be non-empty');
  if (name.startsWith('-')) throw new TypeError(`invalid branch name: ${name}`);
  validateRefName(`refs/heads/${name}`);
  return name;
}

export function branchRef(name) {
  return `refs/heads/${validateBranchName(name)}`;
}

export function tagRef(name) {
  if (!name || /[\s~^:?*[\\]/.test(name)) throw new TypeError(`invalid tag name: ${name}`);
  return validateRefName(`refs/tags/${name}`);
}

export function remoteRef(remote, branch) {
  return validateRefName(`refs/remotes/${remote}/${branch}`);
}

export function shortRefName(ref) {
  if (ref.startsWith('refs/heads/')) return ref.slice('refs/heads/'.length);
  if (ref.startsWith('refs/tags/')) return ref.slice('refs/tags/'.length);
  if (ref.startsWith('refs/remotes/')) return ref.slice('refs/remotes/'.length);
  return ref;
}

export class RefStore {
  constructor(fs, gitDir) {
    this.fs = fs;
    this.gitDir = gitDir;
  }

  init(defaultBranch = 'main') {
    this.fs.mkdirp(joinPath(this.gitDir, 'refs', 'heads'));
    this.fs.mkdirp(joinPath(this.gitDir, 'refs', 'tags'));
    this.fs.mkdirp(joinPath(this.gitDir, 'logs', 'refs', 'heads'));
    if (!this.fs.exists(joinPath(this.gitDir, 'HEAD'))) this.setHeadSymbolic(branchRef(defaultBranch));
    return this;
  }

  refPath(ref) {
    if (ref === 'HEAD') return joinPath(this.gitDir, 'HEAD');
    validateRefName(ref);
    return joinPath(this.gitDir, ref);
  }

  reflogPath(ref) {
    if (ref === 'HEAD') return joinPath(this.gitDir, 'logs', 'HEAD');
    validateRefName(ref);
    return joinPath(this.gitDir, 'logs', ref);
  }

  readRawRef(ref) {
    const path = this.refPath(ref);
    if (!this.fs.exists(path)) return null;
    return this.fs.readText(path).trim();
  }

  isSymbolic(ref) {
    const raw = this.readRawRef(ref);
    return raw !== null && raw.startsWith('ref: ');
  }

  readSymbolic(ref) {
    const raw = this.readRawRef(ref);
    if (raw === null || !raw.startsWith('ref: ')) return null;
    return validateRefName(raw.slice(5).trim());
  }

  setHeadSymbolic(ref) {
    validateRefName(ref);
    this.fs.writeFile(joinPath(this.gitDir, 'HEAD'), `ref: ${ref}\n`);
  }

  setHeadDetached(oid) {
    assertOid(oid);
    this.fs.writeFile(joinPath(this.gitDir, 'HEAD'), `${oid}\n`);
  }

  headRef() {
    return this.readSymbolic('HEAD');
  }

  currentBranch() {
    const ref = this.headRef();
    if (!ref || !ref.startsWith('refs/heads/')) return null;
    return ref.slice('refs/heads/'.length);
  }

  isDetached() {
    const raw = this.readRawRef('HEAD');
    return raw !== null && isOid(raw);
  }

  readPackedRefs() {
    const path = joinPath(this.gitDir, 'packed-refs');
    const refs = new Map();
    const peeled = new Map();
    if (!this.fs.exists(path)) return { refs, peeled };
    let lastRef = null;
    for (const line of this.fs.readText(path).split('\n')) {
      const trimmed = line.trim();
      if (trimmed === '' || trimmed.startsWith('#')) continue;
      if (trimmed.startsWith('^')) {
        const oid = trimmed.slice(1);
        if (lastRef && isOid(oid)) peeled.set(lastRef, oid);
        continue;
      }
      const match = /^([0-9a-f]{40}) (.+)$/.exec(trimmed);
      if (!match) throw new Error(`invalid packed-refs line: ${line}`);
      validateRefName(match[2]);
      refs.set(match[2], match[1]);
      lastRef = match[2];
    }
    return { refs, peeled };
  }

  resolve(ref, options = {}) {
    const maxDepth = options.maxDepth ?? 10;
    let current = ref;
    for (let depth = 0; depth <= maxDepth; depth += 1) {
      const raw = this.readRawRef(current);
      if (raw === null) {
        if (current === 'HEAD') return null;
        const packed = this.readPackedRefs().refs.get(current);
        return packed ?? null;
      }
      if (raw.startsWith('ref: ')) {
        current = validateRefName(raw.slice(5).trim());
        continue;
      }
      if (isOid(raw)) return raw;
      throw new Error(`invalid ref contents for ${current}: ${raw}`);
    }
    throw new Error(`symbolic ref loop resolving ${ref}`);
  }

  resolveHead() {
    return this.resolve('HEAD');
  }

  exists(ref) {
    return this.resolve(ref) !== null || this.readRawRef(ref) !== null;
  }

  update(ref, oid, options = {}) {
    validateRefName(ref);
    assertOid(oid);
    const oldOid = this.resolve(ref) ?? ZERO_OID;
    if (options.expectedOld !== undefined && oldOid !== options.expectedOld) {
      throw new Error(`ref ${ref} changed: expected ${options.expectedOld}, found ${oldOid}`);
    }
    const path = this.refPath(ref);
    this.fs.mkdirp(dirname(path));
    const temporary = `${path}.lock`;
    this.fs.writeFile(temporary, `${oid}\n`);
    this.fs.rename(temporary, path);
    if (options.reflog !== false && options.ident) {
      this.appendReflog(ref, oldOid, oid, options.ident, options.message ?? '');
      if (this.headRef() === ref) this.appendReflog('HEAD', oldOid, oid, options.ident, options.message ?? '');
    }
    return { ref, oldOid, newOid: oid };
  }

  updateHead(oid, options = {}) {
    const ref = this.headRef();
    if (ref) return this.update(ref, oid, options);
    const oldOid = this.resolveHead() ?? ZERO_OID;
    this.setHeadDetached(oid);
    if (options.ident) this.appendReflog('HEAD', oldOid, oid, options.ident, options.message ?? '');
    return { ref: 'HEAD', oldOid, newOid: oid };
  }

  delete(ref, options = {}) {
    validateRefName(ref);
    if (this.headRef() === ref && !options.force) throw new Error(`cannot delete current branch ref ${ref}`);
    const path = this.refPath(ref);
    let deleted = false;
    if (this.fs.exists(path)) {
      this.fs.unlink(path);
      deleted = true;
    }
    const packed = this.readPackedRefs();
    if (packed.refs.has(ref)) {
      packed.refs.delete(ref);
      packed.peeled.delete(ref);
      this.writePackedRefs(packed.refs, packed.peeled);
      deleted = true;
    }
    const reflog = this.reflogPath(ref);
    if (this.fs.exists(reflog)) this.fs.unlink(reflog);
    return deleted;
  }

  list(prefix = 'refs/') {
    const results = new Map();
    for (const [ref, oid] of this.readPackedRefs().refs) {
      if (ref.startsWith(prefix)) results.set(ref, oid);
    }
    const base = joinPath(this.gitDir, 'refs');
    if (this.fs.exists(base)) {
      for (const entry of this.fs.walk(base)) {
        if (!entry.isFile) continue;
        const relative = entry.path.slice(this.gitDir.length).replace(/^\//, '');
        if (relative.endsWith('.lock')) continue;
        if (!relative.startsWith(prefix)) continue;
        const oid = this.resolve(relative);
        if (oid) results.set(relative, oid);
      }
    }
    return [...results.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([ref, oid]) => ({ ref, oid, short: shortRefName(ref) }));
  }

  listBranches() {
    return this.list('refs/heads/').map((entry) => ({ name: entry.short, ref: entry.ref, oid: entry.oid, current: this.headRef() === entry.ref }));
  }

  listTags() {
    return this.list('refs/tags/').map((entry) => ({ name: entry.short, ref: entry.ref, oid: entry.oid }));
  }

  writePackedRefs(refs, peeled = new Map()) {
    const lines = ['# pack-refs with: peeled fully-peeled sorted'];
    for (const [ref, oid] of [...refs.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
      lines.push(`${oid} ${ref}`);
      if (peeled.has(ref)) lines.push(`^${peeled.get(ref)}`);
    }
    this.fs.writeFile(joinPath(this.gitDir, 'packed-refs'), `${lines.join('\n')}\n`);
  }

  packRefs(options = {}) {
    const refs = new Map();
    const peeled = new Map();
    for (const entry of this.list('refs/')) {
      refs.set(entry.ref, entry.oid);
      if (options.peel) {
        const peeledOid = options.peel(entry.oid);
        if (peeledOid && peeledOid !== entry.oid) peeled.set(entry.ref, peeledOid);
      }
    }
    this.writePackedRefs(refs, peeled);
    if (options.prune !== false) {
      for (const entry of this.list('refs/')) {
        const path = this.refPath(entry.ref);
        if (this.fs.exists(path) && this.headRef() !== entry.ref) this.fs.unlink(path);
      }
    }
    return { count: refs.size, refs };
  }

  appendReflog(ref, oldOid, newOid, ident, message = '') {
    const path = this.reflogPath(ref);
    this.fs.mkdirp(dirname(path));
    const cleanMessage = String(message).replaceAll('\n', ' ').trim();
    const line = `${oldOid} ${newOid} ${formatIdent(ident)}${cleanMessage ? `\t${cleanMessage}` : ''}\n`;
    this.fs.appendFile(path, line);
  }

  readReflog(ref = 'HEAD') {
    const path = this.reflogPath(ref);
    if (!this.fs.exists(path)) return [];
    const entries = [];
    for (const line of this.fs.readText(path).split('\n')) {
      if (line.trim() === '') continue;
      const match = /^([0-9a-f]{40}) ([0-9a-f]{40}) (.*?) (\d+) ([+-]\d{4})(?:\t(.*))?$/.exec(line);
      if (!match) throw new Error(`invalid reflog line: ${line}`);
      const identMatch = /^(.*) <([^<>]*)>$/.exec(match[3]);
      entries.push({
        oldOid: match[1],
        newOid: match[2],
        ident: identMatch ? { name: identMatch[1], email: identMatch[2], timestamp: Number(match[4]), tz: match[5] } : null,
        message: match[6] ?? '',
      });
    }
    return entries;
  }

  lookupRef(name) {
    if (name === 'HEAD') return { ref: 'HEAD', oid: this.resolveHead() };
    const candidates = [name, `refs/${name}`, `refs/heads/${name}`, `refs/tags/${name}`, `refs/remotes/${name}`, `refs/remotes/${name}/HEAD`];
    for (const candidate of candidates) {
      try {
        validateRefName(candidate);
      } catch {
        continue;
      }
      const oid = this.resolve(candidate);
      if (oid) return { ref: candidate, oid };
    }
    return null;
  }
}
