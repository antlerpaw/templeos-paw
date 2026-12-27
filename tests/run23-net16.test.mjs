import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createWorld, demoScenario, Homeserver, FederationNetwork, MatrixClientLite,
  VirtualClock, SeededRng, RateLimiter, canonicalStringify, hashObject,
  createEvent, verifyEvent, redactEventCopy, ET, StateMap, resolveState,
  computeStateAt, DeviceKeys, OlmSessionLite, GroupSessionLite, CryptoStoreLite,
  KeyBackupLite, CrossSigningLite, TrustStore, fingerprintOf, safetyNumber,
  EDUCATIONAL_NOTICE, makeTransaction, verifyTransactionLite, presenceEdu,
  typingEdu, aggregateReactions, applyEdits, parseUserId, encodeSinceToken,
  decodeSinceToken, defaultPowerLevels, validatePowerLevelChange,
} from '../src/net16/index.mjs';

function world2() {
  const w = createWorld({ serverNames: ['a.local', 'b.local'], seed: 5 });
  const alice = w.makeClient('a.local');
  const bob = w.makeClient('b.local');
  alice.register('alice', 'alice-pass');
  bob.register('bob', 'bob-pass');
  return { ...w, alice, bob };
}
function localPair() {
  const clock = new VirtualClock();
  const server = new Homeserver({ serverName: 'home.local', clock, seed: 11 });
  const alice = new MatrixClientLite({ server, clock });
  const bob = new MatrixClientLite({ server, clock });
  alice.register('alice', 'alice-pass');
  bob.register('bob', 'bob-pass');
  return { clock, server, alice, bob };
}

test('util: canonical json, rng determinism, clock timers, rate limiter', () => {
  assert.equal(canonicalStringify({ b: 1, a: [2, 3] }), '{"a":[2,3],"b":1}');
  assert.equal(hashObject({ a: 1, b: 2 }), hashObject({ b: 2, a: 1 }));
  const r1 = new SeededRng(42); const r2 = new SeededRng(42);
  assert.equal(r1.hex(9), r2.hex(9));
  assert.equal(r1.bytes(7).length, 7);
  const clock = new VirtualClock(1000);
  let fired = 0;
  clock.schedule(500, () => fired++);
  clock.advance(499); assert.equal(fired, 0);
  clock.advance(1); assert.equal(fired, 1);
  const limiter = new RateLimiter({ clock, capacity: 2, refillPerSecond: 1 });
  assert.equal(limiter.tryAcquire('u').allowed, true);
  assert.equal(limiter.tryAcquire('u').allowed, true);
  assert.equal(limiter.tryAcquire('u').allowed, false);
  clock.advance(1000);
  assert.equal(limiter.tryAcquire('u').allowed, true);
  assert.deepEqual(parseUserId('@alice:a.local'), { localpart: 'alice', server: 'a.local', userId: '@alice:a.local' });
  assert.equal(decodeSinceToken(encodeSinceToken(17)), 17);
});

test('events: hash chain ids, verification, tamper detection, redaction', () => {
  const ev = createEvent({ roomId: '!r:a.local', sender: '@alice:a.local', type: ET.MESSAGE,
    content: { msgtype: 'm.text', body: 'hi' }, prevEvents: [], depth: 1,
    origin: 'a.local', originServerTs: 123 });
  assert.ok(ev.event_id.startsWith('$'));
  assert.equal(verifyEvent(ev).ok, true);
  const tampered = { ...ev, content: { msgtype: 'm.text', body: 'evil' } };
  assert.equal(verifyEvent(tampered).ok, false);
  const redacted = redactEventCopy(ev);
  assert.deepEqual(redacted.content, {});
  const member = createEvent({ roomId: '!r:a.local', sender: '@alice:a.local', type: ET.MEMBER,
    content: { membership: 'join', displayname: 'Alice' }, stateKey: '@alice:a.local',
    origin: 'a.local', originServerTs: 1 });
  assert.equal(redactEventCopy(member).content.membership, 'join');
  assert.equal(redactEventCopy(member).content.displayname, undefined);
});

