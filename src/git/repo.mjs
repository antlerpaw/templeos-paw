import { GitConfig, defaultConfig } from './config.mjs';
import { diffFile, diffMaps } from './diff.mjs';
import { MemoryFS, assertSafeRelativePath, dirname, joinPath, normalizePath, relativePath } from './fs.mjs';
import { EMPTY_TREE_OID, ZERO_OID, hashObject, isOid, isShortOid, toBuffer } from './hash.mjs';
import { GitIndex, entryFromStat } from './index-file.mjs';
import { ObjectStore } from './loose.mjs';
import { buildTreeFromFlat, flattenTree, mergeTrees } from './merge.mjs';
import { MODE_BLOB, MODE_EXECUTABLE, normalizeIdent, normalizeMode, parseCommit, parseTag, parseTree } from './objects.mjs';
import { createPack } from './pack.mjs';
import { RefStore, branchRef, shortRefName, tagRef, validateBranchName } from './refs.mjs';
import { RevWalk, ancestors, isAncestor, mergeBase, readCommit, revList } from './revwalk.mjs';

function absoluteRoot(root) {
  const normalized = normalizePath(root ?? '/repo');
  return normalized.startsWith('/') ? normalized : `/${normalized}`;
}

export class Repository {
  constructor(fs, root = '/repo', options = {}) {
    this.fs = fs ?? new MemoryFS();
    this.root = absoluteRoot(root);
    this.gitDir = options.gitDir ? absoluteRoot(options.gitDir) : joinPath(this.root, '.git');
    this.objects = new ObjectStore(this.fs, this.gitDir);
    this.refs = new RefStore(this.fs, this.gitDir);
    this.index = new GitIndex();
    this.config = new GitConfig();
    this.defaultIdent = options.ident ?? null;
  }

  static init(fs, root = '/repo', options = {}) {
    const repo = new Repository(fs, root, options);
    repo.init(options);
    return repo;
  }

  static open(fs, root = '/repo', options = {}) {
    const repo = new Repository(fs, root, options);
    if (!repo.fs.exists(joinPath(repo.gitDir, 'HEAD'))) throw new Error(`not a git repository: ${root}`);
    repo.load();
    return repo;
  }

  init(options = {}) {
    const defaultBranch = options.defaultBranch ?? 'main';
    validateBranchName(defaultBranch);
    this.fs.mkdirp(this.root);
    this.fs.mkdirp(this.gitDir);
    this.objects.init();
    this.refs.init(defaultBranch);
    const configPath = joinPath(this.gitDir, 'config');
    if (this.fs.exists(configPath)) this.config = GitConfig.parse(this.fs.readText(configPath));
    else {
      this.config = defaultConfig(defaultBranch);
      if (options.ident) {
        const ident = normalizeIdent(options.ident);
        this.config.set('user.name', ident.name);
        this.config.set('user.email', ident.email);
      }
      this.saveConfig();
    }
    const descriptionPath = joinPath(this.gitDir, 'description');
    if (!this.fs.exists(descriptionPath)) this.fs.writeFile(descriptionPath, 'Unnamed repository; edit this file to name it.\n');
    this.index = GitIndex.readFrom(this.fs, this.gitDir);
    this.objects.loadPacks();
    if (!this.objects.has(EMPTY_TREE_OID)) this.objects.write('tree', Buffer.alloc(0));
    return this;
  }

  load() {
    const configPath = joinPath(this.gitDir, 'config');
    this.config = this.fs.exists(configPath) ? GitConfig.parse(this.fs.readText(configPath)) : defaultConfig();
    this.index = GitIndex.readFrom(this.fs, this.gitDir);
    this.objects.loadPacks();
    return this;
  }

  saveConfig() {
    this.fs.writeFile(joinPath(this.gitDir, 'config'), this.config.serialize());
  }

  saveIndex() {
    this.index.writeTo(this.fs, this.gitDir);
  }

  ident(override = undefined) {
    if (override) return normalizeIdent(override);
    if (this.defaultIdent) return normalizeIdent(this.defaultIdent);
    const name = this.config.get('user.name');
    const email = this.config.get('user.email');
    if (name && email) return normalizeIdent({ name, email });
    throw new Error('committer identity unknown: set user.name and user.email');
  }

  setIdent(ident) {
    const normalized = normalizeIdent(ident);
    this.defaultIdent = normalized;
    this.config.set('user.name', normalized.name);
    this.config.set('user.email', normalized.email);
    this.saveConfig();
    return normalized;
  }

  worktreePath(path) {
    return joinPath(this.root, assertSafeRelativePath(path));
  }

