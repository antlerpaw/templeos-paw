import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  Kernel, bootKernel, VFS, Scheduler, Allocator, IPCManager, Pipe, MessageQueue,
  SignalCenter, PermissionManager, parseMode, formatMode, applySymbolicMode,
  crc32, fnv1a32, checksum, verifyChecksum, canonicalStringify, canonicalParse,
  createSnapshot, verifySnapshot, snapshotToBuffer, snapshotFromBuffer,
  snapshotToBase64, snapshotFromBase64, diffSnapshots,
  createIncrementalSnapshot, applyIncrementalSnapshot, normalizePath,
  KernelError, quantumFor,
} from "../src/kernel/index.mjs";

describe("checksum + canonical serialization", () => {
  test("crc32 known vector", () => {
    assert.equal(crc32("123456789"), 0xcbf43926);
    assert.equal(fnv1a32(""), 0x811c9dc5);
  });
  test("checksum verify detects tampering", () => {
    const c = checksum("sata andagi");
    assert.ok(verifyChecksum("sata andagi", c));
    assert.ok(!verifyChecksum("sata andagj", c));
  });
  test("canonical stringify is key-order independent", () => {
    assert.equal(canonicalStringify({ b: 1, a: { d: 4, c: 3 } }),
      canonicalStringify({ a: { c: 3, d: 4 }, b: 1 }));
    const round = canonicalParse(canonicalStringify({ n: 10n, bytes: new Uint8Array([1, 2, 255]) }));
    assert.equal(round.n, 10n);
    assert.deepEqual([...round.bytes], [1, 2, 255]);
  });
});

describe("permissions", () => {
  test("mode parsing and formatting roundtrip", () => {
    assert.equal(parseMode("755"), 0o755);
    assert.equal(parseMode("rwxr-xr-x"), 0o755);
    assert.equal(formatMode(0o644), "rw-r--r--");
    assert.equal(formatMode(0o4755), "rwsr-xr-x");
    assert.equal(formatMode(0o1777), "rwxrwxrwt");
    assert.equal(applySymbolicMode(0o644, "u+x,g-w,o=r"), 0o744);
    assert.equal(applySymbolicMode(0o777, "a-w"), 0o555);
  });
  test("users, groups, auth", () => {
    const pm = new PermissionManager();
    pm.createGroup("devs");
    const u = pm.createUser("hana", { groups: ["devs", "users"], password: "clouds" });
    assert.ok(u.groupNames.includes("devs"));
    assert.equal(pm.authenticate("hana", "clouds").ok, true);
    assert.equal(pm.authenticate("hana", "wrong").ok, false);
    assert.equal(pm.authenticate("ghost", "x").ok, false);
    pm.setDisabled("hana", true);
    assert.equal(pm.authenticate("hana", "clouds").ok, false);
    assert.throws(() => pm.createUser("hana"), (e) => e.code === "EEXIST");
    assert.throws(() => pm.createUser("Bad Name"), (e) => e.code === "EINVAL");
    assert.throws(() => pm.deleteUser("root"), (e) => e.code === "EPERM");
  });
  test("access decisions: owner/group/other/acl/root", () => {
    const pm = new PermissionManager();
    pm.createGroup("devs");
    const owner = pm.createUser("owner1", { groups: ["devs"] });
    const mate = pm.createUser("mate1", { groups: ["devs"] });
    const outsider = pm.createUser("outsider1");
    const devsGid = pm.resolveGroup("devs").gid;
    const res = { ownerUid: owner.uid, groupGid: devsGid, mode: 0o640, acl: [] };
    assert.ok(pm.checkAccess(owner.uid, res, "write").allowed);
    assert.ok(pm.checkAccess(mate.uid, res, "read").allowed);
    assert.ok(!pm.checkAccess(mate.uid, res, "write").allowed);
    assert.ok(!pm.checkAccess(outsider.uid, res, "read").allowed);
    assert.ok(pm.checkAccess(0, res, "write").allowed);
    assert.ok(!pm.checkAccess(0, res, "execute").allowed); // root needs an x bit
    const aclRes = { ...res, acl: [{ kind: "user", id: outsider.uid, perms: "r" }] };
    assert.ok(pm.checkAccess(outsider.uid, aclRes, "read").allowed);
    const denyRes = { ...res, mode: 0o666, acl: [{ kind: "user", id: outsider.uid, perms: 0 }] };
    assert.ok(!pm.checkAccess(outsider.uid, denyRes, "read").allowed);
  });
  test("capabilities and serialize roundtrip", () => {
    const pm = new PermissionManager();
    pm.createUser("capy", { password: "pw1234" });
    assert.ok(!pm.hasCapability("capy", "CAP_KILL"));
    pm.grantCapability("capy", "CAP_KILL");
    assert.ok(pm.hasCapability("capy", "CAP_KILL"));
    const restored = PermissionManager.deserialize(pm.serialize());
    assert.ok(restored.hasCapability("capy", "CAP_KILL"));
    assert.equal(restored.authenticate("capy", "pw1234").ok, true);
  });
});