test('power levels validation prevents escalation', () => {
  const pl = defaultPowerLevels('@alice:a.local');
  assert.equal(validatePowerLevelChange(pl, { ...pl, users: { '@alice:a.local': 100, '@bob:a.local': 50 } },
    '@alice:a.local').ok, true);
  const bobPl = { ...pl, users: { '@alice:a.local': 100, '@bob:a.local': 50 } };
  assert.equal(validatePowerLevelChange(bobPl,
    { ...bobPl, users: { '@alice:a.local': 0, '@bob:a.local': 50 } }, '@bob:a.local').ok, false);
  assert.equal(validatePowerLevelChange(bobPl,
    { ...bobPl, users: { '@alice:a.local': 100, '@bob:a.local': 100 } }, '@bob:a.local').ok, false);
});

test('server: register/login, room lifecycle, invite-only enforcement', () => {
  const { server, alice, bob } = localPair();
  assert.throws(() => server.register('alice', 'whatever-pass'), /already exists/);
  assert.throws(() => server.login('alice', 'wrong-pass'), /invalid/);
  const { roomId, alias } = alice.createRoom({ name: 'club', aliasLocalpart: 'club' });
  assert.equal(alias, '#club:home.local');
  assert.throws(() => bob.joinRoom(roomId), /cannot join/);
  alice.invite(roomId, bob.userId);
  bob.syncOnce();
  assert.equal(bob.invites.size, 1);
  bob.joinRoom(roomId);
  assert.equal(server.membership(roomId, bob.userId), 'join');
  assert.equal(server.resolveRoomId('#club:home.local'), roomId);
  const dir = server.publicRooms();
  assert.equal(dir.chunk.length, 0);
  const pub = alice.createRoom({ name: 'plaza', preset: 'public_chat' });
  assert.equal(server.publicRooms({ searchTerm: 'plaza' }).chunk.length, 1);
  bob.joinRoom(pub.roomId);
  assert.equal(server.getJoinedMembers(pub.roomId).joined[bob.userId].display_name, 'bob');
});

test('membership: kick, ban, unban, knock, leave', () => {
  const { server, alice, bob } = localPair();
  const carol = new MatrixClientLite({ server });
  carol.register('carol', 'carol-pass');
  const { roomId } = alice.createRoom({ name: 'mod', preset: 'public_chat' });
  bob.joinRoom(roomId);
  assert.throws(() => bob.kick(roomId, alice.userId), /insufficient power/);
  alice.kick(roomId, bob.userId, 'spam');
  assert.equal(server.membership(roomId, bob.userId), 'leave');
  bob.joinRoom(roomId);
  alice.ban(roomId, bob.userId, 'really spam');
  assert.equal(server.membership(roomId, bob.userId), 'ban');
  assert.throws(() => bob.joinRoom(roomId), /cannot join|banned/);
  alice.unban(roomId, bob.userId);
  bob.joinRoom(roomId);
  assert.equal(server.membership(roomId, bob.userId), 'join');
  const knockRoom = alice.createRoom({ name: 'knocky', joinRule: 'knock' });
  carol.server.knock(carol.userId, knockRoom.roomId, 'please');
  assert.equal(server.membership(knockRoom.roomId, carol.userId), 'knock');
  alice.invite(knockRoom.roomId, carol.userId);
  carol.joinRoom(knockRoom.roomId);
  assert.equal(server.membership(knockRoom.roomId, carol.userId), 'join');
  bob.leaveRoom(roomId);
  assert.equal(server.membership(roomId, bob.userId), 'leave');
});