  writeWorktreeFile(path, content, mode = MODE_BLOB) {
    const normalized = assertSafeRelativePath(path);
    this.fs.writeFile(this.worktreePath(normalized), toBuffer(content), { mode: normalizeMode(mode) });
    return normalized;
  }

  readWorktreeFile(path) {
    return this.fs.readFile(this.worktreePath(path));
  }

  worktreeExists(path) {
    return this.fs.exists(this.worktreePath(path)) && this.fs.isFile(this.worktreePath(path));
  }

  listWorktreeFiles() {
    if (!this.fs.exists(this.root)) return [];
    return this.fs
      .walk(this.root, { exclude: (full) => full === this.gitDir || full.startsWith(`${this.gitDir}/`) })
      .filter((entry) => entry.isFile)
      .map((entry) => relativePath(this.root, entry.path))
      .filter((path) => path !== '.git' && !path.startsWith('.git/'))
      .sort();
  }

  hashObject(content, options = {}) {
    const data = toBuffer(content);
    const oid = hashObject(options.type ?? 'blob', data);
    if (options.write) this.objects.write(options.type ?? 'blob', data);
    return oid;
  }

  catFile(oid) {
    const resolved = this.revParse(oid);
    const object = this.objects.read(resolved);
    return { ...object, parsed: object.type === 'blob' ? object.payload : undefined };
  }

  headOid() {
    return this.refs.resolveHead();
  }

  currentBranch() {
    return this.refs.currentBranch();
  }

  headTreeOid() {
    const head = this.headOid();
    if (!head) return EMPTY_TREE_OID;
    return readCommit(this.objects, head).commit.tree;
  }

  headFlat() {
    const head = this.headOid();
    if (!head) return new Map();
    return flattenTree(this.objects, this.headTreeOid());
  }

  treeFlat(treeOid) {
    return flattenTree(this.objects, treeOid);
  }

  lsTree(treeOid, options = {}) {
    const resolved = treeOid ? this.revParse(treeOid) : this.headTreeOid();
    const object = this.objects.read(resolved);
    let tree = resolved;
    if (object.type === 'commit') tree = parseCommit(object.payload).tree;
    else if (object.type === 'tag') return this.lsTree(parseTag(object.payload).object, options);
    else if (object.type !== 'tree') throw new Error(`object ${resolved} is not a tree`);
    if (options.recursive) return [...flattenTree(this.objects, tree).values()];
    return parseTree(this.objects.read(tree).payload);
  }

  lsFiles() {
    return this.index.list();
  }

  add(paths, options = {}) {
    const list = Array.isArray(paths) ? paths : [paths];
    const added = [];
    for (const input of list) {
      if (input === '.' || input === './') {
        for (const file of this.listWorktreeFiles()) added.push(this.add(file, options)[0]);
        continue;
      }
      const path = assertSafeRelativePath(input);
      const full = this.worktreePath(path);
      if (this.fs.exists(full) && this.fs.isDirectory(full)) {
        for (const file of this.listWorktreeFiles().filter((candidate) => candidate.startsWith(`${path}/`))) {
          added.push(this.add(file, options)[0]);
        }
        continue;
      }
      if (!this.fs.exists(full)) {
        if (this.index.has(path)) {
          this.index.remove(path);
          added.push(path);
          continue;
        }
        throw new Error(`pathspec '${input}' did not match any files`);
      }
      const content = this.fs.readFile(full);
      const stat = this.fs.stat(full);
      const mode = options.mode ?? ((stat.mode & 0o111) !== 0 ? MODE_EXECUTABLE : MODE_BLOB);
      const oid = this.objects.writeBlob(content);
      this.index.add(entryFromStat(path, oid, { ...stat, size: content.length }, mode));
      added.push(path);
    }
    if (options.save !== false) this.saveIndex();
    return added;
  }

  addContent(path, content, options = {}) {
    const normalized = assertSafeRelativePath(path);
    const data = toBuffer(content);
    if (options.writeWorktree !== false) this.writeWorktreeFile(normalized, data, options.mode ?? MODE_BLOB);
    const oid = this.objects.writeBlob(data);
    const stat = this.worktreeExists(normalized) ? this.fs.stat(this.worktreePath(normalized)) : { size: data.length };
    this.index.add(entryFromStat(normalized, oid, { ...stat, size: data.length }, options.mode ?? MODE_BLOB));
    if (options.save !== false) this.saveIndex();
    return oid;
  }

  addAll(options = {}) {
    const worktree = this.listWorktreeFiles();
    for (const path of this.index.paths()) {
      if (!worktree.includes(path)) this.index.remove(path);
    }
    const added = this.add(worktree, { ...options, save: false });
    this.saveIndex();
    return added;
  }

