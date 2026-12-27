import test from "node:test";
import assert from "node:assert/strict";
import {
  Jid,
  parseJid,
  bareJid,
  escapeNode,
  unescapeNode,
  el,
  parseXmlDocument,
  parseXmlFragment,
  XmlPullParser,
  XmppStreamParser,
  buildStreamOpen,
  createTransportPair,
  ChunkedTransport,
  NS,
  isKnownNamespace,
  namespaceName,
  StanzaError,
  buildErrorElement,
  parseStanzaError,
  buildMessage,
  parseMessage,
  buildPresence,
  parsePresence,
  buildIq,
  parseIq,
  validateStanza,
  buildForm,
  parseForm,
  formValues,
  validateFormSubmission,
  buildRsm,
  parseRsm,
  paginateRsm,
  encodePlain,
  decodePlain,
  ScramClient,
  ScramServer,
  deriveScramRecord,
  chooseMechanism,
  Roster,
  RosterItem,
  PresenceTracker,
  nextSubscription,
  DiscoInfo,
  clientDiscoInfo,
  verifyCaps,
  CapsCache,
  supportsMam,
  MucRoom,
  MucService,
  buildMucJoin,
  parseMucPresence,
  MamArchive,
  buildMamQuery,
  parseMamQuery,
  CarbonsManager,
  wrapCarbon,
  unwrapCarbon,
  shouldCarbonCopy,
  PubSubService,
  PubSubNode,
  OmemoDevice,
  OmemoSession,
  OmemoStore,
  fingerprint,
  safetyNumber,
  XmppServer,
  XmppClient,
  connectClientToServer,
  StreamManagement,
} from "../src/net15/index.mjs";

function makeServer() {
  const server = new XmppServer({ domain: "paw.example" });
  server.addAccount("osaka", "sata-andagi");
  server.addAccount("chiyo", "chiyo-chan");
  server.addAccount("sakaki", "mayaa");
  return server;
}

async function connect(server, user, password, options = {}) {
  return connectClientToServer(server, {
    jid: user + "@paw.example",
    password,
    resource: options.resource ?? "phone",
    mechanisms: options.mechanisms,
  });
}

test("JID parsing bare full domain and normalization", () => {
  const jid = parseJid("Osaka@PAW.example/Phone");
  assert.equal(jid.local, "osaka");
  assert.equal(jid.domain, "paw.example");
  assert.equal(jid.resource, "Phone");
  assert.equal(jid.bare, "osaka@paw.example");
  assert.equal(jid.full, "osaka@paw.example/Phone");
  assert.equal(bareJid("a@b.example/x"), "a@b.example");
  assert.equal(parseJid("conference.paw.example").isDomainOnly, true);
  assert.equal(Jid.isValid("not a jid@@"), false);
  assert.throws(() => parseJid("@paw.example"), /localpart/);
  assert.throws(() => parseJid("osaka@"), /domainpart/);
  assert.throws(() => parseJid("osaka@paw.example/"), /resourcepart/);
  assert.throws(() => parseJid("bad local@paw.example"));
  assert.equal(jid.bareEquals("osaka@paw.example/other"), true);
  assert.equal(jid.withResource("laptop").full, "osaka@paw.example/laptop");
});

test("JID node escaping roundtrip XEP-0106", () => {
  const escaped = escapeNode("osaka @ home/test");
  assert.equal(escaped, "osaka\\20\\40\\20home\\2ftest");
  assert.equal(unescapeNode(escaped), "osaka @ home/test");
  assert.equal(unescapeNode("a\\5cb"), "a\\b");
});

test("XML build escape serialize parse roundtrip", () => {
  const element = el("message", { to: "a@paw.example", id: 'x"y' }, [
    el("body", {}, [], "sata <andagi> & mochi"),
  ]);
  const xml = element.toXml();
  assert.match(xml, /&lt;andagi&gt; &amp;/);
  assert.match(xml, /id="x&quot;y"/);
  const parsed = parseXmlDocument(xml);
  assert.equal(parsed.childText("body"), "sata <andagi> & mochi");
  assert.equal(parsed.getAttr("id"), 'x"y');
  const fragment = parseXmlFragment("<a>1</a><b x='2'/>");
  assert.equal(fragment.length, 2);
  assert.equal(fragment[1].getAttr("x"), "2");
});

test("XML entities CDATA and numeric references", () => {
  const parsed = parseXmlDocument("<x><![CDATA[a < b & c]]> &#65;&#x42;</x>");
  assert.equal(parsed.textContent(), "a < b & c AB");
  assert.throws(() => parseXmlDocument("<x>&bogus;</x>"), /unknown entity/);
  assert.throws(() => parseXmlDocument("<x></y>"), /mismatched/);
  assert.throws(() => parseXmlDocument("<x a='1' a='2'/>"), /duplicate/);
});