test('messages: send, edit, react, reply, thread, redact, search, txn dedup', () => {
  const { server, alice, bob } = localPair();
  const { roomId } = alice.createRoom({ name: 'chat', preset: 'public_chat' });
  bob.joinRoom(roomId);
  const m1 = alice.sendText(roomId, 'sata andagi is great');
  const dup = server.sendMessage(alice.userId, roomId, 'sata andagi is great', { txnId: 'fixed-1' });
  const dup2 = server.sendMessage(alice.userId, roomId, 'sata andagi is great', { txnId: 'fixed-1' });
  assert.equal(dup.eventId, dup2.eventId);
  assert.equal(dup2.duplicate, true);
  bob.syncOnce();
  bob.react(roomId, m1.eventId, '🍩');
  alice.react(roomId, m1.eventId, '🍩');
  alice.syncOnce();
  const reactions = server.reactionsFor(roomId, m1.eventId);
  assert.equal(reactions[0].count, 2);
  assert.throws(() => bob.editMessage(roomId, m1.eventId, 'hacked'), /only edit own/);
  alice.editMessage(roomId, m1.eventId, 'sata andagi is the best');
  bob.syncOnce();
  const timeline = bob.timeline(roomId);
  const edited = timeline.find((t) => t.eventId === m1.eventId);
  assert.equal(edited.body, 'sata andagi is the best');
  assert.equal(edited.edited, true);
  const reply = bob.reply(roomId, m1.eventId, 'agreed');
  assert.ok(reply.eventId);
  bob.threadReply(roomId, m1.eventId, 'thread one');
  alice.threadReply(roomId, m1.eventId, 'thread two');
  const thread = server.getThread(alice.userId, roomId, m1.eventId);
  assert.equal(thread.count, 2);
  assert.equal(server.listThreads(alice.userId, roomId)[0].count, 2);
  assert.equal(server.searchMessages(bob.userId, 'andagi').count >= 1, true);
  const secret = bob.sendText(roomId, 'secret donut');
  alice.redact(roomId, secret.eventId, 'mod');
  bob.syncOnce();
  const redactedItem = bob.timeline(roomId).find((t) => t.eventId === secret.eventId);
  assert.equal(redactedItem.redacted, true);
  assert.equal(redactedItem.body, null);
});

test('sync: since token, limited timeline, invites, presence, typing, receipts, unread', () => {
  const { clock, server, alice, bob } = localPair();
  const { roomId } = alice.createRoom({ name: 'syncy', preset: 'public_chat' });
  bob.joinRoom(roomId);
  bob.syncOnce();
  for (let i = 0; i < 5; i++) alice.sendText(roomId, `msg ${i} @bob:home.local`);
  const limited = server.sync(bob.userId, { since: bob.nextBatch, timelineLimit: 2 });
  assert.equal(limited.rooms.join[roomId].timeline.limited, true);
  assert.equal(limited.rooms.join[roomId].timeline.events.length, 2);
  assert.ok(limited.rooms.join[roomId].timeline.prev_batch);
  assert.equal(limited.rooms.join[roomId].unread_notifications.notification_count, 5);
  assert.equal(limited.rooms.join[roomId].unread_notifications.highlight_count, 5);
  bob.syncOnce();
  assert.equal(bob.mentionsOfMe(roomId).length, 5);
  bob.markRoomRead(roomId);
  assert.equal(server.unreadCounts(bob.userId, roomId).notification_count, 0);
  alice.setTyping(roomId, true);
  assert.deepEqual(server.typingUsers(roomId), [alice.userId]);
  clock.advance(31000);
  assert.deepEqual(server.typingUsers(roomId), []);
  alice.setPresence('unavailable', 'daydreaming');
  const sync2 = server.sync(bob.userId, {});
  const pres = sync2.presence.events.find((e) => e.sender === alice.userId);
  assert.equal(pres.content.presence, 'unavailable');
  assert.equal(pres.content.status_msg, 'daydreaming');
  const page = server.getRoomMessages(bob.userId, roomId, { dir: 'b', limit: 3 });
  assert.equal(page.chunk.length, 3);
  assert.ok(page.end);
  const page2 = server.getRoomMessages(bob.userId, roomId, { dir: 'b', limit: 3, from: page.end });
  assert.ok(page2.chunk.length >= 1);
  assert.notEqual(page.chunk[0].event_id, page2.chunk[0].event_id);
  const backfilled = bob.backfill(roomId, 3);
  assert.ok(backfilled.chunk.length >= 1);
});