  remove(paths, options = {}) {
    const list = Array.isArray(paths) ? paths : [paths];
    const removed = [];
    for (const input of list) {
      const path = assertSafeRelativePath(input);
      if (!this.index.has(path) && !options.force) throw new Error(`pathspec '${input}' did not match any files in index`);
      this.index.remove(path);
      if (!options.cached && this.worktreeExists(path)) this.fs.unlink(this.worktreePath(path));
      removed.push(path);
    }
    this.saveIndex();
    return removed;
  }

  mv(oldPath, newPath) {
    const source = assertSafeRelativePath(oldPath);
    const target = assertSafeRelativePath(newPath);
    if (!this.index.has(source)) throw new Error(`not under version control: ${source}`);
    if (this.worktreeExists(source)) {
      this.fs.mkdirp(dirname(this.worktreePath(target)));
      this.fs.rename(this.worktreePath(source), this.worktreePath(target));
    }
    this.index.rename(source, target);
    this.saveIndex();
    return target;
  }

  writeTree() {
    if (this.index.hasConflicts()) throw new Error('cannot write tree with unresolved conflicts');
    const flat = new Map();
    for (const entry of this.index.list({ stage: 0 })) flat.set(entry.path, { path: entry.path, mode: entry.mode, oid: entry.oid });
    return buildTreeFromFlat(this.objects, flat);
  }

  readTreeIntoIndex(treeOid) {
    const flat = flattenTree(this.objects, treeOid);
    this.index.clear();
    for (const entry of flat.values()) {
      const size = this.objects.read(entry.oid).payload.length;
      this.index.add({ path: entry.path, mode: entry.mode, oid: entry.oid, size });
    }
    this.saveIndex();
    return flat;
  }

  status() {
    const head = this.headFlat();
    const indexMap = this.index.toMap();
    const worktreeFiles = this.listWorktreeFiles();
    const worktreeSet = new Set(worktreeFiles);
    const staged = [];
    const unstaged = [];
    const untracked = [];
    const conflicted = this.index.conflictedPaths();
    const allTracked = new Set([...head.keys(), ...indexMap.keys(), ...conflicted]);
    for (const path of [...allTracked].sort()) {
      const headEntry = head.get(path);
      const indexEntry = indexMap.get(path);
      if (!conflicted.includes(path)) {
        if (!headEntry && indexEntry) staged.push({ path, status: 'added', oid: indexEntry.oid });
        else if (headEntry && !indexEntry) staged.push({ path, status: 'deleted', oid: headEntry.oid });
        else if (headEntry && indexEntry && (headEntry.oid !== indexEntry.oid || headEntry.mode !== indexEntry.mode)) {
          staged.push({ path, status: 'modified', oid: indexEntry.oid, headOid: headEntry.oid });
        }
      }
      if (indexEntry) {
        if (!worktreeSet.has(path)) unstaged.push({ path, status: 'deleted', oid: indexEntry.oid });
        else {
          const content = this.readWorktreeFile(path);
          const oid = hashObject('blob', content);
          const stat = this.fs.stat(this.worktreePath(path));
          const mode = (stat.mode & 0o111) !== 0 ? MODE_EXECUTABLE : MODE_BLOB;
          if (oid !== indexEntry.oid || mode !== indexEntry.mode) unstaged.push({ path, status: 'modified', oid, indexOid: indexEntry.oid });
        }
      }
    }
    for (const path of worktreeFiles) {
      if (!indexMap.has(path) && !conflicted.includes(path)) untracked.push({ path, status: 'untracked' });
    }
    const clean = staged.length === 0 && unstaged.length === 0 && untracked.length === 0 && conflicted.length === 0;
    return {
      branch: this.currentBranch(),
      head: this.headOid(),
      staged,
      unstaged,
      untracked,
      conflicted: conflicted.map((path) => ({ path, status: 'conflicted' })),
      clean,
      isClean: clean,
    };
  }

  commit(message, options = {}) {
    if (typeof message !== 'string' || message.trim() === '') throw new Error('commit message is required');
    if (this.index.hasConflicts() && !options.allowConflicts) throw new Error('cannot commit with unresolved conflicts');
    const tree = this.writeTree();
    const head = this.headOid();
    const parents = options.parents ?? (head ? [head] : []);
    if (head && !options.allowEmpty && parents.length === 1 && parents[0] === head) {
      const headTree = this.headTreeOid();
      if (tree === headTree && !options.amend) throw new Error('nothing to commit, working tree clean');
    }
    const author = this.ident(options.author);
    const committer = this.ident(options.committer ?? options.author);
    const oid = this.objects.writeCommit({ tree, parents, author, committer, message });
    const action = head ? 'commit' : 'commit (initial)';
    this.refs.updateHead(oid, { ident: committer, message: `${action}: ${message.split('\n')[0]}` });
    const mergeHeadPath = joinPath(this.gitDir, 'MERGE_HEAD');
    if (this.fs.exists(mergeHeadPath)) this.fs.unlink(mergeHeadPath);
    return oid;
  }

