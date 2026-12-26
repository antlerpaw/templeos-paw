// In-memory virtual filesystem with a write-ahead journal.
// Every mutation is first described as a redo record in the journal, then
// applied, then marked committed. Recovery replays committed records whose
// checksum verifies and discards torn/uncommitted tails — the same contract
// a real WAL gives, small enough to test exhaustively.
import { kerr, assertInteger } from "./errors.mjs";
import { checksum, verifyChecksum, bytesToBase64, base64ToBytes, toBytes, bytesToString } from "./checksum.mjs";
import { parseMode } from "./permissions.mjs";
export const NODE_TYPES = Object.freeze(["file", "dir", "symlink"]);
const MAX_NAME = 255;
const MAX_PATH = 4096;
const MAX_SYMLINK_HOPS = 40;
export function normalizePath(path, cwd = "/") {
  if (typeof path !== "string" || path.length === 0) throw kerr("EINVAL", "path must be a non-empty string");
  if (path.includes("\0")) throw kerr("EINVAL", "path contains NUL");
  if (path.length > MAX_PATH) throw kerr("ENAMETOOLONG", path.slice(0, 64));
  const absolute = path.startsWith("/") ? path : `${cwd.replace(/\/$/, "")}/${path}`;
  const parts = [];
  for (const part of absolute.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") { parts.pop(); continue; }
    if (part.length > MAX_NAME) throw kerr("ENAMETOOLONG", part.slice(0, 64));
    parts.push(part);
  }
  return `/${parts.join("/")}`;
}
export function dirname(path) {
  const p = normalizePath(path);
  const idx = p.lastIndexOf("/");
  return idx === 0 ? "/" : p.slice(0, idx);
}
export function basename(path) {
  const p = normalizePath(path);
  return p === "/" ? "/" : p.slice(p.lastIndexOf("/") + 1);
}
export function joinPath(...parts) {
  return normalizePath(parts.filter(Boolean).join("/"));
}
function globToRegExp(pattern) {
  let re = "^";
  for (const ch of pattern) {
    if (ch === "*") re += "[^/]*";
    else if (ch === "?") re += "[^/]";
    else re += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`${re}$`);
}
export class VFS {
  constructor(opts = {}) {
    this.quotaBytes = opts.quotaBytes ?? 64 * 1024 * 1024;
    this.quotaInodes = opts.quotaInodes ?? 65536;
    this.readOnly = Boolean(opts.readOnly);
    this.permissions = opts.permissions ?? null; // PermissionManager or null
    this.clock = 0; // logical clock: deterministic timestamps
    this.nextInode = 1;
    this.journal = [];
    this.journalSeq = 0;
    this.checkpointSeq = 0;
    this.crashed = false;
    this.openHandles = new Map();
    this._baseState = null; // tree as of last checkpoint, for WAL recovery
    this.nextHandle = 3;
    this.root = this._makeNode("dir", "/", { mode: 0o755, ownerUid: 0, groupGid: 0 });
    this._usedBytes = 0;
    this._inodeCount = 1;
  }
  _now() { return ++this.clock; }
  _makeNode(type, name, opts = {}) {
    const now = this._now();
    return {
      inode: this.nextInode++, type, name,
      mode: parseMode(opts.mode ?? (type === "dir" ? 0o755 : type === "symlink" ? 0o777 : 0o644)),
      ownerUid: opts.ownerUid ?? 0, groupGid: opts.groupGid ?? 0,
      acl: opts.acl ?? [],
      data: type === "file" ? new Uint8Array(0) : null,
      children: type === "dir" ? new Map() : null,
      target: type === "symlink" ? opts.target : null,
      createdAt: now, modifiedAt: now, accessedAt: now,
      linkCount: type === "dir" ? 2 : 1,
      xattrs: new Map(),
    };
  }
  // --- journal -------------------------------------------------------------
  _journalRecord(op, payload) {
    const record = { seq: ++this.journalSeq, op, payload, committed: false, tick: this.clock };
    record.checksum = checksum(JSON.stringify({ seq: record.seq, op, payload }));
    this.journal.push(record);
    return record;
  }
  _commit(record) { record.committed = true; }
  // Run a mutation under WAL discipline. `apply` performs the in-memory
  // change; if it throws, the record stays uncommitted and recovery will
  // discard it, which is exactly the crash semantics we want to model.
  _mutate(op, payload, apply) {
    if (this.crashed) throw kerr("EIO", "filesystem crashed; run recover()");
    if (this.readOnly) throw kerr("EROFS", op);
    const record = this._journalRecord(op, payload);
    const result = apply();
    this._commit(record);
    return result;
  }
  _captureBase() {
    return { root: this._serializeNode(this.root), nextInode: this.nextInode, clock: this.clock };
  }
  checkpointState() { return this._baseState ? structuredClone(this._baseState) : null; }
  checkpoint() {
    this._baseState = this._captureBase();
    const dropped = this.journal.filter((r) => r.committed).length;
    this.checkpointSeq = this.journalSeq;
    this.journal = this.journal.filter((r) => !r.committed);
    return { dropped, checkpointSeq: this.checkpointSeq, remaining: this.journal.length };
  }
  journalStats() {
    return {
      records: this.journal.length,
      committed: this.journal.filter((r) => r.committed).length,
      uncommitted: this.journal.filter((r) => !r.committed).length,
      lastSeq: this.journalSeq, checkpointSeq: this.checkpointSeq,
    };
  }
  simulateCrash({ tearLastRecord = false } = {}) {
    this.crashed = true;
    if (tearLastRecord && this.journal.length > 0) {
      const last = this.journal[this.journal.length - 1];
      last.payload = { ...last.payload, torn: true }; // checksum now invalid
    }
    return { crashed: true, journal: this.journalStats() };
  }
  // Rebuild a fresh VFS by replaying committed, checksum-valid records from
  // a journal captured before the crash. Uncommitted or torn records and
  // everything after the first torn record are discarded.
  static recover(journal, opts = {}) {
    if (!Array.isArray(journal)) throw kerr("EINVAL", "journal must be an array");
    const vfs = new VFS(opts);
    if (opts.baseState) {
      // Start from the checkpointed tree; the journal only carries the
      // mutations that happened after that checkpoint.
      const restored = VFS.deserialize({
        version: 1, quotaBytes: vfs.quotaBytes, quotaInodes: vfs.quotaInodes,
        readOnly: false, clock: opts.baseState.clock, nextInode: opts.baseState.nextInode,
        journalSeq: 0, checkpointSeq: 0, journal: [], root: opts.baseState.root,
      }, { permissions: opts.permissions ?? null });
      vfs.root = restored.root;
      vfs.clock = restored.clock;
      vfs.nextInode = restored.nextInode;
      vfs._usedBytes = restored._usedBytes;
      vfs._inodeCount = restored._inodeCount;
      vfs._baseState = structuredClone(opts.baseState);
    }
    let replayed = 0, discarded = 0, torn = false;
    for (const record of journal) {
      if (torn) { discarded++; continue; }
      const valid = record && verifyChecksum(
        JSON.stringify({ seq: record.seq, op: record.op, payload: record.payload }), record.checksum);
      if (!valid) { torn = true; discarded++; continue; }
      if (!record.committed) { discarded++; continue; }
      try {
        vfs._replay(record.op, record.payload);
        replayed++;
      } catch {
        discarded++; // e.g. replaying a write whose parent was discarded
      }
    }
    vfs.journalSeq = journal.reduce((m, r) => Math.max(m, r?.seq ?? 0), 0);
    return { vfs, replayed, discarded, torn };
  }
  _replay(op, p) {
    switch (op) {
      case "mkdir": this.mkdir(p.path, p.opts ?? {}, { replay: true }); break;
      case "rmdir": this.rmdir(p.path, { replay: true }); break;
      case "writeFile": this.writeFile(p.path, base64ToBytes(p.dataB64), p.opts ?? {}, { replay: true }); break;
      case "appendFile": this.appendFile(p.path, base64ToBytes(p.dataB64), { replay: true }); break;
      case "unlink": this.unlink(p.path, { replay: true }); break;
      case "rename": this.rename(p.from, p.to, { replay: true }); break;
      case "symlink": this.symlink(p.target, p.path, { replay: true }); break;
      case "chmod": this.chmod(p.path, p.mode, { replay: true }); break;
      case "chown": this.chown(p.path, p.ownerUid, p.groupGid, { replay: true }); break;
      case "truncate": this.truncate(p.path, p.size, { replay: true }); break;
      case "setxattr": this.setxattr(p.path, p.key, p.value, { replay: true }); break;
      default: throw kerr("EINVAL", `unknown journal op ${op}`);
    }
  }
  // --- path resolution -----------------------------------------------------
  _check(user, node, action, path) {
    if (user === undefined || user === null || !this.permissions) return;
    this.permissions.requireAccess(user, node, action, path);
  }
  _resolve(path, { followFinal = true, cwd = "/" } = {}) {
    const normalized = normalizePath(path, cwd);
    if (normalized === "/") return { node: this.root, path: "/", parent: null, name: "/" };
    const parts = normalized.slice(1).split("/");
    let node = this.root;
    let parent = null;
    let current = "";
    for (let i = 0; i < parts.length; i++) {
      if (node.type === "symlink") {
        // Intermediate symlink: restart resolution with target spliced in.
        const rest = parts.slice(i).join("/");
        const targetPath = node.target.startsWith("/")
          ? normalizePath(`${node.target}/${rest}`)
          : normalizePath(`${dirname(current || "/")}/${node.target}/${rest}`);
        return this._resolveWithHops(targetPath, followFinal, 1);
      }
      if (node.type !== "dir") throw kerr("ENOTDIR", current || "/");
      parent = node;
      const child = node.children.get(parts[i]);
      if (!child) throw kerr("ENOENT", normalized);
      node = child;
      current = `${current}/${parts[i]}`;
    }
    if (node.type === "symlink" && followFinal) {
      const targetPath = node.target.startsWith("/")
        ? normalizePath(node.target)
        : normalizePath(`${dirname(normalized)}/${node.target}`);
      return this._resolveWithHops(targetPath, followFinal, 1);
    }
    return { node, path: normalized, parent, name: parts[parts.length - 1] };
  }
  _resolveWithHops(path, followFinal, hops) {
    if (hops > MAX_SYMLINK_HOPS) throw kerr("ELOOP", path);
    try {
      const r = this._resolve(path, { followFinal });
      return r;
    } catch (e) {
      if (e.code === "ELOOP") throw e;
      throw e;
    }
  }
  // Resolve with explicit hop counting by iterative symlink expansion; the
  // recursive helper above handles the common case, this guards loops that
  // bounce between two links (a -> b -> a) via the hop budget in _resolve
  // callers that pass through stat/readFile.
  _resolveGuarded(path, opts = {}) {
    let current = normalizePath(path, opts.cwd ?? "/");
    for (let hop = 0; hop <= MAX_SYMLINK_HOPS; hop++) {
      const r = this._resolve(current, { followFinal: false, cwd: "/" });
      if (r.node.type !== "symlink" || opts.followFinal === false) return r;
      current = r.node.target.startsWith("/")
        ? normalizePath(r.node.target)
        : normalizePath(`${dirname(r.path)}/${r.node.target}`);
    }
    throw kerr("ELOOP", path);
  }
  _parentOf(path, cwd = "/") {
    const normalized = normalizePath(path, cwd);
    if (normalized === "/") throw kerr("EINVAL", "root has no parent");
    const parentPath = dirname(normalized);
    const { node: parent } = this._resolveGuarded(parentPath);
    if (parent.type !== "dir") throw kerr("ENOTDIR", parentPath);
    return { parent, name: basename(normalized), path: normalized, parentPath };
  }
  exists(path, cwd = "/") {
    try { this._resolveGuarded(path, { cwd }); return true; }
    catch (e) { if (e.code === "ENOENT" || e.code === "ENOTDIR") return false; throw e; }
  }
  lexists(path, cwd = "/") {
    try { this._resolve(path, { followFinal: false, cwd }); return true; }
    catch (e) { if (e.code === "ENOENT" || e.code === "ENOTDIR") return false; throw e; }
  }
  // --- metadata ------------------------------------------------------------
  _statView(node, path) {
    return {
      path, inode: node.inode, type: node.type, mode: node.mode,
      ownerUid: node.ownerUid, groupGid: node.groupGid,
      size: node.type === "file" ? node.data.length
        : node.type === "symlink" ? node.target.length
        : node.children.size * 64,
      linkCount: node.linkCount,
      createdAt: node.createdAt, modifiedAt: node.modifiedAt, accessedAt: node.accessedAt,
      target: node.type === "symlink" ? node.target : undefined,
      acl: structuredClone(node.acl),
    };
  }
  stat(path, { cwd = "/", user = undefined } = {}) {
    const r = this._resolveGuarded(path, { cwd });
    this._check(user, r.node, "read", r.path);
    return this._statView(r.node, r.path);
  }
  lstat(path, { cwd = "/" } = {}) {
    const r = this._resolve(path, { followFinal: false, cwd });
    return this._statView(r.node, r.path);
  }
  isDirectory(path, cwd = "/") { return this.stat(path, { cwd }).type === "dir"; }
  isFile(path, cwd = "/") { return this.stat(path, { cwd }).type === "file"; }
  readdir(path = "/", { cwd = "/", user = undefined, withTypes = false } = {}) {
    const r = this._resolveGuarded(path, { cwd });
    if (r.node.type !== "dir") throw kerr("ENOTDIR", r.path);
    this._check(user, r.node, "read", r.path);
    r.node.accessedAt = this._now();
    const names = [...r.node.children.keys()].sort();
    if (!withTypes) return names;
    return names.map((name) => ({ name, type: r.node.children.get(name).type, inode: r.node.children.get(name).inode }));
  }
  // --- creation / mutation ---------------------------------------------------
  _accountCreate(node) {
    if (this._inodeCount + 1 > this.quotaInodes) throw kerr("EDQUOT", "inode quota exceeded");
    this._inodeCount++;
  }
  _accountBytes(delta) {
    if (this._usedBytes + delta > this.quotaBytes) throw kerr("ENOSPC", `quota ${this.quotaBytes} bytes exceeded`);
    this._usedBytes += delta;
  }
  mkdir(path, opts = {}, internal = {}) {
    const { parent, name, path: normalized } = this._parentOf(path, opts.cwd ?? "/");
    this._check(opts.user, parent, "write", dirname(normalized));
    if (parent.children.has(name)) throw kerr("EEXIST", normalized);
    const doIt = () => {
      const node = this._makeNode("dir", name, opts);
      this._accountCreate(node);
      parent.children.set(name, node);
      parent.modifiedAt = this._now();
      return this._statView(node, normalized);
    };
    if (internal.replay) return doIt();
    return this._mutate("mkdir", { path: normalized, opts: { mode: opts.mode, ownerUid: opts.ownerUid, groupGid: opts.groupGid } }, doIt);
  }
  mkdirp(path, opts = {}) {
    const normalized = normalizePath(path, opts.cwd ?? "/");
    if (normalized === "/") return this.stat("/");
    let current = "";
    for (const part of normalized.slice(1).split("/")) {
      current = `${current}/${part}`;
      if (!this.lexists(current)) this.mkdir(current, opts);
      else if (!this.isDirectory(current)) throw kerr("ENOTDIR", current);
    }
    return this.stat(normalized);
  }
  writeFile(path, data, opts = {}, internal = {}) {
    const bytes = toBytes(data);
    const normalized = normalizePath(path, opts.cwd ?? "/");
    const doIt = () => {
      let node;
      if (this.lexists(normalized)) {
        const r = this._resolveGuarded(normalized);
        node = r.node;
        if (node.type === "dir") throw kerr("EISDIR", normalized);
        if (node.type !== "file") throw kerr("EINVAL", `cannot write ${node.type}`);
        this._check(opts.user, node, "write", normalized);
        this._accountBytes(bytes.length - node.data.length);
        node.data = Uint8Array.from(bytes);
      } else {
        const { parent, name } = this._parentOf(normalized);
        this._check(opts.user, parent, "write", dirname(normalized));
        this._accountBytes(bytes.length);
        node = this._makeNode("file", name, opts);
        this._accountCreate(node);
        node.data = Uint8Array.from(bytes);
        parent.children.set(name, node);
        parent.modifiedAt = this._now();
      }
      node.modifiedAt = this._now();
      return { path: normalized, bytesWritten: bytes.length, inode: node.inode };
    };
    if (internal.replay) return doIt();
    return this._mutate("writeFile",
      { path: normalized, dataB64: bytesToBase64(bytes), opts: { mode: opts.mode, ownerUid: opts.ownerUid, groupGid: opts.groupGid } }, doIt);
  }
  appendFile(path, data, opts = {}, internal = {}) {
    const bytes = toBytes(data);
    const normalized = normalizePath(path, opts.cwd ?? "/");
    if (!this.exists(normalized)) return this.writeFile(normalized, bytes, opts, internal);
    const doIt = () => {
      const { node } = this._resolveGuarded(normalized);
      if (node.type === "dir") throw kerr("EISDIR", normalized);
      this._check(opts.user, node, "write", normalized);
      this._accountBytes(bytes.length);
      const grown = new Uint8Array(node.data.length + bytes.length);
      grown.set(node.data, 0);
      grown.set(bytes, node.data.length);
      node.data = grown;
      node.modifiedAt = this._now();
      return { path: normalized, bytesWritten: bytes.length, size: node.data.length };
    };
    if (internal.replay) return doIt();
    return this._mutate("appendFile", { path: normalized, dataB64: bytesToBase64(bytes) }, doIt);
  }
  readFile(path, opts = {}) {
    const r = this._resolveGuarded(path, { cwd: opts.cwd ?? "/" });
    if (r.node.type === "dir") throw kerr("EISDIR", r.path);
    if (r.node.type !== "file") throw kerr("EINVAL", `cannot read ${r.node.type}`);
    this._check(opts.user, r.node, "read", r.path);
    r.node.accessedAt = this._now();
    const offset = opts.offset ?? 0;
    const length = opts.length ?? (r.node.data.length - offset);
    assertInteger(offset, "offset", { min: 0 });
    assertInteger(length, "length", { min: 0 });
    const slice = r.node.data.subarray(offset, offset + length);
    return opts.encoding === "utf8" ? bytesToString(slice) : Uint8Array.from(slice);
  }
  readText(path, opts = {}) { return this.readFile(path, { ...opts, encoding: "utf8" }); }
  truncate(path, size, opts = {}, internal = {}) {
    assertInteger(size, "size", { min: 0 });
    const normalized = normalizePath(path, opts.cwd ?? "/");
    const doIt = () => {
      const { node } = this._resolveGuarded(normalized);
      if (node.type !== "file") throw kerr("EINVAL", "truncate needs a file");
      this._check(opts.user, node, "write", normalized);
      this._accountBytes(size - node.data.length);
      const next = new Uint8Array(size);
      next.set(node.data.subarray(0, Math.min(size, node.data.length)), 0);
      node.data = next;
      node.modifiedAt = this._now();
      return { path: normalized, size };
    };
    if (internal.replay) return doIt();
    return this._mutate("truncate", { path: normalized, size }, doIt);
  }
  unlink(path, opts = {}, internal = {}) {
    const normalized = normalizePath(path, opts.cwd ?? "/");
    if (normalized === "/") throw kerr("EPERM", "cannot unlink root");
    const doIt = () => {
      const { parent, name } = this._parentOf(normalized);
      const node = parent.children.get(name);
      if (!node) throw kerr("ENOENT", normalized);
      if (node.type === "dir") throw kerr("EISDIR", normalized);
      this._check(opts.user, parent, "write", dirname(normalized));
      if (node.type === "file") this._usedBytes -= node.data.length;
      this._inodeCount--;
      parent.children.delete(name);
      parent.modifiedAt = this._now();
      return { path: normalized, inode: node.inode };
    };
    if (internal.replay) return doIt();
    return this._mutate("unlink", { path: normalized }, doIt);
  }
  rmdir(path, opts = {}, internal = {}) {
    const normalized = normalizePath(path, opts.cwd ?? "/");
    if (normalized === "/") throw kerr("EPERM", "cannot remove root");
    const doIt = () => {
      const { parent, name } = this._parentOf(normalized);
      const node = parent.children.get(name);
      if (!node) throw kerr("ENOENT", normalized);
      if (node.type !== "dir") throw kerr("ENOTDIR", normalized);
      if (node.children.size > 0) throw kerr("ENOTEMPTY", normalized);
      this._check(opts.user, parent, "write", dirname(normalized));
      this._inodeCount--;
      parent.children.delete(name);
      parent.modifiedAt = this._now();
      return { path: normalized };
    };
    if (internal.replay) return doIt();
    return this._mutate("rmdir", { path: normalized }, doIt);
  }
  rmRecursive(path, opts = {}) {
    const normalized = normalizePath(path, opts.cwd ?? "/");
    if (normalized === "/") throw kerr("EPERM", "refusing rm -rf /");
    const st = this.lstat(normalized);
    if (st.type !== "dir") return this.unlink(normalized, opts);
    let removed = 0;
    for (const name of this.readdir(normalized)) {
      this.rmRecursive(joinPath(normalized, name), opts);
      removed++;
    }
    this.rmdir(normalized, opts);
    return { path: normalized, removed: removed + 1 };
  }
  rename(from, to, opts = {}, internal = {}) {
    const src = normalizePath(from, opts.cwd ?? "/");
    const dst = normalizePath(to, opts.cwd ?? "/");
    if (src === "/") throw kerr("EPERM", "cannot rename root");
    if (dst.startsWith(`${src}/`)) throw kerr("EINVAL", "cannot move a directory into itself");
    const doIt = () => {
      const srcParentInfo = this._parentOf(src);
      const node = srcParentInfo.parent.children.get(srcParentInfo.name);
      if (!node) throw kerr("ENOENT", src);
      const dstInfo = this._parentOf(dst);
      const existing = dstInfo.parent.children.get(dstInfo.name);
      if (existing) {
        if (existing.type === "dir" && existing.children.size > 0) throw kerr("ENOTEMPTY", dst);
        if (existing.type === "dir" && node.type !== "dir") throw kerr("EISDIR", dst);
        if (existing.type !== "dir" && node.type === "dir") throw kerr("ENOTDIR", dst);
        if (existing.type === "file") this._usedBytes -= existing.data.length;
        this._inodeCount--;
      }
      srcParentInfo.parent.children.delete(srcParentInfo.name);
      node.name = dstInfo.name;
      node.modifiedAt = this._now();
      dstInfo.parent.children.set(dstInfo.name, node);
      srcParentInfo.parent.modifiedAt = this._now();
      dstInfo.parent.modifiedAt = this._now();
      return { from: src, to: dst, inode: node.inode };
    };
    if (internal.replay) return doIt();
    return this._mutate("rename", { from: src, to: dst }, doIt);
  }
  copyFile(from, to, opts = {}) {
    const data = this.readFile(from, { cwd: opts.cwd, user: opts.user });
    const st = this.stat(from, { cwd: opts.cwd });
    return this.writeFile(to, data, { ...opts, mode: opts.mode ?? st.mode });
  }
  symlink(target, path, opts = {}, internal = {}) {
    if (typeof target !== "string" || target.length === 0) throw kerr("EINVAL", "symlink target required");
    const normalized = normalizePath(path, opts.cwd ?? "/");
    const doIt = () => {
      const { parent, name } = this._parentOf(normalized);
      if (parent.children.has(name)) throw kerr("EEXIST", normalized);
      const node = this._makeNode("symlink", name, { ...opts, target });
      this._accountCreate(node);
      parent.children.set(name, node);
      parent.modifiedAt = this._now();
      return { path: normalized, target };
    };
    if (internal.replay) return doIt();
    return this._mutate("symlink", { target, path: normalized }, doIt);
  }
  readlink(path, opts = {}) {
    const r = this._resolve(path, { followFinal: false, cwd: opts.cwd ?? "/" });
    if (r.node.type !== "symlink") throw kerr("EINVAL", `${r.path} is not a symlink`);
    return r.node.target;
  }
  realpath(path, opts = {}) {
    return this._resolveGuarded(path, { cwd: opts.cwd ?? "/" }).path;
  }
  chmod(path, mode, opts = {}, internal = {}) {
    const normalized = normalizePath(path, opts.cwd ?? "/");
    const parsed = typeof mode === "string" && /^[ugoa]*[+\-=]/.test(mode) && !/^[0-7]+$/.test(mode)
      ? null : parseMode(mode);
    const doIt = () => {
      const { node } = this._resolveGuarded(normalized);
      if (opts.user !== undefined && this.permissions && !this.permissions.canChmod(opts.user, node)) {
        throw kerr("EPERM", `chmod ${normalized}`);
      }
      node.mode = parsed ?? (typeof mode === "string"
        ? (awaitlessSymbolic(node.mode, mode)) : parseMode(mode));
      node.modifiedAt = this._now();
      return { path: normalized, mode: node.mode };
    };
    if (internal.replay) return doIt();
    return this._mutate("chmod", { path: normalized, mode: parsed ?? mode }, doIt);
  }
  chown(path, ownerUid, groupGid, opts = {}, internal = {}) {
    const normalized = normalizePath(path, opts.cwd ?? "/");
    const doIt = () => {
      const { node } = this._resolveGuarded(normalized);
      if (opts.user !== undefined && this.permissions && !this.permissions.canChown(opts.user, node, ownerUid)) {
        throw kerr("EPERM", `chown ${normalized}`);
      }
      if (ownerUid !== undefined && ownerUid !== null) node.ownerUid = assertInteger(ownerUid, "ownerUid", { min: 0 });
      if (groupGid !== undefined && groupGid !== null) node.groupGid = assertInteger(groupGid, "groupGid", { min: 0 });
      node.modifiedAt = this._now();
      return { path: normalized, ownerUid: node.ownerUid, groupGid: node.groupGid };
    };
    if (internal.replay) return doIt();
    return this._mutate("chown", { path: normalized, ownerUid, groupGid }, doIt);
  }
  touch(path, opts = {}) {
    const normalized = normalizePath(path, opts.cwd ?? "/");
    if (!this.exists(normalized)) return this.writeFile(normalized, new Uint8Array(0), opts);
    const { node } = this._resolveGuarded(normalized);
    node.modifiedAt = this._now();
    node.accessedAt = node.modifiedAt;
    return this._statView(node, normalized);
  }
  setxattr(path, key, value, opts = {}, internal = {}) {
    const normalized = normalizePath(path, opts.cwd ?? "/");
    const doIt = () => {
      const { node } = this._resolveGuarded(normalized);
      node.xattrs.set(String(key), String(value));
      return { path: normalized, key: String(key) };
    };
    if (internal.replay) return doIt();
    return this._mutate("setxattr", { path: normalized, key: String(key), value: String(value) }, doIt);
  }
  getxattr(path, key, opts = {}) {
    const { node } = this._resolveGuarded(path, { cwd: opts.cwd ?? "/" });
    if (!node.xattrs.has(String(key))) throw kerr("ENOENT", `xattr ${key}`);
    return node.xattrs.get(String(key));
  }
  listxattr(path, opts = {}) {
    const { node } = this._resolveGuarded(path, { cwd: opts.cwd ?? "/" });
    return [...node.xattrs.keys()].sort();
  }
  setAcl(path, acl, opts = {}) {
    const normalized = normalizePath(path, opts.cwd ?? "/");
    const { node } = this._resolveGuarded(normalized);
    if (!Array.isArray(acl)) throw kerr("EINVAL", "acl must be an array");
    for (const e of acl) {
      if (!["user", "group"].includes(e.kind)) throw kerr("EINVAL", `acl kind ${e.kind}`);
      assertInteger(e.id, "acl id", { min: 0 });
    }
    node.acl = structuredClone(acl);
    node.modifiedAt = this._now();
    return { path: normalized, acl: structuredClone(node.acl) };
  }
  // --- traversal / queries ---------------------------------------------------
  *walk(path = "/", opts = {}) {
    const start = normalizePath(path, opts.cwd ?? "/");
    const stack = [start];
    const seen = new Set();
    while (stack.length > 0) {
      const current = stack.pop();
      if (seen.has(current)) continue;
      seen.add(current);
      const st = this.lstat(current);
      yield { path: current, ...st };
      if (st.type === "dir") {
        const names = this.readdir(current).reverse();
        for (const name of names) stack.push(joinPath(current, name));
      }
    }
  }
  find(path = "/", predicate = () => true, opts = {}) {
    const out = [];
    for (const entry of this.walk(path, opts)) if (predicate(entry)) out.push(entry);
    return out;
  }
  glob(pattern, opts = {}) {
    const normalized = normalizePath(pattern, opts.cwd ?? "/");
    const re = globToRegExp(normalized);
    return [...this.walk("/", opts)].map((e) => e.path).filter((p) => re.test(p)).sort();
  }
  du(path = "/", opts = {}) {
    let bytes = 0, files = 0, dirs = 0, symlinks = 0;
    for (const entry of this.walk(path, opts)) {
      if (entry.type === "file") { bytes += entry.size; files++; }
      else if (entry.type === "dir") dirs++;
      else symlinks++;
    }
    return { path: normalizePath(path, opts.cwd ?? "/"), bytes, files, dirs, symlinks };
  }
  df() {
    return {
      totalBytes: this.quotaBytes, usedBytes: this._usedBytes,
      freeBytes: this.quotaBytes - this._usedBytes,
      totalInodes: this.quotaInodes, usedInodes: this._inodeCount,
      freeInodes: this.quotaInodes - this._inodeCount,
      usePercent: this.quotaBytes === 0 ? 100 : Math.round((this._usedBytes / this.quotaBytes) * 1000) / 10,
    };
  }
  tree(path = "/", opts = {}) {
    const build = (p, depth) => {
      const st = this.lstat(p);
      const node = { name: p === "/" ? "/" : basename(p), path: p, type: st.type, size: st.size };
      if (st.type === "dir" && depth < (opts.maxDepth ?? 32)) {
        node.children = this.readdir(p).map((name) => build(joinPath(p, name), depth + 1));
      }
      return node;
    };
    return build(normalizePath(path, opts.cwd ?? "/"), 0);
  }
  // --- open file handles -------------------------------------------------------
  open(path, flags = "r", opts = {}) {
    const normalized = normalizePath(path, opts.cwd ?? "/");
    const wantRead = flags.includes("r") || flags.includes("+");
    const wantWrite = flags.includes("w") || flags.includes("a") || flags.includes("+");
    if (!wantRead && !wantWrite) throw kerr("EINVAL", `bad open flags ${flags}`);
    if (flags.includes("w") && !this.exists(normalized)) this.writeFile(normalized, new Uint8Array(0), opts);
    if (flags.includes("w") && this.exists(normalized) && !flags.includes("+")) this.truncate(normalized, 0, opts);
    if (flags.includes("x") && this.exists(normalized)) throw kerr("EEXIST", normalized);
    const r = this._resolveGuarded(normalized);
    if (r.node.type === "dir") throw kerr("EISDIR", normalized);
    if (wantRead) this._check(opts.user, r.node, "read", normalized);
    if (wantWrite) this._check(opts.user, r.node, "write", normalized);
    const handle = this.nextHandle++;
    this.openHandles.set(handle, {
      handle, path: normalized, inode: r.node.inode, flags,
      offset: flags.includes("a") ? r.node.data.length : 0,
      append: flags.includes("a"), readable: wantRead, writable: wantWrite,
      ownerPid: opts.pid ?? null,
    });
    return handle;
  }
  _handle(h) {
    const entry = this.openHandles.get(h);
    if (!entry) throw kerr("EBADF", `handle ${h}`);
    return entry;
  }
  readHandle(h, length = 4096) {
    const entry = this._handle(h);
    if (!entry.readable) throw kerr("EBADF", `handle ${h} not readable`);
    const data = this.readFile(entry.path, { offset: entry.offset, length });
    entry.offset += data.length;
    return data;
  }
  writeHandle(h, data) {
    const entry = this._handle(h);
    if (!entry.writable) throw kerr("EBADF", `handle ${h} not writable`);
    const bytes = toBytes(data);
    const { node } = this._resolveGuarded(entry.path);
    if (entry.append) entry.offset = node.data.length;
    const end = entry.offset + bytes.length;
    if (end > node.data.length) this.truncate(entry.path, end);
    const fresh = this._resolveGuarded(entry.path).node;
    fresh.data.set(bytes, entry.offset);
    fresh.modifiedAt = this._now();
    entry.offset = end;
    return bytes.length;
  }
  seekHandle(h, offset, whence = "set") {
    const entry = this._handle(h);
    const { node } = this._resolveGuarded(entry.path);
    let next;
    if (whence === "set") next = offset;
    else if (whence === "cur") next = entry.offset + offset;
    else if (whence === "end") next = node.data.length + offset;
    else throw kerr("EINVAL", `whence ${whence}`);
    if (!Number.isInteger(next) || next < 0) throw kerr("EINVAL", `seek to ${next}`);
    entry.offset = next;
    return next;
  }
  tellHandle(h) { return this._handle(h).offset; }
  closeHandle(h) {
    this._handle(h);
    this.openHandles.delete(h);
    return true;
  }
  closeHandlesForPid(pid) {
    let closed = 0;
    for (const [h, entry] of [...this.openHandles]) {
      if (entry.ownerPid === pid) { this.openHandles.delete(h); closed++; }
    }
    return closed;
  }
  listHandles() { return [...this.openHandles.values()].map((e) => ({ ...e })); }
  // --- fsck / serialization ----------------------------------------------------
  fsck() {
    const problems = [];
    let bytes = 0, inodes = 0;
    const seenInodes = new Set();
    const visit = (node, path) => {
      inodes++;
      if (seenInodes.has(node.inode)) problems.push(`duplicate inode ${node.inode} at ${path}`);
      seenInodes.add(node.inode);
      if (node.type === "file") {
        bytes += node.data.length;
        if (node.linkCount < 1) problems.push(`file ${path} linkCount ${node.linkCount}`);
      } else if (node.type === "dir") {
        for (const [name, child] of node.children) {
          if (child.name !== name) problems.push(`name mismatch ${path}/${name} vs ${child.name}`);
          visit(child, joinPath(path, name));
        }
      } else if (node.type === "symlink") {
        if (!node.target) problems.push(`symlink ${path} has no target`);
      } else problems.push(`unknown type ${node.type} at ${path}`);
    };
    visit(this.root, "/");
    if (bytes !== this._usedBytes) problems.push(`usedBytes accounting ${this._usedBytes} != actual ${bytes}`);
    if (inodes !== this._inodeCount) problems.push(`inode accounting ${this._inodeCount} != actual ${inodes}`);
    for (const record of this.journal) {
      const valid = verifyChecksum(JSON.stringify({ seq: record.seq, op: record.op, payload: record.payload }), record.checksum);
      if (!valid) problems.push(`journal record ${record.seq} checksum invalid`);
    }
    return { ok: problems.length === 0, problems, bytes, inodes };
  }
  _serializeNode(node) {
    const base = {
      inode: node.inode, type: node.type, name: node.name, mode: node.mode,
      ownerUid: node.ownerUid, groupGid: node.groupGid, acl: node.acl,
      createdAt: node.createdAt, modifiedAt: node.modifiedAt, accessedAt: node.accessedAt,
      linkCount: node.linkCount, xattrs: [...node.xattrs.entries()],
    };
    if (node.type === "file") base.dataB64 = bytesToBase64(node.data);
    if (node.type === "symlink") base.target = node.target;
    if (node.type === "dir") base.children = [...node.children.values()].map((c) => this._serializeNode(c));
    return base;
  }
  serialize() {
    return {
      version: 1, quotaBytes: this.quotaBytes, quotaInodes: this.quotaInodes,
      readOnly: this.readOnly, clock: this.clock, nextInode: this.nextInode,
      journalSeq: this.journalSeq, checkpointSeq: this.checkpointSeq,
      journal: structuredClone(this.journal),
      baseState: this._baseState ? structuredClone(this._baseState) : null,
      root: this._serializeNode(this.root),
    };
  }
  static deserialize(data, opts = {}) {
    if (!data || data.version !== 1 || !data.root) throw kerr("EINVAL", "corrupt VFS snapshot");
    const vfs = new VFS({ quotaBytes: data.quotaBytes, quotaInodes: data.quotaInodes, readOnly: data.readOnly, permissions: opts.permissions ?? null });
    const revive = (raw) => {
      const node = {
        inode: raw.inode, type: raw.type, name: raw.name, mode: raw.mode,
        ownerUid: raw.ownerUid, groupGid: raw.groupGid, acl: raw.acl ?? [],
        data: raw.type === "file" ? base64ToBytes(raw.dataB64 ?? "") : null,
        children: raw.type === "dir" ? new Map() : null,
        target: raw.type === "symlink" ? raw.target : null,
        createdAt: raw.createdAt, modifiedAt: raw.modifiedAt, accessedAt: raw.accessedAt,
        linkCount: raw.linkCount ?? 1, xattrs: new Map(raw.xattrs ?? []),
      };
      if (raw.type === "dir") for (const child of raw.children ?? []) node.children.set(child.name, revive(child));
      return node;
    };
    vfs.root = revive(data.root);
    vfs.clock = data.clock; vfs.nextInode = data.nextInode;
    vfs.journal = structuredClone(data.journal ?? []);
    vfs.journalSeq = data.journalSeq ?? 0;
    vfs.checkpointSeq = data.checkpointSeq ?? 0;
    // Recompute accounting from the tree rather than trusting the snapshot.
    let bytes = 0, inodes = 0;
    const visit = (n) => {
      inodes++;
      if (n.type === "file") bytes += n.data.length;
      if (n.type === "dir") for (const c of n.children.values()) visit(c);
    };
    visit(vfs.root);
    vfs._usedBytes = bytes; vfs._inodeCount = inodes;
    vfs._baseState = data.baseState ? structuredClone(data.baseState) : null;
    return vfs;
  }
}
function awaitlessSymbolic(mode, spec) {
  // Local copy of symbolic-mode application to avoid a circular import dance
  // in chmod replay; permissions.applySymbolicMode is the public version.
  let result = mode;
  for (const clause of String(spec).split(",")) {
    const m = clause.trim().match(/^([ugoa]*)([+\-=])([rwx]*)$/);
    if (!m) throw kerr("EINVAL", `bad symbolic mode ${spec}`);
    const who = m[1] === "" ? "a" : m[1];
    let bits = 0;
    for (const c of m[3]) bits |= c === "r" ? 4 : c === "w" ? 2 : 1;
    const shifts = [];
    if (who.includes("a") || who.includes("u")) shifts.push(6);
    if (who.includes("a") || who.includes("g")) shifts.push(3);
    if (who.includes("a") || who.includes("o")) shifts.push(0);
    for (const shift of shifts) {
      if (m[2] === "+") result |= bits << shift;
      else if (m[2] === "-") result &= ~(bits << shift);
      else result = (result & ~(0o7 << shift)) | (bits << shift);
    }
  }
  return result & 0o7777;
}