describe("VFS", () => {
  test("basic file/dir operations", () => {
    const vfs = new VFS();
    vfs.mkdirp("/home/osaka/docs");
    vfs.writeFile("/home/osaka/docs/note.txt", "hello clouds");
    assert.equal(vfs.readText("/home/osaka/docs/note.txt"), "hello clouds");
    vfs.appendFile("/home/osaka/docs/note.txt", "!");
    assert.equal(vfs.readText("/home/osaka/docs/note.txt"), "hello clouds!");
    assert.deepEqual(vfs.readdir("/home/osaka/docs"), ["note.txt"]);
    assert.ok(vfs.isDirectory("/home/osaka"));
    vfs.rename("/home/osaka/docs/note.txt", "/home/osaka/docs/renamed.txt");
    assert.ok(!vfs.exists("/home/osaka/docs/note.txt"));
    assert.equal(vfs.readText("/home/osaka/docs/renamed.txt"), "hello clouds!");
    vfs.copyFile("/home/osaka/docs/renamed.txt", "/tmp-copy.txt");
    assert.equal(vfs.stat("/tmp-copy.txt").size, 13);
    assert.throws(() => vfs.rmdir("/home/osaka/docs"), (e) => e.code === "ENOTEMPTY");
    assert.throws(() => vfs.readFile("/home"), (e) => e.code === "EISDIR");
    assert.throws(() => vfs.readFile("/nope"), (e) => e.code === "ENOENT");
    assert.equal(vfs.fsck().ok, true);
  });
  test("path normalization", () => {
    assert.equal(normalizePath("/a/b/../c/./d"), "/a/c/d");
    assert.equal(normalizePath("relative", "/home/osaka"), "/home/osaka/relative");
    assert.equal(normalizePath("/../../etc"), "/etc");
  });
  test("symlinks, loops, realpath", () => {
    const vfs = new VFS();
    vfs.mkdir("/etc");
    vfs.writeFile("/etc/motd", "hi");
    vfs.symlink("/etc/motd", "/motd-link");
    assert.equal(vfs.readText("/motd-link"), "hi");
    assert.equal(vfs.readlink("/motd-link"), "/etc/motd");
    assert.equal(vfs.realpath("/motd-link"), "/etc/motd");
    assert.equal(vfs.lstat("/motd-link").type, "symlink");
    vfs.symlink("/loop-b", "/loop-a");
    vfs.symlink("/loop-a", "/loop-b");
    assert.throws(() => vfs.readFile("/loop-a"), (e) => e.code === "ELOOP");
  });
  test("quota enforcement", () => {
    const vfs = new VFS({ quotaBytes: 10 });
    vfs.writeFile("/a", "12345");
    assert.throws(() => vfs.writeFile("/b", "123456"), (e) => e.code === "ENOSPC");
    assert.equal(vfs.df().usedBytes, 5);
  });
  test("chmod/chown/xattr/glob/walk/du", () => {
    const vfs = new VFS();
    vfs.mkdirp("/x/y");
    vfs.writeFile("/x/a.txt", "aa");
    vfs.writeFile("/x/y/b.txt", "bbb");
    vfs.chmod("/x/a.txt", "600");
    assert.equal(vfs.stat("/x/a.txt").mode, 0o600);
    vfs.chmod("/x/a.txt", "g+r");
    assert.equal(vfs.stat("/x/a.txt").mode, 0o640);
    vfs.chown("/x/a.txt", 1000, 100);
    assert.equal(vfs.stat("/x/a.txt").ownerUid, 1000);
    vfs.setxattr("/x/a.txt", "user.mood", "dreamy");
    assert.equal(vfs.getxattr("/x/a.txt", "user.mood"), "dreamy");
    assert.deepEqual(vfs.glob("/x/*.txt"), ["/x/a.txt"]);
    assert.deepEqual(vfs.glob("/x/**/*.txt"), ["/x/y/b.txt"]);
    assert.equal(vfs.du("/x").bytes, 5);
    assert.equal(vfs.find("/x", (e) => e.type === "file").length, 2);
  });
  test("open handles with seek", () => {
    const vfs = new VFS();
    vfs.writeFile("/f", "0123456789");
    const h = vfs.open("/f", "r+");
    assert.equal(new TextDecoder().decode(vfs.readHandle(h, 4)), "0123");
    vfs.seekHandle(h, 0, "set");
    vfs.writeHandle(h, "AB");
    vfs.closeHandle(h);
    assert.equal(vfs.readText("/f"), "AB23456789");
    assert.throws(() => vfs.readHandle(h), (e) => e.code === "EBADF");
  });
  test("journal recovery replays committed, discards torn tail", () => {
    const vfs = new VFS();
    vfs.mkdir("/data");
    vfs.writeFile("/data/a.txt", "first");
    vfs.writeFile("/data/b.txt", "second");
    const journal = structuredClone(vfs.journal);
    const { vfs: recovered, replayed, torn } = VFS.recover(journal);
    assert.equal(replayed, 3);
    assert.equal(torn, false);
    assert.equal(recovered.readText("/data/b.txt"), "second");
    // Tear the last record: b.txt must vanish, a.txt must survive.
    const tornJournal = structuredClone(vfs.journal);
    tornJournal[tornJournal.length - 1].payload = { corrupted: true };
    const r2 = VFS.recover(tornJournal);
    assert.equal(r2.torn, true);
    assert.equal(r2.recovered ?? r2.vfs.readText("/data/a.txt"), "first");
    assert.ok(!r2.vfs.exists("/data/b.txt"));
  });
  test("uncommitted records are discarded on recovery", () => {
    const vfs = new VFS();
    vfs.writeFile("/kept", "yes");
    vfs.journal.push({
      seq: 99, op: "writeFile", committed: false, tick: 0,
      payload: { path: "/lost", dataB64: btoa("no"), opts: {} },
      checksum: checksum(JSON.stringify({ seq: 99, op: "writeFile", payload: { path: "/lost", dataB64: btoa("no"), opts: {} } })),
    });
    const { vfs: recovered, discarded } = VFS.recover(structuredClone(vfs.journal));
    assert.ok(recovered.exists("/kept"));
    assert.ok(!recovered.exists("/lost"));
    assert.ok(discarded >= 1);
  });
  test("serialize roundtrip preserves tree and accounting", () => {
    const vfs = new VFS();
    vfs.mkdirp("/a/b");
    vfs.writeFile("/a/b/f.bin", new Uint8Array([9, 8, 7]));
    vfs.symlink("/a/b/f.bin", "/link");
    const restored = VFS.deserialize(vfs.serialize());
    assert.deepEqual([...restored.readFile("/a/b/f.bin")], [9, 8, 7]);
    assert.equal(restored.readlink("/link"), "/a/b/f.bin");
    assert.equal(restored.fsck().ok, true);
    assert.equal(restored.df().usedBytes, vfs.df().usedBytes);
  });
  test("permission checks via PermissionManager", () => {
    const pm = new PermissionManager();
    const alice = pm.createUser("alice");
    const bob = pm.createUser("bob");
    const vfs = new VFS({ permissions: pm });
    vfs.writeFile("/secret", "shh", { ownerUid: alice.uid, mode: 0o600 });
    assert.equal(vfs.readText("/secret", { user: alice.uid }), "shh");
    assert.throws(() => vfs.readText("/secret", { user: bob.uid }), (e) => e.code === "EACCES");
  });
});