  commitAll(message, options = {}) {
    this.addAll();
    return this.commit(message, options);
  }

  amend(message = undefined, options = {}) {
    const head = this.headOid();
    if (!head) throw new Error('cannot amend: no HEAD commit');
    const previous = readCommit(this.objects, head).commit;
    return this.commit(message ?? previous.message, {
      ...options,
      parents: previous.parents,
      author: options.author ?? previous.author,
      allowEmpty: true,
      amend: true,
    });
  }

  log(options = {}) {
    const start = options.from ? this.revParse(options.from) : this.headOid();
    if (!start) return [];
    const entries = revList(this.objects, [start], options);
    return entries.map(({ oid, commit }) => ({
      oid,
      tree: commit.tree,
      parents: commit.parents,
      author: commit.author,
      committer: commit.committer,
      message: commit.message,
      subject: commit.subject,
      date: new Date(commit.committer.timestamp * 1000),
    }));
  }

  show(spec = 'HEAD') {
    const oid = this.revParse(spec);
    const object = this.objects.read(oid);
    if (object.type === 'commit') {
      const commit = parseCommit(object.payload);
      const parentTree = commit.parents.length > 0 ? readCommit(this.objects, commit.parents[0]).commit.tree : EMPTY_TREE_OID;
      return { oid, type: 'commit', commit, diff: this.diffTrees(parentTree, commit.tree) };
    }
    if (object.type === 'tag') return { oid, type: 'tag', tag: parseTag(object.payload) };
    if (object.type === 'tree') return { oid, type: 'tree', entries: parseTree(object.payload) };
    return { oid, type: 'blob', content: object.payload, text: object.payload.toString('utf8') };
  }

  branch(name = undefined, options = {}) {
    if (name === undefined) return this.refs.listBranches();
    validateBranchName(name);
    const ref = branchRef(name);
    if (this.refs.resolve(ref) && !options.force) throw new Error(`branch '${name}' already exists`);
    const start = options.start ? this.revParse(options.start) : this.headOid();
    if (!start) throw new Error('cannot create branch: no commits yet');
    const target = readCommit(this.objects, start).oid;
    this.refs.update(ref, target, { ident: this.ident(options.ident), message: `branch: Created from ${options.start ?? 'HEAD'}` });
    return { name, ref, oid: target };
  }

  listBranches() {
    return this.refs.listBranches();
  }

  deleteBranch(name, options = {}) {
    validateBranchName(name);
    if (this.currentBranch() === name) throw new Error(`cannot delete branch '${name}' checked out`);
    const ref = branchRef(name);
    const oid = this.refs.resolve(ref);
    if (!oid) throw new Error(`branch '${name}' not found`);
    if (!options.force && this.headOid() && !isAncestor(this.objects, oid, this.headOid())) {
      throw new Error(`branch '${name}' is not fully merged`);
    }
    this.refs.delete(ref);
    return { name, oid };
  }

  renameBranch(oldName, newName) {
    validateBranchName(oldName);
    validateBranchName(newName);
    const oid = this.refs.resolve(branchRef(oldName));
    if (!oid) throw new Error(`branch '${oldName}' not found`);
    if (this.refs.resolve(branchRef(newName))) throw new Error(`branch '${newName}' already exists`);
    this.refs.update(branchRef(newName), oid, { ident: this.ident(), message: `branch: renamed ${oldName} to ${newName}` });
    const wasCurrent = this.currentBranch() === oldName;
    this.refs.delete(branchRef(oldName), { force: true });
    if (wasCurrent) this.refs.setHeadSymbolic(branchRef(newName));
    return { name: newName, oid };
  }

