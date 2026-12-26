import test from "node:test";
import assert from "node:assert/strict";
import {
  IrcServer,
  IrcClient,
  IrcNetwork,
  DeterministicClock,
  parseMessage,
  tryParseMessage,
  formatMessage,
  casemap,
  nickEqual,
  isValidNick,
  isChannelName,
  matchMask,
  normalizeMask,
  parseTags,
  escapeTagValue,
  unescapeTagValue,
  numericName,
  numericCode,
  formatNumeric,
  encodeCtcp,
  decodeCtcp,
  encodeAction,
  decodeAction,
  extractCtcp,
  parseDcc,
  ipToLong,
  longToIp,
  TokenBucket,
  FloodProtector,
  SendQueue,
  RepeatDetector,
  HistoryBuffer,
  ChannelHistoryStore,
  parseChannelModeArgs,
  channelModeString,
  createChannelModes,
  simulateScenario,
} from "../src/irc/index.mjs";

function makeServer(options = {}) {
  let time = 1700000000000;
  const server = new IrcServer({ now: () => time, createdAt: time, ...options });
  return { server, advance: (ms) => { time += ms; } };
}
function register(server, nick, user = nick.toLowerCase()) {
  const conn = server.connect(null, { host: `${nick.toLowerCase()}.local` });
  server.receive(conn.id, `NICK ${nick}`);
  server.receive(conn.id, `USER ${user} 0 * :${nick} Real`);
  return conn;
}
function lines(conn) {
  return conn.outbox.join("\n");
}

test("parser: prefix, command, params, trailing", () => {
  const msg = parseMessage(":osaka!ivi@host.local PRIVMSG #gadka :hello cute world");
  assert.equal(msg.prefix.nick, "osaka");
  assert.equal(msg.prefix.user, "ivi");
  assert.equal(msg.prefix.host, "host.local");
  assert.equal(msg.command, "PRIVMSG");
  assert.deepEqual(msg.params, ["#gadka", "hello cute world"]);
  assert.equal(msg.trailing, "hello cute world");
  assert.equal(msg.isNumeric, false);
});

test("parser: numeric, server prefix, tags", () => {
  const msg = parseMessage("@time=2026-12-26T00:00:00.000Z;msgid=42 :irc.local 001 osaka :Welcome");
  assert.equal(msg.isNumeric, true);
  assert.equal(msg.prefix.server, "irc.local");
  assert.equal(msg.tags.msgid, "42");
  assert.equal(msg.params[0], "osaka");
});

test("parser: tag escaping round trip", () => {
  const value = "a;b c\\d";
  assert.equal(unescapeTagValue(escapeTagValue(value)), value);
  assert.deepEqual(parseTags("a=1;b;c=x\\sy"), { a: "1", b: null, c: "x y" });
});

test("parser: format round trip and trailing rules", () => {
  const line = formatMessage({
    prefix: { nick: "osaka", user: "ivi", host: "h.local" },
    command: "privmsg",
    params: ["#gadka", "sata andagi"],
  });
  assert.equal(line, ":osaka!ivi@h.local PRIVMSG #gadka :sata andagi");
  assert.equal(parseMessage(line).params[1], "sata andagi");
  assert.equal(formatMessage({ command: "JOIN", params: ["#a"] }), "JOIN #a");
  assert.equal(formatMessage({ command: "PRIVMSG", params: ["#a", ""] }), "PRIVMSG #a :");
});

test("parser: rejects empty, bad command, overlong", () => {
  assert.equal(tryParseMessage("").ok, false);
  assert.equal(tryParseMessage(":onlyprefix").ok, false);
  assert.equal(tryParseMessage("1234 hi").ok, false);
  assert.equal(tryParseMessage("PRIVMSG #a :" + "x".repeat(600)).ok, false);
  assert.equal(tryParseMessage("PING :token\r\n").ok, true);
});

test("parser: casemapping rfc1459 and validation", () => {
  assert.equal(casemap("Osaka[]\\~"), "osaka{}|^");
  assert.equal(nickEqual("A[", "a{"), true);
  assert.equal(isValidNick("osaka"), true);
  assert.equal(isValidNick("9bad"), false);
  assert.equal(isValidNick("bad nick"), false);
  assert.equal(isChannelName("#gadka"), true);
  assert.equal(isChannelName("#bad chan"), false);
  assert.equal(isChannelName("gadka"), false);
});