describe("scheduler", () => {
  test("round-robin fairness within a priority band", () => {
    const s = new Scheduler({ baseQuantum: 2 });
    const a = s.spawn("a", { priority: 0 });
    const b = s.spawn("b", { priority: 0 });
    s.tick(40);
    const pa = s.get(a.pid), pb = s.get(b.pid);
    assert.ok(Math.abs(pa.cpuTicks - pb.cpuTicks) <= 2, `${pa.cpuTicks} vs ${pb.cpuTicks}`);
    assert.ok(pa.dispatchCount > 3);
    assert.ok(s.stats().contextSwitches > 5);
  });
  test("higher priority preempts lower", () => {
    const s = new Scheduler({ baseQuantum: 4 });
    const low = s.spawn("low", { priority: 10 });
    s.tick(4);
    const high = s.spawn("high", { priority: -10 });
    const trace = s.tick(8);
    assert.ok(trace.every((t) => t.pid === high.pid), JSON.stringify(trace));
    assert.ok(s.get(low.pid).waitTicks > 0);
  });
  test("sleep and wake", () => {
    const s = new Scheduler();
    const p = s.spawn("sleeper");
    s.sleep(p.pid, 5);
    assert.equal(s.get(p.pid).state, "sleeping");
    s.tick(4);
    assert.equal(s.get(p.pid).state, "sleeping");
    s.tick(2);
    assert.notEqual(s.get(p.pid).state, "sleeping");
  });
  test("aging eventually runs a starved process", () => {
    const s = new Scheduler({ baseQuantum: 2, agingInterval: 4, agingBoost: 2 });
    const hog = s.spawn("hog", { priority: 0 });
    const starved = s.spawn("starved", { priority: 15 });
    s.tick(200);
    assert.ok(s.get(starved.pid).cpuTicks > 0, "aging never dispatched starved process");
    assert.ok(s.get(hog.pid).cpuTicks > s.get(starved.pid).cpuTicks);
  });
  test("exit, zombie, wait, reparenting", () => {
    const s = new Scheduler();
    const parent = s.spawn("parent");
    const child = s.fork(parent.pid);
    s.exit(child.pid, 42);
    assert.equal(s.get(child.pid).state, "zombie");
    const reaped = s.wait(parent.pid);
    assert.equal(reaped.exitCode, 42);
    assert.equal(s.get(child.pid).state, "terminated");
    assert.throws(() => s.wait(parent.pid), (e) => e.code === "ECHILD");
    const orphanParent = s.spawn("dying");
    const orphan = s.fork(orphanParent.pid);
    s.exit(orphanParent.pid, 0);
    assert.equal(s.get(orphan.pid).parentPid, 1);
  });
  test("kill/stop/resume/nice/quantum", () => {
    const s = new Scheduler();
    const p = s.spawn("victim");
    s.kill(p.pid, "SIGSTOP");
    assert.equal(s.get(p.pid).state, "stopped");
    s.kill(p.pid, "SIGCONT");
    assert.equal(s.get(p.pid).state, "ready");
    s.nice(p.pid, 5);
    assert.equal(s.get(p.pid).priority, 5);
    assert.ok(quantumFor(-20) > quantumFor(19));
    s.kill(p.pid, "SIGKILL");
    assert.ok(["zombie", "terminated"].includes(s.get(p.pid).state));
    assert.throws(() => s.kill(1), (e) => e.code === "EPERM");
  });
  test("serialize roundtrip", () => {
    const s = new Scheduler();
    const p = s.spawn("persist", { priority: -3 });
    s.sleep(p.pid, 10);
    s.tick(3);
    const restored = Scheduler.deserialize(s.serialize());
    assert.equal(restored.get(p.pid).state, "sleeping");
    assert.equal(restored.tickCount, s.tickCount);
    restored.tick(10);
    assert.notEqual(restored.get(p.pid).state, "sleeping");
  });
});