test('state resolution lite: conflicting name/power forks converge deterministically', () => {
  const { server, alice, bob } = localPair();
  const { roomId } = alice.createRoom({ name: 'original', preset: 'public_chat' });
  bob.joinRoom(roomId);
  alice.setPowerLevel?.(roomId, bob.userId, 50);
  const base = server.stateOf(roomId);
  const forkA = base.clone();
  const forkB = base.clone();
  const mk = (sender, name, ts) => createEvent({ roomId, sender, type: ET.NAME,
    content: { name }, stateKey: '', prevEvents: [], depth: 99, origin: 'home.local',
    originServerTs: ts });
  forkA.set(mk(alice.userId, 'name from alice', 2000));
  forkB.set(mk(bob.userId, 'name from bob', 1000));
  const resolved1 = resolveState([forkA, forkB]);
  const resolved2 = resolveState([forkB, forkA]);
  assert.equal(resolved1.state.getBy(ET.NAME).content.name,
    resolved2.state.getBy(ET.NAME).content.name);
  assert.ok(resolved1.conflictedKeys.some((k) => k.startsWith(ET.NAME)));
  const atCreate = computeStateAt(server.roomRecord(roomId).timeline,
    server.roomRecord(roomId).timeline[0].event_id);
  assert.ok(atCreate.getBy(ET.CREATE));
  const described = server.describeRoom(roomId);
  assert.equal(described.name, 'original');
  assert.ok(described.stateHash);
});

test('media lite, account data, tags, filters, push rules', () => {
  const { server, alice, bob } = localPair();
  const up = alice.uploadMedia(Buffer.from('fake-png-bytes'), { filename: 'donut.png', width: 640, height: 480 });
  assert.ok(up.contentUri.startsWith('mxc://home.local/'));
  const dl = bob.downloadMedia(up.contentUri);
  assert.equal(dl.data.toString(), 'fake-png-bytes');
  assert.equal(server.mediaInfo(up.contentUri).contentType, 'image/png');
  assert.equal(server.thumbnailInfo(up.contentUri, 320, 240).thumbnail.width, 320);
  assert.throws(() => server.deleteMedia(bob.userId, up.contentUri), /only uploader/);
  const { roomId } = alice.createRoom({ name: 'media', preset: 'public_chat' });
  bob.joinRoom(roomId);
  alice.sendImage(roomId, up.contentUri, 'donut.png', { w: 640, h: 480 });
  bob.syncOnce();
  assert.ok(bob.renderRoom(roomId).includes('donut.png'));
  server.setAccountData(alice.userId, 'm.direct', { [bob.userId]: [roomId] });
  assert.deepEqual(server.getAccountData(alice.userId, 'm.direct'), { [bob.userId]: [roomId] });
  server.setRoomTag(alice.userId, roomId, 'm.favourite', 0.5);
  assert.equal(server.getAccountData(alice.userId, 'm.tag', roomId).tags['m.favourite'].order, 0.5);
  server.removeRoomTag(alice.userId, roomId, 'm.favourite');
  const { filterId } = server.createFilter(alice.userId, { room: { timeline: { limit: 5 } } });
  assert.equal(server.getFilter(alice.userId, filterId).room.timeline.limit, 5);
  server.setPushRule(bob.userId, { ruleId: 'donut', pattern: 'donut', notify: true });
  assert.equal(server.evaluatePush(bob.userId,
    { type: ET.MESSAGE, content: { body: 'donut time' } }).ruleId, 'donut');
  assert.throws(() => alice.uploadMedia(Buffer.alloc(server.mediaMaxBytes + 1)), /exceeds/);
});

