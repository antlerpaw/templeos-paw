import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  EMPTY_BLOB_OID,
  EMPTY_TREE_OID,
  GitConfig,
  GitIndex,
  MemoryFS,
  PackIndex,
  PackReader,
  Repository,
  applyDelta,
  applyUnifiedDiff,
  blobOid,
  commitOid,
  createDelta,
  createPack,
  decodeOfsDeltaOffset,
  diffLines,
  encodeOfsDeltaOffset,
  formatUnifiedDiff,
  hashObject,
  myersDiff,
  parseCommit,
  parseTag,
  parseTree,
  serializeCommit,
  serializeTag,
  serializeTree,
  threeWayMergeText,
  treeOid,
} from '../src/git/index.mjs';

const IDENT = { name: 'Osaka', email: 'osaka@example.com', timestamp: 1700000000, tz: '+0100' };

function makeRepo() {
  const fs = new MemoryFS();
  const repo = Repository.init(fs, '/repo', { ident: IDENT });
  return { fs, repo };
}

function commitFile(repo, path, content, message) {
  repo.addContent(path, content);
  return repo.commit(message, { author: IDENT, committer: IDENT });
}

describe('run8 git object hashes', () => {
  test('known blob vectors match real git', () => {
    assert.equal(EMPTY_BLOB_OID, 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
    assert.equal(blobOid('hello world\n'), '3b18e512dba79e4c8300dd08aeb37f8e728b8dad');
    assert.equal(blobOid('hello\n'), 'ce013625030ba8dba906f756967f9e9ca394464a');
    assert.equal(blobOid('test content\n'), 'd670460b4b4aece5915caf5c68d12f560a9fe3e4');
  });

  test('empty tree vector matches real git', () => {
    assert.equal(EMPTY_TREE_OID, '4b825dc642cb6eb9a060e54bf8d69288fbee4904');
    assert.equal(treeOid([]), EMPTY_TREE_OID);
    assert.deepEqual(parseTree(Buffer.alloc(0)), []);
  });

  test('tree serialization roundtrips and sorts directories as name/', () => {
    const entries = [
      { mode: 0o100644, name: 'hello.txt', oid: blobOid('hello world\n') },
      { mode: 0o040000, name: 'dir', oid: EMPTY_TREE_OID },
      { mode: 0o100755, name: 'run.sh', oid: blobOid('#!/bin/sh\n') },
    ];
    const parsed = parseTree(serializeTree(entries));
    assert.deepEqual(parsed.map((entry) => entry.name), ['dir', 'hello.txt', 'run.sh']);
    assert.equal(parsed[0].mode, 0o040000);
    assert.equal(hashObject('tree', serializeTree(entries)), treeOid(entries));
  });

  test('commit hash matches a real git commit vector', () => {
    const { repo } = makeRepo();
    repo.addContent('hello.txt', 'hello world\n');
    repo.addContent('dir/nested.txt', 'nested\n');
    const oid = repo.commit('initial', { author: IDENT, committer: IDENT });
    assert.equal(oid, '724a8fc51abd817705acfbce9cc7c49c2e7564a4');
    const parsed = parseCommit(serializeCommit({ tree: repo.headTreeOid(), parents: [], author: IDENT, committer: IDENT, message: 'initial' }));
    assert.equal(parsed.author.name, 'Osaka');
    assert.equal(parsed.subject, 'initial');
    assert.equal(commitOid({ tree: repo.headTreeOid(), parents: [], author: IDENT, committer: IDENT, message: 'initial' }), oid);
  });

  test('tag objects roundtrip', () => {
    const { repo } = makeRepo();
    const commit = commitFile(repo, 'a.txt', 'a\n', 'first');
    const tag = repo.tag('v1.0', { message: 'release one', tagger: IDENT });
    const object = repo.objects.read(tag.oid);
    assert.equal(object.type, 'tag');
    const parsed = parseTag(object.payload);
    assert.equal(parsed.object, commit);
    assert.equal(parsed.tag, 'v1.0');
    assert.equal(parsed.subject, 'release one');
    assert.equal(serializeTag(parsed).toString(), object.payload.toString());
    assert.equal(repo.revParse('v1.0^{}'), commit);
  });
});

describe('run8 git repository workflow', () => {
  test('init/add/status/commit/log lifecycle', () => {
    const { fs, repo } = makeRepo();
    assert.equal(repo.currentBranch(), 'main');
    assert.equal(fs.readText('/repo/.git/HEAD'), 'ref: refs/heads/main\n');
    repo.writeWorktreeFile('hello.txt', 'hello world\n');
    assert.equal(repo.status().untracked.length, 1);
    repo.add('hello.txt');
    assert.equal(repo.status().staged[0].status, 'added');
    const oid = repo.commit('initial', { author: IDENT, committer: IDENT });
    assert.equal(repo.headOid(), oid);
    assert.equal(repo.status().clean, true);
    const log = repo.log();
    assert.equal(log.length, 1);
    assert.equal(log[0].subject, 'initial');
    repo.writeWorktreeFile('hello.txt', 'changed\n');
    assert.equal(repo.status().unstaged[0].status, 'modified');
    assert.match(repo.diffText(), /-hello world/);
    assert.match(repo.diffText(), /\+changed/);
  });

  test('loose objects are zlib stored at fanout paths and reopen', () => {
    const { fs, repo } = makeRepo();
    const oid = commitFile(repo, 'hello.txt', 'hello world\n', 'initial');
    const blobPath = `/repo/.git/objects/3b/18e512dba79e4c8300dd08aeb37f8e728b8dad`;
    assert.equal(fs.exists(blobPath), true);
    assert.equal(repo.objects.read('3b18e512dba79e4c8300dd08aeb37f8e728b8dad').payload.toString(), 'hello world\n');
    const reopened = Repository.open(fs, '/repo', { ident: IDENT });
    assert.equal(reopened.headOid(), oid);
    assert.equal(reopened.log()[0].subject, 'initial');
    assert.equal(reopened.fsck().ok, true);
  });

  test('branch and checkout switch worktree and index', () => {
    const { repo } = makeRepo();
    commitFile(repo, 'file.txt', 'main\n', 'base');
    repo.branch('feature');
    repo.checkout('feature');
    commitFile(repo, 'file.txt', 'feature\n', 'feature work');
    commitFile(repo, 'only-feature.txt', 'yes\n', 'add feature file');
    repo.checkout('main');
    assert.equal(repo.readWorktreeFile('file.txt').toString(), 'main\n');
    assert.equal(repo.worktreeExists('only-feature.txt'), false);
    assert.deepEqual(repo.listBranches().map((branch) => branch.name), ['feature', 'main']);
    repo.checkout('feature');
    assert.equal(repo.readWorktreeFile('file.txt').toString(), 'feature\n');
    assert.equal(repo.worktreeExists('only-feature.txt'), true);
    assert.equal(repo.status().clean, true);
  });

  test('checkout refuses to overwrite dirty changes', () => {
    const { repo } = makeRepo();
    commitFile(repo, 'file.txt', 'one\n', 'base');
    repo.branch('other');
    repo.writeWorktreeFile('file.txt', 'dirty\n');
    assert.throws(() => repo.checkout('other'), /overwrite local changes/);
    repo.checkout('other', { force: true });
    assert.equal(repo.readWorktreeFile('file.txt').toString(), 'one\n');
  });

  test('detached HEAD, revParse suffixes and short oid', () => {
    const { repo } = makeRepo();
    const first = commitFile(repo, 'a.txt', '1\n', 'first');
    const second = commitFile(repo, 'a.txt', '2\n', 'second');
    assert.equal(repo.revParse('HEAD'), second);
    assert.equal(repo.revParse('HEAD^'), first);
    assert.equal(repo.revParse('HEAD~1'), first);
    assert.equal(repo.revParse(second.slice(0, 8)), second);
    assert.equal(repo.revParse('HEAD^{tree}'), repo.headTreeOid());
    repo.checkout(first);
    assert.equal(repo.currentBranch(), null);
    assert.equal(repo.readWorktreeFile('a.txt').toString(), '1\n');
  });

  test('log revwalk supports maxCount, firstParent and grep', () => {
    const { repo } = makeRepo();
    commitFile(repo, 'a.txt', '1\n', 'alpha');
    commitFile(repo, 'a.txt', '2\n', 'beta');
    commitFile(repo, 'a.txt', '3\n', 'gamma alpha');
    assert.equal(repo.log({ maxCount: 2 }).length, 2);
    assert.deepEqual(repo.log({ grep: 'alpha' }).map((entry) => entry.subject), ['gamma alpha', 'alpha']);
    assert.equal(repo.revWalk({ firstParent: true }).list().length, 3);
    assert.equal(repo.isAncestor('HEAD~2', 'HEAD'), true);
    assert.equal(repo.isAncestor('HEAD', 'HEAD~2'), false);
  });

  test('remove, mv and reset modes', () => {
    const { repo } = makeRepo();
    commitFile(repo, 'old.txt', 'data\n', 'base');
    repo.mv('old.txt', 'new.txt');
    assert.equal(repo.worktreeExists('new.txt'), true);
    repo.commit('rename', { author: IDENT, committer: IDENT });
    repo.remove('new.txt');
    assert.equal(repo.worktreeExists('new.txt'), false);
    assert.equal(repo.status().staged[0].status, 'deleted');
    repo.reset('HEAD', { mode: 'hard' });
    assert.equal(repo.worktreeExists('new.txt'), true);
    assert.equal(repo.status().clean, true);
  });
});

describe('run8 git index, refs and config', () => {
  test('index format v2 roundtrips entries, stages and extensions', () => {
    const index = new GitIndex();
    index.add({ path: 'dir/nested.txt', oid: blobOid('nested\n'), mode: 0o100644, size: 7, mtimeSec: 1700000000 });
    index.add({ path: 'hello.txt', oid: blobOid('hello world\n'), mode: 0o100755, size: 12 });
    index.setExtension('TREE', Buffer.from('cache-bytes'));
    const buffer = index.serialize();
    assert.equal(buffer.subarray(0, 4).toString(), 'DIRC');
    assert.equal(buffer.readUInt32BE(4), 2);
    assert.equal(buffer.readUInt32BE(8), 2);
    const parsed = GitIndex.parse(buffer);
    assert.deepEqual(parsed.paths(), ['dir/nested.txt', 'hello.txt']);
    assert.equal(parsed.get('hello.txt').mode, 0o100755);
    assert.equal(parsed.getExtension('TREE').toString(), 'cache-bytes');
    const corrupted = Buffer.from(buffer);
    corrupted[20] ^= 0xff;
    assert.throws(() => GitIndex.parse(corrupted), /checksum mismatch/);
  });

  test('index conflict stages are preserved', () => {
    const index = new GitIndex();
    index.addConflict(
      'conflict.txt',
      { oid: blobOid('base\n'), mode: 0o100644 },
      { oid: blobOid('ours\n'), mode: 0o100644 },
      { oid: blobOid('theirs\n'), mode: 0o100644 },
    );
    const parsed = GitIndex.parse(index.serialize());
    assert.equal(parsed.hasConflicts(), true);
    assert.deepEqual(parsed.getAllStages('conflict.txt').map((entry) => entry.stage), [1, 2, 3]);
    assert.deepEqual(parsed.conflictedPaths(), ['conflict.txt']);
  });

  test('refs, packed-refs and reflog', () => {
    const { repo } = makeRepo();
    const first = commitFile(repo, 'a.txt', '1\n', 'first');
    const second = commitFile(repo, 'a.txt', '2\n', 'second');
    assert.equal(repo.refs.resolve('refs/heads/main'), second);
    const reflog = repo.refs.readReflog('HEAD');
    assert.equal(reflog.length, 2);
    assert.equal(reflog[1].oldOid, first);
    assert.equal(reflog[1].newOid, second);
    repo.refs.packRefs();
    assert.equal(repo.refs.resolve('refs/heads/main'), second);
    assert.equal(repo.listBranches()[0].oid, second);
    assert.throws(() => repo.refs.update('refs/heads/bad..name', second), /invalid ref/);
  });

  test('config parser handles sections, subsections, quotes and types', () => {
    const config = GitConfig.parse([
      '[core]',
      '\tbare = false',
      '\trepositoryformatversion = 0',
      '[user]',
      '\tname = Osaka ; comment',
      '\temail = "osaka@example.com"',
      '[remote "origin"]',
      '\turl = https://example.com/repo.git',
      '\tfetch = +refs/heads/*:refs/remotes/origin/*',
      '[alias]',
      '\tst = status',
      '\tst = status --short',
      '[feature]',
      '\tenabled',
      '\tsize = 2k',
      '',
    ].join('\n'));
    assert.equal(config.getBool('core.bare'), false);
    assert.equal(config.get('user.name'), 'Osaka');
    assert.equal(config.get('remote.origin.url'), 'https://example.com/repo.git');
    assert.deepEqual(config.getAll('alias.st'), ['status', 'status --short']);
    assert.equal(config.getBool('feature.enabled'), true);
    assert.equal(config.getInt('feature.size'), 2048);
    config.set('user.name', 'Osaka Ayumu');
    const reparsed = GitConfig.parse(config.serialize());
    assert.equal(reparsed.get('user.name'), 'Osaka Ayumu');
    assert.equal(reparsed.get('remote.origin.fetch'), '+refs/heads/*:refs/remotes/origin/*');
  });
});

describe('run8 git diff and merge', () => {
  test('Myers diff produces minimal edit script', () => {
    const ops = diffLines('a\nb\nc\nd\n', 'a\nx\nc\ne\n');
    assert.deepEqual(ops.map((op) => `${op.type}:${op.value}`), ['eq:a', 'del:b', 'add:x', 'eq:c', 'del:d', 'add:e']);
    assert.equal(myersDiff([1, 2, 3], [2, 3, 4]).filter((op) => op.type !== 'eq').length, 2);
  });

  test('unified diff formats and applies as a patch', () => {
    const before = 'one\ntwo\nthree\nfour\nfive\n';
    const after = 'one\nTWO\nthree\nfour\nfive\nsix\n';
    const patch = formatUnifiedDiff(before, after, { aLabel: 'a/file.txt', bLabel: 'b/file.txt' });
    assert.match(patch, /--- a\/file\.txt/);
    assert.match(patch, /@@ -1,5 \+1,6 @@/);
    assert.equal(applyUnifiedDiff(before, patch), after);
  });

  test('three-way text merge auto-merges disjoint changes', () => {
    const result = threeWayMergeText('a\nb\nc\nd\ne\n', 'A\nb\nc\nd\ne\n', 'a\nb\nc\nd\nE\n');
    assert.equal(result.clean, true);
    assert.equal(result.text, 'A\nb\nc\nd\nE\n');
  });

  test('three-way text merge reports conflicts with markers', () => {
    const result = threeWayMergeText('a\nb\nc\n', 'a\nours\nc\n', 'a\ntheirs\nc\n', { oursLabel: 'HEAD', theirsLabel: 'feature' });
    assert.equal(result.clean, false);
    assert.equal(result.conflicts.length, 1);
    assert.match(result.text, /<<<<<<< HEAD/);
    assert.match(result.text, /=======/);
    assert.match(result.text, />>>>>>> feature/);
  });

  test('repository merge creates a merge commit for divergent branches', () => {
    const { repo } = makeRepo();
    commitFile(repo, 'shared.txt', 'base\n', 'base');
    repo.branch('feature');
    repo.checkout('feature');
    commitFile(repo, 'feature.txt', 'feature\n', 'feature work');
    repo.checkout('main');
    commitFile(repo, 'main.txt', 'main\n', 'main work');
    const result = repo.merge('feature', { ident: IDENT });
    assert.equal(result.status, 'merged');
    assert.equal(repo.log()[0].parents.length, 2);
    assert.equal(repo.worktreeExists('feature.txt'), true);
    assert.equal(repo.worktreeExists('main.txt'), true);
    assert.equal(repo.status().clean, true);
    assert.equal(repo.merge('feature').status, 'up-to-date');
  });

  test('repository merge conflict leaves stages and markers', () => {
    const { repo } = makeRepo();
    commitFile(repo, 'file.txt', 'base\n', 'base');
    repo.branch('feature');
    repo.checkout('feature');
    commitFile(repo, 'file.txt', 'theirs\n', 'theirs');
    repo.checkout('main');
    commitFile(repo, 'file.txt', 'ours\n', 'ours');
    const result = repo.merge('feature', { ident: IDENT });
    assert.equal(result.status, 'conflict');
    assert.equal(result.conflicts[0].path, 'file.txt');
    assert.deepEqual(repo.index.getAllStages('file.txt').map((entry) => entry.stage), [1, 2, 3]);
    assert.match(repo.readWorktreeFile('file.txt').toString(), /<<<<<<< HEAD/);
    repo.addContent('file.txt', 'resolved\n');
    const resolved = repo.commit('resolve merge', { author: IDENT, committer: IDENT });
    assert.equal(typeof resolved, 'string');
    assert.equal(repo.status().clean, true);
  });

  test('fast-forward merge moves branch pointer', () => {
    const { repo } = makeRepo();
    commitFile(repo, 'a.txt', '1\n', 'base');
    repo.branch('feature');
    repo.checkout('feature');
    const tip = commitFile(repo, 'a.txt', '2\n', 'ahead');
    repo.checkout('main');
    const result = repo.merge('feature', { ident: IDENT });
    assert.equal(result.status, 'fast-forward');
    assert.equal(repo.headOid(), tip);
    assert.equal(repo.currentBranch(), 'main');
    assert.equal(repo.readWorktreeFile('a.txt').toString(), '2\n');
  });
});

describe('run8 git packfiles', () => {
  test('delta encode/decode roundtrips inserts and copies', () => {
    const base = Buffer.from('the quick brown fox jumps over the lazy dog. '.repeat(20));
    const target = Buffer.from(`PREFIX ${base.toString().replace('brown', 'red')} SUFFIX`);
    const delta = createDelta(base, target);
    assert.ok(delta.length < target.length);
    assert.deepEqual(applyDelta(base, delta), target);
    assert.deepEqual(applyDelta(Buffer.alloc(0), createDelta(Buffer.alloc(0), Buffer.from('new'))), Buffer.from('new'));
    assert.deepEqual(applyDelta(base, createDelta(base, Buffer.alloc(0))), Buffer.alloc(0));
  });

  test('ofs-delta offset varint roundtrips', () => {
    for (const value of [1, 127, 128, 255, 4096, 123456, 10000000]) {
      assert.equal(decodeOfsDeltaOffset(encodeOfsDeltaOffset(value)).value, value);
    }
  });

  test('packfile roundtrip with deltas and index lookup', () => {
    let big = '';
    for (let i = 0; i < 200; i += 1) big += `line ${i} ${(i * 2654435761) % 100000} sata andagi cloud\n`;
    const changed = big.replace('line 100', 'line ONE HUNDRED');
    const objects = [
      { type: 'blob', payload: Buffer.from(big) },
      { type: 'blob', payload: Buffer.from(changed) },
      { type: 'blob', payload: Buffer.from('hello world\n') },
      { type: 'tree', payload: Buffer.alloc(0) },
    ];
    const packed = createPack(objects);
    assert.equal(packed.pack.subarray(0, 4).toString(), 'PACK');
    assert.equal(packed.pack.readUInt32BE(4), 2);
    assert.equal(packed.count, 4);
    const reader = new PackReader(packed.pack);
    assert.equal(reader.verify().ok, true);
    for (const object of objects) {
      const oid = hashObject(object.type, object.payload);
      assert.deepEqual(reader.get(oid).payload, object.payload);
    }
    assert.ok(reader.list().some((entry) => entry.baseOid !== null), 'expected at least one delta entry');
    const index = new PackIndex(packed.index);
    assert.equal(index.count, 4);
    for (const entry of reader.list()) {
      const found = index.lookup(entry.oid);
      assert.equal(found.offset, entry.offset);
    }
    assert.equal(index.lookup(blobOid('not in pack')), null);
  });

  test('repository packObjects stores pack and objects stay readable from pack', () => {
    const { fs, repo } = makeRepo();
    commitFile(repo, 'hello.txt', 'hello world\n', 'initial');
    commitFile(repo, 'hello.txt', 'hello again\n', 'second');
    const packed = repo.packObjects();
    assert.ok(packed.count >= 5);
    assert.equal(fs.exists(packed.stored.packPath), true);
    assert.equal(fs.exists(packed.stored.indexPath), true);
    for (const oid of repo.objects.listLoose()) repo.objects.deleteLoose(oid);
    repo.objects.clearCache();
    assert.equal(repo.log().length, 2);
    assert.equal(repo.readWorktreeFile('hello.txt').toString(), 'hello again\n');
    const reopened = Repository.open(fs, '/repo', { ident: IDENT });
    assert.equal(reopened.log().length, 2);
    assert.equal(reopened.fsck().ok, true);
  });

  test('corrupt packfile is rejected by checksum', () => {
    const packed = createPack([{ type: 'blob', payload: Buffer.from('hello world\n') }]);
    const corrupted = Buffer.from(packed.pack);
    corrupted[16] ^= 0xff;
    assert.throws(() => new PackReader(corrupted), /checksum mismatch/);
  });
});

describe('run8 git in-memory filesystem', () => {
  test('MemoryFS supports nested files, rename, walk and snapshot', () => {
    const fs = new MemoryFS({ '/a/b.txt': 'bee', '/a/c/d.txt': 'dee' });
    assert.deepEqual(fs.readdir('/a'), ['b.txt', 'c']);
    assert.equal(fs.readText('/a/b.txt'), 'bee');
    fs.rename('/a/b.txt', '/a/moved.txt');
    assert.equal(fs.exists('/a/b.txt'), false);
    assert.deepEqual(fs.listFiles('/a'), ['/a/c/d.txt', '/a/moved.txt']);
    const restored = MemoryFS.fromSnapshot(fs.snapshot());
    assert.equal(restored.readText('/a/moved.txt'), 'bee');
    fs.rm('/a', { recursive: true });
    assert.equal(fs.exists('/a'), false);
  });

  test('cloneTo copies objects, refs and worktree', () => {
    const { repo } = makeRepo();
    commitFile(repo, 'hello.txt', 'hello world\n', 'initial');
    repo.branch('feature');
    const cloneFs = new MemoryFS();
    const clone = repo.cloneTo(cloneFs, '/clone', { ident: IDENT });
    assert.equal(clone.headOid(), repo.headOid());
    assert.equal(clone.readWorktreeFile('hello.txt').toString(), 'hello world\n');
    assert.deepEqual(clone.listBranches().map((branch) => branch.name), ['feature', 'main']);
    assert.equal(clone.config.get('remote.origin.url'), '/repo');
  });
});