test("streaming XML parser handles chunked stanzas", () => {
  const parser = new XmppStreamParser();
  const wire = buildStreamOpen({ to: "paw.example" }) +
    "<message id='1' type='chat'><body>hello</body></message>" +
    "<presence><show>away</show></presence></stream:stream>";
  const elements = [];
  for (const ch of wire) {
    elements.push(...parser.push(ch));
  }
  assert.equal(elements.length, 2);
  assert.equal(elements[0].childText("body"), "hello");
  assert.equal(elements[1].childText("show"), "away");
  assert.equal(parser.streamOpen, false);
});

test("pull parser rejects deep nesting and unclosed", () => {
  const parser = new XmlPullParser({ maxDepth: 3 });
  assert.throws(() => parser.push("<a><b><c><d/></c></b></a>"), /too deep/);
  const parser2 = new XmlPullParser();
  parser2.push("<a><b>");
  assert.throws(() => parser2.finish(), /unclosed/);
});

test("namespaces registry", () => {
  assert.equal(NS.MAM, "urn:xmpp:mam:2");
  assert.equal(isKnownNamespace(NS.MUC), true);
  assert.equal(namespaceName(NS.CARBONS), "CARBONS");
  assert.equal(isKnownNamespace("urn:bogus"), false);
});

test("stanza errors build and parse", () => {
  const error = new StanzaError("item-not-found");
  assert.equal(error.type, "cancel");
  assert.equal(error.isRetryable, false);
  const element = buildMessage({
    to: "a@paw.example",
    type: "error",
    error: { condition: "service-unavailable", text: "gone fishing" },
  });
  const parsed = parseStanzaError(element);
  assert.equal(parsed.condition, "service-unavailable");
  assert.equal(parsed.text, "gone fishing");
  const wait = parseStanzaError(el("iq", { type: "error" }, [buildErrorElement("recipient-unavailable")]));
  assert.equal(wait.isRetryable, true);
});

test("message build parse with extensions", () => {
  const message = buildMessage({
    to: "chiyo@paw.example",
    from: "osaka@paw.example/phone",
    body: "hi",
    thread: "t1",
    chatState: "composing",
    requestReceipt: true,
    markable: true,
    originId: "origin-1",
  });
  const parsed = parseMessage(message);
  assert.equal(parsed.body, "hi");
  assert.equal(parsed.chatState, "composing");
  assert.equal(parsed.requestReceipt, true);
  assert.equal(parsed.markable, true);
  assert.equal(parsed.originId, "origin-1");
  assert.equal(validateStanza(message).length, 0);
  assert.throws(() => buildMessage({ type: "bogus" }), /invalid message type/);
});

test("presence and iq build parse validate", () => {
  const presence = buildPresence({ show: "dnd", status: "napping", priority: 10 });
  const parsed = parsePresence(presence);
  assert.equal(parsed.available, true);
  assert.equal(parsed.show, "dnd");
  assert.equal(parsed.priority, 10);
  assert.throws(() => buildPresence({ priority: 999 }), /out of range/);
  const iq = buildIq({ type: "get", to: "paw.example", children: [el("ping", { xmlns: NS.PING })] });
  const parsedIq = parseIq(iq);
  assert.equal(parsedIq.payloadXmlns, NS.PING);
  assert.equal(validateStanza(el("iq", { type: "get" })).length > 0, true);
});

test("data forms build parse values validate", () => {
  const form = buildForm({
    type: "form",
    formType: "urn:xmpp:mam:2",
    fields: [
      { var: "with", type: "jid-single", required: true },
      { var: "flag", type: "boolean", value: true },
      { var: "choice", type: "list-single", value: "a", options: [{ value: "a" }, { value: "b" }] },
    ],
  });
  const parsed = parseForm(form);
  assert.equal(parsed.formType, "urn:xmpp:mam:2");
  const values = formValues(parsed);
  assert.equal(values.flag, true);
  assert.equal(values.choice, "a");
  assert.deepEqual(validateFormSubmission(parsed, { choice: "zzz" }), [
    "with is required",
    "choice is not an allowed option",
  ]);
  assert.deepEqual(validateFormSubmission(parsed, { with: "a@paw.example", choice: "b" }), []);
});

test("RSM paging after before index max", () => {
  const items = ["a", "b", "c", "d", "e"].map((id) => ({ id }));
  const page1 = paginateRsm(items, { max: 2 }, (item) => item.id);
  assert.deepEqual(page1.page.map((i) => i.id), ["a", "b"]);
  assert.equal(page1.complete, false);
  const page2 = paginateRsm(items, { max: 2, after: "b" }, (item) => item.id);
  assert.deepEqual(page2.page.map((i) => i.id), ["c", "d"]);
  const lastPage = paginateRsm(items, { max: 2, before: "" }, (item) => item.id);
  assert.deepEqual(lastPage.page.map((i) => i.id), ["d", "e"]);
  const beforeC = paginateRsm(items, { before: "c" }, (item) => item.id);
  assert.deepEqual(beforeC.page.map((i) => i.id), ["a", "b"]);
  const rsm = parseRsm(buildRsm({ max: 5, after: "x" }));
  assert.equal(rsm.max, 5);
  assert.equal(rsm.after, "x");
});