describe("allocator", () => {
  test("alloc/free/coalesce/validate", () => {
    const a = new Allocator(4096);
    const x = a.alloc(100, { owner: 2, tag: "x" });
    const y = a.alloc(200, { owner: 2 });
    a.write(x.id, 0, "hello");
    assert.equal(new TextDecoder().decode(a.read(x.id, 0, 5)), "hello");
    a.free(x.id);
    assert.throws(() => a.free(x.id), (e) => e.code === "EINVAL"); // double free
    a.free(y.id);
    assert.equal(a.stats().freeBlocks, 1);
    assert.equal(a.stats().freeBytes, 4096);
    assert.equal(a.validate().ok, true);
  });
  test("strategies pick different blocks", () => {
    const build = (strategy) => {
      const a = new Allocator(8192, { strategy });
      const p1 = a.alloc(1000); const p2 = a.alloc(500); const p3 = a.alloc(2000);
      a.free(p1.id); a.free(p3.id); // holes: 1000 @0, rest large
      const got = a.alloc(400);
      return got.address;
    };
    assert.equal(build("first-fit"), 0);
    assert.equal(build("best-fit"), 0); // 1000-hole is the tightest fit
    assert.ok(build("worst-fit") > 0);  // picks the huge tail block
  });
  test("alignment, calloc zeroing, ENOMEM", () => {
    const a = new Allocator(2048);
    const p = a.alloc(10, { alignment: 256 });
    assert.equal(p.address % 256, 0);
    const z = a.calloc(16, 4);
    assert.ok(a.read(z.id).every((b) => b === 0));
    assert.throws(() => a.alloc(100000), (e) => e.code === "ENOMEM");
    assert.equal(a.stats().failedAllocations, 1);
  });
  test("realloc grow/shrink preserves data", () => {
    const a = new Allocator(8192);
    const p = a.alloc(32, { owner: 7 });
    a.write(p.id, 0, "sata-andagi-data");
    const grown = a.realloc(p.id, 512);
    assert.equal(new TextDecoder().decode(a.read(grown.id, 0, 16)), "sata-andagi-data");
    const shrunk = a.realloc(grown.id, 16);
    assert.equal(shrunk.size, 16);
    assert.equal(a.validate().ok, true);
  });
  test("defragmentation compacts and preserves contents", () => {
    const a = new Allocator(16384, { strategy: "first-fit" });
    const blocks = [];
    for (let i = 0; i < 8; i++) blocks.push(a.alloc(1000, { owner: i }));
    blocks.forEach((b, i) => a.write(b.id, 0, `block-${i}`));
    a.free(blocks[1].id); a.free(blocks[3].id); a.free(blocks[5].id);
    const before = a.stats();
    assert.ok(before.externalFragmentation > 0);
    const report = a.defragment();
    const after = a.stats();
    assert.equal(after.freeBlocks, 1);
    assert.equal(after.externalFragmentation, 0);
    assert.ok(report.movedBlocks > 0);
    assert.equal(new TextDecoder().decode(a.read(blocks[6].id, 0, 7)), "block-6");
    assert.equal(a.validate().ok, true);
    // The compacted heap can now satisfy a big allocation.
    assert.ok(a.alloc(after.largestFreeBlock - 16).size > 0);
  });
  test("leaks, usageByOwner, serialize roundtrip", () => {
    const a = new Allocator(8192);
    a.alloc(100, { owner: 2, tag: "leak" });
    a.alloc(200, { owner: 3 });
    assert.equal(a.leaks(2).length, 1);
    assert.equal(a.usageByOwner()[0].owner, 3);
    const restored = Allocator.deserialize(a.serialize());
    assert.equal(restored.stats().usedBytes, a.stats().usedBytes);
    assert.equal(restored.validate().ok, true);
    assert.equal(restored.freeByOwner(2).freed, 1);
  });
});

