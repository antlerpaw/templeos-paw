import assert from "node:assert/strict";
import test from "node:test";
import {
  BlockDevice, PawFS, bytesToHex, chacha20Xor, compressData,
  createFilesystem, decodeDirBlock, decodeInode, decompressData,
  encodeDirBlock, encodeInode, encryptWithPassword, decryptWithPassword,
  inodeLocation, runFsck, sha256,
} from "../src/filesystem/index.mjs";

function fresh(options = {}) {
  return createFilesystem({ rngSeed: 1234, ...options });
}
function codeOf(fn) {
  try {
    fn();
  } catch (error) {
    return error.code;
  }
  return null;
}

test("mkfs, mount, statfs and persistence across remount", () => {
  const { fs, device } = fresh();
  const info = fs.statfs();
  assert.equal(info.blockSize, 1024);
  assert.equal(info.totalBlocks, 2048);
  assert.ok(info.freeBlocks > 1000);
  assert.equal(fs.stat("/").isDirectory, true);
  fs.writeText("/persist.txt", "still here");
  fs.unmount();
  const remounted = PawFS.mount(device, {});
  assert.equal(remounted.readText("/persist.txt"), "still here");
  assert.equal(remounted.lastRecovery.status, "clean");
  assert.ok(remounted.statfs().mountCount >= 2);
});

test("create/read/write/append/seek/truncate via handles and paths", () => {
  const { fs } = fresh();
  fs.writeText("/f.txt", "0123456789");
  assert.equal(fs.readText("/f.txt"), "0123456789");
  fs.appendFile("/f.txt", "ABC");
  assert.equal(fs.readText("/f.txt"), "0123456789ABC");
  fs.writeFile("/f.txt", "xyz", { offset: 3 });
  assert.equal(fs.readText("/f.txt"), "012xyz6789ABC");
  const handle = fs.open("/f.txt", "r+");
  handle.seek(3);
  assert.equal(new TextDecoder().decode(handle.read(3)), "xyz");
  assert.equal(handle.tell(), 6);
  handle.seek(-3, "end");
  assert.equal(new TextDecoder().decode(handle.read()), "ABC");
  handle.truncate(5);
  handle.close();
  assert.equal(fs.readText("/f.txt"), "012xy");
  fs.truncate("/f.txt", 8);
  assert.equal(fs.stat("/f.txt").size, 8);
  assert.deepEqual([...fs.readFile("/f.txt").subarray(5)], [0, 0, 0]);
  assert.equal(codeOf(() => fs.readText("/missing")), "ENOENT");
  assert.equal(codeOf(() => fs.createFile("/f.txt")), "EEXIST");
});

test("directories, dot entries, readdir, rename and rmdir rules", () => {
  const { fs } = fresh();
  fs.mkdirp("/a/b/c");
  fs.writeText("/a/b/c/deep.txt", "deep");
  assert.deepEqual(fs.readdir("/a"), ["b"]);
  assert.deepEqual(
    fs.readdir("/a/b/c", { includeDot: true }).sort(),
    [".", "..", "deep.txt"]);
  const dotDot = fs.readdir("/a/b", { withFileTypes: true });
  assert.equal(dotDot[0].name, "c");
  assert.equal(codeOf(() => fs.rmdir("/a/b")), "ENOTEMPTY");
  assert.equal(codeOf(() => fs.rename("/a", "/a/b/moved")), "EINVAL");
  fs.rename("/a/b", "/a/moved");
  assert.equal(fs.readText("/a/moved/c/deep.txt"), "deep");
  assert.equal(fs.fsck().ok, true);
  fs.chdir("/a/moved");
  assert.equal(fs.getcwd(), "/a/moved");
  assert.equal(fs.readText("c/deep.txt"), "deep");
  fs.chdir("/");
  fs.remove("/a", { recursive: true });
  assert.equal(fs.exists("/a"), false);
  assert.equal(fs.fsck().ok, true);
});