test('rate limiting on messages', () => {
  const clock = new VirtualClock();
  const server = new Homeserver({ serverName: 'rl.local', clock,
    rateLimits: { messageCapacity: 3, messageRefill: 1 } });
  const alice = new MatrixClientLite({ server, clock });
  alice.register('alice', 'alice-pass');
  const { roomId } = alice.createRoom({ name: 'rl', preset: 'public_chat' });
  alice.sendText(roomId, 'one'); alice.sendText(roomId, 'two'); alice.sendText(roomId, 'three');
  assert.throws(() => alice.sendText(roomId, 'four'), /rate limited/);
  clock.advance(1000);
  alice.sendText(roomId, 'four');
  assert.ok(server.stats().rateLimits.message.rejected >= 1);
});

test('e2ee lite: device keys, olm session, ratchet out-of-order, tamper fails', () => {
  assert.ok(EDUCATIONAL_NOTICE.includes('EDUCATIONAL'));
  const aliceKeys = new DeviceKeys({ userId: '@alice:a.local', deviceId: 'ALICE1', seed: 'a' });
  const bobKeys = new DeviceKeys({ userId: '@bob:b.local', deviceId: 'BOB1', seed: 'b' });
  const bobOneTime = bobKeys.generateOneTimeKeys(5);
  const claimed = { [Object.keys(bobOneTime)[0]]: Object.values(bobOneTime)[0] };
  const outbound = OlmSessionLite.initOutbound(aliceKeys, bobKeys.publicBundle(), claimed);
  const m0 = outbound.encrypt('hello bob');
  const m1 = outbound.encrypt('second');
  const m2 = outbound.encrypt('third');
  const oneTimeId = Object.values(m0.ciphertext)[0].one_time_key_id;
  const inbound = OlmSessionLite.initInbound(bobKeys, aliceKeys.identityKey,
    '@alice:a.local', 'ALICE1', oneTimeId);
  assert.equal(inbound.decrypt(m2), 'third');
  assert.equal(inbound.decrypt(m0), 'hello bob');
  assert.equal(inbound.decrypt(m1), 'second');
  assert.throws(() => inbound.decrypt(m1), /already decrypted/);
  const m3 = outbound.encrypt('fourth');
  const entry = Object.values(m3.ciphertext)[0];
  const tampered = { ...m3, ciphertext: { [bobKeys.identityKey]:
    { ...entry, body: entry.body.slice(0, -4) + 'AAAA' } } };
  assert.throws(() => inbound.decrypt(tampered), /decryption failed/);
  assert.equal(fingerprintOf(aliceKeys.identityKey).split(' ').length, 10);
  assert.equal(safetyNumber(aliceKeys.identityKey, bobKeys.identityKey),
    safetyNumber(bobKeys.identityKey, aliceKeys.identityKey));
});

test('e2ee lite: megolm group session, sharing, rotation, backup, cross-signing, trust', () => {
  const alice = new CryptoStoreLite({ userId: '@alice:a.local', deviceId: 'A1', seed: 'alice' });
  const bob = new CryptoStoreLite({ userId: '@bob:b.local', deviceId: 'B1', seed: 'bob' });
  const session = alice.ensureOutboundGroup('!r:a.local');
  bob.importRoomKey(session.sharePayload().content);
  const enc1 = alice.encryptRoomMessage('!r:a.local', { msgtype: 'm.text', body: 'secret club' });
  const dec = bob.decryptRoomEvent({ type: ET.ENCRYPTED, content: enc1.content });
  assert.equal(dec.decrypted, true);
  assert.equal(dec.content.body, 'secret club');
  const stranger = new CryptoStoreLite({ userId: '@eve:e.local', deviceId: 'E1', seed: 'eve' });
  assert.equal(stranger.decryptRoomEvent({ type: ET.ENCRYPTED, content: enc1.content }).decrypted, false);
  const small = GroupSessionLite.createOutbound({ roomId: '!r:a.local',
    deviceKeys: alice.deviceKeys, rotationMsgs: 2 });
  small.encryptEvent({ body: '1' }); small.encryptEvent({ body: '2' });
  assert.equal(small.needsRotation(), true);
  assert.equal(small.needsRotation(true), true);
  alice.enableBackup('correct horse');
  alice.backupAllSessions();
  const exported = alice.backup.export();
  const restored = KeyBackupLite.restore('correct horse', exported.salt);
  restored.import(exported);
  const restoredSession = restored.restoreSession('!r:a.local', session.sessionId);
  assert.equal(restoredSession.sessionId, session.sessionId);
  const wrong = KeyBackupLite.restore('wrong passphrase', exported.salt);
  wrong.import(exported);
  assert.throws(() => wrong.restoreSession('!r:a.local', session.sessionId), /decryption failed/);
  const xs = new CrossSigningLite('@alice:a.local');
  const signed = xs.signDevice(alice.deviceKeys);
  assert.ok(Object.keys(signed.signatures['@alice:a.local']).length >= 2);
  assert.equal(xs.isDeviceSigned('A1'), true);
  const trust = new TrustStore();
  trust.verifyDevice('@bob:b.local', 'B1', bob.deviceKeys.identityKey,
    fingerprintOf(bob.deviceKeys.identityKey));
  assert.equal(trust.getTrust('@bob:b.local', 'B1').level, 'verified');
  assert.throws(() => trust.verifyDevice('@bob:b.local', 'B1',
    bob.deviceKeys.identityKey, 'DEAD BEEF'), /fingerprint mismatch/);
});

