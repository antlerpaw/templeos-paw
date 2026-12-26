import test from "node:test";
import assert from "node:assert/strict";
import {
  BackupReplica,
  ChunkStore,
  ConflictStrategy,
  InMemoryTransport,
  KeyRing,
  LwwMap,
  MerkleTree,
  OrSet,
  RgaText,
  SparseMerkleTree,
  VectorClock,
  applyTextDiff,
  base64Decode,
  base64Encode,
  bytesToHex,
  chacha20Block,
  chacha20Xor,
  contentDefinedChunks,
  createReplicaPair,
  deriveKey,
  diffManifests,
  generateMasterKey,
  hexToBytes,
  hmacSha256,
  manifestForBytes,
  openText,
  pbkdf2Sha256,
  planRetention,
  resolveFileConflict,
  sealText,
  seededRng,
  sha256Hex,
  syncUntilConverged,
  utf8Decode,
  utf8Encode,
  verifyChunk,
  verifyMerkleProof,
} from "../src/sync/index.mjs";

test("sha256 known vectors and streaming", () => {
  assert.equal(sha256Hex(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  assert.equal(sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(
    sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
    "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
  );
  const long = "a".repeat(100000);
  assert.equal(sha256Hex(long).length, 64);
  assert.equal(utf8Decode(utf8Encode("sata andagi ☁️ żółć")), "sata andagi ☁️ żółć");
  assert.equal(bytesToHex(hexToBytes("00ff10")), "00ff10");
  assert.equal(base64Decode(base64Encode(utf8Encode("hello?"), true)).length, 6);
  assert.equal(bytesToHex(hmacSha256("key", "The quick brown fox jumps over the lazy dog")),
    "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8");
  assert.equal(pbkdf2Sha256("password", "salt", 1, 32).length, 32);
});

test("vector clock relations merge diff", () => {
  const a = new VectorClock();
  a.tick("alice");
  a.tick("alice");
  const b = new VectorClock({ alice: 1, bob: 3 });
  assert.equal(a.compare(b), "concurrent");
  assert.equal(a.merged(b).toJSON().alice, 2);
  assert.equal(a.merged(b).toJSON().bob, 3);
  assert.deepEqual(a.diff(b).missing, { bob: 3 });
  const c = VectorClock.decode(a.encode());
  assert.ok(c.equals(a));
  assert.ok(new VectorClock({ a: 2 }).dominates(new VectorClock({ a: 1 })));
});

test("lww map concurrent merge converges deterministically", () => {
  const a = new LwwMap("alice");
  const b = new LwwMap("bob");
  a.set("title", "from alice");
  b.set("title", "from bob");
  a.set("only-a", 1);
  b.set("only-b", 2);
  const aCopy = a.clone("alice");
  const bCopy = b.clone("bob");
  a.merge(bCopy);
  b.merge(aCopy);
  assert.equal(a.get("title"), b.get("title"));
  assert.equal(a.get("only-b"), 2);
  assert.equal(b.get("only-a"), 1);
  a.delete("title");
  b.merge(a);
  assert.equal(b.get("title"), undefined);
  assert.ok(a.deltaSince(new VectorClock()).length >= 2);
});

test("or-set add-wins over concurrent remove", () => {
  const a = new OrSet("alice");
  const b = new OrSet("bob");
  a.add("x");
  b.merge(a);
  assert.ok(b.has("x"));
  b.remove("x");
  a.add("x");
  a.merge(b);
  b.merge(a);
  assert.ok(a.has("x"));
  assert.ok(b.has("x"));
  b.remove("x");
  a.merge(b);
  assert.equal(a.has("x"), false);
  a.add({ nested: [1, 2] });
  assert.ok(a.has({ nested: [1, 2] }));
});

test("rga concurrent inserts converge and delete", () => {
  const a = RgaText.fromString("alice", "hello");
  const b = new RgaText("bob");
  b.merge(a);
  assert.equal(b.toString(), "hello");
  a.insert(5, " A");
  b.insert(5, " B");
  const aState = a.toJSON();
  const bState = b.toJSON();
  a.merge(bState);
  b.merge(aState);
  assert.equal(a.toString(), b.toString());
  assert.ok(a.toString().startsWith("hello "));
  a.delete(0, 1);
  b.merge(a);
  assert.equal(b.toString(), a.toString());
  const c = new RgaText("carol");
  applyTextDiff(c, "sata andagi");
  assert.equal(c.toString(), "sata andagi");
  applyTextDiff(c, "sata cloud andagi");
  assert.equal(c.toString(), "sata cloud andagi");
});

test("chunk store dedup manifest cdc gc", () => {
  const store = new ChunkStore({ chunkSize: 64 });
  const data = utf8Encode("abcd".repeat(100));
  const first = store.storeFile(data);
  const second = store.storeFile(data);
  assert.ok(second.deduplicated > 0);
  assert.deepEqual(store.readFile(first.manifest), data);
  assert.ok(verifyChunk(first.manifest.chunks[0].id, store.get(first.manifest.chunks[0].id)));
  const manifest = manifestForBytes(data, 64);
  assert.equal(diffManifests(manifest, first.manifest).identical, true);
  const pieces = contentDefinedChunks(data, { minSize: 64, maxSize: 512 });
  assert.ok(pieces.length >= 1);
  assert.equal(pieces.reduce((n, p) => n + p.length, 0), data.length);
  const orphan = store.put(utf8Encode("orphan"));
  const gc = store.garbageCollect();
  assert.ok(gc.removed.includes(orphan.id));
  assert.equal(store.verifyAll().ok, true);
  const restored = ChunkStore.fromJSON(store.toJSON());
  assert.deepEqual(restored.readFile(first.manifest), data);
});

test("merkle proofs sparse and diff", () => {
  const tree = MerkleTree.fromData(["a", "b", "c", "d", "e"]);
  for (let i = 0; i < tree.size(); i++) {
    assert.ok(verifyMerkleProof(tree.proof(i), tree.root()));
  }
  const other = MerkleTree.fromData(["a", "b", "X", "d", "e"]);
  assert.deepEqual(tree.diff(other).differingIndices, [2]);
  const sparse = new SparseMerkleTree(12);
  sparse.setData("notes.txt", "hello");
  sparse.setData("photo.bin", "xyz");
  const proof = sparse.proof("notes.txt");
  assert.ok(sparse.verifyProof(proof));
  assert.equal(sparse.proof("missing").present, false);
  assert.ok(sparse.verifyProof(sparse.proof("missing")));
});

test("chacha20 known block and sealed box tamper detection", () => {
  const key = hexToBytes("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f");
  const nonce = hexToBytes("000000090000004a00000000");
  const block = chacha20Block(key, nonce, 1);
  assert.equal(bytesToHex(block.subarray(0, 16)), "10f1e7e4d13b5915500fdd1fa32071c4");
  const cipher = chacha20Xor(key, nonce, utf8Encode("hello world hello"), 1);
  assert.equal(utf8Decode(chacha20Xor(key, nonce, cipher, 1)), "hello world hello");
  const master = deriveKey("correct horse", "salt-123", 100);
  const sealed = sealText(master, "secret sata", { rng: seededRng("test") });
  assert.equal(openText(master, sealed), "secret sata");
  const tampered = { ...sealed, ciphertext: base64Encode(utf8Encode("tampered!!"), true) };
  assert.throws(() => openText(master, tampered), /authentication failed/);
  const ring = new KeyRing();
  ring.addKey(generateMasterKey(seededRng("k1")));
  const boxed = ring.seal(utf8Encode("ring data"));
  assert.equal(utf8Decode(ring.open(boxed)), "ring data");
  ring.rotate(generateMasterKey(seededRng("k2")));
  const reboxed = ring.reencrypt(boxed);
  assert.equal(utf8Decode(ring.open(reboxed)), "ring data");
});

test("backup replica sync files crdt notes tags", () => {
  const [a, b] = createReplicaPair("alice", "bob", { chunkSize: 64 });
  a.putTextFile("notes/readme.txt", "hello from alice ".repeat(20));
  a.addTag("important");
  a.setMetadata("owner", "alice");
  a.editNotes("cloud clock");
  b.putTextFile("photos/meta.txt", "bob file");
  b.addTag("bob-tag");
  const result = syncUntilConverged(a, b);
  assert.equal(result.converged, true);
  assert.equal(b.getTextFile("notes/readme.txt"), "hello from alice ".repeat(20));
  assert.equal(a.getTextFile("photos/meta.txt"), "bob file");
  assert.ok(a.tags().includes("bob-tag"));
  assert.ok(b.tags().includes("important"));
  assert.equal(b.notes(), "cloud clock");
  assert.equal(b.getMetadata("owner"), "alice");
  assert.equal(a.merkleRoot(), b.merkleRoot());
});

test("snapshot restore retention and gc", () => {
  let now = 1700000000000;
  const replica = new BackupReplica("alice", { chunkSize: 64, now: () => now });
  replica.putTextFile("a.txt", "version one");
  const snap1 = replica.createSnapshot("v1", { createdAt: now });
  now += 86400000;
  replica.putTextFile("a.txt", "version two longer");
  replica.putTextFile("b.txt", "new file");
  const snap2 = replica.createSnapshot("v2", { createdAt: now });
  assert.notEqual(snap1.id, snap2.id);
  replica.restoreSnapshot(snap1.id);
  assert.equal(replica.getTextFile("a.txt"), "version one");
  assert.equal(replica.getTextFile("b.txt"), undefined);
  const plan = planRetention(replica.snapshotStore.listSnapshots(), {
    now: now + 10 * 86400000,
    keepLast: 1,
    keepDaily: 0,
    keepWeekly: 0,
    keepMonthly: 0,
  });
  assert.ok(plan.keep.includes(snap2.id));
  const retention = replica.applyRetention({
    now: now + 10 * 86400000,
    keepLast: 1,
    keepDaily: 0,
    keepWeekly: 0,
    keepMonthly: 0,
  });
  assert.ok(retention.deleted.length >= 1 || retention.kept.length >= 1);
});

test("conflict resolution strategies", () => {
  const local = {
    path: "f.txt",
    manifest: { hash: "aaa" },
    clock: { alice: 1 },
    stamp: { lamport: 2, nodeId: "alice" },
    nodeId: "alice",
  };
  const remote = {
    path: "f.txt",
    manifest: { hash: "bbb" },
    clock: { bob: 1 },
    stamp: { lamport: 2, nodeId: "bob" },
    nodeId: "bob",
  };
  assert.equal(resolveFileConflict(local, remote, ConflictStrategy.LastWriterWins).action, "take-remote");
  assert.equal(resolveFileConflict(local, remote, ConflictStrategy.PreferLocal).action, "keep-local");
  const both = resolveFileConflict(local, remote, ConflictStrategy.KeepBoth);
  assert.equal(both.action, "keep-both");
  assert.ok(both.conflictCopy.path.includes("conflict-bob"));
});

test("concurrent file edits sync deterministically with conflict log", () => {
  const [a, b] = createReplicaPair("alice", "bob", { chunkSize: 64 });
  a.putTextFile("shared.txt", "base");
  a.syncWith(b);
  a.putTextFile("shared.txt", "alice edit");
  b.putTextFile("shared.txt", "bob edit");
  const result = syncUntilConverged(a, b);
  assert.equal(a.getTextFile("shared.txt"), b.getTextFile("shared.txt"));
  assert.ok(["alice edit", "bob edit"].includes(a.getTextFile("shared.txt")));
  assert.ok(result.converged);
});

test("in-memory transport drop duplicate and ping", () => {
  const [a, b] = createReplicaPair("alice", "bob");
  a.putTextFile("x.txt", "data");
  const ping = a.transport.send({
    protocol: 1,
    id: "ping-1",
    type: "ping",
    from: "alice",
    to: "bob",
    sentAt: Date.now(),
    clock: {},
    payload: {},
    inReplyTo: null,
  });
  assert.equal(ping.delivered, true);
  assert.ok(ping.replies.some((m) => m.type === "pong"));
  const t1 = new InMemoryTransport("n1");
  const t2 = new InMemoryTransport("n2");
  t1.connect(t2);
  let received = 0;
  t2.onMessage(() => {
    received++;
    return null;
  });
  t1.setDropPredicate(() => true);
  const dropped = t1.send({
    protocol: 1, id: "m1", type: "ping", from: "n1", to: "n2",
    sentAt: 0, clock: {}, payload: {}, inReplyTo: null,
  });
  assert.equal(dropped.delivered, false);
  assert.equal(received, 0);
});

test("encrypted replica state roundtrip", () => {
  const key = deriveKey("pw", "salt", 50);
  const replica = new BackupReplica("alice", { chunkSize: 64, encryptionKey: key });
  replica.putTextFile("secret.txt", "hidden");
  const sealed = replica.encryptState();
  const state = replica.decryptState(sealed);
  assert.equal(state.nodeId, "alice");
  const restored = new BackupReplica("alice", { chunkSize: 64 });
  restored.importState(state);
  assert.equal(restored.getTextFile("secret.txt"), "hidden");
});

test("delta sync is empty after convergence", () => {
  const [a, b] = createReplicaPair("alice", "bob", { chunkSize: 64 });
  a.putTextFile("f.txt", "content ".repeat(50));
  a.syncWith(b);
  const delta = a.buildDeltaFor(b.stateSummary());
  assert.equal(delta.chunkIds.length, 0);
  assert.equal(delta.files.length, 0);
  const second = a.syncWith(b);
  assert.equal(second.converged, true);
});