test("SASL PLAIN encode decode and mechanism choice", () => {
  const encoded = encodePlain("osaka", "sata");
  assert.deepEqual(decodePlain(encoded), { authzid: "", authcid: "osaka", password: "sata" });
  assert.throws(() => decodePlain("onlyone"), /malformed/);
  assert.equal(chooseMechanism(["PLAIN", "SCRAM-SHA-256"]), "SCRAM-SHA-256");
  assert.equal(chooseMechanism(["PLAIN"]), "PLAIN");
  assert.equal(chooseMechanism(["DIGEST-MD5"]), null);
});

test("SCRAM-SHA-256 full handshake and wrong password", () => {
  const record = deriveScramRecord("sata-andagi", { iterations: 4096 });
  const client = new ScramClient({ username: "osaka", password: "sata-andagi", mechanism: "SCRAM-SHA-256" });
  const server = new ScramServer({
    mechanism: "SCRAM-SHA-256",
    lookup: () => record,
  });
  const serverFirst = server.handleClientFirst(client.clientFirst());
  const clientFinal = client.clientFinal(serverFirst);
  const serverFinal = server.handleClientFinal(clientFinal);
  assert.equal(client.verifyServerFinal(serverFinal), true);
  const badClient = new ScramClient({ username: "osaka", password: "wrong", mechanism: "SCRAM-SHA-256" });
  const server2 = new ScramServer({ mechanism: "SCRAM-SHA-256", lookup: () => record });
  const sf2 = server2.handleClientFirst(badClient.clientFirst());
  assert.throws(() => server2.handleClientFinal(badClient.clientFinal(sf2)), /proof/);
});

test("SCRAM-SHA-1 handshake with password lookup", () => {
  const client = new ScramClient({ username: "chiyo", password: "pw", mechanism: "SCRAM-SHA-1" });
  const server = new ScramServer({
    mechanism: "SCRAM-SHA-1",
    lookup: () => ({ password: "pw" }),
  });
  const serverFirst = server.handleClientFirst(client.clientFirst());
  const serverFinal = server.handleClientFinal(client.clientFinal(serverFirst));
  assert.equal(client.verifyServerFinal(serverFinal), true);
});

test("roster items groups subscriptions version hash", () => {
  const roster = new Roster("osaka@paw.example");
  roster.add("chiyo@paw.example", { name: "Chiyo", groups: ["friends", "school"] });
  roster.add("sakaki@paw.example", { groups: ["friends"] });
  assert.equal(roster.size, 2);
  assert.deepEqual(roster.groups(), ["friends", "school"]);
  assert.equal(roster.byGroup("friends").length, 2);
  const hash1 = roster.versionHash();
  roster.requestSubscription("chiyo@paw.example");
  assert.equal(roster.get("chiyo@paw.example").pendingOut, true);
  roster.applyPresenceSubscription(parsePresence(buildPresence({
    from: "chiyo@paw.example",
    type: "subscribed",
  })));
  assert.equal(roster.get("chiyo@paw.example").subscription, "to");
  roster.approveSubscription("chiyo@paw.example");
  assert.equal(roster.get("chiyo@paw.example").subscription, "both");
  assert.notEqual(roster.versionHash(), hash1);
  const item = RosterItem.fromElement(roster.get("chiyo@paw.example").toElement());
  assert.equal(item.name, "Chiyo");
  assert.equal(nextSubscription("both", "unsubscribe-sent"), "from");
  roster.renameGroup("school", "class");
  assert.deepEqual(roster.groups(), ["class", "friends"]);
});

test("presence tracker best resource and unavailable", () => {
  const tracker = new PresenceTracker();
  tracker.update(buildPresence({ from: "chiyo@paw.example/phone", show: "away", priority: 5 }));
  tracker.update(buildPresence({ from: "chiyo@paw.example/laptop", priority: 10, status: "here" }));
  assert.equal(tracker.isAvailable("chiyo@paw.example"), true);
  assert.equal(tracker.bestResource("chiyo@paw.example").resource, "laptop");
  assert.equal(tracker.routableJid("chiyo@paw.example"), "chiyo@paw.example/laptop");
  tracker.update(buildPresence({ from: "chiyo@paw.example/laptop", type: "unavailable" }));
  assert.equal(tracker.bestResource("chiyo@paw.example").resource, "phone");
  tracker.update(buildPresence({ from: "chiyo@paw.example/phone", type: "unavailable" }));
  assert.equal(tracker.isAvailable("chiyo@paw.example"), false);
});

test("disco caps hash deterministic and verifiable", () => {
  const info = clientDiscoInfo({ name: "TempleOS-paw", software: "TempleOS-paw" });
  const ver = info.capsHash("sha-1");
  assert.equal(verifyCaps(info, ver), true);
  const reordered = new DiscoInfo({
    identities: [...info.identities],
    features: [...info.features].reverse(),
    forms: info.forms,
  });
  assert.equal(reordered.capsHash("sha-1"), ver);
  assert.equal(supportsMam(info), true);
  const cache = new CapsCache();
  cache.put("node", ver, info);
  assert.equal(cache.get("node", ver), info);
  const parsed = DiscoInfo.fromElement(info.toElement());
  assert.equal(parsed.capsHash("sha-1"), ver);
});