describe("IPC", () => {
  test("pipe write/read/EOF/EPIPE/wouldBlock", () => {
    const pipe = new Pipe(1, 64);
    assert.equal(pipe.write("hello").written, 5);
    assert.equal(pipe.readText().text, "hello");
    assert.equal(pipe.read().wouldBlock, true);
    pipe.write("x".repeat(64));
    assert.equal(pipe.write("y").wouldBlock, true);
    pipe.drain();
    pipe.closeWriter();
    assert.equal(pipe.read().eof, true);
    const p2 = new Pipe(2, 64);
    p2.closeReader();
    assert.throws(() => p2.write("boom"), (e) => e.code === "EPIPE");
    // Ring buffer wrap-around
    const p3 = new Pipe(3, 64);
    p3.write("a".repeat(60));
    p3.read(50);
    p3.write("b".repeat(50));
    const data = p3.readText(64).text;
    assert.equal(data, "a".repeat(10) + "b".repeat(50));
  });
  test("signals: handler, ignore, mask/coalesce, uncatchable", () => {
    const sc = new SignalCenter();
    let hits = 0;
    sc.onSignal(5, "SIGUSR1", () => hits++);
    assert.equal(sc.send(5, "SIGUSR1").action, "handler");
    assert.equal(hits, 1);
    sc.onSignal(5, "SIGTERM", "ignore");
    assert.equal(sc.send(5, "SIGTERM").action, "ignored");
    sc.mask(5, "SIGINT");
    assert.equal(sc.send(5, "SIGINT").action, "queued");
    sc.send(5, "SIGINT");
    assert.equal(sc.pending(5).length, 1); // coalesced
    const delivered = sc.unmask(5, "SIGINT");
    assert.equal(delivered[0].action, "terminate");
    assert.throws(() => sc.onSignal(5, "SIGKILL", "ignore"), (e) => e.code === "EINVAL");
    assert.throws(() => sc.mask(5, "SIGSTOP"), (e) => e.code === "EINVAL");
    assert.equal(sc.send(5, 9).action, "terminate");
  });
  test("message queue typing, priority, SysV negative type", () => {
    const q = new MessageQueue(1, { maxMessages: 3 });
    q.send(2, "two-a");
    q.send(1, "one");
    q.send(2, "two-b", { priority: 10 });
    assert.throws(() => q.send(1, "overflow"), (e) => e.code === "EAGAIN");
    assert.equal(q.receive(2).payload, "two-b"); // priority wins within type
    assert.equal(q.receive(-2).payload, "one");  // lowest type <= 2
    assert.equal(q.receive(0).payload, "two-a");
    assert.equal(q.receive(0), null);
    assert.throws(() => q.receive(0, { nonBlocking: true }), (e) => e.code === "ENOMSG");
  });
  test("IPC manager serialize roundtrip", () => {
    const ipc = new IPCManager();
    const pipe = ipc.createPipe(128);
    pipe.write("in-flight");
    const q = ipc.createQueue();
    q.send(1, { hello: "world" });
    ipc.signals.mask(9, "SIGTERM");
    ipc.signals.send(9, "SIGTERM");
    const restored = IPCManager.deserialize(ipc.serialize());
    assert.equal(restored.getPipe(pipe.id).readText().text, "in-flight");
    assert.deepEqual(restored.getQueue(q.id).receive(1).payload, { hello: "world" });
    assert.equal(restored.signals.pending(9).length, 1);
  });
});

