import test from "node:test";
import assert from "node:assert/strict";
import * as net7 from "../src/net7/index.mjs";
const {
  parseXml, serializeXml, XmlStreamParser, XmlError, el, xmlEqual,
  parseJid, isValidJid, escapeLocalpart, unescapeLocalpart, bareJid,
  sha1, sha256, bytesToHex, hmacSha1, pbkdf2Sha1, bytesToBase64, base64ToBytes,
  x25519, x25519KeyPair, x25519Shared, encryptThenMac, decryptThenMac, utf8, fromUtf8,
  ScramSha1Client, ScramSha1Server, makeScramCredentials, plainInitialResponse, parsePlainResponse,
  Roster, PresenceSubscriptionFsm, DiscoInfo, capsVer, capsElement, NS,
  MucRoom, MucService, MamArchive, OmemoIdentity, OmemoSession, parseOmemoBundle,
  extractPreKeyMessage, XmppServer, XmppClient, VCard, PubSubService, UploadSlotService,
  wrapCarbon, unwrapCarbon, makeMessage, StreamFeatures, TlsStub,
} = net7;
async function twoClients() {
  const server = new XmppServer({ domain: "example.org" });
  server.addUser("alice", "wonderland");
  server.addUser("bob", "builder");
  const alice = new XmppClient({ username: "alice", domain: "example.org", password: "wonderland", resource: "phone" });
  const bob = new XmppClient({ username: "bob", domain: "example.org", password: "builder", resource: "desk" });
  const aliceMessages = [];
  const bobMessages = [];
  const alicePresences = [];
  const bobPresences = [];
  alice.on("message", (message) => aliceMessages.push(message));
  bob.on("message", (message) => bobMessages.push(message));
  alice.on("presence", (presence) => alicePresences.push(presence));
  bob.on("presence", (presence) => bobPresences.push(presence));
  await alice.connectToServer(server);
  await bob.connectToServer(server);
  return { server, alice, bob, aliceMessages, bobMessages, alicePresences, bobPresences };
}
test("xml roundtrip with entities and attributes", () => {
  const source = `<message to="bob@example.org" type="chat"><body>a &lt;b&gt; &amp; &quot;c&quot; &#x2601;</body></message>`;
  const parsed = parseXml(source);
  assert.equal(parsed.child("body").text, `a <b> & "c" ☁`);
  const again = parseXml(serializeXml(parsed));
  assert.ok(xmlEqual(parsed, again));
});
test("xml CDATA, comments, processing instructions and namespaces", () => {
  const parsed = parseXml(`<?xml version="1.0"?><!-- hi --><x xmlns="urn:test" xmlns:p="urn:p"><p:child><![CDATA[<raw>&]]></p:child></x>`);
  assert.equal(parsed.ns, "urn:test");
  assert.equal(parsed.child("child").ns, "urn:p");
  assert.equal(parsed.child("child").text, "<raw>&");
});
test("xml streaming parser handles split chunks and stream restart shape", () => {
  const parser = new XmlStreamParser({ streamMode: true });
  const wire = `<stream:stream xmlns="jabber:client" xmlns:stream="http://etherx.jabber.org/streams" to="example.org"><message><body>hel</body></message><presence/></stream:stream>`;
  let events = [];
  for (let i = 0; i < wire.length; i += 7) events.push(...parser.feed(wire.slice(i, i + 7)));
  assert.equal(events[0].type, "stream-start");
  assert.equal(events.filter((e) => e.type === "element").length, 2);
  assert.equal(events.at(-1).type, "stream-end");
});
test("xml parser rejects mismatched tags and unknown entities", () => {
  assert.throws(() => parseXml("<a><b></a>"), XmlError);
  assert.throws(() => parseXml("<a>&nope;</a>"), XmlError);
  assert.throws(() => parseXml("<a x='1' x='2'/>"), XmlError);
});
test("jid parse bare full domain and normalization", () => {
  const full = parseJid("Alice@Example.ORG/Phone");
  assert.equal(full.bare, "alice@example.org");
  assert.equal(full.full, "alice@example.org/Phone");
  assert.equal(parseJid("conference.example.org").isDomain, true);
  assert.equal(bareJid("bob@example.org/desk"), "bob@example.org");
});
test("jid validation rejects bad parts and punycodes domains", () => {
  assert.equal(isValidJid("a@b"), true);
  assert.equal(isValidJid("@example.org"), false);
  assert.equal(isValidJid("alice@exa mple.org"), true);
  assert.equal(isValidJid("alice@/resource"), false);
  assert.equal(isValidJid("alice@example.org/"), false);
  assert.match(parseJid("user@münchen.de").domain, /^xn--/);
});
test("jid localpart escaping XEP-0106", () => {
  assert.equal(escapeLocalpart("a b@c/d"), "a\\20b\\40c\\2fd");
  assert.equal(unescapeLocalpart("a\\20b\\40c\\2fd"), "a b@c/d");
});
test("sha1 and sha256 known vectors", () => {
  assert.equal(bytesToHex(sha1("abc")), "a9993e364706816aba3e25717850c26c9cd0d89d");
  assert.equal(bytesToHex(sha1("")), "da39a3ee5e6b4b0d3255bfef95601890afd80709");
  assert.equal(bytesToHex(sha256("abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});
test("hmac-sha1 and pbkdf2-sha1 vectors", () => {
  assert.equal(
    bytesToHex(hmacSha1(new Uint8Array(20).fill(0x0b), "Hi There")),
    "b617318655057264e28bc0b6fb378c8ef146be00",
  );
  assert.equal(
    bytesToHex(pbkdf2Sha1("password", "salt", 1, 20)),
    "0c60c80f961f0e71f3a9b524af6012062fe037a6",
  );
  assert.equal(
    bytesToHex(pbkdf2Sha1("password", "salt", 4096, 20)),
    "4b007901b765489abead49d926f721d065a429c1",
  );
});
test("base64 roundtrip and x25519 RFC7748 vector", () => {
  const bytes = new Uint8Array([0, 1, 2, 250, 251, 252]);
  assert.deepEqual(base64ToBytes(bytesToBase64(bytes)), bytes);
  const alicePrivate = net7.hexToBytes("77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a");
  const bobPublic = net7.hexToBytes("de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f");
  assert.equal(
    bytesToHex(x25519(alicePrivate, bobPublic)),
    "4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742",
  );
  const alice = x25519KeyPair();
  const bob = x25519KeyPair();
  assert.deepEqual(x25519Shared(alice.privateKey, bob.publicKey), x25519Shared(bob.privateKey, alice.publicKey));
});
test("encrypt-then-mac roundtrip and tamper detection", () => {
  const key = sha256("key material");
  const sealed = encryptThenMac(key, utf8("sata andagi"));
  assert.equal(fromUtf8(decryptThenMac(key, sealed.nonce, sealed.ciphertext, sealed.tag)), "sata andagi");
  const tampered = new Uint8Array(sealed.ciphertext);
  tampered[0] ^= 1;
  assert.throws(() => decryptThenMac(key, sealed.nonce, tampered, sealed.tag));
});
test("SASL PLAIN encode and parse", () => {
  const encoded = plainInitialResponse("", "alice", "wonderland");
  assert.deepEqual(parsePlainResponse(encoded), { authzid: "", authcid: "alice", password: "wonderland" });
});
test("SASL SCRAM-SHA-1 RFC5802 example vector", () => {
  const client = new ScramSha1Client("user", "pencil", "fyko+d2lbbFgONRv9qkxdawL");
  const clientFirst = client.clientFirst();
  assert.equal(fromUtf8(base64ToBytes(clientFirst)), "n,,n=user,r=fyko+d2lbbFgONRv9qkxdawL");
  const credentials = makeScramCredentials("pencil", base64ToBytes("QSXCR+Q6sek8bf92"), 4096);
  const server = new ScramSha1Server(() => credentials, "3rfcNHYJY1ZVvWVs7j");
  const serverFirst = server.serverFirst(clientFirst);
  assert.equal(
    fromUtf8(base64ToBytes(serverFirst)),
    "r=fyko+d2lbbFgONRv9qkxdawL3rfcNHYJY1ZVvWVs7j,s=QSXCR+Q6sek8bf92,i=4096",
  );
  const clientFinal = client.clientFinal(serverFirst);
  assert.equal(
    fromUtf8(base64ToBytes(clientFinal)),
    "c=biws,r=fyko+d2lbbFgONRv9qkxdawL3rfcNHYJY1ZVvWVs7j,p=v0X8v3Bz2T0CJGbJQyF0X+HI4Ts=",
  );
  const result = server.verifyClientFinal(clientFinal);
  assert.equal(fromUtf8(base64ToBytes(result.serverFinal)), "v=rmF9pqV8S7suAoZWja4dJRkFsKQ=");
  assert.equal(client.verifyServerFinal(result.serverFinal), true);
});
test("SCRAM rejects wrong password", () => {
  const client = new ScramSha1Client("user", "wrong");
  const credentials = makeScramCredentials("pencil");
  const server = new ScramSha1Server(() => credentials);
  const serverFirst = server.serverFirst(client.clientFirst());
  assert.throws(() => server.verifyClientFinal(client.clientFinal(serverFirst)));
});
test("stream features parse and TLS stub is honest", () => {
  const features = new StreamFeatures({ mechanisms: ["SCRAM-SHA-1", "PLAIN"], bind: true, session: true });
  const parsed = StreamFeatures.fromElement(parseXml(serializeXml(features.toElement())));
  assert.deepEqual(parsed.mechanisms, ["SCRAM-SHA-1", "PLAIN"]);
  assert.equal(parsed.bind, true);
  assert.equal(new TlsStub().negotiate().encrypted, false);
  assert.throws(() => new TlsStub().assertPolicy(new StreamFeatures({ startTlsRequired: true })));
});
test("roster items, groups and push application", () => {
  const roster = new Roster("alice@example.org");
  roster.set("bob@example.org", { name: "Bob", groups: ["friends"], subscription: "both" });
  roster.set("carol@example.org", { groups: ["friends", "work"] });
  assert.deepEqual(roster.groups(), ["friends", "work"]);
  assert.equal(roster.inGroup("friends").length, 2);
  const query = parseXml(serializeXml(roster.toQueryElement()));
  const restored = Roster.fromQueryElement("alice@example.org", query);
  assert.equal(restored.get("bob@example.org").name, "Bob");
});
test("presence subscription FSM full both flow", () => {
  const aliceSide = new PresenceSubscriptionFsm();
  const bobSide = new PresenceSubscriptionFsm();
  aliceSide.sendSubscribe();
  bobSide.receiveSubscribe();
  assert.equal(aliceSide.pendingOut, true);
  assert.equal(bobSide.pendingIn, true);
  bobSide.sendSubscribed();
  aliceSide.receiveSubscribed();
  assert.equal(aliceSide.subscription, "to");
  assert.equal(bobSide.subscription, "from");
  bobSide.sendSubscribe();
  aliceSide.receiveSubscribe();
  aliceSide.sendSubscribed();
  bobSide.receiveSubscribed();
  assert.equal(aliceSide.subscription, "both");
  assert.equal(bobSide.subscription, "both");
  aliceSide.sendUnsubscribe();
  bobSide.receiveUnsubscribe();
  assert.equal(aliceSide.subscription, "from");
  assert.equal(bobSide.subscription, "to");
});
test("caps hash XEP-0115 example", () => {
  const info = new DiscoInfo();
  info.addIdentity("client", "pc", "Psi 0.11", "en");
  info.addFeature(NS.discoInfo);
  info.addFeature(NS.discoItems);
  info.addFeature(NS.muc);
  info.addFeature(NS.caps);
  assert.equal(
    net7.capsHashString(info),
    "client/pc/en/Psi 0.11<http://jabber.org/protocol/caps<http://jabber.org/protocol/disco#info<http://jabber.org/protocol/disco#items<http://jabber.org/protocol/muc<",
  );
  assert.equal(capsVer(info), "Z4iFVDq0p0z19FtJs8nFLKQfy/Q=");
  const caps = capsElement("http://psi-im.org", info);
  assert.equal(caps.getAttr("hash"), "sha-1");
});
test("MUC room join roles kick ban topic and config", () => {
  const service = new MucService("conference.example.org");
  const room = service.getOrCreate("sata", { owner: "alice@example.org" });
  const aliceJoin = room.join("alice@example.org/phone", "alice");
  assert.equal(aliceJoin.occupant.role, "moderator");
  room.join("bob@example.org/desk", "bob");
  room.setTopic("alice", "sata andagi");
  assert.equal(room.topic, "sata andagi");
  assert.throws(() => room.join("carol@example.org/x", "bob"));
  room.kick("alice", "bob", "spam");
  assert.equal(room.occupantByNick("bob"), null);
  room.join("bob@example.org/desk", "bob");
  room.ban("alice@example.org", "bob@example.org", "again");
  assert.equal(room.affiliationOf("bob@example.org"), "outcast");
  assert.throws(() => room.join("bob@example.org/desk", "bob2"));
  room.unban("alice@example.org", "bob@example.org");
  const form = room.configForm();
  room.applyConfig(form, "alice@example.org");
  assert.equal(room.locked, false);
});
test("MUC members-only and password rooms", () => {
  const room = new MucRoom("secret", "conference.example.org", {
    owner: "alice@example.org",
    membersOnly: true,
    password: "pw",
  });
  assert.throws(() => room.join("bob@example.org/x", "bob", { password: "pw" }));
  room.setAffiliation("alice@example.org", "bob@example.org", "member");
  assert.throws(() => room.join("bob@example.org/x", "bob", { password: "bad" }));
  assert.equal(room.join("bob@example.org/x", "bob", { password: "pw" }).occupant.role, "participant");
});
test("MAM archive query filters and RSM pagination", () => {
  const archive = new MamArchive("alice@example.org");
  for (let i = 1; i <= 5; i++) {
    archive.store(makeMessage({ from: "bob@example.org/desk", to: "alice@example.org", body: `m${i}` }), {
      timestamp: new Date(Date.UTC(2026, 0, i)),
    });
  }
  archive.store(makeMessage({ from: "carol@example.org/x", to: "alice@example.org", body: "other" }));
  const page1 = archive.query({ withJid: "bob@example.org", max: 2 });
  assert.equal(page1.entries.length, 2);
  assert.equal(page1.total, 5);
  const page2 = archive.query({ withJid: "bob@example.org", max: 2, after: page1.last });
  assert.equal(page2.entries[0].message.child("body").text, "m3");
  const lastPage = archive.query({ withJid: "bob@example.org", max: 2, before: "" });
  assert.deepEqual(lastPage.entries.map((e) => e.message.child("body").text), ["m4", "m5"]);
  const ranged = archive.query({ start: new Date(Date.UTC(2026, 0, 2)), end: new Date(Date.UTC(2026, 0, 3)) });
  assert.equal(ranged.total, 2);
});
test("message carbons wrap and unwrap", () => {
  const inner = makeMessage({ from: "alice@example.org/phone", to: "bob@example.org", body: "hi" });
  const wrapped = wrapCarbon(inner, "sent", "alice@example.org");
  const unwrapped = unwrapCarbon(wrapped);
  assert.equal(unwrapped.direction, "sent");
  assert.equal(unwrapped.inner.child("body").text, "hi");
});
test("pubsub service publish subscribe retract", () => {
  const service = new PubSubService("pubsub.example.org");
  const node = service.createNode("news", "alice@example.org");
  node.subscribe("bob@example.org");
  assert.throws(() => node.publish("bob@example.org", "1", el("entry", {}, "x")));
  const item = node.publish("alice@example.org", "1", el("entry", {}, "hello"));
  assert.equal(node.listItems()[0].id, item.id);
  assert.equal(node.retract("alice@example.org", "1"), true);
});
test("upload slot service limits", () => {
  const service = new UploadSlotService("https://upload.example.org", 100);
  const slot = service.request("alice@example.org", "sata.png", 50, "image/png");
  assert.match(slot.putUrl, /sata\.png$/);
  assert.throws(() => service.request("alice@example.org", "big.png", 101, "image/png"));
  assert.throws(() => service.request("alice@example.org", "../evil", 1, "text/plain"));
});
test("vCard roundtrip", () => {
  const card = new VCard({ fn: "Alice", nickname: "ali", email: "a@example.org", jabberId: "alice@example.org" });
  const restored = VCard.fromElement(parseXml(serializeXml(card.toElement())));
  assert.equal(restored.fn, "Alice");
  assert.equal(restored.email, "a@example.org");
});
test("OMEMO-lite session, ratchet and payload element", () => {
  const aliceIdentity = new OmemoIdentity({ deviceId: 111 });
  const bobIdentity = new OmemoIdentity({ deviceId: 222 });
  const bobBundle = parseOmemoBundle(parseXml(serializeXml(bobIdentity.bundleElement())));
  const aliceSession = OmemoSession.initiate(aliceIdentity, bobBundle, "bob@example.org", 222);
  const encrypted = aliceSession.encryptPayloadElement("secret sata", 222, 111);
  const preKeyMessage = extractPreKeyMessage(encrypted);
  assert.ok(preKeyMessage);
  const bobSession = OmemoSession.accept(bobIdentity, preKeyMessage, "alice@example.org", 111);
  assert.equal(bobSession.decryptPayloadElement(encrypted), "secret sata");
  const reply = bobSession.encryptPayloadElement("reply andagi", 111, 222);
  assert.equal(aliceSession.decryptPayloadElement(reply), "reply andagi");
  for (let i = 0; i < 5; i++) {
    const message = aliceSession.encryptPayloadElement(`ping ${i}`, 222, 111);
    assert.equal(bobSession.decryptPayloadElement(message), `ping ${i}`);
  }
  assert.match(aliceIdentity.fingerprint(), /^[0-9A-F]{8}( [0-9A-F]{8}){7}$/);
});
test("server routing between two clients with SCRAM", async () => {
  const { alice, bob, bobMessages, aliceMessages } = await twoClients();
  assert.equal(alice.boundJid, "alice@example.org/phone");
  alice.setPresence({});
  bob.setPresence({});
  await alice.sendMessage("bob@example.org", "hello bob");
  assert.equal(bobMessages.at(-1).body, "hello bob");
  assert.equal(bobMessages.at(-1).from, "alice@example.org/phone");
  await bob.sendMessage("alice@example.org/phone", "hello alice");
  assert.equal(aliceMessages.at(-1).body, "hello alice");
});
test("server PLAIN auth and wrong password rejection", async () => {
  const server = new XmppServer({ domain: "example.org" });
  server.addUser("alice", "wonderland");
  const plain = new XmppClient({
    username: "alice", domain: "example.org", password: "wonderland",
    resource: "plain", mechanisms: ["PLAIN"],
  });
  assert.equal(await plain.connectToServer(server), "alice@example.org/plain");
  const bad = new XmppClient({ username: "alice", domain: "example.org", password: "wrong", resource: "bad" });
  await assert.rejects(() => bad.connectToServer(server), /SASL failure/);
});
test("server roster and presence subscription flow", async () => {
  const { alice, bob, alicePresences, bobPresences } = await twoClients();
  await alice.setRosterItem("bob@example.org", { name: "Bob", groups: ["friends"] });
  alice.subscribe("bob@example.org");
  assert.ok(bobPresences.some((p) => p.type === "subscribe" && p.from === "alice@example.org"));
  bob.subscribed("alice@example.org");
  bob.setPresence({ status: "baking" });
  alice.setPresence({ status: "hungry" });
  const roster = await alice.getRoster();
  assert.equal(roster.get("bob@example.org").subscription, "to");
  assert.ok(alicePresences.some((p) => p.from === "bob@example.org/desk" && p.status === "baking"));
});
test("server MUC join groupchat topic and leave", async () => {
  const { alice, bob, aliceMessages, bobMessages } = await twoClients();
  alice.setPresence({});
  bob.setPresence({});
  alice.joinRoom("sata@conference.example.org", "alice");
  bob.joinRoom("sata@conference.example.org", "bob");
  assert.equal(alice.rooms.get("sata@conference.example.org").myRole, "moderator");
  assert.ok(alice.rooms.get("sata@conference.example.org").occupants.has("bob"));
  await bob.sendGroupMessage("sata@conference.example.org", "hi room");
  assert.ok(aliceMessages.some((m) => m.type === "groupchat" && m.body === "hi room"));
  assert.ok(bobMessages.some((m) => m.type === "groupchat" && m.body === "hi room"));
  alice.setRoomTopic("sata@conference.example.org", "fresh andagi");
  assert.equal(bob.rooms.get("sata@conference.example.org").topic, "fresh andagi");
  bob.leaveRoom("sata@conference.example.org", "bob");
  assert.equal(alice.rooms.get("sata@conference.example.org").occupants.has("bob"), false);
});
test("server MAM query after chat", async () => {
  const { alice, bob } = await twoClients();
  alice.setPresence({});
  bob.setPresence({});
  await alice.sendMessage("bob@example.org", "first");
  await bob.sendMessage("alice@example.org", "second");
  const result = await alice.mamQuery({ withJid: "bob@example.org", max: 10 });
  assert.equal(result.results.length, 2);
  assert.equal(result.fin.count, 2);
  assert.deepEqual(
    result.results.map((r) => r.inner.child("body").text),
    ["first", "second"],
  );
  const prefs = await alice.mamPreferences({ default: "never", always: ["bob@example.org"], never: [] });
  assert.equal(prefs.default, "never");
});
test("server disco ping last version vcard upload", async () => {
  const { alice, bob } = await twoClients();
  alice.setPresence({});
  bob.setPresence({ status: "here" });
  const info = await alice.discoInfo("example.org");
  assert.ok(info.hasFeature(NS.mam));
  const items = await alice.discoItems("example.org");
  assert.ok(items.some((item) => item.jid === "conference.example.org"));
  assert.equal(typeof await alice.ping("example.org"), "number");
  assert.equal((await alice.lastActivity("bob@example.org")).status, "here");
  assert.match((await alice.version("example.org")).name, /net7/);
  await bob.setVCard(new VCard({ fn: "Bob Builder", nickname: "bob" }));
  assert.equal((await alice.getVCard("bob@example.org")).fn, "Bob Builder");
  const slot = await alice.requestUploadSlot("upload.example.org", "sata.png", 123, "image/png");
  assert.match(slot.getUrl, /sata\.png$/);
  await assert.rejects(
    () => alice.requestUploadSlot("upload.example.org", "huge.bin", 999999999, "application/octet-stream"),
    /IQ error/,
  );
});
test("server carbons to second resource", async () => {
  const { server, alice, bob } = await twoClients();
  const aliceTablet = new XmppClient({
    username: "alice", domain: "example.org", password: "wonderland", resource: "tablet",
  });
  const carbons = [];
  aliceTablet.on("carbon", (carbon) => carbons.push(carbon));
  await aliceTablet.connectToServer(server);
  alice.setPresence({});
  aliceTablet.setPresence({});
  bob.setPresence({});
  await aliceTablet.enableCarbons();
  await alice.sendMessage("bob@example.org", "carbon me");
  assert.equal(carbons.length, 1);
  assert.equal(carbons[0].direction, "sent");
  assert.equal(carbons[0].inner.child("body").text, "carbon me");
});
test("server pubsub publish notifies subscriber", async () => {
  const { alice, bob } = await twoClients();
  alice.setPresence({});
  bob.setPresence({});
  const events = [];
  bob.on("pubsub-event", (event) => events.push(event));
  await alice.pubsubCreate("pubsub.example.org", "news");
  await bob.pubsubSubscribe("pubsub.example.org", "news");
  await alice.pubsubPublish("pubsub.example.org", "news", "item1", el("entry", { xmlns: "urn:test" }, "fresh"));
  assert.equal(events.length, 1);
  const items = await bob.pubsubItems("pubsub.example.org", "news");
  assert.equal(items[0].payload.text, "fresh");
});
test("server offline queue delivery on presence", async () => {
  const server = new XmppServer({ domain: "example.org" });
  server.addUser("alice", "wonderland");
  server.addUser("bob", "builder");
  const alice = new XmppClient({ username: "alice", domain: "example.org", password: "wonderland", resource: "phone" });
  await alice.connectToServer(server);
  alice.setPresence({});
  await alice.sendMessage("bob@example.org", "while you were away");
  const bob = new XmppClient({ username: "bob", domain: "example.org", password: "builder", resource: "desk" });
  const received = [];
  bob.on("message", (message) => received.push(message));
  await bob.connectToServer(server);
  bob.setPresence({});
  assert.ok(received.some((message) => message.body === "while you were away"));
});
test("server rejects message to unknown user with error stanza", async () => {
  const { alice, aliceMessages } = await twoClients();
  alice.setPresence({});
  await alice.sendMessage("nobody@example.org", "hello?");
  assert.ok(aliceMessages.some((message) => message.type === "error" && message.error?.condition === "service-unavailable"));
});