test("hardlinks share inode, symlinks resolve and loops are detected", () => {
  const { fs } = fresh();
  fs.writeText("/orig.txt", "shared");
  fs.link("/orig.txt", "/alias.txt");
  assert.equal(fs.stat("/orig.txt").ino, fs.stat("/alias.txt").ino);
  assert.equal(fs.stat("/orig.txt").links, 2);
  fs.writeText("/alias.txt", "changed");
  assert.equal(fs.readText("/orig.txt"), "changed");
  fs.unlink("/orig.txt");
  assert.equal(fs.readText("/alias.txt"), "changed");
  assert.equal(fs.stat("/alias.txt").links, 1);
  fs.symlink("/alias.txt", "/soft");
  assert.equal(fs.readlink("/soft"), "/alias.txt");
  assert.equal(fs.readText("/soft"), "changed");
  assert.equal(fs.lstat("/soft").isSymlink, true);
  fs.symlink("relative-target.txt", "/dangling");
  assert.equal(fs.exists("/dangling"), true);
  assert.equal(codeOf(() => fs.readText("/dangling")), "ENOENT");
  fs.symlink("/loop2", "/loop1");
  fs.symlink("/loop1", "/loop2");
  assert.equal(codeOf(() => fs.readText("/loop1")), "ELOOP");
  assert.equal(codeOf(() => fs.link("/", "/rootlink")), "EPERM");
  assert.equal(fs.fsck().ok, true);
});

test("permissions, chmod, chown and virtual clock timestamps", () => {
  const { fs } = fresh();
  fs.setTime(1700001000);
  fs.mkdir("/home");
  fs.chown("/home", 1000, 1000);
  fs.setUser({ uid: 1000, gid: 1000, groups: [1000] });
  fs.writeText("/home/secret.txt", "mine");
  fs.chmod("/home/secret.txt", 0o600);
  const info = fs.stat("/home/secret.txt");
  assert.equal(info.modeString, "-rw-------");
  assert.equal(info.uid, 1000);
  assert.ok(info.mtime >= 1700001000);
  fs.setUser({ uid: 1001, gid: 1001, groups: [1001] });
  assert.equal(codeOf(() => fs.readText("/home/secret.txt")), "EACCES");
  assert.equal(codeOf(() => fs.writeText("/home/other.txt", "x")), "EACCES");
  assert.equal(fs.access("/home/secret.txt", 4), false);
  fs.setUser({ uid: 0, gid: 0, groups: [0] });
  assert.equal(fs.readText("/home/secret.txt"), "mine");
  const before = fs.stat("/home/secret.txt").mtime;
  fs.advanceTime(3600);
  fs.utimes("/home/secret.txt", before + 10, before + 20);
  assert.equal(fs.stat("/home/secret.txt").mtime, before + 20);
});

test("indirect and double-indirect blocks with a large file", () => {
  const { fs } = fresh({
    blockSize: 512, totalBlocks: 1024, inodeCount: 128, journalBlocks: 32,
  });
  const data = new Uint8Array(90000);
  for (let i = 0; i < data.length; i++) data[i] = (i * 31 + (i >> 8)) % 256;
  fs.writeFile("/big.bin", data);
  const back = fs.readFile("/big.bin");
  assert.equal(back.length, data.length);
  assert.ok(back.every((value, index) => value === data[index]));
  const info = fs.stat("/big.bin");
  assert.ok(info.indirectBlocks.length >= 3);
  assert.equal(fs.fsck().ok, true);
  fs.truncate("/big.bin", 1000);
  assert.equal(fs.stat("/big.bin").indirectBlocks.length, 0);
  assert.equal(fs.fsck().ok, true);
});

test("sparse files allocate only written blocks", () => {
  const { fs } = fresh();
  fs.writeFile("/sparse", new Uint8Array([65]), { offset: 100000 });
  const info = fs.stat("/sparse");
  assert.equal(info.size, 100001);
  assert.equal(info.blocks.length, 1);
  assert.equal(info.sparse, true);
  assert.ok(info.holeBlocks > 90);
  assert.equal(fs.readFile("/sparse", { offset: 0, length: 4 })
    .every((value) => value === 0), true);
  assert.equal(fs.readFile("/sparse", { offset: 100000 })[0], 65);
  const handle = fs.open("/sparse", "r");
  assert.ok(handle.seekData(0) > 90000);
  assert.equal(handle.seekHole(100000), 100001);
  handle.close();
  assert.equal(fs.fsck().ok, true);
});