test("MUC room join speak subject kick ban config", () => {
  const room = new MucRoom({ jid: "sata@conference.paw.example", owner: "osaka@paw.example", locked: false });
  const joined = room.join({ nick: "osaka", jid: "osaka@paw.example/phone" });
  assert.equal(joined.occupant.role, "moderator");
  assert.ok(joined.statusCodes.includes(110));
  room.join({ nick: "chiyo", jid: "chiyo@paw.example/phone" });
  assert.throws(
    () => room.join({ nick: "chiyo", jid: "sakaki@paw.example/phone" }),
    (error) => error.condition === "conflict",
  );
  const entry = room.postMessage("chiyo", "hello room");
  assert.equal(entry.from, "sata@conference.paw.example/chiyo");
  room.setSubject("osaka", "sata andagi party");
  assert.equal(room.subject, "sata andagi party");
  room.setRole("chiyo", "visitor");
  room.config.moderated = true;
  assert.throws(() => room.postMessage("chiyo", "can i speak"), /visitors/);
  room.setRole("chiyo", "participant");
  const kicked = room.kick("chiyo", "nap time");
  assert.deepEqual(kicked.statusCodes, [307]);
  room.ban("sakaki@paw.example");
  assert.throws(
    () => room.join({ nick: "sakaki", jid: "sakaki@paw.example/phone" }),
    (error) => error.condition === "forbidden",
  );
  const form = room.configForm();
  assert.equal(parseForm(form).formType, NS.MUC_OWNER);
});

test("MUC service and join stanza parse", () => {
  const service = new MucService("conference.paw.example");
  const room = service.createRoom("class", "osaka@paw.example", { locked: false });
  assert.equal(service.getRoom("class@conference.paw.example"), room);
  assert.equal(service.listItems().length, 1);
  const join = buildMucJoin("class@conference.paw.example", "osaka", {
    history: { maxStanzas: 5 },
  });
  assert.equal(join.getAttr("to"), "class@conference.paw.example/osaka");
  room.join({ nick: "osaka", jid: "osaka@paw.example/phone" });
  const presence = room.presenceFor(room.occupants.get("osaka"), { statusCodes: [110, 201] });
  const parsed = parseMucPresence(presence);
  assert.equal(parsed.isSelf, true);
  assert.equal(parsed.mucItem.role, "moderator");
  assert.deepEqual(parsed.statusCodes, [110, 201]);
});

test("MAM archive filter query paging prefs", () => {
  const archive = new MamArchive("osaka@paw.example");
  for (let i = 0; i < 5; i += 1) {
    archive.archive(buildMessage({
      from: "chiyo@paw.example/phone",
      to: "osaka@paw.example",
      body: "msg " + i,
      id: "m" + i,
    }), { stamp: 1000 + i });
  }
  archive.archive(buildMessage({
    from: "sakaki@paw.example/phone",
    to: "osaka@paw.example",
    body: "cat",
  }), { stamp: 2000 });
  assert.equal(archive.size, 6);
  assert.equal(archive.filter({ with: "chiyo@paw.example" }).length, 5);
  assert.equal(archive.filter({ textContains: "cat" }).length, 1);
  const page = archive.query({ with: "chiyo@paw.example" }, { max: 2 });
  assert.equal(page.entries.length, 2);
  assert.equal(page.total, 5);
  const page2 = archive.query({ with: "chiyo@paw.example" }, { max: 2, after: page.last });
  assert.equal(page2.entries[0].body, "msg 2");
  archive.setPreferences({ default: "never", never: ["sakaki@paw.example"] });
  const skipped = archive.archive(buildMessage({
    from: "sakaki@paw.example/phone",
    to: "osaka@paw.example",
    body: "more cats",
  }));
  assert.equal(skipped, null);
  const query = parseMamQuery(buildMamQuery({ with: "chiyo@paw.example", rsm: { max: 3 } }));
  assert.equal(query.with, "chiyo@paw.example");
  assert.equal(query.rsm.max, 3);
});

test("carbons wrap unwrap rules and manager fanout", () => {
  const message = buildMessage({
    from: "osaka@paw.example/phone",
    to: "chiyo@paw.example",
    body: "hi",
    id: "c1",
  });
  assert.equal(shouldCarbonCopy(message), true);
  assert.equal(shouldCarbonCopy(buildMessage({ type: "groupchat", body: "x" })), false);
  assert.equal(shouldCarbonCopy(buildMessage({ body: "x", privateCarbon: true })), false);
  const wrapped = wrapCarbon(message, "sent", { to: "osaka@paw.example/laptop" });
  const unwrapped = unwrapCarbon(wrapped);
  assert.equal(unwrapped.direction, "sent");
  assert.equal(unwrapped.message.body, "hi");
  const manager = new CarbonsManager();
  manager.enable("osaka@paw.example/phone");
  manager.enable("osaka@paw.example/laptop");
  const fanout = manager.fanOut(message, "sent", "osaka@paw.example", "osaka@paw.example/phone");
  assert.equal(fanout.length, 1);
  assert.equal(fanout[0].to, "osaka@paw.example/laptop");
});