  checkout(spec, options = {}) {
    let targetRef = null;
    let targetOid;
    if (options.createBranch) {
      const created = this.branch(options.createBranch, { start: options.start ?? spec ?? 'HEAD' });
      targetRef = created.ref;
      targetOid = created.oid;
    } else if (typeof spec === 'string' && this.refs.resolve(branchRef(spec))) {
      targetRef = branchRef(spec);
      targetOid = this.refs.resolve(targetRef);
    } else {
      targetOid = readCommit(this.objects, this.revParse(spec)).oid;
    }
    const status = this.status();
    if (!options.force && (status.staged.length > 0 || status.unstaged.length > 0 || status.conflicted.length > 0)) {
      throw new Error('checkout would overwrite local changes; commit, stash, or use force');
    }
    const oldFlat = this.headFlat();
    const targetCommit = readCommit(this.objects, targetOid).commit;
    const targetFlat = flattenTree(this.objects, targetCommit.tree);
    for (const path of oldFlat.keys()) {
      if (!targetFlat.has(path) && this.worktreeExists(path)) this.fs.unlink(this.worktreePath(path));
    }
    for (const entry of targetFlat.values()) {
      const content = this.objects.read(entry.oid).payload;
      this.writeWorktreeFile(entry.path, content, entry.mode);
    }
    if (targetRef) this.refs.setHeadSymbolic(targetRef);
    else this.refs.setHeadDetached(targetOid);
    this.readTreeIntoIndex(targetCommit.tree);
    this.refs.appendReflog('HEAD', status.head ?? ZERO_OID, targetOid, this.ident(options.ident), `checkout: moving to ${options.createBranch ?? spec}`);
    return { oid: targetOid, branch: targetRef ? shortRefName(targetRef) : null, detached: !targetRef };
  }

  switchBranch(name, options = {}) {
    return this.checkout(name, options);
  }

  reset(spec = 'HEAD', options = {}) {
    const mode = options.mode ?? 'mixed';
    if (!['soft', 'mixed', 'hard'].includes(mode)) throw new TypeError(`invalid reset mode: ${mode}`);
    const target = readCommit(this.objects, this.revParse(spec)).oid;
    const old = this.headOid() ?? ZERO_OID;
    this.refs.updateHead(target, { ident: this.ident(options.ident), message: `reset: moving to ${spec}` });
    if (mode === 'soft') return { oid: target, mode };
    const tree = readCommit(this.objects, target).commit.tree;
    const flat = this.readTreeIntoIndex(tree);
    if (mode === 'hard') {
      for (const path of this.listWorktreeFiles()) {
        if (!flat.has(path) && this.index.has(path)) this.fs.unlink(this.worktreePath(path));
      }
      for (const entry of flat.values()) this.writeWorktreeFile(entry.path, this.objects.read(entry.oid).payload, entry.mode);
      this.readTreeIntoIndex(tree);
    }
    void old;
    return { oid: target, mode };
  }

  tag(name = undefined, options = {}) {
    if (name === undefined) return this.listTags();
    const ref = tagRef(name);
    if (this.refs.resolve(ref) && !options.force) throw new Error(`tag '${name}' already exists`);
    const target = options.target ? this.revParse(options.target) : this.headOid();
    if (!target) throw new Error('cannot tag: no target commit');
    let oid = target;
    if (options.message !== undefined || options.annotated) {
      const targetObject = this.objects.read(target);
      oid = this.objects.writeTag({
        object: target,
        type: targetObject.type,
        tag: name,
        tagger: this.ident(options.tagger),
        message: options.message ?? '',
      });
    }
    this.refs.update(ref, oid, { ident: this.ident(options.tagger), message: `tag: ${name}` });
    return { name, ref, oid, target };
  }

  listTags() {
    return this.refs.listTags().map((entry) => {
      const object = this.objects.read(entry.oid);
      return { ...entry, annotated: object.type === 'tag', target: object.type === 'tag' ? parseTag(object.payload).object : entry.oid };
    });
  }

  deleteTag(name) {
    const ref = tagRef(name);
    const oid = this.refs.resolve(ref);
    if (!oid) throw new Error(`tag '${name}' not found`);
    this.refs.delete(ref);
    return { name, oid };
  }

  diff(options = {}) {
    if (options.from && options.to) return this.diffTrees(this.treeOf(options.from), this.treeOf(options.to), options);
    if (options.staged || options.cached) {
      const head = this.headFlat();
      const indexContent = new Map();
      for (const entry of this.index.list({ stage: 0 })) {
        indexContent.set(entry.path, { ...entry, content: this.objects.read(entry.oid).payload });
      }
      const headContent = new Map();
      for (const entry of head.values()) headContent.set(entry.path, { ...entry, content: this.objects.read(entry.oid).payload });
      return diffMaps(headContent, indexContent, options);
    }
    const indexContent = new Map();
    for (const entry of this.index.list({ stage: 0 })) {
      indexContent.set(entry.path, { ...entry, content: this.objects.read(entry.oid).payload });
    }
    const worktreeContent = new Map();
    for (const entry of this.index.list({ stage: 0 })) {
      if (this.worktreeExists(entry.path)) {
        const stat = this.fs.stat(this.worktreePath(entry.path));
        worktreeContent.set(entry.path, {
          path: entry.path,
          mode: (stat.mode & 0o111) !== 0 ? MODE_EXECUTABLE : MODE_BLOB,
          content: this.readWorktreeFile(entry.path),
        });
      }
    }
    if (options.includeUntracked) {
      for (const path of this.listWorktreeFiles()) {
        if (!worktreeContent.has(path) && !indexContent.has(path)) worktreeContent.set(path, { path, mode: MODE_BLOB, content: this.readWorktreeFile(path) });
      }
    }
    return diffMaps(indexContent, worktreeContent, options);
  }