test('encrypted room end-to-end via client SDK and to-device key sharing', () => {
  const { server, alice, bob } = localPair();
  alice.enableEncryption('alice-seed');
  bob.enableEncryption('bob-seed');
  const { roomId } = alice.createRoom({ name: 'secret', preset: 'public_chat', encryption: true });
  bob.joinRoom(roomId);
  bob.syncOnce();
  alice.syncOnce();
  alice.sendText(roomId, 'the donut is in the oven');
  bob.syncOnce();
  const rendered = bob.renderRoom(roomId);
  assert.ok(rendered.includes('the donut is in the oven'), rendered);
  const raw = server.roomRecord(roomId).timeline.find((e) => e.type === ET.ENCRYPTED);
  assert.ok(raw);
  assert.equal(JSON.stringify(raw.content).includes('donut is in'), false);
  bob.sendText(roomId, 'copy that');
  alice.syncOnce();
  assert.ok(alice.renderRoom(roomId).includes('copy that'));
  assert.ok(server.oneTimeKeyCounts(bob.userId, bob.deviceId).signed_curve25519 >= 1);
  const claimed = server.claimOneTimeKeys({ [bob.userId]: { [bob.deviceId]: 'signed_curve25519' } });
  assert.ok(Object.keys(claimed.oneTimeKeys[bob.userId][bob.deviceId]).length === 1);
});

test('federation: two servers, remote join, messages both ways, convergence', () => {
  const { network, servers, alice, bob } = world2();
  const { roomId } = alice.createRoom({ name: 'fed club', preset: 'public_chat' });
  bob.joinRoom(roomId);
  alice.sendText(roomId, 'from a');
  bob.syncOnce();
  assert.ok(bob.renderRoom(roomId).includes('from a'));
  bob.sendText(roomId, 'from b');
  alice.syncOnce();
  assert.ok(alice.renderRoom(roomId).includes('from b'));
  const divergence = network.roomDivergence(roomId);
  assert.equal(divergence.converged, true);
  assert.equal(servers['a.local'].membership(roomId, bob.userId), 'join');
  assert.equal(servers['b.local'].membership(roomId, alice.userId), 'join');
  assert.throws(() => network.queryDirectory('a.local', '#nope:a.local'), /not found/);
});