test("journal recovery replays a committed transaction after crash", () => {
  const { fs, device } = fresh();
  fs.writeText("/before.txt", "before");
  fs.simulateCrash("after-journal");
  assert.equal(codeOf(() => fs.writeText("/after.txt", "after-data")), "ECRASH");
  const recovered = PawFS.mount(device, {});
  assert.equal(recovered.lastRecovery.status, "replayed");
  assert.equal(recovered.readText("/after.txt"), "after-data");
  assert.equal(recovered.readText("/before.txt"), "before");
  assert.equal(recovered.fsck().ok, true);
});

test("journal recovery discards a torn write", () => {
  const { fs, device } = fresh();
  fs.writeText("/stable.txt", "stable");
  fs.simulateCrash("journal-torn");
  assert.equal(codeOf(() => fs.writeText("/torn.txt", "torn-data")), "ECRASH");
  const recovered = PawFS.mount(device, {});
  assert.equal(recovered.lastRecovery.status, "discarded");
  assert.equal(recovered.exists("/torn.txt"), false);
  assert.equal(recovered.readText("/stable.txt"), "stable");
  assert.equal(recovered.fsck().ok, true);
});

test("journal recovery completes a crash during apply", () => {
  const { fs, device } = fresh();
  fs.writeText("/base.txt", "base");
  fs.simulateCrash("during-apply");
  assert.equal(
    codeOf(() => fs.writeText("/mid.txt", "mid-data-".repeat(50))), "ECRASH");
  const recovered = PawFS.mount(device, {});
  assert.equal(recovered.lastRecovery.status, "replayed");
  assert.equal(recovered.readText("/mid.txt").length, 450);
  assert.equal(recovered.fsck().ok, true);
});

test("fsck reports and repairs bitmap and link-count corruption", () => {
  const { fs, device } = fresh();
  fs.mkdir("/dir");
  fs.writeText("/dir/a.txt", "alpha ".repeat(200));
  fs.writeText("/b.txt", "beta");
  fs.link("/b.txt", "/dir/b-link.txt");
  const layout = fs.layoutInfo();
  const inoA = fs.stat("/dir/a.txt").ino;
  const inoB = fs.stat("/b.txt").ino;
  const blockA = fs.stat("/dir/a.txt").blocks[0];
  fs.unmount();
  const locB = inodeLocation(layout, inoB);
  const inodeBlock = device.readBlock(locB.block);
  const inodeB = decodeInode(inodeBlock, locB.offset);
  inodeB.links = 99;
  inodeBlock.set(encodeInode(inodeB), locB.offset);
  device.writeBlock(locB.block, inodeBlock);
  const bitmap = device.readBlock(1);
  bitmap[1500 >> 3] |= 1 << (1500 & 7);
  bitmap[blockA >> 3] &= ~(1 << (blockA & 7));
  device.writeBlock(1, bitmap);
  const report = runFsck(device, { repair: false });
  assert.equal(report.ok, false);
  const codes = report.issues.map((item) => item.code);
  assert.ok(codes.includes("link-count"));
  assert.ok(codes.includes("block-bitmap-leak"));
  assert.ok(codes.includes("block-bitmap-missing"));
  const fixed = runFsck(device, { repair: true });
  assert.equal(fixed.ok, true);
  assert.deepEqual(fixed.after.issues, []);
  const remounted = PawFS.mount(device, {});
  assert.equal(remounted.readText("/dir/a.txt").length, 1200);
  assert.equal(remounted.stat("/b.txt").links, 2);
  assert.equal(inoA > 0, true);
});

test("fsck repairs directory cycle, dangling entry and orphan inode", () => {
  const { fs, device } = fresh();
  fs.mkdir("/x");
  fs.writeText("/x/f.txt", "data");
  fs.writeText("/orphan.txt", "orphan-data");
  const rootBlock = fs.stat("/").blocks[0];
  const xIno = fs.stat("/x").ino;
  fs.unmount();
  let entries = decodeDirBlock(device.readBlock(rootBlock))
    .map((entry) => ({ inode: entry.inode, name: entry.name, type: entry.type }));
  entries = entries.filter((entry) => entry.name !== "orphan.txt");
  entries.push({ inode: xIno, name: "cycle", type: 2 });
  entries.push({ inode: 200, name: "dangling", type: 1 });
  device.writeBlock(rootBlock, encodeDirBlock(entries, 1024));
  const report = runFsck(device, { repair: false });
  const codes = report.issues.map((item) => item.code);
  assert.ok(codes.includes("directory-cycle"));
  assert.ok(codes.includes("dangling-entry"));
  assert.ok(codes.includes("orphan-inode"));
  const fixed = runFsck(device, { repair: true });
  assert.equal(fixed.ok, true);
  const remounted = PawFS.mount(device, {});
  assert.deepEqual(remounted.readdir("/"), ["x"]);
  assert.equal(remounted.readText("/x/f.txt"), "data");
  assert.equal(remounted.exists("/orphan.txt"), false);
});

