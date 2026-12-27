import { ET, verifyEvent, clientEvent, membershipOf } from './events.mjs';
import { joinedMembers, membershipsFromState, roomProfileFromState } from './state.mjs';
import {
  ERR, fail, assertOk, requireString, requireObject, VirtualClock, SeededRng,
  sha256Hex, hmacHex, canonicalStringify, deepClone, serverOfId, isValidUserId,
  isValidRoomId, clamp, Emitter, unique,
} from './util.mjs';
export function serverSigningKey(serverName) {
  return sha256Hex(`net16-server-key:${serverName}`);
}
export function signTransactionLite(txn, serverName) {
  const { signatures, ...rest } = txn;
  return hmacHex(`net16-fed-sign:${serverName}`, canonicalStringify(rest));
}
export function makeTransaction({ origin, destination, pdus = [], edus = [], txnId = null, clock = null }) {
  requireString(origin, 'origin'); requireString(destination, 'destination');
  assertOk(Array.isArray(pdus) && Array.isArray(edus), ERR.INVALID_PARAM, 'pdus/edus must be arrays');
  const txn = {
    origin, destination,
    origin_server_ts: clock ? clock.now() : 1700000000000,
    transaction_id: txnId || sha256Hex(`${origin}:${destination}:${pdus.map((p) => p.event_id).join(',')}:${edus.length}`).slice(0, 24),
    pdus: deepClone(pdus), edus: deepClone(edus),
  };
  txn.signatures = { [origin]: { 'ed25519:net16lite': signTransactionLite(txn, origin) } };
  return txn;
}
export function verifyTransactionLite(txn) {
  if (!txn?.origin || !txn?.destination) return { ok: false, reason: 'missing origin/destination' };
  const sig = txn.signatures?.[txn.origin]?.['ed25519:net16lite'];
  if (!sig) return { ok: false, reason: 'missing signature' };
  if (sig !== signTransactionLite(txn, txn.origin)) return { ok: false, reason: 'bad signature (lite)' };
  return { ok: true };
}
export function presenceEdu(userId, presence, statusMsg = null, lastActiveAgo = 0) {
  return { edu_type: 'm.presence', content: { push: [{ user_id: userId, presence,
    status_msg: statusMsg, last_active_ago: lastActiveAgo, currently_active: presence === 'online' }] } };
}
export function typingEdu(roomId, userId, typing = true) {
  return { edu_type: 'm.typing', content: { room_id: roomId, user_id: userId, typing } };
}
export function receiptEdu(roomId, userId, eventId, type = 'm.read') {
  return { edu_type: 'm.receipt', content: { [roomId]: { [type]: { [userId]: {
    event_ids: [eventId], data: { ts: 0 } } } } } };
}
export function toDeviceEdu(sender, type, messages) {
  return { edu_type: 'm.direct_to_device', content: { sender, type, message_id: sha256Hex(
    canonicalStringify(messages)).slice(0, 16), messages } };
}
export function deviceListEdu(userId, deviceId, streamId = 1) {
  return { edu_type: 'm.device_list_update', content: { user_id: userId, device_id: deviceId,
    stream_id: streamId, prev_id: streamId - 1 } };
}
export class FederationLink {
  constructor(network, fromServer, toServer, { latencyMs = 0 } = {}) {
    this.network = network;
    this.from = fromServer;
    this.to = toServer;
    this.latencyMs = latencyMs;
    this.queue = [];
    this.delivered = 0;
    this.dropped = 0;
    this.duplicated = 0;
    this.partitioned = false;
    this.dropNext = 0;
    this.duplicateNext = 0;
  }
  enqueue(txn) {
    if (this.partitioned) { this.queue.push(txn); return { queued: true, partitioned: true }; }
    if (this.dropNext > 0) { this.dropNext--; this.dropped++; return { dropped: true }; }
    this.queue.push(txn);
    if (this.duplicateNext > 0) { this.duplicateNext--; this.queue.push(deepClone(txn)); this.duplicated++; }
    if (this.latencyMs === 0) return this.flush();
    this.network.clock.schedule(this.latencyMs, () => this.flush(), 'federation-delivery');
    return { queued: true, latencyMs: this.latencyMs };
  }
  flush() {
    if (this.partitioned) return { delivered: 0, queued: this.queue.length };
    const pending = this.queue.splice(0);
    const results = [];
    for (const txn of pending) {
      const result = this.network.receiveTransaction(this.to, txn);
      results.push(result);
      this.delivered++;
    }
    return { delivered: pending.length, results };
  }
  partition() { this.partitioned = true; }
  heal() { this.partitioned = false; return this.flush(); }
  stats() {
    return { from: this.from.serverName, to: this.to.serverName,
      queued: this.queue.length, delivered: this.delivered,
      dropped: this.dropped, duplicated: this.duplicated, partitioned: this.partitioned };
  }
}
export class FederationNetwork {
  constructor({ clock = null, seed = 7 } = {}) {
    this.clock = clock || new VirtualClock();
    this.rng = new SeededRng(seed);
    this.servers = new Map();
    this.links = new Map();
    this.seenTransactions = new Map();
    this.emitter = new Emitter();
    this.txnCounter = 0;
    this.eduLog = [];
    this.statsCounters = { transactions: 0, pdus: 0, edus: 0, rejectedPdus: 0, backfills: 0 };
  }
  addServer(server) {
    assertOk(server?.serverName, ERR.INVALID_PARAM, 'server required');
    this.servers.set(server.serverName, server);
    server.clock = server.clock || this.clock;
    server.federationHook = (event, origin) => this.routeEvent(event, origin);
    for (const other of this.servers.values()) {
      if (other === server) continue;
      this.linkPair(server, other);
      this.linkPair(other, server);
    }
    return server;
  }
  linkPair(from, to) {
    const key = `${from.serverName}->${to.serverName}`;
    if (!this.links.has(key)) this.links.set(key, new FederationLink(this, from, to));
    return this.links.get(key);
  }
  link(fromName, toName) {
    const link = this.links.get(`${fromName}->${toName}`);
    assertOk(link, ERR.NOT_FOUND, `no federation link ${fromName}->${toName}`, 404);
    return link;
  }
  server(name) {
    const s = this.servers.get(name);
    assertOk(s, ERR.NOT_FOUND, `server ${name} not in network`, 404);
    return s;
  }
  wellKnown(serverName) {
    const s = this.server(serverName);
    return { ...s.wellKnown(), 'm.server': `${serverName}:8448`,
      signing_key_lite: serverSigningKey(serverName) };
  }
  publishKeys(serverName) {
    return { server_name: serverName,
      verify_keys: { 'ed25519:net16lite': { key: serverSigningKey(serverName) } },
      old_verify_keys: {}, valid_until_ts: this.clock.now() + 7 * 24 * 3600 * 1000,
      educational_notice: 'lite signing key derived from server name; not real Ed25519' };
  }
  nextTxnId(origin) { return `${origin}-${++this.txnCounter}-${this.rng.hex(4)}`; }
  sendTransaction(fromName, toName, pdus, edus) {
    const from = this.server(fromName);
    const to = this.server(toName);
    const txn = makeTransaction({ origin: fromName, destination: toName, pdus, edus,
      txnId: this.nextTxnId(fromName), clock: this.clock });
    from.statsCounters.federationOut += pdus.length;
    this.statsCounters.transactions++;
    this.statsCounters.pdus += pdus.length;
    this.statsCounters.edus += edus.length;
    return this.link(fromName, toName).enqueue(txn);
  }
  routeEvent(event, originServer) {
    const destinations = originServer.interestedServers(event.room_id);
    const extra = new Set(destinations);
    if (event.type === ET.MEMBER) {
      const targetServer = serverOfId(event.state_key);
      if (targetServer && targetServer !== originServer.serverName) extra.add(targetServer);
    }
    const results = [];
    for (const destName of extra) {
      if (!this.servers.has(destName)) continue;
      results.push({ destination: destName,
        result: this.sendTransaction(originServer.serverName, destName, [event], []) });
    }
    return results;
  }
  broadcastEdu(fromName, edu, roomId = null) {
    const from = this.server(fromName);
    const destinations = roomId ? from.interestedServers(roomId)
      : [...this.servers.keys()].filter((n) => n !== fromName);
    const results = [];
    for (const dest of destinations) {
      if (!this.servers.has(dest)) continue;
      results.push({ destination: dest, result: this.sendTransaction(fromName, dest, [], [edu]) });
    }
    return results;
  }
  receiveTransaction(destinationServer, txn) {
    const verify = verifyTransactionLite(txn);
    assertOk(verify.ok, ERR.FORBIDDEN, `transaction rejected: ${verify.reason}`, 403);
    assertOk(txn.destination === destinationServer.serverName, ERR.INVALID_PARAM,
      'transaction destination mismatch');
    const seenKey = `${txn.origin}\u0000${txn.transaction_id}`;
    const seenStore = this.seenTransactions.get(destinationServer.serverName) || new Set();
    this.seenTransactions.set(destinationServer.serverName, seenStore);
    if (seenStore.has(seenKey)) return { duplicate: true, pdus: {}, edus: 0 };
    seenStore.add(seenKey);
    const pduResults = {};
    for (const pdu of txn.pdus || []) {
      const missing = this.missingPrevEvents(destinationServer, pdu);
      if (missing.length && this.servers.has(txn.origin)) {
        const filled = this.backfill(txn.origin, destinationServer.serverName,
          pdu.room_id, missing, 100);
        pduResults[pdu.event_id] = { backfilled: filled.imported };
      }
      try {
        const r = destinationServer.acceptFederatedEvent(deepClone(pdu), txn.origin);
        pduResults[pdu.event_id] = { ...pduResults[pdu.event_id], ...r };
      } catch (e) {
        this.statsCounters.rejectedPdus++;
        pduResults[pdu.event_id] = { error: e.code || 'M_UNKNOWN', reason: e.message };
      }
    }
    let eduCount = 0;
    for (const edu of txn.edus || []) {
      this.applyEdu(destinationServer, edu, txn.origin);
      eduCount++;
    }
    this.emitter.emit('transaction', { destination: destinationServer.serverName, txn });
    return { duplicate: false, pdus: pduResults, edus: eduCount };
  }
  missingPrevEvents(server, event) {
    return (event.prev_events || []).filter((id) => !server.eventsById.has(id));
  }
  backfill(fromName, toName, roomId, fromEventIds = [], limit = 100) {
    const from = this.server(fromName);
    const to = this.server(toName);
    this.statsCounters.backfills++;
    const events = from.roomEventsForBackfill(roomId, { fromEventIds, limit });
    const result = to.importRoomEvents(events, fromName);
    return { ...result, requested: fromEventIds, returned: events.length };
  }
  getMissingEvents(fromName, roomId, earliestEvents, latestEvents, limit = 10) {
    const from = this.server(fromName);
    return from.missingEvents(roomId, { earliestEvents, latestEvents, limit });
  }
  fetchState(fromName, toName, roomId) {
    const from = this.server(fromName);
    const to = this.server(toName);
    const ids = from.stateIds(roomId);
    const stateEvents = from.stateOf(roomId).values().map((e) => deepClone(e));
    const authChain = unique(ids.authChainIds)
      .map((id) => from.eventsById.get(id)).filter(Boolean).map((e) => deepClone(e));
    const result = to.importRoomEvents([...authChain, ...stateEvents], fromName);
    return { ...result, stateEventCount: stateEvents.length, authChainCount: authChain.length };
  }
  makeJoin(roomId, userId) {
    assertOk(isValidUserId(userId) && isValidRoomId(roomId), ERR.INVALID_PARAM, 'bad join ids');
    const roomServerName = serverOfId(roomId);
    const roomServer = this.server(roomServerName);
    const profile = roomProfileFromState(roomServer.stateOf(roomId), roomId);
    return {
      roomId, userId, roomVersion: profile.roomVersion,
      joinRule: profile.joinRule,
      eventTemplate: { type: ET.MEMBER, state_key: userId, sender: userId,
        content: { membership: 'join' }, room_id: roomId,
        prev_events: roomServer.roomRecord(roomId).timeline.slice(-1).map((e) => e.event_id),
        auth_events: roomServer.stateIds(roomId).pduIds },
    };
  }
  sendJoin(userId, roomId) {
    const userServerName = serverOfId(userId);
    const roomServerName = serverOfId(roomId);
    const roomServer = this.server(roomServerName);
    const userServer = this.server(userServerName);
    const template = this.makeJoin(roomId, userId);
    assertOk(template.joinRule === 'public'
      || membershipOf(roomServer.stateOf(roomId), userId) === 'invite',
      ERR.FORBIDDEN, 'remote join requires public room or invite', 403);
    userServer.ensureRemoteUser(userId);
    if (userServerName !== roomServerName && !userServer.rooms.has(roomId)) {
      const history = roomServer.roomEventsForBackfill(roomId, { limit: 1000 });
      userServer.importRoomEvents(history, roomServerName);
    }
    const joinResult = roomServer.joinRoom(userId, roomId);
    if (userServerName !== roomServerName) {
      const joinEvent = roomServer.eventsById.get(joinResult.eventId);
      if (joinEvent && !userServer.eventsById.has(joinEvent.event_id)) {
        userServer.acceptFederatedEvent(deepClone(joinEvent), roomServerName);
      }
      const alias = roomProfileFromState(roomServer.stateOf(roomId), roomId).canonicalAlias;
      if (alias) userServer.aliases.set(alias, roomId);
    }
    return { roomId, eventId: joinResult.eventId,
      stateEventCount: roomServer.stateOf(roomId).size,
      authChainCount: roomServer.stateIds(roomId).authChainIds.length };
  }
  inviteRemote(inviter, roomId, invitee) {
    const roomServer = this.server(serverOfId(roomId));
    const result = roomServer.invite(inviter, roomId, invitee);
    const inviteeServerName = serverOfId(invitee);
    if (inviteeServerName !== roomServer.serverName && this.servers.has(inviteeServerName)) {
      const inviteeServer = this.server(inviteeServerName);
      if (!inviteeServer.rooms.has(roomId)) {
        const history = roomServer.roomEventsForBackfill(roomId, { limit: 1000 });
        inviteeServer.importRoomEvents(history, roomServer.serverName);
      } else {
        const ev = roomServer.eventsById.get(result.eventId);
        if (ev && !inviteeServer.eventsById.has(ev.event_id)) {
          inviteeServer.acceptFederatedEvent(deepClone(ev), roomServer.serverName);
        }
      }
    }
    return result;
  }
  applyEdu(server, edu, origin) {
    this.eduLog.push({ destination: server.serverName, origin, edu: deepClone(edu),
      ts: this.clock.now() });
    const content = edu.content || {};
    switch (edu.edu_type) {
      case 'm.presence': {
        for (const push of content.push || []) {
          server.ensureRemoteUser(push.user_id);
          server.presence.set(push.user_id, { presence: push.presence,
            statusMsg: push.status_msg ?? null, lastActiveAgo: push.last_active_ago || 0,
            currentlyActive: Boolean(push.currently_active), updatedAt: this.clock.now() });
        }
        break;
      }
      case 'm.typing': {
        if (server.rooms.has(content.room_id)) {
          if (!server.typing.has(content.room_id)) server.typing.set(content.room_id, new Map());
          const roomTyping = server.typing.get(content.room_id);
          if (content.typing) roomTyping.set(content.user_id, this.clock.now() + 30000);
          else roomTyping.delete(content.user_id);
        }
        break;
      }
      case 'm.receipt': {
        for (const [roomId, perType] of Object.entries(content)) {
          for (const [type, perUser] of Object.entries(perType)) {
            for (const [userId, data] of Object.entries(perUser)) {
              for (const eventId of data.event_ids || []) {
                if (server.eventsById.has(eventId)) {
                  try { server.sendReceipt(userId, roomId, eventId, type); } catch { }
                }
              }
            }
          }
        }
        break;
      }
      case 'm.direct_to_device': {
        server.sendToDevice(content.sender, content.type, content.messages || {});
        break;
      }
      case 'm.device_list_update': {
        server.knownRemoteServers.add(origin);
        break;
      }
      default:
        break;
    }
    return { applied: true, eduType: edu.edu_type };
  }
  queryProfile(serverName, userId) {
    const server = this.server(serverName);
    assertOk(serverOfId(userId) === serverName, ERR.INVALID_PARAM, 'user not on that server');
    return server.getProfile(userId);
  }
  queryDirectory(serverName, alias) {
    const server = this.server(serverName);
    const roomId = server.aliases.get(alias);
    assertOk(roomId, ERR.NOT_FOUND, `alias ${alias} not found on ${serverName}`, 404);
    return { room_id: roomId, servers: [serverName, ...server.interestedServers(roomId)] };
  }
  partition(serverA, serverB) {
    this.link(serverA, serverB).partition();
    this.link(serverB, serverA).partition();
  }
  heal(serverA, serverB) {
    const a = this.link(serverA, serverB).heal();
    const b = this.link(serverB, serverA).heal();
    return { delivered: (a.delivered || 0) + (b.delivered || 0) };
  }
  flushAll() {
    let delivered = 0;
    for (const link of this.links.values()) delivered += link.flush().delivered || 0;
    return { delivered };
  }
  syncRoomBetween(roomId, fromName, toName) {
    const from = this.server(fromName);
    const events = from.roomEventsForBackfill(roomId, { limit: 1000 });
    return this.server(toName).importRoomEvents(events, fromName);
  }
  roomDivergence(roomId) {
    const report = {};
    for (const server of this.servers.values()) {
      if (!server.rooms.has(roomId)) { report[server.serverName] = null; continue; }
      report[server.serverName] = {
        events: server.roomRecord(roomId).timeline.length,
        stateHash: server.stateOf(roomId).hash(),
        members: membershipsFromState(server.stateOf(roomId)),
        extremities: server.roomSummary(null, roomId).extremities,
      };
    }
    const hashes = Object.values(report).filter(Boolean).map((r) => r.stateHash);
    return { roomId, servers: report, converged: unique(hashes).length <= 1 };
  }
  stats() {
    return { servers: [...this.servers.keys()],
      links: [...this.links.values()].map((l) => l.stats()),
      counters: { ...this.statsCounters }, eduLogLength: this.eduLog.length };
  }
}
export function createFederationNetwork(opts) { return new FederationNetwork(opts); }
export function federatedEventView(event) {
  return { ...clientEvent(event), prev_events: event.prev_events,
    auth_events: event.auth_events, depth: event.depth, hashes: event.hashes,
    signatures: event.signatures, origin: event.origin,
    valid: verifyEvent(event).ok };
}