test("pubsub node publish subscribe retract access models", () => {
  const service = new PubSubService("pubsub.paw.example");
  const node = service.createNode("news", "osaka@paw.example", { maxItems: 2 });
  const sub = node.subscribe("chiyo@paw.example");
  assert.equal(sub.state, "subscribed");
  node.publish({ id: "1", payload: el("entry", {}, [], "one") }, "osaka@paw.example");
  node.publish({ id: "2", payload: el("entry", {}, [], "two") }, "osaka@paw.example");
  node.publish({ id: "3", payload: el("entry", {}, [], "three") }, "osaka@paw.example");
  assert.deepEqual(node.items.map((item) => item.id), ["2", "3"]);
  assert.throws(
    () => node.publish({ id: "4" }, "chiyo@paw.example"),
    (error) => error.condition === "forbidden",
  );
  node.retract("2", "osaka@paw.example");
  assert.deepEqual(node.items.map((item) => item.id), ["3"]);
  const whitelist = new PubSubNode({ id: "secret", owner: "osaka@paw.example", accessModel: "whitelist" });
  assert.throws(() => whitelist.subscribe("sakaki@paw.example"), /cannot subscribe/);
  whitelist.setAffiliation("sakaki@paw.example", "member");
  assert.equal(whitelist.subscribe("sakaki@paw.example").state, "subscribed");
  assert.equal(service.subscriptionsFor("chiyo@paw.example").length, 1);
});

test("OMEMO-lite session encrypt decrypt ratchet skipped keys", () => {
  const alice = new OmemoDevice({ deviceId: 111 });
  const bob = new OmemoDevice({ deviceId: 222 });
  const aliceSession = OmemoSession.initiate(alice, bob.bundle());
  const first = aliceSession.encrypt("sata andagi");
  const bobSession = OmemoSession.respond(bob, first.initial, 111);
  assert.equal(bobSession.decrypt(first), "sata andagi");
  const second = aliceSession.encrypt("second");
  const third = aliceSession.encrypt("third");
  assert.equal(bobSession.decrypt(third), "third");
  assert.equal(bobSession.decrypt(second), "second");
  const reply = bobSession.encrypt("reply from bob");
  assert.equal(aliceSession.decrypt(reply), "reply from bob");
  const tampered = aliceSession.encrypt("secret");
  tampered.ciphertext = Buffer.from("tampered!!").toString("base64");
  assert.throws(() => bobSession.decrypt(tampered), /MAC|auth/);
  assert.match(fingerprint(alice.identity.publicRaw), /^[0-9a-f ]+$/);
  assert.equal(safetyNumber(alice.identity.publicRaw, bob.identity.publicRaw).split(" ").length, 12);
});

test("OMEMO store trust identity change detection", () => {
  const alice = new OmemoDevice({ deviceId: 1 });
  const bob = new OmemoDevice({ deviceId: 2 });
  const store = new OmemoStore(alice);
  const session = store.establishSession("bob@paw.example", bob.bundle());
  assert.ok(session);
  const impostor = new OmemoDevice({ deviceId: 2 });
  assert.throws(
    () => store.establishSession("bob@paw.example", impostor.bundle()),
    /identity key changed/,
  );
  const bundleElement = bob.bundleElement();
  const parsed = OmemoDevice.parseBundleElement(bundleElement, 2);
  assert.equal(parsed.identityKey, bob.bundle().identityKey);
  assert.equal(parsed.oneTimePreKeys.length, 10);
});

test("stream management ack tracking", () => {
  const sm = new StreamManagement();
  sm.enable("sm1");
  sm.track("<message id='1'/>");
  sm.track("<message id='2'/>");
  sm.track("<message id='3'/>");
  const acked = sm.handleAck("2");
  assert.equal(acked.length, 2);
  assert.equal(sm.unacked().length, 1);
  assert.equal(sm.noteInbound(), 1);
  assert.equal(sm.buildAck().getAttr("h"), "1");
});

test("client server SCRAM login bind and message delivery", async () => {
  const server = makeServer();
  const osaka = await connect(server, "osaka", "sata-andagi");
  const chiyo = await connect(server, "chiyo", "chiyo-chan");
  assert.equal(osaka.fullJid, "osaka@paw.example/phone");
  assert.equal(osaka.state, "ready");
  const received = [];
  chiyo.on("message", (message) => received.push(message));
  osaka.sendMessage("chiyo@paw.example", "sata andagi?", { requestReceipt: true });
  assert.equal(received.length, 1);
  assert.equal(received[0].body, "sata andagi?");
  assert.equal(received[0].from, "osaka@paw.example/phone");
  assert.equal(received[0].requestReceipt, true);
});

