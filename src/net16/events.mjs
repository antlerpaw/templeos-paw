import {
  Net16Error, ERR, fail, assertOk, requireString, requireObject, isPlainObject,
  canonicalStringify, sha256Hex, hmacHex, hashObject, deepClone, isValidUserId,
  isValidRoomId, isValidEventType, serverOfId, extractMentions, escapeHtml,
} from './util.mjs';
export const ET = {
  CREATE: 'm.room.create', MEMBER: 'm.room.member', POWER_LEVELS: 'm.room.power_levels',
  JOIN_RULES: 'm.room.join_rules', HISTORY_VISIBILITY: 'm.room.history_visibility',
  GUEST_ACCESS: 'm.room.guest_access', NAME: 'm.room.name', TOPIC: 'm.room.topic',
  AVATAR: 'm.room.avatar', CANONICAL_ALIAS: 'm.room.canonical_alias',
  ENCRYPTION: 'm.room.encryption', MESSAGE: 'm.room.message',
  ENCRYPTED: 'm.room.encrypted', REACTION: 'm.reaction', REDACTION: 'm.room.redaction',
  TYPING: 'm.typing', RECEIPT: 'm.receipt', PRESENCE: 'm.presence',
  PINNED: 'm.room.pinned_events', TOMBSTONE: 'm.room.tombstone',
  SERVER_ACL: 'm.room.server_acl', THIRD_PARTY_INVITE: 'm.room.third_party_invite',
  SPACE_CHILD: 'm.space.child', SPACE_PARENT: 'm.space.parent',
  CALL_INVITE: 'm.call.invite', CALL_ANSWER: 'm.call.answer', CALL_HANGUP: 'm.call.hangup',
  POLL_START: 'm.poll.start', POLL_RESPONSE: 'm.poll.response', POLL_END: 'm.poll.end',
  STICKER: 'm.sticker', LOCATION: 'm.location',
};
export const STATE_TYPES = new Set([
  ET.CREATE, ET.MEMBER, ET.POWER_LEVELS, ET.JOIN_RULES, ET.HISTORY_VISIBILITY,
  ET.GUEST_ACCESS, ET.NAME, ET.TOPIC, ET.AVATAR, ET.CANONICAL_ALIAS, ET.ENCRYPTION,
  ET.PINNED, ET.TOMBSTONE, ET.SERVER_ACL, ET.THIRD_PARTY_INVITE, ET.SPACE_CHILD,
  ET.SPACE_PARENT,
]);
export const EPHEMERAL_TYPES = new Set([ET.TYPING, ET.RECEIPT, ET.PRESENCE]);
export const MEMBERSHIPS = ['join', 'leave', 'invite', 'ban', 'knock'];
export function isStateEvent(event) {
  return Boolean(event) && event.state_key !== undefined && event.state_key !== null;
}
export function isEphemeralType(type) { return EPHEMERAL_TYPES.has(type); }
export function stateKeyOf(event) { return `${event.type}\u0000${event.state_key ?? ''}`; }
export function eventHashPayload(event) {
  const copy = {};
  for (const k of ['room_id', 'sender', 'type', 'content', 'state_key', 'prev_events',
    'auth_events', 'depth', 'origin', 'origin_server_ts']) {
    if (event[k] !== undefined) copy[k] = event[k];
  }
  return copy;
}
export function computeEventHash(event) {
  return sha256Hex(canonicalStringify(eventHashPayload(event)));
}
export function eventIdFromHash(hash) {
  return '$' + Buffer.from(hash, 'hex').toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function signEventLite(event, serverName) {
  return hmacHex(`net16-signing:${serverName}`, event.hashes?.sha256 || computeEventHash(event));
}
export function createEvent(opts) {
  requireObject(opts, 'event opts');
  const { roomId, sender, type, content = {}, stateKey, prevEvents = [],
    authEvents = [], depth = 0, origin, originServerTs = 0, unsigned = {} } = opts;
  assertOk(isValidRoomId(roomId), ERR.INVALID_PARAM, `bad room_id ${roomId}`);
  assertOk(isValidUserId(sender), ERR.INVALID_PARAM, `bad sender ${sender}`);
  assertOk(isValidEventType(type), ERR.INVALID_PARAM, `bad event type ${type}`);
  requireObject(content, 'content');
  if (stateKey !== undefined) assertOk(typeof stateKey === 'string', ERR.INVALID_PARAM, 'state_key must be string');
  assertOk(Array.isArray(prevEvents), ERR.INVALID_PARAM, 'prev_events must be array');
  assertOk(Array.isArray(authEvents), ERR.INVALID_PARAM, 'auth_events must be array');
  const originName = origin || serverOfId(sender);
  const event = {
    room_id: roomId, sender, type, content: deepClone(content),
    prev_events: [...prevEvents], auth_events: [...authEvents],
    depth, origin: originName, origin_server_ts: originServerTs,
  };
  if (stateKey !== undefined) event.state_key = stateKey;
  event.hashes = { sha256: computeEventHash(event) };
  event.event_id = eventIdFromHash(event.hashes.sha256);
  event.signatures = { [originName]: { 'ed25519:net16lite': signEventLite(event, originName) } };
  if (Object.keys(unsigned).length) event.unsigned = deepClone(unsigned);
  return event;
}
export function verifyEventHash(event) {
  if (!event?.hashes?.sha256) return false;
  return computeEventHash(event) === event.hashes.sha256
    && event.event_id === eventIdFromHash(event.hashes.sha256);
}
export function verifyEventSignatureLite(event) {
  const sig = event?.signatures?.[event.origin]?.['ed25519:net16lite'];
  if (!sig) return false;
  return sig === signEventLite(event, event.origin);
}
export function verifyEvent(event) {
  const problems = [];
  if (!isPlainObject(event)) return { ok: false, problems: ['not an object'] };
  if (!isValidRoomId(event.room_id)) problems.push('bad room_id');
  if (!isValidUserId(event.sender)) problems.push('bad sender');
  if (!isValidEventType(event.type)) problems.push('bad type');
  if (!isPlainObject(event.content)) problems.push('bad content');
  if (!Array.isArray(event.prev_events)) problems.push('bad prev_events');
  if (!Array.isArray(event.auth_events)) problems.push('bad auth_events');
  if (!verifyEventHash(event)) problems.push('hash mismatch');
  if (!verifyEventSignatureLite(event)) problems.push('signature mismatch (lite)');
  return { ok: problems.length === 0, problems };
}
const REDACTION_KEEP = {
  [ET.MEMBER]: ['membership', 'join_authorised_via_users_server'],
  [ET.CREATE]: ['creator', 'room_version', 'type'],
  [ET.POWER_LEVELS]: ['ban', 'events', 'events_default', 'invite', 'kick', 'redact',
    'state_default', 'users', 'users_default'],
  [ET.JOIN_RULES]: ['join_rule', 'allow'],
  [ET.HISTORY_VISIBILITY]: ['history_visibility'],
  [ET.REDACTION]: ['redacts'],
};
export function redactEventCopy(event, redactionEvent = null) {
  const keep = REDACTION_KEEP[event.type] || [];
  const content = {};
  for (const k of keep) if (event.content?.[k] !== undefined) content[k] = deepClone(event.content[k]);
  const copy = { ...deepClone(event), content };
  copy.unsigned = { ...(copy.unsigned || {}), redacted_because: redactionEvent ? deepClone(redactionEvent) : true };
  delete copy.signatures;
  return copy;
}
export function isRedacted(event) {
  return Boolean(event?.unsigned?.redacted_because);
}
export function defaultPowerLevels(creator) {
  return {
    users: { [creator]: 100 }, users_default: 0, events: {}, events_default: 0,
    state_default: 50, ban: 50, kick: 50, invite: 0, redact: 50,
    notifications: { room: 50 },
  };
}
export function powerLevelsFromContent(content, creator = null) {
  const base = creator ? defaultPowerLevels(creator) : {
    users: {}, users_default: 0, events: {}, events_default: 0, state_default: 50,
    ban: 50, kick: 50, invite: 0, redact: 50, notifications: { room: 50 },
  };
  if (!isPlainObject(content)) return base;
  const merged = { ...base, ...deepClone(content) };
  merged.users = { ...(base.users || {}), ...(content.users || {}) };
  merged.events = { ...(content.events || {}) };
  merged.notifications = { room: 50, ...(content.notifications || {}) };
  return merged;
}
export function getUserPower(powerLevels, userId) {
  if (!powerLevels) return 0;
  if (powerLevels.users && Number.isInteger(powerLevels.users[userId])) return powerLevels.users[userId];
  return Number.isInteger(powerLevels.users_default) ? powerLevels.users_default : 0;
}
export function requiredPowerForEvent(powerLevels, type, isState) {
  if (!powerLevels) return isState ? 50 : 0;
  if (powerLevels.events && Number.isInteger(powerLevels.events[type])) return powerLevels.events[type];
  if (isState) return Number.isInteger(powerLevels.state_default) ? powerLevels.state_default : 50;
  return Number.isInteger(powerLevels.events_default) ? powerLevels.events_default : 0;
}
export function canSendEventType(powerLevels, userId, type, isState) {
  return getUserPower(powerLevels, userId) >= requiredPowerForEvent(powerLevels, type, isState);
}
export function canInvite(powerLevels, userId) {
  return getUserPower(powerLevels, userId) >= (powerLevels?.invite ?? 0);
}
export function canKick(powerLevels, actor, target) {
  return getUserPower(powerLevels, actor) >= (powerLevels?.kick ?? 50)
    && getUserPower(powerLevels, actor) > getUserPower(powerLevels, target);
}
export function canBan(powerLevels, actor, target) {
  return getUserPower(powerLevels, actor) >= (powerLevels?.ban ?? 50)
    && getUserPower(powerLevels, actor) > getUserPower(powerLevels, target);
}
export function canRedact(powerLevels, actor, targetSender) {
  if (actor === targetSender) return true;
  return getUserPower(powerLevels, actor) >= (powerLevels?.redact ?? 50);
}
export function validatePowerLevelChange(oldPl, newContent, actor) {
  const actorPower = getUserPower(oldPl, actor);
  const newPl = powerLevelsFromContent(newContent);
  const fields = ['users_default', 'events_default', 'state_default', 'ban', 'kick', 'invite', 'redact'];
  for (const f of fields) {
    const oldV = oldPl?.[f] ?? 0; const newV = newPl[f] ?? 0;
    if (newV !== oldV && (newV > actorPower || oldV > actorPower)) {
      return { ok: false, reason: `cannot change ${f} from ${oldV} to ${newV} with power ${actorPower}` };
    }
  }
  const allUsers = new Set([...Object.keys(oldPl?.users || {}), ...Object.keys(newPl.users || {})]);
  for (const u of allUsers) {
    const oldV = getUserPower(oldPl, u); const newV = getUserPower(newPl, u);
    if (oldV === newV) continue;
    if (newV > actorPower) return { ok: false, reason: `cannot grant ${u} power ${newV} above own ${actorPower}` };
    if (u !== actor && oldV >= actorPower) return { ok: false, reason: `cannot change power of ${u} (${oldV}) >= own` };
  }
  const allTypes = new Set([...Object.keys(oldPl?.events || {}), ...Object.keys(newPl.events || {})]);
  for (const t of allTypes) {
    const oldV = oldPl?.events?.[t]; const newV = newPl.events?.[t];
    if (oldV === newV) continue;
    if ((newV ?? 0) > actorPower || (oldV ?? 0) > actorPower) {
      return { ok: false, reason: `cannot change event power for ${t}` };
    }
  }
  return { ok: true, powerLevels: newPl };
}
export function membershipOf(stateMap, userId) {
  const ev = stateMap?.get(`${ET.MEMBER}\u0000${userId}`);
  return ev?.content?.membership || null;
}
export function joinRuleOf(stateMap) {
  return stateMap?.get(`${ET.JOIN_RULES}\u0000`)?.content?.join_rule || 'invite';
}
export function historyVisibilityOf(stateMap) {
  return stateMap?.get(`${ET.HISTORY_VISIBILITY}\u0000`)?.content?.history_visibility || 'shared';
}
export function powerLevelsOf(stateMap) {
  const create = stateMap?.get(`${ET.CREATE}\u0000`);
  const pl = stateMap?.get(`${ET.POWER_LEVELS}\u0000`);
  return powerLevelsFromContent(pl?.content, create?.content?.creator || create?.sender || null);
}
export function canJoinRoom(stateMap, userId, { viaInvite = false } = {}) {
  const membership = membershipOf(stateMap, userId);
  if (membership === 'ban') return { ok: false, reason: 'banned' };
  if (membership === 'join') return { ok: true, reason: 'already joined' };
  const rule = joinRuleOf(stateMap);
  if (membership === 'invite') return { ok: true, reason: 'invited' };
  if (rule === 'public') return { ok: true, reason: 'public room' };
  if (rule === 'invite' && (membership === 'invite' || viaInvite)) return { ok: true, reason: 'invited' };
  if (rule === 'knock' && membership === 'knock') return { ok: false, reason: 'knock pending approval' };
  if (rule === 'restricted') {
    const allow = stateMap?.get(`${ET.JOIN_RULES}\u0000`)?.content?.allow || [];
    return allow.length
      ? { ok: false, reason: 'restricted room: membership of allowed room not proven (lite)' }
      : { ok: false, reason: 'restricted room with no allow list' };
  }
  return { ok: false, reason: `join_rule ${rule} and membership ${membership || 'none'}` };
}
export function canSeeHistory(stateMap, userId, eventMembershipAtTime = null) {
  const vis = historyVisibilityOf(stateMap);
  const membership = eventMembershipAtTime || membershipOf(stateMap, userId);
  if (vis === 'world_readable') return true;
  if (vis === 'shared') return membership === 'join' || membership === 'invite';
  if (vis === 'invited') return membership === 'join' || membership === 'invite';
  if (vis === 'joined') return membership === 'join';
  return membership === 'join';
}
export function validMembershipTransition({ from, to, actor, target, powerLevels, joinRule }) {
  if (!MEMBERSHIPS.includes(to)) return { ok: false, reason: `bad membership ${to}` };
  const self = actor === target;
  if (to === 'join') {
    if (!self) return { ok: false, reason: 'cannot force-join another user' };
    if (from === 'ban') return { ok: false, reason: 'banned users cannot join' };
    if (joinRule === 'public' || from === 'invite' || from === 'join') return { ok: true };
    return { ok: false, reason: 'join requires invite or public room' };
  }
  if (to === 'invite') {
    if (self) return { ok: false, reason: 'cannot invite self' };
    if (from === 'join' || from === 'ban') return { ok: false, reason: `cannot invite user with membership ${from}` };
    if (!canInvite(powerLevels, actor)) return { ok: false, reason: 'insufficient power to invite' };
    if (membershipPowerCheck(powerLevels, actor) === false) return { ok: false, reason: 'inviter not joined' };
    return { ok: true };
  }
  if (to === 'leave') {
    if (self) return from === 'ban' ? { ok: false, reason: 'banned user cannot leave ban' } : { ok: true };
    if (from === 'ban') {
      return canBan(powerLevels, actor, target) ? { ok: true, unban: true } : { ok: false, reason: 'insufficient power to unban' };
    }
    return canKick(powerLevels, actor, target) ? { ok: true, kick: true } : { ok: false, reason: 'insufficient power to kick' };
  }
  if (to === 'ban') {
    if (self) return { ok: false, reason: 'cannot ban self' };
    return canBan(powerLevels, actor, target) ? { ok: true } : { ok: false, reason: 'insufficient power to ban' };
  }
  if (to === 'knock') {
    if (!self) return { ok: false, reason: 'cannot knock for another user' };
    if (from === 'ban' || from === 'join') return { ok: false, reason: `cannot knock from ${from}` };
    return joinRule === 'knock' ? { ok: true } : { ok: false, reason: 'room does not allow knocking' };
  }
  return { ok: false, reason: 'unhandled transition' };
}
function membershipPowerCheck() { return true; }
export function authorizeEvent(event, stateMap, opts = {}) {
  const deny = (reason) => ({ allowed: false, reason });
  const allow = (reason = 'ok') => ({ allowed: true, reason });
  if (!event || !isValidEventType(event.type)) return deny('bad event type');
  if (!isValidUserId(event.sender)) return deny('bad sender');
  const create = stateMap?.get(`${ET.CREATE}\u0000`);
  if (event.type === ET.CREATE) {
    if (create && create.event_id !== event.event_id) return deny('room already has a create event');
    if (event.state_key !== '') return deny('create event state_key must be empty');
    return allow('create');
  }
  if (!create && !opts.allowWithoutCreate) return deny('no create event in state');
  const powerLevels = powerLevelsOf(stateMap);
  const senderMembership = membershipOf(stateMap, event.sender);
  if (event.type === ET.MEMBER) {
    const target = event.state_key;
    if (!isValidUserId(target)) return deny('member state_key must be a user id');
    const to = event.content?.membership;
    const from = membershipOf(stateMap, target);
    const isFirstJoin = !from && event.sender === target && to === 'join'
      && create && (create.sender === target || opts.bootstrap);
    if (isFirstJoin) return allow('creator bootstrap join');
    if (senderMembership !== 'join' && !(event.sender === target && (to === 'join' || to === 'knock' || to === 'leave'))) {
      return deny(`sender membership ${senderMembership || 'none'} cannot change membership`);
    }
    const check = validMembershipTransition({
      from, to, actor: event.sender, target, powerLevels, joinRule: joinRuleOf(stateMap),
    });
    return check.ok ? allow('membership transition') : deny(check.reason);
  }
  if (senderMembership !== 'join') return deny(`sender is not joined (membership ${senderMembership || 'none'})`);
  if (isStateEvent(event)) {
    if (event.type === ET.POWER_LEVELS) {
      const check = validatePowerLevelChange(powerLevels, event.content, event.sender);
      if (!check.ok) return deny(check.reason);
    }
    if (!canSendEventType(powerLevels, event.sender, event.type, true)) {
      return deny(`insufficient power for state event ${event.type}`);
    }
    if (event.type === ET.TOMBSTONE && event.content?.replacement_room
      && !isValidRoomId(event.content.replacement_room)) return deny('bad replacement_room');
    return allow('state event');
  }
  if (!canSendEventType(powerLevels, event.sender, event.type, false)) {
    return deny(`insufficient power for event ${event.type}`);
  }
  if (event.type === ET.REDACTION) {
    const targetSender = opts.redactsSender;
    if (targetSender && !canRedact(powerLevels, event.sender, targetSender)) {
      return deny('insufficient power to redact');
    }
  }
  return allow('timeline event');
}
export function authEventIdsFor(stateMap, event) {
  const ids = [];
  const push = (type, key = '') => {
    const ev = stateMap?.get(`${type}\u0000${key}`);
    if (ev && ev.event_id !== event?.event_id) ids.push(ev.event_id);
  };
  push(ET.CREATE);
  push(ET.POWER_LEVELS);
  push(ET.MEMBER, event.sender);
  if (event.type === ET.MEMBER) {
    push(ET.JOIN_RULES);
    if (event.state_key !== event.sender) push(ET.MEMBER, event.state_key);
  }
  return [...new Set(ids)];
}
export function computeDepth(prevEvents, eventById) {
  if (!prevEvents?.length) return 0;
  let max = -1;
  for (const id of prevEvents) {
    const prev = eventById?.get ? eventById.get(id) : eventById?.[id];
    if (prev) max = Math.max(max, prev.depth || 0);
  }
  return max + 1;
}
export function findExtremities(events) {
  const referenced = new Set();
  for (const ev of events) for (const p of ev.prev_events || []) referenced.add(p);
  return events.filter((ev) => !referenced.has(ev.event_id)).map((ev) => ev.event_id);
}
export function sortEventsTopologically(events) {
  const byId = new Map(events.map((e) => [e.event_id, e]));
  const visited = new Set(); const out = []; const visiting = new Set();
  const visit = (ev) => {
    if (visited.has(ev.event_id) || visiting.has(ev.event_id)) return;
    visiting.add(ev.event_id);
    const prevs = (ev.prev_events || []).map((id) => byId.get(id)).filter(Boolean)
      .sort((a, b) => (a.depth - b.depth) || (a.origin_server_ts - b.origin_server_ts)
        || a.event_id.localeCompare(b.event_id));
    for (const p of prevs) visit(p);
    visiting.delete(ev.event_id);
    visited.add(ev.event_id);
    out.push(ev);
  };
  const sorted = [...events].sort((a, b) => (a.depth - b.depth)
    || (a.origin_server_ts - b.origin_server_ts) || a.event_id.localeCompare(b.event_id));
  for (const ev of sorted) visit(ev);
  return out;
}
export function ancestorsOf(event, eventById, limit = 10000) {
  const seen = new Set(); const queue = [...(event.prev_events || [])]; const out = [];
  while (queue.length && out.length < limit) {
    const id = queue.shift();
    if (seen.has(id)) continue;
    seen.add(id);
    const ev = eventById.get ? eventById.get(id) : eventById[id];
    if (!ev) continue;
    out.push(ev);
    queue.push(...(ev.prev_events || []));
  }
  return out;
}
export function textMessage(body, opts = {}) {
  requireString(body, 'body', { min: 0 });
  const content = { msgtype: opts.msgtype || 'm.text', body };
  if (opts.formatted) {
    content.format = 'org.matrix.custom.html';
    content.formatted_body = opts.formatted;
  } else if (opts.html) {
    content.format = 'org.matrix.custom.html';
    content.formatted_body = escapeHtml(body).replace(/\n/g, '<br>');
  }
  if (opts.mentions) content['m.mentions'] = { user_ids: extractMentions(body), room: body.includes('@room') };
  return content;
}
export function mediaMessage(msgtype, body, url, info = {}) {
  requireString(url, 'url');
  assertOk(url.startsWith('mxc://'), ERR.INVALID_PARAM, 'media url must be mxc://');
  return { msgtype, body: body || 'file', url, info: { ...info } };
}
export function relationOf(content) {
  const rel = content?.['m.relates_to'];
  if (!isPlainObject(rel)) return null;
  return { relType: rel.rel_type || null, eventId: rel.event_id || null,
    key: rel.key || null, inReplyTo: rel['m.in_reply_to']?.event_id || null, raw: rel };
}
export function reactionContent(targetEventId, key) {
  requireString(targetEventId, 'targetEventId'); requireString(key, 'key');
  return { 'm.relates_to': { rel_type: 'm.annotation', event_id: targetEventId, key } };
}
export function editContent(targetEventId, newBody, opts = {}) {
  const inner = textMessage(newBody, opts);
  return { msgtype: 'm.text', body: `* ${newBody}`,
    'm.new_content': inner,
    'm.relates_to': { rel_type: 'm.replace', event_id: targetEventId } };
}
export function replyContent(body, targetEventId, opts = {}) {
  const content = textMessage(body, opts);
  content['m.relates_to'] = { 'm.in_reply_to': { event_id: targetEventId } };
  return content;
}
export function threadReplyContent(body, rootEventId, opts = {}) {
  const content = textMessage(body, opts);
  content['m.relates_to'] = { rel_type: 'm.thread', event_id: rootEventId,
    is_falling_back: Boolean(opts.fallingBack),
    'm.in_reply_to': { event_id: opts.latestEventId || rootEventId } };
  return content;
}
export function applyEdits(events) {
  const byId = new Map();
  const edits = new Map();
  for (const ev of events) {
    byId.set(ev.event_id, ev);
    const rel = relationOf(ev.content);
    if (rel?.relType === 'm.replace' && rel.eventId) {
      if (!edits.has(rel.eventId)) edits.set(rel.eventId, []);
      edits.get(rel.eventId).push(ev);
    }
  }
  const out = new Map();
  for (const [id, ev] of byId) {
    const list = (edits.get(id) || []).filter((e) => e.sender === ev.sender && !isRedacted(e))
      .sort((a, b) => a.origin_server_ts - b.origin_server_ts);
    if (!list.length) { out.set(id, { event: ev, edited: false, editCount: 0 }); continue; }
    const latest = list[list.length - 1];
    const merged = deepClone(ev);
    merged.content = { ...deepClone(ev.content), ...deepClone(latest.content['m.new_content'] || {}) };
    delete merged.content['m.new_content'];
    merged.unsigned = { ...(merged.unsigned || {}), 'm.relations': { 'm.replace': { event_id: latest.event_id } } };
    out.set(id, { event: merged, edited: true, editCount: list.length, latestEditId: latest.event_id });
  }
  return out;
}
export function aggregateReactions(events) {
  const byTarget = new Map();
  for (const ev of events) {
    if (ev.type !== ET.REACTION || isRedacted(ev)) continue;
    const rel = relationOf(ev.content);
    if (rel?.relType !== 'm.annotation' || !rel.eventId || !rel.key) continue;
    if (!byTarget.has(rel.eventId)) byTarget.set(rel.eventId, new Map());
    const byKey = byTarget.get(rel.eventId);
    if (!byKey.has(rel.key)) byKey.set(rel.key, { key: rel.key, count: 0, senders: [], eventIds: [] });
    const agg = byKey.get(rel.key);
    if (!agg.senders.includes(ev.sender)) { agg.senders.push(ev.sender); agg.count++; }
    agg.eventIds.push(ev.event_id);
  }
  const out = new Map();
  for (const [target, byKey] of byTarget) out.set(target, [...byKey.values()]);
  return out;
}
export function threadSummary(events) {
  const threads = new Map();
  for (const ev of events) {
    const rel = relationOf(ev.content);
    if (rel?.relType !== 'm.thread' || !rel.eventId || isRedacted(ev)) continue;
    if (!threads.has(rel.eventId)) {
      threads.set(rel.eventId, { rootEventId: rel.eventId, count: 0, participants: new Set(), latest: null });
    }
    const t = threads.get(rel.eventId);
    t.count++;
    t.participants.add(ev.sender);
    if (!t.latest || ev.origin_server_ts >= t.latest.origin_server_ts) t.latest = ev;
  }
  return [...threads.values()].map((t) => ({
    rootEventId: t.rootEventId, count: t.count,
    participants: [...t.participants], latestEventId: t.latest?.event_id || null,
  }));
}
export function clientEvent(event, { transactionId = null } = {}) {
  const out = {
    event_id: event.event_id, room_id: event.room_id, sender: event.sender,
    type: event.type, content: deepClone(event.content),
    origin_server_ts: event.origin_server_ts,
    unsigned: { ...(event.unsigned || {}) },
  };
  if (event.state_key !== undefined) out.state_key = event.state_key;
  if (transactionId) out.unsigned.transaction_id = transactionId;
  if (event.redacts) out.redacts = event.redacts;
  if (event.content?.redacts) out.redacts = event.content.redacts;
  return out;
}
export function stripForFederation(event) { return deepClone(event); }
export function eventSummary(event) {
  return {
    event_id: event.event_id, type: event.type, sender: event.sender,
    room_id: event.room_id, depth: event.depth, ts: event.origin_server_ts,
    state_key: event.state_key ?? null, redacted: isRedacted(event),
    body: truncateBody(event.content?.body),
  };
}
function truncateBody(body) {
  if (typeof body !== 'string') return null;
  return body.length > 80 ? body.slice(0, 79) + '…' : body;
}