describe("snapshot envelope", () => {
  test("create/verify/tamper/compress/incremental/diff", () => {
    const snap = createSnapshot({ a: { x: 1 }, b: [1, 2, 3] }, { createdTick: 7 });
    assert.ok(verifySnapshot(snap).ok);
    const tampered = structuredClone(snap);
    tampered.sections.a.x = 999;
    assert.ok(!verifySnapshot(tampered).ok);
    const { buffer, compressed } = snapshotToBuffer(snap);
    assert.ok(compressed);
    assert.deepEqual(snapshotFromBuffer(buffer).sections, snap.sections);
    const b64 = snapshotToBase64(snap);
    assert.deepEqual(snapshotFromBase64(b64.base64).sections, snap.sections);
    const next = createSnapshot({ a: { x: 2 }, b: [1, 2, 3], c: true });
    const diff = diffSnapshots(snap, next);
    assert.equal(diff.sections.a.status, "modified");
    assert.equal(diff.sections.b.status, "unchanged");
    assert.equal(diff.sections.c.status, "added");
    const inc = createIncrementalSnapshot(snap, next.sections);
    assert.deepEqual(Object.keys(inc.sections).sort(), ["a", "c"]);
    const applied = applyIncrementalSnapshot(snap, inc);
    assert.deepEqual(applied.sections, next.sections);
    assert.throws(() => applyIncrementalSnapshot(next, inc), (e) => e.code === "EINVAL");
  });
  test("v1 migration", () => {
    const v1 = { magic: "TEMPLEOS-PAW-SNAPSHOT", version: 1, parts: { x: 1 } };
    assert.ok(verifySnapshot(v1).ok);
  });
  test("buffer import and export enforce size limits and reject malformed envelopes", () => {
    const snap = createSnapshot({ payload: "x".repeat(2048) });
    assert.throws(() => snapshotToBuffer(snap, { maxExpandedBytes: 100 }), (e) => e.code === "EFBIG");
    const packed = snapshotToBuffer(snap);
    assert.throws(() => snapshotFromBuffer(packed.buffer, { maxStoredBytes: 4 }), (e) => e.code === "EFBIG");
    assert.throws(() => snapshotFromBuffer(packed.buffer, { maxExpandedBytes: 100 }), (e) => e.code === "EIO");
    assert.throws(() => snapshotFromBuffer("not bytes"), (e) => e.code === "EINVAL");
    assert.equal(verifySnapshot({ magic: "TEMPLEOS-PAW-SNAPSHOT", version: 2, sections: [] }).ok, false);
  });
});