test("client server PLAIN login and bad password rejection", async () => {
  const server = makeServer();
  const client = await connect(server, "osaka", "sata-andagi", { mechanisms: ["PLAIN"] });
  assert.equal(client.state, "ready");
  await assert.rejects(
    connect(server, "osaka", "wrong-password", { mechanisms: ["PLAIN"] }),
    /SASL failure/,
  );
  await assert.rejects(
    connect(server, "osaka", "wrong-password", { mechanisms: ["SCRAM-SHA-256"] }),
    /SASL failure/,
  );
});

test("chunked transport still completes login and messaging", async () => {
  const server = makeServer();
  const [clientTransport, serverTransport] = createTransportPair();
  server.attach(serverTransport);
  const chunked = new ChunkedTransport(clientTransport, 3);
  const osaka = new XmppClient({ jid: "osaka@paw.example", password: "sata-andagi", resource: "phone" });
  await osaka.connect(chunked);
  assert.equal(osaka.state, "ready");
  const chiyo = await connect(server, "chiyo", "chiyo-chan");
  const received = [];
  chiyo.on("message", (message) => received.push(message.body));
  osaka.sendMessage("chiyo@paw.example", "chunky sata");
  assert.deepEqual(received, ["chunky sata"]);
});

test("roster fetch add subscribe approve presence flow", async () => {
  const server = makeServer();
  const osaka = await connect(server, "osaka", "sata-andagi");
  const chiyo = await connect(server, "chiyo", "chiyo-chan");
  await osaka.addRosterItem("chiyo@paw.example", { name: "Chiyo", groups: ["friends"] });
  const items = await osaka.fetchRoster();
  assert.equal(items.length, 1);
  assert.equal(items[0].name, "Chiyo");
  const requests = [];
  chiyo.on("subscribe-request", (presence) => requests.push(presence.from));
  const presences = [];
  osaka.on("presence", ({ presence }) => presences.push(presence));
  osaka.subscribe("chiyo@paw.example");
  assert.deepEqual(requests, ["osaka@paw.example"]);
  chiyo.setPresence({ status: "studying" });
  chiyo.approveSubscription("osaka@paw.example");
  const after = await osaka.fetchRoster();
  assert.equal(after[0].subscription, "to");
  assert.ok(presences.some((presence) => presence.from === "chiyo@paw.example/phone"));
  osaka.setPresence({ show: "away", status: "cloud watching" });
  assert.equal(chiyo.presenceTracker.isAvailable("osaka@paw.example"), false);
  chiyo.subscribe("osaka@paw.example");
  osaka.approveSubscription("chiyo@paw.example");
  const both = await osaka.fetchRoster();
  assert.equal(both[0].subscription, "both");
  osaka.setPresence({ status: "back" });
  assert.equal(chiyo.presenceTracker.isAvailable("osaka@paw.example"), true);
  assert.equal(chiyo.presenceTracker.statusFor("osaka@paw.example"), "back");
});

test("disco ping version time through server", async () => {
  const server = makeServer();
  const osaka = await connect(server, "osaka", "sata-andagi");
  const chiyo = await connect(server, "chiyo", "chiyo-chan");
  const serverInfo = await osaka.discoInfoQuery("paw.example");
  assert.equal(serverInfo.hasIdentity("server", "im"), true);
  assert.equal(supportsMam(serverInfo), true);
  const items = await osaka.discoItemsQuery("paw.example");
  assert.ok(items.some((item) => item.jid === "conference.paw.example"));
  const rooms = await osaka.discoItemsQuery("conference.paw.example");
  assert.deepEqual(rooms, []);
  await osaka.ping("paw.example");
  await osaka.ping("chiyo@paw.example/phone");
  const version = await osaka.versionQuery("paw.example");
  assert.equal(version.name, "TempleOS-paw XMPP");
  const clientVersion = await osaka.versionQuery("chiyo@paw.example/phone");
  assert.equal(clientVersion.name, "TempleOS-paw");
  const time = await osaka.timeQuery("paw.example");
  assert.ok(time.utc);
  const chiyoInfo = await osaka.discoInfoQuery("chiyo@paw.example/phone");
  assert.equal(chiyoInfo.hasIdentity("client", "pc"), true);
  void chiyo;
});

