import {
  ET, createEvent, verifyEvent, authorizeEvent, authEventIdsFor, computeDepth,
  findExtremities, clientEvent, redactEventCopy, isRedacted, relationOf,
  textMessage, reactionContent, editContent, replyContent, threadReplyContent,
  aggregateReactions, applyEdits, threadSummary, defaultPowerLevels,
  powerLevelsOf, getUserPower, canRedact, membershipOf, canJoinRoom, canSeeHistory,
  isStateEvent,
} from './events.mjs';
import {
  StateStore, StateMap, membershipsFromState, joinedMembers, roomProfileFromState,
  memberProfile, validateStateEventContent, serverAclAllows, describeState,
  resolveState, computeStateAt,
} from './state.mjs';
import {
  Net16Error, ERR, fail, assertOk, requireString, requireObject, isPlainObject,
  VirtualClock, SeededRng, RateLimiter, Emitter, deepClone, sha256Hex, hmacHex,
  makeUserId, normaliseLocalpart, parseUserId, parseRoomId, parseAlias,
  isValidUserId, isValidRoomId, isValidAlias, serverOfId, encodeSinceToken,
  decodeSinceToken, encodePageToken, decodePageToken, clamp, extractMentions,
  mimeFromName, formatBytes, base64UrlEncode, unique,
} from './util.mjs';
export const PRESENCES = ['online', 'unavailable', 'offline'];
export class Homeserver {
  constructor({ serverName = 'net16.local', clock = null, seed = 42,
    rateLimits = {}, mediaMaxBytes = 10 * 1024 * 1024, federationHook = null } = {}) {
    requireString(serverName, 'serverName');
    this.serverName = serverName;
    this.clock = clock || new VirtualClock();
    this.rng = new SeededRng(seed);
    this.users = new Map();
    this.tokens = new Map();
    this.devices = new Map();
    this.rooms = new Map();
    this.aliases = new Map();
    this.eventsById = new Map();
    this.stateStore = new StateStore();
    this.media = new Map();
    this.presence = new Map();
    this.typing = new Map();
    this.receipts = new Map();
    this.accountData = new Map();
    this.roomAccountData = new Map();
    this.toDevice = new Map();
    this.deviceKeys = new Map();
    this.oneTimeKeys = new Map();
    this.crossSigning = new Map();
    this.txnDedup = new Map();
    this.seq = 0;
    this.roomCounter = 0;
    this.mediaCounter = 0;
    this.emitter = new Emitter();
    this.federationHook = federationHook;
    this.knownRemoteServers = new Set();
    this.statsCounters = { events: 0, syncs: 0, messages: 0, redactions: 0,
      mediaUploads: 0, federationIn: 0, federationOut: 0, rejected: 0 };
    this.limiters = {
      message: new RateLimiter({ clock: this.clock, capacity: rateLimits.messageCapacity ?? 100,
        refillPerSecond: rateLimits.messageRefill ?? 20 }),
      register: new RateLimiter({ clock: this.clock, capacity: rateLimits.registerCapacity ?? 20,
        refillPerSecond: rateLimits.registerRefill ?? 1 }),
      join: new RateLimiter({ clock: this.clock, capacity: rateLimits.joinCapacity ?? 50,
        refillPerSecond: rateLimits.joinRefill ?? 5 }),
      media: new RateLimiter({ clock: this.clock, capacity: rateLimits.mediaCapacity ?? 50,
        refillPerSecond: rateLimits.mediaRefill ?? 5 }),
    };
    this.mediaMaxBytes = mediaMaxBytes;
    this.filters = new Map();
    this.pushRules = new Map();
  }
  now() { return this.clock.now(); }
  nextSeq() { return ++this.seq; }
  wellKnown() {
    return { 'm.homeserver': { base_url: `https://${this.serverName}` },
      'm.identity_server': { base_url: `https://${this.serverName}` } };
  }
  versions() {
    return { versions: ['net16-1'], unstable_features: { 'net16.educational': true,
      'net16.e2ee_lite': true, 'net16.federation_lite': true } };
  }
  register(username, password, opts = {}) {
    this.limiters.register.acquireOrThrow('register');
    const localpart = normaliseLocalpart(username);
    requireString(password, 'password', { min: 4 });
    const userId = makeUserId(localpart, this.serverName);
    assertOk(!this.users.has(userId), ERR.USER_IN_USE, `user ${userId} already exists`, 400);
    const salt = this.rng.hex(8);
    const user = {
      userId, localpart, salt,
      passwordHash: sha256Hex(`${salt}:${password}`),
      displayname: opts.displayname || localpart,
      avatarUrl: opts.avatarUrl || null,
      createdAt: this.now(), admin: Boolean(opts.admin), deactivated: false,
      guest: Boolean(opts.guest),
    };
    this.users.set(userId, user);
    this.presence.set(userId, { presence: 'online', statusMsg: null, lastActiveAgo: 0,
      currentlyActive: true, updatedAt: this.now() });
    this.emitter.emit('user.registered', { userId });
    if (opts.deviceId || opts.autoLogin !== false) {
      const session = this.createDevice(userId, opts.deviceId, opts.deviceName);
      return { userId, deviceId: session.deviceId, accessToken: session.accessToken,
        homeServer: this.serverName };
    }
    return { userId, homeServer: this.serverName };
  }
  createDevice(userId, deviceId = null, displayName = null) {
    assertOk(this.users.has(userId), ERR.NOT_FOUND, `user ${userId} not found`, 404);
    const id = deviceId || this.rng.token('', 8).toUpperCase().replace(/[^A-Z0-9]/g, 'X').slice(0, 10);
    const accessToken = 'syt_' + base64UrlEncode(this.rng.bytes(24));
    const device = { userId, deviceId: id, displayName: displayName || 'net16 device',
      createdAt: this.now(), lastSeenAt: this.now(), lastSeenIp: '127.0.0.1' };
    this.devices.set(`${userId}\u0000${id}`, device);
    this.tokens.set(accessToken, { userId, deviceId: id, createdAt: this.now() });
    return { deviceId: id, accessToken, device };
  }
  login(username, password, opts = {}) {
    const localpart = normaliseLocalpart(username);
    const userId = makeUserId(localpart, this.serverName);
    const user = this.users.get(userId);
    assertOk(user && !user.deactivated, ERR.UNAUTHORIZED, 'invalid username or password', 401);
    assertOk(sha256Hex(`${user.salt}:${password}`) === user.passwordHash,
      ERR.UNAUTHORIZED, 'invalid username or password', 401);
    const session = this.createDevice(userId, opts.deviceId, opts.deviceName);
    this.setPresence(userId, 'online');
    return { userId, deviceId: session.deviceId, accessToken: session.accessToken,
      homeServer: this.serverName };
  }
  logout(accessToken) {
    const session = this.tokens.get(accessToken);
    if (!session) return { ok: false };
    this.tokens.delete(accessToken);
    this.devices.delete(`${session.userId}\u0000${session.deviceId}`);
    return { ok: true };
  }
  logoutAll(userId) {
    let n = 0;
    for (const [token, s] of [...this.tokens]) if (s.userId === userId) { this.tokens.delete(token); n++; }
    for (const key of [...this.devices.keys()]) if (key.startsWith(userId + '\u0000')) this.devices.delete(key);
    return { revoked: n };
  }
  whoami(accessToken) {
    const s = this.tokens.get(accessToken);
    assertOk(s, ERR.UNAUTHORIZED, 'unknown access token', 401);
    return { userId: s.userId, deviceId: s.deviceId };
  }
  authenticate(accessToken) { return this.whoami(accessToken).userId; }
  requireLocalUser(userId) {
    assertOk(isValidUserId(userId), ERR.INVALID_PARAM, `bad user id ${userId}`);
    assertOk(serverOfId(userId) === this.serverName, ERR.FORBIDDEN,
      `user ${userId} is not local to ${this.serverName}`, 403);
    assertOk(this.users.has(userId), ERR.NOT_FOUND, `user ${userId} not found`, 404);
    return this.users.get(userId);
  }
  ensureRemoteUser(userId) {
    assertOk(isValidUserId(userId), ERR.INVALID_PARAM, `bad user id ${userId}`);
    if (!this.users.has(userId)) {
      this.users.set(userId, { userId, localpart: parseUserId(userId).localpart,
        displayname: parseUserId(userId).localpart, avatarUrl: null,
        createdAt: this.now(), remote: true, deactivated: false });
    }
    return this.users.get(userId);
  }
  getProfile(userId) {
    const user = this.users.get(userId);
    assertOk(user, ERR.NOT_FOUND, `user ${userId} not found`, 404);
    return { userId, displayname: user.displayname, avatarUrl: user.avatarUrl };
  }
  setDisplayName(userId, displayname) {
    const user = this.requireLocalUser(userId);
    requireString(displayname, 'displayname', { min: 0, max: 255 });
    user.displayname = displayname;
    return this.getProfile(userId);
  }
  setAvatarUrl(userId, avatarUrl) {
    const user = this.requireLocalUser(userId);
    if (avatarUrl !== null) assertOk(String(avatarUrl).startsWith('mxc://'),
      ERR.INVALID_PARAM, 'avatar_url must be mxc:// or null');
    user.avatarUrl = avatarUrl;
    return this.getProfile(userId);
  }
  listDevices(userId) {
    return [...this.devices.values()].filter((d) => d.userId === userId).map((d) => ({ ...d }));
  }
  deleteDevice(userId, deviceId) {
    const key = `${userId}\u0000${deviceId}`;
    assertOk(this.devices.has(key), ERR.NOT_FOUND, 'device not found', 404);
    this.devices.delete(key);
    for (const [token, s] of [...this.tokens]) {
      if (s.userId === userId && s.deviceId === deviceId) this.tokens.delete(token);
    }
    this.deviceKeys.delete(key);
    this.oneTimeKeys.delete(key);
    return { ok: true };
  }
  roomRecord(roomId) {
    const room = this.rooms.get(roomId);
    assertOk(room, ERR.NOT_FOUND, `room ${roomId} not found`, 404);
    return room;
  }
  resolveRoomId(roomIdOrAlias) {
    if (isValidRoomId(roomIdOrAlias)) return roomIdOrAlias;
    if (isValidAlias(roomIdOrAlias)) {
      const roomId = this.aliases.get(roomIdOrAlias);
      assertOk(roomId, ERR.NOT_FOUND, `alias ${roomIdOrAlias} not found`, 404);
      return roomId;
    }
    return fail(ERR.INVALID_PARAM, `bad room id or alias ${roomIdOrAlias}`);
  }
  stateOf(roomId) { return this.stateStore.peek(roomId); }
  appendEvent(event, { federated = false, transactionId = null } = {}) {
    if (this.eventsById.has(event.event_id)) {
      return { event: this.eventsById.get(event.event_id), duplicate: true };
    }
    const room = this.rooms.get(event.room_id);
    assertOk(room, ERR.NOT_FOUND, `room ${event.room_id} not found`, 404);
    event.unsigned = { ...(event.unsigned || {}), seq: this.nextSeq(), age: 0 };
    if (transactionId) event.unsigned.transaction_id = transactionId;
    this.eventsById.set(event.event_id, event);
    room.timeline.push(event);
    room.eventIds.add(event.event_id);
    if (isStateEvent(event)) this.stateStore.apply(event);
    if (event.type === ET.REDACTION) this.applyRedaction(event);
    this.statsCounters.events++;
    if (event.type === ET.MESSAGE || event.type === ET.ENCRYPTED) this.statsCounters.messages++;
    this.emitter.emit('event', { event, federated });
    if (!federated && this.federationHook) this.federationHook(event, this);
    return { event, duplicate: false };
  }
  applyRedaction(redactionEvent) {
    const targetId = redactionEvent.content?.redacts || redactionEvent.redacts;
    const target = this.eventsById.get(targetId);
    if (!target) return false;
    const redacted = redactEventCopy(target, redactionEvent);
    redacted.unsigned = { ...(target.unsigned || {}), ...(redacted.unsigned || {}) };
    this.eventsById.set(targetId, redacted);
    const room = this.rooms.get(target.room_id);
    if (room) {
      const idx = room.timeline.findIndex((e) => e.event_id === targetId);
      if (idx >= 0) room.timeline[idx] = redacted;
      if (isStateEvent(redacted)) this.stateStore.apply(redacted);
    }
    this.statsCounters.redactions++;
    return true;
  }
  buildEvent(roomId, sender, type, content, stateKey = undefined) {
    const room = this.roomRecord(roomId);
    const prevEvents = findExtremities(room.timeline).slice(-10);
    const state = this.stateOf(roomId);
    const draft = { sender, type, state_key: stateKey };
    return createEvent({
      roomId, sender, type, content, stateKey, prevEvents,
      authEvents: authEventIdsFor(state, draft),
      depth: computeDepth(prevEvents, this.eventsById),
      origin: this.serverName, originServerTs: this.now(),
    });
  }
  sendRawEvent(sender, roomId, type, content, { stateKey, txnId = null, skipRateLimit = false } = {}) {
    const resolved = this.resolveRoomId(roomId);
    this.roomRecord(resolved);
    if (txnId) {
      const dedupKey = `${sender}\u0000${resolved}\u0000${txnId}`;
      if (this.txnDedup.has(dedupKey)) return { eventId: this.txnDedup.get(dedupKey), duplicate: true };
    }
    if (!skipRateLimit) this.limiters.message.acquireOrThrow(sender);
    if (stateKey !== undefined) {
      const check = validateStateEventContent(type, content);
      assertOk(check.ok, ERR.INVALID_PARAM, check.reason);
    }
    const event = this.buildEvent(resolved, sender, type, content, stateKey);
    const auth = authorizeEvent(event, this.stateOf(resolved), {
      redactsSender: content?.redacts ? this.eventsById.get(content.redacts)?.sender : null,
    });
    if (!auth.allowed) {
      this.statsCounters.rejected++;
      fail(ERR.FORBIDDEN, auth.reason, 403);
    }
    this.appendEvent(event, { transactionId: txnId });
    if (txnId) this.txnDedup.set(`${sender}\u0000${resolved}\u0000${txnId}`, event.event_id);
    if (type === ET.MESSAGE) this.clearTyping(resolved, sender);
    return { eventId: event.event_id, event: clientEvent(event, { transactionId: txnId }) };
  }
  createRoom(creator, opts = {}) {
    this.requireLocalUser(creator);
    const preset = opts.preset || (opts.visibility === 'public' ? 'public_chat' : 'private_chat');
    const isPublic = preset === 'public_chat' || opts.visibility === 'public';
    const roomLocal = opts.roomLocalpart || this.rng.hex(9);
    const roomId = `!${roomLocal}:${this.serverName}`;
    assertOk(!this.rooms.has(roomId), ERR.ROOM_IN_USE, `room ${roomId} exists`);
    let alias = null;
    if (opts.aliasLocalpart || opts.alias) {
      alias = opts.alias || `#${opts.aliasLocalpart}:${this.serverName}`;
      assertOk(isValidAlias(alias), ERR.INVALID_PARAM, `bad alias ${alias}`);
      assertOk(!this.aliases.has(alias), ERR.ROOM_IN_USE, `alias ${alias} in use`);
    }
    const room = { roomId, createdAt: this.now(), creator, timeline: [], eventIds: new Set(),
      public: isPublic, forgottenBy: new Set(), tags: new Map() };
    this.rooms.set(roomId, room);
    const emitState = (type, content, stateKey = '', sender = creator) => {
      const event = this.buildEvent(roomId, sender, type, content, stateKey);
      this.appendEvent(event);
      return event;
    };
    emitState(ET.CREATE, { creator, room_version: 'net16-1',
      ...(opts.roomType ? { type: opts.roomType } : {}),
      ...(opts.predecessor ? { predecessor: opts.predecessor } : {}) });
    const profile = this.getProfile(creator);
    emitState(ET.MEMBER, { membership: 'join', displayname: profile.displayname,
      avatar_url: profile.avatarUrl }, creator);
    const pl = defaultPowerLevels(creator);
    if (opts.powerLevelOverrides) Object.assign(pl, deepClone(opts.powerLevelOverrides));
    emitState(ET.POWER_LEVELS, pl);
    emitState(ET.JOIN_RULES, { join_rule: opts.joinRule || (isPublic ? 'public' : 'invite') });
    emitState(ET.HISTORY_VISIBILITY,
      { history_visibility: opts.historyVisibility || (isPublic ? 'world_readable' : 'shared') });
    emitState(ET.GUEST_ACCESS, { guest_access: opts.guestAccess || 'forbidden' });
    if (opts.name) emitState(ET.NAME, { name: opts.name });
    if (opts.topic) emitState(ET.TOPIC, { topic: opts.topic });
    if (opts.avatarUrl) emitState(ET.AVATAR, { url: opts.avatarUrl });
    if (alias) {
      this.aliases.set(alias, roomId);
      emitState(ET.CANONICAL_ALIAS, { alias, alt_aliases: [] });
    }
    if (opts.encryption) {
      emitState(ET.ENCRYPTION, { algorithm: 'm.megolm.v1.aes-sha2-net16lite',
        rotation_period_ms: 604800000, rotation_period_msgs: 100 });
    }
    for (const init of opts.initialState || []) {
      emitState(init.type, init.content, init.stateKey || '');
    }
    for (const invitee of opts.invite || []) this.invite(creator, roomId, invitee, { reason: opts.inviteReason });
    this.emitter.emit('room.created', { roomId, creator });
    return { roomId, alias };
  }
  setAlias(userId, roomId, alias) {
    const resolved = this.resolveRoomId(roomId);
    assertOk(isValidAlias(alias), ERR.INVALID_PARAM, `bad alias ${alias}`);
    assertOk(serverOfId(alias) === this.serverName, ERR.FORBIDDEN, 'alias belongs to another server', 403);
    const existing = this.aliases.get(alias);
    assertOk(!existing || existing === resolved, ERR.ROOM_IN_USE, `alias ${alias} in use`);
    this.aliases.set(alias, resolved);
    return { alias, roomId: resolved };
  }
  removeAlias(userId, alias) {
    assertOk(this.aliases.has(alias), ERR.NOT_FOUND, `alias ${alias} not found`, 404);
    this.aliases.delete(alias);
    return { ok: true };
  }
  listAliases(roomId) {
    const resolved = this.resolveRoomId(roomId);
    return [...this.aliases.entries()].filter(([, r]) => r === resolved).map(([a]) => a);
  }
  membership(roomId, userId) {
    return membershipOf(this.stateOf(this.resolveRoomId(roomId)), userId);
  }
  joinRoom(userId, roomIdOrAlias, opts = {}) {
    this.limiters.join.acquireOrThrow(userId);
    const roomId = this.resolveRoomId(roomIdOrAlias);
    const state = this.stateOf(roomId);
    const current = membershipOf(state, userId);
    if (current === 'join') return { roomId, alreadyJoined: true };
    const check = canJoinRoom(state, userId);
    assertOk(check.ok, ERR.FORBIDDEN, `cannot join: ${check.reason}`, 403);
    if (serverOfId(userId) !== this.serverName) this.ensureRemoteUser(userId);
    else this.requireLocalUser(userId);
    const profile = this.users.get(userId);
    const content = { membership: 'join', displayname: opts.displayname || profile?.displayname || null,
      avatar_url: profile?.avatarUrl || null };
    if (opts.reason) content.reason = opts.reason;
    const event = this.buildEvent(roomId, userId, ET.MEMBER, content, userId);
    const auth = authorizeEvent(event, state);
    assertOk(auth.allowed, ERR.FORBIDDEN, auth.reason, 403);
    this.appendEvent(event);
    this.roomRecord(roomId).forgottenBy.delete(userId);
    return { roomId, eventId: event.event_id };
  }
  invite(inviter, roomIdOrAlias, invitee, opts = {}) {
    const roomId = this.resolveRoomId(roomIdOrAlias);
    assertOk(isValidUserId(invitee), ERR.INVALID_PARAM, `bad invitee ${invitee}`);
    if (serverOfId(invitee) !== this.serverName) this.ensureRemoteUser(invitee);
    const content = { membership: 'invite' };
    if (opts.reason) content.reason = opts.reason;
    if (opts.isDirect) content.is_direct = true;
    const result = this.sendRawEvent(inviter, roomId, ET.MEMBER, content,
      { stateKey: invitee, skipRateLimit: true });
    return { roomId, eventId: result.eventId };
  }
  leaveRoom(userId, roomIdOrAlias, opts = {}) {
    const roomId = this.resolveRoomId(roomIdOrAlias);
    const current = this.membership(roomId, userId);
    assertOk(current === 'join' || current === 'invite' || current === 'knock',
      ERR.FORBIDDEN, `cannot leave from membership ${current || 'none'}`, 403);
    const content = { membership: 'leave' };
    if (opts.reason) content.reason = opts.reason;
    const result = this.sendRawEvent(userId, roomId, ET.MEMBER, content,
      { stateKey: userId, skipRateLimit: true });
    return { roomId, eventId: result.eventId };
  }
  kick(actor, roomIdOrAlias, target, reason = null) {
    const roomId = this.resolveRoomId(roomIdOrAlias);
    const content = { membership: 'leave' };
    if (reason) content.reason = reason;
    const result = this.sendRawEvent(actor, roomId, ET.MEMBER, content,
      { stateKey: target, skipRateLimit: true });
    return { roomId, eventId: result.eventId };
  }
  ban(actor, roomIdOrAlias, target, reason = null) {
    const roomId = this.resolveRoomId(roomIdOrAlias);
    const content = { membership: 'ban' };
    if (reason) content.reason = reason;
    const result = this.sendRawEvent(actor, roomId, ET.MEMBER, content,
      { stateKey: target, skipRateLimit: true });
    return { roomId, eventId: result.eventId };
  }
  unban(actor, roomIdOrAlias, target) {
    const roomId = this.resolveRoomId(roomIdOrAlias);
    assertOk(this.membership(roomId, target) === 'ban', ERR.BAD_STATE, 'user is not banned');
    const result = this.sendRawEvent(actor, roomId, ET.MEMBER, { membership: 'leave' },
      { stateKey: target, skipRateLimit: true });
    return { roomId, eventId: result.eventId };
  }
  knock(userId, roomIdOrAlias, reason = null) {
    const roomId = this.resolveRoomId(roomIdOrAlias);
    const content = { membership: 'knock' };
    if (reason) content.reason = reason;
    const result = this.sendRawEvent(userId, roomId, ET.MEMBER, content,
      { stateKey: userId, skipRateLimit: true });
    return { roomId, eventId: result.eventId };
  }
  forgetRoom(userId, roomIdOrAlias) {
    const roomId = this.resolveRoomId(roomIdOrAlias);
    assertOk(this.membership(roomId, userId) !== 'join', ERR.BAD_STATE, 'leave before forgetting');
    this.roomRecord(roomId).forgottenBy.add(userId);
    return { ok: true };
  }
  sendMessage(sender, roomId, body, opts = {}) {
    const content = opts.content || textMessage(body, opts);
    return this.sendRawEvent(sender, roomId, ET.MESSAGE, content, { txnId: opts.txnId });
  }
  sendNotice(sender, roomId, body, opts = {}) {
    return this.sendMessage(sender, roomId, body, { ...opts, msgtype: 'm.notice' });
  }
  sendEmote(sender, roomId, body, opts = {}) {
    return this.sendMessage(sender, roomId, body, { ...opts, msgtype: 'm.emote' });
  }
  sendStateEvent(sender, roomId, type, content, stateKey = '') {
    return this.sendRawEvent(sender, roomId, type, content, { stateKey, skipRateLimit: true });
  }
  setRoomName(sender, roomId, name) {
    return this.sendStateEvent(sender, roomId, ET.NAME, { name: requireString(name, 'name', { min: 0 }) });
  }
  setRoomTopic(sender, roomId, topic) {
    return this.sendStateEvent(sender, roomId, ET.TOPIC, { topic: requireString(topic, 'topic', { min: 0 }) });
  }
  setPowerLevel(actor, roomId, target, level) {
    const resolved = this.resolveRoomId(roomId);
    const pl = powerLevelsOf(this.stateOf(resolved));
    pl.users = { ...(pl.users || {}), [target]: level };
    return this.sendStateEvent(actor, resolved, ET.POWER_LEVELS, pl);
  }
  enableEncryption(sender, roomId) {
    return this.sendStateEvent(sender, roomId, ET.ENCRYPTION,
      { algorithm: 'm.megolm.v1.aes-sha2-net16lite', rotation_period_ms: 604800000,
        rotation_period_msgs: 100 });
  }
  redact(sender, roomId, eventId, reason = null) {
    const resolved = this.resolveRoomId(roomId);
    const target = this.eventsById.get(eventId);
    assertOk(target && target.room_id === resolved, ERR.NOT_FOUND, 'event not found in room', 404);
    assertOk(!isRedacted(target), ERR.BAD_STATE, 'event already redacted');
    const pl = powerLevelsOf(this.stateOf(resolved));
    assertOk(canRedact(pl, sender, target.sender), ERR.FORBIDDEN, 'insufficient power to redact', 403);
    const content = { redacts: eventId };
    if (reason) content.reason = reason;
    const result = this.sendRawEvent(sender, resolved, ET.REDACTION, content, { skipRateLimit: true });
    return { eventId: result.eventId, redactedEventId: eventId };
  }
  editMessage(sender, roomId, eventId, newBody, opts = {}) {
    const target = this.eventsById.get(eventId);
    assertOk(target, ERR.NOT_FOUND, 'event not found', 404);
    assertOk(target.sender === sender, ERR.FORBIDDEN, 'can only edit own messages', 403);
    assertOk(!isRedacted(target), ERR.BAD_STATE, 'cannot edit redacted message');
    return this.sendRawEvent(sender, roomId, ET.MESSAGE, editContent(eventId, newBody, opts),
      { txnId: opts.txnId });
  }
  react(sender, roomId, eventId, key, opts = {}) {
    assertOk(this.eventsById.has(eventId), ERR.NOT_FOUND, 'event not found', 404);
    return this.sendRawEvent(sender, roomId, ET.REACTION, reactionContent(eventId, key),
      { txnId: opts.txnId });
  }
  reply(sender, roomId, eventId, body, opts = {}) {
    assertOk(this.eventsById.has(eventId), ERR.NOT_FOUND, 'event not found', 404);
    return this.sendRawEvent(sender, roomId, ET.MESSAGE, replyContent(body, eventId, opts),
      { txnId: opts.txnId });
  }
  threadReply(sender, roomId, rootEventId, body, opts = {}) {
    assertOk(this.eventsById.has(rootEventId), ERR.NOT_FOUND, 'thread root not found', 404);
    return this.sendRawEvent(sender, roomId, ET.MESSAGE,
      threadReplyContent(body, rootEventId, opts), { txnId: opts.txnId });
  }
  getEvent(userId, roomId, eventId) {
    const resolved = this.resolveRoomId(roomId);
    const event = this.eventsById.get(eventId);
    assertOk(event && event.room_id === resolved, ERR.NOT_FOUND, 'event not found', 404);
    assertOk(canSeeHistory(this.stateOf(resolved), userId)
      || this.membership(resolved, userId) === 'join',
      ERR.FORBIDDEN, 'no history access', 403);
    return clientEvent(event);
  }
  getState(userId, roomId) {
    const resolved = this.resolveRoomId(roomId);
    assertOk(this.membership(resolved, userId) === 'join'
      || canSeeHistory(this.stateOf(resolved), userId),
      ERR.FORBIDDEN, 'not a member', 403);
    return this.stateOf(resolved).values().map((e) => clientEvent(e));
  }
  getStateEvent(userId, roomId, type, stateKey = '') {
    const resolved = this.resolveRoomId(roomId);
    const ev = this.stateOf(resolved).getBy(type, stateKey);
    assertOk(ev, ERR.NOT_FOUND, `state ${type}/${stateKey} not found`, 404);
    return clientEvent(ev);
  }
  getMembers(userId, roomId, { membership = null } = {}) {
    const resolved = this.resolveRoomId(roomId);
    const members = membershipsFromState(this.stateOf(resolved));
    const ids = membership ? (members[membership] || []) : Object.values(members).flat();
    return ids.map((id) => memberProfile(this.stateOf(resolved), id));
  }
  getJoinedMembers(roomId) {
    const resolved = this.resolveRoomId(roomId);
    const out = {};
    for (const id of joinedMembers(this.stateOf(resolved))) {
      const p = memberProfile(this.stateOf(resolved), id);
      out[id] = { display_name: p.displayname, avatar_url: p.avatarUrl };
    }
    return { joined: out };
  }
  roomSummary(userId, roomId) {
    const resolved = this.resolveRoomId(roomId);
    const profile = roomProfileFromState(this.stateOf(resolved), resolved);
    return { ...profile, aliases: this.listAliases(resolved),
      membership: userId ? this.membership(resolved, userId) : null,
      unread: userId ? this.unreadCounts(userId, resolved) : null,
      timelineLength: this.roomRecord(resolved).timeline.length,
      extremities: findExtremities(this.roomRecord(resolved).timeline) };
  }
  getRoomMessages(userId, roomId, opts = {}) {
    const resolved = this.resolveRoomId(roomId);
    const room = this.roomRecord(resolved);
    assertOk(this.membership(resolved, userId) === 'join'
      || canSeeHistory(this.stateOf(resolved), userId),
      ERR.FORBIDDEN, 'no history access', 403);
    const dir = opts.dir || 'b';
    const limit = clamp(opts.limit ?? 10, 1, 1000);
    const fromSeq = opts.from ? decodePageToken(opts.from)?.s : null;
    let events = room.timeline.filter((e) => !opts.types || opts.types.includes(e.type));
    if (opts.excludeThreads) {
      events = events.filter((e) => relationOf(e.content)?.relType !== 'm.thread');
    }
    let chunk; let endSeq = null;
    if (dir === 'b') {
      const eligible = fromSeq === null ? events : events.filter((e) => e.unsigned.seq < fromSeq);
      chunk = eligible.slice(-limit);
      if (eligible.length > chunk.length && chunk.length) endSeq = chunk[0].unsigned.seq;
      chunk = [...chunk].reverse();
    } else {
      const eligible = fromSeq === null ? events : events.filter((e) => e.unsigned.seq > fromSeq);
      chunk = eligible.slice(0, limit);
      if (eligible.length > chunk.length && chunk.length) endSeq = chunk[chunk.length - 1].unsigned.seq;
    }
    return {
      chunk: chunk.map((e) => clientEvent(e)),
      start: encodePageToken(fromSeq ?? (dir === 'b' ? this.seq + 1 : 0), resolved),
      end: endSeq === null ? null : encodePageToken(endSeq, resolved),
    };
  }
  getThread(userId, roomId, rootEventId) {
    const resolved = this.resolveRoomId(roomId);
    const room = this.roomRecord(resolved);
    const root = this.eventsById.get(rootEventId);
    assertOk(root, ERR.NOT_FOUND, 'thread root not found', 404);
    const replies = room.timeline.filter((e) => {
      const rel = relationOf(e.content);
      return rel?.relType === 'm.thread' && rel.eventId === rootEventId;
    });
    return { root: clientEvent(root), replies: replies.map((e) => clientEvent(e)),
      count: replies.length,
      participants: unique(replies.map((e) => e.sender)) };
  }
  listThreads(userId, roomId) {
    const resolved = this.resolveRoomId(roomId);
    return threadSummary(this.roomRecord(resolved).timeline);
  }
  reactionsFor(roomId, eventId) {
    const resolved = this.resolveRoomId(roomId);
    return aggregateReactions(this.roomRecord(resolved).timeline).get(eventId) || [];
  }
  editedTimeline(roomId) {
    const resolved = this.resolveRoomId(roomId);
    const room = this.roomRecord(resolved);
    const edited = applyEdits(room.timeline);
    return room.timeline
      .filter((e) => relationOf(e.content)?.relType !== 'm.replace')
      .map((e) => ({ ...clientEvent(edited.get(e.event_id)?.event || e),
        edited: Boolean(edited.get(e.event_id)?.edited) }));
  }
  searchMessages(userId, query, opts = {}) {
    requireString(query, 'query');
    const needle = query.toLowerCase();
    const results = [];
    const roomIds = opts.roomId ? [this.resolveRoomId(opts.roomId)] : [...this.rooms.keys()];
    for (const roomId of roomIds) {
      if (this.membership(roomId, userId) !== 'join') continue;
      for (const ev of this.roomRecord(roomId).timeline) {
        if (ev.type !== ET.MESSAGE || isRedacted(ev)) continue;
        const body = ev.content?.body || '';
        if (body.toLowerCase().includes(needle)) {
          results.push({ rank: body.toLowerCase().indexOf(needle), result: clientEvent(ev) });
        }
      }
    }
    results.sort((a, b) => a.rank - b.rank || b.result.origin_server_ts - a.result.origin_server_ts);
    const limit = clamp(opts.limit ?? 20, 1, 200);
    return { count: results.length, results: results.slice(0, limit) };
  }
  publicRooms(opts = {}) {
    const limit = clamp(opts.limit ?? 50, 1, 500);
    const since = opts.since ? parseInt(opts.since, 10) : 0;
    const all = [];
    for (const room of this.rooms.values()) {
      if (!room.public) continue;
      const profile = roomProfileFromState(this.stateOf(room.roomId), room.roomId);
      if (profile.joinRule !== 'public') continue;
      if (opts.searchTerm) {
        const hay = `${profile.name || ''} ${profile.topic || ''} ${profile.canonicalAlias || ''}`.toLowerCase();
        if (!hay.includes(opts.searchTerm.toLowerCase())) continue;
      }
      all.push({
        room_id: room.roomId, name: profile.name, topic: profile.topic,
        canonical_alias: profile.canonicalAlias, aliases: this.listAliases(room.roomId),
        num_joined_members: profile.memberCounts.join, avatar_url: profile.avatarUrl,
        join_rule: profile.joinRule, guest_can_join: profile.guestAccess === 'can_join',
        world_readable: profile.historyVisibility === 'world_readable',
      });
    }
    all.sort((a, b) => b.num_joined_members - a.num_joined_members);
    const chunk = all.slice(since, since + limit);
    return { chunk, total_room_count_estimate: all.length,
      next_batch: since + chunk.length < all.length ? String(since + chunk.length) : null };
  }
  setPresence(userId, presence, statusMsg = undefined) {
    assertOk(PRESENCES.includes(presence), ERR.INVALID_PARAM, `bad presence ${presence}`);
    const prev = this.presence.get(userId) || {};
    const record = { presence, statusMsg: statusMsg === undefined ? prev.statusMsg ?? null : statusMsg,
      lastActiveAgo: 0, currentlyActive: presence === 'online', updatedAt: this.now() };
    this.presence.set(userId, record);
    this.emitter.emit('presence', { userId, ...record });
    return this.getPresence(userId);
  }
  getPresence(userId) {
    const p = this.presence.get(userId);
    if (!p) return { userId, presence: 'offline', statusMsg: null, lastActiveAgo: null,
      currentlyActive: false };
    return { userId, presence: p.presence, statusMsg: p.statusMsg,
      lastActiveAgo: Math.max(0, this.now() - p.updatedAt),
      currentlyActive: p.currentlyActive };
  }
  setTyping(userId, roomId, typing = true, timeoutMs = 30000) {
    const resolved = this.resolveRoomId(roomId);
    assertOk(this.membership(resolved, userId) === 'join', ERR.FORBIDDEN, 'not joined', 403);
    if (!this.typing.has(resolved)) this.typing.set(resolved, new Map());
    const roomTyping = this.typing.get(resolved);
    if (typing) roomTyping.set(userId, this.now() + clamp(timeoutMs, 1000, 120000));
    else roomTyping.delete(userId);
    return { typing: this.typingUsers(resolved) };
  }
  clearTyping(roomId, userId) { this.typing.get(roomId)?.delete(userId); }
  typingUsers(roomId) {
    const resolved = this.resolveRoomId(roomId);
    const roomTyping = this.typing.get(resolved);
    if (!roomTyping) return [];
    for (const [user, expiry] of [...roomTyping]) if (expiry <= this.now()) roomTyping.delete(user);
    return [...roomTyping.keys()];
  }
  sendReceipt(userId, roomId, eventId, type = 'm.read') {
    const resolved = this.resolveRoomId(roomId);
    assertOk(this.eventsById.has(eventId), ERR.NOT_FOUND, 'event not found', 404);
    if (!this.receipts.has(resolved)) this.receipts.set(resolved, new Map());
    const roomReceipts = this.receipts.get(resolved);
    if (!roomReceipts.has(eventId)) roomReceipts.set(eventId, new Map());
    roomReceipts.get(eventId).set(`${type}\u0000${userId}`,
      { type, userId, ts: this.now(), threadId: 'main' });
    return { ok: true };
  }
  receiptsFor(roomId) {
    const resolved = this.resolveRoomId(roomId);
    const content = {};
    for (const [eventId, perUser] of this.receipts.get(resolved) || []) {
      content[eventId] = {};
      for (const r of perUser.values()) {
        if (!content[eventId][r.type]) content[eventId][r.type] = {};
        content[eventId][r.type][r.userId] = { ts: r.ts };
      }
    }
    return content;
  }
  readMarker(userId, roomId) {
    const resolved = this.resolveRoomId(roomId);
    let latest = null;
    for (const [eventId, perUser] of this.receipts.get(resolved) || []) {
      const r = perUser.get(`m.read\u0000${userId}`);
      if (r && (!latest || r.ts >= latest.ts)) latest = { eventId, ts: r.ts };
    }
    return latest;
  }
  unreadCounts(userId, roomId) {
    const resolved = this.resolveRoomId(roomId);
    const marker = this.readMarker(userId, resolved);
    const markerSeq = marker ? (this.eventsById.get(marker.eventId)?.unsigned?.seq || 0) : 0;
    let notification = 0; let highlight = 0;
    for (const ev of this.roomRecord(resolved).timeline) {
      if ((ev.unsigned?.seq || 0) <= markerSeq) continue;
      if (ev.sender === userId) continue;
      if (ev.type !== ET.MESSAGE && ev.type !== ET.ENCRYPTED) continue;
      if (isRedacted(ev)) continue;
      notification++;
      const body = ev.content?.body || '';
      if (extractMentions(body).includes(userId) || body.includes('@room')) highlight++;
    }
    return { notification_count: notification, highlight_count: highlight };
  }
  uploadMedia(userId, data, opts = {}) {
    this.limiters.media.acquireOrThrow(userId);
    const buf = Buffer.isBuffer(data) ? data
      : typeof data === 'string' ? Buffer.from(data, opts.encoding || 'utf8')
        : fail(ERR.INVALID_PARAM, 'media data must be Buffer or string');
    assertOk(buf.length <= this.mediaMaxBytes, ERR.TOO_LARGE,
      `media ${buf.length} bytes exceeds ${this.mediaMaxBytes}`, 413);
    const mediaId = this.rng.hex(12);
    const contentType = opts.contentType || mimeFromName(opts.filename || '');
    const record = { mediaId, serverName: this.serverName, uploader: userId,
      filename: opts.filename || 'file', contentType, size: buf.length,
      sha256: sha256Hex(buf), data: buf, uploadedAt: this.now(),
      width: opts.width || null, height: opts.height || null };
    this.media.set(mediaId, record);
    this.statsCounters.mediaUploads++;
    return { contentUri: `mxc://${this.serverName}/${mediaId}`, mediaId,
      size: buf.length, contentType, sha256: record.sha256 };
  }
  parseMxc(uri) {
    const m = String(uri).match(/^mxc:\/\/([^/]+)\/(.+)$/);
    assertOk(m, ERR.INVALID_PARAM, `bad mxc uri ${uri}`);
    return { serverName: m[1], mediaId: m[2] };
  }
  downloadMedia(uri) {
    const { serverName, mediaId } = this.parseMxc(uri);
    assertOk(serverName === this.serverName, ERR.NOT_FOUND,
      `media on ${serverName} needs federation fetch (lite)`, 404);
    const record = this.media.get(mediaId);
    assertOk(record, ERR.NOT_FOUND, 'media not found', 404);
    return { data: record.data, contentType: record.contentType, filename: record.filename,
      size: record.size, sha256: record.sha256, uploader: record.uploader };
  }
  mediaInfo(uri) {
    const { mediaId } = this.parseMxc(uri);
    const r = this.media.get(mediaId);
    assertOk(r, ERR.NOT_FOUND, 'media not found', 404);
    return { mediaId, filename: r.filename, contentType: r.contentType, size: r.size,
      sizeHuman: formatBytes(r.size), sha256: r.sha256, uploader: r.uploader,
      uploadedAt: r.uploadedAt, width: r.width, height: r.height };
  }
  thumbnailInfo(uri, width = 320, height = 240, method = 'scale') {
    const info = this.mediaInfo(uri);
    const scale = info.width && info.height
      ? Math.min(width / info.width, height / info.height, 1) : 1;
    return { ...info, thumbnail: { width: Math.round((info.width || width) * scale),
      height: Math.round((info.height || height) * scale), method,
      contentType: info.contentType.startsWith('image/') ? info.contentType : 'image/png' } };
  }
  deleteMedia(userId, uri) {
    const { mediaId } = this.parseMxc(uri);
    const record = this.media.get(mediaId);
    assertOk(record, ERR.NOT_FOUND, 'media not found', 404);
    assertOk(record.uploader === userId || this.users.get(userId)?.admin,
      ERR.FORBIDDEN, 'only uploader can delete media', 403);
    this.media.delete(mediaId);
    return { ok: true };
  }
  setAccountData(userId, type, content, roomId = null) {
    requireObject(content, 'account data content');
    const store = roomId ? this.roomAccountData : this.accountData;
    const key = roomId ? `${userId}\u0000${this.resolveRoomId(roomId)}` : userId;
    if (!store.has(key)) store.set(key, new Map());
    store.get(key).set(type, { content: deepClone(content), seq: this.nextSeq() });
    return { ok: true };
  }
  getAccountData(userId, type, roomId = null) {
    const store = roomId ? this.roomAccountData : this.accountData;
    const key = roomId ? `${userId}\u0000${this.resolveRoomId(roomId)}` : userId;
    const entry = store.get(key)?.get(type);
    assertOk(entry, ERR.NOT_FOUND, `account data ${type} not found`, 404);
    return deepClone(entry.content);
  }
  setRoomTag(userId, roomId, tag, order = null) {
    const resolved = this.resolveRoomId(roomId);
    const tags = this.getAccountDataSafe(userId, 'm.tag', resolved) || { tags: {} };
    tags.tags[tag] = order === null ? {} : { order };
    this.setAccountData(userId, 'm.tag', tags, resolved);
    return tags;
  }
  removeRoomTag(userId, roomId, tag) {
    const resolved = this.resolveRoomId(roomId);
    const tags = this.getAccountDataSafe(userId, 'm.tag', resolved) || { tags: {} };
    delete tags.tags[tag];
    this.setAccountData(userId, 'm.tag', tags, resolved);
    return tags;
  }
  getAccountDataSafe(userId, type, roomId = null) {
    try { return this.getAccountData(userId, type, roomId); } catch { return null; }
  }
  setDirectRooms(userId, mapping) {
    this.setAccountData(userId, 'm.direct', mapping);
    return mapping;
  }
  sendToDevice(sender, type, messages) {
    requireObject(messages, 'to-device messages');
    let delivered = 0;
    for (const [userId, perDevice] of Object.entries(messages)) {
      for (const [deviceId, content] of Object.entries(perDevice)) {
        const key = `${userId}\u0000${deviceId}`;
        if (!this.toDevice.has(key)) this.toDevice.set(key, []);
        this.toDevice.get(key).push({ sender, type, content: deepClone(content),
          seq: this.nextSeq(), ts: this.now() });
        delivered++;
      }
    }
    return { delivered };
  }
  drainToDevice(userId, deviceId, sinceSeq = 0) {
    const key = `${userId}\u0000${deviceId}`;
    const queue = this.toDevice.get(key) || [];
    const fresh = queue.filter((m) => m.seq > sinceSeq);
    return fresh.map((m) => ({ sender: m.sender, type: m.type, content: deepClone(m.content), seq: m.seq }));
  }
  uploadDeviceKeys(userId, deviceId, deviceKeys, oneTimeKeys = {}) {
    const key = `${userId}\u0000${deviceId}`;
    if (deviceKeys) this.deviceKeys.set(key, deepClone(deviceKeys));
    if (oneTimeKeys && Object.keys(oneTimeKeys).length) {
      if (!this.oneTimeKeys.has(key)) this.oneTimeKeys.set(key, new Map());
      for (const [id, k] of Object.entries(oneTimeKeys)) this.oneTimeKeys.get(key).set(id, deepClone(k));
    }
    return { oneTimeKeyCounts: this.oneTimeKeyCounts(userId, deviceId) };
  }
  oneTimeKeyCounts(userId, deviceId) {
    const store = this.oneTimeKeys.get(`${userId}\u0000${deviceId}`);
    const counts = {};
    for (const k of store?.values() || []) {
      const algo = k.algorithm || 'signed_curve25519';
      counts[algo] = (counts[algo] || 0) + 1;
    }
    return counts;
  }
  queryDeviceKeys(userIds) {
    const deviceKeys = {};
    for (const userId of userIds) {
      deviceKeys[userId] = {};
      for (const [key, keys] of this.deviceKeys) {
        const [u, d] = key.split('\u0000');
        if (u === userId) deviceKeys[userId][d] = deepClone(keys);
      }
    }
    return { deviceKeys, failures: {} };
  }
  claimOneTimeKeys(claims) {
    const oneTimeKeys = {};
    for (const [userId, perDevice] of Object.entries(claims)) {
      oneTimeKeys[userId] = {};
      for (const [deviceId, algorithm] of Object.entries(perDevice)) {
        const store = this.oneTimeKeys.get(`${userId}\u0000${deviceId}`);
        if (!store || store.size === 0) continue;
        for (const [id, key] of store) {
          if ((key.algorithm || 'signed_curve25519') === algorithm) {
            oneTimeKeys[userId][deviceId] = { [id]: deepClone(key) };
            store.delete(id);
            break;
          }
        }
      }
    }
    return { oneTimeKeys, failures: {} };
  }
  uploadCrossSigning(userId, masterKey, selfSigningKey = null, userSigningKey = null) {
    this.crossSigning.set(userId, { masterKey: deepClone(masterKey),
      selfSigningKey: deepClone(selfSigningKey), userSigningKey: deepClone(userSigningKey) });
    return { ok: true };
  }
  createFilter(userId, filter) {
    const id = this.rng.hex(6);
    this.filters.set(`${userId}\u0000${id}`, deepClone(filter));
    return { filterId: id };
  }
  getFilter(userId, filterId) {
    const filter = this.filters.get(`${userId}\u0000${filterId}`);
    assertOk(filter, ERR.NOT_FOUND, 'filter not found', 404);
    return deepClone(filter);
  }
  setPushRule(userId, rule) {
    if (!this.pushRules.has(userId)) this.pushRules.set(userId, []);
    this.pushRules.get(userId).push(deepClone(rule));
    return { ok: true };
  }
  evaluatePush(userId, event) {
    const rules = this.pushRules.get(userId) || [];
    for (const rule of rules) {
      if (rule.pattern && (event.content?.body || '').includes(rule.pattern)) {
        return { notify: rule.notify !== false, ruleId: rule.ruleId || null,
          tweaks: rule.tweaks || {} };
      }
    }
    if (extractMentions(event.content?.body).includes(userId)) {
      return { notify: true, ruleId: '.m.rule.contains_user_name', tweaks: { highlight: true } };
    }
    return { notify: event.type === ET.MESSAGE, ruleId: null, tweaks: {} };
  }
  sync(userId, opts = {}) {
    this.statsCounters.syncs++;
    const sinceSeq = decodeSinceToken(opts.since);
    const isInitial = sinceSeq === null;
    const fromSeq = sinceSeq ?? 0;
    const timelineLimit = clamp(opts.timelineLimit ?? opts.filter?.room?.timeline?.limit ?? 20, 1, 1000);
    const rooms = { join: {}, invite: {}, leave: {}, knock: {} };
    for (const room of this.rooms.values()) {
      const membership = this.membership(room.roomId, userId);
      if (!membership) continue;
      if (membership === 'leave' && room.forgottenBy.has(userId)) continue;
      const newEvents = room.timeline.filter((e) => (e.unsigned?.seq || 0) > fromSeq);
      const stateChanged = newEvents.some((e) => isStateEvent(e));
      if (!isInitial && newEvents.length === 0 && membership === 'join' && !opts.fullState) {
        const typingNow = this.typingUsers(room.roomId);
        if (!typingNow.length) continue;
      }
      if (membership === 'invite') {
        const inviteEvent = this.stateOf(room.roomId).getBy(ET.MEMBER, userId);
        const stripped = this.stateOf(room.roomId).values()
          .filter((e) => [ET.CREATE, ET.NAME, ET.TOPIC, ET.AVATAR, ET.MEMBER,
            ET.JOIN_RULES, ET.CANONICAL_ALIAS].includes(e.type))
          .map((e) => clientEvent(e));
        rooms.invite[room.roomId] = { invite_state: { events: stripped },
          inviteEvent: inviteEvent ? clientEvent(inviteEvent) : null };
        continue;
      }
      if (membership === 'leave' || membership === 'ban') {
        if (isInitial || newEvents.length) {
          rooms.leave[room.roomId] = {
            timeline: { events: newEvents.slice(-timelineLimit).map((e) => clientEvent(e)),
              limited: newEvents.length > timelineLimit,
              prev_batch: newEvents.length > timelineLimit
                ? encodePageToken(newEvents[newEvents.length - timelineLimit].unsigned.seq, room.roomId)
                : null },
            state: { events: [] },
          };
        }
        continue;
      }
      if (membership === 'knock') {
        rooms.knock[room.roomId] = { knock_state: { events: [] } };
        continue;
      }
      const timelineEvents = isInitial
        ? room.timeline.slice(-timelineLimit)
        : newEvents.slice(-timelineLimit);
      const limited = (isInitial ? room.timeline.length : newEvents.length) > timelineEvents.length;
      const stateEvents = (isInitial || opts.fullState || stateChanged)
        ? this.stateOf(room.roomId).values().map((e) => clientEvent(e))
        : [];
      const ephemeral = [];
      const typingNow = this.typingUsers(room.roomId);
      if (typingNow.length) ephemeral.push({ type: ET.TYPING, content: { user_ids: typingNow } });
      const receipts = this.receiptsFor(room.roomId);
      if (Object.keys(receipts).length) ephemeral.push({ type: ET.RECEIPT, content: receipts });
      rooms.join[room.roomId] = {
        timeline: { events: timelineEvents.map((e) => clientEvent(e)), limited,
          prev_batch: limited && timelineEvents.length
            ? encodePageToken(timelineEvents[0].unsigned.seq, room.roomId) : null },
        state: { events: stateEvents },
        ephemeral: { events: ephemeral },
        unread_notifications: this.unreadCounts(userId, room.roomId),
        summary: { 'm.heroes': joinedMembers(this.stateOf(room.roomId))
          .filter((u) => u !== userId).slice(0, 5),
          'm.joined_member_count': joinedMembers(this.stateOf(room.roomId)).length,
          'm.invited_member_count': membershipsFromState(this.stateOf(room.roomId)).invite.length },
      };
    }
    const presenceEvents = [];
    const seenUsers = new Set();
    for (const roomId of Object.keys(rooms.join)) {
      for (const member of joinedMembers(this.stateOf(roomId))) seenUsers.add(member);
    }
    for (const member of seenUsers) {
      const p = this.getPresence(member);
      presenceEvents.push({ type: ET.PRESENCE, sender: member,
        content: { presence: p.presence, status_msg: p.statusMsg,
          last_active_ago: p.lastActiveAgo, currently_active: p.currentlyActive } });
    }
    const accountDataEvents = [];
    for (const [type, entry] of this.accountData.get(userId) || []) {
      if (isInitial || entry.seq > fromSeq) accountDataEvents.push({ type, content: deepClone(entry.content) });
    }
    const toDeviceEvents = opts.deviceId
      ? this.drainToDevice(userId, opts.deviceId, fromSeq)
      : [];
    const deviceLists = { changed: [], left: [] };
    if (isInitial) {
      for (const member of seenUsers) deviceLists.changed.push(member);
    }
    return {
      next_batch: encodeSinceToken(this.seq),
      rooms,
      presence: { events: presenceEvents },
      account_data: { events: accountDataEvents },
      to_device: { events: toDeviceEvents },
      device_lists: deviceLists,
      device_one_time_keys_count: opts.deviceId ? this.oneTimeKeyCounts(userId, opts.deviceId) : {},
    };
  }
  acceptFederatedEvent(event, originServer) {
    const check = verifyEvent(event);
    assertOk(check.ok, ERR.INVALID_PARAM, `federated event invalid: ${check.problems.join(', ')}`);
    if (this.eventsById.has(event.event_id)) return { duplicate: true, eventId: event.event_id };
    if (!this.rooms.has(event.room_id)) {
      assertOk(event.type === ET.CREATE, ERR.NOT_FOUND,
        `unknown room ${event.room_id} and event is not create`, 404);
      this.rooms.set(event.room_id, { roomId: event.room_id, createdAt: this.now(),
        creator: event.sender, timeline: [], eventIds: new Set(),
        public: false, forgottenBy: new Set(), tags: new Map(), remote: true });
    }
    const state = this.stateOf(event.room_id);
    if (state.getBy(ET.CREATE) && !serverAclAllows(state, originServer)) {
      fail(ERR.FORBIDDEN, `server ${originServer} denied by server ACL`, 403);
    }
    if (serverOfId(event.sender) !== originServer && event.origin !== originServer) {
      this.statsCounters.rejected++;
      fail(ERR.FORBIDDEN, 'event origin does not match sending server', 403);
    }
    const auth = authorizeEvent(event, state, {
      bootstrap: event.type === ET.CREATE,
      redactsSender: event.content?.redacts
        ? this.eventsById.get(event.content.redacts)?.sender : null,
    });
    const isCreate = event.type === ET.CREATE;
    const isCreatorJoin = event.type === ET.MEMBER
      && event.content?.membership === 'join' && event.sender === event.state_key
      && state.getBy(ET.CREATE)?.sender === event.sender;
    if (!auth.allowed && !isCreate && !isCreatorJoin) {
      this.statsCounters.rejected++;
      fail(ERR.FORBIDDEN, `federated event rejected: ${auth.reason}`, 403);
    }
    this.ensureRemoteUser(event.sender);
    this.knownRemoteServers.add(originServer);
    this.appendEvent(deepClone(event), { federated: true });
    this.statsCounters.federationIn++;
    return { duplicate: false, eventId: event.event_id };
  }
  importRoomEvents(events, originServer) {
    let imported = 0; const skipped = [];
    const sorted = [...events].sort((a, b) => (a.depth - b.depth)
      || (a.origin_server_ts - b.origin_server_ts));
    for (const ev of sorted) {
      try {
        const r = this.acceptFederatedEvent(ev, originServer);
        if (!r.duplicate) imported++;
      } catch (e) {
        skipped.push({ eventId: ev.event_id, reason: e.message });
      }
    }
    return { imported, skipped };
  }
  roomEventsForBackfill(roomId, { fromEventIds = [], limit = 100 } = {}) {
    const resolved = this.resolveRoomId(roomId);
    const room = this.roomRecord(resolved);
    let events = room.timeline;
    if (fromEventIds.length) {
      const idx = Math.max(...fromEventIds.map((id) =>
        room.timeline.findIndex((e) => e.event_id === id)));
      if (idx >= 0) events = room.timeline.slice(0, idx + 1);
    }
    return events.slice(-clamp(limit, 1, 1000)).map((e) => deepClone(e));
  }
  stateIds(roomId) {
    const resolved = this.resolveRoomId(roomId);
    const state = this.stateOf(resolved);
    return { pduIds: state.values().map((e) => e.event_id),
      authChainIds: state.values().flatMap((e) => e.auth_events || []) };
  }
  missingEvents(roomId, { earliestEvents = [], latestEvents = [], limit = 10 } = {}) {
    const resolved = this.resolveRoomId(roomId);
    const room = this.roomRecord(resolved);
    const latestIdx = latestEvents.length
      ? Math.max(...latestEvents.map((id) => room.timeline.findIndex((e) => e.event_id === id)))
      : room.timeline.length - 1;
    const earliestIdx = earliestEvents.length
      ? Math.min(...earliestEvents.map((id) => room.timeline.findIndex((e) => e.event_id === id)))
      : 0;
    const slice = room.timeline.slice(Math.max(0, earliestIdx), latestIdx + 1);
    return { events: slice.slice(-clamp(limit, 1, 100)).map((e) => deepClone(e)) };
  }
  interestedServers(roomId) {
    const resolved = this.resolveRoomId(roomId);
    const servers = new Set();
    for (const member of joinedMembers(this.stateOf(resolved))) {
      const s = serverOfId(member);
      if (s && s !== this.serverName) servers.add(s);
    }
    return [...servers];
  }
  describeRoom(roomId) {
    const resolved = this.resolveRoomId(roomId);
    return { ...describeState(this.stateOf(resolved)),
      timelineLength: this.roomRecord(resolved).timeline.length,
      aliases: this.listAliases(resolved),
      interestedServers: this.interestedServers(resolved) };
  }
  resolveFork(roomId, otherStateEvents) {
    const resolved = this.resolveRoomId(roomId);
    const other = new StateMap(otherStateEvents);
    const result = resolveState([this.stateOf(resolved), other]);
    return { state: result.state.values().map((e) => clientEvent(e)),
      rejected: result.rejected.map((r) => ({ eventId: r.event.event_id, reason: r.reason })),
      conflictedKeys: result.conflictedKeys };
  }
  stateAt(roomId, eventId) {
    const resolved = this.resolveRoomId(roomId);
    const state = computeStateAt(this.roomRecord(resolved).timeline, eventId);
    return state.values().map((e) => clientEvent(e));
  }
  stats() {
    return { serverName: this.serverName, users: this.users.size, rooms: this.rooms.size,
      events: this.eventsById.size, media: this.media.size, seq: this.seq,
      devices: this.devices.size, aliases: this.aliases.size,
      knownRemoteServers: [...this.knownRemoteServers],
      counters: { ...this.statsCounters },
      rateLimits: Object.fromEntries(Object.entries(this.limiters)
        .map(([k, v]) => [k, v.stats()])) };
  }
  snapshot() {
    return { serverName: this.serverName, seq: this.seq,
      users: [...this.users.values()].map((u) => ({ userId: u.userId,
        displayname: u.displayname, avatarUrl: u.avatarUrl, remote: Boolean(u.remote) })),
      rooms: [...this.rooms.keys()].map((id) => this.describeRoom(id)) };
  }
}
export function createHomeserver(opts) { return new Homeserver(opts); }
