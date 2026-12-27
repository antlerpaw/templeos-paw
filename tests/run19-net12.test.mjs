import test from "node:test";
import assert from "node:assert/strict";
import {
  createFtpPair,
  MemoryNetwork,
  MemoryVfs,
  FtpServer,
  FtpClient,
  parseCommandLine,
  serializeCommand,
  parseReply,
  ReplyParser,
  serializeReply,
  parsePasvReply,
  formatPasvReply,
  parseEpsvReply,
  parsePortArgument,
  parseEprtArgument,
  formatEprtArgument,
  parseTypeArgument,
  parseMlsdLine,
  parseListLine,
  parseFeatReply,
  normalizePath,
  matchGlob,
  expandBraces,
  asciiToWire,
  wireToAscii,
  TokenBucket,
  planSync,
  summarizePlan,
  redactCommand,
  decodeText,
} from "../src/net12/index.mjs";
async function pair(options = {}) {
  return createFtpPair({
    seed: {
      "hello.txt": "hello world",
      "notes.md": "# notes\nsecond line\n",
      dir: { "a.bin": new Uint8Array([1, 2, 3, 4]), "b.txt": "bee" },
      empty: null,
    },
    logLevel: "silent",
    ...options,
  });
}
test("parser: command line", () => {
  assert.deepEqual(parseCommandLine("RETR /a/b.txt"), { verb: "RETR", arg: "/a/b.txt", raw: "RETR /a/b.txt", valid: true });
  assert.equal(parseCommandLine("noop").verb, "NOOP");
  assert.equal(serializeCommand("PWD"), "PWD\r\n");
  assert.equal(serializeCommand("CWD", "/dir"), "CWD /dir\r\n");
});
test("parser: single and multiline replies", () => {
  assert.equal(parseReply("230 User logged in\r\n").code, 230);
  const multi = parseReply("211-Features:\r\n UTF8\r\n211 End\r\n");
  assert.equal(multi.code, 211);
  assert.equal(multi.lines.length, 3);
  const parser = new ReplyParser();
  assert.equal(parser.pushLine("150-Opening"), null);
  assert.equal(parser.pushLine("150 Done").text, "Opening\nDone");
  assert.match(serializeReply(211, "Features:\n UTF8\nEnd"), /211-Features:/);
});
test("parser: PASV/EPSV/PORT/EPRT", () => {
  assert.deepEqual(parsePasvReply(formatPasvReply("127.0.0.1", 50000)), { host: "127.0.0.1", port: 50000 });
  assert.equal(parseEpsvReply("Entering Extended Passive Mode (|||49152|)").port, 49152);
  assert.deepEqual(parsePortArgument("127,0,0,1,195,80"), { host: "127.0.0.1", port: 195 * 256 + 80 });
  assert.deepEqual(parseEprtArgument(formatEprtArgument("127.0.0.1", 1234)), { protocol: 1, host: "127.0.0.1", port: 1234 });
  assert.throws(() => parsePortArgument("1,2,3"));
  assert.throws(() => parseEprtArgument("|9|host|1|"));
});
test("parser: TYPE, MLSD, LIST, FEAT", () => {
  assert.equal(parseTypeArgument("I").type, "I");
  assert.equal(parseTypeArgument("A N").format, "N");
  const mlsd = parseMlsdLine("type=file;size=42;modify=20260102030405;perm=adfrw; name with spaces.txt");
  assert.equal(mlsd.size, 42);
  assert.equal(mlsd.name, "name with spaces.txt");
  assert.equal(mlsd.modify.getUTCFullYear(), 2026);
  const list = parseListLine("-rw-r--r-- 1 ftp ftp 11 Dec 27 00:12 hello.txt");
  assert.equal(list.isFile, true);
  assert.equal(list.size, 11);
  const dos = parseListLine("12-27-26 01:00AM <DIR> folder");
  assert.equal(dos.isDirectory, true);
  const feat = parseFeatReply(parseReply("211-Features:\r\n UTF8\r\n MLSD\r\n211 End\r\n"));
  assert.deepEqual(feat.map((f) => f.name), ["UTF8", "MLSD"]);
});
test("paths and glob", () => {
  assert.equal(normalizePath("../a/./b", "/x/y"), "/x/a/b");
  assert.equal(normalizePath("/../../etc"), "/etc");
  assert.equal(matchGlob("*.txt", "/a/b.txt"), true);
  assert.equal(matchGlob("/dir/*.bin", "/dir/a.bin"), true);
  assert.equal(matchGlob("/**/*.txt", "/a/b/c.txt"), true);
  assert.deepEqual(expandBraces("*.{txt,md}"), ["*.txt", "*.md"]);
});
test("ascii CRLF conversion round-trip", () => {
  const wire = asciiToWire("a\nb\r\nc\n");
  assert.equal(decodeText(wire), "a\r\nb\r\nc\r\n");
  assert.equal(decodeText(wireToAscii(wire)), "a\nb\nc\n");
});
test("vfs: CRUD, walk, glob, quota, snapshot", () => {
  const vfs = new MemoryVfs({ quotaBytes: 100 });
  vfs.mkdir("/a/b", { recursive: true });
  vfs.writeFile("/a/b/f.txt", "data");
  assert.equal(decodeText(vfs.readFile("/a/b/f.txt")), "data");
  assert.equal(vfs.list("/a/b")[0].name, "f.txt");
  assert.equal(vfs.glob("*.txt").length, 1);
  vfs.rename("/a/b/f.txt", "/a/g.txt");
  assert.equal(vfs.exists("/a/g.txt"), true);
  const snap = vfs.snapshot();
  vfs.deleteFile("/a/g.txt");
  vfs.restore(snap);
  assert.equal(vfs.exists("/a/g.txt"), true);
  assert.throws(() => vfs.writeFile("/big.bin", new Uint8Array(200)), /exceeded/);
  assert.throws(() => vfs.rmdir("/a"), /not empty/);
});
test("rate limiter token bucket", async () => {
  const bucket = new TokenBucket({ bytesPerSecond: 100000 });
  assert.equal(bucket.unlimited, false);
  await bucket.acquire(100);
  assert.equal(bucket.snapshot().totalBytes, 100);
  const unlimited = new TokenBucket({ bytesPerSecond: 0 });
  assert.equal(unlimited.unlimited, true);
  await unlimited.acquire(1000000);
});
test("sync plan diff", () => {
  const plan = planSync(
    [{ path: "/a.txt", isFile: true, size: 3 }, { path: "/new.txt", isFile: true, size: 1 }],
    [{ path: "/a.txt", isFile: true, size: 3 }, { path: "/old.txt", isFile: true, size: 1 }],
    { deleteExtra: true, ignoreTime: true },
  );
  const summary = summarizePlan(plan);
  assert.equal(summary.copy, 1);
  assert.equal(summary.delete, 1);
});
test("log redaction hides PASS", () => {
  assert.equal(redactCommand("PASS secret123"), "PASS ****");
});
test("e2e: anonymous login, pwd, list, nlst, mlsd, mlst", async () => {
  const { client, server } = await pair();
  assert.equal(await client.pwd(), "/");
  const list = await client.list("/");
  assert.ok(list.some((e) => e.name === "hello.txt" && e.isFile));
  assert.ok(list.some((e) => e.name === "dir" && e.isDirectory));
  assert.ok((await client.nlst("/")).includes("hello.txt"));
  const mlsd = await client.mlsd("/");
  assert.ok(mlsd.some((e) => e.name === "hello.txt" && e.size === 11));
  const mlst = await client.mlst("/hello.txt");
  assert.equal(mlst.size, 11);
  assert.equal(mlst.isFile, true);
  await client.quit();
  server.close();
});
test("e2e: download and upload binary round-trip chunked", async () => {
  const { client, server, vfs } = await pair({ chunkSize: 4 });
  const data = new Uint8Array(1000).map((_, i) => i % 251);
  await client.upload("/big.bin", data);
  assert.deepEqual(vfs.readFile("/big.bin"), data);
  const back = await client.download("/big.bin");
  assert.deepEqual(back, data);
  await client.quit();
  server.close();
});
test("e2e: TYPE A converts CRLF on upload and download", async () => {
  const { client, server, vfs } = await pair();
  await client.ascii();
  await client.upload("/text.txt", "one\r\ntwo\r\n");
  assert.equal(decodeText(vfs.readFile("/text.txt")), "one\ntwo\n");
  const down = await client.download("/notes.md");
  assert.equal(decodeText(down), "# notes\nsecond line\n");
  await client.binary();
  assert.equal(decodeText(await client.download("/notes.md")), "# notes\nsecond line\n");
  await client.quit();
  server.close();
});
test("e2e: cwd/cdup/mkd/rmd/dele/rename", async () => {
  const { client, server } = await pair();
  await client.mkdir("/work");
  await client.cwd("/work");
  assert.equal(client.currentDirectory, "/work");
  await client.upload("inside.txt", "inside");
  await client.rename("/work/inside.txt", "/work/moved.txt");
  assert.equal(decodeText(await client.download("/work/moved.txt")), "inside");
  await client.cdup();
  assert.equal(client.currentDirectory, "/");
  await client.delete("/work/moved.txt");
  await client.rmdir("/work");
  await assert.rejects(() => client.download("/work/moved.txt"), /550/);
  await client.quit();
  server.close();
});
test("e2e: append and unique store", async () => {
  const { client, server, vfs } = await pair();
  await client.append("/hello.txt", "!");
  assert.equal(decodeText(vfs.readFile("/hello.txt")), "hello world!");
  const result = await client.uploadUnique("/hello.txt", "unique");
  assert.match(result.reply.text, /hello\.txt\.1/);
  assert.equal(decodeText(vfs.readFile("/hello.txt.1")), "unique");
  await client.quit();
  server.close();
});
test("e2e: SIZE and MDTM", async () => {
  const { client, server, vfs } = await pair();
  assert.equal(await client.size("/hello.txt"), 11);
  vfs.utimes("/hello.txt", new Date(Date.UTC(2026, 0, 2, 3, 4, 5)));
  const mdtm = await client.mdtm("/hello.txt");
  assert.equal(mdtm.toISOString(), "2026-01-02T03:04:05.000Z");
  await assert.rejects(() => client.size("/missing"), /550/);
  await client.quit();
  server.close();
});
test("e2e: FEAT and OPTS and AUTH TLS honest stub", async () => {
  const { client, server } = await pair();
  const features = await client.feat();
  assert.ok(features.some((f) => f.name === "MLSD"));
  assert.ok(features.some((f) => f.name === "UTF8"));
  await client.opts("UTF8", "ON");
  const auth = await client.raw("AUTH", "TLS");
  assert.equal(auth.code, 504);
  assert.match(auth.text, /not available/);
  await assert.rejects(() => client.authTls(), /504/);
  await client.quit();
  server.close();
});
test("e2e: MODE/STRU validation", async () => {
  const { client, server } = await pair();
  await client.mode("S");
  await client.stru("F");
  assert.equal((await client.raw("MODE", "B")).code, 504);
  assert.equal((await client.raw("STRU", "R")).code, 504);
  assert.equal((await client.raw("TYPE", "E")).code, 504);
  await client.quit();
  server.close();
});
test("e2e: EPSV extended passive transfer", async () => {
  const { client, server } = await pair({ extendedPassive: true });
  assert.equal(decodeText(await client.download("/hello.txt")), "hello world");
  await client.upload("/epsv.txt", "epsv data");
  assert.equal(decodeText(await client.download("/epsv.txt")), "epsv data");
  await client.quit();
  server.close();
});
test("e2e: PORT active transfer", async () => {
  const { client, server } = await pair({ passive: false });
  assert.equal(decodeText(await client.download("/hello.txt")), "hello world");
  await client.upload("/active.txt", "active data");
  assert.equal(decodeText(await client.download("/active.txt")), "active data");
  const list = await client.list("/");
  assert.ok(list.length > 0);
  await client.quit();
  server.close();
});
test("e2e: EPRT active transfer", async () => {
  const { client, server } = await pair({ passive: false, extendedPassive: true });
  assert.equal(decodeText(await client.download("/hello.txt")), "hello world");
  await client.quit();
  server.close();
});
test("e2e: REST resume download", async () => {
  const { client, server } = await pair();
  const partial = new TextEncoder().encode("hello ");
  const full = await client.downloadResume("/hello.txt", partial);
  assert.equal(decodeText(full), "hello world");
  await client.rest(6);
  assert.equal(decodeText(await client.download("/hello.txt")), "world");
  await client.quit();
  server.close();
});
test("e2e: REST resume upload", async () => {
  const { client, server, vfs } = await pair();
  vfs.writeFile("/resume.bin", "01234");
  const result = await client.uploadResume("/resume.bin", "0123456789");
  assert.equal(result.resumedFrom, 5);
  assert.equal(decodeText(vfs.readFile("/resume.bin")), "0123456789");
  const again = await client.uploadResume("/resume.bin", "0123456789");
  assert.equal(again.alreadyComplete, true);
  await client.quit();
  server.close();
});
test("e2e: user/password auth and wrong password", async () => {
  const network = new MemoryNetwork();
  const server = new FtpServer({ network, users: { osaka: "sata-andagi" }, allowAnonymous: false, logLevel: "silent", seed: { "a.txt": "a" } });
  server.attach(network, 21);
  const bad = new FtpClient({ network, logLevel: "silent" });
  await bad.connect(network, 21);
  await assert.rejects(() => bad.login("osaka", "wrong"), /530/);
  bad.close();
  const good = new FtpClient({ network, logLevel: "silent" });
  await good.connect(network, 21);
  await good.login("osaka", "sata-andagi");
  assert.equal(decodeText(await good.download("/a.txt")), "a");
  await good.quit();
  server.close();
});
test("e2e: commands before login rejected, unknown command", async () => {
  const { client, server } = await pair({ login: false });
  assert.equal((await client.raw("PWD")).code, 530);
  assert.equal((await client.raw("XYZZ")).code, 500);
  await client.login("anonymous", "x@y");
  assert.equal((await client.raw("XYZZ")).code, 500);
  await client.quit();
  server.close();
});
test("e2e: read-only anonymous cannot write", async () => {
  const { client, server } = await pair({ anonymousReadOnly: true });
  assert.equal(decodeText(await client.download("/hello.txt")), "hello world");
  await assert.rejects(() => client.upload("/nope.txt", "x"), /550/);
  await assert.rejects(() => client.mkdir("/nope"), /550/);
  await assert.rejects(() => client.delete("/hello.txt"), /550/);
  await client.quit();
  server.close();
});
test("e2e: errors for missing files and bad cwd", async () => {
  const { client, server } = await pair();
  await assert.rejects(() => client.cwd("/missing"), /550/);
  await assert.rejects(() => client.cwd("/hello.txt"), /550/);
  await assert.rejects(() => client.list("/missing"), /550/);
  await assert.rejects(() => client.rename("/missing", "/x"), /550/);
  assert.equal((await client.raw("RNTO", "/x")).code, 503);
  await client.quit();
  server.close();
});
test("e2e: glob and downloadGlob", async () => {
  const { client, server } = await pair();
  const matches = await client.glob("*.txt");
  assert.ok(matches.some((e) => e.path === "/hello.txt"));
  assert.ok(matches.some((e) => e.path === "/dir/b.txt"));
  const files = await client.downloadGlob("/dir/*.txt");
  assert.equal(decodeText(files.get("/dir/b.txt")), "bee");
  await client.quit();
  server.close();
});
test("e2e: syncDown and syncUp lite", async () => {
  const { client, server, vfs } = await pair();
  const local = new Map();
  const down = await client.syncDown(local, "/");
  assert.ok(down.summary.copy >= 3);
  assert.equal(decodeText(local.get("/hello.txt")), "hello world");
  local.set("/new-local.txt", new TextEncoder().encode("from local"));
  const up = await client.syncUp(local, "/");
  assert.ok(up.summary.copy >= 1);
  assert.equal(decodeText(vfs.readFile("/new-local.txt")), "from local");
  const dry = await client.syncDown(new Map(), "/", { dryRun: true });
  assert.ok(dry.plan.length > 0);
  assert.equal(dry.applied.length, 0);
  await client.quit();
  server.close();
});
test("e2e: command queue serializes concurrent calls", async () => {
  const { client, server } = await pair();
  const results = await Promise.all([
    client.download("/hello.txt"),
    client.size("/hello.txt"),
    client.list("/"),
    client.download("/dir/b.txt"),
    client.pwd(),
  ]);
  assert.equal(decodeText(results[0]), "hello world");
  assert.equal(results[1], 11);
  assert.equal(decodeText(results[3]), "bee");
  assert.equal(results[4], "/");
  await client.quit();
  server.close();
});
test("e2e: SYST/HELP/STAT/NOOP/SITE CHMOD", async () => {
  const { client, server, vfs } = await pair();
  assert.match(await client.syst(), /UNIX/);
  assert.match(await client.help(), /RETR/);
  assert.match(await client.help("RETR"), /retrieve/);
  assert.match(await client.stat(), /Logged in as/);
  await client.noop();
  await client.chmod(0o600, "/hello.txt");
  assert.equal(vfs.stat("/hello.txt").mode, 0o600);
  await client.quit();
  server.close();
});
test("e2e: REIN resets session", async () => {
  const { client, server } = await pair();
  assert.equal((await client.raw("REIN")).code, 220);
  assert.equal((await client.raw("PWD")).code, 530);
  await client.login("anonymous", "x@y");
  assert.equal(await client.pwd(), "/");
  await client.quit();
  server.close();
});
test("e2e: multiple sessions share VFS", async () => {
  const network = new MemoryNetwork();
  const server = new FtpServer({ network, logLevel: "silent", seed: { "shared.txt": "v1" } });
  server.attach(network, 21);
  const c1 = new FtpClient({ network, logLevel: "silent" });
  const c2 = new FtpClient({ network, logLevel: "silent" });
  await c1.connect(network, 21);
  await c1.login();
  await c2.connect(network, 21);
  await c2.login();
  await c1.upload("/shared.txt", "v2");
  assert.equal(decodeText(await c2.download("/shared.txt")), "v2");
  await c1.quit();
  await c2.quit();
  server.close();
});
test("e2e: walk and ensureDirectory and uploadTree", async () => {
  const { client, server, vfs } = await pair();
  await client.ensureDirectory("/deep/nested/dir");
  assert.equal(vfs.isDirectory("/deep/nested/dir"), true);
  const tree = new Map([
    ["/tree/one.txt", new TextEncoder().encode("one")],
    ["/tree/sub/two.txt", new TextEncoder().encode("two")],
  ]);
  await client.uploadTree(tree);
  const walked = await client.walk("/tree");
  assert.ok(walked.some((e) => e.path === "/tree/sub/two.txt"));
  const downloaded = await client.downloadTree("/tree");
  assert.equal(decodeText(downloaded.get("/tree/one.txt")), "one");
  await client.quit();
  server.close();
});
test("e2e: rate limit setting does not break transfer", async () => {
  const { client, server } = await pair();
  client.setRateLimit(1024 * 1024);
  await client.upload("/rated.bin", new Uint8Array(4096).fill(7));
  const back = await client.download("/rated.bin");
  assert.equal(back.length, 4096);
  assert.ok(client.snapshot().rateLimit.upload.totalBytes >= 4096);
  await client.quit();
  server.close();
});