  treeOf(spec) {
    const oid = this.revParse(spec);
    const object = this.objects.read(oid);
    if (object.type === 'tree') return oid;
    if (object.type === 'commit') return parseCommit(object.payload).tree;
    if (object.type === 'tag') return this.treeOf(parseTag(object.payload).object);
    throw new Error(`object ${oid} has no tree`);
  }

  diffTrees(aTreeOid, bTreeOid, options = {}) {
    const aFlat = flattenTree(this.objects, aTreeOid);
    const bFlat = flattenTree(this.objects, bTreeOid);
    const aContent = new Map([...aFlat.values()].map((entry) => [entry.path, { ...entry, content: this.objects.read(entry.oid).payload }]));
    const bContent = new Map([...bFlat.values()].map((entry) => [entry.path, { ...entry, content: this.objects.read(entry.oid).payload }]));
    return diffMaps(aContent, bContent, options);
  }

  diffText(options = {}) {
    return this.diff(options).map((file) => file.patch).join('');
  }

  merge(spec, options = {}) {
    const theirsOid = readCommit(this.objects, this.revParse(spec)).oid;
    const oursOid = this.headOid();
    if (!oursOid) throw new Error('cannot merge into unborn branch');
    if (isAncestor(this.objects, theirsOid, oursOid)) return { status: 'up-to-date', oid: oursOid, conflicts: [] };
    if (isAncestor(this.objects, oursOid, theirsOid) && !options.noFastForward) {
      const branch = this.currentBranch();
      this.checkout(theirsOid, { force: options.force });
      if (branch) this.refs.setHeadSymbolic(branchRef(branch));
      this.refs.updateHead(theirsOid, { ident: this.ident(options.ident), message: `merge ${spec}: Fast-forward` });
      return { status: 'fast-forward', oid: theirsOid, conflicts: [] };
    }
    const status = this.status();
    if (!options.force && (status.staged.length > 0 || status.unstaged.length > 0)) throw new Error('merge would overwrite local changes');
    const baseOid = mergeBase(this.objects, oursOid, theirsOid);
    const baseTree = baseOid ? readCommit(this.objects, baseOid).commit.tree : EMPTY_TREE_OID;
    const oursTree = readCommit(this.objects, oursOid).commit.tree;
    const theirsTree = readCommit(this.objects, theirsOid).commit.tree;
    const result = mergeTrees(this.objects, baseTree, oursTree, theirsTree, {
      oursLabel: options.oursLabel ?? 'HEAD',
      theirsLabel: options.theirsLabel ?? String(spec),
    });
    const oldFlat = flattenTree(this.objects, oursTree);
    for (const path of oldFlat.keys()) {
      if (!result.merged.has(path) && this.worktreeExists(path)) this.fs.unlink(this.worktreePath(path));
    }
    for (const entry of result.merged.values()) {
      this.writeWorktreeFile(entry.path, this.objects.read(entry.oid).payload, entry.mode);
    }
    this.index.clear();
    const conflictPaths = new Set(result.conflicts.map((conflict) => conflict.path));
    for (const entry of result.merged.values()) {
      if (conflictPaths.has(entry.path)) continue;
      this.index.add({ path: entry.path, mode: entry.mode, oid: entry.oid, size: this.objects.read(entry.oid).payload.length });
    }
    for (const conflict of result.conflicts) {
      this.index.addConflict(
        conflict.path,
        conflict.base ? { ...conflict.base, size: this.objects.read(conflict.base.oid).payload.length } : null,
        conflict.ours ? { ...conflict.ours, size: this.objects.read(conflict.ours.oid).payload.length } : null,
        conflict.theirs ? { ...conflict.theirs, size: this.objects.read(conflict.theirs.oid).payload.length } : null,
      );
    }
    this.saveIndex();
    if (!result.clean) {
      this.fs.writeFile(joinPath(this.gitDir, 'MERGE_HEAD'), `${theirsOid}\n`);
      this.fs.writeFile(joinPath(this.gitDir, 'MERGE_MSG'), `Merge ${spec}\n`);
      return { status: 'conflict', oid: oursOid, base: baseOid, theirs: theirsOid, conflicts: result.conflicts, treeOid: result.treeOid };
    }
    const message = options.message ?? `Merge ${spec}`;
    const oid = this.commit(message, {
      author: options.author,
      committer: options.committer ?? options.ident,
      parents: [oursOid, theirsOid],
      allowEmpty: true,
    });
    return { status: 'merged', oid, base: baseOid, theirs: theirsOid, conflicts: [], treeOid: result.treeOid };
  }