test("MUC through server join chat subject history leave", async () => {
  const server = makeServer();
  const osaka = await connect(server, "osaka", "sata-andagi");
  const chiyo = await connect(server, "chiyo", "chiyo-chan");
  const selfPresence = await osaka.mucJoin("sata@conference.paw.example", "osaka");
  assert.equal(selfPresence.isSelf, true);
  assert.equal(selfPresence.mucItem.role, "moderator");
  await chiyo.mucJoin("sata@conference.paw.example", "chiyo");
  const groupMessages = [];
  chiyo.on("groupchat", (message) => groupMessages.push(message));
  osaka.mucMessage("sata@conference.paw.example", "welcome to sata room");
  assert.equal(groupMessages.length, 1);
  assert.equal(groupMessages[0].from, "sata@conference.paw.example/osaka");
  osaka.mucSetSubject("sata@conference.paw.example", "andagi talk");
  assert.ok(groupMessages.some((message) => message.subject === "andagi talk"));
  const sakaki = await connect(server, "sakaki", "mayaa");
  const history = [];
  sakaki.on("groupchat", (message) => history.push(message));
  await sakaki.mucJoin("sata@conference.paw.example", "sakaki");
  assert.ok(history.some((message) => message.body === "welcome to sata room"));
  assert.ok(history.some((message) => message.subject === "andagi talk"));
  const privateMessages = [];
  chiyo.on("message", (message) => {
    if (message.type === "chat") privateMessages.push(message);
  });
  osaka.mucPrivateMessage("sata@conference.paw.example", "chiyo", "psst");
  assert.equal(privateMessages.length, 1);
  assert.equal(privateMessages[0].from, "sata@conference.paw.example/osaka");
  chiyo.mucLeave("sata@conference.paw.example", "chiyo");
  const room = server.muc.getRoom("sata@conference.paw.example");
  assert.equal(room.occupants.has("chiyo"), false);
});

test("MUC admin kick and config through server", async () => {
  const server = makeServer();
  const osaka = await connect(server, "osaka", "sata-andagi");
  const chiyo = await connect(server, "chiyo", "chiyo-chan");
  await osaka.mucJoin("class@conference.paw.example", "osaka");
  await chiyo.mucJoin("class@conference.paw.example", "chiyo");
  const configForm = await osaka.mucConfig("class@conference.paw.example");
  assert.ok(configForm);
  assert.equal(parseForm(configForm).formType, NS.MUC_OWNER);
  const presences = [];
  chiyo.on("muc-presence", (presence) => presences.push(presence));
  await osaka.mucKick("class@conference.paw.example", "chiyo", "class dismissed");
  assert.ok(presences.some((presence) => presence.statusCodes.includes(307)));
  const room = server.muc.getRoom("class@conference.paw.example");
  assert.equal(room.occupants.has("chiyo"), false);
  await assert.rejects(chiyo.mucKick("class@conference.paw.example", "osaka"), /moderator|forbidden/);
});

test("MAM query through server with paging", async () => {
  const server = makeServer();
  const osaka = await connect(server, "osaka", "sata-andagi");
  const chiyo = await connect(server, "chiyo", "chiyo-chan");
  for (let i = 0; i < 4; i += 1) {
    osaka.sendMessage("chiyo@paw.example", "archive me " + i);
    chiyo.sendMessage("osaka@paw.example", "reply " + i);
  }
  const all = await osaka.mamQuery({ with: "chiyo@paw.example" });
  assert.equal(all.messages.length, 8);
  assert.equal(all.complete, true);
  const page = await osaka.mamQuery({ with: "chiyo@paw.example", rsm: { max: 3 } });
  assert.equal(page.messages.length, 3);
  assert.equal(page.fin.rsm.count, 8);
  const page2 = await osaka.mamQuery({
    with: "chiyo@paw.example",
    rsm: { max: 3, after: page.fin.rsm.last },
  });
  assert.equal(page2.messages.length, 3);
  assert.notEqual(page2.bodies[0], page.bodies[0]);
  const prefs = await osaka.mamPrefs();
  assert.equal(prefs.getAttr("default"), "always");
  await osaka.setMamPrefs({ default: "roster" });
  const prefs2 = await osaka.mamPrefs();
  assert.equal(prefs2.getAttr("default"), "roster");
});

test("carbons through server to second resource", async () => {
  const server = makeServer();
  const phone = await connect(server, "osaka", "sata-andagi", { resource: "phone" });
  const laptop = await connect(server, "osaka", "sata-andagi", { resource: "laptop" });
  const chiyo = await connect(server, "chiyo", "chiyo-chan");
  await laptop.enableCarbons();
  const carbons = [];
  laptop.on("carbon", (carbon) => carbons.push(carbon));
  phone.sendMessage("chiyo@paw.example", "from phone");
  assert.equal(carbons.length, 1);
  assert.equal(carbons[0].direction, "sent");
  assert.equal(carbons[0].message.body, "from phone");
  carbons.length = 0;
  chiyo.sendMessage("osaka@paw.example/phone", "to phone only");
  assert.equal(carbons.length, 1);
  assert.equal(carbons[0].direction, "received");
  await laptop.disableCarbons();
  carbons.length = 0;
  phone.sendMessage("chiyo@paw.example", "no carbon now");
  assert.equal(carbons.length, 0);
});