test('federation: invite remote, EDUs presence/typing/receipt, txn dedup and signature', () => {
  const { network, servers, alice, bob } = world2();
  const { roomId } = alice.createRoom({ name: 'private fed' });
  alice.invite(roomId, bob.userId);
  bob.syncOnce();
  assert.equal(bob.invites.size, 1);
  bob.joinRoom(roomId);
  alice.sendText(roomId, 'welcome bob');
  bob.syncOnce();
  assert.ok(bob.renderRoom(roomId).includes('welcome bob'));
  bob.setPresence('unavailable', 'sleepy');
  assert.equal(servers['a.local'].getPresence(bob.userId).presence, 'unavailable');
  bob.setTyping(roomId, true);
  assert.deepEqual(servers['a.local'].typingUsers(roomId), [bob.userId]);
  const last = bob.room(roomId).timeline.at(-1);
  bob.sendReceipt(roomId, last.event_id);
  assert.ok(Object.keys(servers['a.local'].receiptsFor(roomId)).length >= 1);
  const txn = makeTransaction({ origin: 'a.local', destination: 'b.local',
    pdus: [], edus: [presenceEdu(alice.userId, 'online'), typingEdu(roomId, alice.userId, true)],
    txnId: 'txn-fixed' });
  assert.equal(verifyTransactionLite(txn).ok, true);
  const first = network.receiveTransaction(servers['b.local'], txn);
  const second = network.receiveTransaction(servers['b.local'], txn);
  assert.equal(first.duplicate, false);
  assert.equal(second.duplicate, true);
  const bad = { ...txn, transaction_id: 'txn-bad', edus: [] };
  assert.throws(() => network.receiveTransaction(servers['b.local'], bad), /signature/);
  assert.equal(network.wellKnown('a.local')['m.server'], 'a.local:8448');
  assert.ok(network.publishKeys('a.local').verify_keys['ed25519:net16lite'].key);
});

test('federation: partition, heal, backfill, missing events, drop/duplicate links', () => {
  const { network, servers, alice, bob } = world2();
  const { roomId } = alice.createRoom({ name: 'partitioned', preset: 'public_chat' });
  bob.joinRoom(roomId);
  network.partition('a.local', 'b.local');
  alice.sendText(roomId, 'while partitioned');
  bob.syncOnce();
  assert.equal(bob.renderRoom(roomId).includes('while partitioned'), false);
  const healed = network.heal('a.local', 'b.local');
  assert.ok(healed.delivered >= 1);
  bob.syncOnce();
  assert.ok(bob.renderRoom(roomId).includes('while partitioned'));
  const missing = network.getMissingEvents('a.local', roomId, [], [], 5);
  assert.ok(missing.events.length >= 1);
  const backfill = network.backfill('a.local', 'b.local', roomId, [], 100);
  assert.equal(backfill.returned >= 1, true);
  assert.equal(backfill.imported, 0);
  const link = network.link('a.local', 'b.local');
  link.duplicateNext = 1;
  alice.sendText(roomId, 'duplicated delivery');
  bob.syncOnce();
  const copies = bob.room(roomId).timeline.filter((e) => e.content?.body === 'duplicated delivery');
  assert.equal(copies.length, 1);
  assert.equal(network.roomDivergence(roomId).converged, true);
  assert.ok(servers['b.local'].stats().counters.federationIn >= 1);
});

test('client SDK: room list, unread, render with reactions, session export, demo', () => {
  const { alice, bob } = localPair();
  const { roomId } = alice.createRoom({ name: 'sdk', preset: 'public_chat' });
  bob.joinRoom(roomId);
  const m = alice.sendText(roomId, 'hello sdk');
  bob.syncOnce();
  bob.react(roomId, m.eventId, '☁️');
  alice.syncOnce();
  assert.ok(alice.renderRoom(roomId).includes('☁️x1'));
  assert.equal(bob.roomList()[0].name, 'sdk');
  assert.equal(bob.searchLocal('sdk').length >= 1, true);
  assert.equal(alice.exportSession().userId, alice.userId);
  assert.equal(alice.describe().rooms >= 1, true);
  const demo = demoScenario();
  assert.ok(demo.aliceView.includes('hello from umi'));
  assert.ok(demo.bobView.includes('hello from sakura'));
  const reactions = aggregateReactions(demo.world.servers['sakura.local']
    .roomRecord(demo.roomId).timeline);
  assert.equal(reactions.size, 0);
  const edited = applyEdits([]);
  assert.equal(edited.size, 0);
});