test("parser: hostmask matching and normalisation", () => {
  assert.equal(normalizeMask("osaka"), "osaka!*@*");
  assert.equal(normalizeMask("*!*@*.local"), "*!*@*.local");
  assert.equal(matchMask("*!*@*.local", "osaka!ivi@host.local"), true);
  assert.equal(matchMask("bad!*@*", "osaka!ivi@host.local"), false);
  assert.equal(matchMask("osa?a!*@*", "osaka!ivi@host.local"), true);
});

test("numerics: names, codes, formatting", () => {
  assert.equal(numericName("001"), "RPL_WELCOME");
  assert.equal(numericName("433"), "ERR_NICKNAMEINUSE");
  assert.equal(numericCode("RPL_NAMREPLY"), "353");
  assert.equal(
    formatNumeric("irc.local", "osaka", "353", ["=", "#gadka"], "@osaka cwel"),
    ":irc.local 353 osaka = #gadka :@osaka cwel",
  );
});

test("modes: parsing args with params", () => {
  const { changes, errors } = parseChannelModeArgs("+ovk-b", ["alice", "bob", "secret", "bad!*@*"]);
  assert.deepEqual(errors, []);
  assert.deepEqual(changes.map((c) => `${c.sign}${c.mode}:${c.param}`), [
    "+o:alice", "+v:bob", "+k:secret", "-b:bad!*@*",
  ]);
  const state = createChannelModes();
  state.key = "pw";
  state.limit = 10;
  const summary = channelModeString(state);
  assert.match(summary.modestring, /k/);
  assert.deepEqual(summary.params, ["pw", "10"]);
});

test("ctcp: encode, decode, action, extract, dcc", () => {
  assert.equal(decodeCtcp(encodeCtcp("VERSION")).command, "VERSION");
  assert.equal(decodeAction(encodeAction("waves")), "waves");
  const mixed = extractCtcp(`hi ${encodeCtcp("PING", "123")} there`);
  assert.equal(mixed.plain, "hi  there");
  assert.equal(mixed.ctcp[0].args, "123");
  const dcc = parseDcc("SEND file.txt 2130706433 5000 1234");
  assert.equal(dcc.kind, "SEND");
  assert.equal(dcc.port, 5000);
  assert.equal(longToIp(ipToLong("127.0.0.1")), "127.0.0.1");
});

test("flood: token bucket refills deterministically", () => {
  const bucket = new TokenBucket({ capacity: 2, refillPerSecond: 1, now: 0 });
  assert.equal(bucket.tryConsume(1, 0).allowed, true);
  assert.equal(bucket.tryConsume(1, 0).allowed, true);
  const denied = bucket.tryConsume(1, 0);
  assert.equal(denied.allowed, false);
  assert.equal(denied.retryAfterMs, 1000);
  assert.equal(bucket.tryConsume(1, 1000).allowed, true);
});

test("flood: protector, queue, repeat detector", () => {
  const flood = new FloodProtector({ capacity: 4, refillPerSecond: 1 });
  assert.equal(flood.check("u1", "PRIVMSG", 0).allowed, true);
  assert.equal(flood.check("u1", "PRIVMSG", 0).allowed, true);
  assert.equal(flood.check("u1", "PRIVMSG", 0).allowed, false);
  assert.equal(flood.check("u1", "PONG", 0).allowed, true);
  const queue = new SendQueue({ burst: 2, intervalMs: 1000 });
  queue.enqueue("a"); queue.enqueue("b"); queue.enqueue("c");
  assert.deepEqual(queue.drain(0), ["a", "b"]);
  assert.deepEqual(queue.drain(1000), ["c"]);
  const repeats = new RepeatDetector({ maxRepeats: 2 });
  repeats.observe("u", "spam", 0);
  repeats.observe("u", "spam", 1);
  assert.equal(repeats.observe("u", "spam", 2).shouldBlock, true);
});