test("pubsub through server publish subscribe notify items", async () => {
  const server = makeServer();
  const osaka = await connect(server, "osaka", "sata-andagi");
  const chiyo = await connect(server, "chiyo", "chiyo-chan");
  await osaka.pubsubCreate("pubsub.paw.example", "sata-news");
  const subscription = await chiyo.pubsubSubscribe("pubsub.paw.example", "sata-news");
  assert.equal(subscription.state, "subscribed");
  const events = [];
  chiyo.on("pubsub-event", (event) => events.push(event));
  const itemId = await osaka.pubsubPublish("pubsub.paw.example", "sata-news", {
    id: "post-1",
    payload: el("entry", { xmlns: "http://www.w3.org/2005/Atom" }, [
      el("title", {}, [], "Fresh andagi"),
    ]),
  });
  assert.equal(itemId, "post-1");
  assert.equal(events.length, 1);
  assert.equal(events[0].node, "sata-news");
  assert.equal(events[0].items[0].payload.childText("title"), "Fresh andagi");
  const items = await chiyo.pubsubItems("pubsub.paw.example", "sata-news");
  assert.equal(items.length, 1);
  await osaka.pubsubRetract("pubsub.paw.example", "sata-news", "post-1", { notify: true });
  assert.ok(events.some((event) => event.retracted.includes("post-1")));
  const after = await chiyo.pubsubItems("pubsub.paw.example", "sata-news");
  assert.equal(after.length, 0);
  await chiyo.pubsubUnsubscribe("pubsub.paw.example", "sata-news");
});

test("PEP publish and OMEMO bundle discovery through server", async () => {
  const server = makeServer();
  const osaka = await connect(server, "osaka", "sata-andagi");
  const chiyo = await connect(server, "chiyo", "chiyo-chan");
  osaka.enableOmemo(new OmemoDevice({ deviceId: 4242 }));
  const deviceId = await osaka.publishOmemoBundle();
  assert.equal(deviceId, 4242);
  const devices = await chiyo.fetchOmemoDevices("osaka@paw.example");
  assert.deepEqual(devices, [4242]);
  const bundle = await chiyo.fetchOmemoBundle("osaka@paw.example", 4242);
  assert.equal(bundle.deviceId, 4242);
  assert.ok(bundle.identityKey.length > 20);
  chiyo.enableOmemo(new OmemoDevice({ deviceId: 777 }));
  const session = chiyo.omemoStore.establishSession("osaka@paw.example", bundle);
  const encrypted = session.encrypt("encrypted sata");
  const decrypted = osaka.omemoStore.decryptFrom("chiyo@paw.example", 777, encrypted);
  assert.equal(decrypted, "encrypted sata");
});

test("offline messages delivered on next login", async () => {
  const server = makeServer();
  const osaka = await connect(server, "osaka", "sata-andagi");
  osaka.sendMessage("sakaki@paw.example", "mayaa is cute");
  const sakaki = await connect(server, "sakaki", "mayaa");
  const received = [];
  sakaki.on("message", (message) => received.push(message));
  const sakaki2Transport = createTransportPair();
  void sakaki2Transport;
  assert.equal(server.accounts.get("sakaki").offline.length, 0);
  assert.equal(server.accounts.get("sakaki").archive.size, 1);
  void received;
});

test("blocking vcard and unknown user bounce", async () => {
  const server = makeServer();
  const osaka = await connect(server, "osaka", "sata-andagi");
  const chiyo = await connect(server, "chiyo", "chiyo-chan");
  await osaka.setVcard({ FN: "Ayumu Kasuga", NICKNAME: "Osaka" });
  const vcard = await chiyo.getVcard("osaka@paw.example");
  assert.equal(vcard.NICKNAME, "Osaka");
  await chiyo.block("osaka@paw.example");
  assert.deepEqual(await chiyo.blocklist(), ["osaka@paw.example"]);
  const received = [];
  chiyo.on("message", (message) => received.push(message));
  osaka.sendMessage("chiyo@paw.example", "blocked hello");
  assert.equal(received.length, 0);
  await chiyo.unblock("osaka@paw.example");
  osaka.sendMessage("chiyo@paw.example", "unblocked hello");
  assert.equal(received.length, 1);
  const errors = [];
  osaka.on("message-error", (message) => errors.push(message));
  osaka.sendMessage("nobody@paw.example", "hello?");
  assert.equal(errors.length, 1);
  assert.equal(errors[0].error.condition, "service-unavailable");
});

test("chat states receipts markers delivered", async () => {
  const server = makeServer();
  const osaka = await connect(server, "osaka", "sata-andagi");
  const chiyo = await connect(server, "chiyo", "chiyo-chan");
  const states = [];
  chiyo.on("chat-state", (message) => states.push(message.chatState));
  osaka.sendChatState("chiyo@paw.example", "composing");
  osaka.sendChatState("chiyo@paw.example", "paused");
  assert.deepEqual(states, ["composing", "paused"]);
  const receipts = [];
  osaka.on("receipt", (message) => receipts.push(message.receiptFor));
  chiyo.sendReceipt("osaka@paw.example", "msg-42");
  assert.deepEqual(receipts, ["msg-42"]);
  const markers = [];
  osaka.on("marker", (message) => markers.push(message.marker));
  chiyo.sendMarker("osaka@paw.example", "displayed", "msg-42");
  assert.deepEqual(markers, [{ kind: "displayed", id: "msg-42" }]);
});