test("own SHA-256 and ChaCha20 match published vectors", () => {
  assert.equal(bytesToHex(sha256("abc")),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(bytesToHex(sha256("")),
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  const key = Uint8Array.from({ length: 32 }, (_, i) => i);
  const nonce = new Uint8Array([0, 0, 0, 9, 0, 0, 0, 0x4a, 0, 0, 0, 0]);
  const stream = chacha20Xor(key, nonce, new Uint8Array(64), 1);
  assert.equal(bytesToHex(stream),
    "10f1e7e4d13b5915500fdd1fa32071c4c7d1f4c733c068030422aa9ac3d46c4" +
    "ed2826446079faa0914c2d705d98b02a2b5129cd1de164eb9cbd083e8a2503c4e");
});

test("compression codecs roundtrip and choose smaller payloads", () => {
  const cases = [
    new Uint8Array(0),
    new TextEncoder().encode("abcabcabc".repeat(500)),
    Uint8Array.from({ length: 5000 }, (_, i) => (i * 37 + i * i) % 256),
    new Uint8Array(10000),
    new TextEncoder().encode("the quick brown fox. ".repeat(200)),
  ];
  for (const data of cases) {
    const compressed = compressData(data);
    const restored = decompressData(compressed.data);
    assert.equal(restored.length, data.length);
    assert.ok(restored.every((value, index) => value === data[index]));
  }
  const repetitive = compressData(cases[1]);
  assert.ok(repetitive.compressedSize < repetitive.originalSize / 10);
});

test("transparent per-file compression with stats and rewrite", () => {
  const { fs } = fresh();
  const text = "sata andagi ".repeat(500);
  fs.writeText("/food.txt", text);
  fs.setCompression("/food.txt", true);
  const stats = fs.compressionStats("/food.txt");
  assert.equal(stats.compressed, true);
  assert.ok(stats.storedSize < stats.logicalSize / 5);
  assert.equal(fs.readText("/food.txt"), text);
  fs.appendFile("/food.txt", "more");
  assert.equal(fs.readText("/food.txt"), `${text}more`);
  fs.setCompression("/food.txt", false);
  assert.equal(fs.compressionStats("/food.txt").compressed, false);
  assert.equal(fs.readText("/food.txt"), `${text}more`);
  assert.equal(fs.fsck().ok, true);
});

test("per-file encryption: wrong password, lock, unlock, tamper", () => {
  const { fs, device } = fresh();
  fs.writeText("/secret.txt", "top secret paw plans");
  fs.setEncryption("/secret.txt", "correct horse");
  assert.equal(fs.encryptionInfo("/secret.txt").encrypted, true);
  const storedBlock = fs.stat("/secret.txt").blocks[0];
  const raw = device.readBlock(storedBlock);
  assert.equal(new TextDecoder().decode(raw).includes("top secret"), false);
  fs.lockFile("/secret.txt");
  assert.equal(codeOf(() => fs.readText("/secret.txt")), "EACCES");
  assert.equal(codeOf(() => fs.unlockFile("/secret.txt", "wrong")), "EACCES");
  fs.unlockFile("/secret.txt", "correct horse");
  assert.equal(fs.readText("/secret.txt"), "top secret paw plans");
  const tampered = device.readBlock(storedBlock);
  tampered[80] ^= 0xff;
  device.writeBlock(storedBlock, tampered);
  assert.equal(codeOf(() => fs.readText("/secret.txt")), "EACCES");
  const sealed = encryptWithPassword(new TextEncoder().encode("hello"), "pw");
  assert.equal(new TextDecoder().decode(decryptWithPassword(sealed, "pw")), "hello");
  assert.equal(codeOf(() => decryptWithPassword(sealed, "nope")), "EACCES");
});

test("compressed and encrypted file together, then decrypt", () => {
  const { fs } = fresh();
  const text = "cloud clock ".repeat(300);
  fs.writeText("/both.txt", text);
  fs.setCompression("/both.txt", true);
  fs.setEncryption("/both.txt", "pw123");
  fs.lockFile("/both.txt");
  assert.equal(codeOf(() => fs.readText("/both.txt")), "EACCES");
  fs.unlockFile("/both.txt", "pw123");
  assert.equal(fs.readText("/both.txt"), text);
  fs.removeEncryption("/both.txt", "pw123");
  assert.equal(fs.encryptionInfo("/both.txt").encrypted, false);
  assert.equal(fs.compressionStats("/both.txt").compressed, true);
  assert.equal(fs.readText("/both.txt"), text);
});

test("incremental snapshots: diff, restore, retention, export/import", () => {
  const { fs } = fresh();
  for (let i = 0; i < 5; i++) fs.writeText(`/f${i}.txt`, "x".repeat(2000) + i);
  const first = fs.snapshot("one");
  assert.equal(first.full, true);
  fs.writeText("/f0.txt", "changed");
  fs.unlink("/f1.txt");
  fs.writeText("/new.txt", "new");
  const second = fs.snapshot("two");
  assert.equal(second.full, false);
  assert.ok(second.changedBlocks < first.changedBlocks + 20);
  const diff = fs.diffSnapshots("one", "two");
  assert.ok(diff.added.includes("/new.txt"));
  assert.ok(diff.removed.includes("/f1.txt"));
  assert.ok(diff.changedBlockCount > 0);
  const archive = fs.exportSnapshot("two");
  assert.ok(archive.length > 1000);
  fs.restoreSnapshot("one");
  assert.equal(fs.exists("/f1.txt"), true);
  assert.equal(fs.exists("/new.txt"), false);
  assert.equal(fs.readText("/f0.txt").length, 2001);
  fs.snapshot("three");
  fs.snapshot("four");
  const pruned = fs.pruneSnapshots(2);
  assert.equal(pruned.remaining.length, 2);
  const imported = fs.importSnapshot(archive);
  fs.restoreSnapshot(imported.id);
  assert.equal(fs.exists("/new.txt"), true);
  assert.equal(fs.readText("/f0.txt"), "changed");
  assert.equal(fs.fsck().ok, true);
});

test("defragmentation relocates blocks and preserves contents", () => {
  const { fs } = fresh();
  for (let i = 0; i < 6; i++) fs.writeText(`/d${i}`, String(i).repeat(3000));
  fs.unlink("/d1");
  fs.unlink("/d3");
  fs.writeText("/big", "B".repeat(9000));
  const before = fs.fragmentationReport();
  const bigBefore = before.files.find((file) => file.path === "/big");
  assert.ok(bigBefore.extents > 1);
  const result = fs.defragment();
  assert.ok(result.movedBlocks > 0);
  assert.equal(result.after.fragmentationScore, 0);
  assert.equal(fs.readText("/big"), "B".repeat(9000));
  assert.equal(fs.readText("/d0"), "0".repeat(3000));
  assert.equal(fs.fsck().ok, true);
});

test("walk, find, du and tree report the namespace", () => {
  const { fs } = fresh();
  fs.mkdirp("/src/sub");
  fs.writeText("/src/main.paw", "main");
  fs.writeText("/src/sub/util.paw", "util");
  fs.writeText("/README", "readme");
  assert.deepEqual(fs.find("*.paw").sort(), ["/src/main.paw", "/src/sub/util.paw"]);
  const usage = fs.du("/src");
  assert.equal(usage.files, 2);
  assert.equal(usage.logicalBytes, 8);
  assert.ok(fs.tree("/").includes("main.paw"));
  assert.ok(fs.walk("/").length >= 5);
  assert.equal(fs.checksumFile("/README").length, 64);
});

test("open-unlinked file survives until close", () => {
  const { fs } = fresh();
  fs.writeText("/temp.txt", "temporary");
  const handle = fs.open("/temp.txt", "r");
  fs.unlink("/temp.txt");
  assert.equal(fs.exists("/temp.txt"), false);
  assert.equal(new TextDecoder().decode(handle.read()), "temporary");
  handle.close();
  assert.equal(fs.fsck().ok, true);
});

test("block device rejects bad geometry", () => {
  assert.equal(codeOf(() => new BlockDevice(1000, 1024)), "EINVAL");
  assert.equal(codeOf(() => fresh({ totalBlocks: 64 })), "EINVAL");
});