describe("kernel integration", () => {
  test("boot seeds filesystem and users", () => {
    const k = bootKernel();
    assert.ok(k.vfs.exists("/etc/motd"));
    assert.equal(k.vfs.readText("/etc/motd-link"), k.vfs.readText("/etc/motd"));
    assert.ok(k.permissions.usersByName.has("osaka"));
    assert.ok(k.lsLong("/etc").some((l) => l.includes("motd")));
    assert.match(k.procFile("/proc/meminfo"), /MemTotal/);
    assert.equal(k.stats().booted, true);
  });
  test("syscalls: file IO through fd table", () => {
    const k = bootKernel();
    const proc = k.spawn("writer", { uid: k.permissions.resolveUser("osaka").uid });
    const fd = k.syscall(proc.pid, "open", { path: "/tmp/hello.txt", flags: "w" });
    k.syscall(proc.pid, "write", { fd, data: "clouds" });
    k.syscall(proc.pid, "close", { fd });
    assert.equal(k.vfs.readText("/tmp/hello.txt"), "clouds");
    const fd2 = k.syscall(proc.pid, "open", { path: "/tmp/hello.txt", flags: "r" });
    assert.equal(new TextDecoder().decode(k.syscall(proc.pid, "read", { fd: fd2 })), "clouds");
    assert.throws(() => k.syscall(proc.pid, "nosuchcall"), (e) => e.code === "ENOSYS");
    assert.equal(k.syscallSafe(proc.pid, "open", { path: "/nope", flags: "r" }).ok, false);
  });
  test("generator tasks run via scheduler and sleep", () => {
    const k = bootKernel();
    k.registerProgram("greeter", function* (ctx) {
      yield ctx.syscall("write", { fd: 1, data: "ohayo " });
      yield ctx.sleep(3);
      yield ctx.syscall("write", { fd: 1, data: "sekai" });
      return 7;
    });
    const proc = k.spawn("greeter", { program: "greeter" });
    const result = k.runUntilIdle(200);
    assert.ok(result.idle);
    assert.equal(k.stdoutOf(proc.pid), ""); // fd table torn down after exit
    const pcb = k.scheduler.get(proc.pid);
    assert.ok(["zombie", "terminated"].includes(pcb.state));
    assert.equal(pcb.exitCode, 7);
  });
  test("stdout captured while task alive; pipe between syscalls", () => {
    const k = bootKernel();
    const proc = k.spawn("piper");
    k.syscall(proc.pid, "write", { fd: 1, data: "to-stdout" });
    assert.equal(k.stdoutOf(proc.pid), "to-stdout");
    const { readFd, writeFd } = k.syscall(proc.pid, "pipe", {});
    k.syscall(proc.pid, "write", { fd: writeFd, data: "through-pipe" });
    const got = k.syscall(proc.pid, "read", { fd: readFd, length: 64 });
    assert.equal(new TextDecoder().decode(got.data), "through-pipe");
    const qid = k.syscall(proc.pid, "msgget", {});
    k.syscall(proc.pid, "msgsnd", { queueId: qid, type: 1, payload: "msg!" });
    assert.equal(k.syscall(proc.pid, "msgrcv", { queueId: qid, type: 1 }).payload, "msg!");
  });
  test("malloc ownership and free on exit", () => {
    const k = bootKernel();
    const proc = k.spawn("allocator-user");
    const block = k.syscall(proc.pid, "malloc", { size: 4096, tag: "buf" });
    assert.equal(k.allocator.leaks(proc.pid).length, 1);
    k.exitProcess(proc.pid, 0);
    assert.equal(k.allocator.leaks(proc.pid).length, 0);
    assert.ok(!k.allocator.isLive(block.id));
  });
  test("kill permission: guest cannot kill root process", () => {
    const k = bootKernel();
    const rootProc = k.spawn("root-daemon", { uid: 0 });
    const guest = k.spawn("guest-shell", { uid: k.permissions.resolveUser("guest").uid });
    assert.throws(() => k.kill(guest.pid, rootProc.pid, "SIGTERM"), (e) => e.code === "EPERM");
    const res = k.kill(1, guest.pid, "SIGTERM");
    assert.equal(res.action, "terminate");
    assert.ok(["zombie", "terminated"].includes(k.scheduler.get(guest.pid).state));
  });
  test("whole-OS snapshot/restore rolls back state", () => {
    const k = bootKernel();
    k.vfs.writeFile("/tmp/before.txt", "before");
    const proc = k.spawn("survivor", { priority: -2 });
    k.syscall(proc.pid, "malloc", { size: 2048 });
    k.runTicks(5);
    const snap = k.snapshot();
    assert.ok(k.verifySnapshot(snap).ok);
    // Mutate everything, then roll back.
    k.vfs.writeFile("/tmp/after.txt", "after");
    k.vfs.unlink("/tmp/before.txt");
    k.exitProcess(proc.pid, 3);
    const diff = k.diffAgainstSnapshot(snap);
    assert.ok(diff.changedSections >= 2);
    k.restore(snap);
    assert.equal(k.vfs.readText("/tmp/before.txt"), "before");
    assert.ok(!k.vfs.exists("/tmp/after.txt"));
    assert.notEqual(k.scheduler.get(proc.pid).state, "zombie");
    assert.equal(k.allocator.leaks(proc.pid).length, 1);
    // Tampered snapshot must be refused.
    const bad = structuredClone(snap);
    bad.sections.vfs.quotaBytes = 1;
    assert.throws(() => k.restore(bad), (e) => e.code === "EIO");
  });
  test("crash + journal recovery through kernel", () => {
    const k = bootKernel();
    k.vfs.writeFile("/tmp/durable.txt", "survive the crash");
    const report = k.crashAndRecover();
    assert.ok(report.replayed >= 1);
    assert.equal(k.vfs.readText("/tmp/durable.txt"), "survive the crash");
    assert.equal(k.stats().booted, true);
  });
  test("errors are KernelError with errno", () => {
    const k = bootKernel();
    try {
      k.vfs.readFile("/missing");
      assert.fail("should throw");
    } catch (e) {
      assert.ok(e instanceof KernelError);
      assert.equal(e.code, "ENOENT");
      assert.equal(e.errno, 2);
    }
  });
});