test("history: ring buffer, search, chathistory query", () => {
  const buffer = new HistoryBuffer({ capacity: 3 });
  for (let i = 1; i <= 5; i += 1) {
    buffer.push({ time: i * 1000, from: "osaka", target: "#a", text: `msg ${i}` });
  }
  assert.equal(buffer.size, 3);
  assert.deepEqual(buffer.latest(2).map((e) => e.text), ["msg 4", "msg 5"]);
  assert.equal(buffer.search("msg 4").length, 1);
  const store = new ChannelHistoryStore({});
  store.record("#a", { time: 1, from: "a", text: "one" });
  store.record("#a", { time: 2, from: "b", text: "two" });
  assert.deepEqual(store.query("#a", "LATEST", ["*", "1"]).map((e) => e.text), ["two"]);
  assert.deepEqual(store.query("#a", "BEFORE", ["msgid=2", "10"]).map((e) => e.text), ["one"]);
  assert.deepEqual(store.query("#a", "AFTER", ["msgid=1", "10"]).map((e) => e.text), ["two"]);
});

test("server: registration welcome burst, isupport, motd, lusers", () => {
  const { server } = makeServer();
  const conn = register(server, "osaka");
  assert.equal(conn.registered, true);
  assert.match(lines(conn), / 001 osaka :Welcome/);
  assert.match(lines(conn), / 005 osaka .*NETWORK=TempleOS-paw/);
  assert.match(lines(conn), / 372 osaka :- .*sata andagi/);
  assert.match(lines(conn), / 376 osaka :End of \/MOTD/);
  assert.match(lines(conn), / 251 osaka :There are/);
});

test("server: nick in use, erroneous nick, unregistered command", () => {
  const { server } = makeServer();
  register(server, "osaka");
  const second = server.connect(null, { host: "x.local" });
  server.receive(second.id, "JOIN #gadka");
  assert.match(lines(second), / 451 /);
  server.receive(second.id, "NICK OSAKA");
  assert.match(lines(second), / 433 \* OSAKA :Nickname is already in use/);
  server.receive(second.id, "NICK 9bad");
  assert.match(lines(second), / 432 /);
  server.receive(second.id, "NICK");
  assert.match(lines(second), / 431 /);
});

