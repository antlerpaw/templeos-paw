import {
  ET, clientEvent, relationOf, isRedacted, aggregateReactions, applyEdits,
  threadSummary, textMessage,
} from './events.mjs';
import { CryptoStoreLite, EDUCATIONAL_NOTICE } from './e2ee.mjs';
import {
  ERR, fail, assertOk, requireString, requireObject, VirtualClock, SeededRng,
  Emitter, deepClone, clamp, unique, extractMentions, truncateText,
} from './util.mjs';
export class ClientRoom {
  constructor(roomId) {
    this.roomId = roomId;
    this.timeline = [];
    this.eventIds = new Set();
    this.state = new Map();
    this.membership = null;
    this.typing = [];
    this.receipts = {};
    this.unread = { notification_count: 0, highlight_count: 0 };
    this.summary = null;
    this.prevBatch = null;
    this.limited = false;
    this.decrypted = new Map();
  }
  addEvent(event, { prepend = false } = {}) {
    if (this.eventIds.has(event.event_id)) {
      const idx = this.timeline.findIndex((e) => e.event_id === event.event_id);
      if (idx >= 0) this.timeline[idx] = event;
      return false;
    }
    this.eventIds.add(event.event_id);
    if (prepend) this.timeline.unshift(event);
    else this.timeline.push(event);
    this.timeline.sort((a, b) => (a.origin_server_ts - b.origin_server_ts)
      || ((a.unsigned?.seq || 0) - (b.unsigned?.seq || 0))
      || a.event_id.localeCompare(b.event_id));
    if (event.state_key !== undefined) {
      this.state.set(`${event.type}\u0000${event.state_key}`, event);
    }
    if (event.type === ET.REDACTION) {
      const targetId = event.content?.redacts || event.redacts;
      const idx = this.timeline.findIndex((e) => e.event_id === targetId);
      if (idx >= 0) {
        const target = this.timeline[idx];
        this.timeline[idx] = { ...target, content: {},
          unsigned: { ...(target.unsigned || {}), redacted_because: event } };
        this.decrypted.delete(targetId);
      }
    }
    return true;
  }
  addEvents(events, opts) {
    let added = 0;
    for (const ev of events) if (this.addEvent(ev, opts)) added++;
    return added;
  }
  stateEvent(type, stateKey = '') { return this.state.get(`${type}\u0000${stateKey}`) || null; }
  name() {
    return this.stateEvent(ET.NAME)?.content?.name
      || this.stateEvent(ET.CANONICAL_ALIAS)?.content?.alias || this.roomId;
  }
  topic() { return this.stateEvent(ET.TOPIC)?.content?.topic || null; }
  members() {
    const out = [];
    for (const ev of this.state.values()) {
      if (ev.type === ET.MEMBER) {
        out.push({ userId: ev.state_key, membership: ev.content.membership,
          displayname: ev.content.displayname || null });
      }
    }
    return out;
  }
  joinedMembers() {
    return this.members().filter((m) => m.membership === 'join').map((m) => m.userId);
  }
  isEncrypted() { return Boolean(this.stateEvent(ET.ENCRYPTION)); }
  lastMessage() {
    const msgs = this.timeline.filter((e) => e.type === ET.MESSAGE || e.type === ET.ENCRYPTED);
    return msgs[msgs.length - 1] || null;
  }
}
export class MatrixClientLite {
  constructor({ server, network = null, clock = null, seed = 99 }) {
    assertOk(server, ERR.INVALID_PARAM, 'server required');
    this.server = server;
    this.network = network;
    this.clock = clock || server.clock || new VirtualClock();
    this.rng = new SeededRng(seed);
    this.userId = null;
    this.deviceId = null;
    this.accessToken = null;
    this.rooms = new Map();
    this.invites = new Map();
    this.presence = new Map();
    this.accountData = new Map();
    this.nextBatch = null;
    this.emitter = new Emitter();
    this.crypto = null;
    this.syncCount = 0;
    this.pendingToDevice = [];
    this.txnCounter = 0;
  }
  on(name, fn) { return this.emitter.on(name, fn); }
  requireLogin() {
    assertOk(this.userId, ERR.UNAUTHORIZED, 'client is not logged in', 401);
    return this.userId;
  }
  nextTxnId() { return `txn-${++this.txnCounter}-${this.rng.hex(4)}`; }
  register(username, password, opts = {}) {
    const result = this.server.register(username, password, opts);
    this.userId = result.userId;
    this.deviceId = result.deviceId;
    this.accessToken = result.accessToken;
    this.emitter.emit('login', { userId: this.userId });
    return result;
  }
  login(username, password, opts = {}) {
    const result = this.server.login(username, password, opts);
    this.userId = result.userId;
    this.deviceId = result.deviceId;
    this.accessToken = result.accessToken;
    this.emitter.emit('login', { userId: this.userId });
    return result;
  }
  logout() {
    if (this.accessToken) this.server.logout(this.accessToken);
    const userId = this.userId;
    this.userId = null; this.deviceId = null; this.accessToken = null;
    this.emitter.emit('logout', { userId });
    return { ok: true };
  }
  whoami() {
    this.requireLogin();
    return { userId: this.userId, deviceId: this.deviceId, serverName: this.server.serverName };
  }
  setDisplayName(name) {
    this.requireLogin();
    return this.server.setDisplayName(this.userId, name);
  }
  getProfile(userId = this.userId) { return this.server.getProfile(userId); }
  room(roomId) {
    if (!this.rooms.has(roomId)) this.rooms.set(roomId, new ClientRoom(roomId));
    return this.rooms.get(roomId);
  }
  createRoom(opts = {}) {
    this.requireLogin();
    const result = this.server.createRoom(this.userId, opts);
    this.room(result.roomId).membership = 'join';
    this.syncOnce();
    return result;
  }
  joinRoom(roomIdOrAlias, opts = {}) {
    this.requireLogin();
    let result;
    if (this.network && typeof roomIdOrAlias === 'string' && roomIdOrAlias.startsWith('!')
      && !roomIdOrAlias.endsWith(`:${this.server.serverName}`)) {
      result = this.network.sendJoin(this.userId, roomIdOrAlias);
    } else {
      result = this.server.joinRoom(this.userId, roomIdOrAlias, opts);
    }
    this.room(result.roomId).membership = 'join';
    this.invites.delete(result.roomId);
    this.syncOnce();
    return result;
  }
  invite(roomId, userId, opts = {}) {
    this.requireLogin();
    if (this.network) return this.network.inviteRemote(this.userId, roomId, userId);
    return this.server.invite(this.userId, roomId, userId, opts);
  }
  leaveRoom(roomId, opts = {}) {
    this.requireLogin();
    const result = this.server.leaveRoom(this.userId, roomId, opts);
    const room = this.rooms.get(result.roomId);
    if (room) room.membership = 'leave';
    this.syncOnce();
    return result;
  }
  kick(roomId, userId, reason = null) {
    this.requireLogin();
    return this.server.kick(this.userId, roomId, userId, reason);
  }
  ban(roomId, userId, reason = null) {
    this.requireLogin();
    return this.server.ban(this.userId, roomId, userId, reason);
  }
  unban(roomId, userId) {
    this.requireLogin();
    return this.server.unban(this.userId, roomId, userId);
  }
  sendText(roomId, body, opts = {}) {
    this.requireLogin();
    const room = this.rooms.get(roomId);
    if ((room?.isEncrypted() || opts.encrypted) && this.crypto) {
      return this.sendEncrypted(roomId, textMessage(body, opts));
    }
    const result = this.server.sendMessage(this.userId, roomId, body,
      { ...opts, txnId: opts.txnId || this.nextTxnId() });
    this.syncOnce();
    return result;
  }
  sendNotice(roomId, body) {
    this.requireLogin();
    const result = this.server.sendNotice(this.userId, roomId, body, { txnId: this.nextTxnId() });
    this.syncOnce();
    return result;
  }
  sendEmote(roomId, body) {
    this.requireLogin();
    const result = this.server.sendEmote(this.userId, roomId, body, { txnId: this.nextTxnId() });
    this.syncOnce();
    return result;
  }
  sendImage(roomId, mxcUri, body = 'image', info = {}) {
    this.requireLogin();
    const result = this.server.sendRawEvent(this.userId, roomId, ET.MESSAGE,
      { msgtype: 'm.image', body, url: mxcUri, info }, { txnId: this.nextTxnId() });
    this.syncOnce();
    return result;
  }
  sendFile(roomId, mxcUri, filename, info = {}) {
    this.requireLogin();
    const result = this.server.sendRawEvent(this.userId, roomId, ET.MESSAGE,
      { msgtype: 'm.file', body: filename, url: mxcUri, info }, { txnId: this.nextTxnId() });
    this.syncOnce();
    return result;
  }
  editMessage(roomId, eventId, newBody) {
    this.requireLogin();
    const result = this.server.editMessage(this.userId, roomId, eventId, newBody,
      { txnId: this.nextTxnId() });
    this.syncOnce();
    return result;
  }
  redact(roomId, eventId, reason = null) {
    this.requireLogin();
    const result = this.server.redact(this.userId, roomId, eventId, reason);
    this.syncOnce();
    return result;
  }
  react(roomId, eventId, key) {
    this.requireLogin();
    const result = this.server.react(this.userId, roomId, eventId, key,
      { txnId: this.nextTxnId() });
    this.syncOnce();
    return result;
  }
  reply(roomId, eventId, body) {
    this.requireLogin();
    const result = this.server.reply(this.userId, roomId, eventId, body,
      { txnId: this.nextTxnId() });
    this.syncOnce();
    return result;
  }
  threadReply(roomId, rootEventId, body) {
    this.requireLogin();
    const result = this.server.threadReply(this.userId, roomId, rootEventId, body,
      { txnId: this.nextTxnId() });
    this.syncOnce();
    return result;
  }
  setRoomName(roomId, name) {
    this.requireLogin();
    const result = this.server.setRoomName(this.userId, roomId, name);
    this.syncOnce();
    return result;
  }
  setRoomTopic(roomId, topic) {
    this.requireLogin();
    const result = this.server.setRoomTopic(this.userId, roomId, topic);
    this.syncOnce();
    return result;
  }
  setTyping(roomId, typing = true, timeoutMs = 30000) {
    this.requireLogin();
    const result = this.server.setTyping(this.userId, roomId, typing, timeoutMs);
    if (this.network) {
      this.network.broadcastEdu(this.server.serverName,
        { edu_type: 'm.typing', content: { room_id: roomId, user_id: this.userId, typing } }, roomId);
    }
    return result;
  }
  setPresence(presence, statusMsg = undefined) {
    this.requireLogin();
    const result = this.server.setPresence(this.userId, presence, statusMsg);
    if (this.network) {
      this.network.broadcastEdu(this.server.serverName,
        { edu_type: 'm.presence', content: { push: [{ user_id: this.userId, presence,
          status_msg: statusMsg ?? null, last_active_ago: 0,
          currently_active: presence === 'online' }] } });
    }
    return result;
  }
  sendReceipt(roomId, eventId, type = 'm.read') {
    this.requireLogin();
    const result = this.server.sendReceipt(this.userId, roomId, eventId, type);
    if (this.network) {
      this.network.broadcastEdu(this.server.serverName,
        { edu_type: 'm.receipt', content: { [roomId]: { [type]: { [this.userId]: {
          event_ids: [eventId], data: { ts: this.clock.now() } } } } } }, roomId);
    }
    return result;
  }
  markRoomRead(roomId) {
    const room = this.rooms.get(roomId);
    const last = room?.timeline[room.timeline.length - 1];
    if (!last) return { ok: false, reason: 'empty timeline' };
    return this.sendReceipt(roomId, last.event_id);
  }
  uploadMedia(data, opts = {}) {
    this.requireLogin();
    return this.server.uploadMedia(this.userId, data, opts);
  }
  downloadMedia(mxcUri) { return this.server.downloadMedia(mxcUri); }
  publicRooms(opts = {}) { return this.server.publicRooms(opts); }
  searchMessages(query, opts = {}) {
    this.requireLogin();
    return this.server.searchMessages(this.userId, query, opts);
  }
  searchLocal(query) {
    requireString(query, 'query');
    const needle = query.toLowerCase();
    const out = [];
    for (const room of this.rooms.values()) {
      for (const ev of room.timeline) {
        const body = this.displayContent(room.roomId, ev).body || '';
        if (body.toLowerCase().includes(needle)) out.push({ roomId: room.roomId, event: ev });
      }
    }
    return out;
  }
  enableEncryption(seed = null) {
    this.requireLogin();
    this.crypto = new CryptoStoreLite({ userId: this.userId, deviceId: this.deviceId,
      seed: seed ?? `${this.userId}:${this.deviceId}`, clock: this.clock });
    const oneTimeKeys = this.crypto.deviceKeys.generateOneTimeKeys(20);
    const fallback = this.crypto.deviceKeys.generateFallbackKey();
    this.server.uploadDeviceKeys(this.userId, this.deviceId,
      this.crypto.deviceKeys.publicBundle(), { ...oneTimeKeys, ...fallback });
    const crossSigning = this.crypto.enableCrossSigning();
    this.server.uploadCrossSigning(this.userId, crossSigning.masterKey,
      crossSigning.selfSigningKey, crossSigning.userSigningKey);
    this.emitter.emit('crypto.enabled', { fingerprint: this.crypto.deviceKeys.fingerprint() });
    return { fingerprint: this.crypto.deviceKeys.fingerprint(),
      educationalNotice: EDUCATIONAL_NOTICE };
  }
  replenishOneTimeKeys(count = 10) {
    assertOk(this.crypto, ERR.BAD_STATE, 'encryption not enabled');
    const keys = this.crypto.deviceKeys.generateOneTimeKeys(count);
    return this.server.uploadDeviceKeys(this.userId, this.deviceId, null, keys);
  }
  shareGroupSession(roomId) {
    assertOk(this.crypto, ERR.BAD_STATE, 'encryption not enabled');
    const session = this.crypto.ensureOutboundGroup(roomId);
    const payload = session.sharePayload();
    const members = this.server.getJoinedMembers(roomId).joined;
    const messages = {};
    let recipients = 0;
    for (const memberId of Object.keys(members)) {
      const queried = this.server.queryDeviceKeys([memberId]).deviceKeys[memberId] || {};
      for (const deviceId of Object.keys(queried)) {
        if (memberId === this.userId && deviceId === this.deviceId) continue;
        if (!messages[memberId]) messages[memberId] = {};
        messages[memberId][deviceId] = payload.content;
        recipients++;
      }
    }
    if (recipients) this.server.sendToDevice(this.userId, payload.type, messages);
    return { sessionId: session.sessionId, recipients };
  }
  sendEncrypted(roomId, content) {
    this.requireLogin();
    assertOk(this.crypto, ERR.BAD_STATE, 'encryption not enabled on this client');
    this.shareGroupSession(roomId);
    const { content: encryptedContent } = this.crypto.encryptRoomMessage(roomId, content);
    const result = this.server.sendRawEvent(this.userId, roomId, ET.ENCRYPTED,
      encryptedContent, { txnId: this.nextTxnId() });
    this.syncOnce();
    return result;
  }
  processToDevice(events) {
    let processed = 0;
    for (const ev of events || []) {
      if (ev.type === 'm.room_key' && this.crypto) {
        try { this.crypto.importRoomKey(ev.content); processed++; } catch { }
      } else {
        this.pendingToDevice.push(ev);
      }
      this.emitter.emit('toDevice', ev);
    }
    return processed;
  }
  displayContent(roomId, event) {
    if (event.type === ET.ENCRYPTED && this.crypto) {
      const room = this.rooms.get(roomId);
      if (room?.decrypted.has(event.event_id)) return room.decrypted.get(event.event_id);
      const result = this.crypto.decryptRoomEvent(event);
      if (room && result.decrypted) room.decrypted.set(event.event_id, result.content);
      return result.content;
    }
    return event.content;
  }
  syncOnce(opts = {}) {
    this.requireLogin();
    const response = this.server.sync(this.userId, {
      since: this.nextBatch, deviceId: this.deviceId,
      timelineLimit: opts.timelineLimit, fullState: opts.fullState,
    });
    this.applySync(response);
    this.syncCount++;
    return response;
  }
  applySync(response) {
    this.nextBatch = response.next_batch;
    for (const [roomId, data] of Object.entries(response.rooms?.join || {})) {
      const room = this.room(roomId);
      room.membership = 'join';
      for (const ev of data.state?.events || []) room.addEvent(ev);
      const added = room.addEvents(data.timeline?.events || []);
      room.prevBatch = data.timeline?.prev_batch || room.prevBatch;
      room.limited = Boolean(data.timeline?.limited);
      room.unread = data.unread_notifications || room.unread;
      room.summary = data.summary || room.summary;
      for (const eph of data.ephemeral?.events || []) {
        if (eph.type === ET.TYPING) room.typing = eph.content.user_ids || [];
        if (eph.type === ET.RECEIPT) room.receipts = eph.content || {};
      }
      if (added) this.emitter.emit('room.timeline', { roomId, added });
    }
    for (const [roomId, data] of Object.entries(response.rooms?.invite || {})) {
      this.invites.set(roomId, data);
      const room = this.room(roomId);
      room.membership = 'invite';
      for (const ev of data.invite_state?.events || []) room.addEvent(ev);
      this.emitter.emit('room.invite', { roomId });
    }
    for (const [roomId, data] of Object.entries(response.rooms?.leave || {})) {
      const room = this.room(roomId);
      room.membership = 'leave';
      room.addEvents(data.timeline?.events || []);
    }
    for (const ev of response.presence?.events || []) {
      this.presence.set(ev.sender, ev.content);
    }
    for (const ev of response.account_data?.events || []) {
      this.accountData.set(ev.type, ev.content);
    }
    this.processToDevice(response.to_device?.events || []);
    const oneTimeCount = response.device_one_time_keys_count?.signed_curve25519;
    if (this.crypto && oneTimeCount !== undefined && oneTimeCount < 5) {
      this.replenishOneTimeKeys(10);
    }
    this.emitter.emit('sync', { nextBatch: this.nextBatch });
    return response;
  }
  syncLoop(steps = 1, advanceMs = 0) {
    const responses = [];
    for (let i = 0; i < steps; i++) {
      if (advanceMs) this.clock.advance(advanceMs);
      if (this.network) this.network.flushAll();
      responses.push(this.syncOnce());
    }
    return responses;
  }
  waitFor(predicate, { steps = 20, advanceMs = 100 } = {}) {
    for (let i = 0; i < steps; i++) {
      if (predicate(this)) return { ok: true, steps: i };
      this.syncLoop(1, advanceMs);
    }
    return { ok: predicate(this), steps };
  }
  backfill(roomId, limit = 20) {
    this.requireLogin();
    const room = this.room(roomId);
    const page = this.server.getRoomMessages(this.userId, roomId,
      { dir: 'b', from: room.prevBatch, limit });
    const added = room.addEvents(page.chunk);
    room.prevBatch = page.end;
    room.limited = Boolean(page.end);
    return { added, end: page.end, chunk: page.chunk };
  }
  timeline(roomId, { includeState = false, includeReactions = true } = {}) {
    const room = this.rooms.get(roomId);
    if (!room) return [];
    const edited = applyEdits(room.timeline);
    const reactions = aggregateReactions(room.timeline);
    const threads = new Map(threadSummary(room.timeline).map((t) => [t.rootEventId, t]));
    const out = [];
    for (const ev of room.timeline) {
      if (!includeState && ev.state_key !== undefined && ev.type !== ET.MEMBER) continue;
      const rel = relationOf(ev.content);
      if (rel?.relType === 'm.replace') continue;
      if (!includeReactions && ev.type === ET.REACTION) continue;
      const effective = edited.get(ev.event_id)?.event || ev;
      const content = this.displayContent(roomId, effective);
      out.push({
        eventId: ev.event_id, type: ev.type, sender: ev.sender,
        ts: ev.origin_server_ts, content: deepClone(content),
        body: content?.body || null, redacted: isRedacted(ev),
        edited: Boolean(edited.get(ev.event_id)?.edited),
        reactions: reactions.get(ev.event_id) || [],
        thread: threads.get(ev.event_id) || null,
        stateKey: ev.state_key ?? null,
      });
    }
    return out;
  }
  renderRoom(roomId, opts = {}) {
    const room = this.rooms.get(roomId);
    const lines = [`# ${room ? room.name() : roomId}`];
    for (const item of this.timeline(roomId, opts)) {
      if (item.type === ET.MEMBER) {
        lines.push(`* ${item.sender} -> ${item.content.membership}`);
      } else if (item.redacted) {
        lines.push(`<${item.sender}> [redacted]`);
      } else if (item.type === ET.REACTION) {
        continue;
      } else if (item.body) {
        const editedMark = item.edited ? ' (edited)' : '';
        const reactionMark = item.reactions.length
          ? ' [' + item.reactions.map((r) => `${r.key}x${r.count}`).join(' ') + ']' : '';
        lines.push(`<${item.sender}> ${truncateText(item.body, 500)}${editedMark}${reactionMark}`);
      }
    }
    return lines.join('\n');
  }
  roomList() {
    return [...this.rooms.values()].map((room) => ({
      roomId: room.roomId, name: room.name(), topic: room.topic(),
      membership: room.membership, encrypted: room.isEncrypted(),
      members: room.joinedMembers().length,
      unread: room.unread, lastMessage: room.lastMessage()?.content?.body || null,
      typing: room.typing,
    })).sort((a, b) => a.name.localeCompare(b.name));
  }
  totalUnread() {
    let notification = 0; let highlight = 0;
    for (const room of this.rooms.values()) {
      notification += room.unread.notification_count || 0;
      highlight += room.unread.highlight_count || 0;
    }
    return { notification, highlight, invites: this.invites.size };
  }
  mentionsOfMe(roomId = null) {
    const out = [];
    const rooms = roomId ? [this.rooms.get(roomId)].filter(Boolean) : [...this.rooms.values()];
    for (const room of rooms) {
      for (const ev of room.timeline) {
        if (ev.sender === this.userId) continue;
        const body = this.displayContent(room.roomId, ev)?.body || '';
        if (extractMentions(body).includes(this.userId) || body.includes('@room')) {
          out.push({ roomId: room.roomId, event: ev });
        }
      }
    }
    return out;
  }
  exportSession() {
    return { userId: this.userId, deviceId: this.deviceId, nextBatch: this.nextBatch,
      serverName: this.server.serverName, rooms: [...this.rooms.keys()],
      syncCount: this.syncCount };
  }
  describe() {
    return { ...this.whoami(), rooms: this.rooms.size, invites: this.invites.size,
      syncCount: this.syncCount, nextBatch: this.nextBatch,
      unread: this.totalUnread(),
      crypto: this.crypto ? this.crypto.describe() : null };
  }
}
export function createClient(opts) { return new MatrixClientLite(opts); }
export function directMessageRoomName(otherUserId) {
  return `DM with ${otherUserId}`;
}