  revParse(spec) {
    if (typeof spec !== 'string' || spec.length === 0) throw new TypeError('rev spec must be non-empty');
    const suffixMatch = /^(.*?)(\^\{\}|\^\{(tree|commit|tag|blob)\}|\^(\d*)|~(\d*))$/.exec(spec);
    if (suffixMatch && suffixMatch[1].length > 0) {
      const base = this.revParse(suffixMatch[1]);
      if (suffixMatch[2].startsWith('^{')) {
        const wanted = suffixMatch[3];
        let current = base;
        while (this.objects.read(current).type === 'tag') current = parseTag(this.objects.read(current).payload).object;
        if (!wanted) return current;
        if (wanted === 'tree') return this.treeOf(current);
        if (wanted === 'commit') return readCommit(this.objects, current).oid;
        if (this.objects.read(current).type !== wanted) throw new Error(`object ${current} is not a ${wanted}`);
        return current;
      }
      if (suffixMatch[2].startsWith('^')) {
        const parentIndex = suffixMatch[4] === '' || suffixMatch[4] === undefined ? 1 : Number(suffixMatch[4]);
        if (parentIndex === 0) return readCommit(this.objects, base).oid;
        const parents = readCommit(this.objects, base).commit.parents;
        if (parentIndex > parents.length) throw new Error(`${spec}: commit has no parent ${parentIndex}`);
        return parents[parentIndex - 1];
      }
      const generations = suffixMatch[5] === '' || suffixMatch[5] === undefined ? 1 : Number(suffixMatch[5]);
      let current = readCommit(this.objects, base).oid;
      for (let i = 0; i < generations; i += 1) {
        const parents = readCommit(this.objects, current).commit.parents;
        if (parents.length === 0) throw new Error(`${spec}: no ancestor ${generations} generations back`);
        current = parents[0];
      }
      return current;
    }
    if (spec.startsWith(':')) {
      const path = assertSafeRelativePath(spec.slice(1));
      const entry = this.index.get(path);
      if (!entry) throw new Error(`path '${path}' is not in the index`);
      return entry.oid;
    }
    if (isOid(spec) && this.objects.has(spec)) return spec;
    const ref = this.refs.lookupRef(spec);
    if (ref?.oid) return ref.oid;
    if (isShortOid(spec)) return this.objects.findByPrefix(spec);
    if (spec === 'HEAD') throw new Error('HEAD does not point at a commit yet');
    throw new Error(`unknown revision: ${spec}`);
  }

  revWalk(options = {}) {
    const walk = new RevWalk(this.objects);
    const starts = options.from ? (Array.isArray(options.from) ? options.from : [options.from]) : [this.headOid()].filter(Boolean);
    for (const start of starts) walk.push(this.revParse(start));
    for (const excluded of options.exclude ?? []) walk.hide(this.revParse(excluded));
    if (options.firstParent) walk.firstParent();
    if (options.maxCount !== undefined) walk.maxCount(options.maxCount);
    return walk;
  }

  mergeBase(a, b) {
    return mergeBase(this.objects, this.revParse(a), this.revParse(b));
  }

  isAncestor(ancestor, descendant) {
    return isAncestor(this.objects, this.revParse(ancestor), this.revParse(descendant));
  }

  packObjects(options = {}) {
    let oids;
    if (options.oids) oids = options.oids.map((oid) => this.revParse(oid));
    else {
      const roots = this.refs.list('refs/').map((entry) => entry.oid);
      if (this.headOid()) roots.push(this.headOid());
      oids = [...this.objects.reachableFrom(roots, { allowMissing: true })];
    }
    const objects = oids.map((oid) => this.objects.read(oid));
    const result = createPack(objects, options);
    const stored = options.store === false ? null : this.objects.storePack(result);
    return { ...result, stored, oids };
  }

  unpackPack(buffer) {
    const reader = this.objects.addPack(buffer);
    let written = 0;
    for (const entry of reader.list()) {
      const object = reader.get(entry.oid);
      this.objects.writeRaw(object.type, object.payload, object.oid);
      written += 1;
    }
    return { count: written, checksum: reader.checksum };
  }

