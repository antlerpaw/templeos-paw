import {
  ET, STATE_TYPES, isStateEvent, stateKeyOf, authorizeEvent, powerLevelsOf,
  getUserPower, membershipOf, sortEventsTopologically, ancestorsOf,
} from './events.mjs';
import { deepClone, hashObject, ERR, assertOk, requireString } from './util.mjs';
export function makeStateKey(type, stateKey = '') { return `${type}\u0000${stateKey}`; }
export function parseStateKey(key) {
  const idx = key.indexOf('\u0000');
  return { type: key.slice(0, idx), stateKey: key.slice(idx + 1) };
}
export class StateMap {
  constructor(entries = []) {
    this.map = new Map();
    for (const ev of entries) this.set(ev);
  }
  set(event) {
    assertOk(isStateEvent(event), ERR.INVALID_PARAM, 'StateMap only holds state events');
    this.map.set(stateKeyOf(event), event);
    return this;
  }
  get(key) { return this.map.get(key); }
  getBy(type, stateKey = '') { return this.map.get(makeStateKey(type, stateKey)); }
  has(type, stateKey = '') { return this.map.has(makeStateKey(type, stateKey)); }
  delete(type, stateKey = '') { return this.map.delete(makeStateKey(type, stateKey)); }
  keys() { return [...this.map.keys()]; }
  values() { return [...this.map.values()]; }
  entries() { return [...this.map.entries()]; }
  get size() { return this.map.size; }
  clone() { return new StateMap(this.values().map((e) => deepClone(e))); }
  toJSON() { return this.values().map((e) => deepClone(e)); }
  static fromJSON(list) { return new StateMap(list || []); }
  hash() {
    const pairs = this.entries().map(([k, v]) => [k, v.event_id]).sort();
    return hashObject(pairs);
  }
  diff(other) {
    const added = []; const changed = []; const removed = [];
    for (const [k, v] of this.map) {
      const o = other.get(k);
      if (!o) added.push(v);
      else if (o.event_id !== v.event_id) changed.push({ key: k, from: o, to: v });
    }
    for (const [k, v] of other.map) if (!this.map.has(k)) removed.push(v);
    return { added, changed, removed };
  }
}
export class StateStore {
  constructor() { this.rooms = new Map(); }
  room(roomId) {
    if (!this.rooms.has(roomId)) this.rooms.set(roomId, new StateMap());
    return this.rooms.get(roomId);
  }
  peek(roomId) { return this.rooms.get(roomId) || new StateMap(); }
  apply(event) {
    if (!isStateEvent(event)) return false;
    this.room(event.room_id).set(event);
    return true;
  }
  applyMany(events) {
    let n = 0;
    for (const ev of events) if (this.apply(ev)) n++;
    return n;
  }
  snapshot(roomId) { return this.peek(roomId).clone(); }
  replace(roomId, stateMap) { this.rooms.set(roomId, stateMap.clone()); }
  deleteRoom(roomId) { return this.rooms.delete(roomId); }
  roomIds() { return [...this.rooms.keys()]; }
  serialize() {
    const out = {};
    for (const [roomId, state] of this.rooms) out[roomId] = state.toJSON();
    return out;
  }
  static deserialize(obj) {
    const store = new StateStore();
    for (const [roomId, list] of Object.entries(obj || {})) {
      store.rooms.set(roomId, StateMap.fromJSON(list));
    }
    return store;
  }
}
export function membershipsFromState(stateMap) {
  const out = { join: [], invite: [], leave: [], ban: [], knock: [] };
  for (const ev of stateMap.values()) {
    if (ev.type !== ET.MEMBER) continue;
    const m = ev.content?.membership;
    if (out[m]) out[m].push(ev.state_key);
  }
  for (const k of Object.keys(out)) out[k].sort();
  return out;
}
export function joinedMembers(stateMap) { return membershipsFromState(stateMap).join; }
export function invitedMembers(stateMap) { return membershipsFromState(stateMap).invite; }
export function bannedMembers(stateMap) { return membershipsFromState(stateMap).ban; }
export function memberProfile(stateMap, userId) {
  const ev = stateMap.getBy(ET.MEMBER, userId);
  if (!ev) return null;
  return {
    userId, membership: ev.content.membership,
    displayname: ev.content.displayname || null,
    avatarUrl: ev.content.avatar_url || null,
    reason: ev.content.reason || null,
    isDirect: Boolean(ev.content.is_direct),
  };
}
export function roomProfileFromState(stateMap, roomId) {
  const name = stateMap.getBy(ET.NAME)?.content?.name || null;
  const topic = stateMap.getBy(ET.TOPIC)?.content?.topic || null;
  const avatar = stateMap.getBy(ET.AVATAR)?.content?.url || null;
  const alias = stateMap.getBy(ET.CANONICAL_ALIAS)?.content?.alias || null;
  const create = stateMap.getBy(ET.CREATE);
  const members = membershipsFromState(stateMap);
  let displayName = name;
  if (!displayName && members.join.length) displayName = members.join.slice(0, 3).join(', ');
  if (!displayName) displayName = roomId;
  return {
    roomId, name, displayName, topic, avatarUrl: avatar, canonicalAlias: alias,
    creator: create?.content?.creator || create?.sender || null,
    roomVersion: create?.content?.room_version || 'net16-1',
    roomType: create?.content?.type || null,
    joinRule: stateMap.getBy(ET.JOIN_RULES)?.content?.join_rule || 'invite',
    historyVisibility: stateMap.getBy(ET.HISTORY_VISIBILITY)?.content?.history_visibility || 'shared',
    guestAccess: stateMap.getBy(ET.GUEST_ACCESS)?.content?.guest_access || 'forbidden',
    encrypted: Boolean(stateMap.getBy(ET.ENCRYPTION)),
    encryptionAlgorithm: stateMap.getBy(ET.ENCRYPTION)?.content?.algorithm || null,
    memberCounts: Object.fromEntries(Object.entries(members).map(([k, v]) => [k, v.length])),
    tombstone: stateMap.getBy(ET.TOMBSTONE)?.content || null,
  };
}
export function isPowerEvent(event) {
  if (event.type === ET.CREATE || event.type === ET.POWER_LEVELS) return true;
  if (event.type === ET.JOIN_RULES) return true;
  if (event.type === ET.MEMBER) {
    const m = event.content?.membership;
    if (m === 'ban' || m === 'leave') return true;
  }
  return false;
}
export function mainlineOrder(powerEvents, stateAtStart) {
  const plEvents = powerEvents.filter((e) => e.type === ET.POWER_LEVELS);
  const sorted = [...plEvents].sort((a, b) => (b.depth - a.depth)
    || (b.origin_server_ts - a.origin_server_ts) || a.event_id.localeCompare(b.event_id));
  const mainline = [];
  const seen = new Set();
  let cursor = sorted[0] || null;
  const byId = new Map(powerEvents.map((e) => [e.event_id, e]));
  while (cursor && !seen.has(cursor.event_id)) {
    seen.add(cursor.event_id);
    mainline.unshift(cursor);
    const prevPl = (cursor.prev_events || []).map((id) => byId.get(id))
      .find((e) => e && e.type === ET.POWER_LEVELS);
    const authPl = (cursor.auth_events || []).map((id) => byId.get(id))
      .find((e) => e && e.type === ET.POWER_LEVELS);
    cursor = prevPl || authPl || null;
  }
  const depthOf = (ev) => {
    let best = -1;
    for (const [i, m] of mainline.entries()) {
      if ((ev.auth_events || []).includes(m.event_id) || ev.event_id === m.event_id) best = i;
    }
    return best;
  };
  return { mainline, depthOf, stateAtStart };
}
export function resolveState(stateSets, opts = {}) {
  assertOk(Array.isArray(stateSets) && stateSets.length > 0, ERR.INVALID_PARAM, 'stateSets required');
  const unconflicted = new StateMap();
  const conflicted = new Map();
  const allKeys = new Set();
  for (const set of stateSets) for (const k of set.keys()) allKeys.add(k);
  for (const key of allKeys) {
    const candidates = [];
    for (const set of stateSets) {
      const ev = set.get(key);
      if (ev && !candidates.some((c) => c.event_id === ev.event_id)) candidates.push(ev);
    }
    if (candidates.length === 1 && stateSets.every((s) => s.get(key)?.event_id === candidates[0].event_id)) {
      unconflicted.set(candidates[0]);
    } else if (candidates.length === 1) {
      conflicted.set(key, candidates);
    } else {
      conflicted.set(key, candidates);
    }
  }
  const conflictedEvents = [...conflicted.values()].flat();
  const authChain = opts.authChain || [];
  const powerEvents = conflictedEvents.filter(isPowerEvent);
  const otherEvents = conflictedEvents.filter((e) => !isPowerEvent(e));
  const resolved = unconflicted.clone();
  const accepted = []; const rejected = [];
  const tryApply = (ev, phase) => {
    if (ev.type === ET.CREATE && resolved.getBy(ET.CREATE)) {
      if (resolved.getBy(ET.CREATE).event_id === ev.event_id) return;
      rejected.push({ event: ev, phase, reason: 'duplicate create' });
      return;
    }
    const check = authorizeEvent(ev, resolved, { bootstrap: phase === 'power' });
    const existing = resolved.get(stateKeyOf(ev));
    if (!check.allowed && existing) {
      rejected.push({ event: ev, phase, reason: check.reason });
      return;
    }
    if (!check.allowed && !existing && ev.type !== ET.MEMBER) {
      const pl = powerLevelsOf(resolved);
      if (getUserPower(pl, ev.sender) < 0) {
        rejected.push({ event: ev, phase, reason: check.reason });
        return;
      }
    }
    resolved.set(ev);
    accepted.push(ev);
  };
  const { depthOf } = mainlineOrder([...powerEvents, ...authChain], resolved);
  const sortedPower = [...powerEvents].sort((a, b) => {
    const plA = powerLevelsOf(resolved);
    const pa = getUserPower(plA, a.sender); const pb = getUserPower(plA, b.sender);
    if (a.type === ET.CREATE && b.type !== ET.CREATE) return -1;
    if (b.type === ET.CREATE && a.type !== ET.CREATE) return 1;
    if (a.type === ET.POWER_LEVELS && b.type !== ET.POWER_LEVELS) return -1;
    if (b.type === ET.POWER_LEVELS && a.type !== ET.POWER_LEVELS) return 1;
    return (pb - pa) || (a.depth - b.depth)
      || (a.origin_server_ts - b.origin_server_ts) || a.event_id.localeCompare(b.event_id);
  });
  for (const ev of sortedPower) tryApply(ev, 'power');
  const sortedOther = [...otherEvents].sort((a, b) => (depthOf(a) - depthOf(b))
    || (a.depth - b.depth) || (a.origin_server_ts - b.origin_server_ts)
    || a.event_id.localeCompare(b.event_id));
  for (const ev of sortedOther) tryApply(ev, 'other');
  for (const set of stateSets) {
    for (const ev of set.values()) {
      if (!resolved.get(stateKeyOf(ev))) resolved.set(ev);
    }
  }
  return {
    state: resolved, accepted, rejected,
    conflictedKeys: [...conflicted.keys()],
    unconflictedKeys: unconflicted.keys(),
  };
}
export function computeStateAt(events, targetEventId = null) {
  const byId = new Map(events.map((e) => [e.event_id, e]));
  let relevant = events;
  if (targetEventId) {
    const target = byId.get(targetEventId);
    assertOk(target, ERR.NOT_FOUND, `event ${targetEventId} not found`, 404);
    const anc = ancestorsOf(target, byId);
    relevant = [...anc, target];
  }
  const state = new StateMap();
  for (const ev of sortEventsTopologically(relevant)) {
    if (isStateEvent(ev)) state.set(ev);
  }
  return state;
}
export function stateBeforeEvent(events, eventId) {
  const byId = new Map(events.map((e) => [e.event_id, e]));
  const target = byId.get(eventId);
  assertOk(target, ERR.NOT_FOUND, `event ${eventId} not found`, 404);
  const anc = ancestorsOf(target, byId);
  const state = new StateMap();
  for (const ev of sortEventsTopologically(anc)) if (isStateEvent(ev)) state.set(ev);
  return state;
}
export function findForks(events) {
  const children = new Map();
  for (const ev of events) {
    for (const p of ev.prev_events || []) {
      if (!children.has(p)) children.set(p, []);
      children.get(p).push(ev.event_id);
    }
  }
  const forks = [];
  for (const [parent, kids] of children) if (kids.length > 1) forks.push({ parent, children: kids });
  return forks;
}
export function authChainFor(event, eventById) {
  const out = []; const seen = new Set(); const queue = [...(event.auth_events || [])];
  while (queue.length) {
    const id = queue.shift();
    if (seen.has(id)) continue;
    seen.add(id);
    const ev = eventById.get ? eventById.get(id) : eventById[id];
    if (!ev) continue;
    out.push(ev);
    queue.push(...(ev.auth_events || []));
  }
  return out;
}
export function validateStateEventContent(type, content) {
  const bad = (msg) => ({ ok: false, reason: msg });
  if (!content || typeof content !== 'object') return bad('content must be object');
  switch (type) {
    case ET.NAME: return typeof content.name === 'string' ? { ok: true } : bad('name required');
    case ET.TOPIC: return typeof content.topic === 'string' ? { ok: true } : bad('topic required');
    case ET.JOIN_RULES:
      return ['public', 'invite', 'knock', 'restricted', 'private'].includes(content.join_rule)
        ? { ok: true } : bad('bad join_rule');
    case ET.HISTORY_VISIBILITY:
      return ['world_readable', 'shared', 'invited', 'joined'].includes(content.history_visibility)
        ? { ok: true } : bad('bad history_visibility');
    case ET.GUEST_ACCESS:
      return ['can_join', 'forbidden'].includes(content.guest_access)
        ? { ok: true } : bad('bad guest_access');
    case ET.MEMBER:
      return ['join', 'leave', 'invite', 'ban', 'knock'].includes(content.membership)
        ? { ok: true } : bad('bad membership');
    case ET.ENCRYPTION:
      return typeof content.algorithm === 'string' && content.algorithm.length > 0
        ? { ok: true } : bad('algorithm required');
    case ET.POWER_LEVELS: {
      for (const [u, v] of Object.entries(content.users || {})) {
        if (!Number.isInteger(v)) return bad(`power for ${u} not integer`);
      }
      return { ok: true };
    }
    case ET.PINNED:
      return Array.isArray(content.pinned) ? { ok: true } : bad('pinned must be array');
    case ET.CANONICAL_ALIAS:
      return content.alias === null || typeof content.alias === 'string'
        ? { ok: true } : bad('alias must be string or null');
    default:
      return STATE_TYPES.has(type) || true ? { ok: true } : bad('unknown state type');
  }
}
export function pinnedEvents(stateMap) {
  return stateMap.getBy(ET.PINNED)?.content?.pinned || [];
}
export function serverAclAllows(stateMap, serverName) {
  const acl = stateMap.getBy(ET.SERVER_ACL)?.content;
  if (!acl) return true;
  const matches = (pattern) => {
    const re = new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
    return re.test(serverName);
  };
  if ((acl.deny || []).some(matches)) return false;
  if (acl.allow && acl.allow.length && !acl.allow.some(matches)) return false;
  return true;
}
export function spaceChildren(stateMap) {
  const out = [];
  for (const ev of stateMap.values()) {
    if (ev.type === ET.SPACE_CHILD && ev.content?.via?.length) {
      out.push({ roomId: ev.state_key, via: ev.content.via, suggested: Boolean(ev.content.suggested) });
    }
  }
  return out;
}
export function describeState(stateMap) {
  const profile = roomProfileFromState(stateMap, stateMap.getBy(ET.CREATE)?.room_id || '!unknown:net16');
  return {
    ...profile,
    stateEventCount: stateMap.size,
    stateHash: stateMap.hash(),
    members: membershipsFromState(stateMap),
    powerLevels: powerLevelsOf(stateMap),
    pinned: pinnedEvents(stateMap),
    spaceChildren: spaceChildren(stateMap),
  };
}
export function membershipAt(events, userId, atEventId) {
  const state = stateBeforeEvent(events, atEventId);
  return membershipOf(state, userId);
}
export function requireRoomState(store, roomId) {
  requireString(roomId, 'roomId');
  const state = store.peek(roomId);
  assertOk(state.getBy(ET.CREATE), ERR.NOT_FOUND, `room ${roomId} not found`, 404);
  return state;
}
