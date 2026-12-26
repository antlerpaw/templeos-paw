import test from "node:test";
import assert from "node:assert/strict";
import * as s from "../src/security2/index.mjs";
const enc = (t) => new TextEncoder().encode(t);
const hex = s.bytesToHex;
function seededVault() {
  let now = 1700000000000;
  const vault = new s.Vault({ now: () => now, rng: s.makeSeededRng(enc("seed-vault")), autoLockMs: 60000 });
  vault.create("correct horse battery", { kdfParams: { method: "scrypt-lite", N: 16, r: 8, p: 1, keyLength: 32 } });
  return { vault, advance: (ms) => { now += ms; } };
}
test("sha256 known vector abc and empty", () => {
  assert.equal(s.sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(s.sha256Hex(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
});
test("sha256 incremental equals one-shot", () => {
  const h = new s.Sha256();
  h.update("a".repeat(100));
  h.update(enc("b".repeat(100)));
  assert.equal(h.digestHex(), s.sha256Hex("a".repeat(100) + "b".repeat(100)));
});
test("sha512 known vector abc", () => {
  assert.equal(s.sha512Hex("abc"), "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f");
});
test("sha1 known vector abc", () => {
  assert.equal(s.sha1Hex("abc"), "a9993e364706816aba3e25717850c26c9cd0d89d");
});
test("hmac-sha256 RFC4231 case 1", () => {
  assert.equal(hex(s.hmacSha256(new Uint8Array(20).fill(0x0b), "Hi There")), "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7");
});
test("hmac-sha512 RFC4231 case 1", () => {
  assert.equal(hex(s.hmacSha512(new Uint8Array(20).fill(0x0b), "Hi There")), "87aa7cdea5ef619d4ff0b4241a1d6cb02379f4e2ce4ec2787ad0b30545e17cdedaa833b7d6b8a702038b274eaea3f4e4be9d914eeb61f1702e696c203a126854");
});
test("pbkdf2-sha256 known vector", () => {
  assert.equal(hex(s.pbkdf2Sha256("password", "salt", 1, 32)), "120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b");
  assert.equal(hex(s.pbkdf2Sha256("password", "salt", 2, 32)), "ae4d0c95af6b46d32d0adff928f06dd02a303f8ef3c251dfd6e2d85a95474c43");
});
test("scrypt-lite matches RFC7914 empty vector at small params", () => {
  assert.equal(hex(s.scryptLite("", "", { N: 16, r: 1, p: 1, keyLength: 64 })), "77d6576238657b203b19ca42c18a0497f16b4844e3074ae8dfdffa3fede21442fcd0069ded0948f8326a753a0fc81f17e8d3e0fb2e0d3628cf35e20c38d18906");
});
test("argon2-lite educational deterministic and salt-sensitive", () => {
  const a = s.argon2LiteEducational("pw", "salt", { memoryBlocks: 16, passes: 2 });
  const b = s.argon2LiteEducational("pw", "salt", { memoryBlocks: 16, passes: 2 });
  const c = s.argon2LiteEducational("pw", "salt2", { memoryBlocks: 16, passes: 2 });
  assert.equal(hex(a), hex(b));
  assert.notEqual(hex(a), hex(c));
});
test("hkdf expand deterministic length", () => {
  const out = s.hkdfSha256(enc("ikm"), enc("salt"), enc("info"), 42);
  assert.equal(out.length, 42);
  assert.equal(hex(out), hex(s.hkdfSha256(enc("ikm"), enc("salt"), enc("info"), 42)));
});
test("chacha20-poly1305 RFC8439 AEAD vector", () => {
  const key = s.hexToBytes("808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f");
  const nonce = s.hexToBytes("070000004041424344454647");
  const aad = s.hexToBytes("50515253c0c1c2c3c4c5c6c7");
  const plain = enc("Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.");
  const sealed = s.chacha20Poly1305Encrypt(key, nonce, plain, aad);
  assert.equal(hex(sealed.tag), "1ae10b594f09e26a7e902ecbd0600691");
  assert.equal(s.utf8Decode(s.chacha20Poly1305Decrypt(key, nonce, sealed.ciphertext, sealed.tag, aad)), s.utf8Decode(plain));
});
test("aead tamper rejected and xchacha roundtrip", () => {
  const key = s.randomBytes(32, s.makeSeededRng(enc("k")));
  const nonce = s.randomBytes(24, s.makeSeededRng(enc("n")));
  const sealed = s.xchacha20Poly1305Encrypt(key, nonce, "secret note", "aad");
  assert.equal(s.utf8Decode(s.xchacha20Poly1305Decrypt(key, nonce, sealed.ciphertext, sealed.tag, "aad")), "secret note");
  const bad = new Uint8Array(sealed.ciphertext);
  bad[0] ^= 1;
  assert.throws(() => s.xchacha20Poly1305Decrypt(key, nonce, bad, sealed.tag, "aad"));
});
test("hotp RFC4226 sequence", () => {
  const secret = enc("12345678901234567890");
  const expected = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
  expected.forEach((code, counter) => assert.equal(s.hotp(secret, counter), code));
});
test("totp RFC6238 sha256 vector and verify window", () => {
  const secret = enc("12345678901234567890123456789012");
  assert.equal(s.totp(secret, { timeMs: 59000, digits: 8, algorithm: "sha256" }), "46119246");
  assert.equal(s.verifyTotp(secret, "46119246", { timeMs: 59000, digits: 8, algorithm: "sha256", window: 1 }).valid, true);
});
test("base32 and otpauth roundtrip", () => {
  const secret = enc("12345678901234567890");
  assert.equal(s.base32Encode(secret), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.deepEqual([...s.base32Decode("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ")], [...secret]);
  const url = s.buildOtpauthUrl({ issuer: "Paw", account: "osaka@example.invalid", secret });
  const parsed = s.parseOtpauthUrl(url);
  assert.equal(parsed.issuer, "Paw");
  assert.equal(parsed.account, "osaka@example.invalid");
});
test("encodings roundtrip utf8 base64 hex", () => {
  const text = "zażółć gęślą jaźń ☁️";
  assert.equal(s.utf8Decode(s.utf8Encode(text)), text);
  assert.equal(s.utf8Decode(s.base64ToBytes(s.bytesToBase64(s.utf8Encode(text)))), text);
  assert.equal(s.utf8Decode(s.hexToBytes(s.bytesToHex(s.utf8Encode(text)))), text);
  assert.equal(s.utf8Decode(s.base64UrlToBytes(s.bytesToBase64Url(s.utf8Encode(text)))), text);
});
test("password generator classes and passphrase", () => {
  const rng = s.makeSeededRng(enc("gen"));
  const pw = s.generatePassword({ length: 24, symbols: true, rng });
  assert.equal(pw.length, 24);
  assert.match(pw, /[a-z]/);
  assert.match(pw, /[A-Z]/);
  assert.match(pw, /[0-9]/);
  const phrase = s.generatePassphrase({ words: 5, rng: s.makeSeededRng(enc("phrase")) });
  assert.equal(phrase.split("-").length, 5);
  assert.equal(s.generatePin({ length: 6, rng }).length, 6);
});
test("strength estimator common weak vs strong passphrase", () => {
  assert.equal(s.estimateStrength("password").score, 0);
  assert.ok(s.estimateStrength("qwerty123").score <= 1);
  const strong = s.estimateStrength("correct-horse-battery-staple-velvet-lantern-42!");
  assert.ok(strong.score >= 3);
  assert.ok(strong.entropyBits > s.estimateStrength("abc123").entropyBits);
  assert.ok(s.estimateStrength("aaaaaa").matches.some((m) => m.pattern === "repeat"));
});
test("vault crud folders tags search", () => {
  const { vault } = seededVault();
  const folder = vault.addFolder("work");
  const entry = vault.addEntry({ title: "Example Mail", username: "osaka", password: "Tr0ub4dor&3xtra", url: "mail.example.invalid", folderId: folder.id, tags: ["Mail", "important"], favorite: true });
  vault.addEntry({ title: "Bank Demo", username: "osaka2", password: "password", url: "https://bank.example.invalid/login", tags: ["finance"] });
  assert.equal(vault.listEntries().length, 2);
  assert.equal(vault.listEntries({ tag: "mail" })[0].id, entry.id);
  assert.equal(vault.search("exam")[0].id, entry.id);
  assert.equal(vault.findByDomain("example.invalid").length, 2);
  vault.updateEntry(entry.id, { password: "N3w-Stronger-Passphrase!" });
  assert.equal(vault.getEntry(entry.id).passwordHistory.length, 1);
  vault.deleteEntry(entry.id);
  assert.equal(vault.listEntries().length, 1);
  vault.restoreEntry(entry.id);
  assert.equal(vault.listEntries().length, 2);
  assert.ok(vault.weakEntries().some((item) => item.title === "Bank Demo"));
});
test("vault serialize lock unlock wrong password", () => {
  const { vault } = seededVault();
  vault.addEntry({ title: "Demo", username: "u", password: "demo-pass-12345" });
  const serialized = vault.serializeToString();
  assert.ok(!serialized.includes("demo-pass-12345"));
  vault.lock();
  assert.equal(vault.isLocked(), true);
  assert.throws(() => vault.listEntries());
  assert.throws(() => vault.unlock("wrong password here"));
  vault.unlock("correct horse battery");
  assert.equal(vault.listEntries()[0].title, "Demo");
  const reopened = s.Vault.open(serialized, "correct horse battery", { rng: s.makeSeededRng(enc("x")) });
  assert.equal(reopened.listEntries().length, 1);
});
test("vault auto-lock and clipboard timeout simulated", () => {
  const { vault, advance } = seededVault();
  const entry = vault.addEntry({ title: "Demo", password: "demo-pass-12345" });
  vault.copyPassword(entry.id, 1000);
  assert.equal(vault.clipboard.paste(), "demo-pass-12345");
  advance(1001);
  assert.equal(vault.clipboard.paste(), null);
  advance(60000);
  assert.equal(vault.isLocked(), true);
});
test("change master password", () => {
  const { vault } = seededVault();
  vault.addEntry({ title: "Demo", password: "demo-pass-12345" });
  vault.changeMasterPassword("correct horse battery", "new master passphrase");
  const serialized = vault.serializeToString();
  assert.throws(() => s.Vault.open(serialized, "correct horse battery"));
  assert.equal(s.Vault.open(serialized, "new master passphrase").listEntries().length, 1);
});
test("audit hash chain detects tamper", () => {
  const { vault } = seededVault();
  vault.addEntry({ title: "Demo", password: "demo-pass-12345" });
  assert.equal(vault.audit.verify().valid, true);
  vault.audit.entries[1].details.title = "tampered";
  assert.equal(vault.audit.verify().valid, false);
});
test("breach k-anonymity local corpus", () => {
  const corpus = s.buildDefaultBreachCorpus();
  const hit = s.checkPasswordBreach("password", corpus);
  assert.equal(hit.breached, true);
  assert.equal(hit.prefixSent.length, 5);
  assert.ok(hit.count > 0);
  const miss = s.checkPasswordBreach("velvet-lantern-9f3k-unique-demo", corpus);
  assert.equal(miss.breached, false);
});
test("csv and json import export roundtrip with quoting", () => {
  const { vault } = seededVault();
  const folder = vault.addFolder("personal");
  vault.addEntry({ title: "Mail, Demo", username: "osaka", password: 'p"ass,word', url: "https://mail.example.invalid", notes: "line1\nline2", folderId: folder.id, tags: ["mail"] });
  const csv = s.exportFromVault(vault, "csv");
  const imported = s.csvToEntries(csv);
  assert.equal(imported[0].title, "Mail, Demo");
  assert.equal(imported[0].password, 'p"ass,word');
  assert.equal(imported[0].notes, "line1\nline2");
  const jsonImported = s.jsonToEntries(s.exportFromVault(vault, "json"));
  assert.equal(jsonImported[0].username, "osaka");
  assert.equal(s.detectImportFormat(csv), "csv");
});
test("encrypted export import and merge strategies", () => {
  const { vault } = seededVault();
  vault.addEntry({ title: "Demo", username: "u", password: "demo-pass-12345", url: "https://demo.example.invalid" });
  const encrypted = s.exportFromVault(vault, "encrypted-json", { exportPassword: "export passphrase", rng: s.makeSeededRng(enc("exp")), kdfParams: { method: "scrypt-lite", N: 16, r: 8, p: 1, keyLength: 32 } });
  assert.ok(!encrypted.includes("demo-pass-12345"));
  const entries = s.importEncrypted(encrypted, "export passphrase");
  assert.equal(entries.length, 1);
  assert.throws(() => s.importEncrypted(encrypted, "wrong passphrase"));
  const result = s.importIntoVault(vault, entries, { strategy: "skip-duplicates" });
  assert.equal(result.skipped, 1);
});
test("sharing encrypted item with permissions and expiry", () => {
  const { vault } = seededVault();
  const entry = vault.addEntry({ title: "Shared Demo", username: "u", password: "shared-demo-pass", url: "https://shared.example.invalid" });
  const share = s.createShare(vault, entry.id, { recipient: "friend", permissions: ["view", "view_password"], sharePassword: "share passphrase", kdfParams: { method: "scrypt-lite", N: 16, r: 8, p: 1, keyLength: 32 } });
  assert.ok(!share.envelope.includes("shared-demo-pass"));
  const accepted = s.acceptShare(share.envelope, "share passphrase");
  assert.equal(accepted.entry.password, "shared-demo-pass");
  assert.throws(() => s.acceptShare(share.envelope, "wrong passphrase"));
  s.revokeShare(vault, share.share.id);
  assert.equal(s.listShares(vault)[0].active, false);
});
test("recovery kit recovers vault key and rewraps", () => {
  const { vault } = seededVault();
  vault.addEntry({ title: "Demo", password: "demo-pass-12345" });
  const kit = s.createRecoveryKit(vault, { rng: s.makeSeededRng(enc("recovery")) });
  assert.equal(s.parseRecoveryCode(kit.code).length, 9);
  const serialized = vault.serializeToString();
  const locked = s.Vault.fromSerialized(serialized, { rng: s.makeSeededRng(enc("y")) });
  s.recoverAndRewrap(locked, kit.kit, kit.code, "recovered master pass");
  assert.equal(locked.listEntries().length, 1);
  const reserialized = locked.serializeToString();
  assert.equal(s.Vault.open(reserialized, "recovered master pass").listEntries().length, 1);
});
test("capabilities notice educational", () => {
  assert.ok(s.SECURITY2_EDUCATIONAL_NOTICE.includes("not audited"));
  assert.ok(s.security2Capabilities().aead.includes("xchacha20-poly1305"));
});