  fsck() {
    const roots = this.refs.list('refs/').map((entry) => entry.oid);
    if (this.headOid()) roots.push(this.headOid());
    const objectResult = this.objects.fsck(roots);
    const problems = [...objectResult.problems];
    try {
      GitIndex.readFrom(this.fs, this.gitDir);
    } catch (error) {
      problems.push({ oid: null, problem: `index: ${error.message}` });
    }
    for (const entry of this.index.list()) {
      if (!this.objects.has(entry.oid)) problems.push({ oid: entry.oid, problem: `index entry ${entry.path} missing object` });
    }
    return { ok: problems.length === 0, problems, checked: objectResult.checked, dangling: objectResult.dangling };
  }

  cloneTo(fs, root, options = {}) {
    const clone = Repository.init(fs, root, { defaultBranch: this.currentBranch() ?? 'main', ident: options.ident });
    for (const oid of this.objects.listAll()) {
      const object = this.objects.read(oid);
      clone.objects.writeRaw(object.type, object.payload, oid);
    }
    for (const entry of this.refs.list('refs/')) clone.refs.update(entry.ref, entry.oid, { reflog: false });
    const branch = this.currentBranch();
    if (branch) clone.refs.setHeadSymbolic(branchRef(branch));
    else if (this.headOid()) clone.refs.setHeadDetached(this.headOid());
    clone.config.set('remote.origin.url', this.root);
    clone.config.set('remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*');
    clone.saveConfig();
    const head = clone.headOid();
    if (head) clone.checkout(head, { force: true, ident: options.ident });
    if (branch) clone.refs.setHeadSymbolic(branchRef(branch));
    return clone;
  }

  stashPush(message = 'WIP') {
    const status = this.status();
    if (status.staged.length === 0 && status.unstaged.length === 0) throw new Error('no local changes to save');
    const head = this.headOid();
    if (!head) throw new Error('cannot stash without HEAD');
    const snapshot = new Map();
    for (const path of this.listWorktreeFiles()) {
      const oid = this.objects.writeBlob(this.readWorktreeFile(path));
      snapshot.set(path, { path, mode: MODE_BLOB, oid });
    }
    for (const entry of this.index.list({ stage: 0 })) if (!snapshot.has(entry.path)) snapshot.set(entry.path, entry);
    const tree = buildTreeFromFlat(this.objects, snapshot);
    const ident = this.ident();
    const oid = this.objects.writeCommit({ tree, parents: [head], author: ident, committer: ident, message });
    const stashRef = 'refs/stash';
    const previous = this.refs.resolve(stashRef);
    const reflogMessage = message;
    this.refs.update(stashRef, oid, { ident, message: reflogMessage });
    void previous;
    this.reset('HEAD', { mode: 'hard' });
    return { oid, message };
  }

  stashPop() {
    const stashOid = this.refs.resolve('refs/stash');
    if (!stashOid) throw new Error('no stash entries found');
    const tree = readCommit(this.objects, stashOid).commit.tree;
    const flat = flattenTree(this.objects, tree);
    for (const entry of flat.values()) {
      this.writeWorktreeFile(entry.path, this.objects.read(entry.oid).payload, entry.mode);
      this.index.add({ path: entry.path, mode: entry.mode, oid: entry.oid, size: this.objects.read(entry.oid).payload.length });
    }
    this.saveIndex();
    this.refs.delete('refs/stash');
    return { oid: stashOid, restored: [...flat.keys()] };
  }

  blame(path, spec = 'HEAD') {
    const normalized = assertSafeRelativePath(path);
    const history = this.log({ from: spec });
    let remaining = null;
    const result = new Map();
    for (const entry of history) {
      const flat = flattenTree(this.objects, entry.tree);
      const file = flat.get(normalized);
      if (!file) continue;
      const lines = this.objects.read(file.oid).payload.toString('utf8').split('\n');
      if (lines[lines.length - 1] === '') lines.pop();
      if (remaining === null) remaining = lines.map((line, index) => ({ line, index }));
      const parentFlat = entry.parents.length > 0
        ? flattenTree(this.objects, readCommit(this.objects, entry.parents[0]).commit.tree)
        : new Map();
      const parentFile = parentFlat.get(normalized);
      const parentLines = parentFile ? this.objects.read(parentFile.oid).payload.toString('utf8').split('\n') : [];
      const parentSet = new Set(parentLines);
      const stillRemaining = [];
      for (const item of remaining) {
        if (!parentFile || !parentSet.has(item.line)) result.set(item.index, { line: item.line, oid: entry.oid, author: entry.author, subject: entry.subject });
        else stillRemaining.push(item);
      }
      remaining = stillRemaining;
      if (remaining.length === 0) break;
    }
    return [...result.entries()].sort(([a], [b]) => a - b).map(([index, value]) => ({ lineNumber: index + 1, ...value }));
  }
}

export function initRepository(fs, root, options) {
  return Repository.init(fs, root, options);
}

export function openRepository(fs, root, options) {
  return Repository.open(fs, root, options);
}