test("server: join creates channel, op, topic, names", () => {
  const { server } = makeServer();
  const a = register(server, "osaka");
  const b = register(server, "cwel");
  server.receive(a.id, "JOIN #gadka");
  assert.match(lines(a), /JOIN #gadka/);
  assert.match(lines(a), / 353 osaka = #gadka :@osaka/);
  assert.match(lines(a), / 366 osaka #gadka/);
  server.receive(b.id, "JOIN #gadka");
  assert.match(lines(a), /:cwel!cwel@cwel\.local JOIN #gadka/);
  assert.deepEqual(server.channelMembers("#gadka").map((m) => m.nick).sort(), ["cwel", "osaka"]);
  server.receive(a.id, "TOPIC #gadka :cute temple");
  assert.match(lines(b), /TOPIC #gadka :cute temple/);
  server.receive(b.id, "TOPIC #gadka");
  assert.match(lines(b), / 332 cwel #gadka :cute temple/);
  assert.match(lines(b), / 333 cwel #gadka/);
});

test("server: privmsg channel and private, away reply, errors", () => {
  const { server } = makeServer();
  const a = register(server, "osaka");
  const b = register(server, "cwel");
  server.receive(a.id, "JOIN #gadka");
  server.receive(b.id, "JOIN #gadka");
  b.outbox.length = 0;
  server.receive(a.id, "PRIVMSG #gadka :hello all");
  assert.match(lines(b), /PRIVMSG #gadka :hello all/);
  assert.doesNotMatch(lines(a), /PRIVMSG #gadka :hello all/);
  server.receive(b.id, "AWAY :sleeping");
  assert.match(lines(b), / 306 /);
  a.outbox.length = 0;
  server.receive(a.id, "PRIVMSG cwel :hi");
  assert.match(lines(a), / 301 osaka cwel :sleeping/);
  server.receive(a.id, "PRIVMSG nobody :hi");
  assert.match(lines(a), / 401 osaka nobody/);
  server.receive(a.id, "PRIVMSG #missing :hi");
  assert.match(lines(a), / 403 osaka #missing/);
  server.receive(a.id, "PRIVMSG");
  assert.match(lines(a), / 411 /);
  server.receive(a.id, "PRIVMSG #gadka");
  assert.match(lines(a), / 412 /);
});

test("server: part, quit, whowas, peers notified", () => {
  const { server } = makeServer();
  const a = register(server, "osaka");
  const b = register(server, "cwel");
  server.receive(a.id, "JOIN #gadka");
  server.receive(b.id, "JOIN #gadka");
  server.receive(b.id, "PART #gadka :bye");
  assert.match(lines(a), /PART #gadka :bye/);
  server.receive(b.id, "PART #gadka");
  assert.match(lines(b), / 442 /);
  server.receive(b.id, "JOIN #gadka");
  server.receive(b.id, "QUIT :gone fishing");
  assert.match(lines(a), /QUIT :gone fishing/);
  assert.equal(server.getUser("cwel"), null);
  server.receive(a.id, "WHOWAS cwel");
  assert.match(lines(a), / 314 osaka cwel/);
  assert.match(lines(a), / 369 osaka cwel/);
});

test("server: nick change updates channels and peers", () => {
  const { server } = makeServer();
  const a = register(server, "osaka");
  const b = register(server, "cwel");
  server.receive(a.id, "JOIN #gadka");
  server.receive(b.id, "JOIN #gadka");
  server.receive(a.id, "NICK osaka-chan");
  assert.match(lines(b), /NICK :osaka-chan/);
  assert.ok(server.getUser("osaka-chan"));
  assert.deepEqual(server.channelMembers("#gadka").map((m) => m.nick).sort(), ["cwel", "osaka-chan"]);
  server.receive(b.id, "PRIVMSG osaka-chan :hi");
  assert.match(lines(a), /PRIVMSG osaka-chan :hi/);
});

test("server: channel modes op/voice/ban/key/limit/invite/moderated", () => {
  const { server } = makeServer();
  const a = register(server, "osaka");
  const b = register(server, "cwel");
  const c = register(server, "debil");
  server.receive(a.id, "JOIN #gadka");
  server.receive(b.id, "JOIN #gadka");
  server.receive(a.id, "MODE #gadka +v cwel");
  assert.match(lines(b), /MODE #gadka \+v cwel/);
  server.receive(a.id, "MODE #gadka +m");
  b.outbox.length = 0;
  server.receive(c.id, "JOIN #gadka");
  server.receive(c.id, "PRIVMSG #gadka :can i speak");
  assert.match(lines(c), / 404 debil #gadka/);
  server.receive(a.id, "MODE #gadka -m+ik secret");
  server.receive(c.id, "PART #gadka");
  const d = register(server, "pedał".replace("ł", "l"));
  server.receive(d.id, "JOIN #gadka");
  assert.match(lines(d), / 473 /);
  server.receive(a.id, "INVITE pedal #gadka");
  assert.match(lines(a), / 341 osaka pedal #gadka/);
  assert.match(lines(d), /INVITE pedal #gadka/);
  server.receive(d.id, "JOIN #gadka wrongkey");
  assert.match(lines(d), / 475 /);
  server.receive(d.id, "JOIN #gadka secret");
  assert.ok(server.getChannel("#gadka").members.has("pedal"));
  server.receive(a.id, "MODE #gadka +b *!*@debil.local");
  server.receive(a.id, "MODE #gadka b");
  assert.match(lines(a), / 367 osaka #gadka \*!\*@debil\.local/);
  assert.match(lines(a), / 368 osaka #gadka/);
  server.receive(a.id, "MODE #gadka");
  assert.match(lines(a), / 324 osaka #gadka \+/);
  assert.match(lines(a), / 329 osaka #gadka/);
});

test("server: kick requires op, invite errors, topic lock", () => {
  const { server } = makeServer();
  const a = register(server, "osaka");
  const b = register(server, "cwel");
  server.receive(a.id, "JOIN #room");
  server.receive(b.id, "JOIN #room");
  server.receive(b.id, "KICK #room osaka :nope");
  assert.match(lines(b), / 482 /);
  server.receive(b.id, "TOPIC #room :hijack");
  assert.match(lines(b), / 482 /);
  server.receive(a.id, "INVITE cwel #room");
  assert.match(lines(a), / 443 /);
  server.receive(a.id, "KICK #room cwel :too cute");
  assert.match(lines(b), /KICK #room cwel :too cute/);
  assert.equal(server.getChannel("#room").members.has("cwel"), false);
  server.receive(a.id, "KICK #room cwel");
  assert.match(lines(a), / 441 /);
});

test("server: who, whois, ison, userhost, list, names", () => {
  const { server } = makeServer();
  const a = register(server, "osaka");
  const b = register(server, "cwel");
  server.receive(a.id, "JOIN #gadka");
  server.receive(b.id, "JOIN #gadka");
  server.receive(a.id, "WHOIS cwel");
  assert.match(lines(a), / 311 osaka cwel cwel cwel\.local \* :cwel Real/);
  assert.match(lines(a), / 319 osaka cwel :#gadka/);
  assert.match(lines(a), / 312 osaka cwel/);
  assert.match(lines(a), / 317 osaka cwel/);
  assert.match(lines(a), / 318 osaka cwel/);
  server.receive(a.id, "WHO #gadka");
  assert.match(lines(a), / 352 osaka #gadka/);
  assert.match(lines(a), / 315 osaka #gadka/);
  server.receive(a.id, "ISON osaka cwel nobody");
  assert.match(lines(a), / 303 osaka :osaka cwel/);
  server.receive(a.id, "USERHOST cwel");
  assert.match(lines(a), / 302 osaka :cwel=\+cwel@cwel\.local/);
  server.receive(a.id, "LIST");
  assert.match(lines(a), / 322 osaka #gadka 2/);
  assert.match(lines(a), / 323 osaka/);
  server.receive(a.id, "WHOIS nobody");
  assert.match(lines(a), / 401 osaka nobody/);
});

test("server: ping/pong, unknown, oper, wallops, kill, user modes", () => {
  const { server } = makeServer();
  const a = register(server, "osaka");
  const b = register(server, "cwel");
  server.receive(a.id, "PING :token123");
  assert.match(lines(a), /PONG .*token123/);
  server.receive(a.id, "FROBNICATE x");
  assert.match(lines(a), / 421 osaka FROBNICATE/);
  server.receive(a.id, "WALLOPS :hi");
  assert.match(lines(a), / 481 /);
  server.receive(a.id, "OPER osaka wrong");
  assert.match(lines(a), / 464 /);
  server.receive(a.id, "OPER osaka operpass");
  assert.match(lines(a), / 381 /);
  server.receive(b.id, "MODE cwel +w");
  server.receive(a.id, "WALLOPS :server news");
  assert.match(lines(b), /WALLOPS :server news/);
  server.receive(a.id, "MODE osaka");
  assert.match(lines(a), / 221 osaka \+io/);
  server.receive(a.id, "MODE cwel +i");
  assert.match(lines(a), / 502 /);
  server.receive(a.id, "KILL cwel :test");
  assert.equal(server.getUser("cwel"), null);
});

test("server: CAP negotiation delays registration, echo-message", () => {
  const { server } = makeServer();
  const conn = server.connect(null, { host: "cap.local" });
  server.receive(conn.id, "CAP LS 302");
  assert.match(lines(conn), /CAP \* LS :.*echo-message/);
  server.receive(conn.id, "CAP REQ :echo-message multi-prefix");
  assert.match(lines(conn), /CAP \* ACK :echo-message multi-prefix/);
  server.receive(conn.id, "NICK capuser");
  server.receive(conn.id, "USER cap 0 * :Cap User");
  assert.equal(conn.registered, false);
  server.receive(conn.id, "CAP END");
  assert.equal(conn.registered, true);
  server.receive(conn.id, "JOIN #echo");
  conn.outbox.length = 0;
  server.receive(conn.id, "PRIVMSG #echo :self echo");
  assert.match(lines(conn), /PRIVMSG #echo :self echo/);
});

test("server: chathistory playback and flood protection", () => {
  const { server } = makeServer();
  const a = register(server, "osaka");
  const b = register(server, "cwel");
  server.receive(a.id, "JOIN #hist");
  server.receive(b.id, "JOIN #hist");
  server.receive(a.id, "PRIVMSG #hist :first");
  server.receive(b.id, "PRIVMSG #hist :second");
  b.outbox.length = 0;
  server.receive(b.id, "CHATHISTORY LATEST #hist * 10");
  assert.match(lines(b), /BATCH \+history chathistory #hist/);
  assert.match(lines(b), /PRIVMSG #hist :first/);
  assert.match(lines(b), /PRIVMSG #hist :second/);
  assert.match(lines(b), /BATCH -history/);

  const flooded = makeServer({ flood: { enabled: true, capacity: 4, refillPerSecond: 0.001 } });
  const f = register(flooded.server, "spammer");
  flooded.server.receive(f.id, "JOIN #x");
  flooded.server.receive(f.id, "PRIVMSG #x :one");
  flooded.server.receive(f.id, "PRIVMSG #x :two");
  assert.match(lines(f), /Excess Flood/);
});

test("client: registration lines, welcome, isupport, motd state", () => {
  const client = new IrcClient({ nick: "osaka", username: "ivi", realname: "Osaka" });
  assert.deepEqual(client.registrationLines(), [
    "NICK osaka",
    "USER ivi 0 * :Osaka",
  ]);
  client.receive(":irc.local 001 osaka :Welcome");
  client.receive(":irc.local 005 osaka NETWORK=TempleOS-paw CASEMAPPING=rfc1459 :are supported by this server");
  client.receive(":irc.local 375 osaka :- MOTD -");
  client.receive(":irc.local 372 osaka :- hello");
  client.receive(":irc.local 376 osaka :End of /MOTD command");
  assert.equal(client.registered, true);
  assert.equal(client.network, "TempleOS-paw");
  assert.equal(client.isupport.CASEMAPPING, "rfc1459");
  assert.deepEqual(client.motd, ["hello"]);
});

test("client: channel state from join/names/topic/mode/message/kick", () => {
  const client = new IrcClient({ nick: "osaka" });
  client.receive(":irc.local 001 osaka :Welcome");
  client.receive(":osaka!ivi@h.local JOIN #gadka");
  client.receive(":cwel!c@h.local JOIN #gadka");
  client.receive(":irc.local 353 osaka = #gadka :@osaka +cwel");
  client.receive(":irc.local 366 osaka #gadka :End of /NAMES list");
  client.receive(":irc.local 332 osaka #gadka :cute topic");
  const channel = client.getChannel("#gadka");
  assert.equal(channel.joined, true);
  assert.equal(channel.topic, "cute topic");
  assert.equal(channel.isOp("osaka"), true);
  assert.equal(channel.hasVoice("cwel"), true);
  client.receive(":cwel!c@h.local PRIVMSG #gadka :osaka hi");
  assert.equal(channel.unread, 1);
  assert.equal(channel.mentions, 1);
  client.markRead("#gadka");
  assert.equal(channel.unread, 0);
  client.receive(":osaka!ivi@h.local MODE #gadka +o cwel");
  assert.equal(channel.isOp("cwel"), true);
  client.receive(":cwel!c@h.local KICK #gadka osaka :bye");
  assert.equal(channel.joined, false);
});

test("client: ping auto-pong, ctcp version reply, nick retry", () => {
  const client = new IrcClient({ nick: "osaka" });
  client.receive("PING :abc");
  assert.ok(client.outbox.includes("PONG abc"));
  client.receive(":cwel!c@h.local PRIVMSG osaka :\x01VERSION\x01");
  assert.ok(client.outbox.some((line) => line.startsWith("NOTICE cwel :\x01VERSION")));
  client.receive(":cwel!c@h.local PRIVMSG #gadka :\x01ACTION waves\x01");
  assert.ok(client.eventLog.some((entry) => entry.event === "action"));
  const retry = new IrcClient({ nick: "taken" });
  retry.receive(":irc.local 433 * taken :Nickname is already in use");
  assert.ok(retry.outbox.includes("NICK taken_"));
});

test("network: multiple clients deterministic simulation", () => {
  const network = new IrcNetwork({});
  const osaka = network.createClient("osaka");
  const cwel = network.createClient("cwel");
  const debil = network.createClient("debil");
  osaka.join("#gadka");
  cwel.join("#gadka");
  debil.join("#gadka");
  osaka.topic("#gadka", "sata andagi temple");
  osaka.privmsg("#gadka", "hello girls");
  cwel.action("#gadka", "waves");
  assert.equal(osaka.client.registered, true);
  assert.equal(cwel.client.getChannel("#gadka").topic, "sata andagi temple");
  assert.ok(cwel.hasLine("PRIVMSG #gadka :hello girls"));
  assert.ok(debil.hasLine("ACTION waves"));
  assert.deepEqual(
    network.server.channelMembers("#gadka").map((m) => m.nick).sort(),
    ["cwel", "debil", "osaka"],
  );
  const snapshot = network.snapshot();
  assert.equal(snapshot.server.channels[0].name, "#gadka");
  assert.equal(snapshot.clients.length, 3);
});

test("network: latency ticks and deterministic fingerprint", () => {
  const run = () => {
    const network = new IrcNetwork({ latencyTicks: 2, autoDeliver: false });
    const a = network.createClient("alice");
    const b = network.createClient("bob");
    network.runUntilIdle();
    a.join("#room");
    b.join("#room");
    network.runUntilIdle();
    a.privmsg("#room", "deterministic hello");
    assert.equal(b.hasLine("deterministic hello"), false);
    network.runUntilIdle();
    assert.equal(b.hasLine("deterministic hello"), true);
    return network.deterministicFingerprint();
  };
  assert.equal(run(), run());
  const clock = new DeterministicClock(1000);
  clock.advance(500);
  assert.equal(clock.now(), 1500);
  assert.equal(clock.elapsed(), 500);
});

test("network: scenario helper, kick/invite/mode/whois end to end", () => {
  const { network, actors } = simulateScenario([
    { action: "connect", nick: "osaka" },
    { action: "connect", nick: "cwel" },
    { action: "join", nick: "osaka", args: ["#gadka"] },
    { action: "join", nick: "cwel", args: ["#gadka"] },
    { action: "privmsg", nick: "osaka", args: ["#gadka", "scenario works"] },
  ]);
  assert.ok(actors.get("cwel").hasLine("scenario works"));
  const osaka = actors.get("osaka");
  const cwel = actors.get("cwel");
  osaka.mode("#gadka", "+v", ["cwel"]);
  assert.equal(cwel.client.getChannel("#gadka").hasVoice("cwel"), true);
  osaka.whois("cwel");
  assert.ok(osaka.client.eventLog.some((entry) => entry.event === "whois"));
  osaka.kick("#gadka", "cwel", "test kick");
  assert.equal(cwel.client.getChannel("#gadka").joined, false);
  osaka.invite("cwel", "#gadka");
  assert.ok(cwel.hasLine("INVITE cwel #gadka"));
  cwel.join("#gadka");
  assert.equal(cwel.client.getChannel("#gadka").joined, true);
  assert.match(network.transcriptText(), /osaka -> server: JOIN #gadka/);
});

test("network: private messages, away, nick change, quit propagation", () => {
  const network = new IrcNetwork({});
  const osaka = network.createClient("osaka", { channels: ["#gadka"] });
  const cwel = network.createClient("cwel", { channels: ["#gadka"] });
  osaka.privmsg("cwel", "secret sata");
  assert.ok(cwel.hasLine("PRIVMSG cwel :secret sata"));
  cwel.away("napping");
  osaka.privmsg("cwel", "wake up");
  assert.ok(osaka.hasLine("301 osaka cwel :napping"));
  cwel.nickCommand("cwel-chan");
  assert.equal(cwel.client.nick, "cwel-chan");
  assert.ok(osaka.client.getChannel("#gadka").members.has("cwel-chan"));
  cwel.quit("bye bye");
  assert.equal(network.server.getUser("cwel-chan"), null);
  assert.ok(osaka.hasLine("QUIT :bye bye"));
});
